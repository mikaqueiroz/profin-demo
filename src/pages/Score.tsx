import { useMemo, useState } from 'react'
import { Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { Download, Search } from 'lucide-react'
import { useClientesLista } from '@/data/concessoes'
import { useParametros, usePipeline } from '@/data/queries'
import { useAtrasoMedio, useScoreLista } from '@/data/score'
import type { FaixaRisco } from '@/data/types'
import { Badge, Button, Card, CardHeader, Empty, ErrorState, Input, PageHeader, Select, Spinner, Stat, td, th } from '@/components/ui'
import { CarteiraBadge, RiscoBadge } from '@/components/badges'
import { useClienteDrawer } from '@/features/cliente/ClienteDrawer'
import { brl, brlCompact, cn, dateBR, int, pct } from '@/lib/format'
import { exportarXlsx } from '@/lib/exportXlsx'
import { useScoreTotais } from '@/data/totais'

const COR_FAIXA: Record<FaixaRisco, string> = { Alto: '#D92D20', Médio: '#CB4D00', Baixo: '#039BA9' }

export default function Score() {
  const score = useScoreLista()
  const atrasoMedio = useAtrasoMedio().data
  const mediaAtraso = useMemo(() => new Map((atrasoMedio ?? []).map((a) => [a.cnpj, a] as const)), [atrasoMedio])
  const clientes = useClientesLista()
  const pipe = usePipeline()
  const params = useParametros()
  const { open } = useClienteDrawer()
  const [busca, setBusca] = useState('')
  const [faixa, setFaixa] = useState('')
  const [carteira, setCarteira] = useState('')
  const [soInadimplentes, setSoInadimplentes] = useState(false)

  const porCnpj = useMemo(() => new Map((clientes.data ?? []).map((c) => [c.cnpj, c] as const)), [clientes.data])
  const vencidoPor = useMemo(() => new Map((pipe.data ?? []).map((c) => [c.cnpj, c] as const)), [pipe.data])
  const corte = (k: string, padrao: number) => Number((params.data ?? []).find((p) => p.chave === k)?.valor ?? padrao)
  const corteBaixo = corte('score_corte_baixo', 10)
  const corteAlto = corte('score_corte_alto', 25)

  const linhas = useMemo(() => (score.data ?? []).map((s) => ({ ...s, cliente: porCnpj.get(s.cnpj), venc: vencidoPor.get(s.cnpj) })), [score.data, porCnpj, vencidoPor])
  const filtradas = useMemo(() => {
    const q = busca.trim().toLowerCase()
    return linhas.filter((l) => {
      if (q && !(l.cliente?.nome ?? '').toLowerCase().includes(q) && !l.cnpj.includes(q.replace(/\D/g, '') || '§')) return false
      if (faixa && l.faixa !== faixa) return false
      if (carteira && l.cliente?.carteira !== carteira) return false
      if (soInadimplentes && !l.venc) return false
      return true
    })
  }, [linhas, busca, faixa, carteira, soInadimplentes])

  const totais = useScoreTotais().data // totais por faixa vêm do banco (vw_score_totais)
  const resumo = useMemo(() => {
    const f = (x: FaixaRisco) => (totais ?? []).find((t) => t.faixa === x)
    return { Alto: f('Alto')?.clientes ?? 0, Médio: f('Médio')?.clientes ?? 0, Baixo: f('Baixo')?.clientes ?? 0, vencAlto: f('Alto')?.valor_vencido ?? 0, vencMedio: f('Médio')?.valor_vencido ?? 0, mrrAlto: f('Alto')?.mrr ?? 0 }
  }, [totais])

  const histograma = useMemo(() => {
    const passo = 5
    const baldes = Array.from({ length: 12 }, (_, i) => ({ de: i * passo, n: 0 }))
    for (const l of linhas) baldes[Math.min(11, Math.floor(Number(l.score) / passo))].n++
    return baldes.map((b) => ({ faixa: b.de >= 55 ? '55+' : `${b.de}–${b.de + passo}`, n: b.n, cor: b.de >= corteAlto ? COR_FAIXA.Alto : b.de >= corteBaixo ? COR_FAIXA.Médio : COR_FAIXA.Baixo }))
  }, [linhas, corteAlto, corteBaixo])

  if (score.isLoading) return <Spinner />
  if (score.error) return <ErrorState error={score.error} retry={() => void score.refetch()} />
  const calculado = score.data?.[0]?.data_calculo

  return (
    <div>
      <PageHeader title="Score preditivo"
        subtitle={`Probabilidade de a próxima fatura de cada cliente atrasar mais de 5 dias${calculado ? ` · recalculado em ${dateBR(calculado)}` : ''}. Clientes com contrato ativo.`}
        actions={<Button onClick={() => void exportarXlsx('profin-score-preditivo', filtradas, [
          { titulo: 'Cliente', valor: (l) => l.cliente?.nome, largura: 36 }, { titulo: 'CNPJ', valor: (l) => l.cnpj }, { titulo: 'Carteira', valor: (l) => l.cliente?.carteira },
          { titulo: 'MRR', valor: (l) => l.cliente?.mrr }, { titulo: 'Score (%)', valor: (l) => Number(l.score) }, { titulo: 'Faixa', valor: (l) => l.faixa },
          { titulo: 'Faturas pagas', valor: (l) => l.faturas_pagas }, { titulo: 'Faturas em atraso', valor: (l) => l.faturas_atraso }, { titulo: 'Taxa de atraso', valor: (l) => l.taxa_atraso }, { titulo: 'Média de dias de atraso', valor: (l) => mediaAtraso.get(l.cnpj)?.media_dias_atraso ?? 0 },
          { titulo: 'Títulos vencidos', valor: (l) => l.vencidos }, { titulo: 'Valor vencido', valor: (l) => l.venc?.valor_vencido ?? 0 }, { titulo: 'Motivo', valor: (l) => l.motivo, largura: 40 },
        ], 'Score')}><Download className="size-4" aria-hidden />Exportar</Button>} />

      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Risco alto" value={int(resumo.Alto)} tone="danger" sub={`${brlCompact(resumo.vencAlto)} vencidos · MRR ${brlCompact(resumo.mrrAlto)}`} onClick={() => setFaixa((v) => (v === 'Alto' ? '' : 'Alto'))} active={faixa === 'Alto'} />
        <Stat label="Risco médio" value={int(resumo.Médio)} tone="warn" sub={`${brlCompact(resumo.vencMedio)} vencidos`} onClick={() => setFaixa((v) => (v === 'Médio' ? '' : 'Médio'))} active={faixa === 'Médio'} />
        <Stat label="Risco baixo" value={int(resumo.Baixo)} tone="ok" onClick={() => setFaixa((v) => (v === 'Baixo' ? '' : 'Baixo'))} active={faixa === 'Baixo'} />
        <Stat label="Clientes pontuados" value={int(linhas.length)} sub={`cortes: baixo < ${corteBaixo}% · alto ≥ ${corteAlto}%`} />
      </div>

      <div className="mb-4 grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader title="Distribuição do score" subtitle="Clientes por faixa de probabilidade de atraso (%)" />
          <div className="h-52 px-2 pb-3 pt-2">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={histograma}>
                <CartesianGrid vertical={false} stroke="#F1F2F4" />
                <XAxis dataKey="faixa" tick={{ fontSize: 11, fill: '#4A5164' }} axisLine={false} tickLine={false} />
                <YAxis allowDecimals={false} tick={{ fontSize: 12, fill: '#4A5164' }} axisLine={false} tickLine={false} width={36} />
                <Tooltip formatter={(v) => [`${v} cliente(s)`, 'Clientes']} cursor={{ fill: '#F8F9FE' }} />
                <Bar dataKey="n" radius={[4, 4, 0, 0]}>{histograma.map((b, i) => <Cell key={i} fill={b.cor} />)}</Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>
        <Card>
          <CardHeader title="Como o score é calculado" />
          <ul className="list-disc space-y-1 px-9 pb-4 pt-2 text-[13px] text-ink-700">
            <li>Regressão logística sobre o histórico de pagamento de cada cliente.</li>
            <li>Pesam a <b>taxa de atraso</b> (suavizada), os <b>títulos vencidos</b>, o <b>valor médio em aberto</b> e as <b>faturas pagas</b>.</li>
            <li>Atraso atual acima de 60 dias força faixa Alta; fatura paga com até 5 dias de atraso não conta como atraso.</li>
            <li>Recebimento parcial não conta como pago.</li>
            <li>Os cortes e coeficientes ficam em Configurações → Parâmetros.</li>
          </ul>
        </Card>
      </div>

      <div className="mb-3 flex flex-wrap items-center gap-2">
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-2.5 size-4 text-ink-400" aria-hidden />
          <Input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Cliente ou CNPJ" className="w-56 pl-8" aria-label="Buscar" />
        </div>
        <Select value={faixa} onChange={(e) => setFaixa(e.target.value)} className="w-40" aria-label="Faixa"><option value="">Toda faixa</option><option>Alto</option><option>Médio</option><option>Baixo</option></Select>
        <Select value={carteira} onChange={(e) => setCarteira(e.target.value)} className="w-44" aria-label="Carteira"><option value="">Toda carteira</option><option>Diamond</option><option>Gold</option><option>Silver</option><option>Bronze</option></Select>
        <label className="flex items-center gap-2 text-[13px]"><input type="checkbox" className="size-4 accent-brand-600" checked={soInadimplentes} onChange={(e) => setSoInadimplentes(e.target.checked)} />Só com título vencido</label>
        <span className="ml-auto text-[13px] text-ink-500">{int(filtradas.length)} de {int(linhas.length)} clientes</span>
      </div>

      <Card>
        <div className="overflow-x-auto">
          <table className="w-full text-[13px]">
            <thead><tr className="border-b border-ink-100 bg-brand-25">
              <th className={th}>Cliente</th><th className={th}>Carteira</th><th className={cn(th, 'text-right')}>MRR</th><th className={th}>Score</th><th className={th}>Faixa</th>
              <th className={cn(th, 'text-right')}>Pagas / em atraso</th><th className={cn(th, 'text-right')}>Taxa de atraso</th><th className={cn(th, 'text-right')} title="Média de dias das faturas que atrasaram (pagas com atraso e vencidas em aberto)">Média de atraso</th><th className={cn(th, 'text-right')}>Vencido hoje</th><th className={th}>Motivo</th>
            </tr></thead>
            <tbody>
              {filtradas.slice(0, 400).map((l) => (
                <tr key={l.cnpj} onClick={() => open(l.cnpj)} className="cursor-pointer border-b border-ink-100 last:border-0 hover:bg-brand-25">
                  <td className={cn(td, 'max-w-64 truncate font-medium')} title={l.cliente?.nome}>{l.cliente?.nome ?? l.cnpj}</td>
                  <td className={td}>{l.cliente ? <CarteiraBadge carteira={l.cliente.carteira} /> : '—'}</td>
                  <td className={cn(td, 'tabular text-right')}>{brl(l.cliente?.mrr)}</td>
                  <td className={td}>
                    <div className="flex items-center gap-2"><span className="tabular w-10 font-semibold">{Number(l.score).toFixed(1)}%</span>
                      <div className="h-1.5 w-20 rounded-full bg-ink-100"><div className="h-full rounded-full" style={{ width: `${Math.min(100, Number(l.score) * 2)}%`, background: COR_FAIXA[l.faixa] }} /></div></div>
                  </td>
                  <td className={td}><RiscoBadge faixa={l.faixa} compact /></td>
                  <td className={cn(td, 'tabular text-right')}>{int(l.faturas_pagas)} / {int(l.faturas_atraso)}</td>
                  <td className={cn(td, 'tabular text-right')}>{pct(l.taxa_atraso, 0)}</td>
                  <td className={cn(td, 'tabular text-right')}>{mediaAtraso.get(l.cnpj) ? `${Number(mediaAtraso.get(l.cnpj)!.media_dias_atraso).toFixed(1).replace('.', ',')} d` : <span className="text-ink-400">—</span>}</td>
                  <td className={cn(td, 'tabular text-right')}>{l.venc ? <span className="font-medium text-danger-700">{brl(l.venc.valor_vencido)}</span> : <span className="text-ink-400">—</span>}</td>
                  <td className={cn(td, 'max-w-72 truncate text-ink-600')} title={l.motivo ?? undefined}>{l.motivo ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {filtradas.length === 0 && <Empty title="Nenhum cliente neste filtro">O score é calculado a cada importação do Contas a Receber.</Empty>}
        {filtradas.length > 400 && <p className="border-t border-ink-100 px-4 py-2 text-[12px] text-ink-500"><Badge>mostrando 400</Badge> Refine os filtros ou exporte para ver todos.</p>}
      </Card>
    </div>
  )
}
