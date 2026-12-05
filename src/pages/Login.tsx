import { useState } from 'react'
import { ShieldCheck, FlaskConical } from 'lucide-react'
import { useAuth } from '@/auth/AuthProvider'
import { ALLOWED_DOMAIN, DEMO_MODE, PASSWORD_LOGIN } from '@/lib/env'
import { Logo, PrometaSymbol } from '@/components/Logo'
import { Button, Field, Input } from '@/components/ui'
import { ROLE_LABEL } from '@/data/types'
import { DEMO_USERS } from '@/data/demo/users'

export default function Login({ error }: { error?: string }) {
  const { signInWithGoogle, signInWithPassword, signInDemo } = useAuth()
  const [busy, setBusy] = useState(false)
  const [email, setEmail] = useState('')
  const [senha, setSenha] = useState('')
  const [erroSenha, setErroSenha] = useState('')
  const [aberto, setAberto] = useState(false)

  return (
    <div className="grid min-h-screen lg:grid-cols-[1fr_minmax(420px,520px)]">
      {/* Painel de marca: azul-marinho da paleta (seções do manual), símbolo em grande escala */}
      <div className="relative hidden overflow-hidden bg-brand-800 text-white lg:block">
        <div className="absolute -bottom-24 -left-16 opacity-[0.07]"><PrometaSymbol size={520} /></div>
        <div className="relative flex h-full flex-col justify-between p-12">
          <div className="flex items-center gap-3">
            <PrometaSymbol size={40} />
            <span className="font-display text-2xl font-semibold tracking-tight">ProFin</span>
          </div>
          <div>
            <p className="font-display text-[44px] font-medium leading-[1.1] tracking-tight">Inadimplência sob controle.<br />Faturamento em dia.</p>
            <p className="mt-5 max-w-md text-[16px] leading-relaxed text-white/75">
              Pipeline de cobrança, assiduidade de faturamento, renovações e score de risco — tudo atualizado do Omie, em um só lugar.
            </p>
          </div>
          <p className="text-sm text-white/60">example.com</p>
        </div>
      </div>

      <div className="flex flex-col justify-center px-8 py-12 sm:px-14">
        <div className="mb-10 lg:hidden"><Logo size={36} /></div>
        <h1 className="text-[26px] font-semibold tracking-tight">Entrar no ProFin</h1>
        <p className="mt-2 text-[15px] text-ink-500">Gestão de inadimplência e assiduidade financeira.</p>

        {error && <div role="alert" className="mt-6 rounded-xl border border-danger-200 bg-danger-50 px-4 py-3 text-sm text-danger-700">{error}</div>}

        {DEMO_MODE ? (
          <div className="mt-8">
            <div className="mb-3 flex items-center gap-2 text-[13px] font-medium text-ink-600"><FlaskConical className="size-4" aria-hidden />Modo demonstração — escolha um perfil</div>
            <div className="space-y-2">
              {DEMO_USERS.map((u) => (
                <button key={u.id} disabled={busy} onClick={async () => { setBusy(true); await signInDemo(u.id); setBusy(false) }}
                  className="flex w-full items-center justify-between rounded-xl border border-ink-200 px-4 py-3 text-left transition-colors hover:border-brand-600 hover:bg-brand-50 disabled:opacity-60">
                  <span><span className="block font-medium">{ROLE_LABEL[u.role]}</span><span className="text-[13px] text-ink-500">{u.nome}</span></span>
                  <span className="text-[13px] font-medium text-brand-700">Entrar →</span>
                </button>
              ))}
            </div>
            <p className="mt-4 text-[12px] text-ink-500">Dados 100% fictícios, gerados no navegador. Em produção o acesso é por Google Workspace.</p>
          </div>
        ) : (
          <div className="mt-8">
            <Button variant="secondary" className="h-11 w-full text-[15px]" loading={busy} onClick={async () => { setBusy(true); await signInWithGoogle(); setBusy(false) }}>
              <GoogleMark />Entrar com Google
            </Button>
            <p className="mt-4 flex items-start gap-2 text-[13px] text-ink-500">
              <ShieldCheck className="mt-0.5 size-4 shrink-0 text-cyan-700" aria-hidden />
              Acesso restrito a contas <b className="text-ink-800">@{ALLOWED_DOMAIN}</b>. Outros e-mails são recusados no servidor.
            </p>
            {PASSWORD_LOGIN && (
              <div className="mt-8 border-t border-ink-100 pt-5">
                <button type="button" onClick={() => setAberto((v) => !v)} aria-expanded={aberto} className="text-[13px] font-medium text-brand-700 hover:underline">
                  {aberto ? 'Ocultar acesso de teste' : 'Acesso de teste (e-mail e senha)'}
                </button>
                {aberto && (
                  <form className="mt-3 space-y-3" onSubmit={async (e) => {
                    e.preventDefault(); setBusy(true); setErroSenha('')
                    const msg = await signInWithPassword(email, senha)
                    if (msg) setErroSenha(msg)
                    setBusy(false)
                  }}>
                    <Field label="E-mail"><Input type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required placeholder={`teste@${ALLOWED_DOMAIN}`} /></Field>
                    <Field label="Senha"><Input type="password" autoComplete="current-password" value={senha} onChange={(e) => setSenha(e.target.value)} required /></Field>
                    {erroSenha && <p role="alert" className="text-[13px] text-danger-700">{erroSenha}</p>}
                    <Button type="submit" variant="primary" className="w-full" loading={busy}>Entrar</Button>
                  </form>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  )
}

function GoogleMark() {
  return (
    <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden>
      <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
      <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
      <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
    </svg>
  )
}
