// Leitura dos arquivos do faturamento (PoC): BASE (cadastro mestre de itens), abas mensais da planilha de controle,
// Consolidado do Opslog (uso por unidade) e Colaboradores. Colunas localizadas pelo NOME do cabeçalho.
import { normalizar, paraData, paraNumero, type Celula, type Matriz } from './omie'

const texto = (v: unknown): string | null => { if (v == null) return null; const s = String(v).trim(); return s && s !== '-' && s !== 'undefined' && !s.startsWith('#') ? s : null }
const numero = (v: unknown): number | null => {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null
  const s = String(v ?? '').trim()
  if (!s || s === '-' || s.startsWith('#')) return null
  return paraNumero(s as Celula)
}
const bool = (v: unknown): boolean | null => (v === true || String(v).toLowerCase() === 'true' ? true : v === false || String(v).toLowerCase() === 'false' ? false : null)
const inteiro = (v: unknown): number | null => { const n = numero(v); return n == null ? null : Math.trunc(n) }

/** Linha de cabeçalho: a primeira (nas 12 primeiras) que contém todos os nomes pedidos. */
function acharCabecalho(rows: Matriz, nomes: string[]): number {
  return rows.findIndex((r, i) => i < 12 && nomes.every((n) => (r ?? []).some((c) => normalizar(c) === n)))
}
const mapaCabecalho = (linha: unknown[]) => { const m = new Map<string, number>(); (linha ?? []).forEach((c, i) => { const k = normalizar(c); if (k && !m.has(k)) m.set(k, i) }); return m }

export const MODOS = ['VALOR FIXO', 'PLACA-FIXO', 'PLACA-FAIXA', 'POR KIT', 'COLABORADOR', 'SEM COBRANÇA', 'PLACA/COLABORADOR'] as const
const STATUS = ['ATIVO', 'INATIVO', 'IMPLANTAÇÃO', 'APOIO', 'EM TESTES', 'SUSPENSO', 'CANCELADO']
const SOMA_PLACAS = /(some|soma|somar|somando)[^.]{0,45}placas|cobran[cç]a unificada|soma total/i

/** Tabela de serviços (a aba INPUTS da planilha): descrição do produto → código SRV. A coluna “Código Produto” da BASE é um PROCV nessa aba; quando o arquivo vem sem ela, o código chega em branco. */
const SERVICOS_BRUTO: Record<string, string> = {
  'prometa - modulo pneus': 'SRV00001', 'prometa - modulo checklist': 'SRV00002', 'prometa - modulo controle de jornada': 'SRV00003', 'prometa - pilar entrega': 'SRV00004',
  'prometa - pilar seguranca': 'SRV00005', 'prometa - pilar gente': 'SRV00006', 'prometa - pilar frota': 'SRV00007', 'comodato sonda de afericao': 'SRV00008',
  'prometa - pilares gente, entrega, seguranca, frota': 'SRV00009', 'customizacao - desenvolvimento': 'SRV00011', 'prometa - modulo socorro em rota': 'SRV00015',
  'prometa - servico de integracao de km': 'SRV00017', 'gestao de manutencao': 'SRV00018', 'prometa - api premium': 'SRV00025', 'modulo de abastecimento': 'SRV00027',
  'gestao de multas - placa ativa e monitorada': 'SRV00028', 'gestao de multas - indicacao de condutor': 'SRV00029',
  'gestao de multas - indicacao via formulario de condutor infrator (fici)': 'SRV00030', 'gestao de multas - indicacao via cnh digital (carteira digital de transito)': 'SRV00031',
  'envio de equipamento': 'SRV00014', 'multa cominatoria rescisao do contrato': 'SRV00016',
}
/** Catálogo embutido [código SRV, nome] para as listas de serviços (o nome vem da descrição normalizada, com a inicial maiúscula; o cadastro, quando tem o nome real, prevalece). */
export const catalogoEmbutido = (): Array<[string, string]> => Object.entries(SERVICOS_BRUTO).map(([desc, cod]) => [cod, desc.replace(/(^|[\s(-])([a-z])/g, (_m, a: string, b: string) => a + b.toUpperCase())])
export const SERVICOS_SRV: Record<string, string> = Object.fromEntries(Object.entries(SERVICOS_BRUTO).map(([k, v]) => [normalizar(k), v]))
/** Código do serviço pela descrição: primeiro o catálogo informado (o cadastro do ProFin), depois a tabela embutida. */
export function codigoPorDescricao(descricao: string | null, catalogo?: Record<string, string>): string | null {
  if (!descricao) return null
  const k = normalizar(descricao)
  return (catalogo && catalogo[k]) || SERVICOS_SRV[k] || null
}

export interface FatItemImport {
  chave: string
  projeto_omie: string | null
  contrato: string | null
  cod_empresa: number | null
  empresa: string | null
  cod_unidade: number | null
  unidade: string | null
  status: string | null
  pre_nota: boolean | null
  boleto: boolean | null
  em_cobranca: boolean | null
  inicio_cobranca: string | null
  data_contrato: string | null
  pipedrive: string | null
  modo: string | null
  codigo_produto: string | null
  produto: string | null
  valor_fixo: number | null
  placa_fixo: number | null
  fx1_qtd: number | null; fx1_valor: number | null
  fx2_qtd: number | null; fx2_valor: number | null
  fx3_qtd: number | null; fx3_valor: number | null
  fx4_qtd: number | null; fx4_valor: number | null
  fx5_qtd: number | null; fx5_valor: number | null
  kit_valor: number | null
  kit_qtd: number | null
  soma_grupo: boolean
  observacao: string | null
  cancelamento_data: string | null
  cancelamento_motivo: string | null
  cancelamento_obs: string | null
}

export interface ResultadoFat<T> {
  linhas: T[]
  ignoradas: Record<string, number>
  avisos: string[]
  resumo: Record<string, number>
  erro?: string
}

function statusNorm(v: unknown): string | null {
  const s = texto(v)?.toUpperCase() ?? null
  if (!s) return null
  return STATUS.find((x) => x === s) ?? s
}
function modoNorm(v: unknown): string | null {
  const s = texto(v)?.toUpperCase().replace(/\s+/g, ' ') ?? null
  if (!s) return null
  return s === 'PLACA FIXO' ? 'PLACA-FIXO' : s === 'PLACA FAIXA' ? 'PLACA-FAIXA' : s
}

/** Colunas comuns ao cadastro (BASE) e às abas mensais; devolve funções de leitura por nome. */
function colunasItem(h: Map<string, number>) {
  const c = (...nomes: string[]) => { for (const n of nomes) if (h.has(n)) return h.get(n)! ; return -1 }
  const fx = c('fx1')
  return {
    projeto: c('projeto omie'), contrato: c('codigo contrato', 'contrato omie'), empresaCod: c('cod empresa'), empresa: c('cliente', 'empresa'), unidadeCod: c('cod unidade'), unidade: c('unidade'),
    status: c('status'), preNota: c('pre nota', 'pre nota ?'), boleto: c('boleto'), emCobranca: c('em cobranca'), inicio: c('inicio da cobranca'), modo: c('tipo de cobranca'),
    produtoCod: c('codigo produto'), produto: c('descricao produto', 'servico'), valorFixo: c('valor fixo'), placaFixo: c('placa fixo'),
    fx: fx < 0 ? [] : [0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((k) => fx + k), kit: c('comodato kit'), qtdKits: c('qtd kits'), obs: c('observacao'),
  }
}
const get = (r: unknown[], i: number) => (i >= 0 ? r[i] : null)

/** Cadastro mestre: aba BASE (uma linha por unidade × serviço). */
export function parseFatBase(rows: Matriz, catalogo?: Record<string, string>): ResultadoFat<FatItemImport> {
  const base: ResultadoFat<FatItemImport> = { linhas: [], ignoradas: {}, avisos: [], resumo: {} }
  const ign = (m: string) => { base.ignoradas[m] = (base.ignoradas[m] ?? 0) + 1 }
  const h0 = acharCabecalho(rows, ['cod empresa', 'tipo de cobranca'])
  if (h0 < 0) return { ...base, erro: 'Cabeçalho não encontrado (esperadas as colunas COD_EMPRESA e Tipo de Cobrança). Confira se é a aba BASE da planilha de controle de faturamento.' }
  const h = mapaCabecalho(rows[h0]); const c = colunasItem(h)
  if (c.fx.length < 10) return { ...base, erro: 'Colunas de faixas (FX1 … FX5) não encontradas.' }
  const dataContrato = h.get('data contrato') ?? -1; const pipedrive = [...h.entries()].find(([k]) => k.includes('pipedrive'))?.[1] ?? -1
  const motivo = h.get('motivo') ?? -1
  const ocorr = new Map<string, number>()
  let porDescricao = 0; const semCodigo = new Map<string, number>()
  for (let i = h0 + 1; i < rows.length; i++) {
    const r = rows[i]
    if (!r || r.every((x) => x == null || String(x).trim() === '')) continue
    const codEmpresa = inteiro(get(r, c.empresaCod)); const codUnidade = inteiro(get(r, c.unidadeCod))
    if (codEmpresa == null && codUnidade == null) { ign('sem código de empresa e de unidade'); continue }
    const descricao = texto(get(r, c.produto))
    let produtoCod = texto(get(r, c.produtoCod))
    if (!produtoCod && descricao) {
      produtoCod = codigoPorDescricao(descricao, catalogo)
      if (produtoCod) porDescricao++; else semCodigo.set(descricao, (semCodigo.get(descricao) ?? 0) + 1)
    }
    const k = `${codEmpresa}|${codUnidade}|${produtoCod ?? ''}`; const n = (ocorr.get(k) ?? 0) + 1; ocorr.set(k, n)
    const obs = texto(get(r, c.obs))
    const f = (j: number) => numero(get(r, c.fx[j]))
    base.linhas.push({
      chave: `${k}|${n}`, projeto_omie: texto(get(r, c.projeto)), contrato: texto(get(r, c.contrato)), cod_empresa: codEmpresa, empresa: texto(get(r, c.empresa)), cod_unidade: codUnidade, unidade: texto(get(r, c.unidade)),
      status: statusNorm(get(r, c.status)), pre_nota: bool(get(r, c.preNota)), boleto: bool(get(r, c.boleto)), em_cobranca: bool(get(r, c.emCobranca)),
      inicio_cobranca: paraData(get(r, c.inicio) as Celula), data_contrato: dataContrato >= 0 ? paraData(r[dataContrato] as Celula) : null, pipedrive: pipedrive >= 0 ? texto(r[pipedrive]) : null,
      modo: modoNorm(get(r, c.modo)), codigo_produto: produtoCod, produto: texto(get(r, c.produto)), valor_fixo: numero(get(r, c.valorFixo)), placa_fixo: numero(get(r, c.placaFixo)),
      fx1_qtd: f(0), fx1_valor: f(1), fx2_qtd: f(2), fx2_valor: f(3), fx3_qtd: f(4), fx3_valor: f(5), fx4_qtd: f(6), fx4_valor: f(7), fx5_qtd: f(8), fx5_valor: f(9),
      kit_valor: numero(get(r, c.kit)), kit_qtd: numero(get(r, c.qtdKits)), soma_grupo: !!obs && SOMA_PLACAS.test(obs), observacao: obs,
      cancelamento_data: motivo > 0 ? paraData(r[motivo - 1] as Celula) : null, cancelamento_motivo: motivo >= 0 ? texto(r[motivo]) : null, cancelamento_obs: motivo >= 0 ? texto(r[motivo + 1]) : null,
    })
  }
  if (!base.linhas.length) return { ...base, erro: 'Nenhuma linha de cadastro encontrada.' }
  if (porDescricao) base.avisos.push(`${porDescricao} itens vieram sem o código do serviço (a coluna é um PROCV na aba INPUTS, que não estava no arquivo): o código foi preenchido pela descrição do produto.`)
  for (const [d, n] of semCodigo) base.avisos.push(`${n} item(ns) do serviço “${d}” ficaram sem código: informe o SRV deste serviço.`)
  const L = base.linhas
  base.resumo = {
    itens: L.length, empresas: new Set(L.map((x) => x.cod_empresa)).size, unidades: new Set(L.map((x) => `${x.cod_empresa}|${x.cod_unidade}`)).size,
    ativos: L.filter((x) => x.status === 'ATIVO').length, somaGrupo: L.filter((x) => x.soma_grupo).length, semModo: L.filter((x) => !x.modo).length,
  }
  return base
}

export interface FatHistImport {
  chave: string
  contrato: string | null
  cod_empresa: number | null
  cod_unidade: number | null
  codigo_produto: string | null
  status: string | null
  modo: string | null
  placas: number | null
  colab: number | null
  valor_total: number | null
  prova_real: number | null
  faixa: string | null
  deslocada: boolean
}

/** Aba mensal da planilha (ex.: “Setembro 2026”): serve como mês anterior ou como a planilha do mês para conferência. */
export function parseFatMensal(rows: Matriz): ResultadoFat<FatHistImport> {
  const base: ResultadoFat<FatHistImport> = { linhas: [], ignoradas: {}, avisos: [], resumo: {} }
  const ign = (m: string) => { base.ignoradas[m] = (base.ignoradas[m] ?? 0) + 1 }
  const h0 = acharCabecalho(rows, ['cod empresa', 'valor total'])
  if (h0 < 0) return { ...base, erro: 'Cabeçalho não encontrado (esperadas as colunas COD_EMPRESA e Valor Total). Confira se é uma aba mensal da planilha de controle de faturamento.' }
  const h = mapaCabecalho(rows[h0]); const c = colunasItem(h)
  const iColab = h.get('colab') ?? -1; const iPlacas = h.get('placas') ?? -1; const iValor = h.get('valor total') ?? -1; const iFaixa = h.get('faixa') ?? -1
  const iProva = iFaixa >= 0 ? iFaixa + 1 : -1   // a coluna sem título logo depois de “Faixa” é a PROVA REAL (valor final digitado do contrato)
  const ocorr = new Map<string, number>(); let deslocadas = 0
  for (let i = h0 + 1; i < rows.length; i++) {
    const r = rows[i]
    if (!r || r.every((x) => x == null || String(x).trim() === '')) continue
    const codEmpresa = inteiro(get(r, c.empresaCod)); const codUnidade = inteiro(get(r, c.unidadeCod))
    if (codEmpresa == null && codUnidade == null) { ign('sem código de empresa e de unidade'); continue }
    const produtoCod = texto(get(r, c.produtoCod))
    const k = `${codEmpresa}|${codUnidade}|${produtoCod ?? ''}`; const n = (ocorr.get(k) ?? 0) + 1; ocorr.set(k, n)
    // algumas abas têm a contagem de placas deslocada uma coluna (o texto “USADA PARA” ocupa “Placas” e a contagem fica em “Colab”)
    const placasBruto = get(r, iPlacas); const colabBruto = get(r, iColab)
    const deslocada = typeof placasBruto === 'string' && !/^[-\d.,\s]*$/.test(placasBruto) && typeof colabBruto === 'number'
    if (deslocada) deslocadas++
    base.linhas.push({
      chave: `${k}|${n}`, contrato: texto(get(r, c.contrato)), cod_empresa: codEmpresa, cod_unidade: codUnidade, codigo_produto: produtoCod, status: statusNorm(get(r, c.status)), modo: modoNorm(get(r, c.modo)),
      placas: deslocada ? numero(colabBruto) : numero(placasBruto), colab: deslocada ? null : numero(colabBruto), valor_total: numero(get(r, iValor)), prova_real: numero(get(r, iProva)),
      faixa: ((t) => (t && t !== '0' ? t : null))(texto(get(r, iFaixa))), deslocada,
    })
  }
  if (!base.linhas.length) return { ...base, erro: 'Nenhuma linha encontrada na aba.' }
  if (deslocadas) base.avisos.push(`${deslocadas} linha(s) com a contagem de placas deslocada de coluna nesta aba: a contagem foi lida da coluna “Colab”.`)
  base.resumo = { linhas: base.linhas.length, ativos: base.linhas.filter((x) => x.status === 'ATIVO').length, deslocadas, comProvaReal: base.linhas.filter((x) => (x.prova_real ?? 0) > 0).length }
  return base
}

export interface FatUsoImport {
  cod_empresa: number
  empresa: string | null
  cod_unidade: number
  unidade: string | null
  usada_para: string | null
  placas: number | null
  colaboradores: number | null
  /** Placas monitoradas (Gestão de Multas); null quando o arquivo não traz a coluna. */
  multas_placas: number | null
  /** Indicações de condutor do mês (Gestão de Multas); null quando o arquivo não traz a coluna. */
  multas_indicacoes: number | null
  /** Indicações via FICI e via CNH Digital (consolidado novo, com as duas colunas); null quando o arquivo traz a coluna única antiga. multas_indicacoes é o total. */
  multas_fici: number | null
  multas_cnh: number | null
}
export interface ResultadoUso extends ResultadoFat<FatUsoImport> { competencia: string | null }

/** Consolidado do Opslog: uma linha por unidade com o total de placas e de usuários do controle de jornada. */
export function parseFatConsolidado(rows: Matriz): ResultadoUso {
  const base: ResultadoUso = { linhas: [], ignoradas: {}, avisos: [], resumo: {}, competencia: null }
  const ign = (m: string) => { base.ignoradas[m] = (base.ignoradas[m] ?? 0) + 1 }
  const h0 = acharCabecalho(rows, ['competencia', 'cod unidade'])
  if (h0 < 0) return { ...base, erro: 'Cabeçalho não encontrado (esperadas as colunas COMPETENCIA e COD UNIDADE). Confira se é o arquivo “consolidado_faturamento” do Opslog.' }
  const h = mapaCabecalho(rows[h0])
  const col = (pred: (k: string) => boolean) => [...h.entries()].find(([k]) => pred(k))?.[1] ?? -1
  const iComp = col((k) => k === 'competencia'); const iEmp = col((k) => k === 'cod empresa'); const iNomeEmp = col((k) => k === 'empresa'); const iUni = col((k) => k === 'cod unidade'); const iNomeUni = col((k) => k === 'unidade')
  const iMultaPl = col((k) => k.startsWith('multas') && k.includes('placas')); const iMultaInd = col((k) => k.startsWith('multas') && k.includes('indicac') && !k.includes('fici') && !k.includes('cnh'))
  const iFici = col((k) => k.startsWith('multas') && k.includes('fici')); const iCnh = col((k) => k.startsWith('multas') && k.includes('cnh'))
  const iUsada = col((k) => k === 'usada para'); const iPlacas = col((k) => k.startsWith('total de placas')); const iJor = col((k) => k.includes('usuarios') || k.includes('jornada'))
  // o formato do consolidado já mudou antes (colunas de multas, FICI e CNH): confere as colunas antes de gravar e avisa o que mudou
  if (iPlacas < 0) return { ...base, erro: 'Coluna “TOTAL DE PLACAS” não encontrada: o formato do consolidado mudou. Nada foi importado; confira o arquivo do Opslog ou avise o time do ProFin.' }
  const conhecidas = new Set([iComp, iEmp, iNomeEmp, iUni, iNomeUni, iMultaPl, iMultaInd, iFici, iCnh, iUsada, iPlacas, iJor])
  const novas = [...h.entries()].filter(([k, i]) => !conhecidas.has(i) && /multa|indica|placa|usuario|jornada|colab/.test(k)).map(([k]) => k.toUpperCase())
  if (novas.length) base.avisos.push(`Formato: coluna(s) nova(s) não reconhecida(s) e ignorada(s): ${novas.join(', ')}. Se entram na cobrança, avise o time do ProFin.`)
  if (iMultaPl < 0) base.avisos.push('Formato: o arquivo não tem a coluna de multas de placas monitoradas; o serviço de multas por placa fica sem quantidade.')
  if (iMultaInd < 0 && iFici < 0 && iCnh < 0) base.avisos.push('Formato: o arquivo não tem colunas de indicações de condutor; os serviços de indicação ficam sem quantidade.')
  else if (iFici < 0 && iCnh < 0) base.avisos.push('Formato: coluna única de indicações (arquivo antigo): FICI e CNH Digital usam o mesmo total.')
  else if (iFici < 0 || iCnh < 0) base.avisos.push(`Formato: só a coluna de indicações ${iFici < 0 ? 'CNH Digital' : 'FICI'} veio no arquivo; a outra conta como zero.`)
  if (iUsada < 0) base.avisos.push('Formato: o arquivo não tem a coluna USADA PARA; todas as unidades contam como operacionais.')
  if (iJor < 0) base.avisos.push('Formato: o arquivo não tem a coluna de usuários do controle de jornada.')
  const comps = new Map<string, number>()
  for (let i = h0 + 1; i < rows.length; i++) {
    const r = rows[i]
    if (!r || r.every((x) => x == null || String(x).trim() === '')) continue
    const emp = inteiro(get(r, iEmp)); const uni = inteiro(get(r, iUni))
    if (emp == null || uni == null) { ign('sem código de empresa ou de unidade'); continue }
    const comp = paraData(get(r, iComp) as Celula)
    if (comp) { const m = `${comp.slice(0, 7)}-01`; comps.set(m, (comps.get(m) ?? 0) + 1) }
    base.linhas.push({ cod_empresa: emp, empresa: texto(get(r, iNomeEmp)), cod_unidade: uni, unidade: texto(get(r, iNomeUni)), usada_para: texto(get(r, iUsada))?.toUpperCase() ?? null, placas: inteiro(get(r, iPlacas)), colaboradores: inteiro(get(r, iJor)), multas_placas: iMultaPl >= 0 ? (inteiro(get(r, iMultaPl)) ?? 0) : null, multas_indicacoes: iFici >= 0 || iCnh >= 0 ? (iFici >= 0 ? (inteiro(get(r, iFici)) ?? 0) : 0) + (iCnh >= 0 ? (inteiro(get(r, iCnh)) ?? 0) : 0) : iMultaInd >= 0 ? (inteiro(get(r, iMultaInd)) ?? 0) : null, multas_fici: iFici >= 0 ? (inteiro(get(r, iFici)) ?? 0) : null, multas_cnh: iCnh >= 0 ? (inteiro(get(r, iCnh)) ?? 0) : null })
  }
  if (!base.linhas.length) return { ...base, erro: 'Nenhuma unidade encontrada no arquivo.' }
  const principal = [...comps.entries()].sort((a, b) => b[1] - a[1])[0]
  base.competencia = principal ? principal[0] : null
  if (comps.size > 1) base.avisos.push(`O arquivo traz mais de uma competência (${[...comps.keys()].join(', ')}): usada a mais frequente.`)
  const semPlacas = base.linhas.filter((x) => x.placas == null).length
  if (base.linhas.reduce((s, x) => s + (x.placas ?? 0), 0) === 0) base.avisos.push('Formato: todas as placas vieram zeradas ou vazias; confira se o arquivo é do mês certo.')
  else if (semPlacas / base.linhas.length > 0.3) base.avisos.push(`Formato: ${semPlacas} de ${base.linhas.length} unidades vieram sem total de placas; confira o arquivo.`)
  if ((iMultaPl >= 0 || iFici >= 0 || iCnh >= 0) && base.linhas.every((x) => !x.multas_placas && !x.multas_indicacoes)) base.avisos.push('Formato: as colunas de multas vieram todas zeradas; se o mês teve multas, confira o arquivo.')
  base.resumo = { unidades: base.linhas.length, empresas: new Set(base.linhas.map((x) => x.cod_empresa)).size, placas: base.linhas.reduce((s, x) => s + (x.placas ?? 0), 0), usuariosJornada: base.linhas.reduce((s, x) => s + (x.colaboradores ?? 0), 0), multasPlacas: base.linhas.reduce((s, x) => s + (x.multas_placas ?? 0), 0), multasIndicacoes: base.linhas.reduce((s, x) => s + (x.multas_indicacoes ?? 0), 0), comMultas: iMultaPl >= 0 ? 1 : 0 }
  return base
}

export interface FatColabImport { empresa: string; unidade: string; ativos: number }

/** Arquivo de colaboradores (um por pessoa): conta os ativos por empresa e unidade (nomes, o arquivo não traz códigos). */
export function parseFatColaboradores(rows: Matriz): ResultadoFat<FatColabImport> {
  const base: ResultadoFat<FatColabImport> = { linhas: [], ignoradas: {}, avisos: [], resumo: {} }
  const h0 = acharCabecalho(rows, ['nome empresa', 'nome unidade'])
  if (h0 < 0) return { ...base, erro: 'Cabeçalho não encontrado (esperadas as colunas NOME EMPRESA e NOME UNIDADE). Confira se é o arquivo “colaboradores” do Opslog.' }
  const h = mapaCabecalho(rows[h0]); const iE = h.get('nome empresa')!; const iU = h.get('nome unidade')!; const iS = h.get('status colaborador') ?? -1
  const m = new Map<string, FatColabImport>(); let total = 0
  for (let i = h0 + 1; i < rows.length; i++) {
    const r = rows[i]; if (!r) continue
    const e = texto(r[iE]); const u = texto(r[iU]); if (!e || !u) continue
    total++
    if (iS >= 0 && texto(r[iS])?.toUpperCase() !== 'ATIVO') continue
    const k = `${e}|${u}`; const o = m.get(k) ?? { empresa: e, unidade: u, ativos: 0 }; o.ativos++; m.set(k, o)
  }
  base.linhas = [...m.values()]
  base.resumo = { colaboradores: total, ativos: base.linhas.reduce((s, x) => s + x.ativos, 0), unidades: base.linhas.length }
  return base
}
