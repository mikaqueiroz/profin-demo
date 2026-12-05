import { Gavel, Landmark, Lock, ShieldAlert, Briefcase, PauseCircle } from 'lucide-react'
import type { Carteira, FaixaRisco, StatusTrabalho } from '@/data/types'
import { Badge, type Tone } from './ui'

const AVISO_AO_VIVO = 'Faixa AO VIVO: considera o cartório e os atrasos de agora. Score e Dashboard mostram o valor gravado na última importação e podem diferir até o próximo recálculo.'

export function RiscoBadge({ faixa, score, compact, aoVivo }: { faixa: FaixaRisco | null | undefined; score?: number | null; compact?: boolean; aoVivo?: boolean }) {
  if (!faixa) return <Badge tone="neutral" title="Cliente sem contrato ativo: o score não se aplica">Sem score</Badge>
  const tone: Tone = faixa === 'Alto' ? 'danger' : faixa === 'Médio' ? 'warn' : 'ok'
  const dica = [score != null ? `Probabilidade de a próxima fatura atrasar mais de 5 dias: ${Number(score).toFixed(1)}%` : '', aoVivo ? AVISO_AO_VIVO : ''].filter(Boolean).join(' · ')
  return (
    <Badge tone={tone} title={dica || undefined}>
      {compact ? faixa : `Risco ${faixa}`}{score != null && !compact ? ` · ${Number(score).toFixed(0)}` : ''}
    </Badge>
  )
}

export function CarteiraBadge({ carteira }: { carteira: Carteira }) {
  const tone: Tone = carteira === 'Diamond' ? 'dark' : carteira === 'Gold' ? 'brand' : 'neutral'
  return <Badge tone={tone}>{carteira}</Badge>
}

export const STATUS_LABEL: Record<StatusTrabalho, string> = {
  sem_contato: 'Sem contato',
  em_contato: 'Em contato',
  promessa: 'Promessa de pagamento',
  negociacao: 'Em negociação',
  acordo: 'Acordo firmado',
}

const STATUS_CURTO: Record<StatusTrabalho, string> = { sem_contato: 'Sem contato', em_contato: 'Em contato', promessa: 'Promessa', negociacao: 'Negociação', acordo: 'Acordo' }

export function StatusBadge({ status, curto }: { status: StatusTrabalho; curto?: boolean }) {
  const tone: Tone = status === 'sem_contato' ? 'neutral' : status === 'acordo' ? 'ok' : status === 'promessa' ? 'brand' : status === 'negociacao' ? 'brand' : 'neutral'
  return <Badge tone={tone} title={STATUS_LABEL[status]}>{curto ? STATUS_CURTO[status] : STATUS_LABEL[status]}</Badge>
}

export function ContratoBadge({ situacao }: { situacao: string | null | undefined }) {
  if (!situacao) return null
  const tone: Tone = situacao === 'Ativo' ? 'ok' : situacao === 'Suspenso' ? 'warn' : 'neutral'
  return <Badge tone={tone}>{situacao}</Badge>
}

export function FlagBadges({ cartorio, assessoria, rj, bloqueio, suspenso, marcos }: {
  cartorio?: boolean; assessoria?: boolean; rj?: boolean; bloqueio?: boolean; suspenso?: boolean; marcos?: string[]
}) {
  return (
    <>
      {rj && <Badge tone="dark" title="Recuperação judicial — cobrança bloqueada"><Gavel className="size-3" aria-hidden />RJ</Badge>}
      {cartorio && <Badge tone="brand" title="Título enviado a cartório"><Landmark className="size-3" aria-hidden />Cartório</Badge>}
      {assessoria && <Badge tone="brand" title="Enviado à assessoria de cobrança"><Briefcase className="size-3" aria-hidden />Assessoria</Badge>}
      {suspenso && <Badge tone="warn" title="Contrato suspenso"><PauseCircle className="size-3" aria-hidden />Suspenso</Badge>}
      {bloqueio && <Badge tone="danger" title="Bloqueio previsto: títulos em aberto acima do limite com 1+ vencido"><Lock className="size-3" aria-hidden />Bloqueio previsto</Badge>}
      {marcos?.includes('rescisao')
        ? <Badge tone="danger" title="Marco: mais de 60 dias de atraso — o contrato permite rescindir (cláusula 4.4)">Pode rescindir</Badge>
        : marcos?.includes('suspensao_acesso') && <Badge tone="warn" title="Marco: mais de 30 dias de atraso — o contrato permite suspender o acesso à plataforma (cláusula 3.6)">Pode suspender acesso</Badge>}
      {marcos?.includes('pdd') && <Badge tone="neutral" title="Marco: provisão PDD (180 dias)"><ShieldAlert className="size-3" aria-hidden />PDD</Badge>}
    </>
  )
}
