import { useMemo, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { FileSpreadsheet, Link2, Search, Wand2 } from 'lucide-react'
import { aplicarServicosContrato, definirSemContrato, useFatContratosOmie, useFatUnidadesContrato, vincularUnidades, type FatContratoOmie, type FatUnidadeContrato, type SituacaoVinculo, recalcular } from '@/data/faturamentoCalc'
import { Badge, Button, Card, Empty, ErrorState, Field, Input, Modal, Segmented, Spinner, Stat, td, th } from '@/components/ui'
import type { Tone } from '@/components/ui'
import { useToast } from '@/components/Toast'
import { ImportarVinculos } from './ImportarVinculos'
import { cn, int } from '@/lib/format'
import { invalidarFaturamento } from '@/data/invalidar'

type Escopo = 'pendentes' | 'novas' | 'concluidas' | 'dispensadas' | 'todas'
const SIT: Record<SituacaoVinculo, { rotulo: string; tom: Tone; dica: string }> = {
  poc: { rotulo: 'POC (sem vínculo)', tom: 'neutral', dica: 'Unidade de POC no consolidado do mês: não precisa de contrato, a não ser que passe a OPERACIONAL' },
  interna: { rotulo: 'Interna/apoio (sem vínculo)', tom: 'neutral', dica: 'Unidade de teste interno ou apoio no consolidado do mês: não precisa de contrato, a não ser que passe a OPERACIONAL' },
  sem_vinculo: { rotulo: 'Sem contrato (concluído)', tom: 'neutral', dica: 'Confirmado: esta unidade realmente não tem contrato do Omie' },
  sem_contrato: { rotulo: 'Sem contrato', tom: 'danger', dica: 'A unidade não está em nenhum contrato do Omie' },
  inexistente: { rotulo: 'Contrato não existe', tom: 'danger', dica: 'O contrato da unidade não está nos contratos importados do Omie' },
  nao_ativo: { rotulo: 'Contrato não ativo', tom: 'neutral', dica: 'Só sinalizado: a unidade pode ficar em contrato suspenso, cancelado ou inativo no Omie' },
  varios: { rotulo: 'Mais de um contrato', tom: 'neutral', dica: 'Os itens da unidade estão em contratos diferentes' },
  ok: { rotulo: 'Vinculada', tom: 'ok', dica: 'Em contrato ativo do Omie' },
}
const chave = (u: { cod_empresa: number; cod_unidade: number }) => `${u.cod_empresa}|${u.cod_unidade}`
const rotuloContrato = (k: FatContratoOmie) => `${k.numero} — ${k.cliente ?? 'sem cliente'} (${k.situacao}, ${k.unidades} un.)`

/**
 * Seleciona unidades e as vincula a um contrato do Omie. Cobre as unidades que já têm item ativo e as NOVAS do consolidado (ainda sem serviço cadastrado):
 * o vínculo fica guardado na unidade e vale como contrato dos serviços que forem cadastrados depois.
 * Com `contratoFixo` o destino já está decidido (botão dentro do contrato); sem ele, o contrato é escolhido no campo do topo.
 */
export function VincularUnidades({ competencia, podeEditar, contratoFixo, escopoInicial = 'pendentes', onFeito }: { competencia: string; podeEditar: boolean; contratoFixo?: string; escopoInicial?: Escopo; onFeito?: () => void }) {
  const qc = useQueryClient()
  const toast = useToast()
  const un = useFatUnidadesContrato(competencia)
  const omie = useFatContratosOmie()
  const [escopo, setEscopo] = useState<Escopo>(escopoInicial)
  const [busca, setBusca] = useState('')
  const [soOperacionais, setSoOperacionais] = useState(true)
  const [sel, setSel] = useState<Set<string>>(new Set())
  const [digitado, setDigitado] = useState('')
  const [modo, setModo] = useState<'acrescentar' | 'mover'>('acrescentar')   // acrescentar: a unidade pode ficar em mais de um contrato
  const [limite, setLimite] = useState(150)
  const [importando, setImportando] = useState(false)
  const [empresaTxt, setEmpresaTxt] = useState('')     // código da empresa (Opslog) ou nome: lista e seleciona todas as unidades dela
  const [contratoTxt, setContratoTxt] = useState('')   // contrato em que as unidades já estão: lista e seleciona todas as unidades dele

  const contratos = omie.data ?? []
  const porNumero = useMemo(() => new Map(contratos.map((k) => [k.numero, k] as const)), [contratos])
  const destino = contratoFixo ?? (digitado.includes(' — ') ? digitado.split(' — ')[0] : digitado).trim()
  const contratoDestino = porNumero.get(destino)

  const todas = un.data ?? []
  // sem contrato = não tem serviço: só a unidade ligada a contrato ativo ou suspenso tem serviços a cadastrar
  const contratosComServico = (u: FatUnidadeContrato) => u.contratos.filter((c) => { const s = porNumero.get(c)?.situacao; return s === 'Ativo' || s === 'Suspenso' })
  const precisaCadastrar = (u: FatUnidadeContrato) => u.nova && u.situacao !== 'poc' && u.situacao !== 'interna' && contratosComServico(u).length > 0
  const empresas = useMemo(() => {
    const m = new Map<number, { cod: number; nome: string; n: number }>()
    for (const u of todas) { const e = m.get(u.cod_empresa); if (e) e.n += 1; else m.set(u.cod_empresa, { cod: u.cod_empresa, nome: u.empresa ?? 'sem nome', n: 1 }) }
    return [...m.values()].sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'))
  }, [todas])
  const empresaAlvo = useMemo(() => {
    const x = empresaTxt.trim(); if (!x) return null
    const cod = /^#?(\d+)(\s|$)/.exec(x)?.[1]
    const nome = x.replace(/^#?\d+\s*[—-]\s*/, '').toLowerCase()
    return empresas.find((e) => (cod && String(e.cod) === cod) || e.nome.toLowerCase() === nome) ?? null
  }, [empresaTxt, empresas])
  const contratoAlvo = (contratoTxt.includes(' — ') ? contratoTxt.split(' — ')[0] : contratoTxt).trim()
  const contratoAlvoOk = !!contratoAlvo && todas.some((u) => u.contratos.includes(contratoAlvo))
  const filtrandoGrupo = !!empresaAlvo || contratoAlvoOk
  const lista = useMemo(() => {
    const q = busca.trim().toLowerCase()
    return todas.filter((u) => {
      if (empresaAlvo && u.cod_empresa !== empresaAlvo.cod) return false
      if (contratoAlvoOk && !u.contratos.includes(contratoAlvo)) return false
      if (filtrandoGrupo) return !q || `${u.empresa ?? ''} ${u.unidade ?? ''} ${u.contratos.join(' ')}`.toLowerCase().includes(q)   // empresa/contrato escolhidos: mostra todas as unidades, de qualquer situação
      if (escopo === 'pendentes' && (u.situacao === 'ok' || u.situacao === 'varios' || u.situacao === 'nao_ativo' || u.situacao === 'sem_vinculo' || u.situacao === 'poc' || u.situacao === 'interna')) return false   // contrato não ativo é só sinalizado
      if (escopo === 'novas' && !u.nova) return false
      if (escopo === 'concluidas' && u.situacao !== 'sem_vinculo') return false
      if (escopo === 'dispensadas' && u.situacao !== 'poc' && u.situacao !== 'interna') return false
      if (soOperacionais && (u.nova || escopo === 'novas') && (u.usada_para !== 'OPERACIONAL' || u.placas <= 0)) return false
      if (soOperacionais && escopo === 'novas' && !precisaCadastrar(u)) return false
      if (contratoFixo && u.contratos.length === 1 && u.contratos[0] === contratoFixo && !u.nova) return false
      return !q || `${u.empresa ?? ''} ${u.unidade ?? ''} ${u.contratos.join(' ')}`.toLowerCase().includes(q)
    })
  }, [todas, escopo, busca, soOperacionais, contratoFixo, empresaAlvo, contratoAlvo, contratoAlvoOk, filtrandoGrupo, porNumero])
  const marcadas = useMemo(() => todas.filter((u) => sel.has(chave(u))), [todas, sel])
  const comSugestao = marcadas.filter((u) => u.sugestao)
  const resumo = useMemo(() => ({
    sem: todas.filter((u) => u.situacao === 'sem_contrato' || u.situacao === 'inexistente').length,
    nao: todas.filter((u) => u.situacao === 'nao_ativo').length,
    novas: todas.filter((u) => u.usada_para === 'OPERACIONAL' && u.placas > 0 && precisaCadastrar(u)).length,
  }), [todas, porNumero])

  const alterna = (u: FatUnidadeContrato) => setSel((s) => { const n = new Set(s); const k = chave(u); if (n.has(k)) n.delete(k); else n.add(k); return n })
  const todasFiltradas = lista.length > 0 && lista.every((u) => sel.has(chave(u)))
  const marcaTodas = () => setSel((s) => { const n = new Set(s); for (const u of lista) { if (todasFiltradas) n.delete(chave(u)); else n.add(chave(u)) } return n })

  const comSugestaoListadas = lista.filter((u) => u.sugestao)
  const marcaComSugestao = () => setSel((s) => { const n = new Set(s); for (const u of comSugestaoListadas) n.add(chave(u)); return n })

  const aplicar = useMutation({
    mutationFn: async (grupos: Array<{ contrato: string; unidades: FatUnidadeContrato[] }>) => {
      let un_ = 0; let it = 0
      for (const g of grupos) {
        const r = await vincularUnidades(g.unidades.map((u) => ({ cod_empresa: u.cod_empresa, cod_unidade: u.cod_unidade })), g.contrato, false, true, modo === 'acrescentar')
        un_ += r.unidades; it += r.itens
      }
      await recalcular(competencia)   // o contrato muda o agrupamento das placas; se o uso do mês não foi importado, só vincula
      return { un: un_, it }
    },
    onSuccess: async (r) => { await invalidarFaturamento(qc); toast(`${int(r.un)} unidade(s) vinculada(s) · ${int(r.it)} item(ns) atualizado(s) e faturamento recalculado`); setSel(new Set()); onFeito?.() },
    onError: (e) => toast(e instanceof Error ? e.message : 'Não foi possível vincular', 'error'),
  })
  // cadastra as unidades marcadas nos serviços que o contrato delas já tem: o contrato fixo da janela, ou o único contrato ativo/suspenso da unidade
  const alvoServicos = useMemo(() => {
    const m = new Map<string, FatUnidadeContrato[]>(); let sem = 0
    for (const u of marcadas) { const c = contratoFixo ?? (contratosComServico(u).length === 1 ? contratosComServico(u)[0] : null); if (c) m.set(c, [...(m.get(c) ?? []), u]); else sem += 1 }
    return { grupos: [...m.entries()], sem, total: marcadas.length - sem }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [marcadas, contratoFixo, porNumero])
  const cadastrarServicos = useMutation({
    mutationFn: async () => {
      let un_ = 0; let cri = 0; let srv = 0
      for (const [contrato, unidades] of alvoServicos.grupos) {
        const r = await aplicarServicosContrato(contrato, unidades.map((u) => ({ cod_empresa: u.cod_empresa, cod_unidade: u.cod_unidade })))
        un_ += r.unidades; cri += r.criados; srv = Math.max(srv, r.servicos)
      }
      await recalcular(competencia)
      return { un: un_, cri, srv }
    },
    onSuccess: async (r) => { await invalidarFaturamento(qc); toast(r.srv ? `${int(r.un)} unidade(s) cadastrada(s) nos serviços do contrato: ${int(r.cri)} item(ns) criado(s)` : 'O contrato ainda não tem serviços: cadastre o serviço no contrato primeiro'); setSel(new Set()); onFeito?.() },
    onError: (e) => toast(e instanceof Error ? e.message : 'Não foi possível cadastrar', 'error'),
  })
  const semContrato = useMutation({
    mutationFn: (sem: boolean) => definirSemContrato(marcadas.map((u) => ({ cod_empresa: u.cod_empresa, cod_unidade: u.cod_unidade })), sem),
    onSuccess: async (_n, sem) => { await invalidarFaturamento(qc); toast(sem ? `${int(marcadas.length)} unidade(s) concluída(s): sem contrato do Omie` : 'Marca “sem contrato” removida: voltam para as pendências'); setSel(new Set()) },
    onError: (e) => toast(e instanceof Error ? e.message : 'Não foi possível salvar', 'error'),
  })
  const vincularSelecionadas = () => aplicar.mutate([{ contrato: destino, unidades: marcadas }])
  const vincularSugestoes = () => {
    const m = new Map<string, FatUnidadeContrato[]>()
    for (const u of comSugestao) m.set(u.sugestao as string, [...(m.get(u.sugestao as string) ?? []), u])
    aplicar.mutate([...m.entries()].map(([contrato, unidades]) => ({ contrato, unidades })))
  }

  if (un.error) return <ErrorState error={un.error} retry={() => void un.refetch()} />
  const podeVincular = podeEditar && marcadas.length > 0 && !!contratoDestino
  return (
    <div className="space-y-3">
      {!contratoFixo && (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Stat label="Unidades sem contrato" value={int(resumo.sem)} tone={resumo.sem ? 'danger' : undefined} sub="com item ativo, sem contrato ou com contrato que não existe no Omie" onClick={() => setEscopo('pendentes')} />
          <Stat label="Contrato não ativo" value={int(resumo.nao)} sub="só sinalizado: unidade em contrato suspenso, cancelado ou inativo" onClick={() => setEscopo('todas')} />
          <Stat label="Novas a cadastrar" value={int(resumo.novas)} tone={resumo.novas ? 'brand' : undefined} sub="operacionais com placas, em contrato ativo ou suspenso, sem os serviços cadastrados (sem contrato = sem serviço)" onClick={() => setEscopo('novas')} />
          <Stat label="Contratos do Omie" value={int(contratos.filter((k) => k.situacao === 'Ativo').length)} sub={`ativos de ${int(contratos.length)} importados`} />
        </div>
      )}
      <Card className="space-y-3 p-3">
        <div className="flex flex-wrap items-end gap-3">
          {contratoFixo
            ? <div className="text-[13px]">Vincular ao contrato <b>{contratoFixo}</b>{contratoDestino?.cliente ? <> · {contratoDestino.cliente}</> : null}</div>
            : (
              <Field label="Contrato do Omie" hint={contratoDestino ? `${contratoDestino.cliente ?? ''} · ${contratoDestino.situacao}` : digitado ? 'Escolha um contrato da lista' : 'Digite o número ou o nome do cliente'}>
                <Input list="vu-contratos" value={digitado} onChange={(e) => setDigitado(e.target.value)} placeholder="2026/00123 ou cliente" className="w-96" aria-label="Contrato do Omie" />
                <datalist id="vu-contratos">{contratos.map((k) => <option key={k.numero} value={`${k.numero} — ${k.cliente ?? ''}`}>{rotuloContrato(k)}</option>)}</datalist>
              </Field>
            )}
          <Button variant="primary" disabled={!podeVincular} loading={aplicar.isPending} onClick={vincularSelecionadas}><Link2 className="size-4" aria-hidden />Vincular {marcadas.length ? `${int(marcadas.length)} unidade(s)` : 'unidades'}{destino ? ` ao ${destino}` : ''}</Button>
          <Button disabled={!podeEditar || !alvoServicos.total} loading={cadastrarServicos.isPending} onClick={() => cadastrarServicos.mutate()} title={`Cadastra as unidades marcadas em cada serviço que o contrato delas já tem, com o mesmo modo e preço. Quem já tem o serviço não é alterado.${alvoServicos.sem ? ` ${alvoServicos.sem} marcada(s) sem contrato ativo/suspenso único ficam de fora.` : ''}`}>Cadastrar nos serviços do contrato ({int(alvoServicos.total)})</Button>
          <Button disabled={!podeEditar || !comSugestao.length} loading={aplicar.isPending} onClick={vincularSugestoes} title="Cada unidade marcada vai para o contrato sugerido na linha"><Wand2 className="size-4" aria-hidden />Usar as sugestões ({int(comSugestao.length)})</Button>
          {!contratoFixo && podeEditar && <Button onClick={() => setImportando(true)} title="Preenche as unidades pendentes pela planilha da BASE (coluna Código contrato)"><FileSpreadsheet className="size-4" aria-hidden />Importar planilha de vínculos</Button>}
          {!contratoFixo && <Button disabled={!podeEditar || !marcadas.length} loading={semContrato.isPending} onClick={() => semContrato.mutate(true)} title="A unidade realmente não tem contrato do Omie: fica concluída e sai das pendências">Sem contrato do Omie (concluído)</Button>}
          {!contratoFixo && marcadas.some((u) => u.situacao === 'sem_vinculo') && <Button variant="ghost" loading={semContrato.isPending} onClick={() => semContrato.mutate(false)}>Desfazer “sem contrato”</Button>}
          {contratoDestino && contratoDestino.situacao !== 'Ativo' && <Badge tone="warn" title="Só sinalizado: pode vincular normalmente">contrato {contratoDestino.situacao.toLowerCase()} no Omie (só sinalizado)</Badge>}
        </div>
        <div className="flex flex-wrap items-center gap-3 text-[12.5px] text-ink-600">
          <Segmented<'acrescentar' | 'mover'> ariaLabel="Como vincular" value={modo} onChange={setModo} options={[{ value: 'acrescentar', label: 'Acrescentar contrato' }, { value: 'mover', label: 'Mover para este contrato' }]} />
          <span>{modo === 'acrescentar' ? 'A unidade fica também neste contrato (pode ter mais de um). Só os itens sem contrato ou com contrato que não existe no Omie passam para ele (contrato suspenso ou cancelado é só sinalizado).' : 'A unidade deixa os outros contratos e os seus itens passam para este.'} A unidade sem item só guarda o vínculo, que vale para os serviços cadastrados depois.</span>
        </div>
      </Card>
      <div className="flex flex-wrap items-center gap-2">
        <Segmented<Escopo> ariaLabel="Unidades" value={escopo} onChange={(v) => { setEscopo(v); setLimite(150) }} options={[{ value: 'pendentes', label: 'Pendentes' }, { value: 'novas', label: 'Novas do consolidado' }, { value: 'concluidas', label: 'Sem contrato (concluídas)' }, { value: 'dispensadas', label: 'POC / internas' }, { value: 'todas', label: 'Todas' }]} />
        <div className="relative"><Search className="pointer-events-none absolute left-2.5 top-2.5 size-4 text-ink-400" aria-hidden /><Input value={busca} onChange={(e) => { setBusca(e.target.value); setLimite(150) }} placeholder="Empresa, unidade ou contrato" className="w-64 pl-8" aria-label="Buscar unidade" /></div>
        <Input list="vu-empresas" value={empresaTxt} onChange={(e) => { setEmpresaTxt(e.target.value); setLimite(150) }} placeholder="Código ou nome da empresa" className="w-56" aria-label="Filtrar pela empresa (código do Opslog)" title="Escolha a empresa pelo código: a lista mostra todas as unidades dela e dá para selecionar todas de uma vez" />
        <datalist id="vu-empresas">{empresas.map((e) => <option key={e.cod} value={`#${e.cod} — ${e.nome}`}>{e.n} un.</option>)}</datalist>
        <Input list="vu-contratos-atuais" value={contratoTxt} onChange={(e) => { setContratoTxt(e.target.value); setLimite(150) }} placeholder="Unidades de um contrato" className="w-48" aria-label="Filtrar pelo contrato atual das unidades" title="Mostra todas as unidades que já estão neste contrato" />
        <datalist id="vu-contratos-atuais">{contratos.map((k) => <option key={k.numero} value={`${k.numero} — ${k.cliente ?? ''}`}>{rotuloContrato(k)}</option>)}</datalist>
        {filtrandoGrupo && <Button size="sm" variant="ghost" onClick={() => { setEmpresaTxt(''); setContratoTxt('') }}>Limpar empresa/contrato</Button>}
        <label className="flex items-center gap-1.5 text-[12.5px] text-ink-600"><input type="checkbox" className="size-4 accent-brand-600" checked={soOperacionais} onChange={(e) => setSoOperacionais(e.target.checked)} />Novas: só as que faltam cadastrar (operacionais com placas)</label>
        <span className="ml-auto text-[13px] text-ink-500">{int(lista.length)} unidades · {int(marcadas.length)} marcadas</span>
        <Button onClick={marcaTodas} disabled={!lista.length}>{todasFiltradas ? 'Desmarcar as listadas' : empresaAlvo ? `Selecionar as ${int(lista.length)} unidades da empresa #${empresaAlvo.cod}` : contratoAlvoOk ? `Selecionar as ${int(lista.length)} unidades do contrato ${contratoAlvo}` : 'Selecionar todas as listadas'}</Button>
        <Button disabled={!comSugestaoListadas.length} onClick={marcaComSugestao} title="Marca as unidades listadas que já têm contrato sugerido (código da empresa, outras unidades ou nome do cliente); depois use “Usar as sugestões”">Marcar as {int(comSugestaoListadas.length)} com sugestão</Button>
        <Button variant="ghost" disabled={!marcadas.length} onClick={() => setSel(new Set())}>Limpar seleção</Button>
      </div>
      <Card className="overflow-hidden">
        {un.isLoading ? <Spinner /> : !lista.length ? <Empty title="Nenhuma unidade neste filtro">{filtrandoGrupo ? 'A empresa ou o contrato escolhido não tem unidades com este texto de busca.' : escopo === 'pendentes' ? 'Todas as unidades com item ativo já estão em contrato ativo do Omie.' : 'Importe o consolidado do mês e o relatório de serviços do Omie.'}</Empty> : (
          <div className="max-h-[560px] overflow-auto">
            <table className="w-full text-[13px]">
              <thead className="sticky top-0 z-10"><tr className="border-b border-ink-100 bg-brand-25">
                <th className={th} aria-label="Selecionar" /><th className={th}>Empresa</th><th className={th}>Unidade</th><th className={cn(th, 'text-right')}>Placas</th><th className={th}>Situação</th><th className={th}>Contrato(s) hoje</th><th className={th}>Sugestão</th>
              </tr></thead>
              <tbody>
                {lista.slice(0, limite).map((u) => {
                  const s = SIT[u.situacao]
                  return (
                    <tr key={chave(u)} onClick={() => alterna(u)} className={cn('cursor-pointer border-b border-ink-100 hover:bg-brand-25', sel.has(chave(u)) && 'bg-brand-50')}>
                      <td className={cn(td, 'w-8')}><input type="checkbox" className="size-4 accent-brand-600" checked={sel.has(chave(u))} onChange={() => alterna(u)} onClick={(e) => e.stopPropagation()} aria-label={`Selecionar ${u.unidade ?? ''}`} /></td>
                      <td className={cn(td, 'font-medium')}>{u.empresa ?? '—'}<button type="button" className="ml-1 text-[11px] text-ink-400 hover:text-brand-700 hover:underline" title="Listar todas as unidades desta empresa" onClick={(e) => { e.stopPropagation(); setEmpresaTxt(`#${u.cod_empresa} — ${u.empresa ?? 'sem nome'}`); setLimite(150) }}>#{u.cod_empresa}</button></td>
                      <td className={td}>{u.unidade ?? '—'}<span className="ml-1 text-[11px] text-ink-400">#{u.cod_unidade}</span>{u.nova && <Badge tone="brand" className="ml-1.5" title="Veio no consolidado e ainda não tem serviço cadastrado">nova</Badge>}{u.nova && u.usada_para && u.usada_para !== 'OPERACIONAL' && <Badge tone="neutral" className="ml-1">{u.usada_para.toLowerCase()}</Badge>}</td>
                      <td className={cn(td, 'tabular text-right')}>{int(u.placas)}</td>
                      <td className={td}><Badge tone={s.tom} title={s.dica}>{s.rotulo}</Badge></td>
                      <td className={cn(td, 'tabular text-[12px] text-ink-600')}>{u.contratos.length ? u.contratos.map((c) => { const s = porNumero.get(c)?.situacao; return <span key={c} className="mr-1.5 inline-block whitespace-nowrap">{c}{s && s !== 'Ativo' && <Badge tone="warn" className="ml-1" title="Só sinalizado: a unidade pode ficar em contrato que não está ativo">{s.toLowerCase()}</Badge>}</span> }) : '—'}</td>
                      <td className={cn(td, 'text-[12px]')}>{u.sugestao ? <span title={u.sugestao_motivo ?? ''}><b className="tabular">{u.sugestao}</b><span className="block text-[11px] text-ink-500">{u.sugestao_motivo}</span></span> : <span className="text-ink-400">—</span>}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
            {lista.length > limite && <div className="p-3 text-center"><Button size="sm" onClick={() => setLimite((l) => l + 300)}>Mostrar mais ({int(lista.length - limite)} restantes)</Button></div>}
          </div>
        )}
      </Card>
      {!contratoFixo && <ImportarVinculos open={importando} onClose={() => setImportando(false)} competencia={competencia} unidades={todas} />}
    </div>
  )
}

/** Botão e janela “Selecionar unidades” de um contrato: escolhe unidades (inclusive as novas do consolidado) e as vincula a este contrato. */
export function SelecionarUnidadesDoContrato({ competencia, contrato }: { competencia: string; contrato: string }) {
  const [aberto, setAberto] = useState(false)
  return (
    <>
      <Button size="sm" onClick={() => setAberto(true)}><Link2 className="size-3.5" aria-hidden />Selecionar unidades</Button>
      <Modal open={aberto} onClose={() => setAberto(false)} size="lg" title={`Unidades do contrato ${contrato}`}>
        <VincularUnidades competencia={competencia} podeEditar contratoFixo={contrato} escopoInicial="todas" onFeito={() => setAberto(false)} />
      </Modal>
    </>
  )
}
