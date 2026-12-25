import './helpers/carregarEnv';
import { test, expect, type Page } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import { randomInt } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { mkdirSync } from 'node:fs';
import { definirFaturacaoAluno } from './helpers/alunosFaturacao';
import { definirTarifaStaff } from './helpers/staffRemuneracao';
import { GESTAO_DIR } from './helpers/gestaoDir';

// Pagamentos: alunos SEM linha de mensalidade no mês mas com algo a cobrar
// (extras, atividades, explicações) também aparecem na lista, com «Sem
// mensalidade» e sem botão de mensalidade; e a soma das linhas bate com o
// total do topo. Centro ZZTESTE (novo-centro.mjs), apagado no fim.
// Capturas (1280 e 400 px) só com CAPTURAS_DIR definido.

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
const HOJE = hojeLisboaISO();
const [ANO, MES] = HOJE.split('-').map(Number);
const PRIMEIRO = `${ANO}-${String(MES).padStart(2, '0')}-01`;
const SUFIXO = String(Date.now());
const NOME_ZZTESTE = `ZZTESTE PagSemMensalidade ${SUFIXO}`;
const ADMIN_EMAIL = `admin-pagsm-${SUFIXO}@zzteste.invalid`;
const N = { com: `Ana Com Mensalidade ${SUFIXO}`, expl: `Bruno Só Explicações ${SUFIXO}`, nada: `Carla Sem Nada ${SUFIXO}`, lanche: `Diogo Só Lanche ${SUFIXO}` };

type Conta = { id: string; nome: string };
let centroId: string;
let admin: { email: string; password: string };
let professorId = '';
let disciplinaId = 0;
let alunos: Record<'com' | 'expl' | 'nada' | 'lanche', Conta>;

const dinheiro = (t: string | null) => Number((t ?? '').replace(/[^\d,]/g, '').replace(',', '.'));

async function criarUtilizador(email: string, password: string, meta: Record<string, unknown>) {
  const { data, error } = await supabaseAdmin.auth.admin.createUser({ email, password, email_confirm: true });
  if (error) throw new Error(error.message);
  await supabaseAdmin.auth.admin.updateUserById(data.user.id, { app_metadata: meta });
  return data.user.id;
}
async function criarAluno(chave: string, nome: string): Promise<Conta> {
  const email = `${chave}-pagsm-${SUFIXO}@zzteste.invalid`;
  const id = await criarUtilizador(email, gerarPasswordSegura(), { centro_id: centroId });
  const { error } = await supabaseAdmin.from('alunos').insert({ id, nome, email, email_encarregado: `enc-${email}`, data_nascimento: '2012-01-01', ano_escolar: 8, centro_id: centroId, ativo: true, sala_estudo: false, faz_explicacoes: true });
  if (error) throw new Error(error.message);
  await definirFaturacaoAluno(supabaseAdmin, id, centroId, { mensalidadeBase: 0 });
  return { id, nome };
}
async function login(p: Page) {
  await p.goto(`${BASE_URL}/login`, { waitUntil: 'networkidle' });
  await p.fill('input[name="identificador"]', admin.email);
  await p.fill('input[type="password"]', admin.password);
  await p.click('button[type="submit"]');
  await p.waitForFunction(() => !location.pathname.startsWith('/login'), { timeout: 20_000 }).catch(() => {});
}
async function abrirPagamentos(p: Page) {
  await p.goto(`${BASE_URL}/admin/pagamentos`, { waitUntil: 'networkidle' });
  await expect(p.getByTestId('resumo-total')).toBeVisible({ timeout: 20_000 });
  await p.waitForFunction(() => !document.querySelector('.animate-spin'), { timeout: 15_000 }).catch(() => {});
}
const linha = (p: Page, nome: string) => p.locator('tr', { hasText: nome });

test.describe.configure({ mode: 'serial' });
test.describe('Pagamentos — alunos sem mensalidade com algo a cobrar', () => {
  test.beforeAll(async () => {
    test.setTimeout(180_000);
    const saida = execFileSync('node', ['novo-centro.mjs', '--nome', NOME_ZZTESTE, '--admin-email', ADMIN_EMAIL, '--admin-nome', 'Direção ZZTESTE'], { cwd: GESTAO_DIR, encoding: 'utf8' });
    centroId = saida.match(/centro_id = ([0-9a-f-]+)/)![1];
    const { data: sa } = await supabaseAdmin.from('staff').select('id').eq('centro_id', centroId).eq('role', 'admin').single();
    const pw = gerarPasswordSegura();
    await supabaseAdmin.auth.admin.updateUserById(sa!.id, { password: pw });
    admin = { email: ADMIN_EMAIL, password: pw };

    const emailProf = `prof-pagsm-${SUFIXO}@zzteste.invalid`;
    professorId = await criarUtilizador(emailProf, gerarPasswordSegura(), { role: 'professor', centro_id: centroId });
    const { error: ep } = await supabaseAdmin.from('staff').insert({ id: professorId, email: emailProf, name: 'Professor PagSM', role: 'professor', centro_id: centroId });
    if (ep) throw new Error(ep.message);
    await definirTarifaStaff(supabaseAdmin, professorId, centroId, { tipo: 'fixo', valor: 10 });
    const { data: disc, error: ed } = await supabaseAdmin.from('subjects').insert({ name: `Disc PagSM ${SUFIXO}`, centro_id: centroId }).select('id').single();
    if (ed || !disc) throw new Error(ed?.message);
    disciplinaId = disc.id;
    const { error: epr } = await supabaseAdmin.from('precos_explicacoes_familia').insert({ centro_id: centroId, disciplina_id: disciplinaId, ano_escolar: 8, tipo: 'fixo', valor: 15 });
    if (epr) throw new Error(epr.message);

    alunos = {
      com: await criarAluno('com', N.com),
      expl: await criarAluno('expl', N.expl),
      nada: await criarAluno('nada', N.nada),
      lanche: await criarAluno('lanche', N.lanche),
    };

    // Ana: mensalidade 55 € + lanche. Bruno: SEM mensalidade, explicação dada + atividade + lanche.
    // Carla: nada. Diogo: SEM mensalidade, só um lanche.
    const { error: em } = await supabaseAdmin.from('mensalidades').insert({ centro_id: centroId, aluno_id: alunos.com.id, ano: ANO, mes: MES, valor_esperado: 55, pago: false });
    if (em) throw new Error(em.message);
    const { data: sv, error: es } = await supabaseAdmin.from('servicos').insert({ nome: `Lanche PagSM ${SUFIXO}`, preco: 1.2, centro_id: centroId }).select('id').single();
    if (es || !sv) throw new Error(es?.message);
    for (const a of [alunos.com, alunos.expl, alunos.lanche]) {
      const { error } = await supabaseAdmin.from('consumos_diarios').insert({ aluno_id: a.id, servico_id: sv.id, data_consumo: HOJE, preco_aplicado: 1.2, centro_id: centroId });
      if (error) throw new Error(error.message);
    }
    const { data: at, error: ea } = await supabaseAdmin.from('atividades').insert({ centro_id: centroId, nome: `Museu PagSM ${SUFIXO}`, dia: PRIMEIRO, hora_saida: '09:00', hora_regresso: '12:00', local: 'Museu', preco: 8, anos: [8], prazo: PRIMEIRO }).select('id').single();
    if (ea || !at) throw new Error(ea?.message);
    await supabaseAdmin.from('atividades').update({ estado: 'realizada', convite_enviado_em: new Date().toISOString() }).eq('id', at.id);
    const { error: ei } = await supabaseAdmin.from('atividades_inscricoes').insert({
      centro_id: centroId, atividade_id: at.id, aluno_id: alunos.expl.id, estado: 'inscrito', preco_aplicado: 8, respondido_em: new Date().toISOString(),
      autorizacao_nome: 'Encarregado', autorizacao_origem: 'papel', autorizacao_em: new Date().toISOString(), autorizacao_texto: 'Texto de preparação.',
    });
    if (ei) throw new Error(ei.message);
    // sessão de explicações dada (insere com dado:false e só depois atualiza: é o que dispara o gatilho do preço)
    const { data: exp, error: ex } = await supabaseAdmin.from('explicacoes').insert({
      centro_id: centroId, professor_id: professorId, disciplina_id: disciplinaId, data: PRIMEIRO, hora_inicio: '15:00', created_by: professorId, dado: false, horas_dadas: null,
    }).select('id').single();
    if (ex || !exp) throw new Error(ex?.message);
    const { error: eea } = await supabaseAdmin.from('explicacoes_alunos').insert({ explicacao_id: exp.id, aluno_id: alunos.expl.id });
    if (eea) throw new Error(eea.message);
    const { error: edd } = await supabaseAdmin.from('explicacoes').update({ dado: true, horas_dadas: 1 }).eq('id', exp.id);
    if (edd) throw new Error(edd.message);
  });

  test.afterAll(async () => {
    test.setTimeout(120_000);
    await supabaseAdmin.from('atividades').delete().eq('centro_id', centroId);
    execFileSync('node', ['apagar-centro.mjs', centroId, '--confirmo-apagar', NOME_ZZTESTE], { cwd: GESTAO_DIR, encoding: 'utf8' });
    const { data: resto } = await supabaseAdmin.from('config_centro').select('id').eq('id', centroId);
    expect(resto ?? []).toHaveLength(0);
  });

  test('a lista inclui quem não tem mensalidade mas tem algo a cobrar; quem não tem nada continua fora', async ({ page }) => {
    test.setTimeout(120_000);
    await login(page);
    await abrirPagamentos(page);

    await expect(linha(page, N.com)).toHaveCount(1);
    await expect(linha(page, N.expl)).toHaveCount(1);
    await expect(linha(page, N.lanche)).toHaveCount(1);
    await expect(linha(page, N.nada)).toHaveCount(0);

    for (const nome of [N.expl, N.lanche]) {
      const l = linha(page, nome);
      await expect(l.getByTestId('sem-mensalidade')).toHaveText('Sem mensalidade');
      await expect(l.getByTestId('mensalidade-ajustar')).toHaveCount(0);
      await expect(l.getByTestId('mensalidade-valor-pago')).toHaveCount(0);
      await expect(l.getByTestId('mensalidade-data-pagamento')).toHaveCount(0);
    }
    await expect(linha(page, N.com).getByTestId('sem-mensalidade')).toHaveCount(0);

    // Bruno: extras = lanche 1,20 + atividade 8,00; explicações 15,00
    await expect(linha(page, N.expl).getByTestId('extras-total')).toHaveText('9,20 €');
    await expect(linha(page, N.expl).getByTestId('extras-atividades')).toContainText('8,00 €');
    await expect(linha(page, N.expl).getByTestId('explicacoes-estado')).toHaveText('Não pago');
    await expect(linha(page, N.lanche).getByTestId('extras-total')).toHaveText('1,20 €');
    await expect(linha(page, N.lanche).getByTestId('explicacoes-estado')).toHaveCount(0);
  });

  test('a soma das linhas bate com o total do topo (mensalidades, extras e explicações)', async ({ page }) => {
    test.setTimeout(120_000);
    await login(page);
    await abrirPagamentos(page);

    const textos = await page.getByTestId('extras-total').allTextContents();
    const somaExtrasLinhas = textos.reduce((acc, t) => acc + dinheiro(t), 0);
    expect(somaExtrasLinhas).toBeCloseTo(1.2 + 9.2 + 1.2, 2);
    expect(dinheiro(await page.getByTestId('resumo-extras-esperado').textContent())).toBeCloseTo(somaExtrasLinhas, 2);

    expect(dinheiro(await page.getByTestId('resumo-mensalidades-esperado').textContent())).toBeCloseTo(55, 2);
    expect(dinheiro(await page.getByTestId('resumo-explicacoes-esperado').textContent())).toBeCloseTo(15, 2);

    const total = 55 + somaExtrasLinhas + 15;
    expect(dinheiro(await page.getByTestId('resumo-total-esperado').textContent())).toBeCloseTo(total, 2);
  });

  test('marcar os extras como pagos funciona numa linha sem mensalidade (e só mexe em pagamentos_extras)', async ({ page }) => {
    test.setTimeout(120_000);
    await login(page);
    await abrirPagamentos(page);
    const l = linha(page, N.lanche);
    await l.getByTestId('extras-estado').click();
    await expect.poll(async () => {
      const { data } = await supabaseAdmin.from('pagamentos_extras').select('pago, valor_pago').eq('aluno_id', alunos.lanche.id).eq('ano', ANO).eq('mes', MES).maybeSingle();
      return data?.pago === true ? Number(data.valor_pago) : null;
    }, { timeout: 15_000 }).toBeCloseTo(1.2, 2);
    const { data: mens } = await supabaseAdmin.from('mensalidades').select('id').eq('aluno_id', alunos.lanche.id);
    expect(mens ?? []).toHaveLength(0);
    await abrirPagamentos(page);
    expect(dinheiro(await page.getByTestId('resumo-extras-pago').textContent())).toBeCloseTo(1.2, 2);
  });

  test('valor pago em português: mostra «1,20», aceita vírgula e grava número', async ({ page }) => {
    test.setTimeout(120_000);
    await login(page);
    await abrirPagamentos(page);
    const campo = linha(page, N.lanche).getByTestId('extras-valor-pago');
    await expect(campo).toHaveValue('1,20'); // guardado 1.2, mostrado à portuguesa
    await campo.fill('1,5');
    await campo.blur();
    await expect(campo).toHaveValue('1,50');
    await expect.poll(async () => {
      const { data } = await supabaseAdmin.from('pagamentos_extras').select('valor_pago').eq('aluno_id', alunos.lanche.id).eq('ano', ANO).eq('mes', MES).single();
      return Number(data?.valor_pago);
    }, { timeout: 15_000 }).toBe(1.5);
    // Depois de gravar, o campo é recriado (a chave muda com o valor): escrever e sair repete-se até gravar,
    // para não perder o texto se a recriação chegar entre o fill e o blur.
    await expect.poll(async () => {
      await campo.fill('1,20');
      await campo.blur();
      await page.waitForTimeout(700);
      const { data } = await supabaseAdmin.from('pagamentos_extras').select('valor_pago').eq('aluno_id', alunos.lanche.id).eq('ano', ANO).eq('mes', MES).single();
      return Number(data?.valor_pago);
    }, { timeout: 30_000 }).toBe(1.2);
    // mensalidade (Ana): marcar pago e ver «55,00»
    const ana = linha(page, N.com);
    await ana.getByRole('button', { name: /marcar pago/i }).click();
    await expect(ana.getByTestId('mensalidade-valor-pago')).toHaveValue('55,00', { timeout: 10_000 });
    await ana.getByTestId('mensalidade-valor-pago').fill('55,5');
    await ana.getByTestId('mensalidade-valor-pago').blur();
    await expect(ana.getByTestId('mensalidade-valor-pago')).toHaveValue('55,50');
    await expect.poll(async () => {
      const { data } = await supabaseAdmin.from('mensalidades').select('valor_pago').eq('aluno_id', alunos.com.id).eq('ano', ANO).eq('mes', MES).single();
      return Number(data?.valor_pago);
    }, { timeout: 15_000 }).toBe(55.5);
    await expect.poll(async () => {
      await ana.getByTestId('mensalidade-valor-pago').fill('55');
      await ana.getByTestId('mensalidade-valor-pago').blur();
      await page.waitForTimeout(700);
      const { data } = await supabaseAdmin.from('mensalidades').select('valor_pago').eq('aluno_id', alunos.com.id).eq('ano', ANO).eq('mes', MES).single();
      return Number(data?.valor_pago);
    }, { timeout: 15_000 }).toBe(55);
  });


  test('ajustar mensalidade: «Novo valor» em português (vírgula, reformata ao sair, grava número)', async ({ page }) => {
    test.setTimeout(120_000);
    const { error } = await supabaseAdmin.from('mensalidades').update({ pago: false, valor_pago: null, data_pagamento: null }).eq('aluno_id', alunos.com.id).eq('ano', ANO).eq('mes', MES);
    if (error) throw new Error(error.message);
    await login(page);
    await abrirPagamentos(page);
    await linha(page, N.com).getByTestId('mensalidade-ajustar').click();
    const dialogo = page.getByRole('dialog');
    const campo = dialogo.getByLabel('Novo valor (€)');
    await expect(campo).toHaveAttribute('placeholder', '55,00');
    await campo.fill('60,5');
    await campo.blur();
    await expect(campo).toHaveValue('60,50');
    await dialogo.getByLabel('Motivo (obrigatório)').fill('Desconto combinado com a família');
    if (process.env.CAPTURAS_AJUSTE_DIR) {
      mkdirSync(process.env.CAPTURAS_AJUSTE_DIR, { recursive: true });
      for (const [w, h] of [[1280, 900], [400, 860]] as const) {
        await page.setViewportSize({ width: w, height: h });
        await page.waitForTimeout(400);
        await page.screenshot({ path: path.join(process.env.CAPTURAS_AJUSTE_DIR, `dialogo-ajuste-${w}.png`) });
      }
      await page.setViewportSize({ width: 1280, height: 900 }); // o resto do teste usa o desktop (no telemóvel o botão «Ajustar» fica nos detalhes)
    }
    await dialogo.getByRole('button', { name: 'Guardar ajuste' }).click();
    await expect(dialogo).toHaveCount(0, { timeout: 15_000 });
    const { data } = await supabaseAdmin.from('mensalidades').select('valor_esperado').eq('aluno_id', alunos.com.id).eq('ano', ANO).eq('mes', MES).single();
    expect(Number(data?.valor_esperado)).toBe(60.5);
    // sem valor, a janela avisa em vez de gravar
    await linha(page, N.com).getByTestId('mensalidade-ajustar').click();
    await page.getByRole('dialog').getByLabel('Motivo (obrigatório)').fill('x');
    await page.getByRole('dialog').getByRole('button', { name: 'Guardar ajuste' }).click();
    await expect(page.getByTestId('ajuste-erro')).toHaveText('Indica o novo valor da mensalidade.');
  });

  test('capturas', async ({ page }) => {
    test.skip(!CAPTURAS_DIR, 'Sem CAPTURAS_DIR.');
    test.setTimeout(120_000);
    mkdirSync(CAPTURAS_DIR!, { recursive: true });
    await login(page);
    await abrirPagamentos(page);
    for (const [w, h] of [[1280, 900], [400, 860]] as const) {
      await page.setViewportSize({ width: w, height: h });
      await page.waitForTimeout(500);
      await page.screenshot({ path: path.join(CAPTURAS_DIR!, `pagamentos-sem-mensalidade-${w}.png`), fullPage: true });
    }
  });
});
