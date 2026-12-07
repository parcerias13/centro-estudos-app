'use client';

import { useState, useEffect, useCallback, useRef, Fragment } from 'react';
import Link from 'next/link';
import { supabase } from '@/lib/supabase';
import { estadoDoAluno } from '@/lib/estadoAluno';
import { formatarEuro, type AjusteMensalidade } from '@/lib/ajusteMensalidade';
import AjustarMensalidadeModal from './AjustarMensalidadeModal';
import JoiasDoMes from './JoiasDoMes';
import FeriasDoMes from './FeriasDoMes';
import EtiquetaEstado from '../alunos/EtiquetaEstado';
import { garantirMesGeradoComContagem } from '@/lib/mensalidades';
import { useStatusToast, StatusToast } from '@/lib/statusToast';
import { getHojeLisboa, dataLisboaDe, horaLisboaDe } from '@/lib/dataLisboa';
import { obterRemuneracaoDoMes, type RemuneracaoProfessorNoMes } from '@/lib/remuneracaoProfessores';
import { formatarDuracao } from '@/lib/registosHoras';
import { obterReceitaExplicacoesDoMes, aplicarPagamentoNaReceita, type ReceitaExplicacoesDoMes } from '@/lib/receitaExplicacoes';
import { mensalidadeEmAtraso } from '@/lib/mensalidadeEmAtraso';
import {
  obterConfigExtrasCentro, obterExtrasDoMes, obterDiasForaHorarioDoMes, decidirDiaForaHorario,
  type ConfigExtrasCentro, type ExtraAlunoDoMes, type DiaForaHorarioLinha,
} from '@/lib/extrasCentro';
import {
  ArrowLeft, ChevronLeft, ChevronRight, Search, Wallet, Loader2, CalendarClock,
  GraduationCap, AlertTriangle, Plus, Save,
} from 'lucide-react';
import { startOfMonth, addMonths, format } from 'date-fns';
import { pt } from 'date-fns/locale';

type Aba = 'mensalidades' | 'a_pagar';

const MESES_ABREV = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];

export default function PagamentosPage() {
  const { toast, showError, showSuccess } = useStatusToast();
  const [aba, setAba] = useState<Aba>('mensalidades');
  const [currentMonth, setCurrentMonth] = useState(() => startOfMonth(new Date()));
  const [centroId, setCentroId] = useState<string | null>(null);

  const ano = currentMonth.getFullYear();
  const mes = currentMonth.getMonth() + 1;

  useEffect(() => {
    supabase.auth.getUser().then(({ data: { user } }) => {
      setCentroId(user?.app_metadata?.centro_id ?? null);
    });
  }, []);

  return (
    <main className="min-h-screen bg-page text-primary p-6 md:p-8 max-w-7xl mx-auto font-sans">
      <div className="flex flex-col lg:flex-row justify-between items-start lg:items-center mb-8 gap-6">
        <div className="flex items-center gap-4">
          <Link href="/admin" className="p-3 bg-surface border border-border rounded-2xl hover:bg-raised transition-colors">
            <ArrowLeft size={20} className="text-secondary" />
          </Link>
          <div>
            <h1 className="text-3xl md:text-4xl font-black italic tracking-tighter uppercase flex items-center gap-3">
              <Wallet className="text-accent" /> Pagamentos
            </h1>
            <p className="text-muted text-[10px] font-black uppercase tracking-widest mt-1">
              {aba === 'mensalidades' ? 'Mensalidades por Mês' : 'A Pagar a Professores'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {/* SEPARADORES */}
          <div className="flex items-center bg-surface border border-border rounded-2xl overflow-hidden p-1">
            <button
              onClick={() => setAba('mensalidades')}
              className={`px-4 py-2 text-xs font-black uppercase tracking-widest rounded-xl transition-all ${
                aba === 'mensalidades' ? 'bg-accent text-on-accent' : 'text-secondary hover:text-primary'
              }`}
            >
              Mensalidades
            </button>
            <button
              onClick={() => setAba('a_pagar')}
              className={`px-4 py-2 text-xs font-black uppercase tracking-widest rounded-xl transition-all ${
                aba === 'a_pagar' ? 'bg-accent text-on-accent' : 'text-secondary hover:text-primary'
              }`}
            >
              A Pagar
            </button>
          </div>

          {/* SELETOR DE MÊS */}
          <div className="flex items-center bg-surface border border-border rounded-2xl overflow-hidden p-1 shadow-xl">
            <button onClick={() => setCurrentMonth((prev) => addMonths(prev, -1))} className="p-2 hover:bg-raised text-secondary hover:text-primary transition-all">
              <ChevronLeft size={20} />
            </button>
            <div className="px-4 py-1 text-center min-w-40">
              <p className="text-sm font-black text-primary capitalize">
                {format(currentMonth, 'MMMM yyyy', { locale: pt })}
              </p>
            </div>
            <button onClick={() => setCurrentMonth((prev) => addMonths(prev, 1))} className="p-2 hover:bg-raised text-secondary hover:text-primary transition-all">
              <ChevronRight size={20} />
            </button>
          </div>
        </div>
      </div>

      {aba === 'mensalidades' ? (
        <MensalidadesTab ano={ano} mes={mes} showError={showError} showSuccess={showSuccess} />
      ) : (
        <APagarTab ano={ano} mes={mes} centroId={centroId} showError={showError} showSuccess={showSuccess} />
      )}

      <StatusToast toast={toast} />
    </main>
  );
}

// --- ABA MENSALIDADES (comportamento inalterado, só extraído para sub-componente) ---
function MensalidadesTab({ ano, mes, showError, showSuccess }: any) {
  const [rows, setRows] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  // Ajuste da mensalidade do mês: só a direção (as tabelas só a ela respondem).
  const [eAdmin, setEAdmin] = useState(false);
  // Jóias e férias do mês (calculadas nas suas secções) — entram nas caixas gerais.
  const [totaisJoias, setTotaisJoias] = useState({ esperado: 0, pago: 0 });
  const [totaisFerias, setTotaisFerias] = useState({ esperado: 0, pago: 0 });
  const [fichas, setFichas] = useState<Record<string, number>>({});
  const [ajustes, setAjustes] = useState<Record<string, AjusteMensalidade[]>>({});
  const [ajusteAberto, setAjusteAberto] = useState<string | null>(null);
  const [modalAjuste, setModalAjuste] = useState<{ id: string; aluno_id: string; valor_esperado: number | string | null; alunos?: unknown } | null>(null);
  // Quantas linhas esta abertura em concreto criou — só para o aviso
  // discreto; nunca persiste entre meses/aberturas (reposto a 0 em cada fetchMes).
  const [linhasCriadasNestaAbertura, setLinhasCriadasNestaAbertura] = useState(0);

  // Explicações (família) — esperado/pago/em falta por aluno e no total,
  // sempre via lib/receitaExplicacoes.ts (mesma fonte que Performance, para
  // os dois nunca divergirem).
  const [receitaExplicacoes, setReceitaExplicacoes] = useState<ReceitaExplicacoesDoMes | null>(null);
  const [expandedAlunoIds, setExpandedAlunoIds] = useState<Set<string>>(new Set());

  // Extras do mês (consumos + dias fora do horário) e configuração do
  // centro (dia limite da mensalidade, valor por dia fora do horário) —
  // sempre via lib/extrasCentro.ts, para nunca divergir da Área dos
  // Encarregados nem da Lista do Dia.
  const [centroId, setCentroId] = useState<string | null>(null);
  const [configExtras, setConfigExtras] = useState<ConfigExtrasCentro | null>(null);
  const [extrasPorAluno, setExtrasPorAluno] = useState<Record<string, ExtraAlunoDoMes>>({});
  const [diasForaHorario, setDiasForaHorario] = useState<DiaForaHorarioLinha[]>([]);
  const [expandedExtrasIds, setExpandedExtrasIds] = useState<Set<string>>(new Set());
  const [decidindoChaveDia, setDecidindoChaveDia] = useState<string | null>(null);

  useEffect(() => {
    obterConfigExtrasCentro()
      .then(setConfigExtras)
      .catch((e: any) => showError('Erro ao carregar configuração de extras: ' + e.message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Definido antes de fetchMes (precisa dele para ordenar as linhas sintéticas
  // de alunos "só explicações" a par das linhas reais de mensalidade).
  const getNome = (row: any) => {
    const aluno = Array.isArray(row.alunos) ? row.alunos[0] : row.alunos;
    return aluno?.nome || 'Desconhecido';
  };

  const hoje = new Date();
  // Meses futuros não geram linhas — o valor_esperado é um snapshot e não deve
  // ser fixado antes de o mês chegar de verdade (a mensalidade pode mudar entretanto).
  const isFuturo = ano > hoje.getFullYear() || (ano === hoje.getFullYear() && mes > hoje.getMonth() + 1);

  // Guarda contra chamadas sobrepostas (mesmo padrão de isFetchingRef/fetchPendingRef
  // do Dashboard admin): navegação rápida entre meses ou StrictMode em dev podem
  // disparar fetchMes várias vezes antes da anterior terminar.
  const isFetchingRef = useRef(false);
  const fetchPendingRef = useRef(false);

  const fetchMes = useCallback(async () => {
    if (isFuturo) {
      setRows([]);
      setLinhasCriadasNestaAbertura(0);
      setLoading(false);
      return;
    }
    if (isFetchingRef.current) {
      fetchPendingRef.current = true;
      return;
    }
    isFetchingRef.current = true;
    setLoading(true);

    try {
      const { data: { user } } = await supabase.auth.getUser();
      const centro_id = user?.app_metadata?.centro_id;
      if (!centro_id) {
        showError('Não foi possível identificar o centro. Recarrega a página e tenta novamente.');
        return;
      }
      setCentroId(centro_id);

      // Uma query batched para a mensalidade do mês + a receita de
      // explicações do mês (lib/receitaExplicacoes.ts — mesma fonte que
      // Performance, para os dois nunca divergirem) + os dias fora do
      // horário do mês. obterExtrasDoMes precisa desses dias já carregados
      // (nunca pede a RPC outra vez), por isso corre a seguir, não dentro
      // do mesmo Promise.all.
      const [{ linhas: linhasMensalidade, criadas }, receita, diasFora] = await Promise.all([
        garantirMesGeradoComContagem(centro_id, ano, mes),
        obterReceitaExplicacoesDoMes(centro_id, ano, mes),
        obterDiasForaHorarioDoMes(ano, mes),
      ]);
      const extras = await obterExtrasDoMes(centro_id, ano, mes, diasFora);

      setLinhasCriadasNestaAbertura(criadas);
      setReceitaExplicacoes(receita);
      setExtrasPorAluno(extras);
      setDiasForaHorario(diasFora);

      // Nome de quem só aparece via explicações — um aluno "só explicações"
      // nunca tem linha de mensalidade para dar o nome, por isso vem daqui.
      // Alunos inativos entram também: a dívida de uma sessão já dada existe,
      // inativo ou não. Só conta quem tem SESSÕES este mês — um aluno com
      // apenas uma linha de pagamento antiga (sem sessões este mês) não gera
      // linha sintética, igual ao comportamento de sempre.
      const alunosComSessoesEsteMs = Object.values(receita.porAluno).filter((e) => e.sessoes.length > 0);
      const nomeAlunoExplicacoes: Record<string, string> = {};
      const estadoAlunoExplicacoes: Record<string, { ativo: boolean; apagado_em: string | null }> = {};
      for (const e of alunosComSessoesEsteMs) {
        nomeAlunoExplicacoes[e.alunoId] = e.nome;
        estadoAlunoExplicacoes[e.alunoId] = { ativo: e.ativo, apagado_em: e.apagado ? 'apagado' : null };
      }

      // Linhas da tabela = união dos alunos com mensalidade este mês e dos
      // alunos com sessões de explicações este mês (qualquer mês, incluindo
      // passados — explicações são histórico real, nunca se geram). Um
      // aluno só com explicações ganha uma linha sintética (id nulo): as
      // colunas da mensalidade mostram "—" e ficam desativadas; a coluna das
      // Explicações funciona exatamente como para qualquer outra linha.
      const mensalidadePorAluno = new Map((linhasMensalidade || []).map((r: any) => [r.aluno_id, r]));
      const idsUnificados = new Set([...mensalidadePorAluno.keys(), ...alunosComSessoesEsteMs.map((e) => e.alunoId)]);
      const linhasUnificadas = Array.from(idsUnificados)
        .map((alunoId) => {
          const existente = mensalidadePorAluno.get(alunoId);
          if (existente) return existente;
          return {
            id: null,
            aluno_id: alunoId,
            valor_esperado: null,
            pago: false,
            valor_pago: null,
            data_pagamento: null,
            alunos: { nome: nomeAlunoExplicacoes[alunoId] || 'Desconhecido', ...estadoAlunoExplicacoes[alunoId] },
          };
        })
        .sort((a, b) => getNome(a).localeCompare(getNome(b)));

      // Só a direção vê o ajuste: valor da ficha e histórico (motivo, quem, quando).
      const admin = user?.app_metadata?.role?.toLowerCase() === 'admin';
      setEAdmin(admin);
      if (admin) {
        const idsLinhas = new Set(linhasUnificadas.filter((l) => l.id).map((l) => l.id as string));
        const [{ data: fichasData }, { data: ajustesData }, { data: staffData }] = await Promise.all([
          supabase.from('alunos_faturacao').select('aluno_id, mensalidade_base'),
          supabase.from('mensalidades_ajustes').select('id, mensalidade_id, valor_antes, valor_depois, motivo, ajustado_por, ajustado_em').eq('centro_id', centro_id).order('ajustado_em', { ascending: false }),
          supabase.from('staff').select('id, name').eq('centro_id', centro_id),
        ]);
        setFichas(Object.fromEntries((fichasData || []).map((f) => [f.aluno_id, Number(f.mensalidade_base) || 0])));
        const nomes = new Map((staffData || []).map((st) => [st.id as string, st.name as string]));
        const porLinha: Record<string, AjusteMensalidade[]> = {};
        for (const a of (ajustesData || [])) {
          if (!idsLinhas.has(a.mensalidade_id)) continue;
          (porLinha[a.mensalidade_id] ??= []).push({ ...a, valor_antes: Number(a.valor_antes), valor_depois: Number(a.valor_depois), nome_autor: a.ajustado_por ? nomes.get(a.ajustado_por) ?? null : null });
        }
        setAjustes(porLinha);
      } else {
        setFichas({});
        setAjustes({});
      }

      setRows(linhasUnificadas);
    } catch (err: any) {
      showError('Erro ao carregar mensalidades: ' + err.message);
    } finally {
      setLoading(false);
      isFetchingRef.current = false;
      if (fetchPendingRef.current) {
        fetchPendingRef.current = false;
        fetchMes();
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ano, mes, isFuturo]);

  useEffect(() => { fetchMes(); }, [fetchMes]);

  const handleTogglePago = async (row: any) => {
    // Linha sintética (aluno só com explicações, sem mensalidade este mês)
    // — nada na BD para alternar. O botão já nem renderiza para dar nisto,
    // mas a guarda fica aqui também, nunca só no disabled do botão.
    if (!row.id) return;
    const novoPago = !row.pago;
    // Marcar: valor pago = valor esperado deste momento (já com o ajuste, se
    // houver) e data = hoje em Lisboa; os campos de valor/data só se podem
    // escrever depois de marcado. Desmarcar: limpa tudo — nunca fica um valor
    // ou uma data de pagamento numa linha não paga.
    const updates: Record<string, any> = novoPago
      ? { pago: true, valor_pago: row.valor_esperado, data_pagamento: getHojeLisboa() }
      : { pago: false, valor_pago: null, data_pagamento: null };

    const { error } = await supabase.from('mensalidades').update(updates).eq('id', row.id);
    if (error) {
      showError('Erro ao atualizar estado de pagamento: ' + error.message);
      return;
    }
    setRows((prev) => prev.map((r) => (r.id === row.id ? { ...r, ...updates } : r)));
    showSuccess(novoPago ? 'Mensalidade marcada como paga.' : 'Mensalidade marcada como não paga.');
  };

  const handleUpdateValorPago = async (row: any, valorStr: string) => {
    if (!row.id) return; // linha sintética — ver handleTogglePago
    const bruto = valorStr.trim();
    const valor = bruto === '' ? null : parseFloat(bruto);
    if (bruto !== '' && (valor === null || isNaN(valor))) return;

    const { error } = await supabase.from('mensalidades').update({ valor_pago: valor }).eq('id', row.id);
    if (error) {
      showError('Erro ao atualizar valor pago: ' + error.message);
      return;
    }
    setRows((prev) => prev.map((r) => (r.id === row.id ? { ...r, valor_pago: valor } : r)));
    showSuccess('Valor pago atualizado.');
  };

  const handleUpdateData = async (row: any, dataStr: string) => {
    if (!row.id) return; // linha sintética — ver handleTogglePago
    const valor = dataStr === '' ? null : dataStr;
    const { error } = await supabase.from('mensalidades').update({ data_pagamento: valor }).eq('id', row.id);
    if (error) {
      showError('Erro ao atualizar data de pagamento: ' + error.message);
      return;
    }
    setRows((prev) => prev.map((r) => (r.id === row.id ? { ...r, data_pagamento: valor } : r)));
    showSuccess('Data de pagamento atualizada.');
  };

  // --- Extras do mês (consumos + dias fora do horário) — próprio, não toca em mensalidades ---
  const toggleExpandidoExtras = (alunoId: string) => {
    setExpandedExtrasIds((prev) => {
      const next = new Set(prev);
      if (next.has(alunoId)) next.delete(alunoId);
      else next.add(alunoId);
      return next;
    });
  };

  const handleToggleExtrasPago = async (alunoId: string) => {
    if (!centroId) {
      showError('Não foi possível identificar o centro. Recarrega a página e tenta novamente.');
      return;
    }
    const atual = extrasPorAluno[alunoId];
    const novoPago = !atual?.pago;
    const payload: Record<string, any> = { centro_id: centroId, aluno_id: alunoId, ano, mes, pago: novoPago };
    payload.valor_pago = novoPago ? (atual?.total ?? 0) : null;
    payload.data_pagamento = novoPago ? getHojeLisboa() : null;

    const { data, error } = await supabase
      .from('pagamentos_extras')
      .upsert(payload, { onConflict: 'aluno_id,ano,mes' })
      .select()
      .single();

    if (error) {
      showError('Erro ao atualizar pagamento de extras: ' + error.message);
      return;
    }
    setExtrasPorAluno((prev) => ({
      ...prev,
      [alunoId]: {
        ...(prev[alunoId] ?? { alunoId, consumos: 0, diasFora: 0, total: 0, pago: false, valorPago: null, dataPagamento: null, pagamentoId: null }),
        pago: data.pago,
        valorPago: data.valor_pago != null ? Number(data.valor_pago) : null,
        dataPagamento: data.data_pagamento,
        pagamentoId: data.id,
      },
    }));
    showSuccess(novoPago ? 'Extras marcados como pagos.' : 'Extras marcados como não pagos.');
  };

  const handleUpdateExtraValorPago = async (alunoId: string, valorStr: string) => {
    const atual = extrasPorAluno[alunoId];
    if (!atual?.pagamentoId) return;
    const bruto = valorStr.trim();
    const valor = bruto === '' ? null : parseFloat(bruto);
    if (bruto !== '' && (valor === null || isNaN(valor))) return;

    const { error } = await supabase.from('pagamentos_extras').update({ valor_pago: valor }).eq('id', atual.pagamentoId);
    if (error) {
      showError('Erro ao atualizar valor pago dos extras: ' + error.message);
      return;
    }
    setExtrasPorAluno((prev) => ({ ...prev, [alunoId]: { ...prev[alunoId], valorPago: valor } }));
    showSuccess('Valor pago atualizado.');
  };

  const handleUpdateExtraDataPagamento = async (alunoId: string, dataStr: string) => {
    const atual = extrasPorAluno[alunoId];
    if (!atual?.pagamentoId) return;
    const valor = dataStr === '' ? null : dataStr;
    const { error } = await supabase.from('pagamentos_extras').update({ data_pagamento: valor }).eq('id', atual.pagamentoId);
    if (error) {
      showError('Erro ao atualizar data de pagamento dos extras: ' + error.message);
      return;
    }
    setExtrasPorAluno((prev) => ({ ...prev, [alunoId]: { ...prev[alunoId], dataPagamento: valor } }));
    showSuccess('Data de pagamento atualizada.');
  };

  const handleDecidirDia = async (alunoId: string, dia: string, estado: 'aceite' | 'dispensado' | 'pendente') => {
    if (!centroId) return;
    const chave = `${alunoId}-${dia}`;
    setDecidindoChaveDia(chave);
    try {
      await decidirDiaForaHorario(alunoId, dia, estado);
      const diasFora = await obterDiasForaHorarioDoMes(ano, mes);
      const extras = await obterExtrasDoMes(centroId, ano, mes, diasFora);
      setExtrasPorAluno(extras);
      setDiasForaHorario(diasFora);
      showSuccess('Dia atualizado.');
    } catch (e: any) {
      showError('Erro ao atualizar dia fora do horário: ' + e.message);
    } finally {
      setDecidindoChaveDia(null);
    }
  };

  // --- Estado de pago das Explicações (família) — próprio, não toca em mensalidades ---
  const toggleExpandido = (alunoId: string) => {
    setExpandedAlunoIds((prev) => {
      const next = new Set(prev);
      if (next.has(alunoId)) next.delete(alunoId);
      else next.add(alunoId);
      return next;
    });
  };

  const handleToggleExplicacoesPago = async (alunoId: string) => {
    const atual = receitaExplicacoes?.porAluno[alunoId];
    const novoPago = !atual?.pagoRegistrado;
    // Sem centro_id no payload: pagamentos_explicacoes_familia não tem essa
    // coluna (ao contrário de pagamentos_professores) — a RLS já protege via
    // alunos.centro_id. valor_pago grava o esperado ATUAL deste aluno ao
    // marcar pago (nunca um valor congelado de antes); ao desmarcar, limpa-se
    // — nunca fica um valor "pago" associado a uma dívida marcada como não
    // paga.
    const payload: Record<string, any> = {
      aluno_id: alunoId, ano, mes, pago: novoPago,
      valor_pago: novoPago ? (atual?.esperado ?? 0) : null,
      data_pagamento: novoPago ? getHojeLisboa() : null,
    };

    const { data, error } = await supabase
      .from('pagamentos_explicacoes_familia')
      .upsert(payload, { onConflict: 'aluno_id,ano,mes' })
      .select()
      .single();

    if (error) {
      showError('Erro ao atualizar pagamento de explicações: ' + error.message);
      return;
    }
    setReceitaExplicacoes((prev) => prev && aplicarPagamentoNaReceita(prev, alunoId, {
      id: data.id, aluno_id: alunoId, pago: data.pago, data_pagamento: data.data_pagamento, valor_pago: data.valor_pago,
    }));
    showSuccess(novoPago ? 'Explicações marcadas como pagas.' : 'Explicações marcadas como não pagas.');
  };

  const handleUpdateDataPagamentoExplicacoes = async (alunoId: string, dataStr: string) => {
    const pagamento = receitaExplicacoes?.porAluno[alunoId];
    if (!pagamento?.pagamentoId) return;
    const valor = dataStr === '' ? null : dataStr;
    const { error } = await supabase.from('pagamentos_explicacoes_familia').update({ data_pagamento: valor }).eq('id', pagamento.pagamentoId);
    if (error) {
      showError('Erro ao atualizar data de pagamento: ' + error.message);
      return;
    }
    setReceitaExplicacoes((prev) => prev && aplicarPagamentoNaReceita(prev, alunoId, {
      id: pagamento.pagamentoId!, aluno_id: alunoId, pago: pagamento.pagoRegistrado, data_pagamento: valor, valor_pago: pagamento.valorPagoRegistrado,
    }));
    showSuccess('Data de pagamento atualizada.');
  };

  const temExplicacoesNoMs = (alunoId: string) => (receitaExplicacoes?.porAluno[alunoId]?.sessoes.length ?? 0) > 0;

  // Esconde (sem apagar da BD) uma linha só quando não tem NEM mensalidade
  // visível (> 0€ ou já paga) NEM explicações este mês — "dívidas fantasma"
  // de mensalidade a 0€ continuam escondidas (resíduo de antes de
  // lib/mensalidades.ts deixar de as gerar), mas uma linha sintética (só
  // explicações, sem mensalidade) tem sempre sessões este mês — é por isso
  // que existe — por isso nunca é escondida aqui.
  const rowsVisiveis = rows.filter(
    (r) => Number(r.valor_esperado) > 0 || r.pago || temExplicacoesNoMs(r.aluno_id) || (r.id && (ajustes[r.id]?.length ?? 0) > 0)
  );

  // Mensalidades por cobrar de alunos que já saíram (inativos ou apagados) —
  // aviso no topo para a direção decidir (anular/cobrar).
  const estadoDaLinha = (row: { alunos?: unknown }) => {
    const aluno = Array.isArray(row.alunos) ? row.alunos[0] : row.alunos;
    return estadoDoAluno(aluno);
  };
  const porCobrarDeInativos = rowsVisiveis.filter(
    (r) => r.id !== null && !r.pago && Number(r.valor_esperado) > 0 && estadoDaLinha(r) !== 'ativo'
  ).length;

  const rowsFiltradas = rowsVisiveis.filter((r) => getNome(r).toLowerCase().includes(searchQuery.toLowerCase()));

  // Mensalidades — mesma definição e mesma base de linhas de sempre (nunca
  // inclui explicações).
  const totalEsperadoMensalidade = rowsVisiveis.reduce((acc, r) => acc + (Number(r.valor_esperado) || 0), 0);
  const totalPagoMensalidade = rowsVisiveis.reduce((acc, r) => acc + (r.pago ? (Number(r.valor_pago) || 0) : 0), 0);
  const emFaltaMensalidade = totalEsperadoMensalidade - totalPagoMensalidade;
  const pctCobrancaMensalidade = totalEsperadoMensalidade > 0 ? (totalPagoMensalidade / totalEsperadoMensalidade) * 100 : 0;

  // Explicações — totais do centro no mês, vindos da lib (nunca filtrados
  // pela pesquisa, igual à Mensalidade).
  const totalEsperadoExplicacoes = receitaExplicacoes?.totalEsperado ?? 0;
  const totalPagoExplicacoes = receitaExplicacoes?.totalPago ?? 0;
  const emFaltaExplicacoes = receitaExplicacoes?.totalEmFalta ?? 0;
  const sessoesSemPrecoTotal = receitaExplicacoes?.sessoesSemPrecoTotal ?? 0;

  // Extras do mês (consumos + dias fora do horário) — nunca somados à
  // mensalidade; pagam-se no fim do mês, à parte.
  const extrasValores = Object.values(extrasPorAluno);
  const totalEsperadoExtras = extrasValores.reduce((acc, e) => acc + e.total, 0);
  const totalPagoExtras = extrasValores.reduce((acc, e) => acc + (e.pago ? (e.valorPago ?? e.total) : 0), 0);
  const emFaltaExtras = totalEsperadoExtras - totalPagoExtras;

  // Total — soma das três partes.
  // Só a direção vê (e soma) jóias e férias.
  const extraJoias = eAdmin ? totaisJoias : { esperado: 0, pago: 0 };
  const extraFerias = eAdmin ? totaisFerias : { esperado: 0, pago: 0 };
  const totalEsperadoGeral = totalEsperadoMensalidade + totalEsperadoExplicacoes + totalEsperadoExtras + extraJoias.esperado + extraFerias.esperado;
  const totalPagoGeral = totalPagoMensalidade + totalPagoExplicacoes + totalPagoExtras + extraJoias.pago + extraFerias.pago;
  const emFaltaGeral = totalEsperadoGeral - totalPagoGeral;
  const pctCobrancaGeral = totalEsperadoGeral > 0 ? (totalPagoGeral / totalEsperadoGeral) * 100 : 0;

  const diaLimiteMensalidade = configExtras?.diaLimiteMensalidade ?? 8;

  if (isFuturo) {
    return (
      <div className="bg-surface/70 border-2 border-dashed border-border p-16 rounded-[3rem] text-center flex flex-col items-center">
        <CalendarClock size={48} className="mb-6 text-muted" />
        <p className="text-muted font-bold text-lg">Este mês ainda não chegou.</p>
        <p className="text-muted text-sm mt-2 max-w-md">
          As mensalidades só são geradas quando o mês atual chega, para não fixar valores que ainda podem mudar entretanto.
        </p>
      </div>
    );
  }

  return (
    <>
      {linhasCriadasNestaAbertura > 0 && (
        <p className="text-xs text-muted bg-surface/70 border border-border rounded-xl px-4 py-2 mb-4">
          Foram criadas {linhasCriadasNestaAbertura} mensalidade{linhasCriadasNestaAbertura === 1 ? '' : 's'} em falta para este mês.
        </p>
      )}

      {/* BARRA DE RESUMO — três grupos: Mensalidades (como sempre), Explicações, Total */}
      <div className="bg-surface border border-border rounded-3xl p-6 md:p-8 mb-8 space-y-6">
        <div data-testid="resumo-mensalidades">
          <p className="text-[9px] font-black uppercase tracking-widest text-accent mb-3">Mensalidades</p>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4 md:gap-6">
            <div>
              <p className="text-[10px] font-black uppercase tracking-widest text-muted mb-2">Total Esperado</p>
              <p className="text-2xl font-black text-primary tracking-tighter">{totalEsperadoMensalidade.toFixed(2)}€</p>
            </div>
            <div>
              <p className="text-[10px] font-black uppercase tracking-widest text-muted mb-2">Total Pago</p>
              <p className="text-2xl font-black text-success tracking-tighter">{totalPagoMensalidade.toFixed(2)}€</p>
            </div>
            <div>
              <p className="text-[10px] font-black uppercase tracking-widest text-muted mb-2">Em Falta</p>
              <p className={`text-2xl font-black tracking-tighter ${emFaltaMensalidade > 0 ? 'text-danger' : 'text-muted'}`}>{emFaltaMensalidade.toFixed(2)}€</p>
            </div>
            <div>
              <p className="text-[10px] font-black uppercase tracking-widest text-muted mb-2">% Cobrança</p>
              <p className="text-2xl font-black text-accent tracking-tighter">{pctCobrancaMensalidade.toFixed(0)}%</p>
            </div>
          </div>
        </div>

        <div data-testid="resumo-extras" className="border-t border-border pt-6">
          <p className="text-[9px] font-black uppercase tracking-widest text-accent mb-3">Extras do Mês</p>
          <div className="grid grid-cols-3 gap-3 md:gap-6">
            <div>
              <p className="text-[10px] font-black uppercase tracking-widest text-muted mb-2">Esperado</p>
              <p className="text-xl font-black text-primary tracking-tighter">{totalEsperadoExtras.toFixed(2)}€</p>
            </div>
            <div>
              <p className="text-[10px] font-black uppercase tracking-widest text-muted mb-2">Pago</p>
              <p className="text-xl font-black text-success tracking-tighter">{totalPagoExtras.toFixed(2)}€</p>
            </div>
            <div>
              <p className="text-[10px] font-black uppercase tracking-widest text-muted mb-2">Em Falta</p>
              <p className={`text-xl font-black tracking-tighter ${emFaltaExtras > 0 ? 'text-danger' : 'text-muted'}`}>{emFaltaExtras.toFixed(2)}€</p>
            </div>
          </div>
        </div>

        <div data-testid="resumo-explicacoes" className="border-t border-border pt-6">
          <p className="text-[9px] font-black uppercase tracking-widest text-accent mb-3">Explicações</p>
          <div className="grid grid-cols-3 gap-3 md:gap-6">
            <div>
              <p className="text-[10px] font-black uppercase tracking-widest text-muted mb-2">Esperado</p>
              <p className="text-xl font-black text-primary tracking-tighter">{totalEsperadoExplicacoes.toFixed(2)}€</p>
            </div>
            <div>
              <p className="text-[10px] font-black uppercase tracking-widest text-muted mb-2">Pago</p>
              <p className="text-xl font-black text-success tracking-tighter">{totalPagoExplicacoes.toFixed(2)}€</p>
            </div>
            <div>
              <p className="text-[10px] font-black uppercase tracking-widest text-muted mb-2">Em Falta</p>
              <p className={`text-xl font-black tracking-tighter ${emFaltaExplicacoes > 0 ? 'text-danger' : 'text-muted'}`}>{emFaltaExplicacoes.toFixed(2)}€</p>
            </div>
          </div>
        </div>

        <div data-testid="resumo-total" className="border-t border-border pt-6">
          <p className="text-[9px] font-black uppercase tracking-widest text-accent mb-3">Total</p>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4 md:gap-6">
            <div>
              <p className="text-[10px] font-black uppercase tracking-widest text-muted mb-2">Esperado</p>
              <p className="text-2xl font-black text-primary tracking-tighter">{totalEsperadoGeral.toFixed(2)}€</p>
            </div>
            <div>
              <p className="text-[10px] font-black uppercase tracking-widest text-muted mb-2">Pago</p>
              <p className="text-2xl font-black text-success tracking-tighter">{totalPagoGeral.toFixed(2)}€</p>
            </div>
            <div>
              <p className="text-[10px] font-black uppercase tracking-widest text-muted mb-2">Em Falta</p>
              <p className={`text-2xl font-black tracking-tighter ${emFaltaGeral > 0 ? 'text-danger' : 'text-muted'}`}>{emFaltaGeral.toFixed(2)}€</p>
            </div>
            <div>
              <p className="text-[10px] font-black uppercase tracking-widest text-muted mb-2">% Cobrança</p>
              <p className="text-2xl font-black text-accent tracking-tighter">{pctCobrancaGeral.toFixed(0)}%</p>
            </div>
          </div>
        </div>

        {sessoesSemPrecoTotal > 0 && (
          <p className="text-[11px] text-warning font-bold flex items-center gap-1.5 pt-2">
            <AlertTriangle size={12} />
            {sessoesSemPrecoTotal} {sessoesSemPrecoTotal === 1 ? 'sessão dada sem preço' : 'sessões dadas sem preço'} às famílias: não {sessoesSemPrecoTotal === 1 ? 'está' : 'estão'} nos totais.
          </p>
        )}
      </div>

      {/* PESQUISA */}
      <div className="relative mb-6 max-w-sm">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-muted" size={16} />
        <input
          type="text"
          placeholder="Pesquisar aluno..."
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          className="w-full bg-surface/50 border border-border p-3 pl-10 rounded-xl text-sm outline-none focus:border-accent/50 transition-all"
        />
      </div>

      {porCobrarDeInativos > 0 && (
        <div data-testid="aviso-inativos-por-cobrar" role="status" className="mb-4 bg-warning-bg border border-warning/20 text-warning rounded-2xl px-4 py-3 text-sm font-bold flex items-start gap-2">
          <AlertTriangle size={16} className="shrink-0 mt-0.5" />
          {porCobrarDeInativos} {porCobrarDeInativos === 1 ? 'mensalidade por cobrar' : 'mensalidades por cobrar'} de alunos inativos.
        </div>
      )}

      {modalAjuste && (
        <AjustarMensalidadeModal
          mensalidadeId={modalAjuste.id}
          nome={getNome(modalAjuste)}
          valorAtual={Number(modalAjuste.valor_esperado) || 0}
          valorFicha={fichas[modalAjuste.aluno_id] ?? null}
          onClose={() => setModalAjuste(null)}
          onConcluido={(res) => {
            setModalAjuste(null);
            showSuccess(`Mensalidade ajustada: ${formatarEuro(res.valor_antes)} → ${formatarEuro(res.valor_depois)}.`);
            fetchMes();
          }}
        />
      )}

      {/* TABELA */}
      <div className="bg-surface border border-border rounded-4xl overflow-hidden shadow-2xl relative min-h-50">
        {loading && (
          <div className="absolute inset-0 bg-surface/80 backdrop-blur-sm flex items-center justify-center z-10">
            <Loader2 className="animate-spin text-accent" size={32} />
          </div>
        )}

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-page/50 border-b border-border text-[10px] uppercase tracking-widest text-muted">
                <th className="p-6 font-black" rowSpan={2}>Aluno</th>
                <th className="p-3 font-black text-center border-l border-border" colSpan={4}>Mensalidade</th>
                <th className="p-3 font-black text-center border-l border-border" colSpan={4}>Extras do Mês</th>
                <th className="p-3 font-black text-center border-l border-border" colSpan={2}>Explicações</th>
              </tr>
              <tr className="bg-page/50 border-b border-border text-[10px] uppercase tracking-widest text-muted">
                <th className="p-4 font-black text-right border-l border-border">Valor Esperado</th>
                <th className="p-4 font-black text-center">Estado</th>
                <th className="p-4 font-black text-right">Valor Pago</th>
                <th className="p-4 font-black text-center">Data de Pagamento</th>
                <th className="p-4 font-black text-right border-l border-border">Total</th>
                <th className="p-4 font-black text-center">Estado</th>
                <th className="p-4 font-black text-right">Valor Pago</th>
                <th className="p-4 font-black text-center">Data de Pagamento</th>
                <th className="p-4 font-black text-right border-l border-border">Valor</th>
                <th className="p-4 font-black text-center">Estado</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {!loading && rowsFiltradas.length === 0 ? (
                <tr>
                  <td colSpan={11} className="p-16 text-center text-muted font-medium italic">
                    <Wallet size={48} className="mx-auto mb-4 opacity-20" />
                    {rowsVisiveis.length === 0 ? 'Sem alunos ativos para gerar mensalidades neste mês.' : 'Nenhum aluno encontrado para a pesquisa.'}
                  </td>
                </tr>
              ) : (
                rowsFiltradas.map((row) => {
                  const explicacoes = receitaExplicacoes?.porAluno[row.aluno_id];
                  const temSessoes = (explicacoes?.sessoes.length ?? 0) > 0;
                  // "Pago, faltam X€": só quando há valor_pago registado (fluxo
                  // novo) E o esperado atual já subiu acima dele (mais uma
                  // sessão dada depois de marcar pago) — uma linha antiga sem
                  // valor_pago continua simplesmente "Pago".
                  const faltamExplicacoes =
                    temSessoes && explicacoes!.valorPagoRegistrado != null && explicacoes!.esperado > explicacoes!.valorPagoRegistrado
                      ? explicacoes!.esperado - explicacoes!.valorPagoRegistrado
                      : null;
                  const expandido = expandedAlunoIds.has(row.aluno_id);

                  const extra = extrasPorAluno[row.aluno_id];
                  const diasDoAluno = diasForaHorario.filter((d) => d.alunoId === row.aluno_id).sort((a, b) => a.dia.localeCompare(b.dia));
                  const diasPendentesCount = diasDoAluno.filter((d) => d.estado === 'pendente').length;
                  const valorMudouExtras = !!extra?.pago && extra.valorPago != null && extra.total !== extra.valorPago;
                  const expandidoExtras = expandedExtrasIds.has(row.aluno_id);
                  // Aluno só com dias fora do horário por decidir (ou só
                  // dispensados): tem entrada (para a etiqueta "N dias por
                  // decidir" e o painel aparecerem), mas nada para pagar
                  // ainda — estado/valor/data ficam "—", sem botão "Não Pago".
                  const extrasSemNadaAPagar = !!extra && extra.total === 0 && !extra.pagamentoId;

                  return (
                    <Fragment key={row.id ?? `sintetica-${row.aluno_id}`}>
                      <tr className="hover:bg-raised/20 transition-colors">
                        <td className="p-6 font-black text-primary whitespace-nowrap">
                          <span className="flex items-center gap-2">
                            {getNome(row)}
                            <EtiquetaEstado aluno={Array.isArray(row.alunos) ? row.alunos[0] : row.alunos} comData />
                            {row.id === null && (
                              <span className="text-[10px] font-black uppercase px-2 py-0.5 bg-violet-500/10 text-violet-500 border border-violet-500/20 rounded-md">
                                Só explicações
                              </span>
                            )}
                          </span>
                        </td>
                        <td className="p-6 text-right font-mono font-bold text-secondary whitespace-nowrap border-l border-border">
                          {row.id === null ? (
                            '—'
                          ) : (
                            <>
                              {(ajustes[row.id]?.length ?? 0) > 0 ? (
                                <span data-testid="mensalidade-valor-ajustado">
                                  {formatarEuro(Number(row.valor_esperado))}{' '}
                                  <span className="text-[10px] font-normal text-muted">(ficha: {fichas[row.aluno_id] !== undefined ? formatarEuro(fichas[row.aluno_id]) : '—'})</span>
                                </span>
                              ) : (
                                <>{Number(row.valor_esperado).toFixed(2)}€</>
                              )}
                              {(ajustes[row.id]?.length ?? 0) > 0 && (
                                <div className="relative mt-1 flex justify-end">
                                  <button
                                    type="button"
                                    data-testid="mensalidade-ajustada"
                                    aria-expanded={ajusteAberto === row.id}
                                    title={`${ajustes[row.id][0].motivo} — ${ajustes[row.id][0].nome_autor ?? 'direção'}, ${dataLisboaDe(ajustes[row.id][0].ajustado_em)} ${horaLisboaDe(ajustes[row.id][0].ajustado_em)}`}
                                    onClick={() => setAjusteAberto(ajusteAberto === row.id ? null : row.id)}
                                    className="text-[9px] font-black uppercase px-2 py-0.5 rounded-md bg-raised text-muted border border-border min-h-6"
                                  >
                                    ajustado
                                  </button>
                                  {ajusteAberto === row.id && (
                                    <div data-testid="mensalidade-ajuste-historico" className="absolute right-0 top-full mt-1 z-20 w-72 text-left bg-surface border border-border rounded-xl shadow-2xl p-3 space-y-2 font-sans whitespace-normal">
                                      {ajustes[row.id].map((a) => (
                                        <div key={a.id} className="text-[11px] text-secondary">
                                          <p className="font-bold text-primary">{formatarEuro(a.valor_antes)} → {formatarEuro(a.valor_depois)}</p>
                                          <p>{a.motivo}</p>
                                          <p className="text-muted">{a.nome_autor ?? 'Direção'} · {dataLisboaDe(a.ajustado_em)} {horaLisboaDe(a.ajustado_em)}</p>
                                        </div>
                                      ))}
                                    </div>
                                  )}
                                </div>
                              )}
                              {eAdmin && (
                                <div className="mt-1 flex flex-col items-end">
                                  <button
                                    type="button"
                                    data-testid="mensalidade-ajustar"
                                    disabled={row.pago}
                                    onClick={() => setModalAjuste(row)}
                                    className="text-[10px] font-black uppercase px-2 py-1 min-h-8 rounded-md border border-border text-secondary hover:text-primary disabled:opacity-40 disabled:cursor-not-allowed"
                                  >
                                    Ajustar
                                  </button>
                                  {row.pago && <p data-testid="mensalidade-ajustar-aviso" className="text-[9px] text-muted font-normal mt-0.5">Desmarca o pagamento para ajustar</p>}
                                </div>
                              )}
                              {mensalidadeEmAtraso({
                                pago: row.pago,
                                valorEsperado: row.valor_esperado,
                                ano,
                                mes,
                                diaLimite: diaLimiteMensalidade,
                                hojeISO: getHojeLisboa(),
                              }) && (
                                <div data-testid="mensalidade-atraso" className="mt-1 text-right">
                                  <p className="text-[9px] text-danger font-bold flex items-center gap-1 justify-end">
                                    <AlertTriangle size={11} /> Em atraso
                                  </p>
                                  <p className="text-[9px] text-danger font-normal">Venceu a {diaLimiteMensalidade} {MESES_ABREV[mes - 1]}.</p>
                                </div>
                              )}
                            </>
                          )}
                        </td>
                        <td className="p-6 text-center whitespace-nowrap">
                          {row.id === null ? (
                            <span className="text-muted font-mono">—</span>
                          ) : (
                            !row.pago && Number(row.valor_esperado) === 0 ? (
                              // Mês oferecido (0 €): nada a pagar, nunca parece dívida.
                              <span data-testid="mensalidade-oferecido" className="px-3 py-1.5 rounded-full text-[10px] font-black uppercase tracking-widest border border-border bg-raised text-muted">
                                Oferecido
                              </span>
                            ) : (
                            <button
                              data-testid="mensalidade-estado"
                              onClick={() => handleTogglePago(row)}
                              className={`px-3 py-1.5 rounded-full text-[10px] font-black uppercase tracking-widest border transition-all ${
                                row.pago
                                  ? 'bg-success-bg text-success border-success/30'
                                  : 'bg-danger-bg text-danger border-danger/30'
                              }`}
                            >
                              {row.pago ? 'Pago' : 'Não Pago'}
                            </button>
                            )
                          )}
                        </td>
                        <td className="p-6 text-right whitespace-nowrap">
                          <input
                            key={`vp-${row.id}-${row.valor_pago}`}
                            data-testid="mensalidade-valor-pago"
                            type="number"
                            step="0.01"
                            defaultValue={row.valor_pago ?? ''}
                            disabled={!row.pago || row.id === null}
                            placeholder="—"
                            onBlur={(e) => handleUpdateValorPago(row, e.target.value)}
                            className="w-24 bg-page border border-border p-2 rounded-lg text-right font-mono font-bold text-primary outline-none focus:border-accent/50 disabled:opacity-40 disabled:cursor-not-allowed transition-all"
                          />
                        </td>
                        <td className="p-6 text-center whitespace-nowrap">
                          <input
                            key={`dp-${row.id}-${row.data_pagamento}`}
                            data-testid="mensalidade-data-pagamento"
                            type="date"
                            defaultValue={row.data_pagamento ?? ''}
                            disabled={!row.pago || row.id === null}
                            onChange={(e) => handleUpdateData(row, e.target.value)}
                            className="bg-page border border-border p-2 rounded-lg text-primary outline-none focus:border-accent/50 disabled:opacity-40 disabled:cursor-not-allowed transition-all"
                          />
                        </td>
                        <td className="p-6 text-right whitespace-nowrap border-l border-border">
                          {extra ? (
                            <>
                              <button
                                type="button"
                                data-testid="extras-total"
                                onClick={() => toggleExpandidoExtras(row.aluno_id)}
                                className="font-mono font-bold text-primary hover:text-accent underline decoration-dotted transition-colors"
                              >
                                {extra.total.toFixed(2)}€
                              </button>
                              <p className="text-[9px] text-muted mt-1">
                                Consumos {extra.consumos.toFixed(2)} € · dias fora do horário {extra.diasFora.toFixed(2)} €
                              </p>
                              {diasPendentesCount > 0 && (
                                <button
                                  type="button"
                                  data-testid="extras-dias-pendentes"
                                  onClick={() => toggleExpandidoExtras(row.aluno_id)}
                                  className="text-[9px] text-warning font-bold mt-1 flex items-center gap-1 justify-end"
                                >
                                  <AlertTriangle size={11} /> {diasPendentesCount} {diasPendentesCount === 1 ? 'dia por decidir' : 'dias por decidir'}
                                </button>
                              )}
                            </>
                          ) : (
                            <span className="text-muted font-bold">—</span>
                          )}
                        </td>
                        <td className="p-6 text-center whitespace-nowrap">
                          {extra && !extrasSemNadaAPagar ? (
                            <>
                              <button
                                data-testid="extras-estado"
                                onClick={() => handleToggleExtrasPago(row.aluno_id)}
                                className={`px-3 py-1.5 rounded-full text-[10px] font-black uppercase tracking-widest border transition-all ${
                                  extra.pago
                                    ? 'bg-success-bg text-success border-success/30'
                                    : 'bg-danger-bg text-danger border-danger/30'
                                }`}
                              >
                                {extra.pago ? 'Pago' : 'Não Pago'}
                              </button>
                              {valorMudouExtras && (
                                <p data-testid="extras-valor-mudou" className="text-[9px] text-warning font-bold mt-1">
                                  Valor mudou desde o pagamento (pago {extra!.valorPago!.toFixed(2)} €)
                                </p>
                              )}
                            </>
                          ) : (
                            <span className="text-muted font-mono">—</span>
                          )}
                        </td>
                        <td className="p-6 text-right whitespace-nowrap">
                          {extrasSemNadaAPagar ? (
                            <span className="text-muted font-mono">—</span>
                          ) : (
                            <input
                              key={`evp-${row.aluno_id}-${extra?.valorPago}`}
                              data-testid="extras-valor-pago"
                              type="number"
                              step="0.01"
                              defaultValue={extra?.valorPago ?? ''}
                              disabled={!extra?.pago}
                              placeholder="—"
                              onBlur={(e) => handleUpdateExtraValorPago(row.aluno_id, e.target.value)}
                              className="w-24 bg-page border border-border p-2 rounded-lg text-right font-mono font-bold text-primary outline-none focus:border-accent/50 disabled:opacity-40 disabled:cursor-not-allowed transition-all"
                            />
                          )}
                        </td>
                        <td className="p-6 text-center whitespace-nowrap">
                          {extrasSemNadaAPagar ? (
                            <span className="text-muted font-mono">—</span>
                          ) : (
                            <input
                              key={`edp-${row.aluno_id}-${extra?.dataPagamento}`}
                              data-testid="extras-data-pagamento"
                              type="date"
                              defaultValue={extra?.dataPagamento ?? ''}
                              disabled={!extra?.pago}
                              onChange={(e) => handleUpdateExtraDataPagamento(row.aluno_id, e.target.value)}
                              className="bg-page border border-border p-2 rounded-lg text-primary outline-none focus:border-accent/50 disabled:opacity-40 disabled:cursor-not-allowed transition-all"
                            />
                          )}
                        </td>
                        <td className="p-6 text-right whitespace-nowrap border-l border-border">
                          {temSessoes ? (
                            <>
                              <button
                                type="button"
                                onClick={() => toggleExpandido(row.aluno_id)}
                                className="font-mono font-bold text-primary hover:text-accent underline decoration-dotted transition-colors"
                              >
                                {explicacoes!.esperado.toFixed(2)}€
                              </button>
                              {explicacoes!.semPrecoCount > 0 && (
                                <p className="text-[9px] text-warning font-bold mt-1 flex items-center gap-1 justify-end">
                                  <AlertTriangle size={11} />
                                  Preço não definido — {explicacoes!.semPrecoCount} {explicacoes!.semPrecoCount === 1 ? 'sessão' : 'sessões'} sem valor
                                </p>
                              )}
                            </>
                          ) : (
                            <span className="text-muted font-bold">—</span>
                          )}
                        </td>
                        <td className="p-6 text-center whitespace-nowrap">
                          {temSessoes ? (
                            <button
                              data-testid="explicacoes-estado"
                              onClick={() => handleToggleExplicacoesPago(row.aluno_id)}
                              className={`px-3 py-1.5 rounded-full text-[10px] font-black uppercase tracking-widest border transition-all ${
                                !explicacoes!.pagoRegistrado
                                  ? 'bg-danger-bg text-danger border-danger/30'
                                  : faltamExplicacoes != null
                                    ? 'bg-warning-bg text-warning border-warning/30'
                                    : 'bg-success-bg text-success border-success/30'
                              }`}
                            >
                              {!explicacoes!.pagoRegistrado
                                ? 'Não Pago'
                                : faltamExplicacoes != null
                                  ? `Pago, faltam ${faltamExplicacoes.toFixed(2)}€`
                                  : 'Pago'}
                            </button>
                          ) : (
                            <span className="text-muted text-[10px] font-black uppercase tracking-widest">Sem sessões</span>
                          )}
                        </td>
                      </tr>
                      {expandidoExtras && extra && (
                        <tr className="bg-page/30">
                          <td colSpan={11} className="p-6">
                            <p className="text-[9px] font-black uppercase text-muted tracking-widest mb-2">Dias fora do horário de {getNome(row)} este mês</p>
                            {diasDoAluno.length === 0 ? (
                              <p className="text-[11px] text-muted italic">Sem dias fora do horário este mês.</p>
                            ) : (
                              <div className="space-y-1.5">
                                {diasDoAluno.map((d) => {
                                  const chave = `${row.aluno_id}-${d.dia}`;
                                  const aDecidir = decidindoChaveDia === chave;
                                  return (
                                    <div key={d.dia} className="flex items-center justify-between text-xs bg-surface border border-border/60 rounded-xl px-4 py-2 gap-3">
                                      <span className="text-secondary font-bold">{new Date(d.dia + 'T00:00:00').toLocaleDateString('pt-PT')}</span>
                                      <span className={`text-[9px] font-black uppercase px-2 py-0.5 rounded-md border shrink-0 ${
                                        d.estado === 'pendente'
                                          ? 'bg-warning-bg text-warning border-warning/30'
                                          : d.estado === 'aceite'
                                            ? 'bg-success-bg text-success border-success/30'
                                            : 'bg-raised text-muted border-border'
                                      }`}>
                                        {d.estado === 'pendente' ? 'Por decidir' : d.estado === 'aceite' ? 'Aceite' : 'Dispensado'}
                                      </span>
                                      <span className="font-mono font-bold text-primary shrink-0">{d.valor.toFixed(2)}€</span>
                                      <div className="flex gap-1.5 shrink-0">
                                        <button
                                          type="button"
                                          disabled={aDecidir}
                                          onClick={() => handleDecidirDia(row.aluno_id, d.dia, 'aceite')}
                                          className="px-2 py-1 rounded-lg bg-success-bg text-success text-[9px] font-black uppercase disabled:opacity-40"
                                        >
                                          Aceitar
                                        </button>
                                        <button
                                          type="button"
                                          disabled={aDecidir}
                                          onClick={() => handleDecidirDia(row.aluno_id, d.dia, 'dispensado')}
                                          className="px-2 py-1 rounded-lg bg-danger-bg text-danger text-[9px] font-black uppercase disabled:opacity-40"
                                        >
                                          Dispensar
                                        </button>
                                        {d.estado !== 'pendente' && (
                                          <button
                                            type="button"
                                            disabled={aDecidir}
                                            onClick={() => handleDecidirDia(row.aluno_id, d.dia, 'pendente')}
                                            className="px-2 py-1 rounded-lg bg-raised text-secondary text-[9px] font-black uppercase disabled:opacity-40"
                                          >
                                            Repor
                                          </button>
                                        )}
                                      </div>
                                    </div>
                                  );
                                })}
                              </div>
                            )}
                          </td>
                        </tr>
                      )}
                      {expandido && temSessoes && (
                        <tr className="bg-page/30">
                          <td colSpan={11} className="p-6">
                            <div className="flex items-start justify-between gap-6">
                              <div className="space-y-1.5 flex-1">
                                <p className="text-[9px] font-black uppercase text-muted tracking-widest mb-2">Sessões de {getNome(row)} este mês</p>
                                {explicacoes!.sessoes.map((s, i) => (
                                  <div key={i} className="flex items-center justify-between text-xs bg-surface border border-border/60 rounded-xl px-4 py-2">
                                    <span className="text-secondary font-bold">
                                      {new Date(s.data + 'T00:00:00').toLocaleDateString('pt-PT')} · {s.disciplina} · {s.professor}
                                    </span>
                                    {s.valor != null ? (
                                      <span className="font-mono font-bold text-primary">{Number(s.valor).toFixed(2)}€</span>
                                    ) : (
                                      <span className="font-bold text-warning flex items-center gap-1">
                                        <AlertTriangle size={10} /> Sem preço
                                      </span>
                                    )}
                                  </div>
                                ))}
                              </div>
                              <div className="shrink-0 space-y-1">
                                <label className="text-[9px] font-black text-muted uppercase ml-1">Data de Pagamento</label>
                                <input
                                  key={`dpe-${row.aluno_id}-${explicacoes!.dataPagamento}`}
                                  type="date"
                                  defaultValue={explicacoes!.dataPagamento ?? ''}
                                  disabled={!explicacoes!.pagoRegistrado}
                                  onChange={(e) => handleUpdateDataPagamentoExplicacoes(row.aluno_id, e.target.value)}
                                  className="bg-page border border-border p-2 rounded-lg text-primary outline-none focus:border-accent/50 disabled:opacity-40 disabled:cursor-not-allowed transition-all block"
                                />
                              </div>
                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        <div className="bg-page/80 p-5 text-[10px] uppercase font-black tracking-widest text-muted flex justify-between items-center border-t border-border">
          <span>Total: {rowsFiltradas.length} {rowsFiltradas.length === 1 ? 'Aluno' : 'Alunos'}</span>
        </div>
      </div>

      {eAdmin && !isFuturo && (
        <JoiasDoMes ano={ano} mes={mes} diaLimite={diaLimiteMensalidade} showError={showError} showSuccess={showSuccess} onTotais={setTotaisJoias} />
      )}

      {eAdmin && !isFuturo && (
        <FeriasDoMes ano={ano} mes={mes} diaLimite={diaLimiteMensalidade} showError={showError} showSuccess={showSuccess} onTotais={setTotaisFerias} />
      )}
    </>
  );
}

// --- ABA A PAGAR (professores) ---
function APagarTab({ ano, mes, centroId, showError, showSuccess }: any) {
  const [linhas, setLinhas] = useState<RemuneracaoProfessorNoMes[]>([]);
  const [totalGeral, setTotalGeral] = useState(0);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [expandedProfessorIds, setExpandedProfessorIds] = useState<Set<string>>(new Set());

  // Formulário inline de ajuste (valor positivo/negativo + nota obrigatória
  // se o valor não for zero) — um por professor, aberto dentro do detalhe expandido.
  const [ajusteAbertoProfessorId, setAjusteAbertoProfessorId] = useState<string | null>(null);
  const [ajusteValorInput, setAjusteValorInput] = useState('');
  const [ajusteNotaInput, setAjusteNotaInput] = useState('');
  const [salvandoAjuste, setSalvandoAjuste] = useState(false);

  // Mesmo padrão isFetchingRef/fetchPendingRef usado no Dashboard, em Explicações
  // e na aba Mensalidades — aplicado desde já, sem esperar o problema aparecer.
  const isFetchingRef = useRef(false);
  const fetchPendingRef = useRef(false);

  const fetchAPagar = useCallback(async () => {
    if (!centroId) return;
    if (isFetchingRef.current) {
      fetchPendingRef.current = true;
      return;
    }
    isFetchingRef.current = true;
    setLoading(true);

    try {
      const { linhas: novasLinhas, totalGeral: novoTotal } = await obterRemuneracaoDoMes(centroId, ano, mes);
      setLinhas(novasLinhas);
      setTotalGeral(novoTotal);
    } catch (e: any) {
      showError('Erro ao carregar dados de pagamento: ' + e.message);
    } finally {
      setLoading(false);
      isFetchingRef.current = false;
      if (fetchPendingRef.current) {
        fetchPendingRef.current = false;
        fetchAPagar();
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ano, mes, centroId]);

  useEffect(() => { fetchAPagar(); }, [fetchAPagar]);

  const handleTogglePago = async (linha: RemuneracaoProfessorNoMes) => {
    if (!centroId) {
      showError('Não foi possível identificar o centro. Recarrega a página e tenta novamente.');
      return;
    }
    const novoPago = !linha.pago;
    const payload: Record<string, any> = {
      centro_id: centroId,
      professor_id: linha.professorId,
      ano,
      mes,
      pago: novoPago,
    };
    if (novoPago) payload.data_pagamento = getHojeLisboa();

    const { error } = await supabase
      .from('pagamentos_professores')
      .upsert(payload, { onConflict: 'professor_id,ano,mes' });

    if (error) {
      showError('Erro ao atualizar pagamento: ' + error.message);
      return;
    }
    setLinhas((prev) => prev.map((l) => (l.professorId === linha.professorId ? { ...l, pago: novoPago } : l)));
    showSuccess(novoPago ? 'Professor marcado como pago.' : 'Marcado como não pago.');
  };

  const toggleExpandidoProfessor = (professorId: string) => {
    setExpandedProfessorIds((prev) => {
      const next = new Set(prev);
      if (next.has(professorId)) next.delete(professorId);
      else next.add(professorId);
      return next;
    });
    setAjusteAbertoProfessorId(null);
  };

  const abrirAjusteForm = (linha: RemuneracaoProfessorNoMes) => {
    setAjusteValorInput(linha.ajusteValor ? String(linha.ajusteValor) : '');
    setAjusteNotaInput(linha.ajusteNota || '');
    setAjusteAbertoProfessorId(linha.professorId);
  };

  const fecharAjusteForm = () => {
    setAjusteAbertoProfessorId(null);
    setAjusteValorInput('');
    setAjusteNotaInput('');
  };

  const handleGuardarAjuste = async () => {
    if (!ajusteAbertoProfessorId || !centroId) return;
    const valor = ajusteValorInput.trim() === '' ? 0 : parseFloat(ajusteValorInput);
    if (isNaN(valor)) {
      showError('Indica um valor de ajuste válido.');
      return;
    }
    const nota = ajusteNotaInput.trim();
    if (valor !== 0 && !nota) {
      showError('Um ajuste diferente de zero precisa de uma nota.');
      return;
    }

    setSalvandoAjuste(true);
    const { error } = await supabase
      .from('pagamentos_professores')
      .upsert(
        { centro_id: centroId, professor_id: ajusteAbertoProfessorId, ano, mes, ajuste_valor: valor, ajuste_nota: valor === 0 ? null : nota },
        { onConflict: 'professor_id,ano,mes' }
      );
    setSalvandoAjuste(false);

    if (error) {
      showError('Erro ao guardar ajuste: ' + error.message);
      return;
    }
    showSuccess('Ajuste guardado.');
    fecharAjusteForm();
    fetchAPagar();
  };

  // Um professor de salário aparece sempre (deve-se-lhe o salário mesmo sem
  // sessões); um variável só aparece se tiver sessões, dias ou ajuste — igual
  // ao comportamento de sempre, só que agora decidido pela lib, não por um
  // filter(agregados[p.id]) local.
  const linhasExibidas = linhas.filter(
    (l) => l.tipo === 'salario' || l.sessoesDadas > 0 || l.minutosFechados > 0 || l.ajusteValor !== 0
  );
  const linhasFiltradas = linhasExibidas.filter((l) => l.nome.toLowerCase().includes(searchQuery.toLowerCase()));

  const totalSessoes = linhasExibidas.reduce((acc, l) => acc + l.sessoesDadas, 0);
  const totalHoras = linhasExibidas.reduce((acc, l) => acc + l.horasTotais, 0);
  const pendentes = linhasExibidas.filter((l) => !l.pago).length;
  const mesStr = `${ano}-${String(mes).padStart(2, '0')}`;

  return (
    <>
      {/* BARRA DE RESUMO */}
      <div className="bg-surface border border-border rounded-3xl p-8 mb-8 grid grid-cols-2 md:grid-cols-4 gap-6">
        <div>
          <p className="text-[10px] font-black uppercase tracking-widest text-muted mb-2">Sessões Dadas</p>
          <p className="text-2xl font-black text-primary tracking-tighter">{totalSessoes}</p>
        </div>
        <div>
          <p className="text-[10px] font-black uppercase tracking-widest text-muted mb-2">Horas Totais</p>
          <p className="text-2xl font-black text-primary tracking-tighter">{totalHoras.toFixed(1)}h</p>
        </div>
        <div>
          <p className="text-[10px] font-black uppercase tracking-widest text-muted mb-2">Total Acordado</p>
          <p className={`text-2xl font-black tracking-tighter ${totalGeral < 0 ? 'text-danger' : 'text-success'}`}>{totalGeral.toFixed(2)}€</p>
        </div>
        <div>
          <p className="text-[10px] font-black uppercase tracking-widest text-muted mb-2">Pendentes</p>
          <p className={`text-2xl font-black tracking-tighter ${pendentes > 0 ? 'text-danger' : 'text-muted'}`}>
            {pendentes} de {linhasExibidas.length}
          </p>
        </div>
      </div>

      {/* PESQUISA */}
      <div className="relative mb-6 max-w-sm">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-muted" size={16} />
        <input
          type="text"
          placeholder="Pesquisar professor..."
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          className="w-full bg-surface/50 border border-border p-3 pl-10 rounded-xl text-sm outline-none focus:border-accent/50 transition-all"
        />
      </div>

      {/* TABELA */}
      <div className="bg-surface border border-border rounded-4xl overflow-hidden shadow-2xl relative min-h-50">
        {loading && (
          <div className="absolute inset-0 bg-surface/80 backdrop-blur-sm flex items-center justify-center z-10">
            <Loader2 className="animate-spin text-accent" size={32} />
          </div>
        )}

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-page/50 border-b border-border text-[10px] uppercase tracking-widest text-muted">
                <th className="p-6 font-black">Professor</th>
                <th className="p-6 font-black text-center">Sessões Dadas</th>
                <th className="p-6 font-black text-center">Horas Totais</th>
                <th className="p-6 font-black text-right">
                  Valor Acordado
                  <span className="block text-[8px] font-bold text-muted normal-case mt-0.5">não inclui descontos nem Seg. Social</span>
                </th>
                <th className="p-6 font-black text-center">Estado</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {!loading && linhasFiltradas.length === 0 ? (
                <tr>
                  <td colSpan={5} className="p-16 text-center text-muted font-medium italic">
                    <GraduationCap size={48} className="mx-auto mb-4 opacity-20" />
                    {linhasExibidas.length === 0 ? 'Sem nada a pagar neste mês.' : 'Nenhum professor encontrado para a pesquisa.'}
                  </td>
                </tr>
              ) : (
                linhasFiltradas.map((linha) => {
                  const expandido = expandedProfessorIds.has(linha.professorId);
                  const ajusteFormAberto = ajusteAbertoProfessorId === linha.professorId;
                  return (
                    <Fragment key={linha.professorId}>
                      <tr className="hover:bg-raised/20 transition-colors">
                        <td className="p-6 font-black text-primary whitespace-nowrap">
                          <span className="flex items-center gap-2">
                            {linha.nome}
                            <span className={`text-[9px] font-black uppercase px-2 py-0.5 rounded-md border ${
                              linha.tipo === 'salario'
                                ? 'bg-indigo-500/10 text-indigo-400 border-indigo-500/20'
                                : 'bg-border/40 text-muted border-border'
                            }`}>
                              {linha.tipo === 'salario' ? 'Salário' : 'Variável'}
                            </span>
                          </span>
                        </td>
                        <td className="p-6 text-center whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => toggleExpandidoProfessor(linha.professorId)}
                            className="font-mono font-bold text-secondary hover:text-accent underline decoration-dotted transition-colors"
                          >
                            {linha.sessoesDadas}
                          </button>
                        </td>
                        <td className="p-6 text-center font-mono font-bold text-secondary whitespace-nowrap">{linha.horasTotais.toFixed(1)}h</td>
                        <td className="p-6 text-right whitespace-nowrap">
                          <p className={`font-mono font-bold ${linha.total < 0 ? 'text-danger' : 'text-primary'}`}>{linha.total.toFixed(2)}€</p>
                          {linha.semTarifaAviso && (
                            <p className="text-[9px] text-warning font-bold flex items-center gap-1 justify-end mt-1">
                              <AlertTriangle size={10} /> Tarifa não definida
                            </p>
                          )}
                          {linha.total < 0 && (
                            <p className="text-[9px] text-danger font-bold flex items-center gap-1 justify-end mt-1">
                              <AlertTriangle size={10} /> Total negativo: confirma o ajuste
                            </p>
                          )}
                        </td>
                        <td className="p-6 text-center whitespace-nowrap">
                          <button
                            onClick={() => handleTogglePago(linha)}
                            className={`px-3 py-1.5 rounded-full text-[10px] font-black uppercase tracking-widest border transition-all ${
                              linha.pago
                                ? 'bg-success-bg text-success border-success/30'
                                : 'bg-danger-bg text-danger border-danger/30'
                            }`}
                          >
                            {linha.pago ? 'Pago' : 'Não Pago'}
                          </button>
                        </td>
                      </tr>
                      {expandido && (
                        <tr className="bg-page/30">
                          <td colSpan={5} className="p-6 space-y-4">
                            {linha.tipo === 'salario' ? (
                              <>
                                <div className="flex items-center justify-between text-xs bg-surface border border-border/60 rounded-xl px-4 py-2.5">
                                  <span className="text-secondary font-bold">Salário do mês</span>
                                  <span className="font-mono font-bold text-primary">{linha.salarioMes.toFixed(2)}€</span>
                                </div>
                                <div className="flex items-center justify-between text-xs bg-page border border-border/60 rounded-xl px-4 py-2.5">
                                  <span className="text-secondary font-bold">
                                    Registo de presença: {formatarDuracao(linha.minutosFechados)} (não entra no pagamento)
                                  </span>
                                </div>
                                {linha.registosAbertos > 0 && (
                                  <p className="text-[9px] text-warning font-bold flex items-center gap-1">
                                    <AlertTriangle size={10} /> {linha.registosAbertos} {linha.registosAbertos === 1 ? 'turno em aberto' : 'turnos em aberto'} — não {linha.registosAbertos === 1 ? 'conta' : 'contam'} até ser{linha.registosAbertos === 1 ? '' : 'em'} fechado{linha.registosAbertos === 1 ? '' : 's'}
                                  </p>
                                )}
                              </>
                            ) : (
                              <>
                                <div>
                                  <p className="text-[9px] font-black uppercase text-muted tracking-widest mb-2">Sessões de {linha.nome} este mês</p>
                                  {linha.sessoes.length === 0 ? (
                                    <p className="text-[11px] text-muted italic">Sem sessões dadas.</p>
                                  ) : (
                                    <div className="space-y-1.5">
                                      {linha.sessoes.map((s, i) => (
                                        <div key={i} className="flex items-center justify-between text-xs bg-surface border border-border/60 rounded-xl px-4 py-2">
                                          <span className="text-secondary font-bold">
                                            {new Date(s.data + 'T00:00:00').toLocaleDateString('pt-PT')} · {s.disciplina} · {s.alunos} · {Number(s.horas).toFixed(1)}h
                                          </span>
                                          <span className="font-mono font-bold text-primary">{Number(s.valor).toFixed(2)}€</span>
                                        </div>
                                      ))}
                                    </div>
                                  )}
                                </div>
                                <div>
                                  <div className="flex items-center justify-between mb-2">
                                    <p className="text-[9px] font-black uppercase text-muted tracking-widest">Horas de trabalho este mês</p>
                                    <Link
                                      href={`/admin/equipa/horas-trabalho?professor=${linha.professorId}&mes=${mesStr}`}
                                      className="text-[10px] font-black text-accent hover:text-accent-hover"
                                    >
                                      Ver horas
                                    </Link>
                                  </div>
                                  <div className="flex items-center justify-between text-xs bg-surface border border-border/60 rounded-xl px-4 py-2.5">
                                    <span className="text-secondary font-bold">
                                      {formatarDuracao(linha.minutosFechados)}{linha.valorHoraAtivo != null ? ` × ${linha.valorHoraAtivo.toFixed(2)}€ / hora` : ' (sem valor por hora definido)'}
                                    </span>
                                    <span className="font-mono font-bold text-primary">{linha.valorHoras.toFixed(2)}€</span>
                                  </div>
                                  {linha.semValorHoraAviso && (
                                    <p className="text-[9px] text-warning font-bold flex items-center gap-1 mt-1.5">
                                      <AlertTriangle size={10} /> Sem valor por hora definido — soma 0€
                                    </p>
                                  )}
                                  {linha.registosAbertos > 0 && (
                                    <p className="text-[9px] text-warning font-bold flex items-center gap-1 mt-1.5">
                                      <AlertTriangle size={10} /> {linha.registosAbertos} {linha.registosAbertos === 1 ? 'turno em aberto' : 'turnos em aberto'} — não {linha.registosAbertos === 1 ? 'conta' : 'contam'} até ser{linha.registosAbertos === 1 ? '' : 'em'} fechado{linha.registosAbertos === 1 ? '' : 's'}
                                    </p>
                                  )}
                                </div>
                              </>
                            )}

                            <div>
                              <div className="flex items-center justify-between mb-2">
                                <p className="text-[9px] font-black uppercase text-muted tracking-widest">Ajuste</p>
                                {!ajusteFormAberto && (
                                  <button
                                    type="button"
                                    onClick={() => abrirAjusteForm(linha)}
                                    className="text-[10px] font-black text-accent hover:text-accent-hover flex items-center gap-1"
                                  >
                                    <Plus size={12} /> Ajuste
                                  </button>
                                )}
                              </div>
                              {!ajusteFormAberto && linha.ajusteValor !== 0 && (
                                <div className="flex items-center justify-between text-xs bg-surface border border-border/60 rounded-xl px-4 py-2.5">
                                  <span className="text-secondary font-bold">{linha.ajusteNota}</span>
                                  <span className={`font-mono font-bold ${linha.ajusteValor < 0 ? 'text-danger' : 'text-primary'}`}>
                                    {linha.ajusteValor > 0 ? '+' : ''}{linha.ajusteValor.toFixed(2)}€
                                  </span>
                                </div>
                              )}
                              {!ajusteFormAberto && linha.ajusteValor === 0 && (
                                <p className="text-[11px] text-muted italic">Sem ajuste este mês.</p>
                              )}
                              {ajusteFormAberto && (
                                <div className="bg-surface border border-border p-4 rounded-xl space-y-3">
                                  <div>
                                    <label className="text-[10px] font-bold text-muted uppercase ml-1">Valor (€) — positivo ou negativo</label>
                                    <input
                                      type="number"
                                      step="0.01"
                                      value={ajusteValorInput}
                                      onChange={(e) => setAjusteValorInput(e.target.value)}
                                      placeholder="0.00"
                                      className="w-full bg-page border border-border text-primary p-2.5 rounded-lg outline-none focus:border-accent text-sm mt-1"
                                    />
                                  </div>
                                  <div>
                                    <label className="text-[10px] font-bold text-muted uppercase ml-1">Nota (obrigatória se o valor não for zero)</label>
                                    <input
                                      type="text"
                                      value={ajusteNotaInput}
                                      onChange={(e) => setAjusteNotaInput(e.target.value)}
                                      placeholder="Ex: falta não justificada, prémio, início a meio do mês..."
                                      className="w-full bg-page border border-border text-primary p-2.5 rounded-lg outline-none focus:border-accent text-sm mt-1"
                                    />
                                  </div>
                                  <div className="flex gap-2">
                                    <button
                                      type="button"
                                      onClick={handleGuardarAjuste}
                                      disabled={salvandoAjuste}
                                      className="flex-1 bg-accent hover:bg-accent-hover text-on-accent text-xs font-black py-2.5 rounded-lg disabled:opacity-50 flex items-center justify-center gap-1.5"
                                    >
                                      {salvandoAjuste ? <Loader2 className="animate-spin" size={14} /> : <Save size={14} />} Guardar
                                    </button>
                                    <button type="button" onClick={fecharAjusteForm} disabled={salvandoAjuste} className="px-4 text-xs font-black text-muted hover:text-secondary">
                                      Cancelar
                                    </button>
                                  </div>
                                </div>
                              )}
                            </div>

                            <div className="flex items-center justify-between pt-3 border-t border-border">
                              <span className="text-xs font-black uppercase text-secondary">Total acordado</span>
                              <span className={`text-lg font-mono font-black ${linha.total < 0 ? 'text-danger' : 'text-primary'}`}>{linha.total.toFixed(2)}€</span>
                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        <div className="bg-page/80 p-5 text-[10px] uppercase font-black tracking-widest text-muted flex justify-between items-center border-t border-border">
          <span>Total: {linhasFiltradas.length} {linhasFiltradas.length === 1 ? 'Professor' : 'Professores'}</span>
        </div>
      </div>
    </>
  );
}
