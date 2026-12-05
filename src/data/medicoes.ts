// Medições de placas por cliente (migration 0113): relatório de placas do Opslog importado por competência e exportado por empresa. As regras vivem no banco.
import { useQuery } from '@tanstack/react-query'
import { getClient } from './client'
import type { ExtratoLinha, PlacaImport, PlacaMedicao } from '@/lib/medicaoXlsx'

export interface MedicaoEmpresa {
  empresa: string; unidades: number; placas: number; operacionais: number
  /** Placas da mesma empresa no consolidado do mês (null = empresa sem consolidado). */
  consolidado_placas: number | null
  apelido: string | null; aba_por_unidade: boolean; somente_operacional: boolean; incluir_extrato: boolean
}

const cli = () => getClient()
export const getMedicaoEmpresas = async (competencia: string) => (await cli()).rpc<MedicaoEmpresa[]>('fn_medicao_empresas', { p_competencia: competencia })
export const getMedicaoPlacas = async (competencia: string, empresas: string[], somenteOperacional: boolean) =>
  (await cli()).rpc<PlacaMedicao[]>('fn_medicao_placas', { p_competencia: competencia, p_empresas: empresas, p_somente_operacional: somenteOperacional })
export const getMedicaoExtrato = async (competencia: string, empresas: string[]) => (await cli()).rpc<ExtratoLinha[]>('fn_medicao_extrato', { p_competencia: competencia, p_empresas: empresas })
export const importarPlacas = async (competencia: string, linhas: PlacaImport[], limpar: boolean, arquivo: string) =>
  (await cli()).rpc<{ placas: number }>('importar_fat_placas', { p_competencia: competencia, p_linhas: linhas, p_limpar: limpar, p_arquivo: arquivo })
export const definirMedicao = async (c: { empresa: string; apelido: string | null; abaPorUnidade: boolean; somenteOperacional: boolean; incluirExtrato: boolean }) =>
  (await cli()).rpc<void>('medicao_definir', { p_empresa: c.empresa, p_apelido: c.apelido, p_aba_por_unidade: c.abaPorUnidade, p_somente_operacional: c.somenteOperacional, p_incluir_extrato: c.incluirExtrato })

export const useMedicaoEmpresas = (competencia: string) => useQuery({ queryKey: ['medicao', 'empresas', competencia], queryFn: () => getMedicaoEmpresas(competencia), staleTime: 30_000 })
