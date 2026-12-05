// Relatório semanal de churn por inadimplência: texto pronto para copiar e colar.
// Só formata o que o banco já calculou (previsão, faturamentos, vencidos); nenhuma regra é decidida aqui.
import type { ChurnRisco } from '@/data/concessoes'
import type { PipelineCliente } from '@/data/types'
import { dateBR, MESES_LONGOS } from './format'

export interface ItemRelatorio {
  razao_social: string
  id_cliente: string | null
  mrr: number
  carteira: string
  valor_vencido: number
  faturamentos: number
  qtd_vencidos: number
  observacao: string | null
  previsao_mes: string | null
}

const dinheiro = new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

export const mesPorExtenso = (iso: string, anoAtual?: number) =>
  `${MESES_LONGOS[Number(iso.slice(5, 7)) - 1].toLowerCase()}${anoAtual != null && Number(iso.slice(0, 4)) !== anoAtual ? ` de ${iso.slice(0, 4)}` : ''}`

export function saudacao(hora = new Date().getHours()) {
  return hora < 12 ? 'Bom dia' : hora < 18 ? 'Boa tarde' : 'Boa noite'
}

/** "ID 166, MRR 12.571,33, Diamond, atrasado: 38.339,59, 3 títulos faturado. 3 títulos vencidos. <observação>" */
export function linhaDoCliente(i: ItemRelatorio): string {
  const faturado = `${i.faturamentos} ${i.faturamentos === 1 ? 'título' : 'títulos'} faturado`
  const vencidos = `${i.qtd_vencidos} ${i.qtd_vencidos === 1 ? 'título vencido' : 'títulos vencidos'}`
  return [
    i.id_cliente ? `ID ${i.id_cliente}, ` : '',
    `MRR ${dinheiro.format(i.mrr)}, ${i.carteira}, atrasado: ${dinheiro.format(i.valor_vencido)}, ${faturado}. ${vencidos}.`,
    i.observacao ? ` ${i.observacao.trim()}` : '',
  ].join('')
}

const bloco = (titulo: string, itens: ItemRelatorio[]) =>
  [titulo, '', ...itens.flatMap((i) => [i.razao_social.toUpperCase(), '', linhaDoCliente(i), ''])]

export function montarRelatorio(itens: ItemRelatorio[], opts: { saudacao?: string; confirmados?: ItemRelatorio[]; anoAtual?: number } = {}): string {
  const anoAtual = opts.anoAtual ?? new Date().getFullYear()
  const porMes = new Map<string, ItemRelatorio[]>()
  for (const i of itens) {
    const k = i.previsao_mes ?? 'sem'
    porMes.set(k, [...(porMes.get(k) ?? []), i])
  }
  const meses = [...porMes.keys()].sort()
  const linhas: string[] = [`${opts.saudacao ?? saudacao()}, tudo bem?`, '', 'ATUALIZAÇÃO SEMANAL DE CHURN POR INADIMPLÊNCIA', '']
  if (meses.length === 0) linhas.push('Nenhum cliente com risco de churn por inadimplência no momento.', '')
  for (const m of meses) {
    const lista = (porMes.get(m) ?? []).sort((a, b) => b.mrr - a.mrr)
    linhas.push(...bloco(m === 'sem' ? 'Clientes com risco de churn por inadimplência:' : `Clientes com risco de churn por inadimplência em ${mesPorExtenso(m, anoAtual)}:`, lista))
  }
  if (opts.confirmados?.length) linhas.push(...bloco('Churn por inadimplência confirmado:', opts.confirmados))
  while (linhas[linhas.length - 1] === '') linhas.pop()
  return linhas.join('\n')
}

/**
 * Quem entra no relatório: clientes em risco (com a previsão de churn); em observação só se a previsão foi ajustada à mão
 * ou se pedido; churn confirmado (manual) numa lista à parte.
 */
export function selecionarParaRelatorio(
  churn: ChurnRisco[], pipeline: PipelineCliente[],
  opts: { incluirObservacao?: boolean; confirmadosDesde?: string } = {},
): { risco: ItemRelatorio[]; confirmados: ItemRelatorio[] } {
  const clientes = new Map(pipeline.map((c) => [c.cnpj, c] as const))
  const item = (r: ChurnRisco, c: PipelineCliente, obs: string | null): ItemRelatorio => ({
    razao_social: c.razao_social || c.nome, id_cliente: r.id_cliente, mrr: c.mrr, carteira: c.carteira, valor_vencido: c.valor_vencido,
    faturamentos: r.faturamentos, qtd_vencidos: c.qtd_vencidos, observacao: obs, previsao_mes: r.previsao_mes,
  })
  const risco: ItemRelatorio[] = []
  const confirmados: ItemRelatorio[] = []
  for (const r of churn) {
    const c = clientes.get(r.cnpj)
    if (!c) continue
    if (r.fase === 'risco' || (r.fase === 'observacao' && (opts.incluirObservacao || r.previsao_manual))) risco.push(item(r, c, r.observacao))
    else if (r.fase === 'confirmado' && r.confirmado_em) {
      const feito = (r.churn_data ?? r.confirmado_em).slice(0, 10)
      if (!opts.confirmadosDesde || feito >= opts.confirmadosDesde) confirmados.push(item(r, c, [`Churn confirmado em ${dateBR(feito)}.`, r.observacao ?? r.confirmacao_obs].filter(Boolean).join(' ')))
    }
  }
  return { risco, confirmados }
}
