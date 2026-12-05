-- ProFin — atualização 0143 (Preencher o cadastro das empresas com a exportação Clientes e Fornecedores do Omie). Para bancos que JÁ rodaram 0142. Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0143 — Preencher o cadastro das empresas com a exportação “Clientes e Fornecedores” do Omie.
--   clientes_omie_importar(linhas, sobrescrever, aplicar): para cada linha (CNPJ + campos já normalizados pelo front) acha a empresa PELO CNPJ e preenche o que está vazio
--   (com “sobrescrever” troca também o que já tem valor). A razão social só é trocada quando a do ProFin está vazia ou igual ao nome fantasia (o ProFin copiava o nome fantasia).
--   Empresa que não existe no ProFin não é criada. Campo que o banco recusa (estado inválido, e-mail, tamanho acima do Omie…) fica de fora e é listado; o resto da empresa é gravado.
--   Com aplicar = falso só simula (nada é gravado) e devolve os mesmos números.
-- Pode ser rodado de novo sem erro.

-- tenta gravar e devolve o erro (nulo = ok); em simulação desfaz o que gravou
create or replace function public._cliente_tentar(p_cnpj text, p jsonb, p_aplicar boolean) returns text
language plpgsql security definer set search_path = public as $$
begin
  perform public.cliente_salvar(p_cnpj, p);
  if not p_aplicar then raise exception '__previa__'; end if;
  return null;
exception when others then
  if sqlerrm = '__previa__' then return null; end if;
  return sqlerrm;
end $$;

create or replace function public.clientes_omie_importar(p_linhas jsonb, p_sobrescrever boolean default false, p_aplicar boolean default false) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  r record; c public.clientes; k text; val jsonb; cur jsonb; v_set jsonb; e text; e2 text;
  n_lin int := 0; n_enc int := 0; n_sem int := 0; n_atu int := 0; n_campos int := 0; n_sem_mudanca int := 0;
  j_campos jsonb := '{}'::jsonb; j_inv jsonb := '[]'::jsonb; j_sem jsonb := '[]'::jsonb;
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para importar o cadastro das empresas.' using errcode = '42501'; end if;
  if p_linhas is null or jsonb_typeof(p_linhas) <> 'array' or jsonb_array_length(p_linhas) = 0 then raise exception 'O arquivo está vazio.'; end if;
  for r in select regexp_replace(coalesce(x.cnpj, ''), '\D', '', 'g') as cnpj, coalesce(x.campos, '{}'::jsonb) as campos from jsonb_to_recordset(p_linhas) as x(cnpj text, campos jsonb) loop
    n_lin := n_lin + 1;
    select * into c from public.clientes where cnpj = r.cnpj;
    if not found then n_sem := n_sem + 1; if jsonb_array_length(j_sem) < 50 then j_sem := j_sem || to_jsonb(r.cnpj); end if; continue; end if;
    n_enc := n_enc + 1;
    v_set := '{}'::jsonb;
    for k, val in select x.key, x.value from jsonb_each(r.campos) x loop
      if val is null or val = 'null'::jsonb or val = '""'::jsonb then continue; end if;
      cur := to_jsonb(c) -> k;
      if k = 'razao_social' then
        if (p_sobrescrever or coalesce(c.razao_social, '') = '' or c.razao_social = coalesce(c.nome_fantasia, '')) and cur is distinct from val then v_set := v_set || jsonb_build_object(k, val); end if;
      elsif (p_sobrescrever or cur is null or cur = 'null'::jsonb or cur = '""'::jsonb) and cur is distinct from val then
        v_set := v_set || jsonb_build_object(k, val);
      end if;
    end loop;
    if v_set = '{}'::jsonb then n_sem_mudanca := n_sem_mudanca + 1; continue; end if;
    n_atu := n_atu + 1;
    e := public._cliente_tentar(c.cnpj, v_set, p_aplicar);
    if e is null then
      for k in select jsonb_object_keys(v_set) loop n_campos := n_campos + 1; j_campos := jsonb_set(j_campos, array[k], to_jsonb(coalesce((j_campos ->> k)::int, 0) + 1)); end loop;
    else
      -- o banco recusou algum campo: tenta um a um e lista o que ficou de fora
      for k, val in select x.key, x.value from jsonb_each(v_set) x loop
        e2 := public._cliente_tentar(c.cnpj, jsonb_build_object(k, val), p_aplicar);
        if e2 is null then n_campos := n_campos + 1; j_campos := jsonb_set(j_campos, array[k], to_jsonb(coalesce((j_campos ->> k)::int, 0) + 1));
        else j_inv := j_inv || jsonb_build_object('cnpj', c.cnpj, 'empresa', coalesce(c.nome_fantasia, c.razao_social), 'campo', k, 'valor', val, 'motivo', e2); end if;
      end loop;
    end if;
  end loop;
  return jsonb_build_object('aplicado', coalesce(p_aplicar, false), 'linhas', n_lin, 'empresas_encontradas', n_enc, 'sem_cadastro_no_profin', n_sem, 'exemplos_sem_cadastro', j_sem,
    'empresas_a_atualizar', n_atu, 'ja_preenchidas', n_sem_mudanca, 'campos_preenchidos', n_campos, 'por_campo', j_campos, 'recusados', j_inv);
end $$;

grant execute on function public._cliente_tentar(text, jsonb, boolean), public.clientes_omie_importar(jsonb, boolean, boolean) to authenticated;

notify pgrst, 'reload schema';
select public.registrar_versao(143, 'empresas_importar_cadastro_omie');
