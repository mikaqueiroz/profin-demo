// O Vite emite os binários do PGlite (modo demo, ~13 MB) mesmo quando nenhum JS os usa.
// Remove-os do dist de produção se, de fato, nada os referencia.
import { readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const assets = join(dirname(fileURLToPath(import.meta.url)), '..', 'dist', 'assets')
const files = readdirSync(assets)
const js = files.filter((f) => f.endsWith('.js')).map((f) => readFileSync(join(assets, f), 'utf8')).join('\n')
let liberado = 0
for (const f of files.filter((f) => /^postgres-.*\.(wasm|data)$/.test(f))) {
  if (js.includes(f)) { console.log(`mantido (referenciado): ${f}`); continue }
  liberado += statSync(join(assets, f)).size
  rmSync(join(assets, f))
}
console.log(`prune-dist: ${(liberado / 1048576).toFixed(1)} MB removidos do dist`)
