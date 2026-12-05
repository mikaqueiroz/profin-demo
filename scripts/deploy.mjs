// Publica o site no Firebase Hosting: build de produção → conferências → deploy.
// Uso: npm run deploy            (publica)
//      npm run deploy -- --dry   (faz o build e as conferências, mas NÃO publica)
// Conta do Firebase: usa FIREBASE_ACCOUNT, se definida; senão a conta logada no CLI com o domínio da empresa
// (VITE_ALLOWED_EMAIL_DOMAIN, padrão example.com). Assim o e-mail não fica gravado no repositório.
import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

const dry = process.argv.includes('--dry')
const PROJETO = JSON.parse(readFileSync('.firebaserc', 'utf8')).projects?.default
if (!PROJETO) { console.error('Projeto do Firebase não encontrado em .firebaserc.'); process.exit(1) }

const run = (cmd, opts = {}) => spawnSync(cmd, { shell: true, encoding: 'utf8', stdio: opts.captura ? 'pipe' : 'inherit' })
const saida = (cmd) => (run(cmd, { captura: true }).stdout ?? '')

// 1) o que vai ao ar deve ser o que está no git
const sujo = saida('git status --porcelain').trim()
if (sujo) console.warn('\n⚠ Há alterações sem commit: o site publicado vai refletir a sua pasta, não o repositório.\n')
else {
  const adiante = saida('git rev-list --count @{u}..HEAD').trim()
  if (adiante && adiante !== '0') console.warn(`\n⚠ Há ${adiante} commit(s) ainda sem push para o repositório.\n`)
}

// 2) modo demo nunca vai para produção
for (const f of ['.env', '.env.local', '.env.production']) {
  if (existsSync(f) && /^\s*VITE_DEMO_MODE\s*=\s*true\s*$/m.test(readFileSync(f, 'utf8'))) {
    console.error(`✗ ${f} tem VITE_DEMO_MODE=true. Remova antes de publicar (o demo não pode ir para produção).`); process.exit(1)
  }
}

// 3) build de produção (typecheck + vite + prune)
console.log('\n▶ Gerando o build de produção…')
if (run('npm run build').status !== 0) { console.error('✗ O build falhou: nada foi publicado.'); process.exit(1) }

// 4) conferência do pacote: sem código de demonstração
const arquivos = (d) => readdirSync(d).flatMap((n) => { const p = join(d, n); return statSync(p).isDirectory() ? arquivos(p) : [p] })
const demo = arquivos('dist').filter((p) => /\.(js|html)$/.test(p) && /pglite|demoClient/i.test(readFileSync(p, 'utf8')))
if (demo.length) { console.error(`✗ Código de demonstração encontrado no pacote (${demo.join(', ')}). Nada foi publicado.`); process.exit(1) }
console.log('✓ Pacote conferido: sem código de demonstração.')

if (dry) { console.log('\n(--dry) Build e conferências ok. Nada foi publicado.'); process.exit(0) }

// 5) conta do Firebase
let conta = process.env.FIREBASE_ACCOUNT
if (!conta) {
  const dominio = (process.env.VITE_ALLOWED_EMAIL_DOMAIN || 'example.com').toLowerCase()
  const emails = [...saida('firebase login:list').matchAll(/[\w.+-]+@[\w.-]+\.\w+/g)].map((m) => m[0])
  conta = emails.find((e) => e.toLowerCase().endsWith(`@${dominio}`))
}
const flagConta = conta ? ` --account ${conta}` : ''
console.log(`\n▶ Publicando em ${PROJETO}${conta ? ` (conta ${conta})` : ''}…`)
if (run(`firebase deploy --only hosting --project ${PROJETO}${flagConta}`).status !== 0) {
  console.error('\n✗ O deploy falhou. Se for erro de permissão, defina FIREBASE_ACCOUNT com a conta que acessa o projeto.'); process.exit(1)
}
console.log(`\n✓ Publicado: https://${PROJETO}.web.app  (atualize a página com Ctrl+F5)`)
