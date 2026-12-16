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

// Capturas do lote 2c da fase 2 do visual «Caderno» (acabamentos: Salas, plurais,
// ficha por link, seletor de mês e ano do CampoData, diálogo de confirmação).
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
const NOME_ZZTESTE = `ZZTESTE Capturas2c ${SUFIXO}`;
const ADMIN_EMAIL = `admin-capturas2c-${SUFIXO}@zzteste.invalid`;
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

test.describe('Capturas do lote 2c — centro descartável ZZTESTE', () => {
  test.skip(!CAPTURAS_DIR, 'Só corre com CAPTURAS_DIR definido (capturas de ecrã).');

  test.beforeAll(async () => {
    test.setTimeout(240_000);
    const saida = execFileSync(
      'node',
      ['novo-centro.mjs', '--nome', NOME_ZZTESTE, '--admin-email', ADMIN_EMAIL, '--admin-nome', 'Admin ZZTESTE Capturas2c'],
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
    const emailProf = `prof-capturas2c-${SUFIXO}@zzteste.invalid`;
    const pwProf = gerarPasswordSegura();
    const idProf = await criarUtilizador(emailProf, pwProf, { role: 'professor', centro_id: centroId });
    await supabaseAdmin.from('staff').insert({ id: idProf, email: emailProf, name: `Ana Beatriz Fernandes ${SUFIXO.slice(-4)}`, role: 'professor', centro_id: centroId });
    limpeza.push(() => supabaseAdmin.from('staff').delete().eq('id', idProf));
    prof = { email: emailProf, password: pwProf, id: idProf, nome: 'Ana Beatriz' };

    // Salas (a limpeza corre ao contrário: as salas saem depois das disciplinas)
    const salaIds: number[] = [];
    for (const [nome, cap] of [['Sala 1', 8], ['Sala azul', 12]] as const) {
      const { data, error } = await supabaseAdmin.from('salas').insert({ nome, capacidade: cap, centro_id: centroId }).select('id').single();
      if (error) throw new Error(`sala ${nome}: ${error.message}`);
      salaIds.push(data.id);
      limpeza.push(() => supabaseAdmin.from('salas').delete().eq('id', data.id));
    }

    // Disciplinas (grelha do check-in)
    for (const nome of ['Matemática', 'Português', 'Inglês', 'Física e Química', 'Geografia', 'Estudo acompanhado']) {
      const { data, error } = await supabaseAdmin.from('subjects').insert({ name: nome, centro_id: centroId }).select('id').single();
      if (error) throw new Error(`disciplina ${nome}: ${error.message}`);
      disciplinaIds.push(data.id);
      if (disciplinaIds.length === 1) await supabaseAdmin.from('subjects').update({ sala_id: salaIds[0] }).eq('id', data.id);
      limpeza.push(() => supabaseAdmin.from('subjects').delete().eq('id', data.id));
    }

    // Aluno (conta partilhada com a família)
    const emailAluno = `maria-capturas2c-${SUFIXO}@zzteste.invalid`;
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

  test('ficha por link e Salas', async ({ browser }) => {
    test.setTimeout(180_000);
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const p = await ctx.newPage();
    await tentar('ficha', async () => {
      await capturarEcra(p, 'ficha-link', `/ficha/${ficha.token}`);
      const titulo = await p.getByRole('heading', { level: 1 }).first().innerText();
      relatorio.push(`ficha-link título: «${titulo}»`);
    });
    await ctx.close();
    const ctx2 = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const a = await ctx2.newPage();
    await loginUI(a, admin.email, admin.password);
    await tentar('salas', () => capturarEcra(a, 'admin-salas', '/admin/salas'));
    await tentar('novo aluno', () => capturarEcra(a, 'admin-alunos-novo', '/admin/alunos/novo'));
    await tentar('dashboard', () => capturarEcra(a, 'admin-dashboard', '/admin'));
    await tentar('gestao extras', () => capturarEcra(a, 'admin-gestao-precos', '/admin/gestao?aba=precos'));
    await ctx2.close();
  });

  test('plurais na Área dos encarregados', async ({ browser }) => {
    test.setTimeout(120_000);
    const ctx = await browser.newContext({ viewport: { width: 400, height: 860 } });
    const p = await ctx.newPage();
    await loginUI(p, aluno.email, aluno.password);
    await tentar('resumo', async () => {
      for (const [rotulo, largura, altura] of [['1280', 1280, 900], ['400', 400, 860]] as const) {
        await p.setViewportSize({ width: largura, height: altura });
        await p.goto(`${BASE_URL}/encarregados`, { waitUntil: 'networkidle' });
        await p.fill('input[inputMode="numeric"]', CODIGO);
        await p.getByRole('button', { name: /^entrar$/i }).click();
        await p.getByTestId('resumo-mes').waitFor({ timeout: 15_000 });
        await esperar(p);
        await p.screenshot({ path: path.join(CAPTURAS_DIR!, `enc-resumo-plurais-${rotulo}.png`), fullPage: true });
        if (rotulo === '1280') relatorio.push(`enc-resumo texto: ${(await p.getByTestId('resumo-mes').innerText()).replace(/\n+/g, ' | ').slice(0, 600)}`);
      }
    });
    await ctx.close();
  });

  test('seletor de mês e ano do calendário (data de nascimento)', async ({ browser }) => {
    test.setTimeout(180_000);
    const ctx = await browser.newContext({ viewport: { width: 400, height: 860 } });
    const p = await ctx.newPage();
    await loginUI(p, admin.email, admin.password);
    for (const [rotulo, largura, altura] of [['1280', 1280, 900], ['400', 400, 860]] as const) {
      await tentar(`campo-data ${rotulo}`, async () => {
        await p.setViewportSize({ width: largura, height: altura });
        await p.goto(`${BASE_URL}/admin/alunos/novo`, { waitUntil: 'networkidle' });
        await esperar(p);
        await p.getByRole('button', { name: /escolher a data/i }).first().click();
        await p.getByTestId('campo-data-calendario').waitFor();
        const cal = p.getByTestId('campo-data-calendario');
        await cal.scrollIntoViewIfNeeded();
        await p.screenshot({ path: path.join(CAPTURAS_DIR!, `campo-data-1-dias-${rotulo}.png`) });
        await p.getByTestId('campo-data-titulo').click();
        await p.getByTestId('campo-data-anos').waitFor();
        await p.getByRole('option', { name: '2012' }).scrollIntoViewIfNeeded();
        await p.screenshot({ path: path.join(CAPTURAS_DIR!, `campo-data-2-anos-${rotulo}.png`) });
        await p.getByRole('option', { name: '2012' }).click();
        await p.getByTestId('campo-data-meses').waitFor();
        await p.screenshot({ path: path.join(CAPTURAS_DIR!, `campo-data-3-meses-${rotulo}.png`) });
        await p.getByRole('button', { name: 'mar.', exact: true }).click();
        await p.getByRole('button', { name: /15 de março de 2012/ }).click();
        const valor = await p.locator('input[data-valor-iso]').first().getAttribute('data-valor-iso');
        const texto = await p.locator('input[data-valor-iso]').first().inputValue();
        relatorio.push(`campo-data @${rotulo}: escolhido ${texto} (ISO ${valor})`);
        // a data escrita à mão continua a funcionar
        await p.locator('input[data-valor-iso]').first().fill('');
        await p.locator('input[data-valor-iso]').first().pressSequentially('01022011');
        const v2 = await p.locator('input[data-valor-iso]').first().getAttribute('data-valor-iso');
        relatorio.push(`campo-data @${rotulo}: escrito à mão 01022011 → ISO ${v2}`);
        // reabrir mostra «Fevereiro de 2011»
        await p.getByRole('button', { name: /escolher a data/i }).first().click();
        relatorio.push(`campo-data @${rotulo}: título ao reabrir «${await p.getByTestId('campo-data-titulo').innerText()}»`);
      });
    }
    await ctx.close();
  });

  test('diálogo de confirmação: só o ecrã visível, também depois de scroll', async ({ browser }) => {
    test.setTimeout(240_000);
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const p = await ctx.newPage();
    await loginUI(p, admin.email, admin.password);
    for (const [rotulo, largura, altura] of [['1280', 1280, 900], ['400', 400, 860]] as const) {
      for (const scroll of [false, true]) {
        await tentar(`dialogo ${rotulo} scroll=${scroll}`, async () => {
          await p.setViewportSize({ width: largura, height: altura });
          await p.goto(`${BASE_URL}/admin/gestao?aba=precos`, { waitUntil: 'networkidle' });
          await esperar(p);
          const botao = p.getByRole('button', { name: /remover serviço/i }).first();
          if (scroll) {
            await p.evaluate(() => { window.scrollTo(0, document.documentElement.scrollHeight); document.querySelectorAll('main, [class*="overflow-y-auto"]').forEach((e) => { (e as HTMLElement).scrollTop = (e as HTMLElement).scrollHeight; }); });
            await p.waitForTimeout(300);
          }
          await botao.click();
          await p.getByTestId('dialogo-confirmar').waitFor({ timeout: 10_000 });
          await p.waitForTimeout(200);
          const scrollY = await p.evaluate(() => Math.round(window.scrollY));
          // o ponto no topo, no menu lateral e no fundo tem de cair na película escura do diálogo
          const pontos = await p.evaluate(() => {
            const w = window.innerWidth, h = window.innerHeight;
            const alvos: Array<[string, number, number]> = [['canto superior esquerdo', 4, 4], ['canto superior direito', w - 4, 4], ['meio do menu lateral', 20, Math.round(h / 2)], ['canto inferior esquerdo', 4, h - 4], ['canto inferior direito', w - 4, h - 4]];
            return alvos.map(([nome, x, y]) => {
              const el = document.elementFromPoint(x, y) as HTMLElement | null;
              const pelicula = !!el && getComputedStyle(el).position === 'fixed' && el.contains(document.querySelector('[data-testid="dialogo-confirmar"]'));
              return `${nome}: ${pelicula ? 'película' : 'NÃO COBERTO'}`;
            });
          });
          relatorio.push(`dialogo @${rotulo} scroll=${scroll} (scrollY=${scrollY}): ${pontos.join('; ')}`);
          if (CAPTURAS_DIR) await p.screenshot({ path: path.join(CAPTURAS_DIR, `dialogo-confirmar-${rotulo}${scroll ? '-com-scroll' : ''}.png`), fullPage: false });
          await p.getByTestId('dialogo-confirmar-cancelar').click();
        });
      }
    }
    await ctx.close();
  });
});
