import { describe, expect, it } from 'vitest'
import { parseFaturamentoServicos } from './faturamentoServicosXlsx'

const CAB = ['Cliente (Nome Fantasia)', 'Descrição do Serviço (resumida)', 'Situação', 'Quantidade', 'Valor Unitário', 'Total do Serviço', 'Data do Faturamento (completa)', 'CNPJ/CPF', 'Tipo de Faturamento do Contrato']
const linha = (cli: string, serv: string, qtd: number, unit: unknown, total: unknown, data: string, cnpj: string, tipo: string, sit = 'Faturado') => [cli, serv, sit, qtd, unit, total, data, cnpj, tipo]

describe('Faturamento por cliente e por serviço', () => {
  const rows = [
    ['1 Faturamento por cliente e por serviço extrato OS por Cliente'], ['', 'Filtros'], ['Situação', 'Faturado'], [], CAB,
    linha('LAN7', 'Prometa: Módulo Gestão de Manutenção', 29, 'R$  21.03', 'R$  609.87', '01/10/2026', '98.724.238/0001-64', 'Todo Mês (mensal)'),
    linha('LAN7', 'Prometa: Módulo Gestão de Manutenção', 1, 1558.62, 1558.62, '01/10/2026', '98.724.238/0001-64', 'Todo Mês (mensal)'),
    linha('FONTES LOG', 'Implantação', 1, 'R$  1,190.00', 'R$  1,190.00', '05/10/2026', '98.532.871/0001-50', 'Todo Mês (mensal)'),
    linha('EVENTO', 'Cota PrometaDay', 1, 4000, 4000, '21/10/2026', '98.012.269/0001-92', 'N/D'),
    linha('CANCELADO', 'Serviço', 1, 100, 100, '02/10/2026', '11.222.333/0001-81', 'Todo Mês (mensal)', 'Cancelado'),
    linha('SEM CNPJ', 'Serviço', 1, 100, 100, '02/10/2026', '', 'Todo Mês (mensal)'),
  ]
  it('lê o extrato, ignora o que não é faturado e identifica o período', () => {
    const r = parseFaturamentoServicos(rows)
    expect(r.erro).toBeUndefined()
    expect(r.linhas).toHaveLength(4)
    expect(r.periodo).toBe('2026-10-01')
    expect(r.linhas[0]).toMatchObject({ cnpj: '98724238000164', servico: 'Prometa: Módulo Gestão de Manutenção', quantidade: 29, valor_unitario: 21.03, valor_total: 609.87, data_faturamento: '2026-10-01' })
    expect(r.linhas[2].valor_total).toBe(1190)
    expect(r.resumo).toMatchObject({ clientes: 3, servicos: 4, pontuais: 2 })
    expect(Object.keys(r.ignoradas).length).toBe(2)
  })
  it('sem período único quando o arquivo cruza meses', () => {
    const r = parseFaturamentoServicos([...rows, linha('X', 'Serviço', 1, 10, 10, '03/11/2026', '98.724.238/0001-64', 'Todo Mês (mensal)')])
    expect(r.periodo).toBeNull()
    expect(Object.keys(r.meses).sort()).toEqual(['2026-10-01', '2026-11-01'])
  })
  it('recusa arquivo que não é o relatório', () => {
    expect(parseFaturamentoServicos([['a'], ['b']]).erro).toContain('Cabeçalho não encontrado')
  })
})
