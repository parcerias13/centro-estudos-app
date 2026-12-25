import { NextResponse } from 'next/server'
import { createServerClient } from '@supabase/ssr'
import { createClient } from '@supabase/supabase-js'
import { cookies } from 'next/headers'
import { getHojeLisboa } from '@/lib/dataLisboa'
import { caminhoDoAvatar, BUCKET_AVATARES } from '@/lib/avataresAlunos'
import { BUCKET_MATERIAL } from '@/lib/materialAluno'
import { MOTIVO_JOIA_JA_FREQUENTAVA, MOTIVO_JOIA_IMPORTADO } from '@/lib/joias'
import type { AcaoEstadoAluno, PrevisaoEstado } from '@/lib/estadoAluno'

const supabaseAdmin = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!,
  { auth: { autoRefreshToken: false, persistSession: false } }
)

const ACOES: AcaoEstadoAluno[] = ['previsao', 'desativar', 'reativar', 'apagar', 'recuperar', 'limpar']
const BAN_LONGO = '876000h'

// Tabelas com aluno_id que contam como "histórico" para o apagar de vez.
const TABELAS_HISTORICO = [
  'mensalidades', 'pagamentos_extras', 'pagamentos_explicacoes_familia', 'diario_bordo',
  'consumos_diarios', 'dias_fora_horario', 'explicacoes_alunos', 'series_explicacoes_alunos',
  'explicacoes_alteracoes', 'mensagens', 'exams', 'notas_periodo', 'material_aluno',
  'notas_privadas_professor', 'ia_logs', 'atividades_inscricoes',
] as const

const HEADERS = { 'Cache-Control': 'no-store' }

function erro(mensagem: string, status: number) {
  return NextResponse.json({ error: mensagem }, { status, headers: HEADERS })
}

async function autenticar() {
  const cookieStore = await cookies()
  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() { return cookieStore.getAll() },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value, options }) => cookieStore.set(name, value, options))
        },
      },
    }
  )
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { erro: erro('Não autenticado.', 401) }

  const { data: staffData } = await supabaseAdmin.from('staff').select('role').eq('id', user.id).single()
  const papel = staffData?.role?.toLowerCase()
  if (papel !== 'admin' && papel !== 'secretaria' && papel !== 'professor') {
    return { erro: erro('Sem permissões.', 403) }
  }
  // O centro vem sempre da sessão, nunca do pedido.
  const centro_id = user.app_metadata?.centro_id as string | undefined
  if (!centro_id) return { erro: erro('Centro do utilizador não identificado.', 403) }
  return { papel, centro_id, userId: user.id }
}

async function contar(tabela: string, alunoId: string): Promise<number> {
  const { count, error } = await supabaseAdmin.from(tabela).select('*', { count: 'exact', head: true }).eq('aluno_id', alunoId)
  if (error) throw new Error(`contar ${tabela}: ${error.message}`)
  return count ?? 0
}

function anoMesLisboa() {
  const [ano, mes] = getHojeLisboa().split('-').map(Number)
  return { ano, mes }
}

// Mensalidade do mês corrente ainda por pagar (nada pago, nada registado).
async function mensalidadePendenteDoMes(alunoId: string) {
  const { ano, mes } = anoMesLisboa()
  const { data } = await supabaseAdmin
    .from('mensalidades').select('id, valor_esperado, pago, valor_pago')
    .eq('aluno_id', alunoId).eq('ano', ano).eq('mes', mes).maybeSingle()
  if (!data || data.pago || Number(data.valor_pago) > 0) return null
  return { id: data.id as string, ano, mes, valor: Number(data.valor_esperado) || 0 }
}

type SerieAfetada = { serieId: string; unico: boolean }
type EmbedSerie = { data_fim: string | null; estado_validacao: string }

async function seriesDoAluno(alunoId: string, hoje: string): Promise<SerieAfetada[]> {
  const { data: ligacoes } = await supabaseAdmin
    .from('series_explicacoes_alunos')
    .select('serie_id, series_explicacoes!inner(data_fim, estado_validacao)')
    .eq('aluno_id', alunoId)
  const resultado: SerieAfetada[] = []
  for (const l of (ligacoes || []) as unknown as Array<{ serie_id: string; series_explicacoes: EmbedSerie | EmbedSerie[] }>) {
    const s = Array.isArray(l.series_explicacoes) ? l.series_explicacoes[0] : l.series_explicacoes
    if (!s || s.estado_validacao === 'recusada') continue
    if (s.data_fim && s.data_fim < hoje) continue
    const { count } = await supabaseAdmin.from('series_explicacoes_alunos').select('*', { count: 'exact', head: true }).eq('serie_id', l.serie_id)
    resultado.push({ serieId: l.serie_id, unico: (count ?? 0) <= 1 })
  }
  return resultado
}

type EmbedSessao = { estado: string }

// Sessões futuras (ainda não dadas, não canceladas) em que o aluno está.
async function sessoesFuturasDoAluno(alunoId: string, hoje: string) {
  const { data } = await supabaseAdmin
    .from('explicacoes_alunos')
    .select('id, explicacao_id, explicacoes!inner(data, dado, estado)')
    .eq('aluno_id', alunoId)
    .gte('explicacoes.data', hoje)
    .eq('explicacoes.dado', false)
  return ((data || []) as unknown as Array<{ id: string; explicacao_id: string; explicacoes: EmbedSessao | EmbedSessao[] }>)
    .filter((r) => {
      const e = Array.isArray(r.explicacoes) ? r.explicacoes[0] : r.explicacoes
      return e && e.estado !== 'cancelada' && e.estado !== 'dada'
    })
}

async function previsao(alunoId: string, papel: string): Promise<PrevisaoEstado> {
  const hoje = getHojeLisboa()
  const pend = papel === 'professor' ? null : await mensalidadePendenteDoMes(alunoId)
  return {
    mensalidadePendente: pend ? { ano: pend.ano, mes: pend.mes, valor: pend.valor } : null,
    seriesAfetadas: (await seriesDoAluno(alunoId, hoje)).length,
    sessoesFuturas: (await sessoesFuturasDoAluno(alunoId, hoje)).length,
  }
}

// Tira o aluno das séries a partir de hoje e das sessões futuras não dadas.
// Devolve um aviso se algum passo falhar (o estado já foi gravado).
async function retirarDeSeriesESessoes(alunoId: string): Promise<string | null> {
  const hoje = getHojeLisboa()
  const falhas: string[] = []
  try {
    for (const s of await seriesDoAluno(alunoId, hoje)) {
      if (s.unico) {
        const { error } = await supabaseAdmin.from('series_explicacoes').update({ data_fim: hoje }).eq('id', s.serieId)
        if (error) falhas.push(`série: ${error.message}`)
      } else {
        const { error } = await supabaseAdmin.from('series_explicacoes_alunos').delete().eq('serie_id', s.serieId).eq('aluno_id', alunoId)
        if (error) falhas.push(`série: ${error.message}`)
      }
    }
    for (const r of await sessoesFuturasDoAluno(alunoId, hoje)) {
      const { error } = await supabaseAdmin.from('explicacoes_alunos').delete().eq('id', r.id)
      if (error) { falhas.push(`sessão: ${error.message}`); continue }
      const { count } = await supabaseAdmin.from('explicacoes_alunos').select('*', { count: 'exact', head: true }).eq('explicacao_id', r.explicacao_id)
      if ((count ?? 0) === 0) {
        const { error: e2 } = await supabaseAdmin.from('explicacoes').update({ estado: 'cancelada' }).eq('id', r.explicacao_id)
        if (e2) falhas.push(`sessão: ${e2.message}`)
      }
    }
  } catch (e) {
    falhas.push((e as Error).message)
  }
  return falhas.length ? `O estado foi gravado, mas houve problemas nas explicações fixas/sessões futuras: ${falhas[0]}` : null
}

// Só direção/secretaria podem anular; o professor nunca anula (a linha fica).
async function anularMensalidadeSePedido(alunoId: string, papel: string, escolha: unknown): Promise<boolean> {
  if (papel === 'professor' || escolha !== 'anular') return false
  const pend = await mensalidadePendenteDoMes(alunoId)
  if (!pend) return false
  const { error } = await supabaseAdmin.from('mensalidades').delete().eq('id', pend.id)
  return !error
}

// Jóias que contam como histórico: qualquer uma que NÃO seja a da matrícula
// ainda intocada (origem 'matricula', por pagar, sem valor pago). A intocada
// nasce com todas as matrículas e não impede apagar um engano; as outras
// (paga, ajustada/isenta depois, cobrada à mão) impedem. Também é intocada a
// jóia isenta NA MATRÍCULA (valor 0) cujos ajustes são só o da própria
// matrícula: motivo exatamente igual ao da matrícula/importação, valor_depois 0
// e ajustado_por igual ao criado_por do aluno. Qualquer outro ajuste conta como
// histórico. Devolve os ids das intocadas e os dos seus ajustes, para se
// apagarem antes da linha de alunos (FK RESTRICT).
async function analisarJoias(alunoId: string, criadoPor: string | null): Promise<{ historico: number; intocadas: string[]; ajustes: string[] }> {
  const { data, error } = await supabaseAdmin
    .from('joias').select('id, origem, pago, valor, valor_pago').eq('aluno_id', alunoId)
  if (error) throw new Error(`ler joias: ${error.message}`)
  const intocadas: string[] = []
  const ajustes: string[] = []
  let historico = 0
  for (const j of data || []) {
    let intocada = j.origem === 'matricula' && !j.pago && (j.valor_pago === null || j.valor_pago === undefined)
    const idsAjustes: string[] = []
    if (intocada) {
      const { data: aj, error: errAj } = await supabaseAdmin
        .from('joias_ajustes').select('id, motivo, valor_depois, ajustado_por').eq('joia_id', j.id)
      if (errAj) throw new Error(`ler ajustes da jóia: ${errAj.message}`)
      for (const a of aj || []) {
        const daMatricula = !!criadoPor && Number(j.valor) === 0 && Number(a.valor_depois) === 0 && a.ajustado_por === criadoPor
          && (a.motivo === MOTIVO_JOIA_JA_FREQUENTAVA || a.motivo === MOTIVO_JOIA_IMPORTADO)
        if (!daMatricula) { intocada = false; break }
        idsAjustes.push(a.id as string)
      }
      if (intocada && idsAjustes.length > 1) intocada = false
    }
    if (intocada) { intocadas.push(j.id as string); ajustes.push(...idsAjustes) }
    else historico += 1
  }
  return { historico, intocadas, ajustes }
}

async function limparStorage(bucket: string, caminhos: string[]) {
  if (caminhos.length === 0) return
  const { error } = await supabaseAdmin.storage.from(bucket).remove(caminhos)
  if (error) throw new Error(error.message)
}

export async function POST(req: Request) {
  const auth = await autenticar()
  if ('erro' in auth) return auth.erro
  const { papel, centro_id, userId } = auth

  const corpo = await req.json().catch(() => ({})) as { acao?: AcaoEstadoAluno; alunoId?: string; mensalidade?: string; confirmarNome?: string }
  const acao = corpo.acao
  const alunoId = corpo.alunoId
  if (!acao || !ACOES.includes(acao) || !alunoId || typeof alunoId !== 'string') return erro('Pedido inválido.', 400)

  // Primeiro: o aluno tem de ser deste centro (centro_id da sessão).
  const { data: aluno } = await supabaseAdmin
    .from('alunos')
    .select('id, nome, centro_id, ativo, apagado_em, inativo_desde, avatar_url, criado_por')
    .eq('id', alunoId).eq('centro_id', centro_id).maybeSingle()
  if (!aluno) return erro('Aluno não encontrado.', 404)

  if ((acao === 'recuperar' || acao === 'limpar') && papel !== 'admin') {
    return erro('Só a direção pode fazer isto.', 403)
  }

  const hoje = getHojeLisboa()

  try {
    if (acao === 'previsao') {
      return NextResponse.json({ ok: true, previsao: await previsao(alunoId, papel) }, { headers: HEADERS })
    }

    if (acao === 'desativar' || acao === 'apagar') {
      if (acao === 'desativar' && aluno.apagado_em) return erro('Aluno apagado: recupera-o primeiro.', 409)
      if (acao === 'desativar' && aluno.ativo === false) return erro('O aluno já está inativo.', 409)
      if (acao === 'apagar' && aluno.apagado_em) return erro('O aluno já está apagado.', 409)

      const { error: banErro } = await supabaseAdmin.auth.admin.updateUserById(alunoId, { ban_duration: BAN_LONGO })
      // Aluno sem conta Auth (dados de demonstração): o estado grava-se na mesma.
      if (banErro && !/not found/i.test(banErro.message)) return erro(`Não foi possível bloquear o login: ${banErro.message}`, 500)

      const campos: Record<string, unknown> = { ativo: false }
      if (!aluno.inativo_desde) { campos.inativo_desde = hoje; campos.desativado_por = userId }
      if (acao === 'apagar') { campos.apagado_em = new Date().toISOString(); campos.apagado_por = userId }
      const { error: upErro } = await supabaseAdmin.from('alunos').update(campos).eq('id', alunoId).eq('centro_id', centro_id)
      if (upErro) {
        if (aluno.ativo !== false) await supabaseAdmin.auth.admin.updateUserById(alunoId, { ban_duration: 'none' })
        return erro(`Erro ao gravar: ${upErro.message}`, 500)
      }

      const aviso = await retirarDeSeriesESessoes(alunoId)
      const mensalidadeAnulada = await anularMensalidadeSePedido(alunoId, papel, corpo.mensalidade)
      return NextResponse.json({ ok: true, aviso, mensalidadeAnulada }, { headers: HEADERS })
    }

    if (acao === 'reativar') {
      if (aluno.apagado_em) return erro('Aluno apagado: recupera-o primeiro.', 409)
      const { error: upErro } = await supabaseAdmin.from('alunos')
        .update({ ativo: true, inativo_desde: null, desativado_por: null }).eq('id', alunoId).eq('centro_id', centro_id)
      if (upErro) return erro(`Erro ao gravar: ${upErro.message}`, 500)
      const { error: banErro } = await supabaseAdmin.auth.admin.updateUserById(alunoId, { ban_duration: 'none' })
      if (banErro && !/not found/i.test(banErro.message)) {
        return NextResponse.json({ ok: true, aviso: `Reativado, mas não foi possível desbloquear o login: ${banErro.message}` }, { headers: HEADERS })
      }
      return NextResponse.json({ ok: true }, { headers: HEADERS })
    }

    if (acao === 'recuperar') {
      if (!aluno.apagado_em) return erro('O aluno não está apagado.', 409)
      // Volta como inativo (ativo continua false, o login continua bloqueado).
      const { error: upErro } = await supabaseAdmin.from('alunos')
        .update({ apagado_em: null, apagado_por: null }).eq('id', alunoId).eq('centro_id', centro_id)
      if (upErro) return erro(`Erro ao gravar: ${upErro.message}`, 500)
      return NextResponse.json({ ok: true }, { headers: HEADERS })
    }

    // limpar — só aluno já apagado, nome escrito igual.
    if (!aluno.apagado_em) return erro('Só se limpam dados de alunos apagados.', 409)
    if ((corpo.confirmarNome ?? '').trim() !== (aluno.nome ?? '').trim()) return erro('O nome escrito não corresponde ao do aluno.', 400)

    const contagens = await Promise.all(TABELAS_HISTORICO.map((t) => contar(t, alunoId)))
    const joias = await analisarJoias(alunoId, (aluno.criado_por as string | null) ?? null)
    const temHistorico = contagens.some((n) => n > 0) || joias.historico > 0
    const avatar = caminhoDoAvatar(aluno.avatar_url)
    const { data: material } = await supabaseAdmin.from('material_aluno').select('caminho').eq('aluno_id', alunoId)
    const caminhosMaterial = (material || []).map((m) => m.caminho as string).filter(Boolean)

    if (!temHistorico) {
      // A jóia da matrícula, ainda intocada, apaga-se antes da linha de alunos.
      if (joias.ajustes.length > 0) {
        const { error } = await supabaseAdmin.from('joias_ajustes').delete().in('id', joias.ajustes)
        if (error) return erro(`Erro ao apagar o ajuste da jóia: ${error.message}`, 500)
      }
      if (joias.intocadas.length > 0) {
        const { error } = await supabaseAdmin.from('joias').delete().in('id', joias.intocadas)
        if (error) return erro(`Erro ao apagar a jóia: ${error.message}`, 500)
      }
      for (const t of ['aluno_horarios', 'alunos_faturacao', 'encarregado_codigos']) {
        const { error } = await supabaseAdmin.from(t).delete().eq('aluno_id', alunoId)
        if (error) return erro(`Erro ao apagar ${t}: ${error.message}`, 500)
      }
      const { error: delErro } = await supabaseAdmin.from('alunos').delete().eq('id', alunoId).eq('centro_id', centro_id)
      if (delErro) return erro(`Erro ao apagar o aluno: ${delErro.message}`, 500)
      const avisos: string[] = []
      const { error: authErro } = await supabaseAdmin.auth.admin.deleteUser(alunoId)
      if (authErro && !/not found/i.test(authErro.message)) avisos.push(`conta de login: ${authErro.message}`)
      try { await limparStorage(BUCKET_AVATARES, avatar ? [avatar] : []) } catch (e) { avisos.push(`foto: ${(e as Error).message}`) }
      try { await limparStorage(BUCKET_MATERIAL, caminhosMaterial) } catch (e) { avisos.push(`ficheiros: ${(e as Error).message}`) }
      return NextResponse.json({ ok: true, limpeza: 'completa', aviso: avisos.length ? `Apagado, mas ficou por limpar: ${avisos.join('; ')}` : null }, { headers: HEADERS })
    }

    // Com histórico: ficam o nome, a faturação (NIF e morada) e o histórico.
    const avisos: string[] = []
    const { error: authErro } = await supabaseAdmin.auth.admin.deleteUser(alunoId)
    if (authErro && !/not found/i.test(authErro.message)) return erro(`Não foi possível apagar a conta de login: ${authErro.message}`, 500)
    const { error: codErro } = await supabaseAdmin.from('encarregado_codigos').delete().eq('aluno_id', alunoId)
    if (codErro) avisos.push(`código dos encarregados: ${codErro.message}`)
    if (caminhosMaterial.length > 0) {
      try { await limparStorage(BUCKET_MATERIAL, caminhosMaterial) } catch (e) { avisos.push(`ficheiros: ${(e as Error).message}`) }
      const { error } = await supabaseAdmin.from('material_aluno').delete().eq('aluno_id', alunoId)
      if (error) avisos.push(`material: ${error.message}`)
    }
    if (avatar) {
      try { await limparStorage(BUCKET_AVATARES, [avatar]) } catch (e) { avisos.push(`foto: ${(e as Error).message}`) }
    }
    // Contactos e dados pessoais que não fazem falta à faturação. Nenhuma
    // destas colunas é NOT NULL (confirmado por introspeção), incluindo o
    // email de fachada do login, que deixa de servir sem a conta de Auth.
    // Ficam: nome, NIF e morada (alunos_faturacao) e todo o histórico.
    const { error: pessoaisErro } = await supabaseAdmin.from('alunos').update({
      telefone_encarregado: null,
      telemovel_encarregado: null,
      email_encarregado: null,
      telemovel_aluno: null,
      data_nascimento: null,
      escola: null,
      turma: null,
      avatar_url: null,
      email: null,
    }).eq('id', alunoId).eq('centro_id', centro_id)
    if (pessoaisErro) avisos.push(`dados pessoais: ${pessoaisErro.message}`)
    return NextResponse.json({ ok: true, limpeza: 'parcial', aviso: avisos.length ? `Limpo, mas: ${avisos.join('; ')}` : null }, { headers: HEADERS })
  } catch (e) {
    return erro((e as Error).message || 'Erro inesperado.', 500)
  }
}
