-- ProFin — atualização 0044 (título excluído no Omie sai da cobrança). Para bancos que JÁ rodaram 0043. Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0044 — Título excluído no Omie sai da cobrança.
-- A importação do Contas a Receber só inclui e atualiza títulos: o que foi EXCLUÍDO no Omie deixava de vir no arquivo, mas continuava
-- “Atrasado” aqui (caso do Cliente Consumidor, que seguia na régua). Agora, depois de cada importação do Contas a Receber, o sistema compara:
-- título em aberto que NÃO veio no arquivo, com vencimento dentro do período coberto pelo arquivo e de uma situação que o arquivo traz
-- (a vencer, atrasado ou recebido parcialmente), passa para a situação “Excluído no Omie” e deixa de contar em cobrança, score, PDD e fechamento.
-- Se o título voltar em uma importação futura, a situação do Omie volta a valer.
-- Trava de segurança: se mais de 15% dos títulos em aberto do período sumirem (provável filtro errado no relatório), nada é alterado e a tela avisa.
-- Pode ser rodado de novo sem erro.

create or replace function public.reconciliar_titulos_omie(p_ids text[], p_forcar boolean default false)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_min     date;
  v_max     date;
  v_classes text[];
  v_abertos int;
  v_cand    int;
  v_marc    int;
  v_amostra jsonb;
begin
  if not public.has_role('admin', 'analista') then
    raise exception 'Sem permissão para reconciliar os títulos com o Omie.' using errcode = '42501';
  end if;
  if p_ids is null or coalesce(array_length(p_ids, 1), 0) < 20 then
    return jsonb_build_object('aplicado', false, 'motivo', 'arquivo pequeno demais para comparar', 'candidatos', 0, 'marcados', 0);
  end if;

  create temporary table if not exists _rec_ids (id text primary key) on commit drop;
  truncate _rec_ids;
  insert into _rec_ids select distinct u from unnest(p_ids) u;

  with arq as (
    select t.vencimento,
           case when lower(trim(t.situacao)) like 'a vencer%' or lower(trim(t.situacao)) like 'vence hoje%' then 'a_vencer'
                when lower(trim(t.situacao)) like 'atrasad%' then 'atrasado'
                when lower(trim(t.situacao)) like 'recebido parcialmente%' then 'parcial' end as classe
      from public.titulos t join _rec_ids r on r.id = t.id_omie)
  select min(vencimento), max(vencimento), array_agg(distinct classe) filter (where classe is not null) into v_min, v_max, v_classes from arq;

  if v_min is null or v_classes is null then
    return jsonb_build_object('aplicado', false, 'motivo', 'o arquivo não traz títulos em aberto', 'candidatos', 0, 'marcados', 0);
  end if;

  create temporary table if not exists _rec_cand (id_omie text primary key, cnpj text, nota_fiscal text, vencimento date, valor numeric) on commit drop;
  truncate _rec_cand;
  insert into _rec_cand
  select t.id_omie, t.cnpj, t.nota_fiscal, t.vencimento, t.valor_a_receber
    from public.titulos t
   where t.vencimento between v_min and v_max
     and not exists (select 1 from _rec_ids r where r.id = t.id_omie)
     and (case when lower(trim(t.situacao)) like 'a vencer%' or lower(trim(t.situacao)) like 'vence hoje%' then 'a_vencer'
               when lower(trim(t.situacao)) like 'atrasad%' then 'atrasado'
               when lower(trim(t.situacao)) like 'recebido parcialmente%' then 'parcial' end) = any (v_classes);
  select count(*) into v_cand from _rec_cand;

  select count(*) into v_abertos from public.titulos t
   where t.vencimento between v_min and v_max
     and (lower(trim(t.situacao)) like 'a vencer%' or lower(trim(t.situacao)) like 'vence hoje%' or lower(trim(t.situacao)) like 'atrasad%' or lower(trim(t.situacao)) like 'recebido parcialmente%');

  select coalesce(jsonb_agg(jsonb_build_object('cnpj', cnpj, 'nota', nota_fiscal, 'vencimento', vencimento, 'valor', valor) order by valor desc), '[]'::jsonb)
    into v_amostra from (select * from _rec_cand order by valor desc nulls last limit 8) q;

  if v_cand = 0 then
    return jsonb_build_object('aplicado', true, 'marcados', 0, 'candidatos', 0, 'abertos_no_periodo', v_abertos, 'amostra', '[]'::jsonb);
  end if;
  if not p_forcar and v_cand > greatest(20, round(0.15 * v_abertos)) then
    return jsonb_build_object('aplicado', false, 'motivo', 'muitos títulos em aberto não vieram no arquivo: confira o filtro do relatório do Omie',
                              'candidatos', v_cand, 'marcados', 0, 'abertos_no_periodo', v_abertos, 'amostra', v_amostra);
  end if;

  update public.titulos t set situacao = 'Excluído no Omie'
    from _rec_cand c where c.id_omie = t.id_omie;
  get diagnostics v_marc = row_count;
  return jsonb_build_object('aplicado', true, 'marcados', v_marc, 'candidatos', v_cand, 'abertos_no_periodo', v_abertos, 'amostra', v_amostra);
end $$;

revoke all on all tables    in schema public from anon;
revoke all on all functions in schema public from anon;
revoke all on all functions in schema public from public;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage, select on all sequences in schema public to authenticated;
grant execute on all functions in schema public to authenticated;
revoke execute on function public._renovacao_set_etapa(text, date, text, boolean, text) from authenticated;

notify pgrst, 'reload schema';
