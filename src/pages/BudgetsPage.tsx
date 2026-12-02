import { useEffect, useState } from 'react';
import { Plus, Pencil, Check, X, Download, Upload, CheckCircle2 } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { useAuth } from '../contexts/AuthContext';
import type { Budget, Category, CategoryType } from '../types/database';
import { formatBRL } from '../lib/financeEngine';

const MONTHS = [
  'Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun',
  'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez',
];

interface ParsedBudgetRow {
  lineNumber: number;
  year: number;
  month: number;
  categoryId: string | null;
  categoryName: string;
  type: CategoryType;
  initial_amount: number;
  rectified_amount: number | null;
  counterparty: string | null;
  notes: string | null;
  error?: string;
}

function normalizeStr(val: string): string {
  return val
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}

function detectDelimiter(headerLine: string): string {
  const semi = (headerLine.match(/;/g) || []).length;
  const comma = (headerLine.match(/,/g) || []).length;
  return semi >= comma ? ';' : ',';
}

function splitCsvLine(line: string, delimiter: string): string[] {
  const result: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      inQuotes = !inQuotes;
    } else if (ch === delimiter && !inQuotes) {
      result.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  result.push(current.trim());
  return result.map((v) => v.replace(/^"|"$/g, '').trim());
}

function parseNumberBR(raw: string): number {
  const cleaned = raw.replace(/\s+/g, '').replace('R$', '');
  if (!cleaned) return NaN;
  if (cleaned.includes(',') && cleaned.includes('.')) {
    return Number(cleaned.replace(/\./g, '').replace(',', '.'));
  }
  return Number(cleaned.replace(',', '.'));
}

function parseCategoryType(raw: string): CategoryType | null {
  const norm = normalizeStr(raw);
  if (['expense', 'despesa', 'saida', 'gasto', 'd'].includes(norm)) return 'expense';
  if (['income', 'receita', 'entrada', 'ganho', 'r'].includes(norm)) return 'income';
  return null;
}

function downloadCsvTemplate(filename: string, content: string) {
  const blob = new Blob(['\uFEFF' + content], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export function BudgetsPage() {
  const { user } = useAuth();
  const now = new Date();

  const [year, setYear] = useState<number>(now.getFullYear());
  const [month, setMonth] = useState<number>(now.getMonth() + 1);
  const [categories, setCategories] = useState<Category[]>([]);
  const [budgets, setBudgets] = useState<Budget[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  // Novo item de orçamento
  const [type, setType] = useState<CategoryType>('expense');
  const [categoryId, setCategoryId] = useState('');
  const [initialAmount, setInitialAmount] = useState('');
  const [counterparty, setCounterparty] = useState('');
  const [notes, setNotes] = useState('');

  // Retificação inline
  const [editingId, setEditingId] = useState<string | null>(null);
  const [rectifiedInput, setRectifiedInput] = useState<string>('');

  // Importação CSV
  const [budPreview, setBudPreview] = useState<ParsedBudgetRow[]>([]);
  const [importing, setImporting] = useState(false);

  const availableCategories = categories.filter((c) => c.is_active && c.type === type);

  const loadData = async () => {
    if (!user) return;
    setLoading(true);
    setError(null);

    const [catRes, budRes] = await Promise.all([
      supabase.from('categories').select('*').order('name', { ascending: true }),
      supabase
        .from('budgets')
        .select('*')
        .eq('year', year)
        .eq('month', month)
        .order('created_at', { ascending: false }),
    ]);

    if (catRes.error || budRes.error) {
      setError(catRes.error?.message || budRes.error?.message || 'Erro ao carregar orçamento.');
    } else {
      const cats = catRes.data ?? [];
      setCategories(cats);
      setBudgets(budRes.data ?? []);

      const firstMatching = cats.find((c) => c.is_active && c.type === type);
      if (firstMatching && !cats.some((c) => c.id === categoryId && c.type === type)) {
        setCategoryId(firstMatching.id);
      }
    }
    setLoading(false);
  };

  useEffect(() => {
    loadData();
  }, [user, year, month]);

  useEffect(() => {
    const first = categories.find((c) => c.is_active && c.type === type);
    setCategoryId(first ? first.id : '');
  }, [type, categories]);

  const handleCreateBudget = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !categoryId) return;
    setError(null);
    setFeedback(null);

    const parsed = Number(initialAmount);
    if (Number.isNaN(parsed) || parsed < 0) {
      setError('Informe um valor inicial válido.');
      return;
    }

    const { error: insertError } = await supabase.from('budgets').insert({
      user_id: user.id,
      year,
      month,
      category_id: categoryId,
      type,
      initial_amount: parsed,
      rectified_amount: null,
      counterparty: counterparty.trim() || null,
      notes: notes.trim() || null,
    });

    if (insertError) {
      setError(insertError.message);
      return;
    }

    setInitialAmount('');
    setCounterparty('');
    setNotes('');
    await loadData();
  };

  const startRectify = (item: Budget) => {
    setEditingId(item.id);
    setRectifiedInput(String(item.rectified_amount ?? item.initial_amount));
  };

  const saveRectification = async (id: string) => {
    const parsed = Number(rectifiedInput);
    if (Number.isNaN(parsed) || parsed < 0) {
      setError('Valor retificado inválido.');
      return;
    }

    const { error: updError } = await supabase
      .from('budgets')
      .update({ rectified_amount: parsed })
      .eq('id', id);

    if (updError) {
      setError(updError.message);
      return;
    }

    setEditingId(null);
    await loadData();
  };

  const handleBudgetFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    setFeedback(null);

    const text = await file.text();
    const lines = text
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);

    if (lines.length === 0) {
      setError('Arquivo de orçamento vazio.');
      return;
    }

    const delimiter = detectDelimiter(lines[0]);
    const firstCols = splitCsvLine(lines[0], delimiter).map((c) => normalizeStr(c));
    const hasHeader =
      firstCols.includes('categoria') ||
      firstCols.includes('orcado_inicial') ||
      firstCols.includes('ano');
    const dataLines = hasHeader ? lines.slice(1) : lines;

    const parsed: ParsedBudgetRow[] = dataLines.map((line, index) => {
      const lineNumber = index + (hasHeader ? 2 : 1);
      const cols = splitCsvLine(line, delimiter);

      const rowYear = cols[0] ? Number(cols[0]) : year;
      const rowMonth = cols[1] ? Number(cols[1]) : month;
      const catNameRaw = cols[2] || '';
      const parsedType = parseCategoryType(cols[3] || 'expense');
      const initVal = cols[4] ? parseNumberBR(cols[4]) : NaN;
      const rectVal = cols[5] ? parseNumberBR(cols[5]) : null;
      const rowCounterparty = cols[6] || null;
      const rowNotes = cols[7] || null;

      const matchedCat = categories.find(
        (c) =>
          c.is_active &&
          normalizeStr(c.name) === normalizeStr(catNameRaw) &&
          (!parsedType || c.type === parsedType)
      );

      let rowError: string | undefined;
      if (!rowYear || rowYear < 2000 || rowYear > 2100) {
        rowError = 'Ano inválido';
      } else if (!rowMonth || rowMonth < 1 || rowMonth > 12) {
        rowError = 'Mês inválido (1 a 12)';
      } else if (!parsedType) {
        rowError = 'Tipo inválido (despesa ou receita)';
      } else if (!matchedCat) {
        rowError = `Categoria "${catNameRaw}" não encontrada`;
      } else if (Number.isNaN(initVal) || initVal < 0) {
        rowError = 'Orçado inicial inválido';
      } else if (rectVal !== null && (Number.isNaN(rectVal) || rectVal < 0)) {
        rowError = 'Orçado retificado inválido';
      }

      return {
        lineNumber,
        year: rowYear,
        month: rowMonth,
        categoryId: matchedCat?.id ?? null,
        categoryName: catNameRaw,
        type: parsedType ?? 'expense',
        initial_amount: Number.isNaN(initVal) ? 0 : initVal,
        rectified_amount: rectVal !== null && !Number.isNaN(rectVal) ? rectVal : null,
        counterparty: rowCounterparty,
        notes: rowNotes,
        error: rowError,
      };
    });

    setBudPreview(parsed);
    e.target.value = '';
  };

  const handleImportBudgets = async () => {
    if (!user) return;
    const validRows = budPreview.filter((r) => !r.error && r.categoryId);
    if (validRows.length === 0) return;

    setImporting(true);
    setError(null);

    const { error: insErr } = await supabase.from('budgets').insert(
      validRows.map((r) => ({
        user_id: user.id,
        year: r.year,
        month: r.month,
        category_id: r.categoryId!,
        type: r.type,
        initial_amount: r.initial_amount,
        rectified_amount: r.rectified_amount,
        counterparty: r.counterparty,
        notes: r.notes,
      }))
    );

    setImporting(false);
    if (insErr) {
      setError(insErr.message);
      return;
    }

    setBudPreview([]);
    setFeedback(`${validRows.length} item(ns) de orçamento importado(s).`);
    await loadData();
  };

  const categoryMap = new Map(categories.map((c) => [c.id, c]));

  const totalInitialExpense = budgets
    .filter((b) => b.type === 'expense')
    .reduce((s, b) => s + Number(b.initial_amount), 0);

  const totalRectifiedExpense = budgets
    .filter((b) => b.type === 'expense')
    .reduce((s, b) => s + Number(b.rectified_amount ?? b.initial_amount), 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold text-white">Orçamento Planejado e Retificado</h2>
          <p className="text-sm text-slate-400">
            Lance o orçamento inicial por categoria, retifique ou importe em lote via CSV.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <select
            value={month}
            onChange={(e) => setMonth(Number(e.target.value))}
            className="rounded-lg bg-slate-800 border border-slate-700 px-3 py-2 text-sm text-white"
          >
            {MONTHS.map((label, idx) => (
              <option key={label} value={idx + 1}>
                {label}
              </option>
            ))}
          </select>

          <input
            type="number"
            value={year}
            onChange={(e) => setYear(Number(e.target.value))}
            className="w-24 rounded-lg bg-slate-800 border border-slate-700 px-3 py-2 text-sm text-white"
          />
        </div>
      </div>

      {error && (
        <div className="bg-rose-950/60 border border-rose-800 text-rose-300 text-sm p-3 rounded-xl">
          {error}
        </div>
      )}

      {feedback && (
        <div className="bg-emerald-950/60 border border-emerald-800 text-emerald-300 text-sm p-3 rounded-xl flex items-center gap-2">
          <CheckCircle2 size={16} />
          <span>{feedback}</span>
        </div>
      )}

      {/* IMPORTAR ORÇAMENTO VIA CSV */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-white font-semibold text-sm">Importar Orçamento (CSV)</h3>
            <p className="text-xs text-slate-400">
              Colunas: <code>ano;mes;categoria;tipo;orcado_inicial;orcado_retificado;fornecedor;observacao</code>
            </p>
          </div>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() =>
                downloadCsvTemplate(
                  'modelo_orcamento.csv',
                  `ano;mes;categoria;tipo;orcado_inicial;orcado_retificado;fornecedor;observacao\n${year};${month};Assinaturas;despesa;100.00;80.00;Spotify;Plano mensal`
                )
              }
              className="inline-flex items-center gap-1.5 text-xs text-sky-400 hover:text-sky-300 cursor-pointer"
            >
              <Download size={14} />
              <span>Baixar modelo</span>
            </button>

            <label className="inline-flex items-center gap-1.5 bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs font-medium px-3 py-1.5 rounded-lg cursor-pointer">
              <Upload size={14} />
              <span>Selecionar CSV</span>
              <input type="file" accept=".csv,text/csv" onChange={handleBudgetFile} className="hidden" />
            </label>
          </div>
        </div>

        {budPreview.length > 0 && (
          <div className="space-y-2 pt-1">
            <div className="max-h-40 overflow-y-auto border border-slate-800 rounded-lg divide-y divide-slate-800 text-xs">
              {budPreview.map((row) => (
                <div key={row.lineNumber} className="flex items-center justify-between px-3 py-1.5">
                  <span className="text-slate-200">
                    L{row.lineNumber}: {row.month}/{row.year} • {row.categoryName} •{' '}
                    {formatBRL(row.rectified_amount ?? row.initial_amount)}
                  </span>
                  {row.error ? (
                    <span className="text-rose-400">{row.error}</span>
                  ) : (
                    <span className="text-teal-300">Pronta</span>
                  )}
                </div>
              ))}
            </div>
            <button
              type="button"
              disabled={importing || budPreview.every((r) => Boolean(r.error))}
              onClick={handleImportBudgets}
              className="bg-teal-400 text-slate-950 hover:bg-teal-300 disabled:opacity-40 text-white text-xs font-medium px-3.5 py-2 rounded-lg cursor-pointer"
            >
              {importing ? 'Importando...' : 'Confirmar Importação de Orçamento'}
            </button>
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4">
          <p className="text-xs text-slate-400">Despesa Orçada Inicial ({MONTHS[month - 1]}/{year})</p>
          <p className="text-xl font-bold text-white mt-1">{formatBRL(totalInitialExpense)}</p>
        </div>
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4">
          <p className="text-xs text-slate-400">Despesa Orçada Retificada / Vigente</p>
          <p className="text-xl font-bold text-teal-300 mt-1">{formatBRL(totalRectifiedExpense)}</p>
        </div>
      </div>

      <form
        onSubmit={handleCreateBudget}
        className="bg-slate-900 border border-slate-800 rounded-2xl p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 items-end"
      >
        <div>
          <label className="block text-xs text-slate-400 mb-1">Tipo</label>
          <select
            value={type}
            onChange={(e) => setType(e.target.value as CategoryType)}
            className="w-full rounded-lg bg-slate-800 border border-slate-700 px-3 py-2 text-sm text-white"
          >
            <option value="expense">Despesa</option>
            <option value="income">Receita</option>
          </select>
        </div>

        <div>
          <label className="block text-xs text-slate-400 mb-1">Categoria</label>
          <select
            value={categoryId}
            onChange={(e) => setCategoryId(e.target.value)}
            required
            className="w-full rounded-lg bg-slate-800 border border-slate-700 px-3 py-2 text-sm text-white"
          >
            {availableCategories.map((cat) => (
              <option key={cat.id} value={cat.id}>
                {cat.name}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-xs text-slate-400 mb-1">Orçado Inicial (R$)</label>
          <input
            type="number"
            step="0.01"
            min="0"
            required
            value={initialAmount}
            onChange={(e) => setInitialAmount(e.target.value)}
            placeholder="1000.00"
            className="w-full rounded-lg bg-slate-800 border border-slate-700 px-3 py-2 text-sm text-white"
          />
        </div>

        <div>
          <label className="block text-xs text-slate-400 mb-1">Fornecedor / Item (opcional)</label>
          <input
            type="text"
            value={counterparty}
            onChange={(e) => setCounterparty(e.target.value)}
            placeholder="Ex.: Spotify ou em branco"
            className="w-full rounded-lg bg-slate-800 border border-slate-700 px-3 py-2 text-sm text-white"
          />
        </div>

        <button
          type="submit"
          className="inline-flex items-center justify-center gap-2 bg-teal-400 text-slate-950 hover:bg-teal-300 text-white text-sm font-medium px-4 py-2 rounded-lg cursor-pointer"
        >
          <Plus size={16} />
          <span>Adicionar</span>
        </button>
      </form>

      <div className="bg-slate-900 border border-slate-800 rounded-2xl overflow-x-auto">
        {loading ? (
          <p className="p-5 text-sm text-slate-400">Carregando...</p>
        ) : budgets.length === 0 ? (
          <p className="p-5 text-sm text-slate-400">Nenhum item de orçamento neste período.</p>
        ) : (
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-800 text-xs text-slate-400">
              <tr>
                <th className="py-3 px-4">Categoria</th>
                <th className="py-3 px-4">Fornecedor / Obs.</th>
                <th className="py-3 px-4 text-right">Inicial</th>
                <th className="py-3 px-4 text-right">Retificado Atual</th>
                <th className="py-3 px-4 text-right">Ações</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {budgets.map((item) => {
                const cat = categoryMap.get(item.category_id);
                const isEditing = editingId === item.id;
                const currentRectified = item.rectified_amount ?? item.initial_amount;

                return (
                  <tr key={item.id}>
                    <td className="py-3 px-4 font-medium text-white">
                      {cat?.name ?? 'Categoria'}
                    </td>
                    <td className="py-3 px-4 text-slate-400">
                      {item.counterparty || item.notes || '—'}
                    </td>
                    <td className="py-3 px-4 text-right text-slate-300">
                      {formatBRL(Number(item.initial_amount))}
                    </td>
                    <td className="py-3 px-4 text-right font-semibold text-teal-300">
                      {isEditing ? (
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          value={rectifiedInput}
                          onChange={(e) => setRectifiedInput(e.target.value)}
                          className="w-28 rounded bg-slate-800 border border-teal-300 px-2 py-1 text-right text-white text-sm"
                        />
                      ) : (
                        formatBRL(Number(currentRectified))
                      )}
                    </td>
                    <td className="py-3 px-4 text-right">
                      {isEditing ? (
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            onClick={() => saveRectification(item.id)}
                            className="p-1.5 rounded bg-teal-400 text-slate-950 text-white hover:bg-teal-300 cursor-pointer"
                            title="Salvar retificação"
                          >
                            <Check size={14} />
                          </button>
                          <button
                            onClick={() => setEditingId(null)}
                            className="p-1.5 rounded bg-slate-700 text-slate-200 hover:bg-slate-600 cursor-pointer"
                            title="Cancelar"
                          >
                            <X size={14} />
                          </button>
                        </div>
                      ) : (
                        <button
                          onClick={() => startRectify(item)}
                          className="inline-flex items-center gap-1 text-xs text-sky-400 hover:text-sky-300 cursor-pointer"
                        >
                          <Pencil size={13} />
                          <span>Retificar</span>
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}