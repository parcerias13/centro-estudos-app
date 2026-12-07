'use client';

import { obterFeriasMes, obterPagamentosFerias, totaisFerias } from '@/lib/ferias';
import { useState, useEffect, useCallback, useRef } from 'react';
import Link from 'next/link';
import { supabase } from '@/lib/supabase';
import { garantirMesGerado } from '@/lib/mensalidades';
import { getHojeLisboa } from '@/lib/dataLisboa';
import { obterCustosDoMes, mesParaData, ultimoDiaDoMes } from '@/lib/custos';
import { obterRemuneracaoDoMes } from '@/lib/remuneracaoProfessores';
import { obterReceitaExplicacoesDoMes } from '@/lib/receitaExplicacoes';
import { ArrowLeft, Activity, RefreshCw, Loader2, ChevronLeft, ChevronRight } from 'lucide-react';
import { startOfMonth, addMonths, format } from 'date-fns';
import { pt } from 'date-fns/locale';

export default function AdminStats() {
  const [loading, setLoading] = useState(true);
  const [currentMonth, setCurrentMonth] = useState(() => {
    const [anoInicial, mesInicial] = getHojeLisboa().split('-').map(Number);
    return startOfMonth(new Date(anoInicial, mesInicial - 1, 1));
  });
  const [stats, setStats] = useState<any>({
    accumulatedRevenue: 0,
    projectedRevenue: 0,
    totalDespesasMes: 0,
    lucroLiquido: 0,
    margemPct: 0,
    despesasFixas: 0,
    despesasVariaveis: 0,
    totalExplicacoesMes: 0,
    mensalidadesRegistadas: true,
    totalPagoMensalidades: 0,
    totalExtrasMes: 0,
    receitaExplicacoesPago: 0,
    totalPagoJoias: 0,
    totalPagoFerias: 0,
  });

  const ano = currentMonth.getFullYear();
  const mes = currentMonth.getMonth() + 1;
  const mesStr = `${ano}-${String(mes).padStart(2, '0')}`;

  // "Hoje" e os limites do mês sempre por getHojeLisboa()/aritmética pura —
  // nunca new Date() local (o fuso do browser do aluno/admin pode não ser
  // Europe/Lisbon).
  const mesAtualLisboa = getHojeLisboa().slice(0, 7);
  const isMesAtual = mesStr === mesAtualLisboa;

  // Guarda contra chamadas sobrepostas (mesmo padrão de isFetchingRef/fetchPendingRef
  // já usado em Pagamentos/Explicações): esta página passou a ter navegação por mês,
  // e cliques rápidos nas setas disparariam processStats várias vezes em simultâneo.
  const isFetchingRef = useRef(false);
  const fetchPendingRef = useRef(false);

  const processStats = useCallback(async () => {
    if (isFetchingRef.current) {
      fetchPendingRef.current = true;
      return;
    }
    isFetchingRef.current = true;
    setLoading(true);
    try {
      const diaAtual = Number(getHojeLisboa().slice(8, 10));
      const fimMesStrCalc = ultimoDiaDoMes(mesStr);
      const totalDiasMes = Number(fimMesStrCalc.slice(8, 10));

      // Janela de consumos/explicações: mesmas strings YYYY-MM-DD usadas na página de Gestão
      const inicioMesStr = mesParaData(mesStr);
      const fimMesStr = fimMesStrCalc;

      const { data: { user } } = await supabase.auth.getUser();
      const centro_id = user?.app_metadata?.centro_id;
      if (!centro_id) throw new Error('Não foi possível identificar o centro.');

      const [
        { data: extras },
        mensalidadesMes,
        remuneracaoProfessores,
        custosDoMes,
        receitaExplicacoes,
        { data: joiasMes },
        feriasMes,
        pagamentosFerias,
      ] = await Promise.all([
        supabase.from('consumos_diarios').select('preco_aplicado').gte('data_consumo', inicioMesStr).lte('data_consumo', fimMesStr),
        // Só gera linhas em falta para o mês corrente real (mesma função partilhada
        // usada em /admin/pagamentos). Para qualquer outro mês, gerar seria fabricar
        // um "histórico" com a mensalidade_base de HOJE, que nunca existiu de facto —
        // faz-se só leitura direta, sem escrever nada.
        isMesAtual
          ? garantirMesGerado(centro_id, ano, mes)
          : supabase.from('mensalidades').select('valor_esperado, valor_pago, pago').eq('ano', ano).eq('mes', mes).then((r) => r.data || []),
        // Custo dos professores do mês (salário + sessões/dias variáveis + ajustes) —
        // mesma função partilhada com /admin/pagamentos → A Pagar, para os dois
        // nunca mostrarem números diferentes. Um professor de salário conta aqui
        // mesmo sem nenhuma sessão nesse mês.
        obterRemuneracaoDoMes(centro_id, ano, mes),
        // Fixos ativos no mês + variáveis do mês — mesma função que a secção
        // "Custos" de Gestão, para os números nunca divergirem.
        obterCustosDoMes(centro_id, mesStr),
        // O que as famílias pagam pelas explicações — mesma função partilhada
        // com /admin/pagamentos (aba Mensalidades), para os dois nunca
        // mostrarem números diferentes.
        obterReceitaExplicacoesDoMes(centro_id, ano, mes),
        // Jóias de inscrição do mês (entram na receita; só a direção as lê).
        supabase.from('joias').select('valor, pago, valor_pago').eq('centro_id', centro_id).eq('ano', ano).eq('mes', mes),
        // Férias do mês (ferias_mes_centro) e o que está pago — mesma fonte que Pagamentos.
        obterFeriasMes(ano, mes),
        obterPagamentosFerias(ano, mes),
      ]);

      // --- RECEITA ---
      // Mensalidades: passou a vir da tabela `mensalidades` (estado real de pagamento por aluno/mês)
      // em vez de assumir que a mensalidade_base de todos os alunos entra sempre.
      const mensalidadesRegistadas = (mensalidadesMes?.length || 0) > 0;
      const totalEsperadoMensalidades = mensalidadesMes?.reduce((acc, m) => acc + (Number(m.valor_esperado) || 0), 0) || 0;
      const totalPagoMensalidades = mensalidadesMes?.reduce((acc, m) => acc + (m.pago ? (Number(m.valor_pago) || 0) : 0), 0) || 0;
      const totalExtrasMes = extras?.reduce((acc, curr) => acc + (Number(curr.preco_aplicado) || 0), 0) || 0;
      // O que as famílias pagam pelas explicações entra na receita — o custo
      // do professor por as dar já está em remuneracaoProfessores (despesas).
      const receitaExplicacoesPago = receitaExplicacoes.totalPago;
      const totalEsperadoJoias = joiasMes?.reduce((acc, j) => acc + (Number(j.valor) || 0), 0) || 0;
      const totalPagoJoias = joiasMes?.reduce((acc, j) => acc + (j.pago ? (Number(j.valor_pago ?? j.valor) || 0) : 0), 0) || 0;
      const { esperado: totalEsperadoFerias, pago: totalPagoFerias } = totaisFerias(feriasMes, pagamentosFerias);
      const accumulatedRevenue = totalPagoMensalidades + totalExtrasMes + receitaExplicacoesPago + totalPagoJoias + totalPagoFerias;
      // Mês já terminado: nada a extrapolar, a Projeção iguala a Receita Real.
      // Só o mês corrente continua a projetar a partir da média diária de extras.
      const mediaExtrasDiaria = totalExtrasMes / diaAtual;
      const projectedRevenue = isMesAtual
        ? totalEsperadoMensalidades + (mediaExtrasDiaria * totalDiasMes) + receitaExplicacoes.totalEsperado + totalEsperadoJoias + totalEsperadoFerias
        : accumulatedRevenue;

      // --- DESPESAS DO MÊS ---
      // Remuneração de professores (salário dos de salário + sessões/dias dos
      // variáveis + ajustes) entra no total de despesas (dinheiro real a sair),
      // mas fica à parte de despesasFixas/despesasVariaveis para o aviso de
      // integridade abaixo continuar válido (compara as três parcelas, não só duas).
      const totalExplicacoesMes = remuneracaoProfessores.totalGeral;
      const despesasFixas = custosDoMes.totalFixos;
      const despesasVariaveis = custosDoMes.totalVariaveis;
      const totalDespesasBase = custosDoMes.totalGeral;
      const totalDespesasMes = totalDespesasBase + totalExplicacoesMes;

      // --- LUCRO ---
      const lucroLiquido = accumulatedRevenue - totalDespesasMes;
      const margemPct = accumulatedRevenue > 0 ? (lucroLiquido / accumulatedRevenue) * 100 : 0;

      setStats({
        accumulatedRevenue,
        projectedRevenue,
        totalDespesasMes,
        lucroLiquido,
        margemPct,
        despesasFixas,
        despesasVariaveis,
        totalExplicacoesMes,
        mensalidadesRegistadas,
        totalPagoMensalidades,
        totalExtrasMes,
        receitaExplicacoesPago,
        totalPagoJoias,
        totalPagoFerias,
      });
    } catch (err) {
      console.error("Erro BI:", err);
    } finally {
      setLoading(false);
      isFetchingRef.current = false;
      if (fetchPendingRef.current) {
        fetchPendingRef.current = false;
        processStats();
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ano, mes, isMesAtual]);

  useEffect(() => { processStats(); }, [processStats]);

  if (loading) return <div className="min-h-screen bg-page flex items-center justify-center"><Loader2 className="animate-spin text-accent" size={32} /></div>;

  const lucroPositivo = stats.lucroLiquido >= 0;
  const semDadosMensalidades = !isMesAtual && !stats.mensalidadesRegistadas;
  const integridadeOk = Math.abs((stats.despesasFixas + stats.despesasVariaveis + stats.totalExplicacoesMes) - stats.totalDespesasMes) < 0.005;
  // Só para a barra (visual): parte de despesas vs. parte de lucro
  const baseBarra = stats.totalDespesasMes + Math.max(stats.lucroLiquido, 0);
  const despesasBarraPct = baseBarra > 0 ? (stats.totalDespesasMes / baseBarra) * 100 : 0;

  return (
    <main className="min-h-screen bg-page text-primary p-6 md:p-8 max-w-7xl mx-auto font-sans">
      <header className="flex flex-col md:flex-row justify-between items-start md:items-center gap-6 mb-12">
        <div className="flex items-center gap-5">
          <Link href="/admin" className="p-4 bg-surface border border-border rounded-2xl hover:bg-raised transition-all">
            <ArrowLeft size={20} className="text-secondary" />
          </Link>
          <div>
            <h1 className="text-4xl font-black italic uppercase tracking-tighter flex items-center gap-3">
               <Activity size={32} className="text-accent" /> Performance BI
            </h1>
            <p className="text-muted text-[10px] font-black uppercase tracking-widest mt-1">Analytics: Financeiro do Mês</p>
          </div>
        </div>
        <div className="flex items-center gap-3">
          {/* SELETOR DE MÊS */}
          <div className="flex items-center bg-surface border border-border rounded-2xl overflow-hidden p-1 shadow-xl">
            <button onClick={() => setCurrentMonth((prev) => addMonths(prev, -1))} aria-label="Mês anterior" className="p-2 hover:bg-raised text-secondary hover:text-primary transition-all">
              <ChevronLeft size={20} />
            </button>
            <div className="px-4 py-1 text-center min-w-40" data-mes-selecionado={mesStr}>
              <p className="text-sm font-black text-primary capitalize">
                {format(currentMonth, 'MMMM yyyy', { locale: pt })}
              </p>
            </div>
            <button
              onClick={() => setCurrentMonth((prev) => addMonths(prev, 1))}
              disabled={isMesAtual}
              aria-label="Mês seguinte"
              className="p-2 hover:bg-raised text-secondary hover:text-primary transition-all disabled:opacity-30 disabled:hover:bg-transparent disabled:cursor-not-allowed"
            >
              <ChevronRight size={20} />
            </button>
          </div>
          <button onClick={processStats} className="p-4 bg-surface rounded-2xl border border-border text-accent hover:scale-105 transition-all">
              <RefreshCw size={20} />
          </button>
        </div>
      </header>

      {/* PAINEL FINANCEIRO DO MÊS */}
      <div className={`bg-surface border border-border rounded-3xl border-l-[3px] p-12 ${lucroPositivo ? 'border-l-success' : 'border-l-danger'}`}>

        {/* 1. FILA DO TOPO */}
        <div className="flex justify-between items-start gap-8">
          <div>
            <p className="text-sm font-black uppercase tracking-widest text-secondary">Lucro Líquido do Mês</p>
            <p className={`text-5xl font-black tabular-nums tracking-tighter mt-2 ${lucroPositivo ? 'text-success' : 'text-danger'}`}>{stats.lucroLiquido.toFixed(2)}€</p>
            <p className="text-secondary mt-2">
              Margem de <span className={`font-bold ${lucroPositivo ? 'text-success' : 'text-danger'}`}>{stats.margemPct.toFixed(1)}%</span>
            </p>
          </div>
          <div className="text-right shrink-0">
            <p className="text-[10px] font-black uppercase tracking-widest text-muted">
              {isMesAtual ? 'Projeção (Forecast)' : 'Total do Mês'}
            </p>
            <p className="text-xl font-black text-primary mt-1">{stats.projectedRevenue.toFixed(0)}€</p>
            {semDadosMensalidades && (
              <p className="text-[9px] text-warning font-bold uppercase mt-1">Sem mensalidades registadas</p>
            )}
          </div>
        </div>

        {/* 2. FILA FINA SOBRE A BARRA */}
        <div className="flex justify-between text-sm text-secondary mt-10">
          <span>Despesas <span className="font-bold">{stats.totalDespesasMes.toFixed(2)}€</span></span>
          <span>Lucro <span className="font-bold">{stats.lucroLiquido.toFixed(2)}€</span></span>
        </div>

        {/* 3. BARRA FINA */}
        <div className="w-full h-2.5 rounded-full overflow-hidden bg-page mt-2 flex">
          <div className="h-full bg-warning" style={{ width: `${despesasBarraPct}%` }} />
          <div className="h-full bg-success" style={{ width: `${100 - despesasBarraPct}%` }} />
        </div>

        {/* 4. LEGENDA SOB A BARRA */}
        <p className="text-[11px] text-muted uppercase mt-2">Receita Real — {stats.accumulatedRevenue.toFixed(2)}€</p>

        {/* 5. DIVISÓRIA + 2 BLOCOS */}
        <div className="border-t border-border mt-10 pt-7 grid grid-cols-1 md:grid-cols-2 gap-8">
          <div>
            <p className="text-[10px] font-black uppercase tracking-widest text-muted mb-2">Receita Real</p>
            <p className="text-2xl font-black text-primary tracking-tighter">{stats.accumulatedRevenue.toFixed(2)}€</p>
            <p className="text-sm font-bold text-muted mt-2">Mensalidades: {stats.totalPagoMensalidades.toFixed(2)}€ · Extras: {stats.totalExtrasMes.toFixed(2)}€ · Explicações: {stats.receitaExplicacoesPago.toFixed(2)}€ · Jóias: {stats.totalPagoJoias.toFixed(2)}€ · Férias: {stats.totalPagoFerias.toFixed(2)}€</p>
            {semDadosMensalidades && (
              <p className="text-xs text-warning font-bold uppercase mt-1">Sem mensalidades registadas para este mês</p>
            )}
          </div>
          <div>
            <p className="text-[10px] font-black uppercase tracking-widest text-muted mb-2">Despesas Totais</p>
            <p className="text-2xl font-black text-primary tracking-tighter">{stats.totalDespesasMes.toFixed(2)}€</p>
            <p className="text-sm font-bold text-muted mt-2">Fixas: {stats.despesasFixas.toFixed(2)}€ · Variáveis: {stats.despesasVariaveis.toFixed(2)}€ · Professores: {stats.totalExplicacoesMes.toFixed(2)}€</p>
            {!integridadeOk && (
              <p className="text-xs text-danger font-bold uppercase mt-1">Soma não bate com o total</p>
            )}
          </div>
        </div>
      </div>
    </main>
  );
}
