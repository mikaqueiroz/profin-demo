import { describe, expect, it } from 'vitest'
import { isoParaSerial, montarAbas, nomeAba, nomeArquivoMedicao, parsePlacas, serialParaISO, type PlacaMedicao } from './medicaoXlsx'

const CAB = ['NOME EMPRESA', 'NOME UNIDADE', 'STATUS_UNIDADE', 'USADA PARA', 'PLACA', 'MARCA', 'MODELO', 'TIPO', 'KM_ATUAL', 'DATA_HORA_CADASTRO']

describe('parsePlacas', () => {
  it('lê o relatório de placas do Opslog pelo nome do cabeçalho', () => {
    const r = parsePlacas([CAB, ['Lan7', 'Lan7 - ADM', true, 'OPERACIONAL', 'sqv4c18', 'RENAULT', 'KWID', 'FROTA LEVE', 82819, 45645.470138888886], ['Lan7', 'Link7', 'TRUE', 'apoio', 'TTO3J51', null, null, null, null, '03/09/2025 11:00']])
    expect(r.erro).toBeUndefined()
    expect(r.linhas[0]).toEqual({ empresa: 'Lan7', unidade: 'Lan7 - ADM', status_unidade: true, usada_para: 'OPERACIONAL', placa: 'SQV4C18', marca: 'RENAULT', modelo: 'KWID', tipo: 'FROTA LEVE', km_atual: 82819, cadastrado_em: '2024-12-19T11:17:00' })
    expect(r.linhas[1]).toMatchObject({ status_unidade: true, usada_para: 'APOIO', placa: 'TTO3J51', cadastrado_em: '2025-09-03T11:00:00' })
    expect(r).toMatchObject({ empresas: 1, unidades: 2, ignoradas: 0 })
  })
  it('ignora linhas sem empresa ou sem placa e linhas vazias', () => {
    const r = parsePlacas([CAB, ['A', 'U', true, 'OPERACIONAL', 'AAA1A11', '', '', '', null, null], [null, 'U', true, 'OPERACIONAL', 'BBB2B22'], ['A', 'U', true, 'OPERACIONAL', ''], [null, null, null]])
    expect(r.linhas).toHaveLength(1)
    expect(r.ignoradas).toBe(2)
  })
  it('avisa quando não é o relatório de placas', () => {
    expect(parsePlacas([['a', 'b'], [1, 2]]).erro).toMatch(/Cabeçalho não encontrado/)
  })
})

describe('datas do Excel', () => {
  it('converte o serial em relógio de parede e volta', () => {
    expect(serialParaISO(46226.57638888889)).toBe('2026-07-23T13:50:00')
    expect(isoParaSerial('2026-07-23T13:50:00')).toBeCloseTo(46226.57638888889, 6)
    expect(isoParaSerial('lixo')).toBeNull()
  })
})

describe('nomes de arquivo e de aba', () => {
  it('monta MEDIÇÃO - CLIENTE - MÊS_AA.xlsx sem caracteres proibidos', () => {
    expect(nomeArquivoMedicao('Cargo Prisma', '2026-11-01')).toBe('MEDIÇÃO - Cargo Prisma - NOV_26.xlsx')
    expect(nomeArquivoMedicao('A/B: "X"', '2027-01-01')).toBe('MEDIÇÃO - A B X - JAN_27.xlsx')
  })
  it('aba com até 31 caracteres, sem símbolos proibidos e sem repetir', () => {
    const usados = new Set<string>()
    expect(nomeAba('010001 - CEM Pátio Contagem / MG [x]', usados)).toBe('010001 - CEM Pátio Contagem MG')
    expect(nomeAba('010001 - CEM Pátio Contagem MG', usados)).toBe('010001 - CEM Pátio Contagem (2)')
    expect(nomeAba('', usados)).toBe('Unidade')
  })
})

describe('montarAbas', () => {
  const p = (unidade: string, placa: string): PlacaMedicao => ({ empresa: 'E', unidade, status_unidade: true, usada_para: 'OPERACIONAL', placa, marca: null, modelo: null, tipo: null, km_atual: null, cadastrado_em: null })
  const linhas = [p('Norte', 'A1'), p('Norte', 'A2'), p('Sul', 'B1')]
  it('uma aba “Página1” com tudo, como o relatório', () => {
    expect(montarAbas(linhas, false)).toEqual([{ nome: 'Página1', linhas }])
  })
  it('uma aba por unidade, na ordem em que aparecem', () => {
    const abas = montarAbas(linhas, true)
    expect(abas.map((a) => [a.nome, a.linhas.length])).toEqual([['Norte', 2], ['Sul', 1]])
  })
})

describe('planilhaExtrato', () => {
  it('monta o extrato no desenho da Fenix: linhas, total no fim e resumo por serviço ao lado', async () => {
    const XLSX = await import('xlsx')
    const { planilhaExtrato } = await import('./medicaoXlsx')
    const ws = planilhaExtrato(XLSX, [
      { unidade: 'AMB_NRI', servico: 'Prometa - Pilar Frota', modo: 'PLACA-FIXO', valor: 11.1, qtd_kit: null, qtd_placas: 274, total: 3041.4 },
      { unidade: 'AMB_NRI', servico: 'Comodato sonda de aferição', modo: 'POR KIT', valor: '644.05', qtd_kit: 1, qtd_placas: 274, total: '644.05' },
      { unidade: 'AMB_FOR', servico: 'Prometa - Pilar Frota', modo: 'PLACA-FIXO', valor: 11.1, qtd_kit: null, qtd_placas: 0, total: 0 },
    ])
    const m = XLSX.utils.sheet_to_json(ws, { header: 1, defval: null, raw: true }) as unknown[][]
    expect(m[0]?.slice(0, 6)).toEqual(['UNIDADE', 'VALOR', 'SERVIÇOS FATURADOS', 'QTD KIT', 'QTD PLACAS', 'TOTAL'])
    expect(m[1]?.slice(0, 6)).toEqual(['AMB_NRI', 11.1, 'Prometa - Pilar Frota', null, 274, 3041.4])
    expect(m[2]?.slice(0, 6)).toEqual(['AMB_NRI', 644.05, 'Comodato sonda de aferição', 1, 274, 644.05])
    expect(m[3]?.slice(0, 6)).toEqual(['AMB_FOR', 11.1, 'Prometa - Pilar Frota', null, '-', 0])
    expect(m[4]?.[0]).toBe('TOTAL')
    expect(ws.F5.f).toBe('SUM(F2:F4)')
    expect(ws.F5.v).toBeCloseTo(3685.45, 2)
    expect(ws.J2.v).toBe('Comodato sonda de aferição')
    expect(ws.K2.f).toBe('SUMIF(C:C,J2,F:F)')
    expect(ws.K3.v).toBeCloseTo(3041.4, 2)
    expect(ws.K4.f).toBe('SUM(K2:K3)')
    expect(ws['!merges']).toEqual([{ s: { r: 4, c: 0 }, e: { r: 4, c: 4 } }])
  })
})
