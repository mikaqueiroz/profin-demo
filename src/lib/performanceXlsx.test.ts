import { describe, expect, it } from 'vitest'
import { montarAbasPerformance, parseTickets, type DadosPerformance } from './performanceXlsx'
import type { PerformanceCliente } from '@/data/performance'

const cli = (p: Partial<PerformanceCliente>): PerformanceCliente => ({
  cnpj: '1', cliente: 'CLIENTE', cohort: '2026-06-01', mrr: 1000, situacao_contrato: 'Ativo', cancelou_antes_12m: false, qtd_titulos: 3, qtd_atrasos: 0, atrasos_acima_5d: 0, media_dias_atraso: null, maior_atraso: 0, qtd_aberto: 0, valor_aberto: 0,
  status_titulos: null, critico: false, hs: null, risco_financeiro: null, ciclo_vida: null, risco_churn: null, motivo: null, responsavel: null, acao_recomendada: null, acao_praticada: false, alinhar_cx: false, responsavel_sugerido: null, acao_sugerida: null, atualizado_em: null, ...p,
})
const dados: DadosPerformance = {
  resumo: { meses: 3, inicio: '2026-05-01', fim: '2026-07-31', minimo_atrasos: 2, novos: 3, cancelados: 0, suspensos: 0, com_atraso: 2, criticos: 1, valor_aberto: 4695.87, taxa_inadimplencia: 0.6667, com_hs: 2, hs_baixo: 1, pct_hs_baixo: 0.5, risco_churn: { Alto: 1, 'Médio': 0, Baixo: 1 }, risco_financeiro: { Alto: 1, 'Médio': 1, Baixo: 0 }, analisados: 2, acoes_pendentes: 1, cohorts: [] },
  clientes: [
    cli({ cnpj: '1', cliente: 'CONCREFORT', qtd_atrasos: 18, qtd_aberto: 12, valor_aberto: 4695.87, media_dias_atraso: 34.4, status_titulos: '12 título(s) permanecem em aberto', hs: 43, risco_financeiro: 'Alto', risco_churn: 'Alto', ciclo_vida: 'Sucesso do Cliente', motivo: 'Dificuldade financeira', responsavel: 'financeiro + CX', acao_recomendada: 'Ações em andamento' }),
    cli({ cnpj: '2', cliente: 'DELTEX', cohort: '2026-05-01', qtd_atrasos: 2, media_dias_atraso: 2, status_titulos: 'Todos os títulos foram pagos (com atraso)', hs: 16, risco_financeiro: 'Médio', risco_churn: 'Médio', ciclo_vida: 'Implantação' }),
    cli({ cnpj: '3', cliente: 'EM DIA', cohort: '2026-07-01' }),
  ],
  cohort: [
    { cnpj: '1', cliente: 'CONCREFORT', cohort: '2026-06-01', mrr: 390, qtd_atrasos: 18, faturado: [390, 520.2] },
    { cnpj: '2', cliente: 'DELTEX', cohort: '2026-05-01', mrr: 1190, qtd_atrasos: 2, faturado: [1190, 1201.9, 1201.9] },
    { cnpj: '3', cliente: 'EM DIA', cohort: '2026-07-01', mrr: 600, qtd_atrasos: 0, faturado: [600] },
  ],
  titulos: [{ situacao: 'Recebido', nota_fiscal: '28491', cliente: 'DELTEX', cohort: '2026-05-01', vencimento: '2026-06-10', ultimo_recebimento: '2026-06-12', valor_liquido: 1190, categoria: 'Serviços Prestados', numero_contrato: 'C-1' }],
  inativos: [{ situacao: 'Suspenso', numero: '2019/00065', cliente: 'ARGOLOG', cnpj: '98288095000195', dia_faturamento: 1, vigencia_inicial: '2019-07-01', vigencia_final: '2024-12-20', valor_mensal: 1092.56, tipo_faturamento: 'Todo Mês (mensal)', vendedor: 'Fulano', observacoes: 'Cancelamento solicitado' }],
  tickets: [{ ticket_id: '47333076914', nome: 'VERDE FLORESTAL LTDA', pipeline: 'Retenção', status: 'Informações Financeiras (Cancelamento recebido)', criado_em: '2026-07-30', prioridade: null, proprietario: null, fonte: 'Formulário', ultima_atividade: '2026-07-31' }],
  hoje: '2026-08-01', minimo: 2,
}

describe('exportação da análise de performance', () => {
  const abas = montarAbasPerformance(dados)
  const matriz = (nome: string) => { const a = abas.find((x) => x.nome === nome)!; return [a.colunas.map((c) => c.titulo), ...a.linhas.map((l) => a.colunas.map((c) => c.valor(l as never)))] }
  it('traz as 8 abas do anexo, na mesma ordem, e a planilha de trabalho no fim', () => {
    expect(abas.map((a) => a.nome)).toEqual(['Dashboard', 'Comportamento Financeiro de Mer', 'Clientes com Atraso', 'COHORT', 'Base finanças - CR', 'Situação Financeira', 'Cancelados e suspensos', 'Tickets pipeline retenção', 'Planilha de trabalho'])
  })
  it('Dashboard: indicadores do topo e a relação dos clientes com atraso', () => {
    const m = matriz('Dashboard')
    expect(m[0][0]).toContain('DASHBOARD — PERFORMANCE FINANCEIRA  |  NOVOS CLIENTES')
    expect(m[1][0]).toContain('Referência: 01/08/2026')
    expect(m[4][1]).toBe(3) // novos clientes (linha 5 da planilha)
    expect(m[4][7]).toBeCloseTo(0.295, 2) // saúde do cliente: média do HS (43% e 16%)
    expect(m[8][4]).toBe(4695.87) // valor total em aberto
    expect(m[8][7]).toBeCloseTo(0.6667, 3) // taxa de inadimplência: 2 de 3
    const cab = m.findIndex((l) => l[1] === 'Nome Fantasia')
    expect(m.slice(cab + 1).map((l) => l[1])).toEqual(['CONCREFORT', 'DELTEX'])
    expect(m[cab + 1].slice(2, 9)).toEqual(['jun. de 26', 18, 12, 4695.87, '12 título(s) permanecem em aberto', 34.4, 'Não'])
  })
  it('Clientes com atraso: análise de risco de churn escrita como na planilha', () => {
    const m = matriz('Clientes com Atraso')
    expect(m[0][0]).toContain('ANÁLISE DE INADIMPLÊNCIA E RISCO FINANCEIRO')
    expect(m[1][0]).toContain('Total com atraso: 2 de 3 clientes')
    expect(m.find((l) => l[0] === 'CONCREFORT')?.[5]).toBe('Sim — Alto Risco')
    expect(m.find((l) => l[0] === 'DELTEX')?.[9]).toBe('Sim') // ciclo de vida em implantação: verificar
  })
  it('COHORT: total, cada cohort e cada cliente, com o faturado de cada mês ÷ MRR', () => {
    const m = matriz('COHORT')
    expect(m[0].slice(0, 5)).toEqual(['Cohort', 'MRR inicial', 'M0', 'M1', 'M2'])
    const total = m.find((l) => l[0] === 'Total')!
    expect(total[1]).toBe(2180)
    expect(total[2]).toBe(1) // M0
    expect(total[4]).toBe(1.01) // M2: só o cohort de maio chegou a M2 (1201,9 ÷ 1190)
    expect(m.find((l) => l[0] === 'DELTEX')?.slice(2, 5)).toEqual([1, 1.01, 1.01])
    expect(m.find((l) => l[0] === 'EM DIA')?.[5]).toBe('ADIMPLENTE')
  })
  it('Situação financeira, base do CR, cancelados e tickets', () => {
    expect(matriz('Situação Financeira')[0][6]).toBe('Títulos Em Atraso (01/08/2026)')
    expect(matriz('Situação Financeira')[1].slice(2, 7)).toEqual(['CONCREFORT', 'Não', 18, 6, 12])
    expect(matriz('Base finanças - CR')[1][1]).toBe('28491')
    expect(matriz('Cancelados e suspensos')[1].slice(0, 3)).toEqual(['Suspenso', '2019/00065', 'ARGOLOG'])
    expect(matriz('Tickets pipeline retenção')[1][0]).toBe('47333076914')
    expect(matriz('Comportamento Financeiro de Mer')[2][0]).toBe(2016)
  })
})

describe('tickets de retenção (HubSpot)', () => {
  const cab = ['Ticket ID', 'Nome do ticket', 'Pipeline', 'Status do ticket', 'Data de criação', 'Prioridade', 'Proprietário do ticket', 'Fonte', 'Data da última atividade']
  it('lê o relatório e ignora ticket repetido', () => {
    const p = parseTickets([cab, ['47333076914', 'VERDE FLORESTAL LTDA', 'Retenção', 'Em proposta', 46233.675, null, 'Pedro Lima', 'Formulário', 46234.3333], ['47333076914', 'VERDE FLORESTAL LTDA', 'Retenção', 'Em proposta', 46233.675, null, null, null, null], [null, null]] as never)
    expect(p.erro).toBeUndefined()
    expect(p.linhas).toHaveLength(1)
    expect(p.linhas[0]).toMatchObject({ ticket_id: '47333076914', pipeline: 'Retenção', status: 'Em proposta', proprietario: 'Pedro Lima', criado_em: '2026-07-30' })
    expect(p.pipelines).toEqual({ Retenção: 1 })
  })
  it('recusa arquivo que não é de tickets', () => {
    expect(parseTickets([['Nome', 'Valor'], ['x', 1]] as never).erro).toMatch(/Ticket ID/)
  })
})
