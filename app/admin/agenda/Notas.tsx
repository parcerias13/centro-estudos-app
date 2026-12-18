'use client';

import { pl } from '@/lib/plural';
import { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { supabase } from '@/lib/supabase';
import { useStatusToast, StatusToast } from '@/lib/statusToast';
import { avisarNotasConfirmadas } from '@/lib/eventoNotasAdmin';
import {
  getEscalaTeste, getEscalaPeriodo, confirmarNotaTeste, confirmarNotaPeriodo,
  corrigirNotaTeste, corrigirNotaPeriodoExistente, contarNotasPendentes,
} from '@/lib/notas';
import {
  Loader2, Search, CheckCircle2, Clock, Pencil, Check,
  RotateCcw, X, AlertTriangle,
} from 'lucide-react';
import { format } from 'date-fns';
import { dataPorExtenso } from '@/lib/formatoDatas';

type Tipo = 'teste' | 'periodo';

type LinhaNota = {
  chave: string; // `${tipo}:${id}`
  id: string;
  tipo: Tipo;
  alunoId: string;
  alunoNome: string;
  anoEscolar: number | null;
  disciplina: string;
  dataLabel: string;
  dataOrdenavel: string; // ISO — base da ordenação "mais antigas primeiro"
  notaValor: number | null;
  notaEscala: string | null;
  notaConfirmada: boolean;
  notaConfirmadaPor: string | null;
  notaConfirmadaEm: string | null;
  notaReportadaPor: string | null;
  raw: any;
};

type ResultadoLote = { status: 'ok' | 'falhou'; motivo?: string };

const LIMITE_FETCH = 200;
const PAGINA = 30;
const TAMANHO_LOTE = 4;

async function processarEmLotes<T>(itens: T[], tamanhoLote: number, worker: (item: T) => Promise<void>) {
  for (let i = 0; i < itens.length; i += tamanhoLote) {
    const lote = itens.slice(i, i + tamanhoLote);
    await Promise.all(lote.map(worker));
  }
}

function periodoLabel(periodo: number, anoLetivo: string) {
  return `${periodo}º período · ${anoLetivo}`;
}

export default function NotasConteudo() {
  const { toast, showError, showSuccess } = useStatusToast();

  const [loadingPagina, setLoadingPagina] = useState(true);
  const [role, setRole] = useState<string | null>(null);
  const [userId, setUserId] = useState<string | null>(null);
  const [centroId, setCentroId] = useState<string | null>(null);

  const [aba, setAba] = useState<'pendentes' | 'confirmadas'>('pendentes');
  const [linhasPendentes, setLinhasPendentes] = useState<LinhaNota[] | null>(null);
  const [linhasConfirmadas, setLinhasConfirmadas] = useState<LinhaNota[] | null>(null);
  const [totalPendentes, setTotalPendentes] = useState(0);
  const [loadingLista, setLoadingLista] = useState(false);

  const [pesquisa, setPesquisa] = useState('');
  const [filtroAno, setFiltroAno] = useState('');
  const [filtroDisciplina, setFiltroDisciplina] = useState('');
  const [visivel, setVisivel] = useState(PAGINA);

  const [selecionados, setSelecionados] = useState<Set<string>>(new Set());
  const [aConfirmarLote, setAConfirmarLote] = useState(false);
  const [confirmandoLote, setConfirmandoLote] = useState(false);
  const [progressoLote, setProgressoLote] = useState({ total: 0, concluidos: 0 });
  const [resultadosLote, setResultadosLote] = useState<Map<string, ResultadoLote>>(new Map());
  const [resumoLoteVisivel, setResumoLoteVisivel] = useState(false);

  const [confirmandoUnicaChave, setConfirmandoUnicaChave] = useState<string | null>(null);
  const [corrigindoChave, setCorrigindoChave] = useState<string | null>(null);
  const [valorCorrecao, setValorCorrecao] = useState('');
  const [guardandoCorrecao, setGuardandoCorrecao] = useState(false);

  const isFetchingPendentesRef = useRef(false);
  const fetchPendentesPendingRef = useRef(false);
  const isFetchingConfirmadasRef = useRef(false);
  const fetchConfirmadasPendingRef = useRef(false);

  const podeAgir = role === 'admin' || role === 'professor';

  useEffect(() => {
    supabase.auth.getUser().then(({ data: { user } }) => {
      setRole(user?.app_metadata?.role?.toLowerCase() ?? null);
      setUserId(user?.id ?? null);
      setCentroId(user?.app_metadata?.centro_id ?? null);
      setLoadingPagina(false);
    });
  }, []);

  // Mapas de apoio (alunos, disciplinas, staff) — carregados uma vez por
  // centro e reutilizados a montar as linhas das duas listas. alunos/
  // disciplinas vivem em refs, não em estado: são lidos de imediato por
  // montarLinhaTeste/Periodo logo a seguir a carregarMapas, dentro da MESMA
  // função assíncrona — usar estado React aqui arriscava uma corrida (a
  // primeira busca das linhas a correr antes do re-render que publicava o
  // novo Map, construindo linhas com o nome "Aluno" de reserva). staffMap
  // fica em estado porque só é lido de forma reativa, no render, para
  // "Registada por"/"Confirmada por" — aí não há essa corrida.
  const alunosMapRef = useRef<Map<string, { nome: string; ano_escolar: number | null }>>(new Map());
  const disciplinasMapRef = useRef<Map<number, string>>(new Map());
  const [staffMap, setStaffMap] = useState<Map<string, string>>(new Map());

  const carregarMapas = useCallback(async (centro_id: string) => {
    const [{ data: alunosData }, { data: subjectsData }, { data: staffData }] = await Promise.all([
      supabase.from('alunos').select('id, nome, ano_escolar').eq('centro_id', centro_id),
      supabase.from('subjects').select('id, name').eq('centro_id', centro_id),
      supabase.from('staff').select('id, name').eq('centro_id', centro_id),
    ]);
    alunosMapRef.current = new Map((alunosData || []).map((a: any) => [a.id, { nome: a.nome, ano_escolar: a.ano_escolar }]));
    disciplinasMapRef.current = new Map((subjectsData || []).map((s: any) => [s.id, s.name]));
    setStaffMap(new Map((staffData || []).map((s: any) => [s.id, s.name])));
  }, []);

  const montarLinhaTeste = useCallback((e: any): LinhaNota => {
    const aluno = alunosMapRef.current.get(e.aluno_id);
    return {
      chave: `teste:${e.id}`,
      id: e.id,
      tipo: 'teste',
      alunoId: e.aluno_id,
      alunoNome: aluno?.nome ?? 'Aluno',
      anoEscolar: aluno?.ano_escolar ?? null,
      disciplina: e.subject_name,
      dataLabel: dataPorExtenso(e.date),
      dataOrdenavel: e.created_at,
      notaValor: e.nota_valor,
      notaEscala: e.nota_escala,
      notaConfirmada: e.nota_confirmada,
      notaConfirmadaPor: e.nota_confirmada_por,
      notaConfirmadaEm: e.nota_confirmada_em,
      notaReportadaPor: e.nota_reportada_por,
      raw: e,
    };
  }, []);

  const montarLinhaPeriodo = useCallback((n: any): LinhaNota => {
    const aluno = alunosMapRef.current.get(n.aluno_id);
    return {
      chave: `periodo:${n.id}`,
      id: n.id,
      tipo: 'periodo',
      alunoId: n.aluno_id,
      alunoNome: aluno?.nome ?? 'Aluno',
      anoEscolar: aluno?.ano_escolar ?? null,
      disciplina: disciplinasMapRef.current.get(n.disciplina_id) ?? 'Disciplina',
      dataLabel: periodoLabel(n.periodo, n.ano_letivo),
      dataOrdenavel: n.created_at,
      notaValor: n.nota,
      notaEscala: n.nota_escala,
      notaConfirmada: n.nota_confirmada,
      notaConfirmadaPor: n.nota_confirmada_por,
      notaConfirmadaEm: n.nota_confirmada_em,
      notaReportadaPor: n.nota_reportada_por,
      raw: n,
    };
  }, []);

  const carregarPendentes = useCallback(async (centro_id: string) => {
    if (isFetchingPendentesRef.current) { fetchPendentesPendingRef.current = true; return; }
    isFetchingPendentesRef.current = true;
    try {
      const [{ data: examsData, error: erroExams }, { data: periodoData, error: erroPeriodo }, total] = await Promise.all([
        supabase.from('exams').select('*').eq('centro_id', centro_id).eq('nota_confirmada', false).not('nota_valor', 'is', null).order('created_at', { ascending: true }).limit(LIMITE_FETCH),
        supabase.from('notas_periodo').select('*').eq('centro_id', centro_id).eq('nota_confirmada', false).order('created_at', { ascending: true }).limit(LIMITE_FETCH),
        contarNotasPendentes(supabase, centro_id),
      ]);
      if (erroExams || erroPeriodo) {
        showError('Não foi possível carregar as notas por confirmar: ' + (erroExams || erroPeriodo)!.message);
        return;
      }
      const linhas = [...(examsData || []).map(montarLinhaTeste), ...(periodoData || []).map(montarLinhaPeriodo)]
        .sort((a, b) => a.dataOrdenavel.localeCompare(b.dataOrdenavel));
      setLinhasPendentes(linhas);
      setTotalPendentes(total);
    } finally {
      isFetchingPendentesRef.current = false;
      if (fetchPendentesPendingRef.current) {
        fetchPendentesPendingRef.current = false;
        carregarPendentes(centro_id);
      }
    }
  }, [showError, montarLinhaTeste, montarLinhaPeriodo]);

  const carregarConfirmadas = useCallback(async (centro_id: string) => {
    if (isFetchingConfirmadasRef.current) { fetchConfirmadasPendingRef.current = true; return; }
    isFetchingConfirmadasRef.current = true;
    try {
      const desde = new Date();
      desde.setDate(desde.getDate() - 30);
      const desdeISO = desde.toISOString();
      const [{ data: examsData, error: erroExams }, { data: periodoData, error: erroPeriodo }] = await Promise.all([
        supabase.from('exams').select('*').eq('centro_id', centro_id).eq('nota_confirmada', true).gte('nota_confirmada_em', desdeISO).order('nota_confirmada_em', { ascending: false }).limit(LIMITE_FETCH),
        supabase.from('notas_periodo').select('*').eq('centro_id', centro_id).eq('nota_confirmada', true).gte('nota_confirmada_em', desdeISO).order('nota_confirmada_em', { ascending: false }).limit(LIMITE_FETCH),
      ]);
      if (erroExams || erroPeriodo) {
        showError('Não foi possível carregar as notas confirmadas: ' + (erroExams || erroPeriodo)!.message);
        return;
      }
      const linhas = [...(examsData || []).map(montarLinhaTeste), ...(periodoData || []).map(montarLinhaPeriodo)]
        .sort((a, b) => (b.notaConfirmadaEm || '').localeCompare(a.notaConfirmadaEm || ''));
      setLinhasConfirmadas(linhas);
    } finally {
      isFetchingConfirmadasRef.current = false;
      if (fetchConfirmadasPendingRef.current) {
        fetchConfirmadasPendingRef.current = false;
        carregarConfirmadas(centro_id);
      }
    }
  }, [showError, montarLinhaTeste, montarLinhaPeriodo]);

  const carregarTudo = useCallback(async (centro_id: string) => {
    setLoadingLista(true);
    await carregarMapas(centro_id);
    setLoadingLista(false);
  }, [carregarMapas]);

  useEffect(() => {
    if (centroId) carregarTudo(centroId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [centroId]);

  // Só busca as linhas depois de os mapas (alunos/disciplinas) já terem
  // chegado — montarLinhaTeste/Periodo dependem deles para o nome/disciplina.
  useEffect(() => {
    if (centroId && !loadingLista) {
      carregarPendentes(centroId);
      carregarConfirmadas(centroId);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [centroId, loadingLista]);

  // Atualização a cada 30s enquanto o separador está visível, ao ganhar
  // foco, e imediatamente a seguir a confirmar notas — mesmo padrão do
  // badge "Notas" na sidebar.
  useEffect(() => {
    if (!centroId) return;
    const atualizarTudo = () => {
      carregarPendentes(centroId);
      carregarConfirmadas(centroId);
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
  }, [centroId, carregarPendentes, carregarConfirmadas]);

  // Reset de paginação/seleção ao trocar de separador ou de filtros.
  useEffect(() => { setVisivel(PAGINA); setSelecionados(new Set()); }, [aba, pesquisa, filtroAno, filtroDisciplina]);

  const listaAtiva = aba === 'pendentes' ? linhasPendentes : linhasConfirmadas;

  const anosDisponiveis = useMemo(() => {
    const set = new Set<number>();
    (listaAtiva || []).forEach((l) => { if (l.anoEscolar != null) set.add(l.anoEscolar); });
    return Array.from(set).sort((a, b) => a - b);
  }, [listaAtiva]);

  const disciplinasDisponiveis = useMemo(() => {
    const set = new Set<string>();
    (listaAtiva || []).forEach((l) => set.add(l.disciplina));
    return Array.from(set).sort();
  }, [listaAtiva]);

  const linhasFiltradas = useMemo(() => {
    let lista = listaAtiva || [];
    if (pesquisa.trim()) {
      const termo = pesquisa.trim().toLowerCase();
      lista = lista.filter((l) => l.alunoNome.toLowerCase().includes(termo));
    }
    if (filtroAno) lista = lista.filter((l) => String(l.anoEscolar) === filtroAno);
    if (filtroDisciplina) lista = lista.filter((l) => l.disciplina === filtroDisciplina);
    return lista;
  }, [listaAtiva, pesquisa, filtroAno, filtroDisciplina]);

  const linhasVisiveis = linhasFiltradas.slice(0, visivel);

  const nomeRegistadoPor = (l: LinhaNota) => {
    if (l.notaReportadaPor === l.alunoId) return 'o próprio aluno';
    if (l.notaReportadaPor && staffMap.has(l.notaReportadaPor)) return staffMap.get(l.notaReportadaPor)!;
    return '—';
  };

  const nomeConfirmadoPor = (l: LinhaNota) => (l.notaConfirmadaPor && staffMap.has(l.notaConfirmadaPor)) ? staffMap.get(l.notaConfirmadaPor)! : '—';

  const atualizarAposConfirmar = (chave: string, novaLinha: LinhaNota) => {
    setLinhasPendentes((prev) => (prev || []).filter((l) => l.chave !== chave));
    setLinhasConfirmadas((prev) => [novaLinha, ...(prev || [])]);
    setTotalPendentes((prev) => Math.max(0, prev - 1));
    avisarNotasConfirmadas();
  };

  const handleConfirmarUnica = async (l: LinhaNota) => {
    if (confirmandoUnicaChave) return;
    setConfirmandoUnicaChave(l.chave);
    try {
      const resultado = l.tipo === 'teste' ? await confirmarNotaTeste(supabase, l.id) : await confirmarNotaPeriodo(supabase, l.id);
      if (!resultado.ok) {
        showError('Não foi possível confirmar: ' + (resultado.motivo === 'erro_servidor' ? resultado.mensagem : 'erro inesperado.'));
        return;
      }
      const nova = l.tipo === 'teste' ? montarLinhaTeste(resultado.data[0]) : montarLinhaPeriodo(resultado.data[0]);
      atualizarAposConfirmar(l.chave, nova);
      showSuccess('Nota confirmada.');
    } finally {
      setConfirmandoUnicaChave(null);
    }
  };

  const toggleSelecionado = (chave: string) => {
    setSelecionados((atual) => {
      const copia = new Set(atual);
      if (copia.has(chave)) copia.delete(chave);
      else copia.add(chave);
      return copia;
    });
  };

  const toggleSelecionarTodosVisiveis = () => {
    setSelecionados((atual) => {
      const todosMarcados = linhasVisiveis.length > 0 && linhasVisiveis.every((l) => atual.has(l.chave));
      if (todosMarcados) return new Set();
      return new Set(linhasVisiveis.map((l) => l.chave));
    });
  };

  const confirmarUma = async (chave: string): Promise<ResultadoLote> => {
    const [tipo, id] = chave.split(':') as [Tipo, string];
    const resultado = tipo === 'teste' ? await confirmarNotaTeste(supabase, id) : await confirmarNotaPeriodo(supabase, id);
    if (!resultado.ok) return { status: 'falhou', motivo: resultado.motivo === 'erro_servidor' ? resultado.mensagem : 'não foi possível confirmar' };
    const linhaOriginal = (linhasPendentes || []).find((l) => l.chave === chave);
    if (linhaOriginal) {
      const nova = tipo === 'teste' ? montarLinhaTeste(resultado.data[0]) : montarLinhaPeriodo(resultado.data[0]);
      atualizarAposConfirmar(chave, nova);
    }
    return { status: 'ok' };
  };

  const executarConfirmacaoLote = async (chaves: string[]) => {
    if (chaves.length === 0) return;
    setConfirmandoLote(true);
    setProgressoLote({ total: chaves.length, concluidos: 0 });
    const novosResultados = new Map(resultadosLote);
    await processarEmLotes(chaves, TAMANHO_LOTE, async (chave) => {
      const resultado = await confirmarUma(chave);
      novosResultados.set(chave, resultado);
      setResultadosLote(new Map(novosResultados));
      setProgressoLote((atual) => ({ ...atual, concluidos: atual.concluidos + 1 }));
    });
    setConfirmandoLote(false);
    setResumoLoteVisivel(true);
    setAConfirmarLote(false);
    setSelecionados(new Set());
    const sucesso = chaves.filter((c) => novosResultados.get(c)?.status === 'ok').length;
    showSuccess(`Confirmação concluída: ${sucesso} ${pl(sucesso, 'nota confirmada', 'notas confirmadas')}.`);
  };

  const handleConfirmarSelecionadas = () => executarConfirmacaoLote(Array.from(selecionados));
  const handleRepetirFalhadas = () => {
    const falhadas = Array.from(resultadosLote.entries()).filter(([, r]) => r.status === 'falhou').map(([chave]) => chave);
    executarConfirmacaoLote(falhadas);
  };

  const abrirCorrecao = (l: LinhaNota) => {
    setCorrigindoChave(l.chave);
    setValorCorrecao(l.notaValor != null ? String(l.notaValor) : '');
  };
  const fecharCorrecao = () => { setCorrigindoChave(null); setValorCorrecao(''); };

  const handleGuardarECorrigir = async (l: LinhaNota) => {
    if (guardandoCorrecao) return;
    const escala = l.tipo === 'teste' ? getEscalaTeste(l.anoEscolar) : getEscalaPeriodo(l.anoEscolar);
    setGuardandoCorrecao(true);
    try {
      const resultado = l.tipo === 'teste'
        ? await corrigirNotaTeste(supabase, l.raw, valorCorrecao, l.anoEscolar, true, userId)
        : await corrigirNotaPeriodoExistente(supabase, l.raw, valorCorrecao, l.anoEscolar, true, userId);

      if (!resultado.ok) {
        if (resultado.motivo === 'invalido' || resultado.motivo === 'fora_da_escala') {
          showError(`Escreve um valor entre ${escala.min} e ${escala.max}.`);
        } else {
          showError('Não foi possível guardar: ' + resultado.mensagem);
        }
        return;
      }
      const nova = l.tipo === 'teste' ? montarLinhaTeste(resultado.data[0]) : montarLinhaPeriodo(resultado.data[0]);
      if (l.notaConfirmada) {
        // Já estava confirmada — continua confirmada, só atualiza a linha no lugar.
        setLinhasConfirmadas((prev) => (prev || []).map((x) => (x.chave === l.chave ? nova : x)));
      } else {
        atualizarAposConfirmar(l.chave, nova);
      }
      fecharCorrecao();
      showSuccess('Nota corrigida e confirmada.');
    } finally {
      setGuardandoCorrecao(false);
    }
  };

  if (loadingPagina) {
    return <div className="min-h-[60vh] flex items-center justify-center"><Loader2 className="animate-spin text-accent" aria-label="A carregar" /></div>;
  }

  const totalSelecionados = selecionados.size;
  const resumoLote = {
    confirmadas: Array.from(resultadosLote.values()).filter((r) => r.status === 'ok').length,
    falhadas: Array.from(resultadosLote.entries()).filter(([, r]) => r.status === 'falhou'),
  };
  const classeFiltro = 'min-h-11 bg-surface border border-field-border text-primary text-[15px] px-3 rounded-lg transition-colors duration-150';

  return (
    <div className="space-y-5">
      <p className="text-secondary text-sm">
        Testes e notas de período por confirmar.
        {aba === 'pendentes' && podeAgir && ' Marca as caixas à esquerda para confirmar várias de uma vez.'}
      </p>

      {/* Separadores */}
      <div role="group" aria-label="Estado das notas" className="flex items-center bg-page border border-border rounded-[10px] overflow-hidden p-1 w-fit">
        <button
          onClick={() => setAba('pendentes')}
          className={`min-h-10 px-4 text-sm font-medium rounded-lg transition-colors duration-150 ${aba === 'pendentes' ? 'bg-accent text-on-accent' : 'text-secondary hover:text-primary'}`}
        >
          Por confirmar {totalPendentes > 0 ? `(${totalPendentes})` : ''}
        </button>
        <button
          onClick={() => setAba('confirmadas')}
          className={`min-h-10 px-4 text-sm font-medium rounded-lg transition-colors duration-150 ${aba === 'confirmadas' ? 'bg-accent text-on-accent' : 'text-secondary hover:text-primary'}`}
        >
          Confirmadas
        </button>
      </div>

      {!podeAgir && (
        <p className="flex items-center gap-2 text-[13px] text-secondary">
          <AlertTriangle size={14} className="shrink-0 text-warning" aria-hidden="true" />
          A secretaria vê a lista, mas não confirma.
        </p>
      )}

      {/* Filtros */}
      <div className="flex flex-wrap gap-3">
        <div className="relative flex-1 min-w-48">
          <Search size={16} aria-hidden="true" className="absolute left-3 top-1/2 -translate-y-1/2 text-secondary" />
          <input
            aria-label="Pesquisar aluno"
            value={pesquisa}
            onChange={(e) => setPesquisa(e.target.value)}
            placeholder="Nome do aluno"
            className={`${classeFiltro} w-full pl-10 placeholder:text-secondary`}
          />
        </div>
        <select aria-label="Filtrar por ano" value={filtroAno} onChange={(e) => setFiltroAno(e.target.value)} className={classeFiltro}>
          <option value="">Todos os anos</option>
          {anosDisponiveis.map((a) => <option key={a} value={a}>{a}.º ano</option>)}
        </select>
        <select aria-label="Filtrar por disciplina" value={filtroDisciplina} onChange={(e) => setFiltroDisciplina(e.target.value)} className={classeFiltro}>
          <option value="">Todas as disciplinas</option>
          {disciplinasDisponiveis.map((d) => <option key={d} value={d}>{d}</option>)}
        </select>
      </div>

      {/* Lista */}
      {loadingLista || listaAtiva === null ? (
        <div className="flex justify-center py-10"><Loader2 className="animate-spin text-accent" aria-label="A carregar" /></div>
      ) : linhasFiltradas.length === 0 ? (
        <div className="bg-surface border border-border rounded-[10px] py-14 px-6 text-center">
          <p className="text-secondary text-sm">
            {aba === 'pendentes' ? 'Sem notas por confirmar.' : 'Sem notas confirmadas nos últimos 30 dias.'}
            {aba === 'pendentes' && (
              <> <button type="button" onClick={() => setAba('confirmadas')} className="text-accent font-medium underline underline-offset-2">Ver as confirmadas</button></>
            )}
          </p>
        </div>
      ) : (
        <>
          <ul className="bg-surface border border-border rounded-[10px] divide-y divide-divider">
            {linhasVisiveis.map((l) => (
              <LinhaNotaItem
                key={l.chave}
                linha={l}
                aba={aba}
                podeAgir={podeAgir}
                selecionado={selecionados.has(l.chave)}
                toggleSelecionado={() => toggleSelecionado(l.chave)}
                nomeRegistadoPor={nomeRegistadoPor(l)}
                nomeConfirmadoPor={nomeConfirmadoPor(l)}
                confirmando={confirmandoUnicaChave === l.chave}
                onConfirmar={() => handleConfirmarUnica(l)}
                aCorrigir={corrigindoChave === l.chave}
                onAbrirCorrigir={() => abrirCorrecao(l)}
                onFecharCorrigir={fecharCorrecao}
                valorCorrecao={valorCorrecao}
                onMudarValorCorrecao={setValorCorrecao}
                onGuardarCorrecao={() => handleGuardarECorrigir(l)}
                guardandoCorrecao={guardandoCorrecao}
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

      {/* Barra de seleção em lote */}
      {aba === 'pendentes' && podeAgir && totalSelecionados > 0 && (
        <div className="flex flex-col gap-3 border-t border-border pt-4">
          {confirmandoLote && (
            <div className="space-y-2">
              <div className="h-2 bg-raised rounded-full overflow-hidden">
                <div className="h-full bg-accent transition-colors duration-150" style={{ width: `${progressoLote.total > 0 ? (progressoLote.concluidos / progressoLote.total) * 100 : 0}%` }} />
              </div>
              <p className="text-[13px] text-secondary tabular-nums">{progressoLote.concluidos} / {progressoLote.total}</p>
            </div>
          )}

          {!aConfirmarLote ? (
            <div className="flex items-center gap-3 flex-wrap">
              <p className="text-sm font-semibold text-primary">{totalSelecionados} selecionada{totalSelecionados === 1 ? '' : 's'}</p>
              <button
                onClick={() => setAConfirmarLote(true)}
                disabled={confirmandoLote}
                className="min-h-11 bg-accent hover:bg-accent-hover disabled:opacity-40 text-on-accent px-5 rounded-lg font-medium text-sm flex items-center gap-2 transition-colors duration-150"
              >
                <Check size={16} aria-hidden="true" /> Confirmar selecionadas
              </button>
            </div>
          ) : (
            <div className="bg-warning-bg border border-warning/30 rounded-[10px] p-4 flex flex-wrap items-center justify-between gap-3">
              <p className="text-sm font-semibold text-primary">Confirmar {totalSelecionados} nota{totalSelecionados === 1 ? '' : 's'}?</p>
              <div className="flex gap-2">
                <button onClick={() => setAConfirmarLote(false)} disabled={confirmandoLote} className="min-h-11 px-4 rounded-lg font-medium text-secondary hover:text-primary transition-colors duration-150 text-sm">Cancelar</button>
                <button onClick={handleConfirmarSelecionadas} disabled={confirmandoLote} className="min-h-11 bg-accent hover:bg-accent-hover text-on-accent px-5 rounded-lg font-medium text-sm flex items-center gap-2 transition-colors duration-150">
                  {confirmandoLote ? <Loader2 className="animate-spin" size={16} aria-hidden="true" /> : <Check size={16} aria-hidden="true" />} Confirmar
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {resumoLoteVisivel && !confirmandoLote && (
        <div className="bg-surface border border-border rounded-[10px] p-4 text-sm space-y-1">
          <p className="font-semibold text-primary">Resumo da confirmação em lote</p>
          <p className="text-success">{resumoLote.confirmadas} {pl(resumoLote.confirmadas, 'confirmada', 'confirmadas')}</p>
          {resumoLote.falhadas.length > 0 && (
            <div className="text-danger space-y-1">
              <p>{resumoLote.falhadas.length} {pl(resumoLote.falhadas.length, 'falhada', 'falhadas')}:</p>
              <ul className="list-disc list-inside">
                {resumoLote.falhadas.map(([chave, r]) => {
                  const linha = (linhasPendentes || []).find((l) => l.chave === chave);
                  return <li key={chave}>{linha ? `${linha.alunoNome} · ${linha.disciplina}` : chave}: {r.motivo}</li>;
                })}
              </ul>
              <button onClick={handleRepetirFalhadas} className="mt-1 min-h-11 inline-flex items-center gap-1.5 text-sm font-medium text-accent hover:underline">
                <RotateCcw size={14} aria-hidden="true" /> Repetir só as falhadas
              </button>
            </div>
          )}
        </div>
      )}

      <StatusToast toast={toast} />
    </div>
  );
}

// --- Chip de tipo (Teste / Período) ---
function ChipTipo({ tipo }: { tipo: Tipo }) {
  return tipo === 'teste' ? (
    <span className="inline-flex items-center px-2 py-0.5 rounded-md text-xs font-medium bg-accent-soft text-accent">Teste</span>
  ) : (
    <span className="inline-flex items-center px-2 py-0.5 rounded-md text-xs font-medium bg-info-bg text-info">Período</span>
  );
}

type PropsLinha = {
  linha: LinhaNota;
  aba: 'pendentes' | 'confirmadas';
  podeAgir: boolean;
  selecionado: boolean;
  toggleSelecionado: () => void;
  nomeRegistadoPor: string;
  nomeConfirmadoPor: string;
  confirmando: boolean;
  onConfirmar: () => void;
  aCorrigir: boolean;
  onAbrirCorrigir: () => void;
  onFecharCorrigir: () => void;
  valorCorrecao: string;
  onMudarValorCorrecao: (v: string) => void;
  onGuardarCorrecao: () => void;
  guardandoCorrecao: boolean;
};

function FormCorrecao({ linha, valorCorrecao, onMudarValorCorrecao, onGuardarCorrecao, onFecharCorrigir, guardandoCorrecao }: PropsLinha) {
  const escala = linha.tipo === 'teste' ? getEscalaTeste(linha.anoEscolar) : getEscalaPeriodo(linha.anoEscolar);
  return (
    <div className="flex flex-wrap items-center gap-2 pt-1">
      <input
        type="number"
        aria-label={`Nota corrigida de ${linha.alunoNome}`}
        step={linha.tipo === 'teste' ? '0.01' : '1'}
        min={escala.min}
        max={escala.max}
        value={valorCorrecao}
        onChange={(e) => onMudarValorCorrecao(e.target.value)}
        placeholder={`${escala.min}-${escala.max}`}
        className="w-24 min-h-11 bg-surface border border-field-border text-primary px-3 rounded-lg tabular-nums text-[15px]"
      />
      <span className="text-[13px] text-secondary">/{escala.escala}</span>
      <button
        onClick={onGuardarCorrecao}
        disabled={guardandoCorrecao}
        className="min-h-11 bg-accent hover:bg-accent-hover disabled:opacity-50 text-on-accent px-4 rounded-lg text-sm font-medium flex items-center gap-2 transition-colors duration-150"
      >
        {guardandoCorrecao ? <Loader2 className="animate-spin" size={16} aria-hidden="true" /> : <Check size={16} aria-hidden="true" />} Guardar e confirmar
      </button>
      <button onClick={onFecharCorrigir} disabled={guardandoCorrecao} aria-label="Cancelar correção" className="min-h-11 min-w-11 flex items-center justify-center text-secondary hover:text-danger transition-colors duration-150">
        <X size={16} aria-hidden="true" />
      </button>
    </div>
  );
}

// Uma linha só, do telemóvel ao computador: aluno e disciplina à esquerda,
// nota e estado à direita, ações por baixo (telemóvel) ou ao lado (computador).
function LinhaNotaItem(props: PropsLinha) {
  const { linha: l, aba, podeAgir, selecionado, toggleSelecionado, nomeRegistadoPor, nomeConfirmadoPor, confirmando, onConfirmar, aCorrigir, onAbrirCorrigir } = props;
  const quem = aba === 'pendentes'
    ? (nomeRegistadoPor === 'o próprio aluno' ? 'Registada pelo próprio aluno' : `Registada por ${nomeRegistadoPor}`)
    : `Confirmada por ${nomeConfirmadoPor}${l.notaConfirmadaEm ? `, ${format(new Date(l.notaConfirmadaEm), 'dd/MM/yyyy HH:mm')}` : ''}`;
  return (
    <li data-testid="nota-linha" className="px-4 md:px-6 py-3.5">
      <div className="flex items-start gap-3">
        {aba === 'pendentes' && podeAgir && (
          <input
            type="checkbox"
            aria-label={`Selecionar ${l.alunoNome}`}
            className="accent-accent mt-1 shrink-0 w-5 h-5"
            checked={selecionado}
            onChange={toggleSelecionado}
          />
        )}
        <div className="min-w-0 flex-1 md:grid md:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_auto] md:items-center md:gap-x-6">
          <div className="min-w-0">
            <p className="font-semibold text-[15px] leading-snug text-primary break-words">{l.alunoNome}{l.anoEscolar ? ` · ${l.anoEscolar}.º ano` : ''}</p>
            <p className="text-[13px] text-secondary mt-0.5 break-words">{l.disciplina} · {l.dataLabel}</p>
          </div>
          <div className="mt-1 md:mt-0 flex flex-wrap items-center gap-x-3 gap-y-1 min-w-0">
            <ChipTipo tipo={l.tipo} />
            <span className="text-[13px] text-secondary">{quem}</span>
          </div>
          <div className="mt-1 md:mt-0 md:text-right">
            <p className="tabular-nums font-semibold text-lg text-primary">{l.notaValor}<span className="text-sm text-secondary font-normal">/{l.notaEscala}</span></p>
            <p className="text-[13px] text-secondary flex items-center gap-2 md:justify-end">
              <span aria-hidden="true" className={`w-[7px] h-[7px] rounded-full ${l.notaConfirmada ? 'bg-success' : 'bg-warning'}`} />
              {l.notaConfirmada ? 'Confirmada' : 'Por confirmar'}
            </p>
          </div>
        </div>
      </div>

      {aCorrigir && <div className={aba === 'pendentes' && podeAgir ? 'pl-8' : ''}><FormCorrecao {...props} /></div>}

      {aba === 'pendentes' && podeAgir && !aCorrigir && (
        <div className="flex gap-x-5 mt-1 pl-8">
          <button onClick={onConfirmar} disabled={confirmando} className="min-h-11 text-success hover:underline text-sm font-medium flex items-center gap-1.5">
            {confirmando ? <Loader2 className="animate-spin" size={14} aria-hidden="true" /> : <Check size={14} aria-hidden="true" />} Confirmar
          </button>
          <button onClick={onAbrirCorrigir} className="min-h-11 text-accent hover:underline text-sm font-medium flex items-center gap-1.5">
            <Pencil size={14} aria-hidden="true" /> Corrigir
          </button>
        </div>
      )}
    </li>
  );
}
