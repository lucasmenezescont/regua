import { useState, type ReactNode } from 'react';
import {
  LayoutDashboard,
  WalletCards,
  ArrowLeftRight,
  BarChart3,
  TrendingUp,
  Landmark,
  HandCoins,
  Tags,
  UserCircle,
  LogOut,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';

export type PageKey =
  | 'dashboard'
  | 'budgets'
  | 'transactions'
  | 'reimbursements'
  | 'comparison'
  | 'cashflow'
  | 'accounts'
  | 'settings'
  | 'profile';

interface LayoutProps {
  activePage: PageKey;
  onNavigate: (page: PageKey) => void;
  children: ReactNode;
}

const navItems: { key: PageKey; label: string; icon: ReactNode }[] = [
  { key: 'dashboard', label: 'Visão Geral', icon: <LayoutDashboard size={18} /> },
  { key: 'budgets', label: 'Orçamento', icon: <WalletCards size={18} /> },
  { key: 'transactions', label: 'Lançamentos', icon: <ArrowLeftRight size={18} /> },
  { key: 'reimbursements', label: 'Rateios', icon: <HandCoins size={18} /> },
  { key: 'comparison', label: 'Comparativo', icon: <BarChart3 size={18} /> },
  { key: 'cashflow', label: 'Fluxo de Caixa', icon: <TrendingUp size={18} /> },
  { key: 'accounts', label: 'Contas e Cartões', icon: <Landmark size={18} /> },
  { key: 'settings', label: 'Categorias', icon: <Tags size={18} /> },
  { key: 'profile', label: 'Meu Perfil', icon: <UserCircle size={18} /> },
];

export function Layout({ activePage, onNavigate, children }: LayoutProps) {
  const { user, signOut } = useAuth();
  const [logoMissing, setLogoMissing] = useState(false);
  const logoSrc = `${import.meta.env.BASE_URL}logo-regua.png`;

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col md:flex-row">
      {/* Sidebar Desktop / Header Mobile */}
      <aside className="w-full md:w-64 shrink-0 bg-slate-900 border-b md:border-b-0 md:border-r border-slate-800 p-4 flex flex-col justify-between">
        <div>
          <div className="mb-4 md:mb-6 px-2 flex items-center justify-between md:block">
            <div className="space-y-1">
              {!logoMissing ? (
                <img
                  src={logoSrc}
                  alt="Régua"
                  onError={() => setLogoMissing(true)}
                  className="h-9 w-auto object-contain"
                />
              ) : (
                <div className="flex items-center gap-2">
                  <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-teal-300 text-slate-950 font-black text-sm">
                    R
                  </span>
                  <span className="text-lg font-bold tracking-tight text-white">
                    Ré<span className="text-teal-300">g</span>ua
                  </span>
                </div>
              )}
              <button
                type="button"
                onClick={() => onNavigate('profile')}
                className="block text-xs text-slate-400 hover:text-teal-300 truncate max-w-[200px] text-left cursor-pointer"
                title="Abrir meu perfil"
              >
                {user?.email}
              </button>
            </div>

            <div className="flex md:hidden items-center gap-1">
              <button
                type="button"
                onClick={() => onNavigate('profile')}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs text-slate-300 hover:bg-slate-800 hover:text-teal-300 transition cursor-pointer"
                title="Meu Perfil"
              >
                <UserCircle size={15} />
                <span>Perfil</span>
              </button>
              <button
                type="button"
                onClick={signOut}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs text-slate-400 hover:bg-slate-800 hover:text-rose-400 transition cursor-pointer"
              >
                <LogOut size={15} />
                <span>Sair</span>
              </button>
            </div>
          </div>

          <nav className="flex md:flex-col gap-1 overflow-x-auto pb-1 md:pb-0">
            {navItems.map((item) => {
              const active = activePage === item.key;
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => onNavigate(item.key)}
                  className={`flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm font-medium whitespace-nowrap transition cursor-pointer ${
                    active
                      ? 'bg-teal-400 text-slate-950 font-semibold'
                      : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                  }`}
                >
                  {item.icon}
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>
        </div>

        <button
          type="button"
          onClick={signOut}
          className="hidden md:flex items-center gap-2 px-3 py-2 rounded-lg text-sm text-slate-400 hover:bg-slate-800 hover:text-rose-400 transition cursor-pointer"
        >
          <LogOut size={18} />
          <span>Sair</span>
        </button>
      </aside>

      {/* Conteúdo Principal */}
      <main className="flex-1 p-4 md:p-8 max-w-7xl w-full mx-auto">{children}</main>
    </div>
  );
}