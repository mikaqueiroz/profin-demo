// Leitura de arquivos CSV (exportações do Opslog e do Omie) no mesmo formato de matriz que as planilhas Excel.
// A leitura automática de CSV da biblioteca de planilhas lê datas como mês/dia (01/12/2026 virava 12 de janeiro); aqui as datas ficam como texto e quem lê (paraData) interpreta dia/mês/ano.
import type { Matriz } from '@/lib/omie'

/** Decodifica em UTF-8 (com ou sem BOM); se o arquivo não for UTF-8 válido, em Windows-1252 (exportações antigas do Excel). */
export function decodificarCsv(bytes: ArrayBuffer): string {
  let texto: string
  try { texto = new TextDecoder('utf-8', { fatal: true }).decode(bytes) } catch { texto = new TextDecoder('windows-1252').decode(bytes) }
  return texto.charCodeAt(0) === 0xfeff ? texto.slice(1) : texto
}

const NUMERO = /^-?(0|[1-9]\d{0,14})(\.\d+)?$/

/** Número só quando é número de fato: códigos com zero à esquerda (CPF, CNPJ, número de nota) e textos longos continuam texto, como no Excel. */
const celula = (s: string): string | number | null => {
  if (s === '') return null
  return NUMERO.test(s) ? Number(s) : s
}

/** Quebra o texto do CSV em linhas e células. Aceita aspas (com "" dentro), vírgula ou ponto e vírgula, e fim de linha CRLF ou LF. */
export function lerCsvTexto(texto: string): Matriz {
  const primeira = texto.slice(0, texto.indexOf('\n') < 0 ? undefined : texto.indexOf('\n'))
  const sep = (primeira.match(/;/g) ?? []).length > (primeira.match(/,/g) ?? []).length ? ';' : ','
  const linhas: Matriz = []
  let linha: Array<string | number | null> = []
  let atual = ''; let aspas = false; let temAspas = false
  const fechaCelula = () => { linha.push(temAspas ? atual : celula(atual.trim())); atual = ''; temAspas = false }
  const fechaLinha = () => { fechaCelula(); if (!(linha.length === 1 && linha[0] === null)) linhas.push(linha); linha = [] }
  for (let i = 0; i < texto.length; i++) {
    const c = texto[i]
    if (aspas) {
      if (c === '"') { if (texto[i + 1] === '"') { atual += '"'; i++ } else aspas = false } else atual += c
    } else if (c === '"') { aspas = true; temAspas = true }
    else if (c === sep) fechaCelula()
    else if (c === '\n') fechaLinha()
    else if (c !== '\r') atual += c
  }
  if (atual !== '' || linha.length) fechaLinha()
  return linhas
}

export const lerCsv = (bytes: ArrayBuffer): Matriz => lerCsvTexto(decodificarCsv(bytes))
export const ehCsv = (f: { name: string; type?: string }): boolean => /\.csv$/i.test(f.name) || f.type === 'text/csv'
