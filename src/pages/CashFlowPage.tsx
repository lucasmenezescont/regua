import { useEffect, useMemo, useState } from 'react';
import {
  Landmark,
  CreditCard,
  Wallet,
  BarChart3,
  TrendingUp,
} from 'lucide-react';
import {
  ResponsiveContainer,
  ComposedChart,
  Bar,
  Line,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
  Legend,
} from 'recharts';
import { supabase } from '../lib/supabase';
import { useAuth } from '../contexts/AuthContext';
import type { Account, Budget, Transaction } from '../types/database';
import { calculateAccountBalance, formatBRL } from '../lib/financeEngine';

const MONTHS = [
  'Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun',
  'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez',
];

type ChartMode = 'balance' | 'flows';

function getEffectiveBudget(b: Budget): number {
  return b.rectified_amount !== null && b.rectified_amount !== undefined
    ? Number(b.rectified_amount)
    : Number(b.initial_amount);
}

function formatMoneyCell(value: number, activeClass: string, zeroClass = 'text-slate-600') {
  if (Math.abs(value) < 0.005) {
    return <span className={zeroClass}>{formatBRL(0)}</span>;
  }
  return <span className={activeClass}>{formatBRL(value)}</span>;
}

export function CashFlowPage() {
  const { user } = useAuth();
  const [year, setYear] = useState<number>(new Date().getFullYear());
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [budgets, setBudgets] = useState<Budget[]>([]);
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [chartMode, setChartMode] = useState<ChartMode>('balance');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!user) return;
    let active = true;

    const load = async () => {
      setLoading(true);
      setError(null);

      const [accRes, budRes, txRes] = await Promise.all([
        supabase.from('accounts').select('*').order('name', { ascending: true }),
        supabase.from('budgets').select('*').eq('year', year),
        supabase.from('transactions').select('*').order('transaction_date', { ascending: true }),
      ]);

      if (!active) return;

      if (accRes.error || budRes.error || txRes.error) {
        setError(
          accRes.error?.message ||
            budRes.error?.message ||
            txRes.error?.message ||
            'Erro ao carregar fluxo de caixa.'
        );
      } else {
        setAccounts(accRes.data ?? []);
        setBudgets(budRes.data ?? []);
        setTransactions(txRes.data ?? []);
      }
      setLoading(false);
    };

    load();
    return () => {
      active = false;
    };
  }, [user, year]);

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
    let runningBudgetNet = 0;
    let runningActualNet = 0;

    return MONTHS.map((label, idx) => {
      const monthNumber = idx + 1;

      let budgetedInflows = 0;
      let budgetedOutflows = 0;

      for (const b of budgets) {
        if (b.year !== year || b.month !== monthNumber) continue;
        const val = getEffectiveBudget(b);
        if (b.type === 'income') {
          budgetedInflows += val;
        } else if (b.type === 'expense') {
          budgetedOutflows += val;
        }
      }

      let actualInflows = 0;
      let actualOutflows = 0;

      for (const tx of transactions) {
        if (tx.status !== 'paid') continue;
        const [yStr, mStr] = tx.transaction_date.split('-');
        const txYear = Number(yStr);
        const txMonth = Number(mStr);

        if (txYear !== year || txMonth !== monthNumber) continue;

        const amount = Number(tx.amount);
        if (tx.type === 'income' || tx.type === 'reimbursement') {
          actualInflows += amount;
        } else if (tx.type === 'expense') {
          actualOutflows += amount;
        }
      }

      const budgetedNet = budgetedInflows - budgetedOutflows;
      const actualNet = actualInflows - actualOutflows;
      runningBudgetNet += budgetedNet;
      runningActualNet += actualNet;

      return {
        month: monthNumber,
        label,
        budgetedInflows,
        budgetedOutflows,
        budgetedNet,
        runningBudgetNet,
        actualInflows,
        actualOutflows,
        actualNet,
        runningActualNet,
        varianceNet: actualNet - budgetedNet,
      };
    });
  }, [budgets, transactions, year]);

  const annualSummary = useMemo(() => {
    return monthlyFlow.reduce(
      (acc, row) => ({
        budgetedInflows: acc.budgetedInflows + row.budgetedInflows,
        budgetedOutflows: acc.budgetedOutflows + row.budgetedOutflows,
        budgetedNet: acc.budgetedNet + row.budgetedNet,
        actualInflows: acc.actualInflows + row.actualInflows,
        actualOutflows: acc.actualOutflows + row.actualOutflows,
        actualNet: acc.actualNet + row.actualNet,
      }),
      {
        budgetedInflows: 0,
        budgetedOutflows: 0,
        budgetedNet: 0,
        actualInflows: 0,
        actualOutflows: 0,
        actualNet: 0,
      }
    );
  }, [monthlyFlow]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold text-white">Fluxo de Caixa e Contas</h2>
          <p className="text-sm text-slate-400">
            Compare o fluxo orçado (vigente por mês) com o realizado (entradas/saídas pagas por data de caixa) e acompanhe os saldos.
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

      {/* SALDO CONSOLIDADO + RESUMO ANUAL ORÇADO VS REALIZADO */}
      <section className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-1.5">
          <p className="text-xs text-slate-400">Saldo Consolidado Atual (Contas Ativas)</p>
          <p
            className={`text-2xl font-bold ${
              consolidatedBalance >= 0 ? 'text-teal-300' : 'text-rose-400'
            }`}
          >
            {formatBRL(consolidatedBalance)}
          </p>
          <p className="text-xs text-slate-500">
            Baseado no saldo inicial, data base e lançamentos pagos
          </p>
        </div>

        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-1.5">
          <p className="text-xs text-slate-400">Resultado Líquido Orçado ({year})</p>
          <p
            className={`text-2xl font-bold ${
              annualSummary.budgetedNet >= 0 ? 'text-sky-300' : 'text-amber-300'
            }`}
          >
            {formatBRL(annualSummary.budgetedNet)}
          </p>
          <p className="text-xs text-slate-400">
            Entradas: <span className="text-slate-200">{formatBRL(annualSummary.budgetedInflows)}</span> • Saídas:{' '}
            <span className="text-slate-200">{formatBRL(annualSummary.budgetedOutflows)}</span>
          </p>
        </div>

        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-1.5">
          <p className="text-xs text-slate-400">Resultado Líquido Realizado ({year})</p>
          <p
            className={`text-2xl font-bold ${
              annualSummary.actualNet >= 0 ? 'text-teal-300' : 'text-rose-400'
            }`}
          >
            {formatBRL(annualSummary.actualNet)}
          </p>
          <p className="text-xs text-slate-400">
            Entradas: <span className="text-teal-300">{formatBRL(annualSummary.actualInflows)}</span> • Saídas:{' '}
            <span className="text-rose-400">{formatBRL(annualSummary.actualOutflows)}</span>
          </p>
        </div>
      </section>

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

      {/* GRÁFICO COMPARATIVO: FLUXO ORÇADO VS REALIZADO */}
      <section className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold text-white">
              Comparativo Orçado vs. Realizado ({year})
            </h3>
            <p className="text-xs text-slate-400">
              Orçamento por mês planejado (vigente) comparado ao caixa realizado (data de pagamento).
            </p>
          </div>

          <div className="inline-flex rounded-lg bg-slate-950 p-1 border border-slate-800">
            <button
              type="button"
              onClick={() => setChartMode('balance')}
              className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-md text-xs font-medium transition cursor-pointer ${
                chartMode === 'balance'
                  ? 'bg-teal-400 text-slate-950 font-semibold'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <TrendingUp size={13} />
              <span>Saldo Líquido &amp; Acumulado</span>
            </button>
            <button
              type="button"
              onClick={() => setChartMode('flows')}
              className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-md text-xs font-medium transition cursor-pointer ${
                chartMode === 'flows'
                  ? 'bg-teal-400 text-slate-950 font-semibold'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <BarChart3 size={13} />
              <span>Entradas e Saídas</span>
            </button>
          </div>
        </div>

        <div className="h-72 w-full">
          {loading ? (
            <div className="h-full flex items-center justify-center text-sm text-slate-400">
              Carregando gráfico...
            </div>
          ) : (
            <ResponsiveContainer width="100%" height="100%">
              {chartMode === 'balance' ? (
                <ComposedChart data={monthlyFlow} margin={{ top: 8, right: 16, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                  <XAxis dataKey="label" stroke="#94a3b8" fontSize={12} />
                  <YAxis
                    stroke="#94a3b8"
                    fontSize={12}
                    tickFormatter={(v) => `R$${Math.round(Number(v) / 1000)}k`}
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#0f172a',
                      borderColor: '#334155',
                      borderRadius: '12px',
                      fontSize: '12px',
                      color: '#f8fafc',
                    }}
                    formatter={(value) => formatBRL(Number(value ?? 0))}
                  />
                  <Legend wrapperStyle={{ fontSize: '12px' }} />
                  <Bar
                    dataKey="budgetedNet"
                    name="Saldo Líquido Orçado"
                    fill="#38bdf8"
                    radius={[4, 4, 0, 0]}
                  />
                  <Bar
                    dataKey="actualNet"
                    name="Saldo Líquido Realizado"
                    fill="#2dd4bf"
                    radius={[4, 4, 0, 0]}
                  />
                  <Line
                    type="monotone"
                    dataKey="runningBudgetNet"
                    name="Acumulado Orçado"
                    stroke="#94a3b8"
                    strokeDasharray="4 4"
                    strokeWidth={2}
                    dot={false}
                  />
                  <Line
                    type="monotone"
                    dataKey="runningActualNet"
                    name="Acumulado Realizado"
                    stroke="#f59e0b"
                    strokeWidth={2}
                    dot={{ r: 3 }}
                  />
                </ComposedChart>
              ) : (
                <ComposedChart data={monthlyFlow} margin={{ top: 8, right: 16, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                  <XAxis dataKey="label" stroke="#94a3b8" fontSize={12} />
                  <YAxis
                    stroke="#94a3b8"
                    fontSize={12}
                    tickFormatter={(v) => `R$${Math.round(Number(v) / 1000)}k`}
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#0f172a',
                      borderColor: '#334155',
                      borderRadius: '12px',
                      fontSize: '12px',
                      color: '#f8fafc',
                    }}
                    formatter={(value) => formatBRL(Number(value ?? 0))}
                  />
                  <Legend wrapperStyle={{ fontSize: '12px' }} />
                  <Bar
                    dataKey="budgetedInflows"
                    name="Entradas Orçadas"
                    fill="#0d9488"
                    radius={[4, 4, 0, 0]}
                  />
                  <Bar
                    dataKey="actualInflows"
                    name="Entradas Realizadas"
                    fill="#2dd4bf"
                    radius={[4, 4, 0, 0]}
                  />
                  <Bar
                    dataKey="budgetedOutflows"
                    name="Saídas Orçadas"
                    fill="#be123c"
                    radius={[4, 4, 0, 0]}
                  />
                  <Bar
                    dataKey="actualOutflows"
                    name="Saídas Realizadas"
                    fill="#fb7185"
                    radius={[4, 4, 0, 0]}
                  />
                </ComposedChart>
              )}
            </ResponsiveContainer>
          )}
        </div>
      </section>

      {/* TABELA MENSAL COMPARATIVA COM LETRAS E FÓRMULAS */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl overflow-x-auto">
        {loading ? (
          <p className="p-5 text-sm text-slate-400">Carregando fluxo de caixa...</p>
        ) : (
          <table className="w-full text-left text-sm border-collapse">
            <thead className="border-b border-slate-800 text-xs text-slate-300">
              <tr>
                <th className="py-3 px-3.5 bg-slate-900">Mês ({year})</th>

                <th className="py-3 px-3.5 text-right bg-teal-950/25 border-l border-slate-800/80">
                  <div className="flex items-center justify-end gap-1.5">
                    <span className="inline-flex h-4 w-4 items-center justify-center rounded bg-teal-500/20 text-[10px] font-bold text-teal-300">
                      A
                    </span>
                    <span>Entradas Orç.</span>
                  </div>
                </th>

                <th className="py-3 px-3.5 text-right bg-teal-950/25">
                  <div className="flex items-center justify-end gap-1.5">
                    <span className="inline-flex h-4 w-4 items-center justify-center rounded bg-teal-400/25 text-[10px] font-bold text-teal-200">
                      B
                    </span>
                    <span>Entradas Real.</span>
                  </div>
                </th>

                <th className="py-3 px-3.5 text-right bg-rose-950/20 border-l border-slate-800/80">
                  <div className="flex items-center justify-end gap-1.5">
                    <span className="inline-flex h-4 w-4 items-center justify-center rounded bg-rose-500/20 text-[10px] font-bold text-rose-300">
                      C
                    </span>
                    <span>Saídas Orç.</span>
                  </div>
                </th>

                <th className="py-3 px-3.5 text-right bg-rose-950/20">
                  <div className="flex items-center justify-end gap-1.5">
                    <span className="inline-flex h-4 w-4 items-center justify-center rounded bg-rose-400/25 text-[10px] font-bold text-rose-200">
                      D
                    </span>
                    <span>Saídas Real.</span>
                  </div>
                </th>

                <th className="py-3 px-3.5 text-right bg-slate-950/55 border-l border-slate-800">
                  <div className="text-slate-200 font-semibold">Saldo Orç.</div>
                  <div className="text-[10px] font-mono text-sky-300/90">(A - C)</div>
                </th>

                <th className="py-3 px-3.5 text-right bg-slate-950/55">
                  <div className="text-slate-200 font-semibold">Saldo Real.</div>
                  <div className="text-[10px] font-mono text-teal-300/90">(B - D)</div>
                </th>

                <th className="py-3 px-3.5 text-right bg-slate-950/75 border-l border-slate-800">
                  <div className="text-slate-200 font-semibold">Diferença</div>
                  <div className="text-[10px] font-mono text-slate-400">(B - D) - (A - C)</div>
                </th>
              </tr>
            </thead>

            <tbody className="divide-y divide-slate-800/70">
              {monthlyFlow.map((row) => (
                <tr key={row.month} className="hover:bg-slate-800/25">
                  <td className="py-3 px-3.5 font-medium text-white">{row.label}</td>

                  <td className="py-3 px-3.5 text-right bg-teal-950/10 border-l border-slate-800/50">
                    {formatMoneyCell(row.budgetedInflows, 'text-slate-200')}
                  </td>

                  <td className="py-3 px-3.5 text-right bg-teal-950/10">
                    {formatMoneyCell(row.actualInflows, 'font-medium text-teal-300')}
                  </td>

                  <td className="py-3 px-3.5 text-right bg-rose-950/10 border-l border-slate-800/50">
                    {formatMoneyCell(row.budgetedOutflows, 'text-slate-200')}
                  </td>

                  <td className="py-3 px-3.5 text-right bg-rose-950/10">
                    {formatMoneyCell(row.actualOutflows, 'font-medium text-rose-400')}
                  </td>

                  <td className="py-3 px-3.5 text-right font-medium bg-slate-950/35 border-l border-slate-800/80">
                    {formatMoneyCell(
                      row.budgetedNet,
                      row.budgetedNet >= 0 ? 'text-sky-300' : 'text-amber-300'
                    )}
                  </td>

                  <td className="py-3 px-3.5 text-right font-semibold bg-slate-950/35">
                    {formatMoneyCell(
                      row.actualNet,
                      row.actualNet >= 0 ? 'text-teal-300' : 'text-rose-400'
                    )}
                  </td>

                  <td className="py-3 px-3.5 text-right font-semibold bg-slate-950/55 border-l border-slate-800/80">
                    {formatMoneyCell(
                      row.varianceNet,
                      row.varianceNet >= 0 ? 'text-teal-300' : 'text-rose-400'
                    )}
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