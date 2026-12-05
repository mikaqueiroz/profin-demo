import { useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, CheckCircle2, FileSpreadsheet, Loader2 } from 'lucide-react'
import { useAuth } from '@/auth/AuthProvider'
import { Badge, Button, Card, CardHeader, Progress } from '@/components/ui'
import { useToast } from '@/components/Toast'
import { brl, cn, int } from '@/lib/format'
import { parseConcessoes, type ResultadoConcessoes } from '@/lib/concessoesXlsx'
import { importarConcessoes, type ResumoConcessoes } from './importarConcessoes'
import { lerPlanilha } from './importar'

/** Carga do histórico que hoje vive na planilha “Controle de Descontos e Isenções” (aba Registro de Casos). */
export function ImportadorConcessoes() {
  const { profile } = useAuth()
  const qc = useQueryClient()
  const toast = useToast()
  const input = useRef<HTMLInputElement>(null)
  const [arquivo, setArquivo] = useState('')
  const [p, setP] = useState<ResultadoConcessoes | null>(null)
  const [erro, setErro] = useState('')
  const [lendo, setLendo] = useState(false)
  const [progresso, setProgresso] = useState<number | null>(null)
  const [concluido, setConcluido] = useState<ResumoConcessoes | null>(null)
  const [arrastando, setArrastando] = useState(false)

  const ler = async (file: File) => {
    setErro(''); setP(null); setConcluido(null); setArquivo(file.name); setLendo(true)
    try {
      const r = parseConcessoes(await lerPlanilha(file))
      if (r.erro) setErro(r.erro)
      setP(r)
    } catch (e) { setErro(e instanceof Error ? e.message : 'Não foi possível ler o arquivo.') } finally { setLendo(false) }
  }

  const importar = async () => {
    if (!p || !profile) return
    setProgresso(0)
    try {
      const r = await importarConcessoes(p.linhas, arquivo, profile.id, setProgresso)
      setConcluido(r); setP(null)
      await qc.invalidateQueries()
      toast('Histórico de descontos e isenções importado')
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Falha na importação.')
      toast('A importação falhou — nada foi perdido, tente novamente', 'error')
    } finally { setProgresso(null) }
  }

  return (
    <Card>
      <CardHeader title="Descontos e isenções (planilha de controle)" subtitle="Histórico de concessões: aba “Registro de Casos”. Só acrescenta o que ainda não existe (contrato + mês de início)." />
      <div className="p-5">
        <div onDragOver={(e) => { e.preventDefault(); setArrastando(true) }} onDragLeave={() => setArrastando(false)}
          onDrop={(e) => { e.preventDefault(); setArrastando(false); const f = e.dataTransfer.files[0]; if (f) void ler(f) }}
          className={cn('flex flex-col items-center gap-2 rounded-xl border-2 border-dashed px-4 py-8 text-center transition-colors', arrastando ? 'border-brand-600 bg-brand-100' : 'border-ink-200')}>
          {lendo ? <Loader2 className="size-7 animate-spin text-brand-600" aria-hidden /> : <FileSpreadsheet className="size-7 text-brand-600" aria-hidden />}
          <p className="text-sm font-medium">{arquivo || 'Arraste a planilha .xlsx aqui'}</p>
          <Button size="sm" onClick={() => input.current?.click()} disabled={progresso != null}>Escolher arquivo</Button>
          <input ref={input} type="file" accept=".xlsx,.xls" className="sr-only" aria-label="Arquivo da planilha de descontos e isenções"
            onChange={(e) => { const f = e.target.files?.[0]; if (f) void ler(f); e.target.value = '' }} />
        </div>

        {erro && <div role="alert" className="mt-3 flex gap-2 rounded-lg border border-danger-200 bg-danger-50 px-3 py-2 text-[13px] text-danger-700"><AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />{erro}</div>}
        {concluido && (
          <div role="status" className="mt-3 flex gap-2 rounded-lg bg-cyan-100 px-3 py-2 text-[13px] text-cyan-800"><CheckCircle2 className="mt-0.5 size-4 shrink-0" aria-hidden />
            {int(concluido.novas)} concessões importadas{concluido.jaExistiam ? `; ${int(concluido.jaExistiam)} já existiam e foram mantidas` : ''}.
          </div>
        )}

        {p && !p.erro && (
          <div className="mt-4 space-y-3 text-[13px]">
            <div className="flex flex-wrap gap-1.5">
              <Badge tone="ok">{int(p.linhas.length)} concessões</Badge>
              <Badge tone="brand">{int(p.resumo.aprovadas)} aprovadas</Badge>
              <Badge tone="warn">{int(p.resumo.pendentes)} sem aprovação na planilha</Badge>
              <Badge>{int(p.resumo.validadas)} já validadas</Badge>
              {Object.entries(p.resumo.porOrigem).map(([k, v]) => <Badge key={k} tone="neutral">{k}: {int(v)}</Badge>)}
              {Object.entries(p.ignoradas).filter(([k]) => k !== 'linha em branco').map(([k, v]) => <Badge key={k} tone="neutral">{int(v)} ignoradas: {k}</Badge>)}
            </div>
            <p className="text-ink-600">Total concedido na planilha: <b className="tabular">{brl(p.resumo.totalConcedido)}</b></p>
            {p.avisos.map((a, i) => <p key={i} className="flex gap-1.5 text-orange-700"><AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden />{a}</p>)}
            <p className="rounded-lg bg-brand-50 px-3 py-2 text-ink-600">Como a planilha vira o ProFin: “Aprovado” + “Validado E-mail? = Sim” entra como <b>Finalizada</b>; “Aprovado” sem validação entra como <b>Aprovada</b> (o Financeiro finaliza); sem aprovação entra <b>aguardando o Financeiro</b>. O cliente é ligado pelo CNPJ.</p>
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
            {progresso != null
              ? <div><Progress value={progresso} target={100} /><p className="mt-1 text-ink-500">Importando… {progresso}%</p></div>
              : <Button variant="primary" className="w-full" onClick={() => void importar()}>Importar {int(p.linhas.length)} concessões</Button>}
          </div>
        )}
      </div>
    </Card>
  )
}
