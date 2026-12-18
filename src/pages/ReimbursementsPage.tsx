import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  HandCoins,
  Plus,
  Search,
  X,
  CheckCircle2,
  Users,
  ChevronDown,
  ChevronUp,
  Trash2,
} from 'lucide-react';
import { supabase } from '../lib/supabase';
import { useAuth } from '../contexts/AuthContext';
import type { Account, Category, Transaction } from '../types/database';
import { formatBRL, getReimbursementSummary } from '../lib/financeEngine';

type StatusFilter = 'open' | 'settled' | 'all';

function normalizeStr(val: string): string {
  return val
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}

export function extractDebtorsFromDescription(description: string | null | undefined): string[] {
  if (!description) return [];
  const match = description.match(/\[Rateio:\s*([^\]]+)\]/i);
  if (!match) return [];
  return match[1]
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

export function stripDebtorsTag(description: string | null | undefined): string {
  if (!description) return '';
  return description.replace(/\s*\[Rateio:\s*[^\]]+\]/gi, '').trim();
}

export function ReimbursementsPage() {
  const { user } = useAuth();
  const today = new Date().toISOString().slice(0, 10);

  const [accounts, setAccounts] = useState<Account[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  // Filtros
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('open');
  const [searchQuery, setSearchQuery] = useState('');

  // Expansão de histórico de recebimentos por despesa
  const [expandedId, setExpandedId] = useState<string | null>(null);

  // Formulário rápido de recebimento vinculado
  const [receivingParentId, setReceivingParentId] = useState<string | null>(null);
  const [recAccountId, setRecAccountId] = useState('');
  const [recAmount, setRecAmount] = useState('');
  const [recDate, setRecDate] = useState(today);
  const [recPayer, setRecPayer] = useState('');
  const [recDescription, setRecDescription] = useState('');
  const [savingRec, setSavingRec] = useState(false);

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
          'Erro ao carregar rateios.'
      );
    } else {
      const accs = accRes.data ?? [];
      setAccounts(accs);
      setCategories(catRes.data ?? []);
      setTransactions(txRes.data ?? []);

      const firstCash = accs.find((a) => a.is_active && a.type !== 'credit_card') ?? accs[0];
      if (firstCash && !recAccountId) {
        setRecAccountId(firstCash.id);
      }
    }
    setLoading(false);
  };

  useEffect(() => {
    loadData();
  }, [user]);

  const accountMap = useMemo(() => new Map(accounts.map((a) => [a.id, a])), [accounts]);
  const categoryMap = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);

  const allReimbursementItems = useMemo(() => {
    return transactions
      .filter((t) => t.type === 'expense' && Number(t.expected_reimbursement) > 0)
      .map((parent) => {
        const summary = getReimbursementSummary(parent, transactions);
        const children = transactions.filter(
          (t) => t.type === 'reimbursement' && t.parent_transaction_id === parent.id
        );
        const debtors = extractDebtorsFromDescription(parent.description);
        const cleanDesc = stripDebtorsTag(parent.description);
        const isSettled = summary.pending <= 0.005;

        return {
          parent,
          summary,
          children,
          debtors,
          cleanDesc,
          isSettled,
        };
      });
  }, [transactions]);

  const totals = useMemo(() => {
    return allReimbursementItems.reduce(
      (acc, item) => ({
        expected: acc.expected + item.summary.expected,
        received: acc.received + item.summary.received,
        pending: acc.pending + Math.max(0, item.summary.pending),
        openCount: acc.openCount + (item.isSettled ? 0 : 1),
      }),
      { expected: 0, received: 0, pending: 0, openCount: 0 }
    );
  }, [allReimbursementItems]);

  const filteredItems = useMemo(() => {
    const q = normalizeStr(searchQuery);
    return allReimbursementItems.filter((item) => {
      if (statusFilter === 'open' && item.isSettled) return false;
      if (statusFilter === 'settled' && !item.isSettled) return false;

      if (!q) return true;

      const matchesParent =
        normalizeStr(item.parent.counterparty ?? '').includes(q) ||
        normalizeStr(item.cleanDesc).includes(q) ||
        item.debtors.some((d) => normalizeStr(d).includes(q));

      const matchesChildren = item.children.some(
        (c) =>
          normalizeStr(c.counterparty ?? '').includes(q) ||
          normalizeStr(c.description ?? '').includes(q)
      );

      const amountMatch =
        String(item.summary.expected).includes(q.replace(',', '.')) ||
        String(item.summary.pending).includes(q.replace(',', '.'));

      return matchesParent || matchesChildren || amountMatch;
    });
  }, [allReimbursementItems, statusFilter, searchQuery]);

  const openReceiveForm = (
    parent: Transaction,
    suggestedAmount: number,
    suggestedPayer = ''
  ) => {
    setError(null);
    setFeedback(null);
    setReceivingParentId(parent.id);
    setRecAmount(suggestedAmount > 0 ? suggestedAmount.toFixed(2) : '');
    setRecDate(today);
    setRecPayer(suggestedPayer);
    setRecDescription(
      `Reembolso: ${parent.counterparty || stripDebtorsTag(parent.description) || 'Despesa'}`
    );
  };

  const handleSaveReceipt = async (e: FormEvent, parent: Transaction) => {
    e.preventDefault();
    if (!user || !recAccountId) return;

    const val = Number(recAmount);
    if (Number.isNaN(val) || val <= 0) {
      setError('Informe um valor recebido maior que zero.');
      return;
    }

    setSavingRec(true);
    setError(null);
    setFeedback(null);

    const { error: insErr } = await supabase.from('transactions').insert({
      user_id: user.id,
      type: 'reimbursement',
      account_id: recAccountId,
      to_account_id: null,
      category_id: parent.category_id,
      parent_transaction_id: parent.id,
      amount: val,
      expected_reimbursement: 0,
      transaction_date: recDate,
      competence_date: parent.competence_date,
      counterparty: recPayer.trim() || null,
      description:
        recDescription.trim() ||
        `Reembolso: ${parent.counterparty || stripDebtorsTag(parent.description) || 'Despesa'}`,
      status: 'paid',
    });

    setSavingRec(false);

    if (insErr) {
      setError(insErr.message);
      return;
    }

    setReceivingParentId(null);
    setRecAmount('');
    setRecPayer('');
    setRecDescription('');
    setFeedback(`Recebimento de ${formatBRL(val)} registrado com sucesso.`);
    await loadData();
  };

  const handleDeleteReceipt = async (childId: string) => {
    setError(null);
    setFeedback(null);
    const { error: delErr } = await supabase.from('transactions').delete().eq('id', childId);
    if (delErr) {
      setError(delErr.message);
      return;
    }
    setFeedback('Recebimento removido.');
    await loadData();
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-2xl font-bold text-white">Rateios e Reembolsos</h2>
        <p className="text-sm text-slate-400">
          Acompanhe despesas compartilhadas, pessoas envolvidas e valores pendentes a receber.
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

      {/* CARDS DE RESUMO */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-slate-900 border border-amber-500/30 rounded-2xl p-4">
          <p className="text-xs text-slate-400">Total a Receber (Em Aberto)</p>
          <p className="text-2xl font-bold text-amber-300 mt-1">{formatBRL(totals.pending)}</p>
          <p className="text-[11px] text-slate-500 mt-1">
            {totals.openCount} despesa(s) com rateio pendente
          </p>
        </div>

        <div className="bg-slate-900 border border-teal-400/25 rounded-2xl p-4">
          <p className="text-xs text-slate-400">Total Já Recebido</p>
          <p className="text-2xl font-bold text-teal-300 mt-1">{formatBRL(totals.received)}</p>
          <p className="text-[11px] text-slate-500 mt-1">
            Entradas vinculadas registradas no caixa
          </p>
        </div>

        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4">
          <p className="text-xs text-slate-400">Total Previsto em Rateios</p>
          <p className="text-2xl font-bold text-white mt-1">{formatBRL(totals.expected)}</p>
          <p className="text-[11px] text-slate-500 mt-1">
            Soma de reembolsos esperados
          </p>
        </div>
      </div>

      {/* FILTROS */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-xl bg-slate-900 p-1 border border-slate-800">
          {(
            [
              ['open', `Em aberto (${totals.openCount})`],
              ['settled', `Quitados (${allReimbursementItems.length - totals.openCount})`],
              ['all', `Todos (${allReimbursementItems.length})`],
            ] as [StatusFilter, string][]
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setStatusFilter(key)}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium transition cursor-pointer ${
                statusFilter === key
                  ? 'bg-teal-400 text-slate-950 font-semibold'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="relative flex-1 min-w-[240px] max-w-md">
          <Search
            size={15}
            className="text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
          />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Buscar por despesa, pagador/devedor ou valor..."
            className="w-full rounded-lg bg-slate-900 border border-slate-700 pl-9 pr-8 py-2 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-teal-400"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className="text-slate-400 hover:text-white absolute right-2.5 top-1/2 -translate-y-1/2 cursor-pointer"
            >
              <X size={14} />
            </button>
          )}
        </div>
      </div>

      {/* LISTA DE RATEIOS */}
      {loading ? (
        <p className="text-sm text-slate-400">Carregando rateios...</p>
      ) : filteredItems.length === 0 ? (
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-8 text-center space-y-2">
          <HandCoins size={28} className="text-slate-600 mx-auto" />
          <p className="text-sm text-slate-300">
            Nenhum rateio encontrado para o filtro selecionado.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {filteredItems.map(({ parent, summary, children, debtors, cleanDesc, isSettled }) => {
            const cat = parent.category_id ? categoryMap.get(parent.category_id) : null;
            const acc = accountMap.get(parent.account_id);
            const pct =
              summary.expected > 0
                ? Math.min(100, Math.round((summary.received / summary.expected) * 100))
                : 0;
            const isExpanded = expandedId === parent.id;
            const isReceiving = receivingParentId === parent.id;

            const perPersonEstimate =
              debtors.length > 0 && summary.pending > 0
                ? summary.pending / debtors.length
                : summary.pending;

            return (
              <div
                key={parent.id}
                className={`bg-slate-900 border rounded-2xl p-5 space-y-4 ${
                  isSettled ? 'border-teal-500/25' : 'border-amber-500/30'
                }`}
              >
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="space-y-1 min-w-[220px]">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-base font-semibold text-white">
                        {parent.counterparty || cleanDesc || 'Despesa compartilhada'}
                      </h3>
                      <span
                        className={`text-[10px] px-2 py-0.5 rounded font-medium ${
                          isSettled
                            ? 'bg-teal-950 text-teal-300 border border-teal-800'
                            : 'bg-amber-950 text-amber-300 border border-amber-800'
                        }`}
                      >
                        {isSettled ? 'Quitado' : 'Em aberto'}
                      </span>
                    </div>

                    <p className="text-xs text-slate-400">
                      Competência: {parent.competence_date} • {cat?.name ?? 'Sem categoria'} •{' '}
                      {acc?.name ?? 'Conta'} • Valor cheio:{' '}
                      <strong className="text-slate-200">{formatBRL(Number(parent.amount))}</strong>
                    </p>

                    {cleanDesc && parent.counterparty && (
                      <p className="text-xs text-slate-400">{cleanDesc}</p>
                    )}

                    {debtors.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5 pt-1">
                        <Users size={13} className="text-slate-400" />
                        {debtors.map((person) => {
                          const paidByPerson = children
                            .filter(
                              (c) =>
                                normalizeStr(c.counterparty ?? '') === normalizeStr(person)
                            )
                            .reduce((s, c) => s + Number(c.amount), 0);

                          return (
                            <button
                              key={person}
                              type="button"
                              disabled={isSettled}
                              onClick={() =>
                                openReceiveForm(parent, perPersonEstimate, person)
                              }
                              title={
                                isSettled
                                  ? `${person}`
                                  : `Registrar pagamento de ${person}`
                              }
                              className={`text-[11px] px-2 py-0.5 rounded-md border transition ${
                                paidByPerson > 0
                                  ? 'bg-teal-950/70 border-teal-700/60 text-teal-300'
                                  : 'bg-slate-800 border-slate-700 text-slate-200 hover:border-amber-400/60 hover:text-amber-200 cursor-pointer'
                              }`}
                            >
                              {person}
                              {paidByPerson > 0 ? ` (${formatBRL(paidByPerson)})` : ''}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-4 text-right">
                    <div>
                      <p className="text-[11px] text-slate-400">Previsto</p>
                      <p className="text-sm font-semibold text-white">
                        {formatBRL(summary.expected)}
                      </p>
                    </div>
                    <div>
                      <p className="text-[11px] text-slate-400">Recebido</p>
                      <p className="text-sm font-semibold text-teal-300">
                        {formatBRL(summary.received)}
                      </p>
                    </div>
                    <div>
                      <p className="text-[11px] text-slate-400">Falta receber</p>
                      <p
                        className={`text-sm font-bold ${
                          isSettled ? 'text-teal-300' : 'text-amber-300'
                        }`}
                      >
                        {formatBRL(Math.max(0, summary.pending))}
                      </p>
                    </div>
                  </div>
                </div>

                {/* BARRA DE PROGRESSO */}
                <div className="space-y-1">
                  <div className="h-2 w-full rounded-full bg-slate-800 overflow-hidden">
                    <div
                      className={`h-full transition-all ${
                        isSettled ? 'bg-teal-400' : 'bg-amber-400'
                      }`}
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                  <div className="flex items-center justify-between text-[11px] text-slate-500">
                    <span>{pct}% recebido</span>
                    <span>{children.length} recebimento(s) registrado(s)</span>
                  </div>
                </div>

                {/* AÇÕES */}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setExpandedId(isExpanded ? null : parent.id)}
                    className="inline-flex items-center gap-1 text-xs text-slate-300 hover:text-white cursor-pointer"
                  >
                    {isExpanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                    <span>
                      {isExpanded ? 'Ocultar recebimentos' : `Ver recebimentos (${children.length})`}
                    </span>
                  </button>

                  {!isSettled && (
                    <button
                      type="button"
                      onClick={() =>
                        isReceiving
                          ? setReceivingParentId(null)
                          : openReceiveForm(parent, summary.pending)
                      }
                      className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/35 px-3 py-1.5 text-xs font-semibold text-amber-200 transition cursor-pointer"
                    >
                      <Plus size={13} />
                      <span>{isReceiving ? 'Cancelar' : 'Registrar recebimento'}</span>
                    </button>
                  )}
                </div>

                {/* FORMULÁRIO RÁPIDO INLINE DE RECEBIMENTO */}
                {isReceiving && (
                  <form
                    onSubmit={(e) => handleSaveReceipt(e, parent)}
                    className="rounded-xl bg-slate-950/70 border border-amber-500/30 p-4 space-y-3"
                  >
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                      <div>
                        <label className="block text-[11px] text-slate-400 mb-1">
                          Conta onde recebeu
                        </label>
                        <select
                          value={recAccountId}
                          onChange={(e) => setRecAccountId(e.target.value)}
                          required
                          className="w-full rounded-lg bg-slate-800 border border-slate-700 px-2.5 py-1.5 text-xs text-white"
                        >
                          {accounts
                            .filter((a) => a.is_active)
                            .map((a) => (
                              <option key={a.id} value={a.id}>
                                {a.name}
                              </option>
                            ))}
                        </select>
                      </div>

                      <div>
                        <label className="block text-[11px] text-slate-400 mb-1">
                          Quem pagou (opcional)
                        </label>
                        <input
                          type="text"
                          value={recPayer}
                          onChange={(e) => setRecPayer(e.target.value)}
                          placeholder="Ex.: Maria"
                          className="w-full rounded-lg bg-slate-800 border border-slate-700 px-2.5 py-1.5 text-xs text-white"
                        />
                      </div>

                      <div>
                        <label className="block text-[11px] text-slate-400 mb-1">
                          Valor recebido (R$)
                        </label>
                        <input
                          type="number"
                          step="0.01"
                          min="0.01"
                          required
                          value={recAmount}
                          onChange={(e) => setRecAmount(e.target.value)}
                          className="w-full rounded-lg bg-slate-800 border border-slate-700 px-2.5 py-1.5 text-xs text-white"
                        />
                      </div>

                      <div>
                        <label className="block text-[11px] text-slate-400 mb-1">
                          Data do recebimento (caixa)
                        </label>
                        <input
                          type="date"
                          required
                          value={recDate}
                          onChange={(e) => setRecDate(e.target.value)}
                          className="w-full rounded-lg bg-slate-800 border border-slate-700 px-2.5 py-1.5 text-xs text-white"
                        />
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-end gap-2">
                      <button
                        type="submit"
                        disabled={savingRec}
                        className="rounded-lg bg-teal-400 hover:bg-teal-300 disabled:opacity-50 px-4 py-1.5 text-xs font-semibold text-slate-950 cursor-pointer"
                      >
                        {savingRec ? 'Salvando...' : 'Confirmar recebimento'}
                      </button>
                    </div>
                  </form>
                )}

                {/* HISTÓRICO DE RECEBIMENTOS DESTE RATEIO */}
                {isExpanded && (
                  <div className="rounded-xl bg-slate-950/60 border border-slate-800 divide-y divide-slate-800 text-xs">
                    {children.length === 0 ? (
                      <p className="p-3 text-slate-400">
                        Nenhum reembolso recebido ainda para esta despesa.
                      </p>
                    ) : (
                      children.map((child) => {
                        const recAcc = accountMap.get(child.account_id);
                        return (
                          <div
                            key={child.id}
                            className="p-3 flex items-center justify-between gap-2"
                          >
                            <div className="text-slate-300">
                              <span className="text-slate-400">{child.transaction_date}</span> •{' '}
                              <strong className="text-white">
                                {child.counterparty || 'Pagador não informado'}
                              </strong>{' '}
                              • {recAcc?.name ?? 'Conta'}
                            </div>
                            <div className="flex items-center gap-3">
                              <span className="font-semibold text-teal-300">
                                + {formatBRL(Number(child.amount))}
                              </span>
                              <button
                                type="button"
                                onClick={() => handleDeleteReceipt(child.id)}
                                title="Excluir recebimento"
                                className="text-slate-500 hover:text-rose-400 cursor-pointer"
                              >
                                <Trash2 size={13} />
                              </button>
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}