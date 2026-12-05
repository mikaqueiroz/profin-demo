import { describe, expect, it } from 'vitest'
import { lerMesBaixa, parsePerdas } from './perdasXlsx'

const serial = (iso: string) => Math.round(Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) / 86400000) + 25569
const CAB = ['Situação', 'Nota Fiscal / Cupom Fiscal', 'Cliente (Nome Fantasia)', 'Previsão de Recebimento', 'Valor da Conta', 'Valor Líquido', 'Valor a Receber', 'data base', 'Vencimento', 'dif', 'Data de Emissão', 'DATA DE LANÇAMENTO BAIXA CONTÁBIL']
const L = (nf: unknown, cliente: string, valor: number | null, mes: unknown) => ['Atrasado', nf, cliente, '17/03/2025', valor, valor, valor, null, '17/03/2025', -300, '03/03/2025', mes]

describe('lerMesBaixa', () => {
  it('aceita data serial, mês por extenso (pt e en) e MM/AAAA', () => {
    expect(lerMesBaixa(serial('2026-01-26'), 2026)).toBe('2026-01-01')
    expect(lerMesBaixa('março', 2026)).toBe('2026-03-01')
    expect(lerMesBaixa(' January', 2026)).toBe('2026-01-01')
    expect(lerMesBaixa('setembro', 2026)).toBe('2026-09-01')
    expect(lerMesBaixa('03/2026', 2025)).toBe('2026-03-01')
    expect(lerMesBaixa('pago', 2026)).toBeNull()
  })
})

describe('parsePerdas', () => {
  const r = parsePerdas([CAB,
    L('18499', 'QQK', 531, serial('2026-01-26')),
    L('19296', 'MUTEC', 647.56, ' março'),
    L('18740', 'COLETURB', 590, 'pago'),
    L('18932', 'AGENZIA', 1000, 'abril'),
    L('18932', 'AGENZIA', 500, 'maio'),                      // baixa parcial: soma, vale o último mês
    [null, null, null, null, null, null, null, null, null, null, null, null],
  ])

  it('lê as notas, o valor e o mês da baixa (ano vem das células de data)', () => {
    expect(r.erro).toBeUndefined()
    expect(r.linhas.find((l) => l.nota_fiscal === '18499')).toMatchObject({ valor: 531, mes: '2026-01-01', cliente: 'QQK' })
    expect(r.linhas.find((l) => l.nota_fiscal === '19296')).toMatchObject({ mes: '2026-03-01' })
  })
  it('“pago” não conta como perda; nota repetida soma os valores', () => {
    expect(r.pagas).toEqual(['18740'])
    expect(r.linhas.map((l) => l.nota_fiscal)).not.toContain('18740')
    expect(r.linhas.find((l) => l.nota_fiscal === '18932')).toMatchObject({ valor: 1500, mes: '2026-05-01' })
  })
  it('totaliza por mês', () => {
    expect(r.porMes['2026-01-01']).toEqual({ qtd: 1, valor: 531 })
  })
  it('planilha de outro tipo gera erro claro', () => {
    expect(parsePerdas([['Título', 'Valor']]).erro).toMatch(/Cabeçalho não encontrado/)
  })
})
