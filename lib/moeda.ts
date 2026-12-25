/**
 * Formato de dinheiro da app: «1 222,00 €» (espaço como separador de milhares,
 * vírgula nos cêntimos, espaço sem quebra antes do €). Só para mostrar — nunca para gravar.
 */
export function formatarMoeda(valor: number | string | null | undefined): string {
  const n = Number(valor);
  const v = Number.isFinite(n) ? n : 0;
  const [inteiro, cents] = Math.abs(v).toFixed(2).split('.');
  const agrupado = inteiro.replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  const sinal = v < 0 && (Number(inteiro) > 0 || cents !== '00') ? '−' : '';
  return `${sinal}${agrupado},${cents} €`;
}

/** Valor para mostrar num CAMPO editável: «1,20» (vírgula, sem milhares nem €). Só para mostrar — nunca para gravar. */
export function valorParaCampo(valor: number | string | null | undefined): string {
  if (valor === null || valor === undefined || valor === '') return '';
  const n = Number(valor);
  return Number.isFinite(n) ? n.toFixed(2).replace('.', ',') : '';
}

/** Lê o que a pessoa escreveu («1,20», «1.20», «1 222,50 €»). Vazio → null; ilegível → NaN. O valor gravado é sempre um número. */
export function lerValorDigitado(texto: string): number | null {
  const limpo = texto.replace(/[\s€\u00A0]/g, '');
  if (limpo === '') return null;
  const normal = limpo.includes(',') ? limpo.replace(/\./g, '').replace(',', '.') : limpo;
  return /^-?\d+(\.\d+)?$/.test(normal) ? Number(normal) : NaN;
}
