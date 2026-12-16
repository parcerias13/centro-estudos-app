import { test, expect, type Browser, type Page } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import { randomInt } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import dotenv from 'dotenv';
import { gerarUsernameBase, emailFachada } from '@/lib/username';
import { getHojeLisboa, dataLisboaDe, horaLisboaDe, instanteLisboaParaUTC } from '@/lib/dataLisboa';
import { somarDias, diaSemanaDeData } from '@/lib/presencasRetro';

import { GESTAO_DIR } from './helpers/gestaoDir';
dotenv.config({ path: '.env.local' });

// Lista do Dia (~/Desktop/plano-presencas.md) — centro descartável ZZTESTE
// criado via ~/Documents/gestao-centros/novo-centro.mjs (nunca o demo, nunca o
// real "Trupe Lias"). Sessões reais via signInWithPassword / login na UI;
// a chave de serviço só é usada para provisionar e verificar, nunca para
// exercer as ações que o teste quer validar.

const BASE_URL = process.env.BASE_URL || 'http://localhost:3000';
const CHARS_PASSWORD = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';

function gerarPasswordSegura(tamanho = 14) {
  return Array.from({ length: tamanho }, () => CHARS_PASSWORD[randomInt(0, CHARS_PASSWORD.length)]).join('');
}

const supabaseAdmin = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!,
  { auth: { autoRefreshToken: false, persistSession: false } }
);
const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const SUPABASE_ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;

const SUFIXO = String(Date.now());
const NOME_ZZTESTE = `ZZTESTE PresencasRetro ${SUFIXO}`;
const ADMIN_EMAIL = `admin-presencasretro-${SUFIXO}@zzteste.invalid`;

type Conta = { id: string; email: string; password: string };
type Aluno = { id: string; nome: string; email: string; password: string };

let centroId: string;
let admin: Conta;
let professor: Conta;
let secretaria: Conta;

type Estado = Awaited<ReturnType<typeof loginUI>>;
type Linha = {
  id: string; entrada: string; saida: string | null; status: string; verified_by: string | null;
  retroativa: boolean; marcada_por: string | null; marcada_em: string | null; subject_name: string; msg_in_enviada: boolean;
};
type DiaFora = { aluno_id: string; dia: string; estado: string; valor: number };
type FeriasLinha = { aluno_id: string; dias: number; valor: number };
type ExtraLinha = { aluno_id: string; dias_fora: number | null };

let adminState: Estado;
let professorState: Estado;
let secretariaState: Estado;

const hoje = getHojeLisboa();
// Dia a corrigir: ontem; se ontem foi domingo (aluno_horarios só aceita 1-6), anteontem.
const diaRetro = diaSemanaDeData(somarDias(hoje, -1)) === 0 ? somarDias(hoje, -2) : somarDias(hoje, -1);
const semanaRetro = diaSemanaDeData(diaRetro);
const outroDia = semanaRetro === 1 ? 2 : 1;
const [anoRetro, mesRetro] = diaRetro.split('-').map(Number);

const alunos: Record<string, Aluno> = {};

const limpeza: Array<() => unknown> = [];

async function criarStaff(papel: string): Promise<Conta> {
  const email = `presencasretro-${papel}-${SUFIXO}@zzteste.invalid`;
  const password = gerarPasswordSegura();
  const { data, error } = await supabaseAdmin.auth.admin.createUser({ email, password, email_confirm: true });
  if (error) throw new Error(`criar ${papel}: ${error.message}`);
  const id = data.user.id;
  const { error: metaError } = await supabaseAdmin.auth.admin.updateUserById(id, { app_metadata: { role: papel, centro_id: centroId } });
  if (metaError) throw new Error(metaError.message);
  const { error: staffError } = await supabaseAdmin.from('staff').insert({ id, email, name: `Staff ${papel} ${SUFIXO}`, role: papel, centro_id: centroId });
  if (staffError) throw new Error(`staff ${papel}: ${staffError.message}`);
  return { id, email, password };
}

async function criarAluno(nomeCurto: string, opts: { horarios?: number[]; telefone?: string | null } = {}): Promise<Aluno> {
  // gerarUsernameBase só usa a 1ª e a última palavra do nome — "Aluno X
  // <sufixo>" colidia sempre em "aluno.<sufixo>" para todos os alunos do
  // teste. Pondo o nome curto primeiro garante um username distinto por aluno.
  const nome = `${nomeCurto} ZZTESTE${SUFIXO}`;
  const username = gerarUsernameBase(nome);
  const email = emailFachada(username);
  const password = gerarPasswordSegura();
  const { data: authData, error: authError } = await supabaseAdmin.auth.admin.createUser({ email, password, email_confirm: true });
  if (authError) throw new Error(`criar aluno ${nome}: ${authError.message}`);
  const id = authData.user.id;
  const { error: metaError } = await supabaseAdmin.auth.admin.updateUserById(id, { app_metadata: { centro_id: centroId } });
  if (metaError) throw new Error(metaError.message);
  const { error: dbError } = await supabaseAdmin.from('alunos').insert({
    id, nome, email, ano_escolar: 8, centro_id: centroId, sala_estudo: true,
    telefone_encarregado: opts.telefone === undefined ? '912345678' : opts.telefone,
  });
  if (dbError) throw new Error(`alunos ${nome}: ${dbError.message}`);
  if (opts.horarios && opts.horarios.length > 0) {
    const { error: horarioError } = await supabaseAdmin
      .from('aluno_horarios')
      .insert(opts.horarios.map((d) => ({ aluno_id: id, dia_semana: d, centro_id: centroId })));
    if (horarioError) throw new Error(`aluno_horarios ${nome}: ${horarioError.message}`);
  }
  return { id, nome, email, password };
}

async function loginUI(browser: Browser, identificador: string, password: string, destino: string) {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(`${BASE_URL}/login`);
  await page.locator('input[name="identificador"]').fill(identificador);
  await page.locator('input[type="password"]').fill(password);
  await page.getByRole('button', { name: /entrar/i }).click();
  await expect(page).toHaveURL(`${BASE_URL}${destino}`, { timeout: 15_000 });
  const storageState = await context.storageState();
  await context.close();
  return storageState;
}


async function clienteComo(c: Conta) {
  const cliente = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { auth: { autoRefreshToken: false, persistSession: false } });
  const { error } = await cliente.auth.signInWithPassword({ email: c.email, password: c.password });
  if (error) throw new Error(`login ${c.email}: ${error.message}`);
  return cliente;
}

function linhaDoAluno(page: Page, nome: string) {
  return page.locator('div[role="button"]', { hasText: nome }).first();
}

async function abrirDiaRetro(page: Page, dia = diaRetro) {
  await page.goto(`${BASE_URL}/admin`, { waitUntil: 'networkidle' });
  await expect(page.getByTestId('lista-dia-seletor')).toBeVisible({ timeout: 15_000 });
  await page.getByTestId('lista-dia-seletor').fill(dia);
  await expect(page.getByTestId('faixa-retro')).toBeVisible({ timeout: 10_000 });
}

async function linhasDoAlunoNoDia(alunoId: string, dia = diaRetro) {
  const { data } = await supabaseAdmin.from('diario_bordo').select('*').eq('aluno_id', alunoId);
  return ((data || []) as Linha[]).filter((d) => dataLisboaDe(d.entrada) === dia);
}

function instante(dia: string, hora: string) {
  return instanteLisboaParaUTC(dia, hora);
}

test.describe.configure({ mode: 'serial' });

test.describe('Presenças retroativas da Lista do Dia — centro descartável ZZTESTE', () => {
  test.beforeAll(async () => {
    const saida = execFileSync(
      'node',
      ['novo-centro.mjs', '--nome', NOME_ZZTESTE, '--admin-email', ADMIN_EMAIL, '--admin-nome', 'Admin ZZTESTE PresencasRetro'],
      { cwd: GESTAO_DIR, encoding: 'utf8' }
    );
    const m = saida.match(/centro_id = ([0-9a-f-]+)/);
    if (!m) throw new Error('novo-centro.mjs não devolveu centro_id: ' + saida);
    centroId = m[1];

    const { data: staffAdmin, error: staffAdminError } = await supabaseAdmin
      .from('staff').select('id').eq('centro_id', centroId).eq('role', 'admin').single();
    if (staffAdminError || !staffAdmin) throw new Error('não encontrei o staff admin do novo-centro.mjs');
    const passwordAdmin = gerarPasswordSegura();
    const { error: resetError } = await supabaseAdmin.auth.admin.updateUserById(staffAdmin.id, { password: passwordAdmin });
    if (resetError) throw new Error(resetError.message);
    admin = { id: staffAdmin.id, email: ADMIN_EMAIL, password: passwordAdmin };

    professor = await criarStaff('professor');
    secretaria = await criarStaff('secretaria');

    const { error: configError } = await supabaseAdmin
      .from('config_centro')
      .update({ modo_presencas: 'lista_dia', valor_dia_fora_horario: 10 })
      .eq('id', centroId);
    if (configError) throw new Error(`config_centro: ${configError.message}`);

    for (const nome of ['UiAdmin', 'UiHoras', 'UiProf', 'UiSec', 'UiDesfazer', 'SemSaida', 'Servidor', 'Duplicado', 'Fronteira', 'Checkout']) {
      alunos[nome] = await criarAluno(nome, { horarios: [semanaRetro] });
    }
    alunos.foraLista = await criarAluno('ForaLista', { horarios: [] });
    alunos.foraHorario = await criarAluno('ForaHorario', { horarios: [outroDia] });
    alunos.ferias = await criarAluno('Ferias', { horarios: [outroDia] });
    alunos.hoje = await criarAluno('Hoje', { horarios: [semanaRetro] });
  });

  test.afterAll(async () => {
    for (const passo of [...limpeza].reverse()) {
      try { await Promise.resolve(passo()); } catch { /* best-effort */ }
    }
    if (centroId) {
      await supabaseAdmin.from('periodos_ferias').delete().eq('centro_id', centroId);
      execFileSync('node', ['apagar-centro.mjs', centroId, '--confirmo-apagar', NOME_ZZTESTE], { cwd: GESTAO_DIR, encoding: 'utf8' });
    }
    const { data: resto } = await supabaseAdmin.from('config_centro').select('id').eq('id', centroId);
    expect(resto ?? []).toHaveLength(0);
  });

  test('sessões reais de admin, professor e secretaria', async ({ browser }) => {
    adminState = await loginUI(browser, admin.email, admin.password, '/admin');
    professorState = await loginUI(browser, professor.email, professor.password, '/admin');
    secretariaState = await loginUI(browser, secretaria.email, secretaria.password, '/admin');
    expect(adminState).toBeTruthy();
  });

  test('abre sempre em hoje: sem faixa, seletor limitado a hoje−7…hoje, WhatsApp visível', async ({ browser }) => {
    const context = await browser.newContext({ storageState: adminState });
    const page = await context.newPage();
    await page.goto(`${BASE_URL}/admin`, { waitUntil: 'networkidle' });
    const seletor = page.getByTestId('lista-dia-seletor');
    await expect(seletor).toBeVisible({ timeout: 15_000 });
    await expect(seletor).toHaveValue(hoje.split('-').reverse().join('/'));
    await expect(seletor).toHaveAttribute('max', hoje);
    await expect(seletor).toHaveAttribute('min', somarDias(hoje, -7));
    await expect(page.getByTestId('faixa-retro')).toHaveCount(0);
    await expect(page.getByText(/^\d+ esperados hoje$/i)).toBeVisible();
    await expect(page.getByRole('switch', { name: /abrir o whatsapp ao tocar/i })).toBeVisible();

    // Escolher um dia anterior e recarregar: volta a abrir em hoje.
    await seletor.fill(diaRetro);
    await expect(page.getByTestId('faixa-retro')).toBeVisible();
    await page.reload({ waitUntil: 'networkidle' });
    await expect(page.getByTestId('lista-dia-seletor')).toHaveValue(hoje.split('-').reverse().join('/'));
    await expect(page.getByTestId('faixa-retro')).toHaveCount(0);
    await context.close();
  });

  test('dias fora do intervalo são recusados no ecrã e "Voltar a hoje" repõe hoje', async ({ browser }) => {
    const context = await browser.newContext({ storageState: adminState });
    const page = await context.newPage();
    await page.goto(`${BASE_URL}/admin`, { waitUntil: 'networkidle' });
    const seletor = page.getByTestId('lista-dia-seletor');
    await expect(seletor).toBeVisible({ timeout: 15_000 });
    await seletor.fill(somarDias(hoje, -8));
    await expect(page.getByText(/últimos 7 dias/i)).toBeVisible({ timeout: 10_000 });
    await expect(page.getByTestId('faixa-retro')).toHaveCount(0);
    await expect(seletor).toHaveValue(hoje.split('-').reverse().join('/'));

    await seletor.fill(somarDias(hoje, -7));
    await expect(page.getByTestId('faixa-retro')).toBeVisible();
    await page.getByTestId('lista-dia-voltar-hoje').click();
    await expect(page.getByTestId('faixa-retro')).toHaveCount(0);
    await expect(seletor).toHaveValue(hoje.split('-').reverse().join('/'));
    await context.close();
  });

  test('admin marca "veio": entrada 14:30 e saída 16:30 do dia, autoria carimbada, hoje intocado', async ({ browser }) => {
    const context = await browser.newContext({ storageState: adminState });
    const page = await context.newPage();
    await abrirDiaRetro(page);
    await expect(page.getByTestId('faixa-retro')).toContainText(/não é hoje/i);
    await expect(page.getByRole('switch', { name: /abrir o whatsapp ao tocar/i })).toHaveCount(0);

    const linha = linhaDoAluno(page, alunos.UiAdmin.nome);
    await expect(linha).toContainText(/faltou/i, { timeout: 15_000 });
    await expect(linha.getByRole('button', { name: /msg in/i })).toHaveCount(0);
    await linha.click();
    await expect(linha).toContainText(/veio/i, { timeout: 15_000 });
    await expect(linha.getByTestId('marca-retroativa')).toContainText(/marcada depois do dia/i, { timeout: 10_000 });

    const linhas = await linhasDoAlunoNoDia(alunos.UiAdmin.id);
    expect(linhas).toHaveLength(1);
    const l = linhas[0];
    expect(horaLisboaDe(l.entrada)).toBe('14:30');
    expect(horaLisboaDe(l.saida!)).toBe('16:30');
    expect(dataLisboaDe(l.saida!)).toBe(diaRetro);
    expect(l.status).toBe('validado');
    expect(l.verified_by).toBe(admin.id);
    expect(l.retroativa).toBe(true);
    expect(l.marcada_por).toBe(admin.id);
    expect(l.marcada_em).not.toBeNull();
    expect(l.subject_name).toBe('Estudo autónomo');
    expect(l.msg_in_enviada).toBe(false);
    // Um segundo toque numa linha já marcada não cria nada.
    await linha.click();
    await page.waitForTimeout(800);
    expect(await linhasDoAlunoNoDia(alunos.UiAdmin.id)).toHaveLength(1);
    // Nada em hoje.
    expect(await linhasDoAlunoNoDia(alunos.UiAdmin.id, hoje)).toHaveLength(0);
    await context.close();
  });

  test('horas editáveis no ecrã: 15:00–17:15 gravadas; horas inválidas não gravam', async ({ browser }) => {
    const context = await browser.newContext({ storageState: adminState });
    const page = await context.newPage();
    await abrirDiaRetro(page);
    await page.getByTestId('retro-hora-entrada').fill('15:00');
    await page.getByTestId('retro-hora-saida').fill('14:00');
    const linha = linhaDoAluno(page, alunos.UiHoras.nome);
    await linha.click();
    await expect(page.getByText(/saída tem de ser depois/i)).toBeVisible({ timeout: 10_000 });
    expect(await linhasDoAlunoNoDia(alunos.UiHoras.id)).toHaveLength(0);

    await page.getByTestId('retro-hora-saida').fill('17:15');
    await linha.click();
    await expect(linha).toContainText(/veio/i, { timeout: 15_000 });
    const [l] = await linhasDoAlunoNoDia(alunos.UiHoras.id);
    expect(horaLisboaDe(l.entrada)).toBe('15:00');
    expect(horaLisboaDe(l.saida!)).toBe('17:15');
    await context.close();
  });

  test('professor e secretaria também marcam; "aluno fora da lista" grava no dia escolhido', async ({ browser }) => {
    test.setTimeout(90_000); // três sessões de browser em sequência: sob contenção passa os 30 s por omissão
    for (const [state, aluno, conta] of [[professorState, alunos.UiProf, professor], [secretariaState, alunos.UiSec, secretaria]] as const) {
      const context = await browser.newContext({ storageState: state });
      const page = await context.newPage();
      await abrirDiaRetro(page);
      const linha = linhaDoAluno(page, aluno.nome);
      await linha.click();
      await expect(linha).toContainText(/veio/i, { timeout: 15_000 });
      const [l] = await linhasDoAlunoNoDia(aluno.id);
      expect(l.marcada_por).toBe(conta.id);
      expect(l.retroativa).toBe(true);
      await context.close();
    }

    const context = await browser.newContext({ storageState: adminState });
    const page = await context.newPage();
    await abrirDiaRetro(page);
    await page.getByRole('button', { name: /aluno fora da lista/i }).click();
    await page.getByPlaceholder(/procurar aluno/i).fill(alunos.foraLista.nome.split(' ')[0]);
    await page.locator('div', { hasText: alunos.foraLista.nome }).getByRole('button', { name: /adicionar/i }).last().click();
    await expect(page.getByText(/presença de .* marcada/i)).toBeVisible({ timeout: 10_000 });
    const linhas = await linhasDoAlunoNoDia(alunos.foraLista.id);
    expect(linhas).toHaveLength(1);
    expect(linhas[0].retroativa).toBe(true);
    expect(await linhasDoAlunoNoDia(alunos.foraLista.id, hoje)).toHaveLength(0);
    await context.close();
  });

  test('Desfazer num dia anterior apaga a marca (nunca fica aberta)', async ({ browser }) => {
    const { error } = await supabaseAdmin.from('diario_bordo').insert({
      aluno_id: alunos.UiDesfazer.id, centro_id: centroId, status: 'validado', subject_name: 'Estudo autónomo',
      entrada: instante(diaRetro, '14:30'), saida: instante(diaRetro, '16:30'),
      verified_at: new Date().toISOString(), verified_by: admin.id,
    });
    expect(error).toBeNull();
    const context = await browser.newContext({ storageState: adminState });
    const page = await context.newPage();
    await abrirDiaRetro(page);
    const linha = linhaDoAluno(page, alunos.UiDesfazer.nome);
    await expect(linha).toContainText(/veio/i, { timeout: 15_000 });
    await linha.getByRole('button', { name: /desfazer/i }).click();
    await expect(linha).toContainText(/faltou/i, { timeout: 15_000 });
    expect(await linhasDoAlunoNoDia(alunos.UiDesfazer.id)).toHaveLength(0);
    await context.close();
  });

  test('linha desse dia sem saída: "Fechar sessão" fecha com a hora escolhida (sem Dar saída agora)', async ({ browser }) => {
    const { data: seed, error } = await supabaseAdmin.from('diario_bordo').insert({
      aluno_id: alunos.SemSaida.id, centro_id: centroId, status: 'validado',
      entrada: instante(diaRetro, '14:30'),
    }).select('id').single();
    expect(error).toBeNull();
    const context = await browser.newContext({ storageState: adminState });
    const page = await context.newPage();
    await abrirDiaRetro(page);
    const linha = linhaDoAluno(page, alunos.SemSaida.nome);
    await expect(linha).toContainText(/sem saída/i, { timeout: 15_000 });
    await linha.click(); // não faz nada: nunca "dar saída" com a hora de agora
    await page.waitForTimeout(600);
    const { data: antes } = await supabaseAdmin.from('diario_bordo').select('saida').eq('id', seed!.id).single();
    expect(antes!.saida).toBeNull();
    await linha.getByRole('button', { name: /fechar sessão/i }).click();
    await page.locator('input[type="time"]').last().fill('17:00');
    await page.getByRole('button', { name: /confirmar/i }).click();
    await expect(page.getByText(/sessão fechada/i)).toBeVisible({ timeout: 10_000 });
    const { data: depois } = await supabaseAdmin.from('diario_bordo').select('saida').eq('id', seed!.id).single();
    expect(horaLisboaDe(depois!.saida)).toBe('17:00');
    expect(dataLisboaDe(depois!.saida)).toBe(diaRetro);
    await context.close();
  });

  test('SERVIDOR (gatilho): futuro, hoje−8, sem saída, saída noutro dia e duplicado são recusados; hoje−7 passa', async () => {
    const prof = await clienteComo(professor);
    const base = { aluno_id: alunos.Servidor.id, centro_id: centroId, status: 'validado', subject_name: 'Estudo autónomo' };
    const ins = (dia: string, h1: string | null, h2: string | null, extra: object = {}, aluno = base) =>
      prof.from('diario_bordo').insert({ ...aluno, entrada: instante(dia, h1 ?? '14:30'), ...(h2 ? { saida: instante(dia, h2) } : {}), ...extra }).select('*');

    const futuro = await ins(somarDias(hoje, 1), '14:30', '16:30');
    expect(futuro.error?.message).toMatch(/futuro/i);
    const velho = await ins(somarDias(hoje, -8), '14:30', '16:30');
    expect(velho.error?.message).toMatch(/últimos 7 dias/i);
    const semSaida = await ins(diaRetro, '14:30', null);
    expect(semSaida.error?.message).toMatch(/hora de saída/i);
    const saidaOutroDia = await prof.from('diario_bordo').insert({ ...base, entrada: instante(diaRetro, '14:30'), saida: instante(hoje, '16:30') }).select('*');
    expect(saidaOutroDia.error?.message).toMatch(/hora de saída/i);
    const saidaAntes = await ins(diaRetro, '16:30', '14:30');
    expect(saidaAntes.error).not.toBeNull();
    expect(await linhasDoAlunoNoDia(alunos.Servidor.id)).toHaveLength(0);

    // Autoria forjada é ignorada: o servidor carimba quem fez e quando.
    const forjada = await ins(diaRetro, '14:30', '16:30', { retroativa: false, marcada_por: admin.id, marcada_em: '2020-01-01T00:00:00Z' });
    expect(forjada.error).toBeNull();
    expect(forjada.data![0].retroativa).toBe(true);
    expect(forjada.data![0].marcada_por).toBe(professor.id);
    expect(new Date(forjada.data![0].marcada_em).getFullYear()).toBeGreaterThan(2024);

    // Duplicado no mesmo dia.
    const duplicado = await ins(diaRetro, '15:00', '17:00');
    expect(duplicado.error?.message).toMatch(/já tem presença/i);

    // A autoria não se altera depois.
    await prof.from('diario_bordo').update({ retroativa: false, marcada_por: admin.id }).eq('id', forjada.data![0].id);
    const [depois] = await linhasDoAlunoNoDia(alunos.Servidor.id);
    expect(depois.retroativa).toBe(true);
    expect(depois.marcada_por).toBe(professor.id);

    // Fronteira: hoje−7 passa.
    const lim = await ins(somarDias(hoje, -7), '14:30', '16:30', {}, { ...base, aluno_id: alunos.Fronteira.id });
    expect(lim.error).toBeNull();
    expect(lim.data![0].retroativa).toBe(true);

    // Hoje continua a ser um registo normal (não retroativo), mesmo com a autoria enviada.
    const normal = await prof.from('diario_bordo').insert({ ...base, aluno_id: alunos.hoje.id, entrada: new Date().toISOString(), status: 'validado', marcada_por: admin.id }).select('*');
    expect(normal.error).toBeNull();
    expect(normal.data![0].retroativa).toBe(false);
    expect(normal.data![0].marcada_por).toBeNull();
    await supabaseAdmin.from('diario_bordo').delete().eq('id', normal.data![0].id);
  });

  test('ALUNO: não consegue criar presença retroativa nem forjar autoria', async () => {
    const aluno = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { auth: { autoRefreshToken: false, persistSession: false } });
    const { error: loginError } = await aluno.auth.signInWithPassword({ email: alunos.Duplicado.email, password: alunos.Duplicado.password });
    expect(loginError).toBeNull();
    const r = await aluno.from('diario_bordo').insert({
      aluno_id: alunos.Duplicado.id, centro_id: centroId, entrada: instante(diaRetro, '14:30'), saida: instante(diaRetro, '16:30'),
      retroativa: true, marcada_por: admin.id,
    }).select('*').single();
    expect(r.error).toBeNull();
    expect(r.data!.retroativa).toBe(false);
    expect(r.data!.marcada_por).toBeNull();
    expect(r.data!.saida).toBeNull();
    expect(dataLisboaDe(r.data!.entrada)).toBe(hoje);
    await supabaseAdmin.from('diario_bordo').delete().eq('id', r.data!.id);
  });

  test('"Saída de todos os alunos" não toca nas presenças retroativas', async () => {
    const { data: ant } = await supabaseAdmin.from('diario_bordo').select('id, saida').eq('centro_id', centroId).eq('retroativa', true);
    expect((ant || []).length).toBeGreaterThan(0);
    const adminCliente = await clienteComo(admin);
    const { error } = await adminCliente.rpc('saida_todos_alunos');
    expect(error).toBeNull();
    const { data: dep } = await supabaseAdmin.from('diario_bordo').select('id, saida').eq('centro_id', centroId).eq('retroativa', true);
    const porId = new Map(((dep || []) as Linha[]).map((d) => [d.id, d.saida]));
    for (const a of ant || []) {
      expect(new Date(porId.get(a.id) as string).toISOString()).toBe(new Date(a.saida).toISOString());
    }
  });

  test('DINHEIRO: retroativa fora do horário fica pendente; em férias passa a contar (valor muda sozinho)', async ({ browser }) => {
    const prof = await clienteComo(professor);
    const adminCliente = await clienteComo(admin);

    // Fora do horário: o aluno só vem ao "outroDia"; a presença é no dia retroativo.
    const fora = await prof.from('diario_bordo').insert({
      aluno_id: alunos.foraHorario.id, centro_id: centroId, status: 'validado', subject_name: 'Estudo autónomo',
      entrada: instante(diaRetro, '14:30'), saida: instante(diaRetro, '16:30'),
    });
    expect(fora.error).toBeNull();
    const { data: dias, error: erroDias } = await adminCliente.rpc('dias_fora_horario_mes', { p_ano: anoRetro, p_mes: mesRetro });
    expect(erroDias).toBeNull();
    const dia = ((dias || []) as DiaFora[]).find((d) => d.aluno_id === alunos.foraHorario.id && d.dia === diaRetro);
    expect(dia?.estado).toBe('pendente');
    expect(Number(dia?.valor)).toBe(10);
    const { data: extras } = await adminCliente.rpc('extras_do_mes', { p_ano: anoRetro, p_mes: mesRetro });
    expect(((extras || []) as ExtraLinha[]).find((e) => e.aluno_id === alunos.foraHorario.id)?.dias_fora ?? 0).toBeFalsy(); // pendente não cobra

    // No ecrã desse dia a linha mostra o selo "Fora do horário".
    const context = await browser.newContext({ storageState: adminState });
    const page = await context.newPage();
    await abrirDiaRetro(page);
    await expect(linhaDoAluno(page, alunos.foraHorario.nome)).toContainText(/fora do horário/i, { timeout: 15_000 });
    await context.close();

    // Férias: um período a cobrir o dia + preço por dia → dias=1, valor=5, sem passo de decisão.
    const { error: erroPeriodo } = await supabaseAdmin.from('periodos_ferias').insert({ centro_id: centroId, nome: `Ferias ${SUFIXO}`, inicio: diaRetro, fim: diaRetro });
    expect(erroPeriodo).toBeNull();
    await supabaseAdmin.from('config_centro').update({ ferias_preco_dia: 5 }).eq('id', centroId);
    const antes = await adminCliente.rpc('ferias_mes_centro', { p_ano: anoRetro, p_mes: mesRetro });
    expect(((antes.data || []) as FeriasLinha[]).find((f) => f.aluno_id === alunos.ferias.id)).toBeUndefined();
    const f = await prof.from('diario_bordo').insert({
      aluno_id: alunos.ferias.id, centro_id: centroId, status: 'validado', subject_name: 'Estudo autónomo',
      entrada: instante(diaRetro, '14:30'), saida: instante(diaRetro, '16:30'),
    });
    expect(f.error).toBeNull();
    const depois = await adminCliente.rpc('ferias_mes_centro', { p_ano: anoRetro, p_mes: mesRetro });
    const linhaFerias = ((depois.data || []) as FeriasLinha[]).find((x) => x.aluno_id === alunos.ferias.id);
    expect(linhaFerias?.dias).toBe(1);
    expect(Number(linhaFerias?.valor)).toBe(5);
  });

  test('MOBILE 390 px: a vista retroativa não tem scroll horizontal e os campos têm 44 px', async ({ browser }) => {
    const context = await browser.newContext({ storageState: adminState, viewport: { width: 390, height: 844 } });
    const page = await context.newPage();
    await abrirDiaRetro(page);
    const semScroll = await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
    expect(semScroll).toBe(true);
    for (const id of ['lista-dia-seletor', 'retro-hora-entrada', 'retro-hora-saida', 'lista-dia-voltar-hoje']) {
      const caixa = await page.getByTestId(id).boundingBox();
      expect(caixa!.x + caixa!.width).toBeLessThanOrEqual(390);
    }
    expect((await page.getByTestId('lista-dia-voltar-hoje').boundingBox())!.height).toBeGreaterThanOrEqual(44);
    expect((await page.getByTestId('retro-hora-entrada').boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await context.close();
  });
});
