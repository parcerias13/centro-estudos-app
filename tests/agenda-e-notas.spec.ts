import { test, expect, type Page } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import { randomInt } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import dotenv from 'dotenv';

import { GESTAO_DIR } from './helpers/gestaoDir';
import { getHojeLisboa } from '../lib/dataLisboa';
dotenv.config({ path: '.env.local' });

// Menu "Agenda e Notas": um só item do menu lateral com dois separadores
// (?separador=agenda|notas, por omissão Agenda). /admin/notas redireciona
// para o separador Notas. O contador de notas por confirmar aparece no item
// do menu e no separador Notas (só admin e professor, como sempre).
// Centro descartável ZZTESTE (novo-centro.mjs / apagar-centro.mjs), nunca o
// Trupe Lias nem o Demo. Com CAPTURAS_DIR definido, grava capturas de ecrã.

const BASE_URL = process.env.BASE_URL || 'http://localhost:3000';
const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const CHARS_PASSWORD = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
const CAPTURAS_DIR = process.env.CAPTURAS_DIR;

function gerarPasswordSegura(tamanho = 14) {
  return Array.from({ length: tamanho }, () => CHARS_PASSWORD[randomInt(0, CHARS_PASSWORD.length)]).join('');
}

const supabaseAdmin = createClient(SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { autoRefreshToken: false, persistSession: false },
});

const SUFIXO = String(Date.now());
const NOME_ZZTESTE = `ZZTESTE AgendaNotas ${SUFIXO}`;
const ADMIN_EMAIL = `admin-agendanotas-${SUFIXO}@zzteste.invalid`;

type Conta = { email: string; password: string; id: string };

let centroId: string;
let admin: Conta;
let professor: Conta;
let secretaria: Conta;
const limpeza: Array<() => unknown> = [];

async function criarStaff(papel: string, nome: string): Promise<Conta> {
  const email = `${nome.toLowerCase().replace(/\s+/g, '-')}-${SUFIXO}@zzteste.invalid`;
  const password = gerarPasswordSegura();
  const { data, error } = await supabaseAdmin.auth.admin.createUser({ email, password, email_confirm: true });
  if (error) throw new Error(`criar utilizador ${email}: ${error.message}`);
  const id = data.user.id;
  limpeza.push(() => supabaseAdmin.auth.admin.deleteUser(id));
  await supabaseAdmin.auth.admin.updateUserById(id, { app_metadata: { role: papel, centro_id: centroId } });
  const { error: e2 } = await supabaseAdmin.from('staff').insert({ id, email, name: nome, role: papel, centro_id: centroId });
  if (e2) throw new Error(`criar staff ${nome}: ${e2.message}`);
  limpeza.push(() => supabaseAdmin.from('staff').delete().eq('id', id));
  return { email, password, id };
}

async function loginUI(p: Page, email: string, password: string) {
  await p.goto(`${BASE_URL}/login`, { waitUntil: 'networkidle' });
  await p.fill('input[name="identificador"]', email);
  await p.fill('input[type="password"]', password);
  await p.click('button[type="submit"]');
  await p.waitForFunction(() => !location.pathname.startsWith('/login'), { timeout: 20_000 }).catch(() => {});
}

async function esperarCarregado(p: Page) {
  await p.waitForLoadState('networkidle');
  await p.waitForFunction(() => !document.querySelector('.animate-spin'), { timeout: 15_000 }).catch(() => {});
}

const separador = (p: Page, nome: string) => p.getByRole('tab', { name: nome });
const semScrollHorizontal = (p: Page) =>
  p.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1);

async function capturar(p: Page, nome: string) {
  if (CAPTURAS_DIR) await p.screenshot({ path: path.join(CAPTURAS_DIR, `${nome}.png`), fullPage: true });
}

test.describe.configure({ mode: 'serial' });

test.describe('Menu Agenda e Notas — centro descartável ZZTESTE', () => {
  test.beforeAll(async () => {
    const saida = execFileSync(
      'node',
      ['novo-centro.mjs', '--nome', NOME_ZZTESTE, '--admin-email', ADMIN_EMAIL, '--admin-nome', 'Admin ZZTESTE AgendaNotas'],
      { cwd: GESTAO_DIR, encoding: 'utf8' }
    );
    const m = saida.match(/centro_id = ([0-9a-f-]+)/);
    if (!m) throw new Error('novo-centro.mjs não devolveu centro_id: ' + saida);
    centroId = m[1];

    const { data: st, error: stErr } = await supabaseAdmin
      .from('staff').select('id').eq('centro_id', centroId).eq('role', 'admin').single();
    if (stErr || !st) throw new Error('não encontrei o staff admin criado pelo novo-centro.mjs');
    const pw = gerarPasswordSegura();
    const { error: rErr } = await supabaseAdmin.auth.admin.updateUserById(st.id, { password: pw });
    if (rErr) throw new Error(`rodar password do admin: ${rErr.message}`);
    admin = { email: ADMIN_EMAIL, password: pw, id: st.id };

    professor = await criarStaff('professor', 'Prof AgendaNotas');
    secretaria = await criarStaff('secretaria', 'Secretaria AgendaNotas');

    // Um aluno com um teste e uma nota por confirmar.
    const emailAluno = `aluno-agendanotas-${SUFIXO}@zzteste.invalid`;
    const { data: au, error: auErr } = await supabaseAdmin.auth.admin.createUser({ email: emailAluno, password: gerarPasswordSegura(), email_confirm: true });
    if (auErr) throw new Error(`criar aluno: ${auErr.message}`);
    const alunoId = au.user.id;
    await supabaseAdmin.auth.admin.updateUserById(alunoId, { app_metadata: { centro_id: centroId } });
    const { error: alErr } = await supabaseAdmin.from('alunos').insert({
      id: alunoId, nome: `Aluno AgendaNotas ${SUFIXO}`, email: emailAluno, email_encarregado: `enc-${SUFIXO}@zzteste.invalid`,
      data_nascimento: '2012-01-01', ano_escolar: 7, centro_id: centroId, ativo: true,
    });
    if (alErr) throw new Error(`criar aluno: ${alErr.message}`);
    const { error: exErr } = await supabaseAdmin.from('exams').insert({
      aluno_id: alunoId, subject_name: 'Matemática', date: getHojeLisboa(), topics: `AGENDANOTAS_${SUFIXO}`,
      centro_id: centroId, nota_valor: 70, nota_escala: '100', nota_confirmada: false, nota_reportada_por: alunoId,
    });
    if (exErr) throw new Error(`criar exam: ${exErr.message}`);
  });

  test.afterAll(async () => {
    test.setTimeout(120_000);
    for (const passo of [...limpeza].reverse()) {
      try { await Promise.resolve(passo()); } catch { /* best-effort */ }
    }
    if (centroId) {
      execFileSync('node', ['apagar-centro.mjs', centroId, '--confirmo-apagar', NOME_ZZTESTE], { cwd: GESTAO_DIR, encoding: 'utf8' });
    }
    const { data } = await supabaseAdmin.from('config_centro').select('id').eq('id', centroId);
    expect(data ?? []).toHaveLength(0);
  });

  test('admin: um só item "Agenda e Notas"; abre na Agenda; os itens antigos desapareceram', async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const page = await context.newPage();
    await loginUI(page, admin.email, admin.password);
    await page.goto(`${BASE_URL}/admin/agenda`, { waitUntil: 'networkidle' });
    await esperarCarregado(page);

    await expect(page.getByRole('link', { name: /agenda e notas/i })).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole('link', { name: /^notas$/i })).toHaveCount(0);
    await expect(page.getByRole('link', { name: /^agenda$/i })).toHaveCount(0);
    await expect(separador(page, 'Agenda')).toHaveAttribute('aria-selected', 'true');
    await expect(separador(page, 'Notas')).toHaveAttribute('aria-selected', 'false');
    await capturar(page, 'pc-agenda');
    await context.close();
  });

  test('separador no endereço: clicar muda ?separador=, recarregar mantém, valor inválido cai na Agenda', async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const page = await context.newPage();
    await loginUI(page, admin.email, admin.password);
    await page.goto(`${BASE_URL}/admin/agenda`, { waitUntil: 'networkidle' });
    await esperarCarregado(page);

    await separador(page, 'Notas').click();
    await expect(page).toHaveURL(/\/admin\/agenda\?separador=notas/);
    await expect(page.getByText('Testes e notas de período por confirmar.')).toBeVisible({ timeout: 15_000 });
    await page.reload({ waitUntil: 'networkidle' });
    await expect(separador(page, 'Notas')).toHaveAttribute('aria-selected', 'true');
    await capturar(page, 'pc-notas');

    await separador(page, 'Agenda').click();
    await expect(page).toHaveURL(/\/admin\/agenda\?separador=agenda/);
    await expect(separador(page, 'Agenda')).toHaveAttribute('aria-selected', 'true');

    await page.goto(`${BASE_URL}/admin/agenda?separador=qualquer-coisa`, { waitUntil: 'networkidle' });
    await expect(separador(page, 'Agenda')).toHaveAttribute('aria-selected', 'true');
    await context.close();
  });

  test('/admin/notas redireciona para o separador Notas', async ({ browser }) => {
    const context = await browser.newContext();
    const page = await context.newPage();
    await loginUI(page, admin.email, admin.password);
    await page.goto(`${BASE_URL}/admin/notas`, { waitUntil: 'networkidle' });
    await expect(page).toHaveURL(/\/admin\/agenda\?separador=notas/);
    await expect(separador(page, 'Notas')).toHaveAttribute('aria-selected', 'true');
    await context.close();
  });

  test('contador de notas por confirmar: no item do menu e no separador Notas (admin e professor)', async ({ browser }) => {
    for (const conta of [admin, professor]) {
      const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
      const page = await context.newPage();
      await loginUI(page, conta.email, conta.password);
      await page.goto(`${BASE_URL}/admin/agenda`, { waitUntil: 'networkidle' });
      await esperarCarregado(page);

      const link = page.getByRole('link', { name: /agenda e notas/i });
      await expect(link.locator('span').filter({ hasText: /^1$/ })).toBeVisible({ timeout: 15_000 });
      await expect(page.getByTestId('contador-notas')).toHaveText('1', { timeout: 15_000 });
      await context.close();
    }
  });

  test('professor e secretaria: mantêm Agenda e Notas; a secretaria não vê contadores', async ({ browser }) => {
    for (const conta of [professor, secretaria]) {
      const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
      const page = await context.newPage();
      await loginUI(page, conta.email, conta.password);
      await page.goto(`${BASE_URL}/admin/agenda`, { waitUntil: 'networkidle' });
      await esperarCarregado(page);
      await expect(page.getByRole('link', { name: /agenda e notas/i })).toBeVisible({ timeout: 15_000 });
      await expect(separador(page, 'Agenda')).toBeVisible();
      await expect(separador(page, 'Notas')).toBeVisible();

      await page.goto(`${BASE_URL}/admin/notas`, { waitUntil: 'networkidle' });
      await expect(page).toHaveURL(/\/admin\/agenda\?separador=notas/);
      await expect(page.getByText('Testes e notas de período por confirmar.')).toBeVisible({ timeout: 15_000 });
      if (conta === secretaria) {
        await expect(page.getByTestId('contador-notas')).toHaveCount(0);
        await expect(page.getByRole('link', { name: /agenda e notas/i }).locator('span').filter({ hasText: /^\d+$/ })).toHaveCount(0);
      }
      await context.close();
    }
  });

  test('telemóvel (400 px): sem scroll horizontal nos dois separadores e menu aberto', async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 400, height: 900 } });
    const page = await context.newPage();
    await loginUI(page, admin.email, admin.password);
    await page.goto(`${BASE_URL}/admin/agenda`, { waitUntil: 'networkidle' });
    await esperarCarregado(page);
    expect(await semScrollHorizontal(page)).toBe(true);
    await capturar(page, 'tel-agenda');

    await separador(page, 'Notas').click();
    await expect(page.getByText('Testes e notas de período por confirmar.')).toBeVisible({ timeout: 15_000 });
    await esperarCarregado(page);
    expect(await semScrollHorizontal(page)).toBe(true);
    await capturar(page, 'tel-notas');

    await page.locator('header button').click();
    const link = page.getByRole('link', { name: /agenda e notas/i });
    await expect(link).toBeVisible();
    await expect(link.locator('span').filter({ hasText: /^1$/ })).toBeVisible({ timeout: 15_000 });
    await page.screenshot({ path: CAPTURAS_DIR ? path.join(CAPTURAS_DIR, 'tel-menu.png') : undefined });
    await context.close();
  });
});
