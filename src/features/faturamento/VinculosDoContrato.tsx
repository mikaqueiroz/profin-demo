import { Link } from 'react-router-dom'
import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { ArrowUpRight } from 'lucide-react'
import { useConcessoes } from '@/data/concessoes'
import { ConcessaoForm } from '@/features/concessao/ConcessaoForm'
import { aplicarConcessao, aplicarReajuste, encerrarDesconto, retomarConcessao, revisarVinculo, useFatContratoServicos, type AlertaVinculo, type FatVinculo, recalcular } from '@/data/faturamentoCalc'
import { CRITICA_ROTULO } from '@/data/analiseFaturamento'
import { Badge, Button, Modal } from '@/components/ui'
import type { Tone } from '@/components/ui'
import { useToast } from '@/components/Toast'
import { brl, cn, competenciaLabel, dateBR } from '@/lib/format'
import { rotaAnuais, rotaRenovacao, rotaDescontos } from '@/lib/rotas'
import { invalidarFaturamento } from '@/data/invalidar'
import { confirmar, perguntar } from '@/components/Dialogo'

export const ALERTA_VINCULO: Record<AlertaVinculo, { rotulo: string; tom: Tone; dica: string }> = {
  emitido_diverge: { rotulo: 'Emitido ≠ calculado', tom: 'warn', dica: 'O valor emitido no Omie neste mês (títulos do contrato) difere do valor calculado' },
  lancado_sem_titulo: { rotulo: 'Lançado sem título', tom: 'danger', dica: 'O checklist diz “lançado”, mas não há título emitido no mês para o contrato' },
  anual_diverge: { rotulo: 'Anual ≠ calculado', tom: 'warn', dica: 'Contrato anual no mês de faturamento: o valor calculado difere da anuidade + adicional' },
  anual_nao_faturado: { rotulo: 'Anual não faturado', tom: 'warn', dica: 'Contrato anual que fatura neste mês e ainda não foi marcado como faturado' },
  renovacao_pendente: { rotulo: 'Renovação em aberto', tom: 'warn', dica: 'A renovação do contrato é neste mês e ainda não foi concluída: o novo valor pode não estar no cálculo' },
  renovacao_valor_diferente: { rotulo: 'Renovado ≠ calculado', tom: 'warn', dica: 'Renovação concluída, contrato de valor fixo e o calculado difere do valor renovado' },
  reajuste_nao_aplicado: { rotulo: 'Reajuste não aplicado', tom: 'danger', dica: 'Renovação concluída com reajuste que ainda não está nos preços do contrato' },
  concessao_nao_aplicada: { rotulo: 'Concessão não aplicada', tom: 'danger', dica: 'Há desconto/isenção aprovado e vigente que não está aplicado nos itens do contrato' },
  desconto_sem_concessao: { rotulo: 'Desconto sem concessão', tom: 'neutral', dica: 'Há desconto aplicado nos itens sem concessão aprovada em Descontos e isenções' },
  analise_critica: { rotulo: 'Crítica na análise', tom: 'warn', dica: 'O CNPJ do contrato tem variação crítica na Análise de faturamento ainda não conferida' },
}

/** Etiquetas dos alertas de vínculo de um contrato (até 2, com o restante em “+N”). */
export function BadgesVinculo({ v }: { v?: FatVinculo }) {
  if (!v?.alertas.length) return <span className="text-ink-300">—</span>
  return (
    <div className="flex flex-wrap gap-1">
      {v.alertas.slice(0, 2).map((a) => <Badge key={a} tone={ALERTA_VINCULO[a]?.tom ?? 'neutral'} title={ALERTA_VINCULO[a]?.dica}>{ALERTA_VINCULO[a]?.rotulo ?? a}</Badge>)}
      {v.alertas.length > 2 && <Badge tone="neutral" title={v.alertas.slice(2).map((a) => ALERTA_VINCULO[a]?.rotulo ?? a).join(' · ')}>+{v.alertas.length - 2}</Badge>}
    </div>
  )
}

/** Blocos de ligação com algo a mostrar (título emitido, contrato anual, renovação, concessão/desconto, crítica na análise). */
export const ligacoesRelevantes = (v?: FatVinculo) => !v ? 0 : [v.emitido != null || v.alertas.includes('lancado_sem_titulo') || v.alertas.includes('emitido_diverge'), v.anual_total != null || v.alertas.includes('anual_nao_faturado'), v.ren_competencia != null, v.conc_id != null || v.desconto_itens_pct != null, v.analise_critica != null].filter(Boolean).length

/** As ligações do contrato com os outros módulos: faturamento emitido, contrato anual, renovação e descontos/isenções, com o link para cada um. */
export function VinculosDoContrato({ competencia, contrato, vinculo: v, anual, podeEditar }: { competencia: string; contrato: string; valorCalculado: number | null; vinculo?: FatVinculo; anual: boolean; podeEditar: boolean }) {
  const qc = useQueryClient()
  const toast = useToast()
  const [escolhendo, setEscolhendo] = useState(false)
  const concs = useConcessoes()
  // última concessão aprovada/finalizada do contrato (a que acabou), para explicar o desconto que ficou nos itens
  const ultimaConc = (concs.data ?? []).filter((c) => c.contrato === contrato && (c.situacao === 'aprovada' || c.situacao === 'finalizada')).sort((a, b) => (b.mes_fim ?? '').localeCompare(a.mes_fim ?? ''))[0]
  const [retomando, setRetomando] = useState(false)
  const [criando, setCriando] = useState(false)
  const retoma = useMutation({
    mutationFn: async (a: { codigos: string[]; meses: number }) => { const id = ultimaConc?.id as number; await retomarConcessao(id, competencia, a.meses); const n = await aplicarConcessao(id, contrato, a.codigos); await recalcular(competencia); return n },
    onSuccess: async (n) => { await invalidarFaturamento(qc); await qc.invalidateQueries({ queryKey: ['concessoes'] }); setRetomando(false); toast(`Concessão retomada: desconto aplicado em ${n} item(ns) e faturamento recalculado`) },
    onError: (e) => toast(e instanceof Error ? e.message : 'Não foi possível retomar a concessão', 'error'),
  })
  const encerra = useMutation({
    mutationFn: async () => { const n = await encerrarDesconto(contrato, competencia); await recalcular(competencia); return n },
    onSuccess: async (n) => { await invalidarFaturamento(qc); toast(`Desconto encerrado em ${n} item(ns): ${competenciaLabel(competencia)} volta ao valor cheio e o faturamento foi recalculado`) },
    onError: (e) => toast(e instanceof Error ? e.message : 'Não foi possível encerrar o desconto', 'error'),
  })
  const aplicar = useMutation({
    mutationFn: async (codigos: string[] | null) => { const n = await aplicarConcessao(v?.conc_id as number, contrato, codigos); await recalcular(competencia); return n },
    onSuccess: async (n) => { await invalidarFaturamento(qc); setEscolhendo(false); toast(`Desconto aplicado em ${n} item(ns) dos módulos escolhidos e faturamento recalculado`) },
    onError: (e) => toast(e instanceof Error ? e.message : 'Não foi possível aplicar', 'error'),
  })
  const refaz = async () => { await invalidarFaturamento(qc) }
  const reajuste = useMutation({
    mutationFn: async (somenteMarcar: boolean) => { const r = await aplicarReajuste(contrato, v?.ren_competencia as string, somenteMarcar); if (!somenteMarcar) await recalcular(competencia); return r },
    onSuccess: async (r) => { await refaz(); toast(r.somente_marcado ? 'Reajuste marcado como já refletido nos preços' : `Reajuste de ${((r.fator - 1) * 100).toFixed(2)}% aplicado em ${r.itens_atualizados} item(ns) e faturamento recalculado`) },
    onError: (e) => toast(e instanceof Error ? e.message : 'Não foi possível aplicar', 'error'),
  })
  const revisa = useMutation({
    mutationFn: (a: { alerta: AlertaVinculo; status: 'justificado' | 'ignorado' | null; nota: string | null }) => revisarVinculo(competencia, contrato, a.alerta, a.status, a.nota),
    onSuccess: async () => { await refaz() },
    onError: (e) => toast(e instanceof Error ? e.message : 'Não foi possível salvar', 'error'),
  })
  if (!v) return null
  const tem = (a: AlertaVinculo) => v.alertas.includes(a)
  const relevante: Record<string, boolean> = {
    'Faturamento do mês': v.emitido != null || tem('lancado_sem_titulo') || tem('emitido_diverge'), 'Contrato anual': v.anual_total != null || tem('anual_nao_faturado'), 'Renovação de contrato': v.ren_competencia != null,
    'Descontos e isenções': v.conc_id != null || v.desconto_itens_pct != null, 'Análise de faturamento (CNPJ)': v.analise_critica != null,
  }
  const bloco = (titulo: string, alerta: boolean, link: { to: string; rotulo: string } | null, children: React.ReactNode) => !relevante[titulo] ? null : (
    <div className={cn('rounded-lg border p-3 text-[12.5px]', alerta ? 'border-orange-200 bg-orange-50/60' : 'border-ink-100 bg-white')}>
      <div className="mb-1 flex items-center justify-between gap-2"><span className="text-[11px] font-semibold uppercase tracking-wide text-ink-500">{titulo}</span>
        {link && <Link to={link.to} className="inline-flex items-center gap-0.5 text-[12px] font-medium text-brand-700 hover:underline">{link.rotulo}<ArrowUpRight className="size-3" aria-hidden /></Link>}</div>
      {children}
    </div>
  )
  return (
    <div className="space-y-2">
      {ligacoesRelevantes(v) === 0 && v.alertas.length === 0 && v.revisados.length === 0 && <p className="text-[12.5px] text-ink-500">Sem ligações com os outros módulos neste mês: nenhum título emitido, contrato anual, renovação, concessão ou crítica na análise para este contrato.</p>}
      <div className="grid gap-2 md:grid-cols-2 xl:grid-cols-3">
        {bloco('Faturamento do mês', tem('emitido_diverge') || tem('lancado_sem_titulo'), { to: '/faturamento', rotulo: 'Faturamento do mês' },
          v.emitido == null
            ? <p>Nenhum título emitido em {competenciaLabel(competencia)} para este contrato.{tem('lancado_sem_titulo') && <b className="text-danger-700"> Está marcado como lançado.</b>}</p>
            : <p>Emitido no Omie: <b>{brl(v.emitido)}</b> ({v.qtd_titulos} título(s){v.notas ? ` · NF ${v.notas}` : ''})..</p>)}
        {bloco('Contrato anual', tem('anual_diverge') || tem('anual_nao_faturado'), anual ? { to: rotaAnuais(contrato), rotulo: 'Contratos anuais' } : null,
          v.anual_total == null ? <p className="text-ink-500">{anual ? 'Contrato anual que não fatura neste mês.' : 'Não é contrato anual.'}</p>
            : <p>Anuidade + adicional: <b>{brl(v.anual_total)}</b>. {v.anual_faturado ? <>Faturado: <b>{brl(v.anual_valor_faturado ?? 0)}</b>.</> : <b className="text-orange-700">Ainda não faturado.</b>}{v.anual_alerta ? ` Alerta do anual: ${v.anual_alerta}.` : ''}</p>)}
        {bloco('Renovação de contrato', tem('renovacao_pendente') || tem('renovacao_valor_diferente'), v.ren_competencia ? { to: rotaRenovacao(contrato, v.ren_competencia), rotulo: 'Renovações' } : null,
          v.ren_competencia == null ? <p className="text-ink-500">Sem ciclo de renovação nos últimos 12 meses.</p>
            : <div className="space-y-1.5"><p>Ciclo de {competenciaLabel(v.ren_competencia)}: <b>{v.ren_status === 'renovado' ? 'renovado' : v.ren_status === 'em_andamento' ? 'em andamento' : 'não iniciado'}</b>{v.ren_isento ? ' · isento de reajuste' : v.ren_indice ? ` · ${v.ren_indice}${v.ren_taxa != null ? ` ${(v.ren_taxa * 100).toFixed(2)}%` : ''}` : ''}. {v.ren_valor_antigo != null && <>Valor {brl(v.ren_valor_antigo)} → <b>{v.ren_valor_novo == null ? 'a definir' : brl(v.ren_valor_novo)}</b>.</>}{v.ren_nova_vigencia ? ` Nova vigência até ${dateBR(v.ren_nova_vigencia)}.` : ''}</p>
                {v.ren_reajuste_aplicado && <p className="text-cyan-800">Reajuste já aplicado nos preços{v.ren_reajuste_aplicado_em ? ` em ${dateBR(v.ren_reajuste_aplicado_em)}` : ''}.</p>}
                {tem('reajuste_nao_aplicado') && podeEditar && (
                  <div className="flex flex-wrap gap-1.5">
                    <Button size="sm" variant="primary" loading={reajuste.isPending} onClick={() => { void confirmar(`Aplicar o reajuste de ${((v.ren_reajuste_pct ?? 0) * 100).toFixed(2)}% em todos os itens ativos e suspensos do contrato ${contrato} (valor fixo, valor por placa, kit e faixas)? Cada renovação só pode ser aplicada uma vez.`).then((ok) => { if (ok) { reajuste.mutate(false); } })}}>Aplicar reajuste de {((v.ren_reajuste_pct ?? 0) * 100).toFixed(2)}%</Button>
                    <Button size="sm" loading={reajuste.isPending} title="Os preços do contrato já foram atualizados: só registra, sem mexer nos valores" onClick={() => reajuste.mutate(true)}>Já está nos preços</Button>
                  </div>)}
              </div>)}
        {bloco('Descontos e isenções', tem('concessao_nao_aplicada') || tem('desconto_sem_concessao'), { to: rotaDescontos(contrato), rotulo: 'Descontos e isenções' },
          v.conc_id == null
            ? (v.desconto_itens_pct != null ? (
              <div className="space-y-1.5">
                <p>Desconto de <b>{(v.desconto_itens_pct * 100).toFixed(1)}%</b> ainda aplicado nos itens em {competenciaLabel(competencia)}, mas <b>não há concessão aprovada em vigor neste mês</b>.</p>
                {ultimaConc && ultimaConc.mes_fim && ultimaConc.mes_fim < competencia
                  ? <p className="text-ink-700">A última concessão deste contrato ({((ultimaConc.pct ?? 0) * 100).toFixed(1)}% · {ultimaConc.qtd_parcelas}×) valeu de {competenciaLabel(ultimaConc.mes_inicio)} a {competenciaLabel(ultimaConc.mes_fim)} e <b>já terminou</b>: o desconto devia ter acabado, e o mês está saindo com valor menor que o cheio.</p>
                  : <p className="text-ink-700">O desconto está nos itens sem uma concessão aprovada que o sustente.</p>}
                {podeEditar && ultimaConc && <Button size="sm" variant="primary" onClick={() => setRetomando(true)} title="Prolonga a concessão e mantém o desconto nos módulos que você escolher">Retomar a concessão</Button>}
                {podeEditar && <Button size="sm" variant={ultimaConc ? 'secondary' : 'primary'} onClick={() => setCriando(true)} title="Abre o pedido de desconto já com este contrato e o percentual que está nos itens">Criar desconto</Button>}
                {podeEditar && <Button size="sm" variant="secondary" loading={encerra.isPending} onClick={() => { void confirmar(`Encerrar o desconto dos itens do contrato ${contrato}? ${competenciaLabel(competencia)} passa a sair com o valor cheio (os meses anteriores não mudam).`).then((ok) => { if (ok) { encerra.mutate(); } })}}>Encerrar o desconto</Button>}
              </div>
            ) : (
              <div className="space-y-1.5">
                <p><span className="text-ink-500">Nenhuma concessão aprovada vigente neste mês.</span></p>
                {ultimaConc && ultimaConc.mes_fim && ultimaConc.mes_fim < competencia && <p className="text-ink-700">Última concessão: {((ultimaConc.pct ?? 0) * 100).toFixed(1)}% · {ultimaConc.qtd_parcelas}× de {competenciaLabel(ultimaConc.mes_inicio)} a {competenciaLabel(ultimaConc.mes_fim)}.</p>}
                <div className="flex flex-wrap gap-1.5">
                  {podeEditar && ultimaConc && <Button size="sm" onClick={() => setRetomando(true)} title="Prolonga a concessão e volta com o desconto nos módulos que você escolher">Retomar a concessão</Button>}
                  {podeEditar && <Button size="sm" onClick={() => setCriando(true)} title="Abre o pedido de desconto já com este contrato">Criar desconto</Button>}
                </div>
              </div>
            ))
            : <div className="space-y-1.5">
                <p>{v.conc_tipo}: <b>{((v.conc_pct ?? 0) * 100).toFixed(1)}%</b> de {v.conc_inicio ? competenciaLabel(v.conc_inicio) : '—'} até {v.conc_fim ? competenciaLabel(v.conc_fim) : '—'} ({v.conc_situacao}){v.conc_qtd > 1 ? ` · ${v.conc_qtd} concessões vigentes` : ''}. Nos itens: <b>{v.desconto_itens_pct == null ? 'sem desconto' : `${(v.desconto_itens_pct * 100).toFixed(1)}%`}</b>.</p>
                {tem('concessao_nao_aplicada') && <p className="text-orange-800"><b>Faturamento pendente:</b> a concessão aprovada ainda não foi aplicada nos módulos deste contrato. Aplique (escolhendo os módulos) ou justifique; enquanto isso o contrato não pode ser marcado como lançado.</p>}
                {podeEditar && <Button size="sm" variant={tem('concessao_nao_aplicada') ? 'primary' : 'secondary'} onClick={() => setEscolhendo(true)}>{tem('concessao_nao_aplicada') ? 'Aplicar no cálculo' : 'Escolher módulos'}</Button>}
              </div>)}
        {bloco('Análise de faturamento (CNPJ)', tem('analise_critica'), { to: '/analise-faturamento', rotulo: 'Análise de faturamento' },
          v.analise_critica == null ? <p className="text-ink-500">Sem crítica na análise deste CNPJ neste mês.</p>
            : <p><b>{CRITICA_ROTULO[v.analise_critica as keyof typeof CRITICA_ROTULO]?.rotulo ?? v.analise_critica}</b>{v.analise_variacao != null ? ` · variação ${v.analise_variacao > 0 ? '+' : ''}${(v.analise_variacao * 100).toFixed(1)}%` : ''}. {v.analise_conferido ? <span className="text-cyan-800">Conferida{v.analise_motivo ? ` (${v.analise_motivo})` : ''}.</span> : <b className="text-orange-700">Ainda não conferida.</b>}</p>)}
      </div>
      {criando && <ConcessaoForm open inicial={{ contrato, pct: v.desconto_itens_pct, mes: competencia }} onClose={() => setCriando(false)} onCriada={() => { setCriando(false); void qc.invalidateQueries({ queryKey: ['concessoes'] }); void invalidarFaturamento(qc); toast('Pedido de desconto registrado: ele segue para aprovação em Descontos e isenções') }} />}
      {retomando && ultimaConc && <EscolherModulos retomar competencia={competencia} contrato={contrato} concId={ultimaConc.id} pct={ultimaConc.pct ?? 0} carregando={retoma.isPending} onClose={() => setRetomando(false)} onAplicar={(c, m) => retoma.mutate({ codigos: c, meses: m ?? 1 })} />}
      {escolhendo && <EscolherModulos competencia={competencia} contrato={contrato} concId={v.conc_id} pct={v.conc_pct ?? 0} carregando={aplicar.isPending} onClose={() => setEscolhendo(false)} onAplicar={(c) => aplicar.mutate(c)} />}
      {(v.alertas.length > 0 || v.revisados.length > 0) && (
        <div className="rounded-lg border border-ink-100 bg-white p-3 text-[12.5px]">
          <div className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-ink-500">Alertas do contrato</div>
          <ul className="space-y-1">
            {v.alertas.map((a) => (
              <li key={a} className="flex flex-wrap items-center gap-2"><Badge tone={ALERTA_VINCULO[a]?.tom ?? 'neutral'}>{ALERTA_VINCULO[a]?.rotulo ?? a}</Badge><span className="min-w-0 flex-1 text-ink-600">{ALERTA_VINCULO[a]?.dica}</span>
                {podeEditar && <>
                  <Button size="sm" variant="ghost" loading={revisa.isPending} onClick={() => { void perguntar('Justificativa (obrigatória):', { titulo: 'Justificar alerta', obrigatorio: true }).then((nota) => { if (nota) revisa.mutate({ alerta: a, status: 'justificado', nota }) }) }}>Justificar</Button>
                  <Button size="sm" variant="ghost" loading={revisa.isPending} onClick={() => revisa.mutate({ alerta: a, status: 'ignorado', nota: null })}>Ignorar</Button></>}
              </li>
            ))}
            {v.revisados.map((r) => (
              <li key={r.alerta} className="flex flex-wrap items-center gap-2 text-ink-500"><Badge tone="neutral">{ALERTA_VINCULO[r.alerta]?.rotulo ?? r.alerta}</Badge>
                <span className="min-w-0 flex-1">{r.status === 'justificado' ? 'Justificado' : 'Ignorado'}{r.por ? ` por ${r.por}` : ''}{r.nota ? `: ${r.nota}` : ''}</span>
                {podeEditar && <Button size="sm" variant="ghost" loading={revisa.isPending} onClick={() => revisa.mutate({ alerta: r.alerta, status: null, nota: null })}>Reabrir</Button>}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}

/** Escolha dos módulos (serviços ativos do contrato) em que o desconto da concessão será aplicado: um, vários ou todos. */
function EscolherModulos({ competencia, contrato, concId, pct, carregando, onClose, onAplicar, retomar = false }: { competencia: string; contrato: string; concId: number | null; pct: number; carregando: boolean; onClose: () => void; onAplicar: (codigos: string[], meses?: number) => void; retomar?: boolean }) {
  const [mesesTxt, setMesesTxt] = useState('1')
  const meses = Math.min(36, Math.max(1, Number.parseInt(mesesTxt, 10) || 1))
  const servicos = useFatContratoServicos(competencia, contrato)
  const ativos = (servicos.data ?? []).filter((s) => (s.itens_ativos > 0 || s.origem === 'modelo') && s.codigo_produto)
  const [sel, setSel] = useState<Set<string> | null>(null)
  const conc = useConcessoes()
  // módulos marcados no pedido da concessão (os códigos SRV vêm no texto do campo Módulo(s)); sem nenhum, começa com todos
  const doPedido: string[] = (conc.data ?? []).find((c) => c.id === concId)?.modulos?.match(/SRV\d{5}/g) ?? []
  const sugeridos = ativos.map((s) => s.codigo_produto as string).filter((c) => doPedido.includes(c))
  const marcados = sel ?? new Set(sugeridos.length ? sugeridos : ativos.map((s) => s.codigo_produto as string))
  const alterna = (c: string) => setSel(() => { const n = new Set(marcados); if (n.has(c)) n.delete(c); else n.add(c); return n })
  return (
    <Modal open onClose={onClose} size="md" title={`${retomar ? 'Retomar a concessão de' : 'Aplicar o desconto de'} ${(pct * 100).toFixed(1)}% · contrato ${contrato}`}
      footer={<><Button onClick={onClose}>Cancelar</Button><Button variant="primary" loading={carregando} disabled={!marcados.size} onClick={() => onAplicar([...marcados], retomar ? meses : undefined)}>{retomar ? `Retomar por ${meses} mês(es) em ${marcados.size} módulo(s)` : `Aplicar em ${marcados.size} módulo(s)`}</Button></>}>
      <div className="space-y-3 text-[13px]">
        {retomar && (
          <label className="flex flex-wrap items-center gap-2 rounded-lg border border-brand-200 bg-brand-25 p-2.5"><span>Retomar a concessão a partir de <b>{competenciaLabel(competencia)}</b> por</span><input type="number" min={1} max={36} value={mesesTxt} onChange={(e) => setMesesTxt(e.target.value)} className="h-8 w-16 rounded-md border border-ink-200 bg-white px-2 text-right" aria-label="Quantos meses retomar" /><span>mês(es). A concessão ganha as parcelas necessárias e o desconto volta nos módulos escolhidos.</span></label>
        )}
        <p className="text-ink-600">Escolha os <b>módulos ativos</b> do contrato que recebem o desconto: um, vários ou todos. O desconto da concessão <b>passa por cima</b> do que o item já tinha e entra no cálculo do faturamento. Nos módulos que ficarem de fora, o desconto desta concessão é retirado.</p>
        <div className="flex gap-2"><Button size="sm" onClick={() => setSel(new Set(ativos.map((s) => s.codigo_produto as string)))}>Todos</Button><Button size="sm" variant="ghost" onClick={() => setSel(new Set())}>Nenhum</Button></div>
        {!ativos.length ? <p className="text-ink-500">O contrato não tem módulos ativos.</p> : (
          <ul className="max-h-72 divide-y divide-ink-100 overflow-auto rounded-lg border border-ink-100">
            {ativos.map((s) => { const c = s.codigo_produto as string; return (
              <li key={c}><label className="flex cursor-pointer items-center gap-2 px-3 py-2 hover:bg-brand-25"><input type="checkbox" className="size-4 accent-brand-600" checked={marcados.has(c)} onChange={() => alterna(c)} /><b>{c}</b><span className="text-ink-600">{s.produto}</span><span className="ml-auto text-[12px] text-ink-500">{s.itens_ativos} unidade(s)</span></label></li>
            ) })}
          </ul>
        )}
      </div>
    </Modal>
  )
}
