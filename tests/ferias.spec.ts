import { test, expect, type Page, type Browser } from '@playwright/test';
import { mesDeAno } from '../lib/formatoDatas';
import { createClient } from '@supabase/supabase-js';
import { randomInt } from 'node:crypto';
import dotenv from 'dotenv';
import ExcelJS from 'exceljs';
import path from 'node:path';
import os from 'node:os';
import { getHojeLisboa } from '../lib/dataLisboa';

dotenv.config({ path: '.env.local' });

// Férias cobradas pelas presenças (preço por dia, máximo por semana).
// Só centros ZZTESTE descartáveis (A com preço, B sem preço), apagados no fim.
// Os cenários de cálculo usam datas fixas já passadas (2025); os de ecrã usam
// o mês anterior a "hoje" em Lisboa, calculado em runtime.

const BASE_URL = process.env.BASE_URL || 'http://localhost:3000';
const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const SUPABASE_ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
const CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
const SUFIXO = String(Date.now());
const HOJE = getHojeLisboa();
const [ANO_HOJE, MES_HOJE] = HOJE.split('-').map(Number);
const CODIGO = '5931';

const pw = () => Array.from({ length: 14 }, () => CHARS[randomInt(0, CHARS.length)]).join('');
const supabaseAdmin = createClient(SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { autoRefreshToken: false, persistSession: false } });

type Conta = { email: string; password: string; id: string };
type Aluno = Conta & { nome: string };

let centroA: string;
let centroB: string;
let adminA: Conta;
let secretariaA: Conta;
let professorA: Conta;
let adminB: Conta;
const limpeza: Array<() => unknown> = [];
let n = 0;

// Mês anterior a hoje (Lisboa) e dias úteis dele, só aritmética de calendário em UTC.
const MES_ANT = MES_HOJE === 1 ? 12 : MES_HOJE - 1;
const ANO_ANT = MES_HOJE === 1 ? ANO_HOJE - 1 : ANO_HOJE;
const pad = (x: number) => String(x).padStart(2, '0');
const iso = (a: number, m: number, d: number) => `${a}-${pad(m)}-${pad(d)}`;
const ultimoDia = new Date(Date.UTC(ANO_ANT, MES_ANT, 0)).getUTCDate();
const primeiraSegunda = (() => {
  for (let d = 1; d <= 7; d++) if (new Date(Date.UTC(ANO_ANT, MES_ANT - 1, d)).getUTCDay() === 1) return d;
  throw new Error('sem segunda-feira');
})();
const dia = (d: number) => iso(ANO_ANT, MES_ANT, d);

async function criarCentro(nome: string, precoDia: number | null, precoSemana: number | null, valorFora: number | null) {
  const { data, error } = await supabaseAdmin.from('config_centro')
    .insert({
      nome_centro: `ZZTESTE ${nome} ${SUFIXO}`, email_remetente: `zzteste-${nome.toLowerCase()}-${SUFIXO}@example.invalid`, resend_api_key: null,
      ferias_preco_dia: precoDia, ferias_preco_semana: precoSemana, valor_dia_fora_horario: valorFora ?? 0,
    })
    .select('id').single();
  if (error) throw new Error(`centro: ${error.message}`);
  limpeza.push(() => supabaseAdmin.from('config_centro').delete().eq('id', data.id));
  return data.id as string;
}

async function criarAuth(email: string, password: string, meta: Record<string, unknown>) {
  const { data, error } = await supabaseAdmin.auth.admin.createUser({ email, password, email_confirm: true });
  if (error) throw new Error(`utilizador: ${error.message}`);
  await supabaseAdmin.auth.admin.updateUserById(data.user.id, { app_metadata: meta });
  limpeza.push(() => supabaseAdmin.auth.admin.deleteUser(data.user.id));
  return data.user.id;
}

async function criarStaff(papel: string, centro: string, tag: string): Promise<Conta> {
  const email = `${papel}-ferias-${tag}-${SUFIXO}@zzteste.invalid`;
  const password = pw();
  const id = await criarAuth(email, password, { role: papel, centro_id: centro });
  const { error } = await supabaseAdmin.from('staff').insert({ id, email, name: `${papel} Ferias ${tag} ${SUFIXO}`, role: papel, centro_id: centro });
  if (error) throw new Error(`staff: ${error.message}`);
  limpeza.push(() => supabaseAdmin.from('staff').delete().eq('id', id));
  return { email, password, id };
}

async function criarAluno(centro = centroA, horarioDias?: number | number[]): Promise<Aluno> {
  n += 1;
  const email = `aluno-ferias-${n}-${SUFIXO}@zzteste.invalid`;
  const password = pw();
  const id = await criarAuth(email, password, { centro_id: centro });
  const nome = `Aluno Ferias ${n} ${SUFIXO}`;
  const { error } = await supabaseAdmin.from('alunos').insert({
    id, nome, email, email_encarregado: `enc-${n}@zzteste.invalid`, telefone_encarregado: '912000000',
    ano_escolar: 6, centro_id: centro, ativo: true, sala_estudo: true, faz_explicacoes: false,
  });
  if (error) throw new Error(`aluno: ${error.message}`);
  limpeza.push(() => supabaseAdmin.from('alunos').delete().eq('id', id));
  if (horarioDias !== undefined) {
    const dias = Array.isArray(horarioDias) ? horarioDias : [horarioDias];
    const { error: eh } = await supabaseAdmin.from('aluno_horarios').insert(dias.map((d) => ({ aluno_id: id, dia_semana: d, centro_id: centro })));
    if (eh) throw new Error(`horário: ${eh.message}`);
  }
  return { id, email, password, nome };
}

async function presenca(alunoId: string, centro: string, d: string, ini = '09:00', fim = '10:00') {
  const { error } = await supabaseAdmin.from('diario_bordo').insert({
    aluno_id: alunoId, centro_id: centro, entrada: `${d}T${ini}:00`, saida: `${d}T${fim}:00`, status: 'validado',
  });
  if (error) throw new Error(`presença ${d}: ${error.message}`);
}

async function periodo(centro: string, nome: string, inicio: string, fim: string) {
  const { data, error } = await supabaseAdmin.from('periodos_ferias').insert({ centro_id: centro, nome, inicio, fim }).select('id').single();
  if (error) throw new Error(`período ${nome}: ${error.message}`);
  return data.id as string;
}

async function sessaoComo(c: Conta) {
  const cliente = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { auth: { autoRefreshToken: false, persistSession: false } });
  const { error } = await cliente.auth.signInWithPassword({ email: c.email, password: c.password });
  if (error) throw new Error(`login: ${error.message}`);
  return cliente;
}

async function feriasRpc(c: Conta, ano: number, mes: number) {
  const cli = await sessaoComo(c);
  const { data, error } = await cli.rpc('ferias_mes_centro', { p_ano: ano, p_mes: mes });
  return { data: (data || []) as Array<{ aluno_id: string; dias: number; valor: number }>, error };
}

async function loginUI(p: Page, c: { email: string; password: string }) {
  await ir(p, `${BASE_URL}/login`, { waitUntil: 'networkidle' });
  await p.fill('input[name="identificador"]', c.email);
  await p.fill('input[type="password"]', c.password);
  await p.click('button[type="submit"]');
  await p.waitForFunction(() => !location.pathname.startsWith('/login'), { timeout: 20_000 }).catch(() => {});
}

async function comSessao(browser: Browser, c: { email: string; password: string }, acao: (p: Page) => Promise<void>) {
  const ctx = await browser.newContext();
  const p = await ctx.newPage();
  try { await loginUI(p, c); await p.waitForLoadState('networkidle').catch(() => {}); await acao(p); } finally { await ctx.close(); }
}

async function ir(p: Page, url: string, opts?: { waitUntil?: 'networkidle' }) {
  try {
    await p.goto(url, opts);
  } catch (e) {
    if (!/ERR_ABORTED/.test((e as Error).message)) throw e;
    await p.waitForLoadState('networkidle').catch(() => {});
    await p.goto(url, opts);
  }
}

async function pagamentoFerias(alunoId: string, ano: number, mes: number) {
  const { data } = await supabaseAdmin.from('pagamentos_ferias').select('pago, valor_pago, data_pagamento').eq('aluno_id', alunoId).eq('ano', ano).eq('mes', mes).maybeSingle();
  return data;
}

test.describe.configure({ mode: 'serial' });

test.describe('Férias — centros descartáveis ZZTESTE', () => {
  test.beforeAll(async () => {
    centroA = await criarCentro('FeriasA', 20, 70, 5);
    centroB = await criarCentro('FeriasB', null, null, null);
    adminA = await criarStaff('admin', centroA, 'A');
    secretariaA = await criarStaff('secretaria', centroA, 'A');
    professorA = await criarStaff('professor', centroA, 'A');
    adminB = await criarStaff('admin', centroB, 'B');
  });

  test.afterAll(async () => {
    test.setTimeout(120_000);
    const centros = [centroA, centroB].filter(Boolean);
    const { data: alunos } = await supabaseAdmin.from('alunos').select('id').in('centro_id', centros);
    for (const a of alunos || []) {
      for (const t of ['pagamentos_ferias', 'diario_bordo', 'aluno_horarios', 'dias_fora_horario', 'encarregado_codigos']) {
        await supabaseAdmin.from(t).delete().eq('aluno_id', a.id);
      }
      await supabaseAdmin.auth.admin.deleteUser(a.id).catch(() => {});
    }
    await supabaseAdmin.from('periodos_ferias').delete().in('centro_id', centros);
    await supabaseAdmin.from('alunos').delete().in('centro_id', centros);
    for (const passo of [...limpeza].reverse()) {
      try {
        const r = (await Promise.resolve(passo())) as { error?: { message: string } } | undefined;
        if (r?.error) console.warn('limpeza: passo com erro (não fatal):', r.error.message);
      } catch (err) {
        console.warn('limpeza: passo lançou (não fatal):', (err as Error)?.message);
      }
    }
  });

  test('cálculo: 3 dias = 3 × preço; 5 dias = máximo semanal; fora do período não conta; dois registos no mesmo dia contam um', async () => {
    // Dezembro 2025: segunda 1 … domingo 7; segunda 8 … sexta 12.
    await periodo(centroA, `Natal ${SUFIXO}`, '2025-12-01', '2025-12-14');
    const a = await criarAluno();
    for (const d of ['2025-12-01', '2025-12-02', '2025-12-03']) await presenca(a.id, centroA, d);
    await presenca(a.id, centroA, '2025-12-02', '15:00', '16:00'); // 2.º registo no mesmo dia
    await presenca(a.id, centroA, '2025-11-28'); // fora do período
    const b = await criarAluno();
    for (const d of ['2025-12-08', '2025-12-09', '2025-12-10', '2025-12-11', '2025-12-12']) await presenca(b.id, centroA, d);

    const dez = (await feriasRpc(adminA, 2025, 12)).data;
    const ra = dez.find((r) => r.aluno_id === a.id);
    const rb = dez.find((r) => r.aluno_id === b.id);
    expect(Number(ra?.dias)).toBe(3);
    expect(Number(ra?.valor)).toBe(60);
    expect(Number(rb?.dias)).toBe(5);
    expect(Number(rb?.valor)).toBe(70);
    // Novembro: a presença de 28/11 está fora de qualquer período.
    const nov = (await feriasRpc(adminA, 2025, 11)).data;
    expect(nov.find((r) => r.aluno_id === a.id && Number(r.dias) > 0)).toBeUndefined();
  });

  test('regra dos dias extra: só contam os dias fora do horário do aluno (sem horário conta todos), até ao máximo por semana', async () => {
    // Segunda 15/12/2025 … sexta 19/12/2025 (período próprio, sem tocar no Natal).
    await periodo(centroA, `Extra ${SUFIXO}`, '2025-12-15', '2025-12-21');
    const semana = ['2025-12-15', '2025-12-16', '2025-12-17', '2025-12-18', '2025-12-19'];
    // Horário segunda a quarta (1,2,3), vem segunda a sexta: 2 dias extra (quinta e sexta).
    const h = await criarAluno(centroA, [1, 2, 3]);
    for (const d of semana) await presenca(h.id, centroA, d);
    // Sem horário (só explicações), vem 5 dias: máximo por semana.
    const s = await criarAluno();
    for (const d of semana) await presenca(s.id, centroA, d);
    // Só vem nos dias do horário: nada a pagar.
    const k = await criarAluno(centroA, [1, 2, 3]);
    for (const d of semana.slice(0, 3)) await presenca(k.id, centroA, d);

    const dez = (await feriasRpc(adminA, 2025, 12)).data;
    const rh = dez.find((r) => r.aluno_id === h.id);
    expect(Number(rh?.dias)).toBe(2);
    expect(Number(rh?.valor)).toBe(40);
    const rs = dez.find((r) => r.aluno_id === s.id);
    expect(Number(rs?.dias)).toBe(5);
    expect(Number(rs?.valor)).toBe(70);
    expect(dez.find((r) => r.aluno_id === k.id && (Number(r.dias) > 0 || Number(r.valor) > 0))).toBeUndefined();
  });

  test('uma semana que passa de um mês para o outro conta no mês do primeiro dia de férias em que o aluno veio', async () => {
    // Segunda 29/09/2025 … domingo 05/10/2025.
    await periodo(centroA, `Transição ${SUFIXO}`, '2025-09-29', '2025-10-05');
    const c = await criarAluno();
    await presenca(c.id, centroA, '2025-09-30');
    await presenca(c.id, centroA, '2025-10-02');
    const set = (await feriasRpc(adminA, 2025, 9)).data.find((r) => r.aluno_id === c.id);
    expect(Number(set?.dias)).toBe(2);
    expect(Number(set?.valor)).toBe(40);
    const out = (await feriasRpc(adminA, 2025, 10)).data.find((r) => r.aluno_id === c.id);
    expect(Number(out?.dias ?? 0)).toBe(0);
    expect(Number(out?.valor ?? 0)).toBe(0);
  });

  test('centro sem preço por dia: não cobra férias (RPC vazia, nada nos ecrãs)', async ({ browser }) => {
    await periodo(centroB, `Natal B ${SUFIXO}`, '2025-12-01', '2025-12-14');
    const x = await criarAluno(centroB);
    for (const d of ['2025-12-01', '2025-12-02', '2025-12-03']) await presenca(x.id, centroB, d);
    const r = (await feriasRpc(adminB, 2025, 12)).data.filter((l) => Number(l.dias) > 0 || Number(l.valor) > 0);
    expect(r).toHaveLength(0);
    // Ecrã: Pagamentos (mês corrente, nunca mostra a secção) e Gestão com os campos vazios.
    await comSessao(browser, adminB, async (p) => {
      await ir(p, `${BASE_URL}/admin/pagamentos`, { waitUntil: 'networkidle' });
      await expect(p.getByTestId('ferias-secao')).toHaveCount(0);
      await ir(p, `${BASE_URL}/admin/gestao?aba=regras`, { waitUntil: 'networkidle' });
      await expect(p.locator('#ferias-preco-dia')).toHaveValue('', { timeout: 15_000 });
    });
  });

  test('uma presença dentro das férias não gera dia fora do horário (e fora das férias gera) — PRECISA do SQL das férias', async () => {
    // Aluno só com horário à terça (2); 01/12/2025 é segunda, dentro do período Natal.
    const f = await criarAluno(centroA, 2);
    await presenca(f.id, centroA, '2025-12-01'); // segunda, em férias
    await presenca(f.id, centroA, '2025-11-24'); // segunda, fora de férias (controlo)
    const adm = await sessaoComo(adminA);
    const { data: dez, error: e1 } = await adm.rpc('dias_fora_horario_mes', { p_ano: 2025, p_mes: 12 });
    expect(e1).toBeNull();
    expect((dez || []).filter((d: { aluno_id: string }) => d.aluno_id === f.id)).toHaveLength(0);
    const { data: nov } = await adm.rpc('dias_fora_horario_mes', { p_ano: 2025, p_mes: 11 });
    expect((nov || []).filter((d: { aluno_id: string }) => d.aluno_id === f.id)).toHaveLength(1);
  });

  test('um dia fora do horário já aceite dentro das férias não é somado nos extras (extras_do_mes e extras_mes_encarregado) — PRECISA do SQL das férias', async () => {
    const g = await criarAluno(centroA, 2);
    await presenca(g.id, centroA, '2025-12-01');
    const { error } = await supabaseAdmin.from('dias_fora_horario').insert({ centro_id: centroA, aluno_id: g.id, data: '2025-12-01', estado: 'aceite', valor: 5 });
    expect(error).toBeNull();
    const adm = await sessaoComo(adminA);
    const { data } = await adm.rpc('extras_do_mes', { p_ano: 2025, p_mes: 12 });
    const linha = (data || []).find((r: { aluno_id: string }) => r.aluno_id === g.id);
    expect(Number(linha?.total ?? 0)).toBe(0);
    const fam = await sessaoComo(g);
    const { data: ext } = await fam.rpc('extras_mes_encarregado', { p_ano: 2025, p_mes: 12 });
    const e = Array.isArray(ext) ? ext[0] : ext;
    expect(Number(e?.dias_fora_total ?? 0)).toBe(0);
    expect(Number(e?.total ?? 0)).toBe(0);
  });

  test('permissões: direção escreve; secretaria vê as férias mas não escreve; professor não vê', async () => {
    const sec = await sessaoComo(secretariaA);
    const prof = await sessaoComo(professorA);
    const adm = await sessaoComo(adminA);

    // Secretaria lê o cálculo; o professor não.
    const rSec = await feriasRpc(secretariaA, 2025, 12);
    expect(rSec.error).toBeNull();
    expect(rSec.data.some((l) => Number(l.dias) > 0)).toBe(true);
    const rProf = await feriasRpc(professorA, 2025, 12);
    expect(rProf.error !== null || rProf.data.length === 0).toBe(true);

    // Secretaria não cria períodos nem pagamentos.
    const tentativa = await sec.from('periodos_ferias').insert({ centro_id: centroA, nome: `Secretaria ${SUFIXO}`, inicio: '2031-01-01', fim: '2031-01-05' });
    const { data: criado } = await supabaseAdmin.from('periodos_ferias').select('id').eq('nome', `Secretaria ${SUFIXO}`);
    expect(tentativa.error !== null || (criado || []).length === 0).toBe(true);
    expect(criado || []).toHaveLength(0);
    const alvo = (await supabaseAdmin.from('alunos').select('id').eq('centro_id', centroA).limit(1).single()).data!.id as string;
    const pagSec = await sec.from('pagamentos_ferias').upsert({ centro_id: centroA, aluno_id: alvo, ano: 2025, mes: 12, pago: true, valor_pago: 1 }, { onConflict: 'aluno_id,ano,mes' });
    expect(pagSec.error !== null || (await pagamentoFerias(alvo, 2025, 12)) === null).toBe(true);
    expect(await pagamentoFerias(alvo, 2025, 12)).toBeNull();

    // Secretaria não edita nem apaga períodos existentes.
    const { data: existente } = await supabaseAdmin.from('periodos_ferias').select('id, nome').eq('centro_id', centroA).limit(1).single();
    await sec.from('periodos_ferias').update({ nome: 'Hackeado' }).eq('id', existente!.id);
    await sec.from('periodos_ferias').delete().eq('id', existente!.id);
    const { data: depois } = await supabaseAdmin.from('periodos_ferias').select('nome').eq('id', existente!.id);
    expect(depois).toHaveLength(1);
    expect(depois![0].nome).toBe(existente!.nome);

    // Professor não escreve nem lê pagamentos de férias.
    const pagProf = await prof.from('pagamentos_ferias').upsert({ centro_id: centroA, aluno_id: alvo, ano: 2025, mes: 12, pago: true, valor_pago: 1 }, { onConflict: 'aluno_id,ano,mes' });
    expect(pagProf.error !== null || (await pagamentoFerias(alvo, 2025, 12)) === null).toBe(true);
    const leitProf = await prof.from('pagamentos_ferias').select('id');
    expect(leitProf.data || []).toHaveLength(0);

    // Direção escreve (e depois limpa).
    const pagAdm = await adm.from('pagamentos_ferias').upsert({ centro_id: centroA, aluno_id: alvo, ano: 2025, mes: 12, pago: true, valor_pago: 1, data_pagamento: HOJE }, { onConflict: 'aluno_id,ano,mes' });
    expect(pagAdm.error).toBeNull();
    expect((await pagamentoFerias(alvo, 2025, 12))?.pago).toBe(true);
    await supabaseAdmin.from('pagamentos_ferias').delete().eq('aluno_id', alvo);

    // Secretaria não vê o menu Pagamentos nem a Gestão (rotas só da direção).
  });

  test('Gestão: validação no servidor dos preços e períodos (criar, editar, apagar, aviso de sobreposição)', async ({ browser }) => {
    await comSessao(browser, adminA, async (p) => {
      const patch = (data: Record<string, unknown>) => p.request.patch(`${BASE_URL}/api/config-centro`, { data });
      for (const mau of [-1, 10001, 1.234, 'abc']) {
        const r = await patch({ ferias_preco_dia: mau });
        expect(r.status(), String(mau)).toBe(400);
        expect(((await r.json()) as { fieldErrors: Record<string, string> }).fieldErrors.ferias_preco_dia).toBeTruthy();
      }
      expect((await patch({ ferias_preco_semana: 10001 })).status()).toBe(400);

      await ir(p, `${BASE_URL}/admin/gestao?aba=regras`, { waitUntil: 'networkidle' });
      await expect(p.locator('#ferias-preco-dia')).toHaveValue('20', { timeout: 15_000 });
      await expect(p.locator('#ferias-preco-semana')).toHaveValue('70');
      await expect(p.getByText('Nas férias, a mensalidade mantém-se e os dias do horário do aluno não custam mais. Cada dia extra, fora do horário, conta o preço por dia, até ao máximo por semana.')).toBeVisible();
      await p.locator('#ferias-preco-dia').fill('25');
      await p.getByTestId('ferias-guardar-precos').click();
      await expect.poll(async () => Number((await supabaseAdmin.from('config_centro').select('ferias_preco_dia').eq('id', centroA).single()).data?.ferias_preco_dia)).toBe(25);
      await p.locator('#ferias-preco-dia').fill('20');
      await p.getByTestId('ferias-guardar-precos').click();
      await expect.poll(async () => Number((await supabaseAdmin.from('config_centro').select('ferias_preco_dia').eq('id', centroA).single()).data?.ferias_preco_dia)).toBe(20);

      // Criar.
      const nome = `Páscoa UI ${SUFIXO}`;
      await p.getByTestId('ferias-periodo-novo').click();
      await p.locator('#ferias-nome').fill(nome);
      await p.locator('#ferias-inicio').fill('2030-04-01');
      await p.locator('#ferias-fim').fill('2030-04-10');
      await p.getByTestId('ferias-periodo-guardar').click();
      const item = p.getByTestId('ferias-periodo').filter({ hasText: nome });
      await expect(item).toBeVisible({ timeout: 15_000 });
      await expect(p.getByTestId('ferias-sobreposicao')).toHaveCount(0);

      // Período inválido: fim antes do início.
      await p.getByTestId('ferias-periodo-novo').click();
      await p.locator('#ferias-nome').fill('Inválido');
      await p.locator('#ferias-inicio').fill('2030-05-10');
      await p.locator('#ferias-fim').fill('2030-05-01');
      await p.getByTestId('ferias-periodo-guardar').click();
      await expect(p.getByTestId('ferias-erro-periodo')).toContainText(/antes do início/i);

      // Sobreposição: avisa, mas deixa guardar.
      const nome2 = `Sobrepõe UI ${SUFIXO}`;
      await p.locator('#ferias-nome').fill(nome2);
      await p.locator('#ferias-inicio').fill('2030-04-05');
      await p.locator('#ferias-fim').fill('2030-04-20');
      await expect(p.getByTestId('ferias-sobreposicao')).toBeVisible();
      await p.getByTestId('ferias-periodo-guardar').click();
      const item2 = p.getByTestId('ferias-periodo').filter({ hasText: nome2 });
      await expect(item2).toBeVisible({ timeout: 15_000 });
      await expect(p.getByTestId('ferias-sobreposicao')).toBeVisible();

      // Editar o primeiro (remove a sobreposição).
      await item.getByTestId('ferias-periodo-editar').click();
      await p.locator('#ferias-nome').fill(`${nome} editado`);
      await p.locator('#ferias-fim').fill('2030-04-03');
      await p.getByTestId('ferias-periodo-guardar').click();
      await expect(p.getByTestId('ferias-periodo').filter({ hasText: `${nome} editado` })).toBeVisible({ timeout: 15_000 });
      await expect(p.getByTestId('ferias-sobreposicao')).toHaveCount(0);
      const { data: ed } = await supabaseAdmin.from('periodos_ferias').select('fim').eq('centro_id', centroA).eq('nome', `${nome} editado`).single();
      expect(ed?.fim).toBe('2030-04-03');

      // Apagar, com confirmação dentro da app.
      for (const alvo of [`${nome} editado`, nome2]) {
        const li = p.getByTestId('ferias-periodo').filter({ hasText: alvo });
        await li.getByTestId('ferias-periodo-apagar').click();
        await li.getByTestId('ferias-periodo-apagar-confirmar').click();
        await expect(p.getByTestId('ferias-periodo').filter({ hasText: alvo })).toHaveCount(0, { timeout: 15_000 });
      }
      const { data: restos } = await supabaseAdmin.from('periodos_ferias').select('id').eq('centro_id', centroA).gte('inicio', '2030-01-01');
      expect(restos || []).toHaveLength(0);
    });
  });

  test('ecrãs: Pagamentos (marcar/desmarcar, aviso de valor mudado), extrato, Excel, Performance e Encarregados mostram o mesmo valor', async ({ browser }) => {
    // Percurso longo (3 sessões, Excel, Performance, ~50 s sozinho): com 2 workers o servidor de
    // desenvolvimento compila páginas à vez e passava os 90 s. Dados e centros já são próprios.
    test.setTimeout(180_000);
    test.skip(MES_HOJE === 1, 'Em janeiro o mês anterior é do ano passado e o extrato não tem seletor de ano.');
    test.skip(primeiraSegunda + 6 > ultimoDia, 'Mês anterior demasiado curto para a semana de teste.');

    await periodo(centroA, `Mês anterior ${SUFIXO}`, dia(1), dia(ultimoDia));
    // Aluno que só vem nos dias do horário (seg–qua): nunca aparece linha de férias.
    const w = await criarAluno(centroA, [1, 2, 3]);
    for (const d of [0, 1, 2]) await presenca(w.id, centroA, dia(primeiraSegunda + d));
    const u = await criarAluno();
    for (const d of [0, 1, 2]) await presenca(u.id, centroA, dia(primeiraSegunda + d));
    await supabaseAdmin.rpc('definir_codigo_encarregado', { p_aluno_id: u.id, p_codigo: CODIGO });
    // Uma jóia de 30 € no mesmo mês, por pagar: também entra nas caixas gerais.
    const { error: eJoia } = await supabaseAdmin.from('joias').insert({ centro_id: centroA, aluno_id: u.id, ano: ANO_ANT, mes: MES_ANT, valor: 30, origem: 'manual', criado_por: adminA.id });
    if (eJoia) throw new Error(`joia: ${eJoia.message}`);
    limpeza.push(() => supabaseAdmin.from('joias').delete().eq('aluno_id', u.id));

    await comSessao(browser, adminA, async (p) => {
      // Pagamentos do mês anterior.
      await ir(p, `${BASE_URL}/admin/pagamentos`, { waitUntil: 'networkidle' });
      await p.locator('main').last().getByRole('button').filter({ has: p.locator('svg') }).nth(0).click();
      await p.waitForLoadState('networkidle');
      const linha = p.getByTestId('ferias-linha').filter({ hasText: u.nome });
      await expect(linha.getByTestId('ferias-dias')).toHaveText('3 dias extra', { timeout: 20_000 });
      await expect(linha.getByTestId('ferias-valor')).toHaveText('60,00 €');
      await expect(p.getByTestId('ferias-linha').filter({ hasText: w.nome })).toHaveCount(0);

      // Marcar pago: valor calculado e data de hoje (Lisboa).
      await linha.getByTestId('ferias-estado').click();
      await expect(linha.getByTestId('ferias-estado')).toHaveText('Pago', { timeout: 15_000 });
      await expect(linha.getByTestId('ferias-valor-pago')).toHaveText('60,00 €');
      await expect(linha.getByTestId('ferias-data')).toHaveText(HOJE);
      expect(await pagamentoFerias(u.id, ANO_ANT, MES_ANT)).toMatchObject({ pago: true, data_pagamento: HOJE });
      expect(Number((await pagamentoFerias(u.id, ANO_ANT, MES_ANT))?.valor_pago)).toBe(60);

      // Uma presença registada mais tarde muda o valor: aviso na linha.
      await presenca(u.id, centroA, dia(primeiraSegunda + 3));
      await p.reload({ waitUntil: 'networkidle' });
      await p.locator('main').last().getByRole('button').filter({ has: p.locator('svg') }).nth(0).click();
      await p.waitForLoadState('networkidle');
      await expect(linha.getByTestId('ferias-valor')).toContainText('70,00 €', { timeout: 20_000 });
      await expect(linha.getByTestId('ferias-valor-mudou')).toHaveText('Pago 60,00 €, valor atual 70,00 €');

      // Desmarcar limpa valor e data; marcar de novo grava 70 (máximo semanal).
      await linha.getByTestId('ferias-estado').click();
      await expect(linha.getByTestId('ferias-estado')).toHaveText('Não pago', { timeout: 15_000 });
      expect(await pagamentoFerias(u.id, ANO_ANT, MES_ANT)).toMatchObject({ pago: false, valor_pago: null, data_pagamento: null });
      await expect(linha.getByTestId('ferias-valor-mudou')).toHaveCount(0);
      await linha.getByTestId('ferias-estado').click();
      await expect(linha.getByTestId('ferias-estado')).toHaveText('Pago', { timeout: 15_000 });
      expect(Number((await pagamentoFerias(u.id, ANO_ANT, MES_ANT))?.valor_pago)).toBe(70);

      // Caixas gerais: esperado = férias 70 + jóia 30; pago = férias 70.
      const geral = p.getByTestId('resumo-total');
      await expect(geral.getByTestId('resumo-total-esperado')).toHaveText('100,00 €', { timeout: 15_000 });
      await expect(geral.getByTestId('resumo-total-pago')).toHaveText('70,00 €');
      await expect(geral.getByTestId('resumo-total-em-falta')).toHaveText('30,00 €');

      // Extrato: 70 de férias (4 dias × 20 = 80, limitado ao máximo semanal 70).
      await ir(p, `${BASE_URL}/admin/alunos/extrato?id=${u.id}`, { waitUntil: 'networkidle' });
      await p.locator('select').first().selectOption(String(MES_ANT));
      await expect(p.getByTestId('extrato-ferias')).toHaveText('+70,00 €', { timeout: 15_000 });
      await expect(p.getByText('100,00 €').first()).toBeVisible(); // total: férias 70 + jóia 30

      // Excel: coluna Férias antes do Total.
      await ir(p, `${BASE_URL}/admin/alunos`, { waitUntil: 'networkidle' });
      await p.getByRole('button', { name: /importar e exportar/i }).click();
      await p.getByRole('menuitem', { name: /exportar faturação/i }).click();
      await p.locator('select').filter({ hasText: /janeiro/i }).first().selectOption(String(MES_ANT));
      await p.locator('input[type="number"]').last().fill(String(ANO_ANT));
      await p.getByRole('button', { name: /selecionar alunos/i }).click();
      await p.locator('label', { hasText: u.nome }).locator('input[type="checkbox"]').check();
      const [download] = await Promise.all([p.waitForEvent('download'), p.getByRole('button', { name: /gerar excel/i }).click()]);
      const ficheiro = path.join(os.tmpdir(), `zzteste-ferias-${SUFIXO}.xlsx`);
      await download.saveAs(ficheiro);
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.readFile(ficheiro);
      const folha = wb.getWorksheet('Faturação')!;
      const cabecalhos = (folha.getRow(1).values as unknown[]).slice(1);
      const colFerias = cabecalhos.indexOf('Férias') + 1;
      const colTotal = cabecalhos.indexOf('Total') + 1;
      expect(colFerias).toBeGreaterThan(0);
      expect(colFerias).toBeLessThan(colTotal);
      expect(Number(folha.getRow(2).getCell(colFerias).value)).toBe(70);
      expect(Number(folha.getRow(2).getCell(colTotal).value)).toBe(100); // férias 70 + jóia 30

      // Performance: as férias pagas entram na receita real.
      await ir(p, `${BASE_URL}/admin/performance`, { waitUntil: 'networkidle' });
      await p.getByRole('button', { name: 'Mês anterior' }).click();
      await expect(p.getByTestId('perf-ferias')).toContainText('70,00', { timeout: 20_000 });
    });

    // Secretaria vê as férias no extrato.
    await comSessao(browser, secretariaA, async (p) => {
      await ir(p, `${BASE_URL}/admin/alunos/extrato?id=${u.id}`, { waitUntil: 'networkidle' });
      await p.locator('select').first().selectOption(String(MES_ANT));
      await expect(p.getByTestId('extrato-ferias')).toHaveText('+70,00 €', { timeout: 15_000 });
    });

    // Professor não chega às páginas de pagamentos.
    await comSessao(browser, professorA, async (p) => {
      await ir(p, `${BASE_URL}/admin/pagamentos`);
      await p.waitForLoadState('networkidle').catch(() => {});
      await expect(p.getByTestId('ferias-secao')).toHaveCount(0);
      expect(p.url()).not.toContain('/admin/pagamentos');
    });

    // Área dos Encarregados: bloco Férias e total certo.
    await comSessao(browser, u, async (p) => {
      await ir(p, `${BASE_URL}/encarregados`, { waitUntil: 'networkidle' });
      await p.fill('input[inputMode="numeric"]', CODIGO);
      await p.getByRole('button', { name: /^entrar$/i }).click();
      await expect(p.getByTestId('resumo-mes')).toBeVisible({ timeout: 15_000 });
      const esperado = mesDeAno(ANO_ANT, MES_ANT);
      for (let i = 0; i < 4; i++) {
        if ((await p.getByTestId('resumo-mes-titulo').textContent()) === esperado) break;
        await p.getByTestId('resumo-mes-anterior').click();
        await p.waitForTimeout(400);
      }
      await expect(p.getByTestId('resumo-mes-titulo')).toHaveText(esperado, { timeout: 10_000 });
      await expect(p.getByTestId('ferias-dias')).toHaveText('4 dias extra', { timeout: 15_000 });
      await expect(p.getByTestId('ferias-valor')).toHaveText('70,00 €');
      await expect(p.getByTestId('ferias-selo')).toContainText('Pago');
      await expect(p.getByTestId('total-mes')).toHaveText('100,00 €'); // férias 70 + jóia 30
      await expect(p.getByText('Sem movimentos neste mês.')).toHaveCount(0);
    });
  });
});
