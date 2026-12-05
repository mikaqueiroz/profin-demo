import { useMemo, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { ArrowRight, ChevronLeft, ChevronRight, CheckCircle2, CheckSquare, Download, FolderPlus, MoveRight, Search, Sparkles } from 'lucide-react'
import { useSearchParams } from 'react-router-dom'
import { useAuth } from '@/auth/AuthProvider'
import { usePerdaGanhoResumo } from '@/data/perdaGanho'
import { abrirCiclosRenovacao, definirEtapaRenovacao, moverRenovacao, moverRenovacoesEmMassa } from '@/data/api'
import { useRenovacaoCiclos, useRenovacaoEtapas, useRenovacaoResumo } from '@/data/queries'
import type { RenovacaoCiclo, RenovacaoEtapaDef } from '@/data/types'
import { Badge, Button, Card, Empty, ErrorState, Input, Select, Spinner, Stat } from '@/components/ui'
import { CarteiraBadge } from '@/components/badges'
import { useToast } from '@/components/Toast'
import { addMonthsISO, brl, cn, competenciaLabel, dateShort, int, pct, todayISO } from '@/lib/format'
import { exportarXlsx } from '@/lib/exportXlsx'
import { TaxasPendentes } from './TaxasPendentes'
import { EtapaStepper, ORDEM_RENOVADO, signedPct, useRenovacaoDrawer } from './shared'

export function PipelineTab() {
  const mesAtual = `${todayISO().slice(0, 7)}-01`
  const [competencia, setCompetencia] = useState(mesAtual)
  const [busca, setBusca] = useState('')
  const [modelo, setModelo] = useState('')
  const [indice, setIndice] = useState('')
  const [pendencias, setPendencias] = useState(false)
  const [arrastando, setArrastando] = useState<RenovacaoCiclo | null>(null)
  const [alvo, setAlvo] = useState<string | null>(null)
  const [selecionando, setSelecionando] = useState(false)
  const [sel, setSel] = useState<string[]>([])
  const [destino, setDestino] = useState('')

  const ciclos = useRenovacaoCiclos()
  const etapas = useRenovacaoEtapas()
  const resumo = useRenovacaoResumo(competencia)
  const perdaGanho = usePerdaGanhoResumo(competencia)
  const [, setParams] = useSearchParams()
  const { can } = useAuth()
  const { open } = useRenovacaoDrawer()
  const qc = useQueryClient()
  const toast = useToast()

  const doMes = useMemo(() => (ciclos.data ?? []).filter((c) => c.competencia === competencia), [ciclos.data, competencia])
  // Contrato suspenso/cancelado (com a renovação ainda não concluída) sai do pipeline e vai para a faixa de "fora do pipeline": conta como perda de ganho
  const foraDoPipeline = (c: RenovacaoCiclo) => c.situacao_contrato !== 'Ativo' && c.status !== 'renovado'
  const suspensos = useMemo(() => {
    const q = busca.trim().toLowerCase()
    return doMes.filter((c) => foraDoPipeline(c) && (!q || c.cliente.toLowerCase().includes(q) || c.numero_contrato.toLowerCase().includes(q)))
  }, [doMes, busca])
  const filtrados = useMemo(() => {
    const q = busca.trim().toLowerCase()
    return doMes.filter((c) => {
      if (foraDoPipeline(c)) return false
      if (q && !c.cliente.toLowerCase().includes(q) && !c.numero_contrato.toLowerCase().includes(q)) return false
      if (modelo && c.modelo_renovacao !== modelo) return false
      if (indice === 'pendente' ? c.indice !== null : indice && c.indice !== indice) return false
      if (pendencias && !c.perfil_incompleto && !c.taxa_pendente) return false
      return true
    })
  }, [doMes, busca, modelo, indice, pendencias])

  const colunas = useMemo(() => {
    const defs = etapas.data ?? []
    const cols = defs.map((e) => ({ id: e.id, ordem: e.ordem, titulo: e.nome, soAditivo: e.so_aditivo, itens: filtrados.filter((c) => c.etapa_atual === e.id) }))
    cols.push({ id: 'renovado', ordem: ORDEM_RENOVADO, titulo: 'Renovado', soAditivo: false, itens: filtrados.filter((c) => c.status === 'renovado') })
    return cols
  }, [etapas.data, filtrados])

  const refresh = () => void qc.invalidateQueries()
  const fail = (e: unknown) => toast(e instanceof Error ? e.message : 'Falha ao atualizar', 'error')
  const abrir = useMutation({
    mutationFn: () => abrirCiclosRenovacao(competencia),
    onSuccess: (n) => { refresh(); toast(n ? `${n} renovação(ões) aberta(s) para ${competenciaLabel(competencia)}` : 'Nenhum contrato novo vence neste mês.') },
    onError: fail,
  })
  const mover = useMutation({ mutationFn: (v: { c: RenovacaoCiclo; ordem: number }) => moverRenovacao(v.c.numero_contrato, v.c.competencia, v.ordem), onSuccess: refresh, onError: fail })
  const emMassa = useMutation({
    mutationFn: () => moverRenovacoesEmMassa(competencia, sel, Number(destino)),
    onSuccess: (r) => {
      refresh(); setSel([]); setDestino('')
      const por = r.ignorados.length ? ` · ${r.ignorados.length} não movido(s): ${r.ignorados.slice(0, 2).map((i) => `${i.contrato} (${i.motivo})`).join('; ')}${r.ignorados.length > 2 ? '…' : ''}` : ''
      toast(`${r.movidos} contrato(s) movido(s)${por}`, r.ignorados.length && !r.movidos ? 'error' : undefined)
    },
    onError: fail,
  })
  const concluir = useMutation({ mutationFn: (c: RenovacaoCiclo) => definirEtapaRenovacao(c.numero_contrato, c.competencia, c.etapa_atual as string, true), onSuccess: refresh, onError: fail })

  const soltar = (col: { id: string; ordem: number; soAditivo: boolean }) => {
    const c = arrastando
    setArrastando(null); setAlvo(null)
    if (!c || !can('renovacao')) return
    if (col.soAditivo && c.modelo_renovacao !== 'Aditivo') { toast('Esta etapa só vale para contratos do modelo Aditivo.', 'error'); return }
    const atual = c.status === 'renovado' ? ORDEM_RENOVADO : (c.etapa_atual_ordem ?? 1)
    if (atual === col.ordem) return
    mover.mutate({ c, ordem: col.ordem })
  }

  const marcar = (n: string, v: boolean) => setSel((s) => (v ? [...new Set([...s, n])] : s.filter((x) => x !== n)))
  const todosVisiveis = colunas.flatMap((c) => c.itens.map((x) => x.numero_contrato))
  const alternarSelecao = () => { setSelecionando((v) => !v); setSel([]); setDestino('') }

  if (ciclos.isLoading || etapas.isLoading) return <Spinner />
  if (ciclos.error) return <ErrorState error={ciclos.error} retry={() => void ciclos.refetch()} />
  const r = resumo.data

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-1 rounded-lg border border-ink-200 bg-white">
          <button aria-label="Mês anterior" onClick={() => setCompetencia(addMonthsISO(competencia, -1))} className="rounded-l-lg p-2 hover:bg-ink-100"><ChevronLeft className="size-4" /></button>
          <span className="min-w-40 text-center text-sm font-medium">{competenciaLabel(competencia)}</span>
          <button aria-label="Próximo mês" onClick={() => setCompetencia(addMonthsISO(competencia, 1))} className="rounded-r-lg p-2 hover:bg-ink-100"><ChevronRight className="size-4" /></button>
        </div>
        {competencia !== mesAtual && <Button variant="ghost" size="sm" onClick={() => setCompetencia(mesAtual)}>Mês atual</Button>}
        {can('renovacao') && <Button loading={abrir.isPending} onClick={() => abrir.mutate()} title="Cria a renovação de cada contrato ativo cuja vigência vence neste mês (não duplica)"><FolderPlus className="size-4" aria-hidden />Abrir renovações do mês</Button>}
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-2.5 size-4 text-ink-400" aria-hidden />
          <Input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Cliente ou contrato" className="w-52 pl-8" aria-label="Buscar" />
        </div>
        <Select value={modelo} onChange={(e) => setModelo(e.target.value)} className="w-44" aria-label="Modelo"><option value="">Todo modelo</option><option>Automática</option><option>Aditivo</option></Select>
        <Select value={indice} onChange={(e) => setIndice(e.target.value)} className="w-44" aria-label="Índice"><option value="">Todo índice</option><option>IGP-M</option><option>IPCA</option><option>INPC</option><option>IPC</option><option>Sem índice</option><option value="pendente">Sem definir</option></Select>
        <label className="flex items-center gap-1.5 text-[13px] text-ink-700"><input type="checkbox" className="size-4 accent-brand-600" checked={pendencias} onChange={(e) => setPendencias(e.target.checked)} />Só pendências de cadastro</label>
        {can('renovacao') && doMes.length > 0 && <Button variant={selecionando ? 'primary' : 'secondary'} onClick={alternarSelecao} className="ml-auto" title="Escolha vários contratos e mova todos de uma vez para outra coluna"><CheckSquare className="size-4" aria-hidden />{selecionando ? 'Sair da seleção' : 'Selecionar em massa'}</Button>}
        <Button className={can('renovacao') && doMes.length > 0 ? '' : 'ml-auto'} onClick={() => void exportarXlsx(`profin-renovacoes-${competencia.slice(0, 7)}`, filtrados, COLUNAS_XLSX, 'Renovações')}><Download className="size-4" aria-hidden />Exportar</Button>
      </div>

      <TaxasPendentes competencia={competencia} ciclos={doMes} />

      {perdaGanho.data && perdaGanho.data.qtd > 0 && (
        <button onClick={() => setParams((p) => { p.set('aba', 'perda'); return p })}
          className="mb-4 flex w-full flex-wrap items-center justify-between gap-2 rounded-xl border border-orange-200 bg-orange-50 px-4 py-2.5 text-left text-[13px] hover:bg-orange-100">
          <span><b>Perda de ganho em {competenciaLabel(competencia)}:</b> {int(perdaGanho.data.qtd)} contrato(s) suspenso(s) ou cancelado(s) venceriam no mês e não serão renovados</span>
          <span className="tabular font-semibold text-danger-700">{brl(perdaGanho.data.ganho_perdido)} de reajuste não realizado · ver contratos →</span>
        </button>
      )}

      {r && r.total > 0 && (
        <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-5">
          <Stat label="Contratos no mês" value={int(r.total)} sub={`${int(r.nao_iniciados)} não iniciados · ${int(r.em_andamento)} em andamento`} />
          <Stat label="Renovados" value={`${int(r.renovados)} de ${int(r.total)}`} sub={pct(r.total ? r.renovados / r.total : 0, 0)} tone="ok" />
          <Stat label="Valor antigo (renovados)" value={brl(r.valor_antigo_renovado)} />
          <Stat label="Valor novo (renovados)" value={brl(r.valor_novo_renovado)} sub={`variação ${signedPct(r.variacao_renovado)}`} tone="brand" />
          <Stat label="Sem índice definido" value={int(r.sem_indice)} sub="não calcula o valor novo" tone={r.sem_indice ? 'warn' : undefined} onClick={() => setIndice(indice === 'pendente' ? '' : 'pendente')} active={indice === 'pendente'} />
        </div>
      )}

      {selecionando && (
        <div className="sticky top-2 z-20 mb-3 flex flex-wrap items-center gap-2 rounded-xl border border-brand-600 bg-brand-50 px-4 py-2.5 shadow-sm" role="region" aria-label="Seleção em massa">
          <span className="text-[13px]"><b className="tabular">{sel.length}</b> contrato(s) selecionado(s)</span>
          <Button size="sm" variant="ghost" onClick={() => setSel(sel.length === todosVisiveis.length ? [] : todosVisiveis)}>{sel.length === todosVisiveis.length && sel.length > 0 ? 'Limpar seleção' : `Selecionar todos (${todosVisiveis.length})`}</Button>
          <label className="ml-auto flex items-center gap-2 text-[13px] text-ink-700">Mover para
            <Select value={destino} onChange={(e) => setDestino(e.target.value)} className="w-64" aria-label="Coluna de destino">
              <option value="">Escolha a coluna…</option>
              {colunas.map((c) => <option key={c.id} value={c.ordem}>{c.titulo}{c.soAditivo ? ' (só Aditivo)' : ''}</option>)}
            </Select>
          </label>
          <Button variant="primary" disabled={!sel.length || !destino} loading={emMassa.isPending} onClick={() => emMassa.mutate()}><MoveRight className="size-4" aria-hidden />Mover {sel.length || ''}</Button>
        </div>
      )}

      {doMes.length === 0 ? (
        <Card>
          <Empty icon={<FolderPlus className="size-8" />} title={`Nenhuma renovação aberta em ${competenciaLabel(competencia)}`}>
            {can('renovacao') ? 'Use “Abrir renovações do mês” para criar uma por contrato ativo cuja vigência vence neste mês. Índice, pagamento e modelo vêm do perfil salvo de cada contrato.' : 'Peça ao Financeiro para abrir as renovações do mês.'}
          </Empty>
        </Card>
      ) : (
        <div className="scroll-thin -mx-1 flex gap-3 overflow-x-auto px-1 pb-3">
          {colunas.map((col) => {
            const ativo = alvo === col.id && arrastando
            const bloqueada = col.soAditivo && arrastando && arrastando.modelo_renovacao !== 'Aditivo'
            return (
              <section key={col.id} aria-label={col.titulo}
                onDragOver={(e) => { if (arrastando && can('renovacao')) { e.preventDefault(); setAlvo(col.id) } }}
                onDragLeave={() => setAlvo((a) => (a === col.id ? null : a))}
                onDrop={(e) => { e.preventDefault(); soltar(col) }}
                className={cn('flex w-[272px] shrink-0 flex-col rounded-2xl border', col.id === 'renovado' ? 'bg-cyan-50' : 'bg-brand-25',
                  ativo ? (bloqueada ? 'border-danger-600' : 'border-brand-600 bg-brand-100') : 'border-ink-100', bloqueada && 'opacity-60')}>
                <header className="px-3 pb-2 pt-3">
                  <div className="flex items-start justify-between gap-2">
                    <h2 className="font-display text-[14px] font-medium leading-snug">
                      {col.id === 'renovado' ? <span className="flex items-center gap-1"><CheckCircle2 className="size-4 text-cyan-700" aria-hidden />{col.titulo}</span> : col.titulo}
                    </h2>
                    <span className="flex items-center gap-1.5">
                      {selecionando && col.itens.length > 0 && (
                        <input type="checkbox" className="size-4 accent-brand-600" aria-label={`Selecionar todos de ${col.titulo}`} title="Selecionar todos desta coluna"
                          checked={col.itens.every((x) => sel.includes(x.numero_contrato))}
                          onChange={(e) => setSel((s) => (e.target.checked ? [...new Set([...s, ...col.itens.map((x) => x.numero_contrato)])] : s.filter((n) => !col.itens.some((x) => x.numero_contrato === n))))} />
                      )}
                      <span className="tabular rounded-md bg-white px-1.5 text-[12px] font-semibold text-ink-600">{col.itens.length}</span>
                    </span>
                  </div>
                  <div className="mt-0.5 text-[12px] text-ink-500">
                    {col.id === 'renovado' ? 'todas as etapas concluídas' : <>Etapa {col.ordem}{col.soAditivo ? ' · só Aditivo' : ''}</>}
                  </div>
                </header>
                <div className="scroll-thin flex max-h-[max(26rem,calc(100vh-460px))] min-h-24 flex-col gap-2 overflow-y-auto px-2 pb-2">
                  {col.itens.length === 0 && <p className="px-2 py-6 text-center text-[13px] text-ink-400">Nenhum contrato</p>}
                  {col.itens.map((c) => (
                    <CartaoRenovacao key={c.numero_contrato} c={c} etapas={etapas.data ?? []} podeEditar={can('renovacao')}
                      concluindo={concluir.isPending && concluir.variables?.numero_contrato === c.numero_contrato}
                      onOpen={() => open(c.numero_contrato, c.competencia)} onConcluir={() => concluir.mutate(c)}
                      selecionando={selecionando} marcado={sel.includes(c.numero_contrato)} onMarcar={(v) => marcar(c.numero_contrato, v)}
                      onDragStart={() => setArrastando(c)} onDragEnd={() => { setArrastando(null); setAlvo(null) }} />
                  ))}
                </div>
              </section>
            )
          })}
        </div>
      )}
      {suspensos.length > 0 && (
        <section aria-label="Contratos suspensos ou cancelados" className="mt-4 rounded-2xl border border-orange-200 bg-orange-50/50">
          <header className="flex flex-wrap items-center justify-between gap-2 px-4 pb-2 pt-3">
            <h2 className="font-display text-[15px] font-medium">Suspensos e cancelados — fora do pipeline de renovação <span className="tabular rounded-md bg-white px-1.5 text-[12px] font-semibold text-ink-600">{suspensos.length}</span></h2>
            <span className="tabular text-[12px] text-danger-700">perda de ganho: {brl(suspensos.reduce((t, c) => t + (c.ganho ?? 0), 0))} · {brl(suspensos.reduce((t, c) => t + c.valor_antigo, 0))} de valor mensal</span>
          </header>
          <div className="scroll-thin flex gap-2 overflow-x-auto px-3 pb-3">
            {suspensos.map((c) => (
              <div key={c.numero_contrato} className="w-[272px] shrink-0">
                <div className="mb-1"><Badge tone={c.situacao_contrato === 'Suspenso' ? 'warn' : 'neutral'}>{c.situacao_contrato}</Badge></div>
                <CartaoRenovacao c={c} etapas={etapas.data ?? []} podeEditar={false} concluindo={false} onOpen={() => open(c.numero_contrato, c.competencia)} onConcluir={() => undefined} onDragStart={() => undefined} onDragEnd={() => undefined} />
              </div>
            ))}
          </div>
        </section>
      )}
      {doMes.length > 0 && can('renovacao') && <p className="mt-1 text-[12px] text-ink-500">Arraste um contrato para a coluna da etapa em que ele está: as anteriores ficam concluídas. Para “Aditivo montado” e “Aditivo encaminhado”, só contratos do modelo Aditivo.</p>}
    </div>
  )
}

function CartaoRenovacao({ c, etapas, podeEditar, concluindo, onOpen, onConcluir, onDragStart, onDragEnd, selecionando, marcado, onMarcar }: {
  c: RenovacaoCiclo; etapas: RenovacaoEtapaDef[]; podeEditar: boolean; concluindo: boolean
  onOpen: () => void; onConcluir: () => void; onDragStart: () => void; onDragEnd: () => void
  selecionando?: boolean; marcado?: boolean; onMarcar?: (v: boolean) => void
}) {
  const atual = etapas.find((e) => e.id === c.etapa_atual)
  const vencida = c.dias_para_vencer < 0
  return (
    <article draggable={podeEditar && !selecionando} onDragStart={(e) => { e.dataTransfer.setData('text/plain', c.numero_contrato); e.dataTransfer.effectAllowed = 'move'; onDragStart() }} onDragEnd={onDragEnd}
      onClick={onOpen} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onOpen() } }} tabIndex={0} role="button"
      aria-label={`${c.cliente}, contrato ${c.numero_contrato}, ${c.status === 'renovado' ? 'renovado' : 'próxima etapa ' + (atual?.nome ?? '')}`}
      className={cn('rounded-xl border bg-white p-3 text-left transition-shadow hover:shadow-md', podeEditar && 'cursor-grab active:cursor-grabbing', c.perfil_incompleto || c.taxa_pendente ? 'border-orange-200' : 'border-ink-100')}>
      <div className="flex items-start justify-between gap-2">
        {selecionando && onMarcar && <input type="checkbox" className="mt-0.5 size-4 shrink-0 accent-brand-600" checked={!!marcado} aria-label={`Selecionar ${c.cliente}`} onClick={(e) => e.stopPropagation()} onChange={(e) => onMarcar(e.target.checked)} />}
        <h3 className="line-clamp-2 min-w-0 flex-1 font-display text-[14px] font-medium leading-snug">{c.cliente}</h3>
        {c.carteira && <CarteiraBadge carteira={c.carteira} />}
      </div>
      <div className="tabular mt-0.5 flex items-center gap-2 text-[12px] text-ink-500">
        <span>{c.numero_contrato}</span><span aria-hidden>·</span>
        <span className={cn(vencida && c.status !== 'renovado' && 'font-semibold text-danger-700')}>
          {c.status === 'renovado' ? `venceu ${dateShort(c.vigencia_final_original)}` : vencida ? `venceu há ${-c.dias_para_vencer}d` : `vence ${dateShort(c.vigencia_final_original)} (${c.dias_para_vencer}d)`}
        </span>
      </div>

      <div className="mt-2 flex items-center gap-1.5">
        <span className="tabular text-[13px] text-ink-500">{brl(c.valor_antigo)}</span>
        <ArrowRight className="size-3.5 text-ink-400" aria-hidden />
        {c.valor_novo != null
          ? <><span className="tabular font-display text-[15px] font-medium">{brl(c.valor_novo)}</span><span className="tabular text-[12px] font-medium text-brand-700">{signedPct(c.reajuste_pct)}</span></>
          : <span className="text-[12px] font-medium text-orange-700">{c.indice_pendente ? 'defina o índice' : 'taxa do mês pendente'}</span>}
      </div>

      <div className="mt-2 flex flex-wrap gap-1">
        <span className="text-[12px] text-ink-500">{[c.indice, c.tipo_pagamento, c.modelo_renovacao].filter(Boolean).join(' · ') || 'sem perfil'}</span>
        {c.modelo_renovacao === 'Aditivo' && <Badge tone="brand" title="Renovação por aditivo: precisa de assinatura">Aditivo</Badge>}
        {c.valor_novo_manual != null && <Badge tone="info" title="Valor negociado fora do índice">Negociado</Badge>}
        {c.isento_reajuste && <Badge tone="brand" title="Isenção de valor: renova só o período e o valor permanece">Valor mantido</Badge>}
        {(c.omie_valor_atualizado || c.omie_vigencia_atualizada) && c.status !== 'renovado' && <Badge tone="ok" title="O Omie já reflete esta renovação (última importação)"><Sparkles className="size-3" aria-hidden />Omie atualizado</Badge>}
      </div>

      <div className="mt-2.5 flex items-center justify-between gap-2 border-t border-ink-100 pt-2">
        <EtapaStepper ciclo={c} etapas={etapas} />
        {c.status === 'renovado'
          ? <span className="truncate text-[12px] text-ink-500">{c.ultima_por_nome ?? ''}</span>
          : podeEditar && <Button size="sm" variant="secondary" loading={concluindo} onClick={(e) => { e.stopPropagation(); onConcluir() }} title={atual ? `Concluir: ${atual.nome}` : undefined} className="h-7 px-2 text-[12px]">Concluir etapa</Button>}
      </div>
      {c.status !== 'renovado' && atual && <p className="mt-1.5 text-[12px] text-ink-500">Próxima: <b className="font-medium text-ink-800">{atual.nome}</b></p>}
    </article>
  )
}

const COLUNAS_XLSX = [
  { titulo: 'Mês', valor: (c: RenovacaoCiclo) => c.competencia.slice(0, 7), largura: 10 },
  { titulo: 'Contrato', valor: (c: RenovacaoCiclo) => c.numero_contrato },
  { titulo: 'Cliente', valor: (c: RenovacaoCiclo) => c.cliente, largura: 34 },
  { titulo: 'Vigência final', valor: (c: RenovacaoCiclo) => c.vigencia_final_original },
  { titulo: 'Valor antigo', valor: (c: RenovacaoCiclo) => c.valor_antigo },
  { titulo: 'Valor novo', valor: (c: RenovacaoCiclo) => c.valor_novo },
  { titulo: 'Índice', valor: (c: RenovacaoCiclo) => c.indice },
  { titulo: '% reajuste', valor: (c: RenovacaoCiclo) => (c.reajuste_pct != null ? Math.round(c.reajuste_pct * 10000) / 100 : null) },
  { titulo: 'Ganho', valor: (c: RenovacaoCiclo) => c.ganho },
  { titulo: 'Tipo de pagamento', valor: (c: RenovacaoCiclo) => c.tipo_pagamento },
  { titulo: 'Modelo', valor: (c: RenovacaoCiclo) => c.modelo_renovacao },
  { titulo: 'Status', valor: (c: RenovacaoCiclo) => c.status },
  { titulo: 'Etapa atual', valor: (c: RenovacaoCiclo) => c.etapa_atual, largura: 24 },
  { titulo: 'Observações', valor: (c: RenovacaoCiclo) => c.observacoes, largura: 40 },
]
