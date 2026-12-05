import { describe, expect, it } from 'vitest'
import { rotuloNota, semNotaFiscal } from './notaFiscal'

describe('nota fiscal de título sem NF (chave DOC-)', () => {
  it('mostra "Doc 137" no lugar da chave técnica', () => {
    expect(rotuloNota('DOC-11111111000101-137')).toBe('Doc 137')
    expect(rotuloNota('DOC--137')).toBe('Doc 137')
    expect(rotuloNota('DOC-11111111000101-ABC-9')).toBe('Doc ABC-9')
  })
  it('nota fiscal de verdade não muda', () => {
    expect(rotuloNota('00001499')).toBe('00001499')
    expect(rotuloNota('1499')).toBe('1499')
    expect(rotuloNota('DOC137')).toBe('DOC137')
  })
  it('reconhece a chave e trata vazio', () => {
    expect(semNotaFiscal('DOC-11111111000101-137')).toBe(true)
    expect(semNotaFiscal('1499')).toBe(false)
    expect(semNotaFiscal(null)).toBe(false)
    expect(rotuloNota(null)).toBeNull()
    expect(rotuloNota('')).toBeNull()
  })
})
