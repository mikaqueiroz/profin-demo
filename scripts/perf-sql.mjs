// Teste de carga: volume da documentação (31 mil títulos, 1.200 contratos) rodando como usuário
// autenticado (com RLS). Meta do documento: telas em até 3 s. Uso: node scripts/perf-sql.mjs
import { PGlite } from '@electric-sql/pglite'
import { readFileSync, readdirSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..', 'supabase')
const read = (p) => readFileSync(join(root, p), 'utf8')
const db = new PGlite()
await db.exec(read('demo/00_stub_supabase.sql'))
for (const f of readdirSync(join(root, 'migrations')).filter((x) => x.endsWith('.sql')).sort()) await db.exec(read(`migrations/${f}`))

await db.exec(`select set_config('profin.hoje','2026-10-08',false);
insert into admins_iniciais values ('perf@example.com');
insert into auth.users(id,email) values ('00000000-0000-0000-0000-0000000000f1','perf@example.com');
insert into clientes select lpad((10000000000000 + g)::text, 14, '0'), 'Cliente ' || g, 'Fantasia ' || g from generate_series(1, 1100) g;
insert into contratos select 'CT' || g, lpad((10000000000000 + g)::text, 14, '0'), case when g % 20 = 0 then 'Suspenso' else 'Ativo' end,
  1 + g % 28, date '2023-01-10', date '2027-01-10', 500 + (g % 40) * 100, 'Mensal', 1, 'v', null from generate_series(1, 1100) g;
-- ~28 títulos por cliente; ~1,5% em atraso
insert into titulos (id_omie, nota_fiscal, cnpj, numero_contrato, situacao, valor_conta, valor_recebido, valor_a_receber, emissao, vencimento, ultimo_recebimento)
select 'T' || g || '_' || m, 'NF' || g || '_' || m, lpad((10000000000000 + g)::text, 14, '0'), 'CT' || g,
  case when m = 0 and g % 60 = 0 then 'Atrasado' when m = 0 then 'A vencer' when m = 1 and g % 90 = 0 then 'Atrasado' else 'Recebido' end,
  1000, case when m > 1 then 1000 else 0 end, case when m <= 1 and not (m = 1 and g % 90 <> 0) then 1000 else 0 end,
  date '2026-10-05' - (m * 30), date '2026-10-15' - (m * 30), case when m > 1 or (m = 1 and g % 90 <> 0) then date '2026-10-15' - (m * 30) + (g % 7) end
from generate_series(1, 1100) g, generate_series(0, 27) m;
update contratos set vigencia_final = date '2026-10-20';
insert into indices_correcao values ('IPCA','2026-10-01',0.04);
insert into renovacao_perfil select numero, 'IPCA', 'Pré-Pago', case when g % 8 = 0 then 'Aditivo' else 'Automática' end, null from contratos, lateral (select substr(numero,3)::int g) x;
select abrir_ciclos_renovacao('2026-10-01');
insert into renovacao_etapas_feitas(numero_contrato, competencia, etapa) select numero_contrato, competencia, 'detalhamento' from renovacao_ciclos;
analyze;
set role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000f1',false);`)

const n = (await db.query('select count(*)::int n from titulos')).rows[0].n
console.log(`títulos: ${n}`)
let pior = 0
for (const [nome, sql] of [
  ['vw_kpis_dashboard', 'select * from vw_kpis_dashboard'],
  ['vw_pipeline_clientes', 'select * from vw_pipeline_clientes'],
  ['vw_carteira_vencidos', 'select * from vw_carteira_vencidos'],
  ['vw_faixas_atraso', 'select * from vw_faixas_atraso'],
  ['fn_assiduidade', "select * from fn_assiduidade('2026-10-01')"],
  ['vw_renovacoes', 'select * from vw_renovacoes'],
  ['vw_score_calc', 'select * from vw_score_calc'],
  ['recalcular_score()', 'select recalcular_score()'],
  ['vw_renovacao_pipeline (1.100 ciclos)', 'select * from vw_renovacao_pipeline'],
  ['fn_renovacao_resumo', "select * from fn_renovacao_resumo('2026-10-01')"],
  ['vw_churn_risco', 'select * from vw_churn_risco'],
  ['vw_concessoes', 'select * from vw_concessoes'],
  ['fn_pdd_mensal', 'select * from fn_pdd_mensal()'],
  ['vw_perdas', 'select * from vw_perdas'],
  ['fn_previsao_mes', 'select * from fn_previsao_mes()'],
  ['vw_cartorio', 'select * from vw_cartorio'],
]) {
  const t = performance.now()
  const r = await db.query(sql)
  const ms = Math.round(performance.now() - t)
  pior = Math.max(pior, ms)
  console.log(`${ms.toString().padStart(6)} ms  ${nome} (${r.rows.length} linhas)`)
}
console.log(pior > 3000 ? `\nACIMA da meta de 3 s (pior: ${pior} ms)` : `\nOK: pior consulta ${pior} ms (meta: 3000 ms)`)
process.exit(pior > 3000 ? 1 : 0)
