-- ProFin — atualização 0161 (etapa própria do Cartão de Crédito no cálculo do faturamento e justificativa dos contratos não renovados). Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0161 — Etapa própria do projeto Cartão de Crédito e justificativa dos contratos não renovados dentro do sistema.
--   • vw_fat_contratos: o contrato do projeto “Cartão de Crédito” passa a ter a etapa “Cartão de Crédito” no cálculo do faturamento (antes caía em “Sem projeto”). O resto da view não muda.
--   • contrato_nao_renovado_justificativa / contrato_nao_renovado_justificar / fn_nao_renovados: cada contrato suspenso ou cancelado que não renovou (a mesma base da perda de ganho da Renovação)
--     recebe um motivo (lista fixa) e um detalhe opcional, com quem registrou e quando. Motivo vazio reabre. O detalhe é obrigatório quando o motivo é “Outro”.
-- Pode ser rodado de novo sem erro.

create or replace view public.vw_fat_contratos with (security_invoker = true) as
with prova as (
  select h.competencia, h.contrato, max(h.prova_real) as prova_real
    from public.fat_hist h where h.origem = 'planilha' and h.prova_real > 0 group by h.competencia, h.contrato
), agg as (
  select v.competencia, v.contrato,
         max(v.empresa) as empresa,
         min(case when v.projeto_omie ilike 'const%' or v.projeto_omie ilike 'projeto 30%' then 1 when v.projeto_omie ilike 'valida%' then 2 when v.projeto_omie ilike 'vari%' then 3 when v.projeto_omie ilike 'pre%' then 4 when v.projeto_omie ilike 'cart%' then 5 else 6 end) as etapa_ord,
         count(*) filter (where v.cobra) as linhas_cobrando,
         coalesce(max(ag.valor), round(coalesce(sum(v.valor_final) filter (where v.cobra and sj.contrato is null), 0) + (select coalesce(sum(s.valor), 0) from public.fat_ajuste_servico s where s.competencia = v.competencia and s.contrato = v.contrato)
                                                 + case when count(*) filter (where v.cobra) > 0 then (select coalesce(sum(m.valor), 0) from public.fat_modelo_servicos(v.contrato, v.competencia) m) else 0 end, 2)) as valor_novo,
         round(coalesce(sum(v.valor_ant), 0), 2) as valor_anterior,
         round(coalesce(sum(v.valor_planilha), 0), 2) as valor_planilha,
         count(*) filter (where v.alteracao is not null) as qtd_alteradas,
         count(*) filter (where v.alteracao = 'faixa') as qtd_faixa,
         count(*) filter (where v.alteracao = 'valor') as qtd_valor,
         count(*) filter (where v.alteracao = 'novo') as qtd_novos,
         count(*) filter (where v.alteracao = 'removido') as qtd_removidos,
         count(*) filter (where v.pendente_manual and ag.contrato is null and sj.contrato is null) as pendentes_manuais,
         round(coalesce(sum(v.valor_calc) filter (where v.pendente_manual and ag.contrato is null and sj.contrato is null), 0), 2) as referencia_manual
    from public.vw_fat_linhas v
    left join public.fat_ajuste_contrato ag on ag.competencia = v.competencia and ag.contrato = v.contrato
    left join public.fat_ajuste_servico sj on sj.competencia = v.competencia and sj.contrato = v.contrato and sj.codigo_produto is not distinct from v.codigo_produto
   where v.contrato is not null and (v.cobra or v.alteracao is not null or exists (select 1 from public.anuais_contratos x where x.contrato = v.contrato and x.situacao = 'Ativo' and x.meses_faturamento is not null and not (extract(month from v.competencia)::int = any (x.meses_faturamento))))
   group by v.competencia, v.contrato
)
select a.competencia, a.contrato,
       coalesce(cl.nome_fantasia, cl.razao_social, a.empresa) as cliente, k.cnpj,
       a.linhas_cobrando, a.valor_novo, a.valor_anterior, k.valor_mensal as valor_omie, k.situacao as situacao_omie,
       a.valor_planilha, p.prova_real, pa.prova_real as prova_anterior,
       coalesce(k.valor_mensal, case when la.competencia is not null then nullif(a.valor_anterior, 0) end, pa.prova_real, nullif(a.valor_anterior, 0)) as valor_referencia,
       case when k.valor_mensal is not null then 'Omie' when la.competencia is not null and nullif(a.valor_anterior, 0) is not null then 'Cálculo do mês anterior no ProFin' when pa.prova_real is not null then 'Prova real do mês anterior' when a.valor_anterior > 0 then 'Soma das linhas do mês anterior' end as fonte_referencia,
       a.qtd_alteradas, a.qtd_faixa, a.qtd_valor, a.qtd_novos, a.qtd_removidos, a.pendentes_manuais, a.referencia_manual,
       round(a.valor_novo - coalesce(k.valor_mensal, case when la.competencia is not null then nullif(a.valor_anterior, 0) end, pa.prova_real, nullif(a.valor_anterior, 0), 0), 2) as diferenca_referencia,
       round(a.valor_novo - coalesce(p.prova_real, 0), 2) as diferenca_prova,
       case a.etapa_ord when 1 then 'Constantes' when 2 then 'Validação' when 3 then 'Variáveis' when 4 then 'Pré-notas' when 5 then 'Cartão de Crédito' else 'Sem projeto' end as etapa,
       (an.contrato is not null) as anual,
       (an.contrato is not null and extract(month from a.competencia)::int = any(an.meses_faturamento)) as anual_fatura_no_mes,
       (coalesce(ad.conferido, false) or (an.contrato is not null and an.meses_faturamento is not null and not (extract(month from a.competencia)::int = any (an.meses_faturamento)))) as conferido, (coalesce(ad.pre_nota_enviada, false) or (an.contrato is not null and an.meses_faturamento is not null and not (extract(month from a.competencia)::int = any (an.meses_faturamento)))) as pre_nota_enviada, (coalesce(ad.faturado, false) or (an.contrato is not null and an.meses_faturamento is not null and not (extract(month from a.competencia)::int = any (an.meses_faturamento)))) as faturado,
       ad.conferido_por, ad.conferido_em, ad.pre_nota_por, ad.pre_nota_em, ad.faturado_por, ad.faturado_em, ad.nota as andamento_nota,
       ag2.valor as ajuste_geral, ag2.motivo as ajuste_geral_motivo
  from agg a
  left join public.fat_ajuste_contrato ag2 on ag2.competencia = a.competencia and ag2.contrato = a.contrato
  left join (select distinct competencia from public.fat_linhas) la on la.competencia = (a.competencia - interval '1 month')::date
  left join public.fat_andamento ad on ad.competencia = a.competencia and ad.contrato = a.contrato
  left join public.anuais_contratos an on an.contrato = a.contrato and an.situacao = 'Ativo'
  left join public.contratos k on k.numero = a.contrato
  left join public.clientes cl on cl.cnpj = k.cnpj
  left join prova p  on p.competencia = a.competencia and p.contrato = a.contrato
  left join prova pa on pa.competencia = (a.competencia - interval '1 month')::date and pa.contrato = a.contrato;

-- ── contratos não renovados: justificativa ───────────────────────────────────
create table if not exists public.contrato_nao_renovado_justificativa (
  contrato text primary key references public.contratos (numero) on delete cascade,
  motivo   text not null,
  nota     text,
  por      uuid,
  por_nome text,
  em       timestamptz not null default now()
);
alter table public.contrato_nao_renovado_justificativa enable row level security;
drop policy if exists contrato_nao_renovado_justificativa_select on public.contrato_nao_renovado_justificativa;
create policy contrato_nao_renovado_justificativa_select on public.contrato_nao_renovado_justificativa for select to authenticated using ((select public.is_member()));
grant select on public.contrato_nao_renovado_justificativa to authenticated;

create or replace function public.contrato_nao_renovado_motivos() returns text[]
language sql immutable as $$
  select array['Cliente encerrou a operação', 'Insatisfação com o serviço', 'Preço ou concorrência', 'Inadimplência', 'Renovado em outro contrato', 'Em negociação', 'Falha de cadastro', 'Outro']
$$;

-- motivo nulo reabre a justificativa
create or replace function public.contrato_nao_renovado_justificar(p_contrato text, p_motivo text, p_nota text default null) returns void
language plpgsql security definer set search_path = public as $$
declare v_nome text; v_motivo text := nullif(trim(coalesce(p_motivo, '')), ''); v_nota text := nullif(trim(coalesce(p_nota, '')), '');
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para justificar contratos não renovados.' using errcode = '42501'; end if;
  if not exists (select 1 from public.contratos where numero = p_contrato) then raise exception 'Contrato % não encontrado.', p_contrato; end if;
  if v_motivo is null then delete from public.contrato_nao_renovado_justificativa where contrato = p_contrato; return; end if;
  if not (v_motivo = any (public.contrato_nao_renovado_motivos())) then raise exception 'Motivo inválido: escolha um da lista.'; end if;
  if v_motivo = 'Outro' and coalesce(length(v_nota), 0) < 5 then raise exception 'Descreva o motivo (mín. 5 caracteres) quando escolher “Outro”.'; end if;
  select coalesce(nome, email) into v_nome from public.profiles where id = auth.uid();
  insert into public.contrato_nao_renovado_justificativa (contrato, motivo, nota, por, por_nome, em) values (p_contrato, v_motivo, v_nota, auth.uid(), v_nome, now())
  on conflict (contrato) do update set motivo = excluded.motivo, nota = excluded.nota, por = excluded.por, por_nome = excluded.por_nome, em = now();
end $$;

-- contratos não renovados (mesma base da perda de ganho da Renovação) com a justificativa, se houver; os sem justificativa primeiro
create or replace function public.fn_nao_renovados() returns table (
  numero text, cnpj text, cliente text, situacao text, vigencia_final date, valor_mensal numeric, ganho_perdido numeric, motivo text, nota text, por_nome text, em timestamptz)
language sql stable as $$
  select v.numero_contrato, v.cnpj, v.cliente, v.situacao_contrato, v.vigencia_final, v.valor_mensal, v.ganho_perdido, j.motivo, j.nota, j.por_nome, j.em
    from public.vw_renovacao_perda_ganho v left join public.contrato_nao_renovado_justificativa j on j.contrato = v.numero_contrato
   order by (j.contrato is not null), v.valor_mensal desc, v.numero_contrato
$$;

grant execute on function public.contrato_nao_renovado_motivos(), public.contrato_nao_renovado_justificar(text, text, text), public.fn_nao_renovados() to authenticated;

notify pgrst, 'reload schema';
select public.registrar_versao(161, 'etapa_cartao_e_nao_renovados_justificados');
