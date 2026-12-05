import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { ChevronLeft, ChevronRight, Download, Plus, Trash2 } from 'lucide-react'
import { useAuth } from '@/auth/AuthProvider'
import {
  definirAjusteNota, definirUfFornecedor, getApuracao, removerRegraDifal, salvarRegraDifal, useApuracao, useRegrasDifal,
  type Apuracao, type EntradaApuracao, type SituacaoEntrada, type TratamentoNota,
} from '@/data/apuracao'
import { getNfeMes, getNfseMes, salvarValoresMes, type ValoresMes } from '@/data/fechamentoContabil'
import { linhasGuias, montarAbasApuracao, pontosDeAtencao, SIT_ROTULO } from '@/lib/apuracaoXlsx'
import { exportarXlsxAbas } from '@/lib/exportXlsx'
import { Badge, Button, Card, CardHeader, ErrorState, Field, Input, PageHeader, Select, Spinner, Stat, td, th } from '@/components/ui'
import type { Tone } from '@/components/ui'
import { useToast } from '@/components/Toast'
import { addMonthsISO, brl, cn, competenciaLabel, dateBR, int, todayISO } from '@/lib/format'
import { confirmar } from '@/components/Dialogo'

const num = (s: string) => { const t = s.trim().replace(/\./g, '').replace(',', '.'); if (t === '') return null; const n = Number(t); return Number.isFinite(n) ? n : null }
const txt = (v: number | null | undefined) => (v == null ? '' : String(v).replace('.', ','))
const UFS = ['AC', 'AL', 'AM', 'AP', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MG', 'MS', 'MT', 'PA', 'PB', 'PE', 'PI', 'PR', 'RJ', 'RN', 'RO', 'RR', 'RS', 'SC', 'SE', 'SP', 'TO']
const TOM_SIT: Record<SituacaoEntrada, Tone> = { difal: 'warn', nao_cobrado: 'neutral', dentro_sc: 'ok', sem_efeito: 'neutral', sem_uf: 'danger', cancelada: 'neutral' }
const soDigitos = (s: string | null) => (s ?? '').replace(/\D/g, '')

export default function ApuracaoImpostos() {
  const [competencia, setCompetencia] = useState(addMonthsISO(`${todayISO().slice(0, 7)}-01`, -1))
  const { can } = useAuth()
  const toast = useToast()
  const apuracao = useApuracao(competencia)
  const [exportando, setExportando] = useState(false)
  const podeEditar = can('fechar')
  const a = apuracao.data
  const bloqueio = !a ? 'Carregando…' : !a.base_servicos ? 'Importe o painel de NFS-e do mês no Fechamento contábil.' : a.valores_faltando.length ? `Faltam valores obrigatórios: ${a.valores_faltando.join(', ')}.` : a.entradas_sem_uf ? `Informe o estado de ${a.entradas_sem_uf} fornecedor(es) para fechar o DIFAL.` : null

  const exportar = async () => {
    setExportando(true)
    try {
      const [ap, nfse, saidas] = await Promise.all([getApuracao(competencia), getNfseMes(competencia), getNfeMes(competencia, 'saida')])
      await exportarXlsxAbas(`profin-apuracao-impostos-${competencia.slice(0, 7)}`, montarAbasApuracao(ap, nfse.map((n) => ({ ...n, valor_total: Number(n.valor_total), valor_iss: Number(n.valor_iss) })), saidas))
    } catch (e) { toast(e instanceof Error ? e.message : 'Falha ao exportar a apuração', 'error') } finally { setExportando(false) }
  }

  return (
    <div>
      <PageHeader title="Apuração de impostos" subtitle="ISS, ICMS (DIFAL), PIS e COFINS do mês, para conferir com a Contabix: o que hoje se monta na planilha “Apuração Impostos Federal_Estadual e Municipal”."
        actions={<Button variant="primary" loading={exportando} disabled={!a || !!bloqueio} title={bloqueio ?? undefined} onClick={() => void exportar()}><Download className="size-4" aria-hidden />Exportar planilha da apuração</Button>} />
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div className="flex items-center rounded-lg border border-ink-200">
          <button aria-label="Mês anterior" onClick={() => setCompetencia(addMonthsISO(competencia, -1))} className="rounded-l-lg p-2 hover:bg-ink-100"><ChevronLeft className="size-4" /></button>
          <span className="min-w-40 text-center text-sm font-medium">{competenciaLabel(competencia)}</span>
          <button aria-label="Próximo mês" onClick={() => setCompetencia(addMonthsISO(competencia, 1))} className="rounded-r-lg p-2 hover:bg-ink-100"><ChevronRight className="size-4" /></button>
        </div>
        {a && <p className="text-[13px] text-ink-500">Prazo de envio à Contabix: <b>{dateBR(a.prazo_contabix)}</b>. As NFS-e e as NF-e vêm dos relatórios importados no <Link to="/fechamento-contabil" className="text-brand-700 hover:underline">Fechamento contábil</Link>.</p>}
      </div>
      {apuracao.isLoading ? <Spinner /> : apuracao.error || !a ? <ErrorState error={apuracao.error} retry={() => void apuracao.refetch()} /> : (
        <div className="space-y-4">
          {!a.base_servicos && <div className="rounded-lg border border-orange-200 bg-orange-50 px-4 py-3 text-[13px] text-orange-900">Não há NFS-e importadas para {competenciaLabel(competencia)}. Importe o painel de NFS-e (e as NF-e de entrada e saída) em <Link to="/fechamento-contabil" className="font-medium underline">Fechamento contábil</Link>; a apuração usa os mesmos relatórios.</div>}
          <Guias a={a} />
          <Informados key={competencia + String(apuracao.dataUpdatedAt)} a={a} competencia={competencia} podeEditar={podeEditar} />
          {a.entradas_sem_uf > 0 && <SemEstado a={a} competencia={competencia} podeEditar={podeEditar} />}
          <Entradas a={a} competencia={competencia} podeEditar={podeEditar} />
          <Atencao a={a} />
          <Regras podeEditar={podeEditar} />
        </div>
      )}
    </div>
  )
}

// ── Guias ──
function Guias({ a }: { a: Apuracao }) {
  const linhas = linhasGuias(a)
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Total a recolher" value={brl(a.total_guias)} sub={`${int(a.nfse_qtd)} NFS-e · ${int(a.entradas_qtd)} NF-e de entrada`} tone="brand" />
        <Stat label="ISS (2%)" value={brl(a.iss)} sub={`base ${brl(a.base_servicos)}`} />
        <Stat label="ICMS + DIFAL" value={brl(a.icms_guia)} sub={a.entradas_sem_uf ? `${int(a.entradas_sem_uf)} compra(s) sem estado` : `DIFAL ${brl(a.difal)}`} tone={a.entradas_sem_uf ? 'warn' : undefined} />
        <Stat label="PIS + COFINS" value={brl(a.pis_c_guia + a.cofins_c_guia + a.pis_nc_guia + a.cofins_nc_guia)} sub={a.pis_nc_saldo_credor + a.cofins_nc_saldo_credor > 0 ? `saldo credor NC ${brl(a.pis_nc_saldo_credor + a.cofins_nc_saldo_credor)}` : 'cumulativo + não cumulativo'} />
      </div>
      <Card>
        <CardHeader title="Resumo das guias" subtitle="Os valores calculados pelo ProFin. A coluna Contabix (abaixo, em “Valores informados”) é para conferir quando as guias voltarem." />
        <div className="overflow-x-auto px-2 pb-3">
          <table className="w-full min-w-[760px] text-[13px]">
            <thead><tr><th className={th}>Tributo</th><th className={cn(th, 'text-right')}>Débito / base</th><th className={cn(th, 'text-right')}>Créditos / deduções</th><th className={cn(th, 'text-right')}>A recolher</th><th className={cn(th, 'text-right')}>Contabix</th><th className={cn(th, 'text-right')}>Diferença</th><th className={th}>Composição</th></tr></thead>
            <tbody>
              {linhas.map((g) => {
                const d = g.contabix == null ? null : Math.round((g.guia - g.contabix) * 100) / 100
                return (
                  <tr key={g.tributo} className="border-t border-ink-100">
                    <td className={cn(td, 'font-medium')}>{g.tributo}</td><td className={cn(td, 'tabular text-right')}>{brl(g.debito)}</td><td className={cn(td, 'tabular text-right')}>{g.creditos ? brl(g.creditos) : '—'}</td>
                    <td className={cn(td, 'tabular text-right font-semibold')}>{brl(g.guia)}</td><td className={cn(td, 'tabular text-right')}>{g.contabix == null ? '—' : brl(g.contabix)}</td>
                    <td className={cn(td, 'tabular text-right')}>{d == null ? '' : <Badge tone={Math.abs(d) < 0.05 ? 'ok' : Math.abs(d) < 1 ? 'warn' : 'danger'}>{brl(d)}</Badge>}</td><td className={cn(td, 'text-[12px] text-ink-500')}>{g.composicao}</td>
                  </tr>
                )
              })}
              <tr className="border-t-2 border-ink-200"><td className={cn(td, 'font-semibold')}>TOTAL</td><td /><td /><td className={cn(td, 'tabular text-right font-semibold')}>{brl(a.total_guias)}</td><td /><td /><td /></tr>
            </tbody>
          </table>
        </div>
        <div className="grid gap-x-6 gap-y-1 border-t border-ink-100 px-5 py-3 text-[12.5px] text-ink-600 sm:grid-cols-2">
          <p>ISS: base {brl(a.base_servicos)} · Prefeitura {a.prefeitura_total == null ? 'não informada' : brl(a.prefeitura_total)}{a.prefeitura_validado ? ' (validada)' : ''} · soma do “Valor ISS” do Omie {brl(a.iss_nfse)}</p>
          <p>Não cumulativo: débito PIS {brl(a.pis_nc_debito)} / COFINS {brl(a.cofins_nc_debito)} (vendas {brl(a.pis_venda)}/{brl(a.cofins_venda)} · multas {brl(a.multas_pis)}/{brl(a.multas_cofins)} · receitas financeiras {brl(a.fin_pis)}/{brl(a.fin_cofins)})</p>
          <p>Créditos das compras: PIS {brl(a.credito_pis)} / COFINS {brl(a.credito_cofins)} ({a.credito_origem === 'entradas' ? 'somados das NF-e de entrada' : 'digitados no fechamento contábil: não há NF-e de entrada importada'})</p>
          <p>Multas recebidas no mês: {int(a.multas_recebidas_qtd)} ({brl(a.multas_recebidas_bruto)} pelo valor bruto) · receitas financeiras: juros e multas {brl(a.fin_juros_multas)}, rendimentos {brl(a.fin_rendimentos)}, descontos {brl(a.fin_descontos)}</p>
        </div>
      </Card>
    </div>
  )
}

// ── Valores informados ──
function Informados({ a, competencia, podeEditar }: { a: Apuracao; competencia: string; podeEditar: boolean }) {
  const qc = useQueryClient(); const toast = useToast()
  const [v, setV] = useState({
    rpis: txt(a.ret_pis_cumulativo), rcof: txt(a.ret_cofins_cumulativo),
    s_iss: txt(a.contabix.iss), s_icms: txt(a.contabix.icms), s_pisc: txt(a.contabix.pis_c), s_cofc: txt(a.contabix.cofins_c), s_pisn: txt(a.contabix.pis_nc), s_cofn: txt(a.contabix.cofins_nc),
  })
  const set = (x: Partial<typeof v>) => setV((o) => ({ ...o, ...x }))
  const salva = useMutation({
    mutationFn: () => salvarValoresMes(competencia, {
      ret_pis_cumulativo: num(v.rpis), ret_cofins_cumulativo: num(v.rcof), contabix_iss: num(v.s_iss), contabix_icms: num(v.s_icms), contabix_pis_cumulativo: num(v.s_pisc), contabix_cofins_cumulativo: num(v.s_cofc),
      contabix_pis_nao_cumulativo: num(v.s_pisn), contabix_cofins_nao_cumulativo: num(v.s_cofn),
    } as Partial<ValoresMes>),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['fc'] }); toast('Valores da apuração salvos') },
    onError: (e) => toast(e instanceof Error ? e.message : 'Não foi possível salvar', 'error'),
  })
  const f = (rotulo: string, k: keyof typeof v) => <Field label={rotulo}><Input inputMode="decimal" disabled={!podeEditar} value={v[k]} onChange={(e) => set({ [k]: e.target.value } as Partial<typeof v>)} /></Field>
  return (
    <Card>
      <CardHeader title="Valores informados" subtitle="As retenções vêm do relatório “Recebimentos – Apuração Fiscal” do Omie (obrigatórias; zero vale). Rendimentos, descontos obtidos, juros e multas e a Prefeitura são os do Fechamento contábil. Os valores da Contabix são opcionais: servem para conferir as guias."
        action={a.valores_faltando.length ? <Badge tone="warn">faltam {a.valores_faltando.length}</Badge> : <Badge tone="ok">completo</Badge>} />
      <div className="grid gap-3 px-5 pb-4 text-[13px] sm:grid-cols-2 lg:grid-cols-4">
        {f('Retenção de PIS sofrida (cumulativo) *', 'rpis')}{f('Retenção de COFINS sofrida (cumulativo) *', 'rcof')}
        <p className="self-end pb-2 text-[12px] text-ink-500 sm:col-span-2">Confirme a competência das retenções e se são só de implantação.</p>
      </div>
      <div className="grid gap-3 border-t border-ink-100 px-5 py-4 text-[13px] sm:grid-cols-3 lg:grid-cols-6">
        {f('Contabix · ISS', 's_iss')}{f('Contabix · ICMS + DIFAL', 's_icms')}{f('Contabix · PIS cumulativo', 's_pisc')}{f('Contabix · COFINS cumulativo', 's_cofc')}{f('Contabix · PIS não cum.', 's_pisn')}{f('Contabix · COFINS não cum.', 's_cofn')}
      </div>
      {podeEditar && <div className="border-t border-ink-100 px-5 py-3"><Button variant="primary" loading={salva.isPending} onClick={() => salva.mutate()}>Salvar valores</Button></div>}
    </Card>
  )
}

// ── Estado do fornecedor (uma vez por CNPJ) ──
function SemEstado({ a, competencia, podeEditar }: { a: Apuracao; competencia: string; podeEditar: boolean }) {
  const qc = useQueryClient(); const toast = useToast()
  const pendentes = useMemo(() => a.entradas.filter((e) => e.sit === 'sem_uf'), [a.entradas])
  const salva = useMutation({
    mutationFn: async ({ e, uf }: { e: EntradaApuracao; uf: string }) => {
      if (soDigitos(e.cnpj)) await definirUfFornecedor(e.cnpj as string, uf || null)
      else await definirAjusteNota(competencia, e.numero, e.serie, { aliquota_interestadual: e.aliquota_ajustada ? e.aliquota_interestadual : null, tratamento: e.tratamento_ajustado, uf: uf || null, observacao: e.observacao })
    },
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['fc'] }) }, onError: (e) => toast(e instanceof Error ? e.message : 'Não foi possível salvar o estado', 'error'),
  })
  return (
    <Card>
      <CardHeader title="Estado do fornecedor (pendente)" subtitle="O relatório de NF-e do Omie não traz o estado. Informe uma vez por fornecedor: ele fica lembrado para os próximos meses." action={<Badge tone="danger">{pendentes.length} NF-e</Badge>} />
      <div className="overflow-x-auto px-2 pb-3">
        <table className="w-full min-w-[640px] text-[13px]">
          <thead><tr><th className={th}>NF-e</th><th className={th}>Fornecedor</th><th className={th}>CNPJ</th><th className={cn(th, 'text-right')}>Valor</th><th className={th}>Estado</th></tr></thead>
          <tbody>{pendentes.map((e) => (
            <tr key={`${e.numero}-${e.serie}`} className="border-t border-ink-100">
              <td className={cn(td, 'tabular')}>{e.numero}</td><td className={cn(td, 'max-w-72 truncate')} title={e.cliente ?? ''}>{e.cliente}</td><td className={cn(td, 'tabular text-[12px]')}>{e.cnpj}</td><td className={cn(td, 'tabular text-right')}>{brl(e.valor)}</td>
              <td className={td}><Select aria-label={`Estado da NF-e ${e.numero}`} disabled={!podeEditar || salva.isPending} value="" onChange={(ev) => salva.mutate({ e, uf: ev.target.value })} className="w-24"><option value="">—</option>{UFS.map((u) => <option key={u}>{u}</option>)}</Select></td>
            </tr>))}</tbody>
        </table>
      </div>
    </Card>
  )
}

// ── Entradas: DIFAL nota a nota ──
const FILTROS: Array<{ v: '' | SituacaoEntrada; r: string }> = [{ v: '', r: 'Todas' }, { v: 'difal', r: 'DIFAL' }, { v: 'nao_cobrado', r: 'Não cobrado' }, { v: 'dentro_sc', r: 'Dentro de SC' }, { v: 'sem_efeito', r: 'Sem efeito' }, { v: 'cancelada', r: 'Canceladas' }]
function Entradas({ a, competencia, podeEditar }: { a: Apuracao; competencia: string; podeEditar: boolean }) {
  const [filtro, setFiltro] = useState<'' | SituacaoEntrada>('difal')
  const qc = useQueryClient(); const toast = useToast()
  const conta = useMemo(() => { const c: Record<string, number> = {}; for (const e of a.entradas) c[e.sit] = (c[e.sit] ?? 0) + 1; return c }, [a.entradas])
  const linhas = a.entradas.filter((e) => !filtro || e.sit === filtro)
  const salva = useMutation({
    mutationFn: ({ e, p }: { e: EntradaApuracao; p: Partial<{ aliquota_interestadual: number | null; tratamento: TratamentoNota | null; uf: string | null }> }) =>
      definirAjusteNota(competencia, e.numero, e.serie, {
        aliquota_interestadual: 'aliquota_interestadual' in p ? (p.aliquota_interestadual ?? null) : e.aliquota_ajustada ? e.aliquota_interestadual : null,
        tratamento: 'tratamento' in p ? (p.tratamento ?? null) : e.tratamento_ajustado,
        uf: 'uf' in p ? (p.uf ?? null) : e.uf_origem === 'nota' ? e.uf : null, observacao: e.observacao,
      }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['fc'] }) }, onError: (er) => toast(er instanceof Error ? er.message : 'Não foi possível salvar o ajuste', 'error'),
  })
  const total = a.entradas.filter((e) => e.sit === 'difal').reduce((s, e) => s + e.difal, 0)
  return (
    <Card>
      <CardHeader title="NF-e de entrada: DIFAL" subtitle="Compra de uso e consumo de fora de SC: alíquota interestadual de 12% (4% se importado) e interna de SC de 17%. Categorias como combustível e informática não geram DIFAL (veja as regras abaixo); retorno de comodato e notas canceladas ficam de fora."
        action={<Badge tone="warn">DIFAL {brl(total)}</Badge>} />
      {a.entradas.length === 0 ? <p className="px-5 pb-5 text-[13px] text-ink-500">Sem NF-e de entrada importadas para o mês. Importe o arquivo de NF-e no <Link to="/fechamento-contabil" className="text-brand-700 hover:underline">Fechamento contábil</Link>.</p> : (
        <>
          <div className="flex flex-wrap gap-1.5 px-5 pb-3">{FILTROS.map((f) => (
            <button key={f.v} type="button" onClick={() => setFiltro(f.v)} className={cn('rounded-full border px-3 py-1 text-[12px]', filtro === f.v ? 'border-brand-600 bg-brand-50 font-medium text-brand-700' : 'border-ink-200 hover:bg-ink-50')}>{f.r}{f.v ? ` (${conta[f.v] ?? 0})` : ` (${a.entradas.length})`}</button>))}</div>
          <div className="overflow-x-auto px-2 pb-3">
            <table className="w-full min-w-[1040px] text-[12.5px]">
              <thead><tr><th className={th}>NF-e</th><th className={th}>Fornecedor</th><th className={th}>Categorias</th><th className={th}>Estado</th><th className={cn(th, 'text-right')}>Valor</th><th className={th}>Tratamento</th><th className={th}>Interestadual</th><th className={cn(th, 'text-right')}>DIFAL</th></tr></thead>
              <tbody>
                {linhas.slice(0, 200).map((e) => (
                  <tr key={`${e.numero}-${e.serie}`} className="border-t border-ink-100">
                    <td className={cn(td, 'tabular')}>{e.numero}</td>
                    <td className={cn(td, 'max-w-56 truncate')} title={e.cliente ?? ''}>{e.cliente}</td>
                    <td className={cn(td, 'max-w-56 truncate text-ink-500')} title={e.categorias ?? ''}>{e.categorias}</td>
                    <td className={td}><Select aria-label={`Estado da NF-e ${e.numero}`} disabled={!podeEditar || salva.isPending} value={e.uf ?? ''} onChange={(ev) => salva.mutate({ e, p: { uf: ev.target.value || null } })} className="w-20"><option value="">—</option>{UFS.map((u) => <option key={u}>{u}</option>)}</Select></td>
                    <td className={cn(td, 'tabular text-right')}>{brl(e.valor)}</td>
                    <td className={td}>
                      <div className="flex items-center gap-1.5"><Badge tone={TOM_SIT[e.sit]} title={e.motivo_regra ?? undefined}>{SIT_ROTULO[e.sit]}</Badge>
                        <Select aria-label={`Tratamento da NF-e ${e.numero}`} disabled={!podeEditar || salva.isPending || e.sit === 'cancelada'} value={e.tratamento_ajustado ?? ''} onChange={(ev) => salva.mutate({ e, p: { tratamento: (ev.target.value || null) as TratamentoNota | null } })} className="w-32">
                          <option value="">Automático</option><option value="difal">Cobrar DIFAL</option><option value="nao_cobrado">Não cobrado</option><option value="sem_efeito">Sem efeito fiscal</option></Select></div>
                    </td>
                    <td className={td}><Select aria-label={`Alíquota interestadual da NF-e ${e.numero}`} disabled={!podeEditar || salva.isPending} value={e.aliquota_ajustada ? String(e.aliquota_interestadual) : ''} onChange={(ev) => salva.mutate({ e, p: { aliquota_interestadual: ev.target.value === '' ? null : Number(ev.target.value) } })} className="w-28">
                      <option value="">12% (padrão)</option><option value="0.04">4% (importado)</option><option value="0.07">7%</option></Select></td>
                    <td className={cn(td, 'tabular text-right font-medium')} title={e.sit === 'nao_cobrado' ? `Seria ${brl(e.difal_se_cobrado)} se cobrado` : undefined}>{e.sit === 'difal' ? brl(e.difal) : e.sit === 'nao_cobrado' ? <span className="text-ink-400">({brl(e.difal_se_cobrado)})</span> : '—'}</td>
                  </tr>))}
              </tbody>
            </table>
            {linhas.length > 200 && <p className="px-3 pt-2 text-[12px] text-ink-500">Mostrando 200 de {int(linhas.length)}; use os filtros.</p>}
          </div>
        </>
      )}
    </Card>
  )
}

// ── Pontos de atenção ──
function Atencao({ a }: { a: Apuracao }) {
  const pontos = pontosDeAtencao(a)
  if (!pontos.length) return null
  return (
    <Card>
      <CardHeader title="Pontos de atenção para levar à Contabix" subtitle="Montados dos números do mês; vão também na planilha exportada." />
      <ul className="space-y-2 px-5 pb-4 text-[12.5px]">{pontos.map((p, i) => <li key={i} className="flex gap-2"><Badge tone={p.tom === 'warn' ? 'warn' : 'neutral'}>{p.tom === 'warn' ? 'atenção' : 'info'}</Badge><span><b>{p.titulo}.</b> {p.texto}</span></li>)}</ul>
    </Card>
  )
}

// ── Regras de categoria sem DIFAL ──
function Regras({ podeEditar }: { podeEditar: boolean }) {
  const regras = useRegrasDifal(); const qc = useQueryClient(); const toast = useToast()
  const [cat, setCat] = useState(''); const [motivo, setMotivo] = useState('')
  const refresh = () => { void qc.invalidateQueries({ queryKey: ['fc'] }) }
  const add = useMutation({ mutationFn: () => salvarRegraDifal(cat, motivo), onSuccess: () => { refresh(); setCat(''); setMotivo(''); toast('Regra salva') }, onError: (e) => toast(e instanceof Error ? e.message : 'Não foi possível salvar', 'error') })
  const del = useMutation({ mutationFn: (c: string) => removerRegraDifal(c), onSuccess: () => { refresh(); toast('Regra removida') }, onError: (e) => toast(e instanceof Error ? e.message : 'Não foi possível remover', 'error') })
  return (
    <Card>
      <CardHeader title="Categorias de compra que não geram DIFAL" subtitle="Vale para a nota cujas categorias estão todas nesta lista. Para um caso isolado, ajuste o tratamento na própria nota." />
      <div className="px-5 pb-4">
        <ul className="mb-3 divide-y divide-ink-100 text-[13px]">{(regras.data ?? []).map((r) => (
          <li key={r.categoria} className="flex items-center gap-3 py-1.5"><span className="w-72 shrink-0 font-medium">{r.categoria}</span><span className="flex-1 text-ink-600">{r.motivo}</span>
            {podeEditar && <Button size="sm" variant="ghost" aria-label={`Remover a regra ${r.categoria}`} onClick={() => { void confirmar(`Remover a regra “${r.categoria}”? As notas dessa categoria voltam a pagar DIFAL.`).then((ok) => { if (ok) { del.mutate(r.categoria); } })}}><Trash2 className="size-3.5" aria-hidden /></Button>}</li>))}
          {regras.data?.length === 0 && <li className="py-1.5 text-ink-500">Nenhuma regra: toda compra de fora de SC paga DIFAL.</li>}</ul>
        {podeEditar && <div className="flex flex-wrap items-end gap-2">
          <Field label="Categoria (igual à do Omie)" className="w-72"><Input value={cat} onChange={(e) => setCat(e.target.value)} /></Field>
          <Field label="Motivo" className="min-w-64 flex-1"><Input value={motivo} onChange={(e) => setMotivo(e.target.value)} /></Field>
          <Button disabled={!cat.trim()} loading={add.isPending} onClick={() => add.mutate()}><Plus className="size-3.5" aria-hidden />Adicionar</Button></div>}
      </div>
    </Card>
  )
}
