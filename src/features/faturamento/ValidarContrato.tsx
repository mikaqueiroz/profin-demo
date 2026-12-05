import { useEffect, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, ShieldCheck } from 'lucide-react'
import { definirAjusteContrato, limparValidacao, salvarGuiaConferencia, useEtapasCancelamento, useGuiaConferencia, validarContrato, type ValidacaoContrato } from '@/data/validacaoContrato'
import { recalcular } from '@/data/faturamentoCalc'
import { Badge, Button, Field, Input, Modal, Select } from '@/components/ui'
import { useToast } from '@/components/Toast'
import { brl, cn } from '@/lib/format'
import { invalidarFaturamento } from '@/data/invalidar'

/** Pop-up do “NÃO IRÁ FATURAR”: o contrato está em cancelamento? Em qual etapa do pipeline de cancelamento? */
export function ValidarContratoModal({ competencia, contrato, cliente, inicial, onClose }: { competencia: string; contrato: string; cliente: string | null; inicial?: ValidacaoContrato; onClose: () => void }) {
  const qc = useQueryClient(); const toast = useToast()
  const etapas = useEtapasCancelamento().data ?? []
  const [emCanc, setEmCanc] = useState<boolean | null>(inicial ? inicial.em_cancelamento : null)
  const [etapa, setEtapa] = useState(inicial?.etapa ?? '')
  const [nota, setNota] = useState(inicial?.nota ?? '')
  const ret = etapas.find((e) => e.etapa === etapa)?.retencao
  const efeito = emCanc == null ? null : !emCanc ? 'nao_fatura' : !etapa ? null : ret ? 'pendente' : 'nao_fatura'
  const pode = emCanc === false ? !!nota.trim() : emCanc === true ? !!etapa : false
  const salva = useMutation({
    mutationFn: async () => { const r = await validarContrato(competencia, contrato, 'nao_fatura', !!emCanc, emCanc ? etapa : null, nota.trim() || null); await recalcular(competencia); return r },
    onSuccess: async (r) => { await invalidarFaturamento(qc); await qc.invalidateQueries({ queryKey: ['analise-fat'] }); toast(r.resultado === 'pendente' ? 'Contrato em retenção: o faturamento fica PENDENTE (valores atualizados)' : emCanc ? 'Cancelamento confirmado: o contrato não fatura neste mês nem nos próximos e sai da conferência' : 'Contrato marcado como NÃO IRÁ FATURAR neste mês'); onClose() },
    onError: (e) => toast(e instanceof Error ? e.message : 'Não foi possível salvar', 'error'),
  })
  return (
    <Modal open onClose={onClose} size="md" title={`Não irá faturar · contrato ${contrato}`}
      footer={<><Button onClick={onClose}>Cancelar</Button><Button variant="primary" loading={salva.isPending} disabled={!pode} onClick={() => salva.mutate()}>Confirmar</Button></>}>
      <div className="space-y-4 text-[13px]">
        <p className="text-ink-600">{cliente ?? 'Cliente'}. Este contrato está em <b>cancelamento</b>?</p>
        <div className="flex gap-2">
          <Button variant={emCanc === true ? 'primary' : 'secondary'} onClick={() => setEmCanc(true)}>Sim, está em cancelamento</Button>
          <Button variant={emCanc === false ? 'primary' : 'secondary'} onClick={() => setEmCanc(false)}>Não</Button>
        </div>
        {emCanc === true && (
          <Field label="Em qual etapa do pipeline de cancelamento está?" hint="As três primeiras etapas ainda são retenção: o faturamento fica pendente.">
            <Select value={etapa} onChange={(e) => setEtapa(e.target.value)} aria-label="Etapa do pipeline de cancelamento"><option value="">Escolha a etapa…</option>{etapas.map((e) => <option key={e.etapa} value={e.etapa}>{e.ordem}. {e.etapa}{e.retencao ? ' — em retenção' : ''}</option>)}</Select>
          </Field>
        )}
        {emCanc === false && <Field label="Por que não irá faturar?" hint="Informe o motivo (ex.: cliente pausou o uso, aguardando regularização)."><Input value={nota} onChange={(e) => setNota(e.target.value)} /></Field>}
        {emCanc === true && <Field label="Observação (opcional)"><Input value={nota} onChange={(e) => setNota(e.target.value)} placeholder="ex.: ticket do cancelamento" /></Field>}
        {efeito === 'pendente' && <p className="flex gap-2 rounded-lg border border-amber-300 bg-amber-50 p-2.5 text-amber-900"><AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden /><span><b>Em retenção:</b> os valores continuam calculados e atualizados, mas o <b>faturamento fica PENDENTE</b> e o contrato não pode ser marcado como lançado.</span></p>}
        {efeito === 'nao_fatura' && <p className="flex gap-2 rounded-lg border border-ink-200 bg-brand-25 p-2.5 text-ink-700"><ShieldCheck className="mt-0.5 size-4 shrink-0" aria-hidden /><span><b>{emCanc ? 'Cancelamento confirmado:' : 'Não irá faturar:'}</b> o cálculo não cobra o contrato (valor R$ 0,00){emCanc ? ' neste mês e nos próximos períodos; ele sai da lista de conferência e conta como conferido (Desfazer reativa)' : ' neste mês'} e a análise de faturamento recebe o gatilho de cancelamento.</span></p>}
      </div>
    </Modal>
  )
}

/** Card do contrato no cálculo: suspenso precisa ser validado; retenção deixa o faturamento pendente; mostra a decisão do mês. */
export function CardValidacaoContrato({ competencia, contrato, cliente, situacao, validacao, podeEditar }: { competencia: string; contrato: string; cliente: string | null; situacao: string | null; validacao?: ValidacaoContrato; podeEditar: boolean }) {
  const qc = useQueryClient(); const toast = useToast()
  const [abrir, setAbrir] = useState(false)
  const refaz = async () => { await invalidarFaturamento(qc); await qc.invalidateQueries({ queryKey: ['analise-fat'] }) }
  const fatura = useMutation({ mutationFn: async () => { await validarContrato(competencia, contrato, 'fatura', false, null, null); await recalcular(competencia) }, onSuccess: async () => { await refaz(); toast('Validado: o contrato vai faturar') }, onError: (e) => toast(e instanceof Error ? e.message : 'Não foi possível salvar', 'error') })
  const desfaz = useMutation({ mutationFn: async () => { await limparValidacao(competencia, contrato); await recalcular(competencia) }, onSuccess: async () => { await refaz(); toast('Validação desfeita') }, onError: (e) => toast(e instanceof Error ? e.message : 'Não foi possível desfazer', 'error') })
  const suspenso = situacao === 'Suspenso'
  if (!suspenso && !validacao) {
    return podeEditar ? <div className="flex justify-end"><button type="button" className="text-[12px] font-medium text-brand-700 hover:underline" onClick={() => setAbrir(true)}>Registrar cancelamento ou retenção deste contrato</button>{abrir && <ValidarContratoModal competencia={competencia} contrato={contrato} cliente={cliente} onClose={() => setAbrir(false)} />}</div> : null
  }
  const r = validacao?.resultado
  return (
    <div className={cn('flex flex-wrap items-center gap-3 rounded-lg border p-3 text-[12.5px]', !validacao ? 'border-amber-300 bg-amber-50 text-amber-900' : r === 'pendente' ? 'border-amber-300 bg-amber-50 text-amber-900' : r === 'nao_fatura' ? 'border-ink-200 bg-ink-50 text-ink-800' : 'border-cyan-200 bg-cyan-50 text-cyan-900')}>
      <div className="min-w-0 flex-1">
        {!validacao && <p><b>Contrato suspenso: validar o faturamento deste mês.</b> O cliente vai faturar ou não irá faturar?</p>}
        {validacao && r === 'fatura' && <p><b>Validado: vai faturar</b> mesmo suspenso{validacao.por_nome ? ` · ${validacao.por_nome}` : ''}.</p>}
        {validacao && r === 'pendente' && <p><b>Faturamento PENDENTE: em retenção</b> (etapa “{validacao.etapa}”). Os valores seguem atualizados; só dá para lançar depois que o cancelamento for decidido.</p>}
        {validacao && r === 'nao_fatura' && validacao.em_cancelamento && <p><b>CANCELAMENTO CONFIRMADO</b> · etapa “{validacao.etapa}”: não fatura neste mês nem nos próximos{validacao.herdada ? ' (confirmado em mês anterior)' : ''}{validacao.por_nome ? ` · ${validacao.por_nome}` : ''}. Fica fora da lista de conferência.</p>}
        {validacao && r === 'nao_fatura' && !validacao.em_cancelamento && <p><b>NÃO IRÁ FATURAR</b> neste mês{validacao.etapa ? <> · cancelamento na etapa “{validacao.etapa}”</> : validacao.nota ? <> · {validacao.nota}</> : ''}{validacao.por_nome ? ` · ${validacao.por_nome}` : ''}.</p>}
      </div>
      {podeEditar && (
        <div className="flex flex-wrap gap-1.5">
          {(!validacao || r !== 'fatura') && <Button size="sm" loading={fatura.isPending} onClick={() => fatura.mutate()}>Vai faturar</Button>}
          <Button size="sm" variant={validacao && r !== 'fatura' ? 'secondary' : 'primary'} onClick={() => setAbrir(true)}>{validacao && r !== 'fatura' ? 'Alterar etapa' : 'NÃO IRÁ FATURAR'}</Button>
          {validacao && <Button size="sm" variant="ghost" loading={desfaz.isPending} onClick={() => desfaz.mutate()}>Desfazer</Button>}
        </div>
      )}
      {abrir && <ValidarContratoModal competencia={competencia} contrato={contrato} cliente={cliente} inicial={validacao?.decisao === 'nao_fatura' ? validacao : undefined} onClose={() => setAbrir(false)} />}
    </div>
  )
}

const GUIA_PADRAO = [
  'Contrato de Validação: o valor do mês não sai da faixa de placas; ele é informado manualmente a cada ciclo.',
  '1. Abra as linhas do contrato (abaixo) e veja o valor de referência calculado de cada serviço.',
  '2. Confira o valor validado do mês com a origem combinada com o cliente (relatório/validação) e digite o valor na linha.',
  '3. Marque “Conferido”: o valor digitado entra 100% no faturamento do contrato.',
  '4. Depois do faturamento, marque “Lançado”.',
]

/** Card dos contratos de Validação: como conferir o faturamento e o valor manual conferido valendo 100%. */
export function CardConferenciaValidacao({ competencia, contrato, valorTotal, valorGeral, motivoGeral, pendentes, podeEditar }: { competencia: string; contrato: string; valorTotal: number | null; valorGeral?: number | null; motivoGeral?: string | null; pendentes: number; podeEditar: boolean }) {
  const qc = useQueryClient(); const toast = useToast()
  const guia = useGuiaConferencia(contrato)
  const [editando, setEditando] = useState(false)
  const [txt, setTxt] = useState('')
  const salva = useMutation({
    mutationFn: () => salvarGuiaConferencia(contrato, txt),
    onSuccess: async () => { await qc.invalidateQueries({ queryKey: ['fat', 'guia-conferencia', contrato] }); toast(txt.trim() ? 'Orientação salva' : 'Orientação restaurada para o padrão'); setEditando(false) },
    onError: (e) => toast(e instanceof Error ? e.message : 'Não foi possível salvar', 'error'),
  })
  const texto = guia.data ?? GUIA_PADRAO.join('\n')
  const [vg, setVg] = useState(valorGeral == null ? '' : String(valorGeral).replace('.', ','))
  const [mg, setMg] = useState(motivoGeral ?? '')
  useEffect(() => { setVg(valorGeral == null ? '' : String(valorGeral).replace('.', ',')); setMg(motivoGeral ?? '') }, [valorGeral, motivoGeral])
  const geral = useMutation({
    mutationFn: async (v: number | null) => { await definirAjusteContrato(competencia, contrato, v, v == null ? null : mg.trim() || null); await recalcular(competencia) },
    onSuccess: async (_x, v) => { await invalidarFaturamento(qc); toast(v == null ? 'Valor geral removido: valem os valores por linha' : 'Valor geral do contrato salvo') },
    onError: (e) => toast(e instanceof Error ? e.message : 'Não foi possível salvar', 'error'),
  })
  const numero = (s: string) => { const t = s.trim().replace(',', '.'); if (t === '') return null; const n = Number(t); return Number.isFinite(n) && n >= 0 ? n : undefined }
  const salvaGeral = () => { const n = numero(vg); if (n === undefined) { toast('Informe um valor válido.', 'error'); return } geral.mutate(n) }
  return (
    <div className="space-y-2 rounded-lg border border-brand-200 bg-brand-25 p-3 text-[12.5px]">
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone="brand">Validação</Badge><b>Como conferir este faturamento</b>
        <span className="ml-auto text-ink-600">{pendentes > 0 ? <Badge tone="warn">{pendentes} valor(es) manual(is) pendente(s)</Badge> : <>Valor considerado <b>100%</b>: {valorTotal != null ? brl(valorTotal) : '—'}</>}</span>
        {podeEditar && !editando && <Button size="sm" variant="ghost" onClick={() => { setTxt(guia.data ?? GUIA_PADRAO.join('\n')); setEditando(true) }}>Editar orientação</Button>}
      </div>
      {editando ? (
        <div className="space-y-2">
          <textarea value={txt} onChange={(e) => setTxt(e.target.value)} rows={6} className="w-full rounded-lg border border-ink-200 bg-white p-2 text-[13px]" aria-label="Como conferir o faturamento deste contrato" />
          <div className="flex gap-2"><Button size="sm" variant="primary" loading={salva.isPending} onClick={() => salva.mutate()}>Salvar</Button><Button size="sm" onClick={() => setEditando(false)}>Cancelar</Button><span className="self-center text-ink-500">Deixe vazio para voltar ao texto padrão.</span></div>
        </div>
      ) : <p className="whitespace-pre-line text-ink-700">{texto}</p>}
      {podeEditar && (
        <div className="grid items-end gap-2 rounded-md border border-ink-100 bg-white p-2.5 sm:grid-cols-[10rem_1fr_auto_auto]">
          <Field label="Valor geral do contrato no mês" hint="Vale para o contrato inteiro (100%)"><Input value={vg} inputMode="decimal" onChange={(e) => setVg(e.target.value)} placeholder="ex.: 4.850,00" aria-label="Valor geral do contrato no mês" /></Field>
          <Field label="Observação do valor geral"><Input value={mg} onChange={(e) => setMg(e.target.value)} placeholder="como foi validado" aria-label="Observação do valor geral" /></Field>
          <Button size="sm" variant="primary" loading={geral.isPending} onClick={salvaGeral}>Salvar valor geral</Button>
          {valorGeral != null && <Button size="sm" variant="ghost" disabled={geral.isPending} onClick={() => { setVg(''); geral.mutate(null) }}>Remover</Button>}
        </div>
      )}
      {valorGeral != null && !podeEditar && <p className="text-ink-700">Valor geral do contrato no mês: <b>{brl(valorGeral)}</b>{motivoGeral ? ` · ${motivoGeral}` : ''}</p>}
      <p className="text-ink-500">O valor manual conferido entra 100% no faturamento do contrato: informe o <b>valor geral</b> do contrato ou o <b>valor de cada serviço</b> (na lista de linhas, abaixo). A observação acima é do contrato inteiro.</p>
    </div>
  )
}
