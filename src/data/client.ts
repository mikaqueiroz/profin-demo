import { DEMO_MODE } from '@/lib/env'

/**
 * Acesso a dados mínimo e independente do backend. Em produção usa Supabase (PostgREST + RLS);
 * no modo demo usa Postgres em WASM (PGlite) com as MESMAS migrations — as regras de negócio
 * vivem só no SQL, nunca duplicadas aqui.
 */
export type Scalar = string | number | boolean | null

export interface SelectOpts {
  columns?: string
  eq?: Record<string, Scalar>
  in?: Record<string, Array<string | number>>
  order?: Array<[column: string, dir: 'asc' | 'desc']>
  limit?: number
}

export interface DataClient {
  select<T>(source: string, opts?: SelectOpts): Promise<T[]>
  insert(table: string, rows: object | object[]): Promise<void>
  upsert(table: string, rows: object[], opts: { onConflict: string; ignoreDuplicates?: boolean }): Promise<void>
  update(table: string, values: object, eq: Record<string, Scalar>): Promise<void>
  remove(table: string, eq: Record<string, Scalar>): Promise<void>
  /** Funções que retornam tabela devolvem array; as escalares devolvem o valor. */
  rpc<T>(fn: string, args?: Record<string, unknown>): Promise<T>
}

let cached: Promise<DataClient> | null = null

export function getClient(): Promise<DataClient> {
  if (!cached) {
    cached = (import.meta.env.DEV || import.meta.env.MODE === 'demo') && DEMO_MODE
      ? import('./demo/demoClient').then((m) => m.createDemoClient())
      : import('./supabaseClient').then((m) => m.createSupabaseDataClient())
  }
  return cached
}
