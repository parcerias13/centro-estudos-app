'use client';

import { Clock, CalendarDays, Loader2, X, UserCog, AlertTriangle, ChevronRight } from 'lucide-react';

// Vista «Todos» da direção (só apresentação): as explicações de hoje de todos
// os professores e um cartão por professor com a semana visível. A carga de
// dados e as ações (abrir sessão, abrir professor) ficam em page.tsx.

export type CartaoProfessor = {
  id: string;
  nome: string;
  nSessoes: number;
  horas: number;
  fixasPorValidar: number;
};

type Props = {
  aCarregar: boolean;
  tituloHoje: string;
  sessoesHoje: any[];
  nomeProfessor: (id: string) => string;
  cartoes: CartaoProfessor[];
  semanaLabel: string;
  estadoPorSerie: Record<string, string>;
  estadoDaSessao: (s: any) => { label: string; classes: string };
  alunosDaSessao: (s: any) => { nomes: string; anoEscolar: number | null };
  formatarHoras: (h: number) => string;
  onAbrirSessao: (s: any) => void;
  onAbrirProfessor: (id: string) => void;
};

export function VistaTodos({
  aCarregar, tituloHoje, sessoesHoje, nomeProfessor, cartoes, semanaLabel, estadoPorSerie,
  estadoDaSessao, alunosDaSessao, formatarHoras, onAbrirSessao, onAbrirProfessor,
}: Props) {
  if (aCarregar) {
    return (
      <div className="flex items-center justify-center py-24">
        <Loader2 className="animate-spin text-accent" size={32} />
      </div>
    );
  }

  const ativasHoje = sessoesHoje.filter((s) => s.estado !== 'cancelada').length;

  return (
    <div className="space-y-8" data-testid="vista-todos">
      {/* HOJE */}
      <section data-testid="todos-hoje" className="rounded-3xl border border-border bg-surface">
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 pt-4 pb-2">
          <div className="flex items-center gap-2 min-w-0">
            <h2 className="text-sm font-black text-primary capitalize break-words">{tituloHoje}</h2>
            <span className="shrink-0 px-2 py-0.5 rounded-full text-[9px] font-black uppercase tracking-widest bg-accent text-on-accent">hoje</span>
          </div>
          <span className="text-xs font-bold text-muted whitespace-nowrap">
            {ativasHoje > 0 ? `${ativasHoje} ${ativasHoje === 1 ? 'explicação' : 'explicações'}` : 'livre'}
          </span>
        </div>

        {sessoesHoje.length === 0 ? (
          <p className="px-4 pb-4 text-sm text-muted">Sem explicações marcadas para hoje.</p>
        ) : (
          <div className="divide-y divide-border border-t border-border">
            {sessoesHoje.map((sessao) => {
              const estado = estadoDaSessao(sessao);
              const cancelada = sessao.estado === 'cancelada';
              const { nomes, anoEscolar } = alunosDaSessao(sessao);
              const hora = sessao.hora_inicio?.slice(0, 5);
              const disciplina = sessao.subjects?.name || '—';
              const fixa = sessao.serie_id && (
                <span className="shrink-0 px-1.5 py-0.5 rounded-md text-[8px] font-black uppercase tracking-widest bg-page text-muted border border-border">
                  {estadoPorSerie[sessao.serie_id] === 'por_validar' ? 'Fixa · por validar' : 'Fixa'}
                </span>
              );
              const riscar = cancelada ? 'text-muted line-through' : '';
              return (
                <button
                  key={sessao.id}
                  data-testid="todos-hoje-linha"
                  data-sessao-estado={sessao.estado}
                  onClick={() => onAbrirSessao(sessao)}
                  className={`w-full text-left px-4 py-3.5 min-h-11 hover:bg-raised/40 transition-colors ${cancelada ? 'opacity-50' : ''}`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                        <p className={`font-black text-sm flex items-center gap-1 whitespace-nowrap ${cancelada ? 'text-muted line-through' : 'text-accent'}`}>
                          <Clock size={13} />{hora}
                        </p>
                        <p data-testid="todos-hoje-professor" className={`text-sm font-bold flex items-center gap-1.5 min-w-0 break-words ${riscar || 'text-primary'}`}>
                          <UserCog size={13} className="shrink-0 text-muted" />{nomeProfessor(sessao.professor_id)}
                        </p>
                      </div>
                      <p className={`min-w-0 break-words text-sm font-bold flex items-center gap-1.5 flex-wrap ${riscar || 'text-primary'}`}>
                        {disciplina} {fixa}
                      </p>
                      <p className={`min-w-0 break-words text-sm ${riscar || 'text-secondary'}`}>
                        {nomes || 'Sem alunos'}{anoEscolar && <span className="text-muted"> · {anoEscolar}.º ano</span>}
                      </p>
                    </div>
                    <span className={`shrink-0 px-2.5 py-1 rounded-full text-[9px] font-black uppercase tracking-widest border whitespace-nowrap ${estado.classes}`}>
                      {estado.label}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </section>

      {/* UM CARTÃO POR PROFESSOR */}
      <section aria-labelledby="todos-professores-titulo" className="space-y-3">
        <div className="flex items-center gap-2 text-muted px-1">
          <CalendarDays size={14} className="shrink-0" />
          <h2 id="todos-professores-titulo" className="text-[10px] font-black uppercase tracking-widest">
            Professores · semana {semanaLabel}
          </h2>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3">
          {cartoes.map((c) => (
            <button
              key={c.id}
              type="button"
              data-testid="cartao-professor"
              data-professor-id={c.id}
              onClick={() => onAbrirProfessor(c.id)}
              className="min-h-11 text-left bg-surface border border-border hover:border-accent/50 rounded-2xl p-4 transition-all active:scale-[0.99] space-y-3"
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-black text-primary break-words min-w-0">{c.nome}</h3>
                <ChevronRight size={16} className="shrink-0 text-muted" />
              </div>
              <p className="text-sm text-secondary">
                <span data-testid="cartao-n">{c.nSessoes}</span> {c.nSessoes === 1 ? 'explicação' : 'explicações'}
                <span className="text-muted"> · </span>
                <span data-testid="cartao-horas">{formatarHoras(c.horas)}</span>
              </p>
              {c.fixasPorValidar > 0 && (
                <p data-testid="cartao-aviso" className="inline-flex items-center gap-1.5 bg-warning-bg text-warning border border-warning/20 rounded-full px-2.5 py-1 text-[10px] font-black uppercase tracking-widest">
                  <AlertTriangle size={12} className="shrink-0" />
                  {c.fixasPorValidar} {c.fixasPorValidar === 1 ? 'fixa por validar' : 'fixas por validar'}
                </p>
              )}
            </button>
          ))}
        </div>
      </section>
    </div>
  );
}

// Passo prévio de «Nova Explicação» na vista Todos: escolher o professor.
export function EscolherProfessorModal({
  professores, aviso, onEscolher, onClose,
}: {
  professores: { id: string; name: string }[];
  aviso?: string | null;
  onEscolher: (id: string) => void;
  onClose: () => void;
}) {
  return (
    <div
      className="fixed inset-0 bg-black/70 backdrop-blur-sm z-50 flex items-center justify-center p-4"
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div role="dialog" aria-label="Escolher professor" data-testid="escolher-professor" className="bg-surface border border-border rounded-3xl w-full max-w-md max-h-[85vh] flex flex-col">
        <div className="flex items-center justify-between gap-3 p-5 border-b border-border">
          <div className="min-w-0">
            <h2 className="font-black text-primary">Nova Explicação</h2>
            <p className="text-xs text-muted">{aviso || 'Para que professor?'}</p>
          </div>
          <button type="button" aria-label="Fechar" onClick={onClose} className="min-h-11 min-w-11 flex items-center justify-center rounded-xl text-secondary hover:text-primary shrink-0">
            <X size={18} />
          </button>
        </div>
        <div className="overflow-y-auto p-3 space-y-1.5">
          {professores.map((p) => (
            <button
              key={p.id}
              type="button"
              data-testid="escolher-professor-opcao"
              onClick={() => onEscolher(p.id)}
              className="w-full min-h-11 text-left px-4 py-3 rounded-xl border border-border bg-page hover:border-accent/50 font-bold text-sm text-primary transition-all"
            >
              {p.name}
            </button>
          ))}
          {professores.length === 0 && <p className="p-4 text-sm text-muted">Sem professores disponíveis.</p>}
        </div>
      </div>
    </div>
  );
}
