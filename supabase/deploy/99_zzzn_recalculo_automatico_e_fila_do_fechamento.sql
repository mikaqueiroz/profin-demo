-- ProFin — atualização 0192 (recálculo automático depois de mudança na regra de cálculo + fila do que impede de fechar o mês). Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0192 — Recálculo automático depois de mudança na regra de cálculo + fila do que impede de fechar o mês.
--
-- 1) Recálculo automático. Quando uma migração muda a regra do cálculo, o mês em andamento ficava com os valores da regra antiga até alguém lembrar de clicar em Calcular
--    (foi a causa de várias divergências entre a tela e o SQL). Agora a migração chama fat_marcar_recalculo('motivo'), que deixa um aviso em fat_recalculo_pendente;
--    ao abrir o Cálculo de faturamento, quem é admin/analista dispara fat_recalculo_aplicar(), que recalcula o mês em andamento (se tem consolidado e não está fechado) e limpa os avisos.
--    O lint das migrations passa a exigir essa chamada em migração que redefine a regra do cálculo (a partir da 0193).
-- 2) fn_fat_fila_fechamento(competência): contagens do que ainda impede de fechar o mês e não aparecia no passo a passo
--    (movimentações do contrato a revisar, serviço do contrato sem itens nas unidades, recálculo pendente).
-- Pode ser rodado de novo sem erro.

create table if not exists public.fat_recalculo_pendente (
  id        bigserial primary key,
  motivo    text not null,
  criado_em timestamptz not null default now()
);
alter table public.fat_recalculo_pendente enable row level security;
drop policy if exists fat_recalculo_pendente_select on public.fat_recalculo_pendente;
create policy fat_recalculo_pendente_select on public.fat_recalculo_pendente for select to authenticated using ((select public.is_member()));
grant select on public.fat_recalculo_pendente to authenticated;

-- interna: chamada pelas migrações (sem usuário logado), por isso sem checagem de perfil
create or replace function public.fat_marcar_recalculo(p_motivo text) returns void
language sql security definer set search_path = public as $$
  insert into public.fat_recalculo_pendente (motivo) values (coalesce(nullif(trim(p_motivo), ''), 'mudança na regra de cálculo'))
$$;

create or replace function public.fat_recalculo_aplicar() returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_max bigint; v_n int; v_comp date; r jsonb;
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para recalcular o faturamento.' using errcode = '42501'; end if;
  select max(id), count(*)::int into v_max, v_n from public.fat_recalculo_pendente;
  if v_max is null then return jsonb_build_object('pendente', 0, 'calculado', false); end if;
  v_comp := public._fat_competencia_em_andamento();
  if exists (select 1 from public.fat_uso u where u.competencia = v_comp)
     and not exists (select 1 from public.fat_conferencia c where c.competencia = v_comp and c.concluida_em is not null) then
    r := public.fat_calcular_medido(v_comp);
    r := jsonb_build_object('competencia', v_comp, 'calculado', true, 'linhas', r -> 'linhas', 'duracao_ms', r -> 'duracao_ms');
  else
    r := jsonb_build_object('competencia', v_comp, 'calculado', false);
  end if;
  delete from public.fat_recalculo_pendente where id <= v_max;
  return r || jsonb_build_object('pendente', v_n);
end $$;

create or replace function public.fn_fat_fila_fechamento(p_competencia date) returns table (chave text, qtd int, detalhe text)
language sql stable as $$
  with comp as (select date_trunc('month', p_competencia)::date as c)
  select 'movimentacao'::text, count(distinct m.contrato)::int, 'contrato(s) com movimentação (unidade ou serviço mudou) ainda não revisada'::text
    from public.vw_contrato_movimentacoes_pendentes m
  union all
  select 'semitens', count(distinct t.contrato)::int, 'contrato(s) com serviço cadastrado que ainda não tem itens nas unidades vinculadas'
    from public.contrato_servicos t
   where t.codigo_produto <> 'IMPLANTACAO'
     and exists (select 1 from public.fat_linhas l where l.competencia = (select c from comp) and l.contrato = t.contrato)
     and exists (select 1 from public.fat_itens i where i.contrato = t.contrato and i.cod_unidade is not null and i.status in ('ATIVO', 'SUSPENSO') and not i.kit_contrato)
     and not exists (select 1 from public.fat_itens i where i.contrato = t.contrato and i.codigo_produto = t.codigo_produto and i.status in ('ATIVO', 'SUSPENSO'))
  union all
  select 'recalculo', count(*)::int, coalesce(string_agg(distinct r.motivo, ' · '), 'nenhum')
    from public.fat_recalculo_pendente r
$$;

revoke all on function public.fat_marcar_recalculo(text) from public, anon, authenticated;
grant execute on function public.fat_recalculo_aplicar(), public.fn_fat_fila_fechamento(date) to authenticated;
notify pgrst, 'reload schema';

-- esta migração, junto com a 0190 e a 0191, muda a regra do cálculo: recalcula o mês em andamento na próxima abertura do Cálculo de faturamento
select public.fat_marcar_recalculo('regras de indicações FICI/CNH (0190) e serviços ativados (0191)');
select public.registrar_versao(192, 'recalculo_automatico_e_fila_do_fechamento');
