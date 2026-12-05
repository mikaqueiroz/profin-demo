// Painel: descontos e isenções pedidos em cada mês e o que deixamos de ganhar (migration 0126). A regra vive no banco; vem das Concessões.
import { useQuery } from '@tanstack/react-query'
import { getClient } from './client'

export interface DescontoMes {
  competencia: string; solicitados_qtd: number; solicitados_valor: number; ativos_qtd: number; ativos_valor: number
  isencao_qtd: number; isencao_valor: number; desconto_qtd: number; desconto_valor: number
}

export const getDescontosMensal = async (meses = 12) => (await getClient()).rpc<DescontoMes[]>('fn_descontos_mensal', { p_ate: null, p_meses: meses })
export const useDescontosMensal = (meses = 12) => useQuery({ queryKey: ['descontos', 'mensal', meses], queryFn: () => getDescontosMensal(meses), staleTime: 60_000 })
