import { NextResponse } from 'next/server';
import { exigirDirecaoOuSecretaria } from '@/lib/apiAuth';
import { adminDb } from '@/lib/ficha/convite';

export const dynamic = 'force-dynamic';

// Pedidos pendentes do centro, com o que está hoje na ficha ("atual") para a comparação.
export async function GET() {
  const auth = await exigirDirecaoOuSecretaria();
  if ('erro' in auth) return auth.erro;
  const db = adminDb();

  const { data: pedidos, error } = await db
    .from('fichas_pedidos')
    .select('id, aluno_id, dados, submetido_em')
    .eq('centro_id', auth.centro_id).eq('estado', 'pendente')
    .order('submetido_em', { ascending: true });
  if (error) return NextResponse.json({ error: 'Não foi possível carregar os pedidos.' }, { status: 500 });

  const ids = [...new Set((pedidos ?? []).map((p) => p.aluno_id))];
  const [{ data: alunos }, { data: fat }] = ids.length
    ? await Promise.all([
        db.from('alunos')
          .select('id, nome, email_encarregado, telemovel_encarregado, telefone_encarregado, data_nascimento, escola, turma, saida_autorizada')
          .eq('centro_id', auth.centro_id).in('id', ids),
        db.from('alunos_faturacao').select('aluno_id, nif_encarregado, morada_encarregado').eq('centro_id', auth.centro_id).in('aluno_id', ids),
      ])
    : [{ data: [] }, { data: [] }];

  const porAluno = new Map((alunos ?? []).map((a) => [a.id, a]));
  const porFat = new Map((fat ?? []).map((f) => [f.aluno_id, f]));
  return NextResponse.json({
    pedidos: (pedidos ?? []).map((p) => {
      const a = porAluno.get(p.aluno_id);
      const f = porFat.get(p.aluno_id);
      return {
        id: p.id,
        aluno_id: p.aluno_id,
        aluno_nome: a?.nome ?? 'Aluno',
        submetido_em: p.submetido_em,
        dados: p.dados,
        atual: {
          email_encarregado: a?.email_encarregado ?? null,
          telemovel_encarregado: a?.telemovel_encarregado ?? null,
          telefone_encarregado: a?.telefone_encarregado ?? null,
          nif_encarregado: f?.nif_encarregado ?? null,
          morada_encarregado: f?.morada_encarregado ?? null,
          data_nascimento: a?.data_nascimento ?? null,
          escola: a?.escola ?? null,
          turma: a?.turma ?? null,
          saida_autorizada: a?.saida_autorizada ?? null,
        },
      };
    }),
  }, { headers: { 'Cache-Control': 'no-store' } });
}
