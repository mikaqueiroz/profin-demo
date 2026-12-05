import { Field, Input, Select } from '@/components/ui'
import type { FaixaModo } from '@/data/faturamentoCalc'
import { brl } from '@/lib/format'

export const FAIXA_MODO_ROTULO: Record<FaixaModo, string> = {
  SUBSTITUI: 'Substitui a faixa: todas as placas × valor da faixa em que cair',
  ADICIONAL: 'Placa adicional: o piso continua e só as placas acima dele são cobradas',
}

const num = (s: string | undefined) => { const t = (s ?? '').trim().replace(',', '.'); if (t === '') return null; const n = Number(t); return Number.isFinite(n) ? n : null }

/** Mesma regra do banco (fat_preco) para o exemplo na tela: FX1 é o piso fixo (ou valor por placa, se faixa1PorPlaca); as demais faixas valem por placa. */
export function valorFaixa(faixas: Array<{ n: number; qtd: number; valor: number }>, placas: number, modo: FaixaModo, faixa1PorPlaca = false): number {
  if (!faixas.length) return 0
  const fx = [...faixas].sort((a, b) => a.n - b.n)
  if (modo === 'ADICIONAL') {
    const f1 = fx.find((f) => f.n === 1)
    let total = f1 ? (faixa1PorPlaca ? Math.min(placas, f1.qtd) * f1.valor : f1.valor) : 0
    fx.forEach((f, k) => {
      if (f.n < 2) return
      const ini = k > 0 ? fx[k - 1].qtd : 0
      const fim = k === fx.length - 1 ? placas : Math.min(placas, f.qtd)
      total += Math.max(0, fim - ini) * f.valor
    })
    return Math.round(total * 100) / 100
  }
  const escolhida = fx.find((f) => f.qtd >= placas) ?? fx[fx.length - 1]
  return Math.round(((escolhida.n === 1 && !faixa1PorPlaca) ? escolhida.valor : placas * escolhida.valor) * 100) / 100
}

/**
 * Só os campos de preço do modo escolhido (o resto não entra na conta):
 * PLACA-FIXO = valor por placa · POR KIT = valor e quantidade de kits · VALOR FIXO = valor constante · PLACA-FAIXA = piso (FX1) e faixas seguintes.
 */
export function PrecoPorModo({ modo, valor, onChange, faixaModo, onFaixaModo, faixa1PorPlaca = false, onFaixa1PorPlaca, bloqueado = false, kitPorUnidade = false }: {
  modo: string; valor: (k: string) => string; onChange: (k: string, v: string) => void; faixaModo: FaixaModo; onFaixaModo: (v: FaixaModo) => void; faixa1PorPlaca?: boolean; onFaixa1PorPlaca?: (v: boolean) => void; bloqueado?: boolean; kitPorUnidade?: boolean
}) {
  const campo = (k: string, label: string, hint?: string) => <Field label={label} hint={hint}><Input inputMode="decimal" value={valor(k)} disabled={bloqueado} onChange={(e) => onChange(k, e.target.value)} /></Field>
  if (modo === 'VALOR FIXO') return <div className="grid gap-3 sm:grid-cols-4">{campo('valor_fixo', 'Valor fixo mensal (R$)', 'Constante, não depende das placas.')}</div>
  if (modo === 'COLABORADOR') return <div className="grid gap-3 sm:grid-cols-4">{campo('placa_fixo', 'Valor por colaborador (R$)', 'Multiplicado pelos colaboradores do controle de jornada do consolidado.')}</div>
  if (modo === 'PLACA-FIXO') return <div className="grid gap-3 sm:grid-cols-4">{campo('placa_fixo', 'Valor por placa (R$)', 'Multiplicado pelas placas.')}</div>
  if (modo === 'POR KIT' && kitPorUnidade) return <p className="text-[12px] text-ink-500">Os kits são do <b>contrato</b>: valor, quantidade e kits isentos ficam no botão <b>Kits</b> do serviço. Só os kits valem; as placas não entram.</p>
  if (modo === 'POR KIT') return <div className="grid gap-3 sm:grid-cols-4">{campo('kit_valor', 'Valor do kit (R$)')}{campo('kit_qtd', 'Quantidade de kits', 'Só os kits valem; as placas não entram.')}</div>
  if (modo !== 'PLACA-FAIXA') return <p className="text-[12.5px] text-ink-500">{modo ? 'Este modo não usa preço de tabela.' : 'Escolha o modo de cobrança para informar o preço.'}</p>

  const faixas = [1, 2, 3, 4, 5].map((n) => ({ n, qtd: num(valor(`fx${n}_qtd`)), valor: num(valor(`fx${n}_valor`)) })).filter((f): f is { n: number; qtd: number; valor: number } => f.qtd != null && f.valor != null)
  const piso = faixas.find((f) => f.n === 1)
  const exemplo = piso && faixas.some((f) => f.n > 1) ? piso.qtd + 1 : null
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
        {[1, 2, 3, 4, 5].map((n) => (
          <div key={n} className="space-y-2 rounded-lg border border-ink-100 p-2">
            <div className="text-[11px] font-semibold text-ink-500">FX{n}{n === 1 ? (faixa1PorPlaca ? ' (R$/placa)' : ' (piso fixo)') : ' (R$/placa)'}</div>
            {campo(`fx${n}_qtd`, 'até (placas)')}{campo(`fx${n}_valor`, n === 1 && !faixa1PorPlaca ? 'valor do piso' : 'valor por placa')}
          </div>
        ))}
      </div>
      {onFaixa1PorPlaca && (
        <Field label="Primeira faixa (FX1)">
          <Select value={faixa1PorPlaca ? 'PLACA' : 'FIXO'} disabled={bloqueado} onChange={(e) => onFaixa1PorPlaca(e.target.value === 'PLACA')}>
            <option value="FIXO">Valor fixo para até X placas (piso)</option>
            <option value="PLACA">Valor por placa (unidade) até X placas</option>
          </Select>
        </Field>
      )}
      <Field label="Modelo de cobrança da faixa">
        <Select value={faixaModo} disabled={bloqueado} onChange={(e) => onFaixaModo(e.target.value as FaixaModo)}>
          {(Object.keys(FAIXA_MODO_ROTULO) as FaixaModo[]).map((m) => <option key={m} value={m}>{FAIXA_MODO_ROTULO[m]}</option>)}
        </Select>
      </Field>
      {exemplo != null && (
        <p className="rounded-lg bg-ink-50 p-2 text-[12.5px] text-ink-600">
          Com <b>{exemplo}</b> placas: <b className={faixaModo === 'SUBSTITUI' ? 'text-brand-700' : ''}>{brl(valorFaixa(faixas, exemplo, 'SUBSTITUI', faixa1PorPlaca))}</b> se a faixa substitui · <b className={faixaModo === 'ADICIONAL' ? 'text-brand-700' : ''}>{brl(valorFaixa(faixas, exemplo, 'ADICIONAL', faixa1PorPlaca))}</b> se é adicional.
        </p>
      )}
    </div>
  )
}
