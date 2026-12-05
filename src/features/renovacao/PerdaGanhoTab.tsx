import { useState } from 'react'
import { ChevronLeft, ChevronRight, Download } from 'lucide-react'
import { usePerdaGanho, usePerdaGanhoResumo, type PerdaGanhoLinha } from '@/data/perdaGanho'
import type { Carteira } from '@/data/types'
import { Badge, Button, Card, Empty, ErrorState, Spinner, Stat, td, th } from '@/components/ui'
import { CarteiraBadge } from '@/components/badges'
import { addMonthsISO, brl, cn, competenciaLabel, dateBR, int, todayISO } from '@/lib/format'
import { exportarXlsx } from '@/lib/exportXlsx'
import { signedPct } from './shared'

/** Contratos suspensos ou cancelados que poderiam ser renovados no mês: o reajuste que não será realizado é a perda de ganho. */
export function PerdaGanhoTab() {
  const mesAtual = `${todayISO().slice(0, 7)}-01`
  const [competencia, setCompetencia] = useState(mesAtual)
  const lista = usePerdaGanho(competencia)
  const resumo = usePerdaGanhoResumo(competencia)

  if (lista.error) return <ErrorState error={lista.error} retry={() => void lista.refetch()} />
  const linhas = lista.data ?? []
  const r = resumo.data

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-1 rounded-lg border border-ink-200 bg-white">
          <button aria-label="Mês anterior" onClick={() => setCompetencia(addMonthsISO(competencia, -1))} className="rounded-l-lg p-2 hover:bg-ink-100"><ChevronLeft className="size-4" /></button>
          <span className="min-w-40 text-center text-sm font-medium">{competenciaLabel(competencia)}</span>
          <button aria-label="Próximo mês" onClick={() => setCompetencia(addMonthsISO(competencia, 1))} className="rounded-r-lg p-2 hover:bg-ink-100"><ChevronRight className="size-4" /></button>
        </div>
        {competencia !== mesAtual && <Button variant="ghost" size="sm" onClick={() => setCompetencia(mesAtual)}>Mês atual</Button>}
        <p className="min-w-0 flex-1 text-[13px] text-ink-500">Contratos <b>suspensos ou cancelados</b> cuja vigência vence no mês: poderiam ser renovados e reajustados, mas não serão. O ganho perdido é o valor mensal × a taxa do índice do perfil; sem perfil ou sem taxa no mês, usa a <b>média dos índices</b>.</p>
        <Button disabled={!linhas.length} onClick={() => void exportarXlsx(`profin-perda-de-ganho-${competencia.slice(0, 7)}`, linhas, COLUNAS, 'Perda de ganho')}><Download className="size-4" aria-hidden />Exportar</Button>
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Contratos" value={int(r?.qtd)} sub="suspensos e cancelados que vencem no mês" />
        <Stat label="Valor mensal em jogo" value={brl(r?.valor_mensal)} />
        <Stat label="Perda de ganho" value={brl(r?.ganho_perdido)} tone={r && r.ganho_perdido > 0 ? 'danger' : undefined} sub="reajuste que não será realizado" />
        <Stat label="Sem taxa no mês" value={int(r?.sem_taxa)} tone={r?.sem_taxa ? 'warn' : undefined} sub={r?.sem_taxa ? 'nenhum índice cadastrado até o mês: cadastre em Índices' : 'sem perfil ou sem taxa: usa a média dos índices'} />
      </div>

      <Card className="overflow-hidden">
        {lista.isLoading ? <Spinner /> : !linhas.length
          ? <Empty title={`Nenhum contrato suspenso ou cancelado vence em ${competenciaLabel(competencia)}`}>Só entram contratos com vigência a partir de 2026 e que não tenham renovação aberta no mês.</Empty>
          : (
            <div className="overflow-x-auto">
              <table className="w-full text-[13px]">
                <thead><tr className="border-b border-ink-100 bg-brand-25">
                  <th className={th}>Cliente</th><th className={th}>Contrato</th><th className={th}>Situação</th><th className={th}>Carteira</th><th className={th}>Vigência final</th>
                  <th className={cn(th, 'text-right')}>Valor mensal</th><th className={th}>Índice</th><th className={cn(th, 'text-right')}>Taxa</th><th className={cn(th, 'text-right')}>Valor novo (se renovado)</th><th className={cn(th, 'text-right')}>Ganho perdido</th>
                </tr></thead>
                <tbody>
                  {linhas.map((l) => (
                    <tr key={l.numero_contrato} className="border-b border-ink-100 last:border-0">
                      <td className={cn(td, 'font-medium')}>{l.cliente}</td>
                      <td className={cn(td, 'tabular')}>{l.numero_contrato}</td>
                      <td className={td}><Badge tone={l.situacao_contrato === 'Suspenso' ? 'warn' : 'neutral'}>{l.situacao_contrato}</Badge></td>
                      <td className={td}>{l.carteira ? <CarteiraBadge carteira={l.carteira as Carteira} /> : '—'}</td>
                      <td className={cn(td, 'tabular')}>{dateBR(l.vigencia_final)}</td>
                      <td className={cn(td, 'tabular text-right')}>{brl(l.valor_mensal)}</td>
                      <td className={td}>{l.indice ?? <span className="text-ink-400" title="Contrato sem perfil de renovação: usa a média dos índices">média</span>}</td>
                      <td className={cn(td, 'tabular text-right')}>{l.taxa == null ? <Badge tone="warn">sem taxa</Badge> : <>{signedPct(l.taxa)}{(l.taxa_origem === 'media_mes' || l.taxa_origem === 'media_ultimo_mes') && <span className="ml-1 text-[11px] text-ink-400" title={l.taxa_origem === 'media_mes' ? 'Média dos índices cadastrados no mês' : 'O mês ainda não tem índice: média do último mês cadastrado'}>{l.taxa_origem === 'media_mes' ? 'média' : 'média do último mês'}</span>}</>}</td>
                      <td className={cn(td, 'tabular text-right')}>{l.valor_novo_potencial == null ? '—' : brl(l.valor_novo_potencial)}</td>
                      <td className={cn(td, 'tabular text-right font-semibold text-danger-700')}>{l.ganho_perdido == null ? '—' : brl(l.ganho_perdido)}</td>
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

const COLUNAS = [
  { titulo: 'Cliente', valor: (l: PerdaGanhoLinha) => l.cliente, largura: 36 }, { titulo: 'Contrato', valor: (l: PerdaGanhoLinha) => l.numero_contrato },
  { titulo: 'Situação', valor: (l: PerdaGanhoLinha) => l.situacao_contrato }, { titulo: 'Carteira', valor: (l: PerdaGanhoLinha) => l.carteira },
  { titulo: 'Vigência final', valor: (l: PerdaGanhoLinha) => l.vigencia_final }, { titulo: 'Valor mensal', valor: (l: PerdaGanhoLinha) => l.valor_mensal },
  { titulo: 'Índice', valor: (l: PerdaGanhoLinha) => l.indice ?? 'média do mês' }, { titulo: 'Taxa', valor: (l: PerdaGanhoLinha) => l.taxa },
  { titulo: 'Valor novo se renovado', valor: (l: PerdaGanhoLinha) => l.valor_novo_potencial }, { titulo: 'Ganho perdido', valor: (l: PerdaGanhoLinha) => l.ganho_perdido },
]
