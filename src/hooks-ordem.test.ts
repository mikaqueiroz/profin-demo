import { describe, expect, it } from 'vitest'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

// Guarda contra o erro #310 do React (“Rendered more hooks than during the previous render”): um hook chamado DEPOIS de um
// retorno antecipado (if (...) return null) muda a ordem dos hooks quando os dados chegam e derruba a tela inteira.
// Verificação simples e estática: no nível do componente (2 espaços), nenhum hook pode vir depois de um retorno antecipado.

function arquivos(dir: string, acc: string[] = []): string[] {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n)
    if (statSync(p).isDirectory()) arquivos(p, acc)
    else if (p.endsWith('.tsx')) acc.push(p)
  }
  return acc
}

describe('ordem dos hooks', () => {
  it('nenhum hook vem depois de um retorno antecipado do componente', () => {
    const problemas: string[] = []
    for (const f of arquivos('src')) {
      const linhas = readFileSync(f, 'utf8').replace(/\r\n/g, '\n').split('\n')
      let retornoEm = -1
      linhas.forEach((l, i) => {
        if (/^(export )?(default )?function [A-Z]/.test(l) || /^(export )?const [A-Z]\w* = (\(|memo|forwardRef)/.test(l)) retornoEm = -1
        if (/^ {2}if \(.*\) (\{ )?return\b/.test(l)) { if (retornoEm < 0) retornoEm = i + 1; return }
        if (retornoEm > 0 && (/^ {2}(const|let) .*= use[A-Z]\w*\(/.test(l) || /^ {2}use[A-Z]\w*\(/.test(l))) problemas.push(`${f}:${i + 1} (retorno antecipado na linha ${retornoEm}): ${l.trim().slice(0, 80)}`)
      })
    }
    expect(problemas).toEqual([])
  })
})
