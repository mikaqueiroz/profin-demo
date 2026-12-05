import { getClient } from '@/data/client'
import type { ConcessaoImport } from '@/lib/concessoesXlsx'

const LOTE = 100

export interface ResumoConcessoes { novas: number; jaExistiam: number; duracaoMs: number }

const chave = (contrato: string | null, cliente: string, mesInicio: string) => `${contrato ?? cliente}|${mesInicio.slice(0, 7)}`

/** Grava o histórico da planilha. Não sobrescreve nada: concessão com o mesmo contrato e mês de início é mantida como está no ProFin. */
export async function importarConcessoes(linhas: ConcessaoImport[], arquivo: string, usuarioId: string, onProgress: (pct: number) => void): Promise<ResumoConcessoes> {
  const c = await getClient()
  const inicio = Date.now()
  try {
    const existentes = await c.select<{ contrato: string | null; cliente: string; mes_inicio: string; situacao: string }>('concessoes', { columns: 'contrato,cliente,mes_inicio,situacao' })
    const ja = new Set(existentes.filter((e) => !['recusada', 'cancelada'].includes(e.situacao)).map((e) => chave(e.contrato, e.cliente, e.mes_inicio)))
    const novas = linhas.filter((l) => !ja.has(chave(l.contrato, l.cliente, l.mes_inicio)))
    const agora = new Date().toISOString()
    const registros = novas.map((l) => ({
      ...l,
      // Validada na planilha = finalizada (o time já está ciente do que é histórico)
      ...(l.situacao === 'finalizada' ? { finalizacao_ciente_em: l.finalizada_em ?? agora } : {}),
      criado_por: usuarioId,
    }))
    for (let i = 0; i < registros.length; i += LOTE) {
      await c.insert('concessoes', registros.slice(i, i + LOTE))
      onProgress(Math.min(99, Math.round(((i + LOTE) / Math.max(registros.length, 1)) * 100)))
    }
    const duracaoMs = Date.now() - inicio
    await c.insert('importacoes_log', { origem: 'excel:concessoes', arquivo, registros: registros.length, duracao_ms: duracaoMs, status: 'sucesso', usuario: usuarioId })
    onProgress(100)
    return { novas: registros.length, jaExistiam: linhas.length - registros.length, duracaoMs }
  } catch (e) {
    await c.insert('importacoes_log', { origem: 'excel:concessoes', arquivo, registros: 0, duracao_ms: Date.now() - inicio, status: 'erro', erro: e instanceof Error ? e.message : String(e), usuario: usuarioId }).catch(() => undefined)
    throw e
  }
}
