-- ProFin — atualização 0015 (churn confirmado com a data em que foi feito). Para bancos que JÁ rodaram 0014.
-- Rode uma vez no SQL Editor, ANTES de publicar o site novo. Adiciona a data do churn, atualiza a visão de risco e recria a função de confirmação.

-- ProFin 0015 — Churn confirmado com a DATA em que foi feito (pode ser retroativa).
-- Para o Financeiro, o churn é contabilizado no mês anterior ao da data informada.

alter table public.churn_casos add column if not exists churn_data date;
update public.churn_casos set churn_data = confirmado_em::date where confirmado_em is not null and churn_data is null;

-- Visão: coluna churn_data no fim; para churn confirmado, o mês contábil vem da data informada.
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
         coalesce(k.churn_data, k.confirmado_em::date) as churn_data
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
       p.churn_data
  from prev p
 where p.fase is not null;;

-- Previsão de churn: qualquer mês/ano dentro de uma janela razoável (casos retroativos são lançados à mão).
create or replace function public.salvar_churn_caso(
  p_cnpj text, p_previsao_mes date, p_id_cliente text, p_observacao text, p_bloqueio_em date default null
) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.has_role('admin', 'analista', 'cx') then
    raise exception 'Sem permissão para registrar o acompanhamento de churn.' using errcode = '42501';
  end if;
  if not exists (select 1 from public.clientes where cnpj = p_cnpj) then raise exception 'Cliente não encontrado.'; end if;
  if p_previsao_mes is not null then
    if p_previsao_mes <> date_trunc('month', p_previsao_mes)::date then raise exception 'A previsão de churn é um mês (dia 1).'; end if;
    if p_previsao_mes < (date_trunc('month', public.hoje()) - interval '36 months')::date
       or p_previsao_mes > (date_trunc('month', public.hoje()) + interval '24 months')::date then
      raise exception 'A previsão de churn deve ficar entre 36 meses atrás e 24 meses à frente: confira o mês e o ano.';
    end if;
  end if;
  insert into public.churn_casos (cnpj, previsao_mes, id_cliente, observacao, bloqueio_antecipado_em)
  values (p_cnpj, p_previsao_mes, nullif(trim(p_id_cliente), ''), nullif(trim(p_observacao), ''), p_bloqueio_em)
  on conflict (cnpj) do update
     set previsao_mes = excluded.previsao_mes, id_cliente = excluded.id_cliente,
         observacao = excluded.observacao, bloqueio_antecipado_em = excluded.bloqueio_antecipado_em;
end $$;

-- A assinatura mudou (data do churn), então a função é recriada.
drop function if exists public.confirmar_churn(text, text);
create or replace function public.confirmar_churn(p_cnpj text, p_obs text, p_data date default null) returns void
language plpgsql security definer set search_path = public as $$
declare v_data date := coalesce(p_data, public.hoje());
begin
  if not public.has_role('admin', 'analista') then
    raise exception 'Somente o Financeiro confirma o churn.' using errcode = '42501';
  end if;
  if length(trim(coalesce(p_obs, ''))) < 5 then raise exception 'Descreva por que o churn está sendo confirmado (mín. 5 caracteres).'; end if;
  if v_data > public.hoje() then raise exception 'A data do churn não pode ser futura.'; end if;
  if v_data < public.hoje() - 400 then raise exception 'A data do churn está muito antiga: confira.'; end if;
  if not exists (select 1 from public.clientes where cnpj = p_cnpj) then raise exception 'Cliente não encontrado.'; end if;
  insert into public.churn_casos (cnpj, confirmado_em, confirmado_por, confirmacao_obs, churn_data)
  values (p_cnpj, now(), auth.uid(), trim(p_obs), v_data)
  on conflict (cnpj) do update set confirmado_em = now(), confirmado_por = auth.uid(), confirmacao_obs = trim(p_obs), churn_data = v_data;
end $$;

-- Corrige a data de um churn já confirmado (fica na auditoria).
create or replace function public.ajustar_data_churn(p_cnpj text, p_data date) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.has_role('admin', 'analista') then
    raise exception 'Somente o Financeiro ajusta a data do churn.' using errcode = '42501';
  end if;
  if p_data is null then raise exception 'Informe a data do churn.'; end if;
  if p_data > public.hoje() then raise exception 'A data do churn não pode ser futura.'; end if;
  if p_data < public.hoje() - 400 then raise exception 'A data do churn está muito antiga: confira.'; end if;
  update public.churn_casos set churn_data = p_data where cnpj = p_cnpj and confirmado_em is not null;
  if not found then raise exception 'Este cliente não tem churn confirmado.'; end if;
end $$;

-- Ao desfazer a confirmação, a data também sai.
create or replace function public.desfazer_churn(p_cnpj text, p_motivo text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.has_role('admin', 'analista') then
    raise exception 'Somente o Financeiro desfaz a confirmação de churn.' using errcode = '42501';
  end if;
  if length(trim(coalesce(p_motivo, ''))) < 5 then raise exception 'Informe o motivo (mín. 5 caracteres).'; end if;
  update public.churn_casos
     set confirmado_em = null, confirmado_por = null, churn_data = null, confirmacao_obs = 'Confirmação desfeita: ' || trim(p_motivo)
   where cnpj = p_cnpj and confirmado_em is not null;
  if not found then raise exception 'Este cliente não tem churn confirmado.'; end if;
end $$;

revoke all on all tables    in schema public from anon;
revoke all on all functions in schema public from anon;
revoke all on all functions in schema public from public;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage, select on all sequences in schema public to authenticated;
grant execute on all functions in schema public to authenticated;
revoke execute on function public._renovacao_set_etapa(text, date, text, boolean, text) from authenticated;
