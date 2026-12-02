import { useEffect, useMemo, useState } from 'react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  PieChart,
  Pie,
  Cell,
  Legend,
  CartesianGrid,
} from 'recharts';
import { supabase } from '../lib/supabase';
import { useAuth } from '../contexts/AuthContext';
import type { Account, Budget, Category, Transaction } from '../types/database';
import {
  buildBudgetComparison,
  calculateAccountBalance,
  formatBRL,
  groupComparisonByClass,
  groupExpensesByPriority,
} from '../lib/financeEngine';

const MONTHS = [
  'Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun',
  'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez',
];

const DONUT_COLORS = [
  '#5eead4',
  '#38bdf8',
  '#f59e0b',
  '#f43f5e',
  '#a78bfa',
  '#34d399',
  '#fb923c',
  '#94a3b8',
];

type GroupByMode = 'category' | 'class' | 'priority';

interface ChartRow {
  key: string;
  name: string;
  type: 'income' | 'expense';
  rectified: number;
  executed: number;
  color: string;
}

export function DashboardPage() {
  const { user } = useAuth();
  const now = new Date();

  const [groupBy, setGroupBy] = useState<GroupByMode>('category');
  const [month, setMonth] = useState<number>(now.getMonth() + 1);
  const [year, setYear] = useState<number>(now.getFullYear());

  const [accounts, setAccounts] = useState<Account[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [budgets, setBudgets] = useState<Budget[]>([]);
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!user) return;
    let active = true;

    const load = async () => {
      setLoading(true);
      setError(null);

      const [accRes, catRes, budRes, txRes] = await Promise.all([
        supabase.from('accounts').select('*'),
        supabase.from('categories').select('*'),
        supabase.from('budgets').select('*'),
        supabase.from('transactions').select('*'),
      ]);

      if (!active) return;

      if (accRes.error || catRes.error || budRes.error || txRes.error) {
        setError(
          accRes.error?.message ||
            catRes.error?.message ||
            budRes.error?.message ||
            txRes.error?.message ||
            'Erro ao carregar visão geral.'
        );
      } else {
        setAccounts(accRes.data ?? []);
        setCategories(catRes.data ?? []);
        setBudgets(budRes.data ?? []);
        setTransactions(txRes.data ?? []);
      }
      setLoading(false);
    };

    load();
    return () => {
      active = false;
    };
  }, [user]);

  const consolidatedBalance = useMemo(() => {
    return accounts
      .filter((a) => a.is_active)
      .reduce((sum, acc) => sum + calculateAccountBalance(acc, transactions), 0);
  }, [accounts, transactions]);

  const monthlyComparison = useMemo(() => {
    return buildBudgetComparison({
      categories,
      budgets,
      transactions,
      year,
      month,
    });
  }, [categories, budgets, transactions, year, month]);

  const groupedRows = useMemo<ChartRow[]>(() => {
    if (groupBy === 'class') {
      return groupComparisonByClass(monthlyComparison, categories).map((g, idx) => ({
        key: g.groupKey,
        name: g.groupLabel,
        type: g.type,
        rectified: g.rectifiedBudget,
        executed: g.executedNet,
        color: DONUT_COLORS[idx % DONUT_COLORS.length],
      }));
    }

    if (groupBy === 'priority') {
      return groupExpensesByPriority(monthlyComparison, categories).map((g, idx) => ({
        key: g.groupKey,
        name: g.groupLabel,
        type: 'expense',
        rectified: g.rectifiedBudget,
        executed: g.executedNet,
        color: DONUT_COLORS[idx % DONUT_COLORS.length],
      }));
    }

    return monthlyComparison.map((r) => ({
      key: r.categoryId,
      name: r.categoryName,
      type: r.type,
      rectified: r.rectifiedBudget,
      executed: r.executedNet,
      color: r.categoryColor || '#5eead4',
    }));
  }, [monthlyComparison, categories, groupBy]);

  const expenseChartData = useMemo(() => {
    return groupedRows
      .filter((r) => r.type === 'expense')
      .sort((a, b) => b.executed - a.executed || b.rectified - a.rectified);
  }, [groupedRows]);

  const incomeChartData = useMemo(() => {
    return groupedRows
      .filter((r) => r.type === 'income')
      .sort((a, b) => b.executed - a.executed || b.rectified - a.rectified);
  }, [groupedRows]);

  const donutData = useMemo(() => {
    const positiveItems = expenseChartData.filter((item) => item.executed > 0);
    const total = positiveItems.reduce((sum, item) => sum + item.executed, 0);
    if (total <= 0) return [];

    const maxSlices = 6;
    const topItems = positiveItems.slice(0, maxSlices);
    const restItems = positiveItems.slice(maxSlices);

    const slices = topItems.map((item, idx) => ({
      name: item.name,
      value: item.executed,
      pct: (item.executed / total) * 100,
      color: item.color || DONUT_COLORS[idx % DONUT_COLORS.length],
    }));

    if (restItems.length > 0) {
      const restSum = restItems.reduce((sum, item) => sum + item.executed, 0);
      slices.push({
        name: `Outras (${restItems.length})`,
        value: restSum,
        pct: (restSum / total) * 100,
        color: '#64748b',
      });
    }

    return slices;
  }, [expenseChartData]);

  const totals = useMemo(() => {
    const incomeRectified = monthlyComparison
      .filter((r) => r.type === 'income')
      .reduce((s, r) => s + r.rectifiedBudget, 0);
    const incomeExecuted = monthlyComparison
      .filter((r) => r.type === 'income')
      .reduce((s, r) => s + r.executedNet, 0);
    const expenseRectified = monthlyComparison
      .filter((r) => r.type === 'expense')
      .reduce((s, r) => s + r.rectifiedBudget, 0);
    const expenseExecuted = monthlyComparison
      .filter((r) => r.type === 'expense')
      .reduce((s, r) => s + r.executedNet, 0);

    return {
      incomeRectified,
      incomeExecuted,
      expenseRectified,
      expenseExecuted,
      netResult: incomeExecuted - expenseExecuted,
    };
  }, [monthlyComparison]);

  const yearlyTrendData = useMemo(() => {
    return MONTHS.map((label, idx) => {
      const m = idx + 1;
      const rows = buildBudgetComparison({
        categories,
        budgets,
        transactions,
        year,
        month: m,
      });

      const receitaExec = rows
        .filter((r) => r.type === 'income')
        .reduce((s, r) => s + r.executedNet, 0);
      const despesaExec = rows
        .filter((r) => r.type === 'expense')
        .reduce((s, r) => s + r.executedNet, 0);
      const despesaOrcada = rows
        .filter((r) => r.type === 'expense')
        .reduce((s, r) => s + r.rectifiedBudget, 0);

      return {
        mes: label,
        receitaExec,
        despesaExec,
        despesaOrcada,
      };
    });
  }, [categories, budgets, transactions, year]);

  const horizontalChartHeight = Math.max(260, expenseChartData.length * 36);

  return (
    <div className="space-y-6">
      {/* CABEÇALHO E FILTROS */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold text-white">Visão Geral</h2>
          <p className="text-sm text-slate-400">
            Resumo do saldo em conta e comparação entre orçado e executado em {MONTHS[month - 1]}/{year}.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg bg-slate-800 p-1 border border-slate-700">
            {(
              [
                ['category', 'Categoria'],
                ['class', 'Classe'],
                ['priority', 'Prioridade'],
              ] as [GroupByMode, string][]
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setGroupBy(key)}
                className={`px-3 py-1 rounded-md text-xs font-medium cursor-pointer ${
                  groupBy === key
                    ? 'bg-teal-400 text-slate-950 font-semibold'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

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

      {/* KPI CARDS */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4">
          <p className="text-xs text-slate-400">Saldo Consolidado das Contas</p>
          <p
            className={`text-xl font-bold mt-1 ${
              consolidatedBalance >= 0 ? 'text-teal-300' : 'text-rose-400'
            }`}
          >
            {formatBRL(consolidatedBalance)}
          </p>
        </div>

        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4">
          <p className="text-xs text-slate-400">Receita (Orçada x Executada)</p>
          <p className="text-base font-bold mt-1 text-white">
            <span className="text-slate-300">{formatBRL(totals.incomeRectified)}</span>{' '}
            <span className="text-slate-500">x</span>{' '}
            <span className="text-teal-300">{formatBRL(totals.incomeExecuted)}</span>
          </p>
        </div>

        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4">
          <p className="text-xs text-slate-400">Despesa (Orçada x Executada)</p>
          <p className="text-base font-bold mt-1 text-white">
            <span className="text-sky-300">{formatBRL(totals.expenseRectified)}</span>{' '}
            <span className="text-slate-500">x</span>{' '}
            <span className="text-rose-400">{formatBRL(totals.expenseExecuted)}</span>
          </p>
        </div>

        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4">
          <p className="text-xs text-slate-400">Resultado Líquido do Mês</p>
          <p
            className={`text-xl font-bold mt-1 ${
              totals.netResult >= 0 ? 'text-teal-300' : 'text-rose-400'
            }`}
          >
            {formatBRL(totals.netResult)}
          </p>
        </div>
      </div>

      {loading ? (
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 text-sm text-slate-400">
          Carregando gráficos...
        </div>
      ) : (
        <>
          {/* LINHA 2: DESPESAS HORIZONTAIS + COMPOSIÇÃO EM ROSCA & RECEITAS */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-7 bg-slate-900 border border-slate-800 rounded-2xl p-5">
              <h3 className="text-base font-semibold text-white mb-4">
                Despesas — Orçado Retificado x Executado Líquido
              </h3>
              {expenseChartData.length === 0 ? (
                <p className="text-sm text-slate-400">Sem despesas no período.</p>
              ) : (
                <div style={{ height: `${horizontalChartHeight}px` }} className="w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={expenseChartData}
                      layout="vertical"
                      margin={{ top: 4, right: 16, left: 8, bottom: 4 }}
                    >
                      <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" horizontal={false} />
                      <XAxis type="number" stroke="#94a3b8" fontSize={12} />
                      <YAxis
                        type="category"
                        dataKey="name"
                        width={165}
                        stroke="#cbd5e1"
                        fontSize={12}
                      />
                      <Tooltip
                        formatter={(val: unknown) => formatBRL(Number(val) || 0)}
                        contentStyle={{
                          backgroundColor: '#0f172a',
                          borderColor: '#334155',
                          borderRadius: '12px',
                          color: '#f8fafc',
                        }}
                      />
                      <Legend wrapperStyle={{ fontSize: '12px' }} />
                      <Bar
                        dataKey="rectified"
                        name="Orçado Retificado"
                        fill="#38bdf8"
                        radius={[0, 4, 4, 0]}
                      />
                      <Bar
                        dataKey="executed"
                        name="Executado Líquido"
                        fill="#f43f5e"
                        radius={[0, 4, 4, 0]}
                      />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>

            <div className="lg:col-span-5 space-y-6">
              <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5">
                <h3 className="text-base font-semibold text-white mb-3">
                  Composição das Despesas Executadas
                </h3>
                {donutData.length === 0 ? (
                  <p className="text-sm text-slate-400">Sem gastos executados no mês.</p>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-12 items-center gap-4">
                    <div className="sm:col-span-6 h-56 w-full">
                      <ResponsiveContainer width="100%" height="100%">
                        <PieChart>
                          <Pie
                            data={donutData}
                            dataKey="value"
                            nameKey="name"
                            cx="50%"
                            cy="50%"
                            innerRadius={48}
                            outerRadius={78}
                            paddingAngle={2}
                          >
                            {donutData.map((entry, idx) => (
                              <Cell key={`${entry.name}-${idx}`} fill={entry.color} />
                            ))}
                          </Pie>
                          <Tooltip
                            formatter={(val: unknown) => formatBRL(Number(val) || 0)}
                            contentStyle={{
                              backgroundColor: '#0f172a',
                              borderColor: '#334155',
                              borderRadius: '12px',
                              color: '#f8fafc',
                            }}
                          />
                        </PieChart>
                      </ResponsiveContainer>
                    </div>

                    <ul className="sm:col-span-6 space-y-2 text-xs">
                      {donutData.map((entry, idx) => (
                        <li
                          key={`${entry.name}-${idx}`}
                          className="flex items-center justify-between gap-2"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <span
                              className="w-2.5 h-2.5 rounded-full shrink-0"
                              style={{ backgroundColor: entry.color }}
                            />
                            <span className="text-slate-200 truncate">{entry.name}</span>
                          </div>
                          <span className="text-slate-400 font-medium shrink-0">
                            {entry.pct.toFixed(1)}%
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>

              <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5">
                <h3 className="text-base font-semibold text-white mb-3">
                  Receitas — Orçado Retificado x Executado
                </h3>
                {incomeChartData.length === 0 ? (
                  <p className="text-sm text-slate-400">Sem receitas no período.</p>
                ) : (
                  <div className="h-56 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={incomeChartData}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" vertical={false} />
                        <XAxis dataKey="name" stroke="#94a3b8" fontSize={11} />
                        <YAxis stroke="#94a3b8" fontSize={11} />
                        <Tooltip
                          formatter={(val: unknown) => formatBRL(Number(val) || 0)}
                          contentStyle={{
                            backgroundColor: '#0f172a',
                            borderColor: '#334155',
                            borderRadius: '12px',
                            color: '#f8fafc',
                          }}
                        />
                        <Legend wrapperStyle={{ fontSize: '12px' }} />
                        <Bar
                          dataKey="rectified"
                          name="Orçado Retificado"
                          fill="#38bdf8"
                          radius={[4, 4, 0, 0]}
                        />
                        <Bar
                          dataKey="executed"
                          name="Executado"
                          fill="#5eead4"
                          radius={[4, 4, 0, 0]}
                        />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* LINHA 3: EVOLUÇÃO MENSAL NO ANO */}
          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5">
            <h3 className="text-base font-semibold text-white mb-4">
              Evolução Mensal em {year} — Receita x Despesa Executada x Orçado de Despesa
            </h3>
            <div className="h-72 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={yearlyTrendData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" vertical={false} />
                  <XAxis dataKey="mes" stroke="#94a3b8" fontSize={12} />
                  <YAxis stroke="#94a3b8" fontSize={12} />
                  <Tooltip
                    formatter={(val: unknown) => formatBRL(Number(val) || 0)}
                    contentStyle={{
                      backgroundColor: '#0f172a',
                      borderColor: '#334155',
                      borderRadius: '12px',
                      color: '#f8fafc',
                    }}
                  />
                  <Legend wrapperStyle={{ fontSize: '12px' }} />
                  <Bar
                    dataKey="receitaExec"
                    name="Receita Executada"
                    fill="#5eead4"
                    radius={[4, 4, 0, 0]}
                  />
                  <Bar
                    dataKey="despesaOrcada"
                    name="Orçado Despesa"
                    fill="#38bdf8"
                    radius={[4, 4, 0, 0]}
                  />
                  <Bar
                    dataKey="despesaExec"
                    name="Despesa Executada"
                    fill="#f43f5e"
                    radius={[4, 4, 0, 0]}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        </>
      )}
    </div>
  );
}