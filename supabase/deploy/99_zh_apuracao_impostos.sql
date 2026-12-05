-- ProFin — atualização 0135 (Apuração de impostos: ISS, ICMS/DIFAL, PIS e COFINS). Para bancos que JÁ rodaram 0132 e 0133. Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0135 — Apuração de impostos do mês (ISS, ICMS/DIFAL, PIS e COFINS), no lugar da planilha “Apuração Impostos Federal_Estadual e Municipal”.
-- Reaproveita o que o Fechamento contábil já guarda (NFS-e, NF-e de saída e entrada, valores do mês, multas recebidas) e acrescenta:
--   • fc_nfe.uf + fc_fornecedor_uf: estado do fornecedor (o export de NF-e do Omie não traz); lembrado por CNPJ para os meses seguintes;
--   • fc_difal_regra: categorias de compra que não geram DIFAL (combustível, alimentação em viagem, informática, cursos);
--   • fc_difal_nota: ajuste por nota (alíquota interestadual, tratamento, estado);
--   • fc_mes: retenções de PIS/COFINS sofridas (relatório Recebimentos – Apuração Fiscal) e o valor de cada guia devolvido pela Contabix;
--   • fn_apuracao_impostos(mês): guias, DIFAL nota a nota e conferências.
-- Regras (as da planilha de 09/2026):
--   ISS 2% sobre as NFS-e de serviço (multas/recibos e canceladas ficam de fora); PIS 0,65% e COFINS 3% cumulativos sobre a mesma base, menos as retenções sofridas;
--   PIS/COFINS não cumulativos: vendas de produto + multas recebidas (1,65% / 7,6% pelo valor bruto) + receitas financeiras (0,65% / 4%: juros e multas, rendimentos, descontos obtidos)
--   menos os créditos das entradas; guia = máximo(0, débito − crédito), o excedente é saldo credor;
--   ICMS próprio = vendas de produto (naturezas “Venda…” e “Complementar…”); DIFAL de uso e consumo de compra fora de SC: alíquota interestadual 12% (4% se importado), interna de SC 17%, base “por dentro”.
-- Só administrador e analista leem e gravam. Pode ser rodado de novo sem erro.

alter table public.fc_nfe add column if not exists uf text;
alter table public.fc_mes
  add column if not exists ret_pis_cumulativo numeric(14, 2), add column if not exists ret_cofins_cumulativo numeric(14, 2),
  add column if not exists contabix_iss numeric(14, 2), add column if not exists contabix_icms numeric(14, 2),
  add column if not exists contabix_pis_cumulativo numeric(14, 2), add column if not exists contabix_cofins_cumulativo numeric(14, 2),
  add column if not exists contabix_pis_nao_cumulativo numeric(14, 2), add column if not exists contabix_cofins_nao_cumulativo numeric(14, 2);

create table if not exists public.fc_fornecedor_uf (
  cnpj text primary key check (cnpj ~ '^[0-9]+$'),
  uf   text not null check (uf ~ '^[A-Z]{2}$'),
  updated_at timestamptz not null default now(), updated_by uuid default auth.uid()
);
create table if not exists public.fc_difal_regra (
  categoria text primary key,
  motivo    text not null,
  updated_at timestamptz not null default now(), updated_by uuid default auth.uid()
);
create table if not exists public.fc_difal_nota (
  competencia date not null check (competencia = date_trunc('month', competencia)::date),
  numero text not null, serie text not null default '',
  aliquota_interestadual numeric(6, 4) check (aliquota_interestadual is null or (aliquota_interestadual >= 0 and aliquota_interestadual <= 0.2)),
  tratamento text check (tratamento is null or tratamento in ('difal', 'nao_cobrado', 'sem_efeito')),
  uf text check (uf is null or uf ~ '^[A-Z]{2}$'),
  observacao text,
  updated_at timestamptz not null default now(), updated_by uuid default auth.uid(),
  primary key (competencia, numero, serie)
);
alter table public.fc_fornecedor_uf enable row level security;
alter table public.fc_difal_regra enable row level security;
alter table public.fc_difal_nota enable row level security;
drop policy if exists fc_fornecedor_uf_select on public.fc_fornecedor_uf;
create policy fc_fornecedor_uf_select on public.fc_fornecedor_uf for select to authenticated using ((select public.has_role('admin', 'analista')));
drop policy if exists fc_difal_regra_select on public.fc_difal_regra;
create policy fc_difal_regra_select on public.fc_difal_regra for select to authenticated using ((select public.has_role('admin', 'analista')));
drop policy if exists fc_difal_nota_select on public.fc_difal_nota;
create policy fc_difal_nota_select on public.fc_difal_nota for select to authenticated using ((select public.has_role('admin', 'analista')));

insert into public.fc_difal_regra (categoria, motivo) values
  ('Combustível', 'Consumo imediato (abastecimento em viagem)'),
  ('Despesa de Viagem - Alimentação', 'Consumo imediato (alimentação em viagem)'),
  ('Equipamentos de Informática', 'Informática: alíquota interna de 12% (sem DIFAL). Confirmar NCM a NCM com a Contabix'),
  ('Cursos e Treinamentos', 'Produto isento')
on conflict (categoria) do nothing;

-- NF-e importada: guarda o estado quando o arquivo traz a coluna UF/Estado
create or replace function public.fc_importar_nfe(p_competencia date, p_tipo text, p_linhas jsonb, p_arquivo text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_mes date := date_trunc('month', p_competencia)::date; v_fora jsonb; v_n int;
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para importar o fechamento contábil.' using errcode = '42501'; end if;
  if p_tipo not in ('saida', 'entrada') then raise exception 'Tipo de NF-e inválido (saída ou entrada).'; end if;
  if p_linhas is null or jsonb_typeof(p_linhas) <> 'array' or jsonb_array_length(p_linhas) = 0 then raise exception 'Nenhuma NF-e para importar.'; end if;
  select coalesce(jsonb_object_agg(m, q), '{}'::jsonb) into v_fora from (
    select coalesce(to_char(date_trunc('month', nullif(x ->> 'data_emissao', '')::date), 'YYYY-MM'), 'sem data') m, count(*) q from jsonb_array_elements(p_linhas) x
     where date_trunc('month', nullif(x ->> 'data_emissao', '')::date)::date is distinct from v_mes group by 1) s;
  if v_fora <> '{}'::jsonb then raise exception 'O arquivo tem NF-e emitidas fora de %: %. Exporte só o mês do fechamento.', to_char(v_mes, 'MM/YYYY'), v_fora::text; end if;
  delete from public.fc_nfe where competencia = v_mes and tipo = p_tipo;
  insert into public.fc_nfe (competencia, tipo, numero, serie, data_emissao, situacao, operacao, natureza, cnpj, cliente, valor, categorias, valor_icms, valor_pis, valor_cofins, data_cancelamento, uf)
  select v_mes, p_tipo, x.numero, coalesce(x.serie, ''), x.data_emissao, x.situacao, x.operacao, x.natureza, x.cnpj, x.cliente, coalesce(x.valor, 0), x.categorias, coalesce(x.valor_icms, 0), coalesce(x.valor_pis, 0),
         coalesce(x.valor_cofins, 0), x.data_cancelamento, nullif(upper(left(trim(coalesce(x.uf, '')), 2)), '')
    from jsonb_to_recordset(p_linhas) as x(numero text, serie text, data_emissao date, situacao text, operacao text, natureza text, cnpj text, cliente text, valor numeric, categorias text,
         valor_icms numeric, valor_pis numeric, valor_cofins numeric, data_cancelamento date, uf text)
   where x.numero is not null
  on conflict (competencia, tipo, numero, serie) do nothing;
  get diagnostics v_n = row_count;
  return jsonb_build_object('competencia', v_mes, 'tipo', p_tipo, 'linhas', v_n, 'arquivo', p_arquivo);
end $$;

-- valores do mês: os da 0132 + retenções sofridas e valores das guias da Contabix
create or replace function public.fc_mes_salvar(p_competencia date, p_campos jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare v_mes date := date_trunc('month', p_competencia)::date;
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para alterar o fechamento contábil.' using errcode = '42501'; end if;
  insert into public.fc_mes (competencia) values (v_mes) on conflict (competencia) do nothing;
  update public.fc_mes m set
    rendimento_aplicacoes = case when p_campos ? 'rendimento_aplicacoes' then nullif(p_campos ->> 'rendimento_aplicacoes', '')::numeric else m.rendimento_aplicacoes end,
    descontos_obtidos     = case when p_campos ? 'descontos_obtidos' then nullif(p_campos ->> 'descontos_obtidos', '')::numeric else m.descontos_obtidos end,
    juros_multas_dre      = case when p_campos ? 'juros_multas_dre' then nullif(p_campos ->> 'juros_multas_dre', '')::numeric else m.juros_multas_dre end,
    credito_pis           = case when p_campos ? 'credito_pis' then nullif(p_campos ->> 'credito_pis', '')::numeric else m.credito_pis end,
    credito_cofins        = case when p_campos ? 'credito_cofins' then nullif(p_campos ->> 'credito_cofins', '')::numeric else m.credito_cofins end,
    prefeitura_total      = case when p_campos ? 'prefeitura_total' then nullif(p_campos ->> 'prefeitura_total', '')::numeric else m.prefeitura_total end,
    prefeitura_validado   = case when p_campos ? 'prefeitura_validado' then coalesce((p_campos ->> 'prefeitura_validado')::boolean, false) else m.prefeitura_validado end,
    observacao            = case when p_campos ? 'observacao' then nullif(trim(coalesce(p_campos ->> 'observacao', '')), '') else m.observacao end,
    ret_pis_cumulativo    = case when p_campos ? 'ret_pis_cumulativo' then nullif(p_campos ->> 'ret_pis_cumulativo', '')::numeric else m.ret_pis_cumulativo end,
    ret_cofins_cumulativo = case when p_campos ? 'ret_cofins_cumulativo' then nullif(p_campos ->> 'ret_cofins_cumulativo', '')::numeric else m.ret_cofins_cumulativo end,
    contabix_iss           = case when p_campos ? 'contabix_iss' then nullif(p_campos ->> 'contabix_iss', '')::numeric else m.contabix_iss end,
    contabix_icms          = case when p_campos ? 'contabix_icms' then nullif(p_campos ->> 'contabix_icms', '')::numeric else m.contabix_icms end,
    contabix_pis_cumulativo    = case when p_campos ? 'contabix_pis_cumulativo' then nullif(p_campos ->> 'contabix_pis_cumulativo', '')::numeric else m.contabix_pis_cumulativo end,
    contabix_cofins_cumulativo = case when p_campos ? 'contabix_cofins_cumulativo' then nullif(p_campos ->> 'contabix_cofins_cumulativo', '')::numeric else m.contabix_cofins_cumulativo end,
    contabix_pis_nao_cumulativo    = case when p_campos ? 'contabix_pis_nao_cumulativo' then nullif(p_campos ->> 'contabix_pis_nao_cumulativo', '')::numeric else m.contabix_pis_nao_cumulativo end,
    contabix_cofins_nao_cumulativo = case when p_campos ? 'contabix_cofins_nao_cumulativo' then nullif(p_campos ->> 'contabix_cofins_nao_cumulativo', '')::numeric else m.contabix_cofins_nao_cumulativo end,
    updated_at = now(), updated_by = auth.uid()
   where m.competencia = v_mes;
end $$;

-- estado do fornecedor, lembrado por CNPJ (vazio apaga)
create or replace function public.fc_fornecedor_uf_definir(p_cnpj text, p_uf text) returns void
language plpgsql security definer set search_path = public as $$
declare v_cnpj text := regexp_replace(coalesce(p_cnpj, ''), '\D', '', 'g'); v_uf text := upper(nullif(trim(coalesce(p_uf, '')), ''));
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para alterar a apuração de impostos.' using errcode = '42501'; end if;
  if v_cnpj = '' then raise exception 'Informe o CNPJ do fornecedor.'; end if;
  if v_uf is null then delete from public.fc_fornecedor_uf where cnpj = v_cnpj; return; end if;
  if v_uf !~ '^[A-Z]{2}$' then raise exception 'Estado inválido: use a sigla com 2 letras (ex.: SC).'; end if;
  insert into public.fc_fornecedor_uf (cnpj, uf) values (v_cnpj, v_uf) on conflict (cnpj) do update set uf = excluded.uf, updated_at = now(), updated_by = auth.uid();
end $$;

-- ajuste por nota de entrada: alíquota interestadual (ex.: 4% de produto importado), tratamento e estado. Tudo vazio apaga o ajuste.
create or replace function public.fc_difal_nota_definir(p_competencia date, p_numero text, p_serie text, p jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare v_mes date := date_trunc('month', p_competencia)::date; v_serie text := coalesce(p_serie, '');
        v_ali numeric := nullif(p ->> 'aliquota_interestadual', '')::numeric; v_tr text := nullif(p ->> 'tratamento', ''); v_uf text := upper(nullif(trim(coalesce(p ->> 'uf', '')), ''));
        v_obs text := nullif(trim(coalesce(p ->> 'observacao', '')), '');
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para alterar a apuração de impostos.' using errcode = '42501'; end if;
  if not exists (select 1 from public.fc_nfe where competencia = v_mes and tipo = 'entrada' and numero = p_numero and serie = v_serie) then raise exception 'NF-e de entrada % não encontrada em %.', p_numero, to_char(v_mes, 'MM/YYYY'); end if;
  if v_tr is not null and v_tr not in ('difal', 'nao_cobrado', 'sem_efeito') then raise exception 'Tratamento inválido.'; end if;
  if v_ali is not null and (v_ali < 0 or v_ali > 0.2) then raise exception 'Alíquota interestadual inválida (use de 0%% a 20%%).'; end if;
  if v_uf is not null and v_uf !~ '^[A-Z]{2}$' then raise exception 'Estado inválido: use a sigla com 2 letras (ex.: SC).'; end if;
  if v_ali is null and v_tr is null and v_uf is null and v_obs is null then
    delete from public.fc_difal_nota where competencia = v_mes and numero = p_numero and serie = v_serie; return;
  end if;
  insert into public.fc_difal_nota (competencia, numero, serie, aliquota_interestadual, tratamento, uf, observacao) values (v_mes, p_numero, v_serie, v_ali, v_tr, v_uf, v_obs)
  on conflict (competencia, numero, serie) do update set aliquota_interestadual = excluded.aliquota_interestadual, tratamento = excluded.tratamento, uf = excluded.uf, observacao = excluded.observacao, updated_at = now(), updated_by = auth.uid();
end $$;

create or replace function public.fc_difal_regra_salvar(p_categoria text, p_motivo text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para alterar a apuração de impostos.' using errcode = '42501'; end if;
  if nullif(trim(coalesce(p_categoria, '')), '') is null then raise exception 'Informe a categoria.'; end if;
  insert into public.fc_difal_regra (categoria, motivo) values (trim(p_categoria), coalesce(nullif(trim(coalesce(p_motivo, '')), ''), 'Sem DIFAL'))
  on conflict (categoria) do update set motivo = excluded.motivo, updated_at = now(), updated_by = auth.uid();
end $$;

create or replace function public.fc_difal_regra_remover(p_categoria text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para alterar a apuração de impostos.' using errcode = '42501'; end if;
  delete from public.fc_difal_regra where categoria = p_categoria;
end $$;

-- a apuração do mês
create or replace function public.fn_apuracao_impostos(p_competencia date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_mes date := date_trunc('month', p_competencia)::date;
  fc jsonb; m public.fc_mes%rowtype;
  v_base numeric; v_iss numeric; v_pis_c numeric; v_cof_c numeric;
  v_icms_deb numeric; v_pis_venda numeric; v_cof_venda numeric; v_saidas_venda numeric;
  v_mult_bruto numeric; v_mult_qtd int;
  v_fin_juros numeric; v_fin_rend numeric; v_fin_desc numeric;
  v_pis_nc_deb numeric; v_cof_nc_deb numeric;
  v_ent jsonb; v_cred_pis_ent numeric; v_cred_cof_ent numeric; v_ent_qtd int; v_difal numeric;
  v_cred_pis numeric; v_cred_cof numeric; v_cred_origem text;
  v_info_difal numeric; v_info_valor numeric; v_sem_uf int; v_sem_uf_valor numeric;
  v_remessas jsonb; v_faltando jsonb;
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para ver a apuração de impostos.' using errcode = '42501'; end if;
  fc := public.fn_fechamento_contabil(v_mes);
  select * into m from public.fc_mes where competencia = v_mes;

  -- serviços: ISS, PIS e COFINS cumulativos
  v_base := coalesce((fc ->> 'servicos_iss')::numeric, 0);
  v_iss := round(v_base * 0.02, 2); v_pis_c := round(v_base * 0.0065, 2); v_cof_c := round(v_base * 0.03, 2);

  -- produtos vendidos (débito de ICMS e de PIS/COFINS não cumulativos)
  select coalesce(sum(valor_icms) filter (where coalesce(natureza, operacao, '') ilike 'venda%' or coalesce(natureza, operacao, '') ilike 'complementar%'), 0),
         coalesce(sum(valor_pis) filter (where coalesce(natureza, operacao, '') ilike 'venda%'), 0),
         coalesce(sum(valor_cofins) filter (where coalesce(natureza, operacao, '') ilike 'venda%'), 0),
         coalesce(sum(valor) filter (where coalesce(natureza, operacao, '') ilike 'venda%'), 0)
    into v_icms_deb, v_pis_venda, v_cof_venda, v_saidas_venda
    from public.fc_nfe
   where competencia = v_mes and tipo = 'saida' and data_cancelamento is null and lower(coalesce(situacao, '')) not like '%cancel%' and lower(coalesce(situacao, '')) not like '%inutiliz%';
  -- saídas que não são venda mas saíram com imposto destacado (ex.: remessa para conserto)
  select coalesce(jsonb_agg(jsonb_build_object('numero', numero, 'serie', serie, 'cliente', cliente, 'natureza', coalesce(natureza, operacao), 'valor', valor, 'icms', valor_icms, 'pis', valor_pis, 'cofins', valor_cofins) order by numero), '[]'::jsonb)
    into v_remessas
    from public.fc_nfe
   where competencia = v_mes and tipo = 'saida' and data_cancelamento is null and lower(coalesce(situacao, '')) not like '%cancel%' and lower(coalesce(situacao, '')) not like '%inutiliz%'
     and not (coalesce(natureza, operacao, '') ilike 'venda%' or coalesce(natureza, operacao, '') ilike 'complementar%') and (valor_icms > 0 or valor_pis > 0 or valor_cofins > 0);

  -- multas recebidas no mês: PIS 1,65% / COFINS 7,6% pelo valor bruto (antes das retenções)
  select coalesce(sum(valor_conta), 0), count(*)::int into v_mult_bruto, v_mult_qtd from public.fn_fc_multas_recebidas(v_mes);
  -- receitas financeiras: PIS 0,65% / COFINS 4%
  v_fin_juros := coalesce(m.juros_multas_dre, (fc ->> 'juros_multas_sugerido')::numeric, 0);
  v_fin_rend := coalesce(m.rendimento_aplicacoes, (fc ->> 'rendimento_sugerido')::numeric, 0);
  v_fin_desc := coalesce(m.descontos_obtidos, 0);
  v_pis_nc_deb := round(v_pis_venda + v_mult_bruto * 0.0165 + (v_fin_juros + v_fin_rend + v_fin_desc) * 0.0065, 2);
  v_cof_nc_deb := round(v_cof_venda + v_mult_bruto * 0.076 + (v_fin_juros + v_fin_rend + v_fin_desc) * 0.04, 2);

  -- entradas: classificação do DIFAL e créditos de PIS/COFINS
  with ent as (
    select e.*, regexp_replace(coalesce(e.cnpj, ''), '\D', '', 'g') as cnpj_d,
           (e.data_cancelamento is not null or lower(coalesce(e.situacao, '')) like '%cancel%' or lower(coalesce(e.situacao, '')) like '%inutiliz%') as cancelada
      from public.fc_nfe e where e.competencia = v_mes and e.tipo = 'entrada'
  ), b as (
    select ent.*, n.aliquota_interestadual as ali_nota, n.tratamento as tr_nota, n.observacao as obs_nota,
           upper(coalesce(nullif(n.uf, ''), nullif(ent.uf, ''), f.uf)) as uf_ef,
           case when nullif(n.uf, '') is not null then 'nota' when nullif(ent.uf, '') is not null then 'arquivo' when f.uf is not null then 'fornecedor' end as uf_origem,
           (coalesce(ent.natureza, '') || ' ' || coalesce(ent.operacao, '') || ' ' || coalesce(ent.categorias, '')) ~* '(devolu|retorno)' as retorno,
           (select count(*) from unnest(string_to_array(coalesce(ent.categorias, ''), ';')) c where trim(c) <> '') as qtd_cat,
           (select count(*) from unnest(string_to_array(coalesce(ent.categorias, ''), ';')) c join public.fc_difal_regra r on lower(trim(c)) = lower(r.categoria)) as qtd_cat_regra,
           (select string_agg(distinct r.motivo, '; ') from unnest(string_to_array(coalesce(ent.categorias, ''), ';')) c join public.fc_difal_regra r on lower(trim(c)) = lower(r.categoria)) as motivo_regra
      from ent left join public.fc_difal_nota n on n.competencia = ent.competencia and n.numero = ent.numero and n.serie = ent.serie
      left join public.fc_fornecedor_uf f on f.cnpj = ent.cnpj_d and ent.cnpj_d <> ''
  ), c as (
    select b.*, coalesce(b.ali_nota, 0.12) as ali,
           case when b.cancelada then 'cancelada'
                when b.tr_nota = 'sem_efeito' or (b.tr_nota is null and b.retorno) then 'sem_efeito'
                when b.uf_ef is null then 'sem_uf'
                when b.uf_ef = 'SC' then 'dentro_sc'
                when b.tr_nota = 'nao_cobrado' or (b.tr_nota is null and b.qtd_cat > 0 and b.qtd_cat = b.qtd_cat_regra) then 'nao_cobrado'
                else 'difal' end as sit
      from b
  ), d as (
    select c.*, c.valor * c.ali as icms_inter,
           ((c.valor - c.valor * c.ali) / (1 - 0.17)) as base_interna,
           ((c.valor - c.valor * c.ali) / (1 - 0.17)) * 0.17 as icms_interno,
           ((c.valor - c.valor * c.ali) / (1 - 0.17)) * 0.17 - c.valor * c.ali as difal_calc
      from c
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'numero', numero, 'serie', serie, 'data_emissao', data_emissao, 'situacao', situacao, 'cnpj', cnpj, 'cliente', cliente, 'valor', valor, 'categorias', categorias, 'natureza', coalesce(natureza, operacao),
           'valor_icms', valor_icms, 'valor_pis', valor_pis, 'valor_cofins', valor_cofins,
           'uf', uf_ef, 'uf_origem', uf_origem, 'sit', sit, 'aliquota_interestadual', ali, 'aliquota_ajustada', ali_nota is not null, 'tratamento_ajustado', tr_nota, 'observacao', obs_nota, 'motivo_regra', motivo_regra,
           'icms_interestadual', round(icms_inter::numeric, 2), 'base_interna', round(base_interna::numeric, 2), 'icms_interno', round(icms_interno::numeric, 2),
           'difal', case when sit = 'difal' then round(difal_calc::numeric, 2) else 0 end, 'difal_se_cobrado', case when sit = 'nao_cobrado' then round(difal_calc::numeric, 2) else 0 end
         ) order by numero, serie), '[]'::jsonb),
         coalesce(sum(valor_pis) filter (where sit not in ('cancelada', 'sem_efeito')), 0), coalesce(sum(valor_cofins) filter (where sit not in ('cancelada', 'sem_efeito')), 0),
         count(*) filter (where sit not in ('cancelada'))::int,
         round(coalesce(sum(difal_calc) filter (where sit = 'difal'), 0)::numeric, 2),
         round(coalesce(sum(difal_calc) filter (where sit = 'nao_cobrado' and coalesce(categorias, '') ~* 'inform'), 0)::numeric, 2), coalesce(sum(valor) filter (where sit = 'nao_cobrado' and coalesce(categorias, '') ~* 'inform'), 0),
         count(*) filter (where sit = 'sem_uf')::int, coalesce(sum(valor) filter (where sit = 'sem_uf'), 0)
    into v_ent, v_cred_pis_ent, v_cred_cof_ent, v_ent_qtd, v_difal, v_info_difal, v_info_valor, v_sem_uf, v_sem_uf_valor
    from d;

  -- créditos: das NF-e de entrada, quando importadas; senão os valores digitados no fechamento contábil
  if v_ent_qtd > 0 then v_cred_pis := round(v_cred_pis_ent, 2); v_cred_cof := round(v_cred_cof_ent, 2); v_cred_origem := 'entradas';
  else v_cred_pis := coalesce(m.credito_pis, 0); v_cred_cof := coalesce(m.credito_cofins, 0); v_cred_origem := 'digitado'; end if;

  select coalesce(jsonb_agg(f.rotulo order by f.ord), '[]'::jsonb) into v_faltando
    from (values (1, 'Retenção de PIS (cumulativo)', m.ret_pis_cumulativo), (2, 'Retenção de COFINS (cumulativo)', m.ret_cofins_cumulativo)) as f(ord, rotulo, valor) where f.valor is null;

  return jsonb_build_object(
    'competencia', v_mes, 'prazo_contabix', (v_mes + interval '1 month')::date + 9,
    'base_servicos', v_base, 'iss', v_iss, 'iss_nfse', round(coalesce((fc ->> 'iss')::numeric, 0), 2), 'prefeitura_total', fc -> 'prefeitura_total', 'prefeitura_validado', coalesce((fc ->> 'prefeitura_validado')::boolean, false),
    'nfse_qtd', coalesce((fc ->> 'nfse_linhas')::int, 0) - coalesce((fc ->> 'nfse_canceladas')::int, 0), 'nfse_canceladas', coalesce((fc ->> 'nfse_canceladas')::int, 0), 'nfse_canceladas_valor', coalesce((fc ->> 'nfse_canceladas_valor')::numeric, 0),
    'multas_emitidas', coalesce((fc ->> 'multas')::numeric, 0),
    'pis_c_debito', v_pis_c, 'cofins_c_debito', v_cof_c, 'ret_pis_c', coalesce(m.ret_pis_cumulativo, 0), 'ret_cofins_c', coalesce(m.ret_cofins_cumulativo, 0),
    'pis_c_guia', round(greatest(0, v_pis_c - coalesce(m.ret_pis_cumulativo, 0)), 2), 'cofins_c_guia', round(greatest(0, v_cof_c - coalesce(m.ret_cofins_cumulativo, 0)), 2),
    'saidas_venda_valor', v_saidas_venda, 'icms_debito', v_icms_deb, 'pis_venda', v_pis_venda, 'cofins_venda', v_cof_venda
  ) || jsonb_build_object(
    'multas_recebidas_bruto', v_mult_bruto, 'multas_recebidas_qtd', v_mult_qtd, 'multas_pis', round(v_mult_bruto * 0.0165, 2), 'multas_cofins', round(v_mult_bruto * 0.076, 2),
    'fin_juros_multas', v_fin_juros, 'fin_rendimentos', v_fin_rend, 'fin_descontos', v_fin_desc,
    'fin_pis', round((v_fin_juros + v_fin_rend + v_fin_desc) * 0.0065, 2), 'fin_cofins', round((v_fin_juros + v_fin_rend + v_fin_desc) * 0.04, 2),
    'pis_nc_debito', v_pis_nc_deb, 'cofins_nc_debito', v_cof_nc_deb, 'credito_pis', v_cred_pis, 'credito_cofins', v_cred_cof, 'credito_origem', v_cred_origem,
    'credito_pis_digitado', m.credito_pis, 'credito_cofins_digitado', m.credito_cofins,
    'pis_nc_guia', round(greatest(0, v_pis_nc_deb - v_cred_pis), 2), 'cofins_nc_guia', round(greatest(0, v_cof_nc_deb - v_cred_cof), 2),
    'pis_nc_saldo_credor', round(greatest(0, v_cred_pis - v_pis_nc_deb), 2), 'cofins_nc_saldo_credor', round(greatest(0, v_cred_cof - v_cof_nc_deb), 2)
  ) || jsonb_build_object(
    'difal', v_difal, 'icms_guia', round(v_icms_deb + v_difal, 2),
    'total_guias', round(v_iss + v_difal + v_icms_deb + greatest(0, v_pis_c - coalesce(m.ret_pis_cumulativo, 0)) + greatest(0, v_cof_c - coalesce(m.ret_cofins_cumulativo, 0)) + greatest(0, v_pis_nc_deb - v_cred_pis) + greatest(0, v_cof_nc_deb - v_cred_cof), 2),
    'contabix', jsonb_build_object('iss', m.contabix_iss, 'icms', m.contabix_icms, 'pis_c', m.contabix_pis_cumulativo, 'cofins_c', m.contabix_cofins_cumulativo, 'pis_nc', m.contabix_pis_nao_cumulativo, 'cofins_nc', m.contabix_cofins_nao_cumulativo),
    'ret_pis_cumulativo', m.ret_pis_cumulativo, 'ret_cofins_cumulativo', m.ret_cofins_cumulativo,
    'entradas_qtd', v_ent_qtd, 'entradas_sem_uf', v_sem_uf, 'entradas_sem_uf_valor', v_sem_uf_valor, 'nao_cobrado_informatica_valor', v_info_valor, 'nao_cobrado_informatica_difal', v_info_difal,
    'entradas', v_ent, 'saidas_fora_de_venda_com_imposto', v_remessas,
    'remessas_comodato', coalesce((fc ->> 'remessas_comodato')::numeric, 0), 'perdas_qtd', coalesce((fc ->> 'perdas_qtd')::int, 0), 'perdas_valor', coalesce((fc ->> 'perdas_valor')::numeric, 0),
    'valores_faltando', v_faltando || coalesce(fc -> 'valores_faltando', '[]'::jsonb)
  );
end $$;

grant execute on function public.fc_importar_nfe(date, text, jsonb, text), public.fc_mes_salvar(date, jsonb), public.fc_fornecedor_uf_definir(text, text), public.fc_difal_nota_definir(date, text, text, jsonb),
  public.fc_difal_regra_salvar(text, text), public.fc_difal_regra_remover(text), public.fn_apuracao_impostos(date) to authenticated;

notify pgrst, 'reload schema';
select public.registrar_versao(135, 'apuracao_impostos');
