-- ProFin — atualização 0158 (Resolver o mês do faturamento: fila de contratos e de unidades novas, desconto sempre revisado). Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0158 — Resolver o mês do faturamento: uma fila de contratos (no lugar do checklist por contrato) e uma fila de unidades/empresas novas, com desconto sempre revisado.
--   • parâmetro fat_resolver_todos (Configurações): 1 = a fila traz TODOS os contratos do mês (conferência completa); 0 = só os que precisam de atenção
--     (valor, faixa ou serviço mudou, valor manual pendente, suspenso sem validação, nunca faturou, alerta de vínculo e todo contrato com desconto em vigor);
--   • fn_fat_resolver_fila(mês): a fila, com os motivos de cada contrato e se já foi resolvido (conferido; e, com desconto, desconto revisado no mês);
--   • fat_resolver_contrato(mês, contrato, desconto_revisado, nota): dá o contrato como resolvido (conferido). Contrato com desconto em vigor só resolve com o desconto revisado
--     (a revisão vale para aquele mês e é pedida de novo a cada mês); valor manual pendente impede resolver;
--   • fn_fat_unidades_a_validar(mês) e fat_unidade_dispensar/retomar: unidade do Opslog nova ou sem contrato ativo único (e empresa nova) para validar o vínculo com o contrato,
--     ou dispensar (uso interno, teste, não fatura…). Depois de fechado o mês, nada disso muda (gatilho de fechamento).
-- Pode ser rodado de novo sem erro.

insert into public.parametros (chave, valor, descricao, grupo, vigente_desde) values
  ('fat_resolver_todos', 1, 'Resolver o mês do faturamento: 1 = percorrer TODOS os contratos (conferência completa); 0 = só os que precisam de atenção (mudança, vínculo, desconto…)', 'faturamento', date '2000-01-01')
on conflict do nothing;

-- revisão do desconto (uma por contrato e mês)
create table if not exists public.fat_desconto_revisao (
  competencia date not null,
  contrato    text not null,
  nota        text,
  por         uuid default auth.uid(),
  por_nome    text,
  em          timestamptz not null default now(),
  primary key (competencia, contrato)
);
alter table public.fat_desconto_revisao enable row level security;
drop policy if exists fat_desconto_revisao_select on public.fat_desconto_revisao;
create policy fat_desconto_revisao_select on public.fat_desconto_revisao for select to authenticated using ((select public.is_member()));
grant select on public.fat_desconto_revisao to authenticated;
drop trigger if exists trg_trava_fechamento on public.fat_desconto_revisao;
create trigger trg_trava_fechamento before insert or update or delete on public.fat_desconto_revisao for each row execute function public.fat_trava_competencia_trg();

-- unidades dispensadas da validação (não precisam de contrato)
create table if not exists public.fat_unidades_dispensadas (
  cod_empresa int not null,
  cod_unidade int not null,
  motivo      text not null check (motivo in ('Uso interno', 'Teste', 'Não fatura', 'Outro')),
  em          timestamptz not null default now(),
  por         uuid default auth.uid(),
  primary key (cod_empresa, cod_unidade)
);
alter table public.fat_unidades_dispensadas enable row level security;
drop policy if exists fat_unidades_dispensadas_select on public.fat_unidades_dispensadas;
create policy fat_unidades_dispensadas_select on public.fat_unidades_dispensadas for select to authenticated using ((select public.is_member()));
grant select on public.fat_unidades_dispensadas to authenticated;

create or replace function public.fat_unidade_dispensar(p_cod_empresa int, p_cod_unidade int, p_motivo text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para dispensar a unidade.' using errcode = '42501'; end if;
  if p_motivo is null or p_motivo not in ('Uso interno', 'Teste', 'Não fatura', 'Outro') then raise exception 'Escolha o motivo: Uso interno, Teste, Não fatura ou Outro.'; end if;
  insert into public.fat_unidades_dispensadas (cod_empresa, cod_unidade, motivo) values (p_cod_empresa, p_cod_unidade, p_motivo)
  on conflict (cod_empresa, cod_unidade) do update set motivo = excluded.motivo, em = now(), por = auth.uid();
end $$;

create or replace function public.fat_unidade_retomar(p_cod_empresa int, p_cod_unidade int) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para retomar a unidade.' using errcode = '42501'; end if;
  delete from public.fat_unidades_dispensadas where cod_empresa = p_cod_empresa and cod_unidade = p_cod_unidade;
end $$;

-- fila de unidades e empresas a validar no mês
create or replace function public.fn_fat_unidades_a_validar(p_competencia date)
returns table (cod_empresa int, cod_unidade int, empresa text, unidade text, usada_para text, placas int, nova boolean, empresa_nova boolean, situacao text, contratos text[], sugestao text, sugestao_motivo text)
language sql stable as $$
  select u.cod_empresa, u.cod_unidade, u.empresa, u.unidade, u.usada_para, u.placas, u.nova,
         (not exists (select 1 from public.fat_itens i where i.cod_empresa = u.cod_empresa) and not exists (select 1 from public.fat_empresa_omie o where o.cod_empresa = u.cod_empresa)) as empresa_nova,
         u.situacao, u.contratos, u.sugestao, u.sugestao_motivo
    from public.fn_fat_unidades_contrato(p_competencia) u
   where (u.nova or u.situacao <> 'ok')
     and not exists (select 1 from public.fat_unidades_dispensadas d where d.cod_empresa = u.cod_empresa and d.cod_unidade = u.cod_unidade)
   order by (coalesce(u.usada_para, '') = 'OPERACIONAL' and coalesce(u.placas, 0) > 0) desc, u.empresa, u.unidade
$$;

-- fila de contratos do mês
create or replace function public.fn_fat_resolver_fila(p_competencia date)
returns table (contrato text, cliente text, etapa text, valor_novo numeric, valor_anterior numeric, valor_omie numeric, motivos text[], desconto boolean, desconto_revisado boolean, conferido boolean, resolvido boolean)
language sql stable as $$
  with comp as (select date_trunc('month', p_competencia)::date as c),
  v as (select x.* from public.vw_fat_contratos x, comp where x.competencia = comp.c),
  vin as (select y.* from public.fn_fat_vinculos(p_competencia) y),
  susp as (select s.contrato from public.fn_fat_suspensos(p_competencia) s where not s.validado),
  nun as (select n.contrato from public.fn_fat_contratos_nunca_faturaram(p_competencia) n where n.respondido_em is null),
  b as (
    select v.contrato, v.cliente, v.etapa, v.valor_novo, v.valor_anterior, v.valor_omie, v.conferido,
           (public.fat_concessao_em_vigor(p_competencia, v.contrato) or coalesce(vin.desconto_itens_pct, 0) > 0) as desconto,
           exists (select 1 from public.fat_desconto_revisao r, comp where r.competencia = comp.c and r.contrato = v.contrato) as desc_rev,
           array_remove(array[
             case when v.qtd_valor > 0 then 'Valor mudou em relação ao mês anterior' end,
             case when v.qtd_faixa > 0 then 'Faixa ou placas mudaram' end,
             case when v.qtd_novos > 0 or v.qtd_removidos > 0 then 'Serviço novo ou removido' end,
             case when v.pendentes_manuais > 0 then 'Valor manual pendente' end,
             case when exists (select 1 from susp where susp.contrato = v.contrato) then 'Suspenso sem validação' end,
             case when exists (select 1 from nun where nun.contrato = v.contrato) then 'Nunca faturou: confirmar' end,
             case when cardinality(coalesce((select array_agg(a) from unnest(vin.alertas) a where not coalesce(vin.revisados ? a, false)), '{}'::text[])) > 0 then 'Alerta de vínculo com outro módulo' end
           ], null) as mot
      from v left join vin on vin.contrato = v.contrato)
  select b.contrato, b.cliente, b.etapa, b.valor_novo, b.valor_anterior, b.valor_omie,
         case when b.desconto then array_append(b.mot, 'Desconto em vigor: revisar') else b.mot end,
         b.desconto, b.desc_rev, b.conferido, (b.conferido and (not b.desconto or b.desc_rev))
    from b
   where public.param('fat_resolver_todos') = 1 or cardinality(b.mot) > 0 or b.desconto
   order by b.contrato
$$;

-- resolve o contrato do mês (conferido); com desconto em vigor exige o desconto revisado
create or replace function public.fat_resolver_contrato(p_competencia date, p_contrato text, p_desconto_revisado boolean default false, p_nota text default null) returns void
language plpgsql security definer set search_path = public as $$
declare v_comp date := date_trunc('month', p_competencia)::date; v_nome text; v_desc boolean; v_pend int;
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para resolver o contrato do faturamento.' using errcode = '42501'; end if;
  select coalesce(sum(pendentes_manuais), 0)::int into v_pend from public.vw_fat_contratos x where x.competencia = v_comp and x.contrato = p_contrato;
  if v_pend > 0 then raise exception 'O contrato % tem valor manual pendente: informe o valor antes de resolver.', p_contrato; end if;
  select (public.fat_concessao_em_vigor(v_comp, p_contrato) or coalesce((select max(y.desconto_itens_pct) from public.fn_fat_vinculos(v_comp) y where y.contrato = p_contrato), 0) > 0) into v_desc;
  if v_desc and not coalesce(p_desconto_revisado, false) and not exists (select 1 from public.fat_desconto_revisao r where r.competencia = v_comp and r.contrato = p_contrato) then
    raise exception 'O contrato % tem desconto em vigor: confirme a revisão do desconto para resolver.', p_contrato;
  end if;
  select coalesce(nome, email) into v_nome from public.profiles where id = auth.uid();
  if v_desc then
    insert into public.fat_desconto_revisao (competencia, contrato, nota, por, por_nome) values (v_comp, p_contrato, nullif(trim(coalesce(p_nota, '')), ''), auth.uid(), v_nome)
    on conflict (competencia, contrato) do update set nota = coalesce(excluded.nota, public.fat_desconto_revisao.nota), por = excluded.por, por_nome = excluded.por_nome, em = now();
  end if;
  perform public.fat_andamento_definir(v_comp, p_contrato, 'conferido', true, nullif(trim(coalesce(p_nota, '')), ''));
end $$;

grant execute on function public.fat_unidade_dispensar(int, int, text), public.fat_unidade_retomar(int, int), public.fn_fat_unidades_a_validar(date), public.fn_fat_resolver_fila(date), public.fat_resolver_contrato(date, text, boolean, text) to authenticated;

notify pgrst, 'reload schema';
select public.registrar_versao(158, 'resolver_o_mes_do_faturamento');
