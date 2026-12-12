import { test, expect, type Page } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import { randomInt } from 'node:crypto';
import { readFileSync, existsSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import dotenv from 'dotenv';
import { getHojeLisboa } from '../lib/dataLisboa';
import { definirTarifaStaff } from './helpers/staffRemuneracao';
import { definirFaturacaoAluno } from './helpers/alunosFaturacao';
import { nomeDoMes } from '../lib/email/modelos';
import { processarAvisos } from '../lib/email/avisos';

dotenv.config({ path: '.env.local' });

// Avisos por email (resumo do dia 1 e lembrete). Centro ZZTESTE descartável,
// EMAIL_MODO_TESTE=1 (os emails vão para um ficheiro, o Resend nunca é chamado)
// e o dia é fixado por parâmetro: nada depende da hora nem do dia de hoje.
// processarAvisos é chamado diretamente, sempre restrito ao centro de teste.

const BASE_URL = process.env.BASE_URL || 'http://localhost:3000';
const SUFIXO = String(Date.now());
const CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
const pw = () => Array.from({ length: 14 }, () => CHARS[randomInt(0, CHARS.length)]).join('');
const FICHEIRO = path.join(os.tmpdir(), `studycloud-emails-teste-${SUFIXO}.jsonl`);

const [ANO, MES] = getHojeLisboa().split('-').map(Number);
const ANT = MES === 1 ? { ano: ANO - 1, mes: 12 } : { ano: ANO, mes: MES - 1 };
const p2 = (n: number) => String(n).padStart(2, '0');
const DIA1 = `${ANO}-${p2(MES)}-01`;
const DIA_LEMBRETE = `${ANO}-${p2(MES)}-05`; // limite 8, 3 dias antes
const DIA_LIMITE = 8;
const NIF = '287654321';

const supabaseAdmin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { autoRefreshToken: false, persistSession: false },
});

type Aluno = { id: string; nome: string; emailEnc: string };
let centroId: string;
let professorId: string;
let disciplinaId: number;
let soMensalidade: Aluno;   // mensalidade de M por pagar, sem variáveis
let comExplicacoes: Aluno;  // mensalidade de M por pagar + explicações dadas em M-1
let soDeveAnterior: Aluno;  // mensalidade de M paga, explicações de M-1 por pagar
let tudoPago: Aluno;        // mensalidade de M paga, nada mais
// Excluídos: com mensalidade de M por pagar, mas nunca devem receber nada.
let inativo: Aluno;
let apagado: Aluno;
let semEmail: Aluno;
let emailEmBranco: Aluno;
let admin: { email: string; password: string };
let secretaria: { email: string; password: string };
const limpeza: Array<() => unknown> = [];
let n = 0;

type Email = { para: string; assunto: string; texto: string; html: string };
function emailsEnviados(): Email[] {
  if (!existsSync(FICHEIRO)) return [];
  return readFileSync(FICHEIRO, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
}
const paraAluno = (a: Aluno) => emailsEnviados().filter((e) => e.para === a.emailEnc);

async function criarAuth(email: string, meta: Record<string, unknown>, password = pw()) {
  const { data, error } = await supabaseAdmin.auth.admin.createUser({ email, password, email_confirm: true });
  if (error) throw new Error(`utilizador: ${error.message}`);
  await supabaseAdmin.auth.admin.updateUserById(data.user.id, { app_metadata: meta });
  limpeza.push(() => supabaseAdmin.auth.admin.deleteUser(data.user.id));
  return data.user.id;
}

async function criarAluno(rotulo: string, mensalidadePaga: boolean | null, extra: Record<string, unknown> = {}): Promise<Aluno> {
  n += 1;
  const email = `aluno-avisos-${n}-${SUFIXO}@zzteste.invalid`;
  const id = await criarAuth(email, { centro_id: centroId });
  const nome = `Avisos${rotulo} Silva ${SUFIXO}`;
  const emailEnc = `enc-avisos-${n}-${SUFIXO}@zzteste.invalid`;
  const { error } = await supabaseAdmin.from('alunos').insert({
    id, nome, email, email_encarregado: emailEnc, telefone_encarregado: '912000000',
    ano_escolar: 8, centro_id: centroId, ativo: true, sala_estudo: true, faz_explicacoes: true,
    ...extra,
  });
  if (error) throw new Error(`aluno: ${error.message}`);
  if (mensalidadePaga !== null) {
    const { error: e2 } = await supabaseAdmin.from('mensalidades').insert({
      centro_id: centroId, aluno_id: id, ano: ANO, mes: MES, valor_esperado: 50, pago: mensalidadePaga,
    });
    if (e2) throw new Error(`mensalidade: ${e2.message}`);
  }
  await definirFaturacaoAluno(supabaseAdmin, id, centroId, { mensalidadeBase: 50, nifEncarregado: NIF });
  return { id, nome, emailEnc };
}

// O gatilho de preços só atua quando `dado` passa a true por UPDATE.
async function explicacaoDadaNoMesAnterior(alunoId: string, hora: string) {
  const data = `${ANT.ano}-${p2(ANT.mes)}-10`;
  const { data: exp, error } = await supabaseAdmin.from('explicacoes').insert({
    centro_id: centroId, professor_id: professorId, disciplina_id: disciplinaId, data, hora_inicio: hora,
    created_by: professorId, dado: false, horas_dadas: null,
  }).select().single();
  if (error) throw new Error(`explicação: ${error.message}`);
  limpeza.push(() => supabaseAdmin.from('explicacoes').delete().eq('id', exp.id));
  limpeza.push(() => supabaseAdmin.from('explicacoes_alunos').delete().eq('explicacao_id', exp.id));
  const { error: e2 } = await supabaseAdmin.from('explicacoes_alunos').insert({ explicacao_id: exp.id, aluno_id: alunoId });
  if (e2) throw new Error(`explicação-aluno: ${e2.message}`);
  const { error: e3 } = await supabaseAdmin.from('explicacoes').update({ dado: true, horas_dadas: 1 }).eq('id', exp.id);
  if (e3) throw new Error(`dado: ${e3.message}`);
}

async function configurar(c: { resumo: boolean; lembrete: boolean }) {
  const { error } = await supabaseAdmin.from('config_centro').update({
    aviso_resumo_mes: c.resumo, aviso_lembrete_pagamento: c.lembrete, lembrete_dias_antes: 3, dia_limite_mensalidade: DIA_LIMITE,
  }).eq('id', centroId);
  if (error) throw new Error(`config: ${error.message}`);
}

async function loginUI(p: Page, identificador: string, password: string) {
  await p.goto(`${BASE_URL}/login`, { waitUntil: 'networkidle' });
  await p.fill('input[name="identificador"]', identificador);
  await p.fill('input[type="password"]', password);
  await p.click('button[type="submit"]');
  await p.waitForFunction(() => !location.pathname.startsWith('/login'), { timeout: 20_000 }).catch(() => {});
}

async function limparAvisos() {
  await supabaseAdmin.from('avisos_email').delete().eq('centro_id', centroId);
  rmSync(FICHEIRO, { force: true });
}

test.describe.configure({ mode: 'serial' });

let ficheiroAnterior: string | undefined;

test.describe('Avisos por email — resumo do dia 1 e lembrete', () => {
  test.beforeAll(async () => {
    process.env.EMAIL_MODO_TESTE = '1';
    ficheiroAnterior = process.env.EMAIL_TESTE_FICHEIRO;
    process.env.EMAIL_TESTE_FICHEIRO = FICHEIRO;
    rmSync(FICHEIRO, { force: true });

    const { data: centro, error } = await supabaseAdmin.from('config_centro')
      .insert({ nome_centro: `ZZTESTE Avisos ${SUFIXO}`, email_remetente: `zzteste-avisos-${SUFIXO}@example.invalid`, resend_api_key: null })
      .select('id').single();
    if (error) throw new Error(`centro: ${error.message}`);
    centroId = centro.id;
    limpeza.push(() => supabaseAdmin.from('config_centro').delete().eq('id', centroId));

    const emailProf = `prof-avisos-${SUFIXO}@zzteste.invalid`;
    professorId = await criarAuth(emailProf, { role: 'professor', centro_id: centroId });
    const { error: e1 } = await supabaseAdmin.from('staff').insert({ id: professorId, email: emailProf, name: `ZZTESTE Prof Avisos ${SUFIXO}`, role: 'professor', centro_id: centroId });
    if (e1) throw new Error(`staff: ${e1.message}`);
    limpeza.push(() => supabaseAdmin.from('staff').delete().eq('id', professorId));
    await definirTarifaStaff(supabaseAdmin, professorId, centroId, { tipo: 'fixo', valor: 10 });

    const { data: disc, error: e2 } = await supabaseAdmin.from('subjects').insert({ name: `Disciplina Avisos ${SUFIXO}`, centro_id: centroId }).select('id').single();
    if (e2) throw new Error(`disciplina: ${e2.message}`);
    disciplinaId = disc.id;
    limpeza.push(() => supabaseAdmin.from('subjects').delete().eq('id', disciplinaId));
    const { error: e3 } = await supabaseAdmin.from('precos_explicacoes_familia').insert({ centro_id: centroId, disciplina_id: disciplinaId, ano_escolar: 8, tipo: 'fixo', valor: 15 });
    if (e3) throw new Error(`preço: ${e3.message}`);
    limpeza.push(() => supabaseAdmin.from('precos_explicacoes_familia').delete().eq('centro_id', centroId));

    soMensalidade = await criarAluno('SoMensalidade', false);
    comExplicacoes = await criarAluno('ComExplicacoes', false);
    soDeveAnterior = await criarAluno('SoDeveAnterior', true);
    tudoPago = await criarAluno('TudoPago', true);
    inativo = await criarAluno('Inativo', false, { ativo: false });
    apagado = await criarAluno('Apagado', false, { apagado_em: new Date().toISOString() });
    semEmail = await criarAluno('SemEmail', false, { email_encarregado: null });
    emailEmBranco = await criarAluno('EmailEmBranco', false, { email_encarregado: '   ' });
    for (const a of [inativo, apagado]) await explicacaoDadaNoMesAnterior(a.id, '17:00');

    for (const papel of ['admin', 'secretaria'] as const) {
      const email = `${papel}-avisos-${SUFIXO}@zzteste.invalid`;
      const password = pw();
      const id = await criarAuth(email, { role: papel, centro_id: centroId }, password);
      const { error: es } = await supabaseAdmin.from('staff').insert({ id, email, name: `ZZTESTE ${papel} Avisos ${SUFIXO}`, role: papel, centro_id: centroId });
      if (es) throw new Error(`staff ${papel}: ${es.message}`);
      limpeza.push(() => supabaseAdmin.from('staff').delete().eq('id', id));
      if (papel === 'admin') admin = { email, password }; else secretaria = { email, password };
    }
    await explicacaoDadaNoMesAnterior(comExplicacoes.id, '15:00');
    await explicacaoDadaNoMesAnterior(soDeveAnterior.id, '16:00');
  });

  test.afterAll(async () => {
    // O worker é reutilizado por outros specs (ex. ficha-link): não deixar o
    // ficheiro de emails deste spec (já apagado) no ambiente deles.
    if (ficheiroAnterior === undefined) delete process.env.EMAIL_TESTE_FICHEIRO;
    else process.env.EMAIL_TESTE_FICHEIRO = ficheiroAnterior;
    rmSync(FICHEIRO, { force: true });
    const { data: alunos } = await supabaseAdmin.from('alunos').select('id').eq('centro_id', centroId);
    await supabaseAdmin.from('avisos_email').delete().eq('centro_id', centroId);
    for (const a of alunos || []) {
      for (const t of ['mensalidades', 'explicacoes_alunos', 'pagamentos_explicacoes_familia']) {
        await supabaseAdmin.from(t).delete().eq('aluno_id', a.id);
      }
    }
    await supabaseAdmin.from('mensalidades').delete().eq('centro_id', centroId);
    await supabaseAdmin.from('alunos').delete().eq('centro_id', centroId);
    for (const passo of [...limpeza].reverse()) {
      try {
        const r = (await Promise.resolve(passo())) as { error?: { message: string } } | undefined;
        if (r?.error) console.warn('limpeza: passo com erro (não fatal):', r.error.message);
      } catch (err) {
        console.warn('limpeza: passo lançou (não fatal):', (err as Error)?.message);
      }
    }
  });

  test('a rota do cron recusa pedidos sem segredo válido', async ({ request }) => {
    expect((await request.get(`${BASE_URL}/api/cron/avisos`)).status()).toBe(401);
    const r = await request.get(`${BASE_URL}/api/cron/avisos`, { headers: { authorization: 'Bearer segredo-errado' } });
    expect(r.status()).toBe(401);
  });

  test('resumo do dia 1: aluno só com mensalidade não recebe a linha das explicações', async () => {
    await limparAvisos();
    await configurar({ resumo: true, lembrete: false });
    const r = await processarAvisos(DIA1, centroId);
    expect(r[0].resumo_mes?.erros).toBe(0);

    const emails = paraAluno(soMensalidade);
    expect(emails).toHaveLength(1);
    const t = emails[0].texto;
    expect(t).toContain(`A mensalidade de ${nomeDoMes(MES)}.`);
    expect(t).not.toContain('explicações');
    expect(t).not.toContain('extras');
    expect(t).toContain(`O pagamento termina no dia ${DIA_LIMITE}.`);
    expect(t).not.toContain('€');
    expect(emails[0].html).not.toContain('explicações');
    // Só o primeiro nome do aluno.
    expect(t).toContain('Avisos');
    expect(t).not.toContain('Silva');

    // Quem tudo pago também recebe o resumo (é informativo), sem a linha das variáveis.
    expect(paraAluno(tudoPago)).toHaveLength(1);
    expect(paraAluno(tudoPago)[0].texto).not.toContain('explicações');
  });

  test('resumo do dia 1: aluno com explicações no mês anterior recebe as duas linhas', async () => {
    for (const a of [comExplicacoes, soDeveAnterior]) {
      const emails = paraAluno(a);
      expect(emails).toHaveLength(1);
      const t = emails[0].texto;
      expect(t).toContain(`A mensalidade de ${nomeDoMes(MES)}.`);
      expect(t).toContain(`As explicações e os extras de ${nomeDoMes(ANT.mes)}.`);
      expect(t).toContain(`O pagamento termina no dia ${DIA_LIMITE}.`);
      expect(t).not.toContain('€');
    }
  });

  test('resumo: um só registo por aluno com mes = M, e segunda corrida não repete', async () => {
    const { data } = await supabaseAdmin.from('avisos_email').select('aluno_id, tipo, ano, mes, estado').eq('centro_id', centroId).eq('tipo', 'resumo_mes');
    expect(data).toHaveLength(4);
    for (const l of data!) { expect(l.ano).toBe(ANO); expect(l.mes).toBe(MES); expect(l.estado).toBe('enviado'); }

    const r = await processarAvisos(DIA1, centroId);
    expect(r[0].resumo_mes).toEqual({ enviados: 0, erros: 0 });
    expect(emailsEnviados()).toHaveLength(4);
  });

  test('o resumo não sai noutro dia nem com o interruptor desligado', async () => {
    await limparAvisos();
    await configurar({ resumo: true, lembrete: false });
    await processarAvisos(`${ANO}-${p2(MES)}-02`, centroId);
    expect(emailsEnviados()).toHaveLength(0);
    await configurar({ resumo: false, lembrete: false });
    await processarAvisos(DIA1, centroId);
    expect(emailsEnviados()).toHaveLength(0);
  });

  test('lembrete: vai a quem deve o mês ou só o mês anterior, e não a quem tem tudo pago', async () => {
    await limparAvisos();
    await configurar({ resumo: false, lembrete: true });
    const r = await processarAvisos(DIA_LEMBRETE, centroId);
    expect(r[0].lembrete_pagamento).toEqual({ enviados: 3, erros: 0, sem_nada_por_pagar: 1 });

    for (const a of [soMensalidade, comExplicacoes, soDeveAnterior]) {
      const emails = paraAluno(a);
      expect(emails).toHaveLength(1);
      expect(emails[0].texto).toContain(`Lembramos que o pagamento termina no dia ${DIA_LIMITE}. Pode ver o que falta pagar na área dos encarregados.`);
      expect(emails[0].texto).not.toContain('€');
    }
    expect(paraAluno(tudoPago)).toHaveLength(0);

    const { data } = await supabaseAdmin.from('avisos_email').select('aluno_id, ano, mes').eq('centro_id', centroId).eq('tipo', 'lembrete_pagamento');
    expect(data).toHaveLength(3);
    for (const l of data!) { expect(l.ano).toBe(ANO); expect(l.mes).toBe(MES); }

    const r2 = await processarAvisos(DIA_LEMBRETE, centroId);
    expect(r2[0].lembrete_pagamento?.enviados).toBe(0);
    expect(emailsEnviados()).toHaveLength(3);
  });

  test('lembrete: não sai fora do dia (limite − dias antes)', async () => {
    await limparAvisos();
    await processarAvisos(`${ANO}-${p2(MES)}-06`, centroId);
    expect(emailsEnviados()).toHaveLength(0);
  });

  test('alunos inativos, apagados ou sem email do encarregado não recebem resumo nem lembrete', async () => {
    await limparAvisos();
    await configurar({ resumo: true, lembrete: true });
    const r1 = await processarAvisos(DIA1, centroId);
    const r2 = await processarAvisos(DIA_LEMBRETE, centroId);
    expect(r1[0].resumo_mes).toEqual({ enviados: 4, erros: 0 });
    expect(r2[0].lembrete_pagamento).toEqual({ enviados: 3, erros: 0, sem_nada_por_pagar: 1 });

    for (const a of [inativo, apagado, semEmail, emailEmBranco]) {
      expect(paraAluno(a)).toHaveLength(0);
      const { count } = await supabaseAdmin.from('avisos_email').select('id', { count: 'exact', head: true }).eq('aluno_id', a.id);
      expect(count).toBe(0);
    }
    // 4 resumos + 3 lembretes, todos para alunos elegíveis.
    const permitidos = new Set([soMensalidade, comExplicacoes, soDeveAnterior, tudoPago].map((a) => a.emailEnc));
    const todos = emailsEnviados();
    expect(todos).toHaveLength(7);
    for (const e of todos) expect(permitidos.has(e.para)).toBe(true);
  });

  test('o corpo dos emails (HTML, texto e assunto) não leva "€" nem o NIF do encarregado', async () => {
    // Reaproveita os emails da corrida anterior (resumos e lembretes).
    const todos = emailsEnviados();
    expect(todos.length).toBeGreaterThan(0);
    for (const e of todos) {
      for (const campo of [e.html, e.texto, e.assunto]) {
        expect(campo).not.toContain('€');
        expect(campo).not.toContain('&euro;');
        expect(campo).not.toContain(NIF);
      }
    }
  });

  test('a secretaria não vê "Avisos por email" na Gestão; a direção vê, e o servidor recusa email_resposta inválido', async ({ browser }) => {
    test.setTimeout(90_000);
    const ctxSec = await browser.newContext();
    const pSec = await ctxSec.newPage();
    await loginUI(pSec, secretaria.email, secretaria.password);
    await pSec.goto(`${BASE_URL}/admin/gestao?aba=regras`, { waitUntil: 'domcontentloaded' });
    await pSec.waitForTimeout(4000);
    await expect(pSec.getByText('Avisos por email')).toHaveCount(0);
    // A rota também recusa a secretaria.
    const rSec = await pSec.request.patch(`${BASE_URL}/api/config-centro`, { data: { email_resposta: 'valido@zzteste.invalid' } });
    expect([401, 403]).toContain(rSec.status());
    await ctxSec.close();

    const ctxAdm = await browser.newContext();
    const pAdm = await ctxAdm.newPage();
    await loginUI(pAdm, admin.email, admin.password);
    await pAdm.goto(`${BASE_URL}/admin/gestao?aba=regras`, { waitUntil: 'domcontentloaded' });
    await expect(pAdm.getByRole('heading', { name: 'Avisos por email' })).toBeVisible({ timeout: 15_000 });

    for (const invalido of ['sem-arroba', 'a@b', 'dois@@zzteste.invalid', 'com espaço@zzteste.invalid', `${'x'.repeat(250)}@zzteste.invalid`]) {
      const r = await pAdm.request.patch(`${BASE_URL}/api/config-centro`, { data: { email_resposta: invalido } });
      expect(r.status(), invalido.slice(0, 20)).toBe(400);
      const corpo = await r.json();
      expect(corpo.fieldErrors?.email_resposta).toBeTruthy();
    }
    const { data: cfg } = await supabaseAdmin.from('config_centro').select('email_resposta').eq('id', centroId).single();
    expect(cfg?.email_resposta).toBeNull();

    const ok = await pAdm.request.patch(`${BASE_URL}/api/config-centro`, { data: { email_resposta: 'valido@zzteste.invalid' } });
    expect(ok.status()).toBe(200);
    await ctxAdm.close();
  });
});
