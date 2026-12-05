// Leitura do relatório “Títulos em Cobrança” da assessoria de cobrança (uma linha por título, um processo por devedor).
// Colunas localizadas pelo NOME do cabeçalho. Funções puras sobre matriz de células.
import { normalizar, paraData, paraDocumento, paraNumero, type Matriz } from './omie'

export interface AssessoriaImport {
  carteira: string
  processo: string
  cnpj: string
  nome: string
  cidade: string | null
  estado: string | null
  especie: string | null
  titulo: string
  parcela: string
  dt_cadastro: string | null
  vencimento: string | null
  valor: number
  repasse: number
  saldo: number
  repasse_capital: number
  dias_vencidos_cadastro: number | null
  motivo_devolucao: string | null
  dt_encerrado: string | null
  situacao_processo: string | null
  dt_cadastro_processo: string | null
}

export interface ResultadoAssessoria {
  linhas: AssessoriaImport[]
  ignoradas: Record<string, number>
  avisos: string[]
  resumo: { processos: number; devedores: number; valor: number; repasse: number; saldo: number; carteiras: string[]; situacoes: Record<string, number> }
  colunas: Array<{ campo: string; rotulo: string; obrigatoria: boolean; encontrada: string | null }>
  linhaCabecalho: number
  erro?: string
}

const texto = (v: unknown): string | null => { if (v == null) return null; const s = String(v).trim(); return s && s !== 'undefined' ? s : null }

/** Número do Excel (já numérico) ou texto em formato brasileiro (1.234,56) ou americano (1,234.56). */
function numero(v: unknown): number {
  if (typeof v === 'number') return Number.isFinite(v) ? v : 0
  const s = String(v ?? '').trim()
  if (/^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(s)) return Number(s.replace(/,/g, ''))
  return paraNumero(s) ?? 0
}

const CAMPOS: Array<{ campo: string; rotulo: string; obrigatoria: boolean; achar: (h: string) => boolean }> = [
  { campo: 'carteira', rotulo: 'Cliente', obrigatoria: true, achar: (h) => h === 'cliente' },
  { campo: 'processo', rotulo: 'Processo', obrigatoria: true, achar: (h) => h === 'processo' },
  { campo: 'cnpj', rotulo: 'CPF / CNPJ (devedor)', obrigatoria: true, achar: (h) => h.startsWith('cpf') },
  { campo: 'nome', rotulo: 'Nome (devedor)', obrigatoria: true, achar: (h) => h === 'nome' },
  { campo: 'cidade', rotulo: 'Cidade', obrigatoria: false, achar: (h) => h === 'cidade' },
  { campo: 'estado', rotulo: 'Estado', obrigatoria: false, achar: (h) => h === 'estado' },
  { campo: 'especie', rotulo: 'Espécie', obrigatoria: false, achar: (h) => h === 'especie' },
  { campo: 'titulo', rotulo: 'Título (nota fiscal)', obrigatoria: true, achar: (h) => h === 'titulo' },
  { campo: 'parcela', rotulo: 'Parcela', obrigatoria: false, achar: (h) => h === 'parcela' },
  { campo: 'dt_cadastro', rotulo: 'Dt. Cadastro', obrigatoria: false, achar: (h) => h === 'dt cadastro' },
  { campo: 'vencimento', rotulo: 'Vencimento', obrigatoria: true, achar: (h) => h === 'vencimento' },
  { campo: 'valor', rotulo: 'Valor', obrigatoria: true, achar: (h) => h === 'valor' },
  { campo: 'repasse', rotulo: 'Vl. Repasse', obrigatoria: false, achar: (h) => h === 'vl repasse' },
  { campo: 'saldo', rotulo: 'Vl. Saldo', obrigatoria: true, achar: (h) => h === 'vl saldo' },
  { campo: 'dias', rotulo: 'Dias vencidos no cadastro', obrigatoria: false, achar: (h) => h.startsWith('dias vencidos') },
  { campo: 'repasse_capital', rotulo: 'Vl. Rep. Capital', obrigatoria: false, achar: (h) => h === 'vl rep capital' },
  { campo: 'motivo', rotulo: 'Motivo da devolução', obrigatoria: false, achar: (h) => h.startsWith('motivo da devolucao') },
  { campo: 'dt_encerrado', rotulo: 'Dt. Encerrado', obrigatoria: false, achar: (h) => h === 'dt encerrado' },
  { campo: 'situacao', rotulo: 'Situação do processo', obrigatoria: true, achar: (h) => h === 'situacao do processo' },
  { campo: 'dt_processo', rotulo: 'Dt. Cadastro do processo', obrigatoria: false, achar: (h) => h === 'dt cadastro do processo' },
]

export function parseAssessoria(rows: Matriz): ResultadoAssessoria {
  const base: ResultadoAssessoria = { linhas: [], ignoradas: {}, avisos: [], resumo: { processos: 0, devedores: 0, valor: 0, repasse: 0, saldo: 0, carteiras: [], situacoes: {} }, colunas: [], linhaCabecalho: 0 }
  const ign = (m: string) => { base.ignoradas[m] = (base.ignoradas[m] ?? 0) + 1 }

  const h0 = rows.findIndex((r, i) => i < 10 && (r ?? []).some((c) => normalizar(c) === 'processo') && (r ?? []).some((c) => normalizar(c) === 'titulo'))
  if (h0 < 0) return { ...base, erro: 'Cabeçalho não encontrado (esperadas as colunas “Processo” e “Título”). Confira se é o relatório “Títulos em Cobrança” da assessoria.' }
  base.linhaCabecalho = h0
  const head = (rows[h0] ?? []).map(normalizar)
  const idx: Record<string, number> = {}
  base.colunas = CAMPOS.map((c) => {
    const i = head.findIndex(c.achar)
    if (i >= 0) idx[c.campo] = i
    return { campo: c.campo, rotulo: c.rotulo, obrigatoria: c.obrigatoria, encontrada: i >= 0 ? String(rows[h0][i]) : null }
  })
  const faltando = base.colunas.filter((c) => c.obrigatoria && !c.encontrada).map((c) => c.rotulo)
  if (faltando.length) return { ...base, erro: `Colunas obrigatórias não encontradas: ${faltando.join(', ')}.` }

  const get = (r: unknown[], campo: string) => (idx[campo] != null ? r[idx[campo]] : null)
  const vistos = new Set<string>()
  for (let i = h0 + 1; i < rows.length; i++) {
    const r = rows[i]
    if (!r || r.every((c) => c == null || String(c).trim() === '')) continue
    const carteira = texto(get(r, 'carteira'))
    const processo = texto(get(r, 'processo'))
    if (!carteira || !processo) { ign('sem cliente/processo (linha de total)'); continue }
    const cnpj = paraDocumento(get(r, 'cnpj'))
    if (!cnpj) { ign('CPF/CNPJ do devedor ausente ou inválido'); continue }
    const titulo = texto(get(r, 'titulo'))
    if (!titulo) { ign('sem título'); continue }
    const parcela = texto(get(r, 'parcela')) ?? '1'
    const chave = `${carteira}|${processo}|${titulo}|${parcela}`
    if (vistos.has(chave)) { ign('título repetido no relatório'); continue }
    vistos.add(chave)
    base.linhas.push({
      carteira, processo, cnpj, nome: texto(get(r, 'nome')) ?? `Devedor ${cnpj}`, cidade: texto(get(r, 'cidade')), estado: texto(get(r, 'estado')), especie: texto(get(r, 'especie')),
      titulo, parcela, dt_cadastro: paraData(get(r, 'dt_cadastro') as never), vencimento: paraData(get(r, 'vencimento') as never),
      valor: numero(get(r, 'valor')), repasse: numero(get(r, 'repasse')), saldo: numero(get(r, 'saldo')), repasse_capital: numero(get(r, 'repasse_capital')),
      dias_vencidos_cadastro: idx.dias != null && get(r, 'dias') != null && get(r, 'dias') !== '' ? Math.trunc(numero(get(r, 'dias'))) : null,
      motivo_devolucao: texto(get(r, 'motivo')), dt_encerrado: paraData(get(r, 'dt_encerrado') as never),
      situacao_processo: texto(get(r, 'situacao')), dt_cadastro_processo: paraData(get(r, 'dt_processo') as never),
    })
  }

  const processos = new Set(base.linhas.map((l) => `${l.carteira}|${l.processo}`))
  base.resumo = {
    processos: processos.size, devedores: new Set(base.linhas.map((l) => l.cnpj)).size,
    valor: base.linhas.reduce((s, l) => s + l.valor, 0), repasse: base.linhas.reduce((s, l) => s + l.repasse, 0), saldo: base.linhas.reduce((s, l) => s + l.saldo, 0),
    carteiras: [...new Set(base.linhas.map((l) => l.carteira))],
    situacoes: base.linhas.reduce<Record<string, number>>((a, l) => { const k = l.situacao_processo ?? 'Sem situação'; a[k] = (a[k] ?? 0) + 1; return a }, {}),
  }
  if (!base.linhas.length) return { ...base, erro: 'Nenhuma linha válida encontrada no relatório.' }
  if (base.resumo.carteiras.length > 1) base.avisos.push(`O arquivo traz ${base.resumo.carteiras.length} carteiras (${base.resumo.carteiras.join('; ')}): cada uma é atualizada separadamente.`)
  return base
}
