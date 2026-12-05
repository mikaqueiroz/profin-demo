import { useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, CheckCircle2, FileSpreadsheet, Loader2 } from 'lucide-react'
import { useAuth } from '@/auth/AuthProvider'
import { Badge, Button, Card, CardHeader, Progress } from '@/components/ui'
import { useToast } from '@/components/Toast'
import { cn, int } from '@/lib/format'
import { parseCartorio, type ResultadoCartorio } from '@/lib/cartorioXlsx'
import { contarNotasEncontradas, importarCartorio } from './importarCartorio'
import { lerPlanilha } from './importar'

/** Carga do cartório que hoje vive na planilha “3_EM CARTÓRIO”. */
export function ImportadorCartorio() {
  const { profile } = useAuth()
  const qc = useQueryClient()
  const toast = useToast()
  const input = useRef<HTMLInputElement>(null)
  const [arquivo, setArquivo] = useState('')
  const [p, setP] = useState<ResultadoCartorio | null>(null)
  const [erro, setErro] = useState('')
  const [lendo, setLendo] = useState(false)
  const [sobrescrever, setSobrescrever] = useState(false)
  const [encontradas, setEncontradas] = useState<number | null>(null)
  const [progresso, setProgresso] = useState<number | null>(null)
  const [concluido, setConcluido] = useState('')
  const [arrastando, setArrastando] = useState(false)

  const ler = async (file: File) => {
    setErro(''); setP(null); setConcluido(''); setEncontradas(null); setArquivo(file.name); setLendo(true)
    try {
      const r = parseCartorio(await lerPlanilha(file))
      if (r.erro) setErro(r.erro)
      setP(r)
      if (!r.erro) setEncontradas(await contarNotasEncontradas(r.linhas.map((l) => l.nota_fiscal)))
    } catch (e) { setErro(e instanceof Error ? e.message : 'Não foi possível ler o arquivo.') } finally { setLendo(false) }
  }

  const importar = async () => {
    if (!p || !profile) return
    setProgresso(0)
    try {
      const r = await importarCartorio(p.linhas, { sobrescrever }, arquivo, profile.id, setProgresso)
      setConcluido(`${int(r.notas)} notas importadas para o cartório em ${(r.duracaoMs / 1000).toFixed(1)} s.`)
      setP(null)
      await qc.invalidateQueries()
      toast('Cartório importado')
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Falha na importação.')
      toast('A importação falhou — nada foi perdido, tente novamente', 'error')
    } finally { setProgresso(null) }
  }

  const pronto = !!p && !p.erro
  return (
    <Card>
      <CardHeader title="Cartório (planilha “3_EM CARTÓRIO”)" subtitle="Notas já enviadas a protesto: envio, protesto, sustação, carta de anuência e assessoria" />
      <div className="p-5">
        <div onDragOver={(e) => { e.preventDefault(); setArrastando(true) }} onDragLeave={() => setArrastando(false)}
          onDrop={(e) => { e.preventDefault(); setArrastando(false); const f = e.dataTransfer.files[0]; if (f) void ler(f) }}
          className={cn('flex flex-col items-center gap-2 rounded-xl border-2 border-dashed px-4 py-8 text-center transition-colors', arrastando ? 'border-brand-600 bg-brand-100' : 'border-ink-200')}>
          {lendo ? <Loader2 className="size-7 animate-spin text-brand-600" aria-hidden /> : <FileSpreadsheet className="size-7 text-brand-600" aria-hidden />}
          <p className="text-sm font-medium">{arquivo || 'Arraste a planilha .xlsx aqui'}</p>
          <Button size="sm" onClick={() => input.current?.click()} disabled={progresso != null}>Escolher arquivo</Button>
          <input ref={input} type="file" accept=".xlsx,.xls" className="sr-only" aria-label="Arquivo da planilha de cartório"
            onChange={(e) => { const f = e.target.files?.[0]; if (f) void ler(f); e.target.value = '' }} />
        </div>

        {erro && <div role="alert" className="mt-3 flex gap-2 rounded-lg border border-danger-200 bg-danger-50 px-3 py-2 text-[13px] text-danger-700"><AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />{erro}</div>}
        {concluido && <div role="status" className="mt-3 flex gap-2 rounded-lg bg-cyan-100 px-3 py-2 text-[13px] text-cyan-800"><CheckCircle2 className="mt-0.5 size-4 shrink-0" aria-hidden />{concluido}</div>}

        {p && !p.erro && (
          <div className="mt-4 space-y-3 text-[13px]">
            <div className="flex flex-wrap gap-1.5">
              <Badge tone="ok">{int(p.linhas.length)} notas</Badge>
              <Badge tone="danger">{int(p.resumo.protestado)} protestadas</Badge>
              <Badge>{int(p.resumo.sustado)} sustadas</Badge>
              <Badge tone="warn">{int(p.resumo.aguardando)} aguardando</Badge>
              <Badge tone="brand">{int(p.resumo.carta)} com carta de anuência</Badge>
              <Badge tone="brand">{int(p.resumo.assessoria)} na assessoria</Badge>
              <Badge tone="danger">{int(p.resumo.perdas)} lançadas como perda</Badge>
              <Badge>{int(p.resumo.pagos)} já pagas</Badge>
              {Object.entries(p.ignoradas).map(([k, v]) => <Badge key={k} tone="neutral">{int(v)} ignoradas: {k}</Badge>)}
            </div>
            {p.avisos.map((a, i) => <p key={i} className="flex gap-1.5 text-orange-700"><AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden />{a}</p>)}

            {encontradas != null && (
              <p className={cn('flex gap-1.5', encontradas === 0 ? 'text-orange-700' : 'text-ink-700')}>
                {encontradas === 0 && <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden />}
                <span><b>{int(encontradas)} de {int(p.linhas.length)}</b> notas já existem nos títulos importados do Omie (Contas a Receber).
                  {encontradas === 0 ? ' Nenhuma foi encontrada: importe antes o Contas a Receber e confira se a coluna “Título” é o número da nota fiscal.' : ' As demais ficam com os dados da própria planilha (contrato, cliente, vencimento e valor).'}</span>
              </p>
            )}

            <details>
              <summary className="cursor-pointer font-medium text-brand-700">Colunas identificadas</summary>
              <ul className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1">
                {p.colunas.map((c) => (
                  <li key={c.campo} className={cn('flex justify-between gap-2', !c.encontrada && c.obrigatoria && 'text-danger-700')}>
                    <span className="text-ink-600">{c.rotulo}{c.obrigatoria && '*'}</span><span className="truncate text-right font-medium">{c.encontrada ?? '—'}</span>
                  </li>
                ))}
              </ul>
            </details>
            <p className="rounded-lg bg-brand-50 px-3 py-2 text-ink-600">Como a planilha vira o ProFin: <b>sustado</b> = carta “PROTESTO SUSTADO”; <b>protestado</b> = caixa marcada e não sustado; <b>carta de anuência</b> = “ENCAMINHADO”. <b>perda</b> = carta “PERDA” ou conta corrente “Inadimplência - Perdas” (não conta como pagamento e não gera carta). Outros desfechos, como “PAGO EM CARTÓRIO”, ficam na observação.</p>

            <label className="flex items-start gap-2 rounded-lg bg-brand-50 p-3"><input type="checkbox" className="mt-0.5 size-4 accent-brand-600" checked={sobrescrever} onChange={(e) => setSobrescrever(e.target.checked)} />
              <span>Sobrescrever notas que já estão no cartório do ProFin <span className="text-ink-500">(desmarcado: só acrescenta as que faltam — recomendado)</span>.</span></label>

            {progresso != null
              ? <div><Progress value={progresso} target={100} /><p className="mt-1 text-ink-500">Importando… {progresso}%</p></div>
              : pronto && <Button variant="primary" className="w-full" onClick={() => void importar()}>Importar {int(p.linhas.length)} notas</Button>}
          </div>
        )}
      </div>
    </Card>
  )
}
