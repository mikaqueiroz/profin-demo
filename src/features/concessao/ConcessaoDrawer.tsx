import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { BadgeCheck, CheckCircle2, Clock, Eye, XCircle } from 'lucide-react'
import { useAuth } from '@/auth/AuthProvider'
import { Badge, Button, Drawer, Select, Textarea } from '@/components/ui'
import { useToast } from '@/components/Toast'
import {
  cancelarConcessao, darCienteConcessao, decidirConcessao, finalizarConcessao, reavaliarConcessao, useAprovadores, useConcessoes,
  type Concessao, type ResultadoReavaliacao,
} from '@/data/concessoes'
import { useClienteDrawer } from '@/features/cliente/ClienteDrawer'
import { brl, cn, dateBR, formatCnpj, MESES } from '@/lib/format'
import { AlcadaBadge, BlocoBadge, PENDENCIA_LABEL, REAVALIACAO_LABEL, SituacaoBadge, vigenciaTom } from './shared'
import { rotaCalculo } from '@/lib/rotas'
import { invalidarConcessao } from '@/data/invalidar'

const mesAno = (iso: string) => `${MESES[Number(iso.slice(5, 7)) - 1]}/${iso.slice(0, 4)}`

function Linha({ rotulo, children }: { rotulo: string; children: React.ReactNode }) {
  return <div className="flex justify-between gap-4 border-b border-ink-100 py-1.5 text-[13px] last:border-0"><dt className="text-ink-500">{rotulo}</dt><dd className="text-right font-medium">{children}</dd></div>
}

export function ConcessaoDrawer({ id, onClose }: { id: number | null; onClose: () => void }) {
  const { data } = useConcessoes()
  const c = (data ?? []).find((x) => x.id === id) ?? null
  return (
    <Drawer open={!!id} onClose={onClose} width={560}
      title={c ? c.cliente_nome : 'Concessão'}
      subtitle={c ? <span className="tabular">Contrato {c.contrato ?? '—'} · {c.cnpj ? formatCnpj(c.cnpj) : 'sem CNPJ'}{c.contrato && <> · <Link to={rotaCalculo({ competencia: c.mes_inicio, contrato: c.contrato })} className="font-sans font-medium text-brand-700 hover:underline" onClick={onClose}>Ver no cálculo de faturamento</Link></>}</span> : undefined}>
      {c && <Conteudo c={c} onClose={onClose} />}
    </Drawer>
  )
}

function Conteudo({ c, onClose }: { c: Concessao; onClose: () => void }) {
  const { profile, can } = useAuth()
  const qc = useQueryClient()
  const toast = useToast()
  const { open: abrirCliente } = useClienteDrawer()
  const aprovadores = useAprovadores()
  const nivel = (aprovadores.data ?? []).find((a) => a.user_id === profile?.id)?.nivel
  const ehFinanceiro = nivel === 'financeiro' || profile?.role === 'admin'
  const ehDiretoria = nivel === 'diretoria' || profile?.role === 'admin'   // o administrador decide também na etapa da Diretoria

  const [obs, setObs] = useState('')
  const [resultado, setResultado] = useState<ResultadoReavaliacao | ''>('')
  const [cancelando, setCancelando] = useState(false)

  const exec = useMutation({
    mutationFn: (fn: () => Promise<unknown>) => fn(),
    onSuccess: async () => { await invalidarConcessao(qc); setObs(''); setResultado(''); setCancelando(false) },
    onError: (e) => toast(e instanceof Error ? e.message : 'Não foi possível concluir a ação', 'error'),
  })
  const rodar = (fn: () => Promise<unknown>, msg: string) => exec.mutate(async () => { await fn(); toast(msg) })

  const aguardaFin = c.situacao === 'aguardando_financeiro'
  const aguardaDir = c.situacao === 'aguardando_diretoria'
  const decide = (aguardaFin && ehFinanceiro) || (aguardaDir && ehDiretoria)
  const periodo = c.qtd_parcelas === 1 ? mesAno(c.mes_inicio) : `${mesAno(c.mes_inicio)} a ${mesAno(c.mes_fim)}`
  const pend = c.pendencia_tipo ? PENDENCIA_LABEL[c.pendencia_tipo] : null
  const podeCancelar = can('concessoes') && !['recusada', 'cancelada'].includes(c.situacao) && (c.situacao !== 'finalizada' || can('concessoesFin'))

  return (
    <div className="space-y-5 px-5 py-4">
      <div className="flex flex-wrap gap-1.5">
        <SituacaoBadge situacao={c.situacao} />
        <AlcadaBadge alcada={c.alcada} />
        <BlocoBadge bloco={c.bloco} />
        <Badge tone={vigenciaTom(c.vigencia)}>{c.vigencia === 'Ativo' ? 'Em vigência' : c.vigencia}</Badge>
        {c.reincidencias > 0 && <Badge tone="warn" title="Concessões anteriores do mesmo cliente nos últimos 12 meses">Reincidente ({c.reincidencias})</Badge>}
      </div>

      {/* Finalização: sinal para o time */}
      {c.situacao === 'finalizada' && (
        <div className={cn('flex items-start gap-3 rounded-xl border px-4 py-3 text-[13px]', c.finalizacao_ciente_em ? 'border-cyan-200 bg-cyan-50 text-cyan-900' : 'border-orange-200 bg-orange-50 text-orange-900')}>
          <BadgeCheck className="mt-0.5 size-5 shrink-0" aria-hidden />
          <div className="min-w-0 flex-1">
            <div className="font-display text-[15px] font-medium">Finalizada pelo Financeiro em {dateBR(c.finalizada_em)}</div>
            <p>Condições registradas no contrato e faturamento ajustado.{c.finalizacao_obs ? ` ${c.finalizacao_obs}` : ''}</p>
            {c.finalizacao_ciente_em
              ? <p className="mt-1 opacity-80">Time ciente em {dateBR(c.finalizacao_ciente_em)}.</p>
              : can('concessoes') && <Button size="sm" variant="primary" className="mt-2" loading={exec.isPending} onClick={() => rodar(() => darCienteConcessao(c.id), 'Ciente registrado')}><Eye className="size-4" aria-hidden />Dar ciente</Button>}
          </div>
        </div>
      )}

      {/* Próxima ação */}
      {pend && c.situacao !== 'finalizada' && (
        <div className="rounded-xl border border-brand-200 bg-brand-50 px-4 py-3 text-[13px]">
          <div className="flex items-center gap-2 font-display text-[15px] font-medium text-brand-800"><Clock className="size-4" aria-hidden />{pend.titulo}</div>

          {(aguardaFin || aguardaDir) && (decide ? (
            <div className="mt-2 space-y-2">
              <Textarea value={obs} onChange={(e) => setObs(e.target.value)} placeholder="Observação da decisão (obrigatória para recusar)" aria-label="Observação da decisão" />
              <div className="flex gap-2">
                <Button variant="primary" loading={exec.isPending} onClick={() => rodar(() => decidirConcessao(c.id, true, obs || null), aguardaFin && c.alcada === 'dupla' ? 'Aprovado: segue para a Diretoria' : 'Concessão aprovada')}><CheckCircle2 className="size-4" aria-hidden />Aprovar</Button>
                <Button variant="danger" loading={exec.isPending} disabled={obs.trim().length < 5} onClick={() => rodar(() => decidirConcessao(c.id, false, obs), 'Pedido recusado')}><XCircle className="size-4" aria-hidden />Recusar</Button>
              </div>
            </div>
          ) : (
            <p className="mt-1 text-ink-700">
              {aguardaFin ? 'Quem decide é o Financeiro (login com esse nível).' : 'Quem decide é a Diretoria (login com esse nível) ou o administrador.'} O administrador vincula os logins em Configurações → Usuários.
            </p>
          ))}

          {c.situacao === 'aprovada' && (ehFinanceiro ? (
            <div className="mt-2 space-y-2">
              <p className="text-ink-700">Depois de registrar as condições no contrato (e no aditivo, no Bloco B) e ajustar o faturamento, finalize para sinalizar o time.</p>
              <Textarea value={obs} onChange={(e) => setObs(e.target.value)} placeholder="Observação (opcional)" aria-label="Observação da finalização" />
              <Button variant="primary" loading={exec.isPending} onClick={() => rodar(() => finalizarConcessao(c.id, obs || null), 'Concessão finalizada — o time foi sinalizado')}><BadgeCheck className="size-4" aria-hidden />Finalizar concessão</Button>
            </div>
          ) : <p className="mt-1 text-ink-700">Aguardando o Financeiro registrar no contrato e finalizar.</p>)}
        </div>
      )}

      {/* Reavaliação */}
      {c.reavaliacao ? (
        <div className="rounded-xl border border-ink-100 px-4 py-3 text-[13px]">
          <div className="font-medium">Reavaliação registrada em {dateBR(c.reavaliacao_em)}</div>
          <p className="mt-0.5">{REAVALIACAO_LABEL[c.reavaliacao]}</p>
          {c.reavaliacao_obs && <p className="mt-1 text-ink-600">{c.reavaliacao_obs}</p>}
        </div>
      ) : c.pendencia_tipo === 'reavaliar' && can('concessoes') && (
        <div className="space-y-2 rounded-xl border border-orange-200 bg-orange-50 px-4 py-3 text-[13px]">
          <div className="font-display text-[15px] font-medium text-orange-900">Fim do período: nova avaliação obrigatória</div>
          <Select value={resultado} onChange={(e) => setResultado(e.target.value as ResultadoReavaliacao)} aria-label="Resultado da reavaliação">
            <option value="">Selecione o resultado…</option>
            {(Object.keys(REAVALIACAO_LABEL) as ResultadoReavaliacao[]).map((k) => <option key={k} value={k}>{REAVALIACAO_LABEL[k]}</option>)}
          </Select>
          <Textarea value={obs} onChange={(e) => setObs(e.target.value)} placeholder="O que foi avaliado com o cliente" aria-label="Descrição da reavaliação" />
          <Button variant="primary" loading={exec.isPending} disabled={!resultado || obs.trim().length < 5} onClick={() => rodar(() => reavaliarConcessao(c.id, resultado as ResultadoReavaliacao, obs), 'Reavaliação registrada')}>Registrar reavaliação</Button>
        </div>
      )}

      <section>
        <h3 className="mb-1 font-display text-[14px] font-medium">Condição concedida</h3>
        <dl>
          <Linha rotulo="Tipo">{c.tipo === 'Isenção total' ? 'Isenção total (100%)' : `Desconto de ${(c.pct * 100).toFixed(c.pct * 100 % 1 === 0 ? 0 : 1).replace('.', ',')}%`}</Linha>
          <Linha rotulo="Período">{periodo} ({c.qtd_parcelas} {c.qtd_parcelas === 1 ? 'mês' : 'meses'})</Linha>
          {c.modulos && <Linha rotulo="Módulo(s)">{c.modulos}</Linha>}
          <Linha rotulo="Valor mensal original">{brl(c.valor_original)}</Linha>
          <Linha rotulo="Prometa deixa de receber / mês">{brl(c.desconto_mes)}</Linha>
          <Linha rotulo="Total concedido">{brl(c.total_concedido)}</Linha>
          {c.mrr_cliente != null && <Linha rotulo="MRR do cliente no pedido">{brl(c.mrr_cliente)}</Linha>}
          <Linha rotulo="Fidelidade">{c.fidelidade && c.fidelidade_meses ? `${c.fidelidade_meses} meses (aditivo contratual)` : 'Sem fidelidade'}</Linha>
          {c.bloco === 'A' && <Linha rotulo="Reuniões de cobertura">{c.cobertura_combinada ? 'Combinadas' : 'Não informado'}</Linha>}
          {c.motivo && <Linha rotulo="Motivo do pedido">{c.motivo}</Linha>}
          <Linha rotulo="Origem">{c.origem}{c.solicitante ? ` · ${c.solicitante}` : ''}</Linha>
        </dl>
      </section>

      {c.motivos_alcada.length > 0 && (
        <section>
          <h3 className="mb-1 font-display text-[14px] font-medium">Enquadramento</h3>
          <ul className="list-disc space-y-0.5 pl-5 text-[13px] text-ink-700">{c.motivos_alcada.map((m) => <li key={m}>{m}</li>)}</ul>
        </section>
      )}
      {c.contexto && (
        <section>
          <h3 className="mb-1 font-display text-[14px] font-medium">Contexto da situação</h3>
          <p className="whitespace-pre-line text-[13px] text-ink-700">{c.contexto}</p>
        </section>
      )}

      <section>
        <h3 className="mb-1 font-display text-[14px] font-medium">Andamento</h3>
        <dl>
          <Linha rotulo="Registrada em">{dateBR(c.created_at)}{c.importado ? ' (importada da planilha)' : ''}</Linha>
          {c.aprovado_em && <Linha rotulo="Aprovada pelo CX">{dateBR(c.aprovado_em)}</Linha>}
          {c.financeiro_em && <Linha rotulo="Decisão do Financeiro">{dateBR(c.financeiro_em)}</Linha>}
          {c.diretoria_em && <Linha rotulo="Decisão da Diretoria">{dateBR(c.diretoria_em)}</Linha>}
          {c.decisao_obs && <Linha rotulo="Observação">{c.decisao_obs}</Linha>}
          <Linha rotulo="Finalizada">{c.finalizada_em ? dateBR(c.finalizada_em) : 'Não'}</Linha>
        </dl>
      </section>

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-ink-100 pt-3">
        {c.cnpj ? <Button size="sm" variant="ghost" onClick={() => abrirCliente(c.cnpj as string)}>Abrir cliente</Button> : <span />}
        {podeCancelar && (cancelando ? (
          <div className="flex w-full flex-col gap-2">
            <Textarea value={obs} onChange={(e) => setObs(e.target.value)} placeholder="Motivo do cancelamento" aria-label="Motivo do cancelamento" />
            <div className="flex justify-end gap-2">
              <Button size="sm" onClick={() => setCancelando(false)}>Voltar</Button>
              <Button size="sm" variant="danger" loading={exec.isPending} disabled={obs.trim().length < 5} onClick={() => rodar(async () => { await cancelarConcessao(c.id, obs); onClose() }, 'Concessão cancelada')}>Confirmar cancelamento</Button>
            </div>
          </div>
        ) : <Button size="sm" variant="ghost" onClick={() => { setCancelando(true); setObs('') }}>Cancelar concessão</Button>)}
      </div>
    </div>
  )
}
