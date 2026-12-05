-- ProFin — atualização 0017 (corrige títulos duplicados por importações repetidas do Contas a Receber). Pode ser rodado de novo sem erro.
-- Rode no SQL Editor ANTES de publicar o site novo (e antes de importar de novo). O que for removido fica em titulos_removidos_0017.

-- ProFin 0017 — Corrige títulos DUPLICADOS por importações repetidas do Contas a Receber.
--
-- Causa: sem o "Código do lançamento" do Omie, o identificador do título era documento|parcela|cliente e, quando o mesmo documento e a
-- mesma parcela se repetem mês a mês (ex.: NF de renovação "REN00004", parcela 001/001), o sufixo (#n) dependia da posição da linha no
-- arquivo. A cada nova importação os mesmos títulos ganhavam identificadores novos e o saldo era contado de novo (inadimplência, score, PDD).
-- Correção do importador: o identificador passa a incluir o VENCIMENTO e o sufixo é a ocorrência da linha idêntica (estável).
--
-- Esta limpeza (repetível, só mexe em identificadores do formato antigo):
--   1) mantém a versão mais recente de cada título (mesmo cliente, documento, NF, parcela, vencimento e valor) e remove as demais;
--   2) renomeia os sobreviventes para o identificador novo, para a próxima importação atualizá-los em vez de duplicar;
--   3) tudo o que foi removido fica em titulos_removidos_0017 (restaurável).

create table if not exists public.titulos_removidos_0017 (like public.titulos);
alter table public.titulos_removidos_0017 add column if not exists removido_em timestamptz not null default now();
alter table public.titulos_removidos_0017 add column if not exists motivo text;
alter table public.titulos_removidos_0017 enable row level security;
drop policy if exists titulos_removidos_select on public.titulos_removidos_0017;
create policy titulos_removidos_select on public.titulos_removidos_0017 for select to authenticated using ((select public.has_role('admin')));

-- 1) duplicados do formato antigo: documento|parcela|cnpj ou documento|parcela|cnpj#n
with antigos as (
  select t.id_omie,
         row_number() over (partition by t.cnpj, coalesce(t.numero_documento, ''), coalesce(t.nota_fiscal, ''), coalesce(t.parcela, ''), t.vencimento, t.valor_conta
                            order by t.updated_at desc, t.id_omie) as rn
    from public.titulos t
   where t.id_omie ~ '^[^|]*\|[^|]*\|[0-9]+(#[0-9]+)?$'
), apagar as (select id_omie from antigos where rn > 1),
guardados as (
  insert into public.titulos_removidos_0017 (id_omie, numero_documento, parcela, nota_fiscal, cnpj, numero_contrato, situacao, valor_conta, valor_liquido, juros_multa, valor_recebido, valor_a_receber, emissao, vencimento, ultimo_recebimento, conta_corrente, categoria, created_at, updated_at, updated_by, removido_em, motivo)
  select t.id_omie, t.numero_documento, t.parcela, t.nota_fiscal, t.cnpj, t.numero_contrato, t.situacao, t.valor_conta, t.valor_liquido, t.juros_multa, t.valor_recebido, t.valor_a_receber, t.emissao, t.vencimento, t.ultimo_recebimento, t.conta_corrente, t.categoria, t.created_at, t.updated_at, t.updated_by, now(), 'duplicado por importação repetida (identificador instável)'
    from public.titulos t where t.id_omie in (select id_omie from apagar)
  returning 1
)
delete from public.titulos where id_omie in (select id_omie from apagar);

-- 2) sobreviventes do formato antigo ganham o identificador novo (com vencimento); se já existir um novo igual, o antigo é só sobra
with velhos as (
  select t.id_omie,
         regexp_replace(t.id_omie, '#[0-9]+$', '') || '|' || t.vencimento::text as novo_base,
         row_number() over (partition by t.cnpj, regexp_replace(t.id_omie, '#[0-9]+$', ''), t.vencimento order by t.updated_at desc, t.id_omie) as n
    from public.titulos t
   where t.id_omie ~ '^[^|]*\|[^|]*\|[0-9]+(#[0-9]+)?$'
), alvo as (
  select id_omie, novo_base || case when n > 1 then '#' || n else '' end as novo_id from velhos
), sobras as (
  select a.id_omie from alvo a where exists (select 1 from public.titulos x where x.id_omie = a.novo_id and x.id_omie <> a.id_omie)
), guardadas as (
  insert into public.titulos_removidos_0017 (id_omie, numero_documento, parcela, nota_fiscal, cnpj, numero_contrato, situacao, valor_conta, valor_liquido, juros_multa, valor_recebido, valor_a_receber, emissao, vencimento, ultimo_recebimento, conta_corrente, categoria, created_at, updated_at, updated_by, removido_em, motivo)
  select t.id_omie, t.numero_documento, t.parcela, t.nota_fiscal, t.cnpj, t.numero_contrato, t.situacao, t.valor_conta, t.valor_liquido, t.juros_multa, t.valor_recebido, t.valor_a_receber, t.emissao, t.vencimento, t.ultimo_recebimento, t.conta_corrente, t.categoria, t.created_at, t.updated_at, t.updated_by, now(), 'sobra do identificador antigo (já existe o novo)'
    from public.titulos t where t.id_omie in (select id_omie from sobras)
  returning 1
), apagadas as (
  delete from public.titulos where id_omie in (select id_omie from sobras) returning 1
)
update public.titulos t set id_omie = a.novo_id
  from alvo a
 where t.id_omie = a.id_omie and a.id_omie not in (select id_omie from sobras);

revoke all on all tables    in schema public from anon;
revoke all on all functions in schema public from anon;
revoke all on all functions in schema public from public;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage, select on all sequences in schema public to authenticated;
grant execute on all functions in schema public to authenticated;
revoke execute on function public._renovacao_set_etapa(text, date, text, boolean, text) from authenticated;
