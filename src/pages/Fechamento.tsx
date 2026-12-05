import { useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Lock, RefreshCw } from 'lucide-react'
import { LinkInterno } from '@/components/links'
import { useAuth } from '@/auth/AuthProvider'
import { fecharMes } from '@/data/api'
import { useKpis, useKpisEm, useSnapshots } from '@/data/queries'
import { Badge, Button, Card, CardHeader, ErrorState, Modal, PageHeader, Spinner, td, th } from '@/components/ui'
import { useToast } from '@/components/Toast'
import { IndicadoresFechamento } from '@/features/fechamento/Indicadores'
import { BotaoExportarFechamento } from '@/features/fechamento/exportarFechamento'
import { refazerFechamento, useNfPendentes, usePerdasPossiveisDuplicadas } from '@/data/fechamento'
import { BaseInadimplencia, CancelamentosNf, ReversaoInadimplentes, SegmentacaoInadimplencia } from '@/features/fechamento/Historico'
import { brl, cn, competenciaLabel, dateBR, int, pct } from '@/lib/format'
import { confirmar } from '@/components/Dialogo'

const ABAS = [
  { id: 'fechamento', label: 'Fechamento' }, { id: 'base', label: 'Base de inadimplência' }, { id: 'segmentacao', label: 'Segmentação' },
  { id: 'reversao', label: 'Reversão dos inadimplentes' }, { id: 'cancelamentos', label: 'Cancelamentos de NF' },
] as const
type AbaId = (typeof ABAS)[number]['id']

export default function Fechamento() {
  const kpis = useKpis()
  const snaps = useSnapshots()
  const { can } = useAuth()
  const qc = useQueryClient()
  const toast = useToast()
  const [confirmando, setConfirmando] = useState(false)
  const [params, setParams] = useSearchParams()
  const aba = (ABAS.find((a) => a.id === params.get('aba'))?.id ?? 'fechamento') as AbaId

  const [escolhida, setEscolhida] = useState<string | null>(null)
  const mesDe = (d: string, delta: number) => { const [a, m] = d.slice(0, 7).split('-').map(Number); const x = new Date(Date.UTC(a, m - 1 + delta, 1)); return `${x.getUTCFullYear()}-${String(x.getUTCMonth() + 1).padStart(2, '0')}-01` }
  // o mês virou e o anterior ainda não foi fechado: dá para fechar ele (com a data de corte no último dia) em vez de só o corrente
  const atual = kpis.data ? mesDe(kpis.data.data_referencia, 0) : null
  const anterior = atual ? mesDe(atual, -1) : null
  const anteriorAberto = !!anterior && !!snaps.data && snaps.data.length > 0 && !snaps.data.some((s) => s.competencia === anterior)
  const alvo = atual ? (escolhida === atual || escolhida === anterior ? escolhida : anteriorAberto ? anterior! : atual) : null
  const kpisAnterior = useKpisEm(anterior ?? '', !!anterior && alvo === anterior)
  const nfPendentes = useNfPendentes()
  const perdasDup = usePerdasPossiveisDuplicadas(alvo ?? '')
  const refazer = useMutation({
    mutationFn: (comp: string) => refazerFechamento(comp),
    onSuccess: (r) => { void qc.invalidateQueries(); toast(`Indicadores atualizados: perdas ${brl(Number(r.antes.perdas ?? 0))} → ${brl(Number(r.depois.perdas ?? 0))}; RJ ${brl(Number(r.antes.rj_total ?? 0))} → ${brl(Number(r.depois.rj_total ?? 0))}; NFs canceladas ${r.antes.nfs_canceladas ?? 0} → ${r.depois.nfs_canceladas ?? 0}`) },
    onError: (e) => toast(e instanceof Error ? e.message : 'Falha ao atualizar o fechamento', 'error'),
  })

  const mut = useMutation({
    mutationFn: () => fecharMes(alvo ?? undefined),
    onSuccess: () => { void qc.invalidateQueries(); toast('Mês fechado. Os indicadores foram congelados.'); setConfirmando(false) },
    onError: (e) => { toast(e instanceof Error ? e.message : 'Falha ao fechar o mês', 'error'); setConfirmando(false) },
  })

  const cabecalho = (
    <>
      <PageHeader title="Fechamento mensal" subtitle={<>Congela os indicadores e o score por cliente para auditoria. Depois de fechado, o mês não muda com novas importações.{can('fechar') && <> Próximo passo: <LinkInterno to="/fechamento-contabil">Fechamento contábil</LinkInterno></>}</>} />
      <div className="mb-4 flex gap-1 overflow-x-auto border-b border-ink-100" role="tablist">
        {ABAS.map((a) => (
          <button key={a.id} role="tab" aria-selected={aba === a.id} onClick={() => setParams((p) => { p.set('aba', a.id); return p })}
            className={cn('-mb-px whitespace-nowrap border-b-2 px-4 py-2 text-sm font-medium', aba === a.id ? 'border-brand-600 text-brand-700' : 'border-transparent text-ink-500 hover:text-ink-900')}>
            {a.label}
          </button>
        ))}
      </div>
    </>
  )
  if (aba !== 'fechamento') {
    return (
      <div>
        {cabecalho}
        {aba === 'base' ? <BaseInadimplencia /> : aba === 'segmentacao' ? <SegmentacaoInadimplencia /> : aba === 'reversao' ? <ReversaoInadimplentes /> : <CancelamentosNf />}
      </div>
    )
  }

  const doAnterior = alvo != null && alvo === anterior
  if (kpis.isLoading || snaps.isLoading || (doAnterior && kpisAnterior.isLoading)) return <Spinner />
  if (kpis.error || !kpis.data) return <ErrorState error={kpis.error} retry={() => void kpis.refetch()} />
  if (doAnterior && (kpisAnterior.error || !kpisAnterior.data)) return <ErrorState error={kpisAnterior.error} retry={() => void kpisAnterior.refetch()} />
  const k = doAnterior ? kpisAnterior.data! : kpis.data
  const competencia = `${k.data_referencia.slice(0, 7)}-01`
  const jaFechado = (snaps.data ?? []).some((s) => s.competencia === competencia)
  const nfSemJustificativa = (nfPendentes.data ?? []).filter((n) => n.data_emissao.slice(0, 7) === competencia.slice(0, 7))
  const perdasDuplicadas = perdasDup.data ?? []

  const conferencia: Array<[string, string, boolean?]> = [
    ['Inadimplência total', brl(k.inadimplencia_total)],
    ['Inadimplência do mês', brl(k.inadimplencia_mes)],
    ['Inadimplência de 30 a 180 dias', brl(k.inadimplencia_30_180)],
    ['Taxa de inadimplência (12 meses)', pct(k.taxa_inadimplencia, 2)],
    ['Assiduidade de faturamento', `${pct(k.assiduidade_pct)} (${int(k.assiduidade_faturados)} faturados, ${int(k.assiduidade_pendentes)} pendentes)`, k.assiduidade_pendentes > 0],
    ['Renovação de contratos', `${pct(k.renovacao_pct)} (${int(k.renovacao_vencidas)} vencidos)`, k.renovacao_vencidas > 0],
    ['Títulos em cartório', int(k.titulos_em_cartorio)],
    ['Score de risco', 'recalculado e gravado por cliente no fechamento'],
  ]

  return (
    <div>
      {cabecalho}

      {anteriorAberto && anterior && atual && (
        <div className="mb-4 flex flex-wrap items-center gap-3 rounded-lg border border-orange-200 bg-orange-50 px-4 py-3 text-[13px] text-orange-800">
          <span className="flex-1"><b>{competenciaLabel(anterior)}</b> ainda não foi fechado. Escolha qual mês conferir e fechar.</span>
          <div className="flex gap-2">
            <Button size="sm" variant={alvo === anterior ? 'primary' : 'secondary'} onClick={() => setEscolhida(anterior)}>{competenciaLabel(anterior)}</Button>
            <Button size="sm" variant={alvo === atual ? 'primary' : 'secondary'} onClick={() => setEscolhida(atual)}>{competenciaLabel(atual)}</Button>
          </div>
        </div>
      )}

      <div className="mb-5 grid gap-4 lg:grid-cols-[1.2fr_1fr]">
        <Card>
          <CardHeader title={`Conferência — ${competenciaLabel(competencia)}`} subtitle={`Números de ${dateBR(k.data_referencia)}. Revise antes de congelar.`}
            action={<div className="flex items-center gap-2">{jaFechado && <Badge tone="ok"><Lock className="size-3" aria-hidden />Fechado</Badge>}<BotaoExportarFechamento competencia={competencia} /></div>} />
          <dl className="divide-y divide-ink-100 px-5 py-2">
            {conferencia.map(([nome, valor, atencao]) => (
              <div key={nome} className="flex items-start justify-between gap-4 py-2.5 text-[13px]">
                <dt className="text-ink-600">{nome}</dt>
                <dd className={cn('tabular text-right font-medium', atencao && 'text-orange-700')}>{valor}</dd>
              </div>
            ))}
          </dl>
          {(nfSemJustificativa.length > 0 || perdasDuplicadas.length > 0) && (
            <div className="space-y-1.5 border-t border-ink-100 px-5 py-3 text-[12px] text-orange-700">
              {nfSemJustificativa.length > 0 && <p>Há {int(nfSemJustificativa.length)} nota(s) cancelada(s) emitida(s) em {competenciaLabel(competencia)} sem justificativa ({brl(nfSemJustificativa.reduce((s, n) => s + n.valor_total, 0))}). Elas só entram em “NFs canceladas” depois de registradas na aba <b>Cancelamentos de NF</b>.{jaFechado && ' Depois de registrar, o administrador pode atualizar os indicadores do mês fechado.'}</p>}
              {perdasDuplicadas.length > 0 && <p>Possível perda lançada em dobro em {competenciaLabel(competencia)}: {perdasDuplicadas.map((p) => `“${p.descricao}” (${brl(p.valor)})`).join(', ')} tem o mesmo valor de uma perda que o sistema já traz do Omie. Confira em Perdas e PDD.</p>}
            </div>
          )}
          {jaFechado && can('configurar') && (
            <div className="border-t border-ink-100 p-4">
              <Button className="w-full" loading={refazer.isPending} onClick={() => refazer.mutate(competencia)}>Atualizar indicadores corrigidos de {competenciaLabel(competencia)}</Button>
              <p className="mt-2 text-[12px] text-ink-500">Recalcula só perdas, Recuperação Judicial, taxa sem RJ, recuperação e NFs canceladas; os saldos congelados no fechamento não mudam.</p>
            </div>
          )}
          {can('fechar') && (
            <div className="border-t border-ink-100 p-4">
              <Button variant="primary" className="w-full" disabled={jaFechado} onClick={() => setConfirmando(true)}>
                <Lock className="size-4" aria-hidden />{jaFechado ? 'Mês já fechado' : `Fechar ${competenciaLabel(competencia)}`}
              </Button>
              {(k.assiduidade_pendentes > 0) && !jaFechado && <p className="mt-2 text-[12px] text-orange-700">Há {int(k.assiduidade_pendentes)} contrato(s) pendente(s) de faturamento. Justifique ou fature antes de fechar.</p>}
            </div>
          )}
        </Card>

        <Card>
          <CardHeader title="Meses fechados" />
          <div className="px-2 pb-2 pt-1">
            <table className="w-full text-[13px]">
              <thead><tr className="border-b border-ink-100"><th className={th}>Competência</th><th className={cn(th, 'text-right')}>Inadimplência</th><th className={cn(th, 'text-right')}>Assiduidade</th></tr></thead>
              <tbody>
                {[...(snaps.data ?? [])].reverse().map((s) => (
                  <tr key={s.competencia} className="border-b border-ink-100 last:border-0">
                    <td className={td}>{competenciaLabel(s.competencia)} <BotaoExportarFechamento competencia={s.competencia} compacto />{can('configurar') && s.indicadores.fechamento && <Button size="sm" variant="ghost" loading={refazer.isPending && refazer.variables === s.competencia} title={`Atualizar os indicadores corrigidos de ${competenciaLabel(s.competencia)} (perdas, RJ, taxa sem RJ, recuperação e NFs canceladas)`} aria-label={`Atualizar os indicadores corrigidos de ${competenciaLabel(s.competencia)}`} onClick={() => { void confirmar(`Atualizar os indicadores corrigidos de ${competenciaLabel(s.competencia)}? Só perdas, Recuperação Judicial, taxa sem RJ, recuperação e NFs canceladas mudam; os saldos congelados continuam.`).then((ok) => { if (ok) { refazer.mutate(s.competencia); } })}}><RefreshCw className="size-3.5" aria-hidden /></Button>}</td>
                    <td className={cn(td, 'tabular text-right')}>{brl(s.indicadores.inadimplencia_total)}</td>
                    <td className={cn(td, 'tabular text-right')}>{pct(s.indicadores.assiduidade_pct)}</td>
                  </tr>
                ))}
                {snaps.data?.length === 0 && <tr><td colSpan={3} className="py-8 text-center text-ink-500">Nenhum fechamento ainda.</td></tr>}
              </tbody>
            </table>
          </div>
        </Card>
      </div>

      <IndicadoresFechamento />

      <Modal open={confirmando} onClose={() => setConfirmando(false)} title="Confirmar fechamento"
        footer={<><Button onClick={() => setConfirmando(false)}>Cancelar</Button><Button variant="primary" loading={mut.isPending} onClick={() => mut.mutate()}>Fechar mês</Button></>}>
        <p className="text-sm text-ink-700">Os números acima serão congelados para <b>{competenciaLabel(competencia)}</b>. Esta ação não pode ser desfeita.</p>
        {doAnterior && <p className="mt-2 text-[13px] text-ink-600">Como o mês já virou, a data de corte é <b>{dateBR(k.data_referencia)}</b>, mas a base importada é a de hoje: título pago depois dessa data já aparece como pago.</p>}
      </Modal>
    </div>
  )
}
