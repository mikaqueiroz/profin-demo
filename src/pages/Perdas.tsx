import { useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { Bar, CartesianGrid, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis, BarChart } from 'recharts'
import { Download, Gavel, Landmark, Plus, Search, Upload } from 'lucide-react'
import { useAuth } from '@/auth/AuthProvider'
import { usePddMensal, usePddResumo, usePddTitulos, usePerdas, usePerdasMes, type PddTitulo, type PerdaLinha } from '@/data/perdas'
import { Badge, Button, Card, CardHeader, Empty, ErrorState, Input, PageHeader, Select, Spinner, Stat, td, th } from '@/components/ui'
import { useClienteDrawer } from '@/features/cliente/ClienteDrawer'
import { LancamentosManuais, NovoLancamentoModal } from '@/features/perdas/Lancamentos'
import { EncaminharPerdas } from '@/features/perdas/Encaminhar'
import { brl, brlCompact, cn, dateBR, int, monthShort, todayISO, addMonthsISO } from '@/lib/format'
import { exportarXlsx } from '@/lib/exportXlsx'
import { usePerdasTotais } from '@/data/totais'
import { rotuloNota } from '@/lib/notaFiscal'

const ABAS = [{ id: 'pdd', label: 'PDD' }, { id: 'encaminhar', label: 'Encaminhar perdas' }, { id: 'perdas', label: 'Perdas reconhecidas' }, { id: 'manual', label: 'Lançamentos manuais' }] as const
type Aba = (typeof ABAS)[number]['id']

export default function Perdas() {
  const [params, setParams] = useSearchParams()
  const aba = (ABAS.find((a) => a.id === params.get('aba'))?.id ?? 'pdd') as Aba
  const { can } = useAuth()
  const [novo, setNovo] = useState(false)
  return (
    <div>
      <PageHeader title="Perdas e PDD"
        subtitle="Provisão para devedores duvidosos: o que entra aos 180 dias de vencido, o que é abatido por pagamento ou perda reconhecida e o saldo contábil."
        actions={can('importar') && <>
          <Button variant="primary" onClick={() => setNovo(true)}><Plus className="size-4" aria-hidden />Novo lançamento</Button>
          <Link to="/importacoes" className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-ink-200 bg-white px-3.5 text-sm font-medium hover:bg-ink-100"><Upload className="size-4" aria-hidden />Importar planilha de perdas</Link>
        </>} />
      <div className="mb-4 flex gap-1 overflow-x-auto border-b border-ink-100" role="tablist">
        {ABAS.map((a) => (
          <button key={a.id} role="tab" aria-selected={aba === a.id} onClick={() => setParams((p) => { p.set('aba', a.id); return p })}
            className={cn('-mb-px whitespace-nowrap border-b-2 px-4 py-2 text-sm font-medium', aba === a.id ? 'border-brand-600 text-brand-700' : 'border-transparent text-ink-500 hover:text-ink-900')}>
            {a.label}
          </button>
        ))}
      </div>
      {aba === 'pdd' ? <Pdd /> : aba === 'encaminhar' ? <EncaminharPerdas /> : aba === 'perdas' ? <ListaPerdas /> : <LancamentosManuais />}
      {novo && <NovoLancamentoModal onClose={() => setNovo(false)} />}
    </div>
  )
}

// ── PDD ─────────────────────────────────────────────────────────────────────
function Pdd() {
  const mensal = usePddMensal()
  const resumo = usePddResumo()
  const hoje = todayISO()
  const [mes, setMes] = useState(`${hoje.slice(0, 7)}-01`)
  const titulos = usePddTitulos(mes)
  const { open } = useClienteDrawer()

  const linhas = mensal.data ?? []
  const atual = linhas.find((l) => l.mes === `${hoje.slice(0, 7)}-01`) ?? linhas[linhas.length - 1]
  const opcoes = useMemo(() => {
    const m = new Set(linhas.map((l) => l.mes))
    for (let i = 0; i <= 3; i++) m.add(addMonthsISO(`${hoje.slice(0, 7)}-01`, i))
    return [...m].sort().reverse()
  }, [linhas, hoje])

  if (mensal.isLoading || resumo.isLoading) return <Spinner />
  if (mensal.error) return <ErrorState error={mensal.error} retry={() => void mensal.refetch()} />
  const r = resumo.data
  const dif = r && atual ? atual.saldo - r.valor_180 : null
  const grafico = linhas.map((l) => ({ mes: monthShort(l.mes), nova: l.nova, baixas: l.baixa_pago + l.baixa_parcial + l.baixa_perda - l.ajuste, saldo: l.saldo }))

  const exportar = (lista: PddTitulo[]) => exportarXlsx(`profin-pdd-${mes.slice(0, 7)}`, lista, [
    { titulo: 'Cliente', valor: (t) => t.cliente, largura: 36 }, { titulo: 'NF', valor: (t) => t.nota_fiscal }, { titulo: 'Contrato', valor: (t) => t.numero_contrato },
    { titulo: 'Vencimento', valor: (t) => t.vencimento }, { titulo: 'Completa 180 dias em', valor: (t) => t.cruza }, { titulo: 'Valor provisionado', valor: (t) => t.base },
    { titulo: 'Situação', valor: (t) => SITUACAO_PDD[t.situacao_pdd] }, { titulo: 'Último recebimento', valor: (t) => t.ultimo_recebimento }, { titulo: 'Recuperação judicial', valor: (t) => (t.recuperacao_judicial ? 'Sim' : 'Não') },
  ], 'PDD')

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="PDD contabilizada" value={brlCompact(atual?.saldo)} tone="brand" sub={atual ? `saldo em ${monthShort(atual.mes)}` : 'sem movimento'} />
        <Stat label={`Carteira com ${r?.dias_pdd ?? 180}+ dias`} value={brlCompact(r?.valor_180)} sub={`${int(r?.qtd_180)} títulos vencidos${dif != null ? ` · PDD ${dif >= 0 ? 'acima' : 'abaixo'} em ${brlCompact(Math.abs(dif))}` : ''}`} />
        <Stat label="Provisão do mês" value={brlCompact(atual?.resultado)} tone={atual && atual.resultado > 0 ? 'warn' : 'ok'} sub={atual ? `${brlCompact(atual.nova)} nova − ${brlCompact(atual.baixa_pago + atual.baixa_parcial + atual.baixa_perda)} baixas` : undefined} />
        <Stat label="Entram em 30 dias" value={brlCompact(r?.valor_entram_30)} tone={r && r.qtd_entram_30 ? 'warn' : undefined} sub={`${int(r?.qtd_entram_30)} títulos completam ${r?.dias_pdd ?? 180} dias`} />
      </div>

      {!!r?.qtd_entram_30 && <EntramEm30 dias={r.dias_pdd ?? 180} />}

      {linhas.length === 0
        ? <Empty title="Sem movimento de PDD calculado">O cálculo começa no mês seguinte ao saldo de partida (Configurações → Parâmetros → PDD) e precisa do Contas a Receber importado.</Empty>
        : (
          <>
            <Card>
              <CardHeader title="Nova provisão × baixas e saldo" subtitle="Barras: valor do mês. Linha: saldo contábil acumulado." />
              <div className="h-64 px-3 pb-3 pt-2">
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart data={grafico}>
                    <CartesianGrid vertical={false} stroke="#E9EAEE" />
                    <XAxis dataKey="mes" tickLine={false} axisLine={false} fontSize={12} />
                    <YAxis yAxisId="a" tickFormatter={(v) => brlCompact(v as number)} tickLine={false} axisLine={false} fontSize={12} width={64} />
                    <YAxis yAxisId="b" orientation="right" tickFormatter={(v) => brlCompact(v as number)} tickLine={false} axisLine={false} fontSize={12} width={64} />
                    <Tooltip formatter={(v) => brl(Number(v))} cursor={{ fill: '#EEF3FF' }} />
                    <Bar yAxisId="a" dataKey="nova" name="Nova provisão" fill="#043AD1" radius={[4, 4, 0, 0]} />
                    <Bar yAxisId="a" dataKey="baixas" name="Pago ou perda" fill="#7594E6" radius={[4, 4, 0, 0]} />
                    <Line yAxisId="b" dataKey="saldo" name="Saldo da PDD" stroke="#CB4D00" strokeWidth={2} dot={false} />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            </Card>

            <Card>
              <CardHeader title="Movimento mensal" subtitle="Clique no mês para ver os títulos que entraram. Resultado negativo = reversão da provisão." />
              <div className="overflow-x-auto px-2 pb-2 pt-2">
                <table className="w-full text-[13px]">
                  <thead><tr className="border-b border-ink-100">
                    <th className={th}>Mês</th><th className={cn(th, 'text-right')}>Títulos novos</th><th className={cn(th, 'text-right')}>Nova provisão</th>
                    <th className={cn(th, 'text-right')}>Pago</th><th className={cn(th, 'text-right')} title="Recebimento parcial: não é considerado pago">Recebido parcial</th><th className={cn(th, 'text-right')}>Perda reconhecida</th><th className={cn(th, 'text-right')} title="Ajuste manual do mês">Ajuste</th><th className={cn(th, 'text-right')}>Resultado</th><th className={cn(th, 'text-right')}>Saldo da PDD</th>
                  </tr></thead>
                  <tbody>
                    {[...linhas].reverse().map((l) => (
                      <tr key={l.mes} onClick={() => setMes(l.mes)} className={cn('cursor-pointer border-b border-ink-100 last:border-0 hover:bg-ink-100', mes === l.mes && 'bg-brand-50')}>
                        <td className={cn(td, 'font-medium')}>{monthShort(l.mes)}{l.qtd_manual > 0 && <Badge tone="brand" className="ml-2" title="Há lançamentos manuais neste mês">manual {l.qtd_manual}</Badge>}</td>
                        <td className={cn(td, 'tabular text-right')}>{int(l.qtd_nova)}</td>
                        <td className={cn(td, 'tabular text-right')}>{brl(l.nova)}</td>
                        <td className={cn(td, 'tabular text-right')}>{brl(l.baixa_pago)}</td>
                        <td className={cn(td, 'tabular text-right')}>{brl(l.baixa_parcial)}</td>
                        <td className={cn(td, 'tabular text-right')}>{brl(l.baixa_perda)}</td>
                        <td className={cn(td, 'tabular text-right')}>{l.ajuste ? brl(l.ajuste) : '—'}</td>
                        <td className={cn(td, 'tabular text-right font-medium', l.resultado < 0 ? 'text-cyan-800' : 'text-ink-900')}>{brl(l.resultado)}</td>
                        <td className={cn(td, 'tabular text-right font-semibold')}>{brl(l.saldo)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          </>
        )}

      <Card>
        <CardHeader title="Títulos que entram na PDD no mês" subtitle={`Somente títulos em aberto que completam ${r?.dias_pdd ?? 180} dias de vencido no mês escolhido. Meses futuros mostram o que está por entrar.`}
          action={<div className="flex items-center gap-2">
            <Select value={mes} onChange={(e) => setMes(e.target.value)} className="w-40" aria-label="Mês de entrada">
              {opcoes.map((m) => <option key={m} value={m}>{monthShort(m)}{m > `${hoje.slice(0, 7)}-01` ? ' (futuro)' : ''}</option>)}
            </Select>
            <Button size="sm" onClick={() => void exportar(titulos.data ?? [])} disabled={!titulos.data?.length}><Download className="size-4" aria-hidden />Exportar</Button>
          </div>} />
        <div className="overflow-x-auto px-2 pb-2 pt-2">
          {titulos.isLoading ? <Spinner /> : (titulos.data ?? []).length === 0
            ? <p className="py-8 text-center text-[13px] text-ink-500">Nenhum título em aberto completa {r?.dias_pdd ?? 180} dias neste mês.</p>
            : (
              <table className="w-full text-[13px]">
                <thead><tr className="border-b border-ink-100">
                  <th className={th}>Cliente</th><th className={th}>NF</th><th className={th}>Vencimento</th><th className={th}>Completa {r?.dias_pdd ?? 180} dias</th>
                  <th className={cn(th, 'text-right')}>Valor provisionado</th><th className={th}>Situação</th><th className={th} />
                </tr></thead>
                <tbody>
                  {(titulos.data ?? []).map((t, i) => (
                    <tr key={`${t.nota_fiscal}-${i}`} className="border-b border-ink-100 last:border-0">
                      <td className={td}><button onClick={() => open(t.cnpj)} className="text-left font-medium hover:text-brand-700 hover:underline">{t.cliente}</button>{t.numero_contrato && <div className="tabular text-[12px] text-ink-500">{t.numero_contrato}</div>}</td>
                      <td className={cn(td, 'tabular')}>{rotuloNota(t.nota_fiscal) ?? '—'}</td>
                      <td className={cn(td, 'tabular')}>{dateBR(t.vencimento)}</td>
                      <td className={cn(td, 'tabular')}>{dateBR(t.cruza)}</td>
                      <td className={cn(td, 'tabular text-right')}>{brl(t.base)}</td>
                      <td className={td}>
                        <Badge tone={t.situacao_pdd === 'aberto' ? 'warn' : t.situacao_pdd === 'perda' ? 'danger' : t.situacao_pdd === 'pago' ? 'ok' : 'brand'}>
                          {SITUACAO_PDD[t.situacao_pdd]}{t.situacao_pdd === 'pago' && t.ultimo_recebimento ? ` · ${dateBR(t.ultimo_recebimento)}` : ''}{t.situacao_pdd === 'perda' && t.perda_mes ? ` · ${monthShort(t.perda_mes)}` : ''}
                        </Badge>
                      </td>
                      <td className={td}>
                        {t.recuperacao_judicial && <Badge tone="dark" title="Recuperação judicial"><Gavel className="size-3" aria-hidden />RJ</Badge>}
                        {t.em_cartorio && <Badge tone="brand" className="ml-1"><Landmark className="size-3" aria-hidden />Cartório</Badge>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
        </div>
      </Card>

      <p className="rounded-lg bg-brand-50 px-4 py-3 text-[13px] text-ink-600">
        <b>Como é calculado:</b> o título entra na provisão quando completa {r?.dias_pdd ?? 180} dias de vencido (valor da conta, menos o que já tinha sido recebido antes disso). Nos meses seguintes, o que for pago ou reconhecido como perda abate a provisão (recebimento parcial aparece à parte e nunca conta como pago); o saldo parte do valor
        informado em Configurações → Parâmetros → PDD. Confira os primeiros meses com a planilha antes de adotar: o cálculo depende do Contas a Receber completo (com data do último recebimento).
      </p>
    </div>
  )
}

const SITUACAO_PDD: Record<PddTitulo['situacao_pdd'], string> = { aberto: 'Em aberto', parcial: 'Recebido parcialmente', pago: 'Pago', perda: 'Perda reconhecida' }
const ORIGEM: Record<PerdaLinha['origem'], string> = { planilha: 'Planilha de perdas', cartorio: 'Cartório', omie: 'Omie (conta Perdas)', manual: 'Lançamento manual' }

// ── Perdas reconhecidas ─────────────────────────────────────────────────────
function ListaPerdas() {
  const lista = usePerdas()
  const meses = usePerdasMes()
  const { open } = useClienteDrawer()
  const [busca, setBusca] = useState('')
  const [mes, setMes] = useState('')
  const [origem, setOrigem] = useState('')
  const [cartorio, setCartorio] = useState('')

  const dados = lista.data ?? []
  const filtradas = useMemo(() => {
    const q = busca.trim().toLowerCase()
    return dados.filter((p) => {
      if (q && !(p.cliente ?? '').toLowerCase().includes(q) && !(p.nota_fiscal ?? '').toLowerCase().includes(q) && !(p.descricao ?? '').toLowerCase().includes(q) && !(p.numero_contrato ?? '').toLowerCase().includes(q)) return false
      if (mes && (mes === 'sem' ? p.mes_baixa !== null : p.mes_baixa !== mes)) return false
      if (origem && p.origem !== origem) return false
      if (cartorio && (cartorio === 'sim') !== p.no_cartorio) return false
      return true
    })
  }, [dados, busca, mes, origem, cartorio])

  const ano = todayISO().slice(0, 4)
  const tot = usePerdasTotais().data // totais vêm do banco (vw_perdas_totais)
  const resumo = { total: tot?.total ?? 0, ano: tot?.ano ?? 0, semMes: tot?.sem_mes_qtd ?? 0, semMesValor: tot?.sem_mes_valor ?? 0 }

  if (lista.isLoading || meses.isLoading) return <Spinner />
  if (lista.error) return <ErrorState error={lista.error} retry={() => void lista.refetch()} />
  const porMes = (meses.data ?? []).filter((m) => m.mes).sort((a, b) => (a.mes as string).localeCompare(b.mes as string))
  const grafico = porMes.map((m) => ({ mes: monthShort(m.mes as string), valor: m.valor }))

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Perdas reconhecidas" value={brlCompact(resumo.total)} tone="danger" sub={`${int(dados.length)} notas, todas as fontes`} />
        <Stat label={`Em ${ano}`} value={brlCompact(resumo.ano)} sub="pelo mês da baixa contábil" />
        <Stat label="Sem mês de baixa" value={int(resumo.semMes)} tone={resumo.semMes ? 'warn' : undefined} sub={resumo.semMes ? `${brlCompact(resumo.semMesValor)} sem mês informado` : 'tudo com mês'} onClick={() => setMes((v) => (v === 'sem' ? '' : 'sem'))} active={mes === 'sem'} />
        <Stat label="No cartório" value={int(dados.filter((p) => p.no_cartorio).length)} sub="notas com registro de cartório" onClick={() => setCartorio((v) => (v === 'sim' ? '' : 'sim'))} active={cartorio === 'sim'} />
      </div>

      {grafico.length > 0 && (
        <Card>
          <CardHeader title="Perdas por mês de baixa contábil" />
          <div className="h-56 px-3 pb-3 pt-2">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={grafico}>
                <CartesianGrid vertical={false} stroke="#E9EAEE" />
                <XAxis dataKey="mes" tickLine={false} axisLine={false} fontSize={12} />
                <YAxis tickFormatter={(v) => brlCompact(v as number)} tickLine={false} axisLine={false} fontSize={12} width={64} />
                <Tooltip formatter={(v) => brl(Number(v))} cursor={{ fill: '#EEF3FF' }} />
                <Bar dataKey="valor" name="Perdas" fill="#CB4D00" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-2.5 size-4 text-ink-400" aria-hidden />
          <Input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Cliente, NF ou contrato" className="w-56 pl-8" aria-label="Buscar" />
        </div>
        <Select value={mes} onChange={(e) => setMes(e.target.value)} className="w-40" aria-label="Mês da baixa">
          <option value="">Todo mês</option>{[...porMes].reverse().map((m) => <option key={m.mes} value={m.mes as string}>{monthShort(m.mes as string)}</option>)}<option value="sem">Sem mês</option>
        </Select>
        <Select value={origem} onChange={(e) => setOrigem(e.target.value)} className="w-52" aria-label="Fonte"><option value="">Toda fonte</option>{Object.entries(ORIGEM).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>
        <Select value={cartorio} onChange={(e) => setCartorio(e.target.value)} className="w-44" aria-label="Cartório"><option value="">Cartório: todos</option><option value="sim">No cartório</option><option value="nao">Fora do cartório</option></Select>
        <span className="ml-auto text-[13px] text-ink-500">{int(filtradas.length)} de {int(dados.length)} · {brl(filtradas.reduce((s, p) => s + p.valor, 0))}</span>
        <Button size="sm" onClick={() => void exportarXlsx('profin-perdas', filtradas, [
          { titulo: 'Cliente', valor: (p) => p.cliente, largura: 36 }, { titulo: 'NF', valor: (p) => p.nota_fiscal }, { titulo: 'Contrato', valor: (p) => p.numero_contrato },
          { titulo: 'Vencimento', valor: (p) => p.vencimento }, { titulo: 'Valor', valor: (p) => p.valor }, { titulo: 'Mês da baixa', valor: (p) => p.mes_baixa?.slice(0, 7) },
          { titulo: 'Fonte', valor: (p) => ORIGEM[p.origem] }, { titulo: 'No cartório', valor: (p) => (p.no_cartorio ? 'Sim' : 'Não') },
        ], 'Perdas')}><Download className="size-4" aria-hidden />Exportar</Button>
      </div>

      <Card>
        <div className="overflow-x-auto">
          <table className="w-full text-[13px]">
            <thead><tr className="border-b border-ink-100 bg-brand-25">
              <th className={th}>Cliente</th><th className={th}>NF</th><th className={th}>Vencimento</th><th className={cn(th, 'text-right')}>Valor</th><th className={th}>Mês da baixa</th><th className={th}>Fonte</th><th className={th}>Cartório</th>
            </tr></thead>
            <tbody>
              {filtradas.map((p) => (
                <tr key={p.nota_fiscal ?? `m${p.lancamento_id}`} className="border-b border-ink-100 last:border-0 hover:bg-brand-25">
                  <td className={td}>{p.cnpj ? <button onClick={() => open(p.cnpj as string)} className="text-left font-medium hover:text-brand-700 hover:underline">{p.cliente}</button> : <span className="font-medium">{p.cliente ?? '—'}</span>}{p.numero_contrato && <div className="tabular text-[12px] text-ink-500">{p.numero_contrato}</div>}</td>
                  <td className={cn(td, 'tabular')}>{rotuloNota(p.nota_fiscal) ?? '—'}{p.descricao && <div className="max-w-56 truncate text-[12px] font-sans text-ink-500" title={p.descricao}>{p.descricao}</div>}</td>
                  <td className={cn(td, 'tabular')}>{dateBR(p.vencimento)}</td>
                  <td className={cn(td, 'tabular text-right')}>{brl(p.valor)}</td>
                  <td className={td}>{p.mes_baixa ? monthShort(p.mes_baixa) : <Badge tone="warn">sem mês</Badge>}</td>
                  <td className={td}><Badge tone={p.origem === 'planilha' ? 'brand' : 'neutral'}>{ORIGEM[p.origem]}</Badge></td>
                  <td className={td}>{p.no_cartorio ? <Badge tone="brand"><Landmark className="size-3" aria-hidden />{p.protestado_sustado === 'sustado' ? 'Sustado' : p.protestado_sustado === 'protestado' ? 'Protestado' : 'Enviado'}</Badge> : <span className="text-ink-400">—</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {filtradas.length === 0 && <Empty title="Nenhuma perda neste filtro">Importe a planilha “Gestão de Perdas e PDD” em Importações, ou marque a perda direto no Cartório.</Empty>}
      </Card>
    </div>
  )
}

/** Títulos em aberto que completam os dias da PDD nos próximos 30 dias: dá tempo de cobrar antes de virarem provisão. */
function EntramEm30({ dias }: { dias: number }) {
  const hoje = todayISO()
  const mes = `${hoje.slice(0, 7)}-01`
  const a = usePddTitulos(mes); const b = usePddTitulos(addMonthsISO(mes, 1))
  const limite = new Date(hoje + 'T00:00:00'); limite.setDate(limite.getDate() + 30)
  const ate = limite.toISOString().slice(0, 10)
  const lista = useMemo(() => [...(a.data ?? []), ...(b.data ?? [])].filter((t) => t.cruza > hoje && t.cruza <= ate).sort((x, y) => x.cruza.localeCompare(y.cruza)), [a.data, b.data, hoje, ate])
  if (!lista.length) return null
  return (
    <Card>
      <CardHeader title={`Completam ${dias} dias nos próximos 30 dias`} subtitle="Cobre antes: depois dessa data o título entra na provisão da PDD." />
      <div className="overflow-x-auto px-4 pb-3">
        <table className="w-full text-[13px]">
          <thead><tr><th className={th}>Cliente</th><th className={th}>NF</th><th className={th}>Vencimento</th><th className={th}>Completa em</th><th className={cn(th, 'text-right')}>A receber</th></tr></thead>
          <tbody>{lista.slice(0, 15).map((t) => (
            <tr key={`${t.nota_fiscal}-${t.cruza}`} className="border-t border-ink-100">
              <td className={td}>{t.cliente}{t.em_cartorio && <Badge tone="neutral" className="ml-1.5">cartório</Badge>}</td><td className={td}>{rotuloNota(t.nota_fiscal)}</td>
              <td className={td}>{dateBR(t.vencimento)}</td><td className={td}>{dateBR(t.cruza)}</td><td className={cn(td, 'tabular text-right')}>{brl(t.valor_a_receber)}</td>
            </tr>))}</tbody>
        </table>
        {lista.length > 15 && <p className="pt-1.5 text-[12px] text-ink-500">E mais {lista.length - 15} título(s): veja a lista completa da PDD abaixo, no mês em que entram.</p>}
      </div>
    </Card>
  )
}
