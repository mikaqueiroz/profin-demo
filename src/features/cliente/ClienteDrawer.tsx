import { useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Landmark, Phone, MessageCircle, Mail, Users, CalendarClock, UserRound, ChevronLeft, ChevronRight } from 'lucide-react'
import { useAuth } from '@/auth/AuthProvider'
import { enviarParaCartorio, atualizarCaso } from '@/data/api'
import { useCliente360, usePerfisDoCliente, useUsuarios } from '@/data/queries'
import type { ContatoSla, Interacao } from '@/data/types'
import { Badge, Button, Drawer, Empty, ErrorState, Spinner, td, th } from '@/components/ui'
import { CarteiraBadge, ContratoBadge, FlagBadges, RiscoBadge, StatusBadge } from '@/components/badges'
import { useToast } from '@/components/Toast'
import { brl, cn, dateBR, formatCnpj, int, pct, relativeDays } from '@/lib/format'
import { CANAL_LABEL, RETORNO_LABEL } from '@/lib/labels'
import { ContatoForm } from './ContatoForm'
import { useQueue } from './queue'
import { LinkInterno } from '@/components/links'
import { rotaCalculo, rotaContrato } from '@/lib/rotas'
import { PerfilInline } from '@/features/renovacao/shared'
import { EmpresaCadastro } from '@/features/empresa/EmpresaCadastro'
import { rotuloNota } from '@/lib/notaFiscal'

/** O cliente aberto vive na URL (?cliente=CNPJ): links e o botão voltar funcionam em qualquer tela. */
export function useClienteDrawer() {
  const [params, setParams] = useSearchParams()
  const cnpj = params.get('cliente')
  return {
    cnpj,
    open: (c: string) => setParams((p) => { p.set('cliente', c); return p }, { replace: false }),
    close: () => setParams((p) => { p.delete('cliente'); return p }, { replace: true }),
  }
}

const ICONE_CANAL = { ligacao: Phone, whatsapp: MessageCircle, email: Mail, reuniao: Users, outro: Phone }
type Aba = 'notas' | 'contatos' | 'contratos' | 'historico'

export function ClienteDrawer() {
  const { cnpj, close, open } = useClienteDrawer()
  const queue = useQueue()
  const { can, profile } = useAuth()
  const { data, isLoading, error, refetch } = useCliente360(cnpj)
  const { data: usuarios } = useUsuarios()
  const { data: perfis } = usePerfisDoCliente(cnpj)
  const qc = useQueryClient()
  const toast = useToast()
  const [aba, setAba] = useState<Aba>('notas')
  const [selecionadas, setSelecionadas] = useState<string[]>([])
  const [contatoAberto, setContatoAberto] = useState(true)
  const [empresaAberta, setEmpresaAberta] = useState(false)

  const nomes = useMemo(() => Object.fromEntries((usuarios ?? []).map((u) => [u.id, u.nome ?? u.email])), [usuarios])

  const cartorioMut = useMutation({
    mutationFn: () => enviarParaCartorio(selecionadas),
    onSuccess: () => { void qc.invalidateQueries(); setSelecionadas([]); toast('Notas enviadas a cartório') },
    onError: (e) => toast(e instanceof Error ? e.message : 'Falha ao enviar a cartório', 'error'),
  })
  const assumirMut = useMutation({
    mutationFn: () => atualizarCaso({ cnpj: cnpj as string, responsavel: profile?.id }),
    onSuccess: () => { void qc.invalidateQueries(); toast('Você é o responsável por este caso') },
    onError: (e) => toast(e instanceof Error ? e.message : 'Falha ao atribuir', 'error'),
  })

  const caso = data?.caso
  const resumo = data?.resumo
  const nome = resumo?.nome ?? cnpj ?? ''

  return (
    <>
    <Drawer
      open={!!cnpj}
      onClose={close}
      width={640}
      title={nome}
      subtitle={
        <span className="flex flex-wrap items-center gap-1.5">
          <span className="tabular">{cnpj ? formatCnpj(cnpj) : ''}</span>
          {resumo && <CarteiraBadge carteira={resumo.carteira} />}
          {resumo && <ContratoBadge situacao={resumo.situacao_contrato} />}
          {cnpj && can('fechar') && <button type="button" className="text-[12px] font-medium text-brand-700 hover:underline" onClick={() => setEmpresaAberta(true)} title="Endereço, contatos, dados fiscais e de cobrança no layout do Omie">Cadastro da empresa</button>}
        </span>
      }
    >
      {isLoading && <Spinner />}
      {error && <div className="p-5"><ErrorState error={error} retry={() => void refetch()} /></div>}
      {data && (
        <div className="pb-8">
          {(() => {
            const i = cnpj ? queue.ids.indexOf(cnpj) : -1
            if (i < 0) return null
            return (
              <div className="flex items-center justify-between border-b border-ink-100 bg-brand-25 px-5 py-2 text-[13px]">
                <span className="text-ink-600">Fila de trabalho · <b className="tabular text-ink-900">{i + 1} de {queue.ids.length}</b></span>
                <span className="flex gap-1">
                  <Button size="sm" variant="ghost" disabled={i === 0} onClick={() => open(queue.ids[i - 1])} aria-label="Cliente anterior da fila"><ChevronLeft className="size-4" />Anterior</Button>
                  <Button size="sm" variant="secondary" disabled={i === queue.ids.length - 1} onClick={() => open(queue.ids[i + 1])} aria-label="Próximo cliente da fila">Próximo<ChevronRight className="size-4" /></Button>
                </span>
              </div>
            )
          })()}
          {/* Resumo */}
          <div className="grid grid-cols-3 gap-2 px-5 pt-4">
            <Tile label="Valor em atraso" value={caso ? brl(caso.valor_vencido) : brl(0)} sub={caso ? `${caso.qtd_vencidos} nota(s) · atualizado ${brl(caso.total_atualizado)}` : 'Sem títulos vencidos'} danger={!!caso} />
            <Tile label="Maior atraso" value={caso ? `${caso.maior_atraso} dias` : '—'} sub={caso?.etapa_nome ?? 'Em dia'} />
            <div className="rounded-xl border border-ink-100 p-3">
              <div className="text-[12px] font-medium text-ink-500">Score de risco</div>
              <div className="mt-1.5"><RiscoBadge faixa={data.score?.faixa} score={data.score?.score} /></div>
              {data.score?.motivo && <div className="mt-1 text-[12px] text-ink-500">{data.score.motivo}</div>}
            </div>
          </div>

          {/* Score preditivo: tudo o que o score olha sobre este cliente, e a média de dias de atraso */}
          <div className="mx-5 mt-3 rounded-xl border border-ink-100 p-3" aria-label="Score preditivo do cliente">
            <div className="mb-2 text-[12px] font-semibold uppercase tracking-wide text-ink-500">Score preditivo e histórico de pagamento</div>
            <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5 text-[13px] sm:grid-cols-4">
              <Info rotulo="Score" valor={data.score ? `${Number(data.score.score).toFixed(1).replace('.', ',')}%` : '—'} sub={data.score ? `faixa ${data.score.faixa}` : 'sem título em aberto'} />
              <Info rotulo="Média de atraso" valor={data.atraso ? `${Number(data.atraso.media_dias_atraso).toFixed(1).replace('.', ',')} dias` : 'Nunca atrasou'} sub={data.atraso ? `${int(data.atraso.faturas_com_atraso)} fatura(s) com atraso · maior ${int(data.atraso.maior_atraso_dias)} dias` : 'nenhuma fatura paga ou vencida com atraso'} destaque />
              <Info rotulo="Faturas pagas" valor={data.score ? int(data.score.faturas_pagas) : '—'} sub={data.score ? `${int(data.score.faturas_atraso)} pagas com atraso` : undefined} />
              <Info rotulo="Taxa de atraso" valor={data.score ? pct(data.score.taxa_atraso, 0) : '—'} sub="faturas pagas com atraso" />
              <Info rotulo="Títulos vencidos" valor={data.score ? int(data.score.vencidos) : String(caso?.qtd_vencidos ?? 0)} sub={caso ? `${brl(caso.valor_vencido)} em atraso` : 'em dia'} />
              <Info rotulo="Valor médio em aberto" valor={data.score ? brl(data.score.valor_medio) : '—'} />
              <Info rotulo="MRR" valor={data.resumo ? brl(data.resumo.mrr) : '—'} sub={data.resumo ? `${int(data.resumo.qtd_contratos)} contrato(s)` : undefined} />
              <Info rotulo="Carteira" valor={data.resumo?.carteira ?? '—'} sub={data.resumo?.cliente_desde ? `cliente desde ${dateBR(data.resumo.cliente_desde)}` : undefined} />
            </dl>
            {data.score?.motivo && <p className="mt-2 border-t border-ink-100 pt-2 text-[12.5px] text-ink-600"><span className="font-medium text-ink-700">Por que este score:</span> {data.score.motivo}</p>}
          </div>

          {caso && (
            <div className="mx-5 mt-3 flex flex-wrap items-center gap-1.5">
              <StatusBadge status={caso.status_trabalho} />
              <FlagBadges cartorio={caso.qtd_cartorio > 0} assessoria={caso.qtd_assessoria > 0} rj={caso.recuperacao_judicial}
                bloqueio={caso.bloqueio_previsto} suspenso={caso.situacao_contrato === 'Suspenso'} marcos={caso.marcos} />
              {caso.motivo_acao_hoje && <Badge tone="warn"><CalendarClock className="size-3" aria-hidden />{caso.motivo_acao_hoje}</Badge>}
            </div>
          )}
          {caso && (
            <div className="mx-5 mt-3 rounded-lg bg-brand-50 px-3 py-2 text-[13px] text-ink-800">
              <span className="font-medium">Ação sugerida pela régua:</span> {caso.acao_sugerida}
              {caso.promessa_data && <> · <span className="font-medium">Promessa:</span> {dateBR(caso.promessa_data)}{caso.promessa_valor ? ` (${brl(caso.promessa_valor)})` : ''}</>}
              {caso.proximo_contato && <> · <span className="font-medium">Retornar em:</span> {dateBR(caso.proximo_contato)}</>}
              <div className="mt-1 flex items-center gap-1 text-ink-500">
                <UserRound className="size-3.5" aria-hidden />
                {caso.responsavel_nome ? `Responsável: ${caso.responsavel_nome}` : 'Sem responsável'}
                {!caso.responsavel && can('cobrar') && <button onClick={() => assumirMut.mutate()} className="ml-1 font-medium text-brand-700 hover:underline">Assumir</button>}
              </div>
            </div>
          )}

          {/* Registrar contato */}
          {caso && !caso.recuperacao_judicial && can('cobrar') && (
            <div className="mx-5 mt-4 rounded-xl border border-ink-100">
              <button onClick={() => setContatoAberto((v) => !v)} className="flex w-full items-center justify-between px-4 py-3 text-left font-medium" aria-expanded={contatoAberto}>
                Registrar contato
                <span className="text-[12px] font-normal text-ink-500">{caso.ultimo_contato ? `último contato ${relativeDays(caso.dias_sem_contato)}` : 'nenhum contato ainda'}</span>
              </button>
              {contatoAberto && (
                <div className="border-t border-ink-100 p-4">
                  <ContatoForm key={`${cnpj}-${data.interacoes.length}`} cnpj={cnpj as string} vencidos={data.vencidos} statusAtual={caso.status_trabalho} />
                </div>
              )}
            </div>
          )}
          {caso?.recuperacao_judicial && (
            <div className="mx-5 mt-4 rounded-xl border border-ink-200 bg-ink-100 p-4 text-[13px]">
              <strong>Recuperação judicial.</strong> A cobrança ativa está bloqueada para este cliente: não há régua automática nem registro de contatos.
            </div>
          )}

          {/* Abas */}
          <div className="mx-5 mt-5 flex gap-1 border-b border-ink-100" role="tablist">
            {([['notas', `Notas fiscais${data.vencidos.length ? ` (${data.vencidos.length})` : ''}`], ['contatos', `Contatos (${data.interacoes.length})`], ['contratos', `Contratos (${data.contratos.length})`], ['historico', 'Histórico']] as const).map(([k, label]) => (
              <button key={k} role="tab" aria-selected={aba === k} onClick={() => setAba(k)}
                className={cn('-mb-px border-b-2 px-3 py-2 text-[13px] font-medium', aba === k ? 'border-brand-600 text-brand-700' : 'border-transparent text-ink-500 hover:text-ink-900')}>
                {label}
              </button>
            ))}
          </div>

          {aba === 'notas' && (
            <div className="px-5 pt-3">
              {data.vencidos.length === 0 ? <Empty title="Nenhuma nota vencida">Este cliente está em dia.</Empty> : (
                <>
                  {can('cartorio') && selecionadas.length > 0 && (
                    <div className="mb-2 flex items-center justify-between rounded-lg bg-brand-100 px-3 py-2 text-[13px]">
                      <span>{selecionadas.length} nota(s) selecionada(s)</span>
                      <Button size="sm" variant="primary" loading={cartorioMut.isPending} onClick={() => cartorioMut.mutate()}><Landmark className="size-4" aria-hidden />Enviar a cartório</Button>
                    </div>
                  )}
                  <div className="overflow-x-auto">
                    <table className="w-full text-[13px]">
                      <thead><tr className="border-b border-ink-100">
                        {can('cartorio') && <th className={th} />}
                        <th className={th}>NF</th><th className={th}>Venc.</th><th className={cn(th, 'text-right')}>Dias</th>
                        <th className={cn(th, 'text-right')}>Saldo</th><th className={cn(th, 'text-right')}>Encargos</th><th className={cn(th, 'text-right')}>Total</th>
                      </tr></thead>
                      <tbody>
                        {data.vencidos.map((t) => {
                          const enc = t.multa + t.juros + t.custas + t.honorarios
                          const pode = can('cartorio') && !!t.nota_fiscal && !t.em_cartorio
                          return (
                            <tr key={t.id_omie} className="border-b border-ink-100 last:border-0">
                              {can('cartorio') && (
                                <td className={td}>
                                  <input type="checkbox" disabled={!pode} aria-label={`Selecionar ${t.nota_fiscal}`} className="size-4 accent-brand-600"
                                    checked={!!t.nota_fiscal && selecionadas.includes(t.nota_fiscal)}
                                    onChange={(e) => setSelecionadas((s) => e.target.checked ? [...s, t.nota_fiscal as string] : s.filter((x) => x !== t.nota_fiscal))} />
                                </td>
                              )}
                              <td className={td}>
                                <div className="font-medium">{rotuloNota(t.nota_fiscal) ?? t.numero_documento ?? '—'}</div>
                                <div className="mt-0.5 flex gap-1">
                                  {t.em_cartorio && <Badge tone="brand">Cartório</Badge>}
                                  {t.enviado_assessoria && <Badge tone="brand">Assessoria</Badge>}
                                  {t.situacao.toLowerCase().startsWith('recebido parc') && <Badge tone="warn">Parcial</Badge>}
                                </div>
                              </td>
                              <td className={cn(td, 'tabular')}>{dateBR(t.vencimento)}</td>
                              <td className={cn(td, 'tabular text-right font-medium', t.dias_vencidos >= 60 ? 'text-danger-700' : '')}>{t.dias_vencidos}d</td>
                              <td className={cn(td, 'tabular text-right')}>{brl(t.valor_a_receber)}</td>
                              <td className={cn(td, 'tabular text-right text-ink-500')} title={`Multa ${brl(t.multa)} · Juros ${brl(t.juros)} · Custas ${brl(t.custas)} · Honorários ${brl(t.honorarios)}`}>{brl(enc)}</td>
                              <td className={cn(td, 'tabular text-right font-semibold')}>{brl(t.total_atualizado)}</td>
                            </tr>
                          )
                        })}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </div>
          )}

          {aba === 'contatos' && (
            <ol className="space-y-3 px-5 pt-4">
              {data.interacoes.length === 0 && <Empty title="Nenhum contato registrado">Use “Registrar contato” para começar o histórico.</Empty>}
              {data.interacoes.map((i) => <LinhaContato key={i.id} i={i} quem={i.responsavel ? nomes[i.responsavel] : undefined} sla={data.sla.find((s) => s.interacao_id === i.id)} />)}
            </ol>
          )}

          {aba === 'contratos' && (
            <div className="space-y-2 px-5 pt-4">
              {data.contratos.length === 0 && <Empty title="Sem contratos" />}
              {data.contratos.map((k) => (
                <div key={k.numero} className="rounded-xl border border-ink-100 p-3 text-[13px]">
                  <div className="flex items-center justify-between"><span className="flex flex-wrap items-center gap-x-3"><span className="font-medium">{k.numero}</span><LinkInterno to={rotaContrato(k.numero)} onClick={close}>Ficha</LinkInterno><LinkInterno to={rotaCalculo({ contrato: k.numero })} onClick={close}>Cálculo</LinkInterno></span><ContratoBadge situacao={k.situacao} /></div>
                  <div className="mt-1 grid grid-cols-2 gap-x-4 gap-y-0.5 text-ink-600">
                    <span>Valor mensal: <b className="tabular text-ink-900">{brl(k.valor_mensal)}</b></span>
                    <span>Faturamento: <b className="text-ink-900">{k.tipo_faturamento ?? 'Mensal'}{k.dia_faturamento ? `, dia ${k.dia_faturamento}` : ''}</b></span>
                    <span>Vigência: <b className="tabular text-ink-900">{dateBR(k.vigencia_inicial)} → {dateBR(k.vigencia_final)}</b></span>
                    <span>Vendedor: <b className="text-ink-900">{k.vendedor ?? '—'}</b></span>
                  </div>
                  {k.situacao === 'Ativo' && (
                    <div className="mt-3 border-t border-ink-100 pt-2.5">
                      <div className="mb-1.5 text-[12px] font-medium text-ink-500">Renovação: índice · pagamento · modelo (salvo no contrato)</div>
                      <PerfilInline numero={k.numero} perfil={perfis?.find((p) => p.numero_contrato === k.numero) ?? null} compact />
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}

          {aba === 'historico' && (
            <div className="overflow-x-auto px-5 pt-3">
              <table className="w-full text-[13px]">
                <thead><tr className="border-b border-ink-100"><th className={th}>NF</th><th className={th}>Emissão</th><th className={th}>Venc.</th><th className={th}>Situação</th><th className={cn(th, 'text-right')}>Valor</th><th className={th}>Pago em</th></tr></thead>
                <tbody>
                  {data.titulos.map((t) => (
                    <tr key={t.id_omie} className="border-b border-ink-100 last:border-0">
                      <td className={td}>{rotuloNota(t.nota_fiscal) ?? '—'}</td>
                      <td className={cn(td, 'tabular')}>{dateBR(t.emissao)}</td>
                      <td className={cn(td, 'tabular')}>{dateBR(t.vencimento)}</td>
                      <td className={td}><Badge tone={t.vencido ? 'danger' : t.pago ? 'ok' : 'neutral'}>{t.situacao}</Badge></td>
                      <td className={cn(td, 'tabular text-right')}>{brl(t.valor_conta)}</td>
                      <td className={cn(td, 'tabular')}>{dateBR(t.ultimo_recebimento)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="mt-2 text-[12px] text-ink-500">Últimos 60 títulos.</p>
            </div>
          )}
        </div>
      )}
    </Drawer>
    {empresaAberta && cnpj && <EmpresaCadastro cnpj={cnpj} onClose={() => setEmpresaAberta(false)} />}
    </>
  )
}

function Tile({ label, value, sub, danger }: { label: string; value: string; sub?: string; danger?: boolean }) {
  return (
    <div className="rounded-xl border border-ink-100 p-3">
      <div className="text-[12px] font-medium text-ink-500">{label}</div>
      <div className={cn('tabular mt-1 font-display text-[18px] font-medium', danger && 'text-danger-700')}>{value}</div>
      {sub && <div className="text-[12px] text-ink-500">{sub}</div>}
    </div>
  )
}

const SLA_ROTULO: Record<ContatoSla['situacao_sla'], { texto: string; tom: 'ok' | 'warn' | 'danger' | 'brand' | 'neutral' }> = {
  cumprido: { texto: 'Pagou no prazo', tom: 'ok' }, pago_com_atraso: { texto: 'Pagou com atraso', tom: 'warn' }, aguardando: { texto: 'Aguardando o prazo', tom: 'brand' },
  vencido: { texto: 'Prazo vencido sem pagamento', tom: 'danger' }, sem_prazo: { texto: '', tom: 'neutral' }, sem_titulo: { texto: '', tom: 'neutral' },
}

function LinhaContato({ i, quem, sla }: { i: Interacao; quem?: string; sla?: ContatoSla }) {
  const Icon = ICONE_CANAL[i.canal]
  return (
    <li className="flex gap-3">
      <div className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-full bg-brand-100 text-brand-700"><Icon className="size-4" aria-hidden /></div>
      <div className="min-w-0 flex-1 text-[13px]">
        <div className="flex flex-wrap items-baseline gap-x-2">
          <span className="font-medium">{CANAL_LABEL[i.canal]} · {RETORNO_LABEL[i.retorno]}</span>
          <span className="text-ink-500">{dateBR(i.data)}{quem ? ` · ${quem}` : ''}</span>
        </div>
        {i.motivo && <div className="text-ink-600">Motivo: {i.motivo}</div>}
        {i.promessa_data && <div className="text-ink-600">Promessa para {dateBR(i.promessa_data)}{i.promessa_valor ? ` (${brl(i.promessa_valor)}${i.promessa_base === 'original' ? ', valor original' : i.promessa_base === 'atualizado' ? ', valor atualizado' : ''})` : ''}</div>}
        {sla?.nfs?.length ? <div className="text-ink-600">Notas conversadas: {sla.nfs.join(', ')}</div> : null}
        {sla && SLA_ROTULO[sla.situacao_sla].texto && (
          <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
            <Badge tone={SLA_ROTULO[sla.situacao_sla].tom}>{SLA_ROTULO[sla.situacao_sla].texto}</Badge>
            <span className="text-[12px] text-ink-500">
              prazo de {sla.prazo_dias} dia(s) a partir do contato{sla.pago_em ? ` · pago em ${dateBR(sla.pago_em)} (${sla.dias_ate_pagamento} dia(s) após o contato${(sla.dias_de_atraso ?? 0) > 0 ? `, ${sla.dias_de_atraso} de atraso` : ''})` : ''}
            </span>
          </div>
        )}
        {i.observacao && <div className="mt-0.5 text-ink-800">{i.observacao}</div>}
        {i.proximo_contato && <div className="text-ink-500">Retorno agendado: {dateBR(i.proximo_contato)}</div>}
      </div>
    </li>
  )
}

function Info({ rotulo, valor, sub, destaque }: { rotulo: string; valor: string; sub?: string; destaque?: boolean }) {
  return (
    <div className={cn(destaque && 'rounded-lg bg-brand-50 px-2 py-1')}>
      <dt className="text-[11.5px] text-ink-500">{rotulo}</dt>
      <dd className="font-semibold tabular text-ink-900">{valor}</dd>
      {sub && <dd className="text-[11.5px] text-ink-500">{sub}</dd>}
    </div>
  )
}
