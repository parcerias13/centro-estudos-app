import { test, expect, type Page, type Browser, type APIResponse } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import { randomInt } from 'node:crypto';
import dotenv from 'dotenv';
import { getHojeLisboa } from '../lib/dataLisboa';
import { estadoDoAluno } from '../lib/estadoAluno';

dotenv.config({ path: '.env.local' });

// Alunos inativos e apagados (rota /api/admin/estado-aluno). Só centros
// ZZTESTE descartáveis, apagados no fim. Os testes marcados "PENDENTE Parte B"
// só correm com PARTE_B=1 (depois de o Luís aplicar a SQL Parte B de
// inativos-revisao.txt: gatilho das colunas de estado e drop da política
// alunos_professor_sem_update).

const BASE_URL = process.env.BASE_URL || 'http://localhost:3000';
const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const SUPABASE_ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
const CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
const SUFIXO = String(Date.now());
const PARTE_B = process.env.PARTE_B === '1';
const MSG_DESATIVADA = 'Esta conta está desativada. Fala com o centro.';

const pw = () => Array.from({ length: 14 }, () => CHARS[randomInt(0, CHARS.length)]).join('');

const supabaseAdmin = createClient(SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { autoRefreshToken: false, persistSession: false },
});

type Conta = { email: string; password: string; id: string };

let centroId: string;
let outroCentroId: string;
let admin: Conta;
let secretaria: Conta;
let professor: Conta;
let outroProfessor: Conta;
let disciplinaId: number;
const limpeza: Array<() => unknown> = [];
const limpezaJoias: string[] = [];
const HOJE_ISO = getHojeLisboa();
const ficheirosStorage: Array<{ bucket: string; caminho: string }> = [];

function somarDias(iso: string, n: number) {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

async function criarCentro(nome: string) {
  const { data, error } = await supabaseAdmin
    .from('config_centro')
    .insert({ nome_centro: `ZZTESTE ${nome} ${SUFIXO}`, email_remetente: `zzteste-${nome.toLowerCase()}-${SUFIXO}@example.invalid`, resend_api_key: null })
    .select('id').single();
  if (error) throw new Error(`criar centro: ${error.message}`);
  limpeza.push(() => supabaseAdmin.from('config_centro').delete().eq('id', data.id));
  return data.id as string;
}

async function criarAuth(email: string, password: string, meta: Record<string, unknown>) {
  const { data, error } = await supabaseAdmin.auth.admin.createUser({ email, password, email_confirm: true });
  if (error) throw new Error(`criar utilizador ${email}: ${error.message}`);
  await supabaseAdmin.auth.admin.updateUserById(data.user.id, { app_metadata: meta });
  limpeza.push(() => supabaseAdmin.auth.admin.deleteUser(data.user.id));
  return data.user.id;
}

async function criarStaff(papel: string, nome: string, centro: string): Promise<Conta> {
  const email = `${papel}-${nome.toLowerCase().replace(/\s+/g, '-')}-${SUFIXO}@zzteste.invalid`;
  const password = pw();
  const id = await criarAuth(email, password, { role: papel, centro_id: centro });
  const { error } = await supabaseAdmin.from('staff').insert({ id, email, name: nome, role: papel, centro_id: centro });
  if (error) throw new Error(`staff ${nome}: ${error.message}`);
  limpeza.push(() => supabaseAdmin.from('staff').delete().eq('id', id));
  return { email, password, id };
}

let n = 0;
async function criarAluno(opts: { centro?: string; nome?: string; avatar?: boolean } = {}) {
  n += 1;
  const centro = opts.centro ?? centroId;
  const email = `aluno-${n}-${SUFIXO}@zzteste.invalid`;
  const password = pw();
  const id = await criarAuth(email, password, { centro_id: centro });
  const caminho = `${centro}/zz-${SUFIXO}-${n}.png`;
  const { error } = await supabaseAdmin.from('alunos').insert({
    id, nome: opts.nome ?? `Aluno Estado ${SUFIXO} ${n}`, email, email_encarregado: `enc-${n}-${SUFIXO}@zzteste.invalid`,
    telefone_encarregado: '912000000', ano_escolar: 6, centro_id: centro, ativo: true,
    sala_estudo: true, faz_explicacoes: false, avatar_url: opts.avatar ? caminho : null,
  });
  if (error) throw new Error(`aluno: ${error.message}`);
  limpeza.push(() => supabaseAdmin.from('alunos').delete().eq('id', id));
  await supabaseAdmin.from('alunos_faturacao').upsert({ aluno_id: id, centro_id: centro, mensalidade_base: 80, nif_encarregado: '123456789', morada_encarregado: 'Rua ZZ' }, { onConflict: 'aluno_id' });
  await supabaseAdmin.from('aluno_horarios').insert({ aluno_id: id, dia_semana: 1, centro_id: centro });
  if (opts.avatar) {
    const { error: upErr } = await supabaseAdmin.storage.from('avatares').upload(caminho, Buffer.from('zz'), { contentType: 'image/png', upsert: true });
    if (upErr) throw new Error(`upload avatar: ${upErr.message}`);
    ficheirosStorage.push({ bucket: 'avatares', caminho });
  }
  return { id, email, password, nome: opts.nome ?? `Aluno Estado ${SUFIXO} ${n}`, caminho };
}

async function mensalidadeAtual(alunoId: string, valor = 80, pago = false) {
  const [ano, mes] = getHojeLisboa().split('-').map(Number);
  const { data, error } = await supabaseAdmin.from('mensalidades')
    .insert({ centro_id: centroId, aluno_id: alunoId, ano, mes, valor_esperado: valor, pago }).select('id').single();
  if (error) throw new Error(`mensalidade: ${error.message}`);
  return data.id as string;
}

// Série fixa só deste aluno, uma sessão futura e uma já dada.
async function serieComSessoes(alunoId: string, extraAlunoId?: string) {
  const hoje = getHojeLisboa();
  const { data: serie, error } = await supabaseAdmin.from('series_explicacoes').insert({
    centro_id: centroId, professor_id: professor.id, disciplina_id: disciplinaId, dia_semana: 3,
    hora_inicio: '16:00:00', duracao_horas: 1, data_inicio: somarDias(hoje, -14), estado_validacao: 'validada', created_by: professor.id,
  }).select('id').single();
  if (error) throw new Error(`série: ${error.message}`);
  for (const a of [alunoId, extraAlunoId].filter(Boolean) as string[]) {
    await supabaseAdmin.from('series_explicacoes_alunos').insert({ serie_id: serie.id, aluno_id: a });
  }
  const sessao = async (dias: number, dado: boolean) => {
    const data = somarDias(hoje, dias);
    const { data: s, error: e } = await supabaseAdmin.from('explicacoes').insert({
      centro_id: centroId, professor_id: professor.id, disciplina_id: disciplinaId, serie_id: serie.id, data, data_serie: data,
      hora_inicio: '16:00:00', duracao_prevista_horas: 1, dado, estado: 'ativa', horas_dadas: dado ? 1 : null,
    }).select('id').single();
    if (e) throw new Error(`sessão: ${e.message}`);
    for (const a of [alunoId, extraAlunoId].filter(Boolean) as string[]) {
      await supabaseAdmin.from('explicacoes_alunos').insert({ explicacao_id: s.id, aluno_id: a });
    }
    return s.id as string;
  };
  return { serieId: serie.id as string, futura: await sessao(7, false), passada: await sessao(-7, true) };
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

async function estado(p: Page, acao: string, alunoId: string, extra: Record<string, unknown> = {}): Promise<{ res: APIResponse; json: Record<string, unknown> }> {
  const res = await p.request.post(`${BASE_URL}/api/admin/estado-aluno`, { data: { acao, alunoId, ...extra } });
  return { res, json: (await res.json().catch(() => ({}))) as Record<string, unknown> };
}

async function linha(alunoId: string) {
  const { data } = await supabaseAdmin.from('alunos')
    .select('ativo, inativo_desde, desativado_por, apagado_em, apagado_por, avatar_url').eq('id', alunoId).maybeSingle();
  return data;
}

async function loginFalha(c: { email: string; password: string }) {
  const cliente = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  const { error } = await cliente.auth.signInWithPassword({ email: c.email, password: c.password });
  return error;
}

test.describe.configure({ mode: 'serial' });

test.describe('Estado do aluno (inativo / apagado) — centros descartáveis ZZTESTE', () => {
  test.beforeAll(async () => {
    centroId = await criarCentro('EstadoAluno');
    outroCentroId = await criarCentro('EstadoAlunoOutro');
    admin = await criarStaff('admin', `Admin Estado ${SUFIXO}`, centroId);
    secretaria = await criarStaff('secretaria', `Secretaria Estado ${SUFIXO}`, centroId);
    professor = await criarStaff('professor', `Professor Estado ${SUFIXO}`, centroId);
    outroProfessor = await criarStaff('professor', `Professor Outro Estado ${SUFIXO}`, outroCentroId);
    const { data: d, error } = await supabaseAdmin.from('subjects').insert({ name: `Disciplina Estado ${SUFIXO}`, centro_id: centroId }).select('id').single();
    if (error) throw new Error(`disciplina: ${error.message}`);
    disciplinaId = d.id;
    limpeza.push(() => supabaseAdmin.from('subjects').delete().eq('id', disciplinaId));
  });

  test.afterAll(async () => {
    // A limpeza faz dezenas de pedidos em série; 30 s (o defeito) já foi pouco.
    test.setTimeout(180_000);
    for (const f of ficheirosStorage) await supabaseAdmin.storage.from(f.bucket).remove([f.caminho]).catch(() => {});
    // Cancelar sessões escreve linhas em explicacoes_alteracoes (FK para o centro).
    await supabaseAdmin.from('explicacoes_alteracoes').delete().in('centro_id', [centroId, outroCentroId]);
    const { data: exps } = await supabaseAdmin.from('explicacoes').select('id').eq('centro_id', centroId);
    for (const e of exps || []) await supabaseAdmin.from('explicacoes_alunos').delete().eq('explicacao_id', e.id);
    await supabaseAdmin.from('explicacoes').delete().eq('centro_id', centroId);
    const { data: series } = await supabaseAdmin.from('series_explicacoes').select('id').eq('centro_id', centroId);
    for (const s of series || []) await supabaseAdmin.from('series_explicacoes_alunos').delete().eq('serie_id', s.id);
    await supabaseAdmin.from('series_explicacoes').delete().eq('centro_id', centroId);
    for (const id of limpezaJoias) await supabaseAdmin.from('joias_ajustes').delete().eq('joia_id', id);
    await supabaseAdmin.from('joias').delete().in('centro_id', [centroId, outroCentroId]);
    const { data: alunos } = await supabaseAdmin.from('alunos').select('id').in('centro_id', [centroId, outroCentroId]);
    for (const a of alunos || []) {
      for (const t of ['mensalidades', 'mensagens', 'pagamentos_explicacoes_familia', 'exams', 'notas_periodo']) await supabaseAdmin.from(t).delete().eq('aluno_id', a.id);
      await supabaseAdmin.auth.admin.deleteUser(a.id).catch(() => {});
    }
    await supabaseAdmin.from('alunos').delete().in('centro_id', [centroId, outroCentroId]);
    for (const passo of [...limpeza].reverse()) {
      try {
        const r = (await Promise.resolve(passo())) as { error?: { message: string } } | undefined;
        if (r?.error) console.warn('limpeza: passo com erro (não fatal):', r.error.message);
      } catch (err) {
        console.warn('limpeza: passo lançou (não fatal):', (err as Error)?.message);
      }
    }
  });

  test('função pura: estadoDoAluno', () => {
    expect(estadoDoAluno({ ativo: true, apagado_em: null })).toBe('ativo');
    expect(estadoDoAluno({ ativo: false, apagado_em: null })).toBe('inativo');
    expect(estadoDoAluno({ ativo: false, apagado_em: '2026-01-01T00:00:00Z' })).toBe('apagado');
    expect(estadoDoAluno({ ativo: true, apagado_em: '2026-01-01T00:00:00Z' })).toBe('apagado');
    expect(estadoDoAluno(null)).toBe('ativo');
  });

  test('direção desativa e anula a mensalidade: ban, séries, sessões futuras; sessões dadas ficam', async ({ browser }) => {
    const a = await criarAluno();
    const mens = await mensalidadeAtual(a.id);
    const s = await serieComSessoes(a.id);

    // Sessão do aluno aberta antes de ser desativado.
    const ctxAluno = await browser.newContext();
    const pAluno = await ctxAluno.newPage();
    await loginUI(pAluno, a);

    await comSessao(browser, admin, async (p) => {
      const previsao = await estado(p, 'previsao', a.id);
      expect(previsao.res.status()).toBe(200);
      const prev = previsao.json.previsao as { mensalidadePendente: { valor: number } | null; seriesAfetadas: number; sessoesFuturas: number };
      expect(prev.mensalidadePendente?.valor).toBe(80);
      expect(prev.seriesAfetadas).toBe(1);
      expect(prev.sessoesFuturas).toBe(1);

      const { res, json } = await estado(p, 'desativar', a.id, { mensalidade: 'anular' });
      expect(res.status(), JSON.stringify(json)).toBe(200);
      expect(json.mensalidadeAnulada).toBe(true);
    });

    const l = await linha(a.id);
    expect(l!.ativo).toBe(false);
    expect(l!.inativo_desde).toBe(getHojeLisboa());
    expect(l!.desativado_por).toBe(admin.id);
    expect(l!.apagado_em).toBeNull();

    const { data: m } = await supabaseAdmin.from('mensalidades').select('id').eq('id', mens);
    expect(m).toEqual([]);
    const { data: serie } = await supabaseAdmin.from('series_explicacoes').select('data_fim').eq('id', s.serieId).single();
    expect(serie!.data_fim).toBe(getHojeLisboa());
    const { data: futura } = await supabaseAdmin.from('explicacoes').select('estado').eq('id', s.futura).single();
    expect(futura!.estado).toBe('cancelada');
    const { data: futuraAl } = await supabaseAdmin.from('explicacoes_alunos').select('id').eq('explicacao_id', s.futura);
    expect(futuraAl).toEqual([]);
    const { data: passada } = await supabaseAdmin.from('explicacoes').select('estado').eq('id', s.passada).single();
    expect(passada!.estado).toBe('ativa');
    const { data: passadaAl } = await supabaseAdmin.from('explicacoes_alunos').select('id').eq('explicacao_id', s.passada);
    expect((passadaAl || []).length).toBe(1);

    // Login bloqueado (ban) e sessão já aberta expulsa pelo middleware.
    const erroLogin = await loginFalha(a);
    expect(erroLogin).not.toBeNull();
    await pAluno.goto(`${BASE_URL}/`, { waitUntil: 'networkidle' });
    await expect(pAluno).toHaveURL(/\/login\?conta=desativada/);
    await expect(pAluno.getByText(MSG_DESATIVADA)).toBeVisible();
    await ctxAluno.close();

    // Login pela UI com a conta bloqueada mostra a mensagem.
    const ctx2 = await browser.newContext();
    const p2 = await ctx2.newPage();
    await p2.goto(`${BASE_URL}/login`, { waitUntil: 'networkidle' });
    await p2.fill('input[name="identificador"]', a.email);
    await p2.fill('input[type="password"]', a.password);
    await p2.click('button[type="submit"]');
    await expect(p2.getByText(MSG_DESATIVADA)).toBeVisible({ timeout: 15_000 });
    await ctx2.close();
  });

  test('série com outros alunos: só se retira o aluno; sessão com outros alunos mantém-se ativa', async ({ browser }) => {
    const a = await criarAluno();
    const b = await criarAluno();
    const s = await serieComSessoes(a.id, b.id);
    await comSessao(browser, admin, async (p) => {
      const { res } = await estado(p, 'desativar', a.id);
      expect(res.status()).toBe(200);
    });
    const { data: serie } = await supabaseAdmin.from('series_explicacoes').select('data_fim').eq('id', s.serieId).single();
    expect(serie!.data_fim).toBeNull();
    const { data: lig } = await supabaseAdmin.from('series_explicacoes_alunos').select('aluno_id').eq('serie_id', s.serieId);
    expect((lig || []).map((x) => x.aluno_id)).toEqual([b.id]);
    const { data: futura } = await supabaseAdmin.from('explicacoes').select('estado').eq('id', s.futura).single();
    expect(futura!.estado).toBe('ativa');
  });

  test('professor desativa: a mensalidade fica (mesmo a pedir anular) e Pagamentos avisa a direção', async ({ browser }) => {
    const a = await criarAluno({ nome: `Aluno Prof Desativa ${SUFIXO}` });
    const mens = await mensalidadeAtual(a.id);
    await comSessao(browser, professor, async (p) => {
      const previsao = await estado(p, 'previsao', a.id);
      expect((previsao.json.previsao as { mensalidadePendente: unknown }).mensalidadePendente).toBeNull();
      const { res, json } = await estado(p, 'desativar', a.id, { mensalidade: 'anular' });
      expect(res.status(), JSON.stringify(json)).toBe(200);
      expect(json.mensalidadeAnulada).toBe(false);
    });
    const { data: m } = await supabaseAdmin.from('mensalidades').select('id, pago').eq('id', mens).single();
    expect(m!.pago).toBe(false);
    expect((await linha(a.id))!.desativado_por).toBe(professor.id);

    await comSessao(browser, admin, async (p) => {
      await p.goto(`${BASE_URL}/admin/pagamentos`, { waitUntil: 'networkidle' });
      await expect(p.getByTestId('aviso-inativos-por-cobrar')).toContainText(/mensalidade(s)? por cobrar de alunos inativos/, { timeout: 20_000 });
      await expect(p.getByText(a.nome).locator('..').getByTestId('etiqueta-inativo')).toBeVisible();
    });
  });

  test('reativar: volta a entrar, limpa a data; não repõe as séries', async ({ browser }) => {
    const a = await criarAluno();
    const s = await serieComSessoes(a.id);
    await comSessao(browser, secretaria, async (p) => {
      expect((await estado(p, 'desativar', a.id)).res.status()).toBe(200);
      expect((await estado(p, 'desativar', a.id)).res.status()).toBe(409);
      expect((await estado(p, 'reativar', a.id)).res.status()).toBe(200);
    });
    const l = await linha(a.id);
    expect(l!.ativo).toBe(true);
    expect(l!.inativo_desde).toBeNull();
    expect(await loginFalha(a)).toBeNull();
    const { data: serie } = await supabaseAdmin.from('series_explicacoes').select('data_fim').eq('id', s.serieId).single();
    expect(serie!.data_fim).toBe(getHojeLisboa());
  });

  test('professor e secretaria apagam; só a direção vê os apagados e recupera (volta inativo)', async ({ browser }) => {
    const porProf = await criarAluno({ nome: `Aluno Apagado Prof ${SUFIXO}` });
    const porSec = await criarAluno({ nome: `Aluno Apagado Sec ${SUFIXO}` });
    await comSessao(browser, professor, async (p) => {
      expect((await estado(p, 'apagar', porProf.id)).res.status()).toBe(200);
      expect((await estado(p, 'recuperar', porProf.id)).res.status()).toBe(403);
      expect((await estado(p, 'limpar', porProf.id, { confirmarNome: porProf.nome })).res.status()).toBe(403);
      // Apagado não aparece na lista do professor.
      await p.goto(`${BASE_URL}/admin/alunos`, { waitUntil: 'networkidle' });
      await expect(p.getByTestId('cartao-aluno').first()).toBeVisible({ timeout: 15_000 });
      await p.getByLabel('Estado', { exact: true }).selectOption('todos');
      await expect(p.getByText(porProf.nome)).toHaveCount(0);
    });
    await comSessao(browser, secretaria, async (p) => {
      expect((await estado(p, 'apagar', porSec.id)).res.status()).toBe(200);
      expect((await estado(p, 'recuperar', porSec.id)).res.status()).toBe(403);
      await p.goto(`${BASE_URL}/admin/alunos`, { waitUntil: 'networkidle' });
      await expect(p.getByLabel('Estado', { exact: true }).locator('option[value="apagados"]')).toHaveCount(0);
    });
    const l = await linha(porProf.id);
    expect(l!.apagado_em).not.toBeNull();
    expect(l!.apagado_por).toBe(professor.id);
    expect(l!.ativo).toBe(false);
    expect(await loginFalha(porProf)).not.toBeNull();

    await comSessao(browser, admin, async (p) => {
      await p.goto(`${BASE_URL}/admin/alunos`, { waitUntil: 'networkidle' });
      await p.getByLabel('Estado', { exact: true }).selectOption('todos');
      await expect(p.getByText(porProf.nome)).toHaveCount(0);
      await p.getByLabel('Estado', { exact: true }).selectOption('apagados');
      await expect(p.getByText(porProf.nome)).toBeVisible();
      await expect(p.getByTestId('etiqueta-apagado').first()).toBeVisible();
      expect((await estado(p, 'recuperar', porProf.id)).res.status()).toBe(200);
    });
    const r = await linha(porProf.id);
    expect(r!.apagado_em).toBeNull();
    expect(r!.apagado_por).toBeNull();
    expect(r!.ativo).toBe(false);
  });

  test('limpar dados SEM histórico apaga tudo: ficha, conta de login e foto', async ({ browser }) => {
    const a = await criarAluno({ avatar: true });
    await comSessao(browser, admin, async (p) => {
      // Só alunos apagados, e com o nome certo.
      expect((await estado(p, 'limpar', a.id, { confirmarNome: a.nome })).res.status()).toBe(409);
      expect((await estado(p, 'apagar', a.id)).res.status()).toBe(200);
      expect((await estado(p, 'limpar', a.id, { confirmarNome: 'outro nome' })).res.status()).toBe(400);
      expect((await linha(a.id))).not.toBeNull();
    });
    await comSessao(browser, secretaria, async (p) => {
      expect((await estado(p, 'limpar', a.id, { confirmarNome: a.nome })).res.status()).toBe(403);
    });
    await comSessao(browser, admin, async (p) => {
      const { res, json } = await estado(p, 'limpar', a.id, { confirmarNome: a.nome });
      expect(res.status(), JSON.stringify(json)).toBe(200);
      expect(json.limpeza).toBe('completa');
    });
    expect(await linha(a.id)).toBeNull();
    const { data: au } = await supabaseAdmin.auth.admin.getUserById(a.id);
    expect(au?.user ?? null).toBeNull();
    const { data: ficheiros } = await supabaseAdmin.storage.from('avatares').list(centroId, { search: a.caminho.split('/')[1] });
    expect((ficheiros || []).length).toBe(0);
    const { data: fat } = await supabaseAdmin.from('alunos_faturacao').select('aluno_id').eq('aluno_id', a.id);
    expect(fat).toEqual([]);
  });

  test('limpar dados COM histórico: apaga login, código e foto; ficam o nome, a faturação e o histórico', async ({ browser }) => {
    const a = await criarAluno({ avatar: true });
    await supabaseAdmin.from('alunos').update({
      telemovel_encarregado: '911111111', telemovel_aluno: '922222222', data_nascimento: '2013-05-05', escola: 'Escola ZZ', turma: 'B',
    }).eq('id', a.id);
    await mensalidadeAtual(a.id, 55, true);
    await supabaseAdmin.rpc('definir_codigo_encarregado', { p_aluno_id: a.id, p_codigo: '4321' });
    await comSessao(browser, admin, async (p) => {
      expect((await estado(p, 'apagar', a.id)).res.status()).toBe(200);
      const { res, json } = await estado(p, 'limpar', a.id, { confirmarNome: a.nome });
      expect(res.status(), JSON.stringify(json)).toBe(200);
      expect(json.limpeza).toBe('parcial');
    });
    const l = await linha(a.id);
    expect(l).not.toBeNull();
    expect(l!.avatar_url).toBeNull();
    // Dados pessoais limpos; o nome, a faturação (NIF e morada) e o histórico ficam.
    const { data: pessoais } = await supabaseAdmin.from('alunos')
      .select('nome, telefone_encarregado, telemovel_encarregado, email_encarregado, telemovel_aluno, data_nascimento, escola, turma, email').eq('id', a.id).single();
    expect(pessoais!.nome).toBe(a.nome);
    for (const campo of ['telefone_encarregado', 'telemovel_encarregado', 'email_encarregado', 'telemovel_aluno', 'data_nascimento', 'escola', 'turma', 'email'] as const) {
      expect(pessoais![campo], campo).toBeNull();
    }
    const { data: nifMorada } = await supabaseAdmin.from('alunos_faturacao').select('nif_encarregado, morada_encarregado').eq('aluno_id', a.id).single();
    expect(nifMorada).toEqual({ nif_encarregado: '123456789', morada_encarregado: 'Rua ZZ' });
    const { data: au } = await supabaseAdmin.auth.admin.getUserById(a.id);
    expect(au?.user ?? null).toBeNull();
    const { data: cod } = await supabaseAdmin.from('encarregado_codigos').select('aluno_id').eq('aluno_id', a.id);
    expect(cod).toEqual([]);
    const { data: mens } = await supabaseAdmin.from('mensalidades').select('id').eq('aluno_id', a.id);
    expect((mens || []).length).toBe(1);
    const { data: fat } = await supabaseAdmin.from('alunos_faturacao').select('aluno_id').eq('aluno_id', a.id);
    expect((fat || []).length).toBe(1);
    const { data: ficheiros } = await supabaseAdmin.storage.from('avatares').list(centroId, { search: a.caminho.split('/')[1] });
    expect((ficheiros || []).length).toBe(0);
  });

  // Jóia de inscrição: a da matrícula, por pagar e intocada, não conta como
  // histórico; paga, ajustada/isenta ou cobrada à mão contam.
  async function alunoComJoia(opts: { pago?: boolean; origem?: 'matricula' | 'manual'; valor?: number; avatar?: boolean } = {}) {
    const a = await criarAluno({ avatar: opts.avatar });
    const { data, error } = await supabaseAdmin.from('joias').insert({
      centro_id: centroId, aluno_id: a.id, ano: Number(HOJE_ISO.slice(0, 4)), mes: Number(HOJE_ISO.slice(5, 7)),
      valor: opts.valor ?? 100, origem: opts.origem ?? 'matricula', criado_por: admin.id,
      pago: !!opts.pago, valor_pago: opts.pago ? (opts.valor ?? 100) : null, data_pagamento: opts.pago ? HOJE_ISO : null,
    }).select('id').single();
    if (error) throw new Error(`jóia: ${error.message}`);
    limpezaJoias.push(data.id);
    return { ...a, joiaId: data.id as string };
  }

  test('limpar dados: a jóia da matrícula por pagar não impede apagar por completo (jóia, ficha, login e foto)', async ({ browser }) => {
    const a = await alunoComJoia({ avatar: true });
    await comSessao(browser, admin, async (p) => {
      expect((await estado(p, 'apagar', a.id)).res.status()).toBe(200);
      const { res, json } = await estado(p, 'limpar', a.id, { confirmarNome: a.nome });
      expect(res.status(), JSON.stringify(json)).toBe(200);
      expect(json.limpeza).toBe('completa');
    });
    expect(await linha(a.id)).toBeNull();
    const { data: joias } = await supabaseAdmin.from('joias').select('id').eq('aluno_id', a.id);
    expect(joias).toEqual([]);
    const { data: au } = await supabaseAdmin.auth.admin.getUserById(a.id);
    expect(au?.user ?? null).toBeNull();
  });

  test('limpar dados: jóia paga, isenta (ajustada para 0) ou cobrada à mão conta como histórico (limpeza parcial)', async ({ browser }) => {
    const paga = await alunoComJoia({ pago: true, avatar: true });
    const isenta = await alunoComJoia({ valor: 0 });
    await supabaseAdmin.from('joias_ajustes').insert({ centro_id: centroId, joia_id: isenta.joiaId, valor_antes: 100, valor_depois: 0, motivo: 'Isenção', ajustado_por: admin.id });
    const aMao = await alunoComJoia({ origem: 'manual' });
    await comSessao(browser, admin, async (p) => {
      for (const a of [paga, isenta, aMao]) {
        expect((await estado(p, 'apagar', a.id)).res.status()).toBe(200);
        const { res, json } = await estado(p, 'limpar', a.id, { confirmarNome: a.nome });
        expect(res.status(), JSON.stringify(json)).toBe(200);
        expect(json.limpeza, a.nome).toBe('parcial');
      }
    });
    for (const a of [paga, isenta, aMao]) {
      expect(await linha(a.id)).not.toBeNull(); // o nome fica
      const { data: j } = await supabaseAdmin.from('joias').select('id').eq('aluno_id', a.id);
      expect(j).toHaveLength(1); // a jóia fica
      const { data: au } = await supabaseAdmin.auth.admin.getUserById(a.id);
      expect(au?.user ?? null).toBeNull(); // a conta de login vai-se
    }
    const { data: fotos } = await supabaseAdmin.storage.from('avatares').list(centroId, { search: paga.caminho.split('/')[1] });
    expect((fotos || []).length).toBe(0);
  });

  test('professor de outro centro é recusado (404) e o aluno não muda; sem sessão é 401', async ({ browser, request }) => {
    const a = await criarAluno();
    await comSessao(browser, outroProfessor, async (p) => {
      for (const acao of ['desativar', 'apagar', 'reativar']) {
        expect((await estado(p, acao, a.id)).res.status()).toBe(404);
      }
    });
    const l = await linha(a.id);
    expect(l!.ativo).toBe(true);
    expect(l!.apagado_em).toBeNull();
    const semSessao = await request.post(`${BASE_URL}/api/admin/estado-aluno`, { data: { acao: 'desativar', alunoId: a.id } });
    expect(semSessao.status()).toBe(401);
  });

  test('lista: filtro de Estado (Ativos por defeito, Inativos com etiqueta e data)', async ({ browser }) => {
    const ativo = await criarAluno({ nome: `Aluno Lista Ativo ${SUFIXO}` });
    const inativo = await criarAluno({ nome: `Aluno Lista Inativo ${SUFIXO}` });
    await comSessao(browser, admin, async (p) => {
      expect((await estado(p, 'desativar', inativo.id)).res.status()).toBe(200);
      await p.goto(`${BASE_URL}/admin/alunos`, { waitUntil: 'networkidle' });
      await expect(p.getByText(ativo.nome)).toBeVisible({ timeout: 15_000 });
      await expect(p.getByText(inativo.nome)).toHaveCount(0);
      await p.getByLabel('Estado', { exact: true }).selectOption('inativos');
      await expect(p.getByText(inativo.nome)).toBeVisible();
      await expect(p.getByText(ativo.nome)).toHaveCount(0);
      await expect(p.getByText(/Inativo desde \d{2}\/\d{2}\/\d{4}/).first()).toBeVisible();
      await p.getByLabel('Estado', { exact: true }).selectOption('todos');
      await expect(p.getByText(inativo.nome)).toBeVisible();
      await expect(p.getByText(ativo.nome)).toBeVisible();
    });
  });

  test('ficha e editar mostram "Inativo desde"; editar não tem interruptor antigo e usa modal in-app', async ({ browser }) => {
    const a = await criarAluno();
    await comSessao(browser, admin, async (p) => {
      expect((await estado(p, 'desativar', a.id)).res.status()).toBe(200);
      await p.goto(`${BASE_URL}/admin/alunos/ficha?id=${a.id}`, { waitUntil: 'networkidle' });
      await expect(p.getByText(/Inativo desde/)).toBeVisible({ timeout: 15_000 });
      await p.goto(`${BASE_URL}/admin/alunos/editar?id=${a.id}`, { waitUntil: 'networkidle' });
      await expect(p.getByText(/Inativo desde/).first()).toBeVisible({ timeout: 15_000 });
      await p.getByRole('button', { name: 'Reativar' }).click();
      await expect(p.getByRole('dialog')).toBeVisible();
      await p.getByRole('button', { name: 'Confirmar' }).click();
      await expect(p.getByText('Aluno reativado.')).toBeVisible({ timeout: 15_000 });
    });
    expect((await linha(a.id))!.ativo).toBe(true);
  });

  test('professor abre Editar sem ver nem poder gravar faturação (RLS)', async ({ browser }) => {
    const a = await criarAluno();
    await comSessao(browser, professor, async (p) => {
      await p.goto(`${BASE_URL}/admin/alunos/editar?id=${a.id}`, { waitUntil: 'networkidle' });
      await expect(p).toHaveURL(/\/admin\/alunos\/editar/);
      await expect(p.getByText('Editar Ficha do Aluno')).toBeVisible({ timeout: 15_000 });
      await expect(p.getByPlaceholder('0.00')).toHaveCount(0);
      await expect(p.getByPlaceholder('Ex: 123456789')).toHaveCount(0);
      await expect(p.getByPlaceholder('Rua Exemplo, 123, Porto')).toHaveCount(0);
      expect(await p.content()).not.toContain('Rua ZZ');
      // O extrato continua bloqueado.
      await p.goto(`${BASE_URL}/admin/alunos/extrato?id=${a.id}`, { waitUntil: 'networkidle' });
      await expect(p).toHaveURL(/\/admin\/alunos$/, { timeout: 15_000 });
    });
    // A RLS de alunos_faturacao recusa escrita do professor.
    const cliente = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
    await cliente.auth.signInWithPassword({ email: professor.email, password: professor.password });
    await cliente.from('alunos_faturacao').upsert({ aluno_id: a.id, centro_id: centroId, mensalidade_base: 1 }, { onConflict: 'aluno_id' });
    const { data } = await supabaseAdmin.from('alunos_faturacao').select('mensalidade_base').eq('aluno_id', a.id).single();
    expect(Number(data!.mensalidade_base)).toBe(80);
  });

  test('PENDENTE Parte B: professor grava a ficha (sem faturação) depois do drop da política', async ({ browser }) => {
    test.skip(!PARTE_B, 'pendente: SQL Parte B (drop policy alunos_professor_sem_update)');
    const a = await criarAluno();
    await comSessao(browser, professor, async (p) => {
      await p.goto(`${BASE_URL}/admin/alunos/editar?id=${a.id}`, { waitUntil: 'networkidle' });
      await expect(p.getByText('Editar Ficha do Aluno')).toBeVisible({ timeout: 15_000 });
      await p.locator('input[placeholder="Ex: 912345678"]').first().fill('913000999');
      await p.getByLabel('Só sai acompanhado').check(); // escolha obrigatória da saída
      await p.getByRole('button', { name: /gravar alterações/i }).click();
      await expect(p).toHaveURL(/\/admin\/alunos$/, { timeout: 20_000 });
    });
    const { data } = await supabaseAdmin.from('alunos').select('telemovel_aluno').eq('id', a.id).single();
    expect(data!.telemovel_aluno).toBe('913000999');
    const { data: fat } = await supabaseAdmin.from('alunos_faturacao').select('mensalidade_base').eq('aluno_id', a.id).single();
    expect(Number(fat!.mensalidade_base)).toBe(80);
  });

  test('PENDENTE Parte B: gatilho recusa alterar colunas de estado a partir do browser', async () => {
    test.skip(!PARTE_B, 'pendente: SQL Parte B (gatilho alunos_proteger_estado)');
    const a = await criarAluno();
    const cliente = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
    await cliente.auth.signInWithPassword({ email: admin.email, password: admin.password });
    const { error } = await cliente.from('alunos').update({ ativo: false }).eq('id', a.id);
    expect(error).not.toBeNull();
    expect((await linha(a.id))!.ativo).toBe(true);
    // Colunas normais continuam editáveis pela direção.
    const { error: ok } = await cliente.from('alunos').update({ turma: 'A' }).eq('id', a.id);
    expect(ok).toBeNull();
  });
});
