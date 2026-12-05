// Indicadores do fechamento mensal gerados pelo sistema (migration 0020). Todo o cálculo está no banco; aqui só a leitura.
import { useQuery } from '@tanstack/react-query'
import { getClient } from './client'

export type FonteFechamento = 'fechado' | 'fechado_sem_detalhe' | 'parcial' | 'reconstruido'

export interface FechamentoInd {
  competencia: string
  data_corte: string
  fonte: FonteFechamento
  previsao_recebimento: number
  recebidos_total: number
  pct_recebimento: number | null
  recebimento_atraso: number
  pct_recebimento_atraso: number | null
  atraso_faixas: Array<{ faixa: string; valor: number }>
  perdas: number
  juros_multa_recebidos: number
  saldo_inadimplencia_acumulado: number
  saldo_inadimplencia_mes: number
  saldo_30_180: number
  qtd_titulos_vencidos: number
  ticket_medio: number | null
  pct_inadimplencia_mes: number | null
  taxa_inadimplencia: number | null
  taxa_inadimplencia_sem_rj: number | null
  recuperacao_judicial_total: number
  recuperacao_inadimplencia: number
  desconto_concedido: number
  /** Títulos que vencem no mês com nota REN0000 ou com previsão de recebimento em outro mês. */
  renegociacao: number
  renegociacao_ren: number
  renegociacao_prorrogados: number
  /** true até a primeira importação com a coluna “Previsão de Recebimento”: a renegociação ainda está incompleta. */
  renegociacao_sem_previsao: boolean
  /** Nulo enquanto não houver nenhum cancelamento registrado. */
  nfs_canceladas: number | null
  contratos: { ativos: number; suspensos: number; cancelados: number } | null
}

/** Uma coluna da matriz do fechamento (formato da planilha). */
export interface FechamentoMatrizMes extends FechamentoInd {
  /** Soma da previsão de recebimento dos últimos 12 meses (a linha “Recebidos Acumulado” da planilha). */
  previsao_12m: number | null
  pct_anual: number | null
  /** Parte do recebimento em atraso que veio com mais de 30 dias. */
  pct_acima_30: number | null
  /** Metas dos percentuais (frações: 0,065 = 6,5%) e a margem do amarelo (fração da meta). */
  metas: { anual: number; mensal: number; taxa: number; margem: number }
  /** Cor de cada percentual frente à meta do indicador: calculada no banco. */
  semaforo: Partial<Record<'pct_anual' | 'pct_inadimplencia_mes' | 'taxa_inadimplencia' | 'taxa_inadimplencia_sem_rj', 'verde' | 'amarelo' | 'vermelho' | null>>
  indices: Partial<Record<'IGP-M' | 'IPCA' | 'INPC' | 'IPC', number>>
  renovacao: { elegiveis: number; renovados: number; taxa: number; valor_original: number; valor_novo: number; reajuste: number; meta: number; linha_meta: number | null } | null
  /** Contratos suspensos/cancelados que venceriam no mês (não serão renovados): quantidade, valor mensal e reajuste perdido. */
  perda_ganho: { qtd: number; valor_mensal: number; ganho: number; sem_taxa: number } | null
}

export const getFechamentoMatriz = async (ate: string, meses = 20) => (await getClient()).rpc<FechamentoMatrizMes[]>('fn_fechamento_matriz', { p_ate: ate, p_meses: meses })
export const useFechamentoMatriz = (ate: string, meses = 20) =>
  useQuery({ queryKey: ['fechamento-matriz', ate, meses], queryFn: () => getFechamentoMatriz(ate, meses), staleTime: 30_000 })

export const getFechamentoSerie = async (ate: string, meses = 12) => (await getClient()).rpc<FechamentoInd[]>('fn_fechamento_serie', { p_ate: ate, p_meses: meses })

export const useFechamentoSerie = (ate: string, meses = 12) =>
  useQuery({ queryKey: ['fechamento-serie', ate, meses], queryFn: () => getFechamentoSerie(ate, meses), staleTime: 30_000 })

// ── Base de inadimplência, segmentação, reversão e cancelamentos de NF (migration 0022) ──
export interface BaseInadimplenciaLinha {
  numero_contrato: string | null
  situacao_contrato: string | null
  cnpj: string | null
  cliente: string
  data_contrato: string | null
  quarter: string | null
  carteira: string | null
  meses_assinatura: number | null
  valor_vencido: number
  qtd_vencidos: number
  qtd_faturado_aberto: number | null
  qtd_faturado_total: number | null
  media_atraso_dias: number | null
  motivo: string | null
  fonte: 'fechado' | 'planilha' | 'parcial'
}

export interface Segmentacao {
  competencia: string
  quarters: Array<{ quarter: string; bronze: number; silver: number; gold: number; diamond: number; total: number }>
  total: { bronze: number; silver: number; gold: number; diamond: number; total: number }
}

export interface ReversaoMes {
  competencia: string
  recebimento_atraso: number
  media_atraso_dias: number | null
  qtd_recebimentos_atraso: number
  motivos: Array<{ motivo: string; qtd: number; pct: number }>
}

export interface NfCancelamento {
  id: number
  data_emissao: string
  numero_nf: string
  numero_contrato: string | null
  cnpj: string | null
  cliente: string | null
  valor_total: number
  justificativa: string
  origem: string
}

/** Nota cancelada no Contas a Receber (a partir de 2026) que ainda não tem registro com justificativa. */
export interface NfPendente {
  numero_nf: string
  data_emissao: string
  numero_contrato: string | null
  cnpj: string | null
  cliente: string | null
  valor_total: number
  titulos: number
}
export const getNfPendentes = async () => (await getClient()).select<NfPendente>('vw_nf_cancelamentos_pendentes', { order: [['data_emissao', 'desc']] })
export const sincronizarNfCancelamentos = async () => (await getClient()).rpc<{ registradas: number; justificativas_atualizadas: number }>('sincronizar_nf_cancelamentos_omie', {})

export const getBaseInadimplencia = async (competencia: string) => (await getClient()).rpc<BaseInadimplenciaLinha[]>('fn_base_inadimplencia', { p_competencia: competencia })
/** Corrige o motivo de uma linha da base: no mês em andamento grava à mão; no mês fechado corrige a foto. Motivo vazio limpa. */
export const definirMotivoBase = async (i: { competencia: string; cnpj: string; numero_contrato: string | null; motivo: string | null }) =>
  (await getClient()).rpc<number>('base_inadimplencia_motivo_definir', { p_competencia: i.competencia, p_cnpj: i.cnpj, p_numero_contrato: i.numero_contrato, p_motivo: i.motivo })
export interface PerdaPossivelDuplicada { id: number; descricao: string; valor: number; motivo: string }
/** Lançamentos manuais de perda sem NF com o mesmo valor de uma perda que o sistema já tem no mês (possível contagem em dobro). */
export const getPerdasPossiveisDuplicadas = async (competencia: string) => (await getClient()).rpc<PerdaPossivelDuplicada[]>('fn_perdas_possiveis_duplicadas', { p_mes: competencia })
export const usePerdasPossiveisDuplicadas = (competencia: string) => useQuery({ queryKey: ['perdas-duplicadas', competencia], queryFn: () => getPerdasPossiveisDuplicadas(competencia), staleTime: STALE, enabled: !!competencia })

export interface AtualizacaoFechamento { competencia: string; antes: Record<string, number | null>; depois: Record<string, number | null> }
/** Administrador: atualiza num mês já fechado só os indicadores corrigidos (perdas, RJ, taxa sem RJ, recuperação e NFs canceladas). */
export const refazerFechamento = async (competencia: string) => (await getClient()).rpc<AtualizacaoFechamento>('fn_fechamento_refazer', { p_competencia: competencia })
export const getSegmentacao = async (competencia: string) => (await getClient()).rpc<Segmentacao>('fn_segmentacao_inadimplencia', { p_competencia: competencia })
export const getReversaoSerie = async (ate: string, meses = 12) => (await getClient()).rpc<ReversaoMes[]>('fn_reversao_serie', { p_ate: ate, p_meses: meses })
export const getNfCancelamentos = async () => (await getClient()).select<NfCancelamento>('nf_cancelamentos', { order: [['data_emissao', 'desc'], ['id', 'desc']] })
export const criarNfCancelamento = async (v: Omit<NfCancelamento, 'id' | 'origem'>) => (await getClient()).insert('nf_cancelamentos', v)
export const excluirNfCancelamento = async (id: number) => (await getClient()).remove('nf_cancelamentos', { id })

const STALE = 30_000
export const useBaseInadimplencia = (competencia: string) => useQuery({ queryKey: ['fech-base', competencia], queryFn: () => getBaseInadimplencia(competencia), staleTime: STALE })
export const useSegmentacao = (competencia: string) => useQuery({ queryKey: ['fech-seg', competencia], queryFn: () => getSegmentacao(competencia), staleTime: STALE })
export const useReversaoSerie = (ate: string, meses = 12) => useQuery({ queryKey: ['fech-rev', ate, meses], queryFn: () => getReversaoSerie(ate, meses), staleTime: STALE })
export const useNfPendentes = () => useQuery({ queryKey: ['nf-pendentes'], queryFn: getNfPendentes, staleTime: STALE })
export const useNfCancelamentos = () => useQuery({ queryKey: ['nf-canc'], queryFn: getNfCancelamentos, staleTime: STALE })
