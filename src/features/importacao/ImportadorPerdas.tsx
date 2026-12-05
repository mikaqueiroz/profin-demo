import { useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, CheckCircle2, FileSpreadsheet, Loader2 } from 'lucide-react'
import { useAuth } from '@/auth/AuthProvider'
import { Badge, Button, Card, CardHeader, Progress } from '@/components/ui'
import { useToast } from '@/components/Toast'
import { brl, cn, int, monthShort } from '@/lib/format'
import { parsePerdas, type ResultadoPerdas } from '@/lib/perdasXlsx'
import { importarPerdas, notasNoCartorio, type ResumoPerdas } from './importarPerdas'
import { lerPlanilha } from './importar'

/** Perdas reconhecidas: aba “PERDAS - Total” da planilha “Gestão de Perdas e PDD”. Marca as notas já registradas no cartório. */
export function ImportadorPerdas() {
  const { profile } = useAuth()
  const qc = useQueryClient()
  const toast = useToast()
  const input = useRef<HTMLInputElement>(null)
  const [arquivo, setArquivo] = useState('')
  const [p, setP] = useState<ResultadoPerdas | null>(null)
  const [noCartorio, setNoCartorio] = useState<number | null>(null)
  const [erro, setErro] = useState('')
  const [lendo, setLendo] = useState(false)
  const [progresso, setProgresso] = useState<number | null>(null)
  const [concluido, setConcluido] = useState<ResumoPerdas | null>(null)
  const [arrastando, setArrastando] = useState(false)

  const ler = async (file: File) => {
    setErro(''); setP(null); setConcluido(null); setNoCartorio(null); setArquivo(file.name); setLendo(true)
    try {
      const r = parsePerdas(await lerPlanilha(file, /perdas.*total/i))
      if (r.erro) setErro(r.erro)
      setP(r)
      if (!r.erro) setNoCartorio((await notasNoCartorio(r.linhas.map((l) => l.nota_fiscal))).size)
    } catch (e) { setErro(e instanceof Error ? e.message : 'Não foi possível ler o arquivo.') } finally { setLendo(false) }
  }

  const importar = async () => {
    if (!p || !profile) return
    setProgresso(0)
    try {
      const r = await importarPerdas(p.linhas, arquivo, profile.id, setProgresso)
      setConcluido(r); setP(null)
      await qc.invalidateQueries()
      toast('Perdas importadas')
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Falha na importação.')
      toast('A importação falhou — nada foi perdido, tente novamente', 'error')
    } finally { setProgresso(null) }
  }

  const total = p?.linhas.reduce((s, l) => s + l.valor, 0) ?? 0
  return (
    <Card>
      <CardHeader title="Perdas reconhecidas (Gestão de Perdas e PDD)" subtitle="Aba “PERDAS - Total”: registra as notas com baixa contábil (mês e valor). Alimentam a tela Perdas e PDD e marcam o Cartório." />
      <div className="p-5">
        <div onDragOver={(e) => { e.preventDefault(); setArrastando(true) }} onDragLeave={() => setArrastando(false)}
          onDrop={(e) => { e.preventDefault(); setArrastando(false); const f = e.dataTransfer.files[0]; if (f) void ler(f) }}
          className={cn('flex flex-col items-center gap-2 rounded-xl border-2 border-dashed px-4 py-8 text-center transition-colors', arrastando ? 'border-brand-600 bg-brand-100' : 'border-ink-200')}>
          {lendo ? <Loader2 className="size-7 animate-spin text-brand-600" aria-hidden /> : <FileSpreadsheet className="size-7 text-brand-600" aria-hidden />}
          <p className="text-sm font-medium">{arquivo || 'Arraste a planilha .xlsx aqui'}</p>
          <Button size="sm" onClick={() => input.current?.click()} disabled={progresso != null}>Escolher arquivo</Button>
          <input ref={input} type="file" accept=".xlsx,.xls" className="sr-only" aria-label="Arquivo da planilha de perdas e PDD"
            onChange={(e) => { const f = e.target.files?.[0]; if (f) void ler(f); e.target.value = '' }} />
        </div>

        {erro && <div role="alert" className="mt-3 flex gap-2 rounded-lg border border-danger-200 bg-danger-50 px-3 py-2 text-[13px] text-danger-700"><AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />{erro}</div>}
        {concluido && (
          <div role="status" className="mt-3 flex gap-2 rounded-lg bg-cyan-100 px-3 py-2 text-[13px] text-cyan-800"><CheckCircle2 className="mt-0.5 size-4 shrink-0" aria-hidden />
            <span>{int(concluido.gravadas)} perdas novas{concluido.atualizadas > 0 && ` e ${int(concluido.atualizadas)} atualizadas`}. {int(concluido.noCartorio)} delas já têm registro de cartório.</span>
          </div>
        )}

        {p && !p.erro && (
          <div className="mt-4 space-y-3 text-[13px]">
            <div className="flex flex-wrap gap-1.5">
              <Badge tone="danger">{int(p.linhas.length)} notas como perda</Badge>
              <Badge tone="brand">{brl(total)}</Badge>
              {noCartorio != null && <Badge tone="neutral">{int(noCartorio)} já estão no cartório</Badge>}
              {p.pagas.length > 0 && <Badge tone="neutral" title="Reconhecidas e depois recebidas: não contam como perda">{int(p.pagas.length)} “pago” (ignoradas)</Badge>}
            </div>
            <ul className="grid grid-cols-2 gap-x-4 gap-y-1">
              {Object.entries(p.porMes).sort().map(([m, v]) => (
                <li key={m} className="flex justify-between gap-2"><span className="text-ink-600">{m.length === 10 ? monthShort(m) : m}</span><span className="tabular font-medium">{int(v.qtd)} · {brl(v.valor)}</span></li>
              ))}
            </ul>
            {p.avisos.map((a, i) => <p key={i} className="flex gap-1.5 text-orange-700"><AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden />{a}</p>)}
            <p className="rounded-lg bg-brand-50 px-3 py-2 text-ink-600">A perda vale com ou sem registro de cartório; reimportar atualiza mês e valor. Notas marcadas como “pago” no lugar do mês não contam como perda.</p>
            {progresso != null
              ? <div><Progress value={progresso} target={100} /><p className="mt-1 text-ink-500">Marcando… {progresso}%</p></div>
              : <Button variant="primary" className="w-full" onClick={() => void importar()}>Importar {int(p.linhas.length)} perdas</Button>}
          </div>
        )}
      </div>
    </Card>
  )
}
