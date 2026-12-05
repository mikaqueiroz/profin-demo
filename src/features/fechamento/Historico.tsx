import { useMemo, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, Download, Pencil, Plus, RefreshCw, Search, Trash2 } from 'lucide-react'
import { useAuth } from '@/auth/AuthProvider'
import {
  criarNfCancelamento, definirMotivoBase, excluirNfCancelamento, sincronizarNfCancelamentos, useBaseInadimplencia, useNfCancelamentos, useNfPendentes, useReversaoSerie, useSegmentacao,
  type BaseInadimplenciaLinha, type NfCancelamento, type NfPendente,
} from '@/data/fechamento'
import { Badge, Button, Card, CardHeader, Empty, ErrorState, Field, Input, Modal, Select, Spinner, Stat, Textarea, td, th } from '@/components/ui'
import { useToast } from '@/components/Toast'
import { brl, cn, dateBR, int, monthShort, pct, todayISO } from '@/lib/format'
import { exportarXlsx } from '@/lib/exportXlsx'
import { MOTIVOS } from '@/lib/labels'
import { confirmar } from '@/components/Dialogo'

/** Competências para escolher: do mês atual para trás. */
function useCompetencias(qtd = 18) {
  return useMemo(() => {
    const [a0, m0] = todayISO().slice(0, 7).split('-').map(Number)
    return Array.from({ length: qtd }, (_, i) => {
      const t = a0 * 12 + (m0 - 1) - i
      return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}-01`
    })
  }, [qtd])
}

const FONTE: Record<BaseInadimplenciaLinha['fonte'], { rotulo: string; tom: 'ok' | 'warn' | 'brand'; dica: string }> = {
  fechado: { rotulo: 'Fechado', tom: 'ok', dica: 'Foto gravada no fechamento do mês.' },
  planilha: { rotulo: 'Carga da planilha', tom: 'brand', dica: 'Mês anterior ao sistema, carregado da planilha de fechamento.' },
  parcial: { rotulo: 'Mês em andamento', tom: 'warn', dica: 'Calculado agora pelos títulos vencidos; muda até o fechamento.' },
}
const CARTEIRAS = ['bronze', 'silver', 'gold', 'diamond'] as const
const CARTEIRA_ROTULO = { bronze: 'Bronze', silver: 'Silver', gold: 'Gold', diamond: 'Diamond' } as const
const SEM_MOTIVO = 'Sem motivo informado'

/** Motivo de uma linha da base: quem pode fechar o mês escolhe da lista padrão (ou limpa); os demais só leem. */
function MotivoEditavel({ linha, mes, podeEditar }: { linha: BaseInadimplenciaLinha; mes: string; podeEditar: boolean }) {
  const qc = useQueryClient()
  const toast = useToast()
  const [editando, setEditando] = useState(false)
  const mut = useMutation({
    mutationFn: (motivo: string | null) => definirMotivoBase({ competencia: mes, cnpj: linha.cnpj ?? '', numero_contrato: linha.numero_contrato, motivo }),
    onSuccess: () => { void qc.invalidateQueries(); setEditando(false); toast('Motivo atualizado') },
    onError: (e) => { toast(e instanceof Error ? e.message : 'Falha ao salvar o motivo', 'error'); setEditando(false) },
  })
  const texto = linha.motivo ?? <span className="text-ink-400">{SEM_MOTIVO}</span>
  if (!podeEditar || !linha.cnpj) return <>{texto}</>
  if (editando) {
    const opcoes = linha.motivo && !MOTIVOS.includes(linha.motivo) ? [linha.motivo, ...MOTIVOS] : MOTIVOS
    return (
      <Select autoFocus value={linha.motivo ?? ''} disabled={mut.isPending} aria-label={`Motivo de ${linha.cliente}`} className="w-64"
        onChange={(e) => mut.mutate(e.target.value || null)} onBlur={() => !mut.isPending && setEditando(false)}>
        <option value="">{SEM_MOTIVO}</option>
        {opcoes.map((m) => <option key={m} value={m}>{m}</option>)}
      </Select>
    )
  }
  return (
    <button type="button" onClick={() => setEditando(true)} title="Editar o motivo" className="group inline-flex items-center gap-1.5 text-left hover:text-brand-700">
      {texto}<Pencil className="size-3 shrink-0 text-ink-300 group-hover:text-brand-600" aria-hidden />
    </button>
  )
}

function SeletorMes({ valor, onChange }: { valor: string; onChange: (v: string) => void }) {
  const meses = useCompetencias()
  return (
    <Select value={valor} onChange={(e) => onChange(e.target.value)} className="w-36" aria-label="Competência">
      {meses.map((m) => <option key={m} value={m}>{monthShort(m)}</option>)}
    </Select>
  )
}

// ── Base de inadimplência do mês ────────────────────────────────────────────
export function BaseInadimplencia() {
  const meses = useCompetencias()
  const [mes, setMes] = useState(meses[0])
  const [busca, setBusca] = useState('')
  const { data, isLoading, error, refetch } = useBaseInadimplencia(mes)
  const { can } = useAuth()

  const linhas = useMemo(() => {
    const q = busca.trim().toLowerCase()
    return (data ?? []).filter((l) => !q || l.cliente.toLowerCase().includes(q) || (l.numero_contrato ?? '').toLowerCase().includes(q) || (l.motivo ?? '').toLowerCase().includes(q))
  }, [data, busca])

  if (error) return <ErrorState error={error} retry={() => void refetch()} />
  const total = (data ?? []).reduce((s, l) => s + l.valor_vencido, 0)
  const qtd = (data ?? []).reduce((s, l) => s + l.qtd_vencidos, 0)
  const fonte = data?.[0] ? FONTE[data[0].fonte] : null

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <SeletorMes valor={mes} onChange={setMes} />
        {fonte && <Badge tone={fonte.tom} title={fonte.dica}>{fonte.rotulo}</Badge>}
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-2.5 size-4 text-ink-400" aria-hidden />
          <Input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Cliente, contrato ou motivo" className="w-64 pl-8" aria-label="Buscar" />
        </div>
        <Button className="ml-auto" disabled={!linhas.length} onClick={() => void exportarXlsx(`profin-base-inadimplencia-${mes.slice(0, 7)}`, linhas, COLUNAS_BASE, 'Base de inadimplência')}><Download className="size-4" aria-hidden />Exportar</Button>
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Contratos inadimplentes" value={int(data?.length)} />
        <Stat label="Valor total vencido" value={brl(total)} tone="danger" />
        <Stat label="Títulos vencidos" value={int(qtd)} />
        <Stat label="Ticket médio" value={qtd ? brl(total / qtd) : '—'} />
      </div>
      <Card className="overflow-hidden">
        {isLoading ? <Spinner /> : !data?.length
          ? <Empty title="Sem base de inadimplência neste mês">A base é gravada no fechamento do mês. Meses anteriores ao sistema vêm da carga da planilha.</Empty>
          : (
            <div className="overflow-x-auto">
              <table className="w-full text-[13px]">
                <thead><tr className="border-b border-ink-100 bg-brand-25">
                  <th className={th}>Contrato</th><th className={th}>Situação</th><th className={th}>Cliente</th><th className={th}>Carteira</th><th className={th}>Quarter</th>
                  <th className={cn(th, 'text-right')}>Meses</th><th className={cn(th, 'text-right')}>Valor vencido</th><th className={cn(th, 'text-right')}>Vencidos</th>
                  <th className={cn(th, 'text-right')}>Em aberto</th><th className={th}>Motivo</th>
                </tr></thead>
                <tbody>
                  {linhas.map((l, i) => (
                    <tr key={`${l.numero_contrato}-${l.cliente}-${i}`} className="border-b border-ink-100 last:border-0">
                      <td className={cn(td, 'tabular')}>{l.numero_contrato ?? '—'}</td>
                      <td className={td}>{l.situacao_contrato ? <Badge tone={l.situacao_contrato === 'Ativo' ? 'ok' : l.situacao_contrato === 'Suspenso' ? 'warn' : 'neutral'}>{l.situacao_contrato}</Badge> : '—'}</td>
                      <td className={cn(td, 'font-medium')}>{l.cliente}</td>
                      <td className={td}>{l.carteira ?? '—'}</td>
                      <td className={cn(td, 'tabular')}>{l.quarter ?? '—'}</td>
                      <td className={cn(td, 'tabular text-right')}>{l.meses_assinatura ?? '—'}</td>
                      <td className={cn(td, 'tabular text-right font-medium')}>{brl(l.valor_vencido)}</td>
                      <td className={cn(td, 'tabular text-right')}>{int(l.qtd_vencidos)}</td>
                      <td className={cn(td, 'tabular text-right')}>{l.qtd_faturado_aberto ?? '—'}</td>
                      <td className={td}><MotivoEditavel linha={l} mes={mes} podeEditar={can('fechar')} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
      </Card>
    </div>
  )
}

const COLUNAS_BASE = [
  { titulo: 'Nº do contrato', valor: (l: BaseInadimplenciaLinha) => l.numero_contrato },
  { titulo: 'Situação do contrato', valor: (l: BaseInadimplenciaLinha) => l.situacao_contrato },
  { titulo: 'CNPJ', valor: (l: BaseInadimplenciaLinha) => l.cnpj },
  { titulo: 'Cliente', valor: (l: BaseInadimplenciaLinha) => l.cliente, largura: 40 },
  { titulo: 'Data do contrato', valor: (l: BaseInadimplenciaLinha) => l.data_contrato },
  { titulo: 'Quarter', valor: (l: BaseInadimplenciaLinha) => l.quarter },
  { titulo: 'Carteira', valor: (l: BaseInadimplenciaLinha) => l.carteira },
  { titulo: 'Meses desde a assinatura', valor: (l: BaseInadimplenciaLinha) => l.meses_assinatura },
  { titulo: 'Valor total vencido', valor: (l: BaseInadimplenciaLinha) => l.valor_vencido },
  { titulo: 'Quantidade vencidos', valor: (l: BaseInadimplenciaLinha) => l.qtd_vencidos },
  { titulo: 'Faturado em aberto', valor: (l: BaseInadimplenciaLinha) => l.qtd_faturado_aberto },
  { titulo: 'Faturado total', valor: (l: BaseInadimplenciaLinha) => l.qtd_faturado_total },
  { titulo: 'Motivo', valor: (l: BaseInadimplenciaLinha) => l.motivo, largura: 42 },
]

// ── Segmentação da inadimplência ────────────────────────────────────────────
export function SegmentacaoInadimplencia() {
  const meses = useCompetencias()
  const [mes, setMes] = useState(meses[0])
  const { data, isLoading, error, refetch } = useSegmentacao(mes)
  if (error) return <ErrorState error={error} retry={() => void refetch()} />
  const maximo = Math.max(1, ...(data?.quarters ?? []).flatMap((q) => CARTEIRAS.map((c) => q[c])))
  const quarters = (data?.quarters ?? []).filter((q) => q.total > 0)

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <SeletorMes valor={mes} onChange={setMes} />
        <span className="text-[13px] text-ink-500">Valor vencido por trimestre de assinatura do contrato e carteira, a partir da base de inadimplência do mês.</span>
        <Button className="ml-auto" disabled={!quarters.length} onClick={() => void exportarXlsx(`profin-segmentacao-${mes.slice(0, 7)}`, data?.quarters ?? [], [
          { titulo: 'Segmentação de inadimplência', valor: (q) => q.quarter }, { titulo: 'Bronze', valor: (q) => q.bronze }, { titulo: 'Silver', valor: (q) => q.silver },
          { titulo: 'Gold', valor: (q) => q.gold }, { titulo: 'Diamond', valor: (q) => q.diamond }, { titulo: 'Total', valor: (q) => q.total },
        ], 'Segmentação')}><Download className="size-4" aria-hidden />Exportar</Button>
      </div>
      <Card className="overflow-hidden">
        {isLoading ? <Spinner /> : !quarters.length
          ? <Empty title="Sem segmentação neste mês">A segmentação sai da base de inadimplência do mês, gravada no fechamento.</Empty>
          : (
            <div className="overflow-x-auto">
              <table className="w-full text-[13px]">
                <thead><tr className="border-b border-ink-100 bg-brand-25">
                  <th className={th}>Trimestre do contrato</th>{CARTEIRAS.map((c) => <th key={c} className={cn(th, 'text-right')}>{CARTEIRA_ROTULO[c]}</th>)}<th className={cn(th, 'text-right')}>Total</th>
                </tr></thead>
                <tbody>
                  {quarters.map((q) => (
                    <tr key={q.quarter} className="border-b border-ink-100 last:border-0">
                      <td className={cn(td, 'font-medium')}>{q.quarter}</td>
                      {CARTEIRAS.map((c) => (
                        <td key={c} className={cn(td, 'tabular text-right')} style={q[c] ? { backgroundColor: `rgba(4, 58, 209, ${0.06 + 0.22 * (q[c] / maximo)})` } : undefined}>{q[c] ? brl(q[c]) : '—'}</td>
                      ))}
                      <td className={cn(td, 'tabular text-right font-semibold')}>{brl(q.total)}</td>
                    </tr>
                  ))}
                  <tr className="border-t-2 border-ink-200 bg-ink-100/60 font-semibold">
                    <td className={td}>Total</td>{CARTEIRAS.map((c) => <td key={c} className={cn(td, 'tabular text-right')}>{brl(data?.total[c])}</td>)}<td className={cn(td, 'tabular text-right')}>{brl(data?.total.total)}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          )}
      </Card>
    </div>
  )
}

// ── Reversão dos inadimplentes ──────────────────────────────────────────────
export function ReversaoInadimplentes() {
  const { data, isLoading, error, refetch } = useReversaoSerie(todayISO(), 12)
  if (isLoading) return <Spinner />
  if (error || !data) return <ErrorState error={error} retry={() => void refetch()} />
  const motivos = [...new Set(data.flatMap((m) => m.motivos.map((x) => x.motivo)))]
    .sort((a, b) => data.reduce((s, m) => s + (m.motivos.find((x) => x.motivo === b)?.qtd ?? 0), 0) - data.reduce((s, m) => s + (m.motivos.find((x) => x.motivo === a)?.qtd ?? 0), 0))

  return (
    <Card>
      <CardHeader title="Reversão dos inadimplentes" subtitle="Quanto foi recebido em atraso, em quantos dias em média, e os motivos do atraso (% dos títulos vencidos da base do mês)." />
      <div className="overflow-x-auto px-2 pb-3">
        <table className="w-full text-[12.5px]">
          <thead><tr className="border-b border-ink-100">
            <th className={cn(th, 'sticky left-0 bg-white')} />{data.map((m) => <th key={m.competencia} className={cn(th, 'whitespace-nowrap text-right')}>{monthShort(m.competencia)}</th>)}
          </tr></thead>
          <tbody>
            <tr className="border-b border-ink-100"><td className={cn(td, 'sticky left-0 whitespace-nowrap bg-white font-medium')}>Recebimentos no mês em atraso</td>{data.map((m) => <td key={m.competencia} className={cn(td, 'tabular whitespace-nowrap text-right')}>{brl(m.recebimento_atraso)}</td>)}</tr>
            <tr className="border-b border-ink-100"><td className={cn(td, 'sticky left-0 whitespace-nowrap bg-white font-medium')}>Média de atraso dos recebimentos (dias)</td>{data.map((m) => <td key={m.competencia} className={cn(td, 'tabular text-right')}>{m.media_atraso_dias == null ? '—' : m.media_atraso_dias.toFixed(1).replace('.', ',')}</td>)}</tr>
            <tr className="bg-ink-100/60"><td className={cn(td, 'sticky left-0 bg-ink-100 font-semibold')} colSpan={1}>Motivos do atraso</td>{data.map((m) => <td key={m.competencia} className={td} />)}</tr>
            {motivos.map((mot) => (
              <tr key={mot} className="border-b border-ink-100 last:border-0">
                <td className={cn(td, 'sticky left-0 whitespace-nowrap bg-white')}>{mot}</td>
                {data.map((m) => { const x = m.motivos.find((y) => y.motivo === mot); return <td key={m.competencia} className={cn(td, 'tabular text-right', !x && 'text-ink-300')}>{x ? pct(x.pct, 0) : '—'}</td> })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="border-t border-ink-100 px-5 py-3 text-[12px] text-ink-500">Os motivos vêm do campo “Motivo” do registro de contato de cada cliente, gravado na base do mês. Meses sem base ficam em branco.</p>
    </Card>
  )
}

// ── Cancelamentos de nota fiscal (registro manual) ──────────────────────────
export function CancelamentosNf() {
  const { data, isLoading, error, refetch } = useNfCancelamentos()
  const { can } = useAuth()
  const qc = useQueryClient()
  const toast = useToast()
  const pendentes = useNfPendentes()
  const [novo, setNovo] = useState<Partial<NfPendente> | boolean>(false)
  const [busca, setBusca] = useState('')
  const [mes, setMes] = useState('')

  const sincronizar = useMutation({
    mutationFn: sincronizarNfCancelamentos,
    onSuccess: async (r) => { await qc.invalidateQueries(); toast(`${r.registradas} nota(s) anteriores a 2026 registradas com justificativa genérica`) },
    onError: (e) => toast(e instanceof Error ? e.message : 'Não foi possível atualizar', 'error'),
  })

  const excluir = useMutation({
    mutationFn: (id: number) => excluirNfCancelamento(id),
    onSuccess: () => { void qc.invalidateQueries(); toast('Cancelamento removido') },
    onError: (e) => toast(e instanceof Error ? e.message : 'Não foi possível remover', 'error'),
  })

  const porMes = useMemo(() => {
    const m = new Map<string, number>()
    for (const c of data ?? []) m.set(c.data_emissao.slice(0, 7), (m.get(c.data_emissao.slice(0, 7)) ?? 0) + 1)
    return [...m.entries()].sort((a, b) => (a[0] < b[0] ? 1 : -1))
  }, [data])
  const linhas = useMemo(() => {
    const q = busca.trim().toLowerCase()
    return (data ?? []).filter((c) => (!mes || c.data_emissao.startsWith(mes)) && (!q || (c.cliente ?? '').toLowerCase().includes(q) || c.numero_nf.toLowerCase().includes(q)
      || (c.numero_contrato ?? '').toLowerCase().includes(q) || c.justificativa.toLowerCase().includes(q)))
  }, [data, busca, mes])

  if (isLoading) return <Spinner />
  if (error) return <ErrorState error={error} retry={() => void refetch()} />

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-2.5 size-4 text-ink-400" aria-hidden />
          <Input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Cliente, NF, contrato ou justificativa" className="w-72 pl-8" aria-label="Buscar" />
        </div>
        <Select value={mes} onChange={(e) => setMes(e.target.value)} className="w-40" aria-label="Mês da emissão">
          <option value="">Todos os meses</option>{porMes.map(([m, n]) => <option key={m} value={m}>{monthShort(`${m}-01`)} ({n})</option>)}
        </Select>
        <div className="ml-auto flex gap-2">
          <Button disabled={!linhas.length} onClick={() => void exportarXlsx('profin-cancelamentos-nf', linhas, COLUNAS_CANC, 'Cancelamentos')}><Download className="size-4" aria-hidden />Exportar</Button>
          {can('fechar') && <Button title="Registra, com justificativa genérica, as notas canceladas no Contas a Receber anteriores a 2026 que ainda não têm registro" loading={sincronizar.isPending} onClick={() => sincronizar.mutate()}><RefreshCw className="size-4" aria-hidden />Completar anteriores a 2026</Button>}
          {can('fechar') && <Button variant="primary" onClick={() => setNovo(true)}><Plus className="size-4" aria-hidden />Registrar cancelamento</Button>}
        </div>
      </div>
      {(pendentes.data?.length ?? 0) > 0 && (
        <Card className="overflow-hidden border-orange-300">
          <CardHeader title={<span className="inline-flex items-center gap-2"><AlertTriangle className="size-4 text-orange-700" aria-hidden />Pendentes de registro · {pendentes.data?.length}</span>}
            subtitle="Notas canceladas no relatório Contas a Receber (emitidas de 2026 em diante) que ainda não têm cancelamento registrado. Registre a justificativa de cada uma." />
          <div className="overflow-x-auto">
            <table className="w-full text-[13px]">
              <thead><tr className="border-b border-ink-100 bg-orange-50">
                <th className={th}>Emissão</th><th className={th}>NF</th><th className={th}>Contrato</th><th className={th}>Cliente</th><th className={cn(th, 'text-right')}>Valor</th>{can('fechar') && <th className={th} />}
              </tr></thead>
              <tbody>
                {(pendentes.data ?? []).map((p) => (
                  <tr key={p.numero_nf} className="border-b border-ink-100 bg-orange-50/60 last:border-0">
                    <td className={cn(td, 'tabular')}>{dateBR(p.data_emissao)}</td>
                    <td className={cn(td, 'tabular')}>{p.numero_nf}</td>
                    <td className={cn(td, 'tabular')}>{p.numero_contrato ?? '—'}</td>
                    <td className={cn(td, 'font-medium')}>{p.cliente ?? '—'}</td>
                    <td className={cn(td, 'tabular text-right')}>{brl(p.valor_total)}</td>
                    {can('fechar') && <td className={cn(td, 'text-right')}><Button size="sm" variant="primary" onClick={() => setNovo(p)}>Registrar</Button></td>}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      <Card className="overflow-hidden">
        {!linhas.length
          ? <Empty title="Nenhum cancelamento registrado">Registre aqui as notas fiscais canceladas, com a justificativa. A contagem do mês alimenta o fechamento.</Empty>
          : (
            <div className="overflow-x-auto">
              <table className="w-full text-[13px]">
                <thead><tr className="border-b border-ink-100 bg-brand-25">
                  <th className={th}>Emissão</th><th className={th}>NF</th><th className={th}>Contrato</th><th className={th}>Cliente</th><th className={cn(th, 'text-right')}>Valor</th><th className={th}>Justificativa</th>{can('fechar') && <th className={th} />}
                </tr></thead>
                <tbody>
                  {linhas.map((c) => (
                    <tr key={c.id} className="border-b border-ink-100 align-top last:border-0">
                      <td className={cn(td, 'tabular')}>{dateBR(c.data_emissao)}</td>
                      <td className={cn(td, 'tabular')}>{c.numero_nf}</td>
                      <td className={cn(td, 'tabular')}>{c.numero_contrato ?? '—'}</td>
                      <td className={cn(td, 'font-medium')}>{c.cliente ?? '—'}</td>
                      <td className={cn(td, 'tabular text-right')}>{brl(c.valor_total)}</td>
                      <td className={cn(td, 'min-w-[22rem] whitespace-normal text-ink-600')}>{c.justificativa}{c.origem === 'planilha' && <Badge className="ml-2" tone="brand" title="Carregado da planilha">planilha</Badge>}{c.origem === 'omie' && <Badge className="ml-2" tone="warn" title="Veio do Contas a Receber sem registro: verificar no Omie">verificar no Omie</Badge>}</td>
                      {can('fechar') && <td className={cn(td, 'text-right')}><Button size="sm" variant="ghost" aria-label={`Remover cancelamento da NF ${c.numero_nf}`} loading={excluir.isPending && excluir.variables === c.id} onClick={() => { void confirmar(`Remover o cancelamento da NF ${c.numero_nf}?`).then((ok) => { if (ok) { excluir.mutate(c.id); } })}}><Trash2 className="size-4" aria-hidden /></Button></td>}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
      </Card>
      {novo && <NovoCancelamentoModal inicial={typeof novo === 'object' ? novo : undefined} onClose={() => setNovo(false)} />}
    </div>
  )
}

const COLUNAS_CANC = [
  { titulo: 'Data de emissão', valor: (c: NfCancelamento) => c.data_emissao }, { titulo: 'Número da NF', valor: (c: NfCancelamento) => c.numero_nf },
  { titulo: 'Contrato', valor: (c: NfCancelamento) => c.numero_contrato }, { titulo: 'CNPJ', valor: (c: NfCancelamento) => c.cnpj },
  { titulo: 'Cliente', valor: (c: NfCancelamento) => c.cliente, largura: 40 }, { titulo: 'Valor total', valor: (c: NfCancelamento) => c.valor_total },
  { titulo: 'Justificativa', valor: (c: NfCancelamento) => c.justificativa, largura: 80 },
]

function NovoCancelamentoModal({ onClose, inicial }: { onClose: () => void; inicial?: Partial<NfPendente> }) {
  const qc = useQueryClient()
  const toast = useToast()
  const [data, setData] = useState(inicial?.data_emissao ?? todayISO())
  const [nf, setNf] = useState(inicial?.numero_nf ?? '')
  const [contrato, setContrato] = useState(inicial?.numero_contrato ?? '')
  const [cliente, setCliente] = useState(inicial?.cliente ?? '')
  const [valor, setValor] = useState(inicial?.valor_total != null ? String(inicial.valor_total).replace('.', ',') : '')
  const [just, setJust] = useState('')
  const num = Number(valor.replace(/\./g, '').replace(',', '.'))
  const valido = !!data && nf.trim().length > 0 && just.trim().length >= 5

  const mut = useMutation({
    mutationFn: () => criarNfCancelamento({ data_emissao: data, numero_nf: nf.trim(), numero_contrato: contrato.trim() || null, cnpj: inicial?.cnpj ?? null, cliente: cliente.trim() || null, valor_total: Number.isFinite(num) ? num : 0, justificativa: just.trim() }),
    onSuccess: async () => { await qc.invalidateQueries(); toast('Cancelamento registrado'); onClose() },
    onError: (e) => toast(e instanceof Error ? (e.message.includes('duplicate') || e.message.includes('unique') ? 'Essa NF já foi registrada nessa data.' : e.message) : 'Não foi possível registrar', 'error'),
  })

  return (
    <Modal open onClose={onClose} title="Registrar cancelamento de nota fiscal"
      footer={<><Button onClick={onClose}>Cancelar</Button><Button variant="primary" disabled={!valido} loading={mut.isPending} onClick={() => mut.mutate()}>Registrar</Button></>}>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Data de emissão"><Input type="date" value={data} onChange={(e) => setData(e.target.value)} max={todayISO()} /></Field>
        <Field label="Número da NF"><Input value={nf} onChange={(e) => setNf(e.target.value)} inputMode="numeric" /></Field>
        <Field label="Contrato"><Input value={contrato} onChange={(e) => setContrato(e.target.value)} placeholder="2024/00170" /></Field>
        <Field label="Valor total (R$)"><Input value={valor} onChange={(e) => setValor(e.target.value)} inputMode="decimal" placeholder="0,00" /></Field>
        <div className="col-span-2"><Field label="Cliente"><Input value={cliente} onChange={(e) => setCliente(e.target.value)} /></Field></div>
        <div className="col-span-2"><Field label="Justificativa (mínimo de 5 caracteres)"><Textarea value={just} onChange={(e) => setJust(e.target.value)} rows={3} /></Field></div>
      </div>
    </Modal>
  )
}
