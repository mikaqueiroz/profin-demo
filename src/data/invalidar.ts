import type { QueryClient } from '@tanstack/react-query'

/**
 * Invalidação de cache por DOMÍNIO. Quando uma tela grava algo que outras telas leem, use o helper do domínio
 * em vez de listar chaves à mão: cada helper conhece TODAS as telas que dependem daquele dado.
 *
 * Os prefixos casam pelo primeiro item da chave, então 'fat' pega ['fat','linhas',…], 'renov' pega 'renov-servicos'.
 * Só consultas ativas refazem a busca; as demais ficam marcadas como velhas.
 * `invalidar.test.ts` garante que todo prefixo daqui ainda existe em alguma queryKey do app (renomear uma chave sem
 * atualizar esta tabela quebra o teste em vez de deixar a tela velha em silêncio). Mapa: docs/INTERLIGACOES.md.
 */
export const DOMINIOS = {
  /** Cadastro de contratos/serviços: afeta cálculo, assiduidade, anuais, renovação, análise e KPIs. */
  contrato: ['contratos', 'fat', 'assiduidade', 'anuais', 'analise-fat', 'renovacao', 'renovacoes', 'renov', 'clientes', 'cliente', 'kpis', 'concessoes', 'descontos'],
  /** Cálculo de faturamento (itens, serviços, unidades, vínculos, conferência). */
  faturamento: ['fat', 'analise-fat', 'anuais', 'assiduidade', 'descontos'],
  /** Contratos anuais: o cálculo do mês depende do que foi marcado como faturado. */
  anuais: ['anuais', 'fat', 'analise-fat'],
  /** Concessões (pedido, decisão, finalização, aplicação): mexem no faturamento, no painel de descontos e no risco de churn. */
  concessao: ['concessoes', 'descontos', 'fat', 'analise-fat', 'churn', 'contratos'],
  /** Medição de placas: alimenta o cálculo do faturamento medido. */
  medicao: ['medicao', 'fat', 'analise-fat'],
  /** Assiduidade (ciente, justificativa, validação): contador do menu e KPIs. */
  assiduidade: ['assiduidade', 'kpis'],
  /** Cobrança (cartório, assessoria, protesto): a mesma nota aparece em Notas fiscais, Cartório, Pipeline, Assessoria, Perdas/PDD e Score. */
  cobranca: ['cartorio', 'titulos', 'pipeline', 'assessoria', 'perdas', 'pdd', 'score', 'kpis', 'faixas', 'cliente', 'churn', 'sla', 'previsao'],
  /** Performance de novos clientes (importação de tickets e edição). */
  performance: ['performance'],
} as const satisfies Record<string, readonly string[]>

const porPrefixo = (qc: QueryClient, prefixos: readonly string[]) =>
  qc.invalidateQueries({ predicate: (q) => { const k = q.queryKey[0]; return typeof k === 'string' && prefixos.some((p) => k === p || k.startsWith(`${p}-`)) } })

export const invalidarContrato = (qc: QueryClient) => porPrefixo(qc, DOMINIOS.contrato)
export const invalidarFaturamento = (qc: QueryClient) => porPrefixo(qc, DOMINIOS.faturamento)
export const invalidarAnuais = (qc: QueryClient) => porPrefixo(qc, DOMINIOS.anuais)
export const invalidarConcessao = (qc: QueryClient) => porPrefixo(qc, DOMINIOS.concessao)
export const invalidarMedicao = (qc: QueryClient) => porPrefixo(qc, DOMINIOS.medicao)
export const invalidarAssiduidade = (qc: QueryClient) => porPrefixo(qc, DOMINIOS.assiduidade)
export const invalidarCobranca = (qc: QueryClient) => porPrefixo(qc, DOMINIOS.cobranca)
export const invalidarPerformance = (qc: QueryClient) => porPrefixo(qc, DOMINIOS.performance)
