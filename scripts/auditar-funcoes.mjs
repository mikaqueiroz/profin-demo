// Compara as funções do banco de produção com as das migrations (acha função que ficou em versão antiga).
// 1) No SQL Editor do Supabase rode a consulta abaixo e exporte o resultado em CSV:
//      select p.oid::regprocedure::text as objeto, md5(regexp_replace(p.prosrc, '[[:space:]]+', ' ', 'g')) as h
//        from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prokind = 'f' order by 1;
// 2) node scripts/auditar-funcoes.mjs caminho/do/resultado.csv
// Aplica todas as migrations num Postgres local (PGlite), calcula o mesmo hash e lista o que é diferente, o que falta e o que sobra na produção,
// com a última migration que define cada função (é o arquivo de deploy a rodar de novo).
import { PGlite } from '@electric-sql/pglite'
import { readFileSync, readdirSync } from 'node:fs'

const parcial = process.argv.includes('--parcial')   // o CSV traz só parte das funções (o SQL Editor limita as linhas): não aponta as que faltam
const csv = process.argv.slice(2).find((a) => !a.startsWith('--'))
if (!csv) { console.error('Uso: node scripts/auditar-funcoes.mjs resultado.csv'); process.exit(1) }
const read = (f) => readFileSync(`supabase/${f}`, 'utf8')

const prod = new Map()
for (const linha of readFileSync(csv, 'utf8').replace(/^﻿/, '').split(/\r?\n/).slice(1)) {
  const m = linha.match(/^"?(.*?)"?,"?([0-9a-f]{32})"?$/)
  if (m) prod.set(m[1].replace(/""/g, '"'), m[2])
}
if (!prod.size) { console.error('Não consegui ler o CSV (esperado: duas colunas, objeto e h).'); process.exit(1) }

const db = new PGlite()
await db.exec(read('demo/00_stub_supabase.sql'))
const origem = new Map()   // nome da função -> última migration que a cria
for (const f of readdirSync('supabase/migrations').filter((x) => x.endsWith('.sql')).sort()) {
  const sql = read(`migrations/${f}`)
  await db.exec(sql)
  for (const m of sql.matchAll(/create\s+(?:or\s+replace\s+)?function\s+(?:public\.)?"?([a-z0-9_]+)"?\s*\(/gi)) origem.set(m[1].toLowerCase(), f)
}
const local = new Map((await db.query(`select p.oid::regprocedure::text as objeto, md5(regexp_replace(p.prosrc, '\\s+', ' ', 'g')) as h
  from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prokind = 'f'`)).rows.map((r) => [r.objeto, r.h]))

const nome = (o) => o.replace(/^public\./, '').replace(/\(.*$/, '').replace(/"/g, '').toLowerCase()
const diferentes = [], faltam = [], sobram = []
for (const [o, h] of local) { if (!prod.has(o) && !prod.has(o.replace(/^public\./, ''))) { if (!parcial) faltam.push(o) } else if ((prod.get(o) ?? prod.get(o.replace(/^public\./, ''))) !== h) diferentes.push(o) }
for (const o of prod.keys()) if (!local.has(o) && !local.has(`public.${o}`)) sobram.push(o)

const porArquivo = new Map()
for (const o of [...diferentes, ...faltam]) { const f = origem.get(nome(o)) ?? '(não achei a migration)'; porArquivo.set(f, [...(porArquivo.get(f) ?? []), o]) }
console.log(`Funções na produção: ${prod.size} · nas migrations: ${local.size}`)
console.log(`Diferentes: ${diferentes.length} · faltam na produção: ${faltam.length} · só na produção: ${sobram.length}`)
for (const [f, l] of [...porArquivo].sort()) console.log(`\n${f}\n  ${l.join('\n  ')}`)
if (sobram.length) console.log(`\nSó na produção (sem migration):\n  ${sobram.join('\n  ')}`)
if (!diferentes.length && !faltam.length) console.log('\nTudo igual: nenhuma função em versão antiga.')
await db.close()
