'use client';

import Link from 'next/link';

/** Separadores de «Extras do dia»: o registo do dia e as atividades (passeios, cinema, visitas). */
export default function SeparadoresExtras({ ativo }: { ativo: 'extras' | 'atividades' }) {
  const base = 'min-h-11 px-4 inline-flex items-center rounded-lg text-[15px] font-medium border transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent';
  return (
    <nav aria-label="Extras do dia" className="flex gap-2 mb-6" data-testid="extras-separadores">
      <Link
        href="/admin/refeitorio"
        aria-current={ativo === 'extras' ? 'page' : undefined}
        className={`${base} ${ativo === 'extras' ? 'bg-accent border-accent text-on-accent' : 'bg-surface border-field-border text-secondary hover:bg-raised'}`}
      >
        Extras
      </Link>
      <Link
        href="/admin/refeitorio/atividades"
        aria-current={ativo === 'atividades' ? 'page' : undefined}
        className={`${base} ${ativo === 'atividades' ? 'bg-accent border-accent text-on-accent' : 'bg-surface border-field-border text-secondary hover:bg-raised'}`}
      >
        Atividades
      </Link>
    </nav>
  );
}
