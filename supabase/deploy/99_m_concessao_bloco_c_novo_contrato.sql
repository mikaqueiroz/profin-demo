-- ProFin — atualização 0111 (concessões: Bloco C · novo contrato, negociação comercial, vinculado à origem Comercial). Para bancos que JÁ rodaram 0110. Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0111 — Concessões: Bloco C · Novo contrato (negociação comercial).
-- Além do A (não usa / não vê valor) e do B (negociação financeira), a concessão passa a aceitar o bloco C: desconto negociado pelo Comercial na venda de um novo contrato.
-- O bloco C só vale vinculado à origem da solicitação Comercial (o banco recusa outra origem), não pede fidelidade, cobertura nem aditivo, e vai sempre ao Financeiro
-- (dupla aprovação continua valendo pelas regras gerais: isenção longa, reincidência, MRR alto). Exige o contexto da negociação (mín. 10 caracteres).
-- Pode ser rodado de novo sem erro.

alter table public.concessoes drop constraint if exists concessoes_bloco_check;
alter table public.concessoes add constraint concessoes_bloco_check check (bloco in ('A', 'B', 'C'));   -- nulo só em registros históricos importados

create or replace function public.fn_concessao_alcada(
  p_bloco text, p_mrr numeric, p_pct numeric, p_parcelas int,
  p_fidelidade_meses int default null, p_reincidencias int default 0
) returns table (alcada text, motivos text[], fidelidade_minima int, exige_aditivo boolean, exige_cobertura boolean)
language plpgsql stable as $$
declare
  v_mrr     numeric := coalesce(p_mrr, 0);
  v_isenc   boolean := p_pct >= 1;
  v_fid_min int     := case when p_bloco = 'B' then p_parcelas * public.param('concessao_fidelidade_fator')::int end;
  v_dupla   text[]  := '{}';
  v_mot     text[]  := '{}';
  v_alc     text;
  v_dentro  boolean;
begin
  if v_isenc and p_parcelas > public.param('concessao_dupla_isencao_meses') then
    v_dupla := v_dupla || ('Isenção total por mais de ' || public.param('concessao_dupla_isencao_meses')::int || ' meses');
  end if;
  if coalesce(p_reincidencias, 0) >= public.param('concessao_dupla_reincidencias') then
    v_dupla := v_dupla || ('Cliente reincidente: ' || p_reincidencias || ' concessão(ões) anterior(es) em ' || public.param('concessao_janela_meses')::int || ' meses');
  end if;
  if v_mrr > public.param('concessao_dupla_mrr') then
    v_dupla := v_dupla || ('MRR acima de R$ ' || public.param('concessao_dupla_mrr')::int);
  end if;

  if array_length(v_dupla, 1) > 0 then
    v_alc := 'dupla'; v_mot := v_dupla;
  elsif p_bloco = 'A' then
    v_dentro := v_mrr <= public.param('concessao_a_mrr_max')
                and ((p_pct <= public.param('concessao_a_desc_max') and p_parcelas <= public.param('concessao_a_meses_desc'))
                  or (v_isenc and p_parcelas <= public.param('concessao_a_meses_isencao')));
    if v_dentro then
      v_alc := 'cx';
      v_mot := array['Dentro da alçada do Bloco A: sem fidelidade agora, com reuniões de cobertura e nova avaliação ao final'];
    else
      v_alc := 'financeiro';
      if v_mrr > public.param('concessao_a_mrr_max') then
        v_mot := array['MRR acima de R$ ' || public.param('concessao_a_mrr_max')::int || ' (limite do Bloco A)'];
      else
        v_mot := array['Fora da alçada do Bloco A (até ' || (public.param('concessao_a_desc_max') * 100)::int || '% por ' || public.param('concessao_a_meses_desc')::int
                       || ' meses ou isenção total por até ' || public.param('concessao_a_meses_isencao')::int || ' meses)'];
      end if;
    end if;
  elsif p_bloco = 'B' then
    v_dentro := (p_pct <= public.param('concessao_b_desc_curto') and p_parcelas <= public.param('concessao_b_meses_curto'))
             or (p_pct <= public.param('concessao_b_desc_longo') and p_parcelas <= public.param('concessao_b_meses_longo'));
    if v_dentro and coalesce(p_fidelidade_meses, 0) >= v_fid_min then
      v_alc := 'cx';
      v_mot := array['Dentro da alçada do Bloco B com fidelidade de ' || v_fid_min || ' meses (formalizar por aditivo contratual)'];
    elsif v_dentro then
      v_alc := 'financeiro';
      v_mot := array['Sem a fidelidade mínima de ' || v_fid_min || ' meses (' || public.param('concessao_fidelidade_fator')::int || '× o período): exige aprovação prévia do Financeiro'];
    else
      v_alc := 'financeiro';
      v_mot := array['Fora da alçada do Bloco B (até ' || (public.param('concessao_b_desc_curto') * 100)::int || '% por ' || public.param('concessao_b_meses_curto')::int
                     || ' meses ou ' || (public.param('concessao_b_desc_longo') * 100)::int || '% por ' || public.param('concessao_b_meses_longo')::int || ' meses)'];
    end if;
  elsif p_bloco = 'C' then
    v_alc := 'financeiro';
    v_mot := array['Novo contrato (negociação comercial): o desconto precisa de aprovação prévia do Financeiro e vale a partir do início do contrato'];
  else
    v_alc := 'financeiro'; v_mot := array['Bloco não informado: exige análise do Financeiro'];
  end if;

  return query select v_alc, v_mot, v_fid_min, (p_bloco = 'B'), (p_bloco = 'A');
end $$;

create or replace function public.registrar_concessao(
  p_contrato text, p_bloco text, p_motivo text, p_origem text, p_solicitante text,
  p_pct numeric, p_parcelas int, p_mes_inicio date, p_modulos text, p_valor_original numeric,
  p_fidelidade boolean default false, p_fidelidade_meses int default null,
  p_cobertura boolean default false, p_contexto text default null
) returns bigint
language plpgsql security definer set search_path = public as $$
declare
  v_cnpj text;
  v_cli  record;
  v_mes  date := date_trunc('month', p_mes_inicio)::date;
  v_reinc int;
  v_a    record;
  v_id   bigint;
  v_fid  int := case when p_fidelidade then p_fidelidade_meses end;
begin
  if not public.has_role('admin', 'analista', 'cx') then
    raise exception 'Sem permissão para registrar concessões.' using errcode = '42501';
  end if;
  if p_bloco not in ('A', 'B', 'C') then raise exception 'Informe o bloco: A (não usa / não vê valor), B (negociação financeira) ou C (novo contrato: negociação comercial).'; end if;
  if p_bloco = 'C' and coalesce(p_origem, 'CX') <> 'Comercial' then raise exception 'Bloco C (novo contrato: negociação comercial) só vale com a origem da solicitação Comercial.'; end if;
  if p_pct is null or p_pct <= 0 or p_pct > 1 then raise exception 'O desconto deve ficar entre 1%% e 100%%.'; end if;
  if p_parcelas is null or p_parcelas < 1 then raise exception 'Informe a quantidade de meses de desconto.'; end if;
  if coalesce(p_valor_original, 0) <= 0 then raise exception 'Informe o valor mensal original (sem desconto).'; end if;
  if p_fidelidade and coalesce(p_fidelidade_meses, 0) < 1 then raise exception 'Informe os meses de fidelidade.'; end if;

  select k.cnpj into v_cnpj from public.contratos k where k.numero = p_contrato;
  if not found then raise exception 'Contrato % não encontrado. Selecione um contrato importado do Omie (Importações → Contratos e Serviços).', coalesce(p_contrato, '(vazio)'); end if;
  select r.cnpj, r.nome, r.mrr into v_cli from public.vw_clientes_resumo r where r.cnpj = v_cnpj;
  if exists (select 1 from public.concessoes c where c.contrato = p_contrato and c.mes_inicio = v_mes and c.situacao not in ('recusada', 'cancelada')) then
    raise exception 'Já existe uma concessão deste contrato iniciando em %.', to_char(v_mes, 'MM/YYYY');
  end if;

  v_reinc := public.fn_concessao_reincidencias(v_cnpj, v_mes);
  select * into v_a from public.fn_concessao_alcada(p_bloco, v_cli.mrr, p_pct, p_parcelas, v_fid, v_reinc);

  if v_a.alcada = 'cx' and p_bloco = 'A' and not coalesce(p_cobertura, false) then
    raise exception 'Bloco A exige a contrapartida: reuniões de cobertura com CX e/ou implantação durante o período.';
  end if;
  if v_a.alcada <> 'cx' and length(trim(coalesce(p_contexto, ''))) < 10 then
    raise exception 'Descreva o contexto da situação (mín. 10 caracteres): o pedido vai para análise do Financeiro.';
  end if;

  insert into public.concessoes (cnpj, cliente, contrato, bloco, motivo, origem, solicitante, pct, qtd_parcelas,
                                 mes_concedido, mes_inicio, modulos, valor_original, mrr_cliente, fidelidade, fidelidade_meses,
                                 cobertura_combinada, contexto, alcada, motivos_alcada, situacao, aprovado_por, aprovado_em, criado_por)
  values (v_cnpj, v_cli.nome, p_contrato, p_bloco, nullif(trim(p_motivo), ''), coalesce(p_origem, 'CX'), nullif(trim(p_solicitante), ''),
          p_pct, p_parcelas, date_trunc('month', public.hoje())::date, v_mes, nullif(trim(p_modulos), ''), p_valor_original, v_cli.mrr,
          coalesce(p_fidelidade, false), v_fid, coalesce(p_cobertura, false), nullif(trim(p_contexto), ''),
          v_a.alcada, v_a.motivos,
          case when v_a.alcada = 'cx' then 'aprovada' else 'aguardando_financeiro' end,
          case when v_a.alcada = 'cx' then auth.uid() end,
          case when v_a.alcada = 'cx' then now() end,
          auth.uid())
  returning id into v_id;
  return v_id;
end $$;

notify pgrst, 'reload schema';
