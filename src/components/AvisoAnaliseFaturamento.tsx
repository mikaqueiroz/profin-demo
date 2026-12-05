import { Link } from 'react-router-dom'
import { ScanSearch } from 'lucide-react'
import { useAuth } from '@/auth/AuthProvider'
import { useAnaliseFaturamentoAlerta } from '@/data/analiseFaturamento'
import { competenciaLabel, int } from '@/lib/format'

/** Aviso do dia da análise de faturamento: aparece a partir do dia 20 enquanto houver críticas sem conferir. */
export function AvisoAnaliseFaturamento() {
  const { can } = useAuth()
  const { data } = useAnaliseFaturamentoAlerta()
  if (!can('fechar') || !data || (data.status !== 'hoje' && data.status !== 'atrasada')) return null
  const atrasada = data.status === 'atrasada'
  return (
    <Link to="/analise-faturamento" className={`mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border px-4 py-2.5 text-[13px] ${atrasada ? 'border-danger-700/30 bg-danger-50 hover:bg-danger-50/70' : 'border-orange-200 bg-orange-50 hover:bg-orange-100'}`}>
      <span className="inline-flex items-center gap-2">
        <ScanSearch className={`size-4 ${atrasada ? 'text-danger-700' : 'text-orange-700'}`} aria-hidden />
        <b>{atrasada ? 'Análise de faturamento em atraso' : 'Hoje é dia de analisar o faturamento'}</b>
        <span className="text-ink-600">{competenciaLabel(data.competencia)}{atrasada ? ` · ${int(data.dias)} dia(s) depois do dia ${data.data_analise.slice(8)}` : ''}</span>
      </span>
      <span className="tabular font-semibold">{int(data.pendentes)} crítica(s) a conferir →</span>
    </Link>
  )
}
