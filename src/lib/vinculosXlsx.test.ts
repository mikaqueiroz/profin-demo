import { describe, expect, it } from 'vitest'
import { parseVinculos } from './vinculosXlsx'

const CAB = ['Data Contrato', 'Projeto Omie', 'Código contrato', 'COD_EMPRESA', 'CLIENTE', 'COD_UNIDADE', 'UNIDADE', 'STATUS']

describe('parseVinculos', () => {
  it('lê código da empresa, da unidade, contrato e status pelo nome do cabeçalho', () => {
    const r = parseVinculos([CAB, [45042, 'Variavel', '2023/00013', 2, 'Avelar', 369, 'Cascavel', 'ativo'], [null, 'Validação', '-', 3, 'Orbita', 5, 'Teste', 'INATIVO']])
    expect(r.erro).toBeUndefined()
    expect(r.linhas).toEqual([
      { cod_empresa: 2, cod_unidade: 369, contrato: '2023/00013', status: 'ATIVO' },
      { cod_empresa: 3, cod_unidade: 5, contrato: null, status: 'INATIVO' },
    ])
    expect(r).toMatchObject({ unidades: 2, comContrato: 1, semContrato: 1 })
  })
  it('junta linhas repetidas e ignora linhas sem código de unidade', () => {
    const r = parseVinculos([CAB, [1, 'x', '2024/00001', 5, 'A', 10, 'U', 'ATIVO'], [1, 'x', '2024/00001', 5, 'A', 10, 'U', 'ATIVO'], [1, 'x', '2024/00001', 5, 'A', null, 'U', 'ATIVO']])
    expect(r.linhas).toHaveLength(1)
  })
  it('unidade com linha sem contrato e outra com contrato conta como com contrato', () => {
    const r = parseVinculos([CAB, [1, 'x', null, 5, 'A', 10, 'U', 'INATIVO'], [1, 'x', '2024/00001', 5, 'A', 10, 'U', 'ATIVO']])
    expect(r).toMatchObject({ unidades: 1, comContrato: 1, semContrato: 0 })
  })
  it('avisa quando faltam as colunas esperadas', () => {
    expect(parseVinculos([['a', 'b'], [1, 2]]).erro).toMatch(/Cabeçalho não encontrado/)
    expect(parseVinculos([['COD_EMPRESA', 'COD_UNIDADE'], [1, 2]]).erro).toMatch(/Código contrato/)
  })
})
