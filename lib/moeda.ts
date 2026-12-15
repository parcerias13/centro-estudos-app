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
