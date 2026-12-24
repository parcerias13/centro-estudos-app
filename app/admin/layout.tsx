'use client'

import { pl } from '@/lib/plural';
import Link from 'next/link'
import { usePathname, useSearchParams } from 'next/navigation'
import { useState, useEffect, useCallback, Suspense } from 'react'
import { supabase } from '@/lib/supabase'
import { subscreverMensagensLidas } from '@/lib/eventoMensagensAdmin'
import { subscreverNotasConfirmadas } from '@/lib/eventoNotasAdmin'
import { subscreverAlteracoesVistas } from '@/lib/eventoAlteracoesAdmin'
import { EVENTO_FICHAS_REVISTAS } from '@/lib/ficha/eventos'
import { contarFichasPorRever } from '@/lib/pedidos'
import { contarNotasPendentes } from '@/lib/notas'
import { contarAlteracoesPorVer } from '@/lib/alteracoes'
import { useSouProfessor } from '@/lib/useSouProfessor'
import { LayoutDashboard, Users, Calendar, Receipt, History, BookOpen, BarChart3, Wallet, GraduationCap, Shield, Settings, X, Menu, LogOut, MessageCircle, Inbox, UserCog, Clock, Star } from 'lucide-react'

const ROLE_ALLOWED_MENU: Record<string, string[]> = {
  professor: ['Hoje', 'Alunos', 'Agenda e notas', 'Disciplinas e materiais', 'Explicações', 'Os meus alunos', 'Horas de trabalho', 'O meu perfil'],
  secretaria: ['Hoje', 'Alunos', 'Agenda e notas', 'Extras do dia', 'Histórico', 'Mensagens', 'Pedidos', 'O meu perfil'],
}

// Agrupamento visual do menu (folha «Caderno»). Não decide permissões: quem vê o quê
// continua a ser ROLE_ALLOWED_MENU / o filtro por papel abaixo; um grupo sem itens
// visíveis não aparece.
const GRUPOS_MENU: { titulo: string; itens: string[] }[] = [
  { titulo: 'Dia a dia', itens: ['Hoje', 'Alunos', 'Agenda e notas', 'Explicações', 'As minhas explicações', 'Os meus alunos', 'As minhas horas', 'Extras do dia', 'Histórico'] },
  { titulo: 'Famílias', itens: ['Mensagens', 'Pedidos'] },
  { titulo: 'Dinheiro', itens: ['Pagamentos', 'Performance'] },
  { titulo: 'Centro', itens: ['Equipa', 'Gestão', 'Disciplinas e materiais', 'Horas de trabalho', 'O meu perfil'] },
]

// Lê ?professor= do URL (useSearchParams exige Suspense) para o realce de «As minhas explicações».
function LeitorProfessorUrl({ onChange }: { onChange: (valor: string | null) => void }) {
  const professor = useSearchParams().get('professor')
  useEffect(() => { onChange(professor) }, [professor, onChange])
  return null
}

export default function AdminLayout({
  children,
}: {
  children: React.ReactNode
}) {
  const [isMenuOpen, setIsMenuOpen] = useState(false)
  const [role, setRole] = useState<string | null>(null)
  const [centroId, setCentroId] = useState<string | null>(null)
  const [pendentesNotas, setPendentesNotas] = useState(0)
  const [mensagensNaoLidas, setMensagensNaoLidas] = useState(0)
  const [alteracoesPorVer, setAlteracoesPorVer] = useState(0)
  const [fichasPorRever, setFichasPorRever] = useState(0)
  const pathname = usePathname()
  // Admin com «Também dá aulas» (staff.tambem_professor): ganha a sua área de professora no menu.
  const { userId, tambemProfessor } = useSouProfessor()
  const [professorUrl, setProfessorUrl] = useState<string | null>(null)

  useEffect(() => {
    supabase.auth.getUser().then(({ data: { user } }) => {
      setRole(user?.app_metadata?.role?.toLowerCase() ?? null)
      setCentroId(user?.app_metadata?.centro_id ?? null)
    })
  }, [])

  // Badge "Mensagens" na sidebar — só conta mensagens da família ainda não
  // lidas pelo centro, do próprio centro do utilizador (nunca de outro).
  // Atualiza-se ao ganhar foco, a cada 30s enquanto o separador está
  // visível, e imediatamente quando a página de Mensagens marca conversas
  // como lidas (evento partilhado, sem acoplar as duas páginas).
  const carregarBadgeMensagens = useCallback(async (centro_id: string) => {
    const { count } = await supabase
      .from('mensagens')
      .select('id', { count: 'exact', head: true })
      .eq('centro_id', centro_id)
      .eq('autor', 'familia')
      .is('lida_pelo_centro_em', null)
    setMensagensNaoLidas(count || 0)
  }, [])

  useEffect(() => {
    if ((role !== 'admin' && role !== 'secretaria') || !centroId) return

    carregarBadgeMensagens(centroId)

    const aoFocar = () => carregarBadgeMensagens(centroId)
    window.addEventListener('focus', aoFocar)

    let intervalo: ReturnType<typeof setInterval> | null = null
    const geriIntervalo = () => {
      if (document.visibilityState === 'visible') {
        if (!intervalo) intervalo = setInterval(() => carregarBadgeMensagens(centroId), 30000)
      } else if (intervalo) {
        clearInterval(intervalo)
        intervalo = null
      }
    }
    geriIntervalo()
    document.addEventListener('visibilitychange', geriIntervalo)

    const cancelarEvento = subscreverMensagensLidas(() => carregarBadgeMensagens(centroId))

    return () => {
      window.removeEventListener('focus', aoFocar)
      document.removeEventListener('visibilitychange', geriIntervalo)
      if (intervalo) clearInterval(intervalo)
      cancelarEvento()
    }
  }, [role, centroId, carregarBadgeMensagens])

  // Badge "Agenda e notas" na sidebar (notas por confirmar) — só quem pode confirmar (admin, professor)
  // precisa de ver isto; a secretária vê a página mas nunca o selo. Sempre
  // filtrado por centro_id do utilizador (nunca conta de outro centro).
  // Mesmo padrão de atualização do badge de Mensagens: foco, 30s enquanto
  // visível, e imediatamente a seguir a confirmar notas (evento partilhado).
  const carregarBadgeNotas = useCallback(async (centro_id: string) => {
    setPendentesNotas(await contarNotasPendentes(supabase, centro_id))
  }, [])

  useEffect(() => {
    if ((role !== 'admin' && role !== 'professor') || !centroId) return

    carregarBadgeNotas(centroId)

    const aoFocar = () => carregarBadgeNotas(centroId)
    window.addEventListener('focus', aoFocar)

    let intervalo: ReturnType<typeof setInterval> | null = null
    const geriIntervalo = () => {
      if (document.visibilityState === 'visible') {
        if (!intervalo) intervalo = setInterval(() => carregarBadgeNotas(centroId), 30000)
      } else if (intervalo) {
        clearInterval(intervalo)
        intervalo = null
      }
    }
    geriIntervalo()
    document.addEventListener('visibilitychange', geriIntervalo)

    const cancelarEvento = subscreverNotasConfirmadas(() => carregarBadgeNotas(centroId))

    return () => {
      window.removeEventListener('focus', aoFocar)
      document.removeEventListener('visibilitychange', geriIntervalo)
      if (intervalo) clearInterval(intervalo)
      cancelarEvento()
    }
  }, [role, centroId, carregarBadgeNotas])

  // Selo "Pedidos" na sidebar (soma dos separadores Explicações e Fichas):
  // esta parte conta as alterações de explicações. Admin e secretaria (nunca o professor, que
  // não tem acesso à página). Conta alterações do centro ainda por ver
  // (vista_em nulo). Mesmo padrão de atualização dos selos de Mensagens e
  // Notas: logo ao montar, ao ganhar foco, a cada 30s enquanto visível, e
  // imediatamente a seguir a marcar alterações como vistas (evento partilhado).
  const carregarBadgeAlteracoes = useCallback(async (centro_id: string) => {
    setAlteracoesPorVer(await contarAlteracoesPorVer(supabase, centro_id))
  }, [])

  useEffect(() => {
    if ((role !== 'admin' && role !== 'secretaria') || !centroId) return

    carregarBadgeAlteracoes(centroId)

    const aoFocar = () => carregarBadgeAlteracoes(centroId)
    window.addEventListener('focus', aoFocar)

    let intervalo: ReturnType<typeof setInterval> | null = null
    const geriIntervalo = () => {
      if (document.visibilityState === 'visible') {
        if (!intervalo) intervalo = setInterval(() => carregarBadgeAlteracoes(centroId), 30000)
      } else if (intervalo) {
        clearInterval(intervalo)
        intervalo = null
      }
    }
    geriIntervalo()
    document.addEventListener('visibilitychange', geriIntervalo)

    const cancelarEvento = subscreverAlteracoesVistas(() => carregarBadgeAlteracoes(centroId))

    return () => {
      window.removeEventListener('focus', aoFocar)
      document.removeEventListener('visibilitychange', geriIntervalo)
      if (intervalo) clearInterval(intervalo)
      cancelarEvento()
    }
  }, [role, centroId, carregarBadgeAlteracoes])

  // Selo "Fichas por rever": pedidos pendentes (RLS: só direção e secretaria os leem).
  useEffect(() => {
    if ((role !== 'admin' && role !== 'secretaria') || !centroId) return
    let ativo = true
    const carregar = async () => {
      const n = await contarFichasPorRever(supabase, centroId)
      if (ativo) setFichasPorRever(n)
    }
    carregar()
    window.addEventListener('focus', carregar)
    window.addEventListener(EVENTO_FICHAS_REVISTAS, carregar)
    const intervalo = setInterval(() => { if (document.visibilityState === 'visible') carregar() }, 60000)
    return () => {
      ativo = false
      window.removeEventListener('focus', carregar)
      window.removeEventListener(EVENTO_FICHAS_REVISTAS, carregar)
      clearInterval(intervalo)
    }
  }, [role, centroId, pathname])

  // Itens do menu (nomes e rotas inalterados; o agrupamento está em GRUPOS_MENU)
  const menuItems = [
    { name: 'Hoje', href: '/admin', icon: LayoutDashboard },
    { name: 'Alunos', href: '/admin/alunos', icon: Users },
    { name: 'Agenda e notas', href: '/admin/agenda', icon: Calendar },
    { name: 'Extras do dia', href: '/admin/refeitorio', icon: Receipt },
    { name: 'Histórico', href: '/admin/historico', icon: History },
    { name: 'Mensagens', href: '/admin/mensagens', icon: MessageCircle },
    { name: 'Pedidos', href: '/admin/pedidos', icon: Inbox },
    { name: 'Disciplinas e materiais', href: '/admin/disciplinas', icon: BookOpen },
    { name: 'Explicações', href: '/admin/explicacoes', icon: GraduationCap },
    { name: 'As minhas explicações', href: `/admin/explicacoes?professor=${userId ?? ''}`, icon: GraduationCap },
    { name: 'Os meus alunos', href: '/admin/os-meus-alunos', icon: Star },
    { name: 'Performance', href: '/admin/performance', icon: BarChart3 },
    { name: 'Pagamentos', href: '/admin/pagamentos', icon: Wallet },
    { name: 'Equipa', href: '/admin/equipa', icon: Shield },
    { name: 'Gestão', href: '/admin/gestao', icon: Settings },
    { name: 'Horas de trabalho', href: '/admin/horas', icon: Clock },
    { name: 'As minhas horas', href: '/admin/horas', icon: Clock },
    { name: 'O meu perfil', href: '/admin/perfil', icon: UserCog },
  ]

  const visibleMenuItems =
    role === 'admin'
      ? menuItems.filter((item) => {
          // «As minhas explicações», «Os meus alunos» e «As minhas horas»: só com «Também dá aulas».
          if (item.name === 'As minhas explicações' || item.name === 'Os meus alunos' || item.name === 'As minhas horas') {
            return tambemProfessor && Boolean(userId)
          }
          return item.name !== 'O meu perfil' && item.name !== 'Horas de trabalho'
        })
      : role && ROLE_ALLOWED_MENU[role]
        ? menuItems.filter((item) => ROLE_ALLOWED_MENU[role].includes(item.name))
        : []

  const gruposVisiveis = GRUPOS_MENU
    .map((g) => ({
      titulo: g.titulo,
      itens: g.itens
        .map((nome) => visibleMenuItems.find((item) => item.name === nome))
        .filter((item): item is (typeof menuItems)[number] => Boolean(item)),
    }))
    .filter((g) => g.itens.length > 0)

  return (
    <div className="flex min-h-screen bg-page">

      {/* Overlay Mobile */}
      {isMenuOpen && (
        <div
          className="fixed inset-0 bg-primary/40 z-40 md:hidden"
          onClick={() => setIsMenuOpen(false)}
        />
      )}

      {/* Sidebar */}
      <aside className={`
        ${isMenuOpen ? 'flex' : 'hidden'}
        md:flex w-[232px] bg-sidebar-bg flex-col fixed h-full z-50 px-5 py-6 gap-4
      `}>
        <div className="flex justify-between items-center">
          <span className="font-serif text-2xl font-semibold tracking-[-0.01em] text-sidebar-text">StudyCloud</span>
          <button
            onClick={() => setIsMenuOpen(false)}
            aria-label="Fechar menu"
            className="md:hidden text-sidebar-text min-w-11 min-h-11 flex items-center justify-center rounded-lg focus-visible:outline-sidebar-text"
          ><X size={24} aria-hidden="true" /></button>
        </div>

        <Suspense fallback={null}><LeitorProfessorUrl onChange={setProfessorUrl} /></Suspense>
        <nav aria-label="Menu principal" className="flex-1 overflow-y-auto flex flex-col gap-[18px] custom-scrollbar">
          {gruposVisiveis.map((grupo) => (
            <div key={grupo.titulo} className="flex flex-col gap-0.5">
              <span className="text-xs text-sidebar-text-secondary px-3 pb-1.5">{grupo.titulo}</span>
              {grupo.itens.map((item) => {
                // Em /admin/explicacoes?professor=<o meu id> realça-se «As minhas explicações» e não «Explicações».
                const naMinhaAgenda = tambemProfessor && Boolean(userId) && pathname === '/admin/explicacoes' && professorUrl === userId
                const isActive = item.name === 'As minhas explicações'
                  ? naMinhaAgenda
                  : item.name === 'Explicações'
                    ? !naMinhaAgenda && Boolean(pathname?.startsWith('/admin/explicacoes'))
                    : pathname === item.href || (item.href !== '/admin' && pathname?.startsWith(item.href + '/'))
                const badge = item.name === 'Agenda e notas' && pendentesNotas > 0
                  ? pendentesNotas
                  : item.name === 'Mensagens' && mensagensNaoLidas > 0
                    ? mensagensNaoLidas
                    : item.name === 'Pedidos' && alteracoesPorVer + fichasPorRever > 0
                      ? alteracoesPorVer + fichasPorRever
                      : null
                const tituloBadge = item.name === 'Mensagens'
                  ? `${badge} ${pl(Number(badge), 'mensagem por ler', 'mensagens por ler')}`
                  : item.name === 'Pedidos'
                    ? `${badge} ${pl(Number(badge), 'pedido por tratar', 'pedidos por tratar')}`
                    : `${badge} ${pl(Number(badge), 'nota por confirmar', 'notas por confirmar')}`
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    onClick={() => setIsMenuOpen(false)}
                    title={badge !== null ? tituloBadge : undefined}
                    aria-current={isActive ? 'page' : undefined}
                    className={`flex items-center gap-3 px-3 py-[7px] min-h-11 md:min-h-0 rounded-lg transition-colors duration-150 focus-visible:outline-sidebar-text ${
                      isActive ? 'bg-white/10 text-white' : 'text-sidebar-text hover:bg-white/5'
                    }`}
                  >
                    <item.icon size={18} className="shrink-0" aria-hidden="true" />
                    <span className={`text-sm flex-1 ${isActive ? 'font-medium' : ''}`}>{item.name}</span>
                    {badge !== null && (
                      <span className="bg-danger text-on-danger text-xs font-semibold min-w-5 h-5 px-1.5 rounded-full shrink-0 flex items-center justify-center">
                        {badge}
                      </span>
                    )}
                  </Link>
                )
              })}
            </div>
          ))}
        </nav>

        <div className="pt-3 border-t border-white/10">
          <button
            onClick={async () => { await supabase.auth.signOut(); window.location.href = '/login'; }}
            className="flex items-center gap-2 min-h-9 px-3 text-[13px] text-sidebar-text-secondary hover:text-sidebar-text transition-colors duration-150 focus-visible:outline-sidebar-text"
          >
            <LogOut size={14} aria-hidden="true" /> Terminar sessão
          </button>
        </div>
      </aside>

      {/* Conteúdo Principal */}
      <main className="flex-1 md:ml-[232px] min-h-screen w-full">
        {/* Header Mobile */}
        <header className="md:hidden bg-page px-[18px] pt-5 pb-2 flex justify-between items-center sticky top-0 z-30">
          <span className="font-serif text-xl font-semibold text-primary">StudyCloud</span>
          <button
            onClick={() => setIsMenuOpen(true)}
            aria-label="Abrir menu"
            className="w-11 h-11 flex items-center justify-center bg-surface border border-field-border rounded-lg text-primary transition-colors duration-150 hover:bg-raised"
          >
            <Menu size={18} aria-hidden="true" />
          </button>
        </header>

        <div className="p-4 md:p-8">
          {children}
        </div>
      </main>
    </div>
  )
}
