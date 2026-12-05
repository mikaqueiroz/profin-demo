/** Maior número de migration em supabase/migrations, definido no build (vite.config.ts). */
declare const __VERSAO_BANCO__: number

/** Migrations (número, nome) a partir da 0117 que este site espera no banco, definidas no build (vite.config.ts). */
declare const __MIGRACOES__: Array<[number, string]>
