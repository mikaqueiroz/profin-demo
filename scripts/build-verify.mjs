// Gera supabase/deploy/99_verificar_instalacao.sql: um SELECT só de leitura que confere, no Supabase, se tudo que as migrations
// criam está instalado e protegido (tabelas com RLS, visões, funções, parâmetros, privilégios do anon) + pendências de configuração.
// A lista é lida de um banco recém-instalado com as migrations (uma só fonte de verdade) e o script gerado é testado nesse mesmo banco.
import { PGlite } from '@electric-sql/pglite'
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'

const db = new PGlite()
await db.exec(readFileSync('supabase/demo/00_stub_supabase.sql', 'utf8'))
for (const f of readdirSync('supabase/migrations').filter((x) => x.endsWith('.sql')).sort()) await db.exec(readFileSync(`supabase/migrations/${f}`, 'utf8'))

const col = async (sql) => (await db.query(sql)).rows.map((r) => Object.values(r)[0])
const tabelas = await col(`select tablename from pg_tables where schemaname = 'public' order by 1`)
const visoes = await col(`select viewname from pg_views where schemaname = 'public' order by 1`)
const funcoes = await col(`select distinct p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                             where n.nspname = 'public' and p.prokind = 'f' and p.proname !~ '^(_|trg_)' order by 1`)
const params = await col(`select distinct chave from parametros order by 1`)
const arr = (l) => `array[${l.map((x) => `'${x}'`).join(', ')}]`

const sql = `-- ProFin — verificação da instalação (SOMENTE LEITURA). Gerado por scripts/build-verify.mjs; não edite.
-- Cole no SQL Editor do Supabase e execute. Linhas com ok = false aparecem primeiro:
--   "objeto"   → falta rodar a atualização correspondente em supabase/deploy (ou 00_instalar_tudo.sql em banco novo)
--   "config"   → pendência de configuração (usuários, aprovadores), não de instalação
select ok, grupo, item, detalhe from (
  -- Tabelas existem e têm RLS ligada
  select (to_regclass('public.' || t) is not null and coalesce((select c.relrowsecurity from pg_class c where c.oid = to_regclass('public.' || t)), false)) as ok,
         'objeto' as grupo, 'tabela ' || t as item,
         case when to_regclass('public.' || t) is null then 'não existe'
              when not coalesce((select c.relrowsecurity from pg_class c where c.oid = to_regclass('public.' || t)), false) then 'existe, mas SEM RLS (dados expostos)' else 'ok' end as detalhe
    from unnest(${arr(tabelas)}) t
  union all
  select to_regclass('public.' || v) is not null, 'objeto', 'visão ' || v, case when to_regclass('public.' || v) is null then 'não existe' else 'ok' end
    from unnest(${arr(visoes)}) v
  union all
  select exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = f),
         'objeto', 'função ' || f, 'ok'
    from unnest(${arr(funcoes)}) f
  union all
  select exists (select 1 from public.parametros where chave = k), 'objeto', 'parâmetro ' || k, 'ok'
    from unnest(${arr(params)}) k
  union all
  -- O anon (visitante sem login) não pode ler nada
  select not exists (select 1 from information_schema.role_table_grants g where g.grantee = 'anon' and g.table_schema = 'public'),
         'objeto', 'visitante sem login (anon) sem acesso às tabelas', 'ok'
  union all
  select not exists (select 1 from pg_tables t where t.schemaname = 'public' and not exists (select 1 from pg_policies p where p.schemaname = 'public' and p.tablename = t.tablename)),
         'objeto', 'toda tabela tem ao menos uma política de acesso', 'ok'
  union all
  -- Configuração
  select exists (select 1 from public.profiles where role = 'admin' and ativo), 'config', 'há ao menos um administrador ativo', 'cadastre o primeiro admin (admins_iniciais) e entre com ele'
  union all
  select not exists (select 1 from public.profiles where lower(email) like 'teste@%' and role <> 'gestao'), 'config', 'usuário de teste sem permissão de edição',
         'rode: update public.profiles set role = ''gestao'' where email = ''teste@example.com'';'
  union all
  select exists (select 1 from public.concessao_aprovadores where nivel = 'financeiro') or exists (select 1 from public.profiles where role = 'admin'),
         'config', 'aprovador Financeiro de concessões definido', 'Configurações → Usuários → coluna "Aprova concessões" (o administrador também vale)'
  union all
  select exists (select 1 from public.concessao_aprovadores where nivel = 'diretoria'), 'config', 'aprovador Diretoria de concessões definido', 'Configurações → Usuários → coluna "Aprova concessões" (necessário para a dupla aprovação)'
) v
order by ok, grupo, item;
`
writeFileSync('supabase/deploy/99_verificar_instalacao.sql', sql)

// O script gerado tem de passar (nos itens de objeto) em um banco recém-instalado
const r = (await db.query(sql.replace(/^--.*$/gm, ''))).rows
const falhas = r.filter((x) => !x.ok && x.grupo === 'objeto')
console.log(`verificação: ${r.length} itens (${tabelas.length} tabelas, ${visoes.length} visões, ${funcoes.length} funções, ${params.length} parâmetros)`)
if (falhas.length) { console.error('FALHOU em banco recém-instalado:', falhas); process.exit(1) }
