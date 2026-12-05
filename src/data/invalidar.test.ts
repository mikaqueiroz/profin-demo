import { describe, expect, it } from 'vitest'
import { QueryClient } from '@tanstack/react-query'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { DOMINIOS, invalidarConcessao, invalidarFaturamento } from './invalidar'

const raiz = join(__dirname, '..')
const arquivos = (d: string): string[] => readdirSync(d).flatMap((n) => { const p = join(d, n); return statSync(p).isDirectory() ? arquivos(p) : /\.tsx?$/.test(n) && !/\.test\./.test(n) ? [p] : [] })

// primeiro item de todas as queryKey: ['chave', …] escritas no app
const chaves = new Set<string>()
for (const f of arquivos(raiz)) for (const m of readFileSync(f, 'utf8').matchAll(/queryKey: \['([^']+)'/g)) chaves.add(m[1])

describe('invalidação de cache por domínio', () => {
  it('todo prefixo dos domínios existe em alguma queryKey do app (sem chave renomeada ou digitada errado)', () => {
    const orfaos = new Set<string>()
    for (const [dominio, prefixos] of Object.entries(DOMINIOS))
      for (const p of prefixos) if (![...chaves].some((k) => k === p || k.startsWith(`${p}-`))) orfaos.add(`${dominio}:${p}`)
    expect([...orfaos]).toEqual([])
  })

  it('só marca como velhas as consultas dos domínios certos', async () => {
    const qc = new QueryClient()
    for (const k of ['fat', 'analise-fat-resumo', 'anuais', 'descontos', 'pipeline', 'cartorio']) qc.setQueryData([k], 1)
    await invalidarFaturamento(qc)
    const velha = (k: string) => qc.getQueryState([k])?.isInvalidated
    expect(['fat', 'analise-fat-resumo', 'anuais', 'descontos'].every(velha)).toBe(true)
    expect(velha('pipeline')).toBe(false)
    expect(velha('cartorio')).toBe(false)
  })

  it('concessão chega ao faturamento, ao painel de descontos e ao risco de churn', async () => {
    const qc = new QueryClient()
    for (const k of ['concessoes-mensal', 'fat', 'descontos', 'churn-risco', 'score-lista']) qc.setQueryData([k], 1)
    await invalidarConcessao(qc)
    expect(['concessoes-mensal', 'fat', 'descontos', 'churn-risco'].every((k) => qc.getQueryState([k])?.isInvalidated)).toBe(true)
    expect(qc.getQueryState(['score-lista'])?.isInvalidated).toBe(false)
  })
})
