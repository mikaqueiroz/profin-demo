// Ficha única da empresa (migration 0149): cobrança, risco, performance, churn, descontos, perdas e os contratos com as datas de renovação e de reajuste.
import { useQuery } from '@tanstack/react-query'
import { getClient } from './client'

export interface ContratoDaEmpresa {
  numero: string; situacao: 'Ativo' | 'Suspenso' | 'Cancelado'; valor_mensal: number | null; vigencia_inicial: string | null; vigencia_final: string | null; origem: string | null; fidelidade_meses: number | null
  indice: string | null; modelo_renovacao: string | null; tipo_pagamento: string | null; isento_renovacao: boolean
  prazo_inicial_fim: string | null; em_prazo_inicial: boolean | null; proxima_renovacao: string | null; dias_renovacao: number | null
  proximo_reajuste: string | null; dias_reajuste: number | null; ultimo_reajuste: string | null; servicos_ativos: number
}
export interface CobrancaEmpresa {
  qtd_vencidos: number; valor_vencido: number; total_atualizado: number; maior_atraso: number | null; vencimento_mais_antigo: string | null
  qtd_cartorio: number; qtd_assessoria: number; recuperacao_judicial: boolean; qtd_abertos: number; valor_aberto: number
  etapa_nome: string | null; acao_sugerida: string | null; dias_na_etapa: number | null; score: number | null; faixa_risco: string | null
  ultimo_contato: string | null; dias_sem_contato: number | null; status_trabalho: string | null; responsavel_nome: string | null
  proximo_contato: string | null; promessa_data: string | null; promessa_valor: number | null; bloqueio_previsto: boolean | null
}
export interface ConcessaoDaEmpresa { id: number; contrato: string | null; tipo: string; pct: number; desconto_mes: number; mes_inicio: string; mes_fim: string; qtd_parcelas: number; situacao: string; modulos: string | null; motivo: string | null }
export interface EmpresaUnificada {
  cnpj: string; contratos: ContratoDaEmpresa[]; mrr: number
  cobranca: CobrancaEmpresa | null
  score: { score: number; faixa: string; motivo: string | null; faturas_atraso: number; faturas_pagas: number; taxa_atraso: number | null } | null
  performance: { hs: number | null; risco_financeiro: string | null; ciclo_vida: string | null; motivo: string | null; responsavel: string | null; acao_recomendada: string | null; acao_praticada: boolean; risco_churn: string | null } | null
  churn: { previsao_mes: string | null; observacao: string | null; churn_data: string | null; retencao_em: string | null; confirmado_em: string | null } | null
  concessoes: ConcessaoDaEmpresa[]
  perdas: { qtd: number; valor: number; ultima_baixa: string | null }
}

export const getEmpresaUnificada = async (cnpj: string) => (await getClient()).rpc<EmpresaUnificada>('fn_empresa_unificada', { p_cnpj: cnpj })
export const useEmpresaUnificada = (cnpj: string | null) => useQuery({ queryKey: ['empresa', 'unificada', cnpj], queryFn: () => getEmpresaUnificada(cnpj as string), enabled: !!cnpj, staleTime: 30_000 })
