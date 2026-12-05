import { useMemo, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, CheckCircle2, UserMinus } from 'lucide-react'
import { useAuth } from '@/auth/AuthProvider'
import type { ChurnRisco } from '@/data/concessoes'
import { ajustarDataChurn, confirmarChurn, definirRetencao, desfazerChurn, salvarChurnCaso } from '@/data/churn'
import type { PipelineCliente } from '@/data/types'
import { Badge, Button, Field, Input, Modal, Select, Textarea } from '@/components/ui'
import { useToast } from '@/components/Toast'
import { brl, dateBR, MESES, MESES_LONGOS, todayISO } from '@/lib/format'

const mesAno = (iso: string) => `${MESES[Number(iso.slice(5, 7)) - 1]}/${iso.slice(0, 4)}`
export const FASE_LABEL: Record<ChurnRisco['fase'], string> = {
  observacao: 'Em observação', risco: 'Em risco de churn', reversao: 'Reversão de churn', retencao: 'Em retenção', avaliar: 'A avaliar', confirmado: 'Churn confirmado',
}

/** Acompanhamento manual do caso: previsão de churn, ID, situação (vai para o relatório) e confirmação. */
export function ChurnModal({ c, churn, onClose }: { c: PipelineCliente; churn: ChurnRisco; onClose: () => void }) {
  const { can } = useAuth()
  const qc = useQueryClient()
  const toast = useToast()
  const hojeISO = todayISO()
  const inicial = churn.previsao_manual && churn.previsao_mes ? churn.previsao_mes : churn.previsao_sugerida ?? `${hojeISO.slice(0, 7)}-01`
  const [manual, setManual] = useState(churn.previsao_manual)
  const [retencao, setRetencao] = useState(churn.em_retencao)
  const [retencaoDesde, setRetencaoDesde] = useState(churn.retencao_desde ?? todayISO())
  const [pMes, setPMes] = useState(inicial.slice(5, 7))
  const [pAno, setPAno] = useState(inicial.slice(0, 4))
  const previsao = manual ? `${pAno}-${pMes}-01` : ''
  const [idCliente, setIdCliente] = useState(churn.id_cliente ?? '')
  const [obs, setObs] = useState(churn.observacao ?? '')
  const [bloqueio, setBloqueio] = useState(churn.bloqueio_antecipado_em ?? '')
  const [modo, setModo] = useState<'confirmar' | 'desfazer' | 'data' | null>(null)
  const [dataChurn, setDataChurn] = useState(churn.churn_data ?? todayISO())
  const [justificativa, setJustificativa] = useState('')

  const anos = useMemo(() => { const a = Number(hojeISO.slice(0, 4)); return Array.from({ length: 6 }, (_, i) => String(a - 3 + i)) }, [hojeISO])  // 3 anos atrás a 2 à frente (o banco aceita 36 meses atrás a 24 à frente)
  const confirmado = churn.fase === 'confirmado'
  const podeSalvar = can('cobrar')
  const podeConfirmar = can('concessoesFin')

  const fim = async (msg: string) => { await qc.invalidateQueries(); toast(msg); onClose() }
  const erro = (e: unknown) => toast(e instanceof Error ? e.message : 'Não foi possível salvar', 'error')
  const salvar = useMutation({
    mutationFn: async () => {
      await salvarChurnCaso({ cnpj: c.cnpj, previsaoMes: previsao || null, idCliente, observacao: obs, bloqueioEm: bloqueio || null })
      if (retencao !== churn.em_retencao || (retencao && retencaoDesde !== churn.retencao_desde)) await definirRetencao(c.cnpj, retencao, retencaoDesde)
    },
    onSuccess: () => fim('Acompanhamento de churn salvo'), onError: erro,
  })
  const confirmar = useMutation({ mutationFn: () => confirmarChurn(c.cnpj, justificativa, dataChurn), onSuccess: () => fim('Churn confirmado'), onError: erro })
  const ajustarData = useMutation({ mutationFn: () => ajustarDataChurn(c.cnpj, dataChurn), onSuccess: () => fim('Data do churn atualizada'), onError: erro })
  const desfazer = useMutation({ mutationFn: () => desfazerChurn(c.cnpj, justificativa), onSuccess: () => fim('Confirmação desfeita'), onError: erro })

  return (
    <Modal open onClose={onClose} size="lg" title={`Churn: ${c.nome}`}
      footer={<><Button onClick={onClose}>Fechar</Button>{podeSalvar && <Button variant="primary" loading={salvar.isPending} onClick={() => salvar.mutate()}>Salvar acompanhamento</Button>}</>}>
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge tone={confirmado ? 'dark' : churn.fase === 'risco' ? 'danger' : churn.fase === 'reversao' ? 'ok' : 'warn'}>{FASE_LABEL[churn.fase]}</Badge>
          <Badge>{churn.faturamentos}º faturamento desde o vencido</Badge>
          <Badge>{c.qtd_vencidos} título(s) vencido(s) · {brl(c.valor_vencido)}</Badge>
          {churn.mes_churn_contabil && <Badge tone="brand" title="Para o Financeiro, o churn é registrado no mês anterior ao da suspensão">churn contábil de {mesAno(churn.mes_churn_contabil)}</Badge>}
          {churn.prazo_bloqueio && <Badge tone="neutral">bloqueio até {dateBR(churn.prazo_bloqueio)}</Badge>}
        </div>

        {confirmado && (
          <div className="rounded-xl border border-ink-200 bg-ink-50 px-4 py-3 text-[13px]">
            <div className="flex items-center gap-2 font-medium"><UserMinus className="size-4" aria-hidden />Churn confirmado · feito em {dateBR(churn.churn_data ?? churn.confirmado_em)}</div>
            <p className="mt-0.5 text-[12px] text-ink-500">Registrado no sistema em {dateBR(churn.confirmado_em)}{churn.mes_churn_contabil ? ` · contabilizado como churn de ${mesAno(churn.mes_churn_contabil)}` : ''}.</p>
            {churn.confirmacao_obs && <p className="mt-1 text-ink-700">{churn.confirmacao_obs}</p>}
          </div>
        )}

        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Previsão de churn" hint={churn.previsao_sugerida ? `A regra sugere ${mesAno(churn.previsao_sugerida)}. Para casos retroativos, escolha o mês e o ano.` : 'Sem sugestão automática: escolha o mês e o ano.'}>
            <div className="space-y-1">
              <div className="grid grid-cols-[1fr_6.5rem] gap-2">
                <Select value={pMes} onChange={(e) => { setPMes(e.target.value); setManual(true) }} disabled={!podeSalvar} aria-label="Mês da previsão">
                  {MESES_LONGOS.map((n, i) => <option key={n} value={String(i + 1).padStart(2, '0')}>{n}</option>)}
                </Select>
                <Select value={pAno} onChange={(e) => { setPAno(e.target.value); setManual(true) }} disabled={!podeSalvar} aria-label="Ano da previsão">
                  {anos.map((a) => <option key={a} value={a}>{a}</option>)}
                </Select>
              </div>
              {manual && churn.previsao_sugerida && podeSalvar && (
                <button type="button" className="text-[12px] font-medium text-brand-700 hover:underline" onClick={() => { setManual(false); setPMes(churn.previsao_sugerida!.slice(5, 7)); setPAno(churn.previsao_sugerida!.slice(0, 4)) }}>
                  Voltar à sugestão da regra ({mesAno(churn.previsao_sugerida)})
                </button>
              )}
            </div>
          </Field>
          <Field label="ID do cliente" hint="Aparece no relatório semanal.">
            <Input value={idCliente} onChange={(e) => setIdCliente(e.target.value)} disabled={!podeSalvar} placeholder="Ex.: 166" />
          </Field>
        </div>
        <div className="rounded-xl border border-ink-100 p-3">
          <label className="flex items-start gap-2 text-[13px]">
            <input type="checkbox" className="mt-0.5 size-4 accent-brand-600" checked={retencao} disabled={!podeSalvar || confirmado} onChange={(e) => setRetencao(e.target.checked)} />
            <span><b>Em retenção</b> — o cliente pediu cancelamento e está com o time de Retenção.{churn.situacao_contrato && churn.situacao_contrato !== 'Ativo' ? ` Contrato ${churn.situacao_contrato.toLowerCase()}: sai de “A avaliar”.` : ''}</span>
          </label>
          {retencao && (
            <div className="mt-2 pl-6"><Field label="Em retenção desde"><Input type="date" value={retencaoDesde} max={todayISO()} onChange={(e) => setRetencaoDesde(e.target.value)} disabled={!podeSalvar || confirmado} className="sm:w-48" /></Field></div>
          )}
        </div>
        <Field label="Bloqueio antecipado realizado em" hint="Deixe em branco se ainda não foi feito.">
          <Input type="date" value={bloqueio} onChange={(e) => setBloqueio(e.target.value)} disabled={!podeSalvar} className="sm:w-48" />
        </Field>
        <Field label="Situação do caso" hint="Texto que vai no relatório semanal: o que o cliente informou, bloqueio, prazos e o que acontece se não pagar.">
          <Textarea value={obs} onChange={(e) => setObs(e.target.value)} disabled={!podeSalvar} rows={4}
            placeholder="Ex.: Cliente informou quebra de fluxo de caixa e planeja pagar em breve." />
        </Field>

        {/* Confirmação: manual, caso a caso */}
        {podeConfirmar && (
          <div className="rounded-xl border border-ink-100 p-3">
            <div className="mb-1 flex items-center gap-2 text-[13px] font-medium"><AlertTriangle className="size-4 text-orange-700" aria-hidden />Confirmação de churn é manual</div>
            <p className="mb-2 text-[12px] text-ink-500">Cada caso é avaliado separadamente: o sistema nunca confirma churn sozinho, nem para contratos suspensos ou cancelados.</p>
            {modo === null && (confirmado
              ? <div className="flex flex-wrap gap-2"><Button size="sm" onClick={() => { setModo('data'); setDataChurn(churn.churn_data ?? todayISO()) }}>Alterar data do churn</Button><Button size="sm" onClick={() => { setModo('desfazer'); setJustificativa('') }}>Desfazer confirmação (reativação)</Button></div>
              : <Button size="sm" variant="danger" onClick={() => { setModo('confirmar'); setJustificativa(''); setDataChurn(todayISO()) }}><CheckCircle2 className="size-4" aria-hidden />Confirmar churn deste cliente</Button>)}
            {modo === 'data' && (
              <div className="space-y-2">
                <Field label="Data em que o churn foi feito" hint="Pode ser retroativa; o Financeiro contabiliza no mês anterior a ela."><Input type="date" value={dataChurn} max={todayISO()} onChange={(e) => setDataChurn(e.target.value)} className="sm:w-48" /></Field>
                <div className="flex gap-2"><Button size="sm" onClick={() => setModo(null)}>Voltar</Button><Button size="sm" variant="primary" loading={ajustarData.isPending} disabled={!dataChurn} onClick={() => ajustarData.mutate()}>Salvar data</Button></div>
              </div>
            )}
            {(modo === 'confirmar' || modo === 'desfazer') && (
              <div className="space-y-2">
                {modo === 'confirmar' && <Field label="Data em que o churn foi feito" hint="Obrigatória. Pode ser retroativa; o Financeiro contabiliza no mês anterior a ela."><Input type="date" value={dataChurn} max={todayISO()} onChange={(e) => setDataChurn(e.target.value)} className="sm:w-48" /></Field>}
                <Textarea value={justificativa} onChange={(e) => setJustificativa(e.target.value)} autoFocus rows={2}
                  placeholder={modo === 'confirmar' ? 'Por que o churn está sendo confirmado? (obrigatório)' : 'Motivo da reversão ou reativação (obrigatório)'} />
                <div className="flex gap-2">
                  <Button size="sm" onClick={() => setModo(null)}>Voltar</Button>
                  {modo === 'confirmar'
                    ? <Button size="sm" variant="danger" loading={confirmar.isPending} disabled={justificativa.trim().length < 5 || !dataChurn} onClick={() => confirmar.mutate()}>Confirmar churn</Button>
                    : <Button size="sm" variant="primary" loading={desfazer.isPending} disabled={justificativa.trim().length < 5} onClick={() => desfazer.mutate()}>Desfazer confirmação</Button>}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </Modal>
  )
}
