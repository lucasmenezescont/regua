export type AccountType = 'checking' | 'savings' | 'cash' | 'credit_card';
export type CategoryType = 'income' | 'expense';
export type TransactionType = 'income' | 'expense' | 'transfer' | 'reimbursement';
export type TransactionStatus = 'paid' | 'pending';

export interface Account {
  id: string;
  user_id: string;
  name: string;
  type: AccountType;
  initial_balance: number;
  initial_balance_date: string;
  closing_day: number | null;
  due_day: number | null;
  is_active: boolean;
}

export type CategoryPriority =
  | 'critical'
  | 'essential'
  | 'important'
  | 'adjustable'
  | 'superfluous';

export interface Category {
  id: string;
  user_id: string;
  name: string;
  type: CategoryType;
  class_name: string | null;
  priority: CategoryPriority | null;
  color: string;
  is_active: boolean;
  created_at: string;
}

export interface Budget {
  id: string;
  user_id: string;
  year: number;
  month: number;
  category_id: string;
  type: CategoryType;
  initial_amount: number;
  rectified_amount: number | null;
  counterparty: string | null;
  notes: string | null;
}

export interface Transaction {
  id: string;
  user_id: string;
  type: TransactionType;
  account_id: string;
  to_account_id: string | null;
  category_id: string | null;
  parent_transaction_id: string | null;
  installment_group_id: string | null;
  installment_number: number | null;
  installment_total: number | null;
  amount: number;
  expected_reimbursement: number;
  transaction_date: string;
  competence_date: string;
  counterparty: string | null;
  description: string | null;
  status: TransactionStatus;
}
export interface Profile {
  id: string;
  full_name: string | null;
  created_at?: string;
  updated_at?: string;
}