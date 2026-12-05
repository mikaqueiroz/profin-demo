// Cadastro da empresa no layout do Omie (migration 0142): leitura e gravação dos campos do modelo de clientes. As validações vivem no banco (cliente_salvar).
import { useQuery } from '@tanstack/react-query'
import { getClient } from './client'
import type { ClienteOmie } from '@/lib/omieClientesXlsx'

const cli = () => getClient()

export type Empresa = ClienteOmie
export interface PendenciaEmpresa { cnpj: string; razao_social: string; nome_fantasia: string | null; faltando: string[]; longos: string[]; contratos: number; dispensada: boolean; dispensa_motivo: string | null }
export const MOTIVOS_DISPENSA = ['Sem contrato', 'Uso interno', 'Cliente encerrado', 'Outro'] as const

export const getEmpresa = async (cnpj: string) => (await (await cli()).select<Empresa>('clientes', { eq: { cnpj } }))[0] ?? null
export const getEmpresas = async (cnpjs: string[]) => {
  const c = await cli(); const out: Empresa[] = []
  for (let i = 0; i < cnpjs.length; i += 200) out.push(...await c.select<Empresa>('clientes', { in: { cnpj: cnpjs.slice(i, i + 200) } }))
  return out
}
export const salvarEmpresa = async (cnpj: string, campos: Record<string, unknown>) => (await cli()).rpc<void>('cliente_salvar', { p_cnpj: cnpj, p: campos })
export const dispensarCadastroEmpresa = async (cnpj: string, motivo: string) => (await cli()).rpc<void>('cliente_cadastro_dispensar', { p_cnpj: cnpj, p_motivo: motivo })
export const retomarCadastroEmpresa = async (cnpj: string) => (await cli()).rpc<void>('cliente_cadastro_retomar', { p_cnpj: cnpj })
export const dispensarEmpresasSemContrato = async () => (await cli()).rpc<number>('clientes_cadastro_dispensar_sem_contrato', {})
export const getPendenciasEmpresas = async () => (await cli()).rpc<PendenciaEmpresa[]>('fn_empresas_omie_pendencias', {})

export interface ResultadoCadastro {
  aplicado: boolean; linhas: number; empresas_encontradas: number; sem_cadastro_no_profin: number; empresas_a_atualizar: number; ja_preenchidas: number; campos_preenchidos: number
  por_campo: Record<string, number>; recusados: Array<{ cnpj: string; empresa: string | null; campo: string; valor: unknown; motivo: string }>
}
export const cnpjsDasEmpresas = async () => (await (await cli()).select<{ cnpj: string }>('clientes', { order: [['cnpj', 'asc']] })).map((c) => c.cnpj)
export const importarCadastroEmpresas = async (linhas: unknown[], sobrescrever: boolean, aplicar: boolean) =>
  (await cli()).rpc<ResultadoCadastro>('clientes_omie_importar', { p_linhas: linhas, p_sobrescrever: sobrescrever, p_aplicar: aplicar })
/** Soma os resultados dos lotes da importação. */
export function somaCadastro(rs: ResultadoCadastro[]): ResultadoCadastro {
  const z: ResultadoCadastro = { aplicado: rs[0]?.aplicado ?? false, linhas: 0, empresas_encontradas: 0, sem_cadastro_no_profin: 0, empresas_a_atualizar: 0, ja_preenchidas: 0, campos_preenchidos: 0, por_campo: {}, recusados: [] }
  for (const r of rs) {
    z.linhas += r.linhas; z.empresas_encontradas += r.empresas_encontradas; z.sem_cadastro_no_profin += r.sem_cadastro_no_profin; z.empresas_a_atualizar += r.empresas_a_atualizar; z.ja_preenchidas += r.ja_preenchidas; z.campos_preenchidos += r.campos_preenchidos
    for (const [k, n] of Object.entries(r.por_campo)) z.por_campo[k] = (z.por_campo[k] ?? 0) + n
    z.recusados.push(...r.recusados)
  }
  return z
}

export const useEmpresa = (cnpj: string | null) => useQuery({ queryKey: ['empresa', cnpj], queryFn: () => getEmpresa(cnpj as string), enabled: !!cnpj, staleTime: 15_000 })
export const usePendenciasEmpresas = () => useQuery({ queryKey: ['empresa', 'pendencias'], queryFn: getPendenciasEmpresas, staleTime: 30_000 })

/** O que o Omie exige para entrar na importação de clientes e a empresa ainda não tem. */
export function faltaParaOmie(c: Empresa | null | undefined): string[] {
  if (!c) return []
  return [!c.endereco?.trim() && 'Endereço', !c.numero?.trim() && 'Número', !c.bairro?.trim() && 'Bairro', !c.cidade?.trim() && 'Cidade', !c.estado && 'Estado', !c.cep && 'CEP', !c.email?.trim() && 'E-mail'].filter(Boolean) as string[]
}
