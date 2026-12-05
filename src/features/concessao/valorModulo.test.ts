import { describe, expect, it } from 'vitest'
import { valorMensalModulo } from './valorModulo'

const base = { valor_calculado: null, preco: null, kits: [] as Array<{ valor: number; qtd: number; isento: boolean }> }

describe('valorMensalModulo', () => {
  it('com o mês calculado usa o valor calculado', () => {
    expect(valorMensalModulo({ ...base, modo: 'PLACA-FAIXA', valor_calculado: 991.2, preco: { fx1_valor: 1190 } })).toBe(991.2)
  })
  it('sem unidades, serviço por faixa usa o valor da primeira faixa', () => {
    expect(valorMensalModulo({ ...base, modo: 'PLACA-FAIXA', preco: { fx1_qtd: 105, fx1_valor: 491.4, fx2_qtd: 10000, fx2_valor: 5 } })).toBe(491.4)
  })
  it('valor fixo e kits (sem os isentos) saem do cadastro', () => {
    expect(valorMensalModulo({ ...base, modo: 'VALOR FIXO', preco: { valor_fixo: 299 } })).toBe(299)
    expect(valorMensalModulo({ ...base, modo: 'POR KIT', kits: [{ valor: 590, qtd: 2, isento: false }, { valor: 500, qtd: 1, isento: true }] })).toBe(1180)
  })
  it('por placa ou por colaborador depende da quantidade: devolve nulo', () => {
    expect(valorMensalModulo({ ...base, modo: 'PLACA-FIXO', preco: { placa_fixo: 25 } })).toBeNull()
    expect(valorMensalModulo({ ...base, modo: 'COLABORADOR', preco: { placa_fixo: 3 } })).toBeNull()
  })
  it('sem cobrança vale zero e faixa sem valor devolve nulo', () => {
    expect(valorMensalModulo({ ...base, modo: 'SEM COBRANÇA' })).toBe(0)
    expect(valorMensalModulo({ ...base, modo: 'PLACA-FAIXA', preco: {} })).toBeNull()
  })
})
