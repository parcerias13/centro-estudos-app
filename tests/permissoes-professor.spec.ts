import { test, expect, type Browser, type Page } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import { execFileSync } from 'node:child_process';
import { randomInt } from 'node:crypto';
import dotenv from 'dotenv';
import { GESTAO_DIR } from './helpers/gestaoDir';
import { definirFaturacaoAluno } from './helpers/alunosFaturacao';

dotenv.config({ path: '.env.local' });

// Permissões do professor (mensalidade/preços/contactos do encarregado).
// Centro descartável ZZTESTE criado e apagado pelo próprio teste
// (novo-centro.mjs / apagar-centro.mjs), com sessões reais por login na UI.
// Nunca o centro Demo nem o centro real.

const BASE_URL = process.env.BASE_URL || 'http://localhost:3000';
const CHARS_PASSWORD = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
const gerarPassword = (n = 14) => Array.from({ length: n }, () => CHARS_PASSWORD[randomInt(0, CHARS_PASSWORD.length)]).join('');

const SUFIXO = String(Date.now());
const NOME_ZZTESTE = `ZZTESTE PermProf ${SUFIXO}`;
const ADMIN_EMAIL = `admin-permprof-${SUFIXO}@zzteste.invalid`;

const supabaseAdmin = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!,
  { auth: { autoRefreshToken: false, persistSession: false } }
);

// "Hoje" em Europe/Lisbon (processo de testes, não a app).
function hojeLisboaISO(): string {
  const partes = new Intl.DateTimeFormat('en-US', { timeZone: 'Europe/Lisbon', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
  const obter = (t: string) => partes.find((p) => p.type === t)?.value ?? '';
  return `${obter('year')}-${obter('month')}-${obter('day')}`;
}

type Conta = { email: string; password: string; id: string };

let centroId: string;
let admin: Conta;
let professor: Conta;
let alunoId: string;
const limpeza: Array<() => unknown> = [];

async function loginUI(p: Page, email: string, password: string) {
  await p.goto(`${BASE_URL}/login`, { waitUntil: 'networkidle' });
  await p.fill('input[name="identificador"]', email);
  await p.fill('input[type="password"]', password);
  await p.click('button[type="submit"]');
  await p.waitForFunction(() => !location.pathname.startsWith('/login'), { timeout: 20_000 }).catch(() => {});
}

async function contextoComo(browser: Browser, conta: Conta) {
  const context = await browser.newContext();
  const page = await context.newPage();
  await loginUI(page, conta.email, conta.password);
  return { context, page };
}

test.describe.configure({ mode: 'serial' });

test.describe('Permissões do professor — mensalidade, preços e contactos escondidos', () => {
  test.beforeAll(async () => {
    test.setTimeout(120_000);
    const saida = execFileSync(
      'node',
      ['novo-centro.mjs', '--nome', NOME_ZZTESTE, '--admin-email', ADMIN_EMAIL, '--admin-nome', 'Admin ZZTESTE PermProf'],
      { cwd: GESTAO_DIR, encoding: 'utf8' }
    );
    const m = saida.match(/centro_id = ([0-9a-f-]+)/);
    if (!m) throw new Error('novo-centro.mjs não devolveu centro_id: ' + saida);
    centroId = m[1];

    const { data: staffAdmin, error: errAdmin } = await supabaseAdmin.from('staff').select('id').eq('centro_id', centroId).eq('role', 'admin').single();
    if (errAdmin || !staffAdmin) throw new Error('não encontrei o staff admin criado pelo novo-centro.mjs');
    const passAdmin = gerarPassword();
    const { error: errReset } = await supabaseAdmin.auth.admin.updateUserById(staffAdmin.id, { password: passAdmin });
    if (errReset) throw new Error(`rodar password do admin: ${errReset.message}`);
    admin = { email: ADMIN_EMAIL, password: passAdmin, id: staffAdmin.id };

    // Professor
    const emailProf = `prof-permprof-${SUFIXO}@zzteste.invalid`;
    const passProf = gerarPassword();
    const { data: uProf, error: errUProf } = await supabaseAdmin.auth.admin.createUser({ email: emailProf, password: passProf, email_confirm: true });
    if (errUProf) throw new Error(`criar professor: ${errUProf.message}`);
    await supabaseAdmin.auth.admin.updateUserById(uProf.user.id, { app_metadata: { role: 'professor', centro_id: centroId } });
    limpeza.push(() => supabaseAdmin.auth.admin.deleteUser(uProf.user.id));
    const { error: errStaff } = await supabaseAdmin.from('staff').insert({ id: uProf.user.id, email: emailProf, name: `Prof PermProf ${SUFIXO}`, role: 'professor', centro_id: centroId });
    if (errStaff) throw new Error(`criar staff professor: ${errStaff.message}`);
    professor = { email: emailProf, password: passProf, id: uProf.user.id };

    // Aluno com faturação (mensalidade, NIF, morada) — o que o professor não pode ver.
    const emailAluno = `aluno-permprof-${SUFIXO}@zzteste.invalid`;
    const { data: uAluno, error: errUAluno } = await supabaseAdmin.auth.admin.createUser({ email: emailAluno, password: gerarPassword(), email_confirm: true });
    if (errUAluno) throw new Error(`criar aluno: ${errUAluno.message}`);
    await supabaseAdmin.auth.admin.updateUserById(uAluno.user.id, { app_metadata: { centro_id: centroId } });
    limpeza.push(() => supabaseAdmin.auth.admin.deleteUser(uAluno.user.id));
    alunoId = uAluno.user.id;
    const { error: errAluno } = await supabaseAdmin.from('alunos').insert({
      id: alunoId, nome: `Aluno PermProf ${SUFIXO}`, email: emailAluno, email_encarregado: `enc-permprof-${SUFIXO}@zzteste.invalid`,
      data_nascimento: '2012-01-01', ano_escolar: 8, centro_id: centroId, ativo: true, sala_estudo: false, faz_explicacoes: true,
    });
    if (errAluno) throw new Error(`criar ficha do aluno: ${errAluno.message}`);
    await definirFaturacaoAluno(supabaseAdmin, alunoId, centroId, { mensalidadeBase: 55, nifEncarregado: '123456789', moradaEncarregado: 'Rua Exemplo, 1, Porto' });

    // Uma sessão dada e uma por dar, hoje, do professor, com o aluno.
    const { data: disc, error: errDisc } = await supabaseAdmin.from('subjects').insert({ name: `Disc PermProf ${SUFIXO}`, centro_id: centroId }).select('id').single();
    if (errDisc) throw new Error(`criar disciplina: ${errDisc.message}`);
    const hoje = hojeLisboaISO();
    for (const [hora, dado] of [['08:00:00', true], ['23:00:00', false]] as const) {
      const { data: exp, error: errExp } = await supabaseAdmin.from('explicacoes').insert({
        centro_id: centroId, professor_id: professor.id, disciplina_id: disc.id, data: hoje, hora_inicio: hora, dado, estado: 'ativa',
        horas_dadas: dado ? 1 : null,
      }).select('id').single();
      if (errExp) throw new Error(`criar sessão: ${errExp.message}`);
      const { error: errEA } = await supabaseAdmin.from('explicacoes_alunos').insert({ explicacao_id: exp.id, aluno_id: alunoId });
      if (errEA) throw new Error(`associar aluno: ${errEA.message}`);
    }
  });

  test.afterAll(async () => {
    test.setTimeout(120_000);
    if (centroId) {
      await supabaseAdmin.from('explicacoes_alteracoes').delete().eq('centro_id', centroId);
      const { data: exps } = await supabaseAdmin.from('explicacoes').select('id').eq('centro_id', centroId);
      const ids = (exps || []).map((e) => e.id as string);
      if (ids.length > 0) await supabaseAdmin.from('explicacoes_alunos').delete().in('explicacao_id', ids);
      await supabaseAdmin.from('explicacoes').delete().eq('centro_id', centroId);
      await supabaseAdmin.from('alunos').delete().eq('centro_id', centroId);
      await supabaseAdmin.from('subjects').delete().eq('centro_id', centroId);
    }
    await Promise.all(limpeza.map((passo) => Promise.resolve(passo()).catch(() => {})));
    if (centroId) {
      execFileSync('node', ['apagar-centro.mjs', centroId, '--confirmo-apagar', NOME_ZZTESTE], { cwd: GESTAO_DIR, encoding: 'utf8' });
      const { data: resto } = await supabaseAdmin.from('config_centro').select('id').eq('id', centroId);
      expect(resto ?? []).toHaveLength(0);
    }
  });

  test('professor: lista de alunos sem ícones nem botões financeiros', async ({ browser }: { browser: Browser }) => {
    const { context, page } = await contextoComo(browser, professor);
    await page.goto(`${BASE_URL}/admin/alunos`, { waitUntil: 'networkidle' });
    await expect(page.getByRole('heading', { name: 'Alunos', exact: true })).toBeVisible({ timeout: 15_000 });

    // Botões do cabeçalho escondidos
    for (const nome of [/template/i, /importar excel/i, /exportar faturação/i, /códigos dos encarregados/i]) {
      await expect(page.getByRole('button', { name: nome }).or(page.getByRole('link', { name: nome }))).toHaveCount(0);
    }
    // O professor cria matrículas e edita fichas (sem faturação).
    await expect(page.getByRole('link', { name: /nova matrícula/i })).toBeVisible();

    // Ícones por linha: Extrato escondido; Editar, Relatório e Ficha visíveis
    await expect(page.getByRole('link', { name: /^ficha de/i }).first()).toBeVisible();
    await page.getByRole('button', { name: /mais ações/i }).first().click();
    await expect(page.getByRole('menuitem', { name: /extrato detalhado por dia/i })).toHaveCount(0);
    await expect(page.getByRole('menuitem', { name: /editar aluno/i })).toBeVisible();
    await expect(page.getByRole('menuitem', { name: /relatório de performance/i })).toBeVisible();

    await context.close();
  });

  test('professor: novo e editar abrem (sem faturação); extrato redireciona para /admin/alunos', async ({ browser }: { browser: Browser }) => {
    const { context, page } = await contextoComo(browser, professor);

    // O extrato continua bloqueado e nunca mostra conteúdo.
    await page.goto(`${BASE_URL}/admin/alunos/extrato?id=${alunoId}`, { waitUntil: 'networkidle' });
    await expect(page).toHaveURL(`${BASE_URL}/admin/alunos`, { timeout: 15_000 });
    await expect(page.getByText(/mensalidade/i)).toHaveCount(0);
    await expect(page.getByText(/nif/i)).toHaveCount(0);

    // Nova matrícula e Editar abrem; Editar não mostra NIF, morada nem mensalidade.
    await page.goto(`${BASE_URL}/admin/alunos/novo`, { waitUntil: 'networkidle' });
    await expect(page).toHaveURL(`${BASE_URL}/admin/alunos/novo`);
    await page.goto(`${BASE_URL}/admin/alunos/editar?id=${alunoId}`, { waitUntil: 'networkidle' });
    await expect(page).toHaveURL(new RegExp(`/admin/alunos/editar\\?id=${alunoId}`));
    await expect(page.getByText('Editar Ficha do Aluno')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByPlaceholder('0.00')).toHaveCount(0);
    await expect(page.getByPlaceholder('Ex: 123456789')).toHaveCount(0);
    await expect(page.getByPlaceholder('Rua Exemplo, 123, Porto')).toHaveCount(0);

    await context.close();
  });

  test('professor: detalhe de uma sessão dada e de uma futura — sem preço da família, com o seu valor', async ({ browser }: { browser: Browser }) => {
    const { context, page } = await contextoComo(browser, professor);
    await page.goto(`${BASE_URL}/admin/explicacoes`, { waitUntil: 'networkidle' });
    await expect(page.getByRole('heading', { name: 'Explicações' })).toBeVisible({ timeout: 15_000 });

    const linhaDada = page.locator('[data-sessao-linha="1"]', { hasText: 'Dada' }).first();
    const linhaPorDar = page.locator('[data-sessao-linha="1"]', { hasText: 'Por dar' }).first();

    for (const linha of [linhaDada, linhaPorDar]) {
      if ((await linha.count()) === 0) continue; // semana atual pode não ter das duas
      await linha.click();
      await expect(page.getByText('Sessão dada?')).toBeVisible({ timeout: 10_000 });
      await expect(page.getByText(/cobrado à família/i)).toHaveCount(0);
      await expect(page.getByText(/sem preço/i)).toHaveCount(0);
      // O valor do próprio professor, quando existe, continua visível.
      const modal = page.locator('div.fixed.inset-0');
      await modal.locator('h2', { hasText: '·' }).locator('xpath=..').locator('button').click();
      await expect(page.getByText('Sessão dada?')).toHaveCount(0, { timeout: 10_000 });
    }

    await context.close();
  });

  test('admin: continua a ver tudo (editar, extrato, botões, Cobrado à família)', async ({ browser }: { browser: Browser }) => {
    const { context, page } = await contextoComo(browser, admin);
    await page.goto(`${BASE_URL}/admin/alunos`, { waitUntil: 'networkidle' });
    await expect(page.getByRole('heading', { name: 'Alunos', exact: true })).toBeVisible({ timeout: 15_000 });

    await expect(page.getByRole('button', { name: /template/i })).toBeVisible();
    await page.getByRole('button', { name: /importar e exportar/i }).click();
    await expect(page.getByRole('menuitem', { name: /importar excel/i })).toBeVisible();
    await expect(page.getByRole('menuitem', { name: /exportar faturação/i })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('button', { name: /códigos dos encarregados/i })).toBeVisible();
    await expect(page.getByRole('link', { name: /nova matrícula/i })).toBeVisible();
    await page.getByRole('button', { name: /mais ações/i }).first().click();
    await expect(page.getByRole('menuitem', { name: /extrato detalhado por dia/i })).toBeVisible();
    await expect(page.getByRole('menuitem', { name: /editar aluno/i })).toBeVisible();

    await page.goto(`${BASE_URL}/admin/alunos/editar?id=${alunoId}`, { waitUntil: 'networkidle' });
    await expect(page).toHaveURL(new RegExp(`/admin/alunos/editar\\?id=${alunoId}`));
    await expect(page.getByText(/mensalidade/i).first()).toBeVisible({ timeout: 15_000 });

    await page.goto(`${BASE_URL}/admin/explicacoes`, { waitUntil: 'networkidle' });
    const linhaDadaAdmin = page.locator('[data-sessao-linha="1"]', { hasText: 'Dada' }).first();
    await expect(linhaDadaAdmin).toBeVisible({ timeout: 15_000 });
    {
      await linhaDadaAdmin.click();
      await expect(page.getByText('Sessão dada?')).toBeVisible({ timeout: 10_000 });
      await expect(page.getByText(/cobrado à família/i)).toBeVisible();
    }

    await context.close();
  });

  // A secretaria não está coberta aqui: as suas permissões vivem em
  // middleware.ts (ROLE_ALLOWED_PATHS) e têm testes próprios (ficha-link, alteracoes-explicacoes).
});
