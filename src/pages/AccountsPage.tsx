import { useEffect, useMemo, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  Landmark,
  CreditCard,
  Plus,
  CheckCircle2,
  Download,
  Upload,
  Pencil,
  Check,
  X,
  Trash2,
  ArrowRightLeft,
  ChevronDown,
  ChevronUp,
  Wallet,
  FileText,
  FileSpreadsheet,
  AlertTriangle,
} from 'lucide-react';
import { supabase } from '../lib/supabase';
import { useAuth } from '../contexts/AuthContext';
import type {
  Account,
  AccountType,
  Category,
  Transaction,
  TransactionType,
} from '../types/database';
import { calculateAccountBalance, formatBRL } from '../lib/financeEngine';

const ACCOUNT_TYPE_LABELS: Record<AccountType, string> = {
  checking: 'Conta Corrente',
  savings: 'Poupança / Investimento',
  cash: 'Carteira / Dinheiro',
  credit_card: 'Cartão de Crédito',
};

type BankImportProfile =
  | 'ofx'
  | 'nubank'
  | 'inter'
  | 'itau'
  | 'bradesco'
  | 'bb'
  | 'generic';

const BANK_PROFILE_LABELS: Record<BankImportProfile, string> = {
  ofx: 'OFX (Padrão Bancário)',
  nubank: 'Nubank (CSV)',
  inter: 'Banco Inter (CSV)',
  itau: 'Itaú (CSV)',
  bradesco: 'Bradesco (CSV)',
  bb: 'Banco do Brasil (CSV)',
  generic: 'Mapeamento Genérico (CSV)',
};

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

interface StatementDraftRow {
  id: string;
  selected: boolean;
  date: string;
  description: string;
  amount: number;
  txType: 'expense' | 'income' | 'transfer';
  categoryId: string;
  isPossibleDuplicate: boolean;
  externalId?: string | null;
}

function normalizeText(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

function splitCsvLineSmart(line: string, sep: string): string[] {
  const result: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === sep && !inQuotes) {
      result.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  result.push(current.trim());
  return result.map((cell) => cell.replace(/^"|"$/g, '').trim());
}

function parseCsvMatrix(raw: string): string[][] {
  const clean = raw.replace(/^\uFEFF/, '');
  const lines = clean
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  if (lines.length === 0) return [];
  const sample = lines.slice(0, 6).join('\n');
  const semiCount = (sample.match(/;/g) || []).length;
  const commaCount = (sample.match(/,/g) || []).length;
  const sep = semiCount >= commaCount ? ';' : ',';
  return lines.map((line) => splitCsvLineSmart(line, sep));
}

function parseNumberBR(value: string): number {
  const cleaned = value.replace(/[R$\s]/g, '');
  if (!cleaned) return NaN;
  if (cleaned.includes(',') && cleaned.includes('.')) {
    return Number(cleaned.replace(/\./g, '').replace(',', '.'));
  }
  if (cleaned.includes(',')) {
    return Number(cleaned.replace(',', '.'));
  }
  return Number(cleaned);
}

function parseDateFlexible(value: string, fallback: string): string {
  const clean = value.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(clean)) return clean;

  const brMatch = clean.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (brMatch) {
    const [, dd, mm, yyyy] = brMatch;
    return `${yyyy}-${mm}-${dd}`;
  }

  const ofxMatch = clean.match(/^(\d{4})(\d{2})(\d{2})/);
  if (ofxMatch) {
    const [, yyyy, mm, dd] = ofxMatch;
    return `${yyyy}-${mm}-${dd}`;
  }

  return fallback;
}

function isValidDateStr(value: string): boolean {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return true;
  if (/^\d{2}\/\d{2}\/\d{4}$/.test(value)) return true;
  if (/^\d{8}/.test(value)) return true;
  return false;
}

function detectTransferHint(description: string): boolean {
  const norm = normalizeText(description);
  return (
    norm.includes('pagamento de fatura') ||
    norm.includes('pgto fatura') ||
    norm.includes('fatura cartao') ||
    norm.includes('transferencia enviada') ||
    norm.includes('transferencia recebida') ||
    norm.includes('transf ') ||
    norm.includes('aplicacao') ||
    norm.includes('resgate')
  );
}

function parseOfxTransactions(
  rawText: string,
  account: Account,
  existingTxs: Transaction[],
  fallbackDate: string
): StatementDraftRow[] {
  const blocks = rawText.match(/<STMTTRN>[\s\S]*?<\/STMTTRN>/gi) ?? [];
  const accountTxs = existingTxs.filter((t) => t.account_id === account.id);
  const isCard = account.type === 'credit_card';

  const extractTag = (block: string, tag: string): string => {
    const regex = new RegExp(`<${tag}[^>]*>([^<\\r\\n]+)`, 'i');
    const match = block.match(regex);
    return match ? match[1].trim() : '';
  };

return blocks.flatMap((block, idx) => {
    const rawDate = extractTag(block, 'DTPOSTED');
    const rawAmt = extractTag(block, 'TRNAMT');
    const memo = extractTag(block, 'MEMO');
    const name = extractTag(block, 'NAME');
    const fitId = extractTag(block, 'FITID');
    const desc = [name, memo].filter(Boolean).join(' • ') || 'Lançamento OFX';

    const parsedAmt = Number(rawAmt.replace(',', '.'));
    if (Number.isNaN(parsedAmt) || parsedAmt === 0) return [];

    const dateIso = parseDateFlexible(rawDate, fallbackDate);
    const absAmount = Math.abs(parsedAmt);

    let txType: 'expense' | 'income' | 'transfer';
    if (detectTransferHint(desc)) {
      txType = 'transfer';
    } else if (isCard) {
      txType = parsedAmt < 0 ? 'expense' : 'income';
    } else {
      txType = parsedAmt < 0 ? 'expense' : 'income';
    }

    const isPossibleDuplicate = accountTxs.some(
      (existing) =>
        existing.transaction_date === dateIso &&
        Math.abs(Number(existing.amount) - absAmount) < 0.01 &&
        normalizeText(existing.description ?? existing.counterparty ?? '') ===
          normalizeText(desc)
    );

    const row: StatementDraftRow = {
      id: `ofx-${idx}-${dateIso}-${absAmount}`,
      selected: !isPossibleDuplicate,
      date: dateIso,
      description: desc,
      amount: absAmount,
      txType,
      categoryId: '',
      isPossibleDuplicate,
      externalId: fitId ? fitId : null,
    };

    return [row];
  });
}

function findColumnIndex(headersNorm: string[], candidates: string[]): number {
  for (const cand of candidates) {
    const exactIdx = headersNorm.findIndex((h) => h === cand);
    if (exactIdx !== -1) return exactIdx;
  }
  for (const cand of candidates) {
    const partialIdx = headersNorm.findIndex((h) => h.includes(cand));
    if (partialIdx !== -1) return partialIdx;
  }
  return -1;
}

function parseBankCsvTransactions(
  matrix: string[][],
  profile: BankImportProfile,
  account: Account,
  existingTxs: Transaction[],
  fallbackDate: string,
  genericMap: { dateCol: number; descCol: number; amountCol: number }
): StatementDraftRow[] {
  if (matrix.length < 2) return [];

  let headerRowIdx = 0;
  for (let i = 0; i < Math.min(matrix.length, 8); i++) {
    const joined = normalizeText(matrix[i].join(' '));
    if (
      joined.includes('data') &&
      (joined.includes('valor') || joined.includes('lancamento') || joined.includes('descricao') || joined.includes('historico'))
    ) {
      headerRowIdx = i;
      break;
    }
  }

  const headersNorm = matrix[headerRowIdx].map((h) => normalizeText(h));
  const dataRows = matrix.slice(headerRowIdx + 1);
  const accountTxs = existingTxs.filter((t) => t.account_id === account.id);
  const isCard = account.type === 'credit_card';

  let dateIdx = genericMap.dateCol;
  let descIdx = genericMap.descCol;
  let amtIdx = genericMap.amountCol;

  if (profile === 'nubank') {
    dateIdx = findColumnIndex(headersNorm, ['date', 'data']);
    descIdx = findColumnIndex(headersNorm, ['title', 'descricao', 'description', 'estabelecimento']);
    amtIdx = findColumnIndex(headersNorm, ['amount', 'valor']);
  } else if (profile === 'inter') {
    dateIdx = findColumnIndex(headersNorm, ['data lancamento', 'data', 'date']);
    descIdx = findColumnIndex(headersNorm, ['historico', 'descricao', 'description', 'titulo']);
    amtIdx = findColumnIndex(headersNorm, ['valor', 'amount']);
  } else if (profile === 'itau') {
    dateIdx = findColumnIndex(headersNorm, ['data']);
    descIdx = findColumnIndex(headersNorm, ['lancamento', 'descricao', 'historico']);
    amtIdx = findColumnIndex(headersNorm, ['valor (r$)', 'valor']);
  } else if (profile === 'bradesco') {
    dateIdx = findColumnIndex(headersNorm, ['data']);
    descIdx = findColumnIndex(headersNorm, ['historico', 'descricao', 'lancamento']);
    amtIdx = findColumnIndex(headersNorm, ['credito (r$)', 'debito (r$)', 'valor']);
  } else if (profile === 'bb') {
    dateIdx = findColumnIndex(headersNorm, ['data', 'dt. balancete']);
    descIdx = findColumnIndex(headersNorm, ['historico', 'detalhes', 'descricao']);
    amtIdx = findColumnIndex(headersNorm, ['valor']);
  } else {
    if (dateIdx < 0) dateIdx = 0;
    if (descIdx < 0) descIdx = 1;
    if (amtIdx < 0) amtIdx = Math.max(0, headersNorm.length - 1);
  }

  const creditIdx =
    profile === 'bradesco' ? findColumnIndex(headersNorm, ['credito (r$)', 'credito']) : -1;
  const debitIdx =
    profile === 'bradesco' ? findColumnIndex(headersNorm, ['debito (r$)', 'debito']) : -1;

  const result: StatementDraftRow[] = [];

  dataRows.forEach((cols, idx) => {
    const rawDate = dateIdx >= 0 ? (cols[dateIdx] ?? '') : '';
    const rawDesc = descIdx >= 0 ? (cols[descIdx] ?? '') : '';

    let signedAmt = NaN;
    if (profile === 'bradesco' && creditIdx >= 0 && debitIdx >= 0) {
      const cred = parseNumberBR(cols[creditIdx] ?? '');
      const deb = parseNumberBR(cols[debitIdx] ?? '');
      if (!Number.isNaN(cred) && cred > 0) signedAmt = Math.abs(cred);
      else if (!Number.isNaN(deb) && deb !== 0) signedAmt = -Math.abs(deb);
    }

    if (Number.isNaN(signedAmt)) {
      const rawAmt = amtIdx >= 0 ? (cols[amtIdx] ?? '') : '';
      signedAmt = parseNumberBR(rawAmt);
    }

    if (!rawDesc.trim() && Number.isNaN(signedAmt)) return;
    if (!isValidDateStr(rawDate) && Number.isNaN(signedAmt)) return;
    if (Number.isNaN(signedAmt) || signedAmt === 0) return;

    const dateIso = parseDateFlexible(rawDate, fallbackDate);
    const desc = rawDesc.trim() || 'Lançamento importado';
    const absAmount = Math.abs(signedAmt);

    let txType: 'expense' | 'income' | 'transfer';
    if (detectTransferHint(desc)) {
      txType = 'transfer';
    } else if (profile === 'nubank' && isCard) {
      txType = signedAmt > 0 ? 'expense' : 'income';
    } else {
      txType = signedAmt < 0 ? 'expense' : 'income';
    }

    const isPossibleDuplicate = accountTxs.some(
      (existing) =>
        existing.transaction_date === dateIso &&
        Math.abs(Number(existing.amount) - absAmount) < 0.01 &&
        normalizeText(existing.description ?? existing.counterparty ?? '') ===
          normalizeText(desc)
    );

    result.push({
      id: `stmt-${idx}-${dateIso}-${absAmount}`,
      selected: !isPossibleDuplicate,
      date: dateIso,
      description: desc,
      amount: absAmount,
      txType,
      categoryId: '',
      isPossibleDuplicate,
    });
  });

  return result;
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

export function AccountsPage() {
  const { user } = useAuth();
  const today = new Date().toISOString().slice(0, 10);

  const [accounts, setAccounts] = useState<Account[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [loading, setLoading] = useState(true);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Painel de extrato da conta selecionada
  const [selectedStatementAccountId, setSelectedStatementAccountId] = useState<string | null>(null);
  const [statementStatusFilter, setStatementStatusFilter] = useState<'all' | 'paid' | 'pending'>('all');
  const [updatingTxCategoryId, setUpdatingTxCategoryId] = useState<string | null>(null);

  // Importador de extrato bancário dentro do painel de extrato
  const [statementImporterOpen, setStatementImporterOpen] = useState(false);
  const [bankProfile, setBankProfile] = useState<BankImportProfile>('nubank');
  const [rawStatementText, setRawStatementText] = useState('');
  const [csvHeaders, setCsvHeaders] = useState<string[]>([]);
  const [genericMap, setGenericMap] = useState({
    dateCol: 0,
    descCol: 1,
    amountCol: 2,
  });
  const [statementDrafts, setStatementDrafts] = useState<StatementDraftRow[]>([]);
  const [batchCategoryId, setBatchCategoryId] = useState('');
  const [importingStatement, setImportingStatement] = useState(false);

  // Painel expansível de importação CSV de contas e novo cadastro
  const [importOpen, setImportOpen] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);

  // Formulário Nova Conta
  const [accName, setAccName] = useState('');
  const [accType, setAccType] = useState<AccountType>('checking');
  const [initialBalance, setInitialBalance] = useState('0');
  const [initialBalanceDate, setInitialBalanceDate] = useState(today);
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

  // Atalho de Pagamento de Fatura / Transferência
  const [payingCard, setPayingCard] = useState<Account | null>(null);
  const [paySourceAccountId, setPaySourceAccountId] = useState('');
  const [payAmount, setPayAmount] = useState('');
  const [payDate, setPayDate] = useState(today);
  const [payingSaving, setPayingSaving] = useState(false);

  // Importação CSV de Contas
  const [accPreview, setAccPreview] = useState<ParsedAccountRow[]>([]);
  const [importingAcc, setImportingAcc] = useState(false);

  const loadData = async () => {
    if (!user) return;
    setLoading(true);
    setError(null);

    const [accRes, catRes, txRes] = await Promise.all([
      supabase.from('accounts').select('*').order('created_at', { ascending: true }),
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
          'Erro ao carregar contas.'
      );
    } else {
      const accList = accRes.data ?? [];
      setAccounts(accList);
      setCategories(catRes.data ?? []);
      setTransactions(txRes.data ?? []);

      const firstCash = accList.find((a) => a.is_active && a.type !== 'credit_card');
      if (firstCash && !paySourceAccountId) {
        setPaySourceAccountId(firstCash.id);
      }
    }
    setLoading(false);
  };

  useEffect(() => {
    loadData();
  }, [user]);

  const accountMap = useMemo(() => new Map(accounts.map((a) => [a.id, a])), [accounts]);
  const categoryMap = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);

  const cashAccounts = useMemo(
    () => accounts.filter((a) => a.type !== 'credit_card'),
    [accounts]
  );

  const creditCards = useMemo(
    () => accounts.filter((a) => a.type === 'credit_card'),
    [accounts]
  );

  const accountBalances = useMemo(() => {
    const map = new Map<string, number>();
    for (const acc of accounts) {
      map.set(acc.id, calculateAccountBalance(acc, transactions));
    }
    return map;
  }, [accounts, transactions]);

  const totals = useMemo(() => {
    const checkingAndCash = cashAccounts
      .filter((a) => a.is_active && (a.type === 'checking' || a.type === 'cash'))
      .reduce((sum, a) => sum + (accountBalances.get(a.id) ?? 0), 0);

    const savings = cashAccounts
      .filter((a) => a.is_active && a.type === 'savings')
      .reduce((sum, a) => sum + (accountBalances.get(a.id) ?? 0), 0);

    const cardDebt = creditCards
      .filter((a) => a.is_active)
      .reduce((sum, a) => sum + Math.max(0, -(accountBalances.get(a.id) ?? 0)), 0);

    return {
      checkingAndCash,
      savings,
      cardDebt,
      netAvailable: checkingAndCash + savings - cardDebt,
    };
  }, [cashAccounts, creditCards, accountBalances]);

  const selectedStatementAccount = useMemo(
    () => accounts.find((a) => a.id === selectedStatementAccountId) ?? null,
    [accounts, selectedStatementAccountId]
  );

  const statementTransactions = useMemo(() => {
    if (!selectedStatementAccountId) return [];
    return transactions.filter((tx) => {
      const touchesAccount =
        tx.account_id === selectedStatementAccountId ||
        (tx.type === 'transfer' && tx.to_account_id === selectedStatementAccountId);
      if (!touchesAccount) return false;
      if (statementStatusFilter === 'all') return true;
      return tx.status === statementStatusFilter;
    });
  }, [transactions, selectedStatementAccountId, statementStatusFilter]);

  const rebuildStatementDrafts = (
    text: string,
    profile: BankImportProfile,
    targetAcc: Account | null,
    mapCfg: { dateCol: number; descCol: number; amountCol: number }
  ) => {
    if (!text.trim() || !targetAcc) {
      setStatementDrafts([]);
      return;
    }

    const trimmed = text.trim();
    if (profile === 'ofx' || trimmed.startsWith('OFXHEADER') || trimmed.includes('<STMTTRN>')) {
      setCsvHeaders([]);
      setStatementDrafts(parseOfxTransactions(trimmed, targetAcc, transactions, today));
      return;
    }

    const matrix = parseCsvMatrix(trimmed);
    if (matrix.length > 0) {
      setCsvHeaders(matrix[0]);
    } else {
      setCsvHeaders([]);
    }
    setStatementDrafts(
      parseBankCsvTransactions(matrix, profile, targetAcc, transactions, today, mapCfg)
    );
  };

  const handleStatementFileUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !selectedStatementAccount) return;

    setError(null);
    setFeedback(null);

    const text = await file.text();
    const isOfxFile = file.name.toLowerCase().endsWith('.ofx');
    const nextProfile: BankImportProfile = isOfxFile ? 'ofx' : bankProfile;
    if (isOfxFile) setBankProfile('ofx');

    setRawStatementText(text);
    rebuildStatementDrafts(text, nextProfile, selectedStatementAccount, genericMap);
  };

  useEffect(() => {
    if (!statementImporterOpen || !rawStatementText.trim() || !selectedStatementAccount) return;
    rebuildStatementDrafts(rawStatementText, bankProfile, selectedStatementAccount, genericMap);
  }, [bankProfile, genericMap, selectedStatementAccountId]);

  const handleUpdateDraftRow = (
    draftId: string,
    patch: Partial<StatementDraftRow>
  ) => {
    setStatementDrafts((prev) =>
      prev.map((row) => {
        if (row.id !== draftId) return row;
        const updated = { ...row, ...patch };
        if (patch.txType === 'transfer') {
          updated.categoryId = '';
        }
        return updated;
      })
    );
  };

  const handleApplyBatchCategory = () => {
    if (!batchCategoryId) return;
    const chosenCat = categoryMap.get(batchCategoryId);
    if (!chosenCat) return;

    setStatementDrafts((prev) =>
      prev.map((row) => {
        if (!row.selected || row.txType === 'transfer') return row;
        if (chosenCat.type !== row.txType) return row;
        return { ...row, categoryId: chosenCat.id };
      })
    );
  };

  const handleConfirmStatementImport = async () => {
    if (!user || !selectedStatementAccount) return;
    const rowsToInsert = statementDrafts.filter((r) => r.selected && r.amount > 0);
    if (rowsToInsert.length === 0) return;

    setImportingStatement(true);
    setError(null);
    setFeedback(null);

    const defaultTransferTarget =
      selectedStatementAccount.type === 'credit_card'
        ? cashAccounts.find((a) => a.is_active)?.id ?? null
        : creditCards.find((a) => a.is_active)?.id ?? null;

    const payload = rowsToInsert.map((r) => {
      const isTransfer = r.txType === 'transfer';
      return {
        user_id: user.id,
        type: r.txType as TransactionType,
        account_id: selectedStatementAccount.id,
        to_account_id:
          isTransfer && defaultTransferTarget && defaultTransferTarget !== selectedStatementAccount.id
            ? defaultTransferTarget
            : null,
        category_id: isTransfer ? null : r.categoryId || null,
        amount: r.amount,
        expected_reimbursement: 0,
        transaction_date: r.date,
        competence_date: r.date,
        counterparty: null,
        description: r.description,
        status: 'paid' as const,
      };
    });

    const { error: insErr } = await supabase.from('transactions').insert(payload);
    setImportingStatement(false);

    if (insErr) {
      setError(insErr.message);
      return;
    }

    setStatementDrafts([]);
    setRawStatementText('');
    setStatementImporterOpen(false);
    setFeedback(
      `${payload.length} lançamento(s) importado(s) no extrato de "${selectedStatementAccount.name}".`
    );
    await loadData();
  };

  const handleUpdateTransactionCategory = async (tx: Transaction, nextCategoryId: string) => {
    setError(null);
    setFeedback(null);
    setUpdatingTxCategoryId(tx.id);

    const { error: updErr } = await supabase
      .from('transactions')
      .update({ category_id: nextCategoryId || null })
      .eq('id', tx.id);

    setUpdatingTxCategoryId(null);

    if (updErr) {
      setError(updErr.message);
      return;
    }

    setFeedback('Categoria do lançamento atualizada.');
    await loadData();
  };

  const getPendingCardAmount = (cardId: string): number => {
    return transactions
      .filter(
        (t) =>
          t.account_id === cardId &&
          t.status === 'pending' &&
          t.type === 'expense'
      )
      .reduce((s, t) => s + Number(t.amount), 0);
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
    setCreateOpen(false);
    setFeedback('Conta cadastrada com sucesso.');
    await loadData();
  };

  const startEditingAccount = (acc: Account) => {
    setConfirmDeleteAccId(null);
    setPayingCard(null);
    setEditingAccId(acc.id);
    setEditAccName(acc.name);
    setEditAccBalance(String(acc.initial_balance));
    setEditAccDate(acc.initial_balance_date);
    setEditAccClosing(acc.closing_day ? String(acc.closing_day) : '');
    setEditAccDue(acc.due_day ? String(acc.due_day) : '');
    setEditAccActive(acc.is_active);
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

    const { error: delErr } = await supabase.from('accounts').delete().eq('id', acc.id);

    setDeletingAccId(null);
    setConfirmDeleteAccId(null);

    if (delErr) {
      setError(
        `Não foi possível excluir "${acc.name}" porque há lançamentos vinculados. Edite a conta e desmarque "Conta ativa" para ocultá-la sem perder o histórico.`
      );
      return;
    }

    if (selectedStatementAccountId === acc.id) {
      setSelectedStatementAccountId(null);
    }
    setFeedback(`Conta "${acc.name}" excluída.`);
    await loadData();
  };

  const openPayCardModal = (card: Account) => {
    const rawBal = accountBalances.get(card.id) ?? 0;
    const openAmount = Math.max(0, -rawBal);
    setEditingAccId(null);
    setConfirmDeleteAccId(null);
    setPayingCard(card);
    setPayAmount(openAmount > 0 ? openAmount.toFixed(2) : '');
    setPayDate(today);
    const defaultSource = cashAccounts.find((a) => a.is_active);
    if (defaultSource) setPaySourceAccountId(defaultSource.id);
  };

  const handleConfirmPayCard = async (e: FormEvent) => {
    e.preventDefault();
    if (!user || !payingCard || !paySourceAccountId) return;

    const val = Number(payAmount);
    if (Number.isNaN(val) || val <= 0) {
      setError('Informe um valor de pagamento maior que zero.');
      return;
    }

    setPayingSaving(true);
    setError(null);
    setFeedback(null);

    const { error: txErr } = await supabase.from('transactions').insert({
      user_id: user.id,
      type: 'transfer',
      account_id: paySourceAccountId,
      to_account_id: payingCard.id,
      category_id: null,
      amount: val,
      expected_reimbursement: 0,
      transaction_date: payDate,
      competence_date: payDate,
      counterparty: null,
      description: `Pagamento fatura ${payingCard.name}`,
      status: 'paid',
    });

    setPayingSaving(false);

    if (txErr) {
      setError(txErr.message);
      return;
    }

    setFeedback(`Pagamento de ${formatBRL(val)} registrado para "${payingCard.name}".`);
    setPayingCard(null);
    setPayAmount('');
    await loadData();
  };

  const handleAccountCsvUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setError(null);
    setFeedback(null);
    const text = await file.text();
    const rows = parseCsvMatrix(text);

    if (rows.length < 2) {
      setError('O arquivo CSV de contas está vazio ou sem linhas de dados.');
      return;
    }

    const parsed: ParsedAccountRow[] = rows.slice(1).map((cols, idx) => {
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
      const parsedDate = parseDateFlexible(rawDate, '');
      const closing = rawClose ? Number(rawClose) : null;
      const due = rawDue ? Number(rawDue) : null;

      let rowError: string | undefined;
      if (!rawName.trim()) rowError = 'Nome obrigatório';
      else if (!mappedType) rowError = `Tipo inválido ("${rawType}")`;
      else if (Number.isNaN(bal)) rowError = 'Saldo inicial inválido';
      else if (!parsedDate || !isValidDateStr(rawDate)) {
        rowError = 'Data base inválida (use YYYY-MM-DD ou DD/MM/YYYY)';
      }

      return {
        lineNumber: idx + 2,
        name: rawName.trim(),
        type: mappedType ?? 'checking',
        initial_balance: Number.isNaN(bal) ? 0 : bal,
        initial_balance_date: parsedDate || today,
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

    const { error: insertErr } = await supabase.from('accounts').insert(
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

    setImportingAcc(false);

    if (insertErr) {
      setError(insertErr.message);
      return;
    }

    setAccPreview([]);
    setImportOpen(false);
    setFeedback(`${validRows.length} conta(s) importada(s) com sucesso.`);
    await loadData();
  };

  const renderAccountCard = (acc: Account) => {
    const isCard = acc.type === 'credit_card';
    const currentBalance = accountBalances.get(acc.id) ?? 0;
    const openInvoice = isCard ? Math.max(0, -currentBalance) : 0;
    const pendingCard = isCard ? getPendingCardAmount(acc.id) : 0;
    const isEditing = editingAccId === acc.id;
    const isConfirmingDelete = confirmDeleteAccId === acc.id;
    const isSelectedStatement = selectedStatementAccountId === acc.id;

    if (isEditing) {
      return (
        <div
          key={acc.id}
          className="bg-slate-900 border border-teal-400/50 rounded-2xl p-4 space-y-3"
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
              <span>Ativa</span>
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

          <div className={`grid grid-cols-1 ${isCard ? 'sm:grid-cols-3' : ''} gap-2.5`}>
            <div>
              <label className="block text-[11px] text-slate-400 mb-1">Data Base do Saldo</label>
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
                  <label className="block text-[11px] text-slate-400 mb-1">Dia Fechamento</label>
                  <input
                    type="number"
                    min={1}
                    max={31}
                    value={editAccClosing}
                    onChange={(e) => setEditAccClosing(e.target.value)}
                    className="w-full rounded-lg bg-slate-800 border border-slate-700 px-2.5 py-1.5 text-xs text-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">Dia Vencimento</label>
                  <input
                    type="number"
                    min={1}
                    max={31}
                    value={editAccDue}
                    onChange={(e) => setEditAccDue(e.target.value)}
                    className="w-full rounded-lg bg-slate-800 border border-slate-700 px-2.5 py-1.5 text-xs text-white"
                  />
                </div>
              </>
            )}
          </div>

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => setEditingAccId(null)}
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
        </div>
      );
    }

    return (
      <div
        key={acc.id}
        className={`bg-slate-900 border rounded-2xl p-5 flex flex-col justify-between gap-4 transition ${
          isSelectedStatement
            ? 'border-teal-400/70 ring-1 ring-teal-400/30'
            : isCard
            ? 'border-amber-500/25'
            : 'border-slate-800'
        } ${acc.is_active ? '' : 'opacity-55'}`}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div
              className={`p-2.5 rounded-xl shrink-0 ${
                isCard ? 'bg-amber-500/15 text-amber-400' : 'bg-teal-400/15 text-teal-300'
              }`}
            >
              {isCard ? <CreditCard size={20} /> : <Landmark size={20} />}
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h4 className="text-base font-semibold text-white truncate">{acc.name}</h4>
                {!acc.is_active && (
                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-800 text-slate-400">
                    Inativa
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-400">
                {ACCOUNT_TYPE_LABELS[acc.type]} • Base: {acc.initial_balance_date}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => startEditingAccount(acc)}
              title="Editar"
              className="p-1.5 rounded-lg text-slate-400 hover:text-teal-300 hover:bg-slate-800 cursor-pointer"
            >
              <Pencil size={14} />
            </button>
            <button
              type="button"
              onClick={() => {
                setEditingAccId(null);
                setConfirmDeleteAccId(isConfirmingDelete ? null : acc.id);
              }}
              title="Excluir"
              className="p-1.5 rounded-lg text-slate-400 hover:text-rose-400 hover:bg-slate-800 cursor-pointer"
            >
              <Trash2 size={14} />
            </button>
          </div>
        </div>

        <div className="space-y-1.5">
          {isCard ? (
            <>
              <div className="flex items-baseline justify-between">
                <span className="text-xs text-slate-400">Saldo em aberto (a pagar)</span>
                <span
                  className={`text-xl font-bold ${
                    openInvoice > 0 ? 'text-amber-300' : 'text-teal-300'
                  }`}
                >
                  {formatBRL(openInvoice)}
                </span>
              </div>
              <div className="flex items-center justify-between text-xs text-slate-400">
                <span>
                  {acc.closing_day && acc.due_day
                    ? `Fecha dia ${acc.closing_day} • Vence dia ${acc.due_day}`
                    : 'Ciclo não definido'}
                </span>
                {pendingCard > 0 && (
                  <span className="text-amber-300/90">
                    Pendente: {formatBRL(pendingCard)}
                  </span>
                )}
              </div>
            </>
          ) : (
            <>
              <div className="flex items-baseline justify-between">
                <span className="text-xs text-slate-400">Saldo atual calculado</span>
                <span
                  className={`text-xl font-bold ${
                    currentBalance >= 0 ? 'text-teal-300' : 'text-rose-400'
                  }`}
                >
                  {formatBRL(currentBalance)}
                </span>
              </div>
              <p className="text-xs text-slate-500">
                Saldo inicial na base: {formatBRL(Number(acc.initial_balance))}
              </p>
            </>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setStatementStatusFilter('all');
              setStatementDrafts([]);
              setRawStatementText('');
              setSelectedStatementAccountId((prev) => (prev === acc.id ? null : acc.id));
            }}
            className={`flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-medium transition cursor-pointer ${
              isSelectedStatement
                ? 'bg-teal-400/15 border-teal-400/50 text-teal-200'
                : 'bg-slate-800/80 hover:bg-slate-800 border-slate-700 text-slate-200'
            }`}
          >
            <FileText size={14} />
            <span>{isSelectedStatement ? 'Ocultar extrato' : 'Ver extrato'}</span>
          </button>

          {isCard && openInvoice > 0 && acc.is_active && (
            <button
              type="button"
              onClick={() => openPayCardModal(acc)}
              className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/35 px-3 py-2 text-xs font-semibold text-amber-200 transition cursor-pointer"
            >
              <ArrowRightLeft size={14} />
              <span>Pagar fatura</span>
            </button>
          )}
        </div>

        {isConfirmingDelete && (
          <div className="pt-2.5 border-t border-slate-800 flex items-center justify-between gap-2 text-xs">
            <span className="text-rose-300">Excluir conta?</span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setConfirmDeleteAccId(null)}
                className="px-2 py-1 rounded bg-slate-800 text-slate-200 hover:bg-slate-700 cursor-pointer"
              >
                Não
              </button>
              <button
                type="button"
                disabled={deletingAccId === acc.id}
                onClick={() => handleDeleteAccount(acc)}
                className="px-2.5 py-1 rounded bg-rose-600 text-white font-semibold hover:bg-rose-500 cursor-pointer disabled:opacity-50"
              >
                {deletingAccId === acc.id ? '...' : 'Sim'}
              </button>
            </div>
          </div>
        )}
      </div>
    );
  };

  const selectedDraftsCount = statementDrafts.filter((r) => r.selected).length;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold text-white">Contas e Cartões</h2>
          <p className="text-sm text-slate-400">
            Acompanhe saldos atualizados, faturas em aberto, extratos por conta e pagamentos.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setCreateOpen(false);
              setImportOpen((prev) => !prev);
            }}
            className="inline-flex items-center gap-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 px-3.5 py-2 text-xs font-medium text-slate-200 transition cursor-pointer"
          >
            <Upload size={14} className="text-teal-300" />
            <span>Importar CSV</span>
            {importOpen ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
          </button>

          <button
            type="button"
            onClick={() => {
              setImportOpen(false);
              setCreateOpen((prev) => !prev);
            }}
            className="inline-flex items-center gap-1.5 rounded-xl bg-teal-400 hover:bg-teal-300 px-3.5 py-2 text-xs font-semibold text-slate-950 transition cursor-pointer"
          >
            <Plus size={15} />
            <span>Nova Conta / Cartão</span>
          </button>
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

      {/* CARDS DE RESUMO */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Contas Correntes / Carteira</span>
            <Wallet size={15} className="text-teal-300" />
          </div>
          <p className="text-xl font-bold text-white mt-1.5">
            {formatBRL(totals.checkingAndCash)}
          </p>
        </div>

        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Reservas / Investimentos</span>
            <Landmark size={15} className="text-sky-400" />
          </div>
          <p className="text-xl font-bold text-sky-300 mt-1.5">{formatBRL(totals.savings)}</p>
        </div>

        <div className="bg-slate-900 border border-amber-500/25 rounded-2xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Faturas em Aberto</span>
            <CreditCard size={15} className="text-amber-400" />
          </div>
          <p className="text-xl font-bold text-amber-300 mt-1.5">{formatBRL(totals.cardDebt)}</p>
        </div>

        <div className="bg-slate-900 border border-teal-400/25 rounded-2xl p-4">
          <p className="text-xs text-slate-400">Patrimônio Líquido (Contas − Faturas)</p>
          <p
            className={`text-xl font-bold mt-1.5 ${
              totals.netAvailable >= 0 ? 'text-teal-300' : 'text-rose-400'
            }`}
          >
            {formatBRL(totals.netAvailable)}
          </p>
        </div>
      </div>

      {/* PAINEL EXPANSÍVEL: IMPORTAR CSV DE CONTAS */}
      {importOpen && (
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 space-y-3">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1">
              <h3 className="text-white font-semibold text-sm">Importar Contas e Cartões (CSV)</h3>
              <p className="text-xs text-slate-400">
                Colunas: <code>nome;tipo;saldo_inicial;data_base;dia_fechamento;dia_vencimento</code>
              </p>
            </div>

            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() =>
                  downloadCsvFile(
                    'modelo_contas.csv',
                    `nome;tipo;saldo_inicial;data_base;dia_fechamento;dia_vencimento\nConta Corrente;conta_corrente;1500.00;${today};;\nCartão Nubank;cartao_credito;0.00;${today};28;5`
                  )
                }
                className="inline-flex items-center gap-1.5 text-xs text-sky-400 hover:text-sky-300 cursor-pointer"
              >
                <Download size={14} />
                <span>Baixar modelo</span>
              </button>

              <label className="inline-flex items-center gap-1.5 text-xs bg-slate-800 hover:bg-slate-700 text-slate-200 px-3 py-1.5 rounded-lg border border-slate-700 cursor-pointer">
                <Upload size={14} />
                <span>Selecionar CSV</span>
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
            <div className="space-y-2 pt-1">
              <div className="max-h-40 overflow-y-auto border border-slate-800 rounded-lg divide-y divide-slate-800 text-xs">
                {accPreview.map((row) => (
                  <div
                    key={row.lineNumber}
                    className="px-3 py-1.5 flex items-center justify-between gap-2"
                  >
                    <span className="text-slate-200">
                      L{row.lineNumber}: {row.name} • {ACCOUNT_TYPE_LABELS[row.type]} •{' '}
                      {formatBRL(row.initial_balance)}
                    </span>
                    {row.error ? (
                      <span className="text-rose-400">{row.error}</span>
                    ) : (
                      <span className="text-teal-300">OK</span>
                    )}
                  </div>
                ))}
              </div>
              <button
                type="button"
                disabled={importingAcc || accPreview.filter((r) => !r.error).length === 0}
                onClick={handleConfirmAccountImport}
                className="py-2 px-3.5 rounded-lg bg-teal-400 hover:bg-teal-300 disabled:opacity-50 text-slate-950 text-xs font-semibold cursor-pointer"
              >
                {importingAcc ? 'Importando...' : 'Confirmar Importação de Contas'}
              </button>
            </div>
          )}
        </div>
      )}

      {/* PAINEL EXPANSÍVEL: NOVA CONTA / CARTÃO */}
      {createOpen && (
        <form
          onSubmit={handleCreateAccount}
          className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-4"
        >
          <div className="flex items-center justify-between">
            <h3 className="text-white font-semibold text-sm">Cadastrar Nova Conta ou Cartão</h3>
            <button
              type="button"
              onClick={() => setCreateOpen(false)}
              className="text-xs text-slate-400 hover:text-white cursor-pointer"
            >
              Fechar
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div>
              <label className="block text-xs text-slate-400 mb-1">Nome</label>
              <input
                type="text"
                required
                value={accName}
                onChange={(e) => setAccName(e.target.value)}
                placeholder="Ex.: Conta Corrente Inter"
                className="w-full rounded-lg bg-slate-800 border border-slate-700 px-3 py-2 text-sm text-white"
              />
            </div>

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
                {accType === 'credit_card' ? 'Saldo Inicial Fatura (R$)' : 'Saldo Inicial (R$)'}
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
          </div>

          {accType === 'credit_card' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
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
            </div>
          )}

          <button
            type="submit"
            className="inline-flex items-center gap-2 bg-teal-400 hover:bg-teal-300 text-slate-950 text-sm font-semibold px-4 py-2 rounded-lg cursor-pointer"
          >
            <Plus size={16} />
            <span>Salvar Conta</span>
          </button>
        </form>
      )}

      {/* PAINEL RÁPIDO: PAGAR FATURA DE CARTÃO */}
      {payingCard && (
        <form
          onSubmit={handleConfirmPayCard}
          className="bg-slate-900 border border-amber-500/40 rounded-2xl p-5 space-y-4"
        >
          <div className="flex items-center justify-between">
            <h3 className="text-amber-300 font-semibold text-sm flex items-center gap-2">
              <ArrowRightLeft size={16} />
              <span>Registrar pagamento de fatura — {payingCard.name}</span>
            </h3>
            <button
              type="button"
              onClick={() => setPayingCard(null)}
              className="text-xs text-slate-400 hover:text-white cursor-pointer"
            >
              Cancelar
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 items-end">
            <div>
              <label className="block text-xs text-slate-400 mb-1">Conta de Origem</label>
              <select
                value={paySourceAccountId}
                onChange={(e) => setPaySourceAccountId(e.target.value)}
                required
                className="w-full rounded-lg bg-slate-800 border border-slate-700 px-3 py-2 text-sm text-white"
              >
                {cashAccounts
                  .filter((a) => a.is_active)
                  .map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
              </select>
            </div>

            <div>
              <label className="block text-xs text-slate-400 mb-1">Valor Pago (R$)</label>
              <input
                type="number"
                step="0.01"
                min="0.01"
                required
                value={payAmount}
                onChange={(e) => setPayAmount(e.target.value)}
                className="w-full rounded-lg bg-slate-800 border border-slate-700 px-3 py-2 text-sm text-white"
              />
            </div>

            <div>
              <label className="block text-xs text-slate-400 mb-1">Data do Pagamento</label>
              <input
                type="date"
                required
                value={payDate}
                onChange={(e) => setPayDate(e.target.value)}
                className="w-full rounded-lg bg-slate-800 border border-slate-700 px-3 py-2 text-sm text-white"
              />
            </div>

            <button
              type="submit"
              disabled={payingSaving}
              className="bg-amber-400 hover:bg-amber-300 disabled:opacity-50 text-slate-950 text-sm font-semibold px-4 py-2 rounded-lg cursor-pointer"
            >
              {payingSaving ? 'Registrando...' : 'Confirmar Pagamento'}
            </button>
          </div>
        </form>
      )}

      {loading ? (
        <p className="text-sm text-slate-400">Carregando contas e cartões...</p>
      ) : (
        <div className="space-y-8">
          {/* CONTAS BANCÁRIAS E RESERVAS */}
          <section className="space-y-3">
            <h3 className="text-base font-semibold text-white">
              Contas Bancárias, Carteira e Reservas ({cashAccounts.length})
            </h3>
            {cashAccounts.length === 0 ? (
              <p className="text-sm text-slate-400">Nenhuma conta cadastrada ainda.</p>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                {cashAccounts.map(renderAccountCard)}
              </div>
            )}
          </section>

          {/* CARTÕES DE CRÉDITO */}
          <section className="space-y-3">
            <h3 className="text-base font-semibold text-white">
              Cartões de Crédito ({creditCards.length})
            </h3>
            {creditCards.length === 0 ? (
              <p className="text-sm text-slate-400">Nenhum cartão de crédito cadastrado ainda.</p>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                {creditCards.map(renderAccountCard)}
              </div>
            )}
          </section>

          {/* PAINEL DE EXTRATO E IMPORTAÇÃO BANCÁRIA */}
          {selectedStatementAccount && (
            <section className="bg-slate-900 border border-teal-400/35 rounded-2xl overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-800 bg-slate-950/40 flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-0.5">
                  <div className="flex items-center gap-2">
                    <FileText size={16} className="text-teal-300" />
                    <h3 className="text-base font-semibold text-white">
                      Extrato — {selectedStatementAccount.name}
                    </h3>
                  </div>
                  <p className="text-xs text-slate-400">
                    Saldo atual:{' '}
                    <strong className="text-teal-300">
                      {formatBRL(accountBalances.get(selectedStatementAccount.id) ?? 0)}
                    </strong>{' '}
                    • {statementTransactions.length} lançamento(s)
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setStatementImporterOpen((prev) => !prev)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-teal-400/15 hover:bg-teal-400/25 border border-teal-400/40 px-3 py-1.5 text-xs font-semibold text-teal-200 transition cursor-pointer"
                  >
                    <FileSpreadsheet size={14} />
                    <span>Importar extrato</span>
                    {statementImporterOpen ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                  </button>

                  <select
                    value={selectedStatementAccount.id}
                    onChange={(e) => {
                      setSelectedStatementAccountId(e.target.value);
                      setStatementDrafts([]);
                      setRawStatementText('');
                    }}
                    className="rounded-lg bg-slate-800 border border-slate-700 px-2.5 py-1.5 text-xs text-white"
                  >
                    {accounts.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name}
                      </option>
                    ))}
                  </select>

                  <div className="inline-flex rounded-lg bg-slate-800 p-0.5 border border-slate-700">
                    {(
                      [
                        ['all', 'Todos'],
                        ['paid', 'Pagos'],
                        ['pending', 'Pendentes'],
                      ] as const
                    ).map(([key, label]) => (
                      <button
                        key={key}
                        type="button"
                        onClick={() => setStatementStatusFilter(key)}
                        className={`px-2.5 py-1 rounded-md text-xs cursor-pointer ${
                          statementStatusFilter === key
                            ? 'bg-teal-400 text-slate-950 font-semibold'
                            : 'text-slate-300 hover:text-white'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      setSelectedStatementAccountId(null);
                      setStatementDrafts([]);
                      setRawStatementText('');
                    }}
                    className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
                    title="Fechar extrato"
                  >
                    <X size={16} />
                  </button>
                </div>
              </div>

              {/* IMPORTADOR DE EXTRATO BANCÁRIO (OFX + 5 BANCOS + GENÉRICO) */}
              {statementImporterOpen && (
                <div className="p-5 border-b border-slate-800 bg-slate-950/30 space-y-4">
                  <div className="flex flex-wrap items-end justify-between gap-3">
                    <div className="space-y-1">
                      <h4 className="text-sm font-semibold text-white">
                        Importar extrato em {selectedStatementAccount.name}
                      </h4>
                      <p className="text-xs text-slate-400">
                        Suporta OFX e CSV (Nubank, Inter, Itaú, Bradesco, Banco do Brasil ou mapeamento genérico). Depois você define ou ajusta as categorias.
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2.5">
                      <div>
                        <label className="block text-[11px] text-slate-400 mb-1">
                          Formato / Banco
                        </label>
                        <select
                          value={bankProfile}
                          onChange={(e) => setBankProfile(e.target.value as BankImportProfile)}
                          className="rounded-lg bg-slate-800 border border-slate-700 px-3 py-1.5 text-xs text-white"
                        >
                          {(Object.keys(BANK_PROFILE_LABELS) as BankImportProfile[]).map((key) => (
                            <option key={key} value={key}>
                              {BANK_PROFILE_LABELS[key]}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div className="self-end">
                        <label className="inline-flex items-center gap-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 px-3 py-1.5 text-xs font-medium text-teal-300 cursor-pointer">
                          <Upload size={14} />
                          <span>Selecionar OFX / CSV</span>
                          <input
                            type="file"
                            accept=".ofx,.csv,text/csv,application/x-ofx,text/plain"
                            onChange={handleStatementFileUpload}
                            className="hidden"
                          />
                        </label>
                      </div>
                    </div>
                  </div>

                  {bankProfile === 'generic' && csvHeaders.length > 0 && (
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 bg-slate-900 border border-slate-800 rounded-xl p-3">
                      <div>
                        <label className="block text-[11px] text-slate-400 mb-1">Coluna Data</label>
                        <select
                          value={genericMap.dateCol}
                          onChange={(e) =>
                            setGenericMap((prev) => ({
                              ...prev,
                              dateCol: Number(e.target.value),
                            }))
                          }
                          className="w-full rounded-lg bg-slate-800 border border-slate-700 px-2.5 py-1.5 text-xs text-white"
                        >
                          {csvHeaders.map((h, idx) => (
                            <option key={idx} value={idx}>
                              {h || `Coluna ${idx + 1}`}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div>
                        <label className="block text-[11px] text-slate-400 mb-1">
                          Coluna Descrição
                        </label>
                        <select
                          value={genericMap.descCol}
                          onChange={(e) =>
                            setGenericMap((prev) => ({
                              ...prev,
                              descCol: Number(e.target.value),
                            }))
                          }
                          className="w-full rounded-lg bg-slate-800 border border-slate-700 px-2.5 py-1.5 text-xs text-white"
                        >
                          {csvHeaders.map((h, idx) => (
                            <option key={idx} value={idx}>
                              {h || `Coluna ${idx + 1}`}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div>
                        <label className="block text-[11px] text-slate-400 mb-1">Coluna Valor</label>
                        <select
                          value={genericMap.amountCol}
                          onChange={(e) =>
                            setGenericMap((prev) => ({
                              ...prev,
                              amountCol: Number(e.target.value),
                            }))
                          }
                          className="w-full rounded-lg bg-slate-800 border border-slate-700 px-2.5 py-1.5 text-xs text-white"
                        >
                          {csvHeaders.map((h, idx) => (
                            <option key={idx} value={idx}>
                              {h || `Coluna ${idx + 1}`}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>
                  )}

                  {statementDrafts.length > 0 && (
                    <div className="space-y-3 bg-slate-900 border border-slate-800 rounded-xl p-3.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs text-slate-300">
                          <strong>{selectedDraftsCount}</strong> de{' '}
                          <strong>{statementDrafts.length}</strong> linha(s) selecionada(s) para
                          importar
                        </span>

                        <div className="flex flex-wrap items-center gap-2">
                          <select
                            value={batchCategoryId}
                            onChange={(e) => setBatchCategoryId(e.target.value)}
                            className="rounded-lg bg-slate-800 border border-slate-700 px-2.5 py-1 text-xs text-white"
                          >
                            <option value="">Aplicar categoria em lote...</option>
                            {categories
                              .filter((c) => c.is_active)
                              .map((c) => (
                                <option key={c.id} value={c.id}>
                                  {c.name} ({c.type === 'income' ? 'Receita' : 'Despesa'})
                                </option>
                              ))}
                          </select>

                          <button
                            type="button"
                            onClick={handleApplyBatchCategory}
                            disabled={!batchCategoryId}
                            className="rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 disabled:opacity-40 px-2.5 py-1 text-xs text-teal-300 cursor-pointer"
                          >
                            Aplicar nas selecionadas
                          </button>
                        </div>
                      </div>

                      <div className="max-h-72 overflow-y-auto border border-slate-800 rounded-lg divide-y divide-slate-800/80 text-xs">
                        {statementDrafts.map((row) => {
                          const rowCats = categories.filter(
                            (c) => c.is_active && c.type === row.txType
                          );

                          return (
                            <div
                              key={row.id}
                              className={`p-2.5 flex flex-wrap items-center justify-between gap-2 ${
                                row.selected ? '' : 'opacity-50'
                              }`}
                            >
                              <div className="flex items-center gap-2.5 min-w-[200px] flex-1">
                                <input
                                  type="checkbox"
                                  checked={row.selected}
                                  onChange={(e) =>
                                    handleUpdateDraftRow(row.id, { selected: e.target.checked })
                                  }
                                  className="rounded border-slate-600 bg-slate-800 text-teal-400 cursor-pointer"
                                />
                                <span className="text-slate-400 shrink-0">{row.date}</span>
                                <span className="text-white truncate">{row.description}</span>
                                {row.isPossibleDuplicate && (
                                  <span
                                    className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-950/90 border border-amber-700/60 text-amber-300 text-[10px] shrink-0"
                                    title="Já existe lançamento com mesma data, valor e descrição nesta conta"
                                  >
                                    <AlertTriangle size={11} />
                                    <span>Possível duplicata</span>
                                  </span>
                                )}
                              </div>

                              <div className="flex flex-wrap items-center gap-2 shrink-0">
                                <select
                                  value={row.txType}
                                  onChange={(e) =>
                                    handleUpdateDraftRow(row.id, {
                                      txType: e.target.value as 'expense' | 'income' | 'transfer',
                                    })
                                  }
                                  className="rounded bg-slate-800 border border-slate-700 px-2 py-1 text-xs text-white"
                                >
                                  <option value="expense">Despesa</option>
                                  <option value="income">Receita</option>
                                  <option value="transfer">Transferência</option>
                                </select>

                                {row.txType !== 'transfer' ? (
                                  <select
                                    value={row.categoryId}
                                    onChange={(e) =>
                                      handleUpdateDraftRow(row.id, { categoryId: e.target.value })
                                    }
                                    className="rounded bg-slate-800 border border-slate-700 px-2 py-1 text-xs text-white"
                                  >
                                    <option value="">Definir categoria depois...</option>
                                    {rowCats.map((c) => (
                                      <option key={c.id} value={c.id}>
                                        {c.name}
                                      </option>
                                    ))}
                                  </select>
                                ) : (
                                  <span className="text-sky-400 px-2">Sem categoria</span>
                                )}

                                <span
                                  className={`font-semibold w-24 text-right ${
                                    row.txType === 'transfer'
                                      ? 'text-sky-400'
                                      : row.txType === 'income'
                                      ? 'text-teal-300'
                                      : 'text-rose-400'
                                  }`}
                                >
                                  {row.txType === 'income' ? '+' : '-'}{' '}
                                  {formatBRL(row.amount)}
                                </span>
                              </div>
                            </div>
                          );
                        })}
                      </div>

                      <div className="flex items-center justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setStatementDrafts([]);
                            setRawStatementText('');
                          }}
                          className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-slate-300 cursor-pointer"
                        >
                          Limpar prévia
                        </button>

                        <button
                          type="button"
                          disabled={importingStatement || selectedDraftsCount === 0}
                          onClick={handleConfirmStatementImport}
                          className="px-4 py-1.5 rounded-lg bg-teal-400 hover:bg-teal-300 disabled:opacity-40 text-xs font-semibold text-slate-950 cursor-pointer"
                        >
                          {importingStatement
                            ? 'Importando...'
                            : `Importar ${selectedDraftsCount} lançamento(s)`}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}

              <div className="overflow-x-auto">
                {statementTransactions.length === 0 ? (
                  <p className="p-5 text-sm text-slate-400">
                    Nenhum lançamento encontrado para esta conta no filtro selecionado.
                  </p>
                ) : (
                  <table className="w-full text-left text-sm">
                    <thead className="border-b border-slate-800 text-xs text-slate-400">
                      <tr>
                        <th className="py-3 px-4">Data Caixa</th>
                        <th className="py-3 px-4">Competência</th>
                        <th className="py-3 px-4">Descrição / Pessoa</th>
                        <th className="py-3 px-4">Categoria</th>
                        <th className="py-3 px-4">Status</th>
                        <th className="py-3 px-4 text-right">Valor</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/70">
                      {statementTransactions.map((tx) => {
                        const isTransfer = tx.type === 'transfer';
                        const isIncomingTransfer =
                          isTransfer && tx.to_account_id === selectedStatementAccount.id;
                        const isPositive =
                          tx.type === 'income' ||
                          tx.type === 'reimbursement' ||
                          isIncomingTransfer;
                        const originAcc = accountMap.get(tx.account_id);
                        const destAcc = tx.to_account_id
                          ? accountMap.get(tx.to_account_id)
                          : null;
                        const availableCats = categories.filter(
                          (c) => c.is_active && c.type === tx.type
                        );
                        const currentCat = tx.category_id ? categoryMap.get(tx.category_id) : null;

                        return (
                          <tr key={tx.id} className="hover:bg-slate-800/30">
                            <td className="py-3 px-4 text-slate-300 whitespace-nowrap">
                              {tx.transaction_date}
                            </td>
                            <td className="py-3 px-4 text-slate-400 whitespace-nowrap">
                              {tx.competence_date}
                            </td>
                            <td className="py-3 px-4 text-slate-200">
                              {isTransfer
                                ? `${tx.description || 'Transferência'} (${originAcc?.name ?? ''} → ${destAcc?.name ?? ''})`
                                : [tx.counterparty, tx.description].filter(Boolean).join(' • ') || '—'}
                            </td>
                            <td className="py-3 px-4">
                              {isTransfer ? (
                                <span className="text-xs text-sky-400">Transferência</span>
                              ) : (
                                <select
                                  value={tx.category_id ?? ''}
                                  disabled={updatingTxCategoryId === tx.id}
                                  onChange={(e) =>
                                    handleUpdateTransactionCategory(tx, e.target.value)
                                  }
                                  className={`rounded-lg bg-slate-800 border px-2 py-1 text-xs ${
                                    currentCat
                                      ? 'border-slate-700 text-white'
                                      : 'border-amber-500/50 text-amber-200'
                                  }`}
                                >
                                  <option value="">Sem categoria (pendente)</option>
                                  {availableCats.map((cat) => (
                                    <option key={cat.id} value={cat.id}>
                                      {cat.name}
                                    </option>
                                  ))}
                                </select>
                              )}
                            </td>
                            <td className="py-3 px-4 whitespace-nowrap">
                              <span
                                className={`text-xs px-2 py-0.5 rounded ${
                                  tx.status === 'paid'
                                    ? 'bg-teal-950 text-teal-300'
                                    : 'bg-amber-950 text-amber-300'
                                }`}
                              >
                                {tx.status === 'paid' ? 'Pago' : 'Pendente'}
                              </span>
                            </td>
                            <td
                              className={`py-3 px-4 text-right font-semibold whitespace-nowrap ${
                                isTransfer
                                  ? 'text-sky-400'
                                  : isPositive
                                  ? 'text-teal-300'
                                  : 'text-rose-400'
                              }`}
                            >
                              {isPositive ? '+' : '-'} {formatBRL(Number(tx.amount))}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                )}
              </div>
            </section>
          )}
        </div>
      )}
    </div>
  );
}