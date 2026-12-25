'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { LogOut, LogIn, MapPin, Clock, Bus, ChevronRight } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { getHojeLisboa, horaLisboaDe } from '@/lib/dataLisboa';
import {
  COLUNAS_ATIVIDADE, COLUNAS_INSCRICAO, contarInscricoes, horaCurta, situacaoMovimento, marcarMovimento, type Atividade, type Inscricao,
} from '@/lib/atividades';

type Bloco = { atividade: Atividade; inscricoes: Inscricao[] };

/**
 * «Hoje»: bloco das atividades do dia (convite enviado), com os inscritos e
 * «Saiu» / «Regressou» (um a um e «todos») e o selo de quantos estão fora do
 * centro. É independente das presenças e da mensalidade (decisão E.5).
 * Visível a direção, secretaria e professores; só aparece se há atividade hoje.
 */
export default function AtividadesHoje({ papel, showError, showSuccess }: {
  papel: string | null;
  showError: (m: string) => void;
  showSuccess: (m: string) => void;
}) {
  const [blocos, setBlocos] = useState<Bloco[]>([]);
  const [ocupado, setOcupado] = useState(false);
  const direcao = papel === 'admin' || papel === 'secretaria';

  const carregar = useCallback(async () => {
    const { data: ativ, error } = await supabase
      .from('atividades').select(COLUNAS_ATIVIDADE).eq('dia', getHojeLisboa()).eq('estado', 'convite_enviado').order('hora_saida');
    if (error) { showError('Não foi possível carregar as atividades de hoje: ' + error.message); return; }
    const lista = (ativ ?? []) as unknown as Atividade[];
    if (lista.length === 0) { setBlocos([]); return; }
    const { data: insc, error: errI } = await supabase
      .from('atividades_inscricoes').select(COLUNAS_INSCRICAO).in('atividade_id', lista.map((a) => a.id)).eq('estado', 'inscrito');
    if (errI) { showError('Não foi possível carregar os inscritos de hoje: ' + errI.message); return; }
    const todas = ((insc ?? []) as unknown as Inscricao[]).sort((a, b) => (a.alunos?.nome ?? '').localeCompare(b.alunos?.nome ?? '', 'pt'));
    setBlocos(lista.map((a) => ({ atividade: a, inscricoes: todas.filter((i) => i.atividade_id === a.id) })));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => { carregar(); }, [carregar]);

  const mover = async (ids: string[], acao: 'saiu' | 'regressou') => {
    if (ocupado || ids.length === 0) return;
    setOcupado(true);
    try {
      await marcarMovimento(ids, acao);
      await carregar();
    } catch (e: any) {
      showError(e?.message ?? 'Não foi possível registar.');
    } finally {
      setOcupado(false);
    }
  };

  if (blocos.length === 0) return null;
  const botao = 'min-h-11 px-4 inline-flex items-center gap-2 rounded-lg border border-field-border bg-surface text-[15px] font-medium text-primary hover:bg-raised transition-colors duration-150 disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent';

  return (
    <div className="space-y-4" data-testid="atividades-hoje">
      {blocos.map(({ atividade, inscricoes }) => {
        const c = contarInscricoes(inscricoes);
        const porSair = inscricoes.filter((i) => situacaoMovimento(i) === 'por_sair').map((i) => i.id);
        const fora = inscricoes.filter((i) => situacaoMovimento(i) === 'fora').map((i) => i.id);
        return (
          <section key={atividade.id} data-testid="atividade-hoje" aria-label={`Atividade de hoje: ${atividade.nome}`} className="bg-surface border border-border rounded-[10px] p-4 md:p-5 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <h2 className="font-serif font-semibold text-lg flex items-center gap-2"><Bus size={18} className="text-accent shrink-0" aria-hidden="true" /> {atividade.nome}</h2>
                <p className="text-[14px] text-secondary mt-1 flex flex-wrap gap-x-4 gap-y-1">
                  <span className="inline-flex items-center gap-1.5"><Clock size={14} aria-hidden="true" /> {horaCurta(atividade.hora_saida)} às {horaCurta(atividade.hora_regresso)}</span>
                  <span className="inline-flex items-center gap-1.5"><MapPin size={14} aria-hidden="true" /> {atividade.local}</span>
                </p>
              </div>
              <span data-testid="hoje-fora-do-centro" className={`px-3 py-1 rounded-lg text-[14px] font-semibold ${c.foraAgora > 0 ? 'bg-warning-bg text-warning' : 'bg-raised text-secondary'}`}>
                {c.foraAgora} fora do centro
              </span>
            </div>

            {inscricoes.length === 0 ? (
              <p className="text-secondary text-sm">Ainda não há inscritos.</p>
            ) : (
              <>
                <div className="flex flex-wrap gap-2">
                  <button type="button" data-testid="hoje-saiu-todos" disabled={ocupado || porSair.length === 0} onClick={() => mover(porSair, 'saiu')} className={botao}><LogOut size={16} aria-hidden="true" /> Saíram todos</button>
                  <button type="button" data-testid="hoje-regressou-todos" disabled={ocupado || fora.length === 0} onClick={() => mover(fora, 'regressou')} className={botao}><LogIn size={16} aria-hidden="true" /> Regressaram todos</button>
                </div>
                <ul className="divide-y divide-divider border-y border-divider">
                  {inscricoes.map((i) => {
                    const m = situacaoMovimento(i);
                    return (
                      <li key={i.id} data-testid="hoje-inscrito" data-aluno={i.alunos?.nome ?? ''} className="py-2.5 flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <p className="font-semibold text-[15px] break-words">{i.alunos?.nome}</p>
                          <p className="text-[13px] text-secondary">
                            {m === 'por_sair' ? 'Ainda não saiu' : m === 'fora' ? `Saiu às ${horaLisboaDe(i.saiu_em!)}` : `Regressou às ${horaLisboaDe(i.regressou_em!)}`}
                          </p>
                        </div>
                        {m === 'por_sair' && <button type="button" data-testid="hoje-saiu" disabled={ocupado} onClick={() => mover([i.id], 'saiu')} className={botao}>Saiu</button>}
                        {m === 'fora' && <button type="button" data-testid="hoje-regressou" disabled={ocupado} onClick={() => mover([i.id], 'regressou')} className={botao}>Regressou</button>}
                      </li>
                    );
                  })}
                </ul>
              </>
            )}
            <Link href={`/admin/refeitorio/atividades/${atividade.id}`} className="inline-flex items-center gap-1 min-h-11 text-[15px] font-medium text-accent">
              {direcao ? 'Abrir a atividade' : 'Ver a atividade'} <ChevronRight size={16} aria-hidden="true" />
            </Link>
          </section>
        );
      })}
    </div>
  );
}
