import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { desvincularUnidadeDoContrato, recalcular, useFatContratosOmie, vincularUnidades } from '@/data/faturamentoCalc'
import { Button, Field, Input, Modal } from '@/components/ui'
import { useToast } from '@/components/Toast'
import { invalidarFaturamento } from '@/data/invalidar'
import { invalidarContrato } from '@/data/invalidar'

/** Tirar uma unidade deste contrato: só tirar (fica sem contrato) ou mover para outro contrato, num passo só. */
export function DesvincularUnidade({ contrato, unidade, competencia, onClose }: {
  contrato: string; unidade: { cod_empresa: number; cod_unidade: number; nome: string }; competencia: string | null; onClose: () => void
}) {
  const qc = useQueryClient(); const toast = useToast()
  const omie = useFatContratosOmie().data ?? []
  const [acao, setAcao] = useState<'tirar' | 'mover'>('tirar')
  const [destino, setDestino] = useState('')
  const numeroDestino = destino.split(' — ')[0].trim()
  const alvo = omie.find((k) => k.numero === numeroDestino)
  const salva = useMutation({
    mutationFn: async () => {
      if (acao === 'mover') {
        await vincularUnidades([{ cod_empresa: unidade.cod_empresa, cod_unidade: unidade.cod_unidade }], numeroDestino, false, true, false)
      } else {
        await desvincularUnidadeDoContrato(unidade.cod_empresa, unidade.cod_unidade, contrato)
      }
      if (competencia) await recalcular(competencia)
    },
    onSuccess: async () => {
      await invalidarFaturamento(qc); await invalidarContrato(qc)
      toast(acao === 'mover' ? `Unidade ${unidade.nome} movida para o contrato ${numeroDestino}${competencia ? '. Faturamento recalculado.' : '. Recalcule o faturamento.'}` : `Unidade ${unidade.nome} tirada do contrato ${contrato}${competencia ? '. Faturamento recalculado.' : '. Recalcule o faturamento.'}`)
      onClose()
    },
    onError: (e) => toast(e instanceof Error ? e.message : 'Não foi possível desvincular', 'error'),
  })
  const erro = acao === 'mover' && (!numeroDestino ? 'Escolha o contrato de destino.' : numeroDestino === contrato ? 'O contrato de destino é o mesmo.' : !alvo ? 'Escolha um contrato da lista.' : null)
  return (
    <Modal open onClose={onClose} size="md" title={`Unidade ${unidade.nome} · contrato ${contrato}`}
      footer={<><Button onClick={onClose}>Cancelar</Button><Button variant="primary" loading={salva.isPending} disabled={!!erro} onClick={() => salva.mutate()}>{acao === 'mover' ? 'Mover para o outro contrato' : 'Tirar deste contrato'}</Button></>}>
      <div className="space-y-3 text-[13px]">
        <p className="text-ink-600">O que fazer com esta unidade? Nada é apagado: a unidade e os itens dela continuam existindo.</p>
        <label className="flex items-start gap-2"><input type="radio" name="acao" className="mt-1" checked={acao === 'tirar'} onChange={() => setAcao('tirar')} /><span><b>Só tirar deste contrato.</b> A unidade fica sem contrato até ser vinculada a outro (aparece em “Resolver o mês”).</span></label>
        <label className="flex items-start gap-2"><input type="radio" name="acao" className="mt-1" checked={acao === 'mover'} onChange={() => setAcao('mover')} /><span><b>Mover para outro contrato.</b> Sai deste contrato e já entra no que você escolher.</span></label>
        {acao === 'mover' && (
          <Field label="Contrato de destino" hint={alvo ? `${alvo.cliente ?? ''} · ${alvo.situacao}` : destino.trim() ? 'Escolha um contrato da lista' : 'Digite o número ou o nome do cliente'}>
            <Input list="desv-uni-contratos" value={destino} onChange={(e) => setDestino(e.target.value)} placeholder="2026/00123 ou cliente" />
            <datalist id="desv-uni-contratos">{omie.filter((k) => k.numero !== contrato).map((k) => <option key={k.numero} value={`${k.numero} — ${k.cliente ?? ''}`}>{k.situacao}</option>)}</datalist>
          </Field>
        )}
        {erro && <p className="text-ink-500">{erro}</p>}
      </div>
    </Modal>
  )
}
