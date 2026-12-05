import { useMemo, useRef, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { ChevronLeft, ChevronRight, Download, ExternalLink, Search, TriangleAlert, Upload } from 'lucide-react'
import { useAuth } from '@/auth/AuthProvider'
import { getContratosInativos, getPerformance, getPerformanceCohort, getPerformanceResumo, getPerformanceTitulos, getTicketsRetencao, importarTicketsRetencao, MOTIVOS_PERFORMANCE, salvarPerformance, usePerformance, usePerformanceResumo, useTicketsRetencao, type PerformanceCliente, type PerformanceEdicao, type RiscoNivel } from '@/data/performance'
import { Badge, Button, Card, Empty, ErrorState, Input, PageHeader, Segmented, Select, Spinner, Stat, th } from '@/components/ui'
import { useToast } from '@/components/Toast'
import { useClienteDrawer } from '@/features/cliente/ClienteDrawer'
import { addMonthsISO, brl, brlCompact, cn, competenciaLabel, dateBR, int, pct, todayISO } from '@/lib/format'
import { exportarXlsxAbas } from '@/lib/exportXlsx'
import { lerPlanilha } from '@/features/importacao/importar'
import { montarAbasPerformance, parseTickets } from '@/lib/performanceXlsx'
import { invalidarPerformance } from '@/data/invalidar'

type Mostrar = 'atraso' | 'criticos' | 'todos'

const COR_RISCO: Record<RiscoNivel, string> = { Baixo: 'bg-cyan-100 text-cyan-800', 'Médio': 'bg-orange-100 text-orange-800', Alto: 'bg-danger-50 text-danger-700' }
const celula = 'px-2 py-2 align-middle text-[12.5px]'

export default function Performance() {
  const { can } = useAuth()
  const { open } = useClienteDrawer()
  const qc = useQueryClient()
  const toast = useToast()
  const [meses, setMeses] = useState<3 | 6>(3)
  // Período rotativo: o usuário escolhe o mês em que a análise começa (padrão: os últimos meses fechados)
  const mesAtual = `${todayISO().slice(0, 7)}-01`
  const [inicioEscolhido, setInicioEscolhido] = useState<string | null>(null)
  const inicio = inicioEscolhido ?? addMonthsISO(mesAtual, -meses)
  const ref = addMonthsISO(inicio, meses)
  const [mostrar, setMostrar] = useState<Mostrar>('atraso')
  const [busca, setBusca] = useState('')
  const lista = usePerformance(meses, ref)
  const resumo = usePerformanceResumo(meses, ref)
  const podeEditar = can('cobrar')
  const [exportando, setExportando] = useState(false)
  const tickets = useTicketsRetencao()
  const arquivoTickets = useRef<HTMLInputElement>(null)

  /** Exporta a análise completa do período (as 8 abas da planilha “Análise Performance Financeira - Novos Clientes”). */
  const exportarCompleto = async () => {
    setExportando(true)
    try {
      const [resumoAtual, clientes, cohort, titulos, inativos, ticketsAtuais] = await Promise.all([
        getPerformanceResumo(meses, ref), getPerformance(meses, ref), getPerformanceCohort(meses, ref), getPerformanceTitulos(meses, ref), getContratosInativos(), getTicketsRetencao(),
      ])
      await exportarXlsxAbas(`profin-performance-clientes-novos-${inicio.slice(0, 7)}-${meses}m`, montarAbasPerformance({ resumo: resumoAtual, clientes, cohort, titulos, inativos, tickets: ticketsAtuais, hoje: todayISO(), minimo: resumoAtual.minimo_atrasos }))
    } catch (e) { toast(e instanceof Error ? e.message : 'Falha ao exportar a análise', 'error') } finally { setExportando(false) }
  }
  const importarTickets = async (file: File) => {
    try {
      const p = parseTickets(await lerPlanilha(file))
      if (p.erro) { toast(p.erro, 'error'); return }
      const n = await importarTicketsRetencao(p.linhas)
      void invalidarPerformance(qc)
      toast(`${int(n)} ticket(s) importados${Object.keys(p.pipelines).length ? ` (${Object.entries(p.pipelines).map(([k, v]) => `${k}: ${v}`).join(', ')})` : ''}`)
    } catch (e) { toast(e instanceof Error ? e.message : 'Não foi possível importar os tickets', 'error') }
  }

  const salvar = useMutation({
    mutationFn: (v: { cnpj: string; campos: PerformanceEdicao }) => salvarPerformance(v.cnpj, v.campos),
    onSuccess: () => { void invalidarPerformance(qc) },
    onError: (e) => toast(e instanceof Error ? e.message : 'Não foi possível salvar', 'error'),
  })

  const todos = lista.data ?? []
  const filtrados = useMemo(() => {
    const q = busca.trim().toLowerCase()
    return todos.filter((c) => {
      if (mostrar === 'atraso' && c.qtd_atrasos === 0 && c.situacao_contrato !== 'Cancelado' && c.situacao_contrato !== 'Suspenso') return false
      if (mostrar === 'criticos' && !c.critico && c.risco_churn !== 'Alto' && c.situacao_contrato !== 'Cancelado') return false
      if (q && !c.cliente.toLowerCase().includes(q) && !c.cnpj.includes(q.replace(/\D/g, '') || '§')) return false
      return true
    })
  }, [todos, mostrar, busca])

  if (lista.error) return <ErrorState error={lista.error} retry={() => void lista.refetch()} />
  const r = resumo.data

  return (
    <div>
      <PageHeader title="Performance de clientes novos"
        subtitle="Clientes que entraram nos últimos meses e ainda não performaram no financeiro: antecipe ações com o CX para manter o cliente e garantir pagamentos em dia."
        actions={<div className="flex flex-wrap gap-2">
          {podeEditar && <>
            <input ref={arquivoTickets} type="file" accept=".xlsx,.xls,.csv" className="hidden" onChange={(e) => { const x = e.target.files?.[0]; e.target.value = ''; if (x) void importarTickets(x) }} />
            <Button onClick={() => arquivoTickets.current?.click()} title="Relatório de tickets do HubSpot (pipeline de Retenção). Substitui a importação anterior."><Upload className="size-4" aria-hidden />Importar tickets de retenção{tickets.data ? ` (${int(tickets.data.length)})` : ''}</Button>
          </>}
          <Button variant="primary" loading={exportando} disabled={!todos.length || !r} onClick={() => void exportarCompleto()} title="Dashboard, clientes com atraso, cohort, situação financeira, base do contas a receber, cancelados e suspensos e tickets de retenção"><Download className="size-4" aria-hidden />Exportar análise (Excel)</Button>
        </div>} />

      <div className="mb-4 flex flex-wrap items-center gap-3">
        <Segmented<'3' | '6'> ariaLabel="Duração do período" value={String(meses) as '3' | '6'} onChange={(v) => setMeses(v === '6' ? 6 : 3)}
          options={[{ value: '3', label: '3 meses' }, { value: '6', label: '6 meses' }]} />
        <div className="flex items-center gap-1 rounded-lg border border-ink-200 bg-white" role="group" aria-label="Mês inicial da análise">
          <button aria-label="Começar um mês antes" onClick={() => setInicioEscolhido(addMonthsISO(inicio, -1))} className="rounded-l-lg p-2 hover:bg-ink-100"><ChevronLeft className="size-4" /></button>
          <span className="min-w-52 px-1 text-center text-sm font-medium">a partir de {competenciaLabel(inicio)}</span>
          <button aria-label="Começar um mês depois" disabled={inicio >= mesAtual} onClick={() => setInicioEscolhido(addMonthsISO(inicio, 1))} className="rounded-r-lg p-2 hover:bg-ink-100 disabled:opacity-40"><ChevronRight className="size-4" /></button>
        </div>
        <Input type="month" value={inicio.slice(0, 7)} max={mesAtual.slice(0, 7)} aria-label="Escolher o mês inicial" className="w-40"
          onChange={(e) => { if (/^\d{4}-\d{2}$/.test(e.target.value)) setInicioEscolhido(`${e.target.value}-01`) }} />
        {inicioEscolhido != null && inicioEscolhido !== addMonthsISO(mesAtual, -meses) && <Button variant="ghost" size="sm" onClick={() => setInicioEscolhido(null)}>Últimos {meses} meses fechados</Button>}
        {r && <p className="text-[13px] text-ink-500">Clientes que entraram de <b>{competenciaLabel(r.inicio)}</b> a <b>{competenciaLabel(r.fim)}</b> · crítico = <b>{r.minimo_atrasos}+ atrasos acima de 5 dias</b>{meses === 6 ? ' (análise de 6 meses ou mais pede 3)' : ''}.</p>}
      </div>

      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4 xl:grid-cols-7">
        <Stat label="Novos clientes" value={int(r?.novos)} sub={r ? r.cohorts.map((c) => `${competenciaLabel(c.cohort).split(' de ')[0].slice(0, 3).toLowerCase()}: ${c.novos}`).join(' · ') : undefined} />
        <Stat label="Cancelados / suspensos" value={`${int(r?.cancelados)} / ${int(r?.suspensos)}`} tone={r?.cancelados ? 'danger' : undefined} sub="contratos do cohort" />
        <Stat label="Com atraso" value={int(r?.com_atraso)} tone={r?.com_atraso ? 'warn' : undefined} sub={r?.taxa_inadimplencia != null ? `${pct(r.taxa_inadimplencia, 0)} dos novos clientes` : undefined} onClick={() => setMostrar('atraso')} active={mostrar === 'atraso'} />
        <Stat label="Críticos" value={int(r?.criticos)} tone={r?.criticos ? 'danger' : undefined} sub={`${r?.minimo_atrasos ?? 2}+ atrasos acima de 5 dias`} onClick={() => setMostrar('criticos')} active={mostrar === 'criticos'} />
        <Stat label="Valor em aberto" value={brlCompact(r?.valor_aberto ?? 0)} sub="títulos vencidos do cohort" />
        <Stat label="Saúde do cliente" value={r?.pct_hs_baixo != null ? pct(r.pct_hs_baixo, 0) : '—'} tone={r?.pct_hs_baixo ? 'warn' : undefined} sub={r ? `com HS abaixo de 50% (de ${int(r.com_hs)} com HS informado)` : undefined} />
        <Stat label="Risco de churn" value={r ? `${r.risco_churn.Alto} alto` : '—'} tone={r?.risco_churn.Alto ? 'danger' : undefined}
          sub={r ? `${r.risco_churn['Médio']} médio · ${r.risco_churn.Baixo} baixo · ${int(r.analisados)} analisados` : undefined} />
      </div>

      {r && r.acoes_pendentes > 0 && (
        <div role="status" className="mb-4 flex items-center gap-2 rounded-xl border border-orange-200 bg-orange-50 px-4 py-2.5 text-[13px] text-orange-800">
          <TriangleAlert className="size-4 shrink-0" aria-hidden />
          <span><b>{int(r.acoes_pendentes)}</b> cliente(s) crítico(s) ou com risco de churn alto ainda sem a ação praticada.</span>
        </div>
      )}

      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Segmented<Mostrar> ariaLabel="Mostrar" value={mostrar} onChange={setMostrar}
          options={[{ value: 'atraso', label: 'Com atraso ou cancelados' }, { value: 'criticos', label: 'Críticos' }, { value: 'todos', label: 'Todos os novos' }]} />
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-2.5 size-4 text-ink-400" aria-hidden />
          <Input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar cliente ou CNPJ" className="w-64 pl-8" aria-label="Buscar" />
        </div>
        <span className="ml-auto text-[13px] text-ink-500">{int(filtrados.length)} de {int(todos.length)} clientes</span>
      </div>

      <Card className="overflow-hidden">
        {lista.isLoading ? <Spinner /> : !todos.length
          ? <Empty title="Nenhum cliente novo no período">Entram os clientes cujo primeiro contrato começou entre {competenciaLabel(inicio)} e {competenciaLabel(addMonthsISO(ref, -1))}. Escolha outro mês inicial.</Empty>
          : !filtrados.length ? <Empty title="Nenhum cliente com esses filtros" />
          : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[1500px] border-collapse">
                <thead>
                  <tr className="text-center text-[11px] font-semibold uppercase tracking-wide text-white">
                    <th colSpan={9} className="bg-brand-700 py-1.5" title="Contas a Receber do Omie + contratos">Gerado pelo sistema — relação de clientes com atraso</th>
                    <th colSpan={4} className="bg-brand-900 py-1.5">Analista — radar para atuação</th>
                    <th colSpan={3} className="bg-ink-800 py-1.5">Saídas</th>
                  </tr>
                  <tr className="border-b border-ink-100 bg-brand-25">
                    <th className={th}>Cliente</th><th className={th}>Cohort</th><th className={cn(th, 'text-center')}>Qtd. atrasos</th><th className={cn(th, 'text-center')}>Em aberto</th>
                    <th className={cn(th, 'text-right')}>Valor em aberto</th><th className={th}>Status dos títulos</th><th className={cn(th, 'text-center')}>Média dias</th><th className={th}>Contrato</th><th className={th}>Ciclo de vida</th>
                    <th className={cn(th, 'text-center')}>HS</th>
                    <th className={th}>Risco financeiro <a href="https://www.pesquisaprotesto.com.br/" target="_blank" rel="noreferrer" className="ml-0.5 inline-flex align-middle text-brand-700" title="Consultar protestos no CENPROT" aria-label="Consultar protestos no CENPROT"><ExternalLink className="size-3" /></a></th>
                    <th className={th}>Risco de churn</th><th className={th}>Motivo da inadimplência</th>
                    <th className={th}>Responsável</th><th className={th}>Ação recomendada</th><th className={cn(th, 'text-center')}>Ação praticada?</th>
                  </tr>
                </thead>
                <tbody>
                  {filtrados.map((c) => <Linha key={c.cnpj} c={c} minimo={r?.minimo_atrasos ?? 2} podeEditar={podeEditar} onSalvar={(campos) => salvar.mutate({ cnpj: c.cnpj, campos })} onAbrir={() => open(c.cnpj)} />)}
                </tbody>
              </table>
            </div>
          )}
      </Card>
      <p className="mt-2 text-[12px] text-ink-500">
        Risco de churn = risco financeiro × HS: risco Baixo ou Médio com HS acima de 50% = Baixo, senão Médio; risco Alto com HS abaixo de 50% = Alto. Cliente com HS abaixo de 50% é risco sintético de churn: o Financeiro
        não aciona o cliente sem alinhar antes com o CX. HS vem do Opslog, o ciclo de vida do pipeline Onboarding do HubSpot e o risco financeiro do CENPROT ou da pesquisa de crédito do Omie (valide com a gestão: custo de R$ 10,90 por pesquisa).
      </p>
    </div>
  )
}

function Linha({ c, minimo, podeEditar, onSalvar, onAbrir }: { c: PerformanceCliente; minimo: number; podeEditar: boolean; onSalvar: (campos: PerformanceEdicao) => void; onAbrir: () => void }) {
  const [hs, setHs] = useState(c.hs == null ? '' : String(c.hs))
  const [motivo, setMotivo] = useState(c.motivo ?? '')
  const [acao, setAcao] = useState(c.acao_recomendada ?? '')
  const hsNum = hs.trim() === '' ? null : Math.max(0, Math.min(100, Number(hs.replace(',', '.'))))
  const hsInvalido = hs.trim() !== '' && (hsNum == null || Number.isNaN(hsNum))
  const lista = 'motivos-performance'

  return (
    <tr className={cn('border-b border-ink-100 hover:bg-brand-25/60', c.situacao_contrato === 'Cancelado' && 'bg-danger-50/40')}>
      <td className={cn(celula, 'min-w-48')}>
        <button type="button" onClick={onAbrir} className="text-left font-medium text-ink-900 hover:text-brand-700 hover:underline">{c.cliente}</button>
        {c.alinhar_cx && <div><Badge tone="warn" title="HS abaixo de 50%: risco sintético de churn. Alinhe com o CX antes de acionar o cliente">Alinhar com o CX antes</Badge></div>}
      </td>
      <td className={cn(celula, 'whitespace-nowrap')}>{competenciaLabel(c.cohort).replace(' de ', '/').toLowerCase()}</td>
      <td className={cn(celula, 'tabular text-center', c.qtd_atrasos >= minimo && 'bg-orange-100 font-semibold')} title={`${c.atrasos_acima_5d} com atraso acima de 5 dias`}>{c.qtd_atrasos}</td>
      <td className={cn(celula, 'tabular text-center')}>{c.qtd_aberto}</td>
      <td className={cn(celula, 'tabular text-right')}>{brl(c.valor_aberto)}</td>
      <td className={cn(celula, 'min-w-44 text-ink-600')}>{c.status_titulos ?? '—'}</td>
      <td className={cn(celula, 'tabular text-center', (c.media_dias_atraso ?? 0) > 5 && 'bg-orange-100 font-semibold')}>{c.media_dias_atraso ?? '—'}</td>
      <td className={celula}>{c.situacao_contrato === 'Cancelado' ? <Badge tone="danger" title={c.cancelou_antes_12m ? 'Cancelou com menos de 12 meses de contrato' : undefined}>Cancelado{c.cancelou_antes_12m ? ' < 12m' : ''}</Badge> : c.situacao_contrato === 'Suspenso' ? <Badge tone="warn">Suspenso</Badge> : <span className="text-ink-500">Ativo</span>}</td>
      <td className={celula}>
        <Select value={c.ciclo_vida ?? ''} disabled={!podeEditar} aria-label="Ciclo de vida" className="h-8 w-40 text-[12.5px]" onChange={(e) => onSalvar({ ciclo_vida: (e.target.value || null) as PerformanceCliente['ciclo_vida'] })}>
          <option value="">—</option><option>Implantação</option><option>Sucesso do Cliente</option>
        </Select>
      </td>
      <td className={cn(celula, 'text-center', c.hs != null && (c.hs < 50 ? 'bg-danger-50' : 'bg-cyan-100'))}>
        <input value={hs} inputMode="decimal" disabled={!podeEditar} aria-label="Health score (%)" placeholder="%" onChange={(e) => setHs(e.target.value)}
          onBlur={() => { if (!hsInvalido && hsNum !== c.hs) onSalvar({ hs: hsNum }) }}
          className={cn('h-8 w-16 rounded-md border bg-white/70 px-1.5 text-center tabular text-[12.5px]', hsInvalido ? 'border-danger-600' : 'border-ink-200')} />
      </td>
      <td className={cn(celula, c.risco_financeiro && COR_RISCO[c.risco_financeiro])}>
        <Select value={c.risco_financeiro ?? ''} disabled={!podeEditar} aria-label="Risco financeiro" className="h-8 w-28 text-[12.5px]" onChange={(e) => onSalvar({ risco_financeiro: (e.target.value || null) as RiscoNivel | null })}>
          <option value="">—</option><option>Baixo</option><option>Médio</option><option>Alto</option>
        </Select>
      </td>
      <td className={cn(celula, 'text-center font-medium', c.risco_churn && COR_RISCO[c.risco_churn])}>{c.risco_churn ?? <span className="text-ink-400" title="Informe o risco financeiro e o HS">—</span>}</td>
      <td className={celula}>
        <input value={motivo} list={lista} disabled={!podeEditar} aria-label="Motivo da inadimplência" placeholder="—" onChange={(e) => setMotivo(e.target.value)}
          onBlur={() => { if ((motivo.trim() || null) !== (c.motivo ?? null)) onSalvar({ motivo: motivo.trim() || null }) }} className="h-8 w-48 rounded-md border border-ink-200 bg-white px-2 text-[12.5px]" />
        <datalist id={lista}>{MOTIVOS_PERFORMANCE.map((m) => <option key={m} value={m} />)}</datalist>
      </td>
      <td className={celula}>
        <Select value={c.responsavel ?? ''} disabled={!podeEditar} aria-label="Responsável pela saída" className="h-8 w-36 text-[12.5px]" onChange={(e) => onSalvar({ responsavel: (e.target.value || null) as PerformanceCliente['responsavel'] })}>
          <option value="">{c.responsavel_sugerido ? `sugestão: ${c.responsavel_sugerido}` : '—'}</option><option>financeiro</option><option>CX</option><option>financeiro + CX</option>
        </Select>
      </td>
      <td className={celula}>
        <input value={acao} disabled={!podeEditar} aria-label="Ação recomendada" placeholder={c.acao_sugerida ?? '—'} onChange={(e) => setAcao(e.target.value)}
          onBlur={() => { if ((acao.trim() || null) !== (c.acao_recomendada ?? null)) onSalvar({ acao_recomendada: acao.trim() || null }) }} className="h-8 w-60 rounded-md border border-ink-200 bg-white px-2 text-[12.5px]" />
      </td>
      <td className={cn(celula, 'text-center')}>
        <input type="checkbox" checked={c.acao_praticada} disabled={!podeEditar} aria-label="Ação praticada" className="size-4 accent-brand-600" onChange={(e) => onSalvar({ acao_praticada: e.target.checked })} />
        {c.atualizado_em && <div className="text-[10.5px] text-ink-400" title="Última atualização do radar do analista">{dateBR(c.atualizado_em)}</div>}
      </td>
    </tr>
  )
}
