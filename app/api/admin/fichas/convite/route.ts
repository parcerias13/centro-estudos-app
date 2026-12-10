import { NextResponse } from 'next/server';
import { exigirDirecaoOuSecretaria } from '@/lib/apiAuth';
import { adminDb } from '@/lib/ficha/convite';
import { gerarToken, hashToken } from '@/lib/ficha/token';
import { linkFicha, mensagemFicha, urlWhatsAppMensagem } from '@/lib/ficha/mensagem';

export const dynamic = 'force-dynamic';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SEM_CACHE = { 'Cache-Control': 'no-store' };

// Gera o link pessoal da ficha. O token em claro só sai nesta resposta; na base
// de dados fica apenas o SHA-256. Um convite ativo anterior é cancelado.
export async function POST(req: Request) {
  const auth = await exigirDirecaoOuSecretaria();
  if ('erro' in auth) return auth.erro;

  const corpo = await req.json().catch(() => null);
  const alunoId = corpo?.aluno_id;
  if (typeof alunoId !== 'string' || !UUID.test(alunoId)) {
    return NextResponse.json({ error: 'Aluno inválido.' }, { status: 400 });
  }

  const db = adminDb();
  const { data: aluno } = await db
    .from('alunos')
    .select('id, nome, email_encarregado, telemovel_encarregado, telefone_encarregado, apagado_em')
    .eq('id', alunoId).eq('centro_id', auth.centro_id).maybeSingle();
  if (!aluno || aluno.apagado_em) return NextResponse.json({ error: 'Aluno não encontrado.' }, { status: 404 });

  const { data: centro } = await db.from('config_centro').select('nome_centro').eq('id', auth.centro_id).maybeSingle();
  const nomeCentro = centro?.nome_centro?.trim() || 'Centro de estudos';

  const { data: cancelados, error: errCancel } = await db
    .from('fichas_convites')
    .update({ cancelado_em: new Date().toISOString() })
    .eq('aluno_id', alunoId).eq('centro_id', auth.centro_id)
    .is('usado_em', null).is('cancelado_em', null)
    .select('id');
  if (errCancel) return NextResponse.json({ error: 'Não foi possível cancelar o link anterior.' }, { status: 500 });

  const token = gerarToken();
  const { data: convite, error } = await db
    .from('fichas_convites')
    .insert({ centro_id: auth.centro_id, aluno_id: alunoId, token_hash: hashToken(token), criado_por: auth.user.id })
    .select('id, criado_em, expira_em')
    .single();
  if (error || !convite) return NextResponse.json({ error: 'Não foi possível criar o link. Tenta de novo.' }, { status: 500 });

  const link = linkFicha(token);
  const mensagem = mensagemFicha({ centro: nomeCentro, nomeAluno: aluno.nome, link });
  const telefone = aluno.telemovel_encarregado || aluno.telefone_encarregado || '';
  return NextResponse.json({
    link,
    token,
    expira_em: convite.expira_em,
    substituiu_anterior: (cancelados?.length ?? 0) > 0,
    mensagem,
    whatsapp_url: telefone ? urlWhatsAppMensagem(telefone, mensagem) : null,
    tem_email: !!aluno.email_encarregado?.trim(),
  }, { headers: SEM_CACHE });
}
