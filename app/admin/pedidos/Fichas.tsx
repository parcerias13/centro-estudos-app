'use client';

import { useEffect, useRef, useState } from 'react';
import { Loader2, Check, X } from 'lucide-react';
import { useStatusToast, StatusToast } from '@/lib/statusToast';
import { dataLisboaDe, horaLisboaDe } from '@/lib/dataLisboa';
import { EVENTO_FICHAS_REVISTAS } from '@/lib/ficha/eventos';

type Dados = Record<string, string | boolean | null | undefined>;
type Pedido = {
  id: string;
  aluno_id: string;
  aluno_nome: string;
  submetido_em: string;
  dados: Dados;
  atual: Dados;
};

const CAMPOS: { k: string; rotulo: string; tipo: 'text' | 'email' | 'tel' | 'date' | 'bool' }[] = [
  { k: 'email_encarregado', rotulo: 'Email do encarregado', tipo: 'email' },
  { k: 'telemovel_encarregado', rotulo: 'Telemóvel do encarregado', tipo: 'tel' },
  { k: 'telefone_encarregado', rotulo: 'Outro telefone', tipo: 'tel' },
  { k: 'nif_encarregado', rotulo: 'NIF do encarregado', tipo: 'text' },
  { k: 'morada_encarregado', rotulo: 'Morada para faturação', tipo: 'text' },
  { k: 'data_nascimento', rotulo: 'Data de nascimento', tipo: 'date' },
  { k: 'escola', rotulo: 'Escola', tipo: 'text' },
  { k: 'turma', rotulo: 'Turma', tipo: 'text' },
  { k: 'saida_autorizada', rotulo: 'Pode sair sozinho', tipo: 'bool' },
];

const vazio = (v: unknown) => v === null || v === undefined || v === '';
const mostrar = (v: unknown, tipo: string) => (vazio(v) ? '—' : tipo === 'bool' ? (v ? 'Sim' : 'Não') : String(v));

function CartaoPedido({ pedido, onFeito, showError, showSuccess }: {
  pedido: Pedido; onFeito: () => void; showError: (m: string) => void; showSuccess: (m: string) => void;
}) {
  const [edit, setEdit] = useState<Record<string, string>>({});
  const [erros, setErros] = useState<Record<string, string>>({});
  const [aRecusar, setARecusar] = useState(false);
  const [motivo, setMotivo] = useState('');
  const [aTrabalhar, setATrabalhar] = useState(false);

  const valorEnviado = (k: string) => (k in edit ? edit[k] : vazio(pedido.dados[k]) ? '' : String(pedido.dados[k]));

  const aprovar = async () => {
    setErros({});
    setATrabalhar(true);
    try {
      const correcoes: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(edit)) correcoes[k] = v;
      const res = await fetch(`/api/admin/fichas/${pedido.id}/aprovar`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ correcoes }),
      });
      const corpo = await res.json().catch(() => ({}));
      if (res.ok) { showSuccess('Ficha aprovada e atualizada.'); onFeito(); return; }
      if (corpo?.fieldErrors) setErros(corpo.fieldErrors);
      showError(corpo?.error || `Erro ao aprovar (${res.status}).`);
    } catch {
      showError('Erro de rede ao aprovar.');
    } finally {
      setATrabalhar(false);
    }
  };

  const recusar = async () => {
    if (motivo.trim() === '') { setErros({ motivo: 'Indica o motivo da recusa.' }); return; }
    setATrabalhar(true);
    try {
      const res = await fetch(`/api/admin/fichas/${pedido.id}/recusar`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ motivo }),
      });
      const corpo = await res.json().catch(() => ({}));
      if (res.ok) { showSuccess('Pedido recusado. A ficha não foi alterada.'); onFeito(); return; }
      if (corpo?.fieldErrors) setErros(corpo.fieldErrors);
      showError(corpo?.error || `Erro ao recusar (${res.status}).`);
    } catch {
      showError('Erro de rede ao recusar.');
    } finally {
      setATrabalhar(false);
    }
  };

  return (
    <article data-testid="pedido-ficha" className="p-4 md:p-6">
      <header className="flex flex-wrap items-baseline justify-between gap-2 mb-4">
        <h2 className="font-serif font-semibold text-[18px] text-primary break-words">{pedido.aluno_nome}</h2>
        <span className="text-[13px] text-secondary">Enviado em {dataLisboaDe(pedido.submetido_em).split('-').reverse().join('/')} às {horaLisboaDe(pedido.submetido_em)}</span>
      </header>

      <div className="hidden sm:grid grid-cols-[10rem_1fr_1fr] gap-x-4 text-[13px] text-secondary mb-1">
        <span />
        <span>Atual na ficha</span>
        <span>Enviado pelos pais</span>
      </div>
      <div className="space-y-3 sm:space-y-1">
        {CAMPOS.map((c) => {
          const enviado = valorEnviado(c.k);
          const preenchido = c.tipo === 'bool' ? !vazio(pedido.dados[c.k]) : enviado !== '';
          if (!preenchido && vazio(pedido.atual[c.k])) return null;
          const atualTxt = mostrar(pedido.atual[c.k], c.tipo);
          const enviadoTxt = c.tipo === 'bool' ? mostrar(pedido.dados[c.k], c.tipo) : enviado === '' ? '—' : enviado;
          const diferente = preenchido && enviadoTxt !== atualTxt;
          return (
            <div key={c.k} data-campo={c.k} data-diferente={diferente ? 'sim' : 'nao'} className="grid grid-cols-1 sm:grid-cols-[10rem_1fr_1fr] gap-x-4 gap-y-1 items-center">
              <span className="text-[13px] text-secondary">{c.rotulo}</span>
              <span className="text-sm text-secondary break-words">{atualTxt}</span>
              <div className={`rounded-lg ${diferente ? 'bg-warning-bg' : ''}`}>
                {c.tipo === 'bool' ? (
                  <span className="text-sm font-medium text-primary px-2 py-1 block">{enviadoTxt}</span>
                ) : (
                  <input
                    aria-label={`${c.rotulo} (enviado pelos pais)`}
                    type={c.tipo === 'date' ? 'date' : 'text'}
                    value={enviado}
                    onChange={(e) => setEdit((x) => ({ ...x, [c.k]: e.target.value }))}
                    className="w-full min-h-11 bg-surface border border-field-border px-3 rounded-lg text-[15px]"
                  />
                )}
                {erros[c.k] && <p className="text-danger text-[13px] px-2 pb-1">{erros[c.k]}</p>}
              </div>
            </div>
          );
        })}
      </div>
      <p className="text-[13px] text-secondary mt-3">Só os campos preenchidos passam para a ficha. Podes corrigir um campo antes de aprovar.</p>

      {aRecusar ? (
        <div className="mt-4 space-y-2">
          <label htmlFor={`motivo-${pedido.id}`} className="block text-sm font-medium text-secondary">Motivo da recusa (obrigatório)</label>
          <textarea id={`motivo-${pedido.id}`} value={motivo} maxLength={300} onChange={(e) => setMotivo(e.target.value)} rows={2} className="w-full bg-surface border border-field-border p-3 rounded-lg text-[15px]" />
          {erros.motivo && <p className="text-danger text-[13px]">{erros.motivo}</p>}
          <div className="flex gap-2">
            <button type="button" onClick={recusar} disabled={aTrabalhar} className="min-h-11 px-4 rounded-lg bg-danger text-on-danger font-medium text-sm disabled:opacity-60">Confirmar recusa</button>
            <button type="button" onClick={() => { setARecusar(false); setErros({}); }} className="min-h-11 px-4 rounded-lg border border-field-border text-primary font-medium text-sm">Voltar</button>
          </div>
        </div>
      ) : (
        <div className="mt-4 flex flex-wrap gap-2">
          <button type="button" onClick={aprovar} disabled={aTrabalhar} className="min-h-11 px-5 rounded-lg bg-accent hover:bg-accent-hover text-on-accent font-medium text-sm flex items-center gap-2 disabled:opacity-60">
            {aTrabalhar ? <Loader2 className="animate-spin" size={16} aria-hidden="true" /> : <Check size={16} aria-hidden="true" />} Aprovar
          </button>
          <button type="button" onClick={() => setARecusar(true)} disabled={aTrabalhar} className="min-h-11 px-5 rounded-lg border border-field-border bg-surface text-primary font-medium text-sm flex items-center gap-2 disabled:opacity-60">
            <X size={16} aria-hidden="true" /> Recusar
          </button>
        </div>
      )}
    </article>
  );
}

export default function PedidosFichas() {
  const { toast, showError, showSuccess } = useStatusToast();
  const [pedidos, setPedidos] = useState<Pedido[] | null>(null);

  const [recarga, setRecarga] = useState(0);
  const erroRef = useRef(showError);
  useEffect(() => { erroRef.current = showError; });

  useEffect(() => {
    let vivo = true;
    (async () => {
      try {
        const res = await fetch('/api/admin/fichas', { cache: 'no-store' });
        const corpo = await res.json().catch(() => ({}));
        if (!vivo) return;
        if (!res.ok) { setPedidos([]); erroRef.current(corpo?.error || `Erro ao carregar (${res.status}).`); return; }
        setPedidos(corpo.pedidos ?? []);
      } catch {
        if (!vivo) return;
        setPedidos([]);
        erroRef.current('Erro de rede ao carregar os pedidos.');
      }
    })();
    return () => { vivo = false; };
  }, [recarga]);

  const feito = () => {
    window.dispatchEvent(new Event(EVENTO_FICHAS_REVISTAS));
    setRecarga((n) => n + 1);
  };

  return (
    <div className="max-w-4xl">
      {pedidos === null ? (
        <Loader2 className="animate-spin text-secondary" size={24} aria-label="A carregar" />
      ) : pedidos.length === 0 ? (
        <div className="text-center py-14 px-6 bg-surface border border-border rounded-[10px]">
          <p className="text-secondary text-sm">Não há fichas por rever. Quando os pais enviarem uma ficha, aparece aqui.</p>
        </div>
      ) : (
        <div className="bg-surface border border-border rounded-[10px] divide-y divide-divider">
          {pedidos.map((p) => (
            <CartaoPedido key={p.id} pedido={p} onFeito={feito} showError={showError} showSuccess={showSuccess} />
          ))}
        </div>
      )}
      <StatusToast toast={toast} />
    </div>
  );
}
