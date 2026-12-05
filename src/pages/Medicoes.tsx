import { useMemo, useRef, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { ChevronLeft, ChevronRight, Download, FileSpreadsheet, Search, Upload } from 'lucide-react'
import { useAuth } from '@/auth/AuthProvider'
import { definirMedicao, getMedicaoExtrato, getMedicaoPlacas, importarPlacas, useMedicaoEmpresas, type MedicaoEmpresa } from '@/data/medicoes'
import { Badge, Button, Card, Empty, ErrorState, Input, PageHeader, Progress, Spinner, Stat, td, th } from '@/components/ui'
import { useToast } from '@/components/Toast'
import { lerPlanilha } from '@/features/importacao/importar'
import { baixarMedicao, montarAbas, nomeAba, nomeArquivoMedicao, parsePlacas } from '@/lib/medicaoXlsx'
import { usePersistentState } from '@/lib/usePersistentState'
import { addMonthsISO, competenciaLabel, int, todayISO } from '@/lib/format'
import { invalidarMedicao } from '@/data/invalidar'

const LOTE = 2000
const lotes = <T,>(a: T[], n: number) => { const o: T[][] = []; for (let i = 0; i < a.length; i += n) o.push(a.slice(i, i + n)); return o }

/** Medições de placas: importa o relatório de placas do Opslog do mês e exporta, para cada cliente que pedir, a planilha dele no mesmo layout. */
export default function Medicoes() {
  const { can } = useAuth()
  const qc = useQueryClient()
  const toast = useToast()
  const podeEditar = can('importar')
  const arquivo = useRef<HTMLInputElement>(null)
  const proximoMes = addMonthsISO(`${todayISO().slice(0, 7)}-01`, 1)
  const [competencia, setCompetencia] = usePersistentState('profin:medicao:competencia', proximoMes, (v) => typeof v === 'string' && /^\d{4}-\d{2}-01$/.test(v))
  const [busca, setBusca] = useState('')
  const [progresso, setProgresso] = useState<{ pct: number; etapa: string } | null>(null)
  const [exportando, setExportando] = useState<string | null>(null)
  const empresas = useMedicaoEmpresas(competencia)

  const lista = useMemo(() => {
    const q = busca.trim().toLowerCase()
    return (empresas.data ?? []).filter((e) => !q || e.empresa.toLowerCase().includes(q) || (e.apelido ?? '').toLowerCase().includes(q))
  }, [empresas.data, busca])
  const total = useMemo(() => ({ placas: (empresas.data ?? []).reduce((s, e) => s + e.placas, 0), divergentes: (empresas.data ?? []).filter((e) => e.consolidado_placas != null && e.consolidado_placas !== e.placas).length }), [empresas.data])

  const importar = async (f: File) => {
    try {
      setProgresso({ pct: 5, etapa: 'Lendo a planilha' })
      const p = parsePlacas(await lerPlanilha(f))
      if (p.erro) { toast(p.erro, 'error'); return }
      if (!p.linhas.length) { toast('Nenhuma placa encontrada na planilha.', 'error'); return }
      const partes = lotes(p.linhas, LOTE)
      for (let i = 0; i < partes.length; i++) {
        setProgresso({ pct: 10 + Math.round((i / partes.length) * 85), etapa: `Enviando as placas (${int(Math.min((i + 1) * LOTE, p.linhas.length))} de ${int(p.linhas.length)})` })
        await importarPlacas(competencia, partes[i], i === 0, f.name)
      }
      await invalidarMedicao(qc)
      toast(`Relatório de placas de ${competenciaLabel(competencia)} importado: ${int(p.linhas.length)} placa(s), ${int(p.unidades)} unidade(s) de ${int(p.empresas)} empresa(s)${p.ignoradas ? ` · ${int(p.ignoradas)} linha(s) sem empresa ou placa ignorada(s)` : ''}`)
    } catch (e) { toast(e instanceof Error ? e.message : 'Não foi possível importar o relatório', 'error') } finally { setProgresso(null); if (arquivo.current) arquivo.current.value = '' }
  }

  const salva = useMutation({
    mutationFn: (v: { e: MedicaoEmpresa; apelido: string | null; aba: boolean; op: boolean; ext: boolean }) => definirMedicao({ empresa: v.e.empresa, apelido: v.apelido, abaPorUnidade: v.aba, somenteOperacional: v.op, incluirExtrato: v.ext }),
    onSuccess: () => invalidarMedicao(qc),
    onError: (e) => toast(e instanceof Error ? e.message : 'Não foi possível salvar', 'error'),
  })

  const exportar = async (e: MedicaoEmpresa) => {
    setExportando(e.empresa)
    try {
      const placas = await getMedicaoPlacas(competencia, [e.empresa], e.somente_operacional)
      if (!placas.length) { toast('Nenhuma placa para esta medição.', 'error'); return }
      const cliente = e.apelido || e.empresa
      // com extrato, as abas seguem o modelo da Fenix: VEICULOS_CLIENTE e EXTRATO_CLIENTE
      const extratoLinhas = e.incluir_extrato ? await getMedicaoExtrato(competencia, [e.empresa]) : []
      if (e.incluir_extrato && !extratoLinhas.length) { toast(`O extrato usa o cálculo de faturamento de ${competenciaLabel(competencia)} e não há valores calculados para esta empresa. Calcule o mês (Cálculo de faturamento › Calcular) e confira se o nome da empresa é o mesmo do consolidado.`, 'error'); return }
      const abas = montarAbas(placas, e.aba_por_unidade, e.incluir_extrato ? `VEICULOS_${cliente}` : 'Página1')
      const extrato = e.incluir_extrato ? { nome: nomeAba(`EXTRATO_${cliente}`, new Set(abas.map((a) => a.nome.toLowerCase()))), linhas: extratoLinhas } : undefined
      const nome = nomeArquivoMedicao(cliente, competencia)
      await baixarMedicao(nome, abas, extrato)
      toast(`${nome}: ${int(placas.length)} placa(s) em ${abas.length} aba(s)${extrato ? ` + extrato com ${int(extratoLinhas.length)} linha(s)` : ''}`)
    } catch (err) { toast(err instanceof Error ? err.message : 'Não foi possível exportar', 'error') } finally { setExportando(null) }
  }

  return (
    <div>
      <PageHeader title="Medições de placas"
        subtitle="Importe o relatório de placas do Opslog do mês e exporte, para cada cliente que pedir, a medição dele no mesmo layout do relatório. Nada é enviado ao Omie."
        actions={podeEditar && (<>
          <input ref={arquivo} type="file" accept=".xlsx,.xls,.csv" className="sr-only" aria-label="Relatório de placas" onChange={(ev) => { const f = ev.target.files?.[0]; if (f) void importar(f) }} />
          <Button variant="primary" loading={!!progresso} onClick={() => arquivo.current?.click()}><Upload className="size-4" aria-hidden />Importar relatório de placas</Button>
        </>)} />

      <div className="mb-4 flex flex-wrap items-center gap-3">
        <div className="flex items-center gap-1 rounded-lg border border-ink-200 bg-white">
          <button aria-label="Mês anterior" onClick={() => setCompetencia(addMonthsISO(competencia, -1))} className="rounded-l-lg p-2 hover:bg-ink-100"><ChevronLeft className="size-4" /></button>
          <span className="min-w-44 text-center text-sm font-medium">Competência {competenciaLabel(competencia)}</span>
          <button aria-label="Próximo mês" onClick={() => setCompetencia(addMonthsISO(competencia, 1))} className="rounded-r-lg p-2 hover:bg-ink-100"><ChevronRight className="size-4" /></button>
        </div>
        <p className="text-[13px] text-ink-500">O relatório importado vale para a competência escolhida. Importar de novo substitui as placas dela.</p>
      </div>

      {progresso && (
        <Card className="mb-4 p-4">
          <div className="mb-2 text-[13px] text-ink-700">{progresso.etapa}</div>
          <Progress value={progresso.pct} target={100} />
        </Card>
      )}

      <div className="mb-4 grid gap-3 sm:grid-cols-3">
        <Stat label="Empresas no relatório" value={int((empresas.data ?? []).length)} sub={`competência ${competenciaLabel(competencia)}`} />
        <Stat label="Placas" value={int(total.placas)} sub="todas as placas do relatório importado" />
        <Stat label="Divergem do consolidado" value={int(total.divergentes)} tone={total.divergentes ? 'warn' : 'ok'} sub="empresas com número de placas diferente do consolidado do mês" />
      </div>

      <Card>
        <div className="flex flex-wrap items-center gap-3 border-b border-ink-100 p-3">
          <div className="relative w-72 max-w-full">
            <Search className="pointer-events-none absolute left-2.5 top-2.5 size-4 text-ink-400" aria-hidden />
            <Input value={busca} onChange={(ev) => setBusca(ev.target.value)} placeholder="Buscar empresa ou nome do arquivo" aria-label="Buscar empresa" className="pl-8" />
          </div>
          <span className="ml-auto text-[13px] text-ink-500">{int(lista.length)} empresa(s)</span>
        </div>
        {empresas.isLoading ? <Spinner /> : empresas.error ? <ErrorState error={empresas.error} retry={() => void empresas.refetch()} /> : !(empresas.data ?? []).length ? (
          <Empty icon={<FileSpreadsheet className="size-8" aria-hidden />} title="Nenhum relatório de placas importado para este mês">
            {podeEditar ? 'Use “Importar relatório de placas” com o relatório de placas do Opslog (colunas NOME EMPRESA, NOME UNIDADE, STATUS_UNIDADE, USADA PARA, PLACA, MARCA, MODELO, TIPO, KM_ATUAL e DATA_HORA_CADASTRO).' : 'Peça a quem importa os dados para carregar o relatório de placas deste mês.'}
          </Empty>
        ) : !lista.length ? <Empty title="Nenhuma empresa encontrada">Ajuste a busca.</Empty> : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1060px] text-[13px]">
              <thead><tr>
                <th className={th}>Empresa</th><th className={`${th} text-right`}>Unidades</th><th className={`${th} text-right`}>Placas</th><th className={`${th} text-right`}>Operacionais</th><th className={th}>Consolidado</th>
                <th className={th}>Nome no arquivo</th><th className={th}>Uma aba por unidade</th><th className={th}>Só operacionais</th><th className={th}>Incluir extrato</th><th className={th} />
              </tr></thead>
              <tbody>
                {lista.map((e) => (
                  <LinhaEmpresa key={e.empresa} e={e} podeEditar={podeEditar} exportando={exportando === e.empresa} onSalvar={(apelido, aba, op, ext) => salva.mutate({ e, apelido, aba, op, ext })} onExportar={() => void exportar(e)} />
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  )
}

function LinhaEmpresa({ e, podeEditar, exportando, onSalvar, onExportar }: { e: MedicaoEmpresa; podeEditar: boolean; exportando: boolean; onSalvar: (apelido: string | null, aba: boolean, op: boolean, ext: boolean) => void; onExportar: () => void }) {
  const [apelido, setApelido] = useState(e.apelido ?? '')
  const guardaApelido = () => { const v = apelido.trim(); if (v !== (e.apelido ?? '')) onSalvar(v || null, e.aba_por_unidade, e.somente_operacional, e.incluir_extrato) }
  const confere = e.consolidado_placas == null ? <span className="text-ink-400">—</span>
    : e.consolidado_placas === e.placas ? <Badge tone="ok">Confere ({int(e.consolidado_placas)})</Badge>
    : <Badge tone="warn" title="O consolidado do mês tem outro número de placas para esta empresa">Consolidado: {int(e.consolidado_placas)}</Badge>
  return (
    <tr className="border-t border-ink-100 hover:bg-brand-25">
      <td className={`${td} font-medium`}>{e.empresa}</td>
      <td className={`${td} tabular text-right`}>{int(e.unidades)}</td>
      <td className={`${td} tabular text-right`}>{int(e.placas)}</td>
      <td className={`${td} tabular text-right`}>{int(e.operacionais)}</td>
      <td className={td}>{confere}</td>
      <td className={td}><Input value={apelido} disabled={!podeEditar} onChange={(ev) => setApelido(ev.target.value)} onBlur={guardaApelido} placeholder={e.empresa} aria-label={`Nome no arquivo de ${e.empresa}`} className="h-8 w-52" /></td>
      <td className={td}><input type="checkbox" className="size-4 accent-brand-600" disabled={!podeEditar} checked={e.aba_por_unidade} onChange={(ev) => onSalvar(apelido.trim() || null, ev.target.checked, e.somente_operacional, e.incluir_extrato)} aria-label={`Uma aba por unidade: ${e.empresa}`} /></td>
      <td className={td}><input type="checkbox" className="size-4 accent-brand-600" disabled={!podeEditar} checked={e.somente_operacional} onChange={(ev) => onSalvar(apelido.trim() || null, e.aba_por_unidade, ev.target.checked, e.incluir_extrato)} aria-label={`Só operacionais: ${e.empresa}`} /></td>
      <td className={td}><input type="checkbox" className="size-4 accent-brand-600" disabled={!podeEditar} checked={e.incluir_extrato} onChange={(ev) => onSalvar(apelido.trim() || null, e.aba_por_unidade, e.somente_operacional, ev.target.checked)} aria-label={`Incluir extrato: ${e.empresa}`} title="Junta à medição a aba de extrato com os valores do cálculo de faturamento do mês" /></td>
      <td className={`${td} text-right`}><Button size="sm" loading={exportando} onClick={onExportar}><Download className="size-4" aria-hidden />Exportar</Button></td>
    </tr>
  )
}
