'use client';

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

export type OpcoesConfirmar = {
  titulo: string;
  mensagem: ReactNode;
  /** Texto do botão de confirmar (verbo): «Apagar», «Continuar»… */
  confirmarTexto?: string;
  cancelarTexto?: string;
  /** Botão de confirmar a vermelho: a ação apaga ou não se desfaz. */
  perigo?: boolean;
};

type Pendente = OpcoesConfirmar & { resolver: (v: boolean) => void };

/**
 * Diálogo de confirmação da app (substitui o confirm() nativo).
 * Uso:
 *   const { confirmar, dialogoConfirmar } = useConfirmar();
 *   if (!(await confirmar({ titulo, mensagem, perigo: true }))) return;
 *   ...
 *   return (<>...{dialogoConfirmar}</>);
 */
export function useConfirmar() {
  const [pendente, setPendente] = useState<Pendente | null>(null);
  const pendenteRef = useRef<Pendente | null>(null);

  const confirmar = useCallback((opcoes: OpcoesConfirmar) => {
    return new Promise<boolean>((resolver) => {
      // se já houver uma pergunta aberta, fecha-a como «cancelar»
      pendenteRef.current?.resolver(false);
      const p = { ...opcoes, resolver };
      pendenteRef.current = p;
      setPendente(p);
    });
  }, []);

  const fechar = useCallback((resposta: boolean) => {
    const p = pendenteRef.current;
    pendenteRef.current = null;
    setPendente(null);
    p?.resolver(resposta);
  }, []);

  const dialogoConfirmar = pendente ? <DialogoConfirmacao {...pendente} onFechar={fechar} /> : null;
  return { confirmar, dialogoConfirmar };
}

function DialogoConfirmacao({
  titulo, mensagem, confirmarTexto = 'Confirmar', cancelarTexto = 'Cancelar', perigo = false, onFechar,
}: Pendente & { onFechar: (v: boolean) => void }) {
  const cancelarRef = useRef<HTMLButtonElement>(null);
  const caixaRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const anterior = document.activeElement as HTMLElement | null;
    cancelarRef.current?.focus();
    const aoTeclar = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); onFechar(false); return; }
      if (e.key === 'Tab' && caixaRef.current) {
        const botoes = caixaRef.current.querySelectorAll<HTMLElement>('button');
        if (botoes.length === 0) return;
        const primeiro = botoes[0];
        const ultimo = botoes[botoes.length - 1];
        if (e.shiftKey && document.activeElement === primeiro) { e.preventDefault(); ultimo.focus(); }
        else if (!e.shiftKey && document.activeElement === ultimo) { e.preventDefault(); primeiro.focus(); }
      }
    };
    document.addEventListener('keydown', aoTeclar);
    return () => {
      document.removeEventListener('keydown', aoTeclar);
      anterior?.focus?.();
    };
  }, [onFechar]);

  return createPortal(
    <div
      className="fixed inset-0 z-[110] flex items-end sm:items-center justify-center p-4 bg-primary/40"
      onMouseDown={(e) => { if (e.target === e.currentTarget) onFechar(false); }}
    >
      <div
        ref={caixaRef}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="confirmar-titulo"
        aria-describedby="confirmar-mensagem"
        data-testid="dialogo-confirmar"
        className="w-full max-w-md bg-surface border border-border rounded-[10px] p-6 shadow-[0_8px_24px_rgba(36,31,24,0.12)]"
      >
        <h2 id="confirmar-titulo" className="font-serif font-semibold text-[21px] leading-tight text-primary">{titulo}</h2>
        <div id="confirmar-mensagem" className="mt-2 text-[15px] text-secondary whitespace-pre-line">{mensagem}</div>
        <div className="mt-6 flex flex-col-reverse sm:flex-row sm:justify-end gap-3">
          <button
            ref={cancelarRef}
            type="button"
            data-testid="dialogo-confirmar-cancelar"
            onClick={() => onFechar(false)}
            className="min-h-11 px-5 rounded-lg bg-surface border border-field-border text-primary text-[15px] font-medium transition-colors duration-150 hover:bg-raised focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          >
            {cancelarTexto}
          </button>
          <button
            type="button"
            data-testid="dialogo-confirmar-ok"
            onClick={() => onFechar(true)}
            className={`min-h-11 px-5 rounded-lg text-on-accent text-[15px] font-medium transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
              perigo ? 'bg-danger hover:bg-danger-hover' : 'bg-accent hover:bg-accent-hover'
            }`}
          >
            {confirmarTexto}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
