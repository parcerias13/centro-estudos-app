import { test, expect, type Page, type Browser } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import { randomInt } from 'node:crypto';
import dotenv from 'dotenv';
import ExcelJS from 'exceljs';
import path from 'node:path';
import os from 'node:os';
import { getHojeLisboa } from '../lib/dataLisboa';
import { mensalidadeEmAtraso } from '../lib/mensalidadeEmAtraso';
import { validarValorJoia, textoValorJoia } from '../lib/joias';
import { calcularResumoExtrato } from '../lib/extrato';
import { formatarMoeda } from '../lib/moeda';

dotenv.config({ path: '.env.local' });

// Jóia de inscrição por centro. Só centros ZZTESTE descartáveis (A com jóia,
// B sem jóia), apagados no fim.

const BASE_URL = process.env.BASE_URL || 'http://localhost:3000';
const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const SUPABASE_ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
const CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
const SUFIXO = String(Date.now());
const HOJE = getHojeLisboa();
const [ANO, MES] = HOJE.split('-').map(Number);
const CODIGO = '5931';
const MOTIVO = `Irmão inscrito ${SUFIXO}`;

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

async function criarCentro(nome: string, joia: number | null) {
  const { data, error } = await supabaseAdmin.from('config_centro')
    .insert({ nome_centro: `ZZTESTE ${nome} ${SUFIXO}`, email_remetente: `zzteste-${nome.toLowerCase()}-${SUFIXO}@example.invalid`, resend_api_key: null, valor_joia: joia })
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
  const email = `${papel}-joia-${tag}-${SUFIXO}@zzteste.invalid`;
  const password = pw();
  const id = await criarAuth(email, password, { role: papel, centro_id: centro });
  const { error } = await supabaseAdmin.from('staff').insert({ id, email, name: `${papel} Joia ${tag} ${SUFIXO}`, role: papel, centro_id: centro });
  if (error) throw new Error(`staff: ${error.message}`);
  limpeza.push(() => supabaseAdmin.from('staff').delete().eq('id', id));
  return { email, password, id };
}

// Aluno criado diretamente (sem jóia), com ficha 115 e mensalidade do mês.
async function criarAluno(opts: { joia?: number; origem?: 'matricula' | 'manual'; mensalidade?: boolean } = {}): Promise<Aluno> {
  n += 1;
  const email = `aluno-joia-${n}-${SUFIXO}@zzteste.invalid`;
  const password = pw();
  const id = await criarAuth(email, password, { centro_id: centroA });
  const nome = `Aluno Joia ${n} ${SUFIXO}`;
  const { error } = await supabaseAdmin.from('alunos').insert({
    id, nome, email, email_encarregado: `enc-${n}@zzteste.invalid`, telefone_encarregado: '912000000',
    ano_escolar: 6, centro_id: centroA, ativo: true, sala_estudo: true, faz_explicacoes: false,
  });
  if (error) throw new Error(`aluno: ${error.message}`);
  limpeza.push(() => supabaseAdmin.from('alunos').delete().eq('id', id));
  await supabaseAdmin.from('alunos_faturacao').upsert({ aluno_id: id, centro_id: centroA, mensalidade_base: 115, nif_encarregado: '123456789' }, { onConflict: 'aluno_id' });
  if (opts.mensalidade) {
    await supabaseAdmin.from('mensalidades').insert({ centro_id: centroA, aluno_id: id, ano: ANO, mes: MES, valor_esperado: 115, pago: false });
  }
  if (opts.joia !== undefined) {
    const { error: e2 } = await supabaseAdmin.from('joias').insert({ centro_id: centroA, aluno_id: id, ano: ANO, mes: MES, valor: opts.joia, origem: opts.origem ?? 'matricula', criado_por: adminA.id });
    if (e2) throw new Error(`joia: ${e2.message}`);
  }
  return { id, email, password, nome };
}

async function sessaoComo(c: Conta) {
  const cliente = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { auth: { autoRefreshToken: false, persistSession: false } });
  const { error } = await cliente.auth.signInWithPassword({ email: c.email, password: c.password });
  if (error) throw new Error(`login: ${error.message}`);
  return cliente;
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

async function joiasDe(alunoId: string) {
  const { data } = await supabaseAdmin.from('joias').select('id, valor, pago, valor_pago, data_pagamento, origem, ano, mes, criado_por, centro_id').eq('aluno_id', alunoId);
  return data || [];
}

async function matricular(p: Page, extra: Record<string, unknown> = {}) {
  n += 1;
  const res = await p.request.post(`${BASE_URL}/api/admin/criar-aluno`, {
    data: { nome: `Aluno Matricula Joia ${n} ${SUFIXO}`, ano_escolar: 6, telefone_encarregado: '912000111', email_encarregado: `m-${n}-${SUFIXO}@zzteste.invalid`, mensalidade_base: 50, ...extra },
  });
  const json = (await res.json().catch(() => ({}))) as { alunoId: string; joia: number | null; error?: string };
  expect(res.status(), JSON.stringify(json)).toBe(200);
  return json;
}

function linhaJoia(p: Page, nome: string) {
  return p.getByTestId('joia-linha').filter({ hasText: nome });
}

// goto que repete uma vez se a navegação for abortada por um redirecionamento
// ainda pendente do login (router.push + refresh).
async function ir(p: Page, url: string, opts?: { waitUntil?: 'networkidle' }) {
  try {
    await p.goto(url, opts);
  } catch (e) {
    if (!/ERR_ABORTED/.test((e as Error).message)) throw e;
    await p.waitForLoadState('networkidle').catch(() => {});
    await p.goto(url, opts);
  }
}

test.describe.configure({ mode: 'serial' });

test.describe('Jóia de inscrição — centros descartáveis ZZTESTE', () => {
  test.beforeAll(async () => {
    centroA = await criarCentro('JoiaA', 100);
    centroB = await criarCentro('JoiaB', null);
    adminA = await criarStaff('admin', centroA, 'A');
    secretariaA = await criarStaff('secretaria', centroA, 'A');
    professorA = await criarStaff('professor', centroA, 'A');
    adminB = await criarStaff('admin', centroB, 'B');
  });

  test.afterAll(async () => {
    const { data: alunos } = await supabaseAdmin.from('alunos').select('id').in('centro_id', [centroA, centroB]);
    const { data: joias } = await supabaseAdmin.from('joias').select('id').in('centro_id', [centroA, centroB]);
    for (const j of joias || []) await supabaseAdmin.from('joias_ajustes').delete().eq('joia_id', j.id);
    await supabaseAdmin.from('joias').delete().in('centro_id', [centroA, centroB]);
    for (const a of alunos || []) {
      for (const t of ['mensalidades', 'encarregado_codigos']) await supabaseAdmin.from(t).delete().eq('aluno_id', a.id);
      await supabaseAdmin.auth.admin.deleteUser(a.id).catch(() => {});
    }
    await supabaseAdmin.from('mensalidades').delete().in('centro_id', [centroA, centroB]);
    await supabaseAdmin.from('alunos').delete().in('centro_id', [centroA, centroB]);
    for (const passo of [...limpeza].reverse()) {
      try {
        const r = (await Promise.resolve(passo())) as { error?: { message: string } } | undefined;
        if (r?.error) console.warn('limpeza: passo com erro (não fatal):', r.error.message);
      } catch (err) {
        console.warn('limpeza: passo lançou (não fatal):', (err as Error)?.message);
      }
    }
  });

  test('funções puras: validação do valor, texto e 0 € nunca em atraso, total do extrato', () => {
    expect(validarValorJoia('')).toEqual({ ok: true, valor: null });
    expect(validarValorJoia(null)).toEqual({ ok: true, valor: null });
    expect(validarValorJoia(0)).toEqual({ ok: true, valor: 0 });
    expect(validarValorJoia(100)).toEqual({ ok: true, valor: 100 });
    expect(validarValorJoia(10000)).toEqual({ ok: true, valor: 10000 });
    for (const mau of [-1, 10000.01, 'abc', 1.234, true]) expect(validarValorJoia(mau).ok).toBe(false);
    expect(textoValorJoia(0)).toBe('Isenta');
    expect(textoValorJoia(100)).toBe(formatarMoeda(100));
    const base = { pago: false, ano: 2020, mes: 1, diaLimite: 8, hojeISO: '2026-12-03' };
    expect(mensalidadeEmAtraso({ ...base, valorEsperado: 0 })).toBe(false);
    expect(mensalidadeEmAtraso({ ...base, valorEsperado: 100 })).toBe(true);
    expect(calcularResumoExtrato(115, [], [], 100).totalGeral).toBe(215);
    expect(calcularResumoExtrato(115, [], []).totalGeral).toBe(115);
  });

  test('matrícula cria a jóia com o valor do centro para direção, secretaria e professor (e a UI mostra-a)', async ({ browser }) => {
    const criados: Array<[Conta, string]> = [];
    for (const conta of [adminA, secretariaA, professorA]) {
      await comSessao(browser, conta, async (p) => {
        const r = await matricular(p, conta === professorA ? { dias_selecionados: [1] } : {});
        expect(r.joia).toBe(100);
        criados.push([conta, r.alunoId]);
      });
    }
    for (const [conta, alunoId] of criados) {
      const j = await joiasDe(alunoId);
      expect(j).toHaveLength(1);
      expect(Number(j[0].valor)).toBe(100);
      expect(j[0].origem).toBe('matricula');
      expect(j[0].ano).toBe(ANO);
      expect(j[0].mes).toBe(MES);
      expect(j[0].criado_por).toBe(conta.id);
      expect(j[0].centro_id).toBe(centroA);
      expect(j[0].pago).toBe(false);
    }
    // O professor também vê o valor no ecrã final.
    await comSessao(browser, professorA, async (p) => {
      await ir(p, `${BASE_URL}/admin/alunos/novo`, { waitUntil: 'networkidle' });
      await p.locator('input[type="text"]').first().fill(`Aluno UI Joia ${SUFIXO}`);
      await p.locator('select').selectOption('6');
      await p.getByPlaceholder('Ex: 912345678').nth(1).fill('912345678');
      await p.locator('input[type="email"]').fill(`ui-joia-${SUFIXO}@zzteste.invalid`);
      await p.getByLabel('Só sai acompanhado').check(); // escolha obrigatória da saída
      await p.getByRole('button', { name: /finalizar matrícula/i }).click();
      await expect(p.getByText('Matrícula criada')).toBeVisible({ timeout: 20_000 });
      await expect(p.getByTestId('joia-criada')).toHaveText('Jóia de inscrição: 100,00 €');
    });
  });

  test('centro sem jóia: a matrícula não cria nada', async ({ browser }) => {
    await comSessao(browser, adminB, async (p) => {
      const r = await matricular(p);
      expect(r.joia).toBeNull();
      expect(await joiasDe(r.alunoId)).toHaveLength(0);
    });
  });

  test('Gestão: valor da jóia só pela direção, validado no servidor; mudar o valor não altera jóias já criadas', async ({ browser }) => {
    const existente = await criarAluno({ joia: 100 });
    await comSessao(browser, adminA, async (p) => {
      for (const mau of [-1, 20000, 'abc', 1.234]) {
        const r = await p.request.patch(`${BASE_URL}/api/config-centro`, { data: { valor_joia: mau } });
        expect(r.status(), String(mau)).toBe(400);
      }
      const ok = await p.request.patch(`${BASE_URL}/api/config-centro`, { data: { valor_joia: 80 } });
      expect(ok.status()).toBe(200);

      // Pela UI (Regras do centro).
      await ir(p, `${BASE_URL}/admin/gestao?aba=regras`, { waitUntil: 'networkidle' });
      await p.getByLabel('Jóia de inscrição (€)').fill('90');
      await p.getByLabel('Jóia de inscrição (€)').locator('xpath=ancestor::form').getByRole('button', { name: /guardar/i }).click();
      await expect(p.getByRole('button', { name: 'Guardado' }).first()).toBeVisible({ timeout: 15_000 });
    });
    const { data: cfg } = await supabaseAdmin.from('config_centro').select('valor_joia').eq('id', centroA).single();
    expect(Number(cfg!.valor_joia)).toBe(90);
    expect(Number((await joiasDe(existente.id))[0].valor)).toBe(100); // jóia já criada não muda

    await comSessao(browser, adminA, async (p) => {
      const r = await matricular(p);
      expect(r.joia).toBe(90);
    });
    // Vazio = sem jóia; a secretaria não pode mudar.
    const sec = await sessaoComo(secretariaA);
    void sec;
    await comSessao(browser, secretariaA, async (p) => {
      const r = await p.request.patch(`${BASE_URL}/api/config-centro`, { data: { valor_joia: 5 } });
      expect(r.status()).toBe(403);
    });
    await comSessao(browser, adminA, async (p) => {
      expect((await p.request.patch(`${BASE_URL}/api/config-centro`, { data: { valor_joia: '' } })).status()).toBe(200);
      const r = await matricular(p);
      expect(r.joia).toBeNull();
      expect((await p.request.patch(`${BASE_URL}/api/config-centro`, { data: { valor_joia: 100 } })).status()).toBe(200);
    });
  });

  test('direção marca, desmarca, ajusta e isenta; a secretaria não vê nem altera nada', async ({ browser }) => {
    const a = await criarAluno({ joia: 100 });
    await comSessao(browser, adminA, async (p) => {
      await ir(p, `${BASE_URL}/admin/pagamentos`, { waitUntil: 'networkidle' });
      let linha = linhaJoia(p, a.nome);
      await expect(linha).toBeVisible({ timeout: 20_000 });
      await expect(linha.getByTestId('joia-valor')).toHaveText('100,00 €');

      // Marcar / desmarcar.
      await linha.getByTestId('joia-estado').click();
      await expect(linha.getByTestId('joia-estado')).toHaveText('Pago', { timeout: 15_000 });
      let j = (await joiasDe(a.id))[0];
      expect(j.pago).toBe(true);
      expect(Number(j.valor_pago)).toBe(100);
      expect(j.data_pagamento).toBe(HOJE);
      await expect(linha.getByTestId('joia-ajustar')).toBeDisabled();
      await expect(linha.getByTestId('joia-ajustar-aviso')).toHaveText('Desmarca o pagamento para ajustar');
      await linha.getByTestId('joia-estado').click();
      await expect(linha.getByTestId('joia-estado')).toHaveText('Não pago', { timeout: 15_000 });
      j = (await joiasDe(a.id))[0];
      expect(j.pago).toBe(false);
      expect(j.valor_pago).toBeNull();
      expect(j.data_pagamento).toBeNull();

      // Ajustar 100 → 60 com motivo (e erro do servidor sem motivo).
      await linha.getByTestId('joia-ajustar').click();
      const dialogo = p.getByRole('dialog', { name: 'Ajustar jóia' });
      await dialogo.getByLabel('Novo valor (€)').fill('60');
      await dialogo.getByRole('button', { name: 'Guardar ajuste' }).click();
      await expect(dialogo.getByTestId('ajuste-erro')).toHaveText(/\S+/, { timeout: 15_000 });
      await dialogo.getByLabel('Motivo (obrigatório)').fill(MOTIVO);
      await dialogo.getByRole('button', { name: 'Guardar ajuste' }).click();
      linha = linhaJoia(p, a.nome);
      await expect(linha.getByTestId('joia-valor')).toHaveText('60,00 €', { timeout: 15_000 });
      await linha.getByTestId('joia-ajustada').click();
      await expect(linha.getByTestId('joia-ajuste-historico')).toContainText(MOTIVO);

      // Isentar (0 €): "Isenta", sem botão de pagamento, sem atraso.
      await linha.getByTestId('joia-ajustar').click();
      const d2 = p.getByRole('dialog', { name: 'Ajustar jóia' });
      await d2.getByLabel('Novo valor (€)').fill('0');
      await d2.getByLabel('Motivo (obrigatório)').fill('Isenção');
      await d2.getByRole('button', { name: 'Guardar ajuste' }).click();
      linha = linhaJoia(p, a.nome);
      await expect(linha.getByTestId('joia-valor')).toHaveText('Isenta', { timeout: 15_000 });
      await expect(linha.getByTestId('joia-isenta')).toBeVisible();
      await expect(linha.getByTestId('joia-atraso')).toHaveCount(0);
    });
    expect(Number((await joiasDe(a.id))[0].valor)).toBe(0);
    const { data: hist } = await supabaseAdmin.from('joias_ajustes').select('valor_antes, valor_depois, motivo, ajustado_por').eq('joia_id', (await joiasDe(a.id))[0].id).order('ajustado_em');
    expect(hist).toHaveLength(2);
    expect(hist![0].motivo).toBe(MOTIVO);
    expect(hist![0].ajustado_por).toBe(adminA.id);

    // Secretaria: sem secção, sem funções, sem alterar o pagamento nem ler o histórico.
    await comSessao(browser, secretariaA, async (p) => {
      // A secretaria nem entra em Pagamentos (o middleware redireciona-a).
      await ir(p, `${BASE_URL}/admin/pagamentos`, { waitUntil: 'networkidle' }).catch(() => {});
      await expect(p).not.toHaveURL(/\/admin\/pagamentos/, { timeout: 15_000 });
      await expect(p.getByTestId('joias-secao')).toHaveCount(0);
      expect(await p.content()).not.toContain(MOTIVO);
    });
    const sec = await sessaoComo(secretariaA);
    const jId = (await joiasDe(a.id))[0].id;
    expect((await sec.rpc('ajustar_joia', { p_joia: jId, p_valor: 10, p_motivo: 'não devia' })).error).not.toBeNull();
    expect((await sec.rpc('cobrar_joia', { p_aluno: a.id, p_valor: 10 })).error).not.toBeNull();
    await sec.from('joias').update({ pago: true, valor_pago: 0, data_pagamento: HOJE }).eq('id', jId);
    expect((await joiasDe(a.id))[0].pago).toBe(false);
    const { data: lido } = await sec.from('joias_ajustes').select('id');
    expect(lido ?? []).toEqual([]);
  });

  test('cobrar jóia à mão a um aluno reativado (valor do centro) e com valor próprio', async ({ browser }) => {
    const a = await criarAluno();
    await supabaseAdmin.from('alunos').update({ ativo: false, inativo_desde: HOJE }).eq('id', a.id);
    await comSessao(browser, adminA, async (p) => {
      await ir(p, `${BASE_URL}/admin/pagamentos`, { waitUntil: 'networkidle' });
      await p.getByTestId('joia-cobrar-abrir').click();
      const dialogo = p.getByRole('dialog', { name: 'Cobrar jóia' });
      await dialogo.getByLabel('Aluno').selectOption({ label: a.nome });
      await dialogo.getByTestId('joia-cobrar-confirmar').click();
      await expect(linhaJoia(p, a.nome).getByTestId('joia-valor')).toHaveText('100,00 €', { timeout: 15_000 });
      await expect(linhaJoia(p, a.nome)).toContainText('à mão');
    });
    const j = await joiasDe(a.id);
    expect(j).toHaveLength(1);
    expect(j[0].origem).toBe('manual');
    expect(Number(j[0].valor)).toBe(100);
    expect(j[0].criado_por).toBe(adminA.id);
    const dir = await sessaoComo(adminA);
    const { error } = await dir.rpc('cobrar_joia', { p_aluno: a.id, p_valor: 25 });
    expect(error).toBeNull();
    expect((await joiasDe(a.id)).map((x) => Number(x.valor)).sort((x, y) => x - y)).toEqual([25, 100]);
  });

  test('a jóia aparece em Pagamentos, extrato, Excel, Performance e Área dos Encarregados (total certo)', async ({ browser }) => {
    const a = await criarAluno({ joia: 100, mensalidade: true });
    await supabaseAdmin.rpc('definir_codigo_encarregado', { p_aluno_id: a.id, p_codigo: CODIGO });
    await comSessao(browser, adminA, async (p) => {
      // Pagamentos: marca a jóia como paga (para a Performance).
      await ir(p, `${BASE_URL}/admin/pagamentos`, { waitUntil: 'networkidle' });
      const linha = linhaJoia(p, a.nome);
      await expect(linha.getByTestId('joia-valor')).toHaveText('100,00 €', { timeout: 20_000 });
      await linha.getByTestId('joia-estado').click();
      await expect(linha.getByTestId('joia-estado')).toHaveText('Pago', { timeout: 15_000 });

      // Extrato: mensalidade 115 + jóia 100 = 215.
      await ir(p, `${BASE_URL}/admin/alunos/extrato?id=${a.id}`, { waitUntil: 'networkidle' });
      await expect(p.getByTestId('extrato-joia')).toHaveText('+100,00 €', { timeout: 15_000 });
      await expect(p.getByText('215,00 €').first()).toBeVisible();
      expect(await p.content()).not.toContain(MOTIVO);

      // Excel: coluna "Jóia de inscrição" e total.
      await ir(p, `${BASE_URL}/admin/alunos`, { waitUntil: 'networkidle' });
      await p.getByRole('button', { name: /importar e exportar/i }).click();
      await p.getByRole('menuitem', { name: /exportar faturação/i }).click();
      await p.getByRole('button', { name: /selecionar alunos/i }).click();
      await p.locator('label', { hasText: a.nome }).locator('input[type="checkbox"]').check();
      const [download] = await Promise.all([p.waitForEvent('download'), p.getByRole('button', { name: /gerar excel/i }).click()]);
      const ficheiro = path.join(os.tmpdir(), `zzteste-joia-${SUFIXO}.xlsx`);
      await download.saveAs(ficheiro);
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.readFile(ficheiro);
      const folha = wb.getWorksheet('Faturação')!;
      const cabecalhos = (folha.getRow(1).values as unknown[]).slice(1);
      const colJoia = cabecalhos.indexOf('Jóia de inscrição') + 1;
      const colTotal = cabecalhos.indexOf('Total') + 1;
      expect(colJoia).toBeGreaterThan(0);
      expect(Number(folha.getRow(2).getCell(colJoia).value)).toBe(100);
      expect(Number(folha.getRow(2).getCell(colTotal).value)).toBe(215);

      // Performance: a jóia paga entra na receita real.
      await ir(p, `${BASE_URL}/admin/performance`, { waitUntil: 'networkidle' });
      await expect(p.getByTestId('perf-joias')).toContainText('100,00', { timeout: 20_000 });
    });

    // Área dos Encarregados: jóia e total (115 + 100), nunca o motivo.
    await comSessao(browser, a, async (p) => {
      await ir(p, `${BASE_URL}/encarregados`, { waitUntil: 'networkidle' });
      await p.fill('input[inputMode="numeric"]', CODIGO);
      await p.getByRole('button', { name: /^entrar$/i }).click();
      await expect(p.getByTestId('resumo-mes')).toBeVisible({ timeout: 15_000 });
      await expect(p.getByTestId('joia-valor')).toHaveText('100,00 €');
      await expect(p.getByTestId('joia-selo')).toContainText('Pago');
      await expect(p.getByTestId('total-mes')).toHaveText('215,00 €');
      expect(await p.content()).not.toContain(MOTIVO);
    });
  });

  test('Área dos Encarregados: jóia isenta aparece como "Isenta", sem selo nem atraso, e o motivo nunca', async ({ browser }) => {
    const a = await criarAluno({ joia: 0 });
    await supabaseAdmin.rpc('definir_codigo_encarregado', { p_aluno_id: a.id, p_codigo: CODIGO });
    const jId = (await joiasDe(a.id))[0].id;
    await supabaseAdmin.from('joias_ajustes').insert({ centro_id: centroA, joia_id: jId, valor_antes: 100, valor_depois: 0, motivo: MOTIVO, ajustado_por: adminA.id });
    await comSessao(browser, a, async (p) => {
      await ir(p, `${BASE_URL}/encarregados`, { waitUntil: 'networkidle' });
      await p.fill('input[inputMode="numeric"]', CODIGO);
      await p.getByRole('button', { name: /^entrar$/i }).click();
      await expect(p.getByTestId('resumo-mes')).toBeVisible({ timeout: 15_000 });
      await expect(p.getByTestId('joia-valor')).toHaveText('Isenta');
      await expect(p.getByTestId('joia-selo')).toHaveCount(0);
      await expect(p.getByTestId('joia-atraso')).toHaveCount(0);
      expect(await p.content()).not.toContain(MOTIVO);
    });
  });
});
