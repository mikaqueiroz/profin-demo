// Relatório “Contratos por Serviço” do Omie (visão pivô): uma linha por serviço do contrato, com o CNPJ e o cliente só na primeira linha de cada cliente e o valor na coluna do código SRV.
// Lê só o que o relatório traz (CNPJ, cliente, descrição, código SRV e valor da linha); o que ele NÃO traz (número do contrato, quantidades, valor por placa) fica para o cadastro validar.
import { normalizar, type Matriz } from './omie'

export interface LinhaServicoOmie { cnpj: string; cliente: string | null; descricao: string; resumo: string | null; codigo: string; valor: number }
export interface ResultadoServicosOmie { linhas: LinhaServicoOmie[]; clientes: number; servicos: number; erro?: string }

const texto = (v: unknown): string | null => { if (v == null) return null; const s = String(v).trim(); return s === '' ? null : s }
/** “R$ 1.234,56”, “R$ 1,234.56” ou número → número. */
export function moeda(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null
  let s = String(v ?? '').replace(/R\$/gi, '').replace(/\s/g, '')
  if (!s || !/\d/.test(s)) return null
  const ult = Math.max(s.lastIndexOf(','), s.lastIndexOf('.'))
  if (ult >= 0 && s.length - ult - 1 <= 2) s = s.slice(0, ult).replace(/[.,]/g, '') + '.' + s.slice(ult + 1)
  else s = s.replace(/[.,]/g, '')
  const n = Number(s)
  return Number.isFinite(n) ? n : null
}

export function parseContratosPorServico(rows: Matriz): ResultadoServicosOmie {
  const vazio: ResultadoServicosOmie = { linhas: [], clientes: 0, servicos: 0 }
  const h = rows.findIndex((r, i) => i < 20 && (r ?? []).some((c) => normalizar(c).startsWith('cnpj')) && (r ?? []).filter((c) => /^SRV\d+/i.test(String(c ?? '').trim())).length > 0)
  if (h < 0) return { ...vazio, erro: 'Cabeçalho não encontrado: o relatório precisa das colunas CNPJ/CPF, Cliente, Descrição do Serviço e os códigos SRV (é o relatório “Contratos por Serviço” do Omie).' }
  const cab = rows[h] ?? []
  const idx = (f: (k: string) => boolean) => cab.findIndex((c) => f(normalizar(c)))
  const iCnpj = idx((k) => k.startsWith('cnpj')); const iCli = idx((k) => k.startsWith('cliente'))
  const iDesc = idx((k) => k.startsWith('descricao do servico') && k.includes('completa')); const iRes = idx((k) => k.startsWith('descricao do servico') && k.includes('resumida'))
  const srv = cab.map((c, i) => [String(c ?? '').trim().toUpperCase(), i] as const).filter(([c]) => /^SRV\d+$/.test(c))
  if (iDesc < 0) return { ...vazio, erro: 'Coluna “Descrição do Serviço (completa)” não encontrada no relatório.' }
  let cnpj = ''; let cliente: string | null = null
  const linhas: LinhaServicoOmie[] = []
  for (const r of rows.slice(h + 1)) {
    if (!r) continue
    const c = texto(r[iCnpj])
    if (c) { cnpj = c.replace(/\D/g, ''); cliente = texto(r[iCli]) }
    const descricao = texto(r[iDesc])
    if (!descricao || !cnpj) continue
    for (const [codigo, i] of srv) {
      const valor = moeda(r[i])
      if (valor == null) continue
      linhas.push({ cnpj, cliente, descricao, resumo: iRes >= 0 ? texto(r[iRes]) : null, codigo, valor })
    }
  }
  return { linhas, clientes: new Set(linhas.map((l) => l.cnpj)).size, servicos: linhas.length }
}

/** Divide em lotes sem quebrar um cliente no meio (a regra do banco decide por cliente). */
export function lotesPorCliente(linhas: LinhaServicoOmie[], maxLinhas = 300): LinhaServicoOmie[][] {
  const lotes: LinhaServicoOmie[][] = []; let atual: LinhaServicoOmie[] = []
  let i = 0
  while (i < linhas.length) {
    let j = i; while (j < linhas.length && linhas[j].cnpj === linhas[i].cnpj) j++
    const grupo = linhas.slice(i, j)
    if (atual.length && atual.length + grupo.length > maxLinhas) { lotes.push(atual); atual = [] }
    atual.push(...grupo); i = j
  }
  if (atual.length) lotes.push(atual)
  return lotes
}

// ── Versão do relatório com o número do contrato (Contrato · Cliente · Descrição · Quantidade de Itens · Valor Unitário · Total do Serviço) ──
export interface LinhaServicoContrato { contrato: string; cliente: string | null; descricao: string; qtd: number; unitario: number; total: number; codigo?: string | null }
export interface ResultadoServicosContrato { linhas: LinhaServicoContrato[]; contratos: number; erro?: string }

/** O contrato e o cliente só vêm na primeira linha de cada contrato: repete nas linhas de serviço. */
export function parseServicosPorContrato(rows: Matriz): ResultadoServicosContrato {
  const vazio: ResultadoServicosContrato = { linhas: [], contratos: 0 }
  const h = rows.findIndex((r, i) => i < 20 && (r ?? []).some((c) => normalizar(c) === 'contrato') && (r ?? []).some((c) => normalizar(c).startsWith('descricao do servico')))
  if (h < 0) return { ...vazio, erro: 'Cabeçalho não encontrado: o relatório precisa das colunas Contrato, Descrição do Serviço, Quantidade de Itens, Valor Unitário e Total do Serviço.' }
  const cab = (rows[h] ?? []).map(normalizar)
  const iCtr = cab.findIndex((c) => c === 'contrato'); const iCli = cab.findIndex((c) => c.startsWith('cliente')); const iDesc = cab.findIndex((c) => c.startsWith('descricao do servico'))
  const iCod = cab.findIndex((c) => c.startsWith('codigo do servico'))
  const iQtd = cab.findIndex((c) => c.startsWith('quantidade')); const iUni = cab.findIndex((c) => c.startsWith('valor unitario')); const iTot = cab.findIndex((c) => c.startsWith('total do servico'))
  if (iQtd < 0 || iUni < 0) return { ...vazio, erro: 'Faltam as colunas “Quantidade de Itens” e “Valor Unitário”: sem elas não dá para saber a faixa e o valor por placa. Gere o relatório “Contratos por Serviço” com essas colunas.' }
  if (iTot < 0) return { ...vazio, erro: 'Coluna “Total do Serviço” não encontrada no relatório.' }
  let contrato = ''; let cliente: string | null = null
  const linhas: LinhaServicoContrato[] = []
  for (const r of rows.slice(h + 1)) {
    if (!r) continue
    const c = texto(r[iCtr])
    if (c && /^total geral/i.test(c)) break
    if (c) { contrato = c; cliente = iCli >= 0 ? texto(r[iCli]) : null }
    const descricao = texto(r[iDesc])
    if (!descricao || !contrato) continue
    const cod = iCod >= 0 ? texto(r[iCod])?.toUpperCase() ?? null : null
    linhas.push({ contrato, cliente, descricao, qtd: moeda(r[iQtd]) ?? 0, unitario: moeda(r[iUni]) ?? 0, total: moeda(r[iTot]) ?? 0, codigo: cod && /^SRV\d+$/.test(cod) ? cod : null })
  }
  return { linhas, contratos: new Set(linhas.map((l) => l.contrato)).size }
}

/** Divide em lotes sem quebrar um contrato no meio. */
export function lotesPorContrato(linhas: LinhaServicoContrato[], maxLinhas = 250): LinhaServicoContrato[][] {
  const lotes: LinhaServicoContrato[][] = []; let atual: LinhaServicoContrato[] = []
  let i = 0
  while (i < linhas.length) {
    let j = i; while (j < linhas.length && linhas[j].contrato === linhas[i].contrato) j++
    const grupo = linhas.slice(i, j)
    if (atual.length && atual.length + grupo.length > maxLinhas) { lotes.push(atual); atual = [] }
    atual.push(...grupo); i = j
  }
  if (atual.length) lotes.push(atual)
  return lotes
}
