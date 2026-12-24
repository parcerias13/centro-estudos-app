import { test, expect, type Page, type BrowserContext } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import { randomInt } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import dotenv from 'dotenv';
import { definirTarifaStaff } from './helpers/staffRemuneracao';
import { GESTAO_DIR } from './helpers/gestaoDir';
dotenv.config({ path: '.env.local' });

// «Também dá aulas»: um admin (staff.tambem_professor = true) aparece nas listas de
// professores, dá/recebe explicações e fixas, marca turno, tem «Os meus alunos» e notas
// privadas, mas NÃO conta para os pagamentos a professores e o preço cobrado à família é
// o mesmo. Centro descartável ZZTESTE (novo-centro.mjs), apagado no fim; nunca o real.
// Sem dependência da hora do dia: as sessões usam o «hoje» de Lisboa, e a marcação de
// entrada/saída é feita por RPC com instantes relativos a agora.

const BASE_URL = process.env.BASE_URL || 'http://localhost:3000';
const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const SUPABASE_ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
const CHARS_PASSWORD = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';

function gerarPasswordSegura(tamanho = 14) {
  return Array.from({ length: tamanho }, () => CHARS_PASSWORD[randomInt(0, CHARS_PASSWORD.length)]).join('');
}

const supabaseAdmin = createClient(SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { autoRefreshToken: false, persistSession: false },
});

function hojeLisboaISO(): string {
  const partes = new Intl.DateTimeFormat('en-US', { timeZone: 'Europe/Lisbon', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
  const obter = (t: string) => partes.find((p) => p.type === t)?.value ?? '';
  return `${obter('year')}-${obter('month')}-${obter('day')}`;
}
function adicionarDias(iso: string, dias: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
}
function diaSemanaDeData(iso: string): number {
  const dow = new Date(`${iso}T00:00:00Z`).getUTCDay();
  return dow === 0 ? 7 : dow;
}

const SUFIXO = String(Date.now());
const NOME_ZZTESTE = `ZZTESTE TambemProf ${SUFIXO}`;
const ADMIN_EMAIL = `admin-tp-${SUFIXO}@zzteste.invalid`;
const HOJE = hojeLisboaISO();
const PRECO_FAMILIA = 20;

type Conta = { email: string; password: string; id: string; nome: string };

let centroId: string;
let direcao: Conta; // admin criado por novo-centro.mjs
let ana: Conta; // admin que passa a «Também dá aulas»
let outraAdmin: Conta; // admin SEM a opção
let prof: Conta; // professor normal, com tarifa
let secretaria: Conta;
let disciplinaId: number;
let alunoA: { id: string; nome: string };
let alunoB: { id: string; nome: string };

let ctxDirecao: BrowserContext;
let pgDirecao: Page;
let ctxAna: BrowserContext;
let pgAna: Page;

const limpeza: Array<() => unknown> = [];

async function criarUtilizadorAuth(email: string, password: string, appMetadata: Record<string, unknown>) {
  const { data, error } = await supabaseAdmin.auth.admin.createUser({ email, password, email_confirm: true });
  if (error) throw new Error(`criar utilizador ${email}: ${error.message}`);
  const id = data.user.id;
  const { error: metaError } = await supabaseAdmin.auth.admin.updateUserById(id, { app_metadata: appMetadata });
  if (metaError) throw new Error(`app_metadata ${email}: ${metaError.message}`);
  return id;
}

async function criarStaff(papel: string, nome: string): Promise<Conta> {
  const email = `${nome.toLowerCase().replace(/\s+/g, '-')}-${SUFIXO}@zzteste.invalid`;
  const password = gerarPasswordSegura();
  const id = await criarUtilizadorAuth(email, password, { role: papel, centro_id: centroId });
  limpeza.push(() => supabaseAdmin.auth.admin.deleteUser(id));
  const { error } = await supabaseAdmin.from('staff').insert({ id, email, name: nome, role: papel, centro_id: centroId });
  if (error) throw new Error(`criar staff ${nome}: ${error.message}`);
  limpeza.push(() => supabaseAdmin.from('staff').delete().eq('id', id));
  return { email, password, id, nome };
}

async function criarAluno(nome: string) {
  const sufixo = `${SUFIXO}-${randomInt(100000, 999999)}`;
  const email = `aluno-tp-${sufixo}@zzteste.invalid`;
  const id = await criarUtilizadorAuth(email, gerarPasswordSegura(), { centro_id: centroId });
  limpeza.push(() => supabaseAdmin.auth.admin.deleteUser(id));
  const { error } = await supabaseAdmin.from('alunos').insert({
    id, nome, email, email_encarregado: `enc-tp-${sufixo}@zzteste.invalid`,
    data_nascimento: '2012-01-01', ano_escolar: 8, centro_id: centroId, ativo: true, sala_estudo: false, faz_explicacoes: true,
  });
  if (error) throw new Error(`criar aluno ${nome}: ${error.message}`);
  limpeza.push(() => supabaseAdmin.from('alunos').delete().eq('id', id));
  return { id, nome };
}

async function sessaoComo(conta: Conta) {
  const cliente = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { auth: { autoRefreshToken: false, persistSession: false } });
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

async function definirOpcao(conta: Conta, valor: boolean) {
  const { error } = await supabaseAdmin.from('staff').update({ tambem_professor: valor }).eq('id', conta.id);
  if (error) throw new Error(`definir tambem_professor: ${error.message}`);
}

/** Sessão de hoje já dada (a base calcula valor_calculado e valor_cobrado_familia nos gatilhos). */
async function inserirSessaoDada(professorId: string, alunoId: string, hora: string): Promise<string> {
  const { data: row, error } = await supabaseAdmin.from('explicacoes').insert({
    centro_id: centroId, professor_id: professorId, disciplina_id: disciplinaId, data: HOJE, hora_inicio: hora,
    serie_id: null, data_serie: null, dado: false, estado: 'ativa',
  }).select('id').single();
  if (error) throw new Error(`criar sessão: ${error.message}`);
  const { error: e2 } = await supabaseAdmin.from('explicacoes_alunos').insert({ explicacao_id: row.id, aluno_id: alunoId });
  if (e2) throw new Error(`associar aluno: ${e2.message}`);
  const { error: e3 } = await supabaseAdmin.from('explicacoes').update({ dado: true, horas_dadas: 1 }).eq('id', row.id);
  if (e3) throw new Error(`marcar dada: ${e3.message}`);
  return row.id;
}

test.describe.configure({ mode: 'serial' });

test.describe('Admin «Também dá aulas» — centro descartável ZZTESTE', () => {
  test.beforeAll(async ({ browser }) => {
    test.setTimeout(120_000);
    const saida = execFileSync(
      'node',
      ['novo-centro.mjs', '--nome', NOME_ZZTESTE, '--admin-email', ADMIN_EMAIL, '--admin-nome', 'Direcao ZZTESTE TP'],
      { cwd: GESTAO_DIR, encoding: 'utf8' }
    );
    const m = saida.match(/centro_id = ([0-9a-f-]+)/);
    if (!m) throw new Error('novo-centro.mjs não devolveu centro_id: ' + saida);
    centroId = m[1];

    const { data: staffAdmin, error: errAdmin } = await supabaseAdmin
      .from('staff').select('id').eq('centro_id', centroId).eq('role', 'admin').single();
    if (errAdmin || !staffAdmin) throw new Error('não encontrei o admin criado pelo novo-centro.mjs');
    const passwordDirecao = gerarPasswordSegura();
    const { error: errReset } = await supabaseAdmin.auth.admin.updateUserById(staffAdmin.id, { password: passwordDirecao });
    if (errReset) throw new Error(`password do admin: ${errReset.message}`);
    direcao = { email: ADMIN_EMAIL, password: passwordDirecao, id: staffAdmin.id, nome: 'Direcao ZZTESTE TP' };

    ana = await criarStaff('admin', 'Ana Admin TP');
    outraAdmin = await criarStaff('admin', 'Outra Admin TP');
    prof = await criarStaff('professor', 'Prof Normal TP');
    secretaria = await criarStaff('secretaria', 'Secretaria TP');
    await definirTarifaStaff(supabaseAdmin, prof.id, centroId, { tipo: 'fixo', valor: 15 });

    const { data: d, error: errD } = await supabaseAdmin.from('subjects').insert({ name: `Disciplina TP ${SUFIXO}`, centro_id: centroId }).select('id').single();
    if (errD) throw new Error(`criar disciplina: ${errD.message}`);
    disciplinaId = d.id;
    limpeza.push(() => supabaseAdmin.from('subjects').delete().eq('id', disciplinaId));

    alunoA = await criarAluno(`Aluno A TP ${SUFIXO}`);
    alunoB = await criarAluno(`Aluno B TP ${SUFIXO}`);

    const { error: errPreco } = await supabaseAdmin.from('precos_explicacoes_ciclo')
      .insert({ centro_id: centroId, ciclo: '3_ciclo', alunos_a_partir_de: 1, tipo: 'fixo', valor: PRECO_FAMILIA });
    if (errPreco) throw new Error(`criar preço: ${errPreco.message}`);

    ctxDirecao = await browser.newContext();
    pgDirecao = await ctxDirecao.newPage();
    await loginUI(pgDirecao, direcao.email, direcao.password);

    ctxAna = await browser.newContext();
    pgAna = await ctxAna.newPage();
    await loginUI(pgAna, ana.email, ana.password);
  });

  test.afterAll(async () => {
    test.setTimeout(90_000);
    await ctxDirecao?.close();
    await ctxAna?.close();
    if (centroId) {
      await Promise.all([
        supabaseAdmin.from('notas_privadas_professor').delete().eq('centro_id', centroId),
        supabaseAdmin.from('explicacoes_alteracoes').delete().eq('centro_id', centroId),
        supabaseAdmin.from('registos_horas_professor').delete().eq('centro_id', centroId),
        supabaseAdmin.from('precos_explicacoes_ciclo').delete().eq('centro_id', centroId),
      ]);
      const { data: series } = await supabaseAdmin.from('series_explicacoes').select('id').eq('centro_id', centroId);
      const idsSeries = (series || []).map((s: { id: string }) => s.id);
      const { data: expl } = await supabaseAdmin.from('explicacoes').select('id').eq('centro_id', centroId);
      const idsExpl = (expl || []).map((e: { id: string }) => e.id);
      await Promise.all([
        idsSeries.length ? supabaseAdmin.from('series_explicacoes_alunos').delete().in('serie_id', idsSeries) : null,
        idsSeries.length ? supabaseAdmin.from('series_explicacoes_pausas').delete().in('serie_id', idsSeries) : null,
        idsExpl.length ? supabaseAdmin.from('explicacoes_alunos').delete().in('explicacao_id', idsExpl) : null,
      ]);
      await supabaseAdmin.from('explicacoes').delete().eq('centro_id', centroId);
      if (idsSeries.length) await supabaseAdmin.from('series_explicacoes').delete().in('id', idsSeries);
    }
    for (const passo of [...limpeza].reverse()) {
      try { await Promise.resolve(passo()); } catch { /* best-effort */ }
    }
    if (centroId) {
      execFileSync('node', ['apagar-centro.mjs', centroId, '--confirmo-apagar', NOME_ZZTESTE], { cwd: GESTAO_DIR, encoding: 'utf8' });
      const { data: resto } = await supabaseAdmin.from('config_centro').select('id').eq('id', centroId);
      expect(resto ?? []).toHaveLength(0);
      const { data: restoStaff } = await supabaseAdmin.from('staff').select('id').eq('centro_id', centroId);
      expect(restoStaff ?? []).toHaveLength(0);
    }
  });

  // --- 1. Interruptor na Equipa e proteções ---
  test('1. Equipa: interruptor só nas fichas de admin; liga e persiste; ninguém mais o altera', async () => {
    await pgDirecao.goto(`${BASE_URL}/admin/equipa`, { waitUntil: 'networkidle' });
    const interruptorAna = pgDirecao.getByTestId(`tambem-professor-${ana.id}`);
    await expect(interruptorAna).toBeVisible({ timeout: 15_000 });
    await expect(pgDirecao.getByTestId(`tambem-professor-${outraAdmin.id}`)).toBeVisible();
    await expect(pgDirecao.getByTestId(`tambem-professor-${prof.id}`)).toHaveCount(0);
    await expect(pgDirecao.getByTestId(`tambem-professor-${secretaria.id}`)).toHaveCount(0);
    await expect(interruptorAna).toHaveAttribute('aria-checked', 'false');

    await interruptorAna.click();
    await expect(interruptorAna).toHaveAttribute('aria-checked', 'true', { timeout: 15_000 });
    const { data } = await supabaseAdmin.from('staff').select('tambem_professor').eq('id', ana.id).single();
    expect(data?.tambem_professor).toBe(true);

    // Persiste ao recarregar; a outra admin continua desligada.
    await pgDirecao.reload({ waitUntil: 'networkidle' });
    await expect(pgDirecao.getByTestId(`tambem-professor-${ana.id}`)).toHaveAttribute('aria-checked', 'true');
    await expect(pgDirecao.getByTestId(`tambem-professor-${outraAdmin.id}`)).toHaveAttribute('aria-checked', 'false');

    // Um professor não consegue ligar a opção na própria linha (RLS/gatilho): fica falso.
    const comoProf = await sessaoComo(prof);
    await comoProf.from('staff').update({ tambem_professor: true }).eq('id', prof.id);
    const { data: depois } = await supabaseAdmin.from('staff').select('tambem_professor').eq('id', prof.id).single();
    expect(depois?.tambem_professor).toBe(false);

    // Nem a secretaria, nem sobre outra pessoa.
    const comoSec = await sessaoComo(secretaria);
    await comoSec.from('staff').update({ tambem_professor: true }).eq('id', ana.id);
    await comoProf.from('staff').update({ tambem_professor: false }).eq('id', ana.id);
    const { data: ainda } = await supabaseAdmin.from('staff').select('tambem_professor').eq('id', ana.id).single();
    expect(ainda?.tambem_professor).toBe(true);

    // A CHECK: só admin pode ter a opção (mesmo com a chave de serviço).
    const { error: errCheck } = await supabaseAdmin.from('staff').update({ tambem_professor: true }).eq('id', prof.id);
    expect(errCheck).not.toBeNull();

    // Professor e secretaria nem abrem a Equipa.
    const ctx = await pgDirecao.context().browser()!.newContext();
    const pgProf = await ctx.newPage();
    await loginUI(pgProf, prof.email, prof.password);
    await pgProf.goto(`${BASE_URL}/admin/equipa`, { waitUntil: 'networkidle' });
    await expect(pgProf).not.toHaveURL(/\/admin\/equipa/);
    await ctx.close();
  });

  // --- 2. Listas de professores ---
  test('2. Aparece nas listas de professores (Explicações, fixas, Horas de trabalho); a outra admin não', async () => {
    await pgDirecao.goto(`${BASE_URL}/admin/explicacoes?professor=todos`, { waitUntil: 'networkidle' });
    await expect(pgDirecao.getByTestId('vista-todos')).toBeVisible({ timeout: 15_000 });
    await expect(pgDirecao.locator(`[data-testid="cartao-professor"][data-professor-id="${ana.id}"]`)).toBeVisible();
    await expect(pgDirecao.locator(`[data-testid="cartao-professor"][data-professor-id="${prof.id}"]`)).toBeVisible();
    await expect(pgDirecao.locator(`[data-testid="cartao-professor"][data-professor-id="${outraAdmin.id}"]`)).toHaveCount(0);

    await pgDirecao.getByRole('button', { name: /nova explicação/i }).click();
    const escolher = pgDirecao.getByTestId('escolher-professor');
    await expect(escolher.getByTestId('escolher-professor-opcao').filter({ hasText: ana.nome })).toHaveCount(1);
    await expect(escolher.getByTestId('escolher-professor-opcao').filter({ hasText: outraAdmin.nome })).toHaveCount(0);

    await pgDirecao.goto(`${BASE_URL}/admin/explicacoes/series`, { waitUntil: 'networkidle' });
    await pgDirecao.getByRole('button', { name: 'Nova explicação fixa' }).click();
    const seletor = pgDirecao.locator('select[aria-label="Professor"]');
    await expect(seletor.locator('option', { hasText: ana.nome })).toHaveCount(1, { timeout: 15_000 });
    await expect(seletor.locator('option', { hasText: outraAdmin.nome })).toHaveCount(0);

    await pgDirecao.goto(`${BASE_URL}/admin/equipa/horas-trabalho`, { waitUntil: 'networkidle' });
    const seletorHoras = pgDirecao.locator('select').first();
    await expect(seletorHoras.locator('option', { hasText: ana.nome })).toHaveCount(1, { timeout: 15_000 });
    await expect(seletorHoras.locator('option', { hasText: outraAdmin.nome })).toHaveCount(0);
  });

  // --- 3. Séries, sessões e troca de professor ---
  test('3. Fixas e sessões com a admin como professora; sem a opção é «Professor inválido»', async () => {
    const dia = diaSemanaDeData(HOJE);
    const comoDirecao = await sessaoComo(direcao);
    const base = { p_disciplina: disciplinaId, p_dia: dia, p_hora: '17:00:00', p_duracao: 1, p_alunos: [alunoA.id], p_inicio: HOJE, p_fim: null };

    const { error: errOutra } = await comoDirecao.rpc('criar_serie_explicacao', { ...base, p_professor: outraAdmin.id });
    expect(errOutra?.message).toContain('Professor inválido');

    const { error: errAna } = await comoDirecao.rpc('criar_serie_explicacao', { ...base, p_professor: ana.id });
    expect(errAna).toBeNull();
    const { data: serie } = await supabaseAdmin.from('series_explicacoes').select('id, estado_validacao').eq('professor_id', ana.id).single();
    expect(serie?.estado_validacao).toBe('validada');

    // A própria Ana cria uma fixa para si (por RPC, como em «As minhas fixas»): validada de imediato.
    const comoAna = await sessaoComo(ana);
    const { error: errAnaPropria } = await comoAna.rpc('criar_serie_explicacao', { ...base, p_dia: dia === 7 ? 1 : dia + 1, p_hora: '18:00:00', p_alunos: [alunoB.id], p_professor: ana.id });
    expect(errAnaPropria).toBeNull();
    const { error: errAnaOutro } = await comoAna.rpc('criar_serie_explicacao', { ...base, p_professor: outraAdmin.id });
    expect(errAnaOutro?.message).toContain('Professor inválido');

    // Troca de professor de uma sessão (futura) para ela, e recusa para a outra admin.
    const { data: nova, error: errNova } = await supabaseAdmin.from('explicacoes').insert({
      centro_id: centroId, professor_id: prof.id, disciplina_id: disciplinaId, data: HOJE, hora_inicio: '19:00:00',
      serie_id: null, data_serie: null, dado: false, estado: 'ativa',
    }).select('id').single();
    expect(errNova).toBeNull();
    await supabaseAdmin.from('explicacoes_alunos').insert({ explicacao_id: nova!.id, aluno_id: alunoA.id });
    const { error: errTrocaOutra } = await comoDirecao.rpc('alterar_sessao', { p_explicacao: nova!.id, p_acao: 'professor', p_professor: outraAdmin.id });
    expect(errTrocaOutra?.message).toContain('Professor inválido');
    const { error: errTroca } = await comoDirecao.rpc('alterar_sessao', { p_explicacao: nova!.id, p_acao: 'professor', p_professor: ana.id });
    expect(errTroca).toBeNull();
    const { data: depois } = await supabaseAdmin.from('explicacoes').select('professor_id').eq('id', nova!.id).single();
    expect(depois?.professor_id).toBe(ana.id);

    // Horas inseridas pela direção só para quem dá aulas (ontem: nunca se sobrepõe ao «agora» do teste 4).
    const { error: errHorasOutra } = await comoDirecao.rpc('adicionar_horas_professor', { p_professor: outraAdmin.id, p_dia: adicionarDias(HOJE, -1), p_entrada: '09:00', p_saida: '10:00' });
    expect(errHorasOutra?.message).toContain('Professor inválido');
    const { error: errHorasAna } = await comoDirecao.rpc('adicionar_horas_professor', { p_professor: ana.id, p_dia: adicionarDias(HOJE, -1), p_entrada: '09:00', p_saida: '10:00' });
    expect(errHorasAna).toBeNull();
  });

  // --- 4. Menu, «As minhas explicações», Turno de Hoje ---
  test('4. Menu e Turno de Hoje: só com a opção; entrada e saída gravam em nome dela', async () => {
    await pgAna.goto(`${BASE_URL}/admin`, { waitUntil: 'networkidle' });
    const menu = pgAna.getByRole('navigation', { name: 'Menu principal' });
    await expect(menu.getByRole('link', { name: 'As minhas explicações' })).toBeVisible({ timeout: 15_000 });
    await expect(menu.getByRole('link', { name: 'Os meus alunos' })).toBeVisible();
    await expect(menu.getByRole('link', { name: 'As minhas horas' })).toBeVisible();
    await expect(menu.getByRole('link', { name: 'Equipa' })).toBeVisible(); // continua admin
    await expect(pgAna.getByText('Turno de hoje')).toBeVisible();

    // Entrada e saída pelo cartão.
    await pgAna.getByRole('button', { name: 'Registar entrada' }).click();
    await expect(pgAna.getByRole('button', { name: 'Registar saída' }).first()).toBeVisible({ timeout: 15_000 });
    const { data: aberto } = await supabaseAdmin.from('registos_horas_professor').select('id, saida, origem').eq('professor_id', ana.id).is('saida', null);
    expect(aberto).toHaveLength(1);
    expect(aberto![0].origem).toBe('toque');
    await pgAna.getByRole('button', { name: 'Registar saída' }).first().click();
    await expect(pgAna.getByText('Ainda sem entrada registada')).toBeVisible({ timeout: 15_000 });
    const { data: fechado } = await supabaseAdmin.from('registos_horas_professor').select('saida').eq('professor_id', ana.id).is('saida', null);
    expect(fechado ?? []).toHaveLength(0);

    // «As minhas explicações» abre a agenda dela.
    await menu.getByRole('link', { name: 'As minhas explicações' }).click();
    await pgAna.waitForURL(new RegExp(`/admin/explicacoes\\?professor=${ana.id}`));
    await expect(pgAna.getByTestId('vista-todos')).toHaveCount(0);
    await expect(pgAna.locator('[data-sessao-linha="1"]').first()).toBeVisible({ timeout: 15_000 });
    await expect(pgAna.getByRole('link', { name: 'As minhas fixas' })).toBeVisible();

    // Realce: na minha agenda fica «As minhas explicações»; com outro professor ou sem ?professor=, «Explicações».
    const minhas = menu.getByRole('link', { name: 'As minhas explicações' });
    const geral = menu.getByRole('link', { name: 'Explicações', exact: true });
    await expect(minhas).toHaveAttribute('aria-current', 'page');
    await expect(geral).not.toHaveAttribute('aria-current', 'page');
    await pgAna.goto(`${BASE_URL}/admin/explicacoes?professor=${prof.id}`, { waitUntil: 'networkidle' });
    await expect(geral).toHaveAttribute('aria-current', 'page', { timeout: 15_000 });
    await expect(minhas).not.toHaveAttribute('aria-current', 'page');
    await pgAna.goto(`${BASE_URL}/admin/explicacoes`, { waitUntil: 'networkidle' });
    await expect(geral).toHaveAttribute('aria-current', 'page', { timeout: 15_000 });
    await expect(minhas).not.toHaveAttribute('aria-current', 'page');
    // «As minhas horas» logo a seguir a «Os meus alunos», no grupo «Dia a dia».
    const nomes = await menu.getByRole('link').allInnerTexts();
    expect(nomes.indexOf('As minhas horas')).toBe(nomes.indexOf('Os meus alunos') + 1);

    // A outra admin (sem a opção) não vê nada disto, nem o Turno de Hoje.
    const ctx = await pgAna.context().browser()!.newContext();
    const pg = await ctx.newPage();
    await loginUI(pg, outraAdmin.email, outraAdmin.password);
    await pg.goto(`${BASE_URL}/admin`, { waitUntil: 'networkidle' });
    const menuOutra = pg.getByRole('navigation', { name: 'Menu principal' });
    await expect(menuOutra.getByRole('link', { name: 'Equipa' })).toBeVisible({ timeout: 15_000 });
    await expect(menuOutra.getByRole('link', { name: 'As minhas explicações' })).toHaveCount(0);
    await expect(menuOutra.getByRole('link', { name: 'Os meus alunos' })).toHaveCount(0);
    await expect(menuOutra.getByRole('link', { name: 'As minhas horas' })).toHaveCount(0);
    await expect(pg.getByText('Turno de hoje')).toHaveCount(0);
    // Sem a opção, o RPC recusa.
    const comoOutra = await sessaoComo(outraAdmin);
    const { error } = await comoOutra.rpc('registar_entrada');
    expect(error?.message).toContain('Sem permissão');
    await ctx.close();
  });

  // --- 5. Os meus alunos e notas privadas ---
  test('5. «Os meus alunos»: vê os seus fixos e guarda notas privadas; a outra admin e a direção não as leem', async () => {
    await pgAna.goto(`${BASE_URL}/admin/os-meus-alunos`, { waitUntil: 'networkidle' });
    await expect(pgAna.getByText(alunoA.nome)).toBeVisible({ timeout: 15_000 });
    await expect(pgAna.getByText(alunoB.nome)).toBeVisible();

    await pgAna.goto(`${BASE_URL}/admin/os-meus-alunos/${alunoA.id}`, { waitUntil: 'networkidle' });
    await pgAna.getByRole('button', { name: 'As minhas notas' }).click();
    const texto = pgAna.locator('textarea');
    await expect(texto).toBeVisible({ timeout: 15_000 });
    await texto.fill(`Nota privada da Ana ${SUFIXO}`);
    await pgAna.getByRole('button', { name: 'Guardar' }).click();
    await expect(pgAna.getByText('Caderno guardado.')).toBeVisible({ timeout: 15_000 });

    const { data: linhas } = await supabaseAdmin.from('notas_privadas_professor').select('id, texto').eq('professor_id', ana.id).eq('aluno_id', alunoA.id);
    expect(linhas).toHaveLength(1);

    for (const conta of [direcao, outraAdmin, prof, secretaria]) {
      const cliente = await sessaoComo(conta);
      const { data } = await cliente.from('notas_privadas_professor').select('id').eq('professor_id', ana.id);
      expect(data ?? []).toHaveLength(0);
    }
    // A outra admin (sem a opção) não consegue escrever notas privadas (nem em nome dela).
    const comoOutra = await sessaoComo(outraAdmin);
    const { error } = await comoOutra.from('notas_privadas_professor').insert({ centro_id: centroId, professor_id: outraAdmin.id, aluno_id: alunoB.id, texto: 'x' });
    expect(error).not.toBeNull();
  });

  // --- 6/7. Pagamentos e preço da família ---
  test('6. Sessões dadas pela admin: não entram nos pagamentos a professores; preço da família igual', async () => {
    const sessaoAna = await inserirSessaoDada(ana.id, alunoA.id, '10:00:00');
    const sessaoProf = await inserirSessaoDada(prof.id, alunoB.id, '11:00:00');

    const { data: a } = await supabaseAdmin.from('explicacoes').select('valor_calculado').eq('id', sessaoAna).single();
    const { data: p } = await supabaseAdmin.from('explicacoes').select('valor_calculado').eq('id', sessaoProf).single();
    expect(Number(a?.valor_calculado)).toBe(0); // sem tarifa: nunca nulo, nunca «Sem preço»
    expect(Number(p?.valor_calculado)).toBe(15);

    const { data: eaA } = await supabaseAdmin.from('explicacoes_alunos').select('valor_cobrado_familia').eq('explicacao_id', sessaoAna).single();
    const { data: eaP } = await supabaseAdmin.from('explicacoes_alunos').select('valor_cobrado_familia').eq('explicacao_id', sessaoProf).single();
    expect(Number(eaA?.valor_cobrado_familia)).toBe(PRECO_FAMILIA);
    expect(Number(eaP?.valor_cobrado_familia)).toBe(PRECO_FAMILIA);

    // A pagar a professores: só o professor; ela não aparece (nem como linha, nem a somar).
    await pgDirecao.goto(`${BASE_URL}/admin/pagamentos`, { waitUntil: 'networkidle' });
    await pgDirecao.getByRole('tab', { name: 'A pagar', exact: true }).click();
    await pgDirecao.waitForFunction(() => !document.querySelector('.animate-spin'), { timeout: 15_000 }).catch(() => {});
    await expect(pgDirecao.locator('tr', { hasText: prof.nome })).toHaveCount(1, { timeout: 15_000 });
    await expect(pgDirecao.locator('tr', { hasText: ana.nome })).toHaveCount(0);
    await expect(pgDirecao.getByText(ana.nome)).toHaveCount(0);
  });

  test('7. «Último valor calculado» escondido numa sessão dela; visível numa de professor', async () => {
    await pgDirecao.goto(`${BASE_URL}/admin/explicacoes?professor=${ana.id}`, { waitUntil: 'networkidle' });
    await pgDirecao.locator('[data-sessao-linha="1"]', { hasText: '10:00' }).first().click();
    await expect(pgDirecao.getByText('Cobrado à família')).toBeVisible({ timeout: 15_000 });
    await expect(pgDirecao.getByText('Último valor calculado')).toHaveCount(0);
    await pgDirecao.keyboard.press('Escape');

    await pgDirecao.goto(`${BASE_URL}/admin/explicacoes?professor=${prof.id}`, { waitUntil: 'networkidle' });
    await pgDirecao.locator('[data-sessao-linha="1"]', { hasText: '11:00' }).first().click();
    await expect(pgDirecao.getByText('Último valor calculado')).toBeVisible({ timeout: 15_000 });
  });

  // --- 8. Desligar ---
  test('8. Desligar a opção: sai das listas e perde o acesso; as sessões antigas mantêm o nome', async () => {
    await definirOpcao(ana, false);

    await pgDirecao.goto(`${BASE_URL}/admin/explicacoes?professor=todos`, { waitUntil: 'networkidle' });
    await expect(pgDirecao.getByTestId('vista-todos')).toBeVisible({ timeout: 15_000 });
    await expect(pgDirecao.locator(`[data-testid="cartao-professor"][data-professor-id="${ana.id}"]`)).toHaveCount(0);

    await pgAna.goto(`${BASE_URL}/admin`, { waitUntil: 'networkidle' });
    const menu = pgAna.getByRole('navigation', { name: 'Menu principal' });
    await expect(menu.getByRole('link', { name: 'Equipa' })).toBeVisible({ timeout: 15_000 });
    await expect(menu.getByRole('link', { name: 'As minhas explicações' })).toHaveCount(0);
    await expect(pgAna.getByText('Turno de hoje')).toHaveCount(0);

    const comoAna = await sessaoComo(ana);
    const { error } = await comoAna.rpc('registar_entrada');
    expect(error?.message).toContain('Sem permissão');

    // A sessão antiga continua a mostrar o nome dela.
    const { data } = await supabaseAdmin.from('explicacoes').select('professor_id, staff!professor_id(name)').eq('professor_id', ana.id).limit(1).single();
    expect((data as unknown as { staff: { name: string } }).staff.name).toBe(ana.nome);

    // Volta a ligar para o teste seguinte.
    await definirOpcao(ana, true);
  });

  // --- 9. Mudar o papel com a opção ligada ---
  test('9. Despromover um admin com a opção ligada falha pela CHECK; desligando no mesmo update, passa', async () => {
    const { error: sozinho } = await supabaseAdmin.from('staff').update({ role: 'professor' }).eq('id', ana.id);
    expect(sozinho).not.toBeNull();
    const { data: ainda } = await supabaseAdmin.from('staff').select('role, tambem_professor').eq('id', ana.id).single();
    expect(ainda).toEqual({ role: 'admin', tambem_professor: true });

    const { error: junto } = await supabaseAdmin.from('staff').update({ role: 'professor', tambem_professor: false }).eq('id', ana.id);
    expect(junto).toBeNull();
    await supabaseAdmin.from('staff').update({ role: 'admin' }).eq('id', ana.id);
  });
});
