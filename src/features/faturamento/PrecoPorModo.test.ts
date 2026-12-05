import { describe, expect, it } from 'vitest'
import { valorFaixa } from './PrecoPorModo'

const f = (...x: Array<[number, number]>) => x.map(([qtd, valor], i) => ({ n: i + 1, qtd, valor }))

describe('valorFaixa (mesma regra do fat_preco)', () => {
  const duas = f([40, 400], [10000, 15])
  it('até o piso vale o piso nos dois jeitos', () => {
    expect(valorFaixa(duas, 40, 'SUBSTITUI')).toBe(400)
    expect(valorFaixa(duas, 40, 'ADICIONAL')).toBe(400)
    expect(valorFaixa(duas, 10, 'ADICIONAL')).toBe(400)
  })
  it('passou do piso: substitui cobra todas as placas, adicional só o excedente', () => {
    expect(valorFaixa(duas, 41, 'SUBSTITUI')).toBe(615)
    expect(valorFaixa(duas, 41, 'ADICIONAL')).toBe(415)
  })
  it('com três faixas o adicional cobra cada trecho na sua faixa', () => {
    const tres = f([40, 400], [60, 15], [10000, 12])
    expect(valorFaixa(tres, 100, 'ADICIONAL')).toBe(400 + 20 * 15 + 40 * 12)
    expect(valorFaixa(tres, 100, 'SUBSTITUI')).toBe(100 * 12)
  })
  it('primeira faixa por placa: até o limite cobra placas × valor da FX1', () => {
    const porPlaca = f([40, 10], [10000, 8])
    expect(valorFaixa(porPlaca, 30, 'SUBSTITUI', true)).toBe(300)
    expect(valorFaixa(porPlaca, 30, 'SUBSTITUI', false)).toBe(10)
    expect(valorFaixa(porPlaca, 41, 'SUBSTITUI', true)).toBe(328)
    expect(valorFaixa(porPlaca, 41, 'ADICIONAL', true)).toBe(408)
    expect(valorFaixa(porPlaca, 41, 'ADICIONAL', false)).toBe(18)
  })
  it('sem faixas não cobra', () => { expect(valorFaixa([], 50, 'ADICIONAL')).toBe(0) })
})
