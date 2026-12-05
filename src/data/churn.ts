// Acompanhamento manual de churn por inadimplência e relatório semanal registrado (migration 0014).
import { useQuery } from '@tanstack/react-query'
import { getClient } from './client'

export interface RelatorioChurn { id: number; texto: string; created_at: string }

export async function salvarChurnCaso(a: { cnpj: string; previsaoMes: string | null; idCliente: string; observacao: string; bloqueioEm: string | null }) {
  return (await getClient()).rpc<void>('salvar_churn_caso', {
    p_cnpj: a.cnpj, p_previsao_mes: a.previsaoMes, p_id_cliente: a.idCliente || null, p_observacao: a.observacao || null, p_bloqueio_em: a.bloqueioEm,
  })
}

export async function confirmarChurn(cnpj: string, obs: string, data: string) {
  return (await getClient()).rpc<void>('confirmar_churn', { p_cnpj: cnpj, p_obs: obs, p_data: data })
}

export async function ajustarDataChurn(cnpj: string, data: string) {
  return (await getClient()).rpc<void>('ajustar_data_churn', { p_cnpj: cnpj, p_data: data })
}

export async function definirRetencao(cnpj: string, emRetencao: boolean, desde: string | null) {
  return (await getClient()).rpc<void>('definir_retencao', { p_cnpj: cnpj, p_em_retencao: emRetencao, p_desde: emRetencao ? desde : null })
}

export async function desfazerChurn(cnpj: string, motivo: string) {
  return (await getClient()).rpc<void>('desfazer_churn', { p_cnpj: cnpj, p_motivo: motivo })
}

export async function registrarRelatorioChurn(texto: string) {
  return (await getClient()).rpc<number>('registrar_relatorio_churn', { p_texto: texto })
}

export async function getRelatoriosChurn() {
  return (await getClient()).select<RelatorioChurn>('churn_relatorios', { order: [['created_at', 'desc']], limit: 30 })
}

export const useRelatoriosChurn = () => useQuery({ queryKey: ['churn-relatorios'], queryFn: getRelatoriosChurn, staleTime: 10_000 })
