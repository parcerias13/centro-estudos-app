// Três estados de um aluno: ativo, inativo (saiu, pode voltar) e apagado
// (escondido, recuperável só pela direção). Só a rota /api/admin/estado-aluno
// escreve estas colunas; os ecrãs só as leem.
export type EstadoAluno = 'ativo' | 'inativo' | 'apagado';

export type CamposEstado = {
  ativo?: boolean | null;
  apagado_em?: string | null;
};

export function estadoDoAluno(a: CamposEstado | null | undefined): EstadoAluno {
  if (a?.apagado_em) return 'apagado';
  if (a?.ativo === false) return 'inativo';
  return 'ativo';
}

export type AcaoEstadoAluno = 'previsao' | 'desativar' | 'reativar' | 'apagar' | 'recuperar' | 'limpar';

export type PrevisaoEstado = {
  mensalidadePendente: { ano: number; mes: number; valor: number } | null;
  seriesAfetadas: number;
  sessoesFuturas: number;
};

export type RespostaEstado = {
  ok?: boolean;
  error?: string;
  aviso?: string | null;
  mensalidadeAnulada?: boolean;
  previsao?: PrevisaoEstado;
  limpeza?: 'completa' | 'parcial';
};

export const MSG_CONTA_DESATIVADA = 'Esta conta está desativada. Fala com o centro.';

export async function chamarEstadoAluno(
  acao: AcaoEstadoAluno,
  alunoId: string,
  extra: { mensalidade?: 'anular' | 'manter'; confirmarNome?: string } = {}
): Promise<RespostaEstado> {
  const res = await fetch('/api/admin/estado-aluno', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ acao, alunoId, ...extra }),
  });
  const body = (await res.json().catch(() => ({}))) as RespostaEstado;
  if (!res.ok) return { error: body.error || `Erro (${res.status})` };
  return body;
}
