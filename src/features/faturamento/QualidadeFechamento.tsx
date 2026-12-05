import { useFatQualidade } from '@/data/faturamentoCalc'
import { Card, Empty, ErrorState, Spinner, td, th } from '@/components/ui'
import { brl, competenciaLabel, int } from '@/lib/format'

const pct = (n: number, d: number) => (d > 0 ? `${Math.round((n / d) * 100)}%` : '—')

/** Qualidade do fechamento: o quanto o cálculo acerta (calculado × faturado), quanto do mês foi conferido e quanto tempo e retrabalho o fechamento levou. */
export function QualidadeFechamento() {
  const q = useFatQualidade(6)
  if (q.isLoading) return <Spinner />
  if (q.error) return <ErrorState error={q.error} retry={() => void q.refetch()} />
  const linhas = q.data ?? []
  if (!linhas.length) return <Empty title="Sem cálculos ainda: calcule um mês para ver a qualidade do fechamento." />
  return (
    <div className="space-y-3">
      <p className="text-[13px] text-ink-600">
        Como o fechamento de cada mês saiu, para decidir o que melhorar com dados. <b>Taxa de acerto</b> = contratos em que o valor calculado bate com o que já foi faturado (diferença de até R$ 1,00),
        entre os contratos que já têm faturamento para comparar. <b>Tempo de fechamento</b> = dias do primeiro cálculo até a última conferência. <b>Correções no cadastro</b> = alterações feitas no ProFin nesse período.
      </p>
      <Card className="overflow-x-auto p-0">
        <table className="w-full text-[13px]">
          <thead><tr>
            <th className={th}>Competência</th><th className={`${th} text-right`}>Contratos</th><th className={`${th} text-right`}>Conferidos</th><th className={`${th} text-right`}>Resolvidos automaticamente</th>
            <th className={`${th} text-right`}>Lançados</th><th className={`${th} text-right`}>Taxa de acerto</th><th className={`${th} text-right`}>Diferença total</th>
            <th className={`${th} text-right`}>Tempo de fechamento</th><th className={`${th} text-right`}>Correções no cadastro</th>
          </tr></thead>
          <tbody>
            {linhas.map((l) => (
              <tr key={l.competencia} className="border-t border-ink-100">
                <td className={td}>{competenciaLabel(l.competencia)}</td>
                <td className={`${td} text-right tabular-nums`}>{int(l.contratos)}</td>
                <td className={`${td} text-right tabular-nums`}>{int(l.conferidos)} <span className="text-ink-400">({pct(l.conferidos, l.contratos)})</span></td>
                <td className={`${td} text-right tabular-nums`}>{int(l.automaticos)}</td>
                <td className={`${td} text-right tabular-nums`}>{int(l.lancados)} <span className="text-ink-400">({pct(l.lancados, l.contratos)})</span></td>
                <td className={`${td} text-right tabular-nums`} title={`${int(l.acertos)} de ${int(l.comparaveis)} contratos comparáveis`}>{l.taxa_acerto != null ? `${l.taxa_acerto.toLocaleString('pt-BR')}%` : '—'}</td>
                <td className={`${td} text-right tabular-nums`}>{l.comparaveis ? brl(l.diferenca_total) : '—'}</td>
                <td className={`${td} text-right tabular-nums`}>{l.dias_fechamento != null ? `${l.dias_fechamento.toLocaleString('pt-BR')} dia(s)` : '—'}</td>
                <td className={`${td} text-right tabular-nums`}>{int(l.correcoes_cadastro)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </div>
  )
}
