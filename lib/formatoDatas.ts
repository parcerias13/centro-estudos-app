import { getHojeLisboa } from './dataLisboa';

const MESES_PT = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'] as const;

/** Nome do mês em minúsculas: nomeDoMes(12) → "dezembro". */
export function nomeDoMes(mes: number): string {
  return MESES_PT[mes - 1] ?? '';
}

/**
 * Texto corrido: «19 de dezembro» (de «2026-12-19»). Só leva o ano quando é
 * diferente do ano de hoje em Lisboa («19 de dezembro de 2027»). Extração
 * direta da string, sem Date, para nunca escorregar de dia por fuso.
 */
export function dataPorExtenso(dataISO: string, hoje: string = getHojeLisboa()): string {
  const [ano, mes, dia] = dataISO.slice(0, 10).split('-').map(Number);
  if (!ano || !mes || !dia) return dataISO;
  const base = `${dia} de ${nomeDoMes(mes)}`;
  return ano === Number(hoje.slice(0, 4)) ? base : `${base} de ${ano}`;
}

/** Cabeçalho de mês: «Dezembro de 2026» (maiúscula só no início, «de» a minúsculas). */
export function mesDeAno(ano: number, mes: number): string {
  const nome = nomeDoMes(mes);
  return `${nome.charAt(0).toUpperCase()}${nome.slice(1)} de ${ano}`;
}
