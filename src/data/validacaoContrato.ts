// Cálculo de faturamento (migration 0085): contratos suspensos validados, cancelamento/retenção e orientação de conferência dos contratos de Validação.
import { useQuery } from '@tanstack/react-query'
import { getClient } from './client'

const cli = () => getClient()
const STALE = 30_000

export interface EtapaCancelamento { etapa: string; ordem: number; retencao: boolean; ativo: boolean }
export type ResultadoValidacao = 'fatura' | 'pendente' | 'nao_fatura'
export interface ValidacaoContrato { contrato: string; decisao: 'fatura' | 'nao_fatura'; em_cancelamento: boolean; etapa: string | null; retencao: boolean; resultado: ResultadoValidacao; nota: string | null; por_nome: string | null; em: string; herdada?: boolean }
export interface SuspensoCalculo { contrato: string; cliente: string | null; itens: number; validado: boolean; resultado: ResultadoValidacao | null }
export interface GatilhoAnalise { cnpj: string; ordem: number; motivo: string | null; gatilho: string; detalhe: string }

export const getEtapasCancelamento = async () => (await cli()).select<EtapaCancelamento>('fat_cancelamento_etapas', { eq: { ativo: true }, order: [['ordem', 'asc']] })
export const getValidacoes = async (competencia: string) => (await cli()).rpc<ValidacaoContrato[]>('fn_fat_validacoes', { p_competencia: competencia })
export const getSuspensos = async (competencia: string) => (await cli()).rpc<SuspensoCalculo[]>('fn_fat_suspensos', { p_competencia: competencia })
export const validarContrato = async (competencia: string, contrato: string, decisao: 'fatura' | 'nao_fatura', emCancelamento: boolean, etapa: string | null, nota: string | null) =>
  (await cli()).rpc<{ resultado: ResultadoValidacao; etapa: string | null; retencao: boolean }>('fat_contrato_validar', { p_competencia: competencia, p_contrato: contrato, p_decisao: decisao, p_em_cancelamento: emCancelamento, p_etapa: etapa, p_nota: nota })
export const limparValidacao = async (competencia: string, contrato: string) => (await cli()).rpc<void>('fat_contrato_validar_limpar', { p_competencia: competencia, p_contrato: contrato })
export const getGuiaConferencia = async (contrato: string) => (await cli()).rpc<string | null>('fn_fat_conferir_guia', { p_contrato: contrato })
export const salvarGuiaConferencia = async (contrato: string, texto: string) => (await cli()).rpc<void>('fat_conferir_guia_salvar', { p_contrato: contrato, p_texto: texto })
export const definirAjusteContrato = async (competencia: string, contrato: string, valor: number | null, motivo: string | null) => (await cli()).rpc<void>('fat_definir_ajuste_contrato', { p_competencia: competencia, p_contrato: contrato, p_valor: valor, p_motivo: motivo })
export interface GuiaServico { codigo_produto: string; como_conferir: string }
export const getGuiasServico = async (contrato: string) => (await cli()).rpc<GuiaServico[]>('fn_fat_conferir_guias_servico', { p_contrato: contrato })
export const salvarGuiaServico = async (contrato: string, codigo: string, texto: string) => (await cli()).rpc<void>('fat_conferir_guia_servico_salvar', { p_contrato: contrato, p_codigo_produto: codigo, p_texto: texto })
export const definirAjusteServico = async (competencia: string, contrato: string, codigo: string, valor: number | null) => (await cli()).rpc<void>('fat_definir_ajuste_servico', { p_competencia: competencia, p_contrato: contrato, p_codigo_produto: codigo, p_valor: valor, p_motivo: null })
export interface AjusteServico { codigo_produto: string; valor: number; motivo: string | null }
export const getAjustesServico = async (competencia: string, contrato: string) => (await cli()).rpc<AjusteServico[]>('fn_fat_ajustes_servico', { p_competencia: competencia, p_contrato: contrato })
export const getGatilhosAnalise = async (competencia: string) => (await cli()).rpc<GatilhoAnalise[]>('fn_analise_gatilhos', { p_competencia: competencia })

export const useEtapasCancelamento = () => useQuery({ queryKey: ['fat', 'etapas-cancelamento'], queryFn: getEtapasCancelamento, staleTime: 5 * 60_000 })
export const useValidacoes = (competencia: string) => useQuery({ queryKey: ['fat', 'validacoes', competencia], queryFn: () => getValidacoes(competencia), staleTime: STALE })
export const useSuspensos = (competencia: string) => useQuery({ queryKey: ['fat', 'suspensos', competencia], queryFn: () => getSuspensos(competencia), staleTime: STALE })
export const useGuiaConferencia = (contrato: string | null) => useQuery({ queryKey: ['fat', 'guia-conferencia', contrato], queryFn: () => getGuiaConferencia(contrato as string), enabled: !!contrato, staleTime: STALE })
export const useGuiasServico = (contrato: string | null) => useQuery({ queryKey: ['fat', 'guias-servico', contrato], queryFn: () => getGuiasServico(contrato as string), enabled: !!contrato, staleTime: STALE })
export const useAjustesServico = (competencia: string, contrato: string | null) => useQuery({ queryKey: ['fat', 'ajustes-servico', competencia, contrato], queryFn: () => getAjustesServico(competencia, contrato as string), enabled: !!contrato, staleTime: STALE })
export const useGatilhosAnalise = (competencia: string) => useQuery({ queryKey: ['analise-fat', 'gatilhos', competencia], queryFn: () => getGatilhosAnalise(competencia), staleTime: STALE })
