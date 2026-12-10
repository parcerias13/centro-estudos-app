// Lógica dos avisos por email aos encarregados. SÓ SERVIDOR (chave de serviço).
// O "por pagar" vem sempre da função SQL aluno_tem_por_pagar (a mesma regra
// da Área dos Encarregados) — nada é recalculado aqui.
import { createClient } from '@supabase/supabase-js';
import { enviarEmail, erroSemDadosPessoais, modoTesteEmail, EMAIL_REGEX } from './enviar';
import { modeloLembretePagamento, modeloResumoMes, type EmailMontado } from './modelos';

function admin() {
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

type TipoAviso = 'resumo_mes' | 'lembrete_pagamento';

type ConfigAvisos = {
  id: string;
  nome_centro: string | null;
  email_resposta: string | null;
  aviso_resumo_mes: boolean;
  aviso_lembrete_pagamento: boolean;
  lembrete_dias_antes: number | null;
  dia_limite_mensalidade: number | null;
};

export type ResumoCentro = {
  centro_id: string;
  resumo_mes: { enviados: number; erros: number } | null;
  lembrete_pagamento: { enviados: number; erros: number; sem_nada_por_pagar: number } | null;
};

const PAUSA_MS = 600; // Resend: limite de 2 pedidos por segundo.
const dormir = (ms: number) => new Promise((r) => setTimeout(r, ms));

function mesAnterior(ano: number, mes: number) {
  return mes === 1 ? { ano: ano - 1, mes: 12 } : { ano, mes: mes - 1 };
}

async function alunosElegiveis(db: ReturnType<typeof admin>, centroId: string) {
  const todos: { id: string; nome: string; email_encarregado: string }[] = [];
  for (let de = 0; ; de += 1000) {
    const { data, error } = await db
      .from('alunos')
      .select('id, nome, email_encarregado')
      .eq('centro_id', centroId)
      .eq('ativo', true)
      .is('apagado_em', null)
      .not('email_encarregado', 'is', null)
      .order('id')
      .range(de, de + 999);
    if (error) throw new Error(erroSemDadosPessoais(error));
    for (const a of data ?? []) {
      if (a.email_encarregado && a.email_encarregado.trim() !== '') {
        todos.push({ id: a.id, nome: a.nome, email_encarregado: a.email_encarregado.trim() });
      }
    }
    if (!data || data.length < 1000) break;
  }
  return todos;
}

async function jaEnviados(db: ReturnType<typeof admin>, centroId: string, tipo: TipoAviso, ano: number, mes: number) {
  const { data, error } = await db
    .from('avisos_email')
    .select('aluno_id')
    .eq('centro_id', centroId).eq('tipo', tipo).eq('ano', ano).eq('mes', mes).eq('estado', 'enviado');
  if (error) throw new Error(erroSemDadosPessoais(error));
  return new Set((data ?? []).map((l) => l.aluno_id as string));
}

async function registar(
  db: ReturnType<typeof admin>,
  l: { centro_id: string; aluno_id: string | null; tipo: 'resumo_mes' | 'lembrete_pagamento' | 'teste'; ano: number; mes: number; estado: 'enviado' | 'erro'; erro?: string | null }
) {
  await db.from('avisos_email').insert({ ...l, erro: l.erro ?? null });
}

async function enviarAvisoAluno(
  db: ReturnType<typeof admin>,
  cfg: ConfigAvisos,
  tipo: TipoAviso,
  ano: number,
  mes: number,
  aluno: { id: string; nome: string; email_encarregado: string },
  montar: () => EmailMontado
): Promise<boolean> {
  const centro = cfg.nome_centro?.trim() || 'Centro de estudos';
  if (!EMAIL_REGEX.test(aluno.email_encarregado)) {
    await registar(db, { centro_id: cfg.id, aluno_id: aluno.id, tipo, ano, mes, estado: 'erro', erro: 'Email do encarregado inválido.' });
    return false;
  }
  const m = montar();
  const r = await enviarEmail({ para: aluno.email_encarregado, nomeCentro: centro, respostaPara: cfg.email_resposta, ...m });
  await registar(db, { centro_id: cfg.id, aluno_id: aluno.id, tipo, ano, mes, estado: r.ok ? 'enviado' : 'erro', erro: r.ok ? null : r.erro });
  if (!modoTesteEmail()) await dormir(PAUSA_MS);
  return r.ok;
}

/**
 * Corre os avisos de um dia. `hojeISO` vem sempre de getHojeLisboa() (ou, só
 * em modo de teste, de um parâmetro). `centroUnico` restringe a um centro.
 */
export async function processarAvisos(hojeISO: string, centroUnico?: string): Promise<ResumoCentro[]> {
  const db = admin();
  const [anoHoje, mesHoje, diaHoje] = hojeISO.split('-').map(Number);

  let q = db
    .from('config_centro')
    .select('id, nome_centro, email_resposta, aviso_resumo_mes, aviso_lembrete_pagamento, lembrete_dias_antes, dia_limite_mensalidade')
    .or('aviso_resumo_mes.eq.true,aviso_lembrete_pagamento.eq.true');
  if (centroUnico) q = q.eq('id', centroUnico);
  const { data: centros, error } = await q;
  if (error) throw new Error(erroSemDadosPessoais(error));

  const saida: ResumoCentro[] = [];
  for (const cfg of (centros ?? []) as ConfigAvisos[]) {
    // Centros descartáveis dos testes nunca recebem avisos reais.
    if (!modoTesteEmail() && (cfg.nome_centro ?? '').toUpperCase().startsWith('ZZTESTE')) continue;

    const res: ResumoCentro = { centro_id: cfg.id, resumo_mes: null, lembrete_pagamento: null };
    const centro = cfg.nome_centro?.trim() || 'Centro de estudos';

    const diaLimite = cfg.dia_limite_mensalidade ?? 8;
    const ant = mesAnterior(anoHoje, mesHoje);

    // Dia 1 do mês M: o que há a pagar (mensalidade de M; variáveis de M-1). Registo com mes = M.
    if (diaHoje === 1 && cfg.aviso_resumo_mes) {
      const feitos = await jaEnviados(db, cfg.id, 'resumo_mes', anoHoje, mesHoje);
      const r = { enviados: 0, erros: 0 };
      for (const a of await alunosElegiveis(db, cfg.id)) {
        if (feitos.has(a.id)) continue;
        const { data: temVar, error: e } = await db.rpc('aluno_tem_variaveis_no_mes', { p_aluno: a.id, p_ano: ant.ano, p_mes: ant.mes });
        if (e) {
          await registar(db, { centro_id: cfg.id, aluno_id: a.id, tipo: 'resumo_mes', ano: anoHoje, mes: mesHoje, estado: 'erro', erro: erroSemDadosPessoais(e) });
          r.erros++;
          continue;
        }
        const ok = await enviarAvisoAluno(db, cfg, 'resumo_mes', anoHoje, mesHoje, a, () =>
          modeloResumoMes({ centro, mes: mesHoje, diaLimite, nomeAluno: a.nome, comVariaveis: temVar === true }));
        if (ok) r.enviados++; else r.erros++;
      }
      res.resumo_mes = r;
    }

    const diasAntes = cfg.lembrete_dias_antes ?? 3;
    // Se o prazo cair antes do dia 1 (ex.: limite 2, 5 dias antes), não há lembrete.
    if (cfg.aviso_lembrete_pagamento && diaLimite - diasAntes >= 1 && diaHoje === diaLimite - diasAntes) {
      const feitos = await jaEnviados(db, cfg.id, 'lembrete_pagamento', anoHoje, mesHoje);
      const r = { enviados: 0, erros: 0, sem_nada_por_pagar: 0 };
      for (const a of await alunosElegiveis(db, cfg.id)) {
        if (feitos.has(a.id)) continue;
        // Mês M (mensalidade) e M-1 (variáveis): basta um deles ter algo por pagar.
        const [rM, rAnt] = await Promise.all([
          db.rpc('aluno_tem_por_pagar', { p_aluno: a.id, p_ano: anoHoje, p_mes: mesHoje }),
          db.rpc('aluno_tem_por_pagar', { p_aluno: a.id, p_ano: ant.ano, p_mes: ant.mes }),
        ]);
        const e = rM.error ?? rAnt.error;
        const porPagar = rM.data === true || rAnt.data === true;
        if (e) {
          await registar(db, { centro_id: cfg.id, aluno_id: a.id, tipo: 'lembrete_pagamento', ano: anoHoje, mes: mesHoje, estado: 'erro', erro: erroSemDadosPessoais(e) });
          r.erros++;
          continue;
        }
        if (!porPagar) { r.sem_nada_por_pagar++; continue; }
        const ok = await enviarAvisoAluno(db, cfg, 'lembrete_pagamento', anoHoje, mesHoje, a, () =>
          modeloLembretePagamento({ centro, mes: mesHoje, diaLimite, nomeAluno: a.nome }));
        if (ok) r.enviados++; else r.erros++;
      }
      res.lembrete_pagamento = r;
    }
    saida.push(res);
  }
  return saida;
}

/** Email de teste (modelo do resumo) para a conta da direção. No máximo 5 por hora por centro. */
export async function enviarEmailDeTeste(centroId: string, destino: string, hojeISO: string): Promise<{ ok: true } | { ok: false; erro: string; status: number }> {
  const db = admin();
  const [ano, mes] = hojeISO.split('-').map(Number);
  const { data: cfg } = await db.from('config_centro').select('id, nome_centro, email_resposta').eq('id', centroId).maybeSingle();
  if (!cfg) return { ok: false, erro: 'Centro não encontrado.', status: 404 };

  const desde = new Date(Date.now() - 3600_000).toISOString();
  const { count } = await db.from('avisos_email').select('id', { count: 'exact', head: true })
    .eq('centro_id', centroId).eq('tipo', 'teste').gte('criado_em', desde);
  if ((count ?? 0) >= 5) return { ok: false, erro: 'Já enviaste 5 emails de teste na última hora. Tenta mais tarde.', status: 429 };

  const centro = cfg.nome_centro?.trim() || 'Centro de estudos';
  const m = modeloResumoMes({ centro, mes, diaLimite: 8, nomeAluno: 'Aluno Exemplo', comVariaveis: true });
  const r = await enviarEmail({ para: destino, nomeCentro: centro, respostaPara: cfg.email_resposta, ...m });
  await registar(db, { centro_id: centroId, aluno_id: null, tipo: 'teste', ano, mes, estado: r.ok ? 'enviado' : 'erro', erro: r.ok ? null : r.erro });
  return r.ok ? { ok: true } : { ok: false, erro: r.erro, status: 502 };
}
