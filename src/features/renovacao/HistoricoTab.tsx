import { useMemo, useState } from 'react'
import { Download } from 'lucide-react'
import { useRenovacaoCiclos } from '@/data/queries'
import type { RenovacaoCiclo } from '@/data/types'
import { Badge, Button, Card, Empty, ErrorState, Select, Spinner, Stat, td, th } from '@/components/ui'
import { brl, cn, dateBR, int } from '@/lib/format'
import { exportarXlsx } from '@/lib/exportXlsx'
import { signedPct, useRenovacaoDrawer } from './shared'

/** Substitui a aba “Histórico de Renovações” da planilha: gerado sozinho a cada renovação concluída. */
export function HistoricoTab() {
  const { data, isLoading, error, refetch } = useRenovacaoCiclos()
  const { open } = useRenovacaoDrawer()
  const [ano, setAno] = useState('')
  const [indice, setIndice] = useState('')

  const renovados = useMemo(() => (data ?? []).filter((c) => c.status === 'renovado'), [data])
  const anos = useMemo(() => [...new Set(renovados.map((c) => c.competencia.slice(0, 4)))].sort().reverse(), [renovados])
  const linhas = useMemo(() => renovados.filter((c) => (!ano || c.competencia.startsWith(ano)) && (!indice || c.indice === indice)), [renovados, ano, indice])

  const tot = useMemo(() => {
    const antigo = linhas.reduce((s, c) => s + c.valor_antigo, 0)
    const novo = linhas.reduce((s, c) => s + (c.valor_novo ?? c.valor_antigo), 0)
    return { antigo, novo, ganho: novo - antigo, pct: antigo ? novo / antigo - 1 : null }
  }, [linhas])

  if (isLoading) return <Spinner />
  if (error) return <ErrorState error={error} retry={() => void refetch()} />

  return (
    <div>
      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Renovações concluídas" value={int(linhas.length)} />
        <Stat label="Valor antigo" value={brl(tot.antigo)} />
        <Stat label="Valor novo" value={brl(tot.novo)} tone="brand" />
        <Stat label="Ganho com reajuste" value={brl(tot.ganho)} sub={`variação ${signedPct(tot.pct)}`} tone="ok" />
      </div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Select value={ano} onChange={(e) => setAno(e.target.value)} className="w-32" aria-label="Ano"><option value="">Todos os anos</option>{anos.map((a) => <option key={a}>{a}</option>)}</Select>
        <Select value={indice} onChange={(e) => setIndice(e.target.value)} className="w-36" aria-label="Índice"><option value="">Todo índice</option><option>IGP-M</option><option>IPCA</option><option>INPC</option><option>IPC</option><option>Sem índice</option></Select>
        <Button className="ml-auto" onClick={() => void exportarXlsx('profin-historico-renovacoes', linhas, COLUNAS, 'Histórico')}><Download className="size-4" aria-hidden />Exportar</Button>
      </div>
      <Card className="overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-[13px]">
            <thead><tr className="border-b border-ink-100 bg-brand-25">
              <th className={th}>Mês</th><th className={th}>Cliente</th><th className={th}>Contrato</th><th className={cn(th, 'text-right')}>Valor antigo</th><th className={cn(th, 'text-right')}>Valor novo</th>
              <th className={th}>Índice</th><th className={cn(th, 'text-right')}>% reajuste</th><th className={th}>Pagamento</th><th className={th}>Nova vigência</th><th className={th}>Responsável</th><th className={th}>Concluída em</th>
            </tr></thead>
            <tbody>
              {linhas.map((c) => (
                <tr key={c.numero_contrato + c.competencia} onClick={() => open(c.numero_contrato, c.competencia)} className="cursor-pointer border-b border-ink-100 last:border-0 hover:bg-brand-25">
                  <td className={cn(td, 'tabular')}>{c.competencia.slice(5, 7)}/{c.competencia.slice(0, 4)}</td>
                  <td className={cn(td, 'font-medium')}>{c.cliente}{c.valor_novo_manual != null && <Badge tone="warn" className="ml-1.5">negociado</Badge>}</td>
                  <td className={cn(td, 'tabular')}>{c.numero_contrato}</td>
                  <td className={cn(td, 'tabular text-right')}>{brl(c.valor_antigo)}</td>
                  <td className={cn(td, 'tabular text-right font-medium')}>{brl(c.valor_novo)}</td>
                  <td className={td}>{c.indice ?? '—'}</td>
                  <td className={cn(td, 'tabular text-right')}>{signedPct(c.reajuste_pct)}</td>
                  <td className={td}>{c.tipo_pagamento ?? '—'}</td>
                  <td className={cn(td, 'tabular')}>{dateBR(c.nova_vigencia)}</td>
                  <td className={td}>{c.ultima_por_nome ?? '—'}</td>
                  <td className={cn(td, 'tabular')}>{dateBR(c.ultima_em)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {linhas.length === 0 && <Empty title="Nenhuma renovação concluída ainda">As renovações aparecem aqui automaticamente quando todas as etapas obrigatórias são concluídas.</Empty>}
      </Card>
    </div>
  )
}

const COLUNAS = [
  { titulo: 'Mês da renovação', valor: (c: RenovacaoCiclo) => c.competencia.slice(0, 7) },
  { titulo: 'Cliente', valor: (c: RenovacaoCiclo) => c.cliente, largura: 34 },
  { titulo: 'Nº contrato', valor: (c: RenovacaoCiclo) => c.numero_contrato },
  { titulo: 'Valor antigo', valor: (c: RenovacaoCiclo) => c.valor_antigo },
  { titulo: 'Valor novo', valor: (c: RenovacaoCiclo) => c.valor_novo },
  { titulo: 'Índice', valor: (c: RenovacaoCiclo) => c.indice },
  { titulo: '% reajuste', valor: (c: RenovacaoCiclo) => (c.reajuste_pct != null ? Math.round(c.reajuste_pct * 10000) / 100 : null) },
  { titulo: 'Tipo de pagamento', valor: (c: RenovacaoCiclo) => c.tipo_pagamento },
  { titulo: 'Nova vigência', valor: (c: RenovacaoCiclo) => c.nova_vigencia },
  { titulo: 'Observações', valor: (c: RenovacaoCiclo) => c.observacoes, largura: 40 },
  { titulo: 'Responsável', valor: (c: RenovacaoCiclo) => c.ultima_por_nome },
  { titulo: 'Data/hora', valor: (c: RenovacaoCiclo) => c.ultima_em },
]
