import { useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, CheckCircle2, FileSpreadsheet, Loader2 } from 'lucide-react'
import { importarAssessoria } from '@/data/assessoria'
import { parseAssessoria, type ResultadoAssessoria } from '@/lib/assessoriaXlsx'
import { lerPlanilha } from '@/features/importacao/importar'
import { Badge, Button, Field, Input, Modal } from '@/components/ui'
import { useToast } from '@/components/Toast'
import { brl, cn, int, todayISO } from '@/lib/format'

/** Importa o relatório “Títulos em Cobrança” da assessoria. A data do relatório define a ordem das importações e o retrato da evolução. */
export function ImportarRelatorio({ open, onClose }: { open: boolean; onClose: () => void }) {
  const qc = useQueryClient()
  const toast = useToast()
  const input = useRef<HTMLInputElement>(null)
  const [arquivo, setArquivo] = useState('')
  const [p, setP] = useState<ResultadoAssessoria | null>(null)
  const [dataRef, setDataRef] = useState(todayISO())
  const [erro, setErro] = useState('')
  const [lendo, setLendo] = useState(false)
  const [enviando, setEnviando] = useState(false)
  const [concluido, setConcluido] = useState('')
  const [arrastando, setArrastando] = useState(false)

  const fechar = () => { setP(null); setArquivo(''); setErro(''); setConcluido(''); onClose() }

  const ler = async (file: File) => {
    setErro(''); setP(null); setConcluido(''); setArquivo(file.name); setLendo(true)
    try {
      const r = parseAssessoria(await lerPlanilha(file))
      if (r.erro) setErro(r.erro)
      setP(r)
    } catch (e) { setErro(e instanceof Error ? e.message : 'Não foi possível ler o arquivo.') } finally { setLendo(false) }
  }

  const importar = async () => {
    if (!p || p.erro) return
    setEnviando(true); setErro('')
    try {
      const r = await importarAssessoria(p.linhas, dataRef, arquivo)
      setConcluido(`${int(r.linhas)} títulos importados: ${int(r.novos)} novos${r.saidas ? `, ${int(r.saidas)} saíram do relatório` : ''}.`)
      setP(null)
      await qc.invalidateQueries()
      toast('Relatório da assessoria importado')
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Falha na importação.')
    } finally { setEnviando(false) }
  }

  return (
    <Modal open={open} onClose={fechar} title="Importar relatório da assessoria" size="lg"
      footer={concluido ? <Button variant="primary" onClick={fechar}>Fechar</Button>
        : <><Button onClick={fechar}>Cancelar</Button><Button variant="primary" loading={enviando} disabled={!p || !!p.erro} onClick={() => void importar()}>Importar {p && !p.erro ? `${int(p.linhas.length)} títulos` : ''}</Button></>}>
      <div className="space-y-3 text-[13px]">
        <p className="text-ink-600">Arquivo “Títulos em Cobrança” (.xlsx) enviado pela assessoria. Os títulos que <b>não vierem</b> no arquivo, da mesma carteira, ficam marcados como “saíram do relatório” (pagos, devolvidos ou encerrados).</p>
        <div onDragOver={(e) => { e.preventDefault(); setArrastando(true) }} onDragLeave={() => setArrastando(false)}
          onDrop={(e) => { e.preventDefault(); setArrastando(false); const f = e.dataTransfer.files[0]; if (f) void ler(f) }}
          className={cn('flex flex-col items-center gap-2 rounded-xl border-2 border-dashed px-4 py-6 text-center transition-colors', arrastando ? 'border-brand-600 bg-brand-100' : 'border-ink-200')}>
          {lendo ? <Loader2 className="size-7 animate-spin text-brand-600" aria-hidden /> : <FileSpreadsheet className="size-7 text-brand-600" aria-hidden />}
          <p className="text-sm font-medium">{arquivo || 'Arraste o relatório .xlsx aqui'}</p>
          <Button size="sm" onClick={() => input.current?.click()} disabled={enviando}>Escolher arquivo</Button>
          <input ref={input} type="file" accept=".xlsx,.xls" className="sr-only" aria-label="Arquivo do relatório da assessoria"
            onChange={(e) => { const f = e.target.files?.[0]; if (f) void ler(f); e.target.value = '' }} />
        </div>

        {erro && <div role="alert" className="flex gap-2 rounded-lg border border-danger-200 bg-danger-50 px-3 py-2 text-danger-700"><AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />{erro}</div>}
        {concluido && <div role="status" className="flex gap-2 rounded-lg bg-cyan-100 px-3 py-2 text-cyan-800"><CheckCircle2 className="mt-0.5 size-4 shrink-0" aria-hidden />{concluido}</div>}

        {p && !p.erro && (
          <div className="space-y-3">
            <div className="flex flex-wrap gap-1.5">
              <Badge tone="ok">{int(p.linhas.length)} títulos</Badge>
              <Badge tone="brand">{int(p.resumo.processos)} processos</Badge>
              <Badge>{brl(p.resumo.valor)} encaminhado</Badge>
              <Badge tone="ok">{brl(p.resumo.repasse)} repassado</Badge>
              <Badge tone="warn">{brl(p.resumo.saldo)} em saldo</Badge>
              {Object.entries(p.resumo.situacoes).map(([k, v]) => <Badge key={k} tone="neutral">{int(v)} {k}</Badge>)}
              {Object.entries(p.ignoradas).map(([k, v]) => <Badge key={k} tone="neutral">{int(v)} ignoradas: {k}</Badge>)}
            </div>
            {p.avisos.map((a, i) => <p key={i} className="flex gap-1.5 text-orange-700"><AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden />{a}</p>)}
            <Field label="Data do relatório" hint="A data em que a assessoria gerou o arquivo. Relatórios devem ser importados em ordem de data.">
              <Input type="date" value={dataRef} max={todayISO()} onChange={(e) => setDataRef(e.target.value)} />
            </Field>
          </div>
        )}
      </div>
    </Modal>
  )
}
