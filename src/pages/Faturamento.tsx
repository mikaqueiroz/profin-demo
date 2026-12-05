import { useMemo, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { ChevronDown, ChevronLeft, ChevronRight, Download, Lock, ShieldCheck, Undo2 } from 'lucide-react'
import { LinkInterno } from '@/components/links'
import { rotaContrato } from '@/lib/rotas'
import { useAuth } from '@/auth/AuthProvider'
import { marcarCiente, removerExcecao } from '@/data/api'
import { useAssiduidade, useAssiduidadeOcorrencias, useKpis } from '@/data/queries'
import type { AssiduidadeLinha, AssiduidadeOcorrencia, StatusAssiduidade } from '@/data/types'
import { Badge, Button, Card, Empty, ErrorState, PageHeader, Progress, Spinner, Stat, td, th, type Tone } from '@/components/ui'
import { JustificarModal } from '@/components/JustificarModal'
import { useToast } from '@/components/Toast'
import { useClienteDrawer } from '@/features/cliente/ClienteDrawer'
import { ASSIDUIDADE_LABEL, OCORRENCIA_LABEL } from '@/lib/labels'
import { addMonthsISO, brl, cn, competenciaLabel, dateBR, int, pct, todayISO } from '@/lib/format'
import { exportarXlsx } from '@/lib/exportXlsx'
import { invalidarAssiduidade } from '@/data/invalidar'

const TOM: Record<StatusAssiduidade, Tone> = { faturado: 'ok', justificado: 'brand', isento: 'brand', a_faturar: 'neutral', pendente: 'danger' }
const ORDEM: StatusAssiduidade[] = ['pendente', 'a_faturar', 'isento', 'justificado', 'faturado']

export default function Faturamento() {
  const hoje = todayISO()
  const mesAtual = `${hoje.slice(0, 7)}-01`
  const [competencia, setCompetencia] = useState(mesAtual)
  const [filtro, setFiltro] = useState<StatusAssiduidade | ''>('pendente')
  const [alvo, setAlvo] = useState<Parameters<typeof JustificarModal>[0]['alvo']>(null)
  const { data, isLoading, error, refetch } = useAssiduidade(competencia)
  const meta = useKpis().data?.meta_assiduidade ?? 0.98
  const { can } = useAuth()
  const { open } = useClienteDrawer()
  const qc = useQueryClient()
  const toast = useToast()

  const desfazer = useMutation({
    mutationFn: (id: number) => removerExcecao(id),
    onSuccess: () => { void qc.invalidateQueries(); toast('Justificativa removida') },
    onError: (e) => toast(e instanceof Error ? e.message : 'Falha ao remover', 'error'),
  })

  const cont = useMemo(() => {
    const c = { faturado: 0, pendente: 0, a_faturar: 0, justificado: 0, isento: 0 }
    for (const l of data ?? []) c[l.status]++
    return c
  }, [data])
  const travados = useMemo(() => (data ?? []).filter((l) => l.validado_em).length, [data])
  const indicador = cont.faturado + cont.pendente ? cont.faturado / (cont.faturado + cont.pendente) : null

  const linhas = useMemo(() => (data ?? []).filter((l) => !filtro || l.status === filtro)
    .sort((a, b) => ORDEM.indexOf(a.status) - ORDEM.indexOf(b.status) || b.valor_mensal - a.valor_mensal), [data, filtro])

  const Chip = ({ s, n }: { s: StatusAssiduidade | ''; n: number }) => (
    <button onClick={() => setFiltro(s)} aria-pressed={filtro === s}
      className={cn('rounded-lg border px-3 py-1.5 text-[13px] font-medium', filtro === s ? 'border-brand-600 bg-brand-100 text-brand-700' : 'border-ink-200 text-ink-600 hover:bg-ink-100')}>
      {s ? ASSIDUIDADE_LABEL[s] : 'Todos'} <span className="tabular ml-1 text-ink-500">{n}</span>
    </button>
  )

  return (
    <div>
      <PageHeader title="Faturamento do mês" subtitle="Contratos que deveriam ser faturados na competência × notas emitidas. O sistema confere sozinho; você só age no que está pendente."
        actions={
          <>
            <div className="flex items-center gap-1 rounded-lg border border-ink-200 bg-white">
              <button aria-label="Mês anterior" onClick={() => setCompetencia(addMonthsISO(competencia, -1))} className="rounded-l-lg p-2 hover:bg-ink-100"><ChevronLeft className="size-4" /></button>
              <span className="min-w-36 text-center text-sm font-medium">{competenciaLabel(competencia)}</span>
              <button aria-label="Próximo mês" disabled={competencia >= mesAtual} onClick={() => setCompetencia(addMonthsISO(competencia, 1))} className="rounded-r-lg p-2 hover:bg-ink-100 disabled:opacity-30"><ChevronRight className="size-4" /></button>
            </div>
            <Button onClick={() => void exportarXlsx(`profin-faturamento-${competencia.slice(0, 7)}`, data ?? [], COLUNAS, 'Assiduidade')}><Download className="size-4" aria-hidden />Exportar</Button>
          </>
        } />

      {isLoading ? <Spinner /> : error ? <ErrorState error={error} retry={() => void refetch()} /> : (
        <>
          <div className="mb-4 grid gap-3 lg:grid-cols-[minmax(260px,1.2fr)_repeat(4,1fr)]">
            <Card className="p-4">
              <div className="text-[12px] font-medium text-ink-500">Assiduidade de faturamento</div>
              <div className={cn('tabular mt-1 font-display text-[30px] font-medium', (indicador ?? 0) >= meta ? 'text-cyan-700' : 'text-orange-700')}>{pct(indicador)}</div>
              <div className="mt-2"><Progress value={(indicador ?? 0) * 100} target={meta * 100} tone={(indicador ?? 0) >= meta ? 'ok' : 'warn'} /></div>
              <div className="mt-1 text-[12px] text-ink-500">Meta {pct(meta, 0)} · faturados ÷ (faturados + pendentes)</div>
            </Card>
            <Stat label="Faturados" value={int(cont.faturado)} tone="ok" />
            <Stat label="Pendentes" value={int(cont.pendente)} tone={cont.pendente ? 'danger' : undefined} sub="exigem sua ação" />
            <Stat label="A faturar" value={int(cont.a_faturar)} sub="dia ainda não chegou" />
            <Stat label="Justificados" value={int(cont.justificado)} sub="fora do cálculo" />
          </div>

          <Card className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-1 border-cyan-200 bg-cyan-50 px-4 py-3">
            <ShieldCheck className="size-5 shrink-0 text-cyan-700" aria-hidden />
            <p className="min-w-0 flex-1 text-[13px] text-ink-800">
              <b>Validação automática:</b> {int(travados)} contrato(s) confirmados com a NF do mês e <b>travados</b> — não são questionados de novo, mesmo que a base seja atualizada.
              {cont.pendente > 0 ? <> Só <b className="text-danger-700">{int(cont.pendente)}</b> exige(m) ação.</> : <> Nenhum contrato exige ação.</>}
            </p>
          </Card>

          <Ocorrencias competencia={competencia} />

          <div className="mb-3 flex flex-wrap gap-2">
            <Chip s="" n={data?.length ?? 0} />
            {ORDEM.map((s) => <Chip key={s} s={s} n={cont[s]} />)}
          </div>

          <Card className="overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-[13px]">
                <thead><tr className="border-b border-ink-100 bg-brand-25">
                  <th className={th}>Cliente</th><th className={th}>Contrato</th><th className={th}>Periodicidade</th><th className={th}>Dia</th>
                  <th className={cn(th, 'text-right')}>Valor</th><th className={th}>Situação</th><th className={th}>NF / emissão</th><th className={th}>Justificativa</th>{can('excecoes') && <th className={th} />}
                </tr></thead>
                <tbody>
                  {linhas.map((l) => <Linha key={l.numero_contrato} l={l} podeJustificar={can('excecoes')} onOpen={() => open(l.cnpj)}
                    onJustificar={() => setAlvo({ numero_contrato: l.numero_contrato, cliente: l.cliente, competencia, tipo: 'FATURAMENTO' })}
                    onDesfazer={() => l.excecao_id != null && desfazer.mutate(l.excecao_id)} />)}
                </tbody>
              </table>
            </div>
            {linhas.length === 0 && <Empty title={filtro === 'pendente' ? 'Nenhum contrato pendente' : 'Nenhum contrato neste filtro'}>{filtro === 'pendente' ? 'Tudo que era esperado neste mês foi faturado, justificado ou ainda não venceu.' : undefined}</Empty>}
          </Card>
        </>
      )}
      <JustificarModal alvo={alvo} onClose={() => setAlvo(null)} />
    </div>
  )
}

/** Inconsistências que o sistema encontrou sozinho. Depois do "ciente" não voltam nas próximas importações. */
function Ocorrencias({ competencia }: { competencia: string }) {
  const { data } = useAssiduidadeOcorrencias(competencia)
  const { can } = useAuth()
  const qc = useQueryClient()
  const toast = useToast()
  const [mostrarConferidas, setMostrarConferidas] = useState(false)
  const mut = useMutation({
    mutationFn: (v: { o: AssiduidadeOcorrencia; desfazer: boolean }) => marcarCiente(competencia, v.o.tipo, v.o.referencia, v.desfazer),
    onSuccess: () => void invalidarAssiduidade(qc),
    onError: (e) => toast(e instanceof Error ? e.message : 'Falha ao registrar', 'error'),
  })
  const abertas = (data ?? []).filter((o) => !o.ciente)
  const conferidas = (data ?? []).filter((o) => o.ciente)
  if (!abertas.length && !conferidas.length) return null

  const Linha = ({ o }: { o: AssiduidadeOcorrencia }) => (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5 text-[13px]">
      <Badge tone={o.ciente ? 'neutral' : 'warn'} title={OCORRENCIA_LABEL[o.tipo]?.dica}>{OCORRENCIA_LABEL[o.tipo]?.titulo ?? o.tipo}</Badge>
      <span className="min-w-0 flex-1">
        <span className="font-medium">{o.cliente ?? '—'}</span> <span className="text-ink-600">· {o.descricao}</span>
        {o.valor != null && <span className="tabular ml-2 text-ink-500">{brl(o.valor)}</span>}
      </span>
      {can('excecoes') && <Button size="sm" variant={o.ciente ? 'ghost' : 'secondary'} loading={mut.isPending && mut.variables?.o.referencia === o.referencia} onClick={() => mut.mutate({ o, desfazer: o.ciente })}>
        {o.ciente ? <><Undo2 className="size-4" aria-hidden />Desfazer</> : 'Ciente'}
      </Button>}
    </li>
  )

  return (
    <Card className="mb-4 overflow-hidden">
      <div className="flex items-center justify-between gap-3 border-b border-ink-100 bg-brand-25 px-4 py-2.5">
        <h2 className="text-[14px] font-medium">Inconsistências para conferir <span className="tabular text-ink-500">({abertas.length})</span></h2>
        {conferidas.length > 0 && (
          <button onClick={() => setMostrarConferidas((v) => !v)} className="flex items-center gap-1 text-[12px] font-medium text-brand-700 hover:underline">
            <Lock className="size-3.5" aria-hidden />{conferidas.length} já conferida(s)<ChevronDown className={cn('size-3.5 transition-transform', mostrarConferidas && 'rotate-180')} aria-hidden />
          </button>
        )}
      </div>
      {abertas.length === 0 ? <p className="px-4 py-3 text-[13px] text-ink-500">Nada novo para conferir neste mês.</p> : <ul className="divide-y divide-ink-100">{abertas.map((o) => <Linha key={o.tipo + o.referencia} o={o} />)}</ul>}
      {mostrarConferidas && <ul className="divide-y divide-ink-100 border-t border-ink-100 bg-ink-50">{conferidas.map((o) => <Linha key={o.tipo + o.referencia} o={o} />)}</ul>}
    </Card>
  )
}

function Linha({ l, podeJustificar, onJustificar, onDesfazer, onOpen }: { l: AssiduidadeLinha; podeJustificar: boolean; onJustificar: () => void; onDesfazer: () => void; onOpen: () => void }) {
  const per = l.periodicidade_meses === 1 ? 'Mensal' : l.periodicidade_meses === 3 ? 'Trimestral' : l.periodicidade_meses === 6 ? 'Semestral' : l.periodicidade_meses === 12 ? 'Anual' : `${l.periodicidade_meses} meses`
  return (
    <tr className="border-b border-ink-100 last:border-0 hover:bg-brand-25">
      <td className={td}><button onClick={onOpen} className="text-left font-medium hover:text-brand-700 hover:underline">{l.cliente}</button></td>
      <td className={cn(td, 'tabular')}><LinkInterno to={rotaContrato(l.numero_contrato)} seta={false}>{l.numero_contrato}</LinkInterno></td><td className={td}>{per}</td><td className={cn(td, 'tabular')}>{l.dia_faturamento ?? '—'}</td>
      <td className={cn(td, 'tabular text-right')}>{brl(l.valor_mensal)}</td>
      <td className={td}>
        <Badge tone={TOM[l.status]} title={l.validado_em ? `Validado automaticamente em ${dateBR(l.validado_em)} — ${l.motivo_validacao ?? ''}` : undefined}>
          {l.validado_em && <Lock className="size-3" aria-hidden />}{ASSIDUIDADE_LABEL[l.status]}
        </Badge>
      </td>
      <td className={cn(td, 'tabular')}>{l.nota_fiscal ? `${l.nota_fiscal} · ${dateBR(l.ultima_emissao)}` : '—'}</td>
      <td className={cn(td, 'max-w-64 truncate text-ink-600')} title={l.justificativa ?? undefined}>{l.justificativa ?? ''}</td>
      {podeJustificar && (
        <td className={cn(td, 'text-right')}>
          {l.status === 'pendente' && <Button size="sm" onClick={onJustificar}>Não faturar</Button>}
          {l.status === 'justificado' && <Button size="sm" variant="ghost" onClick={onDesfazer}><Undo2 className="size-4" aria-hidden />Desfazer</Button>}
        </td>
      )}
    </tr>
  )
}

const COLUNAS = [
  { titulo: 'Cliente', valor: (l: AssiduidadeLinha) => l.cliente, largura: 34 },
  { titulo: 'CNPJ', valor: (l: AssiduidadeLinha) => l.cnpj },
  { titulo: 'Contrato', valor: (l: AssiduidadeLinha) => l.numero_contrato },
  { titulo: 'Periodicidade (meses)', valor: (l: AssiduidadeLinha) => l.periodicidade_meses },
  { titulo: 'Dia de faturamento', valor: (l: AssiduidadeLinha) => l.dia_faturamento },
  { titulo: 'Valor mensal', valor: (l: AssiduidadeLinha) => l.valor_mensal },
  { titulo: 'Situação', valor: (l: AssiduidadeLinha) => ASSIDUIDADE_LABEL[l.status] },
  { titulo: 'Última emissão', valor: (l: AssiduidadeLinha) => l.ultima_emissao },
  { titulo: 'Nota fiscal', valor: (l: AssiduidadeLinha) => l.nota_fiscal },
  { titulo: 'Validado em', valor: (l: AssiduidadeLinha) => l.validado_em },
  { titulo: 'Justificativa', valor: (l: AssiduidadeLinha) => l.justificativa, largura: 40 },
]
