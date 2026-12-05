// Totais das telas, calculados no banco (migration 0138). O front só mostra: nunca soma linhas para exibir um total.
import { useQuery } from '@tanstack/react-query'
import { getClient } from './client'

export interface PipelineTotais {
  valor_cobranca: number; total_atualizado_cobranca: number; clientes_cobranca: number; valor_aguardando_retorno: number
  valor_recuperacao_judicial: number; clientes_recuperacao_judicial: number; valor_total: number
}
export interface CartorioTotais {
  enviados: number; protestados: number; sustados: number; valor_em_aberto: number
  emitir_carta: number; confirmar_cancelamento: number; perdas: number; perdas_valor: number
}
export interface PerdasTotais { total: number; ano: number; sem_mes_qtd: number; sem_mes_valor: number }
export interface ScoreTotaisFaixa { faixa: 'Alto' | 'Médio' | 'Baixo'; clientes: number; valor_vencido: number; mrr: number }

const um = async <T,>(view: string): Promise<T | null> => ((await (await getClient()).select<T>(view)) ?? [])[0] ?? null
const STALE = 30_000

export const usePipelineTotais = () => useQuery({ queryKey: ['pipeline-totais'], queryFn: () => um<PipelineTotais>('vw_pipeline_totais'), staleTime: STALE })
export const useCartorioTotais = () => useQuery({ queryKey: ['cartorio-totais'], queryFn: () => um<CartorioTotais>('vw_cartorio_totais'), staleTime: STALE })
export const usePerdasTotais = () => useQuery({ queryKey: ['perdas-totais'], queryFn: () => um<PerdasTotais>('vw_perdas_totais'), staleTime: STALE })
export const useScoreTotais = () => useQuery({ queryKey: ['score-totais'], queryFn: async () => (await (await getClient()).select<ScoreTotaisFaixa>('vw_score_totais')) ?? [], staleTime: STALE })
