import { useMemo, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle } from 'lucide-react'
import { useAuth } from '@/auth/AuthProvider'
import { salvarIndices } from '@/data/api'
import type { IndiceNome, RenovacaoCiclo } from '@/data/types'
import { Button, Card, Input } from '@/components/ui'
import { useToast } from '@/components/Toast'
import { competenciaLabel, int } from '@/lib/format'
import { lerTaxaPercentual } from '@/lib/indices'

/**
 * Aviso no pipeline: há contratos do mês cujo índice não tem taxa cadastrada (os índices são digitados à mão).
 * Permite cadastrar ali mesmo, sem trocar de aba.
 */
export function TaxasPendentes({ competencia, ciclos }: { competencia: string; ciclos: RenovacaoCiclo[] }) {
  const { can } = useAuth()
  const qc = useQueryClient()
  const toast = useToast()
  const [valores, setValores] = useState<Record<string, string>>({})

  const faltando = useMemo(() => {
    const m = new Map<IndiceNome, number>()
    for (const c of ciclos) if (c.taxa_pendente && c.indice && c.indice !== 'Sem índice') m.set(c.indice, (m.get(c.indice) ?? 0) + 1)
    return [...m.entries()]
  }, [ciclos])

  const leituras = Object.fromEntries(faltando.map(([i]) => [i, lerTaxaPercentual(valores[i] ?? '')]))
  const algumValido = Object.values(leituras).some((l) => 'taxa' in l)
  const algumErro = Object.values(leituras).some((l) => 'erro' in l)

  const salvar = useMutation({
    mutationFn: () => salvarIndices(Object.entries(leituras).flatMap(([i, l]) => ('taxa' in l ? [{ indice: i as IndiceNome, competencia, taxa: l.taxa }] : []))),
    onSuccess: () => { void qc.invalidateQueries(); setValores({}); toast('Taxas salvas — valores novos calculados') },
    onError: (e) => toast(e instanceof Error ? e.message : 'Falha ao salvar', 'error'),
  })

  if (!faltando.length) return null
  const total = faltando.reduce((s, [, n]) => s + n, 0)

  return (
    <Card className="mb-4 border-orange-200 bg-orange-50 p-4">
      <div className="flex flex-wrap items-start gap-3">
        <AlertTriangle className="mt-0.5 size-5 shrink-0 text-orange-700" aria-hidden />
        <div className="min-w-0 flex-1">
          <h2 className="text-[14px] font-medium text-orange-800">
            Falta cadastrar a taxa de {faltando.map(([i]) => i).join(', ')} de {competenciaLabel(competencia)}
          </h2>
          <p className="mt-0.5 text-[13px] text-ink-700">
            {int(total)} contrato(s) estão sem valor novo porque a taxa do mês ainda não foi digitada. Os índices são preenchidos manualmente.
          </p>
          {can('renovacao') && (
            <div className="mt-3 flex flex-wrap items-end gap-3">
              {faltando.map(([i, n]) => {
                const l = leituras[i]
                const erro = 'erro' in l ? l.erro : null
                return (
                  <label key={i} className="block">
                    <span className="mb-1 block text-[12px] font-medium text-ink-700">{i} <span className="font-normal text-ink-500">({n} contrato{n > 1 ? 's' : ''}) · % acumulado 12 meses</span></span>
                    <Input inputMode="decimal" value={valores[i] ?? ''} placeholder="ex.: 4,22345" aria-label={`Taxa de ${i}`} aria-invalid={!!erro}
                      onChange={(e) => setValores((s) => ({ ...s, [i]: e.target.value }))} className={`w-40 text-right ${erro ? 'border-danger-600' : ''}`} />
                    {erro && <span className="mt-1 block max-w-48 text-[12px] text-danger-700">{erro}</span>}
                  </label>
                )
              })}
              <Button variant="primary" disabled={!algumValido || algumErro} loading={salvar.isPending} onClick={() => salvar.mutate()}>Salvar taxas</Button>
            </div>
          )}
        </div>
      </div>
    </Card>
  )
}
