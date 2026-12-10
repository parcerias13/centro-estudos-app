import { NextResponse } from 'next/server';
import { exigirDirecaoOuSecretaria } from '@/lib/apiAuth';
import { adminDb } from '@/lib/ficha/convite';
import { CAMPOS_FICHA, camposParaAlunos, camposParaFaturacao, validarFicha } from '@/lib/ficha/validacao';

export const dynamic = 'force-dynamic';

// Aprova um pedido: copia para `alunos` e `alunos_faturacao` só os campos
// preenchidos (com as correções opcionais de quem revê, revalidadas).
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const auth = await exigirDirecaoOuSecretaria();
  if ('erro' in auth) return auth.erro;
  const { id } = await ctx.params;
  const corpo = await req.json().catch(() => ({}));
  const correcoes = corpo?.correcoes && typeof corpo.correcoes === 'object' && !Array.isArray(corpo.correcoes) ? corpo.correcoes : {};

  const db = adminDb();
  const { data: pedido } = await db
    .from('fichas_pedidos').select('id, aluno_id, dados, estado')
    .eq('id', id).eq('centro_id', auth.centro_id).maybeSingle();
  if (!pedido) return NextResponse.json({ error: 'Pedido não encontrado.' }, { status: 404 });
  if (pedido.estado !== 'pendente') return NextResponse.json({ error: 'Este pedido já foi revisto.' }, { status: 409 });

  const { data: aluno } = await db.from('alunos').select('id, apagado_em').eq('id', pedido.aluno_id).eq('centro_id', auth.centro_id).maybeSingle();
  if (!aluno || aluno.apagado_em) return NextResponse.json({ error: 'O aluno já não existe na lista.' }, { status: 409 });

  const base: Record<string, unknown> = {};
  for (const c of CAMPOS_FICHA) if (pedido.dados && c in pedido.dados) base[c] = pedido.dados[c];
  for (const c of CAMPOS_FICHA) if (c in correcoes) base[c] = correcoes[c];
  const v = validarFicha(base, 'revisao');
  if (!v.ok) return NextResponse.json({ error: 'Corrige os campos assinalados.', fieldErrors: v.erros }, { status: 400 });

  // Reclama o pedido antes de escrever (dois cliques nunca aplicam duas vezes).
  const agora = new Date().toISOString();
  const { data: reclamado } = await db
    .from('fichas_pedidos')
    .update({ estado: 'aprovado', revisto_por: auth.user.id, revisto_em: agora })
    .eq('id', id).eq('estado', 'pendente').select('id');
  if (!reclamado || reclamado.length === 0) return NextResponse.json({ error: 'Este pedido já foi revisto.' }, { status: 409 });

  const repor = () => db.from('fichas_pedidos').update({ estado: 'pendente', revisto_por: null, revisto_em: null }).eq('id', id);

  const paraAlunos = camposParaAlunos(v.dados);
  if (Object.keys(paraAlunos).length > 0) {
    const { error } = await db.from('alunos').update(paraAlunos).eq('id', pedido.aluno_id).eq('centro_id', auth.centro_id);
    if (error) { await repor(); return NextResponse.json({ error: 'Não foi possível gravar a ficha do aluno.' }, { status: 500 }); }
  }

  const paraFat = camposParaFaturacao(v.dados);
  if (Object.keys(paraFat).length > 0) {
    const { data: existente } = await db.from('alunos_faturacao').select('aluno_id').eq('aluno_id', pedido.aluno_id).maybeSingle();
    const { error } = existente
      ? await db.from('alunos_faturacao').update(paraFat).eq('aluno_id', pedido.aluno_id).eq('centro_id', auth.centro_id)
      : await db.from('alunos_faturacao').insert({ aluno_id: pedido.aluno_id, centro_id: auth.centro_id, mensalidade_base: 0, ...paraFat });
    if (error) { await repor(); return NextResponse.json({ error: 'Os dados do aluno foram gravados, mas a faturação falhou. O pedido voltou a pendente.' }, { status: 500 }); }
  }

  return NextResponse.json({ success: true });
}
