import { describe, expect, it } from 'vitest'
import { lotesPorCliente, moeda, parseContratosPorServico } from './omieServicosXlsx'

const CAB = ['CNPJ/CPF', 'Cliente (Nome Fantasia)', 'Descrição do Serviço (completa)', 'Descrição do Serviço (resumida)', 'SRV00001', 'SRV00002', 'SRV00018', 'Total do Serviço']
const PIVO = [
  ['Contratos por Serviço'], [null, 'Filtros'], ['Situação', 'Ativo'], [], ['', '', '', '', 'Código do Serviço Cadastrado'], CAB,
  ['98.013.389/0001-04', 'TRANSNOVA', '010501 - Prometa: Módulo Checklist - FIXO ATÉ 80 PLACAS', 'Prometa: Módulo Checklist', null, 1304.71, null, 1304.71],
  [null, null, '010501 - Prometa: Módulo Gestão de Manutenção - PLACA ADICIONAL', 'Prometa: Módulo Gestão de Manutenção', null, null, 48.88, 48.88],
  ['98.083.863/0001-74', 'PETROSUL', '010501 - Prometa: Módulo Pneus', 'Prometa: Módulo Pneus', 'R$ 1.253,68', null, null, 1253.68],
  [null, null, null, null, null, null, null, 9999],
]

describe('parseContratosPorServico', () => {
  it('lê o pivô: leva CNPJ e cliente para as linhas seguintes e o valor da coluna do código SRV', () => {
    const r = parseContratosPorServico(PIVO as never)
    expect(r.erro).toBeUndefined()
    expect(r.linhas).toEqual([
      { cnpj: '98013389000104', cliente: 'TRANSNOVA', descricao: '010501 - Prometa: Módulo Checklist - FIXO ATÉ 80 PLACAS', resumo: 'Prometa: Módulo Checklist', codigo: 'SRV00002', valor: 1304.71 },
      { cnpj: '98013389000104', cliente: 'TRANSNOVA', descricao: '010501 - Prometa: Módulo Gestão de Manutenção - PLACA ADICIONAL', resumo: 'Prometa: Módulo Gestão de Manutenção', codigo: 'SRV00018', valor: 48.88 },
      { cnpj: '98083863000174', cliente: 'PETROSUL', descricao: '010501 - Prometa: Módulo Pneus', resumo: 'Prometa: Módulo Pneus', codigo: 'SRV00001', valor: 1253.68 },
    ])
    expect(r).toMatchObject({ clientes: 2, servicos: 3 })
  })
  it('avisa quando não é o relatório Contratos por Serviço', () => {
    expect(parseContratosPorServico([['a', 'b'], [1, 2]] as never).erro).toMatch(/Cabeçalho não encontrado/)
  })
})

describe('moeda', () => {
  it('entende número, formato brasileiro e americano', () => {
    expect([moeda(10.5), moeda('R$ 1.234,56'), moeda('R$ 1,234.56'), moeda('1.304'), moeda(''), moeda('x')]).toEqual([10.5, 1234.56, 1234.56, 1304, null, null])
  })
})

describe('lotesPorCliente', () => {
  const l = (cnpj: string, n: number) => Array.from({ length: n }, () => ({ cnpj, cliente: null, descricao: 'd', resumo: null, codigo: 'SRV00001', valor: 1 }))
  it('não quebra um cliente no meio do lote', () => {
    const lotes = lotesPorCliente([...l('1', 4), ...l('2', 4), ...l('3', 4)], 6)
    expect(lotes.map((x) => x.length)).toEqual([4, 4, 4])
    expect(lotesPorCliente([...l('1', 4), ...l('2', 4)], 10).map((x) => x.length)).toEqual([8])
    expect(lotesPorCliente(l('1', 9), 5).map((x) => x.length)).toEqual([9])   // um cliente maior que o lote fica inteiro
  })
})
