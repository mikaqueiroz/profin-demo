-- ProFin 0007 — Processo de renovação de contratos (substitui a planilha "Renovação de Contratos 2026").
--
--   renovacao_perfil   : por contrato, índice aplicado + tipo de pagamento + modelo de renovação
--                        (hoje verificados e preenchidos à mão todo mês) — salvos uma vez, reaproveitados nos ciclos.
--   indices_correcao   : IGP-M / IPCA / INPC / IPC por mês (acumulado 12 meses, BCB).
--   renovacao_ciclos   : uma renovação por contrato e mês de vencimento da vigência (a "linha" da aba do mês).
--   renovacao_regua    : as 7 etapas do Financeiro; "aditivo montado" e "aditivo encaminhado" só valem no modelo Aditivo.
--   renovacao_etapas_feitas : quem concluiu cada etapa e quando.
--
-- Regras (extraídas das fórmulas da planilha):
--   valor novo = valor antigo × (1 + índice do MÊS da renovação); "Sem índice" mantém o valor.
--   RENOVADO = todas as etapas obrigatórias feitas; NÃO INICIADO = nenhuma feita; senão EM ANDAMENTO.

-- ── Índices de correção ─────────────────────────────────────────────────────
create table public.indices_correcao (
  indice      text not null check (indice in ('IGP-M', 'IPCA', 'INPC', 'IPC')),
  competencia date not null check (competencia = date_trunc('month', competencia)::date),
  taxa        numeric not null,                       -- fração: 0.0422345 = 4,22345%
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  updated_by  uuid,
  primary key (indice, competencia)
);

-- ── Etapas da régua de renovação (editável) ─────────────────────────────────
create table public.renovacao_regua (
  id         text primary key,
  ordem      int  not null unique,
  nome       text not null,
  so_aditivo boolean not null default false           -- etapa só obrigatória no modelo Aditivo
);
insert into public.renovacao_regua (id, ordem, nome, so_aditivo) values
  ('detalhamento',         1, 'Detalhamento do serviço atualizado',                 false),
  ('aditivo_montado',      2, 'Aditivo montado',                                    true),
  ('email',                3, 'E-mail encaminhado',                                 false),
  ('aditivo_assinatura',   4, 'Aditivo encaminhado para assinatura',                true),
  ('omie_valores',         5, 'Atualização de valores no Omie',                     false),
  ('omie_vigencia',        6, 'Renovada vigência no Omie',                          false),
  ('planilha_faturamento', 7, 'Atualização de valores na planilha de faturamento',  false);

-- ── Perfil de renovação por contrato ────────────────────────────────────────
create table public.renovacao_perfil (
  numero_contrato text primary key references public.contratos (numero) on delete cascade,
  indice          text check (indice in ('IGP-M', 'IPCA', 'INPC', 'IPC', 'Sem índice')),
  tipo_pagamento  text check (tipo_pagamento in ('Pré-Pago', 'Pós-Pago')),
  modelo_renovacao text check (modelo_renovacao in ('Automática', 'Aditivo')),
  observacoes     text,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  updated_by      uuid
);

-- ── Ciclos de renovação ─────────────────────────────────────────────────────
create table public.renovacao_ciclos (
  numero_contrato         text not null references public.contratos (numero) on delete cascade,
  competencia             date not null check (competencia = date_trunc('month', competencia)::date),
  vigencia_final_original date not null,             -- vigência que está sendo renovada
  valor_antigo            numeric(14, 2) not null,
  -- cópia do perfil no momento da abertura; editável no ciclo (negociação pontual)
  indice                  text check (indice in ('IGP-M', 'IPCA', 'INPC', 'IPC', 'Sem índice')),
  tipo_pagamento          text check (tipo_pagamento in ('Pré-Pago', 'Pós-Pago')),
  modelo_renovacao        text check (modelo_renovacao in ('Automática', 'Aditivo')),
  valor_novo_manual       numeric(14, 2),            -- valor negociado diferente do índice
  valor_novo_aplicado     numeric(14, 2),            -- congelado ao concluir "atualização de valores no Omie"
  taxa_aplicada           numeric,
  nova_vigencia           date,
  observacoes             text,
  cx_comunicacao          boolean not null default false,   -- CX: comunicação foi realizada?
  cx_alterou_indice       boolean not null default false,   -- CX: houve alteração de índice financeiro?
  cx_alterou_vencimento   boolean not null default false,   -- CX: houve alteração de data de vencimento?
  aberto_em               timestamptz not null default now(),
  created_at              timestamptz not null default now(),
  updated_at              timestamptz not null default now(),
  updated_by              uuid,
  primary key (numero_contrato, competencia)
);
create index ix_renovacao_ciclos_comp on public.renovacao_ciclos (competencia);

create table public.renovacao_etapas_feitas (
  numero_contrato text not null,
  competencia     date not null,
  etapa           text not null references public.renovacao_regua (id),
  feita_em        timestamptz not null default now(),
  feita_por       uuid,
  origem          text not null default 'sistema',   -- 'sistema' | 'planilha' (carga inicial)
  primary key (numero_contrato, competencia, etapa),
  foreign key (numero_contrato, competencia) references public.renovacao_ciclos (numero_contrato, competencia) on delete cascade
);

create trigger trg_indices_upd  before insert or update on public.indices_correcao  for each row execute function public.set_updated();
create trigger trg_perfil_upd   before insert or update on public.renovacao_perfil  for each row execute function public.set_updated();
create trigger trg_ciclos_upd   before insert or update on public.renovacao_ciclos  for each row execute function public.set_updated();
create trigger trg_audit_indices after insert or update or delete on public.indices_correcao for each row execute function public.audit_trigger('indice');
create trigger trg_audit_perfil  after insert or update or delete on public.renovacao_perfil for each row execute function public.audit_trigger('numero_contrato');
create trigger trg_audit_ciclos  after insert or update or delete on public.renovacao_ciclos for each row execute function public.audit_trigger('numero_contrato');
create trigger trg_audit_etapas  after insert or delete on public.renovacao_etapas_feitas for each row execute function public.audit_trigger('numero_contrato');

-- ── Pipeline de renovação (uma linha por ciclo) ─────────────────────────────
create view public.vw_renovacao_pipeline with (security_invoker = true) as
select y.*,
       case when y.valor_novo is null or y.valor_antigo = 0 then null else y.valor_novo / y.valor_antigo - 1 end as reajuste_pct,
       case when y.valor_novo is null then null else y.valor_novo - y.valor_antigo end                           as ganho,
       -- Dicas: o Omie já reflete a renovação (detectado na última importação de contratos)
       (y.omie_vigencia_final > y.vigencia_final_original)                                                       as omie_vigencia_atualizada,
       (y.valor_novo is not null and y.omie_valor_mensal <> y.valor_antigo and abs(y.omie_valor_mensal - y.valor_novo) < 0.01) as omie_valor_atualizado
  from (
    select b.*,
           coalesce(b.valor_novo_manual, b.valor_novo_aplicado,
             case when b.indice is null then null
                  when b.indice = 'Sem índice' then b.valor_antigo
                  when b.taxa is null then null
                  else round(b.valor_antigo * (1 + b.taxa), 2) end) as valor_novo
      from (
        select c.numero_contrato, c.competencia, c.vigencia_final_original,
               k.cnpj, coalesce(cl.nome_fantasia, cl.razao_social) as cliente, r.carteira, k.situacao as situacao_contrato, k.vendedor,
               k.valor_mensal as omie_valor_mensal, k.vigencia_final as omie_vigencia_final,
               c.vigencia_final_original - public.hoje() as dias_para_vencer,
               c.valor_antigo, c.indice, c.tipo_pagamento, c.modelo_renovacao,
               c.nova_vigencia, c.observacoes, c.cx_comunicacao, c.cx_alterou_indice, c.cx_alterou_vencimento,
               c.valor_novo_manual, c.valor_novo_aplicado,
               case when c.indice = 'Sem índice' then 0 else coalesce(c.taxa_aplicada, i.taxa) end as taxa,
               (c.indice is null) as indice_pendente,
               (c.indice is not null and c.indice <> 'Sem índice' and i.taxa is null and c.taxa_aplicada is null
                  and c.valor_novo_manual is null and c.valor_novo_aplicado is null)              as taxa_pendente,
               (c.tipo_pagamento is null or c.modelo_renovacao is null or c.indice is null)       as perfil_incompleto,
               p.obrigatorias, p.concluidas, p.etapa_atual, p.etapa_atual_ordem, p.total_obrigatorias, p.total_feitas,
               case when p.total_obrigatorias > 0 and p.total_feitas = p.total_obrigatorias then 'renovado'
                    when p.qtd_marcadas = 0 then 'nao_iniciado'
                    else 'em_andamento' end                                                       as status,
               p.ultima_em, p.ultima_por, u.nome as ultima_por_nome
          from public.renovacao_ciclos c
          join public.contratos k on k.numero = c.numero_contrato
          join public.clientes cl on cl.cnpj = k.cnpj
          left join public.vw_clientes_resumo r on r.cnpj = k.cnpj
          left join public.indices_correcao i on i.indice = c.indice and i.competencia = c.competencia
          cross join lateral (
            select coalesce(array_agg(g.id order by g.ordem) filter (where g.req), '{}')              as obrigatorias,
                   coalesce(array_agg(g.id order by g.ordem) filter (where g.req and g.done), '{}')    as concluidas,
                   (array_agg(g.id order by g.ordem) filter (where g.req and not g.done))[1]           as etapa_atual,
                   (array_agg(g.ordem order by g.ordem) filter (where g.req and not g.done))[1]        as etapa_atual_ordem,
                   count(*) filter (where g.req)                                                       as total_obrigatorias,
                   count(*) filter (where g.req and g.done)                                            as total_feitas,
                   count(*) filter (where g.done)                                                      as qtd_marcadas,
                   max(g.feita_em)                                                                     as ultima_em,
                   (array_agg(g.feita_por order by g.feita_em desc) filter (where g.done))[1]          as ultima_por
              from (
                select rg.id, rg.ordem,
                       (not rg.so_aditivo or c.modelo_renovacao = 'Aditivo') as req,
                       (f.etapa is not null) as done, f.feita_em, f.feita_por
                  from public.renovacao_regua rg
                  left join public.renovacao_etapas_feitas f
                         on f.numero_contrato = c.numero_contrato and f.competencia = c.competencia and f.etapa = rg.id
              ) g
          ) p
          left join public.profiles u on u.id = p.ultima_por
      ) b
  ) y;

-- ── Resumo do mês (aba DASHBOARD da planilha) ───────────────────────────────
create or replace function public.fn_renovacao_resumo(p_competencia date default public.hoje())
returns table (
  total int, renovados int, em_andamento int, nao_iniciados int,
  valor_antigo_total numeric, valor_novo_total numeric,
  valor_antigo_renovado numeric, valor_novo_renovado numeric, variacao_renovado numeric, sem_indice int
)
language sql stable security invoker as $$
  select count(*)::int,
         (count(*) filter (where status = 'renovado'))::int,
         (count(*) filter (where status = 'em_andamento'))::int,
         (count(*) filter (where status = 'nao_iniciado'))::int,
         coalesce(sum(valor_antigo), 0), coalesce(sum(valor_novo), 0),
         coalesce(sum(valor_antigo) filter (where status = 'renovado'), 0),
         coalesce(sum(valor_novo)   filter (where status = 'renovado'), 0),
         (sum(valor_novo) filter (where status = 'renovado')) / nullif(sum(valor_antigo) filter (where status = 'renovado'), 0) - 1,
         (count(*) filter (where indice_pendente))::int
    from public.vw_renovacao_pipeline
   where competencia = date_trunc('month', p_competencia)::date
$$;

-- ── Valor de contratos que vencem por horizonte (E2:E6 da planilha) ─────────
create view public.vw_renovacao_horizontes with (security_invoker = true) as
select h.ordem, h.rotulo, count(k.numero)::int as qtd_contratos, coalesce(sum(k.valor_mensal), 0) as valor_mensal
  from (values (1, 'Até 30 dias', 0, 30), (2, '31 a 60 dias', 31, 60), (3, '61 a 90 dias', 61, 90),
               (4, '91 a 180 dias', 91, 180), (5, '181 a 365 dias', 181, 365)) as h (ordem, rotulo, de, ate)
  left join public.contratos k
         on k.situacao = 'Ativo' and k.vigencia_final - public.hoje() between h.de and h.ate
 group by h.ordem, h.rotulo;

-- ── Funções operacionais ────────────────────────────────────────────────────
-- Abre os ciclos do mês: um por contrato ativo cuja vigência vence naquele mês (idempotente).
create or replace function public.abrir_ciclos_renovacao(p_competencia date) returns int
language plpgsql security definer set search_path = public as $$
declare
  v_comp date := date_trunc('month', p_competencia)::date;
  n int;
begin
  if auth.uid() is not null and not public.has_role('admin', 'analista') then
    raise exception 'Sem permissão para abrir ciclos de renovação.' using errcode = '42501';
  end if;
  insert into public.renovacao_ciclos (numero_contrato, competencia, vigencia_final_original, valor_antigo, indice, tipo_pagamento, modelo_renovacao)
  select k.numero, v_comp, k.vigencia_final, k.valor_mensal, p.indice, p.tipo_pagamento, p.modelo_renovacao
    from public.contratos k
    left join public.renovacao_perfil p on p.numero_contrato = k.numero
   where k.situacao = 'Ativo' and k.vigencia_final is not null and date_trunc('month', k.vigencia_final)::date = v_comp
  on conflict do nothing;
  get diagnostics n = row_count;
  return n;
end $$;

-- Marca/desmarca uma etapa (uso interno; congela o valor ao concluir "valores no Omie").
create or replace function public._renovacao_set_etapa(p_contrato text, p_comp date, p_etapa text, p_feita boolean, p_origem text default 'sistema') returns void
language plpgsql security definer set search_path = public as $$
declare v record;
begin
  if not exists (select 1 from public.renovacao_ciclos where numero_contrato = p_contrato and competencia = p_comp) then
    raise exception 'Ciclo de renovação não encontrado.';
  end if;
  if p_feita then
    if p_etapa = 'omie_valores' then
      select valor_novo, taxa into v from public.vw_renovacao_pipeline where numero_contrato = p_contrato and competencia = p_comp;
      if v.valor_novo is null then
        raise exception 'Defina o índice (e cadastre a taxa do mês) antes de concluir a atualização de valores no Omie.';
      end if;
      update public.renovacao_ciclos
         set valor_novo_aplicado = coalesce(valor_novo_aplicado, v.valor_novo), taxa_aplicada = coalesce(taxa_aplicada, v.taxa)
       where numero_contrato = p_contrato and competencia = p_comp;
    end if;
    insert into public.renovacao_etapas_feitas (numero_contrato, competencia, etapa, feita_por, origem)
    values (p_contrato, p_comp, p_etapa, auth.uid(), p_origem)
    on conflict do nothing;
  else
    delete from public.renovacao_etapas_feitas where numero_contrato = p_contrato and competencia = p_comp and etapa = p_etapa;
    if p_etapa = 'omie_valores' then
      update public.renovacao_ciclos set valor_novo_aplicado = null, taxa_aplicada = null
       where numero_contrato = p_contrato and competencia = p_comp;
    end if;
  end if;
end $$;

create or replace function public.definir_etapa_renovacao(p_contrato text, p_competencia date, p_etapa text, p_feita boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.has_role('admin', 'analista') then
    raise exception 'Sem permissão para atualizar etapas da renovação.' using errcode = '42501';
  end if;
  perform public._renovacao_set_etapa(p_contrato, p_competencia, p_etapa, p_feita);
end $$;

-- Arrastar no pipeline: conclui todas as etapas obrigatórias ANTES da coluna e reabre as demais.
-- p_ate_ordem = 99 move para "Renovado" (todas concluídas).
create or replace function public.mover_renovacao(p_contrato text, p_competencia date, p_ate_ordem int) returns void
language plpgsql security definer set search_path = public as $$
declare r record; v_aditivo boolean;
begin
  if not public.has_role('admin', 'analista') then
    raise exception 'Sem permissão para mover renovações.' using errcode = '42501';
  end if;
  select modelo_renovacao = 'Aditivo' into v_aditivo from public.renovacao_ciclos where numero_contrato = p_contrato and competencia = p_competencia;
  if not found then raise exception 'Ciclo de renovação não encontrado.'; end if;
  for r in select id, ordem, so_aditivo from public.renovacao_regua order by ordem loop
    continue when r.so_aditivo and not coalesce(v_aditivo, false);      -- etapa não se aplica ao modelo Automática
    perform public._renovacao_set_etapa(p_contrato, p_competencia, r.id, r.ordem < p_ate_ordem);
  end loop;
end $$;

-- CX registra as três verificações de comunicação (sem acesso às etapas do Financeiro).
create or replace function public.definir_cx_renovacao(p_contrato text, p_competencia date, p_comunicacao boolean, p_alterou_indice boolean, p_alterou_vencimento boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.has_role('admin', 'analista', 'cx') then
    raise exception 'Sem permissão.' using errcode = '42501';
  end if;
  update public.renovacao_ciclos
     set cx_comunicacao = p_comunicacao, cx_alterou_indice = p_alterou_indice, cx_alterou_vencimento = p_alterou_vencimento
   where numero_contrato = p_contrato and competencia = p_competencia;
end $$;

-- Congela valor/taxa dos ciclos já renovados (carga inicial da planilha: o histórico não muda se um índice for corrigido depois).
create or replace function public.congelar_ciclos_renovados() returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if auth.uid() is not null and not public.has_role('admin', 'analista') then
    raise exception 'Sem permissão.' using errcode = '42501';
  end if;
  update public.renovacao_ciclos c
     set valor_novo_aplicado = coalesce(c.valor_novo_aplicado, v.valor_novo), taxa_aplicada = coalesce(c.taxa_aplicada, v.taxa)
    from public.vw_renovacao_pipeline v
   where v.numero_contrato = c.numero_contrato and v.competencia = c.competencia
     and v.status = 'renovado' and c.valor_novo_aplicado is null and v.valor_novo is not null;
  get diagnostics n = row_count;
  return n;
end $$;
