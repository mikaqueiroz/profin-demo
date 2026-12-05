import { describe, expect, it } from 'vitest'
import { canceladasIguaisADiferenca, montarAbasContabeis, parseNfe, parseNfse, TOLERANCIA_PREFEITURA, type ResumoContabil } from './fechamentoContabilXlsx'

const CAB_NFSE = ['Data Emissão', 'Hora Emissão', 'Situação', 'Contrato', 'OS', 'RPS', 'Tipo', 'Número', 'Código de Verificação', 'CPF/CNPJ', 'Cliente', 'Valor Total', 'Valor ISS', 'Retido', 'Valor PIS', 'Valor COFINS', 'Valor CSL', 'Valor IR', 'Valor INSS', 'Categorias', 'Ambiente', 'Data RPS', 'Data de Registro', 'Data Cancelamento']
const serial = (iso: string) => Math.round((Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) - Date.UTC(1899, 11, 30)) / 86400000)
const nfse = (num: string, data: string, valor: number, cat: string | null, extra: Record<string, unknown> = {}) =>
  CAB_NFSE.map((c) => ({ 'Data Emissão': serial(data), 'Situação': 'Gerada', 'Número': num, 'CPF/CNPJ': '98.104.332/0001-10', 'Cliente': `Cliente ${num}`, 'Valor Total': valor, 'Valor ISS': valor * 0.02, 'Retido': 'Não', 'Valor PIS': 0, 'Valor COFINS': 0, 'Valor CSL': 0, 'Valor IR': 0, 'Valor INSS': 0, 'Categorias': cat, ...extra } as Record<string, unknown>)[c] ?? null)

describe('painel de NFS-e do Omie', () => {
  const rows = [[null, null, 'Prometa - Serviços e NFS-e - Painel de NFS-e e Recibo'], [null, null, 'Emitido por X em 04/11/2026 13:58'], CAB_NFSE,
    nfse('30111', '2026-10-01', 1153.44, 'Serviços Prestados'), nfse('30112', '2026-10-02', 2220.63, null, { 'Valor PIS': 14.43, 'Valor COFINS': 66.62 }), nfse('30113', '2026-10-03', 999, 'Serviços Prestados', { 'Situação': 'Cancelada', 'Data Cancelamento': serial('2026-10-04') }), [null, null, null]]
  it('acha o cabeçalho depois do título, lê valores, datas e o mês', () => {
    const p = parseNfse(rows)
    expect(p.erro).toBeUndefined()
    expect(p.linhas).toHaveLength(3)
    expect(p.linhas[0]).toMatchObject({ numero: '30111', data_emissao: '2026-10-01', valor_total: 1153.44, categorias: 'Serviços Prestados', cnpj: '98104332000110' })
    expect(p.linhas[1]).toMatchObject({ categorias: null, valor_pis: 14.43, valor_cofins: 66.62 })
    expect(p.linhas[2].data_cancelamento).toBe('2026-10-04')
    expect(p.periodo).toBe('2026-10-01')
  })
  it('sem o período único o arquivo traz os meses encontrados', () => {
    const p = parseNfse([...rows.slice(0, 4), nfse('30200', '2026-11-03', 10, 'x')])
    expect(p.periodo).toBeNull()
    expect(p.meses).toEqual({ '2026-10-01': 1, '2026-11-01': 1 })
  })
  it('recusa arquivo que não é o painel de NFS-e', () => { expect(parseNfse([['a', 'b'], [1, 2]]).erro).toMatch(/Cabeçalho não encontrado/) })
})

describe('NF-e do Omie', () => {
  const CAB = ['Tipo da NF-e', 'Emissão', 'Registro', 'Situação', 'Operação', 'Número da NF-e', 'Série', 'CNPJ/CPF (Cliente ou Fornecedor)', 'Nome Fantasia (Cliente ou Fornecedor)', 'Valor da NF-e', 'Último E-mail Enviado', 'Categorias', 'Razão Social (Cliente ou Fornecedor)', 'Valor do ICMS', 'Valor da ST', 'Valor do IPI', 'Valor do PIS', 'Valor do COFINS', 'Natureza da Operação', 'Data do Cancelamento']
  const nfe = (tipo: string, data: string, sit: string, num: string, valor: number, nat: string) => CAB.map((c) => ({ 'Tipo da NF-e': tipo, 'Emissão': serial(data), 'Situação': sit, 'Número da NF-e': num, 'Série': '001', 'Valor da NF-e': valor, 'Natureza da Operação': nat, 'Nome Fantasia (Cliente ou Fornecedor)': 'ARGOLOG' } as Record<string, unknown>)[c] ?? null)
  it('lê a NF-e de saída, o tipo e o mês (o nome das colunas tem hífen e parênteses)', () => {
    const p = parseNfe([[null, null, 'Prometa - Vendas e NF-e - Painel de NF-e'], [null], CAB, nfe('Saída', '2026-08-10', 'Faturado', '00001569', 4370, 'Venda de Bem do Ativo Imobilizado'), nfe('Saída', '2026-08-11', 'Concluído', '00001570', 4370, 'Remessa de Bem por Conta de Contrato de Comodato ou Locação')])
    expect(p.erro).toBeUndefined()
    expect(p.tipo).toBe('saida')
    expect(p.periodo).toBe('2026-08-01')
    expect(p.linhas.map((l) => l.tipo)).toEqual(['saida', 'saida'])
    expect(p.linhas[0]).toMatchObject({ numero: '00001569', serie: '001', valor: 4370, natureza: 'Venda de Bem do Ativo Imobilizado', cliente: 'ARGOLOG' })
  })
  it('arquivo com saída e entrada é “misto” e com mais de um mês não tem período', () => {
    const p = parseNfe([CAB, nfe('Saída', '2026-11-04', 'Concluído', '1', 10, 'x'), nfe('Entrada', '2026-11-03', 'Importada pelo agente', '2', 20, 'y'), nfe('Entrada', '2026-10-31', 'Importada pelo agente', '3', 5, 'z')])
    expect(p.tipo).toBe('misto')
    expect(p.linhas.map((l) => l.tipo)).toEqual(['saida', 'entrada', 'entrada'])
    expect(p.periodo).toBeNull()
  })
})

describe('planilha exportada', () => {
  const r = { servicos_iss: 1556823.38, implantacao: 59775.35, patrocinio: 4000, recorrencia: 1492695.81, infoprodutos: 352.22, multas: 1890, produtos: 4370, faturamento_geral: 1563083.38, prefeitura_validado: true, pdd_baixa_pago: 12000, pdd_baixa_parcial: 0, pdd_baixa_perda: 319.18, pdd_resultado: -9044.68, pdd_nova: 3274.5, rendimento_sugerido: 19052.67, juros_multas_sugerido: 0, multas_recebidas_valor: 6924.66 } as unknown as ResumoContabil
  it('tem as abas da planilha do Financeiro e a aba de totais com a mesma ordem', () => {
    const abas = montarAbasContabeis({ resumo: r, nfse: [], saidas: [], entradas: [], pdd: [], perdas: [], multas: [] })
    expect(abas.map((a) => a.nome)).toEqual(['Totais Faturamento', 'PDD', 'PERDAS', 'Outras infos. apuração PIS e CO', 'servicos e nfs-e', 'Multas Recebidas', 'Saídas - Produto', 'Entradas - Produto'])
    const tot = abas[0].linhas.map((l) => [l.a, l.b])
    expect(tot.slice(0, 8)).toEqual([['Faturamento Serviços - ISS', 1556823.38], ['Implantação/SETUP', 59775.35], ['Patrocínio de Eventos', 4000], ['Recorrência', 1492695.81], ['Infoprodutos', 352.22], ['Multas/Cancelamentos', 1890], ['Produtos', 4370], ['Faturamento Geral', 1563083.38]])
    const pdd = abas[1].linhas.slice(-3).map((l) => [l.cliente, l.receber])
    expect(pdd[2]).toEqual(['RESULTADO', -9044.68])
    expect(pdd[1][1]).toBeCloseTo(-12319.18, 2)
  })
})

describe('conferência com a Prefeitura', () => {
  it('desconsidera diferença menor que R$ 0,10', () => { expect(TOLERANCIA_PREFEITURA).toBe(0.1) })
  it('aponta a nota cancelada no Omie de valor igual à diferença (a de outubro/2026: 1.990,02 contra 1.990,00)', () => {
    const notas = [
      { numero: '30140', valor_total: 1990, situacao: 'Cancelada', data_cancelamento: '2026-10-06', cliente: 'X' },
      { numero: '30141', valor_total: 1990, situacao: 'Gerada', data_cancelamento: null, cliente: 'Y' },
      { numero: '30142', valor_total: 500, situacao: 'Cancelada', data_cancelamento: '2026-10-06', cliente: 'Z' },
    ]
    expect(canceladasIguaisADiferenca(notas, 1990.02).map((n) => n.numero)).toEqual(['30140'])
    expect(canceladasIguaisADiferenca(notas, 0.02)).toEqual([])
    expect(canceladasIguaisADiferenca(notas, -1990)).toEqual([])
  })
})
