import { useSearchParams } from 'react-router-dom'
import { PageHeader } from '@/components/ui'
import { useAlertasPrazo } from '@/data/renovacaoMetricas'
import { AlertasTab } from '@/features/renovacao/AlertasTab'
import { HistoricoTab } from '@/features/renovacao/HistoricoTab'
import { IndicesTab } from '@/features/renovacao/IndicesTab'
import { PerfisTab } from '@/features/renovacao/PerfisTab'
import { MetricasTab } from '@/features/renovacao/MetricasTab'
import { PerdaGanhoTab } from '@/features/renovacao/PerdaGanhoTab'
import { PrazosTab } from '@/features/renovacao/PrazosTab'
import { ValoresServicoTab } from '@/features/renovacao/ValoresServicoTab'
import { PipelineTab } from '@/features/renovacao/PipelineTab'
import { cn } from '@/lib/format'
import { LinkInterno } from '@/components/links'

const ABAS = [
  { id: 'pipeline', label: 'Pipeline de renovação' },
  { id: 'prazos', label: 'Alertas de prazo' },
  { id: 'metricas', label: 'Métricas' },
  { id: 'valores', label: 'Valores por serviço' },
  { id: 'perda', label: 'Perda de ganho' },
  { id: 'contratos', label: 'Perfil dos contratos' },
  { id: 'historico', label: 'Histórico' },
  { id: 'indices', label: 'Índices' },
  { id: 'alertas', label: 'Alertas de vigência' },
] as const
type Aba = (typeof ABAS)[number]['id']

export default function Renovacoes() {
  const [params, setParams] = useSearchParams()
  const aba = (ABAS.find((a) => a.id === params.get('aba'))?.id ?? 'pipeline') as Aba
  const alertas = useAlertasPrazo().data ?? []
  const urgentes = alertas.filter((a) => a.nivel === 'vencido' || a.nivel === 'critico').length
  const trocar = (id: Aba) => setParams((p) => { p.set('aba', id); p.delete('renovacao'); return p })

  return (
    <div>
      <PageHeader title="Renovações de contrato"
        subtitle={<>Reajuste por índice, tipo de pagamento e modelo salvos por contrato, e o andamento de cada renovação pelas etapas do Financeiro. <LinkInterno to="/pipeline">Pipeline de cobrança</LinkInterno></>} />
      <div className="mb-4 flex gap-1 overflow-x-auto border-b border-ink-100" role="tablist">
        {ABAS.map((a) => (
          <button key={a.id} role="tab" aria-selected={aba === a.id} onClick={() => trocar(a.id)}
            className={cn('-mb-px whitespace-nowrap border-b-2 px-4 py-2 text-sm font-medium', aba === a.id ? 'border-brand-600 text-brand-700' : 'border-transparent text-ink-500 hover:text-ink-900')}>
            {a.label}{a.id === 'prazos' && urgentes > 0 && <span className="tabular ml-1.5 rounded-full bg-danger-700 px-1.5 text-[11px] font-semibold text-white">{urgentes}</span>}
          </button>
        ))}
      </div>
      {aba === 'pipeline' && <PipelineTab />}
      {aba === 'prazos' && <PrazosTab />}
      {aba === 'metricas' && <MetricasTab />}
      {aba === 'valores' && <ValoresServicoTab />}
      {aba === 'perda' && <PerdaGanhoTab />}
      {aba === 'contratos' && <PerfisTab />}
      {aba === 'historico' && <HistoricoTab />}
      {aba === 'indices' && <IndicesTab />}
      {aba === 'alertas' && <AlertasTab />}
    </div>
  )
}
