import { NextResponse } from 'next/server';
import { timingSafeEqual } from 'node:crypto';
import { getHojeLisboa } from '@/lib/dataLisboa';
import { processarAvisos } from '@/lib/email/avisos';
import { modoTesteEmail } from '@/lib/email/enviar';

// Chamada uma vez por dia pelo Vercel Cron (vercel.json), com
// "Authorization: Bearer <CRON_SECRET>". Tudo o resto é recusado.
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

function segredoValido(cabecalho: string | null): boolean {
  const segredo = process.env.CRON_SECRET;
  if (!segredo || !cabecalho) return false;
  const esperado = Buffer.from(`Bearer ${segredo}`);
  const recebido = Buffer.from(cabecalho);
  return recebido.length === esperado.length && timingSafeEqual(recebido, esperado);
}

export async function GET(req: Request) {
  if (!segredoValido(req.headers.get('authorization'))) {
    return NextResponse.json({ error: 'Não autorizado.' }, { status: 401 });
  }

  let hoje = getHojeLisboa();
  let centro: string | undefined;

  // Só em modo de teste (EMAIL_MODO_TESTE=1, nunca em produção): permite fixar
  // o dia e restringir a UM centro, para os testes nunca tocarem em centros reais.
  if (modoTesteEmail()) {
    const url = new URL(req.url);
    const c = url.searchParams.get('centro');
    const h = url.searchParams.get('hoje');
    if (!c || !/^[0-9a-f-]{36}$/i.test(c)) {
      return NextResponse.json({ error: 'Em modo de teste é obrigatório indicar ?centro=<id>.' }, { status: 400 });
    }
    centro = c;
    if (h) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(h)) return NextResponse.json({ error: 'Data inválida.' }, { status: 400 });
      hoje = h;
    }
  }

  try {
    const centros = await processarAvisos(hoje, centro);
    return NextResponse.json({ ok: true, hoje, centros });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message.slice(0, 200) : 'Erro' }, { status: 500 });
  }
}
