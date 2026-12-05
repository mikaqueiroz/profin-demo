// Recebimentos de juros e multa do mês (migration 0039). A conta vive no banco.
import { useQuery } from '@tanstack/react-query'
import { getClient } from './client'

export interface JurosMultaMes {
  competencia: string
  /** Juros e multa dos títulos recebidos no mês (mesma conta do Fechamento mensal). */
  recebido: number
  /** Parte do recebido que veio de títulos pagos em atraso. */
  recebido_atraso: number
  /** O que o sistema cobraria dos títulos pagos em atraso no mês: multa + juros ao dia. */
  devido: number
  /** devido − recebido em atraso: o que deixou de ser cobrado (perdoado, negociado ou não lançado). */
  diferenca: number
  pct_cobrado: number | null
  qtd_pagos_atraso: number
  qtd_com_encargo: number
  qtd_sem_encargo: number
  mes_anterior: number
  variacao: number | null
  serie: Array<{ competencia: string; recebido: number; devido: number }>
  top_clientes: Array<{ cnpj: string; cliente: string; recebido: number; devido: number; titulos: number }>
}

export const getJurosMulta = async (competencia: string) => (await getClient()).rpc<JurosMultaMes>('fn_juros_multa_mes', { p_competencia: competencia })
export const useJurosMulta = (competencia: string) => useQuery({ queryKey: ['juros-multa', competencia], queryFn: () => getJurosMulta(competencia), staleTime: 30_000 })
