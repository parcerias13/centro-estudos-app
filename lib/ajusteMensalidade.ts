import { formatarMoeda } from './moeda';
// Ajuste da mensalidade de UM mês (mensalidades.valor_esperado), feito pela
// direção com a função ajustar_mensalidade. A ficha (alunos_faturacao.
// mensalidade_base) continua a ser o valor por defeito de cada mês.

export type AjusteMensalidade = {
  id: string;
  mensalidade_id: string;
  valor_antes: number;
  valor_depois: number;
  motivo: string;
  ajustado_por: string | null;
  ajustado_em: string;
  nome_autor?: string | null;
};

/**
 * Valor que conta num mês concreto: o valor_esperado da linha desse mês e,
 * só quando não há linha, o valor da ficha. Usado pelo extrato e pela
 * exportação da faturação.
 */
export function valorMensalidadeDoMes(
  linha: { valor_esperado: number | string | null } | null | undefined,
  valorFicha: number | string | null | undefined
): number {
  if (linha && linha.valor_esperado !== null && linha.valor_esperado !== undefined) {
    return Number(linha.valor_esperado) || 0;
  }
  return Number(valorFicha) || 0;
}

export function formatarEuro(valor: number): string {
  return formatarMoeda(valor);
}
