'use client';

import { pl } from '@/lib/plural';
import { useState, useEffect, useCallback } from 'react';
import { useGuardaPedidos } from '@/lib/guardaPedidos';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { supabase } from '@/lib/supabase';
import { useStatusToast, StatusToast } from '@/lib/statusToast';
import { isUnlocked, unlock, lock, touch, subscribe } from '@/lib/encarregadoUnlock';
import { getHojeLisboa } from '@/lib/dataLisboa';
import { formatarMoeda } from '@/lib/moeda';
import { getAnoLetivoAtual } from '@/lib/anoLetivo';
import { mensalidadeEmAtraso } from '@/lib/mensalidadeEmAtraso';
import { obterDadosPagamentoCentro, type DadosPagamentoCentro } from '@/lib/extrasCentro';
import {
  ArrowLeft, Lock, Unlock, Loader2, AlertTriangle, DollarSign, ClipboardList,
  MessageCircle, KeyRound, ChevronLeft, ChevronRight, CheckCircle2, Clock, Copy, Check, Landmark,
} from 'lucide-react';
import { mesDeAno, nomeDoMes } from '@/lib/formatoDatas';
import { atividadesDaFamilia, type AtividadeFamilia } from '@/lib/atividades';
import ConviteAtividade from './ConviteAtividade';

type LinhaExplicacaoResumo = {
  data: string;
  hora_inicio: string;
  disciplina: string;
  valor: number | null;
  grupo: boolean;
  cancelada_tarde: boolean;
};

type LinhaExtraResumo = { nome: string; quantidade: number; total: number };

/** Atividade cobrada no mês (resumo_mes_encarregado.atividades / extras_mes_encarregado.atividades). */
type LinhaAtividadeResumo = { atividade_id: string; nome: string; dia: string; valor: number; cancelada_tarde: boolean };

type ResumoMes = {
  ano: number;
  mes: number;
  presencas: { dias: number; datas: string[] };
  mensalidade: { valor: number; pago: boolean } | null;
  explicacoes: { linhas: LinhaExplicacaoResumo[]; total: number; sem_preco: number; pago: boolean };
  extras: { linhas: LinhaExtraResumo[]; total: number };
  /** Atividades cobradas no mês. Já incluídas em total_mes (e também no total de extras_mes_encarregado). */
  atividades?: { linhas: LinhaAtividadeResumo[]; total: number };
  joias?: { linhas: { valor: number; pago: boolean }[]; total: number };
  /** Férias cobradas pelas presenças (null se não houve). Já incluídas em total_mes. */
  ferias?: { dias: number; valor: number; pago: boolean } | null;
  total_mes: number;
};

type DiaForaHorarioResumo = { data: string; valor: number };

type ExtrasMesEncarregado = {
  consumos: number;
  dias_fora: DiaForaHorarioResumo[];
  dias_fora_total: number;
  atividades?: LinhaAtividadeResumo[];
  atividades_total?: number;
  total: number;
  pago: boolean;
  valor_pago: number | null;
  data_pagamento: string | null;
  dia_limite: number;
};

/** "PT50 0002 0123 1234 5678 9015 4" — de 4 em 4 caracteres, só para apresentação; a cópia usa sempre o IBAN sem espaços. */
function agruparIban(iban: string): string {
  return iban.replace(/(.{4})/g, '$1 ').trim();
}

/** "novembro" — sem ano, para a referência sugerida "{aluno} · {mês} {ano}". */
function nomeMes(mes: number): string {
  return nomeDoMes(mes);
}

/** "dd/MM" por extração direta da string yyyy-MM-dd — nunca um Date, para nunca escorregar de dia por fuso. */
function dataCurta(dataISO: string): string {
  return `${dataISO.slice(8, 10)}/${dataISO.slice(5, 7)}`;
}

/** "novembro de 2026" — só para apresentação; ano/mes vêm sempre do servidor, nunca de new Date() local. */
function nomeMesPorExtenso(ano: number, mes: number): string {
  return mesDeAno(ano, mes);
}

/** "Segunda-feira, 3 de novembro" — a data já é um dia civil fixo (coluna date), por isso um Date à meia-noite local nunca desloca o dia. */
function diaDaSemanaPorExtenso(dataISO: string): string {
  const data = new Date(`${dataISO}T00:00:00`);
  return new Intl.DateTimeFormat('pt-PT', { weekday: 'long', day: 'numeric', month: 'long' }).format(data);
}

function SeloPago({ pago }: { pago: boolean }) {
  return pago ? (
    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-xs font-medium bg-success-bg text-success shrink-0">
      <CheckCircle2 size={12} /> Pago
    </span>
  ) : (
    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-xs font-medium bg-warning-bg text-warning shrink-0">
      <Clock size={12} /> Por pagar
    </span>
  );
}

export default function EncarregadosPage() {
  const router = useRouter();
  const { toast, showError, showSuccess } = useStatusToast();

  const [loading, setLoading] = useState(true);
  const [userId, setUserId] = useState<string | null>(null);
  const [desbloqueado, setDesbloqueado] = useState(false);

  // Porta do código
  const [codigo, setCodigo] = useState('');
  const [verificando, setVerificando] = useState(false);
  const [erroCodigo, setErroCodigo] = useState<string | null>(null);
  const [bloqueadoAte, setBloqueadoAte] = useState<string | null>(null);
  const [tentativasRestantes, setTentativasRestantes] = useState<number | null>(null);
  const [semCodigo, setSemCodigo] = useState(false);

  // Visão geral
  const [nome, setNome] = useState('');
  const [nomeCompleto, setNomeCompleto] = useState('');
  const [mesesDisponiveis, setMesesDisponiveis] = useState<Array<{ ano: number; mes: number }>>([]);
  const [indiceMes, setIndiceMes] = useState(0);
  const [resumoMes, setResumoMes] = useState<ResumoMes | null>(null);
  const [extrasMes, setExtrasMes] = useState<ExtrasMesEncarregado | null>(null);
  const [carregandoResumoMes, setCarregandoResumoMes] = useState(false);
  const [diasAbertos, setDiasAbertos] = useState(false);
  const [extrasAbertos, setExtrasAbertos] = useState(false);
  const [notasResumo, setNotasResumo] = useState<{ confirmadas: number; porConfirmar: number } | null>(null);
  const [naoLidas, setNaoLidas] = useState<number | null>(0);
  const [carregandoVisaoGeral, setCarregandoVisaoGeral] = useState(false);
  const [dadosPagamento, setDadosPagamento] = useState<DadosPagamentoCentro | null>(null);
  const [atividades, setAtividades] = useState<AtividadeFamilia[]>([]);
  const [ibanCopiado, setIbanCopiado] = useState(false);
  const [referenciaCopiada, setReferenciaCopiada] = useState(false);

  // Pede resumo_mes_encarregado para um mês concreto — chamado tanto no
  // arranque (mês atual) como pelas setas de navegação.
  const guardaResumo = useGuardaPedidos();
  const carregarResumoMes = useCallback(async (ano: number, mes: number) => {
    const idPedido = guardaResumo.novo();
    setCarregandoResumoMes(true);
    setDiasAbertos(false);
    setExtrasAbertos(false);
    try {
      const [{ data, error }, { data: extrasData, error: extrasError }] = await Promise.all([
        supabase.rpc('resumo_mes_encarregado', { p_ano: ano, p_mes: mes }),
        supabase.rpc('extras_mes_encarregado', { p_ano: ano, p_mes: mes }),
      ]);
      // Outro mês foi escolhido entretanto: esta resposta já não interessa.
      if (!guardaResumo.eAtual(idPedido)) return;
      if (error) {
        showError('Não foi possível carregar o resumo do mês: ' + error.message);
        setResumoMes(null);
      } else {
        setResumoMes(data as ResumoMes);
      }
      if (extrasError) {
        showError('Não foi possível carregar os extras do mês: ' + extrasError.message);
        setExtrasMes(null);
      } else {
        setExtrasMes(extrasData as ExtrasMesEncarregado);
      }
    } finally {
      if (guardaResumo.eAtual(idPedido)) setCarregandoResumoMes(false);
    }
  }, [showError, guardaResumo]);

  const carregarVisaoGeral = useCallback(async (uid: string) => {
    touch();
    setCarregandoVisaoGeral(true);
    try {
      // getHojeLisboa() — nunca new Date() local, o fuso do browser da família
      // pode não ser Europe/Lisbon.
      const [anoStr, mesStr] = getHojeLisboa().split('-');
      const anoAtual = Number(anoStr);
      const mesAtual = Number(mesStr);

      const [
        { data: aluno },
        { data: mesesData, error: mesesError },
        { data: examsData, error: examsError },
        { data: notasPeriodoData, error: notasPeriodoError },
        { count: naoLidasCount, error: naoLidasError },
        dadosPagamentoRes,
      ] = await Promise.all([
        supabase.from('alunos').select('nome').eq('id', uid).maybeSingle(),
        supabase.rpc('meses_resumo_encarregado'),
        supabase.from('exams').select('nota_valor, nota_confirmada').eq('aluno_id', uid),
        supabase.from('notas_periodo').select('nota_confirmada').eq('aluno_id', uid).eq('ano_letivo', getAnoLetivoAtual()),
        supabase.from('mensagens').select('id', { count: 'exact', head: true }).eq('aluno_id', uid).eq('autor', 'centro').is('lida_pela_familia_em', null),
        obterDadosPagamentoCentro().catch(() => null),
      ]);

      atividadesDaFamilia().then(setAtividades).catch((e: any) => showError('Não foi possível carregar as atividades: ' + (e?.message ?? '')));

      setNome(aluno?.nome?.split(' ')[0] || '');
      setNomeCompleto(aluno?.nome || '');
      setDadosPagamento(dadosPagamentoRes);

      // Nunca zeros em silêncio: se alguma consulta falhar, avisa e mostra
      // "—" nesse número em vez de um valor inventado.
      if (mesesError) {
        showError('Não foi possível carregar os meses disponíveis: ' + mesesError.message);
        setMesesDisponiveis([]);
        setResumoMes(null);
      } else {
        const lista = (mesesData || []) as Array<{ ano: number; mes: number }>;
        setMesesDisponiveis(lista);
        const indiceAtual = lista.findIndex((m) => m.ano === anoAtual && m.mes === mesAtual);
        const indiceInicial = indiceAtual >= 0 ? indiceAtual : 0;
        setIndiceMes(indiceInicial);
        if (lista.length > 0) {
          await carregarResumoMes(lista[indiceInicial].ano, lista[indiceInicial].mes);
        } else {
          setResumoMes(null);
        }
      }

      if (examsError || notasPeriodoError) {
        showError('Não foi possível carregar o resumo de notas: ' + (examsError || notasPeriodoError)!.message);
        setNotasResumo(null);
      } else {
        const examsComNota = (examsData || []).filter((e: any) => e.nota_valor != null);
        const confirmadas = examsComNota.filter((e: any) => e.nota_confirmada).length
          + (notasPeriodoData || []).filter((n: any) => n.nota_confirmada).length;
        const porConfirmar = examsComNota.filter((e: any) => !e.nota_confirmada).length
          + (notasPeriodoData || []).filter((n: any) => !n.nota_confirmada).length;
        setNotasResumo({ confirmadas, porConfirmar });
      }

      if (naoLidasError) {
        showError('Não foi possível carregar as mensagens não lidas: ' + naoLidasError.message);
        setNaoLidas(null);
      } else {
        setNaoLidas(naoLidasCount || 0);
      }
    } finally {
      setCarregandoVisaoGeral(false);
    }
  }, [showError, carregarResumoMes]);

  useEffect(() => {
    (async () => {
      try {
        const { data: { user } } = await supabase.auth.getUser();
        if (!user) { router.replace('/login'); return; }

        const role = user.app_metadata?.role?.toLowerCase();
        if (role === 'admin' || role === 'professor' || role === 'secretaria') {
          router.replace('/admin');
          return;
        }

        setUserId(user.id);
        // Nunca busca dados da área sem confirmar o desbloqueio primeiro.
        if (isUnlocked(user.id)) {
          setDesbloqueado(true);
          await carregarVisaoGeral(user.id);
        }
      } finally {
        setLoading(false);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleVerificarCodigo = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!userId) return;
    if (!/^\d{4}$/.test(codigo)) {
      setErroCodigo('Introduz os 4 dígitos.');
      return;
    }

    setVerificando(true);
    setErroCodigo(null);
    try {
      const { data, error } = await supabase.rpc('verificar_codigo_encarregado', { p_codigo: codigo });

      if (error) {
        showError('Erro ao verificar o código: ' + error.message);
        return;
      }

      if (data?.ok) {
        setCodigo('');
        setBloqueadoAte(null);
        setTentativasRestantes(null);
        unlock(userId);
        setDesbloqueado(true);
        await carregarVisaoGeral(userId);
        return;
      }

      if (data?.erro === 'sem_codigo') {
        setSemCodigo(true);
        return;
      }

      setCodigo('');
      setBloqueadoAte(data?.bloqueado_ate ?? null);
      setTentativasRestantes(data?.tentativas_restantes ?? null);
      setErroCodigo(data?.bloqueado_ate ? 'Demasiadas tentativas erradas.' : 'Código incorreto.');
    } finally {
      setVerificando(false);
    }
  };

  // lock() não re-renderiza nada por si só (é só uma variável de módulo) —
  // a subscrição é que avisa esta página para limpar o que tem no estado
  // React, quer o bloqueio venha deste botão, de inatividade, ou de logout.
  useEffect(() => {
    const cancelar = subscribe(() => {
      setDesbloqueado(false);
      setMesesDisponiveis([]);
      setIndiceMes(0);
      setResumoMes(null);
      setExtrasMes(null);
      setDiasAbertos(false);
      setExtrasAbertos(false);
      setNotasResumo(null);
      setNaoLidas(0);
      setDadosPagamento(null);
      setAtividades([]);
    });
    return cancelar;
  }, []);

  const handleBloquear = () => {
    lock();
  };

  // As setas só percorrem os meses devolvidos por meses_resumo_encarregado:
  // a lista vem do mais recente (índice 0, sempre o mês atual) para o mais
  // antigo — "anterior" avança o índice (mês mais antigo), "seguinte" recua.
  const handleMesAnterior = () => {
    const novoIndice = indiceMes + 1;
    if (novoIndice >= mesesDisponiveis.length) return;
    setIndiceMes(novoIndice);
    const m = mesesDisponiveis[novoIndice];
    carregarResumoMes(m.ano, m.mes);
  };

  const handleMesSeguinte = () => {
    const novoIndice = indiceMes - 1;
    if (novoIndice < 0) return;
    setIndiceMes(novoIndice);
    const m = mesesDisponiveis[novoIndice];
    carregarResumoMes(m.ano, m.mes);
  };

  // bloqueadoAte não deve deixar os campos disabled para sempre — limpa-se
  // sozinho quando o prazo passa, sem precisar de reload.
  useEffect(() => {
    if (!bloqueadoAte) return;
    const restante = new Date(bloqueadoAte).getTime() - Date.now();
    if (restante <= 0) {
      setBloqueadoAte(null);
      setErroCodigo(null);
      return;
    }
    const timer = setTimeout(() => {
      setBloqueadoAte(null);
      setErroCodigo(null);
    }, restante);
    return () => clearTimeout(timer);
  }, [bloqueadoAte]);

  if (loading) {
    return <div className="min-h-screen bg-page flex items-center justify-center"><Loader2 className="animate-spin text-accent" /></div>;
  }

  // --- PORTA DO CÓDIGO ---
  if (!desbloqueado) {
    return (
      <main className="min-h-screen bg-page text-primary px-[18px] py-5 md:px-6 md:py-10 max-w-md mx-auto space-y-8 pb-20">
        <Link href="/" className="inline-flex items-center gap-2 min-h-11 text-secondary hover:text-primary transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent rounded-lg">
          <ArrowLeft size={20} /> <span className="text-[15px] font-medium">Voltar ao início</span>
        </Link>

        <div className="flex flex-col items-center text-center gap-3 pt-8">
          <div className="bg-accent-soft text-accent p-4 rounded-full">
            <Lock size={28} />
          </div>
          <h1 className="font-serif font-semibold text-[30px] md:text-4xl tracking-[-0.015em] leading-[1.1]">Área dos encarregados</h1>
          <p className="text-secondary text-sm">Introduz o código de 4 dígitos para entrar.</p>
        </div>

        {semCodigo ? (
          <div className="bg-warning-bg border border-warning/20 p-5 rounded-[10px] text-center space-y-2">
            <AlertTriangle className="mx-auto text-warning" size={24} />
            <p className="text-sm font-semibold text-warning">Ainda não tens um código definido.</p>
            <p className="text-[15px] text-secondary">Pede ao centro para gerar o teu código.</p>
          </div>
        ) : (
          <form onSubmit={handleVerificarCodigo} className="bg-surface border border-border rounded-[10px] p-6 space-y-4">
            <input
              type="text"
              inputMode="numeric"
              maxLength={4}
              value={codigo}
              onChange={(e) => setCodigo(e.target.value.replace(/\D/g, ''))}
              disabled={verificando || !!bloqueadoAte}
              placeholder="····"
              autoFocus
              aria-label="Código de 4 dígitos"
              className="w-full bg-surface border border-field-border text-center text-3xl font-semibold tabular-nums p-4 min-h-14 rounded-lg transition-colors duration-150 disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            />

            {erroCodigo && (
              <p role="alert" className="text-danger text-[14px] font-medium text-center">{erroCodigo}</p>
            )}
            {bloqueadoAte && (
              <p className="text-danger text-[14px] font-medium text-center">
                Tenta de novo depois das {new Date(bloqueadoAte).toLocaleTimeString('pt-PT', { hour: '2-digit', minute: '2-digit' })}.
              </p>
            )}
            {!bloqueadoAte && tentativasRestantes != null && (
              <p className="text-secondary text-[15px] text-center">{tentativasRestantes} {pl(tentativasRestantes, 'tentativa restante', 'tentativas restantes')}.</p>
            )}

            <button
              type="submit"
              disabled={verificando || codigo.length !== 4 || !!bloqueadoAte}
              className="w-full min-h-12 bg-accent hover:bg-accent-hover text-on-accent rounded-lg font-medium flex items-center justify-center gap-2 transition-colors duration-150 disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              {verificando ? <Loader2 className="animate-spin" size={20} /> : <Unlock size={20} />}
              Entrar
            </button>
          </form>
        )}

        <StatusToast toast={toast} />
      </main>
    );
  }

  // --- VISÃO GERAL ---
  const mesAtualNaLista = resumoMes != null
    && resumoMes.ano === Number(getHojeLisboa().split('-')[0])
    && resumoMes.mes === Number(getHojeLisboa().split('-')[1]);
  const mensalidadeAtrasada = !!(resumoMes?.mensalidade && extrasMes && mensalidadeEmAtraso({
    pago: resumoMes.mensalidade.pago,
    valorEsperado: resumoMes.mensalidade.valor,
    ano: resumoMes.ano,
    mes: resumoMes.mes,
    diaLimite: extrasMes.dia_limite,
    hojeISO: getHojeLisboa(),
  }));
  // Prazo já passado (mês anterior, ou mês atual depois do dia limite): uma só frase factual.
  const [anoHoje, mesHoje, diaHoje] = getHojeLisboa().split('-').map(Number);
  const prazoPassado = !!(resumoMes && extrasMes && (
    resumoMes.ano < anoHoje
    || (resumoMes.ano === anoHoje && (resumoMes.mes < mesHoje || (resumoMes.mes === mesHoje && diaHoje > extrasMes.dia_limite)))
  ));
  // Tudo pago: nenhuma linha do mês tem valor por pagar. Só então se mostra «Pago» e se omite a frase de prazo.
  // total_mes já inclui as atividades e extrasMes.total também: tira-se uma vez para não as contar duas.
  const totalAtividadesResumo = resumoMes?.atividades?.total ?? 0;
  const totalMesMostrado = resumoMes ? (extrasMes ? resumoMes.total_mes - resumoMes.extras.total - totalAtividadesResumo + extrasMes.total : resumoMes.total_mes) : 0;
  const linhasAtividades = extrasMes?.atividades ?? resumoMes?.atividades?.linhas ?? [];
  const tudoPago = !!(resumoMes && extrasMes && totalMesMostrado > 0
    && (resumoMes.explicacoes.linhas.length === 0 || resumoMes.explicacoes.total <= 0 || resumoMes.explicacoes.pago)
    && (!resumoMes.mensalidade || resumoMes.mensalidade.pago || Number(resumoMes.mensalidade.valor) === 0)
    && (extrasMes.total <= 0 || extrasMes.pago)
    && (!resumoMes.joias || resumoMes.joias.linhas.every((l) => l.pago))
    && (!resumoMes.ferias || resumoMes.ferias.pago || Number(resumoMes.ferias.valor) === 0));
  const referenciaPagamento = mesesDisponiveis[indiceMes]
    ? `${nomeCompleto || 'Aluno'} · ${nomeMes(mesesDisponiveis[indiceMes].mes)} ${mesesDisponiveis[indiceMes].ano}`
    : '';
  const classeBotaoCopiar = 'shrink-0 w-11 h-11 flex items-center justify-center rounded-lg bg-surface border border-field-border text-[15px] font-medium text-primary transition-colors duration-150 hover:bg-raised focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent';
  const classeLinhaBloco = 'border-t border-divider pt-4';

  return (
    <main className="min-h-screen bg-page text-primary px-[18px] py-5 md:px-6 md:py-10 max-w-xl mx-auto space-y-6 pb-20">
      <Link href="/" className="inline-flex items-center gap-2 min-h-11 text-secondary hover:text-primary transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent rounded-lg">
        <ArrowLeft size={20} /> <span className="text-[15px] font-medium">Voltar ao início</span>
      </Link>

      <header className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="font-serif font-semibold text-[30px] md:text-4xl tracking-[-0.015em] leading-[1.1] break-words">Olá{nome ? `, ${nome}` : ''}</h1>
          <p className="text-secondary text-[15px] font-normal mt-1">Área dos encarregados</p>
        </div>
        <button
          onClick={handleBloquear}
          aria-label="Bloquear a área dos encarregados"
          title="Bloquear"
          className="shrink-0 w-11 h-11 flex items-center justify-center bg-surface rounded-lg border border-field-border text-secondary hover:text-danger transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          <Lock size={20} />
        </button>
      </header>

      <ConviteAtividade
        atividades={atividades}
        showSuccess={showSuccess}
        onAlterado={async () => {
          touch();
          const m = mesesDisponiveis[indiceMes];
          await Promise.all([
            atividadesDaFamilia().then(setAtividades).catch((e: any) => showError('Não foi possível carregar as atividades: ' + (e?.message ?? ''))),
            m ? carregarResumoMes(m.ano, m.mes) : Promise.resolve(),
          ]);
        }}
      />

      <section data-testid="resumo-mes" className="bg-surface border border-border rounded-[10px] p-5 md:p-6 space-y-5">
        <h2 className="font-serif font-semibold text-[21px] leading-tight text-primary">Resumo do mês</h2>

        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            data-testid="resumo-mes-anterior"
            onClick={handleMesAnterior}
            disabled={carregandoVisaoGeral || carregandoResumoMes || indiceMes >= mesesDisponiveis.length - 1}
            aria-label="Mês anterior"
            className="w-11 h-11 shrink-0 flex items-center justify-center rounded-lg bg-surface border border-field-border text-secondary hover:text-primary transition-colors duration-150 disabled:opacity-30 disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          >
            <ChevronLeft size={18} />
          </button>
          <p data-testid="resumo-mes-titulo" className="font-serif font-semibold text-[18px] text-primary text-center flex-1">
            {mesesDisponiveis.length > 0 ? nomeMesPorExtenso(mesesDisponiveis[indiceMes].ano, mesesDisponiveis[indiceMes].mes) : '—'}
          </p>
          <button
            type="button"
            data-testid="resumo-mes-seguinte"
            onClick={handleMesSeguinte}
            disabled={carregandoVisaoGeral || carregandoResumoMes || indiceMes <= 0}
            aria-label="Mês seguinte"
            className="w-11 h-11 shrink-0 flex items-center justify-center rounded-lg bg-surface border border-field-border text-secondary hover:text-primary transition-colors duration-150 disabled:opacity-30 disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          >
            <ChevronRight size={18} />
          </button>
        </div>

        {carregandoVisaoGeral || carregandoResumoMes ? (
          <p role="status" className="flex items-center gap-2 text-secondary text-[15px] py-4"><Loader2 className="animate-spin text-accent shrink-0" size={18} /> A carregar o resumo…</p>
        ) : !resumoMes ? (
          <p className="text-secondary text-[15px]">Não foi possível carregar o resumo deste mês.</p>
        ) : resumoMes.presencas.dias === 0 && resumoMes.explicacoes.linhas.length === 0 && resumoMes.extras.linhas.length === 0 && (resumoMes.atividades?.linhas.length ?? 0) === 0 && !resumoMes.mensalidade && !(resumoMes.joias && resumoMes.joias.linhas.length > 0) && !resumoMes.ferias ? (
          <p className="text-secondary text-[15px]">Sem movimentos neste mês.</p>
        ) : (
          <div className="space-y-5">
            {/* O que se deve, até quando: em destaque */}
            <div className="space-y-1">
              <p className="text-[15px] font-normal text-secondary">Total do mês</p>
              <p
                data-testid="total-mes"
                className={`font-serif font-semibold text-[44px] leading-none tracking-[-0.015em] tabular-nums ${mensalidadeAtrasada ? 'text-danger' : 'text-accent'}`}
              >
                {formatarMoeda(totalMesMostrado)}
              </p>
              {extrasMes && (tudoPago ? (
                <p data-testid="resumo-pago" className="text-[15px] text-success font-medium flex items-center gap-1.5 pt-1">
                  <CheckCircle2 size={15} className="shrink-0" aria-hidden="true" />
                  Pago
                </p>
              ) : (
                <p data-testid="resumo-prazo" className="text-[15px] text-primary font-medium flex items-center gap-1.5 pt-1">
                  <Clock size={15} className="text-secondary shrink-0" />
                  {prazoPassado && resumoMes
                    ? `Venceu a ${extrasMes.dia_limite} de ${nomeMes(resumoMes.mes)}`
                    : `A pagar até dia ${extrasMes.dia_limite}`}
                </p>
              ))}
              {mesAtualNaLista && (
                <p data-testid="aviso-mes-atual" className="text-[15px] text-secondary">O mês ainda não acabou: o total pode subir.</p>
              )}
            </div>


            {/* Explicações */}
            {resumoMes.explicacoes.linhas.length > 0 && (
              <div className={`${classeLinhaBloco} space-y-3`}>
                <h3 className="font-serif font-semibold text-[18px] text-primary">Explicações</h3>
                <div className="divide-y divide-divider">
                  {resumoMes.explicacoes.linhas.map((l, i) => (
                    <div key={i} data-testid="explicacoes-linha" className="flex items-start justify-between gap-3 py-2.5 text-[14px]">
                      <div className="flex items-center gap-x-2 gap-y-1 flex-wrap min-w-0">
                        <span className="font-semibold text-primary tabular-nums">{dataCurta(l.data)} · {l.hora_inicio.slice(0, 5)}</span>
                        <span className="text-secondary">{l.disciplina}</span>
                        {l.grupo && (
                          <span className="px-2 py-0.5 rounded-md text-xs font-medium bg-accent-soft text-accent">Grupo</span>
                        )}
                        {l.cancelada_tarde && (
                          <span className="px-2 py-0.5 rounded-md text-xs font-medium bg-danger-bg text-danger">Cancelada tarde (cobrada)</span>
                        )}
                      </div>
                      {l.valor != null
                        ? <span className="tabular-nums font-semibold text-primary shrink-0">{formatarMoeda(l.valor)}</span>
                        : <span className="text-secondary text-[14px] shrink-0 text-right">A definir</span>}
                    </div>
                  ))}
                </div>
                {resumoMes.explicacoes.sem_preco > 0 && resumoMes.explicacoes.total <= 0 ? (
                  // Nenhuma sessão com preço: nada de «0,00 €» nem de etiqueta de pagamento.
                  <p data-testid="explicacoes-a-definir" className="text-[15px] font-semibold text-primary">Valor a definir pelo centro</p>
                ) : (
                  <>
                    <div className="flex items-center justify-between gap-2">
                      <p data-testid="explicacoes-total" className="text-[15px] font-semibold text-primary">Total das explicações: <span className="tabular-nums">{formatarMoeda(resumoMes.explicacoes.total)}</span></p>
                      <span data-testid="explicacoes-selo"><SeloPago pago={resumoMes.explicacoes.pago} /></span>
                    </div>
                    {resumoMes.explicacoes.sem_preco > 0 && (
                      <p data-testid="explicacoes-a-definir" className="text-[15px] text-secondary">Valor a definir pelo centro nas restantes sessões.</p>
                    )}
                  </>
                )}
              </div>
            )}

            {/* Mensalidade */}
            {resumoMes.mensalidade && (
              <div data-testid="mensalidade-bloco" className={`flex items-center justify-between gap-3 ${classeLinhaBloco}`}>
                <div>
                  <p className="text-[15px] text-secondary font-normal mb-1">Mensalidade</p>
                  <p data-testid="mensalidade-valor" className="tabular-nums font-semibold text-[18px] text-primary">{formatarMoeda(resumoMes.mensalidade.valor)}</p>
                </div>
                <div className="flex flex-col items-end gap-1.5">
                  <span data-testid="mensalidade-selo">
                    {mensalidadeAtrasada ? (
                      <span data-testid="mensalidade-atraso" className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-xs font-medium bg-danger-bg text-danger shrink-0">
                        <AlertTriangle size={12} /> Em atraso
                      </span>
                    ) : !resumoMes.mensalidade.pago && Number(resumoMes.mensalidade.valor) === 0 ? (
                      // Mês oferecido (0 €): nada a pagar, nunca parece dívida.
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-xs font-medium bg-raised text-secondary shrink-0">Sem custo</span>
                    ) : (
                      <SeloPago pago={resumoMes.mensalidade.pago} />
                    )}
                  </span>
                </div>
              </div>
            )}

            {/* Extras do mês — consumos + dias fora do horário, pagam-se no fim do mês */}
            {extrasMes && (resumoMes.extras.linhas.length > 0 || extrasMes.dias_fora.length > 0 || linhasAtividades.length > 0) && (
              <div className={`${classeLinhaBloco} space-y-2`}>
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <p className="text-[15px] text-secondary font-normal mb-1">Extras do mês</p>
                    <p data-testid="extras-total" className="tabular-nums font-semibold text-[18px] text-primary">{formatarMoeda(extrasMes.total)}</p>
                    <p className="text-[15px] text-secondary mt-0.5">A pagar no fim do mês</p>
                  </div>
                  <div className="flex flex-col items-end gap-1">
                    <span data-testid="extras-selo"><SeloPago pago={extrasMes.pago} /></span>
                    <button
                      type="button"
                      onClick={() => setExtrasAbertos((a) => !a)}
                      aria-expanded={extrasAbertos}
                      className="min-h-11 px-3 text-[15px] font-medium text-accent flex items-center gap-1 shrink-0 rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                    >
                      Ver detalhe
                    </button>
                  </div>
                </div>
                {extrasAbertos && (
                  <ul data-testid="extras-lista" className="bg-page border border-border rounded-lg px-3 py-1 divide-y divide-divider">
                    {resumoMes.extras.linhas.map((e, i) => (
                      <li key={`servico-${i}`} className="flex items-center justify-between gap-2 text-[14px] text-secondary py-2">
                        <span>{e.nome} × {e.quantidade}</span>
                        <span className="tabular-nums font-semibold text-primary shrink-0">{formatarMoeda(e.total)}</span>
                      </li>
                    ))}
                    {linhasAtividades.map((at) => (
                      <li key={`atividade-${at.atividade_id}`} data-testid="extras-atividade-linha" className="flex items-center justify-between gap-2 text-[14px] text-secondary py-2">
                        <span>Atividades · {at.nome}{at.cancelada_tarde ? ' (cancelada tarde)' : ''}</span>
                        <span className="tabular-nums font-semibold text-primary shrink-0">{formatarMoeda(at.valor)}</span>
                      </li>
                    ))}
                    {extrasMes.dias_fora.map((d, i) => (
                      <li key={`fora-${i}`} data-testid="extras-dia-fora-linha" className="flex items-center justify-between gap-2 text-[14px] text-secondary py-2">
                        <span>Dia fora do horário · {dataCurta(d.data)}</span>
                        <span className="tabular-nums font-semibold text-primary shrink-0">{formatarMoeda(d.valor)}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}

            {/* Jóia de inscrição (só valor e estado; nunca o motivo de um ajuste) */}
            {resumoMes.joias && resumoMes.joias.linhas.length > 0 && (
              <div data-testid="joia-bloco" className={`flex items-center justify-between gap-3 ${classeLinhaBloco}`}>
                <div>
                  <p className="text-[15px] text-secondary font-normal mb-1">Jóia de inscrição</p>
                  <p data-testid="joia-valor" className="tabular-nums font-semibold text-[18px] text-primary">
                    {resumoMes.joias.total === 0 ? 'Isenta' : formatarMoeda(resumoMes.joias.total)}
                  </p>
                </div>
                {resumoMes.joias.total > 0 && (
                  <div className="flex flex-col items-end gap-1.5">
                    <span data-testid="joia-selo">
                      {extrasMes && mensalidadeEmAtraso({
                        pago: resumoMes.joias.linhas.every((l) => l.pago),
                        valorEsperado: resumoMes.joias.total,
                        ano: resumoMes.ano,
                        mes: resumoMes.mes,
                        diaLimite: extrasMes.dia_limite,
                        hojeISO: getHojeLisboa(),
                      }) ? (
                        <span data-testid="joia-atraso" className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-xs font-medium bg-danger-bg text-danger shrink-0">
                          <AlertTriangle size={12} /> Em atraso
                        </span>
                      ) : (
                        <SeloPago pago={resumoMes.joias.linhas.every((l) => l.pago)} />
                      )}
                    </span>
                  </div>
                )}
              </div>
            )}

            {/* Férias (cobradas pelas presenças; o valor e o estado vêm de resumo_mes_encarregado) */}
            {resumoMes.ferias && (
              <div data-testid="ferias-bloco" className={`flex items-center justify-between gap-3 ${classeLinhaBloco}`}>
                <div>
                  <p className="text-[15px] text-secondary font-normal mb-1">Férias</p>
                  <p data-testid="ferias-dias" className="text-[14px] text-secondary">
                    {resumoMes.ferias.dias} {resumoMes.ferias.dias === 1 ? 'dia extra' : 'dias extra'}
                  </p>
                  <p data-testid="ferias-valor" className="tabular-nums font-semibold text-[18px] text-primary">{formatarMoeda(resumoMes.ferias.valor)}</p>
                </div>
                {resumoMes.ferias.valor > 0 && (
                  <div className="flex flex-col items-end gap-1.5">
                    <span data-testid="ferias-selo">
                      {extrasMes && mensalidadeEmAtraso({
                        pago: resumoMes.ferias.pago,
                        valorEsperado: resumoMes.ferias.valor,
                        ano: resumoMes.ano,
                        mes: resumoMes.mes,
                        diaLimite: extrasMes.dia_limite,
                        hojeISO: getHojeLisboa(),
                      }) ? (
                        <span data-testid="ferias-atraso" className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-xs font-medium bg-danger-bg text-danger shrink-0">
                          <AlertTriangle size={12} /> Em atraso
                        </span>
                      ) : (
                        <SeloPago pago={resumoMes.ferias.pago} />
                      )}
                    </span>
                  </div>
                )}
              </div>
            )}

            {/* Como pagar — independente do mês mostrado; só aparece com IBAN preenchido no centro */}
            {dadosPagamento && mesesDisponiveis.length > 0 && (
              <div data-testid="como-pagar" className={`${classeLinhaBloco} space-y-4`}>
                <h3 className="font-serif font-semibold text-[18px] text-primary flex items-center gap-2">
                  <Landmark size={18} className="text-accent" /> Como pagar
                </h3>
                <div>
                  <p className="text-[15px] text-secondary font-normal">Beneficiário</p>
                  <p className="text-[15px] font-semibold text-primary break-words">{dadosPagamento.beneficiario}</p>
                </div>
                <div>
                  <p className="text-[15px] text-secondary font-normal">IBAN</p>
                  <div className="flex items-center justify-between gap-2">
                    <p data-testid="iban-valor" className="tabular-nums font-semibold text-[17px] text-primary break-words min-w-0">{agruparIban(dadosPagamento.iban)}</p>
                    <button
                      type="button"
                      aria-label={ibanCopiado ? 'IBAN copiado' : 'Copiar IBAN'}
                      title="Copiar IBAN"
                      onClick={async () => {
                        try {
                          await navigator.clipboard.writeText(dadosPagamento.iban);
                          setIbanCopiado(true);
                          setTimeout(() => setIbanCopiado(false), 2000);
                        } catch { showError('Não foi possível copiar. Copia o IBAN à mão.'); }
                      }}
                      className={classeBotaoCopiar}
                    >
                      {ibanCopiado ? <Check size={18} /> : <Copy size={18} />}
                      {ibanCopiado && <span className="sr-only">Copiado</span>}
                    </button>
                  </div>
                </div>
                {referenciaPagamento && (
                  <div>
                    <p className="text-[15px] text-secondary font-normal">Referência sugerida</p>
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-[15px] font-semibold text-primary break-words min-w-0">{referenciaPagamento}</p>
                      <button
                        type="button"
                        aria-label={referenciaCopiada ? 'Referência copiada' : 'Copiar referência'}
                        title="Copiar referência"
                        onClick={async () => {
                          try {
                            await navigator.clipboard.writeText(referenciaPagamento);
                            setReferenciaCopiada(true);
                            setTimeout(() => setReferenciaCopiada(false), 2000);
                          } catch { showError('Não foi possível copiar. Copia a referência à mão.'); }
                        }}
                        className={classeBotaoCopiar}
                      >
                        {referenciaCopiada ? <Check size={18} /> : <Copy size={18} />}
                        {referenciaCopiada && <span className="sr-only">Copiado</span>}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Presenças */}
            <div className={`${classeLinhaBloco} space-y-2`}>
              <div className="flex items-center justify-between gap-2">
                <p data-testid="presencas-dias" className="text-[15px]">
                  <span className="font-semibold text-primary">{resumoMes.presencas.dias}</span>{' '}
                  <span className="text-secondary">{resumoMes.presencas.dias === 1 ? 'dia de presença' : 'dias de presença'}</span>
                </p>
                {resumoMes.presencas.dias > 0 && (
                  <button
                    type="button"
                    onClick={() => setDiasAbertos((a) => !a)}
                    aria-expanded={diasAbertos}
                    className="min-h-11 px-3 text-[15px] font-medium text-accent flex items-center gap-1 shrink-0 rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                  >
                    Ver dias
                  </button>
                )}
              </div>
              {diasAbertos && resumoMes.presencas.datas.length > 0 && (
                <ul data-testid="presencas-lista" className="bg-page border border-border rounded-lg px-3 py-2 divide-y divide-divider">
                  {resumoMes.presencas.datas.map((d) => (
                    <li key={d} className="text-[14px] text-secondary first-letter:uppercase py-2">{diaDaSemanaPorExtenso(d)}</li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        )}
      </section>

      <div className="bg-surface border border-border rounded-[10px] divide-y divide-divider">
        <Link href="/notas" className="min-h-14 px-5 py-3.5 flex items-center justify-between gap-3 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent rounded-t-[10px]">
          <div className="flex items-center gap-3 min-w-0">
            <div className="bg-accent-soft text-accent w-9 h-9 rounded-full flex items-center justify-center shrink-0"><ClipboardList size={18} /></div>
            <div className="min-w-0">
              <p className="font-semibold text-[15px]">Notas</p>
              <p className="text-[15px] text-secondary font-normal">
                {notasResumo ? `${notasResumo.confirmadas} ${pl(notasResumo.confirmadas, 'confirmada', 'confirmadas')} · ${notasResumo.porConfirmar} por confirmar` : '—'}
              </p>
            </div>
          </div>
          <ChevronRight size={18} className="text-secondary shrink-0" />
        </Link>

        <Link href="/encarregados/mensagens" className="min-h-14 px-5 py-3.5 flex items-center justify-between gap-3 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent rounded-b-[10px]">
          <div className="flex items-center gap-3 min-w-0">
            <div className="bg-accent-soft text-accent w-9 h-9 rounded-full flex items-center justify-center shrink-0"><MessageCircle size={18} /></div>
            <div className="min-w-0">
              <p className="font-semibold text-[15px]">Mensagens</p>
              <p className="text-[15px] text-secondary font-normal">
                {naoLidas == null ? '—' : naoLidas > 0 ? `${naoLidas} ${pl(naoLidas, 'não lida', 'não lidas')}` : 'Sem novas mensagens'}
              </p>
            </div>
          </div>
          <span className="flex items-center gap-2 shrink-0">
            {naoLidas != null && naoLidas > 0 && (
              <span className="bg-danger text-on-danger text-xs font-medium min-w-5 h-5 px-1.5 rounded-full flex items-center justify-center">{naoLidas}</span>
            )}
            <ChevronRight size={18} className="text-secondary" />
          </span>
        </Link>
      </div>

      <div className="flex flex-wrap items-center justify-center gap-x-6">
        <Link href="/encarregados/codigo" className="flex items-center justify-center gap-2 min-h-11 text-secondary hover:text-primary text-[14px] font-normal transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent rounded-lg">
          <KeyRound size={16} /> Alterar código
        </Link>
        <Link href="/encarregados/password" className="flex items-center justify-center gap-2 min-h-11 text-secondary hover:text-primary text-[14px] font-normal transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent rounded-lg">
          <Lock size={16} /> Alterar palavra-passe
        </Link>
      </div>

      <StatusToast toast={toast} />
    </main>
  );
}
