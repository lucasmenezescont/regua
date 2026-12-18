import { useState } from 'react';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { AuthForm } from './components/AuthForm';
import { Layout, type PageKey } from './components/Layout';
import { DashboardPage } from './pages/DashboardPage';
import { BudgetsPage } from './pages/BudgetsPage';
import { TransactionsPage } from './pages/TransactionsPage';
import { ReimbursementsPage } from './pages/ReimbursementsPage';
import { ComparisonPage } from './pages/ComparisonPage';
import { CashFlowPage } from './pages/CashFlowPage';
import { AccountsPage } from './pages/AccountsPage';
import { SettingsPage } from './pages/SettingsPage';
import { ProfilePage } from './pages/ProfilePage';

function AppContent() {
  const { user, loading } = useAuth();
  const [activePage, setActivePage] = useState<PageKey>('dashboard');

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-950 text-slate-300 text-sm">
        Carregando sessão...
      </div>
    );
  }

  if (!user) {
    return <AuthForm />;
  }

  return (
    <Layout activePage={activePage} onNavigate={setActivePage}>
      {activePage === 'dashboard' && <DashboardPage />}
      {activePage === 'budgets' && <BudgetsPage />}
      {activePage === 'transactions' && (
        <TransactionsPage onOpenReimbursements={() => setActivePage('reimbursements')} />
      )}
      {activePage === 'reimbursements' && <ReimbursementsPage />}
      {activePage === 'comparison' && <ComparisonPage />}
      {activePage === 'cashflow' && <CashFlowPage />}
      {activePage === 'accounts' && <AccountsPage />}
      {activePage === 'settings' && <SettingsPage />}
      {activePage === 'profile' && <ProfilePage />}
    </Layout>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <AppContent />
    </AuthProvider>
  );
}