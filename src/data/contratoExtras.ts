// Contratos assinados (migrations 0129–0131): aditivos e distratos, implantação, indicação de condutor, multa de fidelidade e aviso de reajuste fora do índice. As regras vivem no banco.
import { useQuery } from '@tanstack/react-query'
import { getClient } from './client'

const cli = () => getClient()
const STALE = 30_000

// ── Aditivos e distratos ──
export type TipoAditivo = 'inclusao' | 'distrato' | 'reajuste' | 'outro'
export const TIPO_ADITIVO: Record<TipoAditivo, string> = { inclusao: 'Inclusão de módulos', distrato: 'Distrato de aditivo', reajuste: 'Reajuste', outro: 'Outro termo' }
export interface Aditivo {
  id: number; contrato: string; tipo: TipoAditivo; assinado_em: string | null; competencia_inicio: string | null; servicos: string | null; valor_mensal: number | null
  documento: string | null; aditivo_ref: number | null; compensado_em: string | null; observacao: string | null; created_at: string
}
export interface AditivoCredito {
  aditivo_id: number; contrato: string; competencia_inicio: string; servicos: string | null; valor_mensal: number | null; meses_faturados: number; valor_a_compensar: number; compensado_em: string | null
  notas: Array<{ nota_fiscal: string | null; emissao: string | null; vencimento: string | null; valor: number; situacao: string }>
}
export const getAditivos = async (contrato: string) => (await cli()).select<Aditivo>('contrato_aditivos', { eq: { contrato }, order: [['id', 'desc']] })
export const getAditivosCreditos = async (contrato: string) => (await cli()).rpc<AditivoCredito[]>('fn_aditivos_creditos', { p_contrato: contrato })
export const salvarAditivo = async (p: Record<string, unknown>) => (await cli()).rpc<number>('contrato_aditivo_salvar', { p })
export const excluirAditivo = async (id: number) => (await cli()).rpc<void>('contrato_aditivo_excluir', { p_id: id })
export const compensarAditivo = async (id: number, desfazer = false) => (await cli()).rpc<void>('contrato_aditivo_compensar', { p_id: id, p_desfazer: desfazer })
export const useAditivos = (contrato: string | null) => useQuery({ queryKey: ['contratos', 'aditivos', contrato], queryFn: () => getAditivos(contrato as string), enabled: !!contrato, staleTime: STALE })
export const useAditivosCreditos = (contrato: string | null) => useQuery({ queryKey: ['contratos', 'aditivos-creditos', contrato], queryFn: () => getAditivosCreditos(contrato as string), enabled: !!contrato, staleTime: STALE })

// ── Implantação (cobrança única) ──
export type StatusImplantacao = 'sem_titulo' | 'a_vencer' | 'atrasado' | 'pago' | 'cancelado'
export const STATUS_IMPLANTACAO: Record<StatusImplantacao, { rotulo: string; tom: 'neutral' | 'warn' | 'danger' | 'ok' }> = {
  sem_titulo: { rotulo: 'Sem título no Omie', tom: 'warn' }, a_vencer: { rotulo: 'A vencer', tom: 'neutral' }, atrasado: { rotulo: 'Atrasada', tom: 'danger' }, pago: { rotulo: 'Paga', tom: 'ok' }, cancelado: { rotulo: 'Cancelada', tom: 'neutral' },
}
export type TipoImplantacao = 'Início do contrato' | 'Módulo novo' | 'Outro'
export type SituacaoImplantacao = 'a_faturar' | 'faturada' | 'cancelada'
export const SITUACAO_IMPLANTACAO: Record<SituacaoImplantacao, { rotulo: string; tom: 'warn' | 'ok' | 'neutral' }> = { a_faturar: { rotulo: 'A faturar por OS', tom: 'warn' }, faturada: { rotulo: 'Faturada (OS)', tom: 'ok' }, cancelada: { rotulo: 'Cancelada', tom: 'neutral' } }
export interface Implantacao {
  id: number; contrato: string; tipo: TipoImplantacao; modulo: string | null; valor: number; unidades: number | null; vencimento: string | null; nota_fiscal: string | null; observacao: string | null; origem: 'contrato' | 'aditivo'
  faturar_em: string | null; valido_ate: string | null; situacao: SituacaoImplantacao; os_numero: string | null; faturada_em: string | null; motivo_cancelamento: string | null
  titulo_nf: string | null; titulo_vencimento: string | null; titulo_situacao: string | null; status: StatusImplantacao; dias_atraso: number | null; atrasada: boolean; expirada: boolean
}
export interface ImplantacaoMes { id: number; contrato: string; cliente: string | null; cnpj: string; tipo: TipoImplantacao; modulo: string | null; valor: number; faturar_em: string; valido_ate: string | null; situacao: SituacaoImplantacao; os_numero: string | null; faturada_em: string | null; observacao: string | null; atrasada: boolean; expirada: boolean }
export const getImplantacoesDoMes = async (competencia: string) => (await cli()).rpc<ImplantacaoMes[]>('fn_implantacoes_do_mes', { p_competencia: competencia })
export const useImplantacoesDoMes = (competencia: string, ativo = true) => useQuery({ queryKey: ['contratos', 'implantacoes-mes', competencia], queryFn: () => getImplantacoesDoMes(competencia), enabled: ativo, staleTime: 10_000 })
export const faturarImplantacao = async (id: number, os: string, data: string | null) => (await cli()).rpc<void>('contrato_implantacao_faturar', { p_id: id, p_os: os, p_data: data })
export const reabrirImplantacao = async (id: number) => (await cli()).rpc<void>('contrato_implantacao_reabrir', { p_id: id })
export const cancelarImplantacao = async (id: number, motivo: string) => (await cli()).rpc<void>('contrato_implantacao_cancelar', { p_id: id, p_motivo: motivo })
export const getImplantacoes = async (contrato: string) => (await cli()).rpc<Implantacao[]>('fn_implantacoes', { p_contrato: contrato })
export const salvarImplantacao = async (p: Record<string, unknown>) => (await cli()).rpc<number>('contrato_implantacao_salvar', { p })
export const excluirImplantacao = async (id: number) => (await cli()).rpc<void>('contrato_implantacao_excluir', { p_id: id })
export const useImplantacoes = (contrato: string | null) => useQuery({ queryKey: ['contratos', 'implantacoes', contrato], queryFn: () => getImplantacoes(contrato as string), enabled: !!contrato, staleTime: STALE })

// ── Indicação de condutor (valor variável, por contrato) ──
export const FICI_PADRAO = 25
export const CNH_PADRAO = 5.9
export interface CondutorContrato { contrato: string; fici_valor: number; cnh_valor: number }
export interface IndicacaoMes { competencia: string; fici_qtd: number; cnh_qtd: number; fici_valor: number; cnh_valor: number; total: number }
export const getCondutor = async (contrato: string) => (await cli()).select<CondutorContrato>('contrato_condutor', { eq: { contrato } })
export const getIndicacoes = async (contrato: string) => (await cli()).rpc<IndicacaoMes[]>('fn_indicacoes_contrato', { p_contrato: contrato })
export const salvarCondutor = async (contrato: string, fici: number, cnh: number) => (await cli()).rpc<void>('contrato_condutor_salvar', { p_contrato: contrato, p_fici: fici, p_cnh: cnh })
export const registrarIndicacoes = async (contrato: string, competencia: string, fici: number, cnh: number) =>
  (await cli()).rpc<void>('contrato_indicacoes_registrar', { p_contrato: contrato, p_competencia: competencia, p_fici: fici, p_cnh: cnh })
export const useCondutor = (contrato: string | null) => useQuery({ queryKey: ['contratos', 'condutor', contrato], queryFn: () => getCondutor(contrato as string), enabled: !!contrato, staleTime: STALE })
export const useIndicacoes = (contrato: string | null) => useQuery({ queryKey: ['contratos', 'indicacoes', contrato], queryFn: () => getIndicacoes(contrato as string), enabled: !!contrato, staleTime: STALE })

// ── Multa de fidelidade (rescisão imotivada) ──
export interface MultaFidelidade { periodo_inicio: string; periodo_fim: string; mensalidades_faltantes: number; valor_mensal: number; percentual: number; multa: number }
export const getMultaFidelidade = async (contrato: string, data?: string) => (await cli()).rpc<MultaFidelidade | null>('fn_multa_fidelidade', { p_contrato: contrato, p_data: data ?? null })
export const useMultaFidelidade = (contrato: string | null) => useQuery({ queryKey: ['contratos', 'multa-fidelidade', contrato], queryFn: () => getMultaFidelidade(contrato as string), enabled: !!contrato, staleTime: STALE })

// ── Reajuste fora do índice: aviso com 30 dias de antecedência ──
export interface ReajusteManual {
  numero_contrato: string; cliente: string | null; competencia: string; vigencia: string; valor_antigo: number; valor_novo_manual: number; reajuste: number
  dias_para_vigencia: number; avisar_ate: string; aviso_feito: boolean; situacao: 'avisado' | 'prazo_vencido' | 'avisar'
}
export const getReajustesManuais = async () => (await cli()).select<ReajusteManual>('vw_renovacao_reajuste_manual', { order: [['vigencia', 'asc']] })
export const useReajustesManuais = () => useQuery({ queryKey: ['renovacao', 'reajuste-manual'], queryFn: getReajustesManuais, staleTime: STALE })
