// Renovação: valores atualizados por serviço (migration 0043). O reajuste de cada serviço é calculado no banco.
import { useQuery } from '@tanstack/react-query'
import { getClient } from './client'
import type { FatServicoImport } from '@/lib/faturamentoServicosXlsx'

export type SituacaoServicos = 'ok' | 'divergente' | 'sem_faturamento' | 'multi_contrato' | 'sem_relatorio'

export interface ServicoRenovacao {
  numero_contrato: string
  competencia: string
  cnpj: string
  cliente: string
  servico_id: number
  servico: string
  quantidade: number
  valor_unitario: number
  valor_total: number
  tipo_faturamento: string | null
  data_faturamento: string | null
  pontual: boolean
  taxa: number | null
  isento_reajuste: boolean
  fator: number | null
  valor_unitario_novo: number | null
  valor_total_novo: number | null
}

export interface ContratoServicos {
  numero_contrato: string
  competencia: string
  cnpj: string
  cliente: string
  valor_antigo: number
  valor_novo: number | null
  taxa: number | null
  isento_reajuste: boolean
  indice: string | null
  status_renovacao: string
  vigencia_final_original: string
  nova_vigencia: string | null
  periodo: string
  relatorio_importado: boolean
  qtd_servicos: number
  faturado_periodo: number
  faturado_novo: number
  contratos_no_cnpj: number
  situacao: SituacaoServicos
}

export interface StatusRelatorioServicos {
  competencia: string
  periodo: string
  importado: boolean
  arquivo: string | null
  importado_em: string | null
  linhas: number | null
  clientes: number | null
  valor_total: number | null
  contratos: number
  ok: number
  sem_faturamento: number
  divergentes: number
  multi_contrato: number
  faturado_atual: number
  faturado_novo: number
  reajuste: number
}

export const SITUACAO_SERVICOS: Record<SituacaoServicos, { rotulo: string; dica: string; tom: 'ok' | 'warn' | 'danger' | 'brand' | 'neutral' }> = {
  ok: { rotulo: 'Confere', dica: 'O faturado no período bate com o valor do contrato', tom: 'ok' },
  divergente: { rotulo: 'Diverge do contrato', dica: 'O total recorrente faturado no período é diferente do valor mensal do contrato: confira antes de atualizar a planilha', tom: 'warn' },
  sem_faturamento: { rotulo: 'Sem faturamento', dica: 'Nenhum serviço faturado para este CNPJ no período (pode ser faturamento trimestral, semestral ou anual)', tom: 'danger' },
  multi_contrato: { rotulo: 'Vários contratos', dica: 'O CNPJ tem mais de um contrato renovando no mês e o relatório não traz o nº do contrato: os serviços aparecem em todos', tom: 'brand' },
  sem_relatorio: { rotulo: 'Sem relatório', dica: 'Importe o relatório de faturamento por serviço do período anterior', tom: 'neutral' },
}

export const getServicosRenovacao = async (competencia: string) => (await getClient()).select<ServicoRenovacao>('vw_renovacao_servicos', { eq: { competencia }, order: [['numero_contrato', 'asc'], ['servico', 'asc']] })
export const getContratosServicos = async (competencia: string) => (await getClient()).select<ContratoServicos>('vw_renovacao_servicos_contrato', { eq: { competencia }, order: [['cliente', 'asc']] })
export const getStatusServicos = async (competencia: string) => (await getClient()).rpc<StatusRelatorioServicos>('fn_renovacao_servicos_status', { p_competencia: competencia })
export const importarFaturamentoServicos = async (periodo: string, linhas: FatServicoImport[], arquivo: string) =>
  (await getClient()).rpc<{ periodo: string; linhas: number; clientes: number; valor_total: number }>('importar_faturamento_servicos', { p_periodo: periodo, p_linhas: linhas, p_arquivo: arquivo })

const STALE = 30_000
export const useServicosRenovacao = (competencia: string) => useQuery({ queryKey: ['renov-servicos', competencia], queryFn: () => getServicosRenovacao(competencia), staleTime: STALE })
export const useContratosServicos = (competencia: string) => useQuery({ queryKey: ['renov-servicos-contrato', competencia], queryFn: () => getContratosServicos(competencia), staleTime: STALE })
export const useStatusServicos = (competencia: string) => useQuery({ queryKey: ['renov-servicos-status', competencia], queryFn: () => getStatusServicos(competencia), staleTime: STALE })
