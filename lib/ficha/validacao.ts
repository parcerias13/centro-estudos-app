// Validação dos dados da ficha (servidor e testes). Reaproveitável pela futura
// inscrição online. Só campos da lista branca; nunca confia no cliente.
import { getHojeLisboa } from '../dataLisboa';

export const CAMPOS_FICHA = [
  'email_encarregado', 'telemovel_encarregado', 'telefone_encarregado', 'nif_encarregado',
  'morada_encarregado', 'data_nascimento', 'escola', 'turma', 'saida_autorizada',
] as const;
export type CampoFicha = (typeof CAMPOS_FICHA)[number];

export type DadosFicha = {
  email_encarregado?: string;
  telemovel_encarregado?: string;
  telefone_encarregado?: string;
  nif_encarregado?: string;
  morada_encarregado?: string;
  data_nascimento?: string;
  escola?: string;
  turma?: string;
  saida_autorizada?: boolean;
};

export type ResultadoValidacao =
  | { ok: true; dados: DadosFicha }
  | { ok: false; erros: Record<string, string> };

export const EMAIL_FICHA_REGEX = /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[^\s@<>"',;]{2,}$/;

/** NIF português: 9 dígitos, prefixo válido e dígito de controlo (módulo 11). */
export function validarNifPt(bruto: string): boolean {
  const nif = bruto.replace(/[\s.-]/g, '').replace(/^PT/i, '');
  if (!/^\d{9}$/.test(nif)) return false;
  const prefixoOk = /^[1235689]/.test(nif) || /^(45|70|71|72|74|75|77|78|79)/.test(nif);
  if (!prefixoOk) return false;
  let soma = 0;
  for (let i = 0; i < 8; i++) soma += Number(nif[i]) * (9 - i);
  let controlo = 11 - (soma % 11);
  if (controlo >= 10) controlo = 0;
  return controlo === Number(nif[8]);
}

export function normalizarNif(bruto: string): string {
  return bruto.replace(/[\s.-]/g, '').replace(/^PT/i, '');
}

/** Telefone/telemóvel português (9 dígitos a começar por 2, 3 ou 9), com +351/00351 opcional. Devolve só os 9 dígitos. */
export function normalizarTelefonePt(bruto: string): string | null {
  const t = bruto.replace(/[\s.\-()]/g, '').replace(/^(\+|00)351/, '');
  return /^[239]\d{8}$/.test(t) ? t : null;
}

function dataReal(iso: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return false;
  const [a, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(a, m - 1, d));
  return dt.getUTCFullYear() === a && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function haAnos(hojeISO: string, anos: number): string {
  const [a, m, d] = hojeISO.split('-');
  return `${Number(a) - anos}-${m}-${d}`;
}

function limpar(v: string): string {
  return v.replace(/[\u0000-\u001F\u007F]+/g, ' ').replace(/\s+/g, ' ').trim();
}

const LIMITES = { email_encarregado: 254, morada_encarregado: 200, escola: 120, turma: 20 } as const;

/**
 * modo 'pais': email, telemóvel e política aceite obrigatórios.
 * modo 'revisao': nada é obrigatório (campo vazio = não preenchido).
 * `hojeISO` só existe para os testes; por defeito é o dia de Lisboa.
 */
export function validarFicha(entrada: unknown, modo: 'pais' | 'revisao', hojeISO: string = getHojeLisboa()): ResultadoValidacao {
  const erros: Record<string, string> = {};
  const dados: DadosFicha = {};
  if (typeof entrada !== 'object' || entrada === null || Array.isArray(entrada)) {
    return { ok: false, erros: { _geral: 'Pedido inválido.' } };
  }
  const e = entrada as Record<string, unknown>;

  const texto = (campo: keyof typeof LIMITES, rotulo: string): string | undefined => {
    const bruto = e[campo];
    if (bruto === undefined || bruto === null) return undefined;
    if (typeof bruto !== 'string') { erros[campo] = `${rotulo} inválido.`; return undefined; }
    const v = limpar(bruto);
    if (v === '') return undefined;
    if (v.length > LIMITES[campo]) { erros[campo] = `${rotulo} demasiado longo (máximo ${LIMITES[campo]} caracteres).`; return undefined; }
    return v;
  };

  const email = texto('email_encarregado', 'Email');
  if (email !== undefined) {
    if (!EMAIL_FICHA_REGEX.test(email)) erros.email_encarregado = 'Indique um email válido.';
    else dados.email_encarregado = email;
  } else if (modo === 'pais' && !erros.email_encarregado) erros.email_encarregado = 'Indique o email.';

  for (const campo of ['telemovel_encarregado', 'telefone_encarregado'] as const) {
    const bruto = e[campo];
    const obrigatorio = modo === 'pais' && campo === 'telemovel_encarregado';
    if (bruto === undefined || bruto === null || (typeof bruto === 'string' && bruto.trim() === '')) {
      if (obrigatorio) erros[campo] = 'Indique o telemóvel.';
      continue;
    }
    if (typeof bruto !== 'string' || bruto.length > 30) { erros[campo] = 'Número de telefone inválido.'; continue; }
    const t = normalizarTelefonePt(limpar(bruto));
    if (!t) erros[campo] = 'Indique um número português com 9 dígitos.';
    else dados[campo] = t;
  }

  const nif = e.nif_encarregado;
  if (nif !== undefined && nif !== null && !(typeof nif === 'string' && nif.trim() === '')) {
    if (typeof nif !== 'string' || nif.length > 20 || !validarNifPt(limpar(nif))) erros.nif_encarregado = 'NIF inválido. Confirme os 9 dígitos.';
    else dados.nif_encarregado = normalizarNif(limpar(nif));
  }

  const morada = texto('morada_encarregado', 'Morada');
  if (morada !== undefined) dados.morada_encarregado = morada;
  const escola = texto('escola', 'Escola');
  if (escola !== undefined) dados.escola = escola;
  const turma = texto('turma', 'Turma');
  if (turma !== undefined) dados.turma = turma;

  const nasc = e.data_nascimento;
  if (nasc !== undefined && nasc !== null && !(typeof nasc === 'string' && nasc.trim() === '')) {
    if (typeof nasc !== 'string' || !dataReal(nasc.trim())) erros.data_nascimento = 'Data de nascimento inválida.';
    else if (nasc.trim() > haAnos(hojeISO, 3) || nasc.trim() < haAnos(hojeISO, 30)) erros.data_nascimento = 'Data de nascimento pouco plausível para um aluno.';
    else dados.data_nascimento = nasc.trim();
  }

  const saida = e.saida_autorizada;
  if (saida !== undefined && saida !== null) {
    if (typeof saida !== 'boolean') erros.saida_autorizada = 'Resposta inválida.';
    else dados.saida_autorizada = saida;
  }

  if (modo === 'pais' && e.politica_aceite !== true) {
    erros.politica_aceite = 'É preciso confirmar que leu a política de privacidade.';
  }

  return Object.keys(erros).length > 0 ? { ok: false, erros } : { ok: true, dados };
}

/** Campos para `alunos` (só os preenchidos). */
export function camposParaAlunos(d: DadosFicha): Record<string, string | boolean> {
  const o: Record<string, string | boolean> = {};
  if (d.email_encarregado) o.email_encarregado = d.email_encarregado;
  if (d.telemovel_encarregado) o.telemovel_encarregado = d.telemovel_encarregado;
  if (d.telefone_encarregado) o.telefone_encarregado = d.telefone_encarregado;
  if (d.data_nascimento) o.data_nascimento = d.data_nascimento;
  if (d.escola) o.escola = d.escola;
  if (d.turma) o.turma = d.turma;
  if (typeof d.saida_autorizada === 'boolean') o.saida_autorizada = d.saida_autorizada;
  return o;
}

/** Campos para `alunos_faturacao` (só os preenchidos). */
export function camposParaFaturacao(d: DadosFicha): Record<string, string> {
  const o: Record<string, string> = {};
  if (d.nif_encarregado) o.nif_encarregado = d.nif_encarregado;
  if (d.morada_encarregado) o.morada_encarregado = d.morada_encarregado;
  return o;
}
