import { useEffect, useMemo, useState } from 'react';
import { supabase } from '../lib/supabase';
import { useAuth } from '../contexts/AuthContext';
import type { Budget, Category, Transaction } from '../types/database';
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

type ViewMode = 'monthly' | 'annual' | 'historical';
type GroupByMode = 'category' | 'class' | 'priority';

export function ComparisonPage() {
  const { user } = useAuth();
  const now = new Date();

  const [viewMode, setViewMode] = useState<ViewMode>('monthly');
  const [groupBy, setGroupBy] = useState<GroupByMode>('category');
  const [year, setYear] = useState<number>(now.getFullYear());
  const [month, setMonth] = useState<number>(now.getMonth() + 1);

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

  const rawRows = useMemo(() => {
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

  const displayedRows = useMemo(() => {
    if (groupBy === 'class') {
      return groupComparisonByClass(rawRows, categories).map((g) => ({
        id: g.groupKey,
        label:
          g.categoriesCount > 1 ? `${g.groupLabel} (${g.categoriesCount})` : g.groupLabel,
        type: g.type,
        initialBudget: g.initialBudget,
        rectifiedBudget: g.rectifiedBudget,
        executedGross: g.executedGross,
        reimbursed: g.reimbursed,
        executedNet: g.executedNet,
        budgetBalance: g.budgetBalance,
      }));
    }

    if (groupBy === 'priority') {
      return groupExpensesByPriority(rawRows, categories).map((g) => ({
        id: g.groupKey,
        label:
          g.categoriesCount > 1 ? `${g.groupLabel} (${g.categoriesCount})` : g.groupLabel,
        type: g.type,
        initialBudget: g.initialBudget,
        rectifiedBudget: g.rectifiedBudget,
        executedGross: g.executedGross,
        reimbursed: g.reimbursed,
        executedNet: g.executedNet,
        budgetBalance: g.budgetBalance,
      }));
    }

    return rawRows.map((r) => ({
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
  }, [rawRows, categories, groupBy]);

  const periodTitle =
    viewMode === 'monthly'
      ? `${MONTHS[month - 1]}/${year}`
      : viewMode === 'annual'
      ? `Ano ${year}`
      : 'Histórico Completo';

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold text-white">Comparativo Orçado x Executado</h2>
          <p className="text-sm text-slate-400">
            Período: <strong className="text-slate-200">{periodTitle}</strong> • Reembolsos
            abatidos na competência.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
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
        </div>
      </div>

      {error && (
        <div className="bg-rose-950/60 border border-rose-800 text-rose-300 text-sm p-3 rounded-xl">
          {error}
        </div>
      )}

      <div className="bg-slate-900 border border-slate-800 rounded-2xl overflow-x-auto">
        {loading ? (
          <p className="p-5 text-sm text-slate-400">Calculando comparativo...</p>
        ) : displayedRows.length === 0 ? (
          <p className="p-5 text-sm text-slate-400">
            Nenhum dado orçamentário ou de execução encontrado.
          </p>
        ) : (
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-800 text-xs text-slate-400">
              <tr>
                <th className="py-3 px-4">
                  {groupBy === 'class'
                    ? 'Classe'
                    : groupBy === 'priority'
                    ? 'Prioridade'
                    : 'Categoria'}
                </th>
                <th className="py-3 px-4">Tipo</th>
                <th className="py-3 px-4 text-right">Orçado Inicial</th>
                <th className="py-3 px-4 text-right">Orçado Retificado</th>
                <th className="py-3 px-4 text-right">Executado Bruto</th>
                <th className="py-3 px-4 text-right">Reembolsos</th>
                <th className="py-3 px-4 text-right">Executado Líquido</th>
                <th className="py-3 px-4 text-right">Saldo Orçamento</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {displayedRows.map((row) => {
                const isExpense = row.type === 'expense';
                const favorable = isExpense
                  ? row.budgetBalance >= 0
                  : row.executedNet >= row.rectifiedBudget;

                return (
                  <tr key={row.id}>
                    <td className="py-3 px-4 font-medium text-white">{row.label}</td>
                    <td className="py-3 px-4 text-slate-400">
                      {isExpense ? 'Despesa' : 'Receita'}
                    </td>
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
          </table>
        )}
      </div>
    </div>
  );
}