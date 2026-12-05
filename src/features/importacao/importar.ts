import { getClient } from '@/data/client'
import { reconciliarTitulosOmie, recalcularScore, validarAssiduidade, type ReconciliacaoOmie } from '@/data/api'
import { addMonthsISO, todayISO } from '@/lib/format'
import type { ContratoImport, Matriz, ResultadoParse, TituloImport } from '@/lib/omie'
import { ehCsv, lerCsv } from './csv'

export type TipoImportacao = 'contas_a_receber' | 'contratos'

/** Lê a primeira aba, ou a primeira cujo nome casa com `aba` (planilhas com várias abas). Arquivo .csv é lido como uma planilha de uma aba só (datas em dia/mês/ano). */
export async function lerPlanilha(file: File, aba?: RegExp): Promise<Matriz> {
  if (ehCsv(file)) return lerCsv(await file.arrayBuffer())
  const XLSX = await import('xlsx')
  const wb = XLSX.read(await file.arrayBuffer(), { type: 'array', cellDates: false })
  const nome = aba ? wb.SheetNames.find((n) => aba.test(n)) : wb.SheetNames[0]
  if (aba && !nome) throw new Error('A aba esperada não foi encontrada na planilha (' + wb.SheetNames.slice(0, 6).join(', ') + ').')
  const ws = wb.Sheets[nome ?? wb.SheetNames[0]]
  if (!ws) throw new Error('A planilha está vazia.')
  // raw:true mantém datas como número serial (convertidas sem fuso em lib/omie)
  return XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, raw: true, defval: null, blankrows: true })
}

const LOTE = 500

async function emLotes<T>(itens: T[], fn: (lote: T[]) => Promise<void>, onProgress: (feito: number) => void) {
  for (let i = 0; i < itens.length; i += LOTE) {
    await fn(itens.slice(i, i + LOTE))
    onProgress(Math.min(i + LOTE, itens.length))
  }
}

export interface ResumoImportacao { registros: number; duracaoMs: number; clientesNovos: number; reconciliacao?: ReconciliacaoOmie; /** etapas pós-importação que falharam (a importação em si deu certo) */ avisos: string[] }

const motivo = (e: unknown) => (e instanceof Error ? e.message : String(e))

/** Grava clientes → registros (upsert por chave) → log. Em qualquer falha, o log registra o erro e o status. */
export async function executarImportacao(
  tipo: TipoImportacao,
  parse: ResultadoParse<TituloImport> | ResultadoParse<ContratoImport>,
  arquivo: string,
  usuarioId: string,
  onProgress: (pct: number, etapa: string) => void,
): Promise<ResumoImportacao> {
  const c = await getClient()
  const inicio = Date.now()
  const total = parse.clientes.length + parse.linhas.length
  let feitos = 0
  const avanca = (n: number, etapa: string) => { feitos += n; onProgress(Math.min(99, Math.round((feitos / total) * 100)), etapa) }
  const origem = `excel:${tipo}`

  try {
    // Contratos trazem razão social/fantasia confiáveis → atualizam o cadastro.
    // Títulos só criam clientes que ainda não existem (não sobrescrevem nomes melhores).
    const ignorar = tipo === 'contas_a_receber'
    let anterior = 0
    await emLotes(parse.clientes, (lote) => c.upsert('clientes', lote, { onConflict: 'cnpj', ignoreDuplicates: ignorar }), (f) => { avanca(f - anterior, 'Clientes'); anterior = f })
    anterior = 0
    if (tipo === 'contas_a_receber') {
      await emLotes(parse.linhas as TituloImport[], (lote) => c.upsert('titulos', lote, { onConflict: 'id_omie' }), (f) => { avanca(f - anterior, 'Títulos'); anterior = f })
    } else {
      await emLotes(parse.linhas as ContratoImport[], (lote) => c.upsert('contratos', lote, { onConflict: 'numero' }), (f) => { avanca(f - anterior, 'Contratos'); anterior = f })
    }
    let reconciliacao: ReconciliacaoOmie | undefined
    const avisos: string[] = []
    if (tipo === 'contas_a_receber') {
      // Título em aberto que não veio no arquivo foi excluído no Omie: sai da cobrança (com trava de segurança no banco).
      onProgress(97, 'Conferindo títulos excluídos no Omie')
      reconciliacao = await reconciliarTitulosOmie((parse.linhas as TituloImport[]).map((l) => l.id_omie)).catch((e) => { avisos.push(`Conferência dos títulos excluídos no Omie não rodou (${motivo(e)}). Os títulos foram importados; nenhum foi marcado como excluído.`); return undefined })
    }
    if (tipo === 'contas_a_receber') {
      // Confirma e TRAVA o faturamento do mês corrente e dos dois anteriores: quem já foi validado não é questionado de novo.
      onProgress(98, 'Validando assiduidade de faturamento')
      const mes = `${todayISO().slice(0, 7)}-01`
      for (const m of [mes, addMonthsISO(mes, -1), addMonthsISO(mes, -2)]) await validarAssiduidade(m).catch((e) => { avisos.push(`Assiduidade de ${m.slice(0, 7)} não foi validada (${motivo(e)}). O mês fica sem travar até a próxima importação.`) })
    }
    onProgress(99, 'Recalculando score')
    await recalcularScore().catch((e) => { avisos.push(`Score não foi recalculado (${motivo(e)}). Score e Dashboard seguem com o valor da última importação até o recálculo diário ou o próximo fechamento; o Pipeline (ao vivo) já reflete os novos títulos.`) })
    const duracaoMs = Date.now() - inicio
    await c.insert('importacoes_log', { origem, arquivo, registros: parse.linhas.length, duracao_ms: duracaoMs, status: 'sucesso', usuario: usuarioId })
    onProgress(100, 'Concluído')
    return { registros: parse.linhas.length, duracaoMs, clientesNovos: parse.clientes.length, reconciliacao, avisos }
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    await c.insert('importacoes_log', { origem, arquivo, registros: 0, duracao_ms: Date.now() - inicio, status: 'erro', erro: msg, usuario: usuarioId }).catch(() => undefined)
    throw e
  }
}
