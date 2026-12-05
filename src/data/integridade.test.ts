import { describe, expect, it } from 'vitest'
import { versoesFaltantes } from './integridade'

describe('versões do banco', () => {
  it('acha a atualização que ficou para trás no meio, mesmo com o banco numa versão maior', () => {
    const esperadas: Array<[number, string]> = [[158, 'a'], [159, 'b'], [160, 'c'], [161, 'd']]
    expect(versoesFaltantes(esperadas, [158, 159, 161])).toEqual([[160, 'c']])
    expect(versoesFaltantes(esperadas, [158, 159, 160, 161])).toEqual([])
  })
})
