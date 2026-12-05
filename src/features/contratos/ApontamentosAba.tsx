import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { ArrowUpRight, Undo2 } from 'lucide-react'
import { revisarApontamentoContrato, type ApontamentosContrato, type FichaContrato, type RevisaoApontamento } from '@/data/contratosCad'
import { revisarExcecao, revisarVinculo, type AlertaVinculo } from '@/data/faturamentoCalc'
import { ALERTA_VINCULO } from '@/features/faturamento/VinculosDoContrato'
import { Badge, Button, Input, Spinner } from '@/components/ui'
import { useToast } from '@/components/Toast'
import { competenciaLabel, cn, dateBR } from '@/lib/format'
import { rotaCalculo } from '@/lib/rotas'
import { invalidarFaturamento } from '@/data/invalidar'

export type DestinoCorrecao = 'editar' | 'servicos' | 'unidades'
/** Onde se corrige cada apontamento dos dados do contrato (o que não tem destino só se justifica ou ignora). */
export const DESTINO_DIVERGENCIA: Record<string, { destino: DestinoCorrecao; rotulo: string } | undefined> = {
  sem_renovacao: { destino: 'editar', rotulo: 'Editar dados' }, sem_fidelidade: { destino: 'editar', rotulo: 'Editar dados' }, sem_projeto: { destino: 'editar', rotulo: 'Editar dados' },
  vigencia_vencida: { destino: 'editar', rotulo: 'Editar dados' }, sem_servico: { destino: 'servicos', rotulo: 'Adicionar serviço' },
  sem_unidade: { destino: 'unidades', rotulo: 'Ver unidades' }, cnpj_empresa: { destino: 'unidades', rotulo: 'Ver unidades' },
}

interface Acao { status: string; rotulo: string; exigeNota: boolean }

/** Botões de baixa; ao escolher um, pede a nota (obrigatória para justificar) antes de gravar. */
function AcaoBaixa({ acoes, onSalvar, ocupado }: { acoes: Acao[]; onSalvar: (status: string, nota: string) => void; ocupado: boolean }) {
  const [modo, setModo] = useState<Acao | null>(null)
  const [nota, setNota] = useState('')
  if (!modo) return <span className="flex shrink-0 gap-1">{acoes.map((a) => <Button key={a.status} size="sm" variant="ghost" onClick={() => setModo(a)}>{a.rotulo}</Button>)}</span>
  const pronto = !modo.exigeNota || nota.trim().length >= 5
  return (
    <span className="flex w-full flex-wrap items-center gap-1.5">
      <Input value={nota} onChange={(e) => setNota(e.target.value)} placeholder={modo.exigeNota ? 'Motivo (obrigatório)' : 'Observação (opcional)'} aria-label={`Nota para ${modo.rotulo}`} className="h-8 min-w-60 flex-1" autoFocus />
      <Button size="sm" variant="primary" loading={ocupado} disabled={!pronto} onClick={() => onSalvar(modo.status, nota.trim())}>{modo.rotulo}</Button>
      <Button size="sm" variant="ghost" onClick={() => { setModo(null); setNota('') }}>Cancelar</Button>
    </span>
  )
}

/** Apontamentos do contrato com baixa: corrigir (leva até onde se corrige), justificar ou ignorar com nota, e reabrir o que já foi resolvido. */
export function ApontamentosAba({ f, carregando, dados, revisoes, podeEditar, onIr }: {
  f: FichaContrato; carregando: boolean; dados: ApontamentosContrato | undefined; revisoes: RevisaoApontamento[]; podeEditar: boolean; onIr: (d: DestinoCorrecao) => void
}) {
  const qc = useQueryClient(); const toast = useToast()
  const numero = f.contrato.numero
  const revPor = new Map(revisoes.map((r) => [r.tipo, r] as const))
  const abertas = f.divergencias.filter((d) => !revPor.has(d.tipo))
  const resolvidas = f.divergencias.filter((d) => revPor.has(d.tipo))
  const refaz = async () => { await Promise.all([qc.invalidateQueries({ queryKey: ['contratos'] }), invalidarFaturamento(qc)]) }
  const erro = (e: unknown) => toast(e instanceof Error ? e.message : 'Não foi possível salvar', 'error')
  const revDados = useMutation({ mutationFn: (v: { tipo: string; status: 'justificado' | 'ignorado' | null; nota: string | null }) => revisarApontamentoContrato(numero, v.tipo, v.status, v.nota), onSuccess: async () => { await refaz(); toast('Apontamento atualizado') }, onError: erro })
  const revVinculo = useMutation({ mutationFn: (v: { alerta: AlertaVinculo; status: 'justificado' | 'ignorado' | null; nota: string | null }) => revisarVinculo(dados?.competencia as string, numero, v.alerta, v.status, v.nota), onSuccess: async () => { await refaz(); toast('Apontamento atualizado') }, onError: erro })
  const revExc = useMutation({ mutationFn: (v: { chave: string; status: 'revisado' | 'ignorado' | null; nota: string | null }) => revisarExcecao(dados?.competencia as string, v.chave, v.status, v.nota), onSuccess: async () => { await refaz(); toast('Apontamento atualizado') }, onError: erro })
  const [verResolvidos, setVerResolvidos] = useState(false)
  const rotuloStatus = (s: string) => (s === 'justificado' ? 'Justificado' : 'Ignorado')

  return (
    <div className="space-y-5">
      <section>
        <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-ink-500">Dados do contrato</div>
        {!abertas.length ? <p className="text-ink-500">{f.divergencias.length ? 'Todos os apontamentos dos dados do contrato foram resolvidos.' : 'Nada a apontar nos dados do contrato.'}</p> : (
          <ul className="space-y-2">{abertas.map((d) => {
            const alvo = DESTINO_DIVERGENCIA[d.tipo]
            return (
              <li key={d.tipo} className="flex flex-wrap items-center gap-x-2 gap-y-1.5 rounded-lg border border-ink-100 px-3 py-2">
                <Badge tone={d.gravidade === 'alerta' ? 'warn' : 'neutral'}>{d.gravidade}</Badge><span className="min-w-0 flex-1">{d.texto}</span>
                {podeEditar && (
                  <span className="flex w-full flex-wrap items-center gap-1.5 sm:w-auto">
                    {alvo && <Button size="sm" onClick={() => onIr(alvo.destino)}>{alvo.rotulo}</Button>}
                    <AcaoBaixa ocupado={revDados.isPending} acoes={[{ status: 'justificado', rotulo: 'Justificar', exigeNota: true }, { status: 'ignorado', rotulo: 'Ignorar', exigeNota: false }]}
                      onSalvar={(status, nota) => revDados.mutate({ tipo: d.tipo, status: status as 'justificado' | 'ignorado', nota: nota || null })} />
                  </span>
                )}
              </li>
            )
          })}</ul>
        )}
        {resolvidas.length > 0 && (
          <div className="mt-2">
            <button type="button" className="text-[12px] font-medium text-brand-700 hover:underline" onClick={() => setVerResolvidos((v) => !v)} aria-expanded={verResolvidos}>{verResolvidos ? 'Esconder' : 'Ver'} resolvidos ({resolvidas.length})</button>
            {verResolvidos && (
              <ul className="mt-1.5 space-y-1.5">{resolvidas.map((d) => {
                const r = revPor.get(d.tipo) as RevisaoApontamento
                return (
                  <li key={d.tipo} className="flex flex-wrap items-center gap-2 text-ink-500">
                    <Badge tone="ok">{rotuloStatus(r.status)}</Badge><span className="min-w-0 flex-1"><span className="line-through">{d.texto}</span>{r.nota ? <span className="block text-[12px] text-ink-600">“{r.nota}”</span> : null}<span className="block text-[11px]">{r.por_nome ?? '—'} · {dateBR(r.em)}</span></span>
                    {podeEditar && <Button size="sm" variant="ghost" loading={revDados.isPending} onClick={() => revDados.mutate({ tipo: d.tipo, status: null, nota: null })}><Undo2 className="size-3.5" aria-hidden />Reabrir</Button>}
                  </li>
                )
              })}</ul>
            )}
          </div>
        )}
      </section>

      <section>
        <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-ink-500">Cadastro e vínculos no último mês calculado{dados?.competencia ? ` (${competenciaLabel(dados.competencia)})` : ''}</div>
        {carregando ? <Spinner /> : !dados ? null : (
          <div className="space-y-3">
            {dados.vinculos.length > 0 && (
              <ul className="space-y-2">{dados.vinculos.map((a) => (
                <li key={a} className="flex flex-wrap items-center gap-x-2 gap-y-1.5 rounded-lg border border-ink-100 px-3 py-2">
                  <Badge tone={ALERTA_VINCULO[a]?.tom ?? 'neutral'}>{ALERTA_VINCULO[a]?.rotulo ?? a}</Badge><span className="min-w-0 flex-1 text-ink-600">{ALERTA_VINCULO[a]?.dica}</span>
                  {podeEditar && dados.competencia && <AcaoBaixa ocupado={revVinculo.isPending} acoes={[{ status: 'justificado', rotulo: 'Justificar', exigeNota: true }, { status: 'ignorado', rotulo: 'Ignorar', exigeNota: false }]}
                    onSalvar={(status, nota) => revVinculo.mutate({ alerta: a, status: status as 'justificado' | 'ignorado', nota: nota || null })} />}
                </li>))}</ul>
            )}
            {dados.excecoes.length > 0 && (
              <ul className="space-y-2">{dados.excecoes.map((e) => (
                <li key={e.chave ?? `${e.tipo}-${e.detalhe}`} className="flex flex-wrap items-center gap-x-2 gap-y-1.5 rounded-lg border border-ink-100 px-3 py-2">
                  <Badge tone={e.severidade === 'alerta' ? 'warn' : 'neutral'}>{e.tipo.replace(/_/g, ' ')}</Badge>
                  <span className={cn('min-w-0 flex-1', e.revisada && 'text-ink-400 line-through')}>{e.unidade ? `${e.unidade}: ` : ''}{e.detalhe}</span>
                  {podeEditar && e.chave && dados.competencia && (e.revisada
                    ? <Button size="sm" variant="ghost" loading={revExc.isPending} onClick={() => revExc.mutate({ chave: e.chave as string, status: null, nota: null })}><Undo2 className="size-3.5" aria-hidden />Reabrir</Button>
                    : <AcaoBaixa ocupado={revExc.isPending} acoes={[{ status: 'revisado', rotulo: 'Já conferi', exigeNota: false }, { status: 'ignorado', rotulo: 'Ignorar', exigeNota: false }]}
                        onSalvar={(status, nota) => revExc.mutate({ chave: e.chave as string, status: status as 'revisado' | 'ignorado', nota: nota || null })} />)}
                </li>))}</ul>
            )}
            {(dados.vinculos_revisados ?? []).length > 0 && (
              <ul className="space-y-1.5 text-ink-500">{(dados.vinculos_revisados ?? []).map((r) => (
                <li key={r.alerta} className="flex flex-wrap items-center gap-2">
                  <Badge tone="ok">{rotuloStatus(r.status)}</Badge><span className="min-w-0 flex-1"><span className="line-through">{ALERTA_VINCULO[r.alerta]?.rotulo ?? r.alerta}</span>{r.nota ? <span className="block text-[12px] text-ink-600">“{r.nota}”</span> : null}</span>
                  {podeEditar && dados.competencia && <Button size="sm" variant="ghost" loading={revVinculo.isPending} onClick={() => revVinculo.mutate({ alerta: r.alerta, status: null, nota: null })}><Undo2 className="size-3.5" aria-hidden />Reabrir</Button>}
                </li>))}</ul>
            )}
            {!dados.vinculos.length && !dados.excecoes.length && !(dados.vinculos_revisados ?? []).length && <p className="text-ink-500">Sem exceções de cadastro nem alertas de vínculo para este contrato.</p>}
            {(dados.excecoes.length > 0 || dados.vinculos.length > 0) && <Link to={rotaCalculo({ contrato: numero })} className="inline-flex items-center gap-0.5 text-[12px] font-medium text-brand-700 hover:underline">Abrir no cálculo de faturamento para corrigir o cadastro<ArrowUpRight className="size-3" aria-hidden /></Link>}
          </div>
        )}
      </section>
    </div>
  )
}
