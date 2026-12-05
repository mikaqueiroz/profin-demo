-- ProFin — atualização 0085 (cálculo de faturamento: suspensos validados, cancelamento/retenção, orientação da Validação e gatilhos da análise). Para bancos que JÁ rodaram 0084. Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0085 — Cálculo de faturamento: contratos SUSPENSOS validados e cancelamento/retenção.
--   • Contrato suspenso precisa ser VALIDADO no mês: “vai faturar” ou “NÃO IRÁ FATURAR”. Ao dizer que não irá faturar, o financeiro informa se o contrato está em cancelamento
--     e em QUAL ETAPA do pipeline de cancelamento ele está (catálogo fat_cancelamento_etapas, com a marca de retenção em cada etapa).
--   • Etapa em RETENÇÃO (Informações Financeiras, Contato com o cliente, Em proposta): o faturamento fica PENDENTE — os valores continuam calculados e atualizados, mas o contrato
--     não pode ser marcado como lançado. Etapa a partir do cancelamento confirmado: NÃO IRÁ FATURAR — o cálculo do mês não cobra o contrato (valor 0, com a explicação na memória).
--   • A mesma ação serve para qualquer contrato (não só suspenso) que entrou em retenção ou cancelamento.
--   fat_contrato_validar / fat_contrato_validar_limpar / fn_fat_validacoes / fn_fat_suspensos / fat_cancelamento_etapas
--   • Contratos de VALIDAÇÃO: card “como conferir” com orientação editável por contrato (fat_conferir_guia); o valor manual conferido entra 100% no faturamento.
--   • Análise de faturamento: fn_analise_gatilhos sugere o motivo da variação de cada cliente a partir do que mudou (implantação, início da mensalidade, reajuste, desconto, contrato anual,
--     cancelamento/retenção, placas); o analista só confirma se está correto ou não.
-- Pode ser rodado de novo sem erro.

create table if not exists public.fat_cancelamento_etapas (
  etapa    text primary key,
  ordem    int  not null,
  retencao boolean not null,
  ativo    boolean not null default true
);
insert into public.fat_cancelamento_etapas (etapa, ordem, retencao) values
  ('Informações Financeiras (Cancelamento)', 1, true), ('Contato com o cliente', 2, true), ('Em proposta', 3, true),
  ('Cancelamento/Downsell confirmado', 4, false), ('Aferidores', 5, false), ('Pendência Financeira', 6, false), ('Emissão de faturas', 7, false), ('Envio distrato', 8, false), ('Atendimento concluído', 9, false)
on conflict (etapa) do nothing;
alter table public.fat_cancelamento_etapas enable row level security;
drop policy if exists fat_cancelamento_etapas_select on public.fat_cancelamento_etapas;
create policy fat_cancelamento_etapas_select on public.fat_cancelamento_etapas for select to authenticated using ((select public.is_member()));
drop policy if exists fat_cancelamento_etapas_admin on public.fat_cancelamento_etapas;
create policy fat_cancelamento_etapas_admin on public.fat_cancelamento_etapas for all to authenticated using ((select public.has_role('admin'))) with check ((select public.has_role('admin')));

create table if not exists public.fat_validacao_contrato (
  competencia     date not null check (competencia = date_trunc('month', competencia)::date),
  contrato        text not null,
  decisao         text not null check (decisao in ('fatura', 'nao_fatura')),
  em_cancelamento boolean not null default false,
  etapa           text references public.fat_cancelamento_etapas (etapa),
  resultado       text not null check (resultado in ('fatura', 'pendente', 'nao_fatura')),
  nota            text,
  por             uuid,
  por_nome        text,
  em              timestamptz not null default now(),
  primary key (competencia, contrato)
);
alter table public.fat_validacao_contrato enable row level security;
drop policy if exists fat_validacao_contrato_select on public.fat_validacao_contrato;
create policy fat_validacao_contrato_select on public.fat_validacao_contrato for select to authenticated using ((select public.is_member()));

create or replace function public.fat_contrato_validar(p_competencia date, p_contrato text, p_decisao text, p_em_cancelamento boolean default false, p_etapa text default null, p_nota text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_comp date := date_trunc('month', p_competencia)::date; v_nome text; v_ret boolean; v_res text; v_etapa text := nullif(trim(coalesce(p_etapa, '')), ''); v_nota text := nullif(trim(coalesce(p_nota, '')), '');
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para validar o faturamento dos contratos.' using errcode = '42501'; end if;
  if not exists (select 1 from public.contratos where numero = p_contrato) then raise exception 'O contrato % não existe.', p_contrato; end if;
  if p_decisao not in ('fatura', 'nao_fatura') then raise exception 'Escolha “vai faturar” ou “não irá faturar”.'; end if;
  if p_decisao = 'nao_fatura' and coalesce(p_em_cancelamento, false) then
    if v_etapa is null then raise exception 'Informe em qual etapa do pipeline de cancelamento o contrato está.'; end if;
    select retencao into v_ret from public.fat_cancelamento_etapas where etapa = v_etapa and ativo;
    if not found then raise exception 'Etapa do pipeline de cancelamento desconhecida: %.', v_etapa; end if;
  elsif p_decisao = 'nao_fatura' and v_nota is null then raise exception 'O contrato não está em cancelamento: informe o motivo de não faturar.';
  else v_etapa := null;
  end if;
  v_res := case when p_decisao = 'fatura' then 'fatura' when coalesce(p_em_cancelamento, false) and v_ret then 'pendente' else 'nao_fatura' end;
  select coalesce(nome, email) into v_nome from public.profiles where id = auth.uid();
  insert into public.fat_validacao_contrato (competencia, contrato, decisao, em_cancelamento, etapa, resultado, nota, por, por_nome)
  values (v_comp, p_contrato, p_decisao, coalesce(p_em_cancelamento, false) and p_decisao = 'nao_fatura', v_etapa, v_res, v_nota, auth.uid(), v_nome)
  on conflict (competencia, contrato) do update set decisao = excluded.decisao, em_cancelamento = excluded.em_cancelamento, etapa = excluded.etapa, resultado = excluded.resultado,
    nota = excluded.nota, por = excluded.por, por_nome = excluded.por_nome, em = now();
  return jsonb_build_object('resultado', v_res, 'etapa', v_etapa, 'retencao', coalesce(v_ret, false));
end $$;

create or replace function public.fat_contrato_validar_limpar(p_competencia date, p_contrato text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para validar o faturamento dos contratos.' using errcode = '42501'; end if;
  delete from public.fat_validacao_contrato where competencia = date_trunc('month', p_competencia)::date and contrato = p_contrato;
end $$;

create or replace function public.fn_fat_validacoes(p_competencia date) returns table (contrato text, decisao text, em_cancelamento boolean, etapa text, retencao boolean, resultado text, nota text, por_nome text, em timestamptz)
language sql stable as $$
  select v.contrato, v.decisao, v.em_cancelamento, v.etapa, coalesce(e.retencao, false), v.resultado, v.nota, v.por_nome, v.em
    from public.fat_validacao_contrato v left join public.fat_cancelamento_etapas e on e.etapa = v.etapa
   where v.competencia = date_trunc('month', p_competencia)::date
   order by v.contrato
$$;

-- contratos suspensos que estão no cálculo e ainda não foram validados no mês
create or replace function public.fn_fat_suspensos(p_competencia date) returns table (contrato text, cliente text, itens int, validado boolean, resultado text)
language sql stable as $$
  select k.numero, coalesce(cl.nome_fantasia, cl.razao_social), count(i.id)::int, (v.contrato is not null), v.resultado
    from public.contratos k
    join public.clientes cl on cl.cnpj = k.cnpj
    left join public.fat_itens i on i.contrato = k.numero and i.status in ('ATIVO', 'SUSPENSO')
    left join public.fat_validacao_contrato v on v.competencia = date_trunc('month', p_competencia)::date and v.contrato = k.numero
   where k.situacao = 'Suspenso'
   group by k.numero, cl.nome_fantasia, cl.razao_social, v.contrato, v.resultado
  having count(i.id) > 0
   order by k.numero
$$;

create table if not exists public.fat_conferir_guia (
  contrato       text primary key,
  como_conferir  text not null,
  atualizado_por uuid,
  atualizado_em  timestamptz not null default now()
);
alter table public.fat_conferir_guia enable row level security;
drop policy if exists fat_conferir_guia_select on public.fat_conferir_guia;
create policy fat_conferir_guia_select on public.fat_conferir_guia for select to authenticated using ((select public.is_member()));

create or replace function public.fn_fat_conferir_guia(p_contrato text) returns text
language sql stable as $f$ select g.como_conferir from public.fat_conferir_guia g where g.contrato = p_contrato $f$;

create or replace function public.fat_conferir_guia_salvar(p_contrato text, p_texto text) returns void
language plpgsql security definer set search_path = public as $f$
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para editar a orientação de conferência.' using errcode = '42501'; end if;
  if nullif(trim(coalesce(p_texto, '')), '') is null then delete from public.fat_conferir_guia where contrato = p_contrato;
  else insert into public.fat_conferir_guia (contrato, como_conferir, atualizado_por) values (p_contrato, trim(p_texto), auth.uid())
       on conflict (contrato) do update set como_conferir = excluded.como_conferir, atualizado_por = excluded.atualizado_por, atualizado_em = now(); end if;
end $f$;

-- Gatilhos da análise de faturamento: o que mudou no mês e explica a variação de cada cliente (motivos do catálogo da análise).
create or replace function public.fn_analise_gatilhos(p_competencia date) returns table (cnpj text, ordem int, motivo text, gatilho text, detalhe text)
language sql stable as $f$
  with c as (select date_trunc('month', p_competencia)::date as comp, (date_trunc('month', p_competencia) + interval '1 month')::date as prox, (date_trunc('month', p_competencia) - interval '1 month')::date as ant),
  g as (
    select k.cnpj, 1 as ordem, 'SETUP'::text as motivo, 'implantacao'::text as gatilho, 'Implantação de R$ ' || public.fat_brl(i.valor_fixo) || ' faturada em ' || to_char(i.pontual_em, 'DD/MM/YYYY') || ' (contrato ' || k.numero || ')' as detalhe
      from c join public.fat_itens i on i.pontual_em >= c.comp and i.pontual_em < c.prox and i.status = 'ATIVO' join public.contratos k on k.numero = i.contrato
    union all
    select k.cnpj, 2, 'Novos ganhos', 'inicio_mensalidade', 'Mensalidade do contrato ' || k.numero || ' começa em ' || to_char(coalesce(k.cobranca_inicio, k.vigencia_inicial), 'DD/MM/YYYY')
      from c join public.contratos k on coalesce(k.cobranca_inicio, k.vigencia_inicial) >= c.comp and coalesce(k.cobranca_inicio, k.vigencia_inicial) < c.prox and k.situacao <> 'Cancelado'
    union all
    select k.cnpj, 3, 'Expansão - Orgânica', 'reajuste', 'Reajuste por ' || coalesce(rc.indice, 'índice') || ' no contrato ' || k.numero || ': R$ ' || public.fat_brl(rc.valor_antigo) || ' → R$ ' || public.fat_brl(rc.valor_novo_aplicado)
      from c join public.renovacao_ciclos rc on rc.competencia >= c.ant and rc.competencia < c.prox and rc.valor_novo_aplicado is not null and rc.valor_novo_aplicado > rc.valor_antigo join public.contratos k on k.numero = rc.numero_contrato
    union all
    select cn.cnpj, 4, 'Isenção ou Desconto - Retenção', 'concessao', 'Desconto de ' || round(cn.pct * 100, 1) || ' por cento vigente (' || cn.qtd_parcelas || ' parcela(s) desde ' || to_char(cn.mes_inicio, 'MM/YYYY') || ')'
      from c join public.concessoes cn on cn.cnpj is not null and cn.situacao in ('aprovada', 'finalizada') and cn.mes_inicio <= c.comp and (cn.mes_inicio + (cn.qtd_parcelas::text || ' months')::interval) > c.comp
    union all
    select k.cnpj, 5, 'Contrato Anual', 'anual', 'Contrato anual ' || a.contrato || ' fatura neste mês'
      from c join public.anuais_contratos a on a.situacao = 'Ativo' and extract(month from c.comp)::int = any (a.meses_faturamento) join public.contratos k on k.numero = a.contrato
    union all
    select k.cnpj, 6, case when v.resultado = 'nao_fatura' and v.em_cancelamento then 'Churn' when v.resultado = 'nao_fatura' then 'Retração - Orgânica' end, 'cancelamento',
           case v.resultado when 'pendente' then 'Contrato ' || k.numero || ' em retenção (' || coalesce(v.etapa, 'cancelamento') || '): faturamento pendente'
                            else 'Contrato ' || k.numero || ' não irá faturar' || case when v.etapa is not null then ': cancelamento na etapa ' || v.etapa else coalesce(' (' || v.nota || ')', '') end end
      from c join public.fat_validacao_contrato v on v.competencia = c.comp and v.resultado in ('nao_fatura', 'pendente') join public.contratos k on k.numero = v.contrato
    union all
    select p.cnpj, 7, case when p.atual > p.anterior then 'Expansão - Orgânica' else 'Retração - Orgânica' end, 'placas', 'Placas do cliente: ' || p.anterior || ' → ' || p.atual || ' (' || case when p.atual > p.anterior then '+' else '' end || (p.atual - p.anterior) || ')'
      from (select u.cnpj, sum(us.placas) filter (where us.competencia = c.comp) as atual, sum(us.placas) filter (where us.competencia = c.ant) as anterior
              from c
              join (select distinct k2.cnpj, i2.cod_empresa, i2.cod_unidade from public.fat_itens i2 join public.contratos k2 on k2.numero = i2.contrato where i2.status in ('ATIVO', 'SUSPENSO') and i2.cod_unidade is not null) u on true
              join public.fat_uso us on us.cod_empresa = u.cod_empresa and us.cod_unidade = u.cod_unidade and us.competencia in (c.comp, c.ant)
             group by u.cnpj) p
     where p.anterior > 0 and p.atual is distinct from p.anterior and abs(p.atual - p.anterior) >= 1
  )
  select g.cnpj, g.ordem, g.motivo, g.gatilho, g.detalhe from g where g.cnpj is not null order by g.cnpj, g.ordem
$f$;

create or replace function public.fat_calcular(p_competencia date) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_comp date := date_trunc('month', p_competencia)::date;
  v_fim  date := (date_trunc('month', p_competencia) + interval '1 month')::date - 1;
  v_ant  date := (date_trunc('month', p_competencia) - interval '1 month')::date;
  v_n int; v_cong int; v_uso int; v_uso_ant boolean; v_hist_ant boolean; v_lin_ant boolean;
begin
  if auth.uid() is not null and not public.has_role('admin', 'analista') then raise exception 'Sem permissão para calcular o faturamento.' using errcode = '42501'; end if;
  select count(*) into v_uso from public.fat_uso where competencia = v_comp;
  select exists (select 1 from public.fat_uso where competencia = v_ant) into v_uso_ant;
  select exists (select 1 from public.fat_hist where competencia = v_ant and origem = 'planilha') into v_hist_ant;
  select exists (select 1 from public.fat_linhas where competencia = v_ant) into v_lin_ant;   -- mês anterior já calculado no ProFin: é ele a base da comparação
  if v_uso = 0 then raise exception 'Importe o consolidado do mês % antes de calcular.', to_char(v_comp, 'MM/YYYY'); end if;
  -- contrato com o checklist marcado (Conferido ou Lançado) fica travado: as linhas dele não são refeitas, o conferido não muda sozinho
  select count(*) into v_cong from public.fat_andamento where competencia = v_comp and (conferido or faturado);
  delete from public.fat_linhas where competencia = v_comp and not exists (select 1 from public.fat_andamento a where a.competencia = v_comp and a.contrato = fat_linhas.contrato and (a.conferido or a.faturado));
  insert into public.fat_linhas (competencia, item_id, contrato, cod_empresa, cod_unidade, empresa, unidade, status, projeto_omie, modo, codigo_produto, produto, cobra, tipo_valor, tem_uso,
                                 placas, colaboradores, faixa, valor_calc, memoria, ref_item_id, placas_ant, faixa_ant, valor_ant, status_ant, hist_ant, valor_planilha)
  with base as (
    select i.*,
           case when i.codigo_produto = 'SRV00028' then coalesce(u.multas_placas, u.placas)
                when i.codigo_produto in ('SRV00029', 'SRV00030', 'SRV00031') then coalesce(u.multas_indicacoes, 0)
                else u.placas end as uso_placas, u.colaboradores as uso_colab, (u.cod_unidade is not null) as tem_uso,
           case when i.codigo_produto = 'SRV00028' then coalesce(ua.multas_placas, ua.placas)
                when i.codigo_produto in ('SRV00029', 'SRV00030', 'SRV00031') then coalesce(ua.multas_indicacoes, 0)
                else ua.placas end as ua_placas, h.status as h_status, h.valor_total as h_valor, (h.chave is not null) as tem_hist, v_uso_ant as uso_ant_existe,
           hp.status as hp_status, hp.valor_total as hp_valor,
           (pl.item_id is not null) as tem_linha_ant, pl.status as pl_status, pl.cobra as pl_cobra, pl.tipo_valor as pl_tipo, pl.valor_calc as pl_valor, pl.faixa as pl_faixa, pl.placas as pl_placas, pa.valor as pa_valor,
           kc.cobranca_inicio as ct_inicio, vc.resultado as val_res, vc.etapa as val_etapa,
           -- implantação (item pontual) cobra só no mês da data de faturamento; a mensalidade só depois do início da cobrança recorrente do contrato
           (i.status = 'ATIVO' and not i.kit_isento and coalesce(vc.resultado, '') <> 'nao_fatura' and (i.inicio_cobranca is null or i.inicio_cobranca <= v_fim)
            and (case when i.pontual_em is not null then date_trunc('month', i.pontual_em)::date = v_comp else (kc.cobranca_inicio is null or kc.cobranca_inicio <= v_fim) end)) as cobra,
           case when i.modo = 'PLACA-FAIXA' and i.fx1_valor is null and coalesce(i.placa_fixo, 0) > 0 then 'PLACA-FIXO'
                -- o inverso: modo PLACA-FIXO sem valor por placa mas com as faixas preenchidas é faixa (erro de modo no cadastro): entra na soma de placas do serviço
                when (i.modo = 'PLACA-FIXO' and coalesce(i.placa_fixo, 0) = 0 and i.fx1_valor is not null) then 'PLACA-FAIXA' else i.modo end as modo_calc,
           -- REGRA: a faixa do PLACA-FAIXA vale para a SOMA das placas das unidades do contrato no serviço (cobra uma vez); a exceção é faixa_por_unidade
           (i.contrato is not null and (i.soma_grupo
                 -- PLACA-FIXO: basta UM item do contrato e serviço marcado para somar; todos os itens ativos entram no grupo (as placas somadas × o valor por placa do item de referência)
                 or (i.modo = 'PLACA-FIXO' and i.status = 'ATIVO' and bool_or(i.soma_grupo and i.status = 'ATIVO') over (partition by i.contrato, i.codigo_produto, i.modo))
                 or ((i.modo = 'PLACA-FAIXA' or (i.modo = 'PLACA-FIXO' and coalesce(i.placa_fixo, 0) = 0 and i.fx1_valor is not null)) and not (i.fx1_valor is null and coalesce(i.placa_fixo, 0) > 0) and not i.faixa_por_unidade))) as soma_ef
      from public.fat_itens i
      left join public.fat_uso u  on u.competencia = v_comp and u.cod_empresa = i.cod_empresa and u.cod_unidade = i.cod_unidade
      left join public.fat_uso ua on ua.competencia = v_ant and ua.cod_empresa = i.cod_empresa and ua.cod_unidade = i.cod_unidade
      left join public.fat_hist h  on h.competencia = v_ant  and h.origem = 'planilha' and h.chave = i.chave
      left join public.fat_hist hp on hp.competencia = v_comp and hp.origem = 'planilha' and hp.chave = i.chave
      left join public.fat_linhas pl on pl.competencia = v_ant and pl.item_id = i.id
      left join public.fat_ajustes pa on pa.competencia = v_ant and pa.item_id = i.id
      left join public.contratos kc on kc.numero = i.contrato
      left join public.fat_validacao_contrato vc on vc.competencia = v_comp and vc.contrato = i.contrato
     where not exists (select 1 from public.fat_andamento a where a.competencia = v_comp and a.contrato = i.contrato and (a.conferido or a.faturado))
  ),
  gi as (
    select distinct on (contrato, codigo_produto, cod_unidade) contrato, codigo_produto, cod_unidade, uso_placas, ua_placas
      from base where soma_ef and cobra and contrato is not null order by contrato, codigo_produto, cod_unidade, id
  ),
  gs as (
    select contrato, codigo_produto, sum(coalesce(uso_placas, 0)) as pg, sum(coalesce(ua_placas, 0)) as pga from gi group by contrato, codigo_produto
  ),
  gr as (
    select distinct on (contrato, codigo_produto) contrato, codigo_produto, id as ref_id
      from base where soma_ef and cobra and contrato is not null
     order by contrato, codigo_produto, (fx1_valor is null and valor_fixo is null and placa_fixo is null), id
  ),
  calc as (
    select b.*, gr.ref_id,
           case when gr.ref_id is not null then gs.pg else b.uso_placas end as placas_calc,
           case when not b.uso_ant_existe then null when gr.ref_id is not null then gs.pga else coalesce(b.ua_placas, 0) end as placas_ant_calc,
           (gr.ref_id is not null and gr.ref_id <> b.id) as seguidor
      from base b
      left join gr on b.soma_ef and b.cobra and gr.contrato = b.contrato and gr.codigo_produto is not distinct from b.codigo_produto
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
         case when not c.cobra then (case when c.val_res = 'nao_fatura' then 'Não irá faturar neste mês' || case when c.val_etapa is not null then ': cancelamento na etapa “' || c.val_etapa || '”' else ': validado pelo financeiro' end
                                    when c.kit_isento and c.status = 'ATIVO' then trim_scale(coalesce(c.kit_qtd, 0))::text || ' kit(s) isento(s): não cobrados'
                                    when c.status = 'ATIVO' and c.pontual_em is not null then 'Implantação: cobrança única em ' || to_char(c.pontual_em, 'MM/YYYY')
                                    when c.status = 'ATIVO' and greatest(c.ct_inicio, c.inicio_cobranca) > v_fim then 'Mensalidade começa em ' || to_char(greatest(c.ct_inicio, c.inicio_cobranca), 'DD/MM/YYYY')
                                    else 'Não cobra: status ' || coalesce(c.status, 'vazio') end)
              when c.seguidor then 'Somado ao item #' || c.ref_id || ' (soma de placas do contrato e serviço)'
              else v.memoria || case when c.codigo_produto = 'SRV00028' then ' (placas monitoradas)' when c.codigo_produto in ('SRV00029', 'SRV00030', 'SRV00031') then ' (indicações de condutor)' else '' end || case when c.modo_calc <> c.modo then ' (modo ' || c.modo || ' sem faixas: aplicado o valor por placa; corrigir o cadastro)' else '' end
                            || case when c.ref_id is not null then ' (soma de ' || c.placas_calc::int || ' placas do contrato e serviço)' else '' end
                            || case when c.desconto_pct is not null then ' · desconto ' || round(c.desconto_pct * 100, 1) || '%' else '' end end,
         c.ref_id,
         case when v_lin_ant then c.pl_placas else c.placas_ant_calc end,
         case when v_lin_ant then c.pl_faixa else case when c.cobra and not c.seguidor and c.h_status = 'ATIVO' and c.uso_ant_existe then va.faixa end end,
         case when v_lin_ant then case when not c.tem_linha_ant then null when not c.pl_cobra then 0 when c.pl_tipo = 'manual' then c.pa_valor when c.pl_tipo = 'sem_cobranca' then 0 else coalesce(c.pa_valor, c.pl_valor) end
              else case when not c.tem_hist then null when c.h_status <> 'ATIVO' or c.seguidor then 0 when not c.uso_ant_existe then null else coalesce(va.valor, 0) end end,
         case when v_lin_ant then c.pl_status else c.h_status end, (v_hist_ant or v_lin_ant),
         case when c.hp_status = 'ATIVO' then coalesce(c.hp_valor, 0) end
    from calc c
    cross join lateral public.fat_preco(c.modo_calc, c.valor_fixo, c.placa_fixo, c.fx1_qtd, c.fx1_valor, c.fx2_qtd, c.fx2_valor, c.fx3_qtd, c.fx3_valor, c.fx4_qtd, c.fx4_valor, c.fx5_qtd, c.fx5_valor,
                                          c.kit_valor, c.kit_qtd, c.placas_calc, c.faixa_modo, c.faixa1_por_placa) v
    cross join lateral public.fat_preco(c.modo_calc, c.valor_fixo, c.placa_fixo, c.fx1_qtd, c.fx1_valor, c.fx2_qtd, c.fx2_valor, c.fx3_qtd, c.fx3_valor, c.fx4_qtd, c.fx4_valor, c.fx5_qtd, c.fx5_valor,
                                          c.kit_valor, c.kit_qtd, c.placas_ant_calc, c.faixa_modo, c.faixa1_por_placa) va;
  get diagnostics v_n = row_count;
  return jsonb_build_object('competencia', v_comp, 'linhas', v_n, 'uso_anterior', v_uso_ant, 'contratos_travados', v_cong);
end $$;

create or replace function public.fat_andamento_definir(p_competencia date, p_contrato text, p_etapa text, p_valor boolean, p_nota text default null) returns void
language plpgsql security definer set search_path = public as $$
declare v_comp date := date_trunc('month', p_competencia)::date; v_nome text; v_res text; v_etp text;
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para registrar o andamento do faturamento.' using errcode = '42501'; end if;
  if p_etapa not in ('conferido', 'pre_nota', 'faturado') then raise exception 'Etapa inválida: use conferido, pre_nota ou faturado.'; end if;
  if p_etapa = 'faturado' and p_valor then   -- contrato em retenção fica pendente; contrato que não irá faturar não tem o que lançar
    select v.resultado, v.etapa into v_res, v_etp from public.fat_validacao_contrato v where v.competencia = v_comp and v.contrato = p_contrato;
    if v_res = 'pendente' then raise exception 'Faturamento pendente: o contrato está em retenção (etapa “%”). Só dá para marcar como lançado depois que o cancelamento for decidido.', v_etp; end if;
    if v_res = 'nao_fatura' then raise exception 'Este contrato não irá faturar neste mês (validado como “não irá faturar”).'; end if;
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

revoke all on all tables    in schema public from anon;
revoke all on all functions in schema public from anon;
revoke all on all functions in schema public from public;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage, select on all sequences in schema public to authenticated;
grant execute on all functions in schema public to authenticated;
revoke execute on function public._renovacao_set_etapa(text, date, text, boolean, text) from authenticated;
revoke execute on function public.fat_itens_historico_trg() from authenticated;
revoke execute on function public.fat_itens_contrato_padrao_trg() from authenticated;
do $$ begin revoke execute on function public.fat_itens_projeto_contrato_trg() from authenticated; exception when undefined_function then null; end $$;
revoke execute on function public.casos_titulos_trg() from authenticated;
revoke execute on function public._contrato_servico_gravar(text, jsonb, numeric, date, date) from authenticated;
revoke execute on function public._contrato_implantacao_sync(text) from authenticated;

revoke execute on function public.contratos_situacao_trg() from authenticated;

revoke execute on function public._contrato_servico_gravar(text, jsonb, numeric, date, date) from authenticated;
revoke execute on function public._contrato_implantacao_sync(text) from authenticated;
revoke execute on function public.contratos_situacao_trg() from authenticated;

notify pgrst, 'reload schema';
