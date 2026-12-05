import { describe, expect, it } from 'vitest'
import { parseAssessoria } from './assessoriaXlsx'

const CAB = ['CNPJ Cliente', 'Cliente', 'Processo', 'CPF / CNPJ', 'Código', 'Nome', 'Cidade', 'Estado', 'Espécie', 'Título', 'Parcela', 'Dt. Cadastro', 'Vencimento', 'Valor', 'Vl. Repasse', 'Vl. Saldo',
  'Dias Vencidos no Cadastro', 'Vl. Rep. Capital', 'Motivo da Devolução', 'Dt. Encerrado', 'Situação do Processo', 'Dt. Cadastro do Processo']
const linha = (o: Record<string, unknown>) => CAB.map((h) => (h in o ? o[h] : null))

describe('Relatório da assessoria de cobrança', () => {
  const rows = [
    CAB,
    linha({ 'Cliente': 'ORBITA SISTEMAS LTDA', 'Processo': '2500091215', 'CPF / CNPJ': '98184959000129', 'Nome': 'VRX TRANSPORTES', 'Título': '20683', 'Parcela': '1', 'Dt. Cadastro': '13/10/2025', 'Vencimento': '25/06/2025', 'Valor': 2128.36, 'Vl. Repasse': 320.69, 'Vl. Saldo': 1814.73, 'Dias Vencidos no Cadastro': 110, 'Situação do Processo': 'Acordo em dia', 'Dt. Cadastro do Processo': '02/07/2025' }),
    linha({ 'Cliente': 'ORBITA SISTEMAS LTDA', 'Processo': '2500091215', 'CPF / CNPJ': '98184959000129', 'Nome': 'VRX TRANSPORTES', 'Título': '21560', 'Parcela': '1', 'Vencimento': '25/07/2025', 'Valor': '2,979.70', 'Vl. Repasse': '2,508.92', 'Vl. Saldo': '595.94', 'Situação do Processo': 'Acordo em dia' }),
    linha({ 'Cliente': 'ORBITA SISTEMAS LTDA', 'Processo': '2500091215', 'CPF / CNPJ': '98184959000129', 'Nome': 'VRX TRANSPORTES', 'Título': '21560', 'Parcela': '1', 'Vencimento': '25/07/2025', 'Valor': 1, 'Vl. Saldo': 1, 'Situação do Processo': 'x' }),
    linha({ 'Cliente': 'ORBITA SISTEMAS LTDA', 'Processo': '2600000009', 'CPF / CNPJ': 'sem', 'Nome': 'SEM CNPJ', 'Título': '1', 'Vencimento': '25/07/2025', 'Valor': 1, 'Vl. Saldo': 1, 'Situação do Processo': 'x' }),
    linha({ 'Valor': 84697.04, 'Vl. Saldo': 84697.04 }),
  ]
  it('lê títulos, valores em formato brasileiro ou americano e datas', () => {
    const r = parseAssessoria(rows)
    expect(r.erro).toBeUndefined()
    expect(r.linhas).toHaveLength(2)
    expect(r.linhas[0]).toMatchObject({ carteira: 'ORBITA SISTEMAS LTDA', processo: '2500091215', cnpj: '98184959000129', titulo: '20683', vencimento: '2025-06-25', dt_cadastro_processo: '2025-07-02', valor: 2128.36, repasse: 320.69, saldo: 1814.73, dias_vencidos_cadastro: 110 })
    expect(r.linhas[1]).toMatchObject({ valor: 2979.7, repasse: 2508.92, saldo: 595.94, dias_vencidos_cadastro: null })
    expect(r.resumo).toMatchObject({ processos: 1, devedores: 1, carteiras: ['ORBITA SISTEMAS LTDA'] })
    expect(r.ignoradas).toMatchObject({ 'título repetido no relatório': 1, 'CPF/CNPJ do devedor ausente ou inválido': 1, 'sem cliente/processo (linha de total)': 1 })
  })
  it('recusa arquivo que não é o relatório', () => {
    expect(parseAssessoria([['a', 'b'], [1, 2]]).erro).toContain('Cabeçalho não encontrado')
  })
})
