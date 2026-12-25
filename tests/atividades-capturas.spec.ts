import './helpers/carregarEnv';
import { test, expect, type Page } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import { randomInt } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { mkdirSync } from 'node:fs';
import { definirFaturacaoAluno } from './helpers/alunosFaturacao';
import { GESTAO_DIR } from './helpers/gestaoDir';

// Capturas dos ecrãs novos das atividades extra, a 1280 e 400 px. Só corre com
// CAPTURAS_DIR definido (não faz parte da bateria). Centro descartável ZZTESTE
// com dados de exemplo (novo-centro.mjs / apagar-centro.mjs), nunca o Trupe Lias.

const BASE_URL = process.env.BASE_URL || 'http://localhost:3000';
const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const CAPTURAS_DIR = process.env.CAPTURAS_DIR;
const CHARS_PASSWORD = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
const gerarPasswordSegura = (n = 14) => Array.from({ length: n }, () => CHARS_PASSWORD[randomInt(0, CHARS_PASSWORD.length)]).join('');

const supabaseAdmin = createClient(SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { autoRefreshToken: false, persistSession: false } });

function hojeLisboaISO(): string {
  const partes = new Intl.DateTimeFormat('en-US', { timeZone: 'Europe/Lisbon', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
  const o = (t: string) => partes.find((p) => p.type === t)?.value ?? '';
  return `${o('year')}-${o('month')}-${o('day')}`;
}
const somarDias = (iso: string, n: number) => { const [a, m, d] = iso.split('-').map(Number); return new Date(Date.UTC(a, m - 1, d + n)).toISOString().slice(0, 10); };
const HOJE = hojeLisboaISO();
const [ANO, MES] = HOJE.split('-').map(Number);
const PRIMEIRO = `${ANO}-${String(MES).padStart(2, '0')}-01`;
const SUFIXO = String(Date.now());
const NOME_ZZTESTE = `ZZTESTE AtividadesCapturas ${SUFIXO}`;
const ADMIN_EMAIL = `admin-ativcap-${SUFIXO}@zzteste.invalid`;
const NOMES = ['Maria Santos', 'João Ferreira', 'Inês Carvalho', 'Tiago Almeida', 'Beatriz Lopes', 'Rafael Costa', 'Sofia Martins', 'Diogo Pereira'];

type Conta = { email: string; password: string; id: string; nome: string };
let centroId: string;
let admin: Conta; let prof: Conta; let sec: Conta;
let alunos: Conta[] = [];
let idCinema = ''; let idRascunho = ''; let idHoje = ''; let idFabrica = '';

async function criarUtilizador(email: string, password: string, meta: Record<string, unknown>) {
  const { data, error } = await supabaseAdmin.auth.admin.createUser({ email, password, email_confirm: true });
  if (error) throw new Error(error.message);
  await supabaseAdmin.auth.admin.updateUserById(data.user.id, { app_metadata: meta });
  return data.user.id;
}
async function criarStaff(papel: string, nome: string): Promise<Conta> {
  const email = `${papel}-ativcap-${SUFIXO}@zzteste.invalid`; const password = gerarPasswordSegura();
  const id = await criarUtilizador(email, password, { role: papel, centro_id: centroId });
  const { error } = await supabaseAdmin.from('staff').insert({ id, email, name: nome, role: papel, centro_id: centroId });
  if (error) throw new Error(error.message);
  return { email, password, id, nome };
}
async function criarAluno(i: number, nome: string, ano: number): Promise<Conta> {
  const email = `aluno${i}-ativcap-${SUFIXO}@zzteste.invalid`; const password = gerarPasswordSegura();
  const id = await criarUtilizador(email, password, { centro_id: centroId });
  const { error } = await supabaseAdmin.from('alunos').insert({ id, nome, email, email_encarregado: `enc-${email}`, data_nascimento: '2012-01-01', ano_escolar: ano, centro_id: centroId, ativo: true, sala_estudo: false, faz_explicacoes: true });
  if (error) throw new Error(error.message);
  await definirFaturacaoAluno(supabaseAdmin, id, centroId, { mensalidadeBase: 0 });
  const { error: ce } = await supabaseAdmin.rpc('definir_codigo_encarregado', { p_aluno_id: id, p_codigo: '1234' });
  if (ce) throw new Error(ce.message);
  return { email, password, id, nome };
}
async function atividade(o: { nome: string; dia: string; prazo: string; estado: string; preco: number; vagas?: number; saida?: string; regresso?: string; local: string; nota?: string }) {
  const { data, error } = await supabaseAdmin.from('atividades').insert({
    centro_id: centroId, nome: o.nome, dia: o.dia, hora_saida: o.saida ?? '14:00', hora_regresso: o.regresso ?? '17:30', local: o.local,
    preco: o.preco, vagas: o.vagas ?? null, anos: [5, 6, 7, 8, 9], prazo: o.prazo, nota: o.nota ?? null,
  }).select('id').single();
  if (error || !data) throw new Error(error?.message);
  if (o.estado !== 'rascunho') await supabaseAdmin.from('atividades').update({ estado: o.estado, convite_enviado_em: new Date().toISOString() }).eq('id', data.id);
  return data.id as string;
}
async function insc(atividadeId: string, a: Conta, estado: string, preco: number | null, extra: Record<string, unknown> = {}) {
  const base: Record<string, unknown> = { centro_id: centroId, atividade_id: atividadeId, aluno_id: a.id, estado };
  if (['inscrito', 'cancelado_tarde'].includes(estado)) Object.assign(base, {
    preco_aplicado: preco, respondido_em: new Date().toISOString(), autorizacao_nome: `Encarregado de ${a.nome.split(' ')[0]}`,
    autorizacao_origem: 'familia', autorizacao_em: new Date().toISOString(), autorizacao_texto: 'Texto de exemplo.',
  });
  const { error } = await supabaseAdmin.from('atividades_inscricoes').insert({ ...base, ...extra });
  if (error) throw new Error(error.message);
}
async function login(p: Page, c: Conta) {
  await p.goto(`${BASE_URL}/login`, { waitUntil: 'networkidle' });
  await p.fill('input[name="identificador"]', c.email); await p.fill('input[type="password"]', c.password);
  await p.click('button[type="submit"]');
  await p.waitForFunction(() => !location.pathname.startsWith('/login'), { timeout: 20_000 }).catch(() => {});
}
async function capturar(p: Page, nome: string) {
  mkdirSync(CAPTURAS_DIR!, { recursive: true });
  for (const [w, h, tag] of [[1280, 900, '1280'], [400, 860, '400']] as const) {
    await p.setViewportSize({ width: w, height: h });
    await p.waitForTimeout(500);
    await p.screenshot({ path: path.join(CAPTURAS_DIR!, `${nome}-${tag}.png`), fullPage: true });
  }
  await p.setViewportSize({ width: 1280, height: 900 });
}

test.describe.configure({ mode: 'serial' });
test.describe('Atividades — capturas (ZZTESTE)', () => {
  test.skip(!CAPTURAS_DIR, 'Sem CAPTURAS_DIR: as capturas não fazem parte da bateria.');

  test.beforeAll(async () => {
    test.setTimeout(180_000);
    const saida = execFileSync('node', ['novo-centro.mjs', '--nome', NOME_ZZTESTE, '--admin-email', ADMIN_EMAIL, '--admin-nome', 'Direção ZZTESTE'], { cwd: GESTAO_DIR, encoding: 'utf8' });
    centroId = saida.match(/centro_id = ([0-9a-f-]+)/)![1];
    const { data: sa } = await supabaseAdmin.from('staff').select('id').eq('centro_id', centroId).eq('role', 'admin').single();
    const pw = gerarPasswordSegura();
    await supabaseAdmin.auth.admin.updateUserById(sa!.id, { password: pw });
    admin = { email: ADMIN_EMAIL, password: pw, id: sa!.id, nome: 'Direção' };
    prof = await criarStaff('professor', 'Professora Helena');
    sec = await criarStaff('secretaria', 'Secretaria Rita');
    for (let i = 0; i < NOMES.length; i++) alunos.push(await criarAluno(i, NOMES[i], 5 + (i % 5)));

    idCinema = await atividade({ nome: 'Ida ao cinema', dia: somarDias(HOJE, 10), prazo: somarDias(HOJE, 5), estado: 'convite_enviado', preco: 8, vagas: 12, local: 'Cinemas NOS, Centro Comercial', nota: 'Levar casaco e lanche. O filme é «Zootrópolis 2».' });
    await insc(idCinema, alunos[0], 'pendente', null);
    await insc(idCinema, alunos[1], 'inscrito', 8);
    await insc(idCinema, alunos[2], 'inscrito', 8, { autorizacao_origem: 'papel', autorizacao_nome: 'Ana Carvalho' });
    await insc(idCinema, alunos[3], 'inscrito', 8);
    await insc(idCinema, alunos[4], 'pendente', null);
    await insc(idCinema, alunos[5], 'nao_vai', null);
    idRascunho = await atividade({ nome: 'Visita ao Museu da Eletricidade', dia: somarDias(HOJE, 25), prazo: somarDias(HOJE, 18), estado: 'rascunho', preco: 6.5, local: 'Museu da Eletricidade, Lisboa' });
    await atividade({ nome: 'Jardim Zoológico', dia: somarDias(HOJE, -20), prazo: somarDias(HOJE, -27), estado: 'realizada', preco: 12, local: 'Jardim Zoológico de Lisboa' });
    idHoje = await atividade({ nome: 'Passeio de fim de ano', dia: HOJE, prazo: HOJE, estado: 'convite_enviado', preco: 4, saida: '09:30', regresso: '12:30', local: 'Parque da Cidade' });
    await insc(idHoje, alunos[1], 'inscrito', 4, { saiu_em: new Date().toISOString() });
    await insc(idHoje, alunos[2], 'inscrito', 4);
    await insc(idHoje, alunos[3], 'inscrito', 4);
    idFabrica = await atividade({ nome: 'Visita à fábrica de chocolate', dia: somarDias(HOJE, 20), prazo: somarDias(HOJE, 14), estado: 'convite_enviado', preco: 5, local: 'Fábrica de Chocolate, Óbidos' });
    await insc(idFabrica, alunos[0], 'inscrito', 5);
    // Resumo do mês da Maria: mensalidade + lanche + atividade cobrada (dia 1)
    const idMes = await atividade({ nome: 'Museu do Brinquedo', dia: PRIMEIRO, prazo: PRIMEIRO, estado: 'realizada', preco: 8, local: 'Museu do Brinquedo' });
    await insc(idMes, alunos[0], 'inscrito', 8);
    await supabaseAdmin.from('mensalidades').insert({ centro_id: centroId, aluno_id: alunos[0].id, ano: ANO, mes: MES, valor_esperado: 55, pago: false });
    const { data: sv } = await supabaseAdmin.from('servicos').insert({ nome: 'Lanche', preco: 1.2, centro_id: centroId }).select('id').single();
    await supabaseAdmin.from('consumos_diarios').insert({ aluno_id: alunos[0].id, servico_id: sv!.id, data_consumo: HOJE, preco_aplicado: 1.2, centro_id: centroId });
  });

  test.afterAll(async () => {
    test.setTimeout(120_000);
    await supabaseAdmin.from('atividades').delete().eq('centro_id', centroId);
    execFileSync('node', ['apagar-centro.mjs', centroId, '--confirmo-apagar', NOME_ZZTESTE], { cwd: GESTAO_DIR, encoding: 'utf8' });
    const { data: resto } = await supabaseAdmin.from('config_centro').select('id').eq('id', centroId);
    expect(resto ?? []).toHaveLength(0);
  });

  test('direção: lista, formulário, página da atividade, inscrever, menu, Hoje, Pagamentos', async ({ page }) => {
    test.setTimeout(180_000);
    await login(page, admin);
    await page.goto(`${BASE_URL}/admin/refeitorio/atividades`, { waitUntil: 'networkidle' });
    await expect(page.getByTestId('atividade-cartao').first()).toBeVisible();
    await capturar(page, '01-lista-atividades');

    await page.getByTestId('nova-atividade').click();
    await page.getByTestId('at-nome').fill('Ida ao teatro');
    await page.getByTestId('at-anos').getByRole('button', { name: '6.º', exact: true }).click();
    await page.getByTestId('at-anos').getByRole('button', { name: '7.º', exact: true }).click();
    await capturar(page, '02-formulario-nova-atividade');
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Cancelar', exact: true }).click();

    await page.goto(`${BASE_URL}/admin/refeitorio/atividades/${idCinema}`, { waitUntil: 'networkidle' });
    await expect(page.getByTestId('inscricao-linha').first()).toBeVisible();
    await capturar(page, '03-pagina-atividade');

    await page.getByTestId('inscricao-linha').filter({ hasText: NOMES[1] }).getByTestId('inscricao-menu').click();
    await capturar(page, '04-menu-por-aluno');
    await page.keyboard.press('Escape');
    await page.getByTestId('inscricao-linha').filter({ hasText: NOMES[1] }).getByTestId('inscricao-menu').click().catch(() => {});
    await page.getByTestId('inscrever-aluno').click();
    await page.getByTestId('inscrever-pesquisa').fill('Maria');
    await capturar(page, '05-inscrever-aluno-pesquisa');
    await page.getByTestId('inscrever-opcao').first().click();
    await page.getByTestId('inscrever-nome').fill('Ana Santos');
    await capturar(page, '06-inscrever-aluno-papel');

    await page.goto(`${BASE_URL}/admin/refeitorio/atividades/${idRascunho}`, { waitUntil: 'networkidle' });
    await capturar(page, '07-pagina-rascunho');

    await page.goto(`${BASE_URL}/admin`, { waitUntil: 'networkidle' });
    await expect(page.getByTestId('atividade-hoje')).toBeVisible({ timeout: 20_000 });
    await capturar(page, '08-hoje-atividade-do-dia');

    await page.goto(`${BASE_URL}/admin/pagamentos`, { waitUntil: 'networkidle' });
    await expect(page.locator('tr', { hasText: NOMES[0] }).getByTestId('extras-total')).toBeVisible({ timeout: 20_000 });
    await capturar(page, '09-pagamentos-extras-com-atividades');
  });

  test('professor: página da atividade sem valores', async ({ page }) => {
    await login(page, prof);
    await page.goto(`${BASE_URL}/admin/refeitorio/atividades/${idHoje}`, { waitUntil: 'networkidle' });
    await expect(page.getByTestId('atividade-titulo')).toBeVisible();
    await capturar(page, '10-professor-pagina-atividade');
  });

  test('família: convite no topo, diálogo de autorização, resumo com atividades, e agenda', async ({ page }) => {
    test.setTimeout(120_000);
    await login(page, alunos[0]);
    await page.goto(`${BASE_URL}/encarregados`, { waitUntil: 'networkidle' });
    await page.fill('input[inputMode="numeric"]', '1234');
    await page.getByRole('button', { name: /^entrar$/i }).click();
    await expect(page.getByTestId('convite-atividade')).toBeVisible({ timeout: 15_000 });
    await capturar(page, '11-encarregados-convite-no-topo');

    await page.getByTestId('convite-inscrever').click();
    await page.getByTestId('atividade-nome').fill('Ana Santos');
    await page.getByTestId('atividade-declaracao').check();
    await page.getByTestId('atividade-codigo').fill('1234');
    await capturar(page, '12-encarregados-dialogo-autorizar');
    await page.getByTestId('atividade-codigo').fill('0000');
    await page.getByTestId('atividade-confirmar').click();
    await expect(page.getByTestId('atividade-erro')).toBeVisible();
    await capturar(page, '13-encarregados-codigo-errado');
    await page.keyboard.press('Escape');

    await page.getByRole('button', { name: 'Ver detalhe' }).click();
    await expect(page.getByTestId('extras-atividade-linha')).toBeVisible();
    await capturar(page, '14-encarregados-resumo-linha-atividades');

    await page.getByTestId('atividade-cancelar').first().click();
    await capturar(page, '15-encarregados-cancelar-inscricao');
    await page.keyboard.press('Escape');

    await page.goto(`${BASE_URL}/agenda`, { waitUntil: 'networkidle' });
    await expect(page.getByTestId('agenda-atividades')).toBeVisible({ timeout: 15_000 });
    await capturar(page, '16-agenda-aluno-atividades');
  });
});
