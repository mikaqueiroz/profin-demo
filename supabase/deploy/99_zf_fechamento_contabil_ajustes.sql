-- ProFin — atualização 0133 (Fechamento contábil: produtos só de venda e NFS-e acrescentada à mão). Para bancos que JÁ rodaram 0132. Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0133 — Fechamento contábil: produtos só da NF-e de SAÍDA e nota de serviço acrescentada à mão.
--   • O arquivo de NF-e do Omie pode trazer saída e entrada juntas; importado como “saída”, as entradas (compras “de venda de mercadoria”) entravam em Produtos (R$ 68.675,65 em outubro/2026 em vez de zero).
--     A tela agora separa as linhas pelo tipo de cada nota; no banco, nota inutilizada também não conta como venda.
--   • fc_nfse.manual: nota de serviço que não está no painel do Omie (ex.: emitida na Prefeitura ou importada por XML) pode ser acrescentada para o total bater com a Prefeitura
--     (fc_nfse_adicionar) e removida (fc_nfse_remover_manual). Nova importação do painel não apaga a nota manual, a não ser que o painel traga o mesmo número.
-- Pode ser rodado de novo sem erro.

alter table public.fc_nfse add column if not exists manual boolean not null default false;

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
  -- a importação substitui o painel do mês; a nota acrescentada à mão fica, a não ser que o painel passe a trazer o mesmo número
  delete from public.fc_nfse where competencia = v_mes and (not manual or numero in (select x ->> 'numero' from jsonb_array_elements(p_linhas) x));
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
end $$;;

create or replace function public.fc_nfse_adicionar(p_competencia date, p jsonb) returns text
language plpgsql security definer set search_path = public as $$
declare v_mes date := date_trunc('month', p_competencia)::date; v_num text := nullif(trim(coalesce(p ->> 'numero', '')), ''); v_data date := nullif(p ->> 'data_emissao', '')::date; v_valor numeric := nullif(p ->> 'valor_total', '')::numeric;
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para alterar o fechamento contábil.' using errcode = '42501'; end if;
  if v_num is null then raise exception 'Informe o número da nota.'; end if;
  if coalesce(v_valor, 0) <= 0 then raise exception 'Informe o valor da nota.'; end if;
  if v_data is null or date_trunc('month', v_data)::date <> v_mes then raise exception 'A data de emissão precisa ser de %.', to_char(v_mes, 'MM/YYYY'); end if;
  if exists (select 1 from public.fc_nfse where competencia = v_mes and numero = v_num) then raise exception 'Já existe a NFS-e % neste mês.', v_num; end if;
  insert into public.fc_nfse (competencia, numero, data_emissao, situacao, cnpj, cliente, valor_total, valor_iss, categorias, implantacao, implantacao_manual, manual)
  values (v_mes, v_num, v_data, 'Manual', nullif(regexp_replace(coalesce(p ->> 'cnpj', ''), '\D', '', 'g'), ''), nullif(trim(coalesce(p ->> 'cliente', '')), ''), v_valor,
          coalesce(nullif(p ->> 'valor_iss', '')::numeric, round(v_valor * 0.02, 4)), nullif(trim(coalesce(p ->> 'categorias', '')), ''), coalesce((p ->> 'implantacao')::boolean, false), true, true);
  return v_num;
end $$;

create or replace function public.fc_nfse_remover_manual(p_competencia date, p_numero text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para alterar o fechamento contábil.' using errcode = '42501'; end if;
  delete from public.fc_nfse where competencia = date_trunc('month', p_competencia)::date and numero = p_numero and manual;
  if not found then raise exception 'Só a nota acrescentada à mão pode ser removida.'; end if;
end $$;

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
    'nfse_manuais', count(*) filter (where manual and not cancelada), 'nfse_manuais_valor', coalesce(sum(valor_total) filter (where manual and not cancelada), 0),
    'implantacao_notas', count(*) filter (where not cancelada and tipo = 'implantacao'))
    into j
    from (select n.*, (n.data_cancelamento is not null or lower(coalesce(n.situacao, '')) like '%cancel%') as cancelada, public.fc_nfse_tipo(n.categorias, n.implantacao) as tipo
            from public.fc_nfse n where n.competencia = v_mes) x;
  v_serv := (j ->> 'implantacao')::numeric + (j ->> 'patrocinio')::numeric + (j ->> 'recorrencia')::numeric + (j ->> 'infoprodutos')::numeric;
  v_mult := (j ->> 'multas')::numeric;
  -- produtos: NF-e de saída que é venda (as remessas em comodato, devoluções e complementares não são receita)
  select coalesce(sum(valor), 0) into v_prod from public.fc_nfe
   where competencia = v_mes and tipo = 'saida' and data_cancelamento is null and lower(coalesce(situacao, '')) not like '%cancel%' and lower(coalesce(situacao, '')) not like '%inutiliz%' and coalesce(natureza, operacao, '') ilike '%venda%';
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
end $$;;

grant execute on function public.fc_importar_nfse(date, jsonb, text), public.fc_nfse_adicionar(date, jsonb), public.fc_nfse_remover_manual(date, text), public.fn_fechamento_contabil(date) to authenticated;

notify pgrst, 'reload schema';
select public.registrar_versao(133, 'fechamento_contabil_produtos_e_nota_manual');
