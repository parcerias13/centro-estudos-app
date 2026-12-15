'use client';

import { Suspense, useEffect, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { Loader2 } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { contarNotasPendentes } from '@/lib/notas';
import { subscreverNotasConfirmadas } from '@/lib/eventoNotasAdmin';
import AgendaConteudo from './Agenda';
import NotasConteudo from './Notas';

type Separador = 'agenda' | 'notas';

function AgendaENotasConteudo() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();

  const [role, setRole] = useState<string | null>(null);
  const [centroId, setCentroId] = useState<string | null>(null);
  const [pronto, setPronto] = useState(false);
  const [nNotas, setNNotas] = useState(0);

  useEffect(() => {
    supabase.auth.getUser().then(({ data: { user } }) => {
      setRole(user?.app_metadata?.role?.toLowerCase() ?? null);
      setCentroId(user?.app_metadata?.centro_id ?? null);
      setPronto(true);
    });
  }, []);

  const ativo: Separador = params.get('separador') === 'notas' ? 'notas' : 'agenda';

  // Contador de notas por confirmar: só quem pode confirmar (admin, professor),
  // tal como o selo do menu lateral.
  useEffect(() => {
    if ((role !== 'admin' && role !== 'professor') || !centroId) return;
    let vivo = true;
    const carregar = async () => {
      const n = await contarNotasPendentes(supabase, centroId);
      if (vivo) setNNotas(n);
    };
    void carregar();
    const cancelar = subscreverNotasConfirmadas(() => { void carregar(); });
    return () => { vivo = false; cancelar(); };
  }, [role, centroId]);

  const escolher = (s: Separador) => {
    router.replace(`${pathname}?separador=${s}`, { scroll: false });
  };

  if (!pronto) {
    return <div className="min-h-[60vh] flex items-center justify-center"><Loader2 className="animate-spin text-accent" aria-label="A carregar" /></div>;
  }

  const separadores: { id: Separador; nome: string; n: number }[] = [
    { id: 'agenda', nome: 'Agenda', n: 0 },
    { id: 'notas', nome: 'Notas', n: nNotas },
  ];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-primary font-serif font-semibold text-[30px] md:text-4xl tracking-[-0.015em] leading-[1.1]">Agenda e notas</h1>
        <p className="text-secondary text-sm mt-1.5">{nNotas > 0 ? `${nNotas} ${nNotas === 1 ? 'nota por confirmar' : 'notas por confirmar'}` : 'Testes marcados e notas dos alunos'}</p>
      </div>

      <div role="tablist" aria-label="Agenda e notas" className="flex items-center bg-page border border-border rounded-[10px] overflow-hidden p-1 w-fit">
        {separadores.map((s) => (
          <button
            key={s.id}
            role="tab"
            aria-selected={ativo === s.id}
            onClick={() => escolher(s.id)}
            className={`min-h-11 px-4 py-2 text-sm font-medium rounded-lg transition-colors duration-150 flex items-center gap-2 ${ativo === s.id ? 'bg-accent text-on-accent' : 'text-secondary hover:text-primary'}`}
          >
            {s.nome}
            {s.n > 0 && (
              <span data-testid={`contador-${s.id}`} className="bg-danger text-on-danger text-xs font-medium min-w-5 h-5 px-1.5 rounded-full flex items-center justify-center">{s.n}</span>
            )}
          </button>
        ))}
      </div>

      {ativo === 'notas' ? <NotasConteudo /> : <AgendaConteudo />}
    </div>
  );
}

export default function AgendaENotasPage() {
  return (
    <Suspense fallback={<div className="min-h-[60vh] flex items-center justify-center"><Loader2 className="animate-spin text-accent" aria-label="A carregar" /></div>}>
      <AgendaENotasConteudo />
    </Suspense>
  );
}
