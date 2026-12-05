import { useMemo, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Check, Copy } from 'lucide-react'
import { useAuth } from '@/auth/AuthProvider'
import type { ChurnRisco } from '@/data/concessoes'
import { registrarRelatorioChurn, useRelatoriosChurn } from '@/data/churn'
import type { PipelineCliente } from '@/data/types'
import { Badge, Button, Modal, Textarea } from '@/components/ui'
import { useToast } from '@/components/Toast'
import { montarRelatorio, selecionarParaRelatorio } from '@/lib/churnRelatorio'
import { addDaysISO, dateBR, todayISO } from '@/lib/format'

/** Relatório semanal de churn por inadimplência: gerado dos dados, editável, copiável e registrado em histórico. */
export function RelatorioChurnModal({ churn, pipeline, onClose }: { churn: ChurnRisco[]; pipeline: PipelineCliente[]; onClose: () => void }) {
  const { can } = useAuth()
  const qc = useQueryClient()
  const toast = useToast()
  const historico = useRelatoriosChurn()
  const [incluirObs, setIncluirObs] = useState(false)
  const [incluirConfirmados, setIncluirConfirmados] = useState(true)
  const [editado, setEditado] = useState<string | null>(null)
  const [copiado, setCopiado] = useState(false)

  const gerado = useMemo(() => {
    const sel = selecionarParaRelatorio(churn, pipeline, { incluirObservacao: incluirObs, confirmadosDesde: addDaysISO(todayISO(), -7) })
    return { texto: montarRelatorio(sel.risco, { confirmados: incluirConfirmados ? sel.confirmados : [] }), n: sel.risco.length, c: sel.confirmados.length }
  }, [churn, pipeline, incluirObs, incluirConfirmados])
  const texto = editado ?? gerado.texto

  const copiar = async (t: string) => {
    try { await navigator.clipboard.writeText(t); setCopiado(true); setTimeout(() => setCopiado(false), 2000) } catch { toast('Não foi possível copiar: selecione o texto e use Ctrl+C', 'error') }
  }
  const registrar = useMutation({
    mutationFn: () => registrarRelatorioChurn(texto),
    onSuccess: async () => { await qc.invalidateQueries({ queryKey: ['churn-relatorios'] }); toast('Relatório registrado no histórico') },
    onError: (e) => toast(e instanceof Error ? e.message : 'Não foi possível registrar', 'error'),
  })

  return (
    <Modal open onClose={onClose} size="lg" title="Relatório semanal de churn por inadimplência"
      footer={<>
        <Button onClick={onClose}>Fechar</Button>
        {can('cobrar') && <Button loading={registrar.isPending} onClick={() => registrar.mutate()}>Registrar no histórico</Button>}
        <Button variant="primary" onClick={() => void copiar(texto)}>{copiado ? <Check className="size-4" aria-hidden /> : <Copy className="size-4" aria-hidden />}{copiado ? 'Copiado' : 'Copiar texto'}</Button>
      </>}>
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px]">
          <Badge tone="danger">{gerado.n} em risco</Badge>
          {gerado.c > 0 && <Badge tone="dark">{gerado.c} confirmado(s) na semana</Badge>}
          <label className="flex items-center gap-1.5"><input type="checkbox" className="size-4 accent-brand-600" checked={incluirObs} onChange={(e) => { setIncluirObs(e.target.checked); setEditado(null) }} />Incluir clientes em observação</label>
          <label className="flex items-center gap-1.5"><input type="checkbox" className="size-4 accent-brand-600" checked={incluirConfirmados} onChange={(e) => { setIncluirConfirmados(e.target.checked); setEditado(null) }} />Incluir churn confirmado da semana</label>
        </div>
        <p className="text-[12px] text-ink-500">Os dados vêm do sistema (MRR, carteira, atrasado, títulos). A previsão, o ID e a situação de cada cliente são os do acompanhamento de churn. Você pode ajustar o texto antes de copiar.</p>
        <Textarea value={texto} onChange={(e) => setEditado(e.target.value)} rows={16} className="font-mono text-[12.5px] leading-relaxed" aria-label="Texto do relatório" />
        {editado != null && <button className="text-[12px] font-medium text-brand-700 hover:underline" onClick={() => setEditado(null)}>Voltar ao texto gerado</button>}

        {(historico.data ?? []).length > 0 && (
          <div>
            <h3 className="mb-1 mt-2 font-display text-[14px] font-medium">Relatórios registrados</h3>
            <ul className="divide-y divide-ink-100 rounded-lg border border-ink-100">
              {(historico.data ?? []).map((r) => (
                <li key={r.id} className="flex items-center justify-between gap-3 px-3 py-2 text-[13px]">
                  <span className="min-w-0"><b>{dateBR(r.created_at)}</b> <span className="text-ink-500">· {(r.texto.match(/^Clientes com risco[^\n]*$/gm) ?? []).length} bloco(s)</span><span className="block truncate text-ink-500">{r.texto.split('\n').find((l) => /^[A-ZÀ-Ú0-9]{3}/.test(l) && !l.startsWith('ATUALIZAÇÃO')) ?? ''}</span></span>
                  <span className="flex shrink-0 gap-1"><Button size="sm" variant="ghost" onClick={() => setEditado(r.texto)}>Abrir</Button><Button size="sm" variant="ghost" onClick={() => void copiar(r.texto)}>Copiar</Button></span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </Modal>
  )
}
