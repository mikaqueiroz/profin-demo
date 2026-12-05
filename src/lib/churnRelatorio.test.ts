import { describe, expect, it } from 'vitest'
import { linhaDoCliente, montarRelatorio, mesPorExtenso, saudacao, type ItemRelatorio } from './churnRelatorio'

const CARGO: ItemRelatorio = {
  razao_social: 'Cargo Prisma', id_cliente: '166', mrr: 12571.33, carteira: 'Diamond', valor_vencido: 38339.59, faturamentos: 3, qtd_vencidos: 3, previsao_mes: '2026-11-01',
  observacao: 'Cliente teve o bloqueio antecipado realizado. O sistema permanecerá ativo até o final de outubro e não haverá faturamento referente à competência de outubro. Caso o pagamento não seja regularizado até 31/10, o sistema deverá ser definitivamente cancelado após essa data.',
}
const TB: ItemRelatorio = {
  razao_social: 'TZ SERVICOS, TRANSPORTE, LIMPEZA, GERENCIAMENTO E RECURSOS HUMANOS S.A.', id_cliente: '565', mrr: 4393.59, carteira: 'Gold', valor_vencido: 4393.59, faturamentos: 3, qtd_vencidos: 1, previsao_mes: '2026-12-01',
  observacao: 'Cliente informou que houve uma quebra de fluxo de caixa inesperada em setembro por conta de rescisões internas, com isso, planejam fazer o pagamento em breve.',
}

// O modelo enviado pela equipe, caractere por caractere (espaços internos como no original).
const MODELO = `Bom dia, tudo bem?

ATUALIZAÇÃO SEMANAL DE CHURN POR INADIMPLÊNCIA

Clientes com risco de churn por inadimplência em novembro:

CARGO PRISMA

ID 166, MRR 12.571,33, Diamond, atrasado: 38.339,59, 3 títulos faturado. 3 títulos vencidos. Cliente teve o bloqueio antecipado realizado. O sistema permanecerá ativo até o final de outubro e não haverá faturamento referente à competência de outubro. Caso o pagamento não seja regularizado até 31/10, o sistema deverá ser definitivamente cancelado após essa data.

Clientes com risco de churn por inadimplência em dezembro:

TZ SERVICOS, TRANSPORTE, LIMPEZA, GERENCIAMENTO E RECURSOS HUMANOS S.A.

ID 565, MRR 4.393,59, Gold, atrasado: 4.393,59, 3 títulos faturado. 1 título vencido. Cliente informou que houve uma quebra de fluxo de caixa inesperada em setembro por conta de rescisões internas, com isso, planejam fazer o pagamento em breve.`

describe('relatório semanal de churn', () => {
  it('reproduz o modelo da equipe, pronto para copiar e colar', () => {
    expect(montarRelatorio([TB, CARGO], { saudacao: 'Bom dia', anoAtual: 2026 })).toBe(MODELO)
  })
  it('singular e plural, e sem ID quando não informado', () => {
    expect(linhaDoCliente({ ...TB, id_cliente: null, observacao: null })).toBe('MRR 4.393,59, Gold, atrasado: 4.393,59, 3 títulos faturado. 1 título vencido.')
    expect(linhaDoCliente({ ...TB, faturamentos: 1, qtd_vencidos: 2, observacao: null })).toContain('1 título faturado. 2 títulos vencidos.')
  })
  it('vários clientes no mesmo mês ficam em ordem de MRR; meses em ordem cronológica', () => {
    const t = montarRelatorio([{ ...TB, previsao_mes: '2026-11-01' }, CARGO], { saudacao: 'Boa tarde' })
    expect(t.indexOf('CARGO PRISMA')).toBeLessThan(t.indexOf('TZ SERVICOS'))
    expect(t.match(/Clientes com risco/g)).toHaveLength(1)
  })
  it('lista churn confirmado à parte e avisa quando não há risco', () => {
    expect(montarRelatorio([], { saudacao: 'Bom dia' })).toContain('Nenhum cliente com risco de churn por inadimplência no momento.')
    expect(montarRelatorio([], { saudacao: 'Bom dia', confirmados: [CARGO] })).toContain('Churn por inadimplência confirmado:\n\nCARGO PRISMA')
  })
  it('churn confirmado traz a data em que foi feito', () => {
    expect(montarRelatorio([], { saudacao: 'Bom dia', confirmados: [{ ...CARGO, observacao: 'Churn confirmado em 20/09/2026. Cancelamento formalizado.' }] })).toContain('3 títulos vencidos. Churn confirmado em 20/09/2026. Cancelamento formalizado.')
  })
  it('mês de outro ano (retroativo) leva o ano no título do bloco', () => {
    expect(montarRelatorio([{ ...TB, previsao_mes: '2025-08-01' }], { saudacao: 'Bom dia', anoAtual: 2026 })).toContain('em agosto de 2025:')
    expect(mesPorExtenso('2026-03-01', 2026)).toBe('março')
  })
  it('mês por extenso e saudação pelo horário', () => {
    expect(mesPorExtenso('2026-03-01')).toBe('março')
    expect([saudacao(9), saudacao(15), saudacao(21)]).toEqual(['Bom dia', 'Boa tarde', 'Boa noite'])
  })
})
