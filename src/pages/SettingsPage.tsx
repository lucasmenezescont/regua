import { useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  Landmark,
  CreditCard,
  Tags,
  Plus,
  CheckCircle2,
  Download,
  Upload,
  Sparkles,
  Pencil,
  Check,
  X,
  Trash2,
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

interface CategoryImportRow {
  name: string;
  type: CategoryType;
  class_name: string | null;
  priority: CategoryPriority | null;
  color: string;
  error?: string;
}

interface AccountImportRow {
  name: string;
  type: AccountType;
  initial_balance: number;
  initial_balance_date: string;
  closing_day: number | null;
  due_day: number | null;
  error?: string;
}

function normalizeText(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

function parseCsvLines(raw: string): string[][] {
  const clean = raw.replace(/^\uFEFF/, '');
  const lines = clean
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  if (lines.length === 0) return [];
  const sep = lines[0].includes(';') ? ';' : ',';
  return lines.map((line) => line.split(sep).map((cell) => cell.trim()));
}

function parseNumberBR(value: string): number {
  const cleaned = value.replace(/[R$\s]/g, '');
  if (cleaned.includes(',') && cleaned.includes('.')) {
    return Number(cleaned.replace(/\./g, '').replace(',', '.'));
  }
  if (cleaned.includes(',')) {
    return Number(cleaned.replace(',', '.'));
  }
  return Number(cleaned);
}

function parseDateBR(value: string): string | null {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const match = value.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (match) {
    const [, dd, mm, yyyy] = match;
    return `${yyyy}-${mm}-${dd}`;
  }
  return null;
}

function parsePriority(raw: string): CategoryPriority | null | 'invalid' {
  const norm = normalizeText(raw);
  if (!norm) return null;
  if (norm === 'critica' || norm === 'critical') return 'critical';
  if (norm === 'essencial' || norm === 'essential') return 'essential';
  if (norm === 'importante' || norm === 'important') return 'important';
  if (norm === 'ajustavel' || norm === 'adjustable') return 'adjustable';
  if (norm === 'superflua' || norm === 'superfluous') return 'superfluous';
  return 'invalid';
}

function downloadCsvFile(filename: string, content: string) {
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

  const [accounts, setAccounts] = useState<Account[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [loading, setLoading] = useState(true);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Formulário Nova Conta
  const [accName, setAccName] = useState('');
  const [accType, setAccType] = useState<AccountType>('checking');
  const [initialBalance, setInitialBalance] = useState('0');
  const [initialBalanceDate, setInitialBalanceDate] = useState(
    new Date().toISOString().slice(0, 10)
  );
  const [closingDay, setClosingDay] = useState('');
  const [dueDay, setDueDay] = useState('');

  // Edição e Exclusão de Conta Existente
  const [editingAccId, setEditingAccId] = useState<string | null>(null);
  const [editAccName, setEditAccName] = useState('');
  const [editAccBalance, setEditAccBalance] = useState('0');
  const [editAccDate, setEditAccDate] = useState('');
  const [editAccClosing, setEditAccClosing] = useState('');
  const [editAccDue, setEditAccDue] = useState('');
  const [editAccActive, setEditAccActive] = useState(true);
  const [savingAccEdit, setSavingAccEdit] = useState(false);

  const [confirmDeleteAccId, setConfirmDeleteAccId] = useState<string | null>(null);
  const [deletingAccId, setDeletingAccId] = useState<string | null>(null);

  // Formulário Nova Categoria
  const [catName, setCatName] = useState('');
  const [catType, setCatType] = useState<CategoryType>('expense');
  const [catClass, setCatClass] = useState('');
  const [catPriority, setCatPriority] = useState<CategoryPriority | ''>('');
  const [catColor, setCatColor] = useState('#2dd4bf');

  // Edição de Categoria Existente
  const [editingCatId, setEditingCatId] = useState<string | null>(null);
  const [editCatName, setEditCatName] = useState('');
  const [editCatClass, setEditCatClass] = useState('');
  const [editCatPriority, setEditCatPriority] = useState<CategoryPriority | ''>('');
  const [editCatColor, setEditCatColor] = useState('#2dd4bf');
  const [editCatActive, setEditCatActive] = useState(true);
  const [savingCatEdit, setSavingCatEdit] = useState(false);

  // Importação CSV
  const [accPreview, setAccPreview] = useState<AccountImportRow[]>([]);
  const [catPreview, setCatPreview] = useState<CategoryImportRow[]>([]);
  const [importingAcc, setImportingAcc] = useState(false);
  const [importingCat, setImportingCat] = useState(false);
  const [seedingDefaults, setSeedingDefaults] = useState(false);

  const existingClasses = Array.from(
    new Set(
      categories
        .map((c) => c.class_name?.trim())
        .filter((v): v is string => Boolean(v))
    )
  ).sort((a, b) => a.localeCompare(b, 'pt-BR'));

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

  const startEditingAccount = (acc: Account) => {
    setConfirmDeleteAccId(null);
    setEditingAccId(acc.id);
    setEditAccName(acc.name);
    setEditAccBalance(String(acc.initial_balance));
    setEditAccDate(acc.initial_balance_date);
    setEditAccClosing(acc.closing_day ? String(acc.closing_day) : '');
    setEditAccDue(acc.due_day ? String(acc.due_day) : '');
    setEditAccActive(acc.is_active);
  };

  const cancelEditingAccount = () => {
    setEditingAccId(null);
  };

  const handleSaveEditAccount = async (acc: Account) => {
    if (!user) return;
    setError(null);
    setFeedback(null);

    const trimmedName = editAccName.trim();
    if (!trimmedName) {
      setError('O nome da conta não pode ficar vazio.');
      return;
    }

    const parsedBal = Number(editAccBalance);
    if (Number.isNaN(parsedBal)) {
      setError('Informe um saldo inicial numérico válido.');
      return;
    }

    if (!editAccDate) {
      setError('Informe a data base do saldo.');
      return;
    }

    const isCard = acc.type === 'credit_card';
    const closingNum = isCard && editAccClosing ? Number(editAccClosing) : null;
    const dueNum = isCard && editAccDue ? Number(editAccDue) : null;

    if (closingNum !== null && (closingNum < 1 || closingNum > 31)) {
      setError('O dia de fechamento deve ser entre 1 e 31.');
      return;
    }
    if (dueNum !== null && (dueNum < 1 || dueNum > 31)) {
      setError('O dia de vencimento deve ser entre 1 e 31.');
      return;
    }

    setSavingAccEdit(true);

    const { error: updateErr } = await supabase
      .from('accounts')
      .update({
        name: trimmedName,
        initial_balance: parsedBal,
        initial_balance_date: editAccDate,
        closing_day: closingNum,
        due_day: dueNum,
        is_active: editAccActive,
      })
      .eq('id', acc.id);

    setSavingAccEdit(false);

    if (updateErr) {
      setError(updateErr.message);
      return;
    }

    setEditingAccId(null);
    setFeedback(`Conta "${trimmedName}" atualizada com sucesso.`);
    await loadData();
  };

  const handleDeleteAccount = async (acc: Account) => {
    if (!user) return;
    setError(null);
    setFeedback(null);
    setDeletingAccId(acc.id);

    const { error: delErr } = await supabase
      .from('accounts')
      .delete()
      .eq('id', acc.id);

    setDeletingAccId(null);
    setConfirmDeleteAccId(null);

    if (delErr) {
      setError(
        `Não foi possível excluir "${acc.name}" porque há lançamentos vinculados. Edite a conta e desmarque "Conta ativa" para ocultá-la sem perder o histórico.`
      );
      return;
    }

    setFeedback(`Conta "${acc.name}" excluída.`);
    await loadData();
  };

  const handleCreateCategory = async (e: FormEvent) => {
    e.preventDefault();
    if (!user) return;
    setError(null);
    setFeedback(null);

    const trimmedClass = catClass.trim();
    const finalPriority = catType === 'expense' && catPriority ? catPriority : null;

    const { error: insertError } = await supabase.from('categories').insert({
      user_id: user.id,
      name: catName.trim(),
      type: catType,
      class_name: trimmedClass || null,
      priority: finalPriority,
      color: catColor,
      is_active: true,
    });

    if (insertError) {
      setError(insertError.message);
      return;
    }

    setCatName('');
    setCatPriority('');
    setFeedback('Categoria criada com sucesso.');
    await loadData();
  };

  const startEditingCategory = (cat: Category) => {
    setEditingCatId(cat.id);
    setEditCatName(cat.name);
    setEditCatClass(cat.class_name ?? '');
    setEditCatPriority(cat.type === 'expense' ? cat.priority ?? '' : '');
    setEditCatColor(cat.color || '#2dd4bf');
    setEditCatActive(cat.is_active);
  };

  const cancelEditingCategory = () => {
    setEditingCatId(null);
  };

  const handleSaveEditCategory = async (cat: Category) => {
    if (!user) return;
    setError(null);
    setFeedback(null);

    const trimmedName = editCatName.trim();
    if (!trimmedName) {
      setError('O nome da categoria não pode ficar vazio.');
      return;
    }

    setSavingCatEdit(true);

    const { error: updateErr } = await supabase
      .from('categories')
      .update({
        name: trimmedName,
        class_name: editCatClass.trim() || null,
        priority: cat.type === 'expense' && editCatPriority ? editCatPriority : null,
        color: editCatColor,
        is_active: editCatActive,
      })
      .eq('id', cat.id);

    setSavingCatEdit(false);

    if (updateErr) {
      setError(updateErr.message);
      return;
    }

    setEditingCatId(null);
    setFeedback(`Categoria "${trimmedName}" atualizada.`);
    await loadData();
  };

  const handleLoadDefaultCategories = async () => {
    if (!user) return;
    setError(null);
    setFeedback(null);
    setSeedingDefaults(true);

    const existingKeys = new Set(
      categories.map((c) => `${normalizeText(c.name)}::${c.type}`)
    );

    const toInsert = DEFAULT_CATEGORIES.filter(
      (item) => !existingKeys.has(`${normalizeText(item.name)}::${item.type}`)
    ).map((item) => ({
      user_id: user.id,
      name: item.name,
      type: item.type,
      class_name: item.class_name,
      priority: item.type === 'expense' ? item.priority : null,
      color: item.color,
      is_active: true,
    }));

    if (toInsert.length === 0) {
      setSeedingDefaults(false);
      setFeedback('Todas as categorias padrão da Régua já estão cadastradas.');
      return;
    }

    const { error: insertError } = await supabase.from('categories').insert(toInsert);
    setSeedingDefaults(false);

    if (insertError) {
      setError(insertError.message);
      return;
    }

    setFeedback(`${toInsert.length} categoria(s) padrão adicionada(s) com sucesso.`);
    await loadData();
  };

  // --- MODELOS CSV ---
  const handleDownloadAccountTemplate = () => {
    const csv = [
      'nome;tipo;saldo_inicial;data_base;dia_fechamento;dia_vencimento',
      'Conta Corrente;conta_corrente;1500.00;2027-01-01;;',
      'Cartão Nubank;cartao_credito;0.00;2027-01-01;28;5',
    ].join('\n');
    downloadCsvFile('modelo_contas.csv', csv);
  };

  const handleDownloadCategoryTemplate = () => {
    const csv = [
      'nome;tipo;classe;prioridade;cor',
      'Supermercado / Mercearia;despesa;Alimentação;essencial;#5eead4',
      'Assinaturas Digitais;despesa;Lazer;ajustavel;#38bdf8',
      'Trabalho Assalariado;receita;Serviços Prestados;;#2dd4bf',
    ].join('\n');
    downloadCsvFile('modelo_categorias.csv', csv);
  };

  // --- LEITURA CSV CONTAS ---
  const handleAccountCsvUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setError(null);
    setFeedback(null);
    const text = await file.text();
    const rows = parseCsvLines(text);

    if (rows.length < 2) {
      setError('O arquivo CSV de contas está vazio ou sem linhas de dados.');
      return;
    }

    const parsed: AccountImportRow[] = rows.slice(1).map((cols) => {
      const [rawName = '', rawType = '', rawBal = '0', rawDate = '', rawClose = '', rawDue = ''] =
        cols;

      const normType = normalizeText(rawType);
      let mappedType: AccountType | null = null;
      if (['conta_corrente', 'corrente', 'checking'].includes(normType)) mappedType = 'checking';
      else if (['poupanca', 'investimento', 'savings'].includes(normType)) mappedType = 'savings';
      else if (['carteira', 'dinheiro', 'cash'].includes(normType)) mappedType = 'cash';
      else if (['cartao_credito', 'cartao', 'credito', 'credit_card'].includes(normType)) {
        mappedType = 'credit_card';
      }

      const bal = parseNumberBR(rawBal || '0');
      const parsedDate = parseDateBR(rawDate);
      const closing = rawClose ? Number(rawClose) : null;
      const due = rawDue ? Number(rawDue) : null;

      let rowError: string | undefined;
      if (!rawName.trim()) rowError = 'Nome obrigatório';
      else if (!mappedType) rowError = `Tipo inválido ("${rawType}")`;
      else if (Number.isNaN(bal)) rowError = 'Saldo inicial inválido';
      else if (!parsedDate) rowError = 'Data base inválida (use YYYY-MM-DD ou DD/MM/YYYY)';

      return {
        name: rawName.trim(),
        type: mappedType ?? 'checking',
        initial_balance: Number.isNaN(bal) ? 0 : bal,
        initial_balance_date: parsedDate ?? new Date().toISOString().slice(0, 10),
        closing_day: mappedType === 'credit_card' && closing ? closing : null,
        due_day: mappedType === 'credit_card' && due ? due : null,
        error: rowError,
      };
    });

    setAccPreview(parsed);
  };

  const handleConfirmAccountImport = async () => {
    if (!user) return;
    const validRows = accPreview.filter((r) => !r.error);
    if (validRows.length === 0) return;

    setImportingAcc(true);
    setError(null);

    const payload = validRows.map((r) => ({
      user_id: user.id,
      name: r.name,
      type: r.type,
      initial_balance: r.initial_balance,
      initial_balance_date: r.initial_balance_date,
      closing_day: r.closing_day,
      due_day: r.due_day,
      is_active: true,
    }));

    const { error: insertErr } = await supabase.from('accounts').insert(payload);
    setImportingAcc(false);

    if (insertErr) {
      setError(insertErr.message);
      return;
    }

    setAccPreview([]);
    setFeedback(`${validRows.length} conta(s) importada(s) com sucesso.`);
    await loadData();
  };

  // --- LEITURA CSV CATEGORIAS ---
  const handleCategoryCsvUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setError(null);
    setFeedback(null);
    const text = await file.text();
    const rows = parseCsvLines(text);

    if (rows.length < 2) {
      setError('O arquivo CSV de categorias está vazio ou sem linhas de dados.');
      return;
    }

    const headerNorm = rows[0].map(normalizeText);
    const hasClassColumn = headerNorm.includes('classe') || headerNorm.includes('class');

    const parsed: CategoryImportRow[] = rows.slice(1).map((cols) => {
      const rawName = cols[0] ?? '';
      const rawType = cols[1] ?? '';
      const rawClass = hasClassColumn ? (cols[2] ?? '') : '';
      const rawPriority = hasClassColumn ? (cols[3] ?? '') : '';
      const rawColor = hasClassColumn ? (cols[4] ?? '') : (cols[2] ?? '');

      const normType = normalizeText(rawType);
      let mappedType: CategoryType | null = null;
      if (['despesa', 'expense', 'saida'].includes(normType)) mappedType = 'expense';
      else if (['receita', 'income', 'entrada'].includes(normType)) mappedType = 'income';

      const parsedPrio = parsePriority(rawPriority);
      const color = /^#[0-9a-fA-F]{6}$/.test(rawColor.trim()) ? rawColor.trim() : '#2dd4bf';

      let rowError: string | undefined;
      if (!rawName.trim()) rowError = 'Nome obrigatório';
      else if (!mappedType) rowError = `Tipo inválido ("${rawType}")`;
      else if (mappedType === 'expense' && parsedPrio === 'invalid') {
        rowError = `Prioridade inválida ("${rawPriority}")`;
      }

      return {
        name: rawName.trim(),
        type: mappedType ?? 'expense',
        class_name: rawClass.trim() || null,
        priority:
          mappedType === 'expense' && parsedPrio !== 'invalid' ? parsedPrio : null,
        color,
        error: rowError,
      };
    });

    setCatPreview(parsed);
  };

  const handleConfirmCategoryImport = async () => {
    if (!user) return;
    const validRows = catPreview.filter((r) => !r.error);
    if (validRows.length === 0) return;

    const existingKeys = new Set(
      categories.map((c) => `${normalizeText(c.name)}::${c.type}`)
    );

    const toInsert = validRows.filter(
      (r) => !existingKeys.has(`${normalizeText(r.name)}::${r.type}`)
    );

    if (toInsert.length === 0) {
      setCatPreview([]);
      setFeedback('Todas as categorias do arquivo já estavam cadastradas.');
      return;
    }

    setImportingCat(true);
    setError(null);

    const payload = toInsert.map((r) => ({
      user_id: user.id,
      name: r.name,
      type: r.type,
      class_name: r.class_name,
      priority: r.type === 'expense' ? r.priority : null,
      color: r.color,
      is_active: true,
    }));

    const { error: insertErr } = await supabase.from('categories').insert(payload);
    setImportingCat(false);

    if (insertErr) {
      setError(insertErr.message);
      return;
    }

    setCatPreview([]);
    setFeedback(`${toInsert.length} nova(s) categoria(s) importada(s) com sucesso.`);
    await loadData();
  };

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold text-white">Contas e Categorias</h2>
          <p className="text-sm text-slate-400">
            Cadastre ou importe suas contas bancárias, cartões e categorias agrupadas por classe e prioridade.
          </p>
        </div>

        <button
          type="button"
          onClick={handleLoadDefaultCategories}
          disabled={seedingDefaults}
          className="inline-flex items-center gap-2 rounded-xl bg-teal-400/15 hover:bg-teal-400/25 border border-teal-400/40 px-4 py-2 text-xs font-semibold text-teal-200 transition cursor-pointer disabled:opacity-50"
        >
          <Sparkles size={15} className="text-teal-300" />
          <span>{seedingDefaults ? 'Carregando...' : 'Carregar categorias padrão da Régua'}</span>
        </button>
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

      {/* BLOCO 1: CONTAS E CARTÕES */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-white font-semibold">
              <Landmark size={18} className="text-teal-300" />
              <h3>Nova Conta ou Cartão</h3>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleDownloadAccountTemplate}
                className="inline-flex items-center gap-1.5 text-xs bg-slate-800 hover:bg-slate-700 text-slate-200 px-2.5 py-1.5 rounded-lg border border-slate-700 cursor-pointer"
              >
                <Download size={14} />
                <span>Modelo CSV</span>
              </button>

              <label className="inline-flex items-center gap-1.5 text-xs bg-slate-800 hover:bg-slate-700 text-teal-300 px-2.5 py-1.5 rounded-lg border border-slate-700 cursor-pointer">
                <Upload size={14} />
                <span>Importar CSV</span>
                <input
                  type="file"
                  accept=".csv,text/csv"
                  onChange={handleAccountCsvUpload}
                  className="hidden"
                />
              </label>
            </div>
          </div>

          {accPreview.length > 0 && (
            <div className="bg-slate-950/80 border border-slate-700 rounded-xl p-3 space-y-2.5">
              <div className="flex items-center justify-between">
                <p className="text-xs font-semibold text-white">
                  Prévia da importação ({accPreview.filter((r) => !r.error).length} válidas de{' '}
                  {accPreview.length})
                </p>
                <button
                  type="button"
                  onClick={() => setAccPreview([])}
                  className="text-xs text-slate-400 hover:text-white cursor-pointer"
                >
                  Cancelar
                </button>
              </div>

              <ul className="max-h-40 overflow-y-auto divide-y divide-slate-800 text-xs">
                {accPreview.map((row, idx) => (
                  <li key={idx} className="py-1.5 flex items-center justify-between gap-2">
                    <span className="text-slate-200 truncate">
                      {row.name || '(Sem nome)'} • {ACCOUNT_TYPE_LABELS[row.type]} •{' '}
                      {formatBRL(row.initial_balance)}
                    </span>
                    {row.error ? (
                      <span className="text-rose-400 shrink-0">{row.error}</span>
                    ) : (
                      <span className="text-teal-300 shrink-0">OK</span>
                    )}
                  </li>
                ))}
              </ul>

              <button
                type="button"
                disabled={importingAcc || accPreview.filter((r) => !r.error).length === 0}
                onClick={handleConfirmAccountImport}
                className="w-full py-2 rounded-lg bg-teal-400 hover:bg-teal-300 disabled:opacity-50 text-slate-950 text-xs font-semibold cursor-pointer"
              >
                {importingAcc ? 'Importando...' : 'Confirmar Importação de Contas'}
              </button>
            </div>
          )}

          <form onSubmit={handleCreateAccount} className="space-y-4">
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
        </div>

        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5">
          <h3 className="text-white font-semibold mb-4">Contas Cadastradas</h3>
          {loading ? (
            <p className="text-sm text-slate-400">Carregando...</p>
          ) : accounts.length === 0 ? (
            <p className="text-sm text-slate-400">Nenhuma conta cadastrada ainda.</p>
          ) : (
            <ul className="space-y-2.5 max-h-[30rem] overflow-y-auto pr-1">
              {accounts.map((acc) => {
                const isEditing = editingAccId === acc.id;
                const isConfirmingDelete = confirmDeleteAccId === acc.id;
                const isCard = acc.type === 'credit_card';

                if (isEditing) {
                  return (
                    <li
                      key={acc.id}
                      className="bg-slate-950/90 border border-teal-400/50 rounded-xl p-3.5 space-y-3"
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold text-teal-300">
                          Editando {ACCOUNT_TYPE_LABELS[acc.type]}
                        </span>
                        <label className="inline-flex items-center gap-1.5 text-xs text-slate-300 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={editAccActive}
                            onChange={(e) => setEditAccActive(e.target.checked)}
                            className="rounded border-slate-600 bg-slate-800 text-teal-400"
                          />
                          <span>Conta ativa</span>
                        </label>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        <div>
                          <label className="block text-[11px] text-slate-400 mb-1">Nome</label>
                          <input
                            type="text"
                            value={editAccName}
                            onChange={(e) => setEditAccName(e.target.value)}
                            className="w-full rounded-lg bg-slate-800 border border-slate-700 px-2.5 py-1.5 text-xs text-white"
                          />
                        </div>

                        <div>
                          <label className="block text-[11px] text-slate-400 mb-1">
                            {isCard ? 'Saldo Inicial Fatura (R$)' : 'Saldo Inicial (R$)'}
                          </label>
                          <input
                            type="number"
                            step="0.01"
                            value={editAccBalance}
                            onChange={(e) => setEditAccBalance(e.target.value)}
                            className="w-full rounded-lg bg-slate-800 border border-slate-700 px-2.5 py-1.5 text-xs text-white"
                          />
                        </div>
                      </div>

                      <div
                        className={`grid grid-cols-1 ${
                          isCard ? 'sm:grid-cols-3' : 'sm:grid-cols-1'
                        } gap-2.5`}
                      >
                        <div>
                          <label className="block text-[11px] text-slate-400 mb-1">
                            Data Base do Saldo
                          </label>
                          <input
                            type="date"
                            value={editAccDate}
                            onChange={(e) => setEditAccDate(e.target.value)}
                            className="w-full rounded-lg bg-slate-800 border border-slate-700 px-2.5 py-1.5 text-xs text-white"
                          />
                        </div>

                        {isCard && (
                          <>
                            <div>
                              <label className="block text-[11px] text-slate-400 mb-1">
                                Dia Fechamento
                              </label>
                              <input
                                type="number"
                                min={1}
                                max={31}
                                value={editAccClosing}
                                onChange={(e) => setEditAccClosing(e.target.value)}
                                placeholder="Ex.: 28"
                                className="w-full rounded-lg bg-slate-800 border border-slate-700 px-2.5 py-1.5 text-xs text-white"
                              />
                            </div>
                            <div>
                              <label className="block text-[11px] text-slate-400 mb-1">
                                Dia Vencimento
                              </label>
                              <input
                                type="number"
                                min={1}
                                max={31}
                                value={editAccDue}
                                onChange={(e) => setEditAccDue(e.target.value)}
                                placeholder="Ex.: 5"
                                className="w-full rounded-lg bg-slate-800 border border-slate-700 px-2.5 py-1.5 text-xs text-white"
                              />
                            </div>
                          </>
                        )}
                      </div>

                      <div className="flex items-center justify-end gap-2 pt-1">
                        <button
                          type="button"
                          onClick={cancelEditingAccount}
                          disabled={savingAccEdit}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-slate-300 cursor-pointer"
                        >
                          <X size={13} />
                          <span>Cancelar</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleSaveEditAccount(acc)}
                          disabled={savingAccEdit}
                          className="inline-flex items-center gap-1 px-3 py-1 rounded-lg bg-teal-400 hover:bg-teal-300 text-xs font-semibold text-slate-950 cursor-pointer disabled:opacity-50"
                        >
                          <Check size={13} />
                          <span>{savingAccEdit ? 'Salvando...' : 'Salvar'}</span>
                        </button>
                      </div>
                    </li>
                  );
                }

                return (
                  <li
                    key={acc.id}
                    className={`bg-slate-800/70 border border-slate-700/60 rounded-xl px-4 py-3 ${
                      acc.is_active ? '' : 'opacity-55'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-3 min-w-0">
                        {isCard ? (
                          <CreditCard size={18} className="text-amber-400 shrink-0" />
                        ) : (
                          <Landmark size={18} className="text-teal-300 shrink-0" />
                        )}
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <p className="text-sm font-medium text-white truncate">{acc.name}</p>
                            {!acc.is_active && (
                              <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-700 text-slate-300 shrink-0">
                                Inativa
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-slate-400 truncate">
                            {ACCOUNT_TYPE_LABELS[acc.type]} • Base: {acc.initial_balance_date}
                            {isCard && acc.closing_day && acc.due_day
                              ? ` • Fecha ${acc.closing_day} / Vence ${acc.due_day}`
                              : ''}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <span className="text-sm font-semibold text-slate-200">
                          {formatBRL(Number(acc.initial_balance))}
                        </span>
                        <button
                          type="button"
                          onClick={() => startEditingAccount(acc)}
                          title="Editar conta"
                          className="p-1.5 rounded-lg text-slate-400 hover:text-teal-300 hover:bg-slate-700/60 transition cursor-pointer"
                        >
                          <Pencil size={14} />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingAccId(null);
                            setConfirmDeleteAccId(isConfirmingDelete ? null : acc.id);
                          }}
                          title="Excluir conta"
                          className="p-1.5 rounded-lg text-slate-400 hover:text-rose-400 hover:bg-slate-700/60 transition cursor-pointer"
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </div>

                    {isConfirmingDelete && (
                      <div className="mt-2.5 pt-2.5 border-t border-slate-700/80 flex items-center justify-between gap-2 text-xs">
                        <span className="text-rose-300">
                          Excluir esta conta? (Só funciona se não houver lançamentos.)
                        </span>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteAccId(null)}
                            className="px-2 py-1 rounded bg-slate-700 text-slate-200 hover:bg-slate-600 cursor-pointer"
                          >
                            Não
                          </button>
                          <button
                            type="button"
                            disabled={deletingAccId === acc.id}
                            onClick={() => handleDeleteAccount(acc)}
                            className="px-2.5 py-1 rounded bg-rose-600 text-white font-semibold hover:bg-rose-500 cursor-pointer disabled:opacity-50"
                          >
                            {deletingAccId === acc.id ? 'Excluindo...' : 'Sim, excluir'}
                          </button>
                        </div>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </section>

      {/* BLOCO 2: CATEGORIAS PERSONALIZADAS */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-white font-semibold">
              <Tags size={18} className="text-sky-400" />
              <h3>Nova Categoria</h3>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleDownloadCategoryTemplate}
                className="inline-flex items-center gap-1.5 text-xs bg-slate-800 hover:bg-slate-700 text-slate-200 px-2.5 py-1.5 rounded-lg border border-slate-700 cursor-pointer"
              >
                <Download size={14} />
                <span>Modelo CSV</span>
              </button>

              <label className="inline-flex items-center gap-1.5 text-xs bg-slate-800 hover:bg-slate-700 text-teal-300 px-2.5 py-1.5 rounded-lg border border-slate-700 cursor-pointer">
                <Upload size={14} />
                <span>Importar CSV</span>
                <input
                  type="file"
                  accept=".csv,text/csv"
                  onChange={handleCategoryCsvUpload}
                  className="hidden"
                />
              </label>
            </div>
          </div>

          {catPreview.length > 0 && (
            <div className="bg-slate-950/80 border border-slate-700 rounded-xl p-3 space-y-2.5">
              <div className="flex items-center justify-between">
                <p className="text-xs font-semibold text-white">
                  Prévia da importação ({catPreview.filter((r) => !r.error).length} válidas de{' '}
                  {catPreview.length})
                </p>
                <button
                  type="button"
                  onClick={() => setCatPreview([])}
                  className="text-xs text-slate-400 hover:text-white cursor-pointer"
                >
                  Cancelar
                </button>
              </div>

              <ul className="max-h-40 overflow-y-auto divide-y divide-slate-800 text-xs">
                {catPreview.map((row, idx) => (
                  <li key={idx} className="py-1.5 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 truncate">
                      <span
                        className="w-2.5 h-2.5 rounded-full shrink-0"
                        style={{ backgroundColor: row.color }}
                      />
                      <span className="text-slate-200 truncate">
                        {row.name || '(Sem nome)'} ({row.type === 'income' ? 'Receita' : 'Despesa'})
                        {row.class_name ? ` • ${row.class_name}` : ''}
                        {row.priority ? ` • ${PRIORITY_LABELS[row.priority]}` : ''}
                      </span>
                    </div>
                    {row.error ? (
                      <span className="text-rose-400 shrink-0">{row.error}</span>
                    ) : (
                      <span className="text-teal-300 shrink-0">OK</span>
                    )}
                  </li>
                ))}
              </ul>

              <button
                type="button"
                disabled={importingCat || catPreview.filter((r) => !r.error).length === 0}
                onClick={handleConfirmCategoryImport}
                className="w-full py-2 rounded-lg bg-teal-400 hover:bg-teal-300 disabled:opacity-50 text-slate-950 text-xs font-semibold cursor-pointer"
              >
                {importingCat ? 'Importando...' : 'Confirmar Importação de Categorias'}
              </button>
            </div>
          )}

          <form onSubmit={handleCreateCategory} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="sm:col-span-2">
                <label className="block text-xs text-slate-400 mb-1">Nome da Categoria</label>
                <input
                  type="text"
                  required
                  value={catName}
                  onChange={(e) => setCatName(e.target.value)}
                  placeholder="Ex.: Supermercado, Assinaturas, Salário"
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
                    if (nextType === 'income') setCatPriority('');
                  }}
                  className="w-full rounded-lg bg-slate-800 border border-slate-700 px-3 py-2 text-sm text-white"
                >
                  <option value="expense">Despesa</option>
                  <option value="income">Receita</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-slate-400 mb-1">
                  Classe (agrupamento sintético)
                </label>
                <input
                  type="text"
                  list="category-classes-list"
                  value={catClass}
                  onChange={(e) => setCatClass(e.target.value)}
                  placeholder="Ex.: Alimentação, Moradia, Lazer"
                  className="w-full rounded-lg bg-slate-800 border border-slate-700 px-3 py-2 text-sm text-white"
                />
                <datalist id="category-classes-list">
                  {existingClasses.map((cls) => (
                    <option key={cls} value={cls} />
                  ))}
                </datalist>
              </div>

              {catType === 'expense' && (
                <div>
                  <label className="block text-xs text-slate-400 mb-1">
                    Prioridade (opcional)
                  </label>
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
            </div>

            <div className="flex items-center gap-3">
              <label className="text-xs text-slate-400">Cor:</label>
              <input
                type="color"
                value={catColor}
                onChange={(e) => setCatColor(e.target.value)}
                className="h-9 w-14 rounded bg-slate-800 border border-slate-700 cursor-pointer"
              />
            </div>

            <button
              type="submit"
              className="inline-flex items-center gap-2 bg-teal-400 hover:bg-teal-300 text-slate-950 text-sm font-semibold px-4 py-2 rounded-lg cursor-pointer"
            >
              <Plus size={16} />
              <span>Salvar Categoria</span>
            </button>
          </form>
        </div>

        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5">
          <h3 className="text-white font-semibold mb-4">Categorias Cadastradas</h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 max-h-[30rem] overflow-y-auto pr-1">
            {categories.map((cat) => {
              const isEditing = editingCatId === cat.id;

              if (isEditing) {
                return (
                  <div
                    key={cat.id}
                    className="sm:col-span-2 bg-slate-950/90 border border-teal-400/50 rounded-xl p-3.5 space-y-3"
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
                          className="rounded border-slate-600 bg-slate-800 text-teal-400"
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
                          className="w-full rounded-lg bg-slate-800 border border-slate-700 px-2.5 py-1.5 text-xs text-white"
                        />
                      </div>

                      <div>
                        <label className="block text-[11px] text-slate-400 mb-1">Classe</label>
                        <input
                          type="text"
                          list="category-classes-list"
                          value={editCatClass}
                          onChange={(e) => setEditCatClass(e.target.value)}
                          placeholder="Sem classe"
                          className="w-full rounded-lg bg-slate-800 border border-slate-700 px-2.5 py-1.5 text-xs text-white"
                        />
                      </div>
                    </div>

                    <div className="flex flex-wrap items-end justify-between gap-2.5">
                      {cat.type === 'expense' ? (
                        <div className="flex-1 min-w-[140px]">
                          <label className="block text-[11px] text-slate-400 mb-1">
                            Prioridade
                          </label>
                          <select
                            value={editCatPriority}
                            onChange={(e) =>
                              setEditCatPriority(e.target.value as CategoryPriority | '')
                            }
                            className="w-full rounded-lg bg-slate-800 border border-slate-700 px-2.5 py-1.5 text-xs text-white"
                          >
                            <option value="">Sem prioridade</option>
                            <option value="critical">Crítica</option>
                            <option value="essential">Essencial</option>
                            <option value="important">Importante</option>
                            <option value="adjustable">Ajustável</option>
                            <option value="superfluous">Supérflua</option>
                          </select>
                        </div>
                      ) : (
                        <span className="text-[11px] text-slate-500">
                          Receitas não possuem prioridade
                        </span>
                      )}

                      <div className="flex items-center gap-2">
                        <input
                          type="color"
                          value={editCatColor}
                          onChange={(e) => setEditCatColor(e.target.value)}
                          className="h-8 w-10 rounded bg-slate-800 border border-slate-700 cursor-pointer"
                          title="Cor da categoria"
                        />

                        <button
                          type="button"
                          onClick={cancelEditingCategory}
                          disabled={savingCatEdit}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-slate-300 cursor-pointer"
                        >
                          <X size={13} />
                          <span>Cancelar</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => handleSaveEditCategory(cat)}
                          disabled={savingCatEdit}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-teal-400 hover:bg-teal-300 text-xs font-semibold text-slate-950 cursor-pointer disabled:opacity-50"
                        >
                          <Check size={13} />
                          <span>{savingCatEdit ? 'Salvando...' : 'Salvar'}</span>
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
                    cat.is_active ? '' : 'opacity-50'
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
                    <div className="flex flex-wrap items-center gap-1.5 mt-1 pl-5">
                      <span className="text-[11px] text-slate-400">
                        {cat.class_name || 'Sem classe'}
                      </span>
                      {cat.priority && (
                        <span className="text-[10px] px-1.5 py-0.2 rounded bg-slate-700/80 text-slate-300">
                          {PRIORITY_LABELS[cat.priority]}
                        </span>
                      )}
                      {!cat.is_active && (
                        <span className="text-[10px] px-1.5 py-0.2 rounded bg-rose-950/80 text-rose-300">
                          Inativa
                        </span>
                      )}
                    </div>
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
                      onClick={() => startEditingCategory(cat)}
                      title="Editar categoria"
                      className="p-1.5 rounded-lg text-slate-400 hover:text-teal-300 hover:bg-slate-700/60 transition cursor-pointer"
                    >
                      <Pencil size={14} />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </section>
    </div>
  );
}