import { useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  Landmark,
  CreditCard,
  Tags,
  Plus,
  CheckCircle2,
  Upload,
  Download,
  Sparkles,
  Pencil,
  Check,
  X,
} from 'lucide-react';
import { supabase } from '../lib/supabase';
import { useAuth } from '../contexts/AuthContext';
import type {
  Account,
  AccountType,
  Category,
  CategoryPriority,
  CategoryType,
} from '../types/database';
import { formatBRL } from '../lib/financeEngine';
import { DEFAULT_CATEGORIES } from '../lib/defaultCategories';

const ACCOUNT_TYPE_LABELS: Record<AccountType, string> = {
  checking: 'Conta Corrente',
  savings: 'Poupança / Investimento',
  cash: 'Carteira / Dinheiro',
  credit_card: 'Cartão de Crédito',
};

const PRIORITY_LABELS: Record<CategoryPriority, string> = {
  critical: 'Crítica',
  essential: 'Essencial',
  important: 'Importante',
  adjustable: 'Ajustável',
  superfluous: 'Supérflua',
};

interface ParsedCategoryRow {
  lineNumber: number;
  name: string;
  type: CategoryType;
  class_name: string | null;
  priority: CategoryPriority | null;
  color: string;
  error?: string;
}

interface ParsedAccountRow {
  lineNumber: number;
  name: string;
  type: AccountType;
  initial_balance: number;
  initial_balance_date: string;
  closing_day: number | null;
  due_day: number | null;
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

function parseDateFlexible(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
  const brMatch = trimmed.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (brMatch) {
    const [, dd, mm, yyyy] = brMatch;
    return `${yyyy}-${mm}-${dd}`;
  }
  return null;
}

function parseCategoryType(raw: string): CategoryType | null {
  const norm = normalizeStr(raw);
  if (['expense', 'despesa', 'saida', 'gasto', 'd'].includes(norm)) return 'expense';
  if (['income', 'receita', 'entrada', 'ganho', 'r'].includes(norm)) return 'income';
  return null;
}

function parseCategoryPriority(raw: string): CategoryPriority | null | 'invalid' {
  const norm = normalizeStr(raw);
  if (!norm) return null;
  if (['critical', 'critica', 'critico'].includes(norm)) return 'critical';
  if (['essential', 'essencial'].includes(norm)) return 'essential';
  if (['important', 'importante'].includes(norm)) return 'important';
  if (['adjustable', 'ajustavel'].includes(norm)) return 'adjustable';
  if (['superfluous', 'superflua', 'superfluo'].includes(norm)) return 'superfluous';
  return 'invalid';
}

function parseAccountType(raw: string): AccountType | null {
  const norm = normalizeStr(raw);
  if (['checking', 'conta_corrente', 'conta corrente', 'corrente'].includes(norm)) {
    return 'checking';
  }
  if (
    ['savings', 'poupanca', 'investimento', 'reserva', 'poupanca / investimento'].includes(norm)
  ) {
    return 'savings';
  }
  if (['cash', 'carteira', 'dinheiro', 'carteira / dinheiro'].includes(norm)) {
    return 'cash';
  }
  if (['credit_card', 'cartao_credito', 'cartao de credito', 'cartao'].includes(norm)) {
    return 'credit_card';
  }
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

export function SettingsPage() {
  const { user } = useAuth();
  const today = new Date().toISOString().slice(0, 10);

  const [accounts, setAccounts] = useState<Account[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [loading, setLoading] = useState(true);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Formulário de Conta / Cartão
  const [accName, setAccName] = useState('');
  const [accType, setAccType] = useState<AccountType>('checking');
  const [initialBalance, setInitialBalance] = useState('0');
  const [initialBalanceDate, setInitialBalanceDate] = useState(today);
  const [closingDay, setClosingDay] = useState('');
  const [dueDay, setDueDay] = useState('');

  // Formulário de Nova Categoria
  const [catName, setCatName] = useState('');
  const [catType, setCatType] = useState<CategoryType>('expense');
  const [catClass, setCatClass] = useState('');
  const [catPriority, setCatPriority] = useState<CategoryPriority | ''>('essential');
  const [catColor, setCatColor] = useState('#5eead4');
  const [seedingDefaults, setSeedingDefaults] = useState(false);

  // Edição inline de Categoria
  const [editingCatId, setEditingCatId] = useState<string | null>(null);
  const [editCatName, setEditCatName] = useState('');
  const [editCatClass, setEditCatClass] = useState('');
  const [editCatPriority, setEditCatPriority] = useState<CategoryPriority | ''>('');
  const [editCatColor, setEditCatColor] = useState('#5eead4');
  const [editCatActive, setEditCatActive] = useState(true);
  const [savingCatEdit, setSavingCatEdit] = useState(false);

  // Prévia de importação CSV
  const [catPreview, setCatPreview] = useState<ParsedCategoryRow[]>([]);
  const [accPreview, setAccPreview] = useState<ParsedAccountRow[]>([]);
  const [importingCats, setImportingCats] = useState(false);
  const [importingAccs, setImportingAccs] = useState(false);

  const loadData = async () => {
    if (!user) return;
    setLoading(true);
    setError(null);

    const [accRes, catRes] = await Promise.all([
      supabase.from('accounts').select('*').order('created_at', { ascending: true }),
      supabase.from('categories').select('*').order('name', { ascending: true }),
    ]);

    if (accRes.error || catRes.error) {
      setError(accRes.error?.message || catRes.error?.message || 'Erro ao carregar dados.');
    } else {
      setAccounts(accRes.data ?? []);
      setCategories(catRes.data ?? []);
    }
    setLoading(false);
  };

  useEffect(() => {
    loadData();
  }, [user]);

  const handleLoadDefaultCategories = async () => {
    if (!user) return;
    setError(null);
    setFeedback(null);
    setSeedingDefaults(true);

    const existingSet = new Set(
      categories.map((c) => `${c.type}::${normalizeStr(c.name)}`)
    );

    const missingDefaults = DEFAULT_CATEGORIES.filter(
      (item) => !existingSet.has(`${item.type}::${normalizeStr(item.name)}`)
    );

    if (missingDefaults.length === 0) {
      setSeedingDefaults(false);
      setFeedback('Todas as categorias padrão da Régua já estão cadastradas.');
      return;
    }

    const { error: insertError } = await supabase.from('categories').insert(
      missingDefaults.map((item) => ({
        user_id: user.id,
        name: item.name,
        type: item.type,
        class_name: item.class_name,
        priority: item.type === 'expense' ? item.priority : null,
        color: item.color,
        is_active: true,
      }))
    );

    setSeedingDefaults(false);

    if (insertError) {
      setError(insertError.message);
      return;
    }

    setFeedback(
      `${missingDefaults.length} categoria(s) padrão carregada(s) com sucesso.`
    );
    await loadData();
  };

  const handleCreateAccount = async (e: FormEvent) => {
    e.preventDefault();
    if (!user) return;
    setError(null);
    setFeedback(null);

    const isCard = accType === 'credit_card';

    const { error: insertError } = await supabase.from('accounts').insert({
      user_id: user.id,
      name: accName.trim(),
      type: accType,
      initial_balance: Number(initialBalance) || 0,
      initial_balance_date: initialBalanceDate,
      closing_day: isCard && closingDay ? Number(closingDay) : null,
      due_day: isCard && dueDay ? Number(dueDay) : null,
      is_active: true,
    });

    if (insertError) {
      setError(insertError.message);
      return;
    }

    setAccName('');
    setInitialBalance('0');
    setClosingDay('');
    setDueDay('');
    setFeedback('Conta cadastrada com sucesso.');
    await loadData();
  };

  const handleCreateCategory = async (e: FormEvent) => {
    e.preventDefault();
    if (!user) return;
    setError(null);
    setFeedback(null);

    const priorityToSave: CategoryPriority | null =
      catType === 'expense' && catPriority ? catPriority : null;

    const { error: insertError } = await supabase.from('categories').insert({
      user_id: user.id,
      name: catName.trim(),
      type: catType,
      class_name: catClass.trim() || null,
      priority: priorityToSave,
      color: catColor,
      is_active: true,
    });

    if (insertError) {
      setError(insertError.message);
      return;
    }

    setCatName('');
    setCatClass('');
    setFeedback('Categoria criada com sucesso.');
    await loadData();
  };

  const startEditCategory = (cat: Category) => {
    setError(null);
    setFeedback(null);
    setEditingCatId(cat.id);
    setEditCatName(cat.name);
    setEditCatClass(cat.class_name ?? '');
    setEditCatPriority(cat.type === 'expense' ? (cat.priority ?? '') : '');
    setEditCatColor(cat.color || '#5eead4');
    setEditCatActive(cat.is_active);
  };

  const cancelEditCategory = () => {
    setEditingCatId(null);
  };

  const handleSaveCategoryEdit = async (cat: Category) => {
    if (!user) return;
    const trimmedName = editCatName.trim();
    if (!trimmedName) {
      setError('O nome da categoria não pode ficar vazio.');
      return;
    }

    setSavingCatEdit(true);
    setError(null);
    setFeedback(null);

    const priorityToSave: CategoryPriority | null =
      cat.type === 'expense' && editCatPriority ? editCatPriority : null;

    const { error: updateError } = await supabase
      .from('categories')
      .update({
        name: trimmedName,
        class_name: editCatClass.trim() || null,
        priority: priorityToSave,
        color: editCatColor,
        is_active: editCatActive,
      })
      .eq('id', cat.id);

    setSavingCatEdit(false);

    if (updateError) {
      setError(updateError.message);
      return;
    }

    setEditingCatId(null);
    setFeedback(`Categoria "${trimmedName}" atualizada com sucesso.`);
    await loadData();
  };

  const handleCategoryFile = async (e: ChangeEvent<HTMLInputElement>) => {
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
      setError('Arquivo de categorias vazio.');
      return;
    }

    const delimiter = detectDelimiter(lines[0]);
    const firstCols = splitCsvLine(lines[0], delimiter).map((c) => normalizeStr(c));
    const hasHeader = firstCols.includes('nome') || firstCols.includes('tipo');
    const dataLines = hasHeader ? lines.slice(1) : lines;

    const parsed: ParsedCategoryRow[] = dataLines.map((line, index) => {
      const lineNumber = index + (hasHeader ? 2 : 1);
      const cols = splitCsvLine(line, delimiter);
      const name = cols[0] || '';
      const parsedType = parseCategoryType(cols[1] || '');
      const className = cols[2]?.trim() || null;
      const rawPriority = cols[3] || '';
      const color = cols[4] && /^#[0-9a-fA-F]{6}$/.test(cols[4]) ? cols[4] : '#5eead4';

      let rowError: string | undefined;
      if (!name) {
        rowError = 'Nome obrigatório';
      } else if (!parsedType) {
        rowError = 'Tipo inválido (use despesa ou receita)';
      }

      let resolvedPriority: CategoryPriority | null = null;
      if (!rowError && parsedType === 'expense') {
        const prioResult = parseCategoryPriority(rawPriority);
        if (prioResult === 'invalid') {
          rowError = 'Prioridade inválida (use critica, essencial, importante, ajustavel ou superflua)';
        } else {
          resolvedPriority = prioResult;
        }
      }

      if (!rowError && parsedType) {
        const exists = categories.some(
          (c) => c.type === parsedType && normalizeStr(c.name) === normalizeStr(name)
        );
        if (exists) {
          rowError = 'Já cadastrada';
        }
      }

      return {
        lineNumber,
        name,
        type: parsedType ?? 'expense',
        class_name: className,
        priority: resolvedPriority,
        color,
        error: rowError,
      };
    });

    setCatPreview(parsed);
    e.target.value = '';
  };

  const handleImportCategories = async () => {
    if (!user) return;
    const validRows = catPreview.filter((r) => !r.error);
    if (validRows.length === 0) return;

    setImportingCats(true);
    setError(null);

    const { error: insErr } = await supabase.from('categories').insert(
      validRows.map((r) => ({
        user_id: user.id,
        name: r.name,
        type: r.type,
        class_name: r.class_name,
        priority: r.type === 'expense' ? r.priority : null,
        color: r.color,
        is_active: true,
      }))
    );

    setImportingCats(false);
    if (insErr) {
      setError(insErr.message);
      return;
    }

    setCatPreview([]);
    setFeedback(`${validRows.length} categoria(s) importada(s) com sucesso.`);
    await loadData();
  };

  const handleAccountFile = async (e: ChangeEvent<HTMLInputElement>) => {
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
      setError('Arquivo de contas vazio.');
      return;
    }

    const delimiter = detectDelimiter(lines[0]);
    const firstCols = splitCsvLine(lines[0], delimiter).map((c) => normalizeStr(c));
    const hasHeader = firstCols.includes('nome') || firstCols.includes('saldo_inicial');
    const dataLines = hasHeader ? lines.slice(1) : lines;

    const parsed: ParsedAccountRow[] = dataLines.map((line, index) => {
      const lineNumber = index + (hasHeader ? 2 : 1);
      const cols = splitCsvLine(line, delimiter);
      const name = cols[0] || '';
      const parsedType = parseAccountType(cols[1] || '');
      const bal = cols[2] ? parseNumberBR(cols[2]) : 0;
      const baseDate = parseDateFlexible(cols[3] || '') || today;
      const cDay = cols[4] ? Number(cols[4]) : null;
      const dDay = cols[5] ? Number(cols[5]) : null;

      let rowError: string | undefined;
      if (!name) {
        rowError = 'Nome obrigatório';
      } else if (!parsedType) {
        rowError = 'Tipo inválido (conta_corrente, poupanca, carteira, cartao_credito)';
      } else if (Number.isNaN(bal)) {
        rowError = 'Saldo inicial inválido';
      } else if (parsedType === 'credit_card') {
        if (cDay !== null && (Number.isNaN(cDay) || cDay < 1 || cDay > 31)) {
          rowError = 'Dia de fechamento inválido (1 a 31)';
        } else if (dDay !== null && (Number.isNaN(dDay) || dDay < 1 || dDay > 31)) {
          rowError = 'Dia de vencimento inválido (1 a 31)';
        }
      }

      return {
        lineNumber,
        name,
        type: parsedType ?? 'checking',
        initial_balance: Number.isNaN(bal) ? 0 : bal,
        initial_balance_date: baseDate,
        closing_day: parsedType === 'credit_card' && cDay ? cDay : null,
        due_day: parsedType === 'credit_card' && dDay ? dDay : null,
        error: rowError,
      };
    });

    setAccPreview(parsed);
    e.target.value = '';
  };

  const handleImportAccounts = async () => {
    if (!user) return;
    const validRows = accPreview.filter((r) => !r.error);
    if (validRows.length === 0) return;

    setImportingAccs(true);
    setError(null);

    const { error: insErr } = await supabase.from('accounts').insert(
      validRows.map((r) => ({
        user_id: user.id,
        name: r.name,
        type: r.type,
        initial_balance: r.initial_balance,
        initial_balance_date: r.initial_balance_date,
        closing_day: r.closing_day,
        due_day: r.due_day,
        is_active: true,
      }))
    );

    setImportingAccs(false);
    if (insErr) {
      setError(insErr.message);
      return;
    }

    setAccPreview([]);
    setFeedback(`${validRows.length} conta(s) importada(s) com sucesso.`);
    await loadData();
  };

  return (
    <div className="space-y-8">
      <div>
        <h2 className="text-2xl font-bold text-white">Contas e Categorias</h2>
        <p className="text-sm text-slate-400">
          Cadastre e edite contas, cartões e categorias personalizadas, carregue padrões iniciais ou importe via CSV.
        </p>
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

      {/* IMPORTAÇÃO EM LOTE VIA CSV */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* CSV CONTAS */}
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="text-white font-semibold text-sm">Importar Contas / Cartões (CSV)</h3>
              <p className="text-xs text-slate-400">
                Colunas: <code>nome;tipo;saldo_inicial;data_base;dia_fechamento;dia_vencimento</code>
              </p>
            </div>
            <button
              type="button"
              onClick={() =>
                downloadCsvTemplate(
                  'modelo_contas.csv',
                  `nome;tipo;saldo_inicial;data_base;dia_fechamento;dia_vencimento\nConta Corrente;conta_corrente;1500.00;${today};;\nCartão Nubank;cartao_credito;0.00;${today};28;5`
                )
              }
              className="inline-flex items-center gap-1.5 text-xs text-sky-400 hover:text-sky-300 cursor-pointer"
            >
              <Download size={14} />
              <span>Baixar modelo</span>
            </button>
          </div>

          <label className="inline-flex items-center gap-2 bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs font-medium px-3 py-2 rounded-lg cursor-pointer">
            <Upload size={14} />
            <span>Selecionar CSV de Contas</span>
            <input type="file" accept=".csv,text/csv" onChange={handleAccountFile} className="hidden" />
          </label>

          {accPreview.length > 0 && (
            <div className="space-y-2 pt-2">
              <div className="max-h-40 overflow-y-auto border border-slate-800 rounded-lg divide-y divide-slate-800 text-xs">
                {accPreview.map((row) => (
                  <div key={row.lineNumber} className="flex items-center justify-between px-3 py-1.5">
                    <span className="text-slate-200">
                      L{row.lineNumber}: {row.name} ({formatBRL(row.initial_balance)})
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
                disabled={importingAccs || accPreview.every((r) => Boolean(r.error))}
                onClick={handleImportAccounts}
                className="bg-teal-400 hover:bg-teal-300 disabled:opacity-40 text-slate-950 text-xs font-semibold px-3.5 py-2 rounded-lg cursor-pointer"
              >
                {importingAccs ? 'Importando...' : 'Confirmar Importação de Contas'}
              </button>
            </div>
          )}
        </div>

        {/* CSV CATEGORIAS */}
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="text-white font-semibold text-sm">Importar Categorias (CSV)</h3>
              <p className="text-xs text-slate-400">
                Colunas: <code>nome;tipo;classe;prioridade;cor</code>
              </p>
            </div>
            <button
              type="button"
              onClick={() =>
                downloadCsvTemplate(
                  'modelo_categorias.csv',
                  'nome;tipo;classe;prioridade;cor\nSupermercado / Mercearia;despesa;Alimentação;essencial;#5eead4\nAssinaturas Digitais;despesa;Lazer;ajustavel;#38bdf8\nTrabalho Assalariado;receita;Serviços Prestados;;#2dd4bf'
                )
              }
              className="inline-flex items-center gap-1.5 text-xs text-sky-400 hover:text-sky-300 cursor-pointer"
            >
              <Download size={14} />
              <span>Baixar modelo</span>
            </button>
          </div>

          <label className="inline-flex items-center gap-2 bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs font-medium px-3 py-2 rounded-lg cursor-pointer">
            <Upload size={14} />
            <span>Selecionar CSV de Categorias</span>
            <input type="file" accept=".csv,text/csv" onChange={handleCategoryFile} className="hidden" />
          </label>

          {catPreview.length > 0 && (
            <div className="space-y-2 pt-2">
              <div className="max-h-40 overflow-y-auto border border-slate-800 rounded-lg divide-y divide-slate-800 text-xs">
                {catPreview.map((row) => (
                  <div key={row.lineNumber} className="flex items-center justify-between px-3 py-1.5">
                    <span className="text-slate-200">
                      L{row.lineNumber}: {row.name} ({row.type === 'income' ? 'Receita' : 'Despesa'}
                      {row.class_name ? ` • ${row.class_name}` : ''})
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
                disabled={importingCats || catPreview.every((r) => Boolean(r.error))}
                onClick={handleImportCategories}
                className="bg-teal-400 hover:bg-teal-300 disabled:opacity-40 text-slate-950 text-xs font-semibold px-3.5 py-2 rounded-lg cursor-pointer"
              >
                {importingCats ? 'Importando...' : 'Confirmar Importação de Categorias'}
              </button>
            </div>
          )}
        </div>
      </section>

      {/* BLOCO 1: CONTAS E CARTÕES */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <form
          onSubmit={handleCreateAccount}
          className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-4"
        >
          <div className="flex items-center gap-2 text-white font-semibold">
            <Landmark size={18} className="text-teal-300" />
            <h3>Nova Conta ou Cartão</h3>
          </div>

          <div>
            <label className="block text-xs text-slate-400 mb-1">Nome</label>
            <input
              type="text"
              required
              value={accName}
              onChange={(e) => setAccName(e.target.value)}
              placeholder="Ex.: Conta Corrente Inter, Cartão Nubank"
              className="w-full rounded-lg bg-slate-800 border border-slate-700 px-3 py-2 text-sm text-white"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-slate-400 mb-1">Tipo</label>
              <select
                value={accType}
                onChange={(e) => setAccType(e.target.value as AccountType)}
                className="w-full rounded-lg bg-slate-800 border border-slate-700 px-3 py-2 text-sm text-white"
              >
                <option value="checking">Conta Corrente</option>
                <option value="savings">Poupança / Investimento</option>
                <option value="cash">Carteira / Dinheiro</option>
                <option value="credit_card">Cartão de Crédito</option>
              </select>
            </div>

            <div>
              <label className="block text-xs text-slate-400 mb-1">
                {accType === 'credit_card' ? 'Saldo Inicial da Fatura (R$)' : 'Saldo Inicial (R$)'}
              </label>
              <input
                type="number"
                step="0.01"
                required
                value={initialBalance}
                onChange={(e) => setInitialBalance(e.target.value)}
                className="w-full rounded-lg bg-slate-800 border border-slate-700 px-3 py-2 text-sm text-white"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs text-slate-400 mb-1">Data Base do Saldo</label>
              <input
                type="date"
                required
                value={initialBalanceDate}
                onChange={(e) => setInitialBalanceDate(e.target.value)}
                className="w-full rounded-lg bg-slate-800 border border-slate-700 px-3 py-2 text-sm text-white"
              />
            </div>

            {accType === 'credit_card' && (
              <>
                <div>
                  <label className="block text-xs text-slate-400 mb-1">Dia Fechamento</label>
                  <input
                    type="number"
                    min={1}
                    max={31}
                    value={closingDay}
                    onChange={(e) => setClosingDay(e.target.value)}
                    placeholder="Ex.: 28"
                    className="w-full rounded-lg bg-slate-800 border border-slate-700 px-3 py-2 text-sm text-white"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-400 mb-1">Dia Vencimento</label>
                  <input
                    type="number"
                    min={1}
                    max={31}
                    value={dueDay}
                    onChange={(e) => setDueDay(e.target.value)}
                    placeholder="Ex.: 5"
                    className="w-full rounded-lg bg-slate-800 border border-slate-700 px-3 py-2 text-sm text-white"
                  />
                </div>
              </>
            )}
          </div>

          <button
            type="submit"
            className="inline-flex items-center gap-2 bg-teal-400 hover:bg-teal-300 text-slate-950 text-sm font-semibold px-4 py-2 rounded-lg cursor-pointer"
          >
            <Plus size={16} />
            <span>Salvar Conta</span>
          </button>
        </form>

        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5">
          <h3 className="text-white font-semibold mb-4">Contas Cadastradas</h3>
          {loading ? (
            <p className="text-sm text-slate-400">Carregando...</p>
          ) : accounts.length === 0 ? (
            <p className="text-sm text-slate-400">Nenhuma conta cadastrada ainda.</p>
          ) : (
            <ul className="space-y-2.5">
              {accounts.map((acc) => (
                <li
                  key={acc.id}
                  className="flex items-center justify-between bg-slate-800/70 border border-slate-700/60 rounded-xl px-4 py-3"
                >
                  <div className="flex items-center gap-3">
                    {acc.type === 'credit_card' ? (
                      <CreditCard size={18} className="text-amber-400" />
                    ) : (
                      <Landmark size={18} className="text-teal-300" />
                    )}
                    <div>
                      <p className="text-sm font-medium text-white">{acc.name}</p>
                      <p className="text-xs text-slate-400">
                        {ACCOUNT_TYPE_LABELS[acc.type]} • Base: {acc.initial_balance_date}
                      </p>
                    </div>
                  </div>
                  <span className="text-sm font-semibold text-slate-200">
                    {formatBRL(Number(acc.initial_balance))}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      {/* BLOCO 2: CATEGORIAS PERSONALIZADAS */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <form
          onSubmit={handleCreateCategory}
          className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-white font-semibold">
              <Tags size={18} className="text-sky-400" />
              <h3>Nova Categoria</h3>
            </div>

            <button
              type="button"
              disabled={seedingDefaults}
              onClick={handleLoadDefaultCategories}
              className="inline-flex items-center gap-1.5 text-xs bg-slate-800 hover:bg-slate-700 border border-slate-700 text-teal-300 font-medium px-3 py-1.5 rounded-lg cursor-pointer disabled:opacity-50"
            >
              <Sparkles size={13} />
              <span>{seedingDefaults ? 'Carregando...' : 'Carregar categorias padrão'}</span>
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-slate-400 mb-1">Nome da Categoria</label>
              <input
                type="text"
                required
                value={catName}
                onChange={(e) => setCatName(e.target.value)}
                placeholder="Ex.: Assinaturas Digitais, Salário"
                className="w-full rounded-lg bg-slate-800 border border-slate-700 px-3 py-2 text-sm text-white"
              />
            </div>

            <div>
              <label className="block text-xs text-slate-400 mb-1">Tipo</label>
              <select
                value={catType}
                onChange={(e) => {
                  const nextType = e.target.value as CategoryType;
                  setCatType(nextType);
                  if (nextType === 'income') {
                    setCatPriority('');
                  } else if (!catPriority) {
                    setCatPriority('essential');
                  }
                }}
                className="w-full rounded-lg bg-slate-800 border border-slate-700 px-3 py-2 text-sm text-white"
              >
                <option value="expense">Despesa</option>
                <option value="income">Receita</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
            <div>
              <label className="block text-xs text-slate-400 mb-1">Classe (agrupamento)</label>
              <input
                type="text"
                value={catClass}
                onChange={(e) => setCatClass(e.target.value)}
                placeholder="Ex.: Moradia, Lazer"
                className="w-full rounded-lg bg-slate-800 border border-slate-700 px-3 py-2 text-sm text-white"
              />
            </div>

            {catType === 'expense' && (
              <div>
                <label className="block text-xs text-slate-400 mb-1">Prioridade</label>
                <select
                  value={catPriority}
                  onChange={(e) => setCatPriority(e.target.value as CategoryPriority | '')}
                  className="w-full rounded-lg bg-slate-800 border border-slate-700 px-3 py-2 text-sm text-white"
                >
                  <option value="">Sem prioridade</option>
                  <option value="critical">Crítica</option>
                  <option value="essential">Essencial</option>
                  <option value="important">Importante</option>
                  <option value="adjustable">Ajustável</option>
                  <option value="superfluous">Supérflua</option>
                </select>
              </div>
            )}

            <div className="flex items-center gap-3">
              <label className="text-xs text-slate-400">Cor:</label>
              <input
                type="color"
                value={catColor}
                onChange={(e) => setCatColor(e.target.value)}
                className="h-9 w-14 rounded bg-slate-800 border border-slate-700 cursor-pointer"
              />
            </div>
          </div>

          <button
            type="submit"
            className="inline-flex items-center gap-2 bg-sky-600 hover:bg-sky-500 text-white text-sm font-medium px-4 py-2 rounded-lg cursor-pointer"
          >
            <Plus size={16} />
            <span>Salvar Categoria</span>
          </button>
        </form>

        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5">
          <div className="flex items-center justify-between gap-2 mb-4">
            <h3 className="text-white font-semibold">Categorias Cadastradas</h3>
            {!loading && categories.length === 0 && (
              <button
                type="button"
                disabled={seedingDefaults}
                onClick={handleLoadDefaultCategories}
                className="text-xs text-teal-300 hover:underline cursor-pointer"
              >
                Começar com sugestões
              </button>
            )}
          </div>

          {categories.length === 0 && !loading ? (
            <div className="rounded-xl border border-dashed border-slate-700 p-4 text-xs text-slate-400 space-y-2">
              <p>Nenhuma categoria cadastrada ainda para este usuário.</p>
              <button
                type="button"
                disabled={seedingDefaults}
                onClick={handleLoadDefaultCategories}
                className="inline-flex items-center gap-1.5 bg-teal-400 hover:bg-teal-300 text-slate-950 font-semibold px-3 py-1.5 rounded-lg cursor-pointer"
              >
                <Sparkles size={13} />
                <span>Carregar categorias padrão da Régua</span>
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 max-h-[460px] overflow-y-auto pr-1">
              {categories.map((cat) => {
                const isEditing = editingCatId === cat.id;

                if (isEditing) {
                  return (
                    <div
                      key={cat.id}
                      className="sm:col-span-2 bg-slate-800 border border-teal-400/70 rounded-xl p-3.5 space-y-3"
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold text-teal-300">
                          Editando categoria ({cat.type === 'income' ? 'Receita' : 'Despesa'})
                        </span>
                        <label className="inline-flex items-center gap-1.5 text-xs text-slate-300 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={editCatActive}
                            onChange={(e) => setEditCatActive(e.target.checked)}
                            className="rounded border-slate-600 bg-slate-900 text-teal-400"
                          />
                          <span>Ativa</span>
                        </label>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        <div>
                          <label className="block text-[11px] text-slate-400 mb-1">Nome</label>
                          <input
                            type="text"
                            value={editCatName}
                            onChange={(e) => setEditCatName(e.target.value)}
                            className="w-full rounded-lg bg-slate-900 border border-slate-700 px-2.5 py-1.5 text-xs text-white"
                          />
                        </div>

                        <div>
                          <label className="block text-[11px] text-slate-400 mb-1">Classe</label>
                          <input
                            type="text"
                            value={editCatClass}
                            onChange={(e) => setEditCatClass(e.target.value)}
                            placeholder="Ex.: Moradia, Lazer"
                            className="w-full rounded-lg bg-slate-900 border border-slate-700 px-2.5 py-1.5 text-xs text-white"
                          />
                        </div>
                      </div>

                      <div className="flex flex-wrap items-end justify-between gap-2.5">
                        {cat.type === 'expense' && (
                          <div className="flex-1 min-w-[140px]">
                            <label className="block text-[11px] text-slate-400 mb-1">
                              Prioridade
                            </label>
                            <select
                              value={editCatPriority}
                              onChange={(e) =>
                                setEditCatPriority(e.target.value as CategoryPriority | '')
                              }
                              className="w-full rounded-lg bg-slate-900 border border-slate-700 px-2.5 py-1.5 text-xs text-white"
                            >
                              <option value="">Sem prioridade</option>
                              <option value="critical">Crítica</option>
                              <option value="essential">Essencial</option>
                              <option value="important">Importante</option>
                              <option value="adjustable">Ajustável</option>
                              <option value="superfluous">Supérflua</option>
                            </select>
                          </div>
                        )}

                        <div className="flex items-center gap-2">
                          <label className="text-[11px] text-slate-400">Cor:</label>
                          <input
                            type="color"
                            value={editCatColor}
                            onChange={(e) => setEditCatColor(e.target.value)}
                            className="h-8 w-12 rounded bg-slate-900 border border-slate-700 cursor-pointer"
                          />
                        </div>

                        <div className="flex items-center gap-1.5 ml-auto">
                          <button
                            type="button"
                            disabled={savingCatEdit}
                            onClick={() => handleSaveCategoryEdit(cat)}
                            className="inline-flex items-center gap-1 rounded-lg bg-teal-400 hover:bg-teal-300 disabled:opacity-50 px-2.5 py-1.5 text-xs font-semibold text-slate-950 cursor-pointer"
                          >
                            <Check size={13} />
                            <span>{savingCatEdit ? 'Salvando...' : 'Salvar'}</span>
                          </button>
                          <button
                            type="button"
                            disabled={savingCatEdit}
                            onClick={cancelEditCategory}
                            className="inline-flex items-center gap-1 rounded-lg bg-slate-700 hover:bg-slate-600 px-2.5 py-1.5 text-xs text-slate-200 cursor-pointer"
                          >
                            <X size={13} />
                            <span>Cancelar</span>
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                }

                return (
                  <div
                    key={cat.id}
                    className={`flex items-center justify-between gap-2 bg-slate-800/70 border border-slate-700/60 rounded-xl px-3 py-2.5 ${
                      !cat.is_active ? 'opacity-55' : ''
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span
                          className="w-3 h-3 rounded-full inline-block shrink-0"
                          style={{ backgroundColor: cat.color }}
                        />
                        <span className="text-sm text-white truncate">{cat.name}</span>
                      </div>
                      <p className="text-[11px] text-slate-400 pl-5 truncate">
                        {cat.class_name || 'Sem classe'}
                        {cat.type === 'expense' && cat.priority
                          ? ` • ${PRIORITY_LABELS[cat.priority]}`
                          : ''}
                        {!cat.is_active ? ' • Inativa' : ''}
                      </p>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <span
                        className={`text-xs px-2 py-0.5 rounded ${
                          cat.type === 'income'
                            ? 'bg-teal-950 text-teal-300'
                            : 'bg-rose-950 text-rose-300'
                        }`}
                      >
                        {cat.type === 'income' ? 'Receita' : 'Despesa'}
                      </span>

                      <button
                        type="button"
                        onClick={() => startEditCategory(cat)}
                        className="p-1.5 rounded-lg text-slate-400 hover:text-sky-300 hover:bg-slate-700/80 transition cursor-pointer"
                        title="Editar categoria"
                      >
                        <Pencil size={13} />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}