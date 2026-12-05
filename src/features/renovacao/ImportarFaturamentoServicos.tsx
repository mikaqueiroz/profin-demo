import { useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, CheckCircle2, FileSpreadsheet, Loader2 } from 'lucide-react'
import { importarFaturamentoServicos } from '@/data/renovacaoServicos'
import { parseFaturamentoServicos, type ResultadoFatServicos } from '@/lib/faturamentoServicosXlsx'
import { lerPlanilha } from '@/features/importacao/importar'
import { Badge, Button, Modal } from '@/components/ui'
import { useToast } from '@/components/Toast'
import { brl, cn, competenciaLabel, int } from '@/lib/format'

/** Importa o relatório de faturamento por serviço do PERÍODO ANTERIOR à renovação (renovação de novembro → relatório de outubro). */
export function ImportarFaturamentoServicos({ open, onClose, competencia, periodo }: { open: boolean; onClose: () => void; competencia: string; periodo: string }) {
  const qc = useQueryClient()
  const toast = useToast()
  const input = useRef<HTMLInputElement>(null)
  const [arquivo, setArquivo] = useState('')
  const [p, setP] = useState<ResultadoFatServicos | null>(null)
  const [erro, setErro] = useState('')
  const [lendo, setLendo] = useState(false)
  const [enviando, setEnviando] = useState(false)
  const [concluido, setConcluido] = useState('')
  const [arrastando, setArrastando] = useState(false)

  const fechar = () => { setP(null); setArquivo(''); setErro(''); setConcluido(''); onClose() }

  // O período do arquivo tem que ser exatamente o mês anterior à renovação.
  const periodoErrado = !!p && !p.erro && p.periodo !== periodo
  const mesesArquivo = p ? Object.entries(p.meses).sort(([a], [b]) => a.localeCompare(b)).map(([m, n]) => `${competenciaLabel(m)} (${int(n)} linhas)`).join(', ') : ''

  const ler = async (file: File) => {
    setErro(''); setP(null); setConcluido(''); setArquivo(file.name); setLendo(true)
    try {
      const r = parseFaturamentoServicos(await lerPlanilha(file))
      if (r.erro) setErro(r.erro)
      setP(r)
    } catch (e) { setErro(e instanceof Error ? e.message : 'Não foi possível ler o arquivo.') } finally { setLendo(false) }
  }

  const importar = async () => {
    if (!p || p.erro || periodoErrado) return
    setEnviando(true); setErro('')
    try {
      const r = await importarFaturamentoServicos(periodo, p.linhas, arquivo)
      setConcluido(`${int(r.linhas)} serviços de ${int(r.clientes)} clientes importados (${brl(r.valor_total)}) para a renovação de ${competenciaLabel(competencia)}.`)
      setP(null)
      await qc.invalidateQueries()
      toast('Faturamento por serviço importado')
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Falha na importação.')
    } finally { setEnviando(false) }
  }

  return (
    <Modal open={open} onClose={fechar} title="Importar faturamento por serviço" size="lg"
      footer={concluido ? <Button variant="primary" onClick={fechar}>Fechar</Button>
        : <><Button onClick={fechar}>Cancelar</Button><Button variant="primary" loading={enviando} disabled={!p || !!p.erro || periodoErrado} onClick={() => void importar()}>Importar {p && !p.erro ? `${int(p.linhas.length)} serviços` : ''}</Button></>}>
      <div className="space-y-3 text-[13px]">
        <div className="rounded-lg bg-brand-50 px-3 py-2 text-ink-700">
          Renovação de <b>{competenciaLabel(competencia)}</b>: o relatório exigido é o do <b>período anterior, {competenciaLabel(periodo)}</b> (do dia 1 ao último dia do mês).
          No Omie: <i>Relatórios › Faturamento por cliente e por serviço</i>, situação “Faturado”, exportado em Excel.
        </div>
        <div onDragOver={(e) => { e.preventDefault(); setArrastando(true) }} onDragLeave={() => setArrastando(false)}
          onDrop={(e) => { e.preventDefault(); setArrastando(false); const f = e.dataTransfer.files[0]; if (f) void ler(f) }}
          className={cn('flex flex-col items-center gap-2 rounded-xl border-2 border-dashed px-4 py-6 text-center transition-colors', arrastando ? 'border-brand-600 bg-brand-100' : 'border-ink-200')}>
          {lendo ? <Loader2 className="size-7 animate-spin text-brand-600" aria-hidden /> : <FileSpreadsheet className="size-7 text-brand-600" aria-hidden />}
          <p className="text-sm font-medium">{arquivo || 'Arraste o relatório .xlsx aqui'}</p>
          <Button size="sm" onClick={() => input.current?.click()} disabled={enviando}>Escolher arquivo</Button>
          <input ref={input} type="file" accept=".xlsx,.xls" className="sr-only" aria-label="Arquivo do faturamento por serviço"
            onChange={(e) => { const f = e.target.files?.[0]; if (f) void ler(f); e.target.value = '' }} />
        </div>

        {erro && <div role="alert" className="flex gap-2 rounded-lg border border-danger-200 bg-danger-50 px-3 py-2 text-danger-700"><AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />{erro}</div>}
        {periodoErrado && (
          <div role="alert" className="flex gap-2 rounded-lg border border-danger-200 bg-danger-50 px-3 py-2 text-danger-700">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
            <span>Este arquivo traz {mesesArquivo}. Para renovar {competenciaLabel(competencia)} é preciso o relatório de <b>{competenciaLabel(periodo)}</b>, só desse mês. Exporte de novo no Omie com o período correto.</span>
          </div>
        )}
        {concluido && <div role="status" className="flex gap-2 rounded-lg bg-cyan-100 px-3 py-2 text-cyan-800"><CheckCircle2 className="mt-0.5 size-4 shrink-0" aria-hidden />{concluido}</div>}

        {p && !p.erro && !periodoErrado && (
          <div className="space-y-2">
            <div className="flex flex-wrap gap-1.5">
              <Badge tone="ok">{int(p.linhas.length)} serviços faturados</Badge>
              <Badge tone="brand">{int(p.resumo.clientes)} clientes</Badge>
              <Badge>{brl(p.resumo.valor)}</Badge>
              <Badge tone="neutral" title="Avulsos (tipo N/D) e implantação: não são reajustados">{int(p.resumo.pontuais)} pontuais</Badge>
              {Object.entries(p.ignoradas).map(([k, v]) => <Badge key={k} tone="neutral">{int(v)} ignoradas: {k}</Badge>)}
            </div>
            <p className="text-ink-600">Importar de novo o mesmo período <b>substitui</b> o relatório anterior.</p>
          </div>
        )}
      </div>
    </Modal>
  )
}
