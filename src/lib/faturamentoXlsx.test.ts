import { describe, expect, it } from 'vitest'
import { parseFatBase, parseFatColaboradores, parseFatConsolidado, parseFatMensal } from './faturamentoXlsx'

const CAB_BASE = ['Data Contrato', 'Nº Pipedrive', 'Projeto Omie', 'Código contrato', 'COD_EMPRESA', 'CLIENTE', 'COD_UNIDADE', 'UNIDADE', null, 'STATUS', null, 'Pré- Nota?', 'Boleto', 'Em cobrança?', 'Inicio da cobrança',
  'Tipo de Cobrança', 'Código Produto', 'Descrição Produto', 'Valor Fixo', 'placa Fixo', 'FX1', 'Valor - piso', 'FX 2', 'Valor', 'FX3', 'Valor', 'FX4', 'Valor', 'FX5', 'Valor', 'COMODATO - KIT', 'QTD KITS', 'Observação', null, 'Valor', 'Cobrança ', null, 'Data', 'Motivo', 'Observações']
const linhaBase = (o: Record<number, unknown>) => CAB_BASE.map((_, i) => (i in o ? o[i] : null))

describe('Faturamento: cadastro (BASE)', () => {
  const rows = [['BASE DE INFORMAÇÕES'], [], [], ['DADOS DO CLIENTE'], CAB_BASE,
    linhaBase({ 2: 'Variavel', 3: '2024/00010', 4: 10, 5: 'Cliente A', 6: 100, 7: 'Matriz', 9: 'ativo', 15: 'PLACA-FAIXA', 16: 'SRV00001', 17: 'Pneus', 20: 30, 21: 1190, 22: 100, 23: 16.8, 24: 10000, 25: 14.7, 32: 'Soma placas e aplica faixa', 11: false, 13: true }),
    linhaBase({ 2: 'Variavel', 3: '2024/00010', 4: 10, 5: 'Cliente A', 6: 101, 7: 'Filial', 9: 'ATIVO', 15: 'POR KIT', 16: 'SRV00008', 30: 790, 31: 2, 38: 'Redução de custos' }),
    linhaBase({ 4: 10, 6: 100, 15: 'VALOR FIXO', 16: 'SRV00009', 18: 300 }),
    linhaBase({ 4: 10, 6: 100, 15: 'VALOR FIXO', 16: 'SRV00009', 18: 300 }),
    linhaBase({}),
  ]
  it('lê status, modo, faixas, kit, soma de placas e chave por ocorrência', () => {
    const r = parseFatBase(rows)
    expect(r.erro).toBeUndefined()
    expect(r.linhas).toHaveLength(4)
    expect(r.linhas[0]).toMatchObject({ chave: '10|100|SRV00001|1', contrato: '2024/00010', status: 'ATIVO', modo: 'PLACA-FAIXA', fx1_qtd: 30, fx1_valor: 1190, fx2_valor: 16.8, fx3_qtd: 10000, soma_grupo: true, em_cobranca: true, pre_nota: false })
    expect(r.linhas[1]).toMatchObject({ modo: 'POR KIT', kit_valor: 790, kit_qtd: 2, cancelamento_motivo: 'Redução de custos', soma_grupo: false })
    expect(r.linhas[2].chave).toBe('10|100|SRV00009|1')
    expect(r.linhas[3].chave).toBe('10|100|SRV00009|2')
    expect(r.resumo).toMatchObject({ itens: 4, empresas: 1, unidades: 2, ativos: 2, somaGrupo: 1 })
  })
  it('preenche o código do serviço pela descrição quando a coluna (um PROCV na aba INPUTS) vem em branco', () => {
    const sem = [['BASE'], [], [], [], CAB_BASE,
      linhaBase({ 4: 10, 5: 'Cliente A', 6: 100, 9: 'ATIVO', 15: 'PLACA-FIXO', 16: ' ', 17: 'Prometa - Módulo Pneus', 19: 5 }),
      linhaBase({ 4: 10, 5: 'Cliente A', 6: 100, 9: 'ATIVO', 15: 'PLACA-FIXO', 16: ' ', 17: 'Gestão de Multas - Placa ativa e monitorada', 19: 8 }),
      linhaBase({ 4: 10, 5: 'Cliente A', 6: 100, 9: 'ATIVO', 15: 'PLACA-FIXO', 16: ' ', 17: 'Serviço novo sem tabela', 19: 3 })]
    const r = parseFatBase(sem)
    expect(r.linhas.map((l) => l.chave)).toEqual(['10|100|SRV00001|1', '10|100|SRV00028|1', '10|100||1'])
    expect(r.avisos.join(' ')).toContain('preenchido pela descrição')
    expect(r.avisos.join(' ')).toContain('Serviço novo sem tabela')
    expect(parseFatBase(sem, { 'servico novo sem tabela': 'SRV00099' }).linhas[2].chave).toBe('10|100|SRV00099|1')   // o catálogo do ProFin completa serviços novos
  })
  it('recusa arquivo que não é a BASE', () => { expect(parseFatBase([['a'], ['b']]).erro).toContain('Cabeçalho não encontrado') })
})

describe('Faturamento: aba mensal da planilha', () => {
  const CAB = ['Projeto Omie', 'Contrato OMIE', 'COD_EMPRESA', 'EMPRESA', 'COD_UNIDADE', 'UNIDADE', null, 'STATUS', null, 'Pré-nota', 'Em cobrança?', 'Inicio da cobrança', 'Tipo de Cobrança', 'Código Produto', 'Serviço',
    'Valor Fixo', 'Placa fixo', 'FX1', 'Valor - piso', 'FX 2', 'Valor', 'FX3', 'Valor', 'FX4', 'Valor', 'FX5', 'Valor', 'COMODATO - KIT', 'QTD KITS', 'Observação', null, 'Colab', 'Placas', 'Valor Total', 'Faixa', null]
  const L = (o: Record<number, unknown>) => CAB.map((_, i) => (i in o ? o[i] : null))
  it('lê placas, valor, faixa e prova real; detecta a contagem deslocada', () => {
    const rows = [[], [], [], [], CAB,
      L({ 0: 'Variavel', 1: '2024/00010', 2: 10, 4: 100, 7: 'ATIVO', 12: 'PLACA-FAIXA', 13: 'SRV00001', 31: '-', 32: 65, 33: 650, 34: 'FX2', 35: 2100 }),
      L({ 0: 'Variavel', 1: '2024/00010', 2: 10, 4: 101, 7: 'ATIVO', 12: 'PLACA-FIXO', 13: 'SRV00007', 31: 46, 32: 'OPERACIONAL', 33: '#VALUE!' })]
    const r = parseFatMensal(rows)
    expect(r.erro).toBeUndefined()
    expect(r.linhas[0]).toMatchObject({ chave: '10|100|SRV00001|1', placas: 65, colab: null, valor_total: 650, faixa: 'FX2', prova_real: 2100, deslocada: false })
    expect(r.linhas[1]).toMatchObject({ placas: 46, valor_total: null, deslocada: true })
    expect(r.avisos.join(' ')).toContain('deslocada')
  })
})

describe('Faturamento: consolidado e colaboradores do Opslog', () => {
  it('lê uma linha por unidade, com a competência do arquivo', () => {
    const rows = [['COMPETENCIA', 'COD EMPRESA', 'EMPRESA', 'COD UNIDADE', 'UNIDADE', 'USADA PARA', 'TOTAL DE PLACAS', 'TOTAL DE USUARIOS CONTROLE DE JORNADA'],
      ['2026-10-01', 1, 'Fenix', 1, 'AMB_BAR', 'operacional', 81, 65], ['2026-10-01', 1, 'Fenix', 6, 'AMB_NIT', 'OPERACIONAL', 93, '-'], ['', null, null, null, null, null, null, null]]
    const r = parseFatConsolidado(rows)
    expect(r.erro).toBeUndefined()
    expect(r.competencia).toBe('2026-10-01')
    expect(r.linhas).toHaveLength(2)
    expect(r.linhas[0]).toMatchObject({ cod_empresa: 1, cod_unidade: 1, usada_para: 'OPERACIONAL', placas: 81, colaboradores: 65 })
    expect(r.linhas[1].colaboradores).toBeNull()
    expect(r.resumo).toMatchObject({ unidades: 2, placas: 174, usuariosJornada: 65 })
  })
  it('lê as colunas de multas do consolidado (placas monitoradas e indicações de condutor)', () => {
    const rows = [['COMPETENCIA', 'COD EMPRESA', 'EMPRESA', 'COD UNIDADE', 'UNIDADE', 'USADA PARA', 'TOTAL DE PLACAS', 'TOTAL DE USUARIOS CONTROLE DE JORNADA', 'MULTAS - PLACAS MONITORADAS', 'MULTAS - INDICACOES DE CONDUTOR'],
      [46327, 1, 'Fenix', 1, 'AMB_BAR', 'OPERACIONAL', 82, 65, 80, 4], [46327, 1, 'Fenix', 6, 'AMB_NIT', 'OPERACIONAL', 93, '-', '-', '-']]
    const r = parseFatConsolidado(rows)
    expect(r.competencia).toBe('2026-11-01')
    expect(r.linhas[0]).toMatchObject({ multas_placas: 80, multas_indicacoes: 4 })
    expect(r.linhas[1]).toMatchObject({ multas_placas: 0, multas_indicacoes: 0 })
    expect(r.resumo).toMatchObject({ multasPlacas: 80, multasIndicacoes: 4, comMultas: 1 })
    expect(parseFatConsolidado([rows[0].slice(0, 8), rows[1].slice(0, 8)]).linhas[0].multas_placas).toBeNull()   // arquivo antigo, sem as colunas
    expect(r.linhas[0]).toMatchObject({ multas_fici: null, multas_cnh: null })   // coluna única antiga: sem a separação FICI e CNH
  })
  it('avisa quando o formato do consolidado muda e recusa o arquivo sem a coluna de placas', () => {
    const cab = ['COMPETENCIA', 'COD EMPRESA', 'EMPRESA', 'COD UNIDADE', 'UNIDADE', 'USADA PARA']
    const semPlacas = parseFatConsolidado([cab, ['01/12/2026', 1, 'Fenix', 1, 'AMB', 'OPERACIONAL']])
    expect(semPlacas.erro).toMatch(/TOTAL DE PLACAS/)
    const novo = parseFatConsolidado([[...cab, 'TOTAL DE PLACAS', 'MULTAS - INDICACOES FICI', 'MULTAS - INDICACOES CNH DIGITAL', 'MULTAS - NOVA COLUNA'], ['01/12/2026', 1, 'Fenix', 1, 'AMB', 'OPERACIONAL', 10, 1, 2, 5]])
    expect(novo.avisos.join(' ')).toMatch(/não reconhecida.*MULTAS NOVA COLUNA/)
    expect(novo.avisos.join(' ')).toMatch(/sem a coluna de multas de placas|não tem a coluna de multas de placas/)
    const antigo = parseFatConsolidado([[...cab, 'TOTAL DE PLACAS', 'MULTAS - PLACAS MONITORADAS', 'MULTAS - INDICACOES'], ['01/12/2026', 1, 'Fenix', 1, 'AMB', 'OPERACIONAL', 10, 1, 2]])
    expect(antigo.avisos.join(' ')).toMatch(/coluna única de indicações/)
    const zerado = parseFatConsolidado([[...cab, 'TOTAL DE PLACAS'], ['01/12/2026', 1, 'Fenix', 1, 'AMB', 'OPERACIONAL', 0]])
    expect(zerado.avisos.join(' ')).toMatch(/placas vieram zeradas/)
  })
  it('lê as indicações separadas em FICI e CNH Digital (consolidado novo)', () => {
    const rows = [['COMPETENCIA', 'COD EMPRESA', 'EMPRESA', 'COD UNIDADE', 'UNIDADE', 'USADA PARA', 'TOTAL DE PLACAS', 'TOTAL DE USUARIOS CONTROLE DE JORNADA', 'MULTAS - PLACAS MONITORADAS', 'MULTAS - INDICACOES FICI', 'MULTAS - INDICACOES CNH DIGITAL'],
      ['01/12/2026', 1, 'Fenix', 1, 'AMB_BAR', 'OPERACIONAL', 83, 63, 57, 1, 26], ['01/12/2026', 1, 'Fenix', 6, 'AMB_NIT', 'OPERACIONAL', 99, '-', '-', '-', 3], ['01/12/2026', 1, 'Fenix', 19, 'AMB_NRI', 'OPERACIONAL', 298, '-', '-', '-', '-']]
    const r = parseFatConsolidado(rows)
    expect(r.linhas[0]).toMatchObject({ multas_placas: 57, multas_fici: 1, multas_cnh: 26, multas_indicacoes: 27 })
    expect(r.linhas[1]).toMatchObject({ multas_fici: 0, multas_cnh: 3, multas_indicacoes: 3 })
    expect(r.linhas[2]).toMatchObject({ multas_fici: 0, multas_cnh: 0, multas_indicacoes: 0 })
    expect(r.resumo).toMatchObject({ multasIndicacoes: 30 })  })
  it('conta colaboradores ativos por empresa e unidade', () => {
    const rows = [['NOME EMPRESA', 'NOME UNIDADE', 'STATUS_COLABORADOR'], ['Fenix', 'Matriz', 'ATIVO'], ['Fenix', 'Matriz', 'ATIVO'], ['Fenix', 'Matriz', 'INATIVO'], ['Orbita', 'Teste', 'ATIVO']]
    const r = parseFatColaboradores(rows)
    expect(r.linhas).toEqual([{ empresa: 'Fenix', unidade: 'Matriz', ativos: 2 }, { empresa: 'Orbita', unidade: 'Teste', ativos: 1 }])
  })
})
