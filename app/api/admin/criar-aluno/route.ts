import { NextResponse } from 'next/server'
import { createServerClient } from '@supabase/ssr'
import { createClient } from '@supabase/supabase-js'
import { cookies } from 'next/headers'
import { randomInt } from 'node:crypto'
import { gerarUsernameBase, normalizarUsernameManual, candidatoUsername, emailFachada, MAX_TENTATIVAS_USERNAME } from '@/lib/username'
import { caminhoDoAvatar } from '@/lib/avataresAlunos'
import { getHojeLisboa } from '@/lib/dataLisboa'
import { MOTIVO_JOIA_JA_FREQUENTAVA, MOTIVO_JOIA_IMPORTADO } from '@/lib/joias'
import { diasDistintos, eSoExplicacoes, lerTabelaMensalidade, mensalidadePorDias } from '@/lib/mensalidadePorDias'

const supabaseAdmin = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!,
  { auth: { autoRefreshToken: false, persistSession: false } }
)

// Sempre gerados no servidor com crypto (nunca Math.random no cliente) — a
// password e o código dos encarregados são segredos que o próprio código
// que os cria tem de poder mostrar uma vez, por isso são gerados aqui e
// devolvidos na resposta, nunca aceites do cliente.
const CHARS_PASSWORD = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789'

function gerarPasswordSegura(tamanho = 10): string {
  return Array.from({ length: tamanho }, () => CHARS_PASSWORD[randomInt(0, CHARS_PASSWORD.length)]).join('')
}

function gerarCodigoSeguro(): string {
  return String(randomInt(0, 10000)).padStart(4, '0')
}

// Sessão + papel (admin, secretaria ou professor) + centro da sessão, partilhado pelo POST
// e pelo GET. O papel vem da tabela staff (pelo id da sessão) e o centro do
// JWT — nunca do pedido. A secretaria tem as mesmas regras da direção.
async function autenticar() {
  const cookieStore = await cookies()
  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() { return cookieStore.getAll() },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value, options }) =>
            cookieStore.set(name, value, options)
          )
        },
      },
    }
  )

  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { erro: NextResponse.json({ error: 'Não autenticado.' }, { status: 401 }) }

  const { data: staffData } = await supabaseAdmin
    .from('staff')
    .select('role')
    .eq('id', user.id)
    .single()

  const papel = staffData?.role?.toLowerCase()
  if (papel !== 'admin' && papel !== 'secretaria' && papel !== 'professor') {
    return { erro: NextResponse.json({ error: 'Sem permissões para criar matrículas.' }, { status: 403 }) }
  }

  // Nunca confiar no centro_id do corpo do pedido — vem sempre da sessão,
  // para não deixar ninguém criar alunos noutro centro só por mudar o valor.
  const centro_id = user.app_metadata?.centro_id
  if (!centro_id) {
    return { erro: NextResponse.json({ error: 'Centro do utilizador não identificado.' }, { status: 403 }) }
  }

  return { papel, centro_id: centro_id as string, userId: user.id }
}

async function tabelaDoCentro(centro_id: string) {
  const { data } = await supabaseAdmin
    .from('config_centro')
    .select('precos_mensalidade_dias')
    .eq('id', centro_id)
    .single()
  return lerTabelaMensalidade(data?.precos_mensalidade_dias)
}

// Tabela de mensalidade por dias do centro da sessão, para o formulário
// mostrar (professor) ou pré-preencher (direção) o valor.
export async function GET() {
  const auth = await autenticar()
  if ('erro' in auth) return auth.erro
  const tabela = await tabelaDoCentro(auth.centro_id)
  const { data: cfg } = await supabaseAdmin
    .from('config_centro').select('valor_joia').eq('id', auth.centro_id).maybeSingle()
  const valorJoia = cfg?.valor_joia === null || cfg?.valor_joia === undefined ? null : Number(cfg.valor_joia)
  return NextResponse.json({ tabela, valorJoia }, { headers: { 'Cache-Control': 'no-store' } })
}

export async function POST(req: Request) {
  const auth = await autenticar()
  if ('erro' in auth) return auth.erro
  const { papel, centro_id, userId } = auth

  const {
    nome, nome_utilizador_override, data_nascimento, telefone_encarregado,
    email_encarregado, nif_encarregado, morada_encarregado, telemovel_aluno, ano_escolar, mensalidade_base,
    saida_autorizada, consentimento_ia, usa_app, avatar_url,
    dias_selecionados, sala_estudo, faz_explicacoes, semJoia, importado,
  } = await req.json()

  // data_nascimento passou a opcional (muitos centros não a têm) — só o nome
  // continua obrigatório aqui. ano_escolar é validado em separado a seguir.
  if (!nome) {
    return NextResponse.json({ error: 'Campos obrigatórios em falta.' }, { status: 400 })
  }

  // semJoia / importado: só booleanos (ou ausentes). Valida-se antes de criar
  // qualquer conta, para um pedido inválido nunca deixar nada para trás.
  for (const campo of [semJoia, importado]) {
    if (campo !== undefined && campo !== null && typeof campo !== 'boolean') {
      return NextResponse.json({ error: 'Pedido inválido: semJoia e importado têm de ser verdadeiro ou falso.' }, { status: 400 })
    }
  }

  // Modalidade: default sala_estudo=true/faz_explicacoes=false quando omitidos
  // (compatibilidade com chamadas antigas, scripts, e importação sem a coluna
  // nova), mas nunca as duas false — um aluno tem de ter pelo menos uma.
  const salaEstudoFinal = sala_estudo === undefined ? true : !!sala_estudo
  const explicacoesFinal = faz_explicacoes === undefined ? false : !!faz_explicacoes
  if (!salaEstudoFinal && !explicacoesFinal) {
    return NextResponse.json({ error: 'Define pelo menos uma modalidade (Sala de Estudo ou Explicações).' }, { status: 400 })
  }

  // avatar_url grava sempre só o CAMINHO no bucket "avatares", nunca um URL.
  // Por transição, aceita-se também um URL público antigo (normalizado para
  // caminho); um caminho ".." ou vindo de outro bucket/origem, ou que não
  // pertença à pasta deste centro, é recusado já aqui — nunca entra na BD.
  let avatarCaminho: string | null = null
  if (avatar_url) {
    const caminho = caminhoDoAvatar(avatar_url)
    if (!caminho) {
      return NextResponse.json({ error: 'Foto de perfil em formato inválido.' }, { status: 400 })
    }
    if (!caminho.startsWith(`${centro_id}/`)) {
      return NextResponse.json({ error: 'Foto de perfil não pertence a este centro.' }, { status: 400 })
    }
    avatarCaminho = caminho
  }

  // Dias do horário (distintos). O professor só pode enviar inteiros de 1 a 6;
  // a mensalidade dele calcula-se antes de criar qualquer conta.
  const diasFinais = diasDistintos(dias_selecionados)
  let mensalidadeProfessor = 0
  let avisoSemTabela = false
  if (papel === 'professor') {
    if (Array.isArray(dias_selecionados) && diasFinais.length !== new Set(dias_selecionados).size) {
      return NextResponse.json({ error: 'Dias de frequência inválidos.' }, { status: 400 })
    }
    const tabela = await tabelaDoCentro(centro_id)
    avisoSemTabela = !tabela
    mensalidadeProfessor = mensalidadePorDias(tabela, diasFinais, eSoExplicacoes(salaEstudoFinal, explicacoesFinal))
  }

  const password = gerarPasswordSegura()

  // ano_escolar é NOT NULL + CHECK (1-12) na base de dados — valida aqui para
  // nunca deixar o erro cru do Postgres chegar ao utilizador, e antes de criar
  // a conta de Auth para não deixar um utilizador órfão por reverter.
  const anoEscolarNum = Number(ano_escolar)
  if (!Number.isInteger(anoEscolarNum) || anoEscolarNum < 1 || anoEscolarNum > 12) {
    return NextResponse.json({ error: 'Ano Escolar em falta ou inválido (1 a 12).' }, { status: 400 })
  }

  // O aluno nunca dá o email — entra com um nome de utilizador (proteção de
  // dados). Gera-se aqui a partir do nome (ou do override do admin/import) e
  // compõe-se um email de fachada (@utilizador.invalid) só para satisfazer o
  // Supabase Auth, que exige email. Em colisão (nome de utilizador já usado
  // por qualquer aluno, de qualquer centro, porque o login é global),
  // tenta-se 2, 3, ... até MAX_TENTATIVAS_USERNAME — nunca confiando num
  // email vindo do cliente.
  const baseUsername = nome_utilizador_override
    ? normalizarUsernameManual(String(nome_utilizador_override))
    : gerarUsernameBase(nome)

  if (!baseUsername) {
    return NextResponse.json({ error: 'Não foi possível gerar um nome de utilizador a partir do nome indicado.' }, { status: 400 })
  }

  let novoId: string | null = null
  let nomeUtilizadorFinal: string | null = null
  let emailFinal: string | null = null

  for (let tentativa = 1; tentativa <= MAX_TENTATIVAS_USERNAME; tentativa++) {
    const candidato = candidatoUsername(baseUsername, tentativa)
    const emailCandidato = emailFachada(candidato)
    const { data: authData, error: authError } = await supabaseAdmin.auth.admin.createUser({
      email: emailCandidato,
      password,
      email_confirm: true,
    })

    if (!authError) {
      novoId = authData.user.id
      nomeUtilizadorFinal = candidato
      emailFinal = emailCandidato
      break
    }

    if (authError.code !== 'email_exists') {
      return NextResponse.json({ error: `Erro Auth: ${authError.message}` }, { status: 500 })
    }
    // email_exists: nome de utilizador já em uso — tenta o próximo candidato.
  }

  if (!novoId || !nomeUtilizadorFinal || !emailFinal) {
    return NextResponse.json({ error: 'Não foi possível gerar um nome de utilizador disponível. Tenta um nome de utilizador diferente.' }, { status: 409 })
  }

  const { error: metaError } = await supabaseAdmin.auth.admin.updateUserById(novoId, {
    app_metadata: { centro_id },
  })

  if (metaError) {
    await supabaseAdmin.auth.admin.deleteUser(novoId)
    return NextResponse.json({ error: `Erro ao definir permissões: ${metaError.message}` }, { status: 500 })
  }

  const { error: dbError } = await supabaseAdmin.from('alunos').insert({
    id: novoId,
    nome,
    email: emailFinal,
    data_nascimento: data_nascimento || null,
    telefone_encarregado,
    email_encarregado,
    telemovel_aluno,
    ano_escolar: anoEscolarNum,
    saida_autorizada,
    consentimento_ia,
    usa_app,
    avatar_url: avatarCaminho,
    centro_id,
    sala_estudo: salaEstudoFinal,
    faz_explicacoes: explicacoesFinal,
    criado_por: userId,
  })

  if (dbError) {
    // Reverter a criação do utilizador se o insert falhar
    await supabaseAdmin.auth.admin.deleteUser(novoId)
    return NextResponse.json({ error: `Erro DB: ${dbError.message}` }, { status: 500 })
  }

  // Mensalidade, NIF e morada vivem em alunos_faturacao (só admin/
  // secretaria, por RLS) — a tabela `alunos` já não tem estas colunas.
  // Upsert, não insert: nunca falha por a linha já existir (ex.: um pedido
  // repetido), e grava sempre com o centro_id da sessão do admin. Falhar
  // aqui é tratado como falha da criação: o aluno nunca pode ficar sem linha
  // de faturação nem a conta de Auth ficar órfã.
  // Professor: o valor do pedido é ignorado, calcula-se aqui pela tabela do
  // centro e pelos dias do horário. Direção: continua a valer o que escreve.
  const mensalidadeBaseNum = papel === 'professor' ? mensalidadeProfessor : Number(mensalidade_base)
  const { error: faturacaoError } = await supabaseAdmin.from('alunos_faturacao').upsert({
    aluno_id: novoId,
    centro_id,
    mensalidade_base: Number.isFinite(mensalidadeBaseNum) ? mensalidadeBaseNum : 0,
    nif_encarregado: nif_encarregado || null,
    morada_encarregado: morada_encarregado || null,
  }, { onConflict: 'aluno_id' })

  if (faturacaoError) {
    await supabaseAdmin.from('alunos').delete().eq('id', novoId)
    await supabaseAdmin.auth.admin.deleteUser(novoId)
    return NextResponse.json({ error: `Erro ao gravar faturação: ${faturacaoError.message}` }, { status: 500 })
  }

  // Jóia de inscrição: se o centro a tiver, cria-se a linha (valor do centro
  // neste momento, mês e ano de hoje em Lisboa) para qualquer papel. Falhar
  // aqui desfaz a matrícula toda, como a faturação: apaga-se o aluno (a
  // faturação cai em cascata) e a conta de login, para nunca ficar um aluno
  // sem jóia que devia ter.
  let joiaValor: number | null = null
  let joiaIsenta = false
  const { data: configJoia, error: configJoiaError } = await supabaseAdmin
    .from('config_centro').select('valor_joia').eq('id', centro_id).maybeSingle()
  if (configJoiaError) {
    await supabaseAdmin.from('alunos').delete().eq('id', novoId)
    await supabaseAdmin.auth.admin.deleteUser(novoId)
    return NextResponse.json({ error: `Erro ao ler a jóia do centro: ${configJoiaError.message}` }, { status: 500 })
  }
  if (configJoia?.valor_joia !== null && configJoia?.valor_joia !== undefined) {
    const [anoHoje, mesHoje] = getHojeLisboa().split('-').map(Number)
    const valorCentro = Number(configJoia.valor_joia)
    // semJoia: aluno que já frequentava o centro — a jóia nasce a 0 € e fica
    // registado o ajuste (valor do centro → 0, motivo, quem matriculou).
    const isenta = semJoia === true
    const valor = isenta ? 0 : valorCentro
    const { data: joiaCriada, error: joiaError } = await supabaseAdmin.from('joias').insert({
      centro_id, aluno_id: novoId, ano: anoHoje, mes: mesHoje, valor, origem: 'matricula', criado_por: userId,
    }).select('id').single()
    if (joiaError || !joiaCriada) {
      await supabaseAdmin.from('alunos').delete().eq('id', novoId)
      await supabaseAdmin.auth.admin.deleteUser(novoId)
      return NextResponse.json({ error: `Erro ao criar a jóia de inscrição: ${joiaError?.message}` }, { status: 500 })
    }
    if (isenta) {
      const { error: ajusteError } = await supabaseAdmin.from('joias_ajustes').insert({
        centro_id, joia_id: joiaCriada.id, valor_antes: valorCentro, valor_depois: 0,
        motivo: importado === true ? MOTIVO_JOIA_IMPORTADO : MOTIVO_JOIA_JA_FREQUENTAVA, ajustado_por: userId,
      })
      if (ajusteError) {
        await supabaseAdmin.from('joias').delete().eq('id', joiaCriada.id)
        await supabaseAdmin.from('alunos').delete().eq('id', novoId)
        await supabaseAdmin.auth.admin.deleteUser(novoId)
        return NextResponse.json({ error: `Erro ao registar a isenção da jóia: ${ajusteError.message}` }, { status: 500 })
      }
      joiaIsenta = true
    }
    joiaValor = valor
  }

  // O aluno (e a password gerada no servidor) já existem nesta altura — uma
  // falha nos horários não pode reverter a matrícula, porque a password só
  // é mostrada uma vez e perder-se-ia. Só avisa.
  let avisoHorarios: string | null = null
  if (diasFinais.length > 0) {
    const horarios = diasFinais.map((dia: number) => ({ aluno_id: novoId, dia_semana: dia, centro_id }))
    const { error: horariosError } = await supabaseAdmin.from('aluno_horarios').insert(horarios)
    if (horariosError) {
      avisoHorarios = 'O aluno foi criado, mas não foi possível gravar os dias de frequência. Define-os em "Editar Aluno".'
    }
  }

  // Mesma lógica: uma falha aqui não apaga o aluno — o admin ainda pode
  // gerar o código depois, na ficha.
  const codigo = gerarCodigoSeguro()
  const { error: codigoError } = await supabaseAdmin.rpc('definir_codigo_encarregado', {
    p_aluno_id: novoId,
    p_codigo: codigo,
  })

  return NextResponse.json(
    {
      ok: true,
      alunoId: novoId,
      nomeUtilizador: nomeUtilizadorFinal,
      password,
      codigo: codigoError ? null : codigo,
      avisoCodigo: codigoError
        ? 'O aluno foi criado, mas não foi possível gerar o código dos encarregados. Usa "Gerar código" na ficha do aluno.'
        : null,
      avisoHorarios,
      joia: joiaValor,
      joiaIsenta,
      mensalidadeBase: Number.isFinite(mensalidadeBaseNum) ? mensalidadeBaseNum : 0,
      avisoSemTabela: papel === 'professor' && avisoSemTabela,
    },
    { headers: { 'Cache-Control': 'no-store' } }
  )
}
