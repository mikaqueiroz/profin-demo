-- ProFin — atualização 0139 (Enviar notas protestadas à assessoria de cobrança, pela aba Notas fiscais). Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0139 — Enviar notas protestadas à assessoria de cobrança (aba Notas fiscais).
--   A marca "enviado à assessoria" continua UMA só: cartorio.enviado_assessoria. Notas fiscais, Cartório, Pipeline, Assessoria,
--   score e honorários (10%) leem a mesma coluna; enviar por aqui ou marcar no registro do cartório dá no mesmo, sem digitar duas vezes.
--   • enviar_assessoria(p_notas): marca as notas que estão em cartório, JÁ PROTESTADAS (protestado; sustado não vale), com saldo em aberto,
--     fora de recuperação judicial e ainda não enviadas. As demais não mudam e voltam contadas por motivo.
-- Pode ser rodado de novo sem erro.

create or replace function public.enviar_assessoria(p_notas text[]) returns jsonb
language plpgsql set search_path = public as $$
declare r jsonb;
begin
  if auth.uid() is not null and not public.has_role('admin', 'analista') then
    raise exception 'Sem permissão para enviar à assessoria.' using errcode = '42501';
  end if;

  with alvo as (
    select distinct n as nota_fiscal from unnest(coalesce(p_notas, '{}'::text[])) n where n is not null
  ), cls as (
    select a.nota_fiscal,
           case when ct.nota_fiscal is null                                    then 'sem_cartorio'
                when coalesce(ct.enviado_assessoria, false)                    then 'ja_enviadas'
                when coalesce(t.rj, false)                                     then 'recuperacao_judicial'
                when ct.protestado_sustado is distinct from 'protestado'       then 'nao_protestadas'
                when not coalesce(t.aberto, false)                             then 'sem_saldo'
                else 'enviar' end as cls
      from alvo a
      left join public.cartorio ct on ct.nota_fiscal = a.nota_fiscal
      left join lateral (select bool_or(v.recuperacao_judicial) as rj, bool_or(v.em_aberto) as aberto
                            from public.vw_titulos v where v.nota_fiscal = a.nota_fiscal) t on true
  ), up as (
    update public.cartorio ct set enviado_assessoria = true
      from cls where cls.cls = 'enviar' and ct.nota_fiscal = cls.nota_fiscal
    returning ct.nota_fiscal
  )
  select jsonb_build_object(
           'enviadas',             (select count(*) from up),
           'sem_cartorio',         count(*) filter (where cls = 'sem_cartorio'),
           'nao_protestadas',      count(*) filter (where cls = 'nao_protestadas'),
           'ja_enviadas',          count(*) filter (where cls = 'ja_enviadas'),
           'recuperacao_judicial', count(*) filter (where cls = 'recuperacao_judicial'),
           'sem_saldo',            count(*) filter (where cls = 'sem_saldo'))
    into r from cls;
  return r;
end $$;

grant execute on function public.enviar_assessoria(text[]) to authenticated;

notify pgrst, 'reload schema';
select public.registrar_versao(139, 'enviar_assessoria');
