import { lazy, Suspense } from 'react'
import { Navigate, Route, Routes } from 'react-router-dom'
import { useAuth } from './auth/AuthProvider'
import type { Capability } from './auth/permissions'
import { AppShell } from './components/AppShell'
import { Spinner } from './components/ui'
import { CONFIGURED } from './lib/env'
import Login from './pages/Login'

const Dashboard = lazy(() => import('./pages/Dashboard'))
const Pipeline = lazy(() => import('./pages/Pipeline'))
const NotasFiscais = lazy(() => import('./pages/NotasFiscais'))
const Cartorio = lazy(() => import('./pages/Cartorio'))
const Assessoria = lazy(() => import('./pages/Assessoria'))
const Perdas = lazy(() => import('./pages/Perdas'))
const Score = lazy(() => import('./pages/Score'))
const Performance = lazy(() => import('./pages/Performance'))
const Faturamento = lazy(() => import('./pages/Faturamento'))
const AnaliseFaturamento = lazy(() => import('./pages/AnaliseFaturamento'))
const FaturamentoCalculo = lazy(() => import('./pages/FaturamentoCalculo'))
const ContratosAnuais = lazy(() => import('./pages/ContratosAnuais'))
const Contratos = lazy(() => import('./pages/Contratos'))
const ContratoNovo = lazy(() => import('./pages/ContratoNovo'))
const Renovacoes = lazy(() => import('./pages/Renovacoes'))
const Concessoes = lazy(() => import('./pages/Concessoes'))
const Medicoes = lazy(() => import('./pages/Medicoes'))
const Integridade = lazy(() => import('./pages/Integridade'))
const Fechamento = lazy(() => import('./pages/Fechamento'))
const FechamentoContabil = lazy(() => import('./pages/FechamentoContabil'))
const ApuracaoImpostos = lazy(() => import('./pages/ApuracaoImpostos'))
const Importacoes = lazy(() => import('./pages/Importacoes'))
const Configuracoes = lazy(() => import('./pages/Configuracoes'))
const Manual = lazy(() => import('./pages/Manual'))

function Guard({ cap, children }: { cap: Capability; children: React.ReactNode }) {
  const { can } = useAuth()
  return can(cap) ? <>{children}</> : <Navigate to="/" replace />
}

export default function App() {
  const { state } = useAuth()

  if (!CONFIGURED) {
    return (
      <div className="mx-auto mt-24 max-w-lg rounded-2xl border border-ink-100 p-8">
        <h1 className="text-xl font-semibold">ProFin não configurado</h1>
        <p className="mt-2 text-sm text-ink-600">Defina <code>VITE_SUPABASE_URL</code> e <code>VITE_SUPABASE_ANON_KEY</code> (veja <code>.env.example</code> e o README).</p>
      </div>
    )
  }
  if (state.status === 'loading') return <Spinner label="Carregando o ProFin…" />
  if (state.status === 'signedOut') return <Login error={state.error} />

  return (
    <Suspense fallback={<Spinner />}>
      <Routes>
        <Route element={<AppShell />}>
          <Route index element={<Dashboard />} />
          <Route path="pipeline" element={<Pipeline />} />
          <Route path="notas-fiscais" element={<NotasFiscais />} />
          <Route path="cartorio" element={<Cartorio />} />
          <Route path="assessoria" element={<Assessoria />} />
          <Route path="perdas" element={<Perdas />} />
          <Route path="score" element={<Score />} />
          <Route path="performance" element={<Performance />} />
          <Route path="faturamento" element={<Faturamento />} />
          <Route path="analise-faturamento" element={<AnaliseFaturamento />} />
          <Route path="calculo-faturamento" element={<FaturamentoCalculo />} />
          <Route path="contratos-anuais" element={<ContratosAnuais />} />
          <Route path="contratos" element={<Contratos />} />
          <Route path="contratos/novo" element={<Guard cap="importar"><ContratoNovo /></Guard>} />
          <Route path="renovacoes" element={<Renovacoes />} />
          <Route path="descontos" element={<Concessoes />} />
          <Route path="medicoes" element={<Medicoes />} />
          <Route path="integridade" element={<Integridade />} />
          <Route path="fechamento" element={<Fechamento />} />
          <Route path="fechamento-contabil" element={<Guard cap="fechar"><FechamentoContabil /></Guard>} />
          <Route path="apuracao-impostos" element={<Guard cap="fechar"><ApuracaoImpostos /></Guard>} />
          <Route path="importacoes" element={<Guard cap="importar"><Importacoes /></Guard>} />
          <Route path="manual" element={<Manual />} />
          <Route path="manual/:slug" element={<Manual />} />
          <Route path="configuracoes" element={<Guard cap="configurar"><Configuracoes /></Guard>} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
    </Suspense>
  )
}
