// Colunas que podem ser escolhidas na exportação de contratos (além da planilha no modelo do Omie). Cada coluna sabe tirar o seu valor dos dados do contrato.
import { SINAL_CONTRATO, type ContratoEnvio, type ContratoLinha } from '@/data/contratosCad'
import type { DatasContrato } from '@/data/omiePadroes'
import { dateBR } from '@/lib/format'

/** Campos do próprio contrato que a lista não traz. */
export interface CamposContratoExport {
  numero: string; origem: string | null; dia_faturamento: number | null; tipo_faturamento: string | null; periodicidade_meses: number | null; vendedor: string | null; observacoes: string | null
  fidelidade_inicio: string | null; implantacao_valor: number | null; implantacao_faturar_em: string | null; cobranca_inicio: string | null; omie_extra: Record<string, string> | null
}
export interface PerfilRenovacaoExport { numero_contrato: string; indice: string | null; tipo_pagamento: string | null; modelo_renovacao: string | null; observacoes: string | null; isento_renovacao: boolean | null }
/** Tudo o que uma linha da exportação usa. */
export interface DadosExport { c: ContratoLinha; k?: CamposContratoExport; p?: PerfilRenovacaoExport; d?: DatasContrato; envio?: ContratoEnvio; servicos?: string }

type Valor = string | number | null | undefined
export interface ColunaExport { chave: string; titulo: string; grupo: string; valor: (x: DadosExport) => Valor; largura?: number; /** precisa buscar os serviços de cada contrato */ servicos?: boolean }

const data = (iso: string | null | undefined): string => (iso ? dateBR(iso) : '')
const sim = (v: boolean | null | undefined): string => (v ? 'Sim' : 'Não')

export const GRUPOS_EXPORT = ['Contrato', 'Renovação', 'Datas e prazos', 'Valores', 'Faturamento e cobrança', 'Serviços e unidades', 'Acompanhamento'] as const

export const COLUNAS_EXPORT: ColunaExport[] = [
  { grupo: 'Contrato', chave: 'numero', titulo: 'Contrato', valor: (x) => x.c.numero },
  { grupo: 'Contrato', chave: 'situacao', titulo: 'Situação', valor: (x) => x.c.situacao },
  { grupo: 'Contrato', chave: 'cliente', titulo: 'Cliente', valor: (x) => x.c.cliente, largura: 36 },
  { grupo: 'Contrato', chave: 'cnpj', titulo: 'CNPJ', valor: (x) => x.c.cnpj, largura: 20 },
  { grupo: 'Contrato', chave: 'empresas', titulo: 'Códigos das empresas (Opslog)', valor: (x) => x.c.empresas.join('; '), largura: 24 },
  { grupo: 'Contrato', chave: 'origem', titulo: 'Origem (Omie ou ProFin)', valor: (x) => (x.k?.origem === 'profin' ? 'ProFin' : x.k?.origem === 'omie' ? 'Omie' : x.envio ? (x.envio.origem === 'profin' ? 'ProFin' : 'Omie') : '') },
  { grupo: 'Contrato', chave: 'vendedor', titulo: 'Vendedor', valor: (x) => x.k?.vendedor },

  { grupo: 'Renovação', chave: 'indice', titulo: 'Índice de reajuste', valor: (x) => x.p?.indice ?? x.c.indice },
  { grupo: 'Renovação', chave: 'modelo_renovacao', titulo: 'Tipo de renovação', valor: (x) => x.p?.modelo_renovacao ?? x.c.modelo_renovacao },
  { grupo: 'Renovação', chave: 'tipo_pagamento', titulo: 'Pagamento (pré ou pós-pago)', valor: (x) => x.p?.tipo_pagamento },
  { grupo: 'Renovação', chave: 'isento_renovacao', titulo: 'Isento de renovação', valor: (x) => sim(x.p?.isento_renovacao) },
  { grupo: 'Renovação', chave: 'obs_renovacao', titulo: 'Observações da renovação', valor: (x) => x.p?.observacoes, largura: 40 },
  { grupo: 'Renovação', chave: 'proxima_renovacao', titulo: 'Próxima renovação', valor: (x) => data(x.d?.proxima_renovacao) },
  { grupo: 'Renovação', chave: 'dias_renovacao', titulo: 'Dias para a renovação', valor: (x) => x.d?.dias_renovacao },
  { grupo: 'Renovação', chave: 'proximo_reajuste', titulo: 'Próximo reajuste', valor: (x) => data(x.d?.proximo_reajuste) },
  { grupo: 'Renovação', chave: 'ultimo_reajuste', titulo: 'Último reajuste', valor: (x) => data(x.d?.ultimo_reajuste) },

  { grupo: 'Datas e prazos', chave: 'vigencia_inicial', titulo: 'Vigência inicial', valor: (x) => data(x.c.vigencia_inicial) },
  { grupo: 'Datas e prazos', chave: 'vigencia_final', titulo: 'Vigência final (Omie)', valor: (x) => data(x.c.vigencia_final) },
  { grupo: 'Datas e prazos', chave: 'prazo_inicial_meses', titulo: 'Prazo inicial (meses)', valor: (x) => x.d?.prazo_inicial_meses },
  { grupo: 'Datas e prazos', chave: 'prazo_inicial_fim', titulo: 'Fim do prazo inicial', valor: (x) => data(x.d?.prazo_inicial_fim) },
  { grupo: 'Datas e prazos', chave: 'renovacao_meses', titulo: 'Renovação automática (meses)', valor: (x) => x.d?.renovacao_meses },
  { grupo: 'Datas e prazos', chave: 'reajuste_meses', titulo: 'Reajuste a cada (meses)', valor: (x) => x.d?.reajuste_meses },
  { grupo: 'Datas e prazos', chave: 'aviso_dias', titulo: 'Aviso prévio (dias)', valor: (x) => x.d?.aviso_dias },
  { grupo: 'Datas e prazos', chave: 'fidelidade_meses', titulo: 'Fidelidade (meses)', valor: (x) => x.c.fidelidade_meses },
  { grupo: 'Datas e prazos', chave: 'fidelidade_fim', titulo: 'Fim da fidelidade', valor: (x) => data(x.c.fidelidade_fim) },

  { grupo: 'Valores', chave: 'valor_mensal', titulo: 'Valor mensal no cadastro (Omie)', valor: (x) => x.c.valor_mensal },
  { grupo: 'Valores', chave: 'valor_calculado', titulo: 'Valor calculado no último mês', valor: (x) => x.c.valor_calculado },
  { grupo: 'Valores', chave: 'diferenca', titulo: 'Diferença (calculado − cadastro)', valor: (x) => (x.c.valor_calculado != null ? Math.round((x.c.valor_calculado - x.c.valor_mensal) * 100) / 100 : null) },
  { grupo: 'Valores', chave: 'implantacao_valor', titulo: 'Implantação (valor)', valor: (x) => x.k?.implantacao_valor },
  { grupo: 'Valores', chave: 'implantacao_faturar_em', titulo: 'Implantação faturada em', valor: (x) => data(x.k?.implantacao_faturar_em) },

  { grupo: 'Faturamento e cobrança', chave: 'projeto_omie', titulo: 'Projeto no Omie', valor: (x) => x.c.projeto_omie },
  { grupo: 'Faturamento e cobrança', chave: 'dia_vencimento', titulo: 'Dia de vencimento da cobrança', valor: (x) => (x.k?.omie_extra?.dias_vencimento ? Number(x.k.omie_extra.dias_vencimento) || x.k.omie_extra.dias_vencimento : null) },
  { grupo: 'Faturamento e cobrança', chave: 'dia_faturamento', titulo: 'Dia de faturamento', valor: (x) => x.k?.dia_faturamento },
  { grupo: 'Faturamento e cobrança', chave: 'tipo_faturamento', titulo: 'Tipo de faturamento', valor: (x) => x.k?.tipo_faturamento },
  { grupo: 'Faturamento e cobrança', chave: 'periodicidade', titulo: 'Periodicidade (meses)', valor: (x) => x.k?.periodicidade_meses },
  { grupo: 'Faturamento e cobrança', chave: 'cobranca_inicio', titulo: 'Início da cobrança', valor: (x) => data(x.k?.cobranca_inicio) },

  { grupo: 'Serviços e unidades', chave: 'qtd_servicos', titulo: 'Serviços (quantidade)', valor: (x) => x.c.qtd_servicos },
  { grupo: 'Serviços e unidades', chave: 'qtd_unidades', titulo: 'Unidades (quantidade)', valor: (x) => x.c.qtd_unidades },
  { grupo: 'Serviços e unidades', chave: 'servicos', titulo: 'Serviços (código e nome)', valor: (x) => x.servicos, largura: 50, servicos: true },

  { grupo: 'Acompanhamento', chave: 'apontamentos', titulo: 'Apontamentos em aberto', valor: (x) => x.c.sinais.map((s) => SINAL_CONTRATO[s]?.rotulo ?? s).join('; '), largura: 36 },
  { grupo: 'Acompanhamento', chave: 'enviado_omie', titulo: 'Planilha enviada ao Omie em', valor: (x) => data(x.envio?.omie_planilha_em) },
  { grupo: 'Acompanhamento', chave: 'observacoes', titulo: 'Observações do contrato', valor: (x) => x.k?.observacoes, largura: 40 },
]

/** O que já vem marcado na primeira vez: os dados de identificação e o que o pedido mais usa (renovação e valores). */
export const COLUNAS_PADRAO = ['numero', 'situacao', 'cliente', 'cnpj', 'indice', 'modelo_renovacao', 'tipo_pagamento', 'proxima_renovacao', 'proximo_reajuste', 'vigencia_final', 'valor_mensal', 'projeto_omie']

/** Atalhos: conjuntos prontos de colunas. */
export const MODELOS_EXPORT: Array<{ rotulo: string; chaves: string[] }> = [
  { rotulo: 'Renovação', chaves: ['numero', 'situacao', 'cliente', 'cnpj', 'indice', 'modelo_renovacao', 'tipo_pagamento', 'isento_renovacao', 'vigencia_inicial', 'prazo_inicial_fim', 'proxima_renovacao', 'proximo_reajuste', 'ultimo_reajuste', 'valor_mensal'] },
  { rotulo: 'Faturamento', chaves: ['numero', 'situacao', 'cliente', 'cnpj', 'projeto_omie', 'dia_vencimento', 'dia_faturamento', 'tipo_faturamento', 'periodicidade', 'valor_mensal', 'valor_calculado', 'diferenca'] },
  { rotulo: 'Cadastro completo', chaves: COLUNAS_EXPORT.filter((c) => !c.servicos).map((c) => c.chave) },
]

export const colunasPorChave = (chaves: string[]): ColunaExport[] => COLUNAS_EXPORT.filter((c) => chaves.includes(c.chave))
