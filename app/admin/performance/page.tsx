'use client';

import { obterFeriasMes, obterPagamentosFerias, totaisFerias } from '@/lib/ferias';
import { useGuardaPedidos } from '@/lib/guardaPedidos';
import { useState, useEffect, useCallback } from 'react';
import { supabase } from '@/lib/supabase';
import { formatarMoeda } from '@/lib/moeda';
import { garantirMesGerado } from '@/lib/mensalidades';
import { getHojeLisboa } from '@/lib/dataLisboa';
import { obterCustosDoMes, mesParaData, ultimoDiaDoMes } from '@/lib/custos';
import { obterRemuneracaoDoMes } from '@/lib/remuneracaoProfessores';
import { obterReceitaExplicacoesDoMes } from '@/lib/receitaExplicacoes';
import { RefreshCw, Loader2, ChevronLeft, ChevronRight } from 'lucide-react';
import { startOfMonth, addMonths, format } from 'date-fns';
import { pt } from 'date-fns/locale';
import { mesDeAno } from '@/lib/formatoDatas';

// «12,5 %» — vírgula decimal, sem tocar no que se calcula.
function formatarPercentagem(v: number): string {
  return `${(Number.isFinite(v) ? v : 0).toFixed(1).replace('.', ',')} %`;
}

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
  const guarda = useGuardaPedidos();

  const processStats = useCallback(async () => {
    const idPedido = guarda.novo();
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

      if (!guarda.eAtual(idPedido)) return;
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
      if (guarda.eAtual(idPedido)) setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ano, mes, isMesAtual]);

  // Carregamento de dados ao mudar de mês: o setLoading(true) inicial é o spinner.
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { processStats(); }, [processStats]);

  if (loading) return <div className="min-h-screen bg-page flex items-center justify-center"><Loader2 className="animate-spin text-accent" size={32} aria-label="A carregar" /></div>;

  const lucroPositivo = stats.lucroLiquido >= 0;
  const semDadosMensalidades = !isMesAtual && !stats.mensalidadesRegistadas;
  const integridadeOk = Math.abs((stats.despesasFixas + stats.despesasVariaveis + stats.totalExplicacoesMes) - stats.totalDespesasMes) < 0.005;
  // Só para a barra (visual): parte de despesas vs. parte de lucro
  const baseBarra = stats.totalDespesasMes + Math.max(stats.lucroLiquido, 0);
  const despesasBarraPct = baseBarra > 0 ? (stats.totalDespesasMes / baseBarra) * 100 : 0;
  const nomeMes = format(currentMonth, "MMMM 'de' yyyy", { locale: pt });

  const linhasReceita: [string, number][] = [
    ['Mensalidades', stats.totalPagoMensalidades],
    ['Extras', stats.totalExtrasMes],
    ['Explicações', stats.receitaExplicacoesPago],
    ['Jóias', stats.totalPagoJoias],
    ['Férias', stats.totalPagoFerias],
  ];
  const linhasDespesa: [string, number][] = [
    ['Fixas', stats.despesasFixas],
    ['Variáveis', stats.despesasVariaveis],
    ['Professores', stats.totalExplicacoesMes],
  ];

  return (
    <main className="min-h-screen bg-page text-primary p-5 md:px-12 md:py-10 max-w-7xl mx-auto font-sans">
      <header className="flex flex-col md:flex-row justify-between items-start md:items-end gap-4 mb-8">
        <div>
          <h1 className="font-serif font-semibold text-[30px] md:text-4xl tracking-[-0.015em] leading-[1.1]">Performance</h1>
          <p className="text-secondary text-sm mt-1.5">
            <span className="inline-block first-letter:uppercase" data-mes-selecionado={mesStr}>{nomeMes}</span> · {isMesAtual ? 'valores até hoje' : 'mês fechado'}
          </p>
        </div>
        <div className="flex items-center gap-3">
          {/* SELETOR DE MÊS */}
          <div className="flex items-center bg-surface border border-field-border rounded-lg overflow-hidden">
            <button onClick={() => setCurrentMonth((prev) => addMonths(prev, -1))} aria-label="Mês anterior" className="min-h-11 min-w-11 flex items-center justify-center hover:bg-raised text-secondary hover:text-primary transition-colors duration-150">
              <ChevronLeft size={20} aria-hidden="true" />
            </button>
            <p className="px-3 text-sm font-medium text-primary first-letter:uppercase min-w-36 text-center">
              {mesDeAno(currentMonth.getFullYear(), currentMonth.getMonth() + 1)}
            </p>
            <button
              onClick={() => setCurrentMonth((prev) => addMonths(prev, 1))}
              disabled={isMesAtual}
              aria-label="Mês seguinte"
              className="min-h-11 min-w-11 flex items-center justify-center hover:bg-raised text-secondary hover:text-primary transition-colors duration-150 disabled:opacity-40 disabled:hover:bg-transparent disabled:cursor-not-allowed"
            >
              <ChevronRight size={20} aria-hidden="true" />
            </button>
          </div>
          <button onClick={processStats} aria-label="Atualizar valores" className="min-h-11 min-w-11 flex items-center justify-center bg-surface rounded-lg border border-field-border text-secondary hover:bg-raised transition-colors duration-150">
            <RefreshCw size={18} aria-hidden="true" />
          </button>
        </div>
      </header>

      <section aria-label="Resumo financeiro do mês" className="bg-surface border border-border rounded-[10px]">
        <div className="p-5 md:p-8">
          <div className="flex flex-col sm:flex-row justify-between items-start gap-4 sm:gap-8">
            <div>
              <p className="text-[13px] text-secondary">Lucro líquido do mês</p>
              <p className={`serif-caderno text-[40px] md:text-[52px] leading-none tabular-nums mt-2 ${lucroPositivo ? 'text-accent' : 'text-danger'}`}>{formatarMoeda(stats.lucroLiquido)}</p>
              <p className="text-sm text-secondary mt-2">Margem de {formatarPercentagem(stats.margemPct)}</p>
            </div>
            <div className="sm:text-right shrink-0">
              <p className="text-[13px] text-secondary">{isMesAtual ? 'Projeção até ao fim do mês' : 'Total do mês'}</p>
              <p className="text-xl font-semibold tabular-nums mt-1">{formatarMoeda(stats.projectedRevenue)}</p>
              {semDadosMensalidades && (
                <p className="text-[13px] text-warning mt-1">Sem mensalidades registadas</p>
              )}
            </div>
          </div>

          <div className="flex justify-between text-sm text-secondary mt-8">
            <span>Despesas <span className="font-semibold text-primary tabular-nums">{formatarMoeda(stats.totalDespesasMes)}</span></span>
            <span>Lucro <span className="font-semibold text-primary tabular-nums">{formatarMoeda(stats.lucroLiquido)}</span></span>
          </div>
          <div className="w-full h-2.5 rounded-full overflow-hidden bg-raised mt-2 flex" role="img" aria-label={`Despesas ${Math.round(despesasBarraPct)}% e lucro ${Math.round(100 - despesasBarraPct)}% da receita`}>
            <div className="h-full bg-warning" style={{ width: `${despesasBarraPct}%` }} />
            <div className="h-full bg-success" style={{ width: `${100 - despesasBarraPct}%` }} />
          </div>
          <p className="text-[13px] text-secondary mt-2">Receita real: {formatarMoeda(stats.accumulatedRevenue)}</p>
        </div>

        <div className="border-t border-border grid grid-cols-1 md:grid-cols-2 md:divide-x divide-divider">
          <div className="p-5 md:p-8 border-b md:border-b-0 border-divider">
            <h2 className="font-serif font-semibold text-[18px]">Receita real</h2>
            <p className="text-2xl font-semibold tabular-nums mt-1">{formatarMoeda(stats.accumulatedRevenue)}</p>
            <ul className="mt-3 divide-y divide-divider">
              {linhasReceita.map(([rotulo, valor]) => (
                <li key={rotulo} data-testid={`perf-${rotulo.toLowerCase().replace('á','a').replace('é','e').replace('í','i').replace('ó','o').replace('ç','c').replace('õ','o')}`} className="flex justify-between gap-4 py-2 text-sm">
                  <span className="text-secondary">{rotulo}</span>
                  <span className="tabular-nums">{formatarMoeda(valor)}</span>
                </li>
              ))}
            </ul>
            {semDadosMensalidades && (
              <p className="text-[13px] text-warning mt-2">Sem mensalidades registadas para este mês.</p>
            )}
          </div>
          <div className="p-5 md:p-8">
            <h2 className="font-serif font-semibold text-[18px]">Despesas totais</h2>
            <p className="text-2xl font-semibold tabular-nums mt-1">{formatarMoeda(stats.totalDespesasMes)}</p>
            <ul className="mt-3 divide-y divide-divider">
              {linhasDespesa.map(([rotulo, valor]) => (
                <li key={rotulo} data-testid={`perf-${rotulo.toLowerCase().replace('á','a').replace('é','e').replace('í','i').replace('ó','o').replace('ç','c').replace('õ','o')}`} className="flex justify-between gap-4 py-2 text-sm">
                  <span className="text-secondary">{rotulo}</span>
                  <span className="tabular-nums">{formatarMoeda(valor)}</span>
                </li>
              ))}
            </ul>
            {!integridadeOk && (
              <p className="text-[13px] text-danger mt-2">Soma não bate com o total.</p>
            )}
          </div>
        </div>
      </section>
    </main>
  );
}
