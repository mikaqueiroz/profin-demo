import { useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { BadgeCheck, Download, Plus, Search } from 'lucide-react'
import { useAuth } from '@/auth/AuthProvider'
import { useParametros } from '@/data/queries'
import { useConcessoes, useConcessoesMensal, type Concessao, type PendenciaConcessao } from '@/data/concessoes'
import { Badge, Button, Card, CardHeader, Empty, ErrorState, Input, PageHeader, Select, Spinner, Stat, td, th } from '@/components/ui'
import { LinkInterno } from '@/components/links'
import { rotaContrato } from '@/lib/rotas'
import { ConcessaoForm } from '@/features/concessao/ConcessaoForm'
import { ConcessaoDrawer } from '@/features/concessao/ConcessaoDrawer'
import { AlcadaBadge, BlocoBadge, PENDENCIA_LABEL, SITUACAO_LABEL, SituacaoBadge, vigenciaTom } from '@/features/concessao/shared'
import { brl, brlCompact, cn, int, MESES, monthShort, pct, todayISO } from '@/lib/format'
import { exportarXlsx } from '@/lib/exportXlsx'

const ABAS = [
  { id: 'pendencias', label: 'Pendências' },
  { id: 'registro', label: 'Registro de casos' },
  { id: 'painel', label: 'Painel' },
  { id: 'regras', label: 'Regras e alçadas' },
] as const
type Aba = (typeof ABAS)[number]['id']

const ORDEM_PENDENCIA: PendenciaConcessao[] = ['aprovar_financeiro', 'aprovar_diretoria', 'finalizar', 'dar_ciente', 'reavaliar']
const mesAno = (iso: string) => `${MESES[Number(iso.slice(5, 7)) - 1]}/${iso.slice(2, 4)}`
const periodo = (c: Concessao) => (c.qtd_parcelas === 1 ? mesAno(c.mes_inicio) : `${mesAno(c.mes_inicio)} a ${mesAno(c.mes_fim)}`)
const pctTxt = (p: number) => `${(p * 100).toFixed(p * 100 % 1 === 0 ? 0 : 1).replace('.', ',')}%`

export default function Concessoes() {
  const { data, isLoading, error, refetch } = useConcessoes()
  const { can } = useAuth()
  const [params, setParams] = useSearchParams()
  const aba = (ABAS.find((a) => a.id === params.get('aba'))?.id ?? 'pendencias') as Aba
  const trocar = (id: Aba) => setParams((p) => { p.set('aba', id); return p })
  const [novo, setNovo] = useState(false)
  const [aberta, setAberta] = useState<number | null>(null)

  const todas = data ?? []
  const resumo = useMemo(() => {
    const vigentes = todas.filter((c) => ['aprovada', 'finalizada'].includes(c.situacao) && c.vigencia === 'Ativo')
    return {
      pendentes: todas.filter((c) => c.pendencia_tipo).length,
      decisao: todas.filter((c) => c.situacao === 'aguardando_financeiro' || c.situacao === 'aguardando_diretoria').length,
      ciente: todas.filter((c) => c.pendencia_tipo === 'dar_ciente').length,
      vigentes: vigentes.length,
      descontoMes: vigentes.reduce((s, c) => s + c.desconto_mes, 0),
      reavaliar: todas.filter((c) => c.pendencia_tipo === 'reavaliar').length,
    }
  }, [todas])

  if (isLoading) return <Spinner />
  if (error) return <ErrorState error={error} retry={() => void refetch()} />

  return (
    <div>
      <PageHeader title="Descontos e isenções"
        subtitle="Pedidos de desconto e isenção com enquadramento automático da alçada, aprovação pelos logins do Financeiro e da Diretoria e finalização sinalizada ao time."
        actions={can('concessoes') && <Button variant="primary" onClick={() => setNovo(true)}><Plus className="size-4" aria-hidden />Nova concessão</Button>} />

      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Stat label="Pendências" value={int(resumo.pendentes)} sub="ações em aberto" tone={resumo.pendentes ? 'warn' : undefined} onClick={() => trocar('pendencias')} active={aba === 'pendencias'} />
        <Stat label="Aguardando decisão" value={int(resumo.decisao)} sub="Financeiro ou Diretoria" tone={resumo.decisao ? 'warn' : undefined} />
        <Stat label="Finalizadas: ciente" value={int(resumo.ciente)} sub="o time precisa ver" tone={resumo.ciente ? 'brand' : undefined} />
        <Stat label="Em vigência" value={int(resumo.vigentes)} sub="concessões ativas hoje" />
        <Stat label="Desconto em vigor" value={brlCompact(resumo.descontoMes)} sub="Prometa deixa de receber por mês" />
      </div>

      <div className="mb-4 flex gap-1 overflow-x-auto border-b border-ink-100" role="tablist">
        {ABAS.map((a) => (
          <button key={a.id} role="tab" aria-selected={aba === a.id} onClick={() => trocar(a.id)}
            className={cn('-mb-px whitespace-nowrap border-b-2 px-4 py-2 text-sm font-medium', aba === a.id ? 'border-brand-600 text-brand-700' : 'border-transparent text-ink-500 hover:text-ink-900')}>
            {a.label}
          </button>
        ))}
      </div>

      {aba === 'pendencias' && <Pendencias lista={todas} onAbrir={setAberta} />}
      {aba === 'registro' && <Registro lista={todas} onAbrir={setAberta} />}
      {aba === 'painel' && <Painel />}
      {aba === 'regras' && <Regras />}

      <ConcessaoForm open={novo} onClose={() => setNovo(false)} onCriada={(id) => { setNovo(false); setAberta(id) }} />
      <ConcessaoDrawer id={aberta} onClose={() => setAberta(null)} />
    </div>
  )
}

// ── Pendências ──────────────────────────────────────────────────────────────
function Pendencias({ lista, onAbrir }: { lista: Concessao[]; onAbrir: (id: number) => void }) {
  const grupos = ORDEM_PENDENCIA.map((t) => ({ t, itens: lista.filter((c) => c.pendencia_tipo === t) })).filter((g) => g.itens.length)
  if (!grupos.length) return <Empty icon={<BadgeCheck className="size-8 text-brand-600" />} title="Nada pendente">Todas as concessões estão decididas, finalizadas e reavaliadas.</Empty>
  return (
    <div className="space-y-4">
      {grupos.map(({ t, itens }) => (
        <Card key={t}>
          <CardHeader title={<span className="flex items-center gap-2">{PENDENCIA_LABEL[t].titulo}<Badge tone={t === 'dar_ciente' ? 'brand' : 'warn'}>{itens.length}</Badge></span>} subtitle={PENDENCIA_LABEL[t].acao} />
          <ul className="mt-2 divide-y divide-ink-100">
            {itens.map((c) => (
              <li key={c.id}>
                <button onClick={() => onAbrir(c.id)} className="flex w-full flex-wrap items-center justify-between gap-x-4 gap-y-1 px-5 py-2.5 text-left hover:bg-ink-100">
                  <span className="min-w-0">
                    <span className="font-medium">{c.cliente_nome}</span>
                    <span className="tabular ml-2 text-[12px] text-ink-500">{c.contrato ?? 'sem contrato'}</span>
                  </span>
                  <span className="tabular flex items-center gap-2 text-[13px] text-ink-600">
                    {c.tipo === 'Isenção total' ? 'Isenção total' : pctTxt(c.pct)} · {periodo(c)} · {brl(c.desconto_mes)}/mês
                    <AlcadaBadge alcada={c.alcada} curto />
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </Card>
      ))}
    </div>
  )
}

// ── Registro de casos ───────────────────────────────────────────────────────
function Registro({ lista, onAbrir }: { lista: Concessao[]; onAbrir: (id: number) => void }) {
  const [params] = useSearchParams()
  const [busca, setBusca] = useState(() => params.get('busca') ?? '')
  const [situacao, setSituacao] = useState('')
  const [bloco, setBloco] = useState('')
  const [origem, setOrigem] = useState('')
  const [vigencia, setVigencia] = useState('')

  const filtradas = useMemo(() => {
    const q = busca.trim().toLowerCase()
    return lista.filter((c) => {
      if (q && !c.cliente_nome.toLowerCase().includes(q) && !(c.contrato ?? '').toLowerCase().includes(q) && !(c.cnpj ?? '').includes(q.replace(/\D/g, '') || '§')) return false
      if (situacao && c.situacao !== situacao) return false
      if (bloco && (bloco === 'hist' ? c.bloco !== null : c.bloco !== bloco)) return false
      if (origem && c.origem !== origem) return false
      if (vigencia && c.vigencia !== vigencia) return false
      return true
    })
  }, [lista, busca, situacao, bloco, origem, vigencia])

  const total = filtradas.filter((c) => ['aprovada', 'finalizada'].includes(c.situacao)).reduce((s, c) => s + c.total_concedido, 0)
  const exportar = () => exportarXlsx('profin-descontos-isencoes', filtradas, [
    { titulo: '#', valor: (c) => c.id }, { titulo: 'Contrato', valor: (c) => c.contrato }, { titulo: 'Cliente', valor: (c) => c.cliente_nome, largura: 36 }, { titulo: 'CNPJ', valor: (c) => c.cnpj },
    { titulo: 'Bloco', valor: (c) => c.bloco }, { titulo: 'Tipo', valor: (c) => c.tipo }, { titulo: '% desconto', valor: (c) => c.pct }, { titulo: 'Parcelas', valor: (c) => c.qtd_parcelas },
    { titulo: 'Início', valor: (c) => c.mes_inicio.slice(0, 7) }, { titulo: 'Fim (prev.)', valor: (c) => c.mes_fim.slice(0, 7) }, { titulo: 'Módulo(s)', valor: (c) => c.modulos, largura: 30 },
    { titulo: 'Valor original/mês', valor: (c) => c.valor_original }, { titulo: 'Desconto/mês', valor: (c) => c.desconto_mes }, { titulo: 'Total concedido', valor: (c) => c.total_concedido },
    { titulo: 'Origem', valor: (c) => c.origem }, { titulo: 'Solicitante', valor: (c) => c.solicitante }, { titulo: 'Alçada', valor: (c) => c.alcada }, { titulo: 'Situação', valor: (c) => SITUACAO_LABEL[c.situacao] },
    { titulo: 'Vigência', valor: (c) => c.vigencia }, { titulo: 'Finalizada em', valor: (c) => c.finalizada_em?.slice(0, 10) },
  ], 'Registro de casos')

  return (
    <>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-2.5 size-4 text-ink-400" aria-hidden />
          <Input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Cliente, contrato ou CNPJ" className="w-60 pl-8" aria-label="Buscar" />
        </div>
        <Select value={situacao} onChange={(e) => setSituacao(e.target.value)} className="w-52" aria-label="Situação"><option value="">Toda situação</option>{Object.entries(SITUACAO_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>
        <Select value={bloco} onChange={(e) => setBloco(e.target.value)} className="w-40" aria-label="Bloco"><option value="">Todo bloco</option><option value="A">Bloco A</option><option value="B">Bloco B</option><option value="C">Bloco C · novo contrato</option><option value="hist">Histórico</option></Select>
        <Select value={origem} onChange={(e) => setOrigem(e.target.value)} className="w-40" aria-label="Origem"><option value="">Toda origem</option><option>CX</option><option>Comercial</option><option>Marketing</option></Select>
        <Select value={vigencia} onChange={(e) => setVigencia(e.target.value)} className="w-40" aria-label="Vigência"><option value="">Toda vigência</option><option value="Ativo">Em vigência</option><option value="Futuro">Futuro</option><option value="Encerrado">Encerrado</option></Select>
        <span className="ml-auto text-[13px] text-ink-500">{int(filtradas.length)} de {int(lista.length)} · {brl(total)} concedidos</span>
        <Button size="sm" onClick={() => void exportar()}><Download className="size-4" aria-hidden />Exportar</Button>
      </div>
      <Card>
        <div className="overflow-x-auto">
          <table className="w-full text-[13px]">
            <thead><tr className="border-b border-ink-100">
              <th className={th}>Cliente</th><th className={th}>Contrato</th><th className={th}>Bloco</th><th className={th}>Condição</th><th className={th}>Período</th>
              <th className={cn(th, 'text-right')}>Desconto/mês</th><th className={cn(th, 'text-right')}>Total</th><th className={th}>Origem</th><th className={th}>Alçada</th><th className={th}>Situação</th><th className={th}>Vigência</th>
            </tr></thead>
            <tbody>
              {filtradas.map((c) => (
                <tr key={c.id} className="cursor-pointer border-b border-ink-100 last:border-0 hover:bg-ink-100" onClick={() => onAbrir(c.id)}>
                  <td className={cn(td, 'max-w-60 truncate font-medium')} title={c.cliente_nome}>{c.cliente_nome}</td>
                  <td className={cn(td, 'tabular')}>{c.contrato ? <LinkInterno to={rotaContrato(c.contrato)} seta={false}>{c.contrato}</LinkInterno> : '—'}</td>
                  <td className={td}><BlocoBadge bloco={c.bloco} /></td>
                  <td className={cn(td, 'tabular whitespace-nowrap')}>{c.tipo === 'Isenção total' ? 'Isenção' : pctTxt(c.pct)} · {c.qtd_parcelas}×</td>
                  <td className={cn(td, 'tabular whitespace-nowrap')}>{periodo(c)}</td>
                  <td className={cn(td, 'tabular text-right')}>{brl(c.desconto_mes)}</td>
                  <td className={cn(td, 'tabular text-right')}>{brl(c.total_concedido)}</td>
                  <td className={td}>{c.origem}</td>
                  <td className={td}><AlcadaBadge alcada={c.alcada} curto /></td>
                  <td className={td}><span className="flex items-center gap-1"><SituacaoBadge situacao={c.situacao} />{c.pendencia_tipo === 'dar_ciente' && <Badge tone="brand" title="Finalizada: o time precisa dar ciente">novo</Badge>}</span></td>
                  <td className={td}><Badge tone={vigenciaTom(c.vigencia)}>{c.vigencia === 'Ativo' ? 'Em vigência' : c.vigencia}</Badge></td>
                </tr>
              ))}
              {filtradas.length === 0 && <tr><td colSpan={11} className="py-10 text-center text-ink-500">Nenhuma concessão com estes filtros.</td></tr>}
            </tbody>
          </table>
        </div>
      </Card>
    </>
  )
}

// ── Painel (o dashboard da planilha) ────────────────────────────────────────
function Painel() {
  const ano = todayISO().slice(0, 4)
  const [de, setDe] = useState(`${ano}-01`)
  const [ate, setAte] = useState(`${ano}-12`)
  const [origem, setOrigem] = useState('')
  const { data, isLoading, error, refetch } = useConcessoesMensal(`${de}-01`, `${ate}-01`, origem)
  if (isLoading) return <Spinner />
  if (error) return <ErrorState error={error} retry={() => void refetch()} />
  const linhas = data ?? []
  const meses = linhas.filter((l) => l.mes)
  const tot = linhas.find((l) => !l.mes)
  const grafico = meses.map((l) => ({ mes: monthShort(l.mes as string), desconto: l.desconto_concedido }))

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-1.5 text-[13px] text-ink-600">De <Input type="month" value={de} onChange={(e) => setDe(e.target.value)} className="w-40" /></label>
        <label className="flex items-center gap-1.5 text-[13px] text-ink-600">até <Input type="month" value={ate} onChange={(e) => setAte(e.target.value)} className="w-40" /></label>
        <Select value={origem} onChange={(e) => setOrigem(e.target.value)} className="w-44" aria-label="Origem"><option value="">Toda origem</option><option>CX</option><option>Comercial</option><option>Marketing</option></Select>
        <span className="text-[12px] text-ink-500">Conta o que foi aprovado, pelo mês em que foi concedido.</span>
      </div>
      {!tot ? <Empty title="Sem concessões aprovadas no período">Ajuste as datas ou a origem.</Empty> : (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Stat label="Contratos" value={int(tot.contratos)} />
            <Stat label="Desconto concedido" value={brlCompact(tot.desconto_concedido)} sub={`de ${brlCompact(tot.valor_original)} no valor original`} />
            <Stat label="% desconto médio" value={pct(tot.pct_medio)} sub={`período médio ${String(tot.periodo_medio).replace('.', ',')} meses`} />
            <Stat label="% desconto efetivo" value={pct(tot.pct_efetivo)} sub="concedido ÷ ARR retido" />
            <Stat label="MRR retido" value={brlCompact(tot.mrr_retido)} tone="brand" />
            <Stat label="ARR retido" value={brlCompact(tot.arr_retido)} tone="brand" />
          </div>
          <Card>
            <CardHeader title="Desconto concedido por mês" />
            <div className="h-64 px-3 pb-3 pt-2">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={grafico}>
                  <CartesianGrid vertical={false} stroke="#E9EAEE" />
                  <XAxis dataKey="mes" tickLine={false} axisLine={false} fontSize={12} />
                  <YAxis tickFormatter={(v) => brlCompact(v as number)} tickLine={false} axisLine={false} fontSize={12} width={64} />
                  <Tooltip formatter={(v) => brl(Number(v))} cursor={{ fill: '#EEF3FF' }} />
                  <Bar dataKey="desconto" name="Desconto concedido" fill="#043AD1" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </Card>
          <Card>
            <CardHeader title="Análise mensal" />
            <div className="overflow-x-auto px-2 pb-2 pt-2">
              <table className="w-full text-[13px]">
                <thead><tr className="border-b border-ink-100">
                  <th className={th}>Mês</th><th className={cn(th, 'text-right')}>Contratos</th><th className={cn(th, 'text-right')}>Desconto concedido</th><th className={cn(th, 'text-right')}>Valor original</th>
                  <th className={cn(th, 'text-right')}>% médio</th><th className={cn(th, 'text-right')}>Período médio</th><th className={cn(th, 'text-right')}>MRR retido</th><th className={cn(th, 'text-right')}>ARR retido</th><th className={cn(th, 'text-right')}>% efetivo</th>
                </tr></thead>
                <tbody>
                  {linhas.map((l) => (
                    <tr key={l.mes ?? 'total'} className={cn('border-b border-ink-100 last:border-0', !l.mes && 'bg-brand-50 font-semibold')}>
                      <td className={td}>{l.mes ? monthShort(l.mes) : 'Total'}</td>
                      <td className={cn(td, 'tabular text-right')}>{int(l.contratos)}</td>
                      <td className={cn(td, 'tabular text-right')}>{brl(l.desconto_concedido)}</td>
                      <td className={cn(td, 'tabular text-right')}>{brl(l.valor_original)}</td>
                      <td className={cn(td, 'tabular text-right')}>{pct(l.pct_medio)}</td>
                      <td className={cn(td, 'tabular text-right')}>{String(l.periodo_medio).replace('.', ',')}</td>
                      <td className={cn(td, 'tabular text-right')}>{brl(l.mrr_retido)}</td>
                      <td className={cn(td, 'tabular text-right')}>{brl(l.arr_retido)}</td>
                      <td className={cn(td, 'tabular text-right')}>{pct(l.pct_efetivo)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        </>
      )}
    </div>
  )
}

// ── Regras e alçadas (matriz de referência, lida dos parâmetros) ────────────
function Regras() {
  const { data } = useParametros()
  const v = (k: string) => Number((data ?? []).find((p) => p.chave === k)?.valor ?? 0)
  const P = (k: string) => `${Math.round(v(k) * 100)}%`
  const R = (k: string) => brl(v(k))
  const fator = v('concessao_fidelidade_fator')

  const Cel = ({ tom, titulo, sub }: { tom: 'ok' | 'warn' | 'danger'; titulo: string; sub: string }) => (
    <td className="p-2">
      <div className={cn('rounded-xl px-3 py-3 text-center', tom === 'ok' ? 'bg-cyan-50 text-cyan-900' : tom === 'warn' ? 'bg-orange-50 text-orange-900' : 'bg-danger-50 text-danger-700')}>
        <div className="font-medium">{titulo}</div><div className="text-[12px]">{sub}</div>
      </div>
    </td>
  )
  return (
    <div className="space-y-4">
      <Card>
        <CardHeader title="Matriz de referência" subtitle="Os limites vêm dos parâmetros (Configurações → Descontos e isenções) e valem para o enquadramento automático." />
        <div className="overflow-x-auto px-3 pb-3 pt-2">
          <table className="w-full min-w-[720px] text-[13px]">
            <thead><tr><th className={th}>Situação</th><th className={cn(th, 'text-center')}>Com fidelidade {fator}×</th><th className={cn(th, 'text-center')}>Sem fidelidade</th></tr></thead>
            <tbody>
              <tr className="border-t border-ink-100">
                <td className="p-3"><div className="font-medium">Bloco A · MRR até {R('concessao_a_mrr_max')}</div><div className="text-ink-600">Cliente não usa / não vê valor. Até {P('concessao_a_desc_max')} por {v('concessao_a_meses_desc')} meses ou isenção total por até {v('concessao_a_meses_isencao')} meses.</div></td>
                <Cel tom="ok" titulo="CX + Ger. CX" sub="aprova direto + coberturas" /><Cel tom="ok" titulo="CX + Ger. CX" sub="aprova direto + coberturas" />
              </tr>
              <tr className="border-t border-ink-100">
                <td className="p-3"><div className="font-medium">Bloco B · qualquer MRR</div><div className="text-ink-600">Problemas financeiros, preço ou concorrência. Até {P('concessao_b_desc_curto')} por {v('concessao_b_meses_curto')} meses ou {P('concessao_b_desc_longo')} por {v('concessao_b_meses_longo')} meses.</div></td>
                <Cel tom="ok" titulo="CX + Ger. CX" sub="aprova direto + aditivo" /><Cel tom="warn" titulo="Financeiro" sub="aprovação prévia" />
              </tr>
              <tr className="border-t border-ink-100">
                <td className="p-3"><div className="font-medium">Bloco C · novo contrato</div><div className="text-ink-600">Negociação comercial na venda de um novo contrato; só com a origem da solicitação Comercial.</div></td>
                <Cel tom="warn" titulo="Financeiro" sub="aprovação prévia" /><Cel tom="warn" titulo="Financeiro" sub="aprovação prévia" />
              </tr>
              <tr className="border-t border-ink-100">
                <td className="p-3"><div className="font-medium">Fora das regras acima</div><div className="text-ink-600">Isenção maior que o período pré-aprovado; MRR superior a {R('concessao_a_mrr_max')} no Bloco A.</div></td>
                <Cel tom="warn" titulo="Financeiro" sub="aprovação prévia" /><Cel tom="warn" titulo="Financeiro" sub="aprovação prévia" />
              </tr>
              <tr className="border-t border-ink-100">
                <td className="p-3"><div className="font-medium">Grandes exceções</div><div className="text-ink-600">Isenção por mais de {v('concessao_dupla_isencao_meses')} meses; reincidência do cliente em {v('concessao_janela_meses')} meses; MRR acima de {R('concessao_dupla_mrr')}.</div></td>
                <Cel tom="danger" titulo="Financeiro + Diretoria" sub="dupla aprovação" /><Cel tom="danger" titulo="Financeiro + Diretoria" sub="dupla aprovação" />
              </tr>
            </tbody>
          </table>
        </div>
      </Card>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader title="Como o fluxo funciona" />
          <ol className="list-decimal space-y-1.5 px-9 pb-4 pt-2 text-[13px] text-ink-700">
            <li><b>Nova concessão:</b> escolha o contrato importado do Omie; cliente, CNPJ e MRR vêm dele.</li>
            <li><b>Enquadramento automático</b> mostra se o CX aprova direto, se vai ao Financeiro ou à dupla aprovação.</li>
            <li>Dentro da alçada do CX, a concessão já nasce <b>aprovada</b>. Fora dela, fica aguardando o login do <b>Financeiro</b> (e, na dupla aprovação, o da <b>Diretoria</b>).</li>
            <li>Aprovada, o Financeiro registra as condições no contrato (aditivo no Bloco B), ajusta o faturamento e marca <b>Finalizada</b>: o time é sinalizado e dá <b>ciente</b>.</li>
            <li>No fim do período a <b>reavaliação é obrigatória</b>: propor fidelidade, encerrar sem prorrogar ou exigir fidelidade em novo pedido.</li>
          </ol>
        </Card>
        <Card>
          <CardHeader title="Contrapartidas" />
          <ul className="list-disc space-y-1.5 px-9 pb-4 pt-2 text-[13px] text-ink-700">
            <li><b>Bloco A:</b> sem fidelidade agora; reuniões de cobertura com CX e/ou implantação durante o período são obrigatórias.</li>
            <li><b>Bloco B:</b> fidelidade mínima de {fator}× o período concedido (3 meses de desconto = 6 de fidelidade), formalizada por aditivo, com multa proporcional se cancelar.</li>
            <li><b>Bloco C:</b> novo contrato (negociação comercial), sempre com a origem Comercial e o contexto da negociação; sem fidelidade nem aditivo próprios.</li>
            <li>Qualquer caso fora da alçada precisa de aprovação <b>antes</b> de qualquer proposta ao cliente.</li>
            <li>Quem aprova é definido por login em Configurações → Usuários (coluna “Aprova concessões”).</li>
          </ul>
        </Card>
      </div>
    </div>
  )
}
