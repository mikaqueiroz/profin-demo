import { useMemo, useRef, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { ChevronLeft, ChevronRight, Download, FileSpreadsheet, Plus, Trash2, Upload } from 'lucide-react'
import { LinkInterno } from '@/components/links'
import { useAuth } from '@/auth/AuthProvider'
import {
  adicionarNfse, definirImplantacaoNfse, removerNfseManual, getMultasMes, getNfeMes, getNfseMes, getPddMes, getPerdasMes, getResumoContabil, importarNfe, importarNfse, salvarValoresMes, useNfseMes, useResumoContabil, type ValoresMes,
} from '@/data/fechamentoContabil'
import { lerPlanilha } from '@/features/importacao/importar'
import { canceladasIguaisADiferenca, montarAbasContabeis, parseNfe, parseNfse, TOLERANCIA_PREFEITURA, type NfseLinha, type ResumoContabil } from '@/lib/fechamentoContabilXlsx'
import { exportarXlsxAbas } from '@/lib/exportXlsx'
import { Badge, Button, Card, CardHeader, ErrorState, Field, Input, Modal, PageHeader, Select, Spinner, td, th } from '@/components/ui'
import { useToast } from '@/components/Toast'
import { addMonthsISO, brl, cn, competenciaLabel, dateBR, int, todayISO } from '@/lib/format'
import { confirmar } from '@/components/Dialogo'

const tipoNfse = (n: NfseLinha): 'Multas' | 'Patrocínio' | 'Infoprodutos' | 'Implantação/SETUP' | 'Recorrência' => {
  const c = n.categorias ?? ''
  return /multas contratuais/i.test(c) ? 'Multas' : /patroc/i.test(c) ? 'Patrocínio' : /infoproduto/i.test(c) ? 'Infoprodutos' : n.implantacao ? 'Implantação/SETUP' : 'Recorrência'
}
const cancelada = (n: NfseLinha) => !!n.data_cancelamento || /cancel/i.test(n.situacao ?? '')
const num = (s: string) => { const t = s.trim().replace(/\./g, '').replace(',', '.'); if (t === '') return null; const n = Number(t); return Number.isFinite(n) ? n : null }
const txt = (v: number | null | undefined) => (v == null ? '' : String(v).replace('.', ','))

export default function FechamentoContabil() {
  const hoje = todayISO()
  const [competencia, setCompetencia] = useState(addMonthsISO(`${hoje.slice(0, 7)}-01`, -1))
  const { can } = useAuth()
  const toast = useToast()
  const resumo = useResumoContabil(competencia)
  const [exportando, setExportando] = useState(false)
  const podeEditar = can('fechar')

  const exportar = async () => {
    setExportando(true)
    try {
      const [r, nfse, saidas, entradas, pdd, perdas, multas] = await Promise.all([
        getResumoContabil(competencia), getNfseMes(competencia), getNfeMes(competencia, 'saida'), getNfeMes(competencia, 'entrada'), getPddMes(competencia), getPerdasMes(competencia), getMultasMes(competencia),
      ])
      await exportarXlsxAbas(`profin-fechamento-contabil-${competencia.slice(0, 7)}`, montarAbasContabeis({
        resumo: r, nfse: nfse.map((n) => ({ ...n, valor_total: Number(n.valor_total), valor_iss: Number(n.valor_iss) })), saidas, entradas, pdd, perdas, multas,
      }))
    } catch (e) { toast(e instanceof Error ? e.message : 'Falha ao exportar o fechamento contábil', 'error') } finally { setExportando(false) }
  }

  return (
    <div>
      <PageHeader title="Fechamento contábil" subtitle={<>Faturamento do mês para ISS, PIS e COFINS, PDD e perdas: o que hoje se monta na planilha “Faturamento &lt;mês&gt;”. Veja também <LinkInterno to="/fechamento">Fechamento mensal</LinkInterno> e <LinkInterno to="/apuracao-impostos">Apuração de impostos</LinkInterno>.</>}
        actions={<Button variant="primary" loading={exportando} disabled={!resumo.data || !!resumo.data.valores_faltando.length || !resumo.data.nfse_linhas} title={!resumo.data ? undefined : !resumo.data.nfse_linhas ? 'Importe o painel de NFS-e do mês' : resumo.data.valores_faltando.length ? `Faltam os valores informados: ${resumo.data.valores_faltando.join(', ')}` : undefined} onClick={() => void exportar()}><Download className="size-4" aria-hidden />Exportar planilha do fechamento</Button>} />
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div className="flex items-center rounded-lg border border-ink-200">
          <button aria-label="Mês anterior" onClick={() => setCompetencia(addMonthsISO(competencia, -1))} className="rounded-l-lg p-2 hover:bg-ink-100"><ChevronLeft className="size-4" /></button>
          <span className="min-w-40 text-center text-sm font-medium">{competenciaLabel(competencia)}</span>
          <button aria-label="Próximo mês" onClick={() => setCompetencia(addMonthsISO(competencia, 1))} className="rounded-r-lg p-2 hover:bg-ink-100"><ChevronRight className="size-4" /></button>
        </div>
        <p className="text-[13px] text-ink-500">Competência = mês de emissão das notas. Os relatórios do Omie precisam ser do mês inteiro.</p>
      </div>
      {resumo.isLoading ? <Spinner /> : resumo.error || !resumo.data ? <ErrorState error={resumo.error} retry={() => void resumo.refetch()} /> : (
        <div className="space-y-4">
          <Relatorios r={resumo.data} competencia={competencia} podeEditar={podeEditar} />
          <Valores key={competencia + String(resumo.dataUpdatedAt)} r={resumo.data} competencia={competencia} podeEditar={podeEditar} />
          <Resumo r={resumo.data} competencia={competencia} />
          <Notas competencia={competencia} podeEditar={podeEditar} />
        </div>
      )}
    </div>
  )
}

// ── 1. Relatórios do Omie ──
function Relatorios({ r, competencia, podeEditar }: { r: ResumoContabil; competencia: string; podeEditar: boolean }) {
  return (
    <Card>
      <CardHeader title="1. Relatórios do Omie" subtitle="Exporte em Excel o mês inteiro e importe aqui; importar de novo substitui o do mês." />
      <div className="grid gap-3 px-5 pb-5 lg:grid-cols-2">
        <Importador competencia={competencia} podeEditar={podeEditar} tipo="nfse" titulo="Painel de NFS-e" dica="Omie › Serviços e NFS-e › Painel de NFS-e e Recibo" quantidade={r.nfse_linhas} detalhe={r.nfse_linhas ? `${brl(r.total_nfse)} em notas ativas` : ''} />
        <Importador competencia={competencia} podeEditar={podeEditar} tipo="nfe" titulo="NF-e de produtos (saída e entrada)" dica="Omie › Vendas e NF-e › Painel de NF-e (pode vir com saída e entrada juntas)" quantidade={r.nfe_saida_linhas + r.nfe_entrada_linhas} detalhe={r.nfe_saida_linhas + r.nfe_entrada_linhas ? `${int(r.nfe_saida_linhas)} de saída · ${int(r.nfe_entrada_linhas)} de entrada · produtos ${brl(r.produtos)}` : ''} />
      </div>
    </Card>
  )
}

function Importador({ competencia, podeEditar, tipo, titulo, dica, quantidade, detalhe }: { competencia: string; podeEditar: boolean; tipo: 'nfse' | 'nfe'; titulo: string; dica: string; quantidade: number; detalhe: string }) {
  const qc = useQueryClient(); const toast = useToast()
  const input = useRef<HTMLInputElement>(null)
  const [erro, setErro] = useState('')
  const [lendo, setLendo] = useState(false)
  const ler = async (file: File) => {
    setErro(''); setLendo(true)
    try {
      const rows = await lerPlanilha(file)
      if (tipo === 'nfse') {
        const p = parseNfse(rows)
        if (p.erro) { setErro(p.erro); return }
        if (p.periodo !== competencia) { setErro(`O arquivo tem notas de ${Object.entries(p.meses).map(([m, n]) => `${competenciaLabel(m)} (${int(n)})`).join(', ')}; o fechamento é de ${competenciaLabel(competencia)}.`); return }
        const x = await importarNfse(competencia, p.linhas, file.name)
        toast(`${int(x.linhas)} NFS-e importadas (${int(x.implantacao_automatica)} marcadas como implantação pela retenção de impostos)`)
      } else {
        const p = parseNfe(rows)
        if (p.erro) { setErro(p.erro); return }
        if (p.periodo !== competencia) { setErro(`O arquivo tem notas de ${Object.entries(p.meses).map(([m, n]) => `${competenciaLabel(m)} (${int(n)})`).join(', ')}; o fechamento é de ${competenciaLabel(competencia)}.`); return }
        // cada nota vai para o tipo dela (o arquivo do Omie pode trazer saída e entrada juntas)
        const sem = p.linhas.filter((l) => !l.tipo).length
        if (sem) { setErro(`${int(sem)} nota(s) sem a coluna “Tipo da NF-e” (saída ou entrada): exporte o relatório de novo com essa coluna.`); return }
        const feitos: string[] = []
        for (const t of ['saida', 'entrada'] as const) {
          const linhas = p.linhas.filter((l) => l.tipo === t)
          if (linhas.length) { const x = await importarNfe(competencia, t, linhas, file.name); feitos.push(`${int(x.linhas)} de ${t === 'saida' ? 'saída' : 'entrada'}`) }
        }
        toast(`NF-e importadas: ${feitos.join(' e ')}`)
      }
      await qc.invalidateQueries({ queryKey: ['fc'] })
    } catch (e) { setErro(e instanceof Error ? e.message : 'Não foi possível importar o arquivo.') } finally { setLendo(false); if (input.current) input.current.value = '' }
  }
  return (
    <div className="rounded-xl border border-ink-100 p-3 text-[13px]">
      <div className="flex items-center gap-2 font-medium"><FileSpreadsheet className="size-4 text-ink-400" aria-hidden />{titulo}{quantidade > 0 && <Badge tone="ok">{int(quantidade)} importada(s)</Badge>}</div>
      <p className="mt-1 text-[12px] text-ink-500">{dica}</p>
      {detalhe && <p className="mt-1 tabular text-ink-700">{detalhe}</p>}
      {erro && <p className="mt-2 rounded-lg bg-danger-50 px-2 py-1.5 text-[12px] text-danger-700">{erro}</p>}
      {podeEditar && (
        <>
          <input ref={input} type="file" accept=".xlsx,.xls,.csv" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) void ler(f) }} />
          <Button size="sm" className="mt-2" loading={lendo} onClick={() => input.current?.click()}><Upload className="size-3.5" aria-hidden />{quantidade ? 'Importar de novo' : 'Importar arquivo'}</Button>
        </>
      )}
    </div>
  )
}

// ── 2. Valores informados ──
function Valores({ r, competencia, podeEditar }: { r: ResumoContabil; competencia: string; podeEditar: boolean }) {
  const qc = useQueryClient(); const toast = useToast()
  const [v, setV] = useState({
    rend: txt(r.rendimento_aplicacoes), desc: txt(r.descontos_obtidos), juros: txt(r.juros_multas_dre), pis: txt(r.credito_pis), cofins: txt(r.credito_cofins),
    pref: txt(r.prefeitura_total), ok: r.prefeitura_validado, obs: r.observacao ?? '',
  })
  const set = (x: Partial<typeof v>) => setV((a) => ({ ...a, ...x }))
  const salva = useMutation({
    mutationFn: () => salvarValoresMes(competencia, {
      rendimento_aplicacoes: num(v.rend), descontos_obtidos: num(v.desc), juros_multas_dre: num(v.juros), credito_pis: num(v.pis), credito_cofins: num(v.cofins), prefeitura_total: num(v.pref), prefeitura_validado: v.ok, observacao: v.obs || null,
    } as Partial<ValoresMes>),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['fc'] }); toast('Valores do mês salvos') },
    onError: (e) => toast(e instanceof Error ? e.message : 'Não foi possível salvar', 'error'),
  })
  const Sug = ({ valor, onUsar }: { valor: number; onUsar: () => void }) => valor > 0 ? <button type="button" className="mt-0.5 text-[11.5px] text-brand-700 hover:underline" onClick={onUsar}>ProFin: {brl(valor)} · usar</button> : null
  return (
    <Card>
      <CardHeader title="2. Valores informados (obrigatórios)" subtitle="Vêm da DRE e do relatório fiscal do Omie e da Prefeitura; o ProFin não tem esses números. Sem todos preenchidos (zero vale) a planilha não é exportada." action={r.valores_faltando.length ? <Badge tone="warn">faltam {r.valores_faltando.length}</Badge> : <Badge tone="ok">completo</Badge>} />
      <div className="grid gap-3 px-5 pb-5 text-[13px] sm:grid-cols-2 lg:grid-cols-4">
        <div><Field label="Rendimento de aplicações (DRE) *"><Input inputMode="decimal" disabled={!podeEditar} value={v.rend} onChange={(e) => set({ rend: e.target.value })} /></Field><Sug valor={r.rendimento_sugerido} onUsar={() => set({ rend: txt(r.rendimento_sugerido) })} /></div>
        <Field label="Descontos obtidos (DRE) *"><Input inputMode="decimal" disabled={!podeEditar} value={v.desc} onChange={(e) => set({ desc: e.target.value })} /></Field>
        <div><Field label="Juros e multas recebidos (DRE) *"><Input inputMode="decimal" disabled={!podeEditar} value={v.juros} onChange={(e) => set({ juros: e.target.value })} /></Field><Sug valor={r.juros_multas_sugerido} onUsar={() => set({ juros: txt(r.juros_multas_sugerido) })} /></div>
        <span />
        <Field label="Crédito de PIS (apuração fiscal) *"><Input inputMode="decimal" disabled={!podeEditar} value={v.pis} onChange={(e) => set({ pis: e.target.value })} /></Field>
        <Field label="Crédito de COFINS (apuração fiscal) *"><Input inputMode="decimal" disabled={!podeEditar} value={v.cofins} onChange={(e) => set({ cofins: e.target.value })} /></Field>
        <Field label="Total de serviços na Prefeitura *"><Input inputMode="decimal" disabled={!podeEditar} value={v.pref} onChange={(e) => set({ pref: e.target.value })} /></Field>
        <label className="flex items-end gap-2 pb-2"><input type="checkbox" className="size-4 accent-brand-600" disabled={!podeEditar} checked={v.ok} onChange={(e) => set({ ok: e.target.checked })} />Faturamento de serviços validado com a Prefeitura</label>
        <Field label="Observação" className="sm:col-span-2 lg:col-span-4"><Input disabled={!podeEditar} value={v.obs} onChange={(e) => set({ obs: e.target.value })} /></Field>
      </div>
      {podeEditar && <div className="border-t border-ink-100 px-5 py-3"><Button variant="primary" loading={salva.isPending} onClick={() => salva.mutate()}>Salvar valores do mês</Button></div>}
    </Card>
  )
}

// ── 3. Resumo ──
function Resumo({ r, competencia }: { r: ResumoContabil; competencia: string }) {
  const notas = useNfseMes(competencia).data ?? []
  const linhas: Array<[string, number | null, string?, boolean?]> = [
    ['Faturamento de serviços (ISS)', r.servicos_iss, undefined, true], ['   Implantação/SETUP', r.implantacao], ['   Patrocínio de eventos', r.patrocinio], ['   Recorrência', r.recorrencia], ['   Infoprodutos', r.infoprodutos],
    ['Multas/Cancelamentos', r.multas, 'Não incide ISS; só PIS e COFINS quando recebida.'], ['Produtos (NF-e de venda)', r.produtos], ['Faturamento geral', r.faturamento_geral, undefined, true],
  ]
  const avisos: Array<{ tom: 'warn' | 'neutral' | 'ok'; texto: string }> = []
  if (!r.nfse_linhas) avisos.push({ tom: 'warn', texto: 'Importe o painel de NFS-e do mês: sem ele não há faturamento de serviços.' })
  if (!r.nfe_saida_linhas) avisos.push({ tom: 'neutral', texto: 'Sem NF-e de saída importada: produtos ficam em zero.' })
  if (r.prefeitura_total == null) avisos.push({ tom: 'neutral', texto: 'Informe o total de serviços da Prefeitura para conferir o faturamento.' })
  else if (Math.abs(r.prefeitura_diferenca ?? 0) >= TOLERANCIA_PREFEITURA) avisos.push({ tom: 'warn', texto: `O total da Prefeitura difere do faturamento de serviços em ${brl(r.prefeitura_diferenca ?? 0)}${(r.prefeitura_diferenca ?? 0) > 0 ? ': falta uma nota que não está no painel do Omie (ex.: emitida na Prefeitura ou importada por XML). Acrescente-a em “4. NFS-e do mês”.' : ': há nota a mais no painel; confira se alguma foi cancelada na Prefeitura.'}` })
  else avisos.push({ tom: 'ok', texto: `O total da Prefeitura bate com o faturamento de serviços${Math.abs(r.prefeitura_diferenca ?? 0) >= 0.005 ? ` (diferença de ${brl(r.prefeitura_diferenca ?? 0)}, dentro da tolerância de R$ 0,10)` : ''}.` })
  const iguais = canceladasIguaisADiferenca(notas, r.prefeitura_diferenca ?? 0)
  if (iguais.length) avisos.push({ tom: 'warn', texto: `A diferença é igual ao valor da NFS-e ${iguais.map((n) => `${n.numero} (${brl(Number(n.valor_total))})`).join(', ')}, cancelada no Omie: ela pode continuar ativa na Prefeitura. Confira o cancelamento no portal.` })
  if (r.valores_faltando.length) avisos.push({ tom: 'warn', texto: `Faltam os valores informados: ${r.valores_faltando.join(', ')}.` })
  if (r.nfse_manuais > 0) avisos.push({ tom: 'neutral', texto: `${int(r.nfse_manuais)} NFS-e acrescentada(s) à mão (${brl(r.nfse_manuais_valor)}), fora do painel do Omie.` })
  if (r.implantacao_notas > 0) avisos.push({ tom: 'neutral', texto: `${int(r.implantacao_notas)} NFS-e de implantação/setup (notas com retenção de impostos${r.implantacao_manual ? `; ${int(r.implantacao_manual)} ajustada(s) à mão` : ''}).` })
  if (r.sem_categoria > 0) avisos.push({ tom: 'neutral', texto: `${int(r.sem_categoria)} NFS-e sem categoria entram na recorrência, a não ser que tenham retenção de impostos ou sejam marcadas como implantação na lista abaixo.` })
  if (r.nfse_canceladas > 0) avisos.push({ tom: 'neutral', texto: `${int(r.nfse_canceladas)} NFS-e cancelada(s) (${brl(r.nfse_canceladas_valor)}) ficam fora dos totais.` })
  return (
    <Card>
      <CardHeader title={`3. Resumo de ${competenciaLabel(competencia)}`} subtitle="Os mesmos números da aba “Totais Faturamento”." />
      <div className="grid gap-4 px-5 pb-5 lg:grid-cols-[1.4fr_1fr]">
        <table className="w-full text-[13px]">
          <tbody>
            {linhas.map(([nome, valor, obs, forte]) => (
              <tr key={nome} className="border-b border-ink-100 last:border-0"><td className={cn('py-1.5 pr-2 whitespace-pre', forte && 'font-semibold')}>{nome}{obs && <span className="block text-[11.5px] font-normal text-ink-500">{obs}</span>}</td><td className={cn('tabular text-right', forte && 'font-semibold')}>{brl(valor ?? 0)}</td></tr>
            ))}
            <tr className="border-t-2 border-ink-200 text-ink-600"><td className="pt-2">ISS · PIS + COFINS retidos</td><td className="tabular pt-2 text-right">{brl(r.iss)} · {brl(r.pis_retido + r.cofins_retido)}</td></tr>
            <tr className="text-ink-600"><td className="pt-1">PDD do mês · resultado (nova − baixas)</td><td className="tabular pt-1 text-right">{brl(r.pdd_nova)} · {brl(r.pdd_resultado)}</td></tr>
            <tr className="text-ink-600"><td className="pt-1">Perdas lançadas no mês</td><td className="tabular pt-1 text-right">{int(r.perdas_qtd)} · {brl(r.perdas_valor)}</td></tr>
            <tr className="text-ink-600"><td className="pt-1">Multas recebidas no mês (valor recebido)</td><td className="tabular pt-1 text-right">{brl(r.multas_recebidas_valor)}</td></tr>
          </tbody>
        </table>
        <ul className="space-y-1.5 text-[12.5px]">{avisos.map((a, i) => <li key={i} className="flex gap-2"><Badge tone={a.tom}>{a.tom === 'warn' ? 'atenção' : a.tom === 'ok' ? 'ok' : 'info'}</Badge><span>{a.texto}</span></li>)}</ul>
      </div>
    </Card>
  )
}

// ── 4. NFS-e do mês ──
function Notas({ competencia, podeEditar }: { competencia: string; podeEditar: boolean }) {
  const qc = useQueryClient(); const toast = useToast()
  const q = useNfseMes(competencia)
  const [filtro, setFiltro] = useState<'todas' | 'implantacao' | 'sem_categoria' | 'canceladas'>('todas')
  const [busca, setBusca] = useState('')
  const [adicionando, setAdicionando] = useState(false)
  const remove = useMutation({
    mutationFn: (numero: string) => removerNfseManual(competencia, numero),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['fc'] }); toast('Nota removida') }, onError: (e) => toast(e instanceof Error ? e.message : 'Não foi possível remover', 'error'),
  })
  const marca = useMutation({
    mutationFn: ({ numero, valor }: { numero: string; valor: boolean }) => definirImplantacaoNfse(competencia, numero, valor),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['fc'] }), onError: (e) => toast(e instanceof Error ? e.message : 'Não foi possível salvar', 'error'),
  })
  const todas = q.data ?? []
  const linhas = useMemo(() => {
    const b = busca.trim().toLowerCase()
    return todas.filter((n) => (filtro === 'todas' || (filtro === 'implantacao' && n.implantacao && !cancelada(n)) || (filtro === 'sem_categoria' && !n.categorias && !cancelada(n)) || (filtro === 'canceladas' && cancelada(n)))
      && (!b || n.numero.toLowerCase().includes(b) || (n.cliente ?? '').toLowerCase().includes(b) || (n.contrato ?? '').toLowerCase().includes(b)))
  }, [todas, filtro, busca])
  const Chip = ({ v, rotulo, n }: { v: typeof filtro; rotulo: string; n: number }) => (
    <button onClick={() => setFiltro(v)} aria-pressed={filtro === v} className={cn('rounded-lg border px-3 py-1 text-[12.5px] font-medium', filtro === v ? 'border-brand-600 bg-brand-100 text-brand-700' : 'border-ink-200 text-ink-600 hover:bg-ink-100')}>{rotulo} <span className="tabular ml-1 text-ink-500">{int(n)}</span></button>
  )
  if (!todas.length) return null
  return (
    <Card>
      <CardHeader title="4. NFS-e do mês" subtitle="Notas com retenção de impostos (PIS, COFINS, CSLL, IR) são marcadas como implantação/setup e saem de Recorrência; ajuste aqui o que for diferente."
        action={podeEditar ? <Button size="sm" onClick={() => setAdicionando(true)}><Plus className="size-3.5" aria-hidden />Acrescentar NFS-e fora do painel</Button> : undefined} />
      <div className="flex flex-wrap items-center gap-2 px-5 pb-3">
        <Chip v="todas" rotulo="Todas" n={todas.length} /><Chip v="implantacao" rotulo="Implantação/SETUP" n={todas.filter((n) => n.implantacao && !cancelada(n)).length} />
        <Chip v="sem_categoria" rotulo="Sem categoria" n={todas.filter((n) => !n.categorias && !cancelada(n)).length} /><Chip v="canceladas" rotulo="Canceladas" n={todas.filter(cancelada).length} />
        <Input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Nº, cliente ou contrato" className="ml-auto w-56" aria-label="Buscar NFS-e" />
      </div>
      <div className="overflow-x-auto px-2 pb-3">
        <table className="w-full text-[13px]">
          <thead><tr className="border-b border-ink-100"><th className={th}>Emissão</th><th className={th}>Nº</th><th className={th}>Cliente</th><th className={th}>Contrato</th><th className={th}>Categorias</th><th className={cn(th, 'text-right')}>Valor</th><th className={th}>Tipo</th><th className={th}>Implantação</th><th className={th} /></tr></thead>
          <tbody>
            {linhas.slice(0, 150).map((n) => (
              <tr key={n.numero} className={cn('border-b border-ink-100 last:border-0', cancelada(n) && 'text-ink-400 line-through')}>
                <td className={td}>{n.data_emissao ? dateBR(n.data_emissao) : ''}</td><td className={cn(td, 'tabular')}>{n.numero}{n.manual && <Badge tone="brand" className="ml-1.5" title="Acrescentada à mão: não está no painel do Omie">manual</Badge>}</td><td className={cn(td, 'max-w-64 truncate')} title={n.cliente ?? ''}>{n.cliente}</td><td className={td}>{n.contrato}</td>
                <td className={cn(td, 'max-w-72 truncate')} title={n.categorias ?? ''}>{n.categorias ?? <span className="text-ink-400">sem categoria</span>}</td><td className={cn(td, 'tabular text-right')}>{brl(Number(n.valor_total))}</td>
                <td className={td}>{cancelada(n) ? 'Cancelada' : tipoNfse(n)}</td>
                <td className={td}><input type="checkbox" className="size-4 accent-brand-600" aria-label={`Implantação da NFS-e ${n.numero}`} disabled={!podeEditar || cancelada(n) || marca.isPending} checked={n.implantacao} onChange={(e) => marca.mutate({ numero: n.numero, valor: e.target.checked })} /></td>
                <td className={td}>{n.manual && podeEditar && <Button size="sm" variant="ghost" aria-label={`Remover a NFS-e ${n.numero}`} onClick={() => { void confirmar(`Remover a NFS-e ${n.numero} acrescentada à mão?`).then((ok) => { if (ok) { remove.mutate(n.numero); } })}}><Trash2 className="size-3.5" aria-hidden /></Button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {linhas.length > 150 && <p className="px-3 pt-2 text-[12px] text-ink-500">Mostrando 150 de {int(linhas.length)}; use a busca ou os filtros.</p>}
      </div>
      {adicionando && <FormNotaManual competencia={competencia} onClose={() => setAdicionando(false)} />}
    </Card>
  )
}

const CATEGORIAS_NFSE = ['Serviços Prestados', 'Patrocínio Eventos', 'Venda de Infoprodutos', 'Multas Contratuais - Cancelamentos']

/** NFS-e emitida fora do painel do Omie (ex.: na Prefeitura ou importada por XML): entra nos totais do mês para o faturamento bater. */
function FormNotaManual({ competencia, onClose }: { competencia: string; onClose: () => void }) {
  const qc = useQueryClient(); const toast = useToast()
  const ultimo = new Date(Date.UTC(Number(competencia.slice(0, 4)), Number(competencia.slice(5, 7)), 0)).toISOString().slice(0, 10)
  const [v, setV] = useState({ numero: '', data: ultimo, cliente: '', cnpj: '', valor: '', iss: '', cat: CATEGORIAS_NFSE[0], impl: false })
  const set = (x: Partial<typeof v>) => setV((a) => ({ ...a, ...x }))
  const salva = useMutation({
    mutationFn: () => adicionarNfse(competencia, { numero: v.numero, data_emissao: v.data, cliente: v.cliente, cnpj: v.cnpj, valor_total: num(v.valor) ?? 0, valor_iss: num(v.iss), categorias: v.cat, implantacao: v.impl }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['fc'] }); toast('NFS-e acrescentada'); onClose() }, onError: (e) => toast(e instanceof Error ? e.message : 'Não foi possível salvar', 'error'),
  })
  return (
    <Modal open onClose={onClose} size="md" title="Acrescentar NFS-e fora do painel" footer={<><Button onClick={onClose}>Cancelar</Button><Button variant="primary" loading={salva.isPending} onClick={() => salva.mutate()}>Salvar</Button></>}>
      <div className="grid gap-3 text-[13px] sm:grid-cols-2">
        <Field label="Número da NFS-e"><Input value={v.numero} onChange={(e) => set({ numero: e.target.value })} /></Field>
        <Field label="Data de emissão"><Input type="date" min={competencia} max={ultimo} value={v.data} onChange={(e) => set({ data: e.target.value })} /></Field>
        <Field label="Cliente" className="sm:col-span-2"><Input value={v.cliente} onChange={(e) => set({ cliente: e.target.value })} /></Field>
        <Field label="CNPJ"><Input value={v.cnpj} onChange={(e) => set({ cnpj: e.target.value })} /></Field>
        <Field label="Categoria"><Select value={v.cat} onChange={(e) => set({ cat: e.target.value })}>{CATEGORIAS_NFSE.map((c) => <option key={c}>{c}</option>)}</Select></Field>
        <Field label="Valor total (R$)"><Input inputMode="decimal" value={v.valor} onChange={(e) => set({ valor: e.target.value })} /></Field>
        <Field label="ISS (R$)" hint="Vazio = 2% do valor"><Input inputMode="decimal" value={v.iss} onChange={(e) => set({ iss: e.target.value })} /></Field>
        <label className="flex items-center gap-2 sm:col-span-2"><input type="checkbox" className="size-4 accent-brand-600" checked={v.impl} onChange={(e) => set({ impl: e.target.checked })} />É nota de implantação/setup</label>
      </div>
    </Modal>
  )
}
