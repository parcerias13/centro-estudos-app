import { test, expect, type Page, type Browser } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import { randomInt } from 'node:crypto';
import dotenv from 'dotenv';
import ExcelJS from 'exceljs';
import path from 'node:path';
import os from 'node:os';
import { formatarEuro } from '../lib/ajusteMensalidade';
import { MOTIVO_JOIA_JA_FREQUENTAVA, MOTIVO_JOIA_IMPORTADO } from '../lib/joias';

dotenv.config({ path: '.env.local' });

// Matrícula sem jóia (aluno que já frequentava o centro). Só centros ZZTESTE
// descartáveis (A com jóia de 100 €, B sem jóia), apagados no fim.

const BASE_URL = process.env.BASE_URL || 'http://localhost:3000';
const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
const SUFIXO = String(Date.now());
const pw = () => Array.from({ length: 14 }, () => CHARS[randomInt(0, CHARS.length)]).join('');
const supabaseAdmin = createClient(SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { autoRefreshToken: false, persistSession: false } });

type Conta = { email: string; password: string; id: string };

let centroA: string;
let centroB: string;
let adminA: Conta;
let secretariaA: Conta;
let professorA: Conta;
let adminB: Conta;
const limpeza: Array<() => unknown> = [];
let n = 0;

async function criarCentro(nome: string, joia: number | null) {
  const { data, error } = await supabaseAdmin.from('config_centro')
    .insert({ nome_centro: `ZZTESTE ${nome} ${SUFIXO}`, email_remetente: `zzteste-${nome.toLowerCase()}-${SUFIXO}@example.invalid`, resend_api_key: null, valor_joia: joia })
    .select('id').single();
  if (error) throw new Error(`centro: ${error.message}`);
  limpeza.push(() => supabaseAdmin.from('config_centro').delete().eq('id', data.id));
  return data.id as string;
}

async function criarStaff(papel: string, centro: string, tag: string): Promise<Conta> {
  const email = `${papel}-sj-${tag}-${SUFIXO}@zzteste.invalid`;
  const password = pw();
  const { data, error } = await supabaseAdmin.auth.admin.createUser({ email, password, email_confirm: true });
  if (error) throw new Error(`utilizador: ${error.message}`);
  const id = data.user.id;
  await supabaseAdmin.auth.admin.updateUserById(id, { app_metadata: { role: papel, centro_id: centro } });
  limpeza.push(() => supabaseAdmin.auth.admin.deleteUser(id));
  const { error: e2 } = await supabaseAdmin.from('staff').insert({ id, email, name: `${papel} SJ ${tag} ${SUFIXO}`, role: papel, centro_id: centro });
  if (e2) throw new Error(`staff: ${e2.message}`);
  limpeza.push(() => supabaseAdmin.from('staff').delete().eq('id', id));
  return { email, password, id };
}

// goto que repete uma vez se a navegação for abortada por um redirecionamento
// ainda pendente do login (router.push + refresh).
async function ir(p: Page, url: string, opts?: { waitUntil?: 'networkidle' }) {
  try {
    await p.goto(url, opts);
  } catch (e) {
    if (!/ERR_ABORTED/.test((e as Error).message)) throw e;
    await p.waitForLoadState('networkidle').catch(() => {});
    await p.goto(url, opts);
  }
}

async function loginUI(p: Page, c: { email: string; password: string }) {
  await ir(p, `${BASE_URL}/login`, { waitUntil: 'networkidle' });
  await p.fill('input[name="identificador"]', c.email);
  await p.fill('input[type="password"]', c.password);
  await p.click('button[type="submit"]');
  await p.waitForFunction(() => !location.pathname.startsWith('/login'), { timeout: 20_000 }).catch(() => {});
}

async function comSessao(browser: Browser, c: Conta, acao: (p: Page) => Promise<void>) {
  const ctx = await browser.newContext();
  const p = await ctx.newPage();
  try { await loginUI(p, c); await p.waitForLoadState('networkidle').catch(() => {}); await acao(p); } finally { await ctx.close(); }
}

async function postar(p: Page, extra: Record<string, unknown>) {
  n += 1;
  const res = await p.request.post(`${BASE_URL}/api/admin/criar-aluno`, {
    data: { nome: `Aluno SemJoia ${n} ${SUFIXO}`, ano_escolar: 6, telefone_encarregado: '912000111', email_encarregado: `sj-${n}-${SUFIXO}@zzteste.invalid`, mensalidade_base: 50, dias_selecionados: [1], ...extra },
  });
  const json = (await res.json().catch(() => ({}))) as { alunoId?: string; joia?: number | null; joiaIsenta?: boolean; error?: string };
  return { res, json };
}

async function joiaEAjustes(alunoId: string) {
  const { data: joias } = await supabaseAdmin.from('joias').select('id, valor, pago, valor_pago, origem, centro_id').eq('aluno_id', alunoId);
  const ajustes = [];
  for (const j of joias || []) {
    const { data } = await supabaseAdmin.from('joias_ajustes').select('valor_antes, valor_depois, motivo, ajustado_por').eq('joia_id', j.id);
    ajustes.push(...(data || []));
  }
  return { joias: joias || [], ajustes };
}

async function estado(p: Page, acao: string, alunoId: string, extra: Record<string, unknown> = {}) {
  const res = await p.request.post(`${BASE_URL}/api/admin/estado-aluno`, { data: { acao, alunoId, ...extra } });
  return { res, json: (await res.json().catch(() => ({}))) as Record<string, unknown> };
}

test.describe.configure({ mode: 'serial' });

test.describe('Matrícula sem jóia — centros descartáveis ZZTESTE', () => {
  test.beforeAll(async () => {
    centroA = await criarCentro('SemJoiaA', 100);
    centroB = await criarCentro('SemJoiaB', null);
    adminA = await criarStaff('admin', centroA, 'A');
    secretariaA = await criarStaff('secretaria', centroA, 'A');
    professorA = await criarStaff('professor', centroA, 'A');
    adminB = await criarStaff('admin', centroB, 'B');
  });

  test.afterAll(async () => {
    const { data: alunos } = await supabaseAdmin.from('alunos').select('id').in('centro_id', [centroA, centroB]);
    const { data: joias } = await supabaseAdmin.from('joias').select('id').in('centro_id', [centroA, centroB]);
    for (const j of joias || []) await supabaseAdmin.from('joias_ajustes').delete().eq('joia_id', j.id);
    await supabaseAdmin.from('joias').delete().in('centro_id', [centroA, centroB]);
    for (const a of alunos || []) {
      for (const t of ['mensalidades', 'encarregado_codigos', 'aluno_horarios', 'alunos_faturacao']) await supabaseAdmin.from(t).delete().eq('aluno_id', a.id);
      await supabaseAdmin.auth.admin.deleteUser(a.id).catch(() => {});
    }
    await supabaseAdmin.from('alunos').delete().in('centro_id', [centroA, centroB]);
    for (const passo of [...limpeza].reverse()) {
      try { await Promise.resolve(passo()); } catch (err) { console.warn('limpeza: passo lançou (não fatal):', (err as Error)?.message); }
    }
  });

  test('direção, secretaria e professor: semJoia cria a jóia a 0 € com o ajuste registado (motivo e autor)', async ({ browser }) => {
    for (const conta of [adminA, secretariaA, professorA]) {
      await comSessao(browser, conta, async (p) => {
        const { res, json } = await postar(p, { semJoia: true });
        expect(res.status(), JSON.stringify(json)).toBe(200);
        expect(json.joia).toBe(0);
        expect(json.joiaIsenta).toBe(true);
        const { joias, ajustes } = await joiaEAjustes(json.alunoId!);
        expect(joias).toHaveLength(1);
        expect(Number(joias[0].valor)).toBe(0);
        expect(joias[0].origem).toBe('matricula');
        expect(joias[0].pago).toBe(false);
        expect(joias[0].centro_id).toBe(centroA);
        expect(ajustes).toHaveLength(1);
        expect(Number(ajustes[0].valor_antes)).toBe(100);
        expect(Number(ajustes[0].valor_depois)).toBe(0);
        expect(ajustes[0].motivo).toBe(MOTIVO_JOIA_JA_FREQUENTAVA);
        expect(ajustes[0].ajustado_por).toBe(conta.id);
      });
    }
  });

  test('sem o campo, semJoia false ou null: comportamento atual (100 €, sem ajuste)', async ({ browser }) => {
    await comSessao(browser, adminA, async (p) => {
      for (const extra of [{}, { semJoia: false }, { semJoia: null }]) {
        const { res, json } = await postar(p, extra);
        expect(res.status(), JSON.stringify(json)).toBe(200);
        expect(json.joia).toBe(100);
        expect(json.joiaIsenta).toBe(false);
        const { joias, ajustes } = await joiaEAjustes(json.alunoId!);
        expect(Number(joias[0].valor)).toBe(100);
        expect(ajustes).toHaveLength(0);
      }
    });
  });

  test('semJoia ou importado inválido (texto, número, objeto) é recusado e não cria nada', async ({ browser }) => {
    await comSessao(browser, adminA, async (p) => {
      const antes = (await supabaseAdmin.from('alunos').select('id', { count: 'exact', head: true }).eq('centro_id', centroA)).count;
      for (const extra of [{ semJoia: 'true' }, { semJoia: 1 }, { semJoia: 0 }, { semJoia: {} }, { semJoia: true, importado: 'sim' }]) {
        const { res } = await postar(p, extra);
        expect(res.status(), JSON.stringify(extra)).toBe(400);
      }
      const depois = (await supabaseAdmin.from('alunos').select('id', { count: 'exact', head: true }).eq('centro_id', centroA)).count;
      expect(depois).toBe(antes);
    });
  });

  test('centro sem jóia: o interruptor não aparece, semJoia é ignorado e não se cria nada', async ({ browser }) => {
    await comSessao(browser, adminB, async (p) => {
      await ir(p, `${BASE_URL}/admin/alunos/novo`, { waitUntil: 'networkidle' });
      await expect(p.getByPlaceholder('0.00')).toBeVisible({ timeout: 15_000 });
      await expect(p.getByTestId('joia-interruptor')).toHaveCount(0);
      const { res, json } = await postar(p, { semJoia: true });
      expect(res.status(), JSON.stringify(json)).toBe(200);
      expect(json.joia).toBeNull();
      const { joias, ajustes } = await joiaEAjustes(json.alunoId!);
      expect(joias).toHaveLength(0);
      expect(ajustes).toHaveLength(0);
    });
  });

  test('UI (professor): interruptor ligado por defeito; desligado mostra o texto e o ecrã final diz isenta', async ({ browser }) => {
    await comSessao(browser, professorA, async (p) => {
      await ir(p, `${BASE_URL}/admin/alunos/novo`, { waitUntil: 'networkidle' });
      const interruptor = p.getByTestId('joia-interruptor');
      await expect(interruptor).toBeVisible({ timeout: 15_000 });
      await expect(p.getByText('Cobrar jóia de inscrição (100 €)')).toBeVisible();
      await expect(interruptor).toHaveAttribute('aria-checked', 'true');
      await expect(p.getByTestId('joia-isento-texto')).toHaveCount(0);
      await interruptor.click();
      await expect(p.getByTestId('joia-isento-texto')).toHaveText('Aluno que já frequentava o centro — fica registado como isento.');

      const nome = `Aluno UI SemJoia ${SUFIXO}`;
      await p.locator('input[type="text"]').first().fill(nome);
      await p.locator('select').selectOption('6');
      await p.getByPlaceholder('Ex: 912345678').nth(1).fill('912345678');
      await p.locator('input[type="email"]').fill(`ui-sj-${SUFIXO}@zzteste.invalid`);
      for (const dia of ['Segunda', 'Quarta']) await p.getByRole('button', { name: dia }).click();
      await p.getByLabel('Só sai acompanhado').check(); // escolha obrigatória da saída
      await p.getByRole('button', { name: /finalizar matrícula/i }).click();
      await expect(p.getByText('Matrícula criada')).toBeVisible({ timeout: 20_000 });
      await expect(p.getByTestId('joia-criada')).toHaveText('Jóia de inscrição: isenta (já frequentava o centro)');
      const { data: aluno } = await supabaseAdmin.from('alunos').select('id').eq('nome', nome).single();
      const { joias } = await joiaEAjustes(aluno!.id);
      expect(Number(joias[0].valor)).toBe(0);
    });
  });

  test('Pagamentos (direção): a jóia isenta aparece como Isenta, com motivo e autor, sem atraso e fora do total', async ({ browser }) => {
    let alunoId = '';
    let nomeAluno = '';
    await comSessao(browser, secretariaA, async (p) => {
      const { json } = await postar(p, { semJoia: true });
      alunoId = json.alunoId!;
      const { data } = await supabaseAdmin.from('alunos').select('nome').eq('id', alunoId).single();
      nomeAluno = data!.nome;
    });
    await comSessao(browser, adminA, async (p) => {
      await ir(p, `${BASE_URL}/admin/pagamentos`, { waitUntil: 'networkidle' });
      const linha = p.getByTestId('joia-linha').filter({ hasText: nomeAluno });
      await expect(linha.getByTestId('joia-valor')).toHaveText('Isenta', { timeout: 20_000 });
      await expect(linha.getByTestId('joia-isenta')).toBeVisible();
      await expect(linha.getByTestId('joia-atraso')).toHaveCount(0);
      await linha.getByTestId('joia-ajustada').click();
      await expect(linha.getByTestId('joia-ajuste-historico')).toContainText(MOTIVO_JOIA_JA_FREQUENTAVA);
      await expect(linha.getByTestId('joia-ajuste-historico')).toContainText(`secretaria SJ A ${SUFIXO}`);
      // Total esperado: soma só as outras linhas (a isenta vale 0).
      const valores = await p.getByTestId('joia-valor').allTextContents();
      const esperado = valores.reduce((acc, t) => acc + (t === 'Isenta' ? 0 : parseFloat(t)), 0);
      await expect(p.getByText(`Esperado ${formatarEuro(esperado)}`)).toBeVisible();
    });
  });

  test('limpar dados: aluno criado sem jóia por engano apaga-se por completo (jóia e ajuste incluídos)', async ({ browser }) => {
    await comSessao(browser, adminA, async (p) => {
      const { json } = await postar(p, { semJoia: true });
      const id = json.alunoId!;
      const { data: a } = await supabaseAdmin.from('alunos').select('nome').eq('id', id).single();
      expect((await estado(p, 'apagar', id)).res.status()).toBe(200);
      const r = await estado(p, 'limpar', id, { confirmarNome: a!.nome });
      expect(r.res.status(), JSON.stringify(r.json)).toBe(200);
      expect(r.json.limpeza).toBe('completa');
      const { data: restoAluno } = await supabaseAdmin.from('alunos').select('id').eq('id', id);
      expect(restoAluno).toEqual([]);
      const { joias, ajustes } = await joiaEAjustes(id);
      expect(joias).toEqual([]);
      expect(ajustes).toEqual([]);
    });
  });

  test('limpar dados: jóia isenta na matrícula mas depois mexida (2.º ajuste, ou outro autor/motivo, ou paga) conta como histórico', async ({ browser }) => {
    await comSessao(browser, adminA, async (p) => {
      const casos: Array<(joiaId: string, alunoId: string) => Promise<void>> = [
        async (joiaId) => { await supabaseAdmin.from('joias_ajustes').insert({ centro_id: centroA, joia_id: joiaId, valor_antes: 0, valor_depois: 50, motivo: 'Afinal paga metade', ajustado_por: adminA.id }); },
        async (joiaId) => { await supabaseAdmin.from('joias_ajustes').update({ motivo: 'Outro motivo' }).eq('joia_id', joiaId); },
        async (joiaId) => { await supabaseAdmin.from('joias_ajustes').update({ ajustado_por: secretariaA.id }).eq('joia_id', joiaId); },
        async (joiaId) => { await supabaseAdmin.from('joias').update({ pago: true, valor_pago: 0, data_pagamento: '2026-01-01' }).eq('id', joiaId); },
      ];
      for (const [i, alterar] of casos.entries()) {
        const { json } = await postar(p, { semJoia: true });
        const id = json.alunoId!;
        const { joias } = await joiaEAjustes(id);
        await alterar(joias[0].id, id);
        const { data: a } = await supabaseAdmin.from('alunos').select('nome').eq('id', id).single();
        expect((await estado(p, 'apagar', id)).res.status()).toBe(200);
        const r = await estado(p, 'limpar', id, { confirmarNome: a!.nome });
        expect(r.res.status(), JSON.stringify(r.json)).toBe(200);
        expect(r.json.limpeza, `caso ${i}`).toBe('parcial');
      }
    });
  });

  // ---------- Importação por Excel ----------
  const CABECALHOS = [
    'Nome*', 'Data Nascimento*', 'Ano Escolar*', 'Mensalidade Base*',
    'Nome de Utilizador do Aluno', 'Email Encarregado', 'Telefone Encarregado',
    'Telemovel Aluno', 'Dias Semana', 'Saida Autorizada', 'Usa App', 'NIF Encarregado', 'Morada Encarregado',
  ];
  async function xlsx(nomes: string[]) {
    const wb = new ExcelJS.Workbook();
    const sheet = wb.addWorksheet('Alunos');
    sheet.addRow(CABECALHOS);
    for (const nome of nomes) sheet.addRow([nome, '2012-05-10', 6, 80, '', `imp-${randomInt(0, 1e9)}@zzteste.invalid`, '912000222', '', 'Segunda', 'Não', 'Sim', '', '']);
    const caminho = path.join(os.tmpdir(), `zzteste-sj-${SUFIXO}-${randomInt(0, 1_000_000)}.xlsx`);
    await wb.xlsx.writeFile(caminho);
    return caminho;
  }
  async function importar(p: Page, nomes: string[], cobrar: boolean) {
    await ir(p, `${BASE_URL}/admin/alunos`, { waitUntil: 'networkidle' });
    await p.setInputFiles('input[type="file"]', await xlsx(nomes));
    const confirmar = p.getByRole('button', { name: /confirmar importação/i });
    await expect(confirmar).toBeVisible({ timeout: 15_000 });
    const opcao = p.getByTestId('importar-cobrar-joia');
    await expect(opcao).toBeVisible();
    await expect(opcao).not.toBeChecked();
    if (cobrar) await opcao.check();
    await confirmar.click();
    await expect(p.getByText(/aluno\(s\) criado\(s\) com sucesso/i)).toBeVisible({ timeout: 30_000 });
  }

  test('importação: jóia isenta por defeito (motivo de importado); com «Cobrar jóia a todos» cobra 100 €', async ({ browser }) => {
    const nomesIsentos = [`Importado Isento ${SUFIXO}`, `Importado Isento Dois ${SUFIXO}`];
    const nomeCobrado = `Importado Cobrado ${SUFIXO}`;
    await comSessao(browser, adminA, async (p) => {
      await importar(p, nomesIsentos, false);
      for (const nome of nomesIsentos) {
        const { data: a } = await supabaseAdmin.from('alunos').select('id').eq('nome', nome).single();
        const { joias, ajustes } = await joiaEAjustes(a!.id);
        expect(Number(joias[0].valor)).toBe(0);
        expect(ajustes).toHaveLength(1);
        expect(ajustes[0].motivo).toBe(MOTIVO_JOIA_IMPORTADO);
        expect(ajustes[0].ajustado_por).toBe(adminA.id);
        expect(Number(ajustes[0].valor_antes)).toBe(100);
      }
      await importar(p, [nomeCobrado], true);
      const { data: a } = await supabaseAdmin.from('alunos').select('id').eq('nome', nomeCobrado).single();
      const { joias, ajustes } = await joiaEAjustes(a!.id);
      expect(Number(joias[0].valor)).toBe(100);
      expect(ajustes).toHaveLength(0);
    });
  });

  test('importação num centro sem jóia: a opção não aparece e não se cria jóia', async ({ browser }) => {
    const nome = `Importado SemCentroJoia ${SUFIXO}`;
    await comSessao(browser, adminB, async (p) => {
      await ir(p, `${BASE_URL}/admin/alunos`, { waitUntil: 'networkidle' });
      await p.setInputFiles('input[type="file"]', await xlsx([nome]));
      const confirmar = p.getByRole('button', { name: /confirmar importação/i });
      await expect(confirmar).toBeVisible({ timeout: 15_000 });
      await expect(p.getByTestId('importar-cobrar-joia')).toHaveCount(0);
      await confirmar.click();
      await expect(p.getByText(/aluno\(s\) criado\(s\) com sucesso/i)).toBeVisible({ timeout: 30_000 });
      const { data: a } = await supabaseAdmin.from('alunos').select('id').eq('nome', nome).single();
      expect((await joiaEAjustes(a!.id)).joias).toHaveLength(0);
    });
  });
});
