-- ProFin — atualização 0038 (pipeline de cobrança: "Em contato" = aguardando retorno, com data e dias). Para bancos que JÁ rodaram 0037. Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0038 — Pipeline de cobrança: "Em contato" = aguardando retorno do cliente.
-- Guarda desde quando o caso está no andamento atual (cobranca_casos.status_desde, mantido por trigger: vale para arrastar o cartão,
-- registrar contato e qualquer outra alteração) e expõe no pipeline a data de entrada em "Em contato" e os dias aguardando retorno.
-- Mesmas colunas da visão anterior, com 2 a mais no fim; pode ser rodado de novo sem erro.

alter table public.cobranca_casos add column if not exists status_desde timestamptz;
update public.cobranca_casos set status_desde = updated_at where status_desde is null;
alter table public.cobranca_casos alter column status_desde set not null;
alter table public.cobranca_casos alter column status_desde set default now();

create or replace function public.casos_status_desde() returns trigger
language plpgsql as $$
begin
  if tg_op = 'INSERT' or new.status is distinct from old.status then
    new.status_desde := now();
  else
    new.status_desde := old.status_desde;
  end if;
  return new;
end $$;

drop trigger if exists trg_casos_status_desde on public.cobranca_casos;
create trigger trg_casos_status_desde before insert or update on public.cobranca_casos
  for each row execute function public.casos_status_desde();

create or replace view public.vw_pipeline_clientes with (security_invoker = true) as
with venc as (
  select cnpj,
         count(*)                               as qtd_vencidos,
         sum(valor_a_receber)                   as valor_vencido,
         sum(total_atualizado)                  as total_atualizado,
         max(dias_vencidos)                     as maior_atraso,
         min(vencimento)                        as vencimento_mais_antigo,
         (array_agg(etapa_ordem order by dias_vencidos desc))[1] as etapa_ordem_ref,   -- etapa do título mais atrasado (protestado já passa do Cartório)
         count(*) filter (where em_cartorio)    as qtd_cartorio,
         count(*) filter (where enviado_assessoria) as qtd_assessoria,
         bool_or(recuperacao_judicial)          as recuperacao_judicial,
         array_agg(nota_fiscal order by vencimento) filter (where nota_fiscal is not null) as notas
    from public.vw_carteira_vencidos
   group by cnpj
),
aberto as (
  select cnpj, count(*) as qtd_abertos, sum(valor_a_receber) as valor_aberto
    from public.vw_titulos where em_aberto group by cnpj
),
inter as (
  select cnpj, max(data) as ultimo_contato, count(*) as qtd_contatos
    from public.interacoes_cobranca group by cnpj
),
base as (
  select v.cnpj, r.nome, r.razao_social, r.carteira, r.mrr, r.situacao_contrato, r.cliente_desde,
         v.qtd_vencidos, v.valor_vencido, v.total_atualizado, v.maior_atraso, v.vencimento_mais_antigo,
         v.qtd_cartorio, v.qtd_assessoria, v.recuperacao_judicial, v.notas,
         coalesce(a.qtd_abertos, 0) as qtd_abertos, coalesce(a.valor_aberto, 0) as valor_aberto,
         e.id as etapa_id, e.ordem as etapa_ordem, e.nome as etapa_nome, e.acao as acao_sugerida,
         greatest(v.maior_atraso - e.dias_min, 0) as dias_na_etapa,
         (select array_agg(m.id order by m.dias) from public.regua_marcos m where m.dias <= v.maior_atraso) as marcos,
         s.score, s.faixa as faixa_risco, s.motivo as motivo_score,
         i.ultimo_contato, coalesce(i.qtd_contatos, 0) as qtd_contatos,
         -- Se o caso foi tocado pela última vez antes do vencimento mais antigo atual,
         -- é um novo ciclo de inadimplência: o andamento anterior não vale mais.
         (cc.cnpj is not null and cc.updated_at::date >= v.vencimento_mais_antigo) as caso_valido,
         cc.status as caso_status, cc.status_desde, cc.responsavel, cc.proximo_contato, cc.promessa_data, cc.promessa_valor, cc.motivo,
         cfg.sla_sem_contato_dias, cfg.bloqueio_min_titulos
    from venc v
    join public.vw_clientes_resumo r on r.cnpj = v.cnpj
    left join aberto a on a.cnpj = v.cnpj
    left join inter  i on i.cnpj = v.cnpj
    left join public.cobranca_casos cc on cc.cnpj = v.cnpj
    left join public.vw_score_calc s on s.cnpj = v.cnpj
    left join public.regua_etapas e on e.ordem = v.etapa_ordem_ref
   cross join public.vw_cfg cfg
),
estado as (
  select b.*,
         case when b.caso_valido then b.caso_status else 'sem_contato' end as status_trabalho
    from base b
)
select s.cnpj, s.nome, s.razao_social, s.carteira, s.mrr, s.situacao_contrato, s.cliente_desde,
       s.qtd_vencidos, s.valor_vencido, s.total_atualizado, s.maior_atraso, s.vencimento_mais_antigo,
       s.qtd_cartorio, s.qtd_assessoria, s.recuperacao_judicial, s.notas, s.qtd_abertos, s.valor_aberto,
       s.etapa_id, s.etapa_ordem, s.etapa_nome, s.acao_sugerida, s.dias_na_etapa,
       coalesce(s.marcos, '{}') as marcos,
       s.score, s.faixa_risco, s.motivo_score,
       s.ultimo_contato, s.qtd_contatos,
       case when s.ultimo_contato is null then null else public.hoje() - s.ultimo_contato::date end as dias_sem_contato,
       s.status_trabalho,
       case when s.caso_valido then s.responsavel end        as responsavel,
       p.nome                                                as responsavel_nome,
       case when s.caso_valido then s.proximo_contato end    as proximo_contato,
       case when s.caso_valido and s.status_trabalho = 'promessa' then s.promessa_data  end as promessa_data,
       case when s.caso_valido and s.status_trabalho = 'promessa' then s.promessa_valor end as promessa_valor,
       case when s.caso_valido then s.motivo end             as motivo,
       -- Bloqueio previsto: cliente ativo com N+ títulos em aberto e 1+ vencido
       (s.situacao_contrato = 'Ativo' and s.qtd_abertos >= s.bloqueio_min_titulos) as bloqueio_previsto,
       -- Fila "Hoje": o que precisa de ação agora (nunca para Recuperação Judicial)
       case
         when s.recuperacao_judicial then null
         when s.status_trabalho = 'promessa' and s.promessa_data < public.hoje() then 'Promessa vencida'
         when s.caso_valido and s.proximo_contato <= public.hoje()                then 'Retorno agendado'
         when s.status_trabalho = 'acordo'                                         then null
         when s.ultimo_contato is null                                             then 'Sem contato registrado'
         when public.hoje() - s.ultimo_contato::date > s.sla_sem_contato_dias      then
              'Sem contato há ' || (public.hoje() - s.ultimo_contato::date) || ' dias'
       end as motivo_acao_hoje,
       -- Aguardando retorno: desde quando o cliente está em "Em contato" e há quantos dias
       case when s.caso_valido and s.status_trabalho = 'em_contato' then (s.status_desde at time zone 'America/Sao_Paulo')::date end as em_contato_desde,
       case when s.caso_valido and s.status_trabalho = 'em_contato' then greatest(public.hoje() - (s.status_desde at time zone 'America/Sao_Paulo')::date, 0) end as dias_aguardando_retorno
  from estado s
  left join public.profiles p on p.id = case when s.caso_valido then s.responsavel end;

revoke all on public.vw_pipeline_clientes from anon;
grant select on public.vw_pipeline_clientes to authenticated;

notify pgrst, 'reload schema';
