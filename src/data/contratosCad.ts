// Contratos e serviços (migration 0081): cadastro do contrato sem unidades, lista de todos os contratos e ficha completa. As regras vivem no banco.
import { useQuery } from '@tanstack/react-query'
import { getClient } from './client'
import type { AlertaVinculo, VinculoRevisao } from './faturamentoCalc'
import type { LinhaContratoOmie } from '@/lib/omieContratosXlsx'
import { useMemo } from 'react'

const cli = () => getClient()
const STALE = 30_000

export type SituacaoContrato = 'Ativo' | 'Suspenso' | 'Cancelado'
export type SinalContrato = 'sem_servico' | 'sem_unidade' | 'vigencia_vencida' | 'sem_renovacao' | 'sem_projeto'
export const SINAL_CONTRATO: Record<SinalContrato, { rotulo: string; dica: string }> = {
  sem_servico: { rotulo: 'Sem serviço', dica: 'Contrato ativo sem nenhum serviço cadastrado' },
  sem_unidade: { rotulo: 'Sem unidade', dica: 'Tem serviços, mas nenhuma unidade vinculada (concilie o consolidado do Opslog)' },
  vigencia_vencida: { rotulo: 'Vigência vencida', dica: 'Contrato ativo com a vigência final no passado' },
  sem_renovacao: { rotulo: 'Renovação incompleta', dica: 'Índice ou tipo de renovação não informado' },
  sem_projeto: { rotulo: 'Sem projeto', dica: 'Projeto no Omie não informado' },
}

export interface ContratoLinha {
  numero: string; cnpj: string; cliente: string | null; situacao: SituacaoContrato; vigencia_inicial: string | null; vigencia_final: string | null; valor_mensal: number
  projeto_omie: string | null; indice: string | null; modelo_renovacao: string | null; qtd_servicos: number; qtd_unidades: number; empresas: number[]; valor_calculado: number | null; sinais: SinalContrato[]; fidelidade_meses: number | null; fidelidade_fim: string | null
}

export interface ServicoFicha {
  codigo_produto: string | null; produto: string | null; modo: string | null; origem: 'cadastro' | 'modelo'; itens: number; unidades: number; valor_calculado: number | null
  preco: Record<string, unknown> | null; kits: Array<{ valor: number; qtd: number; isento: boolean }>
}
export interface FichaContrato {
  contrato: { numero: string; cnpj: string; situacao: SituacaoContrato; dia_faturamento: number | null; vigencia_inicial: string | null; vigencia_final: string | null; valor_mensal: number; tipo_faturamento: string | null; periodicidade_meses: number; vendedor: string | null; observacoes: string | null; projeto_omie: string | null; fidelidade_meses: number | null; fidelidade_inicio: string | null; fidelidade_fim: string | null; implantacao_valor: number | null; implantacao_faturar_em: string | null; cobranca_inicio: string | null }
  cliente: { cnpj: string; razao_social: string; nome_fantasia: string | null } | null
  outros_contratos: Array<{ numero: string; situacao: SituacaoContrato; valor_mensal: number; vigencia_final: string | null }>
  renovacao: { perfil: { indice: string | null; tipo_pagamento: string | null; modelo_renovacao: string | null; observacoes: string | null; isento_renovacao?: boolean } | null
    ciclos: Array<{ competencia: string; vigencia_final_original: string; valor_antigo: number; valor_novo_aplicado: number | null; valor_novo_manual: number | null; indice: string | null; taxa_aplicada: number | null; nova_vigencia: string | null }> }
  concessoes: Array<{ id: number; tipo: string | null; pct: number; qtd_parcelas: number; mes_inicio: string; situacao: string; modulos: string | null }>
  anual: { situacao: string; valor_total: number | null; meses_faturamento: number[] | null; periodicidade_meses: number } | null
  servicos: ServicoFicha[]
  unidades: Array<{ cod_empresa: number; empresa: string | null; cod_unidade: number; unidade: string | null; placas: number | null; servicos: number }>
  empresas_omie: Array<{ cod_empresa: number; codigo_omie: string; cnpj: string | null; observacao: string | null }>
  faturamento: { competencia: string | null; calculado: number | null; titulos: Array<{ emissao: string | null; nota_fiscal: string | null; valor: number; situacao: string; vencimento: string }> }
  divergencias: Array<{ tipo: string; gravidade: 'alerta' | 'info'; texto: string }>
  historico_status: Array<{ de: string | null; para: string; origem: 'importacao' | 'manual'; em: string; por_nome: string | null }>
}
export interface BloqueiosExclusao { existe: boolean; titulos: number; linhas: number; concessoes: number; anual: boolean; ciclos: number; itens: number; servicos: number; unidades: number }
export interface ApontamentosContrato {
  competencia: string | null
  excecoes: Array<{ chave?: string; tipo: string; severidade: string; unidade: string | null; detalhe: string; revisada: boolean }>
  vinculos: AlertaVinculo[]
  /** Alertas de vínculo que já têm baixa (justificado ou ignorado). */
  vinculos_revisados?: VinculoRevisao[]
}
/** Baixa de um apontamento dos dados do contrato (justificado ou ignorado, com nota). */
export interface RevisaoApontamento { tipo: string; status: 'justificado' | 'ignorado'; nota: string | null; por_nome: string | null; em: string }

export const getContratos = async () => (await cli()).rpc<ContratoLinha[]>('fn_contratos_lista', {})
export const getFichaContrato = async (numero: string) => (await cli()).rpc<FichaContrato | null>('fn_contrato_ficha', { p_numero: numero })
/** Linha do tempo do contrato: o que o cálculo de faturamento, a renovação e o cadastro mudaram nele (migration 0174). */
export interface AtualizacaoContrato { em: string; tipo: 'servico' | 'unidade' | 'reajuste' | 'renovacao' | 'ajuste'; titulo: string; detalhe: string | null; por: string | null; origem: string | null }
export const getAtualizacoesContrato = async (numero: string) => (await cli()).rpc<AtualizacaoContrato[]>('fn_contrato_atualizacoes', { p_numero: numero })
export const useAtualizacoesContrato = (numero: string | null, ativo: boolean) => useQuery({ queryKey: ['contratos', 'atualizacoes', numero], queryFn: () => getAtualizacoesContrato(numero as string), enabled: !!numero && ativo, staleTime: 15_000 })

export const getApontamentosContrato = async (numero: string) => (await cli()).rpc<ApontamentosContrato>('fn_contrato_apontamentos', { p_numero: numero })

/** Cadastro do contrato sem unidades: dados do Omie, renovação, descontos e serviços com os valores de cobrança. */
export const cadastrarContrato = async (payload: Record<string, unknown>) => (await cli()).rpc<{ numero: string; servicos: number }>('contrato_cadastrar', { p: payload })
export interface ServicoACompletar { contrato: string; codigo_produto: string; produto: string | null; modo: string | null; origem: string; problemas: string[] }
export const getServicosACompletar = async () => (await cli()).rpc<ServicoACompletar[]>('fn_servicos_a_completar', {})
export const useServicosACompletar = () => useQuery({ queryKey: ['contratos', 'servicos-a-completar'], queryFn: getServicosACompletar, staleTime: 30_000 })
/** Contratos suspensos/cancelados que não renovaram (a base da perda de ganho da Renovação), com a justificativa registrada, se houver. */
export interface NaoRenovado { numero: string; cnpj: string; cliente: string | null; situacao: string; vigencia_final: string | null; valor_mensal: number; ganho_perdido: number | null; motivo: string | null; nota: string | null; por_nome: string | null; em: string | null }
export const MOTIVOS_NAO_RENOVADO = ['Cliente encerrou a operação', 'Insatisfação com o serviço', 'Preço ou concorrência', 'Inadimplência', 'Renovado em outro contrato', 'Em negociação', 'Falha de cadastro', 'Outro'] as const
export const getNaoRenovados = async () => (await cli()).rpc<NaoRenovado[]>('fn_nao_renovados', {})
export const useNaoRenovados = () => useQuery({ queryKey: ['contratos', 'nao-renovados'], queryFn: getNaoRenovados, staleTime: 30_000 })
/** Motivo vazio reabre a justificativa; “Outro” exige o detalhe. */
export const justificarNaoRenovado = async (contrato: string, motivo: string | null, nota: string | null) =>
  (await cli()).rpc<void>('contrato_nao_renovado_justificar', { p_contrato: contrato, p_motivo: motivo, p_nota: nota })
export interface ProjetoPlanilha { projeto_omie: string; qtd: number }
export const getProjetosDaPlanilha = async (numero: string) => (await cli()).rpc<ProjetoPlanilha[]>('fn_contrato_projetos_da_planilha', { p_numero: numero })
export const useProjetosDaPlanilha = (numero: string | null) => useQuery({ queryKey: ['contratos', 'projetos-planilha', numero], queryFn: () => getProjetosDaPlanilha(numero as string), enabled: !!numero, staleTime: 30_000 })
export const preencherProjetosPelaPlanilha = async () => (await cli()).rpc<{ aplicados: number; ambiguos: Array<{ contrato: string; projetos: string[] }>; sem_item_na_planilha: number }>('contratos_projeto_da_planilha', {})
export const atualizarContrato = async (numero: string, campos: Record<string, unknown>) => (await cli()).rpc<{ numero: string }>('contrato_atualizar', { p_numero: numero, p: campos })
export const salvarServicoContrato = async (numero: string, servico: Record<string, unknown>) => (await cli()).rpc<void>('contrato_servico_salvar', { p_contrato: numero, s: servico })
export interface ServicoCancelado { id: number; codigo_produto: string; produto: string | null; cancelado_em: string; motivo: string; observacao: string | null; itens: number; modelo: boolean; criado_em: string; por: string | null; reativado_em: string | null }
export const cancelarServicoContrato = async (numero: string, codigo: string, data: string, motivo: string, observacao: string | null) =>
  (await cli()).rpc<{ id: number; itens: number; modelo: boolean }>('contrato_servico_cancelar', { p_contrato: numero, p_codigo_produto: codigo, p_data: data, p_motivo: motivo, p_obs: observacao })
export const reativarServicoContrato = async (id: number) => (await cli()).rpc<{ itens: number; modelo: boolean }>('contrato_servico_reativar', { p_id: id })
export const getServicosCancelados = async (numero: string) => (await cli()).rpc<ServicoCancelado[]>('fn_contrato_servicos_cancelados', { p_numero: numero })
export const useServicosCancelados = (numero: string | null) => useQuery({ queryKey: ['contratos', 'servicos-cancelados', numero], queryFn: () => getServicosCancelados(numero as string), enabled: !!numero, staleTime: STALE })
export const removerServicoContrato = async (numero: string, codigo: string) => (await cli()).rpc<number>('contrato_servico_remover', { p_contrato: numero, p_codigo_produto: codigo })
export const aplicarServicosContrato = async (numero: string) => (await cli()).rpc<{ itens_criados: number; servicos: number }>('fat_contrato_aplicar_servicos', { p_contrato: numero })

/** Contratos e serviços no formato da planilha de importação do Omie (uma linha por contrato e serviço). */
export const getLinhasOmie = async (numeros: string[]) => (await cli()).rpc<LinhaContratoOmie[]>('fn_contratos_omie_linhas', { p_numeros: numeros, p_situacoes: null })
export const getBloqueiosExclusao = async (numero: string) => (await cli()).rpc<BloqueiosExclusao>('fn_contrato_exclusao_bloqueios', { p_numero: numero })
/** Exclui o contrato (só administrador): a confirmação digitada precisa ser igual ao número. */
export const excluirContrato = async (numero: string, confirmacao: string) => (await cli()).rpc<{ numero: string; itens_apagados: number }>('contrato_excluir', { p_numero: numero, p_confirmacao: confirmacao })
export const useBloqueiosExclusao = (numero: string | null) => useQuery({ queryKey: ['contratos', 'bloqueios', numero], queryFn: () => getBloqueiosExclusao(numero as string), enabled: !!numero, staleTime: 0 })
export const useContratosLista = () => useQuery({ queryKey: ['contratos', 'lista'], queryFn: getContratos, staleTime: STALE })

/** Situação do contrato da nota: pelo NÚMERO do contrato; sem número (ou fora do cadastro), pela situação dos contratos do CLIENTE (CNPJ).
 *  Cliente com vários contratos: Ativo se algum estiver ativo, senão Suspenso se algum estiver suspenso, senão Cancelado. Mesmo dado em todas as telas. */
export interface SituacaoDoContrato { situacao: SituacaoContrato | null; origem: 'contrato' | 'cliente' | null; qtd: number; carregando: boolean }

interface ContratoSituacao { numero: string; cnpj: string; situacao: SituacaoContrato }
/** Só número, CNPJ e situação (leitura leve da tabela, paginada): não usa a função de lista, que calcula valores e sinais de cada contrato. */
const getContratosSituacao = async () => (await cli()).select<ContratoSituacao>('contratos', { columns: 'numero,cnpj,situacao', order: [['numero', 'asc']] })

export function useSituacaoContrato() {
  const q = useQuery({ queryKey: ['contratos', 'situacoes'], queryFn: getContratosSituacao, staleTime: 300_000 })
  return useMemo(() => {
    const porNumero = new Map<string, SituacaoContrato>()
    const porCnpj = new Map<string, SituacaoContrato[]>()
    for (const c of q.data ?? []) { porNumero.set(c.numero, c.situacao); porCnpj.set(c.cnpj, [...(porCnpj.get(c.cnpj) ?? []), c.situacao]) }
    const resumo = (l: SituacaoContrato[]): SituacaoContrato => (l.includes('Ativo') ? 'Ativo' : l.includes('Suspenso') ? 'Suspenso' : 'Cancelado')
    const de = (numero: string | null | undefined, cnpj?: string | null): SituacaoDoContrato => {
      const s = numero ? porNumero.get(numero) : undefined
      if (s) return { situacao: s, origem: 'contrato', qtd: 1, carregando: false }
      const doCliente = cnpj ? porCnpj.get(cnpj) : undefined
      return doCliente?.length ? { situacao: resumo(doCliente), origem: 'cliente', qtd: doCliente.length, carregando: false } : { situacao: null, origem: null, qtd: 0, carregando: q.isLoading }
    }
    return { de, carregando: q.isLoading, erro: q.error }
  }, [q.data, q.isLoading, q.error])
}

export const useFichaContrato = (numero: string | null) => useQuery({ queryKey: ['contratos', 'ficha', numero], queryFn: () => getFichaContrato(numero as string), enabled: !!numero, staleTime: STALE })
export const useApontamentosContrato = (numero: string | null, ativo: boolean) => useQuery({ queryKey: ['contratos', 'apontamentos', numero], queryFn: () => getApontamentosContrato(numero as string), enabled: !!numero && ativo, staleTime: STALE })

// ── Envio ao Omie, itens a validar e carga do relatório “Contratos por Serviço” (migration 0116) ──
export interface ContratoEnvio { numero: string; origem: 'omie' | 'profin'; omie_planilha_em: string | null; validar_servicos: number; validar_cliente: boolean }
export interface ItemValidar { codigo_produto: string | null; motivo: string }
export interface ResultadoCargaOmie {
  aplicado: boolean; linhas: number; cnpjs: number; clientes_novos: number; clientes_existentes: number; contratos_com_servicos: number; servicos_novos: number; servicos_ja_cadastrados: number; kits: number; a_validar: number
  sem_contrato_ativo: Array<{ cnpj: string; cliente: string | null }>
  varios_contratos: Array<{ cnpj: string; cliente: string | null; contratos: string[] }>
  implantacoes: Array<{ cnpj: string; contrato: string; valor: number }>
  sem_base: Array<{ cnpj: string; contrato: string; codigo: string; motivo: string }>
  cnpj_invalido: Array<{ cnpj: string; cliente: string | null }>
}

export const getContratosEnvio = async () => (await cli()).rpc<ContratoEnvio[]>('fn_contratos_omie_envio', {})
export const marcarEnviadoOmie = async (numeros: string[], enviado: boolean) => (await cli()).rpc<number>('contratos_omie_marcar', { p_numeros: numeros, p_enviado: enviado })
export const getValidarContrato = async (numero: string) => (await cli()).rpc<ItemValidar[]>('fn_contrato_validar', { p_numero: numero })
export const resolverValidar = async (contrato: string, codigo: string | null) => (await cli()).rpc<void>('contrato_validar_resolver', { p_contrato: contrato, p_codigo_produto: codigo })
export interface ResultadoPorContrato {
  aplicado: boolean; linhas: number; contratos: number; contratos_encontrados: number; contratos_sem_servico: number; contratos_completados: number; contratos_com_servicos_lancados: number
  servicos_novos: number; servicos_ja_cadastrados: number; kits: number; a_validar: number; faixas_com_indicio: number; faixas_2a_pendente: number
  sem_contrato: Array<{ contrato: string; cliente: string | null; valor: number }>
  contrato_cancelado: Array<{ contrato: string; cliente: string | null; sistema: string | null }>
  cliente_divergente: Array<{ contrato: string; relatorio: string; sistema: string }>
  valor_divergente: Array<{ contrato: string; cliente: string | null; relatorio: number; sistema: number }>
  servico_sem_codigo: Array<{ nome: string; norm: string; contrato: string }>
  conflitos: Array<{ contrato: string; codigo: string; servico: string; motivo: string }>
  implantacoes: Array<{ contrato: string; valor: number }>
  /** serviços cancelados no contrato que o relatório ainda traz: não voltam (só pela reativação na ficha) */
  servicos_cancelados: Array<{ contrato: string; codigo: string; servico: string; cancelado_em: string; motivo: string }>
  novos: Array<{ contrato: string; codigo: string; servico: string; modo: string; detalhe: string; validar: string }>
}
export const cargaServicosPorContrato = async (linhas: unknown[], aplicar: boolean, mapa: Record<string, string>) =>
  (await cli()).rpc<ResultadoPorContrato>('servicos_omie_contrato_importar', { p_linhas: linhas, p_aplicar: aplicar, p_mapa: mapa })
/** Soma os resultados dos lotes (cada lote traz contratos inteiros). */
export function somaPorContrato(rs: ResultadoPorContrato[]): ResultadoPorContrato {
  const z: ResultadoPorContrato = { aplicado: rs[0]?.aplicado ?? false, linhas: 0, contratos: 0, contratos_encontrados: 0, contratos_sem_servico: 0, contratos_completados: 0, contratos_com_servicos_lancados: 0, servicos_novos: 0, servicos_ja_cadastrados: 0, kits: 0, a_validar: 0, faixas_com_indicio: 0, faixas_2a_pendente: 0,
    sem_contrato: [], contrato_cancelado: [], cliente_divergente: [], valor_divergente: [], servico_sem_codigo: [], conflitos: [], implantacoes: [], servicos_cancelados: [], novos: [] }
  for (const r of rs) {
    for (const k of ['linhas', 'contratos', 'contratos_encontrados', 'contratos_sem_servico', 'contratos_completados', 'contratos_com_servicos_lancados', 'servicos_novos', 'servicos_ja_cadastrados', 'kits', 'a_validar', 'faixas_com_indicio', 'faixas_2a_pendente'] as const) z[k] += r[k]
    z.sem_contrato.push(...r.sem_contrato); z.contrato_cancelado.push(...r.contrato_cancelado); z.cliente_divergente.push(...r.cliente_divergente); z.valor_divergente.push(...r.valor_divergente)
    z.servico_sem_codigo.push(...r.servico_sem_codigo); z.conflitos.push(...r.conflitos); z.implantacoes.push(...r.implantacoes); z.servicos_cancelados.push(...(r.servicos_cancelados ?? [])); z.novos.push(...r.novos)
  }
  return z
}
export const cargaServicosOmie = async (linhas: unknown[], aplicar: boolean) => (await cli()).rpc<ResultadoCargaOmie>('servicos_omie_importar', { p_linhas: linhas, p_aplicar: aplicar })

export const useContratosEnvio = () => useQuery({ queryKey: ['contratos', 'envio'], queryFn: getContratosEnvio, staleTime: STALE })
export const useValidarContrato = (numero: string | null) => useQuery({ queryKey: ['contratos', 'validar', numero], queryFn: () => getValidarContrato(numero as string), enabled: !!numero, staleTime: STALE })

/** Soma os resultados dos lotes da carga (cada lote traz clientes inteiros). */
export function somaCarga(rs: ResultadoCargaOmie[]): ResultadoCargaOmie {
  const base: ResultadoCargaOmie = { aplicado: rs[0]?.aplicado ?? false, linhas: 0, cnpjs: 0, clientes_novos: 0, clientes_existentes: 0, contratos_com_servicos: 0, servicos_novos: 0, servicos_ja_cadastrados: 0, kits: 0, a_validar: 0, sem_contrato_ativo: [], varios_contratos: [], implantacoes: [], sem_base: [], cnpj_invalido: [] }
  for (const r of rs) {
    base.linhas += r.linhas; base.cnpjs += r.cnpjs; base.clientes_novos += r.clientes_novos; base.clientes_existentes += r.clientes_existentes; base.contratos_com_servicos += r.contratos_com_servicos
    base.servicos_novos += r.servicos_novos; base.servicos_ja_cadastrados += r.servicos_ja_cadastrados; base.kits += r.kits; base.a_validar += r.a_validar
    base.sem_contrato_ativo.push(...r.sem_contrato_ativo); base.varios_contratos.push(...r.varios_contratos); base.implantacoes.push(...r.implantacoes); base.sem_base.push(...r.sem_base); base.cnpj_invalido.push(...r.cnpj_invalido)
  }
  return base
}

// ── Baixa dos apontamentos do contrato (migration 0117) ──
export const getRevisoesApontamento = async (numero: string) => (await cli()).rpc<RevisaoApontamento[]>('fn_contrato_apontamento_revisoes', { p_numero: numero })
/** status nulo reabre o apontamento; justificar exige a nota. */
export const revisarApontamentoContrato = async (contrato: string, tipo: string, status: 'justificado' | 'ignorado' | null, nota: string | null) =>
  (await cli()).rpc<void>('contrato_apontamento_revisar', { p_contrato: contrato, p_tipo: tipo, p_status: status, p_nota: nota })
export const useRevisoesApontamento = (numero: string | null) => useQuery({ queryKey: ['contratos', 'revisoes', numero], queryFn: () => getRevisoesApontamento(numero as string), enabled: !!numero, staleTime: STALE })
