import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { fileURLToPath } from 'node:url'
import { readdirSync } from 'node:fs'

// o site sabe qual é a última migration que espera (o banco informa a que tem); o aviso aparece quando faltar rodar alguma
const migracoes: Array<[number, string]> = readdirSync(fileURLToPath(new URL('./supabase/migrations', import.meta.url))).flatMap((n) => { const m = /^(d{4})_(.*).sql$/.exec(n); return m && Number(m[1]) >= 117 ? [[Number(m[1]), m[2]] as [number, string]] : [] })
const versaoBanco = Math.max(0, ...readdirSync(fileURLToPath(new URL('./supabase/migrations', import.meta.url))).map((n) => Number(/^(\d{4})_/.exec(n)?.[1] ?? 0)))

export default defineConfig({
  plugins: [react(), tailwindcss()],
  define: { __VERSAO_BANCO__: JSON.stringify(versaoBanco), __MIGRACOES__: JSON.stringify(migracoes) },
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  // PGlite (Postgres em WASM) só é usado no modo demo; não pré-empacotar.
  optimizeDeps: { exclude: ['@electric-sql/pglite'] },
  server: { port: 5180, strictPort: true },
  test: { environment: 'node', include: ['src/**/*.test.ts'] },
})
