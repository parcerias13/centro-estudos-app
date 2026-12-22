import { test, expect, type Page } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import { randomInt } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { addDays, format, startOfWeek, endOfWeek } from 'date-fns';
import dotenv from 'dotenv';

import { GESTAO_DIR } from './helpers/gestaoDir';
import { getHojeLisboa } from '../lib/dataLisboa';
dotenv.config({ path: '.env.local' });

// Explicações — vista «Todos» da direção (abre por omissão), com o professor
// escolhido guardado em ?professor=<id>|todos. O papel professor não muda.
// Centro descartável ZZTESTE com 6 professores (novo-centro.mjs /
// apagar-centro.mjs), nunca o Trupe Lias nem o Demo. Com CAPTURAS_DIR
// definido, grava capturas de ecrã.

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
const NOME_ZZTESTE = `ZZTESTE ExplicTodos ${SUFIXO}`;
const ADMIN_EMAIL = `admin-explictodos-${SUFIXO}@zzteste.invalid`;
const DISCIPLINA_NOME = `Disc ExplicTodos ${SUFIXO}`;

type Conta = { email: string; password: string; id: string; nome: string };

const HOJE = getHojeLisboa();
const HOJE_DATE = new Date(`${HOJE}T00:00:00`);
const SEGUNDA = startOfWeek(HOJE_DATE, { weekStartsOn: 1 });
const DOMINGO = endOfWeek(HOJE_DATE, { weekStartsOn: 1 });
const iso = (d: Date) => format(d, 'yyyy-MM-dd');

let centroId: string;
let admin: Conta;
let professores: Conta[] = [];
let disciplinaId: number;
let alunoIds: string[] = [];
const limpeza: Array<() => unknown> = [];

async function criarUtilizador(email: string, password: string, appMetadata: Record<string, unknown>) {
  const { data, error } = await supabaseAdmin.auth.admin.createUser({ email, password, email_confirm: true });
  if (error) throw new Error(`criar utilizador ${email}: ${error.message}`);
  const id = data.user.id;
  limpeza.push(() => supabaseAdmin.auth.admin.deleteUser(id));
  const { error: e2 } = await supabaseAdmin.auth.admin.updateUserById(id, { app_metadata: appMetadata });
  if (e2) throw new Error(`app_metadata ${email}: ${e2.message}`);
  return id;
}

async function criarProfessor(nome: string): Promise<Conta> {
  const email = `${nome.toLowerCase().replace(/\s+/g, '-')}-${SUFIXO}@zzteste.invalid`;
  const password = gerarPasswordSegura();
  const id = await criarUtilizador(email, password, { role: 'professor', centro_id: centroId });
  const { error } = await supabaseAdmin.from('staff').insert({ id, email, name: nome, role: 'professor', centro_id: centroId });
  if (error) throw new Error(`criar staff ${nome}: ${error.message}`);
  limpeza.push(() => supabaseAdmin.from('staff').delete().eq('id', id));
  return { email, password, id, nome };
}

async function criarAluno(nome: string): Promise<string> {
  const email = `aluno-explictodos-${SUFIXO}-${randomInt(100000, 999999)}@zzteste.invalid`;
  const id = await criarUtilizador(email, gerarPasswordSegura(), { centro_id: centroId });
  const { error } = await supabaseAdmin.from('alunos').insert({
    id, nome, email, email_encarregado: `enc-${id}@zzteste.invalid`, data_nascimento: '2012-01-01',
    ano_escolar: 8, centro_id: centroId, ativo: true, sala_estudo: false, faz_explicacoes: true,
  });
  if (error) throw new Error(`criar aluno ${nome}: ${error.message}`);
  limpeza.push(() => supabaseAdmin.from('alunos').delete().eq('id', id));
  return id;
}

async function criarSessao(profId: string, data: string, hora: string, horasDadas: number, alunos: string[]) {
  const { data: exp, error } = await supabaseAdmin.from('explicacoes').insert({
    centro_id: centroId, professor_id: profId, disciplina_id: disciplinaId, data, hora_inicio: hora,
    created_by: profId, horas_dadas: horasDadas,
  }).select().single();
  if (error) throw new Error(`criar explicacao ${data} ${hora}: ${error.message}`);
  const { error: e2 } = await supabaseAdmin.from('explicacoes_alunos').insert(alunos.map((aluno_id) => ({ explicacao_id: exp.id, aluno_id })));
  if (e2) throw new Error(`associar alunos ${exp.id}: ${e2.message}`);
}

async function sessaoComo(conta: Conta) {
  const cliente = createClient(SUPABASE_URL, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, { auth: { autoRefreshToken: false, persistSession: false } });
  const { error } = await cliente.auth.signInWithPassword({ email: conta.email, password: conta.password });
  if (error) throw new Error(`login ${conta.email}: ${error.message}`);
  return cliente;
}

async function loginUI(p: Page, email: string, password: string) {
  await p.goto(`${BASE_URL}/login`, { waitUntil: 'networkidle' });
  await p.fill('input[name="identificador"]', email);
  await p.fill('input[type="password"]', password);
  await p.click('button[type="submit"]');
  await p.waitForFunction(() => !location.pathname.startsWith('/login'), { timeout: 20_000 }).catch(() => {});
}

async function abrir(p: Page, query = '') {
  await p.goto(`${BASE_URL}/admin/explicacoes${query}`, { waitUntil: 'networkidle' });
  await p.waitForFunction(() => !document.querySelector('.animate-spin'), { timeout: 15_000 }).catch(() => {});
}

const seletor = (p: Page) => p.getByLabel('Vista da agenda');
const semScrollHorizontal = (p: Page) =>
  p.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1);

async function capturar(p: Page, nome: string) {
  if (CAPTURAS_DIR) await p.screenshot({ path: path.join(CAPTURAS_DIR, `${nome}.png`), fullPage: true });
}

function horasTexto(totalHoras: number) {
  const min = Math.round(totalHoras * 60);
  const h = Math.floor(min / 60);
  const m = min % 60;
  return m > 0 ? `${h} h ${m}` : `${h} h`;
}

// Verdade na base de dados (chave de serviço, só para verificar).
async function sessoesDaSemana(inicio: Date) {
  const { data } = await supabaseAdmin.from('explicacoes').select('professor_id, estado, horas_dadas')
    .eq('centro_id', centroId).gte('data', iso(inicio)).lte('data', iso(endOfWeek(inicio, { weekStartsOn: 1 })));
  return (data || []).filter((s) => s.estado !== 'cancelada');
}

test.describe.configure({ mode: 'serial' });

test.describe('Explicações — vista Todos (direção) — centro descartável ZZTESTE', () => {
  test.beforeAll(async () => {
    test.setTimeout(120_000);
    const saida = execFileSync(
      'node',
      ['novo-centro.mjs', '--nome', NOME_ZZTESTE, '--admin-email', ADMIN_EMAIL, '--admin-nome', 'Admin ZZTESTE ExplicTodos'],
      { cwd: GESTAO_DIR, encoding: 'utf8' }
    );
    const m = saida.match(/centro_id = ([0-9a-f-]+)/);
    if (!m) throw new Error('novo-centro.mjs não devolveu centro_id: ' + saida);
    centroId = m[1];

    const { data: st, error: stErr } = await supabaseAdmin.from('staff').select('id').eq('centro_id', centroId).eq('role', 'admin').single();
    if (stErr || !st) throw new Error('não encontrei o staff admin criado pelo novo-centro.mjs');
    const pw = gerarPasswordSegura();
    const { error: rErr } = await supabaseAdmin.auth.admin.updateUserById(st.id, { password: pw });
    if (rErr) throw new Error(`rodar password do admin: ${rErr.message}`);
    admin = { email: ADMIN_EMAIL, password: pw, id: st.id, nome: 'Admin' };

    for (const nome of ['Prof Ana', 'Prof Bruno', 'Prof Carla', 'Prof Diogo', 'Prof Eva', 'Prof Filipe']) {
      professores.push(await criarProfessor(`${nome} ${SUFIXO.slice(-4)}`));
    }
    const [ana, bruno, carla, diogo, eva] = professores;

    const { data: disc, error: dErr } = await supabaseAdmin.from('subjects').insert({ name: DISCIPLINA_NOME, centro_id: centroId }).select('id').single();
    if (dErr) throw new Error(`criar disciplina: ${dErr.message}`);
    disciplinaId = disc.id;
    limpeza.push(() => supabaseAdmin.from('subjects').delete().eq('id', disciplinaId));

    alunoIds = [await criarAluno('Aluno ExplicTodos Um'), await criarAluno('Aluno ExplicTodos Dois')];
    const [a1, a2] = alunoIds;

    // Hoje (vários professores, duas à mesma hora) + sessões noutros dias.
    await criarSessao(ana.id, HOJE, '10:30:00', 1, [a1]);
    await criarSessao(bruno.id, HOJE, '09:00:00', 1, [a2]);
    await criarSessao(carla.id, HOJE, '15:00:00', 1, [a1]);
    await criarSessao(diogo.id, HOJE, '15:00:00', 1, [a2]);
    await criarSessao(ana.id, iso(SEGUNDA), '08:00:00', 1.5, [a1]);
    await criarSessao(eva.id, iso(DOMINGO), '11:00:00', 2, [a2]);
    await criarSessao(ana.id, iso(addDays(SEGUNDA, 7)), '09:00:00', 1, [a1]);

    // Uma fixa por validar (criada pelo próprio professor, como na app), longe
    // no futuro para não gerar sessões nestas semanas.
    const clienteCarla = await sessaoComo(carla);
    const inicio = addDays(HOJE_DATE, 60);
    const { error: sErr } = await clienteCarla.rpc('criar_serie_explicacao', {
      p_professor: carla.id, p_disciplina: disciplinaId, p_dia: inicio.getDay() === 0 ? 7 : inicio.getDay(), p_hora: '17:00:00',
      p_duracao: 1, p_alunos: [a1], p_inicio: iso(inicio), p_fim: null,
    });
    if (sErr) throw new Error(`criar fixa por validar: ${sErr.message}`);
  });

  test.afterAll(async () => {
    test.setTimeout(120_000);
    const { data: series } = await supabaseAdmin.from('series_explicacoes').select('id').eq('centro_id', centroId);
    const idsSeries = (series || []).map((s) => s.id);
    if (idsSeries.length) {
      await supabaseAdmin.from('series_explicacoes_alunos').delete().in('serie_id', idsSeries);
      await supabaseAdmin.from('series_explicacoes_pausas').delete().in('serie_id', idsSeries);
      await supabaseAdmin.from('series_explicacoes').delete().in('id', idsSeries);
    }
    const { data: exps } = await supabaseAdmin.from('explicacoes').select('id').eq('centro_id', centroId);
    const idsExp = (exps || []).map((e) => e.id);
    if (idsExp.length) {
      await supabaseAdmin.from('explicacoes_alunos').delete().in('explicacao_id', idsExp);
      await supabaseAdmin.from('explicacoes').delete().in('id', idsExp);
    }
    for (const passo of [...limpeza].reverse()) {
      try { await Promise.resolve(passo()); } catch { /* best-effort */ }
    }
    if (centroId) {
      execFileSync('node', ['apagar-centro.mjs', centroId, '--confirmo-apagar', NOME_ZZTESTE], { cwd: GESTAO_DIR, encoding: 'utf8' });
    }
    const { data } = await supabaseAdmin.from('config_centro').select('id').eq('id', centroId);
    expect(data ?? []).toHaveLength(0);
  });

  test('direção abre em «Todos» (primeira opção, não o 1.º professor); sem botões que dependem de um professor', async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const page = await context.newPage();
    await loginUI(page, admin.email, admin.password);
    await abrir(page);

    await expect(page.getByTestId('vista-todos')).toBeVisible({ timeout: 15_000 });
    await expect(seletor(page)).toHaveValue('todos');
    await expect(seletor(page).locator('option').first()).toHaveText('Todos');
    await expect(seletor(page).locator('option')).toHaveCount(professores.length + 1);
    await expect(page.getByRole('button', { name: /marcar as de hoje como dadas/i })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /nova explicação/i })).toBeEnabled();
    await expect(page.getByTestId('cartao-professor')).toHaveCount(professores.length);
    await capturar(page, 'pc-todos');
    await context.close();
  });

  test('«Hoje»: todas as explicações de hoje por hora, com o nome do professor', async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const page = await context.newPage();
    await loginUI(page, admin.email, admin.password);
    await abrir(page);

    const { data: hoje } = await supabaseAdmin.from('explicacoes').select('professor_id, hora_inicio').eq('centro_id', centroId).eq('data', HOJE);
    const nome = (id: string) => professores.find((p) => p.id === id)!.nome;
    const esperado = (hoje || [])
      .map((s) => ({ hora: s.hora_inicio.slice(0, 5), nome: nome(s.professor_id) }))
      .sort((a, b) => a.hora.localeCompare(b.hora) || a.nome.localeCompare(b.nome, 'pt'));
    expect(esperado.length).toBeGreaterThanOrEqual(4);

    const linhas = page.getByTestId('todos-hoje-linha');
    await expect(linhas).toHaveCount(esperado.length, { timeout: 15_000 });

    // O subtítulo conta o mesmo que a lista: «N hoje · M esta semana».
    const { data: semana } = await supabaseAdmin.from('explicacoes').select('id, estado').eq('centro_id', centroId).gte('data', iso(SEGUNDA)).lte('data', iso(DOMINGO));
    const nSemana = (semana || []).filter((x) => x.estado !== 'cancelada').length;
    const pl = (n: number) => (n === 1 ? 'sessão' : 'sessões');
    await expect(page.getByRole('heading', { name: 'Explicações' }).locator('xpath=following-sibling::p'))
      .toHaveText(`${esperado.length} ${pl(esperado.length)} hoje · ${nSemana} ${pl(nSemana)} esta semana`);
    for (let i = 0; i < esperado.length; i++) {
      await expect(linhas.nth(i)).toContainText(esperado[i].hora);
      await expect(linhas.nth(i).getByTestId('todos-hoje-professor')).toHaveText(esperado[i].nome);
    }

    // Abrir uma linha abre o detalhe da sessão.
    await linhas.first().click();
    await expect(page.getByText('Horas Dadas')).toBeVisible({ timeout: 10_000 });
    await context.close();
  });

  test('cartões: nº de explicações e horas da semana, e avisos já existentes (fixas por validar)', async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const page = await context.newPage();
    await loginUI(page, admin.email, admin.password);
    await abrir(page);
    await expect(page.getByTestId('cartao-professor')).toHaveCount(professores.length, { timeout: 15_000 });

    const semana = await sessoesDaSemana(SEGUNDA);
    for (const prof of professores) {
      const dele = semana.filter((s) => s.professor_id === prof.id);
      const cartao = page.locator(`[data-testid="cartao-professor"][data-professor-id="${prof.id}"]`);
      await expect(cartao.getByTestId('cartao-n')).toHaveText(String(dele.length));
      await expect(cartao.getByTestId('cartao-horas')).toHaveText(horasTexto(dele.reduce((t, s) => t + (Number(s.horas_dadas) || 0), 0)));
      if (prof === professores[2]) {
        await expect(cartao.getByTestId('cartao-aviso')).toContainText('1 fixa por validar');
      } else {
        await expect(cartao.getByTestId('cartao-aviso')).toHaveCount(0);
      }
    }
    await context.close();
  });

  test('navegação entre semanas também se aplica aos cartões', async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const page = await context.newPage();
    await loginUI(page, admin.email, admin.password);
    await abrir(page);

    const ana = professores[0];
    const cartaoAna = page.locator(`[data-testid="cartao-professor"][data-professor-id="${ana.id}"]`);
    const estaSemana = (await sessoesDaSemana(SEGUNDA)).filter((s) => s.professor_id === ana.id).length;
    await expect(cartaoAna.getByTestId('cartao-n')).toHaveText(String(estaSemana), { timeout: 15_000 });

    await page.getByRole('button', { name: 'Semana seguinte' }).click();
    const proxima = (await sessoesDaSemana(addDays(SEGUNDA, 7))).filter((s) => s.professor_id === ana.id).length;
    await expect(cartaoAna.getByTestId('cartao-n')).toHaveText(String(proxima));
    expect(proxima).not.toBe(estaSemana);
    // «Hoje» (a secção) não muda com a semana.
    await expect(page.getByTestId('todos-hoje')).toBeVisible();

    await page.getByRole('button', { name: 'Semana anterior' }).click();
    await expect(cartaoAna.getByTestId('cartao-n')).toHaveText(String(estaSemana));
    await context.close();
  });

  test('carregar num cartão abre a vista do professor; o endereço guarda a escolha e o recarregamento mantém-na', async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const page = await context.newPage();
    await loginUI(page, admin.email, admin.password);
    await abrir(page);

    const bruno = professores[1];
    await page.locator(`[data-testid="cartao-professor"][data-professor-id="${bruno.id}"]`).click();
    await expect(page).toHaveURL(new RegExp(`professor=${bruno.id}`));
    await expect(seletor(page)).toHaveValue(bruno.id);
    await expect(page.getByRole('button', { name: /marcar as de hoje como dadas/i })).toBeVisible({ timeout: 15_000 });
    await expect(page.locator('[data-sessao-linha="1"]').first()).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId('vista-todos')).toHaveCount(0);
    await capturar(page, 'pc-professor');

    await page.reload({ waitUntil: 'networkidle' });
    await expect(seletor(page)).toHaveValue(bruno.id);

    await seletor(page).selectOption('todos');
    await expect(page).toHaveURL(/professor=todos/);
    await expect(page.getByTestId('vista-todos')).toBeVisible();
    await page.reload({ waitUntil: 'networkidle' });
    await expect(seletor(page)).toHaveValue('todos');

    // Um professor que não existe cai em «Todos».
    await abrir(page, '?professor=00000000-0000-0000-0000-000000000000');
    await expect(seletor(page)).toHaveValue('todos');
    await context.close();
  });

  test('«Nova Explicação» na vista Todos pede primeiro o professor', async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const page = await context.newPage();
    await loginUI(page, admin.email, admin.password);
    await abrir(page);

    await page.getByRole('button', { name: /nova explicação/i }).click();
    const escolher = page.getByTestId('escolher-professor');
    await expect(escolher).toBeVisible();
    await expect(escolher.getByTestId('escolher-professor-opcao')).toHaveCount(professores.length);
    await capturar(page, 'pc-escolher-professor');

    await escolher.getByTestId('escolher-professor-opcao').filter({ hasText: professores[3].nome }).click();
    await expect(page.getByRole('heading', { name: 'Nova Explicação' })).toBeVisible({ timeout: 10_000 });
    await expect(page.getByTestId('escolher-professor')).toHaveCount(0);
    await context.close();
  });

  test('professor: não muda nada — sem seletor, só as suas explicações', async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const page = await context.newPage();
    const ana = professores[0];
    await loginUI(page, ana.email, ana.password);
    await abrir(page, `?professor=${professores[1].id}`);

    await expect(page.locator('select')).toHaveCount(0);
    await expect(page.getByTestId('vista-todos')).toHaveCount(0);
    await expect(page.getByRole('button', { name: /marcar as de hoje como dadas/i })).toBeVisible({ timeout: 15_000 });
    await expect(page.locator('[data-sessao-linha="1"]').first()).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText(professores[1].nome)).toHaveCount(0);
    await context.close();
  });

  test('telemóvel (400 px): vista Todos sem scroll horizontal, cartões e seletor de professor', async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 400, height: 900 } });
    const page = await context.newPage();
    await loginUI(page, admin.email, admin.password);
    await abrir(page);
    await expect(page.getByTestId('cartao-professor')).toHaveCount(professores.length, { timeout: 15_000 });
    expect(await semScrollHorizontal(page)).toBe(true);
    await capturar(page, 'tel-todos');

    await page.getByRole('button', { name: /nova explicação/i }).click();
    await expect(page.getByTestId('escolher-professor')).toBeVisible();
    expect(await semScrollHorizontal(page)).toBe(true);
    await page.screenshot({ path: CAPTURAS_DIR ? path.join(CAPTURAS_DIR, 'tel-escolher-professor.png') : undefined });
    await page.getByRole('button', { name: 'Fechar' }).click();

    await page.locator(`[data-testid="cartao-professor"][data-professor-id="${professores[0].id}"]`).click();
    await expect(page.locator('[data-sessao-linha="1"]').first()).toBeVisible({ timeout: 15_000 });
    expect(await semScrollHorizontal(page)).toBe(true);
    await capturar(page, 'tel-professor');
    await context.close();
  });
});
