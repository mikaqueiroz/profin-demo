-- ProFin — atualização 0187 (contrato novo: tem implantação no mês? só a implantação ou também serviços?). Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0187 — Contrato novo: tem implantação a faturar no mês? E o que mais se fatura junto?
-- No mês em que um contrato novo é faturado a primeira vez, a implantação (cobrança única, por OS) pode vir sozinha ou junto com a mensalidade. contrato_implantacao_do_mes registra a resposta e ajusta o cálculo:
--   tem = não            → só guarda a resposta (a pergunta deixa de aparecer para o contrato neste mês);
--   tem = sim            → registra a implantação do contrato (valor e mês de faturamento) e, conforme o modo:
--     'so_implantacao'     só a implantação: a mensalidade (serviços e kits) começa no mês seguinte (início da cobrança do contrato e dos serviços que começavam antes);
--     'todos'              implantação e todos os serviços do contrato no mês (início da cobrança, se estivesse adiante, passa para o mês);
--     'alguns'             implantação e só os serviços escolhidos no mês; os demais começam no mês seguinte.
-- A resposta fica em contrato_implantacao_pergunta (quem e quando). Depois, recalcule o mês. Pode ser rodado de novo sem erro.

create table if not exists public.contrato_implantacao_pergunta (
  contrato     text not null references public.contratos (numero) on delete cascade,
  competencia  date not null check (competencia = date_trunc('month', competencia)::date),
  tem          boolean not null,
  modo         text check (modo is null or modo in ('so_implantacao', 'todos', 'alguns')),
  servicos     text[],
  valor        numeric,
  por          uuid default auth.uid(),
  em           timestamptz not null default now(),
  primary key (contrato, competencia)
);
alter table public.contrato_implantacao_pergunta enable row level security;
drop policy if exists contrato_implantacao_pergunta_select on public.contrato_implantacao_pergunta;
create policy contrato_implantacao_pergunta_select on public.contrato_implantacao_pergunta for select to authenticated using ((select public.is_member()));
grant select on public.contrato_implantacao_pergunta to authenticated;

create or replace function public.contrato_implantacao_do_mes(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_ctr text := nullif(trim(coalesce(p ->> 'contrato', '')), '');
  v_mes date := date_trunc('month', coalesce(nullif(p ->> 'competencia', '')::date, public.hoje()))::date;
  v_fim date := (date_trunc('month', coalesce(nullif(p ->> 'competencia', '')::date, public.hoje())) + interval '1 month')::date - 1;
  v_prox date := (date_trunc('month', coalesce(nullif(p ->> 'competencia', '')::date, public.hoje())) + interval '1 month')::date;
  v_tem boolean := coalesce((p ->> 'tem')::boolean, false);
  v_valor numeric := nullif(p ->> 'valor', '')::numeric;
  v_modo text := nullif(trim(coalesce(p ->> 'modo', '')), '');
  v_srv text[] := coalesce(array(select upper(x) from jsonb_array_elements_text(coalesce(p -> 'servicos', '[]'::jsonb)) x), '{}');
  v_adiados int := 0; v_n int; k public.contratos;
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para registrar a implantação do mês.' using errcode = '42501'; end if;
  select * into k from public.contratos where numero = v_ctr;
  if not found then raise exception 'Contrato % não encontrado.', v_ctr; end if;

  if not v_tem then
    insert into public.contrato_implantacao_pergunta (contrato, competencia, tem) values (v_ctr, v_mes, false)
    on conflict (contrato, competencia) do update set tem = false, modo = null, servicos = null, valor = null, por = auth.uid(), em = now();
    return jsonb_build_object('implantacao', false);
  end if;

  if coalesce(v_valor, 0) <= 0 then raise exception 'Informe o valor da implantação.'; end if;
  if v_modo is null or v_modo not in ('so_implantacao', 'todos', 'alguns') then raise exception 'Informe se será faturada só a implantação, ou também os serviços.'; end if;
  if v_modo = 'alguns' and cardinality(v_srv) = 0 then raise exception 'Escolha os serviços que serão faturados junto com a implantação.'; end if;
  if exists (select 1 from public.contrato_implantacoes i where i.contrato = v_ctr and i.origem = 'contrato' and i.situacao <> 'a_faturar') then
    raise exception 'A implantação do início deste contrato já foi faturada ou cancelada. Registre uma nova implantação em Aditivos.';
  end if;

  -- implantação do contrato (cobrança única no mês)
  update public.contratos set implantacao_valor = v_valor, implantacao_faturar_em = v_mes where numero = v_ctr;
  perform public._contrato_implantacao_sync(v_ctr);

  if v_modo = 'so_implantacao' then
    -- a mensalidade só começa no mês seguinte
    update public.contratos set cobranca_inicio = v_prox where numero = v_ctr and (cobranca_inicio is null or cobranca_inicio <= v_fim);
    update public.contrato_servicos set inicio_cobranca = v_prox where contrato = v_ctr and inicio_cobranca is not null and inicio_cobranca <= v_fim;
    update public.fat_itens set inicio_cobranca = v_prox, editado_em = now(), editado_por = auth.uid() where contrato = v_ctr and inicio_cobranca is not null and inicio_cobranca <= v_fim and status in ('ATIVO', 'SUSPENSO');
    select count(distinct codigo_produto)::int into v_adiados from (select codigo_produto from public.contrato_servicos where contrato = v_ctr union select codigo_produto from public.fat_itens where contrato = v_ctr and status in ('ATIVO', 'SUSPENSO') and codigo_produto is not null) s;
  else
    -- implantação junto com serviços: o início da cobrança que estivesse adiante passa para este mês
    update public.contratos set cobranca_inicio = v_mes where numero = v_ctr and cobranca_inicio > v_fim;
    if v_modo = 'todos' then
      update public.contrato_servicos set inicio_cobranca = v_mes where contrato = v_ctr and inicio_cobranca > v_fim;
      update public.fat_itens set inicio_cobranca = v_mes, editado_em = now(), editado_por = auth.uid() where contrato = v_ctr and inicio_cobranca > v_fim and status in ('ATIVO', 'SUSPENSO');
    else
      -- escolhidos cobram neste mês; os demais começam no mês seguinte
      update public.contrato_servicos set inicio_cobranca = case when upper(codigo_produto) = any (v_srv) then (case when inicio_cobranca > v_fim then v_mes else inicio_cobranca end) else v_prox end where contrato = v_ctr;
      get diagnostics v_n = row_count;
      update public.fat_itens set inicio_cobranca = case when upper(codigo_produto) = any (v_srv) then (case when inicio_cobranca > v_fim then v_mes else inicio_cobranca end) else v_prox end, editado_em = now(), editado_por = auth.uid()
       where contrato = v_ctr and status in ('ATIVO', 'SUSPENSO') and codigo_produto is not null and (upper(codigo_produto) = any (v_srv) and inicio_cobranca > v_fim or not (upper(codigo_produto) = any (v_srv)));
      select count(distinct codigo_produto)::int into v_adiados from (select codigo_produto from public.contrato_servicos where contrato = v_ctr union select codigo_produto from public.fat_itens where contrato = v_ctr and status in ('ATIVO', 'SUSPENSO') and codigo_produto is not null) s
       where not (upper(s.codigo_produto) = any (v_srv));
    end if;
  end if;

  insert into public.contrato_implantacao_pergunta (contrato, competencia, tem, modo, servicos, valor) values (v_ctr, v_mes, true, v_modo, case when v_modo = 'alguns' then v_srv end, v_valor)
  on conflict (contrato, competencia) do update set tem = true, modo = excluded.modo, servicos = excluded.servicos, valor = excluded.valor, por = auth.uid(), em = now();
  return jsonb_build_object('implantacao', true, 'modo', v_modo, 'valor', v_valor, 'servicos_que_comecam_no_mes_seguinte', v_adiados);
end $$;

grant execute on function public.contrato_implantacao_do_mes(jsonb) to authenticated;
notify pgrst, 'reload schema';
select public.registrar_versao(187, 'implantacao_do_mes_contrato_novo');
