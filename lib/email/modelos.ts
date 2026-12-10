// Modelos dos emails aos encarregados. SÓ SERVIDOR (nunca importar no browser).
// RGPD: o corpo leva apenas o primeiro nome do aluno, o mês e o link para a
// área dos encarregados. Nunca valores, NIF, morada, saúde, nem pedidos de
// palavra-passe ou de pagamento por link.

export const URL_APP = 'https://app.studycloud.pt';

const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

export function nomeDoMes(mes: number): string {
  return MESES[mes - 1] ?? '';
}

export function primeiroNome(nome: string | null | undefined): string {
  return (nome ?? '').trim().split(/\s+/)[0] || 'o aluno';
}

function esc(t: string): string {
  return t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export type EmailMontado = { assunto: string; html: string; texto: string };

function montar(p: { centro: string; assunto: string; paragrafos: string[]; botao: string; url?: string }): EmailMontado {
  const url = p.url ?? URL_APP;
  const html = `<!DOCTYPE html>
<html lang="pt-PT"><body style="margin:0;padding:24px;background:#f4f5f7;font-family:Arial,Helvetica,sans-serif;color:#1f2937;">
<table role="presentation" width="100%" style="max-width:520px;margin:0 auto;background:#ffffff;border-radius:12px;padding:28px;">
<tr><td>
<h1 style="margin:0 0 20px;font-size:20px;">${esc(p.centro)}</h1>
${p.paragrafos.map((t) => `<p style="margin:0 0 16px;font-size:15px;line-height:1.5;">${esc(t)}</p>`).join('\n')}
<p style="margin:8px 0 24px;"><a href="${esc(url)}" style="display:inline-block;background:#2563eb;color:#ffffff;text-decoration:none;font-weight:bold;padding:12px 22px;border-radius:8px;">${esc(p.botao)}</a></p>
<p style="margin:0 0 4px;font-size:14px;">Com os melhores cumprimentos,<br>${esc(p.centro)}</p>
<p style="margin:20px 0 0;font-size:11px;color:#6b7280;">Enviado pelo ${esc(p.centro)} através do StudyCloud</p>
</td></tr></table></body></html>`;
  const texto = `${p.centro}\n\n${p.paragrafos.join('\n\n')}\n\n${p.botao}: ${url}\n\nCom os melhores cumprimentos,\n${p.centro}\n\nEnviado pelo ${p.centro} através do StudyCloud\n`;
  return { assunto: p.assunto, html, texto };
}

/**
 * Aviso do dia 1 do mês M. `mes` é M. A linha das explicações e extras (mês M-1)
 * só entra se `comVariaveis` (aluno_tem_variaveis_no_mes). Nunca leva valores.
 */
export function modeloResumoMes(p: { centro: string; mes: number; diaLimite: number; nomeAluno: string; comVariaveis: boolean }): EmailMontado {
  const mes = nomeDoMes(p.mes);
  const mesAnt = nomeDoMes(p.mes === 1 ? 12 : p.mes - 1);
  const nome = primeiroNome(p.nomeAluno);
  const paragrafos = [
    `Já pode ver o que há a pagar do ${nome} na área dos encarregados.`,
    `A mensalidade de ${mes}.`,
  ];
  if (p.comVariaveis) paragrafos.push(`As explicações e os extras de ${mesAnt}.`);
  paragrafos.push(`O pagamento termina no dia ${p.diaLimite}.`);
  return montar({ centro: p.centro, assunto: `${p.centro}: já pode ver o que há a pagar`, paragrafos, botao: 'Ver o que há a pagar' });
}

export function modeloLembretePagamento(p: { centro: string; mes: number; diaLimite: number; nomeAluno: string }): EmailMontado {
  return montar({
    centro: p.centro,
    assunto: `${p.centro}: pagamento até dia ${p.diaLimite}`,
    paragrafos: [`Lembramos que o pagamento termina no dia ${p.diaLimite}. Pode ver o que falta pagar na área dos encarregados.`],
    botao: 'Ver o que falta pagar',
  });
}

/** Email com o link pessoal para completar a ficha. Sem dados do aluno além do primeiro nome. */
export function modeloLinkFicha(p: { centro: string; nomeAluno: string; link: string }): EmailMontado {
  return montar({
    centro: p.centro,
    assunto: `${p.centro}: complete a ficha do ${primeiroNome(p.nomeAluno)}`,
    paragrafos: [
      `O ${p.centro} pede-lhe que complete a ficha do ${primeiroNome(p.nomeAluno)}.`,
      'O link é pessoal e expira em 30 dias.',
    ],
    botao: 'Completar a ficha',
    url: p.link,
  });
}

/** Confirmação ao encarregado depois de enviar a ficha. Sem nenhum dos dados enviados. */
export function modeloConfirmacaoFicha(p: { centro: string; nomeAluno: string }): EmailMontado {
  return montar({
    centro: p.centro,
    assunto: `${p.centro}: recebemos a ficha do ${primeiroNome(p.nomeAluno)}`,
    paragrafos: [`Recebemos os dados da ficha do ${primeiroNome(p.nomeAluno)}. O centro vai rever a informação.`],
    botao: 'Abrir o StudyCloud',
  });
}
