// Planilha de vínculos: a BASE do cadastro (uma linha por unidade × serviço) com a coluna “Código contrato”.
// Só interessa o vínculo da unidade: código da empresa, código da unidade, contrato do Omie (ano/xxxxx) e status. Colunas localizadas pelo NOME do cabeçalho.
import { normalizar, type Matriz } from './omie'

export interface VinculoLinha { cod_empresa: number; cod_unidade: number; contrato: string | null; status: string | null }
export interface ResultadoVinculos { linhas: VinculoLinha[]; unidades: number; comContrato: number; semContrato: number; erro?: string }

const inteiro = (v: unknown): number | null => { const n = typeof v === 'number' ? v : Number(String(v ?? '').trim()); return Number.isFinite(n) && String(v ?? '').trim() !== '' ? Math.trunc(n) : null }
const texto = (v: unknown): string | null => { if (v == null) return null; const s = String(v).trim(); return s && s !== '-' && !s.startsWith('#') ? s : null }

export function parseVinculos(rows: Matriz): ResultadoVinculos {
  const vazio: ResultadoVinculos = { linhas: [], unidades: 0, comContrato: 0, semContrato: 0 }
  const h = rows.findIndex((r, i) => i < 12 && (r ?? []).some((c) => normalizar(c) === 'cod empresa') && (r ?? []).some((c) => normalizar(c) === 'cod unidade'))
  if (h < 0) return { ...vazio, erro: 'Cabeçalho não encontrado: a planilha precisa das colunas COD_EMPRESA, COD_UNIDADE e Código contrato (é a BASE do cadastro).' }
  const col = new Map<string, number>(); (rows[h] ?? []).forEach((c, i) => { const k = normalizar(c); if (k && !col.has(k)) col.set(k, i) })
  const ce = col.get('cod empresa') as number; const cu = col.get('cod unidade') as number
  const cc = col.get('codigo contrato') ?? col.get('contrato omie') ?? col.get('contrato') ?? -1
  const cs = col.get('status') ?? -1
  if (cc < 0) return { ...vazio, erro: 'Coluna “Código contrato” não encontrada na planilha.' }
  const vistos = new Set<string>(); const linhas: VinculoLinha[] = []
  for (const r of rows.slice(h + 1)) {
    const e = inteiro(r?.[ce]); const u = inteiro(r?.[cu])
    if (e == null || u == null) continue
    const contrato = texto(r?.[cc]); const status = texto(r?.[cs])?.toUpperCase() ?? null
    const k = `${e}|${u}|${contrato ?? ''}|${status ?? ''}`
    if (vistos.has(k)) continue
    vistos.add(k); linhas.push({ cod_empresa: e, cod_unidade: u, contrato, status })
  }
  const porUnidade = new Map<string, boolean>()
  for (const l of linhas) { const k = `${l.cod_empresa}|${l.cod_unidade}`; porUnidade.set(k, (porUnidade.get(k) ?? false) || !!l.contrato) }
  const comContrato = [...porUnidade.values()].filter(Boolean).length
  return { linhas, unidades: porUnidade.size, comContrato, semContrato: porUnidade.size - comContrato }
}
