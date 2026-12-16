import { test, type Page } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import { randomInt } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { addDays, format } from 'date-fns';
import dotenv from 'dotenv';

import { GESTAO_DIR } from './helpers/gestaoDir';
import { getHojeLisboa } from '../lib/dataLisboa';
import { gerarToken, hashToken } from '../lib/ficha/token';
dotenv.config({ path: '.env.local' });

// Capturas do lote 2b da fase 2 do visual «Caderno» (lado do aluno, Área dos
// encarregados, ficha por link, diálogo de confirmação, campo de data).
// Só corre com CAPTURAS_DIR definido. Centro descartável ZZTESTE com dados de
// exemplo (novo-centro.mjs / apagar-centro.mjs), nunca o Trupe Lias nem o Demo.

const BASE_URL = process.env.BASE_URL || 'http://localhost:3000';
const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const CHARS_PASSWORD = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
const CAPTURAS_DIR = process.env.CAPTURAS_DIR;
const gerarPasswordSegura = (n = 14) => Array.from({ length: n }, () => CHARS_PASSWORD[randomInt(0, CHARS_PASSWORD.length)]).join('');

const supabaseAdmin = createClient(SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { autoRefreshToken: false, persistSession: false },
});

const SUFIXO = String(Date.now());
const NOME_ZZTESTE = `ZZTESTE Capturas2b ${SUFIXO}`;
const ADMIN_EMAIL = `admin-capturas2b-${SUFIXO}@zzteste.invalid`;
const HOJE = getHojeLisboa();
const HOJE_DATE = new Date(`${HOJE}T00:00:00`);
const iso = (d: Date) => format(d, 'yyyy-MM-dd');
const CODIGO = '1234';

type Conta = { email: string; password: string; id: string; nome: string };
let centroId: string;
let admin: Conta;
let prof: Conta;
let aluno: Conta;
let ficha: { token: string };
let disciplinaIds: number[] = [];
const limpeza: Array<() => unknown> = [];
const avisos: string[] = [];
const relatorio: string[] = [];

async function tentar(nome: string, fn: () => Promise<unknown>) {
  try { await fn(); } catch (e: any) { avisos.push(`${nome}: ${e?.message ?? e}`); }
}

async function criarUtilizador(email: string, password: string, appMetadata: Record<string, unknown>) {
  const { data, error } = await supabaseAdmin.auth.admin.createUser({ email, password, email_confirm: true });
  if (error) throw new Error(`criar utilizador ${email}: ${error.message}`);
  const id = data.user.id;
  limpeza.push(() => supabaseAdmin.auth.admin.deleteUser(id));
  const { error: e2 } = await supabaseAdmin.auth.admin.updateUserById(id, { app_metadata: appMetadata });
  if (e2) throw new Error(`app_metadata ${email}: ${e2.message}`);
  return id;
}

async function loginUI(p: Page, email: string, password: string) {
  await p.goto(`${BASE_URL}/login`, { waitUntil: 'networkidle' });
  await p.fill('input[name="identificador"]', email);
  await p.fill('input[type="password"]', password);
  await p.click('button[type="submit"]');
  await p.waitForFunction(() => !location.pathname.startsWith('/login'), { timeout: 20_000 }).catch(() => {});
}

async function esperar(p: Page) {
  await p.waitForLoadState('networkidle').catch(() => {});
  await p.waitForFunction(() => !document.querySelector('.animate-spin'), { timeout: 15_000 }).catch(() => {});
  await p.waitForTimeout(400);
}

/** Captura o estado atual (sem navegar) a 1280 e a 400 px. */
async function fotografar(p: Page, nome: string) {
  for (const [rotulo, largura, altura] of [['1280', 1280, 900], ['400', 400, 860]] as const) {
    await p.setViewportSize({ width: largura, height: altura });
    await p.waitForTimeout(250);
    const semScroll = await p.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1);
    relatorio.push(`${nome} @${rotulo}: ${semScroll ? 'sem scroll lateral' : 'SCROLL LATERAL'}`);
    if (CAPTURAS_DIR) await p.screenshot({ path: path.join(CAPTURAS_DIR, `${nome}-${rotulo}.png`), fullPage: true });
  }
}

/** Navega e captura a 1280 e a 400 px. */
async function capturarEcra(p: Page, nome: string, url: string) {
  for (const [rotulo, largura, altura] of [['1280', 1280, 900], ['400', 400, 860]] as const) {
    await p.setViewportSize({ width: largura, height: altura });
    await p.goto(`${BASE_URL}${url}`, { waitUntil: 'networkidle' });
    await esperar(p);
    const semScroll = await p.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1);
    relatorio.push(`${nome} @${rotulo}: ${semScroll ? 'sem scroll lateral' : 'SCROLL LATERAL'}`);
    if (CAPTURAS_DIR) await p.screenshot({ path: path.join(CAPTURAS_DIR, `${nome}-${rotulo}.png`), fullPage: true });
  }
}

test.describe.configure({ mode: 'serial' });

test.describe('Capturas do lote 2b — centro descartável ZZTESTE', () => {
  test.skip(!CAPTURAS_DIR, 'Só corre com CAPTURAS_DIR definido (capturas de ecrã).');

  test.beforeAll(async () => {
    test.setTimeout(240_000);
    const saida = execFileSync(
      'node',
      ['novo-centro.mjs', '--nome', NOME_ZZTESTE, '--admin-email', ADMIN_EMAIL, '--admin-nome', 'Admin ZZTESTE Capturas2b'],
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

    // Professora
    const emailProf = `prof-capturas2b-${SUFIXO}@zzteste.invalid`;
    const pwProf = gerarPasswordSegura();
    const idProf = await criarUtilizador(emailProf, pwProf, { role: 'professor', centro_id: centroId });
    await supabaseAdmin.from('staff').insert({ id: idProf, email: emailProf, name: `Ana Beatriz Fernandes ${SUFIXO.slice(-4)}`, role: 'professor', centro_id: centroId });
    limpeza.push(() => supabaseAdmin.from('staff').delete().eq('id', idProf));
    prof = { email: emailProf, password: pwProf, id: idProf, nome: 'Ana Beatriz' };

    // Disciplinas (grelha do check-in)
    for (const nome of ['Matemática', 'Português', 'Inglês', 'Física e Química', 'Geografia', 'Estudo acompanhado']) {
      const { data, error } = await supabaseAdmin.from('subjects').insert({ name: nome, centro_id: centroId }).select('id').single();
      if (error) throw new Error(`disciplina ${nome}: ${error.message}`);
      disciplinaIds.push(data.id);
      limpeza.push(() => supabaseAdmin.from('subjects').delete().eq('id', data.id));
    }

    // Aluno (conta partilhada com a família)
    const emailAluno = `maria-capturas2b-${SUFIXO}@zzteste.invalid`;
    const pwAluno = gerarPasswordSegura();
    const idAluno = await criarUtilizador(emailAluno, pwAluno, { centro_id: centroId });
    const { error: eA } = await supabaseAdmin.from('alunos').insert({
      id: idAluno, nome: 'Maria Leonor Albuquerque de Sousa e Castro', email: emailAluno, email_encarregado: `enc-${idAluno}@zzteste.invalid`,
      data_nascimento: '2012-01-01', ano_escolar: 8, centro_id: centroId, ativo: true, sala_estudo: true, faz_explicacoes: true, saida_autorizada: false,
    });
    if (eA) throw new Error(`aluno: ${eA.message}`);
    limpeza.push(() => supabaseAdmin.from('alunos').delete().eq('id', idAluno));
    aluno = { email: emailAluno, password: pwAluno, id: idAluno, nome: 'Maria Leonor' };

    await tentar('código dos encarregados', async () => {
      const { error } = await supabaseAdmin.rpc('definir_codigo_encarregado', { p_aluno_id: idAluno, p_codigo: CODIGO });
      if (error) throw new Error(error.message);
    });

    // Pagamento: IBAN do centro, mensalidade deste mês e do anterior
    await tentar('IBAN', async () => {
      const { error } = await supabaseAdmin.from('config_centro').update({ iban: 'PT50000201231234567890154', iban_beneficiario: 'Centro de Estudos Exemplo, Lda.', dia_limite_mensalidade: 8 }).eq('id', centroId);
      if (error) throw new Error(error.message);
    });
    const [ano, mes] = HOJE.split('-').map(Number);
    await tentar('mensalidades', async () => {
      const anterior = mes === 1 ? { ano: ano - 1, mes: 12 } : { ano, mes: mes - 1 };
      const { error } = await supabaseAdmin.from('mensalidades').insert([
        { centro_id: centroId, aluno_id: idAluno, ano, mes, valor_esperado: 1222, pago: false },
        { centro_id: centroId, aluno_id: idAluno, ano: anterior.ano, mes: anterior.mes, valor_esperado: 95, pago: true },
      ]);
      if (error) throw new Error(error.message);
    });
    await tentar('preço das explicações', async () => {
      const { error } = await supabaseAdmin.from('precos_explicacoes_ciclo').insert({ centro_id: centroId, ciclo: '3_ciclo', alunos_a_partir_de: 1, tipo: 'fixo', valor: 20 });
      if (error) throw new Error(error.message);
    });

    // Explicações: duas já dadas neste mês, duas por vir (uma cancelável)
    const criarSessao = async (dia: string, hora: string, dado: boolean) => {
      const { data: exp, error } = await supabaseAdmin.from('explicacoes').insert({
        centro_id: centroId, professor_id: idProf, disciplina_id: disciplinaIds[0], data: dia, hora_inicio: hora,
        created_by: idProf, horas_dadas: 1, dado, duracao_prevista_horas: 1,
      }).select('id').single();
      if (error) throw new Error(`sessão ${dia}: ${error.message}`);
      const { error: e2 } = await supabaseAdmin.from('explicacoes_alunos').insert({ explicacao_id: exp.id, aluno_id: idAluno });
      if (e2) throw new Error(`aluno na sessão: ${e2.message}`);
    };
    await tentar('explicações', async () => {
      await criarSessao(HOJE, '10:00:00', true);
      await criarSessao(iso(addDays(HOJE_DATE, 3)), '16:30:00', false);
      await criarSessao(iso(addDays(HOJE_DATE, 9)), '17:30:00', false);
    });
    await tentar('presenças fechadas', async () => {
      const dia = HOJE.slice(0, 8) + '02';
      const { error } = await supabaseAdmin.from('diario_bordo').insert({ aluno_id: idAluno, centro_id: centroId, entrada: `${dia}T09:00:00`, saida: `${dia}T10:00:00` });
      if (error) throw new Error(error.message);
    });

    // Testes e notas
    await tentar('testes', async () => {
      const { error } = await supabaseAdmin.from('exams').insert([
        { aluno_id: idAluno, subject_name: 'Matemática', date: iso(addDays(HOJE_DATE, 2)), topics: 'Funções e gráficos', centro_id: centroId, nota_confirmada: false },
        { aluno_id: idAluno, subject_name: 'Português', date: iso(addDays(HOJE_DATE, 6)), topics: 'Textos narrativos', centro_id: centroId, nota_confirmada: false },
        { aluno_id: idAluno, subject_name: 'Inglês', date: iso(addDays(HOJE_DATE, -9)), topics: 'Unit 4', centro_id: centroId, nota_valor: 82, nota_escala: '100', nota_confirmada: true, nota_reportada_por: idAluno },
        { aluno_id: idAluno, subject_name: 'Física e Química', date: iso(addDays(HOJE_DATE, -4)), topics: 'Ondas', centro_id: centroId, nota_valor: 64, nota_escala: '100', nota_confirmada: false, nota_reportada_por: idAluno },
      ]);
      if (error) throw new Error(error.message);
    });

    // Biblioteca e material
    await tentar('biblioteca', async () => {
      const { error } = await supabaseAdmin.from('resources').insert([
        { title: 'Ficha de revisão — funções', url: 'https://exemplo.invalid/a.pdf', type: 'pdf', subject_id: disciplinaIds[0], ano_escolar: 8, centro_id: centroId },
        { title: 'Resumo de gramática', url: 'https://exemplo.invalid/b.pdf', type: 'pdf', subject_id: disciplinaIds[1], ano_escolar: 8, centro_id: centroId },
      ]);
      if (error) throw new Error(error.message);
    });
    await tentar('material', async () => {
      const { error } = await supabaseAdmin.from('material_aluno').insert([
        { centro_id: centroId, aluno_id: idAluno, professor_id: idProf, categoria: 'resumo', titulo: 'Resumo dos números racionais', caminho: `${centroId}/${idAluno}/${crypto.randomUUID()}-a.pdf`, nome_original: 'racionais.pdf', tipo: 'application/pdf', tamanho: 204800 },
        { centro_id: centroId, aluno_id: idAluno, professor_id: idProf, categoria: 'ficha_casa', titulo: 'Ficha de exercícios 3', caminho: `${centroId}/${idAluno}/${crypto.randomUUID()}-b.pdf`, nome_original: 'ficha3.pdf', tipo: 'application/pdf', tamanho: 98304 },
      ]);
      if (error) throw new Error(error.message);
    });

    // Mensagens para a família
    await tentar('mensagens', async () => {
      const { error } = await supabaseAdmin.from('mensagens').insert([
        { centro_id: centroId, aluno_id: idAluno, autor: 'centro', autor_id: admin.id, tipo: 'texto', texto: 'Bom dia! A Maria esteve muito empenhada esta semana. Obrigado.' },
        { centro_id: centroId, aluno_id: idAluno, autor: 'familia', autor_id: idAluno, tipo: 'texto', texto: 'Obrigada pela informação. A Maria falta na quinta-feira por motivo de consulta.' },
        { centro_id: centroId, aluno_id: idAluno, autor: 'centro', autor_id: admin.id, tipo: 'relatorio_mensal', payload: { ano, mes: mes === 1 ? 12 : mes - 1, horas: 12, sessoes: 8, disciplina_principal: 'Matemática (5x)' } },
      ]);
      if (error) throw new Error(error.message);
    });

    // Serviços (extras) para o admin
    await tentar('extras', async () => {
      const { error } = await supabaseAdmin.from('servicos').insert([{ nome: 'Almoço', preco: 5, centro_id: centroId }, { nome: 'Lanche', preco: 1.5, centro_id: centroId }]);
      if (error) throw new Error(error.message);
    });

    // Convite da ficha
    await tentar('convite de ficha', async () => {
      const token = gerarToken();
      const { error } = await supabaseAdmin.from('fichas_convites').insert({ centro_id: centroId, aluno_id: idAluno, token_hash: hashToken(token), criado_por: admin.id });
      if (error) throw new Error(error.message);
      ficha = { token };
    });
  });

  test.afterAll(async () => {
    test.setTimeout(180_000);
    if (!centroId) return;
    for (const tabela of ['fichas_pedidos', 'fichas_convites', 'material_aluno', 'resources', 'mensagens', 'exams', 'diario_bordo', 'consumos_diarios', 'servicos', 'mensalidades', 'precos_explicacoes_ciclo', 'atividades_estudo']) {
      await supabaseAdmin.from(tabela).delete().eq('centro_id', centroId);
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
    execFileSync('node', ['apagar-centro.mjs', centroId, '--confirmo-apagar', NOME_ZZTESTE], { cwd: GESTAO_DIR, encoding: 'utf8' });
    const { data } = await supabaseAdmin.from('config_centro').select('id').eq('id', centroId);
    console.log(`Centro apagado: ${(data ?? []).length === 0 ? 'sim, não resta nada' : 'RESTA CENTRO'}`);
    console.log('Avisos de preparação:\n' + (avisos.join('\n') || '(nenhum)'));
    console.log('Relatório de scroll lateral:\n' + relatorio.join('\n'));
  });

  test('ficha por link (pública)', async ({ browser }) => {
    test.setTimeout(120_000);
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const p = await ctx.newPage();
    await tentar('ficha', async () => {
      await capturarEcra(p, 'ficha-link', `/ficha/${ficha.token}`);
      await p.setViewportSize({ width: 400, height: 860 });
      await p.goto(`${BASE_URL}/ficha/${ficha.token}`, { waitUntil: 'networkidle' });
      await p.locator('#f-nasc').fill('15/03/2012');
      await p.getByRole('button', { name: /escolher a data/i }).click();
      await p.waitForTimeout(300);
      await fotografar(p, 'ficha-link-campo-data');
    });
    await tentar('ficha inválida', () => capturarEcra(p, 'ficha-link-invalido', '/ficha/xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx'));
    await ctx.close();
  });

  test('lado do aluno', async ({ browser }) => {
    test.setTimeout(400_000);
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const p = await ctx.newPage();
    await loginUI(p, aluno.email, aluno.password);

    await tentar('início', () => capturarEcra(p, 'aluno-inicio', '/'));

    // check-in → «Bom estudo» → diálogo de confirmação aberto
    await tentar('check-in', async () => {
      await p.setViewportSize({ width: 400, height: 860 });
      await p.goto(`${BASE_URL}/`, { waitUntil: 'networkidle' });
      await esperar(p);
      await p.getByRole('button', { name: /matemática/i }).first().click();
      await p.getByText(/bom estudo/i).waitFor({ timeout: 15_000 });
      await esperar(p);
      await fotografar(p, 'aluno-bom-estudo');
      await p.getByRole('button', { name: /terminar sessão/i }).click();
      await p.getByTestId('dialogo-confirmar').waitFor({ timeout: 10_000 });
      await fotografar(p, 'aluno-dialogo-confirmar');
      await p.getByTestId('dialogo-confirmar-cancelar').click();
    });

    for (const [nome, url] of [
      ['aluno-agenda', '/agenda'],
      ['aluno-notas', '/notas'],
      ['aluno-biblioteca', '/biblioteca'],
      ['aluno-material', '/material'],
      ['aluno-minhas-explicacoes', '/minhas-explicacoes'],
      ['aluno-perfil', '/perfil'],
    ] as Array<[string, string]>) {
      await tentar(`captura ${nome}`, () => capturarEcra(p, nome, url));
    }

    // Agenda: «Novo teste» com o campo de data e o calendário abertos
    await tentar('agenda novo teste', async () => {
      await p.setViewportSize({ width: 400, height: 860 });
      await p.goto(`${BASE_URL}/agenda`, { waitUntil: 'networkidle' });
      await esperar(p);
      await p.getByRole('button', { name: /^novo teste$/i }).click();
      await p.getByRole('heading', { name: /marcar novo teste/i }).waitFor();
      await p.getByRole('button', { name: /escolher a data/i }).click();
      await p.waitForTimeout(300);
      await fotografar(p, 'aluno-agenda-novo-teste-data');
    });
    await ctx.close();
  });

  test('Área dos encarregados', async ({ browser }) => {
    test.setTimeout(300_000);
    const ctx = await browser.newContext({ viewport: { width: 400, height: 860 } });
    const p = await ctx.newPage();
    await loginUI(p, aluno.email, aluno.password);

    await tentar('porta do código', () => capturarEcra(p, 'enc-codigo-porta', '/encarregados'));
    await tentar('resumo', async () => {
      for (const [rotulo, largura, altura] of [['1280', 1280, 900], ['400', 400, 860]] as const) {
        await p.setViewportSize({ width: largura, height: altura });
        await p.goto(`${BASE_URL}/encarregados`, { waitUntil: 'networkidle' });
        await p.fill('input[inputMode="numeric"]', CODIGO);
        await p.getByRole('button', { name: /^entrar$/i }).click();
        await p.getByTestId('resumo-mes').waitFor({ timeout: 15_000 });
        await esperar(p);
        const semScroll = await p.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1);
        relatorio.push(`enc-resumo @${rotulo}: ${semScroll ? 'sem scroll lateral' : 'SCROLL LATERAL'}`);
        await p.screenshot({ path: path.join(CAPTURAS_DIR!, `enc-resumo-${rotulo}.png`), fullPage: true });
      }
    });
    // As sub-páginas só se abrem por navegação dentro da app (o desbloqueio vive em memória).
    for (const [nome, href] of [
      ['enc-mensagens', '/encarregados/mensagens'],
      ['enc-alterar-codigo', '/encarregados/codigo'],
      ['enc-palavra-passe', '/encarregados/password'],
    ] as Array<[string, string]>) {
      await tentar(`captura ${nome}`, async () => {
        await p.setViewportSize({ width: 400, height: 860 });
        await p.goto(`${BASE_URL}/encarregados`, { waitUntil: 'networkidle' });
        await p.fill('input[inputMode="numeric"]', CODIGO);
        await p.getByRole('button', { name: /^entrar$/i }).click();
        await p.getByTestId('resumo-mes').waitFor({ timeout: 15_000 });
        await p.locator(`a[href="${href}"]`).first().click();
        await p.waitForURL(`**${href}`, { timeout: 15_000 });
        await esperar(p);
        await fotografar(p, nome);
      });
    }
    await ctx.close();
  });

  test('ecrãs da equipa mexidos (pormenores do lote 2a, data e diálogo)', async ({ browser }) => {
    test.setTimeout(300_000);
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const p = await ctx.newPage();
    await loginUI(p, admin.email, admin.password);
    for (const [nome, url] of [
      ['admin-explicacoes-cabecalho', '/admin/explicacoes'],
      ['admin-gestao-precos', '/admin/gestao?aba=precos'],
      ['admin-performance', '/admin/performance'],
      ['admin-historico', '/admin/historico'],
    ] as Array<[string, string]>) {
      await tentar(`captura ${nome}`, () => capturarEcra(p, nome, url));
    }
    // Histórico com o calendário aberto; Gestão › Preços com o diálogo «Remover serviço» aberto
    await tentar('historico data', async () => {
      await p.setViewportSize({ width: 1280, height: 900 });
      await p.goto(`${BASE_URL}/admin/historico`, { waitUntil: 'networkidle' });
      await esperar(p);
      await p.getByRole('button', { name: /escolher a data/i }).click();
      await p.waitForTimeout(300);
      await fotografar(p, 'admin-historico-campo-data');
    });
    await tentar('dialogo admin', async () => {
      await p.goto(`${BASE_URL}/admin/gestao?aba=precos`, { waitUntil: 'networkidle' });
      await esperar(p);
      await p.getByRole('button', { name: /remover serviço/i }).first().click();
      await p.getByTestId('dialogo-confirmar').waitFor({ timeout: 10_000 });
      await fotografar(p, 'admin-dialogo-confirmar');
      await p.getByTestId('dialogo-confirmar-cancelar').click();
    });
    await ctx.close();
  });
});
