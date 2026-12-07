import { supabase } from '@/lib/supabase';
import type { PeriodoFerias, FeriasAluno, PagamentoFerias } from '@/lib/feriasLogica';

export * from '@/lib/feriasLogica';

/** Acesso às tabelas/RPC das férias (a lógica pura está em lib/feriasLogica.ts). */

function normalizarFerias(r: { aluno_id: string; dias: unknown; valor: unknown }): FeriasAluno {
  return { alunoId: r.aluno_id, dias: Number(r.dias) || 0, valor: Number(r.valor) || 0 };
}

/** Férias do mês por aluno (só dias > 0), via ferias_mes_centro. Direção e secretaria. */
export async function obterFeriasMes(ano: number, mes: number): Promise<Record<string, FeriasAluno>> {
  const { data, error } = await supabase.rpc('ferias_mes_centro', { p_ano: ano, p_mes: mes });
  if (error) throw error;
  const mapa: Record<string, FeriasAluno> = {};
  for (const r of data || []) {
    const f = normalizarFerias(r);
    if (f.dias > 0) mapa[f.alunoId] = f;
  }
  return mapa;
}

export async function obterPagamentosFerias(ano: number, mes: number): Promise<Record<string, PagamentoFerias>> {
  const { data, error } = await supabase
    .from('pagamentos_ferias')
    .select('id, aluno_id, pago, valor_pago, data_pagamento')
    .eq('ano', ano)
    .eq('mes', mes);
  if (error) throw error;
  const mapa: Record<string, PagamentoFerias> = {};
  for (const p of data || []) {
    mapa[p.aluno_id] = {
      id: p.id,
      alunoId: p.aluno_id,
      pago: !!p.pago,
      valorPago: p.valor_pago == null ? null : Number(p.valor_pago),
      dataPagamento: p.data_pagamento ?? null,
    };
  }
  return mapa;
}

export async function obterPeriodosFerias(): Promise<PeriodoFerias[]> {
  const { data, error } = await supabase.from('periodos_ferias').select('id, nome, inicio, fim').order('inicio');
  if (error) throw error;
  return (data || []) as PeriodoFerias[];
}

/**
 * Marca/desmarca o pagamento de férias (upsert por aluno/ano/mês).
 * Marcar grava o valor calculado agora e a data de hoje em Lisboa (passada
 * pelo chamador); desmarcar limpa valor e data.
 */
export async function gravarPagamentoFerias(params: {
  centroId: string; alunoId: string; ano: number; mes: number;
  pago: boolean; valor: number; hojeISO: string;
}): Promise<PagamentoFerias> {
  const { centroId, alunoId, ano, mes, pago, valor, hojeISO } = params;
  const { data, error } = await supabase
    .from('pagamentos_ferias')
    .upsert(
      {
        centro_id: centroId, aluno_id: alunoId, ano, mes, pago,
        valor_pago: pago ? valor : null,
        data_pagamento: pago ? hojeISO : null,
        atualizado_em: new Date().toISOString(),
      },
      { onConflict: 'aluno_id,ano,mes' }
    )
    .select('id, aluno_id, pago, valor_pago, data_pagamento')
    .single();
  if (error) throw error;
  return {
    id: data.id, alunoId: data.aluno_id, pago: !!data.pago,
    valorPago: data.valor_pago == null ? null : Number(data.valor_pago),
    dataPagamento: data.data_pagamento ?? null,
  };
}
