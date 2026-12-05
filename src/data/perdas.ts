// Perdas reconhecidas e PDD (provisão para devedores duvidosos): tipos, acesso a dados e hooks.
// Os cálculos (nova provisão, baixas, saldo, perdas por fonte) vivem no banco (migration 0012).
import { useQuery } from '@tanstack/react-query'
import { getClient } from './client'

export interface PerdaLinha {
  nota_fiscal: string | null
  cliente: string | null
  cnpj: string | null
  numero_contrato: string | null
  vencimento: string | null
  valor: number
  mes_baixa: string | null
  origem: 'planilha' | 'cartorio' | 'omie' | 'manual'
  no_cartorio: boolean
  carta_anuencia: boolean
  protestado_sustado: 'protestado' | 'sustado' | null
  enviado_assessoria: boolean
  lancamento_id: number | null
  descricao: string | null
}

export interface PerdaMes { mes: string | null; qtd: number; valor: number }

export interface PddMensal {
  mes: string
  qtd_nova: number
  nova: number
  baixa_pago: number
  /** Recebimento parcial: reduz o saldo, mas o título NÃO é considerado pago. */
  baixa_parcial: number
  baixa_perda: number
  /** Ajuste manual do mês (pode ser negativo). */
  ajuste: number
  resultado: number
  saldo: number
  /** Quantos lançamentos manuais há no mês (PDD e perdas). */
  qtd_manual: number
}

export interface PddTitulo {
  nota_fiscal: string | null
  cnpj: string
  cliente: string
  numero_contrato: string | null
  vencimento: string
  cruza: string
  base: number
  valor_a_receber: number
  dias_hoje: number
  situacao_pdd: 'aberto' | 'parcial' | 'pago' | 'perda'
  ultimo_recebimento: string | null
  perda_mes: string | null
  recuperacao_judicial: boolean
  em_cartorio: boolean
}

/** Título que já entrou na PDD e ainda não foi lançado como perda: fila do encaminhamento em massa. */
export interface PddAEncaminhar {
  nota_fiscal: string
  cnpj: string
  cliente: string
  numero_contrato: string | null
  vencimento: string
  cruza: string
  dias_hoje: number
  valor_a_receber: number
  base: number
  situacao_pdd: 'aberto' | 'parcial'
  recuperacao_judicial: boolean
  em_cartorio: boolean
  protestado: boolean
  enviado_assessoria: boolean
}
export interface ResultadoPerdasPdd { lancadas: number; valor: number; mes: string; ignoradas: Array<{ nota_fiscal: string; motivo: string }> }

export interface PddResumo { qtd_180: number; valor_180: number; qtd_entram_30: number; valor_entram_30: number; dias_pdd: number }

export interface PrevisaoMes {
  indicador: 'mes' | 'total' | '30_180'
  atual: number
  projecao: number
  otimista: number
  pessimista: number
  meta: number
  dias_restantes: number
  base_meses: number
  taxa_atraso: number
  recuperacao_dia: number
  entrantes: number
}

export type TipoPdd = 'provisao' | 'baixa_pago' | 'ajuste'
export interface PerdaManual { id: number; mes_baixa: string; valor: number; descricao: string; nota_fiscal: string | null; cliente: string | null; created_at: string }
export interface PddLancamento { id: number; mes: string; tipo: TipoPdd; valor: number; descricao: string; created_at: string }

export const getPerdasManuais = async () => (await getClient()).select<PerdaManual>('perdas_manuais', { order: [['mes_baixa', 'desc'], ['id', 'desc']] })
export const getPddLancamentos = async () => (await getClient()).select<PddLancamento>('pdd_lancamentos', { order: [['mes', 'desc'], ['id', 'desc']] })
export const criarPerdaManual = async (v: { mes_baixa: string; valor: number; descricao: string; nota_fiscal: string | null; cliente: string | null }) => (await getClient()).insert('perdas_manuais', v)
export const criarPddLancamento = async (v: { mes: string; tipo: TipoPdd; valor: number; descricao: string }) => (await getClient()).insert('pdd_lancamentos', v)
export const excluirPerdaManual = async (id: number) => (await getClient()).remove('perdas_manuais', { id })
export const excluirPddLancamento = async (id: number) => (await getClient()).remove('pdd_lancamentos', { id })

export const getPddAEncaminhar = async () => (await getClient()).select<PddAEncaminhar>('vw_pdd_a_encaminhar', { order: [['dias_hoje', 'desc'], ['valor_a_receber', 'desc']] })
export const lancarPerdasPdd = async (notas: string[], mes: string) => (await getClient()).rpc<ResultadoPerdasPdd>('lancar_perdas_pdd', { p_notas: notas, p_mes: mes })

export const getPrevisaoMes = async () => (await getClient()).rpc<PrevisaoMes[]>('fn_previsao_mes', {})
export const getPerdas = async () => (await getClient()).select<PerdaLinha>('vw_perdas', { order: [['mes_baixa', 'desc'], ['valor', 'desc']] })
export const getPerdasMes = async () => (await getClient()).select<PerdaMes>('vw_perdas_mes')
export const getPddMensal = async () => (await getClient()).rpc<PddMensal[]>('fn_pdd_mensal', {})
export const getPddTitulos = async (mes: string) => (await getClient()).rpc<PddTitulo[]>('fn_pdd_titulos', { p_mes: mes })
export async function getPddResumo() {
  const [r] = await (await getClient()).select<PddResumo>('vw_pdd_resumo')
  return r
}

const STALE = 30_000
export const usePerdas = () => useQuery({ queryKey: ['perdas'], queryFn: getPerdas, staleTime: STALE })
export const usePerdasMes = () => useQuery({ queryKey: ['perdas-mes'], queryFn: getPerdasMes, staleTime: STALE })
export const usePddMensal = () => useQuery({ queryKey: ['pdd-mensal'], queryFn: getPddMensal, staleTime: STALE })
export const usePddTitulos = (mes: string | null) => useQuery({ queryKey: ['pdd-titulos', mes], queryFn: () => getPddTitulos(mes as string), enabled: !!mes, staleTime: STALE })
export const usePerdasManuais = () => useQuery({ queryKey: ['perdas-manuais'], queryFn: getPerdasManuais, staleTime: STALE })
export const usePddLancamentos = () => useQuery({ queryKey: ['pdd-lancamentos'], queryFn: getPddLancamentos, staleTime: STALE })
export const usePddAEncaminhar = () => useQuery({ queryKey: ['pdd-a-encaminhar'], queryFn: getPddAEncaminhar, staleTime: STALE })
export const usePrevisaoMes = () => useQuery({ queryKey: ['previsao-mes'], queryFn: getPrevisaoMes, staleTime: STALE })
export const usePddResumo = () => useQuery({ queryKey: ['pdd-resumo'], queryFn: getPddResumo, staleTime: STALE })
