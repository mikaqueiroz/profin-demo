import { useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, CheckCircle2, FileSpreadsheet, Loader2 } from 'lucide-react'
import { useAuth } from '@/auth/AuthProvider'
import { Badge, Button, Card, CardHeader, Progress } from '@/components/ui'
import { useToast } from '@/components/Toast'
import { competenciaLabel, cn, int } from '@/lib/format'
import { parsePlanilhaRenovacao, type PlanilhaRenovacao } from '@/lib/renovacaoXlsx'
import { contarContratosFaltantes, importarPlanilhaRenovacao, lerPastaDeRenovacao, type ResumoRenovacao } from './importarRenovacao'

/** Carga inicial a partir da planilha “Renovação de Contratos”: índices, perfil por contrato, renovações e etapas já marcadas. */
export function ImportadorRenovacao() {
  const { profile } = useAuth()
  const qc = useQueryClient()
  const toast = useToast()
  const input = useRef<HTMLInputElement>(null)
  const [arquivo, setArquivo] = useState('')
  const [p, setP] = useState<PlanilhaRenovacao | null>(null)
  const [erro, setErro] = useState('')
  const [lendo, setLendo] = useState(false)
  const [incluirContratos, setIncluirContratos] = useState(true)
  const [sobrescrever, setSobrescrever] = useState(false)
  const [faltantes, setFaltantes] = useState(0)
  const [progresso, setProgresso] = useState<{ pct: number; etapa: string } | null>(null)
  const [resumo, setResumo] = useState<ResumoRenovacao | null>(null)
  const [arrastando, setArrastando] = useState(false)

  const ler = async (file: File) => {
    setErro(''); setP(null); setResumo(null); setArquivo(file.name); setLendo(true)
    try {
      const r = parsePlanilhaRenovacao(await lerPastaDeRenovacao(file))
      if (r.erro) setErro(r.erro)
      setP(r)
      setIncluirContratos(!!r.contratosBase)
      setFaltantes(r.erro ? 0 : await contarContratosFaltantes(r, !!r.contratosBase))
    } catch (e) { setErro(e instanceof Error ? e.message : 'Não foi possível ler o arquivo.') } finally { setLendo(false) }
  }

  const atualizarFaltantes = async (inc: boolean) => { setIncluirContratos(inc); if (p) setFaltantes(await contarContratosFaltantes(p, inc)) }

  const importar = async () => {
    if (!p || !profile) return
    setProgresso({ pct: 0, etapa: 'Iniciando' })
    try {
      const r = await importarPlanilhaRenovacao(p, { incluirContratos, sobrescrever }, arquivo, profile.id, (pct, etapa) => setProgresso({ pct, etapa }))
      setResumo(r); setP(null)
      await qc.invalidateQueries()
      toast('Planilha de renovação importada')
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Falha na importação.')
      toast('A importação falhou — nada foi perdido, tente novamente', 'error')
    } finally { setProgresso(null) }
  }

  const pronto = !!p && !p.erro
  return (
    <Card>
      <CardHeader title="Planilha de renovação de contratos" subtitle="Excel “Renovação de Contratos 2026” (abas dos meses, ÍNDICE e contratos) — carga inicial do módulo de renovação" />
      <div className="p-5">
        <div onDragOver={(e) => { e.preventDefault(); setArrastando(true) }} onDragLeave={() => setArrastando(false)}
          onDrop={(e) => { e.preventDefault(); setArrastando(false); const f = e.dataTransfer.files[0]; if (f) void ler(f) }}
          className={cn('flex flex-col items-center gap-2 rounded-xl border-2 border-dashed px-4 py-8 text-center transition-colors', arrastando ? 'border-brand-600 bg-brand-100' : 'border-ink-200')}>
          {lendo ? <Loader2 className="size-7 animate-spin text-brand-600" aria-hidden /> : <FileSpreadsheet className="size-7 text-brand-600" aria-hidden />}
          <p className="text-sm font-medium">{arquivo || 'Arraste a planilha .xlsx aqui'}</p>
          <Button size="sm" onClick={() => input.current?.click()} disabled={!!progresso}>Escolher arquivo</Button>
          <input ref={input} type="file" accept=".xlsx,.xls" className="sr-only" aria-label="Arquivo da planilha de renovação de contratos"
            onChange={(e) => { const f = e.target.files?.[0]; if (f) void ler(f); e.target.value = '' }} />
        </div>

        {erro && <div role="alert" className="mt-3 flex gap-2 rounded-lg border border-danger-200 bg-danger-50 px-3 py-2 text-[13px] text-danger-700"><AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />{erro}</div>}
        {resumo && (
          <div role="status" className="mt-3 flex gap-2 rounded-lg bg-cyan-100 px-3 py-2 text-[13px] text-cyan-800">
            <CheckCircle2 className="mt-0.5 size-4 shrink-0" aria-hidden />
            <span>{int(resumo.ciclos)} renovações, {int(resumo.perfis)} perfis de contrato, {int(resumo.etapas)} etapas e {int(resumo.indices)} taxas de índice em {(resumo.duracaoMs / 1000).toFixed(1)} s.
              {resumo.contratos > 0 && <> {int(resumo.contratos)} contratos importados da planilha.</>}
              {resumo.semContrato > 0 && <> {int(resumo.semContrato)} renovações ignoradas por o contrato não existir no ProFin.</>}</span>
          </div>
        )}

        {p && !p.erro && (
          <div className="mt-4 space-y-3 text-[13px]">
            <div className="flex flex-wrap gap-1.5">
              <Badge tone="ok">{int(p.ciclos.length)} renovações</Badge><Badge>{int(p.abasMes.length)} meses</Badge><Badge>{int(p.perfis.length)} contratos com perfil</Badge>
              <Badge>{int(p.etapas.length)} etapas já marcadas</Badge><Badge>{int(p.indices.length)} taxas de índice</Badge>
              {p.contratosBase && <Badge>{int(p.contratosBase.linhas.length)} contratos (aba {p.abaContratos})</Badge>}
              {Object.entries(p.ignoradas).map(([k, v]) => <Badge key={k} tone="warn">{int(v)} ignoradas: {k}</Badge>)}
            </div>
            <details>
              <summary className="cursor-pointer font-medium text-brand-700">Meses encontrados</summary>
              <ul className="mt-2 grid grid-cols-2 gap-x-4 gap-y-0.5 sm:grid-cols-3">
                {p.abasMes.map((a) => <li key={a.aba} className="flex justify-between"><span className="text-ink-600">{competenciaLabel(a.competencia)}</span><span className="tabular font-medium">{a.linhas}</span></li>)}
              </ul>
            </details>
            {p.avisos.map((a, i) => <p key={i} className="flex gap-1.5 text-orange-700"><AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden />{a}</p>)}

            <div className="space-y-1.5 rounded-lg bg-brand-50 p-3">
              {p.contratosBase && (
                <label className="flex items-start gap-2"><input type="checkbox" className="mt-0.5 size-4 accent-brand-600" checked={incluirContratos} onChange={(e) => void atualizarFaltantes(e.target.checked)} />
                  <span>Importar também os contratos e clientes da aba <b>{p.abaContratos}</b> (necessário para vincular as renovações).</span></label>
              )}
              <label className="flex items-start gap-2"><input type="checkbox" className="mt-0.5 size-4 accent-brand-600" checked={sobrescrever} onChange={(e) => setSobrescrever(e.target.checked)} />
                <span>Sobrescrever renovações, perfis e índices que já existem no ProFin <span className="text-ink-500">(desmarcado: só acrescenta o que falta — recomendado)</span>.</span></label>
            </div>
            {faltantes > 0 && <p className="flex gap-1.5 text-orange-700"><AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden />{int(faltantes)} renovação(ões) apontam para contratos que ainda não existem no ProFin e serão ignoradas. Importe antes <b>Contratos e Serviços</b> (ou inclua a aba BASE acima).</p>}

            {progresso
              ? <div><Progress value={progresso.pct} target={100} /><p className="mt-1 text-ink-500">{progresso.etapa}… {progresso.pct}%</p></div>
              : pronto && <Button variant="primary" className="w-full" onClick={() => void importar()}>Importar {int(p.ciclos.length)} renovações</Button>}
          </div>
        )}
      </div>
    </Card>
  )
}
