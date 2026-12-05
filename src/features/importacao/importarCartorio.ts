import { getClient } from '@/data/client'
import type { CartorioImport } from '@/lib/cartorioXlsx'

const LOTE = 200

/** Quantas notas da planilha já existem nos títulos importados do Omie (para conferir se "Título" é mesmo o nº da NF). */
export async function contarNotasEncontradas(nfs: string[]): Promise<number> {
  const c = await getClient()
  const achadas = new Set<string>()
  for (let i = 0; i < nfs.length; i += 150) {
    const rows = await c.select<{ nota_fiscal: string }>('titulos', { columns: 'nota_fiscal', in: { nota_fiscal: nfs.slice(i, i + 150) } })
    rows.forEach((r) => achadas.add(r.nota_fiscal))
  }
  return achadas.size
}

export interface ResumoCartorio { notas: number; duracaoMs: number }

/** Grava as notas no cartório (upsert por nota fiscal) e registra o log. Por padrão não sobrescreve o que já existe no ProFin. */
export async function importarCartorio(
  linhas: CartorioImport[], opts: { sobrescrever: boolean }, arquivo: string, usuarioId: string, onProgress: (pct: number) => void,
): Promise<ResumoCartorio> {
  const c = await getClient()
  const inicio = Date.now()
  try {
    for (let i = 0; i < linhas.length; i += LOTE) {
      await c.upsert('cartorio', linhas.slice(i, i + LOTE), { onConflict: 'nota_fiscal', ignoreDuplicates: !opts.sobrescrever })
      onProgress(Math.min(99, Math.round(((i + LOTE) / linhas.length) * 100)))
    }
    const duracaoMs = Date.now() - inicio
    await c.insert('importacoes_log', { origem: 'excel:cartorio', arquivo, registros: linhas.length, duracao_ms: duracaoMs, status: 'sucesso', usuario: usuarioId })
    onProgress(100)
    return { notas: linhas.length, duracaoMs }
  } catch (e) {
    await c.insert('importacoes_log', { origem: 'excel:cartorio', arquivo, registros: 0, duracao_ms: Date.now() - inicio, status: 'erro', erro: e instanceof Error ? e.message : String(e), usuario: usuarioId }).catch(() => undefined)
    throw e
  }
}
