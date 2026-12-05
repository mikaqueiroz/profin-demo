-- ProFin — atualização 0106 (descontos e isenções: escolher os módulos e deixar o faturamento pendente enquanto o desconto aprovado não for aplicado). Para bancos que JÁ rodaram 0105. Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0106 — Descontos e isenções: escolher os módulos e deixar o faturamento pendente enquanto o desconto aprovado não for aplicado.
--   • fat_aplicar_concessao(concessão, contrato, módulos): aplica o desconto só nos módulos (serviços ativos do contrato) escolhidos — um, vários ou todos (nulo = todos). O desconto da concessão
--     passa por cima do que o item já tinha (o cálculo usa o percentual e a vigência gravados no item); nos módulos que ficaram de fora, o desconto que veio desta concessão é retirado;
--   • fat_concessao_pendente(mês, contrato): há concessão aprovada em vigor ainda não aplicada (nem justificada/ignorada nas ligações do contrato);
--   • fat_andamento_definir: enquanto houver concessão pendente o contrato não pode ser marcado como lançado (o faturamento fica pendente).
-- Pode ser rodado de novo sem erro.

drop function if exists public.fat_aplicar_concessao(bigint, text);
-- Aplica a concessão (percentual e vigência) nos módulos ESCOLHIDOS do contrato (p_codigos; nulo = todos os módulos ativos). O desconto da concessão passa por cima do desconto que o item já tinha;
-- nos módulos que ficaram de fora, o desconto que veio desta mesma concessão (mesmo percentual e vigência) é retirado.
create or replace function public.fat_aplicar_concessao(p_concessao_id bigint, p_contrato text, p_codigos text[] default null) returns int
language plpgsql security definer set search_path = public as $$
declare x record; r record; v_n int := 0; v_pct numeric;
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para corrigir o cadastro do faturamento.' using errcode = '42501'; end if;
  select c.id, c.pct, c.mes_inicio, c.mes_fim, c.situacao into x from public.vw_concessoes c where c.id = p_concessao_id;
  if not found then raise exception 'Concessão % não encontrada.', p_concessao_id; end if;
  if x.situacao not in ('aprovada', 'finalizada') then raise exception 'Só concessão aprovada ou finalizada pode ser aplicada ao faturamento (situação: %).', x.situacao; end if;
  if not exists (select 1 from public.fat_itens i where i.contrato = p_contrato and i.status = 'ATIVO') then raise exception 'O contrato % não tem módulos ativos.', p_contrato; end if;
  if p_codigos is not null and not exists (select 1 from public.fat_itens i where i.contrato = p_contrato and i.status = 'ATIVO' and i.codigo_produto = any (p_codigos)) then raise exception 'Escolha ao menos um módulo ativo do contrato.'; end if;
  v_pct := least(x.pct, 1);
  for r in select i.id, (p_codigos is null or i.codigo_produto = any (p_codigos)) as escolhido, i.desconto_pct, i.desconto_inicio, i.desconto_fim from public.fat_itens i where i.contrato = p_contrato and i.status = 'ATIVO' order by i.id loop
    if r.escolhido then
      perform public.fat_atualizar_item(r.id, jsonb_build_object('desconto_pct', v_pct, 'desconto_inicio', x.mes_inicio, 'desconto_fim', x.mes_fim));
      v_n := v_n + 1;
    elsif r.desconto_pct is not null and abs(r.desconto_pct - v_pct) < 0.0005 and r.desconto_inicio is not distinct from x.mes_inicio and r.desconto_fim is not distinct from x.mes_fim then
      perform public.fat_atualizar_item(r.id, jsonb_build_object('desconto_pct', null, 'desconto_inicio', null, 'desconto_fim', null));
    end if;
  end loop;
  return v_n;
end $$;

-- Há concessão aprovada em vigor no mês que ainda não foi aplicada em nenhum módulo do contrato (e que ninguém justificou/ignorou)? Enquanto estiver, o faturamento do contrato fica PENDENTE.
create or replace function public.fat_concessao_pendente(p_competencia date, p_contrato text) returns boolean
language sql stable as $$
  with c as (select date_trunc('month', p_competencia)::date as comp),
  k as (select cnpj from public.contratos where numero = p_contrato)
  select exists (
    select 1 from public.vw_concessoes x, c, k
     where x.situacao in ('aprovada', 'finalizada') and x.mes_inicio <= c.comp and x.mes_fim >= c.comp
       and (x.contrato = p_contrato or (x.contrato is null and x.cnpj = k.cnpj
            and (select count(distinct i.contrato) from public.fat_itens i join public.contratos c2 on c2.numero = i.contrato where c2.cnpj = k.cnpj and i.status = 'ATIVO') = 1))
       and not exists (select 1 from public.fat_itens i where i.contrato = p_contrato and i.status = 'ATIVO' and i.desconto_pct is not null and i.desconto_pct >= least(x.pct, 1) - 0.0005
                          and c.comp >= coalesce(date_trunc('month', i.desconto_inicio)::date, c.comp) and (i.desconto_fim is null or c.comp <= i.desconto_fim))
       and not exists (select 1 from public.fat_vinculo_revisoes r where r.competencia = c.comp and r.contrato = p_contrato and r.alerta = 'concessao_nao_aplicada'))
$$;

create or replace function public.fat_andamento_definir(p_competencia date, p_contrato text, p_etapa text, p_valor boolean, p_nota text default null) returns void
language plpgsql security definer set search_path = public as $$
declare v_comp date := date_trunc('month', p_competencia)::date; v_nome text; v_res text; v_etp text;
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para registrar o andamento do faturamento.' using errcode = '42501'; end if;
  if p_etapa not in ('conferido', 'pre_nota', 'faturado') then raise exception 'Etapa inválida: use conferido, pre_nota ou faturado.'; end if;
  if p_etapa = 'faturado' and p_valor then   -- contrato em retenção fica pendente; contrato que não irá faturar não tem o que lançar
    select v.resultado, v.etapa into v_res, v_etp from public.fat_validacao_efetiva(v_comp) v where v.contrato = p_contrato;
    if v_res = 'pendente' then raise exception 'Faturamento pendente: o contrato está em retenção (etapa “%”). Só dá para marcar como lançado depois que o cancelamento for decidido.', v_etp; end if;
    if v_res = 'nao_fatura' then raise exception 'Este contrato não irá faturar neste mês (validado como “não irá faturar”).'; end if;
  end if;
  if p_etapa = 'faturado' and p_valor and public.fat_concessao_pendente(v_comp, p_contrato) then
    raise exception 'Há uma concessão de desconto aprovada e ainda não aplicada neste contrato: aplique em Ligações › Descontos e isenções (escolhendo os módulos) ou justifique antes de lançar.';
  end if;
  select coalesce(nome, email) into v_nome from public.profiles where id = auth.uid();
  insert into public.fat_andamento (competencia, contrato) values (v_comp, p_contrato) on conflict do nothing;
  update public.fat_andamento a set
    conferido        = case when p_etapa = 'conferido' then p_valor else a.conferido end,
    conferido_por    = case when p_etapa = 'conferido' then case when p_valor then v_nome end else a.conferido_por end,
    conferido_em     = case when p_etapa = 'conferido' then case when p_valor then now() end else a.conferido_em end,
    pre_nota_enviada = case when p_etapa = 'pre_nota' then p_valor else a.pre_nota_enviada end,
    pre_nota_por     = case when p_etapa = 'pre_nota' then case when p_valor then v_nome end else a.pre_nota_por end,
    pre_nota_em      = case when p_etapa = 'pre_nota' then case when p_valor then now() end else a.pre_nota_em end,
    faturado         = case when p_etapa = 'faturado' then p_valor else a.faturado end,
    faturado_por     = case when p_etapa = 'faturado' then case when p_valor then v_nome end else a.faturado_por end,
    faturado_em      = case when p_etapa = 'faturado' then case when p_valor then now() end else a.faturado_em end,
    nota             = case when p_nota is not null then nullif(trim(p_nota), '') else a.nota end
   where a.competencia = v_comp and a.contrato = p_contrato;
end $$;

notify pgrst, 'reload schema';
