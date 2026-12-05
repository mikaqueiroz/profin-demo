import { describe, expect, it } from 'vitest'
import { lotesPorContrato, parseServicosPorContrato } from './omieServicosXlsx'

const CAB = ['Contrato', 'Cliente (Nome Fantasia)', 'Descrição do Serviço (completa)', 'Quantidade de Itens', 'Valor Unitário', 'Total do Serviço']
const REL = [
  ['Contratos por Serviço'], ['', 'Filtros'], ['Situação', 'Ativo'], [], CAB,
  ['2019/00005', 'AVELAR - Santa Cruz do Sul', '010501 - Comodato sonda de aferição', 1, 643.69, 643.69],
  ['', '', '010501 - Gestão de Multas - Placa ativa e monitorada', 27, 6.14, 165.78],
  ['', '', '010501 - Prometa: Módulo Pneus - ATÉ 43 PLACAS', 1, 338.21, 338.21],
  ['2019/00006', 'AVELAR - Santa Maria', '010501 - Comodato sonda de aferição', 1, 643.69, 643.69],
  ['', '', '010701 - Implantação', 1, 990, 990],
  ['Total geral', '', '', 38470.1, 1115243.06, 1825842.12],
]

describe('relatório Contratos por Serviço com número do contrato', () => {
  it('repete contrato e cliente nas linhas de serviço e para no “Total geral”', () => {
    const p = parseServicosPorContrato(REL as never)
    expect(p.erro).toBeUndefined()
    expect(p.contratos).toBe(2)
    expect(p.linhas).toHaveLength(5)
    expect(p.linhas[1]).toEqual({ contrato: '2019/00005', cliente: 'AVELAR - Santa Cruz do Sul', descricao: '010501 - Gestão de Multas - Placa ativa e monitorada', qtd: 27, unitario: 6.14, total: 165.78, codigo: null })
    expect(p.linhas[3].contrato).toBe('2019/00006')
  })
  it('exige a quantidade e o valor unitário (sem eles não dá para ler a faixa)', () => {
    const sem = [['Contrato', 'Cliente (Nome Fantasia)', 'Descrição do Serviço (completa)', 'Total do Serviço'], ['2019/00005', 'X', '010501 - Prometa: Módulo Pneus', 100]]
    expect(parseServicosPorContrato(sem as never).erro).toMatch(/Quantidade de Itens/)
    expect(parseServicosPorContrato([['a', 'b'], [1, 2]] as never).erro).toMatch(/Cabeçalho não encontrado/)
  })
  it('divide em lotes sem quebrar um contrato no meio', () => {
    const linhas = parseServicosPorContrato(REL as never).linhas
    const lotes = lotesPorContrato(linhas, 3)
    expect(lotes.map((l) => l.length)).toEqual([3, 2])
    expect(new Set(lotes[0].map((l) => l.contrato)).size).toBe(1)
  })
})

describe('coluna “Código do Serviço Cadastrado”', () => {
  it('lê o SRV de cada linha (em branco quando o Omie não tem o código)', () => {
    const cab = ['Contrato', 'Cliente (Nome Fantasia)', 'Código do Serviço Cadastrado', 'Descrição do Serviço (completa)', 'Quantidade de Itens', 'Valor Unitário', 'Total do Serviço']
    const p = parseServicosPorContrato([cab, ['2019/00005', 'AVELAR', 'SRV00001', '010501 - Prometa: Módulo Pneus', 31, 10.91, 338.21], ['', '', null, '010501 - Prometa: Módulo Pneus - ISENTO', 1, 0.01, 0.01], ['', '', 'srv00008', '010501 - Comodato sonda de aferição', 1, 643.69, 643.69]] as never)
    expect(p.erro).toBeUndefined()
    expect(p.linhas.map((l) => l.codigo)).toEqual(['SRV00001', null, 'SRV00008'])
    expect(p.linhas[1].descricao).toContain('ISENTO')
  })
})
