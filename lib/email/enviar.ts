// Envio de email com o Resend. SÓ SERVIDOR (nunca importar no browser).
// Usa apenas RESEND_KEY do servidor — nunca uma chave por centro.
import { Resend } from 'resend';
import { appendFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const REMETENTE_ENDERECO = 'avisos@mail.studycloud.pt';

export const EMAIL_REGEX = /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[^\s@<>"',;]{2,}$/;

export type EmailParaEnviar = {
  para: string;
  nomeCentro: string;
  respostaPara?: string | null;
  assunto: string;
  html: string;
  texto: string;
};

export type ResultadoEnvio = { ok: true } | { ok: false; erro: string };

export function modoTesteEmail(): boolean {
  return process.env.EMAIL_MODO_TESTE === '1';
}

/** Ficheiro onde o modo de teste grava os emails (uma linha JSON por email). */
export function ficheiroEmailsTeste(): string {
  return process.env.EMAIL_TESTE_FICHEIRO || path.join(os.tmpdir(), 'studycloud-emails-teste.jsonl');
}

/** Mensagem de erro segura para guardar: sem emails, curta. */
export function erroSemDadosPessoais(e: unknown): string {
  const bruto = e instanceof Error ? e.message : typeof e === 'string' ? e : 'Erro desconhecido';
  return bruto.replace(/[^\s@<>"',;]+@[^\s@<>"',;]+/g, '[email]').slice(0, 200);
}

function nomeRemetente(nomeCentro: string): string {
  const limpo = nomeCentro.replace(/["<>\r\n\\]/g, '').trim() || 'StudyCloud';
  return `"${limpo}" <${REMETENTE_ENDERECO}>`;
}

export async function enviarEmail(e: EmailParaEnviar): Promise<ResultadoEnvio> {
  if (!EMAIL_REGEX.test(e.para)) return { ok: false, erro: 'Email do destinatário inválido.' };
  const from = nomeRemetente(e.nomeCentro);
  const replyTo = e.respostaPara && EMAIL_REGEX.test(e.respostaPara) ? e.respostaPara : undefined;

  if (modoTesteEmail()) {
    appendFileSync(
      ficheiroEmailsTeste(),
      JSON.stringify({ para: e.para, from, replyTo: replyTo ?? null, assunto: e.assunto, html: e.html, texto: e.texto }) + '\n'
    );
    return { ok: true };
  }

  // Segurança: endereços de teste (.invalid) nunca chegam ao Resend.
  if (/\.invalid$/i.test(e.para)) return { ok: false, erro: 'Endereço de teste: não enviado.' };

  const chave = process.env.RESEND_KEY;
  if (!chave) return { ok: false, erro: 'RESEND_KEY em falta no servidor.' };
  try {
    const resend = new Resend(chave);
    const { error } = await resend.emails.send({
      from,
      to: e.para,
      subject: e.assunto,
      html: e.html,
      text: e.texto,
      ...(replyTo ? { replyTo } : {}),
    });
    if (error) return { ok: false, erro: erroSemDadosPessoais(error.message) };
    return { ok: true };
  } catch (err) {
    return { ok: false, erro: erroSemDadosPessoais(err) };
  }
}
