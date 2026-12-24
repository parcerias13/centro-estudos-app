'use client';

import { FILTRO_STAFF_AULAS } from '@/lib/staffAulas';
import { useState, useEffect, useCallback, useRef, Suspense } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { supabase } from '@/lib/supabase';
import { useStatusToast, StatusToast } from '@/lib/statusToast';
import { getHojeLisboa, horaLisboaDe, dataLisboaDe } from '@/lib/dataLisboa';
import { type PeriodoCustoFixo } from '@/lib/custos';
import { tipoNoMes } from '@/lib/remuneracaoProfessores';
import { janelaMesLisboa, somaMinutosFechados, formatarDuracao, type RegistoHoraProfessor } from '@/lib/registosHoras';
import {
  ArrowLeft, ChevronLeft, ChevronRight, Loader2, Clock, AlertTriangle, Lock, Plus, Pencil, Trash2, Save, X,
} from 'lucide-react';
import { startOfMonth, addMonths, format } from 'date-fns';
import { pt } from 'date-fns/locale';
import CampoData from '@/lib/CampoData';
import { useConfirmar } from '@/lib/ConfirmDialog';
import { mesDeAno } from '@/lib/formatoDatas';

function HorasTrabalhoContent() {
  const { toast, showError, showSuccess } = useStatusToast();
  const { confirmar, dialogoConfirmar } = useConfirmar();
  const searchParams = useSearchParams();
  const professorParamAplicadoRef = useRef(false);

  const [centroId, setCentroId] = useState<string | null>(null);
  const [currentMonth, setCurrentMonth] = useState(() => {
    const mesParam = searchParams.get('mes');
    if (mesParam && /^\d{4}-\d{2}$/.test(mesParam)) {
      const [a, m] = mesParam.split('-').map(Number);
      return startOfMonth(new Date(a, m - 1, 1));
    }
    const [ano, mes] = getHojeLisboa().split('-').map(Number);
    return startOfMonth(new Date(ano, mes - 1, 1));
  });

  const [professores, setProfessores] = useState<any[]>([]);
  const [selectedProfessorId, setSelectedProfessorId] = useState<string | null>(null);
  const [loadingProfessores, setLoadingProfessores] = useState(true);

  const [tipoNoMesSelecionado, setTipoNoMesSelecionado] = useState<'salario' | 'variavel'>('variavel');
  const [registos, setRegistos] = useState<RegistoHoraProfessor[]>([]);
  const [mesPago, setMesPago] = useState(false);
  const [loadingRegistos, setLoadingRegistos] = useState(false);

  const [formAbertoNovo, setFormAbertoNovo] = useState(false);
  const [novoDia, setNovoDia] = useState('');
  const [novoEntrada, setNovoEntrada] = useState('');
  const [novoSaida, setNovoSaida] = useState('');

  const [editandoId, setEditandoId] = useState<string | null>(null);
  const [editDia, setEditDia] = useState('');
  const [editEntrada, setEditEntrada] = useState('');
  const [editSaida, setEditSaida] = useState('');

  const [salvando, setSalvando] = useState(false);

  const ano = currentMonth.getFullYear();
  const mes = currentMonth.getMonth() + 1;
  const mesStr = `${ano}-${String(mes).padStart(2, '0')}`;

  useEffect(() => {
    supabase.auth.getUser().then(({ data: { user } }) => {
      setCentroId(user?.app_metadata?.centro_id ?? null);
    });
  }, []);

  useEffect(() => {
    if (!centroId) return;
    setLoadingProfessores(true);
    (async () => {
      const { data: staffData, error: errStaff } = await supabase
        .from('staff')
        .select('id, name')
        .eq('centro_id', centroId)
        .or(FILTRO_STAFF_AULAS)
        .order('name');
      if (errStaff) {
        showError('Erro ao carregar professores: ' + errStaff.message);
        setLoadingProfessores(false);
        return;
      }
      setProfessores(staffData || []);

      const professorParam = searchParams.get('professor');
      if (!professorParamAplicadoRef.current && professorParam) {
        professorParamAplicadoRef.current = true;
        if ((staffData || []).some((p) => p.id === professorParam)) {
          setSelectedProfessorId(professorParam);
          setLoadingProfessores(false);
          return;
        }
      }

      setSelectedProfessorId((atual) => atual ?? (staffData || [])[0]?.id ?? null);
      setLoadingProfessores(false);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [centroId]);

  // Tipo implícito (salário/variável) do professor selecionado, no mês selecionado.
  useEffect(() => {
    if (!selectedProfessorId) return;
    (async () => {
      const { data } = await supabase
        .from('periodos_valor_professor')
        .select('de, ate, valor')
        .eq('professor_id', selectedProfessorId)
        .eq('tipo', 'salario');
      const periodos: PeriodoCustoFixo[] = (data || []).map((p: any) => ({ de: p.de, ate: p.ate, valor: Number(p.valor) }));
      setTipoNoMesSelecionado(tipoNoMes(periodos, mesStr));
    })();
  }, [selectedProfessorId, mesStr]);

  const isFetchingRef = useRef(false);
  const fetchPendingRef = useRef(false);

  const fetchRegistos = useCallback(async () => {
    if (!selectedProfessorId || !centroId) {
      setRegistos([]);
      setMesPago(false);
      return;
    }
    if (isFetchingRef.current) {
      fetchPendingRef.current = true;
      return;
    }
    isFetchingRef.current = true;
    setLoadingRegistos(true);
    try {
      const { inicio, fim } = janelaMesLisboa(mesStr);
      const [{ data: registosData, error: errRegistos }, { data: pagamentoData, error: errPag }] = await Promise.all([
        supabase
          .from('registos_horas_professor')
          .select('id, professor_id, entrada, saida, minutos, origem')
          .eq('centro_id', centroId)
          .eq('professor_id', selectedProfessorId)
          .gte('entrada', inicio)
          .lt('entrada', fim)
          .order('entrada', { ascending: true }),
        supabase
          .from('pagamentos_professores')
          .select('pago')
          .eq('centro_id', centroId)
          .eq('professor_id', selectedProfessorId)
          .eq('ano', ano)
          .eq('mes', mes)
          .maybeSingle(),
      ]);

      if (errRegistos || errPag) {
        showError('Erro ao carregar registos: ' + (errRegistos || errPag)?.message);
        return;
      }

      setRegistos(
        (registosData || []).map((r: any) => ({
          id: r.id,
          professorId: r.professor_id,
          entrada: r.entrada,
          saida: r.saida,
          minutos: r.minutos == null ? null : Number(r.minutos),
          origem: r.origem,
        }))
      );
      setMesPago(!!pagamentoData?.pago);
    } finally {
      setLoadingRegistos(false);
      isFetchingRef.current = false;
      if (fetchPendingRef.current) {
        fetchPendingRef.current = false;
        fetchRegistos();
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedProfessorId, centroId, ano, mes, mesStr]);

  useEffect(() => { fetchRegistos(); }, [fetchRegistos]);

  const professorSelecionado = professores.find((p) => p.id === selectedProfessorId);
  const totalMinutos = somaMinutosFechados(registos);

  const fecharFormNovo = () => {
    setFormAbertoNovo(false);
    setNovoDia('');
    setNovoEntrada('');
    setNovoSaida('');
  };

  const handleAdicionarHoras = async () => {
    if (!selectedProfessorId || !novoDia || !novoEntrada || !novoSaida) {
      showError('Preenche o dia, a entrada e a saída.');
      return;
    }
    setSalvando(true);
    const { error } = await supabase.rpc('adicionar_horas_professor', {
      p_professor: selectedProfessorId,
      p_dia: novoDia,
      p_entrada: novoEntrada,
      p_saida: novoSaida,
    });
    setSalvando(false);
    if (error) {
      showError(error.message);
      return;
    }
    showSuccess('Horas adicionadas.');
    fecharFormNovo();
    fetchRegistos();
  };

  const abrirEdicao = (r: RegistoHoraProfessor) => {
    setEditandoId(r.id);
    setEditDia(dataLisboaDe(r.entrada));
    setEditEntrada(horaLisboaDe(r.entrada));
    setEditSaida(r.saida ? horaLisboaDe(r.saida) : '');
  };

  const fecharEdicao = () => {
    setEditandoId(null);
    setEditDia('');
    setEditEntrada('');
    setEditSaida('');
  };

  const handleCorrigir = async () => {
    if (!editandoId || !editDia || !editEntrada || !editSaida) {
      showError('Preenche o dia, a entrada e a saída.');
      return;
    }
    setSalvando(true);
    const { error } = await supabase.rpc('corrigir_horas_professor', {
      p_id: editandoId,
      p_dia: editDia,
      p_entrada: editEntrada,
      p_saida: editSaida,
    });
    setSalvando(false);
    if (error) {
      showError(error.message);
      return;
    }
    showSuccess('Registo corrigido.');
    fecharEdicao();
    fetchRegistos();
  };

  const handleApagar = async (id: string) => {
    if (!await confirmar({ titulo: 'Apagar registo de horas', mensagem: 'Apagar este registo de horas? Esta ação não pode ser desfeita.', confirmarTexto: 'Apagar registo', perigo: true })) return;
    const { error } = await supabase.rpc('apagar_horas_professor', { p_id: id });
    if (error) {
      showError(error.message);
      return;
    }
    showSuccess('Registo apagado.');
    fetchRegistos();
  };

  const classeCampo = 'w-full min-h-11 bg-surface border border-field-border text-primary px-3 rounded-lg text-[15px] transition-colors duration-150';
  const classeRotulo = 'block text-sm font-medium text-secondary mb-1.5';
  const nomeMes = format(currentMonth, "MMMM 'de' yyyy", { locale: pt });

  return (
    <main className="min-h-screen bg-page text-primary p-5 md:px-12 md:py-10 max-w-4xl mx-auto font-sans">
      <header className="mb-8">
        <Link href="/admin/equipa" className="inline-flex items-center gap-1.5 min-h-11 text-sm text-secondary hover:text-primary transition-colors duration-150">
          <ArrowLeft size={16} aria-hidden="true" /> Equipa
        </Link>
        <div className="flex flex-col sm:flex-row justify-between items-start sm:items-end gap-4">
          <div>
            <h1 className="font-serif font-semibold text-[30px] md:text-4xl tracking-[-0.015em] leading-[1.1]">Horas de trabalho</h1>
            <p className="text-secondary text-sm mt-1.5">
              {professorSelecionado ? `${professorSelecionado.name} · ` : ''}<span className="inline-block first-letter:uppercase">{nomeMes}</span>
            </p>
          </div>

          <div className="flex items-center bg-surface border border-field-border rounded-lg overflow-hidden">
            <button onClick={() => setCurrentMonth((prev) => addMonths(prev, -1))} aria-label="Mês anterior" className="min-h-11 min-w-11 flex items-center justify-center hover:bg-raised text-secondary hover:text-primary transition-colors duration-150">
              <ChevronLeft size={20} aria-hidden="true" />
            </button>
            <p className="px-3 text-sm font-medium text-primary first-letter:uppercase min-w-36 text-center">
              {mesDeAno(currentMonth.getFullYear(), currentMonth.getMonth() + 1)}
            </p>
            <button onClick={() => setCurrentMonth((prev) => addMonths(prev, 1))} aria-label="Mês seguinte" className="min-h-11 min-w-11 flex items-center justify-center hover:bg-raised text-secondary hover:text-primary transition-colors duration-150">
              <ChevronRight size={20} aria-hidden="true" />
            </button>
          </div>
        </div>
      </header>

      <section className="bg-surface border border-border rounded-[10px] p-5 md:p-6 mb-6">
        <label htmlFor="horas-professor" className={classeRotulo}>Professor</label>
        {loadingProfessores ? (
          <Loader2 className="animate-spin text-accent" size={20} aria-label="A carregar" />
        ) : (
          <select
            id="horas-professor"
            value={selectedProfessorId || ''}
            onChange={(e) => setSelectedProfessorId(e.target.value)}
            className={classeCampo}
          >
            {professores.length === 0 && <option value="">Sem professores</option>}
            {professores.map((p) => (
              <option key={p.id} value={p.id}>{p.name}</option>
            ))}
          </select>
        )}
        {tipoNoMesSelecionado === 'salario' && (
          <p className="text-[13px] text-info mt-3">
            Registo de presença: não entra no pagamento
          </p>
        )}
      </section>

      <section className="bg-surface border border-border rounded-[10px] p-5 md:p-6 mb-6 flex items-center justify-between flex-wrap gap-3">
        <div>
          <p className="text-[13px] text-secondary mb-1">Total do mês</p>
          <p className="serif-caderno text-[32px] leading-none text-accent tabular-nums">{formatarDuracao(totalMinutos)}</p>
        </div>
        {mesPago ? (
          <p className="text-[13px] text-warning flex items-center gap-1.5">
            <Lock size={14} aria-hidden="true" /> Mês pago: desmarca o pagamento em Pagamentos para corrigir
          </p>
        ) : (
          !formAbertoNovo && (
            <button
              type="button"
              onClick={() => { setFormAbertoNovo(true); setNovoDia(getHojeLisboa()); }}
              className="min-h-11 flex items-center gap-2 bg-accent hover:bg-accent-hover text-on-accent px-5 rounded-lg text-sm font-medium transition-colors duration-150"
            >
              <Plus size={16} aria-hidden="true" /> Adicionar horas
            </button>
          )
        )}
      </section>

      {formAbertoNovo && !mesPago && (
        <section className="bg-surface border border-border rounded-[10px] p-5 md:p-6 mb-6 space-y-4">
          <h2 className="font-serif font-semibold text-[18px]">Adicionar horas de {professorSelecionado?.name}</h2>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label htmlFor="novo-dia" className={classeRotulo}>Dia</label>
              <CampoData id="novo-dia" value={novoDia} onChange={(e) => setNovoDia(e.target.value)} className={classeCampo} />
            </div>
            <div>
              <label htmlFor="novo-entrada" className={classeRotulo}>Entrada</label>
              <input id="novo-entrada" type="time" value={novoEntrada} onChange={(e) => setNovoEntrada(e.target.value)} className={classeCampo} />
            </div>
            <div>
              <label htmlFor="novo-saida" className={classeRotulo}>Saída</label>
              <input id="novo-saida" type="time" value={novoSaida} onChange={(e) => setNovoSaida(e.target.value)} className={classeCampo} />
            </div>
          </div>
          <div className="flex gap-2">
            <button type="button" onClick={handleAdicionarHoras} disabled={salvando} className="flex-1 min-h-11 bg-accent hover:bg-accent-hover text-on-accent text-sm font-medium rounded-lg disabled:opacity-50 flex items-center justify-center gap-2 transition-colors duration-150">
              {salvando ? <Loader2 className="animate-spin" size={16} aria-hidden="true" /> : <Save size={16} aria-hidden="true" />} Guardar
            </button>
            <button type="button" onClick={fecharFormNovo} disabled={salvando} className="min-h-11 px-4 text-sm font-medium text-secondary hover:text-primary transition-colors duration-150">Cancelar</button>
          </div>
        </section>
      )}

      <div className="bg-surface border border-border rounded-[10px] relative min-h-32">
        {loadingRegistos && (
          <div className="absolute inset-0 bg-surface/80 flex items-center justify-center z-10 rounded-[10px]">
            <Loader2 className="animate-spin text-accent" size={28} aria-label="A carregar" />
          </div>
        )}
        {!loadingRegistos && registos.length === 0 ? (
          <p className="py-12 px-6 text-center text-secondary text-sm">
            Sem registos este mês.{!mesPago ? ' Usa «Adicionar horas» para registar um dia.' : ''}
          </p>
        ) : (
          <ul className="divide-y divide-divider">
            {registos.map((r) => (
              <li key={r.id} className="px-4 md:px-6 py-3.5">
                {editandoId === r.id ? (
                  <div className="space-y-3">
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div>
                        <label htmlFor="edit-dia" className={classeRotulo}>Dia</label>
                        <CampoData id="edit-dia" value={editDia} onChange={(e) => setEditDia(e.target.value)} className={classeCampo} />
                      </div>
                      <div>
                        <label htmlFor="edit-entrada" className={classeRotulo}>Entrada</label>
                        <input id="edit-entrada" type="time" value={editEntrada} onChange={(e) => setEditEntrada(e.target.value)} className={classeCampo} />
                      </div>
                      <div>
                        <label htmlFor="edit-saida" className={classeRotulo}>Saída</label>
                        <input id="edit-saida" type="time" value={editSaida} onChange={(e) => setEditSaida(e.target.value)} className={classeCampo} />
                      </div>
                    </div>
                    <div className="flex gap-2">
                      <button type="button" onClick={handleCorrigir} disabled={salvando} className="flex-1 min-h-11 bg-accent hover:bg-accent-hover text-on-accent text-sm font-medium rounded-lg disabled:opacity-50 flex items-center justify-center gap-2 transition-colors duration-150">
                        {salvando ? <Loader2 className="animate-spin" size={16} aria-hidden="true" /> : <Save size={16} aria-hidden="true" />} Guardar
                      </button>
                      <button type="button" onClick={fecharEdicao} disabled={salvando} className="min-h-11 px-4 text-sm font-medium text-secondary hover:text-primary flex items-center gap-1.5 transition-colors duration-150">
                        <X size={16} aria-hidden="true" /> Cancelar
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="flex items-center justify-between gap-3 flex-wrap">
                    <div className="min-w-0">
                      <p className="text-[15px] font-semibold text-primary">
                        {format(new Date(`${dataLisboaDe(r.entrada)}T00:00:00`), "d 'de' MMMM", { locale: pt })}
                      </p>
                      {r.saida ? (
                        <p className="text-[13px] text-secondary mt-0.5 tabular-nums">
                          {horaLisboaDe(r.entrada)} às {horaLisboaDe(r.saida)} · conta {formatarDuracao(r.minutos ?? 0)}
                        </p>
                      ) : (
                        <p className="text-[13px] text-warning mt-0.5 flex items-center gap-1.5 tabular-nums">
                          <AlertTriangle size={14} aria-hidden="true" /> em aberto desde {horaLisboaDe(r.entrada)}
                        </p>
                      )}
                      <span className="text-xs font-medium px-2 py-0.5 bg-raised text-secondary rounded-md inline-block mt-1.5">
                        {r.origem === 'toque' ? 'Toque' : r.origem === 'manual' ? 'Manual' : 'Direção'}
                      </span>
                    </div>
                    {!mesPago && (
                      <div className="flex items-center gap-1 shrink-0">
                        <button type="button" aria-label="Corrigir registo" onClick={() => abrirEdicao(r)} className="min-h-11 min-w-11 flex items-center justify-center text-secondary hover:text-accent transition-colors duration-150">
                          <Pencil size={16} aria-hidden="true" />
                        </button>
                        <button type="button" aria-label="Apagar registo" onClick={() => handleApagar(r.id)} className="min-h-11 min-w-11 flex items-center justify-center text-secondary hover:text-danger transition-colors duration-150">
                          <Trash2 size={16} aria-hidden="true" />
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>

      {dialogoConfirmar}
      <StatusToast toast={toast} />
    </main>
  );
}

export default function HorasTrabalhoPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-page flex items-center justify-center"><Loader2 className="animate-spin text-accent" aria-label="A carregar" /></div>}>
      <HorasTrabalhoContent />
    </Suspense>
  );
}
