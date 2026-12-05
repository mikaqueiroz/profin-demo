import { useEffect, useMemo, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { Link2, Sparkles } from 'lucide-react'
import { useAuth } from '@/auth/AuthProvider'
import { atualizarCicloRenovacao, definirCxRenovacao, definirEtapaRenovacao, salvarPerfilRenovacao } from '@/data/api'
import { useEtapasFeitas, useRenovacaoCiclos, useRenovacaoEtapas, useUsuarios } from '@/data/queries'
import { INDICES_APLICAVEIS, type IndiceAplicado, type ModeloRenovacao, type TipoPagamento } from '@/data/types'
import { Badge, Button, Drawer, Field, Input, Select, Textarea } from '@/components/ui'
import { CarteiraBadge } from '@/components/badges'
import { useToast } from '@/components/Toast'
import { useClienteDrawer } from '@/features/cliente/ClienteDrawer'
import { addDaysISO, brl, cn, competenciaLabel, dateBR, pct } from '@/lib/format'
import { ModeloChip, STATUS_RENOV, signedPct, useRenovacaoDrawer } from './shared'
import { rotaCalculo, rotaPipeline } from '@/lib/rotas'
import { LinkInterno } from '@/components/links'

export function RenovacaoDrawer() {
  const { contrato, competencia, close } = useRenovacaoDrawer()
  const { open: abrirCliente } = useClienteDrawer()
  const { data: ciclos } = useRenovacaoCiclos()
  const { data: etapas } = useRenovacaoEtapas()
  const { data: feitas } = useEtapasFeitas(contrato, competencia)
  const { data: usuarios } = useUsuarios()
  const { can } = useAuth()
  const qc = useQueryClient()
  const toast = useToast()

  const c = useMemo(() => ciclos?.find((x) => x.numero_contrato === contrato && x.competencia === competencia), [ciclos, contrato, competencia])
  const nomes = useMemo(() => Object.fromEntries((usuarios ?? []).map((u) => [u.id, u.nome ?? u.email])), [usuarios])

  const [indice, setIndice] = useState('')
  const [pagamento, setPagamento] = useState('')
  const [modelo, setModelo] = useState('')
  const [manual, setManual] = useState('')
  const [novaVigencia, setNovaVigencia] = useState('')
  const [obs, setObs] = useState('')
  const [salvarPadrao, setSalvarPadrao] = useState(true)

  // Reinicia o formulário ao abrir outro ciclo (ou quando o dado muda no servidor).
  useEffect(() => {
    if (!c) return
    setIndice(c.indice ?? ''); setPagamento(c.tipo_pagamento ?? ''); setModelo(c.modelo_renovacao ?? '')
    setManual(c.valor_novo_manual != null ? String(c.valor_novo_manual) : '')
    setNovaVigencia(c.nova_vigencia ?? addDaysISO(c.vigencia_final_original, 365)); setObs(c.observacoes ?? '')
  }, [c?.numero_contrato, c?.competencia, c?.indice, c?.tipo_pagamento, c?.modelo_renovacao, c?.valor_novo_manual, c?.nova_vigencia, c?.observacoes]) // eslint-disable-line react-hooks/exhaustive-deps

  const done = (msg: string) => { void qc.invalidateQueries(); toast(msg) }
  const fail = (e: unknown) => toast(e instanceof Error ? e.message : 'Falha ao salvar', 'error')

  const salvar = useMutation({
    mutationFn: async () => {
      const v = {
        indice: (indice || null) as IndiceAplicado | null, tipo_pagamento: (pagamento || null) as TipoPagamento | null,
        modelo_renovacao: (modelo || null) as ModeloRenovacao | null,
        valor_novo_manual: manual.trim() ? Number(manual.replace(/\./g, '').replace(',', '.')) : null,
        nova_vigencia: novaVigencia || null, observacoes: obs || null,
      }
      if (v.valor_novo_manual != null && !Number.isFinite(v.valor_novo_manual)) throw new Error('Valor negociado inválido.')
      await atualizarCicloRenovacao(contrato as string, competencia as string, v)
      if (salvarPadrao) await salvarPerfilRenovacao(contrato as string, { indice: v.indice, tipo_pagamento: v.tipo_pagamento, modelo_renovacao: v.modelo_renovacao })
    },
    onSuccess: () => done(salvarPadrao ? 'Salvo — e gravado como padrão do contrato' : 'Renovação atualizada'),
    onError: fail,
  })
  const etapa = useMutation({
    mutationFn: (v: { etapa: string; feita: boolean }) => definirEtapaRenovacao(contrato as string, competencia as string, v.etapa, v.feita),
    onSuccess: () => done('Etapa atualizada'),
    onError: fail,
  })
  const isentar = useMutation({
    mutationFn: (isento: boolean) => atualizarCicloRenovacao(contrato as string, competencia as string, { isento_reajuste: isento }),
    onSuccess: (_r, isento) => done(isento ? 'Valor isento: renova só o período e o valor permanece' : 'Isenção de valor removida'),
    onError: fail,
  })
  const cx = useMutation({
    mutationFn: (v: { comunicacao: boolean; alterouIndice: boolean; alterouVencimento: boolean }) => definirCxRenovacao(contrato as string, competencia as string, v),
    onSuccess: () => done('Verificação do CX registrada'),
    onError: fail,
  })

  const feitaDe = (id: string) => feitas?.find((f) => f.etapa === id)
  const sujo = !!c && (indice !== (c.indice ?? '') || pagamento !== (c.tipo_pagamento ?? '') || modelo !== (c.modelo_renovacao ?? '') || manual !== (c.valor_novo_manual != null ? String(c.valor_novo_manual) : '')
    || novaVigencia !== (c.nova_vigencia ?? addDaysISO(c.vigencia_final_original, 365)) || obs !== (c.observacoes ?? ''))
  const podeEditar = can('renovacao')
  const congelado = c?.valor_novo_aplicado != null

  return (
    <Drawer open={!!contrato} onClose={close} width={560}
      title={c?.cliente ?? contrato ?? ''}
      subtitle={c && (
        <span className="flex flex-wrap items-center gap-1.5">
          <span className="tabular">Contrato {c.numero_contrato}</span>
          <Link to={rotaCalculo({ competencia: c.competencia, contrato: c.numero_contrato })} className="text-[12px] font-medium text-brand-700 hover:underline" onClick={close}>Ver no cálculo de faturamento</Link>
          <Badge tone={STATUS_RENOV[c.status].tone}>{STATUS_RENOV[c.status].label}</Badge>
          {c.carteira && <CarteiraBadge carteira={c.carteira} />}
          <ModeloChip modelo={c.modelo_renovacao} />
        </span>
      )}>
      {!c ? <p className="p-5 text-sm text-ink-500">Carregando…</p> : (
        <div className="space-y-5 px-5 pb-10 pt-4">
          <div className="flex items-center justify-between text-[13px] text-ink-600">
            <span>Vigência vence em <b className="tabular text-ink-900">{dateBR(c.vigencia_final_original)}</b> · {competenciaLabel(c.competencia)}</span>
            <span className="flex items-center gap-3"><LinkInterno to={rotaPipeline(c.cnpj)} onClick={close}>Cobrança deste cliente</LinkInterno>
            <button onClick={() => abrirCliente(c.cnpj)} className="flex items-center gap-1 font-medium text-brand-700 hover:underline"><Link2 className="size-3.5" aria-hidden />Abrir cliente</button></span>
          </div>

          {/* Valores */}
          <section className="rounded-xl border border-ink-100 p-4">
            <h3 className="mb-3 text-[13px] font-semibold uppercase tracking-wide text-ink-500">Reajuste</h3>
            <div className="mb-3 grid grid-cols-3 gap-3">
              <Mini label="Valor atual" value={brl(c.valor_antigo)} />
              <Mini label="Valor novo" value={c.valor_novo != null ? brl(c.valor_novo) : '—'} destaque />
              <Mini label="Reajuste" value={signedPct(c.reajuste_pct)} sub={c.ganho != null ? `${c.ganho >= 0 ? '+' : ''}${brl(c.ganho)}` : undefined} />
            </div>
            {podeEditar && (
              <div className={cn('mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-[13px]', c.isento_reajuste ? 'border-brand-600 bg-brand-50' : 'border-ink-100')}>
                <span className="min-w-0 flex-1">
                  <b>Isenção de valor de renovação</b>
                  <span className="block text-ink-600">{c.isento_reajuste ? `Renova só o período: o valor permanece ${brl(c.valor_antigo)} (sem reajuste e sem índice).` : 'Renovar somente o período e manter o valor atual, sem reajuste.'}</span>
                </span>
                <Button size="sm" variant={c.isento_reajuste ? 'secondary' : 'primary'} loading={isentar.isPending} disabled={congelado} title={congelado ? 'O valor já foi atualizado no Omie: reabra essa etapa para mudar' : undefined}
                  onClick={() => isentar.mutate(!c.isento_reajuste)}>{c.isento_reajuste ? 'Remover isenção' : 'Isentar valor'}</Button>
              </div>
            )}
            {c.isento_reajuste && !podeEditar && <p className="mb-3 rounded-lg bg-brand-50 px-3 py-2 text-[13px] text-ink-700"><b>Isenção de valor:</b> renova só o período e o valor permanece {brl(c.valor_antigo)}.</p>}
            {c.indice_pendente && <p className="mb-3 rounded-lg bg-danger-50 px-3 py-2 text-[13px] text-danger-700">Defina o índice para calcular o valor novo.</p>}
            {c.taxa_pendente && <p className="mb-3 rounded-lg bg-orange-100 px-3 py-2 text-[13px] text-orange-700">A taxa de {c.indice} para {competenciaLabel(c.competencia)} ainda não foi cadastrada (aba Índices).</p>}
            {congelado && <p className="mb-3 rounded-lg bg-brand-50 px-3 py-2 text-[13px] text-ink-700">Valor aplicado no Omie: <b>{brl(c.valor_novo_aplicado)}</b> a {pct(c.taxa, 4)}. Reabra a etapa “Atualização de valores no Omie” para recalcular.</p>}
            <div className="grid grid-cols-3 gap-3">
              <Field label="Índice"><Select value={indice} disabled={!podeEditar} onChange={(e) => setIndice(e.target.value)}><option value="">Selecione…</option>{INDICES_APLICAVEIS.map((i) => <option key={i}>{i}</option>)}</Select></Field>
              <Field label="Tipo de pagamento"><Select value={pagamento} disabled={!podeEditar} onChange={(e) => setPagamento(e.target.value)}><option value="">Selecione…</option><option>Pré-Pago</option><option>Pós-Pago</option></Select></Field>
              <Field label="Modelo de renovação"><Select value={modelo} disabled={!podeEditar} onChange={(e) => setModelo(e.target.value)}><option value="">Selecione…</option><option>Automática</option><option>Aditivo</option></Select></Field>
            </div>
            <div className="mt-3 grid grid-cols-2 gap-3">
              <Field label="Valor negociado (R$)" hint="Preencha só se for diferente do índice."><Input inputMode="decimal" disabled={!podeEditar} value={manual} onChange={(e) => setManual(e.target.value)} placeholder="Automático pelo índice" /></Field>
              <Field label="Nova vigência até"><Input type="date" disabled={!podeEditar} value={novaVigencia} onChange={(e) => setNovaVigencia(e.target.value)} /></Field>
            </div>
            <Field label="Observações" className="mt-3"><Textarea disabled={!podeEditar} value={obs} onChange={(e) => setObs(e.target.value)} placeholder="Negociações, particularidades do contrato…" /></Field>
            {podeEditar && (
              <div className="mt-3 flex items-center justify-between gap-3">
                <label className="flex items-center gap-2 text-[13px] text-ink-700"><input type="checkbox" className="size-4 accent-brand-600" checked={salvarPadrao} onChange={(e) => setSalvarPadrao(e.target.checked)} />Gravar índice, pagamento e modelo como padrão do contrato</label>
                <Button variant="primary" disabled={!sujo} loading={salvar.isPending} onClick={() => salvar.mutate()}>Salvar</Button>
              </div>
            )}
          </section>

          {/* Etapas */}
          <section className="rounded-xl border border-ink-100 p-4">
            <h3 className="mb-1 text-[13px] font-semibold uppercase tracking-wide text-ink-500">Etapas do Financeiro</h3>
            <p className="mb-3 text-[12px] text-ink-500">{c.total_feitas} de {c.total_obrigatorias} obrigatórias concluídas{c.modelo_renovacao !== 'Aditivo' ? ' · modelo Automática não exige aditivo' : ''}.</p>
            {(c.omie_vigencia_atualizada || c.omie_valor_atualizado) && (
              <div className="mb-3 space-y-1 rounded-lg bg-cyan-100 px-3 py-2 text-[13px] text-cyan-800">
                <div className="flex items-center gap-1.5 font-medium"><Sparkles className="size-4" aria-hidden />Detectado na última importação do Omie</div>
                {c.omie_valor_atualizado && <div>Valor do contrato já está em {brl(c.valor_novo)}.{podeEditar && !c.concluidas.includes('omie_valores') && <button className="ml-2 font-semibold underline" onClick={() => etapa.mutate({ etapa: 'omie_valores', feita: true })}>Concluir “valores no Omie”</button>}</div>}
                {c.omie_vigencia_atualizada && <div>Vigência já renovada no Omie.{podeEditar && !c.concluidas.includes('omie_vigencia') && <button className="ml-2 font-semibold underline" onClick={() => etapa.mutate({ etapa: 'omie_vigencia', feita: true })}>Concluir “vigência no Omie”</button>}</div>}
              </div>
            )}
            <ul className="divide-y divide-ink-100">
              {(etapas ?? []).map((e) => {
                const obrig = c.obrigatorias.includes(e.id)
                const f = feitaDe(e.id)
                return (
                  <li key={e.id} className={cn('flex items-start gap-3 py-2.5', !obrig && 'opacity-50')}>
                    <input type="checkbox" className="mt-0.5 size-4 accent-brand-600" disabled={!obrig || !podeEditar || etapa.isPending} checked={!!f}
                      onChange={(ev) => etapa.mutate({ etapa: e.id, feita: ev.target.checked })} aria-label={e.nome} />
                    <div className="min-w-0 flex-1">
                      <div className={cn('text-[14px]', c.etapa_atual === e.id && 'font-semibold text-brand-700')}>{e.nome}{c.etapa_atual === e.id && <Badge tone="brand" className="ml-2">atual</Badge>}</div>
                      <div className="text-[12px] text-ink-500">
                        {!obrig ? 'Não se aplica ao modelo Automática' : f ? `${nomes[f.feita_por ?? ''] ?? 'Sistema'} · ${dateBR(f.feita_em)}${f.origem === 'planilha' ? ' · importado da planilha' : ''}` : 'Pendente'}
                      </div>
                    </div>
                  </li>
                )
              })}
            </ul>
          </section>

          {/* CX */}
          <section className="rounded-xl border border-ink-100 p-4">
            <h3 className="mb-3 text-[13px] font-semibold uppercase tracking-wide text-ink-500">Verificações do CX</h3>
            {([['comunicacao', 'Comunicação com o cliente foi realizada?', c.cx_comunicacao], ['alterouIndice', 'Houve alteração de índice financeiro?', c.cx_alterou_indice], ['alterouVencimento', 'Houve alteração de data de vencimento?', c.cx_alterou_vencimento]] as const).map(([k, label, valor]) => (
              <label key={k} className="flex items-center gap-2 py-1 text-[14px]">
                <input type="checkbox" className="size-4 accent-brand-600" disabled={!can('renovacaoCx') || cx.isPending} checked={valor}
                  onChange={(ev) => cx.mutate({ comunicacao: c.cx_comunicacao, alterouIndice: c.cx_alterou_indice, alterouVencimento: c.cx_alterou_vencimento, [k]: ev.target.checked })} />
                {label}
              </label>
            ))}
            <p className="mt-1 text-[12px] text-ink-500">Informativo: não bloqueia a renovação.</p>
          </section>
        </div>
      )}
    </Drawer>
  )
}

function Mini({ label, value, sub, destaque }: { label: string; value: string; sub?: string; destaque?: boolean }) {
  return (
    <div className={cn('rounded-lg p-2.5', destaque ? 'bg-brand-100' : 'bg-ink-100')}>
      <div className="text-[11px] font-medium text-ink-500">{label}</div>
      <div className="tabular font-display text-[16px] font-medium">{value}</div>
      {sub && <div className="tabular text-[12px] text-ink-500">{sub}</div>}
    </div>
  )
}
