'use client';

import { useState } from 'react';
import { X, Loader2 } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import CampoData from '@/lib/CampoData';
import { getHojeLisboa } from '@/lib/dataLisboa';
import { horaCurta, type Atividade } from '@/lib/atividades';

type Props = {
  /** Atividade a editar; ausente = nova. */
  atividade?: Atividade | null;
  onFechar: () => void;
  onGuardada: (id: string) => void;
  showError: (m: string) => void;
};

const ANOS = Array.from({ length: 12 }, (_, i) => i + 1);

/** «8,50» / «8.5» → 8.5; null se inválido. */
export function lerPreco(texto: string): number | null {
  const t = texto.trim().replace(',', '.');
  if (t === '') return null;
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return null;
  return Number(t);
}

const campo = 'w-full min-h-11 bg-surface border border-field-border px-3 rounded-lg text-primary text-[15px] disabled:bg-raised disabled:text-secondary';
const rotulo = 'block text-[13px] text-secondary mb-1.5';

export default function AtividadeForm({ atividade, onFechar, onGuardada, showError }: Props) {
  const editar = !!atividade;
  // Depois do convite, as famílias autorizaram estes termos: ficam congelados (o SQL também o impede).
  const congelado = !!atividade && atividade.estado !== 'rascunho';
  const [nome, setNome] = useState(atividade?.nome ?? '');
  const [dia, setDia] = useState(atividade?.dia ?? '');
  const [horaSaida, setHoraSaida] = useState(horaCurta(atividade?.hora_saida));
  const [horaRegresso, setHoraRegresso] = useState(horaCurta(atividade?.hora_regresso));
  const [local, setLocal] = useState(atividade?.local ?? '');
  const [preco, setPreco] = useState(atividade ? String(Number(atividade.preco)).replace('.', ',') : '');
  const [vagas, setVagas] = useState(atividade?.vagas != null ? String(atividade.vagas) : '');
  const [anos, setAnos] = useState<number[]>(atividade?.anos ?? []);
  const [prazo, setPrazo] = useState(atividade?.prazo ?? '');
  const [nota, setNota] = useState(atividade?.nota ?? '');
  const [aGuardar, setAGuardar] = useState(false);

  const alternarAno = (a: number) => setAnos((v) => (v.includes(a) ? v.filter((x) => x !== a) : [...v, a].sort((x, y) => x - y)));

  const guardar = async (e: React.FormEvent) => {
    e.preventDefault();
    if (aGuardar) return;
    const precoNum = lerPreco(preco);
    const vagasNum = vagas.trim() === '' ? null : Number(vagas);
    if (nome.trim().length < 2) return showError('Escreve o nome da atividade.');
    if (!dia) return showError('Escolhe o dia da atividade.');
    if (!horaSaida || !horaRegresso) return showError('Indica a hora de saída e a de regresso.');
    if (horaRegresso <= horaSaida) return showError('A hora de regresso tem de ser depois da de saída.');
    if (local.trim().length < 2) return showError('Indica o local.');
    if (precoNum == null) return showError('Escreve o preço por aluno (por exemplo 8,50). Para gratuita, 0.');
    if (vagasNum != null && (!Number.isInteger(vagasNum) || vagasNum < 1)) return showError('As vagas têm de ser um número inteiro maior que 0, ou ficar vazio.');
    if (anos.length === 0) return showError('Escolhe pelo menos um ano a que se destina.');
    if (!prazo) return showError('Escolhe o prazo de inscrição.');
    if (prazo > dia) return showError('O prazo de inscrição não pode ser depois do dia da atividade.');
    if (!editar && dia < getHojeLisboa()) return showError('O dia da atividade já passou.');

    setAGuardar(true);
    try {
      const dados = {
        nome: nome.trim(), dia, hora_saida: horaSaida, hora_regresso: horaRegresso, local: local.trim(),
        preco: precoNum, vagas: vagasNum, anos, prazo, nota: nota.trim() === '' ? null : nota.trim(),
      };
      if (editar && atividade) {
        // Depois do convite só o que o SQL deixa mudar.
        const alteracoes = congelado ? { nome: dados.nome, vagas: dados.vagas, prazo: dados.prazo, nota: dados.nota } : dados;
        const { error } = await supabase.from('atividades').update(alteracoes).eq('id', atividade.id);
        if (error) return showError('Não foi possível guardar: ' + error.message);
        onGuardada(atividade.id);
      } else {
        const { data: { user } } = await supabase.auth.getUser();
        const centro_id = user?.app_metadata?.centro_id;
        if (!centro_id) return showError('Não foi possível identificar o centro. Recarrega a página e tenta novamente.');
        const { data, error } = await supabase.from('atividades').insert({ ...dados, centro_id }).select('id').single();
        if (error || !data) return showError('Não foi possível criar a atividade: ' + (error?.message ?? 'sem resposta'));
        onGuardada(data.id);
      }
    } finally {
      setAGuardar(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-primary/40" role="dialog" aria-modal="true" aria-labelledby="atividade-form-titulo">
      <form onSubmit={guardar} data-testid="atividade-form" className="bg-surface border border-border w-full max-w-xl rounded-[10px] p-5 md:p-8 max-h-[92vh] overflow-y-auto space-y-4">
        <div className="flex justify-between items-center">
          <h2 id="atividade-form-titulo" className="font-serif font-semibold text-[21px]">{editar ? 'Editar atividade' : 'Nova atividade'}</h2>
          <button type="button" onClick={onFechar} aria-label="Fechar" className="min-h-11 min-w-11 flex items-center justify-center text-secondary hover:text-primary"><X size={22} aria-hidden="true" /></button>
        </div>

        {congelado && (
          <p className="text-[14px] text-warning bg-warning-bg rounded-lg p-3">
            O convite já foi enviado: o dia, as horas, o local, o preço e os anos já não se mudam (as famílias autorizaram estes termos). Para mudar, cancela esta atividade e cria outra.
          </p>
        )}

        <div>
          <label htmlFor="at-nome" className={rotulo}>Nome</label>
          <input id="at-nome" data-testid="at-nome" value={nome} onChange={(e) => setNome(e.target.value)} maxLength={120} placeholder="Ida ao cinema" className={campo} />
        </div>

        <div>
          <label htmlFor="at-dia" className={rotulo}>Dia</label>
          <CampoData id="at-dia" data-testid="at-dia" value={dia} onChange={(e) => setDia(e.target.value)} disabled={congelado} className={campo} />
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor="at-saida" className={rotulo}>Hora de saída</label>
            <input id="at-saida" data-testid="at-saida" type="time" value={horaSaida} onChange={(e) => setHoraSaida(e.target.value)} disabled={congelado} className={campo} />
          </div>
          <div>
            <label htmlFor="at-regresso" className={rotulo}>Hora de regresso</label>
            <input id="at-regresso" data-testid="at-regresso" type="time" value={horaRegresso} onChange={(e) => setHoraRegresso(e.target.value)} disabled={congelado} className={campo} />
          </div>
        </div>

        <div>
          <label htmlFor="at-local" className={rotulo}>Local</label>
          <input id="at-local" data-testid="at-local" value={local} onChange={(e) => setLocal(e.target.value)} maxLength={160} disabled={congelado} className={campo} />
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor="at-preco" className={rotulo}>Preço por aluno (€)</label>
            <input id="at-preco" data-testid="at-preco" inputMode="decimal" value={preco} onChange={(e) => setPreco(e.target.value)} placeholder="8,00" disabled={congelado} className={campo} />
          </div>
          <div>
            <label htmlFor="at-vagas" className={rotulo}>Vagas (opcional)</label>
            <input id="at-vagas" data-testid="at-vagas" inputMode="numeric" value={vagas} onChange={(e) => setVagas(e.target.value.replace(/\D/g, ''))} placeholder="Sem limite" className={campo} />
          </div>
        </div>

        <fieldset>
          <legend className={rotulo}>Anos a que se destina</legend>
          <div className="flex flex-wrap gap-2" data-testid="at-anos">
            {ANOS.map((a) => (
              <button
                key={a}
                type="button"
                disabled={congelado}
                aria-pressed={anos.includes(a)}
                onClick={() => alternarAno(a)}
                className={`min-h-11 min-w-11 px-3 rounded-lg border text-[15px] font-medium disabled:opacity-60 ${anos.includes(a) ? 'bg-accent border-accent text-on-accent' : 'bg-surface border-field-border text-secondary hover:bg-raised'}`}
              >
                {a}.º
              </button>
            ))}
          </div>
        </fieldset>

        <div>
          <label htmlFor="at-prazo" className={rotulo}>Prazo de inscrição (último dia para responder e cancelar sem custo)</label>
          <CampoData id="at-prazo" data-testid="at-prazo" value={prazo} onChange={(e) => setPrazo(e.target.value)} className={campo} />
        </div>

        <div>
          <label htmlFor="at-nota" className={rotulo}>Nota para as famílias (opcional)</label>
          <textarea id="at-nota" data-testid="at-nota" value={nota} onChange={(e) => setNota(e.target.value)} maxLength={1000} rows={3} className={`${campo} py-2`} />
        </div>

        <div className="flex gap-2 justify-end pt-2">
          <button type="button" onClick={onFechar} className="min-h-11 px-5 rounded-lg border border-field-border bg-surface text-primary text-[15px] font-medium hover:bg-raised">Cancelar</button>
          <button type="submit" disabled={aGuardar} data-testid="at-guardar" className="min-h-11 px-5 rounded-lg bg-accent text-on-accent text-[15px] font-medium hover:bg-accent-hover disabled:opacity-60 inline-flex items-center gap-2">
            {aGuardar && <Loader2 size={16} className="animate-spin" aria-hidden="true" />}
            {editar ? 'Guardar' : 'Guardar rascunho'}
          </button>
        </div>
      </form>
    </div>
  );
}
