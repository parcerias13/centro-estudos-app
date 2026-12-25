import './helpers/carregarEnv';
import { test, expect, type Browser, type Page } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import { randomInt } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { definirFaturacaoAluno } from './helpers/alunosFaturacao';
import { GESTAO_DIR } from './helpers/gestaoDir';
import {
  contarInscricoes, anosRotulo, separarProximasEPassadas, estadoMostrado, mensagemErroFamilia, filtrarInscricoes,
  convitesPorResponder, inscricoesAtivas, podeMudarDeIdeias, situacaoMovimento, type AtividadeFamilia,
} from '@/lib/atividades';
import { calcularExtrasDoMes } from '@/lib/extrasCentro';

// Atividades extra (passeios, cinema, visitas): fluxo completo — direção cria e
// envia o convite, a família inscreve com o CÓDIGO de 4 dígitos (verificado no
// servidor), vagas, cancelar antes e depois do prazo, inscrição em papel, Hoje
// (saiu/regressou), total do Resumo do mês e de Pagamentos sem contagem dupla.
// Centro descartável ZZTESTE (novo-centro.mjs), apagado no fim — nunca a Trupe
// Lias nem o Demo. Datas sempre relativas ao dia de Lisboa.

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
function horaLisboa(): { h: number; m: number } {
  const partes = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Lisbon', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(new Date());
  return { h: Number(partes.find((p) => p.type === 'hour')?.value), m: Number(partes.find((p) => p.type === 'minute')?.value) };
}
/** Perto da meia-noite de Lisboa «hoje» pode mudar a meio do teste. */
function pertoDaMeiaNoite(): boolean {
  const { h, m } = horaLisboa();
  return (h === 23 && m >= 52) || (h === 0 && m <= 8);
}
function somarDias(iso: string, n: number): string {
  const [a, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(a, m - 1, d + n));
  return dt.toISOString().slice(0, 10);
}
function pt(iso: string): string { return `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`; }

const HOJE = hojeLisboaISO();
const [ANO_HOJE, MES_HOJE] = HOJE.split('-').map(Number);
const PRIMEIRO_DO_MES = `${ANO_HOJE}-${String(MES_HOJE).padStart(2, '0')}-01`;
const DIA_UI = somarDias(HOJE, 10);
const PRAZO_UI = somarDias(HOJE, 5);
const DIA_PRAZO = somarDias(HOJE, 3);
const PRAZO_PASSADO = somarDias(HOJE, -1);

const SUFIXO = String(Date.now());
const NOME_ZZTESTE = `ZZTESTE Atividades ${SUFIXO}`;
const ADMIN_EMAIL = `admin-ativ-${SUFIXO}@zzteste.invalid`;
const NOME_UI = `Cinema ZZ ${SUFIXO}`;
const NOME_HOJE = `Visita Hoje ZZ ${SUFIXO}`;
const NOME_PRAZO = `Passeio Prazo ZZ ${SUFIXO}`;
const NOME_COBRADA = `Museu Cobrado ZZ ${SUFIXO}`;
const NOME_LANCHE = `Lanche ZZ ${SUFIXO}`;
const CODIGO: Record<string, string> = { a1: '1234', a2: '5678', a3: '9012', a4: '3456', a5: '7788' };

type Conta = { email: string; password: string; id: string; nome: string };

let centroId: string;
let admin: Conta;
let secretaria: Conta;
let professor: Conta;
let a1: Conta; let a2: Conta; let a3: Conta; let a4: Conta; let a5: Conta;
let idUI = '';
let idHoje = '';
let idPrazo = '';
let idCobrada = '';

// ------------------------------- lógica pura -------------------------------

test.describe('lib/atividades — lógica pura', () => {
  test('contarInscricoes: contadores, fora agora e total a cobrar (inscritos + cancelados tarde)', () => {
    const c = contarInscricoes([
      { estado: 'inscrito', preco_aplicado: 8, saiu_em: null, regressou_em: null },
      { estado: 'inscrito', preco_aplicado: '8.00', saiu_em: '2026-12-26T10:00:00Z', regressou_em: null },
      { estado: 'inscrito', preco_aplicado: 8, saiu_em: '2026-12-26T10:00:00Z', regressou_em: '2026-12-26T12:00:00Z' },
      { estado: 'pendente', preco_aplicado: null, saiu_em: null, regressou_em: null },
      { estado: 'nao_vai', preco_aplicado: null, saiu_em: null, regressou_em: null },
      { estado: 'cancelado', preco_aplicado: 8, saiu_em: null, regressou_em: null },
      { estado: 'cancelado_tarde', preco_aplicado: 8, saiu_em: null, regressou_em: null },
    ]);
    expect(c).toEqual({ inscritos: 3, porResponder: 1, naoVao: 1, cancelados: 2, foraAgora: 1, totalACobrar: 32 });
  });

  test('anosRotulo, filtros, estado derivado e separação próximas/passadas', () => {
    expect(anosRotulo([8, 5, 6, 7, 9])).toBe('5.º ao 9.º ano');
    expect(anosRotulo([1, 2])).toBe('1.º e 2.º ano');
    expect(anosRotulo([3, 8, 9])).toBe('3.º, 8.º e 9.º ano');
    expect(anosRotulo([8])).toBe('8.º ano');
    expect(estadoMostrado({ estado: 'convite_enviado', dia: '2026-12-01' }, '2026-12-02')).toBe('realizada');
    expect(estadoMostrado({ estado: 'convite_enviado', dia: '2026-12-02' }, '2026-12-02')).toBe('convite_enviado');
    expect(estadoMostrado({ estado: 'cancelada', dia: '2026-12-01' }, '2026-12-02')).toBe('cancelada');
    const { proximas, passadas } = separarProximasEPassadas([
      { dia: '2026-12-10', hora_saida: '10:00:00' }, { dia: '2026-12-05', hora_saida: '10:00:00' },
      { dia: '2026-11-01', hora_saida: '10:00:00' }, { dia: '2026-11-20', hora_saida: '10:00:00' },
    ], '2026-12-05');
    expect(proximas.map((a) => a.dia)).toEqual(['2026-12-05', '2026-12-10']);
    expect(passadas.map((a) => a.dia)).toEqual(['2026-11-20', '2026-11-01']);
    const lista = [{ estado: 'pendente' as const }, { estado: 'inscrito' as const }, { estado: 'nao_vai' as const }, { estado: 'cancelado_tarde' as const }];
    expect(filtrarInscricoes(lista, 'inscritos')).toHaveLength(1);
    expect(filtrarInscricoes(lista, 'por_responder')).toHaveLength(1);
    expect(filtrarInscricoes(lista, 'nao_vao')).toHaveLength(2);
    expect(situacaoMovimento({ saiu_em: null, regressou_em: null })).toBe('por_sair');
    expect(situacaoMovimento({ saiu_em: 'x', regressou_em: null })).toBe('fora');
    expect(situacaoMovimento({ saiu_em: 'x', regressou_em: 'y' })).toBe('regressou');
  });

  test('erros da família em português, sem códigos crus', () => {
    expect(mensagemErroFamilia({ erro: 'codigo_errado', tentativas_restantes: 3 })).toBe('Código incorreto. Restam 3 tentativas.');
    expect(mensagemErroFamilia({ erro: 'codigo_errado', tentativas_restantes: 1 })).toBe('Código incorreto. Restam 1 tentativa.');
    expect(mensagemErroFamilia({ erro: 'bloqueado', bloqueado_ate: '2026-12-26T15:30:00Z' })).toMatch(/^Demasiadas tentativas erradas\. Tenta outra vez às \d\d:\d\d\.$/);
    expect(mensagemErroFamilia({ erro: 'prazo_passou' })).toContain('prazo');
    expect(mensagemErroFamilia({ erro: 'sem_vagas' })).toBe('Já não há vagas.');
    expect(mensagemErroFamilia({ erro: 'qualquer_coisa_nova' })).toBe('Não foi possível concluir. Tenta outra vez.');
  });

  test('convites, inscrições ativas e «mudar de ideias» para a família', () => {
    const base = { atividade_id: 'x', nome: 'N', hora_saida: '10:00:00', hora_regresso: '12:00:00', local: 'L', preco: 8, nota: null, preco_aplicado: null,
      autorizacao_nome: null, autorizacao_em: null, autorizacao_origem: null, texto_autorizacao: null, cheia: false, dentro_do_prazo: true } as const;
    const mk = (o: Partial<AtividadeFamilia>): AtividadeFamilia => ({ ...base, dia: '2026-12-20', prazo: '2026-12-15', estado_atividade: 'convite_enviado', estado: 'pendente', ...o } as AtividadeFamilia);
    const hoje = '2026-12-10';
    expect(convitesPorResponder([mk({}), mk({ estado: 'inscrito' }), mk({ prazo: '2026-12-09' })], hoje)).toHaveLength(1);
    expect(inscricoesAtivas([mk({ estado: 'inscrito' }), mk({ estado: 'inscrito', estado_atividade: 'cancelada' }), mk({ estado: 'inscrito', dia: '2026-12-01' })], hoje)).toHaveLength(1);
    expect(podeMudarDeIdeias([mk({ estado: 'nao_vai' }), mk({ estado: 'nao_vai', cheia: true }), mk({ estado: 'nao_vai', prazo: '2026-12-09' })], hoje)).toHaveLength(1);
  });

  test('calcularExtrasDoMes: a coluna «atividades» entra no total e cria entrada para quem só tem atividades', () => {
    const r = calcularExtrasDoMes(
      [{ aluno_id: 'a1', consumos: 1.2, dias_fora: 0, atividades: 8, total: 9.2 }, { aluno_id: 'a2', consumos: 0, dias_fora: 0, atividades: 5, total: 5 }],
      [], []
    );
    expect(r['a1']).toMatchObject({ consumos: 1.2, diasFora: 0, atividades: 8, total: 9.2 });
    expect(r['a2']).toMatchObject({ atividades: 5, total: 5, pago: false });
    expect(calcularExtrasDoMes([{ aluno_id: 'a3', consumos: 2, dias_fora: 1, total: 3 }], [])['a3'].atividades).toBe(0);
  });
});

// ------------------------------- ajudantes -------------------------------

async function criarUtilizadorAuth(email: string, password: string, appMetadata: Record<string, unknown>) {
  const { data, error } = await supabaseAdmin.auth.admin.createUser({ email, password, email_confirm: true });
  if (error) throw new Error(`criar utilizador ${email}: ${error.message}`);
  const id = data.user.id;
  const { error: metaError } = await supabaseAdmin.auth.admin.updateUserById(id, { app_metadata: appMetadata });
  if (metaError) throw new Error(`app_metadata ${email}: ${metaError.message}`);
  return id;
}

async function criarStaff(papel: string, nome: string): Promise<Conta> {
  const email = `${papel}-ativ-${SUFIXO}@zzteste.invalid`;
  const password = gerarPasswordSegura();
  const id = await criarUtilizadorAuth(email, password, { role: papel, centro_id: centroId });
  const { error } = await supabaseAdmin.from('staff').insert({ id, email, name: nome, role: papel, centro_id: centroId });
  if (error) throw new Error(`criar staff ${nome}: ${error.message}`);
  return { email, password, id, nome };
}

async function criarAluno(chave: string, nome: string, ano: number): Promise<Conta> {
  const email = `${chave}-ativ-${SUFIXO}@zzteste.invalid`;
  const password = gerarPasswordSegura();
  const id = await criarUtilizadorAuth(email, password, { centro_id: centroId });
  const { error } = await supabaseAdmin.from('alunos').insert({
    id, nome, email, email_encarregado: `enc-${email}`, data_nascimento: '2012-01-01', ano_escolar: ano, centro_id: centroId,
    ativo: true, sala_estudo: false, faz_explicacoes: true,
  });
  if (error) throw new Error(`criar aluno ${nome}: ${error.message}`);
  await definirFaturacaoAluno(supabaseAdmin, id, centroId, { mensalidadeBase: 0 });
  const { error: codErro } = await supabaseAdmin.rpc('definir_codigo_encarregado', { p_aluno_id: id, p_codigo: CODIGO[chave] });
  if (codErro) throw new Error(`definir código ${chave}: ${codErro.message}`);
  return { email, password, id, nome };
}

/** Atividade criada por chave de serviço (só para preparar): o gatilho força «rascunho», por isso o estado põe-se a seguir. */
async function criarAtividadeDireta(o: { nome: string; dia: string; prazo: string; estado: string; preco: number; vagas?: number | null }): Promise<string> {
  const { data, error } = await supabaseAdmin.from('atividades').insert({
    centro_id: centroId, nome: o.nome, dia: o.dia, hora_saida: '09:00', hora_regresso: '12:00', local: 'Jardim ZZ',
    preco: o.preco, vagas: o.vagas ?? null, anos: [8], prazo: o.prazo,
  }).select('id').single();
  if (error || !data) throw new Error(`criar atividade ${o.nome}: ${error?.message}`);
  if (o.estado !== 'rascunho') {
    const { error: e2 } = await supabaseAdmin.from('atividades').update({ estado: o.estado, convite_enviado_em: new Date().toISOString() }).eq('id', data.id);
    if (e2) throw new Error(`estado da atividade ${o.nome}: ${e2.message}`);
  }
  return data.id;
}

async function inscreverDireto(atividadeId: string, aluno: Conta, preco: number) {
  const { error } = await supabaseAdmin.from('atividades_inscricoes').insert({
    centro_id: centroId, atividade_id: atividadeId, aluno_id: aluno.id, estado: 'inscrito', preco_aplicado: preco, respondido_em: new Date().toISOString(),
    autorizacao_nome: `Encarregado de ${aluno.nome}`, autorizacao_origem: 'papel', autorizacao_em: new Date().toISOString(),
    autorizacao_texto: 'Texto de preparação do teste.',
  });
  if (error) throw new Error(`inscrever ${aluno.nome}: ${error.message}`);
}

async function inscricaoDe(atividadeId: string, aluno: Conta) {
  const { data, error } = await supabaseAdmin.from('atividades_inscricoes').select('*').eq('atividade_id', atividadeId).eq('aluno_id', aluno.id).maybeSingle();
  if (error) throw new Error(error.message);
  return data;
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

async function entrarComCodigo(p: Page, codigo: string) {
  await p.fill('input[inputMode="numeric"]', codigo);
  await p.getByRole('button', { name: /^entrar$/i }).click();
  await expect(p.getByTestId('resumo-mes')).toBeVisible({ timeout: 15_000 });
}

/** Sessão de família já desbloqueada na Área dos Encarregados. */
async function abrirFamilia(browser: Browser, conta: Conta, codigo: string) {
  const context = await browser.newContext({ viewport: { width: 420, height: 900 } });
  const page = await context.newPage();
  await loginUI(page, conta.email, conta.password);
  await page.goto(`${BASE_URL}/encarregados`, { waitUntil: 'networkidle' });
  await entrarComCodigo(page, codigo);
  return { context, page };
}

async function abrirStaff(browser: Browser, conta: Conta, destino: string) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  await loginUI(page, conta.email, conta.password);
  await page.goto(`${BASE_URL}${destino}`, { waitUntil: 'networkidle' });
  return { context, page };
}

test.describe.configure({ mode: 'serial' });

test.describe('Atividades extra — centro descartável ZZTESTE', () => {
  test.beforeAll(async () => {
    test.setTimeout(120_000);
    const saida = execFileSync(
      'node',
      ['novo-centro.mjs', '--nome', NOME_ZZTESTE, '--admin-email', ADMIN_EMAIL, '--admin-nome', 'Admin ZZTESTE Atividades'],
      { cwd: GESTAO_DIR, encoding: 'utf8' }
    );
    const m = saida.match(/centro_id = ([0-9a-f-]+)/);
    if (!m) throw new Error('novo-centro.mjs não devolveu centro_id: ' + saida);
    centroId = m[1];

    const { data: staffAdmin, error: staffAdminError } = await supabaseAdmin
      .from('staff').select('id').eq('centro_id', centroId).eq('role', 'admin').single();
    if (staffAdminError || !staffAdmin) throw new Error('não encontrei o staff admin criado pelo novo-centro.mjs');
    const passwordAdmin = gerarPasswordSegura();
    const { error: resetError } = await supabaseAdmin.auth.admin.updateUserById(staffAdmin.id, { password: passwordAdmin });
    if (resetError) throw new Error(`rodar password do admin: ${resetError.message}`);
    admin = { email: ADMIN_EMAIL, password: passwordAdmin, id: staffAdmin.id, nome: 'Admin' };

    secretaria = await criarStaff('secretaria', `Secretaria Ativ ${SUFIXO}`);
    professor = await criarStaff('professor', `Professor Ativ ${SUFIXO}`);

    a1 = await criarAluno('a1', `Aluno Um Ativ ${SUFIXO}`, 8);
    a2 = await criarAluno('a2', `Aluno Dois Ativ ${SUFIXO}`, 8);
    a3 = await criarAluno('a3', `Aluno Tres Ativ ${SUFIXO}`, 8);
    a4 = await criarAluno('a4', `Aluno Quatro Ativ ${SUFIXO}`, 3); // outro ano: nunca convidado para a atividade do 8.º
    a5 = await criarAluno('a5', `Aluno Cinco Ativ ${SUFIXO}`, 9); // outro ano: não é convidado para a atividade do 8.º

    // Cenário de dinheiro estável (nunca depende do dia do mês): atividade «realizada» no dia 1
    // do mês atual, inscrito A1, + mensalidade 55 € + um lanche de 1,20 € hoje.
    idCobrada = await criarAtividadeDireta({ nome: NOME_COBRADA, dia: PRIMEIRO_DO_MES, prazo: PRIMEIRO_DO_MES, estado: 'realizada', preco: 8 });
    await inscreverDireto(idCobrada, a1, 8);
    const { error: errMens } = await supabaseAdmin.from('mensalidades').insert({ centro_id: centroId, aluno_id: a1.id, ano: ANO_HOJE, mes: MES_HOJE, valor_esperado: 55, pago: false });
    if (errMens) throw new Error(`mensalidade: ${errMens.message}`);
    const { data: serv, error: errServ } = await supabaseAdmin.from('servicos').insert({ nome: NOME_LANCHE, preco: 1.2, centro_id: centroId }).select('id').single();
    if (errServ || !serv) throw new Error(`servico: ${errServ?.message}`);
    const { error: errCons } = await supabaseAdmin.from('consumos_diarios').insert({ aluno_id: a1.id, servico_id: serv.id, data_consumo: HOJE, preco_aplicado: 1.2, centro_id: centroId });
    if (errCons) throw new Error(`consumo: ${errCons.message}`);

    // Atividade de HOJE (convite enviado) com A2 e A3 inscritos, para Saiu/Regressou.
    idHoje = await criarAtividadeDireta({ nome: NOME_HOJE, dia: HOJE, prazo: HOJE, estado: 'convite_enviado', preco: 4 });
    await inscreverDireto(idHoje, a2, 4);
    await inscreverDireto(idHoje, a3, 4);

    // Atividade com o PRAZO JÁ PASSADO (mas ainda antes do dia): A2 e A5 inscritos.
    idPrazo = await criarAtividadeDireta({ nome: NOME_PRAZO, dia: DIA_PRAZO, prazo: PRAZO_PASSADO, estado: 'convite_enviado', preco: 5 });
    await inscreverDireto(idPrazo, a2, 5);
    await inscreverDireto(idPrazo, a5, 5);
  });

  test.afterAll(async () => {
    test.setTimeout(120_000);
    // As atividades apontam para o centro sem cascade: apagam-se primeiro (inscrições e registo vão por cascade).
    await supabaseAdmin.from('atividades').delete().eq('centro_id', centroId);
    execFileSync('node', ['apagar-centro.mjs', centroId, '--confirmo-apagar', NOME_ZZTESTE], { cwd: GESTAO_DIR, encoding: 'utf8' });
    const { data: resto } = await supabaseAdmin.from('config_centro').select('id').eq('id', centroId);
    expect(resto ?? []).toHaveLength(0);
    const { data: restoAtiv } = await supabaseAdmin.from('atividades').select('id').eq('centro_id', centroId);
    expect(restoAtiv ?? []).toHaveLength(0);
  });

  test('direção: cria rascunho, edita e envia o convite só aos alunos dos anos escolhidos', async ({ browser }) => {
    test.setTimeout(90_000);
    const { context, page } = await abrirStaff(browser, admin, '/admin/refeitorio');

    await expect(page.getByTestId('extras-separadores')).toBeVisible();
    await page.getByRole('link', { name: 'Atividades', exact: true }).click();
    await expect(page).toHaveURL(/\/admin\/refeitorio\/atividades$/);
    await expect(page.getByTestId('atividade-cartao').filter({ hasText: NOME_HOJE })).toHaveCount(1);

    await page.getByTestId('nova-atividade').click();
    await page.getByTestId('at-nome').fill(NOME_UI);
    await page.getByTestId('at-dia').fill(pt(DIA_UI));
    await page.getByTestId('at-saida').fill('14:00');
    await page.getByTestId('at-regresso').fill('17:30');
    await page.getByTestId('at-local').fill('Cinema ZZ');
    await page.getByTestId('at-preco').fill('8,00');
    await page.getByTestId('at-vagas').fill('2');
    await page.getByTestId('at-prazo').fill(pt(PRAZO_UI));

    // validação visível: sem anos não grava
    await page.getByTestId('at-guardar').click();
    await expect(page.getByText('Escolhe pelo menos um ano a que se destina.')).toBeVisible();
    await page.getByTestId('at-anos').getByRole('button', { name: '8.º', exact: true }).click();
    await page.getByTestId('at-guardar').click();

    await expect(page.getByTestId('atividade-titulo')).toHaveText(NOME_UI, { timeout: 15_000 });
    idUI = page.url().split('/').pop()!;
    await expect(page.getByTestId('atividade-estado')).toHaveText('Rascunho');
    await expect(page.getByText(/ainda não foi enviado nenhum convite/)).toBeVisible();

    // editar o rascunho (a nota)
    await page.getByTestId('editar-atividade').click();
    await page.getByTestId('at-nota').fill('Levar casaco.');
    await page.getByTestId('at-guardar').click();
    await expect(page.getByText('Levar casaco.')).toBeVisible();

    // enviar o convite
    await page.getByTestId('enviar-convite').click();
    await page.getByRole('button', { name: 'Enviar convite', exact: true }).last().click();
    await expect(page.getByText('Convite enviado a 3 alunos.')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId('atividade-estado')).toHaveText('Convite enviado');
    await expect(page.getByTestId('contador-por-responder')).toHaveText('3');
    await expect(page.getByTestId('contador-inscritos')).toHaveText('0');
    await expect(page.getByTestId('inscricao-linha')).toHaveCount(3);

    // depois do convite os termos congelam (aviso visível e campos desativados)
    await page.getByTestId('editar-atividade').click();
    await expect(page.getByText(/já não se mudam/)).toBeVisible();
    await expect(page.getByTestId('at-preco')).toBeDisabled();
    await page.getByRole('button', { name: 'Cancelar', exact: true }).click();

    const { data: linhas } = await supabaseAdmin.from('atividades_inscricoes').select('aluno_id, estado').eq('atividade_id', idUI);
    expect((linhas ?? []).map((l) => l.aluno_id).sort()).toEqual([a1.id, a2.id, a3.id].sort());
    expect((linhas ?? []).every((l) => l.estado === 'pendente')).toBe(true);
    expect(linhas?.some((l) => l.aluno_id === a4.id)).toBe(false);

    // o convite também chega às Mensagens das famílias
    const { data: msgs } = await supabaseAdmin.from('mensagens').select('aluno_id, texto').eq('centro_id', centroId).like('texto', 'Convite:%');
    expect((msgs ?? []).filter((x) => x.texto?.includes(NOME_UI))).toHaveLength(3);
    await context.close();
  });

  test('direção: «Lembrar quem não respondeu» (e só uma vez por 12 horas)', async ({ browser }) => {
    const { context, page } = await abrirStaff(browser, admin, `/admin/refeitorio/atividades/${idUI}`);
    await page.getByTestId('lembrar').click();
    await expect(page.getByText('Lembrete enviado a 3 famílias.')).toBeVisible({ timeout: 15_000 });
    const { data: msgs } = await supabaseAdmin.from('mensagens').select('aluno_id, texto').eq('centro_id', centroId).like('texto', 'Lembrete:%');
    expect(msgs ?? []).toHaveLength(3);
    await page.getByTestId('lembrar').click();
    await expect(page.getByText(/menos de 12 horas/)).toBeVisible();
    await context.close();
  });

  test('família: convite no topo, declaração obrigatória, CÓDIGO ERRADO não inscreve, código certo inscreve', async ({ browser }) => {
    test.setTimeout(90_000);
    const { context, page } = await abrirFamilia(browser, a1, CODIGO.a1);
    const convite = page.getByTestId('convite-atividade').filter({ hasText: NOME_UI });
    await expect(convite).toBeVisible();
    await expect(convite.getByTestId('convite-preco')).toHaveText('8,00 €');
    // o convite está ACIMA do «Resumo do mês»
    const caixaConvite = await convite.boundingBox();
    const caixaResumo = await page.getByTestId('resumo-mes').boundingBox();
    expect(caixaConvite!.y).toBeLessThan(caixaResumo!.y);

    await convite.getByTestId('convite-inscrever').click();
    const dialogo = page.getByTestId('dialogo-atividade');
    await expect(dialogo.getByTestId('texto-autorizacao')).toContainText(a1.nome);
    await expect(dialogo.getByTestId('texto-autorizacao')).toContainText(pt(DIA_UI));
    await expect(dialogo.getByTestId('texto-autorizacao')).toContainText('14:00');
    await expect(dialogo.getByTestId('texto-autorizacao')).toContainText('Cinema ZZ');

    await dialogo.getByTestId('atividade-nome').fill('Pai do A1');
    await dialogo.getByTestId('atividade-codigo').fill(CODIGO.a1);
    await dialogo.getByTestId('atividade-confirmar').click();
    await expect(dialogo.getByTestId('atividade-erro')).toContainText('Marca a declaração');

    await dialogo.getByTestId('atividade-declaracao').check();
    await dialogo.getByTestId('atividade-codigo').fill('0000');
    await dialogo.getByTestId('atividade-confirmar').click();
    await expect(dialogo.getByTestId('atividade-erro')).toContainText('Código incorreto');
    expect((await inscricaoDe(idUI, a1))?.estado).toBe('pendente');

    await dialogo.getByTestId('atividade-codigo').fill(CODIGO.a1);
    await dialogo.getByTestId('atividade-confirmar').click();
    await expect(page.getByText('Inscrição e autorização registadas.')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId('convite-atividade').filter({ hasText: NOME_UI })).toHaveCount(0);
    await expect(page.getByTestId('atividade-inscrita').filter({ hasText: NOME_UI })).toBeVisible();

    const insc = await inscricaoDe(idUI, a1);
    expect(insc).toMatchObject({ estado: 'inscrito', autorizacao_nome: 'Pai do A1', autorizacao_origem: 'familia', autorizacao_por: a1.id });
    expect(Number(insc.preco_aplicado)).toBe(8);
    expect(insc.autorizacao_texto).toContain(a1.nome);
    expect(insc.autorizacao_texto).toContain('Cinema ZZ');
    expect(insc.autorizacao_em).toBeTruthy();
    await context.close();
  });

  test('família: segunda inscrição enche as vagas; a terceira vê «sem vagas» (ecrã e servidor)', async ({ browser }) => {
    test.setTimeout(90_000);
    const f2 = await abrirFamilia(browser, a2, CODIGO.a2);
    const convite2 = f2.page.getByTestId('convite-atividade').filter({ hasText: NOME_UI });
    await convite2.getByTestId('convite-inscrever').click();
    const d2 = f2.page.getByTestId('dialogo-atividade');
    await d2.getByTestId('atividade-nome').fill('Pai do A2');
    await d2.getByTestId('atividade-declaracao').check();
    await d2.getByTestId('atividade-codigo').fill(CODIGO.a2);
    await d2.getByTestId('atividade-confirmar').click();
    await expect(f2.page.getByText('Inscrição e autorização registadas.')).toBeVisible({ timeout: 15_000 });
    await f2.context.close();

    const f3 = await abrirFamilia(browser, a3, CODIGO.a3);
    const convite3 = f3.page.getByTestId('convite-atividade').filter({ hasText: NOME_UI });
    await expect(convite3.getByTestId('convite-cheia')).toBeVisible();
    await expect(convite3.getByTestId('convite-inscrever')).toBeDisabled();
    await f3.context.close();

    // o servidor também recusa (mesmo com tudo certo, saltando o ecrã)
    const cliente3 = await sessaoComo(a3);
    const { data, error } = await cliente3.rpc('responder_atividade', { p_atividade: idUI, p_vai: true, p_codigo: CODIGO.a3, p_nome: 'Pai do A3', p_declaracao: true });
    expect(error).toBeNull();
    expect(data).toMatchObject({ ok: false, erro: 'sem_vagas' });
    expect((await inscricaoDe(idUI, a3))?.estado).toBe('pendente');
  });

  test('família: cancelar ATÉ ao prazo é grátis, liberta a vaga; «Não vai»; e pode mudar de ideias', async ({ browser }) => {
    test.setTimeout(90_000);
    const f1 = await abrirFamilia(browser, a1, CODIGO.a1);
    const cartao = f1.page.getByTestId('atividade-inscrita').filter({ hasText: NOME_UI });
    await cartao.getByTestId('atividade-cancelar').click();
    const dialogo = f1.page.getByTestId('dialogo-atividade');
    await expect(dialogo.getByTestId('cancelar-aviso')).toContainText('sem qualquer custo');
    await dialogo.getByTestId('atividade-codigo').fill('1111');
    await dialogo.getByTestId('atividade-confirmar').click();
    await expect(dialogo.getByTestId('atividade-erro')).toContainText('Código incorreto');
    expect((await inscricaoDe(idUI, a1))?.estado).toBe('inscrito');
    await dialogo.getByTestId('atividade-codigo').fill(CODIGO.a1);
    await dialogo.getByTestId('atividade-confirmar').click();
    await expect(f1.page.getByText('Inscrição cancelada, sem custo.')).toBeVisible({ timeout: 15_000 });
    expect(await inscricaoDe(idUI, a1)).toMatchObject({ estado: 'cancelado', cancelado_origem: 'familia' });
    await expect(f1.page.getByTestId('atividade-nao-vai').filter({ hasText: NOME_UI })).toBeVisible(); // ainda a tempo de mudar de ideias
    await f1.context.close();

    // vaga libertada: a A3 já pode dizer que não vai
    const f3 = await abrirFamilia(browser, a3, CODIGO.a3);
    const convite3 = f3.page.getByTestId('convite-atividade').filter({ hasText: NOME_UI });
    await expect(convite3.getByTestId('convite-cheia')).toHaveCount(0);
    await convite3.getByTestId('convite-nao-vai').click();
    const d3 = f3.page.getByTestId('dialogo-atividade');
    await d3.getByTestId('atividade-codigo').fill(CODIGO.a3);
    await d3.getByTestId('atividade-confirmar').click();
    await expect(f3.page.getByText('Registado: não vai.')).toBeVisible({ timeout: 15_000 });
    expect((await inscricaoDe(idUI, a3))?.estado).toBe('nao_vai');
    await f3.context.close();
  });

  test('direção: contadores, quem autorizou e quando, inscrição em papel, vagas e «…» por aluno', async ({ browser }) => {
    test.setTimeout(120_000);
    const { context, page } = await abrirStaff(browser, admin, `/admin/refeitorio/atividades/${idUI}`);
    await expect(page.getByTestId('contador-inscritos')).toHaveText('1');
    await expect(page.getByTestId('contador-por-responder')).toHaveText('0');
    await expect(page.getByTestId('contador-nao-vao')).toHaveText('2');
    await expect(page.getByTestId('contador-total')).toHaveText('8,00 €');
    await expect(page.getByTestId('atividade-vagas')).toHaveText('1/2 vagas');
    await expect(page.getByTestId('lembrar')).toHaveCount(0); // ninguém por responder

    const linhaA2 = page.getByTestId('inscricao-linha').filter({ hasText: a2.nome });
    await expect(linhaA2.getByTestId('autorizacao')).toContainText('Autorizou Pai do A2');
    await expect(linhaA2.getByTestId('autorizacao')).toContainText('família');
    await expect(linhaA2.getByTestId('autorizacao')).toContainText(/\d\d\/\d\d\/\d{4} \d\d:\d\d/);

    // filtros
    await page.getByTestId('filtro-inscritos').click();
    await expect(page.getByTestId('inscricao-linha')).toHaveCount(1);
    await page.getByTestId('filtro-nao_vao').click();
    await expect(page.getByTestId('inscricao-linha')).toHaveCount(2);
    await page.getByTestId('filtro-todos').click();

    // inscrição em papel (A1 tinha cancelado): fica registada como «em papel»
    await page.getByTestId('inscrever-aluno').click();
    await page.getByTestId('inscrever-pesquisa').fill(a1.nome);
    await page.getByTestId('inscrever-opcao').filter({ hasText: a1.nome }).click();
    await page.getByTestId('inscrever-nome').fill('Mae do A1 Papel');
    await page.getByTestId('inscrever-confirmar').click();
    await expect(page.getByText('Aluno inscrito.')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId('contador-inscritos')).toHaveText('2');
    await expect(page.getByTestId('atividade-vagas')).toHaveText('2/2 vagas');
    expect(await inscricaoDe(idUI, a1)).toMatchObject({ estado: 'inscrito', autorizacao_nome: 'Mae do A1 Papel', autorizacao_origem: 'papel', autorizacao_por: admin.id });
    await expect(page.getByTestId('inscricao-linha').filter({ hasText: a1.nome }).getByTestId('autorizacao')).toContainText('em papel (direção)');

    // vagas esgotadas também para a direção
    await page.getByTestId('inscrever-aluno').click();
    await page.getByTestId('inscrever-pesquisa').fill(a3.nome);
    await page.getByTestId('inscrever-opcao').filter({ hasText: a3.nome }).click();
    await page.getByTestId('inscrever-nome').fill('Pai do A3 Papel');
    await page.getByTestId('inscrever-confirmar').click();
    await expect(page.getByText('Não há vagas.')).toBeVisible();
    expect((await inscricaoDe(idUI, a3))?.estado).toBe('nao_vai');
    await page.getByRole('button', { name: 'Fechar' }).click();

    // «…» → cancelar inscrição do A1 (sem cobrar)
    await page.getByTestId('inscricao-linha').filter({ hasText: a1.nome }).getByTestId('inscricao-menu').click();
    await page.getByTestId('menu-cancelar').click();
    await page.getByTestId('confirmar-acao-inscricao').click();
    await expect(page.getByText('Inscrição cancelada.')).toBeVisible({ timeout: 15_000 });
    expect(await inscricaoDe(idUI, a1)).toMatchObject({ estado: 'cancelado', cancelado_origem: 'direcao' });
    await expect(page.getByTestId('contador-total')).toHaveText('8,00 €');

    // lista das atividades: contagens no cartão
    await page.goto(`${BASE_URL}/admin/refeitorio/atividades`, { waitUntil: 'networkidle' });
    await expect(page.getByTestId('atividade-cartao').filter({ hasText: NOME_UI })).toContainText('1 inscrito · 0 por responder');
    await context.close();
  });

  test('direção: cancelar com a opção «cobrar» deixa a inscrição cobrada (cancelado tarde)', async ({ browser }) => {
    test.setTimeout(90_000);
    const { context, page } = await abrirStaff(browser, admin, `/admin/refeitorio/atividades/${idPrazo}`);
    await expect(page.getByTestId('lembrar')).toHaveCount(0); // o prazo já passou
    await expect(page.getByTestId('contador-inscritos')).toHaveText('2');
    await page.getByTestId('inscricao-linha').filter({ hasText: a5.nome }).getByTestId('inscricao-menu').click();
    await page.getByTestId('menu-cancelar').click();
    await page.getByTestId('cobrar').check();
    await page.getByTestId('confirmar-acao-inscricao').click();
    await expect(page.getByText('Inscrição cancelada.')).toBeVisible({ timeout: 15_000 });
    expect(await inscricaoDe(idPrazo, a5)).toMatchObject({ estado: 'cancelado_tarde', cancelado_origem: 'direcao' });
    // cancelado tarde continua a contar no total a cobrar (A2 5 + A5 5)
    await expect(page.getByTestId('contador-total')).toHaveText('10,00 €');
    await context.close();
  });

  test('família: cancelar DEPOIS do prazo avisa que é cobrado e fica cobrado', async ({ browser }) => {
    test.setTimeout(90_000);
    const f2 = await abrirFamilia(browser, a2, CODIGO.a2);
    const cartao = f2.page.getByTestId('atividade-inscrita').filter({ hasText: NOME_PRAZO });
    await cartao.getByTestId('atividade-cancelar').click();
    const dialogo = f2.page.getByTestId('dialogo-atividade');
    await expect(dialogo.getByTestId('cancelar-aviso')).toContainText('fica cobrado');
    await expect(dialogo.getByTestId('cancelar-aviso')).toContainText('5,00 €');
    await dialogo.getByTestId('atividade-codigo').fill(CODIGO.a2);
    await dialogo.getByTestId('atividade-confirmar').click();
    await expect(f2.page.getByText('Inscrição cancelada. O valor fica cobrado.')).toBeVisible({ timeout: 15_000 });
    expect(await inscricaoDe(idPrazo, a2)).toMatchObject({ estado: 'cancelado_tarde', cancelado_origem: 'familia' });
    await f2.context.close();

    // e o servidor devolve-o como cobrado no mês da atividade
    const cliente = await sessaoComo(a2);
    const [ano, mes] = DIA_PRAZO.split('-').map(Number);
    const { data } = await cliente.rpc('atividades_cobradas_mes', { p_ano: ano, p_mes: mes });
    expect(data).toEqual(expect.arrayContaining([expect.objectContaining({ nome: NOME_PRAZO, cancelada_tarde: true })]));
    expect(Number((data as any[]).find((l) => l.nome === NOME_PRAZO).valor)).toBe(5);
  });

  test('Hoje: o bloco da atividade do dia, com Saiu/Regressou (um a um e todos) e o selo «fora do centro»', async ({ browser }) => {
    test.skip(pertoDaMeiaNoite(), 'Perto da meia-noite de Lisboa «hoje» pode mudar a meio do teste (as marcações só valem no próprio dia).');
    test.setTimeout(120_000);
    const prof = await abrirStaff(browser, professor, '/admin');
    const bloco = prof.page.getByTestId('atividade-hoje').filter({ hasText: NOME_HOJE });
    await expect(bloco).toBeVisible({ timeout: 20_000 });
    await expect(bloco.getByTestId('hoje-inscrito')).toHaveCount(2);
    await expect(bloco.getByTestId('hoje-fora-do-centro')).toHaveText('0 fora do centro');

    await bloco.getByTestId('hoje-inscrito').filter({ hasText: a2.nome }).getByTestId('hoje-saiu').click();
    await expect(bloco.getByTestId('hoje-fora-do-centro')).toHaveText('1 fora do centro');
    expect(await inscricaoDe(idHoje, a2)).toMatchObject({ saiu_por: professor.id });
    expect((await inscricaoDe(idHoje, a2))?.saiu_em).toBeTruthy();

    // secretaria vê o mesmo bloco e faz «Saíram todos» (só a quem ainda não saiu)
    const sec = await abrirStaff(browser, secretaria, '/admin');
    const blocoSec = sec.page.getByTestId('atividade-hoje').filter({ hasText: NOME_HOJE });
    await expect(blocoSec.getByTestId('hoje-fora-do-centro')).toHaveText('1 fora do centro', { timeout: 20_000 });
    await blocoSec.getByTestId('hoje-saiu-todos').click();
    await expect(blocoSec.getByTestId('hoje-fora-do-centro')).toHaveText('2 fora do centro');
    expect((await inscricaoDe(idHoje, a3))?.saiu_em).toBeTruthy();
    await sec.context.close();

    // professor: um a um e depois «Regressaram todos»
    await prof.page.reload({ waitUntil: 'networkidle' });
    const bloco2 = prof.page.getByTestId('atividade-hoje').filter({ hasText: NOME_HOJE });
    await bloco2.getByTestId('hoje-inscrito').filter({ hasText: a3.nome }).getByTestId('hoje-regressou').click();
    await expect(bloco2.getByTestId('hoje-fora-do-centro')).toHaveText('1 fora do centro');
    await bloco2.getByTestId('hoje-regressou-todos').click();
    await expect(bloco2.getByTestId('hoje-fora-do-centro')).toHaveText('0 fora do centro');
    expect((await inscricaoDe(idHoje, a2))?.regressou_em).toBeTruthy();
    expect((await inscricaoDe(idHoje, a3))?.regressou_em).toBeTruthy();
    await prof.context.close();

    // nada disto mexe em presenças
    const { data: presencas } = await supabaseAdmin.from('diario_bordo').select('id').eq('centro_id', centroId);
    expect(presencas ?? []).toHaveLength(0);
  });

  test('professor: entra na página da atividade (sem valores nem botões da direção), não no resto dos Extras', async ({ browser }) => {
    test.setTimeout(90_000);
    const { context, page } = await abrirStaff(browser, professor, '/admin/refeitorio');
    await expect(page).not.toHaveURL(/\/admin\/refeitorio/);

    await page.goto(`${BASE_URL}/admin/refeitorio/atividades/${idHoje}`, { waitUntil: 'networkidle' });
    await expect(page.getByTestId('atividade-titulo')).toHaveText(NOME_HOJE);
    await expect(page.getByTestId('contador-inscritos')).toHaveText('2');
    await expect(page.getByTestId('contador-total')).toHaveCount(0);
    await expect(page.getByTestId('inscrever-aluno')).toHaveCount(0);
    await expect(page.getByTestId('enviar-convite')).toHaveCount(0);
    await expect(page.getByTestId('cancelar-atividade')).toHaveCount(0);
    await expect(page.getByTestId('saiu-todos')).toBeVisible(); // marcar saiu/regressou é permitido
    await expect(page.locator('main').last()).not.toContainText('€');

    // o servidor também não lhe mostra valores
    const cliente = await sessaoComo(professor);
    const { data } = await cliente.rpc('atividades_cobradas_mes', { p_ano: ANO_HOJE, p_mes: MES_HOJE });
    expect(data ?? []).toHaveLength(0);
    // nem rascunhos
    const rascunho = await criarAtividadeDireta({ nome: `Rascunho ZZ ${SUFIXO}`, dia: DIA_UI, prazo: PRAZO_UI, estado: 'rascunho', preco: 1 });
    const { data: vistas } = await cliente.from('atividades').select('id').eq('id', rascunho);
    expect(vistas ?? []).toHaveLength(0);
    // e não cria atividades
    const { error: errCriar } = await cliente.from('atividades').insert({ centro_id: centroId, nome: 'X', dia: DIA_UI, hora_saida: '10:00', hora_regresso: '11:00', local: 'Y', preco: 0, anos: [8], prazo: PRAZO_UI });
    expect(errCriar).not.toBeNull();
    await context.close();
  });

  test('Resumo do mês e Pagamentos: o total inclui a atividade UMA vez (sem contagem dupla)', async ({ browser }) => {
    test.setTimeout(90_000);
    // 55 (mensalidade) + 1,20 (lanche) + 8,00 (atividade) = 64,20 €; extras = 9,20 €
    const f1 = await abrirFamilia(browser, a1, CODIGO.a1);
    await expect(f1.page.getByTestId('total-mes')).toHaveText('64,20 €', { timeout: 15_000 });
    await expect(f1.page.getByTestId('extras-total')).toHaveText('9,20 €');
    await f1.page.getByRole('button', { name: 'Ver detalhe' }).click();
    const linhaAtividade = f1.page.getByTestId('extras-atividade-linha');
    await expect(linhaAtividade).toHaveCount(1);
    await expect(linhaAtividade).toContainText(`Atividades · ${NOME_COBRADA}`);
    await expect(linhaAtividade).toContainText('8,00 €');
    await expect(f1.page.getByTestId('extras-lista')).toContainText(NOME_LANCHE);
    await f1.context.close();

    // o servidor: resumo e extras do encarregado somam o mesmo
    const cliente1 = await sessaoComo(a1);
    const { data: resumo } = await cliente1.rpc('resumo_mes_encarregado', { p_ano: ANO_HOJE, p_mes: MES_HOJE });
    const { data: extrasEnc } = await cliente1.rpc('extras_mes_encarregado', { p_ano: ANO_HOJE, p_mes: MES_HOJE });
    expect(Number(resumo.atividades.total)).toBe(8);
    expect(resumo.atividades.linhas).toHaveLength(1);
    expect(Number(resumo.extras.total)).toBeCloseTo(1.2, 2); // consumos, sem atividades
    expect(Number(resumo.total_mes)).toBeCloseTo(64.2, 2);
    expect(Number(extrasEnc.total)).toBeCloseTo(9.2, 2);
    expect(Number(extrasEnc.atividades_total)).toBe(8);

    // Pagamentos (direção)
    const { context, page } = await abrirStaff(browser, admin, '/admin/pagamentos');
    const linha = page.locator('tr', { hasText: a1.nome });
    await expect(linha.getByTestId('extras-total')).toHaveText('9,20 €', { timeout: 20_000 });
    await expect(linha.getByTestId('extras-atividades')).toContainText('8,00 €');
    const textoTopo = (await page.getByTestId('resumo-extras-esperado').textContent()) ?? '';
    await context.close();

    const clienteAdmin = await sessaoComo(admin);
    const { data: linhas } = await clienteAdmin.rpc('extras_do_mes', { p_ano: ANO_HOJE, p_mes: MES_HOJE });
    // O total do topo = soma do servidor (extras_do_mes), uma só vez: sem contagem dupla das atividades.
    // Inclui alunos sem linha de mensalidade (A2/A3 com atividades), que a lista não mostra.
    const somaServidor = (linhas as any[]).reduce((acc, l) => acc + Number(l.total), 0);
    const topo = Number(textoTopo.replace(/[^\d,]/g, '').replace(',', '.'));
    expect(topo).toBeCloseTo(somaServidor, 2);
    const somaAtividades = (linhas as any[]).reduce((acc, l) => acc + Number(l.atividades), 0);
    const somaConsumos = (linhas as any[]).reduce((acc, l) => acc + Number(l.consumos) + Number(l.dias_fora), 0);
    expect(somaServidor).toBeCloseTo(somaAtividades + somaConsumos, 2);
    const lA1 = (linhas as any[]).find((l) => l.aluno_id === a1.id);
    expect(Number(lA1.atividades)).toBe(8);
    expect(Number(lA1.total)).toBeCloseTo(9.2, 2);
  });

  test('agenda do aluno: mostra as atividades em que está inscrito (e só essas)', async ({ browser }) => {
    test.setTimeout(90_000);
    const context = await browser.newContext({ viewport: { width: 420, height: 900 } });
    const page = await context.newPage();
    await loginUI(page, a2.email, a2.password);
    await page.goto(`${BASE_URL}/agenda`, { waitUntil: 'networkidle' });
    const lista = page.getByTestId('agenda-atividades');
    await expect(lista).toBeVisible({ timeout: 15_000 });
    await expect(lista).toContainText(NOME_UI);
    await expect(lista).toContainText(NOME_HOJE);
    await expect(lista).not.toContainText(NOME_PRAZO); // cancelou (cobrado): já não está inscrito
    await expect(page.getByTestId('agenda-marca-atividade').first()).toBeVisible(); // hoje tem a visita
    await context.close();

    const ctx1 = await browser.newContext({ viewport: { width: 420, height: 900 } });
    const p1 = await ctx1.newPage();
    await loginUI(p1, a1.email, a1.password);
    await p1.goto(`${BASE_URL}/agenda`, { waitUntil: 'networkidle' });
    await expect(p1.getByText('Próximos testes')).toBeVisible({ timeout: 15_000 });
    await expect(p1.locator('main').last()).not.toContainText(NOME_UI); // A1 cancelou
    await ctx1.close();
  });

  test('segurança: sem o código nada escreve; o aluno não mexe nas tabelas nem vê as dos outros', async () => {
    // código em formato inválido nem chega a contar tentativas
    const c3 = await sessaoComo(a3);
    const { data: semCodigo } = await c3.rpc('responder_atividade', { p_atividade: idUI, p_vai: true, p_codigo: 'abcd', p_nome: 'Pai', p_declaracao: true });
    expect(semCodigo).toMatchObject({ ok: false, erro: 'codigo_invalido' });
    const { data: codigoErrado } = await c3.rpc('responder_atividade', { p_atividade: idUI, p_vai: true, p_codigo: '0001', p_nome: 'Pai', p_declaracao: true });
    expect(codigoErrado).toMatchObject({ ok: false, erro: 'codigo_errado' });

    // aluno de outro ano nunca foi convidado
    const c4 = await sessaoComo(a4);
    const { data: naoConvidado } = await c4.rpc('responder_atividade', { p_atividade: idUI, p_vai: true, p_codigo: CODIGO.a4, p_nome: 'Pai A4', p_declaracao: true });
    expect(naoConvidado).toMatchObject({ ok: false, erro: 'nao_convidado' });
    expect(await inscricaoDe(idUI, a4)).toBeNull();

    // escrita direta nas tabelas: recusada (A3 continua «não vai»)
    await c3.from('atividades_inscricoes').update({ estado: 'inscrito', preco_aplicado: 0 }).eq('atividade_id', idUI);
    await c3.from('atividades_inscricoes').insert({ centro_id: centroId, atividade_id: idUI, aluno_id: a3.id, estado: 'pendente' });
    expect((await inscricaoDe(idUI, a3))?.estado).toBe('nao_vai');

    // só vê as suas inscrições
    const { data: minhas } = await c3.from('atividades_inscricoes').select('aluno_id');
    expect((minhas ?? []).every((l) => l.aluno_id === a3.id)).toBe(true);
    expect((minhas ?? []).length).toBeGreaterThan(0);

    // nem sequer por uma inscrição de outro aluno
    const cA2 = await sessaoComo(a2);
    const { data: noutro } = await cA2.rpc('cancelar_inscricao_atividade_familia', { p_atividade: idHoje, p_codigo: CODIGO.a2 });
    expect(noutro).toMatchObject({ ok: false }); // hoje não se cancela por aqui
    expect((await inscricaoDe(idHoje, a3))?.estado).toBe('inscrito');

    // a direção não cria inscrições à mão pelo cliente
    const cAdmin = await sessaoComo(admin);
    const { error: errInsc } = await cAdmin.from('atividades_inscricoes').insert({ centro_id: centroId, atividade_id: idUI, aluno_id: a4.id, estado: 'pendente' });
    expect(errInsc).not.toBeNull();
    // e só o aluno decide nas funções da família
    const { data: respAdmin } = await cAdmin.rpc('responder_atividade', { p_atividade: idUI, p_vai: false, p_codigo: '1234' });
    expect(respAdmin).toMatchObject({ ok: false });
    expect((await inscricaoDe(idUI, a4))).toBeNull();
  });
});
