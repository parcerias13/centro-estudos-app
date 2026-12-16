'use client';

import { useEffect, useState } from 'react';
import { LogOut, Loader2, Undo2 } from 'lucide-react';
import { supabase } from '@/lib/supabase';

const CHAVE = 'saida-todos-alunos';
const JANELA_MS = 10 * 60 * 1000;

type Registo = { momento: string; alunos: number };

function lerGuardado(): Registo | null {
  try {
    const bruto = sessionStorage.getItem(CHAVE);
    if (!bruto) return null;
    const r = JSON.parse(bruto) as Registo;
    if (!r?.momento || Date.now() - new Date(r.momento).getTime() >= JANELA_MS) return null;
    return r;
  } catch {
    return null;
  }
}

function guardar(r: Registo | null) {
  try {
    if (r) sessionStorage.setItem(CHAVE, JSON.stringify(r));
    else sessionStorage.removeItem(CHAVE);
  } catch {
    // sem sessionStorage (janela privada...): o aviso só dura até recarregar.
  }
}

interface Props {
  /** Alunos distintos que estão agora na sala (presenças abertas do painel). */
  presentes: number;
  onAtualizar: () => void;
  showError: (m: string) => void;
  showSuccess: (m: string) => void;
}

// Só direção e secretaria (quem monta o componente decide). A função
// saida_todos_alunos filtra o centro de quem chama; desfazer_saida_todos só
// aceita o momento exato e até 10 minutos depois.
export default function SaidaTodosAlunos({ presentes, onAtualizar, showError, showSuccess }: Props) {
  const [aConfirmar, setAConfirmar] = useState(false);
  const [aEnviar, setAEnviar] = useState(false);
  const [registo, setRegisto] = useState<Registo | null>(() => lerGuardado());

  // Esconde o "Desfazer" quando os 10 minutos acabam.
  useEffect(() => {
    if (!registo) return;
    const restante = JANELA_MS - (Date.now() - new Date(registo.momento).getTime());
    const t = setTimeout(() => { setRegisto(null); guardar(null); }, Math.max(restante, 0));
    return () => clearTimeout(t);
  }, [registo]);

  const darSaida = async () => {
    setAEnviar(true);
    const { data, error } = await supabase.rpc('saida_todos_alunos');
    setAEnviar(false);
    setAConfirmar(false);
    if (error) {
      showError(error.message);
      return;
    }
    const r = data as { alunos: number; momento: string };
    const novo = { momento: r.momento, alunos: Number(r.alunos) };
    setRegisto(novo);
    guardar(novo);
    onAtualizar();
  };

  const desfazer = async () => {
    if (!registo) return;
    setAEnviar(true);
    const { data, error } = await supabase.rpc('desfazer_saida_todos', { p_momento: registo.momento });
    setAEnviar(false);
    if (error) {
      showError(error.message);
      setRegisto(null);
      guardar(null);
      return;
    }
    setRegisto(null);
    guardar(null);
    showSuccess(`Saída desfeita: ${Number(data)} ${Number(data) === 1 ? 'aluno voltou' : 'alunos voltaram'} à sala.`);
    onAtualizar();
  };

  return (
    <div className="flex flex-col items-end gap-2">
      {registo ? (
        <div data-testid="saida-todos-aviso" role="status" className="w-full sm:w-auto flex flex-wrap items-center justify-between gap-3 bg-surface border border-border rounded-[10px] px-4 py-2 text-[13px] text-secondary">
          <span>Saída registada para {registo.alunos} {registo.alunos === 1 ? 'aluno' : 'alunos'}.</span>
          <button type="button" data-testid="saida-todos-desfazer" onClick={desfazer} disabled={aEnviar}
            className="flex items-center gap-1.5 px-3 min-h-11 rounded-lg border border-field-border text-secondary hover:text-primary font-medium text-sm disabled:opacity-50">
            {aEnviar ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : <Undo2 size={14} aria-hidden="true" />} Desfazer
          </button>
        </div>
      ) : (
        <button type="button" data-testid="saida-todos-abrir" onClick={() => setAConfirmar(true)}
          className="flex items-center gap-1.5 px-3 min-h-11 rounded-lg border border-field-border text-secondary hover:text-primary hover:bg-raised font-medium text-sm transition-colors duration-150">
          <LogOut size={14} aria-hidden="true" /> Saída de todos os alunos
        </button>
      )}

      {aConfirmar && (
        <div className="fixed inset-0 bg-primary/40 z-[100] flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label="Saída de todos os alunos">
          <div className="bg-surface border border-border rounded-[10px] p-6 w-full max-w-md space-y-5 shadow-[0_8px_24px_rgba(36,31,24,0.12)]">
            <h2 className="font-serif font-semibold text-[21px]">Saída de todos os alunos</h2>
            <p data-testid="saida-todos-mensagem" className="text-sm text-secondary">
              {presentes > 0
                ? `Vais registar a saída de ${presentes} ${presentes === 1 ? 'aluno que está' : 'alunos que estão'} agora no centro.`
                : 'Não há alunos na sala'}
            </p>
            <div className="flex gap-3 justify-end">
              <button type="button" onClick={() => setAConfirmar(false)} className="px-5 py-3 min-h-11 rounded-lg border border-field-border text-secondary font-medium text-sm">Cancelar</button>
              <button type="button" data-testid="saida-todos-confirmar" onClick={darSaida} disabled={presentes === 0 || aEnviar}
                className="px-5 py-3 min-h-11 rounded-lg bg-accent text-on-accent font-medium text-sm flex items-center gap-2 disabled:opacity-50">
                {aEnviar && <Loader2 size={16} className="animate-spin" />}
                Dar saída a todos
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
