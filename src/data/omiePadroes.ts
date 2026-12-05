// Datas do contrato (renovação e reajuste) e dados do Omie (padrão da Prometa + exceções por contrato e por serviço), migration 0146. As contas vivem no banco.
import { useQuery } from '@tanstack/react-query'
import { getClient } from './client'
import type { ExtrasOmie } from '@/lib/omieContratosXlsx'
import type { ValoresOmie } from '@/lib/omieCampos'

const cli = () => getClient()
const STALE = 15_000

export interface DatasContrato {
  numero: string; prazo_inicial_fim: string | null; em_prazo_inicial: boolean; proxima_renovacao: string | null; dias_renovacao: number | null; avisar_ate: string | null
  proximo_reajuste: string | null; dias_reajuste: number | null; reajuste_base: string | null; ultimo_reajuste: string | null
  prazo_inicial_meses: number; renovacao_meses: number; reajuste_meses: number; aviso_dias: number
}
export interface CamposDatas { prazo_inicial_meses: number | null; renovacao_meses: number | null; reajuste_meses: number | null; reajuste_base: string | null; ultimo_reajuste_em: string | null; aviso_dias: number | null }

export const getDatasContratos = async (numeros: string[] | null) => (await cli()).rpc<DatasContrato[]>('fn_contratos_datas', { p_numeros: numeros })
export const useDatasContrato = (numero: string | null) => useQuery({ queryKey: ['contratos', 'datas', numero], queryFn: async () => (await getDatasContratos([numero as string]))[0] ?? null, enabled: !!numero, staleTime: STALE })
export const salvarDatasContrato = async (numero: string, p: Partial<CamposDatas>) => (await cli()).rpc<void>('contrato_datas_salvar', { p_numero: numero, p })

export const getPadroesOmie = async (): Promise<ValoresOmie> => (await (await cli()).select<{ id: number; valores: ValoresOmie }>('omie_padroes', { eq: { id: 1 } }))[0]?.valores ?? {}
export const usePadroesOmie = () => useQuery({ queryKey: ['omie', 'padroes'], queryFn: getPadroesOmie, staleTime: STALE })
export const salvarPadroesOmie = async (p: ValoresOmie) => (await cli()).rpc<ValoresOmie>('omie_padroes_salvar', { p })
export const getPadroesServico = async (): Promise<Record<string, ValoresOmie>> => Object.fromEntries((await (await cli()).select<{ codigo_produto: string; extra: ValoresOmie }>('omie_padroes_servico', { order: [['codigo_produto', 'asc']] })).map((x) => [x.codigo_produto, x.extra]))
export const usePadroesServico = () => useQuery({ queryKey: ['omie', 'padroes-servico'], queryFn: getPadroesServico, staleTime: STALE })
export const salvarPadraoServico = async (codigo: string, p: ValoresOmie) => (await cli()).rpc<ValoresOmie>('omie_padrao_servico_salvar', { p_codigo_produto: codigo, p })
export const salvarOmieContrato = async (numero: string, p: ValoresOmie) => (await cli()).rpc<ValoresOmie>('contrato_omie_salvar', { p_numero: numero, p })
export const salvarOmieServico = async (contrato: string, codigo: string, p: ValoresOmie) => (await cli()).rpc<ValoresOmie>('contrato_servico_omie_salvar', { p_contrato: contrato, p_codigo_produto: codigo, p })

/** As exceções cadastradas dos contratos e dos seus serviços (para a planilha do Omie). */
export async function getExtrasOmie(numeros: string[]): Promise<ExtrasOmie> {
  const c = await cli(); const porContrato: Record<string, ValoresOmie> = {}; const porServico: Record<string, ValoresOmie> = {}
  for (let i = 0; i < numeros.length; i += 200) {
    const lote = numeros.slice(i, i + 200)
    for (const k of await c.select<{ numero: string; omie_extra: ValoresOmie | null }>('contratos', { in: { numero: lote } })) if (k.omie_extra && Object.keys(k.omie_extra).length) porContrato[k.numero] = k.omie_extra
    for (const s of await c.select<{ contrato: string; codigo_produto: string; extra: ValoresOmie | null }>('contrato_servico_omie', { in: { contrato: lote } })) if (s.extra && Object.keys(s.extra).length) porServico[`${s.contrato}|${s.codigo_produto}`] = s.extra
  }
  return { padroes: await getPadroesOmie(), porContrato, porServico, porSrv: await getPadroesServico() }
}
/** Implantação (cobrança única) cadastrada nos contratos: entra na planilha do Omie como o serviço SRV00010, com os dados fiscais próprios. */
export const getImplantacoesContratos = async (numeros: string[]) => {
  const c = await cli(); const out: Array<{ numero: string; implantacao_valor: number }> = []
  for (let i = 0; i < numeros.length; i += 200) for (const k of await c.select<{ numero: string; implantacao_valor: number | null }>('contratos', { in: { numero: numeros.slice(i, i + 200) } })) if (k.implantacao_valor && Number(k.implantacao_valor) > 0) out.push({ numero: k.numero, implantacao_valor: Number(k.implantacao_valor) })
  return out
}
export const useOmieContrato = (numero: string | null) => useQuery({
  queryKey: ['contratos', 'omie-extra', numero],
  queryFn: async () => (await (await cli()).select<{ numero: string; omie_extra: ValoresOmie | null }>('contratos', { eq: { numero: numero as string } }))[0]?.omie_extra ?? {},
  enabled: !!numero, staleTime: STALE,
})
export const useOmieServico = (contrato: string | null, codigo: string | null) => useQuery({
  queryKey: ['contratos', 'omie-extra-servico', contrato, codigo],
  queryFn: async () => (await (await cli()).select<{ extra: ValoresOmie | null }>('contrato_servico_omie', { eq: { contrato: contrato as string, codigo_produto: codigo as string } }))[0]?.extra ?? {},
  enabled: !!contrato && !!codigo, staleTime: STALE,
})
