// Contratos anuais (migration 0048): contratos faturados a cada 12 (ou 6) meses com franquia de placas e placa adicional. As regras vivem no banco.
import { useQuery } from '@tanstack/react-query'
import { getClient } from './client'
import type { AnuaisCondicaoImport, AnuaisContratoImport, AnuaisFaturadoImport, AnuaisPlacasImport, AnuaisUnidadeImport } from '@/lib/anuaisXlsx'

export interface AnualMes {
  contrato: string
  cliente: string | null
  situacao: string
  periodicidade_meses: number
  meses_faturamento: number[] | null
  valor_anuidade: number | null
  cobra_adicional: boolean
  franquia_placas: number | null
  valor_placa_adicional: number | null
  placas_atual: number | null
  meses_com_dado: number
  meses_esperados: number
  adicional_periodo: number | null
  total_calculado: number
  faturado: boolean
  faturado_em: string | null
  valor_faturado: number | null
  nf: string | null
  nota: string | null
  alerta: 'situacao' | 'sem_valor' | 'sem_regra' | 'dados_incompletos' | null
}

export interface AnualSerie {
  competencia: string
  placas: number | null
  unidades: number | null
  fonte: 'Opslog' | 'planilha' | null
  franquia_placas: number | null
  valor_placa_adicional: number | null
  excedente: number | null
  adicional: number | null
}

export interface AnualContrato {
  contrato: string
  cliente: string | null
  cod_empresa: number | null
  situacao: 'Ativo' | 'Suspenso' | 'Cancelado'
  meses_faturamento: number[] | null
  periodicidade_meses: number
  valor_total: number | null
  tipo_faturamento: string | null
  vendedor: string | null
  cobra_adicional: boolean
  compensa_credito: boolean
  observacao: string | null
  origem: 'importacao' | 'profin'
  editado_em: string | null
  /** Competência (1º dia do mês) da renovação que definiu a anuidade atual; vazio quando o valor não veio de uma renovação. */
  valor_renovacao_em: string | null
  proximo_faturamento: string | null
  ultimo_faturamento: string | null
  competencia_placas: string | null
  placas_atual: number | null
  franquia_placas: number | null
  valor_placa_adicional: number | null
  regra_adicional: string | null
  unidades: number
}

export interface AnualUnidade { contrato: string; cod_empresa: number | null; cod_unidade: number; unidade: string | null }
export interface AnualCondicao { contrato: string; vigencia_inicio: string; franquia_placas: number | null; valor_placa_adicional: number | null; regra_adicional: string | null; origem: 'planilha' | 'deduzida' | 'profin' | 'renovacao' }

const cli = () => getClient()
export const MESES_CURTOS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez']

/** Puxa dos contratos e serviços (Omie + cadastro do faturamento) os contratos não mensais, suas unidades e a franquia/placa adicional; não sobrescreve o que foi editado à mão. */
export const sincronizarAnuais = async () => (await cli()).rpc<{ contratos_novos: number; contratos_atualizados: number; unidades: number; condicoes: number }>('anuais_sincronizar', {})
/** Período em andamento de cada contrato anual ativo: placas adicionais agora, adicional acumulado e a previsão do faturamento. */
export interface AnualPrevisao {
  contrato: string; cliente: string | null; proximo_faturamento: string; periodo_inicio: string; meses_total: number; meses_com_dado: number; meses_restantes: number
  franquia: number | null; valor_placa: number | null; placas_atual: number | null; competencia_placas: string | null; placas_adicionais: number | null
  adicional_acumulado: number | null; adicional_previsto: number | null; anuidade: number | null; previsao_total: number
}
export const getAnuaisPrevisao = async () => (await cli()).rpc<AnualPrevisao[]>('fn_anuais_previsao', {})
export const getAnuaisMes = async (competencia: string) => (await cli()).rpc<AnualMes[]>('fn_anuais_mes', { p_competencia: competencia })
export const getAnualSerie = async (contrato: string, competencia: string) => (await cli()).rpc<AnualSerie[]>('fn_anuais_serie', { p_contrato: contrato, p_competencia: competencia })
export const getAnuaisContratos = async () => (await cli()).select<AnualContrato>('vw_anuais_contratos', { order: [['cliente', 'asc'], ['contrato', 'asc']] })
export const getAnualUnidades = async (contrato: string) => (await cli()).select<AnualUnidade>('anuais_unidades', { eq: { contrato }, order: [['cod_unidade', 'asc']] })
export const getAnualCondicoes = async (contrato: string) => (await cli()).select<AnualCondicao>('anuais_condicoes', { eq: { contrato }, order: [['vigencia_inicio', 'desc']] })

export const importarAnuais = async (v: { contratos: AnuaisContratoImport[]; condicoes: AnuaisCondicaoImport[]; unidades: AnuaisUnidadeImport[]; placas: AnuaisPlacasImport[]; faturados: AnuaisFaturadoImport[] }, arquivo: string) =>
  (await cli()).rpc<{ contratos: number; mantidos_por_correcao: number; condicoes: number; unidades: number; placas: number; faturados: number }>('importar_anuais', { p_contratos: v.contratos, p_condicoes: v.condicoes, p_unidades: v.unidades, p_placas: v.placas, p_faturados: v.faturados, p_arquivo: arquivo })
export const salvarAnual = async (contrato: string, campos: Partial<AnualContrato>, condicao: Partial<AnualCondicao> | null, unidades: Array<{ cod_empresa: number | null; cod_unidade: number; unidade: string | null }> | null) =>
  (await cli()).rpc<void>('anuais_salvar_contrato', { p_contrato: contrato, p_campos: campos, p_condicao: condicao, p_unidades: unidades })
/** O contrato deixou de ser anual (passou a mensal): sai de Contratos anuais, fica arquivado e volta a ser calculado como mensal. */
export const removerContratoAnual = async (contrato: string, motivo?: string) =>
  (await cli()).rpc<{ contrato: string; periodicidade_omie: number | null; ainda_anual_no_omie: boolean }>('anuais_remover_contrato', { p_contrato: contrato, p_motivo: motivo ?? null })
export const removerUnidadeAnual = async (contrato: string, codUnidade: number) => (await cli()).rpc<void>('anuais_remover_unidade', { p_contrato: contrato, p_cod_unidade: codUnidade })
export const removerCondicaoAnual = async (contrato: string, vigencia: string) => (await cli()).rpc<void>('anuais_remover_condicao', { p_contrato: contrato, p_vigencia: vigencia })
export const faturarAnual = async (contrato: string, competencia: string, anuidade: number | null, adicional: number | null, nf: string | null, nota: string | null) =>
  (await cli()).rpc<void>('anuais_faturar', { p_contrato: contrato, p_competencia: competencia, p_valor_anuidade: anuidade, p_valor_adicional: adicional, p_nf: nf, p_nota: nota })
export const reabrirAnual = async (contrato: string, competencia: string) => (await cli()).rpc<void>('anuais_reabrir', { p_contrato: contrato, p_competencia: competencia })

const STALE = 30_000
export const useAnuaisMes = (competencia: string) => useQuery({ queryKey: ['anuais', 'mes', competencia], queryFn: () => getAnuaisMes(competencia), staleTime: STALE })
export const useAnualSerie = (contrato: string | null, competencia: string) => useQuery({ queryKey: ['anuais', 'serie', contrato, competencia], queryFn: () => getAnualSerie(contrato as string, competencia), enabled: !!contrato, staleTime: STALE })
export const useAnuaisPrevisao = () => useQuery({ queryKey: ['anuais', 'previsao'], queryFn: getAnuaisPrevisao, staleTime: STALE })
export const useAnuaisContratos = () => useQuery({ queryKey: ['anuais', 'contratos'], queryFn: getAnuaisContratos, staleTime: STALE })
export const useAnualUnidades = (contrato: string | null) => useQuery({ queryKey: ['anuais', 'unidades', contrato], queryFn: () => getAnualUnidades(contrato as string), enabled: !!contrato, staleTime: STALE })
export const useAnualCondicoes = (contrato: string | null) => useQuery({ queryKey: ['anuais', 'condicoes', contrato], queryFn: () => getAnualCondicoes(contrato as string), enabled: !!contrato, staleTime: STALE })
