-- ProFin — atualização 0032 (análise de faturamento mensal, todo dia 20). Para bancos que JÁ rodaram 0031. Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0032 — Análise de faturamento mensal (todo dia 20), gerada pelo sistema.
--
-- Substitui a planilha "ANÁLISE DE FATURAMENTO": para cada cliente compara o faturamento de M-2, M-1 e M (o mês analisado, até o dia de corte,
-- por padrão o dia 20) e aponta a CRÍTICA que precisa ser conferida. O faturamento vem das notas (títulos do Contas a Receber) pela data de EMISSÃO:
-- conferido contra a planilha de set/26, bate em 99% dos clientes (os poucos que diferem são ajustes da planilha, que usa o relatório por serviço).
--
-- Regras da crítica (as mesmas da planilha; D = M-2, E = M-1, F = M, G = variação de F sobre E):
--   novo                       D=0, E=0, F>0
--   nao_faturou_mes_passado    D>0, E=0, F>0
--   dois_meses_sem_faturar     D>0, E=0, F=0
--   sem_faturamento_mes_atual  E>0 e F=0
--   queda                      E>0, F>0 e queda maior que 20% (parâmetro analise_fat_queda_pct)
--   alta                       E>0, F>0 e alta maior que 30% (parâmetro analise_fat_alta_pct)
--   sem_condicao               E>0, F>0 sem D e variação dentro do limite (cai na regra "sem condição" da planilha)
--   (nenhuma)                  demais casos: sem crítica
-- O mês analisado entra só até o dia de corte (parâmetro analise_faturamento_dia, padrão 20), como na análise feita no dia 20.
-- "Conferido" e "Observação" ficam registrados por competência e cliente. A partir do dia 20 o sistema avisa até todas as críticas serem conferidas.

insert into public.parametros (chave, valor, descricao, grupo, vigente_desde) values
  ('analise_faturamento_dia', 20,   'Análise de faturamento: dia do mês em que a análise é feita (o faturamento do mês analisado entra até este dia)', 'faturamento', date '2000-01-01'),
  ('analise_fat_queda_pct',   0.20, 'Análise de faturamento: queda sobre o mês anterior que gera crítica (fração: 0,20 = 20%)', 'faturamento', date '2000-01-01'),
  ('analise_fat_alta_pct',    0.30, 'Análise de faturamento: alta sobre o mês anterior que gera crítica (fração: 0,30 = 30%)', 'faturamento', date '2000-01-01')
on conflict do nothing;

create table if not exists public.analise_faturamento_conferencia (
  competencia   date not null check (competencia = date_trunc('month', competencia)::date),
  cnpj          text not null,
  conferido     boolean not null default false,
  observacao    text,
  conferido_por uuid references public.profiles (id),
  conferido_em  timestamptz,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  updated_by    uuid,
  primary key (competencia, cnpj)
);

alter table public.analise_faturamento_conferencia enable row level security;
drop policy if exists analise_fat_conf_select on public.analise_faturamento_conferencia;
create policy analise_fat_conf_select on public.analise_faturamento_conferencia for select to authenticated using ((select public.is_member()));
drop policy if exists analise_fat_conf_insert on public.analise_faturamento_conferencia;
create policy analise_fat_conf_insert on public.analise_faturamento_conferencia for insert to authenticated with check ((select public.has_role('admin', 'analista')));
drop policy if exists analise_fat_conf_update on public.analise_faturamento_conferencia;
create policy analise_fat_conf_update on public.analise_faturamento_conferencia for update to authenticated using ((select public.has_role('admin', 'analista'))) with check ((select public.has_role('admin', 'analista')));
drop policy if exists analise_fat_conf_delete on public.analise_faturamento_conferencia;
create policy analise_fat_conf_delete on public.analise_faturamento_conferencia for delete to authenticated using ((select public.has_role('admin', 'analista')));

drop trigger if exists trg_analise_fat_conf_upd on public.analise_faturamento_conferencia;
create trigger trg_analise_fat_conf_upd before insert or update on public.analise_faturamento_conferencia for each row execute function public.set_updated();
drop trigger if exists trg_audit_analise_fat_conf on public.analise_faturamento_conferencia;
create trigger trg_audit_analise_fat_conf after insert or update or delete on public.analise_faturamento_conferencia for each row execute function public.audit_trigger('cnpj');

-- A crítica de um cliente a partir do faturamento de M-2 (d), M-1 (e) e M (f).
create or replace function public.fn_critica_faturamento(d numeric, e numeric, f numeric, queda numeric default 0.20, alta numeric default 0.30) returns text
language sql immutable as $$
  select case
    when d = 0 and e = 0 and f > 0 then 'novo'
    when d > 0 and e = 0 and f > 0 then 'nao_faturou_mes_passado'
    when d = 0 and e = 0 and f = 0 then null
    when d > 0 and e = 0 and f = 0 then 'dois_meses_sem_faturar'
    when d > 0 and e > 0 and f = 0 then 'sem_faturamento_mes_atual'
    when d = 0 and e > 0 and f = 0 then 'sem_faturamento_mes_atual'
    when e > 0 and f > 0 and (f - e) / e < -queda then 'queda'
    when e > 0 and f > 0 and (f - e) / e > alta then 'alta'
    when e > 0 and f > 0 and f = e then null
    when d > 0 and e > 0 and f > 0 and (f - e) / e > -queda then null
    else 'sem_condicao' end
$$;

-- A análise do mês: uma linha por cliente com faturamento em M-2, M-1 ou M.
create or replace function public.fn_analise_faturamento(p_competencia date default public.hoje())
returns table (cnpj text, cliente text, mes_2 numeric, mes_1 numeric, mes_0 numeric, variacao numeric, critica text,
               conferido boolean, observacao text, conferido_em timestamptz, conferido_por uuid)
language sql stable as $$
  with p as (
    select date_trunc('month', p_competencia)::date                                         as m0,
           (date_trunc('month', p_competencia) - interval '1 month')::date                  as m1,
           (date_trunc('month', p_competencia) - interval '2 months')::date                 as m2,
           least(date_trunc('month', p_competencia)::date + (public.param('analise_faturamento_dia')::int - 1),
                 (date_trunc('month', p_competencia) + interval '1 month')::date - 1)       as corte
  ), f as (
    select t.cnpj,
           coalesce(sum(t.valor_conta) filter (where t.emissao >= p.m2 and t.emissao < p.m1), 0) as v2,
           coalesce(sum(t.valor_conta) filter (where t.emissao >= p.m1 and t.emissao < p.m0), 0) as v1,
           coalesce(sum(t.valor_conta) filter (where t.emissao >= p.m0 and t.emissao <= p.corte), 0) as v0
      from public.titulos t, p
     where t.emissao >= p.m2 and t.emissao <= p.corte
       and lower(t.situacao) not like '%cancelad%'
       and public.fn_categoria_operacional(t.categoria)
     group by t.cnpj
  )
  select f.cnpj, coalesce(c.nome_fantasia, c.razao_social, f.cnpj), f.v2, f.v1, f.v0,
         case when f.v1 <> 0 then round((f.v0 - f.v1) / f.v1, 6) end,
         public.fn_critica_faturamento(f.v2, f.v1, f.v0, public.param('analise_fat_queda_pct'), public.param('analise_fat_alta_pct')),
         coalesce(cf.conferido, false), cf.observacao, cf.conferido_em, cf.conferido_por
    from f
    left join public.clientes c on c.cnpj = f.cnpj
    left join public.analise_faturamento_conferencia cf on cf.competencia = (select m0 from p) and cf.cnpj = f.cnpj
   where f.v2 <> 0 or f.v1 <> 0 or f.v0 <> 0
   order by 2
$$;

-- Resumo da análise: críticas a fazer x conferidas, por tipo, e o faturamento total.
create or replace function public.fn_analise_faturamento_resumo(p_competencia date default public.hoje()) returns jsonb
language sql stable as $$
  with a as (select * from public.fn_analise_faturamento(p_competencia))
  select jsonb_build_object(
    'competencia', date_trunc('month', p_competencia)::date,
    'corte', least(date_trunc('month', p_competencia)::date + (public.param('analise_faturamento_dia')::int - 1), (date_trunc('month', p_competencia) + interval '1 month')::date - 1),
    'clientes', (select count(*)::int from a),
    'criticas', (select count(*)::int from a where critica is not null),
    'conferidas', (select count(*)::int from a where critica is not null and conferido),
    'pct_conferidas', (select case when count(*) filter (where critica is not null) > 0
                                   then round((count(*) filter (where critica is not null and conferido))::numeric / (count(*) filter (where critica is not null)), 4) end from a),
    'fat_mes_2', (select coalesce(round(sum(mes_2), 2), 0) from a),
    'fat_mes_1', (select coalesce(round(sum(mes_1), 2), 0) from a),
    'fat_mes_0', (select coalesce(round(sum(mes_0), 2), 0) from a),
    'variacao_total', (select case when sum(mes_1) <> 0 then round((sum(mes_0) - sum(mes_1)) / sum(mes_1), 6) end from a),
    'por_critica', coalesce((select jsonb_object_agg(critica, jsonb_build_object('qtd', qtd, 'conferidas', conf))
                               from (select critica, count(*)::int as qtd, (count(*) filter (where conferido))::int as conf from a where critica is not null group by critica) x), '{}'::jsonb)
  )
$$;

-- Marca (ou desmarca) uma crítica como conferida, com observação.
create or replace function public.conferir_analise_faturamento(p_competencia date, p_cnpj text, p_conferido boolean, p_observacao text default null) returns void
language plpgsql security definer set search_path = public as $$
declare v_comp date := date_trunc('month', p_competencia)::date;
begin
  if not public.has_role('admin', 'analista') then
    raise exception 'Sem permissão para conferir a análise de faturamento.' using errcode = '42501';
  end if;
  insert into public.analise_faturamento_conferencia (competencia, cnpj, conferido, observacao, conferido_por, conferido_em)
  values (v_comp, p_cnpj, p_conferido, nullif(trim(coalesce(p_observacao, '')), ''), case when p_conferido then auth.uid() end, case when p_conferido then now() end)
  on conflict (competencia, cnpj) do update
     set conferido = excluded.conferido, observacao = excluded.observacao,
         conferido_por = case when excluded.conferido then coalesce(analise_faturamento_conferencia.conferido_por, excluded.conferido_por) end,
         conferido_em  = case when excluded.conferido then coalesce(analise_faturamento_conferencia.conferido_em, excluded.conferido_em) end;
end $$;

-- Aviso do dia da análise: aguardando (antes do dia 20), hoje, atrasada (passou do dia 20 com críticas sem conferir) ou concluída.
create or replace function public.fn_analise_faturamento_alerta() returns jsonb
language plpgsql stable as $$
declare
  v_comp date := date_trunc('month', public.hoje())::date;
  v_dia  date := least(v_comp + (public.param('analise_faturamento_dia')::int - 1), (v_comp + interval '1 month')::date - 1);
  r jsonb; v_cr int; v_conf int; v_status text;
begin
  if public.hoje() < v_dia then
    return jsonb_build_object('competencia', v_comp, 'data_analise', v_dia, 'status', 'aguardando', 'dias', v_dia - public.hoje(), 'criticas', 0, 'pendentes', 0);
  end if;
  r := public.fn_analise_faturamento_resumo(v_comp);
  v_cr := (r ->> 'criticas')::int; v_conf := (r ->> 'conferidas')::int;
  v_status := case when v_cr - v_conf <= 0 then 'concluida' when public.hoje() = v_dia then 'hoje' else 'atrasada' end;
  return jsonb_build_object('competencia', v_comp, 'data_analise', v_dia, 'status', v_status, 'dias', public.hoje() - v_dia,
                            'criticas', v_cr, 'conferidas', v_conf, 'pendentes', v_cr - v_conf);
end $$;

revoke all on all tables    in schema public from anon;
revoke all on all functions in schema public from anon;
revoke all on all functions in schema public from public;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage, select on all sequences in schema public to authenticated;
grant execute on all functions in schema public to authenticated;
revoke execute on function public._renovacao_set_etapa(text, date, text, boolean, text) from authenticated;
