-- ProFin — atualização 0114 (medições: extrato de valores junto da medição de placas). Para bancos que JÁ rodaram 0113. Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0114 — Medições: extrato de valores junto da medição de placas.
-- Algumas empresas (como a Fenix) recebem, junto da lista de placas, o EXTRATO do que será faturado: uma linha por unidade e serviço, com o valor, a quantidade de kits, a quantidade de placas e o total,
-- e o total por serviço. Os valores vêm do cálculo de faturamento do mês (nada é digitado), então o extrato só existe depois de calcular o mês.
--   • fn_medicao_extrato(competência, empresas)  linhas do extrato: unidade, serviço, valor, qtd kit, qtd placas, total (só o que cobra; item somado a outro entra uma vez, no item de referência);
--   • medicao_cliente.incluir_extrato  guarda, por empresa, se o extrato sai junto da medição;
--   • fn_medicao_empresas e medicao_definir passam a trazer e a guardar essa opção.
-- Pode ser rodado de novo sem erro.

alter table public.medicao_cliente add column if not exists incluir_extrato boolean not null default false;

-- Valor = preço unitário (por placa ou por kit) quando o serviço cobra por placa ou por kit; nos demais modos (valor fixo, faixa, colaborador) é o próprio total.
create or replace function public.fn_medicao_extrato(p_competencia date, p_empresas text[]) returns table (
  unidade text, servico text, modo text, valor numeric, qtd_kit numeric, qtd_placas numeric, total numeric)
language sql stable as $$
  with c as (select date_trunc('month', p_competencia)::date as comp),
  nomes as (select lower(trim(x)) as n from unnest(coalesce(p_empresas, '{}'::text[])) x),
  cods as (select distinct u.cod_empresa from public.fat_uso u where u.competencia = (select comp from c) and lower(trim(u.empresa)) in (select n from nomes)),
  l as (
    select coalesce(nullif(trim(v.unidade), ''), '(contrato)') as unidade, coalesce(v.produto, v.codigo_produto, '(sem nome)') as servico, v.modo,
           coalesce(v.placas, 0) as placas, coalesce(v.valor_final, 0) as total, i.kit_qtd, i.placa_fixo, i.kit_valor
      from public.vw_fat_linhas v join public.fat_itens i on i.id = v.item_id
     where v.competencia = (select comp from c) and v.cobra
       and (lower(trim(v.empresa)) in (select n from nomes) or v.cod_empresa in (select cod_empresa from cods))
       and (v.ref_item_id is null or v.ref_item_id = v.item_id))
  select l.unidade, l.servico, l.modo,
         case when l.modo = 'PLACA-FIXO' then (case when sum(l.placas) > 0 then round(sum(l.total) / sum(l.placas), 2) else coalesce(max(l.placa_fixo), 0) end)
              when l.modo = 'POR KIT' then (case when sum(coalesce(l.kit_qtd, 0)) > 0 then round(sum(l.total) / sum(l.kit_qtd), 2) else coalesce(max(l.kit_valor), 0) end)
              else round(sum(l.total), 2) end,
         case when l.modo = 'POR KIT' then sum(coalesce(l.kit_qtd, 0)) end,
         sum(l.placas), round(sum(l.total), 2)
    from l group by l.unidade, l.servico, l.modo
   order by l.unidade, l.servico, l.modo
$$;

-- passam a trazer/guardar incluir_extrato (muda a lista de colunas, então as funções são recriadas)
drop function if exists public.fn_medicao_empresas(date);
create function public.fn_medicao_empresas(p_competencia date) returns table (
  empresa text, unidades int, placas int, operacionais int, consolidado_placas int, apelido text, aba_por_unidade boolean, somente_operacional boolean, incluir_extrato boolean)
language sql stable as $$
  with c as (select date_trunc('month', p_competencia)::date as comp),
  p as (
    select x.empresa, count(distinct x.unidade)::int as unidades, count(*)::int as placas,
           (count(*) filter (where upper(coalesce(x.usada_para, '')) = 'OPERACIONAL'))::int as operacionais
      from public.fat_placas x where x.competencia = (select comp from c) group by x.empresa),
  u as (
    select lower(trim(f.empresa)) as e, sum(f.placas)::int as placas
      from public.fat_uso f where f.competencia = (select comp from c) group by lower(trim(f.empresa)))
  select p.empresa, p.unidades, p.placas, p.operacionais, u.placas, m.apelido, coalesce(m.aba_por_unidade, false), coalesce(m.somente_operacional, false), coalesce(m.incluir_extrato, false)
    from p left join u on u.e = lower(trim(p.empresa)) left join public.medicao_cliente m on m.empresa = p.empresa
   order by p.empresa
$$;

drop function if exists public.medicao_definir(text, text, boolean, boolean);
create or replace function public.medicao_definir(p_empresa text, p_apelido text, p_aba_por_unidade boolean, p_somente_operacional boolean, p_incluir_extrato boolean default false) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para configurar as medições.' using errcode = '42501'; end if;
  if nullif(trim(coalesce(p_empresa, '')), '') is null then raise exception 'Informe a empresa.'; end if;
  insert into public.medicao_cliente (empresa, apelido, aba_por_unidade, somente_operacional, incluir_extrato, atualizado_em)
  values (trim(p_empresa), nullif(trim(coalesce(p_apelido, '')), ''), coalesce(p_aba_por_unidade, false), coalesce(p_somente_operacional, false), coalesce(p_incluir_extrato, false), now())
  on conflict (empresa) do update set apelido = excluded.apelido, aba_por_unidade = excluded.aba_por_unidade, somente_operacional = excluded.somente_operacional,
                                      incluir_extrato = excluded.incluir_extrato, atualizado_em = now();
end $$;

notify pgrst, 'reload schema';
