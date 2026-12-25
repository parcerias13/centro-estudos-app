'use client';

import { useEffect, useMemo, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { useStatusToast, StatusToast } from '@/lib/statusToast';
import { disciplinasParaAno } from '@/lib/disciplinas';
import { getHojeLisboa } from '@/lib/dataLisboa';
import {
  Calendar, Loader2, Plus, ChevronLeft, ChevronRight, X, Pencil, Trash2, Lock, Bus, MapPin, Clock,
} from 'lucide-react';
import {
  startOfMonth,
  endOfMonth,
  startOfWeek,
  endOfWeek,
  eachDayOfInterval,
  isSameMonth,
  addMonths,
  format,
  parseISO,
  differenceInCalendarDays,
} from 'date-fns';
import { pt } from 'date-fns/locale';
import { formatAbrev } from '@/lib/mesAbrev';
import CampoData from '@/lib/CampoData';
import CabecalhoAluno from '@/lib/CabecalhoAluno';
import { useConfirmar } from '@/lib/ConfirmDialog';
import { mesDeAno } from '@/lib/formatoDatas';
import { dataPorExtenso } from '@/lib/formatoDatas';
import { atividadesDaFamilia, horaCurta, type AtividadeFamilia } from '@/lib/atividades';

const DIAS_SEMANA = ['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom'];

// Paleta pequena e legível, só decorativa — nunca os tokens semânticos
// (success/danger/warning são só para estados, nunca para decoração) nem a
// única forma de distinguir disciplinas (o nome está sempre no aria-label e
// na lista). Determinística: a mesma disciplina tem sempre a mesma cor
// nesta sessão, calculada por hash do nome.
const PALETA_DISCIPLINAS = ['bg-agenda-d1', 'bg-agenda-d2', 'bg-agenda-d3', 'bg-agenda-d4', 'bg-agenda-d5'];

function corDisciplina(nome: string): string {
  let hash = 0;
  for (let i = 0; i < nome.length; i++) hash = (hash * 31 + nome.charCodeAt(i)) >>> 0;
  return PALETA_DISCIPLINAS[hash % PALETA_DISCIPLINAS.length];
}

function rotuloRelativo(dataISO: string, hoje: string): string {
  const n = differenceInCalendarDays(parseISO(dataISO), parseISO(hoje));
  if (n < 0) return 'já passou';
  if (n === 0) return 'hoje';
  if (n === 1) return 'amanhã';
  return `daqui a ${n} dias`;
}

// Pode editar/apagar: data de hoje em diante (string ISO, comparação direta
// — nunca jaAconteceu(), que trata "hoje" como já acontecido) e sem nota.
function podeAlterar(exam: any, hoje: string): boolean {
  const semNota = (exam.nota_valor === null || exam.nota_valor === undefined) && !exam.nota_confirmada;
  return exam.date >= hoje && semNota;
}

type FormState = { subject: string; date: string; topics: string };

export default function StudentAgenda() {
  const { toast, showError, showSuccess } = useStatusToast();
  const { confirmar, dialogoConfirmar } = useConfirmar();
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [exams, setExams] = useState<any[]>([]);
  const [subjects, setSubjects] = useState<any[]>([]);
  // Atividades (passeios, cinema…) em que o aluno está inscrito — mostradas no calendário ao lado dos testes.
  const [atividades, setAtividades] = useState<AtividadeFamilia[]>([]);

  const [userId, setUserId] = useState<string | null>(null);
  const [centroId, setCentroId] = useState<string | null>(null);

  const [currentMonth, setCurrentMonth] = useState(() => startOfMonth(parseISO(getHojeLisboa())));
  const [selectedDayKey, setSelectedDayKey] = useState<string | null>(null);

  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<FormState>({ subject: '', date: '', topics: '' });

  const hoje = getHojeLisboa();

  const fetchInitialData = async () => {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return;
    const centro_id = user.app_metadata?.centro_id;
    setUserId(user.id);
    setCentroId(centro_id ?? null);

    const { data: aluno } = await supabase.from('alunos').select('ano_escolar').eq('id', user.id).maybeSingle();

    let subjectsQuery = supabase.from('subjects').select('*').order('name');
    if (centro_id) subjectsQuery = subjectsQuery.eq('centro_id', centro_id);
    const { data: subData } = await subjectsQuery;
    setSubjects(disciplinasParaAno(subData || [], aluno?.ano_escolar ?? null));

    const { data: examData } = await supabase
      .from('exams')
      .select('*')
      .eq('aluno_id', user.id)
      .eq('centro_id', centro_id)
      .order('date', { ascending: true });

    if (examData) setExams(examData);

    atividadesDaFamilia()
      .then((lista) => setAtividades(lista.filter((a) => a.estado === 'inscrito' && a.estado_atividade !== 'cancelada')))
      .catch((e: any) => showError('Não foi possível carregar as atividades: ' + (e?.message ?? '')));
    setLoading(false);
  };

  useEffect(() => {
    fetchInitialData();
  }, []);

  useEffect(() => {
    if (!selectedDayKey && !showForm) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSelectedDayKey(null);
        fecharForm();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedDayKey, showForm]);

  const examsPorDia = useMemo(() => {
    const grupos: Record<string, any[]> = {};
    exams.forEach((exam) => {
      if (!grupos[exam.date]) grupos[exam.date] = [];
      grupos[exam.date].push(exam);
    });
    return grupos;
  }, [exams]);

  const atividadesPorDia = useMemo(() => {
    const grupos: Record<string, AtividadeFamilia[]> = {};
    atividades.forEach((a) => { (grupos[a.dia] ??= []).push(a); });
    return grupos;
  }, [atividades]);

  const proximasAtividades = useMemo(() => atividades.filter((a) => a.dia >= hoje).sort((x, y) => x.dia.localeCompare(y.dia)), [atividades, hoje]);

  const proximosTestes = useMemo(
    () => exams.filter((e) => e.date >= hoje).slice(0, 5),
    [exams, hoje]
  );

  // GRELHA DO MÊS — Seg a Dom, nº de linhas conforme o mês (5 ou 6)
  const monthStart = startOfMonth(currentMonth);
  const monthEnd = endOfMonth(currentMonth);
  const gridStart = startOfWeek(monthStart, { weekStartsOn: 1 });
  const gridEnd = endOfWeek(monthEnd, { weekStartsOn: 1 });
  const monthDays = eachDayOfInterval({ start: gridStart, end: gridEnd });

  const irParaHoje = () => {
    setCurrentMonth(startOfMonth(parseISO(hoje)));
  };

  const abrirNovoTeste = (dataPreenchida?: string) => {
    setEditingId(null);
    setForm({ subject: '', date: dataPreenchida || selectedDayKey || '', topics: '' });
    setShowForm(true);
  };

  const abrirEditarTeste = (exam: any) => {
    setEditingId(exam.id);
    setForm({ subject: exam.subject_name, date: exam.date, topics: exam.topics || '' });
    setShowForm(true);
  };

  const fecharForm = () => {
    setShowForm(false);
    setEditingId(null);
  };

  const handleGuardar = async (e: React.FormEvent) => {
    e.preventDefault();
    if (sending) return;
    setSending(true);

    if (!centroId || !userId) {
      showError('Não foi possível identificar o centro. Recarrega a página e tenta novamente.');
      setSending(false);
      return;
    }

    let duplicadoQuery = supabase
      .from('exams')
      .select('id')
      .eq('aluno_id', userId)
      .eq('centro_id', centroId)
      .eq('subject_name', form.subject)
      .eq('date', form.date);
    if (editingId) duplicadoQuery = duplicadoQuery.neq('id', editingId);
    const { data: existente, error: errExistente } = await duplicadoQuery.maybeSingle();

    if (errExistente) {
      showError('Erro ao verificar testes existentes: ' + errExistente.message);
      setSending(false);
      return;
    }

    if (existente) {
      showError(`Já tens um teste de ${form.subject} marcado para este dia.`);
      setSending(false);
      return;
    }

    if (editingId) {
      const { data, error } = await supabase
        .from('exams')
        .update({ subject_name: form.subject, date: form.date, topics: form.topics })
        .eq('id', editingId)
        .eq('aluno_id', userId)
        .select();

      if (error) {
        showError(error.message);
        setSending(false);
        return;
      }
      if (!data || data.length === 0) {
        showError('Só podes corrigir testes que ainda não aconteceram e ainda não têm nota.');
        setSending(false);
        return;
      }
      showSuccess('Teste atualizado.');
    } else {
      const { error } = await supabase.from('exams').insert({
        aluno_id: userId,
        subject_name: form.subject,
        date: form.date,
        topics: form.topics,
        centro_id: centroId,
      });

      if (error) {
        showError('Erro ao gravar: ' + error.message);
        setSending(false);
        return;
      }
      showSuccess('Teste agendado com sucesso!');
    }

    setSending(false);
    fecharForm();
    fetchInitialData();
  };

  const handleApagar = async (exam: any) => {
    if (!await confirmar({ titulo: 'Apagar teste', mensagem: `Apagar o teste de ${exam.subject_name} de ${format(parseISO(exam.date), "d 'de' MMMM", { locale: pt })}?`, confirmarTexto: 'Apagar teste', perigo: true })) return;

    const { data, error } = await supabase
      .from('exams')
      .delete()
      .eq('id', exam.id)
      .eq('aluno_id', userId)
      .select();

    if (error) {
      showError('Erro ao apagar: ' + error.message);
      return;
    }
    if (!data || data.length === 0) {
      showError('Não foi possível apagar este teste.');
      return;
    }
    showSuccess('Teste apagado.');
    fetchInitialData();
  };

  if (loading) return <div className="min-h-screen bg-page flex items-center justify-center"><Loader2 className="animate-spin text-accent" /></div>;

  const examsDoDiaSelecionado = selectedDayKey ? (examsPorDia[selectedDayKey] || []) : [];

  return (
    <main className="min-h-screen bg-page text-primary px-[18px] py-5 md:px-6 md:py-10 max-w-xl mx-auto space-y-6 pb-20">
      <CabecalhoAluno
        titulo="A minha agenda"
        icone={<Calendar className="text-accent shrink-0" size={26} aria-hidden="true" />}
        linha={proximosTestes.length > 0 ? `${proximosTestes.length} ${proximosTestes.length === 1 ? 'teste marcado' : 'testes marcados'}` : 'Calendário de testes'}
      />

      {/* CALENDÁRIO DO MÊS */}
      <section className="bg-surface border border-border rounded-[10px] p-4 space-y-3 overflow-hidden">
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setCurrentMonth((prev) => addMonths(prev, -1))}
            aria-label="Mês anterior"
            className="min-h-11 min-w-11 flex items-center justify-center rounded-lg hover:bg-raised text-secondary hover:text-primary transition-colors"
          >
            <ChevronLeft size={20} />
          </button>
          <p className="text-sm font-semibold text-primary first-letter:uppercase text-center flex-1 truncate">
            {mesDeAno(currentMonth.getFullYear(), currentMonth.getMonth() + 1)}
          </p>
          <button
            type="button"
            onClick={() => setCurrentMonth((prev) => addMonths(prev, 1))}
            aria-label="Mês seguinte"
            className="min-h-11 min-w-11 flex items-center justify-center rounded-lg hover:bg-raised text-secondary hover:text-primary transition-colors"
          >
            <ChevronRight size={20} />
          </button>
        </div>
        <button
          type="button"
          onClick={irParaHoje}
          className="w-full min-h-11 text-center text-[15px] font-medium text-accent bg-surface border border-field-border rounded-lg hover:bg-raised transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          Hoje
        </button>

        <div className="grid grid-cols-7">
          {DIAS_SEMANA.map((dia) => (
            <div key={dia} className="text-center py-1 text-[13px] font-normal text-secondary">
              {dia}
            </div>
          ))}
        </div>

        <div className="grid grid-cols-7 gap-1">
          {monthDays.map((day) => {
            const dayKey = format(day, 'yyyy-MM-dd');
            const examsDoDia = examsPorDia[dayKey] || [];
            const atividadesDoDia = atividadesPorDia[dayKey] || [];
            const foraDoMes = !isSameMonth(day, currentMonth);
            const eHoje = dayKey === hoje;
            const jaPassou = dayKey < hoje;
            const selecionado = selectedDayKey === dayKey;

            const disciplinasUnicas = [...new Set(examsDoDia.map((e) => e.subject_name))];
            const visiveis = disciplinasUnicas.slice(0, 3);

            const textoAtividades = atividadesDoDia.length > 0 ? `, atividade: ${atividadesDoDia.map((a) => a.nome).join(', ')}` : '';
            const ariaLabel = (examsDoDia.length === 0
              ? `${format(day, "d 'de' MMMM", { locale: pt })}, sem testes`
              : `${format(day, "d 'de' MMMM", { locale: pt })}, ${examsDoDia.length} ${examsDoDia.length === 1 ? 'teste' : 'testes'}: ${disciplinasUnicas.join(', ')}`) + textoAtividades;

            return (
              <button
                key={dayKey}
                type="button"
                aria-label={ariaLabel}
                onClick={() => setSelectedDayKey(dayKey)}
                className={`min-h-16 min-w-11 rounded-lg p-1 flex flex-col items-center gap-1 transition-colors
                  ${selecionado ? 'bg-accent' : eHoje ? 'ring-inset ring-accent' : ''}
                  ${foraDoMes ? 'opacity-40' : ''}
                  ${jaPassou && !selecionado ? 'opacity-60' : ''}
                  ${!selecionado ? 'hover:bg-raised' : ''}
                `}
              >
                <span className={`text-xs font-semibold ${selecionado ? 'text-on-accent' : eHoje ? 'text-accent' : 'text-secondary'}`}>
                  {format(day, 'd')}
                </span>
                <div className="flex gap-0.5 flex-wrap justify-center min-h-1.5">
                  {visiveis.map((nome) => (
                    <span
                      key={nome}
                      className={`w-1.5 h-1.5 rounded-full ${selecionado ? 'bg-on-accent' : 'bg-secondary'}`}
                    />
                  ))}
                  {atividadesDoDia.length > 0 && (
                    <span data-testid="agenda-marca-atividade" className={`w-1.5 h-1.5 rounded-[2px] ${selecionado ? 'bg-on-accent' : 'bg-accent'}`} />
                  )}
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* PRÓXIMOS TESTES */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-[13px] font-normal text-secondary">Próximos testes</h2>
          <button
            type="button"
            onClick={() => abrirNovoTeste()}
            className="flex items-center gap-1.5 text-[15px] font-medium text-on-accent bg-accent px-4 rounded-lg min-h-11 hover:bg-accent-hover transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          >
            <Plus size={16} aria-hidden="true" /> Novo teste
          </button>
        </div>

        {proximosTestes.length === 0 ? (
          <div className="bg-surface border border-border rounded-[10px] p-6 text-center space-y-2">
            <Calendar className="mx-auto text-secondary" size={28} />
            <p className="text-secondary text-sm">Ainda não marcaste nenhum teste.</p>
          </div>
        ) : (
          <div className="space-y-3">
            {proximosTestes.map((exam) => (
              <div key={exam.id} className="bg-surface border border-border p-4 rounded-[10px] flex items-center gap-4">
                <span className={`w-2 h-10 rounded-full shrink-0 ${corDisciplina(exam.subject_name)}`} />
                <div className="min-w-0 flex-1">
                  <h4 className="font-semibold text-primary truncate">{exam.subject_name}</h4>
                  <p className="text-[13px] text-secondary truncate">{exam.topics || 'Ver matéria no caderno'}</p>
                </div>
                <div className="text-right shrink-0">
                  <p className="text-[13px] font-normal text-accent">{rotuloRelativo(exam.date, hoje)}</p>
                  <p className="text-[13px] text-secondary">{dataPorExtenso(exam.date)}</p>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* ATIVIDADES EM QUE ESTOU INSCRITO */}
      {proximasAtividades.length > 0 && (
        <section data-testid="agenda-atividades" className="space-y-3">
          <h2 className="text-[13px] font-normal text-secondary">Atividades</h2>
          <div className="space-y-3">
            {proximasAtividades.map((a) => <CartaoAtividade key={a.atividade_id} a={a} hoje={hoje} />)}
          </div>
        </section>
      )}

      {dialogoConfirmar}
      <StatusToast toast={toast} />

      {/* BOTTOM SHEET: testes do dia */}
      {selectedDayKey && (
        <div
          className="fixed inset-0 bg-primary/40 z-50 flex items-end justify-center"
          onClick={(e) => { if (e.target === e.currentTarget) setSelectedDayKey(null); }}
        >
          <div
            className="bg-surface border-t border-border rounded-t-[10px] w-full max-w-md max-h-[75vh] overflow-y-auto shadow-[0_8px_24px_rgba(36,31,24,0.12)]"
            style={{ paddingBottom: 'max(1.5rem, env(safe-area-inset-bottom))' }}
          >
            <div className="flex justify-between items-center p-5 border-b border-border sticky top-0 bg-surface">
              <h3 className="text-primary first-letter:uppercase font-serif font-semibold text-lg">
                {format(parseISO(selectedDayKey), "d 'de' MMMM", { locale: pt })}
              </h3>
              <button
                onClick={() => setSelectedDayKey(null)}
                aria-label="Fechar"
                className="min-h-11 min-w-11 flex items-center justify-center bg-surface border border-field-border rounded-lg hover:bg-raised transition-colors text-secondary"
              >
                <X size={18} aria-hidden="true" />
              </button>
            </div>

            <div className="p-4 space-y-3">
              {(atividadesPorDia[selectedDayKey] || []).map((a) => <CartaoAtividade key={a.atividade_id} a={a} hoje={hoje} />)}
              {examsDoDiaSelecionado.length === 0 ? (
                <div className="text-center space-y-3 py-4">
                  <p className="text-secondary text-sm">Sem testes neste dia.</p>
                  <button
                    type="button"
                    onClick={() => { setSelectedDayKey(null); abrirNovoTeste(selectedDayKey); }}
                    className="inline-flex items-center gap-1.5 text-[15px] font-medium text-on-accent bg-accent px-4 rounded-lg min-h-11 hover:bg-accent-hover transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                  >
                    <Plus size={16} aria-hidden="true" /> Marcar teste neste dia
                  </button>
                </div>
              ) : (
                examsDoDiaSelecionado.map((exam) => {
                  const editavel = podeAlterar(exam, hoje);
                  const temNota = exam.nota_valor !== null && exam.nota_valor !== undefined;
                  return (
                    <div key={exam.id} className="bg-page border border-border rounded-[10px] p-4 space-y-3">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          <span className={`inline-block text-[13px] font-normal px-2 py-1 rounded-lg text-on-accent ${corDisciplina(exam.subject_name)}`}>
                            {exam.subject_name}
                          </span>
                          <p className="text-[15px] text-secondary mt-2">{exam.topics || 'Sem matéria especificada'}</p>
                          <p className="text-[13px] text-secondary mt-1 first-letter:uppercase">
                            {format(parseISO(exam.date), "d 'de' MMMM", { locale: pt })} · {rotuloRelativo(exam.date, hoje)}
                          </p>
                        </div>
                        {!editavel && (
                          <span className="flex items-center gap-1 text-[13px] font-normal text-secondary shrink-0">
                            <Lock size={12} /> {temNota ? 'Nota registada' : 'Fechado'}
                          </span>
                        )}
                      </div>

                      {editavel && (
                        <div className="flex gap-2">
                          <button
                            type="button"
                            onClick={() => { setSelectedDayKey(null); abrirEditarTeste(exam); }}
                            className="flex-1 flex items-center justify-center gap-1.5 text-[15px] font-medium text-primary bg-surface border border-field-border px-3 rounded-lg min-h-11 hover:bg-raised transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                          >
                            <Pencil size={15} aria-hidden="true" /> Editar
                          </button>
                          <button
                            type="button"
                            onClick={() => handleApagar(exam)}
                            className="flex-1 flex items-center justify-center gap-1.5 text-[15px] font-medium text-danger bg-danger-bg border border-danger/20 px-3 rounded-lg min-h-11 hover:bg-danger-bg/70 transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                          >
                            <Trash2 size={15} aria-hidden="true" /> Apagar
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}

      {/* BOTTOM SHEET: novo / editar teste */}
      {showForm && (
        <div
          className="fixed inset-0 bg-primary/40 z-50 flex items-end justify-center"
          onClick={(e) => { if (e.target === e.currentTarget) fecharForm(); }}
        >
          <div
            className="bg-surface border-t border-border rounded-t-[10px] w-full max-w-md max-h-[90vh] overflow-y-auto shadow-[0_8px_24px_rgba(36,31,24,0.12)] box-border"
            style={{ paddingBottom: 'max(1.5rem, env(safe-area-inset-bottom))' }}
          >
            <div className="flex justify-between items-center p-5 border-b border-border sticky top-0 bg-surface">
              <h3 className="text-primary flex items-center gap-2 font-serif font-semibold text-lg">
                <Plus className="text-accent" size={18} /> {editingId ? 'Editar teste' : 'Marcar novo teste'}
              </h3>
              <button
                onClick={fecharForm}
                aria-label="Fechar"
                className="min-h-11 min-w-11 flex items-center justify-center bg-surface border border-field-border rounded-lg hover:bg-raised transition-colors text-secondary"
              >
                <X size={18} aria-hidden="true" />
              </button>
            </div>

            <form onSubmit={handleGuardar} className="p-5 space-y-4 box-border w-full min-w-0">
              <div className="space-y-1 min-w-0">
                <label htmlFor="teste-disciplina" className="text-sm font-medium text-primary">Disciplina</label>
                <select
                  id="teste-disciplina"
                  required
                  value={form.subject}
                  onChange={(e) => setForm((f) => ({ ...f, subject: e.target.value }))}
                  className="w-full box-border bg-surface border border-field-border px-3 min-h-12 rounded-lg text-primary text-[15px] cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                >
                  <option value="">Selecionar disciplina...</option>
                  {subjects.length > 0 ? (
                    subjects.map((s) => <option key={s.id} value={s.name}>{s.name}</option>)
                  ) : (
                    <option value="Outra">Outra (carregar disciplinas no admin)</option>
                  )}
                </select>
              </div>

              <div className="space-y-1 min-w-0">
                <label htmlFor="teste-data" className="text-sm font-medium text-primary">Data do teste</label>
                <CampoData
                  id="teste-data"
                  required
                  min={editingId ? undefined : hoje}
                  value={form.date}
                  onChange={(e) => setForm((f) => ({ ...f, date: e.target.value }))}
                  className="w-full box-border bg-surface border border-field-border px-3 min-h-12 rounded-lg text-primary text-[15px] block min-w-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                />
              </div>

              <div className="space-y-1 min-w-0">
                <label htmlFor="teste-topicos" className="text-sm font-medium text-primary">Matéria / tópicos</label>
                <textarea
                  id="teste-topicos"
                  placeholder="Ex: Capítulos 1 a 3"
                  value={form.topics}
                  onChange={(e) => setForm((f) => ({ ...f, topics: e.target.value }))}
                  className="w-full box-border bg-surface border border-field-border p-3 rounded-lg h-24 resize-none text-[15px] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                />
              </div>

              <button
                type="submit"
                disabled={sending}
                className="w-full bg-accent hover:bg-accent-hover text-on-accent font-medium text-[15px] rounded-lg transition-colors duration-150 disabled:opacity-50 min-h-12 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
              >
                {sending ? 'A guardar...' : 'Guardar'}
              </button>
            </form>
          </div>
        </div>
      )}
    </main>
  );
}


function CartaoAtividade({ a, hoje }: { a: AtividadeFamilia; hoje: string }) {
  return (
    <div data-testid="agenda-atividade" className="bg-surface border border-border p-4 rounded-[10px] flex items-center gap-4">
      <span className="w-2 h-10 rounded-full shrink-0 bg-accent" aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <h4 className="font-semibold text-primary break-words flex items-center gap-1.5"><Bus size={14} className="shrink-0 text-accent" aria-hidden="true" /> {a.nome}</h4>
        <p className="text-[13px] text-secondary flex flex-wrap gap-x-3 gap-y-0.5 mt-0.5">
          <span className="inline-flex items-center gap-1"><Clock size={12} aria-hidden="true" /> {horaCurta(a.hora_saida)} às {horaCurta(a.hora_regresso)}</span>
          <span className="inline-flex items-center gap-1"><MapPin size={12} aria-hidden="true" /> {a.local}</span>
        </p>
      </div>
      <div className="text-right shrink-0">
        <p className="text-[13px] font-normal text-accent">{rotuloRelativo(a.dia, hoje)}</p>
        <p className="text-[13px] text-secondary">{dataPorExtenso(a.dia)}</p>
      </div>
    </div>
  );
}
