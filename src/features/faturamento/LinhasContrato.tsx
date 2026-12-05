import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Pencil } from 'lucide-react'
import { definirAjusteServico, useAjustesServico } from '@/data/validacaoContrato'
import { definirAjuste, useFatLinhas, type AlteracaoLinha, type FatItem, type FatLinha } from '@/data/faturamentoCalc'
import { Badge, Spinner } from '@/components/ui'
import { recalcular } from '@/data/faturamentoCalc'
import { useToast } from '@/components/Toast'
import { brl, cn } from '@/lib/format'
import { invalidarFaturamento } from '@/data/invalidar'

export const ALT: Record<AlteracaoLinha, { rotulo: string; tom: 'ok' | 'warn' | 'danger' | 'brand' | 'neutral' }> = {
  faixa: { rotulo: 'Mudou de faixa', tom: 'warn' }, valor: { rotulo: 'Valor mudou', tom: 'brand' }, novo: { rotulo: 'Item novo', tom: 'ok' }, removido: { rotulo: 'Deixou de cobrar', tom: 'danger' },
}

/** Linhas (unidade × serviço) do contrato: o que mudou, como foi calculado e o valor manual do ciclo. */
/** Valor manual de cada serviço do contrato de Validação no mês (todas as unidades dele juntas). O valor geral do contrato fica no cartão e vale por cima. */
function ValoresServico({ competencia, contrato, servicos, referencias, podeEditar, valorGeral }: { competencia: string; contrato: string; servicos: Array<{ codigo: string; nome: string | null }>; referencias: Map<string, number>; podeEditar: boolean; valorGeral: number | null }) {
  const ajustes = useAjustesServico(competencia, contrato)
  const qc = useQueryClient()
  const toast = useToast()
  const [txt, setTxt] = useState<Record<string, string>>({})
  const atual = (c: string) => (ajustes.data ?? []).find((a) => a.codigo_produto === c)?.valor
  const fmt = (n: number | undefined) => (n == null ? '' : String(n).replace('.', ','))
  const salva = useMutation({
    mutationFn: async (v: { codigo: string; valor: number | null }) => { await definirAjusteServico(competencia, contrato, v.codigo, v.valor); await recalcular(competencia) },
    onSuccess: async (_x, v) => { setTxt((x) => { const n = { ...x }; delete n[v.codigo]; return n }); await invalidarFaturamento(qc); toast(v.valor == null ? 'Valor do serviço removido' : 'Valor do serviço salvo') },
    onError: (e) => toast(e instanceof Error ? e.message : 'Não foi possível salvar', 'error'),
  })
  const guardar = (codigo: string) => {
    const t = txt[codigo]; if (t === undefined) return
    const limpo = t.trim().replace(',', '.'); const n = limpo === '' ? null : Number(limpo)
    if (n != null && (!Number.isFinite(n) || n < 0)) { toast('Informe um valor válido.', 'error'); return }
    if (n !== (atual(codigo) ?? null)) salva.mutate({ codigo, valor: n })
  }
  if (!servicos.length) return null
  return (
    <div className="mb-3 space-y-1.5 rounded-lg border border-brand-200 bg-brand-25 p-2.5">
      <p className="text-[11px] font-semibold uppercase tracking-wide text-ink-500">Valor de cada serviço no mês{valorGeral != null ? ` · o valor geral de ${brl(valorGeral)} vale por cima` : ''}</p>
      {servicos.map((s) => (
        <label key={s.codigo} className="grid items-center gap-2 text-[12.5px] sm:grid-cols-[1fr_9rem_8rem]">
          <span><b>{s.codigo}</b> <span className="text-ink-500">{s.nome}</span></span>
          <span className="text-right text-[11.5px] text-ink-500">referência {brl(referencias.get(s.codigo) ?? 0)}</span>
          <input value={txt[s.codigo] ?? fmt(atual(s.codigo))} inputMode="decimal" disabled={!podeEditar} placeholder="valor do serviço" aria-label={`Valor do serviço ${s.codigo} no mês`}
            onChange={(e) => setTxt((x) => ({ ...x, [s.codigo]: e.target.value }))} onBlur={() => guardar(s.codigo)}
            className={cn('h-8 rounded-md border bg-white px-2 text-right tabular', atual(s.codigo) == null && valorGeral == null ? 'border-orange-400' : 'border-ink-200')} />
        </label>
      ))}
    </div>
  )
}

export function LinhasContrato({ competencia, contrato, podeEditar, itemPorId, onEditar, validacao = false, valorGeral = null }: { competencia: string; contrato: string; podeEditar: boolean; itemPorId: Map<number, FatItem>; onEditar: (i: FatItem) => void; validacao?: boolean; valorGeral?: number | null }) {
  const linhas = useFatLinhas(competencia, contrato)
  const [todas, setTodas] = useState(false)
  const qc = useQueryClient()
  const toast = useToast()
  const salvar = useMutation({
    mutationFn: (v: { itemId: number; valor: number | null; motivo: string | null }) => definirAjuste(competencia, v.itemId, v.valor, v.motivo),
    onSuccess: () => void invalidarFaturamento(qc),
    onError: (e) => toast(e instanceof Error ? e.message : 'Não foi possível salvar', 'error'),
  })
  if (linhas.isLoading) return <Spinner />
  const L = linhas.data ?? []
  const vistas = todas ? L : L.filter((l) => l.alteracao || l.pendente_manual || (l.cobra && l.tipo_valor === 'manual'))
  const resto = L.filter((l) => l.cobra).length
  const servicosManuais = validacao ? [...new Map(L.filter((l) => l.codigo_produto && (l.tipo_valor === 'manual' || l.cobra)).map((l) => [l.codigo_produto as string, { codigo: l.codigo_produto as string, nome: l.produto }])).values()] : []
  const referencias = new Map<string, number>(); for (const l of L) if (l.codigo_produto && l.cobra) referencias.set(l.codigo_produto, (referencias.get(l.codigo_produto) ?? 0) + Number(l.valor_calc ?? 0))
  return (
    <div>
      {validacao && <ValoresServico competencia={competencia} contrato={contrato} servicos={servicosManuais} referencias={referencias} podeEditar={podeEditar} valorGeral={valorGeral} />}
      {valorGeral != null && <p className="mb-2 rounded-md bg-emerald-50 p-2 text-[12.5px] text-emerald-900">Este contrato tem o <b>valor geral</b> de {brl(valorGeral)} no mês: ele vale como o valor do contrato inteiro e cobre as linhas manuais abaixo.</p>}
      <div className="mb-2 flex flex-wrap items-center gap-3 text-[12px] text-ink-600">
        <span>{vistas.length} linha(s) {todas ? 'do contrato' : 'com alteração ou valor manual'} · {resto} cobrando no total</span>
        <button type="button" className="font-medium text-brand-700 hover:underline" onClick={() => setTodas((v) => !v)}>{todas ? 'Mostrar só as alterações' : 'Mostrar todas as linhas do contrato'}</button>
      </div>
      {!vistas.length ? <p className="text-[12.5px] text-ink-500">Nenhuma linha com mudança de uso neste contrato: a diferença vem de preço, aditivo ou desconto (compare com o valor do contrato no Omie).</p> : (
        <table className="w-full text-[12.5px]">
          <thead><tr className="text-left text-[11px] uppercase tracking-wide text-ink-500">
            <th className="py-1 pr-2">Unidade</th><th className="pr-2">Serviço</th><th className="pr-2">Modo</th><th className="pr-2 text-right">Placas</th><th className="pr-2">Faixa</th><th className="pr-2 text-right">Anterior</th><th className="pr-2 text-right">Novo</th><th className="pr-2">Alteração</th><th>Como calculou</th><th />
          </tr></thead>
          <tbody>
            {vistas.map((l) => <Linha key={l.item_id} l={l} valorGeral={valorGeral} podeEditar={podeEditar} item={itemPorId.get(l.item_id)} onEditar={onEditar} onSalvar={(valor, motivo) => salvar.mutate({ itemId: l.item_id, valor, motivo })} porServico={validacao} />)}
          </tbody>
        </table>
      )}
    </div>
  )
}

function Linha({ l, podeEditar, item, onEditar, onSalvar, valorGeral, porServico = false }: { l: FatLinha; podeEditar: boolean; item?: FatItem; onEditar: (i: FatItem) => void; onSalvar: (valor: number | null, motivo: string | null) => void; valorGeral: number | null; porServico?: boolean }) {
  const [valor, setValor] = useState(l.ajuste_valor == null ? '' : String(l.ajuste_valor))
  const [motivo, setMotivo] = useState(l.ajuste_motivo ?? '')
  const manual = l.tipo_valor === 'manual' && l.cobra
  const guardar = () => { const n = valor.trim() === '' ? null : Number(valor.replace(',', '.')); if (n != null && !Number.isFinite(n)) return; if (n !== l.ajuste_valor || (motivo.trim() || null) !== (l.ajuste_motivo ?? null)) onSalvar(n, motivo.trim() || null) }
  return (
    <tr className={cn('border-t border-ink-100 align-top', !l.cobra && 'text-ink-400')}>
      <td className="py-1.5 pr-2">{l.unidade}<span className="block text-[11px] text-ink-400">{l.status}</span></td>
      <td className="pr-2">{l.codigo_produto}<span className="block text-[11px] text-ink-400">{l.produto}</span></td>
      <td className="pr-2">{l.modo}</td>
      <td className={cn('tabular pr-2 text-right', l.placas_mudou && l.placas_ant != null && 'font-semibold')}>{l.placas_ant != null && l.placas_ant !== l.placas ? <>{l.placas_ant} → </> : null}{l.placas ?? <span className="text-orange-700" title="Sem uso no consolidado">—</span>}</td>
      <td className="pr-2">{l.faixa_ant && l.faixa_ant !== l.faixa ? <>{l.faixa_ant} → </> : null}{l.faixa ?? '—'}</td>
      <td className="tabular pr-2 text-right">{l.valor_ant == null ? '—' : brl(l.valor_ant)}</td>
      <td className="tabular pr-2 text-right font-semibold">
        {manual && porServico ? (
          <span className="text-[11.5px] font-normal text-ink-500">ref. {brl(l.valor_calc)}<span className="block">valor no serviço</span></span>
        ) : manual ? (
          <div className="flex flex-col items-end gap-1">
            <span className="text-[11px] font-normal text-ink-500">ref. {brl(l.valor_calc)}</span>
            <input value={valor} inputMode="decimal" disabled={!podeEditar} aria-label="Valor manual do ciclo" placeholder="valor manual" onChange={(e) => setValor(e.target.value)} onBlur={guardar} className={cn('h-7 w-28 rounded-md border bg-white px-1.5 text-right text-[12.5px]', l.pendente_manual ? 'border-orange-400' : 'border-ink-200')} />
            <input value={motivo} disabled={!podeEditar} aria-label="Motivo do valor manual" placeholder="motivo" onChange={(e) => setMotivo(e.target.value)} onBlur={guardar} className="h-7 w-28 rounded-md border border-ink-200 bg-white px-1.5 text-[12px]" />
          </div>
        ) : l.valor_final == null ? '—' : brl(l.valor_final)}
      </td>
      <td className="pr-2">{l.alteracao ? <Badge tone={ALT[l.alteracao].tom}>{ALT[l.alteracao].rotulo}</Badge> : manual && l.pendente_manual && valorGeral == null ? <Badge tone="warn">{porServico ? 'Sem valor do serviço' : 'Valor manual pendente'}</Badge> : manual && l.pendente_manual ? <Badge tone="ok">Coberto pelo valor geral</Badge> : null}</td>
      <td className="max-w-xs pr-2 text-ink-600">{l.memoria}</td>
      <td className="text-right">{podeEditar && item && <button type="button" title="Corrigir o cadastro deste item" aria-label="Corrigir o cadastro deste item" onClick={() => onEditar(item)} className="rounded p-1 text-brand-700 hover:bg-brand-100"><Pencil className="size-3.5" /></button>}</td>
    </tr>
  )
}
