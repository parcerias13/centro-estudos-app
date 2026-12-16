import { validarValorJoia } from '@/lib/joias';
import { formatarMoeda } from './moeda';

/**
 * Lógica pura das férias (sem Supabase — usável no servidor e nos testes).
 * Férias (Natal, Páscoa, verão), cobradas à parte pelas presenças reais.
 * O VALOR vem sempre de ferias_mes_centro (SQL) — nunca se recalcula no
 * cliente. Aqui só: validações puras, leitura e escrita das tabelas.
 *  - config_centro.ferias_preco_dia / ferias_preco_semana (vazio = sem preço)
 *  - periodos_ferias (leitura: staff; escrita: direção)
 *  - pagamentos_ferias (leitura: direção e secretaria; escrita: direção)
 */

export type PeriodoFerias = { id: string; nome: string; inicio: string; fim: string };

export type FeriasAluno = { alunoId: string; dias: number; valor: number };

export type PagamentoFerias = {
  id: string;
  alunoId: string;
  pago: boolean;
  valorPago: number | null;
  dataPagamento: string | null;
};

export const MAX_DIAS_PERIODO = 120;

/** Preço de férias (dia/semana): vazio = sem preço; senão 0 a 10000, 2 casas. */
export const validarPrecoFerias = validarValorJoia;

/** Nº de dias (inclusive) entre duas datas AAAA-MM-DD, em UTC (sem fuso local). */
export function diasDoPeriodo(inicio: string, fim: string): number {
  const [a1, m1, d1] = inicio.split('-').map(Number);
  const [a2, m2, d2] = fim.split('-').map(Number);
  return Math.round((Date.UTC(a2, m2 - 1, d2) - Date.UTC(a1, m1 - 1, d1)) / 86_400_000) + 1;
}

const DATA_ISO = /^\d{4}-\d{2}-\d{2}$/;

/** Devolve a mensagem de erro, ou null se o período é válido. */
export function validarPeriodo(p: { nome: string; inicio: string; fim: string }): string | null {
  if (!p.nome.trim()) return 'Indica o nome do período.';
  if (!DATA_ISO.test(p.inicio) || !DATA_ISO.test(p.fim)) return 'Indica o início e o fim.';
  if (p.fim < p.inicio) return 'O fim não pode ser antes do início.';
  if (diasDoPeriodo(p.inicio, p.fim) > MAX_DIAS_PERIODO) return `Um período tem no máximo ${MAX_DIAS_PERIODO} dias.`;
  return null;
}

/** Pares de períodos que se sobrepõem (datas inclusivas). Puro. */
export function periodosSobrepostos<T extends { id?: string; nome: string; inicio: string; fim: string }>(
  periodos: T[]
): Array<[T, T]> {
  const pares: Array<[T, T]> = [];
  for (let i = 0; i < periodos.length; i++) {
    for (let j = i + 1; j < periodos.length; j++) {
      if (periodos[i].inicio <= periodos[j].fim && periodos[j].inicio <= periodos[i].fim) pares.push([periodos[i], periodos[j]]);
    }
  }
  return pares;
}

/** Se `dia` (AAAA-MM-DD) cai dentro de algum período de férias. */
export function diaEmFerias(dia: string, periodos: Array<{ inicio: string; fim: string }>): boolean {
  return periodos.some((p) => dia >= p.inicio && dia <= p.fim);
}

/** Aviso "Pago X €, valor atual Y €" quando o valor calculado mudou depois de pago. */
export function avisoValorMudou(pago: boolean, valorPago: number | null, valorAtual: number): string | null {
  if (!pago || valorPago == null) return null;
  if (Math.abs(valorPago - valorAtual) < 0.005) return null;
  return `Pago ${formatarMoeda(valorPago)}, valor atual ${formatarMoeda(valorAtual)}`;
}

/** "N dias extra": só contam os dias fora do horário do aluno. */
export function textoDiasExtra(dias: number): string {
  return `${dias} ${dias === 1 ? 'dia extra' : 'dias extra'}`;
}

export function textoDias(dias: number): string {
  return `${dias} ${dias === 1 ? 'dia' : 'dias'}`;
}

/**
 * Esperado e pago das férias do mês. `ferias`: valor calculado por aluno
 * (ferias_mes_centro); `pagamentos`: o que está marcado. Um aluno pago sem
 * valor_pago conta pelo valor calculado (como nas outras linhas).
 */
export function totaisFerias(
  ferias: Record<string, { valor: number }>,
  pagamentos: Record<string, { pago: boolean; valorPago: number | null }>
): { esperado: number; pago: number } {
  let esperado = 0;
  let pago = 0;
  for (const [alunoId, f] of Object.entries(ferias)) {
    esperado += f.valor;
    const p = pagamentos[alunoId];
    if (p?.pago) pago += p.valorPago ?? f.valor;
  }
  return { esperado, pago };
}
