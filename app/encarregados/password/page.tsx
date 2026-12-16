'use client';

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { supabase } from '@/lib/supabase';
import { useStatusToast, StatusToast } from '@/lib/statusToast';
import { isUnlocked, touch, subscribe } from '@/lib/encarregadoUnlock';
import { ArrowLeft, Lock, KeyRound, Eye, EyeOff, Loader2, CheckCircle2 } from 'lucide-react';

export default function AlterarPasswordEncarregadoPage() {
  const router = useRouter();
  const { toast, showError, showSuccess } = useStatusToast();

  const [loading, setLoading] = useState(true);
  const [atual, setAtual] = useState('');
  const [nova, setNova] = useState('');
  const [repetirNova, setRepetirNova] = useState('');
  const [mostrarAtual, setMostrarAtual] = useState(false);
  const [mostrarNova, setMostrarNova] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [sucesso, setSucesso] = useState(false);

  useEffect(() => {
    (async () => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) { router.replace('/login'); return; }
      // Mesmo padrão das outras páginas da área: sem desbloqueio, volta ao
      // ecrã do código — nunca mostra este formulário sem isUnlocked().
      if (!isUnlocked(user.id)) { router.replace('/encarregados'); return; }
      setLoading(false);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Avisado por lock() (inatividade, logout, ou Bloquear noutra página) —
  // volta ao ecrã do código, tal como a página de alterar código.
  useEffect(() => {
    const cancelar = subscribe(() => { router.replace('/encarregados'); });
    return cancelar;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErro(null);

    if (!atual || !nova) {
      setErro('Preenche a palavra-passe atual e a nova.');
      return;
    }
    if (nova.length < 6) {
      setErro('A nova palavra-passe tem de ter pelo menos 6 caracteres.');
      return;
    }
    if (nova !== repetirNova) {
      setErro('As duas palavras-passe novas não coincidem.');
      return;
    }
    if (nova === atual) {
      setErro('A nova palavra-passe tem de ser diferente da atual.');
      return;
    }

    setEnviando(true);
    touch();
    try {
      const res = await fetch('/api/conta/alterar-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ atual, nova }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErro(body?.error || `Erro (${res.status}). Tenta novamente.`);
        return;
      }
      setSucesso(true);
      setAtual('');
      setNova('');
      setRepetirNova('');
      showSuccess('Palavra-passe alterada com sucesso.');
    } catch (err: any) {
      setErro(err?.message || 'Erro de rede. Tenta novamente.');
    } finally {
      setEnviando(false);
    }
  };

  if (loading) {
    return <div className="min-h-screen bg-page flex items-center justify-center"><Loader2 className="animate-spin text-accent" /></div>;
  }

  return (
    <main className="min-h-screen bg-page text-primary px-[18px] py-5 md:px-6 md:py-10 max-w-md mx-auto space-y-6 pb-20">
      <Link href="/encarregados" className="inline-flex items-center gap-2 min-h-11 text-secondary hover:text-primary transition-colors duration-150 rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">
        <ArrowLeft size={20} aria-hidden="true" /> <span className="text-[15px] font-medium">Voltar ao resumo</span>
      </Link>

      <div>
        <h1 className="flex items-center gap-2.5 font-serif font-semibold text-[30px] md:text-4xl tracking-[-0.015em] leading-[1.1]">
          <Lock className="text-accent" /> Alterar palavra-passe
        </h1>
        <p className="text-secondary text-[13px] font-normal mt-1">Área dos encarregados</p>
      </div>

      <p className="text-[14px] font-medium text-warning bg-warning-bg rounded-lg px-4 py-3">
        Esta palavra-passe também é a do seu educando: se a mudar, diga-lhe a nova.
      </p>

      <form onSubmit={handleSubmit} className="bg-surface border border-border rounded-[10px] p-6 space-y-4">
        <div className="space-y-1.5">
          <label htmlFor="pw-atual" className="block text-sm font-medium text-primary">Palavra-passe atual</label>
          <div className="relative">
            <input
              id="pw-atual"
              type={mostrarAtual ? 'text' : 'password'}
              value={atual}
              onChange={(e) => setAtual(e.target.value)}
              disabled={enviando}
              placeholder="A palavra-passe atual"
              className="w-full bg-surface border border-field-border text-primary min-h-12 px-3 pr-12 rounded-lg transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-50"
            />
            <button
              type="button"
              onClick={() => setMostrarAtual((v) => !v)}
              aria-label={mostrarAtual ? 'Esconder a palavra-passe' : 'Mostrar a palavra-passe'}
              className="absolute right-0 top-0 h-full min-w-11 flex items-center justify-center text-secondary hover:text-primary transition-colors duration-150 rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              {mostrarAtual ? <EyeOff size={18} /> : <Eye size={18} />}
            </button>
          </div>
        </div>

        <div className="space-y-1.5">
          <label htmlFor="pw-nova" className="block text-sm font-medium text-primary">Nova palavra-passe</label>
          <div className="relative">
            <input
              id="pw-nova"
              type={mostrarNova ? 'text' : 'password'}
              value={nova}
              onChange={(e) => setNova(e.target.value)}
              disabled={enviando}
              placeholder="Mínimo 6 caracteres"
              className="w-full bg-surface border border-field-border text-primary min-h-12 px-3 pr-12 rounded-lg transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-50"
            />
            <button
              type="button"
              onClick={() => setMostrarNova((v) => !v)}
              aria-label={mostrarNova ? 'Esconder a palavra-passe' : 'Mostrar a palavra-passe'}
              className="absolute right-0 top-0 h-full min-w-11 flex items-center justify-center text-secondary hover:text-primary transition-colors duration-150 rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              {mostrarNova ? <EyeOff size={18} /> : <Eye size={18} />}
            </button>
          </div>
        </div>

        <div className="space-y-1.5">
          <label htmlFor="pw-repetir" className="block text-sm font-medium text-primary">Repetir nova palavra-passe</label>
          <input
            id="pw-repetir"
            type={mostrarNova ? 'text' : 'password'}
            value={repetirNova}
            onChange={(e) => setRepetirNova(e.target.value)}
            disabled={enviando}
            placeholder="Repetir a nova palavra-passe"
            className="w-full bg-surface border border-field-border text-primary min-h-12 px-3 rounded-lg transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-50"
          />
        </div>

        {erro && <p role="alert" className="text-danger text-[14px] font-medium text-center">{erro}</p>}
        {sucesso && (
          <p className="text-success text-[14px] font-medium text-center flex items-center justify-center gap-1.5">
            <CheckCircle2 size={14} /> Palavra-passe alterada.
          </p>
        )}

        <button
          type="submit"
          disabled={enviando || !atual || !nova || !repetirNova}
          className="w-full min-h-12 bg-accent hover:bg-accent-hover text-on-accent rounded-lg font-medium flex items-center justify-center gap-2 transition-colors duration-150 disabled:opacity-50"
        >
          {enviando ? <Loader2 className="animate-spin" size={18} /> : <KeyRound size={18} />}
          Guardar nova palavra-passe
        </button>
      </form>

      <StatusToast toast={toast} />
    </main>
  );
}
