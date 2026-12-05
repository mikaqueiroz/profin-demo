// Score preditivo de todos os clientes (tabela score_atual, recalculada a cada importação).
import { useQuery } from '@tanstack/react-query'
import { getClient } from './client'
import type { ScoreLinha } from './types'

export type ScoreCliente = ScoreLinha & { data_calculo: string; z: number | null }

/** Média de dias de atraso das faturas que atrasaram, por cliente (vw_cliente_atraso_medio, migration 0197). */
export interface AtrasoMedio { cnpj: string; media_dias_atraso: number; faturas_com_atraso: number; maior_atraso_dias: number }
export const useAtrasoMedio = () => useQuery({ queryKey: ['score', 'atraso-medio'], queryFn: async () => (await getClient()).select<AtrasoMedio>('vw_cliente_atraso_medio'), staleTime: 60_000 })

export const getScoreLista = async () => (await getClient()).select<ScoreCliente>('score_atual', { order: [['score', 'desc']] })
export const useScoreLista = () => useQuery({ queryKey: ['score-lista'], queryFn: getScoreLista, staleTime: 30_000 })
