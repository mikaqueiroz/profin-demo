import { useMemo, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Plus, Search } from 'lucide-react'
import { criarItens, definirServicoUnidades, useFatContratoUnidades, useFatUnidades, type FaixaModo, type FatContratoUnidade, type FatItem, recalcular } from '@/data/faturamentoCalc'
import { Badge, Button, Field, Input, Modal, Select } from '@/components/ui'
import { useToast } from '@/components/Toast'
import { cn, int } from '@/lib/format'
import { PrecoPorModo } from './PrecoPorModo'
import { CampoServico, useCatalogoServicos } from './CampoServico'
import { invalidarFaturamento } from '@/data/invalidar'

const MODOS = ['PLACA-FAIXA', 'PLACA-FIXO', 'VALOR FIXO', 'POR KIT', 'COLABORADOR', 'SEM COBRANÇA']
const NUM = ['valor_fixo', 'placa_fixo', 'kit_valor', 'kit_qtd', 'fx1_qtd', 'fx1_valor', 'fx2_qtd', 'fx2_valor', 'fx3_qtd', 'fx3_valor', 'fx4_qtd', 'fx4_valor', 'fx5_qtd', 'fx5_valor'] as const
const num = (s: string | undefined) => { const t = (s ?? '').trim().replace(',', '.'); if (t === '') return null; const n = Number(t); return Number.isFinite(n) ? n : null }
const chave = (e: number, u: number) => `${e}|${u}`

interface LinhaUnidade { cod_empresa: number; cod_unidade: number; empresa: string | null; unidade: string | null; placas: number }

/** Unidades do contrato (com serviço ou só vinculadas) mais as que o usuário acrescentar da lista geral. */
function useUnidadesDoContrato(competencia: string, contrato: string) {
  const doContrato = useFatContratoUnidades(competencia, contrato)
  const todas = useFatUnidades(competencia)
  const [extras, setExtras] = useState<LinhaUnidade[]>([])
  const base: LinhaUnidade[] = useMemo(() => {
    const m = new Map<string, LinhaUnidade>()
    for (const u of (doContrato.data ?? []) as FatContratoUnidade[]) m.set(chave(u.cod_empresa, u.cod_unidade), { cod_empresa: u.cod_empresa, cod_unidade: u.cod_unidade, empresa: u.empresa, unidade: u.unidade, placas: u.placas })
    for (const u of extras) if (!m.has(chave(u.cod_empresa, u.cod_unidade))) m.set(chave(u.cod_empresa, u.cod_unidade), u)
    return [...m.values()].sort((a, b) => (a.unidade ?? '').localeCompare(b.unidade ?? '', 'pt-BR', { numeric: true }))
  }, [doContrato.data, extras])
  return { base, outras: todas.data ?? [], acrescentar: (u: LinhaUnidade) => setExtras((x) => [...x, u]), carregando: doContrato.isLoading }
}

/** Campo para acrescentar uma unidade qualquer do sistema à lista (ela fica marcada). */
function AcrescentarUnidade({ jaNaLista, outras, onAcrescentar }: { jaNaLista: Set<string>; outras: Array<{ cod_empresa: number; cod_unidade: number; empresa: string | null; unidade: string | null; placas: number }>; onAcrescentar: (u: LinhaUnidade) => void }) {
  const [txt, setTxt] = useState('')
  const opcoes = useMemo(() => outras.filter((u) => !jaNaLista.has(chave(u.cod_empresa, u.cod_unidade))), [outras, jaNaLista])
  const rotulo = (u: { cod_empresa: number; cod_unidade: number; empresa: string | null; unidade: string | null }) => `${u.empresa ?? ''} / ${u.unidade ?? ''} (#${u.cod_empresa}/${u.cod_unidade})`
  const achada = opcoes.find((u) => rotulo(u) === txt)
  return (
    <div className="flex flex-wrap items-end gap-2">
      <Field label="Acrescentar outra unidade do sistema" hint="Digite a empresa ou a unidade e escolha na lista.">
        <Input list="su-outras" value={txt} onChange={(e) => setTxt(e.target.value)} className="w-96" placeholder="empresa / unidade" />
        <datalist id="su-outras">{opcoes.slice(0, 400).map((u) => <option key={chave(u.cod_empresa, u.cod_unidade)} value={rotulo(u)} />)}</datalist>
      </Field>
      <Button disabled={!achada} onClick={() => { if (achada) { onAcrescentar(achada); setTxt('') } }}><Plus className="size-4" aria-hidden />Acrescentar</Button>
    </div>
  )
}

/** Em quais unidades do contrato o serviço existe: marque as unidades que têm o serviço; as desmarcadas ficam inativas nele. */
export function ServicoUnidades({ competencia, contrato, codigo, produto, itens, onClose }: { competencia: string; contrato: string; codigo: string | null; produto: string | null; itens: FatItem[]; onClose: () => void }) {
  const qc = useQueryClient()
  const toast = useToast()
  const { base, outras, acrescentar, carregando } = useUnidadesDoContrato(competencia, contrato)
  const tem = useMemo(() => new Set(itens.filter((i) => i.status === 'ATIVO' || i.status === 'SUSPENSO').map((i) => chave(i.cod_empresa ?? 0, i.cod_unidade ?? 0))), [itens])
  const suspensos = useMemo(() => new Set(itens.filter((i) => i.status === 'SUSPENSO').map((i) => chave(i.cod_empresa ?? 0, i.cod_unidade ?? 0))), [itens])
  const ativos = useMemo(() => itens.filter((i) => i.status === 'ATIVO' || i.status === 'SUSPENSO'), [itens])
  const porKit = (ativos[0]?.modo ?? itens[0]?.modo) === 'POR KIT'
  // quantidade de kits de cada unidade (vem da própria unidade); a unidade nova começa com a do primeiro item do serviço
  const kitsAtuais = useMemo(() => { const m = new Map<string, number>(); for (const i of ativos) m.set(chave(i.cod_empresa ?? 0, i.cod_unidade ?? 0), Number(i.kit_qtd ?? 0)); return m }, [ativos])
  const kitPadrao = Number(ativos.find((i) => i.kit_qtd != null)?.kit_qtd ?? 1)
  const [kits, setKits] = useState<Record<string, string>>({})
  const kitDe = (k: string) => kits[k] ?? String(kitsAtuais.get(k) ?? kitPadrao)
  const kitMudou = (k: string) => porKit && tem.has(k) && kits[k] !== undefined && num(kits[k]) !== (kitsAtuais.get(k) ?? null)
  const [sel, setSel] = useState<Set<string>>(tem)
  const [busca, setBusca] = useState('')
  const lista = base.filter((u) => !busca.trim() || `${u.empresa ?? ''} ${u.unidade ?? ''}`.toLowerCase().includes(busca.trim().toLowerCase()))
  const alterna = (k: string) => setSel((s) => { const n = new Set(s); if (n.has(k)) n.delete(k); else n.add(k); return n })
  const mudancas = base.filter((u) => { const k = chave(u.cod_empresa, u.cod_unidade); return sel.has(k) !== tem.has(k) || (sel.has(k) && kitMudou(k)) }).length
  const kitInvalido = porKit && base.some((u) => { const k = chave(u.cod_empresa, u.cod_unidade); return sel.has(k) && !((num(kitDe(k)) ?? 0) > 0) })
  const salvar = useMutation({
    mutationFn: async () => {
      const unidades = base.filter((u) => sel.has(chave(u.cod_empresa, u.cod_unidade))).map((u) => ({ cod_empresa: u.cod_empresa, cod_unidade: u.cod_unidade, ...(porKit ? { kit_qtd: num(kitDe(chave(u.cod_empresa, u.cod_unidade))) } : {}) }))
      const r = await definirServicoUnidades(contrato, codigo, unidades, 'ATIVO')
      await recalcular(competencia)
      return r
    },
    onSuccess: async (r) => { await invalidarFaturamento(qc); toast(`Serviço ${codigo ?? ''}: ${int(r.criados)} unidade(s) acrescentada(s), ${int(r.reativados)} reativada(s), ${int(r.desativados)} retirada(s)${r.alterados ? `, kits ajustados em ${int(r.alterados)}` : ''}`); onClose() },
    onError: (e) => toast(e instanceof Error ? e.message : 'Não foi possível salvar', 'error'),
  })
  return (
    <Modal open onClose={onClose} size="lg" title={`Unidades do serviço ${codigo ?? ''} · contrato ${contrato}`}
      footer={<><Button onClick={onClose}>Cancelar</Button><Button variant="primary" loading={salvar.isPending} disabled={!mudancas || kitInvalido} onClick={() => salvar.mutate()}>Salvar {mudancas ? `(${mudancas} mudança${mudancas > 1 ? 's' : ''})` : ''}</Button></>}>
      <div className="space-y-3 text-[13px]">
        <p className="text-ink-600">{produto ?? 'Serviço'}. Marque as unidades que <b>têm este serviço</b> no contrato. A unidade marcada que ainda não tem recebe o serviço com o mesmo modo e preço do contrato; a desmarcada fica <b>inativa</b> neste serviço (o histórico do contratado registra).{porKit && <> Neste serviço <b>POR KIT</b> a quantidade de kits é de <b>cada unidade</b>: ajuste na coluna Kits.</>}</p>
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative"><Search className="pointer-events-none absolute left-2.5 top-2.5 size-4 text-ink-400" aria-hidden /><Input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Empresa ou unidade" className="w-64 pl-8" aria-label="Buscar unidade" /></div>
          <Button size="sm" onClick={() => setSel(new Set(base.map((u) => chave(u.cod_empresa, u.cod_unidade))))}>Marcar todas</Button>
          <Button size="sm" variant="ghost" onClick={() => setSel(new Set())}>Limpar</Button>
          <span className="ml-auto text-ink-500">{int(sel.size)} de {int(base.length)} unidades com o serviço</span>
        </div>
        <div className="max-h-[360px] overflow-auto rounded-lg border border-ink-100">
          {carregando ? <p className="p-3 text-ink-500">Carregando…</p> : !lista.length ? <p className="p-3 text-ink-500">Nenhuma unidade neste contrato ainda. Acrescente abaixo.</p> : (
            <table className="w-full text-[12.5px]">
              <thead className="sticky top-0 bg-brand-25"><tr className="text-left text-[11px] uppercase tracking-wide text-ink-500"><th className="p-2" aria-label="Tem o serviço" /><th className="p-2">Unidade</th><th className="p-2 text-right">Placas</th>{porKit && <th className="p-2 text-right">Kits</th>}<th className="p-2">Situação</th></tr></thead>
              <tbody>{lista.map((u) => {
                const k = chave(u.cod_empresa, u.cod_unidade)
                return (
                  <tr key={k} onClick={() => alterna(k)} className={cn('cursor-pointer border-t border-ink-100 hover:bg-brand-25', sel.has(k) && 'bg-brand-50')}>
                    <td className="p-2"><input type="checkbox" className="size-4 accent-brand-600" checked={sel.has(k)} onChange={() => alterna(k)} onClick={(e) => e.stopPropagation()} aria-label={`Serviço na unidade ${u.unidade ?? ''}`} /></td>
                    <td className="p-2">{u.empresa ?? ''} / <b>{u.unidade ?? '—'}</b></td>
                    <td className="tabular p-2 text-right">{int(u.placas)}</td>
                    {porKit && <td className="p-2 text-right" onClick={(e) => e.stopPropagation()}>{sel.has(k) ? <Input inputMode="decimal" value={kitDe(k)} onChange={(e) => setKits((x) => ({ ...x, [k]: e.target.value }))} className={cn('h-7 w-16 text-right', kitMudou(k) && 'border-brand-400')} aria-label={`Kits da unidade ${u.unidade ?? ''}`} /> : <span className="text-ink-400">—</span>}</td>}
                    <td className="p-2">{suspensos.has(k) ? <Badge tone="warn">suspenso</Badge> : tem.has(k) ? <Badge tone="ok">tem</Badge> : sel.has(k) ? <Badge tone="brand">será acrescentado</Badge> : <span className="text-ink-400">—</span>}</td>
                  </tr>
                )
              })}</tbody>
            </table>
          )}
        </div>
        <AcrescentarUnidade jaNaLista={new Set(base.map((u) => chave(u.cod_empresa, u.cod_unidade)))} outras={outras} onAcrescentar={(u) => { acrescentar(u); setSel((s) => new Set(s).add(chave(u.cod_empresa, u.cod_unidade))) }} />
      </div>
    </Modal>
  )
}

/** Acrescenta um serviço novo ao contrato: modo, preço e as unidades que o têm. */
export function AdicionarServico({ competencia, contrato, itensContrato, onClose }: { competencia: string; contrato: string; itensContrato: FatItem[]; onClose: () => void }) {
  const qc = useQueryClient()
  const toast = useToast()
  const { base, outras, acrescentar, carregando } = useUnidadesDoContrato(competencia, contrato)
  const [codigo, setCodigo] = useState('')
  const [produto, setProduto] = useState('')
  const [modo, setModo] = useState('PLACA-FAIXA')
  const [f, setF] = useState<Record<string, string>>({ kit_qtd: '1' })
  const [faixaModo, setFaixaModo] = useState<FaixaModo>('SUBSTITUI')
  const [faixa1, setFaixa1] = useState(false)
  const [porUnidade, setPorUnidade] = useState(false)
  const [kitsUn, setKitsUn] = useState<Record<string, string>>({})   // serviço POR KIT: a quantidade de cada unidade (padrão: a do campo geral)
  const [sel, setSel] = useState<Set<string> | null>(null)
  const marcadas = sel ?? new Set(base.map((u) => chave(u.cod_empresa, u.cod_unidade)))   // por padrão, todas as unidades do contrato
  const catalogo = useCatalogoServicos()
  const projeto = itensContrato.find((i) => i.projeto_omie)?.projeto_omie ?? null
  const jaTem = codigo.trim() && itensContrato.some((i) => i.codigo_produto === codigo.trim().toUpperCase() && (i.status === 'ATIVO' || i.status === 'SUSPENSO'))
  const alterna = (k: string) => setSel(() => { const n = new Set(marcadas); if (n.has(k)) n.delete(k); else n.add(k); return n })
  const salvar = useMutation({
    mutationFn: async () => {
      const unidades = base.filter((u) => marcadas.has(chave(u.cod_empresa, u.cod_unidade)))
      const soma = modo === 'PLACA-FAIXA' && !porUnidade   // regra: o preço fica num item só; as outras unidades entram na soma
      const lista = unidades.map((u, k) => {
        const comPreco = !soma || k === 0
        const preco = Object.fromEntries(NUM.map((c) => [c, comPreco ? num(f[c]) : null]))
        if (modo === 'POR KIT') preco.kit_qtd = num(kitsUn[chave(u.cod_empresa, u.cod_unidade)] ?? f.kit_qtd)
        return { cod_empresa: u.cod_empresa, empresa: u.empresa ?? '', cod_unidade: u.cod_unidade, unidade: u.unidade ?? '', contrato, projeto_omie: projeto, status: 'ATIVO', modo, codigo_produto: codigo.trim().toUpperCase() || null, produto: produto.trim() || null, faixa_modo: faixaModo, faixa_por_unidade: porUnidade, faixa1_por_placa: faixa1, ...preco }
      })
      const r = await criarItens(lista as never)
      await recalcular(competencia)
      return r
    },
    onSuccess: async (r) => { await invalidarFaturamento(qc); toast(`Serviço ${codigo.trim().toUpperCase()} acrescentado em ${int(r.criados)} unidade(s) do contrato`); onClose() },
    onError: (e) => toast(e instanceof Error ? e.message : 'Não foi possível cadastrar', 'error'),
  })
  const kitInvalido = modo === 'POR KIT' && base.some((u) => { const k = chave(u.cod_empresa, u.cod_unidade); return marcadas.has(k) && !((num(kitsUn[k] ?? f.kit_qtd) ?? 0) > 0) })
  const pode = (!!codigo.trim() || modo === 'SEM COBRANÇA') && marcadas.size > 0 && !jaTem && !kitInvalido
  return (
    <Modal open onClose={onClose} size="lg" title={`Adicionar serviço ao contrato ${contrato}`}
      footer={<><Button onClick={onClose}>Cancelar</Button><Button variant="primary" loading={salvar.isPending} disabled={!pode} onClick={() => salvar.mutate()}>Adicionar em {int(marcadas.size)} unidade(s)</Button></>}>
      <div className="space-y-4 text-[13px]">
        <div className="grid gap-3 sm:grid-cols-4">
          <CampoServico codigo={codigo} nome={produto} catalogo={catalogo} onChange={(c, n) => { setCodigo(c); setProduto(n) }} />
          <Field label="Modo de cobrança" hint={jaTem ? 'Este serviço já existe no contrato: use “Unidades” nele.' : undefined}><Select value={modo} onChange={(e) => setModo(e.target.value)}>{MODOS.filter((m) => m !== 'POR KIT').map((m) => <option key={m}>{m}</option>)}</Select><p className="mt-1 text-[11.5px] text-ink-500">Kits de aferição são do contrato: use <b>Adicionar kits ao contrato</b>.</p></Field>
        </div>
        <div>
          <h3 className="mb-1 text-[12px] font-semibold uppercase tracking-wide text-ink-500">Preço do modo {modo}</h3>
          <PrecoPorModo modo={modo} valor={(k) => f[k] ?? ''} onChange={(k, v) => setF((x) => ({ ...x, [k]: v }))} faixaModo={faixaModo} onFaixaModo={setFaixaModo} faixa1PorPlaca={faixa1} onFaixa1PorPlaca={setFaixa1} />
          {modo === 'POR KIT' && <p className="mt-1 text-[12px] text-ink-500">A quantidade acima é o padrão; ajuste os kits de cada unidade na lista abaixo.</p>}
          {modo === 'PLACA-FAIXA' && <label className="mt-2 flex items-start gap-2"><input type="checkbox" className="mt-0.5 size-4 accent-brand-600" checked={porUnidade} onChange={(e) => setPorUnidade(e.target.checked)} /><span><b>Regra:</b> as placas das unidades são somadas e a faixa vale para o total. <b>Exceção:</b> marque para cada unidade pagar a própria faixa.</span></label>}
        </div>
        <div>
          <h3 className="mb-1 text-[12px] font-semibold uppercase tracking-wide text-ink-500">Unidades que têm o serviço ({int(marcadas.size)})</h3>
          <div className="max-h-48 overflow-auto rounded-lg border border-ink-100">
            {carregando ? <p className="p-3 text-ink-500">Carregando…</p> : !base.length ? <p className="p-3 text-ink-500">Nenhuma unidade no contrato ainda: acrescente abaixo.</p> : (
              <ul>{base.map((u) => { const k = chave(u.cod_empresa, u.cod_unidade); return (
                <li key={k} className="border-t border-ink-100 first:border-0"><label className="flex cursor-pointer items-center gap-2 px-2 py-1.5 hover:bg-brand-25"><input type="checkbox" className="size-4 accent-brand-600" checked={marcadas.has(k)} onChange={() => alterna(k)} />{u.empresa ?? ''} / <b>{u.unidade ?? '—'}</b><span className="ml-auto text-ink-500">{int(u.placas)} placas</span>{modo === 'POR KIT' && marcadas.has(k) && <span className="flex items-center gap-1 text-ink-500" onClick={(e) => e.preventDefault()}>kits <Input inputMode="decimal" value={kitsUn[k] ?? f.kit_qtd ?? ''} onChange={(e) => setKitsUn((x) => ({ ...x, [k]: e.target.value }))} className="h-7 w-16 text-right" aria-label={`Kits da unidade ${u.unidade ?? ''}`} /></span>}</label></li>
              ) })}</ul>
            )}
          </div>
          <div className="mt-2"><AcrescentarUnidade jaNaLista={new Set(base.map((u) => chave(u.cod_empresa, u.cod_unidade)))} outras={outras} onAcrescentar={(u) => { acrescentar(u); setSel(() => new Set(marcadas).add(chave(u.cod_empresa, u.cod_unidade))) }} /></div>
        </div>
      </div>
    </Modal>
  )
}
