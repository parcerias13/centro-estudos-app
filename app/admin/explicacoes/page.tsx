'use client';

import { pl } from '@/lib/plural';
import { useState, useEffect, useCallback, useRef, Suspense } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { supabase } from '@/lib/supabase';
import { disciplinasComuns } from '@/lib/disciplinas';
import { formatarMoeda } from '@/lib/moeda';
import { useStatusToast, StatusToast } from '@/lib/statusToast';
import {
  ChevronLeft, ChevronRight, ChevronDown, ChevronUp, Plus, X, Loader2,
  Clock, Trash2, Save, Search, Users, AlertTriangle, HelpCircle, CalendarDays,
  CheckCheck, Ban, RotateCcw, UserCog, CalendarClock, ListTree, Bell,
} from 'lucide-react';
import { startOfWeek, endOfWeek, addWeeks, addDays, eachDayOfInterval, format, isSameDay } from 'date-fns';
import { pt } from 'date-fns/locale';
import { getHojeLisboa } from '@/lib/dataLisboa';
import { mesParaData } from '@/lib/custos';
import { tipoNoMes } from '@/lib/remuneracaoProfessores';
import { sanitizarPedidoExplicacao, type PedidoExplicacaoSeguro } from '@/lib/formatoMensagens';
import { modalidadeDoAluno, filtrarAlunosParaExplicacao, AVISO_ALUNO_SALA_ESTUDO, SEM_RESULTADOS_SO_EXPLICACOES } from '@/lib/modalidadeAlunos';
import { buscarAlunosFixosAtivos, idsDeAlunosFixos } from '@/lib/osMeusAlunos';
import { VistaTodos, EscolherProfessorModal, type CartaoProfessor } from './VistaTodos';
import CampoData from '@/lib/CampoData';
import { useConfirmar } from '@/lib/ConfirmDialog';
import { useSouProfessor } from '@/lib/useSouProfessor';
import { FILTRO_STAFF_AULAS } from '@/lib/staffAulas';

// «Nome · 7.º ano» — mesmo rótulo em toda a página (lista de alunos da
// modal, banners de pedidos, e os nomes mostrados no detalhe da sessão).
const rotuloAluno = (nome: string, anoEscolar: number | null | undefined) =>
  anoEscolar ? `${nome} · ${anoEscolar}.º ano` : nome;

const getNomeAluno = (ea: any) => {
  const aluno = Array.isArray(ea.alunos) ? ea.alunos[0] : ea.alunos;
  if (!aluno?.nome) return 'Desconhecido';
  return rotuloAluno(aluno.nome, aluno.ano_escolar);
};

const DIAS_SEMANA_EXTENSO: Record<number, string> = {
  1: 'Segunda-feira', 2: 'Terça-feira', 3: 'Quarta-feira', 4: 'Quinta-feira',
  5: 'Sexta-feira', 6: 'Sábado', 7: 'Domingo',
};

// Próxima data (hoje incluído) em que cai o dia da semana pedido —
// convenção 1=Segunda...7=Domingo, igual ao payload do pedido. Sempre a
// partir de getHojeLisboa(), nunca new Date() local.
function proximaOcorrencia(diaSemana1a7: number, hojeISO: string = getHojeLisboa()): string {
  const hoje = new Date(`${hojeISO}T00:00:00`);
  const diaSemanaHoje = hoje.getDay() === 0 ? 7 : hoje.getDay();
  let diferenca = diaSemana1a7 - diaSemanaHoje;
  if (diferenca < 0) diferenca += 7;
  return format(addDays(hoje, diferenca), 'yyyy-MM-dd');
}

// Extrai uma hora legível de texto livre ("17:00", "17h", "17h30", "depois
// das 18h") — sem correspondência clara, deixa em branco para a pessoa
// preencher à mão.
function extrairHoraDoPedido(horario: string | null): string {
  if (!horario) return '';
  const match = horario.match(/\b([01]?\d|2[0-3])[h:]([0-5]\d)?\b/i);
  if (!match) return '';
  const hora = match[1].padStart(2, '0');
  const minuto = match[2] ?? '00';
  return `${hora}:${minuto}`;
}

// Uma sessão individual cancelada tarde pelo próprio aluno fica 'ativa' e
// 'dado' (cancelar_explicacao_aluno marca-a como dada, com a duração
// prevista, para entrar nas contas sozinha) — nunca editável de volta pelo
// toggle "Sessão dada?" (ver DetalheExplicacaoModal).
function canceladaTardeIndividual(sessao: any): boolean {
  const alunos = sessao.explicacoes_alunos || [];
  return sessao.dado === true && alunos.length === 1 && alunos[0]?.cancelamento_tardio === true;
}

// Só apresentação: "Dada"/"Por dar" vêm direto de sessao.dado, sem comparar
// datas; "Cancelada" tem sempre prioridade sobre o estado de dado (uma
// sessão dada nunca fica cancelada — garantido por alterar_sessao).
// "Cancelada pelo aluno" distingue-se de uma cancelada pelo centro: só
// cancelar_explicacao_aluno escreve explicacoes_alunos.cancelado_em — uma
// sessão cancelada via alterar_sessao (admin/professor) nunca tem nenhuma
// linha de explicacoes_alunos com esse campo preenchido.
const getEstadoSessaoResumido = (sessao: any) => {
  const canceladaPeloAluno = (sessao.explicacoes_alunos || []).some((ea: any) => ea.cancelado_em);
  if (sessao.estado === 'cancelada') {
    return canceladaPeloAluno
      ? { label: 'Cancelada pelo aluno', classes: 'bg-warning' }
      : { label: 'Cancelada', classes: 'bg-muted' };
  }
  if (canceladaTardeIndividual(sessao)) {
    return { label: 'Cancelada tarde (cobrada)', classes: 'bg-danger' };
  }
  return sessao.dado
    ? { label: 'Dada', classes: 'bg-success' }
    : { label: 'Por dar', classes: 'bg-info' };
};

// Nomes separados por vírgula (sem o "· N.º ano" por nome, que rotuloAluno/
// getNomeAluno sempre acrescentam — usados tal e qual nas modais) + o ano
// escolar do grupo UMA vez só, à parte, tal como o desenho pede. Uma sessão
// em grupo é sempre do mesmo ano (validado em toggleAluno), por isso o ano
// do primeiro aluno já representa o grupo todo. Em grupo, cada aluno que
// cancelou leva a seguir "(cancelou)" ou "(cancelou tarde · cobrada)".
function nomesEAnoDaSessao(sessao: any): { nomes: string; anoEscolar: number | null } {
  const linhas = sessao.explicacoes_alunos || [];
  const emGrupo = linhas.length > 1;
  const alunos = linhas
    .map((ea: any) => ({ a: Array.isArray(ea.alunos) ? ea.alunos[0] : ea.alunos, ea }))
    .filter((x: any) => x.a);
  return {
    nomes: alunos
      .map(({ a, ea }: any) => {
        const nome = a?.nome || 'Desconhecido';
        if (!emGrupo || !ea.cancelado_em) return nome;
        return `${nome} (${ea.cancelamento_tardio ? 'cancelou tarde · cobrada' : 'cancelou'})`;
      })
      .join(', '),
    anoEscolar: alunos[0]?.a?.ano_escolar ?? null,
  };
}

// "12 a 18 out." — ou "29 set. a 5 out." quando a semana atravessa dois meses.
function intervaloSemanaLabel(inicio: Date, fim: Date): string {
  const abrev = (d: Date) => `${format(d, 'MMM', { locale: pt }).replace(/\.$/, '')}.`;
  const mesInicio = abrev(inicio);
  const mesFim = abrev(fim);
  if (mesInicio === mesFim) return `${format(inicio, 'd')} a ${format(fim, 'd')} ${mesFim}`;
  return `${format(inicio, 'd')} ${mesInicio} a ${format(fim, 'd')} ${mesFim}`;
}

// Soma horas_dadas já carregadas na semana (mesmo campo e mesma soma que
// app/admin/pagamentos/page.tsx usa) — "3 h 30", nunca em euros.
function formatarHorasResumo(totalHoras: number): string {
  const totalMinutos = Math.round(totalHoras * 60);
  const h = Math.floor(totalMinutos / 60);
  const m = totalMinutos % 60;
  return m > 0 ? `${h} h ${m}` : `${h} h`;
}

function ExplicacoesPageContent() {
  const { confirmar, dialogoConfirmar } = useConfirmar();
  const { toast, showError, showSuccess } = useStatusToast();
  const router = useRouter();
  const searchParams = useSearchParams();
  // Professor, ou admin com «Também dá aulas» (lido de staff).
  const { userId: meuId, souProfessor } = useSouProfessor();

  const [role, setRole] = useState<string | null>(null);
  const [centroId, setCentroId] = useState<string | null>(null);
  const [professores, setProfessores] = useState<any[]>([]);
  const [selectedProfessorId, setSelectedProfessorId] = useState<string | null>(null);
  // Vista «Todos» (só direção): abre por omissão. Em ?professor=<id>|todos.
  // Nesta vista selectedProfessorId fica a null.
  const [vistaTodos, setVistaTodos] = useState(false);
  const [sessoesHojeTodos, setSessoesHojeTodos] = useState<any[]>([]);
  const [resumoSemanaTodos, setResumoSemanaTodos] = useState<any[]>([]);
  const [fixasPorValidarPorProf, setFixasPorValidarPorProf] = useState<Record<string, number>>({});
  const [loadingTodos, setLoadingTodos] = useState(true);
  // Professor escolhido no passo prévio de «Nova Explicação» (vista Todos).
  const [profParaNova, setProfParaNova] = useState<string | null>(null);

  const [subjects, setSubjects] = useState<any[]>([]);
  const [alunosAtivos, setAlunosAtivos] = useState<any[]>([]);

  const [currentWeekStart, setCurrentWeekStart] = useState(() => startOfWeek(new Date(), { weekStartsOn: 1 }));
  const [sessoes, setSessoes] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [marcandoHoje, setMarcandoHoje] = useState(false);

  const [detalheSessao, setDetalheSessao] = useState<any | null>(null);
  const [novaModalOpen, setNovaModalOpen] = useState(false);
  const [pedidoPreSelecionado, setPedidoPreSelecionado] = useState<{ id: string; alunoId: string; disciplinaId: string | null; detalhe: PedidoExplicacaoSeguro } | null>(null);

  // Banner "N pedidos por marcar" — só para admin. Um professor também abre
  // esta página (para a sua própria agenda) e não tem acesso de leitura a
  // mensagens (RLS); nunca pede nem mostra nada para ele, e nunca dá erro.
  const [pedidosPendentes, setPedidosPendentes] = useState<any[]>([]);
  const [pedidosAbertos, setPedidosAbertos] = useState(false);

  // Banner "N aviso(s) de alunos por ler" — só para professor. A RLS de
  // explicacoes_alteracoes já só devolve as linhas do próprio professor
  // (contexto.professor_id === ele), por isso o filtro aqui é só por tipo e
  // por ainda não vista.
  const [avisosAlunos, setAvisosAlunos] = useState<any[]>([]);
  const [avisosAlunosAbertos, setAvisosAlunosAbertos] = useState(false);
  const [marcandoAvisosLidos, setMarcandoAvisosLidos] = useState(false);

  // Selo vermelho no botão "Fixas" (só admin) — ver efeito mais abaixo.
  const [fixasPorValidar, setFixasPorValidar] = useState(0);

  // Só apresentação: qual dia está em foco na faixa da semana (fundo de
  // destaque + scroll até ao grupo) — nunca decide o que é "hoje" (isso
  // continua a ser calculado com getHojeLisboa(), mais abaixo).
  const [diaFocoISO, setDiaFocoISO] = useState<string | null>(null);

  // Se o PRÓPRIO professor autenticado é de salário no mês civil atual —
  // via RPC security definer sou_salario_no_mes (nunca lê periodos_valor_
  // professor diretamente, isso é RLS admin-only). Esconde, no detalhe de
  // uma sessão, "Último valor calculado" (ver DetalheExplicacaoModal) — um
  // professor de salário não tem pagamento à parte por sessão. Falha na
  // chamada = assume variável (não esconde nada) e avisa com o StatusToast —
  // nunca esconde por causa de um erro de rede.
  const [souSalarioNoMesAtual, setSouSalarioNoMesAtual] = useState(false);

  const verificarSouSalarioNoMes = useCallback(async () => {
    if (role !== 'professor') return;
    const primeiroDiaDoMes = mesParaData(getHojeLisboa().slice(0, 7));
    const { data, error } = await supabase.rpc('sou_salario_no_mes', { p_mes: primeiroDiaDoMes });
    if (error) {
      showError('Erro ao verificar o tipo de remuneração: ' + error.message);
      setSouSalarioNoMesAtual(false);
      return;
    }
    setSouSalarioNoMesAtual(!!data);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [role]);

  useEffect(() => { verificarSouSalarioNoMes(); }, [verificarSouSalarioNoMes]);

  const carregarPedidosPendentes = useCallback(async (centro_id: string) => {
    const { data, error } = await supabase
      .from('mensagens')
      .select('id, aluno_id, payload, criada_em, alunos!aluno_id(nome, ano_escolar)')
      .eq('centro_id', centro_id)
      .eq('tipo', 'pedido_explicacao')
      .eq('estado', 'pendente')
      .order('criada_em', { ascending: true });
    if (!error) setPedidosPendentes(data || []);
  }, []);

  useEffect(() => {
    if (role !== 'admin' || !centroId) return;
    carregarPedidosPendentes(centroId);
  }, [role, centroId, carregarPedidosPendentes]);

  const carregarAvisosAlunos = useCallback(async (professorId: string) => {
    // O filtro por professor é necessário para a direção que também dá aulas
    // (lê todas as alterações do centro); para o professor a RLS já o garante.
    const { data, error } = await supabase
      .from('explicacoes_alteracoes')
      .select('id, contexto, motivo, criada_em')
      .eq('tipo', 'cancelada_aluno')
      .eq('contexto->>professor_id', professorId)
      .is('vista_professor_em', null)
      .order('criada_em', { ascending: false });
    if (!error) setAvisosAlunos(data || []);
  }, []);

  useEffect(() => {
    if (!souProfessor || !meuId) return;
    carregarAvisosAlunos(meuId);
  }, [souProfessor, meuId, carregarAvisosAlunos]);

  const handleMarcarAvisosLidos = async () => {
    if (marcandoAvisosLidos || avisosAlunos.length === 0) return;
    setMarcandoAvisosLidos(true);
    try {
      const { error } = await supabase.rpc('marcar_avisos_professor_vistos', { p_ids: avisosAlunos.map((a) => a.id) });
      if (error) {
        showError('Não foi possível marcar os avisos como lidos: ' + error.message);
        return;
      }
      setAvisosAlunos([]);
    } finally {
      setMarcandoAvisosLidos(false);
    }
  };

  // Selo vermelho no botão "Fixas" (só admin) — contagem de explicações
  // fixas por validar do centro. Mesmo padrão de atualização do selo
  // "Alterações" na sidebar (app/admin/layout.tsx): logo ao montar, ao
  // ganhar foco, e a cada 30s enquanto o separador está visível.
  const carregarFixasPorValidar = useCallback(async (centro_id: string) => {
    const { count } = await supabase
      .from('series_explicacoes')
      .select('id', { count: 'exact', head: true })
      .eq('centro_id', centro_id)
      .eq('estado_validacao', 'por_validar');
    setFixasPorValidar(count || 0);
  }, []);

  useEffect(() => {
    if (role !== 'admin' || !centroId) return;

    carregarFixasPorValidar(centroId);

    const aoFocar = () => carregarFixasPorValidar(centroId);
    window.addEventListener('focus', aoFocar);

    let intervalo: ReturnType<typeof setInterval> | null = null;
    const geriIntervalo = () => {
      if (document.visibilityState === 'visible') {
        if (!intervalo) intervalo = setInterval(() => carregarFixasPorValidar(centroId), 30000);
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
  }, [role, centroId, carregarFixasPorValidar]);

  // ?pedido=<mensagem_id> — pré-preenche o NovaExplicacaoModal a partir de
  // um pedido pendente (vindo do cartão em /admin/mensagens ou do banner).
  useEffect(() => {
    const pedidoId = searchParams.get('pedido');
    if (!pedidoId || role !== 'admin') return;

    (async () => {
      const { data, error } = await supabase
        .from('mensagens')
        .select('id, aluno_id, payload, estado')
        .eq('id', pedidoId)
        .maybeSingle();

      if (error || !data) {
        showError('Não foi possível carregar o pedido.');
      } else if (data.estado !== 'pendente') {
        showError('Este pedido já foi tratado.');
      } else {
        const detalhe = sanitizarPedidoExplicacao(data.payload);
        setPedidoPreSelecionado({ id: data.id, alunoId: data.aluno_id, disciplinaId: detalhe.disciplinaId != null ? String(detalhe.disciplinaId) : null, detalhe });
        setNovaModalOpen(true);
      }
      const profParam = searchParams.get('professor');
      router.replace(profParam ? `/admin/explicacoes?professor=${encodeURIComponent(profParam)}` : '/admin/explicacoes');
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams, role]);

  // --- CARGA INICIAL: identidade, disciplinas, alunos, professores (se admin) ---
  // initRef bloqueia a segunda invocação do StrictMode (dev). Independentemente
  // disso, subjects/alunos são pedidos em paralelo com getUser() (não dependem
  // do professor selecionado) e setSelectedProfessorId só é chamado no fim —
  // é a única mudança de estado desta função que aciona os efeitos de tarifa e
  // de sessões da semana, por isso tem de ser sempre a última coisa a acontecer,
  // depois de todas as outras chamadas já estarem resolvidas (não só em dev
  // com StrictMode — isto acontecia também em produção, sem duplicação nenhuma).
  const initRef = useRef(false);
  useEffect(() => {
    if (initRef.current) return;
    initRef.current = true;

    (async () => {
      // gerar_sessoes_series() corre aqui, em paralelo com o resto — é
      // idempotente e segura em paralelo (qualquer staff pode chamá-la), por
      // isso não depende de role/centro para arrancar. Uma falha mostra-se
      // com o StatusToast mas nunca bloqueia a carga da página.
      const [{ data: { user } }, { data: subData }, { data: alunosData }, { data: professoresData }, { error: erroGeracao }] = await Promise.all([
        supabase.auth.getUser(),
        supabase.from('subjects').select('id, name, centro_id, anos_aplicaveis').order('name'),
        supabase.from('alunos').select('id, nome, ano_escolar, sala_estudo, faz_explicacoes').eq('ativo', true).order('nome'),
        supabase.from('staff').select('id, name').or(FILTRO_STAFF_AULAS).order('name'),
        supabase.rpc('gerar_sessoes_series'),
      ]);

      if (erroGeracao) showError('Erro ao gerar as sessões das explicações fixas: ' + erroGeracao.message);

      const r = user?.app_metadata?.role?.toLowerCase() ?? null;
      const cId = user?.app_metadata?.centro_id ?? null;
      // subjects já vem pedido em paralelo com getUser() (não depende dele) —
      // filtra pelo centro aqui, só depois de cId estar disponível.
      setSubjects((subData || []).filter((s: any) => s.centro_id === cId));
      setAlunosAtivos(alunosData || []);
      setRole(r);
      setCentroId(cId);
      // Lista de professores do centro carregada para qualquer role — além
      // do seletor do admin, alimenta "Trocar professor" na modal de
      // detalhe, também disponível ao professor da sessão.
      setProfessores(professoresData || []);

      if (r === 'professor' && user) {
        setSelectedProfessorId(user.id);
      } else if (r === 'admin') {
        // Direção: abre em «Todos», salvo ?professor=<id> válido.
        const pedido = searchParams.get('professor');
        const alvo = pedido && pedido !== 'todos' ? (professoresData || []).find((pr: any) => pr.id === pedido) : null;
        if (alvo) setSelectedProfessorId(alvo.id);
        else setVistaTodos(true);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // --- SESSÕES DA SEMANA ---
  // Guarda contra chamadas sobrepostas (mesmo padrão de isFetchingRef/fetchPendingRef
  // do Dashboard admin): navegação rápida entre semanas ou StrictMode em dev podem
  // disparar fetchSessoes várias vezes antes da anterior terminar.
  const isFetchingSessoesRef = useRef(false);
  const fetchSessoesPendingRef = useRef(false);

  const fetchSessoes = useCallback(async () => {
    if (!selectedProfessorId) {
      setSessoes([]);
      setLoading(false);
      return;
    }
    if (isFetchingSessoesRef.current) {
      fetchSessoesPendingRef.current = true;
      return;
    }
    isFetchingSessoesRef.current = true;
    setLoading(true);
    try {
      const weekEnd = endOfWeek(currentWeekStart, { weekStartsOn: 1 });

      const { data, error } = await supabase
        .from('explicacoes')
        .select('*, explicacoes_alunos(id, aluno_id, valor_cobrado_familia, cancelado_em, cancelamento_tardio, alunos(nome, ano_escolar)), subjects(name)')
        .eq('professor_id', selectedProfessorId)
        .gte('data', format(currentWeekStart, 'yyyy-MM-dd'))
        .lte('data', format(weekEnd, 'yyyy-MM-dd'))
        .order('data', { ascending: true })
        .order('hora_inicio', { ascending: true });

      if (error) {
        showError('Erro ao carregar explicações: ' + error.message);
        return;
      }
      setSessoes(data || []);
    } finally {
      setLoading(false);
      isFetchingSessoesRef.current = false;
      if (fetchSessoesPendingRef.current) {
        fetchSessoesPendingRef.current = false;
        fetchSessoes();
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedProfessorId, currentWeekStart]);

  useEffect(() => { fetchSessoes(); }, [fetchSessoes]);

  // --- VISTA «TODOS» (direção) ---
  // Só leitura. «Hoje» é sempre o dia de Lisboa; os cartões seguem a semana
  // visível. Pedidos sobrepostos: só o último resultado conta.
  const todosPedidoRef = useRef(0);
  const fetchTodos = useCallback(async () => {
    if (!vistaTodos || !centroId) return;
    const pedido = ++todosPedidoRef.current;
    setLoadingTodos(true);
    try {
      const inicio = format(currentWeekStart, 'yyyy-MM-dd');
      const fim = format(endOfWeek(currentWeekStart, { weekStartsOn: 1 }), 'yyyy-MM-dd');
      const [semana, hoje, fixas] = await Promise.all([
        supabase.from('explicacoes').select('id, professor_id, estado, horas_dadas').eq('centro_id', centroId).gte('data', inicio).lte('data', fim),
        supabase
          .from('explicacoes')
          .select('*, explicacoes_alunos(id, aluno_id, valor_cobrado_familia, cancelado_em, cancelamento_tardio, alunos(nome, ano_escolar)), subjects(name)')
          .eq('centro_id', centroId)
          .eq('data', getHojeLisboa())
          .order('hora_inicio', { ascending: true }),
        supabase.from('series_explicacoes').select('id, professor_id').eq('centro_id', centroId).eq('estado_validacao', 'por_validar'),
      ]);
      if (pedido !== todosPedidoRef.current) return;
      const erro = semana.error || hoje.error || fixas.error;
      if (erro) {
        showError('Erro ao carregar a vista Todos: ' + erro.message);
        return;
      }
      setResumoSemanaTodos(semana.data || []);
      setSessoesHojeTodos(hoje.data || []);
      const porProf: Record<string, number> = {};
      (fixas.data || []).forEach((f: any) => { porProf[f.professor_id] = (porProf[f.professor_id] || 0) + 1; });
      setFixasPorValidarPorProf(porProf);
    } finally {
      if (pedido === todosPedidoRef.current) setLoadingTodos(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vistaTodos, centroId, currentWeekStart]);

  useEffect(() => { fetchTodos(); }, [fetchTodos]);

  // Escolha no seletor: guarda-se no endereço para o recarregamento não a perder.
  const escolherVista = (valor: string) => {
    if (valor === 'todos' || !valor) {
      setVistaTodos(true);
      setSelectedProfessorId(null);
      router.replace('/admin/explicacoes?professor=todos', { scroll: false });
    } else {
      setVistaTodos(false);
      setSelectedProfessorId(valor);
      router.replace(`/admin/explicacoes?professor=${encodeURIComponent(valor)}`, { scroll: false });
    }
  };

  // Mapa serie_id -> estado_validacao, só para as sessões desta semana —
  // uma só consulta às séries referidas (RLS já filtra: o admin lê todas as
  // do centro, o professor só as suas), para a etiqueta "Fixa" passar a
  // "Fixa · por validar" enquanto a direção não validou a série.
  const [estadoPorSerie, setEstadoPorSerie] = useState<Record<string, string>>({});
  useEffect(() => {
    const serieIds = Array.from(new Set([...sessoes, ...sessoesHojeTodos].map((s) => s.serie_id).filter(Boolean)));
    if (serieIds.length === 0) {
      setEstadoPorSerie({});
      return;
    }
    let ativo = true;
    supabase
      .from('series_explicacoes')
      .select('id, estado_validacao')
      .in('id', serieIds)
      .then(({ data }) => {
        if (!ativo) return;
        const mapa: Record<string, string> = {};
        (data || []).forEach((s: any) => { mapa[s.id] = s.estado_validacao; });
        setEstadoPorSerie(mapa);
      });
    return () => { ativo = false; };
  }, [sessoes, sessoesHojeTodos]);

  // Alunos fixos ativos do PRÓPRIO professor — só para o realce "Fixo" no
  // picker de Nova Explicação (NovaExplicacaoModal). Nunca para o admin:
  // fica sempre vazio fora do papel professor, mesmo que o professor
  // selecionado no seletor do admin tenha fixos (o realce é só uma
  // conveniência do professor a marcar a sua própria sessão solta).
  const [fixosProfessorIds, setFixosProfessorIds] = useState<Set<string>>(new Set());
  useEffect(() => {
    if (!souProfessor || selectedProfessorId !== meuId || !selectedProfessorId) {
      setFixosProfessorIds(new Set());
      return;
    }
    let ativo = true;
    buscarAlunosFixosAtivos(supabase, selectedProfessorId, getHojeLisboa())
      .then((fixos) => { if (ativo) setFixosProfessorIds(idsDeAlunosFixos(fixos)); })
      .catch((e: any) => { if (ativo) showError('Erro ao verificar os teus alunos fixos: ' + e.message); });
    return () => { ativo = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [souProfessor, meuId, selectedProfessorId]);

  const diasDaSemana = eachDayOfInterval({
    start: currentWeekStart,
    end: endOfWeek(currentWeekStart, { weekStartsOn: 1 }),
  });

  const handleSessaoAtualizada = (atualizada: any) => {
    if (vistaTodos) {
      setDetalheSessao(null);
      fetchTodos();
      return;
    }
    // "Trocar professor" muda o professor_id — a sessão deixa de pertencer
    // à agenda do professor selecionado e tem de desaparecer da lista
    // atual, nunca só atualizar-se no lugar (que a deixaria visível na
    // agenda errada até ao próximo fetchSessoes).
    setSessoes((prev) =>
      atualizada.professor_id !== selectedProfessorId
        ? prev.filter((s) => s.id !== atualizada.id)
        : prev.map((s) => (s.id === atualizada.id ? atualizada : s))
    );
    setDetalheSessao(null);
  };

  const handleSessaoApagada = (id: string) => {
    if (vistaTodos) {
      setDetalheSessao(null);
      fetchTodos();
      return;
    }
    setSessoes((prev) => prev.filter((s) => s.id !== id));
    setDetalheSessao(null);
  };

  // "Marcar as de hoje como dadas" — só sessões de hoje (getHojeLisboa(),
  // nunca new Date() local), estado 'ativa' e ainda não dadas. Cada uma
  // recebe horas_dadas = duracao_prevista_horas (as sessões manuais, sem
  // duração prevista, nunca são marcadas automaticamente — ficam de fora e
  // o resultado diz quantas). Query direta à base de dados (não ao estado
  // sessoes já carregado), porque "hoje" pode não estar na semana aberta.
  const nomeProfessorSelecionado = professores.find((p) => p.id === selectedProfessorId)?.name || 'professor';
  const nomeDoProfessor = (id: string) => professores.find((p) => p.id === id)?.name || 'Professor';

  const handleMarcarHojeComoDadas = async () => {
    if (!selectedProfessorId || marcandoHoje) return;
    const hojeISO = getHojeLisboa();
    const { data: hojeSessoes, error } = await supabase
      .from('explicacoes')
      .select('id, duracao_prevista_horas')
      .eq('professor_id', selectedProfessorId)
      .eq('data', hojeISO)
      .eq('estado', 'ativa')
      .eq('dado', false);

    if (error) {
      showError('Erro ao verificar as sessões de hoje: ' + error.message);
      return;
    }
    if (!hojeSessoes || hojeSessoes.length === 0) {
      showError('Não há sessões de hoje por marcar.');
      return;
    }
    if (!await confirmar({ titulo: 'Marcar sessões como dadas', mensagem: `Marcar ${pl(hojeSessoes.length, 'a sessão', `as ${hojeSessoes.length} sessões`)} de hoje de ${nomeProfessorSelecionado} como dadas?`, confirmarTexto: 'Marcar como dadas' })) return;

    setMarcandoHoje(true);
    try {
      const comDuracao = hojeSessoes.filter((s) => s.duracao_prevista_horas != null);
      const semDuracao = hojeSessoes.length - comDuracao.length;

      const resultados = await Promise.all(
        comDuracao.map((s) =>
          supabase.from('explicacoes').update({ dado: true, horas_dadas: s.duracao_prevista_horas }).eq('id', s.id)
        )
      );
      const erroMarcar = resultados.find((r) => r.error)?.error;
      if (erroMarcar) {
        showError('Erro ao marcar sessões como dadas: ' + erroMarcar.message);
        return;
      }

      showSuccess(
        `${comDuracao.length} ${comDuracao.length === 1 ? 'sessão marcada' : 'sessões marcadas'} como dadas.` +
          (semDuracao > 0 ? ` ${semDuracao} ${semDuracao === 1 ? 'ficou' : 'ficaram'} de fora (sem duração definida).` : '')
      );
      fetchSessoes();
    } finally {
      setMarcandoHoje(false);
    }
  };

  const semanaTxt = intervaloSemanaLabel(currentWeekStart, endOfWeek(currentWeekStart, { weekStartsOn: 1 }));
  const nSessoesLinha = (vistaTodos ? resumoSemanaTodos : sessoes).filter((x: any) => x.estado !== 'cancelada').length;
  // «N hoje · M esta semana» quando a semana mostrada é a de hoje; noutra semana, só o total dessa semana.
  const hojeLinha = getHojeLisboa();
  const semanaDeHoje = format(currentWeekStart, 'yyyy-MM-dd') <= hojeLinha && hojeLinha <= format(endOfWeek(currentWeekStart, { weekStartsOn: 1 }), 'yyyy-MM-dd');
  // Na vista «Todos» conta-se a partir da mesma lista que o ecrã mostra em «hoje» (sessoesHojeTodos).
  const nSessoesHoje = (vistaTodos ? sessoesHojeTodos : sessoes).filter((x: any) => x.estado !== 'cancelada' && x.data === hojeLinha).length;
  const linhaFactual = semanaDeHoje
    ? `${nSessoesHoje} ${pl(nSessoesHoje, 'sessão', 'sessões')} hoje · ${nSessoesLinha} ${pl(nSessoesLinha, 'sessão', 'sessões')} esta semana`
    : `Semana de ${semanaTxt} · ${nSessoesLinha} ${pl(nSessoesLinha, 'sessão', 'sessões')}`;
  const classeSecundario = 'min-h-11 bg-surface border border-field-border hover:bg-raised text-primary px-4 rounded-lg font-medium text-sm transition-colors duration-150 flex items-center gap-2';

  return (
    <main className="min-h-screen bg-page text-primary p-5 md:px-12 md:py-10 max-w-7xl mx-auto font-sans">
      <header className="flex flex-wrap justify-between items-end mb-8 gap-x-8 gap-y-5">
        <div className="shrink-0">
          <h1 className="font-serif font-semibold text-[30px] md:text-4xl tracking-[-0.015em] leading-[1.1]">Explicações</h1>
          <p className="text-secondary text-sm mt-1.5">{linhaFactual}</p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {role === 'admin' && (
            <Link href="/admin/explicacoes/series" className={`relative ${classeSecundario}`}>
              <ListTree size={16} aria-hidden="true" /> Fixas
              {fixasPorValidar > 0 && (
                <span aria-label={`${fixasPorValidar} por validar`} className="bg-danger text-on-danger text-xs font-medium min-w-5 h-5 px-1.5 rounded-full flex items-center justify-center">
                  {fixasPorValidar}
                </span>
              )}
            </Link>
          )}
          {souProfessor && (
            <Link href="/admin/explicacoes/minhas-fixas" className={classeSecundario}>
              <ListTree size={16} aria-hidden="true" /> As minhas fixas
            </Link>
          )}

          {!vistaTodos && (
            <button
              onClick={handleMarcarHojeComoDadas}
              disabled={!selectedProfessorId || marcandoHoje}
              className={`${classeSecundario} disabled:opacity-40 min-w-0`}
            >
              {marcandoHoje ? <Loader2 className="animate-spin shrink-0" size={16} aria-hidden="true" /> : <CheckCheck className="shrink-0" size={16} aria-hidden="true" />}
              <span className="text-left break-words">Marcar as de hoje como dadas</span>
            </button>
          )}

          {role === 'admin' && (
            <select
              aria-label="Vista da agenda"
              value={vistaTodos ? 'todos' : (selectedProfessorId || '')}
              onChange={(e) => escolherVista(e.target.value)}
              className="min-h-11 bg-surface border border-field-border px-3 rounded-lg text-sm font-medium transition-colors duration-150 min-w-0"
            >
              <option value="todos">Todos</option>
              {professores.map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </select>
          )}

          {/* SELETOR DE SEMANA */}
          <div className="flex items-center bg-surface border border-field-border rounded-lg overflow-hidden shrink-0">
            <button aria-label="Semana anterior" onClick={() => setCurrentWeekStart((prev) => addWeeks(prev, -1))} className="min-h-11 min-w-11 flex items-center justify-center hover:bg-raised text-secondary hover:text-primary transition-colors duration-150">
              <ChevronLeft size={20} aria-hidden="true" />
            </button>
            <p className="px-2 text-sm font-medium text-primary whitespace-nowrap">{semanaTxt}</p>
            <button aria-label="Semana seguinte" onClick={() => setCurrentWeekStart((prev) => addWeeks(prev, 1))} className="min-h-11 min-w-11 flex items-center justify-center hover:bg-raised text-secondary hover:text-primary transition-colors duration-150">
              <ChevronRight size={20} aria-hidden="true" />
            </button>
          </div>

          <button
            onClick={() => setCurrentWeekStart(startOfWeek(new Date(`${getHojeLisboa()}T00:00:00`), { weekStartsOn: 1 }))}
            className={`${classeSecundario} shrink-0`}
          >
            Hoje
          </button>

          <button
            onClick={() => setNovaModalOpen(true)}
            disabled={!selectedProfessorId && !vistaTodos}
            className="min-h-11 flex items-center gap-2 bg-accent hover:bg-accent-hover text-on-accent px-5 rounded-lg font-medium text-sm transition-colors duration-150 disabled:opacity-40 lg:ml-2 shrink-0"
          >
            <Plus size={16} aria-hidden="true" /> Nova explicação
          </button>
        </div>
      </header>

      {role === 'admin' && pedidosPendentes.length > 0 && (
        <div className="bg-warning-bg border border-warning/20 rounded-[10px] mb-8 overflow-hidden">
          <button
            type="button"
            aria-expanded={pedidosAbertos}
            onClick={() => setPedidosAbertos((v) => !v)}
            className="w-full min-h-11 flex items-center justify-between gap-2 px-4 py-3 text-warning"
          >
            <span className="flex items-center gap-2 min-w-0">
              <HelpCircle size={18} className="shrink-0" />
              <span className="font-semibold text-sm">{pedidosPendentes.length} pedido{pedidosPendentes.length > 1 ? 's' : ''} por marcar</span>
            </span>
            {pedidosAbertos ? <ChevronUp size={18} className="shrink-0" /> : <ChevronDown size={18} className="shrink-0" />}
          </button>
          {pedidosAbertos && (
            <div className="px-4 pb-2 divide-y divide-warning/15">
              {pedidosPendentes.map((p) => (
                <Link
                  key={p.id}
                  href={`/admin/explicacoes?pedido=${p.id}`}
                  className="flex items-center justify-between gap-2 min-h-11 py-2 text-sm"
                >
                  <span className="font-semibold text-primary min-w-0 break-words">
                    {rotuloAluno(p.alunos?.nome ?? 'Aluno', p.alunos?.ano_escolar)} — {sanitizarPedidoExplicacao(p.payload).disciplina ?? 'Disciplina'}
                  </span>
                  <span className="text-sm font-medium text-warning shrink-0 underline underline-offset-2">Marcar</span>
                </Link>
              ))}
            </div>
          )}
        </div>
      )}

      {souProfessor && avisosAlunos.length > 0 && (
        <div className="bg-warning-bg border border-warning/20 rounded-[10px] mb-8 overflow-hidden">
          <button
            type="button"
            aria-expanded={avisosAlunosAbertos}
            onClick={() => setAvisosAlunosAbertos((v) => !v)}
            className="w-full min-h-11 flex items-center justify-between gap-2 px-4 py-3 text-warning"
          >
            <span className="flex items-center gap-2 min-w-0">
              <Bell size={18} className="shrink-0" />
              <span className="font-semibold text-sm">{avisosAlunos.length} aviso{avisosAlunos.length > 1 ? 's' : ''} de alunos por ler</span>
            </span>
            {avisosAlunosAbertos ? <ChevronUp size={18} className="shrink-0" /> : <ChevronDown size={18} className="shrink-0" />}
          </button>
          {avisosAlunosAbertos && (
            <div className="px-4 pb-4 divide-y divide-warning/15">
              {avisosAlunos.map((a) => {
                const c = a.contexto || {};
                return (
                  <div key={a.id} className="py-3 text-sm space-y-1">
                    <p className="font-semibold text-primary break-words">
                      {c.aluno ?? 'Aluno'} — {c.disciplina ?? 'Disciplina'}
                    </p>
                    <p className="text-[13px] text-secondary">
                      {c.data ? format(new Date(`${c.data}T00:00:00`), "d 'de' MMMM", { locale: pt }) : ''}{c.hora_inicio ? ` · ${c.hora_inicio.slice(0, 5)}` : ''}
                    </p>
                    {a.motivo && <p className="text-[13px] text-secondary break-words">"{a.motivo}"</p>}
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className={`px-2 py-0.5 rounded-md text-xs font-medium ${c.tardio ? 'bg-danger-bg text-danger' : 'bg-surface text-secondary'}`}>
                        {c.tardio ? 'Cobrada à família' : 'Não cobrada'}
                      </span>
                      {c.grupo && (
                        <span className="px-2 py-0.5 rounded-md text-xs font-medium bg-surface text-secondary">
                          A sessão continua marcada
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
              <button
                type="button"
                onClick={handleMarcarAvisosLidos}
                disabled={marcandoAvisosLidos}
                className="mt-3 min-h-11 flex items-center gap-2 bg-accent hover:bg-accent-hover disabled:opacity-40 text-on-accent px-4 rounded-lg font-medium text-sm transition-colors duration-150"
              >
                {marcandoAvisosLidos ? <Loader2 className="animate-spin" size={16} aria-hidden="true" /> : <CheckCheck size={16} aria-hidden="true" />} Marcar como lido
              </button>
            </div>
          )}
        </div>
      )}

      {pedidoPreSelecionado && !selectedProfessorId && !vistaTodos && (
        <div className="bg-warning-bg border border-warning/20 rounded-[10px] p-4 mb-8">
          <p className="font-medium text-sm text-warning">
            Escolhe o professor para marcar o pedido de {(() => {
              const a = alunosAtivos.find((a: any) => a.id === pedidoPreSelecionado.alunoId);
              return a ? rotuloAluno(a.nome, a.ano_escolar) : 'aluno';
            })()}.
          </p>
        </div>
      )}

      {vistaTodos ? (
        professores.length === 0 ? (
          <div className="bg-surface border border-border p-12 rounded-[10px] text-center">
            <p className="text-secondary text-sm">Ainda não há professores no centro. <Link href="/admin/equipa" className="text-accent font-medium underline underline-offset-2">Adiciona-os em Equipa</Link>.</p>
          </div>
        ) : (
          <VistaTodos
            aCarregar={loadingTodos && sessoesHojeTodos.length === 0 && resumoSemanaTodos.length === 0}
            tituloHoje={format(new Date(`${getHojeLisboa()}T00:00:00`), 'EEEE, d', { locale: pt })}
            sessoesHoje={[...sessoesHojeTodos].sort((a, b) =>
              (a.hora_inicio || '').localeCompare(b.hora_inicio || '') ||
              nomeDoProfessor(a.professor_id).localeCompare(nomeDoProfessor(b.professor_id), 'pt'))}
            nomeProfessor={nomeDoProfessor}
            cartoes={professores.map((pr): CartaoProfessor => {
              const dele = resumoSemanaTodos.filter((x) => x.professor_id === pr.id && x.estado !== 'cancelada');
              return {
                id: pr.id,
                nome: pr.name,
                nSessoes: dele.length,
                horas: dele.reduce((soma, x) => soma + (Number(x.horas_dadas) || 0), 0),
                fixasPorValidar: fixasPorValidarPorProf[pr.id] || 0,
              };
            })}
            semanaLabel={intervaloSemanaLabel(currentWeekStart, endOfWeek(currentWeekStart, { weekStartsOn: 1 }))}
            estadoPorSerie={estadoPorSerie}
            estadoDaSessao={getEstadoSessaoResumido}
            alunosDaSessao={nomesEAnoDaSessao}
            formatarHoras={formatarHorasResumo}
            onAbrirSessao={setDetalheSessao}
            onAbrirProfessor={escolherVista}
          />
        )
      ) : role === null ? (
        <div className="flex items-center justify-center py-24">
          <Loader2 className="animate-spin text-accent" size={32} aria-label="A carregar" />
        </div>
      ) : !selectedProfessorId ? (
        <div className="bg-surface border border-border p-12 rounded-[10px] text-center">
          <p className="text-secondary text-sm">
            {role === 'admin'
              ? <>Ainda não há professores no centro. <Link href="/admin/equipa" className="text-accent font-medium underline underline-offset-2">Adiciona-os em Equipa</Link>.</>
              : 'Não foi possível identificar o professor. Sai e volta a entrar; se continuar, fala com a direção.'}
          </p>
        </div>
      ) : loading ? (
        <div className="flex items-center justify-center py-24">
          <Loader2 className="animate-spin text-accent" size={32} />
        </div>
      ) : (() => {
        // Agrupado uma única vez — a faixa da semana e os grupos por dia
        // usam exatamente a mesma contagem, nunca recalculada em separado.
        const hojeDate = new Date(`${getHojeLisboa()}T00:00:00`);
        // Uma sessão cancelada fica sempre visível no grupo do dia, mas
        // nunca entra em nenhuma contagem ("N sessões", "N sess.", total de
        // horas da semana) — sessoesAtivasDoDia é a mesma lista menos essas.
        const sessoesPorDia = diasDaSemana.map((dia) => {
          const sessoesDoDia = sessoes.filter((s) => isSameDay(new Date(s.data + 'T00:00:00'), dia));
          return {
            dia,
            diaISO: format(dia, 'yyyy-MM-dd'),
            ehHoje: isSameDay(dia, hojeDate),
            sessoesDoDia,
            sessoesAtivasDoDia: sessoesDoDia.filter((s) => s.estado !== 'cancelada'),
          };
        });
        const sessoesAtivasSemana = sessoes.filter((s) => s.estado !== 'cancelada');
        const totalSessoesSemana = sessoesAtivasSemana.length;
        const totalHorasSemana = sessoesAtivasSemana.reduce((soma, s) => soma + (Number(s.horas_dadas) || 0), 0);

        const irParaDia = (diaISO: string) => {
          setDiaFocoISO(diaISO);
          document.getElementById(`dia-grupo-${diaISO}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        };

        return (
          <div className="space-y-6">
            {/* FAIXA DA SEMANA */}
            <div className="grid grid-cols-7 gap-1.5 sm:gap-2">
              {sessoesPorDia.map(({ dia, diaISO, ehHoje, sessoesAtivasDoDia }) => (
                <button
                  key={diaISO}
                  onClick={() => irParaDia(diaISO)}
                  className={`min-w-0 min-h-11 flex flex-col items-center gap-0.5 rounded-lg border px-1 py-2.5 transition-colors duration-150 ${
                    diaFocoISO === diaISO
                      ? 'bg-accent-soft border-accent text-accent'
                      : ehHoje
                        ? 'bg-accent text-on-accent border-accent'
                        : 'bg-surface border-field-border text-secondary hover:border-accent/40'
                  }`}
                >
                  <span className="text-[13px] font-normal opacity-80">{format(dia, 'EEEEE', { locale: pt })}</span>
                  <span className="text-base font-semibold leading-none">{format(dia, 'd')}</span>
                  <span className="text-xs font-medium leading-tight text-center break-words">
                    {sessoesAtivasDoDia.length > 0 ? `${sessoesAtivasDoDia.length} ${sessoesAtivasDoDia.length === 1 ? 'sessão' : 'sessões'}` : 'livre'}
                  </span>
                </button>
              ))}
            </div>

            {/* GRUPOS POR DIA */}
            <div className="bg-surface border border-border rounded-[10px] divide-y divide-border overflow-hidden">
              {sessoesPorDia.map(({ dia, diaISO, ehHoje, sessoesDoDia, sessoesAtivasDoDia }) => (
                <div
                  key={diaISO}
                  id={`dia-grupo-${diaISO}`}
                  className={`transition-colors duration-150 scroll-mt-4 ${diaFocoISO === diaISO ? 'bg-accent-soft/40' : ''}`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 px-4 md:px-6 pt-4 pb-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <h2 className="font-serif font-semibold text-[18px] text-primary first-letter:uppercase break-words">
                        {format(dia, 'EEEE, d', { locale: pt })}
                      </h2>
                      {ehHoje && (
                        <span className="shrink-0 px-2 py-0.5 rounded-md text-xs font-medium bg-accent text-on-accent">hoje</span>
                      )}
                    </div>
                    <div className="shrink-0 flex items-center gap-3">
                      <span className="text-[13px] text-secondary whitespace-nowrap">
                        {sessoesAtivasDoDia.length > 0 ? `${sessoesAtivasDoDia.length} ${sessoesAtivasDoDia.length === 1 ? 'sessão' : 'sessões'}` : 'livre'}
                      </span>
                      {sessoesDoDia.length === 0 && (
                        <button
                          onClick={() => setNovaModalOpen(true)}
                          disabled={!selectedProfessorId}
                          className="min-h-11 flex items-center gap-1.5 bg-accent-soft hover:brightness-95 text-accent px-4 rounded-lg text-sm font-medium transition-colors duration-150 disabled:opacity-40"
                        >
                          <Plus size={14} aria-hidden="true" /> Marcar
                        </button>
                      )}
                    </div>
                  </div>

                  {sessoesDoDia.length > 0 && (
                    <div className="divide-y divide-divider border-t border-divider">
                      {sessoesDoDia.map((sessao) => {
                        const estado = getEstadoSessaoResumido(sessao);
                        const cancelada = sessao.estado === 'cancelada';
                        const { nomes, anoEscolar } = nomesEAnoDaSessao(sessao);
                        const hora = sessao.hora_inicio?.slice(0, 5);
                        const duracao = sessao.horas_dadas != null ? formatarHorasResumo(Number(sessao.horas_dadas)) : null;
                        const disciplina = sessao.subjects?.name || '—';
                        const etiquetaFixa = sessao.serie_id && (
                          <span className="inline-block ml-1.5 px-1.5 py-0.5 rounded-md text-xs font-medium bg-raised text-secondary">
                            {estadoPorSerie[sessao.serie_id] === 'por_validar' ? 'Fixa · por validar' : 'Fixa'}
                          </span>
                        );
                        return (
                          <button
                            key={sessao.id}
                            data-sessao-linha="1"
                            data-sessao-estado={sessao.estado}
                            data-sessao-dado={String(sessao.dado)}
                            onClick={() => setDetalheSessao(sessao)}
                            className={`w-full text-left px-4 md:px-6 py-3.5 min-h-11 hover:bg-raised/60 transition-colors duration-150 ${cancelada ? 'opacity-60' : ''}`}
                          >
                            {/* < 768px: hora/disciplina/estado em cima, alunos por baixo */}
                            <div className="md:hidden space-y-1.5">
                              <div className="flex items-start justify-between gap-3">
                                <div className="flex items-start gap-3 min-w-0 flex-1">
                                  <div className="shrink-0">
                                    <p className={`font-semibold text-sm flex items-center gap-1 whitespace-nowrap ${cancelada ? 'text-secondary line-through' : 'text-accent'}`}><Clock size={13} />{hora}</p>
                                    {duracao && <p className="text-[13px] text-secondary mt-0.5 whitespace-nowrap">{duracao}</p>}
                                  </div>
                                  <p className={`min-w-0 break-words text-sm font-semibold block ${cancelada ? 'text-secondary line-through' : 'text-primary'}`}>
                                    {disciplina} {etiquetaFixa}
                                  </p>
                                </div>
                                <span className="shrink-0 flex items-center gap-2 text-[13px] text-secondary">
                                  <span aria-hidden="true" className={`w-[7px] h-[7px] rounded-full ${estado.classes}`} />{estado.label}
                                </span>
                              </div>
                              <p className={`min-w-0 break-words text-sm ${cancelada ? 'text-secondary line-through' : 'text-secondary'}`}>
                                {nomes || 'Sem alunos'}{anoEscolar && <span className="text-secondary"> · {anoEscolar}.º ano</span>}
                              </p>
                            </div>

                            {/* >= 768px: hora | disciplina | alunos | estado, uma linha só */}
                            <div className="hidden md:grid md:grid-cols-4 md:gap-4 md:items-start">
                              <div className="min-w-0">
                                <p className={`font-semibold text-sm flex items-center gap-1 whitespace-nowrap ${cancelada ? 'text-secondary line-through' : 'text-accent'}`}><Clock size={14} />{hora}</p>
                                {duracao && <p className="text-[13px] text-secondary mt-0.5 whitespace-nowrap">{duracao}</p>}
                              </div>
                              <p className={`min-w-0 break-words text-sm font-semibold block ${cancelada ? 'text-secondary line-through' : 'text-primary'}`}>
                                {disciplina} {etiquetaFixa}
                              </p>
                              <p className={`min-w-0 break-words text-sm ${cancelada ? 'text-secondary line-through' : 'text-secondary'}`}>
                                {nomes || 'Sem alunos'}{anoEscolar && <span className="text-secondary"> · {anoEscolar}.º ano</span>}
                              </p>
                              <div className="min-w-0 flex justify-end">
                                <span className="flex items-center gap-2 text-[13px] text-secondary">
                                  <span aria-hidden="true" className={`w-[7px] h-[7px] rounded-full ${estado.classes}`} />{estado.label}
                                </span>
                              </div>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              ))}
            </div>

            {/* RESUMO */}
            <div className="flex items-center gap-2 text-secondary px-1">
              <CalendarDays size={14} className="shrink-0" aria-hidden="true" />
              <p className="text-[13px] break-words">
                Esta semana: {totalSessoesSemana} {totalSessoesSemana === 1 ? 'sessão' : 'sessões'}, {formatarHorasResumo(totalHorasSemana)}
              </p>
            </div>
          </div>
        );
      })()}

      {detalheSessao && (
        <DetalheExplicacaoModal
          sessao={detalheSessao}
          role={role}
          souSalarioNoMesAtual={souSalarioNoMesAtual}
          professores={professores}
          onClose={() => setDetalheSessao(null)}
          onSaved={handleSessaoAtualizada}
          onDeleted={handleSessaoApagada}
          showError={showError}
          showSuccess={showSuccess}
        />
      )}

      {novaModalOpen && vistaTodos && !profParaNova && (
        <EscolherProfessorModal
          professores={professores}
          aviso={pedidoPreSelecionado ? 'Escolhe o professor para marcar o pedido.' : null}
          onEscolher={setProfParaNova}
          onClose={() => { setNovaModalOpen(false); setPedidoPreSelecionado(null); }}
        />
      )}

      {novaModalOpen && (vistaTodos ? profParaNova : selectedProfessorId) && centroId && (
        <NovaExplicacaoModal
          professorId={(vistaTodos ? profParaNova : selectedProfessorId) as string}
          centroId={centroId}
          subjects={subjects}
          alunosAtivos={alunosAtivos}
          fixosProfessorIds={fixosProfessorIds}
          initialAlunoIds={pedidoPreSelecionado ? [pedidoPreSelecionado.alunoId] : undefined}
          initialDisciplinaId={pedidoPreSelecionado?.disciplinaId ?? undefined}
          pedidoMensagemId={pedidoPreSelecionado?.id}
          pedidoAlunoId={pedidoPreSelecionado?.alunoId}
          pedidoDetalhe={pedidoPreSelecionado?.detalhe}
          onClose={() => { setNovaModalOpen(false); setPedidoPreSelecionado(null); setProfParaNova(null); }}
          onCreated={() => {
            setNovaModalOpen(false);
            setPedidoPreSelecionado(null);
            setProfParaNova(null);
            fetchSessoes();
            fetchTodos();
            if (centroId) carregarPedidosPendentes(centroId);
          }}
          showError={showError}
          showSuccess={showSuccess}
        />
      )}
      {dialogoConfirmar}

      <StatusToast toast={toast} />
    </main>
  );
}

export default function ExplicacoesPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-page flex items-center justify-center"><Loader2 className="animate-spin text-accent" /></div>}>
      <ExplicacoesPageContent />
    </Suspense>
  );
}

// --- PAINEL DE DETALHE: toggle dado, horas, notas, apagar (só se ainda não dada) ---
type AcaoSessao = 'cancelar' | 'mudar' | 'professor' | 'reativar';

function DetalheExplicacaoModal({ sessao, role, souSalarioNoMesAtual, professores, onClose, onSaved, onDeleted, showError, showSuccess }: any) {
  const { confirmar, dialogoConfirmar } = useConfirmar();
  const [dado, setDado] = useState<boolean>(sessao.dado);
  const [horasDadas, setHorasDadas] = useState(sessao.horas_dadas?.toString() || '');
  const [notas, setNotas] = useState(sessao.notas || '');
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);

  // Ações via alterar_sessao (cancelar/mudar/trocar professor/repor) — a
  // ÚNICA forma de escrever estado, serie_id, data ou hora_inicio de uma
  // explicação; qualquer outra tentativa é recusada pela base de dados.
  const [acaoAberta, setAcaoAberta] = useState<AcaoSessao | null>(null);
  const [motivoAcao, setMotivoAcao] = useState('');
  const [novaData, setNovaData] = useState(sessao.data);
  const [novaHora, setNovaHora] = useState(sessao.hora_inicio?.slice(0, 5) || '');
  const [novoProfessorId, setNovoProfessorId] = useState('');
  const [alterando, setAlterando] = useState(false);

  const nAlunosSessao = (sessao.explicacoes_alunos || []).length;
  const podeAlterarSessao = role === 'admin' || role === 'professor';
  const cancelarMudarReporDesativado = sessao.dado;
  const foiCanceladaTardeIndividual = canceladaTardeIndividual(sessao);
  const trocarProfessorDesativado = sessao.dado && role !== 'admin';
  const outrosProfessores = (professores || []).filter((p: any) => p.id !== sessao.professor_id);

  const abrirAcao = (acao: AcaoSessao) => {
    setMotivoAcao('');
    setNovaData(sessao.data);
    setNovaHora(sessao.hora_inicio?.slice(0, 5) || '');
    setNovoProfessorId('');
    setAcaoAberta(acao);
  };

  const handleConfirmarAcao = async () => {
    if (!acaoAberta || alterando) return;
    if (acaoAberta === 'mudar' && (!novaData || !novaHora)) {
      showError('Preenche a nova data e hora.');
      return;
    }
    if (acaoAberta === 'professor' && !novoProfessorId) {
      showError('Escolhe o novo professor.');
      return;
    }

    setAlterando(true);
    try {
      const params: Record<string, unknown> = { p_explicacao: sessao.id, p_acao: acaoAberta };
      if (acaoAberta === 'cancelar') params.p_motivo = motivoAcao.trim() || null;
      if (acaoAberta === 'mudar') { params.p_data = novaData; params.p_hora = novaHora; }
      if (acaoAberta === 'professor') params.p_professor = novoProfessorId;

      const { error } = await supabase.rpc('alterar_sessao', params);
      if (error) {
        showError(error.message);
        return;
      }

      // Trocar professor: o professor de origem perde o acesso RLS a esta
      // linha no mesmo instante (já não é dele) — reler por SELECT devolvia
      // "no rows" só para ele. Monta a sessão atualizada a partir do que já
      // se sabe, sem reler; handleSessaoAtualizada decide se ela desaparece
      // da agenda atual (deixou de ser do professor selecionado).
      if (acaoAberta === 'professor') {
        showSuccess('Sessão atualizada.');
        onSaved({ ...sessao, professor_id: novoProfessorId });
        return;
      }

      const { data, error: fetchError } = await supabase
        .from('explicacoes')
        .select('*, explicacoes_alunos(id, aluno_id, valor_cobrado_familia, cancelado_em, cancelamento_tardio, alunos(nome, ano_escolar)), subjects(name)')
        .eq('id', sessao.id)
        .single();
      if (fetchError) {
        showError('Erro ao reler a explicação: ' + fetchError.message);
        return;
      }
      showSuccess('Sessão atualizada.');
      onSaved(data);
    } finally {
      setAlterando(false);
    }
  };

  // Para o admin: se o professor desta sessão é de salário no mês da
  // sessão, esconde "Último valor calculado" (não gera pagamento à parte
  // para ele) — nada muda aqui, é a mesma consulta de sempre (RLS admin-
  // only a periodos_valor_professor). Para o professor a ver a sua própria
  // sessão, quem decide é souSalarioNoMesAtual (RPC sou_salario_no_mes, lido
  // no componente pai) — esta consulta aqui nem chega a correr para ele.
  const [professorEhSalario, setProfessorEhSalario] = useState(false);
  // Professor da sessão que é admin («Também dá aulas»): não é pago por sessão,
  // por isso o «Último valor calculado» (sempre 0,00 €) não se mostra.
  const [professorDaSessaoEhAdmin, setProfessorDaSessaoEhAdmin] = useState(false);
  useEffect(() => {
    let ativo = true;
    setProfessorDaSessaoEhAdmin(false);
    supabase.from('staff').select('role').eq('id', sessao.professor_id).maybeSingle()
      .then(({ data }) => { if (ativo) setProfessorDaSessaoEhAdmin(data?.role === 'admin'); });
    return () => { ativo = false; };
  }, [sessao.professor_id]);

  useEffect(() => {
    if (role === 'professor') return;
    let ativo = true;
    supabase
      .from('periodos_valor_professor')
      .select('de, ate, valor')
      .eq('professor_id', sessao.professor_id)
      .eq('tipo', 'salario')
      .then(({ data }) => {
        if (!ativo) return;
        const periodos = (data || []).map((p: any) => ({ de: p.de, ate: p.ate, valor: Number(p.valor) }));
        setProfessorEhSalario(tipoNoMes(periodos, sessao.data.slice(0, 7)) === 'salario');
      });
    return () => { ativo = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [role, sessao.professor_id, sessao.data]);

  const escondeValorCalculado = professorDaSessaoEhAdmin || (role === 'professor' ? souSalarioNoMesAtual : professorEhSalario);

  const nomes = (sessao.explicacoes_alunos || []).map(getNomeAluno).join(', ');

  const handleGuardar = async () => {
    const bruto = horasDadas.trim();
    const horas = bruto === '' ? null : parseFloat(bruto);
    if (bruto !== '' && (horas === null || isNaN(horas))) {
      showError('Indica um número de horas válido.');
      return;
    }

    setSaving(true);
    // valor_calculado (professor) e valor_cobrado_familia (por aluno) já não
    // se calculam aqui — o trigger calcular_valores_explicacao trata dos dois
    // assim que dado passa (ou continua) a true.
    const payload = { dado, horas_dadas: horas, notas: notas.trim() || null };

    const { error } = await supabase.from('explicacoes').update(payload).eq('id', sessao.id);

    if (error) {
      setSaving(false);
      showError('Erro ao guardar: ' + error.message);
      return;
    }

    // Reler numa segunda chamada, à parte do update — o update e o embedding de
    // explicacoes_alunos no mesmo pedido partilham o snapshot da mesma instrução
    // SQL, por isso não veem o valor_cobrado_familia que o trigger acabou de
    // escrever na tabela relacionada (fica null até um pedido novo).
    const { data, error: fetchError } = await supabase
      .from('explicacoes')
      .select('*, explicacoes_alunos(id, aluno_id, valor_cobrado_familia, cancelado_em, cancelamento_tardio, alunos(nome, ano_escolar)), subjects(name)')
      .eq('id', sessao.id)
      .single();

    setSaving(false);
    if (fetchError) {
      showError('Erro ao reler a explicação: ' + fetchError.message);
      return;
    }
    showSuccess('Explicação atualizada.');
    onSaved(data);
  };

  const handleApagar = async () => {
    const mensagemConfirmacao = sessao.dado
      ? 'Esta sessão já foi dada e tem valores calculados. Apagar remove-os. Continuar?'
      : 'Apagar esta sessão? Esta ação não pode ser desfeita.';
    if (!await confirmar({ titulo: 'Apagar sessão', mensagem: mensagemConfirmacao, confirmarTexto: 'Apagar sessão', perigo: true })) return;

    setDeleting(true);
    try {
      // Só sessões já dadas têm valores a proteger — uma sessão não dada
      // apaga-se sempre, sem olhar a pagamentos.
      if (sessao.dado) {
        const [anoSessao, mesSessao] = sessao.data.split('-').map(Number);
        const alunoIds = (sessao.explicacoes_alunos || []).map((ea: any) => ea.aluno_id);

        const [{ data: pagProf, error: erroPagProf }, { data: pagFam, error: erroPagFam }] = await Promise.all([
          supabase.from('pagamentos_professores').select('id').eq('professor_id', sessao.professor_id).eq('ano', anoSessao).eq('mes', mesSessao).eq('pago', true).limit(1),
          alunoIds.length > 0
            ? supabase.from('pagamentos_explicacoes_familia').select('id').in('aluno_id', alunoIds).eq('ano', anoSessao).eq('mes', mesSessao).eq('pago', true).limit(1)
            : Promise.resolve({ data: [] as any[], error: null }),
        ]);

        if (erroPagProf || erroPagFam) {
          showError('Não foi possível verificar os pagamentos: ' + (erroPagProf || erroPagFam)!.message);
          return;
        }
        if ((pagProf && pagProf.length > 0) || (pagFam && pagFam.length > 0)) {
          showError('O mês já está marcado como pago. Desmarca o pagamento primeiro.');
          return;
        }
      }

      const { error } = await supabase.from('explicacoes').delete().eq('id', sessao.id);
      if (error) {
        showError('Erro ao apagar: ' + error.message);
        return;
      }
      showSuccess('Sessão apagada.');
      onDeleted(sessao.id);
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-primary/40 z-50 flex items-center justify-center p-4" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      {dialogoConfirmar}
      <div className="bg-surface border border-border w-full max-w-md rounded-[10px] shadow-[0_8px_24px_rgba(36,31,24,0.12)] p-8">
        <div className="flex items-center justify-between mb-2">
          <h2 className="text-primary font-serif font-semibold text-[21px]">
            {format(new Date(sessao.data + 'T00:00:00'), "d 'de' MMMM", { locale: pt })} · {sessao.hora_inicio?.slice(0, 5)}
          </h2>
          <button onClick={onClose} className="text-secondary hover:text-primary transition-colors">
            <X size={20} />
          </button>
        </div>
        <p className="text-sm text-secondary font-semibold mb-1">{nomes || 'Sem alunos'}</p>
        {sessao.subjects?.name && <p className="text-xs text-secondary mb-6">{sessao.subjects.name}</p>}

        <div className="space-y-4">
          {foiCanceladaTardeIndividual ? (
            <div className="bg-danger-bg p-4 rounded-[10px] border border-danger/30 flex items-center justify-between">
              <span className="font-semibold text-sm text-danger">Cancelada tarde (cobrada)</span>
            </div>
          ) : (
            <div className="bg-page p-4 rounded-[10px] border border-border flex items-center justify-between">
              <span className="font-semibold text-sm text-primary">Sessão dada?</span>
              <button
                type="button"
                onClick={() => setDado((v) => {
                  const novo = !v;
                  // Sessão de série (duracao_prevista_horas definida) — ao marcar
                  // como dada, pré-preenche as horas com a duração prevista, só
                  // se o campo ainda estiver vazio (nunca substitui um valor já
                  // escrito à mão).
                  if (novo && sessao.duracao_prevista_horas != null && horasDadas.trim() === '') {
                    setHorasDadas(String(sessao.duracao_prevista_horas));
                  }
                  return novo;
                })}
                className={`px-4 py-1.5 rounded-full text-xs font-medium border transition-colors duration-150 ${
                  dado ? 'bg-success-bg text-success border-success/30' : 'bg-surface text-secondary border-field-border'
                }`}
              >
                {dado ? 'Sim' : 'Não'}
              </button>
            </div>
          )}

          <div>
            <label className="text-[13px] font-normal text-secondary ml-1">Horas dadas</label>
            <input
              type="number"
              step="0.25"
              value={horasDadas}
              onChange={(e) => setHorasDadas(e.target.value)}
              placeholder="Ex: 1.5"
              className="w-full bg-surface border border-field-border text-primary min-h-11 px-3 rounded-lg text-[15px] focus:border-accent mt-1"
            />
          </div>

          <div>
            <label className="text-[13px] font-normal text-secondary ml-1">Notas / materiais</label>
            <textarea
              value={notas}
              onChange={(e) => setNotas(e.target.value)}
              rows={3}
              placeholder="Matéria dada, observações..."
              className="w-full bg-surface border border-field-border text-primary p-3 rounded-lg focus:border-accent mt-1 resize-none"
            />
          </div>

          {sessao.valor_calculado != null && !escondeValorCalculado && (
            <p className="text-xs text-secondary">
              Último valor calculado: <span className="font-semibold text-primary">{formatarMoeda(sessao.valor_calculado)}</span>
            </p>
          )}

          {/* Preço cobrado à família — nunca para o professor, só o seu
              próprio valor_calculado acima fica visível a ele. */}
          {role !== 'professor' && sessao.dado && sessao.explicacoes_alunos?.length > 0 && (
            <div className="bg-page p-3 rounded-[10px] border border-border space-y-1.5">
              <p className="text-[13px] font-normal text-secondary">Cobrado à família</p>
              {sessao.explicacoes_alunos.map((ea: any) => (
                <div key={ea.id} className="flex items-center justify-between text-xs">
                  <span className="text-secondary font-semibold">
                    {ea.alunos?.nome ? rotuloAluno(ea.alunos.nome, ea.alunos.ano_escolar) : ''}
                    {ea.cancelado_em && (
                      <span className="ml-1.5 text-[13px] font-normal text-danger">
                        {ea.cancelamento_tardio ? '· Cancelou tarde (cobrada)' : '· Cancelou'}
                      </span>
                    )}
                  </span>
                  {ea.valor_cobrado_familia != null ? (
                    <span className="font-semibold text-primary">{formatarMoeda(ea.valor_cobrado_familia)}</span>
                  ) : (
                    <span className="font-semibold text-warning flex items-center gap-1">
                      <AlertTriangle size={10} /> Sem preço
                    </span>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        {podeAlterarSessao && (
          <div className="mt-6 pt-6 border-t border-border space-y-3">
            <p className="text-[13px] font-normal text-secondary">Ações</p>

            {!acaoAberta ? (
              <div className="flex flex-wrap gap-2">
                {sessao.estado === 'cancelada' ? (
                  <button
                    type="button"
                    onClick={() => abrirAcao('reativar')}
                    disabled={cancelarMudarReporDesativado}
                    className="flex items-center gap-1.5 bg-surface border border-field-border text-success px-3 py-2 rounded-lg text-xs font-medium transition-colors duration-150 disabled:opacity-40"
                  >
                    <RotateCcw size={13} /> Repor sessão
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => abrirAcao('cancelar')}
                      disabled={cancelarMudarReporDesativado}
                      className="flex items-center gap-1.5 bg-surface border border-field-border text-danger px-3 py-2 rounded-lg text-xs font-medium transition-colors duration-150 disabled:opacity-40"
                    >
                      <Ban size={13} /> Cancelar
                    </button>
                    <button
                      type="button"
                      onClick={() => abrirAcao('mudar')}
                      disabled={cancelarMudarReporDesativado}
                      className="flex items-center gap-1.5 bg-surface border border-field-border text-warning px-3 py-2 rounded-lg text-xs font-medium transition-colors duration-150 disabled:opacity-40"
                    >
                      <CalendarClock size={13} /> Mudar hora ou dia
                    </button>
                  </>
                )}
                <button
                  type="button"
                  onClick={() => abrirAcao('professor')}
                  disabled={trocarProfessorDesativado}
                  className="flex items-center gap-1.5 bg-surface border border-field-border text-accent px-3 py-2 rounded-lg text-xs font-medium transition-colors duration-150 disabled:opacity-40"
                >
                  <UserCog size={13} /> Trocar professor
                </button>
              </div>
            ) : (
              <div className="bg-page border border-border rounded-[10px] p-4 space-y-3">
                <p className="text-xs text-warning font-semibold">
                  As famílias dos {nAlunosSessao} aluno{nAlunosSessao === 1 ? '' : 's'} recebem um aviso automático. O motivo só a direção o vê.
                </p>

                {acaoAberta === 'cancelar' && (
                  <div>
                    <label className="text-[13px] font-normal text-secondary ml-1">Motivo (opcional)</label>
                    <input
                      type="text"
                      aria-label="Motivo"
                      value={motivoAcao}
                      onChange={(e) => setMotivoAcao(e.target.value)}
                      placeholder="Só a direção vê isto"
                      className="w-full bg-surface border border-field-border text-primary min-h-11 px-3 rounded-lg text-[15px] focus:border-accent mt-1"
                    />
                  </div>
                )}

                {acaoAberta === 'mudar' && (
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="text-[13px] font-normal text-secondary ml-1">Nova data</label>
                      <CampoData
                        aria-label="Nova data"
                        value={novaData}
                        onChange={(e) => setNovaData(e.target.value)}
                        className="w-full bg-surface border border-field-border text-primary min-h-11 px-3 rounded-lg text-[15px] focus:border-accent mt-1"
                      />
                    </div>
                    <div>
                      <label className="text-[13px] font-normal text-secondary ml-1">Nova hora</label>
                      <input
                        type="time"
                        aria-label="Nova hora"
                        value={novaHora}
                        onChange={(e) => setNovaHora(e.target.value)}
                        className="w-full bg-surface border border-field-border text-primary min-h-11 px-3 rounded-lg text-[15px] focus:border-accent mt-1"
                      />
                    </div>
                  </div>
                )}

                {acaoAberta === 'professor' && (
                  <div>
                    <label className="text-[13px] font-normal text-secondary ml-1">Novo professor</label>
                    <select
                      aria-label="Novo professor"
                      value={novoProfessorId}
                      onChange={(e) => setNovoProfessorId(e.target.value)}
                      className="w-full bg-surface border border-field-border text-primary min-h-11 px-3 rounded-lg text-[15px] focus:border-accent mt-1 appearance-none"
                    >
                      <option value="">Escolhe...</option>
                      {outrosProfessores.map((p: any) => (
                        <option key={p.id} value={p.id}>{p.name}</option>
                      ))}
                    </select>
                  </div>
                )}

                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setAcaoAberta(null)}
                    disabled={alterando}
                    className="px-4 py-2.5 bg-surface hover:bg-border rounded-lg font-medium text-xs transition-colors duration-150 disabled:opacity-50"
                  >
                    Cancelar
                  </button>
                  <button
                    type="button"
                    onClick={handleConfirmarAcao}
                    disabled={alterando}
                    className="flex-1 py-2.5 bg-accent hover:bg-accent-hover text-on-accent rounded-lg font-medium text-xs flex items-center justify-center gap-2 transition-colors duration-150 disabled:opacity-50"
                  >
                    {alterando ? <Loader2 size={14} className="animate-spin" /> : null} Confirmar
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        <div className="flex gap-3 mt-6">
          <button
            onClick={handleApagar}
            disabled={deleting || saving}
            className="p-4 bg-surface border border-field-border text-danger hover:bg-danger-bg rounded-lg transition-colors duration-150 disabled:opacity-50"
          >
            {deleting ? <Loader2 className="animate-spin" size={18} /> : <Trash2 size={18} />}
          </button>
          <button
            onClick={handleGuardar}
            disabled={saving || deleting}
            className="flex-1 bg-accent hover:bg-accent-hover text-on-accent p-4 rounded-lg font-medium flex items-center justify-center gap-2 transition-colors duration-150 disabled:opacity-50"
          >
            {saving ? <Loader2 className="animate-spin" size={18} /> : <Save size={18} />}
            Guardar
          </button>
        </div>
      </div>
    </div>
  );
}

// --- NOVA EXPLICAÇÃO: escolher aluno(s), data, hora, disciplina opcional ---
type EtapaExplicacao = 'nova' | 'alunos' | 'rpc';

function NovaExplicacaoModal({
  professorId, centroId, subjects, alunosAtivos, fixosProfessorIds, initialAlunoIds, initialDisciplinaId, pedidoMensagemId, pedidoAlunoId,
  pedidoDetalhe,
  onClose, onCreated, showError, showSuccess,
}: any) {
  const { confirmar, dialogoConfirmar } = useConfirmar();
  const [alunoIds, setAlunoIds] = useState<string[]>(initialAlunoIds || []);
  const [buscaAluno, setBuscaAluno] = useState('');
  // Desligada por defeito a cada abertura do formulário — nunca guardada
  // (nem em localStorage, nem entre sessões). Ligada, a pesquisa passa a
  // incluir também os alunos só de sala de estudo.
  const [mostrarSalaEstudo, setMostrarSalaEstudo] = useState(false);
  // Pré-preenchidos a partir do pedido da família quando existe — a próxima
  // ocorrência do primeiro dia pedido, e a hora só se o texto livre do
  // horário tiver uma hora legível. Tudo continua editável a seguir.
  const [data, setData] = useState<string>(() =>
    pedidoDetalhe?.dias?.length > 0 ? proximaOcorrencia(pedidoDetalhe.dias[0]) : ''
  );
  const [horaInicio, setHoraInicio] = useState<string>(() =>
    pedidoDetalhe ? extrairHoraDoPedido(pedidoDetalhe.horario) : ''
  );
  const [disciplinaId, setDisciplinaId] = useState(initialDisciplinaId || '');
  const [saving, setSaving] = useState(false);
  // Fluxo em etapas, cada uma com repetição própria: 'nova' (nada criado
  // ainda) -> 'alunos' (sessão criada, falta inserir explicacoes_alunos) ->
  // 'rpc' (alunos associados, falta marcar_pedido_explicacao, só quando há
  // pedido). Um novo clique em handleCriar nunca repete uma etapa já feita
  // — só continua da etapa guardada aqui. etapaRef é a fonte da verdade
  // (lida de forma síncrona dentro de handleCriar); etapa é só para o JSX.
  const explicacaoCriadaIdRef = useRef<string | null>(null);
  const etapaRef = useRef<EtapaExplicacao>('nova');
  const [etapa, setEtapa] = useState<EtapaExplicacao>('nova');
  const definirEtapa = (e: EtapaExplicacao) => { etapaRef.current = e; setEtapa(e); };

  // Uma sessão em grupo é sempre do mesmo ano escolar — o cálculo do
  // professor (trigger calcular_valores_explicacao) assume isto para
  // resolver uma tarifa inequívoca. Só valida ao adicionar; remover nunca
  // é bloqueado.
  const toggleAluno = (id: string) => {
    const jaSelecionado = alunoIds.includes(id);
    if (!jaSelecionado && alunoIds.length > 0) {
      const anoDoGrupo = alunosAtivos.find((a: any) => a.id === alunoIds[0])?.ano_escolar;
      const anoDoNovo = alunosAtivos.find((a: any) => a.id === id)?.ano_escolar;
      if (anoDoGrupo != null && anoDoNovo !== anoDoGrupo) {
        showError('Todos os alunos de uma sessão têm de ser do mesmo ano escolar.');
        return;
      }
    }
    setAlunoIds((prev) => (jaSelecionado ? prev.filter((a) => a !== id) : [...prev, id]));
  };

  // Fixos do professor primeiro (sort estável — preserva a ordem alfabética
  // original de alunosAtivos dentro de cada grupo); fixosProfessorIds vem
  // sempre vazio fora do papel professor, por isso esta troca nunca
  // acontece para o admin.
  const alunosFiltrados = [...filtrarAlunosParaExplicacao(alunosAtivos, buscaAluno, mostrarSalaEstudo, alunoIds)].sort(
    (a: any, b: any) => (fixosProfessorIds?.has(a.id) ? 0 : 1) - (fixosProfessorIds?.has(b.id) ? 0 : 1)
  );

  // Disciplinas comuns aos alunos selecionados — sem ninguém selecionado
  // ainda, mostra tudo. Disciplina continua opcional, por isso não há aviso
  // nem bloqueio quando não há nenhuma em comum, só a opção "Sem disciplina".
  const disciplinasComunsExplicacao = disciplinasComuns(
    subjects,
    alunoIds.map((id) => alunosAtivos.find((a: any) => a.id === id)?.ano_escolar)
  );

  useEffect(() => {
    if (disciplinaId && !disciplinasComunsExplicacao.some((s: any) => String(s.id) === disciplinaId)) {
      setDisciplinaId('');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [alunoIds]);

  // Cada passo devolve true/false — handleCriar decide o que fazer a seguir
  // a partir disso, nunca repetindo um passo que já tenha devolvido true.
  const passoInserirAlunos = async (explicacaoId: string): Promise<boolean> => {
    const linhasAlunos = alunoIds.map((aluno_id) => ({ explicacao_id: explicacaoId, aluno_id }));
    const { error } = await supabase.from('explicacoes_alunos').insert(linhasAlunos);
    if (error) {
      showError('A sessão já foi criada, mas não foi possível associar os alunos: ' + error.message + ' — tenta outra vez.');
      return false;
    }
    return true;
  };

  const passoMarcarPedido = async (explicacaoId: string): Promise<boolean> => {
    const { error } = await supabase.rpc('marcar_pedido_explicacao', {
      p_mensagem_id: pedidoMensagemId,
      p_explicacao_id: explicacaoId,
    });
    if (error) {
      showError('A sessão e os alunos já estão associados, mas não foi possível marcar o pedido como atendido: ' + error.message + ' — tenta outra vez.');
      return false;
    }
    return true;
  };

  const handleCriar = async () => {
    if (saving) return;
    setSaving(true);
    try {
      if (etapaRef.current === 'nova') {
        if (alunoIds.length === 0) { showError('Escolhe pelo menos um aluno.'); return; }
        if (!data || !horaInicio) { showError('Preenche a data e a hora.'); return; }
        // Validado ANTES de criar — se o aluno do pedido foi retirado da
        // seleção, nada é criado.
        if (pedidoAlunoId && !alunoIds.includes(pedidoAlunoId)) {
          showError('O aluno do pedido tem de estar na sessão.');
          return;
        }

        const { data: { user } } = await supabase.auth.getUser();
        const { data: novaExp, error: errExp } = await supabase
          .from('explicacoes')
          .insert({
            centro_id: centroId,
            professor_id: professorId,
            disciplina_id: disciplinaId ? Number(disciplinaId) : null,
            data,
            hora_inicio: horaInicio,
            created_by: user?.id,
          })
          .select()
          .single();

        if (errExp) { showError('Erro ao criar explicação: ' + errExp.message); return; }

        explicacaoCriadaIdRef.current = novaExp.id;
        definirEtapa('alunos');
      }

      if (etapaRef.current === 'alunos') {
        const ok = await passoInserirAlunos(explicacaoCriadaIdRef.current!);
        if (!ok) return;

        if (!pedidoMensagemId) {
          showSuccess('Explicação marcada com sucesso.');
          onCreated();
          return;
        }
        definirEtapa('rpc');
      }

      if (etapaRef.current === 'rpc') {
        const ok = await passoMarcarPedido(explicacaoCriadaIdRef.current!);
        if (!ok) return;

        showSuccess('Explicação marcada e pedido atendido.');
        onCreated();
      }
    } finally {
      setSaving(false);
    }
  };

  // Fechar com a sessão já criada mas o fluxo por terminar exige
  // confirmação explícita — a sessão fica mesmo assim, só deixa de haver
  // forma automática de terminar o que falta.
  const handleTentarFechar = async () => {
    if (etapaRef.current === 'nova') { onClose(); return; }
    const falta = etapaRef.current === 'alunos' ? 'associar os alunos à sessão' : 'marcar o pedido como atendido';
    if (await confirmar({ titulo: 'Sessão por terminar', mensagem: `A sessão já foi criada, mas ainda falta ${falta}. Se saíres agora, tens de resolver isto à mão. Sair mesmo assim?`, confirmarTexto: 'Sair mesmo assim', perigo: true })) {
      onClose();
    }
  };

  return (
    <div className="fixed inset-0 bg-primary/40 z-50 flex items-center justify-center p-4" onClick={(e) => { if (e.target === e.currentTarget) handleTentarFechar(); }}>
      {dialogoConfirmar}
      <div className="bg-surface border border-border w-full max-w-md rounded-[10px] shadow-[0_8px_24px_rgba(36,31,24,0.12)] p-8 max-h-[85vh] overflow-y-auto">
        <div className="flex items-center justify-between mb-2">
          <h2 className="text-primary font-serif font-semibold text-[21px]">Nova explicação</h2>
          <button onClick={handleTentarFechar} className="text-secondary hover:text-primary transition-colors">
            <X size={20} />
          </button>
        </div>
        {pedidoMensagemId && pedidoDetalhe && (
          <div className="bg-accent-soft border border-accent/20 rounded-[10px] p-4 mb-4 space-y-1">
            <p className="text-[13px] font-normal text-accent mb-1.5">Pedido da família</p>
            {pedidoDetalhe.disciplina && (
              <p className="text-xs text-primary"><span className="font-semibold">Disciplina:</span> {pedidoDetalhe.disciplina}</p>
            )}
            {pedidoDetalhe.dias.length > 0 && (
              <p className="text-xs text-primary"><span className="font-semibold">Dias:</span> {pedidoDetalhe.dias.map((d: number) => DIAS_SEMANA_EXTENSO[d] ?? d).join(', ')}</p>
            )}
            {pedidoDetalhe.horario && (
              <p className="text-xs text-primary"><span className="font-semibold">Horário:</span> {pedidoDetalhe.horario}</p>
            )}
            {pedidoDetalhe.nota && (
              <p className="text-xs text-primary">"{pedidoDetalhe.nota}"</p>
            )}
          </div>
        )}
        {pedidoMensagemId && !pedidoDetalhe && (
          <p className="text-xs text-accent font-semibold mb-4">A marcar um pedido de explicação da família.</p>
        )}
        {etapa === 'alunos' && (
          <p className="text-xs text-warning font-semibold mb-4">A sessão já foi criada. Falta associar os alunos — tenta outra vez.</p>
        )}
        {etapa === 'rpc' && (
          <p className="text-xs text-warning font-semibold mb-4">A sessão e os alunos já estão associados. Falta marcar o pedido como atendido — tenta outra vez.</p>
        )}

        <div className="space-y-4">
          <div>
            <label className="text-[13px] font-normal text-secondary ml-1 flex items-center gap-1.5">
              <Users size={12} /> Alunos
            </label>
            <div className="relative mt-1">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-secondary" size={14} />
              <input
                type="text"
                placeholder="Pesquisar aluno..."
                value={buscaAluno}
                onChange={(e) => setBuscaAluno(e.target.value)}
                disabled={etapa !== 'nova'}
                className="w-full bg-surface border border-field-border text-primary pl-9 pr-3 py-2.5 rounded-lg focus:border-accent text-sm disabled:opacity-50"
              />
            </div>
            <label className="flex items-center gap-2 min-h-11 text-xs font-semibold text-secondary cursor-pointer">
              <input
                type="checkbox"
                checked={mostrarSalaEstudo}
                onChange={(e) => setMostrarSalaEstudo(e.target.checked)}
                disabled={etapa !== 'nova'}
                className="shrink-0 accent-accent disabled:opacity-50"
              />
              <span>Mostrar também os alunos de sala de estudo</span>
            </label>
            <div className="max-h-40 overflow-y-auto mt-2 space-y-1 border border-border rounded-[10px] p-2">
              {alunosFiltrados.length === 0 ? (
                <p className="text-xs text-secondary p-2">
                  {mostrarSalaEstudo ? 'Nenhum aluno encontrado.' : SEM_RESULTADOS_SO_EXPLICACOES}
                </p>
              ) : (
                alunosFiltrados.map((aluno: any) => {
                  const selecionado = alunoIds.includes(aluno.id);
                  const avisoSalaEstudo = selecionado && modalidadeDoAluno(aluno) === 'sala_estudo';
                  const ehFixo = fixosProfessorIds?.has(aluno.id);
                  return (
                    <div key={aluno.id}>
                      <button
                        type="button"
                        onClick={() => toggleAluno(aluno.id)}
                        disabled={etapa !== 'nova'}
                        className={`w-full text-left px-3 py-2 rounded-lg text-sm font-medium transition-colors duration-150 disabled:opacity-50 flex items-center gap-1.5 ${
                          selecionado ? 'bg-accent text-on-accent' : 'bg-surface text-primary hover:bg-raised'
                        }`}
                      >
                        <span className="min-w-0 break-words">{rotuloAluno(aluno.nome, aluno.ano_escolar)}</span>
                        {ehFixo && (
                          <span className="shrink-0 px-1.5 py-0.5 rounded-md text-xs font-medium bg-success-bg text-success border border-success/30">
                            Fixo
                          </span>
                        )}
                      </button>
                      {avisoSalaEstudo && (
                        <p className="text-xs text-warning font-semibold mt-1 px-1">{AVISO_ALUNO_SALA_ESTUDO}</p>
                      )}
                    </div>
                  );
                })
              )}
            </div>
            {alunoIds.length > 0 && (
              <p className="text-xs text-accent font-semibold mt-1.5">{alunoIds.length} {pl(alunoIds.length, 'selecionado', 'selecionados')}</p>
            )}
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-[13px] font-normal text-secondary ml-1">Data</label>
              <CampoData
                value={data}
                onChange={(e) => setData(e.target.value)}
                disabled={etapa !== 'nova'}
                className="w-full bg-surface border border-field-border text-primary min-h-11 px-3 rounded-lg text-[15px] focus:border-accent mt-1 disabled:opacity-50"
              />
            </div>
            <div>
              <label className="text-[13px] font-normal text-secondary ml-1">Hora</label>
              <input
                type="time"
                value={horaInicio}
                onChange={(e) => setHoraInicio(e.target.value)}
                disabled={etapa !== 'nova'}
                className="w-full bg-surface border border-field-border text-primary min-h-11 px-3 rounded-lg text-[15px] focus:border-accent mt-1 disabled:opacity-50"
              />
            </div>
          </div>

          <div>
            <label className="text-[13px] font-normal text-secondary ml-1">Disciplina (opcional)</label>
            <select
              value={disciplinaId}
              onChange={(e) => setDisciplinaId(e.target.value)}
              disabled={etapa !== 'nova'}
              className="w-full bg-surface border border-field-border text-primary min-h-11 px-3 rounded-lg text-[15px] focus:border-accent mt-1 appearance-none disabled:opacity-50"
            >
              <option value="">Sem disciplina</option>
              {disciplinasComunsExplicacao.map((s: any) => (
                <option key={s.id} value={s.id}>{s.name}</option>
              ))}
            </select>
          </div>
        </div>

        <button
          onClick={handleCriar}
          disabled={saving}
          className="w-full mt-6 bg-accent hover:bg-accent-hover text-on-accent p-4 rounded-lg font-medium flex items-center justify-center gap-2 transition-colors duration-150 disabled:opacity-50"
        >
          {saving ? <Loader2 className="animate-spin" size={18} /> : <Plus size={18} />}
          {etapa === 'alunos' ? 'Repetir: associar alunos' : etapa === 'rpc' ? 'Repetir: marcar pedido como atendido' : 'Marcar explicação'}
        </button>
      </div>
    </div>
  );
}
