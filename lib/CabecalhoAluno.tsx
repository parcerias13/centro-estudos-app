import Link from 'next/link';
import type { ReactNode } from 'react';
import { ArrowLeft } from 'lucide-react';

/**
 * Cabeçalho das páginas do aluno (e da área dos encarregados), pensado para telemóvel:
 * ligação «Voltar» de 44 px, título em serifada à esquerda e uma linha factual por baixo.
 */
export default function CabecalhoAluno({
  titulo, linha, icone, voltarPara = '/', voltarTexto = 'Voltar ao início', acoes,
}: {
  titulo: string;
  linha?: ReactNode;
  icone?: ReactNode;
  voltarPara?: string;
  voltarTexto?: string;
  acoes?: ReactNode;
}) {
  return (
    <header className="space-y-3">
      <Link
        href={voltarPara}
        className="inline-flex items-center gap-2 min-h-11 text-secondary hover:text-primary transition-colors duration-150 rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
      >
        <ArrowLeft size={20} aria-hidden="true" /> <span className="text-[15px] font-medium">{voltarTexto}</span>
      </Link>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="flex items-center gap-2.5 font-serif font-semibold text-[30px] md:text-4xl tracking-[-0.015em] leading-[1.1] break-words">
            {icone}{titulo}
          </h1>
          {linha && <p className="text-[13px] font-normal text-secondary mt-1.5">{linha}</p>}
        </div>
        {acoes}
      </div>
    </header>
  );
}
