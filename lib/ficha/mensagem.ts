import { URL_APP, primeiroNome } from '../email/modelos';

export function linkFicha(token: string): string {
  return `${URL_APP}/ficha/${token}`;
}

export function mensagemFicha(p: { centro: string; nomeAluno: string; link: string }): string {
  return `Olá! O ${p.centro} pede-lhe que complete a ficha do ${primeiroNome(p.nomeAluno)} no StudyCloud: ${p.link} . O link é pessoal e expira em 30 dias.`;
}

/** wa.me para um telefone português (9 dígitos), com a mensagem pronta. */
export function urlWhatsAppMensagem(telefone: string, mensagem: string): string | null {
  const digitos = telefone.replace(/\D/g, '');
  if (digitos.length < 9) return null;
  const num = digitos.startsWith('351') ? digitos : `351${digitos}`;
  return `https://wa.me/${num}?text=${encodeURIComponent(mensagem)}`;
}
