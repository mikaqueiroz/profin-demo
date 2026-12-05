import { Trash2 } from 'lucide-react'
import type { FaixaModo } from '@/data/faturamentoCalc'
import type { ServicoFicha } from '@/data/contratosCad'
import { Button, Field, Input, Select } from '@/components/ui'
import { PrecoPorModo } from '@/features/faturamento/PrecoPorModo'
import { CampoServico, useCatalogoServicos } from '@/features/faturamento/CampoServico'
import { LinhasKit, type LinhaKit } from '@/features/faturamento/KitsContrato'

export const MODOS_SERVICO = ['PLACA-FAIXA', 'PLACA-FIXO', 'VALOR FIXO', 'POR KIT', 'COLABORADOR', 'SEM COBRANÇA'] as const
const NUM = ['valor_fixo', 'placa_fixo', 'fx1_qtd', 'fx1_valor', 'fx2_qtd', 'fx2_valor', 'fx3_qtd', 'fx3_valor', 'fx4_qtd', 'fx4_valor', 'fx5_qtd', 'fx5_valor'] as const

/** Um serviço do contrato com o valor de cobrança (ainda sem unidades). */
export interface ServicoForm { codigo: string; produto: string; modo: string; v: Record<string, string>; faixaModo: FaixaModo; faixa1: boolean; porUnidade: boolean; fixoPorUnidade: boolean; inicio: string; kits: LinhaKit[] }
export const servicoVazio = (): ServicoForm => ({ codigo: '', produto: '', modo: 'PLACA-FAIXA', v: {}, faixaModo: 'SUBSTITUI', faixa1: false, porUnidade: false, fixoPorUnidade: false, inicio: '', kits: [{ valor: '', qtd: '1', isento: false, observacao: '' }] })

/** Abre o serviço já cadastrado no formulário, para corrigir (os kits se corrigem na tela dos kits do contrato). */
export function formDoServico(s: ServicoFicha): ServicoForm {
  const p = (s.preco ?? {}) as Record<string, unknown>
  const v: Record<string, string> = {}
  for (const k of NUM) { const x = p[k]; if (x != null && x !== '') v[k] = String(x) }
  const kits = s.modo === 'POR KIT' && s.kits.length ? s.kits.map((k) => ({ valor: String(k.valor), qtd: String(k.qtd), isento: k.isento, observacao: '' })) : servicoVazio().kits
  return { ...servicoVazio(), inicio: typeof p.inicio_cobranca === 'string' ? p.inicio_cobranca.slice(0, 7) : '', codigo: s.codigo_produto ?? '', produto: s.produto ?? '', modo: s.modo ?? 'PLACA-FAIXA', v, faixaModo: p.faixa_modo === 'ADICIONAL' ? 'ADICIONAL' : 'SUBSTITUI', faixa1: p.faixa1_por_placa === true, porUnidade: p.faixa_por_unidade === true, kits }
}

const num = (s: string | undefined) => { const t = (s ?? '').trim().replace(',', '.'); if (t === '') return null; const n = Number(t); return Number.isFinite(n) ? n : null }

/** O que falta para o serviço poder ser gravado (a mesma exigência do banco). */
export function erroServico(s: ServicoForm, exigirInicio = false): string | null {
  const cod = s.codigo.trim()
  if (!cod && s.modo !== 'SEM COBRANÇA') return 'Informe o serviço (código SRV).'
  if (exigirInicio && s.modo !== 'SEM COBRANÇA' && s.modo !== 'POR KIT' && !s.inicio) return `Informe o mês do primeiro faturamento do serviço ${cod}.`
  if (s.modo === 'VALOR FIXO' && !((num(s.v.valor_fixo) ?? 0) > 0)) return `Informe o valor fixo do serviço ${cod}.`
  if (s.modo === 'PLACA-FIXO' && !((num(s.v.placa_fixo) ?? 0) > 0)) return `Informe o valor por placa do serviço ${cod}.`
  if (s.modo === 'PLACA-FAIXA' && (num(s.v.fx1_qtd) == null || num(s.v.fx1_valor) == null)) return `Informe as faixas (até quantas placas e valor) do serviço ${cod}.`
  if (s.modo === 'POR KIT' && (!s.kits.length || s.kits.some((l) => !((num(l.qtd) ?? 0) > 0) || !((num(l.valor) ?? 0) > 0)))) return `Informe o valor e a quantidade de kits do serviço ${cod}.`
  return null
}

export function payloadServico(s: ServicoForm): Record<string, unknown> {
  const base: Record<string, unknown> = { codigo_produto: s.codigo.trim().toUpperCase() || null, produto: s.produto.trim() || null, modo: s.modo }
  if (s.modo === 'POR KIT') return { ...base, kits: s.kits.map((l) => ({ id: l.id ?? null, valor: num(l.valor), qtd: num(l.qtd), isento: l.isento, observacao: l.observacao.trim() || null })) }
  const precos = Object.fromEntries(NUM.map((k) => [k, num(s.v[k])]))
  return { ...base, ...precos, faixa_modo: s.faixaModo, faixa1_por_placa: s.faixa1, faixa_por_unidade: s.porUnidade, valor_fixo_por_unidade: s.fixoPorUnidade, inicio_cobranca: s.inicio ? `${s.inicio}-01` : null }
}

/** Editor de um serviço do contrato: código/nome ligados, modo e o preço do modo (ou as linhas de kit). */
export function ServicoContratoForm({ s, onChange, onRemover, titulo, bloqueado, codigoFixo, exigirInicio = false }: { s: ServicoForm; onChange: (s: ServicoForm) => void; onRemover?: () => void; titulo?: string; bloqueado?: boolean; codigoFixo?: boolean; exigirInicio?: boolean }) {
  const catalogo = useCatalogoServicos()
  const set = (p: Partial<ServicoForm>) => onChange({ ...s, ...p })
  return (
    <div className="space-y-3 rounded-xl border border-ink-100 bg-white p-4">
      <div className="flex items-center justify-between"><h4 className="text-[12px] font-semibold uppercase tracking-wide text-ink-500">{titulo ?? 'Serviço'}</h4>{onRemover && <Button size="sm" variant="ghost" onClick={onRemover} aria-label="Remover este serviço"><Trash2 className="size-3.5" aria-hidden />Remover</Button>}</div>
      <div className="grid gap-3 sm:grid-cols-3">
        <CampoServico codigo={s.codigo} nome={s.produto} catalogo={catalogo} disabled={bloqueado || codigoFixo} onChange={(c, n) => set({ codigo: c, produto: n })} />
        <Field label="Modo de cobrança"><Select value={s.modo} disabled={bloqueado} onChange={(e) => set({ modo: e.target.value })}>{MODOS_SERVICO.map((m) => <option key={m}>{m}</option>)}</Select></Field>
        {s.modo !== 'POR KIT' && <Field label={exigirInicio && s.modo !== 'SEM COBRANÇA' ? 'Primeiro faturamento *' : 'Primeiro faturamento'} hint="Mês em que este serviço começa a ser faturado (aditivo: o mês combinado)"><Input type="month" value={s.inicio} disabled={bloqueado} onChange={(e) => set({ inicio: e.target.value })} /></Field>}
      </div>
      {s.modo === 'POR KIT'
        ? <LinhasKit linhas={s.kits} onChange={(kits) => set({ kits })} disabled={bloqueado} />
        : s.modo === 'COLABORADOR' || s.modo === 'SEM COBRANÇA'
          ? <p className="text-[12.5px] text-ink-500">{s.modo === 'COLABORADOR' ? 'O valor deste serviço é informado manualmente a cada ciclo.' : 'Este serviço não é cobrado.'}</p>
          : <PrecoPorModo modo={s.modo} valor={(k) => s.v[k] ?? ''} onChange={(k, val) => set({ v: { ...s.v, [k]: val } })} faixaModo={s.faixaModo} onFaixaModo={(m) => set({ faixaModo: m })} faixa1PorPlaca={s.faixa1} onFaixa1PorPlaca={(b) => set({ faixa1: b })} bloqueado={bloqueado} />}
      {s.modo === 'VALOR FIXO' && (
        <label className="flex items-start gap-2 text-[12.5px]"><input type="checkbox" className="mt-0.5 size-4 accent-brand-600" checked={s.fixoPorUnidade} disabled={bloqueado} onChange={(e) => set({ fixoPorUnidade: e.target.checked })} />
          <span><b>Padrão:</b> o valor fixo é cobrado <b>uma vez no contrato</b>. Marque para cobrar o valor <b>em cada unidade</b> (ex.: 4 unidades × o valor).</span></label>
      )}
      {s.modo === 'PLACA-FAIXA' && (
        <label className="flex items-start gap-2 text-[12.5px]"><input type="checkbox" className="mt-0.5 size-4 accent-brand-600" checked={s.porUnidade} disabled={bloqueado} onChange={(e) => set({ porUnidade: e.target.checked })} />
          <span><b>Regra:</b> as placas das unidades são somadas e a faixa vale para o total. <b>Exceção:</b> marque para cada unidade pagar a própria faixa.</span></label>
      )}
    </div>
  )
}
