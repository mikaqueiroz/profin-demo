import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Download } from 'lucide-react'
import { atualizarItem, recalcular, useFatItens, useFatModos, type FatModoAvaliado } from '@/data/faturamentoCalc'
import { ItemEditor } from './ItemEditor'
import { Badge, Button, Card, Spinner } from '@/components/ui'
import { useToast } from '@/components/Toast'
import { cn, int } from '@/lib/format'
import { aba, exportarXlsxAbas } from '@/lib/exportXlsx'
import { invalidarFaturamento } from '@/data/invalidar'

/**
 * Vale SÓ o modo de cobrança selecionado: os valores preenchidos nos outros campos do item são ignorados no cálculo.
 * A revisão lista o item cujo modo NÃO tem o próprio preço preenchido (ele não cobra até a pessoa preencher o preço do modo ou trocar o modo).
 * O modo nunca é trocado sozinho pelo valor que está preenchido; a dica só mostra o modo que bateria com o que existe.
 */
export function RevisaoModos({ competencia, podeEditar }: { competencia: string; podeEditar: boolean }) {
  const qc = useQueryClient()
  const toast = useToast()
  const modos = useFatModos()
  const itens = useFatItens()
  const [aberto, setAberto] = useState<number | null>(null)
  const [limite, setLimite] = useState(50)
  const lista = modos.data ?? []
  const itemAberto = aberto == null ? null : (itens.data ?? []).find((i) => i.id === aberto) ?? null
  const idx = aberto == null ? -1 : lista.findIndex((x) => x.item_id === aberto)
  const avaliado: FatModoAvaliado | undefined = idx >= 0 ? lista[idx] : undefined
  const proximoId = idx >= 0 ? lista[idx + 1]?.item_id ?? null : null
  const aceita = useMutation({
    mutationFn: async (x: FatModoAvaliado) => { await atualizarItem(x.item_id, { modo: x.modo_proposto } as never); await recalcular(competencia) },
    onSuccess: async () => { await invalidarFaturamento(qc); toast('Modo ajustado e faturamento recalculado') },
    onError: (e) => toast(e instanceof Error ? e.message : 'Não foi possível ajustar', 'error'),
  })
  return (
    <Card className="mb-4 p-4">
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1">
          <h3 className="text-[14px] font-semibold">Revisão dos modos de cobrança</h3>
          <p className="mt-0.5 text-[12.5px] text-ink-600">Vale <b>só o modo selecionado</b> no item: faixas, valor por placa ou valor fixo preenchidos em outro modo são ignorados no cálculo. Aqui ficam os itens cujo <b>modo não tem o próprio preço</b> preenchido: eles não cobram até você preencher o preço do modo ou trocar o modo. O modo nunca muda sozinho.</p>
        </div>
        <Button size="sm" disabled={!lista.length} onClick={() => void exportarXlsxAbas('profin-revisao-modos', [aba('Modos de cobrança', lista, [
          { titulo: 'Contrato', valor: (x) => x.contrato }, { titulo: 'Empresa', valor: (x) => x.empresa, largura: 30 }, { titulo: 'Unidade', valor: (x) => x.unidade, largura: 26 },
          { titulo: 'Serviço', valor: (x) => x.codigo_produto }, { titulo: 'Produto', valor: (x) => x.produto, largura: 30 }, { titulo: 'Modo atual', valor: (x) => x.modo_atual },
          { titulo: 'Dica de modo', valor: (x) => x.modo_proposto }, { titulo: 'Motivo', valor: (x) => x.motivo, largura: 70 },
        ])])}><Download className="size-4" aria-hidden />Exportar lista</Button>
      </div>
      {modos.isLoading ? <Spinner /> : !lista.length ? <p className="mt-3 text-[13px] text-ink-500">Todos os itens têm o preço do modo selecionado.</p> : (
        <div className="mt-3 space-y-3">
          <div className="flex flex-wrap items-center gap-2 text-[12.5px]">
            <Badge tone="warn">{int(lista.length)} para revisar</Badge><span className="text-ink-600">modo sem o próprio preço · {int(lista.filter((x) => x.modo_proposto).length)} com dica de modo</span>
          </div>
          <div className="max-h-80 overflow-auto rounded-lg border border-ink-100">
            <table className="w-full text-[12.5px]">
              <thead className="sticky top-0 bg-brand-25"><tr className="text-left text-[11px] uppercase tracking-wide text-ink-500"><th className="p-2">Contrato</th><th className="p-2">Unidade</th><th className="p-2">Serviço</th><th className="p-2">Modo atual</th><th className="p-2">Dica</th><th className="p-2">Motivo</th><th className="p-2" aria-label="Ação" /></tr></thead>
              <tbody>{lista.slice(0, limite).map((x) => (
                <tr key={x.item_id} onClick={() => podeEditar && setAberto(x.item_id)} className={cn('border-t border-ink-100', podeEditar && 'cursor-pointer hover:bg-brand-25')} title={podeEditar ? 'Abrir o item para corrigir' : undefined}>
                  <td className="p-2 tabular">{x.contrato ?? '—'}</td><td className="p-2">{x.unidade ?? '—'}</td><td className="p-2">{x.codigo_produto ?? '—'}</td>
                  <td className="p-2">{x.modo_atual ?? '—'}</td><td className={cn('p-2 font-medium', x.modo_proposto ? 'text-brand-700' : 'text-ink-400')}>{x.modo_proposto ?? '—'}</td>
                  <td className="p-2 text-ink-600">{x.motivo}</td>
                  <td className="whitespace-nowrap p-2 text-right" onClick={(e) => e.stopPropagation()}>
                    {podeEditar && x.modo_proposto && <Button size="sm" className="mr-1.5" loading={aceita.isPending && aceita.variables?.item_id === x.item_id} onClick={() => aceita.mutate(x)} title={`Muda o modo deste item para ${x.modo_proposto} e recalcula`}>Trocar para {x.modo_proposto}</Button>}
                    {podeEditar && <Button size="sm" variant="primary" onClick={() => setAberto(x.item_id)}>Revisar</Button>}
                  </td>
                </tr>))}</tbody>
            </table>
            {lista.length > limite && <div className="p-2 text-center"><Button size="sm" onClick={() => setLimite((l) => l + 200)}>Mostrar mais ({int(lista.length - limite)} restantes)</Button></div>}
          </div>
        </div>
      )}
      <ItemEditor item={itemAberto} competencia={competencia} onClose={() => setAberto(null)}
        revisao={itemAberto && avaliado ? { modo: avaliado.modo_proposto, motivo: avaliado.motivo, categoria: 'revisar', posicao: `${idx + 1} de ${lista.length}`, temProximo: proximoId != null, onProximo: () => setAberto(proximoId) } : undefined} />
    </Card>
  )
}
