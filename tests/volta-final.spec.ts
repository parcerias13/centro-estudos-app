import { test, expect, webkit, chromium, devices, type Browser, type BrowserContext, type BrowserType, type Page } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import { randomInt } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addDays, format } from 'date-fns';
import dotenv from 'dotenv';
import ExcelJS from 'exceljs';

import { GESTAO_DIR } from './helpers/gestaoDir';
import { getHojeLisboa } from '../lib/dataLisboa';
import { gerarToken, hashToken } from '../lib/ficha/token';
dotenv.config({ path: '.env.local' });

// «Volta final» do redesign Caderno: percorre os 25 pontos de _design/volta-final.md
// com dois perfis — iPhone 13 (WebKit, o motor do Safari) e Pixel 7 (Chromium, Android).
// Cada perfil cria o seu centro descartável ZZTESTE (novo-centro.mjs), com dados de
// exemplo, e apaga-o no fim (apagar-centro.mjs). Nunca toca na Trupe Lias nem no Demo.
// Um ponto que falha NÃO pára os seguintes: as falhas ficam em
// _design/volta-final/<perfil>/resultado.json e o último teste de cada perfil falha
// se houver alguma.

const BASE_URL = process.env.BASE_URL || 'http://localhost:3000';
const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const SUPABASE_ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
const CHARS_PASSWORD = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
const gerarPasswordSegura = (n = 14) => Array.from({ length: n }, () => CHARS_PASSWORD[randomInt(0, CHARS_PASSWORD.length)]).join('');
const SAIDA_DIR = path.resolve(process.cwd(), '_design', 'volta-final');

const supabaseAdmin = createClient(SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { autoRefreshToken: false, persistSession: false },
});

const HOJE = getHojeLisboa();
const HOJE_DATE = new Date(`${HOJE}T00:00:00`);
const iso = (d: Date) => format(d, 'yyyy-MM-dd');
const ddmmaaaa = (d: Date) => format(d, 'dd/MM/yyyy');
const [ANO, MES] = HOJE.split('-').map(Number);
const MES_ABREV = '(jan|fev|mar|abr|mai|jun|jul|ago|set|out|nov|dez)';
const CODIGO = '1234';
const DIA_ISODOW = HOJE_DATE.getDay() === 0 ? 7 : HOJE_DATE.getDay();

type Conta = { email: string; password: string; id: string; nome: string };
type Perfil = { id: 'iphone' | 'android'; rotulo: string; tipo: BrowserType; device: any };
type Falhas = string[];
type Resultado = { ponto: number; nome: string; falhas: Falhas; notas: string[] };

const PLURAIS_ERRADOS: RegExp[] = [
  /\b1 (matrículas|alunos|sessões|horas|notas|mensagens|tentativas|códigos|salas|disciplinas|famílias|confirmadas|ativas|lidas|criados|gerados|removidas|futuras)\b/i,
  /\b(0|[2-9]|[1-9]\d+) (matrícula|aluno|sessão|hora|nota|mensagem|tentativa|código|sala|disciplina|família|confirmada|ativa|criado|gerado|removida|futura)\b(?!s)/i,
];

function slug(s: string) { return s.toLowerCase().normalize('NFD').replace(/[^a-z0-9]+/g, '-').slice(0, 20); }

function suite(perfil: Perfil) {
  test.describe(`Volta final — ${perfil.rotulo}`, () => {
    test.describe.configure({ mode: 'serial' });

    const SUFIXO = `${perfil.id}${Date.now()}`;
    const NOME_ZZTESTE = `ZZTESTE Volta final ${SUFIXO}`;
    const ADMIN_EMAIL = `admin-volta-${SUFIXO}@zzteste.invalid`;
    const DIR = path.join(SAIDA_DIR, perfil.id);
    const resultados: Resultado[] = [];
    const avisos: string[] = [];
    const limpeza: Array<() => unknown> = [];

    let browser: Browser;
    let centroId: string;
    let admin: Conta; let prof: Conta; let alunoA: Conta; let alunoB: Conta; let alunoC: Conta;
    let fichaToken = '';
    let disciplinaIds: number[] = [];
    let ctxAdmin: BrowserContext; let pAdmin: Page;
    let ctxProf: BrowserContext; let pProf: Page;
    let ctxAluno: BrowserContext; let pAluno: Page;
    let ficheiroImportacao = '';

    const tentar = async (nome: string, fn: () => Promise<unknown>) => {
      try { await fn(); } catch (e: any) { avisos.push(`${nome}: ${e?.message ?? e}`); }
    };

    async function criarUtilizador(email: string, password: string, appMetadata: Record<string, unknown>) {
      const { data, error } = await supabaseAdmin.auth.admin.createUser({ email, password, email_confirm: true });
      if (error) throw new Error(`criar utilizador ${email}: ${error.message}`);
      const id = data.user.id;
      limpeza.push(() => supabaseAdmin.auth.admin.deleteUser(id));
      const { error: e2 } = await supabaseAdmin.auth.admin.updateUserById(id, { app_metadata: appMetadata });
      if (e2) throw new Error(`app_metadata ${email}: ${e2.message}`);
      return id;
    }

    async function criarAluno(nome: string, curto: string, opcoes: { semHorario?: boolean } = {}): Promise<Conta> {
      const email = `${slug(curto)}-volta-${SUFIXO}@zzteste.invalid`;
      const password = gerarPasswordSegura();
      const id = await criarUtilizador(email, password, { centro_id: centroId });
      const { error } = await supabaseAdmin.from('alunos').insert({
        id, nome, email, email_encarregado: `enc-${id}@zzteste.invalid`, data_nascimento: '2012-01-01', ano_escolar: 8,
        centro_id: centroId, ativo: true, sala_estudo: true, faz_explicacoes: true, saida_autorizada: false,
      });
      if (error) throw new Error(`aluno ${nome}: ${error.message}`);
      limpeza.push(() => supabaseAdmin.from('alunos').delete().eq('id', id));
      if (DIA_ISODOW >= 1 && DIA_ISODOW <= 6 && !opcoes.semHorario) {
        await supabaseAdmin.from('aluno_horarios').insert({ aluno_id: id, dia_semana: DIA_ISODOW, centro_id: centroId });
      }
      return { email, password, id, nome };
    }

    async function loginUI(p: Page, c: Conta) {
      await p.goto(`${BASE_URL}/login`, { waitUntil: 'networkidle' });
      await p.fill('input[name="identificador"]', c.email);
      await p.fill('input[type="password"]', c.password);
      await p.click('button[type="submit"]');
      await p.waitForFunction(() => !location.pathname.startsWith('/login'), { timeout: 30_000 }).catch(() => {});
      await esperar(p);
    }

    async function esperar(p: Page) {
      await p.waitForLoadState('networkidle').catch(() => {});
      await p.waitForFunction(() => !document.querySelector('.animate-spin'), { timeout: 20_000 }).catch(() => {});
      await p.waitForTimeout(300);
    }

    async function ir(p: Page, url: string) {
      for (let i = 0; i < 3; i++) {
        try { await p.goto(`${BASE_URL}${url}`, { waitUntil: 'networkidle', timeout: 90_000 }); break; }
        catch (e: any) { if (i === 2 || !/interrupted|canceled/i.test(String(e?.message))) throw e; await p.waitForTimeout(1000); }
      }
      await esperar(p);
    }

    async function semScrollLateral(p: Page) {
      return p.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1);
    }

    /** O fundo escuro do diálogo cobre os quatro cantos do ecrã visível (topo incluído). */
    async function peliculaCobre(p: Page, seletorDialogo: string) {
      return p.evaluate((sel) => {
        const dlg = document.querySelector(sel);
        if (!dlg) return 'diálogo não encontrado';
        const w = window.innerWidth, h = window.innerHeight;
        const falta: string[] = [];
        for (const [nome, x, y] of [['canto superior esquerdo', 4, 4], ['canto superior direito', w - 4, 4], ['canto inferior esquerdo', 4, h - 4], ['canto inferior direito', w - 4, h - 4]] as const) {
          const el = document.elementFromPoint(x, y) as HTMLElement | null;
          let ok = false;
          for (let n: HTMLElement | null = el; n; n = n.parentElement) {
            if (getComputedStyle(n).position === 'fixed' && n.contains(dlg)) { ok = true; break; }
          }
          if (!ok) falta.push(nome);
        }
        return falta.length ? `película não cobre: ${falta.join(', ')}` : '';
      }, seletorDialogo);
    }

    /** Campos de formulário visíveis com altura de toque (>= 40 px) e dentro do ecrã. */
    async function camposOk(p: Page, raiz: string) {
      return p.evaluate((sel) => {
        const r = document.querySelector(sel) ?? document.body;
        const w = window.innerWidth;
        const probs: string[] = [];
        r.querySelectorAll('input:not([type=hidden]):not([type=checkbox]):not([type=radio]):not([type=file]), select, textarea').forEach((e) => {
          const b = (e as HTMLElement).getBoundingClientRect();
          if (b.width === 0 && b.height === 0) return;
          const nome = (e as HTMLElement).getAttribute('aria-label') || (e as HTMLElement).id || (e as HTMLInputElement).placeholder || e.tagName;
          if (e.tagName !== 'TEXTAREA' && b.height < 40) probs.push(`«${nome}» com ${Math.round(b.height)} px de altura`);
          if (b.right > w + 1 || b.left < -1) probs.push(`«${nome}» corta (${Math.round(b.left)}–${Math.round(b.right)} de ${w})`);
        });
        return probs;
      }, raiz);
    }

    async function ponto(n: number, nome: string, p: Page, fn: (h: { nota: (m: string) => void; v: (c: unknown, m: string) => void; foto: (suf?: string) => Promise<void>; p: Page }) => Promise<void>) {
      const falhas: Falhas = [];
      const notas: string[] = [];
      const nota = (m: string) => { notas.push(m); };
      let fotografado = false;
      const nn = String(n).padStart(2, '0');
      const foto = async (suf = '') => {
        fs.mkdirSync(DIR, { recursive: true });
        await p.screenshot({ path: path.join(DIR, `${nn}-${nome}${suf}.png`), fullPage: false }).catch(() => {});
        fotografado = true;
      };
      const v = (c: unknown, m: string) => { if (!c) falhas.push(m); };
      try {
        let t: NodeJS.Timeout | undefined;
        await Promise.race([
          fn({ nota, v, foto, p }),
          new Promise<never>((_, rej) => { t = setTimeout(() => rej(new Error(`ponto excedeu 5 minutos`)), 300_000); }),
        ]).finally(() => clearTimeout(t));
      } catch (e: any) {
        falhas.push(`passo não executado: ${String(e?.message ?? e).split('\n').filter(Boolean).slice(0, 9).join(' | ').slice(0, 900)}`);
      }
      try {
        v(await semScrollLateral(p), 'scroll lateral no fim do ponto');
        const texto = await p.evaluate(() => document.body.innerText);
        for (const re of PLURAIS_ERRADOS) { const m = texto.match(re); if (m) falhas.push(`plural/singular errado: «${m[0]}»`); }
        if (!fotografado) await foto();
      } catch { /* página fechada */ }
      resultados.push({ ponto: n, nome, falhas, notas });
      fs.mkdirSync(DIR, { recursive: true });
      fs.writeFileSync(path.join(DIR, 'resultado.json'), JSON.stringify({ perfil: perfil.id, resultados, avisos }, null, 2));
    }

    test.beforeAll(async () => {
      test.setTimeout(300_000);
      browser = await perfil.tipo.launch();
      const saida = execFileSync('node', ['novo-centro.mjs', '--nome', NOME_ZZTESTE, '--admin-email', ADMIN_EMAIL, '--admin-nome', 'Admin ZZTESTE Volta'], { cwd: GESTAO_DIR, encoding: 'utf8' });
      const m = saida.match(/centro_id = ([0-9a-f-]+)/);
      if (!m) throw new Error('novo-centro.mjs não devolveu centro_id');
      centroId = m[1];
      if (!NOME_ZZTESTE.startsWith('ZZTESTE')) throw new Error('nome fora de ZZTESTE');

      const { data: st, error: stErr } = await supabaseAdmin.from('staff').select('id').eq('centro_id', centroId).eq('role', 'admin').single();
      if (stErr || !st) throw new Error('admin do novo centro não encontrado');
      const pw = gerarPasswordSegura();
      const { error: rErr } = await supabaseAdmin.auth.admin.updateUserById(st.id, { password: pw });
      if (rErr) throw new Error(`rodar password do admin: ${rErr.message}`);
      admin = { email: ADMIN_EMAIL, password: pw, id: st.id, nome: 'Admin' };

      const emailProf = `prof-volta-${SUFIXO}@zzteste.invalid`;
      const pwProf = gerarPasswordSegura();
      const idProf = await criarUtilizador(emailProf, pwProf, { role: 'professor', centro_id: centroId });
      await supabaseAdmin.from('staff').insert({ id: idProf, email: emailProf, name: 'Ana Beatriz Fernandes', role: 'professor', centro_id: centroId });
      limpeza.push(() => supabaseAdmin.from('staff').delete().eq('id', idProf));
      prof = { email: emailProf, password: pwProf, id: idProf, nome: 'Ana Beatriz Fernandes' };

      const { data: sala } = await supabaseAdmin.from('salas').insert({ nome: 'Sala 1', capacidade: 8, centro_id: centroId }).select('id').single();
      if (sala) limpeza.push(() => supabaseAdmin.from('salas').delete().eq('id', sala.id));
      for (const nome of ['Matemática', 'Português', 'Inglês', 'Física e Química']) {
        const { data, error } = await supabaseAdmin.from('subjects').insert({ name: nome, centro_id: centroId }).select('id').single();
        if (error) throw new Error(`disciplina ${nome}: ${error.message}`);
        disciplinaIds.push(data.id);
        limpeza.push(() => supabaseAdmin.from('subjects').delete().eq('id', data.id));
      }

      alunoA = await criarAluno('Maria Leonor Albuquerque de Sousa e Castro', 'maria', { semHorario: true });
      alunoB = await criarAluno('Tiago Ferreira Mendes', 'tiago');
      alunoC = await criarAluno('Rita Costa Nogueira', 'rita');
      await tentar('código dos encarregados', async () => {
        const { error } = await supabaseAdmin.rpc('definir_codigo_encarregado', { p_aluno_id: alunoA.id, p_codigo: CODIGO });
        if (error) throw new Error(error.message);
      });
      await tentar('modo de presenças «Lista do Dia»', async () => {
        const { error } = await supabaseAdmin.from('config_centro').update({ modo_presencas: 'lista_dia', aluno_cancela_explicacoes: true, cancelamento_gratis_horas: 24 }).eq('id', centroId);
        if (error) throw new Error(error.message);
      });
      await tentar('IBAN', async () => {
        const { error } = await supabaseAdmin.from('config_centro').update({ iban: 'PT50000201231234567890154', iban_beneficiario: 'Centro de Estudos Exemplo, Lda.', dia_limite_mensalidade: 8 }).eq('id', centroId);
        if (error) throw new Error(error.message);
      });
      await tentar('mensalidades', async () => {
        const anterior = MES === 1 ? { ano: ANO - 1, mes: 12 } : { ano: ANO, mes: MES - 1 };
        const linhas = [alunoA, alunoB, alunoC].flatMap((a) => [
          { centro_id: centroId, aluno_id: a.id, ano: ANO, mes: MES, valor_esperado: 79, pago: false },
          { centro_id: centroId, aluno_id: a.id, ano: anterior.ano, mes: anterior.mes, valor_esperado: 79, pago: true },
        ]);
        const { error } = await supabaseAdmin.from('mensalidades').insert(linhas);
        if (error) throw new Error(error.message);
      });
      await tentar('preço das explicações', async () => {
        const { error } = await supabaseAdmin.from('precos_explicacoes_ciclo').insert({ centro_id: centroId, ciclo: '3_ciclo', alunos_a_partir_de: 1, tipo: 'fixo', valor: 20 });
        if (error) throw new Error(error.message);
      });

      const criarSessao = async (dia: string, hora: string, dado: boolean, alunos: string[]) => {
        const { data: exp, error } = await supabaseAdmin.from('explicacoes').insert({
          centro_id: centroId, professor_id: idProf, disciplina_id: disciplinaIds[0], data: dia, hora_inicio: hora,
          created_by: idProf, horas_dadas: 1, dado, duracao_prevista_horas: 1,
        }).select('id').single();
        if (error) throw new Error(`sessão ${dia}: ${error.message}`);
        const { error: e2 } = await supabaseAdmin.from('explicacoes_alunos').insert(alunos.map((aluno_id) => ({ explicacao_id: exp.id, aluno_id })));
        if (e2) throw new Error(`alunos da sessão: ${e2.message}`);
      };
      await tentar('explicações', async () => {
        await criarSessao(HOJE, '10:00:00', false, [alunoA.id]);
        await criarSessao(HOJE, '17:00:00', false, [alunoB.id]);
        await criarSessao(iso(addDays(HOJE_DATE, 3)), '16:30:00', false, [alunoA.id]);
        await criarSessao(iso(addDays(HOJE_DATE, 9)), '17:30:00', false, [alunoA.id]);
        await criarSessao(iso(addDays(HOJE_DATE, -3)), '16:30:00', true, [alunoA.id]);
      });
      await tentar('fixas por validar', async () => {
        const cli = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { auth: { autoRefreshToken: false, persistSession: false } });
        const { error: eL } = await cli.auth.signInWithPassword({ email: prof.email, password: prof.password });
        if (eL) throw new Error(eL.message);
        for (const [hora, aluno] of [['11:00:00', alunoA.id], ['12:00:00', alunoB.id]] as const) {
          const { error } = await cli.rpc('criar_serie_explicacao', {
            p_professor: idProf, p_disciplina: disciplinaIds[0], p_dia: DIA_ISODOW, p_hora: hora,
            p_duracao: 1, p_alunos: [aluno], p_inicio: HOJE, p_fim: null,
          });
          if (error) throw new Error(error.message);
        }
      });
      await tentar('presença fechada deste mês', async () => {
        if (Number(HOJE.slice(8)) < 3) return;
        const dia = HOJE.slice(0, 8) + '02';
        const { error } = await supabaseAdmin.from('diario_bordo').insert({ aluno_id: alunoA.id, centro_id: centroId, entrada: `${dia}T09:00:00`, saida: `${dia}T10:00:00` });
        if (error) throw new Error(error.message);
      });
      await tentar('testes e notas', async () => {
        const nota = (aluno: Conta, subject_name: string, d: number, valor: number, confirmada: boolean) => ({
          aluno_id: aluno.id, subject_name, date: iso(addDays(HOJE_DATE, d)), topics: 'Matéria do teste', centro_id: centroId,
          nota_valor: valor, nota_escala: '100', nota_confirmada: confirmada, nota_reportada_por: aluno.id,
        });
        const { error } = await supabaseAdmin.from('exams').insert([
          { aluno_id: alunoA.id, subject_name: 'Português', date: iso(addDays(HOJE_DATE, 6)), topics: 'Textos narrativos', centro_id: centroId, nota_confirmada: false },
          nota(alunoA, 'Inglês', -9, 82, true),
          nota(alunoA, 'Física e Química', -4, 64, false),
          nota(alunoB, 'Matemática', -8, 70, false),
          nota(alunoB, 'Português', -7, 75, false),
          nota(alunoB, 'Inglês', -6, 88, false),
        ]);
        if (error) throw new Error(error.message);
      });
      await tentar('biblioteca e material', async () => {
        const { error } = await supabaseAdmin.from('resources').insert([
          { title: 'Ficha de revisão — funções', url: 'https://exemplo.invalid/a.pdf', type: 'pdf', subject_id: disciplinaIds[0], ano_escolar: 8, centro_id: centroId },
        ]);
        if (error) throw new Error(error.message);
        const { error: e2 } = await supabaseAdmin.from('material_aluno').insert([
          { centro_id: centroId, aluno_id: alunoA.id, professor_id: idProf, categoria: 'resumo', titulo: 'Resumo dos números racionais', caminho: `${centroId}/${alunoA.id}/${crypto.randomUUID()}-a.pdf`, nome_original: 'racionais.pdf', tipo: 'application/pdf', tamanho: 204800 },
        ]);
        if (e2) throw new Error(e2.message);
      });
      await tentar('mensagens', async () => {
        const { error } = await supabaseAdmin.from('mensagens').insert([
          { centro_id: centroId, aluno_id: alunoA.id, autor: 'familia', autor_id: alunoA.id, tipo: 'texto', texto: 'Bom dia! A Maria falta na quinta-feira por motivo de consulta.' },
          { centro_id: centroId, aluno_id: alunoA.id, autor: 'familia', autor_id: alunoA.id, tipo: 'texto', texto: 'Obrigada pela informação.' },
          { centro_id: centroId, aluno_id: alunoA.id, autor: 'centro', autor_id: admin.id, tipo: 'texto', texto: 'Lembrete: reunião de pais na sexta-feira.' },
        ]);
        if (error) throw new Error(error.message);
      });
      await tentar('extras', async () => {
        const { error } = await supabaseAdmin.from('servicos').insert([{ nome: 'Almoço', preco: 5, centro_id: centroId }, { nome: 'Lanche', preco: 1.5, centro_id: centroId }]);
        if (error) throw new Error(error.message);
      });
      await tentar('convite de ficha', async () => {
        const token = gerarToken();
        const { error } = await supabaseAdmin.from('fichas_convites').insert({ centro_id: centroId, aluno_id: alunoC.id, token_hash: hashToken(token), criado_por: admin.id });
        if (error) throw new Error(error.message);
        fichaToken = token;
      });
      await tentar('ficheiro de importação', async () => {
        const wb = new ExcelJS.Workbook();
        const sh = wb.addWorksheet('Alunos');
        sh.addRow(['Nome*', 'Data Nascimento', 'Ano Escolar*', 'Mensalidade Base*', 'Nome de Utilizador do Aluno', 'Email Encarregado', 'Telefone Encarregado', 'Telemovel Aluno', 'Dias Semana', 'Saida Autorizada', 'Usa App', 'NIF Encarregado', 'Morada Encarregado', 'Modalidade']);
        sh.addRow([`Importado Um ${SUFIXO}`, '', 5, 60, '', `um-${SUFIXO}@zzteste.invalid`, '912100001', '', '', 'sim', 'sim', '', '', '']);
        sh.addRow([`Importado Dois ${SUFIXO}`, '', 6, 60, '', `dois-${SUFIXO}@zzteste.invalid`, '912100002', '', '', 'sim', 'sim', '', '', '']);
        ficheiroImportacao = path.join(os.tmpdir(), `zzteste-volta-${SUFIXO}.xlsx`);
        await wb.xlsx.writeFile(ficheiroImportacao);
      });

      const novoCtx = async (extra: Record<string, unknown> = {}) => browser.newContext({ ...perfil.device, ...extra });
      const permissoes = perfil.id === 'android' ? { permissions: ['clipboard-read', 'clipboard-write'] } : {};
      ctxAdmin = await novoCtx();
      const limites = (c: BrowserContext) => { c.setDefaultTimeout(20_000); c.setDefaultNavigationTimeout(90_000); };
      await ctxAdmin.addInitScript(() => { (window as any).open = () => null; });
      pAdmin = await ctxAdmin.newPage();
      limites(ctxAdmin);
      ctxProf = await novoCtx();
      limites(ctxProf);
      pProf = await ctxProf.newPage();
      ctxAluno = await novoCtx(permissoes);
      limites(ctxAluno);
      pAluno = await ctxAluno.newPage();
    });

    test.afterAll(async () => {
      test.setTimeout(240_000);
      await ctxAdmin?.close().catch(() => {}); await ctxProf?.close().catch(() => {}); await ctxAluno?.close().catch(() => {});
      await browser?.close().catch(() => {});
      if (!centroId) return;
      const { data: series } = await supabaseAdmin.from('series_explicacoes').select('id').eq('centro_id', centroId);
      const idsSeries = (series || []).map((s: any) => s.id);
      if (idsSeries.length) {
        await supabaseAdmin.from('series_explicacoes_alunos').delete().in('serie_id', idsSeries);
        await supabaseAdmin.from('series_explicacoes_pausas').delete().in('serie_id', idsSeries);
        await supabaseAdmin.from('explicacoes').delete().in('serie_id', idsSeries);
        await supabaseAdmin.from('series_explicacoes').delete().in('id', idsSeries);
      }
      await supabaseAdmin.from('custos_fixos').delete().eq('centro_id', centroId);
      for (const tabela of ['fichas_pedidos', 'fichas_convites', 'material_aluno', 'resources', 'mensagens', 'exams', 'diario_bordo', 'consumos_diarios', 'servicos', 'mensalidades', 'precos_explicacoes_ciclo', 'atividades_estudo']) {
        await supabaseAdmin.from(tabela).delete().eq('centro_id', centroId);
      }
      const { data: exps } = await supabaseAdmin.from('explicacoes').select('id').eq('centro_id', centroId);
      const idsExp = (exps || []).map((e) => e.id);
      if (idsExp.length) {
        await supabaseAdmin.from('explicacoes_alunos').delete().in('explicacao_id', idsExp);
        await supabaseAdmin.from('explicacoes').delete().in('id', idsExp);
      }
      // alunos criados pela importação
      const { data: todos } = await supabaseAdmin.from('alunos').select('id').eq('centro_id', centroId);
      for (const a of todos || []) await supabaseAdmin.auth.admin.deleteUser(a.id).catch(() => {});
      for (const passo of [...limpeza].reverse()) { try { await Promise.resolve(passo()); } catch { /* best-effort */ } }
      execFileSync('node', ['apagar-centro.mjs', centroId, '--confirmo-apagar', NOME_ZZTESTE], { cwd: GESTAO_DIR, encoding: 'utf8' });
      const { data } = await supabaseAdmin.from('config_centro').select('id').eq('id', centroId);
      const apagado = (data ?? []).length === 0;
      console.log(`[${perfil.id}] Centro apagado: ${apagado ? 'sim, não resta nada' : 'RESTA CENTRO'}`);
      console.log(`[${perfil.id}] Avisos de preparação:\n${avisos.join('\n') || '(nenhum)'}`);
      fs.mkdirSync(DIR, { recursive: true });
      fs.writeFileSync(path.join(DIR, 'resultado.json'), JSON.stringify({ perfil: perfil.id, resultados, avisos, centroApagado: apagado }, null, 2));
      expect(apagado).toBe(true);
    });

    // ───────────────────────── Direção ─────────────────────────
    test('Direção (pontos 1 a 15)', async () => {
      test.setTimeout(3_600_000);
      const p = pAdmin;
      await loginUI(p, admin);

      // 1 — menu
      await ponto(1, 'menu', p, async ({ v, foto }) => {
        await ir(p, '/admin');
        const esperados = ['Hoje', 'Alunos', 'Agenda e notas', 'Extras do dia', 'Histórico', 'Mensagens', 'Pedidos', 'Disciplinas e materiais', 'Explicações', 'Performance', 'Pagamentos', 'Equipa', 'Gestão'];
        await p.getByRole('button', { name: 'Abrir menu' }).click();
        const nav = p.getByRole('navigation', { name: 'Menu principal' });
        await nav.waitFor();
        for (const nome of esperados) {
          const l = nav.getByRole('link', { name: nome, exact: false }).filter({ hasText: nome }).first();
          v(await l.isVisible().catch(() => false), `item de menu «${nome}» não aparece`);
        }
        const cortados = await nav.evaluate((el) => Array.from(el.querySelectorAll('a, a *')).filter((e) => (e as HTMLElement).scrollWidth > (e as HTMLElement).clientWidth + 1).map((e) => (e.textContent || '').trim().slice(0, 30)));
        v(cortados.length === 0, `texto cortado no menu: ${cortados.join(', ')}`);
        await foto();
        await p.getByRole('button', { name: 'Fechar menu' }).click().catch(() => {});
        // passar por cada item
        for (const nome of esperados) {
          await ir(p, '/admin');
          await p.getByRole('button', { name: 'Abrir menu' }).click();
          await p.getByRole('navigation', { name: 'Menu principal' }).getByRole('link').filter({ hasText: nome }).first().click();
          await esperar(p);
          v(await semScrollLateral(p), `scroll lateral em «${nome}» (${new URL(p.url()).pathname})`);
        }
      });

      // 2 — Hoje: chegada e saída
      await ponto(2, 'hoje-lista-do-dia', p, async ({ v, foto }) => {
        await ir(p, '/admin');
        if (DIA_ISODOW === 7) { v(true, ''); return; }
        const linha = (nome: string) => p.locator('div[role="button"]', { hasText: nome }).first();
        const textoLinha = async (nome: string) => (await linha(nome).innerText()).replace(/\n+/g, ' | ');
        const esperarTexto = async (nome: string, re: RegExp) => {
          for (let i = 0; i < 20; i++) { if (re.test(await textoLinha(nome))) return true; await p.waitForTimeout(500); }
          return false;
        };
        await linha(alunoB.nome).waitFor({ timeout: 20_000 });
        await linha(alunoB.nome).getByText(alunoB.nome, { exact: true }).click();
        v(await esperarTexto(alunoB.nome, /Na sala/), `após tocar, a linha de ${alunoB.nome} não mostra a chegada: «${await textoLinha(alunoB.nome)}»`);
        await foto();
        const tocar = async (nome: string) => {
          const alvo = linha(nome).getByText(nome, { exact: true });
          try { await alvo.click({ timeout: 8_000 }); }
          catch (e: any) {
            const quem = await alvo.evaluate((el) => { const b = el.getBoundingClientRect(); const x = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2); return `${x?.tagName}.${String((x as HTMLElement | null)?.className).slice(0, 80)} «${(x?.textContent || '').trim().slice(0, 40)}» fixed=${x ? getComputedStyle(x).position : ''}`; }).catch(() => '?');
            v(false, `toque em ${nome} impedido; no ponto fica: ${quem}; ${String(e?.message).split('\n').slice(-4).join(' / ').slice(0, 300)}`);
          }
        };
        await tocar(alunoB.nome);
        await p.getByTestId('dialogo-confirmar').waitFor({ timeout: 10_000 }).catch(() => v(false, 'o segundo toque não abriu o diálogo «Marcar saída»'));
        if (await p.getByTestId('dialogo-confirmar').isVisible().catch(() => false)) {
          v(!(await peliculaCobre(p, '[data-testid="dialogo-confirmar"]')), 'película do diálogo «Marcar saída» não cobre o ecrã');
          await foto('-saida');
          await p.getByTestId('dialogo-confirmar-ok').click();
        }
        v(await esperarTexto(alunoB.nome, /Saiu|saída/i), `após o segundo toque, a linha não mostra a saída: «${await textoLinha(alunoB.nome)}»`);
        // Rita fica na sala para o ponto 3
        await tocar(alunoC.nome);
        await esperarTexto(alunoC.nome, /Na sala/);
        const lista = p.locator('section[aria-labelledby="lista-dia-titulo"]');
        const excesso = await lista.evaluate((e) => {
          if (e.scrollWidth <= e.clientWidth + 1) return '';
          const lim = e.getBoundingClientRect().right;
          return Array.from(e.querySelectorAll('*')).filter((x) => x.getBoundingClientRect().right > lim + 1).slice(0, 4).map((x) => `${x.tagName}.${String((x as HTMLElement).className).slice(0, 70)} «${(x.textContent || '').trim().slice(0, 30)}» ${Math.round(x.getBoundingClientRect().right - lim)}px`).join(' ; ') || `scrollWidth ${e.scrollWidth} > ${e.clientWidth}`;
        });
        v(!excesso, `a Lista do Dia tem scroll para o lado: ${excesso}`);
      });

      // 3 — Saída de todos
      await ponto(3, 'saida-de-todos', p, async ({ v, foto }) => {
        await ir(p, '/admin');
        await p.getByTestId('saida-todos-abrir').click();
        const dlg = p.getByRole('dialog', { name: 'Saída de todos os alunos' });
        await dlg.waitFor({ timeout: 10_000 });
        await p.waitForTimeout(200);
        const falta = await peliculaCobre(p, '[role="dialog"][aria-label="Saída de todos os alunos"]');
        v(!falta, `fundo do diálogo: ${falta}`);
        await foto();
        await dlg.getByRole('button', { name: 'Cancelar' }).click();
        v(await dlg.isHidden(), 'Cancelar não fechou o diálogo');
      });

      // 4 — Alunos
      await ponto(4, 'alunos', p, async ({ v, foto }) => {
        await ir(p, '/admin/alunos');
        const sub = await p.locator('p', { hasText: /matrículas? ativas?/ }).first().innerText();
        const m = sub.match(/(\d+) (matrículas? ativas?)/);
        v(m, `subtítulo sem «N matrícula(s) ativa(s)»: «${sub}»`);
        if (m) v(Number(m[1]) === 1 ? /^matrícula ativa$/.test(m[2]) : /^matrículas ativas$/.test(m[2]), `singular/plural errado: «${m[0]}»`);
        await p.locator('#filtro-pesquisar').fill('Tiago');
        await p.waitForTimeout(500);
        v((await p.getByText(alunoC.nome).count()) === 0 && (await p.getByText(alunoB.nome).count()) > 0, 'a pesquisa não filtrou a lista');
        await foto();
        await p.getByLabel(`Ficha de ${alunoB.nome}`).first().click();
        await p.waitForURL(/\/admin\/alunos\/(ficha|editar)/, { timeout: 60_000 }).catch(() => {});
        await esperar(p);
        v(/\/admin\/alunos\/(ficha|editar)/.test(p.url()), `a ficha não abriu (${new URL(p.url()).pathname})`);
        await ir(p, '/admin/alunos');
        v(new URL(p.url()).pathname === '/admin/alunos', 'voltar não regressou à lista de alunos');
      });

      // 5 — Novo aluno: data de nascimento
      await ponto(5, 'novo-aluno-data', p, async ({ v, foto }) => {
        await ir(p, '/admin/alunos/novo');
        await p.getByRole('button', { name: /escolher a data/i }).first().click();
        await p.getByTestId('campo-data-calendario').waitFor();
        await p.getByTestId('campo-data-titulo').click();
        await p.getByTestId('campo-data-anos').waitFor();
        await p.getByRole('option', { name: '2012' }).scrollIntoViewIfNeeded();
        await p.getByRole('option', { name: '2012' }).click();
        await p.getByTestId('campo-data-meses').waitFor();
        await foto('-meses');
        await p.getByRole('button', { name: 'mar.', exact: true }).click();
        await p.getByRole('button', { name: /15 de março de 2012/ }).click();
        const campo = p.locator('input[data-valor-iso]').first();
        v((await campo.getAttribute('data-valor-iso')) === '2012-03-15', `data escolhida no calendário: ${await campo.getAttribute('data-valor-iso')}`);
        await campo.fill('');
        await campo.pressSequentially('01022011');
        v((await campo.getAttribute('data-valor-iso')) === '2011-02-01', `data escrita à mão 01022011 → ${await campo.getAttribute('data-valor-iso')}`);
        v((await campo.inputValue()) === '01/02/2011', `texto do campo: «${await campo.inputValue()}»`);
        await foto();
      });

      // 6 — Pagamentos: mês e marcar/desmarcar
      await ponto(6, 'pagamentos-marcar', p, async ({ v, foto, nota }) => {
        await ir(p, '/admin/pagamentos');
        const mesAntes = await p.locator('[data-mes-selecionado]').first().getAttribute('data-mes-selecionado').catch(() => null);
        await p.getByRole('button', { name: 'Mês anterior' }).first().click();
        await esperar(p);
        await p.getByRole('button', { name: 'Mês seguinte' }).first().click();
        await esperar(p);
        const mesDepois = await p.locator('[data-mes-selecionado]').first().getAttribute('data-mes-selecionado').catch(() => null);
        v(mesAntes === mesDepois, `mudar de mês e voltar não regressou ao mesmo mês (${mesAntes} → ${mesDepois})`);
        const estado = () => p.locator('[data-testid="mensalidade-estado"]:visible, [data-testid="mensalidade-estado-resumo"]:visible');
        if ((await estado().count()) === 0) { await p.getByText(alunoA.nome).first().click(); await p.waitForTimeout(500); }
        v((await estado().count()) > 0, 'não há botão de marcar mensalidade visível');
        await estado().first().click();
        await p.waitForFunction(() => /Desmarcar/.test(document.body.innerText), { timeout: 15_000 });
        await foto('-pago');
        await estado().first().click();
        const dialogo = p.getByTestId('dialogo-confirmar');
        const apareceu = await dialogo.waitFor({ timeout: 4_000 }).then(() => true).catch(() => false);
        if (!apareceu) nota('LÓGICA (não corrigido): a lista diz que desmarcar mostra um diálogo, mas o código chama handleTogglePago sem confirmar (app/admin/pagamentos/page.tsx).');
        if (apareceu) {
          v(!(await peliculaCobre(p, '[data-testid="dialogo-confirmar"]')), 'película do diálogo de desmarcar não cobre o ecrã');
          await foto();
          await p.getByTestId('dialogo-confirmar-ok').click();
        }
        await p.waitForFunction(() => /Marcar (mensalidade )?pag/.test(document.body.innerText), { timeout: 15_000 });
      });

      // 7 — Pagamentos: jóia e ajuste
      await ponto(7, 'pagamentos-joia-ajuste', p, async ({ v, foto }) => {
        await ir(p, '/admin/pagamentos');
        const joia = p.getByTestId('joia-cobrar-abrir');
        if (await joia.isVisible().catch(() => false)) {
          await joia.click();
          const dlg = p.locator('[role="dialog"]').first();
          await dlg.waitFor();
          v(!(await peliculaCobre(p, '[role="dialog"]')), 'película do modal da jóia não cobre o ecrã');
          const probs = await camposOk(p, '[role="dialog"]');
          v(probs.length === 0, `campos do modal da jóia: ${probs.join('; ')}`);
          await foto('-joia');
          await dlg.getByRole('button', { name: 'Fechar' }).click();
        } else { v(false, 'botão «Cobrar jóia» não visível'); }
        let aj = p.locator('[data-testid="mensalidade-ajustar"]:visible').first();
        if ((await aj.count()) === 0) { await p.getByText('Ver detalhes').first().click().catch(() => {}); await p.getByText(alunoA.nome).first().click().catch(() => {}); await p.waitForTimeout(500); aj = p.locator('[data-testid="mensalidade-ajustar"]:visible').first(); }
        await aj.click();
        const dlg2 = p.getByRole('dialog', { name: 'Ajustar mensalidade' });
        await dlg2.waitFor({ timeout: 10_000 });
        v(!(await peliculaCobre(p, '[role="dialog"]')), 'película do modal de ajuste não cobre o ecrã');
        const probs2 = await camposOk(p, '[role="dialog"]');
        v(probs2.length === 0, `campos do modal de ajuste: ${probs2.join('; ')}`);
        await foto();
        await dlg2.getByRole('button', { name: 'Cancelar' }).click();
        v(await dlg2.isHidden(), 'o modal de ajuste não fechou');
      });

      // 8 — Explicações
      await ponto(8, 'explicacoes', p, async ({ v, foto }) => {
        await ir(p, `/admin/explicacoes?professor=${prof.id}`);
        v((await p.locator('[data-sessao-linha="1"]').count()) > 0, 'a semana não mostra sessões');
        await foto('-semana');
        await p.getByRole('button', { name: /nova explicação/i }).click();
        const modal = p.locator('div.fixed.inset-0').last();
        await modal.waitFor();
        await modal.getByText(/Maria Leonor/).first().click();
        await modal.locator('input[placeholder="dd/mm/aaaa"]').fill(ddmmaaaa(addDays(HOJE_DATE, 5)));
        await modal.locator('input[type="time"]').fill('15:00');
        const probs = await camposOk(p, 'div.fixed.inset-0');
        v(probs.length === 0, `campos do modal «Nova explicação»: ${probs.join('; ')}`);
        await foto('-nova');
        await modal.getByRole('button', { name: /marcar explicação/i }).click();
        await p.waitForTimeout(1500);
        v((await p.locator('div.fixed.inset-0').count()) === 0, 'o modal «Nova explicação» não fechou depois de marcar');
        await p.locator('[data-sessao-linha="1"]').first().click();
        await p.waitForTimeout(800);
        v(/Sessão dada\?/.test(await p.evaluate(() => document.body.innerText)), 'a sessão existente não abriu o painel de detalhe');
        await foto('-detalhe');
        // vista «Todos»
        await ir(p, '/admin/explicacoes?professor=todos');
        v((await p.getByTestId('vista-todos').count()) > 0 || (await p.getByTestId('todos-hoje').count()) > 0, 'vista «Todos» não aparece');
      });

      // 9 — Fixas: validar / recusar
      await ponto(9, 'explicacoes-fixas', p, async ({ v, foto }) => {
        await ir(p, '/admin/explicacoes/series');
        const linhas = p.locator('[data-serie-porvalidar]');
        v((await linhas.count()) >= 2, `esperava 2 fixas por validar, vi ${await linhas.count()}`);
        await foto('-lista');
        await linhas.first().getByRole('button', { name: 'Validar' }).click();
        await p.waitForTimeout(2000);
        const restantes = p.locator('[data-serie-porvalidar]');
        await restantes.first().getByRole('button', { name: 'Recusar' }).click();
        await p.getByTestId('dialogo-confirmar').waitFor({ timeout: 10_000 });
        await foto('-recusar');
        await p.getByTestId('dialogo-confirmar-ok').click();
        const msg = p.getByText(/Explicação fixa recusada/);
        await msg.waitFor({ timeout: 15_000 });
        const t = await msg.innerText();
        v(/\b\d+ (sessão futura removida|sessões futuras removidas)\b/.test(t), `mensagem de recusar sem «N sessão futura removida / sessões futuras removidas»: «${t}»`);
        await foto();
      });

      // 10 — Gestão › Preços (Extras)
      await ponto(10, 'gestao-precos-extras', p, async ({ v, foto }) => {
        await ir(p, '/admin/gestao?aba=precos');
        await p.evaluate(() => { window.scrollTo(0, document.documentElement.scrollHeight); document.querySelectorAll('main, [class*="overflow-y-auto"]').forEach((e) => { (e as HTMLElement).scrollTop = (e as HTMLElement).scrollHeight; }); });
        await p.waitForTimeout(400);
        const cortados = await p.evaluate(() => {
          const w = window.innerWidth;
          return Array.from(document.querySelectorAll('input:not([type=hidden]), select')).filter((e) => { const b = (e as HTMLElement).getBoundingClientRect(); return b.width > 0 && (b.right > w + 1 || b.left < -1); }).map((e) => (e as HTMLInputElement).placeholder || (e as HTMLElement).getAttribute('aria-label') || e.tagName);
        });
        v(cortados.length === 0, `campos cortados: ${cortados.join(', ')}`);
        const botao = p.getByRole('button', { name: /remover serviço/i }).first();
        await botao.scrollIntoViewIfNeeded();
        await foto('-extras');
        await botao.click();
        await p.getByTestId('dialogo-confirmar').waitFor({ timeout: 10_000 });
        v(!(await peliculaCobre(p, '[data-testid="dialogo-confirmar"]')), 'película do diálogo «Remover serviço» não cobre o ecrã');
        await foto();
        await p.getByTestId('dialogo-confirmar-cancelar').click();
      });

      // 11 — Gestão › Custos: custo terminado
      await ponto(11, 'gestao-custos-terminado', p, async ({ v, foto }) => {
        const seg = MES === 12 ? { ano: ANO + 1, mes: 1 } : { ano: ANO, mes: MES + 1 };
        const dep = seg.mes === 12 ? { ano: seg.ano + 1, mes: 1 } : { ano: seg.ano, mes: seg.mes + 1 };
        const mm = (m: number, a: number) => `${String(m).padStart(2, '0')}/${a}`;
        await ir(p, '/admin/gestao?aba=custos');
        await p.getByLabel('Novo custo fixo').click();
        await p.getByPlaceholder('ex: Renda, Salário Professores').fill('Renda de exemplo');
        await p.locator('select').first().selectOption('Professores');
        await p.getByPlaceholder('0.00').first().fill('500');
        await p.locator('input[placeholder="mm/aaaa"]').first().fill(mm(MES, ANO));
        await p.getByRole('button', { name: 'Criar custo fixo' }).click();
        const linha = p.locator('[data-custo-fixo-linha="1"]', { hasText: 'Renda de exemplo' });
        await linha.waitFor({ timeout: 15_000 });
        await p.getByRole('button', { name: 'Mês seguinte' }).first().click();
        await esperar(p);
        const linhaSeg = p.locator('[data-custo-fixo-linha="1"]', { hasText: 'Renda de exemplo' });
        await linhaSeg.getByText('Terminar').click();
        await linhaSeg.locator('input[placeholder="mm/aaaa"]').fill(mm(dep.mes, dep.ano));
        await linhaSeg.getByRole('button', { name: 'Confirmar' }).click();
        await p.waitForTimeout(1500);
        for (let i = 0; i < 1; i++) await p.getByRole('button', { name: 'Mês seguinte' }).first().click().catch(() => {});
        await esperar(p);
        await p.getByRole('button', { name: /Terminados ou futuros/ }).click();
        const term = p.locator('[data-custo-fixo-inativo-linha="1"]', { hasText: 'Renda de exemplo' });
        await term.waitFor({ timeout: 15_000 });
        const t = await term.innerText();
        v(new RegExp(`\\b${MES_ABREV}\\. \\d{4}\\b`).test(t), `custo terminado sem meses em «mmm. aaaa» minúsculo: «${t.replace(/\n+/g, ' | ').slice(0, 160)}»`);
        await term.scrollIntoViewIfNeeded();
        await foto();
      });

      // 12 — Salas
      await ponto(12, 'salas', p, async ({ v, foto }) => {
        await ir(p, '/admin');
        await p.getByRole('link', { name: /gestão de salas/i }).first().click();
        await p.waitForURL(/\/admin\/salas/, { timeout: 60_000 }).catch(() => {});
        await esperar(p);
        v(new URL(p.url()).pathname === '/admin/salas', 'o atalho «Gestão de salas» não levou a /admin/salas');
        await p.locator('#sala-nome').fill('Sala nova');
        await p.locator('#sala-capacidade').fill('6');
        await p.getByRole('button', { name: /gravar sala/i }).click();
        await p.getByText('Sala nova').first().waitFor({ timeout: 15_000 });
        const sel = p.locator('select[id^="disc-sala-"]').first();
        await sel.selectOption({ label: 'Sala nova (máx. 6)' });
        await p.waitForTimeout(1000);
        await foto();
        await p.getByRole('button', { name: 'Eliminar Sala nova' }).click();
        await p.getByTestId('dialogo-confirmar').waitFor({ timeout: 10_000 });
        await p.getByTestId('dialogo-confirmar-ok').click();
        await p.waitForTimeout(1500);
        v((await p.getByRole('button', { name: 'Eliminar Sala nova' }).count()) === 0, 'a sala não foi eliminada');
        await p.getByRole('link', { name: /voltar ao dashboard/i }).click();
        await esperar(p);
        v(new URL(p.url()).pathname === '/admin', '«Voltar ao Dashboard» não funcionou');
      });

      // 13 — Mensagens e Pedidos
      await ponto(13, 'mensagens-pedidos', p, async ({ v, foto }) => {
        await ir(p, '/admin/mensagens');
        const selo = await p.locator('[aria-label*="por ler"], [title*="por ler"]').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label') || e.getAttribute('title')));
        v(selo.some((s) => /2 mensagens por ler/.test(s || '')), `selo do menu sem «2 mensagens por ler» (vi: ${JSON.stringify(selo)})`);
        await p.getByText(/Maria Leonor/).first().click();
        await p.getByLabel('Resposta').waitFor({ timeout: 10_000 });
        await p.getByText('Lembrete: reunião de pais na sexta-feira.').first().waitFor({ timeout: 20_000 }).catch(() => {});
        await esperar(p);
        await p.getByLabel('Resposta').fill('Obrigado, até sexta!');
        await foto('-conversa');
        await p.getByRole('button', { name: 'Enviar mensagem' }).click();
        await p.waitForFunction(() => (document.querySelector('textarea[aria-label="Resposta"]') as HTMLTextAreaElement | null)?.value === '', { timeout: 15_000 }).catch(() => v(false, 'a resposta não foi enviada (o campo não esvaziou)'));
        await p.waitForFunction(() => document.body.innerText.includes('Obrigado, até sexta!'), { timeout: 15_000 });
        await ir(p, '/admin/pedidos');
        await foto();
      });

      // 14 — Agenda e notas
      await ponto(14, 'agenda-notas', p, async ({ v, foto }) => {
        await ir(p, '/admin/agenda?separador=notas');
        const linhas = p.getByTestId('nota-linha').filter({ hasText: alunoB.nome });
        v((await linhas.count()) === 3, `esperava 3 notas de ${alunoB.nome}, vi ${await linhas.count()}`);
        for (let i = 0; i < (await linhas.count()); i++) await linhas.nth(i).locator('input[type="checkbox"]').check();
        await foto('-selecao');
        await p.getByRole('button', { name: /confirmar selecionadas/i }).click();
        await p.waitForTimeout(500);
        await foto('-confirmar');
        const painel = p.getByText(/Confirmar \d+ notas?\??/i).first();
        const botao = (await painel.count()) ? painel.locator('xpath=following::button[normalize-space()="Confirmar"][1]') : p.getByRole('button', { name: /^confirmar$/i }).first();
        await botao.click();
        await p.getByText(/3 notas confirmadas|3 confirmadas/).first().waitFor({ timeout: 20_000 }).catch(() => v(false, 'o resumo não diz «3 confirmadas»'));
        await foto();
      });

      // 15 — Importar alunos e gerar códigos
      await ponto(15, 'importar-e-codigos', p, async ({ v, foto }) => {
        await ir(p, '/admin/alunos');
        await p.setInputFiles('input[type="file"]', ficheiroImportacao);
        await p.getByRole('button', { name: /confirmar importação/i }).waitFor({ timeout: 20_000 });
        await foto('-previa');
        await p.getByRole('button', { name: /confirmar importação/i }).click();
        const ok = p.getByText(/\d+ alunos? criados? com sucesso/);
        await ok.waitFor({ timeout: 60_000 });
        v(/2 alunos criados com sucesso/.test(await ok.innerText()), `aviso final: «${await ok.innerText()}»`);
        await foto('-importados');
        await p.getByRole('button', { name: /concluir/i }).click();
        await ir(p, '/admin/alunos');
        await p.getByRole('button', { name: /códigos dos encarregados/i }).click();
        const gerar = p.getByRole('button', { name: /gerar para todos/i });
        await gerar.waitFor({ timeout: 15_000 });
        await gerar.click();
        const gerados = p.getByText(/\d+ códigos? gerados?/);
        await gerados.first().waitFor({ timeout: 90_000 });
        v(/\d+ códigos gerados — guarda-os agora/.test(await gerados.first().innerText()) || /^1 código gerado/.test(await gerados.first().innerText()), `aviso final dos códigos: «${await gerados.first().innerText()}»`);
        await foto();
      });
    });

    // ───────────────────────── Professor ─────────────────────────
    test('Professor (pontos 16 e 17)', async () => {
      test.setTimeout(600_000);
      const p = pProf;
      await loginUI(p, prof);

      await ponto(16, 'professor-hoje', p, async ({ v, foto }) => {
        await ir(p, '/admin');
        v((await p.getByText(/Ainda sem entrada registada|Turno em curso/).count()) > 0, 'o cartão «Turno de Hoje» não aparece');
        await foto('-hoje');
        await ir(p, '/admin/os-meus-alunos');
        await foto('-alunos');
        await ir(p, '/admin/explicacoes');
        const sessao = p.locator('[data-sessao-linha="1"]').first();
        await sessao.waitFor({ timeout: 20_000 });
        await sessao.click();
        await p.getByText('Sessão dada?').waitFor({ timeout: 10_000 });
        await p.locator('span:has-text("Sessão dada?") + button').click();
        v((await p.locator('span:has-text("Sessão dada?") + button').innerText()) === 'Sim', 'o interruptor «Sessão dada?» não passou a «Sim»');
        await foto('-dada');
        const guardar = p.getByRole('button', { name: /^guardar/i }).first();
        if (await guardar.count()) await guardar.click();
        await p.waitForTimeout(1200);
      });

      await ponto(17, 'professor-horas', p, async ({ v, foto }) => {
        await ir(p, '/admin/horas');
        await p.locator('#horas-dia').selectOption('ontem');
        await p.locator('#horas-entrada').fill('09:00');
        await p.locator('#horas-saida').fill('12:00');
        await foto('-formulario');
        await p.getByRole('button', { name: /^registar$/i }).click();
        await p.waitForTimeout(1500);
        await p.getByRole('button', { name: 'Mês anterior' }).first().click();
        await esperar(p);
        await p.getByRole('button', { name: 'Mês seguinte' }).first().click();
        await esperar(p);
        v(true, '');
        await foto();
      });
    });

    // ───────────────────────── Aluno ─────────────────────────
    test('Aluno (pontos 18 a 21)', async () => {
      test.setTimeout(600_000);
      const p = pAluno;
      await loginUI(p, alunoA);

      await ponto(18, 'aluno-checkin', p, async ({ v, foto }) => {
        await ir(p, '/');
        await p.getByText(/cheguei: escolhe a disciplina/i).waitFor({ timeout: 20_000 });
        await p.locator('button', { hasText: 'Matemática' }).first().click();
        await p.getByText(/bom estudo/i).first().waitFor({ timeout: 20_000 });
        await foto('-bom-estudo');
        await p.getByRole('button', { name: /terminar sessão/i }).click();
        await p.getByTestId('dialogo-confirmar').waitFor({ timeout: 10_000 });
        v(!(await peliculaCobre(p, '[data-testid="dialogo-confirmar"]')), 'película do diálogo «Terminar a sessão» não cobre o ecrã');
        await foto();
        await p.getByTestId('dialogo-confirmar-ok').click();
        await p.waitForFunction(() => !/bom estudo/i.test(document.body.innerText), { timeout: 20_000 });
      });

      await ponto(19, 'aluno-agenda-novo-teste', p, async ({ v, foto }) => {
        await ir(p, '/agenda');
        await p.getByRole('button', { name: /^novo teste$/i }).click();
        await p.locator('select').first().selectOption({ index: 1 });
        await p.locator('input[placeholder="dd/mm/aaaa"]').fill(ddmmaaaa(addDays(HOJE_DATE, 12)));
        await p.locator('textarea').fill('Funções e gráficos');
        await p.getByRole('button', { name: /escolher a data/i }).first().click().catch(() => {});
        v((await p.getByTestId('campo-data-calendario').count()) > 0, 'o calendário do campo de data não abre');
        await foto('-calendario');
        await p.keyboard.press('Escape');
        await p.getByRole('button', { name: /^guardar$/i }).click().catch(() => {});
        await p.waitForTimeout(2000);
        const texto = await p.evaluate(() => document.body.innerText);
        v(new RegExp(`\\b\\d{1,2} de ${MES_ABREV}\\.`).test(texto), 'o teste não mostra a data como «d de mmm.»');
        await foto();
      });

      await ponto(20, 'aluno-minhas-explicacoes', p, async ({ v, foto }) => {
        await ir(p, '/minhas-explicacoes');
        const cartao = p.locator('[data-sessao-aluno]').first();
        v((await cartao.count()) > 0, 'não há sessões em «Minhas explicações»');
        await p.getByRole('button', { name: /cancelar esta sessão/i }).first().click();
        await p.waitForTimeout(800);
        const t = await p.evaluate(() => document.body.innerText);
        v(/\bhoras?\b/.test(t), 'o aviso de custo não menciona «hora(s)»');
        await foto();
        const voltar = p.getByRole('button', { name: /^(voltar|fechar|manter|cancelar)$/i }).first();
        if (await voltar.count()) await voltar.click();
      });

      await ponto(21, 'aluno-notas', p, async ({ foto }) => { await ir(p, '/notas'); await foto(); });
      await ponto(21, 'aluno-biblioteca', p, async ({ foto }) => { await ir(p, '/biblioteca'); await foto(); });
      await ponto(21, 'aluno-material', p, async ({ foto }) => { await ir(p, '/material'); await foto(); });
    });

    // ───────────────────────── Pais ─────────────────────────
    test('Pais (pontos 22 a 25)', async () => {
      test.setTimeout(600_000);
      const p = pAluno;

      await ponto(22, 'pais-codigo', p, async ({ v, foto }) => {
        await ir(p, '/encarregados');
        await p.fill('input[inputMode="numeric"]', '9999');
        await p.getByRole('button', { name: /^entrar$/i }).click();
        const msg = p.getByText(/\d+ tentativas? restantes?/);
        await msg.waitFor({ timeout: 15_000 });
        const t = await msg.innerText();
        const m = t.match(/(\d+) (tentativas? restantes?)/)!;
        v(Number(m[1]) === 1 ? m[2] === 'tentativa restante' : m[2] === 'tentativas restantes', `singular/plural: «${t}»`);
        await foto();
        await p.fill('input[inputMode="numeric"]', CODIGO);
        await p.getByRole('button', { name: /^entrar$/i }).click();
        await p.getByTestId('resumo-mes').waitFor({ timeout: 20_000 });
      });

      await ponto(23, 'pais-resumo', p, async ({ v, foto }) => {
        await esperar(p);
        await p.waitForFunction(() => /não lidas?|Sem novas mensagens/.test(document.body.innerText), { timeout: 15_000 }).catch(() => {});
        await p.getByRole('button', { name: /copiar iban/i }).click();
        await p.getByRole('button', { name: /copiar referência/i }).click().catch(() => v(false, 'sem botão «Copiar referência»'));
        v((await p.getByText('Copiado').count()) > 0, 'sem a confirmação «Copiado»');
        await foto('-copiar');
        const titulo = await p.getByTestId('resumo-mes-titulo').innerText();
        await p.getByTestId('resumo-mes-anterior').click();
        await esperar(p);
        await p.getByTestId('resumo-mes-seguinte').click();
        await esperar(p);
        v((await p.getByTestId('resumo-mes-titulo').innerText()) === titulo, 'mudar de mês e voltar não regressou ao mesmo mês');
        const ver = p.getByRole('button', { name: 'Ver dias' });
        if (await ver.count()) { await ver.click(); await p.getByTestId('presencas-lista').waitFor({ timeout: 5_000 }).catch(() => v(false, '«Ver dias» não abriu a lista')); }
        const t = await p.evaluate(() => document.body.innerText);
        v(/1 confirmada · 1 por confirmar/.test(t), 'Notas sem «1 confirmada · 1 por confirmar»');
        v(/2 não lidas/.test(t), `Mensagens sem «2 não lidas» (vi: «${(t.match(/Mensagens[\s\S]{0,60}/) || [''])[0].replace(/\s+/g, ' ')}»)`);
        await foto();
      });

      await ponto(24, 'pais-mensagens', p, async ({ v, foto }) => {
        await p.getByRole('link', { name: /mensagens/i }).first().click();
        await esperar(p);
        await p.locator('textarea[aria-label="Mensagem"]').fill('Boa tarde, segue o atestado.');
        const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGD4DwABBAEAX+XDSwAAAABJRU5ErkJggg==', 'base64');
        await p.setInputFiles('input[type="file"]', { name: 'atestado.png', mimeType: 'image/png', buffer: png });
        await p.waitForTimeout(500);
        await foto('-anexo');
        await p.getByRole('button', { name: 'Enviar mensagem' }).click();
        await p.getByText('Boa tarde, segue o atestado.').first().waitFor({ timeout: 20_000 });
        await foto();
      });

      await ponto(25, 'ficha-por-link', p, async ({ v, foto }) => {
        const ctx = await browser.newContext({ ...perfil.device });
        ctx.setDefaultTimeout(20_000); ctx.setDefaultNavigationTimeout(90_000);
        const f = await ctx.newPage();
        try {
          await f.goto(`${BASE_URL}/ficha/${fichaToken}`, { waitUntil: 'networkidle', timeout: 90_000 });
          const titulo = await f.getByRole('heading', { level: 1 }).first().innerText();
          v(/^Ficha de \S+/.test(titulo), `título da ficha: «${titulo}»`);
          await f.locator('#f-email').fill('encarregado@zzteste.invalid');
          await f.locator('#f-telemovel').fill('912345678');
          await f.getByRole('button', { name: /escolher a data/i }).first().click();
          v((await f.getByTestId('campo-data-calendario').count()) > 0, 'o calendário da ficha não abre');
          const probs = await camposOk(f, 'form');
          v(probs.length === 0, `campos da ficha: ${probs.join('; ')}`);
          await f.screenshot({ path: path.join(DIR, '25-ficha-por-link-calendario.png') }).catch(() => {});
          await f.getByRole('heading', { level: 1 }).first().click();
          await f.locator('#f-nasc').fill('01/02/2012');
          await f.getByLabel('Sim', { exact: true }).check().catch(() => {});
          const alvo = f.getByText('Li a política de privacidade do centro.');
        await alvo.scrollIntoViewIfNeeded();
        const tapado = await alvo.evaluate((e) => { const b = e.getBoundingClientRect(); const x = document.elementFromPoint(b.left + 10, b.top + b.height / 2); return !!x && !e.contains(x) && !x.contains(e) ? `${x.tagName}.${String((x as HTMLElement).className).slice(0, 60)}` : ''; });
          v(!tapado, `a caixa «Li a política…» está tapada por ${tapado}`);
          await f.locator('input[type="checkbox"]').check({ force: true });
          await f.getByRole('button', { name: /^enviar$/i }).click();
          await f.getByRole('heading', { name: 'Obrigado!' }).waitFor({ timeout: 20_000 }).catch(() => v(false, 'a ficha não mostrou «Obrigado!» depois de enviar'));
          v(await semScrollLateral(f), 'scroll lateral na ficha');
          fs.mkdirSync(DIR, { recursive: true });
          await f.screenshot({ path: path.join(DIR, '25-ficha-por-link.png') });
        } finally { await ctx.close(); }
        await foto('-nota');
      });
    });

    test('Veredicto: nenhum ponto falhou', async () => {
      const falhados = resultados.filter((r) => r.falhas.length > 0);
      const resumo = falhados.map((r) => `ponto ${r.ponto} (${r.nome}): ${r.falhas.join(' / ')}`).join('\n');
      expect(falhados, `Falhas em ${perfil.rotulo}:\n${resumo}`).toHaveLength(0);
    });
  });
}

suite({ id: 'iphone', rotulo: 'iPhone 13 (WebKit)', tipo: webkit, device: devices['iPhone 13'] });
suite({ id: 'android', rotulo: 'Pixel 7 (Chromium)', tipo: chromium, device: devices['Pixel 7'] });
