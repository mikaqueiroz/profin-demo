// Fechamento contábil do mês (migration 0132): NFS-e e NF-e do Omie, valores informados, totais do faturamento, PDD e perdas. As regras vivem no banco.
import { useQuery } from '@tanstack/react-query'
import { getClient } from './client'
import type { MultaLinha, NfeImport, NfseImport, NfseLinha, PddLinha, PerdaLinha, ResumoContabil } from '@/lib/fechamentoContabilXlsx'

const cli = () => getClient()
const STALE = 15_000

export interface ValoresMes {
  rendimento_aplicacoes: number | null; descontos_obtidos: number | null; juros_multas_dre: number | null; credito_pis: number | null; credito_cofins: number | null
  prefeitura_total: number | null; prefeitura_validado: boolean; observacao: string | null
  /** apuração de impostos (0135) */
  ret_pis_cumulativo: number | null; ret_cofins_cumulativo: number | null; contabix_iss: number | null; contabix_icms: number | null
  contabix_pis_cumulativo: number | null; contabix_cofins_cumulativo: number | null; contabix_pis_nao_cumulativo: number | null; contabix_cofins_nao_cumulativo: number | null
}

export const getResumoContabil = async (competencia: string) => (await cli()).rpc<ResumoContabil>('fn_fechamento_contabil', { p_competencia: competencia })
export const getNfseMes = async (competencia: string) => (await cli()).select<NfseLinha>('fc_nfse', { eq: { competencia }, order: [['numero', 'asc']] })
export const getNfeMes = async (competencia: string, tipo: 'saida' | 'entrada') => (await cli()).select<NfeImport>('fc_nfe', { eq: { competencia, tipo }, order: [['numero', 'asc']] })
export const getPddMes = async (competencia: string) => (await cli()).rpc<PddLinha[]>('fn_pdd_titulos', { p_mes: competencia })
export const getPerdasMes = async (competencia: string) => (await cli()).rpc<PerdaLinha[]>('fn_fc_perdas', { p_mes: competencia })
export const getMultasMes = async (competencia: string) => (await cli()).rpc<MultaLinha[]>('fn_fc_multas_recebidas', { p_mes: competencia })

export const importarNfse = async (competencia: string, linhas: NfseImport[], arquivo: string) =>
  (await cli()).rpc<{ linhas: number; implantacao_automatica: number }>('fc_importar_nfse', { p_competencia: competencia, p_linhas: linhas, p_arquivo: arquivo })
export const importarNfe = async (competencia: string, tipo: 'saida' | 'entrada', linhas: NfeImport[], arquivo: string) =>
  (await cli()).rpc<{ linhas: number }>('fc_importar_nfe', { p_competencia: competencia, p_tipo: tipo, p_linhas: linhas, p_arquivo: arquivo })
export const salvarValoresMes = async (competencia: string, campos: Partial<ValoresMes>) => (await cli()).rpc<void>('fc_mes_salvar', { p_competencia: competencia, p_campos: campos })
export const adicionarNfse = async (competencia: string, p: { numero: string; data_emissao: string; cliente: string; cnpj: string; valor_total: number; valor_iss: number | null; categorias: string; implantacao: boolean }) =>
  (await cli()).rpc<string>('fc_nfse_adicionar', { p_competencia: competencia, p })
export const removerNfseManual = async (competencia: string, numero: string) => (await cli()).rpc<void>('fc_nfse_remover_manual', { p_competencia: competencia, p_numero: numero })
export const definirImplantacaoNfse = async (competencia: string, numero: string, valor: boolean) =>
  (await cli()).rpc<void>('fc_nfse_implantacao_definir', { p_competencia: competencia, p_numero: numero, p_valor: valor })

export const useResumoContabil = (competencia: string) => useQuery({ queryKey: ['fc', 'resumo', competencia], queryFn: () => getResumoContabil(competencia), staleTime: STALE })
export const useNfseMes = (competencia: string) => useQuery({ queryKey: ['fc', 'nfse', competencia], queryFn: () => getNfseMes(competencia), staleTime: STALE })
