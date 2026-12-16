'use client';

import { useState, useEffect, useCallback, Suspense } from 'react';
import { useGuardaPedidos } from '@/lib/guardaPedidos';
import { supabase } from '@/lib/supabase';
import { useSearchParams } from 'next/navigation';
import Link from 'next/link';
import {
  ArrowLeft, Loader2, Calendar,
  Utensils, Printer, CheckCircle2, DollarSign, AlertTriangle
} from 'lucide-react';
import { obterFeriasMes } from '@/lib/ferias';
import { calcularResumoExtrato, intervaloDoMesExtrato } from '@/lib/extrato';
import { valorMensalidadeDoMes } from '@/lib/ajusteMensalidade';
import { useBloqueioProfessor } from '@/lib/bloqueioProfessor';
import { formatarMoeda } from '@/lib/moeda';

function ExtratoDetalhadoContent() {
  const bloqueadoParaProfessor = useBloqueioProfessor();
  const searchParams = useSearchParams();
  const studentId = searchParams.get('id');
  const [loading, setLoading] = useState(true);
  const [student, setStudent] = useState<any>(null);
  const [mes, setMes] = useState(new Date().getMonth() + 1);
  const [ano, setAno] = useState(new Date().getFullYear());
  const [diasDetalhados, setDiasDetalhados] = useState<any[]>([]);
  const [resumo, setResumo] = useState<any>(null);


  const guarda = useGuardaPedidos();

  const carregarDados = useCallback(async () => {
    if (!studentId) return;
    const idPedido = guarda.novo();
    setLoading(true);

    const { primeiroDiaISO: primeiroDia, ultimoDiaISO: ultimoDia, primeiroDiaData, ultimoDiaData } = intervaloDoMesExtrato(ano, mes);

    // 1. Buscar Aluno (dados pessoais — a mensalidade vive em alunos_faturacao)
    const { data: aluno } = await supabase
      .from('alunos')
      .select('id, nome')
      .eq('id', studentId)
      .single();

    setStudent(aluno);

    const { data: faturacao } = await supabase
      .from('alunos_faturacao')
      .select('mensalidade_base')
      .eq('aluno_id', studentId)
      .maybeSingle();
    // O valor do MÊS: a linha de mensalidades desse mês (pode ter sido ajustada
    // pela direção); só sem linha é que conta o valor da ficha.
    const { data: linhaMes } = await supabase
      .from('mensalidades')
      .select('valor_esperado')
      .eq('aluno_id', studentId)
      .eq('ano', ano)
      .eq('mes', mes)
      .maybeSingle();
    const mensalidadeBase = valorMensalidadeDoMes(linhaMes, faturacao?.mensalidade_base);

    // 2. Buscar Presenças (apenas para assiduidade), Extras e Explicações dadas do Mês
    const [{ data: presencas }, { data: extras }, { data: explicacoesData }] = await Promise.all([
      supabase.from('diario_bordo')
        .select('*')
        .eq('aluno_id', studentId)
        .gte('entrada', primeiroDia)
        .lte('entrada', ultimoDia),
      supabase.from('consumos_diarios')
        .select('*, servicos(nome)')
        .eq('aluno_id', studentId)
        .gte('data_consumo', primeiroDiaData)
        .lte('data_consumo', ultimoDiaData),
      supabase.from('explicacoes_alunos')
        .select('valor_cobrado_familia, explicacoes!inner(data, dado, subjects(name), staff(name))')
        .eq('aluno_id', studentId)
        .eq('explicacoes.dado', true)
        .gte('explicacoes.data', primeiroDiaData)
        .lte('explicacoes.data', ultimoDiaData)
    ]);

    // Jóia de inscrição deste mês (soma, se houver mais de uma).
    const { data: joiasMes } = await supabase
      .from('joias')
      .select('valor')
      .eq('aluno_id', studentId)
      .eq('ano', ano)
      .eq('mes', mes);
    const valorJoia = (joiasMes || []).reduce((acc, j) => acc + (Number(j.valor) || 0), 0);

    // Férias do mês deste aluno (ferias_mes_centro — direção e secretaria).
    let ferias = { dias: 0, valor: 0 };
    let feriasErro = false;
    try {
      const f = (await obterFeriasMes(ano, mes))[studentId];
      if (f) ferias = { dias: f.dias, valor: f.valor };
    } catch {
      feriasErro = true;
    }

    // Outro mês foi escolhido entretanto: esta resposta já não interessa.
    if (!guarda.eAtual(idPedido)) return;

    // 3. MOTOR DE CÁLCULO (lib/extrato.ts — partilhado com a exportação de faturação)
    const { mensalidadeFixa, totalExtras, totalExplicacoes, explicacoesSemPreco, totalGeral, totalJoia, totalFerias } =
      calcularResumoExtrato(mensalidadeBase, extras || [], explicacoesData || [], valorJoia, ferias.valor);
    const datasUnicas = new Set(presencas?.map(p => p.entrada.split('T')[0]));
    const totalSessoes = datasUnicas.size;

    // 4. AGRUPAMENTO DIÁRIO PARA O HISTÓRICO
    const mapaDias: Record<string, any> = {};

    presencas?.forEach(p => {
      const d = p.entrada.split('T')[0];
      if (!mapaDias[d]) mapaDias[d] = { data: d, presenca: true, extras: [], explicacoes: [] };
      else mapaDias[d].presenca = true;
    });

    extras?.forEach(e => {
      const d = e.data_consumo;
      if (!mapaDias[d]) mapaDias[d] = { data: d, presenca: false, extras: [], explicacoes: [] };
      mapaDias[d].extras.push(e);
    });

    explicacoesData?.forEach((ea: any) => {
      const exp = Array.isArray(ea.explicacoes) ? ea.explicacoes[0] : ea.explicacoes;
      const d = exp.data;
      if (!mapaDias[d]) mapaDias[d] = { data: d, presenca: false, extras: [], explicacoes: [] };
      mapaDias[d].explicacoes.push({
        disciplina: exp.subjects?.name || 'Sem disciplina',
        professor: exp.staff?.name || '—',
        valor: ea.valor_cobrado_familia,
      });
    });

    const listagem = Object.values(mapaDias).sort((a, b) => b.data.localeCompare(a.data));
    setDiasDetalhados(listagem);

    setResumo({
      totalSessoes,
      mensalidadeFixa,
      totalExtras,
      totalExplicacoes,
      explicacoesSemPreco,
      totalGeral,
      totalJoia,
      totalFerias,
      diasFerias: ferias.dias,
      feriasErro,
      temJoia: (joiasMes || []).length > 0,
    });

    setLoading(false);
  }, [supabase, studentId, mes, ano, guarda]);

  useEffect(() => { carregarDados(); }, [carregarDados]);

  if (bloqueadoParaProfessor || loading) return <div className="min-h-screen bg-page flex items-center justify-center"><Loader2 className="animate-spin text-accent" size={40} /></div>;

  return (
    <main className="min-h-screen bg-page p-4 md:p-8 text-primary">
      <div className="max-w-4xl mx-auto">
        <header className="mb-8 flex justify-between items-center no-print">
          <Link href="/admin/alunos" className="flex items-center gap-2 text-secondary hover:text-primary transition-colors">
            <ArrowLeft size={20} /> <span className="font-normal text-[13px]">Voltar</span>
          </Link>
          <div className="flex gap-4">
            <select value={mes} onChange={e => setMes(Number(e.target.value))} className="bg-surface border border-field-border p-2 rounded-lg text-xs font-semibold focus:border-accent">
              {Array.from({length: 12}, (_, i) => <option key={i+1} value={i+1}>{new Date(0, i).toLocaleString('pt-PT', {month: 'long'})}</option>)}
            </select>
            <button onClick={() => window.print()} className="bg-accent hover:bg-accent-hover text-on-accent p-3 rounded-lg transition-colors duration-150"><Printer size={20} /></button>
          </div>
        </header>

        {/* CARTÃO DE RESUMO FINANCEIRO - MODELO FIXO */}
        <section className="bg-surface border border-border rounded-[10px] p-8 mb-8 relative overflow-hidden">
          <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-6 relative z-10">
            <div>
              <p className="text-accent font-normal text-[13px] mb-1">Dossier de faturação</p>
              <h1 className="font-serif font-semibold text-[30px] md:text-4xl tracking-[-0.015em] leading-[1.1]">{student?.nome}</h1>
              <p className="text-[13px] text-secondary font-normal mt-1">Regime de mensalidade acordada</p>
            </div>
            <div className="text-right">
              <p className="text-[13px] text-secondary font-normal mb-1">Total do mês</p>
              <p className="text-5xl font-semibold text-primary">{formatarMoeda(resumo.totalGeral)}</p>
            </div>
          </div>
          
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mt-8 pt-8 border-t border-border/50">
            <div>
              <p className="text-[13px] text-secondary font-normal mb-1">Mensalidade base</p>
              <p className="tabular-nums font-semibold text-lg text-primary">{formatarMoeda(resumo.mensalidadeFixa)}</p>
            </div>
            {resumo.temJoia && (
              <div>
                <p className="text-[13px] text-secondary font-normal mb-1">Jóia de inscrição</p>
                <p data-testid="extrato-joia" className="tabular-nums font-semibold text-lg text-primary">+{formatarMoeda(resumo.totalJoia)}</p>
              </div>
            )}
            {resumo.diasFerias > 0 && (
              <div>
                <p className="text-[13px] text-secondary font-normal mb-1">Férias · {resumo.diasFerias} {resumo.diasFerias === 1 ? 'dia extra' : 'dias extra'}</p>
                <p data-testid="extrato-ferias" className="tabular-nums font-semibold text-lg text-primary">+{formatarMoeda(resumo.totalFerias)}</p>
              </div>
            )}
            {resumo.feriasErro && (
              <p role="alert" className="col-span-full text-xs text-warning font-semibold flex items-center gap-1">
                <AlertTriangle size={11} /> Não foi possível carregar as férias deste mês; o total pode estar incompleto.
              </p>
            )}
            <div>
              <p className="text-[13px] text-warning font-normal mb-1">Total extras</p>
              <p className="tabular-nums font-semibold text-lg text-warning">+{formatarMoeda(resumo.totalExtras)}</p>
            </div>
            <div>
              <p className="text-[13px] text-accent font-normal mb-1">Explicações</p>
              <p className="tabular-nums font-semibold text-lg text-accent">+{formatarMoeda(resumo.totalExplicacoes)}</p>
              {resumo.explicacoesSemPreco > 0 && (
                <p className="text-xs text-warning font-semibold mt-1 flex items-center gap-1">
                  <AlertTriangle size={11} />
                  Preço não definido — {resumo.explicacoesSemPreco} {resumo.explicacoesSemPreco === 1 ? 'sessão' : 'sessões'} sem valor
                </p>
              )}
            </div>
            <div className="text-right">
              <p className="text-[13px] text-secondary font-normal mb-1">Assiduidade</p>
              <p className="tabular-nums font-semibold text-lg text-secondary">{resumo.totalSessoes} Dias</p>
            </div>
          </div>
        </section>

        {/* DETALHE DIÁRIO (AUDIT TRAIL) */}
        <section className="space-y-4">
          <h3 className="text-[13px] font-normal text-secondary ml-4">Histórico de presenças e consumos</h3>
          {diasDetalhados.length > 0 ? diasDetalhados.map((dia) => (
            <div key={dia.data} className="bg-surface border border-border p-5 rounded-[10px] flex flex-col md:flex-row md:items-center justify-between gap-4 transition-hover hover:border-border">
              <div className="flex items-center gap-4">
                <div className="bg-raised px-4 py-2 rounded-[10px] text-center min-w-[60px]">
                  <p className="text-[13px] font-normal text-secondary">{new Date(dia.data).toLocaleString('pt-PT', { weekday: 'short' })}</p>
                  <p className="font-semibold text-lg">{new Date(dia.data).getDate()}</p>
                </div>
                <div>
                  {dia.presenca && (
                    <div className="flex items-center gap-2 text-success font-semibold text-sm">
                      <CheckCircle2 size={14} /> Aluno presente no centro
                    </div>
                  )}
                  {(dia.extras.length > 0 || dia.explicacoes.length > 0) && (
                    <div className="flex flex-wrap gap-2 mt-1">
                      {dia.extras.map((e: any, i: number) => (
                        <span key={`extra-${i}`} className="text-xs bg-warning-bg text-warning border border-warning/20 px-2 py-0.5 rounded-md font-medium">
                          {e.servicos?.nome || 'Extra'}: {formatarMoeda(e.preco_aplicado)}
                        </span>
                      ))}
                      {dia.explicacoes.map((ex: any, i: number) => (
                        <span key={`explicacao-${i}`} className="text-xs bg-accent-soft text-accent border border-accent/20 px-2 py-0.5 rounded-md font-medium">
                          Explicação: {ex.disciplina} — Prof. {ex.professor}: {ex.valor != null ? formatarMoeda(ex.valor) : 'Sem preço'}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              </div>
              <div className="text-right tabular-nums font-semibold text-warning">
                {(() => {
                  const temExplicacaoComPreco = dia.explicacoes.some((ex: any) => ex.valor != null);
                  if (dia.extras.length === 0 && !temExplicacaoComPreco) return '—';
                  const totalExtrasDia = dia.extras.reduce((a: any, c: any) => a + (Number(c.preco_aplicado) || 0), 0);
                  const totalExplicacoesDia = dia.explicacoes.reduce((a: any, c: any) => a + (c.valor != null ? Number(c.valor) : 0), 0);
                  return `+${formatarMoeda(totalExtrasDia + totalExplicacoesDia)}`;
                })()}
              </div>
            </div>
          )) : (
            <div className="text-center py-12 bg-surface border border-border rounded-[10px]">
              <p className="text-secondary font-normal text-[13px]">Nenhum registo encontrado para este período</p>
            </div>
          )}
        </section>
      </div>
    </main>
  );
}

export default function ExtratoIndividualPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-page flex items-center justify-center"><Loader2 className="animate-spin text-accent" /></div>}>
      <ExtratoDetalhadoContent />
    </Suspense>
  );
}