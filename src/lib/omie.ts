// Leitura das exportações Excel do Omie (contingência à API). Funções puras sobre matriz de células,
// para serem testáveis sem navegador. Documentação, seção 4.1 e Anexo B:
// as 2 primeiras linhas são título; a linha 3 é o cabeçalho.

export type Celula = unknown
export type Matriz = Celula[][]

export interface ColunaInfo { campo: string; rotulo: string; obrigatoria: boolean; encontrada: string | null; porPosicao: boolean }

export interface ResultadoParse<T> {
  linhas: T[]
  clientes: Array<{ cnpj: string; razao_social: string; nome_fantasia: string | null }>
  ignoradas: number
  motivosIgnoradas: Record<string, number>
  avisos: string[]
  colunas: ColunaInfo[]
  linhaCabecalho: number
  erro?: string
}

export interface TituloImport {
  id_omie: string; numero_documento: string | null; parcela: string | null; nota_fiscal: string | null
  cnpj: string; numero_contrato: string | null; situacao: string
  valor_conta: number; valor_liquido: number | null; juros_multa: number | null; valor_recebido: number | null; valor_a_receber: number
  emissao: string | null; vencimento: string; previsao_recebimento: string | null; ultimo_recebimento: string | null; conta_corrente: string | null; categoria: string | null
}

export interface ContratoImport {
  numero: string; cnpj: string; situacao: 'Ativo' | 'Suspenso' | 'Cancelado'; dia_faturamento: number | null
  vigencia_inicial: string | null; vigencia_final: string | null; valor_mensal: number
  tipo_faturamento: string | null; periodicidade_meses: number; vendedor: string | null; observacoes: string | null
}

// ── Utilidades ──────────────────────────────────────────────────────────────
export const normalizar = (s: unknown): string =>
  String(s ?? '').toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu, '').replace(/[^a-z0-9/ ]+/g, ' ').replace(/\s+/g, ' ').trim()

const texto = (v: Celula): string | null => {
  if (v == null) return null
  const s = String(v).trim()
  return s === '' || s === 'undefined' ? null : s
}

export function paraNumero(v: Celula): number | null {
  if (v == null || v === '') return null
  if (typeof v === 'number') return Number.isFinite(v) ? v : null
  let s = String(v).trim().replace(/[R$\s]/g, '')
  if (!s) return null
  let neg = false
  if (/^\(.*\)$/.test(s)) { neg = true; s = s.slice(1, -1) }
  if (s.startsWith('-')) { neg = true; s = s.slice(1) }
  // "1.234,56" (pt-BR) → 1234.56 ; "1234.56" permanece
  s = s.includes(',') ? s.replace(/\./g, '').replace(',', '.') : s
  const n = Number(s)
  if (!Number.isFinite(n)) return null
  return neg ? -n : n
}

/** Aceita Date, serial do Excel, 'dd/mm/aaaa' e 'aaaa-mm-dd'. Retorna 'AAAA-MM-DD'. */
export function paraData(v: Celula): string | null {
  if (v == null || v === '') return null
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, '0')}-${String(v.getDate()).padStart(2, '0')}`
  if (typeof v === 'number') {
    if (v < 20000 || v > 80000) return null                     // fora de ~1954–2119: não é data
    return new Date(Date.UTC(1899, 11, 30) + Math.floor(v) * 86400000).toISOString().slice(0, 10)
  }
  const s = String(v).trim()
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/)
  if (m) return `${m[1]}-${m[2]}-${m[3]}`
  m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})/)
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`
  return null
}

/** CNPJ/CPF só com dígitos; recompõe zeros à esquerda perdidos pelo Excel. */
export function paraDocumento(v: Celula): string | null {
  if (v == null) return null
  let d = typeof v === 'number' ? String(Math.trunc(v)) : String(v).replace(/\D/g, '')
  if (d.length === 13) d = d.padStart(14, '0')
  if (d.length === 10) d = d.padStart(11, '0')
  return d.length === 11 || d.length === 14 ? d : null
}

const letraParaIndice = (l: string) => [...l].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1

export function encontrarCabecalho(rows: Matriz): number {
  for (let i = 0; i < Math.min(rows.length, 8); i++) {
    const r = (rows[i] ?? []).map(normalizar)
    if (r.filter(Boolean).length >= 5 && r.some((h) => h.includes('situac'))) return i
  }
  return 2 // padrão do Omie: linha 3
}

interface Def { campo: string; rotulo: string; obrigatoria?: boolean; exatos: string[]; contem?: string[]; letra?: string }

function mapear(cabecalho: Celula[], defs: Def[]): { idx: Record<string, number>; colunas: ColunaInfo[] } {
  const norm = cabecalho.map(normalizar)
  const usados = new Set<number>()
  const idx: Record<string, number> = {}
  const colunas: ColunaInfo[] = []
  for (const d of defs) {
    let i = norm.findIndex((h, k) => !usados.has(k) && d.exatos.includes(h))
    if (i < 0 && d.contem) i = norm.findIndex((h, k) => !usados.has(k) && d.contem!.some((a) => h.includes(a)))
    let porPosicao = false
    if (i < 0 && d.letra) {
      const p = letraParaIndice(d.letra)
      if (p < cabecalho.length && !usados.has(p)) { i = p; porPosicao = true }
    }
    if (i >= 0) { usados.add(i); idx[d.campo] = i }
    colunas.push({ campo: d.campo, rotulo: d.rotulo, obrigatoria: !!d.obrigatoria, encontrada: i >= 0 ? String(cabecalho[i] ?? '') || `coluna ${i + 1}` : null, porPosicao })
  }
  return { idx, colunas }
}

const contar = (m: Record<string, number>, motivo: string) => { m[motivo] = (m[motivo] ?? 0) + 1 }

// ── Contas a Receber ────────────────────────────────────────────────────────
const DEF_TITULOS: Def[] = [
  { campo: 'situacao', rotulo: 'Situação', obrigatoria: true, exatos: ['situacao'], letra: 'A' },
  { campo: 'numero_documento', rotulo: 'Número do documento', exatos: ['numero do documento', 'n documento', 'numero documento', 'documento'], contem: ['numero do documento'], letra: 'B' },
  { campo: 'nota_fiscal', rotulo: 'Nota fiscal', obrigatoria: true, exatos: ['nota fiscal', 'nf', 'n nota fiscal', 'numero da nota fiscal', 'nota fiscal / documento'], contem: ['nota fiscal'], letra: 'D' },
  { campo: 'ultimo_recebimento', rotulo: 'Último recebimento', exatos: ['ultimo recebimento', 'data do ultimo recebimento', 'ult recebimento'], contem: ['ultimo receb'], letra: 'G' },
  { campo: 'valor_conta', rotulo: 'Valor da conta', obrigatoria: true, exatos: ['valor da conta'], contem: ['valor da conta'], letra: 'H' },
  { campo: 'valor_a_receber', rotulo: 'Valor a receber', obrigatoria: true, exatos: ['valor a receber'], contem: ['valor a receber'], letra: 'N' },
  { campo: 'conta_corrente', rotulo: 'Conta corrente', exatos: ['conta corrente', 'conta'], contem: ['conta corrente'], letra: 'S' },
  { campo: 'vencimento', rotulo: 'Vencimento', obrigatoria: true, exatos: ['vencimento', 'data de vencimento', 'data vencimento'], contem: ['vencimento'], letra: 'X' },
  { campo: 'previsao_recebimento', rotulo: 'Previsão de recebimento', exatos: ['previsao de recebimento', 'previsao recebimento'], contem: ['previsao de receb'] },
  { campo: 'emissao', rotulo: 'Data de emissão', exatos: ['data de emissao', 'emissao', 'data emissao'], contem: ['emissao'], letra: 'Y' },
  { campo: 'cnpj', rotulo: 'CNPJ / CPF', obrigatoria: true, exatos: ['cnpj / cpf', 'cnpj/cpf', 'cnpj', 'cpf', 'cnpj cpf', 'cpf/cnpj', 'cpf / cnpj'], contem: ['cnpj'], letra: 'AB' },
  { campo: 'numero_contrato', rotulo: 'Nº do contrato de venda', exatos: ['n do contrato de venda', 'numero do contrato de venda', 'contrato de venda', 'n contrato de venda'], contem: ['contrato de venda'], letra: 'AD' },
  { campo: 'parcela', rotulo: 'Parcela', exatos: ['parcela', 'parc'], contem: ['parcela'] },
  { campo: 'valor_liquido', rotulo: 'Valor líquido', exatos: ['valor liquido'], contem: ['valor liquido'] },
  { campo: 'juros_multa', rotulo: 'Juros / multa', exatos: ['juros e multa', 'juros/multa', 'juros / multa', 'juros'], contem: ['juros'] },
  { campo: 'valor_recebido', rotulo: 'Valor recebido', exatos: ['valor recebido', 'valor pago'], contem: ['valor receb'] },
  { campo: 'categoria', rotulo: 'Categoria', exatos: ['categoria'], contem: ['categoria'] },
  { campo: 'id_omie', rotulo: 'Código do lançamento', exatos: ['codigo do lancamento', 'cod lancamento', 'codigo lancamento', 'id do lancamento', 'codigo de lancamento'], contem: ['codigo do lanc', 'codigo de lanc'] },
  { campo: 'cliente', rotulo: 'Cliente', exatos: ['cliente (razao social)', 'cliente razao social', 'razao social', 'cliente (nome fantasia)', 'cliente', 'nome fantasia'], contem: ['razao social', 'cliente'] },
]

export function parseContasReceber(rows: Matriz): ResultadoParse<TituloImport> {
  const linhaCabecalho = encontrarCabecalho(rows)
  const { idx, colunas } = mapear(rows[linhaCabecalho] ?? [], DEF_TITULOS)
  const base = { linhas: [] as TituloImport[], clientes: [] as ResultadoParse<TituloImport>['clientes'], ignoradas: 0, motivosIgnoradas: {} as Record<string, number>, avisos: [] as string[], colunas, linhaCabecalho }
  const faltando = colunas.filter((c) => c.obrigatoria && c.encontrada == null).map((c) => c.rotulo)
  if (faltando.length) return { ...base, erro: `Colunas obrigatórias não encontradas: ${faltando.join(', ')}.` }
  for (const c of colunas.filter((c) => c.porPosicao)) base.avisos.push(`“${c.rotulo}” foi localizada pela posição da coluna (${c.encontrada || 'sem título'}). Confira a pré-visualização.`)

  const get = (r: Celula[], campo: string) => (idx[campo] != null ? r[idx[campo]] : null)
  const ocorrencias = new Map<string, number>()    // quantas vezes cada identificador já apareceu neste arquivo
  const clientes = new Map<string, { cnpj: string; razao_social: string; nome_fantasia: string | null }>()
  const repetidas = new Map<string, number>()      // documento/parcela/CNPJ/vencimento que aparecem mais de uma vez no arquivo

  for (let i = linhaCabecalho + 1; i < rows.length; i++) {
    const r = rows[i]
    if (!r || r.every((c) => c == null || String(c).trim() === '')) continue
    const cnpj = paraDocumento(get(r, 'cnpj'))
    const vencimento = paraData(get(r, 'vencimento'))
    const situacao = texto(get(r, 'situacao'))
    if (!situacao) { base.ignoradas++; contar(base.motivosIgnoradas, 'sem situação'); continue }   // inclui linha de total
    if (!cnpj) { base.ignoradas++; contar(base.motivosIgnoradas, 'CNPJ/CPF ausente ou inválido'); continue }
    if (!vencimento) { base.ignoradas++; contar(base.motivosIgnoradas, 'vencimento ausente'); continue }

    const doc = texto(get(r, 'numero_documento'))
    const parcela = texto(get(r, 'parcela'))
    const nf = texto(get(r, 'nota_fiscal'))
    // Identificador ESTÁVEL entre importações (reimportar o mesmo arquivo não cria títulos novos). Sem o código do lançamento do Omie, usa
    // documento, parcela, cliente e VENCIMENTO: o mesmo documento/parcela costuma se repetir mês a mês (ex.: NF de renovação).
    // Se ainda assim a linha for idêntica a outra do arquivo, ganha o sufixo da ocorrência (#2, #3), que não depende da posição no arquivo.
    const base0 = texto(get(r, 'id_omie')) ?? `${doc ?? nf ?? 'sem-doc'}|${parcela ?? '1'}|${cnpj}|${vencimento}`
    const n = (ocorrencias.get(base0) ?? 0) + 1
    ocorrencias.set(base0, n)
    if (n > 1) repetidas.set(base0, n)
    const id = n > 1 ? `${base0}#${n}` : base0

    const nome = texto(get(r, 'cliente'))
    if (!clientes.has(cnpj)) clientes.set(cnpj, { cnpj, razao_social: nome ?? `Cliente ${cnpj}`, nome_fantasia: null })

    base.linhas.push({
      id_omie: id, numero_documento: doc, parcela, nota_fiscal: nf, cnpj, numero_contrato: texto(get(r, 'numero_contrato')),
      situacao, valor_conta: paraNumero(get(r, 'valor_conta')) ?? 0, valor_liquido: paraNumero(get(r, 'valor_liquido')),
      juros_multa: paraNumero(get(r, 'juros_multa')), valor_recebido: paraNumero(get(r, 'valor_recebido')),
      valor_a_receber: paraNumero(get(r, 'valor_a_receber')) ?? 0, emissao: paraData(get(r, 'emissao')), vencimento, previsao_recebimento: paraData(get(r, 'previsao_recebimento')),
      ultimo_recebimento: paraData(get(r, 'ultimo_recebimento')), conta_corrente: texto(get(r, 'conta_corrente')), categoria: texto(get(r, 'categoria')),
    })
  }
  base.clientes = [...clientes.values()]
  if (repetidas.size) {
    const extras = [...repetidas.values()].reduce((s, n) => s + n - 1, 0)
    const exemplos = [...repetidas.keys()].slice(0, 4).map((k) => k.split('|')[0]).join(', ')
    base.avisos.push(`${repetidas.size} documento(s) aparecem em mais de uma linha idêntica (mesma parcela, cliente e vencimento: ${exemplos}${repetidas.size > 4 ? '…' : ''}): ${extras} linha(s) extra foram mantidas como títulos separados. Se forem o mesmo lançamento repetido pelo Omie (rateio), o saldo aparece em dobro: confira no Omie antes de importar.`)
  }
  if (!base.linhas.length) return { ...base, erro: 'Nenhuma linha válida encontrada. Confira se é a exportação “Contas a Receber” do Omie.' }
  return base
}

/** Títulos que o Omie baixou como perda (conta corrente “Inadimplência - Perdas”): entram na importação e são contabilizados em Perdas e PDD. */
export function resumoPerdasOmie(titulos: TituloImport[]): { qtd: number; valor: number } {
  const perdas = titulos.filter((t) => normalizar(t.conta_corrente).includes('perda'))
  return { qtd: perdas.length, valor: perdas.reduce((s, t) => s + (t.valor_conta || 0), 0) }
}

// ── Contratos e Serviços ────────────────────────────────────────────────────
const DEF_CONTRATOS: Def[] = [
  { campo: 'situacao', rotulo: 'Situação', obrigatoria: true, exatos: ['situacao'], letra: 'A' },
  { campo: 'numero', rotulo: 'Nº do contrato', obrigatoria: true, exatos: ['n do contrato', 'numero do contrato', 'n contrato', 'contrato', 'numero'], contem: ['numero do contrato', 'n do contrato'], letra: 'B' },
  { campo: 'dia_faturamento', rotulo: 'Dia de faturamento', exatos: ['dia de faturamento', 'dia faturamento'], contem: ['dia de fat'], letra: 'D' },
  { campo: 'vigencia_inicial', rotulo: 'Vigência inicial', obrigatoria: true, exatos: ['vigencia inicial', 'inicio da vigencia'], contem: ['vigencia inicial'], letra: 'E' },
  { campo: 'vigencia_final', rotulo: 'Vigência final', obrigatoria: true, exatos: ['vigencia final', 'fim da vigencia'], contem: ['vigencia final'], letra: 'F' },
  { campo: 'valor_mensal', rotulo: 'Valor total dos serviços', obrigatoria: true, exatos: ['valor total dos servicos', 'valor total'], contem: ['valor total dos serv', 'valor mensal'], letra: 'H' },
  { campo: 'tipo_faturamento', rotulo: 'Tipo de faturamento', exatos: ['tipo de faturamento', 'tipo faturamento'], contem: ['tipo de fat'], letra: 'J' },
  { campo: 'razao_social', rotulo: 'Razão social', obrigatoria: true, exatos: ['razao social', 'cliente (razao social)', 'cliente razao social'], contem: ['razao social'], letra: 'S' },
  { campo: 'cnpj', rotulo: 'CNPJ / CPF', obrigatoria: true, exatos: ['cnpj', 'cnpj / cpf', 'cnpj/cpf', 'cpf/cnpj', 'cnpj cpf'], contem: ['cnpj'], letra: 'T' },
  { campo: 'nome_fantasia', rotulo: 'Nome fantasia', exatos: ['nome fantasia', 'cliente (nome fantasia)', 'cliente', 'fantasia'], contem: ['nome fantasia'] },
  { campo: 'vendedor', rotulo: 'Vendedor', exatos: ['vendedor'], contem: ['vendedor'] },
  { campo: 'observacoes', rotulo: 'Observações', exatos: ['observacoes', 'observacao', 'obs'], contem: ['observac'] },
]

const PERIODICIDADES: Array<[string, number]> = [['mensal', 1], ['bimestral', 2], ['trimestral', 3], ['quadrimestral', 4], ['semestral', 6], ['anual', 12]]

export function parseContratos(rows: Matriz): ResultadoParse<ContratoImport> {
  const linhaCabecalho = encontrarCabecalho(rows)
  const { idx, colunas } = mapear(rows[linhaCabecalho] ?? [], DEF_CONTRATOS)
  const base = { linhas: [] as ContratoImport[], clientes: [] as ResultadoParse<ContratoImport>['clientes'], ignoradas: 0, motivosIgnoradas: {} as Record<string, number>, avisos: [] as string[], colunas, linhaCabecalho }
  const faltando = colunas.filter((c) => c.obrigatoria && c.encontrada == null).map((c) => c.rotulo)
  if (faltando.length) return { ...base, erro: `Colunas obrigatórias não encontradas: ${faltando.join(', ')}.` }
  for (const c of colunas.filter((c) => c.porPosicao)) base.avisos.push(`“${c.rotulo}” foi localizada pela posição da coluna (${c.encontrada || 'sem título'}). Confira a pré-visualização.`)

  const get = (r: Celula[], campo: string) => (idx[campo] != null ? r[idx[campo]] : null)
  const clientes = new Map<string, { cnpj: string; razao_social: string; nome_fantasia: string | null }>()
  const vistos = new Set<string>()
  // O nome do cliente vem do contrato que vale: ativo antes de suspenso antes de cancelado; empate: vigência final mais recente.
  // (Um CNPJ com contrato antigo cancelado em nome anterior não pode sobrescrever o nome do contrato ativo.)
  const melhor = new Map<string, { rank: number; vig: string }>()
  const nomesPorCnpj = new Map<string, Set<string>>()
  let tiposDesconhecidos = 0

  for (let i = linhaCabecalho + 1; i < rows.length; i++) {
    const r = rows[i]
    if (!r || r.every((c) => c == null || String(c).trim() === '')) continue
    const numero = texto(get(r, 'numero'))
    const cnpj = paraDocumento(get(r, 'cnpj'))
    const st = normalizar(get(r, 'situacao'))
    const situacao = st.includes('ativo') && !st.includes('inativo') ? 'Ativo' : st.includes('suspens') ? 'Suspenso' : st.includes('cancel') || st.includes('inativo') || st.includes('encerr') ? 'Cancelado' : null
    if (!numero) { base.ignoradas++; contar(base.motivosIgnoradas, 'sem nº do contrato'); continue }
    if (!situacao) { base.ignoradas++; contar(base.motivosIgnoradas, 'situação desconhecida'); continue }
    if (!cnpj) { base.ignoradas++; contar(base.motivosIgnoradas, 'CNPJ/CPF ausente ou inválido'); continue }
    if (vistos.has(numero)) { base.ignoradas++; contar(base.motivosIgnoradas, 'contrato repetido'); continue }
    vistos.add(numero)

    const tipo = texto(get(r, 'tipo_faturamento'))
    const tn = normalizar(tipo)
    const per = PERIODICIDADES.find(([k]) => tn.includes(k))?.[1]
    if (tipo && per == null) tiposDesconhecidos++
    const dia = paraNumero(get(r, 'dia_faturamento'))

    const razao = texto(get(r, 'razao_social')) ?? texto(get(r, 'nome_fantasia')) ?? `Cliente ${cnpj}`
    const rank = situacao === 'Ativo' ? 0 : situacao === 'Suspenso' ? 1 : 2
    const vig = paraData(get(r, 'vigencia_final')) ?? ''
    const atual = melhor.get(cnpj)
    if (!atual || rank < atual.rank || (rank === atual.rank && vig > atual.vig)) {
      melhor.set(cnpj, { rank, vig })
      clientes.set(cnpj, { cnpj, razao_social: razao, nome_fantasia: texto(get(r, 'nome_fantasia')) })
    }
    nomesPorCnpj.set(cnpj, (nomesPorCnpj.get(cnpj) ?? new Set()).add(normalizar(razao)))

    base.linhas.push({
      numero, cnpj, situacao, dia_faturamento: dia != null && dia >= 1 && dia <= 31 ? Math.trunc(dia) : null,
      vigencia_inicial: paraData(get(r, 'vigencia_inicial')), vigencia_final: paraData(get(r, 'vigencia_final')),
      valor_mensal: paraNumero(get(r, 'valor_mensal')) ?? 0, tipo_faturamento: tipo, periodicidade_meses: per ?? 1,
      vendedor: texto(get(r, 'vendedor')), observacoes: texto(get(r, 'observacoes')),
    })
  }
  base.clientes = [...clientes.values()]
  const nomesDiferentes = [...nomesPorCnpj.values()].filter((n) => n.size > 1).length
  if (nomesDiferentes) base.avisos.push(`${nomesDiferentes} CNPJ(s) têm nomes diferentes entre contratos: o cadastro usa o nome do contrato ativo (ou, na falta, do mais recente).`)
  if (tiposDesconhecidos) base.avisos.push(`${tiposDesconhecidos} contrato(s) com tipo de faturamento não reconhecido foram tratados como mensais.`)
  if (!base.linhas.length) return { ...base, erro: 'Nenhuma linha válida encontrada. Confira se é a exportação “Contratos e Serviços” do Omie.' }
  return base
}

/**
 * Descobre qual das duas exportações é o arquivo (pelo cabeçalho), para evitar importar no lugar errado.
 * Atenção: os dois arquivos têm uma coluna "Vencimento" (no de contratos é a condição, ex. "Todo dia 20"),
 * então ela não identifica nada — só as colunas exclusivas de cada um.
 */
export function detectarTipo(rows: Matriz): 'contas_a_receber' | 'contratos' | 'desconhecido' {
  const h = (rows[encontrarCabecalho(rows)] ?? []).map(normalizar)
  const tem = (s: string) => h.some((x) => x.includes(s))
  if (tem('vigencia') || tem('dia de faturamento') || tem('tipo de faturamento') || tem('valor total dos servicos')) return 'contratos'
  if (tem('valor a receber') || tem('nota fiscal') || tem('valor da conta')) return 'contas_a_receber'
  return 'desconhecido'
}
