import { Fragment, useEffect, useMemo, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Link, useSearchParams } from 'react-router-dom'
import { AlertTriangle, ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Pencil, Plus, Search, Trash2, Upload } from 'lucide-react'
import { useAuth } from '@/auth/AuthProvider'
import {
  faturarAnual, MESES_CURTOS, sincronizarAnuais, removerCondicaoAnual, removerContratoAnual, removerUnidadeAnual, reabrirAnual, salvarAnual, useAnualCondicoes, useAnualSerie, useAnualUnidades, useAnuaisContratos, useAnuaisMes, useAnuaisPrevisao,
  type AnualCondicao, type AnualContrato, type AnualMes,
} from '@/data/anuais'
import { Badge, Button, Card, Empty, ErrorState, Field, Input, Modal, PageHeader, Segmented, Select, Spinner, Stat, td, th } from '@/components/ui'
import { useToast } from '@/components/Toast'
import { ImportarAnuais } from '@/features/anuais/ImportarAnuais'
import { addMonthsISO, brl, cn, competenciaLabel, dateBR, int, todayISO } from '@/lib/format'
import { invalidarAnuais } from '@/data/invalidar'
import { rotaCalculo } from '@/lib/rotas'
import { confirmar } from '@/components/Dialogo'

type Aba = 'mes' | 'contratos'
const ALERTA: Record<string, { rotulo: string; dica: string }> = {
  situacao: { rotulo: 'Contrato não ativo', dica: 'Contrato suspenso ou cancelado: não fatura' },
  sem_valor: { rotulo: 'Sem valor da anuidade', dica: 'Informe o valor total dos serviços do contrato' },
  sem_regra: { rotulo: 'Sem franquia ou valor da placa adicional', dica: 'Informe as condições (ou marque que o contrato não cobra placa adicional)' },
  dados_incompletos: { rotulo: 'Meses sem placas', dica: 'Faltam meses de placas no período: o adicional pode estar incompleto' },
}
const mesesTxt = (m: number[] | null) => (m?.length ? m.map((x) => MESES_CURTOS[x - 1]).join(' e ') : '—')
const mesAno = (iso: string) => `${MESES_CURTOS[Number(iso.slice(5, 7)) - 1]}/${iso.slice(2, 4)}`

export default function ContratosAnuais() {
  const { can } = useAuth()
  const podeEditar = can('importar')
  const mesAtual = `${todayISO().slice(0, 7)}-01`
  const [competencia, setCompetencia] = useState(mesAtual)
  const [params] = useSearchParams()
  const [aba, setAba] = useState<Aba>(() => (params.get('aba') === 'contratos' ? 'contratos' : 'mes'))
  const [importando, setImportando] = useState(false)
  const [editando, setEditando] = useState<{ contrato: AnualContrato | null } | null>(null)
  const [faturando, setFaturando] = useState<AnualMes | null>(null)
  const qcAuto = useQueryClient()
  const toastAuto = useToast()
  // a lista sai sozinha dos contratos e serviços: ao abrir a página (e no botão) puxa os contratos não mensais, as unidades e a franquia/placa adicional dos serviços
  const sincroniza = useMutation({
    mutationFn: (_manual: boolean) => sincronizarAnuais(),
    onSuccess: async (r, manual) => {
      await invalidarAnuais(qcAuto)
      if (r.contratos_novos || r.unidades || r.condicoes || manual) toastAuto(r.contratos_novos || r.unidades || r.condicoes ? `Contratos anuais atualizados dos contratos e serviços: ${int(r.contratos_novos)} contrato(s) novo(s), ${int(r.unidades)} unidade(s), ${int(r.condicoes)} condição(ões) deduzida(s) do serviço` : 'Contratos anuais já estão em dia com os contratos e serviços')
    },
    onError: (e) => toastAuto(e instanceof Error ? e.message : 'Não foi possível atualizar dos contratos', 'error'),
  })
  useEffect(() => { if (podeEditar) sincroniza.mutate(false) }, [podeEditar]) // eslint-disable-line react-hooks/exhaustive-deps
  const mes = useAnuaisMes(competencia)
  const contratos = useAnuaisContratos()
  const M = mes.data ?? []
  const ativos = (contratos.data ?? []).filter((c) => c.situacao === 'Ativo')
  const pendentes = M.filter((m) => m.situacao === 'Ativo' && !m.faturado)
  const alertas = M.filter((m) => m.alerta && m.alerta !== 'situacao' && !m.faturado)
  const porConfigurar = ativos.filter((c) => c.cobra_adicional && (c.franquia_placas == null || c.valor_placa_adicional == null)).length

  return (
    <div>
      <PageHeader title="Contratos anuais" subtitle="Contratos faturados a cada 12 (ou 6) meses, com franquia de placas incluída e cobrança das placas adicionais acumuladas no período. Substitui a planilha de controle de placa adicional."
        actions={<>
          {podeEditar && <Button loading={sincroniza.isPending} onClick={() => sincroniza.mutate(true)} title="Puxa dos contratos e serviços os contratos não mensais, as unidades e a franquia/placa adicional">Atualizar dos contratos</Button>}
          {podeEditar && <Button onClick={() => setImportando(true)}><Upload className="size-4" aria-hidden />Importar planilha</Button>}
          {podeEditar && <Button variant="primary" onClick={() => setEditando({ contrato: null })}><Plus className="size-4" aria-hidden />Novo contrato anual</Button>}
        </>} />

      <div className="mb-4 flex flex-wrap items-center gap-3">
        <div className="flex items-center gap-1 rounded-lg border border-ink-200 bg-white">
          <button aria-label="Mês anterior" onClick={() => setCompetencia(addMonthsISO(competencia, -1))} className="rounded-l-lg p-2 hover:bg-ink-100"><ChevronLeft className="size-4" /></button>
          <span className="min-w-44 text-center text-sm font-medium">Faturamento de {competenciaLabel(competencia)}</span>
          <button aria-label="Próximo mês" onClick={() => setCompetencia(addMonthsISO(competencia, 1))} className="rounded-r-lg p-2 hover:bg-ink-100"><ChevronRight className="size-4" /></button>
        </div>
        <Button size="sm" variant="ghost" onClick={() => setCompetencia(mesAtual)}>Mês atual</Button>
      </div>

      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Faturam neste mês" value={int(M.filter((m) => m.situacao === 'Ativo').length)} sub={`${int(M.filter((m) => m.faturado).length)} já faturado(s)`} onClick={() => setAba('mes')} />
        <Stat label="A faturar" value={brl(pendentes.reduce((s, m) => s + m.total_calculado, 0))} tone={pendentes.length ? 'warn' : 'ok'} sub={`${int(pendentes.length)} contrato(s): anuidade + placas adicionais`} onClick={() => setAba('mes')} />
        <Stat label="Para conferir" value={int(alertas.length)} tone={alertas.length ? 'danger' : undefined} sub="neste mês, sem condição ou com meses sem placas" onClick={() => setAba('mes')} />
        <Stat label="Contratos ativos" value={int(ativos.length)} sub={`${int(porConfigurar)} sem franquia ou valor da placa adicional`} tone={porConfigurar ? 'warn' : undefined} onClick={() => setAba('contratos')} />
      </div>

      <div className="mb-3 flex gap-1 border-b border-ink-100" role="tablist">
        {([['mes', 'Faturamento do mês'], ['contratos', 'Todos os contratos']] as const).map(([id, label]) => (
          <button key={id} role="tab" aria-selected={aba === id} onClick={() => setAba(id)}
            className={cn('-mb-px whitespace-nowrap border-b-2 px-4 py-2 text-sm font-medium', aba === id ? 'border-brand-600 text-brand-700' : 'border-transparent text-ink-500 hover:text-ink-900')}>{label}</button>
        ))}
      </div>

      {aba === 'mes' && <FaturamentoMes competencia={competencia} lista={M} carregando={mes.isLoading} erro={mes.error} refetch={() => void mes.refetch()} podeEditar={podeEditar} onFaturar={setFaturando} onEditar={(c) => setEditando({ contrato: (contratos.data ?? []).find((x) => x.contrato === c) ?? null })} />}
      {aba === 'contratos' && <TodosContratos lista={contratos.data ?? []} carregando={contratos.isLoading} podeEditar={podeEditar} onEditar={(c) => setEditando({ contrato: c })} />}

      <ImportarAnuais open={importando} onClose={() => setImportando(false)} />
      {editando && <ContratoEditor contrato={editando.contrato} onClose={() => setEditando(null)} />}
      {faturando && <FaturarModal item={faturando} competencia={competencia} onClose={() => setFaturando(null)} />}
    </div>
  )
}

// ── Faturamento do mês ──────────────────────────────────────────────────────
function FaturamentoMes({ competencia, lista, carregando, erro, refetch, podeEditar, onFaturar, onEditar }: { competencia: string; lista: AnualMes[]; carregando: boolean; erro: unknown; refetch: () => void; podeEditar: boolean; onFaturar: (m: AnualMes) => void; onEditar: (contrato: string) => void }) {
  const [aberto, setAberto] = useState<string | null>(null)
  const qc = useQueryClient()
  const toast = useToast()
  const reabrir = useMutation({
    mutationFn: (contrato: string) => reabrirAnual(contrato, competencia),
    onSuccess: () => { void invalidarAnuais(qc); toast('Faturamento reaberto') },
    onError: (e) => toast(e instanceof Error ? e.message : 'Não foi possível reabrir', 'error'),
  })
  if (erro) return <ErrorState error={erro as Error} retry={refetch} />
  return (
    <Card className="overflow-hidden">
      {carregando ? <Spinner /> : !lista.length ? <Empty title={`Nenhum contrato anual fatura em ${competenciaLabel(competencia)}`}>Use as setas para ver outros meses ou importe a planilha de controle.</Empty> : (
        <div className="overflow-x-auto">
          <table className="w-full text-[13px]">
            <thead><tr className="border-b border-ink-100 bg-brand-25">
              <th className={th} aria-label="Detalhe" /><th className={th}>Cliente</th><th className={th}>Contrato</th><th className={cn(th, 'text-right')}>Anuidade</th><th className={cn(th, 'text-right')}>Placas</th>
              <th className={cn(th, 'text-right')}>Placas adicionais do período</th><th className={cn(th, 'text-right')}>Total a faturar</th><th className={th}>Situação</th><th className={th} />
            </tr></thead>
            <tbody>
              {lista.map((m) => {
                const exp = aberto === m.contrato
                return (
                  <Fragment key={m.contrato}>
                    <tr onClick={() => setAberto(exp ? null : m.contrato)} className="cursor-pointer border-b border-ink-100 hover:bg-brand-25">
                      <td className={cn(td, 'w-8')}>{exp ? <ChevronUp className="size-4" aria-hidden /> : <ChevronDown className="size-4" aria-hidden />}</td>
                      <td className={cn(td, 'font-medium')}>{m.cliente ?? '—'}<span className="block text-[11.5px] font-normal text-ink-500">{m.periodicidade_meses === 12 ? 'anual' : `a cada ${m.periodicidade_meses} meses`} · fatura em {mesesTxt(m.meses_faturamento)}</span></td>
                      <td className={cn(td, 'tabular')}>{m.contrato}<Link to={rotaCalculo({ competencia, contrato: m.contrato })} onClick={(e) => e.stopPropagation()} className="block text-[11px] font-medium text-brand-700 hover:underline">ver no cálculo</Link></td>
                      <td className={cn(td, 'tabular text-right')}>{m.valor_anuidade == null ? '—' : brl(m.valor_anuidade)}</td>
                      <td className={cn(td, 'tabular text-right')}>{m.placas_atual ?? '—'}{m.franquia_placas != null && <span className="block text-[11px] text-ink-500">franquia {m.franquia_placas}</span>}</td>
                      <td className={cn(td, 'tabular text-right')}>{!m.cobra_adicional ? <span className="text-ink-400">não cobra</span> : m.adicional_periodo == null ? '—' : brl(m.adicional_periodo)}</td>
                      <td className={cn(td, 'tabular text-right font-semibold')}>{brl(m.total_calculado)}{m.faturado && m.valor_faturado != null && Math.abs(m.valor_faturado - m.total_calculado) > 0.5 && <span className="block text-[11px] font-normal text-orange-700">faturado {brl(m.valor_faturado)}</span>}</td>
                      <td className={td}>
                        {m.faturado ? <Badge tone="ok" title={m.faturado_em ? `Faturado em ${dateBR(m.faturado_em)}` : undefined}>Faturado{m.nf ? ` · NF ${m.nf}` : ''}</Badge>
                          : m.alerta ? <Badge tone={m.alerta === 'situacao' ? 'neutral' : 'warn'} title={ALERTA[m.alerta].dica}>{ALERTA[m.alerta].rotulo}</Badge> : <Badge tone="brand">A faturar</Badge>}
                      </td>
                      <td className={cn(td, 'whitespace-nowrap text-right')} onClick={(e) => e.stopPropagation()}>
                        {podeEditar && (m.faturado ? <Button size="sm" variant="ghost" onClick={() => reabrir.mutate(m.contrato)}>Reabrir</Button> : m.situacao === 'Ativo' && <Button size="sm" variant="primary" onClick={() => onFaturar(m)}>Marcar faturado</Button>)}
                        {podeEditar && <Button size="sm" variant="ghost" aria-label="Editar contrato" onClick={() => onEditar(m.contrato)}><Pencil className="size-3.5" aria-hidden /></Button>}
                      </td>
                    </tr>
                    {exp && <tr className="border-b border-ink-100 bg-brand-25/60"><td /><td colSpan={8} className="px-3 py-3"><Serie contrato={m.contrato} competencia={competencia} /></td></tr>}
                  </Fragment>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  )
}

function Serie({ contrato, competencia }: { contrato: string; competencia: string }) {
  const s = useAnualSerie(contrato, competencia)
  if (s.isLoading) return <Spinner />
  const L = s.data ?? []
  const total = L.reduce((x, l) => x + (l.adicional ?? 0), 0)
  return (
    <div>
      <p className="mb-2 text-[12px] text-ink-600">Adicional do mês = (placas − franquia) × valor da placa adicional da vigência. A fonte é o consolidado do Opslog quando existe; antes disso, o histórico da planilha.</p>
      <table className="w-full max-w-3xl text-[12.5px]">
        <thead><tr className="text-left text-[11px] uppercase tracking-wide text-ink-500"><th className="py-1 pr-2">Mês</th><th className="pr-2 text-right">Placas</th><th className="pr-2">Fonte</th><th className="pr-2 text-right">Franquia</th><th className="pr-2 text-right">Excedente</th><th className="pr-2 text-right">R$/placa</th><th className="text-right">Adicional</th></tr></thead>
        <tbody>
          {L.map((l) => (
            <tr key={l.competencia} className={cn('border-t border-ink-100', l.placas == null && 'text-orange-700')}>
              <td className="py-1 pr-2">{mesAno(l.competencia)}</td>
              <td className="tabular pr-2 text-right">{l.placas ?? 'sem dado'}</td>
              <td className="pr-2">{l.fonte ?? '—'}</td>
              <td className="tabular pr-2 text-right">{l.franquia_placas ?? '—'}</td>
              <td className={cn('tabular pr-2 text-right', (l.excedente ?? 0) > 0 && 'font-semibold')}>{l.excedente ?? '—'}</td>
              <td className="tabular pr-2 text-right">{l.valor_placa_adicional == null ? '—' : brl(l.valor_placa_adicional)}</td>
              <td className="tabular text-right font-semibold">{l.adicional == null ? '—' : brl(l.adicional)}</td>
            </tr>
          ))}
          <tr className="border-t-2 border-ink-200 font-semibold"><td className="py-1 pr-2" colSpan={6}>Total de placas adicionais do período</td><td className="tabular text-right">{brl(total)}</td></tr>
        </tbody>
      </table>
    </div>
  )
}

function FaturarModal({ item, competencia, onClose }: { item: AnualMes; competencia: string; onClose: () => void }) {
  const qc = useQueryClient()
  const toast = useToast()
  const [anuidade, setAnuidade] = useState(String(item.valor_anuidade ?? ''))
  const [adicional, setAdicional] = useState(String(Math.max(item.adicional_periodo ?? 0, 0)))
  const [nf, setNf] = useState('')
  const [nota, setNota] = useState('')
  const n = (s: string) => { const t = s.trim().replace(',', '.'); if (t === '') return null; const v = Number(t); return Number.isFinite(v) ? v : null }
  const salvar = useMutation({
    mutationFn: () => faturarAnual(item.contrato, competencia, n(anuidade), n(adicional), nf.trim() || null, nota.trim() || null),
    onSuccess: () => { void invalidarAnuais(qc); toast('Faturamento marcado como feito'); onClose() },
    onError: (e) => toast(e instanceof Error ? e.message : 'Não foi possível salvar', 'error'),
  })
  return (
    <Modal open onClose={onClose} title={`Marcar como faturado · ${item.cliente ?? item.contrato}`} footer={<><Button onClick={onClose}>Cancelar</Button><Button variant="primary" loading={salvar.isPending} onClick={() => salvar.mutate()}>Marcar faturado</Button></>}>
      <div className="space-y-3 text-[13px]">
        <p className="text-ink-600">Informe o que foi (ou será) faturado no Omie neste ciclo. O cálculo do ProFin é a sugestão: {brl(item.valor_anuidade ?? 0)} de anuidade + {brl(item.adicional_periodo ?? 0)} de placas adicionais. Em caso de isenção ou negociação, ajuste o valor e registre o motivo.</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Anuidade faturada (R$)"><Input value={anuidade} inputMode="decimal" onChange={(e) => setAnuidade(e.target.value)} /></Field>
          <Field label="Placas adicionais faturadas (R$)"><Input value={adicional} inputMode="decimal" onChange={(e) => setAdicional(e.target.value)} /></Field>
          <Field label="Nota fiscal"><Input value={nf} onChange={(e) => setNf(e.target.value)} /></Field>
          <Field label="Observação"><Input value={nota} onChange={(e) => setNota(e.target.value)} placeholder="Ex.: isenção de placas adicionais acordada" /></Field>
        </div>
      </div>
    </Modal>
  )
}

// ── Todos os contratos ──────────────────────────────────────────────────────
function TodosContratos({ lista, carregando, podeEditar, onEditar }: { lista: AnualContrato[]; carregando: boolean; podeEditar: boolean; onEditar: (c: AnualContrato) => void }) {
  const [params] = useSearchParams()
  const [busca, setBusca] = useState(() => params.get('busca') ?? '')
  const [sit, setSit] = useState<'Ativo' | 'todos'>('Ativo')
  const prev = useAnuaisPrevisao()
  const previsaoDe = useMemo(() => new Map((prev.data ?? []).map((p) => [p.contrato, p] as const)), [prev.data])
  const L = useMemo(() => {
    const q = busca.trim().toLowerCase()
    return lista.filter((c) => (sit === 'todos' || c.situacao === 'Ativo') && (!q || (c.cliente ?? '').toLowerCase().includes(q) || c.contrato.toLowerCase().includes(q)))
  }, [lista, busca, sit])
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Segmented<'Ativo' | 'todos'> ariaLabel="Situação" value={sit} onChange={setSit} options={[{ value: 'Ativo', label: 'Ativos' }, { value: 'todos', label: 'Todos' }]} />
        <div className="relative"><Search className="pointer-events-none absolute left-2.5 top-2.5 size-4 text-ink-400" aria-hidden /><Input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Cliente ou contrato" className="w-64 pl-8" aria-label="Buscar" /></div>
        <span className="ml-auto text-[13px] text-ink-500">{int(L.length)} contratos</span>
      </div>
      <Card className="overflow-hidden">
        {carregando ? <Spinner /> : !L.length ? <Empty title="Nenhum contrato anual">Importe a planilha de controle ou cadastre um contrato novo.</Empty> : (
          <div className="overflow-x-auto">
            <table className="w-full text-[13px]">
              <thead><tr className="border-b border-ink-100 bg-brand-25"><th className={th}>Cliente</th><th className={th}>Contrato</th><th className={th}>Fatura em</th><th className={cn(th, 'text-right')}>Valor</th><th className={cn(th, 'text-right')}>Franquia / placa adicional</th><th className={cn(th, 'text-right')}>Placas</th><th className={cn(th, 'text-right')}>Adicionais no período</th><th className={cn(th, 'text-right')}>Previsão do faturamento</th><th className={th}>Próximo</th><th className={th}>Último faturado</th><th className={th} /></tr></thead>
              <tbody>
                {L.map((c) => {
                  const semRegra = c.cobra_adicional && (c.franquia_placas == null || c.valor_placa_adicional == null)
                  return (
                    <tr key={c.contrato} className="border-b border-ink-100 align-top last:border-0">
                      <td className={cn(td, 'font-medium')}>{c.cliente ?? '—'}{c.situacao !== 'Ativo' && <Badge tone="neutral" className="ml-1.5">{c.situacao}</Badge>}{c.origem === 'profin' && <Badge tone="brand" className="ml-1.5">ProFin</Badge>}</td>
                      <td className={cn(td, 'tabular')}>{c.contrato}</td>
                      <td className={td}>{mesesTxt(c.meses_faturamento)}<span className="block text-[11.5px] text-ink-500">{c.periodicidade_meses === 12 ? 'anual' : `a cada ${c.periodicidade_meses} meses`}</span></td>
                      <td className={cn(td, 'tabular text-right')}>{c.valor_total == null ? '—' : brl(c.valor_total)}</td>
                      <td className={cn(td, 'tabular text-right')}>{!c.cobra_adicional ? <span className="text-ink-400">não cobra</span> : semRegra ? <Badge tone="warn" title={c.regra_adicional ?? undefined}>configurar</Badge> : <>{c.franquia_placas} pl. · {brl(c.valor_placa_adicional ?? 0)}</>}</td>
                      <td className={cn(td, 'tabular text-right')}>{c.placas_atual ?? '—'}{c.competencia_placas && <span className="block text-[11px] text-ink-500">{mesAno(c.competencia_placas)}</span>}</td>
                      <td className={cn(td, 'tabular text-right')}>{(() => { const p = previsaoDe.get(c.contrato); if (!c.cobra_adicional) return <span className="text-ink-400">não cobra</span>; if (!p || p.placas_adicionais == null) return <span className="text-ink-400">—</span>; return <><b>{p.placas_adicionais}</b> pl. agora<span className="block text-[11.5px] text-ink-500">acumulado {brl(p.adicional_acumulado ?? 0)}</span></> })()}</td>
                      <td className={cn(td, 'tabular text-right')}>{(() => { const p = previsaoDe.get(c.contrato); return p ? <>{brl(p.previsao_total)}<span className="block text-[11.5px] text-ink-500">fatura em {mesAno(p.proximo_faturamento)}</span></> : <span className="text-ink-400">—</span> })()}</td>
                      <td className={td}>{c.proximo_faturamento ? mesAno(c.proximo_faturamento) : '—'}</td>
                      <td className={td}>{c.ultimo_faturamento ? mesAno(c.ultimo_faturamento) : '—'}</td>
                      <td className={cn(td, 'text-right')}>{podeEditar && <Button size="sm" variant="ghost" onClick={() => onEditar(c)}><Pencil className="size-3.5" aria-hidden />Editar</Button>}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  )
}

// ── Cadastro / edição do contrato anual ─────────────────────────────────────
export function ContratoEditor({ contrato, onClose }: { contrato: AnualContrato | null; onClose: () => void }) {
  const qc = useQueryClient()
  const toast = useToast()
  const [criado, setCriado] = useState(false)
  const novo = !contrato && !criado
  const [f, setF] = useState({ contrato: '', cliente: '', cod_empresa: '', situacao: 'Ativo', periodicidade_meses: '12', valor_total: '', vendedor: '', tipo_faturamento: '', observacao: '', cobra_adicional: true, compensa_credito: false })
  const [meses, setMeses] = useState<number[]>([])
  useEffect(() => {
    if (!contrato) return
    setF({ contrato: contrato.contrato, cliente: contrato.cliente ?? '', cod_empresa: contrato.cod_empresa == null ? '' : String(contrato.cod_empresa), situacao: contrato.situacao, periodicidade_meses: String(contrato.periodicidade_meses), valor_total: contrato.valor_total == null ? '' : String(contrato.valor_total), vendedor: contrato.vendedor ?? '', tipo_faturamento: contrato.tipo_faturamento ?? '', observacao: contrato.observacao ?? '', cobra_adicional: contrato.cobra_adicional, compensa_credito: contrato.compensa_credito })
    setMeses(contrato.meses_faturamento ?? [])
  }, [contrato])
  const num = (s: string) => { const t = s.trim().replace(',', '.'); if (t === '') return null; const v = Number(t); return Number.isFinite(v) ? v : null }
  const set = (k: string, v: string | boolean) => setF((x) => ({ ...x, [k]: v }))
  const salvar = useMutation({
    mutationFn: () => salvarAnual(f.contrato.trim(), {
      cliente: f.cliente.trim() || null, cod_empresa: num(f.cod_empresa), situacao: f.situacao as AnualContrato['situacao'], periodicidade_meses: Number(f.periodicidade_meses) || 12, meses_faturamento: meses.length ? [...meses].sort((a, b) => a - b) : null,
      valor_total: num(f.valor_total), vendedor: f.vendedor.trim() || null, tipo_faturamento: f.tipo_faturamento.trim() || null, observacao: f.observacao.trim() || null, cobra_adicional: f.cobra_adicional, compensa_credito: f.compensa_credito,
    }, null, null),
    onSuccess: () => { void invalidarAnuais(qc); toast('Contrato anual salvo'); if (novo) setCriado(true) },
    onError: (e) => toast(e instanceof Error ? e.message : 'Não foi possível salvar', 'error'),
  })
  const tirar = useMutation({
    mutationFn: () => removerContratoAnual(f.contrato.trim()),
    onSuccess: (r) => {
      void qc.invalidateQueries()
      toast(r.ainda_anual_no_omie ? `Contrato ${r.contrato} saiu dos anuais, mas no Omie ele ainda está com periodicidade de ${r.periodicidade_omie} meses: ajuste lá também. Recalcule o faturamento para cobrar como mensal.` : `Contrato ${r.contrato} saiu dos anuais. Recalcule o faturamento do mês para cobrar como mensal.`)
      onClose()
    },
    onError: (e) => toast(e instanceof Error ? e.message : 'Não foi possível tirar o contrato dos anuais', 'error'),
  })
  const alterna = (m: number) => setMeses((x) => (x.includes(m) ? x.filter((y) => y !== m) : [...x, m]))
  return (
    <Modal open onClose={onClose} title={novo ? 'Novo contrato anual' : `Contrato ${f.contrato} · ${f.cliente}`} size="lg"
      footer={<>{!novo && <Button variant="danger" className="mr-auto" loading={tirar.isPending} title="O contrato deixou de ser anual e passou a ser cobrado todo mês" onClick={() => { void confirmar(`O contrato ${f.contrato} deixou de ser anual e passou a mensal?

Ele sai de Contratos anuais (fica arquivado, dá para desfazer) e passa a ser calculado todo mês no faturamento.`).then((ok) => { if (ok) { tirar.mutate(); } })}}>Deixou de ser anual</Button>}<Button onClick={onClose}>Fechar</Button><Button variant="primary" loading={salvar.isPending} disabled={!f.contrato.trim()} onClick={() => salvar.mutate()}>Salvar contrato</Button></>}>
      <div className="space-y-5 text-[13px]">
        <div className="grid gap-3 sm:grid-cols-4">
          <Field label="Contrato (Omie)"><Input value={f.contrato} disabled={!novo} onChange={(e) => set('contrato', e.target.value)} placeholder="2026/00123" /></Field>
          <div className="sm:col-span-2"><Field label="Cliente"><Input value={f.cliente} onChange={(e) => set('cliente', e.target.value)} /></Field></div>
          <Field label="Cód. empresa (Opslog)"><Input value={f.cod_empresa} inputMode="numeric" onChange={(e) => set('cod_empresa', e.target.value.replace(/\D/g, ''))} /></Field>
          <Field label="Situação"><Select value={f.situacao} onChange={(e) => set('situacao', e.target.value)}>{['Ativo', 'Suspenso', 'Cancelado'].map((s) => <option key={s}>{s}</option>)}</Select></Field>
          <Field label="Periodicidade"><Select value={f.periodicidade_meses} onChange={(e) => set('periodicidade_meses', e.target.value)}>{[['12', 'Anual (12 meses)'], ['6', 'Semestral (6 meses)'], ['3', 'Trimestral (3 meses)']].map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select></Field>
          <Field label="Valor da anuidade (R$)"><Input value={f.valor_total} inputMode="decimal" onChange={(e) => set('valor_total', e.target.value)} /></Field>
          <Field label="Vendedor"><Input value={f.vendedor} onChange={(e) => set('vendedor', e.target.value)} /></Field>
        </div>
        {contrato?.valor_renovacao_em && <p className="rounded-lg bg-brand-25 p-3 text-[12.5px] text-ink-600">A anuidade e o valor da placa adicional acompanham a <b>renovação de {mesAno(contrato.valor_renovacao_em)}</b>: ao concluir “valores no Omie” no pipeline, o valor novo vem para cá sozinho. Se corrigir o valor aqui, a correção vale até a próxima renovação.</p>}
        <div>
          <p className="mb-1 text-[12px] font-semibold uppercase tracking-wide text-ink-500">Meses de faturamento</p>
          <div className="flex flex-wrap gap-1" role="group" aria-label="Meses de faturamento">{MESES_CURTOS.map((n, i) => <button key={n} type="button" aria-pressed={meses.includes(i + 1)} onClick={() => alterna(i + 1)} className={cn('rounded-md border px-2.5 py-1 text-[12.5px]', meses.includes(i + 1) ? 'border-brand-600 bg-brand-600 text-white' : 'border-ink-200 bg-white text-ink-700 hover:bg-ink-50')}>{n}</button>)}</div>
        </div>
        <div className="space-y-2">
          <label className="flex items-start gap-2"><input type="checkbox" className="mt-0.5 size-4 accent-brand-600" checked={f.cobra_adicional} onChange={(e) => set('cobra_adicional', e.target.checked)} /><span>Cobra placa adicional (acima da franquia de placas do contrato)</span></label>
          <label className="flex items-start gap-2"><input type="checkbox" className="mt-0.5 size-4 accent-brand-600" checked={f.compensa_credito} onChange={(e) => set('compensa_credito', e.target.checked)} /><span>Compensa crédito: meses abaixo da franquia abatem o adicional dos outros meses do período</span></label>
        </div>
        <Field label="Observação"><Input value={f.observacao} onChange={(e) => set('observacao', e.target.value)} placeholder="Ex.: isenção acordada por e-mail, cobrança conjunta com outro contrato" /></Field>
        {!novo && <PeriodoAtual contrato={f.contrato} />}
        {novo ? <p className="rounded-lg bg-brand-25 p-3 text-ink-600">Salve o contrato para cadastrar as <b>condições</b> (franquia e valor da placa adicional) e as <b>unidades</b>.</p> : <>
          <Condicoes contrato={f.contrato} />
          <Unidades contrato={f.contrato} codEmpresa={num(f.cod_empresa)} />
        </>}
      </div>
    </Modal>
  )
}

/** Índice do período em andamento: placas adicionais já registradas e a previsão do faturamento do contrato. */
function PeriodoAtual({ contrato }: { contrato: string }) {
  const prev = useAnuaisPrevisao()
  const p = (prev.data ?? []).find((x) => x.contrato === contrato)
  if (prev.isLoading) return null
  if (!p) return <p className="rounded-lg bg-brand-25 p-3 text-[12.5px] text-ink-600">Sem período em andamento: o contrato precisa estar ativo e ter os meses de faturamento marcados.</p>
  const caixa = (titulo: string, valor: string, sub?: string) => <div className="rounded-lg border border-ink-100 p-2.5"><div className="text-[11px] font-semibold uppercase tracking-wide text-ink-500">{titulo}</div><div className="tabular text-[15px] font-semibold">{valor}</div>{sub && <div className="text-[11.5px] text-ink-500">{sub}</div>}</div>
  return (
    <section className="space-y-2">
      <h3 className="text-[12px] font-semibold uppercase tracking-wide text-ink-500">Período em andamento · {mesAno(p.periodo_inicio)} a {mesAno(p.proximo_faturamento)}</h3>
      <div className="grid gap-2 sm:grid-cols-5">
        {caixa('Placas agora', p.placas_atual == null ? '—' : String(p.placas_atual), p.competencia_placas ? `em ${mesAno(p.competencia_placas)} · franquia ${p.franquia ?? '—'}` : 'sem placas no período')}
        {caixa('Placas adicionais', p.placas_adicionais == null ? '—' : String(p.placas_adicionais), p.valor_placa == null ? 'sem valor da placa' : `× ${brl(p.valor_placa)} por placa`)}
        {caixa('Adicional acumulado', p.adicional_acumulado == null ? '—' : brl(p.adicional_acumulado), `${p.meses_com_dado} de ${p.meses_total} meses com placas`)}
        {caixa('Adicional previsto', p.adicional_previsto == null ? '—' : brl(p.adicional_previsto), p.meses_restantes ? `mantendo as placas por mais ${p.meses_restantes} mês(es)` : 'período fechado')}
        {caixa('Previsão do faturamento', brl(p.previsao_total), `anuidade ${brl(p.anuidade ?? 0)} + adicional`)}
      </div>
    </section>
  )
}

/** Uma condição por vigência, editável na própria linha. Franquia ou valor em branco herdam o da vigência anterior (é o que o cálculo usa). */
function LinhaCondicao({ contrato, k, anteriores, onSalvo, onRemover }: { contrato: string; k: AnualCondicao; anteriores: AnualCondicao[]; onSalvo: () => void; onRemover: () => void }) {
  const toast = useToast()
  const fmt = (x: number | null) => (x == null ? '' : String(x).replace('.', ','))
  const [fr, setFr] = useState(fmt(k.franquia_placas))
  const [vl, setVl] = useState(fmt(k.valor_placa_adicional))
  useEffect(() => { setFr(fmt(k.franquia_placas)); setVl(fmt(k.valor_placa_adicional)) }, [k.franquia_placas, k.valor_placa_adicional]) // eslint-disable-line react-hooks/exhaustive-deps
  const n = (s: string) => { const t = s.trim().replace(',', '.'); if (t === '') return null; const x = Number(t); return Number.isFinite(x) ? x : null }
  const herdaFr = anteriores.find((a) => a.franquia_placas != null)?.franquia_placas ?? null
  const herdaVl = anteriores.find((a) => a.valor_placa_adicional != null)?.valor_placa_adicional ?? null
  const sujo = n(fr) !== (k.franquia_placas ?? null) || n(vl) !== (k.valor_placa_adicional ?? null)
  const salvar = useMutation({
    mutationFn: () => salvarAnual(contrato, {}, { vigencia_inicio: k.vigencia_inicio, franquia_placas: n(fr), valor_placa_adicional: n(vl), regra_adicional: k.regra_adicional }, null),
    onSuccess: () => { onSalvo(); toast('Condição salva') }, onError: (e) => toast(e instanceof Error ? e.message : 'Não foi possível salvar', 'error'),
  })
  return (
    <tr className="border-t border-ink-100">
      <td className="py-1 pr-2">{mesAno(k.vigencia_inicio)}</td>
      <td className="pr-2 text-right"><Input value={fr} inputMode="numeric" onChange={(e) => setFr(e.target.value)} placeholder={herdaFr == null ? '—' : `${herdaFr} (herda)`} className="h-8 w-28 text-right" aria-label={`Franquia desde ${mesAno(k.vigencia_inicio)}`} /></td>
      <td className="pr-2 text-right"><Input value={vl} inputMode="decimal" onChange={(e) => setVl(e.target.value)} placeholder={herdaVl == null ? 'informar' : `${brl(herdaVl)} (herda)`} className="h-8 w-32 text-right" aria-label={`Valor da placa adicional desde ${mesAno(k.vigencia_inicio)}`} /></td>
      <td className="pr-2" title={k.regra_adicional ?? undefined}>{k.origem === 'deduzida' ? 'deduzida do serviço/planilha' : k.origem === 'profin' ? 'editada no ProFin' : k.origem === 'renovacao' ? 'reajuste da renovação' : k.origem}</td>
      <td className="whitespace-nowrap text-right">
        {sujo && <Button size="sm" variant="primary" className="mr-1" loading={salvar.isPending} onClick={() => salvar.mutate()}>Salvar</Button>}
        <button type="button" aria-label="Remover condição" className="rounded p-1 text-danger-700 hover:bg-danger-50" onClick={onRemover}><Trash2 className="size-3.5" /></button>
      </td>
    </tr>
  )
}

function Condicoes({ contrato }: { contrato: string }) {
  const c = useAnualCondicoes(contrato)
  const qc = useQueryClient()
  const toast = useToast()
  const [v, setV] = useState({ vigencia_inicio: `${todayISO().slice(0, 7)}`, franquia_placas: '', valor_placa_adicional: '', regra_adicional: '' })
  const n = (s: string) => { const t = s.trim().replace(',', '.'); if (t === '') return null; const x = Number(t); return Number.isFinite(x) ? x : null }
  const inv = () => void invalidarAnuais(qc)
  const salvar = useMutation({
    mutationFn: () => salvarAnual(contrato, {}, { vigencia_inicio: `${v.vigencia_inicio}-01`, franquia_placas: n(v.franquia_placas), valor_placa_adicional: n(v.valor_placa_adicional), regra_adicional: v.regra_adicional.trim() || null }, null),
    onSuccess: () => { inv(); toast('Condição salva') }, onError: (e) => toast(e instanceof Error ? e.message : 'Não foi possível salvar', 'error'),
  })
  const remover = useMutation({ mutationFn: (vig: string) => removerCondicaoAnual(contrato, vig), onSuccess: inv, onError: (e) => toast(e instanceof Error ? e.message : 'Não foi possível remover', 'error') })
  return (
    <section className="space-y-2">
      <h3 className="text-[12px] font-semibold uppercase tracking-wide text-ink-500">Condições por vigência (franquia e placa adicional)</h3>
      <p className="text-[12px] text-ink-500">Cada reajuste vira uma nova vigência: o mês usa a condição mais recente que começou até ele. Edite a franquia e o valor na própria linha e clique em <b>Salvar</b>. Campo em branco usa o valor da vigência anterior (aparece em cinza como “herda”).</p>
      <table className="w-full text-[12.5px]">
        <thead><tr className="text-left text-[11px] uppercase tracking-wide text-ink-500"><th className="py-1 pr-2">A partir de</th><th className="pr-2 text-right">Franquia (placas incluídas)</th><th className="pr-2 text-right">R$ por placa adicional (acima da franquia)</th><th className="pr-2">Origem</th><th /></tr></thead>
        <tbody>
          {(c.data ?? []).map((k, i, todas) => (
            <LinhaCondicao key={k.vigencia_inicio} contrato={contrato} k={k} anteriores={todas.slice(i + 1)} onSalvo={inv} onRemover={() => remover.mutate(k.vigencia_inicio)} />
          ))}
          {!(c.data ?? []).length && <tr><td colSpan={5} className="py-2 text-ink-500">Nenhuma condição cadastrada.</td></tr>}
        </tbody>
      </table>
      <div className="grid items-end gap-2 sm:grid-cols-5">
        <Field label="Vigência (mês)"><Input type="month" value={v.vigencia_inicio} onChange={(e) => setV((x) => ({ ...x, vigencia_inicio: e.target.value }))} /></Field>
        <Field label="Franquia (placas)"><Input value={v.franquia_placas} inputMode="numeric" onChange={(e) => setV((x) => ({ ...x, franquia_placas: e.target.value }))} /></Field>
        <Field label="R$ por placa adicional"><Input value={v.valor_placa_adicional} inputMode="decimal" onChange={(e) => setV((x) => ({ ...x, valor_placa_adicional: e.target.value }))} /></Field>
        <Field label="Condições (texto)"><Input value={v.regra_adicional} onChange={(e) => setV((x) => ({ ...x, regra_adicional: e.target.value }))} placeholder="opcional" /></Field>
        <Button loading={salvar.isPending} disabled={!v.vigencia_inicio} onClick={() => salvar.mutate()}><Plus className="size-3.5" aria-hidden />Salvar condição</Button>
      </div>
    </section>
  )
}

function Unidades({ contrato, codEmpresa }: { contrato: string; codEmpresa: number | null }) {
  const u = useAnualUnidades(contrato)
  const qc = useQueryClient()
  const toast = useToast()
  const [v, setV] = useState({ cod_unidade: '', unidade: '' })
  const inv = () => void invalidarAnuais(qc)
  const salvar = useMutation({
    mutationFn: () => salvarAnual(contrato, {}, null, [{ cod_empresa: codEmpresa, cod_unidade: Number(v.cod_unidade), unidade: v.unidade.trim() || null }]),
    onSuccess: () => { inv(); setV({ cod_unidade: '', unidade: '' }); toast('Unidade cadastrada') }, onError: (e) => toast(e instanceof Error ? e.message : 'Não foi possível salvar', 'error'),
  })
  const remover = useMutation({ mutationFn: (cod: number) => removerUnidadeAnual(contrato, cod), onSuccess: inv, onError: (e) => toast(e instanceof Error ? e.message : 'Não foi possível remover', 'error') })
  const semCodigo = (u.data ?? []).some((x) => x.cod_unidade === 0)
  return (
    <section className="space-y-2">
      <h3 className="text-[12px] font-semibold uppercase tracking-wide text-ink-500">Unidades do contrato (placas vêm do consolidado do Opslog)</h3>
      {semCodigo && <p className="flex items-start gap-1.5 rounded-lg bg-orange-50 p-2 text-[12px] text-orange-800"><AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden />A planilha não trazia o código das unidades: o histórico está no total do contrato (“unidade 0”). Cadastre as unidades reais para as placas dos próximos meses virem do Opslog; o total antigo deixa de ser somado nos meses em que houver unidade com dado.</p>}
      <ul className="divide-y divide-ink-100 text-[12.5px]">
        {(u.data ?? []).map((x) => (
          <li key={x.cod_unidade} className="flex items-center gap-2 py-1"><span className="tabular w-16">{x.cod_unidade === 0 ? 'sem cód.' : x.cod_unidade}</span><span className="flex-1">{x.unidade ?? '—'}</span>
            <button type="button" aria-label="Remover unidade" className="rounded p-1 text-danger-700 hover:bg-danger-50" onClick={() => remover.mutate(x.cod_unidade)}><Trash2 className="size-3.5" /></button></li>
        ))}
        {!(u.data ?? []).length && <li className="py-2 text-ink-500">Nenhuma unidade cadastrada.</li>}
      </ul>
      <div className="grid items-end gap-2 sm:grid-cols-4">
        <Field label="Cód. unidade (Opslog)"><Input value={v.cod_unidade} inputMode="numeric" onChange={(e) => setV((x) => ({ ...x, cod_unidade: e.target.value.replace(/\D/g, '') }))} /></Field>
        <div className="sm:col-span-2"><Field label="Nome da unidade"><Input value={v.unidade} onChange={(e) => setV((x) => ({ ...x, unidade: e.target.value }))} /></Field></div>
        <Button loading={salvar.isPending} disabled={!v.cod_unidade} onClick={() => salvar.mutate()}><Plus className="size-3.5" aria-hidden />Adicionar unidade</Button>
      </div>
    </section>
  )
}
