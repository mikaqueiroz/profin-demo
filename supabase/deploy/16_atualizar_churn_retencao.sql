-- ProFin — atualização 0016 (churn: contratos suspensos em retenção). Para bancos que JÁ rodaram 0015. Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo. Recria a visão de risco de churn e cria a função de retenção.

-- ProFin 0016 — Churn: contratos suspensos que pediram cancelamento ficam EM RETENÇÃO (marcação manual).
-- Contrato suspenso/cancelado com título vencido continua em "avaliar" até alguém classificar:
--   retencao   : pediu cancelamento e está com o time de Retenção
--   confirmado : churn confirmado manualmente (prevalece sobre retenção)
-- Em clientes ativos em risco, "em retenção" é só uma marca (a fase continua a da regra).

alter table public.churn_casos add column if not exists retencao_em date;

drop view if exists public.vw_churn_risco;
create view public.vw_churn_risco with (security_invoker = true) as
with antigo as (
  select v.cnpj,
         min(v.vencimento)                                                  as vencimento_mais_antigo,
         date_trunc('month', min(coalesce(v.emissao, v.vencimento)))::date  as mes_ref,
         (array_agg(v.nota_fiscal order by v.vencimento) filter (where v.nota_fiscal is not null))[1] as nf_origem
    from public.vw_carteira_vencidos v
   where not v.recuperacao_judicial
   group by v.cnpj
),
fat as (
  select a.cnpj, count(distinct date_trunc('month', coalesce(t.emissao, t.vencimento)))::int as faturamentos
    from antigo a
    join public.titulos t on t.cnpj = a.cnpj and lower(trim(t.situacao)) not like 'cancelad%'
   where coalesce(t.emissao, t.vencimento) >= a.mes_ref
     and coalesce(t.emissao, t.vencimento) <= public.hoje()
   group by a.cnpj
),
dia as (
  select cnpj, min(dia_faturamento) as dia from public.contratos where situacao = 'Ativo' group by cnpj
),
base as (
  select a.cnpj, r.situacao_contrato, a.mes_ref, a.nf_origem,
         coalesce(f.faturamentos, 0) as faturamentos,
         public.param('churn_faturamentos_risco')::int as limite,
         case when cc.cnpj is not null and cc.updated_at::date >= a.vencimento_mais_antigo then cc.status else 'sem_contato' end as status_trabalho,
         d.dia,
         k.previsao_mes as previsao_manual_mes,   -- ajuste manual vale mesmo retroativo
         k.id_cliente, k.observacao, k.bloqueio_antecipado_em, k.confirmado_em, k.confirmacao_obs,
         coalesce(k.churn_data, k.confirmado_em::date) as churn_data,
         k.retencao_em
    from antigo a
    join public.vw_clientes_resumo r on r.cnpj = a.cnpj
    left join fat f on f.cnpj = a.cnpj
    left join public.cobranca_casos cc on cc.cnpj = a.cnpj
    left join dia d on d.cnpj = a.cnpj
    left join public.churn_casos k on k.cnpj = a.cnpj
),
fase as (
  select b.*,
         case
           when b.confirmado_em is not null                                                       then 'confirmado'
           when b.situacao_contrato in ('Suspenso', 'Cancelado') and b.retencao_em is not null     then 'retencao'
           when b.situacao_contrato in ('Suspenso', 'Cancelado')                                  then 'avaliar'
           when b.situacao_contrato = 'Ativo' and b.faturamentos >= b.limite and b.status_trabalho = 'acordo' then 'reversao'
           when b.situacao_contrato = 'Ativo' and b.faturamentos >= b.limite                      then 'risco'
           when b.situacao_contrato = 'Ativo' and b.faturamentos = b.limite - 1                   then 'observacao'
         end as fase
    from base b
),
prev as (
  select f.*,
         case f.fase when 'risco' then (date_trunc('month', public.hoje()) + interval '1 month')::date
                     when 'reversao' then (date_trunc('month', public.hoje()) + interval '1 month')::date
                     when 'observacao' then (date_trunc('month', public.hoje()) + interval '2 months')::date end as previsao_sugerida
    from fase f
)
select p.cnpj, p.situacao_contrato, p.mes_ref, p.nf_origem, p.faturamentos, p.limite, p.fase,
       (p.faturamentos > p.limite)                                              as acima_limite,
       p.status_trabalho,
       p.previsao_sugerida,
       coalesce(p.previsao_manual_mes, p.previsao_sugerida)                     as previsao_mes,
       (p.previsao_manual_mes is not null)                                      as previsao_manual,
       -- para o Financeiro, churn contabilizado no mês anterior ao da suspensão
       case when p.fase = 'confirmado' and p.churn_data is not null then (date_trunc('month', p.churn_data) - interval '1 month')::date
            else (coalesce(p.previsao_manual_mes, p.previsao_sugerida) - interval '1 month')::date end as mes_churn_contabil,
       case when coalesce(p.previsao_manual_mes, p.previsao_sugerida) is not null
            then coalesce(p.previsao_manual_mes, p.previsao_sugerida) + (least(coalesce(p.dia, 1), 28) - 1) end as prazo_bloqueio,
       p.id_cliente, p.observacao, p.bloqueio_antecipado_em, p.confirmado_em, p.confirmacao_obs,
       p.churn_data,
       p.retencao_em                                                            as retencao_desde,
       (p.retencao_em is not null)                                              as em_retencao
  from prev p
 where p.fase is not null;;

-- Marca/desmarca o cliente como em retenção (desde a data informada; padrão = hoje).
create or replace function public.definir_retencao(p_cnpj text, p_em_retencao boolean, p_desde date default null) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.has_role('admin', 'analista', 'cx') then
    raise exception 'Sem permissão para registrar a retenção.' using errcode = '42501';
  end if;
  if not exists (select 1 from public.clientes where cnpj = p_cnpj) then raise exception 'Cliente não encontrado.'; end if;
  if p_em_retencao and coalesce(p_desde, public.hoje()) > public.hoje() then raise exception 'A data de início da retenção não pode ser futura.'; end if;
  insert into public.churn_casos (cnpj, retencao_em)
  values (p_cnpj, case when p_em_retencao then coalesce(p_desde, public.hoje()) end)
  on conflict (cnpj) do update set retencao_em = excluded.retencao_em;
end $$;

revoke all on all tables    in schema public from anon;
revoke all on all functions in schema public from anon;
revoke all on all functions in schema public from public;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage, select on all sequences in schema public to authenticated;
grant execute on all functions in schema public to authenticated;
revoke execute on function public._renovacao_set_etapa(text, date, text, boolean, text) from authenticated;
