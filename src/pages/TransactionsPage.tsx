import { useEffect, useMemo, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  Plus,
  ArrowRightLeft,
  HandCoins,
  Trash2,
  Download,
  Upload,
  CheckCircle2,
  Pencil,
  Check,
  X,
  Search,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import { supabase } from '../lib/supabase';
import { useAuth } from '../contexts/AuthContext';
import type {
  Account,
  Category,
  Transaction,
  TransactionStatus,
  TransactionType,
} from '../types/database';
import { formatBRL, getReimbursementSummary } from '../lib/financeEngine';

const INITIAL_VISIBLE_COUNT = 25;
const LOAD_MORE_STEP = 25;

interface TransactionsPageProps {
  onOpenReimbursements?: () => void;
}

interface ParsedTransactionRow {
  lineNumber: number;
  type: 'expense' | 'income' | 'transfer';
  accountId: string | null;
  accountName: string;
  toAccountId: string | null;
  toAccountName: string;
  categoryId: string | null;
  categoryName: string;
  amount: number;
  transactionDate: string;
  competenceDate: string;
  expectedReimbursement: number;
  counterparty: string | null;
  description: string | null;
  status: TransactionStatus;
  error?: string;
}

function normalizeStr(val: string): string {
  return val
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}

function matchesSearchQuery(tx: Transaction, rawQuery: string): boolean {
  const q = normalizeStr(rawQuery);
  if (!q) return true;

  const textMatch =
    normalizeStr(tx.counterparty ?? '').includes(q) ||
    normalizeStr(tx.description ?? '').includes(q);

  if (textMatch) return true;

  const numVal = Number(tx.amount);
  const rawNumQuery = q.replace(/r\$/g, '').replace(/\s+/g, '');
  const normalizedDecimalQuery = rawNumQuery.replace(/\./g, '').replace(',', '.');

  if (!Number.isNaN(numVal)) {
    const ptBrPlain = numVal.toFixed(2).replace('.', ',');
    const ptBrFormatted = numVal.toLocaleString('pt-BR', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
    const dotPlain = numVal.toFixed(2);

    if (
      ptBrPlain.includes(rawNumQuery) ||
      ptBrFormatted.includes(rawNumQuery) ||
      dotPlain.includes(normalizedDecimalQuery) ||
      String(numVal).includes(normalizedDecimalQuery)
    ) {
      return true;
    }
  }

  return false;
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

function parseImportTxType(raw: string): 'expense' | 'income' | 'transfer' | null {
  const norm = normalizeStr(raw);
  if (['expense', 'despesa', 'saida', 'gasto', 'd'].includes(norm)) return 'expense';
  if (['income', 'receita', 'entrada', 'ganho', 'r'].includes(norm)) return 'income';
  if (['transfer', 'transferencia', 'transf', 't'].includes(norm)) return 'transfer';
  return null;
}

function parseTxStatus(raw: string): TransactionStatus {
  const norm = normalizeStr(raw);
  if (['pending', 'pendente', 'previsto', 'aberto'].includes(norm)) return 'pending';
  return 'paid';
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

function addMonthsToDateStr(dateStr: string, monthsToAdd: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const targetMonthIndex = m - 1 + monthsToAdd;
  const targetYear = y + Math.floor(targetMonthIndex / 12);
  const targetMonth = ((targetMonthIndex % 12) + 12) % 12;
  const lastDayOfTargetMonth = new Date(targetYear, targetMonth + 1, 0).getDate();
  const clampedDay = Math.min(d, lastDayOfTargetMonth);

  const mm = String(targetMonth + 1).padStart(2, '0');
  const dd = String(clampedDay).padStart(2, '0');
  return `${targetYear}-${mm}-${dd}`;
}

export function TransactionsPage({ onOpenReimbursements }: TransactionsPageProps = {}) {
  const { user } = useAuth();
  const today = new Date().toISOString().slice(0, 10);

  const [accounts, setAccounts] = useState<Account[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  // Busca e paginação incremental ("Mostrar mais")
  const [searchQuery, setSearchQuery] = useState('');
  const [visibleCount, setVisibleCount] = useState<number>(INITIAL_VISIBLE_COUNT);

  // Painel expansível de importação CSV
  const [importOpen, setImportOpen] = useState(false);

  // Formulário principal de lançamento
  const [type, setType] = useState<TransactionType>('expense');
  const [accountId, setAccountId] = useState('');
  const [toAccountId, setToAccountId] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [parentTxId, setParentTxId] = useState('');
  const [amount, setAmount] = useState('');
  const [expectedReimbursement, setExpectedReimbursement] = useState('0');
  const [debtorsInput, setDebtorsInput] = useState('');
  const [installments, setInstallments] = useState('1');
  const [transactionDate, setTransactionDate] = useState(today);
  const [competenceDate, setCompetenceDate] = useState(today);
  const [counterparty, setCounterparty] = useState('');
  const [description, setDescription] = useState('');
  const [status, setStatus] = useState<TransactionStatus>('paid');

  // Edição inline de lançamento
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editType, setEditType] = useState<TransactionType>('expense');
  const [editAccountId, setEditAccountId] = useState('');
  const [editToAccountId, setEditToAccountId] = useState('');
  const [editCategoryId, setEditCategoryId] = useState('');
  const [editParentTxId, setEditParentTxId] = useState('');
  const [editAmountInput, setEditAmountInput] = useState('');
  const [editExpectedReimbInput, setEditExpectedReimbInput] = useState('0');
  const [editTransactionDate, setEditTransactionDate] = useState(today);
  const [editCompetenceDate, setEditCompetenceDate] = useState(today);
  const [editCounterparty, setEditCounterparty] = useState('');
  const [editDescription, setEditDescription] = useState('');
  const [editStatus, setEditStatus] = useState<TransactionStatus>('paid');
  const [savingEdit, setSavingEdit] = useState(false);

  // Confirmação de exclusão inline
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  // Importação CSV
  const [txPreview, setTxPreview] = useState<ParsedTransactionRow[]>([]);
  const [importing, setImporting] = useState(false);

  const loadData = async () => {
    if (!user) return;
    setLoading(true);
    setError(null);

    const [accRes, catRes, txRes] = await Promise.all([
      supabase.from('accounts').select('*').order('name', { ascending: true }),
      supabase.from('categories').select('*').order('name', { ascending: true }),
      supabase
        .from('transactions')
        .select('*')
        .order('transaction_date', { ascending: false })
        .order('created_at', { ascending: false }),
    ]);

    if (accRes.error || catRes.error || txRes.error) {
      setError(
        accRes.error?.message ||
          catRes.error?.message ||
          txRes.error?.message ||
          'Erro ao carregar lançamentos.'
      );
    } else {
      const accs = accRes.data ?? [];
      const cats = catRes.data ?? [];
      const txs = txRes.data ?? [];
      setAccounts(accs);
      setCategories(cats);
      setTransactions(txs);

      if (accs.length > 0 && !accountId) {
        setAccountId(accs[0].id);
        const second = accs.find((a) => a.id !== accs[0].id);
        if (second) setToAccountId(second.id);
      }
      if (cats.length > 0 && !categoryId) {
        const firstExp = cats.find((c) => c.type === 'expense') ?? cats[0];
        setCategoryId(firstExp.id);
      }
      const reimbursableExpenses = txs.filter(
        (t) => t.type === 'expense' && Number(t.expected_reimbursement) > 0
      );
      if (reimbursableExpenses.length > 0 && !parentTxId) {
        setParentTxId(reimbursableExpenses[0].id);
      }
    }
    setLoading(false);
  };

  useEffect(() => {
    loadData();
  }, [user]);

  useEffect(() => {
    if (type === 'income' || type === 'expense') {
      const matching = categories.filter((c) => c.is_active && c.type === type);
      if (matching.length > 0 && !matching.some((c) => c.id === categoryId)) {
        setCategoryId(matching[0].id);
      }
    }
  }, [type, categories]);

  const reimbursableParentList = useMemo(
    () =>
      transactions.filter(
        (t) => t.type === 'expense' && Number(t.expected_reimbursement) > 0
      ),
    [transactions]
  );

  const pendingReimbursements = useMemo(() => {
    return reimbursableParentList
      .map((parent) => ({
        parent,
        summary: getReimbursementSummary(parent, transactions),
      }))
      .filter(({ summary }) => summary.pending > 0.005);
  }, [reimbursableParentList, transactions]);

  const totalPendingReimbursement = useMemo(
    () => pendingReimbursements.reduce((sum, item) => sum + item.summary.pending, 0),
    [pendingReimbursements]
  );

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!user) return;
    setError(null);
    setFeedback(null);

    const parsedAmount = Number(amount);
    if (Number.isNaN(parsedAmount) || parsedAmount <= 0) {
      setError('Informe um valor maior que zero.');
      return;
    }

    if (!accountId) {
      setError('Selecione uma conta de origem.');
      return;
    }

    if (type === 'transfer') {
      if (!toAccountId || toAccountId === accountId) {
        setError('Selecione uma conta de destino diferente da origem.');
        return;
      }

      const { error: txError } = await supabase.from('transactions').insert({
        user_id: user.id,
        type: 'transfer',
        account_id: accountId,
        to_account_id: toAccountId,
        category_id: null,
        amount: parsedAmount,
        expected_reimbursement: 0,
        transaction_date: transactionDate,
        competence_date: competenceDate,
        counterparty: counterparty.trim() || null,
        description: description.trim() || null,
        status,
      });

      if (txError) {
        setError(txError.message);
        return;
      }
    } else if (type === 'reimbursement') {
      if (!parentTxId) {
        setError('Selecione a despesa original que está sendo reembolsada.');
        return;
      }
      const parentTx = transactions.find((t) => t.id === parentTxId);
      if (!parentTx || !parentTx.category_id) {
        setError('Despesa original inválida.');
        return;
      }

      const { error: txError } = await supabase.from('transactions').insert({
        user_id: user.id,
        type: 'reimbursement',
        account_id: accountId,
        to_account_id: null,
        category_id: parentTx.category_id,
        parent_transaction_id: parentTx.id,
        amount: parsedAmount,
        expected_reimbursement: 0,
        transaction_date: transactionDate,
        competence_date: parentTx.competence_date,
        counterparty: counterparty.trim() || null,
        description:
          description.trim() ||
          `Reembolso: ${parentTx.counterparty || parentTx.description || 'Despesa'}`,
        status,
      });

      if (txError) {
        setError(txError.message);
        return;
      }
    } else {
      if (!categoryId) {
        setError('Selecione uma categoria.');
        return;
      }

      const totalInstallments =
        type === 'expense' ? Math.max(1, Number(installments) || 1) : 1;
      const groupId = totalInstallments > 1 ? crypto.randomUUID() : null;
      const expectedReimb =
        type === 'expense' ? Math.max(0, Number(expectedReimbursement) || 0) : 0;

      const parsedDebtors =
        type === 'expense' && expectedReimb > 0 && debtorsInput.trim()
          ? debtorsInput
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean)
          : [];
      const debtorsTag =
        parsedDebtors.length > 0 ? ` [Rateio: ${parsedDebtors.join(', ')}]` : '';

      const rows = Array.from({ length: totalInstallments }, (_, idx) => {
        const num = idx + 1;
        const suffix = totalInstallments > 1 ? ` (${num}/${totalInstallments})` : '';
        const baseDesc =
          (description.trim() || '') + suffix + (num === 1 ? debtorsTag : '');
        return {
          user_id: user.id,
          type,
          account_id: accountId,
          to_account_id: null,
          category_id: categoryId,
          installment_group_id: groupId,
          installment_number: totalInstallments > 1 ? num : null,
          installment_total: totalInstallments > 1 ? totalInstallments : null,
          amount: parsedAmount,
          expected_reimbursement: num === 1 ? expectedReimb : 0,
          transaction_date: addMonthsToDateStr(transactionDate, idx),
          competence_date: addMonthsToDateStr(competenceDate, idx),
          counterparty: counterparty.trim() || null,
          description: baseDesc.trim() || null,
          status,
        };
      });

      const { error: txError } = await supabase.from('transactions').insert(rows);
      if (txError) {
        setError(txError.message);
        return;
      }
    }

    setAmount('');
    setExpectedReimbursement('0');
    setDebtorsInput('');
    setInstallments('1');
    setCounterparty('');
    setDescription('');
    setFeedback('Lançamento registrado com sucesso.');
    await loadData();
  };

  const startEditTransaction = (tx: Transaction) => {
    setConfirmDeleteId(null);
    setError(null);
    setFeedback(null);
    setEditingId(tx.id);
    setEditType(tx.type);
    setEditAccountId(tx.account_id);

    const fallbackToAcc =
      tx.to_account_id ||
      accounts.find((a) => a.id !== tx.account_id)?.id ||
      '';
    setEditToAccountId(fallbackToAcc);

    if (tx.type === 'income' || tx.type === 'expense') {
      const matchingCats = categories.filter((c) => c.is_active && c.type === tx.type);
      setEditCategoryId(
        tx.category_id && matchingCats.some((c) => c.id === tx.category_id)
          ? tx.category_id
          : matchingCats[0]?.id ?? ''
      );
    } else {
      setEditCategoryId(tx.category_id ?? '');
    }

    const fallbackParent =
      tx.parent_transaction_id ||
      reimbursableParentList.find((p) => p.id !== tx.id)?.id ||
      '';
    setEditParentTxId(fallbackParent);

    setEditAmountInput(String(tx.amount));
    setEditExpectedReimbInput(String(tx.expected_reimbursement ?? 0));
    setEditTransactionDate(tx.transaction_date);
    setEditCompetenceDate(tx.competence_date);
    setEditCounterparty(tx.counterparty ?? '');
    setEditDescription(tx.description ?? '');
    setEditStatus(tx.status);
  };

  const handleEditTypeChange = (nextType: TransactionType) => {
    setEditType(nextType);
    if (nextType === 'income' || nextType === 'expense') {
      const matching = categories.filter((c) => c.is_active && c.type === nextType);
      if (!matching.some((c) => c.id === editCategoryId)) {
        setEditCategoryId(matching[0]?.id ?? '');
      }
    } else if (nextType === 'transfer') {
      if (!editToAccountId || editToAccountId === editAccountId) {
        const second = accounts.find((a) => a.id !== editAccountId);
        setEditToAccountId(second?.id ?? '');
      }
    } else if (nextType === 'reimbursement') {
      if (!editParentTxId) {
        const firstParent = reimbursableParentList.find((p) => p.id !== editingId);
        setEditParentTxId(firstParent?.id ?? '');
      }
    }
  };

  const saveTransactionEdit = async (id: string) => {
    const parsedAmount = parseNumberBR(editAmountInput);
    if (Number.isNaN(parsedAmount) || parsedAmount <= 0) {
      setError('Informe um valor maior que zero.');
      return;
    }

    if (!editAccountId) {
      setError('Selecione uma conta.');
      return;
    }

    if (!editTransactionDate || !editCompetenceDate) {
      setError('Informe as datas de caixa e competência.');
      return;
    }

    let updatePayload: Record<string, unknown>;

    if (editType === 'transfer') {
      if (!editToAccountId || editToAccountId === editAccountId) {
        setError('Selecione uma conta de destino diferente da origem.');
        return;
      }

      updatePayload = {
        type: 'transfer',
        account_id: editAccountId,
        to_account_id: editToAccountId,
        category_id: null,
        parent_transaction_id: null,
        amount: parsedAmount,
        expected_reimbursement: 0,
        transaction_date: editTransactionDate,
        competence_date: editCompetenceDate,
        counterparty: editCounterparty.trim() || null,
        description: editDescription.trim() || null,
        status: editStatus,
      };
    } else if (editType === 'reimbursement') {
      if (!editParentTxId || editParentTxId === id) {
        setError('Selecione uma despesa original válida para o reembolso.');
        return;
      }
      const parentTx = transactions.find((t) => t.id === editParentTxId);
      if (!parentTx || !parentTx.category_id) {
        setError('Despesa original inválida.');
        return;
      }

      updatePayload = {
        type: 'reimbursement',
        account_id: editAccountId,
        to_account_id: null,
        category_id: parentTx.category_id,
        parent_transaction_id: parentTx.id,
        amount: parsedAmount,
        expected_reimbursement: 0,
        transaction_date: editTransactionDate,
        competence_date: editCompetenceDate,
        counterparty: editCounterparty.trim() || null,
        description: editDescription.trim() || null,
        status: editStatus,
      };
    } else {
      if (!editCategoryId) {
        setError('Selecione uma categoria.');
        return;
      }

      const parsedExpectedReimb =
        editType === 'expense' ? parseNumberBR(editExpectedReimbInput || '0') : 0;

      if (Number.isNaN(parsedExpectedReimb) || parsedExpectedReimb < 0) {
        setError('Valor de reembolso previsto inválido.');
        return;
      }

      updatePayload = {
        type: editType,
        account_id: editAccountId,
        to_account_id: null,
        category_id: editCategoryId,
        parent_transaction_id: null,
        amount: parsedAmount,
        expected_reimbursement: editType === 'expense' ? parsedExpectedReimb : 0,
        transaction_date: editTransactionDate,
        competence_date: editCompetenceDate,
        counterparty: editCounterparty.trim() || null,
        description: editDescription.trim() || null,
        status: editStatus,
      };
    }

    setSavingEdit(true);
    setError(null);
    setFeedback(null);

    const { error: updError } = await supabase
      .from('transactions')
      .update(updatePayload)
      .eq('id', id);

    setSavingEdit(false);

    if (updError) {
      setError(updError.message);
      return;
    }

    setEditingId(null);
    setFeedback('Lançamento atualizado com sucesso.');
    await loadData();
  };

  const requestDelete = (id: string) => {
    setEditingId(null);
    setError(null);
    setFeedback(null);
    setConfirmDeleteId(id);
  };

  const handleDelete = async (id: string) => {
    setDeletingId(id);
    setError(null);
    setFeedback(null);

    const { error: delError } = await supabase.from('transactions').delete().eq('id', id);

    setDeletingId(null);
    setConfirmDeleteId(null);

    if (delError) {
      setError(delError.message);
      return;
    }

    setFeedback('Lançamento excluído com sucesso.');
    await loadData();
  };

  const handleTransactionFile = async (e: ChangeEvent<HTMLInputElement>) => {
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
      setError('Arquivo de lançamentos vazio.');
      return;
    }

    const delimiter = detectDelimiter(lines[0]);
    const firstCols = splitCsvLine(lines[0], delimiter).map((c) => normalizeStr(c));
    const hasHeader =
      firstCols.includes('tipo') ||
      firstCols.includes('conta') ||
      firstCols.includes('valor');
    const dataLines = hasHeader ? lines.slice(1) : lines;

    const parsed: ParsedTransactionRow[] = dataLines.map((line, index) => {
      const lineNumber = index + (hasHeader ? 2 : 1);
      const cols = splitCsvLine(line, delimiter);

      const parsedType = parseImportTxType(cols[0] || '');
      const accNameRaw = cols[1] || '';
      const toAccNameRaw = cols[2] || '';
      const catNameRaw = cols[3] || '';
      const valParsed = cols[4] ? parseNumberBR(cols[4]) : NaN;
      const txDateParsed = cols[5] ? parseDateFlexible(cols[5]) : today;
      const compDateParsed = cols[6]
        ? parseDateFlexible(cols[6])
        : txDateParsed ?? today;
      const expReimbParsed = cols[7] ? parseNumberBR(cols[7]) : 0;
      const rowCounterparty = cols[8] || null;
      const rowDescription = cols[9] || null;
      const rowStatus = parseTxStatus(cols[10] || 'paid');

      const matchedAcc = accounts.find(
        (a) => a.is_active && normalizeStr(a.name) === normalizeStr(accNameRaw)
      );
      const matchedToAcc = toAccNameRaw
        ? accounts.find(
            (a) => a.is_active && normalizeStr(a.name) === normalizeStr(toAccNameRaw)
          )
        : undefined;
      const matchedCat =
        parsedType && parsedType !== 'transfer'
          ? categories.find(
              (c) =>
                c.is_active &&
                c.type === parsedType &&
                normalizeStr(c.name) === normalizeStr(catNameRaw)
            )
          : undefined;

      let rowError: string | undefined;
      if (!parsedType) {
        rowError = 'Tipo inválido (despesa, receita ou transferencia)';
      } else if (!matchedAcc) {
        rowError = `Conta "${accNameRaw}" não encontrada`;
      } else if (Number.isNaN(valParsed) || valParsed <= 0) {
        rowError = 'Valor deve ser maior que zero';
      } else if (!txDateParsed || !compDateParsed) {
        rowError = 'Data inválida (use AAAA-MM-DD ou DD/MM/AAAA)';
      } else if (parsedType === 'transfer') {
        if (!matchedToAcc) {
          rowError = `Conta destino "${toAccNameRaw}" não encontrada`;
        } else if (matchedToAcc.id === matchedAcc.id) {
          rowError = 'Conta destino igual à origem';
        }
      } else if (!matchedCat) {
        rowError = `Categoria "${catNameRaw}" não encontrada`;
      } else if (Number.isNaN(expReimbParsed) || expReimbParsed < 0) {
        rowError = 'Reembolso previsto inválido';
      }

      return {
        lineNumber,
        type: parsedType ?? 'expense',
        accountId: matchedAcc?.id ?? null,
        accountName: accNameRaw,
        toAccountId: matchedToAcc?.id ?? null,
        toAccountName: toAccNameRaw,
        categoryId: matchedCat?.id ?? null,
        categoryName: catNameRaw,
        amount: Number.isNaN(valParsed) ? 0 : valParsed,
        transactionDate: txDateParsed ?? today,
        competenceDate: compDateParsed ?? today,
        expectedReimbursement: Number.isNaN(expReimbParsed) ? 0 : expReimbParsed,
        counterparty: rowCounterparty,
        description: rowDescription,
        status: rowStatus,
        error: rowError,
      };
    });

    setTxPreview(parsed);
    e.target.value = '';
  };

  const handleImportTransactions = async () => {
    if (!user) return;
    const validRows = txPreview.filter((r) => !r.error && r.accountId);
    if (validRows.length === 0) return;

    setImporting(true);
    setError(null);

    const payload = validRows.map((r) => ({
      user_id: user.id,
      type: r.type,
      account_id: r.accountId!,
      to_account_id: r.type === 'transfer' ? r.toAccountId : null,
      category_id: r.type === 'transfer' ? null : r.categoryId,
      amount: r.amount,
      expected_reimbursement: r.type === 'expense' ? r.expectedReimbursement : 0,
      transaction_date: r.transactionDate,
      competence_date: r.competenceDate,
      counterparty: r.counterparty,
      description: r.description,
      status: r.status,
    }));

    const { error: insErr } = await supabase.from('transactions').insert(payload);
    setImporting(false);

    if (insErr) {
      setError(insErr.message);
      return;
    }

    setTxPreview([]);
    setImportOpen(false);
    setFeedback(`${validRows.length} lançamento(s) importado(s) com sucesso.`);
    await loadData();
  };

  const hasActiveSearch = searchQuery.trim().length > 0;

  const matchingTransactions = useMemo(() => {
    if (!hasActiveSearch) return transactions;
    return transactions.filter((tx) => matchesSearchQuery(tx, searchQuery));
  }, [transactions, searchQuery, hasActiveSearch]);

  const displayedTransactions = useMemo(() => {
    if (hasActiveSearch) return matchingTransactions;
    return matchingTransactions.slice(0, visibleCount);
  }, [matchingTransactions, hasActiveSearch, visibleCount]);

  const remainingCount = Math.max(0, matchingTransactions.length - displayedTransactions.length);

  const accountMap = new Map(accounts.map((a) => [a.id, a]));
  const categoryMap = new Map(categories.map((c) => [c.id, c]));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold text-white">Lançamentos (Execução)</h2>
          <p className="text-sm text-slate-400">
            Registre, edite e exclua receitas, despesas parceladas, transferências, reembolsos ou importe via CSV.
          </p>
        </div>

        <button
          type="button"
          onClick={() => setImportOpen((prev) => !prev)}
          className="inline-flex items-center gap-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 px-3.5 py-2 text-xs font-medium text-slate-200 transition cursor-pointer"
        >
          <Upload size={14} className="text-teal-300" />
          <span>Importar CSV</span>
          {importOpen ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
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

      {/* PAINEL EXPANSÍVEL DE IMPORTAÇÃO CSV */}
      {importOpen && (
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 space-y-3">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1">
              <h3 className="text-white font-semibold text-sm">Importar Lançamentos via CSV</h3>
              <p className="text-xs text-slate-400">
                Use separador <code>;</code> ou <code>,</code>, datas em <code>AAAA-MM-DD</code> ou{' '}
                <code>DD/MM/AAAA</code> e tipos <code>despesa</code>, <code>receita</code> ou{' '}
                <code>transferencia</code>.
              </p>
              <p className="text-xs text-slate-400">
                Colunas:{' '}
                <code>
                  tipo;conta;conta_destino;categoria;valor;data_caixa;data_competencia;reembolso_previsto;fornecedor;descricao;status
                </code>
              </p>
            </div>
            <div className="flex items-center gap-3 shrink-0">
              <button
                type="button"
                onClick={() =>
                  downloadCsvTemplate(
                    'modelo_lancamentos.csv',
                    `tipo;conta;conta_destino;categoria;valor;data_caixa;data_competencia;reembolso_previsto;fornecedor;descricao;status\ndespesa;Conta Corrente;;Aluguel / Financiamento;1200.00;${today};${today};0;;Aluguel;pago\ntransferencia;Conta Corrente;Cartão Nubank;;500.00;${today};${today};0;;Pagamento fatura;pago`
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
                  onChange={handleTransactionFile}
                  className="hidden"
                />
              </label>
            </div>
          </div>

          {txPreview.length > 0 && (
            <div className="space-y-2 pt-1">
              <div className="max-h-40 overflow-y-auto border border-slate-800 rounded-lg divide-y divide-slate-800 text-xs">
                {txPreview.map((row) => (
                  <div
                    key={row.lineNumber}
                    className="flex items-center justify-between px-3 py-1.5"
                  >
                    <span className="text-slate-200">
                      L{row.lineNumber}: [{row.type}] {row.accountName} •{' '}
                      {formatBRL(row.amount)} ({row.transactionDate})
                    </span>
                    {row.error ? (
                      <span className="text-rose-400">{row.error}</span>
                    ) : (
                      <span className="text-teal-300">Pronto</span>
                    )}
                  </div>
                ))}
              </div>
              <button
                type="button"
                disabled={importing || txPreview.every((r) => Boolean(r.error))}
                onClick={handleImportTransactions}
                className="bg-teal-400 hover:bg-teal-300 disabled:opacity-40 text-slate-950 text-xs font-semibold px-3.5 py-2 rounded-lg cursor-pointer"
              >
                {importing ? 'Importando...' : 'Confirmar Importação de Lançamentos'}
              </button>
            </div>
          )}
        </div>
      )}

      {/* AVISO COMPACTO DE VALORES A RECEBER LINKANDO PARA RATEIOS */}
      {pendingReimbursements.length > 0 && (
        <div className="bg-amber-950/30 border border-amber-700/40 rounded-2xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 text-sm text-amber-200">
            <HandCoins size={17} className="text-amber-300 shrink-0" />
            <span>
              Existem valores a receber: você tem{' '}
              <strong>{pendingReimbursements.length}</strong> rateio(s) em aberto, totalizando{' '}
              <strong>{formatBRL(totalPendingReimbursement)}</strong>.
            </span>
          </div>

          {onOpenReimbursements && (
            <button
              type="button"
              onClick={onOpenReimbursements}
              className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/40 px-3 py-1.5 text-xs font-semibold text-amber-200 transition cursor-pointer"
            >
              <span>Abrir Rateios →</span>
            </button>
          )}
        </div>
      )}

      {/* FORMULÁRIO RÁPIDO */}
      <form
        onSubmit={handleSubmit}
        className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-4"
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div>
            <label className="block text-xs text-slate-400 mb-1">Tipo de Lançamento</label>
            <select
              value={type}
              onChange={(e) => setType(e.target.value as TransactionType)}
              className="w-full rounded-lg bg-slate-800 border border-slate-700 px-3 py-2 text-sm text-white"
            >
              <option value="expense">Despesa</option>
              <option value="income">Receita</option>
              <option value="transfer">Transferência entre Contas</option>
              <option value="reimbursement">Reembolso Vinculado</option>
            </select>
          </div>

          <div>
            <label className="block text-xs text-slate-400 mb-1">
              {type === 'transfer' ? 'Conta de Origem' : 'Conta / Cartão'}
            </label>
            <select
              value={accountId}
              onChange={(e) => setAccountId(e.target.value)}
              className="w-full rounded-lg bg-slate-800 border border-slate-700 px-3 py-2 text-sm text-white"
            >
              {accounts.map((acc) => (
                <option key={acc.id} value={acc.id}>
                  {acc.name}
                </option>
              ))}
            </select>
          </div>

          {type === 'transfer' && (
            <div>
              <label className="block text-xs text-slate-400 mb-1">Conta de Destino</label>
              <select
                value={toAccountId}
                onChange={(e) => setToAccountId(e.target.value)}
                className="w-full rounded-lg bg-slate-800 border border-slate-700 px-3 py-2 text-sm text-white"
              >
                {accounts.map((acc) => (
                  <option key={acc.id} value={acc.id}>
                    {acc.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          {(type === 'expense' || type === 'income') && (
            <div>
              <label className="block text-xs text-slate-400 mb-1">Categoria</label>
              <select
                value={categoryId}
                onChange={(e) => setCategoryId(e.target.value)}
                className="w-full rounded-lg bg-slate-800 border border-slate-700 px-3 py-2 text-sm text-white"
              >
                {categories
                  .filter((c) => c.is_active && c.type === type)
                  .map((cat) => (
                    <option key={cat.id} value={cat.id}>
                      {cat.name}
                    </option>
                  ))}
              </select>
            </div>
          )}

          {type === 'reimbursement' && (
            <div>
              <label className="block text-xs text-slate-400 mb-1">Despesa Original</label>
              <select
                value={parentTxId}
                onChange={(e) => setParentTxId(e.target.value)}
                className="w-full rounded-lg bg-slate-800 border border-slate-700 px-3 py-2 text-sm text-white"
              >
                {reimbursableParentList.map((t) => (
                  <option key={t.id} value={t.id}>
                    {(t.counterparty || t.description || 'Despesa') +
                      ` (${formatBRL(Number(t.amount))})`}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div>
            <label className="block text-xs text-slate-400 mb-1">Valor (R$)</label>
            <input
              type="number"
              step="0.01"
              min="0.01"
              required
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder="50.00"
              className="w-full rounded-lg bg-slate-800 border border-slate-700 px-3 py-2 text-sm text-white"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          <div>
            <label className="block text-xs text-slate-400 mb-1">Data (Caixa / Pagto)</label>
            <input
              type="date"
              required
              value={transactionDate}
              onChange={(e) => setTransactionDate(e.target.value)}
              className="w-full rounded-lg bg-slate-800 border border-slate-700 px-3 py-2 text-sm text-white"
            />
          </div>

          <div>
            <label className="block text-xs text-slate-400 mb-1">Competência (Orçamento)</label>
            <input
              type="date"
              required
              value={competenceDate}
              onChange={(e) => setCompetenceDate(e.target.value)}
              className="w-full rounded-lg bg-slate-800 border border-slate-700 px-3 py-2 text-sm text-white"
            />
          </div>

          {type === 'expense' && (
            <>
              <div>
                <label className="block text-xs text-slate-400 mb-1">Parcelas (meses)</label>
                <input
                  type="number"
                  min={1}
                  max={60}
                  value={installments}
                  onChange={(e) => setInstallments(e.target.value)}
                  className="w-full rounded-lg bg-slate-800 border border-slate-700 px-3 py-2 text-sm text-white"
                />
              </div>

              <div>
                <label className="block text-xs text-slate-400 mb-1">Reembolso Previsto (R$)</label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={expectedReimbursement}
                  onChange={(e) => setExpectedReimbursement(e.target.value)}
                  className="w-full rounded-lg bg-slate-800 border border-slate-700 px-3 py-2 text-sm text-white"
                />
              </div>
            </>
          )}

          <div>
            <label className="block text-xs text-slate-400 mb-1">Status</label>
            <select
              value={status}
              onChange={(e) => setStatus(e.target.value as TransactionStatus)}
              className="w-full rounded-lg bg-slate-800 border border-slate-700 px-3 py-2 text-sm text-white"
            >
              <option value="paid">Efetivado / Pago</option>
              <option value="pending">Pendente / Previsto</option>
            </select>
          </div>

          {type === 'expense' && Number(expectedReimbursement) > 0 && (
            <div className="sm:col-span-2 lg:col-span-5">
              <label className="block text-xs text-slate-400 mb-1">
                Pessoas do rateio (opcional, separe por vírgula)
              </label>
              <input
                type="text"
                value={debtorsInput}
                onChange={(e) => setDebtorsInput(e.target.value)}
                placeholder="Ex.: Maria, João, Pedro"
                className="w-full rounded-lg bg-slate-800 border border-slate-700 px-3 py-2 text-sm text-white"
              />
            </div>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
          <div>
            <label className="block text-xs text-slate-400 mb-1">Fornecedor / Pessoa (opcional)</label>
            <input
              type="text"
              value={counterparty}
              onChange={(e) => setCounterparty(e.target.value)}
              placeholder="Opcional"
              className="w-full rounded-lg bg-slate-800 border border-slate-700 px-3 py-2 text-sm text-white"
            />
          </div>

          <div>
            <label className="block text-xs text-slate-400 mb-1">Descrição (opcional)</label>
            <input
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Ex.: Plano família, Fatura cartão"
              className="w-full rounded-lg bg-slate-800 border border-slate-700 px-3 py-2 text-sm text-white"
            />
          </div>

          <button
            type="submit"
            className="inline-flex items-center justify-center gap-2 bg-teal-400 hover:bg-teal-300 text-slate-950 text-sm font-semibold px-4 py-2 rounded-lg cursor-pointer"
          >
            <Plus size={16} />
            <span>Salvar Lançamento</span>
          </button>
        </div>
      </form>

      {/* BARRA DE BUSCA E LISTA DE LANÇAMENTOS */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden">
        <div className="p-4 border-b border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <div className="relative flex-1 min-w-[240px]">
            <Search
              size={15}
              className="text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
            />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setVisibleCount(INITIAL_VISIBLE_COUNT);
              }}
              placeholder="Buscar em todo o histórico por fornecedor, observação ou valor..."
              className="w-full rounded-lg bg-slate-800 border border-slate-700 pl-9 pr-8 py-2 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-teal-400"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => {
                  setSearchQuery('');
                  setVisibleCount(INITIAL_VISIBLE_COUNT);
                }}
                title="Limpar busca"
                className="text-slate-400 hover:text-white absolute right-2.5 top-1/2 -translate-y-1/2 cursor-pointer"
              >
                <X size={14} />
              </button>
            )}
          </div>

          <span className="text-xs text-slate-400">
            Exibindo{' '}
            <strong className="text-slate-200">{displayedTransactions.length}</strong> de{' '}
            <strong className="text-slate-200">
              {hasActiveSearch ? matchingTransactions.length : transactions.length}
            </strong>
            {hasActiveSearch ? ' (na busca)' : ''}
          </span>
        </div>

        <div className="overflow-x-auto">
          {loading ? (
            <p className="p-5 text-sm text-slate-400">Carregando...</p>
          ) : displayedTransactions.length === 0 ? (
            <p className="p-5 text-sm text-slate-400">
              {hasActiveSearch
                ? 'Nenhum lançamento encontrado em todo o histórico para essa busca.'
                : 'Nenhum lançamento registrado ainda.'}
            </p>
          ) : (
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-800 text-xs text-slate-400">
                <tr>
                  <th className="py-3 px-4">Data Caixa</th>
                  <th className="py-3 px-4">Competência</th>
                  <th className="py-3 px-4">Tipo / Categoria</th>
                  <th className="py-3 px-4">Conta</th>
                  <th className="py-3 px-4">Detalhes</th>
                  <th className="py-3 px-4 text-right">Valor</th>
                  <th className="py-3 px-4 text-right">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {displayedTransactions.map((tx) => {
                  const acc = accountMap.get(tx.account_id);
                  const toAcc = tx.to_account_id ? accountMap.get(tx.to_account_id) : null;
                  const cat = tx.category_id ? categoryMap.get(tx.category_id) : null;

                  const isPositive = tx.type === 'income' || tx.type === 'reimbursement';
                  const isTransfer = tx.type === 'transfer';
                  const isEditing = editingId === tx.id;
                  const isConfirmingDelete = confirmDeleteId === tx.id;
                  const isDeleting = deletingId === tx.id;

                  if (isEditing) {
                    const editMatchingCats = categories.filter(
                      (c) => c.is_active && c.type === editType
                    );
                    const editAvailableParents = reimbursableParentList.filter(
                      (p) => p.id !== tx.id
                    );

                    return (
                      <tr
                        key={tx.id}
                        className="bg-slate-800/60 border-l-2 border-l-teal-400"
                      >
                        <td className="py-3 px-4 align-top">
                          <input
                            type="date"
                            value={editTransactionDate}
                            onChange={(e) => setEditTransactionDate(e.target.value)}
                            className="rounded-lg bg-slate-900 border border-slate-700 px-2 py-1.5 text-xs text-white"
                          />
                        </td>

                        <td className="py-3 px-4 align-top">
                          <input
                            type="date"
                            value={editCompetenceDate}
                            onChange={(e) => setEditCompetenceDate(e.target.value)}
                            className="rounded-lg bg-slate-900 border border-slate-700 px-2 py-1.5 text-xs text-white"
                          />
                        </td>

                        <td className="py-3 px-4 align-top space-y-1.5 min-w-[175px]">
                          <select
                            value={editType}
                            onChange={(e) =>
                              handleEditTypeChange(e.target.value as TransactionType)
                            }
                            className="w-full rounded-lg bg-slate-900 border border-slate-700 px-2 py-1.5 text-xs text-white"
                          >
                            <option value="expense">Despesa</option>
                            <option value="income">Receita</option>
                            <option value="transfer">Transferência</option>
                            <option value="reimbursement">Reembolso Vinculado</option>
                          </select>

                          {(editType === 'expense' || editType === 'income') && (
                            <select
                              value={editCategoryId}
                              onChange={(e) => setEditCategoryId(e.target.value)}
                              className="w-full rounded-lg bg-slate-900 border border-slate-700 px-2 py-1.5 text-xs text-white"
                            >
                              {editMatchingCats.map((c) => (
                                <option key={c.id} value={c.id}>
                                  {c.name}
                                </option>
                              ))}
                            </select>
                          )}

                          {editType === 'reimbursement' && (
                            <select
                              value={editParentTxId}
                              onChange={(e) => setEditParentTxId(e.target.value)}
                              className="w-full rounded-lg bg-slate-900 border border-slate-700 px-2 py-1.5 text-xs text-white"
                            >
                              {editAvailableParents.map((p) => (
                                <option key={p.id} value={p.id}>
                                  {(p.counterparty || p.description || 'Despesa') +
                                    ` (${formatBRL(Number(p.amount))})`}
                                </option>
                              ))}
                            </select>
                          )}
                        </td>

                        <td className="py-3 px-4 align-top space-y-1.5 min-w-[160px]">
                          <select
                            value={editAccountId}
                            onChange={(e) => setEditAccountId(e.target.value)}
                            className="w-full rounded-lg bg-slate-900 border border-slate-700 px-2 py-1.5 text-xs text-white"
                          >
                            {accounts.map((a) => (
                              <option key={a.id} value={a.id}>
                                {a.name}
                              </option>
                            ))}
                          </select>

                          {editType === 'transfer' && (
                            <select
                              value={editToAccountId}
                              onChange={(e) => setEditToAccountId(e.target.value)}
                              className="w-full rounded-lg bg-slate-900 border border-slate-700 px-2 py-1.5 text-xs text-white"
                            >
                              {accounts
                                .filter((a) => a.id !== editAccountId)
                                .map((a) => (
                                  <option key={a.id} value={a.id}>
                                    → {a.name}
                                  </option>
                                ))}
                            </select>
                          )}
                        </td>

                        <td className="py-3 px-4 align-top space-y-1.5 min-w-[190px]">
                          <input
                            type="text"
                            value={editCounterparty}
                            onChange={(e) => setEditCounterparty(e.target.value)}
                            placeholder="Fornecedor / pessoa"
                            className="w-full rounded-lg bg-slate-900 border border-slate-700 px-2 py-1.5 text-xs text-white"
                          />
                          <input
                            type="text"
                            value={editDescription}
                            onChange={(e) => setEditDescription(e.target.value)}
                            placeholder="Descrição"
                            className="w-full rounded-lg bg-slate-900 border border-slate-700 px-2 py-1.5 text-xs text-slate-200"
                          />
                          {editType === 'expense' && (
                            <div className="flex items-center gap-1.5">
                              <span className="text-[11px] text-slate-400 shrink-0">
                                Reemb. prev.:
                              </span>
                              <input
                                type="number"
                                step="0.01"
                                min="0"
                                value={editExpectedReimbInput}
                                onChange={(e) => setEditExpectedReimbInput(e.target.value)}
                                className="w-full rounded-lg bg-slate-900 border border-slate-700 px-2 py-1 text-right text-xs text-white"
                              />
                            </div>
                          )}
                        </td>

                        <td className="py-3 px-4 align-top space-y-1.5 text-right min-w-[130px]">
                          <input
                            type="number"
                            step="0.01"
                            min="0.01"
                            value={editAmountInput}
                            onChange={(e) => setEditAmountInput(e.target.value)}
                            className="w-28 rounded-lg bg-slate-900 border border-teal-400 px-2 py-1.5 text-right text-xs text-white"
                          />
                          <select
                            value={editStatus}
                            onChange={(e) =>
                              setEditStatus(e.target.value as TransactionStatus)
                            }
                            className="w-28 rounded-lg bg-slate-900 border border-slate-700 px-2 py-1 text-xs text-slate-200"
                          >
                            <option value="paid">Pago</option>
                            <option value="pending">Pendente</option>
                          </select>
                        </td>

                        <td className="py-3 px-4 align-top text-right">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={savingEdit}
                              onClick={() => saveTransactionEdit(tx.id)}
                              className="p-1.5 rounded bg-teal-400 text-slate-950 hover:bg-teal-300 disabled:opacity-50 cursor-pointer"
                              title="Salvar alterações"
                            >
                              <Check size={14} />
                            </button>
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

                  return (
                    <tr
                      key={tx.id}
                      className={isConfirmingDelete ? 'bg-rose-950/20' : undefined}
                    >
                      <td className="py-3 px-4 text-slate-300">{tx.transaction_date}</td>
                      <td className="py-3 px-4 text-slate-400">{tx.competence_date}</td>
                      <td className="py-3 px-4">
                        {isTransfer ? (
                          <span className="inline-flex items-center gap-1 text-sky-400 font-medium">
                            <ArrowRightLeft size={14} /> Transferência
                          </span>
                        ) : (
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-white font-medium">
                              {cat?.name ?? tx.type}
                            </span>
                            {tx.type === 'reimbursement' && (
                              <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-950/80 text-amber-300 border border-amber-800/60">
                                Reembolso
                              </span>
                            )}
                            {tx.status === 'pending' && (
                              <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-800 text-slate-300 border border-slate-700">
                                Pendente
                              </span>
                            )}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4 text-slate-300">
                        {isTransfer
                          ? `${acc?.name ?? ''} → ${toAcc?.name ?? ''}`
                          : acc?.name ?? '—'}
                      </td>
                      <td className="py-3 px-4 text-slate-400">
                        {[tx.counterparty, tx.description].filter(Boolean).join(' • ') || '—'}
                      </td>
                      <td
                        className={`py-3 px-4 text-right font-semibold ${
                          isTransfer
                            ? 'text-sky-400'
                            : isPositive
                            ? 'text-teal-300'
                            : 'text-rose-400'
                        }`}
                      >
                        {formatBRL(Number(tx.amount))}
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
                              onClick={() => handleDelete(tx.id)}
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
                              onClick={() => startEditTransaction(tx)}
                              className="inline-flex items-center gap-1 text-xs text-sky-400 hover:text-sky-300 cursor-pointer"
                              title="Editar lançamento"
                            >
                              <Pencil size={13} />
                              <span>Editar</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => requestDelete(tx.id)}
                              className="inline-flex items-center gap-1 text-xs text-slate-400 hover:text-rose-400 cursor-pointer"
                              title="Excluir lançamento"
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

        {!loading && !hasActiveSearch && remainingCount > 0 && (
          <div className="p-3.5 border-t border-slate-800 flex justify-center">
            <button
              type="button"
              onClick={() => setVisibleCount((prev) => prev + LOAD_MORE_STEP)}
              className="inline-flex items-center gap-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 px-4 py-2 text-xs font-medium text-teal-300 transition cursor-pointer"
            >
              <span>Mostrar mais ({remainingCount} restantes)</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
}