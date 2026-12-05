import { useMemo, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, ArrowDown, ArrowUp, Briefcase, Download, Landmark, Search } from 'lucide-react'
import { useSearchParams } from 'react-router-dom'
import { LinkInterno } from '@/components/links'
import { rotaCartorio, rotaContrato } from '@/lib/rotas'
import { useAuth } from '@/auth/AuthProvider'
import { useSituacaoContrato } from '@/data/contratosCad'
import { ContratoBadge } from '@/components/badges'
import { enviarParaAssessoria, enviarParaCartorio, type ResultadoAssessoria } from '@/data/api'
import { useParametros, useRegua, useTitulosVencidos } from '@/data/queries'
import type { TituloVencido } from '@/data/types'
import type { SituacaoDoContrato } from '@/data/contratosCad'
import { Badge, Button, Card, Empty, ErrorState, Input, PageHeader, Select, Spinner, Stat, td, th } from '@/components/ui'
import { useToast } from '@/components/Toast'
import { useClienteDrawer } from '@/features/cliente/ClienteDrawer'
import { brl, cn, dateBR, int } from '@/lib/format'
import { exportarXlsx } from '@/lib/exportXlsx'
import { invalidarCobranca } from '@/data/invalidar'
import { rotuloNota, semNotaFiscal } from '@/lib/notaFiscal'

type Chave = 'cliente' | 'nota_fiscal' | 'vencimento' | 'dias_vencidos' | 'valor_a_receber' | 'total_atualizado'
const PAGINA = 100

export default function NotasFiscais() {
  const { data, isLoading, error, refetch } = useTitulosVencidos()
  const { data: regua } = useRegua()
  const { data: params } = useParametros()
  const diasAlerta = Math.round(Number((params ?? []).find((p) => p.chave === 'nota_alerta_cartorio_dias')?.valor ?? 15))
  const { can } = useAuth()
  const { open } = useClienteDrawer()
  const qc = useQueryClient()
  const toast = useToast()

  const [urlParams] = useSearchParams()
  const [busca, setBusca] = useState(() => urlParams.get('busca') ?? '') // /notas-fiscais?busca=NF (vindo do Cartório)
  const [etapa, setEtapa] = useState('')
  const [cartorio, setCartorio] = useState('')
  const [contratoSit, setContratoSit] = useState('')
  const situacaoDe = useSituacaoContrato()
  const [ordem, setOrdem] = useState<{ chave: Chave; dir: 'asc' | 'desc' }>({ chave: 'dias_vencidos', dir: 'desc' })
  const [sel, setSel] = useState<string[]>([])
  const [limite, setLimite] = useState(PAGINA)

  const linhas = useMemo(() => {
    const q = busca.trim().toLowerCase()
    const lista = (data ?? []).filter((t) => {
      if (q && !t.cliente.toLowerCase().includes(q) && !(t.nota_fiscal ?? '').toLowerCase().includes(q) && !t.cnpj.includes(q.replace(/\D/g, '') || '§')) return false
      if (etapa && t.etapa_id !== etapa) return false
      if (cartorio === 'sim' && !t.em_cartorio) return false
      if (cartorio === 'nao' && t.em_cartorio) return false
      if (cartorio === 'rj' && !t.recuperacao_judicial) return false
      if (cartorio === 'atencao' && t.sinal !== 'atencao') return false
      if (cartorio === 'aguardando' && t.sinal !== 'cartorio') return false
      if (cartorio === 'assessoria' && t.sinal !== 'assessoria') return false
      if (contratoSit) { const s = situacaoDe.de(t.numero_contrato, t.cnpj).situacao; if (contratoSit === 'sem' ? s !== null : s !== contratoSit) return false }
      return true
    })
    const f = ordem.dir === 'asc' ? 1 : -1
    return lista.sort((a, b) => {
      const x = a[ordem.chave] ?? '', y = b[ordem.chave] ?? ''
      return (x < y ? -1 : x > y ? 1 : 0) * f
    })
  }, [data, busca, etapa, cartorio, ordem, contratoSit, situacaoDe])

  const totais = useMemo(() => ({
    saldo: linhas.reduce((s, t) => s + t.valor_a_receber, 0),
    total: linhas.reduce((s, t) => s + t.total_atualizado, 0),
  }), [linhas])

  // O banco é quem decide a assessoria (só protestadas); aqui a tela só separa a seleção para mostrar os dois botões.
  const porNota = useMemo(() => new Map((data ?? []).filter((t) => t.nota_fiscal).map((t) => [t.nota_fiscal as string, t] as const)), [data])
  const selCartorio = sel.filter((n) => { const t = porNota.get(n); return !!t && paraCartorio(t) })
  const selAssessoria = sel.filter((n) => { const t = porNota.get(n); return !!t && paraAssessoria(t) })

  const assessoriaMut = useMutation({
    mutationFn: () => enviarParaAssessoria(selAssessoria),
    onSuccess: (r: ResultadoAssessoria) => { void invalidarCobranca(qc); toast(textoAssessoria(r), r.enviadas ? 'ok' : 'error'); setSel((s) => s.filter((n) => !selAssessoria.includes(n))) },
    onError: (e) => toast(e instanceof Error ? e.message : 'Falha ao enviar à assessoria', 'error'),
  })

  const cartorioMut = useMutation({
    mutationFn: () => enviarParaCartorio(selCartorio),
    onSuccess: () => { void invalidarCobranca(qc); toast(`${selCartorio.length} nota(s) enviada(s) a cartório`); setSel((s) => s.filter((n) => !selCartorio.includes(n))) },
    onError: (e) => toast(e instanceof Error ? e.message : 'Falha ao enviar a cartório', 'error'),
  })

  if (isLoading) return <Spinner />
  if (error) return <ErrorState error={error} retry={() => void refetch()} />

  const ordenar = (chave: Chave) => setOrdem((o) => ({ chave, dir: o.chave === chave && o.dir === 'desc' ? 'asc' : 'desc' }))
  const Th = ({ chave, children, right }: { chave: Chave; children: string; right?: boolean }) => (
    <th className={cn(th, right && 'text-right')} aria-sort={ordem.chave === chave ? (ordem.dir === 'asc' ? 'ascending' : 'descending') : 'none'}>
      <button onClick={() => ordenar(chave)} className="inline-flex items-center gap-1 uppercase hover:text-ink-900">
        {children}{ordem.chave === chave && (ordem.dir === 'asc' ? <ArrowUp className="size-3" aria-hidden /> : <ArrowDown className="size-3" aria-hidden />)}
      </button>
    </th>
  )

  const elegiveis = linhas.filter((t) => paraCartorio(t) || paraAssessoria(t))
  const todosMarcados = elegiveis.length > 0 && elegiveis.every((t) => sel.includes(t.nota_fiscal as string))

  return (
    <div>
      <PageHeader
        title="Notas fiscais vencidas"
        subtitle="Carteira de inadimplência com multa, juros, custas e honorários calculados pela régua."
        actions={<Button onClick={() => void exportarXlsx('profin-notas-vencidas', linhas, COLUNAS_XLSX, 'Notas vencidas')}><Download className="size-4" aria-hidden />Exportar Excel</Button>}
      />

      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Notas vencidas" value={int(linhas.length)} sub={linhas.length !== (data ?? []).length ? `de ${int((data ?? []).length)} no total` : undefined} />
        <Stat label="Saldo a receber" value={brl(totais.saldo)} />
        <Stat label="Total atualizado" value={brl(totais.total)} sub={`+ ${brl(totais.total - totais.saldo)} de encargos`} tone="danger" />
        <Stat label="Em cartório" value={int(linhas.filter((t) => t.em_cartorio).length)} />
      </div>

      <div className="mb-3 flex flex-wrap items-center gap-2">
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-2.5 size-4 text-ink-400" aria-hidden />
          <Input value={busca} onChange={(e) => { setBusca(e.target.value); setLimite(PAGINA) }} placeholder="Cliente, NF ou CNPJ" className="w-64 pl-8" aria-label="Buscar" />
        </div>
        <Select value={etapa} onChange={(e) => { setEtapa(e.target.value); setLimite(PAGINA) }} className="w-52" aria-label="Etapa da régua">
          <option value="">Todas as etapas</option>
          {(regua ?? []).map((e) => <option key={e.id} value={e.id}>{e.nome}</option>)}
        </Select>
        <Select value={cartorio} onChange={(e) => { setCartorio(e.target.value); setLimite(PAGINA) }} className="w-44" aria-label="Situação">
          <option value="">Todas as situações</option><option value="sim">Em cartório</option><option value="nao">Fora de cartório</option><option value="rj">Recuperação judicial</option>
          <option value="atencao">{diasAlerta}+ dias sem cartório</option><option value="aguardando">Cartório sem protesto</option><option value="assessoria">Com a assessoria</option>
        </Select>
        {situacaoDe.erro && <span role="alert" className="text-[12px] text-danger-700">Não foi possível carregar a situação dos contratos: {situacaoDe.erro instanceof Error ? situacaoDe.erro.message : 'erro desconhecido'}</span>}
        <Select value={contratoSit} onChange={(e) => { setContratoSit(e.target.value); setLimite(PAGINA) }} className="w-48" aria-label="Situação do contrato">
          <option value="">Todo contrato</option><option value="Ativo">Contrato ativo</option><option value="Suspenso">Contrato suspenso</option><option value="Cancelado">Contrato cancelado</option><option value="sem">Sem contrato no cadastro</option>
        </Select>
        {can('cartorio') && (selCartorio.length > 0 || selAssessoria.length > 0) && (
          <div className="ml-auto flex flex-wrap gap-2">
            {selCartorio.length > 0 && <Button variant="primary" loading={cartorioMut.isPending} onClick={() => cartorioMut.mutate()}>
              <Landmark className="size-4" aria-hidden />Enviar {selCartorio.length} a cartório
            </Button>}
            {selAssessoria.length > 0 && <Button variant="primary" loading={assessoriaMut.isPending} onClick={() => assessoriaMut.mutate()} title="Só notas já protestadas. Soma os honorários da assessoria; a marca vale também no Cartório.">
              <Briefcase className="size-4" aria-hidden />Enviar {selAssessoria.length} à assessoria
            </Button>}
          </div>
        )}
      </div>

      <div className="mb-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px] text-ink-600" aria-label="Legenda das cores">
        <span className="inline-flex items-center gap-1.5"><span className="size-3 rounded-sm border border-orange-300 bg-orange-100" aria-hidden />{diasAlerta} dias ou mais e ainda não encaminhada a cartório</span>
        <span className="inline-flex items-center gap-1.5"><span className="size-3 rounded-sm border border-brand-200 bg-brand-100" aria-hidden />Em cartório, sem protesto</span>
        <span className="inline-flex items-center gap-1.5"><span className="h-3 w-1 rounded-sm bg-ink-800" aria-hidden />Com a assessoria de cobrança</span>
      </div>

      <Card className="overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-[13px]">
            <thead>
              <tr className="border-b border-ink-100 bg-brand-25">
                {can('cartorio') && (
                  <th className={th}>
                    <input type="checkbox" aria-label="Selecionar todas elegíveis" className="size-4 accent-brand-600" checked={todosMarcados}
                      onChange={(e) => setSel(e.target.checked ? elegiveis.map((t) => t.nota_fiscal as string) : [])} />
                  </th>
                )}
                <Th chave="cliente">Cliente</Th><th className={th}>Contrato</th><Th chave="nota_fiscal">NF</Th><Th chave="vencimento">Vencimento</Th>
                <Th chave="dias_vencidos" right>Dias</Th><Th chave="valor_a_receber" right>Saldo</Th>
                <th className={cn(th, 'text-right')}>Multa + juros</th><th className={cn(th, 'text-right')}>Custas + hon.</th>
                <Th chave="total_atualizado" right>Total</Th><th className={th}>Etapa</th>
              </tr>
            </thead>
            <tbody>
              {linhas.slice(0, limite).map((t) => <Linha key={t.id_omie} t={t} podeSel={can('cartorio')} pode={paraCartorio(t) || paraAssessoria(t)} situacao={situacaoDe.de(t.numero_contrato, t.cnpj)} marcado={!!t.nota_fiscal && sel.includes(t.nota_fiscal)} onOpen={() => open(t.cnpj)}
                onSel={(v) => setSel((s) => v ? [...s, t.nota_fiscal as string] : s.filter((x) => x !== t.nota_fiscal))} />)}
            </tbody>
          </table>
        </div>
        {linhas.length === 0 && <Empty title="Nenhuma nota encontrada">Ajuste os filtros para ver outras notas.</Empty>}
        {linhas.length > limite && (
          <div className="border-t border-ink-100 p-3 text-center"><Button variant="ghost" onClick={() => setLimite((l) => l + PAGINA)}>Mostrar mais ({int(linhas.length - limite)} restantes)</Button></div>
        )}
      </Card>
    </div>
  )
}

function Linha({ t, podeSel, pode, situacao, marcado, onSel, onOpen }: { t: TituloVencido; podeSel: boolean; pode: boolean; situacao: SituacaoDoContrato; marcado: boolean; onSel: (v: boolean) => void; onOpen: () => void }) {
  return (
    <tr onClick={onOpen} className={cn('cursor-pointer border-b border-ink-100 last:border-0 hover:brightness-95',
      t.sinal === 'atencao' && 'bg-orange-100/80',
      t.sinal === 'cartorio' && 'bg-brand-100/80',
      t.sinal === 'assessoria' ? 'bg-ink-100/70 shadow-[inset_4px_0_0_0_var(--color-ink-800)]' : !t.sinal && 'hover:bg-brand-25')}>
      {podeSel && (
        <td className={td} onClick={(e) => e.stopPropagation()} title={pode ? undefined : motivoBloqueio(t) ?? undefined}>
          <input type="checkbox" disabled={!pode} checked={marcado} onChange={(e) => onSel(e.target.checked)} aria-label={`Selecionar ${t.nota_fiscal ?? ''}`} className="size-4 accent-brand-600" />
        </td>
      )}
      <td className={cn(td, 'font-medium')}>{t.cliente}</td>
      <td className={td}><div className="flex flex-wrap items-center gap-1.5">{t.numero_contrato && <LinkInterno to={rotaContrato(t.numero_contrato)} seta={false} className="tabular">{t.numero_contrato}</LinkInterno>}{situacao.carregando ? <span className="text-ink-400" aria-label="Carregando a situação do contrato">…</span> : situacao.situacao ? <span title={situacao.origem === 'cliente' ? `Nota sem contrato no cadastro: situação dos ${situacao.qtd} contrato(s) do cliente` : undefined} className="inline-flex items-center gap-1"><ContratoBadge situacao={situacao.situacao} />{situacao.origem === 'cliente' && <span className="text-[11px] font-normal text-ink-500">do cliente</span>}</span> : <Badge tone="neutral" title="Nem o contrato nem o cliente foram encontrados no cadastro de contratos">Sem contrato</Badge>}</div></td>
      <td className={cn(td, 'tabular')}>{rotuloNota(t.nota_fiscal) ?? t.numero_documento ?? '—'}{semNotaFiscal(t.nota_fiscal) && <div><Badge tone="neutral" title="Título sem nota fiscal (ex.: multa): identificado pelo nº do documento. Vai a cartório e à assessoria normalmente.">sem nota fiscal</Badge></div>}{!t.nota_fiscal && <div><Badge tone="warn" title={motivoBloqueio(t) ?? undefined}>sem NF nem documento</Badge></div>}{t.em_cartorio && t.nota_fiscal && <div><LinkInterno to={rotaCartorio(t.nota_fiscal)} seta={false}>ver no Cartório</LinkInterno></div>}</td>
      <td className={cn(td, 'tabular')}>{dateBR(t.vencimento)}</td>
      <td className={cn(td, 'tabular text-right font-medium', t.dias_vencidos >= 60 && 'text-danger-700')}>{t.dias_vencidos}d</td>
      <td className={cn(td, 'tabular text-right')}>{brl(t.valor_a_receber)}</td>
      <td className={cn(td, 'tabular text-right text-ink-500')}>{brl(t.multa + t.juros)}</td>
      <td className={cn(td, 'tabular text-right text-ink-500')}>{t.custas + t.honorarios > 0 ? brl(t.custas + t.honorarios) : '—'}</td>
      <td className={cn(td, 'tabular text-right font-semibold')}>{brl(t.total_atualizado)}</td>
      <td className={td}>
        <div className="flex flex-wrap gap-1">
          <Badge>{t.etapa_nome}</Badge>
          {t.sinal === 'atencao' && <Badge tone="warn" title={`Vencida há ${t.dias_vencidos} dias e ainda não encaminhada a cartório`}><AlertTriangle className="size-3" aria-hidden />Encaminhar a cartório</Badge>}
          {t.em_cartorio && <Badge tone="brand" title={t.protestado_sustado === 'protestado' ? 'Protestada: segue a cobrança pela régua' : undefined}><Landmark className="size-3" aria-hidden />{t.protestado_sustado === 'protestado' ? 'Protestada' : t.protestado_sustado === 'sustado' ? 'Cartório · sustado' : 'Cartório · sem protesto'}</Badge>}
          {t.enviado_assessoria && <Badge tone="dark" title="Com a assessoria de cobrança"><Briefcase className="size-3" aria-hidden />Assessoria</Badge>}
          {t.recuperacao_judicial && <Badge tone="dark">RJ</Badge>}
        </div>
      </td>
    </tr>
  )
}

/** Por que a nota NÃO pode ser marcada (null = pode). Só explica; quem decide é o banco (enviar_assessoria) e a regra de cartório (registro pela nota fiscal). */
const motivoBloqueio = (t: TituloVencido): string | null => {
  if (!t.nota_fiscal) return 'Sem nota fiscal nem número de documento: não há como identificar este título no cartório.'
  if (t.recuperacao_judicial) return 'Cliente em recuperação judicial: fora da cobrança, não vai a cartório nem à assessoria.'
  if (!t.em_cartorio) return null
  if (t.enviado_assessoria) return 'Já está em cartório e com a assessoria de cobrança.'
  if (t.protestado_sustado !== 'protestado') return 'Já está em cartório. Só vai à assessoria depois de protestada.'
  return null
}

// Quem pode ser marcado na tela. O banco confirma (enviar_assessoria só aceita nota protestada, com saldo e fora de recuperação judicial).
const paraCartorio = (t: TituloVencido) => !!t.nota_fiscal && !t.em_cartorio && !t.recuperacao_judicial
const paraAssessoria = (t: TituloVencido) => !!t.nota_fiscal && t.em_cartorio && t.protestado_sustado === 'protestado' && !t.enviado_assessoria && !t.recuperacao_judicial

function textoAssessoria(r: ResultadoAssessoria) {
  const fora = [
    r.nao_protestadas && `${r.nao_protestadas} sem protesto`, r.sem_cartorio && `${r.sem_cartorio} fora do cartório`, r.ja_enviadas && `${r.ja_enviadas} já enviada(s)`,
    r.recuperacao_judicial && `${r.recuperacao_judicial} em recuperação judicial`, r.sem_saldo && `${r.sem_saldo} sem saldo em aberto`,
  ].filter(Boolean).join(', ')
  return `${r.enviadas} nota(s) enviada(s) à assessoria${fora ? `; ficaram de fora: ${fora}` : ''}`
}

const COLUNAS_XLSX = [
  { titulo: 'Cliente', valor: (t: TituloVencido) => t.cliente, largura: 34 },
  { titulo: 'CNPJ', valor: (t: TituloVencido) => t.cnpj },
  { titulo: 'Nota fiscal', valor: (t: TituloVencido) => rotuloNota(t.nota_fiscal) },
  { titulo: 'Contrato', valor: (t: TituloVencido) => t.numero_contrato },
  { titulo: 'Emissão', valor: (t: TituloVencido) => t.emissao },
  { titulo: 'Vencimento', valor: (t: TituloVencido) => t.vencimento },
  { titulo: 'Dias vencidos', valor: (t: TituloVencido) => t.dias_vencidos },
  { titulo: 'Saldo a receber', valor: (t: TituloVencido) => t.valor_a_receber },
  { titulo: 'Multa', valor: (t: TituloVencido) => t.multa },
  { titulo: 'Juros', valor: (t: TituloVencido) => t.juros },
  { titulo: 'Custas de cartório', valor: (t: TituloVencido) => t.custas },
  { titulo: 'Honorários', valor: (t: TituloVencido) => t.honorarios },
  { titulo: 'Total atualizado', valor: (t: TituloVencido) => t.total_atualizado },
  { titulo: 'Etapa da régua', valor: (t: TituloVencido) => t.etapa_nome, largura: 26 },
  { titulo: 'Cartório', valor: (t: TituloVencido) => (t.em_cartorio ? 'Sim' : 'Não') },
  { titulo: 'Assessoria', valor: (t: TituloVencido) => (t.enviado_assessoria ? 'Sim' : 'Não') },
  { titulo: 'Recuperação judicial', valor: (t: TituloVencido) => (t.recuperacao_judicial ? 'Sim' : 'Não') },
]
