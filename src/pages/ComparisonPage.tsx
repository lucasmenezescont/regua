import { useEffect, useMemo, useState } from 'react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ResponsiveContainer,
} from 'recharts';
import { ArrowUpRight, ArrowDownRight, Minus } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { useAuth } from '../contexts/AuthContext';
import type { Budget, Category, CategoryType, Transaction } from '../types/database';
import {
  buildBudgetComparison,
  formatBRL,
  groupComparisonByClass,
  groupExpensesByPriority,
} from '../lib/financeEngine';

const MONTHS = [
  'Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun',
  'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez',
];

type ComparisonMode = 'budget_vs_exec' | 'month_vs_month';
type ViewMode = 'monthly' | 'annual' | 'historical';
type GroupByMode = 'category' | 'class' | 'priority';

interface ConsolidatedRow {
  id: string;
  label: string;
  type: CategoryType;
  initialBudget: number;
  rectifiedBudget: number;
  executedGross: number;
  reimbursed: number;
  executedNet: number;
  budgetBalance: number;
}

interface MonthComparisonRow {
  id: string;
  label: string;
  type: CategoryType;
  baseValue: number;
  compareValue: number;
  diffValue: number;
  diffPct: number | null;
}

function getPreviousMonthYear(month: number, year: number): { month: number; year: number } {
  if (month === 1) return { month: 12, year: year - 1 };
  return { month: month - 1, year };
}

function formatVariationPct(pct: number | null, baseValue: number, compareValue: number): string {
  if (pct === null) {
    return compareValue > 0 && baseValue === 0 ? 'Novo' : '—';
  }
  const sign = pct > 0 ? '+' : '';
  return `${sign}${pct.toFixed(1)}%`;
}

export function ComparisonPage() {
  const { user } = useAuth();
  const now = new Date();
  const initialMonth = now.getMonth() + 1;
  const initialYear = now.getFullYear();
  const prevInitial = getPreviousMonthYear(initialMonth, initialYear);

  // Controles principais
  const [comparisonMode, setComparisonMode] = useState<ComparisonMode>('budget_vs_exec');
  const [viewMode, setViewMode] = useState<ViewMode>('monthly');
  const [groupBy, setGroupBy] = useState<GroupByMode>('category');

  // Período Orçado x Executado
  const [year, setYear] = useState<number>(initialYear);
  const [month, setMonth] = useState<number>(initialMonth);

  // Períodos Mês x Mês (Base vs Comparado)
  const [baseMonth, setBaseMonth] = useState<number>(prevInitial.month);
  const [baseYear, setBaseYear] = useState<number>(prevInitial.year);
  const [compareMonth, setCompareMonth] = useState<number>(initialMonth);
  const [compareYear, setCompareYear] = useState<number>(initialYear);
  const [chartTypeFilter, setChartTypeFilter] = useState<CategoryType>('expense');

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

      const [catRes, budRes, txRes] = await Promise.all([
        supabase.from('categories').select('*').order('name', { ascending: true }),
        supabase.from('budgets').select('*'),
        supabase.from('transactions').select('*'),
      ]);

      if (!active) return;

      if (catRes.error || budRes.error || txRes.error) {
        setError(
          catRes.error?.message ||
            budRes.error?.message ||
            txRes.error?.message ||
            'Erro ao carregar comparativo.'
        );
      } else {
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

  const groupRows = (
    raw: ReturnType<typeof buildBudgetComparison>,
    mode: GroupByMode
  ): ConsolidatedRow[] => {
    if (mode === 'class') {
      return groupComparisonByClass(raw, categories).map((g) => ({
        id: g.groupKey,
        label: g.categoriesCount > 1 ? `${g.groupLabel} (${g.categoriesCount})` : g.groupLabel,
        type: g.type,
        initialBudget: g.initialBudget,
        rectifiedBudget: g.rectifiedBudget,
        executedGross: g.executedGross,
        reimbursed: g.reimbursed,
        executedNet: g.executedNet,
        budgetBalance: g.budgetBalance,
      }));
    }

    if (mode === 'priority') {
      return groupExpensesByPriority(raw, categories).map((g) => ({
        id: g.groupKey,
        label: g.categoriesCount > 1 ? `${g.groupLabel} (${g.categoriesCount})` : g.groupLabel,
        type: g.type,
        initialBudget: g.initialBudget,
        rectifiedBudget: g.rectifiedBudget,
        executedGross: g.executedGross,
        reimbursed: g.reimbursed,
        executedNet: g.executedNet,
        budgetBalance: g.budgetBalance,
      }));
    }

    return raw.map((r) => ({
      id: r.categoryId,
      label: r.categoryName,
      type: r.type,
      initialBudget: r.initialBudget,
      rectifiedBudget: r.rectifiedBudget,
      executedGross: r.executedGross,
      reimbursed: r.reimbursed,
      executedNet: r.executedNet,
      budgetBalance: r.budgetBalance,
    }));
  };

  // --- DADOS MODO 1: ORÇADO X EXECUTADO ---
  const rawBudgetExecRows = useMemo(() => {
    if (viewMode === 'monthly') {
      return buildBudgetComparison({
        categories,
        budgets,
        transactions,
        year,
        month,
      });
    }

    if (viewMode === 'annual') {
      const merged = new Map<string, ReturnType<typeof buildBudgetComparison>[number]>();
      for (let m = 1; m <= 12; m++) {
        const mRows = buildBudgetComparison({
          categories,
          budgets,
          transactions,
          year,
          month: m,
        });
        for (const r of mRows) {
          const prev = merged.get(r.categoryId);
          if (prev) {
            prev.initialBudget += r.initialBudget;
            prev.rectifiedBudget += r.rectifiedBudget;
            prev.executedGross += r.executedGross;
            prev.reimbursed += r.reimbursed;
            prev.executedNet += r.executedNet;
            prev.budgetBalance += r.budgetBalance;
          } else {
            merged.set(r.categoryId, { ...r });
          }
        }
      }
      return Array.from(merged.values());
    }

    const years = Array.from(
      new Set([
        ...budgets.map((b) => b.year),
        ...transactions.map((t) => Number(t.competence_date.slice(0, 4))),
      ])
    ).filter((y) => !Number.isNaN(y));

    const merged = new Map<string, ReturnType<typeof buildBudgetComparison>[number]>();
    for (const y of years) {
      for (let m = 1; m <= 12; m++) {
        const mRows = buildBudgetComparison({
          categories,
          budgets,
          transactions,
          year: y,
          month: m,
        });
        for (const r of mRows) {
          const prev = merged.get(r.categoryId);
          if (prev) {
            prev.initialBudget += r.initialBudget;
            prev.rectifiedBudget += r.rectifiedBudget;
            prev.executedGross += r.executedGross;
            prev.reimbursed += r.reimbursed;
            prev.executedNet += r.executedNet;
            prev.budgetBalance += r.budgetBalance;
          } else {
            merged.set(r.categoryId, { ...r });
          }
        }
      }
    }
    return Array.from(merged.values());
  }, [categories, budgets, transactions, viewMode, year, month]);

  const budgetExecRows = useMemo(
    () => groupRows(rawBudgetExecRows, groupBy),
    [rawBudgetExecRows, categories, groupBy]
  );

  const budgetExecIncomeRows = useMemo(
    () => budgetExecRows.filter((r) => r.type === 'income'),
    [budgetExecRows]
  );

  const budgetExecExpenseRows = useMemo(
    () => budgetExecRows.filter((r) => r.type === 'expense'),
    [budgetExecRows]
  );

  // --- DADOS MODO 2: MÊS X MÊS ---
  const monthVsMonthRows = useMemo((): MonthComparisonRow[] => {
    const baseRaw = buildBudgetComparison({
      categories,
      budgets,
      transactions,
      year: baseYear,
      month: baseMonth,
    });
    const compareRaw = buildBudgetComparison({
      categories,
      budgets,
      transactions,
      year: compareYear,
      month: compareMonth,
    });

    const baseGrouped = groupRows(baseRaw, groupBy);
    const compareGrouped = groupRows(compareRaw, groupBy);

    const map = new Map<
      string,
      { id: string; label: string; type: CategoryType; baseValue: number; compareValue: number }
    >();

    for (const item of baseGrouped) {
      map.set(`${item.type}::${item.id}`, {
        id: item.id,
        label: item.label,
        type: item.type,
        baseValue: item.executedNet,
        compareValue: 0,
      });
    }

    for (const item of compareGrouped) {
      const key = `${item.type}::${item.id}`;
      const existing = map.get(key);
      if (existing) {
        existing.compareValue = item.executedNet;
      } else {
        map.set(key, {
          id: item.id,
          label: item.label,
          type: item.type,
          baseValue: 0,
          compareValue: item.executedNet,
        });
      }
    }

    return Array.from(map.values())
      .filter((row) => row.baseValue > 0 || row.compareValue > 0)
      .map((row) => {
        const diffValue = row.compareValue - row.baseValue;
        const diffPct =
          row.baseValue > 0 ? ((row.compareValue - row.baseValue) / row.baseValue) * 100 : null;
        return {
          ...row,
          diffValue,
          diffPct,
        };
      })
      .sort((a, b) => a.label.localeCompare(b.label, 'pt-BR'));
  }, [categories, budgets, transactions, baseYear, baseMonth, compareYear, compareMonth, groupBy]);

  const monthIncomeRows = useMemo(
    () => monthVsMonthRows.filter((r) => r.type === 'income'),
    [monthVsMonthRows]
  );

  const monthExpenseRows = useMemo(
    () => monthVsMonthRows.filter((r) => r.type === 'expense'),
    [monthVsMonthRows]
  );

  const monthTotals = useMemo(() => {
    const baseIncome = monthIncomeRows.reduce((s, r) => s + r.baseValue, 0);
    const compareIncome = monthIncomeRows.reduce((s, r) => s + r.compareValue, 0);
    const baseExpense = monthExpenseRows.reduce((s, r) => s + r.baseValue, 0);
    const compareExpense = monthExpenseRows.reduce((s, r) => s + r.compareValue, 0);

    return {
      baseIncome,
      compareIncome,
      diffIncome: compareIncome - baseIncome,
      baseExpense,
      compareExpense,
      diffExpense: compareExpense - baseExpense,
      baseNet: baseIncome - baseExpense,
      compareNet: compareIncome - compareExpense,
      diffNet: compareIncome - compareExpense - (baseIncome - baseExpense),
    };
  }, [monthIncomeRows, monthExpenseRows]);

  const baseLabel = `${MONTHS[baseMonth - 1]}/${baseYear}`;
  const compareLabel = `${MONTHS[compareMonth - 1]}/${compareYear}`;

  const chartData = useMemo(() => {
    const source = chartTypeFilter === 'expense' ? monthExpenseRows : monthIncomeRows;
    return [...source]
      .sort((a, b) => Math.max(b.baseValue, b.compareValue) - Math.max(a.baseValue, a.compareValue))
      .map((row) => ({
        name: row.label,
        [baseLabel]: row.baseValue,
        [compareLabel]: row.compareValue,
      }));
  }, [chartTypeFilter, monthExpenseRows, monthIncomeRows, baseLabel, compareLabel]);

  const groupColumnTitle =
    groupBy === 'class' ? 'Classe' : groupBy === 'priority' ? 'Prioridade' : 'Categoria';

  const periodTitle =
    viewMode === 'monthly'
      ? `${MONTHS[month - 1]}/${year}`
      : viewMode === 'annual'
      ? `Ano ${year}`
      : 'Histórico Completo';

  const renderBudgetExecSection = (
    title: string,
    sectionType: CategoryType,
    rows: ConsolidatedRow[]
  ) => {
    const isExpense = sectionType === 'expense';
    const totals = rows.reduce(
      (acc, r) => ({
        initialBudget: acc.initialBudget + r.initialBudget,
        rectifiedBudget: acc.rectifiedBudget + r.rectifiedBudget,
        executedGross: acc.executedGross + r.executedGross,
        reimbursed: acc.reimbursed + r.reimbursed,
        executedNet: acc.executedNet + r.executedNet,
        budgetBalance: acc.budgetBalance + r.budgetBalance,
      }),
      {
        initialBudget: 0,
        rectifiedBudget: 0,
        executedGross: 0,
        reimbursed: 0,
        executedNet: 0,
        budgetBalance: 0,
      }
    );

    const totalFavorable = isExpense
      ? totals.budgetBalance >= 0
      : totals.executedNet >= totals.rectifiedBudget;

    return (
      <div
        className={`bg-slate-900 border rounded-2xl overflow-hidden ${
          isExpense ? 'border-rose-500/25' : 'border-teal-400/25'
        }`}
      >
        <div
          className={`px-5 py-3.5 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2 ${
            isExpense ? 'bg-rose-950/20' : 'bg-teal-950/20'
          }`}
        >
          <div className="flex items-center gap-2.5">
            <span
              className={`w-2.5 h-2.5 rounded-full ${
                isExpense ? 'bg-rose-400' : 'bg-teal-300'
              }`}
            />
            <h3 className="text-base font-semibold text-white">{title}</h3>
            <span
              className={`text-xs px-2 py-0.5 rounded-full font-medium ${
                isExpense
                  ? 'bg-rose-500/15 text-rose-300 border border-rose-500/30'
                  : 'bg-teal-400/15 text-teal-300 border border-teal-400/30'
              }`}
            >
              {rows.length} {rows.length === 1 ? 'item' : 'itens'}
            </span>
          </div>
          <div className="text-xs text-slate-400">
            Vigente: <strong className="text-sky-300">{formatBRL(totals.rectifiedBudget)}</strong> •
            Executado: <strong className="text-white">{formatBRL(totals.executedNet)}</strong>
          </div>
        </div>

        {rows.length === 0 ? (
          <p className="p-5 text-sm text-slate-400">
            Nenhum movimento ou orçamento de {title.toLowerCase()} neste período.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-800 text-xs text-slate-400">
                <tr>
                  <th className="py-3 px-4">{groupColumnTitle}</th>
                  <th className="py-3 px-4 text-right">Orçado Inicial</th>
                  <th className="py-3 px-4 text-right">Orçado Retificado</th>
                  <th className="py-3 px-4 text-right">Executado Bruto</th>
                  <th className="py-3 px-4 text-right">Reembolsos</th>
                  <th className="py-3 px-4 text-right">Executado Líquido</th>
                  <th className="py-3 px-4 text-right">Saldo Orçamento</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {rows.map((row) => {
                  const favorable = isExpense
                    ? row.budgetBalance >= 0
                    : row.executedNet >= row.rectifiedBudget;

                  return (
                    <tr key={row.id} className="hover:bg-slate-800/30">
                      <td className="py-3 px-4 font-medium text-white">{row.label}</td>
                      <td className="py-3 px-4 text-right text-slate-300">
                        {formatBRL(row.initialBudget)}
                      </td>
                      <td className="py-3 px-4 text-right font-medium text-sky-300">
                        {formatBRL(row.rectifiedBudget)}
                      </td>
                      <td className="py-3 px-4 text-right text-slate-300">
                        {formatBRL(row.executedGross)}
                      </td>
                      <td className="py-3 px-4 text-right text-teal-300">
                        {row.reimbursed > 0 ? `- ${formatBRL(row.reimbursed)}` : formatBRL(0)}
                      </td>
                      <td className="py-3 px-4 text-right font-semibold text-white">
                        {formatBRL(row.executedNet)}
                      </td>
                      <td
                        className={`py-3 px-4 text-right font-semibold ${
                          favorable ? 'text-teal-300' : 'text-rose-400'
                        }`}
                      >
                        {formatBRL(row.budgetBalance)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot className="border-t border-slate-700 bg-slate-950/50 font-semibold text-xs">
                <tr>
                  <td className="py-3 px-4 text-slate-200">Total {title}</td>
                  <td className="py-3 px-4 text-right text-slate-300">
                    {formatBRL(totals.initialBudget)}
                  </td>
                  <td className="py-3 px-4 text-right text-sky-300">
                    {formatBRL(totals.rectifiedBudget)}
                  </td>
                  <td className="py-3 px-4 text-right text-slate-300">
                    {formatBRL(totals.executedGross)}
                  </td>
                  <td className="py-3 px-4 text-right text-teal-300">
                    {totals.reimbursed > 0 ? `- ${formatBRL(totals.reimbursed)}` : formatBRL(0)}
                  </td>
                  <td className="py-3 px-4 text-right text-white">
                    {formatBRL(totals.executedNet)}
                  </td>
                  <td
                    className={`py-3 px-4 text-right ${
                      totalFavorable ? 'text-teal-300' : 'text-rose-400'
                    }`}
                  >
                    {formatBRL(totals.budgetBalance)}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </div>
    );
  };

  const renderMonthComparisonSection = (
    title: string,
    sectionType: CategoryType,
    rows: MonthComparisonRow[]
  ) => {
    const isExpense = sectionType === 'expense';
    const totalBase = rows.reduce((s, r) => s + r.baseValue, 0);
    const totalCompare = rows.reduce((s, r) => s + r.compareValue, 0);
    const totalDiff = totalCompare - totalBase;
    const totalPct = totalBase > 0 ? (totalDiff / totalBase) * 100 : null;
    const totalFavorable = isExpense ? totalDiff <= 0 : totalDiff >= 0;

    return (
      <div
        className={`bg-slate-900 border rounded-2xl overflow-hidden ${
          isExpense ? 'border-rose-500/25' : 'border-teal-400/25'
        }`}
      >
        <div
          className={`px-5 py-3.5 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2 ${
            isExpense ? 'bg-rose-950/20' : 'bg-teal-950/20'
          }`}
        >
          <div className="flex items-center gap-2.5">
            <span
              className={`w-2.5 h-2.5 rounded-full ${
                isExpense ? 'bg-rose-400' : 'bg-teal-300'
              }`}
            />
            <h3 className="text-base font-semibold text-white">{title}</h3>
            <span
              className={`text-xs px-2 py-0.5 rounded-full font-medium ${
                isExpense
                  ? 'bg-rose-500/15 text-rose-300 border border-rose-500/30'
                  : 'bg-teal-400/15 text-teal-300 border border-teal-400/30'
              }`}
            >
              {rows.length} {rows.length === 1 ? 'item' : 'itens'}
            </span>
          </div>
          <div className="text-xs text-slate-400">
            {baseLabel}: <strong className="text-slate-200">{formatBRL(totalBase)}</strong> →{' '}
            {compareLabel}: <strong className="text-white">{formatBRL(totalCompare)}</strong>
          </div>
        </div>

        {rows.length === 0 ? (
          <p className="p-5 text-sm text-slate-400">
            Sem execução líquida de {title.toLowerCase()} nos meses selecionados.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-800 text-xs text-slate-400">
                <tr>
                  <th className="py-3 px-4">{groupColumnTitle}</th>
                  <th className="py-3 px-4 text-right">{baseLabel} (Base)</th>
                  <th className="py-3 px-4 text-right">{compareLabel} (Comparado)</th>
                  <th className="py-3 px-4 text-right">Variação (R$)</th>
                  <th className="py-3 px-4 text-right">Variação (%)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {rows.map((row) => {
                  const isZero = Math.abs(row.diffValue) < 0.005;
                  const favorable = isExpense ? row.diffValue <= 0 : row.diffValue >= 0;

                  return (
                    <tr key={row.id} className="hover:bg-slate-800/30">
                      <td className="py-3 px-4 font-medium text-white">{row.label}</td>
                      <td className="py-3 px-4 text-right text-slate-300">
                        {formatBRL(row.baseValue)}
                      </td>
                      <td className="py-3 px-4 text-right font-semibold text-white">
                        {formatBRL(row.compareValue)}
                      </td>
                      <td
                        className={`py-3 px-4 text-right font-semibold ${
                          isZero
                            ? 'text-slate-400'
                            : favorable
                            ? 'text-teal-300'
                            : 'text-rose-400'
                        }`}
                      >
                        <span className="inline-flex items-center justify-end gap-1">
                          {isZero ? (
                            <Minus size={14} />
                          ) : row.diffValue > 0 ? (
                            <ArrowUpRight size={14} />
                          ) : (
                            <ArrowDownRight size={14} />
                          )}
                          {row.diffValue > 0 ? `+${formatBRL(row.diffValue)}` : formatBRL(row.diffValue)}
                        </span>
                      </td>
                      <td
                        className={`py-3 px-4 text-right font-medium ${
                          isZero
                            ? 'text-slate-400'
                            : favorable
                            ? 'text-teal-300'
                            : 'text-rose-400'
                        }`}
                      >
                        {formatVariationPct(row.diffPct, row.baseValue, row.compareValue)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot className="border-t border-slate-700 bg-slate-950/50 font-semibold text-xs">
                <tr>
                  <td className="py-3 px-4 text-slate-200">Total {title}</td>
                  <td className="py-3 px-4 text-right text-slate-300">{formatBRL(totalBase)}</td>
                  <td className="py-3 px-4 text-right text-white">{formatBRL(totalCompare)}</td>
                  <td
                    className={`py-3 px-4 text-right ${
                      Math.abs(totalDiff) < 0.005
                        ? 'text-slate-400'
                        : totalFavorable
                        ? 'text-teal-300'
                        : 'text-rose-400'
                    }`}
                  >
                    {totalDiff > 0 ? `+${formatBRL(totalDiff)}` : formatBRL(totalDiff)}
                  </td>
                  <td
                    className={`py-3 px-4 text-right ${
                      Math.abs(totalDiff) < 0.005
                        ? 'text-slate-400'
                        : totalFavorable
                        ? 'text-teal-300'
                        : 'text-rose-400'
                    }`}
                  >
                    {formatVariationPct(totalPct, totalBase, totalCompare)}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-6">
      {/* CABEÇALHO E CONTROLES */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold text-white">
            {comparisonMode === 'budget_vs_exec'
              ? 'Comparativo Orçado x Executado'
              : 'Comparativo Mês x Mês'}
          </h2>
          <p className="text-sm text-slate-400">
            {comparisonMode === 'budget_vs_exec' ? (
              <>
                Período: <strong className="text-slate-200">{periodTitle}</strong> • Receitas e
                despesas separadas com reembolsos abatidos na competência.
              </>
            ) : (
              <>
                Comparando <strong className="text-slate-200">{baseLabel}</strong> (base) com{' '}
                <strong className="text-slate-200">{compareLabel}</strong> • Executado líquido por
                competência.
              </>
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Modo de Comparação */}
          <div className="inline-flex rounded-lg bg-slate-800 p-1 border border-slate-700">
            <button
              type="button"
              onClick={() => setComparisonMode('budget_vs_exec')}
              className={`px-3 py-1 rounded-md text-xs font-medium cursor-pointer ${
                comparisonMode === 'budget_vs_exec'
                  ? 'bg-teal-400 text-slate-950 font-semibold'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              Orçado x Executado
            </button>
            <button
              type="button"
              onClick={() => setComparisonMode('month_vs_month')}
              className={`px-3 py-1 rounded-md text-xs font-medium cursor-pointer ${
                comparisonMode === 'month_vs_month'
                  ? 'bg-teal-400 text-slate-950 font-semibold'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              Mês x Mês
            </button>
          </div>

          {/* Agrupamento */}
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

          {/* Filtros específicos do modo */}
          {comparisonMode === 'budget_vs_exec' ? (
            <>
              <div className="inline-flex rounded-lg bg-slate-800 p-1 border border-slate-700">
                {(
                  [
                    ['monthly', 'Mensal'],
                    ['annual', 'Anual'],
                    ['historical', 'Histórico'],
                  ] as [ViewMode, string][]
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setViewMode(key)}
                    className={`px-3 py-1 rounded-md text-xs font-medium cursor-pointer ${
                      viewMode === key
                        ? 'bg-teal-400 text-slate-950 font-semibold'
                        : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {viewMode === 'monthly' && (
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
              )}

              {viewMode !== 'historical' && (
                <input
                  type="number"
                  value={year}
                  onChange={(e) => setYear(Number(e.target.value))}
                  className="w-24 rounded-lg bg-slate-800 border border-slate-700 px-3 py-2 text-sm text-white"
                />
              )}
            </>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1.5 bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1">
                <span className="text-xs text-slate-400">Base:</span>
                <select
                  value={baseMonth}
                  onChange={(e) => setBaseMonth(Number(e.target.value))}
                  className="bg-transparent text-sm text-white focus:outline-none"
                >
                  {MONTHS.map((label, idx) => (
                    <option key={label} value={idx + 1} className="bg-slate-900">
                      {label}
                    </option>
                  ))}
                </select>
                <input
                  type="number"
                  value={baseYear}
                  onChange={(e) => setBaseYear(Number(e.target.value))}
                  className="w-16 bg-transparent text-sm text-white focus:outline-none"
                />
              </div>

              <span className="text-xs text-slate-500 font-semibold">vs</span>

              <div className="flex items-center gap-1.5 bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1">
                <span className="text-xs text-slate-400">Comparar:</span>
                <select
                  value={compareMonth}
                  onChange={(e) => setCompareMonth(Number(e.target.value))}
                  className="bg-transparent text-sm text-white focus:outline-none"
                >
                  {MONTHS.map((label, idx) => (
                    <option key={label} value={idx + 1} className="bg-slate-900">
                      {label}
                    </option>
                  ))}
                </select>
                <input
                  type="number"
                  value={compareYear}
                  onChange={(e) => setCompareYear(Number(e.target.value))}
                  className="w-16 bg-transparent text-sm text-white focus:outline-none"
                />
              </div>
            </div>
          )}
        </div>
      </div>

      {error && (
        <div className="bg-rose-950/60 border border-rose-800 text-rose-300 text-sm p-3 rounded-xl">
          {error}
        </div>
      )}

      {loading ? (
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5">
          <p className="text-sm text-slate-400">Calculando comparativo...</p>
        </div>
      ) : comparisonMode === 'budget_vs_exec' ? (
        <div className="space-y-6">
          {groupBy !== 'priority' &&
            renderBudgetExecSection('Receitas', 'income', budgetExecIncomeRows)}
          {renderBudgetExecSection('Despesas', 'expense', budgetExecExpenseRows)}
        </div>
      ) : (
        <div className="space-y-6">
          {/* CARDS RESUMO MÊS X MÊS */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="bg-slate-900 border border-teal-400/25 rounded-2xl p-4">
              <p className="text-xs text-slate-400">
                Receitas ({baseLabel} → {compareLabel})
              </p>
              <div className="mt-1 flex items-baseline justify-between gap-2">
                <p className="text-xl font-bold text-white">
                  {formatBRL(monthTotals.compareIncome)}
                </p>
                <span
                  className={`text-xs font-semibold ${
                    monthTotals.diffIncome >= 0 ? 'text-teal-300' : 'text-rose-400'
                  }`}
                >
                  {monthTotals.diffIncome > 0
                    ? `+${formatBRL(monthTotals.diffIncome)}`
                    : formatBRL(monthTotals.diffIncome)}
                </span>
              </div>
              <p className="text-xs text-slate-500 mt-1">
                Base {baseLabel}: {formatBRL(monthTotals.baseIncome)}
              </p>
            </div>

            <div className="bg-slate-900 border border-rose-500/25 rounded-2xl p-4">
              <p className="text-xs text-slate-400">
                Despesas ({baseLabel} → {compareLabel})
              </p>
              <div className="mt-1 flex items-baseline justify-between gap-2">
                <p className="text-xl font-bold text-white">
                  {formatBRL(monthTotals.compareExpense)}
                </p>
                <span
                  className={`text-xs font-semibold ${
                    monthTotals.diffExpense <= 0 ? 'text-teal-300' : 'text-rose-400'
                  }`}
                >
                  {monthTotals.diffExpense > 0
                    ? `+${formatBRL(monthTotals.diffExpense)}`
                    : formatBRL(monthTotals.diffExpense)}
                </span>
              </div>
              <p className="text-xs text-slate-500 mt-1">
                Base {baseLabel}: {formatBRL(monthTotals.baseExpense)}
              </p>
            </div>

            <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4">
              <p className="text-xs text-slate-400">
                Resultado Líquido ({baseLabel} → {compareLabel})
              </p>
              <div className="mt-1 flex items-baseline justify-between gap-2">
                <p
                  className={`text-xl font-bold ${
                    monthTotals.compareNet >= 0 ? 'text-teal-300' : 'text-rose-400'
                  }`}
                >
                  {formatBRL(monthTotals.compareNet)}
                </p>
                <span
                  className={`text-xs font-semibold ${
                    monthTotals.diffNet >= 0 ? 'text-teal-300' : 'text-rose-400'
                  }`}
                >
                  {monthTotals.diffNet > 0
                    ? `+${formatBRL(monthTotals.diffNet)}`
                    : formatBRL(monthTotals.diffNet)}
                </span>
              </div>
              <p className="text-xs text-slate-500 mt-1">
                Base {baseLabel}: {formatBRL(monthTotals.baseNet)}
              </p>
            </div>
          </div>

          {/* GRÁFICO COMPARATIVO MÊS X MÊS */}
          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-base font-semibold text-white">
                  Comparativo Visual: {baseLabel} vs. {compareLabel}
                </h3>
                <p className="text-xs text-slate-400">
                  Valores executados líquidos agrupados por {groupColumnTitle.toLowerCase()}.
                </p>
              </div>

              {groupBy !== 'priority' && (
                <div className="inline-flex rounded-lg bg-slate-800 p-1 border border-slate-700">
                  <button
                    type="button"
                    onClick={() => setChartTypeFilter('expense')}
                    className={`px-3 py-1 rounded-md text-xs font-medium cursor-pointer ${
                      chartTypeFilter === 'expense'
                        ? 'bg-rose-500/80 text-white font-semibold'
                        : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    Despesas
                  </button>
                  <button
                    type="button"
                    onClick={() => setChartTypeFilter('income')}
                    className={`px-3 py-1 rounded-md text-xs font-medium cursor-pointer ${
                      chartTypeFilter === 'income'
                        ? 'bg-teal-400 text-slate-950 font-semibold'
                        : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    Receitas
                  </button>
                </div>
              )}
            </div>

            {chartData.length === 0 ? (
              <p className="text-sm text-slate-400">
                Sem dados suficientes para exibir o gráfico neste recorte.
              </p>
            ) : (
              <div style={{ height: Math.max(260, chartData.length * 42) }} className="w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={chartData}
                    layout="vertical"
                    margin={{ top: 5, right: 24, left: 16, bottom: 5 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" horizontal={false} />
                    <XAxis
                      type="number"
                      tickFormatter={(val) => `R$ ${val}`}
                      stroke="#64748b"
                      fontSize={12}
                    />
                    <YAxis
                      type="category"
                      dataKey="name"
                      width={170}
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
                    <Legend />
                    <Bar dataKey={baseLabel} fill="#64748b" radius={[0, 4, 4, 0]} />
                    <Bar
                      dataKey={compareLabel}
                      fill={
                        groupBy === 'priority' || chartTypeFilter === 'expense'
                          ? '#fb7185'
                          : '#2dd4bf'
                      }
                      radius={[0, 4, 4, 0]}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>

          {/* TABELAS SEPARADAS: RECEITAS E DESPESAS */}
          {groupBy !== 'priority' &&
            renderMonthComparisonSection('Receitas', 'income', monthIncomeRows)}
          {renderMonthComparisonSection('Despesas', 'expense', monthExpenseRows)}
        </div>
      )}
    </div>
  );
}