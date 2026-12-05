// Leitura da planilha “Controle Placa Adicional — CONTRATOS ANUAIS”: a aba RelaçãoGeral (contratos, mês de faturamento, valor, tipo) e uma aba por
// cliente com as placas mês a mês por unidade, a cobrança de placa adicional e as condições (franquia de placas e valor da placa adicional),
// que mudam a cada ciclo (reajuste): cada bloco da aba vira uma versão das condições com vigência a partir do primeiro mês do bloco.
import { normalizar, type Matriz } from './omie'

export interface AnuaisContratoImport {
  contrato: string
  cliente: string | null
  cod_empresa: number | null
  situacao: 'Ativo' | 'Suspenso' | 'Cancelado'
  meses_faturamento: number[] | null
  periodicidade_meses: number
  valor_total: number | null
  tipo_faturamento: string | null
  vendedor: string | null
  cobra_adicional: boolean | null
  compensa_credito: boolean
  observacao: string | null
}
export interface AnuaisCondicaoImport { contrato: string; vigencia_inicio: string; franquia_placas: number | null; valor_placa_adicional: number | null; regra_adicional: string | null; origem: 'planilha' | 'deduzida' }
export interface AnuaisUnidadeImport { contrato: string; cod_empresa: number | null; cod_unidade: number; unidade: string | null }
export interface AnuaisPlacasImport { contrato: string; cod_unidade: number; competencia: string; placas: number }
export interface AnuaisFaturadoImport { contrato: string; competencia: string }
export interface ResultadoAnuais {
  contratos: AnuaisContratoImport[]
  condicoes: AnuaisCondicaoImport[]
  unidades: AnuaisUnidadeImport[]
  placas: AnuaisPlacasImport[]
  faturados: AnuaisFaturadoImport[]
  /** adicional que a própria planilha calculou, por contrato e mês com placas (conferência do cálculo do ProFin) */
  adicionalPlanilha: Array<{ contrato: string; competencia: string; valor: number }>
  avisos: string[]
  erro?: string
}

const MESES = ['janeiro', 'fevereiro', 'marco', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro']
const RE_CONTRATO = /\d{4}\/\d{4,5}/g
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)
const txt = (v: unknown): string | null => { if (v == null) return null; const s = String(v).trim(); return s || null }
const mesISO = (serial: number): string | null => {
  if (!(serial > 36000 && serial < 60000)) return null
  const d = new Date(Date.UTC(1899, 11, 30) + Math.round(serial) * 86_400_000)
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-01`
}
/** “OUTUBRO-ABRIL” → [10, 4]; “FEVEREIRO” → [2] */
export function parseMeses(s: unknown): number[] | null {
  const n = normalizar(s)
  const achados = MESES.map((m, i) => ({ i: i + 1, p: n.indexOf(m) })).filter((x) => x.p >= 0).sort((a, b) => a.p - b.p).map((x) => x.i)
  return achados.length ? achados : null
}
export function parsePeriodicidade(s: unknown): number {
  const n = normalizar(s)
  const m = /a cada (\d+) mes/.exec(n)
  if (m) return Math.min(12, Math.max(1, Number(m[1])))
  if (n.includes('semestral')) return 6
  if (n.includes('trimestral')) return 3
  if (n.includes('bimestral')) return 2
  if (n.includes('mensal')) return 1
  return 12
}

interface Termos { franquia: number | null; adicional: number | null; regra: string | null; linhas: number }
export function lerTermos(linhas: Array<{ label: string; valor: number }>): Termos {
  const adicional = linhas.find((l) => /placa adicional/i.test(l.label))?.valor ?? null
  const franquias = linhas.map((l) => /at[eé]\s*(\d+)\s*placas/i.exec(l.label)).filter((m): m is RegExpExecArray => !!m).map((m) => Number(m[1]))
  return { franquia: franquias.length ? Math.max(...franquias) : null, adicional, regra: linhas.length ? linhas.map((l) => `${l.label}: ${l.valor}`).join(' · ') : null, linhas: linhas.length }
}

interface Bloco { contrato: string; inicio: string; billing: number | null; termos: Termos | null; notas: string[] }

function lerAba(rows: Matriz, saida: ResultadoAnuais, sufixo: { apenasLocacao: Set<string> }): { contratos: string[]; blocos: Bloco[]; adicional: Array<{ contrato: string; competencia: string; valor: number }> } {
  const contratos: string[] = []; const blocos: Bloco[] = []; const adicional: Array<{ contrato: string; competencia: string; valor: number }> = []
  let ultimo: string | null = null
  for (let i = 0; i < rows.length; i++) {
    if (normalizar(rows[i]?.[0]) !== 'contrato omie') continue
    let h = i + 1
    while (h < rows.length && h <= i + 2 && (rows[h] ?? []).filter((c, k) => k >= 3 && typeof c === 'number' && mesISO(c) != null).length < 2) h++
    const colMes = new Map<number, string>()
    ;(rows[h] ?? []).forEach((c, k) => { if (k >= 3 && typeof c === 'number') { const iso = mesISO(c); if (iso) colMes.set(k, iso) } })
    if (!colMes.size) continue
    const titulo = /faturamento\s+(\d{1,2})\/(\d{4})/i.exec(String(rows[i - 1]?.[0] ?? ''))
    let j = h + 1
    let contratoBloco: string | null = null
    for (; j < rows.length; j++) {
      const r = rows[j] ?? []
      const a = normalizar(r[0])
      if (a.startsWith('total placas') || a === 'contrato omie') break
      const m = String(r[0] ?? '').match(RE_CONTRATO)
      if (m) { ultimo = m[0]; for (const extra of m.slice(1)) if (!contratos.includes(extra)) contratos.push(extra) }   // 2 contratos na mesma célula: o 1º é o principal, os outros só entram como observação
      if (!ultimo) continue
      const cod = num(r[2])
      if (cod == null && !m) { const nota = typeof r[4] === 'string' ? r[4] : ''; if (/apenas loca/i.test(nota)) sufixo.apenasLocacao.add(ultimo); continue }
      const unidade = cod ?? 0                      // contrato sem código de unidade na planilha: guarda como “sem unidade” (0) para completar depois
      if (!contratos.includes(ultimo)) contratos.push(ultimo)
      contratoBloco = ultimo
      if (typeof r[4] === 'string' && /apenas loca/i.test(r[4])) sufixo.apenasLocacao.add(ultimo)
      if (!saida.unidades.some((u) => u.contrato === ultimo && u.cod_unidade === unidade)) saida.unidades.push({ contrato: ultimo, cod_empresa: num(r[1]), cod_unidade: unidade, unidade: txt(r[3]) })
      for (const [k, iso] of colMes) {
        const p = num(r[k]); if (p == null) continue
        const dup = saida.placas.findIndex((x) => x.contrato === ultimo && x.cod_unidade === unidade && x.competencia === iso)
        if (dup >= 0) saida.placas[dup].placas = p; else saida.placas.push({ contrato: ultimo, cod_unidade: unidade, competencia: iso, placas: p })
      }
    }
    if (!contratoBloco) continue
    const inicio = [...colMes.values()].sort()[0]
    const bloco: Bloco = { contrato: contratoBloco, inicio, billing: titulo ? Number(titulo[1]) : null, termos: null, notas: [] }
    let t = j
    while (t < rows.length && t <= j + 2 && !normalizar(rows[t]?.[0]).startsWith('cobranca placa adicional')) t++
    if (t < rows.length && normalizar(rows[t]?.[0]).startsWith('cobranca placa adicional')) {
      for (const [k, iso] of colMes) { const v = num((rows[t] ?? [])[k]); if (v != null) adicional.push({ contrato: contratoBloco, competencia: iso, valor: v }) }
      const linhas: Array<{ label: string; valor: number }> = []
      for (let u = t + 1; u < rows.length; u++) {
        const r = rows[u] ?? []
        if (r.every((c) => c == null)) { if (linhas.length || u > t + 3) break; continue }
        const lab = txt(r[0]); const a = normalizar(lab)
        if (a === 'contrato omie' || a.startsWith('faturamento')) break
        if (!lab) continue                                           // linha só de números (quantidade de placas adicionais): ignora
        if (a.startsWith('para faturamento') || /nao cobrar|isen[cç]/.test(a)) { bloco.notas.push(lab); continue }
        const v = num(r[1])
        if (v != null) linhas.push({ label: lab, valor: v }); else if (/paga apenas/i.test(lab)) bloco.notas.push(lab)
      }
      bloco.termos = lerTermos(linhas)
    }
    blocos.push(bloco)
    i = Math.max(i, j - 1)
  }
  return { contratos, blocos, adicional }
}

/** Lê o arquivo inteiro (todas as abas). `hojeISO` define o mês em que a coluna “ok” do ano vira faturamento já feito. */
export function parseAnuais(abas: Record<string, Matriz>, hojeISO: string): ResultadoAnuais {
  const saida: ResultadoAnuais = { contratos: [], condicoes: [], unidades: [], placas: [], faturados: [], adicionalPlanilha: [], avisos: [] }
  const nomeRel = Object.keys(abas).find((n) => /rela[cç][aã]o\s*geral/i.test(n))
  if (!nomeRel) return { ...saida, erro: 'Não encontrei a aba “RelaçãoGeral”. Confira se é a planilha de controle de contratos anuais (placa adicional).' }
  const rel = abas[nomeRel]
  const h0 = rel.findIndex((r, i) => i < 8 && (r ?? []).some((c) => normalizar(c) === 'situacao') && (r ?? []).some((c) => normalizar(c).includes('contrato')))
  if (h0 < 0) return { ...saida, erro: 'Cabeçalho da RelaçãoGeral não encontrado (esperadas as colunas Situação e N° do Contrato).' }
  const cab = (rel[h0] ?? []).map(normalizar)
  const col = (pred: (s: string) => boolean) => cab.findIndex(pred)
  const iSit = col((s) => s === 'situacao'); const iCtr = col((s) => s.includes('contrato')); const iCli = col((s) => s.startsWith('cliente')); const iMes = col((s) => s.includes('mes de faturamento'))
  const iVal = col((s) => s.includes('valor total')); const iTipo = col((s) => s.includes('tipo de faturamento')); const iVen = col((s) => s.includes('vendedor'))
  const iAno = (rel[h0] ?? []).findIndex((c) => typeof c === 'number' && c > 2000 && c < 2100)
  const ano = iAno >= 0 ? Number(rel[h0][iAno]) : null

  const base = new Map<string, AnuaisContratoImport>()
  const hojeMes = Number(hojeISO.slice(5, 7)); const hojeAno = Number(hojeISO.slice(0, 4))
  for (let i = h0 + 1; i < rel.length; i++) {
    const r = rel[i] ?? []
    const contrato = String(r[iCtr] ?? '').match(RE_CONTRATO)?.[0]
    if (!contrato) continue
    const sit = normalizar(r[iSit]); const meses = parseMeses(r[iMes])
    base.set(contrato, {
      contrato, cliente: txt(r[iCli]), cod_empresa: null, situacao: sit.startsWith('cancel') ? 'Cancelado' : sit.startsWith('suspen') ? 'Suspenso' : 'Ativo',
      meses_faturamento: meses, periodicidade_meses: parsePeriodicidade(r[iTipo]), valor_total: num(r[iVal]), tipo_faturamento: txt(r[iTipo]), vendedor: txt(r[iVen]),
      cobra_adicional: null, compensa_credito: false, observacao: null,
    })
    if (ano && iAno >= 0 && normalizar(r[iAno]) === 'ok' && meses) {
      const feitos = meses.filter((m) => ano < hojeAno || (ano === hojeAno && m <= hojeMes)).sort((a, b) => b - a)
      if (feitos.length) saida.faturados.push({ contrato, competencia: `${ano}-${String(feitos[0]).padStart(2, '0')}-01` })
    }
  }

  const sufixo = { apenasLocacao: new Set<string>() }
  const todosBlocos: Bloco[] = []; const adicionalBruto: Array<{ contrato: string; competencia: string; valor: number }> = []
  const porAba = new Map<string, string[]>()
  for (const [nome, rows] of Object.entries(abas)) {
    if (nome === nomeRel) continue
    const r = lerAba(rows, saida, sufixo)
    porAba.set(nome, r.contratos); todosBlocos.push(...r.blocos); adicionalBruto.push(...r.adicional)
    if (!r.contratos.length) saida.avisos.push(`Aba “${nome}”: nenhum contrato com placas identificado (confira o layout).`)
  }
  // soma de placas por contrato e mês (para o adicional da planilha só valer em meses com dado)
  const total = new Map<string, number>()
  for (const p of saida.placas) total.set(`${p.contrato}|${p.competencia}`, (total.get(`${p.contrato}|${p.competencia}`) ?? 0) + p.placas)
  saida.adicionalPlanilha = adicionalBruto.filter((a) => (total.get(`${a.contrato}|${a.competencia}`) ?? 0) > 0)
  const compensa = new Set(saida.adicionalPlanilha.filter((a) => a.valor < 0).map((a) => a.contrato))

  for (const [nome, cs] of porAba) {
    const cancelada = /^cancelad/i.test(nome.trim())
    const nomeLimpo = nome.replace(/^cancelado\s*/i, '').trim()
    cs.forEach((contrato, k) => {
      const principal = k === 0 || !total.has(`${contrato}|x`)
      const blocosC = todosBlocos.filter((b) => b.contrato === contrato)
      if (k > 0 && !blocosC.length) { const p = base.get(cs[0]); if (p) p.observacao = `${p.observacao ? p.observacao + ' ' : ''}Cobrança conjunta com o contrato ${contrato} (mesma aba “${nome}”).`; return }
      let c = base.get(contrato)
      if (!c) {
        const billing = [...blocosC].reverse().find((b) => b.billing)?.billing ?? null
        c = { contrato, cliente: nomeLimpo, cod_empresa: null, situacao: cancelada ? 'Cancelado' : 'Ativo', meses_faturamento: billing ? [billing] : null, periodicidade_meses: 12, valor_total: null, tipo_faturamento: null, vendedor: null, cobra_adicional: null, compensa_credito: false, observacao: null }
        base.set(contrato, c)
        saida.avisos.push(`${contrato} (${nomeLimpo}) só existe na aba do cliente, não na RelaçãoGeral: ${billing ? 'mês de faturamento tirado do título do bloco; ' : 'informe o mês de faturamento e '}confira o valor do contrato.`)
      }
      void principal
      c.compensa_credito = compensa.has(contrato)
      const un = saida.unidades.find((u) => u.contrato === contrato && u.cod_empresa != null); if (un) c.cod_empresa = un.cod_empresa
      const notas = [...new Set(blocosC.flatMap((b) => b.notas))]
      if (sufixo.apenasLocacao.has(contrato)) { c.cobra_adicional = false; notas.push('Cliente tem apenas locação de sonda, sem veículos para os módulos: não há placa adicional.') }
      else if (notas.some((n) => /paga apenas/i.test(n))) c.cobra_adicional = false
      if (notas.length) c.observacao = [c.observacao, ...notas].filter(Boolean).join(' | ')
      // versões das condições: cada bloco com condições vale a partir do seu primeiro mês; o que faltar herda do bloco anterior
      let franquia: number | null = null; let adicional: number | null = null; let regra: string | null = null
      for (const b of blocosC.sort((x, y) => x.inicio.localeCompare(y.inicio))) {
        if (b.termos && b.termos.linhas) { if (b.termos.franquia != null) franquia = b.termos.franquia; if (b.termos.adicional != null) adicional = b.termos.adicional; regra = b.termos.regra ?? regra }
        let origem: 'planilha' | 'deduzida' = 'planilha'
        // a planilha calcula o adicional com fórmulas de células que não vêm no arquivo: confere a franquia pelo que ela cobrou
        const meses = saida.adicionalPlanilha.filter((x) => x.contrato === contrato && x.competencia >= b.inicio && x.competencia < addAno(b.inicio) && x.valor > 0)
        if (adicional && meses.length >= 3) {                       // com 3 meses ou mais batendo, a dedução é confiável
          const placasDe = (m: string) => total.get(`${contrato}|${m}`) ?? 0
          const ad: number = adicional
          const fr = new Set(meses.map((a) => { const f = placasDe(a.competencia) - a.valor / ad; return Math.abs(f - Math.round(f)) < 0.01 ? Math.round(f) : NaN }))
          if (fr.size === 1 && !Number.isNaN([...fr][0])) { const f = [...fr][0]; if (f > 0 && f !== franquia) { franquia = f; origem = 'deduzida' } }
          else if (franquia != null) {
            const vr = new Set(meses.map((a) => { const ex = placasDe(a.competencia) - (franquia as number); return ex > 0 ? Math.round((a.valor / ex) * 10000) / 10000 : NaN }))
            if (vr.size === 1 && !Number.isNaN([...vr][0]) && [...vr][0] !== adicional) { adicional = [...vr][0]; origem = 'deduzida' }
          }
        }
        if (franquia != null || adicional != null) saida.condicoes.push({ contrato, vigencia_inicio: b.inicio, franquia_placas: franquia, valor_placa_adicional: adicional, regra_adicional: regra, origem })
        if (origem === 'deduzida') saida.avisos.push(c.contrato + ' (' + c.cliente + '): a planilha cobrou com franquia ' + franquia + ' e R$ ' + adicional + ' por placa a partir de ' + b.inicio.slice(0, 7) + ', diferente do que está escrito nas condições (' + (regra ?? 'sem texto') + '). Confirme qual vale.')
      }
    })
  }
  saida.contratos = [...base.values()]
  const comCondicao = new Set(saida.condicoes.filter((c) => c.franquia_placas != null && c.valor_placa_adicional != null).map((c) => c.contrato))
  for (const c of saida.contratos) {
    if (c.situacao === 'Cancelado') continue
    if (c.cobra_adicional !== false && !comCondicao.has(c.contrato)) saida.avisos.push(`${c.contrato} (${c.cliente}): franquia de placas ou valor da placa adicional não identificados — informe no ProFin${saida.condicoes.find((x) => x.contrato === c.contrato)?.regra_adicional ? ` (condições lidas: ${saida.condicoes.find((x) => x.contrato === c.contrato)?.regra_adicional})` : ''}.`)
    if (!c.meses_faturamento) saida.avisos.push(`${c.contrato} (${c.cliente}): sem mês de faturamento.`)
    if (saida.unidades.some((u) => u.contrato === c.contrato && u.cod_unidade === 0)) saida.avisos.push(`${c.contrato} (${c.cliente}): a planilha não traz o código das unidades; as placas ficam no total do contrato até você cadastrar as unidades.`)
  }
  return saida
}

const addAno = (iso: string): string => `${Number(iso.slice(0, 4)) + 1}${iso.slice(4)}`
