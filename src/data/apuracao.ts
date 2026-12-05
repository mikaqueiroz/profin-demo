// Apuração de impostos do mês (migration 0135): ISS, ICMS/DIFAL, PIS e COFINS. As regras vivem no banco (fn_apuracao_impostos); aqui só os tipos, a leitura e os ajustes.
import { useQuery } from '@tanstack/react-query'
import { getClient } from './client'

const cli = () => getClient()
const STALE = 15_000

export type SituacaoEntrada = 'cancelada' | 'sem_efeito' | 'sem_uf' | 'dentro_sc' | 'nao_cobrado' | 'difal'
export type TratamentoNota = 'difal' | 'nao_cobrado' | 'sem_efeito'

export interface EntradaApuracao {
  numero: string; serie: string | null; data_emissao: string | null; situacao: string | null; cnpj: string | null; cliente: string | null; valor: number; categorias: string | null; natureza: string | null
  valor_icms: number; valor_pis: number; valor_cofins: number
  uf: string | null; uf_origem: 'nota' | 'arquivo' | 'fornecedor' | null; sit: SituacaoEntrada
  aliquota_interestadual: number; aliquota_ajustada: boolean; tratamento_ajustado: TratamentoNota | null; observacao: string | null; motivo_regra: string | null
  icms_interestadual: number; base_interna: number; icms_interno: number; difal: number; difal_se_cobrado: number
}
export interface SaidaComImposto { numero: string; serie: string | null; cliente: string | null; natureza: string | null; valor: number; icms: number; pis: number; cofins: number }
export interface Apuracao {
  competencia: string; prazo_contabix: string
  base_servicos: number; iss: number; iss_nfse: number; prefeitura_total: number | null; prefeitura_validado: boolean
  nfse_qtd: number; nfse_canceladas: number; nfse_canceladas_valor: number; multas_emitidas: number
  pis_c_debito: number; cofins_c_debito: number; ret_pis_c: number; ret_cofins_c: number; pis_c_guia: number; cofins_c_guia: number
  saidas_venda_valor: number; icms_debito: number; pis_venda: number; cofins_venda: number
  multas_recebidas_bruto: number; multas_recebidas_qtd: number; multas_pis: number; multas_cofins: number
  fin_juros_multas: number; fin_rendimentos: number; fin_descontos: number; fin_pis: number; fin_cofins: number
  pis_nc_debito: number; cofins_nc_debito: number; credito_pis: number; credito_cofins: number; credito_origem: 'entradas' | 'digitado'; credito_pis_digitado: number | null; credito_cofins_digitado: number | null
  pis_nc_guia: number; cofins_nc_guia: number; pis_nc_saldo_credor: number; cofins_nc_saldo_credor: number
  difal: number; icms_guia: number; total_guias: number
  contabix: { iss: number | null; icms: number | null; pis_c: number | null; cofins_c: number | null; pis_nc: number | null; cofins_nc: number | null }
  ret_pis_cumulativo: number | null; ret_cofins_cumulativo: number | null
  entradas_qtd: number; entradas_sem_uf: number; entradas_sem_uf_valor: number; nao_cobrado_informatica_valor: number; nao_cobrado_informatica_difal: number
  entradas: EntradaApuracao[]; saidas_fora_de_venda_com_imposto: SaidaComImposto[]
  remessas_comodato: number; perdas_qtd: number; perdas_valor: number; valores_faltando: string[]
}
export interface RegraDifal { categoria: string; motivo: string }

export const getApuracao = async (competencia: string) => (await cli()).rpc<Apuracao>('fn_apuracao_impostos', { p_competencia: competencia })
export const getRegrasDifal = async () => (await cli()).select<RegraDifal>('fc_difal_regra', { order: [['categoria', 'asc']] })

export const definirUfFornecedor = async (cnpj: string, uf: string | null) => (await cli()).rpc<void>('fc_fornecedor_uf_definir', { p_cnpj: cnpj, p_uf: uf })
export const definirAjusteNota = async (competencia: string, numero: string, serie: string | null, p: { aliquota_interestadual: number | null; tratamento: TratamentoNota | null; uf: string | null; observacao: string | null }) =>
  (await cli()).rpc<void>('fc_difal_nota_definir', { p_competencia: competencia, p_numero: numero, p_serie: serie ?? '', p })
export const salvarRegraDifal = async (categoria: string, motivo: string) => (await cli()).rpc<void>('fc_difal_regra_salvar', { p_categoria: categoria, p_motivo: motivo })
export const removerRegraDifal = async (categoria: string) => (await cli()).rpc<void>('fc_difal_regra_remover', { p_categoria: categoria })

export const useApuracao = (competencia: string) => useQuery({ queryKey: ['fc', 'apuracao', competencia], queryFn: () => getApuracao(competencia), staleTime: STALE })
export const useRegrasDifal = () => useQuery({ queryKey: ['fc', 'regras-difal'], queryFn: getRegrasDifal, staleTime: STALE })
