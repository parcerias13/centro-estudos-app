import { test, expect, type Page } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import { randomInt } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import dotenv from 'dotenv';

import { GESTAO_DIR } from './helpers/gestaoDir';
dotenv.config({ path: '.env.local' });

// «Extras do dia» (antigo Refeitório): novo nome, aviso quando o centro não
// tem extras configurados (ligação para a direção, texto para os outros) e
// erro visível quando o pedido falha. Centro descartável ZZTESTE.

const BASE_URL = process.env.BASE_URL || 'http://localhost:3000';
const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const CHARS_PASSWORD = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';

function gerarPasswordSegura(tamanho = 14) {
  return Array.from({ length: tamanho }, () => CHARS_PASSWORD[randomInt(0, CHARS_PASSWORD.length)]).join('');
}

const supabaseAdmin = createClient(SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { autoRefreshToken: false, persistSession: false },
});

const SUFIXO = String(Date.now());
const NOME_ZZTESTE = `ZZTESTE ExtrasDoDia ${SUFIXO}`;
const ADMIN_EMAIL = `admin-extrasdia-${SUFIXO}@zzteste.invalid`;

type Conta = { email: string; password: string; id: string };

let centroId: string;
let admin: Conta;
let secretaria: Conta;
const limpeza: Array<() => unknown> = [];

async function criarSecretaria(): Promise<Conta> {
  const email = `secretaria-extrasdia-${SUFIXO}@zzteste.invalid`;
  const password = gerarPasswordSegura();
  const { data, error } = await supabaseAdmin.auth.admin.createUser({ email, password, email_confirm: true });
  if (error) throw new Error(`criar secretaria: ${error.message}`);
  const id = data.user.id;
  limpeza.push(() => supabaseAdmin.auth.admin.deleteUser(id));
  const { error: metaError } = await supabaseAdmin.auth.admin.updateUserById(id, { app_metadata: { role: 'secretaria', centro_id: centroId } });
  if (metaError) throw new Error(`app_metadata: ${metaError.message}`);
  const { error: staffError } = await supabaseAdmin.from('staff').insert({ id, email, name: 'Secretaria ExtrasDia', role: 'secretaria', centro_id: centroId });
  if (staffError) throw new Error(`staff: ${staffError.message}`);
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

async function abrir(p: Page) {
  await p.goto(`${BASE_URL}/admin/refeitorio`, { waitUntil: 'networkidle' });
  await expect(p.getByRole('heading', { name: 'Extras do dia' })).toBeVisible({ timeout: 15_000 });
}

async function semScrollHorizontal(p: Page) {
  return p.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1);
}

test.describe.configure({ mode: 'serial' });

test.describe('Extras do dia — centro descartável ZZTESTE', () => {
  test.beforeAll(async () => {
    const saida = execFileSync(
      'node',
      ['novo-centro.mjs', '--nome', NOME_ZZTESTE, '--admin-email', ADMIN_EMAIL, '--admin-nome', 'Admin ZZTESTE ExtrasDia'],
      { cwd: GESTAO_DIR, encoding: 'utf8' }
    );
    const m = saida.match(/centro_id = ([0-9a-f-]+)/);
    if (!m) throw new Error('novo-centro.mjs não devolveu centro_id');
    centroId = m[1];
    const { data: staffAdmin, error } = await supabaseAdmin.from('staff').select('id').eq('centro_id', centroId).eq('role', 'admin').single();
    if (error || !staffAdmin) throw new Error('admin não encontrado');
    const passwordAdmin = gerarPasswordSegura();
    const { error: resetError } = await supabaseAdmin.auth.admin.updateUserById(staffAdmin.id, { password: passwordAdmin });
    if (resetError) throw new Error(`password admin: ${resetError.message}`);
    admin = { email: ADMIN_EMAIL, password: passwordAdmin, id: staffAdmin.id };
    secretaria = await criarSecretaria();
    // Ponto de partida previsível: sem extras.
    await supabaseAdmin.from('servicos').delete().eq('centro_id', centroId);
  });

  test.afterAll(async () => {
    await supabaseAdmin.from('servicos').delete().eq('centro_id', centroId);
    for (const passo of [...limpeza].reverse()) {
      try { await Promise.resolve(passo()); } catch { /* best-effort */ }
    }
    if (centroId) {
      execFileSync('node', ['apagar-centro.mjs', centroId, '--confirmo-apagar', NOME_ZZTESTE], { cwd: GESTAO_DIR, encoding: 'utf8' });
    }
    const { data: resto } = await supabaseAdmin.from('config_centro').select('id').eq('id', centroId);
    expect(resto ?? []).toHaveLength(0);
  });

  for (const [rotulo, viewport] of [['400 px', { width: 400, height: 800 }], ['computador', { width: 1280, height: 800 }]] as const) {
    test(`sem extras, direção (${rotulo}): aviso com ligação para Gestão › Extras`, async ({ browser }) => {
      const context = await browser.newContext({ viewport });
      const page = await context.newPage();
      await loginUI(page, admin.email, admin.password);
      await abrir(page);
      await expect(page.getByText('Marca o que cada aluno consumiu hoje')).toBeVisible();
      const aviso = page.getByTestId('extras-vazio');
      await expect(aviso).toContainText('Ainda não há extras configurados.');
      await expect(aviso.getByRole('link', { name: 'Gestão › Extras' })).toHaveAttribute('href', '/admin/gestao?aba=precos');
      expect(await semScrollHorizontal(page)).toBe(true);
      await context.close();
    });
  }

  test('sem extras, secretaria: pede à direção, sem ligação', async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 400, height: 800 } });
    const page = await context.newPage();
    await loginUI(page, secretaria.email, secretaria.password);
    await abrir(page);
    const aviso = page.getByTestId('extras-vazio');
    await expect(aviso).toContainText('Ainda não há extras configurados.');
    await expect(aviso).toContainText('Pede à direção para os configurar.');
    await expect(aviso.getByRole('link')).toHaveCount(0);
    await context.close();
  });

  test('com extras: sem aviso; menu chama-se «Extras do dia»', async ({ browser }) => {
    const { error } = await supabaseAdmin.from('servicos').insert({ nome: 'Almoço', preco: 5, centro_id: centroId });
    if (error) throw new Error(`servicos: ${error.message}`);
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await context.newPage();
    await loginUI(page, admin.email, admin.password);
    await abrir(page);
    await expect(page.getByTestId('extras-vazio')).toHaveCount(0);
    await expect(page.getByTestId('extras-erro')).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Extras do dia' }).first()).toBeVisible();
    await expect(page.getByText('Refeitório')).toHaveCount(0);
    await context.close();
  });

  test('pedido falha: erro visível e sem o aviso de «sem extras»', async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 400, height: 800 } });
    const page = await context.newPage();
    await loginUI(page, admin.email, admin.password);
    await page.route('**/rest/v1/servicos*', (r) => r.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ message: 'falha simulada' }) }));
    await abrir(page);
    await expect(page.getByTestId('extras-erro')).toContainText('Não foi possível carregar os extras');
    await expect(page.getByTestId('extras-vazio')).toHaveCount(0);
    expect(await semScrollHorizontal(page)).toBe(true);
    await context.close();
  });
});
