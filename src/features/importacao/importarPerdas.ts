import { getClient } from '@/data/client'
import type { PerdaImport } from '@/lib/perdasXlsx'

const LOTE = 200

export interface ResumoPerdas { gravadas: number; atualizadas: number; noCartorio: number; duracaoMs: number }

/** Notas da lista que já estão no cartório do ProFin (só para informar: a perda vale com ou sem registro de cartório). */
export async function notasNoCartorio(nfs: string[]): Promise<Set<string>> {
  const c = await getClient()
  const achadas = new Set<string>()
  for (let i = 0; i < nfs.length; i += 150) {
    const rows = await c.select<{ nota_fiscal: string }>('cartorio', { columns: 'nota_fiscal', in: { nota_fiscal: nfs.slice(i, i + 150) } })
    rows.forEach((r) => achadas.add(r.nota_fiscal))
  }
  return achadas
}

/** Grava as perdas na tabela de perdas (upsert por nota fiscal): o cartório e a tela de PDD leem dela. */
export async function importarPerdas(linhas: PerdaImport[], arquivo: string, usuarioId: string, onProgress: (pct: number) => void): Promise<ResumoPerdas> {
  const c = await getClient()
  const inicio = Date.now()
  try {
    const existentes = new Set<string>()
    for (let i = 0; i < linhas.length; i += 150) {
      const rows = await c.select<{ nota_fiscal: string }>('perdas', { columns: 'nota_fiscal', in: { nota_fiscal: linhas.slice(i, i + 150).map((l) => l.nota_fiscal) } })
      rows.forEach((r) => existentes.add(r.nota_fiscal))
    }
    const registros = linhas.map((l) => ({ nota_fiscal: l.nota_fiscal, cliente: l.cliente, valor: Math.round(l.valor * 100) / 100, mes_baixa: l.mes, origem: 'planilha' }))
    for (let i = 0; i < registros.length; i += LOTE) {
      await c.upsert('perdas', registros.slice(i, i + LOTE), { onConflict: 'nota_fiscal' })
      onProgress(Math.min(99, Math.round(((i + LOTE) / Math.max(registros.length, 1)) * 100)))
    }
    const duracaoMs = Date.now() - inicio
    await c.insert('importacoes_log', { origem: 'excel:perdas', arquivo, registros: registros.length, duracao_ms: duracaoMs, status: 'sucesso', usuario: usuarioId })
    onProgress(100)
    const noCartorio = (await notasNoCartorio(linhas.map((l) => l.nota_fiscal))).size
    return { gravadas: registros.length - existentes.size, atualizadas: existentes.size, noCartorio, duracaoMs }
  } catch (e) {
    await c.insert('importacoes_log', { origem: 'excel:perdas', arquivo, registros: 0, duracao_ms: Date.now() - inicio, status: 'erro', erro: e instanceof Error ? e.message : String(e), usuario: usuarioId }).catch(() => undefined)
    throw e
  }
}
