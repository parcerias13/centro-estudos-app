import { test, expect, type Page, type Browser } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import { randomInt } from 'node:crypto';
import dotenv from 'dotenv';
import { getHojeLisboa } from '../lib/dataLisboa';

dotenv.config({ path: '.env.local' });

// Marcar/desmarcar pago em Pagamentos (mensalidades, extras e explicações):
// desmarcar limpa valor_pago e data_pagamento; marcar grava o valor esperado
// desse momento (o ajustado, se houver) e a data de hoje em Lisboa.
// Só um centro ZZTESTE descartável, apagado no fim.

const BASE_URL = process.env.BASE_URL || 'http://localhost:3000';
const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const SUPABASE_ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
const CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
const SUFIXO = String(Date.now());
const HOJE = getHojeLisboa();
const [ANO, MES] = HOJE.split('-').map(Number);

const pw = () => Array.from({ length: 14 }, () => CHARS[randomInt(0, CHARS.length)]).join('');
const supabaseAdmin = createClient(SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { autoRefreshToken: false, persistSession: false } });

type Conta = { email: string; password: string; id: string };

let centroId: string;
let admin: Conta;
let professor: Conta;
let disciplinaId: number;
const limpeza: Array<() => unknown> = [];
let n = 0;

async function criarStaff(papel: string): Promise<Conta> {
  const email = `${papel}-desmarcar-${SUFIXO}@zzteste.invalid`;
  const password = pw();
  const { data, error } = await supabaseAdmin.auth.admin.createUser({ email, password, email_confirm: true });
  if (error) throw new Error(`utilizador: ${error.message}`);
  const id = data.user.id;
  limpeza.push(() => supabaseAdmin.auth.admin.deleteUser(id));
  await supabaseAdmin.auth.admin.updateUserById(id, { app_metadata: { role: papel, centro_id: centroId } });
  const { error: e2 } = await supabaseAdmin.from('staff').insert({ id, email, name: `${papel} Desmarcar ${SUFIXO}`, role: papel, centro_id: centroId });
  if (e2) throw new Error(`staff: ${e2.message}`);
  limpeza.push(() => supabaseAdmin.from('staff').delete().eq('id', id));
  return { email, password, id };
}

async function criarAluno() {
  n += 1;
  const email = `aluno-desmarcar-${n}-${SUFIXO}@zzteste.invalid`;
  const { data, error } = await supabaseAdmin.auth.admin.createUser({ email, password: pw(), email_confirm: true });
  if (error) throw new Error(`aluno auth: ${error.message}`);
  const id = data.user.id;
  limpeza.push(() => supabaseAdmin.auth.admin.deleteUser(id));
  await supabaseAdmin.auth.admin.updateUserById(id, { app_metadata: { centro_id: centroId } });
  const nome = `Aluno Desmarcar ${n} ${SUFIXO}`;
  const { error: e2 } = await supabaseAdmin.from('alunos').insert({
    id, nome, email, email_encarregado: `enc-${n}@zzteste.invalid`, telefone_encarregado: '912000000',
    ano_escolar: 6, centro_id: centroId, ativo: true, sala_estudo: true, faz_explicacoes: true,
  });
  if (e2) throw new Error(`aluno: ${e2.message}`);
  limpeza.push(() => supabaseAdmin.from('alunos').delete().eq('id', id));
  await supabaseAdmin.from('alunos_faturacao').upsert({ aluno_id: id, centro_id: centroId, mensalidade_base: 115 }, { onConflict: 'aluno_id' });
  return { id, nome };
}

async function sessaoComo(c: Conta) {
  const cliente = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { auth: { autoRefreshToken: false, persistSession: false } });
  const { error } = await cliente.auth.signInWithPassword({ email: c.email, password: c.password });
  if (error) throw new Error(`login: ${error.message}`);
  return cliente;
}

async function loginUI(p: Page, c: Conta) {
  await p.goto(`${BASE_URL}/login`, { waitUntil: 'networkidle' });
  await p.fill('input[name="identificador"]', c.email);
  await p.fill('input[type="password"]', c.password);
  await p.click('button[type="submit"]');
  await p.waitForFunction(() => !location.pathname.startsWith('/login'), { timeout: 20_000 }).catch(() => {});
}

async function comSessao(browser: Browser, c: Conta, acao: (p: Page) => Promise<void>) {
  const ctx = await browser.newContext();
  const p = await ctx.newPage();
  try { await loginUI(p, c); await acao(p); } finally { await ctx.close(); }
}

async function abrirPagamentos(p: Page, nome: string) {
  await p.goto(`${BASE_URL}/admin/pagamentos`, { waitUntil: 'networkidle' });
  const linha = p.locator('tr', { hasText: nome }).first();
  await expect(linha).toBeVisible({ timeout: 20_000 });
  return linha;
}

test.describe.configure({ mode: 'serial' });

test.describe('Marcar/desmarcar pago — centro descartável ZZTESTE', () => {
  test.beforeAll(async () => {
    const { data, error } = await supabaseAdmin.from('config_centro')
      .insert({ nome_centro: `ZZTESTE DesmarcarPagamento ${SUFIXO}`, email_remetente: `zzteste-desmarcar-${SUFIXO}@example.invalid`, resend_api_key: null })
      .select('id').single();
    if (error) throw new Error(`centro: ${error.message}`);
    centroId = data.id;
    limpeza.push(() => supabaseAdmin.from('config_centro').delete().eq('id', centroId));
    admin = await criarStaff('admin');
    professor = await criarStaff('professor');
    const { data: d, error: e2 } = await supabaseAdmin.from('subjects').insert({ name: `Disc Desmarcar ${SUFIXO}`, centro_id: centroId }).select('id').single();
    if (e2) throw new Error(`disciplina: ${e2.message}`);
    disciplinaId = d.id;
    limpeza.push(() => supabaseAdmin.from('subjects').delete().eq('id', disciplinaId));
  });

  test.afterAll(async () => {
    await supabaseAdmin.from('explicacoes_alteracoes').delete().eq('centro_id', centroId);
    const { data: ex } = await supabaseAdmin.from('explicacoes').select('id').eq('centro_id', centroId);
    for (const e of ex || []) await supabaseAdmin.from('explicacoes_alunos').delete().eq('explicacao_id', e.id);
    await supabaseAdmin.from('explicacoes').delete().eq('centro_id', centroId);
    const { data: alunos } = await supabaseAdmin.from('alunos').select('id').eq('centro_id', centroId);
    for (const a of alunos || []) {
      for (const t of ['mensalidades_ajustes', 'mensalidades', 'pagamentos_extras', 'pagamentos_explicacoes_familia', 'consumos_diarios']) {
        await supabaseAdmin.from(t).delete().eq('aluno_id', a.id);
      }
    }
    await supabaseAdmin.from('mensalidades_ajustes').delete().eq('centro_id', centroId);
    await supabaseAdmin.from('mensalidades').delete().eq('centro_id', centroId);
    await supabaseAdmin.from('pagamentos_extras').delete().eq('centro_id', centroId);
    await supabaseAdmin.from('consumos_diarios').delete().eq('centro_id', centroId);
    await supabaseAdmin.from('servicos').delete().eq('centro_id', centroId);
    for (const a of alunos || []) await supabaseAdmin.auth.admin.deleteUser(a.id).catch(() => {});
    await supabaseAdmin.from('alunos').delete().eq('centro_id', centroId);
    for (const passo of [...limpeza].reverse()) {
      try {
        const r = (await Promise.resolve(passo())) as { error?: { message: string } } | undefined;
        if (r?.error) console.warn('limpeza: passo com erro (não fatal):', r.error.message);
      } catch (err) {
        console.warn('limpeza: passo lançou (não fatal):', (err as Error)?.message);
      }
    }
  });

  test('mensalidade: marcar 115 → desmarcar (valor e data vazios) → ajustar para 80 → marcar (80, hoje)', async ({ browser }) => {
    const a = await criarAluno();
    const { data: linhaBd, error } = await supabaseAdmin.from('mensalidades')
      .insert({ centro_id: centroId, aluno_id: a.id, ano: ANO, mes: MES, valor_esperado: 115, pago: false }).select('id').single();
    if (error) throw new Error(`mensalidade: ${error.message}`);
    const estadoBd = async () => (await supabaseAdmin.from('mensalidades').select('pago, valor_pago, data_pagamento').eq('id', linhaBd.id).single()).data!;

    await comSessao(browser, admin, async (p) => {
      let linha = await abrirPagamentos(p, a.nome);
      await linha.getByTestId('mensalidade-estado').click();
      await expect(linha.getByTestId('mensalidade-estado')).toHaveText('Desmarcar', { timeout: 15_000 });
      let e = await estadoBd();
      expect(e.pago).toBe(true);
      expect(Number(e.valor_pago)).toBe(115);
      expect(e.data_pagamento).toBe(HOJE);

      await linha.getByTestId('mensalidade-estado').click();
      await expect(linha.getByTestId('mensalidade-estado')).toHaveText('Marcar pago', { timeout: 15_000 });
      e = await estadoBd();
      expect(e.pago).toBe(false);
      expect(e.valor_pago).toBeNull();
      expect(e.data_pagamento).toBeNull();
      await expect(linha.getByTestId('mensalidade-valor-pago')).toHaveValue('');
      await expect(linha.getByTestId('mensalidade-data-pagamento')).toHaveValue('');

      // Ajustar para 80 (função da direção) e marcar de novo.
      const dir = await sessaoComo(admin);
      const { error: errAjuste } = await dir.rpc('ajustar_mensalidade', { p_mensalidade: linhaBd.id, p_valor: 80, p_motivo: 'Teste desmarcar' });
      expect(errAjuste).toBeNull();
      linha = await abrirPagamentos(p, a.nome);
      await linha.getByTestId('mensalidade-estado').click();
      await expect(linha.getByTestId('mensalidade-estado')).toHaveText('Desmarcar', { timeout: 15_000 });
      e = await estadoBd();
      expect(e.pago).toBe(true);
      expect(Number(e.valor_pago)).toBe(80);
      expect(e.data_pagamento).toBe(HOJE);
    });
  });

  test('extras: marcar grava total e data de hoje; desmarcar limpa', async ({ browser }) => {
    const a = await criarAluno();
    const { data: serv, error } = await supabaseAdmin.from('servicos').insert({ nome: `Serv Desmarcar ${SUFIXO}`, preco: 6, centro_id: centroId }).select('id').single();
    if (error) throw new Error(`servico: ${error.message}`);
    const { error: e2 } = await supabaseAdmin.from('consumos_diarios').insert({ aluno_id: a.id, servico_id: serv.id, data_consumo: HOJE, preco_aplicado: 6, centro_id: centroId });
    if (e2) throw new Error(`consumo: ${e2.message}`);
    const estadoBd = async () => (await supabaseAdmin.from('pagamentos_extras').select('pago, valor_pago, data_pagamento').eq('aluno_id', a.id).eq('ano', ANO).eq('mes', MES).single()).data!;

    await comSessao(browser, admin, async (p) => {
      const linha = await abrirPagamentos(p, a.nome);
      await expect(linha.getByTestId('extras-total')).toContainText('6', { timeout: 15_000 });
      await linha.getByTestId('extras-estado').click();
      await expect(linha.getByTestId('extras-estado')).toHaveText('Pago', { timeout: 15_000 });
      let e = await estadoBd();
      expect(e.pago).toBe(true);
      expect(Number(e.valor_pago)).toBe(6);
      expect(e.data_pagamento).toBe(HOJE);
      await linha.getByTestId('extras-estado').click();
      await expect(linha.getByTestId('extras-estado')).toHaveText('Não pago', { timeout: 15_000 });
      e = await estadoBd();
      expect(e.pago).toBe(false);
      expect(e.valor_pago).toBeNull();
      expect(e.data_pagamento).toBeNull();
    });
  });

  test('explicações: marcar grava o esperado e a data de hoje; desmarcar limpa os dois', async ({ browser }) => {
    const a = await criarAluno();
    const { data: ex, error } = await supabaseAdmin.from('explicacoes').insert({
      centro_id: centroId, professor_id: professor.id, disciplina_id: disciplinaId, data: HOJE, hora_inicio: '10:00:00',
      created_by: professor.id, dado: false, estado: 'ativa', duracao_prevista_horas: 1,
    }).select('id').single();
    if (error) throw new Error(`explicação: ${error.message}`);
    const { error: e2 } = await supabaseAdmin.from('explicacoes_alunos').insert({ explicacao_id: ex.id, aluno_id: a.id });
    if (e2) throw new Error(`explicação aluno: ${e2.message}`);
    // Dar a sessão (o gatilho calcula o preço, que aqui não existe) e fixar o
    // valor cobrado à família depois, para ter um esperado conhecido.
    const { error: e3 } = await supabaseAdmin.from('explicacoes').update({ dado: true, horas_dadas: 1 }).eq('id', ex.id);
    if (e3) throw new Error(`dar sessão: ${e3.message}`);
    const { error: e4 } = await supabaseAdmin.from('explicacoes_alunos').update({ valor_cobrado_familia: 30 }).eq('explicacao_id', ex.id).eq('aluno_id', a.id);
    if (e4) throw new Error(`valor cobrado: ${e4.message}`);
    const estadoBd = async () => (await supabaseAdmin.from('pagamentos_explicacoes_familia').select('pago, valor_pago, data_pagamento').eq('aluno_id', a.id).eq('ano', ANO).eq('mes', MES).single()).data!;

    await comSessao(browser, admin, async (p) => {
      const linha = await abrirPagamentos(p, a.nome);
      await linha.getByTestId('explicacoes-estado').click();
      await expect(linha.getByTestId('explicacoes-estado')).toHaveText('Pago', { timeout: 15_000 });
      let e = await estadoBd();
      expect(e.pago).toBe(true);
      expect(Number(e.valor_pago)).toBe(30);
      expect(e.data_pagamento).toBe(HOJE);
      await linha.getByTestId('explicacoes-estado').click();
      await expect(linha.getByTestId('explicacoes-estado')).toHaveText('Não pago', { timeout: 15_000 });
      e = await estadoBd();
      expect(e.pago).toBe(false);
      expect(e.valor_pago).toBeNull();
      expect(e.data_pagamento).toBeNull();
      // Marcar outra vez: a data volta a ser a de hoje (não fica a de antes).
      await linha.getByTestId('explicacoes-estado').click();
      await expect(linha.getByTestId('explicacoes-estado')).toHaveText('Pago', { timeout: 15_000 });
      e = await estadoBd();
      expect(e.data_pagamento).toBe(HOJE);
    });
  });
});
