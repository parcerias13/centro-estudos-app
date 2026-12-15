'use client';

import { Suspense, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { useRouter, useSearchParams } from 'next/navigation';
import { useStatusToast, StatusToast } from '@/lib/statusToast';
import { ArrowRight, Loader2 } from 'lucide-react';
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
  return <p role="alert" className="mb-4 text-center text-sm font-semibold text-secondary bg-raised border border-border rounded-[10px] px-4 py-3">{MSG_CONTA_DESATIVADA}</p>;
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
    <main className="min-h-screen bg-page text-primary flex items-center justify-center px-6 py-10">
      <div suppressHydrationWarning={true}></div>

      <div className="w-full max-w-[380px] flex flex-col gap-7">
        <div className="flex flex-col gap-2.5">
          <span className="font-serif font-semibold text-[22px] text-accent">StudyCloud</span>
          <h1 className="text-[30px] md:text-[34px] text-primary">Entrar</h1>
          <p className="text-[15px] leading-normal text-secondary">Usa o email ou o nome de utilizador que o teu centro te deu.</p>
        </div>

        <Suspense fallback={null}><AvisoContaDesativada /></Suspense>

        <form onSubmit={handleLogin} className="flex flex-col gap-[18px]">
          <div className="flex flex-col gap-1.5">
            <label htmlFor="identificador" className="text-sm font-medium text-primary">Email ou nome de utilizador</label>
            <input
              id="identificador"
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
              className="w-full h-[46px] bg-surface border border-field-border focus:border-accent text-primary px-3.5 text-[15px] rounded-lg transition-colors duration-150"
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor="palavra-passe" className="text-sm font-medium text-primary">Palavra-passe</label>
            <input
              id="palavra-passe"
              type="password"
              name="password"
              required
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              className="w-full h-[46px] bg-surface border border-field-border focus:border-accent text-primary px-3.5 text-[15px] rounded-lg transition-colors duration-150"
            />
            {/* SOLUÇÃO BULLETPROOF: Botão em vez de Link para evitar conflitos com o Form */}
            <button
              type="button"
              onClick={(e) => {
                e.preventDefault();
                router.push('/recuperar');
              }}
              className="self-start min-h-8 text-[13px] text-accent hover:text-accent-hover hover:underline transition-colors duration-150 cursor-pointer bg-transparent border-none p-0 text-left"
            >
              {RECUPERAR_POR_EMAIL_ATIVO ? 'Esqueci-me da password' : 'Peça ao centro que reponha a sua palavra-passe'}
            </button>
          </div>

          {loginError && (
            <p role="alert" className="text-danger text-[13px] bg-danger-bg border border-danger/20 px-4 py-3 rounded-lg">
              {loginError}
            </p>
          )}
          <button
            type="submit"
            disabled={loading}
            className="w-full h-12 bg-accent hover:bg-accent-hover disabled:opacity-60 text-on-accent text-[15px] font-semibold rounded-lg flex items-center justify-center gap-2 transition-colors duration-150"
          >
            {loading ? <Loader2 className="animate-spin" aria-hidden="true" /> : <>Entrar <ArrowRight size={18} aria-hidden="true" /></>}
          </button>
        </form>

        <p className="text-[13px] text-secondary">
          Problemas no acesso? Contacta a Secretaria.
        </p>
      </div>

      <StatusToast toast={toast} />
    </main>
  );
}
