import { Fragment, useMemo, useState } from 'react'
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { AlertTriangle, ChevronDown, ChevronRight, Download, Search, Upload } from 'lucide-react'
import { useAuth } from '@/auth/AuthProvider'
import { ALERTA_ROTULO, useAssessoriaAusentes, useAssessoriaProcessos, useAssessoriaResumo, useAssessoriaTitulos, type AssessoriaProcesso, type AssessoriaTitulo } from '@/data/assessoria'
import { Badge, Button, Card, CardHeader, Empty, ErrorState, Input, PageHeader, Segmented, Select, Spinner, Stat, td, th } from '@/components/ui'
import { useClienteDrawer } from '@/features/cliente/ClienteDrawer'
import { ImportarRelatorio } from '@/features/assessoria/ImportarRelatorio'
import { brl, brlCompact, cn, dateBR, dateShort, formatCnpj, int, monthShort, pct } from '@/lib/format'
import { exportarXlsx } from '@/lib/exportXlsx'

type Mostrar = 'ativos' | 'quitados' | 'devolvidos' | 'saiu' | 'todos'
const GERAL: Record<Mostrar, string | null> = { ativos: 'ativo', quitados: 'quitado', devolvidos: 'devolvido', saiu: 'saiu_do_relatorio', todos: null }

/** “ORBITA SISTEMAS LTDA - CAMPANHA” → Campanha; a carteira regular → Regular. */
const rotuloCarteira = (c: string) => (/campanha/i.test(c) ? 'Campanha' : 'Regular')
const SITUACAO_TOM: Record<string, 'ok' | 'warn' | 'danger' | 'brand' | 'neutral'> = { 'acordo em dia': 'ok', 'acordo aguardando pagamento': 'warn', 'em negociacao': 'brand', 'em andamento': 'neutral', 'sem contato / nao atende': 'danger' }
const tomSituacao = (s: string | null) => SITUACAO_TOM[(s ?? '').normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase()] ?? 'neutral'

export default function Assessoria() {
  const { can } = useAuth()
  const { open } = useClienteDrawer()
  const processos = useAssessoriaProcessos()
  const titulos = useAssessoriaTitulos()
  const resumo = useAssessoriaResumo()
  const ausentes = useAssessoriaAusentes()

  const [mostrar, setMostrar] = useState<Mostrar>('ativos')
  const [busca, setBusca] = useState('')
  const [carteira, setCarteira] = useState('')
  const [situacao, setSituacao] = useState('')
  const [etapa, setEtapa] = useState('')
  const [alerta, setAlerta] = useState('')
  const [aberto, setAberto] = useState<string | null>(null)
  const [importando, setImportando] = useState(false)

  const titulosPorProcesso = useMemo(() => {
    const m = new Map<string, AssessoriaTitulo[]>()
    for (const t of titulos.data ?? []) { const k = `${t.carteira}|${t.processo}`; m.set(k, [...(m.get(k) ?? []), t]) }
    return m
  }, [titulos.data])

  const todos = processos.data ?? []
  const carteiras = useMemo(() => [...new Set(todos.map((p) => p.carteira))].sort(), [todos])
  const situacoes = useMemo(() => [...new Set(todos.map((p) => p.situacao_processo ?? 'Sem situação'))].sort(), [todos])

  const filtrados = useMemo(() => {
    const q = busca.trim().toLowerCase()
    const digitos = q.replace(/\D/g, '')
    return todos.filter((p) => {
      if (GERAL[mostrar] && p.situacao_geral !== GERAL[mostrar]) return false
      if (carteira && p.carteira !== carteira) return false
      if (situacao && (p.situacao_processo ?? 'Sem situação') !== situacao) return false
      if (etapa && p.etapa_id !== etapa) return false
      if (alerta && p.alerta !== alerta) return false
      if (q) {
        const nfs = titulosPorProcesso.get(`${p.carteira}|${p.processo}`) ?? []
        const achou = p.cliente.toLowerCase().includes(q) || p.processo.includes(q) || (digitos.length >= 3 && p.cnpj.includes(digitos)) || nfs.some((t) => t.titulo.toLowerCase().includes(q))
        if (!achou) return false
      }
      return true
    })
  }, [todos, mostrar, carteira, situacao, etapa, alerta, busca, titulosPorProcesso])

  const serie = useSerie(resumo.data?.serie ?? [])
  if (processos.error) return <ErrorState error={processos.error} retry={() => void processos.refetch()} />
  const r = resumo.data
  const alertas = todos.filter((p) => p.alerta && p.alerta !== 'sem_marcacao' && p.alerta !== 'saiu_do_relatorio').length

  return (
    <div>
      <PageHeader title="Assessoria de cobrança" subtitle="Clientes encaminhados à assessoria e o acompanhamento de cada processo na régua de cobrança."
        actions={<>
          {can('importar') && <Button variant="primary" onClick={() => setImportando(true)}><Upload className="size-4" aria-hidden />Importar relatório</Button>}
          <Button disabled={!filtrados.length} onClick={() => void exportar(filtrados, titulosPorProcesso)}><Download className="size-4" aria-hidden />Exportar Excel</Button>
        </>} />

      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-6">
        <Stat label="Processos ativos" value={int(r?.processos)} sub={`${int(r?.clientes)} clientes · ${int(r?.titulos)} títulos`} onClick={() => setMostrar('ativos')} active={mostrar === 'ativos'} />
        <Stat label="Em cobrança" value={brlCompact(r?.saldo ?? 0)} tone="warn" sub={`saldo dos processos ativos (${brlCompact(r?.valor ?? 0)} encaminhado)`} />
        <Stat label="Recuperado" value={brlCompact(r?.hist_repasse ?? 0)} tone="ok" sub={r?.pct_recuperado != null ? `${pct(r.pct_recuperado, 1)} de ${brlCompact(r.hist_valor)} encaminhados desde o início` : undefined} />
        <Stat label="Quitados" value={int(r?.quitados_processos)} sub={`${brlCompact(r?.quitados_valor ?? 0)} encaminhado · ${brlCompact(r?.quitados_repasse ?? 0)} repassado`} onClick={() => setMostrar('quitados')} active={mostrar === 'quitados'} />
        <Stat label="Devolvidos" value={int(r?.devolvidos_processos)} tone={r?.devolvidos_aberto_sistema ? 'danger' : undefined}
          sub={r ? `${brlCompact(r.devolvidos_saldo)} sem recuperação · ${brlCompact(r.devolvidos_aberto_sistema)} ainda em aberto no sistema` : undefined} onClick={() => setMostrar('devolvidos')} active={mostrar === 'devolvidos'} />
        <Stat label="Para conferir" value={int(alertas + (r?.ausentes ?? 0))} tone={alertas + (r?.ausentes ?? 0) ? 'danger' : undefined}
          sub={`${int(alertas)} no relatório · ${int(r?.ausentes)} marcados e ausentes`} />
      </div>

      {r && r.por_carteira.length > 0 && (
        <p className="mb-3 text-[12px] text-ink-500">
          Último relatório importado: {r.por_carteira.map((c) => `${rotuloCarteira(c.carteira)} em ${dateBR(c.ultimo_relatorio)}`).join(' · ')}.
        </p>
      )}

      {r && r.por_etapa.some((e) => e.processos > 0) && (
        <Card className="mb-4">
          <CardHeader title="Acompanhamento da régua" subtitle="Cada processo é posicionado pela maior idade de atraso. Clique numa etapa para filtrar." />
          <div className="scroll-thin flex gap-2 overflow-x-auto px-4 pb-4 pt-2">
            {r.por_etapa.filter((e) => e.processos > 0 || e.dias_min >= 90).map((e) => (
              <button key={e.etapa_id} type="button" onClick={() => setEtapa((v) => (v === e.etapa_id ? '' : e.etapa_id))}
                className={cn('w-44 shrink-0 rounded-xl border bg-white px-3 py-2.5 text-left transition-colors hover:border-brand-400', etapa === e.etapa_id ? 'border-brand-600 ring-1 ring-brand-600' : 'border-ink-100')}>
                <div className="flex items-center gap-1.5 text-[13px] font-medium"><span className="size-2 rounded-full" style={{ background: e.cor }} aria-hidden />{e.etapa}</div>
                <div className="tabular text-[11.5px] text-ink-500">{e.dias_max ? `${e.dias_min} a ${e.dias_max} dias` : `${e.dias_min}+ dias`}</div>
                <div className="tabular mt-1 font-display text-[18px] font-medium">{int(e.processos)} <span className="text-[12px] font-normal text-ink-500">processo(s)</span></div>
                <div className="tabular text-[12px] text-ink-600">{brl(e.saldo)}</div>
              </button>
            ))}
          </div>
        </Card>
      )}

      {serie.length > 1 && (
        <Card className="mb-4">
          <CardHeader title="Evolução dos relatórios" subtitle="Repasse acumulado e saldo em cada relatório importado" />
          <div className="h-48 px-2 pb-3 pt-2">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={serie} margin={{ left: 8, right: 16, top: 8 }}>
                <CartesianGrid vertical={false} stroke="#F1F2F4" />
                <XAxis dataKey="rotulo" tick={{ fontSize: 12, fill: '#4A5164' }} axisLine={false} tickLine={false} />
                <YAxis tickFormatter={(v) => brlCompact(v)} width={60} tick={{ fontSize: 12, fill: '#4A5164' }} axisLine={false} tickLine={false} />
                <Tooltip formatter={(v) => brl(Number(v))} />
                <Bar dataKey="Repasse" fill="#039BA9" radius={[4, 4, 0, 0]} />
                <Bar dataKey="Saldo" fill="#043AD1" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>
      )}

      {r && r.por_motivo.length > 0 && (
        <Card className="mb-4">
          <CardHeader title="Como os processos terminaram" subtitle="Títulos encerrados pela assessoria: recuperados por pagamento ou devolvidos sem recuperação" />
          <div className="overflow-x-auto px-2 pb-2">
            <table className="w-full text-[13px]">
              <thead><tr className="border-b border-ink-100"><th className={th}>Motivo</th><th className={th}>Resultado</th><th className={cn(th, 'text-right')}>Processos</th><th className={cn(th, 'text-right')}>Títulos</th><th className={cn(th, 'text-right')}>Encaminhado</th><th className={cn(th, 'text-right')}>Repasse</th><th className={cn(th, 'text-right')}>Saldo devolvido</th></tr></thead>
              <tbody>
                {r.por_motivo.map((m) => (
                  <tr key={m.motivo + m.tipo} className="border-b border-ink-100 last:border-0">
                    <td className={cn(td, 'font-medium')}>{m.motivo}</td>
                    <td className={td}><Badge tone={m.tipo === 'recuperado' ? 'ok' : 'warn'}>{m.tipo === 'recuperado' ? 'Recuperado' : 'Devolvido'}</Badge></td>
                    <td className={cn(td, 'tabular text-right')}>{m.processos}</td><td className={cn(td, 'tabular text-right')}>{m.titulos}</td>
                    <td className={cn(td, 'tabular text-right')}>{brl(m.valor)}</td><td className={cn(td, 'tabular text-right text-cyan-800')}>{brl(m.repasse)}</td>
                    <td className={cn(td, 'tabular text-right font-semibold')}>{m.saldo ? brl(m.saldo) : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Segmented<Mostrar> ariaLabel="Mostrar" value={mostrar} onChange={setMostrar}
          options={[{ value: 'ativos', label: 'Ativos' }, { value: 'quitados', label: 'Quitados' }, { value: 'devolvidos', label: 'Devolvidos' }, { value: 'saiu', label: 'Saíram do relatório' }, { value: 'todos', label: 'Todos' }]} />
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-2.5 size-4 text-ink-400" aria-hidden />
          <Input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Cliente, CNPJ, processo ou nota fiscal" className="w-72 pl-8" aria-label="Buscar" />
        </div>
        {carteiras.length > 1 && (
          <Select value={carteira} onChange={(e) => setCarteira(e.target.value)} className="w-44" aria-label="Carteira da assessoria">
            <option value="">Toda carteira</option>{carteiras.map((c) => <option key={c} value={c}>{rotuloCarteira(c)}</option>)}
          </Select>
        )}
        <Select value={situacao} onChange={(e) => setSituacao(e.target.value)} className="w-56" aria-label="Situação do processo">
          <option value="">Toda situação do processo</option>{situacoes.map((s) => <option key={s}>{s}</option>)}
        </Select>
        <Select value={alerta} onChange={(e) => setAlerta(e.target.value)} className="w-52" aria-label="Conferência">
          <option value="">Toda conferência</option>
          {(Object.keys(ALERTA_ROTULO) as Array<keyof typeof ALERTA_ROTULO>).map((a) => <option key={a} value={a}>{ALERTA_ROTULO[a].rotulo}</option>)}
        </Select>
        {(busca || carteira || situacao || etapa || alerta) && <Button variant="ghost" size="sm" onClick={() => { setBusca(''); setCarteira(''); setSituacao(''); setEtapa(''); setAlerta('') }}>Limpar filtros</Button>}
        <span className="ml-auto text-[13px] text-ink-500">{int(filtrados.length)} de {int(todos.length)} processos</span>
      </div>

      <Card className="overflow-hidden">
        {processos.isLoading ? <Spinner /> : !todos.length
          ? <Empty title="Nenhum relatório da assessoria importado">{can('importar') ? 'Use “Importar relatório” com o arquivo “Títulos em Cobrança” enviado pela assessoria.' : 'Peça a quem faz as importações para carregar o relatório da assessoria.'}</Empty>
          : !filtrados.length ? <Empty title="Nenhum processo com esses filtros" />
          : (
            <div className="overflow-x-auto">
              <table className="w-full text-[13px]">
                <thead><tr className="border-b border-ink-100 bg-brand-25">
                  <th className={th} aria-label="Detalhe" /><th className={th}>Cliente</th><th className={th}>Processo</th><th className={cn(th, 'text-right')}>Títulos</th>
                  <th className={cn(th, 'text-right')}>Encaminhado</th><th className={cn(th, 'text-right')}>Repasse</th><th className={cn(th, 'text-right')}>Saldo</th>
                  <th className={cn(th, 'text-right')}>Atraso</th><th className={th}>Régua</th><th className={th}>Situação</th><th className={cn(th, 'text-right')}>Na assessoria</th><th className={th}>Conferência</th>
                </tr></thead>
                <tbody>
                  {filtrados.map((p) => {
                    const k = `${p.carteira}|${p.processo}`
                    const exp = aberto === k
                    return (
                      <Fragment key={k}>
                        <tr onClick={() => setAberto(exp ? null : k)} className={cn('cursor-pointer border-b border-ink-100 hover:bg-brand-25', (p.situacao_geral === 'saiu_do_relatorio' || p.situacao_geral === 'quitado') && 'text-ink-500')}>
                          <td className={cn(td, 'w-8')}>{exp ? <ChevronDown className="size-4" aria-hidden /> : <ChevronRight className="size-4" aria-hidden />}</td>
                          <td className={td}>
                            <div className="font-medium text-ink-900">{p.cliente}</div>
                            <div className="tabular text-[11.5px] text-ink-500">{formatCnpj(p.cnpj)}{p.cidade ? ` · ${p.cidade}${p.estado ? `/${p.estado}` : ''}` : ''}</div>
                          </td>
                          <td className={td}><div className="tabular">{p.processo}</div><Badge tone={rotuloCarteira(p.carteira) === 'Campanha' ? 'brand' : 'neutral'}>{rotuloCarteira(p.carteira)}</Badge></td>
                          <td className={cn(td, 'tabular text-right')}>{p.qtd_titulos}{p.qtd_saiu > 0 && <span className="text-ink-400" title="Títulos que sumiram do relatório sem encerramento"> (+{p.qtd_saiu})</span>}</td>
                          <td className={cn(td, 'tabular text-right')}>{brl(p.valor)}</td>
                          <td className={cn(td, 'tabular text-right text-cyan-800')}>{brl(p.repasse)}{p.pct_recuperado ? <span className="block text-[11px] text-ink-500">{pct(p.pct_recuperado, 0)}</span> : null}</td>
                          <td className={cn(td, 'tabular text-right font-semibold')}>{brl(p.situacao_geral === 'ativo' ? p.saldo_ativo : p.saldo)}</td>
                          <td className={cn(td, 'tabular text-right')}>{p.maior_atraso != null ? <b className={cn(p.maior_atraso >= 180 ? 'text-danger-700' : 'text-ink-800')}>{p.maior_atraso}d</b> : '—'}</td>
                          <td className={td}><Regua p={p} /></td>
                          <td className={td}><Situacao p={p} /></td>
                          <td className={cn(td, 'tabular text-right')}>{p.situacao_geral === 'ativo' ? (p.dias_na_assessoria != null ? `${p.dias_na_assessoria}d` : '—') : p.dt_encerrado && p.dt_cadastro_processo ? `${diasEntre(p.dt_cadastro_processo, p.dt_encerrado)}d` : '—'}<span className="block text-[11px] text-ink-500">{p.situacao_geral === 'ativo' ? (p.dt_cadastro_processo ? `desde ${dateShort(p.dt_cadastro_processo)}` : '') : p.dt_encerrado ? `encerrado ${dateShort(p.dt_encerrado)}` : ''}</span></td>
                          <td className={td}>{p.alerta ? <Badge tone={ALERTA_ROTULO[p.alerta].tom} title={ALERTA_ROTULO[p.alerta].dica}>{ALERTA_ROTULO[p.alerta].rotulo}{p.alerta === 'saiu_do_relatorio' && p.saiu_em ? ` em ${dateShort(p.saiu_em)}` : ''}</Badge> : <span className="text-ink-400">—</span>}</td>
                        </tr>
                        {exp && (
                          <tr className="border-b border-ink-100 bg-brand-25/60">
                            <td />
                            <td colSpan={11} className="px-3 py-3">
                              <div className="mb-2 flex flex-wrap items-center gap-3 text-[12px] text-ink-600">
                                {p.etapa_acao && <span><b>Ação da régua:</b> {p.etapa_acao}</span>}
                                {p.cliente_cadastrado && <button type="button" className="font-medium text-brand-700 hover:underline" onClick={(e) => { e.stopPropagation(); open(p.cnpj) }}>Abrir cliente no ProFin</button>}
                                {!p.cliente_cadastrado && <span className="text-orange-700">CNPJ não cadastrado no ProFin</span>}
                              </div>
                              <table className="w-full text-[12.5px]">
                                <thead><tr className="text-left text-[11px] uppercase tracking-wide text-ink-500"><th className="py-1 pr-3">Nota fiscal</th><th className="pr-3">Vencimento</th><th className="pr-3 text-right">Valor</th><th className="pr-3 text-right">Repasse</th><th className="pr-3 text-right">Saldo</th><th className="pr-3">No sistema</th><th>Na assessoria</th></tr></thead>
                                <tbody>
                                  {(titulosPorProcesso.get(k) ?? []).map((t) => (
                                    <tr key={t.id} className={cn('border-t border-ink-100', t.situacao_titulo !== 'ativo' && 'text-ink-500')}>
                                      <td className="tabular py-1 pr-3">{t.titulo}{t.parcela !== '1' && t.parcela !== '01' ? `/${t.parcela}` : ''}</td>
                                      <td className="tabular pr-3">{dateBR(t.vencimento)}{t.dias_atraso != null && t.no_relatorio ? ` · ${t.dias_atraso}d` : ''}</td>
                                      <td className="tabular pr-3 text-right">{brl(t.valor)}</td><td className="tabular pr-3 text-right">{brl(t.repasse)}</td><td className="tabular pr-3 text-right">{brl(t.saldo)}</td>
                                      <td className="pr-3">{t.situacao_sistema === 'quitado' ? <Badge tone="warn">Quitado no Omie</Badge> : t.situacao_sistema === 'em_aberto' ? <Badge tone="neutral">Em aberto {t.sistema_valor_aberto != null ? brl(t.sistema_valor_aberto) : ''}</Badge> : <Badge tone="danger">Não encontrado</Badge>}</td>
                                      <td>{TITULO_ROTULO[t.situacao_titulo]}{t.situacao_titulo === 'saiu' ? ` em ${dateBR(t.saiu_em)}` : t.dt_encerrado ? ` em ${dateBR(t.dt_encerrado)}` : ''}{t.motivo_devolucao ? <span className="block text-[11px] text-ink-500">{t.motivo_devolucao}</span> : null}</td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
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

      {(ausentes.data?.length ?? 0) > 0 && (
        <Card className="mt-4">
          <CardHeader title={<span className="flex items-center gap-2"><AlertTriangle className="size-4 text-orange-700" aria-hidden />Marcados como assessoria no sistema e ausentes do relatório ({ausentes.data?.length})</span>}
            subtitle="Títulos que o cartório do ProFin marca como enviados à assessoria, mas que não aparecem no último relatório importado" />
          <div className="overflow-x-auto px-2 pb-2">
            <table className="w-full text-[13px]">
              <thead><tr className="border-b border-ink-100"><th className={th}>Cliente</th><th className={cn(th, 'text-right')}>Títulos</th><th className={cn(th, 'text-right')}>Valor</th><th className={cn(th, 'text-right')}>Atraso</th><th className={th}>Notas</th></tr></thead>
              <tbody>
                {ausentes.data?.map((a) => (
                  <tr key={a.cnpj} onClick={() => open(a.cnpj)} className="cursor-pointer border-b border-ink-100 last:border-0 hover:bg-brand-25">
                    <td className={cn(td, 'font-medium')}>{a.cliente}</td><td className={cn(td, 'tabular text-right')}>{a.qtd_titulos}</td>
                    <td className={cn(td, 'tabular text-right')}>{brl(a.valor)}</td><td className={cn(td, 'tabular text-right')}>{a.maior_atraso}d</td>
                    <td className={cn(td, 'text-ink-600')}>{(a.notas ?? []).join(', ')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      <ImportarRelatorio open={importando} onClose={() => setImportando(false)} />
    </div>
  )
}

const TITULO_ROTULO = { ativo: 'Ativo', recuperado: 'Recuperado', devolvido: 'Devolvido', saiu: 'Saiu do relatório' } as const
const diasEntre = (de: string, ate: string) => Math.round((Date.parse(ate) - Date.parse(de)) / 86400000)

/** Situação do processo: a do relatório enquanto ativo; depois, como terminou. */
function Situacao({ p }: { p: AssessoriaProcesso }) {
  if (p.situacao_geral === 'quitado') return <div><Badge tone="ok">Quitado</Badge>{p.motivo_devolucao && <div className="mt-0.5 text-[11.5px] text-ink-500">{p.motivo_devolucao}</div>}</div>
  if (p.situacao_geral === 'devolvido') return <div><Badge tone="warn">Devolvido</Badge>{p.motivo_devolucao && <div className="mt-0.5 text-[11.5px] text-ink-500">{p.motivo_devolucao}</div>}</div>
  if (p.situacao_geral === 'saiu_do_relatorio') return <Badge>Saiu do relatório</Badge>
  return <Badge tone={tomSituacao(p.situacao_processo)}>{p.situacao_processo ?? 'Sem situação'}</Badge>
}

/** Etapa atual da régua e o próximo marco (processos ativos e devolvidos que seguem em aberto no sistema). */
function Regua({ p }: { p: AssessoriaProcesso }) {
  if (!p.etapa_nome || (p.situacao_geral !== 'ativo' && p.situacao_geral !== 'devolvido')) return <span className="text-ink-400">—</span>
  return (
    <div>
      <div className="flex items-center gap-1.5 font-medium"><span className="size-2 shrink-0 rounded-full" style={{ background: p.etapa_cor ?? '#7594E6' }} aria-hidden />{p.etapa_nome}</div>
      {p.proxima_etapa_nome
        ? <div className="text-[11.5px] text-ink-500" title={`${p.proxima_etapa_nome} a partir de ${p.proxima_etapa_dias} dias de atraso`}>{p.proxima_etapa_nome} em {p.dias_para_proxima_etapa}d</div>
        : <div className="text-[11.5px] text-ink-500">última etapa da régua</div>}
      {(p.marcos ?? []).includes('pdd') && <Badge tone="warn" title="Passou dos 180 dias: provisão PDD">PDD</Badge>}
    </div>
  )
}

function useSerie(serie: Array<{ carteira: string; data_ref: string; repasse: number; saldo: number }>) {
  return useMemo(() => {
    const m = new Map<string, { rotulo: string; Repasse: number; Saldo: number }>()
    for (const s of serie) {
      const cur = m.get(s.data_ref) ?? { rotulo: `${s.data_ref.slice(8, 10)}/${monthShort(s.data_ref)}`, Repasse: 0, Saldo: 0 }
      cur.Repasse += Number(s.repasse); cur.Saldo += Number(s.saldo)
      m.set(s.data_ref, cur)
    }
    return [...m.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([, v]) => v)
  }, [serie])
}

function exportar(linhas: AssessoriaProcesso[], porProcesso: Map<string, AssessoriaTitulo[]>) {
  const nfs = (p: AssessoriaProcesso) => (porProcesso.get(`${p.carteira}|${p.processo}`) ?? []).filter((t) => t.no_relatorio).map((t) => t.titulo).join(', ')
  return exportarXlsx('profin-assessoria', linhas, [
    { titulo: 'Cliente', valor: (p) => p.cliente, largura: 34 }, { titulo: 'CNPJ', valor: (p) => p.cnpj }, { titulo: 'Processo', valor: (p) => p.processo },
    { titulo: 'Carteira', valor: (p) => rotuloCarteira(p.carteira) }, { titulo: 'Títulos', valor: (p) => p.qtd_titulos }, { titulo: 'Notas fiscais', valor: nfs, largura: 36 },
    { titulo: 'Encaminhado', valor: (p) => p.valor }, { titulo: 'Repasse', valor: (p) => p.repasse }, { titulo: 'Saldo', valor: (p) => (p.situacao_geral === 'ativo' ? p.saldo_ativo : p.saldo) }, { titulo: 'Em aberto no sistema', valor: (p) => p.valor_aberto_sistema },
    { titulo: 'Maior atraso (dias)', valor: (p) => p.maior_atraso }, { titulo: 'Etapa da régua', valor: (p) => p.etapa_nome ?? '' }, { titulo: 'Próxima etapa', valor: (p) => p.proxima_etapa_nome ?? '' },
    { titulo: 'Dias para a próxima', valor: (p) => p.dias_para_proxima_etapa }, { titulo: 'Situação do processo', valor: (p) => p.situacao_processo ?? '' },
    { titulo: 'Cadastro na assessoria', valor: (p) => p.dt_cadastro_processo ?? '' }, { titulo: 'Dias na assessoria', valor: (p) => p.dias_na_assessoria },
    { titulo: 'Situação geral', valor: (p) => ({ ativo: 'Ativo', quitado: 'Quitado', devolvido: 'Devolvido', saiu_do_relatorio: 'Saiu do relatório' })[p.situacao_geral] }, { titulo: 'Encerrado em', valor: (p) => p.dt_encerrado ?? '' }, { titulo: 'Motivo do encerramento', valor: (p) => p.motivo_devolucao ?? '' }, { titulo: 'Conferência', valor: (p) => (p.alerta ? ALERTA_ROTULO[p.alerta].rotulo : '') },
  ], 'Assessoria')
}
