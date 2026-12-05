-- ProFin — atualização 0047 (faturamento: cadastro de cliente e serviço pelo ProFin, histórico do contratado, etapa de conferência e validações do passo a passo). Para bancos que JÁ rodaram 0046. Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0047 — Faturamento: cadastro de clientes e serviços pelo sistema, com histórico do que foi contratado e por qual valor,
-- e as validações do passo a passo da conferência mensal (unidade nova, situação da unidade × Opslog, etapa de conferência do contrato).
-- A partir daqui o cadastro (antes a aba BASE) é mantido no ProFin: cliente/serviço novo entra por fat_criar_itens, toda mudança de
-- status, preço, faixa, modo ou desconto fica registrada em fat_itens_historico (quem, quando, de → para). Pode ser rodado de novo sem erro.

alter table public.fat_itens add column if not exists origem text not null default 'importacao';
alter table public.fat_itens drop constraint if exists fat_itens_origem_check;
alter table public.fat_itens add constraint fat_itens_origem_check check (origem in ('importacao', 'profin'));

-- ── Histórico do contratado ─────────────────────────────────────────────────
create table if not exists public.fat_itens_historico (
  id        bigint generated always as identity primary key,
  item_id   bigint not null references public.fat_itens (id) on delete cascade,
  em        timestamptz not null default now(),
  por       uuid,
  por_nome  text,
  origem    text not null check (origem in ('profin', 'importacao')),
  acao      text not null check (acao in ('criado', 'alterado')),
  mudancas  jsonb not null                                  -- { campo: { de, para } }
);
create index if not exists fat_itens_historico_item_idx on public.fat_itens_historico (item_id, em desc);
alter table public.fat_itens_historico enable row level security;
drop policy if exists fat_itens_historico_select on public.fat_itens_historico;
create policy fat_itens_historico_select on public.fat_itens_historico for select to authenticated using ((select public.is_member()));

-- Campos que dizem o que o cliente contratou e por quanto (mudou algum → registra).
create or replace function public.fat_itens_historico_trg() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  campos text[] := array['status', 'modo', 'projeto_omie', 'contrato', 'codigo_produto', 'produto', 'inicio_cobranca', 'valor_fixo', 'placa_fixo',
    'fx1_qtd', 'fx1_valor', 'fx2_qtd', 'fx2_valor', 'fx3_qtd', 'fx3_valor', 'fx4_qtd', 'fx4_valor', 'fx5_qtd', 'fx5_valor', 'kit_valor', 'kit_qtd',
    'soma_grupo', 'desconto_pct', 'desconto_inicio', 'desconto_fim'];
  n jsonb := to_jsonb(new); o jsonb; m jsonb; v_origem text; v_nome text;
begin
  if tg_op = 'INSERT' then
    if new.origem <> 'profin' then return null; end if;   -- a carga da planilha não gera histórico; só o que entra pelo ProFin
    select p.nome into v_nome from public.profiles p where p.id = auth.uid();
    select coalesce(jsonb_object_agg(k, jsonb_build_object('de', null, 'para', n -> k)), '{}'::jsonb) into m
      from unnest(campos) k where n -> k is not null and n -> k <> 'null'::jsonb and not (k = 'soma_grupo' and (n -> k) = 'false'::jsonb);
    insert into public.fat_itens_historico (item_id, por, por_nome, origem, acao, mudancas) values (new.id, auth.uid(), v_nome, 'profin', 'criado', m);
    return null;
  end if;
  o := to_jsonb(old);
  select coalesce(jsonb_object_agg(k, jsonb_build_object('de', o -> k, 'para', n -> k)), '{}'::jsonb) into m
    from unnest(campos) k where (o -> k) is distinct from (n -> k);
  if m = '{}'::jsonb then return null; end if;
  select p.nome into v_nome from public.profiles p where p.id = auth.uid();
  v_origem := case when new.editado_em is distinct from old.editado_em then 'profin' else 'importacao' end;
  insert into public.fat_itens_historico (item_id, por, por_nome, origem, acao, mudancas) values (new.id, auth.uid(), v_nome, v_origem, 'alterado', m);
  return null;
end $$;
drop trigger if exists trg_fat_itens_historico on public.fat_itens;
create trigger trg_fat_itens_historico after insert or update on public.fat_itens for each row execute function public.fat_itens_historico_trg();

create or replace view public.vw_fat_historico with (security_invoker = true) as
select h.id, h.item_id, h.em, h.por_nome, h.origem, h.acao, h.mudancas,
       i.cod_empresa, i.empresa, i.cod_unidade, i.unidade, i.contrato, i.codigo_produto, i.produto, i.modo, i.status
  from public.fat_itens_historico h join public.fat_itens i on i.id = h.item_id;

-- ── Cadastro de cliente / unidade / serviço pelo ProFin ─────────────────────
-- Recebe uma lista de itens (cada um = uma unidade × um serviço). Regras: unidade com o mesmo serviço já ativo não entra duas vezes
-- (a menos que o item peça "permitir_duplicado"); item ATIVO precisa do preço do seu modo; nomes já cadastrados da empresa e da unidade prevalecem.
create or replace function public.fat_criar_itens(p_itens jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  x jsonb; r public.fat_itens; v_emp text; v_uni text; v_prefixo text; v_n int; v_id bigint; v_ids bigint[] := '{}';
  v_manual boolean; v_dup boolean;
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para cadastrar clientes e serviços do faturamento.' using errcode = '42501'; end if;
  if p_itens is null or jsonb_typeof(p_itens) <> 'array' or jsonb_array_length(p_itens) = 0 then raise exception 'Informe ao menos um serviço para cadastrar.'; end if;
  for x in select * from jsonb_array_elements(p_itens) loop
    r := jsonb_populate_record(null::public.fat_itens, x);
    if r.cod_empresa is null or r.cod_unidade is null then raise exception 'Informe o código da empresa e o da unidade (os mesmos do Opslog).'; end if;
    r.status := coalesce(nullif(trim(coalesce(r.status, '')), ''), 'ATIVO');
    if r.modo is null then raise exception 'Escolha o modo de cobrança de cada serviço.'; end if;
    r.codigo_produto := nullif(trim(coalesce(r.codigo_produto, '')), '');
    if r.codigo_produto is null and r.modo <> 'SEM COBRANÇA' then raise exception 'Informe o código do serviço (SRV) de cada item.'; end if;
    select i.empresa into v_emp from public.fat_itens i where i.cod_empresa = r.cod_empresa and i.empresa is not null limit 1;
    select i.unidade into v_uni from public.fat_itens i where i.cod_empresa = r.cod_empresa and i.cod_unidade = r.cod_unidade and i.unidade is not null limit 1;
    r.empresa := coalesce(v_emp, nullif(trim(coalesce(r.empresa, '')), ''));
    r.unidade := coalesce(v_uni, nullif(trim(coalesce(r.unidade, '')), ''));
    if r.empresa is null or r.unidade is null then raise exception 'Informe o nome da empresa e o da unidade.'; end if;
    r.contrato := nullif(trim(coalesce(r.contrato, '')), '');
    v_manual := r.modo = 'COLABORADOR' or coalesce(r.projeto_omie, '') ilike 'valida%' or coalesce(r.projeto_omie, '') ilike 'projeto 30%';
    if r.status = 'ATIVO' and not v_manual and not coalesce(r.soma_grupo, false) then
      if r.modo = 'VALOR FIXO' and coalesce(r.valor_fixo, 0) <= 0 then raise exception 'Informe o valor fixo do serviço %.', r.codigo_produto; end if;
      if r.modo = 'PLACA-FIXO' and coalesce(r.placa_fixo, 0) <= 0 then raise exception 'Informe o valor por placa do serviço %.', r.codigo_produto; end if;
      if r.modo = 'POR KIT' and (coalesce(r.kit_valor, 0) <= 0 or coalesce(r.kit_qtd, 0) <= 0) then raise exception 'Informe o valor e a quantidade de kits do serviço %.', r.codigo_produto; end if;
      if r.modo = 'PLACA-FAIXA' and (r.fx1_qtd is null or r.fx1_valor is null) and coalesce(r.placa_fixo, 0) <= 0 then raise exception 'Informe as faixas (piso e valor por placa) do serviço %.', r.codigo_produto; end if;
    end if;
    v_dup := r.status = 'ATIVO' and exists (select 1 from public.fat_itens i where i.cod_empresa = r.cod_empresa and i.cod_unidade = r.cod_unidade and i.codigo_produto is not distinct from r.codigo_produto and i.status = 'ATIVO');
    if v_dup and not coalesce((x ->> 'permitir_duplicado')::boolean, false) then
      raise exception 'A unidade % já tem o serviço % ativo no cadastro. Corrija o item existente em vez de criar outro.', r.unidade, coalesce(r.codigo_produto, '(sem código)');
    end if;
    v_prefixo := r.cod_empresa || '|' || r.cod_unidade || '|' || coalesce(r.codigo_produto, '');
    select coalesce(max(substring(i.chave from '[0-9]+$')::int), 0) + 1 into v_n from public.fat_itens i where starts_with(i.chave, v_prefixo || '|') and i.chave ~ '\|[0-9]+$';
    insert into public.fat_itens (chave, projeto_omie, contrato, cod_empresa, empresa, cod_unidade, unidade, status, pre_nota, boleto, em_cobranca, inicio_cobranca, data_contrato, pipedrive,
           modo, codigo_produto, produto, valor_fixo, placa_fixo, fx1_qtd, fx1_valor, fx2_qtd, fx2_valor, fx3_qtd, fx3_valor, fx4_qtd, fx4_valor, fx5_qtd, fx5_valor,
           kit_valor, kit_qtd, soma_grupo, desconto_pct, desconto_inicio, desconto_fim, observacao, origem, editado_em, editado_por)
    values (v_prefixo || '|' || v_n, r.projeto_omie, r.contrato, r.cod_empresa, r.empresa, r.cod_unidade, r.unidade, r.status, r.pre_nota, r.boleto, coalesce(r.em_cobranca, r.status = 'ATIVO'), r.inicio_cobranca, r.data_contrato, r.pipedrive,
           r.modo, r.codigo_produto, nullif(trim(coalesce(r.produto, '')), ''), r.valor_fixo, r.placa_fixo, r.fx1_qtd, r.fx1_valor, r.fx2_qtd, r.fx2_valor, r.fx3_qtd, r.fx3_valor, r.fx4_qtd, r.fx4_valor, r.fx5_qtd, r.fx5_valor,
           r.kit_valor, r.kit_qtd, coalesce(r.soma_grupo, false), r.desconto_pct, r.desconto_inicio, r.desconto_fim, nullif(trim(coalesce(r.observacao, '')), ''), 'profin', now(), auth.uid())
    returning id into v_id;
    v_ids := v_ids || v_id;
  end loop;
  return jsonb_build_object('criados', coalesce(array_length(v_ids, 1), 0), 'ids', to_jsonb(v_ids));
end $$;

-- Unidades do consolidado do mês que ainda não existem no cadastro (todas, não só as operacionais), com o que a empresa já contrata.
create or replace function public.fat_unidades_novas(p_competencia date) returns table (
  cod_empresa int, cod_unidade int, empresa text, unidade text, usada_para text, placas int, empresa_conhecida boolean, servicos_empresa text)
language sql stable as $$
  select u.cod_empresa, u.cod_unidade, u.empresa, u.unidade, u.usada_para, u.placas,
         exists (select 1 from public.fat_itens i where i.cod_empresa = u.cod_empresa) as empresa_conhecida,
         (select string_agg(distinct i.codigo_produto, ', ') from public.fat_itens i where i.cod_empresa = u.cod_empresa and i.status = 'ATIVO' and i.codigo_produto is not null) as servicos_empresa
    from public.fat_uso u
   where u.competencia = date_trunc('month', p_competencia)::date
     and not exists (select 1 from public.fat_itens i where i.cod_empresa = u.cod_empresa and i.cod_unidade = u.cod_unidade)
   order by (coalesce(u.usada_para, '') = 'OPERACIONAL' and coalesce(u.placas, 0) > 0) desc, u.empresa, u.unidade
$$;

-- ── Etapa de conferência do contrato (Constantes → Validação → Variáveis → Pré-notas) ──
create or replace view public.vw_fat_contratos with (security_invoker = true) as
with prova as (
  select h.competencia, h.contrato, max(h.prova_real) as prova_real
    from public.fat_hist h where h.origem = 'planilha' and h.prova_real > 0 group by h.competencia, h.contrato
), agg as (
  select v.competencia, v.contrato,
         max(v.empresa) as empresa,
         min(case when v.projeto_omie ilike 'const%' then 1 when v.projeto_omie ilike 'valida%' or v.projeto_omie ilike 'projeto 30%' then 2 when v.projeto_omie ilike 'vari%' then 3 when v.projeto_omie ilike 'pre%' then 4 else 5 end) as etapa_ord,
         count(*) filter (where v.cobra) as linhas_cobrando,
         round(coalesce(sum(v.valor_final) filter (where v.cobra), 0), 2) as valor_novo,
         round(coalesce(sum(v.valor_ant), 0), 2) as valor_anterior,
         round(coalesce(sum(v.valor_planilha), 0), 2) as valor_planilha,
         count(*) filter (where v.alteracao is not null) as qtd_alteradas,
         count(*) filter (where v.alteracao = 'faixa') as qtd_faixa,
         count(*) filter (where v.alteracao = 'valor') as qtd_valor,
         count(*) filter (where v.alteracao = 'novo') as qtd_novos,
         count(*) filter (where v.alteracao = 'removido') as qtd_removidos,
         count(*) filter (where v.pendente_manual) as pendentes_manuais,
         round(coalesce(sum(v.valor_calc) filter (where v.pendente_manual), 0), 2) as referencia_manual
    from public.vw_fat_linhas v
   where v.contrato is not null and (v.cobra or v.alteracao is not null)
   group by v.competencia, v.contrato
)
select a.competencia, a.contrato,
       coalesce(cl.nome_fantasia, cl.razao_social, a.empresa) as cliente, k.cnpj,
       a.linhas_cobrando, a.valor_novo, a.valor_anterior, k.valor_mensal as valor_omie, k.situacao as situacao_omie,
       a.valor_planilha, p.prova_real, pa.prova_real as prova_anterior,
       coalesce(k.valor_mensal, pa.prova_real, nullif(a.valor_anterior, 0)) as valor_referencia,
       case when k.valor_mensal is not null then 'Omie' when pa.prova_real is not null then 'Prova real do mês anterior' when a.valor_anterior > 0 then 'Soma das linhas do mês anterior' end as fonte_referencia,
       a.qtd_alteradas, a.qtd_faixa, a.qtd_valor, a.qtd_novos, a.qtd_removidos, a.pendentes_manuais, a.referencia_manual,
       round(a.valor_novo - coalesce(k.valor_mensal, pa.prova_real, nullif(a.valor_anterior, 0), 0), 2) as diferenca_referencia,
       round(a.valor_novo - coalesce(p.prova_real, 0), 2) as diferenca_prova,
       case a.etapa_ord when 1 then 'Constantes' when 2 then 'Validação' when 3 then 'Variáveis' when 4 then 'Pré-notas' else 'Sem projeto' end as etapa
  from agg a
  left join public.contratos k on k.numero = a.contrato
  left join public.clientes cl on cl.cnpj = k.cnpj
  left join prova p  on p.competencia = a.competencia and p.contrato = a.contrato
  left join prova pa on pa.competencia = (a.competencia - interval '1 month')::date and pa.contrato = a.contrato;

-- ── Exceções: unidade nova (todas) e orientação por situação da unidade ──
create or replace function public.fat_excecoes(p_competencia date) returns table (
  chave text, tipo text, severidade text, contrato text, empresa text, unidade text, item_id bigint, detalhe text, revisada boolean, revisao text, nota text)
language sql stable as $$
  with c as (select date_trunc('month', p_competencia)::date as comp, (date_trunc('month', p_competencia) + interval '1 month')::date - 1 as fim),
  it as (select i.*, u.placas as uso_placas, (u.cod_unidade is not null) as tem_uso, u.usada_para
           from public.fat_itens i left join public.fat_uso u on u.competencia = (select comp from c) and u.cod_empresa = i.cod_empresa and u.cod_unidade = i.cod_unidade),
  dup as (select cod_unidade, codigo_produto, modo, count(*) as n from public.fat_itens where status = 'ATIVO' group by 1, 2, 3 having count(*) > 1),
  -- preço concentrado: o contrato e serviço tem preço em um item e outras unidades ativas sem preço próprio
  pr as (select contrato, codigo_produto, min(id) as ref_id from it
          where status = 'ATIVO' and not soma_grupo and (fx1_valor is not null or coalesce(placa_fixo, 0) > 0 or coalesce(valor_fixo, 0) > 0 or coalesce(kit_valor, 0) > 0) group by 1, 2),
  sp as (select contrato, codigo_produto, count(*) as n_sem from it
          where status = 'ATIVO' and not soma_grupo and coalesce(uso_placas, 0) > 0 and fx1_valor is null and coalesce(placa_fixo, 0) = 0 and coalesce(valor_fixo, 0) = 0 and coalesce(kit_valor, 0) = 0 group by 1, 2),
  ex as (
    -- cadastro
    select 'status_vazio'::text as tipo, 'alerta'::text as sev, i.contrato, i.empresa, i.unidade, i.id as item_id, 'Item sem status' as detalhe from it i where i.status is null
    union all select 'modo_vazio', 'alerta', i.contrato, i.empresa, i.unidade, i.id, 'Item ativo sem modo de cobrança (valor ' || coalesce(i.produto, 'sem produto') || ')' from it i where i.status = 'ATIVO' and i.modo is null
    union all select 'modo_descontinuado', 'alerta', i.contrato, i.empresa, i.unidade, i.id, 'Modo PLACA/COLABORADOR foi descontinuado: reclassificar' from it i where i.status = 'ATIVO' and i.modo = 'PLACA/COLABORADOR'
    union all select 'produto_vazio', 'alerta', i.contrato, i.empresa, i.unidade, i.id, 'Item ativo sem código de produto (SRV)' from it i where i.status = 'ATIVO' and i.codigo_produto is null and coalesce(i.modo, '') <> 'SEM COBRANÇA'
    union all select 'modo_incorreto', 'alerta', i.contrato, i.empresa, i.unidade, i.id,
           'Modo PLACA-FAIXA sem faixas, mas com valor por placa (R$ ' || public.fat_brl(i.placa_fixo) || '): trocar o modo para PLACA-FIXO' from it i
     where i.status = 'ATIVO' and i.modo = 'PLACA-FAIXA' and i.fx1_valor is null and coalesce(i.placa_fixo, 0) > 0
    union all select 'faixa_concentrada', 'info', i.contrato, i.empresa, i.unidade, i.id,
           'Preço cadastrado só nesta unidade; ' || sp.n_sem || ' outra(s) unidade(s) do mesmo contrato e serviço têm placas e estão sem preço. Se a cobrança é pela soma das placas, marque “somar placas” nos itens'
      from pr join sp on sp.contrato = pr.contrato and sp.codigo_produto is not distinct from pr.codigo_produto join it i on i.id = pr.ref_id
    union all select 'sem_preco', case when coalesce(i.uso_placas, 0) > 0 or i.modo in ('VALOR FIXO', 'POR KIT') then 'alerta' else 'info' end, i.contrato, i.empresa, i.unidade, i.id,
           'Item ativo (' || i.modo || ') sem o preço necessário no cadastro' from it i
      left join pr on pr.contrato = i.contrato and pr.codigo_produto is not distinct from i.codigo_produto
     where pr.ref_id is null and i.status = 'ATIVO' and not i.soma_grupo and ((i.modo = 'PLACA-FAIXA' and i.fx1_valor is null and coalesce(i.placa_fixo, 0) = 0) or (i.modo = 'PLACA-FIXO' and coalesce(i.placa_fixo, 0) = 0)
            or (i.modo = 'VALOR FIXO' and coalesce(i.valor_fixo, 0) = 0) or (i.modo = 'POR KIT' and (coalesce(i.kit_valor, 0) = 0 or coalesce(i.kit_qtd, 0) = 0)))
    union all select 'sem_contrato', 'alerta', i.contrato, i.empresa, i.unidade, i.id, 'Item ativo sem nº de contrato do Omie' from it i where i.status = 'ATIVO' and (i.contrato is null)
    union all select 'contrato_inexistente', 'alerta', i.contrato, i.empresa, i.unidade, i.id, 'Contrato ' || i.contrato || ' não existe nos contratos importados do Omie' from it i
     where i.status = 'ATIVO' and i.contrato is not null and not exists (select 1 from public.contratos k where k.numero = i.contrato)
    union all select 'contrato_nao_ativo', 'alerta', i.contrato, i.empresa, i.unidade, i.id, 'Item ativo em contrato ' || lower(k.situacao) || ' no Omie' from it i join public.contratos k on k.numero = i.contrato
     where i.status = 'ATIVO' and k.situacao <> 'Ativo'
    union all select 'inicio_futuro', 'info', i.contrato, i.empresa, i.unidade, i.id, 'Início da cobrança em ' || to_char(i.inicio_cobranca, 'DD/MM/YYYY') || ': ainda não fatura' from it i, c where i.status = 'ATIVO' and i.inicio_cobranca > c.fim
    union all select 'duplicidade', 'info', i.contrato, i.empresa, i.unidade, i.id, 'Há ' || d.n || ' itens ativos iguais (unidade, serviço e modo): conferir duplicidade' from it i join dup d on d.cod_unidade = i.cod_unidade and d.codigo_produto is not distinct from i.codigo_produto and d.modo is not distinct from i.modo where i.status = 'ATIVO'
    union all select 'obs_regra', 'info', i.contrato, i.empresa, i.unidade, i.id, 'Observação indica regra (' || left(i.observacao, 70) || '): conferir se está no cadastro (soma de placas ou desconto)' from it i
     where i.status = 'ATIVO' and not i.revisado and i.observacao ~* '(desconto|isen[cç]|cortesia|gratuit)' and i.desconto_pct is null
    union all select 'soma_placas_obs', 'info', i.contrato, i.empresa, i.unidade, i.id, 'Observação pede soma de placas, mas o item não está marcado para somar' from it i
     where i.status = 'ATIVO' and not i.soma_grupo and i.observacao ~* '(some|soma|somar|somando)[^.]{0,45}placas'
    -- uso × cadastro
    union all select 'ativo_sem_uso', 'alerta', i.contrato, i.empresa, i.unidade, i.id, 'Item ativo (' || i.modo || ') sem a unidade no consolidado do mês: placas desconhecidas' from it i
     where i.status = 'ATIVO' and not i.tem_uso and i.modo in ('PLACA-FAIXA', 'PLACA-FIXO')
    union all select 'ativo_placas_zero', 'info', i.contrato, i.empresa, i.unidade, i.id, 'Item ativo (' || i.modo || ') com 0 placas no mês' from it i
     where i.status = 'ATIVO' and i.tem_uso and coalesce(i.uso_placas, 0) = 0 and i.modo in ('PLACA-FAIXA', 'PLACA-FIXO')
    union all select 'ativo_fora_operacao', 'alerta', i.contrato, i.empresa, i.unidade, i.id, 'Opslog marca a unidade como ' || i.usada_para || ', mas o item está ATIVO e cobrando' from it i
     where i.status = 'ATIVO' and i.tem_uso and i.usada_para is not null and i.usada_para <> 'OPERACIONAL'
    union all select 'uso_sem_cobranca', case when i.status in ('EM TESTES', 'SUSPENSO') then 'alerta' else 'info' end, i.contrato, i.empresa, i.unidade, i.id,
           'Unidade operacional com ' || i.uso_placas || ' placas, mas o item está ' || coalesce(i.status, 'sem status') || ': ' ||
           case i.status
             when 'SUSPENSO' then 'confirmar se o contrato continua bloqueado de fato; se voltou a operar, reativar (ATIVO); se não, INATIVO'
             when 'INATIVO' then 'verificar o contrato; se for cancelamento, conferir o prazo de aviso prévio e, se já passou, avisar o CX'
             when 'CANCELADO' then 'verificar o prazo de aviso prévio do cancelamento e, se já passou, avisar o CX'
             when 'EM TESTES' then 'decidir caso a caso se já entra na cobrança; se sim, mudar para ATIVO'
             else 'conferir se já deve entrar na cobrança' end
      from it i
     where i.tem_uso and i.usada_para = 'OPERACIONAL' and coalesce(i.uso_placas, 0) > 0 and i.status in ('INATIVO', 'EM TESTES', 'SUSPENSO', 'IMPLANTAÇÃO', 'CANCELADO')
       and not exists (select 1 from public.fat_itens o where o.cod_empresa = i.cod_empresa and o.cod_unidade = i.cod_unidade and o.status = 'ATIVO')
       and i.id = (select min(o.id) from public.fat_itens o where o.cod_empresa = i.cod_empresa and o.cod_unidade = i.cod_unidade)
    union all select 'unidade_nova', case when coalesce(u.usada_para, '') = 'OPERACIONAL' and coalesce(u.placas, 0) > 0 then 'alerta' else 'info' end, null, u.empresa, u.unidade, null::bigint,
           'Unidade do Opslog (' || coalesce(u.placas, 0) || ' placas, ' || coalesce(u.usada_para, '?') || ') que não está no cadastro: cadastrar com os serviços contratados, alinhando antes com o Atendimento qual módulo a unidade usa'
      from public.fat_uso u, c where u.competencia = c.comp
       and not exists (select 1 from public.fat_itens i where i.cod_empresa = u.cod_empresa and i.cod_unidade = u.cod_unidade)
    union all select 'divergencia_prova', 'info', k.contrato, k.cliente, 'contrato', null::bigint, 'Prova real digitada na planilha R$ ' || public.fat_brl(k.prova_real) || ' × calculado pelo ProFin R$ ' || public.fat_brl(k.valor_novo)
      from public.vw_fat_contratos k, c where k.competencia = c.comp and k.prova_real > 0 and abs(k.valor_novo - k.prova_real) > 1 and k.pendentes_manuais = 0
    union all select 'manual_pendente', 'alerta', l.contrato, l.empresa, l.unidade, l.item_id, 'Linha manual (' || coalesce(l.projeto_omie, l.modo) || ') sem valor no ciclo; referência calculada R$ ' || public.fat_brl(l.valor_calc)
      from public.vw_fat_linhas l, c where l.competencia = c.comp and l.pendente_manual)
  select e.tipo || ':' || coalesce(e.item_id::text, e.empresa || '/' || e.unidade), e.tipo, e.sev, e.contrato, e.empresa, e.unidade, e.item_id, e.detalhe,
         (r.chave is not null), r.status, r.nota
    from ex e left join public.fat_revisoes r on r.competencia = (select comp from c) and r.chave = e.tipo || ':' || coalesce(e.item_id::text, e.empresa || '/' || e.unidade)
   -- ordem total: a leitura em páginas de 1.000 linhas (limite do PostgREST) não pode repetir nem pular exceções
   order by e.tipo, 1, e.detalhe
$$;

revoke all on all tables    in schema public from anon;
revoke all on all functions in schema public from anon;
revoke all on all functions in schema public from public;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage, select on all sequences in schema public to authenticated;
grant execute on all functions in schema public to authenticated;
revoke execute on function public._renovacao_set_etapa(text, date, text, boolean, text) from authenticated;
revoke execute on function public.fat_itens_historico_trg() from authenticated;

notify pgrst, 'reload schema';
