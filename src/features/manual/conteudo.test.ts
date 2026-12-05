import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { buscar, normaliza, porGrupo, porSlug, SECOES } from './conteudo'
import { ORDEM_GRUPOS, ORDEM_SLUGS, SLUG_POR_ROTA } from './rotas'
import { MANUAL_ATE_MIGRACAO } from './cobertura'

describe('manual do ProFin', () => {
  it('cada tela do menu tem a sua seção, e os slugs não se repetem', () => {
    const slugs = SECOES.map((s) => s.slug)
    expect(new Set(slugs).size).toBe(slugs.length)
    for (const [rota, slug] of Object.entries(SLUG_POR_ROTA)) expect(porSlug(slug), `seção ${slug} (${rota})`).toBeTruthy()
    for (const s of SECOES) expect(ORDEM_SLUGS, `ordem de ${s.slug}`).toContain(s.slug)
  })
  it('as seções seguem o formato: slug válido, grupo conhecido, tarefas com passos', () => {
    for (const s of SECOES) {
      expect(s.slug).toMatch(/^[a-z0-9-]+$/); expect(ORDEM_GRUPOS, s.slug).toContain(s.grupo)
      expect(s.titulo.trim().length).toBeGreaterThan(2); expect(s.paraQueServe.trim().length).toBeGreaterThan(10); expect(s.quem.trim().length).toBeGreaterThan(3)
      expect(s.tarefas.length, `${s.slug} sem tarefas`).toBeGreaterThan(0)
      if (s.rota) expect(s.rota.startsWith('/')).toBe(true)
      for (const t of s.tarefas) { expect(t.titulo.trim().length, `${s.slug}: tarefa sem título`).toBeGreaterThan(3); expect(t.passos.length, `${s.slug}: ${t.titulo}`).toBeGreaterThan(0); for (const p of t.passos) expect(p.trim().length).toBeGreaterThan(3) }
      for (const t of s.tarefas) for (const v of t.verTambem ?? []) expect(porSlug(v), `${s.slug}: ver também ${v}`).toBeTruthy()
    }
  })
  it('cada print do manual existe em public/manual-img e aponta para um passo da tarefa', () => {
    let n = 0
    for (const s of SECOES) for (const t of s.tarefas) for (const m of t.imagens ?? []) {
      n++; expect(existsSync(`public/manual-img/${m.arquivo}`), `${s.slug}: ${m.arquivo}`).toBe(true)
      expect(m.passo, `${s.slug}: ${t.titulo}`).toBeGreaterThanOrEqual(1); expect(m.passo).toBeLessThanOrEqual(t.passos.length); expect(m.legenda.length).toBeGreaterThan(10)
    }
    expect(n).toBeGreaterThan(0)
  })
  it('toda tela do aplicativo (rota do App.tsx) tem seção no manual', () => {
    const app = readFileSync('src/App.tsx', 'utf8')
    const rotas = [...app.matchAll(/<Route path="([^"]+)"/g)].map((m) => '/' + m[1]).filter((r) => !r.includes(':') && !r.includes('*') && !r.startsWith('/manual'))
    const semManual = rotas.filter((r) => !(r in SLUG_POR_ROTA))
    expect(semManual, `rotas sem seção no manual (rotas.ts): ${semManual.join(', ')}`).toEqual([])
  })
  it('o manual foi revisado até a última migration (avance MANUAL_ATE_MIGRACAO em cobertura.ts depois de atualizar o manual)', () => {
    const ultima = Math.max(...readdirSync('supabase/migrations').filter((f) => /^d{4}_/.test(f)).map((f) => Number(f.slice(0, 4))))
    expect(MANUAL_ATE_MIGRACAO, `há migration ${ultima} e o manual foi revisado só até a ${MANUAL_ATE_MIGRACAO}`).toBeGreaterThanOrEqual(ultima)
  })
  it('o índice agrupa na ordem do menu', () => {
    const g = porGrupo().map((x) => x.grupo)
    expect([...g].sort((a, b) => ORDEM_GRUPOS.indexOf(a) - ORDEM_GRUPOS.indexOf(b))).toEqual(g)
  })
  it('a busca ignora acento e maiúsculas e exige todas as palavras', () => {
    expect(normaliza('Cartório')).toBe('cartorio')
    expect(buscar('CARTORIO').some((r) => r.secao.slug === 'cartorio')).toBe(true)
    expect(buscar('palavra-que-nao-existe-em-lugar-nenhum xyz')).toEqual([])
    expect(buscar('a')).toEqual([])
  })
})
