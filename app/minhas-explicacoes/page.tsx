'use client';

import { pl } from '@/lib/plural';
import { useCallback, useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { useStatusToast, StatusToast } from '@/lib/statusToast';
import { getHojeLisboa, dataLisboaDe, horaLisboaDe } from '@/lib/dataLisboa';
import { format } from 'date-fns';
import { pt } from 'date-fns/locale';
import { CalendarX, Clock, GraduationCap, Loader2, Users, X } from 'lucide-react';
import CabecalhoAluno from '@/lib/CabecalhoAluno';

const MOTIVO_MAX = 300;

type Explicacao = {
  explicacao_id: string;
  data: string;
  hora_inicio: string;
  horas: number;
  disciplina: string;
  professor: string;
  fixa: boolean;
  grupo: boolean;
  estado: 'ativa' | 'dada' | 'cancelada' | 'cancelada_por_mim';
  cancelamento_tardio: boolean;
  limite_gratis: string;
  pode_cancelar: boolean;
  cancelamento_ativo: boolean;
  gratis_horas: number;
};

/** "segunda-feira, 12 de outubro às 14:00" — sempre a partir da hora de
 * Lisboa do instante (nunca do fuso do browser), mesma convenção de
 * lib/formatoAlteracoes.ts. */
function formatarLimiteGratis(iso: string): string {
  const data = dataLisboaDe(iso);
  const hora = horaLisboaDe(iso);
  const extenso = format(new Date(`${data}T00:00:00`), "EEEE, d 'de' MMMM", { locale: pt });
  return `${extenso} às ${hora}`;
}

function formatarDataCurta(dataISO: string): string {
  return format(new Date(`${dataISO}T00:00:00`), "EEEE, d 'de' MMMM", { locale: pt });
}

function capitalizar(s: string): string {
  return s.length > 0 ? s.charAt(0).toUpperCase() + s.slice(1) : s;
}

export default function MinhasExplicacoesPage() {
  const { toast, showError, showSuccess } = useStatusToast();
  const [loading, setLoading] = useState(true);
  const [sessoes, setSessoes] = useState<Explicacao[]>([]);
  const [sheetAberta, setSheetAberta] = useState<Explicacao | null>(null);
  const [motivo, setMotivo] = useState('');
  const [enviando, setEnviando] = useState(false);

  const carregar = useCallback(async () => {
    setLoading(true);
    const { data, error } = await supabase.rpc('minhas_explicacoes');
    if (error) {
      showError('Não foi possível carregar as tuas explicações: ' + error.message);
      setSessoes([]);
    } else {
      const lista = (data || []) as Explicacao[];
      lista.sort((a, b) => (a.data + a.hora_inicio).localeCompare(b.data + b.hora_inicio));
      setSessoes(lista);
    }
    setLoading(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    supabase.auth.getUser().then(({ data: { user } }) => {
      if (!user) { window.location.href = '/login'; return; }
      carregar();
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const hoje = getHojeLisboa();
  const horaAgora = horaLisboaDe(new Date());

  const abrirSheet = (sessao: Explicacao) => {
    setMotivo('');
    setSheetAberta(sessao);
  };

  const handleConfirmarCancelamento = async () => {
    if (!sheetAberta || enviando) return;
    setEnviando(true);
    try {
      const { data, error } = await supabase.rpc('cancelar_explicacao_aluno', {
        p_explicacao: sheetAberta.explicacao_id,
        p_motivo: motivo.trim() || null,
      });
      setSheetAberta(null);
      if (error) {
        showError(error.message);
        return;
      }
      showSuccess(data?.cobrada ? 'Sessão cancelada. Será cobrada à família.' : 'Sessão cancelada.');
      carregar();
    } finally {
      setEnviando(false);
    }
  };

  const sessoesPorDia = sessoes.reduce<Record<string, Explicacao[]>>((grupos, s) => {
    (grupos[s.data] ||= []).push(s);
    return grupos;
  }, {});
  const dias = Object.keys(sessoesPorDia).sort();

  if (loading) {
    return <div className="min-h-screen bg-page flex items-center justify-center"><Loader2 className="animate-spin text-accent" /></div>;
  }

  const aVir = sessoes.filter((x) => x.estado === 'ativa' && (x.data > hoje || (x.data === hoje && x.hora_inicio.slice(0, 5) >= horaAgora))).length;

  return (
    <main className="min-h-screen bg-page text-primary px-[18px] py-5 md:px-6 md:py-10 pb-20 font-sans">
      <div className="max-w-xl mx-auto space-y-6">
        <CabecalhoAluno
          titulo="As minhas explicações"
          icone={<GraduationCap className="text-accent shrink-0" size={26} aria-hidden="true" />}
          linha={sessoes.length === 0 ? 'Sessões marcadas e cancelamentos' : `${aVir} ${aVir === 1 ? 'sessão por vir' : 'sessões por vir'}`}
        />

        {sessoes.length === 0 ? (
          <p className="bg-surface border border-border rounded-[10px] px-5 py-8 text-center text-[15px] text-secondary">
            Não tens explicações marcadas. Quando o centro marcar uma, aparece aqui.
          </p>
        ) : (
          <div className="bg-surface border border-border rounded-[10px]">
            {dias.map((dia, i) => (
              <section key={dia} className={i > 0 ? 'border-t border-border' : ''}>
                <h2 className="font-serif font-semibold text-[18px] text-primary first-letter:uppercase break-words px-[14px] md:px-6 pt-4 pb-1">
                  {dia === hoje ? 'Hoje' : formatarDataCurta(dia)}
                </h2>
                <ul className="divide-y divide-divider">
                  {sessoesPorDia[dia].map((s) => {
                    const jaPassou = s.data === hoje && s.hora_inicio.slice(0, 5) < horaAgora;
                    return (
                      <SessaoCard
                        key={s.explicacao_id}
                        sessao={s}
                        passou={jaPassou}
                        onCancelar={() => abrirSheet(s)}
                      />
                    );
                  })}
                </ul>
              </section>
            ))}
          </div>
        )}
      </div>

      {sheetAberta && (
        <FolhaCancelamento
          sessao={sheetAberta}
          motivo={motivo}
          onMotivoChange={setMotivo}
          enviando={enviando}
          onConfirmar={handleConfirmarCancelamento}
          onFechar={() => setSheetAberta(null)}
        />
      )}

      <StatusToast toast={toast} />
    </main>
  );
}

// Numa sessão ainda 'ativa' (por cancelar), explicacoes_alunos.cancelamento_tardio
// é só o valor por omissão (false) — só fica certo DEPOIS de cancelar_explicacao_aluno
// decidir. Para mostrar a mensagem certa antes de cancelar, a única fonte é
// comparar agora com limite_gratis (o instante que o servidor já calculou);
// nunca refazer a conta em horas (isso é só da função, lida só para mostrar).
function passouLimiteGratis(sessao: Explicacao): boolean {
  return new Date() > new Date(sessao.limite_gratis);
}

function SessaoCard({ sessao: s, passou, onCancelar }: { sessao: Explicacao; passou: boolean; onCancelar: () => void }) {
  const riscada = s.estado === 'cancelada' || s.estado === 'cancelada_por_mim';
  return (
    <li data-sessao-aluno={s.explicacao_id} className="px-[14px] md:px-6 py-3.5 space-y-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className={`font-semibold text-[15px] flex items-center gap-1.5 tabular-nums ${passou || riscada ? 'text-secondary' : 'text-accent'}`}>
            <Clock size={14} className="shrink-0" aria-hidden="true" /> {s.hora_inicio.slice(0, 5)}
            {passou && s.estado === 'ativa' && <span className="text-[13px] font-normal text-secondary">· já começou</span>}
          </p>
          <p className={`text-[15px] font-semibold break-words mt-1 ${riscada ? 'text-secondary line-through' : 'text-primary'}`}>{s.disciplina}</p>
          <p className="text-[13px] text-secondary mt-0.5">com {s.professor}</p>
        </div>
        <div className="flex flex-col items-end gap-1.5 shrink-0">
          <EstadoBadge sessao={s} />
          <div className="flex gap-1.5 flex-wrap justify-end">
            {s.fixa && (
              <span className="px-2 py-0.5 rounded-md text-xs font-medium bg-raised text-secondary">Fixa</span>
            )}
            {s.grupo && (
              <span className="px-2 py-0.5 rounded-md text-xs font-medium bg-raised text-secondary flex items-center gap-1">
                <Users size={12} aria-hidden="true" /> Grupo
              </span>
            )}
          </div>
        </div>
      </div>

      {s.estado === 'ativa' && (
        s.cancelamento_ativo ? (
          s.pode_cancelar && (
            <div className="space-y-2">
              <p className="text-[13px] text-secondary break-words">
                {passouLimiteGratis(s)
                  ? `Faltam menos de ${s.gratis_horas} ${pl(Number(s.gratis_horas), 'hora', 'horas')}: se cancelares, a sessão será cobrada à família.`
                  : `Cancelamento gratuito até ${formatarLimiteGratis(s.limite_gratis)}.`}
              </p>
              <button
                type="button"
                onClick={onCancelar}
                className="w-full min-h-11 flex items-center justify-center gap-2 bg-surface hover:bg-danger-bg border border-field-border hover:border-danger/40 text-primary hover:text-danger px-4 rounded-lg font-medium text-[15px] transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
              >
                <CalendarX size={16} aria-hidden="true" /> Cancelar esta sessão
              </button>
            </div>
          )
        ) : (
          <p className="text-[13px] text-secondary">Para cancelar uma explicação, fala com o centro.</p>
        )
      )}
    </li>
  );
}

function EstadoBadge({ sessao: s }: { sessao: Explicacao }) {
  if (s.estado === 'dada') {
    return <span className="px-2 py-0.5 rounded-md text-xs font-medium bg-success-bg text-success">Dada</span>;
  }
  if (s.estado === 'cancelada') {
    return <span className="px-2 py-0.5 rounded-md text-xs font-medium bg-raised text-secondary">Cancelada</span>;
  }
  if (s.estado === 'cancelada_por_mim') {
    return (
      <div className="flex flex-col items-end gap-1">
        <span className="px-2 py-0.5 rounded-md text-xs font-medium bg-warning-bg text-warning whitespace-nowrap">
          Cancelada por ti
        </span>
        {s.cancelamento_tardio && (
          <span className="px-2 py-0.5 rounded-md text-xs font-medium bg-danger-bg text-danger">Será cobrada</span>
        )}
      </div>
    );
  }
  return null;
}

function FolhaCancelamento({
  sessao, motivo, onMotivoChange, enviando, onConfirmar, onFechar,
}: {
  sessao: Explicacao;
  motivo: string;
  onMotivoChange: (v: string) => void;
  enviando: boolean;
  onConfirmar: () => void;
  onFechar: () => void;
}) {
  return (
    <div className="fixed inset-0 bg-primary/40 z-50 flex items-end sm:items-center justify-center p-4" onClick={(e) => { if (e.target === e.currentTarget && !enviando) onFechar(); }}>
      <div role="dialog" aria-modal="true" aria-label="Cancelar esta sessão" className="bg-surface border border-border w-full max-w-md rounded-[10px] shadow-[0_8px_24px_rgba(36,31,24,0.12)] p-6 space-y-4 max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between">
          <h2 className="text-primary font-serif font-semibold text-[21px]">Cancelar esta sessão?</h2>
          <button onClick={onFechar} disabled={enviando} aria-label="Fechar" className="min-w-11 min-h-11 flex items-center justify-center rounded-lg text-secondary hover:text-primary transition-colors duration-150 disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">
            <X size={20} />
          </button>
        </div>

        <div className="bg-raised rounded-lg p-4 space-y-1">
          <p className="font-semibold text-[15px] text-primary break-words">{sessao.disciplina}</p>
          <p className="text-[14px] text-secondary">
            {capitalizar(formatarDataCurta(sessao.data))} às {sessao.hora_inicio.slice(0, 5)}
          </p>
          <p className="text-[13px] text-secondary">com {sessao.professor}</p>
        </div>

        <p className="text-[14px] text-secondary break-words">
          {passouLimiteGratis(sessao)
            ? `Faltam menos de ${sessao.gratis_horas} ${pl(Number(sessao.gratis_horas), 'hora', 'horas')}: esta sessão será cobrada à família.`
            : 'O professor, o centro e a tua família são avisados.'}
        </p>

        <div>
          <label htmlFor="motivo-cancelamento" className="text-sm font-medium text-primary">Motivo (opcional)</label>
          <textarea
            id="motivo-cancelamento"
            value={motivo}
            onChange={(e) => onMotivoChange(e.target.value.slice(0, MOTIVO_MAX))}
            rows={3}
            maxLength={MOTIVO_MAX}
            placeholder="Porque vais cancelar..."
            className="w-full bg-surface border border-field-border text-primary p-3 rounded-lg mt-1.5 resize-none text-[15px] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          />
          <p className="text-[13px] text-secondary text-right mt-1">{motivo.length}/{MOTIVO_MAX}</p>
        </div>

        <div className="flex flex-col gap-2 pt-2">
          <button
            type="button"
            onClick={onConfirmar}
            disabled={enviando}
            className="w-full min-h-11 flex items-center justify-center gap-2 bg-danger hover:bg-danger-hover text-on-danger px-4 rounded-lg font-medium text-[15px] transition-colors duration-150 disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          >
            {enviando ? <Loader2 className="animate-spin" size={16} /> : <CalendarX size={16} />} Confirmar cancelamento
          </button>
          <button
            type="button"
            onClick={onFechar}
            disabled={enviando}
            className="w-full min-h-11 flex items-center justify-center bg-surface hover:bg-raised border border-field-border text-primary px-4 rounded-lg font-medium text-[15px] transition-colors duration-150 disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          >
            Voltar
          </button>
        </div>
      </div>
    </div>
  );
}
