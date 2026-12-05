import type { DataClient, SelectOpts } from '../client'
import { SET_RETURNING } from '../setReturning'
import { getDemoDb } from './demoDb'

const ID = /^[a-z_][a-z0-9_]*$/
const ident = (s: string) => {
  if (!ID.test(s)) throw new Error(`Identificador inválido: ${s}`)
  return `"${s}"`
}


const param = (v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Date) ? JSON.stringify(v) : v)

function where(eq: Record<string, unknown> | undefined, inn: SelectOpts['in'], params: unknown[]): string {
  const parts: string[] = []
  for (const [k, v] of Object.entries(eq ?? {})) {
    if (v === null) parts.push(`${ident(k)} is null`)
    else { params.push(v); parts.push(`${ident(k)} = $${params.length}`) }
  }
  for (const [k, v] of Object.entries(inn ?? {})) {
    params.push(v)
    parts.push(`${ident(k)} = any($${params.length})`)
  }
  return parts.length ? ` where ${parts.join(' and ')}` : ''
}

export function createDemoClient(): DataClient {
  const run = async (sql: string, params: unknown[] = []) => {
    const db = await getDemoDb()
    try {
      return (await db.query(sql, params)).rows as Record<string, unknown>[]
    } catch (e) {
      // Mesmo formato de mensagem que o PostgREST devolveria
      throw new Error(e instanceof Error ? e.message : String(e))
    }
  }

  return {
    async select<T>(source: string, opts: SelectOpts = {}) {
      const params: unknown[] = []
      const cols = opts.columns && opts.columns !== '*' ? opts.columns.split(',').map((c) => ident(c.trim())).join(', ') : '*'
      let sql = `select ${cols} from public.${ident(source)}` + where(opts.eq, opts.in, params)
      if (opts.order?.length) sql += ' order by ' + opts.order.map(([c, d]) => `${ident(c)} ${d === 'desc' ? 'desc' : 'asc'}`).join(', ')
      if (opts.limit) sql += ` limit ${Math.floor(opts.limit)}`
      return (await run(sql, params)) as T[]
    },

    async insert(table, rows) {
      const list = Array.isArray(rows) ? rows : [rows]
      if (!list.length) return
      const cols = Object.keys(list[0])
      const params: unknown[] = []
      const values = list.map((r) => `(${cols.map((c) => { params.push(param((r as Record<string, unknown>)[c] ?? null)); return `$${params.length}` }).join(', ')})`)
      await run(`insert into public.${ident(table)} (${cols.map(ident).join(', ')}) values ${values.join(', ')}`, params)
    },

    async upsert(table, rows, { onConflict, ignoreDuplicates }) {
      if (!rows.length) return
      const cols = Object.keys(rows[0])
      const keys = onConflict.split(',').map((c) => c.trim())
      // Lotes menores: o protocolo aceita no máximo 65535 parâmetros por consulta.
      const per = Math.max(1, Math.floor(60000 / cols.length))
      for (let i = 0; i < rows.length; i += per) {
        const params: unknown[] = []
        const values = rows.slice(i, i + per).map((r) => `(${cols.map((c) => { params.push(param((r as Record<string, unknown>)[c] ?? null)); return `$${params.length}` }).join(', ')})`)
        const updates = cols.filter((c) => !keys.includes(c)).map((c) => `${ident(c)} = excluded.${ident(c)}`)
        const action = ignoreDuplicates || !updates.length ? 'do nothing' : `do update set ${updates.join(', ')}`
        await run(
          `insert into public.${ident(table)} (${cols.map(ident).join(', ')}) values ${values.join(', ')} on conflict (${keys.map(ident).join(', ')}) ${action}`,
          params,
        )
      }
    },

    async update(table, values, eq) {
      const params: unknown[] = []
      const sets = Object.entries(values).map(([k, v]) => { params.push(param(v)); return `${ident(k)} = $${params.length}` })
      await run(`update public.${ident(table)} set ${sets.join(', ')}${where(eq, undefined, params)}`, params)
    },

    async remove(table, eq) {
      const params: unknown[] = []
      await run(`delete from public.${ident(table)}${where(eq, undefined, params)}`, params)
    },

    async rpc<T>(fn: string, args: Record<string, unknown> = {}) {
      const params: unknown[] = []
      const named = Object.entries(args)
        .filter(([, v]) => v !== undefined)
        .map(([k, v]) => { params.push(param(v)); return `${ident(k)} => $${params.length}` })
        .join(', ')
      if (SET_RETURNING.has(fn)) return (await run(`select * from public.${ident(fn)}(${named})`, params)) as T
      const rows = await run(`select public.${ident(fn)}(${named}) as r`, params)
      return rows[0]?.r as T
    },
  }
}
