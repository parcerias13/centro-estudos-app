import { NextResponse } from 'next/server';
import { adminDb, conviteValidoPorToken } from '@/lib/ficha/convite';
import { formatoTokenValido, hashToken } from '@/lib/ficha/token';
import { validarFicha } from '@/lib/ficha/validacao';
import { ipDoPedido, permitirPedido } from '@/lib/ficha/limite';
import { enviarEmail } from '@/lib/email/enviar';
import { modeloConfirmacaoFicha } from '@/lib/email/modelos';

export const dynamic = 'force-dynamic';

const INVALIDO = 'Este link já não é válido. Peça um novo ao centro.';
const SEM_CACHE = { 'Cache-Control': 'no-store' };

// Rota PÚBLICA (sem sessão). Tudo é revalidado aqui; o cliente nunca é de confiança.
export async function POST(req: Request) {
  if (!permitirPedido(`ficha-ip:${ipDoPedido(req)}`, 30, 10 * 60_000)) {
    return NextResponse.json({ error: 'Demasiadas tentativas. Tente mais tarde.' }, { status: 429, headers: SEM_CACHE });
  }
  const corpo = await req.json().catch(() => null);
  const token = corpo?.token;
  if (!formatoTokenValido(token)) return NextResponse.json({ error: INVALIDO }, { status: 410, headers: SEM_CACHE });
  if (!permitirPedido(`ficha-convite:${hashToken(token)}`, 10, 10 * 60_000)) {
    return NextResponse.json({ error: 'Demasiadas tentativas. Tente mais tarde.' }, { status: 429, headers: SEM_CACHE });
  }

  const db = adminDb();
  const convite = await conviteValidoPorToken(db, token);
  if (!convite) return NextResponse.json({ error: INVALIDO }, { status: 410, headers: SEM_CACHE });

  const v = validarFicha(corpo, 'pais');
  if (!v.ok) return NextResponse.json({ error: 'Corrija os campos assinalados.', fieldErrors: v.erros }, { status: 400, headers: SEM_CACHE });

  // Reclama o convite (uma só utilização, mesmo com dois envios em simultâneo).
  const agora = new Date().toISOString();
  const { data: reclamado } = await db
    .from('fichas_convites').update({ usado_em: agora })
    .eq('id', convite.id).is('usado_em', null).is('cancelado_em', null).select('id');
  if (!reclamado || reclamado.length === 0) return NextResponse.json({ error: INVALIDO }, { status: 410, headers: SEM_CACHE });

  const { error } = await db.from('fichas_pedidos').insert({
    centro_id: convite.centro_id,
    aluno_id: convite.aluno_id,
    convite_id: convite.id,
    dados: { ...v.dados, politica_aceite_em: agora },
    estado: 'pendente',
  });
  if (error) {
    await db.from('fichas_convites').update({ usado_em: null }).eq('id', convite.id);
    return NextResponse.json({ error: 'Não foi possível guardar. Tente de novo.' }, { status: 500, headers: SEM_CACHE });
  }

  // Confirmação ao encarregado (sem dados). Falhar aqui nunca desfaz o pedido.
  try {
    if (v.dados.email_encarregado) {
      const m = modeloConfirmacaoFicha({ centro: convite.nome_centro, nomeAluno: convite.primeiro_nome });
      await enviarEmail({ para: v.dados.email_encarregado, nomeCentro: convite.nome_centro, respostaPara: convite.email_resposta, ...m });
    }
  } catch { /* ignorado de propósito */ }

  return NextResponse.json({ success: true }, { headers: SEM_CACHE });
}
