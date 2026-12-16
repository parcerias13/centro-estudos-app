import { formatarMoeda } from './moeda';
// Jóia de inscrição: valor cobrado uma vez a cada aluno novo (joias).
// Leitura: direção e secretaria. Escrita: só pelas rotas/funções do servidor,
// e o pagamento (marcar/desmarcar) pela direção.

export type Joia = {
  id: string;
  aluno_id: string;
  ano: number;
  mes: number;
  valor: number;
  pago: boolean;
  valor_pago: number | null;
  data_pagamento: string | null;
  origem: 'matricula' | 'manual';
};

export type AjusteJoia = {
  id: string;
  joia_id: string;
  valor_antes: number;
  valor_depois: number;
  motivo: string;
  ajustado_por: string | null;
  ajustado_em: string;
  nome_autor?: string | null;
};

export const SELECT_JOIA = 'id, aluno_id, ano, mes, valor, pago, valor_pago, data_pagamento, origem';

export function normalizarJoia(r: Record<string, unknown>): Joia {
  return {
    id: r.id as string,
    aluno_id: r.aluno_id as string,
    ano: Number(r.ano),
    mes: Number(r.mes),
    valor: Number(r.valor) || 0,
    pago: !!r.pago,
    valor_pago: r.valor_pago == null ? null : Number(r.valor_pago),
    data_pagamento: (r.data_pagamento as string | null) ?? null,
    origem: (r.origem as Joia['origem']) ?? 'matricula',
  };
}

/** Texto do valor: "Isenta" quando é 0 €. */
export function textoValorJoia(valor: number): string {
  if (Number(valor) === 0) return 'Isenta';
  return formatarMoeda(valor);
}

/** Validação do valor_joia do centro: vazio = sem jóia; senão 0 a 10000, 2 casas. */
export function validarValorJoia(bruto: unknown): { ok: true; valor: number | null } | { ok: false } {
  if (bruto === null || bruto === '' || bruto === undefined) return { ok: true, valor: null };
  const valor = typeof bruto === 'number' ? bruto : Number(String(bruto).replace(',', '.'));
  if (typeof bruto === 'boolean' || Number.isNaN(valor) || !Number.isFinite(valor)) return { ok: false };
  if (valor < 0 || valor > 10000) return { ok: false };
  if (Math.abs(valor * 100 - Math.round(valor * 100)) > 1e-9) return { ok: false };
  return { ok: true, valor };
}

/** Motivos dos ajustes feitos pela própria matrícula (rota criar-aluno). */
export const MOTIVO_JOIA_JA_FREQUENTAVA = 'Aluno que já frequentava o centro';
export const MOTIVO_JOIA_IMPORTADO = 'Aluno importado — já frequentava o centro';
