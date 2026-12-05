import { describe, expect, it } from 'vitest'
import { parseAnuais, parseMeses, parsePeriodicidade } from './anuaisXlsx'

const SERIAL = { out24: 45566, nov24: 45597, dez24: 45627, jan25: 45658, fev25: 45689, mar25: 45717, abr25: 45748, mai25: 45778, jun25: 45809 }
const REL = [
  ['Situação', 'N° do Contrato', 'Cliente (Nome Fantasia)', 'Mês de faturamento', 'Valor Total dos Serviços', 'Tipo de Faturamento', 'Vendedor', 2026],
  ['Ativo', '2024/00001', 'CLIENTE A', 'MARÇO', 12000, 'A cada 12 meses (anual)', 'Fulano', 'ok'],
  ['Ativo', '2024/00002', 'CLIENTE B', 'OUTUBRO-ABRIL', 9000, 'A cada 6 meses (semestral)', 'Beltrano', null],
  ['Ativo', '2024/00003', 'CLIENTE C', 'JUNHO', 5000, 'A cada 12 meses (anual)', 'Ciclano', null],
]
const A = [
  ['FATURAMENTO 03/2025'],
  ['Contrato OMIE', 'COD_EMPRESA', 'COD_UNIDADE', 'UNIDADE', 'PLACAS'],
  [null, null, null, null, SERIAL.out24, SERIAL.nov24, SERIAL.dez24, SERIAL.jan25, SERIAL.fev25, SERIAL.mar25],
  ['2024/00001', 10, 100, 'Matriz', 60, 65, 65, 70, 70, 50],
  [null, null, 101, 'Filial', 45, 45, 45, 50, 50, 50],
  ['TOTAL PLACAS ATIVAS', null, null, null, 105, 110, 110, 120, 120, 100],
  ['COBRANÇA PLACA ADICIONAL', null, null, null, 50, 100, 100, 200, 200, 0],
  ['Pneus até 100 placas', 1500],
  ['Placa adicional', 10],
  [],
  ['FATURAMENTO 06/2025'],
  ['Contrato OMIE', 'COD_EMPRESA', 'COD_UNIDADE', 'UNIDADE', 'PLACAS'],
  [null, null, null, null, SERIAL.abr25, SERIAL.mai25, SERIAL.jun25],
  ['2024/00001', 10, 100, 'Matriz', 70, 70, 70],
  [null, null, 101, 'Filial', 50, 50, 50],
  ['TOTAL PLACAS ATIVAS', null, null, null, 120, 120, 120],
  ['COBRANÇA PLACA ADICIONAL', null, null, null, 150, 150, 150],
  ['Placa adicional', 10],
]
const B = [
  ['Contrato OMIE', 'COD_EMPRESA', 'COD_UNIDADE', 'UNIDADE', 'PLACAS'],
  [null, null, null, null, SERIAL.out24, SERIAL.nov24],
  ['2024/00002', 20, 200, 'Matriz', 10, 12],
  ['TOTAL PLACAS ATIVAS', null, null, null, 10, 12],
  ['COBRANÇA PLACA ADICIONAL', null, null, null, null, null],
  ['Paga apenas por Aferidor'],
]
const C = [
  ['Contrato OMIE', 'COD_EMPRESA', 'COD_UNIDADE', 'UNIDADE', 'PLACAS'],
  [null, null, null, null, SERIAL.out24, SERIAL.nov24],
  ['2024/00003', null, null, null, 30, 31],
  ['TOTAL PLACAS ATIVAS', null, null, null, 30, 31],
  ['COBRANÇA PLACA ADICIONAL', null, null, null, 0, 0],
]

describe('Contratos anuais: leitura da planilha de controle de placa adicional', () => {
  const r = parseAnuais({ 'RelaçãoGeral': REL, 'CLIENTE A': A, 'CLIENTE B': B, 'CLIENTE C': C } as never, '2026-10-19')
  it('lê os contratos da RelaçãoGeral (meses, periodicidade, valor) e o que já foi faturado no ano', () => {
    expect(r.erro).toBeUndefined()
    const c = Object.fromEntries(r.contratos.map((x) => [x.contrato, x]))
    expect(c['2024/00001']).toMatchObject({ cliente: 'CLIENTE A', meses_faturamento: [3], periodicidade_meses: 12, valor_total: 12000, situacao: 'Ativo' })
    expect(c['2024/00002']).toMatchObject({ meses_faturamento: [10, 4], periodicidade_meses: 6 })
    expect(r.faturados).toEqual([{ contrato: '2024/00001', competencia: '2026-03-01' }])
  })
  it('lê as unidades e as placas por mês, e guarda contrato sem código de unidade como “sem unidade” (0)', () => {
    expect(r.unidades.filter((u) => u.contrato === '2024/00001').map((u) => u.cod_unidade).sort()).toEqual([100, 101])
    expect(r.placas.find((p) => p.contrato === '2024/00001' && p.cod_unidade === 100 && p.competencia === '2025-01-01')?.placas).toBe(70)
    expect(r.unidades.find((u) => u.contrato === '2024/00003')?.cod_unidade).toBe(0)
    expect(r.avisos.join(' ')).toContain('não traz o código das unidades')
  })
  it('lê franquia e valor da placa adicional por vigência e deduz a franquia que a planilha realmente cobrou', () => {
    const cond = r.condicoes.filter((x) => x.contrato === '2024/00001')
    expect(cond[0]).toMatchObject({ vigencia_inicio: '2024-10-01', franquia_placas: 100, valor_placa_adicional: 10, origem: 'planilha' })
    // no segundo ciclo a planilha cobrou 150 com 120 placas a R$ 10: franquia efetiva 105
    expect(cond[1]).toMatchObject({ vigencia_inicio: '2025-04-01', franquia_placas: 105, valor_placa_adicional: 10, origem: 'deduzida' })
    expect(r.avisos.join(' ')).toContain('Confirme qual vale')
  })
  it('contrato que paga só aferidor não cobra placa adicional e não gera alerta de condições', () => {
    expect(r.contratos.find((x) => x.contrato === '2024/00002')?.cobra_adicional).toBe(false)
    expect(r.avisos.join(' ')).not.toContain('2024/00002 (CLIENTE B): franquia')
  })
  it('recusa arquivo sem a aba RelaçãoGeral', () => { expect(parseAnuais({ x: [['a']] } as never, '2026-10-19').erro).toContain('RelaçãoGeral') })
  it('interpreta meses e periodicidade', () => {
    expect(parseMeses('OUTUBRO-ABRIL')).toEqual([10, 4]); expect(parseMeses('Fevereiro')).toEqual([2]); expect(parseMeses('x')).toBeNull()
    expect(parsePeriodicidade('A cada 6 meses (semestral)')).toBe(6); expect(parsePeriodicidade('A cada 12 meses (anual)')).toBe(12); expect(parsePeriodicidade(null)).toBe(12)
  })
})
