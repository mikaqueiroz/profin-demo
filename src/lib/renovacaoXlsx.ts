// Leitura da planilha "Renovação de Contratos" (abas JANEIRO 2026 … DEZEMBRO 2026, ÍNDICE, BASE DE CONTRATOS).
// Funções puras sobre matrizes de células. O layout das abas mudou ao longo do ano, então as colunas
// são localizadas pelo NOME do cabeçalho (nunca pela posição).
import { normalizar, paraData, paraNumero, parseContratos, type ContratoImport, type Matriz, type ResultadoParse } from './omie'

export type IndiceAplicadoImp = 'IGP-M' | 'IPCA' | 'INPC' | 'IPC' | 'Sem índice'
export type PagamentoImp = 'Pré-Pago' | 'Pós-Pago'
export type ModeloImp = 'Automática' | 'Aditivo'

export interface IndiceImport { indice: 'IGP-M' | 'IPCA' | 'INPC' | 'IPC'; competencia: string; taxa: number }
export interface PerfilImport { numero_contrato: string; indice: IndiceAplicadoImp | null; tipo_pagamento: PagamentoImp | null; modelo_renovacao: ModeloImp | null }
export interface CicloImport {
  numero_contrato: string; competencia: string; vigencia_final_original: string; valor_antigo: number
  indice: IndiceAplicadoImp | null; tipo_pagamento: PagamentoImp | null; modelo_renovacao: ModeloImp | null
  observacoes: string | null; cx_comunicacao: boolean; cx_alterou_indice: boolean; cx_alterou_vencimento: boolean
  statusPlanilha: string | null
}
export interface EtapaImport { numero_contrato: string; competencia: string; etapa: string }

export interface PlanilhaRenovacao {
  abasMes: Array<{ aba: string; competencia: string; linhas: number }>
  indices: IndiceImport[]
  perfis: PerfilImport[]
  ciclos: CicloImport[]
  etapas: EtapaImport[]
  contratosBase: ResultadoParse<ContratoImport> | null
  /** Aba de onde vieram os contratos (a mais completa entre BASE DE CONTRATOS e “servicos e nfs-e”). */
  abaContratos: string | null
  ignoradas: Record<string, number>
  avisos: string[]
  erro?: string
}

const MESES_NOME = ['janeiro', 'fevereiro', 'marco', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro']

export function competenciaDaAba(nomeAba: string): string | null {
  const m = normalizar(nomeAba).match(/^([a-z]+)\s+(\d{4})$/)
  if (!m) return null
  const idx = MESES_NOME.indexOf(m[1])
  return idx < 0 ? null : `${m[2]}-${String(idx + 1).padStart(2, '0')}-01`
}

/** Etapas do Financeiro: trecho (normalizado) do cabeçalho → id da etapa no banco. Ordem importa (mais específico primeiro). */
const ETAPAS: Array<[trecho: string, id: string]> = [
  ['detalhamento do servico', 'detalhamento'],
  ['aditivo montado', 'aditivo_montado'],
  ['aditivo encaminhado', 'aditivo_assinatura'],
  ['email encaminhado', 'email'],
  ['atualizacao de valores no omie', 'omie_valores'],
  ['renovada vigencia', 'omie_vigencia'],
  ['atualizacao de valores na planilha', 'planilha_faturamento'],
]

export const mapIndice = (v: unknown): IndiceAplicadoImp | null => {
  const n = normalizar(v)
  if (!n) return null
  if (n.includes('sem')) return 'Sem índice'
  if (n.includes('igp')) return 'IGP-M'
  if (n.includes('ipca')) return 'IPCA'
  if (n.includes('inpc')) return 'INPC'
  if (n === 'ipc' || n.startsWith('ipc ')) return 'IPC'
  return null
}
const mapPagamento = (v: unknown): PagamentoImp | null => { const n = normalizar(v); return n.startsWith('pre') ? 'Pré-Pago' : n.startsWith('pos') ? 'Pós-Pago' : null }
const mapModelo = (v: unknown): ModeloImp | null => { const n = normalizar(v); return n.includes('aditivo') ? 'Aditivo' : n.includes('automatic') ? 'Automática' : null }
const verdadeiro = (v: unknown) => v === true || v === 1 || (typeof v === 'string' && ['true', 'verdadeiro', 'sim', 'x'].includes(v.trim().toLowerCase()))
const texto = (v: unknown): string | null => { if (v == null) return null; const s = String(v).trim(); return s && s !== 'undefined' ? s : null }

function cabecalho(rows: Matriz): number {
  for (let i = 0; i < Math.min(rows.length, 4); i++) if ((rows[i] ?? []).some((c) => normalizar(c) === 'contrato')) return i
  return -1
}

export function parsePlanilhaRenovacao(sheets: Record<string, Matriz>): PlanilhaRenovacao {
  const res: PlanilhaRenovacao = { abasMes: [], indices: [], perfis: [], ciclos: [], etapas: [], contratosBase: null, abaContratos: null, ignoradas: {}, avisos: [] }
  const ign = (m: string) => { res.ignoradas[m] = (res.ignoradas[m] ?? 0) + 1 }

  const abas = Object.keys(sheets).map((nome) => ({ nome, comp: competenciaDaAba(nome) })).filter((a): a is { nome: string; comp: string } => !!a.comp)
    .sort((a, b) => a.comp.localeCompare(b.comp))
  if (!abas.length) return { ...res, erro: 'Nenhuma aba de mês encontrada (esperado: “JANEIRO 2026”, “FEVEREIRO 2026”…). Confira se é a planilha de renovação de contratos.' }

  const perfilPorContrato = new Map<string, PerfilImport>()
  const ciclosPorChave = new Map<string, CicloImport>()

  for (const aba of abas) {
    const rows = sheets[aba.nome]
    const h0 = cabecalho(rows)
    if (h0 < 0) { res.avisos.push(`Aba “${aba.nome}”: cabeçalho com a coluna CONTRATO não encontrado — ignorada.`); continue }
    const head = (rows[h0] ?? []).map((c) => normalizar(c))
    const col = (pred: (h: string) => boolean) => head.findIndex(pred)
    const c = {
      contrato: col((h) => h === 'contrato'),
      vigFim: col((h) => h === 'vigencia final'),
      valor: col((h) => h === 'valor'),
      indice: col((h) => h === 'indice'),
      pagamento: col((h) => h === 'tipo de pagamento'),
      modelo: col((h) => h === 'modelo de renovacao'),
      obs: col((h) => h === 'observacoes' || h === 'obs'),
      status: col((h) => h === 'status'),
      cxCom: col((h) => h.startsWith('cx') && h.includes('comunicacao')),
      cxInd: col((h) => h.startsWith('cx') && h.includes('alteracao de indice')),
      cxVen: col((h) => h.startsWith('cx') && h.includes('alteracao de data')),
    }
    const faltam = (['contrato', 'vigFim', 'valor'] as const).filter((k) => c[k] < 0)
    if (faltam.length) { res.avisos.push(`Aba “${aba.nome}”: colunas obrigatórias ausentes (${faltam.join(', ')}) — ignorada.`); continue }
    const etapaCols = ETAPAS.map(([trecho, id]) => ({ id, i: head.findIndex((h) => h.startsWith('fin') && h.includes(trecho)) })).filter((e) => e.i >= 0)
    // Em fevereiro/2026 a 3ª etapa chamava-se “FIN - ATUALIZADO NO CLICK UP” (não havia a de e-mail): equivale à etapa 3 da régua atual.
    if (!etapaCols.some((e) => e.id === 'email')) {
      const click = head.findIndex((h) => h.startsWith('fin') && h.includes('atualizado no click up'))
      if (click >= 0) etapaCols.push({ id: 'email', i: click })
    }
    if (etapaCols.length < 5) res.avisos.push(`Aba “${aba.nome}”: só ${etapaCols.length} das 7 colunas de etapas do Financeiro foram reconhecidas.`)

    let linhas = 0
    for (const r of rows.slice(h0 + 1)) {
      const contrato = texto(r[c.contrato])
      if (!contrato) continue
      if (normalizar(r[0]).includes('cancel')) { ign('contrato cancelado'); continue }
      const vig = paraData(r[c.vigFim])
      const valor = paraNumero(r[c.valor])
      if (!vig || valor == null) { ign('sem vigência final ou valor'); continue }

      const ciclo: CicloImport = {
        numero_contrato: contrato, competencia: aba.comp, vigencia_final_original: vig, valor_antigo: valor,
        indice: c.indice >= 0 ? mapIndice(r[c.indice]) : null,
        tipo_pagamento: c.pagamento >= 0 ? mapPagamento(r[c.pagamento]) : null,
        modelo_renovacao: c.modelo >= 0 ? mapModelo(r[c.modelo]) : null,
        observacoes: c.obs >= 0 ? texto(r[c.obs]) : null,
        cx_comunicacao: c.cxCom >= 0 && verdadeiro(r[c.cxCom]), cx_alterou_indice: c.cxInd >= 0 && verdadeiro(r[c.cxInd]), cx_alterou_vencimento: c.cxVen >= 0 && verdadeiro(r[c.cxVen]),
        statusPlanilha: c.status >= 0 ? texto(r[c.status]) : null,
      }
      ciclosPorChave.set(`${contrato}|${aba.comp}`, ciclo)
      linhas++

      // O perfil do contrato é o que a planilha tinha no mês mais recente em que ele aparece (campo a campo).
      const p = perfilPorContrato.get(contrato) ?? { numero_contrato: contrato, indice: null, tipo_pagamento: null, modelo_renovacao: null }
      perfilPorContrato.set(contrato, {
        numero_contrato: contrato, indice: ciclo.indice ?? p.indice, tipo_pagamento: ciclo.tipo_pagamento ?? p.tipo_pagamento, modelo_renovacao: ciclo.modelo_renovacao ?? p.modelo_renovacao,
      })

      // Etapas marcadas (as de aditivo só contam para o modelo Aditivo, como na fórmula da planilha)
      for (const e of etapaCols) {
        if (!verdadeiro(r[e.i])) continue
        if ((e.id === 'aditivo_montado' || e.id === 'aditivo_assinatura') && ciclo.modelo_renovacao !== 'Aditivo') continue
        res.etapas.push({ numero_contrato: contrato, competencia: aba.comp, etapa: e.id })
      }
    }
    res.abasMes.push({ aba: aba.nome, competencia: aba.comp, linhas })
  }
  res.ciclos = [...ciclosPorChave.values()]
  res.perfis = [...perfilPorContrato.values()]
  // etapas de ciclos substituídos por duplicata no mesmo mês não podem ficar órfãs
  const chaves = new Set(res.ciclos.map((x) => `${x.numero_contrato}|${x.competencia}`))
  res.etapas = [...new Map(res.etapas.filter((e) => chaves.has(`${e.numero_contrato}|${e.competencia}`)).map((e) => [`${e.numero_contrato}|${e.competencia}|${e.etapa}`, e])).values()]

  // Aba ÍNDICE: linhas por índice, colunas por mês; o ano é o das abas de mês.
  const nomeIndice = Object.keys(sheets).find((n) => normalizar(n) === 'indice')
  if (nomeIndice) {
    const anos = abas.map((a) => a.comp.slice(0, 4))
    const ano = [...anos].sort((a, b) => anos.filter((x) => x === b).length - anos.filter((x) => x === a).length)[0]
    const rows = sheets[nomeIndice]
    const hi = rows.findIndex((r) => (r ?? []).filter((x) => MESES_NOME.includes(normalizar(x))).length >= 6)
    if (hi >= 0) {
      const meses = (rows[hi] ?? []).map((x) => MESES_NOME.indexOf(normalizar(x)))
      for (const r of rows.slice(hi + 1)) {
        const nome = mapIndice(r?.[0])
        if (!nome || nome === 'Sem índice') continue
        r.forEach((v, i) => {
          if (meses[i] == null || meses[i] < 0 || v == null || v === '') return
          const taxa = paraNumero(v)
          if (taxa != null) res.indices.push({ indice: nome, competencia: `${ano}-${String(meses[i] + 1).padStart(2, '0')}-01`, taxa })
        })
      }
      if (!res.indices.length) res.avisos.push('Aba ÍNDICE encontrada, mas nenhuma taxa foi lida.')
    } else res.avisos.push('Aba ÍNDICE sem a linha de meses (JANEIRO … DEZEMBRO) — índices não importados.')
  } else res.avisos.push('Aba ÍNDICE não encontrada — cadastre as taxas manualmente em Renovação de contratos → Índices.')

  // Contratos: a aba BASE DE CONTRATOS traz só os ativos; a exportação completa (“servicos e nfs-e”) inclui cancelados e
  // suspensos — necessária para não perder renovações de contratos encerrados depois. Usa-se a aba com mais contratos.
  for (const nome of Object.keys(sheets).filter((n) => { const x = normalizar(n); return x === 'base de contratos' || x.startsWith('servicos e nfs') })) {
    const base = parseContratos(sheets[nome])
    if (base.erro) { if (normalizar(nome) === 'base de contratos') res.avisos.push(`Aba ${nome} não pôde ser lida: ${base.erro}`); continue }
    if (!res.contratosBase || base.linhas.length > res.contratosBase.linhas.length) { res.contratosBase = base; res.abaContratos = nome }
  }

  if (!res.ciclos.length) return { ...res, erro: 'As abas de mês foram encontradas, mas nenhuma linha de renovação válida foi lida.' }
  return res
}
