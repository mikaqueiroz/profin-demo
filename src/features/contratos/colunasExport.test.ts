import { describe, expect, it } from 'vitest'
import type { ContratoLinha } from '@/data/contratosCad'
import { COLUNAS_EXPORT, COLUNAS_PADRAO, colunasPorChave, GRUPOS_EXPORT, MODELOS_EXPORT, type DadosExport } from './colunasExport'

const c: ContratoLinha = { numero: '2026/00010', cnpj: '12345678000199', cliente: 'Cliente X', situacao: 'Ativo', vigencia_inicial: '2025-03-10', vigencia_final: '2027-03-10', valor_mensal: 1000, projeto_omie: 'Variavel', indice: 'IPCA', modelo_renovacao: 'Aditivo', qtd_servicos: 2, qtd_unidades: 3, empresas: [101, 102], valor_calculado: 1250.5, sinais: ['sem_servico', 'sem_projeto'], fidelidade_meses: 12, fidelidade_fim: '2026-03-10' }
const dados: DadosExport = {
  c,
  k: { numero: c.numero, origem: 'profin', dia_faturamento: 5, tipo_faturamento: 'Mensal', periodicidade_meses: 1, vendedor: 'Ana', observacoes: null, fidelidade_inicio: null, implantacao_valor: 500, implantacao_faturar_em: '2026-12-01', cobranca_inicio: null, omie_extra: { dias_vencimento: '15' } },
  p: { numero_contrato: c.numero, indice: 'IGP-M', tipo_pagamento: 'Pós-Pago', modelo_renovacao: 'Automática', observacoes: 'combinado', isento_renovacao: false },
}

describe('colunas da exportação de contratos', () => {
  it('chaves e títulos não se repetem, todo grupo existe e os atalhos só usam colunas do catálogo', () => {
    const chaves = COLUNAS_EXPORT.map((x) => x.chave)
    expect(new Set(chaves).size).toBe(chaves.length); expect(new Set(COLUNAS_EXPORT.map((x) => x.titulo)).size).toBe(chaves.length)
    for (const x of COLUNAS_EXPORT) expect(GRUPOS_EXPORT).toContain(x.grupo)
    for (const ch of [...COLUNAS_PADRAO, ...MODELOS_EXPORT.flatMap((m) => m.chaves)]) expect(chaves).toContain(ch)
  })
  it('traz índice, tipo de renovação e pagamento do perfil de renovação (o do perfil vale sobre o da lista)', () => {
    const v = (ch: string) => colunasPorChave([ch])[0].valor(dados)
    expect(v('indice')).toBe('IGP-M'); expect(v('modelo_renovacao')).toBe('Automática'); expect(v('tipo_pagamento')).toBe('Pós-Pago')
    expect(v('isento_renovacao')).toBe('Não')
  })
  it('sem os dados extras, cai no que a lista já tem e deixa o resto vazio', () => {
    const v = (ch: string) => colunasPorChave([ch])[0].valor({ c })
    expect(v('indice')).toBe('IPCA'); expect(v('modelo_renovacao')).toBe('Aditivo'); expect(v('tipo_pagamento')).toBeUndefined(); expect(v('proxima_renovacao')).toBe('')
  })
  it('datas em dd/mm/aaaa, valores, dia de vencimento, diferença e apontamentos', () => {
    const v = (ch: string) => colunasPorChave([ch])[0].valor(dados)
    expect(v('vigencia_final')).toBe('10/03/2027'); expect(v('implantacao_faturar_em')).toBe('01/12/2026'); expect(v('valor_mensal')).toBe(1000)
    expect(v('diferenca')).toBe(250.5); expect(v('dia_vencimento')).toBe(15); expect(v('empresas')).toBe('101; 102'); expect(v('origem')).toBe('ProFin')
    expect(v('apontamentos')).toBe('Sem serviço; Sem projeto')
  })
  it('a ordem das colunas exportadas segue o catálogo, não a ordem da escolha', () => {
    expect(colunasPorChave(['valor_mensal', 'numero', 'indice']).map((x) => x.chave)).toEqual(['numero', 'indice', 'valor_mensal'])
  })
})
