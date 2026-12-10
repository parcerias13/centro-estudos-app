import { NextResponse } from 'next/server';
import { exigirAdmin } from '@/lib/apiAuth';
import { getHojeLisboa } from '@/lib/dataLisboa';
import { enviarEmailDeTeste } from '@/lib/email/avisos';

// Botão "Enviar email de teste para mim": manda o modelo do resumo ao email da
// conta da direção que está autenticada (nunca a um endereço vindo do pedido).
export async function POST() {
  const auth = await exigirAdmin();
  if ('erro' in auth) return auth.erro;
  if (!auth.user.email) return NextResponse.json({ error: 'A conta não tem email.' }, { status: 400 });

  const r = await enviarEmailDeTeste(auth.centro_id, auth.user.email, getHojeLisboa());
  if (!r.ok) return NextResponse.json({ error: r.erro }, { status: r.status });
  return NextResponse.json({ success: true });
}
