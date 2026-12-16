import { test, expect, type Page, type Browser, type APIResponse } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import { randomInt } from 'node:crypto';
import dotenv from 'dotenv';
import { eSoExplicacoes, mensalidadePorDias } from '../lib/mensalidadePorDias';
import { aceitarConfirmacoes } from './helpers/confirmacao';

dotenv.config({ path: '.env.local' });

// O professor cria matrículas (/admin/alunos/novo + POST /api/admin/criar-aluno).
// A mensalidade dele é SEMPRE calculada no servidor pela tabela
// config_centro.precos_mensalidade_dias e pelos dias do horário; o valor do
// pedido é ignorado. A direção continua a escrever o valor. Só centros
// ZZTESTE descartáveis (um com tabela, um sem tabela, um "outro" centro),
// todos apagados no fim. Cada teste abre o seu próprio browser context.

const BASE_URL = process.env.BASE_URL || 'http://localhost:3000';
const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const SUPABASE_ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
const CHARS_PASSWORD = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
const SUFIXO = String(Date.now());
const TABELA = { '1': 70, '2': 95, '3': 115, '4': 140, '5': 140 };

function gerarPasswordSegura(tamanho = 14) {
  return Array.from({ length: tamanho }, () => CHARS_PASSWORD[randomInt(0, CHARS_PASSWORD.length)]).join('');
}

const supabaseAdmin = createClient(SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { autoRefreshToken: false, persistSession: false },
});

type Conta = { email: string; password: string; id: string };

let centroId: string;
let centroSemTabelaId: string;
let outroCentroId: string;
let admin: Conta;
let secretaria: Conta;
let professor: Conta;
let professorSemTabela: Conta;
let outroProfessor: Conta;
const limpeza: Array<() => unknown> = [];

async function criarCentro(nome: string, tabela: Record<string, number> | null) {
  const { data, error } = await supabaseAdmin
    .from('config_centro')
    .insert({ nome_centro: `ZZTESTE ${nome} ${SUFIXO}`, email_remetente: `zzteste-${nome.toLowerCase()}-${SUFIXO}@example.invalid`, resend_api_key: null, precos_mensalidade_dias: tabela })
    .select('id')
    .single();
  if (error) throw new Error(`criar centro ${nome}: ${error.message}`);
  limpeza.push(() => supabaseAdmin.from('config_centro').delete().eq('id', data.id));
  return data.id as string;
}

async function criarStaff(papel: string, nome: string, centro: string): Promise<Conta> {
  const email = `${nome.toLowerCase().replace(/\s+/g, '-')}-${SUFIXO}@zzteste.invalid`;
  const password = gerarPasswordSegura();
  const { data, error } = await supabaseAdmin.auth.admin.createUser({ email, password, email_confirm: true });
  if (error) throw new Error(`criar utilizador ${email}: ${error.message}`);
  const id = data.user.id;
  limpeza.push(() => supabaseAdmin.auth.admin.deleteUser(id));
  const { error: metaError } = await supabaseAdmin.auth.admin.updateUserById(id, { app_metadata: { role: papel, centro_id: centro } });
  if (metaError) throw new Error(`app_metadata ${email}: ${metaError.message}`);
  const { error: staffError } = await supabaseAdmin.from('staff').insert({ id, email, name: nome, role: papel, centro_id: centro });
  if (staffError) throw new Error(`criar staff ${nome}: ${staffError.message}`);
  limpeza.push(() => supabaseAdmin.from('staff').delete().eq('id', id));
  return { email, password, id };
}

async function loginUI(p: Page, conta: Conta) {
  await p.goto(`${BASE_URL}/login`, { waitUntil: 'networkidle' });
  await p.fill('input[name="identificador"]', conta.email);
  await p.fill('input[type="password"]', conta.password);
  await p.click('button[type="submit"]');
  await p.waitForFunction(() => !location.pathname.startsWith('/login'), { timeout: 20_000 }).catch(() => {});
}

async function comSessaoUI(browser: Browser, conta: Conta, acao: (p: Page) => Promise<void>) {
  const context = await browser.newContext();
  const p = await context.newPage();
  await aceitarConfirmacoes(p);
  try {
    await loginUI(p, conta);
    await acao(p);
  } finally {
    await context.close();
  }
}

async function sessaoComo(conta: Conta) {
  const cliente = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { auth: { autoRefreshToken: false, persistSession: false } });
  const { error } = await cliente.auth.signInWithPassword({ email: conta.email, password: conta.password });
  if (error) throw new Error(`login ${conta.email}: ${error.message}`);
  return cliente;
}

let contador = 0;
function corpo(extra: Record<string, unknown>) {
  contador += 1;
  return {
    nome: `Aluno MatProf ${SUFIXO} ${contador}`,
    ano_escolar: 6,
    telefone_encarregado: '912000111',
    email_encarregado: `enc-${SUFIXO}-${contador}@zzteste.invalid`,
    ...extra,
  };
}

type RespostaCriar = { alunoId: string; mensalidadeBase: number; avisoSemTabela?: boolean; error?: string };

async function criarPelaApi(p: Page, extra: Record<string, unknown>): Promise<{ res: APIResponse; json: RespostaCriar }> {
  const res = await p.request.post(`${BASE_URL}/api/admin/criar-aluno`, { data: corpo(extra) });
  const json = (await res.json().catch(() => ({}))) as RespostaCriar;
  return { res, json };
}

async function mensalidadeGravada(alunoId: string) {
  const { data, error } = await supabaseAdmin.from('alunos_faturacao').select('mensalidade_base, centro_id, nif_encarregado, morada_encarregado').eq('aluno_id', alunoId).single();
  expect(error).toBeNull();
  return data!;
}

test.describe.configure({ mode: 'serial' });

test.describe('Matrícula pelo professor — centros descartáveis ZZTESTE', () => {
  test.beforeAll(async () => {
    centroId = await criarCentro('MatProf', TABELA);
    centroSemTabelaId = await criarCentro('MatProfSemTabela', null);
    outroCentroId = await criarCentro('MatProfOutro', TABELA);
    admin = await criarStaff('admin', `Admin MatProf ${SUFIXO}`, centroId);
    secretaria = await criarStaff('secretaria', `Secretaria MatProf ${SUFIXO}`, centroId);
    professor = await criarStaff('professor', `Professor MatProf ${SUFIXO}`, centroId);
    professorSemTabela = await criarStaff('professor', `Professor SemTabela ${SUFIXO}`, centroSemTabelaId);
    outroProfessor = await criarStaff('professor', `Professor Outro ${SUFIXO}`, outroCentroId);
  });

  test.afterAll(async () => {
    const { data: alunos } = await supabaseAdmin.from('alunos').select('id').in('centro_id', [centroId, centroSemTabelaId, outroCentroId]);
    for (const a of alunos || []) await supabaseAdmin.auth.admin.deleteUser(a.id).catch(() => {});
    await supabaseAdmin.from('alunos').delete().in('centro_id', [centroId, centroSemTabelaId, outroCentroId]);
    for (const passo of [...limpeza].reverse()) {
      try {
        const r = (await Promise.resolve(passo())) as { error?: { message: string } } | undefined;
        if (r?.error) console.warn('limpeza: passo com erro (não fatal):', r.error.message);
      } catch (err) {
        console.warn('limpeza: passo lançou (não fatal):', (err as Error)?.message);
      }
    }
  });

  test('função pura: dias distintos, máximo, sem dias e sem tabela', () => {
    expect(mensalidadePorDias(TABELA, [1])).toBe(70);
    expect(mensalidadePorDias(TABELA, [1, 3, 5])).toBe(115);
    expect(mensalidadePorDias(TABELA, [1, 1, 1])).toBe(70);
    expect(mensalidadePorDias(TABELA, [1, 2, 3, 4, 5, 6])).toBe(140);
    expect(mensalidadePorDias(TABELA, [])).toBe(0);
    expect(mensalidadePorDias(null, [1, 2])).toBe(0);
    expect(mensalidadePorDias(TABELA, [1, 2, 3], true)).toBe(0);
    expect(eSoExplicacoes(false, true)).toBe(true);
    expect(eSoExplicacoes(true, true)).toBe(false);
  });

  test('professor abre /admin/alunos/novo, vê o valor calculado só de leitura e cria o aluno pela UI', async ({ browser }) => {
    await comSessaoUI(browser, professor, async (p) => {
      // O botão está na lista de alunos.
      await p.goto(`${BASE_URL}/admin/alunos`, { waitUntil: 'networkidle' });
      await expect(p.getByRole('link', { name: /nova matrícula/i })).toBeVisible({ timeout: 15_000 });
      await p.getByRole('link', { name: /nova matrícula/i }).click();
      await expect(p).toHaveURL(/\/admin\/alunos\/novo$/, { timeout: 15_000 });

      const nome = `Aluno UI MatProf ${SUFIXO}`;
      await p.locator('input[type="text"]').first().fill(nome);
      await p.locator('select').selectOption('6');
      await p.getByPlaceholder('Ex: 912345678').nth(1).fill('912345678');
      await p.locator('input[type="email"]').fill(`ui-${SUFIXO}@zzteste.invalid`);
      await p.getByPlaceholder('Ex: 123456789').fill('123456789');
      await p.getByPlaceholder('Rua Exemplo, 123, Porto').fill('Rua do Teste, 1, Porto');

      // Sem input de mensalidade para o professor: só o valor calculado.
      await expect(p.getByPlaceholder('0.00')).toHaveCount(0);
      const calculada = p.getByTestId('mensalidade-calculada');
      await expect(calculada).toContainText('0,00 €');
      for (const dia of ['Segunda', 'Quarta', 'Sexta']) await p.getByRole('button', { name: dia }).click();
      await expect(calculada).toContainText('115,00 €');

      await p.getByLabel('Só sai acompanhado').check(); // escolha obrigatória da saída
      await p.getByRole('button', { name: /finalizar matrícula/i }).click();
      await expect(p.getByText('Matrícula criada')).toBeVisible({ timeout: 20_000 });
      await expect(p.getByText('Mensalidade Fixada')).toBeVisible();
      await expect(p.getByText('Código dos Encarregados')).toBeVisible();

      const { data: aluno } = await supabaseAdmin.from('alunos').select('id, centro_id').eq('nome', nome).single();
      expect(aluno!.centro_id).toBe(centroId);
      const fat = await mensalidadeGravada(aluno!.id);
      expect(Number(fat.mensalidade_base)).toBe(115);
      expect(fat.nif_encarregado).toBe('123456789');
      expect(fat.morada_encarregado).toBe('Rua do Teste, 1, Porto');
      const { data: dias } = await supabaseAdmin.from('aluno_horarios').select('dia_semana').eq('aluno_id', aluno!.id);
      expect((dias || []).map((d) => d.dia_semana).sort()).toEqual([1, 3, 5]);
    });
  });

  test('professor já pode abrir editar (sem faturação), mas continua bloqueado no extrato', async ({ browser }) => {
    await comSessaoUI(browser, professor, async (p) => {
      await p.goto(`${BASE_URL}/admin/alunos/extrato?id=x`, { waitUntil: 'networkidle' });
      await expect(p).toHaveURL(/\/admin\/alunos$/, { timeout: 15_000 });
      await p.goto(`${BASE_URL}/admin/alunos/editar?id=x`, { waitUntil: 'networkidle' });
      await expect(p).toHaveURL(/\/admin\/alunos\/editar/, { timeout: 15_000 });
    });
  });

  test('mensalidade vem da tabela (1, 3 e 5 dias), mesmo que o pedido traga outro valor', async ({ browser }) => {
    await comSessaoUI(browser, professor, async (p) => {
      for (const [dias, esperado] of [[[1], 70], [[1, 3, 5], 115], [[1, 2, 3, 4, 5], 140], [[1, 1, 3, 3, 5], 115]] as const) {
        const { res, json } = await criarPelaApi(p, { dias_selecionados: dias, mensalidade_base: 9999 });
        expect(res.status(), JSON.stringify(json)).toBe(200);
        expect(json.mensalidadeBase).toBe(esperado);
        expect(Number((await mensalidadeGravada(json.alunoId)).mensalidade_base)).toBe(esperado);
      }
      // Seis dias (mais que a maior chave) = valor da maior chave.
      const seis = await criarPelaApi(p, { dias_selecionados: [1, 2, 3, 4, 5, 6], mensalidade_base: 1 });
      expect(Number((await mensalidadeGravada(seis.json.alunoId)).mensalidade_base)).toBe(140);
    });
  });

  test('sem dias a mensalidade é 0, mesmo com valor no pedido', async ({ browser }) => {
    await comSessaoUI(browser, professor, async (p) => {
      for (const extra of [{ mensalidade_base: 500 }, { dias_selecionados: [], mensalidade_base: 500, sala_estudo: false, faz_explicacoes: true }]) {
        const { res, json } = await criarPelaApi(p, extra);
        expect(res.status(), JSON.stringify(json)).toBe(200);
        expect(Number((await mensalidadeGravada(json.alunoId)).mensalidade_base)).toBe(0);
      }
    });
  });

  test('professor não pode enviar dias inválidos', async ({ browser }) => {
    await comSessaoUI(browser, professor, async (p) => {
      const { res } = await criarPelaApi(p, { dias_selecionados: [1, 9], mensalidade_base: 1 });
      expect(res.status()).toBe(400);
    });
  });

  test('centro sem tabela: mensalidade 0 e aviso de que a direção a tem de definir', async ({ browser }) => {
    await comSessaoUI(browser, professorSemTabela, async (p) => {
      const { res, json } = await criarPelaApi(p, { dias_selecionados: [1, 2, 3], mensalidade_base: 300 });
      expect(res.status(), JSON.stringify(json)).toBe(200);
      expect(json.avisoSemTabela).toBe(true);
      const fat = await mensalidadeGravada(json.alunoId);
      expect(Number(fat.mensalidade_base)).toBe(0);
      expect(fat.centro_id).toBe(centroSemTabelaId);

      await p.goto(`${BASE_URL}/admin/alunos/novo`, { waitUntil: 'networkidle' });
      await expect(p.getByTestId('mensalidade-calculada')).toContainText('tabela de mensalidades', { timeout: 15_000 });
    });
  });

  test('depois de criar, o professor não consegue ler NIF nem morada (RLS) nem os vê na lista', async ({ browser }) => {
    let alunoId = '';
    await comSessaoUI(browser, professor, async (p) => {
      const { json } = await criarPelaApi(p, { dias_selecionados: [1], nif_encarregado: '987654321', morada_encarregado: 'Morada Secreta MatProf' });
      alunoId = json.alunoId;
      await p.goto(`${BASE_URL}/admin/alunos`, { waitUntil: 'networkidle' });
      await expect(p.getByText('Aluno MatProf').first()).toBeVisible({ timeout: 15_000 });
      const html = await p.content();
      expect(html).not.toContain('987654321');
      expect(html).not.toContain('Morada Secreta MatProf');
    });
    expect((await mensalidadeGravada(alunoId)).nif_encarregado).toBe('987654321');

    const clienteProf = await sessaoComo(professor);
    const { data } = await clienteProf.from('alunos_faturacao').select('aluno_id, nif_encarregado, morada_encarregado').eq('aluno_id', alunoId);
    expect(data || []).toEqual([]);
  });

  test('professor de outro centro cria no PRÓPRIO centro, nunca neste, mesmo enviando centro_id alheio', async ({ browser }) => {
    await comSessaoUI(browser, outroProfessor, async (p) => {
      const { res, json } = await criarPelaApi(p, { centro_id: centroId, dias_selecionados: [1] });
      expect(res.status(), JSON.stringify(json)).toBe(200);
      const { data: aluno } = await supabaseAdmin.from('alunos').select('centro_id').eq('id', json.alunoId).single();
      expect(aluno!.centro_id).toBe(outroCentroId);
      expect((await mensalidadeGravada(json.alunoId)).centro_id).toBe(outroCentroId);
    });
  });

  test('só explicações com 3 dias: mensalidade 0 para o professor, mesmo com valor no pedido', async ({ browser }) => {
    await comSessaoUI(browser, professor, async (p) => {
      const { res, json } = await criarPelaApi(p, { dias_selecionados: [1, 3, 5], sala_estudo: false, faz_explicacoes: true, mensalidade_base: 500 });
      expect(res.status(), JSON.stringify(json)).toBe(200);
      expect(Number((await mensalidadeGravada(json.alunoId)).mensalidade_base)).toBe(0);
      const { data: dias } = await supabaseAdmin.from('aluno_horarios').select('dia_semana').eq('aluno_id', json.alunoId);
      expect((dias || []).length).toBe(3);
      // "Ambos" com os mesmos dias usa a tabela.
      const ambos = await criarPelaApi(p, { dias_selecionados: [1, 3, 5], sala_estudo: true, faz_explicacoes: true });
      expect(Number((await mensalidadeGravada(ambos.json.alunoId)).mensalidade_base)).toBe(115);
    });
  });

  test('secretaria chega ao formulário, escreve o valor, o NIF e a morada, e o formulário pré-preenche 0 em Só Explicações', async ({ browser }) => {
    await comSessaoUI(browser, secretaria, async (p) => {
      await p.goto(`${BASE_URL}/admin/alunos`, { waitUntil: 'networkidle' });
      await p.getByRole('link', { name: /nova matrícula/i }).click();
      await expect(p).toHaveURL(/\/admin\/alunos\/novo$/, { timeout: 15_000 });
      const campo = p.getByPlaceholder('0.00');
      await expect(campo).toBeVisible({ timeout: 15_000 });
      await p.getByRole('button', { name: 'Segunda' }).click();
      await expect(campo).toHaveValue('70');
      await p.getByRole('button', { name: 'Só Explicações' }).click();
      await expect(campo).toHaveValue('0');
      await campo.fill('31');
      await expect(campo).toHaveValue('31');

      const { res, json } = await criarPelaApi(p, { dias_selecionados: [1], mensalidade_base: 77.5, nif_encarregado: '111222333', morada_encarregado: 'Rua da Secretaria, 3' });
      expect(res.status(), JSON.stringify(json)).toBe(200);
      const fat = await mensalidadeGravada(json.alunoId);
      expect(Number(fat.mensalidade_base)).toBe(77.5);
      expect(fat.nif_encarregado).toBe('111222333');
      expect(fat.morada_encarregado).toBe('Rua da Secretaria, 3');
    });
  });

  test('criado_por grava o id de quem criou (professor, secretaria, direção) e a ficha mostra o autor só à direção e à secretaria', async ({ browser }) => {
    const ids: Record<string, string> = {};
    for (const [nome, conta] of [['professor', professor], ['secretaria', secretaria], ['admin', admin]] as const) {
      await comSessaoUI(browser, conta, async (p) => {
        const { res, json } = await criarPelaApi(p, { dias_selecionados: [1], mensalidade_base: 10 });
        expect(res.status(), JSON.stringify(json)).toBe(200);
        ids[nome] = json.alunoId;
        const { data } = await supabaseAdmin.from('alunos').select('criado_por').eq('id', json.alunoId).single();
        expect(data!.criado_por).toBe(conta.id);
      });
    }
    await comSessaoUI(browser, admin, async (p) => {
      await p.goto(`${BASE_URL}/admin/alunos/ficha?id=${ids.professor}`, { waitUntil: 'networkidle' });
      await expect(p.getByText(`Matrícula criada por Professor MatProf ${SUFIXO}`)).toBeVisible({ timeout: 15_000 });
    });
    await comSessaoUI(browser, secretaria, async (p) => {
      await p.goto(`${BASE_URL}/admin/alunos/ficha?id=${ids.admin}`, { waitUntil: 'networkidle' });
      await expect(p.getByText(`Matrícula criada por Admin MatProf ${SUFIXO}`)).toBeVisible({ timeout: 15_000 });
    });
    await comSessaoUI(browser, professor, async (p) => {
      await p.goto(`${BASE_URL}/admin/alunos/ficha?id=${ids.professor}`, { waitUntil: 'networkidle' });
      await expect(p.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 15_000 });
      await expect(p.getByText(/matrícula criada por/i)).toHaveCount(0);
    });
  });

  test('direção continua a poder escrever qualquer valor', async ({ browser }) => {
    await comSessaoUI(browser, admin, async (p) => {
      for (const valor of [12.34, 0, 999]) {
        const { res, json } = await criarPelaApi(p, { dias_selecionados: [1, 2], mensalidade_base: valor });
        expect(res.status(), JSON.stringify(json)).toBe(200);
        expect(Number((await mensalidadeGravada(json.alunoId)).mensalidade_base)).toBe(valor);
      }
      await p.goto(`${BASE_URL}/admin/alunos/novo`, { waitUntil: 'networkidle' });
      // Campo editável, pré-preenchido pela tabela quando se escolhem dias.
      const campo = p.getByPlaceholder('0.00');
      await expect(campo).toBeVisible({ timeout: 15_000 });
      await p.getByRole('button', { name: 'Segunda' }).click();
      await expect(campo).toHaveValue('70');
      await campo.fill('55');
      await expect(campo).toHaveValue('55');
    });
  });
});
