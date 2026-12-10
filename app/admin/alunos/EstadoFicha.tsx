'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Link2, Loader2 } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { dataLisboaDe } from '@/lib/dataLisboa';
import PedirFichaModal from './PedirFichaModal';

const fmt = (iso: string) => dataLisboaDe(iso).split('-').reverse().join('/');

type Convite = { id: string; criado_em: string; expira_em: string; usado_em: string | null; cancelado_em: string | null };
type Pedido = { id: string; estado: 'pendente' | 'aprovado' | 'recusado'; submetido_em: string };

// Estado do pedido de ficha na ficha do aluno. Só direção e secretaria (o professor nem a vê).
export default function EstadoFicha({ aluno, onErro, onSucesso }: {
  aluno: { id: string; nome: string };
  onErro: (m: string) => void;
  onSucesso: (m: string) => void;
}) {
  const [convite, setConvite] = useState<Convite | null>(null);
  const [pedido, setPedido] = useState<Pedido | null>(null);
  const [carregado, setCarregado] = useState(false);
  const [modal, setModal] = useState(false);
  const [aCancelar, setACancelar] = useState(false);

  // Instante da última leitura: serve para saber se o link expirou (não decide dia nem mês).
  const [agoraMs, setAgoraMs] = useState(0);
  const [recarga, setRecarga] = useState(0);
  const carregar = () => setRecarga((n) => n + 1);

  useEffect(() => {
    let vivo = true;
    (async () => {
      const [{ data: c }, { data: p }] = await Promise.all([
        supabase.from('fichas_convites').select('id, criado_em, expira_em, usado_em, cancelado_em').eq('aluno_id', aluno.id).order('criado_em', { ascending: false }).limit(1),
        supabase.from('fichas_pedidos').select('id, estado, submetido_em').eq('aluno_id', aluno.id).order('submetido_em', { ascending: false }).limit(1),
      ]);
      if (!vivo) return;
      setConvite((c?.[0] as Convite) ?? null);
      setPedido((p?.[0] as Pedido) ?? null);
      setAgoraMs(Date.now());
      setCarregado(true);
    })();
    return () => { vivo = false; };
  }, [aluno.id, recarga]);

  const cancelar = async () => {
    setACancelar(true);
    try {
      const res = await fetch('/api/admin/fichas/convite/cancelar', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ aluno_id: aluno.id }),
      });
      const corpo = await res.json().catch(() => ({}));
      if (res.ok) { onSucesso('Link cancelado.'); carregar(); }
      else onErro(corpo?.error || `Erro ao cancelar (${res.status}).`);
    } catch {
      onErro('Erro de rede ao cancelar o link.');
    } finally {
      setACancelar(false);
    }
  };

  const ativo = !!convite && !convite.usado_em && !convite.cancelado_em && new Date(convite.expira_em).getTime() > agoraMs;

  let estado = 'Ainda não foi pedido.';
  if (pedido?.estado === 'pendente') estado = `Preenchido pelos pais em ${fmt(pedido.submetido_em)}. À espera de revisão.`;
  else if (ativo && convite) estado = `Link enviado em ${fmt(convite.criado_em)}, expira em ${fmt(convite.expira_em)}.`;
  else if (convite && !convite.usado_em && !convite.cancelado_em) estado = `O link expirou em ${fmt(convite.expira_em)}.`;
  else if (convite?.cancelado_em) estado = `Link cancelado em ${fmt(convite.cancelado_em)}.`;
  else if (pedido?.estado === 'aprovado') estado = `Última ficha aprovada (enviada em ${fmt(pedido.submetido_em)}).`;
  else if (pedido?.estado === 'recusado') estado = `Última ficha recusada (enviada em ${fmt(pedido.submetido_em)}).`;

  return (
    <section data-testid="estado-ficha" className="bg-surface border border-border rounded-3xl p-5 mb-8 shadow-sm">
      <h2 className="text-sm font-black uppercase text-accent tracking-widest mb-3 flex items-center gap-2"><Link2 size={16} /> Ficha pelos pais</h2>
      {!carregado ? <Loader2 className="animate-spin text-muted" size={18} /> : (
        <>
          <p className="text-sm text-secondary mb-3">{estado}</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => setModal(true)} className="min-h-11 px-4 rounded-xl bg-accent hover:bg-accent-hover text-on-accent font-black text-xs">
              Pedir aos pais para completar a ficha
            </button>
            {ativo && (
              <button type="button" onClick={cancelar} disabled={aCancelar} className="min-h-11 px-4 rounded-xl border border-border bg-raised text-primary font-black text-xs disabled:opacity-60">
                {aCancelar ? 'A cancelar…' : 'Cancelar link'}
              </button>
            )}
            {pedido?.estado === 'pendente' && (
              <Link href="/admin/pedidos?separador=fichas" className="min-h-11 px-4 rounded-xl border border-border bg-raised text-primary font-black text-xs flex items-center">Rever agora</Link>
            )}
          </div>
        </>
      )}
      {modal && (
        <PedirFichaModal aluno={aluno} onClose={() => { setModal(false); carregar(); }} onConcluido={carregar} onErro={onErro} onSucesso={onSucesso} />
      )}
    </section>
  );
}
