'use client';

import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';

export type ItemMenu = {
  chave: string;
  rotulo: string;
  icone?: ReactNode;
  href?: string;
  onClick?: () => void;
  testId?: string;
};

type Props = {
  /** Conteúdo do botão que abre o menu (texto e/ou ícone). */
  botao: ReactNode;
  /** Nome acessível do botão quando este só tem um ícone. */
  ariaLabel?: string;
  itens: ItemMenu[];
  alinhar?: 'esquerda' | 'direita';
  classeBotao?: string;
  testIdBotao?: string;
};

/**
 * Menu simples de ações: abre ao clicar, fecha com Escape, ao clicar fora ou ao escolher.
 * Cada ação é uma ligação (href) ou um botão (onClick) com texto visível.
 */
export default function MenuAcoes({ botao, ariaLabel, itens, alinhar = 'direita', classeBotao, testIdBotao }: Props) {
  const [aberto, setAberto] = useState(false);
  const raiz = useRef<HTMLDivElement>(null);
  const idMenu = useId();

  useEffect(() => {
    if (!aberto) return;
    const fora = (e: MouseEvent) => {
      if (raiz.current && !raiz.current.contains(e.target as Node)) setAberto(false);
    };
    const tecla = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setAberto(false);
        raiz.current?.querySelector<HTMLButtonElement>('button[aria-haspopup]')?.focus();
      }
    };
    document.addEventListener('mousedown', fora);
    document.addEventListener('keydown', tecla);
    return () => {
      document.removeEventListener('mousedown', fora);
      document.removeEventListener('keydown', tecla);
    };
  }, [aberto]);

  const classeItem = 'w-full min-h-11 px-4 flex items-center gap-2.5 text-left text-sm text-primary hover:bg-page transition-colors duration-150';

  return (
    <div ref={raiz} className="relative">
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={aberto}
        aria-controls={aberto ? idMenu : undefined}
        aria-label={ariaLabel}
        data-testid={testIdBotao}
        onClick={() => setAberto((v) => !v)}
        className={classeBotao ?? 'min-h-11 px-4 rounded-lg border border-field-border bg-surface text-secondary text-sm font-medium flex items-center gap-2 hover:bg-raised transition-colors duration-150'}
      >
        {botao}
      </button>
      {aberto && (
        <div
          id={idMenu}
          role="menu"
          className={`absolute z-30 mt-1.5 min-w-60 py-1.5 bg-surface border border-border rounded-[10px] shadow-[0_8px_24px_rgba(36,31,24,0.12)] ${alinhar === 'direita' ? 'right-0' : 'left-0'}`}
        >
          {itens.map((item) =>
            item.href ? (
              <Link key={item.chave} href={item.href} role="menuitem" data-testid={item.testId} onClick={() => setAberto(false)} className={classeItem}>
                {item.icone}{item.rotulo}
              </Link>
            ) : (
              <button
                key={item.chave}
                type="button"
                role="menuitem"
                data-testid={item.testId}
                onClick={() => { setAberto(false); item.onClick?.(); }}
                className={classeItem}
              >
                {item.icone}{item.rotulo}
              </button>
            )
          )}
        </div>
      )}
    </div>
  );
}
