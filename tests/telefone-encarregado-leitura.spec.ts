import { test, expect } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import { execFileSync } from 'node:child_process';
import { randomInt } from 'node:crypto';
import dotenv from 'dotenv';
import { GESTAO_DIR } from './helpers/gestaoDir';

dotenv.config({ path: '.env.local' });

// O Dashboard (app/admin/page.tsx) lê alunos.telefone_encarregado para os
// botões Msg In/Msg Out do WhatsApp. Confirma que direção, secretaria e
// professor conseguem ler essa coluna (e que outro centro e o aluno não).
// Centro descartável ZZTESTE criado e apagado pelo próprio teste.

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const SUPABASE_ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
const CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
const gerarPassword = (n = 14) => Array.from({ length: n }, () => CHARS[randomInt(0, CHARS.length)]).join('');

const SUFIXO = String(Date.now());
const NOME_ZZTESTE = `ZZTESTE TelEnc ${SUFIXO}`;
const ADMIN_EMAIL = `admin-telenc-${SUFIXO}@zzteste.invalid`;
const TELEFONE = '912345678';
// Mesmas colunas e embeds do select do Dashboard.
const SELECT_DASHBOARD = 'id, nome, ano_escolar, ativo, avatar_url, telefone_encarregado, pacotes(nome), aluno_horarios(dia_semana)';

const supabaseAdmin = createClient(SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { autoRefreshToken: false, persistSession: false } });

type Conta = { email: string; password: string; id: string };
let centroId: string;
let alunoId: string;
let admin: Conta, professor: Conta, secretaria: Conta, aluno: Conta;
const limpeza: Array<() => unknown> = [];

async function criarAuth(email: string, appMetadata: Record<string, unknown>): Promise<Conta> {
  const password = gerarPassword();
  const { data, error } = await supabaseAdmin.auth.admin.createUser({ email, password, email_confirm: true });
  if (error) throw new Error(`criar ${email}: ${error.message}`);
  await supabaseAdmin.auth.admin.updateUserById(data.user.id, { app_metadata: appMetadata });
  limpeza.push(() => supabaseAdmin.auth.admin.deleteUser(data.user.id));
  return { email, password, id: data.user.id };
}

async function criarStaff(papel: 'professor' | 'secretaria'): Promise<Conta> {
  const conta = await criarAuth(`${papel}-telenc-${SUFIXO}@zzteste.invalid`, { role: papel, centro_id: centroId });
  const { error } = await supabaseAdmin.from('staff').insert({ id: conta.id, email: conta.email, name: `${papel} TelEnc ${SUFIXO}`, role: papel, centro_id: centroId });
  if (error) throw new Error(`criar staff ${papel}: ${error.message}`);
  return conta;
}

async function sessao(conta: Conta) {
  const c = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { auth: { autoRefreshToken: false, persistSession: false } });
  const { error } = await c.auth.signInWithPassword({ email: conta.email, password: conta.password });
  if (error) throw new Error(`login ${conta.email}: ${error.message}`);
  return c;
}

test.describe.configure({ mode: 'serial' });

test.describe('telefone_encarregado — leitura pelo staff (Dashboard/WhatsApp)', () => {
  test.beforeAll(async () => {
    test.setTimeout(120_000);
    const saida = execFileSync('node', ['novo-centro.mjs', '--nome', NOME_ZZTESTE, '--admin-email', ADMIN_EMAIL, '--admin-nome', 'Admin ZZTESTE TelEnc'], { cwd: GESTAO_DIR, encoding: 'utf8' });
    const m = saida.match(/centro_id = ([0-9a-f-]+)/);
    if (!m) throw new Error('novo-centro.mjs não devolveu centro_id: ' + saida);
    centroId = m[1];

    const { data: staffAdmin, error: errAdmin } = await supabaseAdmin.from('staff').select('id').eq('centro_id', centroId).eq('role', 'admin').single();
    if (errAdmin || !staffAdmin) throw new Error('não encontrei o staff admin criado pelo novo-centro.mjs');
    const passAdmin = gerarPassword();
    const { error: errReset } = await supabaseAdmin.auth.admin.updateUserById(staffAdmin.id, { password: passAdmin });
    if (errReset) throw new Error(`rodar password do admin: ${errReset.message}`);
    admin = { email: ADMIN_EMAIL, password: passAdmin, id: staffAdmin.id };

    professor = await criarStaff('professor');
    secretaria = await criarStaff('secretaria');
    aluno = await criarAuth(`aluno-telenc-${SUFIXO}@zzteste.invalid`, { centro_id: centroId });
    alunoId = aluno.id;
    const { error } = await supabaseAdmin.from('alunos').insert({
      id: alunoId, nome: `Aluno TelEnc ${SUFIXO}`, email: aluno.email, ano_escolar: 8, centro_id: centroId,
      sala_estudo: true, ativo: true, telefone_encarregado: TELEFONE,
    });
    if (error) throw new Error(`criar aluno: ${error.message}`);
  });

  test.afterAll(async () => {
    test.setTimeout(120_000);
    if (centroId) await supabaseAdmin.from('alunos').delete().eq('centro_id', centroId);
    await Promise.all(limpeza.map((p) => Promise.resolve(p()).catch(() => {})));
    if (centroId) {
      execFileSync('node', ['apagar-centro.mjs', centroId, '--confirmo-apagar', NOME_ZZTESTE], { cwd: GESTAO_DIR, encoding: 'utf8' });
      const { data: resto } = await supabaseAdmin.from('config_centro').select('id').eq('id', centroId);
      expect(resto ?? []).toHaveLength(0);
    }
  });

  for (const papel of ['admin', 'secretaria', 'professor'] as const) {
    test(`${papel} lê telefone_encarregado com o select do Dashboard`, async () => {
      const conta = { admin, secretaria, professor }[papel];
      const cliente = await sessao(conta);
      const { data, error } = await cliente.from('alunos').select(SELECT_DASHBOARD).eq('id', alunoId);
      expect(error).toBeNull();
      expect(data).toHaveLength(1);
      expect((data![0] as { telefone_encarregado: string }).telefone_encarregado).toBe(TELEFONE);
    });
  }

  test('o aluno não lê a ficha de outro aluno por esta via', async () => {
    const outro = await criarAuth(`aluno2-telenc-${SUFIXO}@zzteste.invalid`, { centro_id: centroId });
    const { error: errIns } = await supabaseAdmin.from('alunos').insert({
      id: outro.id, nome: `Aluno2 TelEnc ${SUFIXO}`, email: outro.email, ano_escolar: 8, centro_id: centroId, sala_estudo: true, ativo: true, telefone_encarregado: '913333333',
    });
    expect(errIns).toBeNull();
    const cliente = await sessao(outro);
    const { data } = await cliente.from('alunos').select('id, telefone_encarregado').eq('id', alunoId);
    expect(data ?? []).toHaveLength(0);
  });
});
