import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { SUPABASE_ANON_KEY, SUPABASE_URL } from '@/lib/env'
import type { DataClient, SelectOpts } from './client'
import { SET_RETURNING } from './setReturning'

let supabase: SupabaseClient | null = null

export function getSupabase(): SupabaseClient {
  if (!supabase) {
    if (!SUPABASE_URL || !SUPABASE_ANON_KEY) throw new Error('Supabase não configurado (VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY).')
    supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: 'pkce' },
    })
  }
  return supabase
}

const PAGE = 1000 // limite padrão do PostgREST (max_rows)

function fail(error: { message: string } | null): void {
  if (error) throw new Error(error.message)
}

export function createSupabaseDataClient(): DataClient {
  const sb = getSupabase()
  return {
    async select<T>(source: string, opts: SelectOpts = {}) {
      const out: T[] = []
      for (let from = 0; ; from += PAGE) {
        let q = sb.from(source).select(opts.columns ?? '*')
        for (const [k, v] of Object.entries(opts.eq ?? {})) q = v === null ? q.is(k, null) : q.eq(k, v)
        for (const [k, v] of Object.entries(opts.in ?? {})) q = q.in(k, v)
        for (const [col, dir] of opts.order ?? []) q = q.order(col, { ascending: dir === 'asc' })
        const size = opts.limit ? Math.min(PAGE, opts.limit - out.length) : PAGE
        const { data, error } = await q.range(from, from + size - 1)
        fail(error)
        out.push(...((data ?? []) as T[]))
        if ((data?.length ?? 0) < size || (opts.limit && out.length >= opts.limit)) break
      }
      return out
    },
    async insert(table, rows) {
      const { error } = await sb.from(table).insert(rows)
      fail(error)
    },
    async upsert(table, rows, { onConflict, ignoreDuplicates }) {
      if (!rows.length) return
      const { error } = await sb.from(table).upsert(rows, { onConflict, ignoreDuplicates: ignoreDuplicates ?? false })
      fail(error)
    },
    async update(table, values, eq) {
      let q = sb.from(table).update(values)
      for (const [k, v] of Object.entries(eq)) q = q.eq(k, v as string | number | boolean)
      const { error } = await q
      fail(error)
    },
    async remove(table, eq) {
      let q = sb.from(table).delete()
      for (const [k, v] of Object.entries(eq)) q = q.eq(k, v as string | number | boolean)
      const { error } = await q
      fail(error)
    },
    async rpc<T>(fn: string, args: Record<string, unknown> = {}) {
      if (SET_RETURNING.has(fn)) {   // função de tabela: o PostgREST corta em 1.000 linhas sem avisar, então lê em páginas (a função precisa ter ORDER BY)
        const out: unknown[] = []
        for (let from = 0; ; from += PAGE) {
          const { data, error } = await sb.rpc(fn, args).range(from, from + PAGE - 1)
          fail(error)
          out.push(...((data ?? []) as unknown[]))
          if ((data?.length ?? 0) < PAGE) break
        }
        return out as T
      }
      const { data, error } = await sb.rpc(fn, args)
      fail(error)
      return data as T
    },
  }
}
