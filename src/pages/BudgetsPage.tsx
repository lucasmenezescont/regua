import { useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  Plus,
  Pencil,
  Check,
  X,
  Download,
  Upload,
  CheckCircle2,
  Trash2,
  CopyPlus,
  CalendarRange,
  ArrowUpRight,
  ArrowDownRight,
  RotateCcw,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import { supabase } from '../lib/supabase';
import { useAuth } from '../contexts/AuthContext';
import type { Budget, Category, CategoryType } from '../types/database';
import { formatBRL } from '../lib/financeEngine';

const MONTHS = [
  'Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun',
  'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez',
];

type ListFilterType = 'all' | CategoryType;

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

function getPreviousMonthPeriod(currentYear: number, currentMonth: number): {
  year: number;
  month: number;
} {
  if (currentMonth === 1) {
    return { year: currentYear - 1, month: 12 };
  }
  return { year: currentYear, month: currentMonth - 1 };
}

function getEffectiveBudgetAmount(item: Budget): number {
  return item.rectified_amount !== null && item.rectified_amount !== undefined
    ? Number(item.rectified_amount)
    : Number(item.initial_amount);
}

export function BudgetsPage() {
  const { user } = useAuth();
  const now = new Date();

  const [year, setYear] = useState<number>(now.getFullYear());
  const [month, setMonth] = useState<number>(now.getMonth() + 1);
  const [categories, setCategories] = useState<Category[]>([]);
  const [budgets, setBudgets] = useState<Budget[]>([]);
  const [listFilter, setListFilter] = useState<ListFilterType>('all');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  // Painel expansível de importação CSV
  const [importOpen, setImportOpen] = useState(false);

  // Novo item de orçamento
  const [type, setType] = useState<CategoryType>('expense');
  const [categoryId, setCategoryId] = useState('');
  const [initialAmount, setInitialAmount] = useState('');
  const [counterparty, setCounterparty] = useState('');
  const [notes, setNotes] = useState('');
  const [repeatPickerOpen, setRepeatPickerOpen] = useState(false);
  const [selectedMonths, setSelectedMonths] = useState<number[]>([now.getMonth() + 1]);
  const [creating, setCreating] = useState(false);

  // Copiar do mês anterior
  const [copyingPrev, setCopyingPrev] = useState(false);

  // Edição completa do item de orçamento
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editType, setEditType] = useState<CategoryType>('expense');
  const [editCategoryId, setEditCategoryId] = useState('');
  const [editInitialInput, setEditInitialInput] = useState('');
  const [editRectifiedInput, setEditRectifiedInput] = useState('');
  const [editCounterparty, setEditCounterparty] = useState('');
  const [editNotes, setEditNotes] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);

  // Confirmação de exclusão inline
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  // Importação CSV
  const [budPreview, setBudPreview] = useState<ParsedBudgetRow[]>([]);
  const [importing, setImporting] = useState(false);

  const availableCategories = categories.filter((c) => c.is_active && c.type === type);
  const prevPeriod = getPreviousMonthPeriod(year, month);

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
    setSelectedMonths((prev) => (prev.includes(month) ? prev : [month, ...prev]));
  }, [month]);

  useEffect(() => {
    const first = categories.find((c) => c.is_active && c.type === type);
    setCategoryId(first ? first.id : '');
  }, [type, categories]);

  const toggleMonthSelection = (m: number) => {
    setSelectedMonths((prev) => {
      if (prev.includes(m)) {
        if (m === month && prev.length === 1) return prev;
        return prev.filter((item) => item !== m);
      }
      return [...prev, m].sort((a, b) => a - b);
    });
  };

  const selectRemainingMonths = () => {
    const remaining = Array.from({ length: 12 - month + 1 }, (_, i) => month + i);
    setSelectedMonths(remaining);
  };

  const clearExtraMonths = () => {
    setSelectedMonths([month]);
  };

  const handleCreateBudget = async (e: FormEvent) => {
    e.preventDefault();
    if (!user || !categoryId) return;
    setError(null);
    setFeedback(null);

    const parsed = Number(initialAmount);
    if (Number.isNaN(parsed) || parsed < 0) {
      setError('Informe um valor inicial válido.');
      return;
    }

    setCreating(true);

    const targetMonths = Array.from(new Set([month, ...selectedMonths])).sort(
      (a, b) => a - b
    );

    const cleanCounterparty = counterparty.trim() || null;
    const cleanNotes = notes.trim() || null;

    const rowsToInsert = targetMonths.map((targetMonth) => ({
      user_id: user.id,
      year,
      month: targetMonth,
      category_id: categoryId,
      type,
      initial_amount: parsed,
      rectified_amount: null,
      counterparty: cleanCounterparty,
      notes: cleanNotes,
    }));

    const { error: insertError } = await supabase.from('budgets').insert(rowsToInsert);

    setCreating(false);

    if (insertError) {
      setError(insertError.message);
      return;
    }

    const labels = targetMonths.map((m) => `${MONTHS[m - 1]}/${year}`).join(', ');
    setInitialAmount('');
    setCounterparty('');
    setNotes('');
    setSelectedMonths([month]);
    setRepeatPickerOpen(false);
    setFeedback(
      rowsToInsert.length > 1
        ? `Orçamento lançado para ${rowsToInsert.length} meses (${labels}).`
        : 'Item de orçamento adicionado.'
    );
    await loadData();
  };

  const handleCopyFromPreviousMonth = async () => {
    if (!user) return;
    setError(null);
    setFeedback(null);
    setCopyingPrev(true);

    const { data: prevBudgets, error: prevErr } = await supabase
      .from('budgets')
      .select('*')
      .eq('year', prevPeriod.year)
      .eq('month', prevPeriod.month);

    if (prevErr) {
      setCopyingPrev(false);
      setError(prevErr.message);
      return;
    }

    const sourceList = prevBudgets ?? [];
    if (sourceList.length === 0) {
      setCopyingPrev(false);
      setError(
        `Nenhum item de orçamento encontrado em ${MONTHS[prevPeriod.month - 1]}/${prevPeriod.year}.`
      );
      return;
    }

    const existingKeys = new Set(
      budgets.map(
        (b) =>
          `${b.category_id}::${b.type}::${normalizeStr(b.counterparty || '')}::${normalizeStr(b.notes || '')}`
      )
    );

    const newRows = sourceList
      .filter((item) => {
        const key = `${item.category_id}::${item.type}::${normalizeStr(item.counterparty || '')}::${normalizeStr(item.notes || '')}`;
        return !existingKeys.has(key);
      })
      .map((item) => ({
        user_id: user.id,
        year,
        month,
        category_id: item.category_id,
        type: item.type,
        initial_amount: getEffectiveBudgetAmount(item),
        rectified_amount: null,
        counterparty: item.counterparty,
        notes: item.notes,
      }));

    if (newRows.length === 0) {
      setCopyingPrev(false);
      setFeedback(
        `Todos os itens de ${MONTHS[prevPeriod.month - 1]}/${prevPeriod.year} já constam em ${MONTHS[month - 1]}/${year}.`
      );
      return;
    }

    const { error: insErr } = await supabase.from('budgets').insert(newRows);
    setCopyingPrev(false);

    if (insErr) {
      setError(insErr.message);
      return;
    }

    setFeedback(
      `${newRows.length} item(ns) copiado(s) de ${MONTHS[prevPeriod.month - 1]}/${prevPeriod.year} para ${MONTHS[month - 1]}/${year}.`
    );
    await loadData();
  };

  const startEditBudget = (item: Budget) => {
    setConfirmDeleteId(null);
    setError(null);
    setFeedback(null);
    setEditingId(item.id);
    setEditType(item.type);
    setEditCategoryId(item.category_id);
    setEditInitialInput(String(item.initial_amount));
    setEditRectifiedInput(
      item.rectified_amount !== null && item.rectified_amount !== undefined
        ? String(item.rectified_amount)
        : ''
    );
    setEditCounterparty(item.counterparty ?? '');
    setEditNotes(item.notes ?? '');
  };

  const handleEditTypeChange = (nextType: CategoryType) => {
    setEditType(nextType);
    const matching = categories.filter((c) => c.is_active && c.type === nextType);
    if (!matching.some((c) => c.id === editCategoryId)) {
      setEditCategoryId(matching[0]?.id ?? '');
    }
  };

  const saveBudgetEdit = async (id: string) => {
    if (!editCategoryId) {
      setError('Selecione uma categoria.');
      return;
    }

    const parsedInitial = parseNumberBR(editInitialInput);
    if (Number.isNaN(parsedInitial) || parsedInitial < 0) {
      setError('Valor inicial inválido.');
      return;
    }

    const trimmedRect = editRectifiedInput.trim();
    let parsedRect: number | null = null;
    if (trimmedRect) {
      const val = parseNumberBR(trimmedRect);
      if (Number.isNaN(val) || val < 0) {
        setError('Valor retificado inválido.');
        return;
      }
      parsedRect = val;
    }

    setSavingEdit(true);
    setError(null);
    setFeedback(null);

    const { error: updError } = await supabase
      .from('budgets')
      .update({
        type: editType,
        category_id: editCategoryId,
        initial_amount: parsedInitial,
        rectified_amount: parsedRect,
        counterparty: editCounterparty.trim() || null,
        notes: editNotes.trim() || null,
      })
      .eq('id', id);

    setSavingEdit(false);

    if (updError) {
      setError(updError.message);
      return;
    }

    setEditingId(null);
    setFeedback('Item de orçamento atualizado com sucesso.');
    await loadData();
  };

  const clearRectificationInEdit = async (id: string) => {
    setSavingEdit(true);
    const { error: updError } = await supabase
      .from('budgets')
      .update({ rectified_amount: null })
      .eq('id', id);
    setSavingEdit(false);

    if (updError) {
      setError(updError.message);
      return;
    }

    setEditRectifiedInput('');
    setEditingId(null);
    setFeedback('Retificação removida; item voltou ao orçado inicial.');
    await loadData();
  };

  const requestDelete = (id: string) => {
    setEditingId(null);
    setError(null);
    setFeedback(null);
    setConfirmDeleteId(id);
  };

  const handleDeleteBudget = async (id: string) => {
    setDeletingId(id);
    setError(null);
    setFeedback(null);

    const { error: delError } = await supabase.from('budgets').delete().eq('id', id);

    setDeletingId(null);
    setConfirmDeleteId(null);

    if (delError) {
      setError(delError.message);
      return;
    }

    setFeedback('Item de orçamento excluído com sucesso.');
    await loadData();
  };

  const handleBudgetFile = async (e: ChangeEvent<HTMLInputElement>) => {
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
      const rectRaw = cols[5]?.trim() ?? '';
      const rectVal = rectRaw ? parseNumberBR(rectRaw) : null;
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
    setImportOpen(false);
    setFeedback(`${validRows.length} item(ns) de orçamento importado(s).`);
    await loadData();
  };

  const categoryMap = new Map(categories.map((c) => [c.id, c]));

  const incomeBudgets = budgets.filter((b) => b.type === 'income');
  const expenseBudgets = budgets.filter((b) => b.type === 'expense');

  const totalInitialIncome = incomeBudgets.reduce(
    (s, b) => s + Number(b.initial_amount),
    0
  );
  const totalEffectiveIncome = incomeBudgets.reduce(
    (s, b) => s + getEffectiveBudgetAmount(b),
    0
  );

  const totalInitialExpense = expenseBudgets.reduce(
    (s, b) => s + Number(b.initial_amount),
    0
  );
  const totalEffectiveExpense = expenseBudgets.reduce(
    (s, b) => s + getEffectiveBudgetAmount(b),
    0
  );

  const projectedNetBalance = totalEffectiveIncome - totalEffectiveExpense;

  const filteredBudgets = budgets.filter((b) =>
    listFilter === 'all' ? true : b.type === listFilter
  );

  const activeTargetMonths = Array.from(new Set([month, ...selectedMonths])).sort(
    (a, b) => a - b
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold text-white">Orçamento Planejado e Retificado</h2>
          <p className="text-sm text-slate-400">
            Confronte receitas e despesas planejadas, edite qualquer campo, sinalize retificações ou importe via CSV.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setImportOpen((prev) => !prev)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 px-3 py-2 text-xs font-medium text-slate-200 transition cursor-pointer"
          >
            <Upload size={14} className="text-teal-300" />
            <span>Importar CSV</span>
            {importOpen ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
          </button>

          <button
            type="button"
            disabled={copyingPrev}
            onClick={handleCopyFromPreviousMonth}
            className="inline-flex items-center gap-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 disabled:opacity-50 px-3 py-2 text-xs font-medium text-teal-300 transition cursor-pointer"
            title={`Copiar itens de ${MONTHS[prevPeriod.month - 1]}/${prevPeriod.year}`}
          >
            <CopyPlus size={15} />
            <span>
              {copyingPrev
                ? 'Copiando...'
                : `Copiar de ${MONTHS[prevPeriod.month - 1]}/${prevPeriod.year}`}
            </span>
          </button>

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
        <div className="bg-teal-950/60 border border-teal-800 text-teal-300 text-sm p-3 rounded-xl flex items-center gap-2">
          <CheckCircle2 size={16} />
          <span>{feedback}</span>
        </div>
      )}

      {/* CONFRONTO RECEITA X DESPESA NO PERÍODO */}
      <section className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="bg-slate-900 border border-teal-900/50 rounded-2xl p-4 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-teal-300">
              Receitas Orçadas ({MONTHS[month - 1]}/{year})
            </span>
            <ArrowUpRight size={16} className="text-teal-300" />
          </div>
          <p className="text-xl font-bold text-teal-300">{formatBRL(totalEffectiveIncome)}</p>
          <p className="text-xs text-slate-400">
            Inicial: <span className="text-slate-200">{formatBRL(totalInitialIncome)}</span> • Vigente
          </p>
        </div>

        <div className="bg-slate-900 border border-rose-900/50 rounded-2xl p-4 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-rose-300">
              Despesas Orçadas ({MONTHS[month - 1]}/{year})
            </span>
            <ArrowDownRight size={16} className="text-rose-400" />
          </div>
          <p className="text-xl font-bold text-rose-400">{formatBRL(totalEffectiveExpense)}</p>
          <p className="text-xs text-slate-400">
            Inicial: <span className="text-slate-200">{formatBRL(totalInitialExpense)}</span> • Vigente
          </p>
        </div>

        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 space-y-2">
          <span className="text-xs font-medium text-slate-300">
            Confronto Previsto (Receita − Despesa Vigente)
          </span>
          <p
            className={`text-xl font-bold ${
              projectedNetBalance >= 0 ? 'text-teal-300' : 'text-rose-400'
            }`}
          >
            {formatBRL(projectedNetBalance)}
          </p>
          <p className="text-xs text-slate-400">
            {projectedNetBalance >= 0
              ? 'Superávit planejado no período'
              : 'Déficit planejado (despesas acima das receitas)'}
          </p>
        </div>
      </section>

      {/* PAINEL EXPANSÍVEL DE IMPORTAÇÃO CSV */}
      {importOpen && (
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 space-y-3">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1">
              <h3 className="text-white font-semibold text-sm">Importar Orçamento via CSV</h3>
              <p className="text-xs text-slate-400">
                Use separador <code>;</code> ou <code>,</code> e deixe{' '}
                <code>orcado_retificado</code> em branco quando o item ainda não tiver sido
                retificado.
              </p>
              <p className="text-xs text-slate-400">
                Colunas:{' '}
                <code>
                  ano;mes;categoria;tipo;orcado_inicial;orcado_retificado;fornecedor;observacao
                </code>
              </p>
            </div>
            <div className="flex items-center gap-3 shrink-0">
              <button
                type="button"
                onClick={() =>
                  downloadCsvTemplate(
                    'modelo_orcamento.csv',
                    `ano;mes;categoria;tipo;orcado_inicial;orcado_retificado;fornecedor;observacao\n${year};${month};Assinaturas Digitais;despesa;100.00;;Spotify;Plano mensal`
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
                <input
                  type="file"
                  accept=".csv,text/csv"
                  onChange={handleBudgetFile}
                  className="hidden"
                />
              </label>
            </div>
          </div>

          {budPreview.length > 0 && (
            <div className="space-y-2 pt-1">
              <div className="max-h-40 overflow-y-auto border border-slate-800 rounded-lg divide-y divide-slate-800 text-xs">
                {budPreview.map((row) => (
                  <div
                    key={row.lineNumber}
                    className="flex items-center justify-between px-3 py-1.5"
                  >
                    <span className="text-slate-200">
                      L{row.lineNumber}: {row.month}/{row.year} • {row.categoryName} •{' '}
                      {formatBRL(row.rectified_amount ?? row.initial_amount)}
                      {row.rectified_amount !== null ? ' (retificado)' : ''}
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
                className="bg-teal-400 hover:bg-teal-300 disabled:opacity-40 text-slate-950 text-xs font-semibold px-3.5 py-2 rounded-lg cursor-pointer"
              >
                {importing ? 'Importando...' : 'Confirmar Importação de Orçamento'}
              </button>
            </div>
          )}
        </div>
      )}

      {/* FORMULÁRIO DE NOVO ITEM */}
      <form
        onSubmit={handleCreateBudget}
        className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-4"
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 items-end">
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
            disabled={creating}
            className="inline-flex items-center justify-center gap-2 bg-teal-400 hover:bg-teal-300 disabled:opacity-50 text-slate-950 text-sm font-semibold px-4 py-2 rounded-lg cursor-pointer"
          >
            <Plus size={16} />
            <span>{creating ? 'Salvando...' : 'Adicionar'}</span>
          </button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1 border-t border-slate-800/70">
          <div className="flex-1 min-w-[200px]">
            <label className="sr-only">Observação opcional</label>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Observação opcional (ex.: reajuste previsto, parcela...)"
              className="w-full rounded-lg bg-slate-800/70 border border-slate-700/80 px-3 py-1.5 text-xs text-white"
            />
          </div>

          <button
            type="button"
            onClick={() => setRepeatPickerOpen((open) => !open)}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition cursor-pointer ${
              activeTargetMonths.length > 1 || repeatPickerOpen
                ? 'bg-teal-950/70 border-teal-700 text-teal-300'
                : 'bg-slate-800/80 border-slate-700 text-slate-300 hover:text-white'
            }`}
          >
            <CalendarRange size={14} />
            <span>
              Repetir
              {activeTargetMonths.length > 1
                ? ` (${activeTargetMonths.length} meses)`
                : ''}
            </span>
          </button>
        </div>

        {repeatPickerOpen && (
          <div className="rounded-xl bg-slate-800/60 border border-slate-700/80 p-3.5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs text-slate-300">
                Selecione os meses de <strong className="text-white">{year}</strong> para repetir este item:
              </p>
              <div className="flex items-center gap-3 text-xs">
                <button
                  type="button"
                  onClick={selectRemainingMonths}
                  className="text-teal-300 hover:underline cursor-pointer"
                >
                  {MONTHS[month - 1]} a Dez/{year}
                </button>
                <button
                  type="button"
                  onClick={clearExtraMonths}
                  className="text-slate-400 hover:text-slate-200 cursor-pointer"
                >
                  Apenas {MONTHS[month - 1]}
                </button>
              </div>
            </div>

            <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
              {MONTHS.map((label, idx) => {
                const mNum = idx + 1;
                const isSelected = activeTargetMonths.includes(mNum);
                const isCurrentMonth = mNum === month;

                return (
                  <button
                    key={label}
                    type="button"
                    onClick={() => toggleMonthSelection(mNum)}
                    className={`flex items-center justify-between rounded-lg border px-2.5 py-1.5 text-xs font-medium transition cursor-pointer ${
                      isSelected
                        ? 'bg-teal-400/15 border-teal-400 text-teal-200'
                        : 'bg-slate-900/70 border-slate-700 text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    <span>{label}</span>
                    {isCurrentMonth && (
                      <span className="text-[10px] text-teal-300/80">base</span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </form>

      {/* FILTRO RÁPIDO + TABELA DE ITENS LANÇADOS */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="inline-flex rounded-lg bg-slate-900 p-1 border border-slate-800">
            {(
              [
                ['all', `Todos (${budgets.length})`],
                ['income', `Receitas (${incomeBudgets.length})`],
                ['expense', `Despesas (${expenseBudgets.length})`],
              ] as [ListFilterType, string][]
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setListFilter(key)}
                className={`px-3 py-1 rounded-md text-xs font-medium transition cursor-pointer ${
                  listFilter === key
                    ? 'bg-teal-400 text-slate-950 font-semibold'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="bg-slate-900 border border-slate-800 rounded-2xl overflow-x-auto">
          {loading ? (
            <p className="p-5 text-sm text-slate-400">Carregando...</p>
          ) : filteredBudgets.length === 0 ? (
            <p className="p-5 text-sm text-slate-400">
              {budgets.length === 0
                ? 'Nenhum item de orçamento neste período.'
                : 'Nenhum item encontrado para o filtro selecionado.'}
            </p>
          ) : (
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-800 text-xs text-slate-400">
                <tr>
                  <th className="py-3 px-4">Tipo</th>
                  <th className="py-3 px-4">Categoria</th>
                  <th className="py-3 px-4">Fornecedor / Obs.</th>
                  <th className="py-3 px-4 text-right">Inicial</th>
                  <th className="py-3 px-4 text-right">Retificado Atual</th>
                  <th className="py-3 px-4 text-right">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {filteredBudgets.map((item) => {
                  const cat = categoryMap.get(item.category_id);
                  const isIncome = item.type === 'income';
                  const isEditing = editingId === item.id;
                  const isConfirmingDelete = confirmDeleteId === item.id;
                  const isDeleting = deletingId === item.id;
                  const hasRectification =
                    item.rectified_amount !== null && item.rectified_amount !== undefined;

                  const editMatchingCats = categories.filter(
                    (c) => c.is_active && c.type === editType
                  );

                  if (isEditing) {
                    return (
                      <tr
                        key={item.id}
                        className="bg-slate-800/60 border-l-2 border-l-teal-400"
                      >
                        <td className="py-3 px-4 align-top">
                          <select
                            value={editType}
                            onChange={(e) =>
                              handleEditTypeChange(e.target.value as CategoryType)
                            }
                            className="rounded-lg bg-slate-900 border border-slate-700 px-2.5 py-1.5 text-xs text-white"
                          >
                            <option value="expense">Despesa</option>
                            <option value="income">Receita</option>
                          </select>
                        </td>

                        <td className="py-3 px-4 align-top">
                          <select
                            value={editCategoryId}
                            onChange={(e) => setEditCategoryId(e.target.value)}
                            className="w-full min-w-[160px] rounded-lg bg-slate-900 border border-slate-700 px-2.5 py-1.5 text-xs text-white"
                          >
                            {editMatchingCats.map((c) => (
                              <option key={c.id} value={c.id}>
                                {c.name}
                              </option>
                            ))}
                          </select>
                        </td>

                        <td className="py-3 px-4 align-top space-y-1.5 min-w-[200px]">
                          <input
                            type="text"
                            value={editCounterparty}
                            onChange={(e) => setEditCounterparty(e.target.value)}
                            placeholder="Fornecedor / item (opcional)"
                            className="w-full rounded-lg bg-slate-900 border border-slate-700 px-2.5 py-1.5 text-xs text-white"
                          />
                          <input
                            type="text"
                            value={editNotes}
                            onChange={(e) => setEditNotes(e.target.value)}
                            placeholder="Observação (opcional)"
                            className="w-full rounded-lg bg-slate-900 border border-slate-700 px-2.5 py-1.5 text-xs text-slate-200"
                          />
                        </td>

                        <td className="py-3 px-4 align-top text-right">
                          <input
                            type="number"
                            step="0.01"
                            min="0"
                            value={editInitialInput}
                            onChange={(e) => setEditInitialInput(e.target.value)}
                            className="w-28 rounded-lg bg-slate-900 border border-slate-700 px-2.5 py-1.5 text-right text-xs text-white"
                          />
                        </td>

                        <td className="py-3 px-4 align-top text-right">
                          <input
                            type="number"
                            step="0.01"
                            min="0"
                            value={editRectifiedInput}
                            onChange={(e) => setEditRectifiedInput(e.target.value)}
                            placeholder="Sem retif."
                            className="w-28 rounded-lg bg-slate-900 border border-teal-400 px-2.5 py-1.5 text-right text-xs text-white"
                          />
                        </td>

                        <td className="py-3 px-4 align-top text-right">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={savingEdit}
                              onClick={() => saveBudgetEdit(item.id)}
                              className="p-1.5 rounded bg-teal-400 text-slate-950 hover:bg-teal-300 disabled:opacity-50 cursor-pointer"
                              title="Salvar alterações"
                            >
                              <Check size={14} />
                            </button>
                            {hasRectification && (
                              <button
                                type="button"
                                disabled={savingEdit}
                                onClick={() => clearRectificationInEdit(item.id)}
                                className="p-1.5 rounded bg-amber-950/80 border border-amber-800 text-amber-300 hover:bg-amber-900 disabled:opacity-50 cursor-pointer"
                                title="Desfazer retificação (voltar ao inicial)"
                              >
                                <RotateCcw size={14} />
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={savingEdit}
                              onClick={() => setEditingId(null)}
                              className="p-1.5 rounded bg-slate-700 text-slate-200 hover:bg-slate-600 cursor-pointer"
                              title="Cancelar edição"
                            >
                              <X size={14} />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  }

                  const rowTone = isConfirmingDelete
                    ? 'bg-rose-950/25 border-l-2 border-l-rose-500'
                    : isIncome
                    ? 'border-l-2 border-l-teal-400/80 hover:bg-teal-950/10'
                    : 'border-l-2 border-l-rose-400/70 hover:bg-rose-950/10';

                  return (
                    <tr key={item.id} className={rowTone}>
                      <td className="py-3 px-4">
                        <span
                          className={`inline-flex items-center gap-1 text-xs font-medium px-2 py-0.5 rounded-md ${
                            isIncome
                              ? 'bg-teal-950/80 text-teal-300 border border-teal-800/60'
                              : 'bg-rose-950/70 text-rose-300 border border-rose-800/60'
                          }`}
                        >
                          {isIncome ? (
                            <ArrowUpRight size={12} />
                          ) : (
                            <ArrowDownRight size={12} />
                          )}
                          <span>{isIncome ? 'Receita' : 'Despesa'}</span>
                        </span>
                      </td>
                      <td className="py-3 px-4 font-medium text-white">
                        {cat?.name ?? 'Categoria'}
                      </td>
                      <td className="py-3 px-4 text-slate-400">
                        {[item.counterparty, item.notes].filter(Boolean).join(' • ') || '—'}
                      </td>
                      <td
                        className={`py-3 px-4 text-right ${
                          !hasRectification
                            ? isIncome
                              ? 'font-semibold text-teal-300'
                              : 'font-semibold text-rose-300'
                            : 'text-slate-300'
                        }`}
                      >
                        {formatBRL(Number(item.initial_amount))}
                      </td>
                      <td className="py-3 px-4 text-right">
                        {hasRectification ? (
                          <div className="inline-flex items-center justify-end gap-1.5">
                            <span className="text-[10px] uppercase tracking-wide px-1.5 py-0.5 rounded bg-amber-950/80 text-amber-300 border border-amber-800/60">
                              Ret.
                            </span>
                            <span
                              className={`font-semibold ${
                                isIncome ? 'text-teal-300' : 'text-rose-300'
                              }`}
                            >
                              {formatBRL(Number(item.rectified_amount))}
                            </span>
                          </div>
                        ) : (
                          <span className="text-slate-600">—</span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right">
                        {isConfirmingDelete ? (
                          <div className="inline-flex items-center gap-2">
                            <span className="text-xs text-rose-300 font-medium">
                              Confirmar exclusão?
                            </span>
                            <button
                              type="button"
                              disabled={isDeleting}
                              onClick={() => handleDeleteBudget(item.id)}
                              className="px-2.5 py-1 rounded bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
                            >
                              {isDeleting ? 'Excluindo...' : 'Sim, excluir'}
                            </button>
                            <button
                              type="button"
                              disabled={isDeleting}
                              onClick={() => setConfirmDeleteId(null)}
                              className="px-2.5 py-1 rounded bg-slate-700 hover:bg-slate-600 text-slate-200 text-xs cursor-pointer"
                            >
                              Cancelar
                            </button>
                          </div>
                        ) : (
                          <div className="inline-flex items-center gap-3">
                            <button
                              type="button"
                              onClick={() => startEditBudget(item)}
                              className="inline-flex items-center gap-1 text-xs text-sky-400 hover:text-sky-300 cursor-pointer"
                              title="Editar item de orçamento"
                            >
                              <Pencil size={13} />
                              <span>Editar</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => requestDelete(item.id)}
                              className="inline-flex items-center gap-1 text-xs text-slate-400 hover:text-rose-400 cursor-pointer"
                              title="Excluir item de orçamento"
                            >
                              <Trash2 size={13} />
                              <span>Excluir</span>
                            </button>
                          </div>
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
    </div>
  );
}