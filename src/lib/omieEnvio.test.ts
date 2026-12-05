import { describe, expect, it } from 'vitest'
import { classificarEnvio, filtrarPorChave, hashesPorChave, resumoEnvio, sha256 } from './omieEnvio'

describe('envio incremental ao Omie', () => {
  it('o hash é estável e muda quando o conteúdo muda', async () => {
    expect(await sha256('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
    const a = await hashesPorChave(['C1', 'C1', 'C2'], [['1', 'x'], ['2', 'y'], ['3', 'z']])
    const b = await hashesPorChave(['C1', 'C1', 'C2'], [['1', 'x'], ['2', 'y'], ['3', 'z']])
    const c = await hashesPorChave(['C1', 'C1', 'C2'], [['1', 'x'], ['2', 'MUDOU'], ['3', 'z']])
    expect(a.get('C1')).toBe(b.get('C1')); expect(a.get('C1')).not.toBe(c.get('C1')); expect(a.get('C2')).toBe(c.get('C2'))   // só o contrato que mudou muda
    expect(a.size).toBe(2)
  })
  it('classifica em novo, alterado e igual pelo último envio', () => {
    const itens = classificarEnvio(new Map([['A', 'h1'], ['B', 'h2'], ['C', 'h3']]), new Map([['A', 'h1'], ['B', 'velho']]))
    expect(Object.fromEntries(itens.map((i) => [i.chave, i.situacao]))).toEqual({ A: 'igual', B: 'alterado', C: 'novo' })
    expect(resumoEnvio(itens)).toEqual({ novos: 1, alterados: 1, iguais: 1 })
  })
  it('mantém só as linhas dos contratos escolhidos', () => {
    const r = filtrarPorChave(['A', 'A', 'B', 'C'], [[1], [2], [3], [4]], new Set(['A', 'C']))
    expect(r.chaves).toEqual(['A', 'A', 'C']); expect(r.linhas).toEqual([[1], [2], [4]])
  })
})
