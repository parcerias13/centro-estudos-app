// Tabela de mensalidade por número de dias por semana de um centro
// (config_centro.precos_mensalidade_dias): chave = nº de dias, valor = euros.
export type TabelaMensalidadeDias = Record<string, number>;

export const DIAS_VALIDOS = [1, 2, 3, 4, 5, 6] as const;

// Dias distintos e válidos (inteiros 1-6), por ordem crescente.
export function diasDistintos(dias: unknown): number[] {
  if (!Array.isArray(dias)) return [];
  const set = new Set<number>();
  for (const d of dias) {
    if (Number.isInteger(d) && d >= 1 && d <= 6) set.add(d as number);
  }
  return [...set].sort((a, b) => a - b);
}

// Normaliza o jsonb da base de dados; null se não for uma tabela utilizável.
export function lerTabelaMensalidade(raw: unknown): TabelaMensalidadeDias | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const tabela: TabelaMensalidadeDias = {};
  for (const [chave, valor] of Object.entries(raw as Record<string, unknown>)) {
    const n = Number(chave);
    const v = Number(valor);
    if (Number.isInteger(n) && n >= 1 && Number.isFinite(v) && v >= 0) tabela[String(n)] = v;
  }
  return Object.keys(tabela).length > 0 ? tabela : null;
}

// Modalidade "Só Explicações" (sem sala de estudo) => 0, mesmo com dias.
export function eSoExplicacoes(salaEstudo: boolean, fazExplicacoes: boolean): boolean {
  return !salaEstudo && fazExplicacoes;
}

// Só explicações, sem dias ou sem tabela => 0. Mais dias que a maior chave =>
// valor da maior chave. Sem chave exata => a maior chave que não exceda o nº
// de dias (0 se não houver nenhuma).
export function mensalidadePorDias(tabelaRaw: unknown, dias: unknown, soExplicacoes = false): number {
  if (soExplicacoes) return 0;
  const tabela = lerTabelaMensalidade(tabelaRaw);
  const n = diasDistintos(dias).length;
  if (!tabela || n === 0) return 0;
  const chaves = Object.keys(tabela).map(Number).sort((a, b) => a - b);
  const aplicavel = chaves.filter((c) => c <= n).pop();
  return aplicavel === undefined ? 0 : tabela[String(aplicavel)];
}
