import { CalendarClock, Clock, Hourglass, UserMinus } from 'lucide-react'
import type { ChurnRisco } from '@/data/concessoes'
import type { PipelineCliente } from '@/data/types'
import { Badge } from '@/components/ui'
import { CarteiraBadge, FlagBadges, RiscoBadge, StatusBadge } from '@/components/badges'
import { brl, cn, dateShort, MESES, relativeDays } from '@/lib/format'

const mesCurto = (iso: string) => `${MESES[Number(iso.slice(5, 7)) - 1]}/${iso.slice(2, 4)}`
const iniciais = (nome: string | null) => (nome ?? '').split(' ').filter(Boolean).slice(0, 2).map((p) => p[0]).join('').toUpperCase()

export function PipelineCard({ c, churn, onChurn, mostrarEtapa, draggable, onOpen, onDragStart, onDragEnd }: {
  c: PipelineCliente
  /** Na aba de risco de churn: faturamentos desde o 1º título vencido e prazo de bloqueio. */
  churn?: ChurnRisco
  /** Abre o acompanhamento manual do churn (previsão, situação, confirmação). */
  onChurn?: () => void
  /** Na visão "Andamento" mostra a etapa da régua; na visão "Régua" mostra o andamento. */
  mostrarEtapa: boolean
  draggable: boolean
  onOpen: () => void
  onDragStart?: (e: React.DragEvent) => void
  onDragEnd?: () => void
}) {
  const hoje = !!c.motivo_acao_hoje
  const semContato = c.status_trabalho === 'sem_contato'
  return (
    <article
      draggable={draggable}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      onClick={onOpen}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onOpen() } }}
      tabIndex={0}
      role="button"
      aria-label={`${c.nome}, ${brl(c.valor_vencido)} em atraso (${brl(c.total_atualizado)} atualizado) há ${c.maior_atraso} dias`}
      className={cn(
        'group rounded-xl border bg-white p-3 text-left shadow-[0_1px_0_rgba(23,24,29,.04)] transition-shadow hover:shadow-md',
        draggable && 'cursor-grab active:cursor-grabbing',
        hoje ? 'border-teal-200' : 'border-ink-100',
      )}
    >
      {hoje && (
        <div className="-mx-3 -mt-3 mb-2.5 flex items-center gap-1.5 rounded-t-xl bg-teal-100 px-3 py-1 text-[12px] font-medium text-teal-800">
          <CalendarClock className="size-3.5" aria-hidden />{c.motivo_acao_hoje}
        </div>
      )}
      {churn && (
        <div className={cn('-mx-3 mb-2.5 px-3 py-1.5 text-[12px]', hoje ? '' : '-mt-3 rounded-t-xl', churn.fase === 'confirmado' ? 'bg-ink-800 text-white' : churn.fase === 'retencao' ? 'bg-brand-100 text-brand-800' : churn.fase === 'avaliar' ? 'bg-ink-100 text-ink-700' : churn.fase === 'reversao' ? 'bg-cyan-100 text-cyan-800' : churn.fase === 'risco' ? 'bg-danger-50 text-danger-700' : 'bg-orange-100 text-orange-700')}>
          <div className="flex items-center gap-1.5 font-medium">
            <UserMinus className="size-3.5 shrink-0" aria-hidden />
            <span className="min-w-0 flex-1">
              {churn.fase === 'confirmado' ? `Churn confirmado · feito em ${dateShort(churn.churn_data ?? churn.confirmado_em)}`
                : churn.fase === 'retencao' ? `Em retenção desde ${dateShort(churn.retencao_desde)} · contrato ${(churn.situacao_contrato ?? '').toLowerCase()}`
                : churn.fase === 'avaliar' ? `Contrato ${(churn.situacao_contrato ?? '').toLowerCase()} com título vencido: avaliar`
                : `${churn.faturamentos}º faturamento desde o vencido${churn.acima_limite ? ' · acima do limite' : ''}${churn.em_retencao ? ' · em retenção' : ''}`}
            </span>
            {onChurn && <button type="button" onClick={(e) => { e.stopPropagation(); onChurn() }} onKeyDown={(e) => e.stopPropagation()} className="shrink-0 rounded px-1.5 py-0.5 text-[11px] font-semibold underline-offset-2 hover:underline">Editar</button>}
          </div>
          {churn.previsao_mes && churn.fase !== 'confirmado' && (
            <div className="mt-0.5 font-semibold">
              Previsão de churn: {mesCurto(churn.previsao_mes)}
              {churn.prazo_bloqueio && <span className="font-normal opacity-80"> · bloqueio até {dateShort(churn.prazo_bloqueio)}</span>}
            </div>
          )}
          {churn.bloqueio_antecipado_em && <div className="mt-0.5 opacity-80">Bloqueio antecipado em {dateShort(churn.bloqueio_antecipado_em)}</div>}
        </div>
      )}
      <div className="flex items-start justify-between gap-2">
        <h3 className="line-clamp-2 font-display text-[14px] font-medium leading-snug">{c.nome}</h3>
        <CarteiraBadge carteira={c.carteira} />
      </div>

      <div className="mt-2 flex items-baseline justify-between gap-2">
        <span className="tabular font-display text-[17px] font-medium text-ink-900" title="Valor original em atraso">{brl(c.valor_vencido)}</span>
        <span className="tabular text-[12px] text-ink-500">{c.qtd_vencidos} NF · <b className={cn(c.maior_atraso >= 60 ? 'text-danger-700' : 'text-ink-800')}>{c.maior_atraso}d</b></span>
      </div>
      <div className="tabular -mt-0.5 text-[11.5px] text-ink-500" title="Com multa, juros, custas e honorários">atualizado {brl(c.total_atualizado)}</div>

      <div className="mt-2 flex flex-wrap gap-1">
        <RiscoBadge faixa={c.faixa_risco} score={c.score} compact aoVivo />
        <FlagBadges cartorio={c.qtd_cartorio > 0} assessoria={c.qtd_assessoria > 0} bloqueio={c.bloqueio_previsto}
          suspenso={c.situacao_contrato === 'Suspenso'} marcos={c.marcos} />
      </div>

      {c.status_trabalho === 'em_contato' && c.em_contato_desde && (
        <div className="mt-2 flex items-center gap-1.5 rounded-md bg-brand-25 px-2 py-1 text-[12px] text-ink-700" title="Contato feito; aguardando o retorno do cliente">
          <Hourglass className="size-3.5 shrink-0 text-brand-700" aria-hidden />
          <span>Aguardando retorno há <b className="tabular">{c.dias_aguardando_retorno ?? 0}d</b> <span className="text-ink-500">· desde {dateShort(c.em_contato_desde)}</span></span>
        </div>
      )}

      <div className="mt-2.5 flex items-center justify-between gap-2 border-t border-ink-100 pt-2 text-[12px] text-ink-500">
        <div className="flex min-w-0 items-center gap-1.5">
          {mostrarEtapa ? <Badge tone="neutral">{c.etapa_nome}</Badge> : <StatusBadge status={c.status_trabalho} curto />}
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {c.promessa_data && <span className="tabular" title="Promessa de pagamento">💬 {dateShort(c.promessa_data)}</span>}
          <span className={cn('flex items-center gap-1', semContato && 'text-ink-500')} title="Último contato">
            <Clock className="size-3" aria-hidden />{relativeDays(c.dias_sem_contato)}
          </span>
          {c.responsavel_nome && (
            <span className="flex size-5 items-center justify-center rounded-full bg-brand-100 text-[10px] font-semibold text-brand-700" title={`Responsável: ${c.responsavel_nome}`}>
              {iniciais(c.responsavel_nome)}
            </span>
          )}
        </div>
      </div>
    </article>
  )
}
