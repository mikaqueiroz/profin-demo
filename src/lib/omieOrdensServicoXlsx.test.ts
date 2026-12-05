import { describe, expect, it } from 'vitest'
import { COLUNAS_OS_OMIE } from './omieOsModelo'
import { montarOrdensServicoOmie, previsaoOs } from './omieOrdensServicoXlsx'

const fiscal = { tributacao: 'Tributada Integralmente', cod_servico_municipal: '010701', cod_lc116: '1.07', nbs: '115013000', categoria_item: 'Serviços Prestados', aliq_iss: '2', reter_iss: 'Não', aliq_pis: '0.65', reter_pis: 'Sim', aliq_cofins: '3', reter_cofins: 'Sim', aliq_csll: '1', reter_csll: 'Sim', aliq_ir: '1.5', reter_ir: 'Sim', aliq_inss: '0', reter_inss: 'Não' }
const impl = { id: 7, contrato: '2026/00010', cnpj: '12345678000199', cliente: 'Cliente X', tipo: 'Módulo novo', modulo: 'Pneus', valor: 1500, faturar_em: '2026-12-01', observacao: 'módulo novo' }

describe('OS do Omie (implantação)', () => {
  it('mantém as 93 colunas do modelo e preenche uma OS por implantação', () => {
    expect(COLUNAS_OS_OMIE.length).toBe(93)
    const r = montarOrdensServicoOmie([impl], [{ numero: '2026/00010', vendedor: 'Ana', dia_faturamento: 10, projeto_omie: 'Variavel' }], { padroes: { categoria: 'Serviços Prestados', conta_corrente: 'Itaú' }, porContrato: {}, porServico: {}, porSrv: { SRV00010: fiscal } })
    expect(r.total).toBe(1); expect(r.valor).toBe(1500); expect(r.linhas[0].length).toBe(93); expect(r.chaves).toEqual(['IMPL-7'])
    const v = (t: string) => r.linhas[0][COLUNAS_OS_OMIE.findIndex((c) => c.titulo.startsWith(t))]
    expect(v('Cliente')).toBe('12.345.678/0001-99'); expect(v('Previsão de Faturamento')).toBe('10/12/2026'); expect(v('Número de Parcelas')).toBe(1)
    expect(v('Código do Serviço Municipal')).toBe('010701'); expect(v('Código do Serviço LC116')).toBe('1.07'); expect(v('Valor Unitário')).toBe(1500); expect(v('Nº do Contrato de Venda')).toBe('2026/00010')
    expect(v('Reter PIS')).toBe('Sim'); expect(v('Reter ISS')).toBe('Não'); expect(r.avisos).toEqual([])
  })
  it('avisa o que o Omie exige e não está definido', () => {
    const r = montarOrdensServicoOmie([impl], [], { padroes: {}, porContrato: {}, porServico: {} })
    expect(r.avisos[0]).toMatch(/Conta corrente/); expect(r.avisos[0]).toMatch(/Tributação/)
  })
  it('a previsão usa o dia de vencimento da cobrança; sem ele, o dia de faturamento', () => {
    const contratos = [{ numero: '2026/00010', vendedor: null, dia_faturamento: 10, projeto_omie: null }]
    const prev = (porContrato: Record<string, Record<string, string>>) => { const r = montarOrdensServicoOmie([impl], contratos, { padroes: {}, porContrato, porServico: {} }); return r.linhas[0][COLUNAS_OS_OMIE.findIndex((c) => c.titulo.startsWith('Previsão de Faturamento'))] }
    expect(prev({ '2026/00010': { tipo_vencimento: 'Fixar dia do mês (1 a 31)', dias_vencimento: '25' } })).toBe('25/12/2026')
    expect(prev({ '2026/00010': { dias_vencimento: '5' } })).toBe('05/12/2026')
    expect(prev({ '2026/00010': { tipo_vencimento: 'Dias após o faturamento', dias_vencimento: '30' } })).toBe('10/12/2026')
    expect(prev({})).toBe('10/12/2026')
  })
  it('a previsão respeita o último dia do mês', () => {
    expect(previsaoOs('2026-02-01', 31)).toBe('28/02/2026'); expect(previsaoOs('2026-12-01', null)).toBe('01/12/2026')
  })
})
