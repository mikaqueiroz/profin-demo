import { useEffect, useMemo, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useSearchParams } from 'react-router-dom'
import { Download, Search, Gavel, UserMinus, FileText } from 'lucide-react'
import { useAuth } from '@/auth/AuthProvider'
import { atualizarCaso } from '@/data/api'
import { usePipeline, useRegua, useSlaResumo } from '@/data/queries'
import type { PipelineCliente, StatusTrabalho } from '@/data/types'
import { useChurnRisco, type ChurnRisco, type FaseChurn } from '@/data/concessoes'
import { Button, Card, ErrorState, Input, PageHeader, Recolhivel, Segmented, Select, Spinner, Stat } from '@/components/ui'
import { STATUS_LABEL } from '@/components/badges'
import { useToast } from '@/components/Toast'
import { useClienteDrawer } from '@/features/cliente/ClienteDrawer'
import { useQueue } from '@/features/cliente/queue'
import { PipelineCard } from '@/features/pipeline/PipelineCard'
import { ChurnModal } from '@/features/pipeline/ChurnModal'
import { RelatorioChurnModal } from '@/features/pipeline/RelatorioChurnModal'
import { brl, brlCompact, cn, int } from '@/lib/format'
import { exportarXlsx } from '@/lib/exportXlsx'
import { usePipelineTotais } from '@/data/totais'
import { LinkInterno } from '@/components/links'

type Visao = 'regua' | 'andamento' | 'churn'
type Rapido = null | 'hoje' | 'promessa_vencida' | 'sem_contato' | 'aguardando' | 'bloqueio'

const ANDAMENTO: StatusTrabalho[] = ['sem_contato', 'em_contato', 'promessa', 'negociacao', 'acordo']
const RISCO_ORDEM = { Alto: 0, Médio: 1, Baixo: 2 } as const

/** Em “Em contato”: quem espera há mais tempo pelo retorno vem primeiro. */
const porEspera = (a: PipelineCliente, b: PipelineCliente) => (b.dias_aguardando_retorno ?? 0) - (a.dias_aguardando_retorno ?? 0) || ordenar(a, b)

/** Fila de trabalho: o que precisa de ação hoje primeiro, depois risco e valor. */
function ordenar(a: PipelineCliente, b: PipelineCliente) {
  const ha = a.motivo_acao_hoje ? 0 : 1
  const hb = b.motivo_acao_hoje ? 0 : 1
  if (ha !== hb) return ha - hb
  const ra = a.faixa_risco ? RISCO_ORDEM[a.faixa_risco] : 3
  const rb = b.faixa_risco ? RISCO_ORDEM[b.faixa_risco] : 3
  if (ra !== rb) return ra - rb
  return b.valor_vencido - a.valor_vencido
}

export default function Pipeline() {
  const { data, isLoading, error, refetch } = usePipeline()
  const { data: regua } = useRegua()
  const churnQ = useChurnRisco()
  const { can, profile } = useAuth()
  const { open } = useClienteDrawer()
  const { setQueue } = useQueue()
  const qc = useQueryClient()
  const toast = useToast()

  const sla = useSlaResumo().data
  const [visao, setVisao] = useState<Visao>('regua')
  // /pipeline?busca=CNPJ (vindo da ficha do contrato) já abre filtrado
  const [params] = useSearchParams()
  const [busca, setBusca] = useState(() => params.get('busca') ?? '')
  const [risco, setRisco] = useState('')
  const [carteira, setCarteira] = useState('')
  const [resp, setResp] = useState('')
  const [rapido, setRapido] = useState<Rapido>(null)
  const [editandoChurn, setEditandoChurn] = useState<string | null>(null)
  const [relatorio, setRelatorio] = useState(false)
  const [arrastando, setArrastando] = useState<string | null>(null)
  const [alvo, setAlvo] = useState<string | null>(null)

  const comSuspensos = useMemo(() => (data ?? []).filter((c) => !c.recuperacao_judicial), [data])
  // Cliente com contrato suspenso segue a cobrança como os demais (régua e andamento); o cartão leva o selo “Suspenso”
  const todos = comSuspensos
  const churnPorCnpj = useMemo(() => new Map((churnQ.data ?? []).map((r) => [r.cnpj, r] as const)), [churnQ.data])
  const limiteChurn = churnQ.data?.[0]?.limite ?? 3
  const emRJ = useMemo(() => (data ?? []).filter((c) => c.recuperacao_judicial), [data])

  const filtrar = (lista: PipelineCliente[]) => {
    const q = busca.trim().toLowerCase()
    return lista
      .filter((c) => {
        if (q && !c.nome.toLowerCase().includes(q) && !c.razao_social.toLowerCase().includes(q) && !c.cnpj.includes(q.replace(/\D/g, '') || '§') && !(c.notas ?? []).some((n) => n.toLowerCase().includes(q))) return false
        if (risco === 'sem' ? c.faixa_risco !== null : risco && c.faixa_risco !== risco) return false
        if (carteira && c.carteira !== carteira) return false
        if (resp === 'meus' && c.responsavel !== profile?.id) return false
        if (resp === 'sem' && c.responsavel) return false
        if (rapido === 'hoje' && !c.motivo_acao_hoje) return false
        if (rapido === 'promessa_vencida' && c.motivo_acao_hoje !== 'Promessa vencida') return false
        if (rapido === 'sem_contato' && c.status_trabalho !== 'sem_contato') return false
        if (rapido === 'aguardando' && c.status_trabalho !== 'em_contato') return false
        if (rapido === 'bloqueio' && !c.bloqueio_previsto) return false
        return true
      })
      .sort(ordenar)
  }
  const filtrados = useMemo(() => filtrar(todos), [todos, busca, risco, carteira, resp, rapido, profile?.id])  // eslint-disable-line react-hooks/exhaustive-deps

  // A fila do painel do cliente segue exatamente o que está na tela.
  useEffect(() => { setQueue(filtrados.map((c) => c.cnpj), rapido ?? 'pipeline') }, [filtrados, rapido, setQueue])

  const aguardando = useMemo(() => todos.filter((c) => c.status_trabalho === 'em_contato'), [todos])
  const tot = usePipelineTotais().data // totais vêm do banco (vw_pipeline_totais), não somados aqui
  const resumo = useMemo(() => ({
    valor: tot?.valor_cobranca ?? 0,
    valorAtualizado: tot?.total_atualizado_cobranca ?? 0,
    hoje: todos.filter((c) => c.motivo_acao_hoje).length,
    promessaVencida: todos.filter((c) => c.motivo_acao_hoje === 'Promessa vencida').length,
    semContato: todos.filter((c) => c.status_trabalho === 'sem_contato').length,
    bloqueio: todos.filter((c) => c.bloqueio_previsto).length,
    aguardando: aguardando.length,
    aguardandoValor: tot?.valor_aguardando_retorno ?? 0,
    aguardandoMaisAntigo: aguardando.reduce((m, c) => Math.max(m, c.dias_aguardando_retorno ?? 0), 0),
    churnRisco: todos.filter((c) => { const f = churnPorCnpj.get(c.cnpj)?.fase; return f === 'risco' || f === 'reversao' }).length,
  }), [todos, aguardando, churnPorCnpj, tot])

  const colunas = useMemo(() => {
    if (visao === 'churn') {
      const def: Array<{ fase: FaseChurn; titulo: string; sub: string; cor: string }> = [
        { fase: 'observacao', titulo: 'Em observação', sub: `${limiteChurn - 1} faturamentos · entra em risco no próximo`, cor: '#CB4D00' },
        { fase: 'risco', titulo: 'Em risco de churn', sub: `${limiteChurn}+ faturamentos · retenção negocia no mês`, cor: '#D92D20' },
        { fase: 'reversao', titulo: 'Reversão de churn', sub: 'acordo de pagamento registrado', cor: '#039BA9' },
        { fase: 'retencao', titulo: 'Em retenção', sub: 'pediu cancelamento · time de Retenção', cor: '#043AD1' },
        { fase: 'avaliar', titulo: 'A avaliar', sub: 'suspenso/cancelado ainda sem classificação', cor: '#7594E6' },
        { fase: 'confirmado', titulo: 'Churn confirmado', sub: 'confirmação manual · cartório e assessoria', cor: '#23262F' },
      ]
      return def.map((d) => ({
        id: d.fase as string, titulo: d.titulo, sub: d.sub as string | undefined, cor: d.cor as string | undefined,
        itens: filtrados.filter((c) => churnPorCnpj.get(c.cnpj)?.fase === d.fase)
          .sort((a, b) => (churnPorCnpj.get(b.cnpj)?.faturamentos ?? 0) - (churnPorCnpj.get(a.cnpj)?.faturamentos ?? 0) || b.valor_vencido - a.valor_vencido),
      }))
    }
    if (visao === 'andamento') {
      return ANDAMENTO.map((s) => ({ id: s as string, titulo: STATUS_LABEL[s], sub: (s === 'em_contato' ? 'aguardando o retorno do cliente' : undefined) as string | undefined, cor: undefined as string | undefined, itens: filtrados.filter((c) => c.status_trabalho === s).sort(s === 'em_contato' ? porEspera : ordenar) }))
    }
    return (regua ?? []).map((e) => ({
      id: e.id, titulo: e.nome, cor: e.cor,
      sub: e.dias_max ? `${e.dias_min} a ${e.dias_max} dias` : `${e.dias_min}+ dias`,
      itens: filtrados.filter((c) => c.etapa_id === e.id),
    }))
  }, [visao, filtrados, regua, churnPorCnpj, limiteChurn])

  const mover = useMutation({
    mutationFn: (v: { cnpj: string; status: StatusTrabalho }) => atualizarCaso(v),
    onMutate: async ({ cnpj, status }) => {
      await qc.cancelQueries({ queryKey: ['pipeline'] })
      const prev = qc.getQueryData<PipelineCliente[]>(['pipeline'])
      qc.setQueryData<PipelineCliente[]>(['pipeline'], (old) => old?.map((c) => (c.cnpj === cnpj ? { ...c, status_trabalho: status, ...(status === 'promessa' ? {} : { promessa_data: null, promessa_valor: null }) } : c)))
      return { prev }
    },
    onError: (e, _v, ctx) => {
      qc.setQueryData(['pipeline'], ctx?.prev)
      toast(e instanceof Error ? e.message : 'Não foi possível mover o cartão', 'error')
    },
    onSettled: () => void qc.invalidateQueries(),
  })

  const soltar = (status: string) => {
    const cnpj = arrastando
    setArrastando(null); setAlvo(null)
    if (!cnpj || visao !== 'andamento') return
    const card = todos.find((c) => c.cnpj === cnpj)
    if (!card || card.status_trabalho === status) return
    if (status === 'promessa') { toast('Para registrar a promessa, informe a data no painel do cliente.'); open(cnpj); return }
    mover.mutate({ cnpj, status: status as StatusTrabalho })
  }

  const exportar = () => exportarXlsx('profin-pipeline-cobranca', filtrados, [
    { titulo: 'Cliente', valor: (c) => c.nome, largura: 34 },
    { titulo: 'CNPJ', valor: (c) => c.cnpj },
    { titulo: 'Carteira', valor: (c) => c.carteira },
    { titulo: 'Etapa da régua', valor: (c) => c.etapa_nome, largura: 24 },
    { titulo: 'Maior atraso (dias)', valor: (c) => c.maior_atraso },
    { titulo: 'NFs vencidas', valor: (c) => c.qtd_vencidos },
    { titulo: 'Valor vencido', valor: (c) => c.valor_vencido },
    { titulo: 'Total atualizado', valor: (c) => c.total_atualizado },
    { titulo: 'Risco', valor: (c) => c.faixa_risco ?? 'Sem score' },
    { titulo: 'Andamento', valor: (c) => STATUS_LABEL[c.status_trabalho], largura: 22 },
    { titulo: 'Responsável', valor: (c) => c.responsavel_nome ?? '' },
    { titulo: 'Próximo contato', valor: (c) => c.proximo_contato ?? '' },
    { titulo: 'Ação do dia', valor: (c) => c.motivo_acao_hoje ?? '' },
    { titulo: 'Notas fiscais', valor: (c) => (c.notas ?? []).join(', '), largura: 40 },
  ], 'Pipeline')

  if (isLoading) return <Spinner />
  if (error) return <ErrorState error={error} retry={() => void refetch()} />

  const toggle = (r: Rapido) => setRapido((v) => (v === r ? null : r))
  const filtrosAtivos = !!(busca || risco || carteira || resp || rapido)

  return (
    <div>
      <PageHeader
        title="Pipeline de cobrança"
        subtitle={<>Cada cartão é um cliente com notas vencidas. A etapa da régua avança sozinha conforme os dias de atraso. <LinkInterno to="/renovacoes">Renovações de contrato</LinkInterno></>}
        actions={<>
          {visao === 'churn' && <Button variant="primary" onClick={() => setRelatorio(true)}><FileText className="size-4" aria-hidden />Relatório semanal de churn</Button>}
          <Button onClick={() => void exportar()}><Download className="size-4" aria-hidden />Exportar Excel</Button>
        </>}
      />

      <div className="mb-3 grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-5">
        <Stat label="Em cobrança" value={brlCompact(resumo.valor)} sub={`${int(todos.length)} clientes · atualizado ${brlCompact(resumo.valorAtualizado)}`} />
        <Stat label="Fila de hoje" value={int(resumo.hoje)} sub="precisam de ação agora" tone={resumo.hoje ? 'warn' : undefined} onClick={() => toggle('hoje')} active={rapido === 'hoje'} />
        <Stat label="Promessas vencidas" value={int(resumo.promessaVencida)} sub="cobrar o combinado" tone={resumo.promessaVencida ? 'danger' : undefined} onClick={() => toggle('promessa_vencida')} active={rapido === 'promessa_vencida'} />
        <Stat label="Sem contato" value={int(resumo.semContato)} sub="nenhum registro ainda" onClick={() => toggle('sem_contato')} active={rapido === 'sem_contato'} />
        <Stat label="Bloqueio previsto" value={int(resumo.bloqueio)} sub="títulos em aberto acima do limite" onClick={() => toggle('bloqueio')} active={rapido === 'bloqueio'} />
      </div>
      <Recolhivel titulo="Mais indicadores" resumo="aguardando retorno · risco de churn · SLA de pagamento" className="mb-4">
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
        <Stat label="Aguardando retorno" value={int(resumo.aguardando)} sub={resumo.aguardando ? `${brlCompact(resumo.aguardandoValor)} · mais antigo há ${resumo.aguardandoMaisAntigo}d` : 'nenhum em “Em contato”'} onClick={() => toggle('aguardando')} active={rapido === 'aguardando'} />
        <Stat label="Risco de churn" value={int(resumo.churnRisco)} sub={`${limiteChurn}+ faturamentos desde o vencido`} tone={resumo.churnRisco ? 'danger' : undefined} onClick={() => setVisao((v) => (v === 'churn' ? 'regua' : 'churn'))} active={visao === 'churn'} />
        <Stat label="SLA de pagamento" value={sla?.pct_cumprido == null ? '—' : `${Math.round(sla.pct_cumprido * 100)}%`} tone={sla?.vencidos ? 'warn' : undefined} sub={sla ? `${sla.cumpridos} no prazo · ${sla.pagos_com_atraso} com atraso · ${sla.vencidos} vencidos (90 dias)` : 'prazo combinado × pagamento'} />
        </div>
      </Recolhivel>

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Segmented<Visao> ariaLabel="Visão do pipeline" value={visao} onChange={setVisao}
          options={[{ value: 'regua', label: 'Régua (dias de atraso)' }, { value: 'andamento', label: 'Andamento (trabalho)' }, { value: 'churn', label: 'Risco de churn' }]} />
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-2.5 size-4 text-ink-400" aria-hidden />
          <Input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar cliente, CNPJ ou nota fiscal" className="w-72 pl-8" aria-label="Buscar" />
        </div>
        <Select value={risco} onChange={(e) => setRisco(e.target.value)} className="w-40" aria-label="Risco">
          <option value="">Todo risco</option><option>Alto</option><option>Médio</option><option>Baixo</option><option value="sem">Sem score</option>
        </Select>
        <Select value={carteira} onChange={(e) => setCarteira(e.target.value)} className="w-44" aria-label="Carteira">
          <option value="">Toda carteira</option><option>Diamond</option><option>Gold</option><option>Silver</option><option>Bronze</option>
        </Select>
        <Select value={resp} onChange={(e) => setResp(e.target.value)} className="w-56" aria-label="Responsável">
          <option value="">Qualquer responsável</option><option value="meus">Meus casos</option><option value="sem">Sem responsável</option>
        </Select>
        {filtrosAtivos && <Button variant="ghost" size="sm" onClick={() => { setBusca(''); setRisco(''); setCarteira(''); setResp(''); setRapido(null) }}>Limpar filtros</Button>}
        <span className="ml-auto text-[13px] text-ink-500">{int(filtrados.length)} de {int(todos.length)} clientes</span>
      </div>

      <div className="scroll-thin -mx-1 flex gap-3 overflow-x-auto px-1 pb-3">
        {colunas.map((col) => {
          const soma = col.itens.reduce((s, c) => s + c.valor_vencido, 0)
          const somaAtualizada = col.itens.reduce((s, c) => s + c.total_atualizado, 0)
          const ativo = alvo === col.id && arrastando
          return (
            <section
              key={col.id}
              aria-label={col.titulo}
              onDragOver={(e) => { if (visao === 'andamento' && arrastando) { e.preventDefault(); setAlvo(col.id) } }}
              onDragLeave={() => setAlvo((a) => (a === col.id ? null : a))}
              onDrop={(e) => { e.preventDefault(); soltar(col.id) }}
              className={cn('flex w-[286px] shrink-0 flex-col rounded-2xl border bg-brand-25', ativo ? 'border-brand-600 bg-brand-100' : 'border-ink-100')}
            >
              <header className="px-3 pb-2 pt-3">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="flex items-center gap-1.5 font-display text-[14px] font-medium">
                    {col.cor && <span className="size-2 rounded-full" style={{ background: col.cor }} aria-hidden />}
                    {col.titulo}
                  </h2>
                  <span className="tabular rounded-md bg-white px-1.5 text-[12px] font-semibold text-ink-600">{col.itens.length}</span>
                </div>
                <div className="tabular mt-0.5 text-[12px] text-ink-500">{col.sub ? `${col.sub} · ` : ''}{brl(soma)}<span className="text-ink-400" title="Com multa, juros, custas e honorários"> · atualizado {brl(somaAtualizada)}</span></div>
              </header>
              <div className="scroll-thin flex max-h-[max(26rem,calc(100vh-420px))] min-h-24 flex-col gap-2 overflow-y-auto px-2 pb-2">
                {col.itens.length === 0 && <p className="px-2 py-6 text-center text-[13px] text-ink-400">Nenhum cliente</p>}
                {col.itens.map((c) => (
                  <PipelineCard
                    key={c.cnpj}
                    c={c}
                    churn={visao === 'churn' ? churnPorCnpj.get(c.cnpj) : undefined}
                    onChurn={visao === 'churn' ? () => setEditandoChurn(c.cnpj) : undefined}
                    mostrarEtapa={visao === 'andamento'}
                    draggable={visao === 'andamento' && can('cobrar')}
                    onOpen={() => open(c.cnpj)}
                    onDragStart={(e) => { e.dataTransfer.setData('text/plain', c.cnpj); e.dataTransfer.effectAllowed = 'move'; setArrastando(c.cnpj) }}
                    onDragEnd={() => { setArrastando(null); setAlvo(null) }}
                  />
                ))}
              </div>
            </section>
          )
        })}
      </div>

      {visao === 'churn' && (
        <Card className="mt-2 px-5 py-4 text-[13px] text-ink-700">
          <h2 className="mb-1 flex items-center gap-2 font-display text-[15px] font-medium text-ink-900"><UserMinus className="size-4 text-danger-700" aria-hidden />Como o risco de churn por inadimplência é calculado</h2>
          <ul className="list-disc space-y-1 pl-5">
            <li>Entra em <b>risco</b> o cliente com contrato ativo, ao menos 1 título vencido e <b>{limiteChurn} faturamentos</b> desde o faturamento do título vencido mais antigo (o vencido e os seguintes).</li>
            <li>Se a inadimplência não for resolvida, o <b>próximo mês é churn</b>: o acesso é bloqueado antes do faturamento do mês seguinte e a Retenção tem o mês para negociar.</li>
            <li>Para o Financeiro o churn é contabilizado no <b>mês anterior à suspensão</b> (churn de abril entra como março).</li>
            <li>Acordo de pagamento registrado vira <b>reversão de churn</b>. Contrato suspenso/cancelado com título vencido entra em <b>A avaliar</b>; se o cliente pediu cancelamento e está com a Retenção, marque <b>Em retenção</b> em “Editar”.</li>
            <li>A <b>previsão de churn</b> é o mês da suspensão: a regra sugere (risco = mês seguinte; observação = daqui a dois meses) e a equipe pode ajustar em “Editar”.</li>
            <li><b>Churn confirmado é sempre manual</b>: cada caso é avaliado separadamente e confirmado pelo Financeiro, com justificativa (cartório e assessoria; reativação só após regularizar todos os débitos).</li>
            <li>As regras de churn são padrão e não devem ser flexibilizadas sem aprovação da Diretoria.</li>
          </ul>
        </Card>
      )}

      {visao === 'andamento' && can('cobrar') && <p className="mt-1 text-[12px] text-ink-500">Arraste um cartão entre as colunas para atualizar o andamento. Para “Promessa de pagamento”, a data é informada no painel do cliente.</p>}

      {emRJ.length > 0 && (
        <Card className="mt-6">
          <div className="flex items-center gap-2 border-b border-ink-100 px-5 py-3">
            <Gavel className="size-4 text-ink-600" aria-hidden />
            <h2 className="text-[15px] font-medium">Recuperação judicial — cobrança bloqueada ({emRJ.length})</h2>
          </div>
          <ul className="divide-y divide-ink-100">
            {emRJ.map((c) => (
              <li key={c.cnpj}>
                <button onClick={() => open(c.cnpj)} className="flex w-full items-center justify-between gap-3 px-5 py-2.5 text-left hover:bg-ink-100">
                  <span className="font-medium">{c.nome}</span>
                  <span className="tabular text-[13px] text-ink-600">{c.qtd_vencidos} NF · {c.maior_atraso}d · {brl(c.valor_vencido)} <span className="text-ink-400">(atualizado {brl(c.total_atualizado)})</span></span>
                </button>
              </li>
            ))}
          </ul>
        </Card>
      )}
      {editandoChurn && churnPorCnpj.get(editandoChurn) && todos.find((c) => c.cnpj === editandoChurn) && (
        <ChurnModal c={todos.find((c) => c.cnpj === editandoChurn) as PipelineCliente} churn={churnPorCnpj.get(editandoChurn) as ChurnRisco} onClose={() => setEditandoChurn(null)} />
      )}
      {relatorio && <RelatorioChurnModal churn={churnQ.data ?? []} pipeline={todos} onClose={() => setRelatorio(false)} />}
    </div>
  )
}
