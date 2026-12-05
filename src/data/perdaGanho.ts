// Perda de ganho nas renovações: contratos suspensos/cancelados cuja vigência vence no mês e que, por isso, não serão renovados nem reajustados.
// O cálculo (valor mensal × taxa do índice) vive no banco (migration 0030).
import { useQuery } from '@tanstack/react-query'
import { getClient } from './client'

export interface PerdaGanhoLinha {
  numero_contrato: string
  cnpj: string
  cliente: string
  carteira: string | null
  situacao_contrato: 'Suspenso' | 'Cancelado'
  vigencia_final: string
  competencia: string
  valor_mensal: number
  indice: string | null
  taxa: number | null
  ganho_perdido: number | null
  valor_novo_potencial: number | null
  taxa_pendente: boolean
  /** De onde veio a taxa: índice do perfil, média dos índices do mês, média do último mês cadastrado ou “sem índice”. */
  taxa_origem: 'indice' | 'media_mes' | 'media_ultimo_mes' | 'sem_indice' | null
}

export interface PerdaGanhoResumo { qtd: number; valor_mensal: number; ganho_perdido: number; sem_taxa: number }

export const getPerdaGanho = async (competencia: string) =>
  (await getClient()).select<PerdaGanhoLinha>('vw_renovacao_perda_ganho', { eq: { competencia }, order: [['valor_mensal', 'desc']] })

export async function getPerdaGanhoResumo(competencia: string) {
  const [r] = await (await getClient()).rpc<PerdaGanhoResumo[]>('fn_renovacao_perda_ganho', { p_competencia: competencia })
  return r
}

const STALE = 30_000
export const usePerdaGanho = (competencia: string) => useQuery({ queryKey: ['perda-ganho', competencia], queryFn: () => getPerdaGanho(competencia), staleTime: STALE })
export const usePerdaGanhoResumo = (competencia: string) => useQuery({ queryKey: ['perda-ganho-resumo', competencia], queryFn: () => getPerdaGanhoResumo(competencia), staleTime: STALE })
