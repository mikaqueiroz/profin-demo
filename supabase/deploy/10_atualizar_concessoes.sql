-- ProFin — atualização 0010 (descontos e isenções + risco de churn). Para bancos que JÁ rodaram 00_instalar_tudo.sql antes desta versão.
-- Rode uma vez no SQL Editor, ANTES de publicar o site novo. Só cria tabelas, funções e visões novas.

-- ProFin 0010 — Concessões de desconto/isenção (alçadas CX / Financeiro / Diretoria) e risco de churn por inadimplência.
-- Fonte das regras: "Controle de Descontos e Isenções Financeiras" (Blocos A e B, escalonamento, dupla aprovação)
-- e "Fase 4: Churn por inadimplência". Todos os limites são parâmetros (Configurações), nada fica fixo no código.

-- ── Parâmetros ──────────────────────────────────────────────────────────────
insert into public.parametros (chave, valor, descricao, grupo, vigente_desde) values
  ('concessao_a_mrr_max',            2500, 'Bloco A (não usa / não vê valor): CX aprova direto só até este MRR do cliente (R$)',      'concessoes', date '2000-01-01'),
  ('concessao_a_desc_max',           0.5,  'Bloco A: desconto máximo aprovado direto pelo CX (50%)',                                 'concessoes', date '2000-01-01'),
  ('concessao_a_meses_desc',         3,    'Bloco A: meses máximos de desconto parcial aprovado direto pelo CX',                      'concessoes', date '2000-01-01'),
  ('concessao_a_meses_isencao',      2,    'Bloco A: mensalidades máximas de isenção total (100%) aprovadas direto pelo CX',           'concessoes', date '2000-01-01'),
  ('concessao_b_desc_curto',         0.5,  'Bloco B (negociação financeira): desconto máximo no prazo curto (50%)',                    'concessoes', date '2000-01-01'),
  ('concessao_b_meses_curto',        3,    'Bloco B: prazo curto (meses) para o desconto máximo',                                      'concessoes', date '2000-01-01'),
  ('concessao_b_desc_longo',         0.25, 'Bloco B: desconto máximo no prazo longo (25%)',                                            'concessoes', date '2000-01-01'),
  ('concessao_b_meses_longo',        6,    'Bloco B: prazo longo (meses) para o desconto menor',                                       'concessoes', date '2000-01-01'),
  ('concessao_fidelidade_fator',     2,    'Bloco B: fidelidade mínima = fator × meses de desconto (2× = 3 meses de desconto, 6 de fidelidade)', 'concessoes', date '2000-01-01'),
  ('concessao_dupla_isencao_meses',  6,    'Dupla aprovação: isenção total por mais de N meses',                                       'concessoes', date '2000-01-01'),
  ('concessao_dupla_mrr',            6000, 'Dupla aprovação: MRR do cliente acima de (R$)',                                            'concessoes', date '2000-01-01'),
  ('concessao_dupla_reincidencias',  1,    'Dupla aprovação: concessões anteriores do cliente na janela (1 = a 2ª concessão já exige dupla aprovação)', 'concessoes', date '2000-01-01'),
  ('concessao_janela_meses',         12,   'Janela (meses) para contar reincidência do mesmo cliente',                                 'concessoes', date '2000-01-01'),
  ('churn_faturamentos_risco',       3,    'Risco de churn: faturamentos realizados desde o 1º título vencido (o vencido + 2 seguintes)', 'churn', date '2000-01-01')
on conflict do nothing;

-- Lê um parâmetro vigente (evita repetir a subconsulta nas regras).
create or replace function public.param(p_chave text) returns numeric
language sql stable as $$
  select valor from public.vw_parametros where chave = p_chave
$$;

-- ── Tabela de concessões ────────────────────────────────────────────────────
create table public.concessoes (
  id                    bigint generated always as identity primary key,
  cnpj                  text check (cnpj ~ '^\d{11}(\d{3})?$'),
  cliente               text not null,
  contrato              text,
  bloco                 text check (bloco in ('A', 'B')),           -- nulo só em registros históricos importados
  motivo                text,                                       -- por que o cliente pediu (ex.: dificuldade financeira)
  origem                text not null default 'CX' check (origem in ('CX', 'Comercial', 'Marketing', 'Outro')),
  solicitante           text,
  pct                   numeric(5, 4) not null check (pct > 0 and pct <= 1),
  qtd_parcelas          int not null check (qtd_parcelas between 1 and 36),
  mes_concedido         date not null check (mes_concedido = date_trunc('month', mes_concedido)::date),
  mes_inicio            date not null check (mes_inicio = date_trunc('month', mes_inicio)::date),
  modulos               text,
  valor_original        numeric(14, 2) not null default 0 check (valor_original >= 0),   -- mensalidade sem desconto dos módulos afetados
  mrr_cliente           numeric(14, 2),                             -- MRR do cliente no momento do pedido (base das alçadas)
  fidelidade            boolean not null default false,
  fidelidade_meses      int check (fidelidade_meses is null or fidelidade_meses between 1 and 60),
  cobertura_combinada   boolean not null default false,             -- contrapartida do Bloco A: reuniões de cobertura CX/implantação
  contexto              text,                                       -- contexto da situação (obrigatório fora da alçada do CX)
  alcada                text check (alcada in ('cx', 'financeiro', 'dupla')),
  motivos_alcada        text[] not null default '{}',
  situacao              text not null default 'aguardando_financeiro'
                        check (situacao in ('aguardando_financeiro', 'aguardando_diretoria', 'aprovada', 'finalizada', 'recusada', 'cancelada')),
  aprovado_por          uuid references public.profiles (id),       -- alçada direta do CX
  aprovado_em           timestamptz,
  financeiro_por        uuid references public.profiles (id),       -- login com nível Financeiro que decidiu
  financeiro_em         timestamptz,
  diretoria_por         uuid references public.profiles (id),       -- login com nível Diretoria que decidiu (dupla aprovação)
  diretoria_em          timestamptz,
  decisao_obs           text,
  finalizada_em         timestamptz,                                -- Financeiro registrou no contrato e ajustou o faturamento
  finalizada_por        uuid references public.profiles (id),
  finalizacao_obs       text,
  finalizacao_ciente_em timestamptz,                                -- o time (CX) viu que a concessão foi finalizada
  finalizacao_ciente_por uuid references public.profiles (id),
  reavaliacao           text check (reavaliacao in ('fidelidade', 'encerrar', 'novo_desconto')),
  reavaliacao_obs       text,
  reavaliacao_em        timestamptz,
  reavaliacao_por       uuid references public.profiles (id),
  observacao            text,
  importado             boolean not null default false,
  criado_por            uuid references public.profiles (id),
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  updated_by            uuid
);
create unique index ux_concessoes_contrato_mes on public.concessoes (contrato, mes_inicio)
  where contrato is not null and situacao not in ('recusada', 'cancelada');
create index ix_concessoes_cnpj on public.concessoes (cnpj, mes_inicio);
create index ix_concessoes_situacao on public.concessoes (situacao);

create trigger trg_concessoes_upd before insert or update on public.concessoes for each row execute function public.set_updated();
create trigger trg_audit_concessoes after insert or update or delete on public.concessoes for each row execute function public.audit_trigger('id');

-- ── Reincidência: concessões anteriores do mesmo cliente na janela ──────────
create or replace function public.fn_concessao_reincidencias(p_cnpj text, p_mes_inicio date, p_ignorar bigint default null)
returns int language sql stable as $$
  select count(*)::int
    from public.concessoes c
   where p_cnpj is not null and c.cnpj = p_cnpj
     and c.situacao not in ('recusada', 'cancelada')
     and c.id is distinct from p_ignorar
     and c.mes_inicio <  date_trunc('month', p_mes_inicio)::date
     and c.mes_inicio >= (date_trunc('month', p_mes_inicio) - (public.param('concessao_janela_meses')::int || ' months')::interval)::date
$$;

-- ── Enquadramento: quem pode aprovar (a matriz de referência) ───────────────
--   cx         CX (e Gerente CX) aprova direto
--   financeiro aprovação prévia do Financeiro (antes de qualquer proposta ao cliente)
--   dupla      Financeiro + Diretoria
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
  else
    v_alc := 'financeiro'; v_mot := array['Bloco não informado: exige análise do Financeiro'];
  end if;

  return query select v_alc, v_mot, v_fid_min, (p_bloco = 'B'), (p_bloco = 'A');
end $$;

-- ── Visão: concessões com os cálculos da planilha e as pendências do fluxo ──
create view public.vw_concessoes with (security_invoker = true) as
select y.*,
       case
         when y.situacao = 'aguardando_financeiro' then 'aprovar_financeiro'
         when y.situacao = 'aguardando_diretoria'  then 'aprovar_diretoria'
         when y.situacao = 'aprovada'                                                    then 'finalizar'
         when y.situacao = 'finalizada' and y.finalizacao_ciente_em is null              then 'dar_ciente'
         when y.situacao in ('aprovada', 'finalizada') and y.reavaliacao is null
              and y.mes_fim >= (date_trunc('month', public.hoje()) - interval '1 month')::date
              and y.mes_fim <= (date_trunc('month', public.hoje()))::date                then 'reavaliar'
       end as pendencia_tipo
  from (
    select x.*,
           case when x.pct >= 1 then 'Isenção total' else 'Desconto' end                       as tipo,
           round(x.valor_original * x.pct, 2)                                                  as desconto_mes,
           round(x.valor_original * x.pct * x.qtd_parcelas, 2)                                 as total_concedido,
           round(x.valor_original * x.qtd_parcelas, 2)                                         as total_original,
           case when public.hoje() < x.mes_inicio then 'Futuro'
                when public.hoje() >= (x.mes_fim + interval '1 month')::date then 'Encerrado'
                else 'Ativo' end                                                               as vigencia,
           case when x.bloco = 'B' then x.qtd_parcelas * public.param('concessao_fidelidade_fator')::int end as fidelidade_minima,
           public.fn_concessao_reincidencias(x.cnpj, x.mes_inicio, x.id)                       as reincidencias
      from (
        select c.*, coalesce(cl.nome_fantasia, cl.razao_social, c.cliente) as cliente_nome,
               (c.mes_inicio + ((c.qtd_parcelas - 1) || ' months')::interval)::date             as mes_fim
          from public.concessoes c
          left join public.clientes cl on cl.cnpj = c.cnpj
      ) x
  ) y;

-- Painel mensal (as colunas do dashboard da planilha). mes nulo = total do período.
create or replace function public.fn_concessoes_mensal(p_de date default null, p_ate date default null, p_origem text default null)
returns table (mes date, contratos int, desconto_concedido numeric, valor_original numeric, pct_medio numeric,
               periodo_medio numeric, mrr_retido numeric, arr_retido numeric, pct_efetivo numeric)
language sql stable as $$
  select g.mes, g.contratos, g.desconto, g.original, g.pct, g.periodo, g.mrr, g.mrr * 12,
         case when g.mrr > 0 then round(g.desconto / (g.mrr * 12), 4) end
    from (
      select v.mes_concedido as mes, count(*)::int as contratos,
             sum(v.total_concedido) as desconto, sum(v.total_original) as original,
             round(avg(v.pct), 4) as pct, round(avg(v.qtd_parcelas), 2) as periodo,
             sum(v.valor_original) as mrr
        from public.vw_concessoes v
       where v.situacao in ('aprovada', 'finalizada')
         and (p_de  is null or v.mes_concedido >= p_de)
         and (p_ate is null or v.mes_concedido <= p_ate)
         and (p_origem is null or v.origem = p_origem)
       group by rollup (v.mes_concedido)
    ) g
   order by g.mes nulls last
$$;

-- ── Quem aprova: níveis vinculados aos logins ───────────────────────────────
create table public.concessao_aprovadores (
  user_id     uuid primary key references public.profiles (id) on delete cascade,
  nivel       text not null check (nivel in ('financeiro', 'diretoria')),
  definido_por uuid references public.profiles (id),
  definido_em timestamptz not null default now()
);
create trigger trg_audit_aprovadores after insert or update or delete on public.concessao_aprovadores for each row execute function public.audit_trigger('user_id');

-- ── Funções do fluxo (SECURITY DEFINER com checagem de papel) ───────────────
-- O contrato precisa existir na base importada do Omie: cliente (CNPJ e nome) e MRR vêm dele, nunca digitados.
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
  if p_bloco not in ('A', 'B') then raise exception 'Informe o bloco: A (não usa / não vê valor) ou B (negociação financeira).'; end if;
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

-- Quem pode decidir é vinculado ao LOGIN (Configurações → Usuários): nível Financeiro ou Diretoria.
-- O administrador conta como Financeiro; a Diretoria só decide quem tiver o nível Diretoria (dupla aprovação de verdade).
create or replace function public.has_aprovador(p_nivel text) returns boolean
language sql stable security definer set search_path = public as $$
  select (p_nivel = 'financeiro' and public.has_role('admin'))
      or exists (select 1 from public.concessao_aprovadores a where a.user_id = auth.uid() and a.nivel = p_nivel)
$$;

create or replace function public.definir_aprovador_concessao(p_user uuid, p_nivel text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.has_role('admin') then
    raise exception 'Somente o administrador define quem aprova concessões.' using errcode = '42501';
  end if;
  if p_nivel is null or p_nivel = '' then
    delete from public.concessao_aprovadores where user_id = p_user;
  elsif p_nivel in ('financeiro', 'diretoria') then
    insert into public.concessao_aprovadores (user_id, nivel) values (p_user, p_nivel)
    on conflict (user_id) do update set nivel = excluded.nivel, definido_por = auth.uid(), definido_em = now();
  else
    raise exception 'Nível inválido.';
  end if;
end $$;

-- Financeiro e Diretoria decidem pelo próprio login: cada etapa exige o nível correspondente.
create or replace function public.decidir_concessao(p_id bigint, p_aprovar boolean, p_obs text default null)
returns text
language plpgsql security definer set search_path = public as $$
declare c public.concessoes; v_nivel text;
begin
  select * into c from public.concessoes where id = p_id for update;
  if not found then raise exception 'Concessão não encontrada.'; end if;
  if c.situacao not in ('aguardando_financeiro', 'aguardando_diretoria') then
    raise exception 'Esta concessão não está aguardando decisão.';
  end if;
  v_nivel := case c.situacao when 'aguardando_financeiro' then 'financeiro' else 'diretoria' end;
  if not public.has_aprovador(v_nivel) then
    raise exception 'Seu login não está habilitado para decidir como %. Peça ao administrador (Configurações → Usuários).', initcap(v_nivel) using errcode = '42501';
  end if;
  if not p_aprovar and length(trim(coalesce(p_obs, ''))) < 5 then
    raise exception 'Informe o motivo da recusa.';
  end if;

  if not p_aprovar then
    update public.concessoes set situacao = 'recusada', decisao_obs = trim(p_obs),
           financeiro_por = case when v_nivel = 'financeiro' then auth.uid() else financeiro_por end,
           financeiro_em  = case when v_nivel = 'financeiro' then now() else financeiro_em end,
           diretoria_por  = case when v_nivel = 'diretoria' then auth.uid() else diretoria_por end,
           diretoria_em   = case when v_nivel = 'diretoria' then now() else diretoria_em end
     where id = p_id;
    return 'recusada';
  end if;

  if v_nivel = 'financeiro' then
    update public.concessoes
       set situacao = case when c.alcada = 'dupla' then 'aguardando_diretoria' else 'aprovada' end,
           financeiro_por = auth.uid(), financeiro_em = now(), decisao_obs = nullif(trim(coalesce(p_obs, '')), '')
     where id = p_id;
    return case when c.alcada = 'dupla' then 'aguardando_diretoria' else 'aprovada' end;
  end if;

  update public.concessoes set situacao = 'aprovada', diretoria_por = auth.uid(), diretoria_em = now(),
         decisao_obs = coalesce(nullif(trim(coalesce(p_obs, '')), ''), decisao_obs)
   where id = p_id;
  return 'aprovada';
end $$;

-- Finalização: o Financeiro registrou as condições no contrato e ajustou o faturamento. Sinaliza o time.
create or replace function public.finalizar_concessao(p_id bigint, p_obs text default null) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.has_aprovador('financeiro') then
    raise exception 'Somente o Financeiro finaliza a concessão (registro no contrato e ajuste do faturamento).' using errcode = '42501';
  end if;
  update public.concessoes
     set situacao = 'finalizada', finalizada_em = now(), finalizada_por = auth.uid(), finalizacao_obs = nullif(trim(coalesce(p_obs, '')), '')
   where id = p_id and situacao = 'aprovada';
  if not found then raise exception 'Só concessões aprovadas e ainda não finalizadas podem ser finalizadas.'; end if;
end $$;

-- O time (CX / Financeiro) confirma que viu a finalização.
create or replace function public.dar_ciente_concessao(p_id bigint) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.has_role('admin', 'analista', 'cx') then
    raise exception 'Sem permissão.' using errcode = '42501';
  end if;
  update public.concessoes set finalizacao_ciente_em = now(), finalizacao_ciente_por = auth.uid()
   where id = p_id and situacao = 'finalizada' and finalizacao_ciente_em is null;
  if not found then raise exception 'Esta concessão não está aguardando ciente.'; end if;
end $$;

-- Nova avaliação obrigatória ao final do período.
create or replace function public.reavaliar_concessao(p_id bigint, p_resultado text, p_obs text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.has_role('admin', 'analista', 'cx') then
    raise exception 'Sem permissão.' using errcode = '42501';
  end if;
  if p_resultado not in ('fidelidade', 'encerrar', 'novo_desconto') then raise exception 'Resultado inválido.'; end if;
  if length(trim(coalesce(p_obs, ''))) < 5 then raise exception 'Descreva a avaliação (mín. 5 caracteres).'; end if;
  update public.concessoes
     set reavaliacao = p_resultado, reavaliacao_obs = trim(p_obs), reavaliacao_em = now(), reavaliacao_por = auth.uid()
   where id = p_id and situacao in ('aprovada', 'finalizada');
  if not found then raise exception 'Só concessões aprovadas podem ser reavaliadas.'; end if;
end $$;

create or replace function public.cancelar_concessao(p_id bigint, p_motivo text) returns void
language plpgsql security definer set search_path = public as $$
declare c public.concessoes;
begin
  if not public.has_role('admin', 'analista', 'cx') then
    raise exception 'Sem permissão.' using errcode = '42501';
  end if;
  if length(trim(coalesce(p_motivo, ''))) < 5 then raise exception 'Informe o motivo do cancelamento.'; end if;
  select * into c from public.concessoes where id = p_id for update;
  if not found then raise exception 'Concessão não encontrada.'; end if;
  if c.situacao in ('recusada', 'cancelada') then raise exception 'Esta concessão já está encerrada no fluxo.'; end if;
  -- CX só cancela o que ainda não foi finalizado e o que ele mesmo registrou; Financeiro cancela qualquer uma.
  if not public.has_role('admin', 'analista') and (c.criado_por is distinct from auth.uid() or c.situacao = 'finalizada') then
    raise exception 'Peça ao Financeiro para cancelar esta concessão.' using errcode = '42501';
  end if;
  update public.concessoes set situacao = 'cancelada', decisao_obs = trim(p_motivo) where id = p_id;
end $$;

-- ── Risco de churn por inadimplência (Fase 4) ───────────────────────────────
-- Em risco: cliente com contrato ativo, ao menos 1 título vencido e N faturamentos realizados desde o
-- faturamento do título vencido mais antigo (o vencido + os seguintes; N = churn_faturamentos_risco, padrão 3).
-- Se a inadimplência não for resolvida, o próximo mês é churn; o acesso é bloqueado antes do faturamento do
-- mês seguinte e, para o Financeiro, o churn é contabilizado no mês anterior à suspensão (o mês corrente).
--   observacao : faltam 1 faturamento para entrar em risco
--   risco      : em risco de churn (Retenção tem o mês para negociar)
--   reversao   : em risco, mas com acordo de pagamento registrado (reversão de churn)
--   confirmado : contrato já suspenso/cancelado com título vencido (churn confirmado → cartório/assessoria)
create view public.vw_churn_risco with (security_invoker = true) as
with antigo as (
  select v.cnpj,
         min(v.vencimento)                                                  as vencimento_mais_antigo,
         date_trunc('month', min(coalesce(v.emissao, v.vencimento)))::date  as mes_ref,
         (array_agg(v.nota_fiscal order by v.vencimento) filter (where v.nota_fiscal is not null))[1] as nf_origem
    from public.vw_carteira_vencidos v
   where not v.recuperacao_judicial
   group by v.cnpj
),
fat as (
  select a.cnpj, count(distinct date_trunc('month', coalesce(t.emissao, t.vencimento)))::int as faturamentos
    from antigo a
    join public.titulos t on t.cnpj = a.cnpj and lower(trim(t.situacao)) not like 'cancelad%'
   where coalesce(t.emissao, t.vencimento) >= a.mes_ref
     and coalesce(t.emissao, t.vencimento) <= public.hoje()
   group by a.cnpj
),
dia as (
  select cnpj, min(dia_faturamento) as dia from public.contratos where situacao = 'Ativo' group by cnpj
),
base as (
  select a.cnpj, r.nome, r.situacao_contrato, a.mes_ref, a.nf_origem, a.vencimento_mais_antigo,
         coalesce(f.faturamentos, 0) as faturamentos,
         public.param('churn_faturamentos_risco')::int as limite,
         case when cc.cnpj is not null and cc.updated_at::date >= a.vencimento_mais_antigo then cc.status else 'sem_contato' end as status_trabalho,
         d.dia
    from antigo a
    join public.vw_clientes_resumo r on r.cnpj = a.cnpj
    left join fat f on f.cnpj = a.cnpj
    left join public.cobranca_casos cc on cc.cnpj = a.cnpj
    left join dia d on d.cnpj = a.cnpj
)
select b.cnpj, b.situacao_contrato, b.mes_ref, b.nf_origem, b.faturamentos, b.limite,
       case
         when b.situacao_contrato in ('Suspenso', 'Cancelado') then 'confirmado'
         when b.faturamentos >= b.limite and b.status_trabalho = 'acordo' then 'reversao'
         when b.faturamentos >= b.limite then 'risco'
         when b.faturamentos = b.limite - 1 then 'observacao'
       end as fase,
       (b.faturamentos > b.limite)                                                         as acima_limite,
       b.status_trabalho,
       (date_trunc('month', public.hoje()))::date                                          as mes_churn_contabil,
       ((date_trunc('month', public.hoje()) + interval '1 month')::date + (least(coalesce(b.dia, 1), 28) - 1)) as prazo_bloqueio
  from base b
 where b.situacao_contrato in ('Suspenso', 'Cancelado')
    or (b.situacao_contrato = 'Ativo' and b.faturamentos >= b.limite - 1);

-- ── RLS e privilégios ───────────────────────────────────────────────────────
alter table public.concessoes enable row level security;
create policy concessoes_select on public.concessoes for select to authenticated using ((select public.is_member()));
create policy concessoes_insert on public.concessoes for insert to authenticated with check ((select public.has_role('admin', 'analista')));
create policy concessoes_update on public.concessoes for update to authenticated using ((select public.has_role('admin', 'analista'))) with check ((select public.has_role('admin', 'analista')));
alter table public.concessao_aprovadores enable row level security;
create policy aprovadores_select on public.concessao_aprovadores for select to authenticated using ((select public.is_member()));
create policy concessoes_delete on public.concessoes for delete to authenticated using ((select public.has_role('admin')));

revoke all on all tables    in schema public from anon;
revoke all on all functions in schema public from anon;
revoke all on all functions in schema public from public;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage, select on all sequences in schema public to authenticated;
grant execute on all functions in schema public to authenticated;
revoke execute on function public._renovacao_set_etapa(text, date, text, boolean, text) from authenticated;
