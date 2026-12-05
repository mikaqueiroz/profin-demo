import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { ChevronLeft, ChevronRight, Download, HelpCircle, Search } from 'lucide-react'
import { useAuth } from '@/auth/AuthProvider'
import {
  conferirAnaliseFaturamento, CRITICA_ROTULO, useAnaliseFatMotivos, useAnaliseFaturamento, useAnaliseFaturamentoResumo,
  type AnaliseFatLinha, type AnaliseFatMotivo, type CriticaFat,
} from '@/data/analiseFaturamento'
import { Badge, Button, Card, Empty, ErrorState, Input, Modal, PageHeader, Select, Spinner, Stat, td, th } from '@/components/ui'
import { useToast } from '@/components/Toast'
import { useGatilhosAnalise, type GatilhoAnalise } from '@/data/validacaoContrato'
import { useClienteDrawer } from '@/features/cliente/ClienteDrawer'
import { addMonthsISO, brl, cn, competenciaLabel, dateBR, int, monthShort, pct, todayISO } from '@/lib/format'
import { exportarXlsx } from '@/lib/exportXlsx'
import { rotaCalculo } from '@/lib/rotas'

type Filtro = 'criticas' | 'pendentes' | 'reabertas' | 'normalizadas' | 'todos' | CriticaFat

const sinal = (v: number | null) => (v == null ? '—' : `${v > 0 ? '+' : ''}${(v * 100).toFixed(0)}%`)

/** Análise de faturamento do mês (feita todo dia 20): faturamento por cliente em M-2, M-1 e M, a crítica de cada um e a conferência. */
export default function AnaliseFaturamento() {
  const mesAtual = `${todayISO().slice(0, 7)}-01`
  const [competencia, setCompetencia] = useState(mesAtual)
  const [filtro, setFiltro] = useState<Filtro>('criticas')
  const [busca, setBusca] = useState('')
  const [premissas, setPremissas] = useState(false)
  const motivos = useAnaliseFatMotivos().data ?? []
  const { data, isLoading, error, refetch } = useAnaliseFaturamento(competencia)
  const resumo = useAnaliseFaturamentoResumo(competencia)
  const { can } = useAuth()
  const { open } = useClienteDrawer()
  const qc = useQueryClient()
  const toast = useToast()
  const podeConferir = can('fechar')
  const gatilhosMes = useGatilhosAnalise(competencia).data
  const gatilhosPorCnpj = useMemo(() => { const m = new Map<string, GatilhoAnalise[]>(); for (const g of gatilhosMes ?? []) m.set(g.cnpj, [...(m.get(g.cnpj) ?? []), g]); return m }, [gatilhosMes])

  const mut = useMutation({
    mutationFn: (v: { cnpj: string; conferido: boolean; observacao: string | null; motivo: string | null }) => conferirAnaliseFaturamento(competencia, v.cnpj, v.conferido, v.observacao, v.motivo),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['analise-fat'] }); void qc.invalidateQueries({ queryKey: ['analise-fat-resumo'] }); void qc.invalidateQueries({ queryKey: ['analise-fat-alerta'] }) },
    onError: (e) => toast(e instanceof Error ? e.message : 'Não foi possível salvar', 'error'),
  })

  const linhas = useMemo(() => {
    const q = busca.trim().toLowerCase()
    return (data ?? []).filter((l) => {
      if (q && !l.cliente.toLowerCase().includes(q) && !l.cnpj.includes(q.replace(/\D/g, '') || '§')) return false
      if (filtro === 'criticas') return !!l.critica
      if (filtro === 'pendentes') return !!l.critica && !l.conferido
      if (filtro === 'reabertas') return l.situacao_conferencia === 'reaberta'
      if (filtro === 'normalizadas') return l.situacao_conferencia === 'normalizada'
      if (filtro === 'todos') return true
      return l.critica === filtro
    })
  }, [data, filtro, busca])

  if (error) return <ErrorState error={error} retry={() => void refetch()} />
  const r = resumo.data
  const m = (n: number) => monthShort(addMonthsISO(competencia, n))
  const Chip = ({ v, label, n }: { v: Filtro; label: string; n?: number }) => (
    <button onClick={() => setFiltro(v)} aria-pressed={filtro === v}
      className={cn('rounded-lg border px-3 py-1.5 text-[13px] font-medium', filtro === v ? 'border-brand-600 bg-brand-100 text-brand-700' : 'border-ink-200 text-ink-600 hover:bg-ink-100')}>
      {label}{n != null && <span className="tabular ml-1 text-ink-500">{n}</span>}
    </button>
  )

  return (
    <div>
      <PageHeader title="Análise de faturamento"
        subtitle="Todo dia 20: compara o faturamento de cada cliente com os 2 meses anteriores, aponta o que precisa de conferência e registra o que foi conferido."
        actions={<><Button onClick={() => setPremissas(true)}><HelpCircle className="size-4" aria-hidden />Premissas dos motivos</Button><Button disabled={!linhas.length} onClick={() => void exportarXlsx(`profin-analise-faturamento-${competencia.slice(0, 7)}`, linhas, colunas(competencia), 'Análise')}><Download className="size-4" aria-hidden />Exportar</Button></>} />

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-1 rounded-lg border border-ink-200 bg-white">
          <button aria-label="Mês anterior" onClick={() => setCompetencia(addMonthsISO(competencia, -1))} className="rounded-l-lg p-2 hover:bg-ink-100"><ChevronLeft className="size-4" /></button>
          <span className="min-w-40 text-center text-sm font-medium">{competenciaLabel(competencia)}</span>
          <button aria-label="Próximo mês" onClick={() => setCompetencia(addMonthsISO(competencia, 1))} className="rounded-r-lg p-2 hover:bg-ink-100"><ChevronRight className="size-4" /></button>
        </div>
        {competencia !== mesAtual && <Button variant="ghost" size="sm" onClick={() => setCompetencia(mesAtual)}>Mês atual</Button>}
        {r && <span className="text-[13px] text-ink-500">O faturamento de {monthShort(competencia)} entra até <b>{dateBR(r.corte)}</b>; {m(-1)} e {m(-2)} entram inteiros. Base: notas emitidas COM contrato (Contas a Receber importado); faturamento sem contrato não entra.</span>}
      </div>

      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Críticas a conferir" value={`${int(r?.conferidas)} de ${int(r?.criticas)}`} tone={r && r.conferidas < r.criticas ? 'warn' : 'ok'} sub={r?.pct_conferidas == null ? 'sem críticas' : `${pct(r.pct_conferidas, 0)} conferido${r.reabertas ? ` · ${r.reabertas} reaberta(s) pela última importação` : ''}`} />
        <Stat label={`Faturado em ${m(-1)}`} value={brl(r?.fat_mes_1)} sub={`${m(-2)}: ${brl(r?.fat_mes_2)}`} />
        <Stat label={`Faturado em ${monthShort(competencia)} (até o dia ${r ? r.corte.slice(8) : '20'})`} value={brl(r?.fat_mes_0)} tone="brand" />
        <Stat label="Variação sobre o mês anterior" value={sinal(r?.variacao_total ?? null)} sub={`${int(r?.clientes)} clientes com faturamento`} />
      </div>

      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Chip v="criticas" label="Com crítica" n={r?.criticas} />
        <Chip v="pendentes" label="A conferir" n={r ? r.criticas - r.conferidas : undefined} />
        {!!r?.reabertas && <Chip v="reabertas" label="Reabertas" n={r.reabertas} />}
        {!!r?.normalizadas && <Chip v="normalizadas" label="Normalizadas" n={r.normalizadas} />}
        {(Object.keys(CRITICA_ROTULO) as CriticaFat[]).filter((c) => r?.por_critica[c]).map((c) => <Chip key={c} v={c} label={CRITICA_ROTULO[c].rotulo} n={r?.por_critica[c]?.qtd} />)}
        <Chip v="todos" label="Todos" n={r?.clientes} />
        <div className="relative ml-auto">
          <Search className="pointer-events-none absolute left-2.5 top-2.5 size-4 text-ink-400" aria-hidden />
          <Input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Cliente ou CNPJ" className="w-56 pl-8" aria-label="Buscar" />
        </div>
      </div>

      <Card className="overflow-hidden">
        {isLoading ? <Spinner /> : !linhas.length
          ? <Empty title="Nenhum cliente neste filtro">{filtro === 'pendentes' ? 'Todas as críticas deste mês já foram conferidas.' : 'Ajuste o filtro ou o mês.'}</Empty>
          : (
            <div className="overflow-x-auto">
              <table className="w-full text-[13px]">
                <thead><tr className="border-b border-ink-100 bg-brand-25">
                  <th className={th}>Cliente</th><th className={cn(th, 'text-right')}>{m(-2)}</th><th className={cn(th, 'text-right')}>{m(-1)}</th><th className={cn(th, 'text-right')}>{monthShort(competencia)}</th>
                  <th className={cn(th, 'text-right')}>Var. M-1</th><th className={th}>Crítica</th><th className={th}>Conferido</th><th className={cn(th, 'min-w-[13rem]')}>Motivo</th><th className={cn(th, 'min-w-[16rem]')}>Observação</th>
                </tr></thead>
                <tbody>
                  {linhas.map((l) => <Linha key={l.cnpj} l={l} gatilhos={gatilhosPorCnpj.get(l.cnpj) ?? []} competencia={competencia} motivos={motivos} podeConferir={podeConferir} salvando={mut.isPending && mut.variables?.cnpj === l.cnpj}
                    onAbrir={() => open(l.cnpj)} onSalvar={(conferido, observacao, motivo) => mut.mutate({ cnpj: l.cnpj, conferido, observacao, motivo })} />)}
                </tbody>
              </table>
            </div>
          )}
      </Card>
      <Modal open={premissas} onClose={() => setPremissas(false)} title="Premissas dos motivos" size="lg" footer={<Button onClick={() => setPremissas(false)}>Fechar</Button>}>
        <p className="mb-3 text-[13px] text-ink-600">Escolha o motivo que <b>impactou a diferença</b>, conforme a relevância do valor. Apresentação analítica a partir de junho.</p>
        <dl className="divide-y divide-ink-100 text-[13px]">
          {motivos.map((m) => (
            <div key={m.motivo} className="py-2"><dt className="font-medium">{m.motivo}</dt><dd className="text-ink-600">{m.descricao ?? 'Sem descrição cadastrada.'}</dd></div>
          ))}
        </dl>
      </Modal>
    </div>
  )
}

const REJEITADO = 'Gatilho sugerido não confere'
function Linha({ l, gatilhos, competencia, motivos, podeConferir, salvando, onAbrir, onSalvar }: { l: AnaliseFatLinha; gatilhos: GatilhoAnalise[]; competencia: string; motivos: AnaliseFatMotivo[]; podeConferir: boolean; salvando: boolean; onAbrir: () => void; onSalvar: (conferido: boolean, observacao: string | null, motivo: string | null) => void }) {
  const [obs, setObs] = useState(l.observacao ?? '')
  const c = l.critica ? CRITICA_ROTULO[l.critica] : null
  return (
    <tr className={cn('border-b border-ink-100 last:border-0', l.critica && !l.conferido && 'bg-orange-50/60')}>
      <td className={td}><button onClick={onAbrir} className="text-left font-medium hover:text-brand-700 hover:underline">{l.cliente}</button><Link to={rotaCalculo({ competencia, busca: l.cnpj })} className="block text-[11.5px] font-medium text-brand-700 hover:underline">contratos no cálculo</Link></td>
      <td className={cn(td, 'tabular text-right text-ink-600')}>{brl(l.mes_2)}</td>
      <td className={cn(td, 'tabular text-right')}>{brl(l.mes_1)}</td>
      <td className={cn(td, 'tabular text-right font-medium')}>{brl(l.mes_0)}</td>
      <td className={cn(td, 'tabular text-right', l.variacao != null && l.variacao < -0.2 && 'text-danger-700', l.variacao != null && l.variacao > 0.3 && 'text-brand-700')}>{sinal(l.variacao)}</td>
      <td className={td}>{c ? <Badge tone={c.tom} title={c.dica}>{c.rotulo}</Badge> : <span className="text-ink-400">—</span>}{l.motivo_reabertura && <span className="mt-1 block max-w-[16rem] text-[11.5px] text-orange-700">{l.motivo_reabertura}</span>}</td>
      <td className={td}>
        {l.situacao_conferencia === 'reaberta' && <Badge tone="warn" title={l.motivo_reabertura ?? undefined} className="mb-1">Reaberta</Badge>}
        {l.situacao_conferencia === 'normalizada' && <Badge tone="ok" title="A divergência conferida deixou de existir depois da última importação">Normalizada</Badge>}
        {l.critica
          ? <input type="checkbox" className="size-4 accent-brand-600" disabled={!podeConferir || salvando} checked={l.conferido} aria-label={`Conferido: ${l.cliente}`}
              onChange={(e) => onSalvar(e.target.checked, obs.trim() || null, l.motivo)} title={l.conferido_em ? `Conferido em ${dateBR(l.conferido_em)}` : undefined} />
          : <span className="text-ink-300">—</span>}
      </td>
      <td className={td}>
        {l.critica || l.motivo
          ? <Select value={l.motivo ?? ''} disabled={!podeConferir || salvando} aria-label={`Motivo: ${l.cliente}`} className="h-8 text-[13px]"
              onChange={(e) => onSalvar(l.conferido, obs.trim() || null, e.target.value || null)}>
              <option value="">Selecione…</option>
              {motivos.map((m) => <option key={m.motivo} value={m.motivo} title={m.descricao ?? undefined}>{m.motivo}</option>)}
            </Select>
          : null}
        {l.critica && !l.conferido && gatilhos.length > 0 && (l.observacao ?? '').startsWith(REJEITADO) && <p className="mt-1 text-[11.5px] text-ink-500">Sugestão automática rejeitada: escolha o motivo.</p>}
        {l.critica && !l.conferido && gatilhos.length > 0 && !(l.observacao ?? '').startsWith(REJEITADO) && (
          <div className="mt-1.5 space-y-1 rounded-md border border-brand-200 bg-brand-25 p-1.5 text-[11.5px]" aria-label={`Gatilhos do mês: ${l.cliente}`}>
            <div className="font-semibold text-brand-700">Gatilhos do mês</div>
            {gatilhos.slice(0, 4).map((g) => <div key={g.gatilho + g.detalhe} title={g.detalhe}><b>{g.motivo ?? 'Sem motivo sugerido'}</b>: {g.detalhe}</div>)}
            {podeConferir && (
              <div className="flex gap-1 pt-0.5">
                <Button size="sm" disabled={salvando || !gatilhos.some((g) => g.motivo)} onClick={() => onSalvar(true, obs.trim() || gatilhos.slice(0, 4).map((g) => g.detalhe).join('; ').slice(0, 480), gatilhos.find((g) => g.motivo)?.motivo ?? null)}>Está correto</Button>
                <Button size="sm" variant="ghost" disabled={salvando} onClick={() => onSalvar(false, `${REJEITADO}: ${gatilhos[0].gatilho}`, null)}>Não está correto</Button>
              </div>
            )}
          </div>
        )}
      </td>
      <td className={td}>
        {l.critica || l.observacao
          ? <Input value={obs} onChange={(e) => setObs(e.target.value)} disabled={!podeConferir} placeholder={podeConferir ? 'Observação…' : ''} className="h-8 text-[13px]" aria-label={`Observação: ${l.cliente}`}
              onBlur={() => { if ((l.observacao ?? '') !== obs.trim()) onSalvar(l.conferido, obs.trim() || null, l.motivo) }} />
          : null}
      </td>
    </tr>
  )
}

const colunas = (competencia: string) => [
  { titulo: 'Cliente', valor: (l: AnaliseFatLinha) => l.cliente, largura: 40 }, { titulo: 'CNPJ', valor: (l: AnaliseFatLinha) => l.cnpj },
  { titulo: monthShort(addMonthsISO(competencia, -2)), valor: (l: AnaliseFatLinha) => l.mes_2 }, { titulo: monthShort(addMonthsISO(competencia, -1)), valor: (l: AnaliseFatLinha) => l.mes_1 },
  { titulo: monthShort(competencia), valor: (l: AnaliseFatLinha) => l.mes_0 }, { titulo: 'Var M-1', valor: (l: AnaliseFatLinha) => l.variacao },
  { titulo: 'Crítica', valor: (l: AnaliseFatLinha) => (l.critica ? CRITICA_ROTULO[l.critica].rotulo : '-') }, { titulo: 'Conferido', valor: (l: AnaliseFatLinha) => (l.critica ? (l.conferido ? 'Sim' : 'Não') : '') }, { titulo: 'Situação da conferência', valor: (l: AnaliseFatLinha) => l.situacao_conferencia },
  { titulo: 'Motivo', valor: (l: AnaliseFatLinha) => l.motivo, largura: 30 },
  { titulo: 'Observação', valor: (l: AnaliseFatLinha) => l.observacao, largura: 50 },
]
