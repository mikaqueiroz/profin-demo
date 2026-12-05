/** Só os dígitos de um CNPJ ou CPF. */
export const soDigitos = (s: string) => s.replace(/\D/g, '')

const dv = (base: number[], pesos: number[]) => {
  const soma = base.reduce((a, n, i) => a + n * pesos[i], 0)
  const r = soma % 11
  return r < 2 ? 0 : 11 - r
}

/** CNPJ (14 dígitos) com os dois dígitos verificadores corretos. */
export function cnpjValido(valor: string): boolean {
  const d = soDigitos(valor)
  if (d.length !== 14 || /^(\d)\1{13}$/.test(d)) return false
  const n = [...d].map(Number)
  const d1 = dv(n.slice(0, 12), [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2])
  const d2 = dv(n.slice(0, 13), [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2])
  return n[12] === d1 && n[13] === d2
}

/** CPF (11 dígitos) com os dois dígitos verificadores corretos. */
export function cpfValido(valor: string): boolean {
  const d = soDigitos(valor)
  if (d.length !== 11 || /^(\d)\1{10}$/.test(d)) return false
  const n = [...d].map(Number)
  const d1 = dv(n.slice(0, 9), [10, 9, 8, 7, 6, 5, 4, 3, 2])
  const d2 = dv(n.slice(0, 10), [11, 10, 9, 8, 7, 6, 5, 4, 3, 2])
  return n[9] === d1 && n[10] === d2
}

/** CNPJ ou CPF válido, conforme o tamanho. */
export const documentoValido = (valor: string) => (soDigitos(valor).length === 14 ? cnpjValido(valor) : cpfValido(valor))

/** Número de contrato no padrão do Omie: ano/sequencial de 5 dígitos (ex.: 2026/00123). */
export const numeroContratoPadrao = (n: string) => /^\d{4}\/\d{5}$/.test(n.trim())
