import { describe, expect, it } from 'vitest'
import { detectarTipo, encontrarCabecalho, paraData, paraDocumento, paraNumero, parseContasReceber, parseContratos, type Matriz } from './omie'

// Serial do Excel para 2026-10-08
const SERIAL_20261008 = Math.round((Date.UTC(2026, 9, 8) - Date.UTC(1899, 11, 30)) / 86400000)

describe('conversões', () => {
  it('números em formato brasileiro', () => {
    expect(paraNumero('1.234,56')).toBe(1234.56)
    expect(paraNumero('R$ 1.738,00')).toBe(1738)
    expect(paraNumero('(500,10)')).toBe(-500.1)
    expect(paraNumero(42.5)).toBe(42.5)
    expect(paraNumero('')).toBeNull()
    expect(paraNumero('abc')).toBeNull()
  })
  it('datas de várias origens', () => {
    expect(paraData(SERIAL_20261008)).toBe('2026-10-08')
    expect(paraData('08/10/2026')).toBe('2026-10-08')
    expect(paraData('2026-10-08T00:00:00')).toBe('2026-10-08')
    expect(paraData(5)).toBeNull()
    expect(paraData('nada')).toBeNull()
  })
  it('documentos recompõem zeros perdidos pelo Excel', () => {
    expect(paraDocumento('12.345.678/0001-95')).toBe('12345678000195')
    expect(paraDocumento(2345678000195)).toBe('02345678000195')
    expect(paraDocumento('123')).toBeNull()
  })
})

const CABECALHO_CR = ['Situação', 'Número do Documento', 'Parcela', 'Nota Fiscal', 'Cliente (Razão Social)', 'Categoria', 'Último Recebimento',
  'Valor da Conta', 'Valor Líquido', 'Juros e Multa', 'Valor Recebido', 'x', 'y', 'Valor a Receber', 'a', 'b', 'c', 'd', 'Conta Corrente',
  'e', 'f', 'g', 'h', 'Vencimento', 'Data de Emissão', 'i', 'j', 'CNPJ / CPF', 'k', 'Nº do Contrato de Venda']

function linhaCR(o: Record<string, unknown>): unknown[] {
  const r: unknown[] = new Array(CABECALHO_CR.length).fill(null)
  CABECALHO_CR.forEach((h, i) => { if (h in o) r[i] = o[h] })
  return r
}

describe('Contas a Receber', () => {
  const rows = [
    ['Relatório de Contas a Receber'], ['Gerado em 08/10/2026'], CABECALHO_CR,
    linhaCR({ 'Situação': 'Atrasado', 'Número do Documento': '000123', 'Parcela': '1/1', 'Nota Fiscal': 'NF-9', 'Cliente (Razão Social)': 'Alfa Ltda',
      'Valor da Conta': '1.000,00', 'Valor a Receber': 1000, 'Conta Corrente': 'Itaú', 'Vencimento': '18/09/2026', 'Data de Emissão': SERIAL_20261008 - 30, 'CNPJ / CPF': '11.111.111/0001-01', 'Nº do Contrato de Venda': 'CT-1' }),
    linhaCR({ 'Situação': 'Recebido', 'Número do Documento': '000122', 'Parcela': '1/1', 'Nota Fiscal': 'NF-8', 'Valor da Conta': 900, 'Valor a Receber': 0, 'Vencimento': SERIAL_20261008 - 60, 'Último Recebimento': SERIAL_20261008 - 55, 'CNPJ / CPF': 11111111000101 }),
    linhaCR({ 'Situação': 'Atrasado', 'Número do Documento': '000999', 'CNPJ / CPF': 'inválido', 'Vencimento': '01/01/2026' }),
    linhaCR({}),
    linhaCR({ 'Valor da Conta': '1.900,00' }),   // linha de total, sem situação
  ]

  it('usa a linha 3 como cabeçalho', () => expect(encontrarCabecalho(rows)).toBe(2))
  it('lê títulos válidos e descarta o resto com motivo', () => {
    const r = parseContasReceber(rows)
    expect(r.erro).toBeUndefined()
    expect(r.linhas).toHaveLength(2)
    expect(r.ignoradas).toBe(2)
    expect(Object.keys(r.motivosIgnoradas).length).toBeGreaterThan(0)
    const t = r.linhas[0]
    expect(t).toMatchObject({ cnpj: '11111111000101', nota_fiscal: 'NF-9', valor_conta: 1000, valor_a_receber: 1000, vencimento: '2026-09-18', conta_corrente: 'Itaú', numero_contrato: 'CT-1' })
    expect(r.linhas[1]).toMatchObject({ vencimento: '2026-08-09', ultimo_recebimento: '2026-08-14', valor_a_receber: 0 })
  })
  it('deriva clientes dos títulos', () => {
    const r = parseContasReceber(rows)
    expect(r.clientes.map((c) => c.cnpj).sort()).toEqual(['11111111000101'])
    expect(r.clientes[0].razao_social).toBe('Alfa Ltda')
  })
  it('avisa quando uma coluna foi achada só pela posição', () => {
    const semTitulo = rows.map((r, i) => (i === 2 ? r.map((c) => (c === 'Valor a Receber' ? 'Saldo' : c)) : r))
    const r = parseContasReceber(semTitulo)
    expect(r.erro).toBeUndefined()
    expect(r.avisos.join(' ')).toMatch(/Valor a receber.*posição/)
  })
  it('recusa arquivo de outro tipo', () => {
    const r = parseContasReceber([[], [], ['Situação', 'Contrato', 'Vigência Inicial', 'Vigência Final', 'x'], ['Ativo', 'C1']])
    expect(r.erro).toMatch(/obrigatórias/)
  })
  it('dois títulos sem código e iguais não se perdem', () => {
    const dup = [...rows.slice(0, 4), rows[3]]
    expect(parseContasReceber(dup).linhas).toHaveLength(2)
  })

  // O mesmo documento/parcela se repete mês a mês (ex.: NF de renovação "REN00004", parcela 001/001): cada vencimento é um título.
  const ren = (venc: string, extra: Record<string, unknown> = {}) => linhaCR({ 'Situação': 'Atrasado', 'Nota Fiscal': 'REN00004', 'Parcela': '001/001', 'Cliente (Razão Social)': 'Cliente R',
    'Valor da Conta': 2169.57, 'Valor a Receber': 2169.57, 'Vencimento': venc, 'CNPJ / CPF': '98.248.963/0001-03', ...extra })
  const arquivo = (linhas: unknown[][]) => [['Relatório'], ['Gerado'], CABECALHO_CR, ...linhas]

  it('mesma NF e parcela em meses diferentes são títulos diferentes', () => {
    const r = parseContasReceber(arquivo([ren('30/07/2026'), ren('31/08/2026'), ren('30/09/2026'), ren('30/10/2026')]))
    expect(new Set(r.linhas.map((l) => l.id_omie)).size).toBe(4)
    expect(r.avisos.join(' ')).not.toMatch(/mais de uma linha/)
  })

  it('reimportar o mesmo arquivo (ou outro com linhas em outra ordem) gera os MESMOS identificadores', () => {
    const a = parseContasReceber(arquivo([ren('30/07/2026'), ren('31/08/2026'), ren('30/09/2026')]))
    const b = parseContasReceber(arquivo([ren('30/10/2026'), ren('30/09/2026'), ren('31/08/2026'), ren('30/07/2026')]))
    const idsPorVenc = (r: typeof a) => Object.fromEntries(r.linhas.map((l) => [l.vencimento, l.id_omie]))
    const ia = idsPorVenc(a), ib = idsPorVenc(b)
    for (const v of Object.keys(ia)) expect(ib[v]).toBe(ia[v])
  })

  it('linhas idênticas no arquivo ganham sufixo pela ocorrência (não pela posição) e geram aviso', () => {
    const x = parseContasReceber(arquivo([ren('30/09/2026'), ren('30/09/2026'), ren('30/09/2026')]))
    expect(x.linhas.map((l) => l.id_omie.split('|').pop())).toEqual(['2026-09-30', '2026-09-30#2', '2026-09-30#3'])
    expect(x.avisos.join(' ')).toContain('1 documento(s) aparecem em mais de uma linha idêntica')
    // o sufixo não muda se outros documentos aparecem antes
    const y = parseContasReceber(arquivo([ren('31/08/2026'), ren('30/09/2026'), ren('30/09/2026'), ren('30/09/2026')]))
    expect(y.linhas.slice(1).map((l) => l.id_omie)).toEqual(x.linhas.map((l) => l.id_omie))
  })
})

const CABECALHO_CT = ['Situação', 'Nº do Contrato', 'x', 'Dia de Faturamento', 'Vigência Inicial', 'Vigência Final', 'y', 'Valor Total dos Serviços', 'z', 'Tipo de Faturamento',
  'a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'Razão Social', 'CNPJ']
const linhaCT = (o: Record<string, unknown>) => CABECALHO_CT.map((h) => (h in o ? o[h] : null))

describe('Contratos e Serviços', () => {
  const rows = [
    ['Contratos'], [''], CABECALHO_CT,
    linhaCT({ 'Situação': 'Ativo', 'Nº do Contrato': 'C-1', 'Dia de Faturamento': 5, 'Vigência Inicial': '10/01/2024', 'Vigência Final': SERIAL_20261008 + 90, 'Valor Total dos Serviços': '1.738,00', 'Tipo de Faturamento': 'Trimestral', 'Razão Social': 'Alfa Ltda', 'CNPJ': '11111111000101' }),
    linhaCT({ 'Situação': 'Suspenso', 'Nº do Contrato': 'C-2', 'Dia de Faturamento': 40, 'Vigência Inicial': '01/02/2025', 'Vigência Final': '01/02/2026', 'Valor Total dos Serviços': 900, 'Tipo de Faturamento': 'Mensal', 'Razão Social': 'Beta', 'CNPJ': '22222222000102' }),
    linhaCT({ 'Situação': 'Rascunho', 'Nº do Contrato': 'C-3', 'CNPJ': '33333333000103' }),
    linhaCT({ 'Situação': 'Ativo', 'Nº do Contrato': 'C-1', 'CNPJ': '11111111000101' }),
  ]
  it('lê contratos, periodicidade e valores', () => {
    const r = parseContratos(rows)
    expect(r.erro).toBeUndefined()
    expect(r.linhas.map((c) => c.numero)).toEqual(['C-1', 'C-2'])
    expect(r.linhas[0]).toMatchObject({ situacao: 'Ativo', periodicidade_meses: 3, valor_mensal: 1738, vigencia_inicial: '2024-01-10', vigencia_final: '2027-01-06', dia_faturamento: 5 })
    expect(r.linhas[1]).toMatchObject({ situacao: 'Suspenso', dia_faturamento: null })
    expect(r.ignoradas).toBe(2)
    expect(r.motivosIgnoradas).toMatchObject({ 'situação desconhecida': 1, 'contrato repetido': 1 })
    expect(r.clientes).toHaveLength(2)
  })
  it('o nome do cliente vem do contrato ativo, mesmo que um contrato cancelado em outro nome venha depois no arquivo', () => {
    const c = (n: string, sit: string, nome: string, fim: string) => linhaCT({ 'Situação': sit, 'Nº do Contrato': n, 'Vigência Inicial': '01/01/2023', 'Vigência Final': fim, 'Valor Total dos Serviços': 100, 'Razão Social': nome, 'CNPJ': '98532871000150' })
    const r = parseContratos([['Contratos'], [''], CABECALHO_CT, c('2026/00010', 'Ativo', 'FONTES LOG', '01/01/2027'), c('2023/00005', 'Cancelado', 'NOVA ROTA LOGISTICA', '01/01/2025')])
    expect(r.clientes).toEqual([{ cnpj: '98532871000150', razao_social: 'FONTES LOG', nome_fantasia: null }])
    expect(r.avisos.join(' ')).toContain('1 CNPJ(s) têm nomes diferentes entre contratos')
    const inv = parseContratos([['Contratos'], [''], CABECALHO_CT, c('2023/00005', 'Cancelado', 'NOVA ROTA LOGISTICA', '01/01/2025'), c('2026/00010', 'Ativo', 'FONTES LOG', '01/01/2027')])
    expect(inv.clientes[0].razao_social).toBe('FONTES LOG')
  })
  it('detecta o tipo do arquivo', () => {
    expect(detectarTipo(rows)).toBe('contratos')
    expect(detectarTipo([[], [], CABECALHO_CR])).toBe('contas_a_receber')
  })
})

describe('detecção do tipo de arquivo', () => {
  // Cabeçalho real da exportação "Contratos e Serviços" do Omie (inclui a coluna "Vencimento")
  const CABECALHO_REAL = ['Situação', 'N° do Contrato', 'Cliente (Nome Fantasia)', 'Dia de Faturamento', 'Vigência Inicial', 'Vigência Final', 'Vence em', 'Valor Total dos Serviços', 'Vencimento', 'Tipo de Faturamento',
    'Contato', 'Categoria', 'Conta Corrente', 'Vendedor', 'Projeto', 'Código da Obra', 'Código ART', 'Situação do Adiantamento', 'Cliente (Razão Social)', 'Cliente (CPF/CNPJ) ', 'Qtde Itens', 'E-mail', 'Telefone', 'Tag do Cliente', 'Observações']
  const linhasReais: Matriz = [[null, null, 'Prometa - Serviços e NFS-e - Contrato de Serviço'], [null, null, 'Emitido por Fulano em 08/10/2026 15:22'], CABECALHO_REAL,
    ['Ativo', '2022/00094', 'ACME', 1, 44859.625, 45590.625, 'Vencido', 3114.38, 'Todo dia 20', 'Todo Mês (mensal)', null, 'Serviços Prestados', 'Itaú', 'Vend', 'Variavel', null, null, null, 'ACME LTDA', '98.509.839/0001-54', 2, 'a@b.com', null, 'Cliente', null]]
  it('contratos com coluna "Vencimento" não são confundidos com contas a receber', () => {
    expect(detectarTipo(linhasReais)).toBe('contratos')
    const r = parseContratos(linhasReais)
    expect(r.erro).toBeUndefined()
    expect(r.linhas).toHaveLength(1)
    expect(r.linhas[0]).toMatchObject({ numero: '2022/00094', cnpj: '98509839000154', valor_mensal: 3114.38, dia_faturamento: 1, periodicidade_meses: 1 })
  })
})

describe('Contas a Receber: previsão de recebimento', () => {
  const cab = [...CABECALHO_CR, 'Previsão de Recebimento']
  const linha = (previsao: unknown) => {
    const r = linhaCR({ 'Situação': 'A vencer', 'Número do Documento': 'REN00004', 'Parcela': '1/1', 'Nota Fiscal': 'REN00004', 'Valor da Conta': 2169.57, 'Valor a Receber': 2169.57, 'Vencimento': '30/10/2026', 'CNPJ / CPF': '11.111.111/0001-01' })
    r.push(previsao)
    return r
  }
  it('lê a previsão de recebimento (pode cair em outro mês que o vencimento)', () => {
    const r = parseContasReceber([cab, linha('15/11/2026'), linha(null)])
    expect(r.erro).toBeUndefined()
    expect(r.linhas[0]).toMatchObject({ vencimento: '2026-10-30', previsao_recebimento: '2026-11-15' })
    expect(r.linhas[1].previsao_recebimento).toBeNull()
  })
  it('arquivo sem a coluna continua importando (previsão nula)', () => {
    const r = parseContasReceber([CABECALHO_CR, linhaCR({ 'Situação': 'A vencer', 'Nota Fiscal': 'NF-1', 'Valor da Conta': 10, 'Valor a Receber': 10, 'Vencimento': '30/10/2026', 'CNPJ / CPF': '11.111.111/0001-01' })])
    expect(r.erro).toBeUndefined()
    expect(r.linhas[0].previsao_recebimento).toBeNull()
  })
})
