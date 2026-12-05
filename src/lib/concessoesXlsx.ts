// Leitura da planilha "Controle de Descontos e Isenções" (aba "Registro de Casos", uma linha por concessão).
// Colunas localizadas pelo NOME do cabeçalho. Funções puras sobre matriz de células.
import { normalizar, paraData, paraNumero, type Matriz } from './omie'

export interface ConcessaoImport {
  cnpj: string | null
  cliente: string
  contrato: string | null
  origem: 'CX' | 'Comercial' | 'Marketing' | 'Outro'
  solicitante: string | null
  pct: number
  qtd_parcelas: number
  mes_concedido: string
  mes_inicio: string
  modulos: string | null
  valor_original: number
  situacao: 'aguardando_financeiro' | 'aprovada' | 'finalizada'
  finalizada_em: string | null
  observacao: string | null
  importado: true
}

export interface ResultadoConcessoes {
  linhas: ConcessaoImport[]
  ignoradas: Record<string, number>
  avisos: string[]
  resumo: { aprovadas: number; pendentes: number; validadas: number; porOrigem: Record<string, number>; totalConcedido: number }
  colunas: Array<{ campo: string; rotulo: string; obrigatoria: boolean; encontrada: string | null }>
  erro?: string
}

const texto = (v: unknown): string | null => { if (v == null) return null; const s = String(v).trim(); return s && s !== '-' && s !== 'undefined' ? s : null }
const bool = (v: unknown): boolean | null => (v === true || v === 1 || (typeof v === 'string' && ['true', 'sim', 'verdadeiro'].includes(v.trim().toLowerCase())) ? true
  : v === false || v === 0 || (typeof v === 'string' && ['false', 'nao', 'não', 'falso'].includes(v.trim().toLowerCase())) ? false : null)

/** "50%", 0,5, 0.5 ou 50 → fração (0,5). Acima de 1 só pode ser percentual inteiro; 1 = 100%. */
export function lerPercentual(v: unknown): number | null {
  if (v == null || v === '') return null
  const s = String(v).trim()
  const n = paraNumero(s.replace('%', ''))
  if (n == null) return null
  const f = s.includes('%') || n > 1 ? n / 100 : n
  return f > 0 && f <= 1 ? Math.round(f * 10000) / 10000 : null
}

/** Mês a partir de uma data (a planilha digita "01/26" e o Excel guarda 26/01: vale o mês e o ano), "MM/AAAA" ou "MMAAAA" numérico. Sempre dia 1. */
export function lerMes(v: unknown, codigo = false): string | null {
  if (v == null || v === '') return null
  // Coluna “Mês concedido”: 122025 e 12026 são MMAAAA (não confundir com número serial de data, por isso só nessa coluna)
  if (codigo && /^\d{5,6}$/.test(String(v).trim())) {
    const n = Number(v)
    const m = Math.floor(n / 10000)
    return m >= 1 && m <= 12 && n % 10000 >= 2000 ? `${n % 10000}-${String(m).padStart(2, '0')}-01` : null
  }
  const s = String(v).trim()
  const mm = s.match(/^(\d{1,2})[/.-](\d{4})$/)
  if (mm) return Number(mm[1]) >= 1 && Number(mm[1]) <= 12 ? `${mm[2]}-${mm[1].padStart(2, '0')}-01` : null
  const d = paraData(v)
  return d ? `${d.slice(0, 7)}-01` : null
}

const ORIGENS: Record<string, ConcessaoImport['origem']> = { cx: 'CX', comercial: 'Comercial', marketing: 'Marketing' }

export function parseConcessoes(rows: Matriz): ResultadoConcessoes {
  const base: ResultadoConcessoes = { linhas: [], ignoradas: {}, avisos: [], resumo: { aprovadas: 0, pendentes: 0, validadas: 0, porOrigem: {}, totalConcedido: 0 }, colunas: [] }
  const ign = (m: string) => { base.ignoradas[m] = (base.ignoradas[m] ?? 0) + 1 }

  const h0 = rows.findIndex((r, i) => i < 10 && (r ?? []).some((c) => normalizar(c) === 'contrato') && (r ?? []).some((c) => normalizar(c).startsWith('qtd')))
  if (h0 < 0) return { ...base, erro: 'Cabeçalho não encontrado (esperadas as colunas “Contrato” e “Qtd Parcelas”). Confira se é a aba “Registro de Casos” da planilha de descontos e isenções.' }
  const head = (rows[h0] ?? []).map(normalizar)
  const col = (pred: (h: string) => boolean) => head.findIndex(pred)
  const c = {
    contrato: col((h) => h === 'contrato'),
    cliente: col((h) => h === 'cliente'),
    cnpj: col((h) => h === 'cnpj'),
    concedido: col((h) => h.startsWith('mes concedido')),
    inicio: col((h) => h.startsWith('mes inicio')),
    pct: col((h) => h.includes('% desconto') || h === 'desconto'),
    parcelas: col((h) => h.startsWith('qtd')),
    modulos: col((h) => h.startsWith('modulo')),
    valor: col((h) => h.startsWith('valor original')),
    origem: col((h) => h.startsWith('origem')),
    solicitante: col((h) => h === 'solicitante'),
    aprovado: col((h) => h === 'aprovado'),
    validado: col((h) => h.startsWith('validado')),
    obs: col((h) => h.startsWith('observac')),
  }
  const rot = (i: number) => (i >= 0 ? String((rows[h0] ?? [])[i] ?? '').replace(/\s+/g, ' ').trim() : null)
  base.colunas = [
    { campo: 'contrato', rotulo: 'Contrato', obrigatoria: true, encontrada: rot(c.contrato) },
    { campo: 'cliente', rotulo: 'Cliente', obrigatoria: true, encontrada: rot(c.cliente) },
    { campo: 'cnpj', rotulo: 'CNPJ', obrigatoria: false, encontrada: rot(c.cnpj) },
    { campo: 'inicio', rotulo: 'Mês Início', obrigatoria: true, encontrada: rot(c.inicio) },
    { campo: 'concedido', rotulo: 'Mês concedido', obrigatoria: false, encontrada: rot(c.concedido) },
    { campo: 'pct', rotulo: '% Desconto', obrigatoria: true, encontrada: rot(c.pct) },
    { campo: 'parcelas', rotulo: 'Qtd Parcelas', obrigatoria: true, encontrada: rot(c.parcelas) },
    { campo: 'modulos', rotulo: 'Módulo(s)', obrigatoria: false, encontrada: rot(c.modulos) },
    { campo: 'valor', rotulo: 'Valor Original (sem desconto)', obrigatoria: true, encontrada: rot(c.valor) },
    { campo: 'origem', rotulo: 'Origem Solicitação', obrigatoria: false, encontrada: rot(c.origem) },
    { campo: 'solicitante', rotulo: 'Solicitante', obrigatoria: false, encontrada: rot(c.solicitante) },
    { campo: 'aprovado', rotulo: 'Aprovado', obrigatoria: false, encontrada: rot(c.aprovado) },
    { campo: 'validado', rotulo: 'Validado E-mail?', obrigatoria: false, encontrada: rot(c.validado) },
    { campo: 'obs', rotulo: 'Observação', obrigatoria: false, encontrada: rot(c.obs) },
  ]
  const faltam = base.colunas.filter((x) => x.obrigatoria && !x.encontrada).map((x) => x.rotulo)
  if (faltam.length) return { ...base, erro: `Colunas obrigatórias não encontradas: ${faltam.join(', ')}.` }

  const agora = new Date().toISOString()
  const chaves = new Map<string, ConcessaoImport>()
  let repetidas = 0
  for (const r of rows.slice(h0 + 1)) {
    if (!r || r.every((x) => x == null || String(x).trim() === '')) { ign('linha em branco'); continue }
    const get = (i: number) => (i >= 0 ? r[i] : null)
    const cliente = texto(get(c.cliente))
    if (!cliente) { ign('sem cliente'); continue }
    const inicio = lerMes(get(c.inicio))
    if (!inicio) { ign('sem mês de início'); continue }
    const pct = lerPercentual(get(c.pct))
    if (pct == null) { ign('desconto inválido'); continue }
    const parcelas = paraNumero(get(c.parcelas))
    if (parcelas == null || parcelas < 1 || parcelas > 36 || !Number.isInteger(parcelas)) { ign('quantidade de parcelas inválida'); continue }
    const valor = paraNumero(get(c.valor))
    if (valor == null || valor < 0) { ign('sem valor original'); continue }

    const cnpjBruto = String(get(c.cnpj) ?? '').replace(/\D/g, '')
    const cnpj = cnpjBruto.length === 14 || cnpjBruto.length === 11 ? cnpjBruto : null
    const origem = ORIGENS[normalizar(get(c.origem))] ?? 'Outro'
    const solic = texto(get(c.solicitante))
    const aprovado = bool(get(c.aprovado)) === true
    const validado = normalizar(get(c.validado)) === 'sim'
    const contrato = texto(get(c.contrato))

    const linha: ConcessaoImport = {
      cnpj, cliente, contrato, origem,
      solicitante: solic && normalizar(solic) !== 'n/i' ? solic : null,
      pct, qtd_parcelas: parcelas,
      mes_inicio: inicio, mes_concedido: lerMes(get(c.concedido), true) ?? inicio,
      modulos: texto(get(c.modulos)), valor_original: valor,
      situacao: aprovado ? (validado ? 'finalizada' : 'aprovada') : 'aguardando_financeiro',
      finalizada_em: aprovado && validado ? agora : null,
      observacao: texto(get(c.obs)),
      importado: true,
    }
    const k = `${contrato ?? cliente}|${inicio}`
    if (chaves.has(k)) repetidas++
    chaves.set(k, linha)                  // mesmo contrato e mês: vale a última linha
  }
  base.linhas = [...chaves.values()]
  for (const l of base.linhas) {
    if (l.situacao === 'aguardando_financeiro') base.resumo.pendentes++
    else base.resumo.aprovadas++
    if (l.situacao === 'finalizada') base.resumo.validadas++
    base.resumo.porOrigem[l.origem] = (base.resumo.porOrigem[l.origem] ?? 0) + 1
    base.resumo.totalConcedido += l.valor_original * l.pct * l.qtd_parcelas
  }
  if (repetidas) base.avisos.push(`${repetidas} linha(s) repetem contrato e mês de início: vale a última da planilha.`)
  const semCnpj = base.linhas.filter((l) => !l.cnpj).length
  if (semCnpj) base.avisos.push(`${semCnpj} concessão(ões) sem CNPJ válido: entram no registro, mas não contam como reincidência do cliente.`)
  const semContrato = base.linhas.filter((l) => !l.contrato).length
  if (semContrato) base.avisos.push(`${semContrato} concessão(ões) sem número de contrato.`)
  if (!base.linhas.length) return { ...base, erro: 'Nenhuma concessão válida encontrada na planilha.' }
  return base
}
