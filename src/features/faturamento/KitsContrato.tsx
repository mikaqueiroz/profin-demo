import { useMemo, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Plus, Trash2 } from 'lucide-react'
import { definirKitsContrato, type FatItem, recalcular } from '@/data/faturamentoCalc'
import { Button, Field, Input, Modal } from '@/components/ui'
import { useToast } from '@/components/Toast'
import { brl, int } from '@/lib/format'
import { CampoServico, useCatalogoServicos } from './CampoServico'
import { invalidarFaturamento } from '@/data/invalidar'

/** Uma linha de kit do contrato: valor do kit, quantidade e se os kits são isentos (não cobrados). Vários valores = várias linhas. */
export interface LinhaKit { id?: number; valor: string; qtd: string; isento: boolean; observacao: string }

const num = (s: string) => { const t = s.trim().replace(',', '.'); if (t === '') return null; const n = Number(t); return Number.isFinite(n) ? n : null }
const txt = (n: number | null | undefined) => (n == null ? '' : String(n))

/** Kits cadastrados no contrato para o serviço: as linhas do contrato; se ainda só há kits por unidade, vem o agrupamento deles por valor. */
export function linhasDoContrato(itens: FatItem[], contrato: string, codigo: string | null): LinhaKit[] {
  const doServico = itens.filter((i) => i.contrato === contrato && i.codigo_produto === codigo && i.modo === 'POR KIT' && i.status === 'ATIVO')
  const doContrato = doServico.filter((i) => i.kit_contrato)
  if (doContrato.length) return doContrato.map((i) => ({ id: i.id, valor: txt(i.kit_valor), qtd: txt(i.kit_qtd), isento: !!i.kit_isento, observacao: i.observacao ?? '' }))
  const porValor = new Map<number, number>()
  for (const i of doServico) if ((i.kit_valor ?? 0) > 0 && (i.kit_qtd ?? 0) > 0) porValor.set(i.kit_valor as number, (porValor.get(i.kit_valor as number) ?? 0) + (i.kit_qtd as number))
  return [...porValor.entries()].sort((a, b) => a[0] - b[0]).map(([v, q]) => ({ valor: String(v), qtd: String(q), isento: false, observacao: '' }))
}

/** Kits por unidade ainda não convertidos (o contrato passa a ter as linhas de kit; os itens por unidade ficam inativos). */
export const kitsPorUnidade = (itens: FatItem[], contrato: string) => itens.filter((i) => i.contrato === contrato && i.modo === 'POR KIT' && !i.kit_contrato && i.status === 'ATIVO')

/** Resumo para a lista de serviços: “10 × R$ 447,48 · 1 × R$ 447,98 · 2 isento(s)”. */
export function resumoKits(itens: FatItem[], contrato: string, codigo: string | null) {
  const ls = linhasDoContrato(itens, contrato, codigo)
  const cobradas = ls.filter((l) => !l.isento)
  const kits = ls.reduce((s, l) => s + (num(l.qtd) ?? 0), 0)
  const isentos = ls.filter((l) => l.isento).reduce((s, l) => s + (num(l.qtd) ?? 0), 0)
  const texto = [...cobradas.map((l) => `${int(num(l.qtd) ?? 0)} × ${brl(num(l.valor) ?? 0)}`), ...(isentos ? [`${int(isentos)} isento(s)`] : [])].join(' · ')
  return { kits, isentos, texto, linhas: ls.length }
}

export function LinhasKit({ linhas, onChange, disabled }: { linhas: LinhaKit[]; onChange: (l: LinhaKit[]) => void; disabled?: boolean }) {
  const muda = (k: number, p: Partial<LinhaKit>) => onChange(linhas.map((l, i) => (i === k ? { ...l, ...p } : l)))
  const kits = linhas.reduce((s, l) => s + (num(l.qtd) ?? 0), 0)
  const isentos = linhas.filter((l) => l.isento).reduce((s, l) => s + (num(l.qtd) ?? 0), 0)
  const valor = linhas.filter((l) => !l.isento).reduce((s, l) => s + (num(l.qtd) ?? 0) * (num(l.valor) ?? 0), 0)
  return (
    <div className="space-y-2">
      <table className="w-full text-[12.5px]">
        <thead><tr className="text-left text-[11px] uppercase tracking-wide text-ink-500"><th className="pr-2">Valor do kit (R$)</th><th className="pr-2">Quantidade</th><th className="pr-2">Isento</th><th className="pr-2">Observação</th><th className="pr-2 text-right">Valor</th><th /></tr></thead>
        <tbody>{linhas.map((l, k) => (
          <tr key={l.id ?? `n${k}`} className="border-t border-ink-100">
            <td className="py-1 pr-2"><Input inputMode="decimal" className="h-8 w-28" value={l.valor} disabled={disabled} onChange={(e) => muda(k, { valor: e.target.value })} aria-label={`Valor do kit, linha ${k + 1}`} /></td>
            <td className="pr-2"><Input inputMode="decimal" className="h-8 w-20" value={l.qtd} disabled={disabled} onChange={(e) => muda(k, { qtd: e.target.value })} aria-label={`Quantidade de kits, linha ${k + 1}`} /></td>
            <td className="pr-2"><label className="flex items-center gap-1.5"><input type="checkbox" className="size-4 accent-brand-600" checked={l.isento} disabled={disabled} onChange={(e) => muda(k, { isento: e.target.checked })} />não cobra</label></td>
            <td className="pr-2"><Input className="h-8" value={l.observacao} disabled={disabled} onChange={(e) => muda(k, { observacao: e.target.value })} placeholder="ex.: cortesia" aria-label={`Observação, linha ${k + 1}`} /></td>
            <td className="tabular pr-2 text-right">{l.isento ? <span className="text-ink-400">isento</span> : brl((num(l.qtd) ?? 0) * (num(l.valor) ?? 0))}</td>
            <td className="text-right"><Button size="sm" variant="ghost" disabled={disabled} onClick={() => onChange(linhas.filter((_, i) => i !== k))} aria-label={`Remover a linha ${k + 1}`}><Trash2 className="size-3.5" aria-hidden /></Button></td>
          </tr>
        ))}</tbody>
      </table>
      <div className="flex flex-wrap items-center gap-3">
        <Button size="sm" disabled={disabled} onClick={() => onChange([...linhas, { valor: linhas[linhas.length - 1]?.valor ?? '', qtd: '1', isento: false, observacao: '' }])}><Plus className="size-3.5" aria-hidden />Adicionar linha (outro valor ou isentos)</Button>
        <span className="text-[12.5px] text-ink-600"><b>{int(kits)}</b> kit(s){isentos ? <> · <b>{int(isentos)}</b> isento(s)</> : ''} · cobrado <b>{brl(valor)}</b></span>
      </div>
    </div>
  )
}

/** Kits de um serviço (ex.: comodato de sonda de aferição) no contrato: vários valores, quantidade total e isentos, sem depender das unidades. */
export function KitsContrato({ competencia, contrato, codigo, produto, itensContrato, checklistMarcado = false, onClose }: { competencia: string; contrato: string; codigo: string | null; produto: string | null; itensContrato: FatItem[]; checklistMarcado?: boolean; onClose: () => void }) {
  const qc = useQueryClient()
  const toast = useToast()
  const catalogo = useCatalogoServicos()
  const novo = !codigo
  const [cod, setCod] = useState(codigo ?? 'SRV00008')
  const [nome, setNome] = useState(produto ?? '')
  const inicial = useMemo(() => linhasDoContrato(itensContrato, contrato, codigo), [itensContrato, contrato, codigo])
  const [linhas, setLinhas] = useState<LinhaKit[]>(inicial.length ? inicial : [{ valor: '', qtd: '1', isento: false, observacao: '' }])
  const antigos = kitsPorUnidade(itensContrato, contrato).filter((i) => i.codigo_produto === (novo ? cod.trim().toUpperCase() : codigo))
  const invalida = linhas.some((l) => !((num(l.qtd) ?? 0) > 0) || !((num(l.valor) ?? 0) > 0))
  const salvar = useMutation({
    mutationFn: async () => {
      const r = await definirKitsContrato(contrato, cod.trim().toUpperCase(), nome.trim() || null, linhas.map((l) => ({ id: l.id ?? null, valor: num(l.valor) as number, qtd: num(l.qtd) as number, isento: l.isento, observacao: l.observacao.trim() || null })))
      await recalcular(competencia)
      return r
    },
    onSuccess: async (r) => {
      await invalidarFaturamento(qc)
      toast(`Kits do contrato ${contrato}: ${int(r.kits)} kit(s), cobrado ${brl(r.valor)}${r.kits_por_unidade_desativados ? ` · ${int(r.kits_por_unidade_desativados)} kit(s) por unidade desativado(s)` : ''}${checklistMarcado ? ' · o contrato está com o checklist marcado: o cálculo dele NÃO foi refeito' : ''}`)
      onClose()
    },
    onError: (e) => toast(e instanceof Error ? e.message : 'Não foi possível salvar', 'error'),
  })
  return (
    <Modal open onClose={onClose} size="lg" title={`Kits do contrato ${contrato}${codigo ? ` · ${codigo}` : ''}`}
      footer={<><Button onClick={onClose}>Cancelar</Button><Button variant="primary" loading={salvar.isPending} disabled={invalida || !cod.trim()} onClick={() => salvar.mutate()}>Salvar e recalcular</Button></>}>
      <div className="space-y-3 text-[13px]">
        <p className="text-ink-600">Os kits são do <b>contrato</b>, não da unidade: informe o valor e a quantidade total. Para mais de um valor de kit, use outra linha. Marque <b>não cobra</b> nos kits isentos: eles aparecem na conta mas não entram no valor.</p>
        {checklistMarcado && <p className="rounded-lg border border-amber-300 bg-amber-50 p-2.5 text-amber-900"><b>Este contrato está conferido/lançado.</b> A alteração grava no cadastro, mas o valor calculado dele fica como está. Para recalcular, desmarque o checklist do contrato e calcule de novo.</p>}
        {novo && <div className="grid gap-3 sm:grid-cols-3"><CampoServico codigo={cod} nome={nome} catalogo={catalogo} onChange={(c, n) => { setCod(c); setNome(n) }} /></div>}
        {antigos.length > 0 && <p className="rounded-lg border border-brand-200 bg-brand-25 p-2.5 text-ink-700">Este serviço tem <b>{antigos.length}</b> kit(s) cadastrado(s) por unidade. As linhas abaixo já somam esses kits por valor; ao salvar, os kits por unidade ficam <b>inativos</b> e passam a valer só as linhas do contrato.</p>}
        <LinhasKit linhas={linhas} onChange={setLinhas} disabled={salvar.isPending} />
        <Field label="Serviço"><span className="text-ink-600">{nome || produto || '—'}</span></Field>
      </div>
    </Modal>
  )
}
