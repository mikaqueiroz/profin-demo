-- Dados FICTÍCIOS para o modo demo e testes. Tudo é relativo à data de hoje (public.hoje()),
-- então o pipeline sempre tem títulos em todas as etapas da régua. Determinístico (setseed).
-- Nenhum dado real da Prometa ou de clientes.

-- Usuários de demonstração (o primeiro entra como admin pelo bootstrap; os demais são ajustados)
insert into public.admins_iniciais (email) values ('demo.admin@example.com');
insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-0000000000a1', 'demo.admin@example.com',    '{"full_name":"Marina Alves (demo)"}'),
  ('00000000-0000-0000-0000-0000000000a2', 'demo.analista@example.com', '{"full_name":"Rafael Costa (demo)"}'),
  ('00000000-0000-0000-0000-0000000000a3', 'demo.cx@example.com',       '{"full_name":"Juliana Prado (demo)"}'),
  ('00000000-0000-0000-0000-0000000000a4', 'demo.gestao@example.com',   '{"full_name":"Diretoria (demo)"}');
update public.profiles set role = 'analista' where email = 'demo.analista@example.com';
update public.profiles set role = 'cx'       where email = 'demo.cx@example.com';

do $seed$
declare
  hj        date := public.hoje();
  v_ini_mes date := date_trunc('month', public.hoje())::date;
  prefixos  text[] := array['Alfa','Beta','Nova','Rota','Trans','Mega','Prime','Sul','Norte','Centro','Vale','Serra','Rio','Horizonte','Via','Eixo','Cargo','Logi','Fast','Bom'];
  nomes     text[] := array['Transportes','Logística','Cargas','Fretes','Mobilidade','Distribuidora','Express','Rodoviário','Agro','Mineração','Construções','Concreto','Combustíveis','Ônibus','Locadora'];
  sufixos   text[] := array['Ltda','S.A.','Eireli','Ltda ME'];
  bancos    text[] := array['Itaú','Bradesco','Sicredi','Santander'];
  rj_ids    int[]  := array[23, 61, 97, 131];
  demo_users uuid[] := array['00000000-0000-0000-0000-0000000000a1','00000000-0000-0000-0000-0000000000a2','00000000-0000-0000-0000-0000000000a3']::uuid[];
  canais    text[] := array['ligacao','whatsapp','email'];
  retornos  text[] := array['atendeu','nao_atendeu','caixa_postal','sem_resposta','contesta'];
  motivos   text[] := array['Dificuldade financeira','Contesta o débito','Aguardando aprovação interna','Esquecimento / falha operacional','Problema no boleto / NF'];
  i int; m int; n_nf int := 0; kind text; r numeric;
  v_cnpj text; v_razao text; v_fant text; v_num text;
  v_val numeric; v_sit text; v_per int; v_dia int; v_back int; v_vig_ini date; v_vig_fim date;
  v_M date; v_emi date; v_venc date; v_unpaid boolean; v_delay int; v_status text;
  v_recv numeric; v_areceber numeric; v_ult date; v_k_unpaid int; v_cc text; v_conta numeric;
  rec record; v_n int; j int; s numeric; v_resp uuid; v_st text; v_prox date; v_pdata date; v_pval numeric;
  v_base numeric; v_k record;
begin
  perform setseed(0.37);

  for i in 1..160 loop
    r := random();
    kind := case when i = any (rj_ids) then 'inadimplente'
                 when r < 0.55 then 'bom' when r < 0.75 then 'regular'
                 when r < 0.95 then 'inadimplente' else 'perdido' end;

    v_cnpj  := lpad((10000000 + i * 7919)::text, 8, '0') || '0001' || lpad((i % 100)::text, 2, '0');
    v_fant  := prefixos[1 + i % 20] || ' ' || nomes[1 + (i * 7) % 15];
    v_razao := v_fant || ' ' || sufixos[1 + i % 4];
    insert into public.clientes (cnpj, razao_social, nome_fantasia) values (v_cnpj, v_razao, v_fant);

    -- Contrato
    s := random();
    v_val := round((case when s < 0.45 then 300 + random() * 700
                        when s < 0.75 then 1000 + random() * 1000
                        when s < 0.95 then 2000 + random() * 5000
                        else 7000 + random() * 18000 end)::numeric, -1);
    v_sit := case kind when 'perdido' then (case when random() < 0.6 then 'Suspenso' else 'Cancelado' end)
                       when 'inadimplente' then (case when random() < 0.2 then 'Suspenso' else 'Ativo' end)
                       else (case when random() < 0.03 then 'Suspenso' else 'Ativo' end) end;
    s := random();
    v_per := case when s < 0.85 then 1 when s < 0.93 then 3 when s < 0.97 then 6 else 12 end;
    v_dia  := 1 + floor(random() * 28)::int;
    v_back := 3 + floor(random() * 44)::int;
    v_vig_ini := ((v_ini_mes - (v_back || ' months')::interval) + (v_dia - 1) * interval '1 day')::date;
    v_vig_fim := (v_vig_ini + ((v_back / 12 + 1) || ' years')::interval)::date;
    if    i = 5      then v_vig_fim := hj - 20;                 -- vigência vencida
    elsif i = 11     then v_vig_fim := hj - 3;
    elsif i % 13 = 0 then v_vig_fim := hj + 8 + (i % 20);       -- vence em até 30 dias
    elsif i % 9 = 0  then v_vig_fim := hj + 35 + (i % 20);      -- vence em 31 a 60 dias
    end if;
    v_num := 'CT-' || lpad(i::text, 5, '0');
    insert into public.contratos (numero, cnpj, situacao, dia_faturamento, vigencia_inicial, vigencia_final, valor_mensal,
                                  tipo_faturamento, periodicidade_meses, vendedor)
    values (v_num, v_cnpj, v_sit, v_dia, v_vig_ini, v_vig_fim, v_val,
            case v_per when 1 then 'Mensal' when 3 then 'Trimestral' when 6 then 'Semestral' else 'Anual' end, v_per,
            (array['Carlos Mendes','Paula Ribeiro','Tiago Lima'])[1 + i % 3]);

    v_k_unpaid := case when kind <> 'inadimplente' then 0
                       when i % 10 = 0 then 6 + floor(random() * 3)::int
                       else 1 + floor(random() * 5)::int end;
    if i = any (rj_ids) then v_k_unpaid := greatest(v_k_unpaid, 2); end if;
    v_cc := case when i = any (rj_ids) then 'Recuperação Judicial' else bancos[1 + i % 4] end;

    -- Títulos (14 meses para trás até o mês corrente)
    for m in reverse 14..0 loop
      v_M := (v_ini_mes - (m || ' months')::interval)::date;
      continue when v_M < date_trunc('month', v_vig_ini)::date;
      continue when ((extract(year from v_M) * 12 + extract(month from v_M))
                   - (extract(year from v_vig_ini) * 12 + extract(month from v_vig_ini)))::int % v_per <> 0;
      continue when kind = 'perdido' and m < 6;                  -- contrato suspenso/cancelado: não fatura mais
      continue when v_sit = 'Suspenso' and kind = 'inadimplente' and m = 0;
      v_emi := v_M + (v_dia - 1);
      continue when v_emi > hj;
      -- falha de faturamento no mês corrente (gera "pendente" na assiduidade)
      continue when m = 0 and ((kind = 'bom' and random() < 0.05) or (kind = 'regular' and random() < 0.08));
      v_venc := v_emi + 10;

      v_delay := case kind when 'regular' then (case when random() < 0.5 then 3 + floor(random() * 10) else floor(random() * 4) end)::int
                           when 'bom' then (floor(random() * 6) - 2)::int
                           else floor(random() * 8)::int end;
      v_unpaid := case kind
        when 'perdido'       then m between 6 and 11
        when 'inadimplente'  then m < v_k_unpaid
        when 'regular'       then (m = 0 and v_venc < hj and random() < 0.5) or (m = 2 and i % 7 = 0)
        else                      (m = 0 and v_venc < hj and random() < 0.25) end;
      v_unpaid := v_unpaid or (v_venc + v_delay > hj);

      n_nf := n_nf + 1;
      v_conta := v_val * v_per;
      v_recv := 0; v_areceber := 0; v_ult := null;
      if v_unpaid then
        if v_venc >= hj then
          v_status := 'A vencer'; v_areceber := v_conta;
        elsif random() < 0.08 then
          v_status := 'Recebido Parcialmente';
          v_recv := round(v_conta * (0.3 + random() * 0.4)::numeric, 2); v_areceber := v_conta - v_recv; v_ult := v_venc + 2;
        else
          v_status := 'Atrasado'; v_areceber := v_conta;
        end if;
      elsif random() < 0.01 then
        v_status := 'Cancelado';
      else
        v_status := 'Recebido'; v_recv := v_conta; v_ult := v_venc + v_delay;
      end if;

      insert into public.titulos (id_omie, numero_documento, parcela, nota_fiscal, cnpj, numero_contrato, situacao,
                                  valor_conta, valor_liquido, valor_recebido, valor_a_receber, emissao, vencimento,
                                  ultimo_recebimento, conta_corrente, categoria)
      values ('OM' || lpad(n_nf::text, 8, '0'), 'NF' || lpad(n_nf::text, 6, '0'), '1/1', 'NF' || lpad(n_nf::text, 6, '0'),
              v_cnpj, v_num, v_status, v_conta, v_conta, v_recv, v_areceber, v_emi, v_venc, v_ult,
              case when v_unpaid then v_cc else bancos[1 + i % 4] end, 'Mensalidade');
    end loop;
  end loop;

  -- Cartório e assessoria
  insert into public.cartorio (nota_fiscal, data_envio, valor_protesto, aceito, protestado_sustado, enviado_assessoria, observacao)
  select t.nota_fiscal, least(t.vencimento + 17 + floor(random() * 8)::int, hj), t.valor_a_receber, true,
         case when random() < 0.25 then 'protestado' end,
         (hj - t.vencimento) >= 90 and random() < 0.8,
         'Gerado pelo seed de demonstração'
    from public.titulos t
   where lower(t.situacao) like 'atrasad%' and (hj - t.vencimento) >= 16 and random() < 0.35;

  -- Interações e andamento dos casos
  for rec in select cnpj, max(dias_vencidos) as dias from public.vw_carteira_vencidos
              where not recuperacao_judicial group by cnpj loop
    continue when random() < 0.40;                                  -- sem nenhum contato (cai na fila "Hoje")
    v_n := 1 + floor(random() * 3)::int;
    v_resp := demo_users[1 + floor(random() * 3)::int];
    s := random();
    v_st := case when s < 0.40 then 'em_contato' when s < 0.65 then 'promessa' when s < 0.80 then 'negociacao' else 'acordo' end;
    v_prox := case v_st when 'em_contato' then hj + (floor(random() * 7)::int - 2)
                        when 'negociacao' then hj + 1 + floor(random() * 6)::int
                        when 'acordo' then hj + 3 + floor(random() * 12)::int end;
    v_pdata := case when v_st = 'promessa' then hj + (floor(random() * 11)::int - 3) end;
    v_pval  := null;
    for j in 1..v_n loop
      insert into public.interacoes_cobranca (cnpj, data, canal, retorno, motivo, proximo_contato, promessa_data, promessa_valor, responsavel, observacao)
      values (rec.cnpj,
              (hj::timestamp + interval '10 hours') - ((v_n - j) * 2 + floor(random() * 3)::int || ' days')::interval,
              canais[1 + floor(random() * 3)::int],
              case when j = v_n and v_st = 'promessa' then 'promessa'
                   when j = v_n then 'atendeu'
                   else retornos[1 + floor(random() * 5)::int] end,
              motivos[1 + floor(random() * 5)::int],
              case when j = v_n then v_prox end,
              case when j = v_n then v_pdata end,
              null, v_resp, null);
    end loop;
    insert into public.cobranca_casos (cnpj, status, responsavel, proximo_contato, promessa_data, motivo)
    values (rec.cnpj, v_st, v_resp, v_prox, v_pdata, motivos[1 + floor(random() * 5)::int]);
  end loop;

  -- Histórico de fechamentos (11 meses) para o gráfico de evolução
  select * into v_k from public.vw_kpis_dashboard;
  v_base := greatest(v_k.inadimplencia_total, 50000);
  for m in 1..11 loop
    insert into public.snapshot_indicadores (competencia, indicadores, fechado_em)
    values ((v_ini_mes - (m || ' months')::interval)::date,
            jsonb_build_object(
              'inadimplencia_total', round(v_base * (0.7 + random() * 0.6)::numeric, 2),
              'inadimplencia_mes',   round(v_base * (0.2 + random() * 0.25)::numeric, 2),
              'assiduidade_pct',     round((0.93 + random() * 0.06)::numeric, 4),
              'renovacao_pct',       round((0.97 + random() * 0.03)::numeric, 4),
              'faturamento_12m',     round(v_k.faturamento_12m * (0.85 + (12 - m) * 0.012)::numeric, 2)),
            (v_ini_mes - (m || ' months')::interval) + interval '27 days');
  end loop;

  perform public.recalcular_score();
end
$seed$;

-- ── Renovação de contratos (demo) ───────────────────────────────────────────
do $ren$
declare
  hj date := public.hoje();
  v_ini date := date_trunc('month', public.hoje())::date;
  demo_users uuid[] := array['00000000-0000-0000-0000-0000000000a1','00000000-0000-0000-0000-0000000000a2']::uuid[];
  rec record; m int; v_comp date; r record; v_prog int; s numeric; n int;
begin
  perform setseed(0.21);

  -- Índices (acumulado 12 meses) do ano corrente e do anterior
  insert into public.indices_correcao (indice, competencia, taxa)
  select i.indice, (date_trunc('year', hj) - interval '12 months' + (g || ' months')::interval)::date,
         round((i.base + (random() - 0.5) * 0.012)::numeric, 7)
    from (values ('IGP-M', 0.030), ('IPCA', 0.045), ('INPC', 0.042), ('IPC', 0.040)) as i (indice, base),
         generate_series(0, 35) g
   where (date_trunc('year', hj) - interval '12 months' + (g || ' months')::interval)::date <= v_ini + interval '3 months';

  -- Perfil por contrato ativo (alguns deixados sem perfil para mostrar o "preencher")
  for rec in select numero from public.contratos where situacao = 'Ativo' loop
    continue when random() < 0.05;
    s := random();
    insert into public.renovacao_perfil (numero_contrato, indice, tipo_pagamento, modelo_renovacao)
    values (rec.numero,
            case when s < 0.30 then 'IGP-M' when s < 0.82 then 'IPCA' when s < 0.86 then 'INPC' when s < 0.88 then 'IPC' else 'Sem índice' end,
            case when random() < 0.65 then 'Pré-Pago' else 'Pós-Pago' end,
            case when random() < 0.12 then 'Aditivo' else 'Automática' end);
  end loop;

  -- Meses anteriores: renovações concluídas (histórico)
  for m in 1..3 loop
    v_comp := (v_ini - (m || ' months')::interval)::date;
    insert into public.renovacao_ciclos (numero_contrato, competencia, vigencia_final_original, valor_antigo, indice, tipo_pagamento, modelo_renovacao, nova_vigencia)
    select k.numero, v_comp, (v_comp + floor(random() * 27)::int), round(k.valor_mensal / 1.05, 2), p.indice, p.tipo_pagamento, p.modelo_renovacao,
           (v_comp + floor(random() * 27)::int + 365)
      from public.contratos k join public.renovacao_perfil p on p.numero_contrato = k.numero
     where k.situacao = 'Ativo'
     order by random() limit 12;
  end loop;

  -- Concentra vigências no mês corrente (restante do mês) e no próximo para o quadro ter volume realista
  update public.contratos set vigencia_final = hj + floor(random() * greatest(1, (v_ini + interval '1 month')::date - hj))::int
   where numero in (select numero from public.contratos where situacao = 'Ativo' and date_trunc('month', vigencia_final) <> v_ini order by random() limit 22);
  update public.contratos set vigencia_final = (v_ini + interval '1 month')::date + floor(random() * 27)::int
   where numero in (select numero from public.contratos where situacao = 'Ativo' and date_trunc('month', vigencia_final) not in (v_ini, (v_ini + interval '1 month')::date) order by random() limit 18);

  -- Mês atual e próximos: abre os ciclos pelas vigências reais
  perform public.abrir_ciclos_renovacao(v_ini);
  perform public.abrir_ciclos_renovacao((v_ini + interval '1 month')::date);
  perform public.abrir_ciclos_renovacao((v_ini + interval '2 months')::date);

  -- Progresso: passado = tudo concluído; atual = variado; futuro = quase nada
  for rec in select c.numero_contrato, c.competencia, c.modelo_renovacao, c.indice from public.renovacao_ciclos c loop
    v_prog := case when rec.competencia < v_ini then 99
                   when rec.competencia = v_ini then (case when random() < 0.25 then 0 when random() < 0.25 then 99 else 1 + floor(random() * 7)::int end)
                   else (case when random() < 0.85 then 0 else 1 + floor(random() * 2)::int end) end;
    continue when v_prog = 0 or rec.indice is null;
    perform set_config('request.jwt.claim.sub', demo_users[1 + floor(random() * 2)::int]::text, true);
    for r in select id, ordem, so_aditivo from public.renovacao_regua order by ordem loop
      continue when r.so_aditivo and rec.modelo_renovacao is distinct from 'Aditivo';
      exit when r.ordem >= v_prog and v_prog <> 99;
      perform public._renovacao_set_etapa(rec.numero_contrato, rec.competencia, r.id, true);
    end loop;
  end loop;
  perform set_config('request.jwt.claim.sub', '', true);

  update public.renovacao_ciclos set cx_comunicacao = true where random() < 0.6 and competencia <= v_ini;
  update public.renovacao_ciclos set cx_alterou_indice = true where random() < 0.08;
  update public.renovacao_ciclos set observacoes = 'Cliente pediu desconto; negociado fora do índice.', valor_novo_manual = round(valor_antigo * 1.02, 2)
   where numero_contrato in (select numero_contrato from public.renovacao_ciclos where competencia = v_ini and valor_novo_manual is null order by random() limit 1);
  perform public.congelar_ciclos_renovados();
end
$ren$;

-- ── Assiduidade (demo): inconsistências do mês e trava automática ───────────
do $ass$
declare
  hj date := public.hoje();
  v_ini date := date_trunc('month', public.hoje())::date;
  c1 record; c2 record; n int := 900000;
begin
  select k.cnpj, k.numero into c1 from public.contratos k where k.situacao = 'Ativo' order by k.numero limit 1;
  select k.cnpj, k.numero into c2 from public.contratos k where k.situacao in ('Suspenso', 'Cancelado') order by k.numero limit 1;
  -- NF para contrato que não existe, NF avulsa e NF em contrato inativo, emitidas no mês corrente
  insert into public.titulos (id_omie, numero_documento, parcela, nota_fiscal, cnpj, numero_contrato, situacao, valor_conta, valor_a_receber, emissao, vencimento, categoria) values
    ('OM' || (n + 1), 'NF' || (n + 1), '1/1', 'NF' || (n + 1), c1.cnpj, 'CT-99999', 'A vencer', 1250, 1250, least(v_ini + 1, hj), v_ini + 11, 'Mensalidade'),
    ('OM' || (n + 2), 'NF' || (n + 2), '1/1', 'NF' || (n + 2), c1.cnpj, null,        'A vencer',  480,  480, least(v_ini + 2, hj), v_ini + 12, 'Instalação'),
    ('OM' || (n + 3), 'NF' || (n + 3), '1/1', 'NF' || (n + 3), c2.cnpj, c2.numero,   'A vencer',  900,  900, least(v_ini + 2, hj), v_ini + 12, 'Mensalidade');
  -- Trava o que já está faturado no mês corrente e nos dois anteriores (o que a importação faz)
  perform public.validar_assiduidade(v_ini);
  perform public.validar_assiduidade((v_ini - interval '1 month')::date);
  perform public.validar_assiduidade((v_ini - interval '2 months')::date);
end
$ass$;

-- ── Descontos e isenções (demo): vários estágios do fluxo ───────────────────
do $con$
declare
  hj date := public.hoje();
  v_ini date := date_trunc('month', public.hoje())::date;
begin
  -- Logins que aprovam (só existem no demo; em produção o administrador define em Configurações → Usuários)
  insert into public.concessao_aprovadores (user_id, nivel)
  select id, 'financeiro' from public.profiles where email = 'demo.analista@example.com'
  on conflict do nothing;
  insert into public.concessao_aprovadores (user_id, nivel)
  select id, 'diretoria' from public.profiles where email = 'demo.gestao@example.com'
  on conflict do nothing;

  insert into public.concessoes (cnpj, cliente, contrato, bloco, motivo, origem, solicitante, pct, qtd_parcelas, mes_concedido, mes_inicio, modulos,
                                 valor_original, mrr_cliente, fidelidade, fidelidade_meses, cobertura_combinada, contexto, alcada, motivos_alcada, situacao,
                                 aprovado_em, financeiro_em, diretoria_em, finalizada_em, finalizacao_ciente_em, reavaliacao, reavaliacao_obs, reavaliacao_em, decisao_obs, importado)
  select c.cnpj, c.nome, c.numero, p.bloco,
         case when p.bloco = 'A' then (array['Não usa o produto', 'Não vê valor / retorno', 'Dificuldade de adoção ou implantação'])[1 + p.rn % 3]
              else (array['Dificuldade financeira', 'Custo elevado', 'Concorrente com preço menor'])[1 + p.rn % 3] end,
         (array['CX', 'Comercial', 'CX'])[1 + p.rn % 3], (array['Laura Guimarães', 'Pedro Lima', 'Caio Fernando'])[1 + p.rn % 3],
         p.pct, p.n, (v_ini + (p.off || ' months')::interval)::date, (v_ini + (p.off || ' months')::interval)::date,
         (array['Pneus + Kit de Aferição', 'Gestão de Manutenção', 'Integração de KM', 'Sonda de Aferição'])[1 + p.rn % 4],
         greatest(c.valor_mensal, 300), c.mrr, p.fid is not null, p.fid, p.bloco = 'A',
         case when x.alc <> 'cx' then 'Cliente pediu desconto e avalia cancelar; caso levado para análise antes de qualquer proposta.' end,
         x.alc, case when x.alc = 'cx' then a.motivos else a.motivos end, p.sit,
         case when x.alc = 'cx' and p.sit in ('aprovada', 'finalizada') then ts.t end,
         case when x.alc <> 'cx' and p.sit in ('aguardando_diretoria', 'aprovada', 'finalizada', 'recusada') then ts.t end,
         case when x.alc = 'dupla' and p.sit in ('aprovada', 'finalizada') then ts.t end,
         case when p.sit = 'finalizada' then ts.t + interval '2 days' end,
         case when p.sit = 'finalizada' and p.ciente then ts.t + interval '3 days' end,
         p.reav, case when p.reav is not null then 'Reavaliado com o cliente na reunião de fechamento do período.' end,
         case when p.reav is not null then ts.t + interval '5 days' end,
         case when p.sit = 'recusada' then 'Fora da política: cliente sem histórico de uso.' end, false
    from (select k.numero, k.cnpj, r.nome, r.mrr, k.valor_mensal, row_number() over (order by k.numero)::int as rn
            from public.contratos k join public.vw_clientes_resumo r on r.cnpj = k.cnpj where k.situacao = 'Ativo') c
    join (values
      (1,  'A', 0.5,  3, null::int, -4, 'finalizada', true,  null::text),
      (2,  'A', 1.0,  2, null,      -3, 'finalizada', true,  'fidelidade'),
      (3,  'B', 0.5,  3, 6,         -2, 'finalizada', false, null),
      (4,  'B', 0.25, 6, 12,        -1, 'finalizada', false, null),
      (5,  'A', 0.5,  3, null,       0, 'aprovada',   false, null),
      (6,  'B', 0.5,  3, 6,          0, 'aprovada',   false, null),
      (7,  'A', 1.0,  3, null,       0, 'aguardando_financeiro', false, null),
      (8,  'B', 0.5,  3, null,       1, 'aguardando_financeiro', false, null),
      (9,  'B', 0.5,  4, 8,          0, 'aguardando_financeiro', false, null),
      (10, 'A', 1.0,  7, null,       0, 'aguardando_diretoria', false, null),
      (11, 'A', 0.5,  2, null,      -2, 'aprovada',   false, null),
      (12, 'A', 0.5,  3, null,      -7, 'finalizada', true,  'encerrar'),
      (13, 'B', 0.5,  3, 6,         -6, 'finalizada', true,  'fidelidade'),
      (14, 'A', 0.5,  3, null,      -9, 'finalizada', true,  'novo_desconto'),
      (15, 'A', 1.0,  4, null,      -1, 'recusada',   false, null),
      (16, 'B', 0.25, 6, 12,        -5, 'finalizada', true,  'fidelidade')
    ) as p(rn, bloco, pct, n, fid, off, sit, ciente, reav) on p.rn = c.rn
    cross join lateral public.fn_concessao_alcada(p.bloco, c.mrr, p.pct, p.n, p.fid, 0) a
    cross join lateral (select case when p.sit = 'aguardando_diretoria' then 'dupla'
                                    when p.sit = 'aguardando_financeiro' and a.alcada = 'cx' then 'financeiro'
                                    else a.alcada end as alc) x
    cross join lateral (select ((v_ini + (p.off || ' months')::interval)::date + 3)::timestamptz as t) ts;
end
$con$;

-- ── Cartório (demo): pagos protestados, cartas emitidas, sustações e perdas ─
do $cart$
declare hj date := public.hoje();
begin
  insert into public.cartorio (nota_fiscal, data_envio, data_protesto, aceito, protestado_sustado, carta_anuencia, perda, perda_mes, perda_valor, observacao)
  select t.nota_fiscal, t.vencimento + 20,
         case when p.prot is not null then t.vencimento + 30 end, true, p.prot, p.carta, p.perda,
         case when p.perda then (date_trunc('month', hj) - ((p.rn % 6) || ' months')::interval)::date end,
         case when p.perda then t.valor_conta end,
         case when p.perda then 'Reconhecido como perda (demonstração)' end
    from (select nota_fiscal, vencimento, valor_conta, row_number() over (order by vencimento, nota_fiscal)::int as rn
            from public.titulos
           where lower(situacao) = 'recebido' and vencimento < hj - 60 and nota_fiscal is not null
             and nota_fiscal not in (select nota_fiscal from public.cartorio)) t
    join (values
      (1, 'protestado', false, false), (2, 'protestado', false, false), (3, 'protestado', false, false), (4, 'protestado', false, false),
      (5, 'protestado', true,  false), (6, 'protestado', true,  false), (7, 'protestado', true,  false),
      (8, 'sustado',    false, false), (9, 'sustado',    false, false),
      (10, null,        false, false), (11, null,        false, false),
      (12, 'protestado', false, true), (13, 'protestado', false, true), (14, 'protestado', false, true), (15, 'protestado', false, true), (16, 'protestado', false, true)
    ) as p(rn, prot, carta, perda) on p.rn = t.rn;
end
$cart$;

-- ── Perdas e PDD (demo): baixas como perda em meses diferentes ──────────────
do $perd$
declare hj date := public.hoje();
begin
  with alvo as (
    select t.id_omie, t.nota_fiscal, t.valor_conta, row_number() over (order by t.vencimento, t.id_omie)::int as rn
      from public.titulos t
     where lower(t.situacao) = 'recebido' and t.vencimento < hj - 320 and t.nota_fiscal is not null
       and t.nota_fiscal not in (select nota_fiscal from public.cartorio)
     limit 14
  ), up as (
    update public.titulos t
       set conta_corrente = 'Inadimplência - Perdas', ultimo_recebimento = hj - (a.rn * 9), valor_recebido = a.valor_conta
      from alvo a where t.id_omie = a.id_omie
    returning a.nota_fiscal, a.valor_conta, a.rn
  )
  insert into public.perdas (nota_fiscal, cliente, valor, mes_baixa)
  select nota_fiscal, null, valor_conta, date_trunc('month', hj - (rn * 9))::date from up where rn % 3 <> 0;   -- o restante aparece só pela conta corrente do Omie
end
$perd$;

-- ── Lançamentos manuais (demo): perda sem nota e ajustes de PDD ─────────────
insert into public.perdas_manuais (mes_baixa, valor, descricao, cliente)
values (date_trunc('month', public.hoje() - interval '2 months')::date, 3200, 'Perdas de contratos cancelados reconhecidas pelo contador', null);
insert into public.pdd_lancamentos (mes, tipo, valor, descricao) values
  (date_trunc('month', public.hoje() - interval '3 months')::date, 'provisao',   1500, 'Provisão complementar de cliente em recuperação judicial'),
  (date_trunc('month', public.hoje() - interval '1 month')::date,  'ajuste',    -800, 'Ajuste de saldo conforme fechamento contábil');

-- ── Churn (demo): acompanhamento manual de alguns casos ─────────────────────
do $churn$
declare r record; n int := 0;
begin
  for r in select c.cnpj, c.fase from public.vw_churn_risco c where c.fase in ('risco', 'observacao') order by c.faturamentos desc, c.cnpj limit 3 loop
    n := n + 1;
    insert into public.churn_casos (cnpj, previsao_mes, id_cliente, observacao, bloqueio_antecipado_em)
    values (r.cnpj,
            case when n = 2 then (date_trunc('month', public.hoje()) + interval '2 months')::date end,
            (100 + n * 61)::text,
            case n when 1 then 'Cliente teve o bloqueio antecipado realizado. O sistema permanecerá ativo até o final do mês e não haverá faturamento da próxima competência. Caso o pagamento não seja regularizado até o último dia do mês, o sistema deverá ser cancelado.'
                   when 2 then 'Cliente informou quebra de fluxo de caixa inesperada e planeja fazer o pagamento em breve.'
                   else 'Em negociação com o time de Retenção.' end,
            case when n = 1 then public.hoje() - 3 end)
    on conflict (cnpj) do nothing;
  end loop;
  -- um suspenso que pediu cancelamento e está em retenção
  insert into public.churn_casos (cnpj, retencao_em, observacao)
  select c.cnpj, public.hoje() - 12, 'Pediu cancelamento; Retenção negociando um plano de pagamento.'
    from public.vw_churn_risco c where c.fase = 'avaliar' order by c.cnpj desc limit 1
  on conflict (cnpj) do nothing;
  -- um caso avaliado e confirmado manualmente
  insert into public.churn_casos (cnpj, confirmado_em, churn_data, confirmacao_obs, observacao)
  select c.cnpj, now() - interval '2 days', public.hoje() - 5, 'Contrato cancelado após o prazo de retenção; débito enviado à assessoria.', 'Cancelamento formalizado; débitos em cobrança pela assessoria.'
    from public.vw_churn_risco c where c.fase = 'avaliar' order by c.cnpj limit 1
  on conflict (cnpj) do nothing;
end
$churn$;

-- Assessoria de cobrança (0040): relatório fictício com processos nas etapas finais da régua, um em campanha, e um título que já saiu.
do $assessoria$
declare
  v_ref date := public.hoje() - 9;
begin
  insert into public.assessoria_titulos (carteira, processo, cnpj, nome, cidade, estado, especie, titulo, parcela, dt_cadastro, vencimento, valor, repasse, saldo, repasse_capital,
         dias_vencidos_cadastro, situacao_processo, dt_cadastro_processo, no_relatorio, primeira_vez, visto_em, saiu_em)
  select case when x.rn % 4 = 0 then 'ORBITA SISTEMAS LTDA - CAMPANHA' else 'ORBITA SISTEMAS LTDA' end,
         '26' || lpad((90000 + x.rn)::text, 8, '0'), x.cnpj, x.cliente, 'São Paulo', 'SP', '1', coalesce(x.nota_fiscal, x.numero_documento, 'N' || x.rn), '1',
         x.vencimento + 100, x.vencimento, x.valor_conta,
         case when x.rn % 3 = 0 then round(x.valor_conta * 0.4, 2) else 0 end,
         case when x.rn % 3 = 0 then x.valor_conta - round(x.valor_conta * 0.4, 2) else x.valor_conta end,
         case when x.rn % 3 = 0 then round(x.valor_conta * 0.38, 2) else 0 end,
         100,
         (array['Em Andamento', 'Acordo em dia', 'Em Negociação', 'Sem contato / não atende', 'Acordo aguardando pagamento'])[1 + x.rn % 5],
         x.vencimento + 100, true, v_ref - 20, v_ref, null
    from (select row_number() over (order by v.valor_a_receber desc) as rn, v.cnpj, v.cliente, v.nota_fiscal, v.numero_documento, v.vencimento, v.valor_conta
            from public.vw_carteira_vencidos v where v.dias_vencidos >= 90 and v.valor_conta > 0) x
   where x.rn <= 16
  on conflict do nothing;
  -- processos já encerrados: três quitados (pagos à assessoria) e três devolvidos (prazo de permanência)
  update public.assessoria_titulos set dt_encerrado = public.hoje() - 40, motivo_devolucao = 'Pagamento Assessoria', situacao_processo = 'Quitado', repasse = round(valor * 1.04, 2), saldo = 0
   where id in (select id from public.assessoria_titulos order by id offset 1 limit 3);
  update public.assessoria_titulos set dt_encerrado = public.hoje() - 20, motivo_devolucao = 'Prazo de Permanência', situacao_processo = 'Devolução', repasse = 0
   where id in (select id from public.assessoria_titulos order by id offset 4 limit 3);
  -- um título que já saiu do relatório (pago)
  update public.assessoria_titulos set no_relatorio = false, saiu_em = public.hoje() - 3, repasse = valor, saldo = 0
   where id = (select min(id) from public.assessoria_titulos where saldo > 0);
  insert into public.assessoria_snapshots (carteira, data_ref, arquivo, titulos, processos, valor, repasse, saldo)
  select a.carteira, v_ref, 'relatorio-demo.xlsx', count(*), count(distinct a.processo), sum(a.valor), sum(a.repasse), sum(a.saldo)
    from public.assessoria_titulos a group by a.carteira
  on conflict (carteira, data_ref) do nothing;
  insert into public.assessoria_snapshots (carteira, data_ref, arquivo, titulos, processos, valor, repasse, saldo)
  select a.carteira, v_ref - 30, 'relatorio-demo-anterior.xlsx', count(*), count(distinct a.processo), sum(a.valor), round(sum(a.repasse) * 0.4, 2), sum(a.valor) - round(sum(a.repasse) * 0.4, 2)
    from public.assessoria_titulos a group by a.carteira
  on conflict (carteira, data_ref) do nothing;
end
$assessoria$;

-- Juros e multa recebidos (0039): a maior parte dos títulos pagos em atraso pagou os encargos; alguns foram perdoados.
update public.titulos
   set juros_multa = round(valor_conta * 0.02, 2) + round(valor_conta * 0.0003 * (ultimo_recebimento - vencimento), 2)
 where lower(trim(situacao)) = 'recebido' and ultimo_recebimento > vencimento and juros_multa is null and abs(hashtext(id_omie)) % 10 < 7;

-- Faturamento (0046): cadastro e uso fictícios de alguns contratos ativos, com faixas que mudam entre o mês anterior e o atual e algumas exceções.
do $fat$
declare
  v_comp date := date_trunc('month', public.hoje())::date;
  v_ant  date := (date_trunc('month', public.hoje()) - interval '1 month')::date;
  k record; n int := 0; u int;
begin
  for k in select ct.numero, cl.razao_social as nome from public.contratos ct join public.clientes cl on cl.cnpj = ct.cnpj where ct.situacao = 'Ativo' order by ct.numero limit 10 loop
    n := n + 1;
    for u in 1..2 loop
      insert into public.fat_itens (chave, projeto_omie, contrato, cod_empresa, empresa, cod_unidade, unidade, status, modo, codigo_produto, produto, fx1_qtd, fx1_valor, fx2_qtd, fx2_valor, fx3_qtd, fx3_valor)
      values ('D|' || n || '|' || u || '|SRV00001|1', 'Variavel', k.numero, 8000 + n, k.nome, 80000 + n * 10 + u, 'Unidade ' || u, 'ATIVO', 'PLACA-FAIXA', 'SRV00001', 'Prometa - Módulo Pneus', 30, 1190, 100, 16.8, 10000, 14.7);
      insert into public.fat_itens (chave, projeto_omie, contrato, cod_empresa, empresa, cod_unidade, unidade, status, modo, codigo_produto, produto, fx1_qtd, fx1_valor, fx2_qtd, fx2_valor, fx3_qtd, fx3_valor)
      values ('D|' || n || '|' || u || '|SRV00002|1', 'Variavel', k.numero, 8000 + n, k.nome, 80000 + n * 10 + u, 'Unidade ' || u, 'ATIVO', 'PLACA-FAIXA', 'SRV00002', 'Prometa - Módulo Checklist', 30, 485.1, 100, 11.76, 10000, 10.29);
      insert into public.fat_uso (competencia, cod_empresa, cod_unidade, empresa, unidade, usada_para, placas, colaboradores, arquivo)
      values (v_ant, 8000 + n, 80000 + n * 10 + u, k.nome, 'Unidade ' || u, 'OPERACIONAL', 18 + n * 4 + u * 3, null, 'consolidado-anterior.xlsx'),
             (v_comp, 8000 + n, 80000 + n * 10 + u, k.nome, 'Unidade ' || u, 'OPERACIONAL', 18 + n * 4 + u * 3 + case when n % 3 = 0 then 16 when n % 3 = 1 then 3 else -2 end, null, 'consolidado-atual.xlsx');
    end loop;
    if n % 4 = 0 then
      insert into public.fat_itens (chave, projeto_omie, contrato, cod_empresa, empresa, cod_unidade, unidade, status, modo, codigo_produto, produto, kit_valor, kit_qtd)
      values ('D|' || n || '|1|SRV00008|1', 'Constante', k.numero, 8000 + n, k.nome, 80000 + n * 10 + 1, 'Unidade 1', 'ATIVO', 'POR KIT', 'SRV00008', 'Comodato sonda de aferição', 790, 2);
    end if;
    if n = 2 then   -- cadastro com modo incorreto (PLACA-FAIXA sem faixas, com valor por placa)
      insert into public.fat_itens (chave, projeto_omie, contrato, cod_empresa, empresa, cod_unidade, unidade, status, modo, codigo_produto, produto, placa_fixo)
      values ('D|2|1|SRV00017|1', 'Variavel', k.numero, 8002, k.nome, 80021, 'Unidade 1', 'ATIVO', 'PLACA-FAIXA', 'SRV00017', 'Prometa - Integração de KM', 4.5);
    end if;
    if n = 3 then   -- linha de validação: valor manual no ciclo
      insert into public.fat_itens (chave, projeto_omie, contrato, cod_empresa, empresa, cod_unidade, unidade, status, modo, codigo_produto, produto, placa_fixo)
      values ('D|3|1|SRV00004|1', 'Validação', k.numero, 8003, k.nome, 80031, 'Unidade 1', 'ATIVO', 'PLACA-FIXO', 'SRV00004', 'Prometa - Pilar Entrega', 3.2);
    end if;
  end loop;
  -- unidade nova no Opslog, que ainda não está no cadastro
  insert into public.fat_uso (competencia, cod_empresa, cod_unidade, empresa, unidade, usada_para, placas, colaboradores, arquivo)
  values (v_comp, 8999, 89991, 'Cliente Novo Logística', 'Matriz', 'OPERACIONAL', 42, null, 'consolidado-atual.xlsx');
  -- planilha do mês anterior: tudo estava ativo, menos um item que entra agora (aparece como novo)
  insert into public.fat_hist (competencia, origem, chave, contrato, cod_empresa, cod_unidade, codigo_produto, status, modo, prova_real)
  select v_ant, 'planilha', chave, contrato, cod_empresa, cod_unidade, codigo_produto, status, modo, null from public.fat_itens where chave like 'D|%' and chave not like 'D|5|2|SRV00002%' and chave not like 'D|2|1|SRV00017%';
  perform public.fat_calcular(v_comp);
end
$fat$;

-- Contratos anuais (0048): um contrato anual que fatura neste mês, com placas dos meses anteriores, e um semestral ainda sem as condições da placa adicional.
do $anu$
declare
  v_comp date := date_trunc('month', public.hoje())::date;
  v_nome text; m int;
begin
  select empresa into v_nome from public.fat_itens where cod_empresa = 8001 limit 1;
  if v_nome is null then return; end if;
  insert into public.anuais_contratos (contrato, cliente, cod_empresa, situacao, meses_faturamento, periodicidade_meses, valor_total, tipo_faturamento, vendedor)
  values ('DEMO-A1', v_nome, 8001, 'Ativo', array[extract(month from v_comp)::int], 12, 24000, 'A cada 12 meses (anual)', 'Vendedor Demo'),
         ('DEMO-A2', 'Transportadora Semestral Demo', null, 'Ativo', array[extract(month from v_comp)::int, extract(month from v_comp + interval '6 months')::int], 6, 9000, 'A cada 6 meses (semestral)', 'Vendedor Demo');
  insert into public.anuais_condicoes (contrato, vigencia_inicio, franquia_placas, valor_placa_adicional, regra_adicional, origem)
  values ('DEMO-A1', (v_comp - interval '11 months')::date, 40, 14, 'Módulos incluídos até 40 placas; placa adicional R$ 14,00', 'planilha');
  insert into public.anuais_unidades (contrato, cod_empresa, cod_unidade, unidade) values ('DEMO-A1', 8001, 80011, 'Unidade 1'), ('DEMO-A1', 8001, 80012, 'Unidade 2');
  for m in 2..11 loop
    insert into public.anuais_placas (contrato, cod_unidade, competencia, placas)
    values ('DEMO-A1', 80011, (v_comp - make_interval(months => m))::date, 28 + (m * 3) % 7), ('DEMO-A1', 80012, (v_comp - make_interval(months => m))::date, 22 + (m * 5) % 9);
  end loop;
end
$anu$;
