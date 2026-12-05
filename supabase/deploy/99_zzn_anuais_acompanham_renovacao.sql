-- ProFin — atualização 0166 (contratos anuais acompanham a renovação: anuidade e valor da placa adicional reajustados, e o cadastro do contrato). Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0166 — Contratos anuais acompanham a renovação e o cadastro do contrato.
-- Antes, a anuidade e o valor da placa adicional dos contratos anuais eram copiados uma vez e nunca mais mudavam: a renovação (reajuste pelo índice) reajustava o contrato no
-- Omie e no pipeline, mas a anuidade da aba Contratos anuais continuava no valor antigo.
--   • Ao concluir “atualização de valores no Omie” (o valor novo da renovação fica congelado no ciclo), a anuidade do contrato anual passa a ser o valor novo e a competência da
--     renovação fica registrada (valor_renovacao_em). Se o valor mudou, o valor da placa adicional ganha uma nova vigência (a partir do mês seguinte ao fim da vigência renovada)
--     reajustado pela mesma proporção do contrato; a franquia continua a mesma. Vigência que já existe no mês (ou depois) não é tocada.
--   • Reabrir a etapa desfaz: a anuidade volta ao valor antigo do ciclo e a vigência criada pela renovação sai.
--   • Só vale o ciclo mais recente do contrato (renovação antiga não sobrescreve valor novo) e só ciclos dos últimos 12 meses (renovação de anos atrás não mexe no valor de hoje).
--   • A planilha de anuais não sobrescreve mais o valor renovado (o contrato passa a constar como corrigido no ProFin).
--   • A sincronização com o Omie agora também atualiza a anuidade do contrato anual quando ela nunca foi corrigida à mão nem renovada: o valor segue o cadastro do contrato.
-- Aplica já nos contratos anuais cuja última renovação (dos últimos 12 meses) está com o valor novo congelado. Pode ser rodado de novo sem erro.

alter table public.anuais_contratos add column if not exists valor_renovacao_em date;   -- competência do ciclo de renovação que definiu a anuidade atual

alter table public.anuais_condicoes drop constraint if exists anuais_condicoes_origem_check;
alter table public.anuais_condicoes add constraint anuais_condicoes_origem_check check (origem in ('planilha', 'deduzida', 'profin', 'renovacao'));

-- a lista passa a trazer a competência da renovação que definiu o valor
drop view if exists public.vw_anuais_contratos;
create view public.vw_anuais_contratos with (security_invoker = true) as
select a.*,
       (select min(d::date) from generate_series(date_trunc('month', public.hoje())::date, (date_trunc('month', public.hoje()) + interval '23 months')::date, interval '1 month') d
         where extract(month from d)::int = any(a.meses_faturamento)) as proximo_faturamento,
       (select max(f.competencia) from public.anuais_faturamentos f where f.contrato = a.contrato) as ultimo_faturamento,
       (select m.competencia from public.vw_anuais_mensal m where m.contrato = a.contrato and m.competencia <= date_trunc('month', public.hoje())::date order by m.competencia desc limit 1) as competencia_placas,
       (select m.placas from public.vw_anuais_mensal m where m.contrato = a.contrato and m.competencia <= date_trunc('month', public.hoje())::date order by m.competencia desc limit 1) as placas_atual,
       (select k.franquia_placas from public.anuais_condicoes k where k.contrato = a.contrato and k.vigencia_inicio <= date_trunc('month', public.hoje())::date and k.franquia_placas is not null order by k.vigencia_inicio desc limit 1) as franquia_placas,
       (select k.valor_placa_adicional from public.anuais_condicoes k where k.contrato = a.contrato and k.vigencia_inicio <= date_trunc('month', public.hoje())::date and k.valor_placa_adicional is not null order by k.vigencia_inicio desc limit 1) as valor_placa_adicional,
       (select k.regra_adicional from public.anuais_condicoes k where k.contrato = a.contrato order by k.vigencia_inicio desc limit 1) as regra_adicional,
       (select count(*) from public.anuais_unidades u where u.contrato = a.contrato)::int as unidades
  from public.anuais_contratos a;
revoke all on public.vw_anuais_contratos from anon;
grant select on public.vw_anuais_contratos to authenticated;

-- Aplica o valor novo de um ciclo de renovação ao contrato anual (anuidade e valor da placa adicional). Devolve se aplicou.
create or replace function public._anuais_renovacao_aplicar(p_contrato text, p_comp date) returns boolean
language plpgsql security definer set search_path = public as $$
declare
  c public.renovacao_ciclos; a public.anuais_contratos; v_ini date; v_fr int; v_vl numeric;
begin
  select * into c from public.renovacao_ciclos where numero_contrato = p_contrato and competencia = p_comp;
  if not found or c.valor_novo_aplicado is null then return false; end if;
  select * into a from public.anuais_contratos where contrato = p_contrato;
  if not found then return false; end if;
  if p_comp < (date_trunc('month', public.hoje()) - interval '12 months')::date then return false; end if;                               -- renovação antiga demais para definir o valor de hoje
  if exists (select 1 from public.renovacao_ciclos x where x.numero_contrato = p_contrato and x.competencia > p_comp and x.valor_novo_aplicado is not null) then return false; end if;   -- há renovação mais nova
  update public.anuais_contratos set valor_total = c.valor_novo_aplicado, valor_renovacao_em = p_comp, editado_em = now() where contrato = p_contrato;

  if c.valor_antigo > 0 and c.valor_novo_aplicado <> c.valor_antigo then
    v_ini := date_trunc('month', c.vigencia_final_original + 1)::date;
    if not exists (select 1 from public.anuais_condicoes k where k.contrato = p_contrato and k.vigencia_inicio >= v_ini) then
      select k.franquia_placas into v_fr from public.anuais_condicoes k where k.contrato = p_contrato and k.vigencia_inicio < v_ini and k.franquia_placas is not null order by k.vigencia_inicio desc limit 1;
      select k.valor_placa_adicional into v_vl from public.anuais_condicoes k where k.contrato = p_contrato and k.vigencia_inicio < v_ini and k.valor_placa_adicional is not null order by k.vigencia_inicio desc limit 1;
      if v_vl is not null then
        insert into public.anuais_condicoes (contrato, vigencia_inicio, franquia_placas, valor_placa_adicional, regra_adicional, origem)
        values (p_contrato, v_ini, v_fr, round(v_vl * c.valor_novo_aplicado / c.valor_antigo, 2),
                'Reajuste da renovação de ' || to_char(p_comp, 'MM/YYYY') || ' (' || to_char(round((c.valor_novo_aplicado / c.valor_antigo - 1) * 100, 2), 'FM990D00') || '%): o valor da placa acompanha o do contrato', 'renovacao');
      end if;
    end if;
  end if;
  return true;
end $$;

-- Reabrir a etapa “valores no Omie”: a anuidade volta ao valor antigo e a vigência criada pela renovação sai.
create or replace function public.anuais_acompanha_renovacao() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'UPDATE' and old.valor_novo_aplicado is not null and new.valor_novo_aplicado is null then
    update public.anuais_contratos set valor_total = new.valor_antigo, valor_renovacao_em = null, editado_em = now()
     where contrato = new.numero_contrato and valor_renovacao_em = new.competencia;
    if found then
      delete from public.anuais_condicoes where contrato = new.numero_contrato and origem = 'renovacao' and vigencia_inicio = date_trunc('month', new.vigencia_final_original + 1)::date;
    end if;
  elsif new.valor_novo_aplicado is not null and (tg_op = 'INSERT' or new.valor_novo_aplicado is distinct from old.valor_novo_aplicado) then
    perform public._anuais_renovacao_aplicar(new.numero_contrato, new.competencia);
  end if;
  return null;
end $$;

drop trigger if exists trg_anuais_acompanha_renovacao on public.renovacao_ciclos;
create trigger trg_anuais_acompanha_renovacao after insert or update of valor_novo_aplicado on public.renovacao_ciclos for each row execute function public.anuais_acompanha_renovacao();

-- A sincronização com o Omie: além do que já fazia (0093 e 0125, que não recoloca o contrato retirado dos anuais), a anuidade acompanha o valor do contrato quando nunca foi corrigida à mão nem renovada.
create or replace function public.anuais_sincronizar() returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_novos int := 0; v_unid int := 0; v_cond int := 0; v_atual int := 0;
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para atualizar os contratos anuais.' using errcode = '42501'; end if;

  with k as (
    select c.numero, coalesce(cl.nome_fantasia, cl.razao_social) as cliente, c.situacao, c.periodicidade_meses as per, c.valor_mensal, c.tipo_faturamento, c.vendedor,
           case when c.vigencia_inicial is null then null else (select array_agg(distinct m order by m) from (
                select ((extract(month from c.vigencia_inicial)::int - 1 + g * c.periodicidade_meses) % 12) + 1 as m from generate_series(0, 11) g where g * c.periodicidade_meses < 12) x) end as meses,
           (select min(i.cod_empresa) from public.fat_itens i where i.contrato = c.numero and i.cod_empresa is not null) as emp
      from public.contratos c left join public.clientes cl on cl.cnpj = c.cnpj
     where c.periodicidade_meses > 1
       and not exists (select 1 from public.anuais_removidos r where r.contrato = c.numero)),   -- contrato que deixou de ser anual não volta sozinho (0125)
  ins as (
    insert into public.anuais_contratos (contrato, cliente, cod_empresa, situacao, meses_faturamento, periodicidade_meses, valor_total, tipo_faturamento, vendedor, origem)
    select k.numero, k.cliente, k.emp, k.situacao, k.meses, least(k.per, 12), nullif(k.valor_mensal, 0), k.tipo_faturamento, k.vendedor, 'importacao' from k
    on conflict (contrato) do nothing
    returning contrato)
  select count(*) into v_novos from ins;

  -- contratos já existentes: acompanham o Omie na situação, tipo, vendedor e (se nunca corrigido nem renovado) no valor
  update public.anuais_contratos a
     set situacao = c.situacao, tipo_faturamento = coalesce(c.tipo_faturamento, a.tipo_faturamento), vendedor = coalesce(c.vendedor, a.vendedor),
         cliente = coalesce(a.cliente, coalesce(cl.nome_fantasia, cl.razao_social)),
         valor_total = case when a.editado_em is null and a.valor_renovacao_em is null and c.valor_mensal > 0 then c.valor_mensal else coalesce(a.valor_total, nullif(c.valor_mensal, 0)) end,
         updated_at = now()
    from public.contratos c left join public.clientes cl on cl.cnpj = c.cnpj
   where c.numero = a.contrato and a.origem = 'importacao'
     and (a.situacao is distinct from c.situacao or a.tipo_faturamento is distinct from coalesce(c.tipo_faturamento, a.tipo_faturamento) or a.vendedor is distinct from coalesce(c.vendedor, a.vendedor)
          or a.cliente is null or (a.valor_total is null and c.valor_mensal > 0)
          or (a.editado_em is null and a.valor_renovacao_em is null and c.valor_mensal > 0 and a.valor_total is distinct from c.valor_mensal));
  get diagnostics v_atual = row_count;

  -- unidades do contrato: cadastro (itens ativos/suspensos) e vínculos da unidade
  with u as (
    select i.contrato, i.cod_empresa, i.cod_unidade, max(i.unidade) as unidade from public.fat_itens i
     where i.status in ('ATIVO', 'SUSPENSO') and i.cod_unidade is not null and not i.kit_contrato and i.contrato is not null group by i.contrato, i.cod_empresa, i.cod_unidade
    union
    select l.contrato, l.cod_empresa, l.cod_unidade, max(s.unidade) from public.fat_unidade_contrato l
      left join public.fat_uso s on s.cod_empresa = l.cod_empresa and s.cod_unidade = l.cod_unidade group by l.contrato, l.cod_empresa, l.cod_unidade),
  ins as (
    insert into public.anuais_unidades (contrato, cod_empresa, cod_unidade, unidade)
    select u.contrato, u.cod_empresa, u.cod_unidade, u.unidade from u where exists (select 1 from public.anuais_contratos a where a.contrato = u.contrato) and u.cod_unidade is not null
    on conflict (contrato, cod_unidade) do nothing
    returning 1)
  select count(*) into v_unid from ins;

  -- franquia e valor da placa adicional a partir do serviço de faixa do contrato (só quando o contrato ainda não tem nenhuma condição)
  with ref as (
    select distinct on (a.contrato) a.contrato, i.fx1_qtd, i.fx2_valor, coalesce(date_trunc('month', k.vigencia_inicial)::date, date_trunc('month', public.hoje())::date) as vig
      from public.anuais_contratos a
      join public.contratos k on k.numero = a.contrato
      join public.fat_itens i on i.contrato = a.contrato and i.modo = 'PLACA-FAIXA' and i.status in ('ATIVO', 'SUSPENSO') and not i.kit_contrato and i.fx1_qtd is not null and i.fx2_valor is not null
     where not exists (select 1 from public.anuais_condicoes c where c.contrato = a.contrato)
     order by a.contrato, i.id),
  ins as (
    insert into public.anuais_condicoes (contrato, vigencia_inicio, franquia_placas, valor_placa_adicional, regra_adicional, origem)
    select r.contrato, r.vig, r.fx1_qtd::int, r.fx2_valor, 'Deduzida do serviço de faixa do contrato (1ª faixa = franquia; 2ª faixa = placa adicional)', 'deduzida' from ref r
    on conflict (contrato, vigencia_inicio) do nothing
    returning 1)
  select count(*) into v_cond from ins;

  return jsonb_build_object('contratos_novos', v_novos, 'contratos_atualizados', v_atual, 'unidades', v_unid, 'condicoes', v_cond);
end $$;

-- Aplica agora a última renovação (dos últimos 12 meses) de cada contrato anual que já está com o valor novo congelado.
do $$
declare r record;
begin
  for r in
    select distinct on (c.numero_contrato) c.numero_contrato, c.competencia
      from public.renovacao_ciclos c join public.anuais_contratos a on a.contrato = c.numero_contrato
     where c.valor_novo_aplicado is not null and c.competencia >= (date_trunc('month', public.hoje()) - interval '12 months')::date
     order by c.numero_contrato, c.competencia desc
  loop
    perform public._anuais_renovacao_aplicar(r.numero_contrato, r.competencia);
  end loop;
end $$;

revoke all on function public._anuais_renovacao_aplicar(text, date) from public, anon, authenticated;
revoke all on function public.anuais_acompanha_renovacao() from public, anon, authenticated;
grant execute on function public.anuais_sincronizar() to authenticated;
notify pgrst, 'reload schema';
select public.registrar_versao(166, 'anuais_acompanham_renovacao');
