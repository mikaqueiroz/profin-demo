-- ProFin — atualização 0046 (faturamento PoC: cálculo por contrato, comparativo com o mês anterior e exceções de cadastro). Para bancos que JÁ rodaram 0045. Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0046 — Faturamento (PoC): cálculo do faturamento por contrato, comparado ao mês anterior, com exceções de cadastro.
-- Substitui a planilha “Controle de faturamento” no que ela tem de cálculo e conferência. NÃO escreve no Omie: a saída é o relatório
-- por contrato (o que muda no contrato do Omie no ciclo) e a lista de exceções para corrigir o cadastro.
--
-- Modelo:
--   fat_itens   cadastro mestre (aba BASE): uma linha por unidade × serviço, com status, modo de cobrança, preços e faixas; corrigível no ProFin.
--   fat_uso     uso do mês por unidade (Consolidado do Opslog): placas e usuários do controle de jornada, por competência.
--   fat_hist    linhas de abas mensais da planilha (mês anterior e a planilha do próprio mês, para conferência em paralelo).
--   fat_linhas  resultado do cálculo por item e competência (memória de cálculo, faixa, valor, comparativo com o mês anterior).
--   fat_ajustes valor manual por item e competência (obrigatório nas linhas de Validação, Projeto 30- e Colaborador).
--   fat_revisoes exceções marcadas como revisadas ou ignoradas.
-- Regras: só status ATIVO cobra (EM TESTES, SUSPENSO, INATIVO, APOIO e CANCELADO não); PLACA-FAIXA: a faixa é a primeira cujo limite é maior ou igual
-- às placas; a faixa 1 é o piso fixo (cobrado mesmo com 0 placas) e as seguintes valem por placa sobre o total; itens com “soma placas” somam as placas
-- das unidades do mesmo contrato e serviço e cobram uma vez. Pode ser rodado de novo sem erro.

create table if not exists public.fat_itens (
  id                  bigint generated always as identity primary key,
  chave               text not null unique,                    -- cod_empresa|cod_unidade|código do produto|nº da ocorrência
  projeto_omie        text,                                    -- Constante | Variável | Pré Nota | Validação | Projeto 30-
  contrato            text,                                    -- nº do contrato no Omie (contratos.numero)
  cod_empresa         int,
  empresa             text,
  cod_unidade         int,
  unidade             text,
  status              text check (status is null or status in ('ATIVO', 'INATIVO', 'IMPLANTAÇÃO', 'APOIO', 'EM TESTES', 'SUSPENSO', 'CANCELADO')),
  pre_nota            boolean,
  boleto              boolean,
  em_cobranca         boolean,
  inicio_cobranca     date,
  data_contrato       date,
  pipedrive           text,
  modo                text,                                    -- VALOR FIXO | PLACA-FIXO | PLACA-FAIXA | POR KIT | COLABORADOR | SEM COBRANÇA | PLACA/COLABORADOR
  codigo_produto      text,
  produto             text,
  valor_fixo          numeric(14, 2),
  placa_fixo          numeric(14, 4),
  fx1_qtd numeric, fx1_valor numeric(14, 4), fx2_qtd numeric, fx2_valor numeric(14, 4), fx3_qtd numeric, fx3_valor numeric(14, 4),
  fx4_qtd numeric, fx4_valor numeric(14, 4), fx5_qtd numeric, fx5_valor numeric(14, 4),
  kit_valor           numeric(14, 2),
  kit_qtd             numeric(10, 2),
  soma_grupo          boolean not null default false,          -- soma as placas das unidades do mesmo contrato e serviço
  desconto_pct        numeric(6, 4),
  desconto_inicio     date,
  desconto_fim        date,
  observacao          text,
  cancelamento_data   date,
  cancelamento_motivo text,
  cancelamento_obs    text,
  revisado            boolean not null default false,
  editado_em          timestamptz,
  editado_por         uuid,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  updated_by          uuid
);
create index if not exists fat_itens_contrato_idx on public.fat_itens (contrato);
create index if not exists fat_itens_unidade_idx on public.fat_itens (cod_empresa, cod_unidade);

create table if not exists public.fat_uso (
  competencia        date not null check (competencia = date_trunc('month', competencia)::date),
  cod_empresa        int not null,
  cod_unidade        int not null,
  empresa            text,
  unidade            text,
  usada_para         text,
  placas             int,
  colaboradores      int,                                      -- usuários do controle de jornada
  colab_cadastrados  int,                                      -- colaboradores ativos do arquivo de colaboradores (informativo)
  arquivo            text,
  primary key (competencia, cod_empresa, cod_unidade)
);

create table if not exists public.fat_hist (
  id             bigint generated always as identity primary key,
  competencia    date not null,
  origem         text not null default 'planilha',
  chave          text not null,
  contrato       text,
  cod_empresa    int,
  cod_unidade    int,
  codigo_produto text,
  status         text,
  modo           text,
  placas         numeric,
  colab          numeric,
  valor_total    numeric(14, 2),
  prova_real     numeric(14, 2),
  faixa          text
);
create index if not exists fat_hist_idx on public.fat_hist (competencia, origem, chave);

create table if not exists public.fat_linhas (
  competencia     date not null,
  item_id         bigint not null references public.fat_itens (id) on delete cascade,
  contrato        text,
  cod_empresa     int,
  cod_unidade     int,
  empresa         text,
  unidade         text,
  status          text,
  projeto_omie    text,
  modo            text,
  codigo_produto  text,
  produto         text,
  cobra           boolean not null default false,
  tipo_valor      text not null,                               -- calculado | manual | sem_cobranca
  tem_uso         boolean not null default false,
  placas          numeric,
  colaboradores   numeric,
  faixa           text,
  valor_calc      numeric(14, 2) not null default 0,
  memoria         text,
  ref_item_id     bigint,                                      -- item que carrega a cobrança de um grupo de soma de placas
  placas_ant      numeric,
  faixa_ant       text,
  valor_ant       numeric(14, 2),
  status_ant      text,
  hist_ant        boolean not null default false,        -- há planilha do mês anterior importada (sem ela não dá para dizer que um item é novo)
  valor_planilha  numeric(14, 2),
  calculado_em    timestamptz not null default now(),
  primary key (competencia, item_id)
);
create index if not exists fat_linhas_contrato_idx on public.fat_linhas (competencia, contrato);

create table if not exists public.fat_ajustes (
  competencia  date not null,
  item_id      bigint not null references public.fat_itens (id) on delete cascade,
  valor        numeric(14, 2) not null,
  motivo       text,
  por          uuid,
  em           timestamptz not null default now(),
  primary key (competencia, item_id)
);

create table if not exists public.fat_revisoes (
  competencia  date not null,
  chave        text not null,
  status       text not null check (status in ('revisado', 'ignorado')),
  nota         text,
  por          uuid,
  em           timestamptz not null default now(),
  primary key (competencia, chave)
);

alter table public.fat_itens     enable row level security;
alter table public.fat_uso       enable row level security;
alter table public.fat_hist      enable row level security;
alter table public.fat_linhas    enable row level security;
alter table public.fat_ajustes   enable row level security;
alter table public.fat_revisoes  enable row level security;
do $$
declare t text;
begin
  foreach t in array array['fat_itens', 'fat_uso', 'fat_hist', 'fat_linhas', 'fat_ajustes', 'fat_revisoes'] loop
    execute format('drop policy if exists %I on public.%I', t || '_select', t);
    execute format('create policy %I on public.%I for select to authenticated using ((select public.is_member()))', t || '_select', t);
  end loop;
end $$;

drop trigger if exists trg_updated_fat_itens on public.fat_itens;
create trigger trg_updated_fat_itens before update on public.fat_itens for each row execute function public.set_updated();
-- trilha de auditoria só das correções feitas no ProFin (a importação não gera linha de auditoria)
drop trigger if exists trg_audit_fat_itens on public.fat_itens;
create trigger trg_audit_fat_itens after update on public.fat_itens for each row
  when (new.editado_em is distinct from old.editado_em) execute function public.audit_trigger('id');

-- ── Importações ─────────────────────────────────────────────────────────────

-- Cadastro mestre (aba BASE), em lotes. Itens corrigidos no ProFin (editado_em) não são sobrescritos.
create or replace function public.importar_fat_itens(p_linhas jsonb, p_arquivo text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_n int; v_novos int; v_pulados int;
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para importar o cadastro do faturamento.' using errcode = '42501'; end if;
  if p_linhas is null or jsonb_typeof(p_linhas) <> 'array' or jsonb_array_length(p_linhas) = 0 then raise exception 'O lote do cadastro está vazio.'; end if;
  select count(*) into v_n from jsonb_array_elements(p_linhas);
  select count(*) into v_novos from jsonb_to_recordset(p_linhas) as x(chave text) where not exists (select 1 from public.fat_itens i where i.chave = x.chave);
  select count(*) into v_pulados from jsonb_to_recordset(p_linhas) as x(chave text) join public.fat_itens i on i.chave = x.chave and i.editado_em is not null;
  insert into public.fat_itens as i (chave, projeto_omie, contrato, cod_empresa, empresa, cod_unidade, unidade, status, pre_nota, boleto, em_cobranca, inicio_cobranca, data_contrato, pipedrive,
         modo, codigo_produto, produto, valor_fixo, placa_fixo, fx1_qtd, fx1_valor, fx2_qtd, fx2_valor, fx3_qtd, fx3_valor, fx4_qtd, fx4_valor, fx5_qtd, fx5_valor,
         kit_valor, kit_qtd, soma_grupo, observacao, cancelamento_data, cancelamento_motivo, cancelamento_obs)
  select x.chave, x.projeto_omie, x.contrato, x.cod_empresa, x.empresa, x.cod_unidade, x.unidade, x.status, x.pre_nota, x.boleto, x.em_cobranca, x.inicio_cobranca, x.data_contrato, x.pipedrive,
         x.modo, x.codigo_produto, x.produto, x.valor_fixo, x.placa_fixo, x.fx1_qtd, x.fx1_valor, x.fx2_qtd, x.fx2_valor, x.fx3_qtd, x.fx3_valor, x.fx4_qtd, x.fx4_valor, x.fx5_qtd, x.fx5_valor,
         x.kit_valor, x.kit_qtd, coalesce(x.soma_grupo, false), x.observacao, x.cancelamento_data, x.cancelamento_motivo, x.cancelamento_obs
    from jsonb_to_recordset(p_linhas) as x(chave text, projeto_omie text, contrato text, cod_empresa int, empresa text, cod_unidade int, unidade text, status text, pre_nota boolean, boleto boolean,
         em_cobranca boolean, inicio_cobranca date, data_contrato date, pipedrive text, modo text, codigo_produto text, produto text, valor_fixo numeric, placa_fixo numeric,
         fx1_qtd numeric, fx1_valor numeric, fx2_qtd numeric, fx2_valor numeric, fx3_qtd numeric, fx3_valor numeric, fx4_qtd numeric, fx4_valor numeric, fx5_qtd numeric, fx5_valor numeric,
         kit_valor numeric, kit_qtd numeric, soma_grupo boolean, observacao text, cancelamento_data date, cancelamento_motivo text, cancelamento_obs text)
  on conflict (chave) do update set
    projeto_omie = excluded.projeto_omie, contrato = excluded.contrato, empresa = excluded.empresa, unidade = excluded.unidade, status = excluded.status, pre_nota = excluded.pre_nota,
    boleto = excluded.boleto, em_cobranca = excluded.em_cobranca, inicio_cobranca = excluded.inicio_cobranca, data_contrato = excluded.data_contrato, pipedrive = excluded.pipedrive,
    modo = excluded.modo, produto = excluded.produto, valor_fixo = excluded.valor_fixo, placa_fixo = excluded.placa_fixo,
    fx1_qtd = excluded.fx1_qtd, fx1_valor = excluded.fx1_valor, fx2_qtd = excluded.fx2_qtd, fx2_valor = excluded.fx2_valor, fx3_qtd = excluded.fx3_qtd, fx3_valor = excluded.fx3_valor,
    fx4_qtd = excluded.fx4_qtd, fx4_valor = excluded.fx4_valor, fx5_qtd = excluded.fx5_qtd, fx5_valor = excluded.fx5_valor,
    kit_valor = excluded.kit_valor, kit_qtd = excluded.kit_qtd, soma_grupo = excluded.soma_grupo, observacao = excluded.observacao,
    cancelamento_data = excluded.cancelamento_data, cancelamento_motivo = excluded.cancelamento_motivo, cancelamento_obs = excluded.cancelamento_obs
   where i.editado_em is null;
  return jsonb_build_object('linhas', v_n, 'novos', v_novos, 'mantidos_por_correcao', v_pulados);
end $$;

-- Uso do mês por unidade (Consolidado do Opslog). Substitui o uso da competência.
create or replace function public.importar_fat_uso(p_competencia date, p_linhas jsonb, p_arquivo text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_comp date := date_trunc('month', p_competencia)::date; v_n int;
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para importar o uso do faturamento.' using errcode = '42501'; end if;
  if p_linhas is null or jsonb_typeof(p_linhas) <> 'array' or jsonb_array_length(p_linhas) = 0 then raise exception 'O consolidado está vazio.'; end if;
  delete from public.fat_uso where competencia = v_comp;
  insert into public.fat_uso (competencia, cod_empresa, cod_unidade, empresa, unidade, usada_para, placas, colaboradores, arquivo)
  select v_comp, x.cod_empresa, x.cod_unidade, max(x.empresa), max(x.unidade), max(x.usada_para), sum(x.placas)::int, sum(x.colaboradores)::int, p_arquivo
    from jsonb_to_recordset(p_linhas) as x(cod_empresa int, empresa text, cod_unidade int, unidade text, usada_para text, placas int, colaboradores int)
   group by x.cod_empresa, x.cod_unidade;
  get diagnostics v_n = row_count;
  return jsonb_build_object('competencia', v_comp, 'unidades', v_n);
end $$;

-- Colaboradores ativos por empresa e unidade (nomes), informativo para o serviço de controle de jornada.
create or replace function public.importar_fat_colaboradores(p_competencia date, p_linhas jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_comp date := date_trunc('month', p_competencia)::date; v_n int;
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para importar colaboradores.' using errcode = '42501'; end if;
  update public.fat_uso u set colab_cadastrados = null where u.competencia = v_comp;
  update public.fat_uso u set colab_cadastrados = c.ativos
    from (select lower(trim(empresa)) as e, lower(trim(unidade)) as un, sum(ativos)::int as ativos from jsonb_to_recordset(p_linhas) as x(empresa text, unidade text, ativos int) group by 1, 2) c
   where u.competencia = v_comp and lower(trim(u.empresa)) = c.e and lower(trim(u.unidade)) = c.un;
  get diagnostics v_n = row_count;
  return jsonb_build_object('unidades_com_colaboradores', v_n);
end $$;

-- Linhas de uma aba mensal da planilha (mês anterior ou a planilha do mês), em lotes. p_limpar apaga a competência/origem antes do 1º lote.
create or replace function public.importar_fat_hist(p_competencia date, p_linhas jsonb, p_limpar boolean default false, p_origem text default 'planilha') returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_comp date := date_trunc('month', p_competencia)::date; v_n int;
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para importar a planilha do faturamento.' using errcode = '42501'; end if;
  if p_limpar then delete from public.fat_hist where competencia = v_comp and origem = p_origem; end if;
  insert into public.fat_hist (competencia, origem, chave, contrato, cod_empresa, cod_unidade, codigo_produto, status, modo, placas, colab, valor_total, prova_real, faixa)
  select v_comp, p_origem, x.chave, x.contrato, x.cod_empresa, x.cod_unidade, x.codigo_produto, x.status, x.modo, x.placas, x.colab, x.valor_total, x.prova_real, x.faixa
    from jsonb_to_recordset(p_linhas) as x(chave text, contrato text, cod_empresa int, cod_unidade int, codigo_produto text, status text, modo text, placas numeric, colab numeric, valor_total numeric, prova_real numeric, faixa text);
  get diagnostics v_n = row_count;
  return jsonb_build_object('competencia', v_comp, 'linhas', v_n);
end $$;

-- ── Motor de cálculo ────────────────────────────────────────────────────────

-- Valor em reais no formato brasileiro (1234,50) para as mensagens do cálculo.
create or replace function public.fat_brl(p numeric) returns text language sql immutable as $$ select replace(to_char(coalesce(p, 0), 'FM999999990.00'), '.', ',') $$;

create or replace function public.fat_valor(
  p_modo text, p_valor_fixo numeric, p_placa_fixo numeric,
  p_fx1q numeric, p_fx1v numeric, p_fx2q numeric, p_fx2v numeric, p_fx3q numeric, p_fx3v numeric, p_fx4q numeric, p_fx4v numeric, p_fx5q numeric, p_fx5v numeric,
  p_kit_valor numeric, p_kit_qtd numeric, p_placas numeric)
returns table (valor numeric, faixa text, memoria text)
language sql immutable as $$
  with pl as (select coalesce(p_placas, 0) as n),
  fx as (
    select f.n, f.qtd, f.valor
      from (values (1, p_fx1q, p_fx1v), (2, p_fx2q, p_fx2v), (3, p_fx3q, p_fx3v), (4, p_fx4q, p_fx4v), (5, p_fx5q, p_fx5v)) as f(n, qtd, valor), pl
     where f.valor is not null and f.qtd is not null
     order by (f.qtd >= pl.n) desc, case when f.qtd >= pl.n then f.n else -f.n end
     limit 1)
  select case p_modo
           when 'VALOR FIXO'   then round(coalesce(p_valor_fixo, 0), 2)
           when 'PLACA-FIXO'   then round((select n from pl) * coalesce(p_placa_fixo, 0), 2)
           when 'POR KIT'      then round(coalesce(p_kit_valor, 0) * coalesce(p_kit_qtd, 0), 2)
           when 'PLACA-FAIXA'  then (select case when fx.n = 1 then round(fx.valor, 2) else round((select n from pl) * fx.valor, 2) end from fx)
           else 0 end,
         case when p_modo = 'PLACA-FAIXA' then (select 'FX' || fx.n from fx) end,
         case p_modo
           when 'VALOR FIXO'  then 'Valor fixo mensal'
           when 'PLACA-FIXO'  then (select n from pl)::text || ' placas × R$ ' || public.fat_brl(coalesce(p_placa_fixo, 0))
           when 'POR KIT'     then coalesce(p_kit_qtd, 0)::text || ' kit(s) × R$ ' || public.fat_brl(coalesce(p_kit_valor, 0))
           when 'PLACA-FAIXA' then (select case when fx.n = 1 then 'FX1 (piso fixo, até ' || fx.qtd::int || ' placas)'
                                                else 'FX' || fx.n || ': ' || (select n from pl)::text || ' placas × R$ ' || public.fat_brl(fx.valor) end from fx)
           else 'Sem cobrança' end
$$;

-- Calcula o faturamento da competência para todos os itens e grava em fat_linhas (substitui o cálculo anterior).
-- O mês anterior é recalculado com as placas do consolidado do mês anterior (já guardado no ProFin) e os preços de hoje: a diferença mostra o efeito do USO (mudança de faixa ou de placas). Sem o consolidado do mês anterior, a comparação de uso fica em branco.
-- Preço, desconto e aditivo aparecem na comparação do contrato com o valor atual do Omie.
create or replace function public.fat_calcular(p_competencia date) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_comp date := date_trunc('month', p_competencia)::date;
  v_fim  date := (date_trunc('month', p_competencia) + interval '1 month')::date - 1;
  v_ant  date := (date_trunc('month', p_competencia) - interval '1 month')::date;
  v_n int; v_uso int; v_uso_ant boolean; v_hist_ant boolean;
begin
  if auth.uid() is not null and not public.has_role('admin', 'analista') then raise exception 'Sem permissão para calcular o faturamento.' using errcode = '42501'; end if;
  select count(*) into v_uso from public.fat_uso where competencia = v_comp;
  select exists (select 1 from public.fat_uso where competencia = v_ant) into v_uso_ant;
  select exists (select 1 from public.fat_hist where competencia = v_ant and origem = 'planilha') into v_hist_ant;
  if v_uso = 0 then raise exception 'Importe o consolidado do mês % antes de calcular.', to_char(v_comp, 'MM/YYYY'); end if;
  delete from public.fat_linhas where competencia = v_comp;
  insert into public.fat_linhas (competencia, item_id, contrato, cod_empresa, cod_unidade, empresa, unidade, status, projeto_omie, modo, codigo_produto, produto, cobra, tipo_valor, tem_uso,
                                 placas, colaboradores, faixa, valor_calc, memoria, ref_item_id, placas_ant, faixa_ant, valor_ant, status_ant, hist_ant, valor_planilha)
  with base as (
    select i.*, u.placas as uso_placas, u.colaboradores as uso_colab, (u.cod_unidade is not null) as tem_uso,
           ua.placas as ua_placas, h.status as h_status, h.valor_total as h_valor, (h.chave is not null) as tem_hist, v_uso_ant as uso_ant_existe,
           hp.status as hp_status, hp.valor_total as hp_valor,
           (i.status = 'ATIVO' and (i.inicio_cobranca is null or i.inicio_cobranca <= v_fim)) as cobra,
           case when i.modo = 'PLACA-FAIXA' and i.fx1_valor is null and coalesce(i.placa_fixo, 0) > 0 then 'PLACA-FIXO' else i.modo end as modo_calc
      from public.fat_itens i
      left join public.fat_uso u  on u.competencia = v_comp and u.cod_empresa = i.cod_empresa and u.cod_unidade = i.cod_unidade
      left join public.fat_uso ua on ua.competencia = v_ant and ua.cod_empresa = i.cod_empresa and ua.cod_unidade = i.cod_unidade
      left join public.fat_hist h  on h.competencia = v_ant  and h.origem = 'planilha' and h.chave = i.chave
      left join public.fat_hist hp on hp.competencia = v_comp and hp.origem = 'planilha' and hp.chave = i.chave
  ),
  gi as (
    select distinct on (contrato, codigo_produto, cod_unidade) contrato, codigo_produto, cod_unidade, uso_placas, ua_placas
      from base where soma_grupo and cobra and contrato is not null order by contrato, codigo_produto, cod_unidade, id
  ),
  gs as (
    select contrato, codigo_produto, sum(coalesce(uso_placas, 0)) as pg, sum(coalesce(ua_placas, 0)) as pga from gi group by contrato, codigo_produto
  ),
  gr as (
    select distinct on (contrato, codigo_produto) contrato, codigo_produto, id as ref_id
      from base where soma_grupo and cobra and contrato is not null
     order by contrato, codigo_produto, (fx1_valor is null and valor_fixo is null and placa_fixo is null), id
  ),
  calc as (
    select b.*, gr.ref_id,
           case when gr.ref_id is not null then gs.pg else b.uso_placas end as placas_calc,
           case when not b.uso_ant_existe then null when gr.ref_id is not null then gs.pga else coalesce(b.ua_placas, 0) end as placas_ant_calc,
           (gr.ref_id is not null and gr.ref_id <> b.id) as seguidor
      from base b
      left join gr on b.soma_grupo and b.cobra and gr.contrato = b.contrato and gr.codigo_produto is not distinct from b.codigo_produto
      left join gs on gs.contrato = gr.contrato and gs.codigo_produto is not distinct from gr.codigo_produto
  )
  select v_comp, c.id, c.contrato, c.cod_empresa, c.cod_unidade, c.empresa, c.unidade, c.status, c.projeto_omie, c.modo, c.codigo_produto, c.produto, c.cobra,
         case when not c.cobra then 'sem_cobranca'
              when lower(coalesce(c.projeto_omie, '')) like 'valida%' or lower(coalesce(c.projeto_omie, '')) like 'projeto 30%' or c.modo = 'COLABORADOR' then 'manual'
              else 'calculado' end,
         c.tem_uso, c.placas_calc, c.uso_colab,
         case when c.cobra and not c.seguidor then v.faixa end,
         case when not c.cobra or c.seguidor then 0
              when c.desconto_pct is not null and v_comp >= coalesce(date_trunc('month', c.desconto_inicio)::date, v_comp) and (c.desconto_fim is null or v_comp <= c.desconto_fim)
                then round(coalesce(v.valor, 0) * (1 - c.desconto_pct), 2)
              else coalesce(v.valor, 0) end,
         case when not c.cobra then 'Não cobra: status ' || coalesce(c.status, 'vazio')
              when c.seguidor then 'Somado ao item #' || c.ref_id || ' (soma de placas do contrato e serviço)'
              else v.memoria || case when c.modo_calc <> c.modo then ' (modo ' || c.modo || ' sem faixas: aplicado o valor por placa; corrigir o cadastro)' else '' end
                            || case when c.ref_id is not null then ' (soma de ' || c.placas_calc::int || ' placas do contrato e serviço)' else '' end
                            || case when c.desconto_pct is not null then ' · desconto ' || round(c.desconto_pct * 100, 1) || '%' else '' end end,
         c.ref_id,
         c.placas_ant_calc, case when c.cobra and not c.seguidor and c.h_status = 'ATIVO' and c.uso_ant_existe then va.faixa end,
         case when not c.tem_hist then null when c.h_status <> 'ATIVO' or c.seguidor then 0 when not c.uso_ant_existe then null else coalesce(va.valor, 0) end,
         c.h_status, v_hist_ant,
         case when c.hp_status = 'ATIVO' then coalesce(c.hp_valor, 0) end
    from calc c
    cross join lateral public.fat_valor(c.modo_calc, c.valor_fixo, c.placa_fixo, c.fx1_qtd, c.fx1_valor, c.fx2_qtd, c.fx2_valor, c.fx3_qtd, c.fx3_valor, c.fx4_qtd, c.fx4_valor, c.fx5_qtd, c.fx5_valor,
                                          c.kit_valor, c.kit_qtd, c.placas_calc) v
    cross join lateral public.fat_valor(c.modo_calc, c.valor_fixo, c.placa_fixo, c.fx1_qtd, c.fx1_valor, c.fx2_qtd, c.fx2_valor, c.fx3_qtd, c.fx3_valor, c.fx4_qtd, c.fx4_valor, c.fx5_qtd, c.fx5_valor,
                                          c.kit_valor, c.kit_qtd, c.placas_ant_calc) va;
  get diagnostics v_n = row_count;
  return jsonb_build_object('competencia', v_comp, 'linhas', v_n, 'uso_anterior', v_uso_ant);
end $$;

-- Valor manual de uma linha no ciclo (Validação, Projeto 30-, Colaborador) ou ajuste de qualquer linha. p_valor nulo remove o ajuste.
create or replace function public.fat_definir_ajuste(p_competencia date, p_item_id bigint, p_valor numeric, p_motivo text default null) returns void
language plpgsql security definer set search_path = public as $$
declare v_comp date := date_trunc('month', p_competencia)::date;
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para ajustar o faturamento.' using errcode = '42501'; end if;
  if p_valor is null then delete from public.fat_ajustes where competencia = v_comp and item_id = p_item_id; return; end if;
  if p_valor < 0 then raise exception 'O valor do ajuste não pode ser negativo.'; end if;
  insert into public.fat_ajustes (competencia, item_id, valor, motivo, por, em) values (v_comp, p_item_id, round(p_valor, 2), nullif(trim(coalesce(p_motivo, '')), ''), auth.uid(), now())
  on conflict (competencia, item_id) do update set valor = excluded.valor, motivo = excluded.motivo, por = excluded.por, em = excluded.em;
end $$;

-- Correção do cadastro no ProFin (campos permitidos); marca o item como corrigido para a reimportação não sobrescrever.
create or replace function public.fat_atualizar_item(p_id bigint, p_campos jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare r public.fat_itens;
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para corrigir o cadastro do faturamento.' using errcode = '42501'; end if;
  r := jsonb_populate_record(null::public.fat_itens, p_campos);
  update public.fat_itens i set
    status = case when p_campos ? 'status' then r.status else i.status end,
    modo = case when p_campos ? 'modo' then r.modo else i.modo end,
    projeto_omie = case when p_campos ? 'projeto_omie' then r.projeto_omie else i.projeto_omie end,
    contrato = case when p_campos ? 'contrato' then r.contrato else i.contrato end,
    codigo_produto = case when p_campos ? 'codigo_produto' then r.codigo_produto else i.codigo_produto end,
    produto = case when p_campos ? 'produto' then r.produto else i.produto end,
    inicio_cobranca = case when p_campos ? 'inicio_cobranca' then r.inicio_cobranca else i.inicio_cobranca end,
    valor_fixo = case when p_campos ? 'valor_fixo' then r.valor_fixo else i.valor_fixo end,
    placa_fixo = case when p_campos ? 'placa_fixo' then r.placa_fixo else i.placa_fixo end,
    fx1_qtd = case when p_campos ? 'fx1_qtd' then r.fx1_qtd else i.fx1_qtd end, fx1_valor = case when p_campos ? 'fx1_valor' then r.fx1_valor else i.fx1_valor end,
    fx2_qtd = case when p_campos ? 'fx2_qtd' then r.fx2_qtd else i.fx2_qtd end, fx2_valor = case when p_campos ? 'fx2_valor' then r.fx2_valor else i.fx2_valor end,
    fx3_qtd = case when p_campos ? 'fx3_qtd' then r.fx3_qtd else i.fx3_qtd end, fx3_valor = case when p_campos ? 'fx3_valor' then r.fx3_valor else i.fx3_valor end,
    fx4_qtd = case when p_campos ? 'fx4_qtd' then r.fx4_qtd else i.fx4_qtd end, fx4_valor = case when p_campos ? 'fx4_valor' then r.fx4_valor else i.fx4_valor end,
    fx5_qtd = case when p_campos ? 'fx5_qtd' then r.fx5_qtd else i.fx5_qtd end, fx5_valor = case when p_campos ? 'fx5_valor' then r.fx5_valor else i.fx5_valor end,
    kit_valor = case when p_campos ? 'kit_valor' then r.kit_valor else i.kit_valor end, kit_qtd = case when p_campos ? 'kit_qtd' then r.kit_qtd else i.kit_qtd end,
    soma_grupo = case when p_campos ? 'soma_grupo' then coalesce(r.soma_grupo, false) else i.soma_grupo end,
    desconto_pct = case when p_campos ? 'desconto_pct' then r.desconto_pct else i.desconto_pct end,
    desconto_inicio = case when p_campos ? 'desconto_inicio' then r.desconto_inicio else i.desconto_inicio end,
    desconto_fim = case when p_campos ? 'desconto_fim' then r.desconto_fim else i.desconto_fim end,
    observacao = case when p_campos ? 'observacao' then r.observacao else i.observacao end,
    revisado = case when p_campos ? 'revisado' then coalesce(r.revisado, false) else i.revisado end,
    editado_em = now(), editado_por = auth.uid()
   where i.id = p_id;
  if not found then raise exception 'Item % não encontrado.', p_id; end if;
end $$;

create or replace function public.fat_revisar(p_competencia date, p_chave text, p_status text, p_nota text default null) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão.' using errcode = '42501'; end if;
  if p_status is null then delete from public.fat_revisoes where competencia = date_trunc('month', p_competencia)::date and chave = p_chave; return; end if;
  insert into public.fat_revisoes (competencia, chave, status, nota, por, em) values (date_trunc('month', p_competencia)::date, p_chave, p_status, nullif(trim(coalesce(p_nota, '')), ''), auth.uid(), now())
  on conflict (competencia, chave) do update set status = excluded.status, nota = excluded.nota, por = excluded.por, em = excluded.em;
end $$;

-- ── Visões do relatório ─────────────────────────────────────────────────────

drop view if exists public.vw_fat_contratos;
drop view if exists public.vw_fat_linhas;

create view public.vw_fat_linhas with (security_invoker = true) as
with x as (
  select l.*, a.valor as ajuste_valor, a.motivo as ajuste_motivo,
         case when l.tipo_valor = 'manual' then a.valor when l.tipo_valor = 'sem_cobranca' then 0 else coalesce(a.valor, l.valor_calc) end as vf,
         (l.tipo_valor = 'manual' and a.valor is null) as pend
    from public.fat_linhas l
    left join public.fat_ajustes a on a.competencia = l.competencia and a.item_id = l.item_id
)
select x.*, x.vf as valor_final, x.pend as pendente_manual,
       case
         when x.tipo_valor = 'manual' then null
         when not x.cobra and coalesce(x.status_ant, '') <> 'ATIVO' then null
         when x.cobra and x.hist_ant and coalesce(x.status_ant, '') <> 'ATIVO' and coalesce(x.vf, 0) > 0 then 'novo'
         when coalesce(x.status_ant, '') = 'ATIVO' and not x.cobra then 'removido'
         when coalesce(x.status_ant, '') = 'ATIVO' and coalesce(x.vf, 0) = 0 and coalesce(x.valor_ant, 0) > 0 then 'removido'
         when x.cobra and nullif(trim(coalesce(x.faixa, '')), '') is not null and nullif(trim(coalesce(x.faixa_ant, '')), '') is not null and x.faixa <> x.faixa_ant then 'faixa'
         when x.cobra and abs(coalesce(x.vf, 0) - coalesce(x.valor_ant, 0)) > 0.01 and x.valor_ant is not null then 'valor'
       end as alteracao,
       (x.placas is distinct from x.placas_ant) as placas_mudou
  from x;

create view public.vw_fat_contratos with (security_invoker = true) as
with prova as (
  select h.competencia, h.contrato, max(h.prova_real) as prova_real
    from public.fat_hist h where h.origem = 'planilha' and h.prova_real > 0 group by h.competencia, h.contrato
), agg as (
  select v.competencia, v.contrato,
         max(v.empresa) as empresa,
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
       round(a.valor_novo - coalesce(p.prova_real, 0), 2) as diferenca_prova
  from agg a
  left join public.contratos k on k.numero = a.contrato
  left join public.clientes cl on cl.cnpj = k.cnpj
  left join prova p  on p.competencia = a.competencia and p.contrato = a.contrato
  left join prova pa on pa.competencia = (a.competencia - interval '1 month')::date and pa.contrato = a.contrato;

-- ── Exceções (cadastro e uso divergentes) ───────────────────────────────────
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
           'Unidade operacional com ' || i.uso_placas || ' placas, mas o item está ' || coalesce(i.status, 'sem status') from it i
     where i.tem_uso and i.usada_para = 'OPERACIONAL' and coalesce(i.uso_placas, 0) > 0 and i.status in ('INATIVO', 'EM TESTES', 'SUSPENSO', 'IMPLANTAÇÃO')
       and not exists (select 1 from public.fat_itens o where o.cod_empresa = i.cod_empresa and o.cod_unidade = i.cod_unidade and o.status = 'ATIVO')
       and i.id = (select min(o.id) from public.fat_itens o where o.cod_empresa = i.cod_empresa and o.cod_unidade = i.cod_unidade)
    union all select 'unidade_nova', 'alerta', null, u.empresa, u.unidade, null::bigint, 'Unidade do Opslog (' || u.placas || ' placas, ' || coalesce(u.usada_para, '?') || ') que não está no cadastro: cadastrar e alinhar com o Atendimento'
      from public.fat_uso u, c where u.competencia = c.comp and coalesce(u.usada_para, '') = 'OPERACIONAL' and coalesce(u.placas, 0) > 0
       and not exists (select 1 from public.fat_itens i where i.cod_empresa = u.cod_empresa and i.cod_unidade = u.cod_unidade)
    union all select 'divergencia_prova', 'info', k.contrato, k.cliente, 'contrato', null::bigint, 'Prova real digitada na planilha R$ ' || public.fat_brl(k.prova_real) || ' × calculado pelo ProFin R$ ' || public.fat_brl(k.valor_novo)
      from public.vw_fat_contratos k, c where k.competencia = c.comp and k.prova_real > 0 and abs(k.valor_novo - k.prova_real) > 1 and k.pendentes_manuais = 0
    union all select 'manual_pendente', 'alerta', l.contrato, l.empresa, l.unidade, l.item_id, 'Linha manual (' || coalesce(l.projeto_omie, l.modo) || ') sem valor no ciclo; referência calculada R$ ' || public.fat_brl(l.valor_calc)
      from public.vw_fat_linhas l, c where l.competencia = c.comp and l.pendente_manual)
  select e.tipo || ':' || coalesce(e.item_id::text, e.empresa || '/' || e.unidade), e.tipo, e.sev, e.contrato, e.empresa, e.unidade, e.item_id, e.detalhe,
         (r.chave is not null), r.status, r.nota
    from ex e left join public.fat_revisoes r on r.competencia = (select comp from c) and r.chave = e.tipo || ':' || coalesce(e.item_id::text, e.empresa || '/' || e.unidade)
$$;

-- Resumo do ciclo para a tela: o que já foi importado, quando foi calculado e o tamanho do relatório.
create or replace function public.fat_resumo(p_competencia date) returns jsonb
language sql stable as $$
  with c as (select date_trunc('month', p_competencia)::date as comp, (date_trunc('month', p_competencia) - interval '1 month')::date as ant),
  u  as (select count(*) as unidades, coalesce(sum(placas), 0) as placas, max(arquivo) as arquivo, count(*) filter (where colab_cadastrados is not null) as com_colab from public.fat_uso, c where competencia = c.comp),
  ua as (select count(*) as unidades, max(arquivo) as arquivo from public.fat_uso, c where competencia = c.ant),
  i  as (select count(*) as itens, count(*) filter (where status = 'ATIVO') as ativos, count(*) filter (where editado_em is not null) as corrigidos, count(*) filter (where soma_grupo) as soma_grupo from public.fat_itens),
  l  as (select count(*) as linhas, max(calculado_em) as calculado_em from public.fat_linhas, c where competencia = c.comp),
  k  as (select count(*) as contratos,
                count(*) filter (where qtd_alteradas > 0) as com_alteracao_uso,
                count(*) filter (where abs(diferenca_referencia) > 0.5) as com_diferenca,
                count(*) filter (where qtd_alteradas > 0 or abs(diferenca_referencia) > 0.5 or pendentes_manuais > 0) as alterados,
                coalesce(sum(valor_novo), 0) as novo, coalesce(sum(valor_referencia), 0) as referencia, coalesce(sum(valor_planilha), 0) as planilha,
                coalesce(sum(pendentes_manuais), 0) as pendentes, count(*) filter (where prova_real > 0 and abs(valor_novo - prova_real) > 1) as divergem_prova
           from public.vw_fat_contratos, c where competencia = c.comp),
  ex as (select count(*) filter (where severidade = 'alerta' and not revisada) as alertas, count(*) filter (where severidade = 'info' and not revisada) as infos, count(*) filter (where revisada) as revisadas from public.fat_excecoes((select comp from c))),
  h  as (select exists (select 1 from public.fat_hist, c where competencia = c.ant) as hist_anterior, exists (select 1 from public.fat_hist, c where competencia = c.comp) as hist_atual)
  select jsonb_build_object(
    'competencia', c.comp, 'anterior', c.ant,
    'uso', jsonb_build_object('unidades', u.unidades, 'placas', u.placas, 'arquivo', u.arquivo, 'com_colaboradores', u.com_colab),
    'uso_anterior', jsonb_build_object('unidades', ua.unidades, 'arquivo', ua.arquivo),
    'itens', jsonb_build_object('total', i.itens, 'ativos', i.ativos, 'corrigidos', i.corrigidos, 'soma_grupo', i.soma_grupo),
    'calculo', jsonb_build_object('linhas', l.linhas, 'calculado_em', l.calculado_em),
    'contratos', jsonb_build_object('total', k.contratos, 'alterados', k.alterados, 'com_alteracao_uso', k.com_alteracao_uso, 'com_diferenca', k.com_diferenca,
                                    'valor_novo', round(k.novo, 2), 'valor_referencia', round(k.referencia, 2), 'valor_planilha', round(k.planilha, 2), 'pendentes_manuais', k.pendentes, 'divergem_prova', k.divergem_prova),
    'excecoes', jsonb_build_object('alertas', ex.alertas, 'infos', ex.infos, 'revisadas', ex.revisadas),
    'planilha', jsonb_build_object('anterior', h.hist_anterior, 'atual', h.hist_atual))
    from c, u, ua, i, l, k, ex, h;
$$;

revoke all on all tables    in schema public from anon;
revoke all on all functions in schema public from anon;
revoke all on all functions in schema public from public;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage, select on all sequences in schema public to authenticated;
grant execute on all functions in schema public to authenticated;
revoke execute on function public._renovacao_set_etapa(text, date, text, boolean, text) from authenticated;

notify pgrst, 'reload schema';
