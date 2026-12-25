'use client';

import { useEffect, useRef, useState } from 'react';
import { Bus, CalendarDays, Clock, MapPin, X, Loader2, CheckCircle2, AlertTriangle } from 'lucide-react';
import { isoParaTexto } from '@/lib/CampoData';
import { formatarMoeda } from '@/lib/moeda';
import { touch } from '@/lib/encarregadoUnlock';
import { getHojeLisboa } from '@/lib/dataLisboa';
import {
  convitesPorResponder, inscricoesAtivas, podeMudarDeIdeias, horaCurta, mensagemErroFamilia, responderAtividade, cancelarInscricaoFamilia,
  type AtividadeFamilia,
} from '@/lib/atividades';

type Modo = 'inscrever' | 'nao_vai' | 'cancelar';

/**
 * Convites de atividades (passeios, cinema…) no topo do Resumo do mês, enquanto
 * a família não responde, e as atividades em que já está inscrita (com «Cancelar»).
 * Toda a escrita pede o CÓDIGO DE 4 DÍGITOS outra vez e é verificada no servidor
 * (responder_atividade / cancelar_inscricao_atividade_familia).
 */
export default function ConviteAtividade({ atividades, onAlterado, showSuccess }: {
  atividades: AtividadeFamilia[];
  /** Chamado depois de uma resposta aceite: recarregar atividades e o resumo do mês. */
  onAlterado: () => Promise<void> | void;
  showSuccess: (m: string) => void;
}) {
  const [aberto, setAberto] = useState<{ atividade: AtividadeFamilia; modo: Modo } | null>(null);
  const convites = convitesPorResponder(atividades);
  const inscritas = inscricoesAtivas(atividades);
  const mudar = podeMudarDeIdeias(atividades);

  if (convites.length === 0 && inscritas.length === 0 && mudar.length === 0) return null;

  const botaoPri = 'min-h-11 px-4 inline-flex items-center justify-center gap-2 rounded-lg bg-accent text-on-accent text-[15px] font-medium hover:bg-accent-hover transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent';
  const botaoSec = 'min-h-11 px-4 inline-flex items-center justify-center gap-2 rounded-lg border border-field-border bg-surface text-[15px] font-medium text-primary hover:bg-raised transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent';

  const detalhes = (a: AtividadeFamilia) => (
    <p className="text-[14px] text-secondary flex flex-wrap gap-x-4 gap-y-1">
      <span className="inline-flex items-center gap-1.5"><CalendarDays size={14} aria-hidden="true" /> {isoParaTexto(a.dia)}</span>
      <span className="inline-flex items-center gap-1.5"><Clock size={14} aria-hidden="true" /> {horaCurta(a.hora_saida)} às {horaCurta(a.hora_regresso)}</span>
      <span className="inline-flex items-center gap-1.5"><MapPin size={14} aria-hidden="true" /> {a.local}</span>
    </p>
  );

  return (
    <section data-testid="atividades-familia" aria-label="Atividades" className="space-y-3">
      {convites.map((a) => (
        <article key={a.atividade_id} data-testid="convite-atividade" className="bg-surface border-2 border-accent rounded-[10px] p-5 space-y-3">
          <p className="text-[13px] font-semibold text-accent flex items-center gap-1.5"><Bus size={14} aria-hidden="true" /> Convite para uma atividade</p>
          <h2 className="font-serif font-semibold text-[21px] leading-tight break-words">{a.nome}</h2>
          {detalhes(a)}
          <p className="text-[15px]">
            {a.preco > 0 ? <span data-testid="convite-preco" className="font-semibold tabular-nums">{formatarMoeda(a.preco)}</span> : <span className="font-semibold">Gratuita</span>}
            {' '}· Responder até {isoParaTexto(a.prazo)}
          </p>
          {a.nota && <p className="text-[15px] text-secondary whitespace-pre-line">{a.nota}</p>}
          {a.cheia ? (
            <p data-testid="convite-cheia" className="text-[15px] text-warning bg-warning-bg rounded-lg p-3">Já não há vagas.</p>
          ) : null}
          <div className="flex flex-wrap gap-2 pt-1">
            <button type="button" data-testid="convite-inscrever" disabled={a.cheia} onClick={() => { touch(); setAberto({ atividade: a, modo: 'inscrever' }); }} className={`${botaoPri} disabled:opacity-50`}>Inscrever e autorizar</button>
            <button type="button" data-testid="convite-nao-vai" onClick={() => { touch(); setAberto({ atividade: a, modo: 'nao_vai' }); }} className={botaoSec}>Não vai</button>
          </div>
        </article>
      ))}

      {inscritas.map((a) => (
        <article key={a.atividade_id} data-testid="atividade-inscrita" className="bg-surface border border-border rounded-[10px] p-5 space-y-2">
          <p className="text-[13px] font-semibold text-success flex items-center gap-1.5"><CheckCircle2 size={14} aria-hidden="true" /> Inscrito</p>
          <h2 className="font-serif font-semibold text-[18px] leading-tight break-words">{a.nome}</h2>
          {detalhes(a)}
          {a.autorizacao_nome && (
            <p className="text-[13px] text-secondary">Autorizado por {a.autorizacao_nome}{a.autorizacao_origem === 'papel' ? ' (em papel, no centro)' : ''}.</p>
          )}
          {a.dia > getHojeLisboa() && (
            <div className="pt-1">
              <button type="button" data-testid="atividade-cancelar" onClick={() => { touch(); setAberto({ atividade: a, modo: 'cancelar' }); }} className={botaoSec}>Cancelar inscrição</button>
            </div>
          )}
        </article>
      ))}

      {mudar.map((a) => (
        <article key={a.atividade_id} data-testid="atividade-nao-vai" className="bg-surface border border-border rounded-[10px] p-5 space-y-2">
          <p className="text-[13px] font-semibold text-secondary">Não vai</p>
          <h2 className="font-serif font-semibold text-[18px] leading-tight break-words">{a.nome}</h2>
          {detalhes(a)}
          <p className="text-[14px] text-secondary">Pode mudar de ideias até {isoParaTexto(a.prazo)}.</p>
          <button type="button" data-testid="mudar-inscrever" onClick={() => { touch(); setAberto({ atividade: a, modo: 'inscrever' }); }} className={botaoSec}>Inscrever e autorizar</button>
        </article>
      ))}

      {aberto && (
        <DialogoAtividade
          atividade={aberto.atividade}
          modo={aberto.modo}
          onFechar={() => setAberto(null)}
          onConcluido={async (msg) => { setAberto(null); showSuccess(msg); await onAlterado(); }}
        />
      )}
    </section>
  );
}

function DialogoAtividade({ atividade: a, modo, onFechar, onConcluido }: {
  atividade: AtividadeFamilia; modo: Modo; onFechar: () => void; onConcluido: (msg: string) => Promise<void>;
}) {
  const [nome, setNome] = useState('');
  const [declaracao, setDeclaracao] = useState(false);
  const [codigo, setCodigo] = useState('');
  const [erro, setErro] = useState<string | null>(null);
  const [aEnviar, setAEnviar] = useState(false);
  const codigoRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const aoTeclar = (e: KeyboardEvent) => { if (e.key === 'Escape') onFechar(); };
    window.addEventListener('keydown', aoTeclar);
    return () => window.removeEventListener('keydown', aoTeclar);
  }, [onFechar]);

  const cobrado = modo === 'cancelar' && !a.dentro_do_prazo && a.preco > 0;

  const enviar = async (e: React.FormEvent) => {
    e.preventDefault();
    if (aEnviar) return;
    setErro(null);
    if (!/^\d{4}$/.test(codigo)) { setErro('Introduz os 4 dígitos do código.'); codigoRef.current?.focus(); return; }
    if (modo === 'inscrever') {
      if (nome.trim().length < 3) { setErro(mensagemErroFamilia({ erro: 'nome_em_falta' })); return; }
      if (!declaracao) { setErro(mensagemErroFamilia({ erro: 'declaracao_em_falta' })); return; }
    }
    setAEnviar(true);
    touch();
    try {
      const r = modo === 'inscrever'
        ? await responderAtividade(a.atividade_id, true, codigo, nome.trim(), declaracao)
        : modo === 'nao_vai'
          ? await responderAtividade(a.atividade_id, false, codigo)
          : await cancelarInscricaoFamilia(a.atividade_id, codigo);
      if (!r.ok) {
        setCodigo('');
        setErro(mensagemErroFamilia(r));
        return;
      }
      await onConcluido(
        modo === 'inscrever' ? 'Inscrição e autorização registadas.'
          : modo === 'nao_vai' ? 'Registado: não vai.'
          : r.cobrado ? 'Inscrição cancelada. O valor fica cobrado.' : 'Inscrição cancelada, sem custo.'
      );
    } catch (err: any) {
      setErro('Não foi possível concluir: ' + (err?.message ?? 'erro desconhecido'));
    } finally {
      setAEnviar(false);
    }
  };

  const titulo = modo === 'inscrever' ? 'Inscrever e autorizar a saída' : modo === 'nao_vai' ? 'Não vai a esta atividade' : 'Cancelar a inscrição';
  const campo = 'w-full min-h-11 bg-surface border border-field-border px-3 rounded-lg text-primary text-[16px]';

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-primary/40" role="dialog" aria-modal="true" aria-labelledby="dlg-atividade-titulo">
      <form onSubmit={enviar} data-testid="dialogo-atividade" className="bg-surface border border-border w-full max-w-lg rounded-t-[10px] sm:rounded-[10px] p-5 md:p-6 max-h-[92vh] overflow-y-auto space-y-4">
        <div className="flex items-start justify-between gap-3">
          <h2 id="dlg-atividade-titulo" className="font-serif font-semibold text-[21px] leading-tight">{titulo}</h2>
          <button type="button" onClick={onFechar} aria-label="Fechar" className="min-h-11 min-w-11 shrink-0 flex items-center justify-center text-secondary hover:text-primary"><X size={22} aria-hidden="true" /></button>
        </div>
        <p className="font-semibold text-[16px] break-words">{a.nome}</p>

        {modo === 'inscrever' && (
          <>
            <p data-testid="texto-autorizacao" className="text-[15px] bg-page border border-border rounded-lg p-3 leading-relaxed">{a.texto_autorizacao}</p>
            <p className="text-[14px] text-secondary">
              {a.preco > 0 ? `Custo: ${formatarMoeda(a.preco)}, cobrado junto com o mês da atividade. ` : 'Atividade gratuita. '}
              Pode cancelar sem custo até {isoParaTexto(a.prazo)}; depois dessa data o valor é cobrado.
            </p>
            <div>
              <label htmlFor="enc-nome-atividade" className="block text-[13px] text-secondary mb-1.5">O seu nome</label>
              <input id="enc-nome-atividade" data-testid="atividade-nome" autoComplete="off" value={nome} onChange={(e) => setNome(e.target.value)} className={campo} />
            </div>
            <label className="flex items-start gap-3 text-[15px] min-h-11">
              <input type="checkbox" data-testid="atividade-declaracao" checked={declaracao} onChange={(e) => setDeclaracao(e.target.checked)} className="mt-1 w-5 h-5 shrink-0" />
              <span>Sou o encarregado de educação e autorizo a saída</span>
            </label>
          </>
        )}
        {modo === 'nao_vai' && <p className="text-[15px] text-secondary">Fica registado que o aluno não vai. Enquanto o prazo ({isoParaTexto(a.prazo)}) não terminar, pode mudar de ideias.</p>}
        {modo === 'cancelar' && (
          <p data-testid="cancelar-aviso" className={`text-[15px] rounded-lg p-3 ${cobrado ? 'bg-warning-bg text-warning' : 'bg-page text-secondary'}`}>
            {cobrado
              ? `O prazo (${isoParaTexto(a.prazo)}) já passou: se cancelar, o valor de ${formatarMoeda(a.preco)} fica cobrado.`
              : a.dentro_do_prazo ? 'Cancela sem qualquer custo.' : 'O prazo já passou. Não há nada a cobrar.'}
          </p>
        )}

        <div>
          <label htmlFor="enc-codigo-atividade" className="block text-[13px] text-secondary mb-1.5">Código dos encarregados (4 dígitos)</label>
          <input
            id="enc-codigo-atividade" ref={codigoRef} data-testid="atividade-codigo" type="password" inputMode="numeric" autoComplete="off"
            maxLength={4} value={codigo} onChange={(e) => setCodigo(e.target.value.replace(/\D/g, '').slice(0, 4))} className={`${campo} tracking-[0.4em] text-center`}
          />
        </div>

        {erro && (
          <p role="alert" data-testid="atividade-erro" className="flex items-start gap-2 text-[15px] text-danger bg-danger-bg rounded-lg p-3"><AlertTriangle size={16} className="shrink-0 mt-0.5" aria-hidden="true" /> {erro}</p>
        )}

        <div className="flex gap-2 justify-end">
          <button type="button" onClick={onFechar} className="min-h-11 px-4 rounded-lg border border-field-border bg-surface text-[15px] font-medium hover:bg-raised">Voltar</button>
          <button type="submit" data-testid="atividade-confirmar" disabled={aEnviar} className="min-h-11 px-5 rounded-lg bg-accent text-on-accent text-[15px] font-medium hover:bg-accent-hover disabled:opacity-60 inline-flex items-center gap-2">
            {aEnviar && <Loader2 size={16} className="animate-spin" aria-hidden="true" />}
            {modo === 'inscrever' ? 'Inscrever e autorizar' : modo === 'nao_vai' ? 'Confirmar: não vai' : 'Cancelar inscrição'}
          </button>
        </div>
      </form>
    </div>
  );
}
