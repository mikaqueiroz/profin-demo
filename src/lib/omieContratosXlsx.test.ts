import { describe, expect, it } from 'vitest'
import { COLUNAS_OMIE } from './omieModelo'
import { montarModeloOmie, PADROES_OMIE, type LinhaContratoOmie } from './omieContratosXlsx'

const base: LinhaContratoOmie = { contrato: '2026/00123', cnpj: '12345678000195', cliente: 'Cliente SA', razao_social: 'Cliente SA', situacao: 'Ativo', vigencia_inicial: '2026-01-01', vigencia_final: '2026-12-31',
  dia_faturamento: 5, tipo_faturamento: null, periodicidade_meses: 1, vendedor: 'Fulano', projeto_omie: 'Variavel', observacoes: 'obs', codigo_produto: 'SRV00002', produto: 'Checklist', modo: 'PLACA-FIXO',
  quantidade: 1, valor_unitario: 518, valor_total: 518, origem_valor: 'calculado' }
const idx = (t: string) => COLUNAS_OMIE.findIndex((c) => c.titulo.startsWith(t))

describe('planilha de importação do Omie', () => {
  it('segue as 83 colunas do modelo v1.5.1', () => { expect(COLUNAS_OMIE).toHaveLength(83); expect(COLUNAS_OMIE[0].titulo).toBe('Código de Integração'); expect(COLUNAS_OMIE[82].titulo).toBe('País') })
  const padroes = { ...PADROES_OMIE, contaCorrente: 'Itaú', diasVencimento: '20', tributacao: 'Tributável', codServicoMunicipal: '0162', codLC116: '17.01' }
  it('monta uma linha por serviço com o cabeçalho do contrato repetido', () => {
    const r = montarModeloOmie([base, { ...base, codigo_produto: 'SRV00008', produto: 'Comodato', modo: 'POR KIT', quantidade: 10, valor_unitario: 100, valor_total: 1000, origem_valor: 'kit' }, { ...base, codigo_produto: 'SRV00008', quantidade: 1, valor_unitario: 120, valor_total: 120, origem_valor: 'kit' }], padroes)
    expect(r.linhas).toHaveLength(3); expect(r.contratos).toBe(1); expect(r.servicos).toBe(3)
    const l = r.linhas[0]
    expect(l[idx('Cliente')]).toBe('12.345.678/0001-95'); expect(l[idx('Nº do Contrato')]).toBe('2026/00123'); expect(l[idx('Vigência Inicial')]).toBe('01/01/2026'); expect(l[idx('Vigência Final')]).toBe('31/12/2026')
    expect(l[idx('Dia de Faturamento')]).toBe(5); expect(l[idx('Tipo de Faturamento')]).toBe('Todo Mês (mensal)'); expect(l[idx('Projeto')]).toBe('Variavel'); expect(l[idx('Conta Corrente')]).toBe('Itaú')
    expect(l[idx('Quantidade')]).toBe(1); expect(l[idx('Valor Mensal Unitário')]).toBe(518); expect(l[idx('Código de Integração do Item')]).toBe('2026/00123-SRV00002'); expect(l[idx('Descrição do Serviço')]).toBe('SRV00002 - Checklist')
    expect(r.linhas[1][idx('Quantidade')]).toBe(10); expect(r.linhas[1][idx('Valor Mensal Unitário')]).toBe(100)
    expect(r.linhas[2][idx('Código de Integração do Item')]).toBe('2026/00123-SRV00008-2')   // dois valores de kit no mesmo serviço: códigos de item distintos
    expect(r.avisos).toEqual([])
  })
  it('avisa o que falta: dia de faturamento, valor, serviço e obrigatórios do Omie em branco', () => {
    const r = montarModeloOmie([{ ...base, dia_faturamento: null, valor_unitario: null, origem_valor: 'sem_valor' }, { ...base, contrato: '2026/00124', codigo_produto: null, produto: null, modo: null, quantidade: null, valor_unitario: null, valor_total: null, origem_valor: null }], PADROES_OMIE)
    expect(r.avisos.join(' ')).toMatch(/sem dia de faturamento/); expect(r.avisos.join(' ')).toMatch(/sem serviço/); expect(r.avisos.join(' ')).toMatch(/sem valor/); expect(r.avisos.join(' ')).toMatch(/Conta corrente/)
    expect(r.linhas[1][idx('Código de Integração do Item')]).toBe('')   // contrato sem serviço sai só com o cabeçalho
  })
  it('converte a periodicidade para o tipo de faturamento do Omie', () => {
    expect(montarModeloOmie([{ ...base, periodicidade_meses: 3 }], padroes).linhas[0][idx('Tipo de Faturamento')]).toBe('A cada 3 meses (trimestral)')
    expect(montarModeloOmie([{ ...base, periodicidade_meses: 12 }], padroes).linhas[0][idx('Tipo de Faturamento')]).toBe('A cada 12 meses (anual)')
  })
})

describe('padrões e exceções do Omie (serviço > contrato > padrão)', () => {
  const base = { contrato: '2026/00001', cnpj: '98013389000104', cliente: 'X', razao_social: 'X Ltda', situacao: 'Ativo', vigencia_inicial: '2026-01-01', vigencia_final: '2027-01-01', dia_faturamento: 5, tipo_faturamento: null, periodicidade_meses: 1, vendedor: null, projeto_omie: null, observacoes: null, modo: null, quantidade: 1, valor_total: 100, origem_valor: null }
  const dados = [{ ...base, codigo_produto: 'SRV00001', produto: 'Pneus', valor_unitario: 100 }, { ...base, codigo_produto: 'SRV00002', produto: 'Checklist', valor_unitario: 50 }, { ...base, contrato: '2026/00002', codigo_produto: null, produto: null, valor_unitario: null }]
  const col = (t: string) => COLUNAS_OMIE.findIndex((c) => c.titulo.startsWith(t))
  it('preenche as colunas do Omie com o cadastrado e respeita a ordem de precedência', () => {
    const extras = {
      padroes: { conta_corrente: 'Itaú Unibanco', dias_vencimento: '10', tributacao: 'Tributado no município', cod_servico_municipal: '1.05', cod_lc116: '1.05', aliq_iss: '2', enviar_boleto: 'Não' },
      porContrato: { '2026/00001': { enviar_boleto: 'Sim', contato: 'Maria' } },
      porServico: { '2026/00001|SRV00002': { aliq_iss: 5, reter_iss: 'Sim' } },
    }
    const r = montarModeloOmie(dados, PADROES_OMIE, extras)
    expect(r.avisos.some((a) => /Obrigatórios do Omie/.test(a))).toBe(false)
    const [s1, s2, semServico] = r.linhas
    expect(s1[col('Conta Corrente')]).toBe('Itaú Unibanco'); expect(s1[col('Número de Dias / Dia do Mês')]).toBe(10)
    expect(s1[col('Enviar também o Boleto')]).toBe('Sim'); expect(s1[col('Contato')]).toBe('Maria')      // contrato > padrão
    expect(s1[col('% Alíquota do ISS')]).toBe(2); expect(s2[col('% Alíquota do ISS')]).toBe(5); expect(s2[col('Reter ISS')]).toBe('Sim')   // serviço > padrão
    expect(s1[col('Reter ISS')]).toBe('')
    expect(semServico[col('Conta Corrente')]).toBe('Itaú Unibanco'); expect(semServico[col('Enviar também o Boleto')]).toBe('Não')            // cabeçalho sem serviço: só campos de contrato
    expect(semServico[col('% Alíquota do ISS')]).toBe(''); expect(semServico[col('Tributação do Serviço')]).toBe('')
  })
  it('avisa os obrigatórios do Omie que ninguém definiu', () => {
    const r = montarModeloOmie(dados, PADROES_OMIE, { padroes: { conta_corrente: 'Itaú' }, porContrato: {}, porServico: {} })
    expect(r.avisos.find((a) => /Obrigatórios do Omie/.test(a))).toMatch(/Dias de vencimento.*Tributação do serviço.*Código do serviço municipal.*Código LC116/)
    expect(r.avisos.find((a) => /Obrigatórios do Omie/.test(a))).not.toMatch(/Conta corrente/)
  })
})

describe('padrão do Omie por serviço (implantação com dados fiscais próprios)', () => {
  const base = { contrato: '2026/00001', cnpj: '98013389000104', cliente: 'X', razao_social: 'X Ltda', situacao: 'Ativo', vigencia_inicial: '2026-01-01', vigencia_final: '2027-01-01', dia_faturamento: 5, tipo_faturamento: null, periodicidade_meses: 1, vendedor: null, projeto_omie: null, observacoes: null, modo: null, quantidade: 1 }
  const dados = [{ ...base, codigo_produto: 'SRV00001', produto: 'Pneus', valor_unitario: 100, valor_total: 100, origem_valor: null }, { ...base, codigo_produto: 'SRV00010', produto: 'Implantação', valor_unitario: 990, valor_total: 990, origem_valor: 'implantacao' }]
  const col = (t: string) => COLUNAS_OMIE.findIndex((c) => c.titulo.startsWith(t))
  const padroes = { conta_corrente: 'Itaú', dias_vencimento: '30', tributacao: 'Tributada Integralmente', cod_servico_municipal: '100501', cod_lc116: '1.05' }
  it('a implantação usa o padrão do serviço (SRV00010) e os demais usam o geral', () => {
    const r = montarModeloOmie(dados, PADROES_OMIE, { padroes, porContrato: {}, porServico: {}, porSrv: { SRV00010: { cod_lc116: '1.07', cod_servico_municipal: '100701', reter_pis: 'Sim' } } })
    const [pneus, impl] = r.linhas
    expect(pneus[col('Código do Serviço LC116')]).toBe('1.05'); expect(pneus[col('Reter PIS')]).toBe('')
    expect(impl[col('Código do Serviço LC116')]).toBe('1.07'); expect(impl[col('Código do Serviço Municipal')]).toBe('100701'); expect(impl[col('Reter PIS')]).toBe('Sim')
    expect(impl[col('Tributação do Serviço')]).toBe('Tributada Integralmente')     // o que o padrão do serviço não define vem do geral
    expect(impl[col('Valor Mensal Unitário')]).toBe(990)
  })
  it('a exceção do serviço no contrato vale mais que o padrão do serviço', () => {
    const r = montarModeloOmie(dados, PADROES_OMIE, { padroes, porContrato: {}, porServico: { '2026/00001|SRV00010': { cod_lc116: '1.09' } }, porSrv: { SRV00010: { cod_lc116: '1.07' } } })
    expect(r.linhas[1][col('Código do Serviço LC116')]).toBe('1.09')
  })
})
