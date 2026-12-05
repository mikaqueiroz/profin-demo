import { useMemo } from 'react'
import { Link } from 'react-router-dom'
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { useDescontosMensal } from '@/data/descontos'
import { Card, CardHeader } from '@/components/ui'
import { brl, brlCompact, int } from '@/lib/format'

const MES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez']
const rotulo = (iso: string) => `${MES[Number(iso.slice(5, 7)) - 1]}/${iso.slice(2, 4)}`

/**
 * Dois números sobre descontos e isenções, mês a mês: o que foi PEDIDO em cada mês e o que DEIXAMOS DE GANHAR em cada mês
 * (descontos e isenções aprovados em vigor naquele período). Valor = valor mensal do desconto (percentual × valor do contrato); vem das Concessões.
 */
export function DescontosCard() {
  const q = useDescontosMensal(12)
  const dados = useMemo(() => (q.data ?? []).map((d) => ({ ...d, mes: rotulo(d.competencia), solicitados: Number(d.solicitados_valor), perdemos: Number(d.ativos_valor) })), [q.data])
  if (q.isLoading || q.error || !dados.length) return null
  const atual = dados[dados.length - 1]
  const semDados = dados.every((d) => d.solicitados_qtd === 0 && d.ativos_qtd === 0)
  return (
    <Card className="@container">
      <CardHeader title="Descontos e isenções: o que pedimos e o que deixamos de ganhar" subtitle="Valor mensal dos descontos e isenções das Concessões (percentual × valor do contrato no Omie)" />
      <div className="grid gap-4 px-4 pb-4 @3xl:grid-cols-[18rem_1fr]">
        <div className="space-y-3">
          <div>
            <div className="text-[12px] text-ink-500">Deixamos de ganhar em {atual.mes}</div>
            <div className="tabular text-[26px] font-semibold text-danger-700">{brl(atual.perdemos)}</div>
            <div className="text-[12.5px] text-ink-600">{int(atual.ativos_qtd)} desconto(s) e isenção(ões) aprovados em vigor no mês</div>
            {atual.ativos_qtd > 0 && <div className="mt-0.5 text-[12px] text-ink-500">{int(atual.isencao_qtd)} isenção total ({brl(Number(atual.isencao_valor))}) · {int(atual.desconto_qtd)} desconto ({brl(Number(atual.desconto_valor))})</div>}
          </div>
          <div>
            <div className="text-[12px] text-ink-500">Solicitados em {atual.mes}</div>
            <div className="tabular text-[22px] font-semibold text-ink-900">{brl(atual.solicitados)}</div>
            <div className="text-[12.5px] text-ink-600">{int(atual.solicitados_qtd)} novo(s) pedido(s) no mês</div>
          </div>
        </div>
        <div className="h-60">
          {semDados ? <p className="pt-6 text-[13px] text-ink-500">Ainda não há descontos ou isenções registrados. Registre em <Link to="/descontos" className="font-medium text-brand-700 hover:underline">Descontos e isenções</Link>.</p> : (
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={dados} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="mes" tick={{ fontSize: 11 }} />
                <YAxis tickFormatter={(v: number) => brlCompact(v)} tick={{ fontSize: 11 }} width={64} />
                <Tooltip formatter={(v: number, n: string) => [brl(v), n]} />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <Bar dataKey="perdemos" name="Deixamos de ganhar (em vigor no mês)" fill="#E5484D" radius={[3, 3, 0, 0]} />
                <Bar dataKey="solicitados" name="Solicitados no mês" fill="#3E63DD" radius={[3, 3, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          )}
        </div>
      </div>
    </Card>
  )
}
