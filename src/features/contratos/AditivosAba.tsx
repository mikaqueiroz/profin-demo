import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Pencil, Plus, Trash2 } from 'lucide-react'
import {
  CNH_PADRAO, cancelarImplantacao, compensarAditivo, excluirAditivo, excluirImplantacao, faturarImplantacao, FICI_PADRAO, registrarIndicacoes, reabrirImplantacao, salvarAditivo, salvarCondutor, salvarImplantacao, SITUACAO_IMPLANTACAO, STATUS_IMPLANTACAO, TIPO_ADITIVO,
  useAditivos, useAditivosCreditos, useCondutor, useImplantacoes, useIndicacoes, type Aditivo, type Implantacao, type TipoAditivo, type TipoImplantacao,
} from '@/data/contratoExtras'
import { Badge, Button, Field, Input, Modal, Select, Spinner } from '@/components/ui'
import { useToast } from '@/components/Toast'
import { brl, competenciaLabel, dateBR, int } from '@/lib/format'
import { confirmar, perguntar } from '@/components/Dialogo'

const num = (s: string) => { const t = s.trim().replace(',', '.'); if (t === '') return null; const n = Number(t); return Number.isFinite(n) ? n : null }
const mesParaData = (m: string) => (m ? `${m}-01` : null)
const dataParaMes = (d: string | null) => (d ? d.slice(0, 7) : '')
const Titulo = ({ children, dica }: { children: React.ReactNode; dica?: string }) => <div className="flex items-baseline gap-2"><h3 className="text-[12px] font-semibold uppercase tracking-wide text-ink-500">{children}</h3>{dica && <span className="text-[12px] text-ink-400">{dica}</span>}</div>

/** Aba da ficha: aditivos e distratos, implantação (cobrança única) e indicações de condutor do contrato. */
export function AditivosAba({ numero, podeEditar }: { numero: string; podeEditar: boolean }) {
  return (
    <div className="space-y-6">
      <Aditivos numero={numero} podeEditar={podeEditar} />
      <Implantacao numero={numero} podeEditar={podeEditar} />
      <Condutor numero={numero} podeEditar={podeEditar} />
    </div>
  )
}

// ── Aditivos e distratos ──
function Aditivos({ numero, podeEditar }: { numero: string; podeEditar: boolean }) {
  const qc = useQueryClient(); const toast = useToast()
  const lista = useAditivos(numero); const creditos = useAditivosCreditos(numero)
  const [form, setForm] = useState<Aditivo | 'novo' | null>(null)
  const invalida = () => { void qc.invalidateQueries({ queryKey: ['contratos', 'aditivos', numero] }); void qc.invalidateQueries({ queryKey: ['contratos', 'aditivos-creditos', numero] }) }
  const exclui = useMutation({ mutationFn: (id: number) => excluirAditivo(id), onSuccess: () => { invalida(); toast('Aditivo excluído') }, onError: (e) => toast(e instanceof Error ? e.message : 'Não foi possível excluir', 'error') })
  const compensa = useMutation({ mutationFn: ({ id, desfazer }: { id: number; desfazer: boolean }) => compensarAditivo(id, desfazer), onSuccess: invalida, onError: (e) => toast(e instanceof Error ? e.message : 'Não foi possível salvar', 'error') })
  const pendentes = (creditos.data ?? []).filter((c) => !c.compensado_em && c.valor_a_compensar > 0)
  return (
    <section className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <Titulo dica="termos assinados depois do contrato principal">Aditivos e distratos</Titulo>
        {podeEditar && <Button size="sm" onClick={() => setForm('novo')}><Plus className="size-3.5" aria-hidden />Registrar aditivo ou distrato</Button>}
      </div>
      {pendentes.map((c) => (
        <div key={c.aditivo_id} className="space-y-1 rounded-xl border border-orange-200 bg-orange-50/60 p-3 text-[12.5px]">
          <p><b>Distrato com efeito desde {competenciaLabel(c.competencia_inicio)}:</b> {int(c.meses_faturados)} mês(es) já faturado(s){c.valor_mensal != null ? ` × ${brl(c.valor_mensal)}` : ''} = <b>{brl(c.valor_a_compensar)}</b> a cancelar, restituir ou compensar na fatura seguinte.</p>
          {c.notas.length > 0
            ? <ul className="list-disc pl-5 text-ink-700">{c.notas.map((n, i) => <li key={i}>NF {n.nota_fiscal ?? 's/n'} · emitida {n.emissao ? dateBR(n.emissao) : '—'} · {brl(n.valor)} · {n.situacao}</li>)}</ul>
            : <p className="text-ink-600">Nenhuma nota do contrato emitida desde essa competência.</p>}
          {podeEditar && <Button size="sm" loading={compensa.isPending} onClick={() => compensa.mutate({ id: c.aditivo_id, desfazer: false })}>Marcar como tratado</Button>}
        </div>
      ))}
      {lista.isLoading ? <Spinner /> : !(lista.data ?? []).length ? <p className="text-[13px] text-ink-500">Nenhum aditivo ou distrato registrado.</p> : (
        <ul className="space-y-2">
          {(lista.data ?? []).map((a) => (
            <li key={a.id} className="flex flex-wrap items-start gap-3 rounded-xl border border-ink-100 p-3 text-[13px]">
              <Badge tone={a.tipo === 'distrato' ? 'danger' : a.tipo === 'inclusao' ? 'brand' : 'neutral'}>{TIPO_ADITIVO[a.tipo]}</Badge>
              <div className="min-w-0 flex-1 space-y-0.5">
                <p className="font-medium">{a.servicos ?? (lista.data ?? []).find((x) => x.id === a.aditivo_ref)?.servicos ?? '—'}{a.valor_mensal != null && <span className="ml-2 tabular text-ink-600">{brl(a.valor_mensal)}/mês</span>}</p>
                <p className="text-[12px] text-ink-500">
                  {a.assinado_em ? `assinado em ${dateBR(a.assinado_em)}` : 'sem data de assinatura'}
                  {a.competencia_inicio ? ` · ${a.tipo === 'distrato' ? 'sem efeito desde' : 'cobrança a partir de'} ${competenciaLabel(a.competencia_inicio)}` : ''}
                  {a.documento ? ` · documento ${a.documento}` : ''}
                </p>
                {a.observacao && <p className="text-[12px] text-ink-600">{a.observacao}</p>}
                {a.tipo === 'distrato' && (a.compensado_em ? <p className="text-[12px] text-cyan-800">Crédito tratado em {dateBR(a.compensado_em)} {podeEditar && <button className="ml-1 text-brand-700 hover:underline" onClick={() => compensa.mutate({ id: a.id, desfazer: true })}>desfazer</button>}</p> : null)}
              </div>
              {podeEditar && (
                <div className="flex gap-1">
                  <Button size="sm" variant="ghost" aria-label="Editar" onClick={() => setForm(a)}><Pencil className="size-3.5" aria-hidden /></Button>
                  <Button size="sm" variant="ghost" aria-label="Excluir" onClick={() => { void confirmar('Excluir este registro?').then((ok) => { if (ok) { exclui.mutate(a.id); } })}}><Trash2 className="size-3.5" aria-hidden /></Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {form && <FormAditivo numero={numero} atual={form === 'novo' ? null : form} inclusoes={(lista.data ?? []).filter((a) => a.tipo === 'inclusao')} onClose={() => setForm(null)} onSalvo={invalida} />}
    </section>
  )
}

function FormAditivo({ numero, atual, inclusoes, onClose, onSalvo }: { numero: string; atual: Aditivo | null; inclusoes: Aditivo[]; onClose: () => void; onSalvo: () => void }) {
  const toast = useToast()
  const [v, setV] = useState({
    tipo: (atual?.tipo ?? 'inclusao') as TipoAditivo, assinado: atual?.assinado_em ?? '', mes: dataParaMes(atual?.competencia_inicio ?? null), servicos: atual?.servicos ?? '',
    valor: atual?.valor_mensal != null ? String(atual.valor_mensal) : '', documento: atual?.documento ?? '', ref: atual?.aditivo_ref != null ? String(atual.aditivo_ref) : '', obs: atual?.observacao ?? '',
  })
  const set = (x: Partial<typeof v>) => setV((a) => ({ ...a, ...x }))
  const salva = useMutation({
    mutationFn: () => salvarAditivo({ id: atual?.id ?? null, contrato: numero, tipo: v.tipo, assinado_em: v.assinado || null, competencia_inicio: mesParaData(v.mes), servicos: v.servicos, valor_mensal: num(v.valor), documento: v.documento, aditivo_ref: v.ref ? Number(v.ref) : null, observacao: v.obs }),
    onSuccess: () => { onSalvo(); toast('Aditivo salvo'); onClose() },
    onError: (e) => toast(e instanceof Error ? e.message : 'Não foi possível salvar', 'error'),
  })
  const distrato = v.tipo === 'distrato'
  return (
    <Modal open onClose={onClose} size="lg" title={atual ? 'Editar aditivo ou distrato' : 'Registrar aditivo ou distrato'} footer={<><Button onClick={onClose}>Cancelar</Button><Button variant="primary" loading={salva.isPending} onClick={() => salva.mutate()}>Salvar</Button></>}>
      <div className="grid gap-3 text-[13px] sm:grid-cols-2">
        <Field label="Tipo"><Select value={v.tipo} onChange={(e) => set({ tipo: e.target.value as TipoAditivo })}>{(Object.keys(TIPO_ADITIVO) as TipoAditivo[]).map((t) => <option key={t} value={t}>{TIPO_ADITIVO[t]}</option>)}</Select></Field>
        <Field label="Data da assinatura"><Input type="date" value={v.assinado} onChange={(e) => set({ assinado: e.target.value })} /></Field>
        <Field label={distrato ? 'Sem efeito a partir da competência' : 'Cobrança a partir da competência'} hint={distrato ? 'Mês em que a cobrança do aditivo deixa de valer (obrigatório)' : 'Mês em que começa a cobrança dos valores do aditivo'}><Input type="month" value={v.mes} onChange={(e) => set({ mes: e.target.value })} /></Field>
        <Field label="Valor mensal (R$)"><Input inputMode="decimal" value={v.valor} onChange={(e) => set({ valor: e.target.value })} /></Field>
        <Field label="Módulos / serviços" className="sm:col-span-2"><Input value={v.servicos} onChange={(e) => set({ servicos: e.target.value })} placeholder="Ex.: Gestão de Multas (74 placas)" /></Field>
        <Field label="Documento (Clicksign)"><Input value={v.documento} onChange={(e) => set({ documento: e.target.value })} placeholder="Nº ou link do documento" /></Field>
        {distrato && (
          <Field label="Aditivo que o distrato desfaz"><Select value={v.ref} onChange={(e) => set({ ref: e.target.value })}><option value="">—</option>{inclusoes.map((a) => <option key={a.id} value={a.id}>{a.servicos ?? 'Aditivo'}{a.assinado_em ? ` · ${dateBR(a.assinado_em)}` : ''}</option>)}</Select></Field>
        )}
        <Field label="Observação" className="sm:col-span-2"><Input value={v.obs} onChange={(e) => set({ obs: e.target.value })} /></Field>
      </div>
      {distrato && <p className="mt-2 text-[12px] text-ink-500">O distrato não remove os serviços sozinho: retire-os na aba Serviços e valores. Aqui fica o registro e o crédito a compensar das notas já emitidas.</p>}
    </Modal>
  )
}

// ── Implantação (cobrança única) ──
function Implantacao({ numero, podeEditar }: { numero: string; podeEditar: boolean }) {
  const qc = useQueryClient(); const toast = useToast()
  const lista = useImplantacoes(numero)
  const [form, setForm] = useState<{ atual: Implantacao | null } | null>(null)
  const [faturando, setFaturando] = useState<Implantacao | null>(null)
  const invalida = () => { void qc.invalidateQueries({ queryKey: ['contratos', 'implantacoes', numero] }); void qc.invalidateQueries({ queryKey: ['contratos', 'implantacoes-mes'] }); void qc.invalidateQueries({ queryKey: ['fat'] }) }
  const erro = (e: unknown) => toast(e instanceof Error ? e.message : 'Não foi possível salvar', 'error')
  const exclui = useMutation({ mutationFn: (id: number) => excluirImplantacao(id), onSuccess: () => { invalida(); toast('Implantação excluída') }, onError: erro })
  const reabre = useMutation({ mutationFn: (id: number) => reabrirImplantacao(id), onSuccess: () => { invalida(); toast('Implantação reaberta: volta a faturar por OS') }, onError: erro })
  const cancela = useMutation({ mutationFn: (v: { id: number; motivo: string }) => cancelarImplantacao(v.id, v.motivo), onSuccess: () => { invalida(); toast('Implantação cancelada') }, onError: erro })
  return (
    <section className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <Titulo dica="faturamento separado da mensalidade, lançado com OS no Omie; vale um período após o início do contrato ou de um módulo novo">Implantação</Titulo>
        {podeEditar && <Button size="sm" onClick={() => setForm({ atual: null })}><Plus className="size-3.5" aria-hidden />Implantação (módulo novo ou outra)</Button>}
      </div>
      {lista.isLoading ? <Spinner /> : !(lista.data ?? []).length ? <p className="text-[13px] text-ink-500">Sem implantação registrada. A do início do contrato se informa em Resumo › Editar dados (valor e mês de faturamento).</p> : (
        <ul className="space-y-2">
          {(lista.data ?? []).map((i) => (
            <li key={i.id} className="space-y-1.5 rounded-xl border border-ink-100 p-3 text-[13px]">
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone={SITUACAO_IMPLANTACAO[i.situacao].tom}>{SITUACAO_IMPLANTACAO[i.situacao].rotulo}</Badge>
                <Badge tone="brand">{i.tipo}{i.modulo && i.modulo !== 'Implantação' ? ` · ${i.modulo}` : ''}</Badge>
                <span className="tabular font-medium">{brl(i.valor)}</span>
                <span className="text-ink-600">{i.faturar_em ? `faturar em ${competenciaLabel(i.faturar_em)}` : 'sem mês'}{i.valido_ate ? ` · válida até ${dateBR(i.valido_ate)}` : ''}</span>
                {i.atrasada && <Badge tone="danger" title="O mês de faturamento já passou e a OS não foi lançada">atrasada</Badge>}
                {i.expirada && <Badge tone="danger" title="A validade da implantação já passou sem a OS">validade vencida</Badge>}
                {i.situacao === 'faturada' && <span className="text-ink-600">OS <b>{i.os_numero}</b>{i.faturada_em ? ` em ${dateBR(i.faturada_em)}` : ''}</span>}
                {i.situacao === 'cancelada' && i.motivo_cancelamento && <span className="text-ink-500">· {i.motivo_cancelamento}</span>}
              </div>
              <div className="flex flex-wrap items-center gap-2 text-[12px] text-ink-500">
                <span>{i.origem === 'contrato' ? 'do início do contrato (cadastro do contrato)' : 'adicional'}{i.observacao && i.origem === 'aditivo' ? ` · ${i.observacao}` : ''}</span>
                {i.status !== 'sem_titulo' && <Badge tone={STATUS_IMPLANTACAO[i.status].tom} title="Situação do título no Omie">título: {STATUS_IMPLANTACAO[i.status].rotulo.toLowerCase()}</Badge>}
                {podeEditar && (
                  <span className="ml-auto flex flex-wrap gap-1">
                    {i.situacao === 'a_faturar' && <Button size="sm" variant="primary" onClick={() => setFaturando(i)}>Faturada por OS…</Button>}
                    {i.situacao === 'a_faturar' && i.origem === 'aditivo' && <Button size="sm" onClick={() => setForm({ atual: i })} aria-label="Editar"><Pencil className="size-3.5" aria-hidden /></Button>}
                    {i.situacao === 'a_faturar' && <Button size="sm" variant="ghost" onClick={() => { void perguntar('Motivo do cancelamento da implantação:', { titulo: 'Cancelar implantação', obrigatorio: true, minimo: 5, confirmar: 'Cancelar implantação' }).then((m) => { if (m) cancela.mutate({ id: i.id, motivo: m }) }) }}>Cancelar</Button>}
                    {i.situacao !== 'a_faturar' && <Button size="sm" variant="ghost" onClick={() => reabre.mutate(i.id)}>Reabrir</Button>}
                    {i.situacao === 'a_faturar' && i.origem === 'aditivo' && <Button size="sm" variant="ghost" aria-label="Excluir" onClick={() => { void confirmar('Excluir esta implantação?').then((ok) => { if (ok) { exclui.mutate(i.id); } })}}><Trash2 className="size-3.5" aria-hidden /></Button>}
                  </span>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      {form && <FormImplantacao numero={numero} atual={form.atual} onClose={() => setForm(null)} onSalvo={invalida} />}
      {faturando && <FaturarOs implantacao={faturando} onClose={() => setFaturando(null)} onSalvo={invalida} />}
    </section>
  )
}

/** Marca a implantação como faturada informando o número da OS lançada no Omie. */
export function FaturarOs({ implantacao, onClose, onSalvo }: { implantacao: { id: number; contrato: string; valor: number }; onClose: () => void; onSalvo: () => void }) {
  const toast = useToast()
  const [os, setOs] = useState(''); const [data, setData] = useState('')
  const salva = useMutation({
    mutationFn: () => faturarImplantacao(implantacao.id, os, data || null),
    onSuccess: () => { onSalvo(); toast('Implantação marcada como faturada'); onClose() },
    onError: (e) => toast(e instanceof Error ? e.message : 'Não foi possível salvar', 'error'),
  })
  return (
    <Modal open onClose={onClose} size="md" title={`Implantação faturada por OS · contrato ${implantacao.contrato}`} footer={<><Button onClick={onClose}>Cancelar</Button><Button variant="primary" loading={salva.isPending} disabled={!os.trim()} onClick={() => salva.mutate()}>Marcar como faturada</Button></>}>
      <div className="grid gap-3 text-[13px] sm:grid-cols-2">
        <Field label="Número da OS no Omie *" hint={brl(implantacao.valor)}><Input value={os} onChange={(e) => setOs(e.target.value)} placeholder="ex.: 1234" /></Field>
        <Field label="Data do faturamento" hint="Vazio = hoje"><Input type="date" value={data} onChange={(e) => setData(e.target.value)} /></Field>
      </div>
    </Modal>
  )
}

function FormImplantacao({ numero, atual, onClose, onSalvo }: { numero: string; atual: Implantacao | null; onClose: () => void; onSalvo: () => void }) {
  const toast = useToast()
  const [v, setV] = useState({ tipo: (atual?.tipo ?? 'Módulo novo') as TipoImplantacao, modulo: atual?.modulo ?? '', valor: atual ? String(atual.valor).replace('.', ',') : '', mes: dataParaMes(atual?.faturar_em ?? null), ate: atual?.valido_ate ?? '', obs: atual?.observacao ?? '' })
  const set = (x: Partial<typeof v>) => setV((a) => ({ ...a, ...x }))
  const falta = !(num(v.valor) ?? 0) ? 'o valor' : !v.mes ? 'o mês de faturamento' : v.tipo === 'Módulo novo' && !v.modulo.trim() ? 'o módulo novo' : null
  const salva = useMutation({
    mutationFn: () => salvarImplantacao({ id: atual?.id ?? null, contrato: numero, tipo: v.tipo, modulo: v.modulo, valor: num(v.valor), faturar_em: mesParaData(v.mes), valido_ate: v.ate || null, observacao: v.obs }),
    onSuccess: () => { onSalvo(); toast('Implantação registrada'); onClose() },
    onError: (e) => toast(e instanceof Error ? e.message : 'Não foi possível salvar', 'error'),
  })
  return (
    <Modal open onClose={onClose} size="md" title={atual ? 'Editar implantação' : 'Implantação (faturamento separado, por OS)'} footer={<><Button onClick={onClose}>Cancelar</Button><Button variant="primary" loading={salva.isPending} disabled={!!falta} onClick={() => salva.mutate()}>Salvar</Button></>}>
      <div className="grid gap-3 text-[13px] sm:grid-cols-2">
        <Field label="Tipo *"><Select value={v.tipo} onChange={(e) => set({ tipo: e.target.value as TipoImplantacao })}><option>Módulo novo</option><option>Outro</option></Select></Field>
        <Field label={v.tipo === 'Módulo novo' ? 'Módulo novo *' : 'Descrição'} hint="ex.: Pneus, Checklist, Jornada"><Input value={v.modulo} onChange={(e) => set({ modulo: e.target.value })} /></Field>
        <Field label="Valor (R$) *"><Input inputMode="decimal" value={v.valor} onChange={(e) => set({ valor: e.target.value })} /></Field>
        <Field label="Mês em que será faturada *" hint="A OS entra na lista de implantações desse mês no Cálculo"><Input type="month" value={v.mes} onChange={(e) => set({ mes: e.target.value })} /></Field>
        <Field label="Válida até" hint="Fim do período em que a implantação vale (opcional)"><Input type="date" value={v.ate} onChange={(e) => set({ ate: e.target.value })} /></Field>
        <Field label="Observação"><Input value={v.obs} onChange={(e) => set({ obs: e.target.value })} /></Field>
      </div>
      {falta && <p className="mt-2 text-[12px] font-medium text-danger-700">Obrigatório: informe {falta}.</p>}
    </Modal>
  )
}

function Condutor({ numero, podeEditar }: { numero: string; podeEditar: boolean }) {
  const qc = useQueryClient(); const toast = useToast()
  const cond = useCondutor(numero); const meses = useIndicacoes(numero)
  const atual = cond.data?.[0]
  const [precos, setPrecos] = useState<{ fici: string; cnh: string } | null>(null)
  const [novo, setNovo] = useState({ mes: '', fici: '', cnh: '' })
  const invalida = () => { void qc.invalidateQueries({ queryKey: ['contratos', 'condutor', numero] }); void qc.invalidateQueries({ queryKey: ['contratos', 'indicacoes', numero] }) }
  const fici = atual?.fici_valor ?? FICI_PADRAO; const cnh = atual?.cnh_valor ?? CNH_PADRAO
  const salvaPrecos = useMutation({
    mutationFn: () => salvarCondutor(numero, num(precos?.fici ?? '') ?? -1, num(precos?.cnh ?? '') ?? -1),
    onSuccess: () => { invalida(); setPrecos(null); toast('Valores por indicação salvos') }, onError: (e) => toast(e instanceof Error ? e.message : 'Não foi possível salvar', 'error'),
  })
  const registra = useMutation({
    mutationFn: () => registrarIndicacoes(numero, mesParaData(novo.mes) ?? '', num(novo.fici) ?? 0, num(novo.cnh) ?? 0),
    onSuccess: () => { invalida(); setNovo({ mes: '', fici: '', cnh: '' }); toast('Indicações do mês registradas') }, onError: (e) => toast(e instanceof Error ? e.message : 'Não foi possível salvar', 'error'),
  })
  return (
    <section className="space-y-2">
      <Titulo dica="Gestão de Multas: cobrança variável além da mensalidade, por indicação">Indicação de condutor</Titulo>
      <div className="flex flex-wrap items-center gap-3 rounded-xl border border-ink-100 p-3 text-[13px]">
        {precos ? (
          <>
            <Field label="FICI (R$ por indicação)"><Input className="w-28" inputMode="decimal" value={precos.fici} onChange={(e) => setPrecos({ ...precos, fici: e.target.value })} /></Field>
            <Field label="CNH Digital (R$ por indicação)"><Input className="w-28" inputMode="decimal" value={precos.cnh} onChange={(e) => setPrecos({ ...precos, cnh: e.target.value })} /></Field>
            <Button variant="primary" size="sm" loading={salvaPrecos.isPending} onClick={() => salvaPrecos.mutate()}>Salvar</Button><Button size="sm" onClick={() => setPrecos(null)}>Cancelar</Button>
          </>
        ) : (
          <>
            <span>FICI <b className="tabular">{brl(fici)}</b></span><span>CNH Digital <b className="tabular">{brl(cnh)}</b></span>
            {!atual && <span className="text-[12px] text-ink-400">valores padrão (contrato sem cadastro)</span>}
            {podeEditar && <Button size="sm" className="ml-auto" onClick={() => setPrecos({ fici: String(fici), cnh: String(cnh) })}><Pencil className="size-3.5" aria-hidden />Valores do contrato</Button>}
          </>
        )}
      </div>
      {podeEditar && (
        <div className="flex flex-wrap items-end gap-3 text-[13px]">
          <Field label="Mês"><Input type="month" value={novo.mes} onChange={(e) => setNovo({ ...novo, mes: e.target.value })} /></Field>
          <Field label="Indicações FICI"><Input className="w-24" inputMode="numeric" value={novo.fici} onChange={(e) => setNovo({ ...novo, fici: e.target.value.replace(/\D/g, '') })} /></Field>
          <Field label="Indicações CNH Digital"><Input className="w-24" inputMode="numeric" value={novo.cnh} onChange={(e) => setNovo({ ...novo, cnh: e.target.value.replace(/\D/g, '') })} /></Field>
          <Button size="sm" loading={registra.isPending} disabled={!novo.mes} onClick={() => registra.mutate()}>Registrar mês</Button>
        </div>
      )}
      {(meses.data ?? []).length > 0 && (
        <table className="w-full text-[13px]">
          <thead><tr className="border-b border-ink-100 text-left text-[11px] uppercase tracking-wide text-ink-500"><th className="py-1.5 pr-2">Mês</th><th className="pr-2 text-right">FICI</th><th className="pr-2 text-right">CNH Digital</th><th className="text-right">A cobrar</th></tr></thead>
          <tbody>{(meses.data ?? []).map((m) => (
            <tr key={m.competencia} className="border-b border-ink-100 last:border-0"><td className="py-1.5 pr-2">{competenciaLabel(m.competencia)}</td><td className="tabular pr-2 text-right">{int(m.fici_qtd)} × {brl(m.fici_valor)}</td><td className="tabular pr-2 text-right">{int(m.cnh_qtd)} × {brl(m.cnh_valor)}</td><td className="tabular text-right font-semibold">{brl(m.total)}</td></tr>
          ))}</tbody>
        </table>
      )}
    </section>
  )
}
