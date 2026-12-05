-- ProFin — atualização 0160 (Implantação como faturamento separado, por evento e lançado com OS no Omie; padrão fiscal do SRV00010). Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0160 — Implantação como faturamento SEPARADO, por evento, lançado com OS (ordem de serviço) no Omie.
-- Antes: a implantação do contrato era um item pontual dentro do cálculo mensal (somava na mensalidade do mês) e as adicionais (aditivo) só acompanhavam o título do Omie.
-- Agora cada implantação é um registro por evento (início do contrato ou módulo novo, cada uma com valor e o MÊS em que será faturada, e a validade do período), fora do
-- cálculo da mensalidade, e é lançada no Omie por OS:
--   • contrato_implantacoes ganha tipo (Início do contrato · Módulo novo · Outro), módulo, mês de faturamento (faturar_em), validade (valido_ate), situação (a faturar · faturada ·
--     cancelada) e o número da OS; a implantação do contrato principal (contratos.implantacao_valor/faturar_em) passa a gerar o registro “Início do contrato” e o item pontual
--     antigo (IMPL|contrato) é inativado: sai do cálculo mensal;
--   • contrato_implantacao_salvar / _faturar (nº da OS) / _reabrir / _cancelar e fn_implantacoes (agora só da tabela) e fn_implantacoes_do_mes(mês) (a faturar no mês e atrasadas);
--   • fn_fat_resolver_fila passa a apontar o contrato com implantação a faturar por OS;
--   • padrão fiscal do serviço IMPLANTACAO (SRV00010) vindo do Omie: tributada integralmente, 010701 / LC 1.07, NBS 115013000, ISS 2%, PIS 0,65% · COFINS 3% · CSLL 1% · IR 1,5% retidos.
-- As implantações do contrato com mês de faturamento anterior ao atual entram como faturadas (histórico). Pode ser rodado de novo sem erro.

alter table public.contrato_implantacoes
  add column if not exists origem text not null default 'aditivo', add column if not exists tipo text not null default 'Módulo novo',
  add column if not exists modulo text, add column if not exists faturar_em date, add column if not exists valido_ate date,
  add column if not exists situacao text not null default 'a_faturar', add column if not exists os_numero text, add column if not exists faturada_em date,
  add column if not exists faturada_por uuid, add column if not exists motivo_cancelamento text;
alter table public.contrato_implantacoes drop constraint if exists contrato_implantacoes_origem_check;
alter table public.contrato_implantacoes add constraint contrato_implantacoes_origem_check check (origem in ('contrato', 'aditivo'));
alter table public.contrato_implantacoes drop constraint if exists contrato_implantacoes_tipo_check;
alter table public.contrato_implantacoes add constraint contrato_implantacoes_tipo_check check (tipo in ('Início do contrato', 'Módulo novo', 'Outro'));
alter table public.contrato_implantacoes drop constraint if exists contrato_implantacoes_situacao_check;
alter table public.contrato_implantacoes add constraint contrato_implantacoes_situacao_check check (situacao in ('a_faturar', 'faturada', 'cancelada'));
alter table public.contrato_implantacoes drop constraint if exists contrato_implantacoes_mes_check;
alter table public.contrato_implantacoes add constraint contrato_implantacoes_mes_check check (faturar_em is null or faturar_em = date_trunc('month', faturar_em)::date);
create unique index if not exists ux_contrato_implantacao_principal on public.contrato_implantacoes (contrato) where origem = 'contrato';

-- o que já existia (aditivos registrados antes) já foi cobrado pelo caminho antigo: fica como faturada
do $$ begin
  if exists (select 1 from public.contrato_implantacoes where faturar_em is null and situacao = 'a_faturar' and origem = 'aditivo') then
    update public.contrato_implantacoes set situacao = 'faturada', faturar_em = date_trunc('month', coalesce(vencimento, created_at::date))::date, faturada_em = vencimento
     where faturar_em is null and situacao = 'a_faturar' and origem = 'aditivo';
  end if;
end $$;

-- a implantação do contrato principal vira o registro “Início do contrato”; o item pontual antigo sai do cálculo mensal
create or replace function public._contrato_implantacao_sync(p_contrato text) returns void
language plpgsql security definer set search_path = public as $$
declare k public.contratos;
begin
  select * into k from public.contratos where numero = p_contrato;
  update public.fat_itens set status = 'INATIVO', editado_em = now(), editado_por = auth.uid() where chave = 'IMPL|' || p_contrato and status <> 'INATIVO';
  if coalesce(k.implantacao_valor, 0) > 0 and k.implantacao_faturar_em is not null then
    insert into public.contrato_implantacoes (contrato, origem, tipo, modulo, valor, vencimento, faturar_em, observacao, situacao)
    values (p_contrato, 'contrato', 'Início do contrato', 'Implantação', k.implantacao_valor, k.implantacao_faturar_em, date_trunc('month', k.implantacao_faturar_em)::date, 'Implantação do contrato (cadastro do contrato)', 'a_faturar')
    on conflict (contrato) where origem = 'contrato' do update set valor = excluded.valor, vencimento = excluded.vencimento, faturar_em = excluded.faturar_em
      where public.contrato_implantacoes.situacao = 'a_faturar';
  else
    update public.contrato_implantacoes set situacao = 'cancelada', motivo_cancelamento = 'Retirada do cadastro do contrato' where contrato = p_contrato and origem = 'contrato' and situacao = 'a_faturar';
  end if;
end $$;

-- histórico: contratos que já tinham implantação cadastrada
insert into public.contrato_implantacoes (contrato, origem, tipo, modulo, valor, vencimento, faturar_em, observacao, situacao, faturada_em)
select k.numero, 'contrato', 'Início do contrato', 'Implantação', k.implantacao_valor, k.implantacao_faturar_em, date_trunc('month', k.implantacao_faturar_em)::date, 'Implantação do contrato (cadastro do contrato)',
       case when date_trunc('month', k.implantacao_faturar_em)::date < date_trunc('month', public.hoje())::date then 'faturada' else 'a_faturar' end,
       case when date_trunc('month', k.implantacao_faturar_em)::date < date_trunc('month', public.hoje())::date then k.implantacao_faturar_em end
  from public.contratos k where coalesce(k.implantacao_valor, 0) > 0 and k.implantacao_faturar_em is not null
on conflict (contrato) where origem = 'contrato' do nothing;
update public.fat_itens set status = 'INATIVO', editado_em = now() where chave like 'IMPL|%' and status <> 'INATIVO';

-- salvar (novo ou edição enquanto a faturar)
create or replace function public.contrato_implantacao_salvar(p jsonb) returns bigint
language plpgsql security definer set search_path = public as $$
declare v_id bigint := nullif(p ->> 'id', '')::bigint; v_valor numeric := nullif(p ->> 'valor', '')::numeric; v_tipo text := coalesce(nullif(trim(coalesce(p ->> 'tipo', '')), ''), 'Módulo novo');
        v_mes date := case when nullif(p ->> 'faturar_em', '') is null then null else date_trunc('month', (p ->> 'faturar_em')::date)::date end; v_ate date := nullif(p ->> 'valido_ate', '')::date;
        v_mod text := nullif(trim(coalesce(p ->> 'modulo', '')), ''); v_sit text;
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para registrar a implantação.' using errcode = '42501'; end if;
  if not exists (select 1 from public.contratos k where k.numero = p ->> 'contrato') then raise exception 'O contrato % não está nos contratos do Omie.', p ->> 'contrato'; end if;
  if v_tipo not in ('Início do contrato', 'Módulo novo', 'Outro') then raise exception 'Tipo inválido: use Início do contrato, Módulo novo ou Outro.'; end if;
  if coalesce(v_valor, 0) <= 0 then raise exception 'Informe o valor da implantação.'; end if;
  if v_mes is null then raise exception 'Escolha o mês em que a implantação será faturada.'; end if;
  if v_tipo = 'Módulo novo' and v_mod is null then raise exception 'Informe o módulo novo a que a implantação se refere.'; end if;
  if v_ate is not null and v_ate < v_mes then raise exception 'A validade da implantação não pode ser antes do mês de faturamento.'; end if;
  if v_id is null then
    insert into public.contrato_implantacoes (contrato, origem, tipo, modulo, valor, unidades, vencimento, nota_fiscal, observacao, faturar_em, valido_ate, situacao)
    values (p ->> 'contrato', 'aditivo', v_tipo, v_mod, v_valor, nullif(p ->> 'unidades', '')::int, nullif(p ->> 'vencimento', '')::date, nullif(trim(coalesce(p ->> 'nota_fiscal', '')), ''),
            nullif(trim(coalesce(p ->> 'observacao', '')), ''), v_mes, v_ate, 'a_faturar')
    returning id into v_id;
  else
    select situacao into v_sit from public.contrato_implantacoes where id = v_id and contrato = p ->> 'contrato';
    if v_sit is null then raise exception 'Implantação não encontrada neste contrato.'; end if;
    if v_sit <> 'a_faturar' then raise exception 'Esta implantação já foi faturada ou cancelada: reabra para alterar.'; end if;
    update public.contrato_implantacoes set tipo = v_tipo, modulo = v_mod, valor = v_valor, unidades = nullif(p ->> 'unidades', '')::int, vencimento = nullif(p ->> 'vencimento', '')::date,
           nota_fiscal = nullif(trim(coalesce(p ->> 'nota_fiscal', '')), ''), observacao = nullif(trim(coalesce(p ->> 'observacao', '')), ''), faturar_em = v_mes, valido_ate = v_ate
     where id = v_id and contrato = p ->> 'contrato' and origem = 'aditivo';
    if not found then raise exception 'A implantação do contrato principal se altera em Resumo › Editar dados.'; end if;
  end if;
  return v_id;
end $$;

create or replace function public.contrato_implantacao_faturar(p_id bigint, p_os text, p_data date default null) returns void
language plpgsql security definer set search_path = public as $$
declare v_os text := nullif(trim(coalesce(p_os, '')), '');
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para registrar a implantação.' using errcode = '42501'; end if;
  if v_os is null then raise exception 'Informe o número da OS lançada no Omie.'; end if;
  update public.contrato_implantacoes set situacao = 'faturada', os_numero = v_os, faturada_em = coalesce(p_data, public.hoje()), faturada_por = auth.uid() where id = p_id and situacao = 'a_faturar';
  if not found then raise exception 'Implantação não encontrada ou já faturada/cancelada.'; end if;
end $$;

create or replace function public.contrato_implantacao_reabrir(p_id bigint) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para registrar a implantação.' using errcode = '42501'; end if;
  update public.contrato_implantacoes set situacao = 'a_faturar', os_numero = null, faturada_em = null, faturada_por = null, motivo_cancelamento = null where id = p_id and situacao <> 'a_faturar';
  if not found then raise exception 'Implantação não encontrada ou já está a faturar.'; end if;
end $$;

create or replace function public.contrato_implantacao_cancelar(p_id bigint, p_motivo text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para registrar a implantação.' using errcode = '42501'; end if;
  if length(trim(coalesce(p_motivo, ''))) < 5 then raise exception 'Escreva o motivo do cancelamento (mín. 5 caracteres).'; end if;
  update public.contrato_implantacoes set situacao = 'cancelada', motivo_cancelamento = trim(p_motivo) where id = p_id and situacao = 'a_faturar';
  if not found then raise exception 'Implantação não encontrada ou já faturada/cancelada.'; end if;
end $$;

create or replace function public.contrato_implantacao_excluir(p_id bigint) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para registrar a implantação.' using errcode = '42501'; end if;
  delete from public.contrato_implantacoes where id = p_id and origem = 'aditivo' and situacao = 'a_faturar';
  if not found then raise exception 'Só a implantação adicional ainda a faturar pode ser excluída (as demais, cancele).'; end if;
end $$;

-- lista por contrato (só da tabela) com o status do título no Omie
drop function if exists public.fn_implantacoes(text);
create or replace function public.fn_implantacoes(p_contrato text default null) returns table (
  id bigint, contrato text, tipo text, modulo text, valor numeric, unidades int, vencimento date, nota_fiscal text, observacao text, origem text,
  faturar_em date, valido_ate date, situacao text, os_numero text, faturada_em date, motivo_cancelamento text,
  titulo_nf text, titulo_vencimento date, titulo_situacao text, status text, dias_atraso int, atrasada boolean, expirada boolean)
language sql stable as $$
  select i.id, i.contrato, i.tipo, i.modulo, i.valor, i.unidades, i.vencimento, i.nota_fiscal, i.observacao, i.origem,
         i.faturar_em, i.valido_ate, i.situacao, i.os_numero, i.faturada_em, i.motivo_cancelamento,
         t.nota_fiscal, t.vencimento, t.situacao,
         case when t.id_omie is null then 'sem_titulo' when t.cancelado then 'cancelado' when t.pago then 'pago' when t.vencido then 'atrasado' else 'a_vencer' end,
         case when t.id_omie is not null and t.vencido then t.dias_vencidos end,
         (i.situacao = 'a_faturar' and i.faturar_em < date_trunc('month', public.hoje())::date),
         (i.situacao = 'a_faturar' and i.valido_ate is not null and i.valido_ate < public.hoje())
    from public.contrato_implantacoes i
    left join lateral (
      select v.* from public.vw_titulos v
       where (i.nota_fiscal is not null and v.nota_fiscal = i.nota_fiscal)
          or (i.nota_fiscal is null and v.numero_contrato = i.contrato and abs(v.valor_conta - i.valor) < 0.01)
       order by abs(coalesce(v.vencimento, i.vencimento, public.hoje()) - coalesce(i.vencimento, v.vencimento, public.hoje())), v.vencimento desc
       limit 1) t on true
   where p_contrato is null or i.contrato = p_contrato
   order by i.faturar_em desc nulls last, i.id desc
$$;

-- implantações a faturar por OS no mês (e as atrasadas de meses anteriores) + as faturadas no mês
create or replace function public.fn_implantacoes_do_mes(p_competencia date) returns table (
  id bigint, contrato text, cliente text, cnpj text, tipo text, modulo text, valor numeric, faturar_em date, valido_ate date, situacao text, os_numero text, faturada_em date, observacao text, atrasada boolean, expirada boolean)
language sql stable as $$
  with c as (select date_trunc('month', p_competencia)::date as mes)
  select i.id, i.contrato, coalesce(cl.nome_fantasia, cl.razao_social), k.cnpj, i.tipo, i.modulo, i.valor, i.faturar_em, i.valido_ate, i.situacao, i.os_numero, i.faturada_em, i.observacao,
         (i.situacao = 'a_faturar' and i.faturar_em < c.mes), (i.situacao = 'a_faturar' and i.valido_ate is not null and i.valido_ate < public.hoje())
    from public.contrato_implantacoes i cross join c
    join public.contratos k on k.numero = i.contrato left join public.clientes cl on cl.cnpj = k.cnpj
   where (i.situacao = 'a_faturar' and i.faturar_em <= c.mes and k.situacao in ('Ativo', 'Suspenso')) or (i.situacao = 'faturada' and i.faturar_em = c.mes)
   order by (i.situacao = 'a_faturar') desc, i.faturar_em, i.contrato, i.id
$$;

-- fila do mês: contrato com implantação a faturar por OS aparece com o motivo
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
             case when cardinality(coalesce((select array_agg(a) from unnest(vin.alertas) a where not coalesce(vin.revisados ? a, false)), '{}'::text[])) > 0 then 'Alerta de vínculo com outro módulo' end,
             case when exists (select 1 from public.contrato_implantacoes im, comp where im.contrato = v.contrato and im.situacao = 'a_faturar' and im.faturar_em <= comp.c) then 'Implantação a faturar por OS' end
           ], null) as mot
      from v left join vin on vin.contrato = v.contrato)
  select b.contrato, b.cliente, b.etapa, b.valor_novo, b.valor_anterior, b.valor_omie,
         case when b.desconto then array_append(b.mot, 'Desconto em vigor: revisar') else b.mot end,
         b.desconto, b.desc_rev, b.conferido, (b.conferido and (not b.desconto or b.desc_rev))
    from b
   where public.param('fat_resolver_todos') = 1 or cardinality(b.mot) > 0 or b.desconto
   order by b.contrato
$$;

-- padrão fiscal do serviço de implantação (do relatório de serviços do Omie): o que já estiver definido continua valendo
insert into public.omie_padroes_servico (codigo_produto, extra) values
  ('SRV00010', jsonb_build_object('tributacao', 'Tributada Integralmente', 'cod_servico_municipal', '010701', 'cod_lc116', '1.07', 'nbs', '115013000', 'categoria_item', 'Serviços Prestados',
    'aliq_iss', '2', 'reter_iss', 'Não', 'aliq_pis', '0.65', 'reter_pis', 'Sim', 'aliq_cofins', '3', 'reter_cofins', 'Sim', 'aliq_csll', '1', 'reter_csll', 'Sim', 'aliq_ir', '1.5', 'reter_ir', 'Sim', 'aliq_inss', '0', 'reter_inss', 'Não'))
on conflict (codigo_produto) do update set extra = excluded.extra || public.omie_padroes_servico.extra;

grant execute on function public.contrato_implantacao_salvar(jsonb), public.contrato_implantacao_faturar(bigint, text, date), public.contrato_implantacao_reabrir(bigint), public.contrato_implantacao_cancelar(bigint, text),
  public.contrato_implantacao_excluir(bigint), public.fn_implantacoes(text), public.fn_implantacoes_do_mes(date) to authenticated;
revoke execute on function public._contrato_implantacao_sync(text) from authenticated;

notify pgrst, 'reload schema';
select public.registrar_versao(160, 'implantacao_faturamento_separado_por_os');
