import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { FlaskConical } from 'lucide-react'
import { useAuth } from '@/auth/AuthProvider'
import { DEMO_USERS } from '@/data/demo/users'
import { ROLE_LABEL } from '@/data/types'

/** Faixa do modo demonstração: dados fictícios, troca de perfil para testar permissões. */
export function DemoBar() {
  const { profile, signInDemo } = useAuth()
  const qc = useQueryClient()
  const [busy, setBusy] = useState(false)
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 bg-brand-950 px-4 py-1.5 text-[12px] text-white">
      <span className="flex items-center gap-1.5 font-medium"><FlaskConical className="size-3.5" aria-hidden />Modo demonstração — dados fictícios, nada é enviado para fora</span>
      <label className="ml-auto flex items-center gap-1.5">
        Ver como
        <select
          value={profile?.id}
          onChange={(e) => void signInDemo(e.target.value)}
          className="rounded bg-white/10 px-1.5 py-0.5 text-white focus:outline-none [&>option]:text-ink-900"
        >
          {DEMO_USERS.map((u) => <option key={u.id} value={u.id}>{ROLE_LABEL[u.role]}</option>)}
        </select>
      </label>
      <button
        disabled={busy}
        onClick={async () => { setBusy(true); await (await import('@/data/demo/demoDb')).resetDemo(); qc.clear(); setBusy(false); location.reload() }}
        className="rounded bg-white/10 px-2 py-0.5 hover:bg-white/20 disabled:opacity-50"
      >
        {busy ? 'Reiniciando…' : 'Reiniciar dados'}
      </button>
    </div>
  )
}
