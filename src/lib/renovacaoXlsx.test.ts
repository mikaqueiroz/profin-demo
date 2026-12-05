import { describe, expect, it } from 'vitest'
import { competenciaDaAba, mapIndice, parsePlanilhaRenovacao } from './renovacaoXlsx'

const SERIAL = (y: number, m: number, d: number) => Math.round((Date.UTC(y, m - 1, d) - Date.UTC(1899, 11, 30)) / 86400000)

const H_OUT = ['Situação', 'CONTRATO', 'CLIENTE', 'VIGÊNCIA INICIAL', 'VIGÊNCIA FINAL', 'VALOR', 'ÍNDICE', 'TIPO DE PAGAMENTO', 'MODELO DE RENOVAÇÃO', 'VENCIMENTO DE FATURAS', 'REAJUSTE', 'GANHO', 'Observações', 'STATUS', 'EXPORTADO',
  'CX - COMUNICAÇÃO FOI REALIZADA?', 'CX - HOUVE ALTERAÇÃO DE ÍNDICE FINANCEIRO?', 'CX - HOUVE ALTERAÇÃO DE DATA DE VENCIMENTO?',
  'FIN - DETALHAMENTO DO SERVIÇO ATUALIZADO', 'FIN - ADITIVO MONTADO', 'FIN - EMAIL ENCAMINHADO', 'FIN - ADITIVO ENCAMINHADO PARA ASSINATURA', 'FIN - ATUALIZAÇÃO DE VALORES NO OMIE', 'FIN - RENOVADA VIGÊNCIA OMIE', 'FIN - ATUALIZAÇÃO DE VALORES NA PLANILHA DE FATURAMENTO']
const linha = (o: Record<string, unknown>, head = H_OUT) => head.map((h) => (h in o ? o[h] : null))

const OUT = [
  [SERIAL(2026, 10, 1), ...H_OUT.slice(1)],
  linha({ 'Situação': 'Ativo', CONTRATO: '2022/00093', CLIENTE: 'BEBIX', 'VIGÊNCIA FINAL': SERIAL(2026, 10, 18), VALOR: 4588.74, 'ÍNDICE': 'IGP-M', 'TIPO DE PAGAMENTO': 'Pós-Pago', 'MODELO DE RENOVAÇÃO': 'Automática', 'Observações': 'ok',
    'CX - COMUNICAÇÃO FOI REALIZADA?': true, 'FIN - DETALHAMENTO DO SERVIÇO ATUALIZADO': true, 'FIN - ADITIVO MONTADO': true, 'FIN - EMAIL ENCAMINHADO': true, 'FIN - ATUALIZAÇÃO DE VALORES NO OMIE': true, STATUS: 'EM ANDAMENTO' }),
  linha({ 'Situação': 'Ativo', CONTRATO: '2024/00177', CLIENTE: 'MORRO', 'VIGÊNCIA FINAL': SERIAL(2026, 10, 25), VALOR: '2.487,60', 'ÍNDICE': 'IPCA', 'TIPO DE PAGAMENTO': 'Pré-Pago', 'MODELO DE RENOVAÇÃO': 'Aditivo',
    'FIN - DETALHAMENTO DO SERVIÇO ATUALIZADO': true, 'FIN - ADITIVO MONTADO': true, 'FIN - ADITIVO ENCAMINHADO PARA ASSINATURA': false, STATUS: 'EM ANDAMENTO' }),
  linha({ 'Situação': 'cancelado', CONTRATO: '2020/00001', CLIENTE: 'X', 'VIGÊNCIA FINAL': SERIAL(2026, 10, 3), VALOR: 100 }),
  linha({ 'Situação': 'Ativo', CONTRATO: '2021/00002', CLIENTE: 'Y', VALOR: 100 }),   // sem vigência final
]

const H_FEV = ['Situação', 'CONTRATO', 'CLIENTE', 'VIGÊNCIA INICIAL', 'VIGÊNCIA FINAL', 'VALOR', 'ÍNDICE', 'TIPO DE PAGAMENTO', 'MODELO DE RENOVAÇÃO', 'STATUS',
  'FIN - DETALHAMENTO DO SERVIÇO ATUALIZADO', 'FIN - ATUALIZADO NO CLICK UP', 'FIN - ATUALIZAÇÃO DE VALORES NO OMIE', 'FIN - RENOVADA VIGÊNCIA OMIE', 'FIN - ATUALIZAÇÃO DE VALORES NA PLANILHA DE FATURAMENTO']
const FEV = [
  H_FEV,
  linha({ 'Situação': 'Ativo', CONTRATO: '2022/00093', CLIENTE: 'BEBIX', 'VIGÊNCIA FINAL': SERIAL(2026, 2, 18), VALOR: 4300, 'ÍNDICE': 'IPCA', 'TIPO DE PAGAMENTO': 'Pré-Pago', 'MODELO DE RENOVAÇÃO': 'Automática', STATUS: 'RENOVADO',
    'FIN - DETALHAMENTO DO SERVIÇO ATUALIZADO': true, 'FIN - ATUALIZADO NO CLICK UP': true, 'FIN - ATUALIZAÇÃO DE VALORES NO OMIE': true, 'FIN - RENOVADA VIGÊNCIA OMIE': true, 'FIN - ATUALIZAÇÃO DE VALORES NA PLANILHA DE FATURAMENTO': true }, H_FEV),
]

const INDICE = [
  ['INDICE DE CORREÇÃO DE VALOR BCB', 'JANEIRO', 'FEVEREIRO', 'MARÇO', 'ABRIL', 'MAIO', 'JUNHO', 'JULHO', 'AGOSTO', 'SETEMBRO', 'OUTUBRO', 'NOVEMBRO', 'DEZEMBRO'],
  ['IGP-M', 0, 0, 0, 0, 0, 0.0060893, 0.0195014, 0.0316137, 0.0275653, 0.0216088, '', ''],
  ['IPCA', 0.0468081, 0.0468081, 0.0426438, 0.0444135, 0.038125, 0.0414285, 0.0439172, 0.0472491, 0.0464133, 0.0422345, '', ''],
]

const BASE = [['Contratos'], [''], ['Situação', 'N° do Contrato', 'Cliente (Nome Fantasia)', 'Dia de Faturamento', 'Vigência Inicial', 'Vigência Final', 'Vence em', 'Valor Total dos Serviços', 'Vencimento', 'Tipo de Faturamento', 'a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'Cliente (Razão Social)', 'Cliente (CPF/CNPJ) '],
  ['Ativo', '2022/00093', 'BEBIX', 1, SERIAL(2024, 1, 1), SERIAL(2026, 10, 18), '', 4588.74, 'Todo dia 15', 'Todo Mês (mensal)', null, null, null, null, null, null, null, null, 'BEBIX S/A', '98.407.816/0001-39']]

describe('planilha de renovação', () => {
  const r = parsePlanilhaRenovacao({ 'OUTUBRO 2026': OUT, 'FEVEREIRO 2026': FEV, 'ÍNDICE': INDICE, 'BASE DE CONTRATOS': BASE, 'servicos e nfs-e': [['x']] })

  it('reconhece abas de mês e ignora as demais', () => {
    expect(competenciaDaAba('MARCO 2026')).toBe('2026-03-01')
    expect(competenciaDaAba('Março 2026')).toBe('2026-03-01')
    expect(competenciaDaAba('LAYOUT')).toBeNull()
    expect(r.erro).toBeUndefined()
    expect(r.abasMes.map((a) => a.competencia)).toEqual(['2026-02-01', '2026-10-01'])
  })

  it('lê ciclos, descarta cancelados e linhas sem vigência', () => {
    const out = r.ciclos.filter((c) => c.competencia === '2026-10-01')
    expect(out.map((c) => c.numero_contrato)).toEqual(['2022/00093', '2024/00177'])
    expect(out[0]).toMatchObject({ valor_antigo: 4588.74, indice: 'IGP-M', tipo_pagamento: 'Pós-Pago', modelo_renovacao: 'Automática', vigencia_final_original: '2026-10-18', cx_comunicacao: true, observacoes: 'ok' })
    expect(out[1]).toMatchObject({ valor_antigo: 2487.6, indice: 'IPCA', modelo_renovacao: 'Aditivo' })
    expect(r.ignoradas).toMatchObject({ 'contrato cancelado': 1, 'sem vigência final ou valor': 1 })
  })

  it('etapas: aditivo só conta no modelo Aditivo (mesma regra da fórmula da planilha)', () => {
    const e = (c: string, m: string) => r.etapas.filter((x) => x.numero_contrato === c && x.competencia === m).map((x) => x.etapa)
    expect(e('2022/00093', '2026-10-01')).toEqual(['detalhamento', 'email', 'omie_valores'])      // "aditivo montado" marcado, mas é Automática
    expect(e('2024/00177', '2026-10-01')).toEqual(['detalhamento', 'aditivo_montado'])
  })

  it('fevereiro: “Atualizado no ClickUp” vale como a etapa 3', () => {
    expect(r.etapas.filter((x) => x.competencia === '2026-02-01').map((x) => x.etapa).sort()).toEqual(['detalhamento', 'email', 'omie_valores', 'omie_vigencia', 'planilha_faturamento'].sort())
  })

  it('perfil do contrato = valor do mês mais recente, campo a campo', () => {
    const p = r.perfis.find((x) => x.numero_contrato === '2022/00093')
    expect(p).toMatchObject({ indice: 'IGP-M', tipo_pagamento: 'Pós-Pago', modelo_renovacao: 'Automática' })   // outubro vence fevereiro (IPCA / Pré-Pago)
  })

  it('índices: ano das abas de mês, vazios ignorados', () => {
    expect(r.indices).toHaveLength(20)
    expect(r.indices).toContainEqual({ indice: 'IPCA', competencia: '2026-10-01', taxa: 0.0422345 })
    expect(r.indices.some((i) => i.competencia === '2026-11-01')).toBe(false)
  })

  it('contratos: usa a aba mais completa entre BASE DE CONTRATOS e a exportação “servicos e nfs-e”', () => {
    expect(r.contratosBase?.linhas.map((c) => c.numero)).toEqual(['2022/00093'])
    expect(r.abaContratos).toBe('BASE DE CONTRATOS')
    const completa = [...BASE, ['Cancelado', '2025/00010', 'ZED', 1, SERIAL(2024, 1, 1), SERIAL(2026, 1, 5), '', 100, 'x', 'Todo Mês (mensal)', null, null, null, null, null, null, null, null, 'ZED LTDA', '11.222.333/0001-81']]
    const r2 = parsePlanilhaRenovacao({ 'OUTUBRO 2026': OUT, 'BASE DE CONTRATOS': BASE, 'servicos e nfs-e': completa })
    expect(r2.abaContratos).toBe('servicos e nfs-e')
    expect(r2.contratosBase?.linhas.map((c) => c.numero)).toEqual(['2022/00093', '2025/00010'])
  })

  it('mapIndice entende as grafias da planilha', () => {
    expect(['IGP-M', 'igp-m', 'IPCA', 'INPC', 'IPC', 'Sem Índice', 'Sem índice', ''].map(mapIndice)).toEqual(['IGP-M', 'IGP-M', 'IPCA', 'INPC', 'IPC', 'Sem índice', 'Sem índice', null])
  })

  it('arquivo de outro tipo gera erro claro', () => {
    expect(parsePlanilhaRenovacao({ 'LAYOUT': [['x']] }).erro).toMatch(/Nenhuma aba de mês/)
  })
})
