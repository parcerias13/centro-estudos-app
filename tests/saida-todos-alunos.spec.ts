import { test, expect, type Page, type Browser } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import { randomInt } from 'node:crypto';
import dotenv from 'dotenv';

dotenv.config({ path: '.env.local' });

// "Saída de todos os alunos" (saida_todos_alunos / desfazer_saida_todos): só
// direção e secretaria, com confirmação in-app e "Desfazer" durante 10 min.
// Só dois centros ZZTESTE descartáveis, apagados no fim.

const BASE_URL = process.env.BASE_URL || 'http://localhost:3000';
const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
const SUFIXO = String(Date.now());

const pw = () => Array.from({ length: 14 }, () => CHARS[randomInt(0, CHARS.length)]).join('');
const supabaseAdmin = createClient(SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { autoRefreshToken: false, persistSession: false } });

type Conta = { email: string; password: string; id: string };

let centroA: string;
let centroB: string;
let admin: Conta;
let secretaria: Conta;
let professor: Conta;
let a1: string, a2: string, a3: string, b1: string;
const limpeza: Array<() => unknown> = [];
let n = 0;

async function criarCentro(nome: string) {
  const { data, error } = await supabaseAdmin.from('config_centro')
    .insert({ nome_centro: `ZZTESTE ${nome} ${SUFIXO}`, email_remetente: `zzteste-${nome.toLowerCase()}-${SUFIXO}@example.invalid`, resend_api_key: null })
    .select('id').single();
  if (error) throw new Error(`centro: ${error.message}`);
  limpeza.push(() => supabaseAdmin.from('config_centro').delete().eq('id', data.id));
  return data.id as string;
}

async function criarAuth(email: string, password: string, meta: Record<string, unknown>) {
  const { data, error } = await supabaseAdmin.auth.admin.createUser({ email, password, email_confirm: true });
  if (error) throw new Error(`utilizador: ${error.message}`);
  await supabaseAdmin.auth.admin.updateUserById(data.user.id, { app_metadata: meta });
  limpeza.push(() => supabaseAdmin.auth.admin.deleteUser(data.user.id));
  return data.user.id;
}

async function criarStaff(papel: string): Promise<Conta> {
  const email = `${papel}-saida-${SUFIXO}@zzteste.invalid`;
  const password = pw();
  const id = await criarAuth(email, password, { role: papel, centro_id: centroA });
  const { error } = await supabaseAdmin.from('staff').insert({ id, email, name: `${papel} Saida ${SUFIXO}`, role: papel, centro_id: centroA });
  if (error) throw new Error(`staff: ${error.message}`);
  limpeza.push(() => supabaseAdmin.from('staff').delete().eq('id', id));
  return { email, password, id };
}

async function criarAluno(centro: string): Promise<string> {
  n += 1;
  const email = `aluno-saida-${n}-${SUFIXO}@zzteste.invalid`;
  const id = await criarAuth(email, pw(), { centro_id: centro });
  const { error } = await supabaseAdmin.from('alunos').insert({
    id, nome: `Aluno Saida ${n} ${SUFIXO}`, email, email_encarregado: `enc-${n}@zzteste.invalid`, telefone_encarregado: '912000000',
    ano_escolar: 6, centro_id: centro, ativo: true, sala_estudo: true, faz_explicacoes: false,
  });
  if (error) throw new Error(`aluno: ${error.message}`);
  limpeza.push(() => supabaseAdmin.from('alunos').delete().eq('id', id));
  return id;
}

async function presenca(alunoId: string, centro: string, saidaMinAtras: number | null) {
  const agora = Date.now();
  const entrada = new Date(agora - 90 * 60_000).toISOString();
  const saida = saidaMinAtras === null ? null : new Date(agora - saidaMinAtras * 60_000).toISOString();
  const { error } = await supabaseAdmin.from('diario_bordo').insert({ aluno_id: alunoId, centro_id: centro, entrada, saida, status: 'validado' });
  if (error) throw new Error(`presença: ${error.message}`);
}

async function repor() {
  await supabaseAdmin.from('diario_bordo').delete().in('centro_id', [centroA, centroB]);
  await presenca(a1, centroA, null);
  await presenca(a2, centroA, null);
  await presenca(a3, centroA, 30); // já tinha saído antes
  await presenca(b1, centroB, null);
}

async function saidas() {
  const { data } = await supabaseAdmin.from('diario_bordo').select('aluno_id, saida').in('centro_id', [centroA, centroB]);
  return Object.fromEntries((data || []).map((r) => [r.aluno_id as string, r.saida as string | null]));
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

async function abrirDashboard(p: Page) {
  await p.goto(`${BASE_URL}/admin`, { waitUntil: 'networkidle' });
  await expect(p.getByText('Monitorização de Sala')).toBeVisible({ timeout: 20_000 });
}

test.describe.configure({ mode: 'serial' });

test.describe('Saída de todos os alunos — centros descartáveis ZZTESTE', () => {
  test.beforeAll(async () => {
    centroA = await criarCentro('SaidaTodosA');
    centroB = await criarCentro('SaidaTodosB');
    admin = await criarStaff('admin');
    secretaria = await criarStaff('secretaria');
    professor = await criarStaff('professor');
    a1 = await criarAluno(centroA);
    a2 = await criarAluno(centroA);
    a3 = await criarAluno(centroA);
    b1 = await criarAluno(centroB);
  });

  test.afterAll(async () => {
    await supabaseAdmin.from('registos_horas_professor').delete().eq('professor_id', professor.id);
    await supabaseAdmin.from('diario_bordo').delete().in('centro_id', [centroA, centroB]);
    const { data: alunos } = await supabaseAdmin.from('alunos').select('id').in('centro_id', [centroA, centroB]);
    for (const a of alunos || []) await supabaseAdmin.auth.admin.deleteUser(a.id).catch(() => {});
    await supabaseAdmin.from('alunos').delete().in('centro_id', [centroA, centroB]);
    for (const passo of [...limpeza].reverse()) {
      try {
        const r = (await Promise.resolve(passo())) as { error?: { message: string } } | undefined;
        if (r?.error) console.warn('limpeza: passo com erro (não fatal):', r.error.message);
      } catch (err) {
        console.warn('limpeza: passo lançou (não fatal):', (err as Error)?.message);
      }
    }
  });

  test('o professor não vê o botão (nem o antigo "Checkout Total") e a função recusa-o', async ({ browser }) => {
    await repor();
    await comSessao(browser, professor, async (p) => {
      await abrirDashboard(p);
      await expect(p.getByTestId('saida-todos-abrir')).toHaveCount(0);
      await expect(p.getByText(/checkout total/i)).toHaveCount(0);
      await expect(p.getByText(/saída de todos os alunos/i)).toHaveCount(0);
    });
    const cliente = createClient(SUPABASE_URL, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, { auth: { persistSession: false, autoRefreshToken: false } });
    await cliente.auth.signInWithPassword({ email: professor.email, password: professor.password });
    const { error } = await cliente.rpc('saida_todos_alunos');
    expect(error).not.toBeNull();
    const s = await saidas();
    expect(s[a1]).toBeNull();
    expect(s[a2]).toBeNull();
  });

  test('o "Registar saída" do turno do professor continua a funcionar e não dá saída a alunos', async ({ browser }) => {
    await repor();
    await comSessao(browser, professor, async (p) => {
      await abrirDashboard(p);
      const cartao = p.getByText('Turno de Hoje').locator('..');
      await cartao.getByRole('button', { name: 'Registar entrada' }).click();
      await expect(cartao.getByText('Turno em curso desde', { exact: false })).toBeVisible({ timeout: 10_000 });
      await cartao.getByRole('button', { name: 'Registar saída' }).click();
      await expect(cartao.getByText('Ainda sem entrada registada')).toBeVisible({ timeout: 10_000 });
    });
    const s = await saidas();
    expect(s[a1]).toBeNull();
    expect(s[a2]).toBeNull();
  });

  test('secretaria: confirmação com o número real, cancelar não muda nada, confirmar dá saída só no seu centro, desfazer repõe', async ({ browser }) => {
    await repor();
    const antes = await saidas();
    await comSessao(browser, secretaria, async (p) => {
      await abrirDashboard(p);
      await p.getByTestId('saida-todos-abrir').click();
      await expect(p.getByTestId('saida-todos-mensagem')).toHaveText('Vais registar a saída de 2 alunos que estão agora no centro.');
      await p.getByRole('button', { name: 'Cancelar' }).click();
      expect(await saidas()).toEqual(antes);

      await p.getByTestId('saida-todos-abrir').click();
      await p.getByTestId('saida-todos-confirmar').click();
      await expect(p.getByTestId('saida-todos-aviso')).toContainText('Saída registada para 2 alunos.', { timeout: 15_000 });
      let s = await saidas();
      expect(s[a1]).not.toBeNull();
      expect(s[a2]).not.toBeNull();
      expect(s[a2]).toBe(s[a1]); // mesmo momento
      expect(s[a3]).toBe(antes[a3]); // quem já tinha saído fica como estava
      expect(s[b1]).toBeNull(); // outro centro intocado

      // Recarregar mantém o aviso e o "Desfazer" (sessionStorage).
      await p.reload({ waitUntil: 'networkidle' });
      await expect(p.getByTestId('saida-todos-aviso')).toContainText('Saída registada para 2 alunos.', { timeout: 15_000 });

      await p.getByTestId('saida-todos-desfazer').click();
      await expect(p.getByTestId('saida-todos-abrir')).toBeVisible({ timeout: 15_000 });
      s = await saidas();
      expect(s[a1]).toBeNull();
      expect(s[a2]).toBeNull();
      expect(s[a3]).toBe(antes[a3]); // continua fora
      expect(s[b1]).toBeNull();
    });
  });

  test('direção: dá saída a todos com confirmação; sem ninguém na sala o botão fica desativado', async ({ browser }) => {
    await repor();
    await comSessao(browser, admin, async (p) => {
      await abrirDashboard(p);
      await p.getByTestId('saida-todos-abrir').click();
      await expect(p.getByTestId('saida-todos-mensagem')).toContainText('2 alunos');
      await p.getByTestId('saida-todos-confirmar').click();
      await expect(p.getByTestId('saida-todos-aviso')).toContainText('Saída registada para 2 alunos.', { timeout: 15_000 });
    });
    const s = await saidas();
    expect(s[a1]).not.toBeNull();
    expect(s[a2]).not.toBeNull();
    expect(s[b1]).toBeNull();

    // Agora ninguém está na sala do centro A.
    await comSessao(browser, admin, async (p) => {
      await abrirDashboard(p);
      await p.getByTestId('saida-todos-abrir').click();
      await expect(p.getByTestId('saida-todos-mensagem')).toHaveText('Não há alunos na sala');
      await expect(p.getByTestId('saida-todos-confirmar')).toBeDisabled();
    });
  });

  test('desfazer fora da janela de 10 minutos dá o erro do servidor e não repõe ninguém', async () => {
    await repor();
    const cliente = createClient(SUPABASE_URL, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, { auth: { persistSession: false, autoRefreshToken: false } });
    await cliente.auth.signInWithPassword({ email: admin.email, password: admin.password });
    const { data, error } = await cliente.rpc('saida_todos_alunos');
    expect(error).toBeNull();
    expect((data as { alunos: number }).alunos).toBe(2);
    // Envelhece a saída para além dos 10 minutos.
    const velho = new Date(Date.now() - 15 * 60_000).toISOString();
    await supabaseAdmin.from('diario_bordo').update({ saida: velho }).eq('saida', (data as { momento: string }).momento);
    const r = await cliente.rpc('desfazer_saida_todos', { p_momento: velho });
    expect(r.error).not.toBeNull();
    const s = await saidas();
    expect(s[a1]).not.toBeNull();
  });
});
