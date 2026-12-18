import { useEffect, useState, type FormEvent } from 'react';
import {
  User as UserIcon,
  Mail,
  KeyRound,
  ShieldAlert,
  Trash2,
  LogOut,
  CheckCircle2,
  AlertTriangle,
  Download,
  FileJson,
  FileSpreadsheet,
} from 'lucide-react';
import { supabase } from '../lib/supabase';
import { useAuth } from '../contexts/AuthContext';
import type { Account, Budget, Category, Transaction } from '../types/database';

function escapeCsvCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  const str = String(value);
  if (str.includes(';') || str.includes('"') || str.includes('\n') || str.includes('\r')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function buildCsvContent(headers: string[], rows: unknown[][]): string {
  const headerLine = headers.map(escapeCsvCell).join(';');
  const dataLines = rows.map((row) => row.map(escapeCsvCell).join(';'));
  return [headerLine, ...dataLines].join('\r\n');
}

function triggerDownload(filename: string, content: string, mimeType: string) {
  const blob = new Blob(['\uFEFF' + content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export function ProfilePage() {
  const { user, signOut } = useAuth();
  const today = new Date().toISOString().slice(0, 10);

  // Nome de exibição (public.profiles + user_metadata)
  const [fullName, setFullName] = useState('');
  const [savingName, setSavingName] = useState(false);

  // E-mail
  const [email, setEmail] = useState('');
  const [savingEmail, setSavingEmail] = useState(false);

  // Senha
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [savingPassword, setSavingPassword] = useState(false);

  // Outras sessões
  const [signingOutAll, setSigningOutAll] = useState(false);

  // Backup / Exportação
  const [exportingJson, setExportingJson] = useState(false);
  const [exportingCsv, setExportingCsv] = useState(false);

  // Limpar todos os dados
  const [clearConfirmOpen, setClearConfirmOpen] = useState(false);
  const [clearPhrase, setClearPhrase] = useState('');
  const [clearingData, setClearingData] = useState(false);

  // Excluir conta
  const [deleteAccountOpen, setDeleteAccountOpen] = useState(false);
  const [deletePhrase, setDeletePhrase] = useState('');
  const [deletingAccount, setDeletingAccount] = useState(false);

  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!user) return;
    setEmail(user.email ?? '');

    const metaName =
      typeof user.user_metadata?.full_name === 'string'
        ? user.user_metadata.full_name
        : '';
    setFullName(metaName);

    let active = true;
    supabase
      .from('profiles')
      .select('full_name')
      .eq('id', user.id)
      .maybeSingle()
      .then(({ data }) => {
        if (!active) return;
        if (data?.full_name) {
          setFullName(data.full_name);
        }
      });

    return () => {
      active = false;
    };
  }, [user]);

  const fetchAllUserRecords = async (userId: string) => {
    const [accRes, catRes, budRes, txRes] = await Promise.all([
      supabase.from('accounts').select('*').eq('user_id', userId).order('created_at', { ascending: true }),
      supabase.from('categories').select('*').eq('user_id', userId).order('name', { ascending: true }),
      supabase.from('budgets').select('*').eq('user_id', userId).order('year', { ascending: true }).order('month', { ascending: true }),
      supabase.from('transactions').select('*').eq('user_id', userId).order('transaction_date', { ascending: false }),
    ]);

    if (accRes.error || catRes.error || budRes.error || txRes.error) {
      throw new Error(
        accRes.error?.message ||
          catRes.error?.message ||
          budRes.error?.message ||
          txRes.error?.message ||
          'Erro ao buscar dados para exportação.'
      );
    }

    return {
      accounts: (accRes.data ?? []) as Account[],
      categories: (catRes.data ?? []) as Category[],
      budgets: (budRes.data ?? []) as Budget[],
      transactions: (txRes.data ?? []) as Transaction[],
    };
  };

  const handleExportJsonBackup = async () => {
    if (!user) return;
    setError(null);
    setFeedback(null);
    setExportingJson(true);

    try {
      const data = await fetchAllUserRecords(user.id);
      const payload = {
        app: 'regua',
        exportedAt: new Date().toISOString(),
        user: {
          id: user.id,
          email: user.email ?? null,
          fullName: fullName.trim() || null,
        },
        counts: {
          accounts: data.accounts.length,
          categories: data.categories.length,
          budgets: data.budgets.length,
          transactions: data.transactions.length,
        },
        ...data,
      };

      triggerDownload(
        `regua-backup-${today}.json`,
        JSON.stringify(payload, null, 2),
        'application/json;charset=utf-8;'
      );
      setFeedback(`Backup JSON (regua-backup-${today}.json) gerado com sucesso.`);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Erro ao exportar backup JSON.');
    } finally {
      setExportingJson(false);
    }
  };

  const handleExportCsvFiles = async () => {
    if (!user) return;
    setError(null);
    setFeedback(null);
    setExportingCsv(true);

    try {
      const { accounts, categories, budgets, transactions } = await fetchAllUserRecords(user.id);
      const accountById = new Map(accounts.map((a) => [a.id, a]));
      const categoryById = new Map(categories.map((c) => [c.id, c]));

      const accCsv = buildCsvContent(
        ['nome', 'tipo', 'saldo_inicial', 'data_base', 'dia_fechamento', 'dia_vencimento', 'ativa'],
        accounts.map((a) => [
          a.name,
          a.type,
          Number(a.initial_balance).toFixed(2),
          a.initial_balance_date,
          a.closing_day ?? '',
          a.due_day ?? '',
          a.is_active ? 'sim' : 'nao',
        ])
      );

      const catCsv = buildCsvContent(
        ['nome', 'tipo', 'classe', 'prioridade', 'cor', 'ativa'],
        categories.map((c) => [
          c.name,
          c.type === 'income' ? 'receita' : 'despesa',
          c.class_name ?? '',
          c.priority ?? '',
          c.color,
          c.is_active ? 'sim' : 'nao',
        ])
      );

      const budCsv = buildCsvContent(
        ['ano', 'mes', 'categoria', 'tipo', 'orcado_inicial', 'orcado_retificado', 'fornecedor', 'observacao'],
        budgets.map((b) => {
          const cat = categoryById.get(b.category_id);
          return [
            b.year,
            b.month,
            cat?.name ?? b.category_id,
            cat?.type === 'income' ? 'receita' : 'despesa',
            Number(b.initial_amount).toFixed(2),
            b.rectified_amount !== null && b.rectified_amount !== undefined
              ? Number(b.rectified_amount).toFixed(2)
              : '',
            b.counterparty ?? '',
            b.notes ?? '',
          ];
        })
      );

      const txCsv = buildCsvContent(
        [
          'tipo',
          'conta',
          'conta_destino',
          'categoria',
          'valor',
          'data_caixa',
          'data_competencia',
          'reembolso_previsto',
          'fornecedor',
          'descricao',
          'status',
        ],
        transactions.map((t) => {
          const acc = accountById.get(t.account_id);
          const toAcc = t.to_account_id ? accountById.get(t.to_account_id) : undefined;
          const cat = t.category_id ? categoryById.get(t.category_id) : undefined;
          const typeLabel =
            t.type === 'income'
              ? 'receita'
              : t.type === 'expense'
              ? 'despesa'
              : t.type === 'transfer'
              ? 'transferencia'
              : 'reembolso';

          return [
            typeLabel,
            acc?.name ?? t.account_id,
            toAcc?.name ?? '',
            cat?.name ?? '',
            Number(t.amount).toFixed(2),
            t.transaction_date,
            t.competence_date,
            Number(t.expected_reimbursement || 0).toFixed(2),
            t.counterparty ?? '',
            t.description ?? '',
            t.status === 'pending' ? 'pendente' : 'pago',
          ];
        })
      );

      triggerDownload(`regua-contas-${today}.csv`, accCsv, 'text/csv;charset=utf-8;');
      setTimeout(() => {
        triggerDownload(`regua-categorias-${today}.csv`, catCsv, 'text/csv;charset=utf-8;');
      }, 120);
      setTimeout(() => {
        triggerDownload(`regua-orcamento-${today}.csv`, budCsv, 'text/csv;charset=utf-8;');
      }, 240);
      setTimeout(() => {
        triggerDownload(`regua-lancamentos-${today}.csv`, txCsv, 'text/csv;charset=utf-8;');
      }, 360);

      setFeedback('Arquivos CSV (contas, categorias, orçamento e lançamentos) exportados.');
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Erro ao exportar CSVs.');
    } finally {
      setExportingCsv(false);
    }
  };

  const handleSaveName = async (e: FormEvent) => {
    e.preventDefault();
    if (!user) return;
    setError(null);
    setFeedback(null);

    const trimmed = fullName.trim();
    if (!trimmed) {
      setError('Informe um nome válido.');
      return;
    }

    setSavingName(true);

    const [profileRes, authRes] = await Promise.all([
      supabase
        .from('profiles')
        .upsert({ id: user.id, full_name: trimmed }, { onConflict: 'id' }),
      supabase.auth.updateUser({ data: { full_name: trimmed } }),
    ]);

    setSavingName(false);

    if (profileRes.error || authRes.error) {
      setError(profileRes.error?.message || authRes.error?.message || 'Erro ao atualizar nome.');
      return;
    }

    setFeedback('Nome do perfil atualizado com sucesso.');
  };

  const handleSaveEmail = async (e: FormEvent) => {
    e.preventDefault();
    if (!user) return;
    setError(null);
    setFeedback(null);

    const nextEmail = email.trim();
    if (!nextEmail) {
      setError('Informe um e-mail válido.');
      return;
    }
    if (nextEmail === user.email) {
      setFeedback('Este já é o e-mail atual da conta.');
      return;
    }

    setSavingEmail(true);
    const { error: updErr } = await supabase.auth.updateUser({ email: nextEmail });
    setSavingEmail(false);

    if (updErr) {
      setError(updErr.message);
      return;
    }

    setFeedback(
      'Solicitação de alteração de e-mail enviada. Se a confirmação por e-mail estiver ativa no Supabase, confirme o link enviado para concluir a troca.'
    );
  };

  const handleSavePassword = async (e: FormEvent) => {
    e.preventDefault();
    if (!user) return;
    setError(null);
    setFeedback(null);

    if (newPassword.length < 6) {
      setError('A nova senha deve ter pelo menos 6 caracteres.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('A confirmação de senha não confere.');
      return;
    }

    setSavingPassword(true);
    const { error: pwdErr } = await supabase.auth.updateUser({ password: newPassword });
    setSavingPassword(false);

    if (pwdErr) {
      setError(pwdErr.message);
      return;
    }

    setNewPassword('');
    setConfirmPassword('');
    setFeedback('Senha atualizada com sucesso.');
  };

  const handleSignOutOtherSessions = async () => {
    setError(null);
    setFeedback(null);
    setSigningOutAll(true);

    const { error: scopeErr } = await supabase.auth.signOut({ scope: 'others' });
    setSigningOutAll(false);

    if (scopeErr) {
      setError(scopeErr.message);
      return;
    }

    setFeedback('Outras sessões ativas foram encerradas.');
  };

  const deleteAllUserFinancialData = async (userId: string) => {
    const txDel = await supabase.from('transactions').delete().eq('user_id', userId);
    if (txDel.error) throw new Error(txDel.error.message);

    const budDel = await supabase.from('budgets').delete().eq('user_id', userId);
    if (budDel.error) throw new Error(budDel.error.message);

    const catDel = await supabase.from('categories').delete().eq('user_id', userId);
    if (catDel.error) throw new Error(catDel.error.message);

    const accDel = await supabase.from('accounts').delete().eq('user_id', userId);
    if (accDel.error) throw new Error(accDel.error.message);
  };

  const handleClearAllData = async () => {
    if (!user) return;
    setError(null);
    setFeedback(null);
    setClearingData(true);

    try {
      await deleteAllUserFinancialData(user.id);
      setClearPhrase('');
      setClearConfirmOpen(false);
      setFeedback(
        'Todos os seus lançamentos, orçamentos, categorias e contas foram apagados permanentemente.'
      );
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Erro ao limpar dados.');
    } finally {
      setClearingData(false);
    }
  };

  const handleDeleteAccount = async () => {
    if (!user) return;
    setError(null);
    setFeedback(null);
    setDeletingAccount(true);

    try {
      await deleteAllUserFinancialData(user.id);
      await supabase.from('profiles').delete().eq('id', user.id);

      const { error: fnError } = await supabase.functions.invoke('delete-user-account');

      await signOut();

      if (fnError) {
        console.warn('Edge Function delete-user-account não configurada:', fnError.message);
      }
    } catch (err: unknown) {
      setDeletingAccount(false);
      setError(err instanceof Error ? err.message : 'Erro ao excluir conta.');
    }
  };

  return (
    <div className="space-y-8">
      <div>
        <h2 className="text-2xl font-bold text-white">Meu Perfil e Autogestão</h2>
        <p className="text-sm text-slate-400">
          Gerencie seus dados de acesso, exporte backups, encerre sessões e controle ações irreversíveis da sua conta na Régua.
        </p>
      </div>

      {error && (
        <div className="bg-rose-950/60 border border-rose-800 text-rose-300 text-sm p-3 rounded-xl">
          {error}
        </div>
      )}

      {feedback && (
        <div className="bg-teal-950/60 border border-teal-800 text-teal-300 text-sm p-3 rounded-xl flex items-center gap-2">
          <CheckCircle2 size={16} className="shrink-0" />
          <span>{feedback}</span>
        </div>
      )}

      {/* DADOS DE PERFIL E ACESSO */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* NOME DE EXIBIÇÃO */}
        <form
          onSubmit={handleSaveName}
          className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-4"
        >
          <div className="flex items-center gap-2 text-white font-semibold">
            <UserIcon size={18} className="text-teal-300" />
            <h3>Nome de Exibição</h3>
          </div>

          <div>
            <label className="block text-xs text-slate-400 mb-1">Como você quer ser chamado</label>
            <input
              type="text"
              required
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              placeholder="Seu nome"
              className="w-full rounded-lg bg-slate-800 border border-slate-700 px-3 py-2 text-sm text-white focus:outline-none focus:border-teal-400"
            />
          </div>

          <button
            type="submit"
            disabled={savingName}
            className="inline-flex items-center justify-center bg-teal-400 hover:bg-teal-300 disabled:opacity-50 text-slate-950 text-sm font-semibold px-4 py-2 rounded-lg transition cursor-pointer"
          >
            {savingName ? 'Salvando...' : 'Salvar Nome'}
          </button>
        </form>

        {/* E-MAIL */}
        <form
          onSubmit={handleSaveEmail}
          className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-4"
        >
          <div className="flex items-center gap-2 text-white font-semibold">
            <Mail size={18} className="text-sky-400" />
            <h3>E-mail de Acesso</h3>
          </div>

          <div>
            <label className="block text-xs text-slate-400 mb-1">E-mail</label>
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full rounded-lg bg-slate-800 border border-slate-700 px-3 py-2 text-sm text-white focus:outline-none focus:border-teal-400"
            />
          </div>

          <button
            type="submit"
            disabled={savingEmail}
            className="inline-flex items-center justify-center bg-slate-800 hover:bg-slate-700 border border-slate-700 disabled:opacity-50 text-white text-sm font-medium px-4 py-2 rounded-lg transition cursor-pointer"
          >
            {savingEmail ? 'Atualizando...' : 'Atualizar E-mail'}
          </button>
        </form>

        {/* SENHA */}
        <form
          onSubmit={handleSavePassword}
          className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-4"
        >
          <div className="flex items-center gap-2 text-white font-semibold">
            <KeyRound size={18} className="text-teal-300" />
            <h3>Alterar Senha</h3>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-slate-400 mb-1">Nova Senha</label>
              <input
                type="password"
                required
                minLength={6}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="Mínimo 6 caracteres"
                className="w-full rounded-lg bg-slate-800 border border-slate-700 px-3 py-2 text-sm text-white focus:outline-none focus:border-teal-400"
              />
            </div>

            <div>
              <label className="block text-xs text-slate-400 mb-1">Confirmar Nova Senha</label>
              <input
                type="password"
                required
                minLength={6}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Repita a nova senha"
                className="w-full rounded-lg bg-slate-800 border border-slate-700 px-3 py-2 text-sm text-white focus:outline-none focus:border-teal-400"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={savingPassword}
            className="inline-flex items-center justify-center bg-teal-400 hover:bg-teal-300 disabled:opacity-50 text-slate-950 text-sm font-semibold px-4 py-2 rounded-lg transition cursor-pointer"
          >
            {savingPassword ? 'Alterando...' : 'Alterar Senha'}
          </button>
        </form>

        {/* SESSÕES */}
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 flex flex-col justify-between space-y-4">
          <div className="space-y-2">
            <div className="flex items-center gap-2 text-white font-semibold">
              <LogOut size={18} className="text-slate-300" />
              <h3>Sessões Ativas</h3>
            </div>
            <p className="text-xs text-slate-400">
              Caso tenha deixado sua conta aberta em outro navegador ou dispositivo, você pode encerrar as demais sessões.
            </p>
          </div>

          <div>
            <button
              type="button"
              disabled={signingOutAll}
              onClick={handleSignOutOtherSessions}
              className="inline-flex items-center justify-center bg-slate-800 hover:bg-slate-700 border border-slate-700 disabled:opacity-50 text-slate-200 text-sm font-medium px-4 py-2 rounded-lg transition cursor-pointer"
            >
              {signingOutAll ? 'Encerrando...' : 'Encerrar outras sessões'}
            </button>
          </div>
        </div>
      </section>

      {/* BACKUP E EXPORTAÇÃO DE DADOS */}
      <section className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-4">
        <div className="flex items-center gap-2 text-white font-semibold">
          <Download size={18} className="text-teal-300" />
          <h3>Backup e Exportação de Dados</h3>
        </div>
        <p className="text-xs text-slate-400">
          Baixe uma cópia dos seus dados antes de limpar a base ou excluir sua conta. O formato JSON preserva o pacote completo e os CSVs seguem o padrão compatível com planilha e importação.
        </p>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            disabled={exportingJson || exportingCsv}
            onClick={handleExportJsonBackup}
            className="inline-flex items-center gap-2 rounded-xl bg-teal-400 hover:bg-teal-300 disabled:opacity-50 px-4 py-2 text-xs font-semibold text-slate-950 transition cursor-pointer"
          >
            <FileJson size={15} />
            <span>{exportingJson ? 'Gerando JSON...' : 'Baixar Backup Completo (JSON)'}</span>
          </button>

          <button
            type="button"
            disabled={exportingJson || exportingCsv}
            onClick={handleExportCsvFiles}
            className="inline-flex items-center gap-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 disabled:opacity-50 px-4 py-2 text-xs font-medium text-slate-200 transition cursor-pointer"
          >
            <FileSpreadsheet size={15} className="text-sky-400" />
            <span>{exportingCsv ? 'Gerando CSVs...' : 'Exportar Planilhas (CSV)'}</span>
          </button>
        </div>
      </section>

      {/* ZONA DE PERIGO (IRREVERSÍVEL) */}
      <section className="bg-slate-900 border border-rose-900/60 rounded-2xl p-5 space-y-5">
        <div className="flex items-center gap-2 text-rose-400 font-semibold">
          <ShieldAlert size={19} />
          <h3>Zona de Perigo — Ações Irreversíveis</h3>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {/* LIMPAR TODOS OS DADOS */}
          <div className="rounded-xl bg-slate-950/70 border border-slate-800 p-4 space-y-3">
            <div>
              <h4 className="text-sm font-semibold text-white">Limpar todos os dados</h4>
              <p className="text-xs text-slate-400 mt-0.5">
                Apaga permanentemente todos os seus lançamentos, orçamentos, categorias e contas. Esta ação é{' '}
                <strong className="text-rose-400">irreversível</strong>, mas mantém seu login ativo.
              </p>
            </div>

            {!clearConfirmOpen ? (
              <button
                type="button"
                onClick={() => {
                  setDeleteAccountOpen(false);
                  setClearConfirmOpen(true);
                  setClearPhrase('');
                }}
                className="inline-flex items-center gap-1.5 rounded-lg bg-rose-950/80 hover:bg-rose-900 border border-rose-800 px-3.5 py-2 text-xs font-semibold text-rose-200 transition cursor-pointer"
              >
                <Trash2 size={14} />
                <span>Limpar todos os dados</span>
              </button>
            ) : (
              <div className="rounded-lg bg-rose-950/40 border border-rose-800/80 p-3 space-y-2.5">
                <div className="flex items-start gap-2 text-xs text-rose-200">
                  <AlertTriangle size={15} className="text-rose-400 shrink-0 mt-0.5" />
                  <span>
                    Atenção: isso não pode ser desfeito. Digite <strong>LIMPAR</strong> abaixo para confirmar:
                  </span>
                </div>
                <input
                  type="text"
                  value={clearPhrase}
                  onChange={(e) => setClearPhrase(e.target.value)}
                  placeholder="Digite LIMPAR"
                  className="w-full rounded-lg bg-slate-900 border border-rose-800 px-3 py-1.5 text-xs text-white"
                />
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={clearingData || clearPhrase.trim().toUpperCase() !== 'LIMPAR'}
                    onClick={handleClearAllData}
                    className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 disabled:opacity-40 text-white text-xs font-semibold cursor-pointer"
                  >
                    {clearingData ? 'Apagando...' : 'Confirmar limpeza definitiva'}
                  </button>
                  <button
                    type="button"
                    disabled={clearingData}
                    onClick={() => {
                      setClearConfirmOpen(false);
                      setClearPhrase('');
                    }}
                    className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs cursor-pointer"
                  >
                    Cancelar
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* EXCLUIR CONTA */}
          <div className="rounded-xl bg-slate-950/70 border border-slate-800 p-4 space-y-3">
            <div>
              <h4 className="text-sm font-semibold text-white">Excluir conta</h4>
              <p className="text-xs text-slate-400 mt-0.5">
                Remove seu perfil e todos os dados financeiros associados de forma{' '}
                <strong className="text-rose-400">irreversível</strong> e encerra sua sessão.
              </p>
            </div>

            {!deleteAccountOpen ? (
              <button
                type="button"
                onClick={() => {
                  setClearConfirmOpen(false);
                  setDeleteAccountOpen(true);
                  setDeletePhrase('');
                }}
                className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 px-3.5 py-2 text-xs font-semibold text-white transition cursor-pointer"
              >
                <Trash2 size={14} />
                <span>Excluir conta</span>
              </button>
            ) : (
              <div className="rounded-lg bg-rose-950/40 border border-rose-800/80 p-3 space-y-2.5">
                <div className="flex items-start gap-2 text-xs text-rose-200">
                  <AlertTriangle size={15} className="text-rose-400 shrink-0 mt-0.5" />
                  <span>
                    Esta ação é <strong>irreversível</strong>. Digite <strong>EXCLUIR</strong> para confirmar:
                  </span>
                </div>
                <input
                  type="text"
                  value={deletePhrase}
                  onChange={(e) => setDeletePhrase(e.target.value)}
                  placeholder="Digite EXCLUIR"
                  className="w-full rounded-lg bg-slate-900 border border-rose-800 px-3 py-1.5 text-xs text-white"
                />
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={deletingAccount || deletePhrase.trim().toUpperCase() !== 'EXCLUIR'}
                    onClick={handleDeleteAccount}
                    className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 disabled:opacity-40 text-white text-xs font-semibold cursor-pointer"
                  >
                    {deletingAccount ? 'Excluindo...' : 'Confirmar exclusão da conta'}
                  </button>
                  <button
                    type="button"
                    disabled={deletingAccount}
                    onClick={() => {
                      setDeleteAccountOpen(false);
                      setDeletePhrase('');
                    }}
                    className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs cursor-pointer"
                  >
                    Cancelar
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}