import { useState } from 'react'
import { AlertTriangle, CheckCircle2, ChevronDown, ChevronRight, Info, ShieldAlert } from 'lucide-react'
import { useCalculoLog, useIntegridade, useVersaoBanco, VERSAO_ESPERADA, type IntegridadeTeste } from '@/data/integridade'
import { Badge, Card, CardHeader, ErrorState, PageHeader, Spinner } from '@/components/ui'
import { ClienteLink, LinkInterno } from '@/components/links'
import { rotaContrato } from '@/lib/rotas'
import { competenciaLabel, cn, dateBR, int } from '@/lib/format'

const ROTULO: Record<IntegridadeTeste['gravidade'], string> = { erro: 'Erro', alerta: 'Alerta', info: 'Informativo' }
const ICONE = { erro: ShieldAlert, alerta: AlertTriangle, info: Info } as const
const TOM = { erro: 'danger', alerta: 'warn', info: 'neutral' } as const

const valor = (v: unknown): string => Array.isArray(v) ? v.map(valor).join(' · ') : v == null ? '—' : typeof v === 'object' ? JSON.stringify(v) : String(v)
/** Valores de CNPJ e contrato viram link (painel do cliente / ficha do contrato). */
const celula = (chave: string, v: unknown) => {
  const itens = Array.isArray(v) ? v : [v]
  if (chave === 'cnpj' || chave === 'cnpjs') {
    return <>{itens.map((x, i) => { const d = String(x ?? '').replace(/\D/g, ''); return <span key={i}>{i > 0 && ' · '}{d.length === 14 ? <ClienteLink cnpj={d} className="tabular font-normal">{String(x)}</ClienteLink> : valor(x)}</span> })}</>
  }
  if (chave === 'numero_contrato' || chave === 'contratos') {
    return <>{itens.map((x, i) => <span key={i}>{i > 0 && ' · '}{x ? <LinkInterno to={rotaContrato(String(x))} seta={false}>{String(x)}</LinkInterno> : '—'}</span>)}</>
  }
  return valor(v)
}
const CHAVE: Record<string, string> = { cod_empresa: 'empresa nº', cod_unidade: 'unidade nº', cnpjs: 'CNPJs', cnpj: 'CNPJ', no_cadastro: 'nome no cadastro', no_consolidado: 'nome no consolidado', numero_contrato: 'contrato', itens: 'itens', placas: 'placas', contratos: 'contratos', servico: 'serviço' }

/** Confere a cadeia cliente (CNPJ) → contrato → serviço → unidade ← empresa → cliente e o que ainda se liga por nome. Só leitura: cada linha diz o que está solto. */
export default function Integridade() {
  const q = useIntegridade()
  const versao = useVersaoBanco()
  const log = useCalculoLog(5)
  const [aberto, setAberto] = useState<string | null>(null)
  const testes = q.data ?? []
  const problemas = testes.filter((t) => t.qtd > 0 && t.gravidade !== 'info')

  return (
    <div>
      <PageHeader title="Integridade dos vínculos"
        subtitle="Cliente (CNPJ) → contrato → serviço → unidade ← empresa → cliente. Regras: o código do Omie é o número do contrato; a empresa do Opslog pertence a um cliente só e pode ter vários contratos; a unidade pode ter mais de um contrato." />

      <div className="mb-4 grid gap-3 md:grid-cols-2">
        <Card>
          <CardHeader title="Versão do banco" />
          <div className="px-4 pb-4 text-[13px]">
            {versao.isLoading ? <Spinner /> : (
              <p>Banco na versão <b className="tabular">{versao.data ?? 0}</b>; este site espera a <b className="tabular">{VERSAO_ESPERADA}</b>.{' '}
                {(versao.data ?? 0) >= VERSAO_ESPERADA ? <Badge tone="ok">em dia</Badge> : <Badge tone="warn">faltam atualizações do banco</Badge>}</p>
            )}
          </div>
        </Card>
        <Card>
          <CardHeader title="Tempo do cálculo de faturamento" subtitle="O Supabase corta consultas acima de ~8 s" />
          <div className="px-4 pb-4 text-[13px]">
            {log.isLoading ? <Spinner /> : !(log.data ?? []).length ? <p className="text-ink-500">Ainda sem cálculo registrado (o tempo passa a ser gravado a cada cálculo).</p> : (
              <ul className="space-y-1">{(log.data ?? []).map((l) => (
                <li key={l.em} className="flex items-center gap-2"><span className="tabular w-16 font-medium">{(l.duracao_ms / 1000).toFixed(1).replace('.', ',')} s</span>
                  {l.duracao_ms >= 5000 && <Badge tone={l.duracao_ms >= 7000 ? 'danger' : 'warn'}>perto do limite</Badge>}
                  <span className="text-ink-500">{competenciaLabel(l.competencia)} · {int(l.linhas ?? 0)} linhas · {dateBR(l.em)}</span></li>))}</ul>
            )}
          </div>
        </Card>
      </div>

      <Card>
        <CardHeader title="Conferências" subtitle={q.data ? (problemas.length ? `${int(problemas.length)} com erro ou alerta` : 'Nenhum erro nem alerta') : undefined} />
        {q.isLoading ? <Spinner /> : q.error ? <ErrorState error={q.error} retry={() => void q.refetch()} /> : (
          <ul className="divide-y divide-ink-100">
            {testes.map((t) => {
              const Icone = t.qtd === 0 ? CheckCircle2 : ICONE[t.gravidade]
              const aberta = aberto === t.codigo
              const chaves = [...new Set(t.exemplos.flatMap((e) => Object.keys(e)))]
              return (
                <li key={t.codigo} className="px-4 py-2.5">
                  <button type="button" disabled={t.qtd === 0} onClick={() => setAberto(aberta ? null : t.codigo)} className="flex w-full items-start gap-3 text-left" aria-expanded={aberta}>
                    <Icone className={cn('mt-0.5 size-4 shrink-0', t.qtd === 0 ? 'text-cyan-700' : t.gravidade === 'erro' ? 'text-danger-700' : t.gravidade === 'alerta' ? 'text-orange-700' : 'text-ink-400')} aria-hidden />
                    <span className="min-w-0 flex-1 text-[13px]">{t.titulo}</span>
                    {t.qtd === 0 ? <Badge tone="ok">ok</Badge> : <><Badge tone={TOM[t.gravidade]}>{ROTULO[t.gravidade]}</Badge><span className="tabular w-12 text-right font-semibold">{int(t.qtd)}</span>{aberta ? <ChevronDown className="size-4 text-ink-400" aria-hidden /> : <ChevronRight className="size-4 text-ink-400" aria-hidden />}</>}
                  </button>
                  {aberta && t.qtd > 0 && (
                    <div className="mt-2 overflow-x-auto rounded-lg border border-ink-100">
                      <table className="w-full text-[12.5px]">
                        <thead><tr className="bg-brand-25 text-left text-[11px] uppercase tracking-wide text-ink-500">{chaves.map((c) => <th key={c} className="px-3 py-1.5">{CHAVE[c] ?? c.replace(/_/g, ' ')}</th>)}</tr></thead>
                        <tbody>{t.exemplos.map((e, i) => <tr key={i} className="border-t border-ink-100">{chaves.map((c) => <td key={c} className="px-3 py-1.5 tabular">{celula(c, e[c])}</td>)}</tr>)}</tbody>
                      </table>
                      {t.qtd > t.exemplos.length && <p className="border-t border-ink-100 px-3 py-1.5 text-[12px] text-ink-500">Mostrando {int(t.exemplos.length)} de {int(t.qtd)}.</p>}
                    </div>
                  )}
                </li>
              )
            })}
          </ul>
        )}
      </Card>
    </div>
  )
}
