// Controle de versão do banco, tempo do cálculo e integridade dos vínculos (migration 0117). As regras vivem no banco.
import { useQuery } from '@tanstack/react-query'
import { getClient } from './client'

/** Maior migration que este site conhece (definido no build a partir de supabase/migrations). */
export const VERSAO_ESPERADA: number = typeof __VERSAO_BANCO__ === 'number' ? __VERSAO_BANCO__ : 0

/** Todas as migrations (a partir da 0117) que este site espera; o aviso compara com as registradas no banco e acha também as que ficaram para trás no meio. */
export const MIGRACOES_ESPERADAS: Array<[number, string]> = typeof __MIGRACOES__ !== 'undefined' ? __MIGRACOES__ : []
/** Migrations esperadas que o banco não registrou (pura: testável). */
export const versoesFaltantes = (esperadas: Array<[number, string]>, registradas: Iterable<number>): Array<[number, string]> => { const r = new Set(registradas); return esperadas.filter(([n]) => !r.has(n)) }

export interface IntegridadeTeste { codigo: string; titulo: string; gravidade: 'erro' | 'alerta' | 'info'; qtd: number; exemplos: Array<Record<string, unknown>> }
export interface CalculoLog { competencia: string; em: string; duracao_ms: number; linhas: number | null; contratos_travados: number | null }

const cli = () => getClient()
/** Versão registrada no banco; 0 quando o banco ainda não tem o controle (a função não existe). */
export const getVersaoBanco = async (): Promise<number> => { try { return Number(await (await cli()).rpc<number>('fn_versao_banco', {})) || 0 } catch { return 0 } }
export const getVersoesRegistradas = async (): Promise<number[]> => { try { return (await (await cli()).select<{ versao: number }>('schema_versao', { columns: 'versao' })).map((x) => Number(x.versao)) } catch { return [] } }
export const getIntegridade = async () => (await cli()).rpc<IntegridadeTeste[]>('fn_integridade_vinculos', {})
export const getCalculoLog = async (limite = 12) => (await cli()).rpc<CalculoLog[]>('fn_calculo_log', { p_limite: limite })

export const useVersaoBanco = () => useQuery({ queryKey: ['versao-banco'], queryFn: getVersaoBanco, staleTime: 5 * 60_000 })
export const useVersoesFaltantes = () => useQuery({ queryKey: ['versoes-faltantes'], queryFn: async () => { const reg = await getVersoesRegistradas(); return reg.length ? versoesFaltantes(MIGRACOES_ESPERADAS, reg) : [] }, staleTime: 5 * 60_000 })
export const useIntegridade = () => useQuery({ queryKey: ['integridade'], queryFn: getIntegridade, staleTime: 30_000 })
export const useCalculoLog = (limite = 12) => useQuery({ queryKey: ['fat', 'calculo-log', limite], queryFn: () => getCalculoLog(limite), staleTime: 30_000 })
