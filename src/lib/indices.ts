/**
 * Digitação manual das taxas de índice (acumulado em 12 meses, em %). Aceita "4,22", "4.22", "4,22%".
 * Protege contra erro de digitação: uma taxa fora de -10% … 30% quase sempre é vírgula no lugar errado
 * (ex.: "422345" em vez de "4,22345") e inflaria o valor de todos os contratos do índice.
 */
export const TAXA_MIN_PCT = -10
export const TAXA_MAX_PCT = 30

export type LeituraTaxa = { vazio: true } | { taxa: number } | { erro: string }

export function lerTaxaPercentual(texto: string): LeituraTaxa {
  const t = texto.trim().replace('%', '').replace(/\s/g, '')
  if (t === '') return { vazio: true }
  // "1.234,5" (milhar) não é esperado aqui; troca vírgula por ponto
  const n = Number(t.replace(',', '.'))
  if (!Number.isFinite(n)) return { erro: 'Número inválido' }
  if (n < TAXA_MIN_PCT || n > TAXA_MAX_PCT) return { erro: `Fora do esperado (${TAXA_MIN_PCT}% a ${TAXA_MAX_PCT}%) — confira a vírgula` }
  return { taxa: Math.round(n * 100000) / 10000000 }   // 7 casas: precisão divulgada pelo BCB; evita ruído de ponto flutuante
}

/** 0.0422345 → "4,2234" (sem zeros à direita), para exibir no campo. */
export const taxaParaTexto = (taxa: number | undefined | null): string =>
  taxa == null ? '' : (taxa * 100).toFixed(5).replace(/0+$/, '').replace(/\.$/, '').replace('.', ',')

/** Chave de célula "<índice>-<mês>" → { indice, mes }. O índice pode ter hífen (IGP-M): o mês é o que vem depois do ÚLTIMO hífen. */
export function separarChaveIndice(chave: string): { indice: string; mes: number } {
  const corte = chave.lastIndexOf('-')
  return { indice: chave.slice(0, corte), mes: Number(chave.slice(corte + 1)) }
}
