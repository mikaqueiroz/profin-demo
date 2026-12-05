import { Link } from 'react-router-dom'
import { ArrowRight, CircleCheck, CircleDashed, CirclePlay } from 'lucide-react'
import { useConferenciaProgresso } from '@/data/faturamentoCalc'
import { Badge, Card, CardHeader } from '@/components/ui'
import { cn } from '@/lib/format'
import { brlCompact, competenciaLabel, dateBR, int, pct } from '@/lib/format'

/** Quanto da conferência do faturamento do mês já foi feito (conferido e lançado) e quanto falta. */
export function ConferenciaFaturamentoCard() {
  const q = useConferenciaProgresso()
  const p = q.data
  if (q.isLoading || q.error || !p || !p.competencia) return null
  const mes = competenciaLabel(p.competencia)
  const status = p.concluida_em ? { rotulo: 'Concluída', tom: 'ok' as const, Icone: CircleCheck } : p.iniciada_em ? { rotulo: 'Em andamento', tom: 'brand' as const, Icone: CirclePlay } : { rotulo: 'Não iniciada', tom: 'warn' as const, Icone: CircleDashed }
  const feito = p.total ? p.completos / p.total : 0
  return (
    <Card className="@container">
      <CardHeader title={`Conferência do faturamento · ${mes}`} subtitle={p.sem_calculo ? 'Sem cálculo para este mês: importe o consolidado e calcule.' : p.iniciada_em ? `${p.concluida_em ? 'Concluída' : 'Iniciada'} em ${dateBR(p.concluida_em ?? p.iniciada_em)}${p.concluida_em ? (p.concluida_por ? ` por ${p.concluida_por}` : '') : (p.iniciada_por ? ` por ${p.iniciada_por}` : '')}` : 'Ainda não foi iniciada'}
        action={<div className="flex items-center gap-3"><Badge tone={status.tom}><status.Icone className="size-3.5" aria-hidden />{status.rotulo}</Badge><Link to={`/calculo-faturamento?competencia=${p.competencia}`} className="inline-flex items-center gap-1 text-[13px] font-medium text-brand-700 hover:underline">Abrir a conferência<ArrowRight className="size-3.5" aria-hidden /></Link></div>} />
      {!p.sem_calculo && (
        <div className="grid gap-4 px-4 pb-4 @2xl:grid-cols-4">
          <div className="@2xl:col-span-1">
            <div className="text-[12px] text-ink-500">Checklist completo (conferido e lançado)</div>
            <div className="tabular text-[26px] font-semibold text-ink-900">{pct(feito, 0)}</div>
            <div className="text-[12.5px] text-ink-600">{int(p.completos)} de {int(p.total)} contratos · faltam <b>{int(p.faltam_completar)}</b></div>
            <div className="mt-1 text-[12px] text-ink-500">{brlCompact(p.valor_completo)} de {brlCompact(p.valor_total)} · faltam {brlCompact(p.valor_falta_completar)}</div>
          </div>
          <Barra rotulo="1 · Conferido" feito={p.conferidos} total={p.total} valor={p.valor_conferido} falta={p.valor_falta_conferir} faltam={p.faltam_conferir} />
          <Barra rotulo="2 · Lançado" feito={p.lancados} total={p.total} valor={p.valor_lancado} falta={p.valor_falta_lancar} faltam={p.faltam_lancar} />
          <div className="text-[12.5px] text-ink-600">
            <div className="mb-1 text-[12px] text-ink-500">Atenção</div>
            <ul className="space-y-1">
              <li>{p.com_manual_pendente ? <><b>{int(p.com_manual_pendente)}</b> contrato(s) com valor manual pendente</> : 'Nenhum valor manual pendente'}</li>
              <li>{p.faltam_conferir === 0 ? 'Todos os contratos foram conferidos' : <><b>{int(p.faltam_conferir)}</b> contrato(s) ainda sem conferir</>}</li>
              <li>{p.faltam_lancar === 0 ? 'Todos os contratos foram lançados' : <><b>{int(p.faltam_lancar)}</b> contrato(s) ainda sem lançar</>}</li>
            </ul>
          </div>
        </div>
      )}
    </Card>
  )
}

function Barra({ rotulo, feito, total, valor, falta, faltam }: { rotulo: string; feito: number; total: number; valor: number; falta: number; faltam: number }) {
  return (
    <div>
      <div className="mb-1 flex items-baseline justify-between text-[12.5px]"><span className="font-medium text-ink-800">{rotulo}</span><span className="tabular text-ink-600">{int(feito)} de {int(total)}</span></div>
      <div className="h-2 rounded-full bg-ink-100" role="progressbar" aria-label={rotulo} aria-valuenow={feito} aria-valuemin={0} aria-valuemax={total}>
        <div className={cn('h-full rounded-full', total > 0 && feito === total ? 'bg-cyan-600' : 'bg-brand-600')} style={{ width: `${total ? Math.min(100, (feito / total) * 100) : 0}%` }} />
      </div>
      <div className="mt-1 text-[12px] text-ink-500">{brlCompact(valor)} feitos · faltam {int(faltam)} ({brlCompact(falta)})</div>
    </div>
  )
}
