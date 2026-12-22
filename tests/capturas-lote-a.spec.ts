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

// Capturas do lote A de acertos visuais (relatório da Impeccable).
// Só corre com CAPTURAS_DIR definido. Centro descartável ZZTESTE com dados de
// exemplo (novo-centro.mjs / apagar-centro.mjs), nunca o Trupe Lias nem o Demo.

const BASE_URL = process.env.BASE_URL || 'http://localhost:3000';
const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const CHARS_PASSWORD = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
const CAPTURAS_DIR = process.env.CAPTURAS_DIR;
const ETIQUETA = process.env.CAPTURAS_ETIQUETA || 'depois';
const gerarPasswordSegura = (n = 14) => Array.from({ length: n }, () => CHARS_PASSWORD[randomInt(0, CHARS_PASSWORD.length)]).join('');

const supabaseAdmin = createClient(SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { autoRefreshToken: false, persistSession: false },
});

const SUFIXO = String(Date.now());
const NOME_ZZTESTE = `ZZTESTE CapturasA ${SUFIXO}`;
const ADMIN_EMAIL = `admin-capturas-lote-a-${SUFIXO}@zzteste.invalid`;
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


/** Elementos interativos visíveis com área de toque abaixo de 40 px (só informação, nunca falha). */
async function medirAlvos(p: Page, nome: string) {
  const baixos = await p.evaluate(() => {
    const out: string[] = [];
    const sel = 'a[href], button, input:not([type=hidden]), select, textarea, [role=tab], [role=button]';
    document.querySelectorAll<HTMLElement>(sel).forEach((el) => {
      if (el.closest('.sr-only') || el.classList.contains('sr-only')) return;
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      if (r.width === 0 || r.height === 0 || cs.visibility === 'hidden' || cs.display === 'none') return;
      if (el.tagName === 'INPUT' && ((el as HTMLInputElement).type === 'checkbox' || (el as HTMLInputElement).type === 'radio') ) return;
      if (r.height < 40 || r.width < 40) {
        const t = (el.getAttribute('aria-label') || el.innerText || el.getAttribute('placeholder') || el.tagName).trim().replace(/\s+/g, ' ').slice(0, 40);
        out.push(`${Math.round(r.width)}x${Math.round(r.height)} «${t}»`);
      }
    });
    return out;
  });
  relatorio.push(`ALVOS ${nome} @400: ${baixos.length === 0 ? 'nenhum abaixo de 40 px' : baixos.length + ' → ' + baixos.slice(0, 14).join(' ; ')}`);
}

/** Navega e captura a 1280 e a 400 px, com nome «<ecrã>-<etiqueta>-<largura>». */
async function ecra(p: Page, nome: string, url: string, depois?: (p: Page, largura: number) => Promise<void>) {
  for (const [rotulo, largura, altura] of [['1280', 1280, 900], ['400', 400, 860]] as const) {
    await p.setViewportSize({ width: largura, height: altura });
    await p.goto(`${BASE_URL}${url}`, { waitUntil: 'networkidle' });
    await esperar(p);
    if (depois) await depois(p, largura);
    const semScroll = await p.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1);
    relatorio.push(`${nome} @${rotulo}: ${semScroll ? 'sem scroll lateral' : 'SCROLL LATERAL'}`);
    if (rotulo === '400') await medirAlvos(p, nome);
    await p.screenshot({ path: path.join(CAPTURAS_DIR!, `${nome}-${ETIQUETA}-${rotulo}.png`), fullPage: true });
  }
}

test.describe.configure({ mode: 'serial' });

test.describe('Capturas do lote A — centro descartável ZZTESTE', () => {
  test.skip(!CAPTURAS_DIR, 'Só corre com CAPTURAS_DIR definido (capturas de ecrã).');

  test.beforeAll(async () => {
    test.setTimeout(240_000);
    const saida = execFileSync(
      'node',
      ['novo-centro.mjs', '--nome', NOME_ZZTESTE, '--admin-email', ADMIN_EMAIL, '--admin-nome', 'Admin ZZTESTE CapturasA'],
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

    const emailProf = `prof-capturas-lote-a-${SUFIXO}@zzteste.invalid`;
    const pwProf = gerarPasswordSegura();
    const idProf = await criarUtilizador(emailProf, pwProf, { role: 'professor', centro_id: centroId });
    await supabaseAdmin.from('staff').insert({ id: idProf, email: emailProf, name: `Ana Beatriz Fernandes ${SUFIXO.slice(-4)}`, role: 'professor', centro_id: centroId });
    limpeza.push(() => supabaseAdmin.from('staff').delete().eq('id', idProf));
    prof = { email: emailProf, password: pwProf, id: idProf, nome: 'Ana Beatriz' };

    const salaIds: number[] = [];
    for (const [nome, cap] of [['Sala 1', 8], ['Sala azul', 12]] as const) {
      const { data, error } = await supabaseAdmin.from('salas').insert({ nome, capacidade: cap, centro_id: centroId }).select('id').single();
      if (error) throw new Error(`sala ${nome}: ${error.message}`);
      salaIds.push(data.id);
      limpeza.push(() => supabaseAdmin.from('salas').delete().eq('id', data.id));
    }

    for (const nome of ['Matemática', 'Português', 'Inglês', 'Física e Química', 'Geografia', 'Estudo acompanhado']) {
      const { data, error } = await supabaseAdmin.from('subjects').insert({ name: nome, centro_id: centroId }).select('id').single();
      if (error) throw new Error(`disciplina ${nome}: ${error.message}`);
      disciplinaIds.push(data.id);
      limpeza.push(() => supabaseAdmin.from('subjects').delete().eq('id', data.id));
    }

    const criarAluno = async (prefixo: string, nome: string, ano: number, saidaAut: boolean) => {
      const email = `${prefixo}-capturas-lote-a-${SUFIXO}@zzteste.invalid`;
      const password = gerarPasswordSegura();
      const id = await criarUtilizador(email, password, { centro_id: centroId });
      const { error } = await supabaseAdmin.from('alunos').insert({
        id, nome, email, email_encarregado: `enc-${id}@zzteste.invalid`,
        data_nascimento: '2012-01-01', ano_escolar: ano, centro_id: centroId, ativo: true, sala_estudo: true, faz_explicacoes: true, saida_autorizada: saidaAut,
      });
      if (error) throw new Error(`aluno ${nome}: ${error.message}`);
      limpeza.push(() => supabaseAdmin.from('alunos').delete().eq('id', id));
      return { email, password, id, nome } as Conta;
    };
    aluno = await criarAluno('maria', 'Maria Leonor Albuquerque de Sousa e Castro', 8, false);
    const joao = await criarAluno('joao', 'João Pedro Matos', 5, true);
    const rita = await criarAluno('rita', 'Rita Gomes', 10, true);
    const idAluno = aluno.id;

    await tentar('código dos encarregados', async () => {
      const { error } = await supabaseAdmin.rpc('definir_codigo_encarregado', { p_aluno_id: idAluno, p_codigo: CODIGO });
      if (error) throw new Error(error.message);
    });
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
        { centro_id: centroId, aluno_id: joao.id, ano, mes, valor_esperado: 80, pago: false },
        { centro_id: centroId, aluno_id: rita.id, ano, mes, valor_esperado: 80, pago: true },
      ]);
      if (error) throw new Error(error.message);
    });
    // Sem preço de explicações de propósito: as sessões dadas ficam «sem preço» (ponto 4).

    const criarSessao = async (dia: string, hora: string, dado: boolean, alunoId: string) => {
      const { data: exp, error } = await supabaseAdmin.from('explicacoes').insert({
        centro_id: centroId, professor_id: idProf, disciplina_id: disciplinaIds[0], data: dia, hora_inicio: hora,
        created_by: idProf, horas_dadas: 1, dado, duracao_prevista_horas: 1,
      }).select('id').single();
      if (error) throw new Error(`sessão ${dia}: ${error.message}`);
      const { error: e2 } = await supabaseAdmin.from('explicacoes_alunos').insert({ explicacao_id: exp.id, aluno_id: alunoId });
      if (e2) throw new Error(`aluno na sessão: ${e2.message}`);
    };
    await tentar('explicações', async () => {
      await criarSessao(HOJE, '10:00:00', true, idAluno);
      await criarSessao(HOJE, '15:00:00', false, joao.id);
      await criarSessao(iso(addDays(HOJE_DATE, 1)), '16:30:00', false, idAluno);
      await criarSessao(iso(addDays(HOJE_DATE, 3)), '17:30:00', false, rita.id);
    });
    await tentar('presenças abertas (sem sala)', async () => {
      const { error } = await supabaseAdmin.from('diario_bordo').insert([
        { aluno_id: joao.id, entrada: new Date().toISOString(), status: 'validado', centro_id: centroId },
        { aluno_id: rita.id, entrada: new Date().toISOString(), status: 'validado', centro_id: centroId },
      ]);
      if (error) throw new Error(error.message);
    });
    await tentar('presenças fechadas', async () => {
      const dia = HOJE.slice(0, 8) + '02';
      const { error } = await supabaseAdmin.from('diario_bordo').insert({ aluno_id: idAluno, centro_id: centroId, entrada: `${dia}T09:00:00`, saida: `${dia}T10:00:00` });
      if (error) throw new Error(error.message);
    });
    await tentar('testes', async () => {
      const { error } = await supabaseAdmin.from('exams').insert([
        { aluno_id: idAluno, subject_name: 'Matemática', date: iso(addDays(HOJE_DATE, 2)), topics: 'Funções e gráficos', centro_id: centroId, nota_confirmada: false },
        { aluno_id: idAluno, subject_name: 'Português', date: iso(addDays(HOJE_DATE, 6)), topics: 'Textos narrativos', centro_id: centroId, nota_confirmada: false },
        { aluno_id: idAluno, subject_name: 'Geografia', date: iso(addDays(HOJE_DATE, 6)), topics: 'Clima', centro_id: centroId, nota_confirmada: false },
        { aluno_id: idAluno, subject_name: 'Inglês', date: iso(addDays(HOJE_DATE, -9)), topics: 'Unit 4', centro_id: centroId, nota_valor: 82, nota_escala: '100', nota_confirmada: true, nota_reportada_por: idAluno },
        { aluno_id: idAluno, subject_name: 'Física e Química', date: iso(addDays(HOJE_DATE, -4)), topics: 'Ondas', centro_id: centroId, nota_valor: 64, nota_escala: '100', nota_confirmada: false, nota_reportada_por: idAluno },
      ]);
      if (error) throw new Error(error.message);
    });
    await tentar('mensagens', async () => {
      const { error } = await supabaseAdmin.from('mensagens').insert([
        { centro_id: centroId, aluno_id: idAluno, autor: 'centro', autor_id: admin.id, tipo: 'texto', texto: 'Bom dia! A Maria esteve muito empenhada esta semana. Obrigado.' },
        { centro_id: centroId, aluno_id: idAluno, autor: 'familia', autor_id: idAluno, tipo: 'texto', texto: 'Obrigada pela informação. A Maria falta na quinta-feira por motivo de consulta.' },
      ]);
      if (error) throw new Error(error.message);
    });
    await tentar('serviços extra', async () => {
      const { error } = await supabaseAdmin.from('servicos').insert([{ nome: 'Almoço', preco: 5, centro_id: centroId }, { nome: 'Lanche', preco: 1.5, centro_id: centroId }]);
      if (error) throw new Error(error.message);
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
    console.log('Relatório:\n' + relatorio.join('\n'));
  });

  test('ecrãs da direção', async ({ browser }) => {
    test.setTimeout(300_000);
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const a = await ctx.newPage();
    await loginUI(a, admin.email, admin.password);
    await tentar('hoje', () => ecra(a, 'hoje', '/admin'));
    await tentar('alunos', () => ecra(a, 'alunos', '/admin/alunos'));
    await tentar('alunos-filtros', () => ecra(a, 'alunos-filtros-abertos', '/admin/alunos', async (p, l) => {
      if (l === 400) {
        await p.getByRole('button', { name: /^filtros/i }).click({ timeout: 3000 }).catch(() => {});
        await p.getByRole('button', { name: /mais ações/i }).first().click({ timeout: 3000 }).catch(() => {});
      }
    }));
    await tentar('pagamentos', () => ecra(a, 'pagamentos', '/admin/pagamentos'));
    await tentar('explicacoes', () => ecra(a, 'explicacoes', '/admin/explicacoes'));
    await tentar('notas-por-confirmar', () => ecra(a, 'notas-por-confirmar', '/admin/agenda?separador=notas'));
    await tentar('agenda', () => ecra(a, 'agenda-direcao', '/admin/agenda'));
    await tentar('gestao-custos', () => ecra(a, 'gestao-custos', '/admin/gestao'));
    await tentar('gestao-precos', () => ecra(a, 'gestao-precos', '/admin/gestao?aba=precos'));
    await tentar('gestao-regras', () => ecra(a, 'gestao-regras', '/admin/gestao?aba=regras'));
    await tentar('ficha', () => ecra(a, 'ficha', `/admin/alunos/ficha?id=${aluno.id}`));
    await tentar('editar', () => ecra(a, 'editar', `/admin/alunos/editar?id=${aluno.id}`));
    await ctx.close();
  });

  test('ecrãs do aluno e dos encarregados', async ({ browser }) => {
    test.setTimeout(300_000);
    const ctx = await browser.newContext({ viewport: { width: 400, height: 860 } });
    const p = await ctx.newPage();
    await loginUI(p, aluno.email, aluno.password);
    await tentar('inicio', () => ecra(p, 'aluno-inicio', '/'));
    await tentar('notas', () => ecra(p, 'aluno-notas', '/notas'));
    await tentar('agenda', () => ecra(p, 'aluno-agenda', '/agenda'));
    await tentar('minhas-explicacoes', () => ecra(p, 'aluno-minhas-explicacoes', '/minhas-explicacoes'));
    for (const [nome, url] of [['enc-resumo', '/encarregados'], ['enc-mensagens', '/encarregados/mensagens']] as const) {
      await tentar(nome, () => ecra(p, nome, '/encarregados', async (pg) => {
        await pg.fill('input[inputMode="numeric"]', CODIGO, { timeout: 5000 }).catch(() => {});
        await pg.getByRole('button', { name: /^entrar$/i }).click({ timeout: 5000 }).catch(() => {});
        await pg.getByTestId('resumo-mes').waitFor({ timeout: 15_000 });
        if (url !== '/encarregados') await pg.getByRole('link', { name: /mensagens/i }).first().click({ timeout: 5000 });
        await esperar(pg);
      }));
    }
    // Mês anterior: mensalidade paga e sem mais nada por pagar → «Pago», sem frase de prazo.
    await tentar('enc-resumo-pago', () => ecra(p, 'enc-resumo-pago', '/encarregados', async (pg) => {
      await pg.fill('input[inputMode="numeric"]', CODIGO, { timeout: 5000 }).catch(() => {});
      await pg.getByRole('button', { name: /^entrar$/i }).click({ timeout: 5000 }).catch(() => {});
      await pg.getByTestId('resumo-mes').waitFor({ timeout: 15_000 });
      await pg.getByTestId('resumo-mes-anterior').click({ timeout: 5000 });
      await esperar(pg);
    }));
    await ctx.close();
  });
});
