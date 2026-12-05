import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useSearchParams } from 'react-router-dom'
import { useAuth } from '@/auth/AuthProvider'
import { salvarPerfilRenovacao } from '@/data/api'
import { INDICES_APLICAVEIS, type IndiceAplicado, type ModeloRenovacao, type RenovacaoCiclo, type RenovacaoEtapaDef, type RenovacaoPerfil, type StatusRenovacao, type TipoPagamento } from '@/data/types'
import { Badge, Select, type Tone } from '@/components/ui'
import { useToast } from '@/components/Toast'
import { cn, pct } from '@/lib/format'

export const STATUS_RENOV: Record<StatusRenovacao, { label: string; tone: Tone }> = {
  nao_iniciado: { label: 'Não iniciado', tone: 'neutral' },
  em_andamento: { label: 'Em andamento', tone: 'brand' },
  renovado: { label: 'Renovado', tone: 'ok' },
}

export const signedPct = (v: number | null | undefined, digits = 2) =>
  v == null ? '—' : `${v > 0 ? '+' : ''}${pct(v, digits)}`

export const primeiroDoMes = (iso: string) => `${iso.slice(0, 7)}-01`

/** Posição da etapa atual de um ciclo na régua (ordem) — 99 = renovado. */
export const ORDEM_RENOVADO = 99

/** O ciclo aberto vive na URL (?renovacao=CONTRATO|AAAA-MM-01). */
export function useRenovacaoDrawer() {
  const [params, setParams] = useSearchParams()
  const raw = params.get('renovacao')
  const [contrato, competencia] = raw ? raw.split('|') : [null, null]
  return {
    contrato: contrato ?? null,
    competencia: competencia ?? null,
    open: (c: string, comp: string) => setParams((p) => { p.set('renovacao', `${c}|${comp}`); return p }),
    close: () => setParams((p) => { p.delete('renovacao'); return p }, { replace: true }),
  }
}

export function IndiceChip({ indice }: { indice: IndiceAplicado | null }) {
  if (!indice) return <Badge tone="danger" title="Defina o índice aplicado a este contrato">Sem índice definido</Badge>
  return <Badge tone={indice === 'Sem índice' ? 'neutral' : 'brand'}>{indice}</Badge>
}

export function PagamentoChip({ tipo }: { tipo: TipoPagamento | null }) {
  return tipo ? <Badge>{tipo}</Badge> : <Badge tone="warn">Pagamento?</Badge>
}

export function ModeloChip({ modelo }: { modelo: ModeloRenovacao | null }) {
  if (!modelo) return <Badge tone="warn">Modelo?</Badge>
  return modelo === 'Aditivo' ? <Badge tone="dark" title="Exige aditivo montado e enviado para assinatura">Aditivo</Badge> : <Badge>Automática</Badge>
}

/** Bolinhas de progresso: uma por etapa obrigatória (concluída, atual ou pendente). */
export function EtapaStepper({ ciclo, etapas }: { ciclo: RenovacaoCiclo; etapas: RenovacaoEtapaDef[] }) {
  return (
    <div className="flex items-center gap-1" role="img" aria-label={`${ciclo.total_feitas} de ${ciclo.total_obrigatorias} etapas concluídas`}>
      {etapas.filter((e) => ciclo.obrigatorias.includes(e.id)).map((e) => {
        const feita = ciclo.concluidas.includes(e.id)
        const atual = ciclo.etapa_atual === e.id
        return (
          <span key={e.id} title={`${e.nome}${feita ? ' — concluída' : atual ? ' — etapa atual' : ''}`}
            className={cn('size-2.5 rounded-full', feita ? 'bg-cyan-600' : atual ? 'bg-white ring-2 ring-brand-600' : 'bg-ink-200')} />
        )
      })}
      <span className="tabular ml-1 text-[11px] text-ink-500">{ciclo.total_feitas}/{ciclo.total_obrigatorias}</span>
    </div>
  )
}

/** Índice, tipo de pagamento e modelo de um contrato, com gravação automática a cada mudança. */
export function PerfilInline({ numero, perfil, disabled, compact }: { numero: string; perfil: RenovacaoPerfil | null; disabled?: boolean; compact?: boolean }) {
  const qc = useQueryClient()
  const toast = useToast()
  const { can } = useAuth()
  const mut = useMutation({
    mutationFn: (v: Partial<Omit<RenovacaoPerfil, 'numero_contrato'>>) => salvarPerfilRenovacao(numero, v),
    onSuccess: () => { void qc.invalidateQueries(); toast('Perfil de renovação salvo') },
    onError: (e) => toast(e instanceof Error ? e.message : 'Falha ao salvar', 'error'),
  })
  const off = disabled || !can('renovacao') || mut.isPending
  const cls = cn(compact ? 'h-8 text-[13px]' : '', !perfil && 'border-orange-300')
  return (
    <div className="space-y-1.5">
    <div className={cn('grid gap-2', compact ? 'grid-cols-3' : 'grid-cols-1 sm:grid-cols-3')}>
      <Select aria-label={`Índice do contrato ${numero}`} className={cn(cls, !perfil?.indice && 'border-orange-300')} disabled={off} value={perfil?.indice ?? ''}
        onChange={(e) => mut.mutate({ indice: (e.target.value || null) as IndiceAplicado | null })}>
        <option value="">Índice…</option>{INDICES_APLICAVEIS.map((i) => <option key={i}>{i}</option>)}
      </Select>
      <Select aria-label={`Tipo de pagamento do contrato ${numero}`} className={cn(cls, !perfil?.tipo_pagamento && 'border-orange-300')} disabled={off} value={perfil?.tipo_pagamento ?? ''}
        onChange={(e) => mut.mutate({ tipo_pagamento: (e.target.value || null) as TipoPagamento | null })}>
        <option value="">Pagamento…</option><option>Pré-Pago</option><option>Pós-Pago</option>
      </Select>
      <Select aria-label={`Modelo de renovação do contrato ${numero}`} className={cn(cls, !perfil?.modelo_renovacao && 'border-orange-300')} disabled={off} value={perfil?.modelo_renovacao ?? ''}
        onChange={(e) => mut.mutate({ modelo_renovacao: (e.target.value || null) as ModeloRenovacao | null })}>
        <option value="">Modelo…</option><option>Automática</option><option>Aditivo</option>
      </Select>
    </div>
      <label className="flex items-center gap-1.5 text-[12px] text-ink-600" title="Não abre renovação, não gera perda de ganho nem alerta de prazo">
        <input type="checkbox" className="size-3.5 accent-brand-600" disabled={off} checked={!!perfil?.isento_renovacao} onChange={(e) => mut.mutate({ isento_renovacao: e.target.checked })} />Isento de renovação
      </label>
    </div>
  )
}
