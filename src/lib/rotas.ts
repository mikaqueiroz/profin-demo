// Único lugar que monta URLs internas com parâmetros. Use estes helpers em vez de montar a string à mão.
const qs = (o: Record<string, string | null | undefined>) => {
  const p = new URLSearchParams()
  for (const [k, v] of Object.entries(o)) if (v) p.set(k, v)
  const s = p.toString()
  return s ? `?${s}` : ''
}

/** Cálculo de faturamento, focado em um contrato (e competência AAAA-MM-01, opcional). */
export const rotaCalculo = (o: { contrato?: string | null; competencia?: string | null; busca?: string | null } = {}) =>
  `/calculo-faturamento${qs(o)}`

/** Ficha do contrato (abre o painel em /contratos). */
export const rotaContrato = (numero: string) => `/contratos${qs({ abrir: numero })}`

/** Pipeline de cobrança já filtrado por CNPJ/nome. */
export const rotaPipeline = (busca?: string | null) => `/pipeline${qs({ busca })}`

/** Renovação de um contrato/competência (abre o painel da renovação). */
export const rotaRenovacao = (contrato: string, competencia: string) =>
  `/renovacoes${qs({ aba: 'pipeline', renovacao: `${contrato}|${competencia}` })}`

/** Descontos e isenções: registro de casos já filtrado por contrato/CNPJ/cliente. */
export const rotaDescontos = (busca?: string | null) => `/descontos${qs({ aba: busca ? 'registro' : undefined, busca })}`

/** Contratos anuais: aba "contratos" já filtrada. */
export const rotaAnuais = (busca?: string | null) => `/contratos-anuais${qs({ aba: busca ? 'contratos' : undefined, busca })}`

/** Cartório já filtrado pela nota fiscal (ligação com a aba Notas fiscais). */
export const rotaCartorio = (notaFiscal: string) => `/cartorio${qs({ busca: notaFiscal })}`

/** Notas fiscais já filtradas pela nota (ligação com a aba Cartório). */
export const rotaNotasFiscais = (notaFiscal: string) => `/notas-fiscais${qs({ busca: notaFiscal })}`

export const rotaAba = (rota: string, aba: string) => `${rota}${qs({ aba })}`
