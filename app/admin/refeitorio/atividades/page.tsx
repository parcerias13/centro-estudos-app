'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Plus, Loader2, AlertTriangle, CalendarDays, MapPin, Clock, Users, ChevronRight, RefreshCw } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useStatusToast, StatusToast } from '@/lib/statusToast';
import { formatarMoeda } from '@/lib/moeda';
import { isoParaTexto } from '@/lib/CampoData';
import { getHojeLisboa } from '@/lib/dataLisboa';
import {
  listarAtividades, separarProximasEPassadas, estadoMostrado, horaCurta, anosRotulo,
  ROTULO_ESTADO_ATIVIDADE, type Atividade, type EstadoAtividade,
} from '@/lib/atividades';
import SeparadoresExtras from '../SeparadoresExtras';
import AtividadeForm from './AtividadeForm';

type Resumo = { inscritos: number; porResponder: number };

const COR_ESTADO: Record<EstadoAtividade, string> = {
  rascunho: 'bg-raised text-secondary',
  convite_enviado: 'bg-accent-soft text-accent',
  realizada: 'bg-info-bg text-info',
  cancelada: 'bg-danger-bg text-danger',
};

export default function AtividadesPage() {
  const router = useRouter();
  const { toast, showError } = useStatusToast();
  const [lista, setLista] = useState<Atividade[]>([]);
  const [resumos, setResumos] = useState<Record<string, Resumo>>({});
  const [papel, setPapel] = useState<string | null>(null);
  const [aCarregar, setACarregar] = useState(true);
  const [erro, setErro] = useState<string | null>(null);
  const [novaAberta, setNovaAberta] = useState(false);

  const carregar = useCallback(async () => {
    try {
      const { data: { user } } = await supabase.auth.getUser();
      setPapel(user?.app_metadata?.role?.toLowerCase() ?? null);
      const [atividades, inscr] = await Promise.all([
        listarAtividades(),
        supabase.from('atividades_inscricoes').select('atividade_id, estado'),
      ]);
      if (inscr.error) throw inscr.error;
      const r: Record<string, Resumo> = {};
      for (const i of (inscr.data ?? []) as { atividade_id: string; estado: string }[]) {
        const x = (r[i.atividade_id] ??= { inscritos: 0, porResponder: 0 });
        if (i.estado === 'inscrito') x.inscritos += 1;
        if (i.estado === 'pendente') x.porResponder += 1;
      }
      setLista(atividades);
      setResumos(r);
      setErro(null);
    } catch (e: any) {
      const msg = 'Não foi possível carregar as atividades. Tenta atualizar a página.';
      setErro(msg);
      showError(msg);
    } finally {
      setACarregar(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => { carregar(); }, [carregar]);

  const hoje = getHojeLisboa();
  const { proximas, passadas } = useMemo(() => separarProximasEPassadas(lista, hoje), [lista, hoje]);
  const direcao = papel === 'admin' || papel === 'secretaria';

  if (aCarregar) {
    return <div className="min-h-screen bg-page flex items-center justify-center"><Loader2 className="animate-spin text-accent" aria-label="A carregar" /></div>;
  }

  const cartao = (a: Atividade) => {
    const estado = estadoMostrado(a, hoje);
    const r = resumos[a.id];
    return (
      <li key={a.id}>
        <Link
          href={`/admin/refeitorio/atividades/${a.id}`}
          data-testid="atividade-cartao"
          className="block bg-surface border border-border rounded-[10px] p-4 md:p-5 hover:bg-raised transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h3 className="font-semibold text-[16px] break-words">{a.nome}</h3>
              <p className="text-[14px] text-secondary mt-1 flex flex-wrap items-center gap-x-4 gap-y-1">
                <span className="inline-flex items-center gap-1.5"><CalendarDays size={14} aria-hidden="true" /> {isoParaTexto(a.dia)}</span>
                <span className="inline-flex items-center gap-1.5"><Clock size={14} aria-hidden="true" /> {horaCurta(a.hora_saida)}–{horaCurta(a.hora_regresso)}</span>
                <span className="inline-flex items-center gap-1.5"><MapPin size={14} aria-hidden="true" /> {a.local}</span>
              </p>
              <p className="text-[14px] text-secondary mt-1">
                {anosRotulo(a.anos)}
                {direcao && <> · {Number(a.preco) > 0 ? formatarMoeda(a.preco) : 'Gratuita'}</>}
                {a.vagas != null && <> · {a.vagas} vagas</>}
              </p>
            </div>
            <div className="flex flex-col items-end gap-2 shrink-0">
              <span data-testid="atividade-estado" className={`px-2 py-0.5 rounded-md text-xs font-medium ${COR_ESTADO[estado]}`}>{ROTULO_ESTADO_ATIVIDADE[estado]}</span>
              <ChevronRight size={18} className="text-secondary" aria-hidden="true" />
            </div>
          </div>
          {a.estado !== 'rascunho' && a.estado !== 'cancelada' && r && (
            <p className="text-[14px] text-secondary mt-3 inline-flex items-center gap-1.5">
              <Users size={14} aria-hidden="true" /> {r.inscritos} {r.inscritos === 1 ? 'inscrito' : 'inscritos'} · {r.porResponder} por responder
            </p>
          )}
        </Link>
      </li>
    );
  };

  return (
    <main className="min-h-screen bg-page p-5 md:px-12 md:py-10 text-primary">
      <header className="mb-6 flex flex-col sm:flex-row sm:justify-between sm:items-end gap-4">
        <div>
          <h1 className="font-serif font-semibold text-[30px] md:text-4xl tracking-[-0.015em] leading-[1.1]">Extras do dia</h1>
          <p className="text-secondary text-sm mt-1.5">Passeios, idas ao cinema e visitas, com inscrição e autorização das famílias</p>
        </div>
        <div className="flex items-center gap-3">
          {direcao && (
            <button
              type="button"
              data-testid="nova-atividade"
              onClick={() => setNovaAberta(true)}
              className="min-h-11 flex items-center gap-2 px-5 bg-accent text-on-accent rounded-lg hover:bg-accent-hover transition-colors duration-150 text-sm font-medium"
            >
              <Plus size={16} aria-hidden="true" /> Nova atividade
            </button>
          )}
          <button type="button" onClick={carregar} aria-label="Atualizar" className="min-h-11 min-w-11 flex items-center justify-center bg-surface rounded-lg border border-field-border hover:bg-raised transition-colors duration-150">
            <RefreshCw size={18} aria-hidden="true" />
          </button>
        </div>
      </header>

      <SeparadoresExtras ativo="atividades" />

      <div className="space-y-8 max-w-5xl">
        {erro && (
          <div role="alert" className="flex items-start gap-3 p-4 rounded-[10px] bg-danger-bg text-danger text-sm">
            <AlertTriangle size={18} className="shrink-0 mt-0.5" /> <span>{erro}</span>
          </div>
        )}

        <section aria-labelledby="proximas-titulo" className="space-y-3">
          <h2 id="proximas-titulo" className="font-serif font-semibold text-[21px]">Próximas</h2>
          {proximas.length === 0 ? (
            <p data-testid="sem-proximas" className="bg-surface border border-border rounded-[10px] py-10 px-6 text-center text-secondary text-sm">
              Não há atividades marcadas.{direcao ? ' Cria uma com «Nova atividade».' : ''}
            </p>
          ) : (
            <ul className="space-y-3">{proximas.map(cartao)}</ul>
          )}
        </section>

        {passadas.length > 0 && (
          <section aria-labelledby="passadas-titulo" className="space-y-3">
            <h2 id="passadas-titulo" className="font-serif font-semibold text-[21px]">Passadas</h2>
            <ul className="space-y-3">{passadas.map(cartao)}</ul>
          </section>
        )}
      </div>

      {novaAberta && (
        <AtividadeForm
          onFechar={() => setNovaAberta(false)}
          onGuardada={(id) => { setNovaAberta(false); router.push(`/admin/refeitorio/atividades/${id}`); }}
          showError={showError}
        />
      )}
      <StatusToast toast={toast} />
    </main>
  );
}
