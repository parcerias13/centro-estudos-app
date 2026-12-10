import { NextResponse } from 'next/server';
import { exigirDirecaoOuSecretaria } from '@/lib/apiAuth';
import { adminDb } from '@/lib/ficha/convite';
import { formatoTokenValido, hashToken } from '@/lib/ficha/token';
import { linkFicha } from '@/lib/ficha/mensagem';
import { permitirPedido } from '@/lib/ficha/limite';
import { enviarEmail, EMAIL_REGEX, erroSemDadosPessoais } from '@/lib/email/enviar';
import { modeloLinkFicha } from '@/lib/email/modelos';

export const dynamic = 'force-dynamic';

// Envia o link ao email do encarregado JÁ GUARDADO na ficha (nunca a um
// endereço vindo do pedido). O token tem de corresponder ao convite ativo.
export async function POST(req: Request) {
  const auth = await exigirDirecaoOuSecretaria();
  if ('erro' in auth) return auth.erro;
  if (!permitirPedido(`ficha-email:${auth.user.id}`, 20, 10 * 60_000)) {
    return NextResponse.json({ error: 'Demasiados envios. Tenta mais tarde.' }, { status: 429 });
  }

  const corpo = await req.json().catch(() => null);
  const alunoId = corpo?.aluno_id;
  const token = corpo?.token;
  if (typeof alunoId !== 'string' || !formatoTokenValido(token)) {
    return NextResponse.json({ error: 'Pedido inválido.' }, { status: 400 });
  }

  const db = adminDb();
  const { data: convite } = await db
    .from('fichas_convites').select('id, expira_em, usado_em, cancelado_em')
    .eq('token_hash', hashToken(token)).eq('aluno_id', alunoId).eq('centro_id', auth.centro_id).maybeSingle();
  if (!convite || convite.usado_em || convite.cancelado_em || !(new Date(convite.expira_em).getTime() > Date.now())) {
    return NextResponse.json({ error: 'O link já não está ativo. Gera um novo.' }, { status: 409 });
  }

  const [{ data: aluno }, { data: centro }] = await Promise.all([
    db.from('alunos').select('nome, email_encarregado').eq('id', alunoId).eq('centro_id', auth.centro_id).maybeSingle(),
    db.from('config_centro').select('nome_centro, email_resposta').eq('id', auth.centro_id).maybeSingle(),
  ]);
  const destino = aluno?.email_encarregado?.trim();
  if (!aluno || !destino || !EMAIL_REGEX.test(destino)) {
    return NextResponse.json({ error: 'O aluno não tem um email do encarregado válido.' }, { status: 400 });
  }
  const nomeCentro = centro?.nome_centro?.trim() || 'Centro de estudos';
  const m = modeloLinkFicha({ centro: nomeCentro, nomeAluno: aluno.nome, link: linkFicha(token) });
  const r = await enviarEmail({ para: destino, nomeCentro, respostaPara: centro?.email_resposta, ...m });
  if (!r.ok) return NextResponse.json({ error: erroSemDadosPessoais(r.erro) }, { status: 502 });
  return NextResponse.json({ success: true });
}
