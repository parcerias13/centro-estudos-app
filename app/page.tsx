'use client';

import { useState, useEffect, useCallback } from 'react';
import { supabase } from '@/lib/supabase';
import Link from 'next/link';
import { useStatusToast, StatusToast } from '@/lib/statusToast';
import { disciplinasParaAno } from '@/lib/disciplinas';
import { getHojeLisboa, diasEntre } from '@/lib/dataLisboa';
import {
  BookOpen, LogOut, Loader2, CheckCircle2, Calendar, User, Library, MapPin, RefreshCw,
  ClipboardList, Lock, FolderOpen, CalendarClock, GraduationCap,
} from 'lucide-react';
import { contarMaterialNovoAluno } from '@/lib/materialAluno';
import CheckInBotaoUnico from './CheckInBotaoUnico';
import { useConfirmar } from '@/lib/ConfirmDialog';

export default function StudentHome() {
  const { toast, showError } = useStatusToast();
  const { confirmar, dialogoConfirmar } = useConfirmar();
  const [subjects, setSubjects] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [currentSession, setCurrentSession] = useState<any>(null);
  const [studentName, setStudentName] = useState('');
  const [proximoTeste, setProximoTeste] = useState<any>(null);

  const [showSwitchList, setShowSwitchList] = useState(false);
  const [encarregadosNaoLidas, setEncarregadosNaoLidas] = useState(0);
  const [materialNovoCount, setMaterialNovoCount] = useState(0);
  const [checkinMode, setCheckinMode] = useState<'disciplina' | 'botao_unico'>('disciplina');

  const fetchData = useCallback(async () => {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return (window.location.href = '/login');
    const role = user.app_metadata?.role?.toLowerCase();
    if (role === 'admin' || role === 'professor' || role === 'secretaria') return (window.location.href = '/admin');
    const centro_id = user.app_metadata?.centro_id;

    const { data: session } = await supabase
      .from('diario_bordo')
      .select('*, salas(nome)')
      .eq('aluno_id', user.id)
      .is('saida', null)
      .maybeSingle();

    setCurrentSession(session);

    try {
      const { data: modo } = await supabase.rpc('modo_checkin_aluno');
      setCheckinMode(modo === 'botao_unico' ? 'botao_unico' : 'disciplina');
    } catch {
      setCheckinMode('disciplina');
    }

    const { data: student } = await supabase
      .from('alunos')
      .select('nome, ano_escolar')
      .eq('id', user.id)
      .maybeSingle();

    if (student) {
      setStudentName(student.nome?.split(' ')[0] || 'Aluno');
    }

    let subjectsQuery = supabase.from('subjects').select('*, salas(nome)').order('name');
    if (centro_id) subjectsQuery = subjectsQuery.eq('centro_id', centro_id);
    const { data: subjs } = await subjectsQuery;
    const anoAluno = student?.ano_escolar ?? null;
    setSubjects(disciplinasParaAno(subjs || [], anoAluno));

    const hojeStr = getHojeLisboa();
    const { data: teste } = await supabase
      .from('exams')
      .select('*')
      .eq('aluno_id', user.id)
      .eq('centro_id', user.app_metadata?.centro_id)
      .gte('date', hojeStr)
      .order('date', { ascending: true })
      .limit(1)
      .maybeSingle();
    setProximoTeste(teste);

    const { count: naoLidasCount } = await supabase
      .from('mensagens')
      .select('id', { count: 'exact', head: true })
      .eq('aluno_id', user.id)
      .eq('autor', 'centro')
      .is('lida_pela_familia_em', null);
    setEncarregadosNaoLidas(naoLidasCount || 0);

    try {
      setMaterialNovoCount(await contarMaterialNovoAluno(supabase, user.id));
    } catch {
      setMaterialNovoCount(0);
    }

    setLoading(false);
  }, [supabase]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  const safeAction = async (actionFn: () => Promise<void>) => {
    if (isSubmitting) return;
    setIsSubmitting(true);
    try {
      await actionFn();
      await fetchData();
    } catch (error) {
      console.error("Erro na operação:", error);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleCheckIn = async (subjectId: number, subjectName: string, salaId: string | null) => {
    if (currentSession) return;
    await supabase.auth.refreshSession();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return;
    const centro_id = user.app_metadata?.centro_id;
    if (!centro_id) return;

    const { data: newSession, error } = await supabase.from('diario_bordo').insert({
      aluno_id: user.id,
      subject_id: subjectId,
      subject_name: subjectName,
      sala_id: salaId,
      entrada: new Date().toISOString(),
      centro_id,
    }).select().single();

    if (error) return showError(`Erro: ${error.message}`);

    if (newSession) {
      await supabase.from('atividades_estudo').insert({
        sessao_id: newSession.id,
        subject_id: subjectId,
        centro_id,
      });
    }
  };

  const handleSwitchSubject = async (newSubjectId: number, newSubjectName: string, newSalaId: string | null) => {
    if (!currentSession) return;

    const { data: { user } } = await supabase.auth.getUser();
    const centro_id = user?.app_metadata?.centro_id;
    if (!centro_id) {
      showError('Não foi possível identificar o centro. Recarrega a página e tenta novamente.');
      return;
    }

    await supabase.from('atividades_estudo')
      .update({ fim: new Date().toISOString() })
      .eq('sessao_id', currentSession.id)
      .is('fim', null);

    await supabase.from('atividades_estudo').insert({
      sessao_id: currentSession.id,
      subject_id: newSubjectId,
      centro_id,
    });

    const { error } = await supabase.from('diario_bordo')
      .update({
        subject_id: newSubjectId,
        subject_name: newSubjectName,
        sala_id: newSalaId
      })
      .eq('id', currentSession.id);

    if (error) {
      showError('Erro ao trocar de disciplina: ' + error.message);
      return;
    }

    setShowSwitchList(false);
  };

  const handleCheckout = async () => {
    if (!currentSession) return;
    if (!await confirmar({ titulo: 'Terminar a sessão', mensagem: 'Já acabaste por hoje?', confirmarTexto: 'Terminar sessão' })) return;

    await supabase.from('atividades_estudo')
      .update({ fim: new Date().toISOString() })
      .eq('sessao_id', currentSession.id)
      .is('fim', null);

    const { error } = await supabase.from('diario_bordo')
      .update({ saida: new Date().toISOString() })
      .eq('id', currentSession.id);

    if (error) {
      showError('Erro ao terminar sessão: ' + error.message);
    }
  };

  if (loading) return <div className="min-h-screen bg-page flex items-center justify-center"><Loader2 className="animate-spin text-accent" /></div>;

  const diasAteTeste = proximoTeste ? diasEntre(proximoTeste.date) : null;
  const rotuloTeste = diasAteTeste === null ? ''
    : diasAteTeste <= 0 ? 'hoje'
    : diasAteTeste === 1 ? 'amanhã'
    : `daqui a ${diasAteTeste} dias`;

  return (
    <main className="min-h-screen bg-page text-primary px-[18px] py-5 md:px-6 md:py-10 font-sans">
      <div className="max-w-xl mx-auto">

        <header className="mb-6 flex justify-between items-center">
          <div>
            <h1 className="font-serif font-semibold text-[30px] md:text-4xl tracking-[-0.015em] leading-[1.1]">Olá, {studentName}</h1>
            <p className="text-secondary text-sm font-normal mt-1">O que vamos estudar hoje?</p>
          </div>
          <div className="flex gap-2">
            <Link href="/perfil" aria-label="O meu perfil" className="w-11 h-11 flex items-center justify-center bg-surface rounded-lg border border-field-border text-secondary hover:text-primary transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"><User size={20} aria-hidden="true" /></Link>
            <button onClick={async () => { await supabase.auth.signOut(); window.location.href = '/login'; }} aria-label="Sair da conta" className="w-11 h-11 flex items-center justify-center bg-surface rounded-lg border border-field-border text-secondary hover:text-primary transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"><LogOut size={20} aria-hidden="true" /></button>
          </div>
        </header>

        {proximoTeste && (
          <Link
            href="/agenda"
            className="flex items-center gap-4 bg-warning-bg border border-warning/20 p-4 rounded-lg mb-6 min-h-11"
          >
            <div className="bg-warning-bg p-3 rounded-[10px] text-warning shrink-0"><GraduationCap size={20} /></div>
            <div className="min-w-0">
              <p className="text-[13px] font-normal text-warning">Próximo teste</p>
              <p className="text-sm font-semibold text-warning truncate">{proximoTeste.subject_name} · {rotuloTeste}</p>
            </div>
          </Link>
        )}

        <section className={`mb-8 transition-colors duration-150 ${isSubmitting ? 'pointer-events-none opacity-60' : ''}`}>
          {checkinMode === 'botao_unico' ? (
            <CheckInBotaoUnico showError={showError} />
          ) : currentSession ? (
            <div className="bg-surface border border-border p-6 rounded-[10px] text-center space-y-4">
              <div className="bg-success-bg text-success rounded-full w-16 h-16 flex items-center justify-center mx-auto">
                <CheckCircle2 size={28} />
              </div>
              <div>
                <p className="font-serif font-semibold text-[24px] leading-tight text-primary">Bom estudo, {studentName}!</p>
                <p className="text-[16px] font-semibold text-accent mt-1">{currentSession.subject_name || 'Sessão livre'}</p>
                {currentSession.salas?.nome && (
                  <div className="mt-3 bg-success-bg border border-success/30 rounded-[10px] p-3 flex items-center justify-center gap-2">
                    <MapPin size={16} className="text-success" />
                    <p className="text-[14px] font-medium text-primary first-letter:uppercase">{currentSession.salas.nome}</p>
                  </div>
                )}
              </div>

              <button
                onClick={() => setShowSwitchList(!showSwitchList)}
                className="w-full min-h-12 bg-surface hover:bg-raised border border-field-border text-primary rounded-lg text-[15px] font-medium flex items-center justify-center gap-2 transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
              >
                <RefreshCw size={14} className={showSwitchList ? 'animate-spin' : ''} />
                {showSwitchList ? 'Cancelar troca' : 'Trocar disciplina'}
              </button>

              {showSwitchList && (
                <div className="grid grid-cols-2 gap-2">
                  {subjects.filter(s => s.id !== currentSession.subject_id).map((subject) => (
                    <button
                      key={subject.id}
                      onClick={() => safeAction(() => handleSwitchSubject(subject.id, subject.name, subject.sala_id))}
                      className="bg-surface border border-field-border px-3 py-3 rounded-lg text-[14px] font-medium hover:border-accent transition-colors min-h-12 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                    >
                      {subject.name}
                    </button>
                  ))}
                </div>
              )}

              <button onClick={() => safeAction(handleCheckout)} disabled={isSubmitting} className="w-full min-h-12 bg-surface hover:bg-danger-bg text-primary hover:text-danger border border-field-border rounded-lg font-medium text-[15px] flex items-center justify-center gap-2 transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">
                {isSubmitting ? <Loader2 className="animate-spin" size={20} /> : <LogOut size={20} />} Terminar sessão
              </button>
            </div>
          ) : (
            <div>
              <h2 className="font-serif font-semibold text-[21px] text-primary mb-3">Cheguei: escolhe a disciplina</h2>
              <div className="grid grid-cols-2 gap-3">
                {subjects.map((subject) => (
                  <button
                    key={subject.id}
                    disabled={isSubmitting}
                    onClick={() => safeAction(() => handleCheckIn(subject.id, subject.name, subject.sala_id))}
                    className="bg-surface hover:bg-raised border border-field-border p-4 rounded-lg text-left flex flex-col items-start justify-start transition-colors duration-150 relative disabled:opacity-50 min-h-[88px] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                  >
                    <div className="bg-accent-soft text-accent w-8 h-8 rounded-lg flex items-center justify-center mb-2">
                      <BookOpen size={16} />
                    </div>
                    <span className="font-semibold text-[15px] block text-primary break-words">{subject.name}</span>
                    {subject.salas?.nome && (
                      <span className="absolute top-3 right-3 text-xs bg-raised text-secondary px-1.5 py-0.5 rounded-md font-medium">
                        {subject.salas.nome}
                      </span>
                    )}
                  </button>
                ))}
              </div>
            </div>
          )}
        </section>

        <h2 className="font-serif font-semibold text-[21px] text-primary mb-3">O teu espaço</h2>
        <div className="grid grid-cols-2 gap-3 mb-6">
          <Link href="/agenda" className="bg-surface border border-border p-4 rounded-[10px] flex flex-col gap-2 min-h-11 hover:bg-raised transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">
            <Calendar size={18} className="text-accent" aria-hidden="true" />
            <span className="font-semibold text-sm text-primary">Agenda</span>
            <p className="text-[13px] text-secondary font-normal">Calendário de testes</p>
          </Link>

          <Link href="/notas" className="bg-surface border border-border p-4 rounded-[10px] flex flex-col gap-2 min-h-11 hover:bg-raised transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">
            <ClipboardList size={18} className="text-accent" aria-hidden="true" />
            <span className="font-semibold text-sm text-primary">Notas</span>
            <p className="text-[13px] text-secondary font-normal">Testes e notas de período</p>
          </Link>

          <Link href="/biblioteca" className="bg-surface border border-border p-4 rounded-[10px] flex flex-col gap-2 min-h-11 hover:bg-raised transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">
            <Library size={18} className="text-accent" aria-hidden="true" />
            <span className="font-semibold text-sm text-primary">Biblioteca</span>
            <p className="text-[13px] text-secondary font-normal">Livros e recursos de estudo</p>
          </Link>

          <Link href="/material" className="relative bg-surface border border-border p-4 rounded-[10px] flex flex-col gap-2 min-h-11 hover:bg-raised transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">
            {materialNovoCount > 0 && (
              <span className="absolute top-3 right-3 bg-danger text-on-danger text-xs font-medium min-w-5 h-5 px-1 rounded-full flex items-center justify-center">{materialNovoCount}</span>
            )}
            <FolderOpen size={18} className="text-accent" aria-hidden="true" />
            <span className="font-semibold text-sm text-primary">Material</span>
            <p className="text-[13px] text-secondary font-normal">Fichas, resumos e apontamentos</p>
          </Link>

          <Link href="/minhas-explicacoes" className="bg-surface border border-border p-4 rounded-[10px] flex flex-col gap-2 min-h-11 hover:bg-raised transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">
            <CalendarClock size={18} className="text-accent" aria-hidden="true" />
            <span className="font-semibold text-sm text-primary">As minhas explicações</span>
            <p className="text-[13px] text-secondary font-normal">Sessões marcadas e cancelamentos</p>
          </Link>
        </div>

        <Link href="/encarregados" className="flex items-center gap-3 min-h-11 py-2 rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">
          <Lock size={16} className="text-secondary shrink-0" aria-hidden="true" />
          <div className="min-w-0 flex-1">
            <p className="text-[14px] font-semibold text-primary truncate">Área dos encarregados</p>
            <p className="text-[13px] font-normal text-secondary truncate">Só para encarregados, com código</p>
          </div>
          <span className="flex items-center gap-1.5 shrink-0">
            {encarregadosNaoLidas > 0 && (
              <span className="bg-danger text-on-danger text-xs font-medium min-w-4 h-4 px-1 rounded-full flex items-center justify-center">{encarregadosNaoLidas}</span>
            )}
            <span className="text-secondary" aria-hidden="true">›</span>
          </span>
        </Link>
      </div>

      {dialogoConfirmar}
      <StatusToast toast={toast} />
    </main>
  );
}
