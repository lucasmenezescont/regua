import { useState, type FormEvent } from 'react';
import { supabase } from '../lib/supabase';

export function AuthForm() {
  const [isSignUp, setIsSignUp] = useState(false);
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [logoMissing, setLogoMissing] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const logoSrc = `${import.meta.env.BASE_URL}logo-regua.png`;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setMessage(null);
    setLoading(true);

    try {
      if (isSignUp) {
        const { error: signUpError } = await supabase.auth.signUp({
          email,
          password,
          options: {
            data: { full_name: fullName.trim() },
          },
        });
        if (signUpError) throw signUpError;
        setMessage(
          'Conta criada! Se a confirmação por e-mail estiver ativa, verifique sua caixa de entrada.'
        );
      } else {
        const { error: signInError } = await supabase.auth.signInWithPassword({
          email,
          password,
        });
        if (signInError) throw signInError;
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Erro ao autenticar.';
      setError(msg);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-slate-950 text-slate-100 p-4">
      <div className="w-full max-w-md bg-slate-900 border border-slate-800 rounded-2xl p-6 shadow-xl">
        <div className="mb-5">
          {!logoMissing ? (
            <img
              src={logoSrc}
              alt="Régua"
              onError={() => setLogoMissing(true)}
              className="h-10 w-auto object-contain mb-3"
            />
          ) : (
            <div className="flex items-center gap-2 mb-3">
              <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-teal-300 text-slate-950 font-black text-base">
                R
              </span>
              <span className="text-xl font-bold tracking-tight text-white">
                Ré<span className="text-teal-300">g</span>ua
              </span>
            </div>
          )}

          <h1 className="text-xl font-bold text-white">
            {isSignUp ? 'Criar conta na Régua' : 'Entrar na Régua'}
          </h1>
          <p className="text-sm text-slate-400 mt-0.5">
            {isSignUp
              ? 'Crie seu perfil para organizar orçamento, contas e lançamentos'
              : 'Acesse com seu e-mail e senha'}
          </p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          {isSignUp && (
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1">Nome</label>
              <input
                type="text"
                required
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                className="w-full rounded-lg bg-slate-800 border border-slate-700 px-3 py-2 text-sm text-white focus:outline-none focus:border-teal-400"
                placeholder="Seu nome"
              />
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1">E-mail</label>
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full rounded-lg bg-slate-800 border border-slate-700 px-3 py-2 text-sm text-white focus:outline-none focus:border-teal-400"
              placeholder="voce@email.com"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1">Senha</label>
            <input
              type="password"
              required
              minLength={6}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full rounded-lg bg-slate-800 border border-slate-700 px-3 py-2 text-sm text-white focus:outline-none focus:border-teal-400"
              placeholder="Mínimo 6 caracteres"
            />
          </div>

          {error && (
            <p className="text-xs text-rose-400 bg-rose-950/50 border border-rose-900/60 p-2.5 rounded-lg">
              {error}
            </p>
          )}
          {message && (
            <p className="text-xs text-teal-300 bg-teal-950/50 border border-teal-900/60 p-2.5 rounded-lg">
              {message}
            </p>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full bg-teal-400 hover:bg-teal-300 disabled:opacity-50 text-slate-950 font-semibold py-2.5 rounded-lg text-sm transition cursor-pointer"
          >
            {loading ? 'Aguarde...' : isSignUp ? 'Criar conta' : 'Entrar'}
          </button>
        </form>

        <button
          type="button"
          onClick={() => {
            setIsSignUp(!isSignUp);
            setError(null);
            setMessage(null);
          }}
          className="mt-4 w-full text-center text-xs text-slate-400 hover:text-slate-200 cursor-pointer"
        >
          {isSignUp ? 'Já tem conta? Fazer login' : 'Não tem conta? Cadastre-se'}
        </button>
      </div>
    </div>
  );
}