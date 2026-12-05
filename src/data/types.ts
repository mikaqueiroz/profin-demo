// Tipos espelham as views/tabelas do banco (supabase/migrations). Datas chegam como 'YYYY-MM-DD'.

export type Role = 'admin' | 'analista' | 'cx' | 'gestao'

export const ROLE_LABEL: Record<Role, string> = {
  admin: 'Administrador',
  analista: 'Analista Financeiro',
  cx: 'CX',
  gestao: 'Gestão / Diretoria',
}

export interface Profile {
  id: string
  email: string
  nome: string | null
  role: Role
  ativo: boolean
}

export type Carteira = 'Bronze' | 'Silver' | 'Gold' | 'Diamond'
export type FaixaRisco = 'Baixo' | 'Médio' | 'Alto'
export type StatusTrabalho = 'sem_contato' | 'em_contato' | 'promessa' | 'negociacao' | 'acordo'
export type Canal = 'ligacao' | 'whatsapp' | 'email' | 'reuniao' | 'outro'
export type Retorno = 'atendeu' | 'nao_atendeu' | 'caixa_postal' | 'sem_resposta' | 'promessa' | 'contesta' | 'recusou' | 'pagou'

export interface ReguaEtapa {
  id: string
  ordem: number
  nome: string
  dias_min: number
  dias_max: number | null
  acao: string
  cor: string
}

export interface PipelineCliente {
  cnpj: string
  nome: string
  razao_social: string
  carteira: Carteira
  mrr: number
  situacao_contrato: 'Ativo' | 'Suspenso' | 'Cancelado' | null
  cliente_desde: string | null
  qtd_vencidos: number
  valor_vencido: number
  total_atualizado: number
  maior_atraso: number
  vencimento_mais_antigo: string
  qtd_cartorio: number
  qtd_assessoria: number
  recuperacao_judicial: boolean
  notas: string[] | null
  qtd_abertos: number
  valor_aberto: number
  etapa_id: string
  etapa_ordem: number
  etapa_nome: string
  acao_sugerida: string
  dias_na_etapa: number
  marcos: string[]
  score: number | null
  faixa_risco: FaixaRisco | null
  motivo_score: string | null
  ultimo_contato: string | null
  qtd_contatos: number
  dias_sem_contato: number | null
  status_trabalho: StatusTrabalho
  responsavel: string | null
  responsavel_nome: string | null
  proximo_contato: string | null
  promessa_data: string | null
  promessa_valor: number | null
  motivo: string | null
  bloqueio_previsto: boolean
  motivo_acao_hoje: string | null
  /** Só em “Em contato”: desde quando o cliente aguarda o retorno e há quantos dias. */
  em_contato_desde: string | null
  dias_aguardando_retorno: number | null
}

export interface TituloVencido {
  id_omie: string
  nota_fiscal: string | null
  numero_documento: string | null
  parcela: string | null
  cnpj: string
  cliente: string
  numero_contrato: string | null
  emissao: string | null
  vencimento: string
  dias_vencidos: number
  situacao: string
  valor_conta: number
  valor_a_receber: number
  multa: number
  juros: number
  custas: number
  honorarios: number
  total_atualizado: number
  em_cartorio: boolean
  cartorio_data_envio: string | null
  protestado_sustado: 'protestado' | 'sustado' | null
  enviado_assessoria: boolean
  recuperacao_judicial: boolean
  etapa_id: string
  etapa_nome: string
  etapa_ordem: number
  acao_sugerida: string
  /** Sinal por cor da lista de notas: assessoria, cartório aguardando protesto ou atenção (N dias sem cartório). Calculado no banco. */
  sinal?: 'assessoria' | 'cartorio' | 'atencao' | null
}

export interface Kpis {
  em_aberto_total: number
  inadimplencia_total: number
  total_atualizado: number
  qtd_titulos_vencidos: number
  qtd_clientes_inadimplentes: number
  inadimplencia_mes: number
  inadimplencia_30_180: number
  titulos_em_cartorio: number
  titulos_rj: number
  faturamento_12m: number
  taxa_inadimplencia: number | null
  clientes_ativos: number
  clientes_suspensos: number
  assiduidade_esperados: number
  assiduidade_faturados: number
  assiduidade_pendentes: number
  assiduidade_a_faturar: number
  assiduidade_justificados: number
  assiduidade_pct: number | null
  renovacao_vigentes: number
  renovacao_vencidas: number
  renovacao_vence_30: number
  renovacao_vence_60: number
  renovacao_pct: number | null
  meta_inadimplencia_mes: number
  meta_inadimplencia_total: number
  meta_inadimplencia_30_180: number
  meta_assiduidade: number
  meta_renovacao: number
  data_referencia: string
}

export interface FaixaAtraso { ordem: number; faixa: string; qtd_titulos: number; valor: number }

export interface Interacao {
  id: number
  cnpj: string
  data: string
  canal: Canal
  retorno: Retorno
  motivo: string | null
  proximo_contato: string | null
  promessa_data: string | null
  promessa_valor: number | null
  promessa_base: 'original' | 'atualizado' | 'outro' | null
  responsavel: string | null
  observacao: string | null
  /** Títulos (id do Omie) conversados no contato. */
  titulos: string[]
}

/** SLA de pagamento de um contato: o prazo combinado contra a data em que o pagamento dos títulos conversados entrou. */
export interface ContatoSla {
  interacao_id: number
  cnpj: string
  contato_em: string
  prazo_pagamento: string | null
  nfs: string[] | null
  qtd_titulos: number
  qtd_pagos: number
  pago_em: string | null
  prazo_dias: number | null
  dias_ate_pagamento: number | null
  dias_de_atraso: number | null
  situacao_sla: 'sem_prazo' | 'sem_titulo' | 'cumprido' | 'pago_com_atraso' | 'aguardando' | 'vencido'
}

export interface SlaResumo {
  dias: number
  contatos: number
  cumpridos: number
  pagos_com_atraso: number
  aguardando: number
  vencidos: number
  pct_cumprido: number | null
  media_dias_ate_pagamento: number | null
  media_dias_de_atraso: number | null
}

export interface Contrato {
  numero: string
  cnpj: string
  situacao: 'Ativo' | 'Suspenso' | 'Cancelado'
  dia_faturamento: number | null
  vigencia_inicial: string | null
  vigencia_final: string | null
  valor_mensal: number
  tipo_faturamento: string | null
  periodicidade_meses: number
  vendedor: string | null
}

export interface ClienteResumo {
  cnpj: string
  nome: string
  razao_social: string
  mrr: number
  situacao_contrato: string | null
  qtd_contratos: number
  cliente_desde: string | null
  carteira: Carteira
}

export interface TituloCliente {
  id_omie: string
  nota_fiscal: string | null
  numero_contrato: string | null
  situacao: string
  valor_conta: number
  valor_a_receber: number
  emissao: string | null
  vencimento: string
  ultimo_recebimento: string | null
  em_aberto: boolean
  vencido: boolean
  pago: boolean
  dias_vencidos: number
}

export type StatusAssiduidade = 'faturado' | 'justificado' | 'isento' | 'a_faturar' | 'pendente'

export interface AssiduidadeLinha {
  numero_contrato: string
  cnpj: string
  cliente: string
  dia_faturamento: number | null
  valor_mensal: number
  periodicidade_meses: number
  vendedor: string | null
  status: StatusAssiduidade
  qtd_titulos: number
  ultima_emissao: string | null
  nota_fiscal: string | null
  justificativa: string | null
  excecao_id: number | null
  validado_em: string | null
  motivo_validacao: string | null
}

export type TipoOcorrencia = 'nf_contrato_inexistente' | 'nf_contrato_inativo' | 'nf_sem_contrato' | 'multiplas_nfs'

export interface AssiduidadeOcorrencia {
  tipo: TipoOcorrencia
  referencia: string
  descricao: string
  cliente: string | null
  numero_contrato: string | null
  nota_fiscal: string | null
  valor: number | null
  ciente: boolean
  ciente_em: string | null
  nota_ciente: string | null
}

export interface RenovacaoLinha {
  numero_contrato: string
  cnpj: string
  cliente: string
  situacao: string
  vigencia_inicial: string | null
  vigencia_final: string
  valor_mensal: number
  vendedor: string | null
  status: 'renovado' | 'em_atraso'
  dias_para_vencer: number
  alerta: 'vencida' | 'vence_30' | 'vence_60' | null
  justificativa: string | null
}

export interface CartorioLinha {
  nota_fiscal: string
  data_envio: string | null
  valor_protesto: number | null
  data_protesto: string | null
  aceito: boolean | null
  protestado_sustado: 'protestado' | 'sustado' | null
  status_pagamento: string | null
  data_pagamento: string | null
  enviado_assessoria: boolean
  carta_anuencia: boolean
  observacao: string | null
  id_omie: string | null
  cnpj: string | null
  cliente: string | null
  vencimento: string | null
  valor_conta: number | null
  valor_a_receber: number | null
  situacao_titulo: string | null
  dias_vencidos: number
  titulo_pago: boolean
  numero_contrato: string | null
  titulo_encontrado: boolean
  lancado_perda: boolean
  perda: boolean
  perda_mes: string | null
  perda_valor: number | null
  situacao_grupo: 'perda' | 'cancelado' | 'pago' | 'parcial' | 'atrasado' | 'a_vencer' | 'outro'
  carta_situacao: 'emitida' | 'sustado' | 'perda' | 'pendente' | 'sem_carta'
  acao: 'emitir_carta' | 'confirmar_cancelamento' | null
}

export interface Parametro {
  chave: string
  valor: number
  descricao: string | null
  grupo: string
  vigente_desde: string
}

export interface SnapshotIndicadores {
  competencia: string
  indicadores: Record<string, number>
  fechado_em: string
}

export interface ImportacaoLog {
  id: number
  data: string
  origem: string
  arquivo: string | null
  registros: number
  duracao_ms: number | null
  status: 'sucesso' | 'erro' | 'parcial'
  erro: string | null
}

export interface AuditoriaLinha {
  id: number
  tabela: string
  registro: string | null
  acao: string
  antes: Record<string, unknown> | null
  depois: Record<string, unknown> | null
  usuario: string | null
  em: string
}

export interface ScoreLinha {
  cnpj: string
  score: number
  faixa: FaixaRisco
  motivo: string | null
  faturas_pagas: number
  faturas_atraso: number
  taxa_atraso: number
  vencidos: number
  valor_medio: number
}

// ── Renovação de contratos ──────────────────────────────────────────────────
export type IndiceNome = 'IGP-M' | 'IPCA' | 'INPC' | 'IPC'
export type IndiceAplicado = IndiceNome | 'Sem índice'
export const INDICES_NOMES: IndiceNome[] = ['IGP-M', 'IPCA', 'INPC', 'IPC']
export const INDICES_APLICAVEIS: IndiceAplicado[] = ['IGP-M', 'IPCA', 'INPC', 'IPC', 'Sem índice']
export type TipoPagamento = 'Pré-Pago' | 'Pós-Pago'
export type ModeloRenovacao = 'Automática' | 'Aditivo'
export type StatusRenovacao = 'nao_iniciado' | 'em_andamento' | 'renovado'

export interface RenovacaoEtapaDef { id: string; ordem: number; nome: string; so_aditivo: boolean }

export interface RenovacaoPerfil {
  numero_contrato: string
  indice: IndiceAplicado | null
  tipo_pagamento: TipoPagamento | null
  modelo_renovacao: ModeloRenovacao | null
  observacoes: string | null
  /** Isento de renovação: não abre ciclo, não gera perda de ganho nem alerta de prazo. */
  isento_renovacao?: boolean
}

export interface IndiceCorrecao { indice: IndiceNome; competencia: string; taxa: number; updated_at?: string; updated_by?: string | null }

export interface RenovacaoCiclo {
  numero_contrato: string
  /** Isenção de valor de renovação: renova só o período e o valor permanece (sem reajuste). */
  isento_reajuste: boolean
  competencia: string
  vigencia_final_original: string
  cnpj: string
  cliente: string
  carteira: Carteira | null
  situacao_contrato: string
  vendedor: string | null
  dias_para_vencer: number
  valor_antigo: number
  valor_novo: number | null
  valor_novo_manual: number | null
  valor_novo_aplicado: number | null
  taxa: number | null
  reajuste_pct: number | null
  ganho: number | null
  indice: IndiceAplicado | null
  tipo_pagamento: TipoPagamento | null
  modelo_renovacao: ModeloRenovacao | null
  nova_vigencia: string | null
  observacoes: string | null
  cx_comunicacao: boolean
  cx_alterou_indice: boolean
  cx_alterou_vencimento: boolean
  indice_pendente: boolean
  taxa_pendente: boolean
  perfil_incompleto: boolean
  obrigatorias: string[]
  concluidas: string[]
  etapa_atual: string | null
  etapa_atual_ordem: number | null
  total_obrigatorias: number
  total_feitas: number
  status: StatusRenovacao
  ultima_em: string | null
  ultima_por_nome: string | null
  omie_vigencia_atualizada: boolean
  omie_valor_atualizado: boolean
}

export interface RenovacaoResumo {
  total: number; renovados: number; em_andamento: number; nao_iniciados: number
  valor_antigo_total: number; valor_novo_total: number
  valor_antigo_renovado: number; valor_novo_renovado: number; variacao_renovado: number | null; sem_indice: number
}

export interface RenovacaoHorizonte { ordem: number; rotulo: string; qtd_contratos: number; valor_mensal: number }

export interface ContratoPerfilLinha extends Contrato {
  cliente: string
  perfil: RenovacaoPerfil | null
}
