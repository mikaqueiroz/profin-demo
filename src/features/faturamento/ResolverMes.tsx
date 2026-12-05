import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, ArrowRight, ExternalLink, SkipForward } from 'lucide-react'
import { dispensarUnidade, MOTIVOS_UNIDADE, recalcular, resolverContrato, salvarEmpresaOmie, useFatContratosOmie, useFatVinculos, useResolverFila, useUnidadesAValidar, vincularUnidades, type ResolverContrato, type UnidadeAValidar } from '@/data/faturamentoCalc'
import { invalidarFaturamento } from '@/data/invalidar'
import { useParametros } from '@/data/queries'
import { AcaoDispensa, Esteira, type Controle } from '@/features/pendencias/ResolverPendencias'
import { Badge, Button, Field, Input, Modal, Segmented, Spinner } from '@/components/ui'
import { useToast } from '@/components/Toast'
import { brl, cn, dateBR, int } from '@/lib/format'

export type AbaResolver = 'contratos' | 'unidades'
const SITUACAO_UNIDADE: Record<string, string> = { sem_contrato: 'sem contrato', inexistente: 'contrato inexistente no Omie', nao_ativo: 'contrato não ativo', varios: 'em mais de um contrato', ok: 'vinculada' }

/** Conferência completa ligada (parâmetro fat_resolver_todos = 1): a fila traz todos os contratos do mês. A ideia é desligar no período seguinte. */
export function useConferenciaCompleta(): boolean {
  const q = useParametros()
  return (q.data ?? []).find((x) => x.chave === 'fat_resolver_todos')?.valor === 1
}
export const TEXTO_CONFERENCIA_COMPLETA = 'Conferência completa ligada: a fila traz TODOS os contratos do mês. Para o próximo período, mude o parâmetro “fat_resolver_todos” para 0 em Configurações (a fila passa a trazer só o que precisa de atenção).'
export function AvisoConferenciaCompleta() {
  return <p role="note" className="rounded-lg border border-teal-200 bg-teal-50 px-3 py-2 text-[12.5px] text-teal-800">{TEXTO_CONFERENCIA_COMPLETA}</p>
}

/** Contadores para a página do Cálculo (botão e passo a passo). */
export function usePendenciasDoMes(competencia: string, ativo = true) {
  const fila = useResolverFila(competencia, ativo); const unidades = useUnidadesAValidar(competencia, ativo)
  const contratos = (fila.data ?? []).filter((x) => !x.resolvido)
  return { contratos, totalContratos: (fila.data ?? []).length, unidades: unidades.data ?? [], carregando: fila.isLoading || unidades.isLoading }
}

/** Resolver o mês: percorre, um por vez, os contratos do mês e as unidades/empresas novas, como na fila de pendências do cadastro. */
export function ResolverMesModal({ competencia, inicial = 'contratos', onIr, onClose }: { competencia: string; inicial?: AbaResolver; onIr: (contrato: string) => void; onClose: () => void }) {
  const [aba, setAba] = useState<AbaResolver>(inicial)
  const p = usePendenciasDoMes(competencia)
  const completa = useConferenciaCompleta()
  const fila = p.contratos.map((x) => x.contrato)
  const un = p.unidades.map((x) => `${x.cod_empresa}|${x.cod_unidade}`)
  return (
    <Modal open onClose={onClose} size="xl" title="Resolver o mês do faturamento">
      <div className="space-y-4 text-[13px]">
        {completa && <AvisoConferenciaCompleta />}
        <Segmented<AbaResolver> ariaLabel="Fila" value={aba} onChange={setAba} options={[{ value: 'contratos', label: `Contratos (${int(fila.length)})` }, { value: 'unidades', label: `Unidades e empresas novas (${int(un.length)})` }]} />
        {p.carregando ? <Spinner /> : (
          <Esteira key={aba} chaves={aba === 'contratos' ? fila : un} onFechar={onClose}
            item={(chave, ctl) => aba === 'contratos'
              ? <CartaoContratoMes competencia={competencia} linha={(p.contratos).find((x) => x.contrato === chave)} ctl={ctl} onIr={(c) => { onClose(); onIr(c) }} />
              : <CartaoUnidade competencia={competencia} u={p.unidades.find((x) => `${x.cod_empresa}|${x.cod_unidade}` === chave)} ctl={ctl} />} />
        )}
      </div>
    </Modal>
  )
}

function Rod({ ctl, children }: { ctl: Controle; children: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-2 border-t border-ink-100 pt-3">
      <Button size="sm" variant="ghost" disabled={!ctl.pode.anterior} onClick={ctl.anterior}><ArrowLeft className="size-3.5" aria-hidden />Anterior</Button>
      <span className="mr-auto" />
      {children}
      <Button onClick={() => ctl.proximo(false)}><SkipForward className="size-4" aria-hidden />Pular</Button>
    </div>
  )
}

const dif = (n: number) => `${n > 0 ? '+' : ''}${brl(n)}`

function CartaoContratoMes({ competencia, linha, ctl, onIr }: { competencia: string; linha?: ResolverContrato; ctl: Controle; onIr: (contrato: string) => void }) {
  const qc = useQueryClient(); const toast = useToast()
  const vinc = useFatVinculos(competencia).data?.find((v) => v.contrato === linha?.contrato)
  const [revisado, setRevisado] = useState(!!linha?.desconto_revisado)
  const [nota, setNota] = useState('')
  const resolve = useMutation({
    mutationFn: () => resolverContrato(competencia, linha!.contrato, revisado, nota.trim() || null),
    onSuccess: async () => { await invalidarFaturamento(qc); toast(`Contrato ${linha!.contrato} resolvido`); ctl.proximo(true) },
    onError: (e) => toast(e instanceof Error ? e.message : 'Não foi possível resolver', 'error'),
  })
  if (!linha) return <p className="rounded-xl border border-ink-100 p-4 text-ink-500">Este contrato já foi resolvido. <Button size="sm" className="ml-2" onClick={() => ctl.proximo(true)}>Próximo</Button></p>
  const d = (linha.valor_novo ?? 0) - (linha.valor_anterior ?? 0)
  const faltaDesconto = linha.desconto && !revisado
  return (
    <div className="space-y-4 rounded-xl border border-ink-100 p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="font-display text-[16px] font-medium text-ink-900">{linha.cliente ?? '—'}</div>
          <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[12.5px] text-ink-500"><Badge tone="brand">Contrato {linha.contrato}</Badge>{linha.etapa && <Badge tone="neutral">{linha.etapa}</Badge>}</div>
        </div>
        <Button size="sm" variant="ghost" onClick={() => onIr(linha.contrato)} title="Abre o contrato no Cálculo (serviços, linhas, valores manuais e vínculos)"><ExternalLink className="size-3.5" aria-hidden />Abrir no cálculo</Button>
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        <Dado rotulo="Valor calculado" valor={<b>{brl(linha.valor_novo)}</b>} />
        <Dado rotulo="Mês anterior" valor={brl(linha.valor_anterior)} />
        <Dado rotulo="Diferença" valor={<span className={cn(Math.abs(d) > 0.5 && (d > 0 ? 'text-teal-700' : 'text-danger-700'))}>{Math.abs(d) < 0.5 ? '—' : dif(d)}</span>} />
      </div>
      {linha.motivos.length > 0 && <div className="flex flex-wrap gap-1.5">{linha.motivos.map((m) => <Badge key={m} tone={/Desconto|manual|Suspenso/.test(m) ? 'warn' : 'info'}>{m}</Badge>)}</div>}
      {linha.desconto && (
        <div className={cn('space-y-2 rounded-lg border p-3', faltaDesconto ? 'border-orange-200 bg-orange-50/60' : 'border-teal-200 bg-teal-50')}>
          <div className="text-[11px] font-semibold uppercase tracking-wide text-ink-600">Desconto em vigor: revisão obrigatória todo mês</div>
          <ul className="list-inside list-disc text-[12.5px] text-ink-700">
            {vinc?.conc_pct != null && <li>Concessão {vinc.conc_tipo ?? ''} de {(vinc.conc_pct * 100).toFixed(1)}% · {vinc.conc_inicio ? dateBR(vinc.conc_inicio) : '—'} a {vinc.conc_fim ? dateBR(vinc.conc_fim) : '—'}{vinc.conc_situacao ? ` · ${vinc.conc_situacao.replace(/_/g, ' ')}` : ''}</li>}
            {vinc?.desconto_itens_pct != null && vinc.desconto_itens_pct > 0 && <li>Desconto de {(vinc.desconto_itens_pct * 100).toFixed(1)}% nos itens do contrato</li>}
            {!vinc?.conc_pct && !(vinc?.desconto_itens_pct && vinc.desconto_itens_pct > 0) && <li>Há concessão ou desconto ativo neste mês: confira em Descontos e isenções.</li>}
          </ul>
          <label className="flex items-start gap-2 text-[13px]"><input type="checkbox" className="mt-0.5 size-4 accent-brand-600" checked={revisado} onChange={(e) => setRevisado(e.target.checked)} /><span><b>Revisei o desconto</b> (percentual, módulos e parcela deste mês) *</span></label>
          <Field label="Observação (opcional)"><Input value={nota} onChange={(e) => setNota(e.target.value)} placeholder="ex.: desconto de 10% ok, 2ª parcela" /></Field>
          {faltaDesconto && <p className="text-[12px] font-medium text-danger-700">Obrigatório: confirme a revisão do desconto para resolver o contrato.</p>}
        </div>
      )}
      <Rod ctl={ctl}>
        <Button variant="primary" loading={resolve.isPending} disabled={faltaDesconto} onClick={() => resolve.mutate()}>Resolver e próximo<ArrowRight className="size-4" aria-hidden /></Button>
      </Rod>
    </div>
  )
}

function Dado({ rotulo, valor }: { rotulo: string; valor: React.ReactNode }) {
  return <div><div className="text-[11px] font-semibold uppercase tracking-wide text-ink-500">{rotulo}</div><div className="tabular mt-0.5 text-[13px] text-ink-800">{valor}</div></div>
}

function CartaoUnidade({ u, ctl, competencia }: { u?: UnidadeAValidar; ctl: Controle; competencia: string }) {
  const qc = useQueryClient(); const toast = useToast()
  const omie = useFatContratosOmie().data ?? []   // ativo, suspenso ou cancelado: o vínculo vale para qualquer contrato do Omie
  const [contrato, setContrato] = useState(u?.sugestao ?? '')
  const escolhido = omie.find((k) => k.numero === contrato.trim())
  const vincula = useMutation({
    mutationFn: async () => {
      await vincularUnidades([{ cod_empresa: u!.cod_empresa, cod_unidade: u!.cod_unidade }], contrato.trim(), false, true, false)
      if (u!.empresa_nova) await salvarEmpresaOmie(u!.cod_empresa, contrato.trim(), null)
      await recalcular(competencia)   // o item da unidade entra no cálculo do mês na hora
    },
    onSuccess: async () => { await invalidarFaturamento(qc); toast(`Unidade vinculada ao contrato ${contrato.trim()}`); ctl.proximo(true) },
    onError: (e) => toast(e instanceof Error ? e.message : 'Não foi possível vincular', 'error'),
  })
  const dispensa = useMutation({
    mutationFn: (motivo: string) => dispensarUnidade(u!.cod_empresa, u!.cod_unidade, motivo),
    onSuccess: async () => { await invalidarFaturamento(qc); toast('Unidade dispensada: não precisa de contrato'); ctl.proximo(true) },
    onError: (e) => toast(e instanceof Error ? e.message : 'Não foi possível dispensar', 'error'),
  })
  const [aviso, setAviso] = useState(false)
  if (!u) return <p className="rounded-xl border border-ink-100 p-4 text-ink-500">Esta unidade já foi validada. <Button size="sm" className="ml-2" onClick={() => ctl.proximo(true)}>Próxima</Button></p>
  const tenta = () => { if (!escolhido) { setAviso(true); return } vincula.mutate() }
  return (
    <div className="space-y-4 rounded-xl border border-ink-100 p-4">
      <div>
        <div className="font-display text-[16px] font-medium text-ink-900">{u.empresa ?? '—'} · {u.unidade ?? `unidade ${u.cod_unidade}`}</div>
        <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[12.5px] text-ink-500">
          <span className="tabular">Empresa #{u.cod_empresa} · unidade #{u.cod_unidade}</span>
          {u.nova && <Badge tone="info">unidade nova</Badge>}{u.empresa_nova && <Badge tone="info">empresa nova</Badge>}
          <Badge tone="neutral">{SITUACAO_UNIDADE[u.situacao] ?? u.situacao}</Badge>
          <span className="tabular">{int(u.placas ?? 0)} placa(s){u.usada_para ? ` · ${u.usada_para.toLowerCase()}` : ''}</span>
        </div>
      </div>
      {u.contratos.length > 0 && <p className="text-[12.5px] text-ink-600">Contrato(s) hoje: <b>{u.contratos.join(', ')}</b></p>}
      {u.sugestao && <p className="rounded-lg bg-teal-50 px-3 py-2 text-[12.5px] text-teal-800">Sugestão: contrato <b>{u.sugestao}</b>{u.sugestao_motivo ? ` (${u.sugestao_motivo})` : ''}</p>}
      <Field label="Contrato do Omie *" hint={escolhido ? <span className="text-teal-700">{escolhido.cliente}{escolhido.situacao !== 'Ativo' ? ` · contrato ${escolhido.situacao.toLowerCase()}` : ''}{escolhido.unidades != null ? ` · ${int(escolhido.unidades)} unidade(s)` : ''}</span> : aviso ? <span className="font-medium text-danger-700">Obrigatório: escolha um contrato da lista (ou dispense a unidade).</span> : 'Digite o número ou escolha na lista (contratos ativos, suspensos ou cancelados)'}>
        <Input list={`ctr-${u.cod_empresa}-${u.cod_unidade}`} value={contrato} onChange={(e) => { setContrato(e.target.value); setAviso(false) }} className={cn(aviso && !escolhido && '!border-danger-600')} placeholder="ex.: 2024/00123" />
        <datalist id={`ctr-${u.cod_empresa}-${u.cod_unidade}`}>{omie.map((k) => <option key={k.numero} value={k.numero}>{k.cliente}{k.situacao !== 'Ativo' ? ` (${k.situacao.toLowerCase()})` : ''}</option>)}</datalist>
      </Field>
      {u.empresa_nova && <p className="text-[12px] text-ink-500">Ao vincular, a empresa do Opslog também fica ligada a este contrato.</p>}
      <Rod ctl={ctl}>
        <AcaoDispensa rotulo="Dispensar…" motivos={MOTIVOS_UNIDADE} padrao="Uso interno" carregando={dispensa.isPending} onConfirmar={(m) => dispensa.mutate(m)} />
        <Button variant="primary" loading={vincula.isPending} onClick={tenta}>Vincular e próxima<ArrowRight className="size-4" aria-hidden /></Button>
      </Rod>
    </div>
  )
}
