-- ProFin — atualização 0146 (Contrato: datas de renovação e de reajuste; padrões do Omie por contrato e serviço). Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0146 — Contrato: datas de RENOVAÇÃO e de REAJUSTE (coisas diferentes) e dados do Omie (padrão global + exceção por contrato e por serviço).
-- DATAS (etapa 2 do alinhamento com o Omie; só ficam no ProFin, o Omie não tem esses campos):
--   • prazo inicial = vigência inicial + prazo_inicial_meses (padrão 12); depois dele as renovações são prorrogação automática de renovacao_meses (padrão 12) se não houver assinatura e os serviços forem mantidos;
--   • DATA DE RENOVAÇÃO (próxima) = o próximo fim de prazo (prazo inicial ou prorrogação) de hoje em diante;
--   • DATA DE REAJUSTE = aniversário do preço: data-base (reajuste_base; padrão = vigência inicial) + n × reajuste_meses (padrão 12, n ≥ 1), de hoje em diante; ultimo_reajuste_em é manual
--     (sem ele vale o último ciclo de renovação com valor aplicado);
--   • aviso_dias: antecedência do aviso de não renovação / reajuste (padrão: o parâmetro reajuste_manual_aviso_dias).
--   fn_contratos_datas(contratos) devolve tudo isso calculado; contrato_datas_salvar grava os campos.
-- DADOS DO OMIE: o modelo de importação tem ~60 campos que o ProFin não guardava. omie_padroes (uma linha) guarda o padrão da Prometa; contratos.omie_extra e contrato_servico_omie (por contrato e serviço, vale
--   para o serviço com itens nas unidades e para o do modelo) só o que for diferente do padrão (chaves iguais às da planilha: categoria, conta_corrente, tipo_vencimento, aliq_iss…). Na planilha vale serviço > contrato > padrão.
-- Pode ser rodado de novo sem erro.

alter table public.contratos
  add column if not exists prazo_inicial_meses int not null default 12, add column if not exists renovacao_meses int not null default 12, add column if not exists reajuste_meses int not null default 12,
  add column if not exists reajuste_base date, add column if not exists ultimo_reajuste_em date, add column if not exists aviso_dias int, add column if not exists omie_extra jsonb not null default '{}'::jsonb;
alter table public.contratos drop constraint if exists contratos_datas_meses_check;
alter table public.contratos add constraint contratos_datas_meses_check check (prazo_inicial_meses between 1 and 120 and renovacao_meses between 1 and 120 and reajuste_meses between 1 and 120 and (aviso_dias is null or aviso_dias between 0 and 365));

create table if not exists public.omie_padroes (
  id          int primary key default 1 check (id = 1),
  valores     jsonb not null default '{}'::jsonb,
  updated_at  timestamptz not null default now(),
  updated_by  uuid default auth.uid()
);
alter table public.omie_padroes enable row level security;
drop policy if exists omie_padroes_select on public.omie_padroes;
create policy omie_padroes_select on public.omie_padroes for select to authenticated using ((select public.is_member()));
grant select on public.omie_padroes to authenticated;
insert into public.omie_padroes (id, valores) values (1, '{"categoria": "Serviços Prestados", "tipo_vencimento": "Fixar dia do mês (1 a 31)", "aliq_iss": "2"}'::jsonb) on conflict (id) do nothing;

create table if not exists public.contrato_servico_omie (
  contrato       text not null references public.contratos (numero) on delete cascade,
  codigo_produto text not null,
  extra          jsonb not null default '{}'::jsonb,
  updated_at     timestamptz not null default now(),
  updated_by     uuid default auth.uid(),
  primary key (contrato, codigo_produto)
);
alter table public.contrato_servico_omie enable row level security;
drop policy if exists contrato_servico_omie_select on public.contrato_servico_omie;
create policy contrato_servico_omie_select on public.contrato_servico_omie for select to authenticated using ((select public.is_member()));
grant select on public.contrato_servico_omie to authenticated;

-- mescla os campos enviados (vazio apaga a chave)
create or replace function public._omie_mescla(p_atual jsonb, p jsonb) returns jsonb
language plpgsql immutable as $$
declare k text; v jsonb; r jsonb := coalesce(p_atual, '{}'::jsonb);
begin
  for k, v in select x.key, x.value from jsonb_each(coalesce(p, '{}'::jsonb)) x loop
    if v is null or v = 'null'::jsonb or v = '""'::jsonb or (jsonb_typeof(v) = 'string' and trim(v #>> '{}') = '') then r := r - k;
    else r := r || jsonb_build_object(k, case when jsonb_typeof(v) = 'string' then to_jsonb(trim(v #>> '{}')) else v end); end if;
  end loop;
  return r;
end $$;

create or replace function public.omie_padroes_salvar(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r jsonb;
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para alterar os padrões do Omie.' using errcode = '42501'; end if;
  insert into public.omie_padroes (id, valores) values (1, '{}'::jsonb) on conflict (id) do nothing;
  update public.omie_padroes set valores = public._omie_mescla(valores, p), updated_at = now(), updated_by = auth.uid() where id = 1 returning valores into r;
  return r;
end $$;

create or replace function public.contrato_omie_salvar(p_numero text, p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r jsonb;
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para alterar o contrato.' using errcode = '42501'; end if;
  update public.contratos set omie_extra = public._omie_mescla(omie_extra, p) where numero = p_numero returning omie_extra into r;
  if r is null then raise exception 'Contrato % não encontrado.', p_numero; end if;
  return r;
end $$;

create or replace function public.contrato_servico_omie_salvar(p_contrato text, p_codigo_produto text, p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r jsonb;
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para alterar o contrato.' using errcode = '42501'; end if;
  if not exists (select 1 from public.contrato_servicos s where s.contrato = p_contrato and s.codigo_produto = upper(trim(p_codigo_produto)))
     and not exists (select 1 from public.fat_itens i where i.contrato = p_contrato and i.codigo_produto = upper(trim(p_codigo_produto))) then
    raise exception 'O serviço % não está no cadastro do contrato %.', p_codigo_produto, p_contrato;
  end if;
  insert into public.contrato_servico_omie (contrato, codigo_produto, extra) values (p_contrato, upper(trim(p_codigo_produto)), public._omie_mescla('{}'::jsonb, p))
  on conflict (contrato, codigo_produto) do update set extra = public._omie_mescla(public.contrato_servico_omie.extra, p), updated_at = now(), updated_by = auth.uid()
  returning extra into r;
  return r;
end $$;

create or replace function public.contrato_datas_salvar(p_numero text, p jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para alterar o contrato.' using errcode = '42501'; end if;
  if not exists (select 1 from public.contratos where numero = p_numero) then raise exception 'Contrato % não encontrado.', p_numero; end if;
  update public.contratos k set
    prazo_inicial_meses = case when p ? 'prazo_inicial_meses' then coalesce(nullif(p ->> 'prazo_inicial_meses', '')::int, 12) else k.prazo_inicial_meses end,
    renovacao_meses     = case when p ? 'renovacao_meses' then coalesce(nullif(p ->> 'renovacao_meses', '')::int, 12) else k.renovacao_meses end,
    reajuste_meses      = case when p ? 'reajuste_meses' then coalesce(nullif(p ->> 'reajuste_meses', '')::int, 12) else k.reajuste_meses end,
    reajuste_base       = case when p ? 'reajuste_base' then nullif(p ->> 'reajuste_base', '')::date else k.reajuste_base end,
    ultimo_reajuste_em  = case when p ? 'ultimo_reajuste_em' then nullif(p ->> 'ultimo_reajuste_em', '')::date else k.ultimo_reajuste_em end,
    aviso_dias          = case when p ? 'aviso_dias' then nullif(p ->> 'aviso_dias', '')::int else k.aviso_dias end
   where k.numero = p_numero;
end $$;

-- as datas calculadas de cada contrato
create or replace function public.fn_contratos_datas(p_numeros text[] default null)
returns table (numero text, prazo_inicial_fim date, em_prazo_inicial boolean, proxima_renovacao date, dias_renovacao int, avisar_ate date, proximo_reajuste date, dias_reajuste int,
               reajuste_base date, ultimo_reajuste date, prazo_inicial_meses int, renovacao_meses int, reajuste_meses int, aviso_dias int)
language sql stable as $$
  select k.numero, pi.fim, (pi.fim is not null and public.hoje() <= pi.fim), pr.d, (pr.d - public.hoje())::int,
         (pr.d - coalesce(k.aviso_dias, public.param('reajuste_manual_aviso_dias')::int)), rj.d, (rj.d - public.hoje())::int,
         coalesce(k.reajuste_base, k.vigencia_inicial), coalesce(k.ultimo_reajuste_em, cic.ult), k.prazo_inicial_meses, k.renovacao_meses, k.reajuste_meses, coalesce(k.aviso_dias, public.param('reajuste_manual_aviso_dias')::int)
    from public.contratos k
    cross join lateral (select case when k.vigencia_inicial is not null then (k.vigencia_inicial + make_interval(months => k.prazo_inicial_meses))::date else k.vigencia_final end as fim) pi
    cross join lateral (select min(x.d) as d from (select (pi.fim + make_interval(months => k.renovacao_meses * g))::date as d from generate_series(0, 240) g where pi.fim is not null) x where x.d >= public.hoje()) pr
    cross join lateral (select min(x.d) as d from (select (coalesce(k.reajuste_base, k.vigencia_inicial) + make_interval(months => k.reajuste_meses * g))::date as d from generate_series(1, 240) g
                                                    where coalesce(k.reajuste_base, k.vigencia_inicial) is not null) x where x.d >= public.hoje()) rj
    left join lateral (select max(c.competencia) as ult from public.renovacao_ciclos c where c.numero_contrato = k.numero and c.valor_novo_aplicado is not null) cic on true
   where p_numeros is null or k.numero = any (p_numeros)
   order by k.numero
$$;

grant execute on function public.omie_padroes_salvar(jsonb), public.contrato_omie_salvar(text, jsonb), public.contrato_servico_omie_salvar(text, text, jsonb), public.contrato_datas_salvar(text, jsonb), public.fn_contratos_datas(text[]) to authenticated;

notify pgrst, 'reload schema';
select public.registrar_versao(146, 'contrato_datas_e_padroes_omie');
