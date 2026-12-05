// Concessões de desconto / isenção (0010) e risco de churn por inadimplência: tipos, acesso a dados e hooks.
// As regras (alçada, reincidência, cálculos, fase de churn) vivem no banco; aqui só se lê e se chama.
import { useQuery } from '@tanstack/react-query'
import { getClient } from './client'
import type { ClienteResumo, Contrato, StatusTrabalho } from './types'

// ── Tipos ───────────────────────────────────────────────────────────────────
export type BlocoConcessao = 'A' | 'B' | 'C'
export type AlcadaConcessao = 'cx' | 'financeiro' | 'dupla'
export type OrigemConcessao = 'CX' | 'Comercial' | 'Marketing' | 'Outro'
export type SituacaoConcessao = 'aguardando_financeiro' | 'aguardando_diretoria' | 'aprovada' | 'finalizada' | 'recusada' | 'cancelada'
export type PendenciaConcessao = 'aprovar_financeiro' | 'aprovar_diretoria' | 'finalizar' | 'dar_ciente' | 'reavaliar'
export type NivelAprovador = 'financeiro' | 'diretoria'
export type ResultadoReavaliacao = 'fidelidade' | 'encerrar' | 'novo_desconto'

export interface Concessao {
  id: number
  cnpj: string | null
  cliente: string
  cliente_nome: string
  contrato: string | null
  bloco: BlocoConcessao | null
  motivo: string | null
  origem: OrigemConcessao
  solicitante: string | null
  pct: number
  qtd_parcelas: number
  mes_concedido: string
  mes_inicio: string
  mes_fim: string
  modulos: string | null
  valor_original: number
  mrr_cliente: number | null
  fidelidade: boolean
  fidelidade_meses: number | null
  fidelidade_minima: number | null
  cobertura_combinada: boolean
  contexto: string | null
  alcada: AlcadaConcessao | null
  motivos_alcada: string[]
  situacao: SituacaoConcessao
  aprovado_em: string | null
  financeiro_em: string | null
  diretoria_em: string | null
  decisao_obs: string | null
  finalizada_em: string | null
  finalizacao_obs: string | null
  finalizacao_ciente_em: string | null
  reavaliacao: ResultadoReavaliacao | null
  reavaliacao_obs: string | null
  reavaliacao_em: string | null
  observacao: string | null
  importado: boolean
  created_at: string
  tipo: 'Desconto' | 'Isenção total'
  desconto_mes: number
  total_concedido: number
  total_original: number
  vigencia: 'Futuro' | 'Ativo' | 'Encerrado'
  reincidencias: number
  pendencia_tipo: PendenciaConcessao | null
}

export interface AlcadaResultado {
  alcada: AlcadaConcessao
  motivos: string[]
  fidelidade_minima: number | null
  exige_aditivo: boolean
  exige_cobertura: boolean
}

export interface ConcessaoMensal {
  mes: string | null          // nulo = total do período
  contratos: number
  desconto_concedido: number
  valor_original: number
  pct_medio: number
  periodo_medio: number
  mrr_retido: number
  arr_retido: number
  pct_efetivo: number | null
}

export type FaseChurn = 'observacao' | 'risco' | 'reversao' | 'retencao' | 'avaliar' | 'confirmado'

export interface ChurnRisco {
  cnpj: string
  situacao_contrato: string | null
  mes_ref: string
  nf_origem: string | null
  faturamentos: number
  limite: number
  fase: FaseChurn
  acima_limite: boolean
  status_trabalho: StatusTrabalho
  /** Mês da suspensão previsto pela regra; `previsao_mes` é o valor em uso (o ajuste manual, se houver). */
  previsao_sugerida: string | null
  previsao_mes: string | null
  previsao_manual: boolean
  mes_churn_contabil: string | null
  prazo_bloqueio: string | null
  id_cliente: string | null
  observacao: string | null
  bloqueio_antecipado_em: string | null
  confirmado_em: string | null
  confirmacao_obs: string | null
  /** Data em que o churn foi feito (informada na confirmação; pode ser retroativa). */
  churn_data: string | null
  /** Pediu cancelamento e está com o time de Retenção (marcação manual). */
  em_retencao: boolean
  retencao_desde: string | null
}

export type ClienteLista = Pick<ClienteResumo, 'cnpj' | 'nome' | 'razao_social' | 'mrr' | 'carteira' | 'situacao_contrato'>

export interface NovaConcessao {
  contrato: string; bloco: BlocoConcessao; motivo: string; origem: string; solicitante: string
  pct: number; parcelas: number; mesInicio: string; modulos: string; valorOriginal: number
  fidelidade: boolean; fidelidadeMeses: number | null; cobertura: boolean; contexto: string
}

// ── Leituras ────────────────────────────────────────────────────────────────
export async function getConcessoes() {
  return (await getClient()).select<Concessao>('vw_concessoes', { order: [['mes_inicio', 'desc'], ['id', 'desc']] })
}

export async function getConcessoesMensal(de: string, ate: string, origem: string | null) {
  return (await getClient()).rpc<ConcessaoMensal[]>('fn_concessoes_mensal', { p_de: de, p_ate: ate, p_origem: origem })
}

export async function getClientesLista() {
  return (await getClient()).select<ClienteLista>('vw_clientes_resumo',
    { columns: 'cnpj,nome,razao_social,mrr,carteira,situacao_contrato', order: [['nome', 'asc']] })
}

/** Contratos importados do Omie (a única fonte aceita para uma concessão). O nome do cliente vem do cadastro. */
export async function getContratosLista() {
  return (await getClient()).select<Pick<Contrato, 'numero' | 'cnpj' | 'situacao' | 'valor_mensal'>>('contratos',
    { columns: 'numero,cnpj,situacao,valor_mensal', order: [['numero', 'asc']] })
}

export async function getChurnRisco() {
  return (await getClient()).select<ChurnRisco>('vw_churn_risco')
}

/** Enquadramento (quem pode aprovar) calculado no banco; a tela só exibe. */
export async function simularAlcada(a: { bloco: string; mrr: number; pct: number; parcelas: number; fidelidadeMeses: number | null; reincidencias: number }) {
  const [r] = await (await getClient()).rpc<AlcadaResultado[]>('fn_concessao_alcada', {
    p_bloco: a.bloco, p_mrr: a.mrr, p_pct: a.pct, p_parcelas: a.parcelas, p_fidelidade_meses: a.fidelidadeMeses, p_reincidencias: a.reincidencias,
  })
  return r
}

export async function contarReincidencias(cnpj: string, mesInicio: string) {
  return (await getClient()).rpc<number>('fn_concessao_reincidencias', { p_cnpj: cnpj, p_mes_inicio: mesInicio })
}

// ── Ações (funções do banco, com checagem de papel) ─────────────────────────
export async function registrarConcessao(n: NovaConcessao) {
  return (await getClient()).rpc<number>('registrar_concessao', {
    p_contrato: n.contrato, p_bloco: n.bloco, p_motivo: n.motivo, p_origem: n.origem, p_solicitante: n.solicitante,
    p_pct: n.pct, p_parcelas: n.parcelas, p_mes_inicio: n.mesInicio, p_modulos: n.modulos, p_valor_original: n.valorOriginal,
    p_fidelidade: n.fidelidade, p_fidelidade_meses: n.fidelidade ? n.fidelidadeMeses : null, p_cobertura: n.cobertura, p_contexto: n.contexto || null,
  })
}

export async function decidirConcessao(id: number, aprovar: boolean, obs: string | null) {
  return (await getClient()).rpc<string>('decidir_concessao', { p_id: id, p_aprovar: aprovar, p_obs: obs })
}

export async function finalizarConcessao(id: number, obs: string | null) {
  return (await getClient()).rpc<void>('finalizar_concessao', { p_id: id, p_obs: obs })
}

export async function darCienteConcessao(id: number) {
  return (await getClient()).rpc<void>('dar_ciente_concessao', { p_id: id })
}

export async function definirAprovadorConcessao(user: string, nivel: NivelAprovador | '') {
  return (await getClient()).rpc<void>('definir_aprovador_concessao', { p_user: user, p_nivel: nivel })
}

export async function getAprovadores() {
  return (await getClient()).select<{ user_id: string; nivel: NivelAprovador }>('concessao_aprovadores')
}

export async function reavaliarConcessao(id: number, resultado: ResultadoReavaliacao, obs: string) {
  return (await getClient()).rpc<void>('reavaliar_concessao', { p_id: id, p_resultado: resultado, p_obs: obs })
}

export async function cancelarConcessao(id: number, motivo: string) {
  return (await getClient()).rpc<void>('cancelar_concessao', { p_id: id, p_motivo: motivo })
}

// ── Hooks ───────────────────────────────────────────────────────────────────
const STALE = 30_000

export const useConcessoes = () => useQuery({ queryKey: ['concessoes'], queryFn: getConcessoes, staleTime: STALE })
export const useConcessoesMensal = (de: string, ate: string, origem: string) =>
  useQuery({ queryKey: ['concessoes-mensal', de, ate, origem], queryFn: () => getConcessoesMensal(de, ate, origem || null), staleTime: STALE })
export const useClientesLista = () => useQuery({ queryKey: ['clientes-lista'], queryFn: getClientesLista, staleTime: 300_000 })
export const useContratosLista = () => useQuery({ queryKey: ['contratos-lista'], queryFn: getContratosLista, staleTime: 300_000 })
export const useAprovadores = () => useQuery({ queryKey: ['aprovadores'], queryFn: getAprovadores, staleTime: STALE })
export const useChurnRisco = () => useQuery({ queryKey: ['churn-risco'], queryFn: getChurnRisco, staleTime: STALE })
