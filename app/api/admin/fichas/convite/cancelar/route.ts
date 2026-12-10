import { NextResponse } from 'next/server';
import { exigirDirecaoOuSecretaria } from '@/lib/apiAuth';
import { adminDb } from '@/lib/ficha/convite';

export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  const auth = await exigirDirecaoOuSecretaria();
  if ('erro' in auth) return auth.erro;
  const corpo = await req.json().catch(() => null);
  const alunoId = corpo?.aluno_id;
  if (typeof alunoId !== 'string') return NextResponse.json({ error: 'Aluno inválido.' }, { status: 400 });

  const { data, error } = await adminDb()
    .from('fichas_convites')
    .update({ cancelado_em: new Date().toISOString() })
    .eq('aluno_id', alunoId).eq('centro_id', auth.centro_id)
    .is('usado_em', null).is('cancelado_em', null)
    .select('id');
  if (error) return NextResponse.json({ error: 'Não foi possível cancelar o link.' }, { status: 500 });
  return NextResponse.json({ success: true, cancelados: data?.length ?? 0 });
}
