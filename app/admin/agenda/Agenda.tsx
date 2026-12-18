'use client';

import { pl } from '@/lib/plural';
import { useState, useEffect } from 'react';
import { supabase } from '@/lib/supabase';
import { BookOpen, Loader2, Search, Filter, ChevronLeft, ChevronRight, X } from 'lucide-react';
import {
  startOfMonth,
  endOfMonth,
  startOfWeek,
  endOfWeek,
  eachDayOfInterval,
  isSameMonth,
  isToday,
  addMonths,
  format,
} from 'date-fns';
import { pt } from 'date-fns/locale';
import { mesDeAno } from '@/lib/formatoDatas';

const DIAS_SEMANA = ['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom'];

export default function AgendaConteudo() {
  const [allExams, setAllExams] = useState<any[]>([]);
  const [groupedExams, setGroupedExams] = useState<Record<string, any[]>>({});
  const [subjects, setSubjects] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  // ESTADOS DOS FILTROS
  const [filtroAluno, setFiltroAluno] = useState('');
  const [filtroAno, setFiltroAno] = useState('');
  const [filtroDisciplina, setFiltroDisciplina] = useState('');

  // ESTADO DE NAVEGAÇÃO MENSAL (mês visível, sempre normalizado ao dia 1)
  const [currentMonth, setCurrentMonth] = useState(() => startOfMonth(new Date()));

  // POPOVER (um fixo de cada vez) E MODAL DE LISTA COMPLETA DO DIA
  const [pinnedExamId, setPinnedExamId] = useState<string | null>(null);
  const [selectedDayKey, setSelectedDayKey] = useState<string | null>(null);
  // Quando não-nulo, o modal do dia mostra só estes exams (um grupo específico)
  // em vez do dia inteiro.
  const [grupoSelecionadoIds, setGrupoSelecionadoIds] = useState<string[] | null>(null);

  const fetchExams = async () => {
    const { data: { user } } = await supabase.auth.getUser();
    const centro_id = user?.app_metadata?.centro_id;

    const { data, error } = await supabase
      .from('exams')
      .select('*, alunos(nome, ano_escolar)')
      .eq('centro_id', centro_id)
      .order('date', { ascending: true });

    if (error) console.error("Erro na Agenda Admin:", error.message);
    if (data) setAllExams(data);
    setLoading(false);
  };

  const fetchSubjects = async () => {
    const { data, error } = await supabase
      .from('subjects')
      .select('id, name')
      .order('name');

    if (error) console.error("Erro ao buscar disciplinas:", error.message);
    if (data) setSubjects(data);
  };

  const aplicarFiltros = () => {
    let filtrados = allExams;

    if (filtroAluno) {
      filtrados = filtrados.filter(e =>
        (e.alunos?.nome || '').toLowerCase().includes(filtroAluno.toLowerCase())
      );
    }

    if (filtroDisciplina) {
      filtrados = filtrados.filter(e =>
        (e.subject_name || '').toLowerCase().includes(filtroDisciplina.toLowerCase())
      );
    }

    if (filtroAno) {
      filtrados = filtrados.filter(e => String(e.alunos?.ano_escolar) === filtroAno);
    }

    const groups: Record<string, any[]> = {};
    filtrados.forEach((exam) => {
      if (!groups[exam.date]) groups[exam.date] = [];
      groups[exam.date].push(exam);
    });
    setGroupedExams(groups);
  };

  useEffect(() => {
    fetchExams();
    fetchSubjects();
  }, []);

  useEffect(() => {
    aplicarFiltros();
  }, [filtroAluno, filtroAno, filtroDisciplina, allExams]);

  // GRELHA DO MÊS — Seg a Dom, nº de linhas conforme o mês (5 ou 6)
  const monthStart = startOfMonth(currentMonth);
  const monthEnd = endOfMonth(currentMonth);
  const gridStart = startOfWeek(monthStart, { weekStartsOn: 1 });
  const gridEnd = endOfWeek(monthEnd, { weekStartsOn: 1 });
  const monthDays = eachDayOfInterval({ start: gridStart, end: gridEnd });

  const getIntensityClasses = (count: number) => {
    if (count >= 4) return 'bg-danger-bg text-danger';
    if (count >= 2) return 'bg-warning-bg text-warning';
    return 'bg-accent-soft text-accent';
  };

  // Agrupa os exams de um dia por (subject_name, topics). Matéria vazia/nula
  // nunca agrupa por coincidência — cada teste sem matéria fica sozinho no seu
  // próprio grupo de 1 (chave única pelo próprio id), só agrupa quando a
  // matéria tem texto preenchido e é idêntica.
  const agruparExamsDoDia = (exams: any[]) => {
    const grupos: Record<string, any[]> = {};
    exams.forEach((exam) => {
      const materia = (exam.topics || '').trim();
      const chave = materia ? `${exam.subject_name}||${materia}` : `sem-materia-${exam.id}`;
      if (!grupos[chave]) grupos[chave] = [];
      grupos[chave].push(exam);
    });
    return Object.values(grupos);
  };

  const irParaHoje = () => {
    setCurrentMonth(startOfMonth(new Date()));
    setPinnedExamId(null);
  };

  if (loading) return <div className="min-h-[60vh] flex items-center justify-center"><Loader2 className="animate-spin text-accent" size={32} /></div>;

  return (
    <div className="text-primary font-sans" onClick={() => setPinnedExamId(null)}>

      <header className="mb-8 max-w-6xl mx-auto">
        <div className="flex justify-start md:justify-end items-start mb-4 flex-wrap gap-3">

          {/* NAVEGAÇÃO MENSAL */}
          <div className="flex items-center bg-surface border border-field-border rounded-lg overflow-hidden">
            <button onClick={(e) => { e.stopPropagation(); setCurrentMonth(prev => addMonths(prev, -1)); }} aria-label="Mês anterior" className="min-h-11 min-w-11 flex items-center justify-center hover:bg-raised text-secondary hover:text-primary transition-colors duration-150">
              <ChevronLeft size={20} aria-hidden="true" />
            </button>
            <div className="px-3 text-center min-w-36">
              <p className="text-sm font-medium text-primary first-letter:uppercase">
                {mesDeAno(currentMonth.getFullYear(), currentMonth.getMonth() + 1)}
              </p>
            </div>
            <button onClick={(e) => { e.stopPropagation(); setCurrentMonth(prev => addMonths(prev, 1)); }} aria-label="Mês seguinte" className="min-h-11 min-w-11 flex items-center justify-center hover:bg-raised text-secondary hover:text-primary transition-colors duration-150">
              <ChevronRight size={20} aria-hidden="true" />
            </button>
            <button onClick={(e) => { e.stopPropagation(); irParaHoje(); }} className="min-h-11 px-4 text-sm font-medium text-accent bg-accent-soft rounded-lg hover:brightness-95 transition-colors duration-150">
              Hoje
            </button>
          </div>
        </div>

        {/* BARRA DE FILTROS */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-secondary" size={16} aria-hidden="true" />
            <input type="text" aria-label="Filtrar por aluno" placeholder="Nome do aluno" value={filtroAluno} onChange={(e) => setFiltroAluno(e.target.value)} className="w-full min-h-11 bg-surface border border-field-border px-3 pl-10 rounded-lg text-[15px] placeholder:text-secondary transition-colors duration-150" />
          </div>
          <div className="relative">
            <BookOpen className="absolute left-3 top-1/2 -translate-y-1/2 text-secondary" size={16} aria-hidden="true" />
            <select aria-label="Filtrar por disciplina" value={filtroDisciplina} onChange={(e) => setFiltroDisciplina(e.target.value)} className="w-full min-h-11 bg-surface border border-field-border px-3 pl-10 rounded-lg text-[15px] placeholder:text-secondary transition-colors duration-150 appearance-none">
              <option value="">Todas as disciplinas</option>
              {subjects.map((sub) => <option key={sub.id} value={sub.name}>{sub.name}</option>)}
            </select>
          </div>
          <div className="relative">
            <Filter className="absolute left-3 top-1/2 -translate-y-1/2 text-secondary" size={16} aria-hidden="true" />
            <select aria-label="Filtrar por ano" value={filtroAno} onChange={(e) => setFiltroAno(e.target.value)} className="w-full min-h-11 bg-surface border border-field-border px-3 pl-10 rounded-lg text-[15px] placeholder:text-secondary transition-colors duration-150 appearance-none">
              <option value="">Todos os anos</option>
              {[...Array(12)].map((_, i) => <option key={i + 1} value={i + 1}>{i + 1}.º ano</option>)}
            </select>
          </div>
        </div>
      </header>

      {/* GRELHA DO CALENDÁRIO */}
      <div className="max-w-6xl mx-auto">
        <div className="border border-border rounded-[10px] overflow-hidden bg-surface">
          <div className="grid grid-cols-7 bg-surface border-b border-border">
            {DIAS_SEMANA.map((dia) => (
              <div key={dia} className="text-center py-3 text-[13px] font-normal text-secondary">
                {dia}
              </div>
            ))}
          </div>
          <div className="grid grid-cols-7">
            {monthDays.map((day) => {
              const dayKey = format(day, 'yyyy-MM-dd');
              const examsDoDia = groupedExams[dayKey] || [];
              const gruposDoDia = agruparExamsDoDia(examsDoDia);
              const foraDoMes = !isSameMonth(day, currentMonth);
              const hoje = isToday(day);
              const visiveis = gruposDoDia.slice(0, 3);
              const excedente = gruposDoDia.length - visiveis.length;
              // Intensidade continua a refletir o nº real de testes do dia, não
              // o nº de grupos — 15 alunos num só teste continua a ser dia cheio.
              const intensidade = getIntensityClasses(examsDoDia.length);

              return (
                <div
                  key={dayKey}
                  className={`min-h-28 md:min-h-32 p-2 border-r border-b border-border last:border-r-0 [&:nth-child(7n)]:border-r-0 flex flex-col gap-1 ${foraDoMes ? 'bg-page' : 'bg-surface'} ${hoje ? 'bg-accent-soft/60' : ''}`}
                >
                  <span className={`text-xs font-semibold ${foraDoMes ? 'text-secondary' : hoje ? 'text-accent' : 'text-secondary'}`}>
                    {format(day, 'd')}
                  </span>

                  {gruposDoDia.length > 0 && (
                    <button
                      onClick={(e) => { e.stopPropagation(); setPinnedExamId(null); setGrupoSelecionadoIds(null); setSelectedDayKey(dayKey); }}
                      aria-label={`${examsDoDia.length} ${examsDoDia.length === 1 ? 'teste' : 'testes'} a ${format(day, "d 'de' MMMM", { locale: pt })}`}
                      className={`md:hidden self-start min-h-11 min-w-11 px-1.5 rounded-md text-xs font-medium tabular-nums ${intensidade} ${foraDoMes ? 'opacity-50' : ''}`}
                    >
                      {examsDoDia.length}
                    </button>
                  )}

                  {visiveis.map((grupo) => {
                    const primeiro = grupo[0];
                    const isGrupo = grupo.length > 1;

                    // GRUPO (>1 aluno): clica e abre logo a lista do dia, filtrada
                    // a este grupo — sem popover intermédio.
                    if (isGrupo) {
                      return (
                        <button
                          key={primeiro.id}
                          onClick={(e) => {
                            e.stopPropagation();
                            setPinnedExamId(null);
                            setGrupoSelecionadoIds(grupo.map((g: any) => g.id));
                            setSelectedDayKey(dayKey);
                          }}
                          className={`hidden md:block w-full text-left text-xs font-medium px-2 py-1 rounded-md truncate transition-opacity ${intensidade} ${foraDoMes ? 'opacity-50' : ''}`}
                        >
                          {primeiro.subject_name} · {grupo.length} {pl(grupo.length, 'aluno', 'alunos')}
                        </button>
                      );
                    }

                    // INDIVIDUAL: comportamento inalterado (hover/pin popover).
                    const exam = primeiro;
                    const aluno = Array.isArray(exam.alunos) ? exam.alunos[0] : exam.alunos;
                    const isPinned = pinnedExamId === exam.id;

                    return (
                      <div key={exam.id} className="relative group/chip hidden md:block">
                        <button
                          onClick={(e) => { e.stopPropagation(); setPinnedExamId(isPinned ? null : exam.id); }}
                          className={`w-full text-left text-xs font-medium px-2 py-1 rounded-lg truncate transition-opacity ${intensidade} ${foraDoMes ? 'opacity-50' : ''}`}
                        >
                          {exam.subject_name} · {aluno?.ano_escolar}º
                        </button>

                        {/* POPOVER DE DETALHE — hover mostra, click fixa (só um de cada vez) */}
                        <div
                          onClick={(e) => e.stopPropagation()}
                          className={`absolute top-full left-0 mt-1 z-40 w-52 bg-surface border border-border rounded-[10px] p-3 shadow-[0_8px_24px_rgba(36,31,24,0.12)] transition-opacity
                            ${isPinned ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none group-hover/chip:opacity-100 group-hover/chip:pointer-events-auto'}`}
                        >
                          <p className="font-semibold text-sm text-primary">{aluno?.nome || 'Desconhecido'}</p>
                          <p className="text-xs font-semibold text-secondary mt-0.5">{exam.subject_name} · {aluno?.ano_escolar}.º ano</p>
                          <p className="text-xs text-secondary mt-1.5 leading-relaxed">
                            {exam.topics || 'Sem matéria especificada'}
                          </p>
                        </div>
                      </div>
                    );
                  })}

                  {excedente > 0 && (
                    <button
                      onClick={(e) => { e.stopPropagation(); setPinnedExamId(null); setGrupoSelecionadoIds(null); setSelectedDayKey(dayKey); }}
                      className="hidden md:block text-xs font-medium text-accent hover:underline text-left px-2"
                    >
                      +{excedente} mais
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* MODAL DE LISTA COMPLETA DO DIA (ou de um grupo específico dentro do dia) */}
      {selectedDayKey && (() => {
        const examsDoDiaCompleto = groupedExams[selectedDayKey] || [];
        const examsParaMostrar = grupoSelecionadoIds
          ? examsDoDiaCompleto.filter((e: any) => grupoSelecionadoIds.includes(e.id))
          : examsDoDiaCompleto;
        const primeiroDoGrupo = grupoSelecionadoIds ? examsParaMostrar[0] : null;

        return (
          <div
            className="fixed inset-0 bg-primary/40 z-50 flex items-center justify-center p-4"
            onClick={(e) => { e.stopPropagation(); if (e.target === e.currentTarget) { setSelectedDayKey(null); setGrupoSelecionadoIds(null); } }}
          >
            <div className="bg-surface border border-border rounded-[10px] w-full max-w-md max-h-[70vh] overflow-y-auto shadow-[0_8px_24px_rgba(36,31,24,0.12)]">
              <div className="flex justify-between items-center p-5 border-b border-border sticky top-0 bg-surface">
                <div>
                  <h3 className="text-primary first-letter:uppercase font-serif font-semibold text-lg">
                    {format(new Date(selectedDayKey + 'T00:00:00'), "d 'de' MMMM", { locale: pt })}
                  </h3>
                  {primeiroDoGrupo && (
                    <p className="text-xs font-semibold text-accent mt-0.5">
                      {primeiroDoGrupo.subject_name}{primeiroDoGrupo.topics ? ` — ${primeiroDoGrupo.topics}` : ''}
                    </p>
                  )}
                  <p className="text-[13px] font-normal text-secondary mt-0.5">
                    {examsParaMostrar.length} {examsParaMostrar.length === 1 ? 'teste agendado' : 'testes agendados'}
                  </p>
                </div>
                <button onClick={() => { setSelectedDayKey(null); setGrupoSelecionadoIds(null); }} aria-label="Fechar" className="min-h-11 min-w-11 flex items-center justify-center bg-surface border border-field-border rounded-lg hover:bg-raised transition-colors text-secondary">
                  <X size={16} aria-hidden="true" />
                </button>
              </div>
              <div className="p-3 divide-y divide-divider">
                {examsParaMostrar.map((exam: any) => {
                  const aluno = Array.isArray(exam.alunos) ? exam.alunos[0] : exam.alunos;
                  const intensidade = getIntensityClasses(examsDoDiaCompleto.length);
                  return (
                    <div key={exam.id} className="flex justify-between items-start gap-3 py-3 px-2">
                      <div>
                        <p className="font-semibold text-sm text-primary">{aluno?.nome || 'Desconhecido'}</p>
                        <p className="text-[13px] text-secondary mt-0.5">{exam.topics || 'Sem matéria especificada'}</p>
                      </div>
                      <span className={`text-xs font-medium px-2.5 py-1 rounded-md shrink-0 ${intensidade}`}>
                        {exam.subject_name} · {aluno?.ano_escolar}º
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
}
