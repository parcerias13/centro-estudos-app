import { test, expect, type Page, type Browser } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import { randomInt } from 'node:crypto';
import dotenv from 'dotenv';
import ExcelJS from 'exceljs';
import path from 'node:path';
import os from 'node:os';
import { getHojeLisboa } from '../lib/dataLisboa';
import { mensalidadeEmAtraso } from '../lib/mensalidadeEmAtraso';
import { valorMensalidadeDoMes } from '../lib/ajusteMensalidade';

dotenv.config({ path: '.env.local' });

// Ajuste da mensalidade de um mês pela direção (função ajustar_mensalidade).
// Só centros ZZTESTE descartáveis, apagados no fim.

const BASE_URL = process.env.BASE_URL || 'http://localhost:3000';
const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const SUPABASE_ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
const CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
const SUFIXO = String(Date.now());
const MOTIVO = `Acordo com a família ${SUFIXO}`;
const CODIGO = '4827';

const [ANO, MES] = getHojeLisboa().split('-').map(Number);
// Um mês deste ano SEM linha de mensalidade (conta a ficha).
const MES_OUTRO = MES === 1 ? 2 : 1;

const pw = () => Array.from({ length: 14 }, () => CHARS[randomInt(0, CHARS.length)]).join('');
const supabaseAdmin = createClient(SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { autoRefreshToken: false, persistSession: false } });

type Conta = { email: string; password: string; id: string };
type Aluno = Conta & { nome: string; mensalidadeId: string };

let centroId: string;
let admin: Conta;
let secretaria: Conta;
const limpeza: Array<() => unknown> = [];
let n = 0;

async function criarAuth(email: string, password: string, meta: Record<string, unknown>) {
  const { data, error } = await supabaseAdmin.auth.admin.createUser({ email, password, email_confirm: true });
  if (error) throw new Error(`utilizador ${email}: ${error.message}`);
  await supabaseAdmin.auth.admin.updateUserById(data.user.id, { app_metadata: meta });
  limpeza.push(() => supabaseAdmin.auth.admin.deleteUser(data.user.id));
  return data.user.id;
}

async function criarStaff(papel: string): Promise<Conta> {
  const email = `${papel}-ajuste-${SUFIXO}@zzteste.invalid`;
  const password = pw();
  const id = await criarAuth(email, password, { role: papel, centro_id: centroId });
  const { error } = await supabaseAdmin.from('staff').insert({ id, email, name: `${papel} Ajuste ${SUFIXO}`, role: papel, centro_id: centroId });
  if (error) throw new Error(`staff: ${error.message}`);
  limpeza.push(() => supabaseAdmin.from('staff').delete().eq('id', id));
  return { email, password, id };
}

async function criarAluno(opts: { valor?: number; pago?: boolean; comLinha?: boolean } = {}): Promise<Aluno> {
  n += 1;
  const email = `aluno-ajuste-${n}-${SUFIXO}@zzteste.invalid`;
  const password = pw();
  const id = await criarAuth(email, password, { centro_id: centroId });
  const nome = `Aluno Ajuste ${n} ${SUFIXO}`;
  const { error } = await supabaseAdmin.from('alunos').insert({
    id, nome, email, email_encarregado: `enc-${n}@zzteste.invalid`, telefone_encarregado: '912000000',
    ano_escolar: 6, centro_id: centroId, ativo: true, sala_estudo: true, faz_explicacoes: false,
  });
  if (error) throw new Error(`aluno: ${error.message}`);
  limpeza.push(() => supabaseAdmin.from('alunos').delete().eq('id', id));
  await supabaseAdmin.from('alunos_faturacao').upsert({ aluno_id: id, centro_id: centroId, mensalidade_base: 115 }, { onConflict: 'aluno_id' });
  let mensalidadeId = '';
  if (opts.comLinha !== false) {
    const valor = opts.valor ?? 115;
    const { data, error: e2 } = await supabaseAdmin.from('mensalidades').insert({
      centro_id: centroId, aluno_id: id, ano: ANO, mes: MES, valor_esperado: valor, pago: !!opts.pago,
      valor_pago: opts.pago ? valor : null, data_pagamento: opts.pago ? getHojeLisboa() : null,
    }).select('id').single();
    if (e2) throw new Error(`mensalidade: ${e2.message}`);
    mensalidadeId = data.id;
  }
  return { id, email, password, nome, mensalidadeId };
}

async function sessaoComo(c: Conta) {
  const cliente = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { auth: { autoRefreshToken: false, persistSession: false } });
  const { error } = await cliente.auth.signInWithPassword({ email: c.email, password: c.password });
  if (error) throw new Error(`login ${c.email}: ${error.message}`);
  return cliente;
}

async function loginUI(p: Page, c: { email: string; password: string }) {
  await p.goto(`${BASE_URL}/login`, { waitUntil: 'networkidle' });
  await p.fill('input[name="identificador"]', c.email);
  await p.fill('input[type="password"]', c.password);
  await p.click('button[type="submit"]');
  await p.waitForFunction(() => !location.pathname.startsWith('/login'), { timeout: 20_000 }).catch(() => {});
}

async function comSessao(browser: Browser, c: { email: string; password: string }, acao: (p: Page) => Promise<void>) {
  const ctx = await browser.newContext();
  const p = await ctx.newPage();
  try { await loginUI(p, c); await acao(p); } finally { await ctx.close(); }
}

async function valorDaLinha(mensalidadeId: string) {
  const { data } = await supabaseAdmin.from('mensalidades').select('valor_esperado').eq('id', mensalidadeId).single();
  return Number(data!.valor_esperado);
}

function linhaPagamentos(p: Page, nome: string) {
  return p.locator('tr', { hasText: nome }).first();
}

async function ajustarPelaUI(p: Page, a: Aluno, valor: string, motivo: string) {
  await p.goto(`${BASE_URL}/admin/pagamentos`, { waitUntil: 'networkidle' });
  const linha = linhaPagamentos(p, a.nome);
  await expect(linha).toBeVisible({ timeout: 20_000 });
  await linha.getByTestId('mensalidade-ajustar').click();
  const dialogo = p.getByRole('dialog', { name: 'Ajustar mensalidade' });
  await expect(dialogo).toBeVisible();
  await dialogo.getByLabel('Novo valor (€)').fill(valor);
  await dialogo.getByLabel('Motivo (obrigatório)').fill(motivo);
  await dialogo.getByRole('button', { name: 'Guardar ajuste' }).click();
}

test.describe.configure({ mode: 'serial' });

test.describe('Ajuste da mensalidade do mês — centro descartável ZZTESTE', () => {
  let principal: Aluno;

  test.beforeAll(async () => {
    const { data, error } = await supabaseAdmin.from('config_centro')
      .insert({ nome_centro: `ZZTESTE AjusteMensalidade ${SUFIXO}`, email_remetente: `zzteste-ajuste-${SUFIXO}@example.invalid`, resend_api_key: null })
      .select('id').single();
    if (error) throw new Error(`centro: ${error.message}`);
    centroId = data.id;
    limpeza.push(() => supabaseAdmin.from('config_centro').delete().eq('id', centroId));
    admin = await criarStaff('admin');
    secretaria = await criarStaff('secretaria');
    principal = await criarAluno();
    await supabaseAdmin.rpc('definir_codigo_encarregado', { p_aluno_id: principal.id, p_codigo: CODIGO });
  });

  test.afterAll(async () => {
    const { data: alunos } = await supabaseAdmin.from('alunos').select('id').eq('centro_id', centroId);
    const ids = (alunos || []).map((a) => a.id);
    const { data: linhas } = await supabaseAdmin.from('mensalidades').select('id').eq('centro_id', centroId);
    for (const l of linhas || []) await supabaseAdmin.from('mensalidades_ajustes').delete().eq('mensalidade_id', l.id);
    await supabaseAdmin.from('mensalidades_ajustes').delete().eq('centro_id', centroId);
    for (const id of ids) {
      await supabaseAdmin.from('mensalidades').delete().eq('aluno_id', id);
      await supabaseAdmin.auth.admin.deleteUser(id).catch(() => {});
    }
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

  test('funções puras: valor do mês e 0 € nunca em atraso', () => {
    expect(valorMensalidadeDoMes({ valor_esperado: 80 }, 115)).toBe(80);
    expect(valorMensalidadeDoMes({ valor_esperado: 0 }, 115)).toBe(0);
    expect(valorMensalidadeDoMes(null, 115)).toBe(115);
    expect(valorMensalidadeDoMes(undefined, '45')).toBe(45);
    const base = { pago: false, ano: 2020, mes: 1, diaLimite: 8, hojeISO: '2026-12-03' };
    expect(mensalidadeEmAtraso({ ...base, valorEsperado: 0 })).toBe(false);
    expect(mensalidadeEmAtraso({ ...base, valorEsperado: 80 })).toBe(true);
  });

  test('direção ajusta 115 → 80 com motivo: a linha mostra 80 e "(ficha: 115 €)", o histórico mostra o motivo', async ({ browser }) => {
    await comSessao(browser, admin, async (p) => {
      await p.goto(`${BASE_URL}/admin/pagamentos`, { waitUntil: 'networkidle' });
      const linha0 = linhaPagamentos(p, principal.nome);
      await linha0.getByTestId('mensalidade-ajustar').click();
      await expect(p.getByTestId('ajuste-valor-atual')).toHaveText('115,00 €');
      await expect(p.getByTestId('ajuste-valor-ficha')).toHaveText('115,00 €');
      await p.getByRole('dialog').getByRole('button', { name: 'Cancelar' }).click();

      await ajustarPelaUI(p, principal, '80', MOTIVO);
      const linha = linhaPagamentos(p, principal.nome);
      await expect(linha.getByTestId('mensalidade-valor-ajustado')).toContainText('80,00 €', { timeout: 15_000 });
      await expect(linha.getByTestId('mensalidade-valor-ajustado')).toContainText('(ficha: 115,00 €)');
      await linha.getByTestId('mensalidade-ajustada').click();
      await expect(linha.getByTestId('mensalidade-ajuste-historico')).toContainText(MOTIVO);
      await expect(linha.getByTestId('mensalidade-ajuste-historico')).toContainText(`admin Ajuste ${SUFIXO}`);
    });
    expect(await valorDaLinha(principal.mensalidadeId)).toBe(80);
    const { data: hist } = await supabaseAdmin.from('mensalidades_ajustes').select('valor_antes, valor_depois, motivo, ajustado_por, centro_id').eq('mensalidade_id', principal.mensalidadeId);
    expect(hist).toHaveLength(1);
    expect(Number(hist![0].valor_antes)).toBe(115);
    expect(Number(hist![0].valor_depois)).toBe(80);
    expect(hist![0].motivo).toBe(MOTIVO);
    expect(hist![0].ajustado_por).toBe(admin.id);
    expect(hist![0].centro_id).toBe(centroId);
    // A ficha não muda.
    const { data: ficha } = await supabaseAdmin.from('alunos_faturacao').select('mensalidade_base').eq('aluno_id', principal.id).single();
    expect(Number(ficha!.mensalidade_base)).toBe(115);
  });

  test('erros: sem motivo, valor negativo, mesmo valor e linha paga — mensagem do servidor mostrada, nada muda', async ({ browser }) => {
    const paga = await criarAluno({ pago: true });
    await comSessao(browser, admin, async (p) => {
      await p.goto(`${BASE_URL}/admin/pagamentos`, { waitUntil: 'networkidle' });
      const linha = linhaPagamentos(p, principal.nome);
      await expect(linha).toBeVisible({ timeout: 20_000 });

      for (const [valor, motivo] of [['70', ''], ['-5', 'motivo qualquer'], ['80', 'igual ao atual']] as const) {
        await linha.getByTestId('mensalidade-ajustar').click();
        const dialogo = p.getByRole('dialog', { name: 'Ajustar mensalidade' });
        await dialogo.getByLabel('Novo valor (€)').fill(valor);
        await dialogo.getByLabel('Motivo (obrigatório)').fill(motivo);
        await dialogo.getByRole('button', { name: 'Guardar ajuste' }).click();
        await expect(dialogo.getByTestId('ajuste-erro')).toHaveText(/\S+/, { timeout: 15_000 });
        await dialogo.getByRole('button', { name: 'Cancelar' }).click();
      }

      // Linha paga: botão desativado com a explicação.
      const linhaPaga = linhaPagamentos(p, paga.nome);
      await expect(linhaPaga.getByTestId('mensalidade-ajustar')).toBeDisabled();
      await expect(linhaPaga.getByTestId('mensalidade-ajustar-aviso')).toHaveText('Desmarca o pagamento para ajustar');
    });
    expect(await valorDaLinha(principal.mensalidadeId)).toBe(80);
    const { data: hist } = await supabaseAdmin.from('mensalidades_ajustes').select('id').eq('mensalidade_id', principal.mensalidadeId);
    expect(hist).toHaveLength(1);

    // A função recusa a linha paga mesmo chamada diretamente.
    const dir = await sessaoComo(admin);
    const { error } = await dir.rpc('ajustar_mensalidade', { p_mensalidade: paga.mensalidadeId, p_valor: 50, p_motivo: 'teste' });
    expect(error).not.toBeNull();
    expect(await valorDaLinha(paga.mensalidadeId)).toBe(115);
  });

  test('a secretaria não vê o botão, não chama a função e não lê o histórico', async ({ browser }) => {
    await comSessao(browser, secretaria, async (p) => {
      await p.goto(`${BASE_URL}/admin/pagamentos`, { waitUntil: 'networkidle' });
      await expect(p.getByTestId('mensalidade-ajustar')).toHaveCount(0);
      expect(await p.content()).not.toContain(MOTIVO);
    });
    const sec = await sessaoComo(secretaria);
    const { error } = await sec.rpc('ajustar_mensalidade', { p_mensalidade: principal.mensalidadeId, p_valor: 10, p_motivo: 'não devia' });
    expect(error).not.toBeNull();
    expect(await valorDaLinha(principal.mensalidadeId)).toBe(80);
    const { data } = await sec.from('mensalidades_ajustes').select('id, motivo');
    expect(data ?? []).toEqual([]);
  });

  test('Área dos Encarregados mostra 80 e nunca o motivo', async ({ browser }) => {
    await comSessao(browser, principal, async (p) => {
      await p.goto(`${BASE_URL}/encarregados`, { waitUntil: 'networkidle' });
      await p.fill('input[inputMode="numeric"]', CODIGO);
      await p.getByRole('button', { name: /^entrar$/i }).click();
      await expect(p.getByTestId('resumo-mes')).toBeVisible({ timeout: 15_000 });
      await expect(p.getByTestId('mensalidade-valor')).toHaveText('80,00 €');
      expect(await p.content()).not.toContain(MOTIVO);
    });
  });

  test('extrato e exportação em Excel usam 80 nesse mês e a ficha (115) noutro mês', async ({ browser }) => {
    await comSessao(browser, admin, async (p) => {
      await p.goto(`${BASE_URL}/admin/alunos/extrato?id=${principal.id}`, { waitUntil: 'networkidle' });
      const mensalidade = p.locator('p', { hasText: 'Mensalidade Base' }).locator('xpath=following-sibling::p');
      await expect(mensalidade).toContainText('80,00 €', { timeout: 15_000 });
      expect(await p.content()).not.toContain(MOTIVO);
      await p.locator('select', { hasText: 'Janeiro' }).first().selectOption(String(MES_OUTRO));
      await expect(mensalidade).toContainText('115,00 €', { timeout: 15_000 });

      const exportar = async (mes: number): Promise<number> => {
        await p.goto(`${BASE_URL}/admin/alunos`, { waitUntil: 'networkidle' });
        await p.getByRole('button', { name: /importar e exportar/i }).click();
        await p.getByRole('menuitem', { name: /exportar faturação/i }).click();
        await p.locator('select', { hasText: 'Janeiro' }).last().selectOption(String(mes));
        await p.getByRole('button', { name: /selecionar alunos/i }).click();
        await p.locator('label', { hasText: principal.nome }).locator('input[type="checkbox"]').check();
        const [download] = await Promise.all([p.waitForEvent('download'), p.getByRole('button', { name: /gerar excel/i }).click()]);
        const ficheiro = path.join(os.tmpdir(), `zzteste-ajuste-${SUFIXO}-${mes}.xlsx`);
        await download.saveAs(ficheiro);
        const wb = new ExcelJS.Workbook();
        await wb.xlsx.readFile(ficheiro);
        const folha = wb.getWorksheet('Faturação')!;
        expect(JSON.stringify(folha.getRow(2).values)).not.toContain(MOTIVO);
        return Number(folha.getRow(2).getCell(6).value);
      };
      expect(await exportar(MES)).toBe(80);
      expect(await exportar(MES_OUTRO)).toBe(115);
    });
  });

  test('mês oferecido (0 €): visível em Pagamentos como "Oferecido", sem atraso; família vê "Sem custo", sem atraso', async ({ browser }) => {
    const oferta = await criarAluno({ valor: 115 });
    await supabaseAdmin.rpc('definir_codigo_encarregado', { p_aluno_id: oferta.id, p_codigo: CODIGO });
    await comSessao(browser, admin, async (p) => {
      await ajustarPelaUI(p, oferta, '0', 'Mês oferecido');
      const linha = linhaPagamentos(p, oferta.nome);
      await expect(linha.getByTestId('mensalidade-valor-ajustado')).toContainText('0,00 €', { timeout: 15_000 });
      await expect(linha.getByTestId('mensalidade-oferecido')).toBeVisible();
      await expect(linha.getByTestId('mensalidade-atraso')).toHaveCount(0);
      await expect(linha.getByTestId('mensalidade-estado')).toHaveCount(0);
    });
    expect(await valorDaLinha(oferta.mensalidadeId)).toBe(0);
    await comSessao(browser, oferta, async (p) => {
      await p.goto(`${BASE_URL}/encarregados`, { waitUntil: 'networkidle' });
      await p.fill('input[inputMode="numeric"]', CODIGO);
      await p.getByRole('button', { name: /^entrar$/i }).click();
      await expect(p.getByTestId('resumo-mes')).toBeVisible({ timeout: 15_000 });
      await expect(p.getByTestId('mensalidade-valor')).toHaveText('0,00 €');
      await expect(p.getByTestId('mensalidade-selo')).toContainText('Sem custo');
      await expect(p.getByTestId('mensalidade-atraso')).toHaveCount(0);
    });
  });
});
