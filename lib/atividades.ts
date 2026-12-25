import { supabase } from '@/lib/supabase';
import { getHojeLisboa, horaLisboaDe, dataLisboaDe } from '@/lib/dataLisboa';

/**
 * Atividades extra (passeios, cinema, visitas) — leitura/escrita a partir do
 * cliente e lógica PURA (testável sem Supabase). Toda a regra de dinheiro, de
 * prazo, de vagas e de autorização vive em SQL (_design/atividades.sql); aqui
 * só se chamam as RPCs e se traduzem os resultados para o ecrã.
 */

export type EstadoAtividade = 'rascunho' | 'convite_enviado' | 'realizada' | 'cancelada';
export type EstadoInscricao = 'pendente' | 'inscrito' | 'nao_vai' | 'cancelado' | 'cancelado_tarde';

export interface Atividade {
  id: string;
  centro_id: string;
  nome: string;
  dia: string; // yyyy-MM-dd
  hora_saida: string; // HH:mm:ss
  hora_regresso: string;
  local: string;
  preco: number | string;
  vagas: number | null;
  anos: number[];
  prazo: string; // yyyy-MM-dd
  nota: string | null;
  estado: EstadoAtividade;
  convite_enviado_em: string | null;
  ultimo_lembrete_em: string | null;
}

export interface Inscricao {
  id: string;
  atividade_id: string;
  aluno_id: string;
  estado: EstadoInscricao;
  preco_aplicado: number | string | null;
  respondido_em: string | null;
  autorizacao_nome: string | null;
  autorizacao_origem: 'familia' | 'papel' | null;
  autorizacao_em: string | null;
  cancelado_em: string | null;
  cancelado_origem: 'familia' | 'direcao' | null;
  saiu_em: string | null;
  regressou_em: string | null;
  alunos?: { nome: string; ano_escolar: number | null; avatar_url?: string | null } | null;
}

export const COLUNAS_ATIVIDADE =
  'id, centro_id, nome, dia, hora_saida, hora_regresso, local, preco, vagas, anos, prazo, nota, estado, convite_enviado_em, ultimo_lembrete_em';

export const COLUNAS_INSCRICAO =
  'id, atividade_id, aluno_id, estado, preco_aplicado, respondido_em, autorizacao_nome, autorizacao_origem, autorizacao_em, cancelado_em, cancelado_origem, saiu_em, regressou_em, alunos(nome, ano_escolar, avatar_url)';

// --- Lógica pura -----------------------------------------------------------

/** «dd/mm/aaaa HH:mm» (Lisboa) de um instante — para «quem autorizou e quando». */
export function carimbo(instante: string | null | undefined): string {
  if (!instante) return '';
  const [a, m, d] = dataLisboaDe(instante).split('-');
  return `${d}/${m}/${a} ${horaLisboaDe(instante)}`;
}

/** «HH:mm:ss» → «HH:mm». */
export function horaCurta(hora: string | null | undefined): string {
  return (hora ?? '').slice(0, 5);
}

/** Estado mostrado: «realizada» deriva-se (convite enviado e o dia já passou); nunca se grava. */
export function estadoMostrado(a: Pick<Atividade, 'estado' | 'dia'>, hoje: string = getHojeLisboa()): EstadoAtividade {
  if (a.estado === 'convite_enviado' && a.dia < hoje) return 'realizada';
  return a.estado;
}

export const ROTULO_ESTADO_ATIVIDADE: Record<EstadoAtividade, string> = {
  rascunho: 'Rascunho',
  convite_enviado: 'Convite enviado',
  realizada: 'Realizada',
  cancelada: 'Cancelada',
};

export const ROTULO_ESTADO_INSCRICAO: Record<EstadoInscricao, string> = {
  pendente: 'Por responder',
  inscrito: 'Inscrito',
  nao_vai: 'Não vai',
  cancelado: 'Cancelou',
  cancelado_tarde: 'Cancelou tarde',
};

/** Já passou o último dia para responder (o prazo é inclusive, em Lisboa). */
export function prazoPassou(prazo: string, hoje: string = getHojeLisboa()): boolean {
  return prazo < hoje;
}

/** Próximas (hoje em diante) e passadas, cada grupo ordenado (próximas: mais perto primeiro; passadas: mais recente primeiro). */
export function separarProximasEPassadas<T extends Pick<Atividade, 'dia' | 'hora_saida'>>(
  lista: T[],
  hoje: string = getHojeLisboa()
): { proximas: T[]; passadas: T[] } {
  const chave = (a: T) => `${a.dia} ${a.hora_saida}`;
  const proximas = lista.filter((a) => a.dia >= hoje).sort((x, y) => chave(x).localeCompare(chave(y)));
  const passadas = lista.filter((a) => a.dia < hoje).sort((x, y) => chave(y).localeCompare(chave(x)));
  return { proximas, passadas };
}

export interface ContadoresAtividade {
  inscritos: number;
  porResponder: number;
  naoVao: number;
  cancelados: number;
  foraAgora: number;
  /** Soma do que fica a cobrar (inscritos + cancelados tarde) — só mostrar à direção. */
  totalACobrar: number;
}

export function contarInscricoes(inscricoes: Pick<Inscricao, 'estado' | 'preco_aplicado' | 'saiu_em' | 'regressou_em'>[]): ContadoresAtividade {
  const c: ContadoresAtividade = { inscritos: 0, porResponder: 0, naoVao: 0, cancelados: 0, foraAgora: 0, totalACobrar: 0 };
  for (const i of inscricoes) {
    if (i.estado === 'inscrito') {
      c.inscritos += 1;
      if (i.saiu_em && !i.regressou_em) c.foraAgora += 1;
    } else if (i.estado === 'pendente') c.porResponder += 1;
    else if (i.estado === 'nao_vai') c.naoVao += 1;
    else c.cancelados += 1;
    if (i.estado === 'inscrito' || i.estado === 'cancelado_tarde') c.totalACobrar += Number(i.preco_aplicado) || 0;
  }
  return c;
}

export type FiltroInscricoes = 'todos' | 'inscritos' | 'por_responder' | 'nao_vao';

export function filtrarInscricoes<T extends Pick<Inscricao, 'estado'>>(lista: T[], filtro: FiltroInscricoes): T[] {
  switch (filtro) {
    case 'inscritos': return lista.filter((i) => i.estado === 'inscrito');
    case 'por_responder': return lista.filter((i) => i.estado === 'pendente');
    case 'nao_vao': return lista.filter((i) => i.estado === 'nao_vai' || i.estado === 'cancelado' || i.estado === 'cancelado_tarde');
    default: return lista;
  }
}

/** Situação de um inscrito no próprio dia. */
export function situacaoMovimento(i: Pick<Inscricao, 'saiu_em' | 'regressou_em'>): 'por_sair' | 'fora' | 'regressou' {
  if (i.regressou_em) return 'regressou';
  if (i.saiu_em) return 'fora';
  return 'por_sair';
}

/** «1.º e 2.º ano» / «3.º, 8.º e 9.º ano» / «5.º ao 9.º ano» (três ou mais seguidos) — para a lista. */
export function anosRotulo(anos: number[]): string {
  const ord = [...new Set(anos)].sort((a, b) => a - b);
  if (ord.length === 0) return '';
  const itens: string[] = [];
  let i = 0;
  while (i < ord.length) {
    let j = i;
    while (j + 1 < ord.length && ord[j + 1] === ord[j] + 1) j += 1;
    if (j - i >= 2) itens.push(`${ord[i]}.º ao ${ord[j]}.º`);
    else for (let k = i; k <= j; k++) itens.push(`${ord[k]}.º`);
    i = j + 1;
  }
  const texto = itens.length > 1 ? `${itens.slice(0, -1).join(', ')} e ${itens[itens.length - 1]}` : itens[0];
  return `${texto} ano`;
}

/** Mensagens em português para os erros devolvidos pelas RPCs da família (nunca mostrar o código cru). */
export function mensagemErroFamilia(r: { erro?: string; bloqueado_ate?: string | null; tentativas_restantes?: number | null }): string {
  switch (r.erro) {
    case 'codigo_invalido': return 'O código tem 4 dígitos.';
    case 'codigo_errado':
      return r.tentativas_restantes != null && r.tentativas_restantes > 0
        ? `Código incorreto. Restam ${r.tentativas_restantes} ${r.tentativas_restantes === 1 ? 'tentativa' : 'tentativas'}.`
        : 'Código incorreto.';
    case 'bloqueado': return r.bloqueado_ate ? `Demasiadas tentativas erradas. Tenta outra vez às ${horaLisboaDe(r.bloqueado_ate)}.` : 'Demasiadas tentativas erradas. Tenta mais tarde.';
    case 'sem_codigo': return 'Ainda não há código dos encarregados. Pede-o ao centro.';
    case 'sem_sessao': return 'A sessão terminou. Entra outra vez.';
    case 'prazo_passou': return 'O prazo para responder já terminou. Fala com o centro.';
    case 'sem_vagas': return 'Já não há vagas.';
    case 'atividade_fechada': return 'Esta atividade já não está aberta.';
    case 'nao_encontrada': return 'Atividade não encontrada.';
    case 'nao_convidado': return 'Este aluno não foi convidado para esta atividade.';
    case 'ja_respondido': return 'Esta atividade já tem resposta. Atualiza a página.';
    case 'nome_em_falta': return 'Escreve o teu nome (pelo menos 3 letras).';
    case 'declaracao_em_falta': return 'Marca a declaração para autorizar a saída.';
    case 'sem_inscricao': return 'Não há inscrição para cancelar.';
    case 'ja_nao_se_pode_cancelar': return 'Já não é possível cancelar por aqui. Fala com o centro.';
    default: return 'Não foi possível concluir. Tenta outra vez.';
  }
}

// --- Direção ---------------------------------------------------------------

export async function listarAtividades(): Promise<Atividade[]> {
  const { data, error } = await supabase.from('atividades').select(COLUNAS_ATIVIDADE).order('dia', { ascending: false });
  if (error) throw error;
  return (data ?? []) as unknown as Atividade[];
}

export async function obterAtividade(id: string): Promise<Atividade | null> {
  const { data, error } = await supabase.from('atividades').select(COLUNAS_ATIVIDADE).eq('id', id).maybeSingle();
  if (error) throw error;
  return (data as unknown as Atividade) ?? null;
}

export async function listarInscricoes(atividadeId: string): Promise<Inscricao[]> {
  const { data, error } = await supabase.from('atividades_inscricoes').select(COLUNAS_INSCRICAO).eq('atividade_id', atividadeId);
  if (error) throw error;
  const lista = (data ?? []) as unknown as Inscricao[];
  return lista.sort((a, b) => (a.alunos?.nome ?? '').localeCompare(b.alunos?.nome ?? '', 'pt'));
}

async function chamar(nome: string, args: Record<string, unknown>): Promise<any> {
  const { data, error } = await supabase.rpc(nome, args);
  if (error) throw error;
  return data;
}

export const enviarConvite = (atividadeId: string) => chamar('enviar_convite_atividade', { p_atividade: atividadeId });
export const lembrarAtividade = (atividadeId: string) => chamar('lembrar_atividade', { p_atividade: atividadeId });
export const cancelarAtividade = (atividadeId: string) => chamar('cancelar_atividade', { p_atividade: atividadeId });
export const inscreverAlunoEmPapel = (atividadeId: string, alunoId: string, nome: string) =>
  chamar('inscrever_aluno_atividade', { p_atividade: atividadeId, p_aluno: alunoId, p_nome_encarregado: nome });
export const alterarInscricao = (inscricaoId: string, acao: 'cancelar' | 'nao_vai', cobrar = false) =>
  chamar('alterar_inscricao_atividade', { p_inscricao: inscricaoId, p_acao: acao, p_cobrar: cobrar });
export const marcarMovimento = (inscricoes: string[], acao: 'saiu' | 'regressou' | 'anular') =>
  chamar('marcar_movimento_atividade', { p_inscricoes: inscricoes, p_acao: acao });

// --- Família ---------------------------------------------------------------

export interface AtividadeFamilia {
  atividade_id: string;
  nome: string;
  dia: string;
  hora_saida: string;
  hora_regresso: string;
  local: string;
  preco: number;
  prazo: string;
  nota: string | null;
  estado_atividade: EstadoAtividade;
  estado: EstadoInscricao;
  preco_aplicado: number | null;
  autorizacao_nome: string | null;
  autorizacao_em: string | null;
  autorizacao_origem: 'familia' | 'papel' | null;
  texto_autorizacao: string | null;
  dentro_do_prazo: boolean;
  cheia: boolean;
}

export async function atividadesDaFamilia(): Promise<AtividadeFamilia[]> {
  const { data, error } = await supabase.rpc('atividades_da_familia');
  if (error) throw error;
  return (data ?? []) as AtividadeFamilia[];
}

/** Convites por responder (a decisão ainda está em aberto e há prazo). */
export function convitesPorResponder(lista: AtividadeFamilia[], hoje: string = getHojeLisboa()): AtividadeFamilia[] {
  return lista.filter((a) => a.estado === 'pendente' && a.estado_atividade === 'convite_enviado' && a.prazo >= hoje && a.dia >= hoje);
}

/** Quem disse «não vai» (ou cancelou sem custo) e ainda está a tempo de mudar de ideias. */
export function podeMudarDeIdeias(lista: AtividadeFamilia[], hoje: string = getHojeLisboa()): AtividadeFamilia[] {
  return lista.filter((a) => (a.estado === 'nao_vai' || a.estado === 'cancelado') && a.estado_atividade === 'convite_enviado' && a.prazo >= hoje && a.dia >= hoje && !a.cheia);
}

/** Atividades em que a família ESTÁ inscrita e que ainda interessam (convite enviado, dia de hoje em diante). */
export function inscricoesAtivas(lista: AtividadeFamilia[], hoje: string = getHojeLisboa()): AtividadeFamilia[] {
  return lista.filter((a) => a.estado === 'inscrito' && a.estado_atividade !== 'cancelada' && a.dia >= hoje);
}

export type RespostaFamilia = { ok: boolean; erro?: string; bloqueado_ate?: string | null; tentativas_restantes?: number | null; cobrado?: boolean };

export async function responderAtividade(
  atividadeId: string, vai: boolean, codigo: string, nome?: string, declaracao?: boolean
): Promise<RespostaFamilia> {
  const { data, error } = await supabase.rpc('responder_atividade', {
    p_atividade: atividadeId, p_vai: vai, p_codigo: codigo, p_nome: nome ?? null, p_declaracao: declaracao ?? false,
  });
  if (error) throw error;
  return data as RespostaFamilia;
}

export async function cancelarInscricaoFamilia(atividadeId: string, codigo: string): Promise<RespostaFamilia> {
  const { data, error } = await supabase.rpc('cancelar_inscricao_atividade_familia', { p_atividade: atividadeId, p_codigo: codigo });
  if (error) throw error;
  return data as RespostaFamilia;
}
