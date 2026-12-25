import { createServerClient } from '@supabase/ssr'
import { NextResponse, type NextRequest } from 'next/server'

const ROLE_ALLOWED_PATHS: Record<string, string[]> = {
  professor: ['/admin/notas', '/admin/agenda', '/admin/disciplinas', '/admin/explicacoes', '/admin/perfil', '/admin/horas', '/admin/os-meus-alunos', '/admin/refeitorio/atividades'],
  secretaria: ['/admin/alunos', '/admin/notas', '/admin/agenda', '/admin/refeitorio', '/admin/historico', '/admin/relatorio', '/admin/mensagens', '/admin/pedidos', '/admin/perfil'],
}

// Caminhos que um papel só pode ver exatamente (nunca subcaminhos) — para o
// professor não arrastar /admin/alunos/editar, /extrato ou /novo só por
// partilharem o prefixo de /admin/alunos. Mensalidade, preços e contactos do
// encarregado vivem todos fora destes (o /editar abre ao professor mas esconde
// a faturação). /novo está aberto: o professor cria
// matrículas, mas a mensalidade é sempre calculada no servidor.
const ROLE_ALLOWED_EXACT_PATHS: Record<string, string[]> = {
  professor: ['/admin/alunos', '/admin/alunos/ficha', '/admin/alunos/novo', '/admin/alunos/editar', '/admin/relatorio'],
}

// Subcaminhos bloqueados mesmo dentro de um prefixo já permitido — a área de
// Séries (/admin/explicacoes/series) é só admin; o professor tem
// '/admin/explicacoes' na lista normal (para a sua própria agenda), que de
// outra forma deixaria passar este subcaminho por prefixo.
const ROLE_BLOCKED_SUBPATHS: Record<string, string[]> = {
  professor: ['/admin/explicacoes/series'],
}

function isPathBlocked(pathname: string, blockedPaths: string[] = []) {
  return blockedPaths.some(
    (blocked) => pathname === blocked || pathname.startsWith(blocked + '/')
  )
}

function isPathAllowed(pathname: string, allowedPaths: string[], allowedExactPaths: string[] = []) {
  // "/admin" (raiz, dashboard) é sempre permitido a qualquer role reconhecido
  if (pathname === '/admin') return true
  if (allowedExactPaths.includes(pathname)) return true
  return allowedPaths.some(
    (allowed) => pathname === allowed || pathname.startsWith(allowed + '/')
  )
}

export async function middleware(request: NextRequest) {
  // Página pública da ficha (link pessoal, sem sessão). Só /ficha/...; nada mais.
  if (request.nextUrl.pathname.startsWith('/ficha/')) {
    return NextResponse.next()
  }

  let response = NextResponse.next({
    request: {
      headers: request.headers,
    },
  })

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        get(name: string) {
          return request.cookies.get(name)?.value
        },
        set(name: string, value: string, options: any) {
          request.cookies.set({ name, value, ...options })
          response = NextResponse.next({
            request: {
              headers: request.headers,
            },
          })
          response.cookies.set({ name, value, ...options })
        },
        remove(name: string, options: any) {
          request.cookies.set({ name, value: '', ...options })
          response = NextResponse.next({
            request: {
              headers: request.headers,
            },
          })
          response.cookies.set({ name, value: '', ...options })
        },
      },
    }
  )

  // Recupera o utilizador atual para validar a sessão
  const { data: { user } } = await supabase.auth.getUser()

  // Aluno bloqueado no Auth (ban) com a sessão ainda aberta: o getUser() acima
  // já falha, mas o token (assinado) ainda vale para ler a própria linha por
  // RLS — assim sabe-se que foi desativado e mostra-se a mensagem certa em
  // vez de um login sem explicação.
  if (!user && !request.nextUrl.pathname.startsWith('/login') && !request.nextUrl.pathname.startsWith('/recuperar')) {
    const { data: { session } } = await supabase.auth.getSession()
    if (session?.user && !session.user.app_metadata?.role) {
      const { data: estado } = await supabase.from('alunos').select('ativo, apagado_em').eq('id', session.user.id).maybeSingle()
      if (estado && (estado.ativo === false || estado.apagado_em)) {
        await supabase.auth.signOut()
        const redirecionar = NextResponse.redirect(new URL('/login?conta=desativada', request.url))
        response.cookies.getAll().forEach((c) => redirecionar.cookies.set(c))
        return redirecionar
      }
    }
  }

  // LÓGICA DE REDIRECIONAMENTO
  // Se não houver utilizador e não estiver na página de login ou na de recuperar password, força o redirecionamento
  if (!user && !request.nextUrl.pathname.startsWith('/login') && !request.nextUrl.pathname.startsWith('/recuperar')) {
    return NextResponse.redirect(new URL('/login', request.url))
  }

  // LabAI desativado (lib/features.ts) — /aluno/lab e subcaminhos nunca
  // carregam, para nenhum papel. Ver LABAI_PENDENTE.md antes de reativar.
  if (request.nextUrl.pathname === '/aluno/lab' || request.nextUrl.pathname.startsWith('/aluno/lab/')) {
    return NextResponse.redirect(new URL('/', request.url))
  }

  // Aluno (sem role no JWT) desativado ou apagado com a sessão ainda aberta:
  // o ban do Auth só impede novos logins/refreshes, por isso confirma-se aqui
  // o estado e sai-se da sessão. Staff (com role) nunca passa por esta query.
  if (
    user && !user.app_metadata?.role &&
    !request.nextUrl.pathname.startsWith('/login') && !request.nextUrl.pathname.startsWith('/recuperar')
  ) {
    const { data: estado } = await supabase.from('alunos').select('ativo, apagado_em').eq('id', user.id).maybeSingle()
    if (estado && (estado.ativo === false || estado.apagado_em)) {
      await supabase.auth.signOut()
      const redirecionar = NextResponse.redirect(new URL('/login?conta=desativada', request.url))
      response.cookies.getAll().forEach((c) => redirecionar.cookies.set(c))
      return redirecionar
    }
  }

  // Verificação de role para /admin/* via JWT (app_metadata) — sem query à base de dados
  if (user && request.nextUrl.pathname.startsWith('/admin')) {
    const role = user.app_metadata?.role?.toLowerCase()

    if (role === 'admin') {
      // acesso total
    } else if (role === 'professor' || role === 'secretaria') {
      const bloqueado = isPathBlocked(request.nextUrl.pathname, ROLE_BLOCKED_SUBPATHS[role])
      if (bloqueado || !isPathAllowed(request.nextUrl.pathname, ROLE_ALLOWED_PATHS[role], ROLE_ALLOWED_EXACT_PATHS[role])) {
        // Um subcaminho bloqueado de /admin/alunos (editar, extrato, novo)
        // volta para a lista, não para o dashboard — é de lá que se chegou.
        const destino = bloqueado
          ? '/admin/explicacoes'
          : request.nextUrl.pathname.startsWith('/admin/alunos/') ? '/admin/alunos' : '/admin'
        return NextResponse.redirect(new URL(destino, request.url))
      }
    } else {
      return NextResponse.redirect(new URL('/login', request.url))
    }
  }

  return response
}

export const config = {
  matcher: [
    /*
     * Aplica-se a todas as rotas exceto:
     * - api routes
     * - _next/static (ficheiros estáticos)
     * - _next/image (otimização de imagem)
     * - favicon.ico e imagens (svg, png, etc.)
     */
    '/((?!api|_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)',
  ],
}