import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * Pedidos de ficha pendentes do centro (RLS: só direção e secretaria os leem).
 * Partilhado pelo selo do menu "Pedidos" (app/admin/layout.tsx) e pelo
 * contador do separador "Fichas" (app/admin/pedidos), para nunca divergirem.
 */
export async function contarFichasPorRever(supabase: SupabaseClient, centroId: string): Promise<number> {
  const { count } = await supabase
    .from('fichas_pedidos')
    .select('id', { count: 'exact', head: true })
    .eq('centro_id', centroId)
    .eq('estado', 'pendente');
  return count ?? 0;
}
