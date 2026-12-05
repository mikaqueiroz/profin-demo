// Assessoria de cobrança (migration 0040): relatório importado + posição de cada processo na régua. As regras vivem no banco.
import { useQuery } from '@tanstack/react-query'
import { getClient } from './client'
import type { AssessoriaImport } from '@/lib/assessoriaXlsx'

export type AlertaAssessoria = 'saiu_do_relatorio' | 'devolvido_em_aberto' | 'quitado_no_sistema' | 'sem_vinculo' | 'sem_marcacao'
export type SituacaoGeral = 'ativo' | 'quitado' | 'devolvido' | 'saiu_do_relatorio'
export type SituacaoTitulo = 'ativo' | 'recuperado' | 'devolvido' | 'saiu'

export interface AssessoriaProcesso {
  carteira: string
  processo: string
  cnpj: string
  cliente: string
  cidade: string | null
  estado: string | null
  cliente_cadastrado: boolean
  qtd_titulos: number
  valor: number
  repasse: number
  saldo: number
  qtd_ativos: number
  qtd_recuperados: number
  qtd_devolvidos: number
  qtd_saiu: number
  valor_ativo: number
  saldo_ativo: number
  valor_devolvido: number
  saldo_devolvido: number
  valor_saiu: number
  situacao_geral: SituacaoGeral
  dt_encerrado: string | null
  motivo_devolucao: string | null
  situacao_processo: string | null
  dt_cadastro_processo: string | null
  no_relatorio: boolean
  saiu_em: string | null
  primeira_vez: string
  visto_em: string
  vencimento_mais_antigo: string | null
  maior_atraso: number | null
  qtd_quitado_sistema: number
  qtd_sem_vinculo: number
  valor_aberto_sistema: number
  marcado_sistema: boolean
  dias_na_assessoria: number | null
  pct_recuperado: number | null
  etapa_id: string | null
  etapa_nome: string | null
  etapa_cor: string | null
  etapa_acao: string | null
  etapa_ordem: number | null
  proxima_etapa_nome: string | null
  proxima_etapa_dias: number | null
  dias_para_proxima_etapa: number | null
  marcos: string[] | null
  alerta: AlertaAssessoria | null
}

export interface AssessoriaTitulo {
  id: number
  carteira: string
  processo: string
  cnpj: string
  titulo: string
  parcela: string
  vencimento: string | null
  dt_cadastro: string | null
  valor: number
  repasse: number
  saldo: number
  situacao_processo: string | null
  dt_encerrado: string | null
  motivo_devolucao: string | null
  situacao_titulo: SituacaoTitulo
  no_relatorio: boolean
  saiu_em: string | null
  situacao_sistema: 'sem_vinculo' | 'em_aberto' | 'quitado'
  sistema_valor_aberto: number | null
  dias_atraso: number | null
}

export interface AssessoriaAusente { cnpj: string; cliente: string; qtd_titulos: number; valor: number; maior_atraso: number; notas: string[] | null }

export interface AssessoriaResumo {
  /** Processos ativos: o que está hoje com a assessoria. */
  processos: number
  clientes: number
  titulos: number
  valor: number
  saldo: number
  /** Histórico completo (ativos, quitados e devolvidos). */
  hist_processos: number
  hist_titulos: number
  hist_valor: number
  hist_repasse: number
  pct_recuperado: number | null
  quitados_processos: number
  quitados_valor: number
  quitados_repasse: number
  devolvidos_processos: number
  devolvidos_titulos: number
  devolvidos_valor: number
  devolvidos_saldo: number
  /** Valor ainda em aberto no sistema dos títulos devolvidos (a cobrança voltou para a Prometa). */
  devolvidos_aberto_sistema: number
  devolvidos_com_aberto: number
  saiu_processos: number
  saiu_valor: number
  por_motivo: Array<{ motivo: string; tipo: 'recuperado' | 'devolvido'; titulos: number; processos: number; valor: number; repasse: number; saldo: number }>
  por_situacao: Array<{ situacao: string; processos: number; saldo: number }>
  por_etapa: Array<{ etapa_id: string; etapa: string; cor: string; dias_min: number; dias_max: number | null; processos: number; saldo: number }>
  por_carteira: Array<{ carteira: string; processos: number; saldo: number; ultimo_relatorio: string }>
  serie: Array<{ carteira: string; data_ref: string; processos: number; valor: number; repasse: number; saldo: number }>
  ausentes: number
  ausentes_valor: number
}

export const ALERTA_ROTULO: Record<AlertaAssessoria, { rotulo: string; dica: string; tom: 'ok' | 'warn' | 'danger' | 'brand' | 'neutral' }> = {
  saiu_do_relatorio: { rotulo: 'Saiu do relatório', dica: 'O processo não veio no último relatório da assessoria: pago, devolvido ou encerrado', tom: 'neutral' },
  devolvido_em_aberto: { rotulo: 'Devolvido, em aberto', dica: 'A assessoria devolveu o processo e ainda há saldo em aberto no sistema: a cobrança voltou para a Prometa, siga a régua (notificação, judicial ou perda)', tom: 'danger' },
  quitado_no_sistema: { rotulo: 'Quitado no sistema', dica: 'Todos os títulos estão pagos no Omie, mas ainda constam com saldo na assessoria: confira o repasse e a baixa', tom: 'warn' },
  sem_vinculo: { rotulo: 'Sem título no sistema', dica: 'Nenhum título do processo foi encontrado nos títulos importados do Omie (por CNPJ e nota fiscal)', tom: 'danger' },
  sem_marcacao: { rotulo: 'Sem marca no cartório', dica: 'O título está na assessoria, mas não está marcado como “enviado à assessoria” no cartório do sistema', tom: 'brand' },
}

export const getAssessoriaProcessos = async () => (await getClient()).select<AssessoriaProcesso>('vw_assessoria_processos', { order: [['saldo', 'desc']] })
export const getAssessoriaTitulos = async () => (await getClient()).select<AssessoriaTitulo>('vw_assessoria_titulos', { order: [['vencimento', 'asc']] })
export const getAssessoriaAusentes = async () => (await getClient()).select<AssessoriaAusente>('vw_assessoria_ausentes', { order: [['valor', 'desc']] })
export const getAssessoriaResumo = async () => (await getClient()).rpc<AssessoriaResumo>('fn_assessoria_resumo', {})
export const importarAssessoria = async (linhas: AssessoriaImport[], dataRef: string, arquivo: string) =>
  (await getClient()).rpc<{ linhas: number; novos: number; saidas: number; data_ref: string }>('importar_assessoria', { p_linhas: linhas, p_data_ref: dataRef, p_arquivo: arquivo })

const STALE = 30_000
export const useAssessoriaProcessos = () => useQuery({ queryKey: ['assessoria-processos'], queryFn: getAssessoriaProcessos, staleTime: STALE })
export const useAssessoriaTitulos = () => useQuery({ queryKey: ['assessoria-titulos'], queryFn: getAssessoriaTitulos, staleTime: STALE })
export const useAssessoriaAusentes = () => useQuery({ queryKey: ['assessoria-ausentes'], queryFn: getAssessoriaAusentes, staleTime: STALE })
export const useAssessoriaResumo = () => useQuery({ queryKey: ['assessoria-resumo'], queryFn: getAssessoriaResumo, staleTime: STALE })
