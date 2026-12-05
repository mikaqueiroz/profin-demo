-- ProFin — atualização 0036 (perda de ganho: sem taxa usa a média dos índices). Para bancos que JÁ rodaram 0035. Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0036 — Perda de ganho: contrato suspenso/cancelado sem taxa usa a MÉDIA DOS ÍNDICES.
-- Suspensos e cancelados normalmente não têm o perfil de renovação preenchido. A taxa do ganho perdido passa a ser, nesta ordem:
--   1) "Sem índice" no perfil = 0;  2) a taxa do índice do perfil no mês da vigência;
--   3) a MÉDIA dos índices cadastrados no mês da vigência;  4) se o mês ainda não tem nenhum índice, a média do último mês cadastrado.
-- Só fica "sem taxa" quando não existe nenhum índice cadastrado até o mês. A coluna taxa_origem diz de onde veio a taxa
-- (indice, media_mes, media_ultimo_mes ou sem_indice).

create or replace view public.vw_renovacao_perda_ganho with (security_invoker = true) as
select k.numero as numero_contrato, k.cnpj, coalesce(c.nome_fantasia, c.razao_social) as cliente, r.carteira,
       k.situacao as situacao_contrato, k.vigencia_final, date_trunc('month', k.vigencia_final)::date as competencia,
       k.valor_mensal, p.indice, t.taxa,
       case when t.taxa is null then null else round(k.valor_mensal * t.taxa, 2) end         as ganho_perdido,
       case when t.taxa is null then null else round(k.valor_mensal * (1 + t.taxa), 2) end   as valor_novo_potencial,
       (t.taxa is null) as taxa_pendente,
       t.origem as taxa_origem
  from public.contratos k
  join public.clientes c on c.cnpj = k.cnpj
  left join public.vw_clientes_resumo r on r.cnpj = k.cnpj
  left join public.renovacao_perfil p on p.numero_contrato = k.numero
  cross join lateral (
    select coalesce(
             case when p.indice = 'Sem índice' then 0::numeric end,
             (select i.taxa from public.indices_correcao i where i.indice = p.indice and i.competencia = date_trunc('month', k.vigencia_final)::date),
             (select avg(i.taxa) from public.indices_correcao i where i.competencia = date_trunc('month', k.vigencia_final)::date),
             (select avg(i.taxa) from public.indices_correcao i
               where i.competencia = (select max(j.competencia) from public.indices_correcao j where j.competencia <= date_trunc('month', k.vigencia_final)::date))
           ) as taxa,
           case when p.indice = 'Sem índice' then 'sem_indice'
                when exists (select 1 from public.indices_correcao i where i.indice = p.indice and i.competencia = date_trunc('month', k.vigencia_final)::date) then 'indice'
                when exists (select 1 from public.indices_correcao i where i.competencia = date_trunc('month', k.vigencia_final)::date) then 'media_mes'
                when exists (select 1 from public.indices_correcao j where j.competencia <= date_trunc('month', k.vigencia_final)::date) then 'media_ultimo_mes'
           end as origem
  ) t
 where k.situacao in ('Suspenso', 'Cancelado')
   and k.vigencia_final is not null
   and k.vigencia_final >= to_date(public.param('renovacao_perda_ganho_desde')::int::text, 'YYYYMMDD')
   and not coalesce(p.isento_renovacao, false)
   -- só fica de fora quem já concluiu a renovação do mês (um contrato renovado e suspenso depois não é perda de ganho)
   and not exists (select 1 from public.vw_renovacao_pipeline x where x.numero_contrato = k.numero and x.competencia = date_trunc('month', k.vigencia_final)::date and x.status = 'renovado');

revoke all on all tables    in schema public from anon;
revoke all on all functions in schema public from anon;
revoke all on all functions in schema public from public;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage, select on all sequences in schema public to authenticated;
grant execute on all functions in schema public to authenticated;
revoke execute on function public._renovacao_set_etapa(text, date, text, boolean, text) from authenticated;
