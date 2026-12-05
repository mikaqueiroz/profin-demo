// Leitura da aba "PERDAS - Total" da planilha "Gestão de Perdas e PDD": notas lançadas como perda, com o mês da baixa contábil.
// Colunas localizadas pelo NOME do cabeçalho. Funções puras sobre matriz de células.
import { normalizar, paraData, paraNumero, type Matriz } from './omie'

export interface PerdaImport {
  nota_fiscal: string
  cliente: string | null
  valor: number
  /** Mês da baixa contábil (dia 1). */
  mes: string | null
}

export interface ResultadoPerdas {
  linhas: PerdaImport[]
  /** Notas que a planilha marca como “pago” no lugar do mês: foram reconhecidas e depois recebidas, não contam como perda. */
  pagas: string[]
  avisos: string[]
  porMes: Record<string, { qtd: number; valor: number }>
  colunas: Array<{ campo: string; rotulo: string; obrigatoria: boolean; encontrada: string | null }>
  erro?: string
}

const MESES: Record<string, number> = { janeiro: 1, fevereiro: 2, marco: 3, abril: 4, maio: 5, junho: 6, julho: 7, agosto: 8, setembro: 9, outubro: 10, novembro: 11, dezembro: 12 }

/** "março", " January", serial de data ou "03/2026" → 'AAAA-MM-01'. `ano` vale para nomes de mês sem ano. */
export function lerMesBaixa(v: unknown, ano: number): string | null {
  if (v == null || v === '') return null
  if (typeof v === 'number' || v instanceof Date) { const d = paraData(v as never); return d ? `${d.slice(0, 7)}-01` : null }
  const s = normalizar(v)
  const m = s.match(/^(\d{1,2})\/(\d{4})$/)
  if (m) return `${m[2]}-${m[1].padStart(2, '0')}-01`
  const nome = Object.keys(MESES).find((k) => s === k || s.startsWith(k.slice(0, 3)) && s.length <= 9 && k.startsWith(s.slice(0, 3)))
  if (nome) return `${ano}-${String(MESES[nome]).padStart(2, '0')}-01`
  const en = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'].indexOf(s)
  return en >= 0 ? `${ano}-${String(en + 1).padStart(2, '0')}-01` : null
}

export function parsePerdas(rows: Matriz, anoPadrao = new Date().getFullYear()): ResultadoPerdas {
  const base: ResultadoPerdas = { linhas: [], pagas: [], avisos: [], porMes: {}, colunas: [] }
  const h0 = rows.findIndex((r, i) => i < 10 && (r ?? []).some((c) => normalizar(c).startsWith('nota fiscal')) && (r ?? []).some((c) => normalizar(c).includes('baixa contabil')))
  if (h0 < 0) return { ...base, erro: 'Cabeçalho não encontrado (esperadas as colunas “Nota Fiscal” e “DATA DE LANÇAMENTO BAIXA CONTÁBIL”). Confira se é a aba “PERDAS - Total” da planilha de Gestão de Perdas e PDD.' }
  const head = (rows[h0] ?? []).map(normalizar)
  const col = (pred: (h: string) => boolean) => head.findIndex(pred)
  const c = {
    nf: col((h) => h.startsWith('nota fiscal')),
    cliente: col((h) => h.startsWith('cliente')),
    valor: col((h) => h === 'valor a receber'),
    conta: col((h) => h === 'valor da conta'),
    mes: col((h) => h.includes('baixa contabil')),
  }
  const rot = (i: number) => (i >= 0 ? String((rows[h0] ?? [])[i] ?? '').trim() : null)
  base.colunas = [
    { campo: 'nf', rotulo: 'Nota Fiscal / Cupom Fiscal', obrigatoria: true, encontrada: rot(c.nf) },
    { campo: 'mes', rotulo: 'Data de lançamento / baixa contábil', obrigatoria: true, encontrada: rot(c.mes) },
    { campo: 'cliente', rotulo: 'Cliente (Nome Fantasia)', obrigatoria: false, encontrada: rot(c.cliente) },
    { campo: 'valor', rotulo: 'Valor a Receber', obrigatoria: false, encontrada: rot(c.valor) },
  ]
  const faltam = base.colunas.filter((x) => x.obrigatoria && !x.encontrada).map((x) => x.rotulo)
  if (faltam.length) return { ...base, erro: `Colunas obrigatórias não encontradas: ${faltam.join(', ')}.` }

  // O ano dos meses escritos por extenso é o das células que já são data (a planilha mistura as duas formas).
  let ano = anoPadrao
  for (const r of rows.slice(h0 + 1)) {
    const v = r?.[c.mes]
    if (typeof v === 'number') { const d = paraData(v); if (d) { ano = Number(d.slice(0, 4)); break } }
  }

  const porNf = new Map<string, PerdaImport>()
  const pagas = new Set<string>()
  for (const r of rows.slice(h0 + 1)) {
    const nf = r?.[c.nf] == null ? '' : String(r[c.nf]).trim()
    if (!nf) continue
    const bruto = r[c.mes]
    if (normalizar(bruto) === 'pago') { pagas.add(nf); continue }
    const mes = lerMesBaixa(bruto, ano)
    const valor = paraNumero(c.valor >= 0 ? r[c.valor] : null) ?? paraNumero(c.conta >= 0 ? r[c.conta] : null) ?? 0
    const ant = porNf.get(nf)
    // Nota repetida (baixas parciais): soma os valores; vale o último mês.
    porNf.set(nf, { nota_fiscal: nf, cliente: r[c.cliente] == null ? null : String(r[c.cliente]).trim(), valor: (ant?.valor ?? 0) + valor, mes: mes ?? ant?.mes ?? null })
  }
  for (const nf of pagas) if (porNf.has(nf)) pagas.delete(nf)       // se também tem lançamento como perda, a perda vale
  base.linhas = [...porNf.values()]
  base.pagas = [...pagas]
  for (const l of base.linhas) {
    const k = l.mes ?? 'sem mês'
    base.porMes[k] = { qtd: (base.porMes[k]?.qtd ?? 0) + 1, valor: (base.porMes[k]?.valor ?? 0) + l.valor }
  }
  const semMes = base.linhas.filter((l) => !l.mes).length
  if (semMes) base.avisos.push(`${semMes} nota(s) sem mês de baixa reconhecível: entram como perda, sem o mês.`)
  if (!base.linhas.length) return { ...base, erro: 'Nenhuma nota lançada como perda encontrada na planilha.' }
  return base
}
