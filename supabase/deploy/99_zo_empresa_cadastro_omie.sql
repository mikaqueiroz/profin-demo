-- ProFin — atualização 0142 (Cadastro da empresa no layout de clientes do Omie). Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0142 — Cadastro da empresa no layout do Omie (modelo Omie_Clientes_Fornecedores v1.5.17).
-- Até aqui o ProFin guardava só CNPJ, razão social e nome fantasia da empresa. O modelo de clientes do Omie (61 colunas) pede endereço, contatos, e-mails, telefones, inscrições e dados fiscais;
-- para a importação no Omie (e a integração futura) coincidir com o sistema, esses dados passam a ficar na empresa:
--   • clientes ganha os campos do modelo (endereço, telefones, e-mails, inscrições, atividade, CNAE, Simples, contribuinte, tags, observações, padrões de venda, limite, bloqueio, Pix);
--     dados bancários e endereço de entrega ficam em jsonb (grupos raramente usados), com as chaves do modelo;
--   • cliente_salvar(cnpj, campos): grava só os campos enviados, normaliza (estado em maiúsculas, CEP só dígitos) e valida (UF, e-mails, CNAE, tamanhos máximos do Omie);
--   • fn_empresas_omie_pendencias(): o que falta (obrigatório para o Omie) e o que passa do tamanho máximo, por empresa.
-- Pode ser rodado de novo sem erro.

alter table public.clientes
  add column if not exists contato text, add column if not exists endereco text, add column if not exists numero text, add column if not exists bairro text, add column if not exists complemento text,
  add column if not exists estado text, add column if not exists cidade text, add column if not exists pais text, add column if not exists cep text,
  add column if not exists ddd_telefone text, add column if not exists telefone text, add column if not exists ddd_telefone2 text, add column if not exists telefone2 text, add column if not exists ddd_fax text, add column if not exists fax text,
  add column if not exists email text, add column if not exists website text,
  add column if not exists inscricao_estadual text, add column if not exists inscricao_municipal text, add column if not exists inscricao_suframa text,
  add column if not exists tipo_atividade text, add column if not exists cnae text,
  add column if not exists optante_simples boolean, add column if not exists produtor_rural boolean, add column if not exists contribuinte boolean,
  add column if not exists tags text, add column if not exists observacao text, add column if not exists observacoes_detalhadas text,
  add column if not exists parcelas_padrao int, add column if not exists vendedor_padrao text, add column if not exists email_nfe_boleto text, add column if not exists gerar_boleto boolean,
  add column if not exists limite_credito numeric(18, 2), add column if not exists bloquear_faturamento boolean, add column if not exists transportadora text, add column if not exists chave_pix text,
  add column if not exists dados_bancarios jsonb, add column if not exists endereco_entrega jsonb;

alter table public.clientes drop constraint if exists clientes_estado_check;
alter table public.clientes add constraint clientes_estado_check check (estado is null or estado ~ '^(AC|AL|AM|AP|BA|CE|DF|ES|GO|MA|MG|MS|MT|PA|PB|PE|PI|PR|RJ|RN|RO|RR|RS|SC|SE|SP|TO)$');
alter table public.clientes drop constraint if exists clientes_cep_check;
alter table public.clientes add constraint clientes_cep_check check (cep is null or cep ~ '^\d{8}$');
alter table public.clientes drop constraint if exists clientes_tipo_atividade_check;
alter table public.clientes add constraint clientes_tipo_atividade_check check (tipo_atividade is null or tipo_atividade ~ '^[0-9]$');
alter table public.clientes drop constraint if exists clientes_cnae_check;
alter table public.clientes add constraint clientes_cnae_check check (cnae is null or cnae ~ '^\d{7}$');
alter table public.clientes drop constraint if exists clientes_parcelas_check;
alter table public.clientes add constraint clientes_parcelas_check check (parcelas_padrao is null or parcelas_padrao between 1 and 120);

-- grava só os campos enviados (nulo ou vazio apaga); o CNPJ não muda aqui
create or replace function public.cliente_salvar(p_cnpj text, p jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_cnpj text := regexp_replace(coalesce(p_cnpj, ''), '\D', '', 'g'); k text; v text; e text;
  v_q jsonb := coalesce(p, '{}'::jsonb);
  v_campos text[] := array['razao_social', 'nome_fantasia', 'contato', 'endereco', 'numero', 'bairro', 'complemento', 'estado', 'cidade', 'pais', 'cep', 'ddd_telefone', 'telefone', 'ddd_telefone2', 'telefone2', 'ddd_fax', 'fax',
    'email', 'website', 'inscricao_estadual', 'inscricao_municipal', 'inscricao_suframa', 'tipo_atividade', 'cnae', 'optante_simples', 'produtor_rural', 'contribuinte', 'tags', 'observacao', 'observacoes_detalhadas',
    'parcelas_padrao', 'vendedor_padrao', 'email_nfe_boleto', 'gerar_boleto', 'limite_credito', 'bloquear_faturamento', 'transportadora', 'chave_pix', 'dados_bancarios', 'endereco_entrega'];
  v_max jsonb := '{"razao_social":60,"nome_fantasia":100,"contato":100,"endereco":60,"numero":10,"bairro":60,"complemento":60,"cidade":40,"pais":30,"ddd_telefone":5,"telefone":15,"ddd_telefone2":5,"telefone2":15,"ddd_fax":5,"fax":15,"email":500,"website":100,"inscricao_estadual":20,"inscricao_municipal":20,"inscricao_suframa":20,"vendedor_padrao":70,"email_nfe_boleto":200,"tags":200,"transportadora":100,"chave_pix":60}'::jsonb;
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para alterar o cadastro da empresa.' using errcode = '42501'; end if;
  if not exists (select 1 from public.clientes where cnpj = v_cnpj) then raise exception 'Empresa % não encontrada.', p_cnpj; end if;
  -- normalização
  if v_q ? 'estado' then v_q := jsonb_set(v_q, '{estado}', to_jsonb(nullif(upper(trim(coalesce(v_q ->> 'estado', ''))), ''))); end if;
  if v_q ? 'cep' then v_q := jsonb_set(v_q, '{cep}', to_jsonb(nullif(regexp_replace(coalesce(v_q ->> 'cep', ''), '\D', '', 'g'), ''))); end if;
  if v_q ? 'cnae' then v_q := jsonb_set(v_q, '{cnae}', to_jsonb(nullif(regexp_replace(coalesce(v_q ->> 'cnae', ''), '\D', '', 'g'), ''))); end if;
  foreach k in array array['ddd_telefone', 'ddd_telefone2', 'ddd_fax'] loop
    if v_q ? k then v_q := jsonb_set(v_q, array[k], to_jsonb(nullif(regexp_replace(coalesce(v_q ->> k, ''), '\D', '', 'g'), ''))); end if;
  end loop;
  -- validação
  if v_q ? 'razao_social' and nullif(trim(coalesce(v_q ->> 'razao_social', '')), '') is null then raise exception 'Informe a razão social.'; end if;
  if v_q ? 'estado' and v_q ->> 'estado' is not null and v_q ->> 'estado' !~ '^(AC|AL|AM|AP|BA|CE|DF|ES|GO|MA|MG|MS|MT|PA|PB|PE|PI|PR|RJ|RN|RO|RR|RS|SC|SE|SP|TO)$' then raise exception 'Estado inválido: use a sigla com 2 letras (ex.: SC).'; end if;
  if v_q ? 'cep' and v_q ->> 'cep' is not null and v_q ->> 'cep' !~ '^\d{8}$' then raise exception 'CEP inválido: informe os 8 dígitos.'; end if;
  if v_q ? 'cnae' and v_q ->> 'cnae' is not null and v_q ->> 'cnae' !~ '^\d{7}$' then raise exception 'CNAE inválido: informe os 7 dígitos.'; end if;
  if v_q ? 'tipo_atividade' and nullif(v_q ->> 'tipo_atividade', '') is not null and v_q ->> 'tipo_atividade' !~ '^[0-9]$' then raise exception 'Tipo de atividade inválido (0 a 9).'; end if;
  foreach k in array array['email', 'email_nfe_boleto'] loop
    if v_q ? k and nullif(trim(coalesce(v_q ->> k, '')), '') is not null then
      foreach e in array string_to_array(v_q ->> k, ';') loop
        if trim(e) <> '' and trim(e) !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'E-mail inválido em %: “%”.', k, trim(e); end if;
      end loop;
    end if;
  end loop;
  for k, v in select x.key, x.value from jsonb_each_text(v_max) x loop
    if v_q ? k and length(coalesce(v_q ->> k, '')) > v::int then raise exception 'O campo % passa do tamanho máximo do Omie (% caracteres).', k, v; end if;
  end loop;
  -- grava
  foreach k in array v_campos loop
    if v_q ? k then
      execute format('update public.clientes set %I = (jsonb_populate_record(null::public.clientes, %L::jsonb)).%I where cnpj = %L', k,
        jsonb_build_object(k, case when jsonb_typeof(v_q -> k) = 'string' then to_jsonb(nullif(trim(v_q ->> k), '')) else v_q -> k end), k, v_cnpj);
    end if;
  end loop;
end $$;

-- o que falta para a empresa entrar no Omie e o que passa do tamanho máximo do modelo
create or replace function public.fn_empresas_omie_pendencias()
returns table (cnpj text, razao_social text, nome_fantasia text, faltando text[], longos text[])
language sql stable as $$
  select c.cnpj, c.razao_social, c.nome_fantasia,
         array_remove(array[
           case when nullif(trim(c.endereco), '') is null then 'Endereço' end, case when nullif(trim(c.numero), '') is null then 'Número' end, case when nullif(trim(c.bairro), '') is null then 'Bairro' end,
           case when nullif(trim(c.cidade), '') is null then 'Cidade' end, case when c.estado is null then 'Estado' end, case when c.cep is null then 'CEP' end, case when nullif(trim(c.email), '') is null then 'E-mail' end], null),
         array_remove(array[
           case when length(c.razao_social) > 60 then 'Razão social (máx. 60)' end, case when length(c.nome_fantasia) > 100 then 'Nome fantasia (máx. 100)' end,
           case when length(c.endereco) > 60 then 'Endereço (máx. 60)' end, case when length(c.bairro) > 60 then 'Bairro (máx. 60)' end, case when length(c.cidade) > 40 then 'Cidade (máx. 40)' end], null)
    from public.clientes c
   order by c.razao_social
$$;

grant execute on function public.cliente_salvar(text, jsonb), public.fn_empresas_omie_pendencias() to authenticated;

notify pgrst, 'reload schema';
select public.registrar_versao(142, 'empresa_cadastro_omie');
