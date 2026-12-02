import { useEffect, useState } from 'react';
import {
  Landmark,
  CreditCard,
  Tags,
  Plus,
  CheckCircle2,
  Download,
  Upload,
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

  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return trimmed;
  }

  const brMatch = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(trimmed);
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
  if (!norm || norm === '-' || norm === 'nenhuma') return null;
  if (['critical', 'critica', 'critico'].includes(norm)) return 'critical';
  if (['essential', 'essencial'].includes(norm)) return 'essential';
  if (['important', 'importante'].includes(norm)) return 'important';
  if (['adjustable', 'ajustavel'].includes(norm)) return 'adjustable';
  if (['superfluous', 'superflua', 'superfluo'].includes(norm)) return 'superfluous';
  return 'invalid';
}

function parseAccountType(raw: string): AccountType | null {
  const norm = normalizeStr(raw).replace(/\s+/g, '_');

  if (['checking', 'conta_corrente', 'corrente', 'banco'].includes(norm)) return 'checking';
  if (['savings', 'poupanca', 'investimento', 'investimentos'].includes(norm)) return 'savings';
  if (['cash', 'carteira', 'dinheiro'].includes(norm)) return 'cash';
  if (['credit_card', 'cartao_credito', 'cartao', 'credito'].includes(norm)) return 'credit_card';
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

  // Formulário de Categoria
  const [catName, setCatName] = useState('');
  const [catType, setCatType] = useState<CategoryType>('expense');
  const [catClass, setCatClass] = useState('');
  const [catPriority, setCatPriority] = useState<string>('');
  const [catColor, setCatColor] = useState('#5eead4');

  // Prévia de importação
  const [catPreview, setCatPreview] = useState<ParsedCategoryRow[]>([]);
  const [accPreview, setAccPreview] = useState<ParsedAccountRow[]>([]);
  const [importing, setImporting] = useState(false);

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

  useEffect(() => {
    if (catType === 'income') {
      setCatPriority('');
    }
  }, [catType]);

  const handleCreateAccount = async (e: React.FormEvent) => {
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

  const handleCreateCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    setError(null);
    setFeedback(null);

    const normalizedPriority: CategoryPriority | null =
      catType === 'expense' && catPriority ? (catPriority as CategoryPriority) : null;

    const { error: insertError } = await supabase.from('categories').insert({
      user_id: user.id,
      name: catName.trim(),
      type: catType,
      class_name: catClass.trim() || null,
      priority: normalizedPriority,
      color: catColor,
      is_active: true,
    });

    if (insertError) {
      setError(insertError.message);
      return;
    }

    setCatName('');
    setCatClass('');
    setCatPriority('');
    setFeedback('Categoria criada com sucesso.');
    await loadData();
  };

  const handleCategoryFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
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
    const hasHeader =
      firstCols.includes('nome') ||
      firstCols.includes('name') ||
      firstCols.includes('tipo') ||
      firstCols.includes('classe');
    const dataLines = hasHeader ? lines.slice(1) : lines;

    const existingKeys = new Set(
      categories.map((c) => `${normalizeStr(c.name)}::${c.type}`)
    );

    // Suporta tanto o novo formato (nome;tipo;classe;prioridade;cor)
    // quanto o formato antigo de 3 colunas (nome;tipo;cor) caso alguém reutilize arquivo antigo
    const isLegacyThreeCol =
      hasHeader &&
      firstCols.length === 3 &&
      firstCols[2] === 'cor';

    const parsed: ParsedCategoryRow[] = dataLines.map((line, index) => {
      const lineNumber = index + (hasHeader ? 2 : 1);
      const cols = splitCsvLine(line, delimiter);
      const name = cols[0] || '';
      const rawType = cols[1] || '';

      const classNameRaw = isLegacyThreeCol ? '' : cols[2] || '';
      const priorityRaw = isLegacyThreeCol ? '' : cols[3] || '';
      const rawColor = isLegacyThreeCol ? cols[2] || '#5eead4' : cols[4] || '#5eead4';

      const parsedType = parseCategoryType(rawType);
      const parsedPriority =
        parsedType === 'income' ? null : parseCategoryPriority(priorityRaw);
      const validColor = /^#[0-9a-fA-F]{6}$/.test(rawColor) ? rawColor : '#5eead4';

      let rowError: string | undefined;
      if (!name) {
        rowError = 'Nome obrigatório';
      } else if (!parsedType) {
        rowError = 'Tipo inválido (use despesa ou receita)';
      } else if (parsedPriority === 'invalid') {
        rowError = 'Prioridade inválida (critica, essencial, importante, ajustavel, superflua)';
      } else if (existingKeys.has(`${normalizeStr(name)}::${parsedType}`)) {
        rowError = 'Já cadastrada';
      }

      return {
        lineNumber,
        name,
        type: parsedType ?? 'expense',
        class_name: classNameRaw.trim() || null,
        priority:
          parsedType === 'expense' && parsedPriority && parsedPriority !== 'invalid'
            ? parsedPriority
            : null,
        color: validColor,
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

    setImporting(true);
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

    setImporting(false);
    if (insErr) {
      setError(insErr.message);
      return;
    }

    setCatPreview([]);
    setFeedback(`${validRows.length} categoria(s) importada(s) com sucesso.`);
    await loadData();
  };

  const handleAccountFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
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
    const hasHeader =
      firstCols.includes('nome') ||
      firstCols.includes('name') ||
      firstCols.includes('saldo_inicial');
    const dataLines = hasHeader ? lines.slice(1) : lines;

    const parsed: ParsedAccountRow[] = dataLines.map((line, index) => {
      const lineNumber = index + (hasHeader ? 2 : 1);
      const cols = splitCsvLine(line, delimiter);

      const name = cols[0] || '';
      const accTypeParsed = parseAccountType(cols[1] || 'checking');
      const balanceParsed = cols[2] ? parseNumberBR(cols[2]) : 0;
      const dateParsed = cols[3] ? parseDateFlexible(cols[3]) : today;
      const closingParsed = cols[4] ? Number(cols[4]) : null;
      const dueParsed = cols[5] ? Number(cols[5]) : null;

      let rowError: string | undefined;
      if (!name) {
        rowError = 'Nome obrigatório';
      } else if (!accTypeParsed) {
        rowError = 'Tipo inválido (conta_corrente, poupanca, carteira, cartao_credito)';
      } else if (Number.isNaN(balanceParsed)) {
        rowError = 'Saldo inicial inválido';
      } else if (!dateParsed) {
        rowError = 'Data base inválida (use AAAA-MM-DD ou DD/MM/AAAA)';
      }

      return {
        lineNumber,
        name,
        type: accTypeParsed ?? 'checking',
        initial_balance: Number.isNaN(balanceParsed) ? 0 : balanceParsed,
        initial_balance_date: dateParsed ?? today,
        closing_day:
          accTypeParsed === 'credit_card' && closingParsed && !Number.isNaN(closingParsed)
            ? closingParsed
            : null,
        due_day:
          accTypeParsed === 'credit_card' && dueParsed && !Number.isNaN(dueParsed)
            ? dueParsed
            : null,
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

    setImporting(true);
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

    setImporting(false);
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
          Cadastre manualmente ou importe em lote usando os modelos CSV.
        </p>
      </div>

      {error && (
        <div className="bg-rose-950/60 border border-rose-800 text-rose-300 text-sm p-3 rounded-xl">
          {error}
        </div>
      )}

      {feedback && (
        <div className="bg-teal-950/60 border border-teal-800 text-teal-200 text-sm p-3 rounded-xl flex items-center gap-2">
          <CheckCircle2 size={16} />
          <span>{feedback}</span>
        </div>
      )}

      {/* IMPORTAÇÃO RÁPIDA VIA CSV */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-white font-semibold text-sm">Importar Categorias (CSV)</h3>
            <button
              type="button"
              onClick={() =>
                downloadCsvTemplate(
                  'modelo_categorias.csv',
                  'nome;tipo;classe;prioridade;cor\nSupermercado / Mercearia;despesa;Alimentação;essencial;#5eead4\nAssinaturas Digitais;despesa;Lazer;ajustavel;#38bdf8\nTrabalho Assalariado;receita;Serviços Prestados;;#2dd4bf'
                )
              }
              className="inline-flex items-center gap-1.5 text-xs text-teal-300 hover:text-teal-200 cursor-pointer"
            >
              <Download size={14} />
              <span>Baixar modelo</span>
            </button>
          </div>
          <p className="text-xs text-slate-400">
            Colunas: <code>nome;tipo;classe;prioridade;cor</code> — prioridade só para despesas (receitas ficam em branco).
          </p>
          <label className="inline-flex items-center gap-2 bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs font-medium px-3 py-2 rounded-lg cursor-pointer">
            <Upload size={14} />
            <span>Selecionar CSV de Categorias</span>
            <input
              type="file"
              accept=".csv,text/csv"
              onChange={handleCategoryFile}
              className="hidden"
            />
          </label>

          {catPreview.length > 0 && (
            <div className="space-y-2 pt-2">
              <div className="max-h-40 overflow-y-auto border border-slate-800 rounded-lg divide-y divide-slate-800 text-xs">
                {catPreview.map((row) => (
                  <div
                    key={row.lineNumber}
                    className="flex items-center justify-between px-3 py-1.5 gap-2"
                  >
                    <span className="text-slate-200 truncate">
                      L{row.lineNumber}: {row.name || '(sem nome)'} •{' '}
                      {row.class_name || 'Sem classe'}
                      {row.type === 'expense' && row.priority
                        ? ` • ${PRIORITY_LABELS[row.priority]}`
                        : ''}
                    </span>
                    {row.error ? (
                      <span className="text-rose-400 shrink-0">{row.error}</span>
                    ) : (
                      <span className="text-teal-300 shrink-0">Pronta</span>
                    )}
                  </div>
                ))}
              </div>
              <button
                type="button"
                disabled={importing || catPreview.every((r) => Boolean(r.error))}
                onClick={handleImportCategories}
                className="bg-teal-400 hover:bg-teal-300 disabled:opacity-40 text-slate-950 text-xs font-semibold px-3.5 py-2 rounded-lg cursor-pointer"
              >
                {importing ? 'Importando...' : 'Confirmar Importação de Categorias'}
              </button>
            </div>
          )}
        </div>

        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-white font-semibold text-sm">Importar Contas e Cartões (CSV)</h3>
            <button
              type="button"
              onClick={() =>
                downloadCsvTemplate(
                  'modelo_contas.csv',
                  `nome;tipo;saldo_inicial;data_base;dia_fechamento;dia_vencimento\nConta Corrente;conta_corrente;1500.00;${today};;\nCartão Nubank;cartao_credito;0.00;${today};28;5`
                )
              }
              className="inline-flex items-center gap-1.5 text-xs text-teal-300 hover:text-teal-200 cursor-pointer"
            >
              <Download size={14} />
              <span>Baixar modelo</span>
            </button>
          </div>
          <p className="text-xs text-slate-400">
            Tipos: <code>conta_corrente</code>, <code>poupanca</code>, <code>carteira</code>, <code>cartao_credito</code>.
          </p>
          <label className="inline-flex items-center gap-2 bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs font-medium px-3 py-2 rounded-lg cursor-pointer">
            <Upload size={14} />
            <span>Selecionar CSV de Contas</span>
            <input
              type="file"
              accept=".csv,text/csv"
              onChange={handleAccountFile}
              className="hidden"
            />
          </label>

          {accPreview.length > 0 && (
            <div className="space-y-2 pt-2">
              <div className="max-h-40 overflow-y-auto border border-slate-800 rounded-lg divide-y divide-slate-800 text-xs">
                {accPreview.map((row) => (
                  <div key={row.lineNumber} className="flex items-center justify-between px-3 py-1.5">
                    <span className="text-slate-200">
                      L{row.lineNumber}: {row.name || '(sem nome)'} • {formatBRL(row.initial_balance)}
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
                disabled={importing || accPreview.every((r) => Boolean(r.error))}
                onClick={handleImportAccounts}
                className="bg-teal-400 hover:bg-teal-300 disabled:opacity-40 text-slate-950 text-xs font-semibold px-3.5 py-2 rounded-lg cursor-pointer"
              >
                {importing ? 'Importando...' : 'Confirmar Importação de Contas'}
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
              className="w-full rounded-lg bg-slate-800 border border-slate-700 px-3 py-2 text-sm text-white focus:outline-none focus:border-teal-400"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-slate-400 mb-1">Tipo</label>
              <select
                value={accType}
                onChange={(e) => setAccType(e.target.value as AccountType)}
                className="w-full rounded-lg bg-slate-800 border border-slate-700 px-3 py-2 text-sm text-white focus:outline-none focus:border-teal-400"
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
                className="w-full rounded-lg bg-slate-800 border border-slate-700 px-3 py-2 text-sm text-white focus:outline-none focus:border-teal-400"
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
                className="w-full rounded-lg bg-slate-800 border border-slate-700 px-3 py-2 text-sm text-white focus:outline-none focus:border-teal-400"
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
                    className="w-full rounded-lg bg-slate-800 border border-slate-700 px-3 py-2 text-sm text-white focus:outline-none focus:border-teal-400"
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
                    className="w-full rounded-lg bg-slate-800 border border-slate-700 px-3 py-2 text-sm text-white focus:outline-none focus:border-teal-400"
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
          <div className="flex items-center gap-2 text-white font-semibold">
            <Tags size={18} className="text-teal-300" />
            <h3>Nova Categoria</h3>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="sm:col-span-2">
              <label className="block text-xs text-slate-400 mb-1">Nome da Categoria</label>
              <input
                type="text"
                required
                value={catName}
                onChange={(e) => setCatName(e.target.value)}
                placeholder="Ex.: Ração – Gatos, Supermercado"
                className="w-full rounded-lg bg-slate-800 border border-slate-700 px-3 py-2 text-sm text-white focus:outline-none focus:border-teal-400"
              />
            </div>

            <div>
              <label className="block text-xs text-slate-400 mb-1">Tipo</label>
              <select
                value={catType}
                onChange={(e) => setCatType(e.target.value as CategoryType)}
                className="w-full rounded-lg bg-slate-800 border border-slate-700 px-3 py-2 text-sm text-white focus:outline-none focus:border-teal-400"
              >
                <option value="expense">Despesa</option>
                <option value="income">Receita</option>
              </select>
            </div>
          </div>

          <div
            className={`grid grid-cols-1 gap-3 ${
              catType === 'expense' ? 'sm:grid-cols-3' : 'sm:grid-cols-2'
            }`}
          >
            <div className={catType === 'income' ? 'sm:col-span-1' : ''}>
              <label className="block text-xs text-slate-400 mb-1">Classe (visão sintética)</label>
              <input
                type="text"
                value={catClass}
                onChange={(e) => setCatClass(e.target.value)}
                placeholder={
                  catType === 'expense'
                    ? 'Ex.: Moradia, Alimentação'
                    : 'Ex.: Serviços Prestados, Rendimentos'
                }
                className="w-full rounded-lg bg-slate-800 border border-slate-700 px-3 py-2 text-sm text-white focus:outline-none focus:border-teal-400"
              />
            </div>

            {catType === 'expense' && (
              <div>
                <label className="block text-xs text-slate-400 mb-1">Prioridade (opcional)</label>
                <select
                  value={catPriority}
                  onChange={(e) => setCatPriority(e.target.value)}
                  className="w-full rounded-lg bg-slate-800 border border-slate-700 px-3 py-2 text-sm text-white focus:outline-none focus:border-teal-400"
                >
                  <option value="">Sem prioridade definida</option>
                  <option value="critical">Crítica</option>
                  <option value="essential">Essencial</option>
                  <option value="important">Importante</option>
                  <option value="adjustable">Ajustável</option>
                  <option value="superfluous">Supérflua</option>
                </select>
              </div>
            )}

            <div className="flex items-end gap-2 pb-1">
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
            className="inline-flex items-center gap-2 bg-teal-400 hover:bg-teal-300 text-slate-950 text-sm font-semibold px-4 py-2 rounded-lg cursor-pointer"
          >
            <Plus size={16} />
            <span>Salvar Categoria</span>
          </button>
        </form>

        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5">
          <h3 className="text-white font-semibold mb-4">Categorias Cadastradas</h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {categories.map((cat) => (
              <div
                key={cat.id}
                className="flex items-center justify-between gap-2 bg-slate-800/70 border border-slate-700/60 rounded-xl px-3 py-2.5"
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
                  </p>
                </div>
                <span
                  className={`text-xs px-2 py-0.5 rounded shrink-0 ${
                    cat.type === 'income'
                      ? 'bg-teal-950 text-teal-300'
                      : 'bg-rose-950 text-rose-300'
                  }`}
                >
                  {cat.type === 'income' ? 'Receita' : 'Despesa'}
                </span>
              </div>
            ))}
          </div>
        </div>
      </section>
    </div>
  );
}