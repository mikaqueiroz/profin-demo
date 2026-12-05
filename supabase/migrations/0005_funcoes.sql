-- ProFin 0005 — Funções operacionais (todas validam o papel de quem chama).
-- Chamadas sem usuário (auth.uid() nulo: pg_cron / service_role) são permitidas.

-- Persiste o score calculado (score_atual) — chamada após importações e pelo agendamento diário.
create or replace function public.recalcular_score() returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if auth.uid() is not null and not public.has_role('admin', 'analista') then
    raise exception 'Sem permissão para recalcular o score.' using errcode = '42501';
  end if;

  insert into public.score_atual (cnpj, data_calculo, faturas_pagas, faturas_atraso, taxa_atraso,
                                  vencidos, valor_medio, z, score, faixa, motivo)
  select cnpj, now(), faturas_pagas, faturas_atraso, taxa_atraso, vencidos, valor_medio, z, score, faixa, motivo
    from public.vw_score_calc
  on conflict (cnpj) do update set
    data_calculo = excluded.data_calculo, faturas_pagas = excluded.faturas_pagas,
    faturas_atraso = excluded.faturas_atraso, taxa_atraso = excluded.taxa_atraso,
    vencidos = excluded.vencidos, valor_medio = excluded.valor_medio, z = excluded.z,
    score = excluded.score, faixa = excluded.faixa, motivo = excluded.motivo;
  get diagnostics n = row_count;

  delete from public.score_atual s where not exists (select 1 from public.vw_score_calc c where c.cnpj = s.cnpj);
  return n;
end $$;

-- Registra um contato de cobrança e atualiza o andamento do caso numa única operação.
create or replace function public.registrar_contato(
  p_cnpj            text,
  p_canal           text,
  p_retorno         text,
  p_motivo          text    default null,
  p_observacao      text    default null,
  p_proximo_contato date    default null,
  p_promessa_data   date    default null,
  p_promessa_valor  numeric default null,
  p_status          text    default null
) returns bigint
language plpgsql security definer set search_path = public as $$
declare
  v_id     bigint;
  v_status text;
  v_atual  text;
begin
  if not public.has_role('admin', 'analista', 'cx') then
    raise exception 'Sem permissão para registrar contatos.' using errcode = '42501';
  end if;

  select status into v_atual from public.cobranca_casos where cnpj = p_cnpj;

  v_status := coalesce(
    p_status,
    case when p_retorno = 'promessa' or p_promessa_data is not null then 'promessa'
         when v_atual in ('negociacao', 'acordo') then v_atual
         else 'em_contato' end);

  if v_status = 'promessa' and p_promessa_data is null then
    raise exception 'Informe a data da promessa de pagamento.';
  end if;

  insert into public.interacoes_cobranca
    (cnpj, canal, retorno, motivo, proximo_contato, promessa_data, promessa_valor, responsavel, observacao)
  values (p_cnpj, p_canal, p_retorno, p_motivo, p_proximo_contato, p_promessa_data, p_promessa_valor, auth.uid(), p_observacao)
  returning id into v_id;

  insert into public.cobranca_casos (cnpj, status, responsavel, proximo_contato, promessa_data, promessa_valor, motivo)
  values (p_cnpj, v_status, auth.uid(), p_proximo_contato,
          case when v_status = 'promessa' then p_promessa_data end,
          case when v_status = 'promessa' then p_promessa_valor end,
          p_motivo)
  on conflict (cnpj) do update set
    status          = excluded.status,
    responsavel     = coalesce(public.cobranca_casos.responsavel, excluded.responsavel),
    proximo_contato = excluded.proximo_contato,
    promessa_data   = excluded.promessa_data,
    promessa_valor  = excluded.promessa_valor,
    motivo          = coalesce(excluded.motivo, public.cobranca_casos.motivo);

  return v_id;
end $$;

-- Move o caso no pipeline (arrastar cartão) e/ou atribui responsável / agenda retorno.
create or replace function public.atualizar_caso(
  p_cnpj            text,
  p_status          text    default null,
  p_responsavel     uuid    default null,
  p_proximo_contato date    default null,
  p_limpar_retorno  boolean default false
) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.has_role('admin', 'analista', 'cx') then
    raise exception 'Sem permissão para alterar o caso.' using errcode = '42501';
  end if;

  insert into public.cobranca_casos (cnpj, status, responsavel, proximo_contato)
  values (p_cnpj, coalesce(p_status, 'sem_contato'), p_responsavel, p_proximo_contato)
  on conflict (cnpj) do update set
    status          = coalesce(p_status, public.cobranca_casos.status),
    responsavel     = coalesce(p_responsavel, public.cobranca_casos.responsavel),
    proximo_contato = case when p_limpar_retorno then null
                           else coalesce(p_proximo_contato, public.cobranca_casos.proximo_contato) end,
    -- sair de "promessa" descarta a promessa registrada
    promessa_data   = case when coalesce(p_status, public.cobranca_casos.status) = 'promessa'
                           then public.cobranca_casos.promessa_data end,
    promessa_valor  = case when coalesce(p_status, public.cobranca_casos.status) = 'promessa'
                           then public.cobranca_casos.promessa_valor end;
end $$;

-- Fechamento mensal: congela indicadores e score por cliente. Imutável depois de gravado
-- (não há política de update/delete; só esta função escreve nas tabelas de snapshot).
create or replace function public.fechar_mes(p_competencia date default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_comp date := date_trunc('month', public.hoje())::date;
  v_ind  jsonb;
begin
  if auth.uid() is not null and not public.has_role('admin', 'analista') then
    raise exception 'Sem permissão para fechar o mês.' using errcode = '42501';
  end if;
  if p_competencia is not null and date_trunc('month', p_competencia)::date <> v_comp then
    raise exception 'O fechamento só pode ser feito para o mês corrente (%).', to_char(v_comp, 'MM/YYYY');
  end if;
  if exists (select 1 from public.snapshot_indicadores where competencia = v_comp) then
    raise exception 'A competência % já está fechada.', to_char(v_comp, 'MM/YYYY');
  end if;

  perform public.recalcular_score();
  perform public.validar_assiduidade(v_comp);

  select to_jsonb(k) into v_ind from public.vw_kpis_dashboard k;
  insert into public.snapshot_indicadores (competencia, indicadores, fechado_por)
  values (v_comp, v_ind, auth.uid());

  insert into public.snapshot_score (data, cnpj, score, faixa, em_aberto, vencido)
  select public.hoje(), s.cnpj, s.score, s.faixa,
         coalesce(sum(t.valor_a_receber) filter (where t.em_aberto), 0),
         coalesce(sum(t.valor_a_receber) filter (where t.vencido), 0)
    from public.score_atual s
    left join public.vw_titulos t on t.cnpj = s.cnpj
   group by s.cnpj, s.score, s.faixa;

  return v_ind;
end $$;

-- Assiduidade: grava (trava) o que o sistema confirmou como faturado no mês. Chamada após cada importação
-- de Contas a Receber e no fechamento — quem já foi validado não é questionado de novo.
create or replace function public.validar_assiduidade(p_competencia date default public.hoje()) returns int
language plpgsql security definer set search_path = public as $$
declare
  v_ini date := date_trunc('month', p_competencia)::date;
  n int;
begin
  if auth.uid() is not null and not public.has_role('admin', 'analista') then
    raise exception 'Sem permissão para validar a assiduidade.' using errcode = '42501';
  end if;
  if v_ini > date_trunc('month', public.hoje())::date then return 0; end if;   -- mês futuro: nada a travar

  insert into public.assiduidade_validacoes (competencia, numero_contrato, nota_fiscal, qtd_nfs, ultima_emissao, motivo, origem, validado_por)
  select v_ini, a.numero_contrato, a.nota_fiscal, a.qtd_titulos::int, a.ultima_emissao,
         'NF ' || coalesce(a.nota_fiscal, 's/n') || ' emitida em ' || to_char(a.ultima_emissao, 'DD/MM/YYYY'), 'automatica', auth.uid()
    from public.fn_assiduidade(v_ini) a
   where a.status = 'faturado' and a.validado_em is null
  on conflict do nothing;
  get diagnostics n = row_count;
  return n;
end $$;

-- Marca (ou desfaz) uma inconsistência como conferida.
create or replace function public.marcar_ciente_assiduidade(
  p_competencia date, p_tipo text, p_referencia text, p_nota text default null, p_desfazer boolean default false
) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.has_role('admin', 'analista') then
    raise exception 'Sem permissão para conferir inconsistências.' using errcode = '42501';
  end if;
  if p_desfazer then
    delete from public.assiduidade_ciente where competencia = date_trunc('month', p_competencia)::date and tipo = p_tipo and referencia = p_referencia;
  else
    insert into public.assiduidade_ciente (competencia, tipo, referencia, nota, ciente_por)
    values (date_trunc('month', p_competencia)::date, p_tipo, p_referencia, p_nota, auth.uid())
    on conflict (competencia, tipo, referencia) do update set nota = excluded.nota, ciente_por = excluded.ciente_por, ciente_em = now();
  end if;
end $$;
