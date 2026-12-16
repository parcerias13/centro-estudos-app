'use client';

import { useState } from 'react';
import { supabase } from '@/lib/supabase';
import Link from 'next/link';
import { ArrowLeft, Mail, Loader2, CheckCircle, KeyRound } from 'lucide-react';
import { RECUPERAR_POR_EMAIL_ATIVO } from '@/lib/features';

export default function RecoverPage() {
  const [email, setEmail] = useState('');
  const [loading, setLoading] = useState(false);
  const [success, setSuccess] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const handleRecover = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setErrorMsg('');

    const { error } = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: `${window.location.origin}/perfil`,
    });

    if (error) {
      setErrorMsg('Erro: ' + error.message);
      setLoading(false);
    } else {
      setSuccess(true);
      setLoading(false);
    }
  };

  return (
    <main className="min-h-screen bg-page text-primary flex items-center justify-center p-6 relative overflow-hidden">
      

      <div className="w-full max-w-sm bg-surface border border-border p-8 rounded-[10px] relative z-10">
        
        <Link href="/login" className="text-secondary hover:text-primary flex items-center gap-2 mb-6 text-sm font-semibold transition-colors w-fit">
          <ArrowLeft size={16} /> Voltar ao login
        </Link>

        {!RECUPERAR_POR_EMAIL_ATIVO ? (
          // Sem SMTP próprio, o email do Supabase do projeto nunca chega a
          // alunos/encarregados (só entrega a membros da equipa do projeto,
          // e está limitado a 2/hora) — nem se pede o email nem se chama o
          // Supabase Auth, para nunca repetir a falha silenciosa de antes.
          <div className="text-center py-8">
            <div className="bg-warning-bg text-warning w-16 h-16 rounded-full flex items-center justify-center mx-auto mb-4 border border-warning/20">
              <KeyRound size={32} />
            </div>
            <h1 className="mb-2 font-serif font-semibold text-[30px] md:text-4xl tracking-[-0.015em] leading-[1.1]">Recuperar conta</h1>
            <p className="text-secondary text-sm">Peça ao centro que reponha a sua palavra-passe.</p>
          </div>
        ) : success ? (
          <div className="text-center py-8">
            <div className="bg-success-bg text-success w-16 h-16 rounded-full flex items-center justify-center mx-auto mb-4 border border-success/20">
              <CheckCircle size={32} />
            </div>
            <h1 className="mb-2 font-serif font-semibold text-[30px] md:text-4xl tracking-[-0.015em] leading-[1.1]">Email enviado!</h1>
            <p className="text-secondary text-sm">
              Verifica a tua caixa de correio ({email}).<br/>
              Clica no link para entrares e criares uma nova password.
            </p>
          </div>
        ) : (
          <>
            <div className="mb-8">
              <div className="w-12 h-12 bg-warning-bg text-warning rounded-[10px] flex items-center justify-center mb-4 border border-warning/20">
                <KeyRound size={24} />
              </div>
              <h1 className="text-primary mb-2 font-serif font-semibold text-[30px] md:text-4xl tracking-[-0.015em] leading-[1.1]">Recuperar conta</h1>
              <p className="text-secondary text-sm">Insere o teu email para receberes um link de acesso de emergência.</p>
            </div>

            <form onSubmit={handleRecover} className="space-y-4">
              <div className="space-y-2">
                <label className="text-[13px] font-normal text-secondary ml-1">Email do aluno</label>
                <div className="relative">
                  <Mail className="absolute left-4 top-1/2 -translate-y-1/2 text-secondary" size={18} />
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="aluno@exemplo.pt"
                    className="w-full bg-surface border border-field-border focus:border-warning text-primary pl-12 pr-4 py-4 rounded-lg transition-colors duration-150"
                  />
                </div>
              </div>

              {errorMsg && (
                <div className="bg-danger-bg border border-danger/20 text-danger text-xs p-4 rounded-[10px] text-center font-semibold">
                  {errorMsg}
                </div>
              )}

              <button
                type="submit"
                disabled={loading}
                className="w-full bg-accent hover:bg-accent-hover text-on-accent font-medium py-4 rounded-lg flex items-center justify-center gap-2 mt-6 transition-colors duration-150 disabled:opacity-50"
              >
                {loading ? <Loader2 className="animate-spin" /> : 'Enviar link de recuperação'}
              </button>
            </form>
          </>
        )}
      </div>
    </main>
  );
}