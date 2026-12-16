'use client';

import { pl } from '@/lib/plural';
import { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import Link from 'next/link';
import { format } from 'date-fns';
import { supabase } from '@/lib/supabase';
import { useStatusToast, StatusToast } from '@/lib/statusToast';
import { horaOuDataMensagem, comSeparadoresDeDia, sanitizarPedidoExplicacao } from '@/lib/formatoMensagens';
import { sanitizarAlteracaoExplicacao, tituloAlteracao, linhasAlteracao, type ChaveIconeAlteracao } from '@/lib/formatoAlteracoes';
import { avisarMensagensLidas } from '@/lib/eventoMensagensAdmin';
import {
  BUCKET_ANEXOS, MAX_ANEXOS_POR_MENSAGEM, validarAnexo, higienizarNomeFicheiro,
  construirCaminhoAnexo, formatarTamanhoFicheiro, type TipoPermitido,
} from '@/lib/mensagensAnexos';
import {
  Loader2, Search, Send, ArrowLeft, ExternalLink, ChevronUp,
  FileText, HelpCircle, CalendarCheck, CheckCircle2, Clock, XCircle, Check, Paperclip, X,
  CalendarX, CalendarDays, UserCog, PauseCircle, UserX,
} from 'lucide-react';
import { useConfirmar } from '@/lib/ConfirmDialog';

const ICONES_ALTERACAO: Record<ChaveIconeAlteracao, typeof CalendarCheck> = {
  cancelada: CalendarX, reativada: CalendarCheck, hora: Clock, dia: CalendarDays, professor: UserCog, pausa: PauseCircle,
  cancelada_aluno: UserX,
};

const DIAS_SEMANA_ROTULO: Record<number, string> = { 1: 'Seg', 2: 'Ter', 3: 'Qua', 4: 'Qui', 5: 'Sex', 6: 'Sáb', 7: 'Dom' };

type Anexo = { id: string; caminho: string; nome_original: string; mime: string; tamanho: number };

type Mensagem = {
  id: string;
  aluno_id: string;
  autor: 'familia' | 'centro';
  autor_id: string | null;
  tipo: 'texto' | 'relatorio_mensal' | 'pedido_explicacao' | 'confirmacao_explicacao' | 'alteracao_explicacao';
  texto: string | null;
  payload: any;
  estado: string | null;
  explicacao_id: string | null;
  lida_pela_familia_em: string | null;
  lida_pelo_centro_em: string | null;
  criada_em: string;
  anexos?: Anexo[] | null;
};

type AnexoEscolhido = { id: string; file: File; estado: 'pendente' | 'enviado' | 'erro'; erro?: string };

type Aluno = { id: string; nome: string; ano_escolar: number | null };
type UltimaMensagem = { tipo: Mensagem['tipo']; texto: string | null; criada_em: string };
type ResumoConversa = { aluno: Aluno; ultimaMensagem: UltimaMensagem | null; naoLidas: number };

const TEXTO_MAX = 4000;
const PAGINA = 200;
const LIMITE_RESUMO = 1000;
const SELECT_MENSAGEM = '*, anexos:mensagens_anexos(*)';

/** Resumo legível da última mensagem de uma conversa, por tipo (nunca «[mensagem]»). */
function resumoUltimaMensagem(m: UltimaMensagem | null): string {
  if (!m) return 'Sem mensagens';
  switch (m.tipo) {
    case 'texto': return m.texto && m.texto.trim() ? m.texto : 'Anexo';
    case 'relatorio_mensal': return 'Relatório enviado';
    case 'pedido_explicacao': return 'Pedido de explicação';
    case 'confirmacao_explicacao': return 'Explicação confirmada';
    case 'alteracao_explicacao': return 'Alteração a uma explicação';
    default: return 'Mensagem';
  }
}

function ChipPedido({ estado }: { estado: string | null }) {
  const valor = (estado || 'pendente').toLowerCase();
  if (valor === 'marcada') {
    return <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-xs font-medium bg-success-bg text-success"><CheckCircle2 size={12} aria-hidden="true" /> Marcada</span>;
  }
  if (valor === 'recusada') {
    return <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-xs font-medium bg-danger-bg text-danger"><XCircle size={12} aria-hidden="true" /> Recusada</span>;
  }
  return <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-xs font-medium bg-warning-bg text-warning"><Clock size={12} aria-hidden="true" /> Pendente</span>;
}

function TagAnexo({ anexo, showError }: { anexo: Anexo; showError: (msg: string) => void }) {
  const [abrindo, setAbrindo] = useState(false);

  // Separador aberto de forma SÍNCRONA dentro do clique (ver nota igual no
  // lado da família) — Safari bloqueia window.open() depois de um await,
  // mesmo dentro de um handler de clique.
  const handleAbrir = () => {
    if (abrindo) return;
    const novaJanela = window.open('', '_blank');
    if (!novaJanela) {
      showError('O browser bloqueou o separador. Permite pop-ups para abrir anexos.');
      return;
    }
    try { novaJanela.opener = null; } catch {}
    setAbrindo(true);
    (async () => {
      try {
        const { data, error } = await supabase.storage.from(BUCKET_ANEXOS).createSignedUrl(anexo.caminho, 60);
        if (error || !data?.signedUrl) {
          novaJanela.close();
          showError('Não foi possível abrir o anexo: ' + (error?.message || 'sem URL'));
          return;
        }
        novaJanela.location.href = data.signedUrl;
      } catch (e: any) {
        novaJanela.close();
        showError('Não foi possível abrir o anexo: ' + (e?.message || 'erro inesperado'));
      } finally {
        setAbrindo(false);
      }
    })();
  };

  return (
    <button
      onClick={handleAbrir}
      disabled={abrindo}
      className="inline-flex items-center gap-1.5 text-xs font-medium px-2.5 py-1.5 rounded-md border border-current/20 bg-black/10 hover:bg-black/20 transition-colors duration-150 disabled:opacity-50"
    >
      {abrindo ? <Loader2 className="animate-spin" size={10} /> : <Paperclip size={10} />}
      {anexo.nome_original} · {formatarTamanhoFicheiro(anexo.tamanho)}
    </button>
  );
}

function CartaoMensagem({ msg, nomeAutorCentro, showError }: { msg: Mensagem; nomeAutorCentro: string | null; showError: (msg: string) => void }) {
  const doCentro = msg.autor === 'centro';
  const base = 'max-w-[85%] rounded-[10px] p-3 space-y-1.5';
  const estilo = doCentro ? `${base} bg-accent text-on-accent ml-auto` : `${base} bg-surface border border-border text-primary`;

  const rodape = (
    <p className={`text-[13px] font-normal ${doCentro ? 'text-on-accent/70' : 'text-secondary'}`}>
      {doCentro && nomeAutorCentro ? `${nomeAutorCentro} · ` : ''}{horaOuDataMensagem(msg.criada_em)}
    </p>
  );
  const anexos = (msg.anexos || []).length > 0 && (
    <div className="flex flex-wrap gap-1.5">
      {(msg.anexos || []).map((a) => <TagAnexo key={a.id} anexo={a} showError={showError} />)}
    </div>
  );

  if (msg.tipo === 'texto') {
    return (
      <div className={estilo}>
        <p className="text-sm whitespace-pre-wrap break-words">{msg.texto}</p>
        {anexos}
        {rodape}
      </div>
    );
  }

  if (msg.tipo === 'relatorio_mensal') {
    const p = msg.payload || {};
    return (
      <div className={estilo}>
        <div className="flex items-center gap-1.5"><FileText size={13} /><p className="font-normal text-[13px]">Relatório mensal</p></div>
        <div className="text-[13px] space-y-0.5">
          {p.mes != null && p.ano != null && <p>Período: {String(p.mes).padStart(2, '0')}/{p.ano}</p>}
          {p.horas != null && <p>Horas: {p.horas}</p>}
          {p.sessoes != null && <p>Sessões: {p.sessoes}</p>}
          {p.disciplina_principal && <p>Disciplina: {p.disciplina_principal}</p>}
        </div>
        {anexos}
        {rodape}
      </div>
    );
  }

  if (msg.tipo === 'pedido_explicacao') {
    const p = sanitizarPedidoExplicacao(msg.payload);
    return (
      <div className={estilo}>
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5"><HelpCircle size={13} /><p className="font-normal text-[13px]">Pedido de explicação</p></div>
          <ChipPedido estado={msg.estado} />
        </div>
        {p.disciplina && <p className="text-[13px]">{p.disciplina}{p.anoEscolar ? ` · ${p.anoEscolar}.º ano` : ''}</p>}
        {p.dias.length > 0 && <p className="text-[13px]">Dias: {p.dias.map((d) => DIAS_SEMANA_ROTULO[d] ?? d).join(', ')}</p>}
        {p.horario && <p className="text-[13px]">Horário: {p.horario}</p>}
        {p.nota && <p className="text-[13px]">"{p.nota}"</p>}
        {anexos}
        {rodape}
      </div>
    );
  }

  if (msg.tipo === 'alteracao_explicacao') {
    const a = sanitizarAlteracaoExplicacao(msg.payload);
    if (!a) {
      return (
        <div className={estilo}>
          <div className="flex items-center gap-1.5"><CalendarDays size={13} /><p className="font-normal text-[13px]">Alteração a uma explicação</p></div>
          {rodape}
        </div>
      );
    }
    const Icone = ICONES_ALTERACAO[a.icone];
    return (
      <div className={estilo}>
        <div className="flex items-center gap-1.5"><Icone size={13} /><p className="font-normal text-[13px]">{tituloAlteracao(a)}</p></div>
        <div className="text-[13px] space-y-0.5">
          {linhasAlteracao(a).map((linha, i) => <p key={i}>{linha}</p>)}
        </div>
        {rodape}
      </div>
    );
  }

  const p = msg.payload || {};
  return (
    <div className={estilo}>
      <div className="flex items-center gap-1.5"><CalendarCheck size={13} /><p className="font-normal text-[13px]">Explicação confirmada</p></div>
      <div className="text-[13px] space-y-0.5">
        {p.data && <p>Data: {format(new Date(p.data + 'T00:00:00'), 'dd/MM/yyyy')}</p>}
        {p.hora_inicio && <p>Hora: {p.hora_inicio}</p>}
        {p.professor && <p>Professor: {p.professor}</p>}
      </div>
      {anexos}
      {rodape}
    </div>
  );
}

export default function MensagensAdminPage() {
  const { toast, showError } = useStatusToast();
  const { confirmar, dialogoConfirmar } = useConfirmar();

  const [loading, setLoading] = useState(true);
  const [centroId, setCentroId] = useState<string | null>(null);
  const [role, setRole] = useState<string | null>(null);
  const [recusandoId, setRecusandoId] = useState<string | null>(null);
  const [resumos, setResumos] = useState<Map<string, ResumoConversa>>(new Map());
  const [mensagensPorAluno, setMensagensPorAluno] = useState<Map<string, Mensagem[]>>(new Map());
  const [temAnterioresPorAluno, setTemAnterioresPorAluno] = useState<Map<string, boolean>>(new Map());
  const [nomesStaff, setNomesStaff] = useState<Map<string, string>>(new Map());
  const [alunoSelecionadoId, setAlunoSelecionadoId] = useState<string | null>(null);
  const [filtro, setFiltro] = useState<'todas' | 'nao_lidas'>('todas');
  const [pesquisa, setPesquisa] = useState('');
  const [texto, setTexto] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [anexosEscolhidos, setAnexosEscolhidos] = useState<AnexoEscolhido[]>([]);
  const [carregandoAnteriores, setCarregandoAnteriores] = useState(false);

  const isFetchingRef = useRef(false);
  const fetchPendingRef = useRef(false);
  const enviandoRef = useRef(false);
  const fimRef = useRef<HTMLDivElement | null>(null);
  const mensagemCriadaIdRef = useRef<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const alunoSelecionadoIdRef = useRef<string | null>(null);
  alunoSelecionadoIdRef.current = alunoSelecionadoId;
  const mensagensPorAlunoRef = useRef(mensagensPorAluno);
  mensagensPorAlunoRef.current = mensagensPorAluno;
  const nomesStaffRef = useRef(nomesStaff);
  nomesStaffRef.current = nomesStaff;

  // Lista de conversas: última mensagem e nº de não lidas por aluno, em
  // consultas separadas e sempre limitadas — nunca um SELECT * às mensagens
  // todas do centro (o PostgREST corta em 1000 linhas pela ordem do SELECT,
  // o que devolveria as MAIS ANTIGAS e não as recentes).
  const carregarListaConversas = useCallback(async (centro_id: string) => {
    if (isFetchingRef.current) {
      fetchPendingRef.current = true;
      return;
    }
    isFetchingRef.current = true;
    try {
      const [
        { data: alunosData, error: erroAlunos },
        { data: ultimasData, error: erroUltimas },
        { data: naoLidasData, error: erroNaoLidas },
      ] = await Promise.all([
        // Sem inativos nem apagados (apagados têm sempre ativo=false).
        supabase.from('alunos').select('id, nome, ano_escolar').eq('centro_id', centro_id).eq('ativo', true).order('nome'),
        supabase.from('mensagens').select('aluno_id, tipo, texto, criada_em').eq('centro_id', centro_id).order('criada_em', { ascending: false }).limit(LIMITE_RESUMO),
        supabase.from('mensagens').select('aluno_id').eq('centro_id', centro_id).eq('autor', 'familia').is('lida_pelo_centro_em', null).limit(LIMITE_RESUMO),
      ]);

      if (erroAlunos || erroUltimas || erroNaoLidas) {
        showError('Não foi possível carregar as conversas: ' + (erroAlunos || erroUltimas || erroNaoLidas)!.message);
        return;
      }

      const ultimaPorAluno = new Map<string, UltimaMensagem>();
      for (const m of (ultimasData || []) as any[]) {
        if (!ultimaPorAluno.has(m.aluno_id)) ultimaPorAluno.set(m.aluno_id, { tipo: m.tipo, texto: m.texto, criada_em: m.criada_em });
      }
      const naoLidasPorAluno = new Map<string, number>();
      for (const m of (naoLidasData || []) as any[]) {
        naoLidasPorAluno.set(m.aluno_id, (naoLidasPorAluno.get(m.aluno_id) || 0) + 1);
      }

      const mapa = new Map<string, ResumoConversa>();
      for (const aluno of (alunosData || []) as Aluno[]) {
        mapa.set(aluno.id, { aluno, ultimaMensagem: ultimaPorAluno.get(aluno.id) ?? null, naoLidas: naoLidasPorAluno.get(aluno.id) ?? 0 });
      }
      setResumos(mapa);
    } finally {
      isFetchingRef.current = false;
      if (fetchPendingRef.current) {
        fetchPendingRef.current = false;
        carregarListaConversas(centro_id);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showError]);

  // Mensagens de UMA conversa — últimas PAGINA, e marca como lidas (num só
  // update) as da família ainda não lidas pelo centro.
  const carregarConversa = useCallback(async (alunoId: string) => {
    const { data, error } = await supabase
      .from('mensagens')
      .select(SELECT_MENSAGEM)
      .eq('aluno_id', alunoId)
      .order('criada_em', { ascending: false })
      .limit(PAGINA);

    if (error) {
      showError('Não foi possível carregar a conversa: ' + error.message);
      return;
    }

    let lista = ((data || []) as Mensagem[]).slice().reverse();
    setTemAnterioresPorAluno((atual) => new Map(atual).set(alunoId, (data || []).length === PAGINA));

    const haNaoLidas = lista.some((m) => m.autor === 'familia' && !m.lida_pelo_centro_em);
    if (haNaoLidas) {
      const { data: marcadas, error: erroMarcar } = await supabase
        .from('mensagens')
        .update({ lida_pelo_centro_em: new Date().toISOString() })
        .eq('aluno_id', alunoId)
        .eq('autor', 'familia')
        .is('lida_pelo_centro_em', null)
        .select();

      if (erroMarcar) {
        showError('Não foi possível marcar as mensagens como lidas: ' + erroMarcar.message);
      } else if (marcadas) {
        const porId = new Map(marcadas.map((m) => [m.id, m]));
        lista = lista.map((m) => (porId.has(m.id) ? { ...m, ...porId.get(m.id) } : m));
        avisarMensagensLidas();
        setResumos((atual) => {
          const copia = new Map(atual);
          const r = copia.get(alunoId);
          if (r) copia.set(alunoId, { ...r, naoLidas: 0 });
          return copia;
        });
      }
    }

    setMensagensPorAluno((atual) => new Map(atual).set(alunoId, lista));

    const faltam = new Set<string>();
    for (const m of lista) {
      if (m.autor === 'centro' && m.autor_id && !nomesStaffRef.current.has(m.autor_id)) faltam.add(m.autor_id);
    }
    if (faltam.size > 0) {
      const { data: staffData } = await supabase.from('staff').select('id, name').in('id', Array.from(faltam));
      if (staffData) {
        setNomesStaff((atual) => {
          const copia = new Map(atual);
          staffData.forEach((s: any) => copia.set(s.id, s.name));
          return copia;
        });
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showError]);

  const carregarAnteriores = useCallback(async (alunoId: string) => {
    if (carregandoAnteriores) return;
    const atuais = mensagensPorAlunoRef.current.get(alunoId);
    if (!atuais || atuais.length === 0) return;

    setCarregandoAnteriores(true);
    try {
      const maisAntiga = atuais[0];
      const { data, error } = await supabase
        .from('mensagens')
        .select(SELECT_MENSAGEM)
        .eq('aluno_id', alunoId)
        .lt('criada_em', maisAntiga.criada_em)
        .order('criada_em', { ascending: false })
        .limit(PAGINA);

      if (error) {
        showError('Não foi possível carregar mensagens anteriores: ' + error.message);
        return;
      }

      const novas = ((data || []) as Mensagem[]).slice().reverse();
      setTemAnterioresPorAluno((atual) => new Map(atual).set(alunoId, (data || []).length === PAGINA));
      setMensagensPorAluno((atual) => {
        const copia = new Map(atual);
        copia.set(alunoId, [...novas, ...(copia.get(alunoId) || [])]);
        return copia;
      });
    } finally {
      setCarregandoAnteriores(false);
    }
  }, [carregandoAnteriores, showError]);

  useEffect(() => {
    (async () => {
      try {
        const { data: { user } } = await supabase.auth.getUser();
        const centro_id = user?.app_metadata?.centro_id ?? null;
        setCentroId(centro_id);
        setRole(user?.app_metadata?.role?.toLowerCase() ?? null);
        if (centro_id) await carregarListaConversas(centro_id);
      } finally {
        setLoading(false);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Atualização por refetch ao ganhar foco e a cada 30s enquanto o
  // separador está visível — sem realtime, igual ao lado da família.
  // Atualiza a lista de conversas e, se houver uma aberta, também essa.
  useEffect(() => {
    if (!centroId) return;
    const atualizarTudo = () => {
      carregarListaConversas(centroId);
      if (alunoSelecionadoIdRef.current) carregarConversa(alunoSelecionadoIdRef.current);
    };

    const aoFocar = () => atualizarTudo();
    window.addEventListener('focus', aoFocar);

    let intervalo: ReturnType<typeof setInterval> | null = null;
    const geriIntervalo = () => {
      if (document.visibilityState === 'visible') {
        if (!intervalo) intervalo = setInterval(atualizarTudo, 30000);
      } else if (intervalo) {
        clearInterval(intervalo);
        intervalo = null;
      }
    };
    geriIntervalo();
    document.addEventListener('visibilitychange', geriIntervalo);

    return () => {
      window.removeEventListener('focus', aoFocar);
      document.removeEventListener('visibilitychange', geriIntervalo);
      if (intervalo) clearInterval(intervalo);
    };
  }, [centroId, carregarListaConversas, carregarConversa]);

  const listaConversas = useMemo(() => {
    let lista = Array.from(resumos.values());
    if (filtro === 'nao_lidas') lista = lista.filter((c) => c.naoLidas > 0);
    if (pesquisa.trim()) {
      const termo = pesquisa.trim().toLowerCase();
      lista = lista.filter((c) => c.aluno.nome.toLowerCase().includes(termo));
    }
    return lista.sort((a, b) => {
      const ta = a.ultimaMensagem?.criada_em;
      const tb = b.ultimaMensagem?.criada_em;
      if (ta && tb) return tb.localeCompare(ta);
      if (ta) return -1;
      if (tb) return 1;
      return a.aluno.nome.localeCompare(b.aluno.nome);
    });
  }, [resumos, filtro, pesquisa]);

  const totalNaoLidas = useMemo(() => Array.from(resumos.values()).reduce((soma, c) => soma + c.naoLidas, 0), [resumos]);

  const resumoAtivo = alunoSelecionadoId ? resumos.get(alunoSelecionadoId) ?? null : null;
  const mensagensAtivas = alunoSelecionadoId ? mensagensPorAluno.get(alunoSelecionadoId) ?? null : null;
  const temAnterioresAtivo = alunoSelecionadoId ? temAnterioresPorAluno.get(alunoSelecionadoId) ?? false : false;

  const abrirConversa = useCallback((alunoId: string) => {
    setAlunoSelecionadoId(alunoId);
    // Composição é por conversa — trocar de aluno nunca arrasta anexos
    // escolhidos ou uma mensagem a meio do envio para a conversa errada.
    setTexto('');
    setAnexosEscolhidos([]);
    mensagemCriadaIdRef.current = null;
    carregarConversa(alunoId);
  }, [carregarConversa]);

  useEffect(() => {
    fimRef.current?.scrollIntoView({ behavior: 'auto' });
  }, [alunoSelecionadoId, mensagensAtivas?.length]);

  const handleEscolherFicheiros = (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const livres = MAX_ANEXOS_POR_MENSAGEM - anexosEscolhidos.length;
    if (livres <= 0) {
      showError(`Só podes anexar até ${MAX_ANEXOS_POR_MENSAGEM} ficheiros por mensagem.`);
      return;
    }
    const escolhidos: AnexoEscolhido[] = [];
    for (const file of Array.from(files)) {
      if (escolhidos.length >= livres) {
        showError(`Só podes anexar até ${MAX_ANEXOS_POR_MENSAGEM} ficheiros por mensagem.`);
        break;
      }
      const erro = validarAnexo(file);
      if (erro) { showError(`${file.name}: ${erro}`); continue; }
      escolhidos.push({ id: crypto.randomUUID(), file, estado: 'pendente' });
    }
    if (escolhidos.length > 0) setAnexosEscolhidos((atual) => [...atual, ...escolhidos]);
  };

  const handleRemoverAnexo = (id: string) => {
    setAnexosEscolhidos((atual) => atual.filter((a) => a.id !== id));
  };

  // Mesma lógica do lado da família: só reenvia o que ainda não ficou
  // "enviado"; se a linha em mensagens_anexos falhar depois do upload ter
  // corrido bem, apaga o ficheiro órfão do bucket antes de marcar erro.
  const enviarAnexosPendentes = async (mensagemId: string, alunoId: string, lista: AnexoEscolhido[]): Promise<AnexoEscolhido[]> => {
    const resultado: AnexoEscolhido[] = [];
    for (const anexo of lista) {
      if (anexo.estado === 'enviado') { resultado.push(anexo); continue; }

      const caminho = construirCaminhoAnexo(centroId || '', alunoId, anexo.file.name, anexo.file.type as TipoPermitido);
      const { error: erroUpload } = await supabase.storage.from(BUCKET_ANEXOS).upload(caminho, anexo.file, { contentType: anexo.file.type });
      if (erroUpload) {
        resultado.push({ ...anexo, estado: 'erro', erro: erroUpload.message });
        continue;
      }

      const { data: linha, error: erroLinha } = await supabase
        .from('mensagens_anexos')
        .insert({
          mensagem_id: mensagemId,
          caminho,
          nome_original: higienizarNomeFicheiro(anexo.file.name),
          mime: anexo.file.type,
          tamanho: anexo.file.size,
        })
        .select()
        .single();

      if (erroLinha) {
        await supabase.storage.from(BUCKET_ANEXOS).remove([caminho]);
        resultado.push({ ...anexo, estado: 'erro', erro: erroLinha.message });
        continue;
      }

      setMensagensPorAluno((atual) => {
        const copia = new Map(atual);
        const lista2 = copia.get(alunoId);
        if (lista2) copia.set(alunoId, lista2.map((m) => (m.id === mensagemId ? { ...m, anexos: [...(m.anexos || []), linha as Anexo] } : m)));
        return copia;
      });
      resultado.push({ ...anexo, estado: 'enviado' });
    }
    return resultado;
  };

  const handleEnviar = async () => {
    if (enviandoRef.current || !alunoSelecionadoId) return;
    const limpo = texto.trim();
    if (!limpo && anexosEscolhidos.length === 0) return;
    if (limpo.length > TEXTO_MAX) return;

    enviandoRef.current = true;
    setEnviando(true);
    try {
      let mensagemId = mensagemCriadaIdRef.current;

      if (!mensagemId) {
        const textoFinal = limpo || (
          anexosEscolhidos.length === 1
            ? `Anexo: ${higienizarNomeFicheiro(anexosEscolhidos[0].file.name)}`
            : `${anexosEscolhidos.length} anexos`
        );

        const { data, error } = await supabase
          .from('mensagens')
          .insert({ aluno_id: alunoSelecionadoId, tipo: 'texto', texto: textoFinal })
          .select(SELECT_MENSAGEM)
          .single();

        if (error) {
          showError('Não foi possível enviar a mensagem: ' + error.message);
          return;
        }

        mensagemId = data.id;
        mensagemCriadaIdRef.current = mensagemId;
        setMensagensPorAluno((atual) => {
          const copia = new Map(atual);
          copia.set(alunoSelecionadoId, [...(copia.get(alunoSelecionadoId) || []), data as Mensagem]);
          return copia;
        });
        setResumos((atual) => {
          const copia = new Map(atual);
          const r = copia.get(alunoSelecionadoId);
          if (r) copia.set(alunoSelecionadoId, { ...r, ultimaMensagem: { tipo: 'texto', texto: textoFinal, criada_em: (data as Mensagem).criada_em } });
          return copia;
        });
        setTexto('');
      }

      if (anexosEscolhidos.length > 0) {
        const atualizados = await enviarAnexosPendentes(mensagemId!, alunoSelecionadoId, anexosEscolhidos);
        setAnexosEscolhidos(atualizados);
        const falhas = atualizados.filter((a) => a.estado === 'erro').length;
        if (falhas > 0) {
          showError(`Mensagem enviada, mas ${pl(falhas, '1 anexo falhou', `${falhas} anexos falharam`)} — toca em enviar para tentar outra vez.`);
          return;
        }
      }

      mensagemCriadaIdRef.current = null;
      setAnexosEscolhidos([]);
    } finally {
      enviandoRef.current = false;
      setEnviando(false);
    }
  };

  const handleRecusar = async (msg: Mensagem) => {
    if (recusandoId || !alunoSelecionadoId) return;
    if (!await confirmar({ titulo: 'Recusar pedido de explicação', mensagem: 'Recusar este pedido de explicação? A família não recebe nenhuma mensagem automática — se quiseres explicar o motivo, responde em texto.', confirmarTexto: 'Recusar pedido', perigo: true })) return;

    setRecusandoId(msg.id);
    try {
      const { data, error } = await supabase
        .from('mensagens')
        .update({ estado: 'recusada' })
        .eq('id', msg.id)
        .select()
        .single();

      if (error) {
        showError('Não foi possível recusar o pedido: ' + error.message);
        return;
      }

      setMensagensPorAluno((atual) => {
        const copia = new Map(atual);
        const lista = copia.get(alunoSelecionadoId);
        if (lista) copia.set(alunoSelecionadoId, lista.map((m) => (m.id === msg.id ? (data as Mensagem) : m)));
        return copia;
      });
    } finally {
      setRecusandoId(null);
    }
  };

  if (loading) {
    return <div className="min-h-[60vh] flex items-center justify-center"><Loader2 className="animate-spin text-accent" aria-label="A carregar" /></div>;
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-primary flex items-center gap-3 font-serif font-semibold text-[30px] md:text-4xl tracking-[-0.015em] leading-[1.1]">
          Mensagens
          {totalNaoLidas > 0 && (
            <span aria-label={`${totalNaoLidas} por ler`} className="bg-danger text-on-danger text-xs font-medium min-w-5 h-5 px-1.5 rounded-full flex items-center justify-center">{totalNaoLidas}</span>
          )}
        </h1>
        <p className="text-secondary text-sm mt-1.5">
          {listaConversas.length} {listaConversas.length === 1 ? 'conversa' : 'conversas'} com famílias · {totalNaoLidas > 0 ? `${totalNaoLidas} por ler` : 'tudo lido'}
        </p>
      </div>

      <div className="bg-surface border border-border rounded-[10px] overflow-hidden grid md:grid-cols-[320px_1fr] min-h-[65vh]">
        {/* Lista de conversas */}
        <div className={`border-r border-border flex flex-col ${alunoSelecionadoId ? 'hidden md:flex' : 'flex'}`}>
          <div className="p-4 border-b border-border space-y-3">
            <div className="relative">
              <Search size={16} aria-hidden="true" className="absolute left-3 top-1/2 -translate-y-1/2 text-secondary" />
              <input
                aria-label="Pesquisar aluno"
                value={pesquisa}
                onChange={(e) => setPesquisa(e.target.value)}
                placeholder="Nome do aluno"
                className="w-full min-h-11 bg-surface border border-field-border text-primary text-[15px] pl-10 pr-3 rounded-lg placeholder:text-secondary transition-colors duration-150"
              />
            </div>
            <div className="flex gap-2">
              <button
                onClick={() => setFiltro('todas')}
                className={`flex-1 min-h-11 px-3 rounded-lg text-sm font-medium border transition-colors duration-150 ${filtro === 'todas' ? 'bg-accent text-on-accent border-accent' : 'bg-surface text-secondary border-field-border hover:bg-raised'}`}
              >
                Todas
              </button>
              <button
                onClick={() => setFiltro('nao_lidas')}
                className={`flex-1 min-h-11 px-3 rounded-lg text-sm font-medium border transition-colors duration-150 ${filtro === 'nao_lidas' ? 'bg-accent text-on-accent border-accent' : 'bg-surface text-secondary border-field-border hover:bg-raised'}`}
              >
                Não lidas
              </button>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto">
            {listaConversas.length === 0 ? (
              <p className="text-secondary text-sm text-center p-6">{pesquisa || filtro === 'nao_lidas' ? 'Nenhuma conversa com estes filtros.' : 'Ainda não há conversas. Quando uma família escrever, aparece aqui.'}</p>
            ) : (
              listaConversas.map((c) => (
                <button
                  key={c.aluno.id}
                  onClick={() => abrirConversa(c.aluno.id)}
                  className={`w-full text-left min-h-[64px] px-4 py-3 border-b border-divider flex items-center justify-between gap-3 transition-colors duration-150 ${alunoSelecionadoId === c.aluno.id ? 'bg-accent-soft' : 'hover:bg-raised'}`}
                >
                  <div className="min-w-0">
                    <p className="font-semibold text-[15px] leading-snug text-primary break-words">{c.aluno.nome}{c.aluno.ano_escolar ? ` · ${c.aluno.ano_escolar}.º ano` : ''}</p>
                    <p className="text-[13px] text-secondary truncate">
                      {resumoUltimaMensagem(c.ultimaMensagem)}
                    </p>
                  </div>
                  <div className="shrink-0 text-right space-y-1">
                    {c.ultimaMensagem && <p className="text-[13px] text-secondary tabular-nums">{horaOuDataMensagem(c.ultimaMensagem.criada_em)}</p>}
                    {c.naoLidas > 0 && (
                      <span className="bg-danger text-on-danger text-xs font-medium min-w-5 h-5 px-1.5 rounded-full flex items-center justify-center ml-auto">{c.naoLidas}</span>
                    )}
                  </div>
                </button>
              ))
            )}
          </div>
        </div>

        {/* Conversa ativa */}
        <div className={`flex flex-col ${alunoSelecionadoId ? 'flex' : 'hidden md:flex'}`}>
          {!resumoAtivo ? (
            <div className="flex-1 flex items-center justify-center text-secondary text-sm">Seleciona uma conversa à esquerda para a ler e responder.</div>
          ) : (
            <>
              <div className="p-4 border-b border-border flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <button onClick={() => setAlunoSelecionadoId(null)} aria-label="Voltar às conversas" className="md:hidden min-h-11 min-w-11 flex items-center justify-center text-secondary shrink-0"><ArrowLeft size={18} aria-hidden="true" /></button>
                  <p className="font-semibold text-primary break-words">{resumoAtivo.aluno.nome}{resumoAtivo.aluno.ano_escolar ? ` · ${resumoAtivo.aluno.ano_escolar}.º ano` : ''}</p>
                </div>
                <Link href={`/admin/alunos/ficha?id=${resumoAtivo.aluno.id}`} aria-label="Abrir ficha do aluno" className="min-h-11 min-w-11 flex items-center justify-center text-secondary hover:text-accent transition-colors duration-150 shrink-0" title="Abrir ficha do aluno">
                  <ExternalLink size={16} aria-hidden="true" />
                </Link>
              </div>

              <div className="flex-1 overflow-y-auto p-4 space-y-2.5">
                {mensagensAtivas === null ? (
                  <div className="flex justify-center py-10"><Loader2 className="animate-spin text-accent" /></div>
                ) : mensagensAtivas.length === 0 ? (
                  <p className="text-secondary text-sm text-center pt-10">Ainda não há mensagens com este aluno. Escreve a primeira em baixo.</p>
                ) : (
                  <>
                    {temAnterioresAtivo && (
                      <div className="flex justify-center pb-2">
                        <button
                          onClick={() => { if (alunoSelecionadoId) carregarAnteriores(alunoSelecionadoId); }}
                          disabled={carregandoAnteriores}
                          className="min-h-11 flex items-center gap-1.5 text-sm font-medium text-secondary hover:text-primary bg-surface border border-field-border px-4 rounded-lg transition-colors duration-150 disabled:opacity-50"
                        >
                          {carregandoAnteriores ? <Loader2 className="animate-spin" size={12} /> : <ChevronUp size={12} />}
                          Carregar anteriores
                        </button>
                      </div>
                    )}
                    {comSeparadoresDeDia(mensagensAtivas).map((it) =>
                      it.tipo === 'separador' ? (
                        <div key={it.chave} className="flex justify-center py-1">
                          <span className="text-xs font-medium text-secondary bg-raised px-3 py-1 rounded-md">
                            {it.rotulo}
                          </span>
                        </div>
                      ) : (
                        <div key={it.chave} className="space-y-1.5">
                          <CartaoMensagem msg={it.item} nomeAutorCentro={it.item.autor_id ? nomesStaff.get(it.item.autor_id) ?? null : null} showError={showError} />
                          {role === 'admin' && it.item.tipo === 'pedido_explicacao' && (it.item.estado ?? 'pendente') === 'pendente' && (
                            <div className="flex gap-2 max-w-[85%]">
                              <Link
                                href={`/admin/explicacoes?pedido=${it.item.id}`}
                                className="flex-1 min-h-11 flex items-center justify-center gap-1.5 bg-success-bg text-success border border-success/30 px-3 rounded-lg text-sm font-medium hover:bg-success/10 transition-colors duration-150"
                              >
                                <Check size={14} aria-hidden="true" /> Marcar
                              </Link>
                              <button
                                onClick={() => handleRecusar(it.item)}
                                disabled={recusandoId === it.item.id}
                                className="flex-1 min-h-11 flex items-center justify-center gap-1.5 bg-danger-bg text-danger border border-danger/30 px-3 rounded-lg text-sm font-medium hover:bg-danger/10 transition-colors duration-150 disabled:opacity-50"
                              >
                                {recusandoId === it.item.id ? <Loader2 className="animate-spin" size={14} aria-hidden="true" /> : <XCircle size={14} aria-hidden="true" />} Recusar
                              </button>
                            </div>
                          )}
                        </div>
                      )
                    )}
                  </>
                )}
                <div ref={fimRef} />
              </div>

              <div className="p-4 border-t border-border space-y-2">
                {anexosEscolhidos.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {anexosEscolhidos.map((a) => (
                      <span
                        key={a.id}
                        className={`inline-flex items-center gap-1.5 text-xs font-medium px-2.5 py-1.5 rounded-md border ${
                          a.estado === 'erro' ? 'bg-danger-bg text-danger border-danger/30'
                            : a.estado === 'enviado' ? 'bg-success-bg text-success border-success/30'
                            : 'bg-raised text-secondary border-border'
                        }`}
                      >
                        <Paperclip size={10} />
                        {higienizarNomeFicheiro(a.file.name)} · {formatarTamanhoFicheiro(a.file.size)}
                        {a.estado !== 'enviado' && (
                          <button onClick={() => handleRemoverAnexo(a.id)} className="min-h-6 min-w-6 flex items-center justify-center hover:text-danger" aria-label="Remover anexo" title="Remover">
                            <X size={12} aria-hidden="true" />
                          </button>
                        )}
                      </span>
                    ))}
                  </div>
                )}
                <div className="flex items-end gap-2">
                  <input
                    ref={fileInputRef}
                    type="file"
                    multiple
                    accept="application/pdf,image/jpeg,image/png,image/webp"
                    className="hidden"
                    onChange={(e) => { handleEscolherFicheiros(e.target.files); e.target.value = ''; }}
                  />
                  <button
                    onClick={() => fileInputRef.current?.click()}
                    disabled={enviando || anexosEscolhidos.length >= MAX_ANEXOS_POR_MENSAGEM}
                    title="Anexar ficheiro"
                    aria-label="Anexar ficheiro"
                    className="min-h-11 min-w-11 bg-surface border border-field-border text-secondary hover:text-primary rounded-lg shrink-0 flex items-center justify-center transition-colors duration-150 disabled:opacity-50"
                  >
                    <Paperclip size={18} />
                  </button>
                  <textarea
                    value={texto}
                    onChange={(e) => setTexto(e.target.value)}
                    onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); handleEnviar(); } }}
                    maxLength={TEXTO_MAX}
                    rows={1}
                    placeholder="Escreve a resposta"
                    aria-label="Resposta"
                    disabled={enviando}
                    className="flex-1 min-h-11 bg-surface border border-field-border text-primary px-3 py-2.5 rounded-lg placeholder:text-secondary transition-colors duration-150 resize-none disabled:opacity-50 text-[15px]"
                  />
                  <button
                    onClick={handleEnviar}
                    disabled={enviando || (!texto.trim() && anexosEscolhidos.length === 0)}
                    aria-label="Enviar mensagem"
                    className="min-h-11 min-w-11 bg-accent hover:bg-accent-hover text-on-accent rounded-lg shrink-0 flex items-center justify-center transition-colors duration-150 disabled:opacity-50"
                  >
                    {enviando ? <Loader2 className="animate-spin" size={18} aria-hidden="true" /> : <Send size={18} aria-hidden="true" />}
                  </button>
                </div>
              </div>
            </>
          )}
        </div>
      </div>

      {dialogoConfirmar}
      <StatusToast toast={toast} />
    </div>
  );
}
