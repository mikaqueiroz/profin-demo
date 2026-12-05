export interface Coluna<T> {
  titulo: string
  valor: (row: T) => string | number | boolean | null | undefined
  largura?: number
}

/** Exporta qualquer lista para Excel. SheetJS é carregado sob demanda (fica fora do bundle inicial). */
export async function exportarXlsx<T>(arquivo: string, linhas: T[], colunas: Coluna<T>[], aba = 'ProFin') {
  const XLSX = await import('xlsx')
  const dados = [colunas.map((c) => c.titulo), ...linhas.map((l) => colunas.map((c) => c.valor(l) ?? ''))]
  const ws = XLSX.utils.aoa_to_sheet(dados)
  ws['!cols'] = colunas.map((c) => ({ wch: c.largura ?? Math.max(12, c.titulo.length + 2) }))
  const wb = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(wb, ws, aba)
  XLSX.writeFile(wb, `${arquivo}-${new Date().toISOString().slice(0, 10)}.xlsx`)
}

/** Exporta várias abas no mesmo arquivo (cada aba com as suas colunas). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AbaXlsx = { nome: string; linhas: any[]; colunas: Array<Coluna<any>> }
export const aba = <T,>(nome: string, linhas: T[], colunas: Coluna<T>[]): AbaXlsx => ({ nome, linhas, colunas })

export async function exportarXlsxAbas(arquivo: string, abas: AbaXlsx[]) {
  const XLSX = await import('xlsx')
  const wb = XLSX.utils.book_new()
  for (const a of abas) {
    const dados = [a.colunas.map((c) => c.titulo), ...a.linhas.map((l) => a.colunas.map((c) => c.valor(l) ?? ''))]
    const ws = XLSX.utils.aoa_to_sheet(dados)
    ws['!cols'] = a.colunas.map((c) => ({ wch: c.largura ?? Math.max(12, c.titulo.length + 2) }))
    XLSX.utils.book_append_sheet(wb, ws, a.nome.slice(0, 31))
  }
  XLSX.writeFile(wb, `${arquivo}-${new Date().toISOString().slice(0, 10)}.xlsx`)
}
