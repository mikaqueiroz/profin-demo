// Análise de faturamento mensal (todo dia 20), gerada pelo sistema (migration 0032). Regras e cálculos vivem no banco.
import { useQuery } from '@tanstack/react-query'
import { getClient } from './client'

export type CriticaFat = 'novo' | 'nao_faturou_mes_passado' | 'dois_meses_sem_faturar' | 'sem_faturamento_mes_atual' | 'queda' | 'alta' | 'sem_condicao'

export interface AnaliseFatLinha {
  cnpj: string
  cliente: string
  mes_2: number
  mes_1: number
  mes_0: number
  variacao: number | null
  critica: CriticaFat | null
  conferido: boolean
  observacao: string | null
  conferido_em: string | null
  conferido_por: string | null
  /** Motivo do que impactou a diferença (lista suspensa). */
  motivo: string | null
  /** conferida | reaberta (a crítica ou os valores mudaram depois da conferência) | pendente | normalizada (deixou de divergir) | sem_critica */
  situacao_conferencia: 'conferida' | 'reaberta' | 'pendente' | 'normalizada' | 'sem_critica'
  motivo_reabertura: string | null
}

export interface AnaliseFatMotivo { motivo: string; descricao: string | null; ordem: number; ativo: boolean }

export interface AnaliseFatResumo {
  competencia: string
  corte: string
  clientes: number
  criticas: number
  conferidas: number
  /** Conferências reabertas porque a divergência mudou depois de uma importação. */
  reabertas: number
  /** Conferências cuja divergência normalizou depois de uma importação. */
  normalizadas: number
  pct_conferidas: number | null
  fat_mes_2: number
  fat_mes_1: number
  fat_mes_0: number
  variacao_total: number | null
  por_critica: Partial<Record<CriticaFat, { qtd: number; conferidas: number }>>
  por_motivo: Record<string, number>
}

export interface AnaliseFatAlerta {
  competencia: string
  data_analise: string
  status: 'aguardando' | 'hoje' | 'atrasada' | 'concluida'
  dias: number
  criticas: number
  conferidas?: number
  pendentes: number
}

export const CRITICA_ROTULO: Record<CriticaFat, { rotulo: string; dica: string; tom: 'ok' | 'warn' | 'danger' | 'brand' | 'neutral' }> = {
  novo: { rotulo: 'Faturamento novo', dica: 'Não faturou nos 2 meses anteriores e faturou neste mês', tom: 'brand' },
  nao_faturou_mes_passado: { rotulo: 'Não faturou mês passado', dica: 'Faturou há 2 meses, não faturou no mês passado e voltou a faturar', tom: 'warn' },
  dois_meses_sem_faturar: { rotulo: '2 meses sem faturar', dica: 'Faturou há 2 meses e não faturou nos dois últimos', tom: 'danger' },
  sem_faturamento_mes_atual: { rotulo: 'Sem faturamento no mês', dica: 'Faturava e ainda não faturou no mês analisado (até o dia de corte)', tom: 'danger' },
  queda: { rotulo: 'Queda acima do limite', dica: 'O faturamento caiu mais que o limite em relação ao mês anterior', tom: 'warn' },
  alta: { rotulo: 'Alta acima do limite', dica: 'O faturamento subiu mais que o limite em relação ao mês anterior', tom: 'brand' },
  sem_condicao: { rotulo: 'Sem condição', dica: 'Faturou nos dois últimos meses, sem faturar há 2 meses, com variação pequena: confira', tom: 'neutral' },
}

export const getAnaliseFaturamento = async (competencia: string) => (await getClient()).rpc<AnaliseFatLinha[]>('fn_analise_faturamento', { p_competencia: competencia })
export const getAnaliseFaturamentoResumo = async (competencia: string) => (await getClient()).rpc<AnaliseFatResumo>('fn_analise_faturamento_resumo', { p_competencia: competencia })
export const getAnaliseFaturamentoAlerta = async () => (await getClient()).rpc<AnaliseFatAlerta>('fn_analise_faturamento_alerta', {})
export const conferirAnaliseFaturamento = async (competencia: string, cnpj: string, conferido: boolean, observacao: string | null, motivo: string | null) =>
  (await getClient()).rpc<void>('conferir_analise_faturamento', { p_competencia: competencia, p_cnpj: cnpj, p_conferido: conferido, p_observacao: observacao, p_motivo: motivo })
export const getAnaliseFatMotivos = async () => (await getClient()).select<AnaliseFatMotivo>('analise_faturamento_motivos', { eq: { ativo: true }, order: [['ordem', 'asc']] })

const STALE = 30_000
export const useAnaliseFaturamento = (competencia: string) => useQuery({ queryKey: ['analise-fat', competencia], queryFn: () => getAnaliseFaturamento(competencia), staleTime: STALE })
export const useAnaliseFaturamentoResumo = (competencia: string) => useQuery({ queryKey: ['analise-fat-resumo', competencia], queryFn: () => getAnaliseFaturamentoResumo(competencia), staleTime: STALE })
export const useAnaliseFatMotivos = () => useQuery({ queryKey: ['analise-fat-motivos'], queryFn: getAnaliseFatMotivos, staleTime: 5 * 60_000 })
export const useAnaliseFaturamentoAlerta = () => useQuery({ queryKey: ['analise-fat-alerta'], queryFn: getAnaliseFaturamentoAlerta, staleTime: STALE })
