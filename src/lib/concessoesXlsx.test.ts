import { describe, expect, it } from 'vitest'
import { lerMes, lerPercentual, parseConcessoes } from './concessoesXlsx'

const serial = (iso: string) => Math.round(Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) / 86400000) + 25569

const CAB = ['#', 'Contrato', 'Cliente', 'CNPJ', 'Mês concedido', 'Mês Início', 'Mês Fim\n(prev.)', 'Status', 'Tipo', '% Desconto', 'Qtd\nParcelas', 'Módulo(s)',
  'Valor Original\n(sem desconto)', 'Desconto/mês', 'Total Concedido', 'Total Valor Original', 'Origem\nSolicitação', 'Solicitante', 'Aprovado', 'Validado\nE-mail?', 'Observação']

const linha = (o: Partial<Record<string, unknown>> = {}) => {
  const v = { n: 1, contrato: '2023/00120', cliente: 'RUMOX', cnpj: '98.928.327/0001-22', concedido: 122025, inicio: serial('2025-12-26'), fim: serial('2026-04-01'), status: 'Encerrado', tipo: 'Desconto',
    pct: 1, parcelas: 5, modulos: 'Pilar Frota + Sonda', valor: 1588, desc: 1588, total: 7940, orig: 7940, origem: 'CX', solic: 'N/I', aprovado: true, validado: 'Pendente', obs: '', ...o }
  return [v.n, v.contrato, v.cliente, v.cnpj, v.concedido, v.inicio, v.fim, v.status, v.tipo, v.pct, v.parcelas, v.modulos, v.valor, v.desc, v.total, v.orig, v.origem, v.solic, v.aprovado, v.validado, v.obs]
}

describe('lerPercentual', () => {
  it('aceita 50%, 0,5, 0.5, 1 e 50', () => {
    expect(lerPercentual('50%')).toBe(0.5)
    expect(lerPercentual('0,5')).toBe(0.5)
    expect(lerPercentual(0.32)).toBe(0.32)
    expect(lerPercentual(1)).toBe(1)
    expect(lerPercentual(50)).toBe(0.5)
    expect(lerPercentual('100%')).toBe(1)
    expect(lerPercentual('0%')).toBeNull()
    expect(lerPercentual('abc')).toBeNull()
  })
})

describe('lerMes', () => {
  it('data serial vale o mês e o ano (dia 26 do Excel é ignorado)', () => {
    expect(lerMes(serial('2026-01-26'))).toBe('2026-01-01')
    expect(lerMes(serial('2025-12-25'))).toBe('2025-12-01')
  })
  it('“Mês concedido” em MMAAAA não se confunde com data serial', () => {
    expect(lerMes(122025, true)).toBe('2025-12-01')
    expect(lerMes(12026, true)).toBe('2026-01-01')
    expect(lerMes(42026, true)).toBe('2026-04-01')
    expect(lerMes('03/2026')).toBe('2026-03-01')
  })
})

describe('parseConcessoes', () => {
  it('lê o registro de casos e converte situação, origem e datas', () => {
    const r = parseConcessoes([['CONTROLE DE DESCONTOS'], [], CAB,
      linha(),
      linha({ n: 2, contrato: '2024/00171', cliente: 'COBALT', cnpj: '98.648.350/0001-63', concedido: 12026, inicio: serial('2026-01-26'), pct: '15%', parcelas: 3, valor: 6380.27, origem: 'Comercial', solic: 'Pedro Lima', aprovado: true, validado: 'Sim' }),
      linha({ n: 3, contrato: '2026/00134', cliente: 'Q MIX', cnpj: '98.305.641/0001-59', concedido: 92026, inicio: serial('2026-09-01'), pct: 0.5, parcelas: 4, valor: 1180, aprovado: false, validado: '' }),
      linha({ n: 4, cliente: '', contrato: 'x' }),
      [],
    ])
    expect(r.erro).toBeUndefined()
    expect(r.linhas).toHaveLength(3)
    const [a, b, c] = r.linhas
    expect(a).toMatchObject({ cnpj: '98928327000122', contrato: '2023/00120', mes_concedido: '2025-12-01', mes_inicio: '2025-12-01', pct: 1, qtd_parcelas: 5, valor_original: 1588, situacao: 'aprovada', solicitante: null, origem: 'CX', importado: true })
    expect(b).toMatchObject({ mes_inicio: '2026-01-01', pct: 0.15, situacao: 'finalizada', origem: 'Comercial', solicitante: 'Pedro Lima' })
    expect(b.finalizada_em).toBeTruthy()
    expect(c.situacao).toBe('aguardando_financeiro')
    expect(r.ignoradas['sem cliente']).toBe(1)
    expect(r.resumo).toMatchObject({ aprovadas: 2, pendentes: 1, validadas: 1 })
  })

  it('o mesmo contrato e mês vale uma vez só', () => {
    const r = parseConcessoes([CAB, linha(), linha({ valor: 2000 })])
    expect(r.linhas).toHaveLength(1)
    expect(r.linhas[0].valor_original).toBe(2000)
    expect(r.avisos.join(' ')).toMatch(/repetem/)
  })

  it('recusa planilha de outro tipo e linhas sem dados mínimos', () => {
    expect(parseConcessoes([['Título', 'Valor']]).erro).toMatch(/Cabeçalho não encontrado/)
    const r = parseConcessoes([CAB, linha({ pct: 0 }), linha({ contrato: 'B', parcelas: 0 }), linha({ contrato: 'C', valor: null })])
    expect(r.erro).toMatch(/Nenhuma concessão válida/)
    expect(r.ignoradas['desconto inválido']).toBe(1)
  })
})
