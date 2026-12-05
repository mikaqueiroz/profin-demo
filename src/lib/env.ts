const raw = import.meta.env

/** Modo demo: só vale no `npm run dev` e no build público de demonstração (`vite build --mode demo`, dados fictícios). Builds de produção ignoram a variável. */
export const DEMO_MODE: boolean = (import.meta.env.DEV || import.meta.env.MODE === 'demo') && raw.VITE_DEMO_MODE === 'true'

/** Acesso de teste por e-mail e senha (ex.: conta compartilhada para aprovação). Desligado por padrão; o login oficial é o Google. */
export const PASSWORD_LOGIN: boolean = raw.VITE_ENABLE_PASSWORD_LOGIN === 'true'

export const ALLOWED_DOMAIN: string = (raw.VITE_ALLOWED_EMAIL_DOMAIN || 'example.com').toLowerCase()

export const SUPABASE_URL: string | undefined = raw.VITE_SUPABASE_URL
export const SUPABASE_ANON_KEY: string | undefined = raw.VITE_SUPABASE_ANON_KEY

export const CONFIGURED: boolean = DEMO_MODE || Boolean(SUPABASE_URL && SUPABASE_ANON_KEY)
