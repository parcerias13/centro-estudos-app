'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';

/**
 * Abrir/fechar de uma lista no ecrã Hoje. A escolha fica só neste dispositivo
 * (localStorage); se o armazenamento falhar, a lista abre por defeito.
 */
export function useListaAberta(chave: string): [boolean, () => void] {
  const [aberta, setAberta] = useState(true);

  useEffect(() => {
    try {
      if (window.localStorage.getItem(chave) === 'fechada') setAberta(false);
    } catch { /* sem armazenamento: fica aberta */ }
  }, [chave]);

  const alternar = () => {
    const nova = !aberta;
    setAberta(nova);
    try { window.localStorage.setItem(chave, nova ? 'aberta' : 'fechada'); } catch { /* só não guarda */ }
  };

  return [aberta, alternar];
}

/** Botão do título de uma lista: texto + seta que roda quando a lista fecha. */
export function BotaoTituloLista({ aberta, alternar, controla, className = '', children }: {
  aberta: boolean;
  alternar: () => void;
  controla: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={alternar}
      aria-expanded={aberta}
      aria-controls={controla}
      className={`inline-flex items-center gap-2 min-h-11 -ml-2 px-2 rounded-lg text-left hover:text-primary transition-colors duration-150 ${className}`}
    >
      <span>{children}</span>
      <ChevronDown size={16} aria-hidden="true" className={`shrink-0 transition-transform duration-150 ${aberta ? '' : '-rotate-90'}`} />
    </button>
  );
}
