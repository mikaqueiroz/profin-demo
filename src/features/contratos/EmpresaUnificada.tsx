import { Link } from 'react-router-dom'
import { ArrowUpRight } from 'lucide-react'
import { useEmpresaUnificada, type ContratoDaEmpresa } from '@/data/empresaFicha'
import { Badge, Spinner } from '@/components/ui'
import { brl, cn, competenciaLabel, dateBR, int } from '@/lib/format'
import { rotaDescontos, rotaPipeline } from '@/lib/rotas'

const TOM = { Ativo: 'ok', Suspenso: 'warn', Cancelado: 'neutral' } as const
const TOM_RISCO = (r: string | null | undefined): 'ok' | 'warn' | 'danger' | 'neutral' => (r === 'Alto' ? 'danger' : r === 'Médio' ? 'warn' : r === 'Baixo' ? 'ok' : 'neutral')

function Titulo({ children, to, rotulo }: { children: React.ReactNode; to?: string; rotulo?: string }) {
  return (
    <div className="mb-1.5 flex items-center justify-between">
      <div className="text-[11px] font-semibold uppercase tracking-wide text-ink-500">{children}</div>
      {to && <Link to={to} className="inline-flex items-center gap-0.5 text-[12px] font-medium text-brand-700 hover:underline">{rotulo}<ArrowUpRight className="size-3" aria-hidden /></Link>}
    </div>
  )
}
function Dado({ rotulo, children }: { rotulo: string; children: React.ReactNode }) {
  if (!children) return null
  return <div><div className="text-[11px] font-semibold uppercase tracking-wide text-ink-500">{rotulo}</div><div className="mt-0.5 text-[13px] text-ink-800">{children || <span className="text-ink-300">—</span>}</div></div>
}
function Indicador({ rotulo, valor, tom }: { rotulo: string; valor: React.ReactNode; tom?: 'bad' | 'warn' }) {
  return <div className="rounded-xl border border-ink-100 px-3 py-2"><div className="text-[11px] uppercase tracking-wide text-ink-500">{rotulo}</div><div className={cn('tabular mt-0.5 text-[16px] font-semibold text-ink-900', tom === 'bad' && 'text-danger-700', tom === 'warn' && 'text-orange-700')}>{valor}</div></div>
}
const dias = (n: number | null) => (n == null ? '' : n === 0 ? 'hoje' : n > 0 ? `em ${int(n)} dia(s)` : `há ${int(-n)} dia(s)`)

function Contratos({ lista, atual, onAbrir }: { lista: ContratoDaEmpresa[]; atual: string; onAbrir: (n: string) => void }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[820px] text-[12.5px]">
        <thead><tr className="text-left text-[11px] uppercase tracking-wide text-ink-500"><th className="py-1 pr-3">Contrato</th><th className="pr-3">Situação</th><th className="pr-4 text-right">Mensal</th><th className="pr-3">Vigência</th><th className="pr-3">Prazo inicial até</th><th className="pr-3">Próx. renovação</th><th className="pr-3">Próx. reajuste</th><th className="pr-3">Índice</th><th>Modelo</th></tr></thead>
        <tbody>{lista.map((k) => (
          <tr key={k.numero} className={cn('border-t border-ink-100', k.numero === atual && 'bg-brand-25')}>
            <td className="py-1.5 pr-3">{k.numero === atual ? <b>{k.numero}</b> : <button type="button" onClick={() => onAbrir(k.numero)} className="font-medium text-brand-700 hover:underline">{k.numero}</button>}</td>
            <td className="pr-3"><Badge tone={TOM[k.situacao]}>{k.situacao}</Badge></td>
            <td className="tabular pr-4 text-right">{brl(k.valor_mensal)}</td>
            <td className="whitespace-nowrap pr-3">{k.vigencia_inicial ? dateBR(k.vigencia_inicial) : '—'}{k.vigencia_final ? ` → ${dateBR(k.vigencia_final)}` : ''}</td>
            <td className="whitespace-nowrap pr-3">{k.prazo_inicial_fim ? dateBR(k.prazo_inicial_fim) : '—'}{k.em_prazo_inicial ? <span className="ml-1 text-[11px] text-ink-500">(em andamento)</span> : null}</td>
            <td className="whitespace-nowrap pr-3">{k.situacao === 'Ativo' && k.proxima_renovacao ? <>{dateBR(k.proxima_renovacao)}<span className="block text-[11px] text-ink-500">{dias(k.dias_renovacao)}</span></> : '—'}</td>
            <td className="whitespace-nowrap pr-3">{k.situacao === 'Ativo' && k.proximo_reajuste ? <>{dateBR(k.proximo_reajuste)}<span className="block text-[11px] text-ink-500">{dias(k.dias_reajuste)}</span></> : '—'}</td>
            <td className="pr-3">{k.indice ?? '—'}</td>
            <td>{k.isento_renovacao ? 'isento' : (k.modelo_renovacao ?? '—')}</td>
          </tr>))}
        </tbody>
      </table>
    </div>
  )
}

/** Visão única da empresa: o que antes ficava em outras abas (cobrança, risco, performance, churn, descontos, perdas) junto dos contratos e das datas de renovação e reajuste. */
export function EmpresaUnificadaAba({ cnpj, numeroAtual, onAbrir, cadastro }: { cnpj: string; numeroAtual: string; onAbrir: (n: string) => void; cadastro: React.ReactNode }) {
  const q = useEmpresaUnificada(cnpj)
  if (q.isLoading) return <Spinner />
  const u = q.data
  if (!u) return <p className="text-ink-500">Não foi possível carregar a empresa.</p>
  const c = u.cobranca; const p = u.performance
  const ativos = u.contratos.filter((k) => k.situacao === 'Ativo').length
  return (
    <div className="space-y-5">
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        <Indicador rotulo="MRR da empresa" valor={brl(u.mrr)} />
        <Indicador rotulo="Contratos ativos" valor={`${int(ativos)} de ${int(u.contratos.length)}`} />
        <Indicador rotulo="Vencido (atualizado)" valor={c && c.valor_vencido > 0 ? brl(c.total_atualizado) : 'em dia'} tom={c && c.valor_vencido > 0 ? 'bad' : undefined} />
        <Indicador rotulo="Risco de churn" valor={p?.risco_churn ?? '—'} tom={p?.risco_churn === 'Alto' ? 'bad' : p?.risco_churn === 'Médio' ? 'warn' : undefined} />
      </div>

      {cadastro}

      <div><Titulo>Contratos da empresa</Titulo>{u.contratos.length ? <Contratos lista={u.contratos} atual={numeroAtual} onAbrir={onAbrir} /> : <p className="text-ink-500">Nenhum contrato.</p>}</div>

      <div>
        <Titulo to={rotaPipeline(cnpj)} rotulo="Cobrança deste cliente">Cobrança</Titulo>
        {!c ? <p className="text-ink-500">Sem informação de cobrança.</p> : (
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {c.etapa_nome && <Badge tone={c.qtd_vencidos ? 'warn' : 'neutral'} title={c.acao_sugerida ?? undefined}>Régua: {c.etapa_nome}{c.dias_na_etapa != null ? ` · ${int(c.dias_na_etapa)} dia(s)` : ''}</Badge>}
              {c.recuperacao_judicial && <Badge tone="danger">Recuperação judicial</Badge>}
              {c.qtd_cartorio > 0 && <Badge tone="danger">{int(c.qtd_cartorio)} no cartório</Badge>}
              {c.qtd_assessoria > 0 && <Badge tone="warn">{int(c.qtd_assessoria)} na assessoria</Badge>}
              {c.bloqueio_previsto && <Badge tone="warn">bloqueio previsto</Badge>}
              {c.status_trabalho && <Badge tone="neutral">{c.status_trabalho.replace(/_/g, ' ')}</Badge>}
            </div>
            <div className="grid gap-x-4 gap-y-2 sm:grid-cols-4">
              <Dado rotulo="Vencidos">{c.qtd_vencidos ? `${int(c.qtd_vencidos)} título(s) · ${brl(c.valor_vencido)}` : 'nenhum'}</Dado>
              <Dado rotulo="Maior atraso">{c.maior_atraso ? `${int(c.maior_atraso)} dia(s)` : ''}</Dado>
              <Dado rotulo="A vencer">{c.qtd_abertos - c.qtd_vencidos > 0 ? `${int(c.qtd_abertos - c.qtd_vencidos)} título(s)` : ''}</Dado>
              <Dado rotulo="Responsável">{c.responsavel_nome}</Dado>
              <Dado rotulo="Último contato">{c.ultimo_contato ? `${dateBR(c.ultimo_contato.slice(0, 10))}${c.dias_sem_contato != null ? ` (${int(c.dias_sem_contato)} dia(s))` : ''}` : ''}</Dado>
              <Dado rotulo="Próximo contato">{c.proximo_contato ? dateBR(c.proximo_contato) : ''}</Dado>
              <Dado rotulo="Promessa de pagamento">{c.promessa_data ? `${dateBR(c.promessa_data)}${c.promessa_valor ? ` · ${brl(c.promessa_valor)}` : ''}` : ''}</Dado>
              <Dado rotulo="Score de risco">{u.score ? `${u.score.faixa} (${Math.round(u.score.score)}) · ${int(u.score.faturas_atraso)} atraso(s) em ${int(u.score.faturas_atraso + u.score.faturas_pagas)} fatura(s)` : c.faixa_risco ?? ''}</Dado>
            </div>
          </div>
        )}
      </div>

      <div>
        <Titulo to="/performance" rotulo="Performance financeira">Performance e churn</Titulo>
        {!p && !u.churn ? <p className="text-ink-500">Sem análise de performance nem caso de churn.</p> : (
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {p?.risco_financeiro && <Badge tone={TOM_RISCO(p.risco_financeiro)}>risco financeiro {p.risco_financeiro}</Badge>}
              {p?.risco_churn && <Badge tone={TOM_RISCO(p.risco_churn)}>risco de churn {p.risco_churn}</Badge>}
              {u.churn?.confirmado_em && <Badge tone="danger">churn confirmado</Badge>}
            </div>
            <div className="grid gap-x-4 gap-y-2 sm:grid-cols-4">
              <Dado rotulo="Health score">{p?.hs != null ? `${Math.round(p.hs)}%` : ''}</Dado>
              <Dado rotulo="Ciclo de vida">{p?.ciclo_vida}</Dado>
              <Dado rotulo="Responsável">{p?.responsavel}</Dado>
              <Dado rotulo="Ação recomendada">{p?.acao_recomendada ? `${p.acao_recomendada}${p.acao_praticada ? ' (praticada)' : ''}` : ''}</Dado>
              <Dado rotulo="Motivo da inadimplência">{p?.motivo}</Dado>
              <Dado rotulo="Churn previsto">{u.churn?.previsao_mes ? competenciaLabel(u.churn.previsao_mes) : ''}</Dado>
              <Dado rotulo="Retenção até">{u.churn?.retencao_em ? dateBR(u.churn.retencao_em) : ''}</Dado>
              <Dado rotulo="Situação do caso">{u.churn?.observacao}</Dado>
            </div>
          </div>
        )}
      </div>

      <div>
        <Titulo to={rotaDescontos(cnpj)} rotulo="Descontos e isenções">Descontos e isenções vigentes</Titulo>
        {!u.concessoes.length ? <p className="text-ink-500">Nenhum desconto vigente ou pendente.</p> : (
          <table className="w-full text-[12.5px]"><thead><tr className="text-left text-[11px] uppercase tracking-wide text-ink-500"><th className="py-1">Contrato</th><th>Desconto</th><th>Período</th><th className="text-right">Por mês</th><th>Situação</th><th>Módulos</th></tr></thead>
            <tbody>{u.concessoes.map((d) => <tr key={d.id} className="border-t border-ink-100"><td className="py-1">{d.contrato ?? '—'}</td><td>{d.tipo === 'Isenção total' ? 'Isenção total' : `${(d.pct * 100).toFixed(1)}%`}</td><td>{competenciaLabel(d.mes_inicio)} → {competenciaLabel(d.mes_fim)} ({d.qtd_parcelas}x)</td><td className="tabular text-right">{brl(d.desconto_mes)}</td><td>{d.situacao.replace(/_/g, ' ')}</td><td>{d.modulos ?? '—'}</td></tr>)}</tbody></table>
        )}
      </div>

      {u.perdas.qtd > 0 && <div><Titulo to="/perdas" rotulo="Perdas">Perdas</Titulo><p>{int(u.perdas.qtd)} título(s) baixado(s) como perda · {brl(u.perdas.valor)}{u.perdas.ultima_baixa ? ` · última baixa em ${competenciaLabel(u.perdas.ultima_baixa)}` : ''}</p></div>}
    </div>
  )
}
