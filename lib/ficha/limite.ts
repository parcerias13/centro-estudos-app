// Limitador de pedidos em memória (SÓ SERVIDOR). Cada instância serverless tem
// o seu contador: é um travão parcial contra spam, não uma garantia global.
const baldes = new Map<string, number[]>();

/** true se o pedido é permitido (e fica contado); false se excedeu `max` na janela. */
export function permitirPedido(chave: string, max: number, janelaMs: number): boolean {
  const agora = Date.now();
  const recentes = (baldes.get(chave) ?? []).filter((t) => agora - t < janelaMs);
  if (recentes.length >= max) { baldes.set(chave, recentes); return false; }
  recentes.push(agora);
  baldes.set(chave, recentes);
  if (baldes.size > 5000) {
    for (const [k, v] of baldes) if (v.every((t) => agora - t >= janelaMs)) baldes.delete(k);
  }
  return true;
}

export function ipDoPedido(req: Request): string {
  const xff = req.headers.get('x-forwarded-for');
  return (xff ? xff.split(',')[0].trim() : req.headers.get('x-real-ip') ?? 'desconhecido').slice(0, 64);
}
