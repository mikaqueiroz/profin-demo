import { useMemo, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { definirServicoUnidades, recalcular, type FatItem } from '@/data/faturamentoCalc'
import { Badge, Button, Modal } from '@/components/ui'
import { useToast } from '@/components/Toast'
import { invalidarFaturamento } from '@/data/invalidar'

interface ServicoLinha { codigo_produto: string | null; produto: string | null; modo: string | null; origem?: string; itens_ativos?: number; itens_suspensos?: number }

/** Serviços de uma unidade do contrato: marque os serviços do contrato que a unidade tem; os marcados são criados na unidade e os desmarcados saem dela (o resto do serviço não muda). */
export function ServicosDaUnidade({ contrato, competencia, unidade, servicos, itens, onClose }: {
  contrato: string; competencia: string; unidade: { cod_empresa: number; cod_unidade: number; nome: string }
  servicos: ServicoLinha[]; itens: FatItem[]; onClose: () => void
}) {
  const qc = useQueryClient(); const toast = useToast()
  const chave = (e: number, u: number) => `${e}|${u}`
  const eu = chave(unidade.cod_empresa, unidade.cod_unidade)
  // kits são do contrato (não da unidade) e a implantação é cobrança única: ficam de fora
  const lista = useMemo(() => servicos.filter((s) => s.codigo_produto && s.modo !== 'POR KIT' && s.codigo_produto !== 'IMPLANTACAO'), [servicos])
  const unidadesDo = (codigo: string) => new Set(itens.filter((i) => i.contrato === contrato && i.codigo_produto === codigo && (i.status === 'ATIVO' || i.status === 'SUSPENSO') && i.cod_empresa != null && i.cod_unidade != null).map((i) => chave(i.cod_empresa as number, i.cod_unidade as number)))
  const tem = useMemo(() => new Set(lista.filter((s) => unidadesDo(s.codigo_produto as string).has(eu)).map((s) => s.codigo_produto as string)), [lista, itens]) // eslint-disable-line react-hooks/exhaustive-deps
  const [sel, setSel] = useState<Set<string>>(tem)
  const alterna = (c: string) => setSel((x) => { const n = new Set(x); if (n.has(c)) n.delete(c); else n.add(c); return n })
  const mudancas = lista.filter((s) => sel.has(s.codigo_produto as string) !== tem.has(s.codigo_produto as string))
  const salva = useMutation({
    mutationFn: async () => {
      let n = 0
      for (const s of mudancas) {
        const codigo = s.codigo_produto as string
        const atuais = unidadesDo(codigo)
        if (sel.has(codigo)) atuais.add(eu); else atuais.delete(eu)
        const unidades = [...atuais].map((k) => { const [e, u] = k.split('|').map(Number); return { cod_empresa: e, cod_unidade: u } })
        await definirServicoUnidades(contrato, codigo, unidades, 'ATIVO'); n += 1
      }
      await recalcular(competencia)
      return n
    },
    onSuccess: async (n) => { await invalidarFaturamento(qc); toast(`${n} serviço(s) atualizado(s) na unidade ${unidade.nome}. Faturamento recalculado.`); onClose() },
    onError: (e) => toast(e instanceof Error ? e.message : 'Não foi possível atualizar os serviços', 'error'),
  })
  return (
    <Modal open onClose={onClose} size="md" title={`Serviços da unidade ${unidade.nome} · contrato ${contrato}`}
      footer={<><Button onClick={onClose}>Cancelar</Button><Button variant="primary" loading={salva.isPending} disabled={!mudancas.length} onClick={() => salva.mutate()}>{mudancas.length ? `Salvar (${mudancas.length} mudança(s)) e recalcular` : 'Sem mudanças'}</Button></>}>
      <div className="space-y-3 text-[13px]">
        <p className="text-ink-600">Marque os serviços do contrato que esta unidade tem. Ao marcar, o serviço é criado na unidade com o preço do contrato; ao desmarcar, ele sai da unidade. As outras unidades não mudam.</p>
        <div className="flex gap-2">
          <Button size="sm" onClick={() => setSel(new Set(lista.map((s) => s.codigo_produto as string)))}>Marcar todos</Button>
          <Button size="sm" variant="ghost" onClick={() => setSel(new Set())}>Desmarcar todos</Button>
        </div>
        <ul className="max-h-80 space-y-0.5 overflow-y-auto rounded-lg border border-ink-100 p-1">
          {lista.map((s) => {
            const c = s.codigo_produto as string
            return (
              <li key={c}>
                <label className="flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 hover:bg-ink-50">
                  <input type="checkbox" checked={sel.has(c)} onChange={() => alterna(c)} />
                  <span className="font-medium">{c}</span>
                  <span className="min-w-0 flex-1 truncate text-ink-600">{s.produto ?? ''}</span>
                  <span className="text-[11px] text-ink-500">{s.modo ?? ''}</span>
                  {tem.has(c) ? <Badge tone="ok">tem</Badge> : sel.has(c) ? <Badge tone="brand">será acrescentado</Badge> : (s.itens_ativos ?? 0) + (s.itens_suspensos ?? 0) === 0 && s.origem !== 'modelo' ? <Badge tone="neutral" title="Nenhuma unidade do contrato tem este serviço ativo hoje; ao marcar, ele volta com o mesmo preço">inativo</Badge> : null}
                  {tem.has(c) && !sel.has(c) && <Badge tone="warn">sai</Badge>}
                </label>
              </li>
            )
          })}
          {!lista.length && <li className="px-2 py-3 text-center text-ink-500">O contrato ainda não tem serviços por unidade. Cadastre o serviço no contrato primeiro (Adicionar &gt; Serviço ao contrato…).</li>}
        </ul>
        <p className="text-ink-500">Kits e implantação não aparecem aqui: o kit é do contrato e a implantação é cobrança única.</p>
      </div>
    </Modal>
  )
}
