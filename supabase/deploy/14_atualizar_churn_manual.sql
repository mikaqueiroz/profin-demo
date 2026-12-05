-- ProFin — atualização 0014 (churn: confirmação manual, previsão de churn e relatório semanal). Para bancos que JÁ rodaram 0013.
-- Rode uma vez no SQL Editor, ANTES de publicar o site novo. Recria a visão de risco de churn e cria as tabelas de acompanhamento e de relatórios.

-- ProFin 0014 — Churn por inadimplência: confirmação MANUAL, previsão de churn e relatório semanal registrado.
--
-- Churn confirmado deixa de ser automático (contrato suspenso/cancelado): cada caso é avaliado separadamente e confirmado por uma pessoa.
-- Cada cliente em risco tem uma PREVISÃO DE CHURN (mês da suspensão): o sistema sugere pela regra e a equipe pode ajustar.
-- Para o Financeiro o churn é contabilizado no mês anterior ao da suspensão (previsão em novembro = churn de outubro).

-- ── Acompanhamento manual por cliente ───────────────────────────────────────
create table public.churn_casos (
  cnpj                  text primary key references public.clientes (cnpj),
  previsao_mes          date check (previsao_mes is null or previsao_mes = date_trunc('month', previsao_mes)::date),   -- ajuste manual do mês previsto
  id_cliente            text,                                  -- ID do cliente (usado no relatório)
  observacao            text,                                  -- situação do caso, vai para o relatório
  bloqueio_antecipado_em date,
  confirmado_em         timestamptz,                           -- churn CONFIRMADO manualmente
  confirmado_por        uuid references public.profiles (id),
  confirmacao_obs       text,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  updated_by            uuid
);
create trigger trg_churn_casos_upd before insert or update on public.churn_casos for each row execute function public.set_updated();
create trigger trg_audit_churn_casos after insert or update or delete on public.churn_casos for each row execute function public.audit_trigger('cnpj');

-- Relatórios semanais registrados (texto exato que foi enviado; só acrescenta)
create table public.churn_relatorios (
  id         bigint generated always as identity primary key,
  texto      text not null check (length(trim(texto)) >= 20),
  criado_por uuid default auth.uid() references public.profiles (id),
  created_at timestamptz not null default now()
);

alter table public.churn_casos enable row level security;
alter table public.churn_relatorios enable row level security;
create policy churn_casos_select on public.churn_casos for select to authenticated using ((select public.is_member()));
create policy churn_relatorios_select on public.churn_relatorios for select to authenticated using ((select public.is_member()));
-- escrita só pelas funções abaixo (validam perfil e deixam trilha)

-- ── Visão de risco: fase, previsão de churn e dados do acompanhamento ───────
--   observacao : faltam 1 faturamento para entrar em risco            → churn previsto daqui a 2 meses
--   risco      : em risco de churn (Retenção tem o mês para negociar) → churn previsto no mês seguinte
--   reversao   : em risco, mas com acordo de pagamento registrado
--   avaliar    : contrato suspenso/cancelado com título vencido: avaliar caso a caso
--   confirmado : churn CONFIRMADO manualmente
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
         case when k.previsao_mes >= date_trunc('month', public.hoje())::date then k.previsao_mes end as previsao_manual_mes,   -- ajuste vencido volta para a sugestão
         k.id_cliente, k.observacao, k.bloqueio_antecipado_em, k.confirmado_em, k.confirmacao_obs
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
       (coalesce(p.previsao_manual_mes, p.previsao_sugerida) - interval '1 month')::date as mes_churn_contabil,
       case when coalesce(p.previsao_manual_mes, p.previsao_sugerida) is not null
            then coalesce(p.previsao_manual_mes, p.previsao_sugerida) + (least(coalesce(p.dia, 1), 28) - 1) end as prazo_bloqueio,
       p.id_cliente, p.observacao, p.bloqueio_antecipado_em, p.confirmado_em, p.confirmacao_obs
  from prev p
 where p.fase is not null;

-- ── Funções (SECURITY DEFINER com checagem de perfil) ───────────────────────
-- Salva a previsão, o ID, a observação e o bloqueio antecipado. previsao nula = usar a sugestão da regra.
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
    if p_previsao_mes < date_trunc('month', public.hoje())::date then raise exception 'A previsão de churn não pode ser de um mês que já passou.'; end if;
  end if;
  insert into public.churn_casos (cnpj, previsao_mes, id_cliente, observacao, bloqueio_antecipado_em)
  values (p_cnpj, p_previsao_mes, nullif(trim(p_id_cliente), ''), nullif(trim(p_observacao), ''), p_bloqueio_em)
  on conflict (cnpj) do update
     set previsao_mes = excluded.previsao_mes, id_cliente = excluded.id_cliente,
         observacao = excluded.observacao, bloqueio_antecipado_em = excluded.bloqueio_antecipado_em;
end $$;

-- Confirmação MANUAL do churn: avaliada caso a caso, com justificativa.
create or replace function public.confirmar_churn(p_cnpj text, p_obs text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.has_role('admin', 'analista') then
    raise exception 'Somente o Financeiro confirma o churn.' using errcode = '42501';
  end if;
  if length(trim(coalesce(p_obs, ''))) < 5 then raise exception 'Descreva por que o churn está sendo confirmado (mín. 5 caracteres).'; end if;
  if not exists (select 1 from public.clientes where cnpj = p_cnpj) then raise exception 'Cliente não encontrado.'; end if;
  insert into public.churn_casos (cnpj, confirmado_em, confirmado_por, confirmacao_obs)
  values (p_cnpj, now(), auth.uid(), trim(p_obs))
  on conflict (cnpj) do update set confirmado_em = now(), confirmado_por = auth.uid(), confirmacao_obs = trim(p_obs);
end $$;

-- Desfaz a confirmação (reversão de churn / reativação).
create or replace function public.desfazer_churn(p_cnpj text, p_motivo text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.has_role('admin', 'analista') then
    raise exception 'Somente o Financeiro desfaz a confirmação de churn.' using errcode = '42501';
  end if;
  if length(trim(coalesce(p_motivo, ''))) < 5 then raise exception 'Informe o motivo (mín. 5 caracteres).'; end if;
  update public.churn_casos
     set confirmado_em = null, confirmado_por = null, confirmacao_obs = 'Confirmação desfeita: ' || trim(p_motivo)
   where cnpj = p_cnpj and confirmado_em is not null;
  if not found then raise exception 'Este cliente não tem churn confirmado.'; end if;
end $$;

-- Registra o relatório semanal exatamente como foi enviado.
create or replace function public.registrar_relatorio_churn(p_texto text) returns bigint
language plpgsql security definer set search_path = public as $$
declare v_id bigint;
begin
  if not public.has_role('admin', 'analista', 'cx') then
    raise exception 'Sem permissão.' using errcode = '42501';
  end if;
  insert into public.churn_relatorios (texto) values (p_texto) returning id into v_id;
  return v_id;
end $$;

revoke all on all tables    in schema public from anon;
revoke all on all functions in schema public from anon;
revoke all on all functions in schema public from public;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage, select on all sequences in schema public to authenticated;
grant execute on all functions in schema public to authenticated;
revoke execute on function public._renovacao_set_etapa(text, date, text, boolean, text) from authenticated;
