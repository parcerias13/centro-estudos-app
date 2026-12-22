import { test, expect, type Page } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import { randomInt } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import dotenv from 'dotenv';

import { GESTAO_DIR } from './helpers/gestaoDir';
dotenv.config({ path: '.env.local' });

// Alunos: cabeçalho («Nova matrícula» + «…» com «Importar e exportar»), filtros ao lado da
// pesquisa e faixa «sem código dos encarregados» com «Gerar códigos».
// Centro descartável ZZTESTE (novo-centro.mjs / apagar-centro.mjs). Com CAPTURAS_DIR
// definido, grava também as capturas a 1280, 800 e 400 px.

const BASE_URL = process.env.BASE_URL || 'http://localhost:3000';
const CHARS_PASSWORD = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
const gerarPasswordSegura = (n = 14) => Array.from({ length: n }, () => CHARS_PASSWORD[randomInt(0, CHARS_PASSWORD.length)]).join('');
const CAPTURAS_DIR = process.env.CAPTURAS_DIR;

const supabaseAdmin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { autoRefreshToken: false, persistSession: false },
});

const SUFIXO = String(Date.now());
const NOME_ZZTESTE = `ZZTESTE AlunosCabecalho ${SUFIXO}`;
const ADMIN_EMAIL = `admin-alunos-cabecalho-${SUFIXO}@zzteste.invalid`;

let centroId: string;
let adminPw: string;
const limpeza: Array<() => unknown> = [];
const idsAlunos: string[] = [];

async function criarAluno(prefixo: string, nome: string, ano: number, comCodigo: boolean) {
  const email = `${prefixo}-alunos-cabecalho-${SUFIXO}@zzteste.invalid`;
  const { data, error } = await supabaseAdmin.auth.admin.createUser({ email, password: gerarPasswordSegura(), email_confirm: true });
  if (error) throw new Error(`criar utilizador ${email}: ${error.message}`);
  const id = data.user.id;
  limpeza.push(() => supabaseAdmin.auth.admin.deleteUser(id));
  await supabaseAdmin.auth.admin.updateUserById(id, { app_metadata: { centro_id: centroId } });
  const { error: e2 } = await supabaseAdmin.from('alunos').insert({
    id, nome, email, email_encarregado: `enc-${id}@zzteste.invalid`, data_nascimento: '2012-01-01',
    ano_escolar: ano, centro_id: centroId, ativo: true, sala_estudo: true, faz_explicacoes: false, saida_autorizada: true,
  });
  if (e2) throw new Error(`aluno ${nome}: ${e2.message}`);
  idsAlunos.push(id);
  limpeza.push(() => supabaseAdmin.from('encarregado_codigos').delete().eq('aluno_id', id));
  limpeza.push(() => supabaseAdmin.from('alunos').delete().eq('id', id));
  if (comCodigo) {
    const { error: e3 } = await supabaseAdmin.rpc('definir_codigo_encarregado', { p_aluno_id: id, p_codigo: String(randomInt(1000, 9999)) });
    if (e3) throw new Error(`código de ${nome}: ${e3.message}`);
  }
  return id;
}

async function loginUI(p: Page) {
  await p.goto(`${BASE_URL}/login`, { waitUntil: 'networkidle' });
  await p.fill('input[name="identificador"]', ADMIN_EMAIL);
  await p.fill('input[type="password"]', adminPw);
  await p.click('button[type="submit"]');
  await p.waitForFunction(() => !location.pathname.startsWith('/login'), { timeout: 20_000 });
}

async function abrirAlunos(p: Page, largura: number) {
  await p.setViewportSize({ width: largura, height: largura < 500 ? 860 : 900 });
  await p.goto(`${BASE_URL}/admin/alunos`, { waitUntil: 'networkidle' });
  await expect(p.getByRole('heading', { name: 'Alunos', exact: true })).toBeVisible({ timeout: 15_000 });
  await p.waitForTimeout(500);
}

async function capturar(p: Page, nome: string, largura: number) {
  if (!CAPTURAS_DIR) return;
  await p.screenshot({ path: path.join(CAPTURAS_DIR, `${nome}-${largura}.png`), fullPage: true });
}

test.describe.configure({ mode: 'serial' });

test.describe('Alunos — cabeçalho, filtros e faixa de códigos (ZZTESTE)', () => {
  test.beforeAll(async () => {
    test.setTimeout(240_000);
    const saida = execFileSync('node', ['novo-centro.mjs', '--nome', NOME_ZZTESTE, '--admin-email', ADMIN_EMAIL, '--admin-nome', 'Admin ZZTESTE Cabecalho'], { cwd: GESTAO_DIR, encoding: 'utf8' });
    const m = saida.match(/centro_id = ([0-9a-f-]+)/);
    if (!m) throw new Error('novo-centro.mjs não devolveu centro_id: ' + saida);
    centroId = m[1];
    const { data: st, error } = await supabaseAdmin.from('staff').select('id').eq('centro_id', centroId).eq('role', 'admin').single();
    if (error || !st) throw new Error('não encontrei o staff admin');
    adminPw = gerarPasswordSegura();
    const { error: rErr } = await supabaseAdmin.auth.admin.updateUserById(st.id, { password: adminPw });
    if (rErr) throw new Error(rErr.message);

    await criarAluno('ana', 'Ana Beatriz Fernandes', 8, true);
    await criarAluno('bruno', 'Bruno Miguel Albuquerque de Sousa e Castro', 5, true);
    await criarAluno('carla', 'Carla Gomes', 10, false);
    await criarAluno('diogo', 'Diogo Matos', 6, false);
  });

  test.afterAll(async () => {
    test.setTimeout(180_000);
    if (!centroId) return;
    await supabaseAdmin.from('mensalidades').delete().eq('centro_id', centroId);
    for (const passo of [...limpeza].reverse()) {
      try { await Promise.resolve(passo()); } catch { /* best-effort */ }
    }
    execFileSync('node', ['apagar-centro.mjs', centroId, '--confirmo-apagar', NOME_ZZTESTE], { cwd: GESTAO_DIR, encoding: 'utf8' });
    const { data } = await supabaseAdmin.from('config_centro').select('id').eq('id', centroId);
    expect(data ?? []).toHaveLength(0);
  });

  test('cabeçalho igual em todos os tamanhos: só «Nova matrícula» e «…»; título numa linha; sem scroll lateral', async ({ browser }) => {
    test.setTimeout(120_000);
    const ctx = await browser.newContext();
    const p = await ctx.newPage();
    await loginUI(p);
    for (const largura of [1280, 1024, 800, 400]) {
      await abrirAlunos(p, largura);
      await expect(p.getByRole('link', { name: 'Nova matrícula' })).toBeVisible();
      await expect(p.getByRole('button', { name: /importar e exportar/i })).toBeVisible();
      // O botão antigo saiu do cabeçalho e nada «Importar e exportar» fica solto.
      await expect(p.getByRole('button', { name: 'Códigos dos encarregados', exact: true })).toHaveCount(0);

      // Título e subtítulo numa só linha.
      const h1 = await p.getByRole('heading', { name: 'Alunos', exact: true }).boundingBox();
      const sub = await p.getByText(/matrículas? ativas?$/).first().boundingBox();
      expect(h1!.height, `h1 a ${largura}px`).toBeLessThan(50);
      expect(sub!.height, `subtítulo a ${largura}px`).toBeLessThan(24);

      // Alvos de toque e scroll lateral.
      const nova = await p.getByRole('link', { name: 'Nova matrícula' }).boundingBox();
      const mais = await p.getByRole('button', { name: /importar e exportar/i }).boundingBox();
      expect(nova!.height).toBeGreaterThanOrEqual(44);
      expect(mais!.width).toBeGreaterThanOrEqual(44);
      expect(mais!.height).toBeGreaterThanOrEqual(44);
      expect(await p.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1), `scroll a ${largura}px`).toBe(true);

      // Pesquisa e filtros: lado a lado quando cabem (1280); se não couberem, passam para a linha de baixo.
      if (largura >= 1280) {
        const pesq = await p.locator('#filtro-pesquisar').boundingBox();
        for (const id of ['#filtro-ano', '#filtro-estado', '#filtro-servico']) {
          const f = await p.locator(id).boundingBox();
          expect(Math.abs(f!.y - pesq!.y), `${id} na linha da pesquisa a ${largura}px`).toBeLessThan(2);
          expect(f!.width).toBeLessThan(pesq!.width);
        }
      }
      else {
        const pesq = await p.locator('#filtro-pesquisar').boundingBox();
        if (largura > 500) {
          for (const id of ['#filtro-ano', '#filtro-estado', '#filtro-servico']) {
            const f = await p.locator(id).boundingBox();
            expect(f!.y, `${id} abaixo da pesquisa a ${largura}px`).toBeGreaterThan(pesq!.y + pesq!.height);
          }
        }
      }
      // Linhas da lista: a 800 e 400 px usam o arranjo do telemóvel (ano · serviço por baixo do nome,
      // sem partir «Sala de estudo»); a 1280 ficam em colunas.
      const nomeLinha = p.getByRole('heading', { name: 'Bruno Miguel Albuquerque de Sousa e Castro' });
      const meta = p.locator('li[data-testid="cartao-aluno"]').filter({ hasText: 'Bruno' }).getByText(/\.º ano · Sala de estudo/).locator('visible=true').first();
      const hNome = await nomeLinha.boundingBox();
      const hMeta = await meta.boundingBox();
      expect(hMeta!.height, `«ano · serviço» numa linha a ${largura}px`).toBeLessThan(24);
      expect(hNome!.height, `nome em poucas linhas a ${largura}px`).toBeLessThan(largura < 500 ? 90 : 70);
      // Nunca parte uma palavra a meio: nenhuma palavra do nome é mais larga que a caixa.
      expect(await nomeLinha.evaluate((el) => el.scrollWidth <= el.clientWidth + 1), `palavra cortada a ${largura}px`).toBe(true);
      if (largura < 1100) expect(hMeta!.y, `meta por baixo do nome a ${largura}px`).toBeGreaterThan(hNome!.y + hNome!.height - 1);
      else expect(hMeta!.y, `meta ao lado do nome a ${largura}px`).toBeLessThan(hNome!.y + hNome!.height);
      if (largura === 400) await p.getByRole('button', { name: /^filtros/i }).click();
      for (const id of ['#filtro-ano', '#filtro-estado', '#filtro-servico']) await expect(p.locator(id)).toBeVisible();
    }

    // O menu «…» continua a ter tudo o que o botão antigo «Importar e exportar» tinha.
    await abrirAlunos(p, 1280);
    await p.getByRole('button', { name: /importar e exportar/i }).click();
    for (const nome of ['Template', 'Importar Excel', 'Exportar faturação', 'Códigos dos encarregados']) {
      await expect(p.getByRole('menuitem', { name: nome })).toBeVisible();
    }
    // «Códigos dos encarregados» é a última opção e abre a janela.
    await expect(p.getByRole('menuitem').last()).toHaveText('Códigos dos encarregados');
    await p.getByRole('menuitem', { name: 'Códigos dos encarregados' }).click();
    await expect(p.getByRole('heading', { name: 'Códigos dos encarregados' })).toBeVisible();
    await p.getByRole('button', { name: 'Fechar' }).click();
    await ctx.close();
  });

  test('faixa «N alunos sem código dos encarregados» → «Gerar códigos» abre a janela; depois de gerar, a faixa desaparece', async ({ browser }) => {
    test.setTimeout(180_000);
    const ctx = await browser.newContext();
    const p = await ctx.newPage();
    await loginUI(p);

    for (const largura of [1280, 1024, 800, 400]) {
      await abrirAlunos(p, largura);
      await expect(p.getByTestId('faixa-sem-codigo')).toContainText('2 alunos sem código dos encarregados');
      await capturar(p, 'alunos-com-faixa', largura);
    }

    await abrirAlunos(p, 1280);
    await p.getByRole('button', { name: 'Gerar códigos' }).click();
    await expect(p.getByRole('heading', { name: 'Códigos dos encarregados' })).toBeVisible();
    await expect(p.getByText('2 de 4 alunos sem código dos encarregados.')).toBeVisible({ timeout: 15_000 });
    await p.getByRole('button', { name: /Gerar para todos \(2\)/ }).click();
    await expect(p.getByText(/2 códigos gerados/)).toBeVisible({ timeout: 30_000 });
    await p.getByRole('button', { name: 'Concluir' }).click();
    await expect(p.getByTestId('faixa-sem-codigo')).toHaveCount(0, { timeout: 15_000 });
    expect((await supabaseAdmin.from('encarregado_codigos').select('aluno_id').in('aluno_id', idsAlunos)).data ?? []).toHaveLength(4);

    for (const largura of [1280, 1024, 800, 400]) {
      await abrirAlunos(p, largura);
      await expect(p.getByTestId('faixa-sem-codigo')).toHaveCount(0);
      await capturar(p, 'alunos-sem-faixa', largura);
    }
    await ctx.close();
  });
});
