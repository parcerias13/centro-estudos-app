import type { Page } from '@playwright/test';

/**
 * A app deixou de usar confirm() nativo: pergunta num diálogo próprio
 * (data-testid="dialogo-confirmar", botões «dialogo-confirmar-ok» e «dialogo-confirmar-cancelar»).
 * Substitui `page.on('dialog', d => d.accept())`: carrega no botão de confirmar sempre
 * que o diálogo aparece (nesta página e nas navegações seguintes).
 */
export async function aceitarConfirmacoes(page: Page): Promise<void> {
  const instalar = function instalar(): void {
    const w = window as unknown as { __aceitarConfirmacoes?: boolean };
    if (w.__aceitarConfirmacoes) return;
    // no início do carregamento o documento ainda pode não existir: espera por ele
    if (!document.documentElement) {
      document.addEventListener('DOMContentLoaded', instalar, { once: true });
      return;
    }
    w.__aceitarConfirmacoes = true;
    const clicar = () => {
      const ok = document.querySelector<HTMLButtonElement>('[data-testid="dialogo-confirmar-ok"]');
      if (ok) setTimeout(() => ok.click(), 50);
    };
    new MutationObserver(clicar).observe(document.documentElement, { childList: true, subtree: true });
    clicar();
  };
  await page.addInitScript(instalar);
  await page.evaluate(instalar).catch(() => {});
}

/** Texto do diálogo de confirmação aberto (espera que apareça). */
export async function textoDaConfirmacao(page: Page): Promise<string> {
  const d = page.getByTestId('dialogo-confirmar');
  await d.waitFor({ state: 'visible', timeout: 10_000 });
  return (await d.innerText()).replace(/\s+/g, ' ').trim();
}

export async function confirmarDialogo(page: Page): Promise<void> {
  await page.getByTestId('dialogo-confirmar-ok').click();
}

export async function cancelarDialogo(page: Page): Promise<void> {
  await page.getByTestId('dialogo-confirmar-cancelar').click();
}
