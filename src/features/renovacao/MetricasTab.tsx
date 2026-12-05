import { useState } from 'react'
import { ChevronLeft, ChevronRight, Download } from 'lucide-react'
import { useSearchParams } from 'react-router-dom'
import { useRenovacaoIsentos, useRenovacaoMetricas, type RenovacaoIsento } from '@/data/renovacaoMetricas'
import { Badge, Button, Card, CardHeader, Empty, ErrorState, Spinner, Stat, td, th } from '@/components/ui'
import { useClienteDrawer } from '@/features/cliente/ClienteDrawer'
import { brl, cn, dateBR, int, monthShort, pct } from '@/lib/format'
import { exportarXlsx } from '@/lib/exportXlsx'

const pc2 = (v: number | null | undefined) => (v == null ? '—' : `${(v * 100).toFixed(2).replace('.', ',')}%`)

function Barra({ valor, meta, rotulo }: { valor: number; meta: number; rotulo: string }) {
  const p = meta > 0 ? valor / meta : 0
  return (
    <div>
      <div className="mb-1 flex items-baseline justify-between text-[13px]"><span className="font-medium">{rotulo}</span><span className="tabular text-ink-600">{brl(valor)} de {brl(meta)} · <b>{pct(p, 0)}</b></span></div>
      <div className="h-2.5 rounded bg-ink-100"><div className={cn('h-2.5 rounded', p >= 1 ? 'bg-lime-500' : p >= 0.8 ? 'bg-yellow-400' : 'bg-brand-600')} style={{ width: `${Math.min(100, Math.max(p > 0 ? 2 : 0, p * 100))}%` }} /></div>
    </div>
  )
}

/** Métricas de renovação de contratos do ano: meta de valor total, médias, taxa aplicada, não renovados e isentos. */
export function MetricasTab() {
  const [ano, setAno] = useState(new Date().getFullYear())
  const m = useRenovacaoMetricas(ano)
  const isentos = useRenovacaoIsentos()
  const { open } = useClienteDrawer()
  const [, setParams] = useSearchParams()

  if (m.isLoading) return <Spinner />
  if (m.error || !m.data) return <ErrorState error={m.error} retry={() => void m.refetch()} />
  const d = m.data

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex items-center gap-1 rounded-lg border border-ink-200 bg-white">
          <button aria-label="Ano anterior" onClick={() => setAno(ano - 1)} className="rounded-l-lg p-2 hover:bg-ink-100"><ChevronLeft className="size-4" /></button>
          <span className="tabular min-w-20 text-center text-sm font-medium">{ano}</span>
          <button aria-label="Próximo ano" onClick={() => setAno(ano + 1)} className="rounded-r-lg p-2 hover:bg-ink-100"><ChevronRight className="size-4" /></button>
        </div>
        <p className="min-w-0 flex-1 text-[13px] text-ink-500">Renovações concluídas de janeiro até o mês atual. As metas ficam em Configurações → Parâmetros → Renovação.</p>
      </div>

      <Card className="p-4">
        <div className="grid gap-4 lg:grid-cols-2">
          <Barra rotulo="Meta de valor total do ano (reajuste realizado)" valor={d.reajuste_realizado} meta={d.meta_valor_total} />
          <Barra rotulo={`Meta acumulada até o mês (${brl(d.meta_mensal)} por mês)`} valor={d.reajuste_realizado} meta={d.meta_acumulada} />
        </div>
      </Card>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Contratos renovados" value={`${int(d.renovados)} de ${int(d.elegiveis)}`} sub={`taxa de renovação ${pct(d.taxa_renovacao, 0)}`} tone="ok" />
        <Stat label="Média de renovações por mês" value={d.media_renovados_mes == null ? '—' : d.media_renovados_mes.toFixed(1).replace('.', ',')} sub={`${d.media_elegiveis_mes == null ? '—' : d.media_elegiveis_mes.toFixed(1).replace('.', ',')} elegíveis por mês`} />
        <Stat label="Taxa média aplicada" value={pc2(d.taxa_media_aplicada)} sub={`ponderada pelo valor: ${pc2(d.taxa_media_ponderada)}`} tone="brand" />
        <Stat label="Reajuste realizado" value={brl(d.reajuste_realizado)} sub={`${brl(d.valor_antigo_renovado)} → ${brl(d.valor_novo_renovado)}`} />
        <Stat label="Clientes não renovados" value={int(d.nao_renovados.clientes)} tone={d.nao_renovados.qtd ? 'danger' : undefined}
          sub={`${int(d.nao_renovados.qtd)} contrato(s): ${int(d.nao_renovados.suspensos)} suspenso(s) · ${int(d.nao_renovados.cancelados)} cancelado(s)`} onClick={() => setParams((p) => { p.set('aba', 'perda'); return p })} />
        <Stat label="Perda de ganho" value={brl(d.nao_renovados.ganho_perdido)} tone={d.nao_renovados.ganho_perdido > 0 ? 'danger' : undefined} sub={`${brl(d.nao_renovados.valor_mensal)} de valor mensal sem renovação`} />
        <Stat label="Clientes isentos de renovação" value={int(d.isentos.clientes)} sub={`${int(d.isentos.qtd)} contrato(s) · ${brl(d.isentos.valor_mensal)} por mês`} />
        <Stat label="Isenções de valor" value={int(d.isencoes_valor.qtd)} sub={`renovam só o período · ${brl(d.isencoes_valor.ganho_nao_realizado)} de reajuste não realizado`} />
      </div>

      <Card className="overflow-hidden">
        <CardHeader title="Mês a mês" subtitle="Meses futuros ficam em branco." />
        <div className="overflow-x-auto px-2 pb-3">
          <table className="w-full text-[13px]">
            <thead><tr className="border-b border-ink-100">
              <th className={th}>Mês</th><th className={cn(th, 'text-right')}>Elegíveis</th><th className={cn(th, 'text-right')}>Renovados</th><th className={cn(th, 'text-right')}>Taxa de renovação</th>
              <th className={cn(th, 'text-right')}>Taxa média aplicada</th><th className={cn(th, 'text-right')}>Reajuste realizado</th><th className={cn(th, 'text-right')}>Meta do mês</th>
              <th className={cn(th, 'text-right')}>Não renovados</th><th className={cn(th, 'text-right')}>Perda de ganho</th>
            </tr></thead>
            <tbody>
              {d.por_mes.map((x) => (
                <tr key={x.competencia} className={cn('border-b border-ink-100 last:border-0', x.futuro && 'text-ink-300')}>
                  <td className={cn(td, 'font-medium')}>{monthShort(x.competencia)}</td>
                  <td className={cn(td, 'tabular text-right')}>{x.futuro ? '' : int(x.elegiveis)}</td>
                  <td className={cn(td, 'tabular text-right')}>{x.futuro ? '' : int(x.renovados)}</td>
                  <td className={cn(td, 'tabular text-right')}>{x.futuro ? '' : pct(x.taxa_renovacao, 0)}</td>
                  <td className={cn(td, 'tabular text-right')}>{x.futuro ? '' : pc2(x.taxa_media)}</td>
                  <td className={cn(td, 'tabular text-right', !x.futuro && x.reajuste >= d.meta_mensal && 'font-semibold text-cyan-700')}>{x.futuro ? '' : brl(x.reajuste)}</td>
                  <td className={cn(td, 'tabular text-right')}>{x.futuro ? '' : brl(d.meta_mensal)}</td>
                  <td className={cn(td, 'tabular text-right')}>{x.futuro ? '' : int(x.nao_renovados)}</td>
                  <td className={cn(td, 'tabular text-right', !x.futuro && x.perda_ganho > 0 && 'text-danger-700')}>{x.futuro ? '' : brl(x.perda_ganho)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <Card className="overflow-hidden">
        <CardHeader title="Clientes isentos de renovação" subtitle="Contratos marcados como isentos no Perfil dos contratos: não abrem renovação, não geram perda de ganho nem alerta de prazo."
          action={<Button disabled={!isentos.data?.length} onClick={() => void exportarXlsx('profin-isentos-renovacao', isentos.data ?? [], COLUNAS_ISENTOS, 'Isentos')}><Download className="size-4" aria-hidden />Exportar</Button>} />
        {!(isentos.data ?? []).length
          ? <Empty title="Nenhum contrato isento de renovação">Marque “Isento de renovação” no Perfil dos contratos.</Empty>
          : (
            <div className="overflow-x-auto">
              <table className="w-full text-[13px]">
                <thead><tr className="border-b border-ink-100 bg-brand-25"><th className={th}>Cliente</th><th className={th}>Contrato</th><th className={th}>Situação</th><th className={th}>Vigência final</th><th className={cn(th, 'text-right')}>Valor mensal</th></tr></thead>
                <tbody>
                  {(isentos.data ?? []).map((i) => (
                    <tr key={i.numero_contrato} className="border-b border-ink-100 last:border-0">
                      <td className={td}><button onClick={() => open(i.cnpj)} className="text-left font-medium hover:text-brand-700 hover:underline">{i.cliente}</button></td>
                      <td className={cn(td, 'tabular')}>{i.numero_contrato}</td>
                      <td className={td}><Badge tone={i.situacao_contrato === 'Ativo' ? 'ok' : i.situacao_contrato === 'Suspenso' ? 'warn' : 'neutral'}>{i.situacao_contrato}</Badge></td>
                      <td className={cn(td, 'tabular')}>{dateBR(i.vigencia_final)}</td>
                      <td className={cn(td, 'tabular text-right')}>{brl(i.valor_mensal)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
      </Card>
    </div>
  )
}

const COLUNAS_ISENTOS = [
  { titulo: 'Cliente', valor: (i: RenovacaoIsento) => i.cliente, largura: 36 }, { titulo: 'Contrato', valor: (i: RenovacaoIsento) => i.numero_contrato },
  { titulo: 'Situação', valor: (i: RenovacaoIsento) => i.situacao_contrato }, { titulo: 'Vigência final', valor: (i: RenovacaoIsento) => i.vigencia_final },
  { titulo: 'Valor mensal', valor: (i: RenovacaoIsento) => i.valor_mensal },
]
