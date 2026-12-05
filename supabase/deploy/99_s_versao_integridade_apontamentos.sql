-- ProFin — atualização 0117 (controle de versão do banco, tempo do cálculo, integridade dos vínculos e baixa dos apontamentos do contrato). Para bancos que JÁ rodaram 0116. Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0117 — Controle de versão do banco, tempo do cálculo, integridade dos vínculos e baixa dos apontamentos do contrato.
--   • schema_versao / registrar_versao / fn_versao_banco: cada migration, daqui para a frente, termina registrando o próprio número; o site compara com a versão que espera e avisa quando falta rodar algo.
--     As migrations 0001 a 0116 entram como “baseline” (o banco já estava nelas quando este controle começou);
--   • fat_calculo_log / fat_calcular_medido / fn_calculo_log: o cálculo do mês passa a gravar quanto tempo levou (o Supabase corta consulta acima de ~8 s: dá para ver o limite chegando);
--   • fn_integridade_vinculos(): confere a cadeia cliente (CNPJ) → contrato → serviço → unidade ← empresa → cliente, com as regras: uma empresa pertence a um cliente só e pode ter vários contratos,
--     uma unidade pode ter mais de um contrato; lista o que está solto (só leitura);
--   • contrato_apontamento_revisao / contrato_apontamento_revisar / fn_contrato_apontamento_revisoes: dar baixa (justificar ou ignorar, com nota) nos apontamentos dos dados do contrato;
--     fn_contratos_lista deixa de contar o sinal já resolvido e fn_contrato_apontamentos passa a trazer a chave das exceções e os alertas de vínculo já revisados.
-- Pode ser rodado de novo sem erro.

-- ── versão do banco ─────────────────────────────────────────────────────────
create table if not exists public.schema_versao (
  versao       int primary key,
  nome         text not null,
  aplicada_em  timestamptz not null default now()
);
alter table public.schema_versao enable row level security;
drop policy if exists schema_versao_select on public.schema_versao;
create policy schema_versao_select on public.schema_versao for select to authenticated using ((select public.is_member()));
grant select on public.schema_versao to authenticated;

-- só o SQL Editor registra (lá não há usuário logado: auth.uid() é nulo); o app é recusado mesmo que alguém reconceda execução a todas as funções
create or replace function public.registrar_versao(p_versao int, p_nome text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null then raise exception 'Só o SQL Editor registra a versão do banco.' using errcode = '42501'; end if;
  insert into public.schema_versao (versao, nome) values (p_versao, p_nome) on conflict (versao) do nothing;
end $$;
revoke execute on function public.registrar_versao(int, text) from public, anon, authenticated;

create or replace function public.fn_versao_banco() returns int
language sql stable as $$ select coalesce(max(versao), 0) from public.schema_versao $$;

insert into public.schema_versao (versao, nome) select g, 'baseline (já aplicada antes do controle de versão)' from generate_series(1, 116) g on conflict (versao) do nothing;

-- ── tempo do cálculo de faturamento ─────────────────────────────────────────
create table if not exists public.fat_calculo_log (
  id                 bigint generated always as identity primary key,
  competencia        date not null,
  em                 timestamptz not null default now(),
  duracao_ms         int not null,
  linhas             int,
  contratos_travados int,
  por                uuid
);
alter table public.fat_calculo_log enable row level security;
drop policy if exists fat_calculo_log_select on public.fat_calculo_log;
create policy fat_calculo_log_select on public.fat_calculo_log for select to authenticated using ((select public.is_member()));
grant select on public.fat_calculo_log to authenticated;

-- chama o cálculo de sempre e guarda quanto tempo levou (não copia a função do cálculo)
create or replace function public.fat_calcular_medido(p_competencia date) returns jsonb
language plpgsql security definer set search_path = public as $$
declare t0 timestamptz := clock_timestamp(); r jsonb; ms int;
begin
  r := public.fat_calcular(p_competencia);
  ms := (extract(epoch from clock_timestamp() - t0) * 1000)::int;
  insert into public.fat_calculo_log (competencia, duracao_ms, linhas, contratos_travados, por)
  values (date_trunc('month', p_competencia)::date, ms, nullif(r ->> 'linhas', '')::int, nullif(r ->> 'contratos_travados', '')::int, auth.uid());
  return r || jsonb_build_object('duracao_ms', ms);
end $$;

create or replace function public.fn_calculo_log(p_limite int default 12) returns table (competencia date, em timestamptz, duracao_ms int, linhas int, contratos_travados int)
language sql stable as $$
  select l.competencia, l.em, l.duracao_ms, l.linhas, l.contratos_travados from public.fat_calculo_log l order by l.em desc limit greatest(coalesce(p_limite, 12), 1)
$$;

-- ── apontamentos do contrato: dar baixa ─────────────────────────────────────
create table if not exists public.contrato_apontamento_revisao (
  contrato  text not null references public.contratos (numero) on delete cascade,
  tipo      text not null,
  status    text not null check (status in ('justificado', 'ignorado')),
  nota      text,
  por       uuid,
  por_nome  text,
  em        timestamptz not null default now(),
  primary key (contrato, tipo)
);
alter table public.contrato_apontamento_revisao enable row level security;
drop policy if exists contrato_apontamento_revisao_select on public.contrato_apontamento_revisao;
create policy contrato_apontamento_revisao_select on public.contrato_apontamento_revisao for select to authenticated using ((select public.is_member()));
grant select on public.contrato_apontamento_revisao to authenticated;

-- status nulo reabre o apontamento; justificar exige a nota (mín. 5 caracteres)
create or replace function public.contrato_apontamento_revisar(p_contrato text, p_tipo text, p_status text, p_nota text default null) returns void
language plpgsql security definer set search_path = public as $$
declare v_nome text;
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para dar baixa nos apontamentos.' using errcode = '42501'; end if;
  if not exists (select 1 from public.contratos where numero = p_contrato) then raise exception 'Contrato % não encontrado.', p_contrato; end if;
  if nullif(trim(coalesce(p_tipo, '')), '') is null then raise exception 'Informe o apontamento.'; end if;
  if p_status is null then delete from public.contrato_apontamento_revisao where contrato = p_contrato and tipo = p_tipo; return; end if;
  if p_status not in ('justificado', 'ignorado') then raise exception 'Use justificado, ignorado ou vazio (reabrir).'; end if;
  if p_status = 'justificado' and length(trim(coalesce(p_nota, ''))) < 5 then raise exception 'Escreva a justificativa (mín. 5 caracteres).'; end if;
  select coalesce(nome, email) into v_nome from public.profiles where id = auth.uid();
  insert into public.contrato_apontamento_revisao (contrato, tipo, status, nota, por, por_nome, em) values (p_contrato, p_tipo, p_status, nullif(trim(coalesce(p_nota, '')), ''), auth.uid(), v_nome, now())
  on conflict (contrato, tipo) do update set status = excluded.status, nota = excluded.nota, por = excluded.por, por_nome = excluded.por_nome, em = now();
end $$;

create or replace function public.fn_contrato_apontamento_revisoes(p_numero text) returns table (tipo text, status text, nota text, por_nome text, em timestamptz)
language sql stable as $$ select r.tipo, r.status, r.nota, r.por_nome, r.em from public.contrato_apontamento_revisao r where r.contrato = p_numero order by r.em desc $$;

-- lista de contratos: o sinal que já tem baixa não conta
create or replace function public.fn_contratos_lista() returns table (
  numero text, cnpj text, cliente text, situacao text, vigencia_inicial date, vigencia_final date, valor_mensal numeric, projeto_omie text, indice text, modelo_renovacao text,
  qtd_servicos int, qtd_unidades int, empresas int[], valor_calculado numeric, sinais text[], fidelidade_meses int, fidelidade_fim date)
language sql stable as $$
  with comp as (select max(l.competencia) as c from public.fat_linhas l),
  svc as (
    select x.contrato, count(distinct x.codigo_produto)::int as n from (
      select i.contrato, i.codigo_produto from public.fat_itens i where i.status in ('ATIVO', 'SUSPENSO') and i.contrato is not null and i.pontual_em is null
      union select t.contrato, t.codigo_produto from public.contrato_servicos t) x group by x.contrato),
  und as (
    select x.contrato, count(*)::int as n, array_agg(distinct x.cod_empresa) as emp from (
      select i.contrato, i.cod_empresa, i.cod_unidade from public.fat_itens i where i.status in ('ATIVO', 'SUSPENSO') and i.contrato is not null and i.cod_unidade is not null
      union select l.contrato, l.cod_empresa, l.cod_unidade from public.fat_unidade_contrato l) x group by x.contrato),
  emo as (select o.codigo_omie as contrato, array_agg(distinct o.cod_empresa) as emp from public.fat_empresa_omie o group by o.codigo_omie),
  calc as (select l.contrato, round(sum(l.valor_calc) filter (where l.cobra), 2) as v from public.fat_linhas l where l.competencia = (select c from comp) and l.contrato is not null group by l.contrato)
  select k.numero, k.cnpj, coalesce(cl.nome_fantasia, cl.razao_social), k.situacao, k.vigencia_inicial, k.vigencia_final, k.valor_mensal, pj.projeto_omie, rp.indice, rp.modelo_renovacao,
         coalesce(svc.n, 0), coalesce(und.n, 0),
         (select coalesce(array_agg(distinct e order by e), '{}') from unnest(coalesce(und.emp, '{}') || coalesce(emo.emp, '{}')) e),
         calc.v,
         -- sinal que o analista já justificou ou ignorou na ficha do contrato não conta mais
         (select coalesce(array_agg(s), '{}'::text[]) from unnest(array_remove(array[
           case when k.situacao = 'Ativo' and coalesce(svc.n, 0) = 0 then 'sem_servico' end,
           case when k.situacao = 'Ativo' and coalesce(svc.n, 0) > 0 and coalesce(und.n, 0) = 0 then 'sem_unidade' end,
           case when k.situacao = 'Ativo' and k.vigencia_final is not null and k.vigencia_final < current_date then 'vigencia_vencida' end,
           case when k.situacao = 'Ativo' and (rp.indice is null or rp.modelo_renovacao is null) then 'sem_renovacao' end,
           case when k.situacao = 'Ativo' and calc.v is not null and k.valor_mensal > 0 and abs(k.valor_mensal - calc.v) > 1 then 'valor_diverge' end,
           case when k.situacao = 'Ativo' and pj.projeto_omie is null then 'sem_projeto' end
         ], null)) s where not exists (select 1 from public.contrato_apontamento_revisao r where r.contrato = k.numero and r.tipo = s)),
         k.fidelidade_meses,
         case when k.fidelidade_meses > 0 then (coalesce(k.fidelidade_inicio, k.vigencia_inicial) + (k.fidelidade_meses::text || ' months')::interval)::date end
    from public.contratos k
    join public.clientes cl on cl.cnpj = k.cnpj
    left join svc on svc.contrato = k.numero left join und on und.contrato = k.numero left join emo on emo.contrato = k.numero
    left join calc on calc.contrato = k.numero
    left join public.renovacao_perfil rp on rp.numero_contrato = k.numero
    left join public.fat_contrato_projeto pj on pj.contrato = k.numero
   order by k.numero
$$;;

create or replace function public.fn_contrato_apontamentos(p_numero text) returns jsonb
language plpgsql stable as $$
declare v_comp date; v_exc jsonb; v_vinc jsonb; v_rev jsonb;
begin
  select max(competencia) into v_comp from public.fat_linhas;
  if v_comp is null then return jsonb_build_object('competencia', null, 'excecoes', '[]'::jsonb, 'vinculos', '[]'::jsonb, 'vinculos_revisados', '[]'::jsonb); end if;
  select coalesce(jsonb_agg(jsonb_build_object('chave', e.chave, 'tipo', e.tipo, 'severidade', e.severidade, 'unidade', e.unidade, 'detalhe', e.detalhe, 'revisada', e.revisada) order by e.severidade, e.tipo), '[]'::jsonb) into v_exc
    from public.fat_excecoes(v_comp) e where e.contrato = p_numero;
  select coalesce(to_jsonb(v.alertas), '[]'::jsonb), coalesce(v.revisados, '[]'::jsonb) into v_vinc, v_rev from public.fn_fat_vinculos(v_comp) v where v.contrato = p_numero;
  return jsonb_build_object('competencia', v_comp, 'excecoes', v_exc, 'vinculos', coalesce(v_vinc, '[]'::jsonb), 'vinculos_revisados', coalesce(v_rev, '[]'::jsonb));
end $$;

-- ── catálogo de serviços (leve) ─────────────────────────────────────────────
-- Código SRV e nome já usados no cadastro e nos contratos: os campos de serviço não precisam mais baixar a tabela inteira de itens.
create or replace function public.fn_catalogo_servicos() returns table (codigo_produto text, produto text)
language sql stable as $$
  select distinct on (x.codigo_produto) x.codigo_produto, x.produto
    from (select i.codigo_produto, i.produto from public.fat_itens i union all select s.codigo_produto, s.produto from public.contrato_servicos s) x
   where x.codigo_produto is not null and nullif(trim(x.produto), '') is not null
   order by x.codigo_produto, x.produto
$$;

-- ── integridade dos vínculos (só leitura) ───────────────────────────────────
-- Regras: a empresa do Opslog pertence a UM cliente (CNPJ) e pode ter vários contratos; a unidade pode ter mais de um contrato; o código do Omie é o número do contrato.
create or replace function public.fn_integridade_vinculos() returns table (codigo text, titulo text, gravidade text, qtd int, exemplos jsonb)
language sql stable as $$
  with comp as (select max(u.competencia) as c from public.fat_uso u),
  nome as (select distinct on (u.cod_empresa) u.cod_empresa, u.empresa from public.fat_uso u order by u.cod_empresa, u.competencia desc),
  vinc as (
    select i.cod_empresa, k.cnpj from public.fat_itens i join public.contratos k on k.numero = i.contrato where i.cod_empresa is not null
    union select l.cod_empresa, k.cnpj from public.fat_unidade_contrato l join public.contratos k on k.numero = l.contrato
    union select o.cod_empresa, k.cnpj from public.fat_empresa_omie o join public.contratos k on k.numero = o.codigo_omie
    union select o.cod_empresa, regexp_replace(o.cnpj, '\D', '', 'g') from public.fat_empresa_omie o where o.cnpj is not null),
  empresas as (select n.cod_empresa from nome n union select i.cod_empresa from public.fat_itens i where i.cod_empresa is not null),
  c1 as (select jsonb_build_object('cod_empresa', v.cod_empresa, 'empresa', (select n.empresa from nome n where n.cod_empresa = v.cod_empresa), 'cnpjs', array_agg(distinct v.cnpj)) as o
           from vinc v group by v.cod_empresa having count(distinct v.cnpj) > 1),
  c2 as (select jsonb_build_object('cod_empresa', e.cod_empresa, 'empresa', (select n.empresa from nome n where n.cod_empresa = e.cod_empresa)) as o
           from empresas e where not exists (select 1 from vinc v where v.cod_empresa = e.cod_empresa)),
  c3 as (select jsonb_build_object('cod_empresa', u.cod_empresa, 'empresa', u.empresa, 'cod_unidade', u.cod_unidade, 'unidade', u.unidade, 'placas', u.placas) as o
           from public.fat_uso u where u.competencia = (select c from comp) and upper(coalesce(u.usada_para, '')) = 'OPERACIONAL' and coalesce(u.placas, 0) > 0
            and not exists (select 1 from public.fat_itens i where i.cod_empresa = u.cod_empresa and i.cod_unidade = u.cod_unidade and i.contrato is not null and i.status in ('ATIVO', 'SUSPENSO'))
            and not exists (select 1 from public.fat_unidade_contrato l where l.cod_empresa = u.cod_empresa and l.cod_unidade = u.cod_unidade)),
  c4 as (select jsonb_build_object('contrato', i.contrato, 'itens', count(*)) as o from public.fat_itens i where i.contrato is not null and not exists (select 1 from public.contratos k where k.numero = i.contrato) group by i.contrato),
  c5 as (select jsonb_build_object('contrato', k.numero, 'cnpj', k.cnpj) as o from public.contratos k
          where k.situacao = 'Ativo' and not exists (select 1 from public.contrato_servicos s where s.contrato = k.numero)
            and not exists (select 1 from public.fat_itens i where i.contrato = k.numero and i.status in ('ATIVO', 'SUSPENSO'))),
  c6 as (select jsonb_build_object('contrato', k.numero, 'cnpj', k.cnpj) as o from public.contratos k
          where k.situacao = 'Ativo' and (exists (select 1 from public.contrato_servicos s where s.contrato = k.numero) or exists (select 1 from public.fat_itens i where i.contrato = k.numero and i.status in ('ATIVO', 'SUSPENSO')))
            and not exists (select 1 from public.fat_itens i where i.contrato = k.numero and i.cod_unidade is not null) and not exists (select 1 from public.fat_unidade_contrato l where l.contrato = k.numero)),
  c7 as (select jsonb_build_object('contrato', s.contrato, 'servico', s.codigo_produto) as o from public.contrato_servicos s
          where not exists (select 1 from public.fat_itens i where i.contrato = s.contrato and i.codigo_produto = s.codigo_produto)),
  c8 as (select jsonb_build_object('cod_empresa', i.cod_empresa, 'cod_unidade', i.cod_unidade, 'unidade', max(i.unidade), 'contratos', array_agg(distinct i.contrato)) as o
           from public.fat_itens i where i.cod_unidade is not null and i.contrato is not null and not i.kit_contrato and i.status in ('ATIVO', 'SUSPENSO')
          group by i.cod_empresa, i.cod_unidade having count(distinct i.contrato) > 1),
  c9 as (select jsonb_build_object('cod_empresa', i.cod_empresa, 'no_cadastro', max(i.empresa), 'no_consolidado', max(n.empresa), 'itens', count(*)) as o
           from public.fat_itens i join nome n on n.cod_empresa = i.cod_empresa
          where i.empresa is not null and lower(trim(i.empresa)) <> lower(trim(n.empresa)) group by i.cod_empresa),
  c10 as (select jsonb_build_object('empresa', p.empresa, 'placas', count(*)) as o from public.fat_placas p
           where p.competencia = (select max(competencia) from public.fat_placas)
             and not exists (select 1 from public.fat_uso u where lower(trim(u.empresa)) = lower(trim(p.empresa))) group by p.empresa),
  c11 as (select jsonb_build_object('contrato', l.contrato, 'item', a.item_id, 'valor', a.valor) as o from public.fat_ajustes a join public.fat_linhas l on l.competencia = a.competencia and l.item_id = a.item_id where l.tipo_valor <> 'manual'),
  c12 as (select jsonb_build_object('numero_contrato', t.numero_contrato, 'titulos', count(*)) as o from public.titulos t
           where t.numero_contrato is not null and not exists (select 1 from public.contratos k where k.numero = t.numero_contrato) group by t.numero_contrato),
  c13 as (select jsonb_build_object('cnpj', c.cnpj, 'cliente', coalesce(c.nome_fantasia, c.razao_social)) as o from public.clientes c where not exists (select 1 from public.contratos k where k.cnpj = c.cnpj)),
  c14 as (select jsonb_build_object('contrato', v.contrato, 'servico', v.codigo_produto, 'motivo', v.motivo) as o from public.contrato_servico_validar v
          union all select jsonb_build_object('cliente', c.cnpj, 'motivo', c.validar_motivo) from public.clientes c where c.validar_motivo is not null)
  select x.codigo, x.titulo, x.gravidade, x.qtd, x.exemplos from (
    select 'empresa_varios_cnpj' as codigo, 'Empresa do Opslog ligada a mais de um CNPJ (a empresa deve pertencer a um cliente só)' as titulo, 'erro' as gravidade, count(*)::int as qtd, coalesce(to_jsonb((array_agg(o))[1:15]), '[]'::jsonb) as exemplos from c1
    union all select 'item_contrato_inexistente', 'Itens do cadastro com número de contrato que não existe nos contratos', 'erro', count(*)::int, coalesce(to_jsonb((array_agg(o))[1:15]), '[]'::jsonb) from c4
    union all select 'empresa_sem_cliente', 'Empresa sem nenhum cliente (CNPJ) ligado por contrato, código do Omie ou CNPJ da empresa', 'alerta', count(*)::int, coalesce(to_jsonb((array_agg(o))[1:15]), '[]'::jsonb) from c2
    union all select 'unidade_sem_contrato', 'Unidades operacionais com placas no último consolidado e sem contrato', 'alerta', count(*)::int, coalesce(to_jsonb((array_agg(o))[1:15]), '[]'::jsonb) from c3
    union all select 'contrato_ativo_sem_servico', 'Contratos ativos sem nenhum serviço', 'alerta', count(*)::int, coalesce(to_jsonb((array_agg(o))[1:15]), '[]'::jsonb) from c5
    union all select 'nome_divergente', 'Empresa com nome diferente entre o cadastro dos itens e o consolidado (os nomes não devem ligar nada)', 'alerta', count(*)::int, coalesce(to_jsonb((array_agg(o))[1:15]), '[]'::jsonb) from c9
    union all select 'placas_sem_codigo', 'Empresas do relatório de placas que não aparecem no consolidado (só se ligam por nome)', 'alerta', count(*)::int, coalesce(to_jsonb((array_agg(o))[1:15]), '[]'::jsonb) from c10
    union all select 'titulo_sem_contrato', 'Títulos com número de contrato que não existe nos contratos', 'alerta', count(*)::int, coalesce(to_jsonb((array_agg(o))[1:15]), '[]'::jsonb) from c12
    union all select 'contrato_ativo_sem_unidade', 'Contratos ativos com serviço e sem nenhuma unidade vinculada', 'info', count(*)::int, coalesce(to_jsonb((array_agg(o))[1:15]), '[]'::jsonb) from c6
    union all select 'servico_so_no_modelo', 'Serviços do contrato que ainda não viraram itens nas unidades', 'info', count(*)::int, coalesce(to_jsonb((array_agg(o))[1:15]), '[]'::jsonb) from c7
    union all select 'unidade_varios_contratos', 'Unidades com itens em mais de um contrato (permitido)', 'info', count(*)::int, coalesce(to_jsonb((array_agg(o))[1:15]), '[]'::jsonb) from c8
    union all select 'ajuste_em_linha_calculada', 'Ajustes manuais guardados em linhas que hoje são calculadas (ignorados no cálculo)', 'info', count(*)::int, coalesce(to_jsonb((array_agg(o))[1:15]), '[]'::jsonb) from c11
    union all select 'cliente_sem_contrato', 'Clientes sem nenhum contrato', 'info', count(*)::int, coalesce(to_jsonb((array_agg(o))[1:15]), '[]'::jsonb) from c13
    union all select 'a_validar', 'Itens lançados por importação ainda para validar (serviços e clientes)', 'info', count(*)::int, coalesce(to_jsonb((array_agg(o))[1:15]), '[]'::jsonb) from c14) x
  order by case x.gravidade when 'erro' then 1 when 'alerta' then 2 else 3 end, x.codigo
$$;

notify pgrst, 'reload schema';
select public.registrar_versao(117, 'versao_banco_calculo_log_integridade_apontamentos');
