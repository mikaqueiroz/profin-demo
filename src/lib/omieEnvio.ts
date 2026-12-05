// Envio incremental ao Omie: impressão digital (hash) do conteúdo de cada contrato/empresa e comparação com o último envio confirmado (migration 0148).
export type SituacaoEnvio = 'novo' | 'alterado' | 'igual'
export interface ItemEnvio { chave: string; hash: string; situacao: SituacaoEnvio }

/** SHA-256 em hexadecimal (Web Crypto; cai num hash simples só se o ambiente não tiver). */
export async function sha256(texto: string): Promise<string> {
  const subtle = typeof crypto !== 'undefined' ? crypto.subtle : undefined
  if (subtle) {
    const buf = await subtle.digest('SHA-256', new TextEncoder().encode(texto))
    return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('')
  }
  let h = 0x811c9dc5; for (let i = 0; i < texto.length; i++) { h ^= texto.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0 }
  return `fnv-${h.toString(16)}-${texto.length}`
}

/** Um hash por chave (contrato ou CNPJ): as linhas da planilha de cada chave, na ordem em que saem. `chaves[i]` é a chave da linha `linhas[i]`. */
export async function hashesPorChave(chaves: string[], linhas: Array<Array<string | number>>): Promise<Map<string, string>> {
  const grupos = new Map<string, Array<Array<string | number>>>()
  chaves.forEach((c, i) => { const g = grupos.get(c) ?? []; g.push(linhas[i]); grupos.set(c, g) })
  const out = new Map<string, string>()
  for (const [c, ls] of grupos) out.set(c, await sha256(JSON.stringify(ls)))
  return out
}

/** Compara o conteúdo de hoje com o do último envio confirmado: novo (nunca enviado), alterado (hash diferente) ou igual. */
export function classificarEnvio(atual: Map<string, string>, estado: Map<string, string>): ItemEnvio[] {
  return [...atual].map(([chave, hash]) => ({ chave, hash, situacao: !estado.has(chave) ? 'novo' as const : estado.get(chave) !== hash ? 'alterado' as const : 'igual' as const }))
}
export const resumoEnvio = (itens: ItemEnvio[]) => ({ novos: itens.filter((i) => i.situacao === 'novo').length, alterados: itens.filter((i) => i.situacao === 'alterado').length, iguais: itens.filter((i) => i.situacao === 'igual').length })

/** Mantém só as linhas das chaves escolhidas. */
export function filtrarPorChave<T>(chaves: string[], linhas: T[], manter: Set<string>): { chaves: string[]; linhas: T[] } {
  const idx = chaves.map((c, i) => (manter.has(c) ? i : -1)).filter((i) => i >= 0)
  return { chaves: idx.map((i) => chaves[i]), linhas: idx.map((i) => linhas[i]) }
}
