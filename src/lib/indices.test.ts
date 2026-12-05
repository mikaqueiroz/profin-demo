import { describe, expect, it } from 'vitest'
import { lerTaxaPercentual, separarChaveIndice, taxaParaTexto } from './indices'

describe('taxas de índice digitadas à mão', () => {
  it('aceita vírgula, ponto e %', () => {
    expect(lerTaxaPercentual('4,22345')).toEqual({ taxa: 0.0422345 })
    expect(lerTaxaPercentual('4.22345')).toEqual({ taxa: 0.0422345 })
    expect(lerTaxaPercentual(' 4,22% ')).toEqual({ taxa: 0.0422 })
    expect(lerTaxaPercentual('-0,5')).toEqual({ taxa: -0.005 })
    expect(lerTaxaPercentual('0')).toEqual({ taxa: 0 })
  })
  it('campo vazio é "sem taxa", não zero', () => {
    expect(lerTaxaPercentual('')).toEqual({ vazio: true })
    expect(lerTaxaPercentual('   ')).toEqual({ vazio: true })
  })
  it('barra erro de digitação', () => {
    expect(lerTaxaPercentual('422345')).toHaveProperty('erro')
    expect(lerTaxaPercentual('42,2345')).toHaveProperty('erro')
    expect(lerTaxaPercentual('abc')).toHaveProperty('erro')
    expect(lerTaxaPercentual('-20')).toHaveProperty('erro')
  })
  it('exibe sem zeros à direita', () => {
    expect(taxaParaTexto(0.0422345)).toBe('4,22345')
    expect(taxaParaTexto(0)).toBe('0')
    expect(taxaParaTexto(undefined)).toBe('')
  })
})

describe('chave da célula de índice', () => {
  it('IGP-M tem hífen no nome: o mês vem depois do último hífen', () => {
    expect(separarChaveIndice('IGP-M-11')).toEqual({ indice: 'IGP-M', mes: 11 })
    expect(separarChaveIndice('IPCA-3')).toEqual({ indice: 'IPCA', mes: 3 })
  })
})
