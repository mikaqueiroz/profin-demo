import { Fragment, useMemo, useState } from 'react'
import { AlertTriangle, ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Download, Search, Upload } from 'lucide-react'
import { useAuth } from '@/auth/AuthProvider'
import { SITUACAO_SERVICOS, useContratosServicos, useServicosRenovacao, useStatusServicos, type ContratoServicos, type ServicoRenovacao, type SituacaoServicos } from '@/data/renovacaoServicos'
import { Badge, Button, Card, Empty, ErrorState, Input, Select, Spinner, Stat, td, th } from '@/components/ui'
import { addMonthsISO, brl, cn, competenciaLabel, dateBR, int, todayISO } from '@/lib/format'
import { exportarXlsx } from '@/lib/exportXlsx'
import { ImportarFaturamentoServicos } from './ImportarFaturamentoServicos'
import { signedPct, useRenovacaoDrawer } from './shared'

/** Valores atualizados por serviço: o relatório de faturamento por serviço do mês ANTERIOR à renovação, com o reajuste do contrato aplicado. */
export function ValoresServicoTab() {
  const { can } = useAuth()
  const drawer = useRenovacaoDrawer()
  const mesAtual = `${todayISO().slice(0, 7)}-01`
  const [competencia, setCompetencia] = useState(mesAtual)
  const [busca, setBusca] = useState('')
  const [situacao, setSituacao] = useState('')
  const [aberto, setAberto] = useState<string | null>(null)
  const [importando, setImportando] = useState(false)

  const periodo = addMonthsISO(competencia, -1)
  const status = useStatusServicos(competencia)
  const contratos = useContratosServicos(competencia)
  const servicos = useServicosRenovacao(competencia)

  const porContrato = useMemo(() => {
    const m = new Map<string, ServicoRenovacao[]>()
    for (const s of servicos.data ?? []) m.set(s.numero_contrato, [...(m.get(s.numero_contrato) ?? []), s])
    return m
  }, [servicos.data])

  const lista = useMemo(() => {
    const q = busca.trim().toLowerCase()
    return (contratos.data ?? []).filter((c) => {
      if (situacao && c.situacao !== situacao) return false
      if (q && !c.cliente.toLowerCase().includes(q) && !c.numero_contrato.toLowerCase().includes(q) && !c.cnpj.includes(q.replace(/\D/g, '') || '§')
        && !(porContrato.get(c.numero_contrato) ?? []).some((s) => s.servico.toLowerCase().includes(q))) return false
      return true
    })
  }, [contratos.data, busca, situacao, porContrato])

  if (contratos.error) return <ErrorState error={contratos.error} retry={() => void contratos.refetch()} />
  const st = status.data

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-1 rounded-lg border border-ink-200 bg-white">
          <button aria-label="Mês anterior" onClick={() => setCompetencia(addMonthsISO(competencia, -1))} className="rounded-l-lg p-2 hover:bg-ink-100"><ChevronLeft className="size-4" /></button>
          <span className="min-w-40 text-center text-sm font-medium">{competenciaLabel(competencia)}</span>
          <button aria-label="Próximo mês" onClick={() => setCompetencia(addMonthsISO(competencia, 1))} className="rounded-r-lg p-2 hover:bg-ink-100"><ChevronRight className="size-4" /></button>
        </div>
        {competencia !== mesAtual && <Button variant="ghost" size="sm" onClick={() => setCompetencia(mesAtual)}>Mês atual</Button>}
        <p className="min-w-0 flex-1 text-[13px] text-ink-500">O valor de cada serviço é o faturado em <b>{competenciaLabel(periodo)}</b>, reajustado pela taxa do contrato (isenção de valor e “Sem índice” mantêm o valor). Implantação e serviços avulsos não são reajustados.</p>
        <Button disabled={!servicos.data?.length} onClick={() => void exportar(contratos.data ?? [], servicos.data ?? [], competencia)}><Download className="size-4" aria-hidden />Exportar para a planilha</Button>
      </div>

      {st && !st.importado && (
        <div role="alert" className="flex flex-wrap items-center gap-3 rounded-xl border border-orange-200 bg-orange-50 px-4 py-3 text-[13px] text-orange-800">
          <AlertTriangle className="size-5 shrink-0" aria-hidden />
          <div className="min-w-0 flex-1">
            <b>Relatório de {competenciaLabel(periodo)} pendente.</b> Para renovar {competenciaLabel(competencia)}, importe o relatório do Omie “Faturamento por cliente e por serviço” do período anterior ({competenciaLabel(periodo)}, do dia 1 ao último dia do mês).
          </div>
          {can('importar') && <Button variant="primary" size="sm" onClick={() => setImportando(true)}><Upload className="size-4" aria-hidden />Importar relatório</Button>}
        </div>
      )}
      {st?.importado && (
        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-ink-100 bg-white px-4 py-2.5 text-[13px] text-ink-700">
          <span>Relatório de <b>{competenciaLabel(periodo)}</b> importado em {dateBR(st.importado_em)} · {st.arquivo ?? 'arquivo'} · {int(st.linhas)} serviços · {int(st.clientes)} clientes · {brl(st.valor_total ?? 0)}</span>
          {can('importar') && <Button size="sm" className="ml-auto" onClick={() => setImportando(true)}><Upload className="size-4" aria-hidden />Importar de novo</Button>}
        </div>
      )}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Stat label="Contratos renovando" value={int(st?.contratos)} sub={`${int(st?.ok)} conferem com o faturado`} />
        <Stat label="Faturado recorrente" value={brl(st?.faturado_atual ?? 0)} sub={`em ${competenciaLabel(periodo)}`} />
        <Stat label="Com os valores novos" value={brl(st?.faturado_novo ?? 0)} tone="ok" sub={st && st.reajuste ? `${st.reajuste > 0 ? '+' : ''}${brl(st.reajuste)} de reajuste por mês` : undefined} />
        <Stat label="Divergentes" value={int(st?.divergentes)} tone={st?.divergentes ? 'warn' : undefined} sub="faturado ≠ valor do contrato" onClick={() => setSituacao((v) => (v === 'divergente' ? '' : 'divergente'))} active={situacao === 'divergente'} />
        <Stat label="Sem faturamento" value={int(st?.sem_faturamento)} tone={st?.sem_faturamento ? 'danger' : undefined} sub="nenhum serviço no período" onClick={() => setSituacao((v) => (v === 'sem_faturamento' ? '' : 'sem_faturamento'))} active={situacao === 'sem_faturamento'} />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-2.5 size-4 text-ink-400" aria-hidden />
          <Input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Cliente, contrato, CNPJ ou serviço" className="w-72 pl-8" aria-label="Buscar" />
        </div>
        <Select value={situacao} onChange={(e) => setSituacao(e.target.value)} className="w-52" aria-label="Situação">
          <option value="">Toda situação</option>
          {(Object.keys(SITUACAO_SERVICOS) as SituacaoServicos[]).filter((k) => k !== 'sem_relatorio').map((k) => <option key={k} value={k}>{SITUACAO_SERVICOS[k].rotulo}</option>)}
        </Select>
        <span className="ml-auto text-[13px] text-ink-500">{int(lista.length)} de {int(contratos.data?.length)} contratos</span>
      </div>

      <Card className="overflow-hidden">
        {contratos.isLoading ? <Spinner /> : !lista.length
          ? <Empty title={contratos.data?.length ? 'Nenhum contrato com esses filtros' : `Nenhuma renovação em ${competenciaLabel(competencia)}`}>Os contratos aparecem quando o ciclo de renovação do mês está aberto.</Empty>
          : (
            <div className="overflow-x-auto">
              <table className="w-full text-[13px]">
                <thead><tr className="border-b border-ink-100 bg-brand-25">
                  <th className={th} aria-label="Detalhe" /><th className={th}>Cliente</th><th className={th}>Contrato</th><th className={th}>Índice</th>
                  <th className={cn(th, 'text-right')}>Valor do contrato</th><th className={cn(th, 'text-right')}>Faturado no período</th><th className={cn(th, 'text-right')}>Com o reajuste</th><th className={th}>Situação</th>
                </tr></thead>
                <tbody>
                  {lista.map((c) => {
                    const exp = aberto === c.numero_contrato
                    const sv = porContrato.get(c.numero_contrato) ?? []
                    const s = SITUACAO_SERVICOS[c.situacao]
                    return (
                      <Fragment key={c.numero_contrato}>
                        <tr onClick={() => setAberto(exp ? null : c.numero_contrato)} className="cursor-pointer border-b border-ink-100 hover:bg-brand-25">
                          <td className={cn(td, 'w-8')}>{exp ? <ChevronUp className="size-4" aria-hidden /> : <ChevronDown className="size-4" aria-hidden />}</td>
                          <td className={cn(td, 'font-medium')}>{c.cliente}</td>
                          <td className={cn(td, 'tabular')}>{c.numero_contrato}</td>
                          <td className={td}>{c.isento_reajuste ? <Badge tone="neutral">Isento de valor</Badge> : <>{c.indice ?? '—'} <span className="text-ink-500">{signedPct(c.taxa)}</span></>}</td>
                          <td className={cn(td, 'tabular text-right')}>{brl(c.valor_antigo)}{c.valor_novo != null && <span className="block text-[11px] text-ink-500">novo {brl(c.valor_novo)}</span>}</td>
                          <td className={cn(td, 'tabular text-right')}>{c.relatorio_importado ? brl(c.faturado_periodo) : '—'}</td>
                          <td className={cn(td, 'tabular text-right font-semibold')}>{c.relatorio_importado ? brl(c.faturado_novo) : '—'}</td>
                          <td className={td}><Badge tone={s.tom} title={s.dica}>{s.rotulo}</Badge></td>
                        </tr>
                        {exp && (
                          <tr className="border-b border-ink-100 bg-brand-25/60">
                            <td />
                            <td colSpan={7} className="px-3 py-3">
                              <div className="mb-2 flex flex-wrap items-center gap-3 text-[12px] text-ink-600">
                                <button type="button" className="font-medium text-brand-700 hover:underline" onClick={(e) => { e.stopPropagation(); drawer.open(c.numero_contrato, c.competencia) }}>Abrir a renovação</button>
                                {c.contratos_no_cnpj > 1 && <span className="text-orange-700">O CNPJ tem {c.contratos_no_cnpj} contratos renovando neste mês: os serviços abaixo são do CNPJ, não de um contrato específico.</span>}
                                {c.situacao === 'divergente' && <span className="text-orange-700">Faturado {brl(c.faturado_periodo)} × contrato {brl(c.valor_antigo)}: diferença de {brl(c.faturado_periodo - c.valor_antigo)}.</span>}
                              </div>
                              {sv.length === 0 ? <p className="text-[12.5px] text-ink-500">{c.relatorio_importado ? 'Nenhum serviço faturado para este CNPJ no período.' : 'Importe o relatório do período anterior para ver os serviços.'}</p> : (
                                <table className="w-full text-[12.5px]">
                                  <thead><tr className="text-left text-[11px] uppercase tracking-wide text-ink-500"><th className="py-1 pr-3">Serviço</th><th className="pr-3 text-right">Qtd.</th><th className="pr-3 text-right">Unitário atual</th><th className="pr-3 text-right">Unitário novo</th><th className="pr-3 text-right">Total atual</th><th className="pr-3 text-right">Total novo</th><th>Tipo</th></tr></thead>
                                  <tbody>
                                    {sv.map((v) => (
                                      <tr key={v.servico_id} className={cn('border-t border-ink-100', v.pontual && 'text-ink-500')}>
                                        <td className="py-1 pr-3">{v.servico}{v.pontual && <Badge tone="neutral" className="ml-1.5" title="Avulso ou implantação: não é reajustado">pontual</Badge>}</td>
                                        <td className="tabular pr-3 text-right">{v.quantidade}</td>
                                        <td className="tabular pr-3 text-right">{brl(v.valor_unitario)}</td>
                                        <td className="tabular pr-3 text-right font-semibold">{v.valor_unitario_novo == null ? '—' : brl(v.valor_unitario_novo)}</td>
                                        <td className="tabular pr-3 text-right">{brl(v.valor_total)}</td>
                                        <td className="tabular pr-3 text-right font-semibold">{v.valor_total_novo == null ? '—' : brl(v.valor_total_novo)}</td>
                                        <td>{v.tipo_faturamento ?? '—'}</td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              )}
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
      </Card>

      <ImportarFaturamentoServicos open={importando} onClose={() => setImportando(false)} competencia={competencia} periodo={periodo} />
    </div>
  )
}

/** Uma linha por serviço, no formato de quem atualiza a planilha padrão de valores. */
function exportar(contratos: ContratoServicos[], servicos: ServicoRenovacao[], competencia: string) {
  const c = new Map(contratos.map((x) => [x.numero_contrato, x]))
  return exportarXlsx(`profin-valores-por-servico-${competencia.slice(0, 7)}`, servicos, [
    { titulo: 'Cliente', valor: (s) => s.cliente, largura: 34 }, { titulo: 'CNPJ', valor: (s) => s.cnpj }, { titulo: 'Contrato', valor: (s) => s.numero_contrato },
    { titulo: 'Serviço', valor: (s) => s.servico, largura: 40 }, { titulo: 'Quantidade', valor: (s) => s.quantidade },
    { titulo: 'Valor unitário atual', valor: (s) => s.valor_unitario }, { titulo: 'Valor unitário novo', valor: (s) => s.valor_unitario_novo },
    { titulo: 'Total atual', valor: (s) => s.valor_total }, { titulo: 'Total novo', valor: (s) => s.valor_total_novo },
    { titulo: 'Reajuste aplicado', valor: (s) => (s.pontual ? 0 : s.fator != null ? s.fator - 1 : null) },
    { titulo: 'Índice', valor: (s) => (s.isento_reajuste ? 'Isento de valor' : c.get(s.numero_contrato)?.indice ?? '') },
    { titulo: 'Pontual (não reajustado)', valor: (s) => (s.pontual ? 'Sim' : '') }, { titulo: 'Tipo de faturamento', valor: (s) => s.tipo_faturamento ?? '' },
    { titulo: 'Situação', valor: (s) => SITUACAO_SERVICOS[c.get(s.numero_contrato)?.situacao ?? 'ok'].rotulo },
    { titulo: 'Vigência atual', valor: (s) => c.get(s.numero_contrato)?.vigencia_final_original ?? '' }, { titulo: 'Nova vigência', valor: (s) => c.get(s.numero_contrato)?.nova_vigencia ?? '' },
  ], 'Valores por serviço')
}
