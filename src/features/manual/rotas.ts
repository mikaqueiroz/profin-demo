// Ligação entre as telas do ProFin e as seções do manual. Fica separado do conteúdo para o cabeçalho das telas poder usar sem carregar o manual inteiro.

/** Rota da tela → seção do manual (slug). */
export const SLUG_POR_ROTA: Record<string, string> = {
  '/': 'dashboard',
  '/contratos/novo': 'cadastrar-contrato',
  '/contratos': 'contratos',
  '/pipeline': 'pipeline',
  '/notas-fiscais': 'notas-fiscais',
  '/cartorio': 'cartorio',
  '/assessoria': 'assessoria',
  '/perdas': 'perdas-pdd',
  '/score': 'score',
  '/performance': 'performance-novos',
  '/faturamento': 'faturamento-mes',
  '/renovacoes': 'renovacoes',
  '/calculo-faturamento': 'calculo-faturamento',
  '/analise-faturamento': 'analise-faturamento',
  '/contratos-anuais': 'contratos-anuais',
  '/descontos': 'descontos',
  '/medicoes': 'medicoes',
  '/fechamento': 'fechamento',
  '/fechamento-contabil': 'fechamento-contabil',
  '/apuracao-impostos': 'apuracao-impostos',
  '/importacoes': 'importacoes',
  '/integridade': 'integridade',
  '/configuracoes': 'configuracoes',
}

/** Ordem dos grupos no índice do manual. */
export const ORDEM_GRUPOS = ['Começar', 'Início', 'Contratos e serviços', 'Cobrança', 'Assiduidade', 'Faturamento', 'Gestão']

/** Ordem das seções dentro do manual (a do menu, com a parte geral na frente). */
export const ORDEM_SLUGS = [
  'primeiros-passos', 'perfis', 'rotina-do-mes',
  'dashboard',
  'cadastrar-contrato', 'contratos',
  'pipeline', 'notas-fiscais', 'cartorio', 'assessoria', 'perdas-pdd', 'score', 'performance-novos',
  'faturamento-mes', 'renovacoes',
  'calculo-faturamento', 'analise-faturamento', 'contratos-anuais', 'descontos', 'medicoes',
  'fechamento', 'fechamento-contabil', 'apuracao-impostos', 'importacoes', 'integridade', 'configuracoes',
]
