import { instanteLisboaParaUTC } from '@/lib/dataLisboa';

/**
 * Presenças retroativas da sala de estudo (Lista do Dia) — lógica pura, sem
 * Supabase. As barreiras reais (7 dias, nunca futuro, saída obrigatória, um
 * registo por aluno e dia, autoria) estão no gatilho fn_diario_bordo_proteger;
 * aqui só o que o ecrã precisa para não pedir o que o servidor vai recusar.
 * Todas as datas são dias civis de Lisboa (AAAA-MM-DD), nunca `new Date()`.
 */

export const DIAS_MAX_ATRAS = 7;
export const HORA_ENTRADA_PADRAO = '14:30';
export const HORA_SAIDA_PADRAO = '16:30';

const DATA_ISO = /^\d{4}-\d{2}-\d{2}$/;
const HORA = /^([01]\d|2[0-3]):[0-5]\d$/;

const MESES = [
  'janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho',
  'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro',
];

/** Soma (ou subtrai) dias a uma data AAAA-MM-DD, em UTC (sem fuso local). */
export function somarDias(data: string, dias: number): string {
  const d = new Date(`${data}T12:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
}

/** Primeiro e último dia que o seletor aceita, dado "hoje" em Lisboa. */
export function limitesRetro(hoje: string): { min: string; max: string } {
  return { min: somarDias(hoje, -DIAS_MAX_ATRAS), max: hoje };
}

/** Mensagem de erro se `dia` não pode ser marcado, ou null se pode. */
export function validarDiaRetro(dia: string, hoje: string): string | null {
  if (!DATA_ISO.test(dia)) return 'Escolhe um dia válido.';
  const { min, max } = limitesRetro(hoje);
  if (dia > max) return 'Não se pode marcar presenças num dia futuro.';
  if (dia < min) return `Só se pode marcar presenças dos últimos ${DIAS_MAX_ATRAS} dias.`;
  return null;
}

/** Mensagem de erro se as horas não servem, ou null se servem. */
export function validarHoras(entrada: string, saida: string): string | null {
  if (!HORA.test(entrada) || !HORA.test(saida)) return 'Indica a hora de entrada e a de saída.';
  if (saida <= entrada) return 'A hora de saída tem de ser depois da hora de entrada.';
  return null;
}

/** Instantes UTC (ISO) de entrada e saída do dia, horas em Europe/Lisbon. */
export function instantesRetro(dia: string, horaEntrada: string, horaSaida: string): { entrada: string; saida: string } {
  return {
    entrada: instanteLisboaParaUTC(dia, horaEntrada),
    saida: instanteLisboaParaUTC(dia, horaSaida),
  };
}

/** Dia da semana (0=domingo … 6=sábado) de uma data civil — igual em qualquer fuso. */
export function diaSemanaDeData(dia: string): number {
  return new Date(`${dia}T12:00:00.000Z`).getUTCDay();
}

/**
 * Mês a que a presença conta, quando NÃO é o mês corrente (ex.: a 2 de
 * janeiro corrigir 31 de dezembro → "dezembro de 2026"). null se é o mesmo mês.
 */
export function mesAfetado(dia: string, hoje: string): string | null {
  if (dia.slice(0, 7) === hoje.slice(0, 7)) return null;
  const [ano, mes] = dia.split('-').map(Number);
  return `${MESES[mes - 1]} de ${ano}`;
}
