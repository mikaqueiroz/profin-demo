-- ProFin — atualização 0093 (contratos anuais puxados sozinhos dos contratos e serviços). Para bancos que JÁ rodaram 0092. Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0093 — Contratos anuais: a lista sai sozinha dos contratos e serviços (Contratos e Serviços do Omie + cadastro do faturamento).
-- anuais_sincronizar() mantém a aba Contratos anuais:
--   • contrato do Omie com faturamento que não é mensal (periodicidade > 1: anual, semestral…) entra em anuais_contratos (situação, tipo, vendedor, valor e cliente vêm do contrato);
--     os meses de faturamento saem da vigência inicial (mês de aniversário e, na periodicidade menor que 12, os seguintes);
--   • as unidades do contrato vêm do cadastro (itens ativos/suspensos) e dos vínculos da unidade;
--   • a franquia de placas e o valor da placa adicional vêm do serviço de faixa do contrato (primeira faixa = franquia; segunda faixa = valor da placa adicional), quando o contrato ainda não tem condição;
--   • o que a pessoa já preencheu à mão (origem profin, valor, meses, condições, observação) nunca é sobrescrito: a sincronização só completa o que falta e atualiza situação, tipo e vendedor.
-- Contrato anual cadastrado só na planilha de anuais continua como está. Pode ser rodado de novo sem erro.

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
     where c.periodicidade_meses > 1),
  ins as (
    insert into public.anuais_contratos (contrato, cliente, cod_empresa, situacao, meses_faturamento, periodicidade_meses, valor_total, tipo_faturamento, vendedor, origem)
    select k.numero, k.cliente, k.emp, k.situacao, k.meses, least(k.per, 12), nullif(k.valor_mensal, 0), k.tipo_faturamento, k.vendedor, 'importacao' from k
    on conflict (contrato) do nothing
    returning contrato)
  select count(*) into v_novos from ins;

  -- contratos já existentes: acompanham o Omie na situação, tipo e vendedor; completam só o que está vazio
  update public.anuais_contratos a
     set situacao = c.situacao, tipo_faturamento = coalesce(c.tipo_faturamento, a.tipo_faturamento), vendedor = coalesce(c.vendedor, a.vendedor),
         cliente = coalesce(a.cliente, coalesce(cl.nome_fantasia, cl.razao_social)),
         valor_total = coalesce(a.valor_total, nullif(c.valor_mensal, 0)),
         updated_at = now()
    from public.contratos c left join public.clientes cl on cl.cnpj = c.cnpj
   where c.numero = a.contrato and a.origem = 'importacao'
     and (a.situacao is distinct from c.situacao or a.tipo_faturamento is distinct from coalesce(c.tipo_faturamento, a.tipo_faturamento) or a.vendedor is distinct from coalesce(c.vendedor, a.vendedor)
          or a.cliente is null or (a.valor_total is null and c.valor_mensal > 0));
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

notify pgrst, 'reload schema';
