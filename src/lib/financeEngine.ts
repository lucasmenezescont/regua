import type { Account, Budget, Category, CategoryType,Transaction } from '../types/database';
export function formatBRL(value: number): string {
  return new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'BRL',
  }).format(value);
}

export function calculateAccountBalance(account: Account, transactions: Transaction[]): number {
  let balance = Number(account.initial_balance);

  for (const tx of transactions) {
    if (tx.status !== 'paid') continue;
    if (tx.transaction_date < account.initial_balance_date) continue;

    const amount = Number(tx.amount);

    if (tx.account_id === account.id) {
      if (tx.type === 'income' || tx.type === 'reimbursement') {
        balance += amount;
      } else if (tx.type === 'expense' || tx.type === 'transfer') {
        balance -= amount;
      }
    }

    if (tx.type === 'transfer' && tx.to_account_id === account.id) {
      balance += amount;
    }
  }

  return balance;
}

export function getReimbursementSummary(parentTx: Transaction, allTransactions: Transaction[]) {
  const received = allTransactions
    .filter((t) => t.type === 'reimbursement' && t.parent_transaction_id === parentTx.id)
    .reduce((sum, t) => sum + Number(t.amount), 0);

  const expected = Number(parentTx.expected_reimbursement || 0);
  const pending = Math.max(0, expected - received);

  return { expected, received, pending };
}

export interface CategoryBudgetComparison {
  categoryId: string;
  categoryName: string;
  categoryColor: string;
  type: 'income' | 'expense';
  initialBudget: number;
  rectifiedBudget: number;
  executedGross: number;
  reimbursed: number;
  executedNet: number;
  budgetBalance: number;
}

export function buildBudgetComparison(params: {
  categories: Category[];
  budgets: Budget[];
  transactions: Transaction[];
  year: number;
  month?: number;
}): CategoryBudgetComparison[] {
  const { categories, budgets, transactions, year, month } = params;

  const matchesPeriod = (dateStr: string) => {
    const [y, m] = dateStr.split('-').map(Number);
    if (y !== year) return false;
    if (month && m !== month) return false;
    return true;
  };

  const reimbursementsByParent = new Map<string, number>();
  for (const tx of transactions) {
    if (tx.type === 'reimbursement' && tx.parent_transaction_id) {
      const prev = reimbursementsByParent.get(tx.parent_transaction_id) ?? 0;
      reimbursementsByParent.set(tx.parent_transaction_id, prev + Number(tx.amount));
    }
  }

  return categories
    .filter((c) => c.is_active)
    .map((category) => {
      const catBudgets = budgets.filter(
        (b) => b.category_id === category.id && b.year === year && (!month || b.month === month)
      );

      const initialBudget = catBudgets.reduce((s, b) => s + Number(b.initial_amount), 0);
      const rectifiedBudget = catBudgets.reduce(
        (s, b) => s + Number(b.rectified_amount ?? b.initial_amount),
        0
      );

      const catTxs = transactions.filter(
        (t) =>
          t.category_id === category.id &&
          (t.type === 'income' || t.type === 'expense') &&
          matchesPeriod(t.competence_date)
      );

      const executedGross = catTxs.reduce((s, t) => s + Number(t.amount), 0);
      const reimbursed = catTxs.reduce(
        (s, t) => s + (reimbursementsByParent.get(t.id) ?? 0),
        0
      );
      const executedNet = Math.max(0, executedGross - reimbursed);

      const budgetBalance =
        category.type === 'expense'
          ? rectifiedBudget - executedNet
          : executedNet - rectifiedBudget;

      return {
        categoryId: category.id,
        categoryName: category.name,
        categoryColor: category.color,
        type: category.type,
        initialBudget,
        rectifiedBudget,
        executedGross,
        reimbursed,
        executedNet,
        budgetBalance,
      };
    })
    .filter(
      (row) => row.initialBudget > 0 || row.rectifiedBudget > 0 || row.executedGross > 0
    );
}

export interface SyntheticComparisonRow {
  groupKey: string;
  groupLabel: string;
  type: CategoryType;
  categoriesCount: number;
  initialBudget: number;
  rectifiedBudget: number;
  executedGross: number;
  reimbursed: number;
  executedNet: number;
  budgetBalance: number;
}

const PRIORITY_GROUP_LABELS: Record<string, string> = {
  critical: 'Crítica',
  essential: 'Essencial',
  important: 'Importante',
  adjustable: 'Ajustável',
  superfluous: 'Supérflua',
};

/**
 * Agrupa o comparativo detalhado por Classe (visão sintética).
 * Categorias sem classe definida são agrupadas em "Sem classe".
 */
export function groupComparisonByClass(
  rows: ReturnType<typeof buildBudgetComparison>,
  categories: Category[]
): SyntheticComparisonRow[] {
  const categoryMap = new Map(categories.map((c) => [c.id, c]));
  const grouped = new Map<string, SyntheticComparisonRow>();

  for (const row of rows) {
    const cat = categoryMap.get(row.categoryId);
    const classLabel = cat?.class_name?.trim() || 'Sem classe';
    const key = `${row.type}::${classLabel.toLowerCase()}`;

    const existing = grouped.get(key);
    if (existing) {
      existing.categoriesCount += 1;
      existing.initialBudget += row.initialBudget;
      existing.rectifiedBudget += row.rectifiedBudget;
      existing.executedGross += row.executedGross;
      existing.reimbursed += row.reimbursed;
      existing.executedNet += row.executedNet;
      existing.budgetBalance += row.budgetBalance;
    } else {
      grouped.set(key, {
        groupKey: key,
        groupLabel: classLabel,
        type: row.type,
        categoriesCount: 1,
        initialBudget: row.initialBudget,
        rectifiedBudget: row.rectifiedBudget,
        executedGross: row.executedGross,
        reimbursed: row.reimbursed,
        executedNet: row.executedNet,
        budgetBalance: row.budgetBalance,
      });
    }
  }

  return Array.from(grouped.values()).sort((a, b) =>
    a.groupLabel.localeCompare(b.groupLabel, 'pt-BR')
  );
}

/**
 * Agrupa o comparativo de despesas por Prioridade.
 */
export function groupExpensesByPriority(
  rows: ReturnType<typeof buildBudgetComparison>,
  categories: Category[]
): SyntheticComparisonRow[] {
  const categoryMap = new Map(categories.map((c) => [c.id, c]));
  const grouped = new Map<string, SyntheticComparisonRow>();

  const order = ['critical', 'essential', 'important', 'adjustable', 'superfluous', 'none'];

  for (const row of rows) {
    if (row.type !== 'expense') continue;
    const cat = categoryMap.get(row.categoryId);
    const prioKey = cat?.priority || 'none';
    const prioLabel = PRIORITY_GROUP_LABELS[prioKey] || 'Sem prioridade';

    const existing = grouped.get(prioKey);
    if (existing) {
      existing.categoriesCount += 1;
      existing.initialBudget += row.initialBudget;
      existing.rectifiedBudget += row.rectifiedBudget;
      existing.executedGross += row.executedGross;
      existing.reimbursed += row.reimbursed;
      existing.executedNet += row.executedNet;
      existing.budgetBalance += row.budgetBalance;
    } else {
      grouped.set(prioKey, {
        groupKey: prioKey,
        groupLabel: prioLabel,
        type: 'expense',
        categoriesCount: 1,
        initialBudget: row.initialBudget,
        rectifiedBudget: row.rectifiedBudget,
        executedGross: row.executedGross,
        reimbursed: row.reimbursed,
        executedNet: row.executedNet,
        budgetBalance: row.budgetBalance,
      });
    }
  }

  return Array.from(grouped.values()).sort(
    (a, b) => order.indexOf(a.groupKey) - order.indexOf(b.groupKey)
  );
}