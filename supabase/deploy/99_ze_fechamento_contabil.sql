-- ProFin — atualização 0132 (Fechamento contábil: NFS-e e NF-e do Omie, valores informados, totais do faturamento, PDD, perdas e multas recebidas). Para bancos que JÁ rodaram 0131. Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0132 — Fechamento contábil do mês (faturamento para ISS, PIS e COFINS, PDD e perdas).
-- Hoje feito em planilha (“Faturamento <mês>”): painel de NFS-e do Omie, NF-e de saída e entrada, Contas a Receber, DRE e relatório fiscal. Aqui:
--   • fc_nfse / fc_nfe: o painel de NFS-e e as NF-e de saída e de entrada do mês, importados do Omie (a importação do mês substitui a anterior);
--   • fc_mes: valores que vêm da DRE e do relatório fiscal do Omie e da Prefeitura (rendimento de aplicações, descontos obtidos, juros e multas da DRE, crédito de PIS e COFINS,
--     total de serviços na Prefeitura e se foi validado), por mês;
--   • fn_fechamento_contabil(mês): os totais da aba “Totais Faturamento” — serviços (ISS) por tipo (implantação/setup, patrocínio, recorrência, infoprodutos), multas, produtos e o
--     faturamento geral —, mais as retenções, as conferências (Prefeitura, notas sem categoria, canceladas), a PDD, as perdas e as multas recebidas;
--   • fc_nfse_implantacao_definir: a NFS-e de implantação/setup é marcada automaticamente quando a nota tem retenção de impostos (PIS, COFINS, CSLL, IR ou INSS) e pode ser ajustada à mão;
--   • fn_fc_perdas / fn_fc_multas_recebidas: as listas das abas PERDAS e Multas Recebidas.
-- Só administrador e analista gravam, pelas funções. Pode ser rodado de novo sem erro.

create table if not exists public.fc_mes (
  competencia          date primary key check (competencia = date_trunc('month', competencia)::date),
  rendimento_aplicacoes numeric(14, 2),
  descontos_obtidos    numeric(14, 2),
  juros_multas_dre     numeric(14, 2),
  credito_pis          numeric(14, 2),
  credito_cofins       numeric(14, 2),
  prefeitura_total     numeric(14, 2),
  prefeitura_validado  boolean not null default false,
  observacao           text,
  updated_at           timestamptz not null default now(),
  updated_by           uuid default auth.uid()
);

create table if not exists public.fc_nfse (
  competencia         date not null check (competencia = date_trunc('month', competencia)::date),
  numero              text not null,
  data_emissao        date,
  situacao            text,
  contrato            text,
  os                  text,
  rps                 text,
  cnpj                text,
  cliente             text,
  valor_total         numeric(14, 2) not null default 0,
  valor_iss           numeric(14, 4) not null default 0,
  retido              text,
  valor_pis           numeric(14, 2) not null default 0,
  valor_cofins        numeric(14, 2) not null default 0,
  valor_csl           numeric(14, 2) not null default 0,
  valor_ir            numeric(14, 2) not null default 0,
  valor_inss          numeric(14, 2) not null default 0,
  categorias          text,
  data_cancelamento   date,
  implantacao         boolean not null default false,
  implantacao_manual  boolean not null default false,
  primary key (competencia, numero)
);

create table if not exists public.fc_nfe (
  competencia  date not null check (competencia = date_trunc('month', competencia)::date),
  tipo         text not null check (tipo in ('saida', 'entrada')),
  numero       text not null,
  serie        text not null default '',
  data_emissao date,
  situacao     text,
  operacao     text,
  natureza     text,
  cnpj         text,
  cliente      text,
  valor        numeric(14, 2) not null default 0,
  categorias   text,
  valor_icms   numeric(14, 2) not null default 0,
  valor_pis    numeric(14, 2) not null default 0,
  valor_cofins numeric(14, 2) not null default 0,
  data_cancelamento date,
  primary key (competencia, tipo, numero, serie)
);

alter table public.fc_mes enable row level security;
alter table public.fc_nfse enable row level security;
alter table public.fc_nfe enable row level security;
drop policy if exists fc_mes_select on public.fc_mes;
create policy fc_mes_select on public.fc_mes for select to authenticated using ((select public.has_role('admin', 'analista')));
drop policy if exists fc_nfse_select on public.fc_nfse;
create policy fc_nfse_select on public.fc_nfse for select to authenticated using ((select public.has_role('admin', 'analista')));
drop policy if exists fc_nfe_select on public.fc_nfe;
create policy fc_nfe_select on public.fc_nfe for select to authenticated using ((select public.has_role('admin', 'analista')));
grant select on public.fc_mes, public.fc_nfse, public.fc_nfe to authenticated;

-- NFS-e de implantação/setup: a nota tem retenção de impostos (PIS, COFINS, CSLL, IR ou INSS). Conferido com o fechamento de agosto/2026: as 26 notas com retenção somam 59.775,35 e as 565 sem retenção, 1.492.695,81 (recorrência).
drop function if exists public.fc_nfse_auto_implantacao(text, numeric, text);
create or replace function public.fc_nfse_auto_implantacao(p_pis numeric, p_cofins numeric, p_csl numeric, p_ir numeric, p_inss numeric) returns boolean
language sql immutable as $$
  select coalesce(p_pis, 0) + coalesce(p_cofins, 0) + coalesce(p_csl, 0) + coalesce(p_ir, 0) + coalesce(p_inss, 0) > 0
$$;

create or replace function public.fc_importar_nfse(p_competencia date, p_linhas jsonb, p_arquivo text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_mes date := date_trunc('month', p_competencia)::date; v_fora jsonb; v_n int; v_manual jsonb;
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para importar o fechamento contábil.' using errcode = '42501'; end if;
  if p_linhas is null or jsonb_typeof(p_linhas) <> 'array' or jsonb_array_length(p_linhas) = 0 then raise exception 'Nenhuma NFS-e para importar.'; end if;
  select coalesce(jsonb_object_agg(m, q), '{}'::jsonb) into v_fora from (
    select coalesce(to_char(date_trunc('month', nullif(x ->> 'data_emissao', '')::date), 'YYYY-MM'), 'sem data') m, count(*) q from jsonb_array_elements(p_linhas) x
     where date_trunc('month', nullif(x ->> 'data_emissao', '')::date)::date is distinct from v_mes group by 1) s;
  if v_fora <> '{}'::jsonb then raise exception 'O arquivo tem NFS-e emitidas fora de %: %. Exporte só o mês do fechamento.', to_char(v_mes, 'MM/YYYY'), v_fora::text; end if;
  -- o que foi ajustado à mão (implantação) sobrevive à nova importação
  select coalesce(jsonb_object_agg(numero, implantacao), '{}'::jsonb) into v_manual from public.fc_nfse where competencia = v_mes and implantacao_manual;
  delete from public.fc_nfse where competencia = v_mes;
  insert into public.fc_nfse (competencia, numero, data_emissao, situacao, contrato, os, rps, cnpj, cliente, valor_total, valor_iss, retido, valor_pis, valor_cofins, valor_csl, valor_ir, valor_inss, categorias, data_cancelamento, implantacao, implantacao_manual)
  select v_mes, x.numero, x.data_emissao, x.situacao, x.contrato, x.os, x.rps, x.cnpj, x.cliente, coalesce(x.valor_total, 0), coalesce(x.valor_iss, 0), x.retido, coalesce(x.valor_pis, 0), coalesce(x.valor_cofins, 0),
         coalesce(x.valor_csl, 0), coalesce(x.valor_ir, 0), coalesce(x.valor_inss, 0), x.categorias, x.data_cancelamento,
         coalesce((v_manual ->> x.numero)::boolean, public.fc_nfse_auto_implantacao(x.valor_pis, x.valor_cofins, x.valor_csl, x.valor_ir, x.valor_inss)), v_manual ? x.numero
    from jsonb_to_recordset(p_linhas) as x(numero text, data_emissao date, situacao text, contrato text, os text, rps text, cnpj text, cliente text, valor_total numeric, valor_iss numeric, retido text,
         valor_pis numeric, valor_cofins numeric, valor_csl numeric, valor_ir numeric, valor_inss numeric, categorias text, data_cancelamento date)
   where x.numero is not null
  on conflict (competencia, numero) do update set valor_total = fc_nfse.valor_total + excluded.valor_total;   -- número repetido no arquivo: soma, não perde
  get diagnostics v_n = row_count;
  return jsonb_build_object('competencia', v_mes, 'linhas', v_n, 'arquivo', p_arquivo,
    'implantacao_automatica', (select count(*) from public.fc_nfse where competencia = v_mes and implantacao and not implantacao_manual));
end $$;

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
  insert into public.fc_nfe (competencia, tipo, numero, serie, data_emissao, situacao, operacao, natureza, cnpj, cliente, valor, categorias, valor_icms, valor_pis, valor_cofins, data_cancelamento)
  select v_mes, p_tipo, x.numero, coalesce(x.serie, ''), x.data_emissao, x.situacao, x.operacao, x.natureza, x.cnpj, x.cliente, coalesce(x.valor, 0), x.categorias, coalesce(x.valor_icms, 0), coalesce(x.valor_pis, 0),
         coalesce(x.valor_cofins, 0), x.data_cancelamento
    from jsonb_to_recordset(p_linhas) as x(numero text, serie text, data_emissao date, situacao text, operacao text, natureza text, cnpj text, cliente text, valor numeric, categorias text,
         valor_icms numeric, valor_pis numeric, valor_cofins numeric, data_cancelamento date)
   where x.numero is not null
  on conflict (competencia, tipo, numero, serie) do nothing;
  get diagnostics v_n = row_count;
  return jsonb_build_object('competencia', v_mes, 'tipo', p_tipo, 'linhas', v_n, 'arquivo', p_arquivo);
end $$;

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
    updated_at = now(), updated_by = auth.uid()
   where m.competencia = v_mes;
end $$;

create or replace function public.fc_nfse_implantacao_definir(p_competencia date, p_numero text, p_valor boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para alterar o fechamento contábil.' using errcode = '42501'; end if;
  update public.fc_nfse set implantacao = coalesce(p_valor, false), implantacao_manual = true where competencia = date_trunc('month', p_competencia)::date and numero = p_numero;
  if not found then raise exception 'NFS-e % não encontrada neste mês.', p_numero; end if;
end $$;

-- Tipo da NFS-e no fechamento: multas e cancelamentos (não pagam ISS), patrocínio, infoprodutos, implantação/setup ou recorrência (serviços e comodato)
create or replace function public.fc_nfse_tipo(p_categorias text, p_implantacao boolean) returns text
language sql immutable as $$
  select case when p_categorias ilike '%multas contratuais%' then 'multas'
              when p_categorias ilike '%patroc%' then 'patrocinio'
              when p_categorias ilike '%infoproduto%' then 'infoprodutos'
              when p_implantacao then 'implantacao'
              else 'recorrencia' end
$$;

create or replace function public.fn_fechamento_contabil(p_competencia date) returns jsonb
language plpgsql stable as $$
declare
  v_mes date := date_trunc('month', p_competencia)::date; v_fim date := (date_trunc('month', p_competencia) + interval '1 month')::date - 1;
  j jsonb; m public.fc_mes; v_prod numeric; v_pdd record; v_perd record; v_mul record; v_sug record; v_serv numeric; v_mult numeric;
begin
  select * into m from public.fc_mes where competencia = v_mes;
  select jsonb_build_object(
    'nfse_linhas', count(*), 'nfse_canceladas', count(*) filter (where cancelada), 'nfse_canceladas_valor', coalesce(sum(valor_total) filter (where cancelada), 0),
    'total_nfse', coalesce(sum(valor_total) filter (where not cancelada), 0),
    'implantacao', coalesce(sum(valor_total) filter (where not cancelada and tipo = 'implantacao'), 0), 'patrocinio', coalesce(sum(valor_total) filter (where not cancelada and tipo = 'patrocinio'), 0),
    'recorrencia', coalesce(sum(valor_total) filter (where not cancelada and tipo = 'recorrencia'), 0), 'infoprodutos', coalesce(sum(valor_total) filter (where not cancelada and tipo = 'infoprodutos'), 0),
    'multas', coalesce(sum(valor_total) filter (where not cancelada and tipo = 'multas'), 0),
    'iss', coalesce(sum(valor_iss) filter (where not cancelada), 0), 'pis_retido', coalesce(sum(valor_pis) filter (where not cancelada), 0), 'cofins_retido', coalesce(sum(valor_cofins) filter (where not cancelada), 0),
    'csl_retido', coalesce(sum(valor_csl) filter (where not cancelada), 0), 'ir_retido', coalesce(sum(valor_ir) filter (where not cancelada), 0), 'inss_retido', coalesce(sum(valor_inss) filter (where not cancelada), 0),
    'sem_categoria', count(*) filter (where not cancelada and nullif(trim(coalesce(categorias, '')), '') is null),
    'implantacao_manual', count(*) filter (where not cancelada and implantacao_manual),
    'implantacao_notas', count(*) filter (where not cancelada and tipo = 'implantacao'))
    into j
    from (select n.*, (n.data_cancelamento is not null or lower(coalesce(n.situacao, '')) like '%cancel%') as cancelada, public.fc_nfse_tipo(n.categorias, n.implantacao) as tipo
            from public.fc_nfse n where n.competencia = v_mes) x;
  v_serv := (j ->> 'implantacao')::numeric + (j ->> 'patrocinio')::numeric + (j ->> 'recorrencia')::numeric + (j ->> 'infoprodutos')::numeric;
  v_mult := (j ->> 'multas')::numeric;
  -- produtos: NF-e de saída que é venda (as remessas em comodato, devoluções e complementares não são receita)
  select coalesce(sum(valor), 0) into v_prod from public.fc_nfe
   where competencia = v_mes and tipo = 'saida' and data_cancelamento is null and lower(coalesce(situacao, '')) not like '%cancel%' and coalesce(natureza, operacao, '') ilike '%venda%';
  j := j || jsonb_build_object('servicos_iss', v_serv, 'produtos', v_prod, 'faturamento_geral', v_serv + v_mult + v_prod,
    'nfe_saida_linhas', (select count(*) from public.fc_nfe where competencia = v_mes and tipo = 'saida'), 'nfe_entrada_linhas', (select count(*) from public.fc_nfe where competencia = v_mes and tipo = 'entrada'),
    'remessas_comodato', (select coalesce(sum(valor), 0) from public.fc_nfe where competencia = v_mes and tipo = 'saida' and data_cancelamento is null and natureza ilike '%comodato%'),
    'prefeitura_total', m.prefeitura_total, 'prefeitura_validado', coalesce(m.prefeitura_validado, false), 'prefeitura_diferenca', case when m.prefeitura_total is null then null else round(m.prefeitura_total - v_serv, 2) end);
  -- outras informações da apuração de PIS e COFINS
  select coalesce(sum(t.valor_conta) filter (where t.categoria ilike 'Rendimentos de Aplica%'), 0) as rend, coalesce(sum(t.juros_multa) filter (where lower(trim(t.situacao)) = 'recebido'), 0) as juros
    into v_sug from public.titulos t where (t.categoria ilike 'Rendimentos de Aplica%' and t.emissao between v_mes and v_fim) or (lower(trim(t.situacao)) = 'recebido' and t.ultimo_recebimento between v_mes and v_fim);
  select coalesce(sum(t.valor_conta), 0) as conta, coalesce(sum(coalesce(t.valor_recebido, t.valor_conta)), 0) as recebido, count(*) as qtd into v_mul
    from public.titulos t where lower(trim(t.situacao)) = 'recebido' and t.categoria ilike 'Multas Contratuais - Cancelamentos%' and t.ultimo_recebimento between v_mes and v_fim;
  j := j || jsonb_build_object('rendimento_aplicacoes', m.rendimento_aplicacoes, 'descontos_obtidos', m.descontos_obtidos, 'juros_multas_dre', m.juros_multas_dre, 'credito_pis', m.credito_pis, 'credito_cofins', m.credito_cofins,
    'valores_faltando', (select coalesce(jsonb_agg(f.rotulo order by f.ord), '[]'::jsonb) from (values (1, 'Rendimento de aplicações', m.rendimento_aplicacoes), (2, 'Descontos obtidos', m.descontos_obtidos), (3, 'Juros e multas recebidos (DRE)', m.juros_multas_dre),
         (4, 'Crédito de PIS', m.credito_pis), (5, 'Crédito de COFINS', m.credito_cofins), (6, 'Total de serviços na Prefeitura', m.prefeitura_total)) f(ord, rotulo, valor) where f.valor is null),
    'rendimento_sugerido', v_sug.rend, 'juros_multas_sugerido', v_sug.juros, 'multas_recebidas_conta', v_mul.conta, 'multas_recebidas_valor', v_mul.recebido, 'multas_recebidas_qtd', v_mul.qtd, 'observacao', m.observacao);
  -- PDD e perdas do mês
  select * into v_pdd from public.fn_pdd_mensal(v_mes) p where p.mes = v_mes;
  select count(*) as qtd, coalesce(sum(valor), 0) as valor into v_perd from public.vw_perdas where mes_baixa = v_mes;
  j := j || jsonb_build_object('pdd_nova', coalesce(v_pdd.nova, 0), 'pdd_qtd_nova', coalesce(v_pdd.qtd_nova, 0), 'pdd_baixa_pago', coalesce(v_pdd.baixa_pago, 0), 'pdd_baixa_parcial', coalesce(v_pdd.baixa_parcial, 0),
    'pdd_baixa_perda', coalesce(v_pdd.baixa_perda, 0), 'pdd_ajuste', coalesce(v_pdd.ajuste, 0), 'pdd_resultado', coalesce(v_pdd.resultado, 0), 'pdd_saldo', coalesce(v_pdd.saldo, 0), 'perdas_qtd', v_perd.qtd, 'perdas_valor', v_perd.valor);
  return j;
end $$;

-- Aba PERDAS: baixas contábeis do mês, com os dados do título (quando a NF existe no Contas a Receber)
create or replace function public.fn_fc_perdas(p_mes date) returns table (
  situacao text, nota_fiscal text, cliente text, previsao date, valor_conta numeric, valor_liquido numeric, valor_a_receber numeric, data_base date, vencimento date, dias int, emissao date, baixa text, origem text)
language sql stable as $$
  select t.situacao, p.nota_fiscal, p.cliente, t.vencimento, p.valor, (select ti.valor_liquido from public.titulos ti where ti.id_omie = t.id_omie), coalesce(t.valor_a_receber, 0), ((date_trunc('month', p_mes) + interval '1 month')::date - 1), p.vencimento,
         (p.vencimento - ((date_trunc('month', p_mes) + interval '1 month')::date - 1))::int, t.emissao,
         case when t.pago then 'pago' else (array['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'])[extract(month from p.mes_baixa)::int] end, p.origem
    from public.vw_perdas p
    left join lateral (select v.* from public.vw_titulos v where v.nota_fiscal = p.nota_fiscal order by v.vencimento limit 1) t on true
   where p.mes_baixa = date_trunc('month', p_mes)::date
   order by p.vencimento, p.cliente
$$;

-- Aba Multas Recebidas: títulos de multas e cancelamentos recebidos no mês
create or replace function public.fn_fc_multas_recebidas(p_mes date) returns table (
  numero_documento text, nota_fiscal text, cliente text, vencimento date, ultimo_recebimento date, valor_conta numeric, impostos_retidos numeric, valor_recebido numeric, categoria text, conta_corrente text)
language sql stable as $$
  select t.numero_documento, t.nota_fiscal, coalesce(c.nome_fantasia, c.razao_social), t.vencimento, t.ultimo_recebimento, t.valor_conta,
         round(coalesce(t.valor_conta, 0) - coalesce(t.valor_recebido, t.valor_conta), 2), coalesce(t.valor_recebido, t.valor_conta), t.categoria, t.conta_corrente
    from public.titulos t left join public.clientes c on c.cnpj = t.cnpj
   where lower(trim(t.situacao)) = 'recebido' and t.categoria ilike 'Multas Contratuais - Cancelamentos%'
     and t.ultimo_recebimento between date_trunc('month', p_mes)::date and (date_trunc('month', p_mes) + interval '1 month')::date - 1
   order by t.ultimo_recebimento, t.nota_fiscal
$$;

grant execute on function public.fc_importar_nfse(date, jsonb, text), public.fc_importar_nfe(date, text, jsonb, text), public.fc_mes_salvar(date, jsonb), public.fc_nfse_implantacao_definir(date, text, boolean),
  public.fn_fechamento_contabil(date), public.fn_fc_perdas(date), public.fn_fc_multas_recebidas(date) to authenticated;

notify pgrst, 'reload schema';
select public.registrar_versao(132, 'fechamento_contabil_do_mes');
