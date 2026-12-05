import { useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, CheckCircle2, FileSpreadsheet, Loader2 } from 'lucide-react'
import { importarAnuais } from '@/data/anuais'
import { parseAnuais, type ResultadoAnuais } from '@/lib/anuaisXlsx'
import type { Matriz } from '@/lib/omie'
import { Button, Modal, Progress } from '@/components/ui'
import { useToast } from '@/components/Toast'
import { int, todayISO } from '@/lib/format'
import { invalidarAnuais } from '@/data/invalidar'

const lotes = <T,>(a: T[], n: number) => { const o: T[][] = []; for (let i = 0; i < a.length; i += n) o.push(a.slice(i, i + n)); return o }

async function lerTodasAbas(file: File): Promise<Record<string, Matriz>> {
  const XLSX = await import('xlsx')
  const wb = XLSX.read(await file.arrayBuffer(), { type: 'array', cellDates: false })
  return Object.fromEntries(wb.SheetNames.map((n) => [n, XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[n], { header: 1, raw: true, defval: null, blankrows: true }) as Matriz]))
}

/** Importação da planilha “Controle Placa Adicional — CONTRATOS ANUAIS” (RelaçãoGeral + uma aba por cliente). */
export function ImportarAnuais({ open, onClose }: { open: boolean; onClose: () => void }) {
  const qc = useQueryClient()
  const toast = useToast()
  const input = useRef<HTMLInputElement>(null)
  const [arquivo, setArquivo] = useState<File | null>(null)
  const [lido, setLido] = useState<ResultadoAnuais | null>(null)
  const [progresso, setProgresso] = useState<{ pct: number; etapa: string } | null>(null)
  const [erro, setErro] = useState('')
  const [feito, setFeito] = useState('')

  const fechar = () => { setArquivo(null); setLido(null); setErro(''); setFeito(''); onClose() }
  const escolher = async (f: File) => {
    setErro(''); setFeito(''); setLido(null); setArquivo(f); setProgresso({ pct: 10, etapa: 'Lendo as abas da planilha' })
    try {
      const r = parseAnuais(await lerTodasAbas(f), todayISO())
      if (r.erro) throw new Error(r.erro)
      setLido(r)
    } catch (e) { setErro(e instanceof Error ? e.message : 'Não foi possível ler o arquivo.') } finally { setProgresso(null) }
  }
  const importar = async () => {
    if (!lido || !arquivo) return
    setErro(''); setProgresso({ pct: 5, etapa: 'Gravando contratos, condições e unidades' })
    try {
      const L = lotes(lido.placas, 2500)
      const r = await importarAnuais({ contratos: lido.contratos, condicoes: lido.condicoes, unidades: lido.unidades, placas: L[0] ?? [], faturados: lido.faturados }, arquivo.name)
      let placas = r.placas
      for (const [i, l] of L.slice(1).entries()) { setProgresso({ pct: 30 + Math.round(((i + 1) / L.length) * 60), etapa: `Placas por mês: lote ${i + 2} de ${L.length}` }); const x = await importarAnuais({ contratos: lido.contratos, condicoes: [], unidades: [], placas: l, faturados: [] }, arquivo.name); placas += x.placas }
      await invalidarAnuais(qc)
      setFeito(`${int(lido.contratos.length)} contratos, ${int(lido.condicoes.length)} condições, ${int(lido.unidades.length)} unidades e ${int(placas)} registros de placas importados${r.mantidos_por_correcao ? ` (${r.mantidos_por_correcao} contrato(s) mantido(s) por terem sido corrigidos no ProFin)` : ''}.`)
      toast('Contratos anuais importados')
    } catch (e) { setErro(e instanceof Error ? e.message : 'Falha na importação.') } finally { setProgresso(null) }
  }

  return (
    <Modal open={open} onClose={fechar} title="Importar contratos anuais" size="lg" footer={<><Button onClick={fechar}>{feito ? 'Fechar' : 'Cancelar'}</Button>{!feito && <Button variant="primary" disabled={!lido || !!progresso} onClick={() => void importar()}>Importar</Button>}</>}>
      <div className="space-y-4 text-[13px]">
        <p className="text-ink-600">Escolha a planilha <b>Controle Placa Adicional — CONTRATOS ANUAIS</b> (aba RelaçãoGeral e uma aba por cliente). O ProFin lê os contratos, as placas mês a mês por unidade e as condições de cada ciclo (franquia e valor da placa adicional). Depois disso, o mês novo vem sozinho do consolidado do Opslog.</p>
        <input ref={input} type="file" accept=".xlsx,.xls" className="sr-only" aria-label="Planilha de contratos anuais" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void escolher(f) }} />
        <Button onClick={() => input.current?.click()}><FileSpreadsheet className="size-4" aria-hidden />{arquivo ? arquivo.name : 'Escolher planilha'}</Button>
        {progresso && <div><Progress value={progresso.pct} target={100} /><p className="mt-1 flex items-center gap-1.5 text-ink-500"><Loader2 className="size-3.5 animate-spin" aria-hidden />{progresso.etapa}</p></div>}
        {erro && <div role="alert" className="flex items-start gap-2 rounded-lg bg-red-50 p-3 text-red-800"><AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />{erro}</div>}
        {lido && !feito && (
          <div className="space-y-2 rounded-lg border border-ink-100 p-3">
            <p><b>{int(lido.contratos.length)}</b> contratos · <b>{int(lido.unidades.length)}</b> unidades · <b>{int(lido.placas.length)}</b> registros de placas · <b>{int(lido.condicoes.length)}</b> condições por vigência · <b>{int(lido.faturados.length)}</b> faturamento(s) marcado(s) como feito.</p>
            {lido.avisos.length > 0 && (
              <div>
                <p className="mb-1 font-semibold text-orange-800">Pontos para conferir depois da importação ({lido.avisos.length}):</p>
                <ul className="max-h-48 list-disc space-y-0.5 overflow-auto pl-5 text-[12.5px] text-ink-700">{lido.avisos.map((a, i) => <li key={i}>{a}</li>)}</ul>
              </div>
            )}
          </div>
        )}
        {feito && <div role="status" className="flex items-start gap-2 rounded-lg bg-emerald-50 p-3 text-emerald-800"><CheckCircle2 className="mt-0.5 size-4 shrink-0" aria-hidden />{feito}</div>}
      </div>
    </Modal>
  )
}
