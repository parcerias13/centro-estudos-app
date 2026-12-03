'use client';

import { Suspense, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { useRouter, useSearchParams } from 'next/navigation';
import { useStatusToast, StatusToast } from '@/lib/statusToast';
import { Lock, Mail, ArrowRight, Loader2 } from 'lucide-react';
import { RECUPERAR_POR_EMAIL_ATIVO } from '@/lib/features';
import { identificadorParaEmailLogin } from '@/lib/username';
import { MSG_CONTA_DESATIVADA } from '@/lib/estadoAluno';

// Mesmos três roles que o middleware reconhece (middleware.ts). Se o
// app_metadata.role da conta não for nenhum destes, o middleware devolve
// qualquer /admin/* para /login em silêncio — validamos aqui antes de
// tentar navegar, para não deixar o botão preso a girar sem explicação.
const ROLES_RECONHECIDOS = ['admin', 'professor', 'secretaria'];

// Mostrado quando o middleware tirou da sessão um aluno desativado/apagado.
function AvisoContaDesativada() {
  const params = useSearchParams();
  if (params.get('conta') !== 'desativada') return null;
  return <p role="alert" className="mb-4 text-center text-sm font-bold text-secondary bg-raised border border-border rounded-xl px-4 py-3">{MSG_CONTA_DESATIVADA}</p>;
}

export default function LoginPage() {
  const { toast, showError } = useStatusToast();
  const [identificador, setIdentificador] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);
  const router = useRouter();

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setLoginError(null);

    // Alunos/famílias entram com um nome de utilizador (sem "@"), nunca com
    // email — ganha o sufixo de fachada antes de chegar ao Auth. Staff
    // continua a escrever o email completo, sem alteração de comportamento.
    const email = identificadorParaEmailLogin(identificador);

    // 1. Tentar Autenticação (Verificar se a password está correta)
    const { data: { user }, error } = await supabase.auth.signInWithPassword({
      email,
      password,
    });

    if (error) {
      // Conta bloqueada no Auth (aluno desativado/apagado).
      if (error.code === 'user_banned' || /banned/i.test(error.message)) {
        setLoginError(MSG_CONTA_DESATIVADA);
        setLoading(false);
        return;
      }
      setLoginError('Credenciais inválidas. Verifica o utilizador/email e a password.');
      setLoading(false);
      return;
    }

    // 2. SUCESSO! Agora verificamos QUEM É (Staff vs Aluno)
    const { data: staffMember } = await supabase
      .from('staff')
      .select('*')
      .eq('email', email)
      .maybeSingle();

    if (staffMember) {
      const role = user?.app_metadata?.role?.toLowerCase();
      if (!role || !ROLES_RECONHECIDOS.includes(role)) {
        showError('Esta conta não tem permissões configuradas corretamente. Contacta o administrador.');
        setLoading(false);
        return;
      }
      // Se encontrou na tabela staff -> Redireciona para o Backoffice
      router.push('/admin');
    } else {
      // Aluno: confirma que a conta não foi desativada/apagada (além do ban).
      const { data: estado } = await supabase
        .from('alunos')
        .select('ativo, apagado_em')
        .eq('id', user?.id ?? '')
        .maybeSingle();
      if (estado && (estado.ativo === false || estado.apagado_em)) {
        await supabase.auth.signOut();
        setLoginError(MSG_CONTA_DESATIVADA);
        setLoading(false);
        return;
      }
      router.push('/');
    }

    router.refresh();
    setLoading(false);
  };

  return (
    <main className="min-h-screen bg-page text-primary flex items-center justify-center p-6 relative overflow-hidden">
      
      {/* Fundo Decorativo */}
      <div className="absolute top-0 left-0 w-full h-1 bg-linear-to-r from-blue-600 via-purple-600 to-pink-600"></div>
      <div suppressHydrationWarning={true}></div>
      <div className="absolute -top-20 -left-20 w-64 h-64 bg-accent-soft rounded-full blur-3xl pointer-events-none"></div>
      <div className="absolute -bottom-20 -right-20 w-64 h-64 bg-purple-600/20 rounded-full blur-3xl pointer-events-none"></div>

      <div className="w-full max-w-sm bg-surface backdrop-blur-md border border-border p-8 rounded-3xl shadow-2xl relative">
        
        {/* ÍCONE */}
        <div className="flex justify-center mb-8">
          <div className="bg-raised p-4 rounded-2xl shadow-lg border border-border">
            <Lock size={32} className="text-accent" />
          </div>
        </div>

        <div className="text-center mb-8">
          <h1 className="text-2xl font-black text-primary mb-2">Acesso Reservado</h1>
          <p className="text-secondary text-sm">Insere as tuas credenciais para entrar.</p>
        </div>

        <Suspense fallback={null}><AvisoContaDesativada /></Suspense>

        <form onSubmit={handleLogin} className="space-y-4">
          <div className="space-y-2">
            <label className="text-xs font-bold text-muted uppercase ml-1">Email ou nome de utilizador</label>
            <div className="relative">
              <Mail className="absolute left-4 top-3.5 text-muted" size={18} />
              <input
                type="text"
                name="identificador"
                required
                autoComplete="username"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                value={identificador}
                onChange={(e) => setIdentificador(e.target.value)}
                placeholder="maria.costa ou exemplo@centro.pt"
                className="w-full bg-page border border-border focus:border-accent text-primary pl-12 pr-4 py-3 rounded-xl outline-none transition-all"
              />
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex justify-between items-center px-1">
                <label className="text-xs font-bold text-muted uppercase">Password</label>
                
                {/* SOLUÇÃO BULLETPROOF: Botão em vez de Link para evitar conflitos com o Form */}
                <button 
                  type="button" 
                  onClick={(e) => {
                    e.preventDefault();
                    router.push('/recuperar');
                  }}
                  className="text-xs font-bold text-accent hover:text-accent hover:underline transition-colors cursor-pointer bg-transparent border-none p-0"
                >
                    {RECUPERAR_POR_EMAIL_ATIVO ? 'Esqueci-me da password' : 'Peça ao centro que reponha a sua palavra-passe'}
                </button>
            </div>
            <input
              type="password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              className="w-full bg-page border border-border focus:border-accent text-primary px-4 py-3 rounded-xl outline-none transition-all font-mono"
            />
          </div>

          {loginError && (
            <p className="text-danger text-xs font-bold bg-danger-bg border border-danger/20 px-4 py-3 rounded-xl">
              {loginError}
            </p>
          )}
          <button
            type="submit"
            disabled={loading}
            className="w-full bg-accent hover:bg-accent-hover text-on-accent font-bold py-4 rounded-xl flex items-center justify-center gap-2 mt-6 transition-all active:scale-95 shadow-lg shadow-accent/20"
          >
            {loading ? <Loader2 className="animate-spin" /> : <>Entrar <ArrowRight size={18} /></>}
          </button>
        </form>

        <p className="text-center mt-8 text-xs text-muted">
          Problemas no acesso? Contacta a Secretaria.
        </p>
      </div>

      <StatusToast toast={toast} />
    </main>
  );
}