import type { Canal, Retorno } from '@/data/types'

export const CANAIS: Array<{ value: Canal; label: string }> = [
  { value: 'ligacao', label: 'Ligação' },
  { value: 'whatsapp', label: 'WhatsApp' },
  { value: 'email', label: 'E-mail' },
  { value: 'reuniao', label: 'Reunião' },
]
export const CANAL_LABEL: Record<Canal, string> = { ligacao: 'Ligação', whatsapp: 'WhatsApp', email: 'E-mail', reuniao: 'Reunião', outro: 'Outro' }

export const RETORNOS: Array<{ value: Retorno; label: string }> = [
  { value: 'atendeu', label: 'Atendeu / respondeu' },
  { value: 'nao_atendeu', label: 'Não atendeu' },
  { value: 'caixa_postal', label: 'Caixa postal' },
  { value: 'sem_resposta', label: 'Sem resposta' },
  { value: 'promessa', label: 'Promessa de pagamento' },
  { value: 'contesta', label: 'Contesta o débito' },
  { value: 'recusou', label: 'Recusou pagar' },
  { value: 'pagou', label: 'Informou que já pagou' },
]
export const RETORNO_LABEL = Object.fromEntries(RETORNOS.map((r) => [r.value, r.label])) as Record<Retorno, string>

// Motivos do atraso: lista do relatório de fechamento (o percentual de cada motivo por mês sai daqui)
export const MOTIVOS = [
  'Cliente com problemas financeiros',
  'Falta de Contato/Resposta do Cliente',
  'Processos do Cliente Atrasando Pagamento',
  'Cliente entrou desalinhado',
  'Divergência no Faturamento',
  'Divergência no Contrato',
  'Cliente em previsão de Churn',
  'Cliente alega que já realizou o pagamento',
  'Recuperação Judicial',
  'Empresa encerrada / sem responsáveis ativos',
  'Outro',
]

// Motivos padronizados para não faturar no mês (herdados da plataforma de faturamento)
export const MOTIVOS_FAT = ['Contrato suspenso', 'Cancelamento', 'Pausa operacional', 'Ajuste comercial', 'Faturamento anual', 'Outro']

export const OCORRENCIA_LABEL: Record<string, { titulo: string; dica: string }> = {
  nf_contrato_inexistente: { titulo: 'Contrato não encontrado', dica: 'A NF cita um contrato que não existe na base — confira o número no Omie.' },
  nf_contrato_inativo: { titulo: 'Contrato inativo', dica: 'NF emitida em contrato suspenso ou cancelado.' },
  nf_sem_contrato: { titulo: 'NF sem contrato', dica: 'NF avulsa, sem contrato de venda vinculado.' },
  multiplas_nfs: { titulo: 'Mais de uma NF', dica: 'Mais de uma NF no mês para um contrato mensal — possível duplicidade.' },
}

export const ASSIDUIDADE_LABEL = {
  faturado: 'Faturado',
  justificado: 'Justificado',
  isento: 'Isento',
  a_faturar: 'A faturar',
  pendente: 'Pendente',
} as const
