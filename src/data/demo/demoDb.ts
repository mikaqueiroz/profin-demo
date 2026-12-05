import { PGlite, types } from '@electric-sql/pglite'
import { todayISO } from '@/lib/format'
import stubSql from '../../../supabase/demo/00_stub_supabase.sql?raw'
import seedSql from '../../../supabase/demo/10_seed_demo.sql?raw'

// As MESMAS migrations de produção, em ordem de nome.
const migrationModules = import.meta.glob('../../../supabase/migrations/*.sql', {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>

/** Muda sempre que as migrations/seed mudam: o demo se recria sozinho em desenvolvimento. */
const hash = (s: string) => { let h = 5381; for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0; return (h >>> 0).toString(36) }
const SEED_VERSION = 'demo-' + hash(stubSql + seedSql + Object.values(migrationModules).join(''))
const STAMP_KEY = 'profin-demo-stamp'
const USER_KEY = 'profin-demo-user'

export function getDemoUserId(): string | null {
  try { return localStorage.getItem(USER_KEY) } catch { return null }
}

let dbPromise: Promise<PGlite> | null = null

async function applySession(db: PGlite) {
  const uid = getDemoUserId() ?? ''
  await db.exec(`reset role;`)
  await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [uid])
  // Mesmo papel do Supabase: a RLS vale no demo exatamente como em produção.
  await db.exec(`set role authenticated;`)
}

async function build(db: PGlite) {
  await db.exec(`reset role; drop schema if exists public cascade; drop schema if exists auth cascade; create schema public;`)
  await db.exec(stubSql)
  for (const key of Object.keys(migrationModules).sort()) await db.exec(migrationModules[key])
  await db.exec(seedSql)
  localStorage.setItem(STAMP_KEY, `${SEED_VERSION}:${todayISO()}`)
}

export function getDemoDb(): Promise<PGlite> {
  if (!dbPromise) {
    dbPromise = (async () => {
      const db = new PGlite('idb://profin-demo', {
        parsers: {
          [types.NUMERIC]: (v: string) => parseFloat(v),
          [types.INT8]: (v: string) => Number(v),
          [types.DATE]: (v: string) => v,
          [types.TIMESTAMPTZ]: (v: string) => new Date(v).toISOString(),
          [types.TIMESTAMP]: (v: string) => new Date(v.replace(' ', 'T') + 'Z').toISOString(),
        },
      })
      await db.waitReady
      // Os dados fictícios são relativos a "hoje": recria quando o dia (ou a versão) muda.
      if (localStorage.getItem(STAMP_KEY) !== `${SEED_VERSION}:${todayISO()}`) await build(db)
      await applySession(db)
      return db
    })()
  }
  return dbPromise
}

export async function setDemoUser(id: string) {
  localStorage.setItem(USER_KEY, id)
  const db = await getDemoDb()
  await applySession(db)
}

export async function resetDemo() {
  const db = await getDemoDb()
  await build(db)
  await applySession(db)
}
