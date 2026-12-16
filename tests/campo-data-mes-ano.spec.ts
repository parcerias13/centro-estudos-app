import { test, expect, type Page } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import { randomInt } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import dotenv from 'dotenv';

import { GESTAO_DIR } from './helpers/gestaoDir';
dotenv.config({ path: '.env.local' });

// Seletor de mês e ano do calendário do CampoData (datas de nascimento):
// tocar no «Março de 2012» abre a lista de anos e depois a de meses; escrever à mão continua a funcionar.
// Centro descartável ZZTESTE (novo-centro.mjs / apagar-centro.mjs), nunca o Trupe Lias nem o Demo.

const BASE_URL = process.env.BASE_URL || 'http://localhost:3000';
const CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
const supabaseAdmin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { autoRefreshToken: false, persistSession: false },
});
const SUFIXO = String(Date.now());
const NOME = `ZZTESTE CampoData ${SUFIXO}`;
const EMAIL = `admin-campodata-${SUFIXO}@zzteste.invalid`;
let centroId = '';
let password = '';

async function entrar(p: Page) {
  await p.goto(`${BASE_URL}/login`, { waitUntil: 'networkidle' });
  await p.fill('input[name="identificador"]', EMAIL);
  await p.fill('input[type="password"]', password);
  await p.click('button[type="submit"]');
  await p.waitForFunction(() => !location.pathname.startsWith('/login'), { timeout: 20_000 });
}

test.describe.configure({ mode: 'serial' });

test.describe('CampoData: escolher mês e ano no calendário', () => {
  test.beforeAll(async () => {
    test.setTimeout(240_000);
    const saida = execFileSync('node', ['novo-centro.mjs', '--nome', NOME, '--admin-email', EMAIL, '--admin-nome', 'Admin ZZTESTE CampoData'], { cwd: GESTAO_DIR, encoding: 'utf8' });
    const m = saida.match(/centro_id = ([0-9a-f-]+)/);
    if (!m) throw new Error('novo-centro.mjs não devolveu centro_id');
    centroId = m[1];
    const { data: st } = await supabaseAdmin.from('staff').select('id').eq('centro_id', centroId).eq('role', 'admin').single();
    password = Array.from({ length: 14 }, () => CHARS[randomInt(0, CHARS.length)]).join('');
    const { error } = await supabaseAdmin.auth.admin.updateUserById(st!.id, { password });
    if (error) throw new Error(error.message);
  });

  test.afterAll(async () => {
    test.setTimeout(180_000);
    if (!centroId) return;
    execFileSync('node', ['apagar-centro.mjs', centroId, '--confirmo-apagar', NOME], { cwd: GESTAO_DIR, encoding: 'utf8' });
    const { data } = await supabaseAdmin.from('config_centro').select('id').eq('id', centroId);
    expect((data ?? []).length).toBe(0);
  });

  test('ano → mês → dia, setas do ano e escrita à mão', async ({ page }) => {
    test.setTimeout(120_000);
    await entrar(page);
    await page.goto(`${BASE_URL}/admin/alunos/novo`, { waitUntil: 'networkidle' });
    const campo = page.locator('input[data-valor-iso]').first();

    await page.getByRole('button', { name: /escolher a data/i }).first().click();
    const titulo = page.getByTestId('campo-data-titulo');
    await titulo.click();
    await expect(page.getByTestId('campo-data-anos')).toBeVisible();
    // anos de 1900 em diante: um ano de nascimento antigo está à distância de um toque
    await page.getByRole('option', { name: '2012' }).click();
    await expect(page.getByTestId('campo-data-meses')).toBeVisible();
    await page.getByRole('button', { name: 'mar.', exact: true }).click();
    await expect(titulo).toContainText('Março de 2012');
    await page.getByRole('button', { name: /15 de março de 2012/ }).click();
    await expect(campo).toHaveValue('15/03/2012');
    await expect(campo).toHaveAttribute('data-valor-iso', '2012-03-15');

    // reabre no mês escolhido; a lista de anos também tem os de 1900 a hoje
    await page.getByRole('button', { name: /escolher a data/i }).first().click();
    await expect(page.getByTestId('campo-data-titulo')).toContainText('Março de 2012');
    await page.getByTestId('campo-data-titulo').click();
    await expect(page.getByRole('option', { name: '1900' })).toHaveCount(1);
    // voltar ao calendário sem escolher nada
    await page.getByTestId('campo-data-titulo').click();
    await expect(page.getByTestId('campo-data-anos')).toHaveCount(0);
    await page.keyboard.press('Escape');

    // escrever à mão continua a funcionar
    await campo.fill('');
    await campo.pressSequentially('01022011');
    await expect(campo).toHaveAttribute('data-valor-iso', '2011-02-01');
  });
});
