// Métricas de renovação de contratos, isentos e alertas de prazo (migration 0031). Os cálculos vivem no banco.
import { useQuery } from '@tanstack/react-query'
import { getClient } from './client'

export interface RenovacaoMesMetrica {
  competencia: string
  elegiveis: number
  renovados: number
  taxa_renovacao: number | null
  valor_antigo: number
  valor_novo: number
  reajuste: number
  taxa_media: number | null
  nao_renovados: number
  perda_ganho: number
  futuro: boolean
}

export interface RenovacaoMetricas {
  ano: number
  meta_valor_total: number
  meta_mensal: number
  meta_acumulada: number
  elegiveis: number
  renovados: number
  taxa_renovacao: number | null
  media_renovados_mes: number | null
  media_elegiveis_mes: number | null
  valor_antigo_renovado: number
  valor_novo_renovado: number
  reajuste_realizado: number
  pct_meta_valor_total: number | null
  pct_meta_acumulada: number | null
  taxa_media_aplicada: number | null
  taxa_media_ponderada: number | null
  nao_renovados: { qtd: number; clientes: number; suspensos: number; cancelados: number; valor_mensal: number; ganho_perdido: number }
  isentos: { qtd: number; clientes: number; valor_mensal: number }
  /** Renovações do ano com isenção de valor (renovam só o período): quantidade, valor mensal e o reajuste que deixou de ser realizado. */
  isencoes_valor: { qtd: number; valor_mensal: number; ganho_nao_realizado: number }
  por_mes: RenovacaoMesMetrica[]
}

export interface RenovacaoIsento {
  numero_contrato: string
  cnpj: string
  cliente: string
  carteira: string | null
  situacao_contrato: 'Ativo' | 'Suspenso' | 'Cancelado'
  vigencia_final: string | null
  valor_mensal: number
  observacoes: string | null
}

export type NivelPrazo = 'vencido' | 'critico' | 'atencao' | 'no_prazo'

export interface AlertaPrazo {
  numero_contrato: string
  cnpj: string
  cliente: string
  carteira: string | null
  modelo_renovacao: 'Automática' | 'Aditivo' | null
  precisa_aditivo: boolean
  competencia: string
  vigencia_final: string
  prazo: string
  /** vigência atual do Omie, quando o contrato já foi prorrogado além do prazo inicial desta renovação */
  prorrogada_ate: string | null
  dias_restantes: number
  nivel: NivelPrazo
  status: 'nao_aberta' | 'nao_iniciado' | 'em_andamento'
  etapa_atual: string | null
  total_obrigatorias: number | null
  total_feitas: number | null
  aditivo_pendente: string[]
  valor_antigo: number
  indice: string | null
  /** data de renovação − dias de aviso do contrato */
  avisar_ate: string
  em_aviso: boolean
  proximo_reajuste: string | null
  dias_reajuste: number | null
}

export const getRenovacaoMetricas = async (ano: number) => (await getClient()).rpc<RenovacaoMetricas>('fn_renovacao_metricas', { p_ano: ano })
export const getRenovacaoIsentos = async () => (await getClient()).select<RenovacaoIsento>('vw_renovacao_isentos', { order: [['cliente', 'asc']] })
export const getAlertasPrazo = async () => (await getClient()).select<AlertaPrazo>('vw_renovacao_alertas_prazo', { order: [['prazo', 'asc'], ['valor_antigo', 'desc']] })

const STALE = 30_000
export const useRenovacaoMetricas = (ano: number) => useQuery({ queryKey: ['renovacao-metricas', ano], queryFn: () => getRenovacaoMetricas(ano), staleTime: STALE })
export const useRenovacaoIsentos = () => useQuery({ queryKey: ['renovacao-isentos'], queryFn: getRenovacaoIsentos, staleTime: STALE })
export const useAlertasPrazo = () => useQuery({ queryKey: ['renovacao-alertas-prazo'], queryFn: getAlertasPrazo, staleTime: STALE })

/** Nomes das etapas do aditivo, na ordem da régua. */
export const ETAPA_ADITIVO: Record<string, string> = { aditivo_montado: 'Montar o aditivo', aditivo_assinatura: 'Enviar o aditivo para assinatura' }
