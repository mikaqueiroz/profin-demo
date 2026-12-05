import { useMemo, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Download } from 'lucide-react'
import { atualizarItem, recalcular, revisarExcecao, useFatExcecoes, useFatItens, type FatExcecao } from '@/data/faturamentoCalc'
import { ItemEditor } from './ItemEditor'
import { Badge, Button, Card, Select, Spinner } from '@/components/ui'
import { useToast } from '@/components/Toast'
import { cn, int } from '@/lib/format'
import { aba, exportarXlsxAbas } from '@/lib/exportXlsx'
import { invalidarFaturamento } from '@/data/invalidar'
import { confirmar, perguntar } from '@/components/Dialogo'

const TIPOS = {
  uso_sem_cobranca: { rotulo: 'Operando sem cobrança', dica: 'A unidade tem placas, mas o item está inativo. Reativar se voltou a operar, ou manter e justificar.' },
} as const
type Tipo = keyof typeof TIPOS
const ehTipo = (t: string): t is Tipo => t in TIPOS

/** Os alertas de situação do passo “Situação das unidades × Opslog”, com a ação de corrigir cada um (status do item, abrir o item, justificar/ignorar), um a um ou em massa. */
export function AlertasSituacao({ competencia, podeEditar }: { competencia: string; podeEditar: boolean }) {
  const qc = useQueryClient()
  const toast = useToast()
  const exc = useFatExcecoes(competencia)
  const itens = useFatItens()
  const [tipo, setTipo] = useState<'' | Tipo>('')
  const [mostrarRevisados, setMostrarRevisados] = useState(false)
  const [sel, setSel] = useState<Set<string>>(new Set())
  const [aberto, setAberto] = useState<number | null>(null)
  const [limite, setLimite] = useState(100)
  const todas = useMemo(() => (exc.data ?? []).filter((x) => x.severidade === 'alerta' && ehTipo(x.tipo)), [exc.data])
  const lista = useMemo(() => todas.filter((x) => (mostrarRevisados || !x.revisada) && (!tipo || x.tipo === tipo)), [todas, tipo, mostrarRevisados])
  const pendentes = todas.filter((x) => !x.revisada)
  const contagem = (t: Tipo) => pendentes.filter((x) => x.tipo === t).length
  const itemAberto = aberto == null ? null : (itens.data ?? []).find((i) => i.id === aberto) ?? null
  const marcadas = lista.filter((x) => sel.has(x.chave))
  const alterna = (k: string) => setSel((s) => { const n = new Set(s); if (n.has(k)) n.delete(k); else n.add(k); return n })
  const todasMarcadas = lista.length > 0 && lista.every((x) => sel.has(x.chave))
  const refaz = async () => { await invalidarFaturamento(qc); await qc.refetchQueries({ queryKey: ['fat', 'excecoes'], type: 'active' }) }

  const status = useMutation({
    mutationFn: async ({ alvo, novo }: { alvo: FatExcecao[]; novo: 'ATIVO' | 'INATIVO' }) => {
      for (const x of alvo) if (x.item_id != null) await atualizarItem(x.item_id, { status: novo } as never)
      await recalcular(competencia)
      return alvo.length
    },
    onSuccess: async (n, v) => { await refaz(); setSel(new Set()); toast(`${int(n)} item(ns) em ${v.novo}: faturamento recalculado`) },
    onError: async (e) => { await refaz(); toast(e instanceof Error ? e.message : 'Não foi possível alterar o status', 'error') },   // parte dos itens pode ter sido alterada antes do erro: a lista é refeita
  })
  const revisa = useMutation({
    mutationFn: async ({ alvo, como, nota }: { alvo: FatExcecao[]; como: 'revisado' | 'ignorado' | null; nota: string | null }) => { for (const x of alvo) await revisarExcecao(competencia, x.chave, como, nota); return alvo.length },
    onSuccess: async (n, v) => { await refaz(); setSel(new Set()); toast(v.como ? `${int(n)} alerta(s) ${v.como === 'revisado' ? 'justificado(s)' : 'ignorado(s)'}` : `${int(n)} alerta(s) reaberto(s)`) },
    onError: async (e) => { await refaz(); toast(e instanceof Error ? e.message : 'Não foi possível salvar', 'error') },
  })
  const justificar = async (alvo: FatExcecao[], como: 'revisado' | 'ignorado') => {
    const nota = await perguntar(como === 'revisado' ? 'Justificativa (obrigatória):' : 'Por que ignorar? (opcional)', { titulo: como === 'revisado' ? 'Marcar como revisado' : 'Ignorar alerta', obrigatorio: como === 'revisado' })
    if (nota === null) return
    if (como === 'revisado' && !nota.trim()) { toast('Informe a justificativa.', 'error'); return }
    revisa.mutate({ alvo, como, nota: nota.trim() || null })
  }
  const ocupado = status.isPending || revisa.isPending

  return (
    <Card className="mb-4 p-4">
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1">
          <h3 className="text-[14px] font-semibold">Alertas de situação das unidades</h3>
          <p className="mt-0.5 text-[12.5px] text-ink-600">É exatamente o que o passo “Situação das unidades × Opslog” conta. Unidade ativa que não veio no consolidado só está sem placas (não é alerta) e unidade POC, teste interno ou apoio não é cobrada e também não entra aqui.</p>
        </div>
        <Button size="sm" disabled={!todas.length} onClick={() => void exportarXlsxAbas('profin-alertas-situacao', [aba('Alertas de situação', todas, [
          { titulo: 'Tipo', valor: (x) => (ehTipo(x.tipo) ? TIPOS[x.tipo].rotulo : x.tipo) }, { titulo: 'Contrato', valor: (x) => x.contrato }, { titulo: 'Empresa', valor: (x) => x.empresa, largura: 30 }, { titulo: 'Unidade', valor: (x) => x.unidade, largura: 26 },
          { titulo: 'Detalhe', valor: (x) => x.detalhe, largura: 80 }, { titulo: 'Situação', valor: (x) => (x.revisada ? (x.revisao === 'ignorado' ? 'ignorado' : 'justificado') : 'pendente') }, { titulo: 'Nota', valor: (x) => x.nota, largura: 40 },
        ])])}><Download className="size-4" aria-hidden />Exportar lista</Button>
      </div>
      {exc.isLoading ? <Spinner /> : !todas.length ? <p className="mt-3 text-[13px] text-ink-500">Nenhum alerta de situação neste mês.</p> : (
        <div className="mt-3 space-y-3">
          <div className="flex flex-wrap items-center gap-2 text-[12.5px]">
            {(Object.keys(TIPOS) as Tipo[]).map((t) => (
              <button key={t} type="button" onClick={() => { setTipo(tipo === t ? '' : t); setLimite(100) }} title={TIPOS[t].dica} className={cn('rounded-full', tipo === t && 'ring-2 ring-brand-400')}><Badge tone={contagem(t) ? 'warn' : 'neutral'}>{TIPOS[t].rotulo}: {int(contagem(t))}</Badge></button>
            ))}
            <label className="ml-2 flex items-center gap-1.5 text-ink-600"><input type="checkbox" className="size-4 accent-brand-600" checked={mostrarRevisados} onChange={(e) => setMostrarRevisados(e.target.checked)} />Mostrar justificados/ignorados</label>
            <Select value={tipo} onChange={(e) => { setTipo(e.target.value as '' | Tipo); setLimite(100) }} className="ml-auto w-56" aria-label="Filtrar pelo tipo de alerta"><option value="">Todos os tipos</option>{(Object.keys(TIPOS) as Tipo[]).map((t) => <option key={t} value={t}>{TIPOS[t].rotulo}</option>)}</Select>
          </div>
          {podeEditar && (
            <div className="flex flex-wrap items-center gap-2 rounded-lg bg-brand-25 p-2 text-[12.5px]">
              <Button size="sm" onClick={() => setSel(todasMarcadas ? new Set() : new Set(lista.map((x) => x.chave)))}>{todasMarcadas ? 'Desmarcar' : `Selecionar as ${int(lista.length)} listadas`}</Button>
              <span className="text-ink-600">{int(marcadas.length)} marcada(s):</span>
              <Button size="sm" disabled={!marcadas.length || ocupado} loading={status.isPending && status.variables?.novo === 'INATIVO'} onClick={() => { void confirmar(`Colocar ${marcadas.length} item(ns) em INATIVO? Fica no histórico do contratado e o faturamento é recalculado.`).then((ok) => { if (ok) { status.mutate({ alvo: marcadas, novo: 'INATIVO' }); } })}}>Inativar</Button>
              <Button size="sm" disabled={!marcadas.length || ocupado} loading={status.isPending && status.variables?.novo === 'ATIVO'} onClick={() => { void confirmar(`Reativar ${marcadas.length} item(ns) (ATIVO)? Eles voltam a cobrar.`).then((ok) => { if (ok) { status.mutate({ alvo: marcadas, novo: 'ATIVO' }); } })}}>Reativar</Button>
              <Button size="sm" disabled={!marcadas.length || ocupado} onClick={() => justificar(marcadas, 'revisado')}>Justificar</Button>
              <Button size="sm" variant="ghost" disabled={!marcadas.length || ocupado} onClick={() => justificar(marcadas, 'ignorado')}>Ignorar</Button>
            </div>
          )}
          <div className="max-h-96 overflow-auto rounded-lg border border-ink-100">
            <table className="w-full text-[12.5px]">
              <thead className="sticky top-0 bg-brand-25"><tr className="text-left text-[11px] uppercase tracking-wide text-ink-500">{podeEditar && <th className="p-2" aria-label="Selecionar" />}<th className="p-2">Tipo</th><th className="p-2">Contrato</th><th className="p-2">Empresa / unidade</th><th className="p-2">O que fazer</th><th className="p-2" aria-label="Ação" /></tr></thead>
              <tbody>{lista.slice(0, limite).map((x) => (
                <tr key={x.chave} onClick={() => podeEditar && x.item_id != null && setAberto(x.item_id)} className={cn('border-t border-ink-100', podeEditar && 'cursor-pointer hover:bg-brand-25', sel.has(x.chave) && 'bg-brand-50', x.revisada && 'opacity-60')}>
                  {podeEditar && <td className="p-2" onClick={(e) => e.stopPropagation()}><input type="checkbox" className="size-4 accent-brand-600" checked={sel.has(x.chave)} onChange={() => alterna(x.chave)} aria-label={`Selecionar ${x.unidade ?? ''}`} /></td>}
                  <td className="p-2 whitespace-nowrap">{ehTipo(x.tipo) ? TIPOS[x.tipo].rotulo : x.tipo}{x.revisada && <Badge tone="neutral" className="ml-1.5">{x.revisao === 'ignorado' ? 'ignorado' : 'justificado'}</Badge>}</td>
                  <td className="p-2 tabular">{x.contrato ?? '—'}</td><td className="p-2">{x.empresa ?? '—'} / <b>{x.unidade ?? '—'}</b></td>
                  <td className="p-2 text-ink-600">{x.detalhe}{x.nota ? <span className="block text-[11.5px] text-ink-500">Nota: {x.nota}</span> : null}</td>
                  <td className="whitespace-nowrap p-2 text-right" onClick={(e) => e.stopPropagation()}>
                    {podeEditar && x.item_id != null && !x.revisada && x.tipo === 'uso_sem_cobranca' && <Button size="sm" className="mr-1.5" disabled={ocupado} onClick={() => status.mutate({ alvo: [x], novo: 'ATIVO' })}>Reativar</Button>}
                    {podeEditar && x.revisada && <Button size="sm" variant="ghost" disabled={ocupado} onClick={() => revisa.mutate({ alvo: [x], como: null, nota: null })}>Reabrir</Button>}
                    {podeEditar && !x.revisada && <Button size="sm" variant="ghost" className="mr-1.5" disabled={ocupado} onClick={() => justificar([x], 'revisado')}>Justificar</Button>}
                    {podeEditar && x.item_id != null && <Button size="sm" variant="primary" onClick={() => setAberto(x.item_id)}>Abrir item</Button>}
                  </td>
                </tr>))}</tbody>
            </table>
            {lista.length > limite && <div className="p-2 text-center"><Button size="sm" onClick={() => setLimite((l) => l + 200)}>Mostrar mais ({int(lista.length - limite)} restantes)</Button></div>}
            {!lista.length && <p className="p-3 text-ink-500">Nenhum alerta pendente neste filtro.</p>}
          </div>
        </div>
      )}
      <ItemEditor item={itemAberto} competencia={competencia} onClose={() => setAberto(null)} />
    </Card>
  )
}
