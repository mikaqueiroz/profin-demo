import { useAtualizacoesContrato, type AtualizacaoContrato } from '@/data/contratosCad'
import { Badge, Spinner } from '@/components/ui'

const ROTULO: Record<AtualizacaoContrato['tipo'], { rotulo: string; tom: 'brand' | 'info' | 'ok' | 'warn' | 'neutral' }> = {
  servico: { rotulo: 'Serviço', tom: 'brand' }, unidade: { rotulo: 'Unidade', tom: 'info' }, reajuste: { rotulo: 'Reajuste', tom: 'ok' }, renovacao: { rotulo: 'Renovação', tom: 'warn' }, ajuste: { rotulo: 'Ajuste do mês', tom: 'neutral' },
}
const quando = (iso: string) => new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })

/** Tudo o que mudou no contrato pelo cálculo de faturamento e pela renovação: serviços, preços, unidades, reajuste, etapas da renovação e ajustes do mês. */
export function AtualizacoesAba({ numero }: { numero: string }) {
  const q = useAtualizacoesContrato(numero, true)
  if (q.isLoading) return <Spinner />
  const lista = q.data ?? []
  return (
    <div className="space-y-3">
      <p className="text-[12.5px] text-ink-500">Cada ajuste feito no Cálculo de faturamento (preço, serviço, unidade, desconto, ajuste do mês) e na Renovação (etapas e reajuste) fica registrado aqui. Ao concluir a renovação, o valor mensal e a vigência final do contrato passam a ser os novos.</p>
      {!lista.length ? <p className="rounded-lg bg-brand-25 p-3 text-ink-500">Nenhuma atualização registrada para este contrato ainda.</p> : (
        <ol className="divide-y divide-ink-100 rounded-xl border border-ink-100">
          {lista.map((a, i) => (
            <li key={i} className="flex flex-wrap items-start gap-x-3 gap-y-1 p-2.5">
              <span className="tabular w-[8.5rem] shrink-0 text-[12px] text-ink-500">{quando(a.em)}</span>
              <Badge tone={ROTULO[a.tipo]?.tom ?? 'neutral'}>{ROTULO[a.tipo]?.rotulo ?? a.tipo}</Badge>
              <div className="min-w-0 flex-1">
                <div className="font-medium">{a.titulo}</div>
                {a.detalhe && <div className="text-[12.5px] text-ink-600">{a.detalhe}</div>}
              </div>
              <span className="text-[12px] text-ink-400">{[a.por, a.origem && a.origem !== 'profin' ? a.origem : null].filter(Boolean).join(' · ')}</span>
            </li>
          ))}
        </ol>
      )}
    </div>
  )
}
