import { Fragment, useMemo, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { ArrowDown, ArrowUp, ChevronDown, ChevronUp, Download, Plus, Search, Trash2 } from 'lucide-react'
import { definirStatusUnidades, desvincularEmpresaDoContrato, salvarEmpresaOmie, useFatContratosOmie, useFatEmpresas, useFatUnidades, type FatEmpresa, type FatUnidade, recalcular } from '@/data/faturamentoCalc'
import { Badge, Button, Card, Empty, ErrorState, Field, Input, Segmented, Select, Spinner, Stat, td, th } from '@/components/ui'
import { useToast } from '@/components/Toast'
import { cn, int } from '@/lib/format'
import { aba, exportarXlsxAbas } from '@/lib/exportXlsx'
import { invalidarFaturamento } from '@/data/invalidar'
import { confirmar } from '@/components/Dialogo'

type Dir = 'asc' | 'desc'
const cmp = (a: string | number, b: string | number, dir: Dir) => (typeof a === 'number' ? a - (b as number) : String(a).localeCompare(String(b), 'pt-BR', { numeric: true })) * (dir === 'asc' ? 1 : -1)

/** Cabeçalho de coluna clicável (crescente/decrescente). */
export function Ordem<C extends string>({ c, rotulo, atual, dir, onOrdena, direita }: { c: C; rotulo: string; atual: C; dir: Dir; onOrdena: (c: C) => void; direita?: boolean }) {
  return (
    <th className={cn(th, direita && 'text-right')} aria-sort={atual === c ? (dir === 'asc' ? 'ascending' : 'descending') : 'none'}>
      <button type="button" onClick={() => onOrdena(c)} className={cn('inline-flex items-center gap-1 uppercase hover:text-brand-700', atual === c && 'text-brand-700')}>
        {rotulo}{atual === c && (dir === 'asc' ? <ArrowUp className="size-3" aria-hidden /> : <ArrowDown className="size-3" aria-hidden />)}
      </button>
    </th>
  )
}

// ── Unidades ────────────────────────────────────────────────────────────────
type ColU = 'empresa' | 'unidade' | 'placas' | 'ativos' | 'suspensos' | 'contratos'
type EscopoU = 'todas' | 'ativas' | 'suspensas' | 'inativas' | 'novas' | 'sem_contrato'

/** Todas as unidades com item ativo ou suspenso (e as novas do consolidado), com placas do mês, serviços e contratos. */
export function UnidadesAba({ competencia, podeEditar = false }: { competencia: string; podeEditar?: boolean }) {
  const qc = useQueryClient()
  const toast = useToast()
  const un = useFatUnidades(competencia)
  const [sel, setSel] = useState<Set<string>>(new Set())
  const situacao = new Map((useFatContratosOmie().data ?? []).map((k) => [k.numero, k.situacao] as const))
  const [busca, setBusca] = useState('')
  const [escopo, setEscopo] = useState<EscopoU>('todas')
  const [col, setCol] = useState<ColU>('empresa')
  const [dir, setDir] = useState<Dir>('asc')
  const [limite, setLimite] = useState(150)
  const todas = un.data ?? []
  const lista = useMemo(() => {
    const q = busca.trim().toLowerCase()
    const valor = (u: FatUnidade): string | number => ({ empresa: (u.empresa ?? '').toLowerCase(), unidade: (u.unidade ?? '').toLowerCase(), placas: u.placas, ativos: u.itens_ativos, suspensos: u.itens_suspensos, contratos: u.contratos.join(',') })[col]
    return todas
      .filter((u) => (escopo === 'todas' || (escopo === 'ativas' && u.itens_ativos > 0) || (escopo === 'suspensas' && u.itens_suspensos > 0) || (escopo === 'inativas' && u.itens_ativos + u.itens_suspensos === 0 && u.itens_inativos > 0) || (escopo === 'novas' && u.nova) || (escopo === 'sem_contrato' && !u.contratos.length && !u.sem_vinculo))
        && (!q || `${u.empresa ?? ''} ${u.unidade ?? ''} ${u.cod_empresa} ${u.cod_unidade} ${u.servicos ?? ''} ${u.contratos.join(' ')}`.toLowerCase().includes(q)))
      .sort((a, b) => cmp(valor(a), valor(b), dir))
  }, [todas, busca, escopo, col, dir])
  const ordena = (c: ColU) => { if (c === col) setDir((d) => (d === 'asc' ? 'desc' : 'asc')); else { setCol(c); setDir(c === 'placas' || c === 'ativos' || c === 'suspensos' ? 'desc' : 'asc') } setLimite(150) }
  const chave = (u: FatUnidade) => `${u.cod_empresa}|${u.cod_unidade}`
  const marcadas = todas.filter((u) => sel.has(chave(u)))
  const muda = useMutation({
    mutationFn: async (status: 'ATIVO' | 'INATIVO') => { const r = await definirStatusUnidades(marcadas.map((u) => ({ cod_empresa: u.cod_empresa, cod_unidade: u.cod_unidade })), status); await recalcular(competencia); return { r, status } },
    onSuccess: async ({ r, status }) => { await invalidarFaturamento(qc); toast(`${int(r.unidades)} unidade(s): ${int(r.itens)} item(ns) ${status === 'ATIVO' ? 'ativado(s)' : 'desativado(s)'} e faturamento recalculado`); setSel(new Set()) },
    onError: (e) => toast(e instanceof Error ? e.message : 'Não foi possível salvar', 'error'),
  })
  const todasListadas = lista.length > 0 && lista.every((u) => sel.has(chave(u)))
  if (un.error) return <ErrorState error={un.error} retry={() => void un.refetch()} />
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Unidades" value={int(todas.length)} sub="todas as do consolidado do mês e as que têm serviço cadastrado" />
        <Stat label="Ativas" value={int(todas.filter((u) => u.itens_ativos > 0).length)} tone="ok" sub="com ao menos um item ativo" />
        <Stat label="Inativas" value={int(todas.filter((u) => u.itens_ativos === 0 && !u.nova).length)} sub="sem nenhum serviço ativo" />
        <Stat label="Placas do mês" value={int(todas.reduce((s, u) => s + u.placas, 0))} tone="brand" sub="consolidado do Opslog" />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Segmented<EscopoU> ariaLabel="Unidades" value={escopo} onChange={(v) => { setEscopo(v); setLimite(150) }} options={[{ value: 'todas', label: 'Todas' }, { value: 'ativas', label: 'Ativas' }, { value: 'inativas', label: 'Inativas' }, { value: 'novas', label: 'Novas' }, { value: 'sem_contrato', label: 'Sem contrato' }]} />
        <div className="relative"><Search className="pointer-events-none absolute left-2.5 top-2.5 size-4 text-ink-400" aria-hidden /><Input value={busca} onChange={(e) => { setBusca(e.target.value); setLimite(150) }} placeholder="Empresa, unidade, código, serviço ou contrato" className="w-80 pl-8" aria-label="Buscar unidade" /></div>
        <Select value={col} onChange={(e) => setCol(e.target.value as ColU)} className="w-44" aria-label="Ordenar por"><option value="empresa">Ordenar: Empresa</option><option value="unidade">Ordenar: Unidade</option><option value="placas">Ordenar: Placas</option><option value="ativos">Ordenar: Itens ativos</option><option value="contratos">Ordenar: Contratos</option></Select>
        <Button onClick={() => setDir((d) => (d === 'asc' ? 'desc' : 'asc'))} aria-label={dir === 'asc' ? 'Ordem crescente' : 'Ordem decrescente'}>{dir === 'asc' ? <ArrowUp className="size-4" aria-hidden /> : <ArrowDown className="size-4" aria-hidden />}{dir === 'asc' ? 'Crescente' : 'Decrescente'}</Button>
        <span className="ml-auto text-[13px] text-ink-500">{int(lista.length)} unidades · {int(marcadas.length)} marcadas</span>
        {podeEditar && <>
          <Button variant="primary" disabled={!marcadas.length} loading={muda.isPending} onClick={() => muda.mutate('ATIVO')}>Ativar</Button>
          <Button disabled={!marcadas.length} loading={muda.isPending} onClick={() => { void confirmar(`Desativar ${marcadas.length} unidade(s)? Todos os itens delas ficam INATIVOS (dá para reativar enquanto não forem removidos na limpeza do cadastro).`).then((ok) => { if (ok) { muda.mutate('INATIVO'); } })}}>Desativar</Button>
          <Button variant="ghost" disabled={!lista.length} onClick={() => setSel((s) => { const n = new Set(s); for (const u of lista) { if (todasListadas) n.delete(chave(u)); else n.add(chave(u)) } return n })}>{todasListadas ? 'Desmarcar as listadas' : 'Selecionar as listadas'}</Button>
        </>}
        <Button disabled={!lista.length} onClick={() => void exportarXlsxAbas(`profin-unidades-${competencia.slice(0, 7)}`, [aba('Unidades', lista, [
          { titulo: 'Cód. empresa', valor: (u: FatUnidade) => u.cod_empresa }, { titulo: 'Empresa', valor: (u: FatUnidade) => u.empresa, largura: 30 }, { titulo: 'Cód. unidade', valor: (u: FatUnidade) => u.cod_unidade }, { titulo: 'Unidade', valor: (u: FatUnidade) => u.unidade, largura: 28 },
          { titulo: 'Uso no Opslog', valor: (u: FatUnidade) => u.usada_para }, { titulo: 'Placas', valor: (u: FatUnidade) => u.placas }, { titulo: 'Itens ativos', valor: (u: FatUnidade) => u.itens_ativos }, { titulo: 'Itens suspensos', valor: (u: FatUnidade) => u.itens_suspensos },
          { titulo: 'Serviços', valor: (u: FatUnidade) => u.servicos, largura: 30 }, { titulo: 'Contratos', valor: (u: FatUnidade) => u.contratos.join(', '), largura: 30 }, { titulo: 'Nova', valor: (u: FatUnidade) => (u.nova ? 'Sim' : '') },
        ])])}><Download className="size-4" aria-hidden />Exportar Excel</Button>
      </div>
      <Card className="overflow-hidden">
        {un.isLoading ? <Spinner /> : !lista.length ? <Empty title="Nenhuma unidade neste filtro">Importe o cadastro (BASE) e o consolidado do mês.</Empty> : (
          <div className="max-h-[620px] overflow-auto">
            <table className="w-full text-[13px]">
              <thead className="sticky top-0 z-10"><tr className="border-b border-ink-100 bg-brand-25">
                <th className={th} aria-label="Selecionar" /><Ordem c="empresa" rotulo="Empresa" atual={col} dir={dir} onOrdena={ordena} /><Ordem c="unidade" rotulo="Unidade" atual={col} dir={dir} onOrdena={ordena} /><Ordem c="placas" rotulo="Placas" atual={col} dir={dir} onOrdena={ordena} direita />
                <Ordem c="ativos" rotulo="Ativos" atual={col} dir={dir} onOrdena={ordena} direita /><th className={th}>Serviços</th><Ordem c="contratos" rotulo="Contratos" atual={col} dir={dir} onOrdena={ordena} />
              </tr></thead>
              <tbody>
                {lista.slice(0, limite).map((u) => (
                  <tr key={`${u.cod_empresa}|${u.cod_unidade}`} className={cn('border-b border-ink-100', sel.has(chave(u)) && 'bg-brand-50')}>
                    <td className={cn(td, 'w-8')}>{podeEditar && <input type="checkbox" className="size-4 accent-brand-600" checked={sel.has(chave(u))} onChange={() => setSel((s) => { const n = new Set(s); if (n.has(chave(u))) n.delete(chave(u)); else n.add(chave(u)); return n })} aria-label={`Selecionar ${u.unidade ?? ''}`} />}</td>
                    <td className={cn(td, 'font-medium')}>{u.empresa ?? '—'}<span className="ml-1 text-[11px] text-ink-400">#{u.cod_empresa}</span></td>
                    <td className={td}>{u.unidade ?? '—'}<span className="ml-1 text-[11px] text-ink-400">#{u.cod_unidade}</span>{u.nova && <Badge tone="brand" className="ml-1.5" title="Veio no consolidado e ainda não tem serviço cadastrado">nova</Badge>}{!u.nova && u.itens_ativos + u.itens_suspensos + u.itens_inativos === 0 && <Badge tone="neutral" className="ml-1.5" title="Está no consolidado do mês e não tem nenhum serviço cadastrado">só no consolidado</Badge>}{u.usada_para && u.usada_para !== 'OPERACIONAL' && <Badge tone="neutral" className="ml-1.5" title="Uso da unidade no Opslog">{u.usada_para === 'APOIO' ? 'apoio' : u.usada_para === 'TESTES_INTERNOS' ? 'teste interno' : u.usada_para === 'POC_CLIENTE' ? 'POC de cliente' : u.usada_para.toLowerCase()}</Badge>}</td>
                    <td className={cn(td, 'tabular text-right')}>{int(u.placas)}</td>
                    <td className={cn(td, 'tabular text-right')}>{u.itens_ativos}</td>
                    <td className={cn(td, 'text-[12px] text-ink-600')}>{u.servicos ?? '—'}{u.itens_ativos === 0 && u.itens_inativos > 0 && <Badge tone="neutral" className="ml-1">inativa</Badge>}</td>
                    <td className={cn(td, 'tabular text-[12px]')}>{u.contratos.length ? u.contratos.map((c) => { const s = situacao.get(c); return <span key={c} className="mr-1.5 inline-block whitespace-nowrap">{c}{s && s !== 'Ativo' && <Badge tone="warn" className="ml-1" title="Só sinalizado: a unidade pode ficar em contrato que não está ativo">{s.toLowerCase()}</Badge>}</span> }) : u.sem_vinculo ? <Badge tone="neutral" title="Confirmado: realmente não tem contrato do Omie">sem contrato (concluído)</Badge> : <Badge tone="danger">sem contrato</Badge>}{u.contratos.length > 1 && <Badge tone="brand" className="ml-1">{u.contratos.length} contratos</Badge>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {lista.length > limite && <div className="p-3 text-center"><Button size="sm" onClick={() => setLimite((l) => l + 300)}>Mostrar mais ({int(lista.length - limite)} restantes)</Button></div>}
          </div>
        )}
      </Card>
    </div>
  )
}

// ── Empresas ────────────────────────────────────────────────────────────────
type ColE = 'codigo' | 'empresa' | 'omie' | 'unidades' | 'ativos' | 'placas'
type EscopoE = 'todas' | 'sem_omie' | 'varios_omie'

/** Cada empresa do Opslog (código da empresa) com o(s) código(s) do Omie ligado(s) a ela: uma empresa pode ter mais de um. */
export function EmpresasAba({ competencia, podeEditar }: { competencia: string; podeEditar: boolean }) {
  const em = useFatEmpresas(competencia)
  const [busca, setBusca] = useState('')
  const [escopo, setEscopo] = useState<EscopoE>('todas')
  const [col, setCol] = useState<ColE>('empresa')
  const [dir, setDir] = useState<Dir>('asc')
  const [aberto, setAberto] = useState<number | null>(null)
  const [limite, setLimite] = useState(150)
  const todas = em.data ?? []
  const lista = useMemo(() => {
    const q = busca.trim().toLowerCase()
    const valor = (e: FatEmpresa): string | number => ({ codigo: e.cod_empresa, empresa: (e.empresa ?? '').toLowerCase(), omie: e.omie.length, unidades: e.unidades, ativos: e.itens_ativos, placas: e.placas })[col]
    return todas
      .filter((e) => (escopo === 'todas' || (escopo === 'sem_omie' && !e.omie.length) || (escopo === 'varios_omie' && e.omie.length > 1))
        && (!q || `${e.empresa ?? ''} ${e.cod_empresa} ${e.contratos.join(' ')} ${e.omie.map((o) => `${o.codigo_omie} ${o.cnpj ?? ''} ${o.cliente ?? ''}`).join(' ')}`.toLowerCase().includes(q)))
      .sort((a, b) => cmp(valor(a), valor(b), dir))
  }, [todas, busca, escopo, col, dir])
  const ordena = (c: ColE) => { if (c === col) setDir((d) => (d === 'asc' ? 'desc' : 'asc')); else { setCol(c); setDir(c === 'unidades' || c === 'ativos' || c === 'placas' || c === 'omie' ? 'desc' : 'asc') } setLimite(150) }
  if (em.error) return <ErrorState error={em.error} retry={() => void em.refetch()} />
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Empresas" value={int(todas.length)} sub="do Opslog, com unidades ativas ou inativas" />
        <Stat label="Com código do Omie" value={int(todas.filter((e) => e.omie.length > 0).length)} tone="ok" sub={`${int(todas.filter((e) => e.omie.length > 1).length)} com mais de um código`} />
        <Stat label="Sem código do Omie" value={int(todas.filter((e) => !e.omie.length).length)} tone={todas.some((e) => !e.omie.length) ? 'warn' : undefined} sub="ainda sem vínculo" onClick={() => { setEscopo('sem_omie'); setLimite(150) }} active={escopo === 'sem_omie'} />
        <Stat label="Unidades" value={int(todas.reduce((s, e) => s + e.unidades, 0))} tone="brand" sub={`${int(todas.reduce((s, e) => s + e.placas, 0))} placas no mês`} />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Segmented<EscopoE> ariaLabel="Empresas" value={escopo} onChange={(v) => { setEscopo(v); setLimite(150) }} options={[{ value: 'todas', label: 'Todas' }, { value: 'sem_omie', label: 'Sem código do Omie' }, { value: 'varios_omie', label: 'Mais de um código' }]} />
        <div className="relative"><Search className="pointer-events-none absolute left-2.5 top-2.5 size-4 text-ink-400" aria-hidden /><Input value={busca} onChange={(e) => { setBusca(e.target.value); setLimite(150) }} placeholder="Empresa, código da empresa ou contrato do Omie" className="w-80 pl-8" aria-label="Buscar empresa" /></div>
        <Select value={col} onChange={(e) => setCol(e.target.value as ColE)} className="w-48" aria-label="Ordenar por"><option value="empresa">Ordenar: Empresa</option><option value="codigo">Ordenar: Código da empresa</option><option value="omie">Ordenar: Códigos do Omie</option><option value="unidades">Ordenar: Unidades</option><option value="ativos">Ordenar: Itens ativos</option><option value="placas">Ordenar: Placas</option></Select>
        <Button onClick={() => setDir((d) => (d === 'asc' ? 'desc' : 'asc'))} aria-label={dir === 'asc' ? 'Ordem crescente' : 'Ordem decrescente'}>{dir === 'asc' ? <ArrowUp className="size-4" aria-hidden /> : <ArrowDown className="size-4" aria-hidden />}{dir === 'asc' ? 'Crescente' : 'Decrescente'}</Button>
        <span className="ml-auto text-[13px] text-ink-500">{int(lista.length)} empresas</span>
        <Button disabled={!lista.length} onClick={() => void exportarXlsxAbas(`profin-empresas-${competencia.slice(0, 7)}`, [aba('Empresas', lista.flatMap((e) => (e.omie.length ? e.omie : [null]).map((o) => ({ e, o }))), [
          { titulo: 'Cód. empresa (Opslog)', valor: ({ e }: { e: FatEmpresa }) => e.cod_empresa }, { titulo: 'Empresa', valor: ({ e }: { e: FatEmpresa }) => e.empresa, largura: 32 }, { titulo: 'Código do Omie', valor: ({ o }: { o: FatEmpresa['omie'][number] | null }) => o?.codigo_omie },
          { titulo: 'CNPJ/CPF', valor: ({ o }: { o: FatEmpresa['omie'][number] | null }) => o?.cnpj }, { titulo: 'Cliente no Omie', valor: ({ o }: { o: FatEmpresa['omie'][number] | null }) => o?.cliente, largura: 30 }, { titulo: 'Unidades', valor: ({ e }: { e: FatEmpresa }) => e.unidades },
          { titulo: 'Itens ativos', valor: ({ e }: { e: FatEmpresa }) => e.itens_ativos }, { titulo: 'Placas', valor: ({ e }: { e: FatEmpresa }) => e.placas }, { titulo: 'Contratos', valor: ({ e }: { e: FatEmpresa }) => e.contratos.join(', '), largura: 30 },
        ])])}><Download className="size-4" aria-hidden />Exportar Excel</Button>
      </div>
      <Card className="overflow-hidden">
        {em.isLoading ? <Spinner /> : !lista.length ? <Empty title="Nenhuma empresa neste filtro">Importe o cadastro (BASE) e o consolidado do mês.</Empty> : (
          <div className="max-h-[620px] overflow-auto">
            <table className="w-full text-[13px]">
              <thead className="sticky top-0 z-10"><tr className="border-b border-ink-100 bg-brand-25">
                <th className={th} aria-label="Detalhe" /><Ordem c="codigo" rotulo="Cód. empresa" atual={col} dir={dir} onOrdena={ordena} /><Ordem c="empresa" rotulo="Empresa" atual={col} dir={dir} onOrdena={ordena} /><Ordem c="omie" rotulo="Códigos do Omie" atual={col} dir={dir} onOrdena={ordena} />
                <Ordem c="unidades" rotulo="Unidades" atual={col} dir={dir} onOrdena={ordena} direita /><Ordem c="ativos" rotulo="Itens ativos" atual={col} dir={dir} onOrdena={ordena} direita /><Ordem c="placas" rotulo="Placas" atual={col} dir={dir} onOrdena={ordena} direita /><th className={th}>Contratos</th>
              </tr></thead>
              <tbody>
                {lista.slice(0, limite).map((e) => {
                  const exp = aberto === e.cod_empresa
                  return (
                    <Fragment key={e.cod_empresa}>
                      <tr onClick={() => setAberto(exp ? null : e.cod_empresa)} className="cursor-pointer border-b border-ink-100 hover:bg-brand-25">
                        <td className={cn(td, 'w-8')}>{exp ? <ChevronUp className="size-4" aria-hidden /> : <ChevronDown className="size-4" aria-hidden />}</td>
                        <td className={cn(td, 'tabular')}>{e.cod_empresa}</td>
                        <td className={cn(td, 'font-medium')}>{e.empresa ?? '—'}</td>
                        <td className={td}><div className="flex flex-wrap gap-1">{e.omie.length ? e.omie.map((o) => <Badge key={o.codigo_omie} tone="brand" title={`${o.cliente ?? ''}${o.origem === 'contrato' ? ' · contrato das unidades' : ''}`.trim() || undefined}>{o.codigo_omie}</Badge>) : <Badge tone="warn">sem código</Badge>}</div></td>
                        <td className={cn(td, 'tabular text-right')}>{e.unidades}</td>
                        <td className={cn(td, 'tabular text-right')}>{e.itens_ativos}</td>
                        <td className={cn(td, 'tabular text-right')}>{int(e.placas)}</td>
                        <td className={cn(td, 'tabular text-[12px] text-ink-600')}>{e.contratos.join(', ') || '—'}</td>
                      </tr>
                      {exp && <tr className="border-b border-ink-100 bg-brand-25/60"><td /><td colSpan={7} className="px-3 py-3"><CodigosOmie empresa={e} podeEditar={podeEditar} competencia={competencia} /></td></tr>}
                    </Fragment>
                  )
                })}
              </tbody>
            </table>
            {lista.length > limite && <div className="p-3 text-center"><Button size="sm" onClick={() => setLimite((l) => l + 300)}>Mostrar mais ({int(lista.length - limite)} restantes)</Button></div>}
          </div>
        )}
      </Card>
    </div>
  )
}

/** Os códigos do Omie de uma empresa: pode haver vários; cada um com CNPJ/CPF (liga ao cliente do Omie) e uma observação. */
function CodigosOmie({ empresa: e, podeEditar, competencia }: { empresa: FatEmpresa; podeEditar: boolean; competencia: string }) {
  const qc = useQueryClient()
  const toast = useToast()
  const [codigo, setCodigo] = useState('')
  const contratos = useFatContratosOmie().data ?? []
  const escolhido = contratos.find((k) => k.numero === codigo.split(' — ')[0].trim())
  const [obs, setObs] = useState('')
  const refaz = () => invalidarFaturamento(qc)
  const salvar = useMutation({
    mutationFn: () => salvarEmpresaOmie(e.cod_empresa, codigo.split(' — ')[0].trim(), obs.trim() || null),
    onSuccess: async () => { await refaz(); setCodigo(''); setObs(''); toast('Código do Omie vinculado à empresa') },
    onError: (x) => toast(x instanceof Error ? x.message : 'Não foi possível salvar', 'error'),
  })
  const remover = useMutation({
    mutationFn: async (c: string) => { const r = await desvincularEmpresaDoContrato(e.cod_empresa, c); await recalcular(competencia); return r },
    onSuccess: async (r) => { await refaz(); toast(`Empresa desvinculada do contrato: ${r.unidades} unidade(s) soltas, ${r.itens} item(ns) sem contrato. Faturamento recalculado.`) },
    onError: (x) => toast(x instanceof Error ? x.message : 'Não foi possível remover', 'error'),
  })
  return (
    <div className="space-y-3 text-[13px]">
      <p className="text-ink-600">Códigos do Omie de <b>{e.empresa}</b> (empresa #{e.cod_empresa}). A empresa pode ter mais de um. O código do Omie é o número do contrato (ano/xxxxx); o cliente e o CNPJ vêm do contrato importado. Os contratos que as unidades já têm contam como código da empresa.</p>
      {e.omie.length > 0 && (
        <table className="w-full max-w-3xl text-[12.5px]">
          <thead><tr className="text-left text-[11px] uppercase tracking-wide text-ink-500"><th className="py-1 pr-2">Código do Omie</th><th className="pr-2">Situação</th><th className="pr-2">CNPJ/CPF</th><th className="pr-2">Cliente no Omie</th><th className="pr-2">Observação</th><th /></tr></thead>
          <tbody>{e.omie.map((o) => (
            <tr key={o.codigo_omie} className="border-t border-ink-100">
              <td className="py-1 pr-2 font-medium tabular">{o.codigo_omie}</td><td className="pr-2">{o.situacao ? <Badge tone={o.situacao === 'Ativo' ? 'ok' : 'warn'}>{o.situacao}</Badge> : <Badge tone="danger" title="O contrato não está nos contratos importados">não importado</Badge>}</td><td className="pr-2 tabular">{o.cnpj ?? '—'}</td><td className="pr-2">{o.cliente ?? <span className="text-ink-400">—</span>}</td><td className="pr-2">{o.origem === 'contrato' ? <span className="text-ink-500">contrato das unidades</span> : o.observacao ?? ''}</td>
              <td className="text-right">{podeEditar && <Button size="sm" variant="ghost" loading={remover.isPending && remover.variables === o.codigo_omie} onClick={() => { void confirmar(`Desvincular a empresa ${e.empresa} (#${e.cod_empresa}) do contrato ${o.codigo_omie}? Remove o código do Omie, solta as unidades do contrato e tira o contrato dos itens da empresa (nada é apagado; as unidades ficam sem contrato até serem vinculadas a outro).`).then((ok) => { if (ok) { remover.mutate(o.codigo_omie); } })}} aria-label={`Desvincular do contrato ${o.codigo_omie}`}><Trash2 className="size-3.5" aria-hidden />Desvincular</Button>}</td>
            </tr>))}
          </tbody>
        </table>
      )}
      {podeEditar && (
        <div className="flex flex-wrap items-end gap-2">
          <Field label="Código do Omie (ano/xxxxx)" hint={escolhido ? `${escolhido.cliente ?? ''} · ${escolhido.situacao}` : codigo.trim() ? 'Escolha um contrato da lista' : 'Número do contrato, como 2026/00123'}>
            <Input list={`omie-${e.cod_empresa}`} value={codigo} onChange={(x) => setCodigo(x.target.value)} className="w-72" placeholder="2026/00123 ou cliente" />
            <datalist id={`omie-${e.cod_empresa}`}>{contratos.map((k) => <option key={k.numero} value={`${k.numero} — ${k.cliente ?? ''}`}>{k.situacao}</option>)}</datalist>
          </Field>
          <Field label="Observação (opcional)"><Input value={obs} onChange={(x) => setObs(x.target.value)} className="w-56" placeholder="ex.: filial, outro CNPJ" /></Field>
          <Button variant="primary" disabled={!escolhido} loading={salvar.isPending} onClick={() => salvar.mutate()}><Plus className="size-4" aria-hidden />Vincular código</Button>
        </div>
      )}
    </div>
  )
}
