'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import {
  ArrowLeft, Loader2, AlertTriangle, CalendarDays, Clock, MapPin, MoreHorizontal, UserPlus, BellRing, Send, Pencil, Ban, X, Search, LogOut, LogIn,
} from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useStatusToast, StatusToast } from '@/lib/statusToast';
import { useConfirmar } from '@/lib/ConfirmDialog';
import { formatarMoeda } from '@/lib/moeda';
import { isoParaTexto } from '@/lib/CampoData';
import { getHojeLisboa, horaLisboaDe } from '@/lib/dataLisboa';
import {
  obterAtividade, listarInscricoes, contarInscricoes, filtrarInscricoes, estadoMostrado, horaCurta, anosRotulo, carimbo, situacaoMovimento, prazoPassou,
  enviarConvite, lembrarAtividade, cancelarAtividade, inscreverAlunoEmPapel, alterarInscricao, marcarMovimento,
  ROTULO_ESTADO_ATIVIDADE, ROTULO_ESTADO_INSCRICAO, type Atividade, type Inscricao, type FiltroInscricoes, type EstadoInscricao,
} from '@/lib/atividades';
import AtividadeForm from '../AtividadeForm';

const COR_INSCRICAO: Record<EstadoInscricao, string> = {
  inscrito: 'bg-success-bg text-success',
  pendente: 'bg-warning-bg text-warning',
  nao_vai: 'bg-raised text-secondary',
  cancelado: 'bg-raised text-secondary',
  cancelado_tarde: 'bg-danger-bg text-danger',
};

const FILTROS: { id: FiltroInscricoes; rotulo: string }[] = [
  { id: 'todos', rotulo: 'Todos' },
  { id: 'inscritos', rotulo: 'Inscritos' },
  { id: 'por_responder', rotulo: 'Por responder' },
  { id: 'nao_vao', rotulo: 'Não vão' },
];

type AlunoLinha = { id: string; nome: string; ano_escolar: number | null };

export default function AtividadePage() {
  const { id } = useParams<{ id: string }>();
  const { toast, showError, showSuccess } = useStatusToast();
  const { confirmar, dialogoConfirmar } = useConfirmar();
  const [atividade, setAtividade] = useState<Atividade | null>(null);
  const [inscricoes, setInscricoes] = useState<Inscricao[]>([]);
  const [papel, setPapel] = useState<string | null>(null);
  const [aCarregar, setACarregar] = useState(true);
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [filtro, setFiltro] = useState<FiltroInscricoes>('todos');
  const [editarAberto, setEditarAberto] = useState(false);
  const [menuAberto, setMenuAberto] = useState<string | null>(null);
  const [inscreverAberto, setInscreverAberto] = useState(false);
  const [acaoInscricao, setAcaoInscricao] = useState<{ inscricao: Inscricao; acao: 'cancelar' | 'nao_vai' } | null>(null);
  const [cobrar, setCobrar] = useState(false);

  const hoje = getHojeLisboa();
  const direcao = papel === 'admin' || papel === 'secretaria';

  const carregar = useCallback(async () => {
    try {
      const { data: { user } } = await supabase.auth.getUser();
      setPapel(user?.app_metadata?.role?.toLowerCase() ?? null);
      const [a, i] = await Promise.all([obterAtividade(id), listarInscricoes(id)]);
      setAtividade(a);
      setInscricoes(i);
      setErro(a ? null : 'Atividade não encontrada.');
    } catch {
      const msg = 'Não foi possível carregar a atividade. Tenta atualizar a página.';
      setErro(msg);
      showError(msg);
    } finally {
      setACarregar(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  useEffect(() => { carregar(); }, [carregar]);

  const contadores = useMemo(() => contarInscricoes(inscricoes), [inscricoes]);
  const visiveis = useMemo(() => filtrarInscricoes(inscricoes, filtro), [inscricoes, filtro]);

  /** Corre uma ação; mostra o erro em português e recarrega. */
  const correr = async (fn: () => Promise<unknown>, sucesso?: string) => {
    if (ocupado) return false;
    setOcupado(true);
    try {
      await fn();
      if (sucesso) showSuccess(sucesso);
      await carregar();
      return true;
    } catch (e: any) {
      showError(e?.message ?? 'Não foi possível concluir. Tenta outra vez.');
      return false;
    } finally {
      setOcupado(false);
    }
  };

  if (aCarregar) {
    return <div className="min-h-screen bg-page flex items-center justify-center"><Loader2 className="animate-spin text-accent" aria-label="A carregar" /></div>;
  }
  if (!atividade) {
    return (
      <main className="min-h-screen bg-page p-5 md:px-12 md:py-10 text-primary">
        <Link href="/admin/refeitorio/atividades" className="inline-flex items-center gap-2 min-h-11 text-secondary hover:text-primary"><ArrowLeft size={18} /> Atividades</Link>
        <p role="alert" className="mt-6 flex items-start gap-3 p-4 rounded-[10px] bg-danger-bg text-danger text-sm"><AlertTriangle size={18} className="shrink-0 mt-0.5" /> {erro ?? 'Atividade não encontrada.'}</p>
        <StatusToast toast={toast} />
      </main>
    );
  }

  const estado = estadoMostrado(atividade, hoje);
  const aberta = atividade.estado === 'convite_enviado' && atividade.dia >= hoje;
  const eHoje = atividade.estado === 'convite_enviado' && atividade.dia === hoje;
  const podeMarcar = eHoje; // admin, secretaria e professor
  const podeEditar = direcao && (atividade.estado === 'rascunho' || aberta);
  const podeCancelar = direcao && (atividade.estado === 'rascunho' || aberta);
  const podeLembrar = direcao && aberta && !prazoPassou(atividade.prazo, hoje) && contadores.porResponder > 0;
  const preco = Number(atividade.preco);

  const textoCancelar = atividade.estado === 'rascunho'
    ? 'O rascunho fica cancelado. Não é enviado nenhum aviso.'
    : 'As famílias convidadas recebem uma mensagem a avisar. Ninguém paga nada.';

  const tratarEnviarConvite = async () => {
    const ok = await confirmar({
      titulo: 'Enviar o convite?',
      mensagem: `Os alunos de ${anosRotulo(atividade.anos)} recebem o convite no Resumo do mês e uma mensagem. Depois de enviado, o dia, as horas, o local, o preço e os anos já não se mudam.`,
      confirmarTexto: 'Enviar convite',
    });
    if (!ok) return;
    await correr(async () => {
      const r = await enviarConvite(atividade.id);
      showSuccess(`Convite enviado a ${r?.convidados ?? 0} ${r?.convidados === 1 ? 'aluno' : 'alunos'}.`);
    });
  };

  const tratarLembrar = async () => {
    await correr(async () => {
      const r = await lembrarAtividade(atividade.id);
      showSuccess(`Lembrete enviado a ${r?.lembrados ?? 0} ${r?.lembrados === 1 ? 'família' : 'famílias'}.`);
    });
  };

  const tratarCancelarAtividade = async () => {
    const ok = await confirmar({ titulo: 'Cancelar a atividade?', mensagem: textoCancelar, confirmarTexto: 'Cancelar atividade', cancelarTexto: 'Voltar', perigo: true });
    if (!ok) return;
    await correr(() => cancelarAtividade(atividade.id), 'Atividade cancelada.');
  };

  const confirmarAcaoInscricao = async () => {
    if (!acaoInscricao) return;
    const { inscricao, acao } = acaoInscricao;
    const ok = await correr(() => alterarInscricao(inscricao.id, acao, acao === 'cancelar' ? cobrar : false),
      acao === 'cancelar' ? 'Inscrição cancelada.' : 'Passou a «não vai».');
    if (ok) { setAcaoInscricao(null); setCobrar(false); }
  };

  const movimento = (ids: string[], acao: 'saiu' | 'regressou' | 'anular') =>
    correr(() => marcarMovimento(ids, acao));

  const porSair = inscricoes.filter((i) => i.estado === 'inscrito' && situacaoMovimento(i) === 'por_sair').map((i) => i.id);
  const foraAgora = inscricoes.filter((i) => i.estado === 'inscrito' && situacaoMovimento(i) === 'fora').map((i) => i.id);

  const botaoSec = 'min-h-11 px-4 inline-flex items-center gap-2 rounded-lg border border-field-border bg-surface text-[15px] font-medium text-primary hover:bg-raised transition-colors duration-150 disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent';
  const botaoPri = 'min-h-11 px-4 inline-flex items-center gap-2 rounded-lg bg-accent text-on-accent text-[15px] font-medium hover:bg-accent-hover transition-colors duration-150 disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent';

  return (
    <main className={`min-h-screen bg-page p-5 md:px-12 md:py-10 text-primary ${ocupado ? 'opacity-70' : ''}`}>
      <Link href={direcao ? '/admin/refeitorio/atividades' : '/admin'} className="inline-flex items-center gap-2 min-h-11 text-secondary hover:text-primary transition-colors duration-150 rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">
        <ArrowLeft size={18} aria-hidden="true" /> <span className="text-[15px] font-medium">{direcao ? 'Atividades' : 'Hoje'}</span>
      </Link>

      <div className="max-w-5xl space-y-6 mt-3">
        <header className="space-y-3">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <h1 data-testid="atividade-titulo" className="font-serif font-semibold text-[30px] md:text-4xl tracking-[-0.015em] leading-[1.1] break-words">{atividade.nome}</h1>
              <p className="mt-2"><span data-testid="atividade-estado" className="px-2 py-0.5 rounded-md text-xs font-medium bg-accent-soft text-accent">{ROTULO_ESTADO_ATIVIDADE[estado]}</span></p>
            </div>
            <div className="flex flex-wrap gap-2">
              {podeEditar && <button type="button" data-testid="editar-atividade" onClick={() => setEditarAberto(true)} className={botaoSec}><Pencil size={16} aria-hidden="true" /> Editar</button>}
              {direcao && atividade.estado === 'rascunho' && <button type="button" data-testid="enviar-convite" disabled={ocupado} onClick={tratarEnviarConvite} className={botaoPri}><Send size={16} aria-hidden="true" /> Enviar convite</button>}
              {podeCancelar && <button type="button" data-testid="cancelar-atividade" disabled={ocupado} onClick={tratarCancelarAtividade} className={`${botaoSec} text-danger`}><Ban size={16} aria-hidden="true" /> Cancelar atividade</button>}
            </div>
          </div>

          <p className="text-[15px] text-secondary flex flex-wrap items-center gap-x-5 gap-y-1">
            <span className="inline-flex items-center gap-1.5"><CalendarDays size={15} aria-hidden="true" /> {isoParaTexto(atividade.dia)}</span>
            <span className="inline-flex items-center gap-1.5"><Clock size={15} aria-hidden="true" /> {horaCurta(atividade.hora_saida)} às {horaCurta(atividade.hora_regresso)}</span>
            <span className="inline-flex items-center gap-1.5"><MapPin size={15} aria-hidden="true" /> {atividade.local}</span>
          </p>
          <p className="text-[15px] text-secondary">
            {anosRotulo(atividade.anos)} · Inscrição até {isoParaTexto(atividade.prazo)}
            {direcao && <> · {preco > 0 ? `${formatarMoeda(preco)} por aluno` : 'Gratuita'}</>}
            {atividade.vagas != null && <> · <span data-testid="atividade-vagas">{contadores.inscritos}/{atividade.vagas} vagas</span></>}
          </p>
          {atividade.nota && <p className="text-[15px] bg-surface border border-border rounded-[10px] p-3 whitespace-pre-line">{atividade.nota}</p>}
        </header>

        {atividade.estado === 'rascunho' ? (
          <p className="bg-surface border border-border rounded-[10px] py-10 px-6 text-center text-secondary text-sm">
            Rascunho: ainda não foi enviado nenhum convite. Quando estiver pronto, usa «Enviar convite».
          </p>
        ) : (
          <>
            <section aria-label="Contadores" className={`grid grid-cols-2 ${direcao ? 'md:grid-cols-4' : 'md:grid-cols-3'} gap-3`}>
              {[
                { t: 'contador-inscritos', rot: 'Inscritos', v: String(contadores.inscritos) },
                { t: 'contador-por-responder', rot: 'Por responder', v: String(contadores.porResponder) },
                { t: 'contador-nao-vao', rot: 'Não vão', v: String(contadores.naoVao + contadores.cancelados) },
                ...(direcao ? [{ t: 'contador-total', rot: 'Total a cobrar', v: formatarMoeda(contadores.totalACobrar) }] : []),
              ].map((c) => (
                <div key={c.t} className="bg-surface border border-border rounded-[10px] p-4">
                  <p className="text-[13px] text-secondary">{c.rot}</p>
                  <p data-testid={c.t} className="font-serif font-semibold text-[26px] tabular-nums mt-1">{c.v}</p>
                </div>
              ))}
            </section>

            {(direcao && aberta) && (
              <div className="flex flex-wrap gap-2">
                <button type="button" data-testid="inscrever-aluno" onClick={() => setInscreverAberto(true)} className={botaoPri}><UserPlus size={16} aria-hidden="true" /> Inscrever aluno</button>
                {podeLembrar && <button type="button" data-testid="lembrar" disabled={ocupado} onClick={tratarLembrar} className={botaoSec}><BellRing size={16} aria-hidden="true" /> Lembrar quem não respondeu</button>}
              </div>
            )}

            {podeMarcar && contadores.inscritos > 0 && (
              <section aria-label="Saída e regresso" className="bg-surface border border-border rounded-[10px] p-4 flex flex-wrap items-center justify-between gap-3">
                <p data-testid="fora-do-centro" className="text-[15px] font-medium">{contadores.foraAgora} {contadores.foraAgora === 1 ? 'aluno fora' : 'alunos fora'} do centro</p>
                <div className="flex flex-wrap gap-2">
                  <button type="button" data-testid="saiu-todos" disabled={ocupado || porSair.length === 0} onClick={() => movimento(porSair, 'saiu')} className={botaoSec}><LogOut size={16} aria-hidden="true" /> Saíram todos</button>
                  <button type="button" data-testid="regressou-todos" disabled={ocupado || foraAgora.length === 0} onClick={() => movimento(foraAgora, 'regressou')} className={botaoSec}><LogIn size={16} aria-hidden="true" /> Regressaram todos</button>
                </div>
              </section>
            )}

            <section aria-label="Alunos" className="space-y-3">
              <div className="flex flex-wrap gap-2" role="group" aria-label="Filtrar alunos">
                {FILTROS.map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    data-testid={`filtro-${f.id}`}
                    aria-pressed={filtro === f.id}
                    onClick={() => setFiltro(f.id)}
                    className={`min-h-11 px-4 rounded-lg border text-[15px] font-medium ${filtro === f.id ? 'bg-accent border-accent text-on-accent' : 'bg-surface border-field-border text-secondary hover:bg-raised'}`}
                  >
                    {f.rotulo}
                  </button>
                ))}
              </div>

              {visiveis.length === 0 ? (
                <p className="bg-surface border border-border rounded-[10px] py-8 px-6 text-center text-secondary text-sm">Nenhum aluno neste filtro.</p>
              ) : (
                <ul className="bg-surface border border-border rounded-[10px] divide-y divide-divider">
                  {visiveis.map((i) => {
                    const mov = situacaoMovimento(i);
                    const podeAlterar = direcao && aberta && !i.saiu_em && (i.estado === 'inscrito' || i.estado === 'pendente' || i.estado === 'nao_vai');
                    return (
                      <li key={i.id} data-testid="inscricao-linha" data-aluno={i.alunos?.nome ?? ''} className="px-4 py-3 flex flex-col sm:flex-row sm:items-center gap-3 justify-between relative">
                        <div className="min-w-0">
                          <p className="font-semibold text-[15px] break-words">{i.alunos?.nome ?? 'Aluno'} {i.alunos?.ano_escolar != null && <span className="font-normal text-secondary text-[14px]">· {i.alunos.ano_escolar}.º ano</span>}</p>
                          {(i.estado === 'inscrito' || i.estado === 'cancelado' || i.estado === 'cancelado_tarde') && i.autorizacao_nome && (
                            <p data-testid="autorizacao" className="text-[13px] text-secondary mt-0.5">
                              Autorizou {i.autorizacao_nome} · {i.autorizacao_origem === 'papel' ? 'em papel (direção)' : 'família'} · {carimbo(i.autorizacao_em)}
                            </p>
                          )}
                          {i.estado === 'inscrito' && eHoje && (
                            <p className="text-[13px] text-secondary mt-0.5">
                              {mov === 'por_sair' ? 'Ainda não saiu' : mov === 'fora' ? `Saiu às ${horaLisboaDe(i.saiu_em!)}` : `Regressou às ${horaLisboaDe(i.regressou_em!)}`}
                            </p>
                          )}
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <span data-testid="inscricao-estado" className={`px-2 py-0.5 rounded-md text-xs font-medium ${COR_INSCRICAO[i.estado]}`}>{ROTULO_ESTADO_INSCRICAO[i.estado]}</span>
                          {podeMarcar && i.estado === 'inscrito' && mov === 'por_sair' && (
                            <button type="button" data-testid="saiu" disabled={ocupado} onClick={() => movimento([i.id], 'saiu')} className={botaoSec}>Saiu</button>
                          )}
                          {podeMarcar && i.estado === 'inscrito' && mov === 'fora' && (
                            <button type="button" data-testid="regressou" disabled={ocupado} onClick={() => movimento([i.id], 'regressou')} className={botaoSec}>Regressou</button>
                          )}
                          {podeMarcar && i.estado === 'inscrito' && mov !== 'por_sair' && (
                            <button type="button" data-testid="anular-movimento" disabled={ocupado} onClick={() => movimento([i.id], 'anular')} className="min-h-11 px-3 text-[14px] text-secondary underline underline-offset-2">Anular</button>
                          )}
                          {podeAlterar && (
                            <div className="relative">
                              <button
                                type="button"
                                data-testid="inscricao-menu"
                                aria-label={`Mais opções para ${i.alunos?.nome ?? 'aluno'}`}
                                aria-expanded={menuAberto === i.id}
                                onClick={() => setMenuAberto(menuAberto === i.id ? null : i.id)}
                                className="min-h-11 min-w-11 flex items-center justify-center rounded-lg border border-field-border bg-surface text-secondary hover:bg-raised"
                              >
                                <MoreHorizontal size={18} aria-hidden="true" />
                              </button>
                              {menuAberto === i.id && (
                                <div className="absolute right-0 top-12 z-20 w-60 bg-surface border border-border rounded-[10px] shadow-[0_8px_24px_rgba(36,31,24,0.12)] py-1">
                                  {i.estado === 'inscrito' && (
                                    <button type="button" data-testid="menu-cancelar" onClick={() => { setMenuAberto(null); setCobrar(false); setAcaoInscricao({ inscricao: i, acao: 'cancelar' }); }} className="w-full text-left min-h-11 px-4 text-[15px] hover:bg-raised">Cancelar inscrição</button>
                                  )}
                                  {i.estado !== 'nao_vai' && (
                                    <button type="button" data-testid="menu-nao-vai" onClick={() => { setMenuAberto(null); setAcaoInscricao({ inscricao: i, acao: 'nao_vai' }); }} className="w-full text-left min-h-11 px-4 text-[15px] hover:bg-raised">Passar a «não vai»</button>
                                  )}
                                  {i.estado === 'nao_vai' && (
                                    <p className="px-4 py-3 text-[14px] text-secondary">Para inscrever, usa «Inscrever aluno».</p>
                                  )}
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          </>
        )}
      </div>

      {editarAberto && (
        <AtividadeForm atividade={atividade} onFechar={() => setEditarAberto(false)} onGuardada={() => { setEditarAberto(false); carregar(); }} showError={showError} />
      )}

      {inscreverAberto && (
        <InscreverAluno
          atividade={atividade}
          inscricoes={inscricoes}
          onFechar={() => setInscreverAberto(false)}
          onInscrito={async () => { setInscreverAberto(false); showSuccess('Aluno inscrito.'); await carregar(); }}
          showError={showError}
        />
      )}

      {acaoInscricao && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-primary/40" role="dialog" aria-modal="true" aria-labelledby="acao-insc-titulo">
          <div className="bg-surface border border-border w-full max-w-md rounded-[10px] p-5 md:p-6 space-y-4">
            <h2 id="acao-insc-titulo" className="font-serif font-semibold text-[21px]">
              {acaoInscricao.acao === 'cancelar' ? 'Cancelar a inscrição?' : 'Passar a «não vai»?'}
            </h2>
            <p className="text-[15px] text-secondary">
              {acaoInscricao.inscricao.alunos?.nome}.{' '}
              {acaoInscricao.acao === 'cancelar'
                ? 'Por defeito não se cobra nada.'
                : acaoInscricao.inscricao.estado === 'inscrito' ? 'A inscrição deixa de contar e não se cobra nada.' : 'Fica registado que não vai.'}
            </p>
            {acaoInscricao.acao === 'cancelar' && preco > 0 && (
              <label className="flex items-start gap-3 text-[15px] min-h-11">
                <input type="checkbox" data-testid="cobrar" checked={cobrar} onChange={(e) => setCobrar(e.target.checked)} className="mt-1 w-5 h-5" />
                <span>Cobrar mesmo assim ({formatarMoeda(preco)})</span>
              </label>
            )}
            <div className="flex gap-2 justify-end">
              <button type="button" onClick={() => { setAcaoInscricao(null); setCobrar(false); }} className={botaoSec}>Voltar</button>
              <button type="button" data-testid="confirmar-acao-inscricao" disabled={ocupado} onClick={confirmarAcaoInscricao} className={botaoPri}>Confirmar</button>
            </div>
          </div>
        </div>
      )}

      {dialogoConfirmar}
      <StatusToast toast={toast} />
    </main>
  );
}

function InscreverAluno({ atividade, inscricoes, onFechar, onInscrito, showError }: {
  atividade: Atividade; inscricoes: Inscricao[]; onFechar: () => void; onInscrito: () => void; showError: (m: string) => void;
}) {
  const [alunos, setAlunos] = useState<AlunoLinha[]>([]);
  const [pesquisa, setPesquisa] = useState('');
  const [escolhido, setEscolhido] = useState<AlunoLinha | null>(null);
  const [nome, setNome] = useState('');
  const [aGuardar, setAGuardar] = useState(false);

  useEffect(() => {
    supabase.from('alunos').select('id, nome, ano_escolar').eq('ativo', true).is('apagado_em', null).order('nome')
      .then(({ data, error }) => {
        if (error) showError('Não foi possível carregar os alunos: ' + error.message);
        else setAlunos((data ?? []) as AlunoLinha[]);
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const jaInscritos = new Set(inscricoes.filter((i) => i.estado === 'inscrito').map((i) => i.aluno_id));
  const filtrados = alunos.filter((a) => a.nome.toLowerCase().includes(pesquisa.toLowerCase())).slice(0, 50);

  const guardar = async () => {
    if (!escolhido || aGuardar) return;
    if (nome.trim().length < 3) return showError('Escreve o nome do encarregado que assinou o papel.');
    setAGuardar(true);
    try {
      await inscreverAlunoEmPapel(atividade.id, escolhido.id, nome.trim());
      onInscrito();
    } catch (e: any) {
      showError(e?.message ?? 'Não foi possível inscrever.');
    } finally {
      setAGuardar(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-primary/40" role="dialog" aria-modal="true" aria-labelledby="inscrever-titulo">
      <div className="bg-surface border border-border w-full max-w-xl rounded-[10px] p-5 md:p-8 max-h-[90vh] overflow-y-auto space-y-4" data-testid="inscrever-dialogo">
        <div className="flex justify-between items-center">
          <h2 id="inscrever-titulo" className="font-serif font-semibold text-[21px]">Inscrever aluno</h2>
          <button type="button" onClick={onFechar} aria-label="Fechar" className="min-h-11 min-w-11 flex items-center justify-center text-secondary hover:text-primary"><X size={22} aria-hidden="true" /></button>
        </div>
        {!escolhido ? (
          <>
            <div className="relative">
              <Search className="absolute left-4 top-1/2 -translate-y-1/2 text-secondary" size={18} aria-hidden="true" />
              <input autoFocus aria-label="Pesquisar aluno" placeholder="Qual o aluno?" value={pesquisa} onChange={(e) => setPesquisa(e.target.value)} data-testid="inscrever-pesquisa"
                className="w-full min-h-11 bg-surface border border-field-border pl-11 pr-3 rounded-lg text-primary text-[15px]" />
            </div>
            <ul className="max-h-72 overflow-y-auto divide-y divide-divider border-y border-divider">
              {filtrados.map((a) => (
                <li key={a.id}>
                  <button type="button" disabled={jaInscritos.has(a.id)} onClick={() => setEscolhido(a)} data-testid="inscrever-opcao"
                    className="w-full min-h-11 text-left px-2 py-2 hover:bg-raised disabled:opacity-50 flex justify-between gap-2">
                    <span className="font-medium">{a.nome}</span>
                    <span className="text-secondary text-[14px]">{jaInscritos.has(a.id) ? 'Já inscrito' : a.ano_escolar != null ? `${a.ano_escolar}.º ano` : ''}</span>
                  </button>
                </li>
              ))}
              {filtrados.length === 0 && <li className="py-6 text-center text-secondary text-sm">Nenhum aluno encontrado.</li>}
            </ul>
          </>
        ) : (
          <>
            <p className="text-[15px]"><span className="font-semibold">{escolhido.nome}</span> · {atividade.nome}</p>
            <div>
              <label htmlFor="enc-nome" className="block text-[13px] text-secondary mb-1.5">Nome do encarregado que assinou (autorização em papel)</label>
              <input id="enc-nome" data-testid="inscrever-nome" value={nome} onChange={(e) => setNome(e.target.value)} className="w-full min-h-11 bg-surface border border-field-border px-3 rounded-lg text-primary text-[15px]" />
            </div>
            <p className="text-[13px] text-secondary">Fica registado: o nome escrito, «autorização em papel», quem registou e a data e hora. Não é assinatura legal.</p>
            <div className="flex gap-2 justify-end">
              <button type="button" onClick={() => setEscolhido(null)} className="min-h-11 px-4 rounded-lg border border-field-border bg-surface text-[15px] font-medium hover:bg-raised">Voltar</button>
              <button type="button" data-testid="inscrever-confirmar" disabled={aGuardar} onClick={guardar} className="min-h-11 px-4 rounded-lg bg-accent text-on-accent text-[15px] font-medium hover:bg-accent-hover disabled:opacity-50">Inscrever</button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
