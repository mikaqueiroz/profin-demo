import type { ServicoFicha } from '@/data/contratosCad'

const n = (v: unknown): number | null => { const x = typeof v === 'number' ? v : Number(v); return v == null || v === '' || !Number.isFinite(x) ? null : x }

/**
 * Valor mensal de um módulo (serviço) do contrato, sem desconto, para a concessão.
 * Com o mês calculado, vale o valor calculado. Sem unidades ainda (não há placas), vale o cadastro: valor da PRIMEIRA FAIXA nos serviços por faixa,
 * valor fixo, ou kits (valor × quantidade, sem os isentos). Serviço por placa ou por colaborador depende da quantidade: devolve null (o valor é informado à mão).
 */
export function valorMensalModulo(s: Pick<ServicoFicha, 'modo' | 'valor_calculado' | 'preco' | 'kits'>): number | null {
  if (s.valor_calculado != null && s.valor_calculado > 0) return s.valor_calculado
  const p = (s.preco ?? {}) as Record<string, unknown>
  switch (s.modo) {
    case 'VALOR FIXO': return n(p.valor_fixo)
    case 'PLACA-FAIXA': return n(p.fx1_valor)
    case 'POR KIT': { const t = s.kits.filter((k) => !k.isento).reduce((a, k) => a + k.valor * k.qtd, 0); return t > 0 ? Math.round(t * 100) / 100 : null }
    case 'SEM COBRANÇA': return 0
    default: return null
  }
}
