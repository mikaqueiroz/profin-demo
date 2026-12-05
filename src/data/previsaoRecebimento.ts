// Previsão de recebimento diária dentro do mês (migration 0050). O cálculo vive no banco: fn_previsao_recebimento_diaria / _calculo.
import { useQuery } from '@tanstack/react-query'
import { getClient } from './client'

export interface PrevisaoDia {
  dia: string
  dia_util: boolean
  tipo: 'realizado' | 'hoje' | 'projetado'
  realizado: number | null
  projetado: number | null
  a_vencer: number | null
  vencidos: number | null
  antigos: number | null
  acumulado: number
  previsto_vencimentos: number
}

export interface PrevisaoCalculo {
  hoje: string
  mes: string
  fim: string
  dias_uteis_restantes: number
  base: { de: string; ate: string; titulos: number; valor: number; meses: number }
  pct_no_dia: number
  pct_antes: number
  pct_ate_5_du: number
  pct_ate_30_du: number
  pct_nao_pago: number
  estoque: { a_vencer: number; vencidos_recentes: number; vencidos_antigos: number }
  realizado_ate_hoje: number
  projetado_restante: number
  previsao_mes: number
  previsto_vencimentos_mes: number
  componentes: { a_vencer: number; vencidos: number; antigos: number }
}

export const getPrevisaoDiaria = async () => (await getClient()).rpc<PrevisaoDia[]>('fn_previsao_recebimento_diaria', {})
export const getPrevisaoCalculo = async () => (await getClient()).rpc<PrevisaoCalculo>('fn_previsao_recebimento_calculo', {})

const STALE = 60_000
export const usePrevisaoDiaria = () => useQuery({ queryKey: ['previsao-diaria'], queryFn: getPrevisaoDiaria, staleTime: STALE })
export const usePrevisaoCalculo = (ativo: boolean) => useQuery({ queryKey: ['previsao-calculo'], queryFn: getPrevisaoCalculo, enabled: ativo, staleTime: STALE })
