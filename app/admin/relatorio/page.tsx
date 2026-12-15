'use client';

import { useState, useEffect, useCallback, Suspense } from 'react';
import { supabase } from '@/lib/supabase';
import { useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { ArrowLeft, Loader2, Clock, BookOpen, Calendar, ShieldAlert, Download } from 'lucide-react';
import { getHojeLisboa } from '@/lib/dataLisboa';
import { calcularMetricasMes, intervaloDoMes } from '@/lib/relatorio';

function RelatorioContent() {
  const searchParams = useSearchParams();
  const studentId = searchParams.get('id');
  const [loading, setLoading] = useState(true);
  const [student, setStudent] = useState<any>(null);
  const [stats, setStats] = useState<any>({ totalVisits: 0, totalHours: 0, topSubject: '-' });
  const [history, setHistory] = useState<any[]>([]);

  const fetchData = useCallback(async () => {
    if (!studentId) return;
    setLoading(true);

    // 1. Dados do Aluno
    const { data: alunoData } = await supabase
      .from('alunos')
      .select('id, nome, saida_autorizada')
      .eq('id', studentId)
      .single();
    setStudent(alunoData);

    // Mês atual sempre via getHojeLisboa() — nunca new Date() local.
    const [anoAtual, mesAtual] = getHojeLisboa().split('-').map(Number);

    // 2. Histórico do mês para a Linha do Tempo (mesmo intervalo da lib).
    const { inicioISO, fimISO } = intervaloDoMes(anoAtual, mesAtual);
    const { data: entries } = await supabase
      .from('diario_bordo')
      .select('*')
      .eq('aluno_id', studentId)
      .gte('entrada', inicioISO)
      .lte('entrada', fimISO)
      .order('entrada', { ascending: false });

    if (entries) setHistory(entries);

    // 3. Métricas do mês — mesmo cálculo que o envio em lote usa, para os
    // números nunca divergirem.
    const metricas = await calcularMetricasMes(supabase, studentId, anoAtual, mesAtual);
    setStats({
      totalVisits: metricas.totalSessoes,
      totalHours: metricas.totalHoras,
      topSubject: metricas.disciplinaPrincipal,
    });

    setLoading(false);
  }, [studentId]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  if (!studentId) {
    return (
      <main className="min-h-screen bg-page p-5 md:px-12 md:py-10 text-primary">
        <h1 className="font-serif font-semibold text-[30px] md:text-4xl tracking-[-0.015em] leading-[1.1]">Relatório do aluno</h1>
        <p className="text-secondary text-sm mt-1.5 mb-8">Escolhe um aluno para ver o resumo do mês.</p>
        <div className="bg-surface border border-border rounded-[10px] py-14 px-6 text-center max-w-2xl">
          <p className="text-secondary text-sm">Falta indicar o aluno. Abre o relatório a partir do menu «Mais ações» de um aluno, na lista de alunos.</p>
          <Link href="/admin/alunos" className="inline-flex items-center gap-2 mt-4 min-h-11 px-5 rounded-lg bg-accent hover:bg-accent-hover text-on-accent text-sm font-medium transition-colors duration-150">
            <ArrowLeft size={16} aria-hidden="true" /> Ir para a lista de alunos
          </Link>
        </div>
      </main>
    );
  }
  if (loading) return <div className="min-h-screen bg-page flex items-center justify-center"><Loader2 className="animate-spin text-accent" size={32} aria-label="A carregar" /></div>;
  if (!student) {
    return (
      <main className="min-h-screen bg-page p-5 md:px-12 md:py-10 text-primary">
        <h1 className="font-serif font-semibold text-[30px] md:text-4xl tracking-[-0.015em] leading-[1.1]">Relatório do aluno</h1>
        <div className="bg-surface border border-border rounded-[10px] py-14 px-6 text-center max-w-2xl mt-8">
          <p className="text-secondary text-sm">Aluno não encontrado.</p>
          <Link href="/admin/alunos" className="inline-block mt-3 text-accent text-sm font-medium underline underline-offset-2">Voltar à lista de alunos</Link>
        </div>
      </main>
    );
  }

  const nomeMes = new Date().toLocaleDateString('pt-PT', { month: 'long', year: 'numeric' });
  const hm = (iso: string) => new Date(iso).toLocaleTimeString('pt-PT', { hour: '2-digit', minute: '2-digit' });

  return (
    <main className="min-h-screen bg-page p-5 md:px-12 md:py-10 text-primary">
      <div className="max-w-4xl">
        <header className="mb-8 flex flex-col md:flex-row md:items-end justify-between gap-4">
          <div>
            <h1 className="font-serif font-semibold text-[30px] md:text-4xl tracking-[-0.015em] leading-[1.1] break-words">{student.nome}</h1>
            <p className="text-secondary text-sm mt-1.5">Relatório de {nomeMes}</p>
          </div>
          <p className="text-[13px] flex items-center gap-2 text-secondary">
            <ShieldAlert size={16} aria-hidden="true" className={student.saida_autorizada === true ? 'text-success' : student.saida_autorizada === false ? 'text-warning' : 'text-info'} />
            {student.saida_autorizada === true ? 'Sai sozinho' : student.saida_autorizada === false ? 'Sai só acompanhado' : 'Saída por confirmar'}
          </p>
        </header>

        <section aria-label="Resumo do mês" className="bg-surface border border-border rounded-[10px] grid grid-cols-1 md:grid-cols-3 divide-y md:divide-y-0 md:divide-x divide-divider mb-8">
          <div className="p-5 md:p-6">
            <p className="flex items-center gap-2 text-[13px] text-secondary"><Clock size={16} aria-hidden="true" /> Horas acumuladas</p>
            <p className="serif-caderno text-[38px] leading-none text-accent mt-2 tabular-nums">{stats.totalHours}<span className="text-sm text-secondary font-sans font-normal ml-1">h</span></p>
          </div>
          <div className="p-5 md:p-6">
            <p className="flex items-center gap-2 text-[13px] text-secondary"><Calendar size={16} aria-hidden="true" /> Frequência</p>
            <p className="text-2xl font-semibold mt-2 tabular-nums">{stats.totalVisits}</p>
            <p className="text-[13px] text-secondary mt-0.5">Sessões concluídas</p>
          </div>
          <div className="p-5 md:p-6 min-w-0">
            <p className="flex items-center gap-2 text-[13px] text-secondary"><BookOpen size={16} aria-hidden="true" /> Principal foco</p>
            <p className="text-lg font-semibold mt-2 break-words">{stats.topSubject}</p>
          </div>
        </section>

        <h2 className="mb-3 font-serif font-semibold text-[21px]">Linha do tempo</h2>
        {history.length === 0 ? (
          <div className="bg-surface border border-border rounded-[10px] py-12 px-6 text-center">
            <p className="text-secondary text-sm">Sem atividade registada este mês.</p>
          </div>
        ) : (
          <ul className="bg-surface border border-border rounded-[10px] divide-y divide-divider">
            {history.map(entry => (
              <li key={entry.id} className="px-4 md:px-6 py-3.5 grid grid-cols-[minmax(0,1fr)_auto] md:grid-cols-[110px_minmax(0,1fr)_170px_110px] gap-x-4 gap-y-1 items-center">
                <p className="text-sm font-semibold tabular-nums">{new Date(entry.entrada).toLocaleDateString('pt-PT')}</p>
                <p className="text-sm text-secondary tabular-nums text-right md:text-left md:order-3">
                  {hm(entry.entrada)}{entry.saida ? ` → ${hm(entry.saida)}` : ' → agora'}
                </p>
                <p className="text-sm break-words col-span-2 md:col-span-1 md:order-2">{entry.subject_name || 'Estudo geral'}</p>
                <p className="text-[13px] text-secondary flex items-center gap-2 col-span-2 md:col-span-1 md:order-4">
                  <span aria-hidden="true" className={`w-[7px] h-[7px] rounded-full ${entry.saida ? 'bg-success' : 'bg-warning'}`} />
                  {entry.saida ? 'Concluído' : 'A estudar'}
                </p>
              </li>
            ))}
          </ul>
        )}

        <div className="mt-8 pt-6 border-t border-border flex flex-col-reverse sm:flex-row justify-between sm:items-center gap-4 no-print">
          <Link href="/admin/alunos" className="inline-flex items-center gap-2 min-h-11 text-secondary hover:text-primary text-sm font-medium transition-colors duration-150">
            <ArrowLeft size={16} aria-hidden="true" /> Voltar aos alunos
          </Link>
          <button onClick={() => window.print()} className="min-h-11 bg-accent hover:bg-accent-hover text-on-accent px-5 rounded-lg text-sm font-medium flex items-center justify-center gap-2 transition-colors duration-150">
            <Download size={16} aria-hidden="true" /> Guardar em PDF
          </button>
        </div>
      </div>
    </main>
  );
}

export default function RelatorioPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-page flex items-center justify-center"><Loader2 className="animate-spin text-accent" aria-label="A carregar" /></div>}>
      <RelatorioContent />
    </Suspense>
  );
}