import { useMemo, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { ArrowRight, Info } from 'lucide-react'
import { usePrevisaoMes, type PrevisaoMes } from '@/data/perdas'
import { useDistribuicaoScore, useFaixasAtraso, useKpis, usePipeline } from '@/data/queries'
import { useFechamentoSerie } from '@/data/fechamento'
import type { PipelineCliente } from '@/data/types'
import { LinkInterno } from '@/components/links'
import { Badge, Button, Card, CardHeader, ErrorState, Modal, PageHeader, Progress, Segmented, Spinner, Stat, td, th } from '@/components/ui'
import { RiscoBadge } from '@/components/badges'
import { useClienteDrawer } from '@/features/cliente/ClienteDrawer'
import { JurosMultaCard } from '@/features/dashboard/JurosMultaCard'
import { PrevisaoRecebimentoDiaria } from '@/features/dashboard/PrevisaoRecebimentoDiaria'
import { ConferenciaFaturamentoCard } from '@/features/dashboard/ConferenciaFaturamentoCard'
import { DescontosCard } from '@/features/dashboard/DescontosCard'
import { addMonthsISO, brl, brlCompact, cn, dateBR, int, monthShort, pct, todayISO } from '@/lib/format'

const RISCO = { Alto: 0, Médio: 1, Baixo: 2 } as const
const CORES_FAIXA = ['#7594E6', '#7594E6', '#043AD1', '#043AD1', '#0430AD', '#041A65', '#00113F']

export default function Dashboard() {
  const kpis = useKpis()
  const faixas = useFaixasAtraso()
  // Os 12 meses fechados (planilha, fechamento do sistema ou reconstrução pelos títulos): o saldo de inadimplência acumulado de cada mês
  const mesAnterior = addMonthsISO(`${todayISO().slice(0, 7)}-01`, -1)
  const serie = useFechamentoSerie(mesAnterior, 12)
  const pipe = usePipeline()
  const dist = useDistribuicaoScore()
  const previsao = usePrevisaoMes()
  const { open } = useClienteDrawer()

  const top10 = useMemo(() => [...(pipe.data ?? [])]
    .filter((c) => !c.recuperacao_judicial)
    .sort((a, b) => {
      const ha = a.motivo_acao_hoje ? 0 : 1, hb = b.motivo_acao_hoje ? 0 : 1
      if (ha !== hb) return ha - hb
      const ra = a.faixa_risco ? RISCO[a.faixa_risco] : 3, rb = b.faixa_risco ? RISCO[b.faixa_risco] : 3
      return ra !== rb ? ra - rb : b.total_atualizado - a.total_atualizado
    }).slice(0, 10), [pipe.data])

  const evolucao = useMemo(() => {
    const pts = (serie.data ?? []).map((m) => ({ mes: monthShort(m.competencia), valor: Number(m.saldo_inadimplencia_acumulado ?? 0) }))
    if (kpis.data) pts.push({ mes: 'Atual', valor: kpis.data.inadimplencia_total })
    return pts
  }, [serie.data, kpis.data])

  if (kpis.isLoading) return <Spinner />
  if (kpis.error || !kpis.data) return <ErrorState error={kpis.error} retry={() => void kpis.refetch()} />
  const k = kpis.data

  return (
    <div>
      <PageHeader title="Dashboard" subtitle={`Posição em ${dateBR(k.data_referencia)} · atualizada com a última importação do Omie`} />
      <nav aria-label="Atalhos" className="-mt-2 mb-4 flex flex-wrap gap-x-4 gap-y-1">
        {[['/contratos', 'Contratos'], ['/faturamento', 'Faturamento do mês'], ['/cartorio', 'Cartório'], ['/assessoria', 'Assessoria'], ['/perdas', 'Perdas e PDD']].map(([to, rotulo]) => <LinkInterno key={to} to={to}>{rotulo}</LinkInterno>)}
      </nav>

      <div className="mb-4 grid gap-3 md:grid-cols-3">
        <Meta titulo="Inadimplência do mês" valor={k.inadimplencia_mes} meta={k.meta_inadimplencia_mes} sub="vencidos no mês corrente" />
        <Meta titulo="Inadimplência total" valor={k.inadimplencia_total} meta={k.meta_inadimplencia_total} sub={`${int(k.qtd_titulos_vencidos)} títulos de ${int(k.qtd_clientes_inadimplentes)} clientes`} />
        <Meta titulo="De 30 a 180 dias" valor={k.inadimplencia_30_180} meta={k.meta_inadimplencia_30_180} sub="faixa crítica de recuperação" />
      </div>

      <div className="mb-4 grid gap-4 lg:grid-cols-3">
        <Indicador titulo="Assiduidade de faturamento" valor={k.assiduidade_pct} meta={k.meta_assiduidade} link="/faturamento"
          detalhe={<>{int(k.assiduidade_faturados)} faturados · <b className={k.assiduidade_pendentes ? 'text-danger-700' : ''}>{int(k.assiduidade_pendentes)} pendentes</b> · {int(k.assiduidade_a_faturar)} a faturar · {int(k.assiduidade_justificados)} justificados</>} />
        <Indicador titulo="Renovação de contratos" valor={k.renovacao_pct} meta={k.meta_renovacao} link="/renovacoes?aba=alertas"
          detalhe={<>{int(k.renovacao_vigentes)} vigentes · <b className={k.renovacao_vencidas ? 'text-danger-700' : ''}>{int(k.renovacao_vencidas)} vencidos</b> · {int(k.renovacao_vence_30)} vencem em 30d · {int(k.renovacao_vence_60)} em 31–60d</>} />
        <ScoreCard dist={dist.data} />
      </div>

      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Total atualizado em atraso" value={brlCompact(k.total_atualizado)} sub="com multa, juros e custas" tone="danger" />
        <Stat label="Taxa de inadimplência" value={pct(k.taxa_inadimplencia, 2)} sub="sobre o faturamento de 12 meses" />
        <Stat label="Títulos em cartório" value={int(k.titulos_em_cartorio)} sub={k.titulos_rj ? `${int(k.titulos_rj)} em recuperação judicial` : undefined} />
        <Stat label="Clientes ativos" value={int(k.clientes_ativos)} sub={`${int(k.clientes_suspensos)} suspensos`} />
      </div>

      <Card>
        <CardHeader title="Prioridade de cobrança" subtitle="Quem precisa de ação primeiro: fila de hoje, depois risco e valor"
          action={<Link to="/pipeline" className="flex items-center gap-1 text-[13px] font-medium text-brand-700 hover:underline">Abrir pipeline <ArrowRight className="size-4" aria-hidden /></Link>} />
        <div className="overflow-x-auto px-2 pb-2 pt-2">
          <table className="w-full text-[13px]">
            <thead><tr className="border-b border-ink-100"><th className={th}>Cliente</th><th className={th}>Risco</th><th className={cn(th, 'text-right')}>Atraso</th><th className={cn(th, 'text-right')}>Total atualizado</th><th className={th}>Ação</th></tr></thead>
            <tbody>
              {top10.map((c) => <LinhaTop key={c.cnpj} c={c} onOpen={() => open(c.cnpj)} />)}
              {top10.length === 0 && <tr><td colSpan={5} className="py-10 text-center text-ink-500">Nenhum cliente com notas vencidas.</td></tr>}
            </tbody>
          </table>
        </div>
      </Card>

      <div className="mt-4 mb-4 grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader title="Inadimplência por faixa de atraso" subtitle="Saldo a receber de títulos vencidos" />
          <div className="h-64 px-2 pb-3 pt-2">
            {faixas.data && (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={faixas.data} layout="vertical" margin={{ left: 16, right: 24 }}>
                  <CartesianGrid horizontal={false} stroke="#F1F2F4" />
                  <XAxis type="number" tickFormatter={(v) => brlCompact(v)} tick={{ fontSize: 12, fill: '#4A5164' }} axisLine={false} tickLine={false} />
                  <YAxis type="category" dataKey="faixa" width={110} tick={{ fontSize: 12, fill: '#23262F' }} axisLine={false} tickLine={false} />
                  <Tooltip cursor={{ fill: '#F8F9FE' }} formatter={(v, _n, p) => [`${brl(Number(v))} · ${p.payload.qtd_titulos} título(s)`, 'Saldo']} />
                  <Bar dataKey="valor" radius={[0, 6, 6, 0]} barSize={18}>
                    {faixas.data.map((_, i) => <Cell key={i} fill={CORES_FAIXA[i]} />)}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>
        </Card>

        <Card>
          <CardHeader title="Evolução da inadimplência" subtitle="Saldo de inadimplência acumulado dos fechamentos mensais + posição atual" />
          <div className="h-64 px-2 pb-3 pt-2">
            {evolucao.length > 1 ? (
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={evolucao} margin={{ left: 8, right: 24, top: 8 }}>
                  <defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#043AD1" stopOpacity={0.18} /><stop offset="100%" stopColor="#043AD1" stopOpacity={0} /></linearGradient></defs>
                  <CartesianGrid vertical={false} stroke="#F1F2F4" />
                  <XAxis dataKey="mes" tick={{ fontSize: 12, fill: '#4A5164' }} axisLine={false} tickLine={false} />
                  <YAxis tickFormatter={(v) => brlCompact(v)} width={64} tick={{ fontSize: 12, fill: '#4A5164' }} axisLine={false} tickLine={false} />
                  <Tooltip formatter={(v) => [brl(Number(v)), 'Inadimplência total']} />
                  <ReferenceLine y={k.meta_inadimplencia_total} stroke="#17181D" strokeDasharray="4 4" label={{ value: 'Meta', position: 'insideTopRight', fontSize: 11, fill: '#17181D' }} />
                  <Area type="monotone" dataKey="valor" stroke="#043AD1" strokeWidth={2} fill="url(#g)" dot={{ r: 3, fill: '#043AD1' }} />
                </AreaChart>
              </ResponsiveContainer>
            ) : <p className="py-16 text-center text-sm text-ink-500">O histórico aparece após o primeiro fechamento mensal.</p>}
          </div>
        </Card>
      </div>

      <Analises previsao={previsao.data} />

    </div>
  )
}

type Analise = 'previsao' | 'recebimentos' | 'diaria' | 'descontos' | 'conferencia'
/** Análises de detalhe do mês: uma por vez, para a página não virar um paredão de cartões. */
function Analises({ previsao }: { previsao?: PrevisaoMes[] }) {
  const [escolha, setVer] = useState<Analise | null>(null)
  const ver: Analise = escolha ?? (previsao && previsao.length > 0 ? 'previsao' : 'recebimentos')
  return (
    <section aria-label="Análises do mês" className="mb-4">
      <div className="mb-2 flex flex-wrap items-center gap-3">
        <h2 className="font-display text-[15px] font-medium">Análises do mês</h2>
        <Segmented<Analise> ariaLabel="Análise" value={ver} onChange={setVer} options={[
          ...(previsao && previsao.length > 0 ? [{ value: 'previsao' as const, label: 'Previsão de fechamento' }] : []),
          { value: 'recebimentos', label: 'Juros e multa' }, { value: 'diaria', label: 'Recebimento dia a dia' }, { value: 'descontos', label: 'Descontos e isenções' }, { value: 'conferencia', label: 'Conferência do faturamento' }]} />
      </div>
      {ver === 'previsao' && previsao && <PrevisaoFechamento linhas={previsao} />}
      {ver === 'recebimentos' && <JurosMultaCard />}
      {ver === 'diaria' && <PrevisaoRecebimentoDiaria />}
      {ver === 'descontos' && <DescontosCard />}
      {ver === 'conferencia' && <ConferenciaFaturamentoCard />}
    </section>
  )
}

function LinhaTop({ c, onOpen }: { c: PipelineCliente; onOpen: () => void }) {
  return (
    <tr onClick={onOpen} className="cursor-pointer border-b border-ink-100 last:border-0 hover:bg-brand-25">
      <td className={cn(td, 'font-medium')}>{c.nome}</td>
      <td className={td}><RiscoBadge faixa={c.faixa_risco} compact /></td>
      <td className={cn(td, 'tabular text-right')}>{c.maior_atraso}d</td>
      <td className={cn(td, 'tabular text-right font-semibold')}>{brl(c.total_atualizado)}</td>
      <td className={td}>{c.motivo_acao_hoje ? <Badge tone="info">{c.motivo_acao_hoje}</Badge> : <span className="text-ink-400">—</span>}</td>
    </tr>
  )
}

function Meta({ titulo, valor, meta, sub }: { titulo: string; valor: number; meta: number; sub: string }) {
  const dentro = valor <= meta
  return (
    <Card className="p-5">
      <div className="flex items-start justify-between">
        <h2 className="text-[13px] font-medium text-ink-500">{titulo}</h2>
        <Badge tone={dentro ? 'ok' : 'danger'}>{dentro ? 'Dentro da meta' : `${pct(valor / meta - 1, 0)} acima da meta`}</Badge>
      </div>
      <div className="tabular mt-1.5 font-display text-[26px] font-medium">{brl(valor)}</div>
      <div className="mb-3 mt-3"><Progress value={valor} target={meta} tone={dentro ? 'ok' : 'danger'} /></div>
      <div className="flex justify-between text-[12px] text-ink-500"><span>{sub}</span><span className="tabular">Meta {brl(meta)}</span></div>
    </Card>
  )
}

function Indicador({ titulo, valor, meta, detalhe, link }: { titulo: string; valor: number | null; meta: number; detalhe: ReactNode; link: string }) {
  const ok = (valor ?? 0) >= meta
  return (
    <Card className="p-5">
      <div className="flex items-start justify-between">
        <h2 className="text-[13px] font-medium text-ink-500">{titulo}</h2>
        <Link to={link} className="text-[13px] font-medium text-brand-700 hover:underline">Ver detalhe</Link>
      </div>
      <div className={cn('tabular mt-1.5 font-display text-[30px] font-medium', ok ? 'text-teal-700' : 'text-orange-700')}>{pct(valor)}</div>
      <div className="mt-1"><Badge tone={ok ? 'ok' : 'neutral'}>Meta {pct(meta, 0)}</Badge></div>
      <p className="mt-3 text-[12px] leading-relaxed text-ink-500">{detalhe}</p>
    </Card>
  )
}

function ScoreCard({ dist }: { dist?: { Alto: number; Médio: number; Baixo: number } }) {
  const total = dist ? dist.Alto + dist.Médio + dist.Baixo : 0
  const linhas = [
    { k: 'Alto' as const, cor: 'bg-danger-600', txt: 'text-danger-700' },
    { k: 'Médio' as const, cor: 'bg-orange-500', txt: 'text-orange-700' },
    { k: 'Baixo' as const, cor: 'bg-teal-500', txt: 'text-teal-700' },
  ]
  return (
    <Card className="p-5">
      <div className="flex items-start justify-between"><h2 className="text-[13px] font-medium text-ink-500">Distribuição do score de risco</h2><Link to="/score" className="text-[13px] font-medium text-brand-700 hover:underline">Ver todos</Link></div>
      <p className="mt-0.5 text-[12px] text-ink-500">{int(total)} clientes com contrato ativo e título em aberto</p>
      <div className="mt-4 space-y-3">
        {linhas.map((l) => {
          const n = dist?.[l.k] ?? 0
          return (
            <div key={l.k}>
              <div className="mb-1 flex justify-between text-[13px]"><span className="font-medium">{l.k}</span><span className={cn('tabular font-semibold', l.txt)}>{int(n)}</span></div>
              <div className="h-2 rounded-full bg-ink-100"><div className={cn('h-full rounded-full', l.cor)} style={{ width: `${total ? (n / total) * 100 : 0}%` }} /></div>
            </div>
          )
        })}
      </div>
    </Card>
  )
}


const ROTULO_PREVISAO: Record<PrevisaoMes['indicador'], { titulo: string; sub: string }> = {
  mes: { titulo: 'Inadimplência do mês', sub: 'vencidos no mês corrente' },
  total: { titulo: 'Inadimplência total', sub: 'todo o vencido' },
  '30_180': { titulo: 'De 30 a 180 dias', sub: 'faixa crítica de recuperação' },
}

/** Onde cada meta de inadimplência deve fechar o mês, pelo comportamento dos últimos meses fechados (cálculo no banco: fn_previsao_mes). */
function PrevisaoFechamento({ linhas }: { linhas: PrevisaoMes[] }) {
  const [ajuda, setAjuda] = useState(false)
  const ref = linhas[0]
  const ordem: PrevisaoMes['indicador'][] = ['mes', 'total', '30_180']
  const dados = ordem.map((i) => linhas.find((l) => l.indicador === i)).filter((l): l is PrevisaoMes => !!l)
  return (
    <Card>
      <CardHeader title="Previsão de fechamento do mês" subtitle={`${ref.dias_restantes} dias até o último dia do mês · ${brlCompact(ref.entrantes)} ainda vencem até lá · taxa de atraso ${pct(ref.taxa_atraso, 0)} · recuperação média ${brl(ref.recuperacao_dia)}/dia`}
        action={<Button size="sm" variant="ghost" onClick={() => setAjuda(true)}><Info className="size-4" aria-hidden />Como é calculado</Button>} />
      {ajuda && <ExplicacaoPrevisao baseMeses={ref.base_meses} onClose={() => setAjuda(false)} />}
      <div className="overflow-x-auto px-2 pb-2 pt-2">
        <table className="w-full text-[13px]">
          <thead><tr className="border-b border-ink-100">
            <th className={th}>Indicador</th><th className={cn(th, 'text-right')}>Hoje</th><th className={cn(th, 'text-right')}>Projeção no fechamento</th>
            <th className={cn(th, 'text-right')}>Faixa provável</th><th className={cn(th, 'text-right')}>Meta</th><th className={th}>Situação prevista</th>
          </tr></thead>
          <tbody>
            {dados.map((l) => {
              const dentro = l.projecao <= l.meta
              const risco = !dentro ? 'danger' : l.pessimista > l.meta ? 'warn' : 'ok'
              return (
                <tr key={l.indicador} className="border-b border-ink-100 last:border-0">
                  <td className={td}><div className="font-medium">{ROTULO_PREVISAO[l.indicador].titulo}</div><div className="text-[12px] text-ink-500">{ROTULO_PREVISAO[l.indicador].sub}</div></td>
                  <td className={cn(td, 'tabular text-right')}>{brl(l.atual)}</td>
                  <td className={cn(td, 'tabular text-right font-display text-[16px] font-medium')}>{brl(l.projecao)}</td>
                  <td className={cn(td, 'tabular text-right text-ink-600')}>{brl(l.otimista)} a {brl(l.pessimista)}</td>
                  <td className={cn(td, 'tabular text-right')}>{brl(l.meta)}</td>
                  <td className={td}>
                    <Badge tone={risco} title={`Cenário otimista ${brl(l.otimista)} · pessimista ${brl(l.pessimista)}`}>
                      {dentro ? (risco === 'warn' ? 'Dentro, com risco' : 'Dentro da meta') : `${pct(l.projecao / l.meta - 1, 0)} acima da meta`}
                    </Badge>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
        <p className="px-3 pb-2 pt-2 text-[12px] text-ink-500">
          {ref.base_meses === 0
            ? 'Ainda não há meses fechados no Contas a Receber importado: a projeção assume que nenhum título a vencer atrasa.'
            : `Baseada nos últimos ${ref.base_meses} meses fechados: quanto do que vence no mês fica em aberto no fim e quanto do vencido antigo é recuperado por dia. Recebimento parcial não conta como pago.`}
        </p>
      </div>
    </Card>
  )
}

function ExplicacaoPrevisao({ baseMeses, onClose }: { baseMeses: number; onClose: () => void }) {
  const T = ({ children }: { children: ReactNode }) => <h3 className="mb-1 mt-4 font-display text-[14px] font-medium first:mt-0">{children}</h3>
  return (
    <Modal open onClose={onClose} size="lg" title="Como a previsão de fechamento é calculada"
      footer={<Button onClick={onClose}>Fechar</Button>}>
      <div className="text-[13px] leading-relaxed text-ink-700">
        <p>O cálculo é feito no banco (<code>fn_previsao_mes</code>) e usa só dados do Contas a Receber importado.</p>

        <T>1. Base de comportamento: os últimos {baseMeses || 3} meses fechados</T>
        <p className="mb-1">Dois números saem deles (parâmetro <code>previsao_meses_base</code>):</p>
        <ul className="list-disc space-y-1 pl-5">
          <li><b>Taxa de atraso.</b> Em cada mês, é a parte do valor que venceu naquele mês e estava em aberto no último dia (não paga, ou paga só depois do último dia), dividida pelo valor que venceu no mês. A taxa usada é a média dos meses. Recebimento parcial conta o saldo que sobrou como em aberto.</li>
          <li><b>Recuperação por dia.</b> É o valor de títulos que já estavam vencidos antes do mês e foram pagos dentro dele, dividido pelos dias do mês, em média. Só entra título pago por inteiro, nunca parcial. Títulos baixados como perda também contam, porque tiram o valor do vencido.</li>
        </ul>

        <T>2. O que ainda vai vencer (as “entrantes”)</T>
        <p>São os títulos em aberto que vencem de hoje até o penúltimo dia do mês. Quem vence no último dia ainda não está vencido no fechamento.</p>

        <T>3. Projeção de cada meta</T>
        <ul className="list-disc space-y-1 pl-5">
          <li><b>Inadimplência do mês</b> = vencido do mês hoje + taxa de atraso × entrantes.</li>
          <li><b>Inadimplência total</b> = vencido total hoje + taxa de atraso × entrantes − recuperação por dia × dias restantes.</li>
          <li><b>De 30 a 180 dias</b> = o vencido de hoje que, até o fechamento, terá entre 30 e 180 dias, menos a fração recuperada no resto do mês. As entrantes não chegam a 30 dias, então ficam de fora.</li>
        </ul>

        <T>4. Faixa provável</T>
        <ul className="list-disc space-y-1 pl-5">
          <li><b>Otimista:</b> menor taxa de atraso e maior recuperação diária entre os meses-base.</li>
          <li><b>Pessimista:</b> maior taxa e menor recuperação.</li>
          <li><b>Situação prevista:</b> “Dentro da meta” se a projeção cabe na meta, “Dentro, com risco” se só o pessimista passa, e “x% acima” se a própria projeção passa.</li>
        </ul>

        <T>Limites do modelo</T>
        <ul className="list-disc space-y-1 pl-5">
          <li>Não conhece promessas de pagamento, acordos, renegociações nem sazonalidade, e não prevê perdas futuras.</li>
          <li>Na faixa de 30 a 180 dias, o vencido só envelhece e a recuperação entra como parte proporcional do total. Por isso a projeção costuma sair acima do valor de hoje.</li>
          <li>Sem meses anteriores completos no Contas a Receber, a taxa vira zero, e o cartão avisa isso no rodapé.</li>
          <li>A recuperação por pagamento e por perda é misturada.</li>
        </ul>
      </div>
    </Modal>
  )
}
