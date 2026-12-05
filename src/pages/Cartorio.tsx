import { useMemo, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, Download, Pencil, Plus, Search, Trash2 } from 'lucide-react'
import { LinkInterno } from '@/components/links'
import { rotaContrato, rotaNotasFiscais } from '@/lib/rotas'
import { useAuth } from '@/auth/AuthProvider'
import { atualizarCartorio, enviarParaCartorio, removerDoCartorio } from '@/data/api'
import { useCartorio, useTitulosVencidos } from '@/data/queries'
import { useSituacaoContrato } from '@/data/contratosCad'
import { ContratoBadge } from '@/components/badges'
import type { CartorioLinha } from '@/data/types'
import { Badge, Button, Card, Empty, ErrorState, Field, Input, Modal, PageHeader, Select, Spinner, Stat, Textarea, td, th, type Tone } from '@/components/ui'
import { useToast } from '@/components/Toast'
import { useClienteDrawer } from '@/features/cliente/ClienteDrawer'
import { brl, cn, dateBR, int, MESES, todayISO } from '@/lib/format'
import { exportarXlsx } from '@/lib/exportXlsx'
import { useCartorioTotais } from '@/data/totais'
import { useSearchParams } from 'react-router-dom'
import { invalidarCobranca } from '@/data/invalidar'
import { rotuloNota, semNotaFiscal } from '@/lib/notaFiscal'

const ACAO_LABEL = {
  emitir_carta: { curto: 'Emitir carta', dica: 'Protestado e já pago: emitir a carta de anuência para o cartório baixar o protesto.' },
  confirmar_cancelamento: { curto: 'Confirmar cancelamento', dica: 'Pago antes do protesto ser registrado: confirmar no cartório que o protesto foi cancelado.' },
} as const

const SITUACAO_GRUPO: Record<CartorioLinha['situacao_grupo'], { label: string; tom: Tone }> = {
  perda: { label: 'Perda', tom: 'danger' }, cancelado: { label: 'Cancelado', tom: 'neutral' }, pago: { label: 'Pago', tom: 'ok' },
  parcial: { label: 'Recebido parcialmente', tom: 'warn' }, atrasado: { label: 'Atrasado', tom: 'warn' }, a_vencer: { label: 'A vencer', tom: 'brand' }, outro: { label: 'Outro', tom: 'neutral' },
}

// “Aguardando” = o cartório ainda não registrou protesto/sustação E o título continua em aberto. Pago, perda e cancelado não aguardam nada (pago sem protesto aparece em “Confirmar cancelamento”).
const aguardandoCartorio = (l: CartorioLinha) => l.protestado_sustado === null && !['pago', 'perda', 'cancelado'].includes(l.situacao_grupo)

const mesCurto = (iso: string | null) => (iso ? `${MESES[Number(iso.slice(5, 7)) - 1]}/${iso.slice(2, 4)}` : '')

export default function Cartorio() {
  const { data, isLoading, error, refetch } = useCartorio()
  const { can } = useAuth()
  const { open } = useClienteDrawer()
  const [editando, setEditando] = useState<CartorioLinha | null>(null)
  const [enviando, setEnviando] = useState(false)
  const [params] = useSearchParams()
  const [busca, setBusca] = useState(() => params.get('busca') ?? '') // /cartorio?busca=NF (vindo de Notas fiscais)
  const [protesto, setProtesto] = useState('')
  const [situacao, setSituacao] = useState('')
  const [carta, setCarta] = useState('')
  const [acao, setAcao] = useState('')
  const [contratoSit, setContratoSit] = useState('')
  const situacaoDe = useSituacaoContrato()
  // situação do contrato da NF (Ativo/Suspenso/Cancelado), lida do cadastro de contratos; sem contrato ou fora do cadastro = 'Sem contrato'
  const sitDe = (l: CartorioLinha) => situacaoDe.de(l.numero_contrato, l.cnpj)

  const linhas = useMemo(() => {
    const q = busca.trim().toLowerCase()
    return (data ?? []).filter((l) => {
      if (q && !(l.cliente ?? '').toLowerCase().includes(q) && !l.nota_fiscal.toLowerCase().includes(q) && !(l.numero_contrato ?? '').toLowerCase().includes(q)) return false
      if (protesto && (protesto === 'aguardando' ? !aguardandoCartorio(l) : l.protestado_sustado !== protesto)) return false
      if (situacao && l.situacao_grupo !== situacao) return false
      if (carta && l.carta_situacao !== carta) return false
      if (acao && (acao === 'qualquer' ? !l.acao : l.acao !== acao)) return false
      if (contratoSit && (contratoSit === 'sem' ? sitDe(l).situacao !== null : sitDe(l).situacao !== contratoSit)) return false
      return true
    })
  }, [data, busca, protesto, situacao, carta, acao])

  const tot = useCartorioTotais().data // totais vêm do banco (vw_cartorio_totais)
  const k = {
    enviados: tot?.enviados ?? 0, protestados: tot?.protestados ?? 0, sustados: tot?.sustados ?? 0, valor: tot?.valor_em_aberto ?? 0,
    emitir: tot?.emitir_carta ?? 0, confirmar: tot?.confirmar_cancelamento ?? 0, perdas: tot?.perdas ?? 0, perdasValor: tot?.perdas_valor ?? 0,
  }

  if (isLoading) return <Spinner />
  if (error) return <ErrorState error={error} retry={() => void refetch()} />

  const so = (a: string) => { setAcao((v) => (v === a ? '' : a)); setCarta(''); setSituacao(''); setProtesto('') }
  const soPerda = () => { setCarta((v) => (v === 'perda' ? '' : 'perda')); setAcao(''); setSituacao(''); setProtesto('') }
  const filtrosAtivos = !!(busca || protesto || situacao || carta || acao || contratoSit)

  return (
    <div>
      <PageHeader title="Cartório" subtitle="Registro manual: acompanhe o protesto, emita a carta de anuência de quem já pagou e confira a sustação. Perdas contabilizadas ficam à parte."
        actions={
          <>
            {can('cartorio') && <Button variant="primary" onClick={() => setEnviando(true)}><Plus className="size-4" aria-hidden />Enviar nota a cartório</Button>}
            <Button onClick={() => void exportarXlsx('profin-cartorio', linhas, COLUNAS, 'Cartório')}><Download className="size-4" aria-hidden />Exportar</Button>
          </>
        } />

      <div className="mb-3 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Enviados" value={int(k.enviados)} />
        <Stat label="Protestados" value={int(k.protestados)} onClick={() => { setProtesto((v) => (v === 'protestado' ? '' : 'protestado')); setAcao('') }} active={protesto === 'protestado'} />
        <Stat label="Sustados" value={int(k.sustados)} onClick={() => { setProtesto((v) => (v === 'sustado' ? '' : 'sustado')); setAcao('') }} active={protesto === 'sustado'} />
        <Stat label="Saldo em cartório" value={brl(k.valor)} tone="danger" sub="em aberto, sem perdas" />
      </div>
      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-3">
        <Stat label="Emitir carta de anuência" value={int(k.emitir)} tone={k.emitir ? 'warn' : undefined} sub="protestados e já pagos" onClick={() => so('emitir_carta')} active={acao === 'emitir_carta'} />
        <Stat label="Confirmar cancelamento" value={int(k.confirmar)} tone={k.confirmar ? 'warn' : undefined} sub="pagos antes do protesto" onClick={() => so('confirmar_cancelamento')} active={acao === 'confirmar_cancelamento'} />
        <Stat label="Lançados como perda" value={int(k.perdas)} sub={`${brl(k.perdasValor)} · sem carta`} tone={k.perdas ? 'danger' : undefined} onClick={soPerda} active={carta === 'perda'} />
      </div>

      <div className="mb-3 flex flex-wrap items-center gap-2">
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-2.5 size-4 text-ink-400" aria-hidden />
          <Input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Cliente, NF ou contrato" className="w-56 pl-8" aria-label="Buscar" />
        </div>
        <Select value={protesto} onChange={(e) => setProtesto(e.target.value)} className="w-44" aria-label="Protesto">
          <option value="">Todo protesto</option><option value="aguardando">Aguardando</option><option value="protestado">Protestado</option><option value="sustado">Sustado</option>
        </Select>
        <Select value={situacao} onChange={(e) => setSituacao(e.target.value)} className="w-52" aria-label="Situação do título">
          <option value="">Toda situação do título</option><option value="pago">Pago</option><option value="atrasado">Atrasado</option><option value="a_vencer">A vencer</option>
          <option value="parcial">Recebido parcialmente</option><option value="perda">Perda</option><option value="cancelado">Cancelado</option>
        </Select>
        <Select value={carta} onChange={(e) => setCarta(e.target.value)} className="w-52" aria-label="Carta de anuência">
          <option value="">Toda carta</option><option value="pendente">Pendente (pago e protestado)</option><option value="emitida">Emitida</option>
          <option value="sustado">Protesto sustado</option><option value="perda">Perda</option><option value="sem_carta">Sem carta</option>
        </Select>
        <Select value={acao} onChange={(e) => setAcao(e.target.value)} className="w-52" aria-label="Ação necessária">
          <option value="">Qualquer ação</option><option value="qualquer">Com ação pendente</option>
          <option value="emitir_carta">Emitir carta</option><option value="confirmar_cancelamento">Confirmar cancelamento</option>
        </Select>
        {situacaoDe.erro && <span role="alert" className="text-[12px] text-danger-700">Não foi possível carregar a situação dos contratos: {situacaoDe.erro instanceof Error ? situacaoDe.erro.message : 'erro desconhecido'}</span>}
        <Select value={contratoSit} onChange={(e) => setContratoSit(e.target.value)} className="w-48" aria-label="Situação do contrato">
          <option value="">Todo contrato</option><option value="Ativo">Contrato ativo</option><option value="Suspenso">Contrato suspenso</option><option value="Cancelado">Contrato cancelado</option><option value="sem">Sem contrato no cadastro</option>
        </Select>
        {filtrosAtivos && <Button variant="ghost" size="sm" onClick={() => { setBusca(''); setProtesto(''); setSituacao(''); setCarta(''); setAcao(''); setContratoSit('') }}>Limpar filtros</Button>}
        <span className="ml-auto text-[13px] text-ink-500">{int(linhas.length)} de {int(data?.length)} notas</span>
      </div>

      <Card className="overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-[13px]">
            <thead><tr className="border-b border-ink-100 bg-brand-25">
              <th className={th}>Cliente</th><th className={th}>Contrato</th><th className={th}>NF</th><th className={th}>Enviado em</th><th className={th}>Vencimento</th><th className={cn(th, 'text-right')}>Saldo</th>
              <th className={th}>Protesto</th><th className={th}>Situação do título</th><th className={th}>Carta / ação</th>{can('cartorio') && <th className={th} />}
            </tr></thead>
            <tbody>
              {linhas.map((l) => (
                <tr key={l.nota_fiscal} className={cn('border-b border-ink-100 last:border-0 hover:bg-brand-25', l.acao && 'bg-orange-50/60')}>
                  <td className={td}>{l.cnpj ? <button onClick={() => open(l.cnpj as string)} className="text-left font-medium hover:text-brand-700 hover:underline">{l.cliente}</button> : <span className="font-medium" title="Título não encontrado no Contas a Receber importado: dados vindos da planilha de cartório">{l.cliente ?? '—'}</span>}</td>
                  <td className={td}><div className="flex flex-wrap items-center gap-1.5">{l.numero_contrato && <LinkInterno to={rotaContrato(l.numero_contrato)} seta={false} className="tabular">{l.numero_contrato}</LinkInterno>}{sitDe(l).carregando ? <span className="text-ink-400" aria-label="Carregando a situação do contrato">…</span> : sitDe(l).situacao ? <span title={sitDe(l).origem === 'cliente' ? `Nota sem contrato no cadastro: situação dos ${sitDe(l).qtd} contrato(s) do cliente` : undefined} className="inline-flex items-center gap-1"><ContratoBadge situacao={sitDe(l).situacao} />{sitDe(l).origem === 'cliente' && <span className="text-[11px] font-normal text-ink-500">do cliente</span>}</span> : <Badge tone="neutral" title="Nem o contrato nem o cliente foram encontrados no cadastro de contratos (a nota veio da planilha do cartório)">Sem contrato</Badge>}</div></td>
                  <td className={cn(td, 'tabular')}>{rotuloNota(l.nota_fiscal)}<div><LinkInterno to={rotaNotasFiscais(l.nota_fiscal)} seta={false}>ver em Notas fiscais</LinkInterno></div></td>
                  <td className={cn(td, 'tabular')}>{dateBR(l.data_envio)}</td>
                  <td className={cn(td, 'tabular')}>{dateBR(l.vencimento)}</td>
                  <td className={cn(td, 'tabular text-right')}>{l.valor_a_receber != null ? brl(l.valor_a_receber) : '—'}</td>
                  <td className={td}>{l.protestado_sustado ? <Badge tone={l.protestado_sustado === 'protestado' ? 'danger' : 'neutral'}>{l.protestado_sustado === 'protestado' ? 'Protestado' : 'Sustado'}{l.data_protesto ? ` · ${dateBR(l.data_protesto)}` : ''}</Badge> : aguardandoCartorio(l) ? <span className="text-ink-400">Aguardando</span> : <span className="text-ink-300">—</span>}</td>
                  <td className={td}>
                    <Badge tone={SITUACAO_GRUPO[l.situacao_grupo].tom} title={l.situacao_titulo ?? undefined}>{SITUACAO_GRUPO[l.situacao_grupo].label}{l.situacao_grupo === 'perda' && l.perda_mes ? ` · ${mesCurto(l.perda_mes)}` : ''}</Badge>
                    {l.situacao_grupo === 'perda' && l.perda_valor != null && <div className="tabular mt-0.5 text-[12px] text-ink-500">{brl(l.perda_valor)}</div>}
                    {l.enviado_assessoria && <Badge tone="brand" className="ml-1">Assessoria</Badge>}
                  </td>
                  <td className={td}>
                    <div className="flex flex-wrap items-center gap-1">
                      {l.carta_situacao === 'emitida' && <Badge tone="ok">Carta emitida</Badge>}
                      {l.carta_situacao === 'sustado' && <Badge tone="neutral">Protesto sustado</Badge>}
                      {l.carta_situacao === 'perda' && <Badge tone="danger" title="Lançado como perda: não é pagamento e não gera carta de anuência">Perda · sem carta</Badge>}
                      {l.carta_situacao === 'sem_carta' && <span className="text-ink-400">—</span>}
                      {l.acao && <Badge tone="warn" title={ACAO_LABEL[l.acao].dica}><AlertTriangle className="size-3" aria-hidden />{ACAO_LABEL[l.acao].curto}</Badge>}
                    </div>
                  </td>
                  {can('cartorio') && <td className={cn(td, 'text-right')}><Button size="sm" variant="ghost" onClick={() => setEditando(l)} aria-label={`Atualizar ${l.nota_fiscal}`}><Pencil className="size-4" aria-hidden />Atualizar</Button></td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {linhas.length === 0 && <Empty title="Nenhum título em cartório neste filtro">O cartório é registrado manualmente: use “Enviar nota a cartório” e depois atualize o protesto e a carta de anuência.</Empty>}
      </Card>
      {editando && <EditarModal l={editando} onClose={() => setEditando(null)} />}
      {enviando && <EnviarModal onClose={() => setEnviando(false)} />}
    </div>
  )
}

function EnviarModal({ onClose }: { onClose: () => void }) {
  const { data: vencidas } = useTitulosVencidos()
  const qc = useQueryClient()
  const toast = useToast()
  const [busca, setBusca] = useState('')
  const [sel, setSel] = useState<string[]>([])
  const [data, setData] = useState(todayISO())

  const candidatas = useMemo(() => {
    const q = busca.trim().toLowerCase()
    return (vencidas ?? [])
      .filter((t) => t.nota_fiscal && !t.em_cartorio && !t.recuperacao_judicial)
      .filter((t) => !q || t.cliente.toLowerCase().includes(q) || (t.nota_fiscal ?? '').toLowerCase().includes(q))
      .slice(0, 60)
  }, [vencidas, busca])

  const mut = useMutation({
    mutationFn: () => enviarParaCartorio(sel, data),
    onSuccess: () => { void invalidarCobranca(qc); toast(`${sel.length} nota(s) registrada(s) no cartório`); onClose() },
    onError: (e) => toast(e instanceof Error ? e.message : 'Falha ao registrar', 'error'),
  })

  return (
    <Modal open onClose={onClose} title="Enviar notas a cartório"
      footer={<><Button onClick={onClose}>Cancelar</Button><Button variant="primary" disabled={!sel.length} loading={mut.isPending} onClick={() => mut.mutate()}>Registrar {sel.length || ''} envio(s)</Button></>}>
      <p className="mb-3 text-[13px] text-ink-600">Selecione as notas vencidas que foram encaminhadas. As custas de cartório passam a compor o total atualizado e o cliente entra na faixa de risco Alto.</p>
      <div className="mb-3 grid grid-cols-[1fr_9rem] gap-2">
        <div className="relative"><Search className="pointer-events-none absolute left-2.5 top-2.5 size-4 text-ink-400" aria-hidden /><Input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Cliente ou nº da NF" className="pl-8" aria-label="Buscar nota" /></div>
        <Input type="date" value={data} max={todayISO()} onChange={(e) => setData(e.target.value)} aria-label="Data do envio" />
      </div>
      <ul className="scroll-thin max-h-72 divide-y divide-ink-100 overflow-y-auto rounded-lg border border-ink-100">
        {candidatas.map((t) => (
          <li key={t.id_omie}>
            <label className="flex cursor-pointer items-center gap-3 px-3 py-2 hover:bg-brand-25">
              <input type="checkbox" className="size-4 accent-brand-600" checked={sel.includes(t.nota_fiscal as string)}
                onChange={(e) => setSel((s) => (e.target.checked ? [...s, t.nota_fiscal as string] : s.filter((x) => x !== t.nota_fiscal)))} />
              <span className="min-w-0 flex-1"><span className="block truncate text-[13px] font-medium">{t.cliente}</span><span className="text-[12px] text-ink-500">{semNotaFiscal(t.nota_fiscal) ? '' : 'NF '}{rotuloNota(t.nota_fiscal)} · venceu {dateBR(t.vencimento)}</span></span>
              <span className="tabular text-right text-[13px]"><b>{brl(t.valor_a_receber)}</b><span className="block text-[12px] text-ink-500">{t.dias_vencidos}d</span></span>
            </label>
          </li>
        ))}
        {candidatas.length === 0 && <li className="px-3 py-8 text-center text-[13px] text-ink-500">Nenhuma nota vencida disponível para este filtro.</li>}
      </ul>
    </Modal>
  )
}

function EditarModal({ l, onClose }: { l: CartorioLinha; onClose: () => void }) {
  const qc = useQueryClient()
  const toast = useToast()
  const [envio, setEnvio] = useState(l.data_envio ?? '')
  const [aceito, setAceito] = useState(l.aceito == null ? '' : l.aceito ? 'sim' : 'nao')
  const [protesto, setProtesto] = useState(l.protestado_sustado ?? '')
  const [dataProtesto, setDataProtesto] = useState(l.data_protesto ?? '')
  const [valorProtesto, setValorProtesto] = useState(l.valor_protesto != null ? String(l.valor_protesto) : '')
  const [carta, setCarta] = useState(l.carta_anuencia)
  const [assessoria, setAssessoria] = useState(l.enviado_assessoria)
  const [perda, setPerda] = useState(l.perda)
  const [perdaMes, setPerdaMes] = useState(l.perda_mes ? l.perda_mes.slice(0, 7) : '')
  const [perdaValor, setPerdaValor] = useState(l.perda_valor != null && l.perda ? String(l.perda_valor) : '')
  const [obs, setObs] = useState(l.observacao ?? '')
  const [confirmaRemover, setConfirmaRemover] = useState(false)

  const done = (msg: string) => { void invalidarCobranca(qc); toast(msg); onClose() }
  const fail = (e: unknown) => toast(e instanceof Error ? e.message : 'Falha ao salvar', 'error')
  const salvar = useMutation({
    mutationFn: () => atualizarCartorio(l.nota_fiscal, {
      data_envio: envio || null, aceito: aceito === '' ? null : aceito === 'sim',
      protestado_sustado: (protesto || null) as CartorioLinha['protestado_sustado'], data_protesto: dataProtesto || null,
      valor_protesto: valorProtesto ? Number(valorProtesto.replace(',', '.')) : null,
      carta_anuencia: carta, enviado_assessoria: assessoria, observacao: obs || null,
      perda, perda_mes: perda && perdaMes ? `${perdaMes}-01` : null, perda_valor: perda && perdaValor ? Number(perdaValor.replace(',', '.')) : null,
    }),
    onSuccess: () => done('Cartório atualizado'),
    onError: fail,
  })
  const remover = useMutation({ mutationFn: () => removerDoCartorio(l.nota_fiscal), onSuccess: () => done('Nota removida do cartório'), onError: fail })

  return (
    <Modal open onClose={onClose} title={`${semNotaFiscal(l.nota_fiscal) ? '' : 'NF '}${rotuloNota(l.nota_fiscal)}${l.cliente ? ' · ' + l.cliente : ''}`}
      footer={confirmaRemover
        ? <><span className="mr-auto self-center text-[13px] text-danger-700">Remover este envio?</span><Button variant="danger" loading={remover.isPending} onClick={() => remover.mutate()}>Sim, remover</Button><Button onClick={() => setConfirmaRemover(false)}>Não</Button></>
        : <><Button variant="ghost" className="mr-auto" onClick={() => setConfirmaRemover(true)}><Trash2 className="size-4" aria-hidden />Remover do cartório</Button><Button onClick={onClose}>Cancelar</Button><Button variant="primary" loading={salvar.isPending} onClick={() => salvar.mutate()}>Salvar</Button></>}>
      <div className="space-y-4">
        <fieldset className="space-y-3">
          <legend className="mb-1 text-[12px] font-semibold uppercase tracking-wide text-ink-500">1 · Envio</legend>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Enviado em"><Input type="date" value={envio} onChange={(e) => setEnvio(e.target.value)} /></Field>
            <Field label="Aceito pelo cartório?"><Select value={aceito} onChange={(e) => setAceito(e.target.value)}><option value="">Aguardando</option><option value="sim">Sim</option><option value="nao">Não</option></Select></Field>
          </div>
        </fieldset>
        <fieldset className="space-y-3">
          <legend className="mb-1 text-[12px] font-semibold uppercase tracking-wide text-ink-500">2 · Protesto</legend>
          <div className="grid grid-cols-3 gap-3">
            <Field label="Situação"><Select value={protesto} onChange={(e) => setProtesto(e.target.value as 'protestado' | 'sustado' | '')}><option value="">Aguardando</option><option value="protestado">Protestado</option><option value="sustado">Sustado</option></Select></Field>
            <Field label="Data"><Input type="date" value={dataProtesto} onChange={(e) => setDataProtesto(e.target.value)} /></Field>
            <Field label="Valor (R$)"><Input inputMode="decimal" value={valorProtesto} onChange={(e) => setValorProtesto(e.target.value)} /></Field>
          </div>
        </fieldset>
        <fieldset className="space-y-2">
          <legend className="mb-1 text-[12px] font-semibold uppercase tracking-wide text-ink-500">3 · Baixa e assessoria</legend>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="size-4 accent-brand-600" checked={carta} onChange={(e) => setCarta(e.target.checked)} />Carta de anuência emitida <span className="text-ink-500">(após o pagamento)</span></label>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="size-4 accent-brand-600" checked={assessoria} onChange={(e) => setAssessoria(e.target.checked)} />Enviado à assessoria de cobrança <span className="text-ink-500">(honorários de 10%)</span></label>
        </fieldset>
        <fieldset className="space-y-2">
          <legend className="mb-1 text-[12px] font-semibold uppercase tracking-wide text-ink-500">4 · Perda contabilizada</legend>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="size-4 accent-brand-600" checked={perda} onChange={(e) => setPerda(e.target.checked)} />Lançado como perda <span className="text-ink-500">(não é pagamento e não gera carta de anuência)</span></label>
          {l.lancado_perda && !l.perda && <p className="text-[12px] text-ink-500">Já conta como perda pela conta “Inadimplência - Perdas” do Omie.</p>}
          {perda && (
            <div className="grid grid-cols-2 gap-3">
              <Field label="Mês da baixa contábil"><Input type="month" value={perdaMes} onChange={(e) => setPerdaMes(e.target.value)} /></Field>
              <Field label="Valor reconhecido (R$)"><Input inputMode="decimal" value={perdaValor} onChange={(e) => setPerdaValor(e.target.value)} /></Field>
            </div>
          )}
        </fieldset>
        <Field label="Observação"><Textarea value={obs} onChange={(e) => setObs(e.target.value)} /></Field>
      </div>
    </Modal>
  )
}

const COLUNAS = [
  { titulo: 'Cliente', valor: (l: CartorioLinha) => l.cliente, largura: 34 },
  { titulo: 'Nota fiscal', valor: (l: CartorioLinha) => rotuloNota(l.nota_fiscal) },
  { titulo: 'Enviado em', valor: (l: CartorioLinha) => l.data_envio },
  { titulo: 'Vencimento', valor: (l: CartorioLinha) => l.vencimento },
  { titulo: 'Saldo', valor: (l: CartorioLinha) => l.valor_a_receber },
  { titulo: 'Protesto', valor: (l: CartorioLinha) => l.protestado_sustado },
  { titulo: 'Data do protesto', valor: (l: CartorioLinha) => l.data_protesto },
  { titulo: 'Situação do título', valor: (l: CartorioLinha) => SITUACAO_GRUPO[l.situacao_grupo].label },
  { titulo: 'Carta de anuência', valor: (l: CartorioLinha) => (l.carta_anuencia ? 'Sim' : 'Não') },
  { titulo: 'Ação necessária', valor: (l: CartorioLinha) => (l.acao ? ACAO_LABEL[l.acao].curto : '') },
  { titulo: 'Lançado como perda', valor: (l: CartorioLinha) => (l.lancado_perda ? 'Sim' : 'Não') },
  { titulo: 'Mês da baixa (perda)', valor: (l: CartorioLinha) => l.perda_mes?.slice(0, 7) },
  { titulo: 'Valor da perda', valor: (l: CartorioLinha) => l.perda_valor },
  { titulo: 'Assessoria', valor: (l: CartorioLinha) => (l.enviado_assessoria ? 'Sim' : 'Não') },
  { titulo: 'Observação', valor: (l: CartorioLinha) => l.observacao, largura: 40 },
]
