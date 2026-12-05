-- ProFin — atualização 0037 (análise de faturamento: motivo em lista suspensa). Para bancos que JÁ rodaram 0036. Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0037 — Análise de faturamento: MOTIVO (lista suspensa) além da observação.
-- Cada cliente da análise recebe o motivo do que impactou a diferença, conforme a relevância do valor (a partir de jun/25, formato analítico).
-- A lista de motivos é editável (tabela analise_faturamento_motivos) e já traz as premissas de cada um:
--   Novos ganhos · SETUP · Expansão - Aditivo · Expansão - Orgânica · Aviso prévio e Multas · Contrato Anual · Retração - Orgânica ·
--   Churn · Downsell · Ajuste de faturamento · Isenção ou Desconto - Retenção.
-- O motivo é opcional; a observação continua existindo.
-- A análise passa a contar SOMENTE faturamento com contrato (nota sem nº do contrato de venda fica de fora: cotas de evento, avulsos etc.).

create table if not exists public.analise_faturamento_motivos (
  motivo     text primary key,
  descricao  text,
  ordem      int not null default 0,
  ativo      boolean not null default true,
  created_at timestamptz not null default now()
);
alter table public.analise_faturamento_motivos enable row level security;
drop policy if exists analise_fat_motivos_select on public.analise_faturamento_motivos;
create policy analise_fat_motivos_select on public.analise_faturamento_motivos for select to authenticated using ((select public.is_member()));
drop policy if exists analise_fat_motivos_write on public.analise_faturamento_motivos;
create policy analise_fat_motivos_write on public.analise_faturamento_motivos for all to authenticated using ((select public.has_role('admin'))) with check ((select public.has_role('admin')));

insert into public.analise_faturamento_motivos (motivo, descricao, ordem) values
  ('Novos ganhos', '1ª mensalidade de novo contrato; casos em que implantação e 1ª mensalidade são faturadas na mesma competência; reativação contratual.', 1),
  ('SETUP', 'Apenas implantação, proveniente de novos ganhos ou upsell/cross sell.', 2),
  ('Expansão - Aditivo', null, 3),
  ('Expansão - Orgânica', 'Aumento da base sem envolvimento direto da área de receita: o cliente adicionou mais placas OU houve atualização dos valores por índice financeiro (renovação anual).', 4),
  ('Aviso prévio e Multas', null, 5),
  ('Contrato Anual', null, 6),
  ('Retração - Orgânica', 'Diminuição da base por solicitação de cancelamento ou downsell (retração de módulo ou kit): o cliente reduziu placas.', 7),
  ('Churn', null, 8),
  ('Downsell', null, 9),
  ('Ajuste de faturamento', 'Hotmart; faturamento antecipado a pedido do cliente (aumenta o MRR de uma competência e diminui em outra); faturamento duplo por falta de retorno com pré-nota na competência devida; cliente que pede divisão do faturamento em mais de um contrato (novo contrato sem aumento de MRR); faturamentos extras (ex.: aferidores retroativos).', 10),
  ('Isenção ou Desconto - Retenção', null, 11)
on conflict (motivo) do nothing;

alter table public.analise_faturamento_conferencia add column if not exists motivo text;

drop function if exists public.fn_analise_faturamento(date);
create or replace function public.fn_analise_faturamento(p_competencia date default public.hoje())
returns table (cnpj text, cliente text, mes_2 numeric, mes_1 numeric, mes_0 numeric, variacao numeric, critica text,
               conferido boolean, observacao text, conferido_em timestamptz, conferido_por uuid, motivo text)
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
       and nullif(trim(coalesce(t.numero_contrato, '')), '') is not null      -- só faturamento COM contrato
     group by t.cnpj
  )
  select f.cnpj, coalesce(c.nome_fantasia, c.razao_social, f.cnpj), f.v2, f.v1, f.v0,
         case when f.v1 <> 0 then round((f.v0 - f.v1) / f.v1, 6) end,
         public.fn_critica_faturamento(f.v2, f.v1, f.v0, public.param('analise_fat_queda_pct'), public.param('analise_fat_alta_pct')),
         coalesce(cf.conferido, false), cf.observacao, cf.conferido_em, cf.conferido_por, cf.motivo
    from f
    left join public.clientes c on c.cnpj = f.cnpj
    left join public.analise_faturamento_conferencia cf on cf.competencia = (select m0 from p) and cf.cnpj = f.cnpj
   where f.v2 <> 0 or f.v1 <> 0 or f.v0 <> 0
   order by 2
$$;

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
    'por_motivo', coalesce((select jsonb_object_agg(motivo, qtd) from (select motivo, count(*)::int as qtd from a where motivo is not null group by motivo) m), '{}'::jsonb),
    'por_critica', coalesce((select jsonb_object_agg(critica, jsonb_build_object('qtd', qtd, 'conferidas', conf))
                               from (select critica, count(*)::int as qtd, (count(*) filter (where conferido))::int as conf from a where critica is not null group by critica) x), '{}'::jsonb)
  )
$$;

-- Conferência com motivo (a assinatura antiga de 4 parâmetros é substituída)
drop function if exists public.conferir_analise_faturamento(date, text, boolean, text);
create or replace function public.conferir_analise_faturamento(p_competencia date, p_cnpj text, p_conferido boolean, p_observacao text default null, p_motivo text default null) returns void
language plpgsql security definer set search_path = public as $$
declare v_comp date := date_trunc('month', p_competencia)::date; v_motivo text := nullif(trim(coalesce(p_motivo, '')), '');
begin
  if not public.has_role('admin', 'analista') then
    raise exception 'Sem permissão para conferir a análise de faturamento.' using errcode = '42501';
  end if;
  if v_motivo is not null and not exists (select 1 from public.analise_faturamento_motivos m where m.motivo = v_motivo and m.ativo) then
    raise exception 'Motivo inválido: %', v_motivo;
  end if;
  insert into public.analise_faturamento_conferencia (competencia, cnpj, conferido, observacao, motivo, conferido_por, conferido_em)
  values (v_comp, p_cnpj, p_conferido, nullif(trim(coalesce(p_observacao, '')), ''), v_motivo, case when p_conferido then auth.uid() end, case when p_conferido then now() end)
  on conflict (competencia, cnpj) do update
     set conferido = excluded.conferido, observacao = excluded.observacao, motivo = excluded.motivo,
         conferido_por = case when excluded.conferido then coalesce(analise_faturamento_conferencia.conferido_por, excluded.conferido_por) end,
         conferido_em  = case when excluded.conferido then coalesce(analise_faturamento_conferencia.conferido_em, excluded.conferido_em) end;
end $$;

revoke all on all tables    in schema public from anon;
revoke all on all functions in schema public from anon;
revoke all on all functions in schema public from public;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage, select on all sequences in schema public to authenticated;
grant execute on all functions in schema public to authenticated;
revoke execute on function public._renovacao_set_etapa(text, date, text, boolean, text) from authenticated;
