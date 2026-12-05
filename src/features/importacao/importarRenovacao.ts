import { getClient } from '@/data/client'
import { executarImportacao } from './importar'
import { competenciaDaAba, type PlanilhaRenovacao } from '@/lib/renovacaoXlsx'
import { normalizar, type Matriz } from '@/lib/omie'

/** Lê só as abas que importam (meses, ÍNDICE, BASE DE CONTRATOS) — o arquivo tem abas pesadas de exportação do Omie. */
export async function lerPastaDeRenovacao(file: File): Promise<Record<string, Matriz>> {
  const XLSX = await import('xlsx')
  const wb = XLSX.read(await file.arrayBuffer(), { type: 'array', cellDates: false })
  const out: Record<string, Matriz> = {}
  for (const nome of wb.SheetNames) {
    const n = normalizar(nome)
    if (!competenciaDaAba(nome) && n !== 'indice' && n !== 'base de contratos' && !n.startsWith('servicos e nfs')) continue
    out[nome] = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[nome], { header: 1, raw: true, defval: null, blankrows: true })
  }
  return out
}

const LOTE = 500
async function emLotes<T>(itens: T[], fn: (l: T[]) => Promise<void>) {
  for (let i = 0; i < itens.length; i += LOTE) await fn(itens.slice(i, i + LOTE))
}

export interface OpcoesRenovacao { incluirContratos: boolean; sobrescrever: boolean }
export interface ResumoRenovacao { ciclos: number; perfis: number; etapas: number; indices: number; contratos: number; semContrato: number; congelados: number; duracaoMs: number }

export async function contarContratosFaltantes(p: PlanilhaRenovacao, incluirContratos: boolean): Promise<number> {
  if (incluirContratos && p.contratosBase) return 0
  const existentes = new Set((await (await getClient()).select<{ numero: string }>('contratos', { columns: 'numero' })).map((x) => x.numero))
  return p.ciclos.filter((c) => !existentes.has(c.numero_contrato)).length
}

export async function importarPlanilhaRenovacao(
  p: PlanilhaRenovacao, opts: OpcoesRenovacao, arquivo: string, usuarioId: string, onProgress: (pct: number, etapa: string) => void,
): Promise<ResumoRenovacao> {
  const c = await getClient()
  const inicio = Date.now()
  const ignorar = !opts.sobrescrever
  try {
    let contratos = 0
    if (opts.incluirContratos && p.contratosBase) {
      onProgress(3, 'Contratos e clientes')
      const r = await executarImportacao('contratos', p.contratosBase, `${arquivo} (aba ${p.abaContratos})`, usuarioId, (pct) => onProgress(3 + Math.round(pct * 0.3), 'Contratos e clientes'))
      contratos = r.registros
    }
    onProgress(35, 'Conferindo contratos')
    const existentes = new Set((await c.select<{ numero: string }>('contratos', { columns: 'numero' })).map((x) => x.numero))
    const ciclos = p.ciclos.filter((x) => existentes.has(x.numero_contrato))
    const chaves = new Set(ciclos.map((x) => `${x.numero_contrato}|${x.competencia}`))
    const perfis = p.perfis.filter((x) => existentes.has(x.numero_contrato))
    const etapas = p.etapas.filter((e) => chaves.has(`${e.numero_contrato}|${e.competencia}`))

    onProgress(40, 'Índices de correção')
    await c.upsert('indices_correcao', p.indices, { onConflict: 'indice,competencia', ignoreDuplicates: ignorar })

    onProgress(50, 'Perfis dos contratos')
    await emLotes(perfis, (l) => c.upsert('renovacao_perfil', l, { onConflict: 'numero_contrato', ignoreDuplicates: ignorar }))

    onProgress(62, 'Renovações')
    const linhasCiclo = ciclos.map(({ statusPlanilha: _s, ...resto }) => resto)
    await emLotes(linhasCiclo, (l) => c.upsert('renovacao_ciclos', l, { onConflict: 'numero_contrato,competencia', ignoreDuplicates: ignorar }))

    onProgress(80, 'Etapas concluídas')
    await emLotes(etapas.map((e) => ({ ...e, feita_por: usuarioId, origem: 'planilha' })), (l) =>
      c.upsert('renovacao_etapas_feitas', l, { onConflict: 'numero_contrato,competencia,etapa', ignoreDuplicates: true }))

    onProgress(95, 'Congelando valores já renovados')
    const congelados = await c.rpc<number>('congelar_ciclos_renovados')

    const duracaoMs = Date.now() - inicio
    await c.insert('importacoes_log', { origem: 'excel:renovacao', arquivo, registros: ciclos.length, duracao_ms: duracaoMs, status: 'sucesso', usuario: usuarioId })
    onProgress(100, 'Concluído')
    return { ciclos: ciclos.length, perfis: perfis.length, etapas: etapas.length, indices: p.indices.length, contratos, semContrato: p.ciclos.length - ciclos.length, congelados: congelados ?? 0, duracaoMs }
  } catch (e) {
    await c.insert('importacoes_log', { origem: 'excel:renovacao', arquivo, registros: 0, duracao_ms: Date.now() - inicio, status: 'erro', erro: e instanceof Error ? e.message : String(e), usuario: usuarioId }).catch(() => undefined)
    throw e
  }
}
