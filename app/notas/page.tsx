'use client';

import { useState, useEffect, useCallback } from 'react';
import { supabase } from '@/lib/supabase';
import Link from 'next/link';
import { useStatusToast, StatusToast } from '@/lib/statusToast';
import { getAnoLetivoAtual } from '@/lib/anoLetivo';
import { calcularEstadoNota, getEscalaTeste, getEscalaPeriodo } from '@/lib/notas';
import { getHojeLisboa } from '@/lib/dataLisboa';
import { ABERTURA_PERIODOS, periodoJaAbriu } from '@/lib/periodos';
import { disciplinasParaAno, foraDoAno } from '@/lib/disciplinas';
import {
  Loader2, ClipboardList, Lock, Clock, CheckCircle2, Plus, X, AlertTriangle,
} from 'lucide-react';
import CabecalhoAluno from '@/lib/CabecalhoAluno';
import { format } from 'date-fns';

type EstadoTeste = 'confirmada' | 'aguarda_staff' | 'por_confirmar' | 'sem_nota' | 'agendado';
type EstadoPeriodo = 'bloqueado' | 'vazio' | 'confirmada' | 'aguarda_staff' | 'por_confirmar';

function estadoCartaoTeste(exam: any, userId: string | null, hoje: string): EstadoTeste {
  const semNota = exam.nota_valor === null || exam.nota_valor === undefined;
  if (semNota) {
    return exam.date > hoje ? 'agendado' : 'sem_nota';
  }
  if (exam.nota_confirmada) return 'confirmada';
  if (exam.nota_reportada_por !== userId) return 'aguarda_staff';
  return 'por_confirmar';
}

function estadoCelulaPeriodo(linha: any | undefined, periodo: 1 | 2 | 3, anoLetivo: string, userId: string | null): EstadoPeriodo {
  if (!periodoJaAbriu(periodo, anoLetivo)) return 'bloqueado';
  if (!linha) return 'vazio';
  if (linha.nota_confirmada) return 'confirmada';
  if (linha.nota_reportada_por !== userId) return 'aguarda_staff';
  return 'por_confirmar';
}

function dataAberturaPeriodo(periodo: 1 | 2 | 3, anoLetivo: string): string {
  const [anoInicio] = anoLetivo.split('/').map(Number);
  const cfg = ABERTURA_PERIODOS[periodo];
  const ano = cfg.anoDoAnoLetivo === 'fim' ? anoInicio + 1 : anoInicio;
  return `${String(cfg.dia).padStart(2, '0')}/${String(cfg.mes).padStart(2, '0')}/${ano}`;
}

export default function AsMinhasNotas() {
  const { toast, showError, showSuccess } = useStatusToast();

  const [loading, setLoading] = useState(true);
  const [aluno, setAluno] = useState<any>(null);
  const [exams, setExams] = useState<any[]>([]);
  const [subjects, setSubjects] = useState<any[]>([]);
  const [notasPeriodo, setNotasPeriodo] = useState<any[]>([]);

  const [userId, setUserId] = useState<string | null>(null);
  const [centroId, setCentroId] = useState<string | null>(null);
  const [role, setRole] = useState<string | null>(null);

  const [valoresTeste, setValoresTeste] = useState<Record<string, string>>({});
  const [salvandoTeste, setSalvandoTeste] = useState<string | null>(null);

  const [valoresPeriodo, setValoresPeriodo] = useState<Record<string, string>>({});
  const [celulaAberta, setCelulaAberta] = useState<string | null>(null);
  const [salvandoPeriodo, setSalvandoPeriodo] = useState<string | null>(null);

  const anoLetivoAtual = getAnoLetivoAtual();
  const hoje = getHojeLisboa();

  const fetchTudo = useCallback(async () => {
    setLoading(true);
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) { window.location.href = '/login'; return; }

    const centro_id = user.app_metadata?.centro_id ?? null;
    setUserId(user.id);
    setCentroId(centro_id);
    setRole(user.app_metadata?.role?.toLowerCase() ?? null);

    if (!centro_id) {
      showError('Não foi possível identificar o centro. Recarrega a página e tenta novamente.');
      setLoading(false);
      return;
    }

    const [
      { data: alunoData },
      { data: examsData },
      { data: subjectsData },
      { data: notasPeriodoData },
    ] = await Promise.all([
      supabase.from('alunos').select('nome, ano_escolar').eq('id', user.id).maybeSingle(),
      supabase.from('exams').select('*').eq('aluno_id', user.id).eq('centro_id', centro_id).order('date', { ascending: false }),
      supabase.from('subjects').select('id, name, anos_aplicaveis').eq('centro_id', centro_id).order('name'),
      supabase.from('notas_periodo').select('*').eq('aluno_id', user.id).eq('centro_id', centro_id).eq('ano_letivo', anoLetivoAtual),
    ]);

    setAluno(alunoData || null);
    setExams(examsData || []);
    setSubjects(subjectsData || []);
    setNotasPeriodo(notasPeriodoData || []);
    setLoading(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => { fetchTudo(); }, [fetchTudo]);

  // --- NOTAS DE TESTES ---
  const handleGuardarNotaTeste = async (exam: any) => {
    const bruto = (valoresTeste[exam.id] ?? '').trim();
    const valor = bruto === '' ? null : parseFloat(bruto);
    if (bruto !== '' && (valor === null || isNaN(valor))) {
      showError('Valor de nota inválido.');
      return;
    }

    const { escala, min, max } = getEscalaTeste(aluno?.ano_escolar);
    if (valor !== null && (valor < min || valor > max)) {
      showError(`A nota tem de estar entre ${min} e ${max} (escala /${escala}).`);
      return;
    }

    setSalvandoTeste(exam.id);
    const payload: Record<string, any> = {
      nota_valor: valor,
      nota_escala: valor === null ? exam.nota_escala : escala,
      ...calcularEstadoNota(role, userId),
    };
    const { data, error } = await supabase.from('exams').update(payload).eq('id', exam.id).select();
    setSalvandoTeste(null);

    if (error) {
      // Inclui as mensagens do trigger de proteção (ex: "só podes registar a
      // partir do dia do teste") — a UI tenta concordar com o trigger, mas
      // se discordarem, é sempre a mensagem dele que aparece aqui.
      showError(error.message);
      return;
    }
    // RLS/trigger podem filtrar a linha em silêncio (sem erro) — nunca
    // assumir sucesso só por não haver `error`.
    if (!data || data.length === 0) {
      showError('Não foi possível guardar esta nota.');
      return;
    }
    setExams((prev) => prev.map((e) => (e.id === exam.id ? data[0] : e)));
    showSuccess('Nota guardada.');
  };

  // --- NOTAS DE PERÍODO ---
  const handleGuardarNotaPeriodo = async (disciplinaId: number, periodo: number) => {
    const key = `${disciplinaId}-${periodo}`;
    const bruto = (valoresPeriodo[key] ?? '').trim();
    const linhaExistente = notasPeriodo.find((n) => n.disciplina_id === disciplinaId && n.periodo === periodo);

    if (bruto === '') {
      if (linhaExistente) {
        // O aluno não tem DELETE em notas_periodo (só professor/secretária) —
        // esvaziar o campo nunca apaga nada. Repõe o valor gravado (o input é
        // controlado, por isso remover o rascunho já o faz mostrar de novo
        // linha.nota) em vez de deixar o campo vazio a mentir sobre o estado.
        setValoresPeriodo((prev) => { const cp = { ...prev }; delete cp[key]; return cp; });
        showError('Para remover esta nota, pede a um professor.');
      } else {
        showError('Introduz um valor.');
      }
      return;
    }

    const nota = parseInt(bruto, 10);
    if (isNaN(nota)) {
      showError('Valor de nota inválido.');
      return;
    }

    const { escala, min, max } = getEscalaPeriodo(aluno?.ano_escolar);
    if (nota < min || nota > max) {
      showError(`A nota tem de estar entre ${min} e ${max} (escala /${escala}).`);
      return;
    }

    if (!centroId || !userId) {
      showError('Não foi possível identificar o centro. Recarrega a página e tenta novamente.');
      return;
    }

    setSalvandoPeriodo(key);
    const payload = {
      centro_id: centroId,
      aluno_id: userId,
      disciplina_id: disciplinaId,
      ano_letivo: anoLetivoAtual,
      periodo,
      nota,
      nota_escala: escala,
      ...calcularEstadoNota(role, userId),
    };
    const { data, error } = await supabase
      .from('notas_periodo')
      .upsert(payload, { onConflict: 'aluno_id,disciplina_id,ano_letivo,periodo' })
      .select();
    setSalvandoPeriodo(null);

    if (error) {
      showError(error.message);
      return;
    }
    if (!data || data.length === 0) {
      showError('Não foi possível guardar esta nota.');
      return;
    }
    setNotasPeriodo((prev) => {
      const semAntiga = prev.filter((n) => !(n.disciplina_id === disciplinaId && n.periodo === periodo));
      return [...semAntiga, data[0]];
    });
    setValoresPeriodo((prev) => {
      const cp = { ...prev };
      delete cp[key];
      return cp;
    });
    setCelulaAberta(null);
    showSuccess('Nota guardada.');
  };

  if (loading) return <div className="min-h-screen bg-page flex items-center justify-center"><Loader2 className="animate-spin text-accent" size={32} /></div>;

  // Histórico nunca desaparece: uma disciplina com nota de período já
  // lançada continua na grelha mesmo que deixe de se aplicar ao ano atual
  // (fica marcada "fora do ano" — ver foraDoAno() abaixo).
  const idsComHistorico = [...new Set(notasPeriodo.map((n: any) => n.disciplina_id))];
  const disciplinasAplicaveis = disciplinasParaAno(subjects, aluno?.ano_escolar ?? null, idsComHistorico);

  const classeCampoNota = 'bg-surface border border-field-border rounded-lg text-center tabular-nums font-semibold text-primary text-[16px] min-h-11 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-50';
  const classeBotaoGuardar = 'min-h-11 min-w-11 px-4 flex items-center justify-center gap-1.5 bg-accent hover:bg-accent-hover text-on-accent text-[15px] font-medium rounded-lg transition-colors duration-150 disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent';
  const escalaPeriodoAluno = getEscalaPeriodo(aluno?.ano_escolar);

  return (
    <main className="min-h-screen bg-page text-primary px-[18px] py-5 md:px-6 md:py-10 pb-20 font-sans">
      <div className="max-w-xl mx-auto space-y-8">
        <CabecalhoAluno
          titulo="As minhas notas"
          icone={<ClipboardList className="text-accent shrink-0" size={26} aria-hidden="true" />}
          linha={`Ano letivo ${anoLetivoAtual}`}
        />

        {/* NOTAS DE TESTES */}
        <section className="space-y-3" aria-labelledby="notas-testes-titulo">
          <h2 id="notas-testes-titulo" className="font-serif font-semibold text-[21px] text-primary">Notas de testes</h2>

          {exams.length === 0 ? (
            <p className="bg-surface border border-border rounded-[10px] px-5 py-6 text-[15px] text-secondary">
              Ainda não há testes registados. Marca os teus testes na <Link href="/agenda" className="text-accent font-medium underline underline-offset-2">agenda</Link>.
            </p>
          ) : (
            <ul className="bg-surface border border-border rounded-[10px] divide-y divide-divider">
              {exams.map((exam) => {
                const estado = estadoCartaoTeste(exam, userId, hoje);
                const escalaExibida = exam.nota_valor != null ? exam.nota_escala : getEscalaTeste(aluno?.ano_escolar).escala;
                const aGuardar = salvandoTeste === exam.id;

                return (
                  <li key={exam.id} className="px-[14px] md:px-6 py-3.5 space-y-3">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <h3 className="font-semibold text-[15px] text-primary break-words">{exam.subject_name}</h3>
                        <p className="text-[13px] text-secondary break-words tabular-nums">
                          {format(new Date(exam.date + 'T00:00:00'), 'dd/MM/yyyy')}{exam.topics ? ` · ${exam.topics}` : ''}
                        </p>
                      </div>
                      {estado === 'confirmada' && (
                        <span className="shrink-0 inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-xs font-medium bg-success-bg text-success">
                          <CheckCircle2 size={12} aria-hidden="true" /> Confirmada
                        </span>
                      )}
                      {estado === 'aguarda_staff' && (
                        <span className="shrink-0 inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-xs font-medium bg-warning-bg text-warning">
                          <Clock size={12} aria-hidden="true" /> Aguarda confirmação
                        </span>
                      )}
                      {estado === 'por_confirmar' && (
                        <span className="shrink-0 inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-xs font-medium bg-warning-bg text-warning">
                          <Clock size={12} aria-hidden="true" /> Por confirmar
                        </span>
                      )}
                    </div>

                    {estado === 'agendado' && (
                      <p className="text-[14px] text-secondary">Podes registar a nota depois do teste.</p>
                    )}

                    {(estado === 'confirmada' || estado === 'aguarda_staff') && (
                      <div className="flex items-center gap-2 text-secondary">
                        <Lock size={14} className="text-secondary" aria-hidden="true" />
                        <span className="tabular-nums font-semibold text-[20px] text-primary">{exam.nota_valor}</span>
                        <span className="text-[14px] text-secondary">/{escalaExibida}</span>
                      </div>
                    )}

                    {(estado === 'por_confirmar' || estado === 'sem_nota') && (
                      <div className="flex items-center gap-3 flex-wrap">
                        <div className="flex items-center gap-2">
                          <label htmlFor={`nota-teste-${exam.id}`} className="sr-only">Nota do teste de {exam.subject_name}</label>
                          <input
                            id={`nota-teste-${exam.id}`}
                            type="number"
                            step="0.01"
                            min={getEscalaTeste(aluno?.ano_escolar).min}
                            max={getEscalaTeste(aluno?.ano_escolar).max}
                            value={valoresTeste[exam.id] ?? (exam.nota_valor?.toString() ?? '')}
                            onChange={(e) => setValoresTeste((prev) => ({ ...prev, [exam.id]: e.target.value }))}
                            placeholder="—"
                            disabled={aGuardar}
                            className={`${classeCampoNota} w-24 px-3`}
                          />
                          <span className="text-[14px] text-secondary">/{escalaExibida}</span>
                        </div>
                        <button onClick={() => handleGuardarNotaTeste(exam)} disabled={aGuardar} className={classeBotaoGuardar}>
                          {aGuardar ? <Loader2 size={14} className="animate-spin" /> : null}
                          Guardar
                        </button>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        {/* NOTAS DE PERÍODO */}
        <section className="space-y-3" aria-labelledby="notas-periodo-titulo">
          <h2 id="notas-periodo-titulo" className="font-serif font-semibold text-[21px] text-primary">Notas de período</h2>

          {disciplinasAplicaveis.length === 0 ? (
            <p className="bg-surface border border-border rounded-[10px] px-5 py-6 text-[15px] text-secondary">Não há disciplinas aplicáveis ao teu ano.</p>
          ) : (
            <ul className="bg-surface border border-border rounded-[10px] divide-y divide-border">
              {disciplinasAplicaveis.map((disciplina: any) => (
                <li key={disciplina.id} className="px-[14px] md:px-6 py-3.5">
                  <h3 className="font-semibold text-[15px] text-primary break-words flex flex-wrap items-center gap-2">
                    {disciplina.name}
                    {foraDoAno(disciplina, aluno?.ano_escolar ?? null) && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-xs font-medium bg-warning-bg text-warning" title="Já não se aplica ao teu ano atual — continua visível por teres notas aqui.">
                        <AlertTriangle size={12} aria-hidden="true" /> Fora do ano
                      </span>
                    )}
                  </h3>
                  <div className="mt-1 divide-y divide-divider">
                    {([1, 2, 3] as const).map((periodo) => {
                      const linha = notasPeriodo.find((n) => n.disciplina_id === disciplina.id && n.periodo === periodo);
                      const estado = estadoCelulaPeriodo(linha, periodo, anoLetivoAtual, userId);
                      const key = `${disciplina.id}-${periodo}`;
                      const aGuardar = salvandoPeriodo === key;

                      return (
                        <div key={periodo} className="flex items-center justify-between gap-3 min-h-11 py-1.5">
                          <span className="text-[14px] text-secondary shrink-0">{periodo}.º período</span>

                          <div className="flex items-center justify-end gap-2 flex-wrap min-w-0">
                            {estado === 'bloqueado' && (
                              <span className="flex items-center gap-1.5 text-[13px] text-secondary tabular-nums" title={`Disponível a partir de ${dataAberturaPeriodo(periodo, anoLetivoAtual)}`}>
                                <Lock size={13} aria-hidden="true" /> a partir de {dataAberturaPeriodo(periodo, anoLetivoAtual)}
                              </span>
                            )}

                            {estado === 'vazio' && celulaAberta !== key && (
                              <button
                                onClick={() => setCelulaAberta(key)}
                                aria-label={`Adicionar nota do ${periodo}.º período a ${disciplina.name}`}
                                className="min-h-11 px-3 flex items-center gap-1.5 text-[15px] font-medium text-accent rounded-lg hover:bg-raised transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                              >
                                <Plus size={16} aria-hidden="true" /> Adicionar
                              </button>
                            )}

                            {estado === 'vazio' && celulaAberta === key && (
                              <>
                                <input
                                  type="number"
                                  step="1"
                                  min={escalaPeriodoAluno.min}
                                  max={escalaPeriodoAluno.max}
                                  value={valoresPeriodo[key] ?? ''}
                                  onChange={(e) => setValoresPeriodo((prev) => ({ ...prev, [key]: e.target.value }))}
                                  disabled={aGuardar}
                                  aria-label={`Nota do ${periodo}.º período a ${disciplina.name}`}
                                  className={`${classeCampoNota} w-16`}
                                  autoFocus
                                />
                                <span className="text-[14px] text-secondary">/{escalaPeriodoAluno.escala}</span>
                                <button onClick={() => handleGuardarNotaPeriodo(disciplina.id, periodo)} disabled={aGuardar} className={classeBotaoGuardar}>
                                  {aGuardar ? <Loader2 size={14} className="animate-spin" /> : 'Guardar'}
                                </button>
                                <button
                                  onClick={() => { setCelulaAberta(null); setValoresPeriodo((prev) => { const cp = { ...prev }; delete cp[key]; return cp; }); }}
                                  disabled={aGuardar}
                                  aria-label="Cancelar"
                                  className="min-w-11 min-h-11 flex items-center justify-center rounded-lg text-secondary hover:text-danger transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                                >
                                  <X size={18} aria-hidden="true" />
                                </button>
                              </>
                            )}

                            {(estado === 'confirmada' || estado === 'aguarda_staff') && (
                              <span className="flex items-center gap-2 tabular-nums">
                                <span className={`text-[13px] ${estado === 'confirmada' ? 'text-success' : 'text-warning'}`}>
                                  {estado === 'confirmada' ? '● Confirmada' : '● Aguarda confirmação'}
                                </span>
                                <span className="font-semibold text-[16px] text-primary">{linha.nota}<span className="text-[13px] font-normal text-secondary">/{linha.nota_escala}</span></span>
                              </span>
                            )}

                            {estado === 'por_confirmar' && (
                              <>
                                <span className="text-[13px] text-warning">○ Por confirmar</span>
                                <input
                                  type="number"
                                  step="1"
                                  min={escalaPeriodoAluno.min}
                                  max={escalaPeriodoAluno.max}
                                  value={valoresPeriodo[key] ?? linha.nota.toString()}
                                  onChange={(e) => setValoresPeriodo((prev) => ({ ...prev, [key]: e.target.value }))}
                                  disabled={aGuardar}
                                  aria-label={`Nota do ${periodo}.º período a ${disciplina.name}`}
                                  className={`${classeCampoNota} w-16`}
                                />
                                <span className="text-[14px] text-secondary">/{linha.nota_escala}</span>
                                <button onClick={() => handleGuardarNotaPeriodo(disciplina.id, periodo)} disabled={aGuardar} className={classeBotaoGuardar}>
                                  {aGuardar ? <Loader2 size={14} className="animate-spin" /> : 'Guardar'}
                                </button>
                              </>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </li>
              ))}
            </ul>
          )}
          <p className="text-[13px] text-secondary">● confirmada pelo centro &nbsp;·&nbsp; ○ por confirmar</p>
        </section>
      </div>

      <StatusToast toast={toast} />
    </main>
  );
}
