// Build PÚBLICO de demonstração: o ProFin inteiro com banco em WASM (PGlite) e dados 100% fictícios, sem login e sem Supabase.
// Saída em dist-demo/. Nunca use este build para produção.
import { build } from 'vite'
import { readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'

// Esvazia qualquer credencial vinda de .env: o pacote de demonstração não pode carregar endereço nem chave da empresa.
Object.assign(process.env, {
  VITE_DEMO_MODE: 'true', VITE_SUPABASE_URL: '', VITE_SUPABASE_ANON_KEY: '', VITE_ENABLE_PASSWORD_LOGIN: '', VITE_ALLOWED_EMAIL_DOMAIN: 'example.com',
})
rmSync('dist-demo', { recursive: true, force: true })
await build({ mode: 'demo', logLevel: 'warn', build: { outDir: 'dist-demo', emptyOutDir: true } })

// Confere que nada da empresa foi parar no pacote.
const proibidos = [/supabase\.co/i, /sb_publishable_/, /eyJhbGciOi/, /profin-prometa/]
const arquivos = []
const varrer = (dir) => { for (const f of readdirSync(dir)) { const p = join(dir, f); statSync(p).isDirectory() ? varrer(p) : arquivos.push(p) } }
varrer('dist-demo')
const achados = []
for (const p of arquivos.filter((f) => /\.(js|html|css|json|svg)$/.test(f))) {
  const txt = readFileSync(p, 'utf8')
  for (const re of proibidos) if (re.test(txt)) achados.push(`${p}: ${re}`)
}
if (achados.length) { console.error('ABORTADO: referências da empresa no pacote de demonstração:\n' + achados.join('\n')); process.exit(1) }
console.log(`build:demo OK — ${arquivos.length} arquivos em dist-demo, sem credenciais nem endereços da empresa.`)
