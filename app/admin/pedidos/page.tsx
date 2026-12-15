'use client';

import { Suspense, useEffect, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { Loader2 } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { contarAlteracoesPorVer } from '@/lib/alteracoes';
import { contarFichasPorRever } from '@/lib/pedidos';
import { subscreverAlteracoesVistas } from '@/lib/eventoAlteracoesAdmin';
import { EVENTO_FICHAS_REVISTAS } from '@/lib/ficha/eventos';
import PedidosExplicacoes from './Explicacoes';
import PedidosFichas from './Fichas';

type Separador = 'explicacoes' | 'fichas';

function PedidosConteudo() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();

  const [role, setRole] = useState<string | null>(null);
  const [centroId, setCentroId] = useState<string | null>(null);
  const [pronto, setPronto] = useState(false);
  const [nExplicacoes, setNExplicacoes] = useState(0);
  const [nFichas, setNFichas] = useState(0);

  useEffect(() => {
    supabase.auth.getUser().then(({ data: { user } }) => {
      setRole(user?.app_metadata?.role?.toLowerCase() ?? null);
      setCentroId(user?.app_metadata?.centro_id ?? null);
      setPronto(true);
    });
  }, []);

  // Fichas: só direção e secretaria (o professor nem chega a esta página).
  const podeFichas = role === 'admin' || role === 'secretaria';
  const pedido = params.get('separador');
  const ativo: Separador = pedido === 'fichas' && podeFichas ? 'fichas' : 'explicacoes';

  useEffect(() => {
    if (!centroId) return;
    let vivo = true;
    const carregar = async () => {
      const [e, f] = await Promise.all([
        contarAlteracoesPorVer(supabase, centroId),
        podeFichas ? contarFichasPorRever(supabase, centroId) : Promise.resolve(0),
      ]);
      if (!vivo) return;
      setNExplicacoes(e);
      setNFichas(f);
    };
    void carregar();
    const cancelar = subscreverAlteracoesVistas(() => { void carregar(); });
    const aoRever = () => { void carregar(); };
    window.addEventListener(EVENTO_FICHAS_REVISTAS, aoRever);
    return () => {
      vivo = false;
      cancelar();
      window.removeEventListener(EVENTO_FICHAS_REVISTAS, aoRever);
    };
  }, [centroId, podeFichas]);

  const escolher = (s: Separador) => {
    router.replace(`${pathname}?separador=${s}`, { scroll: false });
  };

  if (!pronto) {
    return <div className="min-h-[60vh] flex items-center justify-center"><Loader2 className="animate-spin text-accent" aria-label="A carregar" /></div>;
  }

  const separadores: { id: Separador; nome: string; n: number }[] = [
    { id: 'explicacoes', nome: 'Explicações', n: nExplicacoes },
    ...(podeFichas ? [{ id: 'fichas' as const, nome: 'Fichas', n: nFichas }] : []),
  ];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-primary font-serif font-semibold text-[30px] md:text-4xl tracking-[-0.015em] leading-[1.1]">Pedidos</h1>
        <p className="text-secondary text-sm mt-1.5">{nExplicacoes + nFichas > 0 ? `${nExplicacoes + nFichas} ${nExplicacoes + nFichas === 1 ? 'pedido por ver' : 'pedidos por ver'}` : 'Nada por ver neste momento'}</p>
      </div>

      <div role="tablist" aria-label="Pedidos" className="flex items-center bg-page border border-border rounded-[10px] overflow-hidden p-1 w-fit">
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

      {ativo === 'fichas' ? <PedidosFichas /> : <PedidosExplicacoes />}
    </div>
  );
}

export default function PedidosPage() {
  return (
    <Suspense fallback={<div className="min-h-[60vh] flex items-center justify-center"><Loader2 className="animate-spin text-accent" aria-label="A carregar" /></div>}>
      <PedidosConteudo />
    </Suspense>
  );
}
