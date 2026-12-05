import { useMemo, useState, type ReactNode } from 'react'
import { Bar, CartesianGrid, ComposedChart, Line, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { Info } from 'lucide-react'
import { usePrevisaoCalculo, usePrevisaoDiaria, type PrevisaoDia } from '@/data/previsaoRecebimento'
import { Button, Card, CardHeader, Modal, Spinner, Stat, td, th } from '@/components/ui'
import { brl, brlCompact, cn, dateBR, pct } from '@/lib/format'

const DIA_SEMANA = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb']
const diaSemana = (iso: string) => DIA_SEMANA[new Date(`${iso}T12:00:00`).getDay()]

/** Quanto deve entrar por dia no mês: o que já entrou e a projeção dos dias úteis que faltam (cálculo no banco: fn_previsao_recebimento_diaria). */
export function PrevisaoRecebimentoDiaria() {
  const { data, isLoading, error } = usePrevisaoDiaria()
  const [ajuda, setAjuda] = useState(false)
  const [tabela, setTabela] = useState(false)
  const linhas = data ?? []
  const resumo = useMemo(() => {
    const realizado = linhas.reduce((s, l) => s + (l.realizado ?? 0), 0)
    const projetado = linhas.reduce((s, l) => s + (l.projetado ?? 0), 0)
    const previsto = linhas.reduce((s, l) => s + l.previsto_vencimentos, 0)
    return { realizado, projetado, previsao: realizado + projetado, previsto, restantes: linhas.filter((l) => l.tipo === 'projetado' && l.dia_util).length }
  }, [linhas])
  const grafico = useMemo(() => linhas.map((l) => ({ ...l, dia_n: Number(l.dia.slice(8)), real: l.realizado ?? undefined, proj: l.projetado ?? undefined })), [linhas])
  const hoje = linhas.find((l) => l.tipo === 'hoje')

  if (error) return <Card className="mb-4"><div role="alert" className="p-4 text-[13px] text-ink-600">Não foi possível calcular a previsão de recebimento diária: {error instanceof Error ? error.message : 'erro desconhecido'}. Se acabou de atualizar o sistema, rode o script 50 no Supabase.</div></Card>
  return (
    <Card className="@container">
      <CardHeader title="Previsão de recebimento do mês, dia a dia"
        subtitle={linhas.length ? `${resumo.restantes} dias úteis até o fim do mês · realizado até hoje e projeção pelo comportamento de pagamento dos últimos meses` : undefined}
        action={<Button size="sm" variant="ghost" onClick={() => setAjuda(true)}><Info className="size-4" aria-hidden />Cálculo</Button>} />
      {isLoading ? <Spinner /> : !linhas.length ? <p className="px-5 pb-4 text-[13px] text-ink-500">Sem dados do Contas a Receber para o mês.</p> : (
        <div className="px-5 pb-4">
          <div className="mb-3 grid grid-cols-2 gap-3 @2xl:grid-cols-4">
            <Stat label="Recebido até hoje" value={brlCompact(resumo.realizado)} tone="ok" sub={`${pct(resumo.previsto > 0 ? resumo.realizado / resumo.previsto : 0, 0)} do que vence no mês`} />
            <Stat label="Projeção dos dias restantes" value={brlCompact(resumo.projetado)} tone="brand" sub={`${resumo.restantes} dias úteis`} />
            <Stat label="Previsão de recebimento do mês" value={brlCompact(resumo.previsao)} sub="recebido + projeção" />
            <Stat label="Vence no mês" value={brlCompact(resumo.previsto)} sub={`a previsão fica ${brlCompact(Math.abs(resumo.previsao - resumo.previsto))} ${resumo.previsao >= resumo.previsto ? 'acima' : 'abaixo'} disso`} />
          </div>
          <div className="h-64" role="img" aria-label="Recebimento por dia: realizado e projetado, com o acumulado do mês">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={grafico} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                <CartesianGrid vertical={false} stroke="#F1F2F4" />
                <XAxis dataKey="dia_n" tick={{ fontSize: 11 }} axisLine={false} tickLine={false} />
                <YAxis yAxisId="d" tick={{ fontSize: 11 }} axisLine={false} tickLine={false} width={56} tickFormatter={(v) => brlCompact(Number(v))} />
                <YAxis yAxisId="a" orientation="right" tick={{ fontSize: 11 }} axisLine={false} tickLine={false} width={56} tickFormatter={(v) => brlCompact(Number(v))} />
                <Tooltip content={<Dica />} />
                {hoje && <ReferenceLine yAxisId="d" x={Number(hoje.dia.slice(8))} stroke="#17181D" strokeDasharray="4 4" label={{ value: 'Hoje', position: 'top', fontSize: 11, fill: '#17181D' }} />}
                <Bar yAxisId="d" dataKey="real" name="Recebido" stackId="r" fill="#0E8F6A" radius={[3, 3, 0, 0]} />
                <Bar yAxisId="d" dataKey="proj" name="Projeção" stackId="r" fill="#7594E6" radius={[3, 3, 0, 0]} />
                <Line yAxisId="a" type="monotone" dataKey="acumulado" name="Acumulado" stroke="#043AD1" strokeWidth={2} dot={false} />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-3 text-[12px] text-ink-500">
            <Legenda cor="#0E8F6A" texto="Recebido" /><Legenda cor="#7594E6" texto="Projeção" /><Legenda cor="#043AD1" texto="Acumulado (eixo da direita)" />
            <button type="button" className="ml-auto font-medium text-brand-700 hover:underline" onClick={() => setTabela((v) => !v)}>{tabela ? 'Esconder a tabela' : 'Ver a tabela dia a dia'}</button>
          </div>
          {tabela && <TabelaDias linhas={linhas} />}
        </div>
      )}
      {ajuda && <CalculoModal onClose={() => setAjuda(false)} />}
    </Card>
  )
}

function Legenda({ cor, texto }: { cor: string; texto: string }) {
  return <span className="inline-flex items-center gap-1.5"><span className="size-2.5 rounded-sm" style={{ background: cor }} aria-hidden />{texto}</span>
}

function Dica({ active, payload }: { active?: boolean; payload?: Array<{ payload: PrevisaoDia }> }) {
  const l = active ? payload?.[0]?.payload : undefined
  if (!l) return null
  return (
    <div className="rounded-lg border border-ink-200 bg-white px-3 py-2 text-[12px] shadow-md">
      <div className="font-medium">{dateBR(l.dia)} · {diaSemana(l.dia)}{!l.dia_util ? ' (sem expediente)' : ''}</div>
      {l.realizado != null && <div>Recebido: <b>{brl(l.realizado)}</b></div>}
      {l.projetado != null && <>
        <div>Projeção: <b>{brl(l.projetado)}</b></div>
        <div className="text-ink-500">a vencer {brl(l.a_vencer ?? 0)} · vencidos {brl(l.vencidos ?? 0)} · antigos {brl(l.antigos ?? 0)}</div>
      </>}
      <div className="text-ink-500">Vence no dia: {brl(l.previsto_vencimentos)}</div>
      <div>Acumulado: <b>{brl(l.acumulado)}</b></div>
    </div>
  )
}

function TabelaDias({ linhas }: { linhas: PrevisaoDia[] }) {
  return (
    <div className="mt-3 max-h-80 overflow-auto rounded-lg border border-ink-100">
      <table className="w-full text-[12.5px]">
        <thead className="sticky top-0 bg-white"><tr className="border-b border-ink-100">
          <th className={th}>Dia</th><th className={cn(th, 'text-right')}>Vence</th><th className={cn(th, 'text-right')}>Recebido</th><th className={cn(th, 'text-right')}>Projeção</th>
          <th className={cn(th, 'text-right')}>a vencer</th><th className={cn(th, 'text-right')}>vencidos</th><th className={cn(th, 'text-right')}>antigos</th><th className={cn(th, 'text-right')}>Acumulado</th>
        </tr></thead>
        <tbody>
          {linhas.map((l) => (
            <tr key={l.dia} className={cn('border-b border-ink-100 last:border-0', !l.dia_util && 'text-ink-400', l.tipo === 'hoje' && 'bg-brand-50 font-medium')}>
              <td className={td}>{dateBR(l.dia).slice(0, 5)} · {diaSemana(l.dia)}{l.tipo === 'hoje' ? ' · hoje' : ''}</td>
              <td className={cn(td, 'tabular text-right')}>{l.previsto_vencimentos ? brl(l.previsto_vencimentos) : '—'}</td>
              <td className={cn(td, 'tabular text-right')}>{l.realizado == null ? '' : brl(l.realizado)}</td>
              <td className={cn(td, 'tabular text-right')}>{l.projetado == null ? '' : brl(l.projetado)}</td>
              <td className={cn(td, 'tabular text-right text-ink-500')}>{l.a_vencer == null ? '' : brl(l.a_vencer)}</td>
              <td className={cn(td, 'tabular text-right text-ink-500')}>{l.vencidos == null ? '' : brl(l.vencidos)}</td>
              <td className={cn(td, 'tabular text-right text-ink-500')}>{l.antigos == null ? '' : brl(l.antigos)}</td>
              <td className={cn(td, 'tabular text-right')}>{brl(l.acumulado)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function CalculoModal({ onClose }: { onClose: () => void }) {
  const { data: c, isLoading } = usePrevisaoCalculo(true)
  const T = ({ children }: { children: ReactNode }) => <h3 className="mb-1 mt-4 font-display text-[14px] font-medium first:mt-0">{children}</h3>
  return (
    <Modal open onClose={onClose} size="lg" title="Como a previsão de recebimento diária é calculada" footer={<Button onClick={onClose}>Fechar</Button>}>
      <div className="text-[13px] leading-relaxed text-ink-700">
        <p>O cálculo é feito no banco (<code>fn_previsao_recebimento_diaria</code>) com o Contas a Receber importado. Conta só dias úteis (segunda a sexta); sábado, domingo e feriados não recebem projeção, e o recebimento do próprio dia só aparece depois da integração bancária (D+1), então a projeção começa amanhã.</p>
        {isLoading || !c ? <Spinner /> : <>
          <T>1. O que já entrou</T>
          <p>Recebido até hoje: <b>{brl(c.realizado_ate_hoje)}</b>, somando os títulos pagos por inteiro pela data do último recebimento (recebimento parcial não conta; mútuo, empréstimo e reembolso ficam de fora, como no Fechamento).</p>

          <T>2. Como os clientes costumam pagar</T>
          <p>Base: <b>{c.base.titulos}</b> títulos (<b>{brl(c.base.valor)}</b>) que tinham data prevista entre {dateBR(c.base.de)} e {dateBR(c.base.ate)} (últimos {c.base.meses} meses, terminando 45 dias atrás para dar tempo de pagarem). A data prevista é a previsão de recebimento do Omie e, sem ela, o vencimento. Para cada título mede-se o atraso em dias úteis até o recebimento. Resultado em valor:</p>
          <ul className="list-disc space-y-1 pl-5">
            <li><b>{pct(c.pct_antes, 0)}</b> pagam antes da data prevista e <b>{pct(c.pct_no_dia, 0)}</b> no próprio dia;</li>
            <li><b>{pct(c.pct_ate_5_du, 0)}</b> pagam entre o dia e 5 dias úteis depois;</li>
            <li><b>{pct(c.pct_nao_pago, 0)}</b> não pagam em até 30 dias úteis (ou pagam só parte).</li>
          </ul>

          <T>3. O que ainda está em aberto hoje</T>
          <ul className="list-disc space-y-1 pl-5">
            <li><b>A vencer:</b> {brl(c.estoque.a_vencer)}. A chance de entrar em cada dia é a da distribuição acima, para o atraso daquele dia.</li>
            <li><b>Vencidos recentes</b> (até 30 dias úteis de atraso): {brl(c.estoque.vencidos_recentes)}. A chance é <i>condicionada</i>: já que o título não pagou até hoje, a probabilidade de pagar em cada dia seguinte é a parte do histórico daquele atraso dividida pela parte que ainda estava em aberto naquela idade.</li>
            <li><b>Vencidos antigos</b> (mais de 30 dias úteis): {brl(c.estoque.vencidos_antigos)}. Não há histórico suficiente por título, então entra a média diária do que se recuperou deles nos últimos 120 dias, limitada ao saldo existente.</li>
          </ul>

          <T>4. Resultado do mês</T>
          <p>Valor esperado de cada título = saldo a receber × chance do dia. Somando: a vencer <b>{brl(c.componentes.a_vencer)}</b> + vencidos recentes <b>{brl(c.componentes.vencidos)}</b> + antigos <b>{brl(c.componentes.antigos)}</b> = <b>{brl(c.projetado_restante)}</b> nos {c.dias_uteis_restantes} dias úteis que faltam. Com o que já entrou, a previsão do mês é <b>{brl(c.previsao_mes)}</b>, contra {brl(c.previsto_vencimentos_mes)} que vencem no mês.</p>

          <T>Limites do modelo</T>
          <ul className="list-disc space-y-1 pl-5">
            <li>Não conhece promessas de pagamento, acordos nem feriados; é uma média do comportamento recente, não um compromisso.</li>
            <li>Título com previsão de recebimento no Omie é projetado a partir dessa data, não do vencimento.</li>
            <li>Sem meses anteriores completos no Contas a Receber, a distribuição fica vazia e a projeção de títulos a vencer e recentes é zero.</li>
          </ul>
        </>}
      </div>
    </Modal>
  )
}
