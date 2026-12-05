-- ProFin 0002 — Tabelas (modelo da documentação, seção 6) + pipeline de cobrança.
-- Todo registro tem created_at / updated_at / updated_by para auditoria.

create or replace function public.set_updated() returns trigger
language plpgsql as $$
begin
  new.updated_at := now();
  new.updated_by := auth.uid();
  return new;
end $$;

-- ── Dados vindos do Omie ────────────────────────────────────────────────────
create table public.clientes (
  cnpj          text primary key check (cnpj ~ '^\d{11}(\d{3})?$'),   -- só dígitos (CPF ou CNPJ)
  razao_social  text not null,
  nome_fantasia text,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  updated_by    uuid
);

create table public.contratos (
  numero              text primary key,
  cnpj                text not null references public.clientes (cnpj),
  situacao            text not null check (situacao in ('Ativo', 'Suspenso', 'Cancelado')),
  dia_faturamento     int  check (dia_faturamento between 1 and 31),
  vigencia_inicial    date,
  vigencia_final      date,
  valor_mensal        numeric(14, 2) not null default 0,
  tipo_faturamento    text,                                  -- texto original do Omie (Mensal, Trimestral...)
  periodicidade_meses int  not null default 1 check (periodicidade_meses between 1 and 60),
  vendedor            text,
  observacoes         text,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  updated_by          uuid
);
create index ix_contratos_cnpj on public.contratos (cnpj);

create table public.titulos (
  id_omie            text primary key,                       -- código do lançamento (ou Nº Doc + Parcela)
  numero_documento   text,
  parcela            text,
  nota_fiscal        text,
  cnpj               text not null references public.clientes (cnpj),
  numero_contrato    text,
  situacao           text not null,                          -- A vencer / Atrasado / Recebido / Recebido Parcialmente / Cancelado
  valor_conta        numeric(14, 2) not null default 0,
  valor_liquido      numeric(14, 2),
  juros_multa        numeric(14, 2),
  valor_recebido     numeric(14, 2),
  valor_a_receber    numeric(14, 2) not null default 0,
  emissao            date,
  vencimento         date not null,
  ultimo_recebimento date,
  conta_corrente     text,                                   -- "Recuperação Judicial" identifica RJ
  categoria          text,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  updated_by         uuid
);
create index ix_titulos_cnpj       on public.titulos (cnpj);
create index ix_titulos_contrato   on public.titulos (numero_contrato, emissao);
create index ix_titulos_nf         on public.titulos (nota_fiscal);
create index ix_titulos_vencimento on public.titulos (vencimento) where valor_a_receber > 0;

-- ── Parâmetros versionados (regras e metas ajustáveis sem mexer em código) ──
create table public.parametros (
  chave         text not null,
  valor         numeric not null,
  descricao     text,
  grupo         text not null default 'geral',
  vigente_desde date not null default current_date,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  updated_by    uuid,
  primary key (chave, vigente_desde)
);

-- Etapas da régua de cobrança (por dias vencidos). Editável sem alterar código.
create table public.regua_etapas (
  id       text primary key,
  ordem    int  not null unique,
  nome     text not null,
  dias_min int  not null,
  dias_max int,                                              -- null = sem limite
  acao     text not null,
  cor      text not null default '#043AD1',
  updated_at timestamptz not null default now(),
  updated_by uuid
);

-- Marcos pontuais (PDD aos 180d, viabilidade judicial aos 300d): registram a data
-- em que o título atingiu o marco, e não uma faixa (recomendação da documentação 7.3).
create table public.regua_marcos (
  id   text primary key,
  dias int  not null,
  nome text not null
);

-- ── Cobrança ────────────────────────────────────────────────────────────────
create table public.cartorio (
  nota_fiscal         text primary key,
  data_envio          date,
  valor_protesto      numeric(14, 2),
  data_protesto       date,
  aceito              boolean,
  protestado_sustado  text check (protestado_sustado in ('protestado', 'sustado')),
  status_pagamento    text,
  data_pagamento      date,
  enviado_assessoria  boolean not null default false,
  carta_anuencia      boolean not null default false,
  observacao          text,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  updated_by          uuid
);

-- Estado de trabalho da cobrança por cliente (o "cartão" do pipeline).
create table public.cobranca_casos (
  cnpj            text primary key references public.clientes (cnpj),
  status          text not null default 'sem_contato'
    check (status in ('sem_contato', 'em_contato', 'promessa', 'negociacao', 'acordo')),
  responsavel     uuid references public.profiles (id),
  proximo_contato date,
  promessa_data   date,
  promessa_valor  numeric(14, 2),
  motivo          text,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  updated_by      uuid
);

create table public.interacoes_cobranca (
  id              bigint generated always as identity primary key,
  cnpj            text not null references public.clientes (cnpj),
  data            timestamptz not null default now(),
  canal           text not null check (canal in ('ligacao', 'whatsapp', 'email', 'reuniao', 'outro')),
  retorno         text not null check (retorno in ('atendeu', 'nao_atendeu', 'caixa_postal', 'sem_resposta', 'promessa', 'contesta', 'recusou', 'pagou')),
  motivo          text,
  proximo_contato date,
  promessa_data   date,
  promessa_valor  numeric(14, 2),
  responsavel     uuid references public.profiles (id),
  observacao      text,
  created_at      timestamptz not null default now()
);
create index ix_interacoes_cnpj on public.interacoes_cobranca (cnpj, data desc);

create table public.negociacoes (                              -- Fase 2: tabela já criada
  id               bigint generated always as identity primary key,
  cnpj             text not null references public.clientes (cnpj),
  titulos          text[] not null default '{}',
  valor_original   numeric(14, 2) not null,
  desconto         numeric(14, 2) not null default 0,
  valor_negociado  numeric(14, 2) not null,
  parcelas         int not null default 1,
  previsao_pagamento date,
  validade         date,
  status           text not null default 'proposta' check (status in ('proposta', 'aceita', 'cumprida', 'quebrada', 'cancelada')),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  updated_by       uuid
);

create table public.excecoes_faturamento (
  id              bigint generated always as identity primary key,
  competencia     date not null check (competencia = date_trunc('month', competencia)::date),
  numero_contrato text not null references public.contratos (numero),
  tipo            text not null check (tipo in ('FATURAMENTO', 'RENOVACAO')),
  justificativa   text not null check (length(trim(justificativa)) >= 5),
  responsavel     uuid references public.profiles (id),
  evidencia       text,                                        -- caminho no Supabase Storage
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  updated_by      uuid,
  unique (competencia, numero_contrato, tipo)
);

-- Assiduidade: validação automática travada. Quando o sistema confirma que o contrato foi faturado no mês,
-- o resultado fica gravado e NÃO é mais reavaliado (NF cancelada depois, mudança de situação do contrato,
-- nova importação...): aquele cliente naquele mês não é questionado de novo.
create table public.assiduidade_validacoes (
  competencia    date not null check (competencia = date_trunc('month', competencia)::date),
  numero_contrato text not null references public.contratos (numero) on delete cascade,
  nota_fiscal    text,
  qtd_nfs        int,
  ultima_emissao date,
  motivo         text,
  origem         text not null default 'automatica',
  validado_por   uuid,
  validado_em    timestamptz not null default now(),
  primary key (competencia, numero_contrato)
);

-- Inconsistências já conferidas ("ciente"): não reaparecem em importações futuras.
create table public.assiduidade_ciente (
  competencia date not null,
  tipo        text not null check (tipo in ('nf_contrato_inexistente', 'nf_contrato_inativo', 'nf_sem_contrato', 'multiplas_nfs')),
  referencia  text not null,
  nota        text,
  ciente_por  uuid,
  ciente_em   timestamptz not null default now(),
  primary key (competencia, tipo, referencia)
);

-- ── Score e fechamento ──────────────────────────────────────────────────────
create table public.score_atual (
  cnpj            text primary key references public.clientes (cnpj),
  data_calculo    timestamptz not null default now(),
  faturas_pagas   int,
  faturas_atraso  int,
  taxa_atraso     numeric,
  vencidos        int,
  valor_medio     numeric,
  z               numeric,
  score           numeric(6, 2) not null,
  faixa           text not null check (faixa in ('Baixo', 'Médio', 'Alto')),
  motivo          text
);

create table public.snapshot_score (
  data      date not null,
  cnpj      text not null,
  score     numeric(6, 2) not null,
  faixa     text not null,
  em_aberto numeric(14, 2) not null default 0,
  vencido   numeric(14, 2) not null default 0,
  primary key (data, cnpj)
);

create table public.snapshot_indicadores (
  competencia   date primary key check (competencia = date_trunc('month', competencia)::date),
  indicadores   jsonb not null,
  fechado_por   uuid,
  fechado_em    timestamptz not null default now()
);

create table public.importacoes_log (
  id        bigint generated always as identity primary key,
  data      timestamptz not null default now(),
  origem    text not null,                                     -- 'excel:contas_a_receber', 'excel:contratos', 'omie_api'
  arquivo   text,
  registros int not null default 0,
  duracao_ms int,
  status    text not null check (status in ('sucesso', 'erro', 'parcial')),
  erro      text,
  usuario   uuid
);

-- ── Auditoria ───────────────────────────────────────────────────────────────
create table public.audit_log (
  id       bigint generated always as identity primary key,
  tabela   text not null,
  registro text,
  acao     text not null,
  antes    jsonb,
  depois   jsonb,
  usuario  uuid,
  em       timestamptz not null default now()
);
create index ix_audit_tabela on public.audit_log (tabela, registro, em desc);

create or replace function public.audit_trigger() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_row jsonb := case when tg_op = 'DELETE' then to_jsonb(old) else to_jsonb(new) end;
begin
  insert into public.audit_log (tabela, registro, acao, antes, depois, usuario)
  values (
    tg_table_name,
    v_row ->> tg_argv[0],
    tg_op,
    case when tg_op <> 'INSERT' then to_jsonb(old) end,
    case when tg_op <> 'DELETE' then to_jsonb(new) end,
    auth.uid()
  );
  return null;
end $$;

-- Triggers de updated_at / updated_by
do $$
declare t text;
begin
  foreach t in array array['clientes', 'contratos', 'titulos', 'parametros', 'regua_etapas', 'cartorio',
                           'cobranca_casos', 'negociacoes', 'excecoes_faturamento']
  loop
    execute format('create trigger trg_%1$s_upd before insert or update on public.%1$I
                    for each row execute function public.set_updated()', t);
  end loop;
end $$;

-- Auditoria (antes/depois, usuário, data) — exceções, cartório, negociações, parâmetros, casos, perfis
create trigger trg_audit_parametros  after insert or update or delete on public.parametros
  for each row execute function public.audit_trigger('chave');
create trigger trg_audit_cartorio    after insert or update or delete on public.cartorio
  for each row execute function public.audit_trigger('nota_fiscal');
create trigger trg_audit_excecoes    after insert or update or delete on public.excecoes_faturamento
  for each row execute function public.audit_trigger('id');
create trigger trg_audit_negociacoes after insert or update or delete on public.negociacoes
  for each row execute function public.audit_trigger('id');
create trigger trg_audit_casos       after insert or update or delete on public.cobranca_casos
  for each row execute function public.audit_trigger('cnpj');
create trigger trg_audit_profiles    after update or delete on public.profiles
  for each row execute function public.audit_trigger('email');
create trigger trg_audit_regua       after insert or update or delete on public.regua_etapas
  for each row execute function public.audit_trigger('id');
create trigger trg_audit_fechamento  after insert or update or delete on public.snapshot_indicadores
  for each row execute function public.audit_trigger('competencia');
