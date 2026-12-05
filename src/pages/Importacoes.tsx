import { useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, CheckCircle2, FileSpreadsheet, Loader2, RefreshCw } from 'lucide-react'
import { useAuth } from '@/auth/AuthProvider'
import { recalcularScore } from '@/data/api'
import { useImportacoes } from '@/data/queries'
import { LinkInterno } from '@/components/links'
import { Badge, Button, Card, CardHeader, PageHeader, Progress, td, th } from '@/components/ui'
import { useToast } from '@/components/Toast'
import { getContratos } from '@/data/contratosCad'
import { executarImportacao, lerPlanilha, type TipoImportacao } from '@/features/importacao/importar'
import { detectarTipo, parseContasReceber, parseContratos, resumoPerdasOmie, type ContratoImport, type ResultadoParse, type TituloImport } from '@/lib/omie'
import { brl, cn, dateBR, int } from '@/lib/format'
import type { ReconciliacaoOmie } from '@/data/api'

/** Situação dos contratos: o que a importação do Omie vai trocar (quem manda é a planilha) e quem não veio nela. */
interface DiffContratos { mudancas: Array<{ numero: string; cliente: string | null; de: string; para: string }>; novos: number; fora: Array<{ numero: string; cliente: string | null; situacao: string }> }
async function compararContratos(linhas: ContratoImport[]): Promise<DiffContratos> {
  const atuais = await getContratos()
  const porNumero = new Map(atuais.map((c) => [c.numero, c] as const))
  const noArquivo = new Set(linhas.map((l) => l.numero))
  const mudancas: DiffContratos['mudancas'] = []; let novos = 0
  for (const l of linhas) { const c = porNumero.get(l.numero); if (!c) novos++; else if (c.situacao !== l.situacao) mudancas.push({ numero: l.numero, cliente: c.cliente, de: c.situacao, para: l.situacao }) }
  const fora = atuais.filter((c) => c.situacao !== 'Cancelado' && !noArquivo.has(c.numero)).map((c) => ({ numero: c.numero, cliente: c.cliente, situacao: c.situacao }))
  return { mudancas, novos, fora }
}
const resumoMudancas = (d: DiffContratos) => { const m = new Map<string, number>(); for (const x of d.mudancas) m.set(`${x.de} → ${x.para}`, (m.get(`${x.de} → ${x.para}`) ?? 0) + 1); return [...m.entries()].sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k}: ${n}`).join(' · ') }
const textoDiff = (d: DiffContratos) => ` Situação atualizada em ${int(d.mudancas.length)} contrato(s)${d.mudancas.length ? ` (${resumoMudancas(d)})` : ''}; ${int(d.novos)} contrato(s) novo(s).${d.fora.length ? ` ${int(d.fora.length)} contrato(s) ativo(s) ou suspenso(s) do ProFin não vieram no arquivo e ficaram como estavam.` : ''}`
function DiffSituacao({ diff }: { diff: DiffContratos }) {
  return (
    <div className="space-y-2 rounded-lg border border-ink-100 bg-brand-25 p-3">
      <div className="flex flex-wrap gap-1.5">
        <Badge tone={diff.mudancas.length ? 'warn' : 'ok'} title="A situação do contrato passa a ser a do arquivo do Omie">{int(diff.mudancas.length)} contrato(s) mudam de situação</Badge>
        <Badge tone="brand">{int(diff.novos)} contrato(s) novo(s)</Badge>
        {diff.fora.length > 0 && <Badge tone="neutral" title="Contratos ativos ou suspensos no ProFin que não estão no arquivo: ficam como estão">{int(diff.fora.length)} ativo(s)/suspenso(s) fora do arquivo</Badge>}
      </div>
      {diff.mudancas.length > 0 && <p className="text-ink-600">A situação dos contratos passa a ser a do arquivo: {resumoMudancas(diff)}.</p>}
      {diff.mudancas.length > 0 && (
        <details><summary className="cursor-pointer font-medium text-brand-700">Ver os contratos que mudam de situação</summary>
          <ul className="mt-1 max-h-48 overflow-auto">{diff.mudancas.slice(0, 300).map((x) => <li key={x.numero} className="flex gap-2"><span className="tabular font-medium">{x.numero}</span><span className="truncate text-ink-600">{x.cliente}</span><span className="ml-auto whitespace-nowrap">{x.de} → <b>{x.para}</b></span></li>)}</ul></details>
      )}
      {diff.fora.length > 0 && (
        <details><summary className="cursor-pointer font-medium text-brand-700">Ver os contratos do ProFin que não vieram no arquivo</summary>
          <ul className="mt-1 max-h-48 overflow-auto">{diff.fora.slice(0, 300).map((x) => <li key={x.numero} className="flex gap-2"><span className="tabular font-medium">{x.numero}</span><span className="truncate text-ink-600">{x.cliente}</span><span className="ml-auto">{x.situacao}</span></li>)}</ul></details>
      )}
    </div>
  )
}

/** Resultado da conferência dos títulos que não vieram no Contas a Receber (excluídos no Omie). */
function textoReconciliacao(r: ReconciliacaoOmie | undefined): string {
  if (!r) return ''
  if (r.aplicado && r.marcados > 0) return ` ${int(r.marcados)} título(s) em aberto que não vieram no arquivo foram marcados como “Excluído no Omie” e saíram da cobrança.`
  if (!r.aplicado && r.candidatos > 0) return ` Atenção: ${int(r.candidatos)} títulos em aberto não vieram no arquivo (de ${int(r.abertos_no_periodo)} no período). Nada foi alterado: confira o filtro do relatório do Omie e importe de novo.`
  return ''
}

const INFO: Record<TipoImportacao, { titulo: string; origem: string }> = {
  contas_a_receber: { titulo: 'Contas a Receber', origem: 'Omie → Finanças → Contas a Receber → Exportar Excel' },
  contratos: { titulo: 'Contratos e Serviços', origem: 'Omie → Serviços e NFS-e → Contratos e Serviços → Exibir todos → Exportar' },
}

export default function Importacoes() {
  const log = useImportacoes()
  const { can } = useAuth()
  const qc = useQueryClient()
  const toast = useToast()
  const [recalculando, setRecalculando] = useState(false)

  return (
    <div>
      <PageHeader title="Importações" subtitle={<>Contingência por Excel enquanto a sincronização automática com a API do Omie não está ativa. Depois de importar, confira em <LinkInterno to="/pipeline" seta={false}>Pipeline</LinkInterno>, <LinkInterno to="/faturamento" seta={false}>Faturamento</LinkInterno>, <LinkInterno to="/renovacoes" seta={false}>Renovações</LinkInterno> e <LinkInterno to="/integridade" seta={false}>Integridade</LinkInterno>.</>} />

      <div className="mb-5 grid gap-4 lg:grid-cols-2">
        <Importador tipo="contratos" />
        <Importador tipo="contas_a_receber" />
      </div>
      <p className="mb-6 text-[13px] text-ink-500">Dica: importe primeiro <b>Contratos e Serviços</b> (cadastra os clientes com razão social) e depois <b>Contas a Receber</b>. A importação é idempotente: reenviar o mesmo arquivo apenas atualiza os registros.</p>

      <Card>
        <CardHeader title="Histórico de importações" action={can('importar') && (
          <Button size="sm" loading={recalculando} onClick={async () => {
            setRecalculando(true)
            try { const n = await recalcularScore(); await qc.invalidateQueries(); toast(`Score recalculado para ${n} clientes`) } catch (e) { toast(e instanceof Error ? e.message : 'Falha ao recalcular', 'error') } finally { setRecalculando(false) }
          }}><RefreshCw className="size-4" aria-hidden />Recalcular score</Button>
        )} />
        <div className="overflow-x-auto px-2 pb-2 pt-2">
          <table className="w-full text-[13px]">
            <thead><tr className="border-b border-ink-100"><th className={th}>Quando</th><th className={th}>Origem</th><th className={th}>Arquivo</th><th className={cn(th, 'text-right')}>Registros</th><th className={cn(th, 'text-right')}>Duração</th><th className={th}>Status</th></tr></thead>
            <tbody>
              {(log.data ?? []).map((l) => (
                <tr key={l.id} className="border-b border-ink-100 last:border-0">
                  <td className={cn(td, 'tabular')}>{dateBR(l.data)} {new Date(l.data).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</td>
                  <td className={td}>{l.origem}</td><td className={cn(td, 'max-w-56 truncate')}>{l.arquivo ?? '—'}</td>
                  <td className={cn(td, 'tabular text-right')}>{int(l.registros)}</td>
                  <td className={cn(td, 'tabular text-right')}>{l.duracao_ms != null ? `${(l.duracao_ms / 1000).toFixed(1)} s` : '—'}</td>
                  <td className={td}><Badge tone={l.status === 'sucesso' ? 'ok' : 'danger'} title={l.erro ?? undefined}>{l.status}</Badge></td>
                </tr>
              ))}
              {log.data?.length === 0 && <tr><td colSpan={6} className="py-10 text-center text-ink-500">Nenhuma importação registrada ainda.</td></tr>}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  )
}

function Importador({ tipo }: { tipo: TipoImportacao }) {
  const { profile } = useAuth()
  const qc = useQueryClient()
  const toast = useToast()
  const input = useRef<HTMLInputElement>(null)
  const [arquivo, setArquivo] = useState<string>('')
  const [parse, setParse] = useState<ResultadoParse<TituloImport> | ResultadoParse<ContratoImport> | null>(null)
  const [erro, setErro] = useState('')
  const [lendo, setLendo] = useState(false)
  const [progresso, setProgresso] = useState<{ pct: number; etapa: string } | null>(null)
  const [concluido, setConcluido] = useState('')
  const [avisosPos, setAvisosPos] = useState<string[]>([])
  const [arrastando, setArrastando] = useState(false)
  // Contratos e Serviços: o que a importação vai fazer com a situação dos contratos (a planilha do Omie manda)
  const [diff, setDiff] = useState<DiffContratos | null>(null)

  const ler = async (file: File) => {
    setErro(''); setParse(null); setConcluido(''); setAvisosPos([]); setDiff(null); setArquivo(file.name); setLendo(true)
    try {
      const rows = await lerPlanilha(file)
      const detectado = detectarTipo(rows)
      if (detectado !== 'desconhecido' && detectado !== tipo) {
        setErro(`Este arquivo parece ser “${INFO[detectado].titulo}”. Envie-o no quadro correspondente.`)
        return
      }
      const r = tipo === 'contas_a_receber' ? parseContasReceber(rows) : parseContratos(rows)
      if (r.erro) setErro(r.erro)
      setParse(r)
      if (tipo === 'contratos' && !r.erro) setDiff(await compararContratos(r.linhas as ContratoImport[]).catch(() => null))
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Não foi possível ler o arquivo.')
    } finally { setLendo(false) }
  }

  const importar = async () => {
    if (!parse || !profile) return
    setProgresso({ pct: 0, etapa: 'Iniciando' })
    try {
      const r = await executarImportacao(tipo, parse, arquivo, profile.id, (pct, etapa) => setProgresso({ pct, etapa }))
      setConcluido(`${int(r.registros)} registros importados em ${(r.duracaoMs / 1000).toFixed(1)} s.${diff ? textoDiff(diff) : ''}${perdasOmie.qtd ? ` ${int(perdasOmie.qtd)} títulos baixados como perda (${brl(perdasOmie.valor)}) contabilizados em Perdas e PDD.` : ''}${textoReconciliacao(r.reconciliacao)}`)
      setParse(null); setDiff(null); setAvisosPos(r.avisos)
      await qc.invalidateQueries()
      toast(r.avisos.length ? 'Importação concluída, com avisos' : 'Importação concluída', r.avisos.length ? 'error' : undefined)
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Falha na importação.')
      toast('A importação falhou — nada foi perdido, tente novamente', 'error')
      void qc.invalidateQueries({ queryKey: ['importacoes'] })
    } finally { setProgresso(null) }
  }

  const amostra = parse?.linhas.slice(0, 4) ?? []
  const perdasOmie = tipo === 'contas_a_receber' && parse ? resumoPerdasOmie(parse.linhas as TituloImport[]) : { qtd: 0, valor: 0 }
  const pronto = !!parse && !parse.erro

  return (
    <Card>
      <CardHeader title={INFO[tipo].titulo} subtitle={INFO[tipo].origem} />
      <div className="p-5">
        <div
          onDragOver={(e) => { e.preventDefault(); setArrastando(true) }} onDragLeave={() => setArrastando(false)}
          onDrop={(e) => { e.preventDefault(); setArrastando(false); const f = e.dataTransfer.files[0]; if (f) void ler(f) }}
          className={cn('flex flex-col items-center gap-2 rounded-xl border-2 border-dashed px-4 py-8 text-center transition-colors', arrastando ? 'border-brand-600 bg-brand-100' : 'border-ink-200')}
        >
          {lendo ? <Loader2 className="size-7 animate-spin text-brand-600" aria-hidden /> : <FileSpreadsheet className="size-7 text-brand-600" aria-hidden />}
          <p className="text-sm font-medium">{arquivo || 'Arraste a planilha .xlsx aqui'}</p>
          <Button size="sm" onClick={() => input.current?.click()} disabled={!!progresso}>Escolher arquivo</Button>
          <input ref={input} type="file" accept=".xlsx,.xls" className="sr-only" aria-label={`Arquivo de ${INFO[tipo].titulo}`}
            onChange={(e) => { const f = e.target.files?.[0]; if (f) void ler(f); e.target.value = '' }} />
        </div>

        {erro && <div role="alert" className="mt-3 flex gap-2 rounded-lg border border-danger-200 bg-danger-50 px-3 py-2 text-[13px] text-danger-700"><AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />{erro}</div>}
        {avisosPos.length > 0 && <div role="alert" className="mt-3 space-y-1 rounded-lg border border-orange-200 bg-orange-50 px-3 py-2 text-[13px] text-orange-800">{avisosPos.map((a, i) => <p key={i} className="flex gap-1.5"><AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />{a}</p>)}</div>}
        {concluido && <div role="status" className="mt-3 flex gap-2 rounded-lg bg-cyan-100 px-3 py-2 text-[13px] text-cyan-800"><CheckCircle2 className="mt-0.5 size-4 shrink-0" aria-hidden />{concluido}</div>}

        {parse && (
          <div className="mt-4 space-y-3 text-[13px]">
            <div className="flex flex-wrap gap-1.5">
              <Badge tone={pronto ? 'ok' : 'danger'}>{int(parse.linhas.length)} registros válidos</Badge>
              <Badge>{int(parse.clientes.length)} clientes</Badge>
              {parse.ignoradas > 0 && <Badge tone="warn" title={Object.entries(parse.motivosIgnoradas).map(([k, v]) => `${k}: ${v}`).join('\n')}>{int(parse.ignoradas)} linhas ignoradas</Badge>}
              <Badge>cabeçalho na linha {parse.linhaCabecalho + 1}</Badge>
              {tipo === 'contas_a_receber' && perdasOmie.qtd > 0 && <Badge tone="danger" title="Conta corrente “Inadimplência - Perdas”: entram na importação e vão para Perdas e PDD">{int(perdasOmie.qtd)} baixados como perda · {brl(perdasOmie.valor)}</Badge>}
            </div>
            {tipo === 'contratos' && diff && <DiffSituacao diff={diff} />}
            {parse.avisos.map((a, i) => <p key={i} className="flex gap-1.5 text-orange-700"><AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden />{a}</p>)}
            {Object.keys(parse.motivosIgnoradas).length > 0 && <p className="text-ink-500">Ignoradas: {Object.entries(parse.motivosIgnoradas).map(([k, v]) => `${k} (${v})`).join(' · ')}</p>}

            <details>
              <summary className="cursor-pointer font-medium text-brand-700">Colunas identificadas</summary>
              <ul className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1">
                {parse.colunas.map((c) => (
                  <li key={c.campo} className={cn('flex justify-between gap-2', !c.encontrada && c.obrigatoria && 'text-danger-700')}>
                    <span className="text-ink-600">{c.rotulo}{c.obrigatoria && '*'}</span>
                    <span className="truncate text-right font-medium">{c.encontrada ?? (c.obrigatoria ? 'não encontrada' : '—')}</span>
                  </li>
                ))}
              </ul>
            </details>

            {amostra.length > 0 && (
              <div className="overflow-x-auto rounded-lg border border-ink-100">
                <table className="w-full text-[12px]">
                  <thead><tr className="bg-brand-25">{tipo === 'contas_a_receber'
                    ? ['NF', 'CNPJ', 'Situação', 'Vencimento', 'A receber'].map((h) => <th key={h} className={th}>{h}</th>)
                    : ['Contrato', 'CNPJ', 'Situação', 'Vigência final', 'Valor'].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
                  <tbody>
                    {tipo === 'contas_a_receber'
                      ? (amostra as TituloImport[]).map((t) => <tr key={t.id_omie} className="border-t border-ink-100"><td className={td}>{t.nota_fiscal ?? '—'}</td><td className={td}>{t.cnpj}</td><td className={td}>{t.situacao}</td><td className={td}>{dateBR(t.vencimento)}</td><td className={cn(td, 'tabular')}>{brl(t.valor_a_receber)}</td></tr>)
                      : (amostra as ContratoImport[]).map((k) => <tr key={k.numero} className="border-t border-ink-100"><td className={td}>{k.numero}</td><td className={td}>{k.cnpj}</td><td className={td}>{k.situacao}</td><td className={td}>{dateBR(k.vigencia_final)}</td><td className={cn(td, 'tabular')}>{brl(k.valor_mensal)}</td></tr>)}
                  </tbody>
                </table>
              </div>
            )}

            {progresso ? (
              <div><Progress value={progresso.pct} target={100} /><p className="mt-1 text-ink-500">{progresso.etapa}… {progresso.pct}%</p></div>
            ) : pronto && <Button variant="primary" className="w-full" onClick={() => void importar()}>Importar {int(parse.linhas.length)} registros</Button>}
          </div>
        )}
      </div>
    </Card>
  )
}
