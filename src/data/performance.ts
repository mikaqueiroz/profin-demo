// Performance financeira dos clientes novos (migration 0045). As regras (atrasos, crítico, risco de churn) vivem no banco.
import { useQuery } from '@tanstack/react-query'
import { getClient } from './client'

export type RiscoNivel = 'Baixo' | 'Médio' | 'Alto'
export type CicloVida = 'Implantação' | 'Sucesso do Cliente'
export type ResponsavelAcao = 'financeiro' | 'CX' | 'financeiro + CX'

export interface PerformanceCliente {
  cnpj: string
  cliente: string
  cohort: string
  mrr: number
  situacao_contrato: 'Ativo' | 'Suspenso' | 'Cancelado' | null
  cancelou_antes_12m: boolean
  qtd_titulos: number
  qtd_atrasos: number
  atrasos_acima_5d: number
  media_dias_atraso: number | null
  maior_atraso: number
  qtd_aberto: number
  valor_aberto: number
  status_titulos: string | null
  critico: boolean
  // analista
  hs: number | null
  risco_financeiro: RiscoNivel | null
  ciclo_vida: CicloVida | null
  risco_churn: RiscoNivel | null
  motivo: string | null
  responsavel: ResponsavelAcao | null
  acao_recomendada: string | null
  acao_praticada: boolean
  alinhar_cx: boolean
  responsavel_sugerido: string | null
  acao_sugerida: string | null
  atualizado_em: string | null
}

export interface PerformanceResumo {
  meses: number
  inicio: string
  fim: string
  minimo_atrasos: number
  novos: number
  cancelados: number
  suspensos: number
  com_atraso: number
  criticos: number
  valor_aberto: number
  taxa_inadimplencia: number | null
  com_hs: number
  hs_baixo: number
  pct_hs_baixo: number | null
  risco_churn: Record<RiscoNivel, number>
  risco_financeiro: Record<RiscoNivel, number>
  analisados: number
  acoes_pendentes: number
  cohorts: Array<{ cohort: string; novos: number; com_atraso: number; criticos: number; mrr: number }>
}

export interface CohortLinha { cnpj: string; cliente: string; cohort: string; mrr: number; qtd_atrasos: number; faturado: number[] }
export interface TituloCR { situacao: string; nota_fiscal: string | null; cliente: string; cohort: string; vencimento: string; ultimo_recebimento: string | null; valor_liquido: number | null; categoria: string | null; numero_contrato: string | null }
export interface ContratoInativo { situacao: string; numero: string; cliente: string | null; cnpj: string; dia_faturamento: number | null; vigencia_inicial: string | null; vigencia_final: string | null; valor_mensal: number; tipo_faturamento: string | null; vendedor: string | null; observacoes: string | null }
export interface TicketRetencao { ticket_id: string; nome: string; pipeline: string | null; status: string | null; criado_em: string | null; prioridade: string | null; proprietario: string | null; fonte: string | null; ultima_atividade: string | null }

/** Campos que o analista preenche (o resto é calculado). */
export interface PerformanceEdicao {
  hs?: number | null
  risco_financeiro?: RiscoNivel | null
  ciclo_vida?: CicloVida | null
  motivo?: string | null
  responsavel?: ResponsavelAcao | null
  acao_recomendada?: string | null
  acao_praticada?: boolean
}

export const MOTIVOS_PERFORMANCE = [
  'Atraso pontual', 'Desorganização interna', 'Dificuldade financeira', 'Prorrogação solicitada por área comercial', 'Prorrogação conforme previsto em OC',
  'Atraso devido ao cronograma de implantação', 'Aguardando aprovação interna do cliente', 'Boleto não recebido / dados desatualizados',
]

/** `ref` é o primeiro dia do mês seguinte ao último mês do período (o período vai de ref − meses até ref). */
export const getPerformance = async (meses: number, ref: string) => (await getClient()).rpc<PerformanceCliente[]>('fn_performance_novos_clientes', { p_meses: meses, p_ref: ref })
export const getPerformanceResumo = async (meses: number, ref: string) => (await getClient()).rpc<PerformanceResumo>('fn_performance_resumo', { p_meses: meses, p_ref: ref })
export const getPerformanceCohort = async (meses: number, ref: string) => (await getClient()).rpc<CohortLinha[]>('fn_performance_cohort', { p_meses: meses, p_ref: ref })
export const getPerformanceTitulos = async (meses: number, ref: string) => (await getClient()).rpc<TituloCR[]>('fn_performance_titulos', { p_meses: meses, p_ref: ref })
export const getContratosInativos = async () => (await getClient()).rpc<ContratoInativo[]>('fn_performance_contratos_inativos', {})
export const getTicketsRetencao = async () => (await getClient()).select<TicketRetencao>('performance_tickets', { order: [['criado_em', 'desc']] })
export const importarTicketsRetencao = async (linhas: TicketRetencao[]) => (await getClient()).rpc<number>('performance_tickets_importar', { p_linhas: linhas })
export const useTicketsRetencao = () => useQuery({ queryKey: ['performance-tickets'], queryFn: getTicketsRetencao, staleTime: 30_000 })
export const salvarPerformance = async (cnpj: string, campos: PerformanceEdicao) =>
  (await getClient()).upsert('performance_clientes', [{ cnpj, ...campos }], { onConflict: 'cnpj' })

const STALE = 30_000
export const usePerformance = (meses: number, ref: string) => useQuery({ queryKey: ['performance', meses, ref], queryFn: () => getPerformance(meses, ref), staleTime: STALE })
export const usePerformanceResumo = (meses: number, ref: string) => useQuery({ queryKey: ['performance-resumo', meses, ref], queryFn: () => getPerformanceResumo(meses, ref), staleTime: STALE })
