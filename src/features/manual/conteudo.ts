// Reúne as seções do manual (cada arquivo de ./secoes exporta uma lista) e oferece a busca.
import type { Secao, Tarefa } from './tipos'
import { ORDEM_GRUPOS, ORDEM_SLUGS } from './rotas'

const arquivos = import.meta.glob<Record<string, unknown>>('./secoes/*.ts', { eager: true })
const pos = (slug: string) => { const i = ORDEM_SLUGS.indexOf(slug); return i < 0 ? 999 : i }

export const SECOES: Secao[] = Object.values(arquivos)
  .flatMap((m) => Object.values(m).filter(Array.isArray) as Secao[][])
  .flat()
  .sort((a, b) => pos(a.slug) - pos(b.slug))

export const porSlug = (slug: string | undefined): Secao | undefined => SECOES.find((s) => s.slug === slug)

/** Seções agrupadas na ordem do índice. */
export function porGrupo(lista: Secao[] = SECOES): Array<{ grupo: string; secoes: Secao[] }> {
  const grupos = [...new Set(lista.map((s) => s.grupo))].sort((a, b) => (ORDEM_GRUPOS.indexOf(a) + 1 || 99) - (ORDEM_GRUPOS.indexOf(b) + 1 || 99))
  return grupos.map((g) => ({ grupo: g, secoes: lista.filter((s) => s.grupo === g) }))
}

export const normaliza = (s: string): string => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

const textoTarefa = (t: Tarefa) => [t.titulo, ...t.passos, t.resultado ?? '', t.atencao ?? ''].join(' ')
const textoSecao = (s: Secao) => [s.titulo, s.paraQueServe, s.quem, ...(s.antesDeComecar ?? []), ...s.tarefas.map(textoTarefa), ...(s.dicas ?? []), ...(s.cuidados ?? []), ...(s.glossario ?? []).flat()].join(' ')

export interface ResultadoBusca { secao: Secao; tarefas: Tarefa[] }

/** Todas as palavras digitadas precisam aparecer (sem acento e sem diferenciar maiúsculas). Devolve as seções e as tarefas que casam. */
export function buscar(consulta: string, lista: Secao[] = SECOES): ResultadoBusca[] {
  const termos = normaliza(consulta).split(/\s+/).filter((t) => t.length >= 2)
  if (!termos.length) return []
  const tudo = (txt: string) => { const n = normaliza(txt); return termos.every((t) => n.includes(t)) }
  return lista.filter((s) => tudo(textoSecao(s))).map((s) => ({ secao: s, tarefas: s.tarefas.filter((t) => tudo(textoTarefa(t))) }))
}
