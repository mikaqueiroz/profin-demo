// Registro dos envios ao Omie (migration 0148): o que foi enviado, quando, por quem e o conteúdo de cada contrato e empresa para enviar só o que mudou.
import { useQuery } from '@tanstack/react-query'
import { getClient } from './client'
import { getLinhasOmie } from './contratosCad'
import { getEmpresas } from './empresas'
import { getExtrasOmie } from './omiePadroes'
import { classificarEnvio, hashesPorChave, type ItemEnvio } from '@/lib/omieEnvio'
import { montarClientesOmie, type ClienteOmie } from '@/lib/omieClientesXlsx'
import { montarModeloOmie, PADROES_OMIE, type LinhaContratoOmie } from '@/lib/omieContratosXlsx'

const cli = () => getClient()
export type TipoEnvio = 'contratos' | 'empresas'
export interface Exportacao { id: number; tipo: TipoEnvio; escopo: 'alterados' | 'todos' | 'baseline'; arquivo: string | null; qtd: number; gerada_em: string; por: string | null; confirmada_em: string | null; confirmada_por: string | null; novos: number; alterados: number }
export interface EstadoEnvio { chave: string; hash: string; enviado_em: string; exportacao_id: number | null }

export const getEstadoEnvio = async (tipo: TipoEnvio, chaves: string[] | null) => {
  const rs = await (await cli()).rpc<EstadoEnvio[]>('fn_omie_estado', { p_tipo: tipo, p_chaves: chaves })
  return new Map(rs.map((r) => [r.chave, r] as const))
}
export const registrarExportacao = async (tipo: TipoEnvio, escopo: 'alterados' | 'todos', arquivo: string, itens: ItemEnvio[], opcoes: Record<string, unknown> = {}) =>
  (await cli()).rpc<number>('omie_exportacao_registrar', { p_tipo: tipo, p_escopo: escopo, p_arquivo: arquivo, p_itens: itens, p_opcoes: opcoes })
export const confirmarExportacao = async (id: number) => (await cli()).rpc<number>('omie_exportacao_confirmar', { p_id: id })
export const descartarExportacao = async (id: number) => (await cli()).rpc<void>('omie_exportacao_descartar', { p_id: id })
export const registrarBaseline = async (tipo: TipoEnvio, itens: Array<{ chave: string; hash: string }>) => (await cli()).rpc<number>('omie_baseline_registrar', { p_tipo: tipo, p_itens: itens })
export const getExportacoes = async (tipo?: TipoEnvio) => (await cli()).rpc<Exportacao[]>('fn_omie_exportacoes', { p_tipo: tipo ?? null, p_limite: 100 })
export const getItensExportacao = async (id: number) => (await cli()).rpc<Array<{ chave: string; situacao: string }>>('fn_omie_exportacao_itens', { p_id: id })
export const useExportacoes = () => useQuery({ queryKey: ['omie', 'exportacoes'], queryFn: () => getExportacoes(), staleTime: 10_000 })

/** As linhas da planilha de contratos de hoje (padrões e exceções do Omie aplicados) e o hash de cada contrato. */
export async function prepararContratos(numeros: string[], dadosProntos?: LinhaContratoOmie[]) {
  const dados = dadosProntos ?? await getLinhasOmie(numeros)
  const extras = await getExtrasOmie([...new Set(dados.map((d) => d.contrato))])
  const r = montarModeloOmie(dados, PADROES_OMIE, extras)
  return { dados, extras, r, hashes: await hashesPorChave(r.chaves, r.linhas) }
}
/** As empresas dos contratos (uma por CNPJ), a planilha de hoje e o hash de cada uma. */
export async function prepararEmpresas(dados: LinhaContratoOmie[]) {
  const cnpjs = [...new Set(dados.map((d) => d.cnpj))]
  const cadastradas = await getEmpresas(cnpjs); const conhecidas = new Set(cadastradas.map((e) => e.cnpj))
  const empresas: ClienteOmie[] = [...cadastradas, ...dados.filter((d) => !conhecidas.has(d.cnpj)).map((d) => ({ cnpj: d.cnpj, razao_social: d.razao_social, nome_fantasia: d.cliente }))]
  const r = montarClientesOmie(empresas)
  return { empresas, r, hashes: await hashesPorChave(r.chaves, r.linhas) }
}
/** O que mudou de cada um desde o último envio confirmado. */
export async function conferirEnvio(tipo: TipoEnvio, hashes: Map<string, string>): Promise<ItemEnvio[]> {
  const estado = await getEstadoEnvio(tipo, [...hashes.keys()])
  return classificarEnvio(hashes, new Map([...estado].map(([k, v]) => [k, v.hash] as const)))
}

export interface StatusEnvio { situacao: 'nunca' | 'enviado' | 'alterado'; enviado_em: string | null }
/** Situação de um contrato frente ao último envio ao Omie (para a ficha). */
export const useStatusEnvioContrato = (numero: string | null) => useQuery({
  queryKey: ['omie', 'status-envio', numero],
  queryFn: async (): Promise<StatusEnvio> => {
    const p = await prepararContratos([numero as string]); const hash = p.hashes.get(numero as string)
    const e = (await getEstadoEnvio('contratos', [numero as string])).get(numero as string)
    return !e ? { situacao: 'nunca', enviado_em: null } : { situacao: hash && hash !== e.hash ? 'alterado' : 'enviado', enviado_em: e.enviado_em }
  },
  enabled: !!numero, staleTime: 30_000,
})
