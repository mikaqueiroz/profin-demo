// Título sem nota fiscal (ex.: multa) é identificado no cartório por "DOC-<cnpj>-<documento>" (migration 0140).
// Esta chave é técnica: na tela mostre sempre o rótulo ("Doc 137"), nunca a chave.
const DOC = /^DOC-\d*-(.+)$/

/** A "nota fiscal" é, na verdade, a chave de um título sem NF? */
export const semNotaFiscal = (nf: string | null | undefined): boolean => !!nf && DOC.test(nf)

/** Texto para mostrar: a própria NF, ou "Doc 137" quando o título não tem nota fiscal. */
export const rotuloNota = (nf: string | null | undefined): string | null => {
  if (!nf) return null
  const m = DOC.exec(nf)
  return m ? `Doc ${m[1]}` : nf
}
