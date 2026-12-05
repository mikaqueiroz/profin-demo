import { useMemo, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { CalendarClock, Pencil } from 'lucide-react'
import { salvarDatasContrato, salvarOmieContrato, salvarOmieServico, salvarPadraoServico, salvarPadroesOmie, useDatasContrato, useOmieContrato, useOmieServico, usePadroesOmie, usePadroesServico, type DatasContrato } from '@/data/omiePadroes'
import { useCatalogoServicos } from '@/features/faturamento/CampoServico'
import { useStatusEnvioContrato } from '@/data/omieEnvio'
import { Badge, Button, Field, Input, Modal, Select, Spinner } from '@/components/ui'
import { useToast } from '@/components/Toast'
import { CAMPOS_OMIE, origemOmie, valorOmie, type CampoOmie, type NivelOmie, type ValoresOmie } from '@/lib/omieCampos'
import { cn, dateBR, int } from '@/lib/format'

const txt = (v: unknown) => (v == null ? '' : String(v))
const dias = (n: number | null) => (n == null ? '' : n < 0 ? `${-n} dia(s) atrás` : n === 0 ? 'hoje' : `em ${int(n)} dia(s)`)

// ── Datas de renovação e de reajuste ──
export function DatasContratoCard({ numero, podeEditar }: { numero: string; podeEditar: boolean }) {
  const q = useDatasContrato(numero)
  const [editando, setEditando] = useState(false)
  const d = q.data
  if (!d) return null
  return (
    <div className="space-y-2 rounded-xl border border-ink-100 p-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[11px] font-semibold uppercase tracking-wide text-ink-500">Datas do contrato</span>
        <Badge tone={d.em_prazo_inicial ? 'brand' : 'neutral'} title="Depois do prazo inicial as renovações são prorrogação automática (sem assinatura e mantendo os serviços)">{d.em_prazo_inicial ? 'no prazo inicial' : 'em prorrogação'}</Badge>
        {podeEditar && <Button size="sm" className="ml-auto" onClick={() => setEditando(true)}><Pencil className="size-3.5" aria-hidden />Editar datas</Button>}
      </div>
      <div className="grid gap-x-4 gap-y-2 sm:grid-cols-4">
        <Dato rotulo="Fim do prazo inicial" valor={d.prazo_inicial_fim ? dateBR(d.prazo_inicial_fim) : '—'} sub={`${d.prazo_inicial_meses} meses`} />
        <Dato rotulo="Próxima renovação" valor={d.proxima_renovacao ? dateBR(d.proxima_renovacao) : '—'} sub={`${dias(d.dias_renovacao)} · prorrogação de ${d.renovacao_meses} meses`} destaque={d.dias_renovacao != null && d.dias_renovacao <= 30} />
        <Dato rotulo="Próximo reajuste" valor={d.proximo_reajuste ? dateBR(d.proximo_reajuste) : '—'} sub={`${dias(d.dias_reajuste)} · a cada ${d.reajuste_meses} meses`} destaque={d.dias_reajuste != null && d.dias_reajuste <= 30} />
        <Dato rotulo="Último reajuste" valor={d.ultimo_reajuste ? dateBR(d.ultimo_reajuste) : '—'} sub={d.reajuste_base ? `data-base ${dateBR(d.reajuste_base)}` : undefined} />
      </div>
      <p className="text-[12px] text-ink-500">Renovação é o fim do prazo do contrato; reajuste é o aniversário do preço (índice). Avisar o cliente até <b>{d.avisar_ate ? dateBR(d.avisar_ate) : '—'}</b> ({d.aviso_dias} dias antes da renovação).</p>
      {editando && <DatasModal numero={numero} d={d} onClose={() => setEditando(false)} />}
    </div>
  )
}
const Dato = ({ rotulo, valor, sub, destaque }: { rotulo: string; valor: string; sub?: string; destaque?: boolean }) => (
  <div><div className="text-[11px] text-ink-500">{rotulo}</div><div className={cn('tabular text-[14px] font-semibold', destaque && 'text-orange-700')}>{valor}</div>{sub && <div className="text-[11.5px] text-ink-500">{sub}</div>}</div>
)

function DatasModal({ numero, d, onClose }: { numero: string; d: DatasContrato; onClose: () => void }) {
  const qc = useQueryClient(); const toast = useToast()
  const [v, setV] = useState({ prazo: String(d.prazo_inicial_meses), renov: String(d.renovacao_meses), reaj: String(d.reajuste_meses), base: d.reajuste_base ?? '', ult: d.ultimo_reajuste ?? '', aviso: String(d.aviso_dias) })
  const set = (x: Partial<typeof v>) => setV((o) => ({ ...o, ...x }))
  const n = (s: string) => (s.trim() === '' ? null : Number(s))
  const salva = useMutation({
    mutationFn: () => salvarDatasContrato(numero, { prazo_inicial_meses: n(v.prazo), renovacao_meses: n(v.renov), reajuste_meses: n(v.reaj), reajuste_base: v.base || null, ultimo_reajuste_em: v.ult || null, aviso_dias: n(v.aviso) }),
    onSuccess: async () => { await qc.invalidateQueries({ queryKey: ['contratos'] }); toast('Datas do contrato salvas'); onClose() },
    onError: (e) => toast(e instanceof Error ? e.message : 'Não foi possível salvar', 'error'),
  })
  return (
    <Modal open onClose={onClose} size="md" title={`Datas do contrato ${numero}`} footer={<><Button onClick={onClose}>Cancelar</Button><Button variant="primary" loading={salva.isPending} onClick={() => salva.mutate()}>Salvar datas</Button></>}>
      <div className="space-y-3 text-[13px]">
        <p className="flex items-start gap-2 rounded-lg border border-ink-100 bg-brand-25 p-2.5 text-ink-700"><CalendarClock className="mt-0.5 size-4 shrink-0" aria-hidden /><span>A <b>renovação</b> é o fim do prazo (inicial e depois prorrogações de igual período). O <b>reajuste</b> é o aniversário do preço: a data-base mais a periodicidade. São datas diferentes e ficam só no ProFin.</span></p>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Prazo inicial (meses)" hint="A partir da vigência inicial"><Input inputMode="numeric" value={v.prazo} onChange={(e) => set({ prazo: e.target.value.replace(/\D/g, '') })} /></Field>
          <Field label="Prorrogação (meses)" hint="Renovação automática"><Input inputMode="numeric" value={v.renov} onChange={(e) => set({ renov: e.target.value.replace(/\D/g, '') })} /></Field>
          <Field label="Aviso (dias antes)" hint="De não renovação e reajuste"><Input inputMode="numeric" value={v.aviso} onChange={(e) => set({ aviso: e.target.value.replace(/\D/g, '') })} /></Field>
          <Field label="Data-base do reajuste" hint="Vazio = vigência inicial"><Input type="date" value={v.base} onChange={(e) => set({ base: e.target.value })} /></Field>
          <Field label="Reajuste a cada (meses)"><Input inputMode="numeric" value={v.reaj} onChange={(e) => set({ reaj: e.target.value.replace(/\D/g, '') })} /></Field>
          <Field label="Último reajuste" hint="Vazio = o último ciclo de renovação"><Input type="date" value={v.ult} onChange={(e) => set({ ult: e.target.value })} /></Field>
        </div>
      </div>
    </Modal>
  )
}

// ── Formulário dos campos do Omie (padrão, contrato ou serviço) ──
function CamposForm({ niveis, valores, onChange, fallback }: { niveis: NivelOmie[]; valores: Record<string, string>; onChange: (k: string, v: string) => void; fallback?: (c: CampoOmie) => string }) {
  const grupos = useMemo(() => {
    const m = new Map<string, CampoOmie[]>()
    for (const c of CAMPOS_OMIE.filter((x) => niveis.includes(x.nivel))) m.set(c.grupo, [...(m.get(c.grupo) ?? []), c])
    return [...m.entries()]
  }, [niveis])
  return (
    <div className="space-y-4 text-[13px]">
      {grupos.map(([g, campos]) => (
        <section key={g}>
          <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-ink-500">{g}</h3>
          <div className="grid gap-3 sm:grid-cols-3">
            {campos.map((c) => {
              const f = fallback?.(c) ?? ''
              return (
                <Field key={c.key} label={c.rotulo} hint={c.dica}>
                  {c.tipo === 'sn' || c.tipo === 'lista'
                    ? <Select value={valores[c.key] ?? ''} onChange={(e) => onChange(c.key, e.target.value)}><option value="">{f ? `— padrão: ${f} —` : '—'}</option>{(c.opcoes ?? []).map((o) => <option key={o}>{o}</option>)}</Select>
                    : <Input value={valores[c.key] ?? ''} placeholder={f ? `padrão: ${f}` : undefined} inputMode={c.tipo === 'numero' ? 'decimal' : undefined} onChange={(e) => onChange(c.key, e.target.value)} />}
                </Field>
              )
            })}
          </div>
        </section>
      ))}
    </div>
  )
}
const paraTexto = (v: ValoresOmie | undefined) => Object.fromEntries(Object.entries(v ?? {}).map(([k, x]) => [k, txt(x)]))
const diff = (atual: Record<string, string>, ini: Record<string, string>): ValoresOmie => { const p: ValoresOmie = {}; for (const k of new Set([...Object.keys(atual), ...Object.keys(ini)])) if ((atual[k] ?? '') !== (ini[k] ?? '')) p[k] = atual[k] ?? ''; return p }

/** Padrão da Prometa para a planilha do Omie: vale para todo contrato e serviço que não tenha exceção. */
export function PadroesOmieModal({ onClose }: { onClose: () => void }) {
  const q = usePadroesOmie()
  const [aba, setAba] = useState<'geral' | 'servico'>('geral')
  return (
    <Modal open onClose={onClose} size="xl" title="Padrões do Omie">
      <div role="tablist" className="mb-3 flex gap-1 border-b border-ink-100">
        {([['geral', 'Padrão geral (todos os contratos)'], ['servico', 'Por serviço (implantação e outros)']] as const).map(([k, r]) => (
          <button key={k} role="tab" aria-selected={aba === k} onClick={() => setAba(k)} className={cn('-mb-px border-b-2 px-3 py-1.5 text-[12.5px] font-medium', aba === k ? 'border-brand-600 text-brand-700' : 'border-transparent text-ink-500 hover:text-ink-800')}>{r}</button>))}
      </div>
      {q.isLoading || !q.data ? <Spinner /> : aba === 'geral' ? <FormularioPadroes ini={paraTexto(q.data)} onClose={onClose} /> : <PadroesPorServico padroes={q.data} onClose={onClose} />}
    </Modal>
  )
}

/** Padrão por código de serviço: a implantação, por exemplo, tem código de serviço, LC116 e retenções diferentes do resto. */
function PadroesPorServico({ padroes, onClose }: { padroes: ValoresOmie; onClose: () => void }) {
  const catalogo = useCatalogoServicos(); const q = usePadroesServico()
  const [codigo, setCodigo] = useState('SRV00010')
  const existentes = q.data ?? {}
  const nome = catalogo.find((c) => c.codigo === codigo)?.nome
  return (
    <div className="space-y-3 text-[13px]">
      <p className="rounded-lg border border-ink-100 bg-brand-25 p-2.5 text-ink-700">Dados fiscais que mudam de um serviço para outro (por exemplo, a <b>implantação</b>, SRV00010). Só o que for diferente do padrão geral; na planilha vale: exceção do serviço no contrato, depois este padrão, depois o geral.</p>
      <div className="flex flex-wrap items-end gap-2">
        <Field label="Serviço" className="w-96"><Select value={codigo} onChange={(e) => setCodigo(e.target.value)}>{catalogo.map((c) => <option key={c.codigo} value={c.codigo}>{c.codigo} · {c.nome}{existentes[c.codigo] ? ' ✓' : ''}</option>)}{!catalogo.some((c) => c.codigo === codigo) && <option value={codigo}>{codigo}</option>}</Select></Field>
        <span className="pb-2 text-ink-500">{Object.keys(existentes).length ? 'Com padrão próprio: ' + Object.keys(existentes).join(', ') : 'Nenhum serviço com padrão próprio ainda.'}</span>
      </div>
      {q.isLoading ? <Spinner /> : <FormularioServico key={codigo} codigo={codigo} nome={nome} padroes={padroes} ini={paraTexto(existentes[codigo])} onClose={onClose} />}
    </div>
  )
}
function FormularioServico({ codigo, nome, padroes, ini, onClose }: { codigo: string; nome?: string; padroes: ValoresOmie; ini: Record<string, string>; onClose: () => void }) {
  const qc = useQueryClient(); const toast = useToast()
  const [v, setV] = useState(ini)
  const p = diff(v, ini)
  const salva = useMutation({
    mutationFn: () => salvarPadraoServico(codigo, p),
    onSuccess: async () => { await qc.invalidateQueries({ queryKey: ['omie'] }); toast('Padrão do serviço ' + codigo + ' salvo') },
    onError: (e) => toast(e instanceof Error ? e.message : 'Não foi possível salvar', 'error'),
  })
  return (
    <div className="space-y-4">
      <CamposForm niveis={['servico']} valores={v} onChange={(k, x) => setV((o) => ({ ...o, [k]: x }))} fallback={(c) => txt(padroes[c.key])} />
      <div className="flex items-center justify-end gap-2 border-t border-ink-100 pt-3">
        <span className="mr-auto text-[13px] text-ink-500">{codigo}{nome ? ' · ' + nome : ''}: {Object.keys(p).length ? Object.keys(p).length + ' campo(s) alterado(s)' : 'nada alterado'}</span>
        <Button onClick={onClose}>Fechar</Button><Button variant="primary" loading={salva.isPending} disabled={!Object.keys(p).length} onClick={() => salva.mutate()}>Salvar padrão do serviço</Button>
      </div>
    </div>
  )
}
function FormularioPadroes({ ini, onClose }: { ini: Record<string, string>; onClose: () => void }) {
  const qc = useQueryClient(); const toast = useToast()
  const [v, setV] = useState(ini)
  const p = diff(v, ini)
  const salva = useMutation({
    mutationFn: () => salvarPadroesOmie(p),
    onSuccess: async () => { await qc.invalidateQueries({ queryKey: ['omie'] }); toast('Padrões do Omie salvos'); onClose() },
    onError: (e) => toast(e instanceof Error ? e.message : 'Não foi possível salvar', 'error'),
  })
  return (
    <div className="space-y-4">
      <p className="rounded-lg border border-ink-100 bg-brand-25 p-2.5 text-[13px] text-ink-700">O que o modelo de contratos do Omie (v1.5.1) exige e que é igual para a maioria dos contratos. Cada contrato e cada serviço pode ter uma <b>exceção</b>; na planilha vale serviço, depois contrato, depois este padrão.</p>
      <CamposForm niveis={['contrato', 'servico']} valores={v} onChange={(k, x) => setV((o) => ({ ...o, [k]: x }))} />
      <div className="flex items-center justify-end gap-2 border-t border-ink-100 pt-3">
        <span className="mr-auto text-[13px] text-ink-500">{Object.keys(p).length ? `${Object.keys(p).length} campo(s) alterado(s)` : 'Nada alterado'}</span>
        <Button onClick={onClose}>Cancelar</Button><Button variant="primary" loading={salva.isPending} disabled={!Object.keys(p).length} onClick={() => salva.mutate()}>Salvar padrões</Button>
      </div>
    </div>
  )
}

/** Exceções do contrato (contrato inteiro) ou de um serviço dele: só o que for diferente do padrão. */
export function ExcecaoOmieModal({ contrato, codigo, produto, onClose }: { contrato: string; codigo?: string; produto?: string | null; onClose: () => void }) {
  const padroes = usePadroesOmie(); const qContrato = useOmieContrato(contrato); const qServico = useOmieServico(contrato, codigo ?? null); const qSrv = usePadroesServico()
  const carregando = padroes.isLoading || qContrato.isLoading || qSrv.isLoading || (!!codigo && qServico.isLoading)
  return (
    <Modal open onClose={onClose} size="xl" title={codigo ? `Dados fiscais do serviço ${codigo} · contrato ${contrato}` : `Dados do Omie do contrato ${contrato}`}>
      {carregando || !padroes.data ? <Spinner /> : <FormularioExcecao contrato={contrato} codigo={codigo} produto={produto} padroes={padroes.data} padraoSrv={codigo ? qSrv.data?.[codigo] : undefined} doContrato={qContrato.data ?? {}} doServico={qServico.data ?? {}} onClose={onClose} />}
    </Modal>
  )
}
function FormularioExcecao({ contrato, codigo, produto, padroes, padraoSrv, doContrato, doServico, onClose }: { contrato: string; codigo?: string; produto?: string | null; padroes: ValoresOmie; padraoSrv?: ValoresOmie; doContrato: ValoresOmie; doServico: ValoresOmie; onClose: () => void }) {
  const qc = useQueryClient(); const toast = useToast()
  const nivel: NivelOmie = codigo ? 'servico' : 'contrato'
  const ini = useMemo(() => paraTexto(codigo ? doServico : doContrato), [codigo, doContrato, doServico])
  const [v, setV] = useState(ini)
  const p = diff(v, ini)
  const salva = useMutation({
    mutationFn: () => (codigo ? salvarOmieServico(contrato, codigo, p) : salvarOmieContrato(contrato, p)),
    onSuccess: async () => { await qc.invalidateQueries({ queryKey: ['contratos'] }); toast('Dados do Omie salvos'); onClose() },
    onError: (e) => toast(e instanceof Error ? e.message : 'Não foi possível salvar', 'error'),
  })
  // o que valeria sem a exceção deste nível: contrato (no serviço) ou padrão
  const fallback = (c: CampoOmie) => txt(codigo ? valorOmie(c.key, padroes, doContrato, undefined, padraoSrv) : padroes[c.key])
  return (
    <div className="space-y-4">
      <p className="rounded-lg border border-ink-100 bg-brand-25 p-2.5 text-[13px] text-ink-700">
        {codigo ? <>Só o que for <b>diferente</b> para o serviço {codigo}{produto ? ` (${produto})` : ''}; vazio usa o do contrato ou o padrão do Omie.</> : <>Só o que for <b>diferente</b> neste contrato; vazio usa o padrão do Omie. As alíquotas e códigos fiscais são por serviço (botão “Dados fiscais” em cada serviço).</>}
      </p>
      <CamposForm niveis={[nivel]} valores={v} onChange={(k, x) => setV((o) => ({ ...o, [k]: x }))} fallback={fallback} />
      <div className="flex items-center justify-end gap-2 border-t border-ink-100 pt-3">
        <span className="mr-auto text-[13px] text-ink-500">{Object.keys(p).length ? `${Object.keys(p).length} campo(s) alterado(s)` : 'Nada alterado'}</span>
        <Button onClick={onClose}>Cancelar</Button><Button variant="primary" loading={salva.isPending} disabled={!Object.keys(p).length} onClick={() => salva.mutate()}>Salvar</Button>
      </div>
    </div>
  )
}

/** Resumo na ficha do contrato: quantos dados do Omie o contrato tem de exceção e quais valores valem. */
export function DadosOmieCard({ numero, podeEditar }: { numero: string; podeEditar: boolean }) {
  const padroes = usePadroesOmie(); const q = useOmieContrato(numero); const envio = useStatusEnvioContrato(numero)
  const [aberto, setAberto] = useState(false)
  if (!padroes.data || q.data == null) return null
  const campos = CAMPOS_OMIE.filter((c) => c.nivel === 'contrato')
  const proprios = campos.filter((c) => origemOmie(c.key, padroes.data as ValoresOmie, q.data) === 'contrato')
  const faltam = ['conta_corrente', 'dias_vencimento'].filter((k) => !txt(valorOmie(k, padroes.data as ValoresOmie, q.data)))
  return (
    <div className="space-y-1.5 rounded-xl border border-ink-100 p-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[11px] font-semibold uppercase tracking-wide text-ink-500">Dados para o Omie</span>
        <Badge tone={proprios.length ? 'brand' : 'neutral'}>{proprios.length ? `${proprios.length} exceção(ões) do contrato` : 'usa os padrões'}</Badge>
        {envio.data && <Badge tone={envio.data.situacao === 'enviado' ? 'ok' : envio.data.situacao === 'alterado' ? 'info' : 'neutral'} title="Comparado com o último envio confirmado ao Omie">{envio.data.situacao === 'nunca' ? 'nunca enviado ao Omie' : envio.data.situacao === 'alterado' ? `alterado desde o envio de ${dateBR((envio.data.enviado_em ?? '').slice(0, 10))}` : `enviado ao Omie em ${dateBR((envio.data.enviado_em ?? '').slice(0, 10))}`}</Badge>}
        {faltam.length > 0 && <Badge tone="info" title="Obrigatórios do Omie ainda sem valor (defina em Contratos › Padrões do Omie)">falta {faltam.map((k) => CAMPOS_OMIE.find((c) => c.key === k)?.rotulo.toLowerCase()).join(' e ')}</Badge>}
        {podeEditar && <Button size="sm" className="ml-auto" onClick={() => setAberto(true)}><Pencil className="size-3.5" aria-hidden />Editar dados do Omie</Button>}
      </div>
      {proprios.length > 0 && <p className="text-[12.5px] text-ink-600">{proprios.map((c) => `${c.rotulo}: ${txt(q.data?.[c.key])}`).join(' · ')}</p>}
      {aberto && <ExcecaoOmieModal contrato={numero} onClose={() => setAberto(false)} />}
    </div>
  )
}
