import { getClient } from './client'
import { todayISO } from '@/lib/format'
import type {
  AssiduidadeOcorrencia, IndiceAplicado, IndiceCorrecao, ModeloRenovacao, RenovacaoCiclo, RenovacaoEtapaDef, RenovacaoHorizonte, RenovacaoPerfil, RenovacaoResumo, TipoPagamento, Contrato as ContratoT,
  AssiduidadeLinha, AuditoriaLinha, CartorioLinha, Canal, ClienteResumo, Contrato, FaixaAtraso, ImportacaoLog,
  Interacao, Kpis, Parametro, PipelineCliente, Profile, ReguaEtapa, RenovacaoLinha, Retorno, Role,
  ScoreLinha, SnapshotIndicadores, StatusTrabalho, TituloCliente, TituloVencido, ContatoSla, SlaResumo,
} from './types'

// ── Leituras ────────────────────────────────────────────────────────────────
export async function getKpis(): Promise<Kpis> {
  const c = await getClient()
  const [row] = await c.select<Kpis>('vw_kpis_dashboard')
  return row
}

export async function getFaixasAtraso() {
  return (await getClient()).select<FaixaAtraso>('vw_faixas_atraso', { order: [['ordem', 'asc']] })
}

export async function getReguaEtapas() {
  return (await getClient()).select<ReguaEtapa>('regua_etapas', { order: [['ordem', 'asc']] })
}

export async function getPipeline() {
  return (await getClient()).select<PipelineCliente>('vw_pipeline_clientes')
}

export async function getTitulosVencidos() {
  return (await getClient()).select<TituloVencido>('vw_notas_vencidas', {
    order: [['dias_vencidos', 'desc'], ['valor_a_receber', 'desc']],
  })
}

export async function getSnapshots() {
  return (await getClient()).select<SnapshotIndicadores>('snapshot_indicadores', { order: [['competencia', 'asc']] })
}

export async function getAssiduidade(competencia: string) {
  const rows = await (await getClient()).rpc<AssiduidadeLinha[]>('fn_assiduidade', { p_competencia: competencia })
  return rows
}

export async function getRenovacoes() {
  return (await getClient()).select<RenovacaoLinha>('vw_renovacoes', { order: [['vigencia_final', 'asc']] })
}

export async function getCartorio() {
  return (await getClient()).select<CartorioLinha>('vw_cartorio', { order: [['data_envio', 'desc']] })
}

export async function getParametros() {
  return (await getClient()).select<Parametro>('vw_parametros', { order: [['grupo', 'asc'], ['chave', 'asc']] })
}

export async function getUsuarios() {
  return (await getClient()).select<Profile>('profiles', { order: [['nome', 'asc']] })
}

export async function getImportacoes() {
  return (await getClient()).select<ImportacaoLog>('importacoes_log', { order: [['data', 'desc']], limit: 30 })
}

export async function getAuditoria() {
  return (await getClient()).select<AuditoriaLinha>('audit_log', { order: [['em', 'desc']], limit: 150 })
}

export async function getDistribuicaoScore() {
  const rows = await (await getClient()).select<{ faixa: string }>('score_atual', { columns: 'faixa' })
  const out = { Alto: 0, Médio: 0, Baixo: 0 }
  for (const r of rows) out[r.faixa as keyof typeof out] += 1
  return out
}

export async function getScore(cnpj: string) {
  const [row] = await (await getClient()).select<ScoreLinha>('score_atual', { eq: { cnpj } })
  return row ?? null
}

export interface Cliente360 {
  resumo: ClienteResumo | null
  contratos: Contrato[]
  titulos: TituloCliente[]
  vencidos: TituloVencido[]
  interacoes: Interacao[]
  sla: ContatoSla[]
  score: ScoreLinha | null
  atraso: { media_dias_atraso: number; faturas_com_atraso: number; maior_atraso_dias: number } | null
  caso: PipelineCliente | null
}

export async function getCliente360(cnpj: string): Promise<Cliente360> {
  const c = await getClient()
  const [resumo, contratos, titulos, vencidos, interacoes, sla, score, caso, atraso] = await Promise.all([
    c.select<ClienteResumo>('vw_clientes_resumo', { eq: { cnpj } }),
    c.select<Contrato>('contratos', { eq: { cnpj }, order: [['situacao', 'asc'], ['numero', 'asc']] }),
    c.select<TituloCliente>('vw_titulos', {
      columns: 'id_omie,nota_fiscal,numero_contrato,situacao,valor_conta,valor_a_receber,emissao,vencimento,ultimo_recebimento,em_aberto,vencido,pago,dias_vencidos',
      eq: { cnpj }, order: [['vencimento', 'desc']], limit: 60,
    }),
    c.select<TituloVencido>('vw_carteira_vencidos', { eq: { cnpj }, order: [['dias_vencidos', 'desc']] }),
    c.select<Interacao>('interacoes_cobranca', { eq: { cnpj }, order: [['data', 'desc']], limit: 50 }),
    c.select<ContatoSla>('vw_contatos_sla', { eq: { cnpj }, order: [['contato_em', 'desc'], ['interacao_id', 'desc']] }),
    c.select<ScoreLinha>('score_atual', { eq: { cnpj } }),
    c.select<PipelineCliente>('vw_pipeline_clientes', { eq: { cnpj } }),
    c.select<{ media_dias_atraso: number; faturas_com_atraso: number; maior_atraso_dias: number }>('vw_cliente_atraso_medio', { eq: { cnpj } }),
  ])
  return { resumo: resumo[0] ?? null, contratos, titulos, vencidos, interacoes, sla, score: score[0] ?? null, atraso: atraso[0] ?? null, caso: caso[0] ?? null }
}

// ── Escritas: cobrança ──────────────────────────────────────────────────────
export interface ContatoInput {
  cnpj: string
  canal: Canal
  retorno: Retorno
  motivo?: string | null
  observacao?: string | null
  proximo_contato?: string | null
  promessa_data?: string | null
  promessa_valor?: number | null
  /** Em que base o cliente prometeu pagar: valor original, valor atualizado (com multa e juros) ou outro valor. */
  promessa_base?: 'original' | 'atualizado' | 'outro' | null
  status?: StatusTrabalho | null
  /** Títulos (id do Omie) conversados no contato; sem a lista vale para todos os vencidos do cliente. */
  titulos?: string[] | null
}

export async function registrarContato(i: ContatoInput) {
  return (await getClient()).rpc<number>('registrar_contato', {
    p_cnpj: i.cnpj,
    p_canal: i.canal,
    p_retorno: i.retorno,
    p_motivo: i.motivo || null,
    p_observacao: i.observacao || null,
    p_proximo_contato: i.proximo_contato || null,
    p_promessa_data: i.promessa_data || null,
    p_promessa_valor: i.promessa_valor ?? null,
    p_status: i.status ?? null,
    p_promessa_base: i.promessa_valor != null ? (i.promessa_base ?? null) : null,
    p_titulos: i.titulos?.length ? i.titulos : null,
  })
}

export const getSlaResumo = async (dias = 90) => (await getClient()).rpc<SlaResumo>('fn_sla_pagamento_resumo', { p_dias: dias })

export async function atualizarCaso(args: { cnpj: string; status?: StatusTrabalho; responsavel?: string; proximo_contato?: string | null; limpar_retorno?: boolean }) {
  return (await getClient()).rpc<void>('atualizar_caso', {
    p_cnpj: args.cnpj,
    p_status: args.status ?? null,
    p_responsavel: args.responsavel ?? null,
    p_proximo_contato: args.proximo_contato ?? null,
    p_limpar_retorno: args.limpar_retorno ?? false,
  })
}

export async function enviarParaCartorio(notas: string[], dataEnvio: string = todayISO()) {
  const c = await getClient()
  await c.upsert('cartorio', notas.map((nota_fiscal) => ({ nota_fiscal, data_envio: dataEnvio })), { onConflict: 'nota_fiscal', ignoreDuplicates: true })
}

/** Resultado de enviar_assessoria: o banco decide quem vai (só notas protestadas) e conta as que ficaram de fora, por motivo. */
export interface ResultadoAssessoria { enviadas: number; sem_cartorio: number; nao_protestadas: number; ja_enviadas: number; recuperacao_judicial: number; sem_saldo: number }

/** Marca "enviado à assessoria" nas notas protestadas. A marca é a mesma do Cartório (cartorio.enviado_assessoria): não há segunda digitação. */
export async function enviarParaAssessoria(notas: string[]) {
  return (await getClient()).rpc<ResultadoAssessoria>('enviar_assessoria', { p_notas: notas })
}

export async function removerDoCartorio(nota_fiscal: string) {
  await (await getClient()).remove('cartorio', { nota_fiscal })
}

const CAMPOS_CARTORIO = ['data_envio', 'valor_protesto', 'data_protesto', 'aceito', 'protestado_sustado', 'status_pagamento',
  'data_pagamento', 'enviado_assessoria', 'carta_anuencia', 'observacao', 'perda', 'perda_mes', 'perda_valor'] as const

export async function atualizarCartorio(nota_fiscal: string, values: Partial<Pick<CartorioLinha, (typeof CAMPOS_CARTORIO)[number]>>) {
  const tabela = Object.fromEntries(Object.entries(values).filter(([k]) => (CAMPOS_CARTORIO as readonly string[]).includes(k)))
  await (await getClient()).update('cartorio', tabela, { nota_fiscal })
}

export async function getAssiduidadeOcorrencias(competencia: string) {
  return (await getClient()).rpc<AssiduidadeOcorrencia[]>('fn_assiduidade_ocorrencias', { p_competencia: competencia })
}

export async function marcarCiente(competencia: string, tipo: string, referencia: string, desfazer = false) {
  await (await getClient()).rpc<void>('marcar_ciente_assiduidade', { p_competencia: competencia, p_tipo: tipo, p_referencia: referencia, p_desfazer: desfazer })
}

/** Trava o resultado de faturamento já confirmado (chamada após importar Contas a Receber). */
export async function validarAssiduidade(competencia: string) {
  return (await getClient()).rpc<number>('validar_assiduidade', { p_competencia: competencia })
}

// ── Escritas: assiduidade / renovações ──────────────────────────────────────
export async function registrarExcecao(i: { competencia: string; numero_contrato: string; tipo: 'FATURAMENTO' | 'RENOVACAO'; justificativa: string; responsavel: string }) {
  // Só as colunas da tabela (quem chama pode passar dados extras de tela, como o nome do cliente).
  const { competencia, numero_contrato, tipo, justificativa, responsavel } = i
  await (await getClient()).upsert('excecoes_faturamento', [{ competencia, numero_contrato, tipo, justificativa, responsavel }], { onConflict: 'competencia,numero_contrato,tipo' })
}

export async function removerExcecao(id: number) {
  await (await getClient()).remove('excecoes_faturamento', { id })
}

// ── Escritas: administração ─────────────────────────────────────────────────
export async function salvarParametro(chave: string, valor: number, descricao: string | null, grupo: string) {
  // Nova versão com vigência a partir de hoje; as anteriores permanecem (histórico/auditoria).
  const c = await getClient()
  await c.upsert('parametros', [{ chave, valor, descricao, grupo, vigente_desde: todayISO() }], { onConflict: 'chave,vigente_desde' })
}

export async function atualizarUsuario(id: string, values: { role?: Role; ativo?: boolean }) {
  await (await getClient()).update('profiles', values, { id })
}

export async function fecharMes(competencia?: string) {
  return (await getClient()).rpc<Record<string, number>>('fechar_mes', competencia ? { p_competencia: competencia } : undefined)
}

/** Números da conferência do fechamento de um mês (corrente ou o anterior ainda aberto). */
export async function getKpisEm(competencia: string) {
  return (await getClient()).rpc<Kpis>('fn_kpis_em', { p_competencia: competencia })
}

export interface ReconciliacaoOmie { aplicado: boolean; marcados: number; candidatos: number; motivo?: string; abertos_no_periodo?: number; amostra?: Array<{ cnpj: string; nota: string | null; vencimento: string; valor: number }> }
/** Títulos em aberto que não vieram no Contas a Receber (excluídos no Omie) saem da cobrança. */
export async function reconciliarTitulosOmie(ids: string[]) {
  return (await getClient()).rpc<ReconciliacaoOmie>('reconciliar_titulos_omie', { p_ids: ids })
}

export async function recalcularScore() {
  return (await getClient()).rpc<number>('recalcular_score')
}

// ── Renovação de contratos ──────────────────────────────────────────────────
export async function getRenovacaoCiclos() {
  return (await getClient()).select<RenovacaoCiclo>('vw_renovacao_pipeline', { order: [['competencia', 'desc'], ['vigencia_final_original', 'asc']] })
}

export async function getRenovacaoEtapas() {
  return (await getClient()).select<RenovacaoEtapaDef>('renovacao_regua', { order: [['ordem', 'asc']] })
}

export async function getRenovacaoResumo(competencia: string) {
  const [r] = await (await getClient()).rpc<RenovacaoResumo[]>('fn_renovacao_resumo', { p_competencia: competencia })
  return r
}

export async function getRenovacaoHorizontes() {
  return (await getClient()).select<RenovacaoHorizonte>('vw_renovacao_horizontes', { order: [['ordem', 'asc']] })
}

export async function getIndices() {
  return (await getClient()).select<IndiceCorrecao>('indices_correcao', { order: [['competencia', 'asc']] })
}

export async function getPerfisRenovacao() {
  const c = await getClient()
  const [contratos, perfis, clientes] = await Promise.all([
    c.select<ContratoT>('contratos', { eq: { situacao: 'Ativo' }, order: [['vigencia_final', 'asc']] }),
    c.select<RenovacaoPerfil>('renovacao_perfil'),
    c.select<{ cnpj: string; nome: string }>('vw_clientes_resumo', { columns: 'cnpj,nome' }),
  ])
  const nomes = new Map(clientes.map((x) => [x.cnpj, x.nome]))
  const porContrato = new Map(perfis.map((p) => [p.numero_contrato, p]))
  return contratos.map((k) => ({ ...k, cliente: nomes.get(k.cnpj) ?? k.cnpj, perfil: porContrato.get(k.numero) ?? null }))
}

export async function getPerfisDoCliente(cnpj: string) {
  const c = await getClient()
  const contratos = await c.select<ContratoT>('contratos', { eq: { cnpj }, columns: 'numero' })
  if (!contratos.length) return []
  return c.select<RenovacaoPerfil>('renovacao_perfil', { in: { numero_contrato: contratos.map((k) => k.numero) } })
}

export async function salvarPerfilRenovacao(numero_contrato: string, v: { indice?: IndiceAplicado | null; tipo_pagamento?: TipoPagamento | null; modelo_renovacao?: ModeloRenovacao | null; observacoes?: string | null }) {
  const c = await getClient()
  const [atual] = await c.select<RenovacaoPerfil>('renovacao_perfil', { eq: { numero_contrato } })
  const base: RenovacaoPerfil = atual ?? { numero_contrato, indice: null, tipo_pagamento: null, modelo_renovacao: null, observacoes: null, isento_renovacao: false }
  const novo: RenovacaoPerfil = { ...base, ...v, numero_contrato }
  await c.upsert('renovacao_perfil', [novo], { onConflict: 'numero_contrato' })
}

export async function salvarIndices(linhas: IndiceCorrecao[]) {
  await (await getClient()).upsert('indices_correcao', linhas.map(({ indice, competencia, taxa }) => ({ indice, competencia, taxa })), { onConflict: 'indice,competencia' })
}

export async function abrirCiclosRenovacao(competencia: string) {
  return (await getClient()).rpc<number>('abrir_ciclos_renovacao', { p_competencia: competencia })
}

export interface ResultadoMoverEmMassa { movidos: number; ignorados: Array<{ contrato: string; motivo: string }> }
export async function moverRenovacoesEmMassa(competencia: string, contratos: string[], ate_ordem: number) {
  return (await getClient()).rpc<ResultadoMoverEmMassa>('mover_renovacoes_em_massa', { p_competencia: competencia, p_contratos: contratos, p_ate_ordem: ate_ordem })
}

export async function definirEtapaRenovacao(numero_contrato: string, competencia: string, etapa: string, feita: boolean) {
  await (await getClient()).rpc<void>('definir_etapa_renovacao', { p_contrato: numero_contrato, p_competencia: competencia, p_etapa: etapa, p_feita: feita })
}

export async function moverRenovacao(numero_contrato: string, competencia: string, ate_ordem: number) {
  await (await getClient()).rpc<void>('mover_renovacao', { p_contrato: numero_contrato, p_competencia: competencia, p_ate_ordem: ate_ordem })
}

export async function definirCxRenovacao(numero_contrato: string, competencia: string, v: { comunicacao: boolean; alterouIndice: boolean; alterouVencimento: boolean }) {
  await (await getClient()).rpc<void>('definir_cx_renovacao', {
    p_contrato: numero_contrato, p_competencia: competencia, p_comunicacao: v.comunicacao, p_alterou_indice: v.alterouIndice, p_alterou_vencimento: v.alterouVencimento,
  })
}

export async function atualizarCicloRenovacao(numero_contrato: string, competencia: string, v: {
  indice?: IndiceAplicado | null; tipo_pagamento?: TipoPagamento | null; modelo_renovacao?: ModeloRenovacao | null
  valor_novo_manual?: number | null; nova_vigencia?: string | null; observacoes?: string | null; isento_reajuste?: boolean
}) {
  await (await getClient()).update('renovacao_ciclos', v, { numero_contrato, competencia })
}

export interface EtapaFeita { etapa: string; feita_em: string; feita_por: string | null; origem: string }
export async function getEtapasFeitas(numero_contrato: string, competencia: string) {
  return (await getClient()).select<EtapaFeita>('renovacao_etapas_feitas', { eq: { numero_contrato, competencia }, order: [['feita_em', 'asc']] })
}
