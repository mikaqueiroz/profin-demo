import { useMemo, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { useAuth } from '@/auth/AuthProvider'
import { salvarIndices } from '@/data/api'
import { useIndices, useUsuarios } from '@/data/queries'
import { INDICES_NOMES, type IndiceCorrecao, type IndiceNome } from '@/data/types'
import { Button, Card, ErrorState, Spinner, td, th } from '@/components/ui'
import { useToast } from '@/components/Toast'
import { cn, dateBR, MESES } from '@/lib/format'
import { lerTaxaPercentual, separarChaveIndice, taxaParaTexto } from '@/lib/indices'

const chave = (i: IndiceNome, m: number) => `${i}-${m}`

/** Índices de correção (BCB, acumulado em 12 meses) por mês — digitados à mão, como na aba ÍNDICE da planilha. */
export function IndicesTab() {
  const { data, isLoading, error, refetch } = useIndices()
  const { data: usuarios } = useUsuarios()
  const { can } = useAuth()
  const qc = useQueryClient()
  const toast = useToast()
  const [ano, setAno] = useState(new Date().getFullYear())
  const [edit, setEdit] = useState<Record<string, string>>({})

  const mapa = useMemo(() => new Map((data ?? []).map((x) => [`${x.indice}-${Number(x.competencia.slice(5, 7))}-${x.competencia.slice(0, 4)}`, x.taxa])), [data])
  const valorAtual = (i: IndiceNome, m: number) => mapa.get(`${i}-${m}-${ano}`)

  // Última alteração das taxas deste ano (quem e quando)
  const ultima = useMemo(() => {
    const doAno = (data ?? []).filter((x) => x.competencia.startsWith(String(ano)) && x.updated_at)
    const x = doAno.sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at)))[0]
    return x ? { em: x.updated_at as string, por: (usuarios ?? []).find((u) => u.id === x.updated_by)?.nome ?? null } : null
  }, [data, usuarios, ano])

  // Valida cada célula editada
  const leituras = useMemo(() => Object.fromEntries(Object.entries(edit).map(([k, v]) => [k, lerTaxaPercentual(v)])), [edit])
  const comErro = Object.values(leituras).some((l) => 'erro' in l)

  const salvar = useMutation({
    mutationFn: () => {
      const linhas: IndiceCorrecao[] = []
      for (const [k, l] of Object.entries(leituras)) {
        if (!('taxa' in l)) continue
        const { indice, mes: m } = separarChaveIndice(k)
        linhas.push({ indice: indice as IndiceNome, competencia: `${ano}-${String(m).padStart(2, '0')}-01`, taxa: l.taxa })
      }
      return salvarIndices(linhas)
    },
    onSuccess: () => { void qc.invalidateQueries(); setEdit({}); toast('Índices salvos — renovações abertas foram recalculadas') },
    onError: (e) => toast(e instanceof Error ? e.message : 'Falha ao salvar', 'error'),
  })

  if (isLoading) return <Spinner />
  if (error) return <ErrorState error={error} retry={() => void refetch()} />
  const sujo = Object.keys(edit).length > 0

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <div className="flex items-center gap-1 rounded-lg border border-ink-200 bg-white">
          <button aria-label="Ano anterior" onClick={() => { setAno(ano - 1); setEdit({}) }} className="rounded-l-lg p-2 hover:bg-ink-100"><ChevronLeft className="size-4" /></button>
          <span className="tabular min-w-20 text-center text-sm font-medium">{ano}</span>
          <button aria-label="Próximo ano" onClick={() => { setAno(ano + 1); setEdit({}) }} className="rounded-r-lg p-2 hover:bg-ink-100"><ChevronRight className="size-4" /></button>
        </div>
        <p className="min-w-0 flex-1 text-[13px] text-ink-500">Digite a taxa <b>acumulada em 12 meses</b> divulgada pelo BCB, em % (ex.: <span className="tabular">4,22345</span>). O reajuste usa a taxa do <b>mês em que a vigência vence</b>. Os índices são preenchidos manualmente.</p>
        {can('renovacao') && <Button variant="primary" disabled={!sujo || comErro} loading={salvar.isPending} onClick={() => salvar.mutate()}>Salvar índices</Button>}
      </div>
      <Card className="overflow-x-auto">
        <table className="w-full text-[13px]">
          <thead><tr className="border-b border-ink-100 bg-brand-25"><th className={th}>Índice</th>{MESES.map((m) => <th key={m} className={`${th} text-center capitalize`}>{m}</th>)}</tr></thead>
          <tbody>
            {INDICES_NOMES.map((i) => (
              <tr key={i} className="border-b border-ink-100 last:border-0">
                <td className={`${td} font-medium`}>{i}</td>
                {MESES.map((_, idx) => {
                  const m = idx + 1
                  const k = chave(i, m)
                  const l = leituras[k]
                  const erro = l && 'erro' in l ? l.erro : null
                  const vazioSemTaxa = valorAtual(i, m) == null && edit[k] == null
                  return (
                    <td key={m} className="px-1 py-1.5">
                      <input value={edit[k] ?? taxaParaTexto(valorAtual(i, m))} disabled={!can('renovacao')} inputMode="decimal" aria-label={`${i} ${MESES[idx]}/${ano}`} aria-invalid={!!erro} title={erro ?? undefined} placeholder="—"
                        onChange={(e) => setEdit((s) => ({ ...s, [k]: e.target.value }))}
                        className={cn('tabular h-8 w-[4.6rem] rounded-md border px-1.5 text-right text-[13px] focus:outline-none disabled:bg-transparent',
                          erro ? 'border-danger-600 bg-danger-50' : edit[k] != null ? 'border-brand-400 bg-brand-50 focus:border-brand-600' : vazioSemTaxa ? 'border-ink-200 bg-ink-50 focus:border-brand-600' : 'border-transparent hover:border-ink-200 focus:border-brand-600')} />
                    </td>
                  )
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
      <div className="mt-2 flex flex-wrap justify-between gap-2 text-[12px] text-ink-500">
        <span>Corrigir uma taxa recalcula as renovações ainda abertas; as já aplicadas no Omie mantêm o valor congelado. Taxas fora de {-10}% a {30}% são recusadas (erro de vírgula).</span>
        {ultima && <span>Última alteração em {dateBR(ultima.em)}{ultima.por ? ` por ${ultima.por}` : ''}</span>}
      </div>
    </div>
  )
}
