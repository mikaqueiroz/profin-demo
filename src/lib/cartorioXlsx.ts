// Leitura da planilha "3_EM CARTÓRIO" (aba única, uma linha por nota enviada a protesto).
// Colunas localizadas pelo NOME do cabeçalho. Funções puras sobre matriz de células.
import { normalizar, paraData, paraNumero, type Matriz } from './omie'

export interface CartorioImport {
  nota_fiscal: string
  data_envio: string | null
  valor_protesto: number | null
  data_protesto: string | null
  aceito: boolean | null
  protestado_sustado: 'protestado' | 'sustado' | null
  status_pagamento: string | null
  data_pagamento: string | null
  enviado_assessoria: boolean
  carta_anuencia: boolean
  /** Lançado/reconhecido como perda (carta = “PERDA” ou conta corrente “Inadimplência - Perdas”): não é pagamento e não gera carta. */
  perda: boolean
  observacao: string | null
  contrato_origem: string | null
  cliente_origem: string | null
  vencimento_origem: string | null
  valor_origem: number | null
}

export interface ResultadoCartorio {
  linhas: CartorioImport[]
  ignoradas: Record<string, number>
  avisos: string[]
  repetidas: string[]
  resumo: { protestado: number; sustado: number; aguardando: number; carta: number; assessoria: number; pagos: number; perdas: number }
  colunas: Array<{ campo: string; rotulo: string; obrigatoria: boolean; encontrada: string | null }>
  linhaCabecalho: number
  erro?: string
}

const texto = (v: unknown): string | null => { if (v == null) return null; const s = String(v).trim(); return s && s !== '-' && s !== 'undefined' ? s : null }
const bool = (v: unknown): boolean | null => (v === true || v === 1 || (typeof v === 'string' && ['true', 'sim', 'verdadeiro'].includes(v.trim().toLowerCase())) ? true
  : v === false || v === 0 || (typeof v === 'string' && ['false', 'nao', 'não', 'falso'].includes(v.trim().toLowerCase())) ? false : null)

/** Estado do protesto a partir da coluna "carta de anuência" (que na planilha carrega o desfecho), da data e da observação. */
export function estadoProtesto(carta: string | null, dataProtesto: string | null, marcado: boolean | null, observacao: string | null): { estado: 'protestado' | 'sustado' | null; carta: boolean } {
  const c = normalizar(carta)
  const o = normalizar(observacao)
  if (c.includes('sustad') || o.includes('sustacao do protesto realizada')) return { estado: 'sustado', carta: false }
  if (c === 'encaminhado' || c.includes('encaminhad')) return { estado: 'protestado', carta: true }       // carta só existe depois do protesto
  if (dataProtesto) return { estado: 'protestado', carta: false }
  // A caixa “PROTESTADO/SUSTADO” marcada = protesto concluído; se não foi sustado, foi protestado. Desmarcada = ainda aguardando.
  return { estado: marcado === true ? 'protestado' : null, carta: false }
}

export function parseCartorio(rows: Matriz): ResultadoCartorio {
  const base: ResultadoCartorio = { linhas: [], ignoradas: {}, avisos: [], repetidas: [], resumo: { protestado: 0, sustado: 0, aguardando: 0, carta: 0, assessoria: 0, pagos: 0, perdas: 0 }, colunas: [], linhaCabecalho: 0 }
  const ign = (m: string) => { base.ignoradas[m] = (base.ignoradas[m] ?? 0) + 1 }

  const h0 = rows.findIndex((r, i) => i < 8 && (r ?? []).some((c) => normalizar(c) === 'titulo'))
  if (h0 < 0) return { ...base, erro: 'Cabeçalho não encontrado (esperada a coluna “Título”). Confira se é a planilha “3_EM CARTÓRIO”.' }
  base.linhaCabecalho = h0
  const head = (rows[h0] ?? []).map(normalizar)
  const col = (pred: (h: string) => boolean) => head.findIndex(pred)

  // "Devedor" aparece duas vezes: uma com o nº do contrato (2023/00137) e outra com o nome do cliente.
  const devedores = head.map((h, i) => (h === 'devedor' ? i : -1)).filter((i) => i >= 0)
  const pareceContrato = (i: number) => rows.slice(h0 + 1, h0 + 40).map((r) => texto(r?.[i])).filter(Boolean).slice(0, 6).filter((v) => /^\d{4}\/\d+/.test(v as string)).length >= 2
  const iContrato = devedores.find(pareceContrato) ?? -1
  const iCliente = devedores.find((i) => i !== iContrato) ?? -1

  const c = {
    titulo: col((h) => h === 'titulo'),
    protSust: col((h) => h.includes('protestado') && h.includes('sustado')),
    venc: col((h) => h.startsWith('dt') && h.includes('vencimento')),
    envio: col((h) => h.includes('encaminhamento para cartorio')),
    vlTitulo: col((h) => h.startsWith('vl') && h.includes('titulo')),
    vlProtesto: col((h) => h.startsWith('vl') && h.includes('protesto')),
    dtProtesto: col((h) => h.startsWith('dt') && h.includes('protesto')),
    aceito: col((h) => h.includes('aceito')),
    status: col((h) => h.includes('status de pagamento')),
    dtPgto: col((h) => h.startsWith('dt') && h.includes('pagamento')),
    obs: col((h) => h.startsWith('observac')),
    assessoria: col((h) => h.includes('assessoria')),
    carta: col((h) => h.includes('carta de anuencia')),
    conta: col((h) => h.includes('conta corrente')),
  }
  const rot = (i: number) => (i >= 0 ? String((rows[h0] ?? [])[i] ?? '').trim() : null)
  base.colunas = [
    { campo: 'titulo', rotulo: 'Título (nº da NF)', obrigatoria: true, encontrada: rot(c.titulo) },
    { campo: 'envio', rotulo: 'Dt. de encaminhamento para cartório', obrigatoria: true, encontrada: rot(c.envio) },
    { campo: 'contrato', rotulo: 'Devedor (contrato)', obrigatoria: false, encontrada: rot(iContrato) },
    { campo: 'cliente', rotulo: 'Devedor (cliente)', obrigatoria: false, encontrada: rot(iCliente) },
    { campo: 'venc', rotulo: 'Dt. vencimento', obrigatoria: false, encontrada: rot(c.venc) },
    { campo: 'vlTitulo', rotulo: 'Vl. título', obrigatoria: false, encontrada: rot(c.vlTitulo) },
    { campo: 'vlProtesto', rotulo: 'Vl. protesto', obrigatoria: false, encontrada: rot(c.vlProtesto) },
    { campo: 'dtProtesto', rotulo: 'Dt. de protesto', obrigatoria: false, encontrada: rot(c.dtProtesto) },
    { campo: 'aceito', rotulo: 'Aceito cartório', obrigatoria: false, encontrada: rot(c.aceito) },
    { campo: 'protSust', rotulo: 'Protestado/sustado', obrigatoria: false, encontrada: rot(c.protSust) },
    { campo: 'status', rotulo: 'Status de pagamento', obrigatoria: false, encontrada: rot(c.status) },
    { campo: 'dtPgto', rotulo: 'Dt. de pagamento', obrigatoria: false, encontrada: rot(c.dtPgto) },
    { campo: 'obs', rotulo: 'Observação', obrigatoria: false, encontrada: rot(c.obs) },
    { campo: 'assessoria', rotulo: 'Enviado para assessoria', obrigatoria: false, encontrada: rot(c.assessoria) },
    { campo: 'carta', rotulo: 'Carta de anuência encaminhada', obrigatoria: false, encontrada: rot(c.carta) },
    { campo: 'conta', rotulo: 'Conta corrente', obrigatoria: false, encontrada: rot(c.conta) },
  ]
  const faltam = base.colunas.filter((x) => x.obrigatoria && !x.encontrada).map((x) => x.rotulo)
  if (faltam.length) return { ...base, erro: `Colunas obrigatórias não encontradas: ${faltam.join(', ')}.` }

  const porNf = new Map<string, CartorioImport>()
  for (const r of rows.slice(h0 + 1)) {
    if (!r || r.every((x) => x == null || String(x).trim() === '' || x === false)) { ign('linha em branco'); continue }
    const nf = texto(r[c.titulo])
    if (!nf) { ign('sem número da NF'); continue }
    const get = (i: number) => (i >= 0 ? r[i] : null)
    const carta = texto(get(c.carta))
    const dataProtesto = paraData(get(c.dtProtesto))
    const obsOrig = texto(get(c.obs))
    const { estado, carta: temCarta } = estadoProtesto(carta, dataProtesto, bool(get(c.protSust)), obsOrig)
    // “PERDA” (ou a conta corrente “Inadimplência - Perdas”) vira o campo `perda`. Outros desfechos (“PAGO EM CARTÓRIO”, “EM ANDAMENTO”) não têm campo próprio: vão para a observação, sem perder nada.
    const cartaNorm = normalizar(carta)
    const perda = cartaNorm.includes('perda') || normalizar(get(c.conta)).includes('perda')
    const notaCarta = carta && !cartaNorm.includes('sustad') && !cartaNorm.includes('encaminhad') && !cartaNorm.includes('perda') ? `[Planilha: ${carta}]` : null
    const observacao = [obsOrig, notaCarta].filter(Boolean).join(' ') || null
    const valorTitulo = paraNumero(get(c.vlTitulo))

    const linha: CartorioImport = {
      nota_fiscal: nf,
      data_envio: paraData(get(c.envio)),
      valor_protesto: paraNumero(get(c.vlProtesto)),
      data_protesto: dataProtesto,
      aceito: bool(get(c.aceito)),
      protestado_sustado: estado,
      status_pagamento: texto(get(c.status)),
      data_pagamento: paraData(get(c.dtPgto)),
      enviado_assessoria: bool(get(c.assessoria)) === true,
      carta_anuencia: temCarta,
      perda,
      observacao,
      contrato_origem: iContrato >= 0 ? texto(r[iContrato]) : null,
      cliente_origem: iCliente >= 0 ? texto(r[iCliente]) : null,
      vencimento_origem: paraData(get(c.venc)),
      valor_origem: valorTitulo,
    }
    if (porNf.has(nf)) base.repetidas.push(nf)
    porNf.set(nf, linha)      // NF repetida: vale a última linha da planilha
  }
  base.linhas = [...porNf.values()]
  for (const l of base.linhas) {
    if (l.protestado_sustado === 'protestado') base.resumo.protestado++
    else if (l.protestado_sustado === 'sustado') base.resumo.sustado++
    else base.resumo.aguardando++
    if (l.carta_anuencia) base.resumo.carta++
    if (l.perda) base.resumo.perdas++
    if (l.enviado_assessoria) base.resumo.assessoria++
    if ((l.status_pagamento ?? '').toLowerCase() === 'recebido') base.resumo.pagos++
  }
  if (base.repetidas.length) base.avisos.push(`${base.repetidas.length} NF(s) aparecem mais de uma vez na planilha (${[...new Set(base.repetidas)].slice(0, 5).join(', ')}): vale a última linha.`)
  const semEnvio = base.linhas.filter((l) => !l.data_envio).length
  if (semEnvio) base.avisos.push(`${semEnvio} nota(s) sem data de encaminhamento: serão importadas, mas só contam como “em cartório” depois de informar a data.`)
  if (!base.linhas.length) return { ...base, erro: 'Nenhuma nota válida encontrada na planilha.' }
  return base
}
