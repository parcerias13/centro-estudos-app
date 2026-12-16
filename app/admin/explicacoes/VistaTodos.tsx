'use client';

import { Clock, CalendarDays, Loader2, X, UserCog, ChevronRight } from 'lucide-react';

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
  estadoDaSessao: (s: any) => { label: string; classes: string }; // classes = cor do ponto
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
        <Loader2 className="animate-spin text-accent" size={32} aria-label="A carregar" />
      </div>
    );
  }

  const ativasHoje = sessoesHoje.filter((s) => s.estado !== 'cancelada').length;

  return (
    <div className="space-y-8" data-testid="vista-todos">
      {/* HOJE */}
      <section data-testid="todos-hoje" className="rounded-[10px] border border-border bg-surface">
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 md:px-6 pt-4 pb-2">
          <div className="flex items-center gap-2 min-w-0">
            <h2 className="font-serif font-semibold text-[21px] text-primary first-letter:uppercase break-words">{tituloHoje}</h2>
            <span className="shrink-0 px-2 py-0.5 rounded-md text-xs font-medium bg-accent text-on-accent">hoje</span>
          </div>
          <span className="text-[13px] text-secondary whitespace-nowrap">
            {ativasHoje > 0 ? `${ativasHoje} ${ativasHoje === 1 ? 'explicação' : 'explicações'}` : 'livre'}
          </span>
        </div>

        {sessoesHoje.length === 0 ? (
          <p className="px-4 md:px-6 pb-5 text-sm text-secondary">Sem explicações marcadas para hoje. Para marcar uma, usa «Nova explicação».</p>
        ) : (
          <div className="divide-y divide-divider border-t border-divider">
            {sessoesHoje.map((sessao) => {
              const estado = estadoDaSessao(sessao);
              const cancelada = sessao.estado === 'cancelada';
              const { nomes, anoEscolar } = alunosDaSessao(sessao);
              const hora = sessao.hora_inicio?.slice(0, 5);
              const disciplina = sessao.subjects?.name || '—';
              const fixa = sessao.serie_id && (
                <span className="shrink-0 px-1.5 py-0.5 rounded-md text-xs font-medium bg-raised text-secondary">
                  {estadoPorSerie[sessao.serie_id] === 'por_validar' ? 'Fixa · por validar' : 'Fixa'}
                </span>
              );
              const riscar = cancelada ? 'text-secondary line-through' : '';
              return (
                <button
                  key={sessao.id}
                  data-testid="todos-hoje-linha"
                  data-sessao-estado={sessao.estado}
                  onClick={() => onAbrirSessao(sessao)}
                  className={`w-full text-left px-4 md:px-6 py-3.5 min-h-11 hover:bg-raised/60 transition-colors duration-150 ${cancelada ? 'opacity-60' : ''}`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                        <p className={`font-semibold text-sm flex items-center gap-1 whitespace-nowrap tabular-nums ${cancelada ? 'text-secondary line-through' : 'text-accent'}`}>
                          <Clock size={14} aria-hidden="true" />{hora}
                        </p>
                        <p data-testid="todos-hoje-professor" className={`text-sm font-semibold flex items-center gap-1.5 min-w-0 break-words ${riscar || 'text-primary'}`}>
                          <UserCog size={14} aria-hidden="true" className="shrink-0 text-secondary" />{nomeProfessor(sessao.professor_id)}
                        </p>
                      </div>
                      <p className={`min-w-0 break-words text-sm font-semibold flex items-center gap-1.5 flex-wrap ${riscar || 'text-primary'}`}>
                        {disciplina} {fixa}
                      </p>
                      <p className={`min-w-0 break-words text-sm ${riscar || 'text-secondary'}`}>
                        {nomes || 'Sem alunos'}{anoEscolar && <span className="text-secondary"> · {anoEscolar}.º ano</span>}
                      </p>
                    </div>
                    <span className="shrink-0 flex items-center gap-2 text-[13px] text-secondary">
                      <span aria-hidden="true" className={`w-[7px] h-[7px] rounded-full ${estado.classes}`} />{estado.label}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </section>

      {/* PROFESSORES: uma caixa, uma linha por professor */}
      <section aria-labelledby="todos-professores-titulo">
        <h2 id="todos-professores-titulo" className="font-serif font-semibold text-[21px] mb-1">Professores</h2>
        <p className="text-[13px] text-secondary mb-3 flex items-center gap-2">
          <CalendarDays size={14} className="shrink-0" aria-hidden="true" /> Semana de {semanaLabel}
        </p>
        <div className="bg-surface border border-border rounded-[10px] divide-y divide-divider">
          {cartoes.map((c) => (
            <button
              key={c.id}
              type="button"
              data-testid="cartao-professor"
              data-professor-id={c.id}
              onClick={() => onAbrirProfessor(c.id)}
              className="w-full min-h-14 text-left px-4 md:px-6 py-3.5 hover:bg-raised/60 transition-colors duration-150 flex items-center justify-between gap-3"
            >
              <div className="min-w-0 space-y-0.5">
                <h3 className="font-semibold text-[15px] text-primary break-words">{c.nome}</h3>
                <p className="text-[13px] text-secondary">
                  <span data-testid="cartao-n">{c.nSessoes}</span> {c.nSessoes === 1 ? 'explicação' : 'explicações'}
                  <span> · </span>
                  <span data-testid="cartao-horas">{formatarHoras(c.horas)}</span>
                </p>
                {c.fixasPorValidar > 0 && (
                  <p data-testid="cartao-aviso" className="flex items-center gap-2 text-[13px] text-warning">
                    <span aria-hidden="true" className="w-[7px] h-[7px] rounded-full bg-warning" />
                    {c.fixasPorValidar} {c.fixasPorValidar === 1 ? 'fixa por validar' : 'fixas por validar'}
                  </p>
                )}
              </div>
              <ChevronRight size={16} className="shrink-0 text-secondary" aria-hidden="true" />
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
      className="fixed inset-0 bg-primary/40 z-50 flex items-center justify-center p-4"
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div role="dialog" aria-label="Escolher professor" data-testid="escolher-professor" className="bg-surface border border-border rounded-[10px] w-full max-w-md max-h-[85vh] flex flex-col">
        <div className="flex items-center justify-between gap-3 p-5 border-b border-border">
          <div className="min-w-0">
            <h2 className="font-serif font-semibold text-[18px] text-primary">Nova explicação</h2>
            <p className="text-[13px] text-secondary">{aviso || 'Para que professor?'}</p>
          </div>
          <button type="button" aria-label="Fechar" onClick={onClose} className="min-h-11 min-w-11 flex items-center justify-center rounded-lg text-secondary hover:text-primary shrink-0">
            <X size={18} aria-hidden="true" />
          </button>
        </div>
        <div className="overflow-y-auto p-3 space-y-2">
          {professores.map((p) => (
            <button
              key={p.id}
              type="button"
              data-testid="escolher-professor-opcao"
              onClick={() => onEscolher(p.id)}
              className="w-full min-h-11 text-left px-4 py-3 rounded-lg border border-field-border bg-surface hover:border-accent/50 font-medium text-sm text-primary transition-colors duration-150"
            >
              {p.name}
            </button>
          ))}
          {professores.length === 0 && <p className="p-4 text-sm text-secondary">Sem professores disponíveis. Adiciona-os em Equipa.</p>}
        </div>
      </div>
    </div>
  );
}
