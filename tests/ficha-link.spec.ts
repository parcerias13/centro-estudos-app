import { test, expect, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import { randomInt } from 'node:crypto';
import { readFileSync, existsSync } from 'node:fs';
import dotenv from 'dotenv';
import { gerarToken, hashToken } from '../lib/ficha/token';
import { validarNifPt, validarFicha } from '../lib/ficha/validacao';
import { ficheiroEmailsTeste } from '../lib/email/enviar';

dotenv.config({ path: '.env.local' });

// Completar ficha por link. Centros ZZTESTE descartáveis (A e B), apagados no
// fim. O servidor de teste TEM de arrancar com EMAIL_MODO_TESTE=1 (os emails
// vão para um ficheiro; o Resend nunca é chamado).

const BASE_URL = process.env.BASE_URL || 'http://localhost:3000';
const SUFIXO = String(Date.now());
const CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
const pw = () => Array.from({ length: 14 }, () => CHARS[randomInt(0, CHARS.length)]).join('');
let ipN = 0;
const ip = () => ({ 'x-forwarded-for': `10.77.${Math.floor(++ipN / 250)}.${ipN % 250}` });

const supabaseAdmin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { autoRefreshToken: false, persistSession: false },
});

function nifValido(base8: string): string {
  let soma = 0;
  for (let i = 0; i < 8; i++) soma += Number(base8[i]) * (9 - i);
  let c = 11 - (soma % 11);
  if (c >= 10) c = 0;
  return base8 + c;
}
const NIF_ANTIGO = nifValido('21234567');
const NIF_NOVO = nifValido('25555555');

type Conta = { email: string; password: string; id: string };
type Aluno = { id: string; nome: string };
let centroA: string;
let centroB: string;
let adminA: Conta, secA: Conta, profA: Conta, adminB: Conta;
const sessoes: Record<string, { ctx: BrowserContext; page: Page }> = {};
const limpeza: Array<() => unknown> = [];
let n = 0;

async function criarAuth(email: string, meta: Record<string, unknown>, password = pw()) {
  const { data, error } = await supabaseAdmin.auth.admin.createUser({ email, password, email_confirm: true });
  if (error) throw new Error(`utilizador: ${error.message}`);
  await supabaseAdmin.auth.admin.updateUserById(data.user.id, { app_metadata: meta });
  limpeza.push(() => supabaseAdmin.auth.admin.deleteUser(data.user.id));
  return { id: data.user.id, password };
}

async function criarCentro(rotulo: string) {
  const { data, error } = await supabaseAdmin.from('config_centro')
    .insert({ nome_centro: `ZZTESTE Ficha ${rotulo} ${SUFIXO}`, email_remetente: `zzteste-ficha-${rotulo}-${SUFIXO}@example.invalid`, resend_api_key: null })
    .select('id').single();
  if (error) throw new Error(`centro: ${error.message}`);
  limpeza.push(() => supabaseAdmin.from('config_centro').delete().eq('id', data.id));
  return data.id as string;
}

async function criarStaff(papel: string, centro: string, tag: string): Promise<Conta> {
  const email = `${papel}-ficha-${tag}-${SUFIXO}@zzteste.invalid`;
  const { id, password } = await criarAuth(email, { role: papel, centro_id: centro });
  const { error } = await supabaseAdmin.from('staff').insert({ id, email, name: `ZZTESTE ${papel} Ficha ${tag} ${SUFIXO}`, role: papel, centro_id: centro });
  if (error) throw new Error(`staff: ${error.message}`);
  limpeza.push(() => supabaseAdmin.from('staff').delete().eq('id', id));
  return { email, password, id };
}

// Aluno com ficha já preenchida ("antiga"), para provar que nada vaza nem muda sem aprovação.
async function criarAluno(centro: string, extra: Record<string, unknown> = {}): Promise<Aluno & { emailEnc: string }> {
  n += 1;
  const email = `aluno-ficha-${n}-${SUFIXO}@zzteste.invalid`;
  const { id } = await criarAuth(email, { centro_id: centro });
  const nome = `Ficha${n} Sobrenomesecreto ${SUFIXO}`;
  const emailEnc = `enc-antigo-${n}-${SUFIXO}@zzteste.invalid`;
  const { error } = await supabaseAdmin.from('alunos').insert({
    id, nome, email, email_encarregado: emailEnc, telemovel_encarregado: '912345678', telefone_encarregado: '213456789',
    data_nascimento: '2012-05-05', escola: 'Escola Antiga Secreta', turma: 'T1', saida_autorizada: false,
    ano_escolar: 8, centro_id: centro, ativo: true, sala_estudo: true, faz_explicacoes: false, ...extra,
  });
  if (error) throw new Error(`aluno: ${error.message}`);
  const { error: ef } = await supabaseAdmin.from('alunos_faturacao').upsert(
    { aluno_id: id, centro_id: centro, mensalidade_base: 50, nif_encarregado: NIF_ANTIGO, morada_encarregado: 'Rua Antiga Secreta 1' }, { onConflict: 'aluno_id' });
  if (ef) throw new Error(`faturação: ${ef.message}`);
  limpeza.push(() => supabaseAdmin.from('alunos').delete().eq('id', id));
  return { id, nome, emailEnc };
}

async function conviteDb(alunoId: string, centro: string, over: Record<string, unknown> = {}) {
  const token = gerarToken();
  const { data, error } = await supabaseAdmin.from('fichas_convites')
    .insert({ centro_id: centro, aluno_id: alunoId, token_hash: hashToken(token), criado_por: adminA.id, ...over })
    .select('id').single();
  if (error) throw new Error(`convite: ${error.message}`);
  return { token, id: data.id as string };
}

const payload = (token: string, over: Record<string, unknown> = {}) => ({
  token,
  email_encarregado: `pais-novo-${SUFIXO}@zzteste.invalid`,
  telemovel_encarregado: '+351 913 000 111',
  telefone_encarregado: '',
  nif_encarregado: NIF_NOVO,
  morada_encarregado: 'Rua Nova 22, 1000-001 Lisboa',
  data_nascimento: '2011-03-04',
  escola: 'Escola Nova',
  turma: '',
  saida_autorizada: true,
  politica_aceite: true,
  ...over,
});

async function loginUI(p: Page, identificador: string, password: string) {
  await p.goto(`${BASE_URL}/login`, { waitUntil: 'networkidle' });
  await p.fill('input[name="identificador"]', identificador);
  await p.fill('input[type="password"]', password);
  await p.click('button[type="submit"]');
  await p.waitForFunction(() => !location.pathname.startsWith('/login'), { timeout: 20_000 }).catch(() => {});
}

async function entrar(browser: Browser, chave: string, c: Conta) {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await loginUI(page, c.email, c.password);
  sessoes[chave] = { ctx, page };
}

const alunoDb = async (id: string) => (await supabaseAdmin.from('alunos').select('*').eq('id', id).single()).data!;
const fatDb = async (id: string) => (await supabaseAdmin.from('alunos_faturacao').select('*').eq('aluno_id', id).single()).data!;
const pedidosDb = async (alunoId: string) => (await supabaseAdmin.from('fichas_pedidos').select('*').eq('aluno_id', alunoId)).data ?? [];
const conviteLinha = async (id: string) => (await supabaseAdmin.from('fichas_convites').select('*').eq('id', id).single()).data!;

function emailsEnviados(): Array<{ para: string; assunto: string; texto: string; html: string }> {
  const f = ficheiroEmailsTeste();
  if (!existsSync(f)) return [];
  return readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
}

test.describe.configure({ mode: 'serial' });

test.describe('Completar ficha por link', () => {
  test.beforeAll(async ({ browser }) => {
    if (process.env.EMAIL_MODO_TESTE !== '1') {
      throw new Error('Corre este spec com EMAIL_MODO_TESTE=1 (o servidor de teste também). Nunca com envio real.');
    }
    centroA = await criarCentro('A');
    centroB = await criarCentro('B');
    adminA = await criarStaff('admin', centroA, 'a');
    secA = await criarStaff('secretaria', centroA, 'sec');
    profA = await criarStaff('professor', centroA, 'prof');
    adminB = await criarStaff('admin', centroB, 'b');
    await entrar(browser, 'adminA', adminA);
    await entrar(browser, 'secA', secA);
    await entrar(browser, 'profA', profA);
    await entrar(browser, 'adminB', adminB);
  });

  test.afterAll(async () => {
    for (const s of Object.values(sessoes)) await s.ctx.close().catch(() => {});
    for (const c of [centroA, centroB].filter(Boolean)) {
      await supabaseAdmin.from('fichas_pedidos').delete().eq('centro_id', c);
      await supabaseAdmin.from('fichas_convites').delete().eq('centro_id', c);
      await supabaseAdmin.from('alunos_faturacao').delete().eq('centro_id', c);
      await supabaseAdmin.from('alunos').delete().eq('centro_id', c);
    }
    for (const passo of [...limpeza].reverse()) {
      try {
        const r = (await Promise.resolve(passo())) as { error?: { message: string } } | undefined;
        if (r?.error) console.warn('limpeza: passo com erro (não fatal):', r.error.message);
      } catch (err) {
        console.warn('limpeza: passo lançou (não fatal):', (err as Error)?.message);
      }
    }
  });

  test('validação pura: NIF com dígito de controlo, telemóvel e datas', () => {
    expect(validarNifPt(NIF_NOVO)).toBe(true);
    expect(validarNifPt('999999990')).toBe(true);
    expect(validarNifPt('123456788')).toBe(false);
    expect(validarNifPt('12345678')).toBe(false);
    expect(validarNifPt('000000000')).toBe(false);
    expect(validarNifPt('abcdefghi')).toBe(false);
    const base = { email_encarregado: 'a@b.pt', telemovel_encarregado: '912345678', politica_aceite: true };
    expect(validarFicha(base, 'pais', '2026-06-15').ok).toBe(true);
    expect(validarFicha({ ...base, data_nascimento: '2026-01-01' }, 'pais', '2026-06-15').ok).toBe(false); // demasiado novo
    expect(validarFicha({ ...base, data_nascimento: '1990-01-01' }, 'pais', '2026-06-15').ok).toBe(false); // demasiado velho
    expect(validarFicha({ ...base, data_nascimento: '2011-02-30' }, 'pais', '2026-06-15').ok).toBe(false); // dia inexistente
    expect(validarFicha({ ...base, telemovel_encarregado: '812345678' }, 'pais', '2026-06-15').ok).toBe(false);
    expect(validarFicha({ ...base, escola: 'x'.repeat(121) }, 'pais', '2026-06-15').ok).toBe(false);
    // Campos fora da lista branca são ignorados, nunca copiados.
    const r = validarFicha({ ...base, ativo: false, centro_id: 'x', mensalidade_base: 0 }, 'pais', '2026-06-15');
    expect(r.ok && Object.keys(r.dados).sort()).toEqual(['email_encarregado', 'telemovel_encarregado']);
  });

  test('gerar link: só o hash fica na base de dados; o segundo cancela o primeiro; professor não pode', async () => {
    const a = await criarAluno(centroA);
    const adm = sessoes.adminA.page.request;

    const r1 = await adm.post(`${BASE_URL}/api/admin/fichas/convite`, { data: { aluno_id: a.id } });
    expect(r1.status()).toBe(200);
    const c1 = await r1.json();
    expect(c1.link).toMatch(/^https:\/\/app\.studycloud\.pt\/ficha\/[A-Za-z0-9_-]{43}$/);
    expect(c1.substituiu_anterior).toBe(false);
    const token1 = c1.link.split('/').pop() as string;

    const { data: linhas } = await supabaseAdmin.from('fichas_convites').select('*').eq('aluno_id', a.id);
    expect(linhas).toHaveLength(1);
    expect(linhas![0].token_hash).toBe(hashToken(token1));
    expect(linhas![0].token_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(linhas)).not.toContain(token1);
    expect(linhas![0].criado_por).toBe(adminA.id);
    expect(linhas![0].centro_id).toBe(centroA);

    const r2 = await adm.post(`${BASE_URL}/api/admin/fichas/convite`, { data: { aluno_id: a.id } });
    const c2 = await r2.json();
    expect(c2.substituiu_anterior).toBe(true);
    const { data: depois } = await supabaseAdmin.from('fichas_convites').select('*').eq('aluno_id', a.id);
    expect(depois).toHaveLength(2);
    expect(depois!.filter((l) => !l.usado_em && !l.cancelado_em)).toHaveLength(1);
    expect(depois!.find((l) => l.token_hash === hashToken(token1))!.cancelado_em).not.toBeNull();
    // O link antigo já não serve.
    const pag = await (await sessoes.adminA.page.request.get(`${BASE_URL}/ficha/${token1}`)).text();
    expect(pag).toContain('Este link já não é válido');

    // Secretaria pode; professor, aluno de outro centro e anónimo não.
    expect((await sessoes.secA.page.request.post(`${BASE_URL}/api/admin/fichas/convite`, { data: { aluno_id: a.id } })).status()).toBe(200);
    expect((await sessoes.profA.page.request.post(`${BASE_URL}/api/admin/fichas/convite`, { data: { aluno_id: a.id } })).status()).toBe(403);
    expect((await sessoes.adminB.page.request.post(`${BASE_URL}/api/admin/fichas/convite`, { data: { aluno_id: a.id } })).status()).toBe(404);
    const anon = await sessoes.adminA.ctx.browser()!.newContext();
    expect((await anon.request.post(`${BASE_URL}/api/admin/fichas/convite`, { data: { aluno_id: a.id } })).status()).toBe(401);
    await anon.close();
  });

  test('link expirado, cancelado, já usado ou inexistente: mensagem genérica e nada gravado', async ({ request }) => {
    const a = await criarAluno(centroA);
    const casos: Array<{ nome: string; token: string }> = [];
    const expirado = await conviteDb(a.id, centroA, { criado_em: '2019-12-01T00:00:00Z', expira_em: '2020-01-01T00:00:00Z' });
    casos.push({ nome: 'expirado', token: expirado.token });
    const cancelado = await conviteDb(a.id, centroA, { cancelado_em: new Date().toISOString() });
    casos.push({ nome: 'cancelado', token: cancelado.token });
    const usado = await conviteDb(a.id, centroA, { usado_em: new Date().toISOString() });
    casos.push({ nome: 'usado', token: usado.token });
    casos.push({ nome: 'inexistente', token: gerarToken() });
    casos.push({ nome: 'formato errado', token: 'curto' });

    let respostaGenerica: string | null = null;
    for (const c of casos) {
      const html = await (await request.get(`${BASE_URL}/ficha/${c.token}`)).text();
      expect(html, c.nome).toContain('Este link já não é válido. Peça um novo ao centro.');
      expect(html, c.nome).not.toContain(a.nome.split(' ')[0]);
      expect(html, c.nome).not.toContain('ZZTESTE');
      const r = await request.post(`${BASE_URL}/api/ficha/enviar`, { data: payload(c.token), headers: ip() });
      expect(r.status(), c.nome).toBe(410);
      const corpo = await r.json();
      respostaGenerica ??= corpo.error;
      expect(corpo.error, c.nome).toBe(respostaGenerica); // a mesma mensagem, sem dizer porquê
    }
    expect(await pedidosDb(a.id)).toHaveLength(0);
    expect((await alunoDb(a.id)).escola).toBe('Escola Antiga Secreta');
  });

  test('a página pública mostra só o centro e o primeiro nome; nada do que está na ficha', async ({ request }) => {
    const a = await criarAluno(centroA);
    const { token } = await conviteDb(a.id, centroA);
    const resp = await request.get(`${BASE_URL}/ficha/${token}`);
    expect(resp.status()).toBe(200);
    expect(resp.headers()['cache-control']).toContain('no-store');
    const html = await resp.text();
    expect(html).toContain(`ZZTESTE Ficha A ${SUFIXO}`);
    expect(html).toContain(a.nome.split(' ')[0]); // só o primeiro nome
    for (const segredo of ['Sobrenomesecreto', a.emailEnc, '912345678', '213456789', 'Escola Antiga Secreta', 'Rua Antiga Secreta', NIF_ANTIGO, '2012-05-05']) {
      expect(html, segredo).not.toContain(segredo);
    }
    expect(html).toContain('noindex');
    expect(html).toContain('no-referrer');
  });

  test('envio inválido (NIF, email, telemóvel, política, data) é recusado no servidor e o convite fica intacto', async ({ request }) => {
    const a = await criarAluno(centroA);
    const { token, id } = await conviteDb(a.id, centroA);
    const casos: Array<[string, Record<string, unknown>, string]> = [
      ['NIF inválido', { nif_encarregado: '123456788' }, 'nif_encarregado'],
      ['email inválido', { email_encarregado: 'sem-arroba' }, 'email_encarregado'],
      ['email em falta', { email_encarregado: '' }, 'email_encarregado'],
      ['telemóvel em falta', { telemovel_encarregado: '' }, 'telemovel_encarregado'],
      ['telemóvel inválido', { telemovel_encarregado: '12345' }, 'telemovel_encarregado'],
      ['política não aceite', { politica_aceite: false }, 'politica_aceite'],
      ['política em falta', { politica_aceite: undefined }, 'politica_aceite'],
      ['data de nascimento absurda', { data_nascimento: '1900-01-01' }, 'data_nascimento'],
      ['morada enorme', { morada_encarregado: 'x'.repeat(500) }, 'morada_encarregado'],
    ];
    for (const [nome, over, campo] of casos) {
      const r = await request.post(`${BASE_URL}/api/ficha/enviar`, { data: payload(token, over), headers: ip() });
      expect(r.status(), nome).toBe(400);
      expect((await r.json()).fieldErrors?.[campo], nome).toBeTruthy();
    }
    expect(await pedidosDb(a.id)).toHaveLength(0);
    expect((await conviteLinha(id)).usado_em).toBeNull();
  });

  test('envio válido: pedido pendente, convite usado, ficha sem alterações, confirmação sem dados', async ({ request }) => {
    const a = await criarAluno(centroA);
    const antesAluno = await alunoDb(a.id);
    const antesFat = await fatDb(a.id);
    const { token, id } = await conviteDb(a.id, centroA);

    const r = await request.post(`${BASE_URL}/api/ficha/enviar`, {
      data: payload(token, { ativo: false, centro_id: centroB, estado: 'aprovado', mensalidade_base: 0 }), headers: ip(),
    });
    expect(r.status()).toBe(200);

    const pedidos = await pedidosDb(a.id);
    expect(pedidos).toHaveLength(1);
    const p = pedidos[0];
    expect(p.estado).toBe('pendente');
    expect(p.centro_id).toBe(centroA);
    expect(p.convite_id).toBe(id);
    expect(p.revisto_por).toBeNull();
    expect(Object.keys(p.dados).sort()).toEqual([
      'data_nascimento', 'email_encarregado', 'escola', 'morada_encarregado', 'nif_encarregado',
      'politica_aceite_em', 'saida_autorizada', 'telemovel_encarregado',
    ]);
    expect(p.dados.telemovel_encarregado).toBe('913000111');
    expect(p.dados.nif_encarregado).toBe(NIF_NOVO);
    expect(p.dados.politica_aceite_em).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect((await conviteLinha(id)).usado_em).not.toBeNull();

    // A ficha não mudou nada.
    expect(await alunoDb(a.id)).toEqual(antesAluno);
    expect(await fatDb(a.id)).toEqual(antesFat);

    // Segundo envio com o mesmo link: recusado.
    const r2 = await request.post(`${BASE_URL}/api/ficha/enviar`, { data: payload(token), headers: ip() });
    expect(r2.status()).toBe(410);
    expect(await pedidosDb(a.id)).toHaveLength(1);

    // Email de confirmação: só o aviso, sem nenhum dos dados enviados.
    const conf = emailsEnviados().filter((e) => e.para === `pais-novo-${SUFIXO}@zzteste.invalid`);
    expect(conf.length).toBeGreaterThan(0);
    const ultimo = conf[conf.length - 1];
    expect(ultimo.assunto).toContain('recebemos a ficha');
    for (const campo of [ultimo.texto, ultimo.html, ultimo.assunto]) {
      for (const dado of [NIF_NOVO, 'Rua Nova', 'Escola Nova', '913000111', '2011-03-04', 'Sobrenomesecreto']) expect(campo).not.toContain(dado);
    }
  });

  test('limite de tentativas por convite', async ({ request }) => {
    const a = await criarAluno(centroA);
    const { token } = await conviteDb(a.id, centroA);
    const estados: number[] = [];
    for (let i = 0; i < 12; i++) {
      const r = await request.post(`${BASE_URL}/api/ficha/enviar`, { data: payload(token, { nif_encarregado: '123456788' }), headers: ip() });
      estados.push(r.status());
    }
    expect(estados.slice(0, 10).every((s) => s === 400)).toBe(true);
    expect(estados.slice(10).every((s) => s === 429)).toBe(true);
    expect(await pedidosDb(a.id)).toHaveLength(0);
  });

  test('limite de tentativas por IP', async ({ request }) => {
    const mesmoIp = { 'x-forwarded-for': '10.99.99.99' };
    const estados: number[] = [];
    for (let i = 0; i < 32; i++) {
      const r = await request.post(`${BASE_URL}/api/ficha/enviar`, { data: payload(gerarToken()), headers: mesmoIp });
      estados.push(r.status());
    }
    expect(estados.slice(0, 30).every((s) => s === 410)).toBe(true);
    expect(estados.slice(30).every((s) => s === 429)).toBe(true);
  });

  test('aprovar: os dados passam para alunos e alunos_faturacao (só os preenchidos); recusar não muda nada', async () => {
    const sec = sessoes.secA.page.request;
    const publico = (await sessoes.adminA.ctx.browser()!.newContext()).request;

    // --- Aprovar (com uma correção de quem revê)
    const a = await criarAluno(centroA);
    const { token } = await conviteDb(a.id, centroA);
    expect((await publico.post(`${BASE_URL}/api/ficha/enviar`, { data: payload(token), headers: ip() })).status()).toBe(200);
    const [pedido] = await pedidosDb(a.id);

    // Professor não pode ver nem aprovar.
    expect((await sessoes.profA.page.request.get(`${BASE_URL}/api/admin/fichas`)).status()).toBe(403);
    expect((await sessoes.profA.page.request.post(`${BASE_URL}/api/admin/fichas/${pedido.id}/aprovar`, { data: {} })).status()).toBe(403);
    // Outro centro não vê nem aprova.
    const listaB = await (await sessoes.adminB.page.request.get(`${BASE_URL}/api/admin/fichas`)).json();
    expect(listaB.pedidos.find((x: { id: string }) => x.id === pedido.id)).toBeUndefined();
    expect((await sessoes.adminB.page.request.post(`${BASE_URL}/api/admin/fichas/${pedido.id}/aprovar`, { data: {} })).status()).toBe(404);

    // A lista mostra "atual" e "enviado".
    const lista = await (await sec.get(`${BASE_URL}/api/admin/fichas`)).json();
    const visto = lista.pedidos.find((x: { id: string }) => x.id === pedido.id);
    expect(visto.atual.escola).toBe('Escola Antiga Secreta');
    expect(visto.dados.escola).toBe('Escola Nova');

    // Correção inválida: recusada e o pedido continua pendente.
    const mau = await sec.post(`${BASE_URL}/api/admin/fichas/${pedido.id}/aprovar`, { data: { correcoes: { nif_encarregado: '123456788' } } });
    expect(mau.status()).toBe(400);
    expect((await pedidosDb(a.id))[0].estado).toBe('pendente');
    expect((await alunoDb(a.id)).escola).toBe('Escola Antiga Secreta');

    const ok = await sec.post(`${BASE_URL}/api/admin/fichas/${pedido.id}/aprovar`, { data: { correcoes: { escola: 'Escola Corrigida' } } });
    expect(ok.status()).toBe(200);
    const al = await alunoDb(a.id);
    expect(al.email_encarregado).toBe(`pais-novo-${SUFIXO}@zzteste.invalid`);
    expect(al.telemovel_encarregado).toBe('913000111');
    expect(al.telefone_encarregado).toBe('213456789'); // vazio no pedido: não se apaga
    expect(al.turma).toBe('T1'); // vazio no pedido: não se apaga
    expect(al.escola).toBe('Escola Corrigida');
    expect(al.data_nascimento).toBe('2011-03-04');
    expect(al.saida_autorizada).toBe(true);
    const ft = await fatDb(a.id);
    expect(ft.nif_encarregado).toBe(NIF_NOVO);
    expect(ft.morada_encarregado).toBe('Rua Nova 22, 1000-001 Lisboa');
    expect(Number(ft.mensalidade_base)).toBe(50); // a mensalidade nunca é tocada
    const [aprovado] = await pedidosDb(a.id);
    expect(aprovado.estado).toBe('aprovado');
    expect(aprovado.revisto_por).toBe(secA.id);
    expect(aprovado.revisto_em).not.toBeNull();
    // Aprovar duas vezes: recusado.
    expect((await sec.post(`${BASE_URL}/api/admin/fichas/${pedido.id}/aprovar`, { data: {} })).status()).toBe(409);

    // --- Recusar
    const b = await criarAluno(centroA);
    const t2 = await conviteDb(b.id, centroA);
    await publico.post(`${BASE_URL}/api/ficha/enviar`, { data: payload(t2.token), headers: ip() });
    const [pedido2] = await pedidosDb(b.id);
    const antesAluno = await alunoDb(b.id);
    const antesFat = await fatDb(b.id);
    expect((await sec.post(`${BASE_URL}/api/admin/fichas/${pedido2.id}/recusar`, { data: {} })).status()).toBe(400);
    expect((await sec.post(`${BASE_URL}/api/admin/fichas/${pedido2.id}/recusar`, { data: { motivo: '   ' } })).status()).toBe(400);
    expect((await sec.post(`${BASE_URL}/api/admin/fichas/${pedido2.id}/recusar`, { data: { motivo: 'x'.repeat(301) } })).status()).toBe(400);
    expect((await sessoes.profA.page.request.post(`${BASE_URL}/api/admin/fichas/${pedido2.id}/recusar`, { data: { motivo: 'não' } })).status()).toBe(403);
    expect((await sec.post(`${BASE_URL}/api/admin/fichas/${pedido2.id}/recusar`, { data: { motivo: 'Dados em falta' } })).status()).toBe(200);
    const [recusado] = await pedidosDb(b.id);
    expect(recusado.estado).toBe('recusado');
    expect(recusado.motivo_recusa).toBe('Dados em falta');
    expect(recusado.revisto_por).toBe(secA.id);
    expect(await alunoDb(b.id)).toEqual(antesAluno);
    expect(await fatDb(b.id)).toEqual(antesFat);
    await publico.dispose();
  });

  test('RLS: direção e secretaria leem os pedidos do seu centro; professor e outro centro não', async () => {
    const a = await criarAluno(centroA);
    const { token } = await conviteDb(a.id, centroA);
    const ctx = await sessoes.adminA.ctx.browser()!.newContext();
    await ctx.request.post(`${BASE_URL}/api/ficha/enviar`, { data: payload(token), headers: ip() });
    await ctx.close();

    const contar = async (c: Conta) => {
      const cli = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, { auth: { persistSession: false } });
      const { error: e } = await cli.auth.signInWithPassword({ email: c.email, password: c.password });
      if (e) throw new Error(`login ${c.email}: ${e.message}`);
      const { data } = await cli.from('fichas_pedidos').select('id').eq('aluno_id', a.id);
      const { error: ew } = await cli.from('fichas_pedidos').insert({ centro_id: centroA, aluno_id: a.id, convite_id: null, dados: {}, estado: 'pendente' });
      expect(ew, `${c.email} não pode escrever`).not.toBeNull();
      return data?.length ?? 0;
    };
    expect(await contar(adminA)).toBe(1);
    expect(await contar(secA)).toBe(1);
    expect(await contar(profA)).toBe(0);
    expect(await contar(adminB)).toBe(0);
  });

  test('ecrãs: botão e modal (WhatsApp, email, copiar), estado na ficha, separador Fichas dos Pedidos com diferenças, contador e permissões', async ({ browser }) => {
    test.setTimeout(150_000);
    const a = await criarAluno(centroA);
    const sec = sessoes.secA.page;

    // Lista de alunos: a secretaria pede o link.
    await sec.goto(`${BASE_URL}/admin/alunos`, { waitUntil: 'domcontentloaded' });
    const cartao = sec.getByTestId('cartao-aluno').filter({ hasText: a.nome });
    await expect(cartao).toBeVisible({ timeout: 20_000 });
    await cartao.getByRole('button', { name: /mais ações/i }).click();
    await sec.getByTestId('pedir-ficha').click();
    await sec.getByRole('button', { name: 'Gerar link' }).click();
    const campoLink = sec.getByLabel('Link da ficha');
    await expect(campoLink).toBeVisible({ timeout: 15_000 });
    const link = await campoLink.inputValue();
    expect(link).toMatch(/^https:\/\/app\.studycloud\.pt\/ficha\/[A-Za-z0-9_-]{43}$/);
    const token = link.split('/').pop()!;
    const wa = sec.getByRole('link', { name: /Enviar por WhatsApp/ });
    const href = await wa.getAttribute('href');
    expect(href).toMatch(/^https:\/\/wa\.me\/351912345678\?text=/);
    expect(decodeURIComponent(href!)).toContain(`O link é pessoal e expira em 30 dias.`);
    expect(decodeURIComponent(href!)).toContain(link);
    await expect(sec.getByRole('button', { name: /Copiar link/ })).toBeVisible();
    await sec.getByRole('button', { name: /Enviar por email/ }).click();
    await expect.poll(() => emailsEnviados().some((e) => e.para === a.emailEnc && e.texto.includes(link)), { timeout: 15_000 }).toBe(true);
    await sec.getByRole('button', { name: 'Fechar' }).click();

    // O professor não tem o botão.
    const prof = sessoes.profA.page;
    await prof.goto(`${BASE_URL}/admin/alunos`, { waitUntil: 'domcontentloaded' });
    await expect(prof.getByTestId('cartao-aluno').filter({ hasText: a.nome })).toBeVisible({ timeout: 20_000 });
    await expect(prof.getByTestId('pedir-ficha')).toHaveCount(0);

    // Ficha do aluno: estado + cancelar (a direção).
    const adm = sessoes.adminA.page;
    await adm.goto(`${BASE_URL}/admin/alunos/ficha?id=${a.id}`, { waitUntil: 'domcontentloaded' });
    const estado = adm.getByTestId('estado-ficha');
    await expect(estado).toContainText('Link enviado em', { timeout: 20_000 });
    await expect(estado).toContainText('expira em');
    await estado.getByRole('button', { name: 'Cancelar link' }).click();
    await expect(estado).toContainText('Link cancelado em', { timeout: 15_000 });
    await expect(estado.getByRole('button', { name: 'Cancelar link' })).toHaveCount(0);
    await prof.goto(`${BASE_URL}/admin/alunos/ficha?id=${a.id}`, { waitUntil: 'domcontentloaded' });
    await prof.waitForTimeout(3000);
    await expect(prof.getByTestId('estado-ficha')).toHaveCount(0);

    // Novo link; os pais preenchem a página pública num telemóvel.
    const novo = await (await adm.request.post(`${BASE_URL}/api/admin/fichas/convite`, { data: { aluno_id: a.id } })).json();
    const tokenNovo = novo.link.split('/').pop();
    expect(tokenNovo).not.toBe(token);
    const pais = await browser.newContext({ viewport: { width: 390, height: 800 } });
    const pp = await pais.newPage();
    await pp.goto(`${BASE_URL}/ficha/${tokenNovo}`, { waitUntil: 'domcontentloaded' });
    await expect(pp.getByRole('heading', { name: /Ficha do Ficha/ })).toBeVisible({ timeout: 20_000 });
    expect(await pp.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await pp.getByLabel(/Email do encarregado/).fill(`pais-ui-${SUFIXO}@zzteste.invalid`);
    await pp.getByLabel(/Telemóvel do encarregado/).fill('913 222 333');
    await pp.getByLabel('NIF do encarregado').fill('123456788');
    await pp.getByLabel('Escola', { exact: true }).fill('Escola da Interface');
    await pp.getByRole('button', { name: 'Enviar' }).click();
    await expect(pp.getByText('É preciso confirmar')).toBeVisible({ timeout: 15_000 });
    await expect(pp.getByText('NIF inválido')).toBeVisible();
    await pp.getByLabel('NIF do encarregado').fill(NIF_NOVO);
    await pp.getByLabel(/Li a política de privacidade/).check();
    await pp.getByRole('radio', { name: 'Sim' }).check();
    await pp.getByRole('button', { name: 'Enviar' }).click();
    await expect(pp.getByRole('heading', { name: 'Obrigado!' })).toBeVisible({ timeout: 15_000 });
    await expect(pp.getByText('O centro vai rever os dados.')).toBeVisible();
    await pais.close();
    expect(await pedidosDb(a.id)).toHaveLength(1);

    // Menu: a secretaria e a direção veem "Pedidos" com contador; o professor não.
    await sec.goto(`${BASE_URL}/admin`, { waitUntil: 'domcontentloaded' });
    const itemSec = sec.getByRole('link', { name: /Pedidos/ });
    await expect(itemSec).toBeVisible({ timeout: 20_000 });
    await expect(itemSec).toContainText(/[1-9]/, { timeout: 15_000 });
    await adm.goto(`${BASE_URL}/admin`, { waitUntil: 'domcontentloaded' });
    await expect(adm.getByRole('link', { name: /Pedidos/ })).toBeVisible({ timeout: 20_000 });
    await prof.goto(`${BASE_URL}/admin`, { waitUntil: 'domcontentloaded' });
    await prof.waitForTimeout(3000);
    await expect(prof.getByRole('link', { name: /Pedidos/ })).toHaveCount(0);
    for (const caminho of ['/admin/pedidos?separador=fichas', '/admin/fichas']) {
      await prof.goto(`${BASE_URL}${caminho}`, { waitUntil: 'domcontentloaded' });
      await prof.waitForTimeout(3000);
      expect(prof.url()).not.toMatch(/\/admin\/(pedidos|fichas)/);
    }

    // Revisão: lado a lado, diferenças realçadas, aprovar pela interface.
    // O endereço antigo redireciona para o separador; o separador fica no endereço.
    await sec.goto(`${BASE_URL}/admin/fichas`, { waitUntil: 'domcontentloaded' });
    await expect(sec).toHaveURL(/\/admin\/pedidos\?separador=fichas/, { timeout: 20_000 });
    await expect(sec.getByRole('tab', { name: /Fichas/ })).toHaveAttribute('aria-selected', 'true');
    await expect(sec.getByTestId('contador-fichas')).toBeVisible({ timeout: 20_000 });
    await sec.getByRole('tab', { name: /Explicações/ }).click();
    await expect(sec).toHaveURL(/separador=explicacoes/);
    await sec.getByRole('tab', { name: /Fichas/ }).click();
    await expect(sec).toHaveURL(/separador=fichas/);
    const pedidoUi = sec.getByTestId('pedido-ficha').filter({ hasText: a.nome });
    await expect(pedidoUi).toBeVisible({ timeout: 20_000 });
    await expect(pedidoUi).toContainText('Atual na ficha');
    await expect(pedidoUi).toContainText('Enviado pelos pais');
    await expect(pedidoUi.locator('[data-campo="escola"]')).toHaveAttribute('data-diferente', 'sim');
    await expect(pedidoUi.locator('[data-campo="turma"]')).toHaveCount(1); // existe na ficha, ausente no pedido
    await expect(pedidoUi.locator('[data-campo="turma"]')).toHaveAttribute('data-diferente', 'nao');
    await pedidoUi.getByLabel('Escola (enviado pelos pais)').fill('Escola Corrigida na UI');
    await pedidoUi.getByRole('button', { name: 'Aprovar' }).click();
    await expect(sec.getByText('Ficha aprovada e atualizada.')).toBeVisible({ timeout: 15_000 });
    await expect(pedidoUi).toHaveCount(0, { timeout: 15_000 });
    expect((await alunoDb(a.id)).escola).toBe('Escola Corrigida na UI');
    expect((await fatDb(a.id)).nif_encarregado).toBe(NIF_NOVO);
  });
});
