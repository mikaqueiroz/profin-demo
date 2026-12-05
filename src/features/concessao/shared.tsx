import { Badge, type Tone } from '@/components/ui'
import type { AlcadaConcessao, Concessao, PendenciaConcessao, SituacaoConcessao } from '@/data/concessoes'

export const SITUACAO_LABEL: Record<SituacaoConcessao, string> = {
  aguardando_financeiro: 'Aguardando Financeiro',
  aguardando_diretoria: 'Aguardando Diretoria',
  aprovada: 'Aprovada',
  finalizada: 'Finalizada',
  recusada: 'Recusada',
  cancelada: 'Cancelada',
}

const SITUACAO_TOM: Record<SituacaoConcessao, Tone> = {
  aguardando_financeiro: 'warn', aguardando_diretoria: 'warn', aprovada: 'brand', finalizada: 'ok', recusada: 'danger', cancelada: 'neutral',
}

export const ALCADA_LABEL: Record<AlcadaConcessao, string> = { cx: 'CX aprova direto', financeiro: 'Aprovação do Financeiro', dupla: 'Dupla aprovação' }
const ALCADA_CURTO: Record<AlcadaConcessao, string> = { cx: 'CX', financeiro: 'Financeiro', dupla: 'Fin. + Diretoria' }
const ALCADA_TOM: Record<AlcadaConcessao, Tone> = { cx: 'ok', financeiro: 'warn', dupla: 'danger' }

export const PENDENCIA_LABEL: Record<PendenciaConcessao, { titulo: string; acao: string }> = {
  aprovar_financeiro: { titulo: 'Aguardando decisão do Financeiro', acao: 'Aprovar ou recusar' },
  aprovar_diretoria: { titulo: 'Aguardando aprovação da Diretoria', acao: 'Registrar a decisão da Diretoria' },
  finalizar: { titulo: 'Aprovadas: Financeiro a finalizar', acao: 'Registrar no contrato, ajustar o faturamento e finalizar' },
  dar_ciente: { titulo: 'Finalizadas: o time precisa dar ciente', acao: 'Dar ciente da finalização' },
  reavaliar: { titulo: 'Nova avaliação ao fim do período', acao: 'Registrar a reavaliação' },
}

export const MOTIVOS_BLOCO = {
  A: ['Não usa o produto', 'Não vê valor / retorno', 'Dificuldade de adoção ou implantação'],
  B: ['Dificuldade financeira', 'Custo elevado', 'Concorrente com preço menor'],
  C: ['Novo contrato: negociação comercial'],
} as const

export const BLOCO_TITULO = { A: 'Não usa / não vê valor', B: 'Negociação financeira', C: 'Novo contrato (negociação comercial)' } as const

export const REAVALIACAO_LABEL = {
  fidelidade: 'Cliente engajado: propor fidelidade por aditivo',
  encerrar: 'Mantém a insatisfação: encerrar sem prorrogar o desconto',
  novo_desconto: 'Cliente pediu novo desconto: fidelidade vira condição',
} as const

export function SituacaoBadge({ situacao }: { situacao: SituacaoConcessao }) {
  return <Badge tone={SITUACAO_TOM[situacao]}>{SITUACAO_LABEL[situacao]}</Badge>
}

export function AlcadaBadge({ alcada, curto }: { alcada: AlcadaConcessao | null; curto?: boolean }) {
  if (!alcada) return <Badge tone="neutral" title="Registro histórico importado da planilha">Histórico</Badge>
  return <Badge tone={ALCADA_TOM[alcada]} title={ALCADA_LABEL[alcada]}>{curto ? ALCADA_CURTO[alcada] : ALCADA_LABEL[alcada]}</Badge>
}

export function BlocoBadge({ bloco }: { bloco: Concessao['bloco'] }) {
  if (!bloco) return <span className="text-ink-400">—</span>
  return <Badge tone={bloco === 'A' ? 'brand' : bloco === 'C' ? 'ok' : 'neutral'} title={BLOCO_TITULO[bloco]}>Bloco {bloco}</Badge>
}

export const vigenciaTom = (v: Concessao['vigencia']): Tone => (v === 'Ativo' ? 'ok' : v === 'Futuro' ? 'brand' : 'neutral')
