import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useAuth } from '@/auth/AuthProvider'
import { registrarExcecao } from '@/data/api'
import { MOTIVOS_FAT } from '@/lib/labels'
import { Button, Field, Modal, Select, Textarea } from './ui'
import { useToast } from './Toast'

/** Exceção justificada: tira o contrato do cálculo do % (faturamento) ou registra o motivo (renovação). Gravada uma vez, vale nas próximas importações. */
export function JustificarModal({ alvo, onClose }: {
  alvo: { numero_contrato: string; cliente: string; competencia: string; tipo: 'FATURAMENTO' | 'RENOVACAO' } | null
  onClose: () => void
}) {
  const { profile } = useAuth()
  const qc = useQueryClient()
  const toast = useToast()
  const [motivo, setMotivo] = useState('')
  const [texto, setTexto] = useState('')
  const faturamento = alvo?.tipo === 'FATURAMENTO'

  // Faturamento: motivo padronizado (+ detalhe opcional; obrigatório em "Outro"). Renovação: texto livre.
  const justificativa = faturamento ? (motivo ? (texto.trim() ? `${motivo}: ${texto.trim()}` : motivo) : '') : texto.trim()
  const valido = faturamento ? !!motivo && (motivo !== 'Outro' || texto.trim().length >= 5) : texto.trim().length >= 5

  const mut = useMutation({
    mutationFn: () => registrarExcecao({ ...alvo!, justificativa, responsavel: profile!.id }),
    onSuccess: () => { void qc.invalidateQueries(); toast('Justificativa registrada — este contrato não será questionado de novo neste mês'); setTexto(''); setMotivo(''); onClose() },
    onError: (e) => toast(e instanceof Error ? e.message : 'Falha ao justificar', 'error'),
  })

  return (
    <Modal open={!!alvo} onClose={onClose} title={faturamento ? 'Não faturar neste mês' : 'Justificar renovação'}
      footer={<><Button onClick={onClose}>Cancelar</Button><Button variant="primary" disabled={!valido} loading={mut.isPending} onClick={() => mut.mutate()}>Registrar</Button></>}>
      <p className="mb-3 text-[13px] text-ink-600"><b>{alvo?.cliente}</b> · contrato {alvo?.numero_contrato}</p>
      {faturamento && (
        <Field label="Motivo" className="mb-3">
          <Select autoFocus value={motivo} onChange={(e) => setMotivo(e.target.value)}>
            <option value="">Selecione…</option>{MOTIVOS_FAT.map((m) => <option key={m}>{m}</option>)}
          </Select>
        </Field>
      )}
      <Field label={faturamento ? (motivo === 'Outro' ? 'Descreva o motivo' : 'Detalhes (opcional)') : 'Justificativa'}
        hint={faturamento ? 'O contrato sai do cálculo do percentual de assiduidade e não é questionado de novo nas próximas importações.' : 'Fica registrada com seu nome e a data.'}>
        <Textarea autoFocus={!faturamento} value={texto} onChange={(e) => setTexto(e.target.value)} placeholder={faturamento ? 'Ex.: cliente em renegociação até 30/11' : 'Ex.: renovação aguardando assinatura do cliente'} />
      </Field>
    </Modal>
  )
}
