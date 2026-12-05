-- ProFin — atualização 0040 (assessoria de cobrança: relatório importado e acompanhamento da régua). Para bancos que JÁ rodaram 0039. Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0040 — Assessoria de cobrança: clientes encaminhados e acompanhamento da régua.
-- O relatório “Títulos em Cobrança” da assessoria (um processo por cliente devedor, um registro por título) é importado e fica guardado
-- por título, com o histórico das importações. A cada nova importação:
--   • título que continua no relatório é atualizado (repasse, saldo, situação do processo);
--   • título que SUMIU do relatório (da mesma carteira) fica marcado como “saiu do relatório” na data da importação (pago, devolvido ou encerrado);
--   • o total de cada importação vira um retrato (assessoria_snapshots) para acompanhar a evolução do repasse.
-- As visões cruzam o relatório com os títulos do sistema (por CNPJ + nota fiscal, ou vencimento e valor) e posicionam cada processo na
-- régua de cobrança pela maior idade de atraso: etapa atual, próximo marco e quantos dias faltam.
-- Pode ser rodado de novo sem erro.

create table if not exists public.assessoria_titulos (
  id                      bigint generated always as identity primary key,
  carteira                text not null,                       -- coluna “Cliente” do relatório (ex.: ORBITA SISTEMAS LTDA ou … - CAMPANHA)
  processo                text not null,
  cnpj                    text not null,                       -- devedor (somente dígitos)
  nome                    text not null,
  cidade                  text,
  estado                  text,
  especie                 text,
  titulo                  text not null,                       -- nº da nota fiscal
  parcela                 text not null default '1',
  dt_cadastro             date,
  vencimento              date,
  valor                   numeric(14, 2) not null default 0,
  repasse                 numeric(14, 2) not null default 0,   -- o que a assessoria já repassou
  saldo                   numeric(14, 2) not null default 0,
  repasse_capital         numeric(14, 2) not null default 0,
  dias_vencidos_cadastro  int,
  motivo_devolucao        text,
  dt_encerrado            date,
  situacao_processo       text,
  dt_cadastro_processo    date,
  no_relatorio            boolean not null default true,
  primeira_vez            date not null,
  visto_em                date not null,
  saiu_em                 date,
  created_at              timestamptz not null default now(),
  updated_at              timestamptz not null default now(),
  updated_by              uuid,
  unique (carteira, processo, titulo, parcela)
);
create index if not exists assessoria_titulos_cnpj_idx on public.assessoria_titulos (cnpj);
create index if not exists assessoria_titulos_titulo_idx on public.assessoria_titulos (titulo);

create table if not exists public.assessoria_snapshots (
  id          bigint generated always as identity primary key,
  carteira    text not null,
  data_ref    date not null,
  arquivo     text,
  titulos     int  not null default 0,
  processos   int  not null default 0,
  valor       numeric(14, 2) not null default 0,
  repasse     numeric(14, 2) not null default 0,
  saldo       numeric(14, 2) not null default 0,
  usuario     uuid,
  created_at  timestamptz not null default now(),
  unique (carteira, data_ref)
);

alter table public.assessoria_titulos  enable row level security;
alter table public.assessoria_snapshots enable row level security;
drop policy if exists assessoria_titulos_select on public.assessoria_titulos;
create policy assessoria_titulos_select on public.assessoria_titulos for select to authenticated using ((select public.is_member()));
drop policy if exists assessoria_snapshots_select on public.assessoria_snapshots;
create policy assessoria_snapshots_select on public.assessoria_snapshots for select to authenticated using ((select public.is_member()));

drop trigger if exists trg_updated_assessoria_titulos on public.assessoria_titulos;
create trigger trg_updated_assessoria_titulos before update on public.assessoria_titulos
  for each row execute function public.set_updated();

-- Lê o array JSON do relatório já normalizado (CNPJ só com dígitos, textos aparados).
create or replace function public._assessoria_linhas(p_linhas jsonb)
returns table (carteira text, processo text, cnpj text, nome text, cidade text, estado text, especie text, titulo text, parcela text,
               dt_cadastro date, vencimento date, valor numeric, repasse numeric, saldo numeric, repasse_capital numeric,
               dias_vencidos_cadastro int, motivo_devolucao text, dt_encerrado date, situacao_processo text, dt_cadastro_processo date)
language sql stable as $$
  select nullif(trim(x.carteira), ''), trim(x.processo), regexp_replace(coalesce(x.cnpj, ''), '\D', '', 'g'), trim(x.nome),
         nullif(trim(x.cidade), ''), nullif(trim(x.estado), ''), nullif(trim(x.especie), ''),
         trim(x.titulo), coalesce(nullif(trim(x.parcela), ''), '1'),
         x.dt_cadastro, x.vencimento, coalesce(x.valor, 0), coalesce(x.repasse, 0), coalesce(x.saldo, 0), coalesce(x.repasse_capital, 0),
         x.dias_vencidos_cadastro, nullif(trim(x.motivo_devolucao), ''), x.dt_encerrado, nullif(trim(x.situacao_processo), ''), x.dt_cadastro_processo
    from jsonb_to_recordset(p_linhas) as x(carteira text, processo text, cnpj text, nome text, cidade text, estado text, especie text,
         titulo text, parcela text, dt_cadastro date, vencimento date, valor numeric, repasse numeric, saldo numeric, repasse_capital numeric,
         dias_vencidos_cadastro int, motivo_devolucao text, dt_encerrado date, situacao_processo text, dt_cadastro_processo date)
$$;

-- Importação do relatório: p_linhas é um array JSON (uma entrada por título do relatório).
create or replace function public.importar_assessoria(p_linhas jsonb, p_data_ref date default null, p_arquivo text default null)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_ref    date := coalesce(p_data_ref, public.hoje());
  v_novos  int;
  v_total  int;
  v_saidas int;
  v_mais_recente date;
begin
  if not public.has_role('admin', 'analista') then
    raise exception 'Sem permissão para importar o relatório da assessoria.' using errcode = '42501';
  end if;
  if p_linhas is null or jsonb_typeof(p_linhas) <> 'array' or jsonb_array_length(p_linhas) = 0 then
    raise exception 'O relatório da assessoria está vazio.';
  end if;
  if exists (select 1 from public._assessoria_linhas(p_linhas) i where i.carteira is null or i.processo = '' or i.titulo = '' or i.cnpj = '') then
    raise exception 'Há linhas sem carteira, processo, título ou CNPJ do devedor no relatório.';
  end if;

  select max(a.visto_em) into v_mais_recente
    from public.assessoria_titulos a where a.carteira in (select i.carteira from public._assessoria_linhas(p_linhas) i);
  if v_mais_recente is not null and v_ref < v_mais_recente then
    raise exception 'Já existe uma importação mais recente (%) para esta carteira: importe os relatórios em ordem de data.', to_char(v_mais_recente, 'DD/MM/YYYY');
  end if;

  select count(*) filter (where not exists (select 1 from public.assessoria_titulos a where a.carteira = i.carteira and a.processo = i.processo and a.titulo = i.titulo and a.parcela = i.parcela)),
         count(*)
    into v_novos, v_total
    from public._assessoria_linhas(p_linhas) i;

  insert into public.assessoria_titulos as a
    (carteira, processo, cnpj, nome, cidade, estado, especie, titulo, parcela, dt_cadastro, vencimento, valor, repasse, saldo, repasse_capital,
     dias_vencidos_cadastro, motivo_devolucao, dt_encerrado, situacao_processo, dt_cadastro_processo, no_relatorio, primeira_vez, visto_em, saiu_em)
  select i.carteira, i.processo, i.cnpj, i.nome, i.cidade, i.estado, i.especie, i.titulo, i.parcela, i.dt_cadastro, i.vencimento, i.valor, i.repasse, i.saldo, i.repasse_capital,
         i.dias_vencidos_cadastro, i.motivo_devolucao, i.dt_encerrado, i.situacao_processo, i.dt_cadastro_processo, true, v_ref, v_ref, null
    from public._assessoria_linhas(p_linhas) i
  on conflict (carteira, processo, titulo, parcela) do update set
    cnpj = excluded.cnpj, nome = excluded.nome, cidade = excluded.cidade, estado = excluded.estado, especie = excluded.especie,
    dt_cadastro = excluded.dt_cadastro, vencimento = excluded.vencimento, valor = excluded.valor, repasse = excluded.repasse, saldo = excluded.saldo,
    repasse_capital = excluded.repasse_capital, dias_vencidos_cadastro = excluded.dias_vencidos_cadastro, motivo_devolucao = excluded.motivo_devolucao,
    dt_encerrado = excluded.dt_encerrado, situacao_processo = excluded.situacao_processo, dt_cadastro_processo = excluded.dt_cadastro_processo,
    no_relatorio = true, visto_em = v_ref, saiu_em = null;

  -- quem estava no relatório da mesma carteira e não veio nesta importação saiu dele
  update public.assessoria_titulos a set no_relatorio = false, saiu_em = v_ref
   where a.no_relatorio and a.visto_em < v_ref and a.carteira in (select i.carteira from public._assessoria_linhas(p_linhas) i);
  get diagnostics v_saidas = row_count;

  insert into public.assessoria_snapshots (carteira, data_ref, arquivo, titulos, processos, valor, repasse, saldo, usuario)
  select i.carteira, v_ref, p_arquivo, count(*), count(distinct i.processo), sum(i.valor), sum(i.repasse), sum(i.saldo), auth.uid()
    from public._assessoria_linhas(p_linhas) i group by i.carteira
  on conflict (carteira, data_ref) do update set arquivo = excluded.arquivo, titulos = excluded.titulos, processos = excluded.processos,
    valor = excluded.valor, repasse = excluded.repasse, saldo = excluded.saldo, usuario = excluded.usuario;

  return jsonb_build_object('linhas', v_total, 'novos', v_novos, 'saidas', v_saidas, 'data_ref', v_ref);
end $$;

-- Cada título do relatório cruzado com o sistema.
create or replace view public.vw_assessoria_titulos with (security_invoker = true) as
select a.id, a.carteira, a.processo, a.cnpj, a.nome, a.cidade, a.estado, a.especie, a.titulo, a.parcela, a.dt_cadastro, a.vencimento,
       a.valor, a.repasse, a.saldo, a.repasse_capital, a.dias_vencidos_cadastro, a.motivo_devolucao, a.dt_encerrado, a.situacao_processo,
       a.dt_cadastro_processo, a.no_relatorio, a.primeira_vez, a.visto_em, a.saiu_em,
       (cl.cnpj is not null) as cliente_cadastrado,
       coalesce(cl.nome_fantasia, cl.razao_social, a.nome) as cliente,
       s.qtd as sistema_qtd, s.valor_aberto as sistema_valor_aberto,
       case when s.qtd is null or s.qtd = 0 then 'sem_vinculo' when s.valor_aberto > 0 then 'em_aberto' else 'quitado' end as situacao_sistema,
       coalesce(s.marcado, false) as marcado_sistema,
       case when a.dt_cadastro_processo is null then null else public.hoje() - a.dt_cadastro_processo end as dias_na_assessoria,
       case when a.vencimento is null then null else greatest(public.hoje() - a.vencimento, 0) end as dias_atraso
  from public.assessoria_titulos a
  left join public.clientes cl on cl.cnpj = a.cnpj
  left join lateral (
    select count(*) as qtd,
           coalesce(sum(t.valor_a_receber) filter (where t.em_aberto), 0) as valor_aberto,
           bool_or(coalesce(ct.enviado_assessoria, false)) as marcado
      from public.vw_titulos t
      left join public.cartorio ct on ct.nota_fiscal = t.nota_fiscal
     where t.cnpj = a.cnpj
       and not t.cancelado
       and (t.nota_fiscal = a.titulo or t.numero_documento = a.titulo or (t.vencimento = a.vencimento and t.valor_conta = a.valor))
  ) s on true;

-- Um registro por processo (cliente devedor), já posicionado na régua de cobrança.
create or replace view public.vw_assessoria_processos with (security_invoker = true) as
with base as (
  select v.carteira, v.processo, v.cnpj,
         max(v.cliente) as cliente, max(v.cidade) as cidade, max(v.estado) as estado,
         bool_or(v.cliente_cadastrado) as cliente_cadastrado,
         -- processo ativo: só os títulos que ainda estão no relatório; os que saíram (pagos, devolvidos) aparecem à parte; processo encerrado: último retrato
         case when bool_or(v.no_relatorio) then count(*) filter (where v.no_relatorio) else count(*) end as qtd_titulos,
         case when bool_or(v.no_relatorio) then sum(v.valor) filter (where v.no_relatorio) else sum(v.valor) end as valor,
         case when bool_or(v.no_relatorio) then sum(v.repasse) filter (where v.no_relatorio) else sum(v.repasse) end as repasse,
         case when bool_or(v.no_relatorio) then sum(v.saldo) filter (where v.no_relatorio) else sum(v.saldo) end as saldo,
         count(*) filter (where not v.no_relatorio) as qtd_saiu,
         coalesce(sum(v.valor) filter (where not v.no_relatorio), 0) as valor_saiu,
         (array_agg(v.situacao_processo order by v.visto_em desc, v.id))[1] as situacao_processo,
         min(v.dt_cadastro_processo) as dt_cadastro_processo,
         bool_or(v.no_relatorio) as no_relatorio,
         max(v.saiu_em) as saiu_em, min(v.primeira_vez) as primeira_vez, max(v.visto_em) as visto_em,
         min(v.vencimento) filter (where v.no_relatorio) as vencimento_mais_antigo,
         max(v.dias_atraso) filter (where v.no_relatorio) as maior_atraso,
         count(*) filter (where v.situacao_sistema = 'quitado' and v.no_relatorio) as qtd_quitado_sistema,
         count(*) filter (where v.situacao_sistema = 'sem_vinculo' and v.no_relatorio) as qtd_sem_vinculo,
         coalesce(sum(v.sistema_valor_aberto) filter (where v.no_relatorio), 0) as valor_aberto_sistema,
         bool_or(v.marcado_sistema) as marcado_sistema
    from public.vw_assessoria_titulos v
   group by v.carteira, v.processo, v.cnpj
)
select b.*,
       case when b.dt_cadastro_processo is null then null else public.hoje() - b.dt_cadastro_processo end as dias_na_assessoria,
       case when b.valor > 0 then round(b.repasse / b.valor, 4) end as pct_recuperado,
       e.id as etapa_id, e.nome as etapa_nome, e.cor as etapa_cor, e.acao as etapa_acao, e.ordem as etapa_ordem,
       pe.nome as proxima_etapa_nome, pe.dias_min as proxima_etapa_dias,
       case when pe.dias_min is null then null else greatest(pe.dias_min - b.maior_atraso, 0) end as dias_para_proxima_etapa,
       (select array_agg(m.id order by m.dias) from public.regua_marcos m where m.dias <= b.maior_atraso) as marcos,
       case when not b.no_relatorio then 'saiu_do_relatorio'
            when b.qtd_quitado_sistema = b.qtd_titulos then 'quitado_no_sistema'
            when b.qtd_sem_vinculo = b.qtd_titulos then 'sem_vinculo'
            when not b.marcado_sistema then 'sem_marcacao'
       end as alerta
  from base b
  left join public.regua_etapas e on b.maior_atraso between e.dias_min and coalesce(e.dias_max, 2147483647)
  left join public.regua_etapas pe on pe.ordem = e.ordem + 1;

-- Marcados como “assessoria” no sistema (cartório) e que não estão no relatório da assessoria.
create or replace view public.vw_assessoria_ausentes with (security_invoker = true) as
select v.cnpj,
       coalesce(c.nome_fantasia, c.razao_social, v.cnpj) as cliente,
       count(*) as qtd_titulos,
       sum(v.valor_a_receber) as valor,
       max(v.dias_vencidos) as maior_atraso,
       array_agg(v.nota_fiscal order by v.vencimento) filter (where v.nota_fiscal is not null) as notas
  from public.vw_carteira_vencidos v
  left join public.clientes c on c.cnpj = v.cnpj
 where v.enviado_assessoria
   and not exists (
     select 1 from public.assessoria_titulos a
      where a.no_relatorio and a.cnpj = v.cnpj and (a.titulo = v.nota_fiscal or a.titulo = v.numero_documento or (a.vencimento = v.vencimento and a.valor = v.valor_conta)))
 group by v.cnpj, c.nome_fantasia, c.razao_social;

-- Resumo para o topo da tela.
create or replace function public.fn_assessoria_resumo()
returns jsonb
language sql stable as $$
  with ativos as (select * from public.vw_assessoria_processos where no_relatorio),
  tot as (
    select count(*) as processos, count(distinct cnpj) as clientes, coalesce(sum(qtd_titulos), 0) as titulos,
           coalesce(sum(valor), 0) as valor, coalesce(sum(repasse), 0) as repasse, coalesce(sum(saldo), 0) as saldo
      from ativos
  ),
  saiu as (
    select count(*) as processos, coalesce(sum(valor), 0) as valor, coalesce(sum(repasse), 0) as repasse
      from public.vw_assessoria_processos where not no_relatorio
  ),
  sit as (select coalesce(jsonb_agg(jsonb_build_object('situacao', s, 'processos', n, 'saldo', sd) order by n desc), '[]'::jsonb) as j
            from (select coalesce(situacao_processo, 'Sem situação') as s, count(*) as n, sum(saldo) as sd from ativos group by 1) q),
  etp as (select coalesce(jsonb_agg(jsonb_build_object('etapa_id', e.id, 'etapa', e.nome, 'cor', e.cor, 'dias_min', e.dias_min, 'dias_max', e.dias_max, 'processos', coalesce(x.n, 0), 'saldo', coalesce(x.sd, 0)) order by e.ordem), '[]'::jsonb) as j
            from public.regua_etapas e
            left join (select etapa_id, count(*) as n, sum(saldo) as sd from ativos group by 1) x on x.etapa_id = e.id
           ),
  car as (select coalesce(jsonb_agg(jsonb_build_object('carteira', carteira, 'processos', n, 'saldo', sd, 'repasse', rp, 'ultimo_relatorio', ult) order by carteira), '[]'::jsonb) as j
            from (select carteira, count(*) as n, sum(saldo) as sd, sum(repasse) as rp, max(visto_em) as ult from ativos group by 1) q),
  ser as (select coalesce(jsonb_agg(jsonb_build_object('carteira', carteira, 'data_ref', data_ref, 'processos', processos, 'valor', valor, 'repasse', repasse, 'saldo', saldo) order by data_ref, carteira), '[]'::jsonb) as j
            from public.assessoria_snapshots),
  aus as (select count(*) as n, coalesce(sum(valor), 0) as v from public.vw_assessoria_ausentes)
  select jsonb_build_object(
           'processos', tot.processos, 'clientes', tot.clientes, 'titulos', tot.titulos,
           'valor', round(tot.valor, 2), 'repasse', round(tot.repasse, 2), 'saldo', round(tot.saldo, 2),
           'pct_recuperado', case when tot.valor > 0 then round(tot.repasse / tot.valor, 4) end,
           'saiu_processos', saiu.processos, 'saiu_valor', round(saiu.valor, 2), 'saiu_repasse', round(saiu.repasse, 2),
           'por_situacao', sit.j, 'por_etapa', etp.j, 'por_carteira', car.j, 'serie', ser.j,
           'ausentes', aus.n, 'ausentes_valor', round(aus.v, 2))
    from tot, saiu, sit, etp, car, ser, aus;
$$;

revoke all on all tables    in schema public from anon;
revoke all on all functions in schema public from anon;
revoke all on all functions in schema public from public;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage, select on all sequences in schema public to authenticated;
grant execute on all functions in schema public to authenticated;
revoke execute on function public._renovacao_set_etapa(text, date, text, boolean, text) from authenticated;

notify pgrst, 'reload schema';
