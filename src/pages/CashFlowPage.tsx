import { useEffect, useMemo, useState } from 'react';
import { Landmark, CreditCard, Wallet } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { useAuth } from '../contexts/AuthContext';
import type { Account, Transaction } from '../types/database';
import { calculateAccountBalance, formatBRL } from '../lib/financeEngine';

const MONTHS = [
  'Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun',
  'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez',
];

export function CashFlowPage() {
  const { user } = useAuth();
  const [year, setYear] = useState<number>(new Date().getFullYear());
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!user) return;
    let active = true;

    const load = async () => {
      setLoading(true);
      setError(null);

      const [accRes, txRes] = await Promise.all([
        supabase.from('accounts').select('*').order('name', { ascending: true }),
        supabase.from('transactions').select('*').order('transaction_date', { ascending: true }),
      ]);

      if (!active) return;

      if (accRes.error || txRes.error) {
        setError(accRes.error?.message || txRes.error?.message || 'Erro ao carregar fluxo de caixa.');
      } else {
        setAccounts(accRes.data ?? []);
        setTransactions(txRes.data ?? []);
      }
      setLoading(false);
    };

    load();
    return () => {
      active = false;
    };
  }, [user]);

  const accountBalances = useMemo(() => {
    return accounts
      .filter((a) => a.is_active)
      .map((acc) => ({
        account: acc,
        balance: calculateAccountBalance(acc, transactions),
      }));
  }, [accounts, transactions]);

  const consolidatedBalance = useMemo(() => {
    return accountBalances.reduce((sum, item) => sum + item.balance, 0);
  }, [accountBalances]);

  const monthlyFlow = useMemo(() => {
    return MONTHS.map((label, idx) => {
      const monthNumber = idx + 1;
      let inflows = 0;
      let outflows = 0;

      for (const tx of transactions) {
        if (tx.status !== 'paid') continue;
        const [yStr, mStr] = tx.transaction_date.split('-');
        const txYear = Number(yStr);
        const txMonth = Number(mStr);

        if (txYear !== year || txMonth !== monthNumber) continue;

        const amount = Number(tx.amount);
        if (tx.type === 'income' || tx.type === 'reimbursement') {
          inflows += amount;
        } else if (tx.type === 'expense') {
          outflows += amount;
        }
        // Transferências entre contas movem entre contas sem inflar entradas/saídas gerais
      }

      return {
        month: monthNumber,
        label,
        inflows,
        outflows,
        net: inflows - outflows,
      };
    });
  }, [transactions, year]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold text-white">Fluxo de Caixa e Contas</h2>
          <p className="text-sm text-slate-400">
            Saldo consolidado pela soma das contas, saldos individuais e entradas/saídas por data de caixa.
          </p>
        </div>

        <input
          type="number"
          value={year}
          onChange={(e) => setYear(Number(e.target.value))}
          className="w-24 rounded-lg bg-slate-800 border border-slate-700 px-3 py-2 text-sm text-white"
        />
      </div>

      {error && (
        <div className="bg-rose-950/60 border border-rose-800 text-rose-300 text-sm p-3 rounded-xl">
          {error}
        </div>
      )}

      {/* SALDO CONSOLIDADO */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5">
        <p className="text-xs text-slate-400">Saldo Consolidado Atual (Soma das Contas Ativas)</p>
        <p
          className={`text-2xl font-bold mt-1 ${
            consolidatedBalance >= 0 ? 'text-teal-300' : 'text-rose-400'
          }`}
        >
          {formatBRL(consolidatedBalance)}
        </p>
      </div>

      {/* SALDOS POR CONTA */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {accountBalances.map(({ account, balance }) => (
          <div
            key={account.id}
            className="bg-slate-900 border border-slate-800 rounded-2xl p-4 flex items-center justify-between"
          >
            <div className="flex items-center gap-3">
              {account.type === 'credit_card' ? (
                <CreditCard size={18} className="text-amber-400" />
              ) : account.type === 'cash' ? (
                <Wallet size={18} className="text-sky-400" />
              ) : (
                <Landmark size={18} className="text-teal-300" />
              )}
              <div>
                <p className="text-sm font-medium text-white">{account.name}</p>
                <p className="text-xs text-slate-400">Inicial em {account.initial_balance_date}</p>
              </div>
            </div>
            <span
              className={`text-sm font-semibold ${
                balance >= 0 ? 'text-slate-100' : 'text-rose-400'
              }`}
            >
              {formatBRL(balance)}
            </span>
          </div>
        ))}
      </div>

      {/* FLUXO MENSAL */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl overflow-x-auto">
        {loading ? (
          <p className="p-5 text-sm text-slate-400">Carregando fluxo de caixa...</p>
        ) : (
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-800 text-xs text-slate-400">
              <tr>
                <th className="py-3 px-4">Mês ({year})</th>
                <th className="py-3 px-4 text-right">Entradas</th>
                <th className="py-3 px-4 text-right">Saídas</th>
                <th className="py-3 px-4 text-right">Resultado Líquido</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {monthlyFlow.map((row) => (
                <tr key={row.month}>
                  <td className="py-3 px-4 font-medium text-white">{row.label}</td>
                  <td className="py-3 px-4 text-right text-teal-300">
                    {formatBRL(row.inflows)}
                  </td>
                  <td className="py-3 px-4 text-right text-rose-400">
                    {formatBRL(row.outflows)}
                  </td>
                  <td
                    className={`py-3 px-4 text-right font-semibold ${
                      row.net >= 0 ? 'text-teal-300' : 'text-rose-400'
                    }`}
                  >
                    {formatBRL(row.net)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}