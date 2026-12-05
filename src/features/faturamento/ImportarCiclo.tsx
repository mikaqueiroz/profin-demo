import { useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, CheckCircle2, FileSpreadsheet, Loader2 } from 'lucide-react'
import { getIntegridade } from '@/data/integridade'
import { converterKits, getFatResumo, importarColaboradores, importarHist, importarItens, importarUso, type FatItem } from '@/data/faturamentoCalc'
import { parseFatBase, parseFatColaboradores, parseFatConsolidado, parseFatMensal } from '@/lib/faturamentoXlsx'
import { normalizar, type Matriz } from '@/lib/omie'
import { lerPlanilha } from '@/features/importacao/importar'
import { Button, Field, Modal, Progress, Select } from '@/components/ui'
import { useToast } from '@/components/Toast'
import { addMonthsISO, competenciaLabel, int } from '@/lib/format'
import { invalidarFaturamento } from '@/data/invalidar'

const lotes = <T,>(a: T[], n: number) => { const o: T[][] = []; for (let i = 0; i < a.length; i += n) o.push(a.slice(i, i + n)); return o }
const MESES = ['janeiro', 'fevereiro', 'marco', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro']
const semAcento = (s: string) => s.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase()
/** Nome provável da aba de um mês (“Setembro 2026”). */
const abaDoMes = (abas: string[], iso: string) => { const m = MESES[Number(iso.slice(5, 7)) - 1]; return abas.find((a) => semAcento(a).startsWith(m) && a.includes(iso.slice(0, 4))) ?? '' }

async function listarAbas(file: File): Promise<string[]> {
  const XLSX = await import('xlsx')
  return XLSX.read(await file.arrayBuffer(), { type: 'array', bookSheets: true }).SheetNames
}
async function lerAbas(file: File, nomes: string[]): Promise<Record<string, Matriz>> {
  const XLSX = await import('xlsx')
  const wb = XLSX.read(await file.arrayBuffer(), { type: 'array', sheets: nomes, cellDates: false })
  return Object.fromEntries(nomes.map((n) => [n, XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[n], { header: 1, raw: true, defval: null, blankrows: true }) as Matriz]))
}

/** Importações do ciclo: cadastro e meses da planilha de controle; consolidado e colaboradores do Opslog. */
export function ImportarCiclo({ open, onClose, competencia, itens = [] }: { open: boolean; onClose: () => void; competencia: string; itens?: FatItem[] }) {
  const qc = useQueryClient()
  const toast = useToast()
  const planilha = useRef<HTMLInputElement>(null)
  const consolidado = useRef<HTMLInputElement>(null)
  const colab = useRef<HTMLInputElement>(null)
  const anterior = addMonthsISO(competencia, -1)

  const [arqPlanilha, setArqPlanilha] = useState<File | null>(null)
  const [abas, setAbas] = useState<string[]>([])
  const [abaBase, setAbaBase] = useState('')
  const [abaAnt, setAbaAnt] = useState('')
  const [abaAtual, setAbaAtual] = useState('')
  const [progresso, setProgresso] = useState<{ pct: number; etapa: string } | null>(null)
  const [msgs, setMsgs] = useState<string[]>([])
  const [erro, setErro] = useState('')
  const [competenciaUso, setCompetenciaUso] = useState(competencia)

  const log = (m: string) => setMsgs((x) => [...x, m])
  const fechar = () => { setMsgs([]); setErro(''); onClose() }

  const escolherPlanilha = async (f: File) => {
    setErro(''); setMsgs([]); setArqPlanilha(f); setProgresso({ pct: 5, etapa: 'Lendo as abas do arquivo' })
    try {
      const nomes = await listarAbas(f)
      setAbas(nomes)
      setAbaBase(nomes.find((n) => /^base$/i.test(n.trim())) ?? '')
      if (!nomes.some((n) => /^base$/i.test(n.trim()))) setErro('Não encontrei a aba “BASE” neste arquivo. Escolha manualmente a aba do cadastro (ela tem as colunas COD_EMPRESA e Tipo de Cobrança) ou deixe “Não importar”.')
      setAbaAtual(abaDoMes(nomes, competencia))
      setAbaAnt(abaDoMes(nomes, anterior))
    } catch (e) { setErro(e instanceof Error ? e.message : 'Não foi possível ler o arquivo.') } finally { setProgresso(null) }
  }

  const importarPlanilha = async () => {
    if (!arqPlanilha) return
    const nomes = [abaBase, abaAnt, abaAtual].filter(Boolean)
    if (!nomes.length) { setErro('Escolha ao menos uma aba para importar.'); return }
    setErro(''); setMsgs([]); setProgresso({ pct: 2, etapa: 'Lendo as abas escolhidas (pode levar alguns segundos)' })
    try {
      const m = await lerAbas(arqPlanilha, nomes)
      let feito = 0
      if (abaBase) {
        // catálogo do ProFin (descrição → código): completa o código do serviço quando a planilha vem sem ele
        const catalogo: Record<string, string> = {}
        for (const i of itens) if (i.codigo_produto && i.produto) catalogo[normalizar(i.produto)] = i.codigo_produto
        const p = parseFatBase(m[abaBase], catalogo)
        if (p.erro) {
          const certa = abas.find((n) => /^base$/i.test(n.trim()))
          throw new Error(`Cadastro (aba “${abaBase}”): ${p.erro}${certa && certa !== abaBase ? ` Selecione a aba “${certa}” em Cadastro (BASE).` : ''}`)
        }
        const L = lotes(p.linhas, 1500); let novos = 0, mantidos = 0
        for (const [i, l] of L.entries()) { const r = await importarItens(l, arqPlanilha.name); novos += r.novos; mantidos += r.mantidos_por_correcao; setProgresso({ pct: 10 + Math.round(((i + 1) / L.length) * 50), etapa: `Cadastro: lote ${i + 1} de ${L.length}` }) }
        // todo kit é do contrato, não da unidade: o que entrou por unidade já vira kit do contrato (contrato resolvido/faturado no mês fica de fora e usa o botão da tela do contrato)
        try { const k = await converterKits(null); if (k.convertidos) log(`Kits: ${int(k.convertidos)} serviço(s) com kit por unidade convertido(s) para kits do contrato${k.travados.length ? `; ${int(k.travados.length)} de contrato já resolvido ficaram de fora` : ''}.`) } catch { log('Atenção — kits: não foi possível converter os kits por unidade; use o botão “Converter para kits do contrato” no contrato.') }
        for (const a of p.avisos) log(`Atenção — cadastro: ${a}`)
        // qualidade do cadastro depois da importação: o que ficou sem valor, preço ou código (detalhes na tela Integridade)
        try {
          const ig = await getIntegridade()
          const f = (c: string) => ig.find((x) => x.codigo === c)?.qtd ?? 0
          const falhas = [[f('kit_sem_valor_ou_quantidade'), 'kit(s) sem valor ou quantidade'], [f('servico_sem_preco'), 'serviço(s) sem preço para o modo'], [f('servico_sem_codigo'), 'serviço(s) sem código (SRV)'], [f('vigencia_invertida'), 'contrato(s) com vigência final antes da inicial']].filter(([n]) => (n as number) > 0)
          if (falhas.length) log(`Atenção — qualidade do cadastro: ${falhas.map(([n, t]) => `${int(n as number)} ${t}`).join('; ')}. Veja a tela Integridade e corrija antes de calcular.`)
        } catch { /* a checagem é só um aviso; a tela Integridade continua disponível */ }
        log(`Cadastro: ${int(p.linhas.length)} itens (${int(novos)} novos${mantidos ? `, ${int(mantidos)} mantidos por terem sido corrigidos no ProFin` : ''}).`); feito++
      }
      for (const [aba, comp, rotulo] of [[abaAnt, anterior, 'mês anterior'], [abaAtual, competencia, 'planilha do mês']] as const) {
        if (!aba) continue
        const p = parseFatMensal(m[aba])
        if (p.erro) throw new Error(`${aba}: ${p.erro}`)
        const L = lotes(p.linhas, 3000)
        for (const [i, l] of L.entries()) { await importarHist(comp, l, i === 0); setProgresso({ pct: 65 + feito * 15 + Math.round(((i + 1) / L.length) * 10), etapa: `${aba}: lote ${i + 1} de ${L.length}` }) }
        log(`${aba} (${rotulo}): ${int(p.linhas.length)} linhas, ${int(p.resumo.comProvaReal)} com prova real.${p.avisos.length ? ' Atenção: ' + p.avisos.join(' ') : ''}`); feito++
      }
      await invalidarFaturamento(qc)
      toast('Planilha importada')
    } catch (e) { setErro(e instanceof Error ? e.message : 'Falha na importação.') } finally { setProgresso(null) }
  }

  const importarConsolidado = async (f: File) => {
    setErro(''); setMsgs([]); setProgresso({ pct: 10, etapa: 'Lendo o consolidado' })
    try {
      const rows = await lerPlanilha(f)
      const p = parseFatConsolidado(rows)
      if (p.erro) throw new Error(p.erro)
      const comp = p.competencia ?? competenciaUso
      setProgresso({ pct: 60, etapa: 'Gravando o uso por unidade' })
      const r = await importarUso(comp, p.linhas, f.name)
      log(`Uso de ${competenciaLabel(comp)}: ${int(r.unidades)} unidades, ${int(p.resumo.placas)} placas, ${int(p.resumo.usuariosJornada)} usuários do controle de jornada.`)
      for (const a of p.avisos) log(`Atenção — ${a}`)
      // compara com o consolidado do mês anterior: queda ou salto grande de unidades ou placas costuma ser arquivo errado ou formato novo
      try {
        const ant = await getFatResumo(addMonthsISO(comp, -1))
        const dU = ant.uso.unidades ? (r.unidades - ant.uso.unidades) / ant.uso.unidades : 0
        const dP = ant.uso.placas ? ((p.resumo.placas ?? 0) - ant.uso.placas) / ant.uso.placas : 0
        if (Math.abs(dU) > 0.2 || Math.abs(dP) > 0.2) log(`Atenção — comparação com ${competenciaLabel(addMonthsISO(comp, -1))}: unidades ${int(ant.uso.unidades)} → ${int(r.unidades)} (${(dU * 100).toFixed(0)}%) e placas ${int(ant.uso.placas)} → ${int(p.resumo.placas)} (${(dP * 100).toFixed(0)}%). Variação acima de 20%: confira se o arquivo é do mês certo.`)
      } catch { /* sem o mês anterior não há o que comparar */ }
      setCompetenciaUso(comp)
      await invalidarFaturamento(qc)
      toast(p.avisos.length ? 'Consolidado importado — leia os avisos de formato' : 'Consolidado importado')
    } catch (e) { setErro(e instanceof Error ? e.message : 'Falha na importação.') } finally { setProgresso(null) }
  }

  const importarColab = async (f: File) => {
    setErro(''); setMsgs([]); setProgresso({ pct: 10, etapa: 'Lendo os colaboradores (arquivo grande)' })
    try {
      const p = parseFatColaboradores(await lerPlanilha(f))
      if (p.erro) throw new Error(p.erro)
      setProgresso({ pct: 70, etapa: 'Gravando' })
      const r = await importarColaboradores(competenciaUso, p.linhas)
      log(`Colaboradores: ${int(p.resumo.ativos)} ativos em ${int(p.resumo.unidades)} unidades; ${int(r.unidades_com_colaboradores)} unidades casaram com o consolidado de ${competenciaLabel(competenciaUso)}.`)
      await invalidarFaturamento(qc)
    } catch (e) { setErro(e instanceof Error ? e.message : 'Falha na importação.') } finally { setProgresso(null) }
  }

  return (
    <Modal open={open} onClose={fechar} title={`Importações do ciclo de ${competenciaLabel(competencia)}`} size="lg" footer={<Button variant="primary" onClick={fechar}>Fechar</Button>}>
      <div className="space-y-5 text-[13px]">
        <section>
          <h3 className="mb-1 font-semibold">Consolidado e placas do mês — Opslog</h3>
          <p className="mb-2 text-ink-600">Arquivo <i>consolidado_faturamento</i> (uma linha por unidade, com placas e usuários do controle de jornada). A competência vem do próprio arquivo. <b>Importe também o consolidado do mês anterior</b>: é dele que sai a comparação de placas e faixa.</p>
          <Button size="sm" disabled={!!progresso} onClick={() => consolidado.current?.click()}><FileSpreadsheet className="size-4" aria-hidden />Escolher consolidado</Button>
          <input ref={consolidado} type="file" accept=".xlsx,.xls,.csv" className="sr-only" aria-label="Consolidado do Opslog" onChange={(e) => { const f = e.target.files?.[0]; if (f) void importarConsolidado(f); e.target.value = '' }} />
        </section>

        <details className="rounded-lg border border-ink-100 p-3">
          <summary className="cursor-pointer text-[12px] font-semibold uppercase tracking-wide text-ink-500">Cargas que não são mensais (cadastro BASE e colaboradores)</summary>
          <div className="mt-3 space-y-5">
        <section>
          <h3 className="mb-1 font-semibold">Planilha de controle de faturamento (cadastro BASE e abas)</h3>
          <p className="mb-2 text-ink-600">Traz o <b>cadastro (aba BASE)</b> e, se quiser, as abas do <b>mês anterior</b> (status e prova real) e <b>do mês</b> (para comparar o cálculo do ProFin com a planilha). O cadastro corrigido no ProFin não é sobrescrito.</p>
          <Button size="sm" disabled={!!progresso} onClick={() => planilha.current?.click()}><FileSpreadsheet className="size-4" aria-hidden />{arqPlanilha ? arqPlanilha.name : 'Escolher planilha'}</Button>
          <input ref={planilha} type="file" accept=".xlsx,.xls" className="sr-only" aria-label="Planilha de controle de faturamento" onChange={(e) => { const f = e.target.files?.[0]; if (f) void escolherPlanilha(f); e.target.value = '' }} />
          {abas.length > 0 && (
            <div className="mt-3 grid gap-3 sm:grid-cols-3">
              <Field label="Cadastro (BASE)"><Select value={abaBase} onChange={(e) => setAbaBase(e.target.value)}><option value="">Não importar</option>{abas.map((a) => <option key={a}>{a}</option>)}</Select></Field>
              <Field label={`Mês anterior (${competenciaLabel(anterior)})`}><Select value={abaAnt} onChange={(e) => setAbaAnt(e.target.value)}><option value="">Não importar</option>{abas.map((a) => <option key={a}>{a}</option>)}</Select></Field>
              <Field label={`Planilha do mês (${competenciaLabel(competencia)})`}><Select value={abaAtual} onChange={(e) => setAbaAtual(e.target.value)}><option value="">Não importar</option>{abas.map((a) => <option key={a}>{a}</option>)}</Select></Field>
              <div className="sm:col-span-3"><Button variant="primary" disabled={!!progresso} onClick={() => void importarPlanilha()}>Importar as abas escolhidas</Button></div>
            </div>
          )}
        </section>
            <section>
              <h3 className="mb-1 font-semibold">Colaboradores (informativo)</h3>
              <Button size="sm" disabled={!!progresso} onClick={() => colab.current?.click()}>Escolher arquivo de colaboradores</Button>
              <input ref={colab} type="file" accept=".xlsx,.xls,.csv" className="sr-only" aria-label="Arquivo de colaboradores" onChange={(e) => { const f = e.target.files?.[0]; if (f) void importarColab(f); e.target.value = '' }} />
            </section>
          </div>
        </details>

        {progresso && <div><Progress value={progresso.pct} target={100} /><p className="mt-1 flex items-center gap-1.5 text-ink-500"><Loader2 className="size-3.5 animate-spin" aria-hidden />{progresso.etapa}</p></div>}
        {erro && <div role="alert" className="flex gap-2 rounded-lg border border-danger-200 bg-danger-50 px-3 py-2 text-danger-700"><AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />{erro}</div>}
        {msgs.map((m, i) => <div key={i} role="status" className="flex gap-2 rounded-lg bg-cyan-100 px-3 py-2 text-cyan-800"><CheckCircle2 className="mt-0.5 size-4 shrink-0" aria-hidden />{m}</div>)}
        <p className="text-ink-500">Depois das importações, use <b>Calcular faturamento</b> na tela. Na PoC nada é enviado ao Omie.</p>
      </div>
    </Modal>
  )
}
