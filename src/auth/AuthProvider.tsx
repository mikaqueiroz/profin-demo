import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { ALLOWED_DOMAIN, DEMO_MODE } from '@/lib/env'
import { getClient } from '@/data/client'
import type { Profile } from '@/data/types'
import { can as canDo, type Capability } from './permissions'

type State =
  | { status: 'loading' }
  | { status: 'signedOut'; error?: string }
  | { status: 'signedIn'; profile: Profile }

interface AuthContextValue {
  state: State
  profile: Profile | null
  can: (cap: Capability) => boolean
  signInWithGoogle: () => Promise<void>
  signInWithPassword: (email: string, password: string) => Promise<string | null>
  signInDemo: (userId: string) => Promise<void>
  signOut: () => Promise<void>
}

const AuthContext = createContext<AuthContextValue | null>(null)

const emailAllowed = (email: string | undefined | null) => !!email && email.toLowerCase().endsWith(`@${ALLOWED_DOMAIN}`)

/** Mensagem amigável quando o gatilho do banco recusa um e-mail de outro domínio. */
function oauthErrorFromUrl(): string | undefined {
  const params = new URLSearchParams(window.location.search + '&' + window.location.hash.replace(/^#/, ''))
  const desc = params.get('error_description')
  if (!desc) return undefined
  window.history.replaceState({}, '', window.location.pathname)
  return /database error|restrito/i.test(desc)
    ? `Acesso restrito a contas @${ALLOWED_DOMAIN}. Entre com o e-mail corporativo.`
    : decodeURIComponent(desc.replace(/\+/g, ' '))
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<State>({ status: 'loading' })
  const qc = useQueryClient()

  const loadProfile = useCallback(async (userId: string, email: string | undefined | null) => {
    if (!DEMO_MODE && !emailAllowed(email)) {
      const { getSupabase } = await import('@/data/supabaseClient')
      await getSupabase().auth.signOut()
      setState({ status: 'signedOut', error: `Acesso restrito a contas @${ALLOWED_DOMAIN}.` })
      return
    }
    try {
      const c = await getClient()
      const [profile] = await c.select<Profile>('profiles', { eq: { id: userId } })
      if (!profile || !profile.ativo) {
        if (!DEMO_MODE) void (await import('@/data/supabaseClient')).getSupabase().auth.signOut()
        setState({ status: 'signedOut', error: 'Sua conta não está liberada no ProFin. Peça acesso à coordenação financeira.' })
        return
      }
      setState({ status: 'signedIn', profile })
    } catch (e) {
      setState({ status: 'signedOut', error: e instanceof Error ? e.message : 'Falha ao carregar o perfil.' })
    }
  }, [])

  useEffect(() => {
    let unsub: (() => void) | undefined
    ;(async () => {
      if ((import.meta.env.DEV || import.meta.env.MODE === 'demo') && DEMO_MODE) {
        const { getDemoUserId } = await import('@/data/demo/demoDb')
        const { DEMO_USERS } = await import('@/data/demo/users')
        const id = getDemoUserId()
        if (id && DEMO_USERS.some((u) => u.id === id)) await loadProfile(id, null)
        else setState({ status: 'signedOut' })
        return
      }
      const urlError = oauthErrorFromUrl()
      const { getSupabase } = await import('@/data/supabaseClient')
      const sb = getSupabase()
      const { data } = await sb.auth.getSession()
      if (data.session) await loadProfile(data.session.user.id, data.session.user.email)
      else setState({ status: 'signedOut', error: urlError })
      const sub = sb.auth.onAuthStateChange((event, session) => {
        if (event === 'SIGNED_OUT') { qc.clear(); setState({ status: 'signedOut' }) }
        // Adiar: não fazer chamadas ao Supabase dentro do callback (evita deadlock do cliente de auth)
        else if (event === 'SIGNED_IN' && session) setTimeout(() => void loadProfile(session.user.id, session.user.email), 0)
      })
      unsub = () => sub.data.subscription.unsubscribe()
    })()
    return () => unsub?.()
  }, [loadProfile, qc])

  const signInWithGoogle = useCallback(async () => {
    const { getSupabase } = await import('@/data/supabaseClient')
    const { error } = await getSupabase().auth.signInWithOAuth({
      provider: 'google',
      options: {
        redirectTo: window.location.origin,
        // `hd` só pré-filtra a tela do Google; a trava real é o gatilho no banco (migration 0001).
        queryParams: { hd: ALLOWED_DOMAIN, prompt: 'select_account' },
      },
    })
    if (error) setState({ status: 'signedOut', error: error.message })
  }, [])

  /** Acesso de teste por senha. Devolve a mensagem de erro (ou null). O domínio é conferido aqui e no banco. */
  const signInWithPassword = useCallback(async (email: string, password: string) => {
    if (!emailAllowed(email)) return `Use um e-mail @${ALLOWED_DOMAIN}.`
    const { getSupabase } = await import('@/data/supabaseClient')
    const { error } = await getSupabase().auth.signInWithPassword({ email: email.trim().toLowerCase(), password })
    if (!error) return null
    return /invalid login/i.test(error.message) ? 'E-mail ou senha incorretos.' : error.message
  }, [])

  const signInDemo = useCallback(async (userId: string) => {
    if (!(import.meta.env.DEV || import.meta.env.MODE === 'demo')) return
    const { setDemoUser } = await import('@/data/demo/demoDb')
    qc.clear()
    await setDemoUser(userId)
    await loadProfile(userId, null)
  }, [loadProfile, qc])

  const signOut = useCallback(async () => {
    qc.clear()
    if ((import.meta.env.DEV || import.meta.env.MODE === 'demo') && DEMO_MODE) {
      localStorage.removeItem('profin-demo-user')
      const { setDemoUser } = await import('@/data/demo/demoDb')
      await setDemoUser('')
      setState({ status: 'signedOut' })
      return
    }
    const { getSupabase } = await import('@/data/supabaseClient')
    await getSupabase().auth.signOut()
  }, [qc])

  const value = useMemo<AuthContextValue>(() => {
    const profile = state.status === 'signedIn' ? state.profile : null
    return { state, profile, can: (cap) => canDo(profile?.role, cap), signInWithGoogle, signInWithPassword, signInDemo, signOut }
  }, [state, signInWithGoogle, signInWithPassword, signInDemo, signOut])

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth fora do AuthProvider')
  return ctx
}
