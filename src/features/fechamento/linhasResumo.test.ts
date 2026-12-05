import { describe, expect, it } from 'vitest'
import { LINHAS_RESUMO } from './Indicadores'

describe('LINHAS_RESUMO (exportação do fechamento do mês)', () => {
  it('traz as linhas da matriz com a unidade certa', () => {
    const por = Object.fromEntries(LINHAS_RESUMO.map((l) => [l.nome, l.unidade]))
    expect(por['Previsão de Recebimento']).toBe('R$')
    expect(por['% Recebimento']).toBe('%')
    expect(por['Taxa de renovação']).toBe('%')
    expect(por['Total renovados']).toBe('qtd')
    expect(LINHAS_RESUMO.length).toBeGreaterThan(25)
  })
})
