import { test, type Page } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import { randomInt } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { addDays, format } from 'date-fns';
import dotenv from 'dotenv';

import { GESTAO_DIR } from './helpers/gestaoDir';
import { getHojeLisboa } from '../lib/dataLisboa';
dotenv.config({ path: '.env.local' });

// Capturas do lote 2a da fase 2 do visual «Caderno» (ecrãs da equipa).
// Só corre com CAPTURAS_DIR definido. Centro descartável ZZTESTE com dados de
// exemplo (novo-centro.mjs / apagar-centro.mjs), nunca o Trupe Lias nem o Demo.
// Cada ecrã é capturado a 1280 px e a 400 px, com verificação de scroll lateral.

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
const NOME_ZZTESTE = `ZZTESTE Capturas2a ${SUFIXO}`;
const ADMIN_EMAIL = `admin-capturas2a-${SUFIXO}@zzteste.invalid`;
const HOJE = getHojeLisboa();
const HOJE_DATE = new Date(`${HOJE}T00:00:00`);
const iso = (d: Date) => format(d, 'yyyy-MM-dd');

type Conta = { email: string; password: string; id: string; nome: string };

let centroId: string;
let admin: Conta;
let professores: Conta[] = [];
let disciplinaId: number;
let alunoIds: string[] = [];
let salaId: number | string | null = null;
const limpeza: Array<() => unknown> = [];
const avisos: string[] = [];

async function tentar(nome: string, fn: () => Promise<unknown>) {
  try {
    await fn();
  } catch (e: any) {
    avisos.push(`${nome}: ${e?.message ?? e}`);
  }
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

async function criarProfessor(nome: string, extra: Record<string, unknown> = {}): Promise<Conta> {
  const email = `${nome.toLowerCase().replace(/\s+/g, '-')}-${SUFIXO}@zzteste.invalid`;
  const password = gerarPasswordSegura();
  const id = await criarUtilizador(email, password, { role: 'professor', centro_id: centroId });
  const { error } = await supabaseAdmin.from('staff').insert({ id, email, name: nome, role: 'professor', centro_id: centroId, ...extra });
  if (error) throw new Error(`criar staff ${nome}: ${error.message}`);
  limpeza.push(() => supabaseAdmin.from('staff').delete().eq('id', id));
  return { email, password, id, nome };
}

async function criarAluno(nome: string, ano: number): Promise<string> {
  const email = `aluno-capturas2a-${SUFIXO}-${randomInt(100000, 999999)}@zzteste.invalid`;
  const id = await criarUtilizador(email, gerarPasswordSegura(), { centro_id: centroId });
  const { error } = await supabaseAdmin.from('alunos').insert({
    id, nome, email, email_encarregado: `enc-${id}@zzteste.invalid`, data_nascimento: '2012-01-01',
    ano_escolar: ano, centro_id: centroId, ativo: true, sala_estudo: true, faz_explicacoes: true,
    saida_autorizada: ano % 2 === 0,
  });
  if (error) throw new Error(`criar aluno ${nome}: ${error.message}`);
  limpeza.push(() => supabaseAdmin.from('alunos').delete().eq('id', id));
  return id;
}

async function criarSessao(profId: string, data: string, hora: string, horasDadas: number, alunos: string[], dado = false) {
  const { data: exp, error } = await supabaseAdmin.from('explicacoes').insert({
    centro_id: centroId, professor_id: profId, disciplina_id: disciplinaId, data, hora_inicio: hora,
    created_by: profId, horas_dadas: horasDadas, dado,
  }).select().single();
  if (error) throw new Error(`criar explicacao ${data} ${hora}: ${error.message}`);
  const { error: e2 } = await supabaseAdmin.from('explicacoes_alunos').insert(alunos.map((aluno_id) => ({ explicacao_id: exp.id, aluno_id })));
  if (e2) throw new Error(`associar alunos ${exp.id}: ${e2.message}`);
  return exp.id as number;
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

const relatorio: string[] = [];

async function capturarEcra(p: Page, nome: string, url: string) {
  for (const [rotulo, largura, altura] of [['1280', 1280, 900], ['400', 400, 860]] as const) {
    await p.setViewportSize({ width: largura, height: altura });
    await p.goto(`${BASE_URL}${url}`, { waitUntil: 'networkidle' });
    await p.waitForFunction(() => !document.querySelector('.animate-spin'), { timeout: 15_000 }).catch(() => {});
    await p.waitForTimeout(400);
    const semScroll = await p.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1);
    relatorio.push(`${nome} @${rotulo}: ${semScroll ? 'sem scroll lateral' : 'SCROLL LATERAL'}`);
    if (CAPTURAS_DIR) await p.screenshot({ path: path.join(CAPTURAS_DIR, `${nome}-${rotulo}.png`), fullPage: true });
  }
}

test.describe.configure({ mode: 'serial' });

test.describe('Capturas do lote 2a — centro descartável ZZTESTE', () => {
  test.skip(!CAPTURAS_DIR, 'Só corre com CAPTURAS_DIR definido (capturas de ecrã).');

  test.beforeAll(async () => {
    test.setTimeout(240_000);
    const saida = execFileSync(
      'node',
      ['novo-centro.mjs', '--nome', NOME_ZZTESTE, '--admin-email', ADMIN_EMAIL, '--admin-nome', 'Admin ZZTESTE Capturas'],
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

    professores.push(await criarProfessor(`Ana Beatriz Fernandes Rodrigues ${SUFIXO.slice(-4)}`));
    professores.push(await criarProfessor(`Bruno Carvalho ${SUFIXO.slice(-4)}`));
    professores.push(await criarProfessor(`Carla Mendes ${SUFIXO.slice(-4)}`));
    const [ana, bruno, carla] = professores;

    const { data: disc, error: dErr } = await supabaseAdmin.from('subjects').insert({ name: `Matemática ${SUFIXO.slice(-4)}`, centro_id: centroId }).select('id').single();
    if (dErr) throw new Error(`criar disciplina: ${dErr.message}`);
    disciplinaId = disc.id;
    limpeza.push(() => supabaseAdmin.from('subjects').delete().eq('id', disciplinaId));
    await tentar('segunda disciplina', async () => {
      const { data } = await supabaseAdmin.from('subjects').insert({ name: `Português ${SUFIXO.slice(-4)}`, centro_id: centroId }).select('id').single();
      if (data) limpeza.push(() => supabaseAdmin.from('subjects').delete().eq('id', data.id));
    });

    alunoIds = [
      await criarAluno('Maria Leonor Albuquerque de Sousa e Castro', 8),
      await criarAluno('João Pedro Alves', 5),
      await criarAluno('Inês Duarte', 10),
    ];
    const [a1, a2, a3] = alunoIds;

    // Explicações: hoje, noutros dias da semana, e uma fixa por validar.
    await criarSessao(ana.id, HOJE, '10:30:00', 1, [a1]);
    await criarSessao(bruno.id, HOJE, '09:00:00', 1, [a2], true);
    await criarSessao(carla.id, HOJE, '15:00:00', 1, [a1, a3]);
    await criarSessao(ana.id, iso(addDays(HOJE_DATE, 1)), '08:00:00', 1.5, [a1]);
    await criarSessao(bruno.id, iso(addDays(HOJE_DATE, 2)), '11:00:00', 1, [a2]);
    const sessaoAlteracao = await criarSessao(carla.id, iso(addDays(HOJE_DATE, 3)), '16:00:00', 1, [a3]);

    await tentar('fixa por validar', async () => {
      const cli = await sessaoComo(carla);
      const inicio = addDays(HOJE_DATE, 60);
      const { error } = await cli.rpc('criar_serie_explicacao', {
        p_professor: carla.id, p_disciplina: disciplinaId, p_dia: inicio.getDay() === 0 ? 7 : inicio.getDay(), p_hora: '17:00:00',
        p_duracao: 1, p_alunos: [a1], p_inicio: iso(inicio), p_fim: null,
      });
      if (error) throw new Error(error.message);
    });

    // Presença de um aluno na sala (Hoje).
    await tentar('presença', async () => {
      const { error } = await supabaseAdmin.from('diario_bordo').insert({
        aluno_id: a2, subject_id: disciplinaId, subject_name: 'Matemática', entrada: new Date().toISOString(), status: 'validado', centro_id: centroId,
      });
      if (error) throw new Error(error.message);
    });

    // Testes e notas (Agenda e notas).
    await tentar('testes futuros', async () => {
      const { error } = await supabaseAdmin.from('exams').insert([
        { aluno_id: a1, subject_name: 'Matemática', date: iso(addDays(HOJE_DATE, 2)), topics: 'Funções e gráficos', centro_id: centroId },
        { aluno_id: a2, subject_name: 'Português', date: iso(addDays(HOJE_DATE, 2)), topics: 'Textos narrativos', centro_id: centroId },
        { aluno_id: a3, subject_name: 'Inglês', date: iso(addDays(HOJE_DATE, 5)), topics: 'Unit 4', centro_id: centroId },
      ]);
      if (error) throw new Error(error.message);
    });
    await tentar('notas por confirmar', async () => {
      const { error } = await supabaseAdmin.from('exams').insert([
        { aluno_id: a1, subject_name: 'Matemática', date: HOJE, topics: 'Teste de álgebra', centro_id: centroId, nota_valor: 78, nota_escala: '100', nota_confirmada: false, nota_reportada_por: a1 },
        { aluno_id: a3, subject_name: 'Física e Química', date: HOJE, topics: 'Teste de ondas', centro_id: centroId, nota_valor: 64, nota_escala: '100', nota_confirmada: false, nota_reportada_por: a3 },
      ]);
      if (error) throw new Error(error.message);
    });
    await tentar('nota de período', async () => {
      const { error } = await supabaseAdmin.from('notas_periodo').insert({
        centro_id: centroId, aluno_id: a2, disciplina_id: disciplinaId, ano_letivo: '2026/2027', periodo: 1,
        nota: 4, nota_escala: '5', nota_confirmada: false, nota_reportada_por: a2,
      });
      if (error) throw new Error(error.message);
    });

    // Mensagens de vários tipos + pedidos + alterações.
    const agora = new Date().toISOString();
    await tentar('mensagens', async () => {
      const { error } = await supabaseAdmin.from('mensagens').insert([
        { centro_id: centroId, aluno_id: a1, autor: 'familia', autor_id: a1, tipo: 'texto', texto: 'Bom dia, a Maria vai faltar amanhã por motivo de consulta.' },
        { centro_id: centroId, aluno_id: a2, autor: 'centro', autor_id: admin.id, tipo: 'relatorio_mensal', lida_pelo_centro_em: agora, payload: { ano: 2026, mes: 11, horas: 3, sessoes: 2, disciplina_principal: 'Matemática (2x)' } },
        { centro_id: centroId, aluno_id: a3, autor: 'familia', autor_id: a3, tipo: 'pedido_explicacao', estado: 'pendente', payload: { disciplina: 'Matemática', disciplina_id: disciplinaId, dias: [], horario: '', nota: 'Preferência pela tarde' } },
      ]);
      if (error) throw new Error(error.message);
    });
    await tentar('pedido de ficha', async () => {
      const { error } = await supabaseAdmin.from('fichas_pedidos').insert({ centro_id: centroId, aluno_id: a2, convite_id: null, dados: {}, estado: 'pendente' });
      if (error) throw new Error(error.message);
    });
    await tentar('alteração de explicação', async () => {
      const cli = await sessaoComo(carla);
      const { error } = await cli.rpc('alterar_sessao', { p_explicacao: sessaoAlteracao, p_acao: 'mudar', p_data: iso(addDays(HOJE_DATE, 4)), p_hora: '17:00:00', p_motivo: 'sala ocupada' });
      if (error) throw new Error(error.message);
    });

    // Gestão: custos fixos, extras.
    await tentar('custos fixos', async () => {
      const { data: c, error } = await supabaseAdmin.from('custos_fixos').insert({ nome: 'Renda do espaço', categoria: 'Renda', centro_id: centroId }).select('id').single();
      if (error || !c) throw new Error(error?.message ?? 'sem custo');
      const mesInicio = `${HOJE.slice(0, 7)}-01`;
      const { error: e2 } = await supabaseAdmin.from('custos_fixos_periodos').insert({ custo_id: c.id, centro_id: centroId, de: mesInicio, ate: null, valor: 1222 });
      if (e2) throw new Error(e2.message);
    });
    await tentar('extras', async () => {
      const { error } = await supabaseAdmin.from('servicos').insert([
        { nome: 'Almoço', preco: 5, centro_id: centroId },
        { nome: 'Lanche', preco: 1.5, centro_id: centroId },
      ]);
      if (error) throw new Error(error.message);
    });

    // Horas de trabalho dos professores.
    await tentar('horas de trabalho', async () => {
      const hojeMes = HOJE.slice(0, 8);
      const { error } = await supabaseAdmin.from('registos_horas_professor').insert([
        { centro_id: centroId, professor_id: ana.id, entrada: `${hojeMes}02T09:00:00.000Z`, saida: `${hojeMes}02T12:30:00.000Z`, origem: 'manual' },
        { centro_id: centroId, professor_id: ana.id, entrada: `${hojeMes}03T14:00:00.000Z`, saida: `${hojeMes}03T16:00:00.000Z`, origem: 'direcao' },
      ]);
      if (error) throw new Error(error.message);
    });
  });

  test.afterAll(async () => {
    test.setTimeout(180_000);
    if (!centroId) return;
    for (const tabela of ['registos_horas_professor', 'fichas_pedidos', 'mensagens', 'notas_periodo', 'exams', 'diario_bordo', 'servicos', 'custos_fixos_periodos', 'custos_fixos']) {
      await supabaseAdmin.from(tabela).delete().eq('centro_id', centroId);
    }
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
    execFileSync('node', ['apagar-centro.mjs', centroId, '--confirmo-apagar', NOME_ZZTESTE], { cwd: GESTAO_DIR, encoding: 'utf8' });
    const { data } = await supabaseAdmin.from('config_centro').select('id').eq('id', centroId);
    console.log(`Centro apagado: ${(data ?? []).length === 0 ? 'sim, não resta nada' : 'RESTA CENTRO'}`);
    console.log('Avisos de preparação:\n' + (avisos.join('\n') || '(nenhum)'));
    console.log('Relatório de scroll lateral:\n' + relatorio.join('\n'));
  });

  test('capturas da direção', async ({ browser }) => {
    test.setTimeout(600_000);
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const p = await ctx.newPage();
    await loginUI(p, admin.email, admin.password);

    const ecras: Array<[string, string]> = [
      ['hoje', '/admin'],
      ['alunos', '/admin/alunos'],
      ['explicacoes-todos', '/admin/explicacoes'],
      ['explicacoes-professor', `/admin/explicacoes?professor=${professores[0].id}`],
      ['explicacoes-fixas', '/admin/explicacoes/series'],
      ['agenda', '/admin/agenda'],
      ['notas', '/admin/agenda?separador=notas'],
      ['gestao-custos', '/admin/gestao?aba=custos'],
      ['gestao-precos', '/admin/gestao?aba=precos'],
      ['gestao-regras', '/admin/gestao?aba=regras'],
      ['mensagens', '/admin/mensagens'],
      ['pedidos-explicacoes', '/admin/pedidos'],
      ['pedidos-fichas', '/admin/pedidos?pedido=fichas'],
      ['extras-do-dia', '/admin/refeitorio'],
      ['historico', '/admin/historico'],
      ['performance', '/admin/performance'],
      ['equipa', '/admin/equipa'],
      ['disciplinas', '/admin/disciplinas'],
      ['horas-direcao', '/admin/equipa/horas-trabalho'],
      ['perfil-admin', '/admin/perfil'],
      ['relatorio-sem-id', '/admin/relatorio'],
      ['relatorio-aluno', `/admin/relatorio?id=${alunoIds[0]}`],
    ];
    for (const [nome, url] of ecras) {
      await tentar(`captura ${nome}`, () => capturarEcra(p, nome, url));
    }
    await ctx.close();
  });

  test('capturas do professor', async ({ browser }) => {
    test.setTimeout(300_000);
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const p = await ctx.newPage();
    await loginUI(p, professores[0].email, professores[0].password);
    for (const [nome, url] of [
      ['professor-minhas-fixas', '/admin/explicacoes/minhas-fixas'],
      ['professor-horas', '/admin/horas'],
      ['professor-perfil', '/admin/perfil'],
    ] as Array<[string, string]>) {
      await tentar(`captura ${nome}`, () => capturarEcra(p, nome, url));
    }
    await ctx.close();
  });
});
