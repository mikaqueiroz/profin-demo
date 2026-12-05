import { useMemo, useState } from 'react'
import { Download } from 'lucide-react'
import { useAuth } from '@/auth/AuthProvider'
import { useKpis, useRenovacaoHorizontes, useRenovacoes } from '@/data/queries'
import type { RenovacaoLinha } from '@/data/types'
import { Badge, Button, Card, Empty, ErrorState, Spinner, Stat, td, th, type Tone } from '@/components/ui'
import { JustificarModal } from '@/components/JustificarModal'
import { useClienteDrawer } from '@/features/cliente/ClienteDrawer'
import { brl, cn, dateBR, int, pct, todayISO } from '@/lib/format'
import { exportarXlsx } from '@/lib/exportXlsx'

type Alerta = 'todos' | 'vencida' | 'vence_30' | 'vence_60'
const ROTULO: Record<string, { texto: string; tom: Tone }> = {
  vencida: { texto: 'Vigência vencida', tom: 'danger' },
  vence_30: { texto: 'Vence em até 30 dias', tom: 'warn' },
  vence_60: { texto: 'Vence em 31–60 dias', tom: 'neutral' },
}

/** Indicador de renovação da documentação (7.5): vigências vencidas e a vencer, com exposição por horizonte. */
export function AlertasTab() {
  const { data, isLoading, error, refetch } = useRenovacoes()
  const k = useKpis().data
  const horizontes = useRenovacaoHorizontes().data
  const { can } = useAuth()
  const { open } = useClienteDrawer()
  const [filtro, setFiltro] = useState<Alerta>('todos')
  const [alvo, setAlvo] = useState<Parameters<typeof JustificarModal>[0]['alvo']>(null)

  const contagem = useMemo(() => {
    const c = { vencida: 0, vence_30: 0, vence_60: 0 }
    for (const r of data ?? []) if (r.alerta) c[r.alerta]++
    return c
  }, [data])

  const linhas = useMemo(() => (data ?? [])
    .filter((r) => (filtro === 'todos' ? !!r.alerta : r.alerta === filtro))
    .sort((a, b) => a.vigencia_final.localeCompare(b.vigencia_final)), [data, filtro])

  if (isLoading) return <Spinner />
  if (error) return <ErrorState error={error} retry={() => void refetch()} />

  const meta = k?.meta_renovacao ?? 0.98
  const Chip = ({ v, label, n }: { v: Alerta; label: string; n: number }) => (
    <button onClick={() => setFiltro(v)} aria-pressed={filtro === v}
      className={cn('rounded-lg border px-3 py-1.5 text-[13px] font-medium', filtro === v ? 'border-brand-600 bg-brand-100 text-brand-700' : 'border-ink-200 text-ink-600 hover:bg-ink-100')}>
      {label} <span className="tabular ml-1 text-ink-500">{n}</span>
    </button>
  )

  return (
    <div>
      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Renovação (vigência)" value={pct(k?.renovacao_pct)} sub={`Meta ${pct(meta, 0)}`} tone={(k?.renovacao_pct ?? 0) >= meta ? 'ok' : 'warn'} />
        <Stat label="Vigentes" value={int(k?.renovacao_vigentes)} />
        <Stat label="Vencidos (em atraso)" value={int(contagem.vencida)} tone={contagem.vencida ? 'danger' : undefined} />
        <Stat label="Vencem em até 60 dias" value={int(contagem.vence_30 + contagem.vence_60)} sub={`${int(contagem.vence_30)} em até 30 dias`} />
      </div>

      {horizontes && (
        <Card className="mb-4 p-4">
          <h2 className="mb-3 text-[13px] font-semibold uppercase tracking-wide text-ink-500">Valor mensal de contratos que vencem</h2>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
            {horizontes.map((h) => (
              <div key={h.ordem} className="rounded-lg bg-brand-25 p-3">
                <div className="text-[12px] font-medium text-ink-500">{h.rotulo}</div>
                <div className="tabular font-display text-[17px] font-medium">{brl(h.valor_mensal)}</div>
                <div className="text-[12px] text-ink-500">{int(h.qtd_contratos)} contrato(s)</div>
              </div>
            ))}
          </div>
        </Card>
      )}

      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Chip v="todos" label="Todos os alertas" n={contagem.vencida + contagem.vence_30 + contagem.vence_60} />
        <Chip v="vencida" label="Vencidos" n={contagem.vencida} />
        <Chip v="vence_30" label="Até 30 dias" n={contagem.vence_30} />
        <Chip v="vence_60" label="31 a 60 dias" n={contagem.vence_60} />
        <Button className="ml-auto" onClick={() => void exportarXlsx('profin-alertas-vigencia', linhas, COLUNAS, 'Vigências')}><Download className="size-4" aria-hidden />Exportar</Button>
      </div>

      <Card className="overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-[13px]">
            <thead><tr className="border-b border-ink-100 bg-brand-25">
              <th className={th}>Cliente</th><th className={th}>Contrato</th><th className={th}>Vigência final</th><th className={cn(th, 'text-right')}>Dias</th>
              <th className={cn(th, 'text-right')}>Valor mensal</th><th className={th}>Alerta</th><th className={th}>Vendedor</th><th className={th}>Justificativa</th>{can('excecoes') && <th className={th} />}
            </tr></thead>
            <tbody>
              {linhas.map((r) => <Linha key={r.numero_contrato} r={r} pode={can('excecoes')} onOpen={() => open(r.cnpj)}
                onJustificar={() => setAlvo({ numero_contrato: r.numero_contrato, cliente: r.cliente, competencia: `${todayISO().slice(0, 7)}-01`, tipo: 'RENOVACAO' })} />)}
            </tbody>
          </table>
        </div>
        {linhas.length === 0 && <Empty title="Nenhum contrato com alerta">Todos os contratos ativos têm vigência além de 60 dias.</Empty>}
      </Card>
      <JustificarModal alvo={alvo} onClose={() => setAlvo(null)} />
    </div>
  )
}

function Linha({ r, pode, onOpen, onJustificar }: { r: RenovacaoLinha; pode: boolean; onOpen: () => void; onJustificar: () => void }) {
  const a = r.alerta ? ROTULO[r.alerta] : null
  return (
    <tr className="border-b border-ink-100 last:border-0 hover:bg-brand-25">
      <td className={td}><button onClick={onOpen} className="text-left font-medium hover:text-brand-700 hover:underline">{r.cliente}</button></td>
      <td className={cn(td, 'tabular')}>{r.numero_contrato}</td>
      <td className={cn(td, 'tabular')}>{dateBR(r.vigencia_final)}</td>
      <td className={cn(td, 'tabular text-right font-medium', r.dias_para_vencer < 0 && 'text-danger-700')}>{r.dias_para_vencer < 0 ? `${-r.dias_para_vencer} atrás` : r.dias_para_vencer}</td>
      <td className={cn(td, 'tabular text-right')}>{brl(r.valor_mensal)}</td>
      <td className={td}>{a && <Badge tone={a.tom}>{a.texto}</Badge>}</td>
      <td className={td}>{r.vendedor ?? '—'}</td>
      <td className={cn(td, 'max-w-60 truncate text-ink-600')} title={r.justificativa ?? undefined}>{r.justificativa ?? ''}</td>
      {pode && <td className={cn(td, 'text-right')}><Button size="sm" onClick={onJustificar}>{r.justificativa ? 'Atualizar' : 'Justificar'}</Button></td>}
    </tr>
  )
}

const COLUNAS = [
  { titulo: 'Cliente', valor: (r: RenovacaoLinha) => r.cliente, largura: 34 },
  { titulo: 'CNPJ', valor: (r: RenovacaoLinha) => r.cnpj },
  { titulo: 'Contrato', valor: (r: RenovacaoLinha) => r.numero_contrato },
  { titulo: 'Vigência inicial', valor: (r: RenovacaoLinha) => r.vigencia_inicial },
  { titulo: 'Vigência final', valor: (r: RenovacaoLinha) => r.vigencia_final },
  { titulo: 'Dias para vencer', valor: (r: RenovacaoLinha) => r.dias_para_vencer },
  { titulo: 'Valor mensal', valor: (r: RenovacaoLinha) => r.valor_mensal },
  { titulo: 'Alerta', valor: (r: RenovacaoLinha) => (r.alerta ? ROTULO[r.alerta].texto : '') },
  { titulo: 'Vendedor', valor: (r: RenovacaoLinha) => r.vendedor },
  { titulo: 'Justificativa', valor: (r: RenovacaoLinha) => r.justificativa, largura: 40 },
]
