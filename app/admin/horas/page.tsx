'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { supabase } from '@/lib/supabase';
import { useStatusToast, StatusToast } from '@/lib/statusToast';
import { getHojeLisboa, horaLisboaDe, dataLisboaDe } from '@/lib/dataLisboa';
import { janelaMesLisboa, somaMinutosFechados, formatarDuracao, type RegistoHoraProfessor } from '@/lib/registosHoras';
import { ChevronLeft, ChevronRight, Loader2, Lock, Plus } from 'lucide-react';
import { startOfMonth, addMonths, addDays, format } from 'date-fns';
import { pt } from 'date-fns/locale';
import { mesDeAno } from '@/lib/formatoDatas';

export default function HorasTrabalhoProfessorPage() {
  const { toast, showError, showSuccess } = useStatusToast();
  const [currentMonth, setCurrentMonth] = useState(() => startOfMonth(new Date()));
  const [professorId, setProfessorId] = useState<string | null>(null);
  const [registos, setRegistos] = useState<RegistoHoraProfessor[]>([]);
  const [loading, setLoading] = useState(true);

  const [diaForm, setDiaForm] = useState<'hoje' | 'ontem'>('hoje');
  const [entradaForm, setEntradaForm] = useState('');
  const [saidaForm, setSaidaForm] = useState('');
  const [salvando, setSalvando] = useState(false);

  const ano = currentMonth.getFullYear();
  const mes = currentMonth.getMonth() + 1;
  const mesStr = `${ano}-${String(mes).padStart(2, '0')}`;
  const mesAtualLisboa = getHojeLisboa().slice(0, 7);
  const isMesAtual = mesStr === mesAtualLisboa;

  useEffect(() => {
    supabase.auth.getUser().then(({ data: { user } }) => {
      setProfessorId(user?.id ?? null);
    });
  }, []);

  const isFetchingRef = useRef(false);
  const fetchPendingRef = useRef(false);

  const fetchRegistos = useCallback(async () => {
    if (!professorId) return;
    if (isFetchingRef.current) {
      fetchPendingRef.current = true;
      return;
    }
    isFetchingRef.current = true;
    setLoading(true);
    try {
      const { inicio, fim } = janelaMesLisboa(mesStr);
      const { data, error } = await supabase
        .from('registos_horas_professor')
        .select('id, professor_id, entrada, saida, minutos, origem')
        .eq('professor_id', professorId)
        .gte('entrada', inicio)
        .lt('entrada', fim)
        .order('entrada', { ascending: true });
      if (error) {
        showError('Erro ao carregar os registos: ' + error.message);
        return;
      }
      setRegistos(
        (data || []).map((r: any) => ({
          id: r.id,
          professorId: r.professor_id,
          entrada: r.entrada,
          saida: r.saida,
          minutos: r.minutos == null ? null : Number(r.minutos),
          origem: r.origem,
        }))
      );
    } finally {
      setLoading(false);
      isFetchingRef.current = false;
      if (fetchPendingRef.current) {
        fetchPendingRef.current = false;
        fetchRegistos();
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [professorId, mesStr]);

  useEffect(() => { fetchRegistos(); }, [fetchRegistos]);

  const totalMinutos = somaMinutosFechados(registos);

  const handleRegistarHorasEmFalta = async () => {
    if (!entradaForm || !saidaForm) {
      showError('Indica a hora de entrada e de saída.');
      return;
    }
    const hojeISO = getHojeLisboa();
    const dia = diaForm === 'hoje' ? hojeISO : format(addDays(new Date(`${hojeISO}T00:00:00`), -1), 'yyyy-MM-dd');

    setSalvando(true);
    const { error } = await supabase.rpc('registar_horas_em_falta', {
      p_dia: dia,
      p_entrada: entradaForm,
      p_saida: saidaForm,
    });
    setSalvando(false);

    if (error) {
      showError(error.message);
      return;
    }
    showSuccess('Horas registadas.');
    setEntradaForm('');
    setSaidaForm('');
    fetchRegistos();
  };

  const classeCampo = 'w-full min-h-11 bg-surface border border-field-border text-primary px-3 rounded-lg text-[15px] transition-colors duration-150';
  const classeRotulo = 'block text-sm font-medium text-secondary mb-1.5';
  const nomeMes = format(currentMonth, "MMMM 'de' yyyy", { locale: pt });

  return (
    <main className="min-h-screen bg-page text-primary p-5 md:px-12 md:py-10 max-w-3xl mx-auto font-sans">
      <header className="flex flex-col sm:flex-row justify-between items-start sm:items-end mb-8 gap-4">
        <div>
          <h1 className="font-serif font-semibold text-[30px] md:text-4xl tracking-[-0.015em] leading-[1.1]">Horas de trabalho</h1>
          <p className="text-secondary text-sm mt-1.5">
            <span className="inline-block first-letter:uppercase">{nomeMes}</span> · {registos.length} {registos.length === 1 ? 'registo' : 'registos'}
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
      </header>

      <section className="bg-surface border border-border rounded-[10px] p-5 md:p-6 mb-6">
        <p className="text-[13px] text-secondary">Total do mês</p>
        <p className="serif-caderno text-[40px] leading-none text-accent mt-2 tabular-nums">{formatarDuracao(totalMinutos)}</p>
      </section>

      {isMesAtual && (
        <section className="bg-surface border border-border rounded-[10px] p-5 md:p-6 mb-6">
          <h2 className="font-serif font-semibold text-[18px] mb-4">Registar horas em falta</h2>
          <div className="space-y-4">
            <div>
              <label htmlFor="horas-dia" className={classeRotulo}>Dia</label>
              <select
                id="horas-dia"
                value={diaForm}
                onChange={(e) => setDiaForm(e.target.value as 'hoje' | 'ontem')}
                className={classeCampo}
              >
                <option value="hoje">Hoje</option>
                <option value="ontem">Ontem</option>
              </select>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="horas-entrada" className={classeRotulo}>Entrada</label>
                <input id="horas-entrada" type="time" value={entradaForm} onChange={(e) => setEntradaForm(e.target.value)} className={classeCampo} />
              </div>
              <div>
                <label htmlFor="horas-saida" className={classeRotulo}>Saída</label>
                <input id="horas-saida" type="time" value={saidaForm} onChange={(e) => setSaidaForm(e.target.value)} className={classeCampo} />
              </div>
            </div>
            <button
              type="button"
              onClick={handleRegistarHorasEmFalta}
              disabled={salvando}
              className="w-full min-h-11 bg-accent hover:bg-accent-hover text-on-accent px-5 rounded-lg font-medium text-sm flex items-center justify-center gap-2 transition-colors duration-150 disabled:opacity-50"
            >
              {salvando ? <Loader2 className="animate-spin" size={16} aria-hidden="true" /> : <Plus size={16} aria-hidden="true" />} Registar
            </button>
            <p className="text-[13px] text-secondary">
              Só hoje e ontem. Para outros dias, fala com a direção. Fica marcado como registo manual.
            </p>
          </div>
        </section>
      )}

      {!isMesAtual && (
        <p className="text-[13px] text-secondary flex items-center gap-1.5 mb-6">
          <Lock size={14} aria-hidden="true" /> Mês anterior: só leitura
        </p>
      )}

      <div className="bg-surface border border-border rounded-[10px] relative min-h-32">
        {loading && (
          <div className="absolute inset-0 bg-surface/80 flex items-center justify-center z-10 rounded-[10px]">
            <Loader2 className="animate-spin text-accent" size={28} aria-label="A carregar" />
          </div>
        )}
        {!loading && registos.length === 0 ? (
          <p className="py-12 px-6 text-center text-secondary text-sm">
            Sem registos este mês.{isMesAtual ? ' Quando marcares a entrada, aparece aqui.' : ''}
          </p>
        ) : (
          <ul className="divide-y divide-divider">
            {registos.map((r) => (
              <li key={r.id} className="px-4 md:px-6 py-3.5 flex items-center justify-between gap-3 flex-wrap">
                <div className="min-w-0">
                  <p className="text-[15px] font-semibold">
                    {format(new Date(`${dataLisboaDe(r.entrada)}T00:00:00`), "d 'de' MMMM", { locale: pt })}
                  </p>
                  {r.saida ? (
                    <p className="text-[13px] text-secondary mt-0.5 tabular-nums">
                      {horaLisboaDe(r.entrada)} às {horaLisboaDe(r.saida)} · conta {formatarDuracao(r.minutos ?? 0)}
                    </p>
                  ) : (
                    <p className="text-[13px] text-warning mt-0.5 tabular-nums">em aberto desde {horaLisboaDe(r.entrada)}</p>
                  )}
                </div>
                {r.origem !== 'toque' && (
                  <span className="text-xs font-medium px-2 py-0.5 bg-raised text-secondary rounded-md shrink-0">
                    {r.origem === 'manual' ? 'Manual' : 'Direção'}
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>

      <StatusToast toast={toast} />
    </main>
  );
}
