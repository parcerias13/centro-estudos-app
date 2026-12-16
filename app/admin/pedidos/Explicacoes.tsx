'use client';

import { pl } from '@/lib/plural';
import { useState, useEffect, useCallback, useMemo } from 'react';
import { format } from 'date-fns';
import { supabase } from '@/lib/supabase';
import { useStatusToast, StatusToast } from '@/lib/statusToast';
import { contarAlteracoesPorVer } from '@/lib/alteracoes';
import { avisarAlteracoesVistas } from '@/lib/eventoAlteracoesAdmin';
import {
  Loader2, CalendarX, CalendarCheck, CalendarDays, UserCog, Eye, RotateCcw, CheckCheck, UserX, Undo2,
} from 'lucide-react';
import { useConfirmar } from '@/lib/ConfirmDialog';

type Tipo = 'cancelada' | 'reativada' | 'horario' | 'professor' | 'cancelada_aluno';

type LinhaAlteracao = {
  id: string;
  centro_id: string;
  explicacao_id: string;
  tipo: Tipo;
  antes: Record<string, any> | null;
  depois: Record<string, any> | null;
  motivo: string | null;
  autor_id: string | null;
  aluno_id: string | null;
  contexto: {
    disciplina?: string; data?: string; hora_inicio?: string; alunos?: string[]; professor?: string; professor_antigo?: string;
    aluno?: string; tardio?: boolean; sessao_cancelada?: boolean; grupo?: boolean; gratis_horas?: number; professor_id?: string;
  } | null;
  criada_em: string;
  revertida_em: string | null;
  revertida_por: string | null;
  vista_em: string | null;
  vista_por: string | null;
};

type AvisoFamilia = { total: number; lidas: number };

const LIMITE_FETCH = 300;
const PAGINA = 30;

const ROTULO_TIPO: Record<Tipo, string> = {
  cancelada: 'Cancelada',
  reativada: 'Reposta',
  horario: 'Mudou de hora/dia',
  professor: 'Trocou de professor',
  cancelada_aluno: 'Cancelada pelo aluno',
};

const CLASSES_TIPO: Record<Tipo, string> = {
  cancelada: 'bg-danger-bg text-danger',
  reativada: 'bg-success-bg text-success',
  horario: 'bg-warning-bg text-warning',
  professor: 'bg-info-bg text-info',
  cancelada_aluno: 'bg-warning-bg text-warning',
};

const ICONE_TIPO: Record<Tipo, typeof CalendarX> = {
  cancelada: CalendarX,
  reativada: CalendarCheck,
  horario: CalendarDays,
  professor: UserCog,
  cancelada_aluno: UserX,
};

function capitalizar(s: string): string {
  return s.length > 0 ? s.charAt(0).toUpperCase() + s.slice(1) : s;
}

function formatarHoraCurta(h: string | null | undefined): string {
  return h ? h.slice(0, 5) : '';
}

function formatarDataHoraCompacta(dataISO: string | null | undefined, hora: string | null | undefined): string {
  if (!dataISO || !hora) return '—';
  try {
    return `${format(new Date(`${dataISO}T00:00:00`), 'dd/MM')} ${formatarHoraCurta(hora)}`;
  } catch {
    return '—';
  }
}

/** "Ativa → Cancelada" / "12/03 15:00 → 13/03 16:00" / "Prof A → Prof B" — nunca parte o ecrã com formas inesperadas de antes/depois. */
function resumoAntesDepois(linha: LinhaAlteracao): string {
  const antes = linha.antes || {};
  const depois = linha.depois || {};
  if (linha.tipo === 'cancelada' || linha.tipo === 'reativada') {
    const a = typeof antes.estado === 'string' ? capitalizar(antes.estado) : '—';
    const d = typeof depois.estado === 'string' ? capitalizar(depois.estado) : '—';
    return `${a} → ${d}`;
  }
  if (linha.tipo === 'horario') {
    const de = formatarDataHoraCompacta(antes.data, antes.hora_inicio);
    const para = formatarDataHoraCompacta(depois.data, depois.hora_inicio);
    return `${de} → ${para}`;
  }
  if (linha.tipo === 'professor') {
    const antigo = linha.contexto?.professor_antigo || '—';
    const novo = linha.contexto?.professor || '—';
    return `${antigo} → ${novo}`;
  }
  if (linha.tipo === 'cancelada_aluno') {
    const cobrada = linha.contexto?.tardio ? 'Cobrada' : 'Não cobrada';
    const sessao = linha.contexto?.sessao_cancelada ? 'Sessão cancelada' : 'A sessão continua';
    return `${cobrada} · ${sessao}`;
  }
  return '—';
}

/** Nomes dos alunos envolvidos — a maioria dos tipos traz `alunos` (array);
 * 'cancelada_aluno' traz só o aluno que cancelou, em `aluno` (singular). */
function nomesAlunosDaLinha(linha: LinhaAlteracao): string {
  if (linha.contexto?.alunos?.length) return linha.contexto.alunos.join(', ');
  if (linha.contexto?.aluno) return linha.contexto.aluno;
  return '—';
}

export default function PedidosExplicacoes() {
  const { toast, showError, showSuccess } = useStatusToast();
  const { confirmar, dialogoConfirmar } = useConfirmar();

  const [loadingPagina, setLoadingPagina] = useState(true);
  const [role, setRole] = useState<string | null>(null);
  const [userId, setUserId] = useState<string | null>(null);
  const [centroId, setCentroId] = useState<string | null>(null);

  const [loadingLista, setLoadingLista] = useState(false);
  const [linhas, setLinhas] = useState<LinhaAlteracao[] | null>(null);
  const [avisosPorAlteracao, setAvisosPorAlteracao] = useState<Map<string, AvisoFamilia>>(new Map());
  const [staffMap, setStaffMap] = useState<Map<string, string>>(new Map());
  const [totalPorVer, setTotalPorVer] = useState(0);

  const [filtroVista, setFiltroVista] = useState<'por_ver' | 'todas'>('por_ver');
  const [filtroTipo, setFiltroTipo] = useState<Tipo | ''>('');
  const [visivel, setVisivel] = useState(PAGINA);

  const [marcandoId, setMarcandoId] = useState<string | null>(null);
  const [marcandoTodas, setMarcandoTodas] = useState(false);
  const [revertendoId, setRevertendoId] = useState<string | null>(null);
  const [repondoId, setRepondoId] = useState<string | null>(null);

  const podeReverter = role === 'admin';

  useEffect(() => {
    supabase.auth.getUser().then(({ data: { user } }) => {
      setRole(user?.app_metadata?.role?.toLowerCase() ?? null);
      setUserId(user?.id ?? null);
      setCentroId(user?.app_metadata?.centro_id ?? null);
      setLoadingPagina(false);
    });
  }, []);

  const carregarTudo = useCallback(async (centro_id: string) => {
    setLoadingLista(true);
    try {
      const [{ data: alteracoesData, error: erroAlteracoes }, { data: mensagensData, error: erroMensagens }, { data: staffData }, total] = await Promise.all([
        supabase.from('explicacoes_alteracoes').select('*').eq('centro_id', centro_id).order('criada_em', { ascending: false }).limit(LIMITE_FETCH),
        supabase.from('mensagens').select('payload, lida_pela_familia_em').eq('centro_id', centro_id).eq('tipo', 'alteracao_explicacao').limit(2000),
        supabase.from('staff').select('id, name').eq('centro_id', centro_id),
        contarAlteracoesPorVer(supabase, centro_id),
      ]);

      if (erroAlteracoes || erroMensagens) {
        showError('Não foi possível carregar as alterações: ' + (erroAlteracoes || erroMensagens)!.message);
        return;
      }

      setLinhas((alteracoesData || []) as LinhaAlteracao[]);
      setStaffMap(new Map((staffData || []).map((s: any) => [s.id, s.name])));
      setTotalPorVer(total);

      const mapa = new Map<string, AvisoFamilia>();
      for (const m of (mensagensData || []) as any[]) {
        const alteracaoId = m.payload?.alteracao_id;
        if (!alteracaoId || typeof alteracaoId !== 'string') continue;
        const atual = mapa.get(alteracaoId) || { total: 0, lidas: 0 };
        atual.total += 1;
        if (m.lida_pela_familia_em) atual.lidas += 1;
        mapa.set(alteracaoId, atual);
      }
      setAvisosPorAlteracao(mapa);
    } finally {
      setLoadingLista(false);
    }
  }, [showError]);

  useEffect(() => {
    if (centroId) carregarTudo(centroId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [centroId]);

  // Reset de paginação ao trocar de filtro.
  useEffect(() => { setVisivel(PAGINA); }, [filtroVista, filtroTipo]);

  const linhasFiltradas = useMemo(() => {
    let lista = linhas || [];
    if (filtroVista === 'por_ver') lista = lista.filter((l) => !l.vista_em);
    if (filtroTipo) lista = lista.filter((l) => l.tipo === filtroTipo);
    return lista;
  }, [linhas, filtroVista, filtroTipo]);

  const linhasVisiveis = linhasFiltradas.slice(0, visivel);

  const nomeAutor = (autorId: string | null) => (autorId && staffMap.has(autorId)) ? staffMap.get(autorId)! : '—';

  const handleMarcarVista = async (id: string) => {
    if (marcandoId) return;
    setMarcandoId(id);
    try {
      const { error } = await supabase.rpc('marcar_alteracoes_vistas', { p_ids: [id] });
      if (error) {
        showError('Não foi possível marcar como vista: ' + error.message);
        return;
      }
      const agora = new Date().toISOString();
      setLinhas((prev) => (prev || []).map((l) => (l.id === id ? { ...l, vista_em: agora, vista_por: userId } : l)));
      setTotalPorVer((prev) => Math.max(0, prev - 1));
      avisarAlteracoesVistas();
    } finally {
      setMarcandoId(null);
    }
  };

  const handleMarcarTodasVistas = async () => {
    if (marcandoTodas) return;
    const ids = linhasFiltradas.filter((l) => !l.vista_em).map((l) => l.id);
    if (ids.length === 0) return;
    setMarcandoTodas(true);
    try {
      const { error } = await supabase.rpc('marcar_alteracoes_vistas', { p_ids: ids });
      if (error) {
        showError('Não foi possível marcar todas como vistas: ' + error.message);
        return;
      }
      const agora = new Date().toISOString();
      const idsSet = new Set(ids);
      setLinhas((prev) => (prev || []).map((l) => (idsSet.has(l.id) ? { ...l, vista_em: agora, vista_por: userId } : l)));
      setTotalPorVer((prev) => Math.max(0, prev - ids.length));
      avisarAlteracoesVistas();
      showSuccess(`${ids.length} ${pl(ids.length, 'alteração marcada como vista', 'alterações marcadas como vistas')}.`);
    } finally {
      setMarcandoTodas(false);
    }
  };

  const handleReverter = async (linha: LinhaAlteracao) => {
    if (revertendoId || linha.revertida_em) return;
    if (!await confirmar({ titulo: 'Reverter alteração', mensagem: 'Reverter esta alteração? A sessão volta ao estado anterior.', confirmarTexto: 'Reverter', perigo: true })) return;

    setRevertendoId(linha.id);
    try {
      const { error } = await supabase.rpc('reverter_alteracao', { p_alteracao: linha.id });
      if (error) {
        showError('Não foi possível reverter: ' + error.message);
        return;
      }
      const agora = new Date().toISOString();
      setLinhas((prev) => (prev || []).map((l) => (l.id === linha.id ? { ...l, revertida_em: agora, revertida_por: userId } : l)));
      showSuccess('Alteração revertida.');
    } finally {
      setRevertendoId(null);
    }
  };

  const handleReporAluno = async (linha: LinhaAlteracao) => {
    if (repondoId || !linha.aluno_id) return;
    if (!await confirmar({ titulo: 'Repor aluno na sessão', mensagem: `Repor ${linha.contexto?.aluno || 'o aluno'} nesta sessão? Volta a contar como ativa para ele.`, confirmarTexto: 'Repor aluno' })) return;

    setRepondoId(linha.id);
    try {
      const { error } = await supabase.rpc('repor_participacao_aluno', {
        p_explicacao: linha.explicacao_id,
        p_aluno: linha.aluno_id,
      });
      if (error) {
        showError('Não foi possível repor: ' + error.message);
        return;
      }
      showSuccess(`${linha.contexto?.aluno || 'Aluno'} reposto nesta sessão.`);
    } finally {
      setRepondoId(null);
    }
  };

  if (loadingPagina) {
    return <div className="min-h-[60vh] flex items-center justify-center"><Loader2 className="animate-spin text-accent" aria-label="A carregar" /></div>;
  }

  return (
    <div className="space-y-4">
      <p className="text-secondary text-sm">Cancelamentos, remarcações e trocas de professor nas explicações.</p>

      <div className="flex flex-wrap items-end justify-between gap-3">
        <div role="group" aria-label="Ver alterações" className="flex items-center bg-page border border-border rounded-[10px] overflow-hidden p-1 w-fit">
          <button
            onClick={() => setFiltroVista('por_ver')}
            className={`min-h-10 px-4 text-sm font-medium rounded-lg transition-colors duration-150 ${filtroVista === 'por_ver' ? 'bg-accent text-on-accent' : 'text-secondary hover:text-primary'}`}
          >
            Por ver {totalPorVer > 0 ? `(${totalPorVer})` : ''}
          </button>
          <button
            onClick={() => setFiltroVista('todas')}
            className={`min-h-10 px-4 text-sm font-medium rounded-lg transition-colors duration-150 ${filtroVista === 'todas' ? 'bg-accent text-on-accent' : 'text-secondary hover:text-primary'}`}
          >
            Todas
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Filtrar por tipo"
            value={filtroTipo}
            onChange={(e) => setFiltroTipo(e.target.value as Tipo | '')}
            className="min-h-11 bg-surface border border-field-border text-primary text-sm px-3 rounded-lg transition-colors duration-150"
          >
            <option value="">Todos os tipos</option>
            <option value="cancelada">Cancelada</option>
            <option value="reativada">Reposta</option>
            <option value="horario">Mudou de hora/dia</option>
            <option value="professor">Trocou de professor</option>
            <option value="cancelada_aluno">Cancelada pelo aluno</option>
          </select>
          {linhasFiltradas.some((l) => !l.vista_em) && (
            <button
              onClick={handleMarcarTodasVistas}
              disabled={marcandoTodas}
              className="min-h-11 flex items-center gap-2 bg-accent hover:bg-accent-hover disabled:opacity-40 text-on-accent px-4 rounded-lg font-medium text-sm transition-colors duration-150"
            >
              {marcandoTodas ? <Loader2 className="animate-spin" size={16} aria-hidden="true" /> : <CheckCheck size={16} aria-hidden="true" />} Marcar todas como vistas
            </button>
          )}
        </div>
      </div>

      {loadingLista || linhas === null ? (
        <div className="flex justify-center py-10"><Loader2 className="animate-spin text-accent" aria-label="A carregar" /></div>
      ) : linhasFiltradas.length === 0 ? (
        <div className="bg-surface border border-border rounded-[10px] py-14 px-6 text-center">
          <p className="text-secondary text-sm">
            {filtroVista === 'por_ver' ? 'Sem alterações por ver.' : 'Sem alterações registadas.'}
            {filtroVista === 'por_ver' && (
              <> <button type="button" onClick={() => setFiltroVista('todas')} className="text-accent font-medium underline underline-offset-2">Ver todas as alterações</button></>
            )}
          </p>
        </div>
      ) : (
        <>
          <ul className="bg-surface border border-border rounded-[10px] divide-y divide-divider">
            {linhasVisiveis.map((l) => (
              <LinhaAlteracaoItem
                key={l.id}
                linha={l}
                nomeAutor={nomeAutor(l.autor_id)}
                aviso={avisosPorAlteracao.get(l.id)}
                podeReverter={podeReverter}
                marcando={marcandoId === l.id}
                revertendo={revertendoId === l.id}
                repondo={repondoId === l.id}
                onMarcarVista={() => handleMarcarVista(l.id)}
                onReverter={() => handleReverter(l)}
                onReporAluno={() => handleReporAluno(l)}
              />
            ))}
          </ul>

          {linhasFiltradas.length > visivel && (
            <div className="flex justify-center pt-2">
              <button
                onClick={() => setVisivel((v) => v + PAGINA)}
                className="min-h-11 text-sm font-medium text-secondary hover:text-primary bg-surface border border-field-border px-5 rounded-lg transition-colors duration-150"
              >
                Carregar mais
              </button>
            </div>
          )}
        </>
      )}

      {dialogoConfirmar}
      <StatusToast toast={toast} />
    </div>
  );
}

function BadgeTipo({ tipo }: { tipo: Tipo }) {
  const Icone = ICONE_TIPO[tipo];
  return (
    <span className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-xs font-medium ${CLASSES_TIPO[tipo]}`}>
      <Icone size={12} aria-hidden="true" /> {ROTULO_TIPO[tipo]}
    </span>
  );
}

// Uma pausa de série cancela as sessões uma a uma (motivo a começar por
// "Pausa de"), mas nunca manda mensagem individual por sessão — a família
// recebe UMA mensagem-resumo do tipo 'pausa', sem alteracao_id nenhum a
// ligar de volta a estas linhas. Sem isto, pareceria que a família nunca
// foi avisada.
function TextoAviso({ aviso, linha }: { aviso: AvisoFamilia | undefined; linha: LinhaAlteracao }) {
  if (!aviso || aviso.total === 0) {
    if (linha.tipo === 'cancelada' && linha.motivo?.startsWith('Pausa de')) {
      return <span className="text-secondary">Avisadas em resumo (pausa)</span>;
    }
    return <span className="text-secondary">Sem aviso à família</span>;
  }
  return <span>{aviso.total} mensagem{aviso.total === 1 ? '' : 'ns'} · {aviso.lidas} lida{aviso.lidas === 1 ? '' : 's'}</span>;
}

type PropsLinha = {
  linha: LinhaAlteracao;
  nomeAutor: string;
  aviso: AvisoFamilia | undefined;
  podeReverter: boolean;
  marcando: boolean;
  revertendo: boolean;
  repondo: boolean;
  onMarcarVista: () => void;
  onReverter: () => void;
  onReporAluno: () => void;
};

function Acoes({ linha, podeReverter, marcando, revertendo, repondo, onMarcarVista, onReverter, onReporAluno }: PropsLinha) {
  const classeBotao = 'min-h-11 px-1 text-sm font-medium flex items-center gap-1.5 disabled:opacity-40';
  return (
    <div className="flex items-center gap-x-4 flex-wrap">
      {!linha.vista_em && (
        <button onClick={onMarcarVista} disabled={marcando} className={`${classeBotao} text-accent hover:underline`}>
          {marcando ? <Loader2 className="animate-spin" size={14} aria-hidden="true" /> : <Eye size={14} aria-hidden="true" />} Marcar vista
        </button>
      )}
      {podeReverter && linha.tipo !== 'cancelada_aluno' && (
        <button
          onClick={onReverter}
          disabled={revertendo || !!linha.revertida_em}
          title={linha.revertida_em ? 'Já revertida' : undefined}
          className={`${classeBotao} text-danger hover:underline disabled:no-underline`}
        >
          {revertendo ? <Loader2 className="animate-spin" size={14} aria-hidden="true" /> : <RotateCcw size={14} aria-hidden="true" />} {linha.revertida_em ? 'Revertida' : 'Reverter'}
        </button>
      )}
      {podeReverter && linha.tipo === 'cancelada_aluno' && (
        <button
          onClick={onReporAluno}
          disabled={repondo}
          className={`${classeBotao} text-accent hover:underline disabled:no-underline`}
        >
          {repondo ? <Loader2 className="animate-spin" size={14} aria-hidden="true" /> : <Undo2 size={14} aria-hidden="true" />} Repor aluno
        </button>
      )}
    </div>
  );
}

function LinhaAlteracaoItem(props: PropsLinha) {
  const { linha: l, nomeAutor, aviso } = props;
  const alunos = nomesAlunosDaLinha(l);
  return (
    <li data-testid="alteracao-linha" className="px-4 md:px-6 py-3.5 flex flex-col md:flex-row md:items-start md:justify-between gap-x-6 gap-y-1">
      <div className="min-w-0 space-y-1">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <BadgeTipo tipo={l.tipo} />
          <p className="font-semibold text-[15px] text-primary break-words">{l.contexto?.disciplina || '—'}</p>
          <p className="text-sm text-secondary tabular-nums">{formatarDataHoraCompacta(l.contexto?.data, l.contexto?.hora_inicio)}</p>
        </div>
        <p className="text-sm text-secondary break-words">{alunos}</p>
        <p className="text-sm text-primary tabular-nums break-words">{resumoAntesDepois(l)}</p>
        {l.motivo && <p className="text-[13px] text-secondary break-words">«{l.motivo}»</p>}
        <p className="text-[13px] text-secondary">
          {nomeAutor} · {format(new Date(l.criada_em), 'dd/MM/yyyy HH:mm')} · <TextoAviso aviso={aviso} linha={l} />
        </p>
      </div>
      <div className="shrink-0"><Acoes {...props} /></div>
    </li>
  );
}
