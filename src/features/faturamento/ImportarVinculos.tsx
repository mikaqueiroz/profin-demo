import { useRef, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { FileSpreadsheet, Upload } from 'lucide-react'
import { aplicarPlanilhaVinculos, type FatUnidadeContrato, recalcular } from '@/data/faturamentoCalc'
import { lerPlanilha } from '@/features/importacao/importar'
import { parseVinculos, type ResultadoVinculos } from '@/lib/vinculosXlsx'
import { Badge, Button, Modal } from '@/components/ui'
import { useToast } from '@/components/Toast'
import { int } from '@/lib/format'
import { invalidarFaturamento } from '@/data/invalidar'

type Resultado = Awaited<ReturnType<typeof aplicarPlanilhaVinculos>>

/**
 * Preenche os vínculos das unidades PENDENTES a partir da planilha (a BASE com a coluna “Código contrato”):
 * com contrato no Omie → vincula; sem nenhum contrato → conclui como “sem contrato do Omie”; contrato que o Omie importado não tem → fica para decisão.
 * Unidades que já têm contrato não são tocadas.
 */
export function ImportarVinculos({ open, onClose, competencia, unidades }: { open: boolean; onClose: () => void; competencia: string; unidades: FatUnidadeContrato[] }) {
  const qc = useQueryClient()
  const toast = useToast()
  const input = useRef<HTMLInputElement>(null)
  const [arquivo, setArquivo] = useState<string | null>(null)
  const [p, setP] = useState<ResultadoVinculos | null>(null)
  const [res, setRes] = useState<Resultado | null>(null)
  const [lendo, setLendo] = useState(false)
  const [progresso, setProgresso] = useState(0)

  // pendentes = sem nenhum contrato e ainda não concluídas
  const pendentes = unidades.filter((u) => u.situacao === 'sem_contrato')
  const chave = (e: number, u: number) => `${e}|${u}`
  const pend = new Set(pendentes.map((u) => chave(u.cod_empresa, u.cod_unidade)))
  const linhasPend = (p?.linhas ?? []).filter((l) => pend.has(chave(l.cod_empresa, l.cod_unidade)))
  const naPlanilha = new Set((p?.linhas ?? []).map((l) => chave(l.cod_empresa, l.cod_unidade)))
  const pendNaPlanilha = new Set(linhasPend.map((l) => chave(l.cod_empresa, l.cod_unidade))).size
  const foraDaPlanilha = pendentes.filter((u) => !naPlanilha.has(chave(u.cod_empresa, u.cod_unidade))).length
  const nomes = new Map(unidades.map((u) => [chave(u.cod_empresa, u.cod_unidade), `${u.empresa ?? ''} / ${u.unidade ?? ''}`] as const))

  const escolher = async (f: File | undefined) => {
    if (!f) return
    setLendo(true); setRes(null)
    try { const r = parseVinculos(await lerPlanilha(f)); setP(r); setArquivo(f.name); if (r.erro) toast(r.erro, 'error') }
    catch (e) { setP(null); setArquivo(null); toast(e instanceof Error ? e.message : 'Não foi possível ler a planilha', 'error') }
    finally { setLendo(false) }
  }
  const aplicar = useMutation({
    // em lotes de unidades (cada chamada é independente e repetível), para nunca estourar o tempo do banco
    mutationFn: async () => {
      const porUnidade = new Map<string, typeof linhasPend>()
      for (const l of linhasPend) porUnidade.set(chave(l.cod_empresa, l.cod_unidade), [...(porUnidade.get(chave(l.cod_empresa, l.cod_unidade)) ?? []), l])
      const grupos = [...porUnidade.values()]
      const total: Resultado = { unidades_vinculadas: 0, itens: 0, concluidas_sem_contrato: 0, ja_tinham_contrato: 0, contrato_nao_importado: [] }
      for (let i = 0; i < grupos.length; i += 250) {
        setProgresso(Math.min(i + 250, grupos.length))
        const r = await aplicarPlanilhaVinculos(grupos.slice(i, i + 250).flat())
        total.unidades_vinculadas += r.unidades_vinculadas; total.itens += r.itens; total.concluidas_sem_contrato += r.concluidas_sem_contrato; total.ja_tinham_contrato += r.ja_tinham_contrato
        total.contrato_nao_importado.push(...r.contrato_nao_importado)
      }
      await recalcular(competencia)
      return total
    },
    onSuccess: async (r) => { setRes(r); await invalidarFaturamento(qc); toast(`${int(r.unidades_vinculadas)} unidade(s) vinculada(s) · ${int(r.concluidas_sem_contrato)} concluída(s) sem contrato`) },
    onError: (e) => toast(e instanceof Error ? e.message : 'Não foi possível aplicar', 'error'),
  })
  const fechar = () => { setArquivo(null); setP(null); setRes(null); onClose() }

  return (
    <Modal open={open} onClose={fechar} size="lg" title="Importar planilha de vínculos"
      footer={<><Button onClick={fechar}>{res ? 'Fechar' : 'Cancelar'}</Button>{!res && <Button variant="primary" loading={aplicar.isPending} disabled={!p || !!p.erro || !linhasPend.length} onClick={() => aplicar.mutate()}>{aplicar.isPending ? `Aplicando… ${int(progresso)} de ${int(pendNaPlanilha)}` : `Aplicar às ${int(pendNaPlanilha)} unidade(s) pendentes`}</Button>}</>}>
      <div className="space-y-4 text-[13px]">
        <p className="text-ink-600">Use a planilha da BASE com a coluna <b>Código contrato</b>. Só as unidades <b>pendentes</b> (sem nenhum contrato) são preenchidas: com contrato do Omie, a unidade é vinculada; sem contrato nenhum na planilha, fica <b>concluída como “sem contrato do Omie”</b>; contrato que não está nos contratos importados do Omie fica para você decidir. Quem já tem contrato não é alterado.</p>
        <div className="flex items-center gap-3">
          <input ref={input} type="file" accept=".xlsx,.xls" className="hidden" onChange={(e) => { void escolher(e.target.files?.[0]); e.target.value = '' }} />
          <Button loading={lendo} onClick={() => input.current?.click()}><Upload className="size-4" aria-hidden />Escolher planilha</Button>
          {arquivo && <span className="flex items-center gap-1.5 text-ink-700"><FileSpreadsheet className="size-4" aria-hidden />{arquivo}</span>}
        </div>
        {p && !p.erro && !res && (
          <div className="grid gap-2 rounded-lg border border-ink-100 p-3 sm:grid-cols-2">
            <div>Unidades na planilha: <b>{int(p.unidades)}</b> <span className="text-ink-500">({int(p.comContrato)} com contrato · {int(p.semContrato)} sem)</span></div>
            <div>Unidades pendentes no sistema: <b>{int(pendentes.length)}</b></div>
            <div>Pendentes que estão na planilha: <b>{int(pendNaPlanilha)}</b></div>
            <div>Pendentes que <b>não</b> estão na planilha: <b>{int(foraDaPlanilha)}</b> <span className="text-ink-500">(seguem pendentes)</span></div>
          </div>
        )}
        {res && (
          <div className="space-y-2 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-emerald-900">
            <div><b>{int(res.unidades_vinculadas)}</b> unidade(s) vinculada(s) a contrato · <b>{int(res.itens)}</b> item(ns) sem contrato preenchido(s)</div>
            <div><b>{int(res.concluidas_sem_contrato)}</b> unidade(s) concluída(s) como sem contrato do Omie</div>
            {res.contrato_nao_importado.length > 0 && (
              <div className="rounded-md bg-orange-50 p-2 text-orange-900">
                <b>{int(res.contrato_nao_importado.length)}</b> unidade(s) com contrato que não está nos contratos importados do Omie (ficaram pendentes para decisão):
                <ul className="mt-1 max-h-40 list-disc overflow-auto pl-5">{res.contrato_nao_importado.map((x) => <li key={chave(x.cod_empresa, x.cod_unidade)}>{nomes.get(chave(x.cod_empresa, x.cod_unidade)) || `#${x.cod_empresa}/${x.cod_unidade}`} <Badge tone="warn">{x.contrato}</Badge></li>)}</ul>
              </div>
            )}
          </div>
        )}
      </div>
    </Modal>
  )
}
