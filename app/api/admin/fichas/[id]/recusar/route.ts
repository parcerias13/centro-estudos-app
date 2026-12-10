import { NextResponse } from 'next/server';
import { exigirDirecaoOuSecretaria } from '@/lib/apiAuth';
import { adminDb } from '@/lib/ficha/convite';

export const dynamic = 'force-dynamic';

// Recusa um pedido: motivo obrigatório (até 300). Nada muda na ficha.
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const auth = await exigirDirecaoOuSecretaria();
  if ('erro' in auth) return auth.erro;
  const { id } = await ctx.params;
  const corpo = await req.json().catch(() => ({}));
  const motivo = typeof corpo?.motivo === 'string' ? corpo.motivo.trim() : '';
  if (motivo === '') return NextResponse.json({ error: 'Indica o motivo da recusa.', fieldErrors: { motivo: 'Indica o motivo da recusa.' } }, { status: 400 });
  if (motivo.length > 300) return NextResponse.json({ error: 'O motivo não pode ter mais de 300 caracteres.', fieldErrors: { motivo: 'Máximo de 300 caracteres.' } }, { status: 400 });

  const { data, error } = await adminDb()
    .from('fichas_pedidos')
    .update({ estado: 'recusado', revisto_por: auth.user.id, revisto_em: new Date().toISOString(), motivo_recusa: motivo })
    .eq('id', id).eq('centro_id', auth.centro_id).eq('estado', 'pendente').select('id');
  if (error) return NextResponse.json({ error: 'Não foi possível recusar o pedido.' }, { status: 500 });
  if (!data || data.length === 0) return NextResponse.json({ error: 'Pedido não encontrado ou já revisto.' }, { status: 409 });
  return NextResponse.json({ success: true });
}
