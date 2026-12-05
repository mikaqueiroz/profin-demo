import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { RotateCcw } from 'lucide-react'
import { cancelarServicoContrato, reativarServicoContrato, useServicosCancelados } from '@/data/contratosCad'
import { getMotivosCancelamento } from '@/data/faturamentoCalc'
import { invalidarContrato } from '@/data/invalidar'
import { Badge, Button, Field, Input, Modal, Select, Textarea } from '@/components/ui'
import { useToast } from '@/components/Toast'
import { dateBR, int, todayISO } from '@/lib/format'
import { confirmar } from '@/components/Dialogo'

export interface AlvoCancelamento { codigo: string; produto: string | null; origem: 'cadastro' | 'modelo'; unidades: number; itens: number }

/** Cancela um serviço do contrato: itens das unidades ficam inativos com data e motivo, o serviço do modelo é guardado e dá para reativar. */
export function CancelarServicoModal({ contrato, alvo, onClose, aposCancelar }: { contrato: string; alvo: AlvoCancelamento; onClose: () => void; aposCancelar?: () => Promise<unknown> }) {
  const qc = useQueryClient(); const toast = useToast()
  const motivos = useQuery({ queryKey: ['fat', 'motivos-cancelamento'], queryFn: getMotivosCancelamento, staleTime: 5 * 60_000 })
  const hoje = todayISO()
  const [data, setData] = useState(hoje); const [motivo, setMotivo] = useState(''); const [obs, setObs] = useState('')
  const cancela = useMutation({
    mutationFn: () => cancelarServicoContrato(contrato, alvo.codigo, data, motivo, obs || null),
    onSuccess: async (r) => {
      if (aposCancelar) await aposCancelar()
      await invalidarContrato(qc)
      toast(`Serviço ${alvo.codigo} cancelado no contrato${r.itens ? ` (${int(r.itens)} item(ns) nas unidades)` : ''}.${aposCancelar ? '' : ' Calcule o faturamento para ver o efeito.'}`)
      onClose()
    },
    onError: (e) => toast(e instanceof Error ? e.message : 'Não foi possível cancelar o serviço', 'error'),
  })
  return (
    <Modal open onClose={onClose} size="md" title={`Cancelar o serviço ${alvo.codigo} do contrato ${contrato}`}
      footer={<><Button onClick={onClose}>Voltar</Button><Button variant="danger" loading={cancela.isPending} disabled={!motivo || !data || data > hoje} onClick={() => cancela.mutate()}>Cancelar o serviço</Button></>}>
      <div className="space-y-3 text-[13px]">
        <p className="rounded-lg border border-ink-100 bg-brand-25 p-2.5 text-ink-700">
          <b>{alvo.codigo}</b>{alvo.produto ? ` · ${alvo.produto}` : ''}. {alvo.origem === 'modelo' ? 'Serviço ainda sem unidades: sai do cadastro do contrato.' : `Os itens do serviço em ${int(alvo.unidades)} unidade(s) ficam inativos e o serviço sai do cadastro do contrato.`}{' '}
          Ele deixa de ser cobrado a partir do <b>próximo cálculo</b> do faturamento; o histórico fica guardado e é possível reativar.
        </p>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Data do cancelamento *" hint="Hoje ou anterior"><Input type="date" value={data} max={hoje} onChange={(e) => setData(e.target.value)} /></Field>
          <Field label="Motivo *"><Select value={motivo} onChange={(e) => setMotivo(e.target.value)}><option value="">— escolha —</option>{(motivos.data ?? []).map((m) => <option key={m.motivo}>{m.motivo}</option>)}</Select></Field>
        </div>
        <Field label="Observação"><Textarea value={obs} onChange={(e) => setObs(e.target.value)} placeholder="Ex.: cliente reduziu a frota; ticket 123" /></Field>
      </div>
    </Modal>
  )
}

/** Serviços já cancelados do contrato, com a data, o motivo e a opção de reativar. */
export function ServicosCancelados({ contrato, podeEditar }: { contrato: string; podeEditar: boolean }) {
  const qc = useQueryClient(); const toast = useToast()
  const q = useServicosCancelados(contrato)
  const reativa = useMutation({
    mutationFn: (id: number) => reativarServicoContrato(id),
    onSuccess: async () => { await invalidarContrato(qc); toast('Serviço reativado') },
    onError: (e) => toast(e instanceof Error ? e.message : 'Não foi possível reativar', 'error'),
  })
  const lista = q.data ?? []
  if (!lista.length) return null
  return (
    <div className="space-y-1.5 rounded-xl border border-ink-100 p-3">
      <h3 className="text-[11px] font-semibold uppercase tracking-wide text-ink-500">Serviços cancelados</h3>
      <ul className="divide-y divide-ink-100 text-[12.5px]">
        {lista.map((s) => (
          <li key={s.id} className="flex flex-wrap items-center gap-2 py-1.5">
            <span className="font-medium">{s.codigo_produto}</span><span className="text-ink-600">{s.produto}</span>
            {s.reativado_em ? <Badge tone="ok">reativado</Badge> : <Badge tone="danger">cancelado em {dateBR(s.cancelado_em)}</Badge>}
            <span className="text-ink-500">{s.motivo}{s.observacao ? ` · ${s.observacao}` : ''}{s.itens ? ` · ${int(s.itens)} item(ns) nas unidades` : ''}{s.por ? ` · por ${s.por}` : ''}</span>
            {podeEditar && !s.reativado_em && <Button size="sm" variant="ghost" className="ml-auto" loading={reativa.isPending} onClick={() => { void confirmar(`Reativar o serviço ${s.codigo_produto}? Ele volta ao cadastro do contrato e aos itens das unidades.`).then((ok) => { if (ok) { reativa.mutate(s.id); } })}}><RotateCcw className="size-3.5" aria-hidden />Reativar</Button>}
          </li>))}
      </ul>
    </div>
  )
}
