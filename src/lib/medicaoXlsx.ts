// Medição de placas por cliente: lê o relatório de placas do Opslog (uma linha por placa) e monta a planilha que vai para o cliente, no mesmo layout do relatório.
// Colunas localizadas pelo NOME do cabeçalho. A data de cadastro é guardada como relógio de parede (sem fuso), igual ao que o Opslog mostra.
import { normalizar, type Matriz } from './omie'

export interface PlacaImport {
  empresa: string; unidade: string; status_unidade: boolean | null; usada_para: string | null; placa: string
  marca: string | null; modelo: string | null; tipo: string | null; km_atual: number | null; cadastrado_em: string | null
}
export interface ResultadoPlacas { linhas: PlacaImport[]; ignoradas: number; empresas: number; unidades: number; erro?: string }

/** Placa da medição, como volta do banco (fn_medicao_placas). */
export interface PlacaMedicao {
  empresa: string; unidade: string; status_unidade: boolean | null; usada_para: string | null; placa: string
  marca: string | null; modelo: string | null; tipo: string | null; km_atual: number | string | null; cadastrado_em: string | null
}
export interface AbaMedicao { nome: string; linhas: PlacaMedicao[] }
/** Linha do extrato de valores (fn_medicao_extrato): uma por unidade e serviço do cálculo de faturamento do mês. */
export interface ExtratoLinha { unidade: string; servico: string; modo: string | null; valor: number | string; qtd_kit: number | string | null; qtd_placas: number | string | null; total: number | string }
export const CABECALHO_EXTRATO = ['UNIDADE', 'VALOR', 'SERVIÇOS FATURADOS', 'QTD KIT', 'QTD PLACAS', 'TOTAL'] as const

export const CABECALHO_MEDICAO = ['NOME EMPRESA', 'NOME UNIDADE', 'STATUS_UNIDADE', 'USADA PARA', 'PLACA', 'MARCA', 'MODELO', 'TIPO', 'KM_ATUAL', 'DATA_HORA_CADASTRO'] as const
const FORMATO_DATA = 'dd/mm/yyyy hh:mm'

const texto = (v: unknown): string | null => { if (v == null) return null; const s = String(v).trim(); return s === '' ? null : s }
const numero = (v: unknown): number | null => {
  if (v == null || v === '') return null
  const n = typeof v === 'number' ? v : Number(String(v).trim().replace(/\./g, '').replace(',', '.'))
  return Number.isFinite(n) ? n : null
}
const bool = (v: unknown): boolean | null => {
  if (typeof v === 'boolean') return v
  const s = normalizar(v)
  if (s === 'true' || s === 'verdadeiro' || s === '1' || s === 'ativo' || s === 'sim') return true
  if (s === 'false' || s === 'falso' || s === '0' || s === 'inativo' || s === 'nao') return false
  return null
}
const dois = (n: number) => String(n).padStart(2, '0')

/** Número serial do Excel → “AAAA-MM-DDTHH:MM:SS” (relógio de parede, sem fuso). */
export function serialParaISO(serial: number): string {
  const d = new Date(Math.round((serial - 25569) * 86400) * 1000)
  return `${d.getUTCFullYear()}-${dois(d.getUTCMonth() + 1)}-${dois(d.getUTCDate())}T${dois(d.getUTCHours())}:${dois(d.getUTCMinutes())}:${dois(d.getUTCSeconds())}`
}
/** “AAAA-MM-DDTHH:MM:SS” → número serial do Excel. */
export function isoParaSerial(iso: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?/.exec(iso)
  if (!m) return null
  return Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] ?? 0), +(m[5] ?? 0), +(m[6] ?? 0)) / 86400000 + 25569
}
const dataISO = (v: unknown): string | null => {
  if (v == null || v === '') return null
  if (typeof v === 'number') return serialParaISO(v)
  if (v instanceof Date) return `${v.getFullYear()}-${dois(v.getMonth() + 1)}-${dois(v.getDate())}T${dois(v.getHours())}:${dois(v.getMinutes())}:${dois(v.getSeconds())}`
  const s = String(v).trim()
  const br = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/.exec(s)
  if (br) return `${br[3]}-${dois(+br[2])}-${dois(+br[1])}T${dois(+(br[4] ?? 0))}:${br[5] ?? '00'}:${br[6] ?? '00'}`
  return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.replace(' ', 'T').slice(0, 19) : null
}

/** Relatório de placas do Opslog: uma linha por placa, com empresa e unidade. */
export function parsePlacas(rows: Matriz): ResultadoPlacas {
  const vazio: ResultadoPlacas = { linhas: [], ignoradas: 0, empresas: 0, unidades: 0 }
  const h = rows.findIndex((r, i) => i < 12 && (r ?? []).some((c) => normalizar(c) === 'placa') && (r ?? []).some((c) => ['nome empresa', 'empresa'].includes(normalizar(c))))
  if (h < 0) return { ...vazio, erro: 'Cabeçalho não encontrado: o relatório de placas precisa das colunas NOME EMPRESA e PLACA (é o relatório de placas do Opslog).' }
  const col = new Map<string, number>(); (rows[h] ?? []).forEach((c, i) => { const k = normalizar(c); if (k && !col.has(k)) col.set(k, i) })
  const idx = (...nomes: string[]) => { for (const n of nomes) { const i = col.get(n); if (i != null) return i } return -1 }
  const ce = idx('nome empresa', 'empresa'); const cu = idx('nome unidade', 'unidade'); const cs = idx('status unidade'); const cuso = idx('usada para')
  const cp = idx('placa'); const cma = idx('marca'); const cmo = idx('modelo'); const ct = idx('tipo'); const ck = idx('km atual'); const cd = idx('data hora cadastro')
  const linhas: PlacaImport[] = []; let ignoradas = 0
  for (const r of rows.slice(h + 1)) {
    if (!r || r.every((c) => c == null || String(c).trim() === '')) continue
    const empresa = texto(r[ce]); const placa = texto(r[cp])?.toUpperCase()
    if (!empresa || !placa) { ignoradas++; continue }
    linhas.push({
      empresa, unidade: texto(cu >= 0 ? r[cu] : null) ?? '', status_unidade: cs >= 0 ? bool(r[cs]) : null, usada_para: texto(cuso >= 0 ? r[cuso] : null)?.toUpperCase() ?? null, placa,
      marca: texto(cma >= 0 ? r[cma] : null), modelo: texto(cmo >= 0 ? r[cmo] : null), tipo: texto(ct >= 0 ? r[ct] : null), km_atual: ck >= 0 ? numero(r[ck]) : null, cadastrado_em: cd >= 0 ? dataISO(r[cd]) : null,
    })
  }
  return { linhas, ignoradas, empresas: new Set(linhas.map((l) => l.empresa)).size, unidades: new Set(linhas.map((l) => `${l.empresa}|${l.unidade}`)).size }
}

const MES = ['JAN', 'FEV', 'MAR', 'ABR', 'MAI', 'JUN', 'JUL', 'AGO', 'SET', 'OUT', 'NOV', 'DEZ']
/** “MEDIÇÃO - CLIENTE - NOV_26.xlsx” */
export function nomeArquivoMedicao(cliente: string, competencia: string): string {
  const limpo = cliente.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim() || 'CLIENTE'
  return `MEDIÇÃO - ${limpo} - ${MES[Number(competencia.slice(5, 7)) - 1]}_${competencia.slice(2, 4)}.xlsx`
}

/** Nome de aba válido no Excel (até 31 caracteres, sem [ ] : * ? / \) e único dentro do arquivo. */
export function nomeAba(base: string, usados: Set<string>): string {
  const limpo = (base.replace(/[[\]:*?/\\]+/g, ' ').replace(/\s+/g, ' ').trim() || 'Unidade').slice(0, 31).trim()
  let nome = limpo; let n = 2
  while (usados.has(nome.toLowerCase())) { const suf = ` (${n++})`; nome = limpo.slice(0, 31 - suf.length).trim() + suf }
  usados.add(nome.toLowerCase())
  return nome
}

/** Uma aba com todas as placas (“Página1”, como o relatório) ou uma aba por unidade, na ordem em que as unidades aparecem. */
export function montarAbas(linhas: PlacaMedicao[], abaPorUnidade: boolean, nomeUnica = 'Página1'): AbaMedicao[] {
  if (!abaPorUnidade) return [{ nome: nomeAba(nomeUnica, new Set()), linhas }]
  const grupos = new Map<string, PlacaMedicao[]>()
  for (const l of linhas) { const k = l.unidade || '(sem unidade)'; if (!grupos.has(k)) grupos.set(k, []); grupos.get(k)?.push(l) }
  const usados = new Set<string>()
  return [...grupos.entries()].map(([unidade, ls]) => ({ nome: nomeAba(unidade, usados), linhas: ls }))
}

type Celula = string | number | boolean | null
export const linhaMedicao = (l: PlacaMedicao): Celula[] => {
  const km = l.km_atual == null || l.km_atual === '' ? null : Number(l.km_atual)
  return [l.empresa, l.unidade, l.status_unidade, l.usada_para, l.placa, l.marca, l.modelo, l.tipo, km != null && Number.isFinite(km) ? km : null, l.cadastrado_em ? isoParaSerial(l.cadastrado_em) : null]
}

const FORMATO_VALOR = '#,##0.00;(#,##0.00)'
const FORMATO_REAIS = '[$R$ -416]#,##0.00'
const num = (v: unknown): number => { const n = Number(v); return Number.isFinite(n) ? n : 0 }
const centavos = (n: number) => Math.round(n * 100) / 100

/** Escreve o arquivo e dispara o download. SheetJS é carregado sob demanda. O extrato (opcional) entra como última aba. */
export async function baixarMedicao(nomeArquivo: string, abas: AbaMedicao[], extrato?: { nome: string; linhas: ExtratoLinha[] }) {
  const XLSX = await import('xlsx')
  const wb = XLSX.utils.book_new()
  for (const a of abas) {
    const ws = XLSX.utils.aoa_to_sheet([[...CABECALHO_MEDICAO], ...a.linhas.map(linhaMedicao)])
    ws['!cols'] = [30, 28, 16, 14, 12, 18, 28, 24, 12, 20].map((wch) => ({ wch }))
    for (let r = 1; r <= a.linhas.length; r++) { const c = ws[XLSX.utils.encode_cell({ r, c: 9 })]; if (c && typeof c.v === 'number') c.z = FORMATO_DATA }
    XLSX.utils.book_append_sheet(wb, ws, a.nome)
  }
  if (extrato) XLSX.utils.book_append_sheet(wb, planilhaExtrato(XLSX, extrato.linhas), extrato.nome)
  XLSX.writeFile(wb, nomeArquivo, { compression: true })
}

/** Aba do extrato: uma linha por unidade e serviço, total no fim e, ao lado, o total por serviço (fórmulas SUMIF/SUM com o valor já calculado). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function planilhaExtrato(XLSX: any, linhas: ExtratoLinha[]) {
  const n = linhas.length
  const linhaDe = (l: ExtratoLinha): Celula[] => {
    const placas = l.qtd_placas == null ? null : num(l.qtd_placas)
    return [l.unidade, num(l.valor), l.servico, l.qtd_kit == null ? null : num(l.qtd_kit), placas == null ? null : placas > 0 ? placas : '-', num(l.total)]
  }
  const servicos = [...new Set(linhas.map((l) => l.servico))].sort((a, b) => a.localeCompare(b, 'pt-BR'))
  const porServico = new Map(servicos.map((s) => [s, centavos(linhas.filter((l) => l.servico === s).reduce((t, l) => t + num(l.total), 0))]))
  const total = centavos(linhas.reduce((t, l) => t + num(l.total), 0))
  const aoa: Celula[][] = [[...CABECALHO_EXTRATO], ...linhas.map(linhaDe), ['TOTAL']]
  const ws = XLSX.utils.aoa_to_sheet(aoa)
  const set = (addr: string, c: object) => { ws[addr] = c }
  // resumo por serviço ao lado (J:K)
  set('J1', { t: 's', v: 'SERVIÇO' }); set('K1', { t: 's', v: 'TOTAL' })
  servicos.forEach((s, i) => { set(`J${i + 2}`, { t: 's', v: s }); set(`K${i + 2}`, { t: 'n', v: porServico.get(s) ?? 0, f: `SUMIF(C:C,J${i + 2},F:F)`, z: FORMATO_REAIS }) })
  const fimServicos = servicos.length + 1
  set(`J${fimServicos + 1}`, { t: 's', v: 'TOTAL' }); set(`K${fimServicos + 1}`, { t: 'n', v: total, f: `SUM(K2:K${fimServicos})`, z: FORMATO_REAIS })
  // total da tabela (A:E mesclado, valor em F)
  set(`F${n + 2}`, { t: 'n', v: total, f: `SUM(F2:F${n + 1})`, z: FORMATO_VALOR })
  for (let r = 2; r <= n + 1; r++) for (const col of ['B', 'F']) { const c = ws[`${col}${r}`]; if (c && typeof c.v === 'number') c.z = FORMATO_VALOR }
  ws['!merges'] = [{ s: { r: n + 1, c: 0 }, e: { r: n + 1, c: 4 } }]
  ws['!ref'] = `A1:K${Math.max(n + 2, fimServicos + 1)}`
  ws['!cols'] = [26, 12, 36, 10, 12, 14, 4, 4, 4, 36, 16].map((wch) => ({ wch }))
  return ws
}
