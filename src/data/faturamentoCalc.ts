// Faturamento (PoC, migration 0046): cálculo por contrato, comparativo com o mês anterior e exceções. As regras vivem no banco.
import { useQuery } from '@tanstack/react-query'
import { getClient } from './client'
import type { FatColabImport, FatHistImport, FatItemImport, FatUsoImport } from '@/lib/faturamentoXlsx'

export interface FatContrato {
  competencia: string
  contrato: string
  cliente: string | null
  cnpj: string | null
  linhas_cobrando: number
  valor_novo: number
  valor_anterior: number
  valor_omie: number | null
  situacao_omie: string | null
  valor_planilha: number
  prova_real: number | null
  prova_anterior: number | null
  valor_referencia: number | null
  fonte_referencia: string | null
  qtd_alteradas: number
  qtd_faixa: number
  qtd_valor: number
  qtd_novos: number
  qtd_removidos: number
  pendentes_manuais: number
  referencia_manual: number
  diferenca_referencia: number
  diferenca_prova: number
  etapa: 'Constantes' | 'Validação' | 'Variáveis' | 'Pré-notas' | 'Cartão de Crédito' | 'Sem projeto'
  anual: boolean
  anual_fatura_no_mes: boolean
  /** Valor geral do contrato no mês (Validação): vale como o valor do contrato inteiro. */
  ajuste_geral?: number | null
  ajuste_geral_motivo?: string | null
  conferido: boolean
  pre_nota_enviada: boolean
  faturado: boolean
  conferido_por: string | null
  conferido_em: string | null
  pre_nota_por: string | null
  pre_nota_em: string | null
  faturado_por: string | null
  faturado_em: string | null
  andamento_nota: string | null
}

/** Início e conclusão da conferência de um mês. */
export interface FatConferencia { competencia: string; iniciada_em: string | null; iniciada_por_nome: string | null; concluida_em: string | null; concluida_por_nome: string | null; nota: string | null }
export type EtapaAndamento = 'conferido' | 'pre_nota' | 'faturado'

export type FaixaModo = 'SUBSTITUI' | 'ADICIONAL'
export type SituacaoVinculo = 'sem_contrato' | 'sem_vinculo' | 'poc' | 'interna' | 'inexistente' | 'nao_ativo' | 'varios' | 'ok'
/** Uma unidade com item ativo (ou nova no consolidado) e o contrato do Omie em que está. */
export interface FatUnidadeContrato {
  cod_empresa: number; cod_unidade: number; empresa: string | null; unidade: string | null; usada_para: string | null; nova: boolean
  itens_ativos: number; placas: number; contratos: string[]; situacao: SituacaoVinculo; sugestao: string | null; sugestao_motivo: string | null
}
/** Uma unidade (com item ativo ou inativo, ou nova no consolidado) da aba Unidades. */
export interface FatUnidade { cod_empresa: number; cod_unidade: number; empresa: string | null; unidade: string | null; usada_para: string | null; nova: boolean; itens_ativos: number; itens_suspensos: number; itens_inativos: number; placas: number; contratos: string[]; servicos: string | null; sem_vinculo: boolean }
/** Código do Omie = número do contrato (ano/xxxxx); o cliente, o CNPJ e a situação vêm do contrato. */
export interface FatEmpresaOmie { codigo_omie: string; cnpj: string | null; cliente: string | null; situacao: string | null; observacao: string | null; origem?: 'cadastro' | 'contrato' }
/** Uma empresa do Opslog (código da empresa) com os códigos do Omie ligados a ela; pode haver mais de um. */
export interface FatEmpresa { cod_empresa: number; empresa: string | null; unidades: number; itens_ativos: number; placas: number; contratos: string[]; omie: FatEmpresaOmie[] }
export interface FatContratoOmie { numero: string; cliente: string | null; cnpj: string; situacao: string; valor_mensal: number | null; unidades: number }
export interface FatContratoUnidade { cod_empresa: number; cod_unidade: number; empresa: string | null; unidade: string | null; placas: number; itens_ativos: number; itens: number; valor: number; nova: boolean; conta?: boolean }
export interface FatContratoTotal { contrato: string; unidades: number; placas: number; servicos: number; itens_ativos: number; itens_total: number; itens_suspensos: number; unidades_suspensas: number
  /** Multas: quantidades do consolidado, só nos contratos com o serviço de multas ativo (placas monitoradas = SRV00028; indicações de condutor = SRV00029/030/031). */
  multas_placas?: number | null; multas_indicacoes?: number | null }
/** Contrato que nunca teve faturamento: o serviço faturado é de implantação? (implantacao null = consulta em aberto) */
export interface FatContratoNuncaFaturou { contrato: string; servicos: string | null; implantacao: boolean | null; nota: string | null; respondido_por: string | null; respondido_em: string | null }
export interface FatContratoServico {
  codigo_produto: string | null
  produto: string | null
  modo: string | null
  itens_ativos: number
  itens_suspensos: number
  itens_total: number
  unidades: number
  placas: number
  soma_grupo: boolean
  preco: Record<string, number | string | null> | null
  faixa: string | null
  valor: number | null
  memoria: string | null
  /** cadastro = tem itens nas unidades; modelo = só no cadastro do contrato (ainda sem unidades, fora do valor calculado). */
  origem?: 'cadastro' | 'modelo'
}

export interface FatMudanca {
  tipo: 'novo' | 'alterado'
  em: string
  origem: 'importacao' | 'profin'
  cod_empresa: number | null
  empresa: string | null
  cod_unidade: number | null
  unidade: string | null
  contrato: string | null
  codigo_produto: string | null
  produto: string | null
  status: string | null
  mudancas: Record<string, { de: unknown; para: unknown }> | null
}

export type AlteracaoLinha = 'novo' | 'removido' | 'faixa' | 'valor'

export interface FatLinha {
  competencia: string
  item_id: number
  contrato: string | null
  cod_empresa: number | null
  cod_unidade: number | null
  empresa: string | null
  unidade: string | null
  status: string | null
  projeto_omie: string | null
  modo: string | null
  codigo_produto: string | null
  produto: string | null
  cobra: boolean
  tipo_valor: 'calculado' | 'manual' | 'sem_cobranca'
  tem_uso: boolean
  placas: number | null
  placas_ant: number | null
  faixa: string | null
  faixa_ant: string | null
  valor_calc: number
  valor_final: number | null
  valor_ant: number | null
  valor_planilha: number | null
  status_ant: string | null
  memoria: string | null
  alteracao: AlteracaoLinha | null
  pendente_manual: boolean
  ajuste_valor: number | null
  ajuste_motivo: string | null
  placas_mudou: boolean
}

export interface FatExcecao {
  chave: string
  tipo: string
  severidade: 'alerta' | 'info'
  contrato: string | null
  empresa: string | null
  unidade: string | null
  item_id: number | null
  detalhe: string
  revisada: boolean
  revisao: 'revisado' | 'ignorado' | null
  nota: string | null
}

export interface FatItem {
  id: number
  chave: string
  projeto_omie: string | null
  contrato: string | null
  cod_empresa: number | null
  empresa: string | null
  cod_unidade: number | null
  unidade: string | null
  status: string | null
  inicio_cobranca: string | null
  modo: string | null
  codigo_produto: string | null
  produto: string | null
  valor_fixo: number | null
  placa_fixo: number | null
  fx1_qtd: number | null; fx1_valor: number | null
  fx2_qtd: number | null; fx2_valor: number | null
  fx3_qtd: number | null; fx3_valor: number | null
  fx4_qtd: number | null; fx4_valor: number | null
  fx5_qtd: number | null; fx5_valor: number | null
  kit_valor: number | null
  kit_qtd: number | null
  /** Kit do CONTRATO (sem unidade): serviço POR KIT cadastrado no contrato; kit_isento = kits que não são cobrados. */
  kit_contrato?: boolean
  kit_isento?: boolean
  soma_grupo: boolean
  /** Exceção: cada unidade paga a sua própria faixa. Regra: a faixa vale para a soma das placas das unidades do contrato no serviço. */
  faixa_por_unidade?: boolean
  /** Primeira faixa: false = valor fixo até X placas (piso); true = valor POR PLACA até X placas. */
  faixa1_por_placa?: boolean
  faixa_modo?: FaixaModo
  desconto_pct: number | null
  desconto_inicio: string | null
  desconto_fim: string | null
  observacao: string | null
  cancelamento_data: string | null
  cancelamento_motivo: string | null
  cancelamento_obs: string | null
  revisado: boolean
  editado_em: string | null
  origem: 'importacao' | 'profin'
}

export interface FatMotivoCancelamento { motivo: string; ordem: number; ativo: boolean }

export interface FatUnidadeNova { cod_empresa: number; cod_unidade: number; empresa: string | null; unidade: string | null; usada_para: string | null; placas: number | null; empresa_conhecida: boolean; servicos_empresa: string | null }

export interface FatHistorico {
  id: number
  item_id: number
  em: string
  por_nome: string | null
  origem: 'profin' | 'importacao'
  acao: 'criado' | 'alterado'
  mudancas: Record<string, { de: unknown; para: unknown }>
  cod_empresa: number | null
  empresa: string | null
  unidade: string | null
  contrato: string | null
  codigo_produto: string | null
  produto: string | null
}

export interface FatResumo {
  competencia: string
  anterior: string
  uso: { unidades: number; placas: number; arquivo: string | null; com_colaboradores: number }
  uso_anterior: { unidades: number; arquivo: string | null }
  itens: { total: number; ativos: number; corrigidos: number; soma_grupo: number }
  calculo: { linhas: number; calculado_em: string | null }
  contratos: { total: number; alterados: number; com_alteracao_uso: number; com_diferenca: number; valor_novo: number; valor_referencia: number; valor_planilha: number; pendentes_manuais: number; divergem_prova: number }
  excecoes: { alertas: number; infos: number; revisadas: number }
  planilha: { anterior: boolean; atual: boolean }
  anuais: { total: number; pendentes: number; valor_pendente: number }
  andamento: { total: number; conferidos: number; pre_notas: number; faturados: number }
}

export const TIPO_EXCECAO: Record<string, { rotulo: string; dica: string; corrige: boolean }> = {
  unidade_nova: { rotulo: 'Unidade nova no Opslog', dica: 'Está no consolidado e não está no cadastro: cadastrar os serviços contratados e o preço, alinhando antes com o Atendimento qual módulo a unidade usa', corrige: false },
  modo_incorreto: { rotulo: 'Modo de cobrança incorreto', dica: 'PLACA-FAIXA sem faixas e com valor por placa: o correto é PLACA-FIXO', corrige: true },
  sem_preco: { rotulo: 'Item ativo sem preço', dica: 'O modo exige um preço que não está preenchido', corrige: true },
  faixa_concentrada: { rotulo: 'Preço concentrado em uma unidade', dica: 'O preço está em uma unidade do contrato e as outras estão sem preço: confirme se a cobrança é pela soma das placas', corrige: true },
  modo_vazio: { rotulo: 'Item ativo sem modo', dica: 'Defina o modo de cobrança', corrige: true },
  modo_descontinuado: { rotulo: 'Modo descontinuado', dica: 'PLACA/COLABORADOR não é mais usado', corrige: true },
  produto_vazio: { rotulo: 'Item ativo sem produto', dica: 'Falta o código SRV do serviço', corrige: true },
  status_vazio: { rotulo: 'Item sem status', dica: 'Defina o status', corrige: true },
  sem_contrato: { rotulo: 'Item ativo sem contrato', dica: 'Informe o nº do contrato do Omie', corrige: true },
  contrato_inexistente: { rotulo: 'Contrato não existe no Omie importado', dica: 'O nº do contrato não aparece nos contratos importados do Omie', corrige: true },
  contrato_sem_item_ativo: { rotulo: 'Contrato ativo sem item ativo', dica: 'Contrato ativo no relatório de serviços do Omie sem nenhum item ativo no cadastro: pode estar sem cobrança. Cadastre os serviços ou confira se o contrato deve continuar ativo', corrige: false },
  contrato_nao_ativo: { rotulo: 'Contrato não ativo no Omie', dica: 'Item ativo em contrato suspenso ou cancelado no Omie', corrige: true },
  ativo_sem_uso: { rotulo: 'Ativo sem uso no consolidado', dica: 'A unidade não veio no consolidado: placas desconhecidas', corrige: true },
  ativo_fora_operacao: { rotulo: 'Ativo, mas fora de operação no Opslog', dica: 'O Opslog marca a unidade como apoio, teste interno ou POC', corrige: true },
  uso_sem_cobranca: { rotulo: 'Unidade operacional sem cobrança', dica: 'Tem placas no Opslog, mas todos os itens estão inativos', corrige: true },
  ativo_placas_zero: { rotulo: 'Ativo com 0 placas', dica: 'Item por placa sem placas no mês', corrige: true },
  inicio_futuro: { rotulo: 'Início de cobrança no futuro', dica: 'Ainda não fatura neste ciclo', corrige: true },
  duplicidade: { rotulo: 'Itens ativos duplicados', dica: 'Mais de um item ativo com a mesma unidade, serviço e modo', corrige: true },
  obs_regra: { rotulo: 'Regra escondida na observação', dica: 'A observação cita desconto ou isenção: registre no cadastro', corrige: true },
  soma_placas_obs: { rotulo: 'Soma de placas só na observação', dica: 'A observação pede soma de placas, mas o item não está marcado para somar', corrige: true },
  manual_pendente: { rotulo: 'Valor manual pendente', dica: 'Contrato de Validação exige o valor do ciclo (Projeto 30- tem valor fixo e o Controle de Jornada vem dos colaboradores do consolidado)', corrige: false },
  divergencia_prova: { rotulo: 'Difere da prova real da planilha', dica: 'O valor calculado é diferente do valor final digitado na planilha', corrige: false },
}

const cli = () => getClient()
// O banco pode estar uma versão atrás do site (script SQL ainda não rodado): campos novos do resumo ganham valor neutro em vez de quebrar a tela
export const getFatResumo = async (competencia: string): Promise<FatResumo> => {
  const r = await (await cli()).rpc<FatResumo>('fat_resumo', { p_competencia: competencia })
  return { ...r, anuais: r.anuais ?? { total: 0, pendentes: 0, valor_pendente: 0 }, andamento: r.andamento ?? { total: 0, conferidos: 0, pre_notas: 0, faturados: 0 } }
}
export const getFatContratos = async (competencia: string) => (await cli()).select<FatContrato>('vw_fat_contratos', { eq: { competencia }, order: [['cliente', 'asc'], ['contrato', 'asc']] })
export const getFatLinhas = async (competencia: string, contrato: string) => (await cli()).select<FatLinha>('vw_fat_linhas', { eq: { competencia, contrato }, order: [['unidade', 'asc'], ['codigo_produto', 'asc'], ['item_id', 'asc']] })
export const getFatLinhasCompetencia = async (competencia: string) => (await cli()).select<FatLinha>('vw_fat_linhas', { eq: { competencia }, order: [['contrato', 'asc'], ['unidade', 'asc'], ['item_id', 'asc']] })
export const getFatExcecoes = async (competencia: string) => (await cli()).rpc<FatExcecao[]>('fat_excecoes', { p_competencia: competencia })
/** Itens de um contrato só (as telas que não precisam do cadastro inteiro usam esta). */
export const getFatItensDoContrato = async (contrato: string) => (await cli()).select<FatItem>('fat_itens', { eq: { contrato }, order: [['unidade', 'asc'], ['id', 'asc']] })
/** Catálogo de serviços (código SRV e nome) já usados no cadastro e nos contratos. */
export const getCatalogoServicos = async () => (await cli()).rpc<Array<{ codigo_produto: string; produto: string }>>('fn_catalogo_servicos', {})
export const getFatItens = async () => (await cli()).select<FatItem>('fat_itens', { order: [['contrato', 'asc'], ['unidade', 'asc'], ['id', 'asc']] })

export const getUnidadesNovas = async (competencia: string) => (await cli()).rpc<FatUnidadeNova[]>('fat_unidades_novas', { p_competencia: competencia })
export const getHistoricoItem = async (itemId: number) => (await cli()).select<FatHistorico>('vw_fat_historico', { eq: { item_id: itemId }, order: [['em', 'desc'], ['id', 'desc']] })
export const criarItens = async (itens: Array<Partial<FatItem> & { permitir_duplicado?: boolean; cod_empresa: number; cod_unidade: number }>) => (await cli()).rpc<{ criados: number; ids: number[] }>('fat_criar_itens', { p_itens: itens })

/** Checklist do contrato no ciclo: conferido e lançado (o “lançado” é a etapa faturado do andamento). */
export interface FatAndamentoLinha { contrato: string; conferido: boolean; conferido_por: string | null; conferido_em: string | null; faturado: boolean; faturado_por: string | null; faturado_em: string | null }
/** Andamento do mês: o que foi marcado mais o “virtual” do contrato anual fora do mês de faturamento (conferido e lançado, R$ 0,00). */
export const getFatAndamento = async (competencia: string) => (await cli()).rpc<FatAndamentoLinha[]>('fn_fat_andamento', { p_competencia: competencia })
export const getFatConferencia = async (competencia: string) => ((await (await cli()).select<FatConferencia>('fat_conferencia', { eq: { competencia }, order: [['competencia', 'asc']] }))[0] ?? null)
export const iniciarConferencia = async (competencia: string) => (await cli()).rpc<void>('fat_conferencia_iniciar', { p_competencia: competencia })
export const concluirConferencia = async (competencia: string) => (await cli()).rpc<void>('fat_conferencia_concluir', { p_competencia: competencia })
export const reabrirConferencia = async (competencia: string, motivo: string) => (await cli()).rpc<void>('fat_conferencia_reabrir', { p_competencia: competencia, p_motivo: motivo })
export const definirAndamento = async (competencia: string, contrato: string, etapa: EtapaAndamento, valor: boolean, nota: string | null = null) =>
  (await cli()).rpc<void>('fat_andamento_definir', { p_competencia: competencia, p_contrato: contrato, p_etapa: etapa, p_valor: valor, p_nota: nota })
export const getMudancasCadastro = async (competencia: string) => (await cli()).rpc<FatMudanca[]>('fat_mudancas_cadastro', { p_competencia: competencia })

export const getMotivosCancelamento = async () => (await cli()).select<FatMotivoCancelamento>('fat_motivos_cancelamento', { eq: { ativo: true }, order: [['ordem', 'asc']] })

export const getFatContratoTotais = async (competencia: string) => (await cli()).rpc<FatContratoTotal[]>('fn_fat_contrato_totais', { p_competencia: competencia })
export const getFatContratoServicos = async (competencia: string, contrato: string) => (await cli()).rpc<FatContratoServico[]>('fn_fat_contrato_servicos', { p_competencia: competencia, p_contrato: contrato })
export const getFatUnidadesContrato = async (competencia: string) => (await cli()).rpc<FatUnidadeContrato[]>('fn_fat_unidades_contrato', { p_competencia: competencia })
export const getFatContratosOmie = async () => (await cli()).rpc<FatContratoOmie[]>('fn_fat_contratos_omie', {})
export const getFatContratoUnidades = async (competencia: string, contrato: string) => (await cli()).rpc<FatContratoUnidade[]>('fn_fat_contrato_unidades', { p_competencia: competencia, p_contrato: contrato })
/** acrescentar = a unidade fica também neste contrato (pode ter vários); sem acrescentar, move: deixa os outros contratos. */
export const vincularUnidades = async (unidades: Array<{ cod_empresa: number; cod_unidade: number }>, contrato: string, soSemContrato: boolean, ativos = true, acrescentar = false) =>
  (await cli()).rpc<{ unidades: number; itens: number }>('fat_vincular_unidades', { p_unidades: unidades, p_contrato: contrato, p_so_sem_contrato: soSemContrato, p_ativos: ativos, p_acrescentar: acrescentar })
// ── Resolver o mês (0158): fila de contratos e de unidades/empresas novas ──
export interface ResolverContrato { contrato: string; cliente: string | null; etapa: string | null; valor_novo: number | null; valor_anterior: number | null; valor_omie: number | null; motivos: string[]; desconto: boolean; desconto_revisado: boolean; conferido: boolean; resolvido: boolean }
export const getResolverFila = async (competencia: string) => (await cli()).rpc<ResolverContrato[]>('fn_fat_resolver_fila', { p_competencia: competencia })
export const useResolverFila = (competencia: string, ativo = true) => useQuery({ queryKey: ['fat', 'resolver-fila', competencia], queryFn: () => getResolverFila(competencia), enabled: ativo, staleTime: 10_000 })
export const resolverContrato = async (competencia: string, contrato: string, descontoRevisado: boolean, nota: string | null) => (await cli()).rpc<void>('fat_resolver_contrato', { p_competencia: competencia, p_contrato: contrato, p_desconto_revisado: descontoRevisado, p_nota: nota })
export interface UnidadeAValidar { cod_empresa: number; cod_unidade: number; empresa: string | null; unidade: string | null; usada_para: string | null; placas: number | null; nova: boolean; empresa_nova: boolean; situacao: string; contratos: string[]; sugestao: string | null; sugestao_motivo: string | null }
export const getUnidadesAValidar = async (competencia: string) => (await cli()).rpc<UnidadeAValidar[]>('fn_fat_unidades_a_validar', { p_competencia: competencia })
export const useUnidadesAValidar = (competencia: string, ativo = true) => useQuery({ queryKey: ['fat', 'unidades-a-validar', competencia], queryFn: () => getUnidadesAValidar(competencia), enabled: ativo, staleTime: 10_000 })
export const dispensarUnidade = async (codEmpresa: number, codUnidade: number, motivo: string) => (await cli()).rpc<void>('fat_unidade_dispensar', { p_cod_empresa: codEmpresa, p_cod_unidade: codUnidade, p_motivo: motivo })
export const MOTIVOS_UNIDADE = ['Uso interno', 'Teste', 'Não fatura', 'Outro'] as const

/** Ativa, suspende ou desativa as unidades (todos os itens delas). */
export const definirStatusUnidades = async (unidades: Array<{ cod_empresa: number; cod_unidade: number }>, status: 'ATIVO' | 'INATIVO') =>
  (await cli()).rpc<{ unidades: number; itens: number }>('fat_unidade_definir_status', { p_unidades: unidades, p_status: status })
/** Cadastra as unidades nos serviços que o contrato já tem (mesmo modo e preço), sem retirar ninguém. */
export const aplicarServicosContrato = async (contrato: string, unidades: Array<{ cod_empresa: number; cod_unidade: number }>, codigos: string[] | null = null) =>
  (await cli()).rpc<{ servicos: number; unidades: number; criados: number; reativados: number; mantidos: number }>('fat_contrato_aplicar_servicos', { p_contrato: contrato, p_unidades: unidades, p_codigos: codigos })
/** Marca (ou desmarca) as unidades que realmente não têm contrato do Omie: ficam concluídas, sem pendência. */
export const definirSemContrato = async (unidades: Array<{ cod_empresa: number; cod_unidade: number }>, sem: boolean, nota: string | null = null) =>
  (await cli()).rpc<number>('fat_unidade_sem_contrato_definir', { p_unidades: unidades, p_sem: sem, p_nota: nota })
/** Preenche os vínculos das unidades pendentes a partir das linhas da planilha de vínculos (BASE com “Código contrato”). */
export const aplicarPlanilhaVinculos = async (linhas: Array<{ cod_empresa: number; cod_unidade: number; contrato: string | null; status: string | null }>) =>
  (await cli()).rpc<{ unidades_vinculadas: number; itens: number; concluidas_sem_contrato: number; ja_tinham_contrato: number; contrato_nao_importado: Array<{ cod_empresa: number; cod_unidade: number; contrato: string }> }>('fat_aplicar_planilha_vinculos', { p_linhas: linhas })
/** Define em quais unidades um serviço do contrato existe: cria nas marcadas, reativa e retira das desmarcadas. No serviço POR KIT cada unidade leva a própria quantidade de kits (kit_qtd). */
export const definirServicoUnidades = async (contrato: string, codigo: string | null, unidades: Array<{ cod_empresa: number; cod_unidade: number; kit_qtd?: number | null }>, status: 'ATIVO' | 'SUSPENSO' = 'ATIVO') =>
  (await cli()).rpc<{ criados: number; reativados: number; desativados: number; mantidos: number; alterados: number }>('fat_servico_unidades_definir', { p_contrato: contrato, p_codigo_produto: codigo, p_unidades: unidades, p_status: status })
/** Kits do contrato: grava as linhas (valor, quantidade, isento) de um serviço de kit; linhas fora da lista saem e os kits por unidade antigos ficam inativos. */
export interface LinhaKitContrato { id: number | null; valor: number; qtd: number; isento: boolean; observacao: string | null }
export const definirKitsContrato = async (contrato: string, codigo: string, produto: string | null, linhas: LinhaKitContrato[]) =>
  (await cli()).rpc<{ criadas: number; alteradas: number; removidas: number; kits_por_unidade_desativados: number; kits: number; valor: number }>('fat_kits_contrato_definir', { p_contrato: contrato, p_codigo_produto: codigo, p_produto: produto, p_linhas: linhas })
/** Converte os kits cadastrados por unidade em kits do contrato (agrupados por valor); contratos com checklist marcado ficam de fora. */
export const converterKits = async (contrato: string | null = null) =>
  (await cli()).rpc<{ convertidos: number; itens_por_unidade: number; sem_preco_ou_quantidade: number; travados: string[] }>('fat_kits_converter', { p_contrato: contrato })
/** Tipo no Omie (projeto) é do contrato: todas as unidades e serviços dele têm o mesmo. */
export const TIPOS_PROJETO = ['Constante', 'Variavel', 'Pre Nota', 'Validação', 'Projeto 30-', 'Cartão de Crédito'] as const
export const getFatContratoProjeto = async () => (await cli()).select<{ contrato: string; projeto_omie: string }>('fat_contrato_projeto', { order: [['contrato', 'asc']] })
export const definirProjetoContrato = async (contrato: string, projeto: string) => (await cli()).rpc<number>('fat_contrato_projeto_definir', { p_contrato: contrato, p_projeto: projeto })
/** Exclui itens (um serviço do contrato ou um item): arquiva e apaga; quem cobrou no mês anterior vira INATIVO até o ciclo fechar. */
export const excluirItens = async (ids: number[]) => (await cli()).rpc<{ excluidos: number; inativados: number }>('fat_itens_excluir', { p_ids: ids })
/** Vínculos do cálculo com os outros módulos (uma linha por contrato do cálculo). */
export type AlertaVinculo = 'emitido_diverge' | 'lancado_sem_titulo' | 'anual_diverge' | 'anual_nao_faturado' | 'renovacao_pendente' | 'renovacao_valor_diferente' | 'reajuste_nao_aplicado' | 'concessao_nao_aplicada' | 'desconto_sem_concessao' | 'analise_critica'
export interface VinculoRevisao { alerta: AlertaVinculo; status: 'justificado' | 'ignorado'; nota: string | null; por: string | null; em: string }
export interface FatVinculo {
  contrato: string
  emitido: number | null; qtd_titulos: number | null; notas: string | null
  anual_total: number | null; anual_faturado: boolean | null; anual_valor_faturado: number | null; anual_alerta: string | null
  ren_competencia: string | null; ren_status: string | null; ren_valor_antigo: number | null; ren_valor_novo: number | null; ren_indice: string | null; ren_taxa: number | null; ren_isento: boolean | null; ren_nova_vigencia: string | null
  ren_reajuste_pct: number | null; ren_reajuste_aplicado: boolean | null; ren_reajuste_aplicado_em: string | null
  conc_id: number | null; conc_tipo: string | null; conc_pct: number | null; conc_inicio: string | null; conc_fim: string | null; conc_situacao: string | null; conc_qtd: number; desconto_itens_pct: number | null
  analise_critica: string | null; analise_variacao: number | null; analise_conferido: boolean | null; analise_motivo: string | null
  lancado_sugerido: boolean
  alertas: AlertaVinculo[]
  revisados: VinculoRevisao[]
}
/** Andamento da conferência do mês (dashboard e Cálculo). */
export interface ConferenciaProgresso {
  competencia: string | null; sem_calculo: boolean; iniciada_em: string | null; iniciada_por: string | null; concluida_em: string | null; concluida_por: string | null
  total: number; conferidos: number; lancados: number; completos: number; com_manual_pendente: number
  faltam_conferir: number; faltam_lancar: number; faltam_completar: number
  valor_total: number; valor_conferido: number; valor_lancado: number; valor_completo: number; valor_falta_conferir: number; valor_falta_lancar: number; valor_falta_completar: number
}
export interface FatPainel {
  progresso: ConferenciaProgresso
  por_etapa: Record<string, number>
  unidades_novas: number; situacao_alertas: number; unidades_sem_contrato: number; consultas_implantacao: number
}
export const getFatVinculos = async (competencia: string) => (await cli()).rpc<FatVinculo[]>('fn_fat_vinculos', { p_competencia: competencia })
export const getFatPainel = async (competencia: string) => (await cli()).rpc<FatPainel>('fn_fat_painel', { p_competencia: competencia })
export const getConferenciaProgresso = async (competencia: string | null) => (await cli()).rpc<ConferenciaProgresso>('fn_fat_conferencia_progresso', { p_competencia: competencia })
/** Aplica o desconto/isenção da concessão aprovada em todos os itens ativos/suspensos do contrato. */
/** Retoma a concessão que acabou: prolonga as parcelas para cobrir o mês e mais (meses − 1); depois o desconto é aplicado nos módulos escolhidos. */
export const retomarConcessao = async (concessaoId: number, competencia: string, meses: number) => (await cli()).rpc<number>('fat_retomar_concessao', { p_concessao_id: concessaoId, p_competencia: competencia, p_meses: meses })
/** Encerra o desconto que ficou nos itens depois que a concessão acabou: termina no último mês da concessão ou é retirado (valor cheio). */
export const encerrarDesconto = async (contrato: string, competencia: string) => (await cli()).rpc<number>('fat_encerrar_desconto', { p_contrato: contrato, p_competencia: competencia })
/** Aplica o desconto da concessão nos módulos (serviços) escolhidos do contrato; sem lista, em todos os ativos. */
export const aplicarConcessao = async (concessaoId: number, contrato: string, codigos: string[] | null = null) => (await cli()).rpc<number>('fat_aplicar_concessao', { p_concessao_id: concessaoId, p_contrato: contrato, p_codigos: codigos })
/** Aplica (ou só marca) o reajuste de um ciclo de renovação concluído nos preços dos itens do contrato. */
export const aplicarReajuste = async (contrato: string, ciclo: string, somenteMarcar = false) =>
  (await cli()).rpc<{ fator: number; itens_do_contrato: number; itens_atualizados: number; somente_marcado: boolean }>('fat_aplicar_reajuste', { p_contrato: contrato, p_ciclo: ciclo, p_somente_marcar: somenteMarcar })
/** Marca como lançado os contratos cujo emitido no Omie confere com o calculado. */
export const marcarLancadosAutomatico = async (competencia: string) => (await cli()).rpc<number>('fat_marcar_lancados_automatico', { p_competencia: competencia })
/** Justifica ou ignora um alerta de vínculo (status nulo reabre). */
export const revisarVinculo = async (competencia: string, contrato: string, alerta: AlertaVinculo, status: 'justificado' | 'ignorado' | null, nota: string | null) =>
  (await cli()).rpc<void>('fat_vinculo_revisar', { p_competencia: competencia, p_contrato: contrato, p_alerta: alerta, p_status: status, p_nota: nota })
/** Justifica, ignora ou reabre (status nulo) os alertas de vínculo de vários contratos de uma vez; alertas nulo = todos os pendentes. */
export const revisarVinculosEmMassa = async (competencia: string, contratos: string[], alertas: AlertaVinculo[] | null, status: 'justificado' | 'ignorado' | null, nota: string | null) =>
  (await cli()).rpc<{ contratos: number; alertas: number }>('fat_vinculo_revisar_massa', { p_competencia: competencia, p_contratos: contratos, p_alertas: alertas, p_status: status, p_nota: nota })
/** Revisão do modo de cobrança pelos valores cadastrados (faixas → PLACA-FAIXA; só valor por placa → PLACA-FIXO; só valor fixo → revisar). */
export interface FatModoAvaliado { item_id: number; contrato: string | null; empresa: string | null; unidade: string | null; codigo_produto: string | null; produto: string | null; modo_atual: string | null; modo_proposto: string | null; categoria: 'aplicar' | 'revisar' | 'conflito'; motivo: string }
export const getFatModos = async () => (await cli()).rpc<FatModoAvaliado[]>('fat_modos_avaliar', { p_contrato: null })
export const normalizarModos = async (contrato: string | null = null) => (await cli()).rpc<{ itens: number; para_faixa: number; para_placa_fixo: number }>('fat_modos_normalizar', { p_contrato: contrato })
export const useFatModos = () => useQuery({ queryKey: ['fat', 'modos'], queryFn: getFatModos, staleTime: STALE })
export const getNuncaFaturaram = async (competencia: string) => (await cli()).rpc<FatContratoNuncaFaturou[]>('fn_fat_contratos_nunca_faturaram', { p_competencia: competencia })
export const responderImplantacao = async (competencia: string, contrato: string, implantacao: boolean | null, nota: string | null) =>
  (await cli()).rpc<void>('fat_contrato_implantacao_definir', { p_competencia: competencia, p_contrato: contrato, p_implantacao: implantacao, p_nota: nota })
export const getFatUnidades = async (competencia: string) => (await cli()).rpc<FatUnidade[]>('fn_fat_unidades', { p_competencia: competencia })
export const getFatEmpresas = async (competencia: string) => (await cli()).rpc<FatEmpresa[]>('fn_fat_empresas', { p_competencia: competencia })
export const salvarEmpresaOmie = async (codEmpresa: number, codigoOmie: string, observacao: string | null) =>
  (await cli()).rpc<void>('fat_empresa_omie_salvar', { p_cod_empresa: codEmpresa, p_codigo_omie: codigoOmie, p_observacao: observacao })
export const removerEmpresaOmie = async (codEmpresa: number, codigoOmie: string) => (await cli()).rpc<void>('fat_empresa_omie_remover', { p_cod_empresa: codEmpresa, p_codigo_omie: codigoOmie })
/** Arquiva e apaga os itens INATIVO/CANCELADO (ficam os que cobraram no último ciclo, até o próximo fechar). */
export const removerInativos = async () => (await cli()).rpc<{ removidos: number; mantidos_ate_o_proximo_ciclo: number }>('fat_remover_inativos', {})
export const atualizarServicoContrato = async (contrato: string, codigo: string | null, campos: Record<string, unknown>, soma: boolean | null, status: string[] | null) =>
  (await cli()).rpc<number>('fat_atualizar_servico_contrato', { p_contrato: contrato, p_codigo_produto: codigo, p_campos: campos, p_soma_placas: soma, p_status: status })

export const calcularFaturamento = async (competencia: string) => (await cli()).rpc<{ linhas: number; uso_anterior: boolean; contratos_travados?: number; duracao_ms?: number }>('fat_calcular_medido', { p_competencia: competencia })
/** Recalcula depois de uma alteração do cadastro. Sem consolidado do mês não há o que calcular (segue em silêncio); qualquer outro erro aparece, para não deixar valor antigo na tela sem aviso. */
export const recalcular = async (competencia: string) => {
  try { await calcularFaturamento(competencia) } catch (e) {
    const m = e instanceof Error ? e.message : String(e)
    if (/Importe o consolidado/.test(m)) return
    if (/já foi fechado/.test(m)) return   // mês fechado: o cadastro mudou e vale para os meses abertos; o cálculo fechado não se refaz
    throw new Error('A alteração foi gravada, mas o recálculo falhou: ' + m + ' Clique em Calcular faturamento para tentar de novo.')
  }
}
export const definirAjuste = async (competencia: string, itemId: number, valor: number | null, motivo: string | null) => (await cli()).rpc<void>('fat_definir_ajuste', { p_competencia: competencia, p_item_id: itemId, p_valor: valor, p_motivo: motivo })
export const atualizarItem = async (id: number, campos: Partial<FatItem>) => (await cli()).rpc<void>('fat_atualizar_item', { p_id: id, p_campos: campos })
export const revisarExcecao = async (competencia: string, chave: string, status: 'revisado' | 'ignorado' | null, nota: string | null) => (await cli()).rpc<void>('fat_revisar', { p_competencia: competencia, p_chave: chave, p_status: status, p_nota: nota })

export const importarItens = async (linhas: FatItemImport[], arquivo: string) => (await cli()).rpc<{ linhas: number; novos: number; mantidos_por_correcao: number }>('importar_fat_itens', { p_linhas: linhas, p_arquivo: arquivo })
export const importarUso = async (competencia: string, linhas: FatUsoImport[], arquivo: string) => (await cli()).rpc<{ unidades: number }>('importar_fat_uso', { p_competencia: competencia, p_linhas: linhas, p_arquivo: arquivo })
export const importarColaboradores = async (competencia: string, linhas: FatColabImport[]) => (await cli()).rpc<{ unidades_com_colaboradores: number }>('importar_fat_colaboradores', { p_competencia: competencia, p_linhas: linhas })
export const importarHist = async (competencia: string, linhas: FatHistImport[], limpar: boolean) => (await cli()).rpc<{ linhas: number }>('importar_fat_hist', { p_competencia: competencia, p_linhas: linhas, p_limpar: limpar })

const STALE = 30_000
export const useFatResumo = (competencia: string) => useQuery({ queryKey: ['fat', 'resumo', competencia], queryFn: () => getFatResumo(competencia), staleTime: STALE })
export const useFatContratos = (competencia: string) => useQuery({ queryKey: ['fat', 'contratos', competencia], queryFn: () => getFatContratos(competencia), staleTime: STALE })
export const useFatLinhas = (competencia: string, contrato: string | null) => useQuery({ queryKey: ['fat', 'linhas', competencia, contrato], queryFn: () => getFatLinhas(competencia, contrato as string), enabled: !!contrato, staleTime: STALE })
export const useFatExcecoes = (competencia: string) => useQuery({ queryKey: ['fat', 'excecoes', competencia], queryFn: () => getFatExcecoes(competencia), staleTime: STALE })
export const useFatItensDoContrato = (contrato: string | null) => useQuery({ queryKey: ['fat', 'itens-contrato', contrato], queryFn: () => getFatItensDoContrato(contrato as string), enabled: !!contrato, staleTime: STALE })
export const useCatalogoServicosBanco = () => useQuery({ queryKey: ['fat', 'catalogo-servicos'], queryFn: getCatalogoServicos, staleTime: 5 * 60_000 })
export const useFatItens = () => useQuery({ queryKey: ['fat', 'itens'], queryFn: getFatItens, staleTime: STALE })
export const useFatUnidadesNovas = (competencia: string) => useQuery({ queryKey: ['fat', 'unidades-novas', competencia], queryFn: () => getUnidadesNovas(competencia), staleTime: STALE })
export const useFatHistorico = (itemId: number | null) => useQuery({ queryKey: ['fat', 'historico', itemId], queryFn: () => getHistoricoItem(itemId as number), enabled: itemId != null, staleTime: STALE })
export const useFatMudancas = (competencia: string, ativo: boolean) => useQuery({ queryKey: ['fat', 'mudancas', competencia], queryFn: () => getMudancasCadastro(competencia), enabled: ativo, staleTime: STALE })
export const useFatMotivosCancelamento = () => useQuery({ queryKey: ['fat', 'motivos-cancelamento'], queryFn: getMotivosCancelamento, staleTime: 10 * 60_000 })
export const useFatContratoTotais = (competencia: string) => useQuery({ queryKey: ['fat', 'contrato-totais', competencia], queryFn: () => getFatContratoTotais(competencia), staleTime: STALE })
export const useFatUnidadesContrato = (competencia: string, ativo = true) => useQuery({ queryKey: ['fat', 'unidades-contrato', competencia], queryFn: () => getFatUnidadesContrato(competencia), enabled: ativo, staleTime: STALE })
export const useFatContratosOmie = (ativo = true) => useQuery({ queryKey: ['fat', 'contratos-omie'], queryFn: getFatContratosOmie, enabled: ativo, staleTime: STALE })
export const useFatContratoUnidades = (competencia: string, contrato: string | null) => useQuery({ queryKey: ['fat', 'contrato-unidades', competencia, contrato], queryFn: () => getFatContratoUnidades(competencia, contrato as string), enabled: !!contrato, staleTime: STALE })
export const useFatConferencia = (competencia: string) => useQuery({ queryKey: ['fat', 'conferencia', competencia], queryFn: () => getFatConferencia(competencia), staleTime: STALE })
export const useFatAndamento = (competencia: string) => useQuery({ queryKey: ['fat', 'andamento', competencia], queryFn: () => getFatAndamento(competencia), staleTime: STALE })
export const useFatUnidades = (competencia: string, ativo = true) => useQuery({ queryKey: ['fat', 'unidades', competencia], queryFn: () => getFatUnidades(competencia), enabled: ativo, staleTime: STALE })
export const useFatNuncaFaturaram = (competencia: string) => useQuery({ queryKey: ['fat', 'nunca-faturaram', competencia], queryFn: () => getNuncaFaturaram(competencia), staleTime: STALE })
export const useFatContratoProjeto = () => useQuery({ queryKey: ['fat', 'contrato-projeto'], queryFn: getFatContratoProjeto, staleTime: STALE })
export const useFatVinculos = (competencia: string) => useQuery({ queryKey: ['fat', 'vinculos', competencia], queryFn: () => getFatVinculos(competencia), staleTime: STALE })
export const useFatPainel = (competencia: string) => useQuery({ queryKey: ['fat', 'painel', competencia], queryFn: () => getFatPainel(competencia), staleTime: STALE })
export const useConferenciaProgresso = (competencia: string | null = null) => useQuery({ queryKey: ['fat', 'progresso', competencia], queryFn: () => getConferenciaProgresso(competencia), staleTime: STALE })
export const useFatEmpresas = (competencia: string, ativo = true) => useQuery({ queryKey: ['fat', 'empresas', competencia], queryFn: () => getFatEmpresas(competencia), enabled: ativo, staleTime: STALE })
export const useFatContratoServicos = (competencia: string, contrato: string | null) => useQuery({ queryKey: ['fat', 'contrato-servicos', competencia, contrato], queryFn: () => getFatContratoServicos(competencia, contrato as string), enabled: !!contrato, staleTime: STALE })

// ── Como fica no Omie (0179): o contrato do ProFin do jeito que o Omie lança ──
export interface LinhaComoOmie { codigo_produto: string | null; descricao: string; quantidade: number; valor_unitario: number; desconto: number; desconto_embutido?: number; valor_total: number }
export interface ContratoComoOmie {
  competencia: string
  cabecalho: { contrato: string; cliente: string | null; cnpj: string; situacao: string; tipo_faturamento: string | null; vigencia_inicial: string | null; vigencia_final: string | null; dia_faturamento: number | null; projeto_omie: string | null }
  linhas: LinhaComoOmie[]
  totais: { servicos: number; descontos: number; total: number; percentual_desconto: number; desconto_embutido?: number; percentual_embutido?: number }
}
export const getContratoComoOmie = async (contrato: string, competencia: string) => (await cli()).rpc<ContratoComoOmie>('fn_contrato_como_omie', { p_numero: contrato, p_competencia: competencia })
export const useContratoComoOmie = (contrato: string, competencia: string, ativo = true) =>
  useQuery({ queryKey: ['fat', 'como-omie', contrato, competencia], queryFn: () => getContratoComoOmie(contrato, competencia), enabled: ativo, staleTime: 0 })

// ── Fechamento por exceção e qualidade do fechamento (0182) ──
export interface ResolverSemPendencia { contratos: number; valor: number; simulado: boolean; amostra: string[] }
export const resolverSemPendencia = async (competencia: string, simular = false) => (await cli()).rpc<ResolverSemPendencia>('fat_resolver_sem_pendencia', { p_competencia: competencia, p_simular: simular })
export const useResolverSemPendencia = (competencia: string, ativo = true) => useQuery({ queryKey: ['fat', 'resolver-sem-pendencia', competencia], queryFn: () => resolverSemPendencia(competencia, true), enabled: ativo, staleTime: 10_000 })
export interface QualidadeFechamento {
  competencia: string; contratos: number; conferidos: number; lancados: number; automaticos: number; comparaveis: number; acertos: number; taxa_acerto: number | null
  diferenca_total: number; primeiro_calculo: string | null; ultima_conferencia: string | null; dias_fechamento: number | null; correcoes_cadastro: number
}
export const getFatQualidade = async (meses = 6) => (await cli()).rpc<QualidadeFechamento[]>('fn_fat_qualidade', { p_meses: meses })
export const useFatQualidade = (meses = 6) => useQuery({ queryKey: ['fat', 'qualidade', meses], queryFn: () => getFatQualidade(meses), staleTime: 30_000 })

/** Desvincula a empresa do Opslog do contrato por inteiro (0184): código do Omie, unidades e contrato dos itens. */
export const desvincularEmpresaDoContrato = async (codEmpresa: number, contrato: string) =>
  (await cli()).rpc<{ codigos: number; unidades: number; itens: number }>('fat_empresa_desvincular', { p_cod_empresa: codEmpresa, p_contrato: contrato })

// ── Contrato novo: implantação do mês e o que se fatura junto (0187) ──
export interface ImplantacaoDoMesResp { implantacao: boolean; modo?: string; valor?: number; servicos_que_comecam_no_mes_seguinte?: number }
export const registrarImplantacaoDoMes = async (p: { contrato: string; competencia: string; tem: boolean; valor?: number | null; modo?: string | null; servicos?: string[] }) =>
  (await cli()).rpc<ImplantacaoDoMesResp>('contrato_implantacao_do_mes', { p })
export interface PerguntaImplantacao { contrato: string; competencia: string; tem: boolean; modo: string | null; servicos: string[] | null; valor: number | null; em: string }
export const usePerguntaImplantacao = (contrato: string, competencia: string) =>
  useQuery({ queryKey: ['fat', 'pergunta-implantacao', contrato, competencia], queryFn: async () => (await (await cli()).select<PerguntaImplantacao>('contrato_implantacao_pergunta', { eq: { contrato, competencia } }))[0] ?? null, staleTime: 15_000 })

/** Implantações do mês (cobrança única, faturada por OS): valor por contrato, sem as canceladas. Não entram no valor mensal do contrato; aparecem à parte e no total do mês. */
export const useImplantacoesMes = (competencia: string) =>
  useQuery({
    queryKey: ['fat', 'implantacoes-mes', competencia],
    queryFn: async () => {
      const rows = await (await cli()).select<{ contrato: string; valor: number; situacao: string }>('contrato_implantacoes', { columns: 'contrato,valor,situacao', eq: { faturar_em: competencia } })
      const m = new Map<string, number>()
      for (const r of rows) if (r.situacao !== 'cancelada') m.set(r.contrato, (m.get(r.contrato) ?? 0) + Number(r.valor ?? 0))
      return m
    },
    staleTime: 30_000,
  })

/** Desvincula UMA unidade do contrato (0188): solta a unidade e tira o contrato dos itens dela. */
export const desvincularUnidadeDoContrato = async (codEmpresa: number, codUnidade: number, contrato: string) =>
  (await cli()).rpc<{ unidades: number; itens: number }>('fat_unidade_desvincular', { p_cod_empresa: codEmpresa, p_cod_unidade: codUnidade, p_contrato: contrato })

// ── Movimentação do contrato a revisar (0189) ──
export interface MovimentacaoPendente { id: number; contrato: string; competencia: string; tipo: string; detalhe: string | null; em: string; por_nome: string | null }
export const useMovimentacoesPendentes = () =>
  useQuery({
    queryKey: ['fat', 'movimentacoes-pendentes'],
    queryFn: async () => {
      const rows = await (await cli()).select<MovimentacaoPendente>('vw_contrato_movimentacoes_pendentes', { order: [['em', 'desc']] })
      const m = new Map<string, MovimentacaoPendente[]>()
      for (const r of rows) m.set(r.contrato, [...(m.get(r.contrato) ?? []), r])
      return m
    },
    staleTime: 15_000,
  })
export const revisarMovimentacoes = async (contrato: string) => (await cli()).rpc<number>('contrato_movimentacao_revisar', { p_contrato: contrato })
export const ROTULO_MOVIMENTACAO: Record<string, string> = {
  unidade_entrou: 'Unidade entrou', unidade_saiu: 'Unidade saiu', empresa_saiu: 'Empresa saiu', servico_cancelado: 'Serviço cancelado', implantacao: 'Implantação',
}

/** Serviços cadastrados no contrato (modelo): contrato → códigos. Serve para achar contrato com serviço ainda sem itens nas unidades. */
export const useServicosDoModelo = () =>
  useQuery({
    queryKey: ['fat', 'servicos-do-modelo'],
    queryFn: async () => {
      const rows = await (await cli()).select<{ contrato: string; codigo_produto: string }>('contrato_servicos', { columns: 'contrato,codigo_produto' })
      const m = new Map<string, Set<string>>()
      for (const r of rows) { const x = m.get(r.contrato) ?? new Set<string>(); x.add(r.codigo_produto); m.set(r.contrato, x) }
      return m
    },
    staleTime: 30_000,
  })

/** Avisos de recálculo deixados pelas migrações que mudam a regra do cálculo (0192). */
export interface RecalculoPendente { id: number; motivo: string; criado_em: string }
export const useRecalculoPendente = (ativo = true) => useQuery({ queryKey: ['fat', 'recalculo-pendente'], queryFn: async () => (await cli()).select<RecalculoPendente>('fat_recalculo_pendente', { order: [['id', 'asc']] }), enabled: ativo, staleTime: 15_000 })
/** Recalcula o mês em andamento (se tem consolidado e não está fechado) e limpa os avisos. */
export const aplicarRecalculoPendente = async () => (await cli()).rpc<{ pendente: number; calculado: boolean; competencia?: string; linhas?: number; duracao_ms?: number }>('fat_recalculo_aplicar', {})
/** O que ainda impede de fechar o mês e não aparece no passo a passo: movimentações a revisar, serviço sem itens nas unidades, recálculo pendente. */
export interface FilaFechamento { chave: 'movimentacao' | 'semitens' | 'servico_inativo' | 'recalculo'; qtd: number; detalhe: string }
export const useFilaFechamento = (competencia: string) => useQuery({ queryKey: ['fat', 'fila-fechamento', competencia], queryFn: async () => { const r = await (await cli()).rpc<FilaFechamento[]>('fn_fat_fila_fechamento', { p_competencia: competencia }); return new Map(r.map((x) => [x.chave, { ...x, qtd: Number(x.qtd) }] as const)) }, staleTime: 15_000 })

/** Unidade do consolidado importado do mês (qualquer tipo de uso), com os contratos em que está hoje. */
export interface UsoBusca { cod_empresa: number; cod_unidade: number; empresa: string | null; unidade: string | null; usada_para: string | null; placas: number; contratos: string[] }
export const useUsoBusca = (competencia: string, busca: string, soSemContrato: boolean) => useQuery({
  queryKey: ['fat', 'uso-busca', competencia, busca, soSemContrato],
  queryFn: () => cli().then((c) => c.rpc<UsoBusca[]>('fn_fat_uso_busca', { p_competencia: competencia, p_busca: busca.trim() || null, p_so_sem_contrato: soSemContrato, p_limite: 300 })),
  staleTime: 10_000,
})
