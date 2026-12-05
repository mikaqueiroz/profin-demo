const brlFmt = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' })
const brlCompactFmt = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL', notation: 'compact', maximumFractionDigits: 1 })
const intFmt = new Intl.NumberFormat('pt-BR')

export const brl = (v: number | null | undefined) => brlFmt.format(Number(v ?? 0))
export const brlCompact = (v: number | null | undefined) => brlCompactFmt.format(Number(v ?? 0))
export const int = (v: number | null | undefined) => intFmt.format(Number(v ?? 0))
export const pct = (v: number | null | undefined, digits = 1) =>
  v == null ? '—' : `${(Number(v) * 100).toFixed(digits).replace('.', ',')}%`

/** 'YYYY-MM-DD' (ou ISO) → 'DD/MM/YYYY' sem passar por Date (evita deslocamento de fuso). */
export function dateBR(iso: string | null | undefined): string {
  if (!iso) return '—'
  const [y, m, d] = iso.slice(0, 10).split('-')
  return `${d}/${m}/${y}`
}

export function dateShort(iso: string | null | undefined): string {
  if (!iso) return '—'
  const [, m, d] = iso.slice(0, 10).split('-')
  return `${d}/${m}`
}

export const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez']
export const MESES_LONGOS = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro']

export function competenciaLabel(iso: string): string {
  const [y, m] = iso.split('-')
  return `${MESES_LONGOS[Number(m) - 1]} de ${y}`
}

export function monthShort(iso: string): string {
  const [y, m] = iso.split('-')
  return `${MESES[Number(m) - 1]}/${y.slice(2)}`
}

/** Hoje (data local do navegador) como 'YYYY-MM-DD'. */
export function todayISO(): string {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

export function addDaysISO(iso: string, days: number): string {
  const [y, m, d] = iso.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d + days))
  return dt.toISOString().slice(0, 10)
}

export function addMonthsISO(iso: string, months: number): string {
  const [y, m] = iso.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1 + months, 1))
  return dt.toISOString().slice(0, 10)
}

export function formatCnpj(v: string): string {
  const d = v.replace(/\D/g, '')
  if (d.length === 14) return d.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5')
  if (d.length === 11) return d.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, '$1.$2.$3-$4')
  return v
}

/** "há 3 dias", "hoje", "ontem" a partir de um timestamp ISO. */
export function relativeDays(diasSemContato: number | null | undefined): string {
  if (diasSemContato == null) return 'sem contato'
  if (diasSemContato <= 0) return 'hoje'
  if (diasSemContato === 1) return 'ontem'
  return `há ${diasSemContato} dias`
}

export const cn = (...parts: Array<string | false | null | undefined>) => parts.filter(Boolean).join(' ')
