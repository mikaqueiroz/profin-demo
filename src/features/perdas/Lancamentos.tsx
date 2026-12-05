import { useMemo, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Trash2 } from 'lucide-react'
import { useAuth } from '@/auth/AuthProvider'
import { useParametros } from '@/data/queries'
import { criarPddLancamento, criarPerdaManual, excluirPddLancamento, excluirPerdaManual, usePddLancamentos, usePerdasManuais, type TipoPdd } from '@/data/perdas'
import { Badge, Button, Card, CardHeader, Empty, ErrorState, Field, Input, Modal, Select, Spinner, Textarea, td, th } from '@/components/ui'
import { useToast } from '@/components/Toast'
import { brl, cn, dateBR, monthShort, todayISO } from '@/lib/format'

type Tipo = 'perda' | TipoPdd
const TIPO_LABEL: Record<Tipo, string> = {
  perda: 'Perda reconhecida',
  provisao: 'PDD: nova provisão',
  baixa_pago: 'PDD: baixa por pagamento',
  ajuste: 'PDD: ajuste (+/−)',
}
const TIPO_AJUDA: Record<Tipo, string> = {
  perda: 'Perda reconhecida sem nota individual (ou fora da planilha). Entra em Perdas e abate a PDD do mês.',
  provisao: 'Provisão contabilizada à mão: soma à nova provisão do mês.',
  baixa_pago: 'Pagamento de título provisionado que o sistema não enxergou: abate a PDD do mês.',
  ajuste: 'Correção do saldo da PDD no mês. Use valor negativo para reduzir.',
}
const TOM: Record<Tipo, 'danger' | 'warn' | 'ok' | 'brand'> = { perda: 'danger', provisao: 'warn', baixa_pago: 'ok', ajuste: 'brand' }

/** Competência mínima aceita: o mês seguinte ao saldo de partida da PDD (parâmetro). */
export function useCompetenciaMinima() {
  const { data } = useParametros()
  const aaaamm = String(Math.round(Number((data ?? []).find((p) => p.chave === 'pdd_saldo_mes')?.valor ?? 202512)))
  const ano = Number(aaaamm.slice(0, 4)), mes = Number(aaaamm.slice(4, 6))
  const d = new Date(Date.UTC(ano, mes, 1))          // mês seguinte
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`
}

export function NovoLancamentoModal({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient()
  const toast = useToast()
  const minimo = useCompetenciaMinima()
  const [tipo, setTipo] = useState<Tipo>('perda')
  const [mes, setMes] = useState(todayISO().slice(0, 7))
  const [valor, setValor] = useState('')
  const [descricao, setDescricao] = useState('')
  const [nota, setNota] = useState('')
  const [cliente, setCliente] = useState('')

  const num = Number(valor.replace(/\./g, '').replace(',', '.'))
  const valido = /^\d{4}-\d{2}$/.test(mes) && mes >= minimo && Number.isFinite(num) && num !== 0 && (tipo === 'ajuste' || num > 0) && descricao.trim().length >= 3

  const mut = useMutation({
    mutationFn: () => tipo === 'perda'
      ? criarPerdaManual({ mes_baixa: `${mes}-01`, valor: num, descricao: descricao.trim(), nota_fiscal: nota.trim() || null, cliente: cliente.trim() || null })
      : criarPddLancamento({ mes: `${mes}-01`, tipo, valor: num, descricao: descricao.trim() }),
    onSuccess: async () => { await qc.invalidateQueries(); toast('Lançamento registrado'); onClose() },
    onError: (e) => toast(e instanceof Error ? e.message : 'Não foi possível registrar', 'error'),
  })

  return (
    <Modal open onClose={onClose} title="Novo lançamento manual"
      footer={<><Button onClick={onClose}>Cancelar</Button><Button variant="primary" disabled={!valido} loading={mut.isPending} onClick={() => mut.mutate()}>Registrar</Button></>}>
      <div className="space-y-3">
        <Field label="O que lançar" hint={TIPO_AJUDA[tipo]}>
          <Select value={tipo} onChange={(e) => setTipo(e.target.value as Tipo)} autoFocus>
            {(Object.keys(TIPO_LABEL) as Tipo[]).map((t) => <option key={t} value={t}>{TIPO_LABEL[t]}</option>)}
          </Select>
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Competência (mês)" hint={mes < minimo ? `A PDD calcula a partir de ${monthShort(`${minimo}-01`)}` : undefined}>
            <Input type="month" min={minimo} value={mes} onChange={(e) => setMes(e.target.value)} />
          </Field>
          <Field label={tipo === 'ajuste' ? 'Valor (R$, pode ser negativo)' : 'Valor (R$)'}>
            <Input inputMode="decimal" value={valor} onChange={(e) => setValor(e.target.value)} placeholder="0,00" />
          </Field>
        </div>
        {tipo === 'perda' && (
          <div className="grid grid-cols-2 gap-3">
            <Field label="Nota fiscal (opcional)"><Input value={nota} onChange={(e) => setNota(e.target.value)} /></Field>
            <Field label="Cliente (opcional)"><Input value={cliente} onChange={(e) => setCliente(e.target.value)} /></Field>
          </div>
        )}
        <Field label="Descrição" hint="Obrigatória: fica na trilha de auditoria.">
          <Textarea value={descricao} onChange={(e) => setDescricao(e.target.value)} placeholder="Ex.: perdas de contratos cancelados reconhecidas pelo contador" />
        </Field>
      </div>
    </Modal>
  )
}

interface Linha { chave: string; tipo: Tipo; mes: string; valor: number; descricao: string; nota: string | null; cliente: string | null; criado: string; excluir: () => Promise<void> }

export function LancamentosManuais() {
  const perdas = usePerdasManuais()
  const pdd = usePddLancamentos()
  const { can } = useAuth()
  const qc = useQueryClient()
  const toast = useToast()
  const [apagar, setApagar] = useState<Linha | null>(null)
  const [filtro, setFiltro] = useState('')

  const linhas = useMemo<Linha[]>(() => [
    ...(perdas.data ?? []).map((p): Linha => ({ chave: `p${p.id}`, tipo: 'perda', mes: p.mes_baixa, valor: p.valor, descricao: p.descricao, nota: p.nota_fiscal, cliente: p.cliente, criado: p.created_at, excluir: () => excluirPerdaManual(p.id) })),
    ...(pdd.data ?? []).map((l): Linha => ({ chave: `l${l.id}`, tipo: l.tipo, mes: l.mes, valor: l.valor, descricao: l.descricao, nota: null, cliente: null, criado: l.created_at, excluir: () => excluirPddLancamento(l.id) })),
  ].filter((l) => !filtro || l.tipo === filtro).sort((a, b) => b.mes.localeCompare(a.mes) || b.criado.localeCompare(a.criado)), [perdas.data, pdd.data, filtro])

  const remover = useMutation({
    mutationFn: (l: Linha) => l.excluir(),
    onSuccess: async () => { await qc.invalidateQueries(); toast('Lançamento excluído (fica na auditoria)'); setApagar(null) },
    onError: (e) => toast(e instanceof Error ? e.message : 'Não foi possível excluir', 'error'),
  })

  if (perdas.isLoading || pdd.isLoading) return <Spinner />
  if (perdas.error) return <ErrorState error={perdas.error} retry={() => void perdas.refetch()} />
  const pode = can('importar')

  return (
    <Card>
      <CardHeader title="Lançamentos manuais" subtitle="Somados ao que o sistema calcula, por competência. Para corrigir, exclua e lance de novo: tudo fica na trilha de auditoria."
        action={<Select value={filtro} onChange={(e) => setFiltro(e.target.value)} className="w-52" aria-label="Tipo"><option value="">Todos os tipos</option>{(Object.keys(TIPO_LABEL) as Tipo[]).map((t) => <option key={t} value={t}>{TIPO_LABEL[t]}</option>)}</Select>} />
      <div className="overflow-x-auto px-2 pb-2 pt-2">
        {linhas.length === 0 ? <Empty title="Nenhum lançamento manual">Use “Novo lançamento” para registrar perdas ou ajustes da PDD por mês.</Empty> : (
          <table className="w-full text-[13px]">
            <thead><tr className="border-b border-ink-100"><th className={th}>Competência</th><th className={th}>Tipo</th><th className={cn(th, 'text-right')}>Valor</th><th className={th}>Descrição</th><th className={th}>Registrado em</th>{pode && <th className={th} />}</tr></thead>
            <tbody>
              {linhas.map((l) => (
                <tr key={l.chave} className="border-b border-ink-100 last:border-0">
                  <td className={cn(td, 'font-medium')}>{monthShort(l.mes)}</td>
                  <td className={td}><Badge tone={TOM[l.tipo]}>{TIPO_LABEL[l.tipo]}</Badge></td>
                  <td className={cn(td, 'tabular text-right', l.valor < 0 && 'text-cyan-800')}>{brl(l.valor)}</td>
                  <td className={cn(td, 'max-w-96')}>{l.descricao}{(l.nota || l.cliente) && <div className="text-[12px] text-ink-500">{[l.cliente, l.nota && `NF ${l.nota}`].filter(Boolean).join(' · ')}</div>}</td>
                  <td className={cn(td, 'tabular text-ink-600')}>{dateBR(l.criado)}</td>
                  {pode && <td className={cn(td, 'text-right')}><Button size="sm" variant="ghost" onClick={() => setApagar(l)} aria-label="Excluir lançamento"><Trash2 className="size-4" aria-hidden /></Button></td>}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {apagar && (
        <Modal open onClose={() => setApagar(null)} title="Excluir lançamento?"
          footer={<><Button onClick={() => setApagar(null)}>Voltar</Button><Button variant="danger" loading={remover.isPending} onClick={() => remover.mutate(apagar)}>Excluir</Button></>}>
          <p className="text-[13px] text-ink-700"><b>{TIPO_LABEL[apagar.tipo]}</b> de {brl(apagar.valor)} em {monthShort(apagar.mes)}. O saldo da PDD e as perdas do mês voltam ao valor calculado sem este lançamento.</p>
        </Modal>
      )}
    </Card>
  )
}
