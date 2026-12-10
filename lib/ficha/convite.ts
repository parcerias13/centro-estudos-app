// Convites de ficha: ligação ao Supabase e validade. SÓ SERVIDOR (chave de serviço).
import { createClient } from '@supabase/supabase-js';
import { formatoTokenValido, hashToken } from './token';
import { primeiroNome } from '../email/modelos';

export function adminDb() {
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

export type ConviteValido = {
  id: string;
  centro_id: string;
  aluno_id: string;
  nome_centro: string;
  primeiro_nome: string;
  email_resposta: string | null;
};

/** Convite não usado, não cancelado, não expirado, de um aluno não apagado. Nunca diz porque não é válido. */
export async function conviteValidoPorToken(db: ReturnType<typeof adminDb>, token: unknown): Promise<ConviteValido | null> {
  if (!formatoTokenValido(token)) return null;
  const { data: c } = await db
    .from('fichas_convites')
    .select('id, centro_id, aluno_id, expira_em, usado_em, cancelado_em')
    .eq('token_hash', hashToken(token))
    .maybeSingle();
  if (!c || c.usado_em || c.cancelado_em) return null;
  // Comparação de instantes (independente do fuso): não decide dia nem mês.
  if (!(new Date(c.expira_em).getTime() > Date.now())) return null;

  const [{ data: aluno }, { data: centro }] = await Promise.all([
    db.from('alunos').select('nome, apagado_em').eq('id', c.aluno_id).eq('centro_id', c.centro_id).maybeSingle(),
    db.from('config_centro').select('nome_centro, email_resposta').eq('id', c.centro_id).maybeSingle(),
  ]);
  if (!aluno || aluno.apagado_em || !centro) return null;
  return {
    id: c.id,
    centro_id: c.centro_id,
    aluno_id: c.aluno_id,
    nome_centro: centro.nome_centro?.trim() || 'Centro de estudos',
    primeiro_nome: primeiroNome(aluno.nome),
    email_resposta: centro.email_resposta ?? null,
  };
}
