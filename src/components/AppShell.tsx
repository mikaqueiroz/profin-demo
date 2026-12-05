import { lazy, Suspense, useState } from 'react'
import { NavLink, Outlet, useLocation } from 'react-router-dom'
import { BookOpen, FilePlus2, FileSpreadsheet, ShieldCheck, FolderOpen, CalendarCheck, CalendarClock, CalendarRange, Columns3, Calculator, Receipt, Handshake, UserCheck, Percent, ScanSearch, TrendingDown, Gauge, FileText, Landmark, LayoutDashboard, LogOut, Menu, RefreshCcw, Settings, Upload, X } from 'lucide-react'
import { useAuth } from '@/auth/AuthProvider'
import type { Capability } from '@/auth/permissions'
import { DEMO_MODE } from '@/lib/env'
import { ROLE_LABEL } from '@/data/types'
import { cn, todayISO } from '@/lib/format'
import { ClienteDrawer } from '@/features/cliente/ClienteDrawer'
import { RenovacaoDrawer } from '@/features/renovacao/RenovacaoDrawer'
import { AvisoAnaliseFaturamento } from './AvisoAnaliseFaturamento'
import { AvisoVersaoBanco } from './AvisoVersaoBanco'
import { useFilaFechamento } from '@/data/faturamentoCalc'
import { Logo } from './Logo'
import { ErrorBoundary } from './ErrorBoundary'
// Só existe em desenvolvimento: em produção o bundler elimina o modo demo por completo.
const DemoBar = (import.meta.env.DEV || import.meta.env.MODE === 'demo') ? lazy(() => import('./DemoBar').then((m) => ({ default: m.DemoBar }))) : null

interface NavItem { to: string; label: string; icon: typeof LayoutDashboard; end?: boolean; cap?: Capability }
const NAV: Array<{ grupo: string; itens: NavItem[] }> = [
  { grupo: '', itens: [
    { to: '/', label: 'Dashboard', icon: LayoutDashboard, end: true },
  ] },
  { grupo: 'Contratos e serviços', itens: [
    { to: '/contratos/novo', label: 'Cadastrar novo contrato', icon: FilePlus2, cap: 'importar' },
    { to: '/contratos', label: 'Contratos', icon: FolderOpen, end: true },
  ] },
  { grupo: 'Cobrança', itens: [
    { to: '/pipeline', label: 'Pipeline de cobrança', icon: Columns3 },
    { to: '/notas-fiscais', label: 'Notas fiscais', icon: FileText },
    { to: '/cartorio', label: 'Cartório', icon: Landmark },
    { to: '/assessoria', label: 'Assessoria', icon: Handshake },
    { to: '/perdas', label: 'Perdas e PDD', icon: TrendingDown },
    { to: '/score', label: 'Score preditivo', icon: Gauge },
    { to: '/performance', label: 'Performance de novos', icon: UserCheck },
  ] },
  { grupo: 'Assiduidade', itens: [
    { to: '/faturamento', label: 'Faturamento do mês', icon: CalendarCheck },
    { to: '/renovacoes', label: 'Renovações de contrato', icon: RefreshCcw },
  ] },
  { grupo: 'Faturamento', itens: [
    { to: '/calculo-faturamento', label: 'Cálculo de faturamento', icon: Calculator },
    { to: '/analise-faturamento', label: 'Análise de faturamento', icon: ScanSearch },
    { to: '/contratos-anuais', label: 'Contratos anuais', icon: CalendarRange },
    { to: '/descontos', label: 'Descontos e isenções', icon: Percent },
    { to: '/medicoes', label: 'Medições de placas', icon: FileSpreadsheet },
  ] },
  { grupo: 'Gestão', itens: [
    { to: '/fechamento', label: 'Fechamento mensal', icon: CalendarClock },
    { to: '/fechamento-contabil', label: 'Fechamento contábil', icon: Receipt, cap: 'fechar' },
    { to: '/apuracao-impostos', label: 'Apuração de impostos', icon: Landmark, cap: 'fechar' },
    { to: '/importacoes', label: 'Importações', icon: Upload, cap: 'importar' },
    { to: '/integridade', label: 'Integridade dos vínculos', icon: ShieldCheck },
    { to: '/configuracoes', label: 'Configurações', icon: Settings, cap: 'configurar' },
  ] },
  { grupo: 'Ajuda', itens: [
    { to: '/manual', label: 'Manual do ProFin', icon: BookOpen },
  ] },
]

/** Selo no menu: quantos itens do mês em andamento ainda pedem atenção no Cálculo de faturamento (movimentações, serviços sem itens ou inativos, recálculo). Só para quem edita o faturamento. */
function PendenciasDoMes() {
  const { can } = useAuth()
  const fila = useFilaFechamento(`${todayISO().slice(0, 7)}-01`)
  if (DEMO_MODE || !can('importar') || !fila.data) return null
  const n = ['movimentacao', 'semitens', 'servico_inativo'].reduce((s, k) => s + (fila.data.get(k as 'movimentacao')?.qtd ?? 0), 0)
  if (!n) return null
  return <span className="ml-auto rounded-full bg-orange-100 px-1.5 py-0.5 text-[11px] font-semibold text-orange-800" title="Pendências do mês no Cálculo de faturamento (movimentações a revisar, serviços sem itens ou inativos)">{n}</span>
}

export function AppShell() {
  const { profile, can, signOut } = useAuth()
  const [aberto, setAberto] = useState(false)
  const { pathname } = useLocation()

  const nav = (
    <nav aria-label="Principal" className="flex flex-1 flex-col gap-5 overflow-y-auto px-3 py-4">
      {NAV.map((g) => {
        const itens = g.itens.filter((i) => !i.cap || can(i.cap))
        if (!itens.length) return null
        return (
          <div key={g.grupo || 'inicio'}>
            {g.grupo && <div className="mb-1 px-3 text-[11px] font-semibold uppercase tracking-wider text-ink-400">{g.grupo}</div>}
            <ul className="space-y-0.5">
              {itens.map((i) => (
                <li key={i.to}>
                  <NavLink to={i.to} end={i.end} onClick={() => setAberto(false)}
                    className={({ isActive }) => cn('flex items-center gap-2.5 rounded-lg px-3 py-2 text-[14px] font-medium transition-colors',
                      isActive ? 'bg-brand-100 text-brand-700' : 'text-ink-600 hover:bg-ink-100 hover:text-ink-900')}>
                    <i.icon className="size-[18px]" aria-hidden />{i.label}
                    {i.to === '/calculo-faturamento' && <PendenciasDoMes />}
                  </NavLink>
                </li>
              ))}
            </ul>
          </div>
        )
      })}
    </nav>
  )

  return (
    <div className="flex min-h-screen flex-col">
      {(import.meta.env.DEV || import.meta.env.MODE === 'demo') && DEMO_MODE && DemoBar && <Suspense fallback={null}><DemoBar /></Suspense>}
      <div className="flex min-h-0 flex-1">
        {/* Desktop */}
        <aside className="sticky top-0 hidden h-screen w-60 shrink-0 flex-col border-r border-ink-100 bg-white lg:flex print:!hidden">
          <div className="px-5 pb-1 pt-5"><Logo size={34} subtitle /></div>
          {nav}
          <UserBox nome={profile?.nome ?? profile?.email ?? ''} role={profile ? ROLE_LABEL[profile.role] : ''} onSignOut={() => void signOut()} />
        </aside>

        {/* Mobile */}
        <div className="fixed inset-x-0 top-0 z-30 flex h-14 items-center justify-between border-b border-ink-100 bg-white px-4 lg:hidden print:!hidden">
          <Logo size={28} />
          <button aria-label="Abrir menu" onClick={() => setAberto(true)} className="rounded-lg p-2 hover:bg-ink-100"><Menu className="size-5" /></button>
        </div>
        {aberto && (
          <div className="fixed inset-0 z-40 lg:hidden">
            <div className="absolute inset-0 bg-brand-950/30" onClick={() => setAberto(false)} aria-hidden />
            <aside className="absolute inset-y-0 left-0 flex w-72 flex-col bg-white shadow-xl">
              <div className="flex items-center justify-between px-5 pb-1 pt-4"><Logo size={30} /><button aria-label="Fechar menu" onClick={() => setAberto(false)} className="rounded-lg p-2 hover:bg-ink-100"><X className="size-5" /></button></div>
              {nav}
              <UserBox nome={profile?.nome ?? ''} role={profile ? ROLE_LABEL[profile.role] : ''} onSignOut={() => void signOut()} />
            </aside>
          </div>
        )}

        <main className="min-w-0 flex-1 px-5 pb-12 pt-20 lg:px-8 lg:pt-7">
          <AvisoVersaoBanco />
          <AvisoAnaliseFaturamento />
          <ErrorBoundary key={pathname}><Outlet /></ErrorBoundary>
        </main>
      </div>
      <ClienteDrawer />
      <RenovacaoDrawer />
    </div>
  )
}

function UserBox({ nome, role, onSignOut }: { nome: string; role: string; onSignOut: () => void }) {
  return (
    <div className="flex items-center gap-2.5 border-t border-ink-100 px-4 py-3">
      <div className="flex size-9 shrink-0 items-center justify-center rounded-full bg-brand-100 font-display text-[13px] font-semibold text-brand-700" aria-hidden>
        {nome.split(' ').filter(Boolean).slice(0, 2).map((p) => p[0]).join('').toUpperCase()}
      </div>
      <div className="min-w-0 flex-1">
        <div className="truncate text-[13px] font-medium">{nome}</div>
        <div className="truncate text-[12px] text-ink-500">{role}</div>
      </div>
      <button onClick={onSignOut} aria-label="Sair" title="Sair" className="rounded-lg p-2 text-ink-500 hover:bg-ink-100"><LogOut className="size-4" /></button>
    </div>
  )
}
