import { useState } from 'react'
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { useJurosMulta } from '@/data/jurosMulta'
import { Badge, Card, CardHeader, Spinner, Stat, td, th } from '@/components/ui'
import { addMonthsISO, brl, brlCompact, cn, competenciaLabel, int, monthShort, pct, todayISO } from '@/lib/format'

/** Quadro do Dashboard: juros e multa recebidos no mês, frente ao que o sistema cobraria dos títulos pagos em atraso. */
export function JurosMultaCard() {
  const mesAtual = `${todayISO().slice(0, 7)}-01`
  const [competencia, setCompetencia] = useState(mesAtual)
  const q = useJurosMulta(competencia)
  const d = q.data

  return (
    <Card className="@container">
      <CardHeader title="Juros e multa recebidos" subtitle="O que entrou de encargos no mês, frente ao que o sistema cobraria dos títulos pagos em atraso"
        action={
          <div className="flex items-center gap-1 rounded-lg border border-ink-200 bg-white">
            <button aria-label="Mês anterior" onClick={() => setCompetencia(addMonthsISO(competencia, -1))} className="rounded-l-lg p-1.5 hover:bg-ink-100"><ChevronLeft className="size-4" /></button>
            <span className="min-w-32 text-center text-[13px] font-medium">{competenciaLabel(competencia)}</span>
            <button aria-label="Próximo mês" disabled={competencia >= mesAtual} onClick={() => setCompetencia(addMonthsISO(competencia, 1))} className="rounded-r-lg p-1.5 hover:bg-ink-100 disabled:opacity-40"><ChevronRight className="size-4" /></button>
          </div>
        } />
      {q.isLoading || !d ? <Spinner /> : (
        <div className="space-y-4 px-4 pb-4 pt-2">
          <div className="grid grid-cols-2 gap-3 @2xl:grid-cols-4">
            <Stat label="Recebido no mês" value={brl(d.recebido)} tone="ok"
              sub={d.variacao == null ? `mês anterior ${brl(d.mes_anterior)}` : `${d.variacao >= 0 ? '+' : ''}${pct(d.variacao, 1)} vs. mês anterior (${brlCompact(d.mes_anterior)})`} />
            <Stat label="Devido pelo cálculo" value={brl(d.devido)} sub={`${int(d.qtd_pagos_atraso)} título(s) pagos em atraso`} />
            <Stat label="% cobrado" value={d.pct_cobrado == null ? '—' : pct(d.pct_cobrado, 1)} tone={d.pct_cobrado != null && d.pct_cobrado < 0.8 ? 'warn' : undefined}
              sub="recebido em atraso ÷ devido" />
            <Stat label="Não cobrado" value={brl(Math.max(d.diferenca, 0))} tone={d.diferenca > 0 ? 'warn' : undefined}
              sub={d.qtd_sem_encargo ? `${int(d.qtd_sem_encargo)} título(s) pagos em atraso sem encargo` : 'perdoado, negociado ou não lançado'} />
          </div>

          <div className="grid gap-4 @4xl:grid-cols-2">
            <div className="h-56">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={d.serie.map((s) => ({ mes: monthShort(s.competencia), Recebido: s.recebido, Devido: s.devido }))} margin={{ left: 4, right: 12, top: 8 }}>
                  <CartesianGrid vertical={false} stroke="#F1F2F4" />
                  <XAxis dataKey="mes" tick={{ fontSize: 12, fill: '#4A5164' }} axisLine={false} tickLine={false} />
                  <YAxis tickFormatter={(v) => brlCompact(v)} width={56} tick={{ fontSize: 12, fill: '#4A5164' }} axisLine={false} tickLine={false} />
                  <Tooltip formatter={(v) => brl(Number(v))} />
                  <Legend wrapperStyle={{ fontSize: 12 }} />
                  <Bar dataKey="Recebido" fill="#043AD1" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="Devido" fill="#7594E6" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-[13px]">
                <thead><tr className="border-b border-ink-100"><th className={th}>Maiores no mês</th><th className={cn(th, 'text-right')}>Títulos</th><th className={cn(th, 'text-right')}>Recebido</th><th className={cn(th, 'text-right')}>Devido</th></tr></thead>
                <tbody>
                  {d.top_clientes.map((c) => (
                    <tr key={c.cnpj} className="border-b border-ink-100 last:border-0">
                      <td className={cn(td, 'font-medium')}>{c.cliente}</td>
                      <td className={cn(td, 'tabular text-right')}>{c.titulos}</td>
                      <td className={cn(td, 'tabular text-right font-semibold')}>{brl(c.recebido)}</td>
                      <td className={cn(td, 'tabular text-right text-ink-600')}>{brl(c.devido)} {c.recebido < c.devido * 0.8 && <Badge tone="warn">abaixo</Badge>}</td>
                    </tr>
                  ))}
                  {!d.top_clientes.length && <tr><td colSpan={4} className="py-8 text-center text-ink-500">Nenhum título pago em atraso neste mês.</td></tr>}
                </tbody>
              </table>
            </div>
          </div>
          <p className="text-[12px] text-ink-500">Recebido = juros e multa dos títulos baixados no mês (a mesma linha do Fechamento mensal). Devido = multa + juros ao dia × dias entre o vencimento e o recebimento, pelos parâmetros do sistema; é uma referência, não o valor negociado com o cliente.</p>
        </div>
      )}
    </Card>
  )
}
