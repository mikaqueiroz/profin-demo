import { describe, expect, it } from 'vitest'
import { cnpjValido, cpfValido, documentoValido, numeroContratoPadrao, soDigitos } from './documento'

describe('documento (CNPJ/CPF)', () => {
  it('valida CNPJ pelos dígitos verificadores', () => {
    expect(cnpjValido('11.222.333/0001-81')).toBe(true)
    expect(cnpjValido('11222333000181')).toBe(true)
    expect(cnpjValido('11.222.333/0001-82')).toBe(false)
    expect(cnpjValido('00000000000000')).toBe(false)
    expect(cnpjValido('123')).toBe(false)
  })
  it('valida CPF pelos dígitos verificadores', () => {
    expect(cpfValido('529.982.247-25')).toBe(true)
    expect(cpfValido('52998224726')).toBe(false)
    expect(cpfValido('11111111111')).toBe(false)
  })
  it('documentoValido escolhe pelo tamanho', () => {
    expect(documentoValido('11.222.333/0001-81')).toBe(true)
    expect(documentoValido('529.982.247-25')).toBe(true)
    expect(documentoValido('1234')).toBe(false)
    expect(soDigitos('11.222.333/0001-81')).toBe('11222333000181')
  })
  it('reconhece o padrão do número do contrato', () => {
    expect(numeroContratoPadrao('2026/00123')).toBe(true)
    expect(numeroContratoPadrao('26/123')).toBe(false)
  })
})
