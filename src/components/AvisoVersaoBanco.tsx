import { DatabaseZap } from 'lucide-react'
import { useAuth } from '@/auth/AuthProvider'
import { useVersaoBanco, useVersoesFaltantes, VERSAO_ESPERADA } from '@/data/integridade'
import { DEMO_MODE } from '@/lib/env'

const n4 = (n: number) => String(n).padStart(4, '0')

/** Avisa quem atualiza o banco quando o site espera uma versão que ainda não foi rodada no SQL Editor. */
export function AvisoVersaoBanco() {
  const { can } = useAuth()
  const { data } = useVersaoBanco()
  const faltantes = useVersoesFaltantes().data ?? []
  if (DEMO_MODE || !can('importar') || data == null || !VERSAO_ESPERADA) return null
  // atualização que ficou para trás no meio (o banco está numa versão mais nova, mas pulou uma): foi o caso da 0160
  if (data >= VERSAO_ESPERADA && faltantes.length) {
    return (
      <div role="alert" className="mb-4 flex flex-wrap items-start gap-2 rounded-xl border border-orange-300 bg-orange-50 px-4 py-2.5 text-[13px] text-orange-900">
        <DatabaseZap className="mt-0.5 size-4 shrink-0" aria-hidden />
        <span><b>O banco pulou {faltantes.length} atualização(ões):</b> {faltantes.slice(0, 8).map(([n, nome]) => `${n4(n)} ${nome.replace(/_/g, ' ')}`).join(' · ')}{faltantes.length > 8 ? ` · e mais ${faltantes.length - 8}` : ''}. Rode no SQL Editor o arquivo de atualização de cada uma (pasta supabase/deploy) e recarregue; telas que dependem delas podem dar erro até lá.</span>
      </div>
    )
  }
  if (data >= VERSAO_ESPERADA) return null
  return (
    <div role="alert" className="mb-4 flex flex-wrap items-start gap-2 rounded-xl border border-orange-300 bg-orange-50 px-4 py-2.5 text-[13px] text-orange-900">
      <DatabaseZap className="mt-0.5 size-4 shrink-0" aria-hidden />
      <span>
        <b>O banco está desatualizado.</b>{' '}
        {data === 0 ? 'Ele ainda não tem o controle de versão (rode o arquivo 99_s_versao_integridade_apontamentos.sql).' : `Ele está na versão ${n4(data)} e este site espera a ${n4(VERSAO_ESPERADA)}.`}{' '}
        Rode no SQL Editor os arquivos de atualização que faltam, na ordem, e recarregue a página. Telas que dependem do que falta podem dar erro até lá.
      </span>
    </div>
  )
}
