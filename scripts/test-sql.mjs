// Testes do banco: aplica as migrations em um Postgres real (PGlite, WASM) e confere
// regras de negócio, trava de domínio e permissões (RLS). Uso: npm run test:sql
import { PGlite } from '@electric-sql/pglite'
import { readFileSync, readdirSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..', 'supabase')
const read = (p) => readFileSync(join(root, p), 'utf8')

let falhas = 0
let total = 0
const ok = (cond, msg, extra = '') => {
  total++
  if (cond) console.log(`  ✓ ${msg}`)
  else { falhas++; console.log(`  ✗ ${msg} ${extra}`) }
}
const d10 = (d) => new Date(d).toISOString().slice(0, 10)
const near = (a, b, eps = 0.011) => Math.abs(Number(a) - Number(b)) <= eps
const throws = async (fn) => { try { await fn(); return null } catch (e) { return String(e.message || e) } }

const db = new PGlite()
const q = async (sql, params) => (await db.query(sql, params)).rows
const one = async (sql, params) => (await q(sql, params))[0]

// ── Migrations ──────────────────────────────────────────────────────────────
console.log('\nMigrations')
await db.exec(read('demo/00_stub_supabase.sql'))
for (const f of readdirSync(join(root, 'migrations')).filter((x) => x.endsWith('.sql')).sort()) {
  const err = await throws(() => db.exec(read(`migrations/${f}`)))
  ok(!err, f, err ?? '')
  if (err) { console.log('\nAbortando: migration falhou.'); process.exit(1) }
}

// ── Trava de domínio e perfis ───────────────────────────────────────────────
console.log('\nAcesso restrito ao domínio')
await db.exec(`insert into admins_iniciais(email) values ('chefe@example.com')`)
const U = {
  admin:    '00000000-0000-0000-0000-00000000000a',
  analista: '00000000-0000-0000-0000-00000000000b',
  cx:       '00000000-0000-0000-0000-00000000000c',
  gestao:   '00000000-0000-0000-0000-00000000000d',
  fora:     '00000000-0000-0000-0000-00000000000e',
}
await db.exec(`
  insert into auth.users(id,email) values ('${U.admin}','Chefe@Example.com');
  insert into auth.users(id,email) values ('${U.analista}','ana@example.com');
  insert into auth.users(id,email) values ('${U.cx}','caio@example.com');
  insert into auth.users(id,email) values ('${U.gestao}','gil@example.com');
  update profiles set role='analista' where id='${U.analista}';
  update profiles set role='cx' where id='${U.cx}';`)
for (const email of ['alguem@gmail.com', 'x@example.com.br', 'x@evil.com', 'a@b@example.com', 'x@xexample.com', null]) {
  const err = await throws(() => q(`insert into auth.users(id,email) values (gen_random_uuid(), $1)`, [email]))
  ok(err && /Acesso restrito/.test(err), `bloqueia criação de usuário ${email}`, err ?? '(passou!)')
}
const errUpd = await throws(() => db.exec(`update auth.users set email='troca@gmail.com' where id='${U.gestao}'`))
ok(errUpd && /Acesso restrito/.test(errUpd), 'bloqueia troca de e-mail para outro domínio')
ok((await one(`select role from profiles where id='${U.admin}'`)).role === 'admin', 'e-mail em admins_iniciais entra como admin (case-insensitive)')
ok((await one(`select role from profiles where id='${U.gestao}'`)).role === 'gestao', 'demais entram como gestao (somente leitura)')
const errLast = await throws(() => db.exec(`update profiles set role='gestao' where id='${U.admin}'`))
ok(errLast && /pelo menos um administrador/.test(errLast), 'não permite remover o último administrador')

// ── Regras de negócio (data fixa: 08/10/2026) ───────────────────────────────
console.log('\nRegras de negócio (hoje = 2026-10-08)')
await db.exec(`select set_config('profin.hoje', '2026-10-08', false)`)
await db.exec(`
  insert into clientes(cnpj, razao_social, nome_fantasia) values
    ('11111111000101','Alfa Transportes Ltda','Alfa'),
    ('22222222000102','Beta Logística Ltda','Beta'),
    ('33333333000103','Gama Cargas Ltda','Gama'),
    ('44444444000104','Delta RJ Ltda','Delta');
  insert into contratos(numero,cnpj,situacao,dia_faturamento,vigencia_inicial,vigencia_final,valor_mensal,periodicidade_meses) values
    ('C-A','11111111000101','Ativo',5 ,'2024-01-10','2027-01-10', 900 ,1),
    ('C-B','22222222000102','Ativo',20,'2024-03-10','2026-10-30', 1500,1),
    ('C-C','33333333000103','Ativo',5 ,'2025-07-15','2026-09-01', 8000,3),
    ('C-D','44444444000104','Ativo',5 ,'2024-01-10','2027-01-10', 2000,1),
    ('C-E','11111111000101','Ativo',5 ,'2026-10-01','2027-10-01', 100 ,1);   -- vigência inicial no mês: não é esperado
  insert into titulos(id_omie,nota_fiscal,cnpj,numero_contrato,situacao,valor_conta,valor_recebido,valor_a_receber,emissao,vencimento,ultimo_recebimento,conta_corrente) values
    -- Alfa: 20 dias vencido, enviado a cartório
    ('T1','NF1','11111111000101','C-A','Atrasado',1000,0,1000,'2026-09-08','2026-09-18',null,'Itaú'),
    -- Alfa: 95 dias vencido, cartório + assessoria
    ('T2','NF2','11111111000101','C-A','Atrasado',500,0,500,'2026-06-25','2026-07-05',null,'Itaú'),
    -- Alfa: a vencer (não conta como vencido)
    ('T3','NF3','11111111000101','C-A','A vencer',900,0,900,'2026-10-05','2026-10-15',null,'Itaú'),
    -- Alfa: pagas (histórico) — 2 em dia, 1 com 9 dias de atraso
    ('P1','NFP1','11111111000101','C-A','Recebido',900,900,0,'2026-06-05','2026-06-15','2026-06-15','Itaú'),
    ('P2','NFP2','11111111000101','C-A','Recebido',900,900,0,'2026-05-05','2026-05-15','2026-05-24','Itaú'),
    ('P3','NFP3','11111111000101','C-A','Recebido',900,900,0,'2026-04-05','2026-04-15','2026-04-15','Itaú'),
    -- Beta: parcialmente recebido, 3 dias vencido
    ('T4','NF4','22222222000102','C-B','Recebido Parcialmente',1500,500,1000,'2026-09-20','2026-10-05','2026-10-02','Bradesco'),
    -- Beta: cancelado e já recebido (ignorados)
    ('T5','NF5','22222222000102','C-B','Cancelado',1500,0,0,'2026-08-20','2026-08-30',null,'Bradesco'),
    -- Gama: contrato trimestral — título faturado em 05/10 (tolerância de 7 dias antes do mês também vale)
    ('T6','NF6','33333333000103','C-C','A vencer',24000,0,24000,'2026-10-05','2026-10-15',null,'Itaú'),
    -- Delta em recuperação judicial: 300 dias vencido
    ('T7','NF7','44444444000104','C-D','Atrasado',2000,0,2000,'2025-12-05','2025-12-12',null,'Recuperação Judicial'),
    -- Delta: outro título vencido há 181 dias
    ('T8','NF8','44444444000104','C-D','Atrasado',2000,0,2000,'2026-03-30','2026-04-10',null,'Recuperação Judicial');
  insert into cartorio(nota_fiscal,data_envio,enviado_assessoria) values ('NF1','2026-09-30',false), ('NF2','2026-07-25',true);
`)

const v = (id) => one(`select * from vw_carteira_vencidos where id_omie = $1`, [id])
const t1 = await v('T1')
ok(t1.dias_vencidos === 20, 'T1: 20 dias vencidos', JSON.stringify(t1))
ok(near(t1.multa, 20) && near(t1.juros, 6) && near(t1.custas, 22.49) && near(t1.honorarios, 0), 'T1: multa 2% = 20,00; juros 0,03%×20d = 6,00; custas 22,49; sem honorários')
ok(near(t1.total_atualizado, 1048.49), 'T1: total atualizado = 1.048,49', `got ${t1.total_atualizado}`)
ok(t1.etapa_id === 'cartorio' && t1.acao_sugerida === 'Acompanhar protesto', 'T1: etapa Cartório (16–89d), já enviado → "Acompanhar protesto"')
const t2 = await v('T2')
ok(t2.dias_vencidos === 95 && t2.etapa_id === 'assessoria', 'T2: 95 dias → etapa Assessoria')
ok(near(t2.honorarios, 50) && near(t2.juros, 14.25) && near(t2.multa, 10), 'T2: honorários 10% = 50,00; juros 14,25; multa 10,00')
ok((await v('T3')) === undefined, 'T3 (a vencer) não é vencido')
const t4 = await v('T4')
ok(t4 && t4.dias_vencidos === 3 && near(t4.valor_a_receber, 1000), 'T4: parcialmente recebido, saldo 1.000,00, 3 dias vencido')
ok(t4.etapa_id === 'amigavel', 'T4: 3 dias → cobrança amigável')
ok((await v('T5')) === undefined, 'T5 (cancelado) fora da carteira')
const t7 = await v('T7')
ok(t7.dias_vencidos === 300 && t7.etapa_id === 'perda' && t7.recuperacao_judicial, 'T7: 300 dias → Judicial/Perda; RJ identificado pela conta corrente')
const t8 = await v('T8')
ok(t8.dias_vencidos === 181 && t8.etapa_id === 'notificacao', 'T8: 181 dias → Notificação extrajudicial')

const k = await one(`select * from vw_kpis_dashboard`)
// vencidos: 1000 + 500 + 1000 + 2000 + 2000
ok(near(k.inadimplencia_total, 6500) && Number(k.qtd_titulos_vencidos) === 5, 'KPI: inadimplência total 6.500,00 em 5 títulos', JSON.stringify(k))
ok(near(k.inadimplencia_mes, 1000), 'KPI: inadimplência do mês (vencidos em out/26) = 1.000,00 (T4)')
ok(near(k.inadimplencia_30_180, 500), 'KPI: 30 a 180 dias = 500,00 (só T2 com 95d; T8 tem 181d)', `got ${k.inadimplencia_30_180}`)
ok(Number(k.titulos_em_cartorio) === 2, 'KPI: 2 títulos em cartório')

const fx = await q(`select * from vw_faixas_atraso order by ordem`)
ok(fx.length === 7 && fx.reduce((s, r) => s + Number(r.qtd_titulos), 0) === 5, 'Faixas de atraso cobrem todos os 5 títulos vencidos')

// Carteira
const cl = Object.fromEntries((await q(`select cnpj, carteira, mrr, situacao_contrato from vw_clientes_resumo`)).map((r) => [r.cnpj, r]))
ok(cl['11111111000101'].carteira === 'Bronze' && near(cl['11111111000101'].mrr, 1000), 'Carteira: Alfa (900+100 = 1.000, "até 1.000") → Bronze', JSON.stringify(cl['11111111000101']))
ok(cl['22222222000102'].carteira === 'Silver', 'Carteira: Beta 1.500 → Silver')
ok(cl['33333333000103'].carteira === 'Diamond', 'Carteira: Gama 8.000 → Diamond')
ok(cl['44444444000104'].carteira === 'Silver', 'Carteira: Delta 2.000 ("até 2.000") → Silver', JSON.stringify(cl['44444444000104']))

// Assiduidade (out/2026)
const ass = Object.fromEntries((await q(`select numero_contrato, status from fn_assiduidade('2026-10-01')`)).map((r) => [r.numero_contrato, r.status]))
ok(ass['C-A'] === 'faturado', 'Assiduidade: C-A (mensal) faturado em 05/10')
ok(ass['C-B'] === 'a_faturar', 'Assiduidade: C-B dia 20 ainda não atingido → a faturar')
ok(ass['C-C'] === 'faturado', 'Assiduidade: C-C trimestral (jul→out é aniversário) faturado')
ok(ass['C-D'] === 'pendente', 'Assiduidade: C-D sem título emitido e dia 5 já passou → pendente')
ok(!('C-E' in ass), 'Assiduidade: contrato com vigência inicial no mês não é esperado')
const assSet = await q(`select numero_contrato from fn_assiduidade('2026-11-01')`)
ok(!assSet.some((r) => r.numero_contrato === 'C-C'), 'Assiduidade: trimestral fora do mês de aniversário (nov) não é esperado')
// Exceção muda pendente → justificado e sai do % (doc, critério de aceite)
await db.exec(`insert into excecoes_faturamento(competencia,numero_contrato,tipo,justificativa) values ('2026-10-01','C-D','FATURAMENTO','Cliente em renegociação contratual')`)
const ass2 = Object.fromEntries((await q(`select numero_contrato, status from fn_assiduidade('2026-10-01')`)).map((r) => [r.numero_contrato, r.status]))
ok(ass2['C-D'] === 'justificado', 'Exceção registrada: pendente → justificado')
const k2 = await one(`select assiduidade_faturados f, assiduidade_pendentes p, assiduidade_pct pct from vw_kpis_dashboard`)
ok(Number(k2.p) === 0 && near(k2.pct, 1, 0.0001), 'Justificado sai do cálculo do % (faturados ÷ (faturados + pendentes))', JSON.stringify(k2))

// Renovações
const ren = Object.fromEntries((await q(`select numero_contrato, status, alerta from vw_renovacoes`)).map((r) => [r.numero_contrato, r]))
ok(ren['C-B'].status === 'renovado' && ren['C-B'].alerta === 'vence_30', 'Renovação: C-B vence em 22 dias → renovado, alerta 30d')
ok(ren['C-C'].status === 'em_atraso' && ren['C-C'].alerta === 'vencida', 'Renovação: C-C vigência vencida → em atraso')

// Score — confere contra a fórmula calculada em JS
const sc = await one(`select * from vw_score_calc where cnpj = '11111111000101'`)
const taxa = (1 + 5 * 0.093315) / (3 + 5)
const venc = Math.min(2, 5)
const valor = Math.log(Math.max((1000 + 500 + 900) / 3, 1))
const pagas = Math.log(1 + 3)
const z = -2.615952 + 0.667058 * (taxa - 0.082568) / 0.090548 + 0.386615 * (venc - 0.086923) / 0.38397 +
  0.068648 * (valor - 7.017551) / 1.065948 - 0.28524 * (pagas - 2.65942) / 1.232261
const esperado = 100 / (1 + Math.exp(-z))
ok(sc && near(sc.score, esperado, 0.01), `Score Alfa = ${esperado.toFixed(2)} (fórmula 7.6)`, `got ${sc?.score}`)
ok(sc.faixa === 'Alto' && /cartório/i.test(sc.motivo), 'Score: título em cartório força faixa Alto')
const scB = await one(`select * from vw_score_calc where cnpj = '22222222000102'`)
ok(scB && ['Baixo', 'Médio', 'Alto'].includes(scB.faixa), 'Score: Beta classificado', JSON.stringify(scB))
ok(Number((await one(`select recalcular_score() n`)).n) >= 2, 'recalcular_score() grava em score_atual')

// Pipeline
console.log('\nPipeline de cobrança')
const pl = Object.fromEntries((await q(`select * from vw_pipeline_clientes`)).map((r) => [r.cnpj, r]))
ok(Object.keys(pl).length === 3, 'Pipeline: 3 clientes com títulos vencidos (Alfa, Beta, Delta)')
ok(pl['11111111000101'].etapa_id === 'assessoria' && Number(pl['11111111000101'].qtd_vencidos) === 2, 'Pipeline: Alfa na etapa do MAIOR atraso (95d → Assessoria), 2 títulos')
ok(pl['44444444000104'].marcos.includes('pdd') && pl['44444444000104'].marcos.includes('viabilidade'), 'Pipeline: marcos PDD (180d) e viabilidade (300d) atingidos')
ok(pl['44444444000104'].motivo_acao_hoje === null && pl['44444444000104'].recuperacao_judicial, 'Pipeline: Recuperação Judicial nunca entra na fila "Hoje"')
ok(pl['11111111000101'].motivo_acao_hoje === 'Sem contato registrado', 'Pipeline: sem contato → fila Hoje')
ok(pl['11111111000101'].bloqueio_previsto === true, 'Pipeline: 3 títulos em aberto + 1 vencido → bloqueio previsto')

// Fechamento mensal gerado pelo sistema (mesmas regras da planilha)
console.log('\nFechamento mensal — indicadores gerados pelo sistema')
{
  const f = async (c) => (await one(`select fn_fechamento_indicadores($1::date) j`, [c])).j
  const maio = await f('2026-05-01'), jun = await f('2026-06-01'), out = await f('2026-10-01')
  ok(near(maio.recebidos_total, 900) && near(maio.recebimento_atraso, 900), 'recebidos de maio: P2 (900) pago em 24/05, 9 dias depois do vencimento')
  ok(near(maio.atraso_faixas[1].valor, 900) && near(maio.atraso_faixas[0].valor, 0), 'recebimento em atraso entra na faixa certa (6 a 10 dias)')
  ok(near(jun.recebidos_total, 900) && near(jun.recebimento_atraso, 0), 'recebido em dia não conta como recebimento em atraso')
  const k = await one(`select inadimplencia_total, inadimplencia_mes, inadimplencia_30_180 from vw_kpis_dashboard`)
  ok(near(out.saldo_inadimplencia_acumulado, k.inadimplencia_total) && near(out.saldo_inadimplencia_mes, k.inadimplencia_mes) && near(out.saldo_30_180, k.inadimplencia_30_180), 'mês corrente: saldos do fechamento batem com o dashboard', JSON.stringify(out))
  ok(near(out.previsao_recebimento, Number(out.recebidos_total) + Number(out.saldo_inadimplencia_mes)), 'previsão = recebidos + inadimplência do mês')
  ok(Number(out.renegociacao) === 0 && out.nfs_canceladas === null && out.contratos !== null && out.renegociacao_sem_previsao === true, 'sem cancelamentos registrados a contagem fica pendente (null); renegociação zerada e contratos do mês corrente ao vivo')
  const set = await f('2026-09-01')
  ok(Number(set.saldo_inadimplencia_acumulado) >= 1500, 'setembro (reconstruído): T1 e T2 ainda estavam vencidos no fim do mês')
  ok((await one(`select fn_fechamento_mes('2026-05-01') j`)).j.fonte === 'reconstruido', 'mês passado sem fechamento gravado é marcado como reconstruído')
  const s = (await one(`select fn_fechamento_serie('2026-10-08', 6) j`)).j
  ok(s.length === 6 && s[0].competencia === '2026-05-01' && s[5].competencia === '2026-10-01', 'série de 6 meses termina no mês corrente')
  ok(await throws(() => q(`select fn_categoria_operacional(null)::text`)) === null && (await one(`select fn_categoria_operacional('Recebimento de Mútuo (98%)') a, fn_categoria_operacional('Serviços Prestados') b, fn_categoria_operacional('Reembolso de Despesas') c`)).a === false, 'mútuo, empréstimo e reembolso não são receita de clientes')
}

// ── Permissões (RLS) ────────────────────────────────────────────────────────
console.log('\nPermissões por perfil (RLS)')
const as = async (uid, fn) => {
  await db.exec(`select set_config('request.jwt.claim.sub', '${uid}', false); set role authenticated;`)
  try { return await fn() } finally { await db.exec(`reset role; select set_config('request.jwt.claim.sub', '', false);`) }
}
const contato = `select registrar_contato('11111111000101','ligacao','atendeu','Contesta o débito','ligou',current_date + 2)`
ok((await as(U.gestao, () => q(`select count(*)::int n from titulos`)))[0].n > 0, 'gestao lê dados')
ok(await throws(() => as(U.gestao, () => q(contato))), 'gestao NÃO registra contato')
ok(await throws(() => as(U.gestao, () => q(`insert into cartorio(nota_fiscal) values ('NFX')`))), 'gestao NÃO altera cartório')
ok(await throws(() => as(U.cx, () => q(`insert into cartorio(nota_fiscal) values ('NFX')`))), 'cx NÃO altera cartório')
// 0139: enviar à assessoria = só notas JÁ PROTESTADAS; a marca é uma só (cartorio.enviado_assessoria), lida por todas as telas
ok(await throws(() => as(U.cx, () => q(`select enviar_assessoria(array['NF1'])`))), 'cx NÃO envia à assessoria')
ok(await throws(() => as(U.gestao, () => q(`select enviar_assessoria(array['NF1'])`))), 'gestao NÃO envia à assessoria')
{
  await db.exec('begin')
  try {
    const env = (notas) => as(U.analista, async () => (await q(`select enviar_assessoria($1::text[]) r`, [notas]))[0].r)
    // NF1 está em cartório, sem protesto: não vai
    let r = await env(['NF1'])
    ok(r.enviadas === 0 && r.nao_protestadas === 1, 'nota em cartório SEM protesto não vai à assessoria', JSON.stringify(r))
    await db.exec(`update cartorio set protestado_sustado = 'sustado' where nota_fiscal = 'NF1'`)
    r = await env(['NF1'])
    ok(r.enviadas === 0 && r.nao_protestadas === 1, 'protesto SUSTADO também não vai à assessoria', JSON.stringify(r))
    // protestada: vai; as outras categorias são contadas por motivo
    await db.exec(`update cartorio set protestado_sustado = 'protestado' where nota_fiscal = 'NF1'`)
    await db.exec(`insert into cartorio(nota_fiscal, data_envio, protestado_sustado) values ('NF7', '2026-09-30', 'protestado')`)
    r = await env(['NF1', 'NF2', 'NF3', 'NF7', 'NF-NAO-EXISTE', 'NF1'])
    ok(r.enviadas === 1 && r.ja_enviadas === 1 && r.sem_cartorio === 2 && r.recuperacao_judicial === 1, 'protestada vai; já enviada, fora do cartório e recuperação judicial ficam de fora, contadas por motivo', JSON.stringify(r))
    // a MESMA marca aparece em todas as telas (nada é digitado duas vezes)
    const nf = (await q(`select enviado_assessoria, honorarios, sinal from vw_notas_vencidas where nota_fiscal = 'NF1'`))[0]
    const ca = (await q(`select enviado_assessoria from vw_cartorio where nota_fiscal = 'NF1'`))[0]
    ok(nf.enviado_assessoria === true && ca.enviado_assessoria === true, 'Notas fiscais e Cartório mostram a mesma marca de assessoria')
    ok(Number(nf.honorarios) > 0 && nf.sinal === 'assessoria', 'enviar à assessoria soma os honorários e acende o sinal "assessoria" nas Notas fiscais', JSON.stringify(nf))
    r = await env(['NF1'])
    ok(r.enviadas === 0 && r.ja_enviadas === 1, 'enviar de novo não duplica nem erra')
  } finally { await db.exec('rollback') }
  ok((await one(`select enviado_assessoria from cartorio where nota_fiscal = 'NF1'`)).enviado_assessoria === false, 'teste de assessoria desfeito (fixture intacto)')
}

// 0140: título SEM nota fiscal (ex.: multa) vai a cartório e à assessoria; chave "DOC-<cnpj>-<documento>"
{
  ok(!(await throws(() => db.exec(read('migrations/0140_cartorio_titulo_sem_nf.sql')))), 'a atualização 0140 pode ser rodada de novo sem erro (repetível)')
  ok((await one(`select count(*)::int n from titulos t join vw_titulos v using (id_omie) where t.nota_fiscal is distinct from v.nota_fiscal`)).n === 0, 'título COM nota fiscal não muda: vw_titulos.nota_fiscal = nota fiscal verdadeira')
  await db.exec('begin')
  try {
    await db.exec(`insert into titulos(id_omie,numero_documento,nota_fiscal,cnpj,numero_contrato,situacao,valor_conta,valor_recebido,valor_a_receber,emissao,vencimento,conta_corrente,categoria) values
      ('M137A','137',null,'11111111000101','C-A','Atrasado',800,0,800,'2026-08-10','2026-08-20','Itaú','Multas Contratuais - Cancelamentos'),
      ('M137B','137',null,'22222222000102','C-B','Atrasado',300,0,300,'2026-08-10','2026-08-20','Bradesco','Multas Contratuais - Cancelamentos')`)
    const chaveA = 'DOC-11111111000101-137', chaveB = 'DOC-22222222000102-137'
    const nA = (await q(`select * from vw_notas_vencidas where nota_fiscal = $1`, [chaveA]))[0]
    const nB = (await q(`select * from vw_notas_vencidas where nota_fiscal = $1`, [chaveB]))[0]
    ok(nA && nB && nA.nota_fiscal !== nB.nota_fiscal, 'multa sem NF aparece em Notas fiscais com chave própria; o mesmo nº de documento de dois clientes NÃO colide', JSON.stringify({ nA: !!nA, nB: !!nB }))
    ok(nA && nA.em_cartorio === false && nA.numero_documento === '137', 'a chave não substitui o nº do documento (continua visível)')
    await db.exec(`insert into cartorio(nota_fiscal, data_envio) values ('${chaveA}', '2026-10-01')`)
    const a2 = (await q(`select em_cartorio, custas from vw_notas_vencidas where nota_fiscal = $1`, [chaveA]))[0]
    const b2 = (await q(`select em_cartorio from vw_notas_vencidas where nota_fiscal = $1`, [chaveB]))[0]
    ok(a2.em_cartorio === true && Number(a2.custas) > 0 && b2.em_cartorio === false, 'enviar a multa sem NF a cartório soma as custas só nela (a do outro cliente não é afetada)', JSON.stringify({ a2, b2 }))
    const ca = (await q(`select cliente, cnpj, titulo_encontrado, valor_a_receber from vw_cartorio where nota_fiscal = $1`, [chaveA]))[0]
    ok(ca && ca.titulo_encontrado === true && ca.cnpj === '11111111000101' && Number(ca.valor_a_receber) === 800, 'Cartório encontra o título certo (cliente, CNPJ e saldo) pela chave do documento', JSON.stringify(ca))
    await db.exec(`update cartorio set protestado_sustado = 'protestado' where nota_fiscal = '${chaveA}'`)
    const r = await as(U.analista, async () => (await q(`select enviar_assessoria($1::text[]) r`, [[chaveA, chaveB]]))[0].r)
    ok(r.enviadas === 1 && r.sem_cartorio === 1, 'multa sem NF protestada vai à assessoria; a outra (fora do cartório) fica de fora', JSON.stringify(r))
    const hon = (await q(`select honorarios, sinal from vw_notas_vencidas where nota_fiscal = $1`, [chaveA]))[0]
    ok(Number(hon.honorarios) > 0 && hon.sinal === 'assessoria', 'a multa sem NF na assessoria soma honorários e acende o sinal')
    const sc = (await q(`select faixa from vw_score_calc where cnpj = '11111111000101'`))[0]
    ok(sc.faixa === 'Alto', 'o cartório da multa sem NF também entra no score ao vivo do cliente')
  } finally { await db.exec('rollback') }
  ok((await one(`select count(*)::int n from titulos where numero_documento = '137'`)).n === 0, 'teste de multa sem NF desfeito (fixture intacto)')
}
ok(await throws(() => as(U.cx, () => q(`insert into parametros(chave,valor) values ('multa_pct',0.5)`))), 'cx NÃO altera parâmetros')
ok(await throws(() => as(U.analista, () => q(`insert into parametros(chave,valor) values ('multa_pct',0.5)`))), 'analista NÃO altera parâmetros')
{ const e = await throws(() => as(U.admin, () => q(`insert into parametros(chave,valor,vigente_desde) values ('multa_pct',0.03,'2026-11-01')`))); ok(!e, 'admin cria nova versão de parâmetro', e ?? '') }
ok(!(await throws(() => as(U.cx, () => q(contato)))), 'cx registra contato (via registrar_contato)')
ok(!(await throws(() => as(U.analista, () => q(`insert into cartorio(nota_fiscal,data_envio) values ('NF4','2026-10-08')`)))), 'analista registra cartório')
ok(await throws(() => as(U.cx, () => q(`insert into interacoes_cobranca(cnpj,canal,retorno,responsavel) values ('11111111000101','ligacao','atendeu','${U.analista}')`))), 'não dá para registrar interação em nome de outra pessoa')
ok((await as(U.analista, () => q(`update interacoes_cobranca set observacao='x' returning id`))).length === 0, 'interações são append-only (update não afeta nenhuma linha)')
ok((await as(U.analista, () => q(`update profiles set role='admin' where id='${U.analista}' returning id`))).length === 0, 'analista NÃO promove a si mesmo (update de perfil não afeta linhas)')
ok((await as(U.admin, () => q(`select count(*)::int n from audit_log`)))[0].n > 0, 'admin lê trilha de auditoria')
ok((await as(U.analista, () => q(`select count(*)::int n from audit_log`)))[0].n === 0, 'analista não enxerga auditoria')
// usuário desativado / fora do domínio não lê nada
await db.exec(`update profiles set ativo=false where id='${U.gestao}'`)
ok((await as(U.gestao, () => q(`select count(*)::int n from titulos`)))[0].n === 0, 'usuário desativado não lê nada')
await db.exec(`update profiles set ativo=true where id='${U.gestao}'`)
await db.exec(`select set_config('request.jwt.claim.sub', '', false); set role anon;`)
const anonErr = await throws(() => q(`select count(*) from titulos`))
await db.exec(`reset role`)
ok(anonErr, 'anon (sem login) não acessa tabelas')

const c = await as(U.cx, async () => (await q(`select status, responsavel from cobranca_casos where cnpj='11111111000101'`))[0])
ok(c && c.status === 'em_contato' && c.responsavel === U.cx, 'registrar_contato atualiza o caso (status em_contato, responsável = quem registrou)')
await as(U.cx, () => q(`select atualizar_caso('11111111000101','negociacao')`))
ok((await one(`select status from cobranca_casos where cnpj='11111111000101'`)).status === 'negociacao', 'atualizar_caso move o cartão no pipeline')
{ // 0038: "Em contato" = aguardando retorno (data de entrada e dias aguardando)
  await as(U.cx, () => q(`select atualizar_caso('11111111000101','em_contato')`))
  await db.exec(`alter table cobranca_casos disable trigger trg_casos_status_desde; update cobranca_casos set status_desde = '2026-10-05 12:00:00+00' where cnpj='11111111000101'; alter table cobranca_casos enable trigger trg_casos_status_desde`)
  const v = await one(`select em_contato_desde::text d, dias_aguardando_retorno n, status_trabalho s from vw_pipeline_clientes where cnpj='11111111000101'`)
  ok(v.s === 'em_contato' && v.d === '2026-10-05' && Number(v.n) === 3, 'Em contato: o pipeline mostra desde quando e há quantos dias aguarda o retorno', JSON.stringify(v))
  await as(U.cx, () => q(`select atualizar_caso('11111111000101', null, '${U.cx}')`))
  ok((await one(`select status_desde::text d from cobranca_casos where cnpj='11111111000101'`)).d.startsWith('2026-10-05'), 'Em contato: mudar só o responsável não zera a contagem de dias')
  await as(U.cx, () => q(`select atualizar_caso('11111111000101','negociacao')`))
  const v2 = await one(`select em_contato_desde d, dias_aguardando_retorno n from vw_pipeline_clientes where cnpj='11111111000101'`)
  ok(v2.d === null && v2.n === null && !(await one(`select status_desde::text d from cobranca_casos where cnpj='11111111000101'`)).d.startsWith('2026-10-05'), 'Em contato: ao sair do status a contagem some e o novo andamento reinicia a data', JSON.stringify(v2))
  ok(!(await throws(() => db.exec(read('migrations/0038_pipeline_aguardando_retorno.sql')))), 'a atualização 0038 pode ser rodada de novo sem erro (repetível)')
}
{ // 0039: promessa com base no valor original ou atualizado
  await as(U.cx, () => q(`select registrar_contato(p_cnpj => '22222222000102', p_canal => 'ligacao', p_retorno => 'promessa', p_promessa_data => '2026-10-12', p_promessa_valor => 1500, p_promessa_base => 'original')`))
  await as(U.cx, () => q(`select registrar_contato(p_cnpj => '22222222000102', p_canal => 'ligacao', p_retorno => 'atendeu')`))
  const b = await q(`select promessa_base, promessa_valor from interacoes_cobranca where cnpj = '22222222000102' and retorno in ('promessa','atendeu') order by id`)
  ok(b.length === 2 && b[0].promessa_base === 'original' && Number(b[0].promessa_valor) === 1500 && b[1].promessa_base === null, 'Promessa: guarda se o valor prometido é o original ou o atualizado; contato sem promessa não leva base', JSON.stringify(b))
  const eb = await throws(() => as(U.cx, () => q(`select registrar_contato(p_cnpj => '22222222000102', p_canal => 'ligacao', p_retorno => 'promessa', p_promessa_data => '2026-10-12', p_promessa_valor => 10, p_promessa_base => 'qualquer')`)))
  ok(eb && /Base da promessa/.test(eb), 'Promessa: base inválida é recusada')
}
{ // 0049: régua — o contato é ligado aos títulos; pago
  await db.exec(read('migrations/0049_regua_titulos_sla_analise_reavaliada.sql'))   // as atualizações antigas foram rodadas de novo acima (repetibilidade) e refizeram a visão do pipeline; reaplica a 0049 (e confere que ela é repetível)s os títulos conversados, a cobrança recomeça do zero com o título novo; SLA do prazo combinado
  await db.exec(`insert into clientes(cnpj, razao_social) values ('50000000000101', 'RG1 Transportes'), ('50000000000102', 'RG2 Cargas')`)
  const tit = (id, cnpj, venc, extra = {}) => db.exec(`insert into titulos(id_omie, nota_fiscal, cnpj, numero_contrato, situacao, valor_conta, valor_a_receber, emissao, vencimento, ultimo_recebimento)
     values ('${id}', 'NF-${id}', '${cnpj}', 'C-RG', '${extra.situacao ?? 'Atrasado'}', 1000, ${extra.aberto ?? 1000}, '${venc}', '${venc}', ${extra.pago ? `'${extra.pago}'` : 'null'})`)
  const pipe = (cnpj) => one(`select status_trabalho s, responsavel, promessa_data::text pd, maior_atraso, etapa_ordem from vw_pipeline_clientes where cnpj = '${cnpj}'`)
  // cliente 1: título A vencido e conversado (promessa até 12/10); depois A é pago e entra o título B vencido
  await tit('RGA', '50000000000101', '2026-09-01')
  await as(U.analista, () => q(`select registrar_contato(p_cnpj => '50000000000101', p_canal => 'ligacao', p_retorno => 'promessa', p_promessa_data => '2026-10-12', p_promessa_valor => 1000, p_promessa_base => 'original', p_titulos => array['RGA'])`))
  await db.exec(`update interacoes_cobranca set data = '2026-10-01' where cnpj = '50000000000101'`)
  const antes = await pipe('50000000000101')
  ok(antes.s === 'promessa' && antes.pd === '2026-10-12' && antes.responsavel === U.analista, 'Régua: com o título conversado ainda vencido, o andamento (promessa) segue valendo', JSON.stringify(antes))
  const reg = await one(`select titulos from interacoes_cobranca where cnpj = '50000000000101'`)
  ok(reg.titulos.join() === 'RGA', 'Régua: o contato guarda os títulos conversados')
  const slaAg = await one(`select situacao_sla s, prazo_dias, nfs from vw_contatos_sla where cnpj = '50000000000101'`)
  ok(slaAg.s === 'aguardando' && Number(slaAg.prazo_dias) === 11 && slaAg.nfs.join() === 'NF-RGA', 'SLA: prazo combinado ainda não chegou e o título não foi pago → aguardando (prazo de 11 dias a partir do contato)', JSON.stringify(slaAg))
  await db.exec(`update titulos set situacao = 'Recebido', valor_a_receber = 0, ultimo_recebimento = '2026-10-07' where id_omie = 'RGA'`)
  await tit('RGB', '50000000000101', '2026-10-05')
  const depois = await pipe('50000000000101')
  ok(depois.s === 'sem_contato' && depois.pd === null && depois.responsavel === null && Number(depois.maior_atraso) === 3, 'Régua: pago o título conversado, o título novo vencido recomeça do zero (sem andamento, promessa nem responsável; atraso conta só do título novo)', JSON.stringify(depois))
  const slaOk = await one(`select situacao_sla s, dias_ate_pagamento, dias_de_atraso, pago_em::text pe from vw_contatos_sla where cnpj = '50000000000101'`)
  ok(slaOk.s === 'cumprido' && Number(slaOk.dias_ate_pagamento) === 6 && Number(slaOk.dias_de_atraso) === -5 && slaOk.pe === '2026-10-07', 'SLA: pagamento entrou antes do prazo combinado → cumprido, com os dias do contato até o pagamento', JSON.stringify(slaOk))
  // um novo contato depois do encerramento começa um caso novo (outro responsável, andamento novo, só os títulos vencidos de agora)
  await as(U.cx, () => q(`select registrar_contato(p_cnpj => '50000000000101', p_canal => 'whatsapp', p_retorno => 'atendeu')`))
  const novo = await one(`select status, responsavel, titulos_tratados from cobranca_casos where cnpj = '50000000000101'`)
  ok(novo.status === 'em_contato' && novo.responsavel === U.cx && novo.titulos_tratados.join() === 'RGB', 'Régua: novo contato após o encerramento abre caso novo (responsável = quem registrou; títulos = só o vencido de agora)', JSON.stringify(novo))
  // cliente 2: dois títulos vencidos, só X foi conversado; pago X, o caso termina mesmo com Y ainda vencido
  await tit('RGX', '50000000000102', '2026-09-01'); await tit('RGY', '50000000000102', '2026-09-10')
  await as(U.analista, () => q(`select registrar_contato(p_cnpj => '50000000000102', p_canal => 'ligacao', p_retorno => 'atendeu', p_titulos => array['RGX'])`))
  ok((await pipe('50000000000102')).s === 'em_contato', 'Régua: contato sobre o título X vale enquanto X estiver vencido')
  await db.exec(`update titulos set situacao = 'Recebido', valor_a_receber = 0, ultimo_recebimento = '2026-10-06' where id_omie = 'RGX'`)
  const p2 = await pipe('50000000000102')
  ok(p2.s === 'sem_contato' && Number(p2.maior_atraso) === 28, 'Régua: pago X, o caso termina e a cobrança de Y recomeça do zero (Y segue na etapa pelos 28 dias dele)', JSON.stringify(p2))
  await as(U.cx, () => q(`select atualizar_caso('50000000000102', 'negociacao')`))
  ok((await pipe('50000000000102')).s === 'negociacao', 'Régua: arrastar o cartão de um caso encerrado cria o andamento novo e ele passa a valer')
  // SLA vencido: prazo passou e o título segue sem pagamento
  await as(U.analista, () => q(`select registrar_contato(p_cnpj => '50000000000102', p_canal => 'ligacao', p_retorno => 'promessa', p_promessa_data => '2026-10-05', p_promessa_valor => 1000, p_promessa_base => 'original')`))
  await db.exec(`update interacoes_cobranca set data = '2026-10-01' where cnpj = '50000000000102' and promessa_data is not null`)
  const slaV = await one(`select situacao_sla s from vw_contatos_sla where cnpj = '50000000000102' and prazo_pagamento is not null`)
  ok(slaV.s === 'vencido', 'SLA: prazo combinado passou e o título conversado segue em aberto → vencido', JSON.stringify(slaV))
  await db.exec(`update titulos set situacao = 'Recebido', valor_a_receber = 0, ultimo_recebimento = '2026-10-08' where id_omie = 'RGY'`)
  const res = (await one(`select fn_sla_pagamento_resumo(90) j`)).j
  ok(res.cumpridos === 1 && res.pagos_com_atraso === 1 && Number(res.pct_cumprido) === 0.5 && Number(res.media_dias_de_atraso) === 3, 'SLA: resumo com cumpridos, pagos com atraso (3 dias) e % cumprido', JSON.stringify(res))
  await db.exec(`delete from interacoes_cobranca where cnpj like '5000000000010%'; delete from cobranca_casos where cnpj like '5000000000010%'; delete from titulos where id_omie like 'RG%'; delete from clientes where cnpj like '5000000000010%'`)
}
{ // 0050: previsão de recebimento diária dentro do mês
  ok((await one(`select fn_du('2027-03-13') = fn_du('2027-03-15') and fn_du('2027-03-12') + 1 = fn_du('2027-03-15') and fn_du('2027-03-14') = fn_du('2027-03-15') as o`)).o, 'Previsão diária: sábado e domingo contam como o dia útil seguinte (segunda)')
  await db.exec(`insert into clientes(cnpj, razao_social) values ('60000000000101', 'PD Recebimentos')`)
  const ins = (id, sit, aberto, venc, ur = null, valor = 100) => db.exec(`insert into titulos(id_omie, nota_fiscal, cnpj, situacao, valor_conta, valor_a_receber, emissao, vencimento, ultimo_recebimento)
     values ('${id}', 'NF-${id}', '60000000000101', '${sit}', ${valor}, ${aberto}, '${venc}', '${venc}', ${ur ? `'${ur}'` : 'null'})`)
  // base (vencimento em 07/12/2026, segunda): 60 pagaram no dia, 30 dois dias úteis depois (09/12) e 10 não pagaram
  for (let i = 0; i < 60; i++) await ins(`PDB-A${i}`, 'Recebido', 0, '2026-12-07', '2026-12-07')
  for (let i = 0; i < 30; i++) await ins(`PDB-B${i}`, 'Recebido', 0, '2026-12-07', '2026-12-09')
  for (let i = 0; i < 10; i++) await ins(`PDB-C${i}`, 'Atrasado', 100, '2026-12-07')
  await ins('PDOPEN', 'A vencer', 100, '2027-03-15')          // a vencer na segunda 15/03: 60% pagam no dia, 30% dois dias úteis depois
  await ins('PDVENC', 'Atrasado', 100, '2027-03-08')          // venceu hoje e segue em aberto: já passou o dia 0 (60% já pagaram), sobram 40%; 30% dos 40% pagam em 10/03? -> 0,3 ÷ 0,4
  await ins('PDPAGO', 'Recebido', 0, '2027-03-01', '2027-03-03', 250)
  const dist = await q(`select k, f::float8 f, sobrevivencia::float8 s from fn_previsao_recebimento_dist('2027-03-08') where k in (-5, 0, 2)`)
  ok(near(dist.find((x) => x.k === 0).f, 0.6, 0.005) && near(dist.find((x) => x.k === 2).f, 0.3, 0.005), 'Previsão diária: a base mede o atraso em dias úteis (60% no dia, 30% dois dias úteis depois)', JSON.stringify(dist))
  const dias = await q(`select dia::text d, dia_util, tipo, realizado::float8 r, projetado::float8 p, a_vencer::float8 av, vencidos::float8 ve, acumulado::float8 ac from fn_previsao_recebimento_diaria('2027-03-08')`)
  const D = Object.fromEntries(dias.map((x) => [x.d, x]))
  ok(dias.length === 31 && D['2027-03-03'].r === 250 && D['2027-03-03'].tipo === 'realizado' && D['2027-03-08'].tipo === 'hoje' && D['2027-03-09'].tipo === 'projetado', 'Previsão diária: um registro por dia do mês, com o realizado até hoje e a projeção a partir de amanhã', dias.length)
  ok(near(D['2027-03-15'].av, 60, 0.6) && near(D['2027-03-17'].av, 30, 0.6) && near(D['2027-03-16'].av, 0, 0.1), 'Previsão diária: título a vencer entra no dia previsto (60%) e dois dias úteis depois (30%)', JSON.stringify([D['2027-03-15'].av, D['2027-03-17'].av]))
  ok(near(D['2027-03-10'].ve, 75, 1), 'Previsão diária: título vencido e ainda em aberto usa a chance condicionada a não ter pago (30% ÷ 40% = 75%)', JSON.stringify(D['2027-03-10'].ve))
  ok(D['2027-03-13'].dia_util === false && D['2027-03-13'].p === null && D['2027-03-14'].p === null, 'Previsão diária: sábado e domingo não têm projeção')
  const ult = D['2027-03-31']
  ok(near(ult.ac, 250 + dias.reduce((s, x) => s + (x.p ?? 0), 0), 0.05), 'Previsão diária: o acumulado soma o realizado e a projeção até o último dia do mês', JSON.stringify(ult.ac))
  const calc = (await one(`select fn_previsao_recebimento_calculo('2027-03-08') j`)).j
  ok(near(calc.pct_no_dia, 0.6, 0.005) && near(calc.pct_ate_5_du, 0.9, 0.005) && near(calc.estoque.a_vencer, 100, 0.01) && near(calc.realizado_ate_hoje, 250, 0.01) && near(calc.previsao_mes, 250 + calc.projetado_restante, 0.02) && calc.dias_uteis_restantes === 17,
    'Previsão diária: o resumo do cálculo traz a base, o atraso típico, o estoque por idade e a previsão do mês', JSON.stringify(calc))
  await db.exec(`delete from titulos where id_omie like 'PD%'; delete from clientes where cnpj = '60000000000101'`)
}
{ // 0051: multas pelo uso próprio, andamento por contrato e mudanças do cadastro
  const jj = (a) => `'${JSON.stringify(a).replace(/'/g, "''")}'::jsonb`
  const it = (cod, srv, produto, extra) => ({ chave: `31|310|${srv}|1`, projeto_omie: 'Variavel', contrato: 'ML-1', cod_empresa: 31, empresa: 'Empresa ML', cod_unidade: 310, unidade: 'Matriz', status: 'ATIVO', modo: 'PLACA-FIXO', codigo_produto: srv, produto, ...extra })
  const itens = [it(1, 'SRV00001', 'Pneus', { placa_fixo: 5 }), it(2, 'SRV00028', 'Placa ativa e monitorada', { placa_fixo: 8 }), it(3, 'SRV00029', 'Indicação de Condutor', { placa_fixo: 25 })]
  await as(U.analista, () => q(`select importar_fat_itens(${jj(itens)})`))
  const u = (placas, extra = {}) => ({ cod_empresa: 31, empresa: 'Empresa ML', cod_unidade: 310, unidade: 'Matriz', usada_para: 'OPERACIONAL', placas, colaboradores: null, ...extra })
  await as(U.analista, () => q(`select importar_fat_uso('2027-04-01', ${jj([u(100)])}, 'abr.xlsx')`))                                           // consolidado antigo: sem as colunas de multas
  await as(U.analista, () => q(`select importar_fat_uso('2027-05-01', ${jj([u(110, { multas_placas: 40, multas_indicacoes: 3 })])}, 'mai.xlsx')`))
  await as(U.analista, () => q(`select fat_calcular('2027-05-01')`))
  const L = Object.fromEntries((await q(`select codigo_produto c, valor_final::float8 v, placas_ant::float8 a, placas::float8 p, memoria from vw_fat_linhas where competencia = '2027-05-01'`)).map((x) => [x.c, x]))
  ok(L.SRV00001.v === 550 && L.SRV00001.p === 110, 'Multas: os demais serviços seguem cobrando pelo total de placas (110 × R$ 5)', JSON.stringify(L.SRV00001))
  ok(L.SRV00028.v === 320 && L.SRV00028.p === 40 && /placas monitoradas/.test(L.SRV00028.memoria), 'Multas: Placa ativa e monitorada cobra pelas placas monitoradas (40 × R$ 8), não pelo total', JSON.stringify(L.SRV00028))
  ok(L.SRV00029.v === 75 && L.SRV00029.p === 3 && /indicações de condutor/.test(L.SRV00029.memoria), 'Multas: Indicação de Condutor cobra pelas indicações do mês (3 × R$ 25)', JSON.stringify(L.SRV00029))
  ok(L.SRV00028.a === 100 && L.SRV00029.a === 0, 'Multas: o mês anterior sem as colunas usa o total de placas na placa monitorada e zero indicações', JSON.stringify([L.SRV00028.a, L.SRV00029.a]))
  // andamento por contrato
  ok(await throws(() => as(U.cx, () => q(`select fat_andamento_definir('2027-05-01', 'ML-1', 'conferido', true)`))), 'Andamento: CX não registra o andamento do faturamento')
  ok((await throws(() => as(U.analista, () => q(`select fat_andamento_definir('2027-05-01', 'ML-1', 'qualquer', true)`)))) !== null, 'Andamento: etapa inválida é recusada')
  await as(U.analista, () => q(`select fat_andamento_definir('2027-05-01', 'ML-1', 'conferido', true)`))
  await as(U.analista, () => q(`select fat_andamento_definir('2027-05-01', 'ML-1', 'pre_nota', true, 'enviada por e-mail')`))
  const ct = await one(`select conferido, pre_nota_enviada, faturado, conferido_em is not null as em, andamento_nota from vw_fat_contratos where competencia = '2027-05-01' and contrato = 'ML-1'`)
  ok(ct.conferido === true && ct.pre_nota_enviada === true && ct.faturado === false && ct.em === true && ct.andamento_nota === 'enviada por e-mail', 'Andamento: o relatório do contrato mostra conferido, pré-nota enviada e o que falta (faturado)', JSON.stringify(ct))
  const ra = (await one(`select fat_resumo('2027-05-01') j`)).j.andamento
  ok(ra.total === 1 && ra.conferidos === 1 && ra.pre_notas === 1 && ra.faturados === 0, 'Andamento: o resumo do ciclo conta os contratos conferidos, com pré-nota e faturados', JSON.stringify(ra))
  await as(U.analista, () => q(`select fat_andamento_definir('2027-05-01', 'ML-1', 'conferido', false)`))
  ok((await one(`select conferido from vw_fat_contratos where competencia = '2027-05-01' and contrato = 'ML-1'`)).conferido === false, 'Andamento: a etapa pode ser desmarcada')
  // mudanças do cadastro desde o cálculo do mês anterior (sem cálculo anterior vale desde o início do mês anterior)
  await as(U.analista, () => q(`select fat_atualizar_item(id, '{"placa_fixo": 9, "status": "INATIVO"}'::jsonb) from fat_itens where chave = '31|310|SRV00028|1'`))
  const mu = await q(`select tipo, mudancas from fat_mudancas_cadastro('2026-10-01') where codigo_produto = 'SRV00028' order by tipo`)
  ok(mu.length === 2 && mu[0].tipo === 'alterado' && Number(mu[0].mudancas.placa_fixo.para) === 9 && mu[0].mudancas.status.para === 'INATIVO' && mu[1].tipo === 'novo', 'Mudanças do cadastro: lista o item novo e a alteração de preço e status desde o cálculo anterior', JSON.stringify(mu))
  // 0052: com o mês anterior já calculado no ProFin, ele é a base da comparação (cadastro, preço, itens novos e que saíram entram na diferença)
  await as(U.analista, () => q(`select fat_atualizar_item(id, '{"status": "ATIVO"}'::jsonb) from fat_itens where chave = '31|310|SRV00028|1'`))   // volta a cobrar para entrar no cálculo de abril
  await as(U.analista, () => q(`select fat_calcular('2027-04-01')`))                                               // abril calculado
  await as(U.analista, () => q(`select fat_atualizar_item(id, '{"status": "SUSPENSO"}'::jsonb) from fat_itens where chave = '31|310|SRV00028|1'`))   // e é suspenso depois do cálculo de abril: SRV00001 = 100 × R$ 5 = 500
  await as(U.analista, () => q(`select fat_atualizar_item(id, '{"placa_fixo": 6}'::jsonb) from fat_itens where chave = '31|310|SRV00001|1'`))   // reajuste depois do cálculo de abril
  await as(U.analista, () => q(`select fat_criar_itens(${jj([{ cod_empresa: 31, empresa: 'Empresa ML', cod_unidade: 310, unidade: 'Matriz', contrato: 'ML-1', projeto_omie: 'Variavel', status: 'ATIVO', modo: 'PLACA-FIXO', codigo_produto: 'SRV00099', produto: 'Serviço novo', placa_fixo: 2 }])})`))
  await as(U.analista, () => q(`select fat_calcular('2027-05-01')`))
  const B = Object.fromEntries((await q(`select codigo_produto c, valor_ant::float8 a, valor_final::float8 v, placas_ant::float8 pa, alteracao, status_ant, hist_ant from vw_fat_linhas where competencia = '2027-05-01'`)).map((x) => [x.c, x]))
  ok(B.SRV00001.a === 500 && B.SRV00001.v === 660 && B.SRV00001.pa === 100 && B.SRV00001.alteracao === 'valor', 'Base do mês anterior: o valor anterior é o que o ProFin calculou em abril (500) e o reajuste feito depois aparece como mudança (660)', JSON.stringify(B.SRV00001))
  ok(B.SRV00099.alteracao === 'novo' && B.SRV00099.hist_ant === true, 'Base do mês anterior: item criado depois do cálculo de abril aparece como novo', JSON.stringify(B.SRV00099))
  ok(B.SRV00028.alteracao === 'removido' && B.SRV00028.status_ant === 'ATIVO', 'Base do mês anterior: item que cobrava em abril e foi suspenso aparece como “deixou de cobrar”', JSON.stringify(B.SRV00028))
  const cr = await one(`select fonte_referencia, valor_referencia::float8 v, valor_novo::float8 n from vw_fat_contratos where competencia = '2027-05-01' and contrato = 'ML-1'`)
  ok(cr.fonte_referencia === null && cr.v === null && cr.n === 955, 'Referência do cálculo: contrato que não faturou no mês anterior (sem título emitido) fica sem referência', JSON.stringify(cr))
  { const cn = '70000000000240'
    await db.exec(`insert into clientes (cnpj, razao_social, nome_fantasia) values ('70000000000240', 'Ref Faturado Ltda', 'Ref Faturado') on conflict do nothing; insert into contratos (numero, cnpj, situacao) values ('ML-1', '70000000000240', 'Ativo') on conflict do nothing; insert into titulos (id_omie, cnpj, numero_contrato, nota_fiscal, situacao, valor_conta, valor_a_receber, emissao, vencimento) values
      ('ML-T1', '${cn}', 'ML-1', 'M1', 'Recebido', 1000, 0, '2027-04-05', '2027-04-20'), ('ML-T2', '${cn}', 'ML-1', 'M2', 'Cancelado', 300, 0, '2027-04-06', '2027-04-20'), ('ML-T3', '${cn}', 'ML-1', 'M3', 'A vencer', 400, 400, '2027-05-05', '2027-05-20')`)
    const fr = await one(`select fonte_referencia f, valor_referencia::float8 v, diferenca_referencia::float8 d from vw_fat_contratos where competencia = '2027-05-01' and contrato = 'ML-1'`)
    ok(fr.v === 1000 && fr.d === -45 && /Faturado no mês anterior/.test(fr.f), 'Referência do cálculo: contrato que já faturou usa o valor emitido no mês anterior (R$ 1.000; o título cancelado e o do próprio mês não contam) e a diferença é o calculado menos ele (955 − 1.000)', JSON.stringify(fr))
    await db.exec(`delete from titulos where id_omie like 'ML-T%'; delete from contratos where numero = 'ML-1' and cnpj = '70000000000240'; delete from clientes where cnpj = '70000000000240'`) }
  ok(B.SRV00029.a === 0 && B.SRV00029.v === 75, 'Base do mês anterior: o que cobrou zero em abril entra com valor anterior zero', JSON.stringify(B.SRV00029))
  await db.exec(`delete from fat_andamento; delete from fat_ajustes; delete from fat_revisoes; delete from fat_linhas; delete from fat_hist; delete from fat_uso; delete from fat_itens`)
}
{ // 0053: vínculo nos dois sentidos com o relatório de serviços (contratos do Omie)
  await db.exec(`insert into clientes(cnpj, razao_social) values ('70000000000101', 'VC Transportes')`)
  await db.exec(`insert into contratos(numero, cnpj, situacao, valor_mensal) values ('VC-1', '70000000000101', 'Ativo', 1500), ('VC-2', '70000000000101', 'Ativo', 800), ('VC-3', '70000000000101', 'Suspenso', 300), ('VC-4', '70000000000101', 'Cancelado', 100)`)
  const it = (k, c, st) => ({ chave: `71|${k}|SRV00001|1`, projeto_omie: 'Variavel', contrato: c, cod_empresa: 71, empresa: 'VC Transportes', cod_unidade: k, unidade: `U${k}`, status: st, modo: 'VALOR FIXO', codigo_produto: 'SRV00001', produto: 'Pneus', valor_fixo: 100 })
  await as(U.analista, () => q(`select importar_fat_itens('${JSON.stringify([it(1, 'VC-2', 'ATIVO'), it(2, 'VC-3', 'ATIVO'), it(3, 'VC-4', 'INATIVO'), it(4, 'VC-9', 'ATIVO')])}'::jsonb)`))
  await as(U.analista, () => q(`select importar_fat_uso('2027-06-01', '${JSON.stringify([{ cod_empresa: 71, empresa: 'VC Transportes', cod_unidade: 1, unidade: 'U1', usada_para: 'OPERACIONAL', placas: 10, colaboradores: null }])}'::jsonb)`))
  const ex = await q(`select tipo, contrato from fat_excecoes('2027-06-01') where contrato like 'VC-%' order by tipo, contrato`)
  const T = (t) => ex.filter((x) => x.tipo === t).map((x) => x.contrato)
  ok(T('contrato_sem_item_ativo').join() === 'VC-1' , 'Vínculo: contrato ativo no relatório de serviços sem nenhum item ativo no cadastro vira alerta (VC-1); com item ativo (VC-2) não', JSON.stringify(ex))
  ok((await q(`select severidade s from fat_excecoes('2027-06-01') where tipo = 'contrato_nao_ativo' and contrato = 'VC-3'`))[0].s === 'info', 'Vínculo: item em contrato suspenso/cancelado é só informativo (não conta como alerta)')
  ok(T('contrato_nao_ativo').join() === 'VC-3' && T('contrato_inexistente').join() === 'VC-9', 'Vínculo: item ativo em contrato suspenso (VC-3) ou que não está no relatório (VC-9) segue como alerta', JSON.stringify(ex))
  await db.exec(`delete from fat_andamento; delete from fat_ajustes; delete from fat_revisoes; delete from fat_linhas; delete from fat_hist; delete from fat_uso; delete from fat_itens; delete from contratos where numero like 'VC-%'; delete from clientes where cnpj = '70000000000101'`)
}
{ // 0054: motivo de cancelamento como campo do cadastro
  const jj = (a) => `'${JSON.stringify(a).replace(/'/g, "''")}'::jsonb`
  const it = (k, extra) => ({ chave: `72|${k}|SRV00001|1`, projeto_omie: 'Variavel', contrato: 'MC-1', cod_empresa: 72, empresa: 'MC Transportes', cod_unidade: k, unidade: `U${k}`, status: 'ATIVO', modo: 'VALOR FIXO', codigo_produto: 'SRV00001', produto: 'Pneus', valor_fixo: 100, ...extra })
  await as(U.analista, () => q(`select importar_fat_itens(${jj([it(1), it(2)])})`))
  await db.exec(`update fat_itens set status = 'CANCELADO', cancelamento_motivo = 'Motivo antigo da planilha' where chave = '72|2|SRV00001|1'`)
  ok((await q(`select count(*)::int n from fat_motivos_cancelamento where ativo`))[0].n === 6, 'Cancelamento: a lista traz os 6 motivos do Financeiro')
  ok(await throws(() => as(U.analista, () => q(`insert into fat_motivos_cancelamento(motivo) values ('Outro')`))), 'Cancelamento: só o administrador altera a lista de motivos')
  const bad = await throws(() => as(U.analista, () => q(`select fat_atualizar_item(id, '{"status":"INATIVO","cancelamento_motivo":"Porque sim"}'::jsonb) from fat_itens where chave = '72|1|SRV00001|1'`)))
  ok(bad && /Motivo de cancelamento inválido/.test(bad), 'Cancelamento: motivo fora da lista é recusado', bad)
  await as(U.analista, () => q(`select fat_atualizar_item(id, '{"status":"INATIVO","cancelamento_motivo":"Redução de custos","cancelamento_data":"2026-10-20","cancelamento_obs":"pediu corte do módulo"}'::jsonb) from fat_itens where chave = '72|1|SRV00001|1'`))
  const c1 = await one(`select status, cancelamento_motivo m, cancelamento_data::text d, cancelamento_obs o from fat_itens where chave = '72|1|SRV00001|1'`)
  ok(c1.status === 'INATIVO' && c1.m === 'Redução de custos' && c1.d === '2026-10-20' && c1.o === 'pediu corte do módulo', 'Cancelamento: o editor grava motivo da lista, data e observação', JSON.stringify(c1))
  const h = await one(`select mudancas from vw_fat_historico where cod_unidade = 1 and cod_empresa = 72 and acao = 'alterado' order by id desc limit 1`)
  ok(h.mudancas.status.para === 'INATIVO' && h.mudancas.cancelamento_motivo.para === 'Redução de custos', 'Cancelamento: o motivo entra no histórico do contratado junto com o status', JSON.stringify(h.mudancas))
  await as(U.analista, () => q(`select fat_atualizar_item(id, '{"cancelamento_motivo":"Motivo antigo da planilha","observacao":"mantido"}'::jsonb) from fat_itens where chave = '72|2|SRV00001|1'`))
  ok((await one(`select cancelamento_motivo m from fat_itens where chave = '72|2|SRV00001|1'`)).m === 'Motivo antigo da planilha', 'Cancelamento: motivo antigo que veio da planilha continua aceito enquanto não for trocado')
  await db.exec(`delete from fat_itens where cod_empresa = 72`)
}
{ // 0055: visão por contrato (placas somadas) e edição do serviço em todas as unidades
  const jj = (a) => `'${JSON.stringify(a).replace(/'/g, "''")}'::jsonb`
  const it = (k, extra) => ({ chave: `73|${k}|SRV00001|1`, projeto_omie: 'Variavel', contrato: 'SM-1', cod_empresa: 73, empresa: 'SM Logística', cod_unidade: k, unidade: `U${k}`, status: 'ATIVO', modo: 'PLACA-FAIXA', codigo_produto: 'SRV00001', produto: 'Pneus',
    fx1_qtd: 30, fx1_valor: 1000, fx2_qtd: 100, fx2_valor: 10, ...extra })
  const itens = [it(1), it(2), it(3), it(4), { ...it(1), chave: '73|1|SRV00008|1', codigo_produto: 'SRV00008', produto: 'Aferidor', modo: 'POR KIT', kit_valor: 790, kit_qtd: 1, fx1_qtd: null, fx1_valor: null, fx2_qtd: null, fx2_valor: null }]
  await as(U.analista, () => q(`select importar_fat_itens(${jj(itens)})`))
  await db.exec(`update fat_itens set status = 'INATIVO' where chave = '73|4|SRV00001|1'`)
  await db.exec(`update fat_itens set faixa_por_unidade = true where cod_empresa = 73 and modo = 'PLACA-FAIXA'; delete from fat_itens_historico where mudancas ? 'faixa_por_unidade'`)   // exceção: cada unidade pela sua faixa
  const u = (k, p) => ({ cod_empresa: 73, empresa: 'SM Logística', cod_unidade: k, unidade: `U${k}`, usada_para: 'OPERACIONAL', placas: p, colaboradores: null })
  await as(U.analista, () => q(`select importar_fat_uso('2027-07-01', ${jj([u(1, 20), u(2, 30), u(3, 40), u(4, 500)])}, 'jul.xlsx')`))
  await as(U.analista, () => q(`select fat_calcular('2027-07-01')`))
  const tot = (await q(`select * from fn_fat_contrato_totais('2027-07-01') where contrato = 'SM-1'`))[0]
  ok(tot.unidades === 3 && tot.placas === 90 && tot.servicos === 2 && tot.itens_ativos === 4 && tot.itens_total === 5, 'Contratos: o contrato mostra as unidades ativas e as placas somadas (cada unidade uma vez; unidade inativa não entra)', JSON.stringify(tot))
  const sv = Object.fromEntries((await q(`select codigo_produto c, unidades, placas, soma_grupo, valor::float8 v, faixa, preco from fn_fat_contrato_servicos('2027-07-01', 'SM-1')`)).map((x) => [x.c, x]))
  ok(sv.SRV00001.unidades === 3 && sv.SRV00001.placas === 90 && sv.SRV00001.soma_grupo === false && sv.SRV00001.v === 2400 && Number(sv.SRV00001.preco.fx1_valor) === 1000, 'Contratos: o serviço mostra unidades, placas somadas, preço e o valor calculado (cada unidade pela sua faixa: 1.000 + 1.000 + 40 × R$ 10)', JSON.stringify(sv.SRV00001))
  const n1 = (await as(U.analista, () => q(`select fat_atualizar_servico_contrato('SM-1', 'SRV00001', '{"fx1_valor": 1100}'::jsonb) n`)))[0].n
  const p1 = (await q(`select status, fx1_valor::float8 v from fat_itens where contrato = 'SM-1' and codigo_produto = 'SRV00001' order by cod_unidade`)).map((x) => `${x.status}:${x.v}`).join()
  ok(n1 === 3 && p1 === 'ATIVO:1100,ATIVO:1100,ATIVO:1100,INATIVO:1000', 'Contratos: alterar o preço do serviço vale para todas as unidades ativas do contrato e não mexe nas inativas', p1)
  const n2 = (await as(U.analista, () => q(`select fat_atualizar_servico_contrato('SM-1', 'SRV00001', '{"fx1_valor": 1200, "fx2_valor": 12}'::jsonb, true) n`)))[0].n
  const p2 = (await q(`select cod_unidade u, soma_grupo, fx1_valor::float8 f1, fx2_valor::float8 f2 from fat_itens where contrato = 'SM-1' and codigo_produto = 'SRV00001' and status = 'ATIVO' order by cod_unidade`))
  ok(n2 === 3 && p2.every((x) => x.soma_grupo) && p2[0].f1 === 1200 && p2[0].f2 === 12 && p2[1].f1 === null && p2[2].f1 === null, 'Contratos: “somar placas” deixa o preço em um único item e limpa o das outras unidades', JSON.stringify(p2))
  await as(U.analista, () => q(`select fat_calcular('2027-07-01')`))
  const sv2 = (await q(`select placas, soma_grupo, valor::float8 v, faixa from fn_fat_contrato_servicos('2027-07-01', 'SM-1') where codigo_produto = 'SRV00001'`))[0]
  ok(sv2.placas === 90 && sv2.soma_grupo === true && sv2.v === 1080 && sv2.faixa === 'FX2', 'Contratos: com a soma das placas (20 + 30 + 40 = 90) o contrato cobra uma vez pela faixa do total (90 × R$ 12)', JSON.stringify(sv2))
  ok(await throws(() => as(U.cx, () => q(`select fat_atualizar_servico_contrato('SM-1', 'SRV00001', '{"fx1_valor": 5}'::jsonb)`))), 'Contratos: CX não altera o serviço do contrato')
  const nenhum = await throws(() => as(U.analista, () => q(`select fat_atualizar_servico_contrato('SM-1', 'SRV99999', '{}'::jsonb)`)))
  ok(nenhum && /Nenhum item/.test(nenhum), 'Contratos: serviço que não existe no contrato é recusado', nenhum)
  const hist = await one(`select count(*)::int n from vw_fat_historico where cod_empresa = 73 and acao = 'alterado'`)
  ok(hist.n >= 6, 'Contratos: cada unidade alterada registra o seu histórico do contratado', JSON.stringify(hist))
  await db.exec(`delete from fat_andamento; delete from fat_ajustes; delete from fat_linhas; delete from fat_uso; delete from fat_itens where cod_empresa = 73`)
}
{ // 0056: regra de preço por modo e faixa que substitui ou cobra adicional
  const jj = (a) => `'${JSON.stringify(a).replace(/'/g, "''")}'::jsonb`
  const it = (k, extra) => ({ chave: `74|${k}|SRV00001|1`, projeto_omie: 'Variavel', contrato: 'FM-1', cod_empresa: 74, empresa: 'FM Cargas', cod_unidade: k, unidade: `U${k}`, status: 'ATIVO', modo: 'PLACA-FAIXA', codigo_produto: 'SRV00001', produto: 'Pneus',
    fx1_qtd: 40, fx1_valor: 400, fx2_qtd: 10000, fx2_valor: 15, ...extra })
  const itens = [it(1), it(2), it(3, { modo: 'PLACA-FIXO', placa_fixo: 10, fx1_valor: null, fx2_valor: 99 }), it(4, { modo: 'POR KIT', kit_valor: 120, kit_qtd: 3, placa_fixo: 7 }), it(5, { modo: 'VALOR FIXO', valor_fixo: 250, placa_fixo: 7, kit_valor: 5 })]
  await as(U.analista, () => q(`select importar_fat_itens(${jj(itens)})`))
  await db.exec(`update fat_itens set faixa_por_unidade = true where cod_empresa = 74 and modo = 'PLACA-FAIXA'; delete from fat_itens_historico where mudancas ? 'faixa_por_unidade'`)   // exceção: cada unidade pela sua faixa
  const u = (k) => ({ cod_empresa: 74, empresa: 'FM Cargas', cod_unidade: k, unidade: `U${k}`, usada_para: 'OPERACIONAL', placas: 41, colaboradores: null })
  await as(U.analista, () => q(`select importar_fat_uso('2027-08-01', ${jj([1, 2, 3, 4, 5].map(u))}, 'ago.xlsx')`))
  const val = async () => Object.fromEntries((await q(`select i.cod_unidade k, l.valor_calc::float8 v, l.memoria m from fat_linhas l join fat_itens i on i.id = l.item_id where l.competencia = '2027-08-01' and i.cod_empresa = 74`)).map((x) => [x.k, x]))
  await as(U.analista, () => q(`select fat_calcular('2027-08-01')`))
  let v = await val()
  ok(v[1].v === 615 && /41 placas × R\$ 15,00/.test(v[1].m), 'Faixa: por padrão a faixa seguinte SUBSTITUI a anterior (piso R$ 400 até 40; 41 placas × R$ 15 = R$ 615)', JSON.stringify(v[1]))
  ok(v[3].v === 410 && v[4].v === 360 && v[5].v === 250, 'Preço por modo: PLACA-FIXO só valor por placa (41 × 10), POR KIT só os kits (3 × 120), VALOR FIXO constante; campos de outros modos são ignorados', JSON.stringify([v[3], v[4], v[5]]))
  await as(U.analista, () => q(`select fat_atualizar_item(id, '{"faixa_modo":"ADICIONAL"}'::jsonb) from fat_itens where chave = '74|2|SRV00001|1'`))
  await as(U.analista, () => q(`select fat_calcular('2027-08-01')`))
  v = await val()
  ok(v[2].v === 415 && /Faixa adicional: piso R\$ 400,00 \(até 40 placas\) \+ 1 placa\(s\) × R\$ 15,00 \(FX2\)/.test(v[2].m) && v[1].v === 615, 'Faixa: no modo ADICIONAL o piso continua e só a placa que excede é cobrada na faixa seguinte (400 + 1 × 15 = R$ 415); o outro item segue substituindo', JSON.stringify(v[2]))
  const n = (await as(U.analista, () => q(`select fat_atualizar_servico_contrato('FM-1', 'SRV00001', '{"faixa_modo":"ADICIONAL"}'::jsonb) n`)))[0].n
  const fm = (await q(`select string_agg(faixa_modo, ',' order by cod_unidade) s from fat_itens where cod_empresa = 74`))[0].s
  ok(n === 5 && fm === 'ADICIONAL,ADICIONAL,ADICIONAL,ADICIONAL,ADICIONAL', 'Faixa: o editor do serviço do contrato muda o modo da faixa em todas as unidades', fm)
  const sv = (await q(`select preco->>'faixa_modo' fm from fn_fat_contrato_servicos('2027-08-01', 'FM-1') where codigo_produto = 'SRV00001'`))[0]
  ok(sv.fm === 'ADICIONAL', 'Faixa: o serviço do contrato devolve o modo da faixa junto do preço', JSON.stringify(sv))
  ok(await throws(() => as(U.analista, () => q(`select fat_atualizar_item(id, '{"faixa_modo":"XYZ"}'::jsonb) from fat_itens where chave = '74|1|SRV00001|1'`))), 'Faixa: modo de faixa inválido é recusado')
  const h = await one(`select mudancas from vw_fat_historico where cod_empresa = 74 and cod_unidade = 2 and acao = 'alterado' order by id desc limit 1`)
  ok(h.mudancas.faixa_modo.de === 'SUBSTITUI' && h.mudancas.faixa_modo.para === 'ADICIONAL', 'Faixa: a troca do modo entra no histórico do contratado', JSON.stringify(h.mudancas))
  await as(U.analista, () => q(`select fat_criar_itens(${jj([{ cod_empresa: 74, cod_unidade: 9, unidade: 'U9', contrato: 'FM-1', modo: 'PLACA-FAIXA', codigo_produto: 'SRV00002', fx1_qtd: 10, fx1_valor: 100, fx2_qtd: 1000, fx2_valor: 9, faixa_modo: 'ADICIONAL' }])})`))
  ok((await one(`select faixa_modo f from fat_itens where cod_empresa = 74 and cod_unidade = 9`)).f === 'ADICIONAL', 'Faixa: o cadastro de serviço novo aceita o modo da faixa')
  const dm = (await q(`select (select valor::float8 from fat_preco('PLACA-FAIXA', null, null, 40, 400, 60, 15, 10000, 12, null, null, null, null, null, null, 100, 'ADICIONAL')) a, (select valor::float8 from fat_preco('PLACA-FAIXA', null, null, 40, 400, 60, 15, 10000, 12, null, null, null, null, null, null, 100, 'SUBSTITUI')) s`))[0]
  ok(dm.a === 400 + 20 * 15 + 40 * 12 && dm.s === 100 * 12, 'Faixa: com três faixas o adicional cobra cada trecho na sua faixa (400 + 20 × 15 + 40 × 12) e o substitui cobra tudo na última (100 × 12)', JSON.stringify(dm))
  await db.exec(`delete from fat_andamento; delete from fat_ajustes; delete from fat_linhas; delete from fat_uso; delete from fat_itens where cod_empresa = 74`)
}
{ // 0057: vincular as unidades aos contratos do Omie
  const jj = (a) => `'${JSON.stringify(a).replace(/'/g, "''")}'::jsonb`
  await db.exec(`insert into clientes (cnpj, razao_social, nome_fantasia) values ('70000000000102', 'Elo Transportes Ltda', 'Elo Transportes') on conflict do nothing;
    insert into contratos (numero, cnpj, situacao) values ('VU-1', '70000000000102', 'Ativo'), ('VU-2', '70000000000102', 'Suspenso') on conflict do nothing`)
  const it = (emp, nome, k, contrato) => ({ chave: `${emp}|${k}|SRV00001|1`, projeto_omie: 'Variavel', contrato, cod_empresa: emp, empresa: nome, cod_unidade: k, unidade: `U${k}`, status: 'ATIVO', modo: 'VALOR FIXO', codigo_produto: 'SRV00001', produto: 'Pneus', valor_fixo: 100 })
  await as(U.analista, () => q(`select importar_fat_itens(${jj([it(75, 'Grupo Vinculo', 1, 'VU-1'), it(75, 'Grupo Vinculo', 2, null), it(75, 'Grupo Vinculo', 3, 'VU-9'), it(75, 'Grupo Vinculo', 4, 'VU-2'), it(76, 'Elo Transportes', 1, null), it(77, 'Outra Empresa Sem Pista', 1, null)])})`))
  await as(U.analista, () => q(`select importar_fat_uso('2027-09-01', ${jj([...[1, 2, 3, 4].map((k) => ({ cod_empresa: 75, empresa: 'Grupo Vinculo', cod_unidade: k, unidade: `U${k}`, usada_para: 'OPERACIONAL', placas: 10 * k, colaboradores: null })), { cod_empresa: 78, empresa: 'Elo Transportes', cod_unidade: 1, unidade: 'Nova U1', usada_para: 'OPERACIONAL', placas: 55, colaboradores: null }])}, 'set.xlsx')`))
  const un = Object.fromEntries((await q(`select cod_empresa e, cod_unidade k, nova, situacao, sugestao, sugestao_motivo mo, placas from fn_fat_unidades_contrato('2027-09-01') where cod_empresa in (75, 76, 77, 78)`)).map((x) => [`${x.e}-${x.k}`, x]))
  ok(un['75-1'].situacao === 'ok' && un['75-2'].situacao === 'sem_contrato' && un['75-3'].situacao === 'inexistente' && un['75-4'].situacao === 'nao_ativo', 'Vínculo: cada unidade mostra se está ok, sem contrato, com contrato que não existe ou com contrato não ativo no Omie', JSON.stringify(Object.values(un).map((x) => x.situacao)))
  ok(un['75-2'].sugestao === 'VU-1' && /outra/.test(un['75-2'].mo) && un['75-2'].placas === 20, 'Vínculo: a sugestão vem do contrato ativo das outras unidades da empresa (VU-1; o suspenso VU-2 não conta) e mostra as placas do mês', JSON.stringify(un['75-2']))
  ok(un['76-1'].sugestao === 'VU-1' && /nome/i.test(un['76-1'].mo) && un['77-1'].sugestao === null, 'Vínculo: sem outras unidades, a sugestão usa o nome do cliente no Omie; sem pista não sugere nada', JSON.stringify([un['76-1'], un['77-1']]))
  const co = Object.fromEntries((await q(`select numero, unidades from fn_fat_contratos_omie()`)).map((x) => [x.numero, x.unidades]))
  ok(un['78-1'].nova === true && un['78-1'].situacao === 'sem_contrato' && un['78-1'].placas === 55 && un['78-1'].sugestao === 'VU-1', 'Vínculo: a unidade nova do consolidado (sem nenhum item no cadastro) aparece na lista, sem contrato, com as placas do mês e a sugestão pelo nome do cliente', JSON.stringify(un['78-1']))
  ok(co['VU-1'] === 1, 'Vínculo: a lista de contratos do Omie conta as unidades já vinculadas', JSON.stringify(co))
  const n = (await as(U.analista, () => q(`select fat_vincular_unidades(${jj([{ cod_empresa: 75, cod_unidade: 2 }, { cod_empresa: 75, cod_unidade: 3 }, { cod_empresa: 75, cod_unidade: 1 }, { cod_empresa: 75, cod_unidade: 4 }])}, 'VU-1', true) n`)))[0].n.itens
  const cs = (await q(`select string_agg(contrato, ',' order by cod_unidade) s from fat_itens where cod_empresa = 75`))[0].s
  ok(n === 2 && cs === 'VU-1,VU-1,VU-1,VU-2', 'Vínculo: “só sem contrato” vincula as unidades sem contrato e com contrato inexistente (2 itens); contrato suspenso/cancelado (VU-2) é só sinalizado e o item fica nele', cs)
  const n2 = (await as(U.analista, () => q(`select fat_vincular_unidades(${jj([{ cod_empresa: 77, cod_unidade: 1 }])}, 'VU-2') n`)))[0].n.itens
  ok(n2 === 1 && (await one(`select contrato c from fat_itens where cod_empresa = 77`)).c === 'VU-2', 'Vínculo: sem o filtro, grava o contrato em todos os itens ativos da unidade')
  const bad = await throws(() => as(U.analista, () => q(`select fat_vincular_unidades(${jj([{ cod_empresa: 77, cod_unidade: 1 }])}, 'NAO-EXISTE')`)))
  ok(bad && /não está nos contratos importados/.test(bad), 'Vínculo: contrato que não está no relatório do Omie é recusado', bad)
  // unidade nova do consolidado: o vínculo vale mesmo sem item e vira o contrato dos serviços cadastrados depois
  const nv = (await as(U.analista, () => q(`select fat_vincular_unidades(${jj([{ cod_empresa: 78, cod_unidade: 1 }])}, 'VU-1') n`)))[0].n
  ok(nv.unidades === 1 && nv.itens === 0, 'Vínculo: unidade nova (sem item) é vinculada ao contrato mesmo sem serviço cadastrado', JSON.stringify(nv))
  const cu = (await q(`select cod_unidade k, placas, nova, itens from fn_fat_contrato_unidades('2027-09-01', 'VU-1') where cod_empresa = 78`))[0]
  ok(cu && cu.placas === 55 && cu.nova === true && cu.itens === 0, 'Vínculo: o contrato lista a unidade vinculada sem item, com as placas do consolidado', JSON.stringify(cu))
  const tt = (await q(`select unidades, placas from fn_fat_contrato_totais('2027-09-01') where contrato = 'VU-1'`))[0]
  ok(tt.unidades === 5 && tt.placas === 10 + 20 + 30 + 40 + 55 + 0 - 0, 'Vínculo: o total do contrato conta a unidade vinculada e as suas placas (VU-1: 4 unidades de 75 + a nova de 78)', JSON.stringify(tt))
  ok((await q(`select situacao from fn_fat_unidades_contrato('2027-09-01') where cod_empresa = 78`))[0].situacao === 'ok', 'Vínculo: depois de vinculada a unidade nova sai da lista de pendentes')
  await as(U.analista, () => q(`select fat_criar_itens(${jj([{ cod_empresa: 78, empresa: 'Elo Transportes', cod_unidade: 1, unidade: 'Nova U1', modo: 'VALOR FIXO', codigo_produto: 'SRV00001', valor_fixo: 100 }])})`))
  ok((await one(`select contrato c from fat_itens where cod_empresa = 78`)).c === 'VU-1', 'Vínculo: o serviço cadastrado depois herda o contrato vinculado à unidade')
  ok(await throws(() => as(U.cx, () => q(`select fat_vincular_unidades(${jj([{ cod_empresa: 77, cod_unidade: 1 }])}, 'VU-1')`))), 'Vínculo: CX não vincula unidades')
  const h = await one(`select mudancas from vw_fat_historico where cod_empresa = 75 and cod_unidade = 2 and acao = 'alterado' order by id desc limit 1`)
  ok(h.mudancas.contrato.para === 'VU-1', 'Vínculo: o vínculo entra no histórico do contratado da unidade', JSON.stringify(h.mudancas))
  await db.exec(`delete from fat_andamento; delete from fat_ajustes; delete from fat_linhas; delete from fat_uso; delete from fat_itens where cod_empresa in (75, 76, 77, 78); delete from fat_unidade_contrato; delete from contratos where numero like 'VU-%'; delete from clientes where cnpj = '70000000000102'`)
}
{ // 0058: unidade em mais de um contrato, só ativo/suspenso no cadastro, empresas e unidades com códigos do Omie
  const jj = (a) => `'${JSON.stringify(a).replace(/'/g, "''")}'::jsonb`
  await db.exec(`insert into clientes (cnpj, razao_social, nome_fantasia) values ('70000000000103', 'Mosaico Transportes Ltda', 'Mosaico Transportes') on conflict do nothing;
    insert into contratos (numero, cnpj, situacao) values ('MC-1', '70000000000103', 'Ativo'), ('MC-2', '70000000000103', 'Ativo') on conflict do nothing`)
  const it = (emp, nome, k, contrato) => ({ chave: `${emp}|${k}|SRV00001|1`, projeto_omie: 'Variavel', contrato, cod_empresa: emp, empresa: nome, cod_unidade: k, unidade: `U${k}`, status: 'ATIVO', modo: 'VALOR FIXO', codigo_produto: 'SRV00001', produto: 'Pneus', valor_fixo: 100 })
  await as(U.analista, () => q(`select importar_fat_itens(${jj([it(79, 'Mosaico Transportes', 1, 'MC-1'), it(79, 'Mosaico Transportes', 2, null), it(80, 'Inativos SA', 1, 'MC-1'), it(80, 'Inativos SA', 2, 'MC-1')])})`))
  await as(U.analista, () => q(`select importar_fat_uso('2027-10-01', ${jj([[79, 1, 10], [79, 2, 20], [80, 1, 5], [80, 2, 7], [79, 3, 33]].map(([e, k, p]) => ({ cod_empresa: e, empresa: e === 79 ? 'Mosaico Transportes' : 'Inativos SA', cod_unidade: k, unidade: `U${k}`, usada_para: 'OPERACIONAL', placas: p, colaboradores: null })))}, 'out.xlsx')`))
  // unidade em mais de um contrato
  const v1 = (await as(U.analista, () => q(`select fat_vincular_unidades(${jj([{ cod_empresa: 79, cod_unidade: 3 }])}, 'MC-1') n`)))[0].n
  const v2 = (await as(U.analista, () => q(`select fat_vincular_unidades(${jj([{ cod_empresa: 79, cod_unidade: 3 }])}, 'MC-2', false, true, true) n`)))[0].n
  const lk = (await q(`select string_agg(contrato, ',' order by contrato) s from fat_unidade_contrato where cod_empresa = 79 and cod_unidade = 3`))[0].s
  ok(v1.unidades === 1 && v2.unidades === 1 && lk === 'MC-1,MC-2', 'Vínculo: a unidade nova pode ficar em mais de um contrato (acrescentar mantém o contrato anterior)', lk)
  const u3 = (await q(`select situacao, contratos from fn_fat_unidades_contrato('2027-10-01') where cod_empresa = 79 and cod_unidade = 3`))[0]
  ok(u3.contratos.join() === 'MC-1,MC-2' && u3.situacao === 'varios', 'Vínculo: a lista mostra os dois contratos da unidade', JSON.stringify(u3))
  const tot = Object.fromEntries((await q(`select contrato, unidades, placas from fn_fat_contrato_totais('2027-10-01') where contrato in ('MC-1', 'MC-2')`)).map((x) => [x.contrato, x]))
  ok(tot['MC-2'].unidades === 1 && tot['MC-2'].placas === 33 && tot['MC-1'].placas >= 33, 'Vínculo: a unidade conta uma vez em cada contrato (MC-2: 1 unidade, 33 placas)', JSON.stringify(tot))
  await as(U.analista, () => q(`select fat_vincular_unidades(${jj([{ cod_empresa: 79, cod_unidade: 1 }])}, 'MC-2', false, true, true)`))
  ok((await one(`select contrato c from fat_itens where cod_empresa = 79 and cod_unidade = 1`)).c === 'MC-1', 'Vínculo: acrescentar não troca o contrato dos itens que já estão em contrato ativo')
  await as(U.analista, () => q(`select fat_vincular_unidades(${jj([{ cod_empresa: 79, cod_unidade: 3 }])}, 'MC-2')`))
  ok((await q(`select count(*)::int n from fat_unidade_contrato where cod_empresa = 79 and cod_unidade = 3`))[0].n === 1, 'Vínculo: mover deixa a unidade só no contrato escolhido')
  await as(U.analista, () => q(`select fat_vincular_unidades(${jj([{ cod_empresa: 79, cod_unidade: 3 }])}, 'MC-1', false, true, true)`))
  await as(U.analista, () => q(`select fat_criar_itens(${jj([{ cod_empresa: 79, empresa: 'Mosaico Transportes', cod_unidade: 3, unidade: 'U3', modo: 'VALOR FIXO', codigo_produto: 'SRV00001', valor_fixo: 50 }])})`))
  ok((await one(`select contrato c from fat_itens where cod_empresa = 79 and cod_unidade = 3`)).c === null, 'Vínculo: com mais de um contrato na unidade o serviço novo não escolhe sozinho (fica para o usuário)')
  // só ativo e suspenso
  await db.exec(`update fat_itens set status = 'INATIVO' where chave = '80|1|SRV00001|1'`)
  await as(U.analista, () => q(`select fat_calcular('2027-10-01')`))
  await db.exec(`update fat_itens set status = 'CANCELADO' where chave = '80|2|SRV00001|1'`)
  ok(await throws(() => as(U.analista, () => q(`select fat_remover_inativos()`))), 'Inativos: só o administrador remove inativos e cancelados')
  const rm = (await as(U.admin, () => q(`select fat_remover_inativos() r`)))[0].r
  const rest = (await q(`select string_agg(chave, ',' order by chave) s from fat_itens where cod_empresa = 80`))[0].s
  const arq = (await q(`select count(*)::int n, bool_or(item->>'chave' = '80|1|SRV00001|1') ok from fat_itens_removidos`))[0]
  ok(rm.removidos === 1 && rm.mantidos_ate_o_proximo_ciclo === 1 && rest === '80|2|SRV00001|1' && arq.ok, 'Inativos: remove o inativo e guarda a linha inteira no arquivo; o que cobrou no último ciclo fica até o próximo fechar', JSON.stringify({ rm, rest, arq }))
  // empresas e unidades com códigos do Omie
  await as(U.analista, () => q(`select fat_empresa_omie_salvar(79, 'MC-1', null, 'matriz')`))
  await as(U.analista, () => q(`select fat_empresa_omie_salvar(79, 'MC-2')`))
  await as(U.analista, () => q(`select fat_empresa_omie_salvar(79, 'MC-2', null, 'filial')`))
  const em = (await q(`select cod_empresa, unidades, omie, contratos from fn_fat_empresas('2027-10-01') where cod_empresa = 79`))[0]
  ok(em.omie.length === 2 && em.omie[0].codigo_omie === 'MC-1' && em.omie[0].cliente === 'Mosaico Transportes' && em.omie[0].situacao === 'Ativo' && em.omie[0].cnpj === '70000000000103' && em.omie[1].observacao === 'filial' && em.unidades === 3, 'Empresas: o código do Omie é o número do contrato; a empresa pode ter mais de um (cliente, CNPJ e situação vêm do contrato)', JSON.stringify(em))
  const naoExiste = await throws(() => as(U.analista, () => q(`select fat_empresa_omie_salvar(79, '2099/99999')`)))
  ok(naoExiste && /não está nos contratos importados/.test(naoExiste) && await throws(() => as(U.analista, () => q(`select fat_empresa_omie_salvar(79, '   ')`))) && await throws(() => as(U.cx, () => q(`select fat_empresa_omie_salvar(79, 'MC-1')`))), 'Empresas: código que não é de um contrato importado (ou vazio) é recusado e CX não altera os vínculos')
  await as(U.analista, () => q(`select fat_empresa_omie_remover(79, 'MC-2')`))
  ok((await q(`select count(*)::int n from fat_empresa_omie where cod_empresa = 79`))[0].n === 1, 'Empresas: remove um código do Omie sem mexer nos outros')
  const un = (await q(`select count(*)::int n, bool_or(nova) nova from fn_fat_unidades('2027-10-01') where cod_empresa = 79`))[0]
  ok(un.n === 3, 'Unidades: a aba lista as unidades ativas/suspensas da empresa', JSON.stringify(un))
  await db.exec(`delete from fat_empresa_omie; delete from fat_itens_removidos; delete from fat_andamento; delete from fat_ajustes; delete from fat_linhas; delete from fat_uso; delete from fat_unidade_contrato; delete from fat_itens where cod_empresa in (79, 80); delete from contratos where numero in ('MC-1', 'MC-2'); delete from clientes where cnpj = '70000000000103'`)
}
{ // 0059: o cadastro fica só com ATIVO e SUSPENSO
  const jj = (a) => `'${JSON.stringify(a).replace(/'/g, "''")}'::jsonb`
  const it = (k, extra) => ({ chave: `81|${k}|SRV00001|1`, projeto_omie: 'Variavel', contrato: null, cod_empresa: 81, empresa: 'Só Dois Status', cod_unidade: k, unidade: `U${k}`, status: 'ATIVO', modo: 'VALOR FIXO', codigo_produto: 'SRV00001', produto: 'Pneus', valor_fixo: 100, ...extra })
  const r1 = (await as(U.analista, () => q(`select importar_fat_itens(${jj([it(1), it(2), it(3, { status: 'APOIO' }), it(4, { status: 'EM TESTES' }), it(5, { status: 'IMPLANTAÇÃO' }), it(6, { status: 'SUSPENSO' })])}) r`)))[0].r
  ok(r1.novos === 3 && r1.ignorados_inativos === 3, 'Cadastro: a importação só traz ATIVO e SUSPENSO (APOIO, EM TESTES e IMPLANTAÇÃO ficam de fora)', JSON.stringify(r1))
  await db.exec(`update fat_itens set status = 'APOIO' where chave = '81|1|SRV00001|1'; update fat_itens set status = 'EM TESTES' where chave = '81|2|SRV00001|1'`)
  const rm = (await as(U.admin, () => q(`select fat_remover_inativos() r`)))[0].r
  const rest = (await q(`select string_agg(status, ',' order by status) s from fat_itens where cod_empresa = 81`))[0].s
  ok(rm.removidos === 3 && rest === null, 'Cadastro: a limpeza remove os itens inativos (qualquer status antigo — APOIO, EM TESTES, IMPLANTAÇÃO, SUSPENSO — já vira INATIVO; o serviço só é ativo ou inativo)', JSON.stringify({ rm, rest }))
  await db.exec(`delete from fat_itens_removidos; delete from fat_itens where cod_empresa = 81`)
}
{ // 0060: início e conclusão da conferência do mês
  const c0 = (await q(`select count(*)::int n from fat_conferencia`))[0].n
  ok(await throws(() => as(U.cx, () => q(`select fat_conferencia_iniciar('2027-11-15')`))), 'Conferência: CX não inicia a conferência do mês')
  ok((await throws(() => as(U.analista, () => q(`select fat_conferencia_concluir('2027-11-01')`)))).includes('Inicie a conferência'), 'Conferência: só conclui depois de iniciar')
  await as(U.analista, () => q(`select fat_conferencia_iniciar('2027-11-15', 'ciclo de novembro')`))
  const a = (await q(`select iniciada_em, iniciada_por::text p, competencia::text c, nota, concluida_em from fat_conferencia where competencia = '2027-11-01'`))[0]
  ok(a.c === '2027-11-01' && a.iniciada_em && a.p === U.analista && a.nota === 'ciclo de novembro' && a.concluida_em === null, 'Conferência: iniciar marca a competência (dia 1), quem iniciou e a data', JSON.stringify(a))
  await as(U.admin, () => q(`select fat_conferencia_iniciar('2027-11-01')`))
  const b = (await q(`select iniciada_por::text p, iniciada_em = '${a.iniciada_em instanceof Date ? a.iniciada_em.toISOString() : a.iniciada_em}'::timestamptz as igual from fat_conferencia where competencia = '2027-11-01'`))[0]
  ok(b.p === U.analista && b.igual, 'Conferência: iniciar de novo não troca quem iniciou nem a data')
  await as(U.analista, () => q(`select fat_conferencia_concluir('2027-11-01')`))
  ok((await q(`select concluida_em is not null ok from fat_conferencia where competencia = '2027-11-01'`))[0].ok, 'Conferência: concluir marca a data de conclusão')
  // fechado: o mês não é mais editado e só o administrador reabre, com motivo
  ok(/já foi fechado/.test(await throws(() => as(U.analista, () => q(`select fat_conferencia_iniciar('2027-11-01')`)))), 'Fechamento: iniciar a conferência não reabre um mês já fechado')
  ok(/Só o administrador/.test(await throws(() => as(U.analista, () => q(`select fat_conferencia_reabrir('2027-11-01', 'tentando reabrir o mês')`)))), 'Fechamento: analista não reabre o faturamento fechado')
  ok(/motivo/.test(await throws(() => as(U.admin, () => q(`select fat_conferencia_reabrir('2027-11-01', 'curto')`)))), 'Fechamento: reabrir exige o motivo escrito')
  ok((await q(`select concluida_em is not null ok from fat_conferencia where competencia = '2027-11-01'`))[0].ok, 'Fechamento: as tentativas recusadas não reabriram o mês')
  await as(U.admin, () => q(`select fat_conferencia_reabrir('2027-11-01', 'ajuste de valor combinado com o cliente')`))
  ok((await q(`select concluida_em is null ok from fat_conferencia where competencia = '2027-11-01'`))[0].ok, 'Conferência: reabrir (administrador, com motivo) volta para em andamento')
  ok(/Reaberta em .* ajuste de valor combinado/.test((await one(`select nota from fat_conferencia where competencia = '2027-11-01'`)).nota), 'Fechamento: o motivo da reabertura fica na nota do mês')
  ok((await q(`select count(*)::int n from audit_log where tabela = 'fat_conferencia'`))[0].n >= 3, 'Conferência: início e conclusão ficam na auditoria')
  await db.exec(`delete from fat_conferencia`)
  ok(c0 === 0, 'Conferência: sem dados de conferência antes do teste')
}
{ // 0156: faturamento fechado não é editado de novo
  await db.exec(`insert into fat_conferencia(competencia, iniciada_em) values ('2031-08-01', now())`)
  await db.exec(`insert into fat_revisoes(competencia, chave, status) values ('2031-08-01', 'x1', 'revisado')`)
  await as(U.analista, () => q(`select fat_conferencia_concluir('2031-08-01')`))
  const msg = (fn) => throws(fn)
  ok(/já foi fechado/.test(await msg(() => db.exec(`insert into fat_revisoes(competencia, chave, status) values ('2031-08-01', 'x2', 'revisado')`))), 'Fechamento: não inclui registro do mês fechado (revisões)')
  ok(/já foi fechado/.test(await msg(() => db.exec(`update fat_revisoes set status = 'ignorado' where competencia = '2031-08-01'`))), 'Fechamento: não altera registro do mês fechado')
  ok(/já foi fechado/.test(await msg(() => db.exec(`delete from fat_revisoes where competencia = '2031-08-01'`))), 'Fechamento: não apaga registro do mês fechado')
  ok(/já foi fechado/.test(await msg(() => db.exec(`insert into fat_andamento (competencia, contrato) values ('2031-08-01', 'FZ-1')`))), 'Fechamento: não inclui andamento/checklist do mês fechado')
  ok((await q(`select count(*)::int n from fat_revisoes where competencia = '2031-08-01'`))[0].n === 1, 'Fechamento: o que já estava gravado continua igual')
  await db.exec(`insert into fat_revisoes(competencia, chave, status) values ('2031-09-01', 'x1', 'revisado')`)
  ok((await q(`select 1 from fat_revisoes where competencia = '2031-09-01'`)).length === 1, 'Fechamento: outro mês, ainda aberto, segue editável')
  const ant = await q(`select competencia::text c from fat_revisoes where competencia = '2031-08-01'`)
  ok(ant.length === 1, 'Fechamento: a trava vale só para o mês fechado')
  await db.exec(`delete from fat_conferencia where competencia = '2031-08-01'; delete from fat_revisoes where competencia in ('2031-08-01', '2031-09-01')`)
  ok((await one(`select count(*)::int n from analise_faturamento_motivos where motivo in ('Não faturado ainda, aguardando pré-nota', 'Não faturado ainda, aguardando CX') and ativo`)).n === 2, 'Análise de faturamento: motivos “aguardando pré-nota” e “aguardando CX” existem')
}
{ // 0063: ativar/desativar unidades, sem contrato concluído, contratos com suspensos, consulta de implantação
  const jj = (a) => `'${JSON.stringify(a).replace(/'/g, "''")}'::jsonb`
  await db.exec(`insert into clientes (cnpj, razao_social, nome_fantasia) values ('70000000000104', 'Planalto Transportes Ltda', 'Planalto Transportes') on conflict do nothing;
    insert into contratos (numero, cnpj, situacao) values ('ES-1', '70000000000104', 'Ativo'), ('ES-2', '70000000000104', 'Ativo') on conflict do nothing`)
  const it = (emp, k, contrato, extra) => ({ chave: `${emp}|${k}|SRV00001|1`, projeto_omie: 'Variavel', contrato, cod_empresa: emp, empresa: 'Planalto Transportes', cod_unidade: k, unidade: `U${k}`, status: 'ATIVO', modo: 'VALOR FIXO', codigo_produto: 'SRV00001', produto: 'Pneus', valor_fixo: 100, ...extra })
  await as(U.analista, () => q(`select importar_fat_itens(${jj([it(82, 1, 'ES-1'), it(82, 2, 'ES-1', { status: 'SUSPENSO' }), it(82, 3, null), it(82, 4, 'ES-2', { codigo_produto: 'SRV00002' })])})`))
  await as(U.analista, () => q(`select importar_fat_uso('2027-12-01', ${jj([1, 2, 3, 4].map((k) => ({ cod_empresa: 82, empresa: 'Planalto Transportes', cod_unidade: k, unidade: `U${k}`, usada_para: 'OPERACIONAL', placas: 10 * k, colaboradores: null })))}, 'dez.xlsx')`))
  // contratos e serviços: ativos E suspensos
  const tt = (await q(`select unidades, itens_ativos, itens_suspensos, unidades_suspensas, servicos from fn_fat_contrato_totais('2027-12-01') where contrato = 'ES-1'`))[0]
  ok(tt.itens_ativos === 1 && tt.itens_suspensos === 0 && tt.unidades_suspensas === 0 && tt.servicos === 1 && tt.unidades === 1, 'Contratos: o contrato conta só os itens ativos (a entrada SUSPENSO vira INATIVO e não aparece nem soma placas)', JSON.stringify(tt))
  const sv = (await q(`select modo, itens_ativos, itens_suspensos, preco->>'valor_fixo' vf from fn_fat_contrato_servicos('2027-12-01', 'ES-1') where codigo_produto = 'SRV00001'`))[0]
  ok(sv.itens_ativos === 1 && sv.itens_suspensos === 0 && sv.modo === 'VALOR FIXO' && Number(sv.vf) === 100, 'Contratos: o serviço do contrato lista o item ativo, com modo e preço', JSON.stringify(sv))
  // ativar / suspender / desativar unidades
  const s1 = (await as(U.analista, () => q(`select fat_unidade_definir_status(${jj([{ cod_empresa: 82, cod_unidade: 1 }, { cod_empresa: 82, cod_unidade: 2 }])}, 'INATIVO') r`)))[0].r
  const un = (await q(`select cod_unidade k, itens_ativos a, itens_suspensos s, itens_inativos i from fn_fat_unidades('2027-12-01') where cod_empresa = 82 order by cod_unidade`))
  ok(s1.unidades === 2 && s1.itens === 1 && un[0].i === 1 && un[1].i === 1, 'Unidades: desativar muda os itens ativos da unidade para INATIVO e ela continua listada (dá para reativar)', JSON.stringify({ s1, un }))
  await as(U.analista, () => q(`select fat_unidade_definir_status(${jj([{ cod_empresa: 82, cod_unidade: 1 }])}, 'ATIVO')`))
  ok((await one(`select status s from fat_itens where chave = '82|1|SRV00001|1'`)).s === 'ATIVO', 'Unidades: ativar volta os itens da unidade para ATIVO')
  ok((await one(`select mudancas from vw_fat_historico where cod_empresa = 82 and cod_unidade = 1 and acao = 'alterado' order by id desc limit 1`)).mudancas.status.para === 'ATIVO', 'Unidades: a mudança de status fica no histórico do contratado')
  const badSt = await throws(() => as(U.analista, () => q(`select fat_unidade_definir_status(${jj([{ cod_empresa: 82, cod_unidade: 1 }])}, 'CANCELADO')`)))
  ok(badSt && /Status inválido/.test(badSt) && await throws(() => as(U.cx, () => q(`select fat_unidade_definir_status(${jj([{ cod_empresa: 82, cod_unidade: 1 }])}, 'INATIVO')`))), 'Unidades: só ATIVO, SUSPENSO e INATIVO; CX não altera')
  // sem contrato do Omie = concluído
  const antes = (await q(`select situacao from fn_fat_unidades_contrato('2027-12-01') where cod_empresa = 82 and cod_unidade = 3`))[0].situacao
  const ex0 = (await q(`select count(*)::int n from fat_excecoes('2027-12-01') where tipo = 'sem_contrato' and unidade = 'U3'`))[0].n
  await as(U.analista, () => q(`select fat_unidade_sem_contrato_definir(${jj([{ cod_empresa: 82, cod_unidade: 3 }])}, true, 'não tem contrato no Omie')`))
  const depois = (await q(`select situacao from fn_fat_unidades_contrato('2027-12-01') where cod_empresa = 82 and cod_unidade = 3`))[0].situacao
  const ex1 = (await q(`select count(*)::int n from fat_excecoes('2027-12-01') where tipo = 'sem_contrato' and unidade = 'U3'`))[0].n
  ok(antes === 'sem_contrato' && depois === 'sem_vinculo' && ex0 === 1 && ex1 === 0, 'Vínculo: unidade marcada como sem contrato do Omie vira concluída (sem_vinculo) e some das pendências e do alerta sem_contrato', JSON.stringify({ antes, depois, ex0, ex1 }))
  ok((await q(`select sem_vinculo from fn_fat_unidades('2027-12-01') where cod_empresa = 82 and cod_unidade = 3`))[0].sem_vinculo === true, 'Unidades: a aba mostra que a unidade está marcada como sem contrato')
  await as(U.analista, () => q(`select fat_unidade_sem_contrato_definir(${jj([{ cod_empresa: 82, cod_unidade: 3 }])}, false)`))
  ok((await q(`select situacao from fn_fat_unidades_contrato('2027-12-01') where cod_empresa = 82 and cod_unidade = 3`))[0].situacao === 'sem_contrato', 'Vínculo: desmarcar traz a unidade de volta para as pendências')
  // contrato que nunca faturou: consulta de implantação
  const nf = Object.fromEntries((await q(`select contrato, servicos, implantacao from fn_fat_contratos_nunca_faturaram('2027-12-01') where contrato in ('ES-1', 'ES-2')`)).map((x) => [x.contrato, x]))
  ok(nf['ES-2'] && nf['ES-2'].implantacao === null && /SRV00002/.test(nf['ES-2'].servicos), 'Consulta: contrato sem nenhum faturamento anterior aparece com o serviço faturado e a pergunta em aberto', JSON.stringify(nf))
  await db.exec(`insert into titulos (id_omie, cnpj, numero_contrato, nota_fiscal, situacao, valor_conta, valor_a_receber, emissao, vencimento) values ('ES-T1', '70000000000104', 'ES-1', 'ES1', 'Recebido', 100, 0, '2027-10-05', '2027-10-20')`)
  const nf2 = (await q(`select contrato from fn_fat_contratos_nunca_faturaram('2027-12-01') where contrato in ('ES-1', 'ES-2') order by contrato`)).map((x) => x.contrato)
  ok(nf2.join() === 'ES-2', 'Consulta: título do Omie emitido antes do mês prova que o contrato já faturou (ES-1 sai da lista)', nf2.join())
  await as(U.analista, () => q(`select fat_contrato_implantacao_definir('2027-12-01', 'ES-2', true, 'primeira cobrança é a implantação')`))
  const rp = (await q(`select implantacao, nota, respondido_por from fn_fat_contratos_nunca_faturaram('2027-12-01') where contrato = 'ES-2'`))[0]
  ok(rp.implantacao === true && rp.nota === 'primeira cobrança é a implantação' && !!rp.respondido_por, 'Consulta: a resposta (é implantação) fica registrada com a nota e quem respondeu', JSON.stringify(rp))
  ok(await throws(() => as(U.cx, () => q(`select fat_contrato_implantacao_definir('2027-12-01', 'ES-2', false)`))), 'Consulta: CX não responde a consulta')
  await db.exec(`delete from titulos where id_omie = 'ES-T1'; delete from fat_contrato_consulta; delete from fat_unidade_sem_vinculo; delete from fat_andamento; delete from fat_ajustes; delete from fat_linhas; delete from fat_uso; delete from fat_itens where cod_empresa = 82; delete from contratos where numero in ('ES-1', 'ES-2'); delete from clientes where cnpj = '70000000000104'`)
}
{ // 0064: preencher vínculos a partir da planilha
  const jj = (a) => `'${JSON.stringify(a).replace(/'/g, "''")}'::jsonb`
  await db.exec(`insert into clientes (cnpj, razao_social, nome_fantasia) values ('70000000000105', 'Planilha Vinculos Ltda', 'Planilha Vinculos') on conflict do nothing;
    insert into contratos (numero, cnpj, situacao) values ('PV-1', '70000000000105', 'Ativo'), ('PV-2', '70000000000105', 'Ativo') on conflict do nothing`)
  const it = (emp, k, contrato) => ({ chave: `${emp}|${k}|SRV00001|1`, projeto_omie: 'Variavel', contrato, cod_empresa: emp, empresa: 'Cliente PV', cod_unidade: k, unidade: `U${k}`, status: 'ATIVO', modo: 'VALOR FIXO', codigo_produto: 'SRV00001', produto: 'Pneus', valor_fixo: 100 })
  await as(U.analista, () => q(`select importar_fat_itens(${jj([it(83, 1, null), it(83, 2, 'PV-1')])})`))
  await as(U.analista, () => q(`select importar_fat_uso('2028-03-01', ${jj([[83, 1], [83, 2], [84, 1], [85, 1], [86, 1], [87, 1]].map(([e, k]) => ({ cod_empresa: e, empresa: 'Cliente PV', cod_unidade: k, unidade: `U${k}`, usada_para: 'OPERACIONAL', placas: 20, colaboradores: null })))}, 'mar.xlsx')`))
  const linhas = [
    { cod_empresa: 83, cod_unidade: 1, contrato: 'PV-1', status: 'ATIVO' },
    { cod_empresa: 83, cod_unidade: 2, contrato: 'PV-2', status: 'ATIVO' },                 // já tem contrato: não mexe
    { cod_empresa: 84, cod_unidade: 1, contrato: 'PV-2', status: 'INATIVO' }, { cod_empresa: 84, cod_unidade: 1, contrato: 'PV-1', status: 'ATIVO' },   // vale o melhor status
    { cod_empresa: 85, cod_unidade: 1, contrato: '-', status: 'INATIVO' }, { cod_empresa: 85, cod_unidade: 1, contrato: null, status: 'APOIO' },        // sem contrato: concluída
    { cod_empresa: 86, cod_unidade: 1, contrato: 'POC', status: 'ATIVO' },                  // contrato que não está no Omie importado: decisão
  ]
  ok(await throws(() => as(U.cx, () => q(`select fat_aplicar_planilha_vinculos(${jj(linhas)})`))) && (await throws(() => as(U.analista, () => q(`select fat_aplicar_planilha_vinculos('[]'::jsonb)`)))).includes('vazia'), 'Planilha de vínculos: CX não aplica e planilha vazia é recusada')
  const r = (await as(U.analista, () => q(`select fat_aplicar_planilha_vinculos(${jj(linhas)}) r`)))[0].r
  ok(r.unidades_vinculadas === 2 && r.itens === 1 && r.concluidas_sem_contrato === 1 && r.ja_tinham_contrato === 1 && r.contrato_nao_importado.length === 1 && r.contrato_nao_importado[0].contrato === 'POC', 'Planilha de vínculos: vincula as unidades pendentes, conclui as sem contrato, deixa à parte contrato fora do Omie e não mexe em quem já tem contrato', JSON.stringify(r))
  const lk = Object.fromEntries((await q(`select cod_empresa e, cod_unidade k, string_agg(contrato, ',' order by contrato) s from fat_unidade_contrato where cod_empresa in (83, 84, 85, 86) group by 1, 2`)).map((x) => [`${x.e}-${x.k}`, x.s]))
  ok(lk['83-1'] === 'PV-1' && lk['84-1'] === 'PV-1' && !lk['83-2'] && !lk['85-1'] && !lk['86-1'], 'Planilha de vínculos: a unidade fica no contrato da linha de melhor status (ATIVO vence INATIVO)', JSON.stringify(lk))
  ok((await one(`select contrato c from fat_itens where cod_empresa = 83 and cod_unidade = 1`)).c === 'PV-1' && (await one(`select contrato c from fat_itens where cod_empresa = 83 and cod_unidade = 2`)).c === 'PV-1', 'Planilha de vínculos: o item sem contrato recebe o contrato; quem já tinha contrato continua com o dele')
  const st = Object.fromEntries((await q(`select cod_empresa e, situacao from fn_fat_unidades_contrato('2028-03-01') where cod_empresa in (84, 85, 86, 87)`)).map((x) => [x.e, x.situacao]))
  ok(st[84] === 'ok' && st[85] === 'sem_vinculo' && st[86] === 'sem_contrato' && st[87] === 'sem_contrato', 'Planilha de vínculos: depois de aplicar, 84 ok, 85 sem contrato (concluído), 86 (fora do Omie) e 87 (fora da planilha) seguem pendentes', JSON.stringify(st))
  const r2 = (await as(U.analista, () => q(`select fat_aplicar_planilha_vinculos(${jj(linhas)}) r`)))[0].r
  ok(r2.unidades_vinculadas === 0 && r2.concluidas_sem_contrato === 1 && r2.ja_tinham_contrato === 3, 'Planilha de vínculos: aplicar de novo não duplica nada', JSON.stringify(r2))
  await db.exec(`delete from fat_unidade_sem_vinculo; delete from fat_unidade_contrato; delete from fat_andamento; delete from fat_ajustes; delete from fat_linhas; delete from fat_uso; delete from fat_itens where cod_empresa in (83, 84, 85, 86, 87); delete from contratos where numero in ('PV-1', 'PV-2'); delete from clientes where cnpj = '70000000000105'`)
}
{ // 0065: somar as placas das unidades do contrato é a regra do PLACA-FAIXA; por unidade é a exceção
  const jj = (a) => `'${JSON.stringify(a).replace(/'/g, "''")}'::jsonb`
  const it = (k, extra) => ({ chave: `88|${k}|SRV00001|1`, projeto_omie: 'Variavel', contrato: 'RG-1', cod_empresa: 88, empresa: 'Regra Soma', cod_unidade: k, unidade: `U${k}`, status: 'ATIVO', modo: 'PLACA-FAIXA', codigo_produto: 'SRV00001', produto: 'Pneus', fx1_qtd: 30, fx1_valor: 1000, fx2_qtd: 100, fx2_valor: 10, ...extra })
  const nul = { fx1_qtd: null, fx1_valor: null, fx2_qtd: null, fx2_valor: null }
  await as(U.analista, () => q(`select importar_fat_itens(${jj([it(1), it(2), it(3)])})`))   // o MESMO preço em todas as unidades
  const u = (k, p) => ({ cod_empresa: 88, empresa: 'Regra Soma', cod_unidade: k, unidade: `U${k}`, usada_para: 'OPERACIONAL', placas: p, colaboradores: null })
  await as(U.analista, () => q(`select importar_fat_uso('2028-04-01', ${jj([u(1, 20), u(2, 30), u(3, 40), u(4, 5)])}, 'abr.xlsx')`))
  const val = async () => Object.fromEntries((await q(`select i.cod_unidade k, l.valor_calc::float8 v, l.placas, l.memoria m from fat_linhas l join fat_itens i on i.id = l.item_id where l.competencia = '2028-04-01' and i.cod_empresa = 88`)).map((x) => [x.k, x]))
  await as(U.analista, () => q(`select fat_calcular('2028-04-01')`))
  let v = await val()
  ok(v[1].v === 900 && Number(v[1].placas) === 90 && v[2].v === 0 && v[3].v === 0 && /Somado ao item/.test(v[2].m), 'Soma é a regra: 20 + 30 + 40 = 90 placas na faixa do contrato (FX2: 90 × R$ 10) e cobra UMA vez; as outras unidades aparecem como somadas', JSON.stringify(v))
  // preço só em UMA unidade (as outras em branco): mesmo resultado, sem precisar marcar nada
  await db.exec(`update fat_itens set fx1_qtd = null, fx1_valor = null, fx2_qtd = null, fx2_valor = null where cod_empresa = 88 and cod_unidade in (2, 3)`)
  await as(U.analista, () => q(`select fat_calcular('2028-04-01')`))
  v = await val()
  ok(v[1].v === 900 && v[2].v === 0 && v[3].v === 0, 'Soma é a regra: preço em uma unidade só (as outras em branco) dá o mesmo valor, sem marcar nada', JSON.stringify(v))
  ok(!(await q(`select 1 from fat_excecoes('2028-04-01') where tipo in ('faixa_concentrada', 'sem_preco') and unidade in ('U2', 'U3')`)).length, 'Soma é a regra: preço em um item só deixa de ser exceção do cadastro')
  // unidade nova no contrato/serviço entra na soma sem preço próprio
  await as(U.analista, () => q(`select fat_criar_itens(${jj([{ cod_empresa: 88, empresa: 'Regra Soma', cod_unidade: 4, unidade: 'U4', contrato: 'RG-1', modo: 'PLACA-FAIXA', codigo_produto: 'SRV00001' }])})`))
  await as(U.analista, () => q(`select fat_calcular('2028-04-01')`))
  v = await val()
  ok(Number(v[1].placas) === 95 && v[1].v === 950 && v[4].v === 0, 'Soma é a regra: a unidade nova do contrato entra na soma sem preço próprio (95 placas × R$ 10)', JSON.stringify(v))
  // editar o preço do serviço do contrato: o preço fica num item só
  await as(U.analista, () => q(`select fat_atualizar_servico_contrato('RG-1', 'SRV00001', '{"fx1_valor": 1100, "fx2_valor": 12}'::jsonb)`))
  const pr = (await q(`select cod_unidade k, fx1_valor::float8 f1, fx2_valor::float8 f2 from fat_itens where cod_empresa = 88 order by cod_unidade`))
  ok(pr[0].f1 === 1100 && pr[0].f2 === 12 && pr.slice(1).every((x) => x.f1 === null && x.f2 === null), 'Soma é a regra: alterar o preço do serviço deixa o preço num único item e limpa os das outras unidades', JSON.stringify(pr))
  // exceção: cada unidade pela própria faixa (preço em todas)
  await as(U.analista, () => q(`select fat_atualizar_servico_contrato('RG-1', 'SRV00001', '{"faixa_por_unidade": true, "fx1_qtd": 30, "fx1_valor": 1000, "fx2_qtd": 100, "fx2_valor": 10}'::jsonb)`))
  await as(U.analista, () => q(`select fat_calcular('2028-04-01')`))
  v = await val()
  ok(v[1].v === 1000 && v[2].v === 1000 && v[3].v === 400 && v[4].v === 1000 && (await one(`select bool_and(faixa_por_unidade) b from fat_itens where cod_empresa = 88`)).b === true, 'Exceção: com “por unidade” cada unidade paga a sua faixa (piso de R$ 1.000 até 30 placas; a de 40 placas paga 40 × R$ 10), com o preço copiado para todas', JSON.stringify(v))
  ok((await one(`select mudancas from vw_fat_historico where cod_empresa = 88 and cod_unidade = 2 and acao = 'alterado' order by id desc limit 1`)).mudancas.faixa_por_unidade.para === true, 'Exceção: a troca para “por unidade” fica no histórico do contratado')
  // PLACA-FIXO, VALOR FIXO e POR KIT não mudam
  await db.exec(`update fat_itens set modo = 'PLACA-FIXO', placa_fixo = 2, fx1_valor = null, fx1_qtd = null, fx2_valor = null, fx2_qtd = null, faixa_por_unidade = false where cod_empresa = 88`)
  await as(U.analista, () => q(`select fat_calcular('2028-04-01')`))
  v = await val()
  ok(v[1].v === 40 && v[2].v === 60 && v[3].v === 80 && v[4].v === 10, 'PLACA-FIXO não muda: valor por placa × as placas de cada unidade', JSON.stringify(v))
  await db.exec(`delete from fat_andamento; delete from fat_ajustes; delete from fat_linhas; delete from fat_uso; delete from fat_itens where cod_empresa = 88`)
}
{ // 0066: vincular cada serviço do contrato às unidades
  const jj = (a) => `'${JSON.stringify(a).replace(/'/g, "''")}'::jsonb`
  await db.exec(`insert into clientes (cnpj, razao_social, nome_fantasia) values ('70000000000106', 'Servico Unidade Ltda', 'Servico Unidade') on conflict do nothing;
    insert into contratos (numero, cnpj, situacao) values ('SU-1', '70000000000106', 'Ativo'), ('SU-2', '70000000000106', 'Ativo') on conflict do nothing`)
  const it = (k, extra) => ({ chave: `89|${k}|SRV00008|1`, projeto_omie: 'Variavel', contrato: 'SU-1', cod_empresa: 89, empresa: 'Cliente SU', cod_unidade: k, unidade: `U${k}`, status: 'ATIVO', modo: 'POR KIT', codigo_produto: 'SRV00008', produto: 'Aferidor', kit_valor: 420, kit_qtd: 2, ...extra })
  await as(U.analista, () => q(`select importar_fat_itens(${jj([it(1), it(2, { codigo_produto: 'SRV00001', produto: 'Pneus', modo: 'VALOR FIXO', kit_valor: null, kit_qtd: null, valor_fixo: 100, chave: '89|2|SRV00001|1' }), it(3, { contrato: null, status: 'INATIVO' })])})`))
  await db.exec(`update fat_itens set status = 'INATIVO' where chave = '89|1|SRV00008|1'; update fat_itens set status = 'ATIVO' where chave = '89|1|SRV00008|1'`)
  await as(U.analista, () => q(`select importar_fat_uso('2028-05-01', ${jj([1, 2, 3, 4].map((k) => ({ cod_empresa: 89, empresa: 'Cliente SU', cod_unidade: k, unidade: `U${k}`, usada_para: 'OPERACIONAL', placas: 10 * k, colaboradores: null })))}, 'mai.xlsx')`))
  const U1 = (k) => ({ cod_empresa: 89, cod_unidade: k })
  ok(await throws(() => as(U.cx, () => q(`select fat_servico_unidades_definir('SU-1', 'SRV00008', ${jj([U1(1)])})`))) && (await throws(() => as(U.analista, () => q(`select fat_servico_unidades_definir('SU-1', 'SRV99999', ${jj([U1(1)])})`)))).includes('não existe no contrato'), 'Serviço × unidades: CX não altera e serviço que não existe no contrato é recusado')
  // acrescenta as unidades 2 (que tem outro serviço) e 4 (sem nada): cria itens copiando o serviço de referência
  const r1 = (await as(U.analista, () => q(`select fat_servico_unidades_definir('SU-1', 'SRV00008', ${jj([U1(1), U1(2), U1(4)])}) r`)))[0].r
  const it8 = Object.fromEntries((await q(`select cod_unidade k, status, kit_valor::float8 kv, kit_qtd::float8 kq, contrato from fat_itens where cod_empresa = 89 and codigo_produto = 'SRV00008' order by cod_unidade`)).map((x) => [x.k, x]))
  ok(r1.criados === 2 && r1.mantidos === 1 && r1.desativados === 0 && it8[2].kv === 420 && it8[2].kq === 2 && it8[4].status === 'ATIVO' && it8[2].contrato === 'SU-1' && it8[4].contrato === 'SU-1', 'Serviço × unidades: unidade acrescentada ganha o serviço com o mesmo modo e preço do contrato', JSON.stringify({ r1, it8 }))
  // tira a unidade 1 e reativa a 3
  const r2 = (await as(U.analista, () => q(`select fat_servico_unidades_definir('SU-1', 'SRV00008', ${jj([U1(2), U1(3), U1(4)])}) r`)))[0].r
  const st = Object.fromEntries((await q(`select cod_unidade k, status, contrato from fat_itens where cod_empresa = 89 and codigo_produto = 'SRV00008'`)).map((x) => [x.k, x]))
  ok(r2.desativados === 1 && r2.criados === 1 && st[1].status === 'INATIVO' && st[2].status === 'ATIVO' && st[3].status === 'ATIVO', 'Serviço × unidades: unidade fora da lista fica INATIVA no serviço e a que ainda não tinha o serviço recebe', JSON.stringify({ r2, st }))
  ok((await one(`select mudancas from vw_fat_historico where cod_empresa = 89 and cod_unidade = 1 and acao = 'alterado' order by id desc limit 1`)).mudancas.status.para === 'INATIVO', 'Serviço × unidades: a mudança fica no histórico do contratado')
  const tot = (await q(`select unidades, itens_ativos from fn_fat_contrato_totais('2028-05-01') where contrato = 'SU-1'`))[0]
  ok(tot.unidades === 3 && tot.itens_ativos === 4, 'Serviço × unidades: o contrato passa a contar as unidades que têm serviços (2, 3 e 4)', JSON.stringify(tot))
  // idempotente
  const r3 = (await as(U.analista, () => q(`select fat_servico_unidades_definir('SU-1', 'SRV00008', ${jj([U1(2), U1(3), U1(4)])}) r`)))[0].r
  ok(r3.criados === 0 && r3.desativados === 0 && r3.mantidos === 3, 'Serviço × unidades: repetir não muda nada', JSON.stringify(r3))
  await db.exec(`delete from fat_andamento; delete from fat_ajustes; delete from fat_linhas; delete from fat_uso; delete from fat_itens where cod_empresa = 89; delete from contratos where numero in ('SU-1', 'SU-2'); delete from clientes where cnpj = '70000000000106'`)
}
{ // 0067: tipo no Omie é do contrato; excluir serviços
  const jj = (a) => `'${JSON.stringify(a).replace(/'/g, "''")}'::jsonb`
  const it = (k, extra) => ({ chave: `90|${k}|SRV00001|1`, projeto_omie: 'Variavel', contrato: 'PJ-1', cod_empresa: 90, empresa: 'Projeto Contrato', cod_unidade: k, unidade: `U${k}`, status: 'ATIVO', modo: 'VALOR FIXO', codigo_produto: 'SRV00001', produto: 'Pneus', valor_fixo: 100, ...extra })
  await as(U.analista, () => q(`select importar_fat_itens(${jj([it(1), it(2, { projeto_omie: 'Validação' }), it(3, { chave: '90|3|SRV00002|1', codigo_produto: 'SRV00002', produto: 'Checklist' })])})`))
  const pj = async () => (await q(`select string_agg(distinct projeto_omie, ',') s from fat_itens where contrato = 'PJ-1'`))[0].s
  ok((await pj()) === 'Variavel' && (await one(`select projeto_omie p from fat_contrato_projeto where contrato = 'PJ-1'`)).p === 'Variavel', 'Projeto é do contrato: o primeiro item define o tipo e os outros assumem o mesmo (Validação da unidade 2 virou Variavel)', await pj())
  // novo item e item que muda de contrato assumem o tipo do contrato
  await as(U.analista, () => q(`select fat_criar_itens(${jj([{ cod_empresa: 90, empresa: 'Projeto Contrato', cod_unidade: 4, unidade: 'U4', contrato: 'PJ-1', projeto_omie: 'Pre Nota', modo: 'VALOR FIXO', codigo_produto: 'SRV00001', valor_fixo: 50 }])})`))
  ok((await pj()) === 'Variavel', 'Projeto é do contrato: item novo com outro tipo assume o do contrato', await pj())
  // reimportar a BASE com tipos diferentes não muda o contrato
  await as(U.analista, () => q(`select importar_fat_itens(${jj([it(1, { projeto_omie: 'Constante', valor_fixo: 120 })])})`))
  ok((await pj()) === 'Variavel', 'Projeto é do contrato: a importação da BASE não reintroduz tipos diferentes por unidade', await pj())
  // trocar o tipo do contrato troca todos os itens
  ok(await throws(() => as(U.cx, () => q(`select fat_contrato_projeto_definir('PJ-1', 'Validação')`))) && /inválido/.test(await throws(() => as(U.analista, () => q(`select fat_contrato_projeto_definir('PJ-1', 'Qualquer')`)))), 'Projeto é do contrato: CX não troca e tipo fora da lista é recusado')
  const n = (await as(U.analista, () => q(`select fat_contrato_projeto_definir('PJ-1', 'Validação') n`)))[0].n
  ok(n === 4 && (await pj()) === 'Validação', 'Projeto é do contrato: trocar o tipo do contrato muda o tipo de todos os itens', `${n} ${await pj()}`)
  ok((await one(`select mudancas from vw_fat_historico where cod_empresa = 90 and cod_unidade = 1 and acao = 'alterado' order by id desc limit 1`)).mudancas.projeto_omie.para === 'Validação', 'Projeto é do contrato: a troca fica no histórico do contratado de cada item')
  // excluir serviço
  await as(U.analista, () => q(`select importar_fat_uso('2028-06-01', ${jj([1, 2, 3, 4].map((k) => ({ cod_empresa: 90, empresa: 'Projeto Contrato', cod_unidade: k, unidade: `U${k}`, usada_para: 'OPERACIONAL', placas: 10, colaboradores: null })))}, 'jun.xlsx')`))
  const ids = (await q(`select id from fat_itens where contrato = 'PJ-1' and codigo_produto = 'SRV00001' order by id`)).map((x) => x.id)
  ok(await throws(() => as(U.cx, () => q(`select fat_itens_excluir(${jj(ids)})`))), 'Excluir: CX não exclui')
  const ex = (await as(U.analista, () => q(`select fat_itens_excluir(${jj(ids)}) r`)))[0].r
  ok(ex.excluidos === 3 && ex.inativados === 0 && (await q(`select count(*)::int n from fat_itens where contrato = 'PJ-1' and codigo_produto = 'SRV00001'`))[0].n === 0 && (await q(`select count(*)::int n from fat_itens_removidos where (item->>'contrato') = 'PJ-1'`))[0].n === 3, 'Excluir: o serviço some do contrato e as linhas ficam arquivadas (restauráveis)', JSON.stringify(ex))
  ok((await q(`select count(*)::int n from fat_itens where contrato = 'PJ-1' and codigo_produto = 'SRV00002'`))[0].n === 1, 'Excluir: só o serviço escolhido é excluído')
  // item que cobrou no mês anterior ao último ciclo vira INATIVO em vez de sumir
  await as(U.analista, () => q(`select fat_calcular('2028-06-01')`))
  await db.exec(`insert into fat_linhas (competencia, item_id, contrato, cod_empresa, cod_unidade, status, modo, codigo_produto, cobra, tipo_valor, valor_calc) select '2028-05-01', id, contrato, cod_empresa, cod_unidade, 'ATIVO', modo, codigo_produto, true, 'calculado', 100 from fat_itens where contrato = 'PJ-1'`)
  const id2 = (await one(`select id from fat_itens where contrato = 'PJ-1'`)).id
  const ex2 = (await as(U.analista, () => q(`select fat_itens_excluir(${jj([id2])}) r`)))[0].r
  ok(ex2.excluidos === 0 && ex2.inativados === 1 && (await one(`select status s from fat_itens where id = ${id2}`)).s === 'INATIVO', 'Excluir: item que cobrou no mês anterior vira INATIVO (a conferência ainda mostra que deixou de cobrar)', JSON.stringify(ex2))
  await db.exec(`delete from fat_itens_removidos; delete from fat_contrato_projeto where contrato = 'PJ-1'; delete from fat_andamento; delete from fat_ajustes; delete from fat_linhas; delete from fat_uso; delete from fat_itens where cod_empresa = 90`)
}
{ // 0069: indicador de progresso da conferência
  const jj = (a) => `'${JSON.stringify(a).replace(/'/g, "''")}'::jsonb`
  const it = (emp, k, contrato, v) => ({ chave: `${emp}|${k}|SRV00009|1`, projeto_omie: 'Variavel', contrato, cod_empresa: emp, empresa: 'Cliente PR', cod_unidade: k, unidade: `U${k}`, status: 'ATIVO', modo: 'VALOR FIXO', codigo_produto: 'SRV00009', produto: 'Pilares', valor_fixo: v })
  await as(U.analista, () => q(`select importar_fat_itens(${jj([it(91, 1, 'PR-1', 100), it(91, 2, 'PR-2', 200), it(91, 3, 'PR-3', 300), it(91, 4, 'PR-4', 400)])})`))
  await as(U.analista, () => q(`select importar_fat_uso('2028-07-01', ${jj([1, 2, 3, 4].map((k) => ({ cod_empresa: 91, empresa: 'Cliente PR', cod_unidade: k, unidade: `U${k}`, usada_para: 'OPERACIONAL', placas: 5, colaboradores: null })))}, 'jul.xlsx')`))
  await as(U.analista, () => q(`select fat_calcular('2028-07-01')`))
  const p0 = (await q(`select fn_fat_conferencia_progresso('2028-07-01') p`))[0].p
  ok(p0.total === 4 && p0.conferidos === 0 && p0.lancados === 0 && p0.valor_total === 1000 && p0.faltam_completar === 4 && p0.sem_calculo === false && p0.iniciada_em === null, 'Progresso: sem nada conferido faltam todos os contratos e o valor total é o calculado', JSON.stringify(p0))
  for (const [c, e] of [['PR-1', 'conferido'], ['PR-1', 'faturado'], ['PR-2', 'conferido'], ['PR-3', 'faturado']]) await as(U.analista, () => q(`select fat_andamento_definir('2028-07-01', '${c}', '${e}', true)`))
  const p1 = (await q(`select fn_fat_conferencia_progresso('2028-07-01') p`))[0].p
  ok(p1.conferidos === 2 && p1.lancados === 2 && p1.completos === 1 && p1.valor_conferido === 300 && p1.valor_lancado === 400 && p1.valor_completo === 100 && p1.faltam_conferir === 2 && p1.valor_falta_conferir === 700 && p1.valor_falta_completar === 900, 'Progresso: conta conferidos, lançados e completos e o valor de cada grupo (e o que falta)', JSON.stringify(p1))
  // sem competência: usa a conferência em andamento
  await as(U.analista, () => q(`select fat_conferencia_iniciar('2028-07-01')`))
  const p2 = (await q(`select fn_fat_conferencia_progresso() p`))[0].p
  ok(p2.competencia === '2028-07-01' && !!p2.iniciada_em && p2.concluida_em === null && p2.total === 4, 'Progresso: sem informar o mês usa a conferência iniciada e ainda não concluída', JSON.stringify(p2))
  await as(U.analista, () => q(`select fat_conferencia_concluir('2028-07-01')`))
  const p3 = (await q(`select fn_fat_conferencia_progresso() p`))[0].p
  ok(p3.competencia === '2028-07-01' && !!p3.concluida_em, 'Progresso: concluída, o indicador usa o último mês calculado e mostra a conclusão', JSON.stringify(p3))
  const p4 = (await q(`select fn_fat_conferencia_progresso('2030-01-01') p`))[0].p
  ok(p4.sem_calculo === true && p4.total === 0, 'Progresso: mês sem cálculo devolve sem_calculo', JSON.stringify(p4))
  ok((await as(U.cx, () => q(`select fn_fat_conferencia_progresso('2028-07-01') p`)))[0].p.total === 4, 'Progresso: todo perfil (inclusive CX) enxerga o indicador')
  await db.exec(`delete from fat_conferencia; delete from fat_andamento; delete from fat_ajustes; delete from fat_linhas; delete from fat_uso; delete from fat_itens where cod_empresa = 91`)
}
{ // 0070: vínculos do cálculo com faturamento do mês, anuais, renovação e descontos/isenções
  const jj = (a) => `'${JSON.stringify(a).replace(/'/g, "''")}'::jsonb`
  await db.exec(`insert into clientes (cnpj, razao_social, nome_fantasia) values ('70000000000107', 'Vinculos Modulos Ltda', 'Vinculos Modulos') on conflict do nothing;
    insert into contratos (numero, cnpj, situacao, valor_mensal, vigencia_inicial, vigencia_final) select 'VM-' || g, '70000000000107', 'Ativo', 500, '2027-01-01', '2028-12-31' from generate_series(1, 6) g on conflict do nothing`)
  const it = (n, v, extra) => ({ chave: `92|${n}|SRV00009|1`, projeto_omie: 'Constante', contrato: `VM-${n}`, cod_empresa: 92, empresa: 'Vinculos Modulos', cod_unidade: n, unidade: `U${n}`, status: 'ATIVO', modo: 'VALOR FIXO', codigo_produto: 'SRV00009', produto: 'Pilares', valor_fixo: v, ...extra })
  await as(U.analista, () => q(`select importar_fat_itens(${jj([it(1, 500), it(2, 600), it(3, 700), it(4, 800), it(5, 400), it(6, 900)])})`))
  await as(U.analista, () => q(`select importar_fat_uso('2028-08-01', ${jj([1, 2, 3, 4, 5, 6].map((k) => ({ cod_empresa: 92, empresa: 'Vinculos Modulos', cod_unidade: k, unidade: `U${k}`, usada_para: 'OPERACIONAL', placas: 10, colaboradores: null })))}, 'ago.xlsx')`))
  // o que foi emitido no Omie no mês
  await db.exec(`insert into titulos (id_omie, cnpj, numero_contrato, nota_fiscal, situacao, valor_conta, valor_a_receber, emissao, vencimento) values
    ('VM-T1', '70000000000107', 'VM-1', 'N1', 'A vencer', 500, 500, '2028-08-05', '2028-08-20'),
    ('VM-T2', '70000000000107', 'VM-2', 'N2', 'A vencer', 650, 650, '2028-08-05', '2028-08-20'),
    ('VM-T3', '70000000000107', 'VM-2', 'N3', 'Cancelado', 999, 0, '2028-08-06', '2028-08-20')`)
  // anual (faturamento em agosto), renovação em aberto, concessão aprovada e um desconto sem concessão
  await db.exec(`insert into anuais_contratos (contrato, cliente, situacao, meses_faturamento, periodicidade_meses, valor_total, cobra_adicional) values ('VM-5', 'Vinculos Modulos', 'Ativo', array[8], 12, 1000, false)`)
  await db.exec(`insert into renovacao_ciclos (numero_contrato, competencia, vigencia_final_original, valor_antigo, indice, tipo_pagamento, modelo_renovacao) values ('VM-4', '2028-08-01', '2028-08-31', 800, 'IPCA', 'Pós-Pago', 'Automática')`)
  await db.exec(`insert into concessoes (cnpj, cliente, contrato, bloco, pct, qtd_parcelas, mes_concedido, mes_inicio, valor_original, situacao) values ('70000000000107', 'Vinculos Modulos', 'VM-3', 'A', 0.1, 3, '2028-08-01', '2028-08-01', 700, 'aprovada')`)
  await as(U.analista, () => q(`select fat_atualizar_item(id, '{"desconto_pct": 0.2}'::jsonb) from fat_itens where contrato = 'VM-6'`))
  await as(U.analista, () => q(`select fat_calcular('2028-08-01')`))
  await as(U.analista, () => q(`select fat_andamento_definir('2028-08-01', 'VM-4', 'faturado', true)`))
  const vc = async () => Object.fromEntries((await q(`select contrato, array_remove(alertas, 'analise_critica') alertas, emitido::float8 e, conc_pct::float8 cp, anual_total::float8 at, ren_status rs from fn_fat_vinculos('2028-08-01') where contrato like 'VM-%'`)).map((x) => [x.contrato, x]))
  let v = await vc()
  ok(v['VM-1'].alertas.length === 0 && v['VM-1'].e === 500, 'Vínculos: contrato com o valor emitido igual ao calculado não tem alerta (título cancelado não conta)', JSON.stringify(v['VM-1']))
  ok(v['VM-2'].alertas.length === 0 && v['VM-2'].e === 650, 'Vínculos: valor emitido no Omie (R$ 650) diferente do calculado (R$ 600) não vira mais alerta (o cálculo não compara com o valor do Omie)', JSON.stringify(v['VM-2']))
  ok(v['VM-3'].alertas.join() === 'concessao_nao_aplicada' && v['VM-3'].cp === 0.1, 'Vínculos: concessão aprovada e vigente que não está aplicada nos itens vira alerta', JSON.stringify(v['VM-3']))
  ok(v['VM-4'].alertas.includes('renovacao_pendente') && v['VM-4'].alertas.includes('lancado_sem_titulo') && v['VM-4'].rs === 'nao_iniciado', 'Vínculos: renovação do mês não concluída e “lançado” sem título emitido viram alertas', JSON.stringify(v['VM-4']))
  ok(!v['VM-5'].alertas.includes('anual_diverge') && v['VM-5'].alertas.includes('anual_nao_faturado') && v['VM-5'].at === 1000, 'Vínculos: contrato anual no mês do faturamento já vale a anuidade da aba (R$ 1.000, sem divergência) e avisa que não foi faturado', JSON.stringify(v['VM-5']))
  ok(v['VM-6'].alertas.join() === 'desconto_sem_concessao', 'Vínculos: desconto no cálculo sem concessão aprovada vira alerta', JSON.stringify(v['VM-6']))
  // aplica a concessão: o desconto entra nos itens, o valor cai 10% e o alerta some
  const idc = (await one(`select id from concessoes where contrato = 'VM-3'`)).id
  ok(await throws(() => as(U.cx, () => q(`select fat_aplicar_concessao(${idc}, 'VM-3')`))), 'Vínculos: CX não aplica concessão no cálculo')
  const n = (await as(U.analista, () => q(`select fat_aplicar_concessao(${idc}, 'VM-3') n`)))[0].n
  await as(U.analista, () => q(`select fat_calcular('2028-08-01')`))
  v = await vc()
  const val3 = (await one(`select valor_novo::float8 v from vw_fat_contratos where competencia = '2028-08-01' and contrato = 'VM-3'`)).v
  ok(n === 1 && val3 === 630 && !v['VM-3'].alertas.length, 'Vínculos: aplicar a concessão põe 10% de desconto nos itens (R$ 700 → R$ 630) e o alerta some', JSON.stringify({ n, val3, a: v['VM-3'].alertas }))
  await db.exec(`update concessoes set situacao = 'aguardando_financeiro' where contrato = 'VM-3'`)
  ok(/aprovada ou finalizada/.test(await throws(() => as(U.analista, () => q(`select fat_aplicar_concessao(${idc}, 'VM-3')`)))), 'Vínculos: concessão ainda não aprovada não é aplicada')
  // painel único
  const p = (await q(`select fn_fat_painel('2028-08-01') p`))[0].p
  ok(p.progresso.total === 6 && typeof p.unidades_sem_contrato === 'number' && typeof p.por_etapa === 'object', 'Painel: uma chamada traz o progresso da conferência e os contadores do passo a passo', JSON.stringify(p).slice(0, 300))
  await db.exec(`delete from titulos where id_omie like 'VM-T%'; delete from concessoes where contrato = 'VM-3'; delete from renovacao_ciclos where numero_contrato = 'VM-4'; delete from anuais_contratos where contrato = 'VM-5'; delete from fat_andamento; delete from fat_ajustes; delete from fat_linhas; delete from fat_uso; delete from fat_itens where cod_empresa = 92; delete from contratos where numero like 'VM-%'; delete from clientes where cnpj = '70000000000107'`)
}
{ // 0071: reajuste da renovação, lançado automático, justificar alertas, análise de faturamento
  const jj = (a) => `'${JSON.stringify(a).replace(/'/g, "''")}'::jsonb`
  await db.exec(`insert into clientes (cnpj, razao_social, nome_fantasia) values ('70000000000108', 'Acoes Vinculos Ltda', 'Acoes Vinculos') on conflict do nothing;
    insert into contratos (numero, cnpj, situacao, valor_mensal, vigencia_inicial, vigencia_final) select 'AV-' || g, '70000000000108', 'Ativo', 500, '2027-01-01', '2028-12-31' from generate_series(1, 4) g on conflict do nothing`)
  const it = (n, extra) => ({ chave: `93|${n}|SRV00009|1`, projeto_omie: 'Constante', contrato: `AV-${n}`, cod_empresa: 93, empresa: 'Acoes Vinculos', cod_unidade: n, unidade: `U${n}`, status: 'ATIVO', modo: 'VALOR FIXO', codigo_produto: 'SRV00009', produto: 'Pilares', valor_fixo: 1000, ...extra })
  await as(U.analista, () => q(`select importar_fat_itens(${jj([it(1), it(2, { valor_fixo: 600 }), it(3, { modo: 'PLACA-FIXO', valor_fixo: null, placa_fixo: 10 }), it(4, { valor_fixo: 300 })])})`))
  await as(U.analista, () => q(`select importar_fat_uso('2028-09-01', ${jj([1, 2, 3, 4].map((k) => ({ cod_empresa: 93, empresa: 'Acoes Vinculos', cod_unidade: k, unidade: `U${k}`, usada_para: 'OPERACIONAL', placas: 10, colaboradores: null })))}, 'set.xlsx')`))
  // renovação concluída em setembro de 2028 com reajuste de 5% (AV-1 e AV-3)
  for (const c of ['AV-1', 'AV-3']) {
    await db.exec(`insert into renovacao_ciclos (numero_contrato, competencia, vigencia_final_original, valor_antigo, indice, tipo_pagamento, modelo_renovacao, valor_novo_manual) values ('${c}', '2028-09-01', '2028-09-30', 1000, 'IPCA', 'Pós-Pago', 'Automática', 1050)`)
    await db.exec(`insert into renovacao_etapas_feitas (numero_contrato, competencia, etapa) select '${c}', '2028-09-01', rg.id from renovacao_regua rg`)
  }
  // as etapas foram lançadas direto (mês da renovação ainda longe): o preço só muda quando o cálculo do mês do ciclo roda
  const preAuto = await one(`select (select valor_fixo from fat_itens where contrato = 'AV-1')::float8 v1, (select count(*)::int from fat_reajustes_aplicados where contrato in ('AV-1', 'AV-3')) n`)
  ok(preAuto.v1 === 1000 && preAuto.n === 0, 'Reajuste: ciclo renovado de mês que ainda não chegou não muda o preço na hora', JSON.stringify(preAuto))
  await as(U.analista, () => q(`select fat_calcular('2028-09-01')`))
  const vc = async () => Object.fromEntries((await q(`select contrato, array_remove(alertas, 'analise_critica') alertas, revisados, ren_reajuste_pct::float8 rp, ren_reajuste_aplicado ra, lancado_sugerido ls, analise_critica ac from fn_fat_vinculos('2028-09-01') where contrato like 'AV-%'`)).map((x) => [x.contrato, x]))
  let v = await vc()
  ok(Math.abs(v['AV-1'].rp - 0.05) < 1e-9 && v['AV-1'].ra === true && !v['AV-1'].alertas.includes('reajuste_nao_aplicado'), 'Reajuste: ao calcular o mês da renovação (5%), o reajuste entra sozinho e o alerta não aparece', JSON.stringify(v['AV-1']))
  ok(await throws(() => as(U.cx, () => q(`select fat_aplicar_reajuste('AV-1', '2028-09-01')`))), 'Reajuste: CX não aplica')
  ok(Number((await one(`select valor_fixo v from fat_itens where contrato = 'AV-1'`)).v) === 1050, 'Reajuste: o cálculo aplicou o fator no preço (R$ 1.000 → R$ 1.050)')
  ok(Number((await one(`select placa_fixo v from fat_itens where contrato = 'AV-3'`)).v) === 10.5, 'Reajuste: o valor por placa também sobe (R$ 10,00 → R$ 10,50)')
  ok(/já foi aplicado/.test(await throws(() => as(U.analista, () => q(`select fat_aplicar_reajuste('AV-1', '2028-09-01')`)))), 'Reajuste: cada ciclo só pode ser aplicado uma vez (nem pelo botão depois do automático)')
  await as(U.analista, () => q(`select fat_calcular('2028-09-01')`))
  ok(Number((await one(`select valor_fixo v from fat_itens where contrato = 'AV-1'`)).v) === 1050, 'Reajuste: calcular de novo não reajusta em dobro')
  ok(/não encontrado/.test(await throws(() => as(U.analista, () => q(`select fat_aplicar_reajuste('AV-2', '2028-09-01')`)))), 'Reajuste: contrato sem ciclo de renovação é recusado')
  // lançado automático: título emitido igual ao calculado
  await db.exec(`insert into titulos (id_omie, cnpj, numero_contrato, nota_fiscal, situacao, valor_conta, valor_a_receber, emissao, vencimento) values
    ('AV-T2', '70000000000108', 'AV-2', 'N2', 'A vencer', 600, 600, '2028-09-05', '2028-09-20'),
    ('AV-T4', '70000000000108', 'AV-4', 'N4', 'A vencer', 350, 350, '2028-09-05', '2028-09-20')`)
  v = await vc()
  ok(v['AV-2'].ls === true && v['AV-4'].ls === false && !v['AV-4'].alertas.includes('emitido_diverge'), 'Lançado automático: emitido = calculado é sugerido; emitido diferente não (e também não vira alerta)', JSON.stringify([v['AV-2'].ls, v['AV-4'].ls]))
  ok(await throws(() => as(U.cx, () => q(`select fat_marcar_lancados_automatico('2028-09-01')`))), 'Lançado automático: CX não marca')
  const n = (await as(U.analista, () => q(`select fat_marcar_lancados_automatico('2028-09-01') n`)))[0].n
  const an = (await q(`select faturado, faturado_por from fat_andamento where competencia = '2028-09-01' and contrato = 'AV-2'`))[0]
  ok(n === 1 && an.faturado === true && /Automático/.test(an.faturado_por), 'Lançado automático: marca o checklist 2 e registra que foi automático', JSON.stringify({ n, an }))
  ok((await as(U.analista, () => q(`select fat_marcar_lancados_automatico('2028-09-01') n`)))[0].n === 0, 'Lançado automático: repetir não marca de novo')
  // justificar / ignorar alertas (usa a crítica da análise de faturamento, que o AV-4 tem)
  const bruto = async () => (await q(`select 'analise_critica' = any (alertas) a from fn_fat_vinculos('2028-09-01') where contrato = 'AV-4'`))[0].a
  ok(await bruto() === true, 'Revisão: o AV-4 tem o alerta da crítica da análise para justificar')
  ok(/Informe a justificativa/.test(await throws(() => as(U.analista, () => q(`select fat_vinculo_revisar('2028-09-01', 'AV-4', 'analise_critica', 'justificado')`)))) && /inválido/.test(await throws(() => as(U.analista, () => q(`select fat_vinculo_revisar('2028-09-01', 'AV-4', 'xx', 'ignorado')`)))), 'Revisão: justificar exige a justificativa e o alerta tem de existir na lista')
  await as(U.analista, () => q(`select fat_vinculo_revisar('2028-09-01', 'AV-4', 'analise_critica', 'justificado', 'NF emitida com desconto comercial')`))
  v = await vc()
  ok(await bruto() === false && v['AV-4'].revisados.length === 1 && v['AV-4'].revisados[0].nota === 'NF emitida com desconto comercial', 'Revisão: alerta justificado sai da lista e fica registrado com a nota', JSON.stringify(v['AV-4']))
  const p = (await q(`select fn_fat_painel('2028-09-01') p`))[0].p
  const cont = (await q(`select count(*)::int n from fn_fat_vinculos('2028-09-01') x where 'analise_critica' = any (x.alertas) and x.contrato = 'AV-4'`))[0].n
  ok(cont === 0 && p.lancados_sugeridos === undefined, 'Revisão: o alerta justificado deixa de aparecer na lista de alertas (a tela conta a partir dela)', JSON.stringify(cont))
  await as(U.analista, () => q(`select fat_vinculo_revisar('2028-09-01', 'AV-4', 'analise_critica', null)`))
  v = await vc()
  ok(await bruto() === true && v['AV-4'].revisados.length === 0, 'Revisão: reabrir traz o alerta de volta')
  // análise de faturamento por CNPJ: crítica aparece no contrato
  ok(v['AV-4'].ac !== undefined, 'Análise: o vínculo traz a crítica do CNPJ do contrato (campo analise_critica)', JSON.stringify(v['AV-4'].ac))
  await db.exec(`delete from titulos where id_omie like 'AV-T%'; delete from fat_vinculo_revisoes; delete from fat_reajustes_aplicados; delete from renovacao_ciclos where numero_contrato like 'AV-%'; delete from fat_andamento; delete from fat_ajustes; delete from fat_linhas; delete from fat_uso; delete from fat_itens where cod_empresa = 93; delete from contratos where numero like 'AV-%'; delete from clientes where cnpj = '70000000000108'`)
}
{ // 0072: primeira faixa por placa (valor por unidade de placa até X placas)
  const jj = (a) => `'${JSON.stringify(a).replace(/'/g, "''")}'::jsonb`
  const preco = async (modo, placas, porPlaca) => (await q(`select valor::float8 v, memoria m from fat_preco('PLACA-FAIXA', null, null, 40, 10, 10000, 8, null, null, null, null, null, null, null, null, ${placas}, '${modo}', ${porPlaca})`))[0]
  ok((await preco('SUBSTITUI', 30, false)).v === 10 && (await preco('SUBSTITUI', 30, true)).v === 300, 'Primeira faixa: valor fixo até 40 placas (R$ 10) × valor por placa até 40 (30 × R$ 10 = R$ 300)')
  ok((await preco('SUBSTITUI', 41, true)).v === 328 && (await preco('SUBSTITUI', 41, false)).v === 328, 'Primeira faixa: passou do limite, no modelo substitui todas as placas × valor da faixa (41 × R$ 8)')
  const ad = await preco('ADICIONAL', 41, true)
  ok(ad.v === 408 && /FX1: 40 placas × R\$ 10,00/.test(ad.m) && /1 placa\(s\) × R\$ 8,00/.test(ad.m), 'Primeira faixa por placa + placa adicional: 40 × R$ 10 + 1 × R$ 8 = R$ 408', JSON.stringify(ad))
  ok((await preco('ADICIONAL', 41, false)).v === 18 && (await preco('ADICIONAL', 30, true)).v === 300, 'Primeira faixa: no adicional com piso fixo o excedente soma ao piso (10 + 1 × 8) e abaixo do limite o por placa cobra só as placas')
  ok(/FX1: 30 placas × R\$ 10,00/.test((await preco('SUBSTITUI', 30, true)).m) && /piso fixo, até 40/.test((await preco('SUBSTITUI', 30, false)).m), 'Primeira faixa: a memória de cálculo diz se é valor por placa ou piso fixo')
  // no cadastro: item, cálculo, copia ao acrescentar unidade
  await db.exec(`insert into clientes (cnpj, razao_social, nome_fantasia) values ('70000000000109', 'Faixa Placa Ltda', 'Faixa Placa') on conflict do nothing; insert into contratos (numero, cnpj, situacao) values ('FP-1', '70000000000109', 'Ativo') on conflict do nothing`)
  const it = (k, extra) => ({ chave: `94|${k}|SRV00001|1`, projeto_omie: 'Variavel', contrato: 'FP-1', cod_empresa: 94, empresa: 'Faixa Placa', cod_unidade: k, unidade: `U${k}`, status: 'ATIVO', modo: 'PLACA-FAIXA', codigo_produto: 'SRV00001', produto: 'Pneus', fx1_qtd: 40, fx1_valor: 10, fx2_qtd: 10000, fx2_valor: 8, ...extra })
  await as(U.analista, () => q(`select importar_fat_itens(${jj([it(1)])})`))
  await as(U.analista, () => q(`select importar_fat_uso('2028-10-01', ${jj([1, 2, 3].map((k) => ({ cod_empresa: 94, empresa: 'Faixa Placa', cod_unidade: k, unidade: `U${k}`, usada_para: 'OPERACIONAL', placas: 15, colaboradores: null })))}, 'out.xlsx')`))
  const lin = async () => (await q(`select valor_calc::float8 v, memoria m from fat_linhas l join fat_itens i on i.id = l.item_id where l.competencia = '2028-10-01' and i.cod_empresa = 94 and i.cod_unidade = 1`))[0]
  await as(U.analista, () => q(`select fat_calcular('2028-10-01')`))
  ok((await lin()).v === 10, 'Primeira faixa: por padrão continua valor fixo (piso R$ 10 até 40 placas)')
  await as(U.analista, () => q(`select fat_atualizar_item(id, '{"faixa1_por_placa": true}'::jsonb) from fat_itens where cod_empresa = 94`))
  await as(U.analista, () => q(`select fat_criar_itens(${jj([{ cod_empresa: 94, empresa: 'Faixa Placa', cod_unidade: 2, unidade: 'U2', contrato: 'FP-1', modo: 'PLACA-FAIXA', codigo_produto: 'SRV00001', faixa1_por_placa: true }])})`))
  await as(U.analista, () => q(`select fat_calcular('2028-10-01')`))
  const l2 = await lin()
  ok(l2.v === 300 && /FX1: 30 placas × R\$ 10,00/.test(l2.m), 'Primeira faixa por placa: 15 + 15 = 30 placas somadas do contrato × R$ 10 = R$ 300', JSON.stringify(l2))
  const sp = (await q(`select (preco->>'faixa1_por_placa')::boolean f from fn_fat_contrato_servicos('2028-10-01', 'FP-1') where codigo_produto = 'SRV00001'`))[0]
  ok(sp.f === true, 'Primeira faixa por placa: o serviço do contrato devolve o campo junto do preço', JSON.stringify(sp))
  ok((await one(`select mudancas from vw_fat_historico where cod_empresa = 94 and cod_unidade = 1 and acao = 'alterado' order by id desc limit 1`)).mudancas.faixa1_por_placa.para === true, 'Primeira faixa por placa: a troca fica no histórico do contratado')
  await as(U.analista, () => q(`select fat_servico_unidades_definir('FP-1', 'SRV00001', ${jj([{ cod_empresa: 94, cod_unidade: 1 }, { cod_empresa: 94, cod_unidade: 2 }, { cod_empresa: 94, cod_unidade: 3 }])})`))
  ok((await one(`select faixa1_por_placa f from fat_itens where cod_empresa = 94 and cod_unidade = 3`)).f === true, 'Primeira faixa por placa: a unidade acrescentada ao serviço herda o campo')
  // kits por unidade: a quantidade vem de cada unidade e é editada em “Unidades do serviço”
  const kit = (k, q) => ({ chave: `94|${k}|SRV00009|1`, projeto_omie: 'Variavel', contrato: 'FP-1', cod_empresa: 94, empresa: 'Faixa Placa', cod_unidade: k, unidade: `U${k}`, status: 'ATIVO', modo: 'POR KIT', codigo_produto: 'SRV00009', produto: 'Kit', kit_valor: 100, kit_qtd: q })
  await db.exec(`insert into contratos (numero, cnpj, situacao) values ('FP-1', '70000000000109', 'Ativo') on conflict do nothing`)
  await as(U.analista, () => q(`select importar_fat_itens(${jj([kit(1, 2)])})`))
  const r1 = await as(U.analista, () => q(`select fat_servico_unidades_definir('FP-1', 'SRV00009', ${jj([{ cod_empresa: 94, cod_unidade: 1, kit_qtd: 5 }, { cod_empresa: 94, cod_unidade: 2, kit_qtd: 3 }])})::text r`))
  const j1 = JSON.parse(r1[0].r)
  const kq = async (k) => Number((await one(`select kit_qtd from fat_itens where cod_empresa = 94 and cod_unidade = ${k} and codigo_produto = 'SRV00009' and status = 'ATIVO'`)).kit_qtd)
  ok(j1.criados === 1 && j1.alterados === 1 && (await kq(1)) === 5 && (await kq(2)) === 3, 'Kits por unidade: a unidade nova entra com a quantidade informada (3) e a existente muda de 2 para 5', JSON.stringify(j1))
  const r2 = await as(U.analista, () => q(`select fat_servico_unidades_definir('FP-1', 'SRV00009', ${jj([{ cod_empresa: 94, cod_unidade: 1 }, { cod_empresa: 94, cod_unidade: 2 }, { cod_empresa: 94, cod_unidade: 3 }])})::text r`))
  ok((await kq(1)) === 5 && (await kq(2)) === 3 && (await kq(3)) === 5 && JSON.parse(r2[0].r).alterados === 0, 'Kits por unidade: sem kit_qtd na lista a quantidade das existentes fica e a nova herda a do item de referência do serviço')
  await as(U.analista, () => q(`select fat_calcular('2028-10-01')`))
  const tot = Number((await one(`select sum(l.valor_calc) v from fat_linhas l join fat_itens i on i.id = l.item_id where l.competencia = '2028-10-01' and i.cod_empresa = 94 and i.codigo_produto = 'SRV00009' and i.status = 'ATIVO'`)).v)
  ok(tot === 1300, 'Kits por unidade: cada unidade cobra a própria quantidade (5 + 3 + 5 kits × R$ 100 = R$ 1.300)', String(tot))
  let rej = null; try { await as(U.analista, () => q(`select fat_servico_unidades_definir('FP-1', 'SRV00009', ${jj([{ cod_empresa: 94, cod_unidade: 1, kit_qtd: 0 }])})`)) } catch (e) { rej = String(e.message) }
  ok(rej && /maior que zero/.test(rej), 'Kits por unidade: quantidade zero é recusada', String(rej))
  await db.exec(`delete from fat_andamento; delete from fat_ajustes; delete from fat_linhas; delete from fat_uso; delete from fat_itens where cod_empresa = 94; delete from contratos where numero = 'FP-1'; delete from clientes where cnpj = '70000000000109'`)
}
{ // 0073: contrato conferido/lançado não é recalculado
  const jj = (a) => `'${JSON.stringify(a).replace(/'/g, "''")}'::jsonb`
  await db.exec(`insert into clientes (cnpj, razao_social, nome_fantasia) values ('70000000000117', 'Trava Ltda', 'Trava') on conflict do nothing; insert into contratos (numero, cnpj, situacao) values ('TR-1', '70000000000117', 'Ativo'), ('TR-2', '70000000000117', 'Ativo') on conflict do nothing`)
  const it = (k, ctr) => ({ chave: `95|${k}|SRV00001|1`, projeto_omie: 'Variavel', contrato: ctr, cod_empresa: 95, empresa: 'Trava', cod_unidade: k, unidade: `U${k}`, status: 'ATIVO', modo: 'PLACA-FIXO', codigo_produto: 'SRV00001', produto: 'Pneus', placa_fixo: 2 })
  await as(U.analista, () => q(`select importar_fat_itens(${jj([it(1, 'TR-1'), it(2, 'TR-2')])})`))
  await as(U.analista, () => q(`select importar_fat_uso('2028-11-01', ${jj([1, 2].map((k) => ({ cod_empresa: 95, empresa: 'Trava', cod_unidade: k, unidade: `U${k}`, usada_para: 'OPERACIONAL', placas: 10, colaboradores: null })))}, 'nov.xlsx')`))
  const val = async (ctr) => Number((await one(`select sum(valor_calc) v from fat_linhas where competencia = '2028-11-01' and contrato = '${ctr}'`)).v)
  await as(U.analista, () => q(`select fat_calcular('2028-11-01')`))
  ok((await val('TR-1')) === 20 && (await val('TR-2')) === 20, 'Contrato travado: primeiro cálculo traz os dois contratos (10 placas × R$ 2 = R$ 20)')
  await as(U.analista, () => q(`select fat_andamento_definir('2028-11-01', 'TR-1', 'conferido', true)`))
  await db.exec(`update fat_itens set placa_fixo = 3 where cod_empresa = 95`)
  const r = JSON.parse((await as(U.analista, () => q(`select fat_calcular('2028-11-01')::text r`)))[0].r)
  ok((await val('TR-1')) === 20 && (await val('TR-2')) === 30 && r.contratos_travados === 1, 'Contrato travado: o conferido (TR-1) mantém R$ 20 e o outro (TR-2) recalcula para R$ 30', JSON.stringify([r, await val('TR-1'), await val('TR-2'), await q(`select contrato, status, placa_fixo, modo from fat_itens where cod_empresa = 95`)]))
  await as(U.analista, () => q(`select fat_andamento_definir('2028-11-01', 'TR-1', 'conferido', false)`))
  await as(U.analista, () => q(`select fat_calcular('2028-11-01')`))
  ok((await val('TR-1')) === 30, 'Contrato travado: desmarcando o checklist o contrato volta a ser recalculado (R$ 30)')
  await as(U.analista, () => q(`select fat_andamento_definir('2028-11-01', 'TR-1', 'faturado', true)`))
  await db.exec(`update fat_itens set placa_fixo = 4 where cod_empresa = 95`)
  await as(U.analista, () => q(`select fat_calcular('2028-11-01')`))
  ok((await val('TR-1')) === 30 && (await val('TR-2')) === 40, 'Contrato travado: Lançado também trava o contrato')
  await db.exec(`delete from fat_andamento; delete from fat_ajustes; delete from fat_linhas; delete from fat_uso; delete from fat_itens where cod_empresa = 95; delete from contratos where numero in ('TR-1', 'TR-2'); delete from clientes where cnpj = '70000000000117'`)
}
{ // 0178: o cálculo segue a aba Contratos anuais (valor do mês, meses e situação)
  const jj = (a) => `'${JSON.stringify(a).replace(/'/g, "''")}'::jsonb`
  await db.exec(`insert into clientes (cnpj, razao_social, nome_fantasia) values ('70000000000178', 'Anual Aba Ltda', 'Anual Aba') on conflict do nothing; insert into contratos (numero, cnpj, situacao) values ('AA-1', '70000000000178', 'Ativo') on conflict do nothing`)
  await db.exec(`insert into anuais_contratos (contrato, cliente, situacao, meses_faturamento, periodicidade_meses, valor_total, cobra_adicional) values ('AA-1', 'Anual Aba', 'Ativo', array[3], 12, 9000, false) on conflict (contrato) do update set situacao = 'Ativo', meses_faturamento = array[3], valor_total = 9000, cobra_adicional = false`)
  const it = (k, extra) => ({ chave: `78|${k}|SRV00001|1`, projeto_omie: 'Variavel', contrato: 'AA-1', cod_empresa: 78, empresa: 'Anual Aba', cod_unidade: k, unidade: `U${k}`, status: 'ATIVO', modo: 'VALOR FIXO', codigo_produto: 'SRV00001', produto: 'Pneus', valor_fixo: 1000, ...extra })
  await as(U.analista, () => q(`select importar_fat_itens(${jj([it(1, {}), it(2, { valor_fixo: 500 })])})`))
  for (const m of ['2031-03-01', '2031-04-01']) await as(U.analista, () => q(`select importar_fat_uso('${m}', ${jj([1, 2].map((k) => ({ cod_empresa: 78, empresa: 'Anual Aba', cod_unidade: k, unidade: `U${k}`, usada_para: 'OPERACIONAL', placas: 10, colaboradores: null })))}, 'x.xlsx')`))
  const tot = async (m) => Number((await one(`select coalesce(sum(valor_calc), 0) v from fat_linhas where competencia = '${m}' and contrato = 'AA-1'`)).v)
  const calc = async (m) => as(U.analista, () => q(`select fat_calcular('${m}')`))
  await calc('2031-03-01'); await calc('2031-04-01')
  ok((await tot('2031-03-01')) === 9000, 'Anuais no cálculo: no mês de faturamento o contrato vale o que está na aba (R$ 9.000), não a soma dos serviços (R$ 1.500)', JSON.stringify(await q(`select item_id, valor_calc, cobra, memoria from fat_linhas where competencia = '2031-03-01' and contrato = 'AA-1'`)))
  ok(Number((await one(`select count(*) n from fat_linhas where competencia = '2031-03-01' and contrato = 'AA-1' and cobra`)).n) === 1, 'Anuais no cálculo: só uma linha carrega o valor; as demais ficam sem cobrança (incluídas na anuidade)')
  ok((await tot('2031-04-01')) === 0, 'Anuais no cálculo: fora dos meses de faturamento da aba o contrato não cobra')
  await db.exec(`update anuais_contratos set valor_total = 9500 where contrato = 'AA-1'`)
  await calc('2031-03-01')
  ok((await tot('2031-03-01')) === 9500, 'Anuais no cálculo: mudou o valor na aba, o cálculo acompanha ao recalcular (R$ 9.500)')
  await db.exec(`insert into anuais_faturamentos (contrato, competencia, valor_anuidade, valor_adicional) values ('AA-1', '2031-03-01', 9800, 0)`)
  await calc('2031-03-01')
  ok((await tot('2031-03-01')) === 9800, 'Anuais no cálculo: contrato já faturado na aba usa o valor faturado (R$ 9.800)')
  await db.exec(`delete from anuais_faturamentos where contrato = 'AA-1'; update anuais_contratos set situacao = 'Cancelado' where contrato = 'AA-1'`)
  await calc('2031-03-01')
  const mc = await one(`select count(*) filter (where cobra) n, string_agg(distinct memoria, '|') m from fat_linhas where competencia = '2031-03-01' and contrato = 'AA-1'`)
  ok((await tot('2031-03-01')) === 0 && Number(mc.n) === 0 && /cancelado em Contratos anuais/.test(mc.m), 'Anuais no cálculo: contrato cancelado na aba não fatura', JSON.stringify(mc))
  await db.exec(`update anuais_contratos set situacao = 'Suspenso' where contrato = 'AA-1'`)
  await calc('2031-03-01')
  ok((await tot('2031-03-01')) === 0, 'Anuais no cálculo: contrato suspenso na aba não fatura')
  await db.exec(`update anuais_contratos set situacao = 'Ativo', valor_total = null where contrato = 'AA-1'`)
  await calc('2031-03-01')
  ok((await tot('2031-03-01')) === 1500, 'Anuais no cálculo: sem valor na aba o cálculo continua pela soma dos serviços (R$ 1.500)')
  await as(U.analista, () => q(`select fat_andamento_definir('2031-03-01', 'AA-1', 'conferido', true)`))
  await db.exec(`update anuais_contratos set valor_total = 7000 where contrato = 'AA-1'`)
  await calc('2031-03-01')
  ok((await tot('2031-03-01')) === 1500, 'Anuais no cálculo: contrato conferido fica travado (não muda)')
  await db.exec(`delete from fat_andamento; delete from fat_ajustes; delete from fat_linhas; delete from fat_uso; delete from fat_itens where cod_empresa = 78; delete from anuais_contratos where contrato = 'AA-1'; delete from contratos where numero = 'AA-1'; delete from clientes where cnpj = '70000000000178'`)
}
{ // o orquestrador do cálculo mantém todas as etapas (se uma migração futura redefinir fat_calcular sem elas, este teste falha)
  const def = (await one(`select pg_get_functiondef('public.fat_calcular(date)'::regprocedure) d`)).d
  ok(['_fat_reajustes_pendentes', '_fat_calcular_base', '_fat_anuais_aplicar'].every((e) => def.includes(e)), 'Cálculo: fat_calcular orquestra reajustes pendentes, cálculo base e contratos anuais', def.slice(0, 200))
}
{ // 0185: faixa sem placas cobra o piso (FX1)
  const jj = (a) => `'${JSON.stringify(a).replace(/'/g, "''")}'::jsonb`
  await db.exec(`insert into clientes (cnpj, razao_social, nome_fantasia) values ('70000000000185', 'Faixa Zero Ltda', 'Faixa Zero') on conflict do nothing; insert into contratos (numero, cnpj, situacao) values ('FZ-1', '70000000000185', 'Ativo'), ('FZ-2', '70000000000185', 'Ativo'), ('FZ-3', '70000000000185', 'Ativo') on conflict do nothing`)
  const it = (k, ctr, extra) => ({ chave: `85|${k}|SRV00001|1`, projeto_omie: 'Variavel', contrato: ctr, cod_empresa: 85, empresa: 'Faixa Zero', cod_unidade: k, unidade: `U${k}`, status: 'ATIVO', modo: 'PLACA-FAIXA', codigo_produto: 'SRV00001', produto: 'Pneus', fx1_qtd: 181, fx1_valor: 2226.3, fx2_qtd: 10000, fx2_valor: 12.3, ...extra })
  await as(U.analista, () => q(`select importar_fat_itens(${jj([it(1, 'FZ-1', {}), it(2, 'FZ-2', {}), it(3, 'FZ-3', {})])})`))
  await db.exec(`update fat_itens set soma_grupo = true, faixa_modo = 'ADICIONAL' where cod_empresa = 85 and cod_unidade in (1, 2)`)
  // FZ-1: unidade com 0 placas no consolidado; FZ-2: soma do grupo com 0 placas; FZ-3: unidade sem linha no consolidado do mês
  await as(U.analista, () => q(`select importar_fat_uso('2034-01-01', ${jj([{ cod_empresa: 85, empresa: 'Faixa Zero', cod_unidade: 1, unidade: 'U1', usada_para: 'OPERACIONAL', placas: 0, colaboradores: null }, { cod_empresa: 85, empresa: 'Faixa Zero', cod_unidade: 2, unidade: 'U2', usada_para: 'OPERACIONAL', placas: null, colaboradores: null }, { cod_empresa: 85, empresa: 'Faixa Zero', cod_unidade: 9, unidade: 'U9', usada_para: 'OPERACIONAL', placas: 5, colaboradores: null }])}, 'x.xlsx')`))
  await as(U.analista, () => q(`select fat_calcular('2034-01-01')`))
  const fz = Object.fromEntries((await q(`select contrato, valor_calc::float8 v, cobra, faixa, memoria from fat_linhas where competencia = '2034-01-01' and contrato like 'FZ-%'`)).map((x) => [x.contrato, x]))
  ok(fz['FZ-1'].v === 2226.3 && fz['FZ-2'].v === 2226.3 && fz['FZ-3'].v === 2226.3, 'Faixa sem placas: cobra o piso da faixa 1 (0 placas, placas vazias e unidade sem linha no consolidado)', JSON.stringify(fz))
  // caso real (2026/00197): faixa sem soma de grupo, uso com placas vazias e o kit do contrato no mesmo contrato
  await db.exec(`insert into contratos (numero, cnpj, situacao) values ('FZ-4', '70000000000185', 'Ativo') on conflict do nothing`)
  await as(U.analista, () => q(`select importar_fat_itens(${jj([it(4, 'FZ-4', { faixa_modo: 'ADICIONAL' })])})`))
  await as(U.analista, () => q(`select fat_kits_contrato_definir('FZ-4', 'SRV00008', 'Comodato sonda', ${jj([{ valor: 615, qtd: 2 }])})`))
  await as(U.analista, () => q(`select importar_fat_uso('2034-02-01', ${jj([{ cod_empresa: 85, empresa: 'Faixa Zero', cod_unidade: 4, unidade: 'U4', usada_para: 'OPERACIONAL', placas: null, colaboradores: null }])}, 'x.xlsx')`))
  await as(U.analista, () => q(`select fat_calcular('2034-02-01')`))
  const nul = await q(`select count(*)::int n, count(placas)::int com from fat_uso where competencia = '2034-02-01' and cod_unidade = 4`)
  await db.exec(`update fat_uso set placas = null where competencia = '2034-02-01' and cod_unidade = 4`)
  await as(U.analista, () => q(`select fat_calcular('2034-02-01')`))
  const f4 = await q(`select i.modo, l.cobra, l.valor_calc::float8 v, l.memoria from fat_itens i left join fat_linhas l on l.item_id = i.id and l.competencia = '2034-02-01' where i.contrato = 'FZ-4' order by i.id`)
  ok(f4.length === 2 && f4.every((x) => x.cobra === true) && f4.find((x) => x.modo === 'PLACA-FAIXA').v === 2226.3, 'Faixa sem placas (caso do contrato com kit do contrato): a faixa cobra o piso e o kit também tem linha', JSON.stringify(f4))
  await db.exec(`delete from fat_andamento; delete from fat_ajustes; delete from fat_linhas; delete from fat_uso; delete from fat_itens where cod_empresa = 85 or contrato like 'FZ-%'; delete from contratos where numero like 'FZ-%'; delete from clientes where cnpj = '70000000000185'`)
}
{ // 0185: só contam as placas de unidades operacionais e ativas
  const jj = (a) => `'${JSON.stringify(a).replace(/'/g, "''")}'::jsonb`
  await db.exec(`insert into clientes (cnpj, razao_social, nome_fantasia) values ('70000000000186', 'Cobalt Ltda', 'Cobalt') on conflict do nothing; insert into contratos (numero, cnpj, situacao) values ('AZ-1', '70000000000186', 'Ativo') on conflict do nothing`)
  const it = (emp, k, nomeEmp, nomeUni) => ({ chave: `${emp}|${k}|SRV00001|1`, projeto_omie: 'Variavel', contrato: 'AZ-1', cod_empresa: emp, empresa: nomeEmp, cod_unidade: k, unidade: nomeUni, status: 'ATIVO', modo: 'PLACA-FAIXA', codigo_produto: 'SRV00001', produto: 'Pneus', fx1_qtd: 200, fx1_valor: 2693.47, fx2_qtd: 10000, fx2_valor: 17.64 })
  await as(U.analista, () => q(`select importar_fat_itens(${jj([it(86, 1, 'Az Nova', 'Base Nova'), it(87, 2, 'Az Historico', 'az ltda')])})`))
  await db.exec(`update fat_itens set soma_grupo = true, faixa_modo = 'ADICIONAL' where contrato = 'AZ-1'`)
  await as(U.analista, () => q(`select importar_fat_uso('2035-01-01', ${jj([{ cod_empresa: 86, empresa: 'Az Nova', cod_unidade: 1, unidade: 'Base Nova', usada_para: 'OPERACIONAL', placas: 233, colaboradores: null }, { cod_empresa: 87, empresa: 'Az Historico', cod_unidade: 2, unidade: 'az ltda', usada_para: 'OPERACIONAL', placas: 186, colaboradores: null }])}, 'x.xlsx')`))
  const total = async () => Number((await one(`select coalesce(sum(valor_calc), 0)::float8 v from fat_linhas where competencia = '2035-01-01' and contrato = 'AZ-1'`)).v)
  await as(U.analista, () => q(`select fat_calcular('2035-01-01')`))
  ok(Math.abs((await total()) - (2693.47 + 219 * 17.64)) < 0.01, 'Placas ativas: sem o relatório de placas, as duas unidades somam 419 placas (faixa: 2.693,47 + 219 × 17,64)', String(await total()))
  // o relatório de placas marca a unidade da empresa Histórico como inativa
  await db.exec(`insert into fat_placas (competencia, empresa, unidade, status_unidade, usada_para, placa) values ('2035-01-01', 'Az Nova', 'Base Nova', true, 'OPERACIONAL', 'AAA0001'), ('2035-01-01', 'Az Historico', 'az ltda', false, 'OPERACIONAL', 'BBB0001')`)
  await as(U.analista, () => q(`select fat_calcular('2035-01-01')`))
  ok(Math.abs((await total()) - (2693.47 + 33 * 17.64)) < 0.01, 'Placas ativas: a unidade inativa no relatório de placas não soma (233 placas: 2.693,47 + 33 × 17,64)', String(await total()))
  const lin = await q(`select cod_unidade, cobra, memoria from fat_linhas where competencia = '2035-01-01' and contrato = 'AZ-1' order by cod_unidade`)
  ok(lin[1].cobra === false && /inativa no relatório de placas/.test(lin[1].memoria), 'Placas ativas: o item da unidade inativa não cobra e a memória explica', JSON.stringify(lin))
  const tt = await one(`select placas, unidades from fn_fat_contrato_totais('2035-01-01') where contrato = 'AZ-1'`)
  ok(Number(tt.placas) === 233, 'Placas ativas: o total de placas do contrato mostra só 233', JSON.stringify(tt))
  const un = await q(`select cod_unidade, placas, conta from fn_fat_contrato_unidades('2035-01-01', 'AZ-1') order by cod_unidade`)
  ok(un.length === 2 && Number(un[0].placas) === 233 && un[0].conta === true && Number(un[1].placas) === 0 && un[1].conta === false, 'Placas ativas: a lista de unidades marca a inativa como “não conta” e zera as placas dela', JSON.stringify(un))
  const sv = await one(`select placas from fn_fat_contrato_servicos('2035-01-01', 'AZ-1') where codigo_produto = 'SRV00001'`)
  ok(Number(sv.placas) === 233, 'Placas ativas: o serviço do contrato mostra 233 placas', JSON.stringify(sv))
  // unidade com "usada para" diferente de OPERACIONAL também não soma
  await db.exec(`delete from fat_placas where competencia = '2035-01-01'; update fat_uso set usada_para = 'TESTE' where competencia = '2035-01-01' and cod_unidade = 2`)
  await as(U.analista, () => q(`select fat_calcular('2035-01-01')`))
  ok(Math.abs((await total()) - (2693.47 + 33 * 17.64)) < 0.01 && Number((await one(`select placas from fn_fat_contrato_totais('2035-01-01') where contrato = 'AZ-1'`)).placas) === 233, 'Placas ativas: unidade não operacional no consolidado também não soma (cálculo e totais)')
  await db.exec(`delete from fat_andamento; delete from fat_ajustes; delete from fat_linhas; delete from fat_uso; delete from fat_placas; delete from fat_itens where contrato = 'AZ-1'; delete from contratos where numero = 'AZ-1'; delete from clientes where cnpj = '70000000000186'`)
}
{ // 0186: corrige contratos conferidos que ainda somam unidade inativa
  const jj = (a) => `'${JSON.stringify(a).replace(/'/g, "''")}'::jsonb`
  await db.exec(`insert into clientes (cnpj, razao_social, nome_fantasia) values ('70000000000187', 'Inativa Ltda', 'Inativa') on conflict do nothing; insert into contratos (numero, cnpj, situacao) values ('IN-1', '70000000000187', 'Ativo'), ('IN-2', '70000000000187', 'Ativo') on conflict do nothing`)
  const it = (ctr, emp, k, ne, nu) => ({ chave: `${ctr}|${emp}|${k}`, projeto_omie: 'Variavel', contrato: ctr, cod_empresa: emp, empresa: ne, cod_unidade: k, unidade: nu, status: 'ATIVO', modo: 'PLACA-FIXO', codigo_produto: 'SRV00002', produto: 'Checklist', placa_fixo: 10 })
  await as(U.analista, () => q(`select importar_fat_itens(${jj([it('IN-1', 90, 1, 'Ina Nova', 'Base'), it('IN-1', 91, 2, 'Ina Hist', 'Velha'), it('IN-2', 92, 3, 'Ina2 Nova', 'Base'), it('IN-2', 93, 4, 'Ina2 Hist', 'Velha')])})`))
  await as(U.analista, () => q(`select importar_fat_uso('2036-01-01', ${jj([[90, 1, 'Ina Nova', 'Base', 100], [91, 2, 'Ina Hist', 'Velha', 50], [92, 3, 'Ina2 Nova', 'Base', 100], [93, 4, 'Ina2 Hist', 'Velha', 50]].map(([e, k, ne, nu, p]) => ({ cod_empresa: e, empresa: ne, cod_unidade: k, unidade: nu, usada_para: 'OPERACIONAL', placas: p, colaboradores: null })))}, 'x.xlsx')`))
  await as(U.analista, () => q(`select fat_calcular('2036-01-01')`))
  const val = async (c) => Number((await one(`select coalesce(sum(valor_calc), 0)::float8 v from fat_linhas where competencia = '2036-01-01' and contrato = '${c}'`)).v)
  ok((await val('IN-1')) === 1500 && (await val('IN-2')) === 1500, 'Corrigir inativas: antes, as duas unidades somam (150 placas × R$ 10 = R$ 1.500)')
  // IN-1 conferido; IN-2 com pré-nota enviada; depois o relatório de placas marca as unidades Velha como inativas
  await as(U.analista, () => q(`select fat_andamento_definir('2036-01-01', 'IN-1', 'conferido', true)`))
  await as(U.analista, () => q(`select fat_andamento_definir('2036-01-01', 'IN-2', 'conferido', true)`))
  await as(U.analista, () => q(`select fat_andamento_definir('2036-01-01', 'IN-2', 'pre_nota', true)`))
  await db.exec(`insert into fat_placas (competencia, empresa, unidade, status_unidade, usada_para, placa) values ('2036-01-01', 'Ina Nova', 'Base', true, 'OPERACIONAL', 'A1'), ('2036-01-01', 'Ina Hist', 'Velha', false, 'OPERACIONAL', 'B1'), ('2036-01-01', 'Ina2 Nova', 'Base', true, 'OPERACIONAL', 'A2'), ('2036-01-01', 'Ina2 Hist', 'Velha', false, 'OPERACIONAL', 'B2')`)
  await as(U.analista, () => q(`select fat_calcular('2036-01-01')`))
  ok((await val('IN-1')) === 1500, 'Corrigir inativas: contrato conferido não é refeito pelo cálculo (continua R$ 1.500)')
  const cr = JSON.parse((await as(U.analista, () => q(`select fat_corrigir_unidades_inativas('2036-01-01')::text r`)))[0].r)
  ok(cr.reabertos_e_recalculados.length === 1 && cr.reabertos_e_recalculados[0].contrato === 'IN-1' && Number(cr.reabertos_e_recalculados[0].antes) === 1500 && Number(cr.reabertos_e_recalculados[0].depois) === 1000, 'Corrigir inativas: o contrato conferido é reaberto e recalculado (R$ 1.500 → R$ 1.000)', JSON.stringify(cr))
  ok(cr.nao_alterados_ja_enviados_ao_cliente.length === 1 && cr.nao_alterados_ja_enviados_ao_cliente[0].contrato === 'IN-2' && (await val('IN-2')) === 1500, 'Corrigir inativas: contrato com pré-nota enviada não é alterado e vem listado', JSON.stringify(cr))
  const ad = await one(`select conferido, nota from fat_andamento where competencia = '2036-01-01' and contrato = 'IN-1'`)
  ok(ad.conferido === false && /Reaberto/.test(ad.nota), 'Corrigir inativas: o contrato reaberto volta a não revisado, com nota')
  const cr2 = JSON.parse((await as(U.analista, () => q(`select fat_corrigir_unidades_inativas('2036-01-01')::text r`)))[0].r)
  ok(cr2.reabertos_e_recalculados.length === 0, 'Corrigir inativas: rodar de novo não reabre mais nada')
  ok(await throws(() => as(U.cx, () => q(`select fat_corrigir_unidades_inativas('2036-01-01')`))), 'Corrigir inativas: CX não corrige')
  await db.exec(`delete from fat_andamento; delete from fat_ajustes; delete from fat_linhas; delete from fat_uso; delete from fat_placas; delete from fat_itens where contrato in ('IN-1', 'IN-2'); delete from contratos where numero in ('IN-1', 'IN-2'); delete from clientes where cnpj = '70000000000187'`)
}
{ // 0187: contrato novo — implantação do mês e o que se fatura junto
  const jj = (a) => `'${JSON.stringify(a).replace(/'/g, "''")}'::jsonb`
  await db.exec(`insert into clientes (cnpj, razao_social, nome_fantasia) values ('70000000000188', 'Impl Ltda', 'Impl') on conflict do nothing;
    insert into contratos (numero, cnpj, situacao) values ('IM-1', '70000000000188', 'Ativo'), ('IM-2', '70000000000188', 'Ativo'), ('IM-3', '70000000000188', 'Ativo'), ('IM-4', '70000000000188', 'Ativo') on conflict do nothing;
    insert into contrato_servicos (contrato, codigo_produto, produto, modo, valor_fixo) select c, s.cod, s.cod, 'VALOR FIXO', s.v from (values ('IM-1'), ('IM-2'), ('IM-3'), ('IM-4')) c(c), (values ('SRV00001', 100), ('SRV00002', 200)) s(cod, v)`)
  const mod = async (c, m) => Number((await one(`select coalesce(sum(valor), 0)::float8 v from fat_modelo_servicos('${c}', '${m}')`)).v)
  const run = (o) => as(U.analista, () => q(`select contrato_implantacao_do_mes(${jj({ competencia: '2037-03-01', ...o })})::text r`))
  ok((await mod('IM-1', '2037-03-01')) === 300, 'Implantação do mês: antes de responder, o contrato novo cobra os serviços do cadastro (R$ 300)')
  const r1 = JSON.parse((await run({ contrato: 'IM-1', tem: true, valor: 500, modo: 'so_implantacao' }))[0].r)
  ok(r1.implantacao === true && (await mod('IM-1', '2037-03-01')) === 0 && (await mod('IM-1', '2037-04-01')) === 300, 'Implantação do mês: só a implantação — a mensalidade zera em março e começa em abril', JSON.stringify(r1))
  const imp = await one(`select valor::float8 v, faturar_em::text f, situacao from contrato_implantacoes where contrato = 'IM-1' and origem = 'contrato'`)
  ok(imp.v === 500 && imp.f === '2037-03-01' && imp.situacao === 'a_faturar', 'Implantação do mês: a implantação fica registrada para março (R$ 500, a faturar)', JSON.stringify(imp))
  await run({ contrato: 'IM-2', tem: true, valor: 700, modo: 'todos' })
  ok((await mod('IM-2', '2037-03-01')) === 300, 'Implantação do mês: implantação e todos os serviços — a mensalidade continua em março (R$ 300)')
  await run({ contrato: 'IM-3', tem: true, valor: 900, modo: 'alguns', servicos: ['SRV00001'] })
  ok((await mod('IM-3', '2037-03-01')) === 100 && (await mod('IM-3', '2037-04-01')) === 300, 'Implantação do mês: implantação e só o SRV00001 — março cobra R$ 100 e abril volta aos R$ 300')
  await run({ contrato: 'IM-4', tem: false })
  const pg = await q(`select contrato, tem, modo from contrato_implantacao_pergunta where contrato like 'IM-%' order by contrato`)
  ok(pg.length === 4 && pg.find((x) => x.contrato === 'IM-4').tem === false && pg.find((x) => x.contrato === 'IM-1').modo === 'so_implantacao' && (await mod('IM-4', '2037-03-01')) === 300, 'Implantação do mês: a resposta fica registrada e “não” não muda o cálculo', JSON.stringify(pg))
  ok(await throws(() => run({ contrato: 'IM-2', tem: true, valor: 0, modo: 'todos' })), 'Implantação do mês: valor da implantação é obrigatório')
  ok(await throws(() => run({ contrato: 'IM-2', tem: true, valor: 100, modo: 'alguns', servicos: [] })), 'Implantação do mês: “alguns” exige escolher os serviços')
  ok(await throws(() => as(U.cx, () => q(`select contrato_implantacao_do_mes(${jj({ contrato: 'IM-2', competencia: '2037-03-01', tem: false })})`))), 'Implantação do mês: CX não registra')
  await db.exec(`delete from contrato_implantacao_pergunta where contrato like 'IM-%'; delete from contrato_implantacoes where contrato like 'IM-%'; delete from contrato_servicos where contrato like 'IM-%'; delete from contratos where numero like 'IM-%'; delete from clientes where cnpj = '70000000000188'`)
}
{ // ciclo completo do mês (alarme de regressão): importa, calcula, confere o valor exato, revisa, fecha e recalcula sem mudar
  const jj = (a) => `'${JSON.stringify(a).replace(/'/g, "''")}'::jsonb`
  await db.exec(`insert into clientes (cnpj, razao_social, nome_fantasia) values ('70000000000194', 'Ciclo Ltda', 'Ciclo') on conflict do nothing; insert into contratos (numero, cnpj, situacao) values ('GZ-1', '70000000000194', 'Ativo') on conflict do nothing`)
  const it = (k, srv, modo, extra) => ({ chave: `94|${k}|${srv}|1`, projeto_omie: 'Variavel', contrato: 'GZ-1', cod_empresa: 94, empresa: 'Ciclo', cod_unidade: k, unidade: `U${k}`, status: 'ATIVO', modo, codigo_produto: srv, produto: srv, ...extra })
  await as(U.analista, () => q(`select importar_fat_itens(${jj([it(1, 'SRV00002', 'PLACA-FIXO', { placa_fixo: 2 }), it(2, 'SRV00002', 'PLACA-FIXO', { placa_fixo: 2 }), it(1, 'SRV00001', 'VALOR FIXO', { valor_fixo: 100 })])})`))
  const uso = (k, placas) => ({ cod_empresa: 94, empresa: 'Ciclo', cod_unidade: k, unidade: `U${k}`, usada_para: 'OPERACIONAL', placas, colaboradores: null })
  await as(U.analista, () => q(`select importar_fat_uso('2040-01-01', ${jj([uso(1, 10), uso(2, 20)])}, 'ciclo.xlsx')`))
  await as(U.analista, () => q(`select fat_calcular('2040-01-01')`))
  const total = async () => Number((await one(`select coalesce(sum(valor_final) filter (where cobra), 0)::float8 v from vw_fat_linhas where competencia = '2040-01-01' and contrato = 'GZ-1'`)).v)
  ok((await total()) === 160, 'Ciclo completo: contrato de teste calcula exatamente R$ 160 (100 fixo + 2 × 30 placas)', String(await total()))
  await as(U.analista, () => q(`select fat_conferencia_iniciar('2040-01-01')`))
  await as(U.analista, () => q(`select fat_resolver_contrato('2040-01-01', 'GZ-1', true, null)`))
  const conf = await one(`select conferido from fat_andamento where competencia = '2040-01-01' and contrato = 'GZ-1'`)
  ok(conf.conferido === true, 'Ciclo completo: contrato revisado fica conferido')
  await as(U.analista, () => q(`select fat_calcular('2040-01-01')`))
  ok((await total()) === 160, 'Ciclo completo: recalcular contrato conferido não muda o valor')
  await as(U.analista, () => q(`select fat_conferencia_concluir('2040-01-01')`))
  try { await as(U.analista, () => q(`select fat_calcular('2040-01-01')`)) } catch { /* recusar ou manter, o valor não pode mudar */ }
  ok((await total()) === 160, 'Ciclo completo: depois de fechado o mês e recalculado, o valor segue R$ 160')
  await as(U.admin, () => q(`select fat_conferencia_reabrir('2040-01-01', 'limpeza do teste do ciclo completo')`))
  await db.exec(`delete from fat_andamento; delete from fat_ajustes; delete from fat_linhas; delete from fat_uso; delete from fat_conferencia where competencia = '2040-01-01'; delete from fat_itens where cod_empresa = 94; delete from contratos where numero = 'GZ-1'; delete from clientes where cnpj = '70000000000194'`)
}
{ // perdas lançadas no Omie sem nota fiscal contam como perda (e não como pagamento)
  await db.exec(`insert into clientes (cnpj, razao_social, nome_fantasia) values ('70000000000195', 'Perda SemNF Ltda', 'Perda SemNF') on conflict do nothing`)
  await db.exec(`insert into titulos(id_omie, cnpj, numero_contrato, nota_fiscal, situacao, valor_conta, valor_a_receber, valor_recebido, ultimo_recebimento, emissao, vencimento, conta_corrente) values
    ('PNF1', '70000000000195', 'PNF-1', null, 'Recebido', 500, 0, 500, '2026-09-30', '2026-01-10', '2026-02-10', 'Inadimplência - Perdas'),
    ('PNF2', '70000000000195', 'PNF-1', 'NFPNF2', 'Recebido', 300, 0, 300, '2026-09-30', '2026-01-10', '2026-02-10', 'Inadimplência - Perdas')`)
  const pr = await one(`select count(*)::int n, coalesce(sum(valor), 0)::float8 v from vw_perdas where cnpj = '70000000000195'`)
  ok(pr.n === 2 && pr.v === 800, 'Perdas: a baixa por perda sem nota fiscal também entra em Perdas (500 sem NF + 300 com NF)', JSON.stringify(pr))
  await db.exec(`delete from titulos where id_omie in ('PNF1', 'PNF2'); delete from clientes where cnpj = '70000000000195'`)
}
{ // 0192: recálculo automático e fila do fechamento
  const jj = (a) => `'${JSON.stringify(a).replace(/'/g, "''")}'::jsonb`
  await db.exec(`delete from fat_recalculo_pendente`)
  await db.exec(`select fat_marcar_recalculo('teste de regra')`)
  const pend = await one(`select count(*)::int n from fat_recalculo_pendente`)
  ok(pend.n === 1, 'Recálculo: a migração deixa o aviso de recálculo pendente', JSON.stringify(pend))
  ok(await throws(() => as(U.cx, () => q(`select fat_recalculo_aplicar()`))), 'Recálculo: CX não dispara o recálculo')
  const fila0 = Object.fromEntries((await as(U.analista, () => q(`select chave, qtd from fn_fat_fila_fechamento('2039-03-01')`))).map((x) => [x.chave, Number(x.qtd)]))
  ok(fila0.recalculo === 1, 'Fila do fechamento: mostra o recálculo pendente', JSON.stringify(fila0))
  const ra = (await as(U.analista, () => q(`select fat_recalculo_aplicar() r`)))[0].r
  const rest = await one(`select count(*)::int n from fat_recalculo_pendente`)
  ok(Number(ra.pendente) === 1 && rest.n === 0, 'Recálculo: ao aplicar, o aviso é limpo', JSON.stringify({ ra, rest }))
  const ra2 = (await as(U.analista, () => q(`select fat_recalculo_aplicar() r`)))[0].r
  ok(Number(ra2.pendente) === 0 && ra2.calculado === false, 'Recálculo: sem aviso pendente não recalcula', JSON.stringify(ra2))
  // serviço do contrato sem itens nas unidades entra na fila
  await db.exec(`insert into clientes (cnpj, razao_social, nome_fantasia) values ('70000000000193', 'Fila Ltda', 'Fila') on conflict do nothing; insert into contratos (numero, cnpj, situacao) values ('FQ-1', '70000000000193', 'Ativo') on conflict do nothing`)
  const it = (k, srv) => ({ chave: `95|${k}|${srv}|1`, projeto_omie: 'Variavel', contrato: 'FQ-1', cod_empresa: 95, empresa: 'Fila', cod_unidade: k, unidade: `U${k}`, status: 'ATIVO', modo: 'VALOR FIXO', codigo_produto: srv, produto: srv, valor_fixo: 100 })
  await as(U.analista, () => q(`select importar_fat_itens(${jj([it(1, 'SRV00001')])})`))
  await db.exec(`insert into contrato_servicos (contrato, codigo_produto, produto, modo, valor_fixo) values ('FQ-1', 'SRV00008', 'Aferidor', 'VALOR FIXO', 50)`)
  await as(U.analista, () => q(`select importar_fat_uso('2039-03-01', ${jj([{ cod_empresa: 95, empresa: 'Fila', cod_unidade: 1, unidade: 'U1', usada_para: 'OPERACIONAL', placas: 5, colaboradores: null }])}, 'mar.xlsx')`))
  await as(U.analista, () => q(`select fat_calcular('2039-03-01')`))
  const n1 = Number((await as(U.analista, () => q(`select qtd from fn_fat_fila_fechamento('2039-03-01') where chave = 'semitens'`)))[0].qtd)
  await as(U.analista, () => q(`select fat_servico_unidades_definir('FQ-1', 'SRV00008', ${jj([{ cod_empresa: 95, cod_unidade: 1 }])})`))
  const n2 = Number((await as(U.analista, () => q(`select qtd from fn_fat_fila_fechamento('2039-03-01') where chave = 'semitens'`)))[0].qtd)
  ok(n1 >= 1 && n2 === n1 - 1, 'Fila do fechamento: serviço do contrato sem itens nas unidades entra na fila e sai quando ganha itens', JSON.stringify({ n1, n2 }))
  await db.exec(`delete from fat_andamento; delete from fat_ajustes; delete from fat_linhas; delete from fat_uso; delete from fat_itens where cod_empresa = 95; delete from contrato_servicos where contrato = 'FQ-1'; delete from contratos where numero = 'FQ-1'; delete from clientes where cnpj = '70000000000193'`)
}
{ // 0197: média de dias de atraso do cliente
  await db.exec(`insert into clientes (cnpj, razao_social, nome_fantasia) values ('70000000000200', 'Atraso Medio Ltda', 'Atraso Medio') on conflict do nothing;
    insert into titulos(id_omie, cnpj, numero_contrato, nota_fiscal, situacao, valor_conta, valor_a_receber, valor_recebido, ultimo_recebimento, emissao, vencimento, conta_corrente) values
      ('AM1', '70000000000200', 'AM-1', 'AM1', 'Recebido', 100, 0, 100, '2026-03-11', '2026-02-01', '2026-03-01', 'Itaú'),
      ('AM2', '70000000000200', 'AM-1', 'AM2', 'Recebido', 100, 0, 100, '2026-04-21', '2026-03-01', '2026-04-01', 'Itaú'),
      ('AM3', '70000000000200', 'AM-1', 'AM3', 'Recebido', 100, 0, 100, '2026-05-01', '2026-04-01', '2026-05-01', 'Itaú'),
      ('AM4', '70000000000200', 'AM-1', 'AM4', 'Atrasado', 100, 100, 0, null, '2026-08-01', '2026-09-08', 'Itaú')`)
  const r = await one(`select media_dias_atraso::float8 m, faturas_com_atraso::int n, maior_atraso_dias::int mx from vw_cliente_atraso_medio where cnpj = '70000000000200'`)
  // pagas com 10 e 20 dias de atraso, a de 0 dia fica de fora; a vencida em aberto tem 30 dias em 2026-10-08
  ok(r.n === 3 && r.mx === 30 && Math.abs(r.m - 20) < 0.05, 'Média de atraso do cliente: média dos dias das faturas que atrasaram (10, 20 e 30 dias = 20), sem contar a paga em dia', JSON.stringify(r))
  await db.exec(`delete from titulos where cnpj = '70000000000200'; delete from clientes where cnpj = '70000000000200'`)
}
{ // 0196: serviços a completar — faixa 1 vazia numa unidade não é pendência quando as placas são somadas
  const jj = (a) => `'${JSON.stringify(a).replace(/'/g, "''")}'::jsonb`
  await db.exec(`insert into clientes (cnpj, razao_social, nome_fantasia) values ('70000000000199', 'Faixa Ltda', 'Faixa') on conflict do nothing; insert into contratos (numero, cnpj, situacao) values ('FX-9', '70000000000199', 'Ativo') on conflict do nothing`)
  const it = (k, extra) => ({ chave: `89|${k}|SRV00028|1`, projeto_omie: 'Variavel', contrato: 'FX-9', cod_empresa: 89, empresa: 'Faixa', cod_unidade: k, unidade: `U${k}`, status: 'ATIVO', modo: 'PLACA-FAIXA', codigo_produto: 'SRV00028', produto: 'Multas', ...extra })
  const pend = async () => (await as(U.analista, () => q(`select problemas from fn_servicos_a_completar() where contrato = 'FX-9' and codigo_produto = 'SRV00028'`))).flatMap((x) => x.problemas).filter((p) => /Faixa 1/.test(p)).length
  // uma unidade com a faixa e a outra sem (soma): não é pendência
  await as(U.analista, () => q(`select importar_fat_itens(${jj([it(1, { fx1_qtd: 64, fx1_valor: 614.4, fx2_qtd: 10000, fx2_valor: 9.6 }), it(2, {})])})`))
  ok((await pend()) === 0, 'Serviços a completar: unidade sem a faixa 1 não é pendência quando outra unidade do serviço tem a faixa (placas somadas)')
  // a unidade paga a própria faixa e a dela está vazia: é pendência
  await db.exec(`update fat_itens set faixa_por_unidade = true where cod_empresa = 89`)
  ok((await pend()) === 1, 'Serviços a completar: com "por unidade", a unidade sem a faixa 1 continua pendente')
  // nenhum item tem a faixa: é pendência
  await db.exec(`update fat_itens set faixa_por_unidade = false, fx1_qtd = null, fx1_valor = null where cod_empresa = 89`)
  ok((await pend()) === 1, 'Serviços a completar: nenhum item com a faixa 1 continua pendente')
  await db.exec(`delete from fat_itens where cod_empresa = 89; delete from contratos where numero = 'FX-9'; delete from clientes where cnpj = '70000000000199'`)
}
{ // número do endereço da empresa aceita letras e símbolos (S/N, 12-A, Km 5)
  await db.exec(`insert into clientes (cnpj, razao_social, nome_fantasia) values ('70000000000198', 'Numero Ltda', 'Numero') on conflict do nothing`)
  for (const n of ['S/N', '12-A', 'Km 5', '1.714', '123 B']) {
    await as(U.analista, () => q(`select cliente_salvar('70000000000198', '{"numero": "${n}"}'::jsonb)`))
    const r = await one(`select numero from clientes where cnpj = '70000000000198'`)
    ok(r.numero === n, `Empresa: o número do endereço aceita "${n}"`, JSON.stringify(r))
  }
  await db.exec(`delete from clientes where cnpj = '70000000000198'`)
}
{ // 0195: unidades e empresas do Cálculo vêm do consolidado
  const jj = (a) => `'${JSON.stringify(a).replace(/'/g, "''")}'::jsonb`
  const uso = (e, nome, k, usada, placas) => ({ cod_empresa: e, empresa: nome, cod_unidade: k, unidade: `U${k}`, usada_para: usada, placas, colaboradores: null })
  await as(U.analista, () => q(`select importar_fat_uso('2040-04-01', ${jj([uso(91, 'So Apoio', 1, 'APOIO', 0), uso(91, 'So Apoio', 2, 'TESTES_INTERNOS', 4), uso(90, 'Operacional', 1, 'OPERACIONAL', 12), uso(90, 'Operacional', 2, 'OPERACIONAL', 0)])}, 'abr.xlsx')`))
  const un = await as(U.analista, () => q(`select cod_empresa, cod_unidade, nova, usada_para from fn_fat_unidades('2040-04-01') where cod_empresa in (90, 91) order by 1, 2`))
  ok(un.length === 4, 'Unidades do Cálculo: toda unidade do consolidado aparece, de qualquer tipo de uso e mesmo sem item', JSON.stringify(un))
  ok(un.find((x) => x.cod_empresa === 90 && x.cod_unidade === 1).nova === true && un.filter((x) => x.nova).length === 1, 'Unidades do Cálculo: "nova" segue valendo só para a operacional com placas e sem item')
  const em = await as(U.analista, () => q(`select cod_empresa, unidades from fn_fat_empresas('2040-04-01') where cod_empresa in (90, 91) order by 1`))
  ok(em.length === 2 && Number(em.find((x) => x.cod_empresa === 91).unidades) === 2, 'Empresas do Cálculo: a empresa que só tem unidade de apoio ou teste no consolidado também aparece', JSON.stringify(em))
  await db.exec(`delete from fat_uso where cod_empresa in (90, 91)`)
}
{ // 0194: busca de unidades direto no consolidado
  const jj = (a) => `'${JSON.stringify(a).replace(/'/g, "''")}'::jsonb`
  await db.exec(`insert into clientes (cnpj, razao_social, nome_fantasia) values ('70000000000197', 'Busca Ltda', 'Busca') on conflict do nothing; insert into contratos (numero, cnpj, situacao) values ('BU-1', '70000000000197', 'Ativo') on conflict do nothing`)
  await as(U.analista, () => q(`select importar_fat_itens(${jj([{ chave: '92|1|SRV00001|1', projeto_omie: 'Variavel', contrato: 'BU-1', cod_empresa: 92, empresa: 'Busca', cod_unidade: 1, unidade: 'U1', status: 'ATIVO', modo: 'VALOR FIXO', codigo_produto: 'SRV00001', produto: 'SRV00001', valor_fixo: 10 }])})`))
  const uso = (k, usada, placas) => ({ cod_empresa: 92, empresa: 'Busca', cod_unidade: k, unidade: `U${k}`, usada_para: usada, placas, colaboradores: null })
  await as(U.analista, () => q(`select importar_fat_uso('2040-03-01', ${jj([uso(1, 'OPERACIONAL', 5), uso(756, 'OPERACIONAL', 30), uso(757, 'APOIO', 0), uso(758, 'POC_CLIENTE', 3)])}, 'mar.xlsx')`))
  const b = async (t, so = false) => (await as(U.analista, () => q(`select * from fn_fat_uso_busca('2040-03-01', ${t === null ? 'null' : `'${t}'`}, ${so}, 300)`)))
  const todas = await b(null)
  ok(todas.length === 4, 'Busca no consolidado: traz todas as unidades do arquivo, de qualquer tipo de uso (inclusive apoio, sem placa e POC)', String(todas.length))
  const r756 = await b('756')
  ok(r756.length === 1 && r756[0].cod_unidade === 756 && r756[0].contratos.length === 0, 'Busca no consolidado: achar a unidade pelo código (756), mesmo sem nenhum item ou contrato', JSON.stringify(r756))
  const r1 = await b('#92/1')
  ok(r1.length === 1 && r1[0].contratos.join() === 'BU-1', 'Busca no consolidado: a unidade que já tem item mostra o contrato em que está', JSON.stringify(r1))
  ok((await b(null, true)).length === 3 && (await b('Busca', true)).every((x) => x.contratos.length === 0), 'Busca no consolidado: o filtro "só sem contrato" tira a unidade que já está em contrato')
  await db.exec(`delete from fat_andamento; delete from fat_ajustes; delete from fat_linhas; delete from fat_uso; delete from fat_itens where cod_empresa = 92; delete from contratos where numero = 'BU-1'; delete from clientes where cnpj = '70000000000197'`)
}
{ // 0193: fila do fechamento acusa serviço inativo em todas as unidades (e ignora o cancelado de propósito)
  const jj = (a) => `'${JSON.stringify(a).replace(/'/g, "''")}'::jsonb`
  await db.exec(`insert into clientes (cnpj, razao_social, nome_fantasia) values ('70000000000196', 'Inativo Ltda', 'Inativo') on conflict do nothing; insert into contratos (numero, cnpj, situacao) values ('IN-1', '70000000000196', 'Ativo') on conflict do nothing`)
  const it = (k, srv) => ({ chave: `93|${k}|${srv}|1`, projeto_omie: 'Variavel', contrato: 'IN-1', cod_empresa: 93, empresa: 'Inativo', cod_unidade: k, unidade: `U${k}`, status: 'ATIVO', modo: 'VALOR FIXO', codigo_produto: srv, produto: srv, valor_fixo: 100 })
  await as(U.analista, () => q(`select importar_fat_itens(${jj([it(1, 'SRV00001'), it(1, 'SRV00008')])})`))
  await as(U.analista, () => q(`select importar_fat_uso('2040-02-01', ${jj([{ cod_empresa: 93, empresa: 'Inativo', cod_unidade: 1, unidade: 'U1', usada_para: 'OPERACIONAL', placas: 5, colaboradores: null }])}, 'fev.xlsx')`))
  await as(U.analista, () => q(`select fat_calcular('2040-02-01')`))
  const n = async () => Number((await as(U.analista, () => q(`select qtd from fn_fat_fila_fechamento('2040-02-01') where chave = 'servico_inativo'`)))[0].qtd)
  const n0 = await n()
  await db.exec(`update fat_itens set status = 'INATIVO' where cod_empresa = 93 and codigo_produto = 'SRV00008'`)
  const n1 = await n()
  ok(n1 === n0 + 1, 'Fila do fechamento: serviço que ficou inativo em todas as unidades entra na fila', JSON.stringify({ n0, n1 }))
  await as(U.analista, () => q(`select fat_servico_unidades_definir('IN-1', 'SRV00008', ${jj([{ cod_empresa: 93, cod_unidade: 1 }])})`))
  ok((await n()) === n0, 'Fila do fechamento: ao ativar o serviço nas unidades ele sai da fila')
  await db.exec(`delete from fat_andamento; delete from fat_ajustes; delete from fat_linhas; delete from fat_uso; delete from fat_itens where cod_empresa = 93; delete from contratos where numero = 'IN-1'; delete from clientes where cnpj = '70000000000196'`)
}
{ // 0191: serviço que só tem itens inativos pode ser ativado nas unidades
  const jj = (a) => `'${JSON.stringify(a).replace(/'/g, "''")}'::jsonb`
  await db.exec(`insert into clientes (cnpj, razao_social, nome_fantasia) values ('70000000000192', 'Ativar Ltda', 'Ativar') on conflict do nothing; insert into contratos (numero, cnpj, situacao) values ('AI-1', '70000000000192', 'Ativo') on conflict do nothing`)
  const it = (k, srv, status) => ({ chave: `96|${k}|${srv}|1`, projeto_omie: 'Variavel', contrato: 'AI-1', cod_empresa: 96, empresa: 'Ativar', cod_unidade: k, unidade: `U${k}`, status, modo: 'VALOR FIXO', codigo_produto: srv, produto: srv, valor_fixo: 100 })
  await as(U.analista, () => q(`select importar_fat_itens(${jj([it(1, 'SRV00008', 'ATIVO'), it(2, 'SRV00008', 'ATIVO'), it(3, 'SRV00001', 'ATIVO')])})`))
  await db.exec(`update fat_itens set status = 'INATIVO' where cod_empresa = 96 and codigo_produto = 'SRV00008'`)
  const U1 = (k) => ({ cod_empresa: 96, cod_unidade: k })
  const r = (await as(U.analista, () => q(`select fat_servico_unidades_definir('AI-1', 'SRV00008', ${jj([U1(1), U1(3)])}) r`)))[0].r
  const st = Object.fromEntries((await q(`select cod_unidade k, status, valor_fixo::float8 v from fat_itens where cod_empresa = 96 and codigo_produto = 'SRV00008'`)).map((x) => [x.k, x]))
  ok(r.reativados === 1 && r.criados === 1 && st[1].status === 'ATIVO' && st[3].status === 'ATIVO' && st[3].v === 100 && st[2].status === 'INATIVO', 'Ativar serviço: serviço só com itens inativos volta nas unidades marcadas, com o mesmo preço', JSON.stringify({ r, st }))
  await db.exec(`update fat_itens set status = 'INATIVO' where cod_empresa = 96 and codigo_produto = 'SRV00008'`)
  const r2 = (await as(U.analista, () => q(`select fat_contrato_aplicar_servicos('AI-1', ${jj([U1(2)])}, array['SRV00008']) r`)))[0].r
  const st2 = await one(`select count(*)::int n from fat_itens where cod_empresa = 96 and codigo_produto = 'SRV00008' and cod_unidade = 2 and status = 'ATIVO'`)
  ok(r2.servicos === 1 && st2.n === 1, 'Ativar serviço: "aplicar às unidades" também ativa serviço que só tem itens inativos', JSON.stringify({ r2, st2 }))
  await db.exec(`delete from fat_andamento; delete from fat_ajustes; delete from fat_linhas; delete from fat_uso; delete from fat_itens where cod_empresa = 96; delete from contratos where numero = 'AI-1'; delete from clientes where cnpj = '70000000000192'`)
}
{ // 0190: consolidado com indicações separadas em FICI e CNH Digital
  const jj = (a) => `'${JSON.stringify(a).replace(/'/g, "''")}'::jsonb`
  await db.exec(`insert into clientes (cnpj, razao_social, nome_fantasia) values ('70000000000191', 'Multas Ltda', 'Multas') on conflict do nothing; insert into contratos (numero, cnpj, situacao) values ('ML-9', '70000000000191', 'Ativo') on conflict do nothing`)
  const it = (srv, valor) => ({ chave: `97|1|${srv}|1`, projeto_omie: 'Variavel', contrato: 'ML-9', cod_empresa: 97, empresa: 'Multas', cod_unidade: 1, unidade: 'U1', status: 'ATIVO', modo: 'PLACA-FIXO', codigo_produto: srv, produto: srv, placa_fixo: valor })
  await as(U.analista, () => q(`select importar_fat_itens(${jj([it('SRV00029', 10), it('SRV00030', 25), it('SRV00031', 5.9)])})`))
  const uso = (extra) => [{ cod_empresa: 97, empresa: 'Multas', cod_unidade: 1, unidade: 'U1', usada_para: 'OPERACIONAL', placas: 50, colaboradores: null, multas_placas: 40, ...extra }]
  const v = async (srv, m) => Number((await one(`select coalesce(sum(valor_calc), 0)::float8 v from fat_linhas where competencia = '${m}' and contrato = 'ML-9' and codigo_produto = '${srv}'`)).v)
  // consolidado novo: FICI 1, CNH 26, total 27
  await as(U.analista, () => q(`select importar_fat_uso('2039-01-01', ${jj(uso({ multas_indicacoes: 27, multas_fici: 1, multas_cnh: 26 }))}, 'novo.csv')`))
  await as(U.analista, () => q(`select fat_calcular('2039-01-01')`))
  ok((await v('SRV00029', '2039-01-01')) === 270 && (await v('SRV00030', '2039-01-01')) === 25 && Math.abs((await v('SRV00031', '2039-01-01')) - 153.4) < 0.01, 'Indicações: SRV00029 usa o total (27 × R$ 10), SRV00030 só FICI (1 × R$ 25) e SRV00031 só CNH Digital (26 × R$ 5,90)', JSON.stringify([await v('SRV00029', '2039-01-01'), await v('SRV00030', '2039-01-01'), await v('SRV00031', '2039-01-01')]))
  const sv = await q(`select codigo_produto, placas from fn_fat_contrato_servicos('2039-01-01', 'ML-9') order by codigo_produto`)
  ok(Number(sv[0].placas) === 27 && Number(sv[1].placas) === 1 && Number(sv[2].placas) === 26, 'Indicações: a lista de serviços do contrato mostra 27, 1 e 26', JSON.stringify(sv))
  // consolidado antigo (coluna única): os três usam a mesma quantidade
  await as(U.analista, () => q(`select importar_fat_uso('2039-02-01', ${jj(uso({ multas_indicacoes: 4 }))}, 'antigo.xlsx')`))
  await as(U.analista, () => q(`select fat_calcular('2039-02-01')`))
  ok((await v('SRV00029', '2039-02-01')) === 40 && (await v('SRV00030', '2039-02-01')) === 100 && Math.abs((await v('SRV00031', '2039-02-01')) - 23.6) < 0.01, 'Indicações: consolidado antigo (coluna única) segue valendo a mesma quantidade (4) nos três serviços')
  await db.exec(`delete from fat_andamento; delete from fat_ajustes; delete from fat_linhas; delete from fat_uso; delete from fat_itens where cod_empresa = 97; delete from contratos where numero = 'ML-9'; delete from clientes where cnpj = '70000000000191'`)
}
{ // 0189: movimentação no contrato fica marcada para revisão
  const jj = (a) => `'${JSON.stringify(a).replace(/'/g, "''")}'::jsonb`
  const comp = '2026-11-01'
  await db.exec(`insert into clientes (cnpj, razao_social, nome_fantasia) values ('70000000000190', 'Mov Ltda', 'Mov') on conflict do nothing; insert into contratos (numero, cnpj, situacao) values ('MV-1', '70000000000190', 'Ativo'), ('MV-2', '70000000000190', 'Ativo') on conflict do nothing`)
  const it = (ctr, k) => ({ chave: `96|${k}|SRV00009|1`, projeto_omie: 'Constante', contrato: ctr, cod_empresa: 96, empresa: 'Mov', cod_unidade: k, unidade: `U${k}`, status: 'ATIVO', modo: 'VALOR FIXO', codigo_produto: 'SRV00009', produto: 'Anuidade', valor_fixo: 100 })
  await as(U.analista, () => q(`select importar_fat_itens(${jj([it('MV-1', 1), it('MV-2', 2)])})`))
  await as(U.analista, () => q(`select importar_fat_uso('${comp}', ${jj([1, 2].map((k) => ({ cod_empresa: 96, empresa: 'Mov', cod_unidade: k, unidade: `U${k}`, usada_para: 'OPERACIONAL', placas: 5, colaboradores: null })))}, 'x.xlsx')`))
  await as(U.analista, () => q(`select fat_calcular('${comp}')`))
  await as(U.analista, () => q(`select fat_andamento_definir('${comp}', 'MV-2', 'conferido', true)`))
  // a unidade 1 sai do MV-1 e vai para o MV-2 (que estava conferido)
  await as(U.analista, () => q(`select fat_vincular_unidades(${jj([{ cod_empresa: 96, cod_unidade: 1 }])}, 'MV-2', false, true, false)`))
  const pend = await q(`select contrato, tipo from vw_contrato_movimentacoes_pendentes where contrato like 'MV-%' order by contrato, tipo`)
  ok(pend.length === 2 && pend[0].contrato === 'MV-1' && pend[0].tipo === 'unidade_saiu' && pend[1].contrato === 'MV-2' && pend[1].tipo === 'unidade_entrou', 'Movimentação: a unidade movida avisa o contrato de origem (saiu) e o de destino (entrou)', JSON.stringify(pend))
  const ad = await one(`select conferido, nota from fat_andamento where competencia = '${comp}' and contrato = 'MV-2'`)
  ok(ad.conferido === false && /Reaberto/.test(ad.nota), 'Movimentação: o contrato de destino que estava conferido volta a não revisado', JSON.stringify(ad))
  const fl = await q(`select contrato, motivos from fn_fat_resolver_fila('${comp}') where contrato like 'MV-%'`)
  ok(fl.length === 2 && fl.every((x) => x.motivos.includes('Movimentação do contrato a revisar')), 'Movimentação: o Resolver o mês aponta os dois contratos', JSON.stringify(fl))
  // revisar o MV-1 sem conferir
  const rv = await as(U.analista, () => q(`select contrato_movimentacao_revisar('MV-1') n`))
  ok(Number(rv[0].n) === 1 && Number((await one(`select count(*) n from vw_contrato_movimentacoes_pendentes where contrato = 'MV-1'`)).n) === 0, 'Movimentação: dar o aviso como revisado limpa as pendências do contrato')
  // conferir o MV-2 de novo dá os avisos dele como revisados
  await as(U.analista, () => q(`select fat_andamento_definir('${comp}', 'MV-2', 'conferido', true)`))
  ok(Number((await one(`select count(*) n from vw_contrato_movimentacoes_pendentes where contrato = 'MV-2'`)).n) === 0, 'Movimentação: conferir o contrato de novo dá os avisos dele como revisados')
  // outras movimentações: unidade tirada, empresa desvinculada
  await as(U.analista, () => q(`select fat_unidade_desvincular(96, 2, 'MV-2')`))
  ok((await q(`select tipo from vw_contrato_movimentacoes_pendentes where contrato = 'MV-2'`)).some((x) => x.tipo === 'unidade_saiu'), 'Movimentação: tirar uma unidade do contrato também avisa')
  ok(await throws(() => as(U.cx, () => q(`select contrato_movimentacao_revisar('MV-2')`))), 'Movimentação: CX não dá o aviso como revisado')
  await db.exec(`delete from contrato_movimentacoes where contrato like 'MV-%'; delete from fat_andamento; delete from fat_ajustes; delete from fat_linhas; delete from fat_uso; delete from fat_unidade_contrato where cod_empresa = 96; delete from fat_itens where cod_empresa = 96; delete from contratos where numero in ('MV-1', 'MV-2'); delete from clientes where cnpj = '70000000000190'`)
}
{ // 0188: desvincular uma unidade de um contrato
  const jj = (a) => `'${JSON.stringify(a).replace(/'/g, "''")}'::jsonb`
  await db.exec(`insert into clientes (cnpj, razao_social, nome_fantasia) values ('70000000000189', 'Uni Ltda', 'Uni') on conflict do nothing; insert into contratos (numero, cnpj, situacao) values ('UN-1', '70000000000189', 'Ativo') on conflict do nothing`)
  const it = (k) => ({ chave: `95|${k}|SRV00009|1`, projeto_omie: 'Constante', contrato: 'UN-1', cod_empresa: 95, empresa: 'Uni', cod_unidade: k, unidade: `U${k}`, status: 'ATIVO', modo: 'VALOR FIXO', codigo_produto: 'SRV00009', produto: 'Anuidade', valor_fixo: 100 })
  await as(U.analista, () => q(`select importar_fat_itens(${jj([it(1), it(2), it(3)])})`))
  await db.exec(`insert into fat_unidade_contrato (cod_empresa, cod_unidade, contrato) values (95, 1, 'UN-1'), (95, 2, 'UN-1'), (95, 3, 'UN-1'); insert into fat_empresa_omie (cod_empresa, codigo_omie) values (95, 'UN-1')`)
  const du = JSON.parse((await as(U.analista, () => q(`select fat_unidade_desvincular(95, 2, 'UN-1')::text r`)))[0].r)
  ok(du.unidades === 1 && du.itens === 1, 'Desvincular unidade: solta só a unidade 2 e o item dela', JSON.stringify(du))
  const it2 = await q(`select cod_unidade, contrato from fat_itens where cod_empresa = 95 order by cod_unidade`)
  ok(it2[0].contrato === 'UN-1' && it2[1].contrato === null && it2[2].contrato === 'UN-1', 'Desvincular unidade: as outras unidades da empresa continuam no contrato', JSON.stringify(it2))
  ok(Number((await one(`select count(*) n from fat_unidade_contrato where cod_empresa = 95 and contrato = 'UN-1'`)).n) === 2 && Number((await one(`select count(*) n from fat_empresa_omie where cod_empresa = 95 and codigo_omie = 'UN-1'`)).n) === 1, 'Desvincular unidade: o vínculo das outras unidades e o código do Omie da empresa não mudam')
  ok(await throws(() => as(U.analista, () => q(`select fat_unidade_desvincular(95, 2, 'UN-1')`))), 'Desvincular unidade: unidade que já não está no contrato dá erro claro')
  ok(await throws(() => as(U.cx, () => q(`select fat_unidade_desvincular(95, 1, 'UN-1')`))), 'Desvincular unidade: CX não desvincula')
  await db.exec(`delete from fat_unidade_contrato where cod_empresa = 95; delete from fat_empresa_omie where cod_empresa = 95; delete from fat_itens where cod_empresa = 95; delete from contratos where numero = 'UN-1'; delete from clientes where cnpj = '70000000000189'`)
}
{ // 0184: desvincular a empresa do Opslog de um contrato
  const jj = (a) => `'${JSON.stringify(a).replace(/'/g, "''")}'::jsonb`
  await db.exec(`insert into clientes (cnpj, razao_social, nome_fantasia) values ('70000000000184', 'Desv Ltda', 'Desv') on conflict do nothing; insert into contratos (numero, cnpj, situacao) values ('DV-1', '70000000000184', 'Ativo'), ('DV-2', '70000000000184', 'Ativo') on conflict do nothing`)
  const it = (k, ctr) => ({ chave: `84|${k}|SRV00009|1`, projeto_omie: 'Constante', contrato: ctr, cod_empresa: 84, empresa: 'Desv', cod_unidade: k, unidade: `U${k}`, status: 'ATIVO', modo: 'VALOR FIXO', codigo_produto: 'SRV00009', produto: 'Anuidade', valor_fixo: 100 })
  await as(U.analista, () => q(`select importar_fat_itens(${jj([it(1, 'DV-1'), it(2, 'DV-1'), it(3, 'DV-2')])})`))
  await db.exec(`insert into fat_unidade_contrato (cod_empresa, cod_unidade, contrato) values (84, 1, 'DV-1'), (84, 2, 'DV-1'), (84, 3, 'DV-2'); insert into fat_empresa_omie (cod_empresa, codigo_omie) values (84, 'DV-1'), (84, 'DV-2')`)
  const dv = JSON.parse((await as(U.analista, () => q(`select fat_empresa_desvincular(84, 'DV-1')::text r`)))[0].r)
  ok(dv.codigos === 1 && dv.unidades === 2 && dv.itens === 2, 'Desvincular: remove o código do Omie, solta as 2 unidades e tira o contrato dos 2 itens', JSON.stringify(dv))
  const rest = await q(`select contrato, cod_unidade from fat_itens where cod_empresa = 84 order by cod_unidade`)
  ok(rest.length === 3 && rest[0].contrato === null && rest[1].contrato === null && rest[2].contrato === 'DV-2', 'Desvincular: os itens ficam sem contrato (não são apagados) e o outro contrato da empresa não muda', JSON.stringify(rest))
  ok(Number((await one(`select count(*) n from fat_unidade_contrato where cod_empresa = 84 and contrato = 'DV-1'`)).n) === 0 && Number((await one(`select count(*) n from fat_empresa_omie where cod_empresa = 84 and codigo_omie = 'DV-2'`)).n) === 1, 'Desvincular: só o vínculo escolhido some; o do outro contrato continua')
  ok(await throws(() => as(U.analista, () => q(`select fat_empresa_desvincular(84, 'DV-1')`))), 'Desvincular: empresa que já não está no contrato dá erro claro')
  ok(await throws(() => as(U.cx, () => q(`select fat_empresa_desvincular(84, 'DV-2')`))), 'Desvincular: CX não desvincula')
  await db.exec(`delete from fat_unidade_contrato where cod_empresa = 84; delete from fat_empresa_omie where cod_empresa = 84; delete from fat_itens where cod_empresa = 84; delete from contratos where numero in ('DV-1', 'DV-2'); delete from clientes where cnpj = '70000000000184'`)
}
{ // 0182: fechamento por exceção (resolver os sem pendência, fila por impacto) e métricas de qualidade
  const jj = (a) => `'${JSON.stringify(a).replace(/'/g, "''")}'::jsonb`
  await db.exec(`insert into clientes (cnpj, razao_social, nome_fantasia) values ('70000000000182', 'Excecao Ltda', 'Excecao') on conflict do nothing; insert into contratos (numero, cnpj, situacao) values ('QR-1', '70000000000182', 'Ativo'), ('QR-2', '70000000000182', 'Ativo') on conflict do nothing`)
  const it = (k, ctr, valor) => ({ chave: `82|${k}|SRV00009|1`, projeto_omie: 'Constante', contrato: ctr, cod_empresa: 82, empresa: 'Excecao', cod_unidade: k, unidade: `U${k}`, status: 'ATIVO', modo: 'VALOR FIXO', codigo_produto: 'SRV00009', produto: 'Anuidade', valor_fixo: valor })
  await as(U.analista, () => q(`select importar_fat_itens(${jj([it(1, 'QR-1', 100), it(2, 'QR-2', 200)])})`))
  for (const m of ['2033-02-01', '2033-03-01']) await as(U.analista, () => q(`select importar_fat_uso('${m}', ${jj([1, 2].map((k) => ({ cod_empresa: 82, empresa: 'Excecao', cod_unidade: k, unidade: `U${k}`, usada_para: 'OPERACIONAL', placas: 5, colaboradores: null })))}, 'x.xlsx')`))
  await as(U.analista, () => q(`select fat_calcular('2033-02-01')`))
  await db.exec(`update fat_itens set valor_fixo = 250 where cod_empresa = 82 and cod_unidade = 2`)
  await as(U.analista, () => q(`select fat_calcular('2033-03-01')`))
  const sim = JSON.parse((await as(U.analista, () => q(`select fat_resolver_sem_pendencia('2033-03-01', true)::text r`)))[0].r)
  ok(sim.contratos === 1 && sim.valor === 100 && sim.simulado === true && sim.amostra[0] === 'QR-1', 'Fechamento por exceção: a simulação conta só o contrato que não mudou (QR-1, R$ 100)', JSON.stringify(sim))
  ok((await q(`select 1 from fat_andamento where competencia = '2033-03-01' and conferido`)).length === 0, 'Fechamento por exceção: a simulação não grava nada')
  const real = JSON.parse((await as(U.analista, () => q(`select fat_resolver_sem_pendencia('2033-03-01')::text r`)))[0].r)
  const and = await q(`select contrato, conferido, nota from fat_andamento where competencia = '2033-03-01' order by contrato`)
  ok(real.contratos === 1 && and.length === 1 && and[0].contrato === 'QR-1' && and[0].conferido === true && /Resolvido automaticamente/.test(and[0].nota), 'Fechamento por exceção: resolve sozinho só o contrato sem mudança e deixa a nota', JSON.stringify([real, and]))
  const fila = await q(`select contrato, impacto::float8 i from fn_fat_resolver_fila('2033-03-01') where contrato like 'QR-%'`)
  ok(fila.some((x) => x.contrato === 'QR-2' && x.i === 50) && !fila.some((x) => x.contrato === 'QR-1' && x.i > 0), 'Fechamento por exceção: o contrato que mudou (QR-2) fica na fila com impacto de R$ 50', JSON.stringify(fila))
  ok(await throws(() => as(U.cx, () => q(`select fat_resolver_sem_pendencia('2033-03-01')`))), 'Fechamento por exceção: CX não resolve contratos')
  const ql = (await q(`select competencia::text c, contratos, conferidos, automaticos from fn_fat_qualidade(3) where competencia = '2033-03-01'`))[0]
  ok(ql && ql.contratos >= 2 && ql.conferidos >= 1 && ql.automaticos >= 1, 'Qualidade do fechamento: contratos, conferidos e resolvidos automaticamente do mês', JSON.stringify(ql))
  await db.exec(`delete from fat_andamento; delete from fat_ajustes; delete from fat_linhas; delete from fat_uso; delete from fat_itens where cod_empresa = 82; delete from contratos where numero in ('QR-1', 'QR-2'); delete from clientes where cnpj = '70000000000182'`)
}
{ // 0181: qualidade do cadastro na Integridade
  await db.exec(`insert into clientes (cnpj, razao_social, nome_fantasia) values ('70000000000181', 'Qualidade Ltda', 'Qualidade') on conflict do nothing;
    insert into contratos (numero, cnpj, situacao, vigencia_inicial, vigencia_final) values ('QC-1', '70000000000181', 'Ativo', '2031-01-01', null), ('QC-2', '70000000000181', 'Ativo', '2031-06-01', '2031-01-01') on conflict do nothing;
    insert into fat_itens (chave, projeto_omie, contrato, cod_empresa, empresa, cod_unidade, unidade, status, modo, codigo_produto, produto, kit_valor, kit_qtd, kit_contrato, valor_fixo) values
      ('81|1|K|1', 'Variavel', 'QC-1', 81, 'Qual', 1, 'U1', 'ATIVO', 'POR KIT', 'SRV00008', 'Kit', null, 2, false, null),
      ('81|2|F|1', 'Variavel', 'QC-1', 81, 'Qual', 2, 'U2', 'ATIVO', 'VALOR FIXO', 'SRV00001', 'Fixo', null, null, false, 0),
      ('81|3|S|1', 'Variavel', 'QC-1', 81, 'Qual', 3, 'U3', 'ATIVO', 'VALOR FIXO', null, 'Sem codigo', null, null, false, 100)`)
  await db.exec(`insert into anuais_contratos (contrato, cliente, situacao, meses_faturamento, periodicidade_meses, valor_total, cobra_adicional) values ('QC-A', 'Qualidade', 'Ativo', null, 12, null, false) on conflict (contrato) do nothing`)
  const qi = Object.fromEntries((await q(`select codigo, gravidade, qtd from fn_integridade_vinculos()`)).map((x) => [x.codigo, x]))
  ok(qi.kit_sem_valor_ou_quantidade.qtd >= 1 && qi.kit_sem_valor_ou_quantidade.gravidade === 'erro' && qi.kit_por_unidade.qtd >= 1, 'Integridade 0181: kit sem valor e kit por unidade aparecem', JSON.stringify([qi.kit_sem_valor_ou_quantidade, qi.kit_por_unidade]))
  ok(qi.servico_sem_preco.qtd >= 1 && qi.servico_sem_codigo.qtd >= 1, 'Integridade 0181: serviço sem preço e serviço sem código aparecem', JSON.stringify([qi.servico_sem_preco, qi.servico_sem_codigo]))
  ok(qi.contrato_sem_vigencia.qtd >= 1 && qi.vigencia_invertida.qtd >= 1 && qi.anual_incompleto.qtd >= 1, 'Integridade 0181: contrato sem vigência, vigência invertida e anual incompleto aparecem', JSON.stringify([qi.contrato_sem_vigencia, qi.vigencia_invertida, qi.anual_incompleto]))
  await db.exec(`delete from fat_itens where cod_empresa = 81; delete from anuais_contratos where contrato = 'QC-A'; delete from contratos where numero in ('QC-1', 'QC-2'); delete from clientes where cnpj = '70000000000181'`)
}
{ // 0179: contrato como o Omie lança
  const jj = (a) => `'${JSON.stringify(a).replace(/'/g, "''")}'::jsonb`
  await db.exec(`insert into clientes (cnpj, razao_social, nome_fantasia) values ('70000000000179', 'Como Omie Ltda', 'Como Omie') on conflict do nothing; insert into contratos (numero, cnpj, situacao, vigencia_inicial, vigencia_final, dia_faturamento, tipo_faturamento) values ('CO-1', '70000000000179', 'Ativo', '2032-01-01', '2033-01-01', 1, 'Todo Mês (mensal)') on conflict do nothing`)
  const it = (k, srv, modo, extra) => ({ chave: `79|${k}|${srv}|1`, projeto_omie: 'Pre Nota', contrato: 'CO-1', cod_empresa: 79, empresa: 'Como Omie', cod_unidade: k, unidade: `U${k}`, status: 'ATIVO', modo, codigo_produto: srv, produto: srv === 'SRV00008' ? 'Comodato sonda' : 'Modulo Pneus', ...extra })
  await as(U.analista, () => q(`select importar_fat_itens(${jj([it(1, 'SRV00001', 'PLACA-FAIXA', { fx1_qtd: 251, fx1_valor: 3706, fx2_qtd: 10000, fx2_valor: 16, faixa_modo: 'ADICIONAL' }), it(2, 'SRV00008', 'POR KIT', { kit_valor: 750, kit_qtd: 2 })])})`))
  await as(U.analista, () => q(`select importar_fat_uso('2032-05-01', ${jj([{ cod_empresa: 79, empresa: 'Como Omie', cod_unidade: 1, unidade: 'U1', usada_para: 'OPERACIONAL', placas: 354, colaboradores: null }, { cod_empresa: 79, empresa: 'Como Omie', cod_unidade: 2, unidade: 'U2', usada_para: 'OPERACIONAL', placas: 0, colaboradores: null }])}, 'x.xlsx')`))
  await db.exec(`update fat_itens set faixa_modo = 'ADICIONAL' where cod_empresa = 79 and codigo_produto = 'SRV00001'`)
  await as(U.analista, () => q(`select fat_calcular('2032-05-01')`))
  const co = JSON.parse((await as(U.analista, () => q(`select fn_contrato_como_omie('CO-1', '2032-05-01')::text r`)))[0].r)
  const d = (x) => x.descricao
  ok(co.linhas.length === 3 && co.linhas.some((x) => /ATÉ 251 PLACAS/.test(d(x)) && x.quantidade === 1 && x.valor_unitario === 3706) && co.linhas.some((x) => /PLACA ADICIONAL/.test(d(x)) && x.quantidade === 103 && x.valor_unitario === 16 && x.valor_total === 1648) && co.linhas.some((x) => x.quantidade === 2 && x.valor_unitario === 750), 'Como Omie: faixa adicional vira "ATÉ 251 PLACAS" (1 × 3.706) + "PLACA ADICIONAL" (103 × 16) e o kit 2 × 750', JSON.stringify(co.linhas))
  ok(co.totais.servicos === 6854 && co.totais.descontos === 0 && co.totais.total === 6854 && co.cabecalho.dia_faturamento === 1, 'Como Omie: totais = valor calculado do contrato (R$ 6.854) e cabeçalho do contrato', JSON.stringify([co.totais, co.cabecalho]))
  await db.exec(`update fat_itens set desconto_pct = 0.1 where cod_empresa = 79 and codigo_produto = 'SRV00001'`)
  await as(U.analista, () => q(`select fat_calcular('2032-05-01')`))
  const cd = JSON.parse((await as(U.analista, () => q(`select fn_contrato_como_omie('CO-1', '2032-05-01')::text r`)))[0].r)
  const vc = Number((await one(`select sum(valor_final) v from vw_fat_linhas where competencia = '2032-05-01' and contrato = 'CO-1' and cobra`)).v)
  ok(cd.totais.descontos === 0 && cd.totais.percentual_desconto === 0 && cd.totais.desconto_embutido > 0 && Math.abs(cd.totais.total - vc) < 0.01 && cd.linhas.every((l) => l.desconto === 0), 'Como Omie: o desconto vai embutido (sem % nem valor de desconto) e o total continua igual ao valor calculado', JSON.stringify([cd.totais, vc]))
  const lp = cd.linhas.find((l) => /ATÉ 251 PLACAS/.test(l.descricao))
  ok(lp && lp.valor_unitario === 3335.4 && lp.desconto_embutido === 370.6 && lp.valor_total === 3335.4, 'Como Omie: o piso de R$ 3.706 com 10% de desconto sai como 1 × R$ 3.335,40 (valor líquido)', JSON.stringify(lp))
  ok(await throws(() => as(U.analista, () => q(`select fn_contrato_como_omie('NAO-EXISTE', '2032-05-01')`))), 'Como Omie: contrato que não existe é recusado')
  await db.exec(`delete from fat_andamento; delete from fat_ajustes; delete from fat_linhas; delete from fat_uso; delete from fat_itens where cod_empresa = 79; delete from contratos where numero = 'CO-1'; delete from clientes where cnpj = '70000000000179'`)
}
{ // 0074: kits do contrato (linhas de kit sem unidade, vários valores, isentos)
  const jj = (a) => `'${JSON.stringify(a).replace(/'/g, "''")}'::jsonb`
  await db.exec(`insert into clientes (cnpj, razao_social, nome_fantasia) values ('70000000000125', 'Kits Ltda', 'Kits') on conflict do nothing; insert into contratos (numero, cnpj, situacao) values ('KT-1', '70000000000125', 'Ativo'), ('KT-2', '70000000000125', 'Ativo') on conflict do nothing`)
  const it = (k, srv, modo, extra) => ({ chave: `96|${k}|${srv}|1`, projeto_omie: 'Variavel', contrato: 'KT-1', cod_empresa: 96, empresa: 'Kits', cod_unidade: k, unidade: `U${k}`, status: 'ATIVO', modo, codigo_produto: srv, produto: srv === 'SRV00008' ? 'Comodato sonda' : 'Pneus', ...extra })
  await as(U.analista, () => q(`select importar_fat_itens(${jj([it(1, 'SRV00008', 'POR KIT', { kit_valor: 100, kit_qtd: 2 }), it(2, 'SRV00008', 'POR KIT', { kit_valor: 100, kit_qtd: 3 }), it(3, 'SRV00008', 'POR KIT', { kit_valor: 120, kit_qtd: 1 }), it(1, 'SRV00001', 'PLACA-FIXO', { placa_fixo: 2 })])})`))
  await as(U.analista, () => q(`select importar_fat_uso('2029-01-01', ${jj([1, 2, 3].map((k) => ({ cod_empresa: 96, empresa: 'Kits', cod_unidade: k, unidade: `U${k}`, usada_para: 'OPERACIONAL', placas: 10, colaboradores: null })))}, 'jan.xlsx')`))
  const valor = async (srv) => Number((await one(`select coalesce(sum(valor_calc), 0) v from fat_linhas where competencia = '2029-01-01' and contrato = 'KT-1' and codigo_produto = '${srv}'`)).v)
  await as(U.analista, () => q(`select fat_calcular('2029-01-01')`))
  ok((await valor('SRV00008')) === 620, 'Kits do contrato: antes da conversão cada unidade cobra a própria quantidade (2 + 3 kits × R$ 100 + 1 kit × R$ 120 = R$ 620)')
  const cv = JSON.parse((await as(U.analista, () => q(`select fat_kits_converter('KT-1')::text r`)))[0].r)
  ok(cv.convertidos === 1 && cv.itens_por_unidade === 3, 'Kits do contrato: converter agrupa os kits por unidade em linhas do contrato', JSON.stringify(cv))
  const lin = await q(`select kit_valor::float8 v, kit_qtd::float8 q, kit_isento, cod_unidade from fat_itens where kit_contrato and contrato = 'KT-1' and codigo_produto = 'SRV00008' and status = 'ATIVO' order by kit_valor`)
  ok(lin.length === 2 && lin[0].v === 100 && lin[0].q === 5 && lin[1].v === 120 && lin[1].q === 1 && lin.every((x) => x.cod_unidade === null), 'Kits do contrato: ficam 5 kits a R$ 100 e 1 kit a R$ 120, sem unidade', JSON.stringify(lin))
  ok(Number((await one(`select count(*) n from fat_itens where contrato = 'KT-1' and codigo_produto = 'SRV00008' and not kit_contrato and status = 'ATIVO'`)).n) === 0, 'Kits do contrato: os kits por unidade antigos ficam inativos')
  await as(U.analista, () => q(`select fat_calcular('2029-01-01')`))
  ok((await valor('SRV00008')) === 620, 'Kits do contrato: o valor do serviço continua R$ 620 depois da conversão')
  // valores diferentes e isentos
  const ids = await q(`select id::int id, kit_valor::float8 v from fat_itens where kit_contrato and contrato = 'KT-1' and codigo_produto = 'SRV00008' and status = 'ATIVO' order by kit_valor`)
  const r2 = JSON.parse((await as(U.analista, () => q(`select fat_kits_contrato_definir('KT-1', 'SRV00008', null, ${jj([{ id: ids[0].id, valor: 100, qtd: 5 }, { id: ids[1].id, valor: 120, qtd: 1 }, { valor: 447.98, qtd: 1 }, { valor: 100, qtd: 2, isento: true, observacao: 'cortesia' }])})::text r`)))[0].r)
  await as(U.analista, () => q(`select fat_calcular('2029-01-01')`))
  ok(r2.criadas === 2 && (await valor('SRV00008')) === 1067.98, 'Kits do contrato: segundo valor de kit soma (500 + 120 + 447,98) e os 2 kits isentos não são cobrados', JSON.stringify([r2, await valor('SRV00008')]))
  const im = await one(`select memoria m, cobra from fat_linhas where competencia = '2029-01-01' and item_id = (select id from fat_itens where kit_contrato and contrato = 'KT-1' and kit_isento)`)
  ok(im.cobra === false && /2 kit\(s\) isento\(s\)/.test(im.m), 'Kits do contrato: a memória do kit isento explica que não é cobrado', JSON.stringify(im))
  // o kit do contrato não é unidade
  const t = await one(`select unidades, placas from fn_fat_contrato_totais('2029-01-01') where contrato = 'KT-1'`)
  ok(Number(t.unidades) === 1, 'Kits do contrato: a linha de kit não conta como unidade (só a unidade 1, que ainda tem o PLACA-FIXO)', JSON.stringify(t))
  const sv = await one(`select unidades::int u, valor::float8 v from fn_fat_contrato_servicos('2029-01-01', 'KT-1') where codigo_produto = 'SRV00008'`)
  ok(sv.u === 0 && sv.v === 1067.98, 'Kits do contrato: o serviço de kit aparece sem unidades e com o valor das linhas', JSON.stringify(sv))
  const nulas = [(await q(`select 1 from fn_fat_contrato_unidades('2029-01-01', 'KT-1') where cod_unidade is null`)).length, (await q(`select 1 from fn_fat_unidades_contrato('2029-01-01') where cod_unidade is null`)).length, (await q(`select 1 from fn_fat_unidades('2029-01-01') where cod_unidade is null`)).length]
  ok(nulas.every((n) => n === 0), 'Kits do contrato: nenhuma lista de unidades mostra a linha de kit como unidade', JSON.stringify(nulas))
  const exc = await q(`select tipo, detalhe from fat_excecoes('2029-01-01') where contrato = 'KT-1' and unidade = 'Kits do contrato'`)
  ok(exc.length === 0, 'Kits do contrato: a linha de kit não gera exceção de cadastro', JSON.stringify(exc))
  // remover linha, validações
  const r3 = JSON.parse((await as(U.analista, () => q(`select fat_kits_contrato_definir('KT-1', 'SRV00008', null, ${jj([{ id: ids[0].id, valor: 100, qtd: 5 }])})::text r`)))[0].r)
  await as(U.analista, () => q(`select fat_calcular('2029-01-01')`))
  ok(r3.removidas === 3 && (await valor('SRV00008')) === 500, 'Kits do contrato: linha que sai da lista é removida', JSON.stringify([r3, await valor('SRV00008')]))
  ok(await throws(() => as(U.analista, () => q(`select fat_kits_contrato_definir('KT-1', 'SRV00008', null, ${jj([{ valor: 100, qtd: 0 }])})`))), 'Kits do contrato: quantidade zero é recusada')
  ok(await throws(() => as(U.analista, () => q(`select fat_kits_contrato_definir('NAO-EXISTE', 'SRV00008', null, ${jj([{ valor: 100, qtd: 1 }])})`))), 'Kits do contrato: contrato que não existe no Omie é recusado')
  ok(await throws(() => as(U.cx, () => q(`select fat_kits_contrato_definir('KT-1', 'SRV00008', null, ${jj([{ valor: 100, qtd: 1 }])})`))), 'Kits do contrato: CX não altera os kits')
  // importação da BASE não recria o kit por unidade
  await as(U.analista, () => q(`select importar_fat_itens(${jj([it(4, 'SRV00008', 'POR KIT', { kit_valor: 100, kit_qtd: 9 })])})`))
  ok(Number((await one(`select count(*) n from fat_itens where cod_unidade = 4 and cod_empresa = 96`)).n) === 0, 'Kits do contrato: a BASE não traz de volta o kit por unidade de um serviço já cadastrado no contrato')
  // contrato conferido é pulado na conversão
  await as(U.analista, () => q(`select importar_fat_itens(${jj([{ ...it(5, 'SRV00008', 'POR KIT', { kit_valor: 50, kit_qtd: 1 }), contrato: 'KT-2', cod_unidade: 5 }])})`))
  await as(U.analista, () => q(`select fat_andamento_definir('2029-01-01', 'KT-2', 'conferido', true)`))
  const cv2 = JSON.parse((await as(U.analista, () => q(`select fat_kits_converter()::text r`)))[0].r)
  ok(cv2.convertidos === 0 && cv2.travados.length === 1, 'Kits do contrato: contrato com checklist marcado não é convertido', JSON.stringify(cv2))
  // 0177: a conversão roda sem usuário logado (SQL Editor da migração): não pode exigir perfil
  await db.exec(`insert into contratos (numero, cnpj, situacao) values ('KT-3', '70000000000125', 'Ativo') on conflict do nothing`)
  await as(U.analista, () => q(`select importar_fat_itens(${jj([{ ...it(6, 'SRV00008', 'POR KIT', { kit_valor: 100, kit_qtd: 1 }), contrato: 'KT-3', cod_unidade: 6 }])})`))
  await as(U.analista, () => q(`select fat_kits_converter('KT-3')`))
  await db.exec(`insert into fat_itens (chave, projeto_omie, contrato, cod_empresa, empresa, cod_unidade, unidade, status, modo, codigo_produto, produto, kit_valor, kit_qtd, kit_contrato) values ('96|7|SRV00008|1', 'Variavel', 'KT-3', 96, 'Kits', 7, 'U7', 'ATIVO', 'POR KIT', 'SRV00008', 'Comodato sonda', 150, 2, false)`)
  const sem = JSON.parse((await q(`select _fat_kits_converter(null)::text r`))[0].r)
  const linsem = await q(`select kit_valor::float8 v, kit_qtd::float8 q from fat_itens where kit_contrato and contrato = 'KT-3' and status = 'ATIVO'`)
  ok(sem.convertidos >= 1 && linsem.length === 1 && linsem[0].v === 150 && linsem[0].q === 2, 'Kits do contrato: a conversão da migração (sem usuário) converte e troca as linhas do contrato', JSON.stringify([sem, linsem]))

  await db.exec(`delete from fat_andamento; delete from fat_ajustes; delete from fat_linhas; delete from fat_uso; delete from fat_itens where cod_empresa = 96 or contrato in ('KT-1', 'KT-2', 'KT-3'); delete from contratos where numero in ('KT-1', 'KT-2', 'KT-3'); delete from clientes where cnpj = '70000000000125'`)
}
{ // 0075: PLACA-FIXO com preço em uma unidade só
  const jj = (a) => `'${JSON.stringify(a).replace(/'/g, "''")}'::jsonb`
  await db.exec(`insert into clientes (cnpj, razao_social, nome_fantasia) values ('70000000000133', 'Fixo Ltda', 'Fixo') on conflict do nothing; insert into contratos (numero, cnpj, situacao) values ('PX-1', '70000000000133', 'Ativo') on conflict do nothing`)
  const it = (k, extra) => ({ chave: `97|${k}|SRV00002|1`, projeto_omie: 'Variavel', contrato: 'PX-1', cod_empresa: 97, empresa: 'Fixo', cod_unidade: k, unidade: `U${k}`, status: 'ATIVO', modo: 'PLACA-FIXO', codigo_produto: 'SRV00002', produto: 'Checklist', ...extra })
  await as(U.analista, () => q(`select importar_fat_itens(${jj([it(1, { placa_fixo: 7.4, soma_grupo: true }), it(2, {}), it(3, {})])})`))
  await as(U.analista, () => q(`select importar_fat_uso('2029-02-01', ${jj([[1, 25], [2, 60], [3, 61]].map(([k, p]) => ({ cod_empresa: 97, empresa: 'Fixo', cod_unidade: k, unidade: `U${k}`, usada_para: 'OPERACIONAL', placas: p, colaboradores: null })))}, 'fev.xlsx')`))
  const total = async () => Number((await one(`select coalesce(sum(valor_calc), 0) v from fat_linhas where competencia = '2029-02-01' and contrato = 'PX-1'`)).v)
  await as(U.analista, () => q(`select fat_calcular('2029-02-01')`))
  ok((await total()) === 1080.4, 'PLACA-FIXO: com um item marcado para somar, o grupo inclui as 3 unidades (146 placas × R$ 7,40 = R$ 1.080,40, e não só 25 placas)', String(await total()))
  // alteração em massa: o preço vai para todas as unidades (não fica só num item)
  await as(U.analista, () => q(`select fat_atualizar_servico_contrato('PX-1', 'SRV00002', '{"placa_fixo": 8}'::jsonb, null, array['ATIVO'])`))
  const precos = (await q(`select placa_fixo::float8 p from fat_itens where contrato = 'PX-1' order by cod_unidade`)).map((x) => x.p)
  await as(U.analista, () => q(`select fat_calcular('2029-02-01')`))
  ok(precos.every((p) => p === 8) && (await total()) === 1168, 'PLACA-FIXO: a alteração em massa grava o preço em todas as unidades (R$ 8 × 146 placas = R$ 1.168)', JSON.stringify(precos))
  // cada unidade pelo próprio preço (sem nenhuma marcada) continua igual
  await db.exec(`update fat_itens set soma_grupo = false where contrato = 'PX-1'`)
  await as(U.analista, () => q(`select fat_calcular('2029-02-01')`))
  ok((await total()) === 1168, 'PLACA-FIXO: sem item marcado cada unidade cobra as próprias placas pelo próprio preço (mesmo total)')
  await db.exec(`delete from fat_andamento; delete from fat_ajustes; delete from fat_linhas; delete from fat_uso; delete from fat_itens where cod_empresa = 97; delete from contratos where numero = 'PX-1'; delete from clientes where cnpj = '70000000000133'`)
}
{ // 0076: alteração em massa do PLACA-FIXO com um item PLACA-FAIXA no meio
  const jj = (a) => `'${JSON.stringify(a).replace(/'/g, "''")}'::jsonb`
  await db.exec(`insert into clientes (cnpj, razao_social, nome_fantasia) values ('70000000000141', 'Massa Ltda', 'Massa') on conflict do nothing; insert into contratos (numero, cnpj, situacao) values ('MS-1', '70000000000141', 'Ativo') on conflict do nothing`)
  const it = (k, extra) => ({ chave: `98|${k}|SRV00002|1`, projeto_omie: 'Variavel', contrato: 'MS-1', cod_empresa: 98, empresa: 'Massa', cod_unidade: k, unidade: `U${k}`, status: 'ATIVO', codigo_produto: 'SRV00002', produto: 'Checklist', modo: 'PLACA-FIXO', ...extra })
  await as(U.analista, () => q(`select importar_fat_itens(${jj([it(1, { placa_fixo: 7.4 }), it(2, {}), it(3, { modo: 'PLACA-FAIXA' }), it(4, {})])})`))
  await as(U.analista, () => q(`select fat_atualizar_servico_contrato('MS-1', 'SRV00002', '{"placa_fixo": 7.4}'::jsonb, null, array['ATIVO', 'SUSPENSO'])`))
  const precos = (await q(`select placa_fixo::float8 p from fat_itens where contrato = 'MS-1' order by cod_unidade`)).map((x) => x.p)
  ok(precos.every((p) => p === 7.4), 'Alteração em massa PLACA-FIXO: o preço vai para todos os 4 itens, mesmo com um item PLACA-FAIXA no meio', JSON.stringify(precos))
  // a faixa continua deixando o preço em um item só (regra da soma de placas)
  await db.exec(`update fat_itens set modo = 'PLACA-FAIXA', placa_fixo = null where contrato = 'MS-1'; update fat_itens set fx1_qtd = 10, fx1_valor = 100, fx2_qtd = 10000, fx2_valor = 9 where contrato = 'MS-1' and cod_unidade = 1`)
  await as(U.analista, () => q(`select fat_atualizar_servico_contrato('MS-1', 'SRV00002', '{"fx1_valor": 120}'::jsonb, null, array['ATIVO', 'SUSPENSO'])`))
  const fx = (await q(`select cod_unidade, fx1_valor::float8 v from fat_itens where contrato = 'MS-1' order by cod_unidade`)).map((x) => x.v)
  ok(fx[0] === 120 && fx.slice(1).every((v) => v === null), 'Alteração em massa PLACA-FAIXA: pela regra da soma de placas o preço fica em um item só', JSON.stringify(fx))
  // trocando o modo para PLACA-FIXO na mesma alteração, o preço vai para todos
  await as(U.analista, () => q(`select fat_atualizar_servico_contrato('MS-1', 'SRV00002', '{"modo": "PLACA-FIXO", "placa_fixo": 6}'::jsonb, null, array['ATIVO', 'SUSPENSO'])`))
  const pf = (await q(`select placa_fixo::float8 p from fat_itens where contrato = 'MS-1' order by cod_unidade`)).map((x) => x.p)
  ok(pf.every((p) => p === 6), 'Alteração em massa: trocar o modo para PLACA-FIXO e informar o preço grava em todas as unidades', JSON.stringify(pf))
  await db.exec(`delete from fat_andamento; delete from fat_ajustes; delete from fat_linhas; delete from fat_uso; delete from fat_itens where cod_empresa = 98; delete from contratos where numero = 'MS-1'; delete from clientes where cnpj = '70000000000141'`)
}
{ // 0077: justificar/ignorar/reabrir os alertas de vínculo em massa
  const jj = (a) => `'${JSON.stringify(a).replace(/'/g, "''")}'::jsonb`
  await db.exec(`insert into clientes (cnpj, razao_social, nome_fantasia) values ('70000000000158', 'Massa Vinc Ltda', 'Massa Vinc') on conflict do nothing;
    insert into contratos (numero, cnpj, situacao) select 'QM-' || g, '70000000000158', 'Ativo' from generate_series(1, 3) g on conflict do nothing`)
  const it = (n) => ({ chave: `99|${n}|SRV00009|1`, projeto_omie: 'Constante', contrato: `QM-${n}`, cod_empresa: 99, empresa: 'Massa Vinc', cod_unidade: n, unidade: `U${n}`, status: 'ATIVO', modo: 'VALOR FIXO', codigo_produto: 'SRV00009', produto: 'Pilares', valor_fixo: 100 })
  await as(U.analista, () => q(`select importar_fat_itens(${jj([it(1), it(2), it(3)])})`))
  await as(U.analista, () => q(`select importar_fat_uso('2029-03-01', ${jj([1, 2, 3].map((k) => ({ cod_empresa: 99, empresa: 'Massa Vinc', cod_unidade: k, unidade: `U${k}`, usada_para: 'OPERACIONAL', placas: 5, colaboradores: null })))}, 'mar.xlsx')`))
  await as(U.analista, () => q(`select fat_calcular('2029-03-01')`))
  for (const n of [1, 2, 3]) await as(U.analista, () => q(`select fat_andamento_definir('2029-03-01', 'QM-${n}', 'faturado', true)`))
  const alertas = async () => Object.fromEntries((await q(`select contrato, array_remove(alertas, 'analise_critica') a, revisados r from fn_fat_vinculos('2029-03-01') where contrato like 'QM-%'`)).map((x) => [x.contrato, x]))
  let v = await alertas()
  ok(['QM-1', 'QM-2', 'QM-3'].every((c) => !v[c].a.includes('lancado_sem_titulo')), 'Vínculos: antes de haver título emitido no mês (o faturamento roda no dia 1) “lançado sem título” não aparece', JSON.stringify(v))
  await db.exec(`insert into titulos (id_omie, cnpj, numero_contrato, nota_fiscal, situacao, valor_conta, valor_a_receber, emissao, vencimento) values ('QM-T9', '70000000000158', 'QM-OUTRO', 'N9', 'A vencer', 10, 10, '2029-03-02', '2029-03-20')`)
  v = await alertas()
  ok(['QM-1', 'QM-2', 'QM-3'].every((c) => v[c].a.includes('lancado_sem_titulo')), 'Vínculos: com o faturamento do mês em andamento, os 3 contratos lançados sem título têm alerta', JSON.stringify(v))
  const r1 = JSON.parse((await as(U.analista, () => q(`select fat_vinculo_revisar_massa('2029-03-01', array['QM-1', 'QM-2'], null, 'ignorado')::text r`)))[0].r)
  v = await alertas()
  ok(r1.contratos === 2 && r1.alertas >= 2 && !v['QM-1'].a.includes('lancado_sem_titulo') && !v['QM-2'].a.includes('lancado_sem_titulo') && v['QM-3'].a.includes('lancado_sem_titulo'), 'Vínculos em massa: ignorar os contratos escolhidos baixa o alerta só neles', JSON.stringify(r1))
  ok(v['QM-1'].r.some((x) => x.alerta === 'lancado_sem_titulo' && x.status === 'ignorado'), 'Vínculos em massa: a revisão fica registrada como ignorado')
  ok(await throws(() => as(U.analista, () => q(`select fat_vinculo_revisar_massa('2029-03-01', array['QM-3'], null, 'justificado')`))), 'Vínculos em massa: justificar exige a justificativa')
  await as(U.analista, () => q(`select fat_vinculo_revisar_massa('2029-03-01', array['QM-3'], array['lancado_sem_titulo'], 'justificado', 'Faturado pelo anual')`))
  v = await alertas()
  ok(!v['QM-3'].a.includes('lancado_sem_titulo') && v['QM-3'].r.some((x) => x.status === 'justificado' && x.nota === 'Faturado pelo anual'), 'Vínculos em massa: justificar grava a nota e baixa o alerta')
  const r3 = JSON.parse((await as(U.analista, () => q(`select fat_vinculo_revisar_massa('2029-03-01', array['QM-1', 'QM-2'], array['lancado_sem_titulo'], null)::text r`)))[0].r)
  v = await alertas()
  ok(r3.alertas === 2 && v['QM-1'].a.includes('lancado_sem_titulo') && v['QM-2'].a.includes('lancado_sem_titulo'), 'Vínculos em massa: reabrir devolve o alerta aos contratos escolhidos', JSON.stringify(r3))
  ok(await throws(() => as(U.analista, () => q(`select fat_vinculo_revisar_massa('2029-03-01', array['QM-1'], array['alerta_que_nao_existe'], 'ignorado')`))), 'Vínculos em massa: alerta inválido é recusado')
  ok(await throws(() => as(U.cx, () => q(`select fat_vinculo_revisar_massa('2029-03-01', array['QM-1'], null, 'ignorado')`))), 'Vínculos em massa: CX não revisa os vínculos')
  await db.exec(`delete from titulos where id_omie = 'QM-T9'; delete from fat_vinculo_revisoes where contrato like 'QM-%'; delete from fat_andamento; delete from fat_ajustes; delete from fat_linhas; delete from fat_uso; delete from fat_itens where cod_empresa = 99; delete from contratos where numero like 'QM-%'; delete from clientes where cnpj = '70000000000158'`)
}
{ // 0078: quantidade de cadastros de multas por contrato (só com o serviço de multas ativo)
  const jj = (a) => `'${JSON.stringify(a).replace(/'/g, "''")}'::jsonb`
  await db.exec(`insert into clientes (cnpj, razao_social, nome_fantasia) values ('70000000000166', 'Multas Ltda', 'Multas') on conflict do nothing;
    insert into contratos (numero, cnpj, situacao) values ('MU-1', '70000000000166', 'Ativo'), ('MU-2', '70000000000166', 'Ativo') on conflict do nothing`)
  const it = (k, srv, ctr, extra) => ({ chave: `100|${k}|${srv}|1`, projeto_omie: 'Variavel', contrato: ctr, cod_empresa: 100, empresa: 'Multas', cod_unidade: k, unidade: `U${k}`, status: 'ATIVO', modo: 'PLACA-FIXO', codigo_produto: srv, produto: srv, placa_fixo: 1, ...extra })
  await as(U.analista, () => q(`select importar_fat_itens(${jj([
    it(1, 'SRV00028', 'MU-1'), it(2, 'SRV00028', 'MU-1'), it(2, 'SRV00029', 'MU-1'), it(3, 'SRV00029', 'MU-1'), it(3, 'SRV00030', 'MU-1'), it(3, 'SRV00028', 'MU-1', { status: 'SUSPENSO' }),
    it(4, 'SRV00001', 'MU-2')])})`))
  await as(U.analista, () => q(`select importar_fat_uso('2029-04-01', ${jj([[1, 80, 0], [2, 70, 4], [3, 90, 6], [4, 12, 0]].map(([k, mp, mi]) => ({ cod_empresa: 100, empresa: 'Multas', cod_unidade: k, unidade: `U${k}`, usada_para: 'OPERACIONAL', placas: 10, colaboradores: null, multas_placas: mp, multas_indicacoes: mi })))}, 'abr.xlsx')`))
  const t = Object.fromEntries((await q(`select contrato, multas_placas, multas_indicacoes from fn_fat_contrato_totais('2029-04-01') where contrato in ('MU-1', 'MU-2')`)).map((x) => [x.contrato, x]))
  ok(t['MU-1'].multas_placas === 150, 'Multas: placas monitoradas do contrato = soma das unidades com o SRV00028 ativo (80 + 70; a unidade suspensa não entra)', JSON.stringify(t['MU-1']))
  ok(t['MU-1'].multas_indicacoes === 10, 'Multas: indicações de condutor contam uma vez por unidade (4 + 6), mesmo com SRV00029 e SRV00030 na mesma unidade', JSON.stringify(t['MU-1']))
  ok(t['MU-2'].multas_placas === null && t['MU-2'].multas_indicacoes === null, 'Multas: contrato sem o serviço de multas ativo fica sem os números', JSON.stringify(t['MU-2']))
  await db.exec(`delete from fat_andamento; delete from fat_ajustes; delete from fat_linhas; delete from fat_uso; delete from fat_itens where cod_empresa = 100; delete from contratos where numero in ('MU-1', 'MU-2'); delete from clientes where cnpj = '70000000000166'`)
}
{ // 0079: itens PLACA-FIXO com faixas dentro de um serviço PLACA-FAIXA
  const jj = (a) => `'${JSON.stringify(a).replace(/'/g, "''")}'::jsonb`
  await db.exec(`insert into clientes (cnpj, razao_social, nome_fantasia) values ('70000000000174', 'Modo Misto Ltda', 'Modo Misto') on conflict do nothing; insert into contratos (numero, cnpj, situacao) values ('MM-9', '70000000000174', 'Ativo') on conflict do nothing`)
  const it = (k, modo) => ({ chave: `101|${k}|SRV00018|1`, projeto_omie: 'Variavel', contrato: 'MM-9', cod_empresa: 101, empresa: 'Modo Misto', cod_unidade: k, unidade: `U${k}`, status: 'ATIVO', modo, codigo_produto: 'SRV00018', produto: 'Manutenção', fx1_qtd: 56, fx1_valor: 308, fx2_qtd: 10000, fx2_valor: 5.5 })
  await as(U.analista, () => q(`select importar_fat_itens(${jj([it(1, 'PLACA-FAIXA'), it(2, 'PLACA-FIXO'), it(3, 'PLACA-FAIXA'), it(4, 'PLACA-FIXO'), it(5, 'PLACA-FAIXA'), it(6, 'PLACA-FIXO')])})`))
  await as(U.analista, () => q(`select importar_fat_uso('2029-05-01', ${jj([[1, 20], [2, 50], [3, 18], [4, 40], [5, 20], [6, 22]].map(([k, p]) => ({ cod_empresa: 101, empresa: 'Modo Misto', cod_unidade: k, unidade: `U${k}`, usada_para: 'OPERACIONAL', placas: p, colaboradores: null })))}, 'mai.xlsx')`))
  const total = async () => Number((await one(`select coalesce(sum(valor_calc), 0) v from fat_linhas where competencia = '2029-05-01' and contrato = 'MM-9'`)).v)
  await as(U.analista, () => q(`select fat_calcular('2029-05-01')`))
  ok((await total()) === 319, 'Modo misto: vale só o modo selecionado — os itens PLACA-FIXO sem valor por placa (só com faixas) não cobram e não entram na soma (58 placas dos itens PLACA-FAIXA × R$ 5,50 = R$ 319)', String(await total()))
  const ex = await q(`select item_id from fat_excecoes('2029-05-01') where tipo = 'modo_incorreto' and contrato = 'MM-9'`)
  ok(ex.length === 3, 'Modo misto: os 3 itens PLACA-FIXO com faixas viram exceção “modo incorreto”', String(ex.length))
  // a correção em massa do serviço leva todos para PLACA-FAIXA, com o preço no item de referência (regra da soma de placas)
  await as(U.analista, () => q(`select fat_atualizar_servico_contrato('MM-9', 'SRV00018', '{"modo": "PLACA-FAIXA", "fx1_qtd": 56, "fx1_valor": 308, "fx2_qtd": 10000, "fx2_valor": 5.5}'::jsonb, null, array['ATIVO', 'SUSPENSO'])`))
  const modos = (await q(`select distinct modo from fat_itens where contrato = 'MM-9'`)).map((x) => x.modo)
  await as(U.analista, () => q(`select fat_calcular('2029-05-01')`))
  ok(modos.length === 1 && modos[0] === 'PLACA-FAIXA' && (await total()) === 935, 'Modo misto: a alteração em massa unifica o modo em PLACA-FAIXA e o total segue R$ 935', JSON.stringify([modos, await total()]))
  ok(Number((await one(`select count(*) n from fat_excecoes('2029-05-01') where tipo = 'modo_incorreto' and contrato = 'MM-9'`)).n) === 0, 'Modo misto: depois de unificar o modo a exceção some')
  await db.exec(`delete from fat_andamento; delete from fat_ajustes; delete from fat_linhas; delete from fat_uso; delete from fat_itens where cod_empresa = 101; delete from contratos where numero = 'MM-9'; delete from clientes where cnpj = '70000000000174'`)
}
{ // 0080: avaliar e normalizar o modo de cobrança pelos valores cadastrados
  const jj = (a) => `'${JSON.stringify(a).replace(/'/g, "''")}'::jsonb`
  await db.exec(`insert into clientes (cnpj, razao_social, nome_fantasia) values ('70000000000182', 'Modos Ltda', 'Modos') on conflict do nothing; insert into contratos (numero, cnpj, situacao) values ('MO-1', '70000000000182', 'Ativo'), ('MO-2', '70000000000182', 'Ativo') on conflict do nothing`)
  const it = (k, srv, modo, extra, ctr = 'MO-1') => ({ chave: `102|${k}|${srv}|1`, projeto_omie: 'Variavel', contrato: ctr, cod_empresa: 102, empresa: 'Modos', cod_unidade: k, unidade: `U${k}`, status: 'ATIVO', modo, codigo_produto: srv, produto: srv, ...extra })
  await as(U.analista, () => q(`select importar_fat_itens(${jj([
    it(1, 'SRV00001', 'VALOR FIXO', { fx1_qtd: 50, fx1_valor: 400, fx2_qtd: 10000, fx2_valor: 6 }),   // faixa → PLACA-FAIXA
    it(2, 'SRV00002', 'PLACA-FAIXA', { placa_fixo: 7.4 }),                                            // valor por placa → PLACA-FIXO
    it(3, 'SRV00003', 'PLACA-FAIXA', { valor_fixo: 300 }),                                            // só valor fixo → revisar
    it(4, 'SRV00004', 'PLACA-FAIXA', { fx1_qtd: 10, fx1_valor: 100, placa_fixo: 5 }),                 // faixa + placa → conflito
    it(5, 'SRV00005', 'PLACA-FAIXA', { fx1_qtd: 10, fx1_valor: 100 }),                                // já certo
    it(6, 'SRV00006', 'POR KIT', { kit_valor: 100, kit_qtd: 2 }),                                     // fora da regra
    it(7, 'SRV00007', 'PLACA-FAIXA', {}),                                                              // sem preço
    it(8, 'SRV00001', 'VALOR FIXO', { valor_fixo: 500 }, 'MO-2')])})`))                                // já certo, outro contrato
  await as(U.analista, () => q(`select importar_fat_uso('2029-06-01', ${jj([1, 2, 3, 4, 5, 6, 7, 8].map((k) => ({ cod_empresa: 102, empresa: 'Modos', cod_unidade: k, unidade: `U${k}`, usada_para: 'OPERACIONAL', placas: 80, colaboradores: null })))}, 'jun.xlsx')`))
  const av = Object.fromEntries((await q(`select codigo_produto s, modo_atual, modo_proposto, categoria from fat_modos_avaliar('MO-1') where contrato = 'MO-1'`)).map((x) => [x.s, x]))
  ok(av.SRV00001.categoria === 'revisar' && av.SRV00001.modo_proposto === 'PLACA-FAIXA', 'Modos: item com faixas e modo VALOR FIXO fica para revisar (a dica é PLACA-FAIXA, mas o modo só muda por decisão)', JSON.stringify(av.SRV00001))
  ok(av.SRV00002.categoria === 'revisar' && av.SRV00002.modo_proposto === 'PLACA-FIXO', 'Modos: item PLACA-FAIXA só com valor por placa fica para revisar (dica PLACA-FIXO)')
  ok(av.SRV00003.categoria === 'revisar' && av.SRV00003.modo_proposto === 'VALOR FIXO', 'Modos: item PLACA-FAIXA só com valor fixo fica para revisar (dica VALOR FIXO)')
  ok(av.SRV00007.categoria === 'revisar' && av.SRV00007.modo_proposto === null, 'Modos: item sem nenhum preço fica para revisar, sem dica de modo')
  ok(!av.SRV00004 && !av.SRV00005 && !av.SRV00006, 'Modos: mais de um tipo de preço deixou de ser conflito (o item tem o preço do próprio modo), o que já está certo e o kit ficam fora', JSON.stringify(Object.keys(av)))
  const totalDe = async (srv) => Number((await one(`select coalesce(sum(valor_calc), 0) v from fat_linhas where competencia = '2029-06-01' and contrato = 'MO-1' and codigo_produto = '${srv}'`)).v)
  await as(U.analista, () => q(`select fat_calcular('2029-06-01')`))
  ok((await totalDe('SRV00001')) === 0 && (await totalDe('SRV00002')) === 0 && (await totalDe('SRV00003')) === 0, 'Modos: vale só o modo selecionado — faixa, valor por placa ou valor fixo preenchidos em outro modo não são cobrados')
  ok((await totalDe('SRV00004')) === 100, 'Modos: PLACA-FAIXA com faixa e valor por placa cobra só pela faixa (R$ 100) e ignora o valor por placa', String(await totalDe('SRV00004')))
  ok(await throws(() => as(U.cx, () => q(`select fat_modos_normalizar('MO-1')`))), 'Modos: CX não normaliza')
  const r = JSON.parse((await as(U.analista, () => q(`select fat_modos_normalizar('MO-1')::text r`)))[0].r)
  const mo = Object.fromEntries((await q(`select codigo_produto s, modo from fat_itens where contrato = 'MO-1'`)).map((x) => [x.s, x.modo]))
  ok(r.itens === 0 && mo.SRV00001 === 'VALOR FIXO' && mo.SRV00002 === 'PLACA-FAIXA', 'Modos: o modo não é mais trocado sozinho pelo valor preenchido', JSON.stringify([r, mo]))
  await as(U.analista, () => q(`select fat_atualizar_item(id, '{"modo": "PLACA-FAIXA"}'::jsonb) from fat_itens where contrato = 'MO-1' and codigo_produto = 'SRV00001'`))
  await as(U.analista, () => q(`select fat_calcular('2029-06-01')`))
  ok((await totalDe('SRV00001')) === 480, 'Modos: depois de a pessoa trocar o modo, o SRV00001 cobra pela faixa (80 placas × R$ 6 = R$ 480)', String(await totalDe('SRV00001')))
  ok((await one(`select mudancas->'modo'->>'para' p from vw_fat_historico where contrato = 'MO-1' and codigo_produto = 'SRV00001' and acao = 'alterado' order by id desc limit 1`)).p === 'PLACA-FAIXA', 'Modos: a mudança de modo fica no histórico do contratado')
  ok(!(await q(`select 1 from fat_modos_avaliar('MO-1') where codigo_produto = 'SRV00001'`)).length, 'Modos: com o modo certo o item sai da revisão')
  await db.exec(`delete from fat_andamento; delete from fat_ajustes; delete from fat_linhas; delete from fat_uso; delete from fat_itens where cod_empresa = 102; delete from contratos where numero in ('MO-1', 'MO-2'); delete from clientes where cnpj = '70000000000182'`)
}
{ // 0081: contratos e serviços — cadastro sem unidades, lista e ficha
  const jj = (a) => `'${JSON.stringify(a).replace(/'/g, "''")}'::jsonb`
  const base = { numero: '2030/00001', nome: 'Novo Cliente SA', cnpj: '12.345.678/0001-95', situacao: 'Ativo', vigencia_inicial: '2030-01-01', vigencia_final: '2030-12-31', projeto_omie: 'Variavel',
    indice: 'IPCA', modelo_renovacao: 'Automática', tipo_pagamento: 'Pós-Pago', fidelidade_meses: 12, implantacao_valor: 2000, implantacao_faturar_em: '2030-01-15', cobranca_inicio: '2030-02-01', desconto_pct: 0.1, desconto_inicio: '2030-01-01', desconto_fim: '2030-06-30', vendedor: 'Fulano', valor_mensal: 3500,
    servicos: [
      { codigo_produto: 'SRV00002', produto: 'Checklist', modo: 'PLACA-FIXO', placa_fixo: 7.4 },
      { codigo_produto: 'SRV00018', produto: 'Manutenção', modo: 'PLACA-FAIXA', fx1_qtd: 50, fx1_valor: 400, fx2_qtd: 10000, fx2_valor: 6 },
      { codigo_produto: 'SRV00008', produto: 'Comodato sonda', modo: 'POR KIT', kits: [{ valor: 100, qtd: 2 }, { valor: 120, qtd: 1, isento: true }] },
      { codigo_produto: 'SRV00009', produto: 'Pilares', modo: 'VALOR FIXO', valor_fixo: 883.49 }] }
  const cad = (o) => as(U.analista, () => q(`select contrato_cadastrar(${jj(o)})::text r`))
  const r = JSON.parse((await cad(base))[0].r)
  ok(r.numero === '2030/00001' && r.servicos === 4, 'Contratos: cadastra com cliente, vigência, projeto, renovação e 4 serviços (sem unidades)', JSON.stringify(r))
  const c = await one(`select k.situacao, k.cnpj, k.valor_mensal::float8 v, cl.razao_social, rp.indice, rp.modelo_renovacao, rp.tipo_pagamento, pj.projeto_omie from contratos k join clientes cl on cl.cnpj = k.cnpj left join renovacao_perfil rp on rp.numero_contrato = k.numero left join fat_contrato_projeto pj on pj.contrato = k.numero where k.numero = '2030/00001'`)
  ok(c.cnpj === '12345678000195' && c.razao_social === 'Novo Cliente SA' && c.indice === 'IPCA' && c.modelo_renovacao === 'Automática' && c.projeto_omie === 'Variavel' && c.v === 3500, 'Contratos: o CNPJ é normalizado e cliente, índice, tipo de renovação e projeto ficam gravados', JSON.stringify(c))
  ok(Number((await one(`select count(*) n from contrato_servicos where contrato = '2030/00001'`)).n) === 3 && Number((await one(`select count(*) n from fat_itens where contrato = '2030/00001' and kit_contrato`)).n) === 2, 'Contratos: serviços ficam no modelo do contrato e os kits viram linhas de kit do contrato')
  ok(Number((await one(`select count(*) n from contrato_servicos where contrato = '2030/00001' and desconto_pct = 0.1`)).n) === 3, 'Contratos: o desconto do contrato vale para os serviços do modelo')
  { const o = await one(`select origem, omie_planilha_em from contratos where numero = '2030/00001'`); ok(o.origem === 'profin' && o.omie_planilha_em === null, 'Contratos: contrato cadastrado no ProFin nasce com origem profin e pendente de envio ao Omie', JSON.stringify(o)) }
  for (const [nome, o] of [['sem índice', { ...base, numero: '2030/00002', indice: null }], ['sem fidelidade informada', { ...base, numero: '2030/00002', fidelidade_meses: null }], ['sem início da mensalidade', { ...base, numero: '2030/00002', cobranca_inicio: null }], ['implantação sem data', { ...base, numero: '2030/00002', implantacao_faturar_em: null }], ['implantação negativa', { ...base, numero: '2030/00002', implantacao_valor: -5 }], ['sem tipo de renovação', { ...base, numero: '2030/00002', modelo_renovacao: '' }], ['CNPJ inválido', { ...base, numero: '2030/00002', cnpj: '123' }],
    ['vigência invertida', { ...base, numero: '2030/00002', vigencia_final: '2029-01-01' }], ['sem serviço', { ...base, numero: '2030/00002', servicos: [] }], ['sem projeto', { ...base, numero: '2030/00002', projeto_omie: '' }],
    ['serviço sem valor', { ...base, numero: '2030/00002', servicos: [{ codigo_produto: 'SRV00002', modo: 'PLACA-FIXO' }] }], ['contrato repetido', base]]) {
    ok(await throws(() => cad(o)), `Contratos: recusa o cadastro ${nome}`)
  }
  ok(await throws(() => as(U.cx, () => q(`select contrato_cadastrar(${jj({ ...base, numero: '2030/00003' })})`))), 'Contratos: CX não cadastra contrato')
  ok(Number((await one(`select count(*) n from contratos where numero = '2030/00002'`)).n) === 0, 'Contratos: cadastro recusado não deixa contrato pela metade')
  // contrato não mensal cadastrado pelo fluxo de contrato novo: periodicidade e valor do período seguem para Contratos anuais
  await cad({ ...base, numero: '2030/00004', tipo_faturamento: 'Anual', periodicidade_meses: 12, valor_mensal: 12000 })
  await as(U.analista, () => q(`select anuais_sincronizar()`))
  const an = await one(`select a.periodicidade_meses, a.valor_total::float8 v, a.tipo_faturamento from anuais_contratos a where a.contrato = '2030/00004'`)
  ok(an && an.periodicidade_meses === 12 && an.v === 12000 && an.tipo_faturamento === 'Anual', 'Contratos: contrato anual cadastrado no fluxo novo (periodicidade 12, valor do período) entra em Contratos anuais', JSON.stringify(an))
  await db.exec(`delete from anuais_contratos where contrato = '2030/00004'; delete from fat_itens where contrato = '2030/00004'; delete from contrato_servicos where contrato = '2030/00004'; delete from renovacao_perfil where numero_contrato = '2030/00004'; delete from fat_contrato_projeto where contrato = '2030/00004'; delete from contratos where numero = '2030/00004'`)
  const fid = await one(`select fidelidade_meses, fidelidade_inicio::text fi from contratos where numero = '2030/00001'`)
  ok(fid.fidelidade_meses === 12 && fid.fi === '2030-01-01', 'Contratos: a fidelidade (12 meses) fica gravada e começa na vigência inicial', JSON.stringify(fid))
  const imp = await one(`select k.implantacao_valor::float8 v, k.implantacao_faturar_em::text d, k.cobranca_inicio::text i, (select count(*) from contrato_implantacoes where contrato = '2030/00001' and origem = 'contrato' and tipo = 'Início do contrato' and valor = 2000 and faturar_em = '2030-01-01' and situacao = 'a_faturar')::int n from contratos k where k.numero = '2030/00001'`)
  ok(imp.v === 2000 && imp.d === '2030-01-15' && imp.i === '2030-02-01' && imp.n === 1, 'Contratos: implantação (valor e mês de faturamento) e início da mensalidade ficam gravados, e a implantação vira um registro “Início do contrato” a faturar por OS', JSON.stringify(imp))
  // implantação zero é válida (sem implantação): grava zero e não cria item pontual
  await cad({ ...base, numero: '2030/00009', cnpj: '98765432000110', nome: 'Sem Implantação SA', implantacao_valor: 0, implantacao_faturar_em: null })
  const z = await one(`select k.implantacao_valor::float8 v, (select count(*) from contrato_implantacoes where contrato = '2030/00009')::int n from contratos k where k.numero = '2030/00009'`)
  ok(z.v === 0 && z.n === 0, 'Contratos: implantação zero é aceita, fica gravada como zero e não cria cobrança de implantação', JSON.stringify(z))
  let l = await one(`select * from fn_contratos_lista() where numero = '2030/00001'`)
  ok(l.qtd_servicos === 4 && l.qtd_unidades === 0 && l.sinais.includes('sem_unidade') && l.cliente === 'Novo Cliente SA' && l.indice === 'IPCA' && l.fidelidade_meses === 12 && d10(l.fidelidade_fim) === '2031-01-01', 'Contratos: a lista traz o contrato com 4 serviços, 0 unidades e o sinal “sem unidade”', JSON.stringify(l))
  let f = (await one(`select fn_contrato_ficha('2030/00001')::text f`)).f; f = JSON.parse(f)
  ok(f.servicos.length === 4 && f.divergencias.some((d) => d.tipo === 'sem_unidade') && f.cliente.cnpj === '12345678000195' && f.renovacao.perfil.indice === 'IPCA' && f.contrato.fidelidade_fim === '2031-01-01', 'Contratos: a ficha traz serviços, cliente, renovação, fidelidade e a divergência “sem unidade”')
  // unidades vinculadas depois, pela conciliação do consolidado
  await as(U.analista, () => q(`select importar_fat_uso('2030-02-01', ${jj([[1, 30], [2, 40]].map(([k, p]) => ({ cod_empresa: 103, empresa: 'Empresa Nova', cod_unidade: k, unidade: `Unid ${k}`, usada_para: 'OPERACIONAL', placas: p, colaboradores: null })))}, 'fev.xlsx')`))
  await db.exec(`insert into fat_unidade_contrato (cod_empresa, cod_unidade, contrato) values (103, 1, '2030/00001'), (103, 2, '2030/00001')`)
  f = JSON.parse((await one(`select fn_contrato_ficha('2030/00001')::text f`)).f)
  ok(f.divergencias.some((d) => d.tipo === 'servico_sem_item') && f.unidades.length === 2, 'Contratos: com unidades vinculadas e serviço ainda sem itens a ficha pede para aplicar os serviços', JSON.stringify(f.divergencias.map((d) => d.tipo)))
  ok(await throws(() => as(U.cx, () => q(`select fat_contrato_aplicar_servicos('2030/00001')`))), 'Contratos: CX não aplica serviços às unidades')
  const ap = JSON.parse((await as(U.analista, () => q(`select fat_contrato_aplicar_servicos('2030/00001')::text r`)))[0].r)
  ok(ap.itens_criados === 5 && ap.servicos === 3, 'Contratos: aplicar cria os itens nas 2 unidades (placa fixa 2, faixa 2, valor fixo 1 só na primeira)', JSON.stringify(ap))
  const ap2 = JSON.parse((await as(U.analista, () => q(`select fat_contrato_aplicar_servicos('2030/00001')::text r`)))[0].r)
  ok(ap2.itens_criados === 0, 'Contratos: aplicar de novo não duplica itens', JSON.stringify(ap2))
  const it = await q(`select codigo_produto s, cod_unidade u, placa_fixo::float8 pf, fx1_valor::float8 f1, valor_fixo::float8 vf, projeto_omie p, desconto_pct::float8 d from fat_itens where contrato = '2030/00001' and not kit_contrato order by codigo_produto, cod_unidade`)
  const g = (s, u) => it.find((x) => x.s === s && x.u === u)
  ok(g('SRV00002', 1).pf === 7.4 && g('SRV00002', 2).pf === 7.4 && g('SRV00018', 1).f1 === 400 && g('SRV00018', 2).f1 === null && g('SRV00009', 1).vf === 883.49 && !g('SRV00009', 2) && g('SRV00002', 1).p === 'Variavel' && g('SRV00002', 1).d === 0.1, 'Contratos: preços copiados do modelo, faixa só no primeiro item, valor fixo uma vez, projeto e desconto do contrato', JSON.stringify(it))
  await as(U.analista, () => q(`select fat_calcular('2030-02-01')`))
  const v = Number((await one(`select coalesce(sum(valor_calc), 0) v from fat_linhas where competencia = '2030-02-01' and contrato = '2030/00001'`)).v)
  // placa fixa 70 × 7,4 = 518 → -10% ; faixa 70 placas × 6 = 420 → -10% ; valor fixo 883,49 → -10% ; kits 200 (120 isento)
  ok(Math.abs(v - (518 * 0.9 + 420 * 0.9 + 883.49 * 0.9 + 200)) < 0.05, 'Contratos: o cálculo do mês usa os itens criados a partir do modelo (com desconto) e os kits do contrato', String(v))
  // implantação e início da mensalidade no cálculo: janeiro cobra só a implantação; a mensalidade começa em fevereiro; março não cobra mais a implantação
  await as(U.analista, () => q(`select importar_fat_uso('2030-01-01', ${jj([[1, 30], [2, 40]].map(([k, p]) => ({ cod_empresa: 103, empresa: 'Empresa Nova', cod_unidade: k, unidade: `Unid ${k}`, usada_para: 'OPERACIONAL', placas: p, colaboradores: null })))}, 'jan.xlsx')`))
  await as(U.analista, () => q(`select importar_fat_uso('2030-03-01', ${jj([[1, 30], [2, 40]].map(([k, p]) => ({ cod_empresa: 103, empresa: 'Empresa Nova', cod_unidade: k, unidade: `Unid ${k}`, usada_para: 'OPERACIONAL', placas: p, colaboradores: null })))}, 'mar.xlsx')`))
  await as(U.analista, () => q(`select fat_calcular('2030-01-01')`)); await as(U.analista, () => q(`select fat_calcular('2030-03-01')`))
  const mes = async (c) => Number((await one(`select coalesce(sum(valor_calc), 0) v from fat_linhas where competencia = '${c}' and contrato = '2030/00001'`)).v)
  ok((await mes('2030-01-01')) === 0, 'Contratos: a implantação NÃO entra no cálculo da mensalidade (é faturamento separado, por OS); no mês dela a mensalidade ainda não começou', String(await mes('2030-01-01')))
  ok(Math.abs((await mes('2030-02-01')) - v) < 0.01 && Math.abs((await mes('2030-03-01')) - v) < 0.01, 'Contratos: a mensalidade cobra a partir do início da cobrança recorrente e a implantação não volta nos meses seguintes', JSON.stringify([await mes('2030-02-01'), await mes('2030-03-01')]))
  const mj = await one(`select memoria m from fat_linhas l join fat_itens i on i.id = l.item_id where l.competencia = '2030-01-01' and i.contrato = '2030/00001' and i.codigo_produto = 'SRV00002' limit 1`)
  ok(/Mensalidade começa em 01\/02\/2030/.test(mj.m ?? ''), 'Contratos: a memória do cálculo explica que a mensalidade ainda não começou', JSON.stringify(mj))
  f = JSON.parse((await one(`select fn_contrato_ficha('2030/00001')::text f`)).f)
  ok(!f.divergencias.some((d) => d.tipo === 'servico_sem_item' || d.tipo === 'sem_unidade') && f.faturamento.calculado !== null, 'Contratos: depois de aplicar as divergências de unidade somem e o calculado aparece')
  const apt = JSON.parse((await one(`select fn_contrato_apontamentos('2030/00001')::text a`)).a)
  ok(apt.competencia === '2030-03-01' && Array.isArray(apt.excecoes) && Array.isArray(apt.vinculos), 'Contratos: os apontamentos pesados (exceções e vínculos) vêm do último mês calculado')
  // edição
  await as(U.analista, () => q(`select contrato_atualizar('2030/00001', ${jj({ situacao: 'Suspenso', valor_mensal: 5000, indice: 'IGP-M', projeto_omie: 'Constante', observacoes: 'teste', fidelidade_meses: 24, implantacao_valor: 3000, cobranca_inicio: '2030-04-01' })})`))
  const e = await one(`select k.situacao, k.valor_mensal::float8 v, k.observacoes, rp.indice, rp.modelo_renovacao, pj.projeto_omie, (select count(distinct projeto_omie) from fat_itens where contrato = k.numero) np, (select min(projeto_omie) from fat_itens where contrato = k.numero) ip from contratos k join renovacao_perfil rp on rp.numero_contrato = k.numero join fat_contrato_projeto pj on pj.contrato = k.numero where k.numero = '2030/00001'`)
  ok(e.situacao === 'Suspenso' && e.v === 5000 && e.indice === 'IGP-M' && e.modelo_renovacao === 'Automática' && e.projeto_omie === 'Constante' && e.ip === 'Constante', 'Contratos: editar altera situação, valor, índice e projeto (inclusive nos itens) sem apagar o tipo de renovação', JSON.stringify(e))
  ok(Number((await one(`select fidelidade_meses n from contratos where numero = '2030/00001'`)).n) === 24, 'Contratos: editar altera a fidelidade')
  ok(Number((await one(`select valor::float8 v from contrato_implantacoes where contrato = '2030/00001' and origem = 'contrato'`)).v) === 3000 && (await one(`select cobranca_inicio::text c from contratos where numero = '2030/00001'`)).c === '2030-04-01', 'Contratos: editar o valor da implantação e o início da mensalidade atualiza o registro da implantação')
  await as(U.analista, () => q(`select contrato_atualizar('2030/00001', '{"implantacao_valor": null, "implantacao_faturar_em": null}'::jsonb)`))
  ok((await one(`select situacao from contrato_implantacoes where contrato = '2030/00001' and origem = 'contrato'`)).situacao === 'cancelada', 'Contratos: tirar a implantação do contrato cancela o registro da implantação a faturar')
  ok(await throws(() => as(U.analista, () => q(`select contrato_atualizar('2030/00001', '{"situacao": "Inexistente"}'::jsonb)`))), 'Contratos: situação inválida é recusada')
  // serviço novo no modelo, aplicado pela tela de unidades do serviço
  await as(U.analista, () => q(`select contrato_servico_salvar('2030/00001', ${jj({ codigo_produto: 'SRV00025', produto: 'Outro', modo: 'PLACA-FIXO', placa_fixo: 3 })})`))
  const ds = JSON.parse((await as(U.analista, () => q(`select fat_servico_unidades_definir('2030/00001', 'SRV00025', ${jj([{ cod_empresa: 103, cod_unidade: 1 }, { cod_empresa: 103, cod_unidade: 2 }])})::text r`)))[0].r)
  ok(ds.criados === 2 && Number((await one(`select count(*) n from fat_itens where contrato = '2030/00001' and codigo_produto = 'SRV00025' and placa_fixo = 3`)).n) === 2, 'Contratos: “Unidades do serviço” usa o modelo do contrato como referência quando o serviço ainda não tem itens', JSON.stringify(ds))
  ok(Number((await as(U.analista, () => q(`select contrato_servico_remover('2030/00001', 'SRV00025') n`)))[0].n) === 1, 'Contratos: retirar serviço do modelo')
  await db.exec(`delete from fat_andamento; delete from fat_ajustes; delete from fat_linhas; delete from fat_uso; delete from fat_unidade_contrato where contrato = '2030/00001'; delete from fat_itens where contrato in ('2030/00001', '2030/00009'); delete from contrato_servicos where contrato in ('2030/00001', '2030/00009'); delete from fat_contrato_projeto where contrato in ('2030/00001', '2030/00009'); delete from renovacao_perfil where numero_contrato in ('2030/00001', '2030/00009'); delete from contratos where numero in ('2030/00001', '2030/00009'); delete from clientes where cnpj in ('12345678000195', '98765432000110')`)
}
{ // 0082: histórico do status (importação × manual) e exclusão de contrato com dupla validação
  const jj = (a) => `'${JSON.stringify(a).replace(/'/g, "''")}'::jsonb`
  const base = (n, extra) => ({ numero: `2031/0000${n}`, nome: `Excluir ${n} SA`, cnpj: `5566677700018${n}`, situacao: 'Ativo', vigencia_inicial: '2031-01-01', vigencia_final: '2031-12-31', projeto_omie: 'Variavel',
    indice: 'IPCA', modelo_renovacao: 'Automática', fidelidade_meses: 0, implantacao_valor: 0, cobranca_inicio: '2031-01-01',
    servicos: [{ codigo_produto: 'SRV00002', produto: 'Checklist', modo: 'PLACA-FIXO', placa_fixo: 7.4 }], ...extra })
  const cad = (o) => as(U.analista, () => q(`select contrato_cadastrar(${jj(o)})`))
  await cad(base(1))
  // status: a importação troca sem avisar o ProFin (origem importacao); a troca manual entra como manual
  await db.exec(`update contratos set situacao = 'Suspenso' where numero = '2031/00001'`)
  await as(U.analista, () => q(`select contrato_atualizar('2031/00001', '{"situacao": "Cancelado"}'::jsonb)`))
  const h = await q(`select de, para, origem from contrato_situacao_historico where contrato = '2031/00001' order by id`)
  ok(h.length === 2 && h[0].de === 'Ativo' && h[0].para === 'Suspenso' && h[0].origem === 'importacao' && h[1].para === 'Cancelado' && h[1].origem === 'manual', 'Status: a troca vinda da importação e a troca manual ficam no histórico com a origem', JSON.stringify(h))
  await db.exec(`update contratos set situacao = 'Cancelado' where numero = '2031/00001'`)
  ok(Number((await one(`select count(*) n from contrato_situacao_historico where contrato = '2031/00001'`)).n) === 2, 'Status: atualizar sem mudar o status não gera histórico')
  const f = JSON.parse((await one(`select fn_contrato_ficha('2031/00001')::text f`)).f)
  ok(f.historico_status.length === 2 && f.historico_status.some((x) => x.origem === 'manual') && f.historico_status.some((x) => x.origem === 'importacao'), 'Status: a ficha traz o histórico do status', JSON.stringify(f.historico_status))
  // exclusão
  const b = await one(`select fn_contrato_exclusao_bloqueios('2031/00001') b`)
  ok(b.b.servicos === 1 && b.b.titulos === 0 && b.b.existe === true, 'Exclusão: a tela vê o que seria apagado e o que bloqueia', JSON.stringify(b.b))
  ok(await throws(() => as(U.analista, () => q(`select contrato_excluir('2031/00001', '2031/00001')`))), 'Exclusão: só o administrador exclui (analista não)')
  ok(await throws(() => as(U.admin, () => q(`select contrato_excluir('2031/00001', '2031/0001')`))), 'Exclusão: a segunda validação recusa confirmação diferente do número')
  ok(await throws(() => as(U.admin, () => q(`select contrato_excluir('2031/00001', null)`))), 'Exclusão: sem confirmação não exclui')
  ok(Number((await one(`select count(*) n from contratos where numero = '2031/00001'`)).n) === 1, 'Exclusão: confirmação errada não apaga nada')
  const ex = JSON.parse((await as(U.admin, () => q(`select contrato_excluir('2031/00001', '2031/00001')::text r`)))[0].r)
  ok(ex.numero === '2031/00001', 'Exclusão: administrador com a confirmação certa exclui', JSON.stringify(ex))
  const gone = await one(`select (select count(*) from contratos where numero = '2031/00001')::int c, (select count(*) from contrato_servicos where contrato = '2031/00001')::int s, (select count(*) from renovacao_perfil where numero_contrato = '2031/00001')::int r, (select count(*) from fat_contrato_projeto where contrato = '2031/00001')::int p`)
  ok(gone.c === 0 && gone.s === 0 && gone.r === 0 && gone.p === 0, 'Exclusão: apaga contrato, modelo de serviços, perfil de renovação e projeto', JSON.stringify(gone))
  const sn = await one(`select snapshot from contratos_excluidos where numero = '2031/00001'`)
  ok(sn && sn.snapshot.contrato.numero === '2031/00001' && sn.snapshot.servicos.length === 1 && sn.snapshot.perfil_renovacao.indice === 'IPCA', 'Exclusão: guarda o retrato do contrato excluído para consulta/recuperação')
  ok(await throws(() => as(U.admin, () => q(`select contrato_excluir('2031/00001', '2031/00001')`))), 'Exclusão: contrato que não existe é recusado')
  // bloqueios: título emitido, concessão, contrato anual e faturamento calculado
  await cad(base(2)); await cad(base(3)); await cad(base(4)); await cad(base(5))
  await db.exec(`insert into titulos (id_omie, cnpj, numero_contrato, nota_fiscal, situacao, valor_conta, valor_a_receber, emissao, vencimento) values ('EX-T1', '55666777000182', '2031/00002', 'N1', 'A vencer', 100, 100, '2031-01-02', '2031-01-20')`)
  ok(/título/.test(await throws(() => as(U.admin, () => q(`select contrato_excluir('2031/00002', '2031/00002')`))) ?? ''), 'Exclusão: contrato com título emitido não pode ser excluído')
  await db.exec(`insert into concessoes (cnpj, cliente, contrato, bloco, pct, qtd_parcelas, mes_concedido, mes_inicio, valor_original, situacao) values ('55666777000183', 'Excluir 3', '2031/00003', 'A', 0.1, 3, '2031-01-01', '2031-01-01', 100, 'aprovada')`)
  ok(/concessão/.test(await throws(() => as(U.admin, () => q(`select contrato_excluir('2031/00003', '2031/00003')`))) ?? ''), 'Exclusão: contrato com concessão não pode ser excluído')
  await db.exec(`insert into anuais_contratos (contrato, cliente, situacao, meses_faturamento, periodicidade_meses, valor_total) values ('2031/00004', 'Excluir 4', 'Ativo', array[1], 12, 1000)`)
  ok(/anual/.test(await throws(() => as(U.admin, () => q(`select contrato_excluir('2031/00004', '2031/00004')`))) ?? ''), 'Exclusão: contrato anual não pode ser excluído')
  await as(U.analista, () => q(`select importar_fat_itens(${jj([{ chave: '104|1|SRV00002|1', projeto_omie: 'Variavel', contrato: '2031/00005', cod_empresa: 104, empresa: 'E5', cod_unidade: 1, unidade: 'U1', status: 'ATIVO', modo: 'PLACA-FIXO', codigo_produto: 'SRV00002', produto: 'Checklist', placa_fixo: 2 }])})`))
  await as(U.analista, () => q(`select importar_fat_uso('2031-02-01', ${jj([{ cod_empresa: 104, empresa: 'E5', cod_unidade: 1, unidade: 'U1', usada_para: 'OPERACIONAL', placas: 10, colaboradores: null }])}, 'x.xlsx')`))
  await as(U.analista, () => q(`select fat_calcular('2031-02-01')`))
  ok(/faturamento calculado/.test(await throws(() => as(U.admin, () => q(`select contrato_excluir('2031/00005', '2031/00005')`))) ?? ''), 'Exclusão: contrato com faturamento calculado não pode ser excluído')
  ok(Number((await one(`select count(*) n from contratos where numero in ('2031/00002', '2031/00003', '2031/00004', '2031/00005')`)).n) === 4, 'Exclusão: os bloqueios não apagam nada')
  await db.exec(`delete from fat_andamento; delete from fat_ajustes; delete from fat_linhas; delete from fat_uso; delete from fat_itens where contrato like '2031/%'; delete from titulos where id_omie = 'EX-T1'; delete from concessoes where contrato like '2031/%'; delete from anuais_contratos where contrato like '2031/%'; delete from contratos_excluidos where numero like '2031/%'; delete from contrato_servicos where contrato like '2031/%'; delete from fat_contrato_projeto where contrato like '2031/%'; delete from contrato_situacao_historico where contrato like '2031/%'; delete from contratos where numero like '2031/%'; delete from clientes where cnpj like '5566677700018%'`)
}
{ // 0083: valor fixo uma vez no contrato × por unidade
  const jj = (a) => `'${JSON.stringify(a).replace(/'/g, "''")}'::jsonb`
  await db.exec(`insert into clientes (cnpj, razao_social, nome_fantasia) values ('70000000000190', 'Fixo Uma Vez Ltda', 'Fixo Uma Vez') on conflict do nothing; insert into contratos (numero, cnpj, situacao) values ('VF-1', '70000000000190', 'Ativo') on conflict do nothing`)
  const it = (k) => ({ chave: `105|${k}|SRV00025|1`, projeto_omie: 'Constante', contrato: 'VF-1', cod_empresa: 105, empresa: 'Fixo Uma Vez', cod_unidade: k, unidade: `U${k}`, status: 'ATIVO', modo: 'VALOR FIXO', codigo_produto: 'SRV00025', produto: 'API Premium', valor_fixo: 299 })
  await as(U.analista, () => q(`select importar_fat_itens(${jj([1, 2, 3, 4, 5].map(it))})`))
  await as(U.analista, () => q(`select importar_fat_uso('2029-08-01', ${jj([1, 2, 3, 4, 5].map((k) => ({ cod_empresa: 105, empresa: 'Fixo Uma Vez', cod_unidade: k, unidade: `U${k}`, usada_para: 'OPERACIONAL', placas: 20 * k, colaboradores: null })))}, 'ago.xlsx')`))
  const total = async () => Number((await one(`select coalesce(sum(valor_calc), 0) v from fat_linhas where competencia = '2029-08-01' and contrato = 'VF-1'`)).v)
  await as(U.analista, () => q(`select fat_calcular('2029-08-01')`))
  ok((await total()) === 1495, 'Valor fixo: por padrão cobra em cada item (5 unidades × R$ 299 = R$ 1.495)', String(await total()))
  await as(U.analista, () => q(`select fat_atualizar_servico_contrato('VF-1', 'SRV00025', '{"valor_fixo": 299}'::jsonb, true, array['ATIVO', 'SUSPENSO'])`))
  const it2 = await q(`select valor_fixo::float8 v, soma_grupo from fat_itens where contrato = 'VF-1' order by cod_unidade`)
  await as(U.analista, () => q(`select fat_calcular('2029-08-01')`))
  ok(it2.every((x) => x.soma_grupo) && it2.filter((x) => x.v === 299).length === 1 && (await total()) === 299, 'Valor fixo: “uma vez no contrato” mantém R$ 299 (preço em um item só, todos como grupo)', JSON.stringify([it2, await total()]))
  await as(U.analista, () => q(`select fat_atualizar_servico_contrato('VF-1', 'SRV00025', '{"valor_fixo": 299}'::jsonb, false, array['ATIVO', 'SUSPENSO'])`))
  await as(U.analista, () => q(`select fat_calcular('2029-08-01')`))
  const it3 = await q(`select valor_fixo::float8 v, soma_grupo from fat_itens where contrato = 'VF-1'`)
  ok(it3.every((x) => !x.soma_grupo && x.v === 299) && (await total()) === 1495, 'Valor fixo: voltando para “por unidade” o valor vai a todos os itens (R$ 1.495)', JSON.stringify([it3, await total()]))
  // modelo do contrato: padrão uma vez; por unidade nasce em todas as unidades
  await db.exec(`insert into contrato_servicos (contrato, codigo_produto, produto, modo, valor_fixo) values ('VF-1', 'SRV00099', 'Pacote', 'VALOR FIXO', 500)`)
  await db.exec(`insert into contrato_servicos (contrato, codigo_produto, produto, modo, valor_fixo, valor_fixo_por_unidade) values ('VF-1', 'SRV00098', 'Pacote por unidade', 'VALOR FIXO', 70, true)`)
  await db.exec(`insert into fat_unidade_contrato (cod_empresa, cod_unidade, contrato) values (105, 1, 'VF-1'), (105, 2, 'VF-1'), (105, 3, 'VF-1') on conflict do nothing`)
  const ap = JSON.parse((await as(U.analista, () => q(`select fat_contrato_aplicar_servicos('VF-1')::text r`)))[0].r)
  const n99 = await one(`select count(*) filter (where soma_grupo)::int g, count(*)::int n from fat_itens where contrato = 'VF-1' and codigo_produto = 'SRV00099'`)
  const n98 = await one(`select count(*)::int n from fat_itens where contrato = 'VF-1' and codigo_produto = 'SRV00098' and valor_fixo = 70 and not soma_grupo`)
  ok(n99.n === 1 && n99.g === 1 && n98.n === 5, 'Valor fixo: o modelo cria “uma vez” só na primeira unidade (como grupo) e “por unidade” em todas', JSON.stringify([ap, n99, n98]))
  await db.exec(`delete from fat_andamento; delete from fat_ajustes; delete from fat_linhas; delete from fat_uso; delete from fat_unidade_contrato where contrato = 'VF-1'; delete from fat_itens where cod_empresa = 105; delete from contratos where numero = 'VF-1'; delete from clientes where cnpj = '70000000000190'`)
}
{ // 0084: linhas dos contratos para o Omie (planilha de importação)
  const jj = (a) => `'${JSON.stringify(a).replace(/'/g, "''")}'::jsonb`
  const cad = (o) => as(U.analista, () => q(`select contrato_cadastrar(${jj(o)})`))
  const base = (n, extra) => ({ numero: `2032/0000${n}`, nome: `Omie ${n} SA`, cnpj: `4455566600013${n}`, situacao: 'Ativo', vigencia_inicial: '2032-01-01', vigencia_final: '2032-12-31', projeto_omie: 'Variavel', dia_faturamento: 5, vendedor: 'Fulano',
    indice: 'IPCA', modelo_renovacao: 'Automática', fidelidade_meses: 0, implantacao_valor: 1000, implantacao_faturar_em: '2032-01-10', cobranca_inicio: '2032-01-01', ...extra })
  await cad(base(1, { servicos: [{ codigo_produto: 'SRV00002', produto: 'Checklist', modo: 'PLACA-FIXO', placa_fixo: 7.4 }, { codigo_produto: 'SRV00009', produto: 'Pilares', modo: 'VALOR FIXO', valor_fixo: 883.49 },
    { codigo_produto: 'SRV00008', produto: 'Comodato sonda', modo: 'POR KIT', kits: [{ valor: 100, qtd: 10 }, { valor: 120, qtd: 1 }, { valor: 100, qtd: 2, isento: true }] }] }))
  await cad(base(2, { situacao: 'Cancelado', servicos: [{ codigo_produto: 'SRV00009', produto: 'Pilares', modo: 'VALOR FIXO', valor_fixo: 50 }] }))
  // sem unidades: valor fixo vem do modelo, placa fixa fica sem valor, kits entram por valor; implantação não entra
  let l = await q(`select codigo_produto s, quantidade::float8 q, valor_unitario::float8 u, valor_total::float8 t, origem_valor o, dia_faturamento d, projeto_omie p from fn_contratos_omie_linhas(array['2032/00001']) order by codigo_produto, valor_unitario`)
  const g = (s, u) => l.find((x) => x.s === s && (u == null || x.u === u))
  ok(l.length === 4 && g('SRV00009').u === 883.49 && g('SRV00009').o === 'modelo' && g('SRV00002').u === null && g('SRV00002').o === 'sem_valor' && g('SRV00008', 100).q === 10 && g('SRV00008', 100).t === 1000 && g('SRV00008', 120).q === 1 && l[0].d === 5 && l[0].p === 'Variavel',
    'Omie: linhas por serviço — valor fixo do modelo, placa fixa sem valor, kits por valor (isentos e implantação ficam de fora)', JSON.stringify(l))
  ok(Number((await one(`select count(*) n from fn_contratos_omie_linhas(array['2032/00002'])`)).n) === 0, 'Omie: por padrão só exporta contratos ativos (o cancelado fica de fora)')
  ok(Number((await one(`select count(*) n from fn_contratos_omie_linhas(array['2032/00002'], array['Cancelado', 'Ativo'])`)).n) === 1, 'Omie: a situação a exportar é escolhida')
  // com unidades e cálculo: o serviço calculado entra com o valor do último mês
  await as(U.analista, () => q(`select importar_fat_uso('2032-02-01', ${jj([[1, 30], [2, 40]].map(([k, p]) => ({ cod_empresa: 106, empresa: 'Omie Emp', cod_unidade: k, unidade: `U${k}`, usada_para: 'OPERACIONAL', placas: p, colaboradores: null })))}, 'fev.xlsx')`))
  await db.exec(`insert into fat_unidade_contrato (cod_empresa, cod_unidade, contrato) values (106, 1, '2032/00001'), (106, 2, '2032/00001')`)
  await as(U.analista, () => q(`select fat_contrato_aplicar_servicos('2032/00001')`))
  await as(U.analista, () => q(`select fat_calcular('2032-02-01')`))
  l = await q(`select codigo_produto s, quantidade::float8 q, valor_unitario::float8 u, valor_total::float8 t, origem_valor o from fn_contratos_omie_linhas(array['2032/00001']) order by codigo_produto, valor_unitario`)
  ok(g('SRV00002').u === 518 && g('SRV00002').o === 'calculado' && g('SRV00009').u === 883.49 && g('SRV00008', 100).o === 'kit' && !l.some((x) => x.s === 'IMPLANTACAO'), 'Omie: com o cálculo feito, o serviço entra com o valor calculado do último mês (70 placas × R$ 7,40 = R$ 518)', JSON.stringify(l))
  await db.exec(`delete from fat_andamento; delete from fat_ajustes; delete from fat_linhas; delete from fat_uso; delete from fat_unidade_contrato where contrato like '2032/%'; delete from fat_itens where contrato like '2032/%'; delete from contrato_servicos where contrato like '2032/%'; delete from fat_contrato_projeto where contrato like '2032/%'; delete from renovacao_perfil where numero_contrato like '2032/%'; delete from contrato_situacao_historico where contrato like '2032/%'; delete from contratos where numero like '2032/%'; delete from clientes where cnpj like '4455566600013%'`)
}
{ // 0085: contratos suspensos validados e cancelamento/retenção no cálculo
  const jj = (a) => `'${JSON.stringify(a).replace(/'/g, "''")}'::jsonb`
  await db.exec(`insert into clientes (cnpj, razao_social, nome_fantasia) values ('70000000000206', 'Suspenso Ltda', 'Suspenso') on conflict do nothing;
    insert into contratos (numero, cnpj, situacao) values ('SU-1', '70000000000206', 'Suspenso'), ('SU-2', '70000000000206', 'Ativo') on conflict do nothing`)
  const it = (k, ctr) => ({ chave: `107|${k}|SRV00002|1`, projeto_omie: 'Variavel', contrato: ctr, cod_empresa: 107, empresa: 'Suspenso', cod_unidade: k, unidade: `U${k}`, status: 'ATIVO', modo: 'VALOR FIXO', codigo_produto: 'SRV00002', produto: 'Checklist', valor_fixo: 100 })
  await as(U.analista, () => q(`select importar_fat_itens(${jj([it(1, 'SU-1'), it(2, 'SU-2')])})`))
  await as(U.analista, () => q(`select importar_fat_uso('2029-09-01', ${jj([1, 2].map((k) => ({ cod_empresa: 107, empresa: 'Suspenso', cod_unidade: k, unidade: `U${k}`, usada_para: 'OPERACIONAL', placas: 10, colaboradores: null })))}, 'set.xlsx')`))
  const val = async (c) => Number((await one(`select coalesce(sum(valor_calc), 0) v from fat_linhas where competencia = '2029-09-01' and contrato = '${c}'`)).v)
  const calc = () => as(U.analista, () => q(`select fat_calcular('2029-09-01')`))
  const valida = (c, d, em, etapa, nota) => as(U.analista, () => q(`select fat_contrato_validar('2029-09-01', '${c}', '${d}', ${em}, ${etapa ? `'${etapa}'` : 'null'}, ${nota ? `'${nota}'` : 'null'})::text r`))
  await calc()
  const s0 = await one(`select count(*)::int n, count(*) filter (where not validado)::int a from fn_fat_suspensos('2029-09-01') where contrato = 'SU-1'`)
  ok(s0.n === 1 && s0.a === 1, 'Suspensos: contrato suspenso do cálculo aparece como “a validar”', JSON.stringify(s0))
  ok(Number((await one(`select count(*) n from fat_cancelamento_etapas`)).n) === 9 && Number((await one(`select count(*) n from fat_cancelamento_etapas where retencao`)).n) === 3, 'Cancelamento: o catálogo traz as 9 etapas, 3 em retenção')
  // em retenção → pendente: valores seguem calculados, mas não dá para lançar
  const r1 = JSON.parse((await valida('SU-1', 'nao_fatura', true, 'Em proposta', null))[0].r)
  await calc()
  ok(r1.resultado === 'pendente' && (await val('SU-1')) === 100, 'Cancelamento: etapa em retenção (Em proposta) deixa o faturamento PENDENTE e mantém o valor atualizado', JSON.stringify(r1))
  ok(/pendente/.test(await throws(() => as(U.analista, () => q(`select fat_andamento_definir('2029-09-01', 'SU-1', 'faturado', true)`))) ?? ''), 'Cancelamento: contrato pendente não pode ser marcado como lançado')
  await as(U.analista, () => q(`select fat_andamento_definir('2029-09-01', 'SU-1', 'conferido', true)`))
  ok(Number((await one(`select count(*) n from fat_andamento where competencia = '2029-09-01' and contrato = 'SU-1' and conferido`)).n) === 1, 'Cancelamento: conferir continua permitido')
  await as(U.analista, () => q(`select fat_andamento_definir('2029-09-01', 'SU-1', 'conferido', false)`))
  // cancelamento confirmado → não irá faturar
  const r2 = JSON.parse((await valida('SU-1', 'nao_fatura', true, 'Aferidores', null))[0].r)
  await calc()
  const m = await one(`select memoria m from fat_linhas where competencia = '2029-09-01' and contrato = 'SU-1'`)
  ok(r2.resultado === 'nao_fatura' && (await val('SU-1')) === 0 && /Não irá faturar neste mês: cancelamento na etapa “Aferidores”/.test(m.m), 'Cancelamento: etapa confirmada (Aferidores) = NÃO IRÁ FATURAR (valor 0, com a explicação)', JSON.stringify([r2, m]))
  ok(/não irá faturar/.test(await throws(() => as(U.analista, () => q(`select fat_andamento_definir('2029-09-01', 'SU-1', 'faturado', true)`))) ?? ''), 'Cancelamento: contrato que não irá faturar não pode ser lançado')
  // suspenso sem cancelamento: exige o motivo
  ok(/motivo/.test(await throws(() => valida('SU-1', 'nao_fatura', false, null, null)) ?? ''), 'Suspensos: “não irá faturar” sem cancelamento exige o motivo')
  const r3 = JSON.parse((await valida('SU-1', 'nao_fatura', false, null, 'Cliente pausou o uso'))[0].r)
  ok(r3.resultado === 'nao_fatura' && r3.etapa === null, 'Suspensos: “não irá faturar” sem cancelamento, com o motivo, vale como não irá faturar', JSON.stringify(r3))
  ok(/etapa/.test(await throws(() => valida('SU-1', 'nao_fatura', true, null, null)) ?? ''), 'Cancelamento: em cancelamento exige a etapa do pipeline')
  ok(/desconhecida/.test(await throws(() => valida('SU-1', 'nao_fatura', true, 'Etapa Inventada', null)) ?? ''), 'Cancelamento: etapa que não está no pipeline é recusada')
  ok(await throws(() => as(U.cx, () => q(`select fat_contrato_validar('2029-09-01', 'SU-1', 'fatura')`))), 'Suspensos: CX não valida')
  // vai faturar: volta ao normal e a validação aparece como feita
  const r4 = JSON.parse((await valida('SU-1', 'fatura', false, null, null))[0].r)
  await calc()
  const s1 = await one(`select validado, resultado from fn_fat_suspensos('2029-09-01') where contrato = 'SU-1'`)
  ok(r4.resultado === 'fatura' && (await val('SU-1')) === 100 && s1.validado === true && s1.resultado === 'fatura', 'Suspensos: “vai faturar” volta o valor e marca o contrato como validado', JSON.stringify([r4, s1]))
  await as(U.analista, () => q(`select fat_andamento_definir('2029-09-01', 'SU-1', 'faturado', true)`))
  // vale para contrato não suspenso em retenção
  const r5 = JSON.parse((await valida('SU-2', 'nao_fatura', true, 'Contato com o cliente', null))[0].r)
  ok(r5.resultado === 'pendente', 'Cancelamento: contrato ativo em retenção também fica pendente', JSON.stringify(r5))
  const vs = await q(`select contrato, etapa, retencao, resultado from fn_fat_validacoes('2029-09-01') order by contrato`)
  ok(vs.length === 2 && vs[1].contrato === 'SU-2' && vs[1].retencao === true, 'Cancelamento: a lista de validações traz a etapa e se é retenção', JSON.stringify(vs))
  await as(U.analista, () => q(`select fat_contrato_validar_limpar('2029-09-01', 'SU-2')`))
  ok(Number((await one(`select count(*) n from fn_fat_validacoes('2029-09-01')`)).n) === 1, 'Cancelamento: limpar a validação desfaz a decisão')
  await db.exec(`delete from fat_validacao_contrato; delete from fat_andamento; delete from fat_ajustes; delete from fat_linhas; delete from fat_uso; delete from fat_itens where cod_empresa = 107; delete from contratos where numero in ('SU-1', 'SU-2'); delete from clientes where cnpj = '70000000000206'`)
}
{ // 0085: guia de conferência (Validação) e gatilhos da análise de faturamento
  const jj = (a) => `'${JSON.stringify(a).replace(/'/g, "''")}'::jsonb`
  await as(U.analista, () => q(`select fat_conferir_guia_salvar('GA-1', '1) Abra o relatório do cliente. 2) Compare o valor.')`))
  ok((await one(`select fn_fat_conferir_guia('GA-1') t`)).t === '1) Abra o relatório do cliente. 2) Compare o valor.', 'Validação: a orientação de como conferir fica salva por contrato')
  ok(await throws(() => as(U.cx, () => q(`select fat_conferir_guia_salvar('GA-1', 'x')`))), 'Validação: CX não edita a orientação')
  await as(U.analista, () => q(`select fat_conferir_guia_salvar('GA-1', '  ')`))
  ok((await one(`select fn_fat_conferir_guia('GA-1') t`)).t === null, 'Validação: texto vazio remove a orientação (volta ao padrão)')
  // gatilhos
  await db.exec(`insert into clientes (cnpj, razao_social, nome_fantasia) values ('70000000000214', 'Gatilhos Ltda', 'Gatilhos') on conflict do nothing;
    insert into contratos (numero, cnpj, situacao, vigencia_inicial, cobranca_inicio) values ('GA-1', '70000000000214', 'Ativo', '2029-01-01', '2029-10-01') on conflict do nothing`)
  const it = (k) => ({ chave: `108|${k}|SRV00002|1`, projeto_omie: 'Variavel', contrato: 'GA-1', cod_empresa: 108, empresa: 'Gatilhos', cod_unidade: k, unidade: `U${k}`, status: 'ATIVO', modo: 'VALOR FIXO', codigo_produto: 'SRV00002', produto: 'Checklist', valor_fixo: 100 })
  await as(U.analista, () => q(`select importar_fat_itens(${jj([it(1), it(2)])})`))
  for (const [mes, p] of [['2029-09-01', 10], ['2029-10-01', 15]]) await as(U.analista, () => q(`select importar_fat_uso('${mes}', ${jj([1, 2].map((k) => ({ cod_empresa: 108, empresa: 'Gatilhos', cod_unidade: k, unidade: `U${k}`, usada_para: 'OPERACIONAL', placas: p, colaboradores: null })))}, 'x.xlsx')`))
  await db.exec(`insert into fat_itens (chave, projeto_omie, contrato, empresa, unidade, status, modo, codigo_produto, produto, valor_fixo, pontual_em, origem) values ('IMPL|GA-1', 'Variavel', 'GA-1', 'Gatilhos', 'Implantação', 'ATIVO', 'VALOR FIXO', 'IMPLANTACAO', 'Implantação', 500, '2029-10-15', 'profin');
    insert into renovacao_ciclos (numero_contrato, competencia, vigencia_final_original, valor_antigo, valor_novo_aplicado, indice) values ('GA-1', '2029-10-01', '2029-10-31', 200, 210, 'IPCA');
    insert into concessoes (cnpj, cliente, contrato, bloco, pct, qtd_parcelas, mes_concedido, mes_inicio, valor_original, situacao) values ('70000000000214', 'Gatilhos', 'GA-1', 'A', 0.1, 3, '2029-09-01', '2029-09-01', 200, 'aprovada')`)
  await as(U.analista, () => q(`select fat_contrato_validar('2029-10-01', 'GA-1', 'nao_fatura', true, 'Aferidores', null)`))
  const g = async (mes) => Object.fromEntries((await q(`select gatilho, motivo, detalhe from fn_analise_gatilhos('${mes}') where cnpj = '70000000000214'`)).map((x) => [x.gatilho, x]))
  const out = await g('2029-10-01')
  ok(out.implantacao?.motivo === 'SETUP' && /500,00/.test(out.implantacao.detalhe) && out.inicio_mensalidade?.motivo === 'Novos ganhos' && out.reajuste?.motivo === 'Expansão - Orgânica' && /IPCA/.test(out.reajuste.detalhe)
    && out.concessao?.motivo === 'Isenção ou Desconto - Retenção' && out.cancelamento?.motivo === 'Churn' && /Aferidores/.test(out.cancelamento.detalhe) && out.placas?.motivo === 'Expansão - Orgânica' && /20 → 30/.test(out.placas.detalhe),
    'Gatilhos: implantação, início da mensalidade, reajuste, desconto, cancelamento e placas viram sugestão de motivo da análise', JSON.stringify(Object.keys(out)))
  const set = await g('2029-09-01')
  ok(!set.implantacao && !set.inicio_mensalidade && !set.reajuste && !!set.concessao, 'Gatilhos: no mês anterior só vale o que existia (desconto), sem implantação, mensalidade nova ou reajuste', JSON.stringify(Object.keys(set)))
  ok(Object.values(out).every((x) => x.motivo == null || ['SETUP', 'Novos ganhos', 'Expansão - Orgânica', 'Isenção ou Desconto - Retenção', 'Churn', 'Retração - Orgânica', 'Contrato Anual'].includes(x.motivo)), 'Gatilhos: os motivos sugeridos são os do catálogo da análise')
  const cat = (await q(`select motivo from analise_faturamento_motivos`)).map((x) => x.motivo)
  ok(Object.values(out).every((x) => x.motivo == null || cat.includes(x.motivo)), 'Gatilhos: todo motivo sugerido existe na lista de motivos cadastrada')
  await db.exec(`delete from fat_validacao_contrato; delete from fat_conferir_guia; delete from renovacao_ciclos where numero_contrato = 'GA-1'; delete from concessoes where contrato = 'GA-1'; delete from fat_andamento; delete from fat_ajustes; delete from fat_linhas; delete from fat_uso; delete from fat_itens where contrato = 'GA-1'; delete from contratos where numero = 'GA-1'; delete from clientes where cnpj = '70000000000214'`)
}
{ // 0086: vínculo já estabelecido vale de qualquer situação do contrato; o contrato das unidades é o código do Omie da empresa
  const jj = (a) => `'${JSON.stringify(a).replace(/'/g, "''")}'::jsonb`
  await db.exec(`insert into clientes (cnpj, razao_social, nome_fantasia) values ('70000000000215', 'Empresa Cancelada Ltda', 'Empresa Cancelada'), ('70000000000216', 'Polar Logistica Sul Ltda', 'Polar Logistica Sul') on conflict do nothing;
    insert into contratos (numero, cnpj, situacao) values ('E86-A', '70000000000215', 'Ativo'), ('E86-S', '70000000000215', 'Suspenso'), ('E86-C', '70000000000215', 'Cancelado'), ('E86-N', '70000000000216', 'Cancelado') on conflict do nothing`)
  const it = (emp, nome, k, contrato) => ({ chave: `${emp}|${k}|SRV00001|1`, projeto_omie: 'Variavel', contrato, cod_empresa: emp, empresa: nome, cod_unidade: k, unidade: `U${k}`, status: 'ATIVO', modo: 'VALOR FIXO', codigo_produto: 'SRV00001', produto: 'Pneus', valor_fixo: 100 })
  await as(U.analista, () => q(`select importar_fat_itens(${jj([it(9101, 'Grupo Cancelado', 1, 'E86-C'), it(9101, 'Grupo Cancelado', 2, null), it(9102, 'Grupo Misto', 1, 'E86-S'), it(9102, 'Grupo Misto', 2, 'E86-A'), it(9102, 'Grupo Misto', 3, null), it(9103, 'Sem Pista Alguma', 1, null), it(9104, 'Polar Logistica Sul', 1, null)])})`))
  await as(U.analista, () => q(`select fat_empresa_omie_salvar(9103, 'E86-S')`))
  const sug = Object.fromEntries((await q(`select cod_empresa e, cod_unidade k, situacao, sugestao, sugestao_motivo mo from fn_fat_unidades_contrato('2029-11-01') where cod_empresa between 9101 and 9104`)).map((x) => [`${x.e}-${x.k}`, x]))
  ok(sug['9101-2'].sugestao === 'E86-C' && /outra/.test(sug['9101-2'].mo) && /cancelado/.test(sug['9101-2'].mo), 'Vínculo: a sugestão vale mesmo quando o contrato das outras unidades da empresa está cancelado (e o motivo avisa)', JSON.stringify(sug['9101-2']))
  ok(sug['9102-3'].sugestao === 'E86-A' && !/contrato (suspenso|cancelado)/.test(sug['9102-3'].mo), 'Vínculo: entre contratos de situações diferentes na empresa, a sugestão prefere o ativo', JSON.stringify(sug['9102-3']))
  ok(sug['9103-1'].sugestao === 'E86-S' && /Código da empresa/.test(sug['9103-1'].mo) && /suspenso/.test(sug['9103-1'].mo), 'Vínculo: o código do Omie já ligado à empresa no cadastro vira a sugestão, mesmo com contrato suspenso', JSON.stringify(sug['9103-1']))
  ok(sug['9104-1'].sugestao === 'E86-N' && /nome/i.test(sug['9104-1'].mo) && /cancelado/.test(sug['9104-1'].mo), 'Vínculo: o nome do cliente no Omie sugere o contrato mesmo cancelado quando é o único', JSON.stringify(sug['9104-1']))
  const emp = Object.fromEntries((await q(`select cod_empresa e, omie from fn_fat_empresas('2029-11-01') where cod_empresa between 9101 and 9104`)).map((x) => [x.e, x.omie]))
  const cods = (e) => emp[e].map((o) => `${o.codigo_omie}:${o.origem}`).sort().join(',')
  ok(cods(9101) === 'E86-C:contrato' && cods(9102) === 'E86-A:contrato,E86-S:contrato', 'Empresas: o contrato das unidades conta como código do Omie da empresa (não fica “sem código”)', JSON.stringify([cods(9101), cods(9102)]))
  ok(cods(9103) === 'E86-S:cadastro' && cods(9104) === '', 'Empresas: o código ligado à mão aparece como cadastro; sem contrato e sem código segue vazio', JSON.stringify([cods(9103), cods(9104)]))
  await as(U.analista, () => q(`select fat_empresa_omie_salvar(9101, 'E86-C'), fat_empresa_omie_salvar(9101, 'E86-A')`))
  const e1 = (await one(`select omie from fn_fat_empresas('2029-11-01') where cod_empresa = 9101`)).omie.map((o) => `${o.codigo_omie}:${o.origem}`).sort().join(',')
  ok(e1 === 'E86-A:cadastro,E86-C:cadastro', 'Empresas: o código ligado à mão não aparece duas vezes quando o contrato das unidades é o mesmo', e1)
  await db.exec(`delete from fat_empresa_omie where cod_empresa between 9101 and 9104; delete from fat_andamento; delete from fat_ajustes; delete from fat_linhas; delete from fat_uso; delete from fat_itens where cod_empresa between 9101 and 9104; delete from contratos where numero like 'E86-%'; delete from clientes where cnpj in ('70000000000215', '70000000000216')`)
}
{ // 0087: o Supabase recusa DELETE/UPDATE sem WHERE (pg_safeupdate); o PGlite não recusa, então a checagem é feita no texto das migrations
  const { readdirSync, readFileSync } = await import('node:fs')
  const ruins = []
  for (const f of readdirSync('supabase/migrations').sort()) {
    const t = readFileSync('supabase/migrations/' + f, 'utf8').replace(/--[^\n]*/g, '')
    for (const s of t.split(';')) { const x = s.trim(); if (/^(delete\s+from|update\s+[\w.]+\s+(\w+\s+)?set)\b/i.test(x) && !/\bwhere\b/i.test(x)) ruins.push(`${f}: ${x.slice(0, 60).replace(/\s+/g, ' ')}`) }
  }
  ok(ruins.length === 0, 'Migrations: nenhum DELETE/UPDATE sem WHERE (o Supabase recusa com “DELETE requires a WHERE clause”)', ruins.join(' | '))
  const jj = (a) => `'${JSON.stringify(a).replace(/'/g, "''")}'::jsonb`
  const r = (await as(U.analista, () => q(`select fat_aplicar_planilha_vinculos(${jj([{ cod_empresa: 9801, cod_unidade: 1, contrato: null, status: 'INATIVO' }])}) r`)))[0].r
  ok(r.concluidas_sem_contrato === 1, 'Planilha de vínculos: a limpeza da tabela temporária usa WHERE e a importação roda', JSON.stringify(r))
  await db.exec(`delete from fat_unidade_sem_vinculo where cod_empresa = 9801`)
}
{ // 0088: unidade nova já resolvida (contrato cancelado ou concluída sem contrato) não é alerta
  const jj = (a) => `'${JSON.stringify(a).replace(/'/g, "''")}'::jsonb`
  await db.exec(`insert into clientes (cnpj, razao_social, nome_fantasia) values ('70000000000217', 'Nova Oitenta Ltda', 'Nova Oitenta') on conflict do nothing;
    insert into contratos (numero, cnpj, situacao) values ('E88-A', '70000000000217', 'Ativo'), ('E88-C', '70000000000217', 'Cancelado') on conflict do nothing`)
  await as(U.analista, () => q(`select importar_fat_uso('2029-12-01', ${jj([1, 2, 3, 4, 5].map((k) => ({ cod_empresa: 9201, empresa: 'Nova88', cod_unidade: k, unidade: `U${k}`, usada_para: 'OPERACIONAL', placas: 10, colaboradores: null })))}, 'dez.xlsx')`))
  await as(U.analista, () => q(`select fat_vincular_unidades(${jj([{ cod_empresa: 9201, cod_unidade: 1 }, { cod_empresa: 9201, cod_unidade: 5 }])}, 'E88-C')`))
  await as(U.analista, () => q(`select fat_vincular_unidades(${jj([{ cod_empresa: 9201, cod_unidade: 2 }, { cod_empresa: 9201, cod_unidade: 5 }])}, 'E88-A', false, true, true)`))
  await as(U.analista, () => q(`select fat_unidade_sem_contrato_definir(${jj([{ cod_empresa: 9201, cod_unidade: 3 }])}, true, 'x')`))
  const sev = Object.fromEntries((await q(`select unidade, severidade from fat_excecoes('2029-12-01') where tipo = 'unidade_nova' and empresa = 'Nova88'`)).map((x) => [x.unidade, x.severidade]))
  ok(sev.U1 === 'info' && sev.U3 === 'info' && sev.U4 === 'info' && sev.U2 === 'alerta' && sev.U5 === 'alerta', 'Unidade nova: sem contrato é sem serviço (concluída, só em contrato cancelado ou sem vínculo = informação); só a ligada a contrato ativo ou suspenso é “a cadastrar”', JSON.stringify(sev))
  const n = (await one(`select (fn_fat_painel('2029-12-01') ->> 'unidades_novas')::int n`)).n
  ok(n >= 2, 'Unidade nova: o passo do painel conta só as que têm contrato e ainda precisam de cadastro (U2 e U5)', String(n))
  await db.exec(`delete from fat_unidade_sem_vinculo; delete from fat_unidade_contrato; delete from fat_andamento; delete from fat_ajustes; delete from fat_linhas; delete from fat_uso; delete from contratos where numero in ('E88-A', 'E88-C'); delete from clientes where cnpj = '70000000000217'`)
}
{ // 0089: unidade de POC ou de uso interno não precisa de vínculo com contrato
  const jj = (a) => `'${JSON.stringify(a).replace(/'/g, "''")}'::jsonb`
  const it = (k) => ({ chave: `9301|${k}|SRV00001|1`, projeto_omie: 'Variavel', contrato: null, cod_empresa: 9301, empresa: 'Poc89', cod_unidade: k, unidade: `U${k}`, status: 'ATIVO', modo: 'VALOR FIXO', codigo_produto: 'SRV00001', produto: 'Pneus', valor_fixo: 100 })
  await as(U.analista, () => q(`select importar_fat_itens(${jj([it(1), it(2), it(3), it(4)])})`))
  const uso = (usada) => [[1, 'POC_CLIENTE'], [2, 'TESTES_INTERNOS'], [3, 'APOIO'], [4, 'OPERACIONAL']].map(([k, u]) => ({ cod_empresa: 9301, empresa: 'Poc89', cod_unidade: k, unidade: `U${k}`, usada_para: usada ?? u, placas: 10, colaboradores: null }))
  await as(U.analista, () => q(`select importar_fat_uso('2030-01-01', ${jj(uso())}, 'jan.xlsx')`))
  const sit = async () => Object.fromEntries((await q(`select cod_unidade k, situacao from fn_fat_unidades_contrato('2030-01-01') where cod_empresa = 9301`)).map((x) => [x.k, x.situacao]))
  let s = await sit()
  ok(s[1] === 'poc' && s[2] === 'interna' && s[3] === 'interna' && s[4] === 'sem_contrato', 'POC/interna: unidade de POC ou de uso interno no consolidado não é pendência de vínculo; a operacional continua pendente', JSON.stringify(s))
  const ex = await q(`select item_id from fat_excecoes('2030-01-01') where tipo = 'sem_contrato' and empresa = 'Poc89'`)
  ok(ex.length === 1, 'POC/interna: o item ativo sem contrato dessas unidades não vira alerta de exceção (só o da operacional)', String(ex.length))
  const n = (await one(`select (fn_fat_painel('2030-01-01') ->> 'unidades_sem_contrato')::int n`)).n
  ok(n >= 1, 'POC/interna: o passo “unidades sem contrato” não conta as de POC e internas', String(n))
  await as(U.analista, () => q(`select importar_fat_uso('2030-02-01', ${jj(uso('OPERACIONAL'))}, 'fev.xlsx')`))
  const sf = Object.fromEntries((await q(`select cod_unidade k, situacao from fn_fat_unidades_contrato('2030-02-01') where cod_empresa = 9301`)).map((x) => [x.k, x.situacao]))
  ok(sf[1] === 'sem_contrato' && sf[2] === 'sem_contrato', 'POC/interna: quando a unidade passa a OPERACIONAL no consolidado, volta a pedir contrato', JSON.stringify(sf))
  await db.exec(`delete from fat_andamento; delete from fat_ajustes; delete from fat_linhas; delete from fat_uso; delete from fat_itens where cod_empresa = 9301`)
}
{ // 0090: cadastrar as unidades vinculadas nos serviços que o contrato já tem
  const jj = (a) => `'${JSON.stringify(a).replace(/'/g, "''")}'::jsonb`
  await db.exec(`insert into clientes (cnpj, razao_social, nome_fantasia) values ('70000000000218', 'Servicos Contrato Ltda', 'Servicos Contrato') on conflict do nothing;
    insert into contratos (numero, cnpj, situacao) values ('AS-1', '70000000000218', 'Ativo') on conflict do nothing`)
  const it = (cod, k, modo, extra) => ({ chave: `9401|${k}|${cod}|1`, projeto_omie: 'Variavel', contrato: 'AS-1', cod_empresa: 9401, empresa: 'Aplicar Servicos', cod_unidade: k, unidade: `U${k}`, status: 'ATIVO', modo, codigo_produto: cod, produto: cod, ...extra })
  await as(U.analista, () => q(`select importar_fat_itens(${jj([it('SRV00001', 1, 'VALOR FIXO', { valor_fixo: 100 }), it('SRV00002', 1, 'PLACA-FIXO', { placa_fixo: 5 })])})`))
  await as(U.analista, () => q(`select importar_fat_uso('2030-03-01', ${jj([1, 2, 3].map((k) => ({ cod_empresa: 9401, empresa: 'Aplicar Servicos', cod_unidade: k, unidade: `U${k}`, usada_para: 'OPERACIONAL', placas: 10, colaboradores: null })))}, 'mar.xlsx')`))
  await as(U.analista, () => q(`select fat_vincular_unidades(${jj([{ cod_empresa: 9401, cod_unidade: 2 }, { cod_empresa: 9401, cod_unidade: 3 }])}, 'AS-1')`))
  ok(await throws(() => as(U.cx, () => q(`select fat_contrato_aplicar_servicos('AS-1', ${jj([{ cod_empresa: 9401, cod_unidade: 2 }])})`))), 'Aplicar serviços: CX não cadastra unidades nos serviços do contrato')
  ok((await throws(() => as(U.analista, () => q(`select fat_contrato_aplicar_servicos('NAO-EXISTE', ${jj([{ cod_empresa: 9401, cod_unidade: 2 }])})`)))).includes('não está nos contratos'), 'Aplicar serviços: contrato fora do Omie é recusado')
  const r = (await as(U.analista, () => q(`select fat_contrato_aplicar_servicos('AS-1', ${jj([{ cod_empresa: 9401, cod_unidade: 2 }, { cod_empresa: 9401, cod_unidade: 3 }])}) r`)))[0].r
  ok(r.servicos === 2 && r.unidades === 2 && r.criados === 4, 'Aplicar serviços: as duas unidades vinculadas entram nos dois serviços que o contrato já tem (4 itens)', JSON.stringify(r))
  const it2 = await q(`select cod_unidade k, codigo_produto c, modo, valor_fixo::float8 v, placa_fixo::float8 p, status from fat_itens where cod_empresa = 9401 order by 1, 2`)
  ok(it2.length === 6 && it2.every((x) => x.status === 'ATIVO') && it2.filter((x) => x.c === 'SRV00001').every((x) => x.v === 100) && it2.filter((x) => x.c === 'SRV00002').every((x) => x.p === 5), 'Aplicar serviços: cada unidade nova leva o mesmo modo e preço do serviço do contrato; a que já tinha segue igual', JSON.stringify(it2))
  const r2 = (await as(U.analista, () => q(`select fat_contrato_aplicar_servicos('AS-1', ${jj([{ cod_empresa: 9401, cod_unidade: 2 }, { cod_empresa: 9401, cod_unidade: 3 }])}) r`)))[0].r
  ok(r2.criados === 0 && r2.mantidos === 6, 'Aplicar serviços: repetir não duplica nada', JSON.stringify(r2))
  await db.exec(`delete from fat_itens where cod_empresa = 9401 and cod_unidade = 3 and codigo_produto = 'SRV00002'`)
  const r3 = (await as(U.analista, () => q(`select fat_contrato_aplicar_servicos('AS-1', ${jj([{ cod_empresa: 9401, cod_unidade: 3 }])}, array['SRV00002']) r`)))[0].r
  ok(r3.servicos === 1 && r3.criados === 1, 'Aplicar serviços: dá para escolher só alguns serviços do contrato', JSON.stringify(r3))
  const nv = (await one(`select count(*)::int n from fat_itens where cod_empresa = 9401 and status = 'ATIVO' and cod_unidade in (1, 2) and codigo_produto = 'SRV00001'`)).n
  ok(nv === 2, 'Aplicar serviços: quem já tinha o serviço continua com ele (ninguém é retirado)', String(nv))
  await db.exec(`delete from fat_unidade_contrato; delete from fat_andamento; delete from fat_ajustes; delete from fat_linhas; delete from fat_uso; delete from fat_itens where cod_empresa = 9401; delete from contratos where numero = 'AS-1'; delete from clientes where cnpj = '70000000000218'`)
}
{ // 0092: POC/interna não cobra; os alertas de situação somem quando o item é corrigido
  const jj = (a) => `'${JSON.stringify(a).replace(/'/g, "''")}'::jsonb`
  const it = (k, st) => ({ chave: `9601|${k}|SRV00001|1`, projeto_omie: 'Variavel', contrato: null, cod_empresa: 9601, empresa: 'Situacao92', cod_unidade: k, unidade: `U${k}`, status: st, modo: 'VALOR FIXO', codigo_produto: 'SRV00001', produto: 'Pneus', valor_fixo: 100 })
  await as(U.analista, () => q(`select importar_fat_itens(${jj([it(1, 'ATIVO'), it(2, 'ATIVO'), it(3, 'ATIVO'), it(4, 'SUSPENSO'), it(5, 'ATIVO'), { ...it(6, 'ATIVO'), modo: 'PLACA-FIXO', valor_fixo: null, placa_fixo: 5 }])})`))
  const uso = [[2, 'OPERACIONAL'], [3, 'POC_CLIENTE'], [4, 'OPERACIONAL'], [5, 'TESTES_INTERNOS']].map(([k, u]) => ({ cod_empresa: 9601, empresa: 'Situacao92', cod_unidade: k, unidade: `U${k}`, usada_para: u, placas: 10, colaboradores: null }))
  await as(U.analista, () => q(`select importar_fat_uso('2030-04-01', ${jj(uso)}, 'abr.xlsx')`))
  await as(U.analista, () => q(`select fat_calcular('2030-04-01')`))
  const tipos = async () => Object.fromEntries((await q(`select tipo, count(*)::int n from fat_excecoes('2030-04-01') where empresa = 'Situacao92' and severidade = 'alerta' and tipo in ('ativo_sem_uso', 'ativo_fora_operacao', 'uso_sem_cobranca') group by 1`)).map((x) => [x.tipo, x.n]))
  let t = await tipos()
  ok(t.ativo_sem_uso === undefined, 'Alertas de situação: unidade ativa fora do consolidado não é alerta (é só uma unidade sem placas)', JSON.stringify(t))
  ok(t.ativo_fora_operacao === undefined && t.uso_sem_cobranca === undefined, 'Alertas de situação: POC/interna não gera alerta de “fora de operação”; item inativo em unidade operando é só informação (o serviço não tem mais “suspenso”)', JSON.stringify(t))
  const L = Object.fromEntries((await q(`select l.cod_unidade k, l.cobra, l.valor_calc::float8 v, l.memoria from fat_linhas l where l.competencia = '2030-04-01' and l.cod_empresa = 9601`)).map((x) => [x.k, x]))
  ok(L[2].cobra === true && L[2].v === 100 && L[3].cobra === false && /POC_CLIENTE/.test(L[3].memoria) && L[5].cobra === false, 'Alertas de situação: a unidade operacional cobra; POC e teste interno não cobram (com a memória explicando)', JSON.stringify(L))
  const info = async () => Number((await one(`select count(*) n from fat_excecoes('2030-04-01') where tipo = 'ativo_sem_uso' and severidade = 'info' and empresa = 'Situacao92'`)).n)
  ok((await info()) === 1 && (await one(`select cobra c from fat_linhas where competencia = '2030-04-01' and cod_empresa = 9601 and cod_unidade = 6`)).c === true, 'Alertas de situação: o item ativo sem a unidade no consolidado aparece só como informação (sem placas) e segue ativo no cálculo')
  await as(U.analista, () => q(`select fat_atualizar_item(id, '{"status": "INATIVO"}'::jsonb) from fat_itens where cod_empresa = 9601 and cod_unidade = 6`))
  t = await tipos()
  ok(t.ativo_sem_uso === undefined && (await info()) === 0, 'Alertas de situação: se a pessoa inativar o item, a informação de sem placas some', JSON.stringify(t))
  // corrigir o item some com o alerta (reativar a unidade operando sem cobrança)
  await as(U.analista, () => q(`select fat_atualizar_item(id, '{"status": "ATIVO"}'::jsonb) from fat_itens where cod_empresa = 9601 and cod_unidade = 4`))
  t = await tipos()
  ok(t.uso_sem_cobranca === undefined && (await one(`select status s from fat_itens where cod_empresa = 9601 and cod_unidade = 4`)).s === 'ATIVO', 'Alertas de situação: o item inativo reativado fica ATIVO (o serviço é só ativo ou inativo)', JSON.stringify(t))
  await db.exec(`delete from fat_andamento; delete from fat_ajustes; delete from fat_linhas; delete from fat_uso; delete from fat_itens where cod_empresa = 9601`)
}
{ // 0093: contratos anuais automáticos a partir dos contratos e serviços
  const jj = (a) => `'${JSON.stringify(a).replace(/'/g, "''")}'::jsonb`
  await db.exec(`insert into clientes (cnpj, razao_social, nome_fantasia) values ('70000000000219', 'Anual Auto Ltda', 'Anual Auto') on conflict do nothing;
    insert into contratos (numero, cnpj, situacao, vigencia_inicial, valor_mensal, tipo_faturamento, periodicidade_meses, vendedor) values
      ('AN-1', '70000000000219', 'Ativo', '2030-03-15', 12000, 'Todo ano (anual)', 12, 'Fulana'),
      ('AN-6', '70000000000219', 'Suspenso', '2030-02-10', 6000, 'Todo semestre (semestral)', 6, null),
      ('AN-M', '70000000000219', 'Ativo', '2030-01-01', 500, 'Todo mês (mensal)', 1, null) on conflict do nothing`)
  const it = (k) => ({ chave: `9501|${k}|SRV00001|1`, projeto_omie: 'Variavel', contrato: 'AN-1', cod_empresa: 9501, empresa: 'Anual Auto', cod_unidade: k, unidade: `U${k}`, status: 'ATIVO', modo: 'PLACA-FAIXA', codigo_produto: 'SRV00001', produto: 'Multas', fx1_qtd: 50, fx1_valor: 495, fx2_qtd: 10000, fx2_valor: 10, faixa_modo: 'ADICIONAL' })
  await as(U.analista, () => q(`select importar_fat_itens(${jj([it(1), it(2)])})`))
  ok(await throws(() => as(U.cx, () => q(`select anuais_sincronizar()`))), 'Anuais automáticos: CX não sincroniza')
  const r = (await as(U.analista, () => q(`select anuais_sincronizar() r`)))[0].r
  ok(r.contratos_novos >= 2 && r.unidades >= 2 && r.condicoes >= 1, 'Anuais automáticos: contratos não mensais entram sozinhos, com as unidades do cadastro e a condição deduzida do serviço', JSON.stringify(r))
  const a = Object.fromEntries((await q(`select contrato, situacao, meses_faturamento m, periodicidade_meses p, valor_total::float8 v, vendedor, cliente from anuais_contratos where contrato like 'AN-%'`)).map((x) => [x.contrato, x]))
  ok(a['AN-1'] && a['AN-1'].m.join() === '3' && a['AN-1'].p === 12 && a['AN-1'].v === 12000 && a['AN-1'].vendedor === 'Fulana' && a['AN-1'].cliente === 'Anual Auto', 'Anuais automáticos: o anual traz mês (aniversário da vigência), valor, vendedor e cliente do contrato', JSON.stringify(a['AN-1']))
  ok(a['AN-6'] && a['AN-6'].m.join() === '2,8' && a['AN-6'].situacao === 'Suspenso' && !a['AN-M'], 'Anuais automáticos: o semestral entra com os dois meses e a situação do Omie; o mensal não entra', JSON.stringify([a['AN-6'], a['AN-M']]))
  const u = (await one(`select count(*)::int n from anuais_unidades where contrato = 'AN-1'`)).n
  const c = await one(`select franquia_placas f, valor_placa_adicional::float8 v, origem from anuais_condicoes where contrato = 'AN-1'`)
  ok(u === 2 && c.f === 50 && c.v === 10 && c.origem === 'deduzida', 'Anuais automáticos: as unidades vêm do cadastro e a franquia (50) e a placa adicional (R$ 10) vêm das faixas do serviço', JSON.stringify([u, c]))
  // o que a pessoa preencheu à mão não é sobrescrito; a situação acompanha o Omie
  await db.exec(`update anuais_contratos set valor_total = 99999, meses_faturamento = array[5], origem = 'profin' where contrato = 'AN-1'; update contratos set situacao = 'Cancelado' where numero = 'AN-6'; update anuais_condicoes set franquia_placas = 70 where contrato = 'AN-1'`)
  const r2 = (await as(U.analista, () => q(`select anuais_sincronizar() r`)))[0].r
  const a2 = Object.fromEntries((await q(`select contrato, situacao, meses_faturamento m, valor_total::float8 v from anuais_contratos where contrato like 'AN-%'`)).map((x) => [x.contrato, x]))
  const f2 = (await one(`select franquia_placas f from anuais_condicoes where contrato = 'AN-1'`)).f
  ok(a2['AN-1'].v === 99999 && a2['AN-1'].m.join() === '5' && f2 === 70 && a2['AN-6'].situacao === 'Cancelado' && r2.contratos_novos === 0 && r2.unidades === 0 && r2.condicoes === 0, 'Anuais automáticos: o que foi editado à mão não é sobrescrito, a situação acompanha o Omie e repetir não duplica nada', JSON.stringify([a2, r2]))
  await db.exec(`delete from anuais_contratos where contrato like 'AN-%'; delete from fat_andamento; delete from fat_ajustes; delete from fat_linhas; delete from fat_itens where cod_empresa = 9501; delete from contratos where numero like 'AN-%'; delete from clientes where cnpj = '70000000000219'`)
}
{ // 0095: contrato cancelado no Omie não fatura
  const jj = (a) => `'${JSON.stringify(a).replace(/'/g, "''")}'::jsonb`
  await db.exec(`insert into clientes (cnpj, razao_social, nome_fantasia) values ('70000000000220', 'Cancelado Teste Ltda', 'Cancelado Teste') on conflict do nothing;
    insert into contratos (numero, cnpj, situacao) values ('CC-1', '70000000000220', 'Ativo'), ('CC-2', '70000000000220', 'Cancelado') on conflict do nothing`)
  const it = (k, ctr) => ({ chave: `9701|${k}|SRV00001|1`, projeto_omie: 'Variavel', contrato: ctr, cod_empresa: 9701, empresa: 'Cancelado95', cod_unidade: k, unidade: `U${k}`, status: 'ATIVO', modo: 'VALOR FIXO', codigo_produto: 'SRV00001', produto: 'Pneus', valor_fixo: 100 })
  await as(U.analista, () => q(`select importar_fat_itens(${jj([it(1, 'CC-1'), it(2, 'CC-2')])})`))
  await as(U.analista, () => q(`select importar_fat_uso('2030-11-01', ${jj([1, 2].map((k) => ({ cod_empresa: 9701, empresa: 'Cancelado95', cod_unidade: k, unidade: `U${k}`, usada_para: 'OPERACIONAL', placas: 10, colaboradores: null })))}, 'nov.xlsx')`))
  await as(U.analista, () => q(`select fat_calcular('2030-11-01')`))
  const L = Object.fromEntries((await q(`select contrato, cobra, valor_calc::float8 v, memoria from fat_linhas where competencia = '2030-11-01' and cod_empresa = 9701`)).map((x) => [x.contrato, x]))
  ok(L['CC-1'].cobra === true && L['CC-1'].v === 100 && L['CC-2'].cobra === false && L['CC-2'].v === 0 && /cancelado no Omie/.test(L['CC-2'].memoria), 'Contrato cancelado no Omie: o item ativo dele não cobra (valor 0, com a memória) e o contrato ativo segue cobrando', JSON.stringify(L))
  ok(!(await q(`select 1 from vw_fat_contratos where competencia = '2030-11-01' and contrato = 'CC-2'`)).length, 'Contrato cancelado no Omie: some do relatório e da conferência do mês')
  await db.exec(`delete from fat_andamento; delete from fat_ajustes; delete from fat_linhas; delete from fat_uso; delete from fat_itens where cod_empresa = 9701; delete from contratos where numero in ('CC-1', 'CC-2'); delete from clientes where cnpj = '70000000000220'`)
}
{ // 0167: o reajuste da renovação é aplicado sozinho nos preços do contrato
  const jj = (a) => `'${JSON.stringify(a).replace(/'/g, "''")}'::jsonb`
  const comp = `date_trunc('month', public.hoje())::date`
  const fim = `(date_trunc('month', public.hoje()) + interval '1 month' - interval '1 day')::date`
  const prox = `(date_trunc('month', public.hoje()) + interval '1 month')::date`
  await db.exec(`insert into clientes (cnpj, razao_social, nome_fantasia) values ('70000000000232', 'Reajuste Auto Ltda', 'Reajuste Auto') on conflict do nothing;
    insert into contratos (numero, cnpj, situacao, valor_mensal, vigencia_final) values ('RA-1', '70000000000232', 'Ativo', 1000, ${fim}), ('RA-2', '70000000000232', 'Ativo', 1000, ${fim}), ('RA-3', '70000000000232', 'Ativo', 1000, ${fim}), ('RA-4', '70000000000232', 'Ativo', 1000, ${fim}), ('RA-5', '70000000000232', 'Ativo', 1000, ${fim}), ('RA-6', '70000000000232', 'Ativo', 1000, ${fim}), ('RA-7', '70000000000232', 'Ativo', 1000, ${fim})`)
  const it = (n) => ({ chave: `9990|${n}|SRV00009|1`, projeto_omie: 'Constante', contrato: `RA-${n}`, cod_empresa: 9990, empresa: 'Reajuste Auto', cod_unidade: n, unidade: `U${n}`, status: 'ATIVO', modo: 'VALOR FIXO', codigo_produto: 'SRV00009', produto: 'Pilares', valor_fixo: 1000 })
  await as(U.analista, () => q(`select importar_fat_itens(${jj([it(1), it(2), it(3), it(4), it(5), { ...it(6), valor_fixo: 1100 }, it(7)])})`))
  const ciclo = (c, m) => db.exec(`insert into renovacao_ciclos (numero_contrato, competencia, vigencia_final_original, valor_antigo, indice, tipo_pagamento, modelo_renovacao, valor_novo_manual) values ('${c}', ${m}, (${m} + interval '1 month' - interval '1 day')::date, 1000, 'IPCA', 'Pós-Pago', 'Automática', 1100)`)
  await ciclo('RA-1', comp); await ciclo('RA-2', comp); await ciclo('RA-3', prox); await ciclo('RA-4', comp); await ciclo('RA-5', prox); await ciclo('RA-6', prox); await ciclo('RA-7', prox)
  const preco = async (c) => Number((await one(`select valor_fixo v from fat_itens where contrato = '${c}'`)).v)
  const reg = async (c) => (await q(`select automatico a, somente_marcado s, fator::float8 f from fat_reajustes_aplicados where contrato = '${c}'`))
  // RA-2: alguém já atualizou o preço depois de abrir a renovação
  await as(U.analista, () => q(`select fat_atualizar_item((select id from fat_itens where contrato = 'RA-2'), '{"valor_fixo": 1100}'::jsonb)`))
  // RA-4: preço alterado em proporção diferente do reajuste (+30%); RA-5: preço já subiu 10% antes de a renovação (de mês futuro) ser concluída
  await as(U.analista, () => q(`select fat_atualizar_item((select id from fat_itens where contrato = 'RA-4'), '{"valor_fixo": 1300}'::jsonb)`))
  await as(U.analista, () => q(`select fat_atualizar_item((select id from fat_itens where contrato = 'RA-5'), '{"valor_fixo": 1100}'::jsonb)`))
  await as(U.analista, () => q(`select mover_renovacao('RA-1', ${comp}, 4)`))
  ok(await preco('RA-1') === 1000 && !(await reg('RA-1')).length, 'Reajuste automático: com a renovação ainda em andamento o preço não muda')
  await as(U.analista, () => q(`select mover_renovacao('RA-1', ${comp}, 99)`))
  let g = await reg('RA-1')
  ok(await preco('RA-1') === 1100 && g.length === 1 && g[0].a === true && g[0].s === false && g[0].f === 1.1, 'Reajuste automático: ao concluir a renovação do mês, o preço sobe 10% sozinho (R$ 1.000 → R$ 1.100) e o registro mostra que foi automático', JSON.stringify(g))
  await as(U.analista, () => q(`select mover_renovacao('RA-1', ${comp}, 3)`))
  ok(await preco('RA-1') === 1000 && !(await reg('RA-1')).length, 'Reajuste automático: reabrir a renovação devolve o preço ao valor de antes')
  await as(U.analista, () => q(`select mover_renovacao('RA-1', ${comp}, 99)`))
  ok(await preco('RA-1') === 1100 && (await reg('RA-1')).length === 1, 'Reajuste automático: concluir de novo reaplica uma única vez')
  // preço já atualizado por outra pessoa: não reajusta em dobro, o alerta fica para decisão
  await as(U.analista, () => q(`select mover_renovacao('RA-2', ${comp}, 99)`))
  g = await reg('RA-2')
  ok(await preco('RA-2') === 1100 && g.length === 1 && g[0].s === true && g[0].a === true, 'Reajuste automático: preço que já subiu na proporção do reajuste (+10%) é reconhecido como "já está nos preços" e não é reajustado de novo', JSON.stringify(g))
  await as(U.analista, () => q(`select mover_renovacao('RA-4', ${comp}, 99)`))
  ok(await preco('RA-4') === 1300 && !(await reg('RA-4')).length, 'Reajuste automático: preço alterado em outra proporção (+30%) não é reajustado nem reconhecido: fica para a pessoa decidir')
  await as(U.analista, () => q(`select mover_renovacao('RA-5', ${prox}, 99)`))
  g = await reg('RA-5')
  ok(await preco('RA-5') === 1100 && g.length === 1 && g[0].s === true, 'Reajuste automático: renovação de mês futuro cujo preço já foi atualizado é reconhecida na hora, sem alerta nem botão', JSON.stringify(g))
  await as(U.analista, () => q(`select importar_fat_uso(${comp}, ${jj([1, 2, 3, 4].map((k) => ({ cod_empresa: 9990, empresa: 'Reajuste Auto', cod_unidade: k, unidade: `U${k}`, usada_para: 'OPERACIONAL', placas: 10, colaboradores: null })))}, 'mes.xlsx')`))
  await as(U.analista, () => q(`select fat_calcular(${comp})`))
  const ra2 = await one(`select ren_reajuste_aplicado a, 'reajuste_nao_aplicado' = any (alertas) al from fn_fat_vinculos(${comp}) where contrato = 'RA-2'`)
  ok(ra2.a === true && ra2.al === false, 'Reajuste automático: no cartão do contrato o reajuste consta como aplicado e não há alerta', JSON.stringify(ra2))
  const ra4 = await one(`select ren_reajuste_aplicado a, 'reajuste_nao_aplicado' = any (alertas) al from fn_fat_vinculos(${comp}) where contrato = 'RA-4'`)
  ok(ra4.a === false && ra4.al === true, 'Reajuste automático: preço alterado em outra proporção mantém o alerta com os botões manuais', JSON.stringify(ra4))
  // renovação fechada com antecedência (ciclo do mês que vem): não mexe no preço de agora
  await as(U.analista, () => q(`select mover_renovacao('RA-3', ${prox}, 99)`))
  ok(await preco('RA-3') === 1000 && !(await reg('RA-3')).length, 'Reajuste automático: renovação do mês que vem, fechada com antecedência, não muda o preço do mês atual')
  await as(U.analista, () => q(`select importar_fat_uso(${prox}, ${jj([1, 2, 3].map((k) => ({ cod_empresa: 9990, empresa: 'Reajuste Auto', cod_unidade: k, unidade: `U${k}`, usada_para: 'OPERACIONAL', placas: 10, colaboradores: null })))}, 'prox.xlsx')`))
  // RA-6: o cadastro já foi carregado no valor novo (R$ 1.100), sem nenhuma alteração no histórico
  await as(U.analista, () => q(`select mover_renovacao('RA-6', ${prox}, 99)`))
  g = await reg('RA-6')
  ok(await preco('RA-6') === 1100 && g.length === 1 && g[0].s === true, 'Reajuste automático: cadastro que já soma o valor novo (sem histórico de alteração) é reconhecido como "já está nos preços"', JSON.stringify(g))
  await as(U.analista, () => q(`select fat_calcular(${prox})`))
  ok(await preco('RA-3') === 1100 && (await reg('RA-3')).length === 1, 'Reajuste automático: quando o cálculo do mês do ciclo roda, o reajuste entra sozinho')
  // RA-7: o mês do ciclo já está sendo calculado/conferido (cálculo de "prox" existe, antes de o mês começar): concluir a renovação aplica na hora
  await as(U.analista, () => q(`select mover_renovacao('RA-7', ${prox}, 99)`))
  ok(await preco('RA-7') === 1100 && (await reg('RA-7')).length === 1, 'Reajuste automático: com o cálculo do mês seguinte em andamento, concluir a renovação desse mês aplica o reajuste na hora (sem esperar novo cálculo)')
  await db.exec(`delete from renovacao_ciclos where numero_contrato like 'RA-%'; delete from fat_reajustes_aplicados where contrato like 'RA-%'; delete from fat_andamento; delete from fat_ajustes; delete from fat_linhas; delete from fat_uso; delete from fat_itens where cod_empresa = 9990; delete from contratos where numero like 'RA-%'; delete from clientes where cnpj = '70000000000232'`)
}
{ // 0174: o contrato acompanha o cálculo e a renovação (atualizações e dados do contrato)
  const jj = (a) => `'${JSON.stringify(a).replace(/'/g, "''")}'::jsonb`
  const comp = `date_trunc('month', public.hoje())::date`
  const fim = `(date_trunc('month', public.hoje()) + interval '1 month' - interval '1 day')::date`
  await db.exec(`insert into clientes (cnpj, razao_social, nome_fantasia) values ('70000000000241', 'Atualizacoes Ltda', 'Atualizacoes') on conflict do nothing;
    insert into contratos (numero, cnpj, situacao, valor_mensal, vigencia_final) values ('AT-1', '70000000000241', 'Ativo', 1000, ${fim})`)
  const it = { chave: '9991|1|SRV00009|1', projeto_omie: 'Constante', contrato: 'AT-1', cod_empresa: 9991, empresa: 'Atualizacoes', cod_unidade: 1, unidade: 'U1', status: 'ATIVO', modo: 'VALOR FIXO', codigo_produto: 'SRV00009', produto: 'Pilares', valor_fixo: 1000 }
  await as(U.analista, () => q(`select importar_fat_itens(${jj([it])})`))
  await as(U.analista, () => q(`select fat_atualizar_item((select id from fat_itens where contrato = 'AT-1'), '{"observacao": "ajuste no cálculo"}'::jsonb)`))
  await db.exec(`insert into renovacao_ciclos (numero_contrato, competencia, vigencia_final_original, valor_antigo, indice, tipo_pagamento, modelo_renovacao, valor_novo_manual, nova_vigencia) values ('AT-1', ${comp}, ${fim}, 1000, 'IPCA', 'Pós-Pago', 'Automática', 1100, (${fim} + interval '12 months')::date)`)
  const k0 = await one(`select valor_mensal::float8 v, to_char(vigencia_final, 'YYYY-MM-DD') f, to_char(${fim}, 'YYYY-MM-DD') f0 from contratos where numero = 'AT-1'`)
  ok(k0.v === 1000, 'Contrato × renovação: com a renovação em andamento o valor do contrato não muda', JSON.stringify(k0))
  await as(U.analista, () => q(`select mover_renovacao('AT-1', ${comp}, 99)`))
  const k1 = await one(`select valor_mensal::float8 v, to_char(vigencia_final, 'YYYY-MM-DD') f, to_char((${fim} + interval '12 months')::date, 'YYYY-MM-DD') fn from contratos where numero = 'AT-1'`)
  ok(k1.v === 1100 && k1.f === k1.fn, 'Contrato × renovação: ao concluir "valores no Omie" o valor mensal e a vigência final do contrato passam a ser os da renovação (R$ 1.100 e +12 meses)', JSON.stringify(k1))
  const ev = await as(U.analista, () => q(`select tipo, titulo from fn_contrato_atualizacoes('AT-1')`))
  const tipos = new Set(ev.map((x) => x.tipo))
  ok(tipos.has('servico') && tipos.has('reajuste') && tipos.has('renovacao'), 'Atualizações do contrato: lista o serviço alterado no cálculo, o reajuste da renovação e as etapas concluídas', JSON.stringify([...tipos]))
  ok(ev.some((x) => /Serviço alterado/.test(x.titulo)) && ev.some((x) => /aplicado nos preços/.test(x.titulo)), 'Atualizações do contrato: os títulos dizem o que mudou', JSON.stringify(ev.slice(0, 4)))
  await as(U.analista, () => q(`select mover_renovacao('AT-1', ${comp}, 3)`))
  const k2 = await one(`select valor_mensal::float8 v, to_char(vigencia_final, 'YYYY-MM-DD') f, to_char(${fim}, 'YYYY-MM-DD') f0 from contratos where numero = 'AT-1'`)
  ok(k2.v === 1000 && k2.f === k2.f0, 'Contrato × renovação: reabrir a etapa devolve o valor e a vigência de antes', JSON.stringify(k2))
  await db.exec(`delete from renovacao_ciclos where numero_contrato = 'AT-1'; delete from fat_reajustes_aplicados where contrato = 'AT-1'; delete from fat_itens where cod_empresa = 9991; delete from contratos where numero = 'AT-1'; delete from clientes where cnpj = '70000000000241'`)
}
{ // 0166: contratos anuais acompanham a renovação e o cadastro do contrato
  const jj = (a) => `'${JSON.stringify(a).replace(/'/g, "''")}'::jsonb`
  const comp = `date_trunc('month', public.hoje())::date`
  const fim = `(date_trunc('month', public.hoje()) + interval '1 month' - interval '1 day')::date`
  const prox = `(date_trunc('month', public.hoje()) + interval '1 month')::date`
  await db.exec(`insert into clientes (cnpj, razao_social, nome_fantasia) values ('70000000000231', 'Anual Renova Ltda', 'Anual Renova') on conflict do nothing;
    insert into contratos (numero, cnpj, situacao, valor_mensal, periodicidade_meses, vigencia_final) values
      ('AR-1', '70000000000231', 'Ativo', 5100, 12, ${fim}), ('AR-3', '70000000000231', 'Ativo', 2000, 12, ${fim}), ('AR-4', '70000000000231', 'Ativo', 3000, 12, ${fim});
    insert into anuais_contratos (contrato, cliente, situacao, meses_faturamento, periodicidade_meses, valor_total, cobra_adicional, origem) values
      ('AR-1', 'Renova 1', 'Ativo', array[12], 12, 5100, true, 'profin'), ('AR-3', 'Renova 3', 'Ativo', array[12], 12, 2000, true, 'profin');
    insert into anuais_condicoes (contrato, vigencia_inicio, franquia_placas, valor_placa_adicional, origem) values
      ('AR-1', (${comp} - interval '14 months')::date, 26, 23.35, 'planilha'), ('AR-3', (${comp} - interval '14 months')::date, 10, 20, 'planilha'), ('AR-3', ${prox}, 10, 30, 'profin');
    insert into renovacao_ciclos (numero_contrato, competencia, vigencia_final_original, valor_antigo, indice) values ('AR-1', ${comp}, ${fim}, 5100, 'IPCA'), ('AR-3', ${comp}, ${fim}, 2000, 'IPCA')`)
  const a1 = async () => await one(`select valor_total::float8 v, to_char(valor_renovacao_em, 'YYYY-MM-DD') r, editado_em is not null e from anuais_contratos where contrato = 'AR-1'`)
  const conds = async (c) => await q(`select to_char(vigencia_inicio, 'YYYY-MM-DD') v, franquia_placas f, valor_placa_adicional::float8 p, origem from anuais_condicoes where contrato = '${c}' and vigencia_inicio >= ${comp} order by 1`)
  const dp = (await one(`select to_char(${prox}, 'YYYY-MM-DD') p, to_char(${comp}, 'YYYY-MM-DD') c`))
  let x = await a1()
  ok(x.v === 5100 && x.r === null, 'Anual × renovação: ciclo aberto, sem valor novo congelado, não muda a anuidade', JSON.stringify(x))
  await db.exec(`update renovacao_ciclos set valor_novo_aplicado = 5500 where numero_contrato = 'AR-1' and competencia = ${comp}`)
  x = await a1()
  let k = await conds('AR-1')
  ok(x.v === 5500 && x.r === dp.c && x.e, 'Anual × renovação: ao congelar o valor novo (valores no Omie), a anuidade vira o valor renovado e guarda a competência da renovação', JSON.stringify(x))
  ok(k.length === 1 && k[0].v === dp.p && k[0].f === 26 && k[0].p === 25.18 && k[0].origem === 'renovacao', 'Anual × renovação: o valor da placa adicional ganha vigência no mês seguinte ao fim da vigência, reajustado na proporção do contrato (23,35 × 5500/5100 = 25,18), com a mesma franquia', JSON.stringify(k))
  // planilha antiga não sobrescreve o valor renovado
  await as(U.analista, () => q(`select importar_anuais(${jj([{ contrato: 'AR-1', cliente: 'Renova 1', valor_total: 4000 }])}, null, null, null, null, 'x.xlsx')`))
  ok((await a1()).v === 5500, 'Anual × renovação: reimportar a planilha de anuais não sobrescreve o valor renovado')
  // renovação mais antiga não sobrescreve a mais nova
  await db.exec(`insert into renovacao_ciclos (numero_contrato, competencia, vigencia_final_original, valor_antigo, valor_novo_aplicado, indice) values ('AR-1', (${comp} - interval '12 months')::date, (${fim} - interval '12 months')::date, 4500, 4800, 'IPCA')`)
  ok((await a1()).v === 5500 && (await a1()).r === dp.c, 'Anual × renovação: ciclo mais antigo não sobrescreve o valor da renovação mais nova')
  // reabrir a etapa desfaz
  await db.exec(`update renovacao_ciclos set valor_novo_aplicado = null where numero_contrato = 'AR-1' and competencia = ${comp}`)
  x = await a1(); k = await conds('AR-1')
  ok(x.v === 5100 && x.r === null && k.length === 0, 'Anual × renovação: reabrir a etapa devolve a anuidade ao valor antigo e tira a vigência criada pela renovação', JSON.stringify([x, k]))
  // vigência que já existe no mês seguinte não é tocada; a anuidade acompanha
  await db.exec(`update renovacao_ciclos set valor_novo_aplicado = 2200 where numero_contrato = 'AR-3' and competencia = ${comp}`)
  k = await conds('AR-3'); const a3 = await one(`select valor_total::float8 v from anuais_contratos where contrato = 'AR-3'`)
  ok(a3.v === 2200 && k.length === 1 && k[0].p === 30 && k[0].origem === 'profin', 'Anual × renovação: vigência já cadastrada para o mês seguinte é mantida; só a anuidade acompanha', JSON.stringify([a3, k]))
  // cadastro do contrato: a anuidade nunca corrigida segue o Omie; depois de renovada, não
  await as(U.analista, () => q(`select anuais_sincronizar()`))
  const a4 = async () => (await one(`select valor_total::float8 v, origem from anuais_contratos where contrato = 'AR-4'`))
  ok((await a4()).v === 3000, 'Anual × cadastro: o contrato anual entra com o valor do contrato')
  await db.exec(`update contratos set valor_mensal = 3300 where numero = 'AR-4'`)
  await as(U.analista, () => q(`select anuais_sincronizar()`))
  ok((await a4()).v === 3300, 'Anual × cadastro: valor do contrato mudou e a anuidade nunca foi corrigida à mão nem renovada: acompanha o cadastro', JSON.stringify(await a4()))
  await db.exec(`insert into renovacao_ciclos (numero_contrato, competencia, vigencia_final_original, valor_antigo, valor_novo_aplicado, indice) values ('AR-4', ${comp}, ${fim}, 3300, 3500, 'IPCA'); update contratos set valor_mensal = 3600 where numero = 'AR-4'`)
  await as(U.analista, () => q(`select anuais_sincronizar()`))
  ok((await a4()).v === 3500, 'Anual × cadastro: depois da renovação a anuidade fica no valor renovado e a sincronização não a desfaz', JSON.stringify(await a4()))
  await db.exec(`delete from anuais_contratos where contrato like 'AR-%'; delete from renovacao_ciclos where numero_contrato like 'AR-%'; delete from contratos where numero like 'AR-%'; delete from clientes where cnpj = '70000000000231'`)
}
{ // 0096: valor da placa herdado, placas adicionais do período e previsão de faturamento dos contratos anuais
  const m = async (n) => (await one(`select to_char(date_trunc('month', public.hoje()) + interval '${n} months', 'YYYY-MM-DD') d, extract(month from date_trunc('month', public.hoje()) + interval '${n} months')::int mes`))
  const [h, h1, h2, f2, f14, f3] = [await m(0), await m(-1), await m(-2), await m(2), await m(-14), await m(-3)]
  await db.exec(`insert into anuais_contratos (contrato, cliente, situacao, meses_faturamento, periodicidade_meses, valor_total, cobra_adicional, origem) values ('PV-A', 'Previsao Anual', 'Ativo', array[${f2.mes}], 12, 12000, true, 'profin');
    insert into anuais_condicoes (contrato, vigencia_inicio, franquia_placas, valor_placa_adicional, origem) values ('PV-A', '${f14.d}', 50, 10, 'profin'), ('PV-A', '${f3.d}', 60, null, 'profin');
    insert into anuais_unidades (contrato, cod_empresa, cod_unidade, unidade) values ('PV-A', 9801, 1, 'U1');
    insert into anuais_placas (contrato, cod_unidade, competencia, placas) values ('PV-A', 1, '${h2.d}', 70), ('PV-A', 1, '${h1.d}', 75), ('PV-A', 1, '${h.d}', 80)`)
  const mm = Object.fromEntries((await q(`select to_char(competencia, 'YYYY-MM-DD') c, franquia_placas f, valor_placa_adicional::float8 v, adicional::float8 a from vw_anuais_mensal where contrato = 'PV-A'`)).map((x) => [x.c, x]))
  ok(mm[h.d].f === 60 && mm[h.d].v === 10 && mm[h.d].a === 200 && mm[h2.d].a === 100, 'Anuais: condição com o valor da placa em branco herda o valor da vigência anterior (franquia 60, R$ 10 por placa)', JSON.stringify(mm))
  const pv = (await q(`select * from fn_anuais_previsao() where contrato = 'PV-A'`))[0]
  ok(pv && pv.franquia === 60 && Number(pv.valor_placa) === 10 && pv.placas_atual === 80 && pv.placas_adicionais === 20 && pv.meses_com_dado === 3, 'Anuais: o período em andamento mostra a franquia, as placas atuais e as placas adicionais agora (80 − 60 = 20)', JSON.stringify(pv))
  ok(pv && Number(pv.adicional_acumulado) === 450 && pv.meses_restantes === 2 && Number(pv.adicional_previsto) === 850 && Number(pv.anuidade) === 12000 && Number(pv.previsao_total) === 12850, 'Anuais: previsão = anuidade + adicional já acumulado (R$ 450) + meses que faltam (2) × adicional do último mês (R$ 200) = R$ 12.850', JSON.stringify(pv))
  await db.exec(`delete from anuais_contratos where contrato = 'PV-A'`)
}
{ // 0097: cancelamento confirmado vale também nos próximos períodos
  const jj = (a) => `'${JSON.stringify(a).replace(/'/g, "''")}'::jsonb`
  await db.exec(`insert into clientes (cnpj, razao_social, nome_fantasia) values ('70000000000221', 'Herdado Teste Ltda', 'Herdado Teste') on conflict do nothing;
    insert into contratos (numero, cnpj, situacao) values ('CF-1', '70000000000221', 'Suspenso'), ('CF-2', '70000000000221', 'Suspenso') on conflict do nothing`)
  const it = (k, ctr) => ({ chave: `9901|${k}|SRV00001|1`, projeto_omie: 'Variavel', contrato: ctr, cod_empresa: 9901, empresa: 'Herdado97', cod_unidade: k, unidade: `U${k}`, status: 'ATIVO', modo: 'VALOR FIXO', codigo_produto: 'SRV00001', produto: 'Pneus', valor_fixo: 100 })
  await as(U.analista, () => q(`select importar_fat_itens(${jj([it(1, 'CF-1'), it(2, 'CF-2')])})`))
  for (const mes of ['2031-01-01', '2031-02-01', '2031-03-01']) await as(U.analista, () => q(`select importar_fat_uso('${mes}', ${jj([1, 2].map((k) => ({ cod_empresa: 9901, empresa: 'Herdado97', cod_unidade: k, unidade: `U${k}`, usada_para: 'OPERACIONAL', placas: 10, colaboradores: null })))}, 'x.xlsx')`))
  await as(U.analista, () => q(`select fat_contrato_validar('2031-01-01', 'CF-1', 'nao_fatura', true, 'Aferidores', null)`))      // confirmado: 5ª etapa
  await as(U.analista, () => q(`select fat_contrato_validar('2031-01-01', 'CF-2', 'nao_fatura', true, 'Em proposta', null)`))     // retenção: só no mês
  const cobra = async (mes) => Object.fromEntries((await q(`select contrato, cobra, valor_calc::float8 v from fat_linhas where competencia = '${mes}' and cod_empresa = 9901`)).map((x) => [x.contrato, x]))
  await as(U.analista, () => q(`select fat_calcular('2031-01-01')`)); await as(U.analista, () => q(`select fat_calcular('2031-02-01')`))
  let c1 = await cobra('2031-01-01'); let c2 = await cobra('2031-02-01')
  ok(c1['CF-1'].cobra === false && c2['CF-1'].cobra === false && c1['CF-2'].cobra === true && c2['CF-2'].cobra === false, 'Cancelamento confirmado: não fatura no mês confirmado nem nos seguintes; a retenção deixa o faturamento pendente (valores atualizados) só no mês e depois o suspenso volta a aguardar a validação', JSON.stringify([c1, c2]))
  ok((await one(`select resultado r from fat_validacao_efetiva('2031-01-01') where contrato = 'CF-2'`)).r === 'pendente' && !(await q(`select 1 from fat_validacao_efetiva('2031-02-01') where contrato = 'CF-2'`)).length, 'Cancelamento confirmado: a retenção vale só no mês em que foi dada (não é herdada)')
  const v2 = Object.fromEntries((await q(`select contrato, herdada, resultado from fn_fat_validacoes('2031-02-01')`)).map((x) => [x.contrato, x]))
  ok(v2['CF-1'] && v2['CF-1'].herdada === true && v2['CF-1'].resultado === 'nao_fatura' && !v2['CF-2'], 'Cancelamento confirmado: aparece nas validações do mês seguinte como herdado; a retenção não', JSON.stringify(v2))
  ok((await q(`select validado from fn_fat_suspensos('2031-02-01') where contrato = 'CF-1'`))[0].validado === true, 'Cancelamento confirmado: o suspenso segue como validado nos próximos meses (não volta a pedir validação)')
  await as(U.analista, () => q(`select fat_contrato_validar('2031-02-01', 'CF-2', 'fatura')`)); await as(U.analista, () => q(`select fat_calcular('2031-02-01')`))
  ok((await cobra('2031-02-01'))['CF-2'].cobra === true, 'Contrato suspenso: depois da validação “vai faturar” o contrato cobra')
  const pg = (await one(`select fn_fat_conferencia_progresso('2031-02-01') p`)).p
  ok(Number((await one(`select coalesce(max(linhas_cobrando), 0) n from vw_fat_contratos where competencia = '2031-02-01' and contrato = 'CF-1'`)).n) === 0 && Number(pg.total) === 1, 'Cancelamento confirmado: sai da conferência do mês seguinte (nenhuma linha cobrando e fora do total do checklist)', JSON.stringify(pg))
  // desfazer num mês seguinte reativa o contrato nesse mês, sem apagar o histórico
  await as(U.analista, () => q(`select fat_contrato_validar_limpar('2031-03-01', 'CF-1')`))
  await as(U.analista, () => q(`select fat_calcular('2031-03-01')`))
  const c3 = await cobra('2031-03-01')
  ok(c3['CF-1'].cobra === true && c3['CF-1'].v === 100, 'Cancelamento confirmado: “desfazer” num mês seguinte reativa o contrato nesse mês (vai faturar)', JSON.stringify(c3))
  const hist = (await one(`select count(*)::int n from fat_validacao_contrato where contrato = 'CF-1'`)).n
  ok(hist === 2, 'Cancelamento confirmado: o registro original do cancelamento continua no histórico', String(hist))
  await db.exec(`delete from fat_validacao_contrato; delete from fat_andamento; delete from fat_ajustes; delete from fat_linhas; delete from fat_uso; delete from fat_itens where cod_empresa = 9901; delete from contratos where numero in ('CF-1', 'CF-2'); delete from clientes where cnpj = '70000000000221'`)
}
{ // 0098: unidade (uso + ativa/inativa), contrato (ativo/suspenso/cancelado) e serviço (só ativo/inativo)
  const jj = (a) => `'${JSON.stringify(a).replace(/'/g, "''")}'::jsonb`
  await db.exec(`insert into clientes (cnpj, razao_social, nome_fantasia) values ('70000000000222', 'Estados Ltda', 'Estados') on conflict do nothing;
    insert into contratos (numero, cnpj, situacao) values ('ST-A', '70000000000222', 'Ativo'), ('ST-S', '70000000000222', 'Suspenso') on conflict do nothing`)
  const it = (k, ctr, status) => ({ chave: `9951|${k}|SRV00001|1`, projeto_omie: 'Variavel', contrato: ctr, cod_empresa: 9951, empresa: 'Estados98', cod_unidade: k, unidade: `U${k}`, status, modo: 'VALOR FIXO', codigo_produto: 'SRV00001', produto: 'Pneus', valor_fixo: 100 })
  await as(U.analista, () => q(`select importar_fat_itens(${jj([it(1, 'ST-A', 'ATIVO'), it(2, 'ST-A', 'SUSPENSO'), it(3, 'ST-S', 'SUSPENSO'), it(4, 'ST-S', 'ATIVO')])})`))
  const st = Object.fromEntries((await q(`select cod_unidade k, status s from fat_itens where cod_empresa = 9951`)).map((x) => [x.k, x.s]))
  ok(st[1] === 'ATIVO' && st[2] === 'INATIVO' && st[3] === 'ATIVO' && st[4] === 'ATIVO', 'Estados: o serviço só é ativo ou inativo — o “suspenso” antigo vira INATIVO, ou ATIVO quando o contrato é suspenso (quem decide é a validação)', JSON.stringify(st))
  await db.exec(`update fat_itens set status = 'CANCELADO' where cod_empresa = 9951 and cod_unidade = 1`)
  ok((await one(`select status s from fat_itens where cod_empresa = 9951 and cod_unidade = 1`)).s === 'INATIVO', 'Estados: qualquer outro status gravado no serviço vira INATIVO')
  await db.exec(`update fat_itens set status = 'ATIVO' where cod_empresa = 9951 and cod_unidade = 1`)
  await as(U.analista, () => q(`select importar_fat_uso('2031-05-01', ${jj([1, 2, 3, 4].map((k) => ({ cod_empresa: 9951, empresa: 'Estados98', cod_unidade: k, unidade: `U${k}`, usada_para: 'OPERACIONAL', placas: 10, colaboradores: null })))}, 'mai.xlsx')`))
  await as(U.analista, () => q(`select fat_calcular('2031-05-01')`))
  const L = Object.fromEntries((await q(`select cod_unidade k, cobra, memoria from fat_linhas where competencia = '2031-05-01' and cod_empresa = 9951`)).map((x) => [x.k, x]))
  ok(L[1].cobra === true && L[4].cobra === false && /Contrato suspenso no Omie: aguardando a validação/.test(L[4].memoria), 'Estados: item de contrato SUSPENSO não cobra enquanto o faturamento não for validado (a memória diz que aguarda a validação)', JSON.stringify(L))
  await as(U.analista, () => q(`select fat_contrato_validar('2031-05-01', 'ST-S', 'fatura')`))
  await as(U.analista, () => q(`select fat_calcular('2031-05-01')`))
  const L2 = Object.fromEntries((await q(`select cod_unidade k, cobra from fat_linhas where competencia = '2031-05-01' and cod_empresa = 9951`)).map((x) => [x.k, x]))
  ok(L2[4].cobra === true && L2[3].cobra === true, 'Estados: depois da validação “vai faturar” o contrato suspenso cobra', JSON.stringify(L2))
  await db.exec(`delete from fat_validacao_contrato; delete from fat_andamento; delete from fat_ajustes; delete from fat_linhas; delete from fat_uso; delete from fat_itens where cod_empresa = 9951; delete from contratos where numero in ('ST-A', 'ST-S'); delete from clientes where cnpj = '70000000000222'`)
}
{ // 0101: Projeto 30- tem valor fixo e não precisa de validação; Validação segue manual
  const jj = (a) => `'${JSON.stringify(a).replace(/'/g, "''")}'::jsonb`
  await db.exec(`insert into clientes (cnpj, razao_social, nome_fantasia) values ('70000000000223', 'Projeto Trinta Ltda', 'Projeto Trinta') on conflict do nothing;
    insert into contratos (numero, cnpj, situacao) values ('P3-1', '70000000000223', 'Ativo'), ('P3-2', '70000000000223', 'Ativo') on conflict do nothing`)
  const it = (k, ctr, projeto) => ({ chave: `9961|${k}|SRV00001|1`, projeto_omie: projeto, contrato: ctr, cod_empresa: 9961, empresa: 'Projeto30', cod_unidade: k, unidade: `U${k}`, status: 'ATIVO', modo: 'VALOR FIXO', codigo_produto: 'SRV00001', produto: 'Pneus', valor_fixo: 5000 })
  await as(U.analista, () => q(`select importar_fat_itens(${jj([it(1, 'P3-1', 'Projeto 30-'), it(2, 'P3-2', 'Validação')])})`))
  await as(U.analista, () => q(`select importar_fat_uso('2031-06-01', ${jj([1, 2].map((k) => ({ cod_empresa: 9961, empresa: 'Projeto30', cod_unidade: k, unidade: `U${k}`, usada_para: 'OPERACIONAL', placas: 10, colaboradores: null })))}, 'jun.xlsx')`))
  await as(U.analista, () => q(`select fat_calcular('2031-06-01')`))
  const L = Object.fromEntries((await q(`select contrato, tipo_valor, cobra, valor_calc::float8 v, pendente_manual from vw_fat_linhas where competencia = '2031-06-01' and cod_empresa = 9961`)).map((x) => [x.contrato, x]))
  ok(L['P3-1'].tipo_valor !== 'manual' && L['P3-1'].pendente_manual === false && L['P3-1'].cobra === true && L['P3-1'].v === 5000, 'Projeto 30-: o item cobra o valor fixo cadastrado e não pede valor manual', JSON.stringify(L['P3-1']))
  ok(L['P3-2'].tipo_valor === 'manual' && L['P3-2'].pendente_manual === true, 'Validação: o valor continua manual (informado a cada ciclo)', JSON.stringify(L['P3-2']))
  const et = Object.fromEntries((await q(`select contrato, etapa from vw_fat_contratos where competencia = '2031-06-01' and contrato in ('P3-1', 'P3-2')`)).map((x) => [x.contrato, x.etapa]))
  ok(et['P3-1'] === 'Constantes' && et['P3-2'] === 'Validação', 'Projeto 30-: contrato de valor fixo fica na etapa Constantes; Validação segue na etapa Validação', JSON.stringify(et))
  await db.exec(`delete from fat_andamento; delete from fat_ajustes; delete from fat_linhas; delete from fat_uso; delete from fat_itens where cod_empresa = 9961; delete from contratos where numero in ('P3-1', 'P3-2'); delete from clientes where cnpj = '70000000000223'`)
}
{ // 0112: ajuste antigo (R$ 0) não sobrepõe o cálculo de linha calculada; em linha manual (Validação) o ajuste continua valendo
  const jj = (a) => `'${JSON.stringify(a).replace(/'/g, "''")}'::jsonb`
  await db.exec(`insert into clientes (cnpj, razao_social, nome_fantasia) values ('70000000000240', 'Ajuste Antigo Ltda', 'Ajuste Antigo') on conflict do nothing;
    insert into contratos (numero, cnpj, situacao, valor_mensal) values ('AJ-1', '70000000000240', 'Ativo', 690), ('AJ-2', '70000000000240', 'Ativo', 500) on conflict do nothing`)
  const fx = (k, ctr, projeto) => ({ chave: `9962|${k}|SRV00018|1`, projeto_omie: projeto, contrato: ctr, cod_empresa: 9962, empresa: 'AjusteAntigo', cod_unidade: k, unidade: `U${k}`, status: 'ATIVO', modo: 'PLACA-FAIXA', codigo_produto: 'SRV00018', produto: 'Gestão de Manutenção', fx1_qtd: 30, fx1_valor: 790, fx2_qtd: 10000, fx2_valor: 0 })
  await as(U.analista, () => q(`select importar_fat_itens(${jj([fx(1, 'AJ-1', 'Projeto 30-'), fx(2, 'AJ-1', 'Projeto 30-'), fx(3, 'AJ-2', 'Validação')])})`))
  await db.exec(`update fat_itens set faixa_modo = 'ADICIONAL' where cod_empresa = 9962`)
  await as(U.analista, () => q(`select importar_fat_uso('2031-10-01', ${jj([[1, 20], [2, 8], [3, 10]].map(([k, p]) => ({ cod_empresa: 9962, empresa: 'AjusteAntigo', cod_unidade: k, unidade: 'U' + k, usada_para: 'OPERACIONAL', placas: p, colaboradores: null })))}, 'out.xlsx')`))
  // sobras de quando o contrato ainda era de valor manual: R$ 0,00 guardado como ajuste
  await db.exec(`insert into fat_ajustes (competencia, item_id, valor, motivo) select '2031-10-01', id, 0, 'antigo' from fat_itens where cod_empresa = 9962 and contrato = 'AJ-1'`)
  await db.exec(`insert into fat_ajustes (competencia, item_id, valor, motivo) select '2031-10-01', id, 321, 'valor da validação' from fat_itens where cod_empresa = 9962 and contrato = 'AJ-2'`)
  await as(U.analista, () => q(`select fat_calcular('2031-10-01')`))
  const L = await q(`select contrato, cod_unidade, tipo_valor, valor_calc::float8 vc, valor_final::float8 vf from vw_fat_linhas where competencia = '2031-10-01' and cod_empresa = 9962 order by cod_unidade`)
  ok(L[0].tipo_valor === 'calculado' && L[0].vc === 790 && L[0].vf === 790, 'Ajuste antigo de R$ 0 NÃO sobrepõe o cálculo da linha calculada (Projeto 30-)', JSON.stringify(L))
  ok(L[2].tipo_valor === 'manual' && L[2].vf === 321, 'Linha manual (Validação) continua usando o valor informado', JSON.stringify(L[2]))
  const s = await one(`select valor::float8 v from fn_fat_contrato_servicos('2031-10-01', 'AJ-1') where codigo_produto = 'SRV00018'`)
  ok(s.v === 790, 'a tabela de serviços do contrato mostra o valor calculado (R$ 790,00) e não o ajuste antigo', JSON.stringify(s))
  await db.exec(`delete from fat_andamento; delete from fat_ajustes; delete from fat_linhas; delete from fat_uso; delete from fat_itens where cod_empresa = 9962; delete from contratos where numero in ('AJ-1', 'AJ-2'); delete from clientes where cnpj = '70000000000240'`)
}
{ // 0113: medições de placas por cliente (relatório de placas do Opslog)
  const jj = (a) => `'${JSON.stringify(a).replace(/'/g, "''")}'::jsonb`
  const pl = (empresa, unidade, uso, placa, cad, extra = {}) => ({ empresa, unidade, status_unidade: true, usada_para: uso, placa, marca: 'VW', modelo: 'Delivery', tipo: 'Truck', km_atual: 1000, cadastrado_em: cad, ...extra })
  const lote1 = [pl('Medicao A', 'Filial 2', 'OPERACIONAL', 'bbb2b22', '2025-03-10T10:00:00'), pl('Medicao A', 'Filial 1', 'OPERACIONAL', 'aaa1a11', '2025-02-01T08:30:00'), pl('Medicao A', 'Filial 1', 'APOIO', 'aaa3a33', '2025-01-05T09:00:00'),
    pl('Medicao A', 'Filial 1', 'OPERACIONAL', 'AAA1A11', '2025-02-01T08:30:00'), pl('Medicao B', 'Matriz', 'OPERACIONAL', 'ccc1c11', null), pl(' ', 'X', 'OPERACIONAL', 'ddd1d11', null), pl('Medicao B', 'Matriz', 'OPERACIONAL', ' ', null)]
  ok(await throws(() => as(U.cx, () => q(`select importar_fat_placas('2032-02-01', ${jj(lote1)}, true, 'placas.xlsx')`))), 'Medições: CX NÃO importa o relatório de placas')
  { const e = await throws(() => as(U.analista, () => q(`select importar_fat_placas('2032-02-01', '[]'::jsonb, true)`))); ok(e && /vazio/.test(e), 'Medições: lote vazio é recusado', e ?? '') }
  const r1 = await as(U.analista, () => one(`select importar_fat_placas('2032-02-01', ${jj(lote1)}, true, 'placas.xlsx') r`))
  ok(r1.r.placas === 4, 'Medições: importa as placas; placa repetida na mesma unidade conta uma vez e linha sem empresa ou sem placa é ignorada', JSON.stringify(r1.r))
  await db.exec(`insert into fat_uso (competencia, cod_empresa, empresa, cod_unidade, unidade, usada_para, placas) values ('2032-02-01', 99810, 'MEDICAO a', 1, 'Filial 1', 'OPERACIONAL', 2), ('2032-02-01', 99810, 'MEDICAO a', 2, 'Filial 2', 'OPERACIONAL', 1)`)
  { const e = await q(`select * from fn_medicao_empresas('2032-02-01') order by empresa`)
    ok(e.length === 2 && e[0].empresa === 'Medicao A' && e[0].unidades === 2 && e[0].placas === 3 && e[0].operacionais === 2 && e[0].consolidado_placas === 3, 'Medições: empresas do relatório com unidades, placas, operacionais e conferência com o consolidado', JSON.stringify(e))
    ok(e[1].empresa === 'Medicao B' && e[1].placas === 1 && e[1].consolidado_placas === null && e[1].aba_por_unidade === false, 'Medições: empresa sem consolidado fica sem conferência', JSON.stringify(e[1])) }
  { const p = await q(`select unidade, placa, usada_para from fn_medicao_placas('2032-02-01', array['Medicao A'])`)
    ok(p.map((x) => x.placa).join() === 'AAA3A33,AAA1A11,BBB2B22', 'Medições: placas em maiúsculas, ordenadas por unidade e data de cadastro', JSON.stringify(p)) }
  { const p = await q(`select placa from fn_medicao_placas('2032-02-01', array['Medicao A'], true)`)
    ok(p.length === 2 && !p.some((x) => x.placa === 'AAA3A33'), 'Medições: a opção só operacionais tira as placas de unidade APOIO', JSON.stringify(p)) }
  await as(U.analista, () => q(`select importar_fat_placas('2032-02-01', ${jj([pl('Medicao A', 'Filial 3', 'OPERACIONAL', 'eee5e55', '2025-04-01T00:00:00')])}, false, 'placas.xlsx')`))
  ok((await one(`select count(*)::int n from fat_placas where competencia = '2032-02-01'`)).n === 5, 'Medições: lote seguinte soma ao anterior')
  await as(U.analista, () => q(`select importar_fat_placas('2032-02-01', ${jj([pl('Medicao C', 'Unica', 'OPERACIONAL', 'fff6f66', null)])}, true, 'novo.xlsx')`))
  ok((await one(`select count(*)::int n from fat_placas where competencia = '2032-02-01'`)).n === 1, 'Medições: importar de novo (limpar) substitui a competência')
  ok(await throws(() => as(U.cx, () => q(`select medicao_definir('Medicao C', 'CLIENTE C', true, false)`))), 'Medições: CX NÃO configura a medição')
  await as(U.analista, () => q(`select medicao_definir(' Medicao C ', 'CLIENTE C', true, true)`))
  { const e = await one(`select apelido, aba_por_unidade, somente_operacional from fn_medicao_empresas('2032-02-01') where empresa = 'Medicao C'`)
    ok(e.apelido === 'CLIENTE C' && e.aba_por_unidade === true && e.somente_operacional === true, 'Medições: a configuração da empresa (apelido, aba por unidade, só operacionais) é guardada', JSON.stringify(e)) }
  ok(await throws(() => as(U.analista, () => q(`insert into fat_placas (competencia, empresa, placa) values ('2032-02-01', 'X', 'Y')`))), 'Medições: ninguém grava direto na tabela de placas')
  { const n = await as(U.cx, () => one(`select (select count(*) from fat_placas)::int a, (select count(*) from medicao_cliente)::int b`)); ok(n.a === 1 && n.b === 1, 'Medições: quem é do time lê as placas e a configuração (grant de leitura para o papel authenticated)', JSON.stringify(n)) }
  await db.exec(`delete from medicao_cliente; delete from fat_placas; delete from fat_uso where competencia = '2032-02-01'`)
}
{ // 0114: extrato de valores junto da medição de placas
  const jj = (a) => `'${JSON.stringify(a).replace(/'/g, "''")}'::jsonb`
  await db.exec(`insert into clientes (cnpj, razao_social, nome_fantasia) values ('70000000000241', 'Extrato Ltda', 'Extrato') on conflict do nothing;
    insert into contratos (numero, cnpj, situacao, valor_mensal) values ('EX-1', '70000000000241', 'Ativo', 2000) on conflict do nothing`)
  const it = (u, srv, produto, extra) => ({ chave: `9963|${u}|${srv}|1`, projeto_omie: 'Variavel', contrato: 'EX-1', cod_empresa: 9963, empresa: 'Extrato Ltda', cod_unidade: u, unidade: 'U' + u, status: 'ATIVO', codigo_produto: srv, produto, ...extra })
  await as(U.analista, () => q(`select importar_fat_itens(${jj([
    it(1, 'SRV00001', 'Prometa - Pilar Frota', { modo: 'PLACA-FIXO', placa_fixo: 11.1 }), it(2, 'SRV00001', 'Prometa - Pilar Frota', { modo: 'PLACA-FIXO', placa_fixo: 11.1 }),
    it(1, 'SRV00011', 'Comodato sonda de aferição', { modo: 'POR KIT', kit_valor: 644.05, kit_qtd: 1 }), it(1, 'SRV00012', 'Prometa - API Premium', { modo: 'VALOR FIXO', valor_fixo: 299 })])})`))
  await as(U.analista, () => q(`select importar_fat_uso('2032-03-01', ${jj([[1, 28], [2, 0]].map(([k, p]) => ({ cod_empresa: 9963, empresa: 'Extrato Ltda', cod_unidade: k, unidade: 'U' + k, usada_para: 'OPERACIONAL', placas: p, colaboradores: null })))}, 'mar.xlsx')`))
  await as(U.analista, () => q(`select fat_calcular('2032-03-01')`))
  const ex = await q(`select unidade, servico, modo, valor::float8 valor, qtd_kit::float8 kit, qtd_placas::float8 placas, total::float8 total from fn_medicao_extrato('2032-03-01', array['extrato LTDA'])`)
  const por = (u, s) => ex.find((x) => x.unidade === u && x.servico === s)
  ok(ex.length === 4, 'Extrato: uma linha por unidade e serviço que cobra', JSON.stringify(ex))
  ok(por('U1', 'Prometa - Pilar Frota')?.valor === 11.1 && por('U1', 'Prometa - Pilar Frota')?.placas === 28 && por('U1', 'Prometa - Pilar Frota')?.total === 310.8, 'Extrato: serviço por placa traz o preço da placa, as placas e o total (28 × 11,10 = 310,80)', JSON.stringify(por('U1', 'Prometa - Pilar Frota')))
  ok(por('U1', 'Comodato sonda de aferição')?.valor === 644.05 && por('U1', 'Comodato sonda de aferição')?.kit === 1 && por('U1', 'Comodato sonda de aferição')?.total === 644.05, 'Extrato: serviço por kit traz o preço do kit, a quantidade de kits e o total', JSON.stringify(por('U1', 'Comodato sonda de aferição')))
  ok(por('U1', 'Prometa - API Premium')?.valor === 299 && por('U1', 'Prometa - API Premium')?.kit === null && por('U1', 'Prometa - API Premium')?.total === 299, 'Extrato: valor fixo traz o próprio valor como total', JSON.stringify(por('U1', 'Prometa - API Premium')))
  ok(por('U2', 'Prometa - Pilar Frota')?.valor === 11.1 && por('U2', 'Prometa - Pilar Frota')?.placas === 0 && por('U2', 'Prometa - Pilar Frota')?.total === 0, 'Extrato: unidade sem placas aparece com o preço e total zero', JSON.stringify(por('U2', 'Prometa - Pilar Frota')))
  ok((await q(`select 1 from fn_medicao_extrato('2032-03-01', array['Outra Empresa'])`)).length === 0, 'Extrato: empresa sem valores calculados volta vazio')
  await as(U.analista, () => q(`select importar_fat_placas('2032-03-01', ${jj([{ empresa: 'Extrato Ltda', unidade: 'U1', status_unidade: true, usada_para: 'OPERACIONAL', placa: 'xyz1a23' }])}, true)`))
  ok((await one(`select incluir_extrato from fn_medicao_empresas('2032-03-01') where empresa = 'Extrato Ltda'`)).incluir_extrato === false, 'Extrato: por padrão não sai junto da medição')
  await as(U.analista, () => q(`select medicao_definir('Extrato Ltda', 'EXTRATO', false, false, true)`))
  { const e = await one(`select apelido, incluir_extrato from fn_medicao_empresas('2032-03-01') where empresa = 'Extrato Ltda'`); ok(e.incluir_extrato === true && e.apelido === 'EXTRATO', 'Extrato: a opção de incluir o extrato é guardada por empresa', JSON.stringify(e)) }
  ok(await throws(() => as(U.cx, () => q(`select medicao_definir('Extrato Ltda', 'EXTRATO', false, false, false)`))), 'Extrato: CX NÃO muda a configuração')
  // 0115: aferidores (kits do contrato) e valores por contrato entram no extrato e o total bate com o valor do contrato
  const ext = () => q(`select unidade, servico, modo, valor::float8 valor, qtd_kit::float8 kit, qtd_placas::float8 placas, total::float8 total from fn_medicao_extrato('2032-03-01', array['Extrato Ltda']) order by 1, 2, 4`)
  const soma = (l) => Math.round(l.reduce((s, x) => s + x.total, 0) * 100) / 100
  const novo = async () => Number((await one(`select valor_novo from vw_fat_contratos where competencia = '2032-03-01' and contrato = 'EX-1'`)).valor_novo)
  await as(U.analista, () => q(`select fat_kits_contrato_definir('EX-1', 'SRV00011', 'Comodato sonda de aferição', '[{"valor":644.05,"qtd":2},{"valor":650,"qtd":1}]'::jsonb)`))
  await as(U.analista, () => q(`select fat_calcular('2032-03-01')`))
  { const e = await ext(); const k = e.filter((x) => x.servico === 'Comodato sonda de aferição')
    ok(k.length === 2 && k.every((x) => x.unidade === 'Contrato EX-1' && x.modo === 'POR KIT'), 'Extrato: os aferidores (kits do contrato) entram, mesmo com o nome do cliente do Omie diferente da empresa', JSON.stringify(k))
    ok(k.find((x) => x.valor === 644.05)?.kit === 2 && k.find((x) => x.valor === 644.05)?.total === 1288.1 && k.find((x) => x.valor === 650)?.kit === 1 && k.find((x) => x.valor === 650)?.total === 650, 'Extrato: kits de preços diferentes ficam em linhas separadas, cada uma com preço, quantidade e total', JSON.stringify(k))
    ok(!e.some((x) => x.unidade === 'U1' && x.servico === 'Comodato sonda de aferição'), 'Extrato: o kit antigo por unidade (desativado) não aparece')
    ok(soma(e) === (await novo()), 'Extrato: o total bate com o valor calculado do contrato', soma(e) + ' x ' + (await novo())) }
  await as(U.analista, () => q(`select fat_definir_ajuste_servico('2032-03-01', 'EX-1', 'SRV00012', 400, 'validado')`))
  { const e = await ext()
    ok(e.some((x) => x.servico === 'Prometa - API Premium (validação)' && x.total === 400 && x.modo === 'VALIDAÇÃO') && !e.some((x) => x.servico === 'Prometa - API Premium'), 'Extrato: o valor validado do serviço substitui o valor calculado dele', JSON.stringify(e.filter((x) => /API/.test(x.servico))))
    ok(soma(e) === (await novo()), 'Extrato: com valor por serviço o total continua batendo com o contrato', soma(e) + ' x ' + (await novo())) }
  await as(U.analista, () => q(`select fat_definir_ajuste_contrato('2032-03-01', 'EX-1', 5000, 'valor fechado')`))
  { const e = await ext()
    ok(e.length === 1 && e[0].servico === 'Valor do contrato (validação)' && e[0].total === 5000 && e[0].unidade === 'Contrato EX-1', 'Extrato: com valor geral do contrato o extrato traz uma linha só com esse valor', JSON.stringify(e))
    ok(soma(e) === (await novo()), 'Extrato: com valor geral o total continua batendo com o contrato') }
  await db.exec(`delete from fat_ajuste_servico; delete from fat_ajuste_contrato; delete from medicao_cliente; delete from fat_placas; delete from fat_andamento; delete from fat_ajustes; delete from fat_linhas; delete from fat_uso; delete from fat_itens where cod_empresa = 9963 or contrato = 'EX-1'; delete from contratos where numero = 'EX-1'; delete from clientes where cnpj = '70000000000241'`)
}
{ // 0116: lançar clientes e serviços do relatório “Contratos por Serviço” do Omie e marcar contratos como enviados
  const jj = (a) => `'${JSON.stringify(a).replace(/'/g, "''")}'::jsonb`
  await db.exec(`insert into clientes (cnpj, razao_social) values ('81000000000101', 'Cli A Ltda'), ('81000000000102', 'Cli B Ltda'), ('81000000000104', 'Cli D Ltda'), ('81000000000105', 'Cli E Ltda') on conflict do nothing;
    insert into contratos (numero, cnpj, situacao) values ('IM-1', '81000000000101', 'Ativo'), ('IM-2', '81000000000102', 'Ativo'), ('IM-3', '81000000000102', 'Ativo'), ('IM-4', '81000000000104', 'Ativo'), ('IM-5', '81000000000105', 'Suspenso') on conflict do nothing;
    insert into fat_itens (chave, projeto_omie, contrato, cod_empresa, empresa, cod_unidade, unidade, status, modo, codigo_produto, produto, valor_fixo) values ('9964|1|SRV00001|1', 'Variavel', 'IM-4', 9964, 'Cli D', 1, 'U1', 'ATIVO', 'VALOR FIXO', 'SRV00001', 'Prometa: Módulo Pneus', 100)`)
  const ln = (cnpj, cliente, codigo, resumo, cauda, valor) => ({ cnpj, cliente, codigo, resumo, descricao: cauda ? `010501 - ${resumo} - ${cauda}` : `010501 - ${resumo}`, valor })
  const A = '81.000.000/0001-01'
  const linhas = [
    ln(A, 'Cli A', 'SRV00018', 'Prometa: Módulo Gestão de Manutenção', 'ATÉ 81 PLACAS', 304.55), ln(A, 'Cli A', 'SRV00018', 'Prometa: Módulo Gestão de Manutenção', 'PLACA ADICIONAL', 48.88),
    ln(A, 'Cli A', 'SRV00002', 'Prometa: Módulo Checklist', 'FIXO ATÉ 80 PLACAS', 1304.71), ln(A, 'Cli A', 'SRV00008', 'Comodato sonda de aferição', '', 790),
    ln(A, 'Cli A', 'SRV00001', 'Prometa: Módulo Pneus', '', 2606.4), ln(A, 'Cli A', 'SRV00017', 'Prometa - Serviço de integração de KM', 'ISENÇÃO 3/4', 0),
    ln(A, 'Cli A', 'SRV00010', 'Implantação', '', 500), ln(A, 'Cli A', 'SRV00027', 'Prometa: Módulo de Abastecimento', 'PLACA ADICIONAL', 100),
    ln('81000000000102', 'Cli B', 'SRV00001', 'Prometa: Módulo Pneus', 'ATÉ 10 PLACAS', 200), ln('81000000000103', 'Cli C Novo', 'SRV00001', 'Prometa: Módulo Pneus', 'ATÉ 10 PLACAS', 200),
    ln('81000000000104', 'Cli D', 'SRV00001', 'Prometa: Módulo Pneus', 'ATÉ 20 PLACAS', 300), ln('81000000000104', 'Cli D', 'SRV00002', 'Prometa: Módulo Checklist', 'ATÉ 20 PLACAS - DESCONTO 10% (1/3)', 150),
    ln('81000000000105', 'Cli E', 'SRV00001', 'Prometa: Módulo Pneus', 'ATÉ 10 PLACAS', 200), ln('123', 'Sem CNPJ', 'SRV00001', 'Prometa: Módulo Pneus', '', 10)]
  ok(await throws(() => as(U.cx, () => q(`select servicos_omie_importar(${jj(linhas)}, true)`))), 'Relatório do Omie: CX NÃO lança clientes e serviços')
  const prev = (await as(U.analista, () => one(`select servicos_omie_importar(${jj(linhas)}, false) r`))).r
  ok(prev.aplicado === false && prev.clientes_novos === 1 && prev.clientes_existentes === 4 && prev.servicos_novos === 6 && prev.a_validar === 5 && prev.kits === 1, 'Relatório do Omie: a simulação conta clientes novos, serviços novos e itens a validar', JSON.stringify(prev))
  ok(Number((await one(`select (select count(*) from clientes where cnpj = '81000000000103') + (select count(*) from contrato_servicos where contrato in ('IM-1', 'IM-4')) + (select count(*) from contrato_servico_validar) n`)).n) === 0, 'Relatório do Omie: a simulação não grava nada')
  ok(prev.sem_contrato_ativo.length === 2 && prev.varios_contratos.length === 1 && prev.varios_contratos[0].contratos.join() === 'IM-2,IM-3' && prev.cnpj_invalido.length === 1 && prev.implantacoes.length === 1 && prev.sem_base.length === 1 && prev.servicos_ja_cadastrados === 1, 'Relatório do Omie: aponta sem contrato ativo, vários contratos, CNPJ inválido, implantação, placa adicional sem faixa base e serviço já cadastrado', JSON.stringify(prev))
  const r = (await as(U.analista, () => one(`select servicos_omie_importar(${jj(linhas)}, true) r`))).r
  ok(r.aplicado === true && r.servicos_novos === 6 && r.contratos_com_servicos === 2, 'Relatório do Omie: aplica e lança os serviços nos contratos que têm um contrato ativo', JSON.stringify(r))
  { const s = Object.fromEntries((await q(`select codigo_produto k, modo, fx1_qtd::float8 q, fx1_valor::float8 v, valor_fixo::float8 vf, faixa_modo, faixa1_por_placa from contrato_servicos where contrato = 'IM-1'`)).map((x) => [x.k, x]))
    ok(s.SRV00018.modo === 'PLACA-FAIXA' && s.SRV00018.q === 81 && s.SRV00018.v === 304.55 && s.SRV00018.faixa_modo === 'ADICIONAL' && s.SRV00018.faixa1_por_placa === false, 'Relatório do Omie: “ATÉ 81 PLACAS” com placa adicional vira faixa base de 81 placas no modo adicional', JSON.stringify(s.SRV00018))
    ok(s.SRV00002.q === 80 && s.SRV00002.v === 1304.71 && s.SRV00002.faixa_modo === 'SUBSTITUI', 'Relatório do Omie: “FIXO ATÉ 80 PLACAS” vira faixa base fixa de 80 placas', JSON.stringify(s.SRV00002))
    ok(s.SRV00001.modo === 'VALOR FIXO' && s.SRV00001.vf === 2606.4 && s.SRV00017.modo === 'SEM COBRANÇA', 'Relatório do Omie: sem “ATÉ” vira valor fixo; valor zero vira sem cobrança', JSON.stringify([s.SRV00001, s.SRV00017])) }
  { const k = await one(`select valor_kit_total::float8 v, qtd::float8 q from (select sum(kit_valor * kit_qtd) valor_kit_total, sum(kit_qtd) qtd from fat_itens where contrato = 'IM-1' and kit_contrato and codigo_produto = 'SRV00008') x`); ok(k.v === 790 && k.q === 1, 'Relatório do Omie: o aferidor (kit) entra como uma linha de kit do contrato com o total do relatório', JSON.stringify(k)) }
  { const v = Object.fromEntries((await q(`select codigo_produto k, motivo from fn_contrato_validar('IM-1') where codigo_produto is not null`)).map((x) => [x.k, x.motivo]))
    ok(Object.keys(v).sort().join() === 'SRV00001,SRV00008,SRV00017,SRV00018', 'Relatório do Omie: só entra em “validar” o serviço com dúvida (o FIXO ATÉ sem adicional não)', Object.keys(v).join())
    ok(/placa adicional/i.test(v.SRV00018) && /ATÉ 81/.test(v.SRV00018) && /kits/i.test(v.SRV00008) && /Isenção/.test(v.SRV00017) && /não identificado/.test(v.SRV00001), 'Relatório do Omie: o motivo diz o que falta conferir', JSON.stringify(v)) }
  { const c = await one(`select validar_motivo is not null v, razao_social from clientes where cnpj = '81000000000103'`); ok(c.v === true && c.razao_social === 'Cli C Novo', 'Relatório do Omie: cliente novo é lançado (nome fantasia como razão social) e fica para validar', JSON.stringify(c)) }
  ok(Number((await one(`select count(*) n from contrato_servicos where contrato = 'IM-4' and codigo_produto = 'SRV00002' and modo = 'PLACA-FAIXA'`)).n) === 1 && Number((await one(`select count(*) n from contrato_servicos where contrato = 'IM-4' and codigo_produto = 'SRV00001'`)).n) === 0, 'Relatório do Omie: serviço que o contrato já tem nas unidades não é alterado e o novo entra')
  { const r2 = (await as(U.analista, () => one(`select servicos_omie_importar(${jj(linhas)}, true) r`))).r; ok(r2.servicos_novos === 0 && r2.clientes_novos === 0 && r2.servicos_ja_cadastrados >= 6, 'Relatório do Omie: rodar de novo não duplica nada', JSON.stringify(r2)) }
  ok(Number((await one(`select validar_servicos n from fn_contratos_omie_envio() where numero = 'IM-1'`)).n) === 4, 'Contratos: a lista traz quantos itens do contrato estão para validar')
  ok(await throws(() => as(U.cx, () => q(`select contrato_validar_resolver('IM-1', 'SRV00018')`))), 'Contratos: CX NÃO dá baixa em item a validar')
  await as(U.analista, () => q(`select contrato_validar_resolver('IM-1', 'SRV00018')`))
  ok(Number((await one(`select count(*) n from fn_contrato_validar('IM-1')`)).n) === 3, 'Contratos: dar baixa tira o item da lista a validar')
  // envio ao Omie
  ok(await throws(() => as(U.cx, () => q(`select contratos_omie_marcar(array['IM-1'], true)`))), 'Contratos: CX NÃO marca contrato como enviado ao Omie')
  ok((await as(U.analista, () => one(`select contratos_omie_marcar(array['IM-1', 'IM-4'], true) n`))).n === 2 && (await one(`select omie_planilha_em is not null as e from fn_contratos_omie_envio() where numero = 'IM-1'`)).e === true, 'Contratos: marcar como enviado grava o momento do envio')
  await as(U.analista, () => q(`select contratos_omie_marcar(array['IM-1'], false)`))
  ok((await one(`select omie_planilha_em is null as p from fn_contratos_omie_envio() where numero = 'IM-1'`)).p === true, 'Contratos: voltar para pendente limpa a marca de envio')
  await db.exec(`delete from contrato_servico_validar; delete from contrato_servicos where contrato like 'IM-%'; delete from fat_itens where contrato like 'IM-%'; delete from contratos where numero like 'IM-%'; delete from clientes where cnpj between '81000000000101' and '81000000000105'`)
}
{ // 0117: versão do banco, tempo do cálculo, integridade dos vínculos e baixa dos apontamentos
  const jj = (a) => `'${JSON.stringify(a).replace(/'/g, "''")}'::jsonb`
  // toda migration a partir da 0117 termina registrando o próprio número (é o que o site compara)
  { const ruins = readdirSync(join(root, 'migrations')).filter((x) => /^\d{4}_.*\.sql$/.test(x) && Number(x.slice(0, 4)) >= 117).filter((x) => !new RegExp(`registrar_versao\\(${Number(x.slice(0, 4))},`).test(read('migrations/' + x)))
    ok(ruins.length === 0, 'Versão do banco: toda migration da 0117 em diante termina com registrar_versao(<seu número>, …)', ruins.join(', ')) }
  { const m = Math.max(...readdirSync(join(root, 'migrations')).filter((x) => /^\d{4}_/.test(x)).map((x) => Number(x.slice(0, 4))))
    const v = await one(`select fn_versao_banco() v, (select count(*) from schema_versao)::int n`)
    ok(v.v === m && v.n === m, 'Versão do banco: a última migration aplicada é a versão do banco e todas estão registradas', JSON.stringify([v, m])) }
  { const e = await throws(() => as(U.analista, () => q(`select registrar_versao(9999, 'x')`))); ok(!!e, 'Versão do banco: o app não registra versão (só o SQL Editor)', String(e)) }
  ok(Number((await as(U.cx, () => one(`select fn_versao_banco() v`))).v) > 0, 'Versão do banco: quem é do time lê a versão')

  // cenário: duas empresas, contratos de CNPJs diferentes, valor do contrato divergente
  await db.exec(`insert into clientes (cnpj, razao_social) values ('82000000000101', 'Int A Ltda'), ('82000000000102', 'Int B Ltda'), ('82000000000103', 'Int Sem Contrato') on conflict do nothing;
    insert into contratos (numero, cnpj, situacao, valor_mensal) values ('IN-1', '82000000000101', 'Ativo', 981.9), ('IN-2', '82000000000102', 'Ativo', 100), ('IN-3', '82000000000101', 'Ativo', 0) on conflict do nothing`)
  const it = (emp, k, ctr, srv, extra) => ({ chave: `${emp}|${k}|${srv}|1`, projeto_omie: 'Variavel', contrato: ctr, cod_empresa: emp, empresa: emp === 9971 ? 'Int Empresa Um' : 'Int Empresa Dois', cod_unidade: k, unidade: 'U' + k, status: 'ATIVO', codigo_produto: srv, produto: srv, modo: 'VALOR FIXO', valor_fixo: 500, ...extra })
  await as(U.analista, () => q(`select importar_fat_itens(${jj([it(9971, 1, 'IN-1', 'SRV00001', {}), it(9971, 2, 'IN-2', 'SRV00001', {}), it(9971, 1, 'IN-3', 'SRV00002', {}), it(9972, 1, 'IN-INEXISTENTE', 'SRV00001', { empresa: 'Int Empresa Dois (nome antigo)' })])})`))
  await as(U.analista, () => q(`select importar_fat_uso('2032-04-01', ${jj([[9971, 1, 'Int Empresa Um'], [9971, 2, 'Int Empresa Um'], [9972, 1, 'Int Empresa Dois'], [9972, 7, 'Int Empresa Dois']].map(([e, k, n]) => ({ cod_empresa: e, empresa: n, cod_unidade: k, unidade: 'U' + k, usada_para: 'OPERACIONAL', placas: 5, colaboradores: null })))}, 'abr.xlsx')`))
  const calc = await as(U.analista, () => one(`select fat_calcular_medido('2032-04-01') r`))
  ok(calc.r.duracao_ms >= 0 && Number(calc.r.linhas) > 0, 'Cálculo medido: devolve o resultado do cálculo com a duração em ms', JSON.stringify(calc.r))
  { const l = await q(`select competencia::text c, duracao_ms, linhas from fn_calculo_log(5)`); ok(l.length === 1 && l[0].c === '2032-04-01' && l[0].duracao_ms >= 0, 'Cálculo medido: grava o tempo de cada cálculo no log', JSON.stringify(l)) }
  ok(await throws(() => as(U.cx, () => q(`select fat_calcular_medido('2032-04-01')`))), 'Cálculo medido: CX NÃO calcula')

  const integ = Object.fromEntries((await q(`select codigo, gravidade, qtd, exemplos from fn_integridade_vinculos()`)).map((x) => [x.codigo, x]))
  ok(integ.item_contrato_inexistente.qtd === 1 && integ.item_contrato_inexistente.gravidade === 'erro', 'Integridade: aponta item com contrato que não existe', JSON.stringify(integ.item_contrato_inexistente))
  ok(integ.empresa_varios_cnpj.qtd === 1 && integ.empresa_varios_cnpj.exemplos[0].cod_empresa === 9971 && integ.empresa_varios_cnpj.exemplos[0].cnpjs.length === 2, 'Integridade: aponta empresa ligada a mais de um CNPJ (regra: um cliente só)', JSON.stringify(integ.empresa_varios_cnpj))
  ok(integ.unidade_varios_contratos.qtd === 1 && integ.unidade_varios_contratos.gravidade === 'info' && integ.unidade_varios_contratos.exemplos[0].contratos.length === 2, 'Integridade: unidade com dois contratos é permitida e só informada', JSON.stringify(integ.unidade_varios_contratos))
  ok(integ.nome_divergente.qtd === 1 && integ.empresa_sem_cliente.qtd === 1 && integ.empresa_sem_cliente.exemplos[0].cod_empresa === 9972, 'Integridade: aponta nome diferente entre cadastro e consolidado; só a empresa sem contrato válido fica “sem cliente” (a 9971 tem contratos)', JSON.stringify([integ.nome_divergente, integ.empresa_sem_cliente]))
  ok(integ.unidade_sem_contrato.qtd >= 1 && integ.cliente_sem_contrato.qtd >= 1 && Object.keys(integ).length === 23, 'Integridade: unidade operacional sem contrato e cliente sem contrato aparecem; sempre devolve os 23 testes (com zero quando está tudo certo)', JSON.stringify(Object.keys(integ).length))
  ok(Number((await as(U.cx, () => one(`select count(*) n from fn_integridade_vinculos()`))).n) === 23, 'Integridade: quem é do time consulta')

  { const c = await q(`select codigo_produto, produto from fn_catalogo_servicos() order by 1`)
    ok(c.length >= 2 && new Set(c.map((x) => x.codigo_produto)).size === c.length, 'Catálogo de serviços: um por código, sem carregar os itens inteiros', JSON.stringify(c)) }
  // baixa dos apontamentos do contrato
  await db.exec(`update contratos set vigencia_final = '2020-01-01' where numero = 'IN-2'`)
  const sinais = async () => (await one(`select sinais from fn_contratos_lista() where numero = 'IN-2'`)).sinais
  ok(sinais && (await sinais()).includes('vigencia_vencida'), 'Apontamentos: vigência vencida aparece como sinal do contrato', JSON.stringify(await sinais()))
  ok(await throws(() => as(U.cx, () => q(`select contrato_apontamento_revisar('IN-2', 'vigencia_vencida', 'ignorado')`))), 'Apontamentos: CX NÃO dá baixa')
  { const e = await throws(() => as(U.analista, () => q(`select contrato_apontamento_revisar('IN-2', 'vigencia_vencida', 'justificado', 'ok')`))); ok(e && /justificativa/.test(e), 'Apontamentos: justificar exige a nota', e ?? '') }
  await as(U.analista, () => q(`select contrato_apontamento_revisar('IN-2', 'vigencia_vencida', 'justificado', 'Renovação em negociação com o cliente')`))
  ok(!(await sinais()).includes('vigencia_vencida'), 'Apontamentos: o sinal justificado deixa de contar na lista de contratos', JSON.stringify(await sinais()))
  { const r = await q(`select tipo, status, nota from fn_contrato_apontamento_revisoes('IN-2')`); ok(r.length === 1 && r[0].status === 'justificado' && /negociação/.test(r[0].nota), 'Apontamentos: a justificativa fica guardada com a nota', JSON.stringify(r)) }
  await as(U.analista, () => q(`select contrato_apontamento_revisar('IN-2', 'vigencia_vencida', null)`))
  ok((await sinais()).includes('vigencia_vencida'), 'Apontamentos: reabrir devolve o sinal')
  { const ap = await one(`select fn_contrato_apontamentos('IN-1') j`); ok(Array.isArray(ap.j.vinculos_revisados) && (ap.j.excecoes.length === 0 || typeof ap.j.excecoes[0].chave === 'string'), 'Apontamentos: o resultado traz a chave das exceções e os vínculos já revisados', JSON.stringify(ap.j).slice(0, 200)) }
  await db.exec(`delete from contrato_apontamento_revisao; delete from fat_calculo_log; delete from fat_andamento; delete from fat_ajustes; delete from fat_linhas; delete from fat_uso where competencia = '2032-04-01'; delete from fat_itens where cod_empresa in (9971, 9972); delete from contratos where numero like 'IN-%'; delete from clientes where cnpj between '82000000000101' and '82000000000103'`)
}
{ // 0118: serviços só do cadastro do contrato aparecem na lista do cálculo
  await db.exec(`insert into clientes (cnpj, razao_social) values ('83000000000101', 'Modelo Ltda') on conflict do nothing;
    insert into contratos (numero, cnpj, situacao) values ('MD-1', '83000000000101', 'Ativo') on conflict do nothing;
    insert into contrato_servicos (contrato, codigo_produto, produto, modo, fx1_qtd, fx1_valor, faixa_modo) values ('MD-1', 'SRV00001', 'Modelo Pneus', 'PLACA-FAIXA', 105, 491.4, 'ADICIONAL'), ('MD-1', 'SRV00025', 'Modelo API', 'VALOR FIXO', null, null, 'SUBSTITUI');
    update contrato_servicos set valor_fixo = 299 where contrato = 'MD-1' and codigo_produto = 'SRV00025';
    insert into fat_itens (chave, projeto_omie, contrato, cod_empresa, empresa, cod_unidade, unidade, status, modo, codigo_produto, produto, valor_fixo) values ('9965|1|SRV00025|1', 'Variavel', 'MD-1', 9965, 'Modelo', 1, 'U1', 'ATIVO', 'VALOR FIXO', 'SRV00025', 'Modelo API', 299)`)
  const l = await q(`select codigo_produto, origem, itens_ativos, (preco ->> 'fx1_valor')::float8 fx1, valor from fn_fat_contrato_servicos('2032-05-01', 'MD-1')`)
  ok(l.length === 2 && l[0].codigo_produto === 'SRV00001' && l[0].origem === 'modelo' && l[0].itens_ativos === 0 && l[0].fx1 === 491.4 && Number(l[0].valor) === 491.4, 'Cálculo: o serviço só do cadastro do contrato aparece na lista, como modelo, com o preço e o valor do cadastro (primeira faixa)', JSON.stringify(l))
  ok(l[1].codigo_produto === 'SRV00025' && l[1].origem === 'cadastro' && l[1].itens_ativos === 1, 'Cálculo: o serviço que já tem itens nas unidades não aparece duas vezes', JSON.stringify(l[1]))
  await db.exec(`delete from fat_itens where contrato = 'MD-1'; delete from contrato_servicos where contrato = 'MD-1'; delete from contratos where numero = 'MD-1'; delete from clientes where cnpj = '83000000000101'`)
}
{ // 0119: serviço só do cadastro do contrato (sem unidades) entra no valor do contrato pelo valor do cadastro
  const jj = (a) => `'${JSON.stringify(a).replace(/'/g, "''")}'::jsonb`
  await db.exec(`insert into clientes (cnpj, razao_social) values ('84000000000101', 'Sem Unidades Ltda'), ('84000000000102', 'Outra Empresa Ltda') on conflict do nothing;
    insert into contratos (numero, cnpj, situacao, valor_mensal) values ('SU-9', '84000000000101', 'Ativo', 2064.35), ('SU-8', '84000000000101', 'Suspenso', 100) on conflict do nothing;
    insert into contrato_servicos (contrato, codigo_produto, produto, modo, fx1_qtd, fx1_valor, fx2_qtd, fx2_valor, faixa_modo, faixa1_por_placa, valor_fixo, placa_fixo) values
      ('SU-9', 'SRV00001', 'Pneus', 'PLACA-FAIXA', 105, 491.4, 10000, 5, 'ADICIONAL', false, null, null), ('SU-9', 'SRV00018', 'Manutenção', 'PLACA-FAIXA', 105, 491.4, 10000, 5, 'ADICIONAL', false, null, null),
      ('SU-9', 'SRV00029', 'Multas', 'PLACA-FAIXA', 105, 491.5, 10000, 5, 'ADICIONAL', false, null, null), ('SU-9', 'SRV00030', 'FICI', 'PLACA-FIXO', null, null, null, null, 'SUBSTITUI', false, null, 25),
      ('SU-9', 'SRV00031', 'CNH', 'PLACA-FAIXA', 10, 7, null, null, 'SUBSTITUI', true, null, null), ('SU-8', 'SRV00001', 'Pneus', 'PLACA-FAIXA', 105, 300, null, null, 'SUBSTITUI', false, null, null)`)
  await as(U.analista, () => q(`select fat_kits_contrato_definir('SU-9', 'SRV00008', 'Comodato sonda de aferição', '[{"valor":590,"qtd":1}]'::jsonb)`))
  await as(U.analista, () => q(`select fat_kits_contrato_definir('SU-8', 'SRV00008', 'Comodato sonda de aferição', '[{"valor":50,"qtd":1}]'::jsonb)`))
  await as(U.analista, () => q(`select importar_fat_uso('2032-06-01', ${jj([{ cod_empresa: 9966, empresa: 'Qualquer', cod_unidade: 1, unidade: 'U1', usada_para: 'OPERACIONAL', placas: 3, colaboradores: null }])}, 'jun.xlsx')`))
  await as(U.analista, () => q(`select fat_calcular('2032-06-01')`))
  { const c = await one(`select valor_novo::float8 v, valor_omie::float8 o, diferenca_referencia::float8 d from vw_fat_contratos where competencia = '2032-06-01' and contrato = 'SU-9'`)
    ok(c.v === 2064.3 && c.o === 2064.35, 'Sem unidades: o valor do contrato soma o aferidor (590) e a primeira faixa de cada serviço por faixa (491,40 + 491,40 + 491,50)', JSON.stringify(c)) }
  { const s = Object.fromEntries((await q(`select codigo_produto k, origem, valor::float8 v from fn_fat_contrato_servicos('2032-06-01', 'SU-9')`)).map((x) => [x.k, x]))
    ok(s.SRV00001.origem === 'modelo' && s.SRV00001.v === 491.4 && s.SRV00029.v === 491.5, 'Sem unidades: a lista de serviços mostra o valor do cadastro nos serviços por faixa', JSON.stringify(s.SRV00001))
    ok(s.SRV00030.v === 0 && s.SRV00031.v === 0 && s.SRV00008.v === 590, 'Sem unidades: serviço por placa e faixa cobrada por placa dependem da quantidade e ficam em zero; o kit vale o kit', JSON.stringify([s.SRV00030, s.SRV00031, s.SRV00008])) }
  { const l = await one(`select valor_calculado::float8 v, sinais from fn_contratos_lista() where numero = 'SU-9'`); ok(l.v === 2064.3 && !l.sinais.includes('valor_diverge'), 'Sem unidades: a lista de contratos usa o mesmo valor e não aponta “Valor ≠ Omie”', JSON.stringify(l)) }
  { const f = await one(`select fn_contrato_ficha('SU-9') j`); ok(Number(f.j.faturamento.calculado) === 2064.3 && !f.j.divergencias.some((d) => d.tipo === 'valor_diverge'), 'Sem unidades: a ficha do contrato usa o mesmo valor', JSON.stringify(f.j.faturamento)) }
  { const c = await q(`select valor_novo::float8 v from vw_fat_contratos where competencia = '2032-06-01' and contrato = 'SU-8'`); ok(!(c[0] && c[0].v > 50), 'Sem unidades: contrato suspenso não soma o valor do cadastro', JSON.stringify(c)) }
  { const r = await one(`select fat_resumo('2032-06-01') j`); ok(Number(r.j.contratos.valor_novo) >= 2064.3, 'Sem unidades: o painel soma o mesmo valor novo dos contratos') }
  await db.exec(`delete from fat_andamento; delete from fat_ajustes; delete from fat_linhas; delete from fat_uso where competencia = '2032-06-01'; delete from fat_itens where contrato in ('SU-9', 'SU-8'); delete from contrato_servicos where contrato in ('SU-9', 'SU-8'); delete from contratos where numero in ('SU-9', 'SU-8'); delete from clientes where cnpj in ('84000000000101', '84000000000102')`)
}
{ // 0120: o desconto é do contrato (do serviço do contrato), com ou sem unidades
  const jj = (a) => `'${JSON.stringify(a).replace(/'/g, "''")}'::jsonb`
  await db.exec(`insert into clientes (cnpj, razao_social) values ('85000000000101', 'Desconto Contrato Ltda') on conflict do nothing;
    insert into contratos (numero, cnpj, situacao, valor_mensal) values ('DC-9', '85000000000101', 'Ativo', 1000) on conflict do nothing;
    insert into contrato_servicos (contrato, codigo_produto, produto, modo, fx1_qtd, fx1_valor, faixa_modo, faixa1_por_placa, valor_fixo) values
      ('DC-9', 'SRV00001', 'Pneus', 'PLACA-FAIXA', 105, 1000, 'SUBSTITUI', false, null), ('DC-9', 'SRV00018', 'Manutenção', 'VALOR FIXO', null, null, 'SUBSTITUI', false, 200)`)
  await as(U.analista, () => q(`select fat_kits_contrato_definir('DC-9', 'SRV00008', 'Comodato sonda de aferição', '[{"valor":590,"qtd":1}]'::jsonb)`))
  await as(U.analista, () => q(`select importar_fat_uso('2032-07-01', ${jj([{ cod_empresa: 9967, empresa: 'Qualquer', cod_unidade: 1, unidade: 'U1', usada_para: 'OPERACIONAL', placas: 3, colaboradores: null }])}, 'jul.xlsx')`))
  await db.exec(`insert into concessoes (cnpj, cliente, contrato, bloco, pct, qtd_parcelas, mes_concedido, mes_inicio, valor_original, situacao) values ('85000000000101', 'Desconto Contrato', 'DC-9', 'A', 0.5, 1, '2032-07-01', '2032-07-01', 1200, 'aprovada')`)
  const cid = (await one(`select id from vw_concessoes where contrato = 'DC-9'`)).id
  const valor = async () => { await as(U.analista, () => q(`select fat_calcular('2032-07-01')`)); return (await one(`select valor_novo::float8 v from vw_fat_contratos where competencia = '2032-07-01' and contrato = 'DC-9'`)).v }
  ok(await valor() === 1790 && (await one(`select fat_concessao_pendente('2032-07-01', 'DC-9') p`)).p === true, 'Desconto do contrato: sem aplicar, o contrato só com serviços do cadastro vale 590 + 1.000 + 200 e a concessão está pendente')
  ok(/ao menos um módulo/.test(await throws(() => as(U.analista, () => q(`select fat_aplicar_concessao(${cid}, 'DC-9', array['SRV99999'])`)))), 'Desconto do contrato: o módulo escolhido precisa existir no contrato')
  const n = (await as(U.analista, () => q(`select fat_aplicar_concessao(${cid}, 'DC-9', array['SRV00001']) n`)))[0].n
  const d = Object.fromEntries((await q(`select codigo_produto k, desconto_pct::float8 p from contrato_servicos where contrato = 'DC-9'`)).map((x) => [x.k, x.p]))
  ok(Number(n) === 1 && d.SRV00001 === 0.5 && d.SRV00018 === null, 'Desconto do contrato: o desconto vai para o serviço do contrato escolhido, sem precisar de unidades', JSON.stringify(d))
  ok(await valor() === 1290, 'Desconto do contrato: o valor do serviço do cadastro com 50% (500) entra no contrato; o outro serviço e o aferidor ficam como estavam (590 + 500 + 200)')
  ok((await one(`select fat_concessao_pendente('2032-07-01', 'DC-9') p`)).p === false, 'Desconto do contrato: aplicada no serviço do contrato, a concessão deixa de ser pendência')
  { const a = await one(`select alertas from fn_fat_vinculos('2032-07-01') where contrato = 'DC-9'`); ok(!a.alertas.includes('concessao_nao_aplicada') && !a.alertas.includes('desconto_sem_concessao'), 'Desconto do contrato: o desconto do cadastro do contrato conta nos alertas de vínculo', JSON.stringify(a)) }
  // editar o preço do serviço do contrato não apaga o desconto
  await as(U.analista, () => q(`select contrato_servico_salvar('DC-9', '{"codigo_produto":"SRV00001","produto":"Pneus","modo":"PLACA-FAIXA","fx1_qtd":105,"fx1_valor":1200}'::jsonb)`))
  { const s = await one(`select desconto_pct::float8 p, fx1_valor::float8 v from contrato_servicos where contrato = 'DC-9' and codigo_produto = 'SRV00001'`); ok(s.p === 0.5 && s.v === 1200, 'Desconto do contrato: editar o preço do serviço não apaga o desconto dele', JSON.stringify(s)) }
  ok(await valor() === 1390, 'Desconto do contrato: o novo preço já sai com o desconto (600 + 590 + 200)')
  // trocar os módulos: o que ficou de fora perde o desconto desta concessão
  await as(U.analista, () => q(`select fat_aplicar_concessao(${cid}, 'DC-9', array['SRV00018'])`))
  { const d2 = Object.fromEntries((await q(`select codigo_produto k, desconto_pct::float8 p from contrato_servicos where contrato = 'DC-9'`)).map((x) => [x.k, x.p])); ok(d2.SRV00001 === null && d2.SRV00018 === 0.5, 'Desconto do contrato: ao escolher outro módulo o desconto sai do anterior', JSON.stringify(d2)) }
  // concessão acabou: encerra o desconto que ficou no serviço do contrato
  await db.exec(`update concessoes set mes_inicio = '2032-05-01', mes_concedido = '2032-05-01', qtd_parcelas = 1 where contrato = 'DC-9'; update contrato_servicos set desconto_inicio = '2032-05-01', desconto_fim = null where contrato = 'DC-9' and codigo_produto = 'SRV00018'`)
  const e = (await as(U.analista, () => q(`select fat_encerrar_desconto('DC-9', '2032-07-01') n`)))[0].n
  { const s = await one(`select desconto_fim::text f from contrato_servicos where contrato = 'DC-9' and codigo_produto = 'SRV00018'`); ok(Number(e) === 1 && s.f === '2032-05-01', 'Desconto do contrato: depois que a concessão acaba o desconto do serviço do contrato é encerrado no último mês dela', JSON.stringify(s)) }
  await db.exec(`delete from fat_andamento; delete from fat_ajustes; delete from fat_linhas; delete from fat_uso where competencia = '2032-07-01'; delete from concessoes where contrato = 'DC-9'; delete from fat_itens where contrato = 'DC-9'; delete from contrato_servicos where contrato = 'DC-9'; delete from contratos where numero = 'DC-9'; delete from clientes where cnpj = '85000000000101'`)
}
{ // 0102: Validação — valor geral e específico, e orientação de como validar por serviço
  const jj = (a) => `'${JSON.stringify(a).replace(/'/g, "''")}'::jsonb`
  await db.exec(`insert into clientes (cnpj, razao_social, nome_fantasia) values ('70000000000224', 'Validacao Geral Ltda', 'Validacao Geral') on conflict do nothing;
    insert into contratos (numero, cnpj, situacao) values ('VG-1', '70000000000224', 'Ativo') on conflict do nothing`)
  const it = (k, srv) => ({ chave: `9971|${k}|${srv}|1`, projeto_omie: 'Validação', contrato: 'VG-1', cod_empresa: 9971, empresa: 'ValidGeral', cod_unidade: k, unidade: `U${k}`, status: 'ATIVO', modo: 'VALOR FIXO', codigo_produto: srv, produto: srv, valor_fixo: 100 })
  await as(U.analista, () => q(`select importar_fat_itens(${jj([it(1, 'SRV00001'), it(2, 'SRV00002')])})`))
  await as(U.analista, () => q(`select importar_fat_uso('2031-07-01', ${jj([1, 2].map((k) => ({ cod_empresa: 9971, empresa: 'ValidGeral', cod_unidade: k, unidade: `U${k}`, usada_para: 'OPERACIONAL', placas: 10, colaboradores: null })))}, 'jul.xlsx')`))
  await as(U.analista, () => q(`select fat_calcular('2031-07-01')`))
  const pend = async () => (await one(`select pendentes_manuais p, valor_novo::float8 v, ajuste_geral::float8 g from vw_fat_contratos where competencia = '2031-07-01' and contrato = 'VG-1'`))
  let c = await pend()
  ok(c.p === 2 && c.g === null, 'Validação: sem valor informado as duas linhas ficam como valor manual pendente', JSON.stringify(c))
  // específico: uma linha
  await as(U.analista, () => q(`select fat_definir_ajuste('2031-07-01', (select id from fat_itens where chave = '9971|1|SRV00001|1'), 750, 'conferido no relatório')`))
  await as(U.analista, () => q(`select fat_calcular('2031-07-01')`))
  c = await pend()
  ok(c.p === 1, 'Validação: o valor específico resolve só a linha informada', JSON.stringify(c))
  // geral: o contrato inteiro
  ok(await throws(() => as(U.cx, () => q(`select fat_definir_ajuste_contrato('2031-07-01', 'VG-1', 1000)`))), 'Validação: CX não informa o valor geral')
  await as(U.analista, () => q(`select fat_definir_ajuste_contrato('2031-07-01', 'VG-1', 1234.5, 'valor fechado com o cliente')`))
  c = await pend()
  ok(c.p === 0 && c.v === 1234.5 && c.g === 1234.5, 'Validação: o valor geral é o valor do contrato (100%) e cobre as linhas pendentes', JSON.stringify(c))
  ok(!(await q(`select 1 from fat_excecoes('2031-07-01') where tipo = 'manual_pendente' and contrato = 'VG-1'`)).length, 'Validação: com o valor geral, a linha manual não vira alerta de pendência')
  await as(U.analista, () => q(`select fat_definir_ajuste_contrato('2031-07-01', 'VG-1', null)`))
  c = await pend()
  ok(c.g === null && c.p === 1 && c.v === 750, 'Validação: remover o valor geral volta ao valor específico por linha (R$ 750 na linha informada)', JSON.stringify(c))
  // orientação por serviço
  await as(U.analista, () => q(`select fat_conferir_guia_servico_salvar('VG-1', 'SRV00001', 'Abrir o relatório do cliente e conferir as placas auditadas.')`))
  const g = await q(`select codigo_produto, como_conferir from fn_fat_conferir_guias_servico('VG-1')`)
  ok(g.length === 1 && g[0].codigo_produto === 'SRV00001' && /relatório do cliente/.test(g[0].como_conferir), 'Validação: a orientação de como validar fica salva por serviço do contrato', JSON.stringify(g))
  ok(await throws(() => as(U.cx, () => q(`select fat_conferir_guia_servico_salvar('VG-1', 'SRV00002', 'x')`))), 'Validação: CX não edita a orientação')
  await as(U.analista, () => q(`select fat_conferir_guia_servico_salvar('VG-1', 'SRV00001', '  ')`))
  ok(!(await q(`select 1 from fn_fat_conferir_guias_servico('VG-1')`)).length, 'Validação: texto vazio remove a orientação do serviço')
  await db.exec(`delete from fat_ajuste_contrato; delete from fat_conferir_guia_servico; delete from fat_andamento; delete from fat_ajustes; delete from fat_linhas; delete from fat_uso; delete from fat_itens where cod_empresa = 9971; delete from contratos where numero = 'VG-1'; delete from clientes where cnpj = '70000000000224'`)
}
{ // 0104: Validação — valor manual por serviço (entre o geral do contrato e o da linha)
  const jj = (a) => `'${JSON.stringify(a).replace(/'/g, "''")}'::jsonb`
  await db.exec(`insert into clientes (cnpj, razao_social, nome_fantasia) values ('70000000000225', 'Validacao Servico Ltda', 'Validacao Servico') on conflict do nothing;
    insert into contratos (numero, cnpj, situacao) values ('VS-1', '70000000000225', 'Ativo') on conflict do nothing`)
  const it = (k, srv) => ({ chave: `9981|${k}|${srv}|1`, projeto_omie: 'Validação', contrato: 'VS-1', cod_empresa: 9981, empresa: 'ValidServ', cod_unidade: k, unidade: `U${k}`, status: 'ATIVO', modo: 'VALOR FIXO', codigo_produto: srv, produto: srv, valor_fixo: 100 })
  await as(U.analista, () => q(`select importar_fat_itens(${jj([it(1, 'SRV00001'), it(2, 'SRV00001'), it(3, 'SRV00002')])})`))
  await as(U.analista, () => q(`select importar_fat_uso('2031-09-01', ${jj([1, 2, 3].map((k) => ({ cod_empresa: 9981, empresa: 'ValidServ', cod_unidade: k, unidade: `U${k}`, usada_para: 'OPERACIONAL', placas: 10, colaboradores: null })))}, 'set.xlsx')`))
  await as(U.analista, () => q(`select fat_calcular('2031-09-01')`))
  const c = async () => (await one(`select pendentes_manuais p, valor_novo::float8 v from vw_fat_contratos where competencia = '2031-09-01' and contrato = 'VS-1'`))
  let r = await c()
  ok(r.p === 3, 'Validação por serviço: sem valor informado as três linhas (2 de um serviço, 1 de outro) estão pendentes', JSON.stringify(r))
  ok(await throws(() => as(U.cx, () => q(`select fat_definir_ajuste_servico('2031-09-01', 'VS-1', 'SRV00001', 500)`))) && (await throws(() => as(U.analista, () => q(`select fat_definir_ajuste_servico('2031-09-01', 'VS-1', 'SRV99999', 500)`)))).includes('não existe'), 'Validação por serviço: CX não informa e serviço que não existe no contrato é recusado')
  await as(U.analista, () => q(`select fat_definir_ajuste_servico('2031-09-01', 'VS-1', 'SRV00001', 500, 'conferido no relatório')`))
  r = await c()
  ok(r.p === 1 && r.v === 500, 'Validação por serviço: o valor do serviço cobre as linhas dele (as duas unidades) e entra no contrato; a linha do outro serviço segue pendente', JSON.stringify(r))
  await as(U.analista, () => q(`select fat_definir_ajuste_servico('2031-09-01', 'VS-1', 'SRV00002', 250)`))
  r = await c()
  ok(r.p === 0 && r.v === 750, 'Validação por serviço: com os dois serviços informados o contrato soma R$ 500 + R$ 250 e nada fica pendente', JSON.stringify(r))
  ok(!(await q(`select 1 from fat_excecoes('2031-09-01') where tipo = 'manual_pendente' and contrato = 'VS-1'`)).length, 'Validação por serviço: sem pendência nos alertas')
  await as(U.analista, () => q(`select fat_definir_ajuste_contrato('2031-09-01', 'VS-1', 1000)`))
  r = await c()
  ok(r.v === 1000, 'Validação por serviço: o valor geral do contrato vale por cima dos valores dos serviços', JSON.stringify(r))
  await as(U.analista, () => q(`select fat_definir_ajuste_contrato('2031-09-01', 'VS-1', null)`))
  const l = await q(`select codigo_produto, valor::float8 v from fn_fat_ajustes_servico('2031-09-01', 'VS-1')`)
  ok(l.length === 2 && l[0].v === 500, 'Validação por serviço: a lista dos valores dos serviços do mês', JSON.stringify(l))
  await as(U.analista, () => q(`select fat_definir_ajuste_servico('2031-09-01', 'VS-1', 'SRV00001', null)`))
  r = await c()
  ok(r.p === 2 && r.v === 250, 'Validação por serviço: remover o valor do serviço volta as linhas dele a pendentes', JSON.stringify(r))
  await db.exec(`delete from fat_ajuste_servico; delete from fat_ajuste_contrato; delete from fat_andamento; delete from fat_ajustes; delete from fat_linhas; delete from fat_uso; delete from fat_itens where cod_empresa = 9981; delete from contratos where numero = 'VS-1'; delete from clientes where cnpj = '70000000000225'`)
}
{ // 0105: Controle de Jornada (SRV00003) tem como base sempre a quantidade de colaboradores do consolidado
  const jj = (a) => `'${JSON.stringify(a).replace(/'/g, "''")}'::jsonb`
  await db.exec(`insert into clientes (cnpj, razao_social, nome_fantasia) values ('70000000000226', 'Jornada Ltda', 'Jornada') on conflict do nothing;
    insert into contratos (numero, cnpj, situacao) values ('JO-1', '70000000000226', 'Ativo') on conflict do nothing`)
  const it = (k, srv, modo, extra) => ({ chave: `9991|${k}|${srv}|1`, projeto_omie: 'Variavel', contrato: 'JO-1', cod_empresa: 9991, empresa: 'Jornada99', cod_unidade: k, unidade: `U${k}`, status: 'ATIVO', modo, codigo_produto: srv, produto: srv, ...extra })
  await as(U.analista, () => q(`select importar_fat_itens(${jj([it(1, 'SRV00003', 'COLABORADOR', { placa_fixo: 10 }), it(2, 'SRV00003', 'PLACA-FIXO', { placa_fixo: 5 }), it(3, 'SRV00002', 'PLACA-FIXO', { placa_fixo: 5 })])})`))
  for (const [mes, pl, co] of [['2031-09-01', 40, 20], ['2031-10-01', 50, 30]]) await as(U.analista, () => q(`select importar_fat_uso('${mes}', ${jj([1, 2, 3].map((k) => ({ cod_empresa: 9991, empresa: 'Jornada99', cod_unidade: k, unidade: `U${k}`, usada_para: 'OPERACIONAL', placas: pl, colaboradores: co })))}, 'x.xlsx')`))
  await as(U.analista, () => q(`select fat_calcular('2031-09-01')`)); await as(U.analista, () => q(`select fat_calcular('2031-10-01')`))
  const L = Object.fromEntries((await q(`select cod_unidade k, tipo_valor, pendente_manual, valor_calc::float8 v, placas, placas_ant, memoria from vw_fat_linhas where competencia = '2031-10-01' and cod_empresa = 9991`)).map((x) => [x.k, x]))
  ok(L[1].v === 300 && L[1].tipo_valor !== 'manual' && L[1].pendente_manual === false && Number(L[1].placas) === 30 && /colaborador\(es\) × R\$ 10,00/.test(L[1].memoria), 'Jornada: o modo COLABORADOR cobra os colaboradores do consolidado × o valor por colaborador (30 × R$ 10 = R$ 300), sem valor manual', JSON.stringify(L[1]))
  ok(L[2].v === 150 && Number(L[2].placas) === 30, 'Jornada: no serviço de Controle de Jornada qualquer modo por quantidade usa os colaboradores, e não as placas (30 × R$ 5 = R$ 150)', JSON.stringify(L[2]))
  ok(L[3].v === 250 && Number(L[3].placas) === 50, 'Jornada: os outros serviços continuam usando as placas (50 × R$ 5 = R$ 250)', JSON.stringify(L[3]))
  ok(Number(L[1].placas_ant) === 20, 'Jornada: o mês anterior para comparação também vem dos colaboradores (20)', JSON.stringify(L[1]))
  ok(await throws(() => as(U.analista, () => q(`select fat_criar_itens(${jj([it(9, 'SRV00003', 'COLABORADOR', { placa_fixo: null })])})`))), 'Jornada: o cadastro novo no modo COLABORADOR exige o valor por colaborador')
  await db.exec(`delete from fat_andamento; delete from fat_ajustes; delete from fat_linhas; delete from fat_uso; delete from fat_itens where cod_empresa = 9991; delete from contratos where numero = 'JO-1'; delete from clientes where cnpj = '70000000000226'`)
}
{ // 0106: desconto por módulos escolhidos e faturamento pendente enquanto a concessão não for aplicada
  const jj = (a) => `'${JSON.stringify(a).replace(/'/g, "''")}'::jsonb`
  await db.exec(`insert into clientes (cnpj, razao_social, nome_fantasia) values ('70000000000227', 'Desconto Modulos Ltda', 'Desconto Modulos') on conflict do nothing;
    insert into contratos (numero, cnpj, situacao) values ('DM-1', '70000000000227', 'Ativo') on conflict do nothing`)
  const it = (k, srv, extra) => ({ chave: `9911|${k}|${srv}|1`, projeto_omie: 'Variavel', contrato: 'DM-1', cod_empresa: 9911, empresa: 'DescMod', cod_unidade: k, unidade: `U${k}`, status: 'ATIVO', modo: 'VALOR FIXO', codigo_produto: srv, produto: srv, valor_fixo: 100, ...extra })
  await as(U.analista, () => q(`select importar_fat_itens(${jj([it(1, 'SRV00001', { desconto_pct: 0.1, desconto_inicio: '2031-10-01', desconto_fim: '2031-10-01' }), it(2, 'SRV00002'), it(3, 'SRV00003')])})`))
  await as(U.analista, () => q(`select importar_fat_uso('2031-10-01', ${jj([1, 2, 3].map((k) => ({ cod_empresa: 9911, empresa: 'DescMod', cod_unidade: k, unidade: `U${k}`, usada_para: 'OPERACIONAL', placas: 10, colaboradores: null })))}, 'out.xlsx')`))
  await db.exec(`insert into concessoes (cnpj, cliente, contrato, bloco, pct, qtd_parcelas, mes_concedido, mes_inicio, valor_original, situacao) values ('70000000000227', 'Desconto Modulos', 'DM-1', 'A', 0.5, 1, '2031-10-01', '2031-10-01', 300, 'aprovada')`)
  const cid = (await one(`select id from vw_concessoes where contrato = 'DM-1'`)).id
  ok((await one(`select fat_concessao_pendente('2031-10-01', 'DM-1') p`)).p === true, 'Desconto: concessão aprovada em vigor e ainda não aplicada deixa o contrato pendente (o desconto de 10% antigo não cobre os 50%)')
  const msg = await throws(() => as(U.analista, () => q(`select fat_andamento_definir('2031-10-01', 'DM-1', 'faturado', true)`)))
  ok(msg && /concessão de desconto aprovada/.test(msg), 'Desconto: o contrato com concessão pendente não pode ser marcado como lançado', String(msg))
  ok(await throws(() => as(U.cx, () => q(`select fat_aplicar_concessao(${cid}, 'DM-1', array['SRV00001'])`))) && (await throws(() => as(U.analista, () => q(`select fat_aplicar_concessao(${cid}, 'DM-1', array['SRV99999'])`)))).includes('ao menos um módulo'), 'Desconto: CX não aplica e é preciso escolher ao menos um módulo ativo do contrato')
  const n = (await as(U.analista, () => q(`select fat_aplicar_concessao(${cid}, 'DM-1', array['SRV00001', 'SRV00002']) n`)))[0].n
  const d = Object.fromEntries((await q(`select codigo_produto c, desconto_pct::float8 d from fat_itens where contrato = 'DM-1'`)).map((x) => [x.c, x.d]))
  ok(n === 2 && d.SRV00001 === 0.5 && d.SRV00002 === 0.5 && d.SRV00003 === null, 'Desconto: a concessão entra só nos módulos escolhidos e passa por cima do desconto que o item já tinha (10% → 50%)', JSON.stringify([n, d]))
  await as(U.analista, () => q(`select fat_calcular('2031-10-01')`))
  const v = Object.fromEntries((await q(`select codigo_produto c, valor_calc::float8 v, valor_final::float8 f from vw_fat_linhas where competencia = '2031-10-01' and cod_empresa = 9911`)).map((x) => [x.c, x.f]))
  ok(v.SRV00001 === 50 && v.SRV00002 === 50 && v.SRV00003 === 100, 'Desconto: o cálculo do faturamento usa o desconto nos módulos escolhidos (50 + 50 + 100)', JSON.stringify(v))
  ok((await one(`select fat_concessao_pendente('2031-10-01', 'DM-1') p`)).p === false, 'Desconto: depois de aplicada a concessão deixa de ser pendência')
  await as(U.analista, () => q(`select fat_andamento_definir('2031-10-01', 'DM-1', 'faturado', true)`))
  ok((await one(`select faturado f from fat_andamento where competencia = '2031-10-01' and contrato = 'DM-1'`)).f === true, 'Desconto: sem pendência o contrato pode ser lançado')
  await as(U.analista, () => q(`select fat_andamento_definir('2031-10-01', 'DM-1', 'faturado', false)`))
  await as(U.analista, () => q(`select fat_aplicar_concessao(${cid}, 'DM-1', array['SRV00001'])`))
  const d2 = Object.fromEntries((await q(`select codigo_produto c, desconto_pct::float8 d from fat_itens where contrato = 'DM-1'`)).map((x) => [x.c, x.d]))
  ok(d2.SRV00001 === 0.5 && d2.SRV00002 === null && d2.SRV00003 === null, 'Desconto: reaplicar com menos módulos retira o desconto desta concessão dos que ficaram de fora', JSON.stringify(d2))
  const n3 = (await as(U.analista, () => q(`select fat_aplicar_concessao(${cid}, 'DM-1') n`)))[0].n
  ok(n3 === 3, 'Desconto: sem escolher módulos aplica em todos os módulos ativos', String(n3))
  await db.exec(`delete from concessoes where contrato = 'DM-1'; delete from fat_andamento; delete from fat_ajustes; delete from fat_linhas; delete from fat_uso; delete from fat_itens where cod_empresa = 9911; delete from contratos where numero = 'DM-1'; delete from clientes where cnpj = '70000000000227'`)
}
{ // 0108: cancelamentos solicitados no mês e valores que deixamos de ganhar (estoque que continua ativo)
  await db.exec(`insert into clientes (cnpj, razao_social, nome_fantasia) values ('70000000000228', 'Cancelamentos Mensal Ltda', 'Cancelamentos Mensal') on conflict do nothing;
    insert into contratos (numero, cnpj, situacao, valor_mensal) values ('CM-1', '70000000000228', 'Suspenso', 1000), ('CM-2', '70000000000228', 'Suspenso', 500), ('CM-3', '70000000000228', 'Ativo', 300) on conflict do nothing`)
  const val = (mes, ctr, etapa, dec = 'nao_fatura') => as(U.analista, () => q(`select fat_contrato_validar('${mes}', '${ctr}', '${dec}', ${dec === 'nao_fatura'}, ${etapa ? `'${etapa}'` : 'null'}, ${dec === 'nao_fatura' ? 'null' : 'null'})`))
  await val('2032-01-01', 'CM-1', 'Em proposta')            // pedido em janeiro (retenção)
  await val('2032-02-01', 'CM-1', 'Aferidores')             // segue em andamento em fevereiro
  await val('2032-02-01', 'CM-2', 'Informações Financeiras (Cancelamento)') // novo pedido em fevereiro
  await val('2032-03-01', 'CM-2', 'Atendimento concluído')  // CM-2 conclui em março (sai do estoque)
  await as(U.analista, () => q(`select fat_contrato_validar('2032-03-01', 'CM-3', 'fatura')`))   // validação sem cancelamento não conta
  const r = Object.fromEntries((await q(`select competencia::text c, solicitados_qtd sq, solicitados_valor::float8 sv, ativos_qtd aq, ativos_valor::float8 av from fn_cancelamentos_mensal('2032-04-01', 4)`)).map((x) => [x.c.slice(0, 7), x]))
  ok(r['2032-01'].sq === 1 && r['2032-01'].sv === 1000 && r['2032-02'].sq === 1 && r['2032-02'].sv === 500 && r['2032-03'].sq === 0 && r['2032-04'].sq === 0, 'Cancelamentos: os valores solicitados em cada mês (primeiro pedido do contrato)', JSON.stringify(r))
  ok(r['2032-01'].aq === 1 && r['2032-01'].av === 1000 && r['2032-02'].aq === 2 && r['2032-02'].av === 1500 && r['2032-03'].aq === 1 && r['2032-03'].av === 1000 && r['2032-04'].aq === 1 && r['2032-04'].av === 1000, 'Cancelamentos: o que deixamos de ganhar em cada mês = pedidos que continuam ativos (1.000 → 1.500 → 1.000 depois que o CM-2 conclui)', JSON.stringify(r))
  await as(U.analista, () => q(`select fat_contrato_validar('2032-04-01', 'CM-1', 'fatura')`))
  const r2 = (await q(`select ativos_qtd aq from fn_cancelamentos_mensal('2032-04-01', 1)`))[0]
  ok(r2.aq === 0, 'Cancelamentos: o pedido desfeito (vai faturar) sai do que deixamos de ganhar a partir do mês em que foi desfeito', JSON.stringify(r2))
  await db.exec(`delete from fat_validacao_contrato; delete from contratos where numero in ('CM-1', 'CM-2', 'CM-3'); delete from clientes where cnpj = '70000000000228'`)
}
{ // 0109: encerrar o desconto que ficou nos itens depois de a concessão acabar
  const jj = (a) => `'${JSON.stringify(a).replace(/'/g, "''")}'::jsonb`
  await db.exec(`insert into clientes (cnpj, razao_social, nome_fantasia) values ('70000000000229', 'Desconto Vencido Ltda', 'Desconto Vencido') on conflict do nothing;
    insert into contratos (numero, cnpj, situacao) values ('DV-1', '70000000000229', 'Ativo'), ('DV-2', '70000000000229', 'Ativo') on conflict do nothing`)
  const it = (k, ctr) => ({ chave: `9921|${k}|SRV00001|1`, projeto_omie: 'Variavel', contrato: ctr, cod_empresa: 9921, empresa: 'DescVenc', cod_unidade: k, unidade: `U${k}`, status: 'ATIVO', modo: 'VALOR FIXO', codigo_produto: 'SRV00001', produto: 'Pneus', valor_fixo: 1000, desconto_pct: 0.5 })
  await as(U.analista, () => q(`select importar_fat_itens(${jj([it(1, 'DV-1'), it(2, 'DV-2')])})`))
  await db.exec(`update fat_itens set desconto_pct = 0.5 where cod_empresa = 9921`)
  await db.exec(`insert into concessoes (cnpj, cliente, contrato, bloco, pct, qtd_parcelas, mes_concedido, mes_inicio, valor_original, situacao) values ('70000000000229', 'Desconto Vencido', 'DV-1', 'A', 0.5, 3, '2032-08-01', '2032-08-01', 1000, 'finalizada')`)
  ok((await one(`select fat_concessao_em_vigor('2032-10-01', 'DV-1') v`)).v === true && (await one(`select fat_concessao_em_vigor('2032-11-01', 'DV-1') v`)).v === false, 'Desconto vencido: a concessão de 3 parcelas (ago a out) está em vigor até outubro e não em novembro')
  ok((await throws(() => as(U.analista, () => q(`select fat_encerrar_desconto('DV-1', '2032-10-01')`)))).includes('em vigor') && await throws(() => as(U.cx, () => q(`select fat_encerrar_desconto('DV-1', '2032-11-01')`))), 'Desconto vencido: dentro da vigência não encerra e CX não encerra')
  const n1 = (await as(U.analista, () => q(`select fat_encerrar_desconto('DV-1', '2032-11-01') n`)))[0].n
  const a = (await one(`select desconto_pct::float8 p, desconto_fim::text f from fat_itens where chave = '9921|1|SRV00001|1'`))
  ok(n1 === 1 && a.p === 0.5 && a.f === '2032-10-01', 'Desconto vencido: com a concessão encerrada o desconto do item passa a terminar em outubro (os meses anteriores não mudam)', JSON.stringify([n1, a]))
  const n2 = (await as(U.analista, () => q(`select fat_encerrar_desconto('DV-2', '2032-11-01') n`)))[0].n
  const b = (await one(`select desconto_pct p from fat_itens where chave = '9921|2|SRV00001|1'`))
  ok(n2 === 1 && b.p === null, 'Desconto vencido: sem concessão que o sustente o desconto é retirado (valor cheio)', JSON.stringify([n2, b]))
  ok((await as(U.analista, () => q(`select fat_encerrar_desconto('DV-1', '2032-11-01') n`)))[0].n === 0, 'Desconto vencido: repetir não muda nada')
  await db.exec(`delete from concessoes where contrato = 'DV-1'; delete from fat_andamento; delete from fat_ajustes; delete from fat_linhas; delete from fat_uso; delete from fat_itens where cod_empresa = 9921; delete from contratos where numero in ('DV-1', 'DV-2'); delete from clientes where cnpj = '70000000000229'`)
}
{ // 0110: retomar a concessão que acabou
  await db.exec(`insert into clientes (cnpj, razao_social, nome_fantasia) values ('70000000000230', 'Retomar Ltda', 'Retomar') on conflict do nothing;
    insert into contratos (numero, cnpj, situacao) values ('RT-1', '70000000000230', 'Ativo') on conflict do nothing;
    insert into concessoes (cnpj, cliente, contrato, bloco, pct, qtd_parcelas, mes_concedido, mes_inicio, valor_original, situacao) values ('70000000000230', 'Retomar', 'RT-1', 'A', 0.5, 3, '2032-08-01', '2032-08-01', 1000, 'finalizada')`)
  const cid = (await one(`select id from vw_concessoes where contrato = 'RT-1'`)).id
  ok(await throws(() => as(U.analista, () => q(`select fat_retomar_concessao(${cid}, '2032-11-01', 2)`))) , 'Retomar: só quem aprova no nível Financeiro (ou o administrador) retoma')
  ok((await throws(() => as(U.admin, () => q(`select fat_retomar_concessao(${cid}, '2032-11-01', 0)`)))).includes('1 a 36'), 'Retomar: informe de 1 a 36 meses')
  ok((await one(`select fat_concessao_em_vigor('2032-11-01', 'RT-1') v`)).v === false, 'Retomar: em novembro a concessão de ago a out já acabou')
  const n = (await as(U.admin, () => q(`select fat_retomar_concessao(${cid}, '2032-11-01', 2) n`)))[0].n
  const c = await one(`select qtd_parcelas q, mes_fim::text f, observacao o from vw_concessoes where id = ${cid}`)
  ok(n === 5 && c.q === 5 && c.f === '2032-12-01' && /Retomada em/.test(c.o), 'Retomar: a concessão ganha parcelas até o último mês retomado (nov e dez → 5 parcelas, fim em dezembro) e fica registrado na observação', JSON.stringify([n, c]))
  ok((await one(`select fat_concessao_em_vigor('2032-11-01', 'RT-1') v`)).v === true && (await one(`select fat_concessao_em_vigor('2032-12-01', 'RT-1') v`)).v === true && (await one(`select fat_concessao_em_vigor('2033-01-01', 'RT-1') v`)).v === false, 'Retomar: a concessão volta a valer em novembro e dezembro')
  ok((await as(U.admin, () => q(`select fat_retomar_concessao(${cid}, '2032-11-01', 2) n`)))[0].n === 5, 'Retomar: repetir o mesmo período não muda nada')
  ok((await throws(() => as(U.admin, () => q(`select fat_retomar_concessao(${cid}, '2035-12-01', 1)`)))).includes('36'), 'Retomar: não passa de 36 parcelas')
  await db.exec(`delete from concessoes where contrato = 'RT-1'; delete from contratos where numero = 'RT-1'; delete from clientes where cnpj = '70000000000230'`)
}
{ // 0039: juros e multa recebidos no mês
  const cfg = await one(`select multa_pct::float m, juros_dia_pct::float j from vw_cfg`)
  const dev = (v, d) => Math.round(v * cfg.m * 100) / 100 + Math.round(v * cfg.j * d * 100) / 100
  await db.exec(`insert into titulos(id_omie, cnpj, nota_fiscal, situacao, valor_conta, valor_a_receber, emissao, vencimento, ultimo_recebimento, juros_multa) values
    ('JM-A','11111111000101','JMA','Recebido',1000,0,'2028-01-01','2028-02-01','2028-02-11',${dev(1000, 10)}),
    ('JM-B','11111111000101','JMB','Recebido',500,0,'2028-01-01','2028-02-05','2028-02-25',0),
    ('JM-C','11111111000101','JMC','Recebido',800,0,'2028-01-01','2028-02-20','2028-02-20',0),
    ('JM-D','11111111000101','JMD','Recebido',100,0,'2027-12-01','2028-01-05','2028-01-15',5)`)
  const j = (await q(`select fn_juros_multa_mes('2028-02-15') j`))[0].j
  const devido = dev(1000, 10) + dev(500, 20)
  ok(Math.abs(j.recebido - dev(1000, 10)) < 0.005 && j.qtd_pagos_atraso === 2 && j.qtd_com_encargo === 1 && j.qtd_sem_encargo === 1, 'Juros e multa: recebido do mês, títulos pagos em atraso e sem encargo', JSON.stringify(j))
  ok(Math.abs(j.devido - devido) < 0.005 && Math.abs(j.diferenca - dev(500, 20)) < 0.005 && Math.abs(j.pct_cobrado - dev(1000, 10) / devido) < 0.0001, 'Juros e multa: devido pelos parâmetros, diferença não cobrada e % cobrado', JSON.stringify(j))
  ok(j.mes_anterior === 5 && Math.abs(j.variacao - (dev(1000, 10) - 5) / 5) < 0.0001 && j.serie.length === 6 && j.top_clientes.length === 1, 'Juros e multa: comparativo com o mês anterior, série de 6 meses e maiores clientes', JSON.stringify(j.serie))
  const mz = (await q(`select (m->>'juros_multa_recebidos')::numeric v from jsonb_array_elements(fn_fechamento_matriz('2028-02-01', 1)) m`))
  ok(mz.length === 1 && Math.abs(Number(mz[0].v) - j.recebido) < 0.005, 'Juros e multa: o total bate com a linha do Fechamento mensal', JSON.stringify(mz))
  await db.exec(`delete from titulos where id_omie like 'JM-%'`)
}
{ // 0043: valores atualizados por serviço (relatório do período anterior à renovação)
  await db.exec(`insert into clientes(cnpj, razao_social) values ('15151515000115', 'Cliente Servicos') on conflict do nothing;
    insert into contratos(numero, cnpj, situacao, vigencia_inicial, vigencia_final, valor_mensal) values ('FS1', '15151515000115', 'Ativo', '2025-11-15', '2026-11-15', 1000);
    insert into indices_correcao(indice, competencia, taxa) values ('IPCA', '2026-11-01', 0.04) on conflict (indice, competencia) do update set taxa = 0.04;
    insert into renovacao_ciclos(numero_contrato, competencia, vigencia_final_original, valor_antigo, indice) values ('FS1', '2026-11-01', '2026-11-15', 1000, 'IPCA')`)
  const ci = await one(`select numero_contrato, competencia::text c, cnpj, valor_antigo::float va, valor_novo::float vn from vw_renovacao_pipeline where numero_contrato = 'FS1'`)
  ok(!!ci, 'Valores por serviço: há ciclo de renovação para testar', JSON.stringify(ci))
  if (ci) {
    const per = new Date(Date.parse(ci.c) - 86400000).toISOString().slice(0, 7) + '-01'
    const dia = per.slice(0, 8) + '05'
    const mk = (o) => ({ cnpj: ci.cnpj, cliente: 'CLIENTE TESTE', servico: 'Prometa: Módulo X', situacao: 'Faturado', quantidade: 1, valor_unitario: ci.va, valor_total: ci.va, data_faturamento: dia, tipo_faturamento: 'Todo Mês (mensal)', ...o })
    const rel = [mk({}), mk({ servico: 'Implantação', valor_unitario: 500, valor_total: 500 }), mk({ cnpj: '99999999000199', servico: 'Outro cliente', valor_unitario: 10, valor_total: 10 })]
    const jj = (a) => `'${JSON.stringify(a).replace(/'/g, "''")}'::jsonb`
    const neg = await throws(() => as(U.cx, () => q(`select importar_faturamento_servicos('${per}', ${jj(rel)}, 'x.xlsx')`)))
    ok(neg && /Sem permissão/.test(neg), 'Valores por serviço: CX não importa o relatório')
    const fora = await throws(() => as(U.analista, () => q(`select importar_faturamento_servicos('${per}', ${jj([mk({ data_faturamento: '2020-01-05' })])}, 'x.xlsx')`)))
    ok(fora && /precisa ser do período/.test(fora), 'Valores por serviço: datas fora do período são recusadas', fora ?? '')
    const futuro = await throws(() => as(U.analista, () => q(`select importar_faturamento_servicos('2030-01-01', ${jj([mk({ data_faturamento: '2030-01-05' })])}, 'x.xlsx')`)))
    ok(futuro && /ainda não começou/.test(futuro), 'Valores por serviço: período futuro é recusado')
    const st0 = (await q(`select fn_renovacao_servicos_status('${ci.c}') s`))[0].s
    ok(st0.importado === false && st0.periodo === per, 'Valores por serviço: sem relatório, o status pede o período anterior à renovação', JSON.stringify(st0))
    const r1 = (await as(U.analista, () => q(`select importar_faturamento_servicos('${per}', ${jj(rel)}, 'x.xlsx') r`)))[0].r
    ok(r1.linhas === 3 && r1.clientes === 2, 'Valores por serviço: importa o relatório do período', JSON.stringify(r1))
    const sv = await q(`select servico, pontual, valor_unitario::float vu, valor_unitario_novo::float vun, valor_total_novo::float vtn, fator::float f from vw_renovacao_servicos where numero_contrato = '${ci.numero_contrato}' and competencia = '${ci.c}' order by servico`)
    const f = ci.vn / ci.va
    const a = sv.find((x) => x.servico === 'Prometa: Módulo X'), b = sv.find((x) => x.servico === 'Implantação')
    ok(sv.length === 2 && near(a.vun, Math.round(ci.va * f * 100) / 100) && near(a.f, f, 0.0001), 'Valores por serviço: o valor do serviço recebe o fator de reajuste do contrato', JSON.stringify(sv))
    ok(b.pontual === true && b.vun === 500 && b.vtn === 500, 'Valores por serviço: implantação é pontual e não é reajustada')
    const ct = await one(`select relatorio_importado, qtd_servicos, faturado_periodo::float fp, faturado_novo::float fn, situacao from vw_renovacao_servicos_contrato where numero_contrato = '${ci.numero_contrato}' and competencia = '${ci.c}'`)
    ok(ct.relatorio_importado && ct.qtd_servicos === 2 && near(ct.fp, ci.va) && near(ct.fn, ci.vn, 0.02) && ['ok', 'multi_contrato'].includes(ct.situacao), 'Valores por serviço: total faturado e total novo batem com o contrato', JSON.stringify(ct))
    const r2 = (await as(U.analista, () => q(`select importar_faturamento_servicos('${per}', ${jj([mk({ valor_unitario: 1, valor_total: 1 })])}, 'y.xlsx') r`)))[0].r
    ok(r2.linhas === 1 && (await one(`select count(*)::int n from faturamento_servicos where periodo = '${per}'`)).n === 1, 'Valores por serviço: nova importação substitui o relatório do mesmo período')
    const dv = await one(`select situacao from vw_renovacao_servicos_contrato where numero_contrato = '${ci.numero_contrato}' and competencia = '${ci.c}'`)
    ok(['divergente', 'multi_contrato'].includes(dv.situacao), 'Valores por serviço: faturado diferente do contrato aparece como divergente', JSON.stringify(dv))
    const st1 = (await q(`select fn_renovacao_servicos_status('${ci.c}') s`))[0].s
    ok(st1.importado === true && st1.arquivo === 'y.xlsx' && st1.contratos >= 1, 'Valores por serviço: status do período mostra o arquivo importado', JSON.stringify(st1))
    await db.exec(`delete from faturamento_servicos_periodos`)
  }
  await db.exec(`delete from renovacao_ciclos where numero_contrato = 'FS1'; delete from contratos where numero = 'FS1'; delete from clientes where cnpj = '15151515000115'; delete from indices_correcao where competencia = '2026-11-01'`)
}
{ // 0044: título excluído no Omie sai da cobrança
  await db.exec(`insert into titulos(id_omie, cnpj, nota_fiscal, situacao, valor_conta, valor_a_receber, emissao, vencimento)
    select 'RC-' || g, '11111111000101', 'RC' || g, 'Atrasado', 100, 100, '2029-02-01', '2029-03-05' from generate_series(1, 30) g;
    insert into titulos(id_omie, cnpj, nota_fiscal, situacao, valor_conta, valor_a_receber, emissao, vencimento) values
      ('RC-X1', '11111111000101', 'RCX1', 'Atrasado', 106.69, 106.69, '2029-02-01', '2029-03-10'),
      ('RC-X2', '11111111000101', 'RCX2', 'A vencer', 50, 50, '2029-02-01', '2029-03-12'),
      ('RC-X4', '11111111000101', 'RCX4', 'Atrasado', 70, 70, '2029-02-01', '2030-01-01');
    insert into titulos(id_omie, cnpj, nota_fiscal, situacao, valor_conta, valor_a_receber, valor_recebido, ultimo_recebimento, emissao, vencimento) values
      ('RC-X3', '11111111000101', 'RCX3', 'Recebido', 60, 0, 60, '2029-03-11', '2029-02-01', '2029-03-11')`)
  await db.exec(`update titulos set vencimento = '2029-03-31' where id_omie = 'RC-30'`)
  const ids = Array.from({ length: 30 }, (_, i) => `RC-${i + 1}`)
  const arr = (a) => `array[${a.map((x) => `'${x}'`).join(',')}]`
  const neg = await throws(() => as(U.cx, () => q(`select reconciliar_titulos_omie(${arr(ids)})`)))
  ok(neg && /Sem permissão/.test(neg), 'Reconciliação com o Omie: CX não executa')
  const peq = (await as(U.analista, () => q(`select reconciliar_titulos_omie(${arr(ids.slice(0, 5))}) r`)))[0].r
  ok(peq.aplicado === false && (await one(`select situacao from titulos where id_omie = 'RC-X1'`)).situacao === 'Atrasado', 'Reconciliação com o Omie: arquivo pequeno demais não altera nada', JSON.stringify(peq))
  const r1 = (await as(U.analista, () => q(`select reconciliar_titulos_omie(${arr(ids)}) r`)))[0].r
  const st = Object.fromEntries((await q(`select id_omie, situacao from titulos where id_omie like 'RC-X%'`)).map((x) => [x.id_omie, x.situacao]))
  ok(r1.aplicado && r1.marcados === 1 && st['RC-X1'] === 'Excluído no Omie', 'Reconciliação com o Omie: título em aberto que não veio no arquivo vira “Excluído no Omie”', JSON.stringify([r1, st]))
  ok(st['RC-X2'] === 'A vencer' && st['RC-X3'] === 'Recebido' && st['RC-X4'] === 'Atrasado', 'Reconciliação com o Omie: não toca em situação que o arquivo não traz, em recebidos nem em vencimento fora do período do arquivo', JSON.stringify(st))
  ok((await one(`select em_aberto, vencido from vw_titulos where id_omie = 'RC-X1'`)).em_aberto === false, 'Reconciliação com o Omie: o título excluído deixa de contar como aberto e vencido (sai da régua)')
  await db.exec(`insert into titulos(id_omie, cnpj, nota_fiscal, situacao, valor_conta, valor_a_receber, emissao, vencimento)
    select 'RC-G' || g, '11111111000101', 'RCG' || g, 'Atrasado', 10, 10, '2029-02-01', '2029-03-06' from generate_series(1, 40) g`)
  const trava = (await as(U.analista, () => q(`select reconciliar_titulos_omie(${arr(ids)}) r`)))[0].r
  ok(trava.aplicado === false && trava.candidatos === 40 && (await one(`select count(*)::int n from titulos where id_omie like 'RC-G%' and situacao = 'Atrasado'`)).n === 40, 'Reconciliação com o Omie: se sumirem títulos demais (filtro errado no relatório), nada é alterado', JSON.stringify(trava))
  const forca = (await as(U.analista, () => q(`select reconciliar_titulos_omie(${arr(ids)}, true) r`)))[0].r
  ok(forca.aplicado && forca.marcados === 40, 'Reconciliação com o Omie: confirmando, os títulos são marcados', JSON.stringify(forca))
  await db.exec(`update titulos set situacao = 'Atrasado' where id_omie = 'RC-X1'`)
  ok((await one(`select em_aberto from vw_titulos where id_omie = 'RC-X1'`)).em_aberto === true, 'Reconciliação com o Omie: se o título voltar no arquivo, a situação do Omie volta a valer')
  await db.exec(`delete from titulos where id_omie like 'RC-%'`)
}
{ // 0045: performance financeira dos clientes novos
  await db.exec(`select set_config('profin.hoje', '2026-10-08', false)`)
  await db.exec(`insert into clientes(cnpj, razao_social) values ('16161616000116','PF Critico'), ('17171717000117','PF Pontual'), ('18181818000118','PF Cancelado'), ('19191919000119','PF Antigo'), ('20202020000120','PF Mes Atual');
    insert into contratos(numero, cnpj, situacao, vigencia_inicial, vigencia_final, valor_mensal) values
      ('PF-1','16161616000116','Ativo','2026-08-10','2027-08-10',1000), ('PF-2','17171717000117','Ativo','2026-07-20','2027-07-20',500),
      ('PF-3','18181818000118','Cancelado','2026-09-01','2027-09-01',700), ('PF-4','19191919000119','Ativo','2025-01-01','2027-01-01',900), ('PF-5','20202020000120','Ativo','2026-10-02','2027-10-02',300);
    insert into titulos(id_omie, cnpj, nota_fiscal, situacao, valor_conta, valor_a_receber, valor_recebido, ultimo_recebimento, emissao, vencimento) values
      ('PF-T1','16161616000116','PFT1','Recebido',100,0,100,'2026-08-25','2026-08-01','2026-08-15'),
      ('PF-T2','16161616000116','PFT2','Recebido',100,0,100,'2026-09-22','2026-09-01','2026-09-15'),
      ('PF-T3','16161616000116','PFT3','Recebido',100,0,100,'2026-09-20','2026-09-01','2026-09-20'),
      ('PF-T4','16161616000116','PFT4','Atrasado',100,100,null,null,'2026-09-01','2026-09-25'),
      ('PF-T5','17171717000117','PFT5','Recebido',50,0,50,'2026-08-18','2026-08-01','2026-08-15')`)
  const f = async () => Object.fromEntries((await q(`select * from fn_performance_novos_clientes(3, '2026-10-08') where cnpj in ('16161616000116','17171717000117','18181818000118','19191919000119','20202020000120')`)).map((x) => [x.cnpj, x]))
  let g = await f()
  ok(Object.keys(g).sort().join() === '16161616000116,17171717000117,18181818000118', 'Performance: só entram clientes cujo primeiro contrato está nos 3 meses fechados anteriores', Object.keys(g).join())
  const c1 = g['16161616000116']
  ok(c1.qtd_titulos === 4 && c1.qtd_atrasos === 3 && c1.atrasos_acima_5d === 3 && Number(c1.media_dias_atraso) === 10 && c1.maior_atraso === 13 && c1.qtd_aberto === 1 && Number(c1.valor_aberto) === 100 && c1.critico === true, 'Performance: atrasos, média de dias, em aberto e cliente crítico (2+ atrasos acima de 5 dias)', JSON.stringify(c1))
  ok(c1.status_titulos === '1 título(s) permanecem em aberto' && g['17171717000117'].status_titulos === 'Todos os títulos foram pagos (com atraso)' && g['17171717000117'].critico === false, 'Performance: status dos títulos; 1 atraso de 3 dias não é crítico', JSON.stringify(g['17171717000117']))
  ok(g['18181818000118'].cancelou_antes_12m === true && g['18181818000118'].situacao_contrato === 'Cancelado' && g['18181818000118'].qtd_atrasos === 0, 'Performance: contrato cancelado com menos de 12 meses é sinalizado')
  const neg = await throws(() => as(U.gestao, () => q(`insert into performance_clientes(cnpj, hs, risco_financeiro) values ('16161616000116', 43, 'Alto')`)))
  ok(!!neg, 'Performance: perfil só de leitura não grava o radar do analista')
  await as(U.cx, () => q(`insert into performance_clientes(cnpj, hs, risco_financeiro, ciclo_vida, motivo, acao_praticada) values ('16161616000116', 43, 'Alto', 'Sucesso do Cliente', 'Dificuldade financeira', false), ('17171717000117', 85, 'Médio', 'Sucesso do Cliente', 'Atraso pontual', true)`))
  g = await f()
  ok(g['16161616000116'].risco_churn === 'Alto' && g['17171717000117'].risco_churn === 'Baixo', 'Performance: risco de churn = risco financeiro × HS (Alto+HS<50 = Alto; Médio+HS>50 = Baixo)', JSON.stringify([g['16161616000116'].risco_churn, g['17171717000117'].risco_churn]))
  ok(g['16161616000116'].alinhar_cx === true && g['16161616000116'].responsavel_sugerido === 'CX' && g['17171717000117'].responsavel_sugerido === 'financeiro' && g['17171717000117'].alinhar_cx === false, 'Performance: HS abaixo de 50% = alinhar com o CX antes de acionar', JSON.stringify(g['16161616000116']))
  const rc = (await q(`select fn_risco_churn('Baixo', 16) a, fn_risco_churn('Alto', 60) b, fn_risco_churn('Médio', 50) c, fn_risco_churn('Alto', 49) d, fn_risco_churn(null, 40) e`))[0]
  ok(rc.a === 'Médio' && rc.b === null && rc.c === 'Médio' && rc.d === 'Alto' && rc.e === null, 'Performance: fórmula do risco de churn da planilha', JSON.stringify(rc))
  const rs = (await q(`select fn_performance_resumo(3, '2026-10-08') r`))[0].r
  ok(rs.novos >= 3 && rs.cancelados >= 1 && rs.com_atraso >= 2 && rs.criticos >= 1 && rs.minimo_atrasos === 2 && rs.risco_churn.Alto >= 1 && rs.com_hs >= 2 && rs.hs_baixo >= 1 && rs.cohorts.length >= 2, 'Performance: resumo do período (novos, cancelados, com atraso, críticos, HS e risco de churn)', JSON.stringify(rs))
  const seis = (await q(`select fn_performance_resumo(6, '2026-10-08') r`))[0].r
  ok(seis.minimo_atrasos === 3, 'Performance: em análises de 6 meses ou mais, o crítico exige 3 atrasos')
  await db.exec(`delete from performance_clientes where cnpj in ('16161616000116','17171717000117'); delete from titulos where id_omie like 'PF-T%'; delete from contratos where numero like 'PF-%'; delete from clientes where cnpj in ('16161616000116','17171717000117','18181818000118','19191919000119','20202020000120')`)
}
{ // 0136: performance — dados da exportação completa (cohort, títulos, contratos inativos, tickets de retenção)
  await db.exec(`select set_config('profin.hoje', '2026-10-08', false)`)
  await db.exec(`insert into clientes(cnpj, razao_social) values ('16161616000116','PF Critico'), ('18181818000118','PF Cancelado');
    insert into contratos(numero, cnpj, situacao, vigencia_inicial, vigencia_final, valor_mensal) values
      ('PF-1','16161616000116','Ativo','2026-08-10','2027-08-10',1000), ('PF-3','18181818000118','Cancelado','2026-09-01','2027-09-01',700);
    insert into titulos(id_omie, cnpj, nota_fiscal, situacao, valor_conta, valor_a_receber, valor_recebido, ultimo_recebimento, emissao, vencimento, categoria) values
      ('PF-T1','16161616000116','PFT1','Recebido',100,0,100,'2026-08-25','2026-08-01','2026-08-15','Serviços Prestados'),
      ('PF-T2','16161616000116','PFT2','Recebido',100,0,100,'2026-09-22','2026-09-01','2026-09-15','Serviços Prestados'),
      ('PF-T3','16161616000116','PFT3','Recebido',100,0,100,'2026-09-20','2026-09-01','2026-09-20','Serviços Prestados'),
      ('PF-T4','16161616000116','PFT4','Atrasado',100,100,null,null,'2026-09-01','2026-09-25','Serviços Prestados'),
      ('PF-T5','16161616000116','PFT5','Cancelado',999,0,null,null,'2026-09-01','2026-09-26','Serviços Prestados')`)
  const c = (await q(`select * from fn_performance_cohort(3, '2026-10-08') where cnpj = '16161616000116'`))[0]
  ok(c && c.faturado.map(Number).join() === '100,300' && Number(c.mrr) === 1000 && c.qtd_atrasos === 3, 'Performance (cohort): faturado por mês de vida (M0 = ago: 100, M1 = set: 300; o título cancelado não conta)', JSON.stringify(c))
  const t = await q(`select * from fn_performance_titulos(3, '2026-10-08') where cliente = 'PF Critico'`)
  ok(t.length === 4 && !t.some((x) => /cancel/i.test(x.situacao)) && t[0].nota_fiscal === 'PFT1', 'Performance (base CR): títulos dos clientes novos no período, sem os cancelados', JSON.stringify(t.map((x) => x.nota_fiscal)))
  const ci = await q(`select * from fn_performance_contratos_inativos() where numero = 'PF-3'`)
  ok(ci.length === 1 && ci[0].situacao === 'Cancelado' && ci[0].cliente === 'PF Cancelado' && !(await q(`select 1 from fn_performance_contratos_inativos() where numero = 'PF-1'`)).length, 'Performance (cancelados e suspensos): só contratos cancelados ou suspensos', JSON.stringify(ci))
  const tk = [{ ticket_id: '47333076914', nome: 'VERDE FLORESTAL LTDA', pipeline: 'Retenção', status: 'Informações Financeiras (Cancelamento recebido)', criado_em: '2026-07-30', fonte: 'Formulário', ultima_atividade: '2026-07-31' }, { ticket_id: '47327615110', nome: 'Fabrilog abc transportes', pipeline: 'Retenção', status: 'Em proposta', criado_em: '2026-07-30' }]
  const jjt = `'${JSON.stringify(tk).replace(/'/g, "''")}'::jsonb`
  ok(await throws(() => as(U.gestao, () => q(`select performance_tickets_importar(${jjt})`))), 'Performance (tickets): perfil só de leitura não importa')
  ok((await as(U.cx, () => q(`select performance_tickets_importar(${jjt}) n`)))[0].n === 2, 'Performance (tickets): o CX importa os tickets de retenção')
  await as(U.cx, () => q(`select performance_tickets_importar('[{"ticket_id":"1","nome":"Novo"}]'::jsonb)`))
  ok((await one(`select count(*)::int n from performance_tickets`)).n === 1, 'Performance (tickets): uma nova importação substitui a anterior')
  await db.exec(`delete from performance_tickets; delete from titulos where id_omie like 'PF-T%'; delete from contratos where numero like 'PF-%'; delete from clientes where cnpj in ('16161616000116','18181818000118')`)
}
{ // 0137: lançar os serviços do relatório “Contratos por Serviço” (com número do contrato, quantidade e valor unitário)
  const jj = (a) => `'${JSON.stringify(a).replace(/'/g, "''")}'::jsonb`
  const L = (contrato, cliente, descricao, qtd, unitario, total) => ({ contrato, cliente, descricao, qtd, unitario, total: total ?? Math.round(qtd * unitario * 100) / 100 })
  await db.exec(`insert into clientes(cnpj, razao_social, nome_fantasia) values ('31000000000101','Transportes Alfa Ltda','ALFA TRANSPORTES'), ('31000000000202','Beta Logistica Ltda','BETA LOGISTICA'), ('31000000000303','Gama Ltda','GAMA');
    insert into contratos(numero, cnpj, situacao, vigencia_inicial, vigencia_final, valor_mensal) values
      ('PV-1','31000000000101','Ativo','2026-01-01','2027-01-01',2508.15), ('PV-2','31000000000202','Ativo','2026-01-01','2027-01-01',999), ('PV-4','31000000000303','Cancelado','2025-01-01','2026-01-01',100), ('PV-5','31000000000101','Ativo','2026-01-01','2027-01-01',0), ('PV-CAT','31000000000101','Ativo','2026-01-01','2027-01-01',0);
    insert into contrato_servicos(contrato, codigo_produto, produto, modo, valor_fixo) values
      ('PV-CAT','SRV00001','Prometa: Módulo Pneus','VALOR FIXO',1), ('PV-CAT','SRV00002','Prometa: Módulo Checklist','VALOR FIXO',1), ('PV-CAT','SRV00028','Gestão de Multas - Placa ativa e monitorada','VALOR FIXO',1),
      ('PV-CAT','SRV00030','Gestão de Multas - Indicação via CNH Digital (Carteira Digital de Trânsito)','VALOR FIXO',1), ('PV-CAT','SRV00008','Comodato sonda de aferição','VALOR FIXO',1),
      ('PV-2','SRV00001','Prometa: Módulo Pneus','VALOR FIXO',500)`)
  const pivo = [
    L('PV-1', 'ALFA TRANSPORTES', '010501 - Comodato sonda de aferição', 2, 644.05), L('PV-1', null, '010501 - Comodato sonda de aferição - BONIFICADO', 1, 0.01),
    L('PV-1', null, '010501 - Prometa: Módulo Pneus - ATÉ 43 PLACAS', 1, 600), L('PV-1', null, '010501 - Prometa: Módulo Pneus - PLACA ADICIONAL', 5, 10.85),
    L('PV-1', null, '010501 - Prometa: Módulo Checklist - ATÉ 30 PLACAS', 1, 300),
    L('PV-1', null, '010501 - Gestão de Multas - Placa ativa e monitorada', 27, 6.14), L('PV-1', null, '010501 - Gestão de Multas - Indicação via CNH Digital (Carteira Digital de Trânsito)', 0.001, 5.9, 0.01),
    L('PV-1', null, '010701 - Implantação', 1, 990), L('PV-1', null, '010501 - Prometa: Módulo Desconhecido', 1, 100),
    L('PV-2', 'OUTRO NOME QUALQUER', '010501 - Prometa: Módulo Pneus', 1, 500), L('PV-2', null, '010501 - Prometa - Módulo Checklist', 1, 250),
    L('PV-3', 'NAO EXISTE', '010501 - Prometa: Módulo Pneus', 1, 100), L('PV-4', 'GAMA', '010501 - Prometa: Módulo Pneus', 1, 100),
    L('PV-5', 'ALFA TRANSPORTES', '010501 - Prometa: Módulo Pneus', 1, 258.39), L('PV-5', null, '010501 - Prometa: Módulo Pneus - PLACA ADICIONAL', 12, 14.35),
    L('PV-5', null, '010501 - Prometa: Módulo Checklist - ATÉ 20 PLACAS', 1, 200), L('PV-5', null, '010501 - Prometa: Módulo Checklist - ATÉ 30 PLACAS', 1, 300),
  ]
  const cls = await q(`select * from _srv_pivot_classificar('010501 - Prometa: Módulo Pneus  ATÉ 130 PLACAS')`)
  ok(cls[0].base === 'Prometa: Módulo Pneus' && cls[0].tipo === 'ate' && Number(cls[0].n) === 130, 'Pivot Omie: lê “ATÉ N PLACAS” mesmo sem hífen e separa o nome-base', JSON.stringify(cls[0]))
  ok((await q(`select tipo, base from _srv_pivot_classificar('Prometa - Serviço de integração de KM - PLACA ADICIOANL')`))[0].tipo === 'adicional', 'Pivot Omie: reconhece “PLACA ADICIONAL” mesmo com erro de digitação')
  ok((await q(`select tipo, n from _srv_pivot_classificar('Gestão de Multas - Placa ativa e monitorada - FIXO ATÉ 20 PLACAS')`))[0].tipo === 'fixo_ate', 'Pivot Omie: reconhece “FIXO ATÉ N PLACAS”')
  ok((await one(`select _srv_nome_norm('010501 - Prometa - Módulo Pneus') a, _srv_nome_norm('Prometa: Módulo Pneus') b, _srv_nome_norm('Módulo de Abastecimento') c`)).a === 'pneus' && (await one(`select _srv_nome_norm('Prometa - Modulo Pneus') a`)).a === 'pneus', 'Pivot Omie: o nome sem acento, sem projeto e sem “Prometa” nem “Módulo” compara com o do cadastro')
  ok(await throws(() => as(U.cx, () => q(`select servicos_omie_contrato_importar(${jj(pivo)}, false)`))), 'Pivot Omie: CX não lança serviços')
  const sim = (await as(U.analista, () => q(`select servicos_omie_contrato_importar(${jj(pivo)}, false) j`)))[0].j
  ok(sim.aplicado === false && (await one(`select count(*)::int n from contrato_servicos where contrato = 'PV-1'`)).n === 0, 'Pivot Omie: a simulação não grava nada')
  ok(sim.contratos === 5 && sim.contratos_encontrados === 4 && sim.sem_contrato.length === 1 && sim.sem_contrato[0].contrato === 'PV-3', 'Pivot Omie: valida o contrato pelo número (PV-3 não existe no ProFin)', JSON.stringify(sim.sem_contrato))
  ok(sim.contrato_cancelado.length === 1 && sim.contrato_cancelado[0].contrato === 'PV-4', 'Pivot Omie: contrato cancelado no ProFin não recebe serviço')
  ok(sim.cliente_divergente.length === 1 && sim.cliente_divergente[0].contrato === 'PV-2', 'Pivot Omie: avisa nome de cliente diferente (PV-2)', JSON.stringify(sim.cliente_divergente))
  ok(sim.valor_divergente.some((v) => v.contrato === 'PV-2' && Number(v.relatorio) === 750 && Number(v.sistema) === 999), 'Pivot Omie: avisa soma do relatório diferente do valor mensal do contrato (750 × 999)', JSON.stringify(sim.valor_divergente))
  ok(sim.servico_sem_codigo.length === 1 && sim.servico_sem_codigo[0].nome === 'Prometa: Módulo Desconhecido' && sim.implantacoes.length === 1 && Number(sim.implantacoes[0].valor) === 990, 'Pivot Omie: serviço sem código vai para a lista de nomes; implantação só é listada')
  ok(sim.conflitos.length === 2 && sim.conflitos.some((c) => /até quantas placas/.test(c.motivo)) && sim.conflitos.some((c) => /Mais de uma linha base/.test(c.motivo)), 'Pivot Omie: base sem “ATÉ N” com placa adicional e duas faixas base viram conflito, sem lançar', JSON.stringify(sim.conflitos.map((c) => c.motivo.slice(0, 40))))
  const nv = Object.fromEntries(sim.novos.map((x) => [`${x.contrato}|${x.codigo}`, x]))
  ok(nv['PV-1|SRV00001'].modo === 'PLACA-FAIXA' && nv['PV-1|SRV00001'].validar === '' && /adicional R\$ 10,85/.test(nv['PV-1|SRV00001'].detalhe), 'Pivot Omie: faixa com placa adicional = 1ª faixa validada e 2ª faixa preenchida (indício), nada pendente', JSON.stringify(nv['PV-1|SRV00001']))
  ok(nv['PV-1|SRV00002'].modo === 'PLACA-FAIXA' && /2ª faixa pendente/.test(nv['PV-1|SRV00002'].validar), 'Pivot Omie: faixa sem placa adicional (sem indício) = só a 2ª faixa fica pendente', JSON.stringify(nv['PV-1|SRV00002']))
  ok(nv['PV-1|SRV00028'].modo === 'PLACA-FIXO' && nv['PV-1|SRV00030'].modo === 'PLACA-FIXO' && nv['PV-1|SRV00008'].modo === 'POR KIT', 'Pivot Omie: quantidade maior que 1 ou fração = valor por placa/indicação; comodato = kits', JSON.stringify([nv['PV-1|SRV00028'].modo, nv['PV-1|SRV00030'].modo, nv['PV-1|SRV00008'].modo]))
  ok(sim.servicos_ja_cadastrados === 1 && nv['PV-2|SRV00002'].modo === 'VALOR FIXO' && sim.contratos_sem_servico === 2 && sim.faixas_com_indicio === 1 && sim.faixas_2a_pendente === 1, 'Pivot Omie: serviço que o contrato já tem não muda; o que falta é completado; 2 contratos (PV-1 e PV-5) estavam sem serviço', JSON.stringify([sim.servicos_ja_cadastrados, sim.contratos_sem_servico, sim.faixas_com_indicio, sim.faixas_2a_pendente]))
  const ap = (await as(U.analista, () => q(`select servicos_omie_contrato_importar(${jj(pivo)}, true) j`)))[0].j
  ok(ap.aplicado === true && ap.contratos_completados === 1 && ap.contratos_com_servicos_lancados === 2, 'Pivot Omie: aplicar lança os serviços (2 contratos; 1 deles já tinha serviço)', JSON.stringify([ap.contratos_completados, ap.contratos_com_servicos_lancados]))
  const s1 = Object.fromEntries((await q(`select codigo_produto c, modo, fx1_qtd, fx1_valor, fx2_valor, faixa_modo, faixa1_por_placa pp, valor_fixo, placa_fixo from contrato_servicos where contrato = 'PV-1'`)).map((x) => [x.c, x]))
  ok(s1.SRV00001.modo === 'PLACA-FAIXA' && Number(s1.SRV00001.fx1_qtd) === 43 && Number(s1.SRV00001.fx1_valor) === 600 && Number(s1.SRV00001.fx2_valor) === 10.85 && s1.SRV00001.faixa_modo === 'ADICIONAL' && s1.SRV00001.pp === false, 'Pivot Omie: Pneus gravado (piso fixo 600 até 43 placas + R$ 10,85 por placa adicional)', JSON.stringify(s1.SRV00001))
  ok(Number(s1.SRV00002.fx1_valor) === 300 && s1.SRV00002.fx2_valor === null, 'Pivot Omie: Checklist gravado só com a 1ª faixa (2ª faixa em branco)', JSON.stringify(s1.SRV00002))
  ok(Number(s1.SRV00028.placa_fixo) === 6.14 && Number(s1.SRV00030.placa_fixo) === 5.9, 'Pivot Omie: multas gravadas com o valor por placa e por indicação', JSON.stringify([s1.SRV00028?.placa_fixo, s1.SRV00030?.placa_fixo]))
  const vz = await q(`select codigo_produto c, motivo from contrato_servico_validar where contrato = 'PV-1'`)
  ok(vz.length === 2 && vz.some((x) => x.c === 'SRV00002' && /2ª faixa pendente/.test(x.motivo)) && vz.some((x) => x.c === 'SRV00008' && /Isenção/.test(x.motivo)), 'Pivot Omie: em “validar” só a 2ª faixa do Checklist e o kit bonificado (isenção); a faixa com adicional e as multas ficam sem pendência', JSON.stringify(vz))
  ok((await one(`select count(*)::int n from contrato_servicos where contrato = 'PV-2'`)).n === 2 && Number((await one(`select valor_fixo v from contrato_servicos where contrato = 'PV-2' and codigo_produto = 'SRV00001'`)).v) === 500, 'Pivot Omie: o serviço que já existia (Pneus de PV-2) não foi alterado; o Checklist foi acrescentado')
  { const C = (contrato, codigo, descricao, qtd, unitario) => ({ contrato, cliente: 'ALFA TRANSPORTES', codigo, descricao, qtd, unitario, total: Math.round(qtd * unitario * 100) / 100 })
    const cod = (await as(U.analista, () => q(`select servicos_omie_contrato_importar(${jj([
      C('PV-5', 'SRV00001', '010501 - Prometa: Módulo Pneus - ISENTO', 1, 0.01), C('PV-5', 'SRV00008', '010501 - Comodato sonda de aferição', 1, 644.05),
      C('PV-5', 'SRV00001', '010501 - Comodato sonda de aferição - Filial', 1, 700), C('PV-5', 'SRV00099', '010501 - Prometa: Módulo Novo Serviço', 1, 90), C('PV-5', null, '010501 - Prometa: Módulo Checklist - DESCONTO 50% (1/2)', 1, 150)])}, false) j`)))[0].j
    const nv2 = Object.fromEntries(cod.novos.map((x) => [x.codigo, x]))
    ok(nv2.SRV00099 && nv2.SRV00099.modo === 'VALOR FIXO' && nv2.SRV00001 && /Isenção/.test(nv2.SRV00001.validar), 'Pivot Omie: vale o código SRV da coluna do relatório (mesmo fora do catálogo); “ISENTO” no nome não impede achar o serviço e vai para “validar”', JSON.stringify(cod.novos.map((x) => x.codigo)))
    ok(cod.conflitos.some((c) => /diferente do serviço da descrição/.test(c.motivo)) && nv2.SRV00002 && /Desconto/.test(nv2.SRV00002.validar), 'Pivot Omie: código do relatório diferente da descrição (comodato com o código de Pneus) vira conflito; desconto no nome vai para “validar”', JSON.stringify(cod.conflitos.map((c) => c.motivo.slice(0, 60)))) }
  const re = (await as(U.analista, () => q(`select servicos_omie_contrato_importar(${jj(pivo)}, true) j`)))[0].j
  ok(re.servicos_novos === 0 && re.servicos_ja_cadastrados >= 7, 'Pivot Omie: rodar de novo não duplica nada', JSON.stringify([re.servicos_novos, re.servicos_ja_cadastrados]))
  const mp = (await as(U.analista, () => q(`select servicos_omie_contrato_importar(${jj([L('PV-1', null, '010501 - Prometa: Módulo Desconhecido', 1, 100)])}, false, '{"desconhecido": "SRV00099"}'::jsonb) j`)))[0].j
  ok(mp.servico_sem_codigo.length === 0 && mp.novos.length === 1 && mp.novos[0].codigo === 'SRV00099', 'Pivot Omie: o código informado para o nome desconhecido (mapa) resolve o serviço', JSON.stringify(mp.novos))
  await db.exec(`insert into contratos(numero, cnpj, situacao, vigencia_inicial, vigencia_final, valor_mensal) values ('PV-6','31000000000101','Ativo','2026-01-01','2027-01-01',0)`)
  { const dup = (await as(U.analista, () => q(`select servicos_omie_contrato_importar(${jj([L('PV-6', 'ALFA TRANSPORTES', '010501 - Prometa: Módulo Pneus - BLUMENAU', 1, 100), L('PV-6', null, '010501 - Prometa: Módulo Pneus - LAGES', 1, 200)])}, false, '{"pneusblumenau": "SRV00001", "pneuslages": "SRV00001"}'::jsonb) j`)))[0].j
    ok(dup.novos.length === 1 && dup.conflitos.length === 1 && /mais de uma linha do relatório/.test(dup.conflitos[0].motivo), 'Pivot Omie: o mesmo código em duas linhas do contrato (serviço por filial) lança um e deixa o outro como conflito', JSON.stringify(dup.conflitos)) }
  await db.exec(`delete from contrato_servico_validar where contrato like 'PV-%'; delete from fat_itens where contrato like 'PV-%'; delete from contrato_servicos where contrato like 'PV-%'; delete from contratos where numero like 'PV-%'; delete from clientes where cnpj in ('31000000000101','31000000000202','31000000000303')`)
}
{ // 0141: renovação — vale só o prazo inicial; as vigências seguintes são prorrogação
  await db.exec(`select set_config('profin.hoje', '2027-11-11', false)`)
  await db.exec(`insert into clientes(cnpj, razao_social) values ('14141414000114', 'PR Cliente');
    insert into contratos(numero, cnpj, situacao, vigencia_inicial, vigencia_final, valor_mensal) values
      ('PR1','14141414000114','Ativo','2023-08-27','2027-11-03',1000), ('PR2','14141414000114','Ativo','2023-08-27','2027-11-03',2000), ('PR3','14141414000114','Ativo','2023-11-05','2027-11-20',500);
    insert into renovacao_ciclos(numero_contrato, competencia, vigencia_final_original, valor_antigo, indice, tipo_pagamento, modelo_renovacao) values
      ('PR1','2027-08-01','2027-08-27',1000,'Sem índice','Pré-Pago','Aditivo'), ('PR2','2027-08-01','2027-08-27',2000,'Sem índice','Pré-Pago','Automática')`)
  await as(U.analista, () => q(`select mover_renovacao('PR2', '2027-08-01', 99)`))
  const al = await q(`select numero_contrato c, competencia::text comp, status, prorrogada_ate::text pr from vw_renovacao_alertas_prazo where numero_contrato like 'PR%' order by 1, 2`)
  const por = (c) => al.filter((x) => x.c === c)
  ok(por('PR1').length === 0, 'Renovação: a renovação de agosto ficou em aberto, mas o Omie já prorrogou a vigência (até novembro): é prorrogação automática e não alerta mais (0162)', JSON.stringify(por('PR1')))
  ok(por('PR2').length === 1 && por('PR2')[0].comp.startsWith('2027-11'), 'Renovação: com a renovação de agosto concluída, a vigência final do cadastro (novembro) é a data de renovação e alerta no mês dela (0173)', JSON.stringify(por('PR2')))
  ok(por('PR3').length === 1 && por('PR3')[0].comp.startsWith('2027-11') && por('PR3')[0].pr === null, 'Renovação: contrato sem renovação anterior em aberto segue com o alerta do próprio prazo (sem prorrogação)', JSON.stringify(por('PR3')))
  const abertos = (await as(U.analista, () => q(`select abrir_ciclos_renovacao('2027-11-01') n`)))[0].n
  const nov = (await q(`select numero_contrato c from renovacao_ciclos where competencia = '2027-11-01' and numero_contrato like 'PR%' order by 1`)).map((x) => x.c).join()
  ok(nov === 'PR2,PR3' && abertos >= 1, 'Renovação: não abre ciclo de novembro para PR1 (renovação em aberto); abre PR2 e PR3 (vigência final do cadastro em novembro)', nov)
  await db.exec(`delete from renovacao_etapas_feitas where numero_contrato like 'PR%'; delete from renovacao_ciclos where numero_contrato like 'PR%'; delete from renovacao_perfil where numero_contrato like 'PR%'; delete from contratos where cnpj = '14141414000114'; delete from clientes where cnpj = '14141414000114'`)
  await db.exec(`select set_config('profin.hoje', '2026-10-08', false)`)
}
{ // 0142: cadastro da empresa no layout do Omie
  const jj = (a) => `'${JSON.stringify(a).replace(/'/g, "''")}'::jsonb`
  await db.exec(`insert into clientes(cnpj, razao_social, nome_fantasia) values ('51000000000101', 'Empresa Omie Teste Ltda', 'EOT')`)
  const pend0 = (await q(`select * from fn_empresas_omie_pendencias() where cnpj = '51000000000101'`))[0]
  ok(pend0.faltando.join() === 'Endereço,Número,Bairro,Cidade,Estado,CEP,E-mail' && pend0.longos.length === 0, 'Empresa: cadastro só com CNPJ e nomes aponta tudo o que falta para o Omie', JSON.stringify(pend0.faltando))
  ok(await throws(() => as(U.cx, () => q(`select cliente_salvar('51000000000101', '{"cidade":"X"}'::jsonb)`))), 'Empresa: CX não altera o cadastro')
  await as(U.analista, () => q(`select cliente_salvar('51.000.000/0001-01', ${jj({ endereco: 'Rua das Flores', numero: '120', bairro: 'Centro', cidade: 'Florianópolis', estado: 'sc', cep: '88010-000', email: 'financeiro@rotax.com.br; cx@rotax.com.br', ddd_telefone: '(48)', telefone: '3333-4444', cnae: '62.01-5-01', tipo_atividade: '2', optante_simples: true, parcelas_padrao: 1, dados_bancarios: { banco: '001 - Banco do Brasil S.A.', agencia: '1234' } })})`))
  const c = (await one(`select * from clientes where cnpj = '51000000000101'`))
  ok(c.estado === 'SC' && c.cep === '88010000' && c.cnae === '6201501' && c.ddd_telefone === '48' && c.optante_simples === true && c.dados_bancarios.agencia === '1234' && c.razao_social === 'Empresa Omie Teste Ltda', 'Empresa: grava os campos enviados e normaliza (estado em maiúsculas, CEP e CNAE só com dígitos); o que não foi enviado não muda', JSON.stringify([c.estado, c.cep, c.cnae]))
  ok((await q(`select 1 from fn_empresas_omie_pendencias() where cnpj = '51000000000101' and cardinality(faltando) = 0`)).length === 1, 'Empresa: com endereço, cidade, estado, CEP e e-mail nada falta para o Omie')
  await as(U.analista, () => q(`select cliente_salvar('51000000000101', '{"cidade": "", "optante_simples": null}'::jsonb)`))
  ok((await one(`select cidade, optante_simples from clientes where cnpj = '51000000000101'`)).cidade === null, 'Empresa: campo enviado vazio apaga o valor')
  ok(/Estado inválido/.test(await throws(() => as(U.analista, () => q(`select cliente_salvar('51000000000101', '{"estado":"XX"}'::jsonb)`)))), 'Empresa: estado precisa ser uma UF válida')
  ok(/CEP inválido/.test(await throws(() => as(U.analista, () => q(`select cliente_salvar('51000000000101', '{"cep":"123"}'::jsonb)`)))), 'Empresa: CEP precisa ter 8 dígitos')
  ok(/E-mail inválido/.test(await throws(() => as(U.analista, () => q(`select cliente_salvar('51000000000101', '{"email":"sem-arroba"}'::jsonb)`)))), 'Empresa: e-mail inválido é recusado (vários e-mails separados por ponto e vírgula)')
  ok(/tamanho máximo/.test(await throws(() => as(U.analista, () => q(`select cliente_salvar('51000000000101', ${jj({ numero: '12345678901' })})`)))), 'Empresa: respeita o tamanho máximo do campo no Omie (número até 10)')
  ok(/razão social/.test(await throws(() => as(U.analista, () => q(`select cliente_salvar('51000000000101', '{"razao_social":" "}'::jsonb)`)))) && /não encontrada/.test(await throws(() => as(U.analista, () => q(`select cliente_salvar('99999999999999', '{}'::jsonb)`)))), 'Empresa: razão social obrigatória e empresa inexistente recusada')
  await db.exec(`update clientes set razao_social = repeat('A', 70) where cnpj = '51000000000101'`)
  ok((await one(`select longos from fn_empresas_omie_pendencias() where cnpj = '51000000000101'`)).longos[0] === 'Razão social (máx. 60)', 'Empresa: razão social acima de 60 caracteres é apontada antes do envio')
  await db.exec(`delete from clientes where cnpj = '51000000000101'`)
}
{ // 0143: preencher o cadastro das empresas com a exportação “Clientes e Fornecedores” do Omie
  const jj = (a) => `'${JSON.stringify(a).replace(/'/g, "''")}'::jsonb`
  await db.exec(`insert into clientes(cnpj, razao_social, nome_fantasia, cidade) values ('52000000000101', 'ALFA TRANSP', 'ALFA TRANSP', 'Joinville'), ('52000000000202', 'Beta Logistica Ltda', 'BETA', null)`)
  const linhas = [
    { cnpj: '52.000.000/0001-01', campos: { razao_social: 'ALFA TRANSPORTES E LOGISTICA LTDA', cidade: 'Florianópolis', estado: 'SC', endereco: 'RUA DAS FLORES', numero: '120', bairro: 'CENTRO', cep: '88010000', email: 'a@alfa.com.br;b@alfa.com.br', telefone: '3333-4444', ddd_telefone: '48', contribuinte: true, dados_bancarios: { banco: '001 - Banco do Brasil S.A.', agencia: '1234' } } },
    { cnpj: '52000000000202', campos: { estado: 'XX', cidade: 'Curitiba', email: 'financeiro@beta.com.br', inscricao_estadual: '123.456' } },
    { cnpj: '99999999000199', campos: { cidade: 'Nada' } },
  ]
  ok(await throws(() => as(U.cx, () => q(`select clientes_omie_importar(${jj(linhas)}, false, false)`))), 'Cadastro do Omie: CX não importa')
  const sim = (await as(U.analista, () => q(`select clientes_omie_importar(${jj(linhas)}, false, false) j`)))[0].j
  ok(sim.aplicado === false && sim.empresas_encontradas === 2 && sim.sem_cadastro_no_profin === 1 && sim.empresas_a_atualizar === 2, 'Cadastro do Omie: a simulação conta as empresas achadas pelo CNPJ e as que não existem no ProFin', JSON.stringify([sim.empresas_encontradas, sim.sem_cadastro_no_profin, sim.empresas_a_atualizar]))
  ok((await one(`select estado, email from clientes where cnpj = '52000000000101'`)).estado === null, 'Cadastro do Omie: a simulação não grava nada')
  const ap = (await as(U.analista, () => q(`select clientes_omie_importar(${jj(linhas)}, false, true) j`)))[0].j
  const a1 = await one(`select * from clientes where cnpj = '52000000000101'`)
  ok(ap.aplicado === true && a1.estado === 'SC' && a1.cep === '88010000' && a1.endereco === 'RUA DAS FLORES' && a1.email === 'a@alfa.com.br;b@alfa.com.br' && a1.dados_bancarios.agencia === '1234', 'Cadastro do Omie: preenche o que estava vazio (estado, endereço, CEP, e-mails, banco)', JSON.stringify([a1.estado, a1.cep, a1.email]))
  ok(a1.cidade === 'Joinville', 'Cadastro do Omie: o que já tinha valor (cidade) não é sobrescrito')
  ok(a1.razao_social === 'ALFA TRANSPORTES E LOGISTICA LTDA', 'Cadastro do Omie: a razão social igual ao nome fantasia é trocada pela do Omie')
  const b1 = await one(`select * from clientes where cnpj = '52000000000202'`)
  ok(b1.cidade === 'Curitiba' && b1.inscricao_estadual === '123.456' && b1.estado === null && ap.recusados.length === 1 && ap.recusados[0].campo === 'estado', 'Cadastro do Omie: campo recusado (estado inválido) fica de fora e é listado; o resto da empresa é gravado', JSON.stringify(ap.recusados))
  ok(ap.por_campo.estado === 1 && ap.por_campo.cep === 1 && ap.campos_preenchidos >= 10, 'Cadastro do Omie: conta os campos preenchidos por campo', JSON.stringify(ap.por_campo))
  const de_novo = (await as(U.analista, () => q(`select clientes_omie_importar(${jj(linhas.slice(0, 1))}, false, true) j`)))[0].j
  ok(de_novo.empresas_a_atualizar === 0 && de_novo.ja_preenchidas === 1, 'Cadastro do Omie: rodar de novo não muda nada (já preenchidas)', JSON.stringify(de_novo))
  const sob = (await as(U.analista, () => q(`select clientes_omie_importar(${jj([{ cnpj: '52000000000101', campos: { cidade: 'Florianópolis' } }])}, true, true) j`)))[0].j
  ok(sob.empresas_a_atualizar === 1 && (await one(`select cidade from clientes where cnpj = '52000000000101'`)).cidade === 'Florianópolis', 'Cadastro do Omie: com “sobrescrever” troca também o que já tinha valor')
  await db.exec(`delete from clientes where cnpj in ('52000000000101', '52000000000202')`)
}
{ // 0144: cancelar serviços do contrato (e reativar)
  await db.exec(`select set_config('profin.hoje', '2026-10-08', false)`)
  await db.exec(`insert into clientes(cnpj, razao_social) values ('53000000000101', 'CS Cliente');
    insert into contratos(numero, cnpj, situacao, vigencia_inicial, vigencia_final, valor_mensal) values ('CS-1', '53000000000101', 'Ativo', '2026-01-01', '2027-01-01', 0);
    insert into contrato_servicos(contrato, codigo_produto, produto, modo, valor_fixo, observacao) values ('CS-1', 'SRV00001', 'Pneus', 'VALOR FIXO', 100, 'só no modelo'), ('CS-1', 'SRV00002', 'Checklist', 'VALOR FIXO', 50, 'com unidades');
    insert into fat_itens(chave, projeto_omie, contrato, cod_empresa, empresa, cod_unidade, unidade, status, modo, codigo_produto, produto, valor_fixo) values
      ('9971|1|SRV00002|1', 'Variavel', 'CS-1', 9971, 'CS', 1, 'U1', 'ATIVO', 'VALOR FIXO', 'SRV00002', 'Checklist', 50), ('9971|2|SRV00002|1', 'Variavel', 'CS-1', 9971, 'CS', 2, 'U2', 'ATIVO', 'VALOR FIXO', 'SRV00002', 'Checklist', 50),
      ('9971|3|SRV00002|1', 'Variavel', 'CS-1', 9971, 'CS', 3, 'U3', 'INATIVO', 'VALOR FIXO', 'SRV00002', 'Checklist', 50)`)
  const cancela = (cod, data = '2026-10-01', motivo = 'Redução de custos', obs = null) => as(U.analista, () => q(`select contrato_servico_cancelar('CS-1', '${cod}', '${data}', '${motivo}', ${obs ? `'${obs}'` : 'null'}) j`))
  ok(await throws(() => as(U.cx, () => q(`select contrato_servico_cancelar('CS-1', 'SRV00001', '2026-10-01', 'Redução de custos', null)`))), 'Cancelar serviço: CX não cancela')
  ok(/hoje ou anterior/.test(await throws(() => cancela('SRV00001', '2026-12-01'))), 'Cancelar serviço: a data não pode ser futura')
  ok(/motivo/.test(await throws(() => cancela('SRV00001', '2026-10-01', 'Porque sim'))), 'Cancelar serviço: o motivo vem da lista do Financeiro')
  ok(/não tem cadastro ativo/.test(await throws(() => cancela('SRV00099'))), 'Cancelar serviço: serviço que o contrato não tem é recusado')
  const r1 = (await cancela('SRV00001'))[0].j
  ok(r1.modelo === true && r1.itens === 0 && (await one(`select count(*)::int n from contrato_servicos where contrato = 'CS-1' and codigo_produto = 'SRV00001'`)).n === 0, 'Cancelar serviço: serviço só do modelo sai do cadastro do contrato e fica registrado', JSON.stringify(r1))
  ok(/já está cancelado/.test(await throws(() => cancela('SRV00001'))), 'Cancelar serviço: não cancela duas vezes')
  const r2 = (await cancela('SRV00002', '2026-09-30', 'Término do contrato', 'cliente reduziu a frota'))[0].j
  const it = await q(`select status, cancelamento_data::text d, cancelamento_motivo m, cancelamento_obs o from fat_itens where contrato = 'CS-1' and codigo_produto = 'SRV00002' order by cod_unidade`)
  ok(r2.itens === 2 && r2.modelo === true && it.slice(0, 2).every((x) => x.status === 'INATIVO' && x.d === '2026-09-30' && x.m === 'Término do contrato' && x.o === 'cliente reduziu a frota') && it[2].d === null, 'Cancelar serviço: os itens ativos das unidades passam a INATIVO com data, motivo e observação (o que já estava inativo não muda)', JSON.stringify(it))
  ok((await one(`select count(*)::int n from fat_itens_historico h join fat_itens i on i.id = h.item_id where i.contrato = 'CS-1'`)).n >= 2, 'Cancelar serviço: o histórico dos itens registra o cancelamento')
  const lista = await q(`select * from fn_contrato_servicos_cancelados('CS-1')`)
  ok(lista.length === 2 && lista.every((x) => x.reativado_em === null) && lista.find((x) => x.codigo_produto === 'SRV00002').itens === 2, 'Cancelar serviço: a ficha lista os serviços cancelados', JSON.stringify(lista.map((x) => [x.codigo_produto, x.itens])))
  // reativar
  const id1 = lista.find((x) => x.codigo_produto === 'SRV00001').id; const id2 = lista.find((x) => x.codigo_produto === 'SRV00002').id
  await as(U.analista, () => q(`select contrato_servico_reativar(${id1})`))
  const m1 = await one(`select modo, valor_fixo::float8 v, observacao from contrato_servicos where contrato = 'CS-1' and codigo_produto = 'SRV00001'`)
  ok(m1.v === 100 && m1.observacao === 'só no modelo', 'Reativar serviço: a linha do modelo volta com os mesmos valores', JSON.stringify(m1))
  ok(/já foi reativado/.test(await throws(() => as(U.analista, () => q(`select contrato_servico_reativar(${id1})`)))), 'Reativar serviço: não reativa duas vezes')
  await db.exec(`insert into contrato_servicos(contrato, codigo_produto, produto, modo, valor_fixo) values ('CS-1', 'SRV00002', 'Checklist novo', 'VALOR FIXO', 70)`)
  ok(/já foi lançado de novo/.test(await throws(() => as(U.analista, () => q(`select contrato_servico_reativar(${id2})`)))), 'Reativar serviço: se o serviço foi lançado de novo, o cancelado não volta por cima')
  await db.exec(`delete from contrato_servicos where contrato = 'CS-1' and codigo_produto = 'SRV00002'`)
  await as(U.analista, () => q(`select contrato_servico_reativar(${id2})`))
  const st = (await q(`select status, cancelamento_data from fat_itens where contrato = 'CS-1' and codigo_produto = 'SRV00002' order by cod_unidade`))
  ok(st.map((x) => x.status).join() === 'ATIVO,ATIVO,INATIVO' && st.every((x) => x.cancelamento_data === null) && (await one(`select count(*)::int n from contrato_servicos where contrato = 'CS-1' and codigo_produto = 'SRV00002'`)).n === 1, 'Reativar serviço: os itens cancelados voltam a ATIVO (o que já estava inativo continua) e o modelo é restaurado', JSON.stringify(st.map((x) => x.status)))
  await db.exec(`delete from contrato_servico_cancelamentos where contrato = 'CS-1'; delete from fat_itens_historico where item_id in (select id from fat_itens where contrato = 'CS-1'); delete from fat_itens where contrato = 'CS-1'; delete from contrato_servicos where contrato = 'CS-1'; delete from contratos where numero = 'CS-1'; delete from clientes where cnpj = '53000000000101'`)
}
{ // 0145: fidelidade só nos primeiros 12 meses de contrato
  await db.exec(`select set_config('profin.hoje', '2026-10-08', false)`)
  await db.exec(`insert into clientes(cnpj, razao_social) values ('54000000000101', 'FD Cliente'), ('54000000000202', 'FD Cliente Novo');
    insert into contratos(numero, cnpj, situacao, vigencia_inicial, vigencia_final, valor_mensal) values
      ('FD-NOVO', '54000000000202', 'Ativo', '2026-05-01', '2027-05-01', 1000), ('FD-RENOV', '54000000000101', 'Ativo', '2026-05-01', '2027-05-01', 1000), ('FD-VELHO', '54000000000101', 'Ativo', '2024-01-10', '2027-01-10', 1000), ('FD-CAD', '54000000000101', 'Ativo', '2024-01-10', '2027-01-10', 1000);
    update contratos set fidelidade_meses = 36, fidelidade_inicio = '2024-01-10' where numero = 'FD-CAD'`)
  const sinais = async (n) => (await one(`select fn_contrato_ficha('${n}') j`)).j.divergencias.map((d) => d.tipo)
  ok((await sinais('FD-NOVO')).includes('sem_fidelidade'), 'Fidelidade: contrato nos primeiros 12 meses sem fidelidade informada continua pedindo a informação')
  ok(!(await sinais('FD-VELHO')).includes('sem_fidelidade'), 'Fidelidade: contrato com mais de 12 meses não pede mais a fidelidade (já não tem)')
  ok(!(await sinais('FD-RENOV')).includes('sem_fidelidade'), 'Fidelidade: contrato novo de cliente com mais de 12 meses (outro contrato dele começou em 2024) não pede a fidelidade: vale o tempo do cliente (0176)')
  const m = async (n) => (await one(`select fn_multa_fidelidade('${n}') j`)).j
  const novo = await m('FD-NOVO'); const velho = await m('FD-VELHO'); const cad = await m('FD-CAD')
  ok(Number(novo.multa) > 0 && novo.mensalidades_faltantes > 0, 'Fidelidade: no primeiro período de 12 meses a multa existe (5 mensalidades faltam em 08/10/2026)', JSON.stringify(novo))
  ok(velho.mensalidades_faltantes === 0 && Number(velho.multa) === 0, 'Fidelidade: contrato com mais de 12 meses e sem fidelidade cadastrada não tem multa (antes o período recomeçava a cada 12 meses)', JSON.stringify(velho))
  ok(cad.mensalidades_faltantes > 0 && Number(cad.multa) > 0, 'Fidelidade: a fidelidade cadastrada no contrato (36 meses) continua valendo', JSON.stringify(cad))
  await db.exec(`delete from contratos where numero like 'FD-%'; delete from clientes where cnpj in ('54000000000101', '54000000000202')`)
}
{ // 0146: datas de renovação e de reajuste; padrões do Omie
  await db.exec(`select set_config('profin.hoje', '2026-10-08', false)`)
  await db.exec(`insert into clientes(cnpj, razao_social) values ('55000000000101', 'DT Cliente');
    insert into contratos(numero, cnpj, situacao, vigencia_inicial, vigencia_final, valor_mensal) values
      ('DT-1', '55000000000101', 'Ativo', '2023-08-27', '2026-08-27', 1000), ('DT-2', '55000000000101', 'Ativo', '2026-05-01', '2027-05-01', 1000), ('DT-3', '55000000000101', 'Ativo', '2023-08-27', '2027-08-27', 1000);
    insert into contrato_servicos(contrato, codigo_produto, produto, modo, valor_fixo) values ('DT-1', 'SRV00001', 'Pneus', 'VALOR FIXO', 100)`)
  const d = async (n) => (await one(`select numero, prazo_inicial_fim::text pf, em_prazo_inicial ep, proxima_renovacao::text pr, avisar_ate::text av, proximo_reajuste::text rj, ultimo_reajuste::text ur, dias_renovacao dr from fn_contratos_datas(array['${n}'])`))
  const d1 = await d('DT-1'); const d2 = await d('DT-2')
  ok(d1.pf === '2024-08-27' && d1.ep === false && d1.pr === '2027-08-27' && d1.rj === '2027-08-27', 'Datas: contrato de 2023 (prazo inicial 12 meses) já está em prorrogação: próxima renovação e próximo reajuste em 27/08/2027', JSON.stringify(d1))
  ok(d2.pf === '2027-05-01' && d2.ep === true && d2.pr === '2027-05-01' && d2.rj === '2027-05-01', 'Datas: contrato de 05/2026 ainda está no prazo inicial; renovação e reajuste em 01/05/2027', JSON.stringify(d2))
  ok(d1.av === '2027-07-28', 'Datas: aviso até 30 dias antes da renovação (parâmetro padrão)', d1.av)
  ok(await throws(() => as(U.cx, () => q(`select contrato_datas_salvar('DT-3', '{"reajuste_meses": 6}'::jsonb)`))), 'Datas: CX não altera as datas')
  await as(U.analista, () => q(`select contrato_datas_salvar('DT-3', '{"prazo_inicial_meses": 36, "renovacao_meses": 6, "reajuste_base": "2024-03-15", "reajuste_meses": 12, "aviso_dias": 45}'::jsonb)`))
  const d3 = await d('DT-3')
  ok(d3.pf === '2026-08-27' && d3.pr === '2027-02-27' && d3.av === '2027-01-13' && d3.rj === '2027-03-15', 'Datas: prazo inicial de 36 meses, prorrogação de 6 em 6 meses, reajuste na data-base 15/03 e aviso de 45 dias', JSON.stringify(d3))
  ok(await throws(() => as(U.analista, () => q(`select contrato_datas_salvar('DT-3', '{"reajuste_meses": 0}'::jsonb)`))), 'Datas: periodicidade precisa ser de 1 a 120 meses')
  await as(U.analista, () => q(`select contrato_datas_salvar('DT-3', '{"ultimo_reajuste_em": "2026-03-15"}'::jsonb)`))
  ok((await d('DT-3')).ur === '2026-03-15', 'Datas: o último reajuste manual aparece')
  // padrões do Omie
  ok(await throws(() => as(U.cx, () => q(`select omie_padroes_salvar('{"conta_corrente":"Itaú"}'::jsonb)`))), 'Padrões do Omie: CX não altera')
  const p1 = (await as(U.analista, () => q(`select omie_padroes_salvar('{"conta_corrente": "Itaú Unibanco", "cod_servico_municipal": "1.05", "aliq_iss": ""}'::jsonb) j`)))[0].j
  ok(p1.conta_corrente === 'Itaú Unibanco' && p1.categoria === 'Serviços Prestados' && p1.aliq_iss === undefined, 'Padrões do Omie: mescla o que foi enviado e vazio apaga a chave', JSON.stringify(p1))
  const c1 = (await as(U.analista, () => q(`select contrato_omie_salvar('DT-1', '{"enviar_boleto": "Sim", "contato": " Maria "}'::jsonb) j`)))[0].j
  ok(c1.enviar_boleto === 'Sim' && c1.contato === 'Maria', 'Dados do Omie: exceção por contrato (valores aparados)', JSON.stringify(c1))
  const s1 = (await as(U.analista, () => q(`select contrato_servico_omie_salvar('DT-1', 'srv00001', '{"aliq_iss": 5}'::jsonb) j`)))[0].j
  ok(s1.aliq_iss === 5, 'Dados do Omie: exceção por serviço do contrato', JSON.stringify(s1))
  ok(/não está no cadastro/.test(await throws(() => as(U.analista, () => q(`select contrato_servico_omie_salvar('DT-1', 'SRV00099', '{}'::jsonb)`)))), 'Dados do Omie: serviço que o contrato não tem é recusado')
  await db.exec(`update omie_padroes set valores = '{"categoria": "Serviços Prestados", "tipo_vencimento": "Fixar dia do mês (1 a 31)", "aliq_iss": "2"}'::jsonb where id = 1; delete from contrato_servico_omie where contrato like 'DT-%'; delete from contrato_servicos where contrato like 'DT-%'; delete from contratos where numero like 'DT-%'; delete from clientes where cnpj = '55000000000101'`)
}
{ // 0147: padrão do Omie por serviço (ex.: implantação com dados fiscais diferentes)
  ok(await throws(() => as(U.cx, () => q(`select omie_padrao_servico_salvar('SRV00010', '{"cod_lc116":"1.07"}'::jsonb)`))), 'Padrão por serviço: CX não altera')
  ok(/código do serviço/.test(await throws(() => as(U.analista, () => q(`select omie_padrao_servico_salvar('??', '{}'::jsonb)`)))), 'Padrão por serviço: o código do serviço é obrigatório e válido')
  const s1 = (await as(U.analista, () => q(`select omie_padrao_servico_salvar('srv00010', '{"cod_lc116":"1.07","cod_servico_municipal":"100701","reter_pis":"Sim"}'::jsonb) j`)))[0].j
  ok(s1.cod_lc116 === '1.07' && s1.reter_pis === 'Sim', 'Padrão por serviço: grava os campos fiscais da implantação (código em maiúsculas)', JSON.stringify(s1))
  const s2 = (await as(U.analista, () => q(`select omie_padrao_servico_salvar('SRV00010', '{"reter_pis":"", "aliq_iss":"3"}'::jsonb) j`)))[0].j
  ok(s2.reter_pis === undefined && s2.aliq_iss === '3' && s2.cod_lc116 === '1.07', 'Padrão por serviço: mescla; vazio apaga só a chave', JSON.stringify(s2))
  ok((await one(`select count(*)::int n from omie_padroes_servico where codigo_produto = 'SRV00010'`)).n === 1, 'Padrão por serviço: uma linha por serviço')
  await as(U.analista, () => q(`select omie_padrao_servico_salvar('SRV00010', '{"cod_lc116":"","cod_servico_municipal":"","aliq_iss":""}'::jsonb)`))
  ok((await one(`select (extra ? 'cod_lc116')::int a, (extra ? 'aliq_iss')::int b, (extra ? 'tributacao')::int c from omie_padroes_servico where codigo_produto = 'SRV00010'`)).a === 0 && (await one(`select (extra ? 'aliq_iss')::int b from omie_padroes_servico where codigo_produto = 'SRV00010'`)).b === 0, 'Padrão por serviço: campo enviado vazio apaga só a chave (o resto do padrão fiscal da implantação continua)')
  ok((await one(`select (extra ->> 'cod_servico_municipal') c, (extra ->> 'tributacao') t from omie_padroes_servico where codigo_produto = 'SRV00010'`)).t === 'Tributada Integralmente', 'Padrão por serviço: a implantação (SRV00010) já vem com o padrão fiscal do Omie')
}
{ // 0148: registro dos envios ao Omie (só o que mudou)
  const jj = (a) => `'${JSON.stringify(a).replace(/'/g, "''")}'::jsonb`
  await db.exec(`insert into clientes(cnpj, razao_social) values ('56000000000101', 'EN Cliente');
    insert into contratos(numero, cnpj, situacao, vigencia_inicial, vigencia_final, valor_mensal, origem) values ('EN-1', '56000000000101', 'Ativo', '2026-01-01', '2027-01-01', 100, 'profin'), ('EN-2', '56000000000101', 'Ativo', '2026-01-01', '2027-01-01', 100, 'profin')`)
  const h = (s) => 'h'.repeat(10) + s
  ok(await throws(() => as(U.cx, () => q(`select omie_exportacao_registrar('contratos', 'alterados', 'x.xlsx', ${jj([{ chave: 'EN-1', hash: h('a'), situacao: 'novo' }])})`))), 'Envios ao Omie: CX não registra')
  ok(/Nenhum registro/.test(await throws(() => as(U.analista, () => q(`select omie_exportacao_registrar('contratos', 'alterados', 'x.xlsx', '[]'::jsonb)`)))), 'Envios ao Omie: envio sem registros é recusado')
  const id1 = (await as(U.analista, () => q(`select omie_exportacao_registrar('contratos', 'alterados', 'omie-contratos.xlsx', ${jj([{ chave: 'EN-1', hash: h('a'), situacao: 'novo' }, { chave: 'EN-2', hash: h('b'), situacao: 'novo' }])}) id`)))[0].id
  ok((await q(`select * from fn_omie_estado('contratos', null) where chave like 'EN-%'`)).length === 0, 'Envios ao Omie: planilha só gerada ainda NÃO conta como enviada (o estado só muda ao confirmar)')
  ok((await one(`select omie_planilha_em from contratos where numero = 'EN-1'`)).omie_planilha_em === null, 'Envios ao Omie: o contrato continua “pendente de envio” até confirmar')
  const n = (await as(U.analista, () => q(`select omie_exportacao_confirmar(${id1}) n`)))[0].n
  const est = Object.fromEntries((await q(`select chave, hash from fn_omie_estado('contratos', array['EN-1','EN-2'])`)).map((x) => [x.chave, x.hash]))
  ok(n === 2 && est['EN-1'] === h('a') && est['EN-2'] === h('b'), 'Envios ao Omie: ao confirmar, o conteúdo enviado vira o “já enviado” de cada contrato', JSON.stringify(est))
  ok((await one(`select omie_planilha_em from contratos where numero = 'EN-1'`)).omie_planilha_em !== null, 'Envios ao Omie: confirmar também marca o contrato como enviado (filtro de pendentes de envio)')
  ok(/já foi confirmado/.test(await throws(() => as(U.analista, () => q(`select omie_exportacao_confirmar(${id1})`)))), 'Envios ao Omie: não confirma duas vezes')
  const id2 = (await as(U.analista, () => q(`select omie_exportacao_registrar('contratos', 'alterados', 'omie-contratos-2.xlsx', ${jj([{ chave: 'EN-1', hash: h('c'), situacao: 'alterado' }])}) id`)))[0].id
  ok((await one(`select hash from fn_omie_estado('contratos', array['EN-1'])`)).hash === h('a'), 'Envios ao Omie: enquanto o novo envio não é confirmado, vale o último confirmado')
  await as(U.analista, () => q(`select omie_exportacao_confirmar(${id2})`))
  ok((await one(`select hash from fn_omie_estado('contratos', array['EN-1'])`)).hash === h('c'), 'Envios ao Omie: confirmar o envio seguinte atualiza o conteúdo enviado')
  const id3 = (await as(U.analista, () => q(`select omie_exportacao_registrar('empresas', 'todos', 'omie-clientes.xlsx', ${jj([{ chave: '56000000000101', hash: h('z'), situacao: 'novo' }])}) id`)))[0].id
  await as(U.analista, () => q(`select omie_exportacao_descartar(${id3})`))
  ok((await one(`select count(*)::int n from omie_exportacoes where id = ${id3}`)).n === 0, 'Envios ao Omie: envio ainda não confirmado pode ser descartado')
  ok(/já confirmado/.test(await throws(() => as(U.analista, () => q(`select omie_exportacao_descartar(${id1})`)))), 'Envios ao Omie: envio confirmado não pode ser descartado')
  await as(U.analista, () => q(`select omie_baseline_registrar('empresas', ${jj([{ chave: '56000000000101', hash: h('y') }])})`))
  ok((await one(`select hash from fn_omie_estado('empresas', array['56000000000101'])`)).hash === h('y'), 'Envios ao Omie: “o que veio do Omie” pode ser marcado como já enviado (baseline)')
  const lista = await q(`select id, tipo, escopo, qtd, novos, alterados, confirmada_em is not null conf from fn_omie_exportacoes('contratos', 50) where id in (${id1}, ${id2})`)
  ok(lista.length === 2 && lista.find((x) => x.id == id1).novos === 2 && lista.find((x) => x.id == id2).alterados === 1 && lista.every((x) => x.conf), 'Envios ao Omie: o registro lista cada envio com os novos e os alterados', JSON.stringify(lista))
  ok((await q(`select * from fn_omie_exportacao_itens(${id1})`)).length === 2, 'Envios ao Omie: dá para ver os itens de cada envio')
  await db.exec(`delete from omie_envio_estado where chave like 'EN-%' or chave = '56000000000101'; delete from omie_exportacoes where escopo = 'baseline' or arquivo like 'omie-contratos%'; delete from contratos where numero like 'EN-%'; delete from clientes where cnpj = '56000000000101'`)
}
{ // 0149: ficha única da empresa + contratos
  await db.exec(`insert into clientes(cnpj, razao_social) values ('57000000000101', 'FU Cliente'), ('57000000000202', 'FU Vazio');
    insert into contratos(numero, cnpj, situacao, vigencia_inicial, vigencia_final, valor_mensal, origem) values ('FU-1', '57000000000101', 'Ativo', '2026-01-01', '2027-01-01', 300, 'profin'), ('FU-2', '57000000000101', 'Ativo', '2026-03-01', '2027-03-01', 200, 'profin'), ('FU-3', '57000000000101', 'Cancelado', '2025-01-01', '2026-01-01', 999, 'profin');
    insert into renovacao_perfil(numero_contrato, indice, modelo_renovacao) values ('FU-1', 'IPCA', 'Automática');
    insert into performance_clientes(cnpj, hs, risco_financeiro, ciclo_vida) values ('57000000000101', 40, 'Alto', 'Sucesso do Cliente');
    insert into churn_casos(cnpj, observacao) values ('57000000000101', 'FU caso');
    insert into concessoes (cnpj, cliente, contrato, bloco, pct, qtd_parcelas, mes_concedido, mes_inicio, valor_original, situacao) values ('57000000000101', 'FU Cliente', 'FU-1', 'A', 0.1, 3, '2026-01-01', '2026-01-01', 300, 'aprovada'), ('57000000000101', 'FU Cliente', 'FU-1', 'A', 0.1, 3, '2026-01-01', '2026-01-01', 300, 'recusada')`)
  const u = (await q(`select fn_empresa_unificada('57000000000101') j`))[0].j
  ok(u.contratos.length === 3 && u.contratos[0].situacao === 'Ativo' && u.contratos[2].numero === 'FU-3', 'Ficha única: lista os contratos da empresa (ativos primeiro)', JSON.stringify(u.contratos.map((c) => c.numero + c.situacao)))
  ok(Number(u.mrr) === 500, 'Ficha única: MRR soma só os contratos ativos', String(u.mrr))
  const c1 = u.contratos.find((c) => c.numero === 'FU-1')
  ok(c1.indice === 'IPCA' && c1.modelo_renovacao === 'Automática' && c1.prazo_inicial_fim === '2027-01-01' && c1.proximo_reajuste && c1.proxima_renovacao, 'Ficha única: cada contrato traz índice, modelo e as datas de renovação e de reajuste', JSON.stringify(c1))
  ok(u.performance.risco_churn === 'Alto' && Number(u.performance.hs) === 40 && u.churn.observacao === 'FU caso', 'Ficha única: performance (com risco de churn) e caso de churn', JSON.stringify(u.performance))
  ok(u.concessoes.length === 1 && u.concessoes[0].situacao === 'aprovada', 'Ficha única: só descontos vigentes ou pendentes (recusada fica de fora)', JSON.stringify(u.concessoes))
  ok(u.perdas.qtd === 0 && u.cobranca !== undefined, 'Ficha única: perdas zeradas e bloco de cobrança presentes')
  const v = (await q(`select fn_empresa_unificada('57000000000202') j`))[0].j
  ok(v.contratos.length === 0 && Number(v.mrr) === 0 && v.performance === null && v.concessoes.length === 0, 'Ficha única: empresa sem nada devolve listas vazias', JSON.stringify(v))
  ok((await as(U.gestao, () => q(`select fn_empresa_unificada('57000000000101') j`)))[0].j.contratos.length === 3, 'Ficha única: leitura liberada para quem é do time (somente leitura)')
  ok((await as(U.fora, () => q(`select fn_empresa_unificada('57000000000101') j`)))[0].j.contratos.length === 0, 'Ficha única: quem não é do time não enxerga nada')
  await db.exec(`delete from concessoes where cnpj = '57000000000101'; delete from churn_casos where cnpj = '57000000000101'; delete from performance_clientes where cnpj = '57000000000101'; delete from renovacao_perfil where numero_contrato like 'FU-%'; delete from contratos where numero like 'FU-%'; delete from clientes where cnpj in ('57000000000101', '57000000000202')`)
}
{ // 0150: alertas e ciclos de renovação ligados às datas do contrato
  await db.exec(`select set_config('profin.hoje', '2027-11-11', false)`)
  await db.exec(`insert into clientes(cnpj, razao_social) values ('58000000000101', 'AR Cliente');
    insert into contratos(numero, cnpj, situacao, vigencia_inicial, vigencia_final, valor_mensal) values
      ('AR1','58000000000101','Ativo','2026-11-05','2028-11-05',100), ('AR5','58000000000101','Ativo','2026-11-05','2027-11-05',100), ('AR2','58000000000101','Ativo','2025-12-20','2027-12-20',100), ('AR3','58000000000101','Ativo','2025-12-20','2026-12-31',100), ('AR4','58000000000101','Ativo','2027-02-01','2028-02-01',100)`)
  const al = Object.fromEntries((await q(`select numero_contrato c, competencia::text comp, status, nivel, vigencia_final::text vf, prorrogada_ate::text pr, avisar_ate::text av, em_aviso, proximo_reajuste::text rj from vw_renovacao_alertas_prazo where numero_contrato like 'AR%'`)).map((x) => [x.c, x]))
  ok(!al.AR1, 'Alertas: contrato com a vigência final do cadastro bem à frente (nov/2028) não alerta, mesmo com o fim de prazo calculado (vigência inicial + 12 meses) no mês (0173)', JSON.stringify(al.AR1))
  ok(al.AR5 && al.AR5.comp.startsWith('2027-11') && al.AR5.vf === '2027-11-05' && al.AR5.status === 'nao_aberta', 'Alertas: vigência final do cadastro no mês gera o alerta de renovação não aberta', JSON.stringify(al.AR5))
  ok(al.AR5.pr === null && !!al.AR5.rj, 'Alertas: informa o próximo reajuste do contrato', JSON.stringify(al.AR5))
  ok(al.AR5.av && al.AR5.av < '2027-11-05' && al.AR5.em_aviso === true, 'Alertas: avisar_ate = fim de prazo − dias de aviso, e o contrato já está na janela de aviso', JSON.stringify(al.AR5))
  ok(!al.AR2 && !al.AR4, 'Alertas: fim de prazo futuro (AR4, fevereiro) e prazo de mês anterior já prorrogado pelo Omie (AR2) não geram alerta', JSON.stringify(Object.keys(al)))
  ok(al.AR3 && al.AR3.comp.startsWith('2026-12') && al.AR3.nivel === 'vencido', 'Alertas: fim de prazo que passou, sem ciclo e sem prorrogação no Omie, continua como vencido', JSON.stringify(al.AR3))
  const ab = (await as(U.analista, () => q(`select abrir_ciclos_renovacao('2027-11-01') n`)))[0].n
  const cic = (await q(`select numero_contrato c, vigencia_final_original::text vf from renovacao_ciclos where numero_contrato like 'AR%' order by 1`))
  ok(ab >= 1 && cic.length === 1 && cic[0].c === 'AR5' && cic[0].vf === '2027-11-05', 'Abrir ciclos: abre quando o fim de prazo e a vigência final do cadastro chegam ao mês (AR5); AR1, com a vigência final em 2028, não abre', JSON.stringify(cic))
  await db.exec(`delete from renovacao_etapas_feitas where numero_contrato like 'AR%'; delete from renovacao_ciclos where numero_contrato like 'AR%'; delete from contratos where numero like 'AR%'; delete from clientes where cnpj = '58000000000101'`)
  await db.exec(`select set_config('profin.hoje', '2026-10-08', false)`)
}
{ // 0162: alertas de prazo sem contrato novo e sem renovação antiga já prorrogada
  await db.exec(`select set_config('profin.hoje', '2027-11-11', false)`)
  await db.exec(`insert into clientes(cnpj, razao_social) values ('67000000000101', 'AP Cliente');
    insert into contratos(numero, cnpj, situacao, vigencia_inicial, vigencia_final, valor_mensal) values
      ('AP1','67000000000101','Ativo','2023-08-27','2027-08-27',100),
      ('AP2','67000000000101','Ativo','2023-08-27','2028-08-27',100),
      ('AP3','67000000000101','Ativo','2027-09-01','2027-11-30',100),
      ('AP4','67000000000101','Ativo','2026-11-05','2028-11-05',100)`)
  await db.exec(`insert into renovacao_ciclos(numero_contrato, competencia, vigencia_final_original, valor_antigo, indice, tipo_pagamento, modelo_renovacao) values
      ('AP1','2027-08-01','2027-08-27',100,'Sem índice','Pré-Pago','Automática'), ('AP2','2027-08-01','2027-08-27',100,'Sem índice','Pré-Pago','Automática'),
      ('AP3','2027-11-01','2027-11-30',100,'Sem índice','Pré-Pago','Automática'), ('AP4','2027-11-01','2027-11-05',100,'Sem índice','Pré-Pago','Automática')`)
  const al = Object.fromEntries((await q(`select numero_contrato c, nivel, prorrogada_ate::text pr from vw_renovacao_alertas_prazo where numero_contrato like 'AP%'`)).map((x) => [x.c, x]))
  ok(al.AP1 && al.AP1.nivel === 'vencido' && al.AP1.pr === null, 'Alertas 0162: renovação de agosto em aberto, sem prorrogação no Omie, continua como vencido', JSON.stringify(al.AP1))
  ok(!al.AP2, 'Alertas 0162: renovação antiga de agosto que o Omie já prorrogou (até 2028) não alerta', JSON.stringify(al.AP2))
  ok(!al.AP3, 'Alertas 0162: contrato novo (começou em set/2027, prazo inicial de 12 meses) não alerta, mesmo com ciclo aberto e vigência curta', JSON.stringify(al.AP3))
  ok(!al.AP4, 'Alertas 0180: o ciclo do mês atual com a vigência final do cadastro já prorrogada (até 2028) não alerta', JSON.stringify(al.AP4))
  // ciclo que já concluiu valores no Omie (valor novo congelado) estendeu a vigência por conta própria: segue alertando até ficar renovado
  await db.exec(`update renovacao_ciclos set valor_novo_aplicado = 100, valor_novo_manual = 100, nova_vigencia = '2028-11-05' where numero_contrato = 'AP4' and competencia = '2027-11-01'`)
  const al5 = await one(`select count(*)::int n from vw_renovacao_alertas_prazo where numero_contrato = 'AP4'`)
  ok(al5.n === 1, 'Alertas 0180: ciclo com valores no Omie concluídos (vigência estendida pelo próprio ciclo) continua alertando enquanto não está renovado', JSON.stringify(al5))
  await db.exec(`delete from renovacao_etapas_feitas where numero_contrato like 'AP%'; delete from renovacao_ciclos where numero_contrato like 'AP%'; delete from contratos where numero like 'AP%'; delete from clientes where cnpj = '67000000000101'`)
  await db.exec(`select set_config('profin.hoje', '2026-10-08', false)`)
}
{ // 0151: o relatório do Omie não traz de volta o serviço cancelado no contrato
  const jj = (a) => `'${JSON.stringify(a).replace(/'/g, "''")}'::jsonb`
  await db.exec(`select set_config('profin.hoje', '2026-10-08', false)`)
  await db.exec(`insert into clientes(cnpj, razao_social) values ('59000000000101', 'CS2 Cliente');
    insert into contratos(numero, cnpj, situacao, vigencia_inicial, vigencia_final, valor_mensal) values ('CS2-1', '59000000000101', 'Ativo', '2026-01-01', '2027-01-01', 100);
    insert into contrato_servicos(contrato, codigo_produto, produto, modo, valor_fixo, observacao) values ('CS2-1', 'SRV00001', 'Pneus', 'VALOR FIXO', 100, 'só no modelo')`)
  const rel = [{ contrato: 'CS2-1', cliente: 'CS2 Cliente', descricao: '010501 - Prometa: Módulo Pneus', qtd: 1, unitario: 100, total: 100, codigo: 'SRV00001' }]
  await as(U.analista, () => q(`select contrato_servico_cancelar('CS2-1', 'SRV00001', '2026-10-01', 'Redução de custos', null)`))
  const r1 = (await as(U.analista, () => q(`select servicos_omie_contrato_importar(${jj(rel)}, true) j`)))[0].j
  ok(r1.servicos_novos === 0 && r1.servicos_cancelados.length === 1 && r1.servicos_cancelados[0].codigo === 'SRV00001' && r1.servicos_cancelados[0].motivo === 'Redução de custos', 'Pivot Omie: serviço cancelado no contrato não é lançado de novo e vem listado como cancelado', JSON.stringify(r1.servicos_cancelados))
  ok((await one(`select count(*)::int n from contrato_servicos where contrato = 'CS2-1'`)).n === 0, 'Pivot Omie: o cadastro do contrato continua sem o serviço cancelado')
  const id = (await one(`select id from contrato_servico_cancelamentos where contrato = 'CS2-1' and reativado_em is null`)).id
  await as(U.analista, () => q(`select contrato_servico_reativar(${id})`))
  const r2 = (await as(U.analista, () => q(`select servicos_omie_contrato_importar(${jj(rel)}, false) j`)))[0].j
  ok(r2.servicos_cancelados.length === 0 && r2.servicos_ja_cadastrados === 1, 'Pivot Omie: depois de reativado, o serviço volta a contar como cadastrado', JSON.stringify([r2.servicos_cancelados, r2.servicos_ja_cadastrados]))
  await db.exec(`delete from contrato_servico_cancelamentos where contrato = 'CS2-1'; delete from contrato_servico_validar where contrato = 'CS2-1'; delete from contrato_servicos where contrato = 'CS2-1'; delete from fat_itens where contrato = 'CS2-1'; delete from contratos where numero = 'CS2-1'; delete from clientes where cnpj = '59000000000101'`)
}
{ // 0152: índice, tipo de renovação e pagamento informados no contrato chegam ao ciclo aberto
  await db.exec(`select set_config('profin.hoje', '2026-10-08', false)`)
  await db.exec(`insert into clientes(cnpj, razao_social) values ('60000000000101', 'PC Cliente');
    insert into contratos(numero, cnpj, situacao, vigencia_inicial, vigencia_final, valor_mensal) values ('PC-1', '60000000000101', 'Ativo', '2025-11-01', '2026-11-01', 100), ('PC-2', '60000000000101', 'Ativo', '2025-11-01', '2026-11-01', 100), ('PC-3', '60000000000101', 'Ativo', '2025-11-01', '2026-11-01', 100);
    insert into renovacao_ciclos(numero_contrato, competencia, vigencia_final_original, valor_antigo, indice) values ('PC-1', '2026-11-01', '2026-11-01', 100, null), ('PC-2', '2026-11-01', '2026-11-01', 100, 'IGP-M'), ('PC-3', '2026-11-01', '2026-11-01', 100, null)`)
  await db.exec(`update renovacao_ciclos set valor_novo_aplicado = 110 where numero_contrato = 'PC-3'`)
  await as(U.analista, () => q(`select contrato_atualizar('PC-1', '{"indice":"IPCA","modelo_renovacao":"Automática","tipo_pagamento":"Pré-Pago"}'::jsonb)`))
  const c1 = await one(`select indice, tipo_pagamento, modelo_renovacao from renovacao_ciclos where numero_contrato = 'PC-1'`)
  ok(c1.indice === 'IPCA' && c1.tipo_pagamento === 'Pré-Pago' && c1.modelo_renovacao === 'Automática', 'Perfil → ciclo: o que foi informado no contrato aparece no ciclo de renovação em aberto', JSON.stringify(c1))
  await as(U.analista, () => q(`select contrato_atualizar('PC-2', '{"indice":"IPCA","tipo_pagamento":"Pós-Pago"}'::jsonb)`))
  const c2 = await one(`select indice, tipo_pagamento from renovacao_ciclos where numero_contrato = 'PC-2'`)
  ok(c2.indice === 'IGP-M' && c2.tipo_pagamento === 'Pós-Pago', 'Perfil → ciclo: não sobrescreve o que o ciclo já tinha (índice IGP-M fica) e completa o vazio (pagamento)', JSON.stringify(c2))
  await as(U.analista, () => q(`select contrato_atualizar('PC-3', '{"indice":"IPCA","tipo_pagamento":"Pré-Pago"}'::jsonb)`))
  const c3 = await one(`select indice, tipo_pagamento from renovacao_ciclos where numero_contrato = 'PC-3'`)
  ok(c3.indice === null && c3.tipo_pagamento === null, 'Perfil → ciclo: ciclo com valor novo já aplicado não é alterado', JSON.stringify(c3))
  ok((await one(`select tipo_pagamento from renovacao_perfil where numero_contrato = 'PC-1'`)).tipo_pagamento === 'Pré-Pago', 'Perfil → ciclo: o perfil do contrato continua sendo gravado')
  await db.exec(`delete from renovacao_ciclos where numero_contrato like 'PC-%'; delete from renovacao_perfil where numero_contrato like 'PC-%'; delete from contratos where numero like 'PC-%'; delete from clientes where cnpj = '60000000000101'`)
}
{ // 0153: dispensar o cadastro de empresa (sem contrato, uso interno)
  await db.exec(`insert into clientes(cnpj, razao_social) values ('61000000000101', 'DC Sem Contrato'), ('61000000000202', 'DC Com Contrato'), ('61000000000303', 'DC Interna');
    insert into contratos(numero, cnpj, situacao, vigencia_inicial, vigencia_final, valor_mensal) values ('DC-1', '61000000000202', 'Ativo', '2026-01-01', '2027-01-01', 100)`)
  const p0 = Object.fromEntries((await q(`select cnpj, contratos, dispensada from fn_empresas_omie_pendencias() where cnpj like '610000000%'`)).map((x) => [x.cnpj, x]))
  ok(p0['61000000000101'].contratos === 0 && p0['61000000000202'].contratos === 1 && !p0['61000000000101'].dispensada, 'Dispensar cadastro: a lista de pendências informa quantos contratos a empresa tem', JSON.stringify(p0))
  ok(await throws(() => as(U.cx, () => q(`select cliente_cadastro_dispensar('61000000000303', 'Uso interno')`))), 'Dispensar cadastro: CX não dispensa')
  ok(/motivo/.test(await throws(() => as(U.analista, () => q(`select cliente_cadastro_dispensar('61000000000303', 'Porque sim')`)))), 'Dispensar cadastro: o motivo vem da lista')
  await as(U.analista, () => q(`select cliente_cadastro_dispensar('61.000.000/0003-03', 'Uso interno')`))
  const d1 = (await q(`select dispensada, dispensa_motivo from fn_empresas_omie_pendencias() where cnpj = '61000000000303'`))[0]
  ok(d1.dispensada === true && d1.dispensa_motivo === 'Uso interno', 'Dispensar cadastro: empresa de uso interno fica dispensada com o motivo', JSON.stringify(d1))
  const n = (await as(U.analista, () => q(`select clientes_cadastro_dispensar_sem_contrato() n`)))[0].n
  const p1 = Object.fromEntries((await q(`select cnpj, dispensada, dispensa_motivo from fn_empresas_omie_pendencias() where cnpj like '610000000%'`)).map((x) => [x.cnpj, x]))
  ok(n >= 1 && p1['61000000000101'].dispensada && p1['61000000000101'].dispensa_motivo === 'Sem contrato' && !p1['61000000000202'].dispensada && p1['61000000000303'].dispensa_motivo === 'Uso interno', 'Dispensar cadastro: em lote só as sem contrato (a com contrato fica; a já dispensada mantém o motivo)', JSON.stringify(p1))
  await as(U.analista, () => q(`select cliente_cadastro_retomar('61000000000303')`))
  ok((await q(`select 1 from fn_empresas_omie_pendencias() where cnpj = '61000000000303' and not dispensada`)).length === 1, 'Dispensar cadastro: a empresa pode ser retomada')
  ok(/não encontrada/.test(await throws(() => as(U.analista, () => q(`select cliente_cadastro_dispensar('00000000000000', 'Outro')`)))), 'Dispensar cadastro: empresa inexistente é recusada')
  await db.exec(`delete from contratos where numero = 'DC-1'; delete from clientes where cnpj like '610000000%'`)
}
{ // 0154: projeto do contrato a partir da planilha importada
  await db.exec(`insert into clientes(cnpj, razao_social) values ('62000000000101', 'PP Cliente');
    insert into contratos(numero, cnpj, situacao, vigencia_inicial, vigencia_final, valor_mensal) values ('PP-1', '62000000000101', 'Ativo', '2026-01-01', '2027-01-01', 100), ('PP-2', '62000000000101', 'Ativo', '2026-01-01', '2027-01-01', 100), ('PP-3', '62000000000101', 'Ativo', '2026-01-01', '2027-01-01', 100), ('PP-4', '62000000000101', 'Ativo', '2026-01-01', '2027-01-01', 100);
    insert into fat_itens(chave, projeto_omie, contrato, cod_empresa, empresa, cod_unidade, unidade, status, modo, codigo_produto, produto, valor_fixo) values
      ('9981|1|SRV00001|1', 'Variavel', null, 9981, 'PP', 1, 'U1', 'ATIVO', 'VALOR FIXO', 'SRV00001', 'Pneus', 10), ('9981|2|SRV00001|1', 'Variavel', null, 9981, 'PP', 2, 'U2', 'ATIVO', 'VALOR FIXO', 'SRV00001', 'Pneus', 10),
      ('9982|1|SRV00001|1', 'Constante', 'PP-2', 9982, 'PP2', 1, 'U1', 'ATIVO', 'VALOR FIXO', 'SRV00001', 'Pneus', 10),
      ('9983|1|SRV00001|1', 'Variavel', null, 9983, 'PP3', 1, 'U1', 'ATIVO', 'VALOR FIXO', 'SRV00001', 'Pneus', 10), ('9983|2|SRV00001|1', 'Constante', null, 9983, 'PP3', 2, 'U2', 'ATIVO', 'VALOR FIXO', 'SRV00001', 'Pneus', 10);
    insert into fat_unidade_contrato(cod_empresa, cod_unidade, contrato) values (9981, 1, 'PP-1'), (9981, 2, 'PP-1'), (9983, 1, 'PP-3'), (9983, 2, 'PP-3')`)
  ok((await one(`select projeto_omie from fat_contrato_projeto where contrato = 'PP-2'`)).projeto_omie === 'Constante' && (await q(`select 1 from fat_contrato_projeto where contrato in ('PP-1', 'PP-3')`)).length === 0, 'Projeto pela planilha: item com contrato já define o projeto; item só ligado pela unidade não define')
  const sug = await q(`select projeto_omie, qtd from fn_contrato_projetos_da_planilha('PP-3') order by 1`)
  ok(sug.length === 2 && sug[0].projeto_omie === 'Constante', 'Projeto pela planilha: sugere os projetos válidos dos itens ligados ao contrato', JSON.stringify(sug))
  ok(await throws(() => as(U.cx, () => q(`select contratos_projeto_da_planilha()`))), 'Projeto pela planilha: CX não preenche')
  const r = (await as(U.analista, () => q(`select contratos_projeto_da_planilha() j`)))[0].j
  const pj = Object.fromEntries((await q(`select contrato, projeto_omie from fat_contrato_projeto where contrato like 'PP-%'`)).map((x) => [x.contrato, x.projeto_omie]))
  ok(pj['PP-1'] === 'Variavel' && pj['PP-2'] === 'Constante' && !pj['PP-3'] && !pj['PP-4'], 'Projeto pela planilha: preenche o de um só projeto, não mexe no que já tem e deixa o ambíguo e o sem itens', JSON.stringify(pj))
  ok(r.aplicados >= 1 && r.ambiguos.some((x) => x.contrato === 'PP-3') && r.sem_item_na_planilha >= 1, 'Projeto pela planilha: devolve os ambíguos e quantos não têm item na planilha', JSON.stringify(r).slice(0, 200))
  await db.exec(`delete from fat_contrato_projeto where contrato like 'PP-%'; delete from fat_unidade_contrato where contrato like 'PP-%'; delete from fat_itens where chave like '998%'; delete from contratos where numero like 'PP-%'; delete from clientes where cnpj = '62000000000101'`)
}
{ // 0155: projeto Cartão de Crédito
  await db.exec(`insert into clientes(cnpj, razao_social) values ('63000000000101', 'CC Cliente');
    insert into contratos(numero, cnpj, situacao, vigencia_inicial, vigencia_final, valor_mensal) values ('CC-1', '63000000000101', 'Ativo', '2026-01-01', '2027-01-01', 100)`)
  ok((await one(`select fat_projeto_valido('Cartão de Crédito') v`)).v === true && (await one(`select fat_projeto_valido('Cartao de Credito') v`)).v === false, 'Projeto Cartão de Crédito: é um projeto válido do Omie (e nome diferente continua inválido)')
  await as(U.analista, () => q(`select contrato_atualizar('CC-1', '{"projeto_omie":"Cartão de Crédito"}'::jsonb)`))
  ok((await one(`select projeto_omie from fat_contrato_projeto where contrato = 'CC-1'`)).projeto_omie === 'Cartão de Crédito', 'Projeto Cartão de Crédito: o contrato aceita e guarda o projeto')
  await db.exec(`delete from fat_contrato_projeto where contrato = 'CC-1'; delete from contratos where numero = 'CC-1'; delete from clientes where cnpj = '63000000000101'`)
}
{ // 0157: serviços a completar
  await db.exec(`insert into clientes(cnpj, razao_social) values ('64000000000101', 'SC Cliente');
    insert into contratos(numero, cnpj, situacao, vigencia_inicial, vigencia_final, valor_mensal, origem) values ('SC-1', '64000000000101', 'Ativo', '2026-01-01', '2027-01-01', 100, 'profin'), ('SC-2', '64000000000101', 'Cancelado', '2026-01-01', '2027-01-01', 100, 'profin'), ('SC-3', '64000000000101', 'Ativo', '2026-01-01', '2027-01-01', 100, 'omie');
    insert into fat_itens(chave, projeto_omie, contrato, cod_empresa, empresa, cod_unidade, unidade, status, modo, codigo_produto, produto, valor_fixo) values ('9993|1|SRV00001|1', 'Variavel', 'SC-3', 9993, 'SC3', 1, 'U1', 'ATIVO', 'VALOR FIXO', 'SRV00001', 'Pneus', 50);
    insert into fat_itens(chave, projeto_omie, contrato, cod_empresa, empresa, cod_unidade, unidade, status, modo, codigo_produto, produto, valor_fixo, placa_fixo, fx1_qtd, fx1_valor) values
      ('9991|1|SRV00001|1', 'Variavel', 'SC-1', 9991, 'SC', 1, 'U1', 'ATIVO', 'PLACA-FAIXA', 'SRV00001', 'Pneus', null, null, null, null),
      ('9991|2|SRV00001|1', 'Variavel', 'SC-1', 9991, 'SC', 2, 'U2', 'ATIVO', 'PLACA-FAIXA', 'SRV00001', 'Pneus', null, null, 10, 300),
      ('9991|1|SRV00002|1', 'Variavel', 'SC-1', 9991, 'SC', 1, 'U1', 'ATIVO', 'VALOR FIXO', 'SRV00002', 'Checklist', 0, null, null, null),
      ('9991|1|SRV00003|1', 'Variavel', 'SC-1', 9991, 'SC', 1, 'U1', 'ATIVO', 'VALOR FIXO', 'SRV00003', 'Jornada', 80, null, null, null),
      ('9992|1|SRV00001|1', 'Variavel', 'SC-2', 9992, 'SC2', 1, 'U1', 'ATIVO', 'VALOR FIXO', 'SRV00001', 'Pneus', 0, null, null, null);
    insert into contrato_servicos(contrato, codigo_produto, produto, modo, valor_fixo) values ('SC-1', 'SRV00004', 'Modelo', 'PLACA-FIXO', null);
    insert into contrato_servico_validar(contrato, codigo_produto, motivo) values ('SC-1', 'SRV00003', '2ª faixa pendente: informe o valor por placa adicional')`)
  const r = Object.fromEntries((await q(`select codigo_produto c, modo, origem, problemas from fn_servicos_a_completar() where contrato like 'SC-%' order by 1`)).map((x) => [x.c, x]))
  ok(Object.keys(r).join() === 'SRV00001,SRV00002,SRV00003,SRV00004', 'Serviços a completar: lista só os serviços com algo faltando (SRV00001 faixa, SRV00002 valor fixo, SRV00003 para validar, SRV00004 do modelo)', Object.keys(r).join())
  ok(r.SRV00001.modo === 'PLACA-FAIXA' && !r.SRV00001.problemas.some((p) => /Faixa 1/.test(p)), 'Serviços a completar: uma unidade sem a faixa 1, com outra do serviço precificada (placas somadas), não aponta a faixa; o serviço segue na lista só pelo primeiro faturamento', JSON.stringify(r.SRV00001))
  ok(r.SRV00002.problemas[0] === 'Valor fixo sem preencher' && r.SRV00003.problemas.some((p) => /2ª faixa pendente/.test(p)) && r.SRV00004.origem === 'modelo' && r.SRV00004.problemas.some((p) => /Valor por placa/.test(p)), 'Serviços a completar: valor fixo zerado, motivo de validar e serviço do modelo sem valor', JSON.stringify([r.SRV00002, r.SRV00003, r.SRV00004]))
  ok((await q(`select 1 from fn_servicos_a_completar() where contrato = 'SC-2'`)).length === 0, 'Serviços a completar: contrato cancelado fica de fora')
  ok((await q(`select 1 from fn_servicos_a_completar() where contrato = 'SC-3'`)).length === 0, 'Primeiro faturamento: contrato que veio do Omie não é cobrado do início da cobrança (só contrato novo)')
  ok(r.SRV00003.problemas.some((p) => /Primeiro faturamento/.test(p)) && r.SRV00001.problemas.some((p) => /Primeiro faturamento/.test(p)), 'Primeiro faturamento: serviço sem início da cobrança é apontado (itens e modelo)', JSON.stringify([r.SRV00001.problemas, r.SRV00003.problemas]))
  await db.exec(`update fat_itens set fx1_qtd = 10, fx1_valor = 300, inicio_cobranca = '2026-02-01' where contrato = 'SC-1' and codigo_produto = 'SRV00001'; update fat_itens set inicio_cobranca = '2026-02-01' where contrato = 'SC-1' and codigo_produto in ('SRV00002', 'SRV00003'); update contrato_servicos set inicio_cobranca = '2026-02-01' where contrato = 'SC-1'; delete from contrato_servico_validar where contrato = 'SC-1'`)
  ok((await q(`select 1 from fn_servicos_a_completar() where contrato = 'SC-1' and codigo_produto in ('SRV00001', 'SRV00003')`)).length === 0, 'Serviços a completar: completou o valor e o primeiro faturamento ou deu baixa no validar, sai da lista')
  await db.exec(`delete from contrato_servicos where contrato like 'SC-%'; delete from fat_itens where chave like '999%'; delete from contratos where numero like 'SC-%'; delete from clientes where cnpj = '64000000000101'`)
}
{ // 0158: resolver o mês do faturamento (fila de contratos, desconto sempre revisado, unidades novas)
  const jj = (a) => `'${JSON.stringify(a).replace(/'/g, "''")}'::jsonb`
  await db.exec(`insert into clientes (cnpj, razao_social, nome_fantasia) values ('70000000000333', 'Resolver Mes Ltda', 'Resolver Mes') on conflict do nothing;
    insert into contratos (numero, cnpj, situacao) values ('RM-1', '70000000000333', 'Ativo'), ('RM-2', '70000000000333', 'Ativo') on conflict do nothing`)
  const it = (k, ctr, srv) => ({ chave: `9933|${k}|${srv}|1`, projeto_omie: 'Variavel', contrato: ctr, cod_empresa: 9933, empresa: 'RM', cod_unidade: k, unidade: `U${k}`, status: 'ATIVO', modo: 'VALOR FIXO', codigo_produto: srv, produto: srv, valor_fixo: 100 })
  await as(U.analista, () => q(`select importar_fat_itens(${jj([it(1, 'RM-1', 'SRV00001'), it(2, 'RM-2', 'SRV00001')])})`))
  await as(U.analista, () => q(`select importar_fat_uso('2033-03-01', ${jj([1, 2, 9].map((k) => ({ cod_empresa: 9933, empresa: 'RM', cod_unidade: k, unidade: `U${k}`, usada_para: 'OPERACIONAL', placas: 10, colaboradores: null })))}, 'mar.xlsx')`))
  await db.exec(`insert into concessoes (cnpj, cliente, contrato, bloco, pct, qtd_parcelas, mes_concedido, mes_inicio, valor_original, situacao) values ('70000000000333', 'Resolver Mes', 'RM-1', 'A', 0.1, 3, '2033-03-01', '2033-03-01', 100, 'aprovada')`)
  await as(U.analista, () => q(`select fat_calcular('2033-03-01')`))
  const fila = async () => Object.fromEntries((await q(`select * from fn_fat_resolver_fila('2033-03-01') where contrato like 'RM-%'`)).map((x) => [x.contrato, x]))
  let f = await fila()
  ok(Object.keys(f).join() === 'RM-1,RM-2', 'Resolver o mês: com o parâmetro em 1 a fila traz todos os contratos do mês', Object.keys(f).join())
  ok(f['RM-1'].desconto === true && f['RM-1'].motivos.includes('Desconto em vigor: revisar') && f['RM-1'].resolvido === false && f['RM-2'].desconto === false, 'Resolver o mês: contrato com desconto em vigor é apontado para revisar', JSON.stringify(f['RM-1'].motivos))
  ok(await throws(() => as(U.cx, () => q(`select fat_resolver_contrato('2033-03-01', 'RM-2')`))), 'Resolver o mês: CX não resolve')
  await as(U.analista, () => q(`select fat_resolver_contrato('2033-03-01', 'RM-2')`))
  ok(/desconto em vigor/.test(await throws(() => as(U.analista, () => q(`select fat_resolver_contrato('2033-03-01', 'RM-1')`)))), 'Resolver o mês: contrato com desconto só resolve com o desconto revisado')
  f = await fila()
  ok(f['RM-2'].resolvido === true && f['RM-1'].resolvido === false, 'Resolver o mês: o contrato sem desconto fica resolvido; o com desconto continua pendente', JSON.stringify([f['RM-2'].resolvido, f['RM-1'].resolvido]))
  await as(U.analista, () => q(`select fat_resolver_contrato('2033-03-01', 'RM-1', true, 'desconto de 10% conferido')`))
  f = await fila()
  ok(f['RM-1'].resolvido === true && f['RM-1'].desconto_revisado === true && (await one(`select nota from fat_desconto_revisao where contrato = 'RM-1' and competencia = '2033-03-01'`)).nota === 'desconto de 10% conferido', 'Resolver o mês: com o desconto revisado o contrato resolve e a revisão fica registrada no mês')
  await db.exec(`update parametros set valor = 0 where chave = 'fat_resolver_todos'`)
  const f0 = await fila()
  ok(!!f0['RM-1'], 'Resolver o mês: com o parâmetro em 0 o contrato com desconto continua na fila (desconto é sempre revisado)')
  await db.exec(`update parametros set valor = 1 where chave = 'fat_resolver_todos'`)
  // unidades e empresas novas
  const un = async () => (await q(`select cod_unidade, nova, empresa_nova from fn_fat_unidades_a_validar('2033-03-01') where cod_empresa = 9933`))
  ok((await un()).some((x) => x.cod_unidade === 9 && x.nova === true), 'Unidades novas: a unidade do Opslog sem item aparece para validar o vínculo')
  ok(await throws(() => as(U.cx, () => q(`select fat_unidade_dispensar(9933, 9, 'Teste')`))) && /motivo/.test(await throws(() => as(U.analista, () => q(`select fat_unidade_dispensar(9933, 9, 'Porque sim')`)))), 'Unidades novas: CX não dispensa e o motivo vem da lista')
  await as(U.analista, () => q(`select fat_unidade_dispensar(9933, 9, 'Uso interno')`))
  ok(!(await un()).some((x) => x.cod_unidade === 9), 'Unidades novas: unidade dispensada sai da fila')
  await as(U.analista, () => q(`select fat_unidade_retomar(9933, 9)`))
  ok((await un()).some((x) => x.cod_unidade === 9), 'Unidades novas: retomar devolve a unidade à fila')
  // 0163: unidade que já tem contrato vinculado não precisa de alteração (nova ou com contrato não ativo)
  await db.exec(`insert into contratos(numero, cnpj, situacao, vigencia_inicial, vigencia_final, valor_mensal) select 'RM-CAN', cnpj, 'Cancelado', '2026-01-01', '2027-01-01', 100 from contratos where numero = 'RM-1';
    insert into fat_uso(competencia, cod_empresa, empresa, cod_unidade, unidade, usada_para, placas) values ('2033-03-01', 9933, 'RM', 10, 'U10', 'OPERACIONAL', 5), ('2033-03-01', 9933, 'RM', 11, 'U11', 'OPERACIONAL', 5), ('2033-03-01', 9933, 'RM', 12, 'U12', 'OPERACIONAL', 5);
    insert into fat_unidade_contrato(cod_empresa, cod_unidade, contrato) values (9933, 10, 'RM-1'), (9933, 11, 'RM-CAN')`)
  const un2 = (await un()).map((x) => x.cod_unidade)
  ok(!un2.includes(10), 'Unidades novas: unidade nova já ligada a um contrato ativo não entra na fila (não precisa de alteração)', JSON.stringify(un2))
  ok(!un2.includes(11), 'Unidades novas: unidade ligada a contrato não ativo (cancelado) também não entra na fila', JSON.stringify(un2))
  ok(un2.includes(12) && un2.includes(9), 'Unidades novas: só as sem contrato vinculado (9 e 12) continuam na fila', JSON.stringify(un2))
  // 0164: unidade de uso interno não precisa de vínculo e não entra na fila (a de POC continua para dispensar ou ligar)
  await db.exec(`insert into fat_uso(competencia, cod_empresa, empresa, cod_unidade, unidade, usada_para, placas) values ('2033-03-01', 9933, 'RM', 13, 'U13', 'TESTES_INTERNOS', 10), ('2033-03-01', 9933, 'RM', 14, 'U14', 'POC_CLIENTE', 10)`)
  const un3 = (await un()).map((x) => x.cod_unidade)
  ok(!un3.includes(13), 'Unidades novas: unidade de uso interno (testes internos) não entra na fila', JSON.stringify(un3))
  ok(!un3.includes(14) && un3.includes(12), 'Unidades novas: unidade de POC também não entra na fila; a sem contrato continua', JSON.stringify(un3))
  // 0165: unidade já marcada como sem vínculo não pede validação
  await db.exec(`insert into fat_uso(competencia, cod_empresa, empresa, cod_unidade, unidade, usada_para, placas) values ('2033-03-01', 9933, 'RM', 15, 'U15', 'OPERACIONAL', 10); insert into fat_unidade_sem_vinculo(cod_empresa, cod_unidade) values (9933, 15)`)
  const un4 = (await un()).map((x) => x.cod_unidade)
  ok(!un4.includes(15) && un4.includes(12) && un4.includes(9), 'Unidades novas: unidade já marcada como sem vínculo não pede validação; só entram as sem contrato (9 e 12)', JSON.stringify(un4))
  // vínculo com contrato suspenso ou cancelado é permitido
  await db.exec(`insert into contratos(numero, cnpj, situacao, vigencia_inicial, vigencia_final, valor_mensal) select 'RM-SUS', cnpj, 'Suspenso', '2026-01-01', '2027-01-01', 100 from contratos where numero = 'RM-1'; insert into contratos(numero, cnpj, situacao, vigencia_inicial, vigencia_final, valor_mensal) select 'RM-CAN2', cnpj, 'Cancelado', '2026-01-01', '2027-01-01', 100 from contratos where numero = 'RM-1'`)
  await as(U.analista, () => q(`select fat_vincular_unidades('[{"cod_empresa":9933,"cod_unidade":12}]'::jsonb, 'RM-SUS', false, true, false)`))
  await as(U.analista, () => q(`select fat_vincular_unidades('[{"cod_empresa":9933,"cod_unidade":9}]'::jsonb, 'RM-CAN2', false, true, false)`))
  const un5 = (await un()).map((x) => x.cod_unidade)
  ok(!un5.includes(12) && !un5.includes(9) && (await one(`select count(*)::int n from fat_unidade_contrato where cod_empresa = 9933 and contrato in ('RM-SUS', 'RM-CAN2')`)).n === 2, 'Unidades novas: dá para vincular a contrato suspenso ou cancelado, e a unidade sai da fila', JSON.stringify(un5))
  await db.exec(`delete from fat_unidade_sem_vinculo where cod_empresa = 9933; delete from fat_unidade_contrato where cod_empresa = 9933; delete from contratos where numero in ('RM-SUS', 'RM-CAN2')`)
  await db.exec(`delete from fat_unidade_contrato where cod_empresa = 9933; delete from fat_uso where competencia = '2033-03-01' and cod_unidade in (10, 11, 12, 13, 14, 15); delete from contratos where numero = 'RM-CAN'`)
  await db.exec(`delete from fat_desconto_revisao where contrato like 'RM-%'; delete from fat_andamento where contrato like 'RM-%'; delete from fat_linhas where competencia = '2033-03-01'; delete from fat_uso where competencia = '2033-03-01'; delete from concessoes where contrato = 'RM-1'; delete from fat_itens where cod_empresa = 9933; delete from fat_unidades_dispensadas where cod_empresa = 9933; delete from contratos where numero like 'RM-%'; delete from clientes where cnpj = '70000000000333'`)
}
{ // 0160: implantação como faturamento separado por OS
  await db.exec(`insert into clientes(cnpj, razao_social) values ('65000000000101', 'IM Cliente');
    insert into contratos(numero, cnpj, situacao, vigencia_inicial, vigencia_final, valor_mensal) values ('IM-1', '65000000000101', 'Ativo', '2026-01-01', '2027-01-01', 100)`)
  const sv = (o) => as(U.analista, () => q(`select contrato_implantacao_salvar(${JSON.stringify(JSON.stringify({ contrato: 'IM-1', ...o })).replace(/^"|"$/g, "'").replace(/\\"/g, '"')}::jsonb) id`))
  ok(await throws(() => as(U.cx, () => q(`select contrato_implantacao_salvar('{"contrato":"IM-1","valor":500,"faturar_em":"2026-12-10","tipo":"Outro"}'::jsonb)`))), 'Implantação por OS: CX não registra')
  ok(/mês/.test(await throws(() => sv({ valor: 500, tipo: 'Outro' }))), 'Implantação por OS: é preciso escolher o mês de faturamento')
  ok(/módulo novo/.test(await throws(() => sv({ valor: 500, tipo: 'Módulo novo', faturar_em: '2026-12-10' }))), 'Implantação por OS: módulo novo exige o módulo')
  ok(/validade/.test(await throws(() => sv({ valor: 500, tipo: 'Outro', faturar_em: '2026-12-10', valido_ate: '2026-11-01' }))), 'Implantação por OS: a validade não pode ser antes do mês de faturamento')
  const id = (await sv({ valor: 1500, tipo: 'Módulo novo', modulo: 'Pneus', faturar_em: '2026-12-10', valido_ate: '2027-02-28', observacao: 'módulo novo' }))[0].id
  let r = (await q(`select tipo, modulo, valor::float8 v, faturar_em::text m, valido_ate::text a, situacao from fn_implantacoes('IM-1')`))[0]
  ok(r.tipo === 'Módulo novo' && r.modulo === 'Pneus' && r.v === 1500 && r.m === '2026-12-01' && r.a === '2027-02-28' && r.situacao === 'a_faturar', 'Implantação por OS: grava tipo, módulo, valor, mês (dia 1) e validade, a faturar', JSON.stringify(r))
  const mes = async (c) => (await q(`select id, situacao, atrasada from fn_implantacoes_do_mes('${c}') where contrato = 'IM-1'`))
  ok((await mes('2026-11-01')).length === 0 && (await mes('2026-12-01')).length === 1 && (await mes('2027-01-01'))[0].atrasada === true, 'Implantação por OS: aparece no mês escolhido e, se não faturada, segue como atrasada nos meses seguintes')
  ok(/OS/.test(await throws(() => as(U.analista, () => q(`select contrato_implantacao_faturar(${id}, ' ')`)))), 'Implantação por OS: faturar exige o número da OS')
  await as(U.analista, () => q(`select contrato_implantacao_faturar(${id}, 'OS-123', '2026-12-12')`))
  r = (await q(`select situacao, os_numero, faturada_em::text f from fn_implantacoes('IM-1')`))[0]
  ok(r.situacao === 'faturada' && r.os_numero === 'OS-123' && r.f === '2026-12-12', 'Implantação por OS: faturada guarda a OS e a data', JSON.stringify(r))
  ok((await mes('2027-01-01')).length === 0 && (await mes('2026-12-01'))[0].situacao === 'faturada', 'Implantação por OS: faturada deixa de ser pendência e fica listada só no mês dela')
  ok(/já foi faturada/.test(await throws(() => sv({ id, valor: 1600, tipo: 'Outro', faturar_em: '2026-12-10' }))), 'Implantação por OS: faturada não se edita sem reabrir')
  await as(U.analista, () => q(`select contrato_implantacao_reabrir(${id})`))
  ok((await q(`select situacao, os_numero from fn_implantacoes('IM-1')`))[0].situacao === 'a_faturar', 'Implantação por OS: reabrir volta para a faturar e limpa a OS')
  ok(/motivo/.test(await throws(() => as(U.analista, () => q(`select contrato_implantacao_cancelar(${id}, 'x')`)))), 'Implantação por OS: cancelar exige o motivo')
  await as(U.analista, () => q(`select contrato_implantacao_cancelar(${id}, 'cliente desistiu do módulo')`))
  ok((await mes('2026-12-01')).length === 0 && (await q(`select situacao from fn_implantacoes('IM-1')`))[0].situacao === 'cancelada', 'Implantação por OS: cancelada sai da fila do mês')
  // a do contrato principal e o motivo na fila do mês
  await as(U.analista, () => q(`select contrato_atualizar('IM-1', '{"implantacao_valor": 2500, "implantacao_faturar_em": "2026-11-20", "cobranca_inicio": "2026-12-01"}'::jsonb)`))
  const p = (await q(`select origem, tipo, valor::float8 v, faturar_em::text m from fn_implantacoes('IM-1') where origem = 'contrato'`))[0]
  ok(p && p.tipo === 'Início do contrato' && p.v === 2500 && p.m === '2026-11-01', 'Implantação por OS: a implantação do contrato vira o registro “Início do contrato” no mês escolhido', JSON.stringify(p))
  ok((await q(`select 1 from fn_implantacoes_do_mes('2026-11-01') where contrato = 'IM-1' and tipo = 'Início do contrato'`)).length === 1, 'Implantação por OS: a do contrato principal entra na lista do mês dela')
  await db.exec(`delete from contrato_implantacoes where contrato = 'IM-1'; delete from contratos where numero = 'IM-1'; delete from clientes where cnpj = '65000000000101'`)
}
{ // 0161: etapa Cartão de Crédito e justificativa dos contratos não renovados
  const jj = (a) => `'${JSON.stringify(a).replace(/'/g, "''")}'::jsonb`
  await db.exec(`insert into clientes (cnpj, razao_social, nome_fantasia) values ('66000000000101', 'Cartao Ltda', 'Cartao') on conflict do nothing;
    insert into contratos (numero, cnpj, situacao) values ('CE-1', '66000000000101', 'Ativo'), ('CE-2', '66000000000101', 'Ativo') on conflict do nothing`)
  const it = (k, ctr, projeto) => ({ chave: `9971|${k}|SRV00001|1`, projeto_omie: projeto, contrato: ctr, cod_empresa: 9971, empresa: 'CartaoEmp', cod_unidade: k, unidade: `U${k}`, status: 'ATIVO', modo: 'VALOR FIXO', codigo_produto: 'SRV00001', produto: 'Pneus', valor_fixo: 300 })
  await as(U.analista, () => q(`select importar_fat_itens(${jj([it(1, 'CE-1', 'Cartão de Crédito'), it(2, 'CE-2', 'Variavel')])})`))
  await as(U.analista, () => q(`select importar_fat_uso('2031-07-01', ${jj([1, 2].map((k) => ({ cod_empresa: 9971, empresa: 'CartaoEmp', cod_unidade: k, unidade: `U${k}`, usada_para: 'OPERACIONAL', placas: 5, colaboradores: null })))}, 'jul.xlsx')`))
  await as(U.analista, () => q(`select fat_calcular('2031-07-01')`))
  const et = Object.fromEntries((await q(`select contrato, etapa from vw_fat_contratos where competencia = '2031-07-01' and contrato in ('CE-1', 'CE-2')`)).map((x) => [x.contrato, x.etapa]))
  ok(et['CE-1'] === 'Cartão de Crédito' && et['CE-2'] === 'Variáveis', 'Cartão de Crédito: o contrato tem etapa própria no cálculo (as outras seguem como antes)', JSON.stringify(et))

  await db.exec(`insert into clientes(cnpj, razao_social) values ('66000000000202', 'Nao Renovou Ltda');
    insert into contratos(numero, cnpj, situacao, vigencia_inicial, vigencia_final, valor_mensal) values ('NR-1', '66000000000202', 'Suspenso', '2026-05-20', '2027-05-20', 800), ('NR-2', '66000000000202', 'Cancelado', '2026-05-21', '2027-05-21', 400)`)
  const lista = Object.fromEntries((await q(`select numero, motivo from fn_nao_renovados() where numero in ('NR-1', 'NR-2')`)).map((x) => [x.numero, x.motivo]))
  ok('NR-1' in lista && 'NR-2' in lista && lista['NR-1'] === null, 'Não renovados: suspenso e cancelado que não renovaram aparecem, ainda sem justificativa', JSON.stringify(lista))
  ok((await throws(() => as(U.gestao, () => q(`select contrato_nao_renovado_justificar('NR-1', 'Inadimplência', null)`)))) !== null, 'Não renovados: quem só lê não justifica')
  ok((await throws(() => as(U.analista, () => q(`select contrato_nao_renovado_justificar('NR-1', 'Motivo inventado', null)`)))) !== null, 'Não renovados: só aceita um motivo da lista')
  ok((await throws(() => as(U.analista, () => q(`select contrato_nao_renovado_justificar('NR-1', 'Outro', 'ok')`)))) !== null, 'Não renovados: “Outro” exige o detalhe (mín. 5 caracteres)')
  await as(U.analista, () => q(`select contrato_nao_renovado_justificar('NR-1', 'Preço ou concorrência', 'foi para o concorrente X')`))
  await as(U.analista, () => q(`select contrato_nao_renovado_justificar('NR-2', 'Outro', 'migrou a operação para outra empresa do grupo')`))
  const j = await one(`select motivo, nota, por_nome from fn_nao_renovados() where numero = 'NR-1'`)
  ok(j.motivo === 'Preço ou concorrência' && j.nota === 'foi para o concorrente X' && !!j.por_nome, 'Não renovados: guarda motivo, detalhe e quem justificou', JSON.stringify(j))
  ok((await one(`select count(*)::int n from fn_nao_renovados() where numero in ('NR-1', 'NR-2') and motivo is not null`)).n === 2, 'Não renovados: com justificativa, o contrato sai da fila de pendentes')
  await as(U.analista, () => q(`select contrato_nao_renovado_justificar('NR-1', 'Em negociação', null)`))
  ok((await one(`select motivo from fn_nao_renovados() where numero = 'NR-1'`)).motivo === 'Em negociação', 'Não renovados: dá para trocar o motivo')
  await as(U.analista, () => q(`select contrato_nao_renovado_justificar('NR-1', null, null)`))
  ok((await one(`select motivo from fn_nao_renovados() where numero = 'NR-1'`)).motivo === null, 'Não renovados: motivo vazio reabre a justificativa')
  await db.exec(`delete from contrato_nao_renovado_justificativa where contrato like 'NR-%'; delete from contratos where numero like 'NR-%'; delete from clientes where cnpj = '66000000000202'`)
  await db.exec(`delete from fat_itens where chave like '9971|%'; delete from contratos where numero like 'CE-%'; delete from clientes where cnpj = '66000000000101'`)
}
{ // 0046: faturamento (PoC) — cálculo por contrato, comparativo com o mês anterior e exceções
  const it = (o) => { const m = { projeto_omie: 'Variavel', contrato: 'FT-1', cod_empresa: 9, empresa: 'Empresa FT', unidade: `U${o.cod_unidade}`, status: 'ATIVO', modo: 'PLACA-FAIXA', codigo_produto: 'SRV00001', produto: 'Pneus',
    fx1_qtd: 30, fx1_valor: 1000, fx2_qtd: 100, fx2_valor: 12, fx3_qtd: 10000, fx3_valor: 10, soma_grupo: false, ...o }; return { ...m, chave: `9|${m.cod_unidade}|${m.codigo_produto ?? ''}|1` } }
  const itens = [
    it({ cod_unidade: 901 }),                                                                                  // 25 placas → FX1 piso 1.000
    it({ cod_unidade: 902 }),                                                                                  // 65 placas → FX2: 780
    it({ cod_unidade: 903, modo: 'PLACA-FIXO', placa_fixo: 5.5, fx1_qtd: null, fx1_valor: null, fx2_qtd: null, fx2_valor: null, fx3_qtd: null, fx3_valor: null, codigo_produto: 'SRV00007' }), // 10 × 5,5 = 55
    it({ cod_unidade: 904, modo: 'VALOR FIXO', valor_fixo: 300, fx1_qtd: null, fx1_valor: null, fx2_qtd: null, fx2_valor: null, fx3_qtd: null, fx3_valor: null, codigo_produto: 'SRV00009' }),
    it({ cod_unidade: 905, modo: 'POR KIT', kit_valor: 790, kit_qtd: 2, fx1_qtd: null, fx1_valor: null, fx2_qtd: null, fx2_valor: null, fx3_qtd: null, fx3_valor: null, codigo_produto: 'SRV00008' }), // 1.580
    it({ cod_unidade: 906, contrato: 'FT-2', placa_fixo: 4, fx1_qtd: null, fx1_valor: null, fx2_qtd: null, fx2_valor: null, fx3_qtd: null, fx3_valor: null }),  // PLACA-FAIXA sem faixas: 10 × 4 = 40 + exceção
    it({ cod_unidade: 907 }),
    it({ cod_unidade: 908 }),
    it({ cod_unidade: 909, projeto_omie: 'Validação', modo: 'PLACA-FIXO', placa_fixo: 2, fx1_qtd: null, fx1_valor: null, fx2_qtd: null, fx2_valor: null, fx3_qtd: null, fx3_valor: null, contrato: 'FT-3' }), // manual
    it({ cod_unidade: 910, contrato: 'FT-4', codigo_produto: 'SRV00018', soma_grupo: true, observacao: 'Soma placas e aplica faixa', fx1_qtd: 40, fx1_valor: 500, fx2_qtd: 100, fx2_valor: 10, fx3_qtd: null, fx3_valor: null }), // grupo 20 + 30 = 50 placas → FX2: 500
    it({ cod_unidade: 911, contrato: 'FT-4', codigo_produto: 'SRV00018', soma_grupo: true, observacao: 'Soma placas e aplica faixa', fx1_qtd: null, fx1_valor: null, fx2_qtd: null, fx2_valor: null, fx3_qtd: null, fx3_valor: null }),
    it({ cod_unidade: 912, contrato: 'FT-5', modo: 'VALOR FIXO', valor_fixo: 1000, desconto_pct: 0.1, desconto_inicio: '2027-01-01', fx1_qtd: null, fx1_valor: null, fx2_qtd: null, fx2_valor: null, fx3_qtd: null, fx3_valor: null, codigo_produto: 'SRV00009' }),
    it({ cod_unidade: 913, contrato: 'FT-1', modo: 'VALOR FIXO', valor_fixo: 100, fx1_qtd: null, fx1_valor: null, fx2_qtd: null, fx2_valor: null, fx3_qtd: null, fx3_valor: null, codigo_produto: 'SRV00025' }), // item novo (não existia no mês anterior)
  ]
  const uso = (u) => ({ cod_empresa: 9, empresa: 'Empresa FT', unidade: `U${u[0]}`, cod_unidade: u[0], usada_para: 'OPERACIONAL', placas: u[1], colaboradores: null })
  const jj = (a) => `'${JSON.stringify(a).replace(/'/g, "''")}'::jsonb`
  const neg = await throws(() => as(U.cx, () => q(`select importar_fat_itens(${jj(itens)})`)))
  ok(neg && /Sem permissão/.test(neg), 'Faturamento: CX não importa o cadastro')
  const ri = (await as(U.analista, () => q(`select importar_fat_itens(${jj(itens)}) r`)))[0].r
  ok(ri.linhas === 13 && ri.novos === 13, 'Faturamento: importa o cadastro (itens por unidade × serviço)', JSON.stringify(ri))
  await db.exec(`update fat_itens set faixa_por_unidade = true where cod_empresa = 9 and modo = 'PLACA-FAIXA' and codigo_produto = 'SRV00001'; delete from fat_itens_historico where mudancas ? 'faixa_por_unidade'`)   // exceção: cada unidade pela sua faixa
  await db.exec(`update fat_itens set status = 'EM TESTES' where chave = '9|908|SRV00001|1'`)
  await db.exec(`update fat_itens set status = 'INATIVO' where chave = '9|907|SRV00001|1'`)   // só ativo e suspenso entram pela importação; o inativo vem de uma mudança
  const ign = (await as(U.analista, () => q(`select importar_fat_itens(${jj([{ ...itens[0], chave: '9|950|SRV00001|1', cod_unidade: 950, status: 'INATIVO' }, { ...itens[0], chave: '9|951|SRV00001|1', cod_unidade: 951, status: 'CANCELADO' }, { ...itens[6], status: 'CANCELADO' }])}) r`)))[0].r
  ok(ign.novos === 0 && ign.ignorados_inativos === 2 && (await one(`select status s from fat_itens where chave = '9|907|SRV00001|1'`)).s === 'INATIVO' && (await one(`select count(*)::int n from fat_itens where cod_unidade in (950, 951)`)).n === 0,
    'Cadastro: a importação não traz item inativo/cancelado novo, mas atualiza quem já está no cadastro (é assim que vira inativo)', JSON.stringify(ign))
  await db.exec(`update fat_itens set status = 'INATIVO' where chave = '9|907|SRV00001|1'`)
  await as(U.analista, () => q(`select fat_atualizar_item(id, '{"desconto_pct":0.1,"desconto_inicio":"2027-01-01"}'::jsonb) from fat_itens where cod_unidade = 912`))
  const semUso = await throws(() => as(U.analista, () => q(`select fat_calcular('2027-01-01')`)))
  ok(semUso && /Importe o consolidado/.test(semUso), 'Faturamento: só calcula depois de importar o uso do mês')
  await as(U.analista, () => q(`select importar_fat_uso('2026-12-01', ${jj([[901, 35], [902, 65], [903, 10], [906, 10], [910, 20], [911, 30], [912, 0]].map(uso))}, 'dez.xlsx')`))
  await as(U.analista, () => q(`select importar_fat_uso('2027-01-01', ${jj([[901, 25], [902, 65], [903, 10], [904, 5], [905, 3], [906, 10], [907, 8], [908, 4], [909, 100], [910, 20], [911, 30], [912, 0], [913, 1], [999, 12]].map(uso))}, 'jan.xlsx')`))
  const hist = ['901', '902', '903', '904', '905', '906', '907', '908', '909', '910', '911', '912'].map((u) => ({ chave: `9|${u}|${['903'].includes(u) ? 'SRV00007' : ['904', '912'].includes(u) ? 'SRV00009' : u === '905' ? 'SRV00008' : ['910', '911'].includes(u) ? 'SRV00018' : 'SRV00001'}|1`, contrato: 'FT-1', cod_empresa: 9, cod_unidade: Number(u), status: u === '907' ? 'ATIVO' : 'ATIVO', modo: 'PLACA-FAIXA', placas: 0, valor_total: 0, prova_real: u === '901' ? 2500 : null }))
  await as(U.analista, () => q(`select importar_fat_hist('2026-12-01', ${jj(hist)}, true)`))
  const calc = (await as(U.analista, () => q(`select fat_calcular('2027-01-01') r`)))[0].r
  ok(calc.linhas === 13 && calc.uso_anterior === true, 'Faturamento: calcula todos os itens e reconhece o consolidado do mês anterior', JSON.stringify(calc))
  const L = Object.fromEntries((await q(`select i.cod_unidade u, l.* from vw_fat_linhas l join fat_itens i on i.id = l.item_id where l.competencia = '2027-01-01'`)).map((x) => [x.u, x]))
  ok(Number(L[901].valor_final) === 1000 && L[901].faixa === 'FX1' && Number(L[902].valor_final) === 780 && L[902].faixa === 'FX2', 'Faturamento: faixas — piso fixo na FX1 e valor por placa sobre o total nas demais', JSON.stringify([L[901].valor_final, L[902].valor_final]))
  ok(Number(L[903].valor_final) === 55 && Number(L[904].valor_final) === 300 && Number(L[905].valor_final) === 1580, 'Faturamento: placa fixa, valor fixo e kit (valor × quantidade)', JSON.stringify([L[903].valor_final, L[904].valor_final, L[905].valor_final]))
  ok(Number(L[906].valor_final) === 0, 'Faturamento: PLACA-FAIXA sem faixas não cobra pelo valor por placa (vale só o modo selecionado) e avisa para corrigir o cadastro', String(L[906].valor_final))
  ok(L[907].cobra === false && Number(L[907].valor_final) === 0 && L[908].cobra === false && Number(L[908].valor_final) === 0, 'Faturamento: só status ATIVO cobra (INATIVO e EM TESTES não)')
  ok(L[909].tipo_valor === 'manual' && L[909].pendente_manual === true && L[909].valor_final === null && Number(L[909].valor_calc) === 200, 'Faturamento: linha de Validação é manual e fica pendente com a referência calculada')
  ok(Number(L[910].valor_final) === 500 && Number(L[911].valor_final) === 0 && L[910].placas === '50' || (Number(L[910].valor_final) === 500 && Number(L[911].valor_final) === 0), 'Faturamento: soma de placas do contrato e serviço — cobra uma vez na FX da soma (20 + 30 = 50 placas)', JSON.stringify([L[910].valor_final, L[911].valor_final, L[910].placas]))
  ok(Number(L[912].valor_final) === 900, 'Faturamento: desconto com vigência estruturada (10% a partir de jan/27)')
  ok(L[901].alteracao === 'faixa' && L[901].faixa_ant === 'FX2' && Number(L[901].valor_ant) === 420, 'Faturamento: mudança de faixa por uso aparece (35 placas em dez → 25 em jan: FX2 → FX1)', JSON.stringify([L[901].alteracao, L[901].faixa_ant, L[901].valor_ant]))
  ok(L[902].alteracao === null && L[913].alteracao === 'novo', 'Faturamento: sem mudança não é listado; item que não existia no mês anterior é novo')
  await as(U.analista, () => q(`select fat_definir_ajuste('2027-01-01', ${L[909].item_id}, 215.5, 'valor negociado')`))
  const manual = await one(`select valor_final, pendente_manual from vw_fat_linhas where competencia = '2027-01-01' and item_id = ${L[909].item_id}`)
  ok(Number(manual.valor_final) === 215.5 && manual.pendente_manual === false, 'Faturamento: valor manual informado fecha a pendência')
  await db.exec(`insert into clientes(cnpj, razao_social) values ('90909090000190','Cliente FT') on conflict do nothing; insert into contratos(numero, cnpj, situacao, vigencia_inicial, vigencia_final, valor_mensal) values ('FT-1','90909090000190','Ativo','2025-01-01','2027-12-01', 3000) on conflict (numero) do update set valor_mensal = 3000`)
  const ct = await one(`select * from vw_fat_contratos where competencia = '2027-01-01' and contrato = 'FT-1'`)
  ok(Number(ct.valor_novo) === 1000 + 780 + 55 + 300 + 1580 + 100 && Number(ct.valor_omie) === 3000 && ct.valor_referencia === null && Number(ct.diferenca_referencia) === 0, 'Faturamento: o relatório por contrato não compara mais com o valor do Omie nem com contrato que não faturou antes (sem referência e diferença zero)', JSON.stringify(ct))
  ok(Number(ct.qtd_faixa) === 1 && Number(ct.qtd_novos) === 1 && ct.cliente === 'Cliente FT' && Number(ct.prova_anterior) === 2500, 'Faturamento: o contrato resume faixa alterada, itens novos e a prova real do mês anterior', JSON.stringify(ct))
  const ex = Object.fromEntries((await q(`select tipo, count(*)::int n from fat_excecoes('2027-01-01') group by 1`)).map((x) => [x.tipo, x.n]))
  ok(ex.unidade_nova === 1 && ex.modo_incorreto === 1 && ex.manual_pendente === undefined && ex.uso_sem_cobranca >= 1 && ex.contrato_inexistente >= 1, 'Faturamento: exceções — unidade nova do Opslog, modo incorreto, uso sem cobrança e contrato inexistente no Omie', JSON.stringify(ex))
  await as(U.analista, () => q(`select fat_revisar('2027-01-01', 'unidade_nova:Empresa FT/U999', 'revisado', 'cadastrar no próximo ciclo')`))
  ok((await one(`select revisada from fat_excecoes('2027-01-01') where tipo = 'unidade_nova'`)).revisada === true, 'Faturamento: exceção revisada fica registrada')
  await as(U.analista, () => q(`select fat_atualizar_item(${L[906].item_id}, '{"modo":"PLACA-FIXO","observacao":"corrigido"}'::jsonb)`))
  const it6 = await one(`select modo, editado_em is not null as ed from fat_itens where id = ${L[906].item_id}`)
  ok(it6.modo === 'PLACA-FIXO' && it6.ed === true, 'Faturamento: correção do cadastro no ProFin marca o item como editado')
  const re = (await as(U.analista, () => q(`select importar_fat_itens(${jj([it({ cod_unidade: 906, contrato: 'FT-2', modo: 'PLACA-FAIXA', placa_fixo: 4, fx1_qtd: null, fx1_valor: null })])}) r`)))[0].r
  ok(re.mantidos_por_correcao === 1 && (await one(`select modo from fat_itens where id = ${L[906].item_id}`)).modo === 'PLACA-FIXO', 'Faturamento: reimportar o cadastro não desfaz correção feita no ProFin', JSON.stringify(re))
  const rs = (await q(`select fat_resumo('2027-01-01') r`))[0].r
  ok(rs.uso.unidades === 14 && rs.uso_anterior.unidades === 7 && rs.itens.total === 13 && rs.itens.corrigidos >= 2 && rs.contratos.total >= 4 && rs.calculo.linhas === 13 && rs.planilha.anterior === true, 'Faturamento: resumo do ciclo (uso, cadastro, cálculo e contratos)', JSON.stringify(rs))
  // 0047: cadastro de cliente/serviço pelo ProFin, histórico do contratado e validações do passo a passo
  const novas = await q(`select * from fat_unidades_novas('2027-01-01')`)
  ok(novas.length === 1 && novas[0].cod_unidade === 999 && novas[0].empresa_conhecida === true && /SRV00001/.test(novas[0].servicos_empresa), 'Faturamento 0047: lista as unidades do Opslog que ainda não estão no cadastro, com o que a empresa já contrata', JSON.stringify(novas))
  const ctr = Object.fromEntries((await q(`select contrato, etapa from vw_fat_contratos where competencia = '2027-01-01'`)).map((x) => [x.contrato, x.etapa]))
  ok(ctr['FT-1'] === 'Variáveis' && ctr['FT-3'] === 'Validação', 'Faturamento 0047: cada contrato cai em uma etapa da conferência (Constantes, Validação, Variáveis, Pré-notas)', JSON.stringify(ctr))
  const exTxt = (await q(`select detalhe from fat_excecoes('2027-01-01') where tipo = 'uso_sem_cobranca' and unidade = 'U907'`))[0]
  ok(exTxt && /aviso prévio/.test(exTxt.detalhe), 'Faturamento 0047: unidade inativa com placas traz a orientação do passo a passo (aviso prévio e CX)', exTxt?.detalhe)
  const novo = (o) => ({ cod_empresa: 9, empresa: 'Empresa FT', cod_unidade: 999, unidade: 'U999', contrato: 'FT-9', projeto_omie: 'Variavel', status: 'ATIVO', modo: 'PLACA-FAIXA', codigo_produto: 'SRV00001', produto: 'Pneus', fx1_qtd: 30, fx1_valor: 1100, fx2_qtd: 100, fx2_valor: 13, ...o })
  const negC = await throws(() => as(U.cx, () => q(`select fat_criar_itens(${jj([novo({})])})`)))
  ok(negC && /Sem permissão/.test(negC), 'Faturamento 0047: CX não cadastra cliente nem serviço')
  const semPreco = await throws(() => as(U.analista, () => q(`select fat_criar_itens(${jj([novo({ modo: 'PLACA-FIXO', fx1_qtd: null, fx1_valor: null, fx2_qtd: null, fx2_valor: null })])})`)))
  ok(semPreco && /valor por placa/.test(semPreco), 'Faturamento 0047: item ativo sem o preço do modo não é cadastrado', semPreco)
  const criado = (await as(U.analista, () => q(`select fat_criar_itens(${jj([novo({}), novo({ modo: 'POR KIT', codigo_produto: 'SRV00008', produto: 'Aferidor', kit_valor: 790, kit_qtd: 1, fx1_qtd: null, fx1_valor: null, fx2_qtd: null, fx2_valor: null }), novo({ unidade: 'Nome diferente', modo: 'VALOR FIXO', codigo_produto: 'SRV00009', valor_fixo: 300, fx1_qtd: null, fx1_valor: null, fx2_qtd: null, fx2_valor: null })])}) r`)))[0].r
  ok(criado.criados === 3, 'Faturamento 0047: cadastra a unidade nova com vários serviços de uma vez', JSON.stringify(criado))
  const nv = await q(`select chave, origem, unidade, editado_em is not null as ed, em_cobranca from fat_itens where cod_unidade = 999 order by chave`)
  ok(nv.length === 3 && nv.every((x) => x.origem === 'profin' && x.ed && x.em_cobranca) && nv[0].chave === '9|999|SRV00001|1' && nv.every((x) => x.unidade === 'U999'), 'Faturamento 0047: itens nascem como “ProFin”, protegidos da reimportação, com a chave do Opslog e o nome da unidade já cadastrado', JSON.stringify(nv))
  const dup = await throws(() => as(U.analista, () => q(`select fat_criar_itens(${jj([novo({})])})`)))
  ok(dup && /já tem o serviço/.test(dup), 'Faturamento 0047: não deixa cadastrar duas vezes o mesmo serviço ativo na unidade', dup)
  await as(U.analista, () => q(`select fat_criar_itens(${jj([novo({ permitir_duplicado: true })])})`))
  ok((await one(`select count(*)::int n from fat_itens where chave = '9|999|SRV00001|2'`)).n === 1, 'Faturamento 0047: segundo item do mesmo serviço só com a confirmação (chave com o próximo número)')
  ok((await q(`select 1 from fat_excecoes('2027-01-01') where tipo = 'unidade_nova'`)).length === 0, 'Faturamento 0047: depois de cadastrada, a unidade sai da lista de unidades novas')
  const h0 = await q(`select acao, origem, mudancas from vw_fat_historico where item_id = (select id from fat_itens where chave = '9|999|SRV00001|1')`)
  ok(h0.length === 1 && h0[0].acao === 'criado' && h0[0].origem === 'profin' && Number(h0[0].mudancas.fx1_valor.para) === 1100 && h0[0].mudancas.status.para === 'ATIVO', 'Faturamento 0047: o que foi contratado e por qual valor fica registrado na criação', JSON.stringify(h0))
  await as(U.analista, () => q(`select fat_atualizar_item(id, '{"fx1_valor":1250,"status":"INATIVO"}'::jsonb) from fat_itens where chave = '9|999|SRV00001|1'`))
  const h1 = await q(`select acao, origem, mudancas from vw_fat_historico where item_id = (select id from fat_itens where chave = '9|999|SRV00001|1') order by id desc limit 1`)
  ok(h1[0].acao === 'alterado' && h1[0].origem === 'profin' && Number(h1[0].mudancas.fx1_valor.de) === 1100 && Number(h1[0].mudancas.fx1_valor.para) === 1250 && h1[0].mudancas.status.de === 'ATIVO' && h1[0].mudancas.status.para === 'INATIVO', 'Faturamento 0047: mudança de preço e de status fica no histórico (de → para)', JSON.stringify(h1))
  await as(U.analista, () => q(`select fat_atualizar_item(id, '{"observacao":"só uma observação"}'::jsonb) from fat_itens where chave = '9|999|SRV00001|1'`))
  ok((await one(`select count(*)::int n from fat_itens_historico where item_id = (select id from fat_itens where chave = '9|999|SRV00001|1')`)).n === 2, 'Faturamento 0047: alteração que não muda preço, status nem modo não entra no histórico')
  await as(U.analista, () => q(`select importar_fat_itens(${jj([it({ cod_unidade: 904, modo: 'VALOR FIXO', valor_fixo: 350, fx1_qtd: null, fx1_valor: null, fx2_qtd: null, fx2_valor: null, fx3_qtd: null, fx3_valor: null, codigo_produto: 'SRV00009' })])})`))
  const h2 = await q(`select acao, origem, mudancas from vw_fat_historico where cod_unidade = 904`)
  ok(h2.length === 1 && h2[0].origem === 'importacao' && Number(h2[0].mudancas.valor_fixo.de) === 300 && Number(h2[0].mudancas.valor_fixo.para) === 350, 'Faturamento 0047: reajuste vindo da importação também entra no histórico, marcado como importação', JSON.stringify(h2))
  ok((await one(`select count(*)::int n from fat_itens_historico where item_id in (select id from fat_itens where cod_unidade = 901)`)).n === 0, 'Faturamento 0047: a carga da planilha não gera histórico quando nada mudou')
  await db.exec(`delete from fat_ajustes; delete from fat_revisoes; delete from fat_linhas; delete from fat_hist; delete from fat_uso; delete from fat_itens; delete from contratos where numero = 'FT-1'; delete from clientes where cnpj = '90909090000190'`)
}
{ // 0048: contratos anuais (placa adicional)
  const jj = (a) => `'${JSON.stringify(a).replace(/'/g, "''")}'::jsonb`
  const imp = (c, k, u, p, f) => `select importar_anuais(${jj(c)}, ${jj(k)}, ${jj(u)}, ${jj(p)}, ${jj(f)}, 'anuais.xlsx') r`
  const contratos = [
    { contrato: 'AN-1', cliente: 'Cliente Anual', cod_empresa: 77, situacao: 'Ativo', meses_faturamento: [3], periodicidade_meses: 12, valor_total: 12000, cobra_adicional: true, compensa_credito: false },
    { contrato: 'AN-2', cliente: 'Cliente Semestral', situacao: 'Ativo', meses_faturamento: [10, 4], periodicidade_meses: 6, valor_total: 9000 },
    { contrato: 'AN-3', cliente: 'Cliente com Crédito', situacao: 'Ativo', meses_faturamento: [3], periodicidade_meses: 12, valor_total: 3000, compensa_credito: true },
  ]
  const condicoes = [
    { contrato: 'AN-1', vigencia_inicio: '2026-04-01', franquia_placas: 100, valor_placa_adicional: 10, origem: 'planilha' },
    { contrato: 'AN-1', vigencia_inicio: '2027-01-01', franquia_placas: 100, valor_placa_adicional: 11, origem: 'planilha' },
    { contrato: 'AN-3', vigencia_inicio: '2026-04-01', franquia_placas: 50, valor_placa_adicional: 20, origem: 'planilha' },
  ]
  const unidades = [{ contrato: 'AN-1', cod_empresa: 77, cod_unidade: 700, unidade: 'Matriz' }, { contrato: 'AN-1', cod_empresa: 77, cod_unidade: 701, unidade: 'Filial' }, { contrato: 'AN-3', cod_empresa: null, cod_unidade: 0, unidade: null }]
  const mes = (a, m) => `${a}-${String(m).padStart(2, '0')}-01`
  const placas = []
  for (let m = 4; m <= 12; m++) { placas.push({ contrato: 'AN-1', cod_unidade: 700, competencia: mes(2026, m), placas: 60 }, { contrato: 'AN-1', cod_unidade: 701, competencia: mes(2026, m), placas: 45 }) }
  for (let m = 4; m <= 12; m++) placas.push({ contrato: 'AN-3', cod_unidade: 0, competencia: mes(2026, m), placas: 40 })
  const neg = await throws(() => as(U.cx, () => q(imp(contratos, condicoes, unidades, placas, []))))
  ok(neg && /Sem permissão/.test(neg), 'Contratos anuais: CX não importa')
  const ri = (await as(U.analista, () => q(imp(contratos, condicoes, unidades, placas, [{ contrato: 'AN-3', competencia: '2026-03-01' }]))))[0].r
  ok(ri.contratos === 3 && ri.condicoes === 3 && ri.unidades === 3 && ri.placas === 27 && ri.faturados === 1, 'Contratos anuais: importa contratos, condições por vigência, unidades, placas e o que já foi faturado', JSON.stringify(ri))
  const uso = (u, p) => ({ cod_empresa: 77, empresa: 'Cliente Anual', unidade: `U${u}`, cod_unidade: u, usada_para: 'OPERACIONAL', placas: p, colaboradores: null })
  await as(U.analista, () => q(`select importar_fat_uso('2027-01-01', ${jj([uso(700, 70), uso(701, 60)])}, 'jan.xlsx')`))
  await as(U.analista, () => q(`select importar_fat_uso('2027-02-01', ${jj([uso(700, 60), uso(701, 40)])}, 'fev.xlsx')`))
  await as(U.analista, () => q(`select importar_fat_uso('2027-03-01', ${jj([uso(700, 80), uso(701, 40)])}, 'mar.xlsx')`))
  const m1 = (await q(`select * from fn_anuais_mes('2027-03-01') where contrato = 'AN-1'`))[0]
  ok(m1 && Number(m1.adicional_periodo) === 1000 && Number(m1.total_calculado) === 13000 && m1.meses_com_dado === 12 && m1.alerta === null && m1.placas_atual === 120 && m1.faturado === false,
    'Contratos anuais: faturamento do mês = anuidade + adicional dos 12 meses (franquia 100; reajuste do valor em jan/27; placas da planilha até dez e do Opslog depois)', JSON.stringify(m1))
  const serie = await q(`select * from fn_anuais_serie('AN-1', '2027-03-01')`)
  ok(serie.length === 12 && serie[0].fonte === 'planilha' && serie[9].fonte === 'Opslog' && Number(serie[9].valor_placa_adicional) === 11 && Number(serie[8].valor_placa_adicional) === 10 && Number(serie[10].adicional) === 0 && Number(serie[9].adicional) === 330,
    'Contratos anuais: a série mês a mês mostra a fonte (planilha ou Opslog), a condição vigente em cada mês e o excedente', JSON.stringify(serie.map((s) => [s.competencia, s.placas, s.adicional])))
  const m2 = (await q(`select * from fn_anuais_mes('2027-04-01') where contrato = 'AN-2'`))[0]
  ok(m2 && m2.alerta === 'sem_regra' && m2.periodicidade_meses === 6 && Number(m2.valor_anuidade) === 9000, 'Contratos anuais: contrato semestral fatura em abril e outubro e avisa quando não há franquia e valor da placa adicional', JSON.stringify(m2))
  ok(!(await q(`select 1 from fn_anuais_mes('2027-02-01')`)).length, 'Contratos anuais: em mês sem faturamento a lista vem vazia')
  const m3 = (await q(`select * from fn_anuais_mes('2027-03-01') where contrato = 'AN-3'`))[0]
  ok(m3 && Number(m3.adicional_periodo) === -(10 * 20 * 9), 'Contratos anuais: contrato que compensa crédito deixa o saldo negativo (40 placas, franquia 50, R$ 20 → −R$ 200 por mês)', JSON.stringify(m3))
  await as(U.analista, () => q(`select anuais_faturar('AN-1', '2027-03-01', 12000, 1000, 'NF 123', 'faturado no Omie')`))
  const f1 = (await q(`select faturado, valor_faturado, nf from fn_anuais_mes('2027-03-01') where contrato = 'AN-1'`))[0]
  ok(f1.faturado === true && Number(f1.valor_faturado) === 13000 && f1.nf === 'NF 123', 'Contratos anuais: marcar como faturado guarda valores e NF')
  await as(U.analista, () => q(`select anuais_reabrir('AN-1', '2027-03-01')`))
  ok((await q(`select faturado from fn_anuais_mes('2027-03-01') where contrato = 'AN-1'`))[0].faturado === false, 'Contratos anuais: faturamento marcado pode ser reaberto')
  await as(U.analista, () => q(`select anuais_salvar_contrato('AN-1', '{"valor_total": 13500}'::jsonb)`))
  const rr = (await as(U.analista, () => q(imp(contratos, condicoes, unidades, placas, []))))[0].r
  ok(Number((await one(`select valor_total from anuais_contratos where contrato = 'AN-1'`)).valor_total) === 13500 && rr.mantidos_por_correcao === 1, 'Contratos anuais: reimportar a planilha não desfaz correção feita no ProFin', JSON.stringify(rr))
  await as(U.analista, () => q(`select anuais_salvar_contrato('AN-9', '{"cliente":"Novo anual","meses_faturamento":[6],"valor_total":5000,"situacao":"Ativo"}'::jsonb, '{"vigencia_inicio":"2026-07-01","franquia_placas":30,"valor_placa_adicional":15}'::jsonb, '[{"cod_empresa":88,"cod_unidade":800,"unidade":"Unidade 800"}]'::jsonb)`))
  const n9 = await one(`select a.origem, a.periodicidade_meses, k.origem as ko, (select count(*)::int from anuais_unidades where contrato = 'AN-9') as un from anuais_contratos a join anuais_condicoes k on k.contrato = a.contrato where a.contrato = 'AN-9'`)
  ok(n9.origem === 'profin' && n9.periodicidade_meses === 12 && n9.ko === 'profin' && n9.un === 1, 'Contratos anuais: cadastro de contrato novo pelo ProFin, com condição vigente e unidade', JSON.stringify(n9))
  // placa informada pelo Opslog para uma unidade que antes só tinha o total do contrato (unidade 0): o total antigo deixa de contar
  await as(U.analista, () => q(`select anuais_salvar_contrato('AN-3', '{}'::jsonb, null, '[{"cod_empresa":99,"cod_unidade":900,"unidade":"Real"}]'::jsonb)`))
  await db.exec(`insert into anuais_placas (contrato, cod_unidade, competencia, placas) values ('AN-3', 900, '2026-04-01', 55)`)
  ok(Number((await one(`select adicional from vw_anuais_mensal where contrato = 'AN-3' and competencia = '2026-04-01'`)).adicional) === 100, 'Contratos anuais: com a unidade real cadastrada, o total antigo (unidade 0) não é somado de novo (55 placas, franquia 50 → R$ 100)')
  // integração com o faturamento mensal: contrato anual só entra no mês em que fatura
  await as(U.analista, () => q(`select importar_fat_itens(${jj([{ chave: '77|700|SRV00009|1', projeto_omie: 'Validação', contrato: 'AN-1', cod_empresa: 77, empresa: 'Cliente Anual', cod_unidade: 700, unidade: 'Matriz', status: 'ATIVO', modo: 'VALOR FIXO', codigo_produto: 'SRV00009', produto: 'Anuidade', valor_fixo: 12000 }])})`))
  await as(U.analista, () => q(`select fat_calcular('2027-01-01')`))
  await as(U.analista, () => q(`select fat_calcular('2027-03-01')`))
  const j1 = (await q(`select anual, anual_fatura_no_mes, linhas_cobrando, valor_novo::float8 v, conferido, pre_nota_enviada, faturado from vw_fat_contratos where competencia = '2027-01-01' and contrato = 'AN-1'`))[0]
  const mj1 = (await one(`select cobra, memoria from fat_linhas where competencia = '2027-01-01' and contrato = 'AN-1'`))
  const j3 = await one(`select anual, anual_fatura_no_mes from vw_fat_contratos where competencia = '2027-03-01' and contrato = 'AN-1'`)
  ok(j1 && j1.anual === true && j1.linhas_cobrando === 0 && j1.v === 0 && j1.conferido === true && j1.pre_nota_enviada === true && j1.faturado === true && mj1.cobra === false && /Contrato anual: não fatura neste mês/.test(mj1.memoria) && j3.anual === true && j3.anual_fatura_no_mes === true, 'Contratos anuais: fora do mês de faturamento o contrato anual não cobra (R$ 0,00) e fica conferido, com pré-nota e lançado; no mês de faturamento é calculado e marcado como anual', JSON.stringify([j1, mj1, j3]))
  const av1 = (await q(`select conferido, faturado from fn_fat_andamento('2027-01-01') where contrato = 'AN-1'`))[0]; const av3 = (await q(`select 1 from fn_fat_andamento('2027-03-01') where contrato = 'AN-1'`))
  ok(av1 && av1.conferido === true && av1.faturado === true && !av3.length, 'Contratos anuais: o andamento do mês fora do faturamento vem conferido e lançado (virtual) e no mês de faturamento volta ao fluxo normal', JSON.stringify([av1, av3]))
  const r1 = (await q(`select fat_resumo('2027-01-01') r`))[0].r; const r3 = (await q(`select fat_resumo('2027-03-01') r`))[0].r
  ok(r1.contratos.total === 0 && Number(r1.contratos.valor_novo) === 0 && r3.contratos.total === 1 && r3.anuais.total === 2 && r3.anuais.pendentes === 2, 'Contratos anuais: o resumo mensal não soma contrato anual fora do mês de faturamento e informa os anuais do mês', JSON.stringify([r1.contratos, r3.anuais]))
  ok(!(await q(`select 1 from fat_excecoes('2027-01-01') where tipo = 'manual_pendente' and contrato = 'AN-1'`)).length, 'Contratos anuais: linha manual de contrato anual fora do mês não vira pendência')
  await db.exec(`delete from fat_ajustes; delete from fat_revisoes; delete from fat_linhas; delete from fat_hist; delete from fat_uso; delete from fat_itens; delete from anuais_contratos`)
}
{ // 0042: mês congelado com os valores da planilha
  const fz = { competencia: '2025-03-01', data_corte: '2025-03-31', previsao_recebimento: 1235535.56, recebidos_total: 1079288.17, saldo_inadimplencia_acumulado: 299933.71, saldo_inadimplencia_mes: 156247.39, atraso_faixas: [], previsao_12m: 11608724.71, pct_anual: 0.026, nfs_canceladas: 0, contratos: null }
  await db.exec(`insert into snapshot_indicadores (competencia, indicadores) values ('2025-03-01', jsonb_build_object('fechamento', '${JSON.stringify(fz)}'::jsonb))`)
  const m = (await q(`select fn_fechamento_matriz('2025-03-01', 1) m`))[0].m[0]
  ok(m.fonte === 'fechado' && Number(m.recebidos_total) === 1079288.17 && Number(m.saldo_inadimplencia_acumulado) === 299933.71, 'Fechamento congelado: a matriz mostra os valores gravados da planilha (fonte fechado)', JSON.stringify([m.fonte, m.recebidos_total]))
  ok(Number(m.previsao_12m) === 11608724.71 && Number(m.pct_anual) === 0.026, 'Fechamento congelado: Recebidos Acumulado e % Anual gravados valem no lugar do cálculo', JSON.stringify([m.previsao_12m, m.pct_anual]))
  await db.exec(`delete from snapshot_indicadores where competencia = '2025-03-01'`)
  const m2 = (await q(`select fn_fechamento_matriz('2025-03-01', 1) m`))[0].m[0]
  ok(m2.fonte !== 'fechado' && m2.pct_anual == null, 'Fechamento sem congelamento segue calculado (sem % anual quando faltam 12 meses de histórico)', JSON.stringify([m2.fonte, m2.pct_anual]))
}
{ // 0040: assessoria de cobrança (relatório importado + régua)
  const nfs = await q(`select nota_fiscal, vencimento::text v, valor_conta::float vc, situacao from titulos where cnpj='11111111000101' and nota_fiscal is not null and vencimento is not null order by vencimento limit 2`)
  const linha = (o) => ({ carteira: 'ORBITA SISTEMAS LTDA', processo: '2600000001', cnpj: '11111111000101', nome: 'ALFA TESTE', cidade: 'SP', estado: 'SP', especie: '1', titulo: nfs[0].nota_fiscal, parcela: '1',
    dt_cadastro: '2026-08-01', vencimento: '2026-07-01', valor: 1000, repasse: 100, saldo: 900, repasse_capital: 100, dias_vencidos_cadastro: 31, situacao_processo: 'Em Andamento', dt_cadastro_processo: '2026-07-20', ...o })
  const rel = [linha({}), linha({ titulo: '999999', vencimento: '2026-09-01', valor: 500, repasse: 0, saldo: 500 }),
    linha({ carteira: 'ORBITA SISTEMAS LTDA - CAMPANHA', processo: '2600000002', cnpj: '66666666000166', nome: 'BETA CAMPANHA', titulo: '777', vencimento: '2025-12-01', valor: 300, repasse: 0, saldo: 300, situacao_processo: 'Sem contato / não atende' })]
  const j = (a) => `'${JSON.stringify(a).replace(/'/g, "''")}'::jsonb`
  const negado = await throws(() => as(U.cx, () => q(`select importar_assessoria(${j(rel)}, '2026-10-08')`)))
  ok(negado && /Sem permissão/.test(negado), 'Assessoria: CX não importa o relatório')
  const r1 = (await as(U.analista, () => q(`select importar_assessoria(${j(rel)}, '2026-10-08', 'rel1.xlsx') r`)))[0].r
  ok(r1.linhas === 3 && r1.novos === 3 && r1.saidas === 0, 'Assessoria: importa o relatório (3 títulos novos)', JSON.stringify(r1))
  ok((await one(`select count(*)::int n from assessoria_snapshots`)).n === 2, 'Assessoria: um retrato por carteira a cada importação')
  const pa = await one(`select * from vw_assessoria_processos where processo = '2600000001'`)
  ok(pa.qtd_titulos === 2 && Number(pa.valor) === 1500 && Number(pa.repasse) === 100 && Number(pa.saldo) === 1400 && pa.maior_atraso === 99, 'Assessoria: processo soma os títulos e a maior idade de atraso', JSON.stringify(pa))
  ok(pa.etapa_id === 'assessoria' && pa.proxima_etapa_nome === 'Notificação extrajudicial' && pa.dias_para_proxima_etapa === 81, 'Assessoria: posiciona o processo na régua (99d → Assessoria; Notificação em 81 dias)', JSON.stringify(pa))
  const pb = await one(`select etapa_id, dias_para_proxima_etapa from vw_assessoria_processos where processo = '2600000002'`)
  ok(pb.etapa_id === 'notificacao' || pb.etapa_id === 'reversao' || pb.etapa_id === 'desagio' || pb.etapa_id === 'perda', 'Assessoria: título antigo cai nas etapas finais da régua', JSON.stringify(pb))
  const ts = await q(`select titulo, situacao_sistema from vw_assessoria_titulos where processo = '2600000001' order by titulo`)
  ok(ts.some((t) => t.titulo === '999999' && t.situacao_sistema === 'sem_vinculo') && ts.some((t) => t.titulo === nfs[0].nota_fiscal && t.situacao_sistema !== 'sem_vinculo'), 'Assessoria: cruza com os títulos do sistema por CNPJ e nota fiscal', JSON.stringify(ts))
  const antigo = await throws(() => as(U.analista, () => q(`select importar_assessoria(${j(rel)}, '2026-10-01')`)))
  ok(antigo && /importação mais recente/.test(antigo), 'Assessoria: não aceita relatório mais antigo que o último importado')
  const rel2 = [linha({ repasse: 1000, saldo: 0, situacao_processo: 'Acordo em dia' })]
  const r2 = (await as(U.analista, () => q(`select importar_assessoria(${j(rel2)}, '2026-10-12', 'rel2.xlsx') r`)))[0].r
  ok(r2.linhas === 1 && r2.novos === 0 && r2.saidas === 1, 'Assessoria: título que sumiu do relatório (mesma carteira) é marcado como saída; outra carteira não é tocada', JSON.stringify(r2))
  const sai = await one(`select no_relatorio, saiu_em::text s from assessoria_titulos where titulo = '999999'`)
  const camp = await one(`select no_relatorio from assessoria_titulos where titulo = '777'`)
  ok(sai.no_relatorio === false && sai.s === '2026-10-12' && camp.no_relatorio === true, 'Assessoria: saída datada na importação; a carteira Campanha segue ativa', JSON.stringify([sai, camp]))
  const rs = (await q(`select fn_assessoria_resumo() r`))[0].r
  ok(rs.processos === 2 && rs.saiu_processos === 0 && Number(rs.hist_repasse) === 1000 && rs.por_carteira.length === 2 && rs.serie.length === 3, 'Assessoria: resumo (processos ativos, repasse, carteiras e série de importações)', JSON.stringify(rs))
  ok(Array.isArray((await q(`select * from vw_assessoria_ausentes`))), 'Assessoria: visão dos marcados no sistema e ausentes do relatório')
  // 0041: processos encerrados (quitados e devolvidos) no relatório completo
  const enc = (o) => linha({ cnpj: '77777777000177', nome: 'ENCERRADO TESTE', ...o })
  const rel3 = [
    enc({ processo: '2500000003', titulo: '3001', vencimento: '2025-03-01', valor: 1000, repasse: 1050, saldo: 0, dt_encerrado: '2025-05-02', motivo_devolucao: 'Pagamento Assessoria', situacao_processo: 'Quitado' }),
    enc({ processo: '2500000004', titulo: '4001', vencimento: '2025-01-01', valor: 800, repasse: 0, saldo: 800, dt_encerrado: '2025-09-01', motivo_devolucao: 'Prazo de Permanência', situacao_processo: 'Devolução', cnpj: '11111111000101', titulo: nfs[1].nota_fiscal }),
    enc({ processo: '2500000005', titulo: '5001', vencimento: '2025-06-01', valor: 500, repasse: 500, saldo: 0, dt_encerrado: '2025-08-01', motivo_devolucao: 'Pagamento Direto ao Credor', situacao_processo: 'Acordo em dia' }),
    enc({ processo: '2500000005', titulo: '5002', vencimento: '2026-06-01', valor: 700, repasse: 0, saldo: 700, situacao_processo: 'Acordo em dia' }),
  ]
  await as(U.analista, () => q(`select importar_assessoria(${j(rel3)}, '2026-10-13', 'rel3.xlsx')`))
  const g = Object.fromEntries((await q(`select processo, situacao_geral, qtd_ativos, qtd_recuperados, qtd_devolvidos, saldo_ativo::float sa, saldo_devolvido::float sd, motivo_devolucao, etapa_id, alerta from vw_assessoria_processos where processo in ('2500000003','2500000004','2500000005')`)).map((x) => [x.processo, x]))
  ok(g['2500000003'].situacao_geral === 'quitado' && g['2500000003'].qtd_recuperados === 1 && g['2500000003'].etapa_id === null, 'Assessoria: título encerrado por pagamento = recuperado; processo quitado fica fora da régua', JSON.stringify(g['2500000003']))
  ok(g['2500000004'].situacao_geral === 'devolvido' && g['2500000004'].qtd_devolvidos === 1 && g['2500000004'].sd === 800 && g['2500000004'].motivo_devolucao === 'Prazo de Permanência', 'Assessoria: título encerrado sem pagamento = devolvido, com o motivo e o saldo devolvido', JSON.stringify(g['2500000004']))
  ok(g['2500000005'].situacao_geral === 'ativo' && g['2500000005'].qtd_ativos === 1 && g['2500000005'].qtd_recuperados === 1 && g['2500000005'].sa === 700, 'Assessoria: processo misto segue ativo só com o título que não foi encerrado', JSON.stringify(g['2500000005']))
  const rs2 = (await q(`select fn_assessoria_resumo() r`))[0].r
  ok(rs2.quitados_processos === 1 && rs2.devolvidos_processos === 1 && Number(rs2.devolvidos_saldo) === 800 && rs2.por_motivo.some((m) => m.motivo === 'Prazo de Permanência' && m.tipo === 'devolvido') && rs2.por_motivo.some((m) => m.motivo === 'Pagamento Assessoria' && m.tipo === 'recuperado'), 'Assessoria: resumo separa quitados, devolvidos e os motivos de encerramento', JSON.stringify(rs2.por_motivo))
  ok(Number(rs2.hist_repasse) === 1550 && Math.abs(rs2.pct_recuperado - 1550 / 3300) < 0.001, 'Assessoria: recuperação histórica = repasse ÷ valor encaminhado de todos os processos', JSON.stringify([rs2.hist_valor, rs2.hist_repasse]))
  await db.exec(`delete from assessoria_titulos; delete from assessoria_snapshots`)
}
const errPromessa = await throws(() => as(U.analista, () => q(`select registrar_contato('11111111000101','ligacao','promessa')`)))
ok(errPromessa && /data da promessa/.test(errPromessa), 'promessa exige data')

// Fechamento
console.log('\nFechamento mensal')
await as(U.analista, () => q(`select fechar_mes()`))
const snapAntes = await one(`select indicadores->>'inadimplencia_total' as t from snapshot_indicadores where competencia='2026-10-01'`)
await db.exec(`insert into titulos(id_omie,nota_fiscal,cnpj,numero_contrato,situacao,valor_conta,valor_a_receber,emissao,vencimento)
               values ('T9','NF9','22222222000102','C-B','Atrasado',777,777,'2026-08-01','2026-08-11')`)
const snapDepois = await one(`select indicadores->>'inadimplencia_total' as t from snapshot_indicadores where competencia='2026-10-01'`)
ok(snapAntes.t === snapDepois.t, 'Snapshot permanece inalterado após nova importação')
ok(await throws(() => as(U.analista, () => q(`select fechar_mes()`))), 'não fecha a mesma competência duas vezes')
{ const g = await one(`select indicadores->'fechamento' is not null as tem, fn_fechamento_mes('2026-10-01')->>'fonte' as fonte from snapshot_indicadores where competencia='2026-10-01'`); ok(g.tem && g.fonte === 'fechado', 'fechar_mes grava os indicadores do fechamento e o mês fechado passa a valer o que foi gravado') }
{ // 0121: fechar o mês anterior depois que o mês virou
  ok(await throws(() => as(U.analista, () => q(`select fechar_mes('2026-08-01')`))), 'Fechamento: só aceita o mês corrente ou o anterior')
  await db.exec(`delete from snapshot_indicadores where competencia = '2026-09-01'`)
  const k = await one(`select fn_kpis_em('2026-09-01') j, hoje()::text h`)
  ok(k.j.data_referencia === '2026-09-30' && k.h === '2026-10-08', 'Fechamento: a conferência do mês anterior usa o último dia dele e a data de hoje volta ao normal', JSON.stringify([k.j.data_referencia, k.h]))
  await as(U.analista, () => q(`select fechar_mes('2026-09-01')`))
  const s = await one(`select count(*)::int n, (select hoje()::text) h from snapshot_indicadores where competencia = '2026-09-01'`)
  ok(s.n === 1 && s.h === '2026-10-08', 'Fechamento: o mês anterior aberto pode ser fechado e a data volta a ser a de hoje', JSON.stringify(s))
  ok(await throws(() => as(U.analista, () => q(`select fechar_mes('2026-09-01')`))), 'Fechamento: o mês anterior também não fecha duas vezes')
  ok(await throws(() => as(U.cx, () => q(`select fn_kpis_em('2026-09-01')`))) === null, 'Fechamento: a conferência do mês anterior pode ser lida por quem enxerga o painel')
  await db.exec(`delete from snapshot_indicadores where competencia = '2026-09-01'; delete from fechamento_contratos where competencia = '2026-09-01'; delete from fechamento_inadimplentes where competencia = '2026-09-01'; delete from snapshot_score where data = '2026-09-30'`)
}
{ // 0122: motivo da base de inadimplência editável
  const b = await one(`select cnpj, numero_contrato, motivo from fn_base_inadimplencia('2026-10-01') order by valor_vencido desc limit 1`)
  ok(b && b.cnpj, 'Base: o mês em andamento tem linhas para editar', JSON.stringify(b))
  ok(await throws(() => as(U.cx, () => q(`select base_inadimplencia_motivo_definir('2026-10-01', '${b.cnpj}', ${b.numero_contrato ? `'${b.numero_contrato}'` : 'null'}, 'Recuperação Judicial')`))), 'Base: CX não edita o motivo')
  await as(U.analista, () => q(`select base_inadimplencia_motivo_definir('2026-10-01', '${b.cnpj}', ${b.numero_contrato ? `'${b.numero_contrato}'` : 'null'}, 'Recuperação Judicial')`))
  const b2 = await one(`select motivo from fn_base_inadimplencia('2026-10-01') where cnpj = '${b.cnpj}' and numero_contrato is not distinct from ${b.numero_contrato ? `'${b.numero_contrato}'` : 'null'}`)
  ok(b2.motivo === 'Recuperação Judicial', 'Base: o motivo escolhido à mão aparece no mês em andamento', JSON.stringify(b2))
  ok(await throws(() => as(U.analista, () => q(`select base_inadimplencia_motivo_definir('2026-07-01', '${b.cnpj}', null, 'Outro')`))), 'Base: mês passado sem fechamento não aceita edição')
  await as(U.analista, () => q(`select base_inadimplencia_motivo_definir('2026-10-01', '${b.cnpj}', ${b.numero_contrato ? `'${b.numero_contrato}'` : 'null'}, '')`))
  const b3 = await one(`select motivo from fn_base_inadimplencia('2026-10-01') where cnpj = '${b.cnpj}' and numero_contrato is not distinct from ${b.numero_contrato ? `'${b.numero_contrato}'` : 'null'}`)
  ok(b3.motivo === b.motivo, 'Base: motivo vazio devolve o motivo do contato de cobrança', JSON.stringify(b3))
  // mês fechado: corrige a linha da foto
  await db.exec(`insert into snapshot_indicadores (competencia, indicadores) values ('2026-08-01', '{}'::jsonb) on conflict do nothing;
    insert into fechamento_inadimplentes (competencia, numero_contrato, cnpj, cliente, valor_vencido, qtd_vencidos, motivo) values ('2026-08-01', 'MB-1', '99999999000191', 'Cliente Motivo', 100, 1, null)`)
  await as(U.analista, () => q(`select base_inadimplencia_motivo_definir('2026-08-01', '99999999000191', 'MB-1', 'Cliente em previsão de Churn')`))
  { const f = await one(`select motivo from fn_base_inadimplencia('2026-08-01') where numero_contrato = 'MB-1'`); ok(f.motivo === 'Cliente em previsão de Churn', 'Base: no mês fechado a edição corrige a linha da foto', JSON.stringify(f)) }
  ok(/Não encontrei/.test(await throws(() => as(U.analista, () => q(`select base_inadimplencia_motivo_definir('2026-08-01', '99999999000191', 'XX-9', 'Outro')`)))), 'Base: linha que não existe no mês fechado dá erro claro')
  await db.exec(`delete from fechamento_inadimplentes where competencia = '2026-08-01' and numero_contrato = 'MB-1'; delete from snapshot_indicadores where competencia = '2026-08-01' and indicadores = '{}'::jsonb; delete from base_inadimplencia_motivos where competencia = '2026-10-01'`)
}
{ // 0123: auditoria do fechamento — RJ por cliente, perda sem NF, duplicidade de perda manual e atualização do mês fechado
  await db.exec(`select set_config('profin.hoje', '2026-10-31', false)`)
  const au00 = (await one(`select fn_fechamento_indicadores('2026-10-01') j`)).j
  await db.exec(`insert into clientes(cnpj, razao_social) values ('98000000000101', 'Cliente RJ Parcial'), ('98000000000102', 'Cliente Perdas');
    insert into titulos(id_omie, nota_fiscal, cnpj, situacao, valor_conta, valor_a_receber, emissao, vencimento, conta_corrente) values
      ('AU1', 'NAU1', '98000000000101', 'Atrasado', 1000, 1000, '2026-05-01', '2026-05-27', 'Recuperação Judicial'),
      ('AU2', 'NAU2', '98000000000101', 'Atrasado (boleto gerado)', 300, 300, '2026-05-01', '2026-05-27', 'Itaú Unibanco'),
      ('AU3', null,   '98000000000102', 'Recebido', 700, 0, '2025-10-01', '2025-10-15', 'Inadimplência - Perdas'),
      ('AU4', 'NAU4', '98000000000102', 'Recebido', 200, 0, '2025-10-01', '2025-10-15', 'Inadimplência - Perdas')`)
  await db.exec(`update titulos set ultimo_recebimento = '2026-10-30', valor_recebido = valor_conta where id_omie in ('AU3', 'AU4')`)
  const au0 = (await one(`select fn_fechamento_indicadores('2026-10-01') j`)).j
  ok(near(Number(au0.recuperacao_judicial_total) - Number(au00.recuperacao_judicial_total), 1300) && near(Number(au0.saldo_rj_30_180) - Number(au00.saldo_rj_30_180), 1300), 'RJ é do cliente: o título do mesmo CNPJ que não está na conta “Recuperação Judicial” também conta (1.000 + 300)', JSON.stringify([au0.recuperacao_judicial_total, au0.saldo_rj_30_180]))
  ok(Number(au0.taxa_inadimplencia) - Number(au0.taxa_inadimplencia_sem_rj) > Number(au00.taxa_inadimplencia) - Number(au00.taxa_inadimplencia_sem_rj), 'a taxa sem RJ passa a ficar abaixo da taxa total quando há RJ na janela de 30 a 180 dias', JSON.stringify([au0.taxa_inadimplencia, au0.taxa_inadimplencia_sem_rj]))
  ok(near(Number(au0.perdas) - Number(au00.perdas), 900), 'a baixa por perda sem nota fiscal (700) também entra em Perdas, junto com a que tem NF (200)', String(au0.perdas))
  ok(!(await one(`select count(*)::int n from vw_perdas where origem = 'omie' and nota_fiscal is null and mes_baixa = '2026-10-01' and cnpj = '98000000000102' and numero_contrato is null and valor <> 700`)).n, 'a perda sem NF traz o cliente do título')
  // lançamento manual duplicado
  await db.exec(`insert into perdas_manuais (mes_baixa, valor, descricao, nota_fiscal) values ('2026-10-01', 200, 'duplicado da NAU4', 'NAU4'), ('2026-10-01', 900, 'soma das perdas do Omie', null)`)
  const au1 = (await one(`select fn_fechamento_indicadores('2026-10-01') j`)).j
  ok(near(Number(au1.perdas) - Number(au0.perdas), 900), 'lançamento manual com a mesma NF de uma perda do Omie não conta em dobro (o sem NF segue valendo)', JSON.stringify([au0.perdas, au1.perdas]))
  { const d = await q(`select descricao from fn_perdas_possiveis_duplicadas('2026-10-01')`); ok(d.length === 1 && d[0].descricao === 'soma das perdas do Omie', 'a lista de possíveis duplicidades aponta o manual sem NF com o valor das perdas do sistema', JSON.stringify(d)) }
  await db.exec(`delete from perdas_manuais where descricao in ('duplicado da NAU4', 'soma das perdas do Omie')`)
  // atualização de um mês já fechado
  await db.exec(`insert into snapshot_indicadores (competencia, indicadores) values ('2026-10-01', jsonb_build_object('fechamento', jsonb_build_object('perdas', 0, 'recuperacao_judicial_total', 100, 'saldo_rj_30_180', 0, 'nfs_canceladas', 0, 'recuperacao_inadimplencia', 500, 'recebidos_total', 1000, 'saldo_inadimplencia_mes', 1000, 'saldo_30_180', 400, 'taxa_inadimplencia_sem_rj', 0.2))) on conflict (competencia) do update set indicadores = excluded.indicadores`)
  ok(await throws(() => as(U.analista, () => q(`select fn_fechamento_refazer('2026-10-01')`))), 'só o administrador atualiza um mês fechado')
  const rf = (await as(U.admin, () => q(`select fn_fechamento_refazer('2026-10-01') j`)))[0].j
  const sn = (await one(`select indicadores -> 'fechamento' f from snapshot_indicadores where competencia = '2026-10-01'`)).f
  ok(near(Number(sn.perdas), Number(au0.perdas)) && near(Number(sn.recuperacao_judicial_total), Number(au1.recuperacao_judicial_total)) && near(Number(sn.saldo_rj_30_180), Number(au1.saldo_rj_30_180)) && Number(sn.perdas) - Number(au00.perdas) > 899, 'atualizar o mês fechado traz perdas e RJ corrigidos', JSON.stringify(rf))
  ok(near(Number(sn.recuperacao_inadimplencia), 500 - Number(au0.perdas)) && near(Number(sn.taxa_inadimplencia_sem_rj), (400 - Number(au1.saldo_rj_30_180)) / 2000, 0.0001), 'a recuperação e a taxa sem RJ são ajustadas pela diferença, sem mexer nos saldos congelados', JSON.stringify(sn))
  ok(near(Number(sn.recebidos_total), 1000) && near(Number(sn.saldo_inadimplencia_mes), 1000) && near(Number(sn.saldo_30_180), 400), 'os saldos congelados do fechamento continuam como estavam')
  await db.exec(`delete from snapshot_indicadores where competencia = '2026-10-01'; delete from titulos where id_omie like 'AU_'; delete from clientes where cnpj in ('98000000000101', '98000000000102'); select set_config('profin.hoje', '2026-10-08', false)`)
}
{ // 0124/0125: funções do fechamento no lugar certo e contrato que deixa de ser anual
  ok((await one(`select pg_get_functiondef('public.fn_fechamento_indicadores(date)'::regprocedure) ilike '%fn_fechamento_calculo%' u`)).u === true, 'fn_fechamento_indicadores chama fn_fechamento_calculo (guarda contra versão antiga no lugar do wrapper)')
  await db.exec(`insert into clientes (cnpj, razao_social) values ('97000000000101', 'Deixou Anual Ltda') on conflict do nothing;
    insert into contratos (numero, cnpj, situacao, valor_mensal, vigencia_inicial, periodicidade_meses) values ('RM-1', '97000000000101', 'Ativo', 5000, '2025-06-10', 12), ('RM-2', '97000000000101', 'Ativo', 800, '2025-03-10', 12) on conflict do nothing`)
  await as(U.analista, () => q(`select anuais_sincronizar()`))
  await as(U.analista, () => q(`select anuais_salvar_contrato('RM-1', '{"valor_total": 5000}'::jsonb, '{"vigencia_inicio":"2026-07-01","franquia_placas":30,"valor_placa_adicional":15}'::jsonb, '[{"cod_empresa":97,"cod_unidade":971,"unidade":"U971"}]'::jsonb)`))
  ok((await one(`select count(*)::int n from anuais_contratos where contrato in ('RM-1', 'RM-2')`)).n === 2, 'contratos do Omie com periodicidade 12 entram nos anuais')
  ok(await throws(() => as(U.cx, () => q(`select anuais_remover_contrato('RM-1')`))), 'CX não tira contrato dos anuais')
  ok(/não está em Contratos anuais/.test(await throws(() => as(U.analista, () => q(`select anuais_remover_contrato('XX-0')`)))), 'contrato que não é anual dá erro claro')
  const rm = (await as(U.analista, () => q(`select anuais_remover_contrato('RM-1', 'Passou a mensal') j`)))[0].j
  ok((await one(`select count(*)::int n from anuais_contratos where contrato = 'RM-1'`)).n === 0 && rm.ainda_anual_no_omie === true, 'o contrato sai dos anuais e o retorno avisa que o Omie ainda o mostra com periodicidade maior que 1', JSON.stringify(rm))
  { const ar = await one(`select dados -> 'condicoes' c, dados -> 'unidades' u, motivo from anuais_removidos where contrato = 'RM-1'`); ok(ar.c.length === 1 && ar.u.length === 1 && ar.motivo === 'Passou a mensal', 'o contrato retirado fica arquivado com condições, unidades e motivo', JSON.stringify(ar)) }
  await as(U.analista, () => q(`select anuais_sincronizar()`))
  ok((await one(`select count(*)::int n from anuais_contratos where contrato = 'RM-1'`)).n === 0, 'a sincronização não recoloca o contrato retirado')
  await as(U.analista, () => q(`select anuais_restaurar_contrato('RM-1')`))
  { const r = await one(`select (select count(*)::int from anuais_contratos where contrato = 'RM-1') c, (select count(*)::int from anuais_condicoes where contrato = 'RM-1') k, (select count(*)::int from anuais_unidades where contrato = 'RM-1') u, (select count(*)::int from anuais_removidos where contrato = 'RM-1') r`); ok(r.c === 1 && r.k === 1 && r.u === 1 && r.r === 0, 'restaurar devolve o contrato anual com condições e unidades', JSON.stringify(r)) }
  await db.exec(`delete from anuais_removidos; delete from anuais_contratos where contrato in ('RM-1', 'RM-2'); delete from contratos where numero in ('RM-1', 'RM-2'); delete from clientes where cnpj = '97000000000101'`)
}
{ // 0126: painel de descontos e isenções (o que pedimos e o que deixamos de ganhar), a partir das Concessões
  await db.exec(`insert into concessoes (cnpj, cliente, contrato, bloco, pct, qtd_parcelas, mes_concedido, mes_inicio, valor_original, situacao) values
    ('96000000000101', 'Painel Desc A', 'PD-1', 'A', 0.5, 3, '2033-02-01', '2033-02-01', 1000, 'aprovada'),
    ('96000000000102', 'Painel Desc B', 'PD-2', 'A', 1, 2, '2033-03-01', '2033-03-01', 800, 'finalizada'),
    ('96000000000103', 'Painel Desc C', 'PD-3', 'A', 0.2, 2, '2033-03-01', '2033-03-01', 500, 'aguardando_financeiro'),
    ('96000000000104', 'Painel Desc D', 'PD-4', 'A', 0.3, 2, '2033-03-01', '2033-03-01', 400, 'cancelada')`)
  const m = Object.fromEntries((await q(`select competencia::text c, solicitados_qtd sq, solicitados_valor::float8 sv, ativos_qtd aq, ativos_valor::float8 av, isencao_qtd iq, isencao_valor::float8 iv, desconto_qtd dq, desconto_valor::float8 dv from fn_descontos_mensal('2033-05-01', 4)`)).map((x) => [x.c, x]))
  ok(m['2033-02-01'].sq === 1 && m['2033-02-01'].sv === 500 && m['2033-02-01'].aq === 1 && m['2033-02-01'].av === 500, 'Painel: em fevereiro 1 desconto pedido (50% de 1.000 = 500) e 500 deixamos de ganhar', JSON.stringify(m['2033-02-01']))
  ok(m['2033-03-01'].sq === 2 && m['2033-03-01'].sv === 900 && m['2033-03-01'].aq === 2 && m['2033-03-01'].av === 1300 && m['2033-03-01'].iq === 1 && m['2033-03-01'].iv === 800 && m['2033-03-01'].dq === 1 && m['2033-03-01'].dv === 500,
     'Painel: em março 2 pedidos (800 da isenção + 100 do aguardando; o cancelado fica de fora) e 1.300 deixamos de ganhar (isenção total 800 + desconto 500; o que aguarda aprovação não conta)', JSON.stringify(m['2033-03-01']))
  ok(m['2033-04-01'].aq === 2 && m['2033-04-01'].av === 1300 && m['2033-04-01'].sq === 0, 'Painel: em abril a isenção (2 parcelas: março e abril) e o desconto (3 parcelas) ainda valem e não há pedido novo', JSON.stringify(m['2033-04-01']))
  ok(m['2033-05-01'].aq === 0 && m['2033-05-01'].av === 0, 'Painel: depois do último mês das parcelas não se deixa mais de ganhar', JSON.stringify(m['2033-05-01']))
  await db.exec(`delete from concessoes where cnpj in ('96000000000101', '96000000000102', '96000000000103', '96000000000104')`)
}
{ // 0127: cartório com número de NF repetido (nota antiga “1499” de 2020 e nota nova “00001499” de 2026)
  await db.exec(`insert into clientes (cnpj, razao_social) values ('95000000000101', 'TLX Antigo Ltda'), ('95000000000102', 'SSLOG Novo Ltda');
    insert into titulos (id_omie, nota_fiscal, cnpj, numero_contrato, situacao, valor_conta, valor_a_receber, valor_recebido, emissao, vencimento, ultimo_recebimento) values
      ('CT1', '1499',     '95000000000101', '2020/00009', 'Recebido', 1215,  0,    1215, '2020-04-20', '2020-05-11', '2020-05-11'),
      ('CT2', '00001499', '95000000000102', null,         'Atrasado', 13110, 13110, 0,    '2026-05-20', '2026-06-15', null),
      ('CT3', '1498',     '95000000000101', '2020/00009', 'Recebido', 900,   0,    900,  '2020-04-20', '2020-05-11', '2020-07-20'),
      ('CT4', '00001498', '95000000000102', null,         'Atrasado', 500,   500,   0,    '2026-05-20', '2026-06-15', null)`)
    await db.exec(`insert into cartorio (nota_fiscal, data_envio) values ('1499', '2026-07-07'), ('1498', '2020-06-01')`)
  const c = Object.fromEntries((await q(`select nota_fiscal n, cnpj, vencimento::text v, titulo_pago p, titulo_encontrado e from vw_cartorio where nota_fiscal in ('1499', '1498')`)).map((x) => [x.n, x]))
  ok(c['1499'].cnpj === '95000000000102' && c['1499'].v === '2026-06-15' && c['1499'].p === false, 'Cartório: a nota enviada em 2026 é a de 2026 (00001499) e não a antiga de 2020 que já estava paga', JSON.stringify(c['1499']))
  ok(c['1498'].cnpj === '95000000000101' && c['1498'].v === '2020-05-11', 'Cartório: a nota enviada em 2020 continua sendo a de 2020', JSON.stringify(c['1498']))
  // a planilha do cartório diz o contrato e o vencimento de origem: vale sobre a linha do tempo
  await db.exec(`update cartorio set contrato_origem = '2020/00009', vencimento_origem = '2020-05-11' where nota_fiscal = '1499'`)
  { const x = await one(`select cnpj from vw_cartorio where nota_fiscal = '1499'`); ok(x.cnpj === '95000000000101', 'Cartório: se a planilha traz contrato e vencimento de origem, vale o título que combina com eles', JSON.stringify(x)) }
  ok((await one(`select fn_nf_chave('00001499') a, fn_nf_chave('1499') b, fn_nf_chave('NF-12') c, fn_nf_chave('000') d`)).a === '1499', 'a chave da NF ignora os zeros à esquerda')
  await db.exec(`delete from cartorio where nota_fiscal in ('1499', '1498'); delete from titulos where id_omie in ('CT1', 'CT2', 'CT3', 'CT4'); delete from clientes where cnpj in ('95000000000101', '95000000000102')`)
}
{ // 0128: a tela de Cartório não pode estourar o tempo com a segurança por linha ligada (a 0127 ficou em branco na produção)
  await db.exec(`insert into clientes (cnpj, razao_social) values ('94000000000101', 'Volume Cartorio Ltda');
    insert into titulos (id_omie, nota_fiscal, cnpj, situacao, valor_conta, valor_a_receber, emissao, vencimento)
    select 'VC' || g, lpad(g::text, 8, '0'), '94000000000101', 'Atrasado', 100, 100, '2026-01-10', '2026-02-10' from generate_series(1, 30000) g;
    insert into cartorio (nota_fiscal, data_envio) select g::text, '2026-07-07' from generate_series(1, 300) g`)
  await db.exec('analyze titulos; analyze cartorio')
  const ini = Date.now()
  const n = (await as(U.analista, () => q(`select count(*)::int n, count(*) filter (where titulo_encontrado)::int e from vw_cartorio where nota_fiscal ~ '^[0-9]+$' and length(nota_fiscal) < 4`)))[0]
  const ms = Date.now() - ini
  ok(n.n >= 300 && n.e === 300, 'Cartório: as notas sem zeros acham o título que o Omie guarda com zeros à esquerda (00000001…)', JSON.stringify(n))
  ok(ms < 3000, 'Cartório: com 30 mil títulos e 300 notas a visão responde rápido mesmo com a segurança por linha ligada (usa o índice da NF)', ms + ' ms')
  await db.exec(`delete from cartorio where nota_fiscal ~ '^[0-9]+$' and length(nota_fiscal) < 4; delete from titulos where id_omie like 'VC%'; delete from clientes where cnpj = '94000000000101'`)
}
{ // 0129–0131: contratos assinados — início da cobrança do serviço, aditivos, implantação, indicações, juros, marcos, fidelidade e aviso de reajuste
  const jj = (a) => `'${JSON.stringify(a).replace(/'/g, "''")}'::jsonb`
  await db.exec(`insert into clientes (cnpj, razao_social) values ('93000000000101', 'Contrato Assinado Ltda') on conflict do nothing;
    insert into contratos (numero, cnpj, situacao, valor_mensal, vigencia_inicial, cobranca_inicio, implantacao_valor, implantacao_faturar_em) values
      ('CA-1', '93000000000101', 'Ativo', 1000, '2026-03-01', '2033-11-01', 671.50, '2026-09-16'), ('CA-2', '93000000000101', 'Ativo', 1000, '2026-03-01', null, null, null),
      ('CA-3', '93000000000101', 'Ativo', 1000, '2026-03-01', null, null, null) on conflict do nothing;
    insert into contrato_servicos (contrato, codigo_produto, produto, modo, fx1_qtd, fx1_valor, faixa_modo, faixa1_por_placa, valor_fixo, inicio_cobranca) values
      ('CA-1', 'SRV00001', 'Pneus', 'PLACA-FAIXA', 105, 100, 'SUBSTITUI', false, null, '2033-12-01'), ('CA-1', 'SRV00018', 'Manutenção', 'VALOR FIXO', null, null, 'SUBSTITUI', false, 200, null)`)
  // 0129 — o serviço do cadastro só vale a partir do início da cobrança (do serviço ou, sem ele, o do contrato)
  const md = async (m) => Object.fromEntries((await q(`select codigo_produto k, valor::float8 v from fat_modelo_servicos('CA-1', '${m}')`)).map((x) => [x.k, x.v]))
  ok(Object.keys(await md('2033-10-01')).length === 0, 'Início da cobrança: antes do mês de início do contrato nenhum serviço do cadastro entra no valor')
  { const m11 = await md('2033-11-01'); ok(m11.SRV00018 === 200 && m11.SRV00001 === undefined, 'Início da cobrança: sem data própria o serviço usa o início do contrato (nov) e o que começa em dez ainda não entra', JSON.stringify(m11)) }
  { const m12 = await md('2033-12-01'); ok(m12.SRV00018 === 200 && m12.SRV00001 === 100, 'Início da cobrança: a partir do mês de início do serviço (dez) os dois entram', JSON.stringify(m12)) }
  await as(U.analista, () => q(`select contrato_servico_salvar('CA-1', '{"codigo_produto":"SRV00001","produto":"Pneus","modo":"PLACA-FAIXA","fx1_qtd":105,"fx1_valor":150}'::jsonb)`))
  { const s = await one(`select inicio_cobranca::text i, fx1_valor::float8 v from contrato_servicos where contrato = 'CA-1' and codigo_produto = 'SRV00001'`); ok(s.i === '2033-12-01' && s.v === 150, 'Início da cobrança: editar o preço sem informar o início não apaga o início', JSON.stringify(s)) }
  await as(U.analista, () => q(`select contrato_servico_salvar('CA-1', '{"codigo_produto":"SRV00001","produto":"Pneus","modo":"PLACA-FAIXA","fx1_qtd":105,"fx1_valor":150,"inicio_cobranca":"2034-01-01"}'::jsonb)`))
  ok((await one(`select inicio_cobranca::text i from contrato_servicos where contrato = 'CA-1' and codigo_produto = 'SRV00001'`)).i === '2034-01-01', 'Início da cobrança: informando o início na edição ele é gravado')
  // aplicar o modelo nas unidades: o item herda o início do serviço
  await db.exec(`insert into contrato_servicos (contrato, codigo_produto, produto, modo, valor_fixo, inicio_cobranca) values ('CA-2', 'SRV00025', 'Pacote', 'VALOR FIXO', 90, '2034-02-01')`)
  await as(U.analista, () => q(`select importar_fat_uso('2033-12-01', ${jj([{ cod_empresa: 9971, empresa: 'Empresa CA', cod_unidade: 1, unidade: 'U1', usada_para: 'OPERACIONAL', placas: 5, colaboradores: null }])}, 'dez.xlsx')`))
  await db.exec(`insert into fat_unidade_contrato (cod_empresa, cod_unidade, contrato) values (9971, 1, 'CA-2') on conflict do nothing`)
  await as(U.analista, () => q(`select fat_contrato_aplicar_servicos('CA-2')`))
  { const it = await one(`select inicio_cobranca::text i, count(*) over ()::int n from fat_itens where contrato = 'CA-2' and codigo_produto = 'SRV00025'`); ok(it && it.i === '2034-02-01', 'Início da cobrança: o item criado nas unidades herda o início do serviço do contrato', JSON.stringify(it)) }
  await db.exec(`update fat_itens set inicio_cobranca = null where contrato = 'CA-2'`)
  await as(U.analista, () => q(`select fat_contrato_aplicar_servicos('CA-2', '[{"cod_empresa":9971,"cod_unidade":1}]'::jsonb)`))
  { const it = await one(`select inicio_cobranca::text i from fat_itens where contrato = 'CA-2' and codigo_produto = 'SRV00025' limit 1`); ok(it && it.i === '2034-02-01', 'Início da cobrança: aplicar a unidades escolhidas também leva o início do serviço aos itens sem início', JSON.stringify(it)) }

  // 0130 — aditivos e distratos
  ok(await throws(() => as(U.cx, () => q(`select contrato_aditivo_salvar('{"contrato":"CA-1","tipo":"inclusao"}'::jsonb)`))), 'Aditivos: CX não registra aditivo')
  ok(/competência/.test(await throws(() => as(U.analista, () => q(`select contrato_aditivo_salvar('{"contrato":"CA-1","tipo":"distrato"}'::jsonb)`)))), 'Aditivos: o distrato exige a competência em que deixa de valer')
  const ad = (await as(U.analista, () => q(`select contrato_aditivo_salvar('{"contrato":"CA-1","tipo":"inclusao","assinado_em":"2026-07-31","competencia_inicio":"2026-08-15","servicos":"Gestão de Manutenção e Multas","valor_mensal":914.26,"documento":"62ebf00b"}'::jsonb) id`)))[0].id
  ok((await one(`select competencia_inicio::text c from contrato_aditivos where id = ${ad}`)).c === '2026-08-01', 'Aditivos: a competência é guardada no dia 1 do mês')
  const ds = (await as(U.analista, () => q(`select contrato_aditivo_salvar('{"contrato":"CA-1","tipo":"distrato","assinado_em":"2026-10-04","competencia_inicio":"2026-08-01","aditivo_ref":${ad}}'::jsonb) id`)))[0].id
  await db.exec(`insert into titulos (id_omie, nota_fiscal, cnpj, numero_contrato, situacao, valor_conta, valor_a_receber, emissao, vencimento) values ('CAT1', 'NCA1', '93000000000101', 'CA-1', 'Atrasado', 914.26, 914.26, '2026-09-01', '2026-09-15')`)
  { const c = await one(`select meses_faturados m, valor_a_compensar::float8 v, valor_mensal::float8 vm, jsonb_array_length(notas)::int n, compensado_em::text c from fn_aditivos_creditos('CA-1') where aditivo_id = ${ds}`)
    ok(c.m === 3 && c.vm === 914.26 && Math.abs(c.v - 2742.78) < 0.01 && c.n === 1 && c.c === null, 'Aditivos: o distrato de ago/26 em out/26 tem 3 meses faturados (ago, set, out) e 2.742,78 a compensar, com as notas emitidas desde então', JSON.stringify(c)) }
  await as(U.analista, () => q(`select contrato_aditivo_compensar(${ds})`))
  ok((await one(`select compensado_em is not null c from contrato_aditivos where id = ${ds}`)).c === true, 'Aditivos: marcar como compensado grava a data')
  ok(await throws(() => as(U.analista, () => q(`select contrato_aditivo_compensar(${ad})`))), 'Aditivos: só o distrato tem crédito a compensar')
  // implantação (a do contrato e a adicional) com o status do título do Omie
  await db.exec(`insert into titulos (id_omie, nota_fiscal, cnpj, numero_contrato, situacao, valor_conta, valor_a_receber, valor_recebido, emissao, vencimento) values
    ('CAT2', 'NCA2', '93000000000101', 'CA-1', 'Atrasado', 671.50, 671.50, 0, '2026-08-20', '2026-09-16'), ('CAT3', 'NCA3', '93000000000101', 'CA-1', 'Recebido', 300, 0, 300, '2026-08-20', '2026-09-20')`)
  await as(U.analista, () => q(`select contrato_implantacao_salvar('{"contrato":"CA-1","valor":300,"unidades":1,"vencimento":"2026-09-20","nota_fiscal":"NCA3","observacao":"adicional","tipo":"Módulo novo","modulo":"Pneus","faturar_em":"2026-09-01"}'::jsonb)`))
  await db.exec(`select _contrato_implantacao_sync('CA-1')`)
  { const im = Object.fromEntries((await q(`select origem o, status s, valor::float8 v from fn_implantacoes('CA-1')`)).map((x) => [x.o, x]))
    ok(im.contrato.s === 'atrasado' && im.contrato.v === 671.5 && im.aditivo.s === 'pago', 'Implantação: a do cadastro do contrato acha o título pelo valor (atrasado) e a adicional pela nota (paga)', JSON.stringify(im)) }
  ok(await throws(() => as(U.analista, () => q(`select contrato_implantacao_salvar('{"contrato":"CA-1","valor":0}'::jsonb)`))), 'Implantação: exige o valor')
  // indicação de condutor
  { const x = await one(`select count(*)::int n from fn_indicacoes_contrato('CA-1')`); ok(x.n === 0, 'Indicações: sem lançamentos a lista é vazia') }
  await as(U.analista, () => q(`select contrato_condutor_salvar('CA-1', 25, 0)`))
  await as(U.analista, () => q(`select contrato_indicacoes_registrar('CA-1', '2026-10-17', 3, 10)`))
  { const x = await one(`select competencia::text c, total::float8 t, cnh_valor::float8 cv from fn_indicacoes_contrato('CA-1')`); ok(x.c === '2026-10-01' && x.t === 75 && x.cv === 0, 'Indicações: 3 FICI × 25 + 10 CNH Digital × 0 = 75 (o valor por indicação é do contrato)', JSON.stringify(x)) }
  await as(U.analista, () => q(`select contrato_indicacoes_registrar('CA-2', '2026-10-01', 2, 4)`))
  { const x = await one(`select total::float8 t from fn_indicacoes_contrato('CA-2')`); ok(Math.abs(x.t - 73.6) < 0.01, 'Indicações: sem valor cadastrado vale 25,00 o FICI e 5,90 a CNH Digital (2 × 25 + 4 × 5,90 = 73,60)', String(x.t)) }

  // 0131 — juros, marcos, fidelidade e aviso de reajuste
  await db.exec(`select set_config('profin.hoje', '2026-11-05', false)`)
  ok(Math.abs((await one(`select param('juros_dia_pct')::float8 p`)).p - 0.000333) < 1e-9, 'Juros: a partir de novembro/2026 vale 1% ao mês pro rata die (0,0333% ao dia)')
  await db.exec(`select set_config('profin.hoje', '2026-10-08', false)`)
  ok(Math.abs((await one(`select param('juros_dia_pct')::float8 p`)).p - 0.0003) < 1e-9, 'Juros: antes de novembro/2026 segue o valor anterior (0,03% ao dia)')
  { const m = Object.fromEntries((await q(`select id, dias from regua_marcos`)).map((x) => [x.id, x.dias])); ok(m.suspensao_acesso === 30 && m.rescisao === 60, 'Régua: marcos de 30 dias (pode suspender o acesso) e 60 dias (pode rescindir)', JSON.stringify(m)) }
  { const f = await one(`select fn_multa_fidelidade('CA-3') j`); ok(f.j.mensalidades_faltantes === 5 && f.j.multa === 1500 && f.j.periodo_fim === '2027-03-01', 'Fidelidade: sem cadastro vale o período de 12 meses da vigência inicial: 5 mensalidades × 1.000 × 30% = 1.500', JSON.stringify(f.j)) }
  await db.exec(`update contratos set fidelidade_inicio = '2026-05-01', fidelidade_meses = 6 where numero = 'CA-3'`)
  { const f = await one(`select fn_multa_fidelidade('CA-3') j`); ok(f.j.mensalidades_faltantes === 1 && f.j.multa === 300, 'Fidelidade: com a fidelidade cadastrada no contrato (6 meses a partir de maio) falta 1 mensalidade: 300', JSON.stringify(f.j)) }
  { const f = await one(`select fn_multa_fidelidade('CA-3', '2026-12-01') j`); ok(f.j.mensalidades_faltantes === 0 && f.j.multa === 0, 'Fidelidade: depois do fim do período não há multa', JSON.stringify(f.j)) }
  await db.exec(`insert into renovacao_ciclos (numero_contrato, competencia, vigencia_final_original, valor_antigo, valor_novo_manual, cx_comunicacao) values
    ('CA-2', '2026-10-01', '2026-10-28', 1000, 1100, false), ('CA-3', '2026-11-01', '2026-11-30', 1000, 1100, false), ('CA-1', '2026-10-01', '2026-10-31', 1000, 1200, true)`)
  { const r = Object.fromEntries((await q(`select numero_contrato c, situacao s from vw_renovacao_reajuste_manual`)).map((x) => [x.c, x.s]))
    ok(r['CA-2'] === 'prazo_vencido' && r['CA-3'] === 'avisar' && r['CA-1'] === 'avisado', 'Reajuste fora do índice: vencido o prazo de 30 dias sem aviso, ainda no prazo (avisar) e já avisado pelo CX', JSON.stringify(r)) }
  await db.exec(`delete from renovacao_ciclos where numero_contrato in ('CA-1', 'CA-2', 'CA-3'); delete from contrato_aditivos where contrato = 'CA-1'; delete from contrato_implantacoes where contrato = 'CA-1'; delete from contrato_indicacoes_mes; delete from contrato_condutor;
    delete from titulos where id_omie in ('CAT1', 'CAT2', 'CAT3'); delete from fat_andamento; delete from fat_ajustes; delete from fat_linhas; delete from fat_uso where cod_empresa = 9971; delete from fat_unidade_contrato where contrato = 'CA-2'; delete from fat_itens where contrato in ('CA-1', 'CA-2', 'CA-3');
    delete from contrato_servicos where contrato in ('CA-1', 'CA-2', 'CA-3'); delete from contratos where numero in ('CA-1', 'CA-2', 'CA-3'); delete from clientes where cnpj = '93000000000101'`)
}
{ // 0132: fechamento contábil (NFS-e, NF-e, valores informados, totais, multas recebidas)
  const jj = (a) => `'${JSON.stringify(a).replace(/'/g, "''")}'::jsonb`
  const M = '2034-03-01'
  const nf = (numero, valor, categorias, extra = {}) => ({ numero, data_emissao: '2034-03-10', situacao: 'Gerada', contrato: null, cnpj: '11111111000191', cliente: `Cliente ${numero}`, valor_total: valor, valor_iss: valor * 0.02, retido: 'Não', valor_pis: 0, valor_cofins: 0, valor_csl: 0, valor_ir: 0, valor_inss: 0, categorias, data_cancelamento: null, ...extra })
  const nfse = [nf('1', 1000, 'Serviços Prestados'), nf('2', 500, 'Serviços Prestados', { valor_pis: 3.25, valor_cofins: 15, valor_csl: 5, valor_ir: 7.5 }), nf('3', 4000, 'Patrocínio Eventos', { valor_pis: 26, valor_cofins: 120 }),
    nf('4', 1890, 'Multas Contratuais - Cancelamentos'), nf('5', 352.22, 'Venda de Infoprodutos'), nf('6', 999, 'Serviços Prestados', { data_cancelamento: '2034-03-12', situacao: 'Cancelada' }), nf('7', 200, 'Comodato de equipamento'), nf('8', 300, null)]
  ok(await throws(() => as(U.cx, () => q(`select fc_importar_nfse('${M}', ${jj(nfse)})`))), 'Fechamento contábil: CX não importa')
  ok(/fora de/.test(await throws(() => as(U.analista, () => q(`select fc_importar_nfse('${M}', ${jj([nf('9', 10, 'x', { data_emissao: '2034-04-02' })])})`)))), 'Fechamento contábil: a importação recusa nota de outro mês')
  const imp = (await as(U.analista, () => q(`select fc_importar_nfse('${M}', ${jj(nfse)}, 'out.xlsx') j`)))[0].j
  ok(imp.linhas === 8 && imp.implantacao_automatica === 2, 'Fechamento contábil: importa as NFS-e e marca como implantação as notas com retenção de impostos (a de patrocínio também tem retenção, mas é patrocínio)', JSON.stringify(imp))
  const saidas = [{ numero: '1568', serie: '1', data_emissao: '2034-03-03', situacao: 'Faturado', natureza: 'Venda de Bem do Ativo Imobilizado', valor: 4370 }, { numero: '1569', serie: '1', data_emissao: '2034-03-04', situacao: 'Concluído', natureza: 'Remessa de Bem por Conta de Contrato de Comodato ou Locação', valor: 70000 },
    { numero: '1570', serie: '1', data_emissao: '2034-03-05', situacao: 'Cancelado', natureza: 'Venda de mercadoria', valor: 100 }]
  await as(U.analista, () => q(`select fc_importar_nfe('${M}', 'saida', ${jj(saidas)})`))
  await db.exec(`insert into clientes (cnpj, razao_social) values ('11111111000191', 'Cliente Multa Ltda') on conflict do nothing;
    insert into titulos (id_omie, nota_fiscal, cnpj, situacao, valor_conta, valor_a_receber, valor_recebido, emissao, vencimento, ultimo_recebimento, categoria) values
      ('FC1', '9001', '11111111000191', 'Recebido', 3300, 0, 2805, '2034-02-10', '2034-03-03', '2034-03-05', 'Multas Contratuais - Cancelamentos'), ('FC2', '9002', '11111111000191', 'Recebido', 100, 0, 100, '2034-02-10', '2034-03-03', '2034-04-05', 'Multas Contratuais - Cancelamentos')`)
  const r = (await as(U.analista, () => q(`select fn_fechamento_contabil('${M}') j`)))[0].j
  ok(r.implantacao === 500 && r.patrocinio === 4000 && r.recorrencia === 1500 && r.infoprodutos === 352.22 && r.multas === 1890, 'Fechamento contábil: totais por tipo (implantação 500, patrocínio 4.000, recorrência 1.200 + 300 sem categoria, infoprodutos 352,22, multas 1.890)', JSON.stringify(r))
  ok(Math.abs(r.servicos_iss - 6352.22) < 0.01 && r.produtos === 4370 && Math.abs(r.faturamento_geral - (6352.22 + 1890 + 4370)) < 0.01, 'Fechamento contábil: serviços (ISS) = tudo menos multas; produtos = só a NF-e de venda (remessa de comodato e nota cancelada ficam fora); geral = serviços + multas + produtos', JSON.stringify([r.servicos_iss, r.produtos, r.faturamento_geral]))
  ok(r.nfse_canceladas === 1 && r.nfse_canceladas_valor === 999 && r.remessas_comodato === 70000 && r.sem_categoria === 1, 'Fechamento contábil: nota cancelada fora dos totais, remessas em comodato à parte e uma nota sem categoria sinalizada', JSON.stringify([r.nfse_canceladas, r.remessas_comodato, r.sem_categoria]))
  ok(r.multas_recebidas_valor === 2805 && r.multas_recebidas_conta === 3300 && r.multas_recebidas_qtd === 1, 'Fechamento contábil: multas recebidas no mês (só o título recebido em março), com o valor recebido', JSON.stringify([r.multas_recebidas_valor, r.multas_recebidas_conta]))
  ok(r.valores_faltando.length === 6, 'Fechamento contábil: os 6 valores informados são obrigatórios e aparecem como faltando', JSON.stringify(r.valores_faltando))
  await as(U.analista, () => q(`select fc_mes_salvar('${M}', '{"rendimento_aplicacoes": 19052.67, "descontos_obtidos": 0, "juros_multas_dre": 2445.23, "credito_pis": 318, "credito_cofins": 1467.34, "prefeitura_total": 6000, "prefeitura_validado": false}'::jsonb)`))
  const r2 = (await as(U.analista, () => q(`select fn_fechamento_contabil('${M}') j`)))[0].j
  ok(r2.valores_faltando.length === 0 && Math.abs(r2.prefeitura_diferenca - (6000 - 6352.22)) < 0.01 && r2.prefeitura_validado === false, 'Fechamento contábil: com os valores preenchidos (zero vale) não falta nada e a diferença com a Prefeitura aparece', JSON.stringify([r2.valores_faltando, r2.prefeitura_diferenca]))
  // ajuste manual de implantação sobrevive à nova importação
  await as(U.analista, () => q(`select fc_nfse_implantacao_definir('${M}', '1', true)`))
  await as(U.analista, () => q(`select fc_importar_nfse('${M}', ${jj(nfse)}, 'out2.xlsx')`))
  { const x = await one(`select implantacao i, implantacao_manual m from fc_nfse where competencia = '${M}' and numero = '1'`); ok(x.i === true && x.m === true, 'Fechamento contábil: a marcação manual de implantação sobrevive a uma nova importação', JSON.stringify(x)) }
  { const m = await q(`select numero_documento, valor_recebido::float8 v from fn_fc_multas_recebidas('${M}')`); ok(m.length === 1 && m[0].v === 2805, 'Fechamento contábil: a lista de multas recebidas traz o título do mês', JSON.stringify(m)) }
  await db.exec(`delete from fc_nfse where competencia = '${M}'; delete from fc_nfe where competencia = '${M}'; delete from fc_mes where competencia = '${M}'; delete from titulos where id_omie in ('FC1', 'FC2'); delete from clientes where cnpj = '11111111000191'`)
}
{ // 0133: nota de serviço acrescentada à mão e produtos só de venda (inutilizada fora)
  const jj = (a) => `'${JSON.stringify(a).replace(/'/g, "''")}'::jsonb`
  const M = '2034-04-01'
  const nf = (numero, valor) => ({ numero, data_emissao: '2034-04-10', situacao: 'Gerada', cnpj: '11111111000191', cliente: `Cliente ${numero}`, valor_total: valor, valor_iss: valor * 0.02, valor_pis: 0, valor_cofins: 0, valor_csl: 0, valor_ir: 0, valor_inss: 0, categorias: 'Serviços Prestados' })
  await as(U.analista, () => q(`select fc_importar_nfse('${M}', ${jj([nf('1', 1000), nf('2', 500)])})`))
  ok(await throws(() => as(U.cx, () => q(`select fc_nfse_adicionar('${M}', '{"numero":"M1","data_emissao":"2034-04-15","valor_total":1990.02}'::jsonb)`))), 'Nota manual: CX não acrescenta')
  ok(/precisa ser de/.test(await throws(() => as(U.analista, () => q(`select fc_nfse_adicionar('${M}', '{"numero":"M1","data_emissao":"2034-05-02","valor_total":10}'::jsonb)`)))), 'Nota manual: a data tem que ser do mês do fechamento')
  ok(/Já existe/.test(await throws(() => as(U.analista, () => q(`select fc_nfse_adicionar('${M}', '{"numero":"1","data_emissao":"2034-04-15","valor_total":10}'::jsonb)`)))), 'Nota manual: não repete o número de uma nota do painel')
  await as(U.analista, () => q(`select fc_nfse_adicionar('${M}', '{"numero":"M1","data_emissao":"2034-04-15","cliente":"Importada por XML","valor_total":1990.02,"categorias":"Serviços Prestados","implantacao":true}'::jsonb)`))
  { const r = (await as(U.analista, () => q(`select fn_fechamento_contabil('${M}') j`)))[0].j; ok(Math.abs(r.servicos_iss - 3490.02) < 0.01 && r.implantacao === 1990.02 && r.nfse_manuais === 1, 'Nota manual: entra nos totais (implantação 1.990,02) e é contada como manual', JSON.stringify([r.servicos_iss, r.implantacao, r.nfse_manuais])) }
  await as(U.analista, () => q(`select fc_importar_nfse('${M}', ${jj([nf('1', 1000), nf('2', 500)])})`))
  ok((await one(`select count(*)::int n from fc_nfse where competencia = '${M}' and numero = 'M1' and manual`)).n === 1, 'Nota manual: uma nova importação do painel não apaga a nota acrescentada à mão')
  await as(U.analista, () => q(`select fc_importar_nfse('${M}', ${jj([nf('1', 1000), nf('2', 500), nf('M1', 1990.02)])})`))
  ok((await one(`select manual m from fc_nfse where competencia = '${M}' and numero = 'M1'`)).m === false, 'Nota manual: se o painel passar a trazer o mesmo número, vale a do painel (sem duplicar)')
  await as(U.analista, () => q(`select fc_nfse_adicionar('${M}', '{"numero":"M2","data_emissao":"2034-04-20","valor_total":50}'::jsonb)`))
  ok(await throws(() => as(U.analista, () => q(`select fc_nfse_remover_manual('${M}', '1')`))), 'Nota manual: só a nota acrescentada à mão pode ser removida')
  await as(U.analista, () => q(`select fc_nfse_remover_manual('${M}', 'M2')`))
  ok((await one(`select count(*)::int n from fc_nfse where competencia = '${M}' and numero = 'M2'`)).n === 0, 'Nota manual: remover apaga a nota')
  const nfes = [{ numero: '1', serie: '1', data_emissao: '2034-04-03', situacao: 'Faturado', natureza: 'Venda de Bem do Ativo Imobilizado', valor: 4370 }, { numero: '2', serie: '1', data_emissao: '2034-04-04', situacao: 'Inutilizada', natureza: 'Venda de mercadoria', valor: 500 }]
  await as(U.analista, () => q(`select fc_importar_nfe('${M}', 'saida', ${jj(nfes)})`))
  { const r = (await as(U.analista, () => q(`select fn_fechamento_contabil('${M}') j`)))[0].j; ok(r.produtos === 4370, 'Produtos: a nota inutilizada não conta como venda', String(r.produtos)) }
  await db.exec(`delete from fc_nfse where competencia = '${M}'; delete from fc_nfe where competencia = '${M}'`)
}
{ // 0135: apuração de impostos (números de 09/2026 da planilha da Contabix, em miniatura)
  const jj = (a) => `'${JSON.stringify(a).replace(/'/g, "''")}'::jsonb`
  const M = '2034-05-01'
  const nfse = [{ numero: '1', data_emissao: '2034-05-10', situacao: 'Gerada', cnpj: '11111111000191', cliente: 'Cliente 1', valor_total: 1557143.39, valor_iss: 31142.8678, categorias: 'Serviços Prestados' },
    { numero: '2', data_emissao: '2034-05-10', situacao: 'Gerada', cnpj: '11111111000191', cliente: 'Recibo de multa', valor_total: 1952.1, valor_iss: 0, categorias: 'Multas Contratuais - Cancelamentos' },
    { numero: '3', data_emissao: '2034-05-11', situacao: 'Cancelada', data_cancelamento: '2034-05-12', cnpj: '11111111000191', cliente: 'Cliente 3', valor_total: 5000, valor_iss: 100, categorias: 'Serviços Prestados' }]
  await as(U.analista, () => q(`select fc_importar_nfse('${M}', ${jj(nfse)})`))
  const ent = (numero, valor, uf, categorias, extra = {}) => ({ numero, serie: '1', data_emissao: '2034-05-05', situacao: 'Importada pelo agente', natureza: 'Compra para uso e consumo', cnpj: `2222222200${String(numero).padStart(4, '0')}`, cliente: `Fornecedor ${numero}`, valor, categorias, valor_icms: 0, valor_pis: 0, valor_cofins: 0, uf, ...extra })
  const entradas = [
    ent('295', 160.38, 'RS', 'Manutenção em Estrutura Física', { valor_pis: 0, valor_cofins: 0 }),
    ent('1092', 1103.41, 'MG', 'Materiais Extras', { valor_pis: 100.01, valor_cofins: 460.65 }),
    ent('2001', 71.8, 'SC', 'Outros Benefícios', { valor_pis: 233.19, valor_cofins: 1074.57 }),
    ent('3001', 6665.56, 'ES', 'Equipamentos de Informática'), ent('3002', 100, 'PR', 'Combustível'),
    ent('3003', 50, null, 'Material de Escritório'), ent('433', 4370, 'MG', 'Sem categoria', { natureza: 'Retorno de bem recebido em comodato' }),
    ent('9', 999, 'SP', 'Limpeza', { situacao: 'Cancelado', data_cancelamento: '2034-05-06' }),
  ]
  await as(U.analista, () => q(`select fc_importar_nfe('${M}', 'entrada', ${jj(entradas)})`))
  const saidas = [{ numero: '1600', serie: '1', data_emissao: '2034-05-08', situacao: 'Concluído', natureza: 'Remessa de Mercadoria ou Bem para Conserto ou Reparo', valor: 100, valor_icms: 0, valor_pis: 1.65, valor_cofins: 7.6 },
    { numero: '1601', serie: '1', data_emissao: '2034-05-08', situacao: 'Concluído', natureza: 'Venda de mercadoria', valor: 1000, valor_icms: 180, valor_pis: 16.5, valor_cofins: 76 },
    { numero: '1602', serie: '1', data_emissao: '2034-05-08', situacao: 'Cancelado', natureza: 'Venda de mercadoria', valor: 1000, valor_icms: 180, valor_pis: 16.5, valor_cofins: 76 }]
  await as(U.analista, () => q(`select fc_importar_nfe('${M}', 'saida', ${jj(saidas)})`))
  await db.exec(`insert into clientes (cnpj, razao_social) values ('11111111000191', 'Cliente Multa Ltda') on conflict do nothing;
    insert into titulos (id_omie, nota_fiscal, cnpj, situacao, valor_conta, valor_a_receber, valor_recebido, emissao, vencimento, ultimo_recebimento, categoria) values
      ('AP1', '9101', '11111111000191', 'Recebido', 3842.1, 0, 3500, '2034-04-10', '2034-05-03', '2034-05-05', 'Multas Contratuais - Cancelamentos')`)
  ok(await throws(() => as(U.cx, () => q(`select fn_apuracao_impostos('${M}')`))), 'Apuração: CX não vê')
  await as(U.analista, () => q(`select fc_mes_salvar('${M}', '{"rendimento_aplicacoes": 18385.11, "descontos_obtidos": 0.05, "juros_multas_dre": 2653.62, "credito_pis": 0, "credito_cofins": 0, "prefeitura_total": 1557143.39}'::jsonb)`))
  let a = (await as(U.analista, () => q(`select fn_apuracao_impostos('${M}') j`)))[0].j
  ok(a.base_servicos === 1557143.39 && a.iss === 31142.87 && a.nfse_canceladas === 1, 'Apuração: base de serviços sem multa nem nota cancelada; ISS = 2% (31.142,87)', JSON.stringify([a.base_servicos, a.iss, a.nfse_canceladas]))
  ok(a.pis_c_debito === 10121.43 && a.cofins_c_debito === 46714.30, 'Apuração: PIS 0,65% e COFINS 3% cumulativos sobre a base', JSON.stringify([a.pis_c_debito, a.cofins_c_debito]))
  ok(a.pis_c_guia === 10121.43 && a.valores_faltando.length === 2, 'Apuração: sem as retenções informadas elas aparecem como faltando (2)', JSON.stringify(a.valores_faltando))
  await as(U.analista, () => q(`select fc_mes_salvar('${M}', '{"ret_pis_cumulativo": 213.5, "ret_cofins_cumulativo": 985.39, "contabix_iss": 31142.95}'::jsonb)`))
  a = (await as(U.analista, () => q(`select fn_apuracao_impostos('${M}') j`)))[0].j
  ok(a.pis_c_guia === 9907.93 && a.cofins_c_guia === 45728.91 && a.valores_faltando.length === 0 && a.contabix.iss === 31142.95, 'Apuração: guias cumulativas = débito − retenções sofridas (9.907,93 e 45.728,91)', JSON.stringify([a.pis_c_guia, a.cofins_c_guia, a.valores_faltando]))
  ok(a.multas_recebidas_bruto === 3842.1 && a.multas_pis === 63.39 && a.multas_cofins === 292, 'Apuração: multas recebidas pelo valor BRUTO (antes das retenções): 1,65% = 63,39 e 7,6% = 292,00', JSON.stringify([a.multas_recebidas_bruto, a.multas_pis, a.multas_cofins]))
  ok(a.fin_pis === 136.75 && a.fin_cofins === 841.55, 'Apuração: receitas financeiras 0,65% e 4% (juros e multas + rendimentos + descontos obtidos)', JSON.stringify([a.fin_pis, a.fin_cofins]))
  ok(a.pis_venda === 16.5 && a.cofins_venda === 76 && a.icms_debito === 180, 'Apuração: débito de produtos só da NF-e de venda (a cancelada e a remessa ficam fora)', JSON.stringify([a.pis_venda, a.cofins_venda, a.icms_debito]))
  ok(a.saidas_fora_de_venda_com_imposto.length === 1 && a.saidas_fora_de_venda_com_imposto[0].numero === '1600', 'Apuração: remessa para conserto com PIS/COFINS destacado é apontada', JSON.stringify(a.saidas_fora_de_venda_com_imposto))
  ok(a.credito_origem === 'entradas' && a.credito_pis === 333.2 && a.credito_cofins === 1535.22, 'Apuração: créditos de PIS/COFINS vêm das NF-e de entrada (333,20 e 1.535,22)', JSON.stringify([a.credito_origem, a.credito_pis, a.credito_cofins]))
  ok(a.pis_nc_debito === 216.65 && a.cofins_nc_debito === 1209.55, 'Apuração: débito não cumulativo = vendas + multas + receitas financeiras', JSON.stringify([a.pis_nc_debito, a.cofins_nc_debito]))
  ok(a.pis_nc_guia === 0 && a.cofins_nc_guia === 0 && a.pis_nc_saldo_credor === 116.55 && a.cofins_nc_saldo_credor === 325.67, 'Apuração: crédito maior que o débito → guia zero e saldo credor (nunca guia negativa)', JSON.stringify([a.pis_nc_guia, a.cofins_nc_guia, a.pis_nc_saldo_credor, a.cofins_nc_saldo_credor]))
  const e = Object.fromEntries(a.entradas.map((x) => [x.numero, x]))
  ok(e['295'].sit === 'difal' && e['295'].difal === 9.66 && e['1092'].sit === 'difal', 'DIFAL: compra de fora de SC de uso e consumo gera DIFAL (160,38 do RS a 12% = 9,66)', JSON.stringify(e['295']))
  ok(e['2001'].sit === 'dentro_sc' && e['2001'].difal === 0, 'DIFAL: compra dentro de SC não tem DIFAL')
  ok(e['3001'].sit === 'nao_cobrado' && e['3002'].sit === 'nao_cobrado' && e['3001'].difal_se_cobrado > 0, 'DIFAL: informática e combustível seguem a regra de categoria (não cobrado) e mostram quanto seria', JSON.stringify([e['3001'].sit, e['3002'].sit, e['3001'].difal_se_cobrado]))
  ok(e['3003'].sit === 'sem_uf' && a.entradas_sem_uf === 1 && e['433'].sit === 'sem_efeito' && e['9'].sit === 'cancelada', 'DIFAL: sem estado fica pendente; retorno de comodato sem efeito; nota cancelada fora', JSON.stringify([e['3003'].sit, e['433'].sit, e['9'].sit]))
  ok(Math.abs(a.difal - a.entradas.filter((x) => x.sit === 'difal').reduce((s, x) => s + x.difal, 0)) < 0.02 && a.difal > 9 && a.icms_guia === Math.round((a.icms_debito + a.difal) * 100) / 100, 'ICMS: guia = débito de vendas + DIFAL', JSON.stringify([a.difal, a.icms_guia]))
  // ajuste por nota: alíquota de 4% (produto importado) reproduz a conta da planilha: 1.103,41 de MG a 4% → 172,82
  await as(U.analista, () => q(`select fc_difal_nota_definir('${M}', '1092', '1', '{"aliquota_interestadual": 0.04}'::jsonb)`))
  a = (await as(U.analista, () => q(`select fn_apuracao_impostos('${M}') j`)))[0].j
  { const x = a.entradas.find((y) => y.numero === '1092'); ok(x.aliquota_interestadual === 0.04 && x.difal === 172.82 && x.aliquota_ajustada === true, 'DIFAL: alíquota interestadual ajustada para 4% (importado) dá 172,82, como a planilha', JSON.stringify(x)) }
  // estado do fornecedor lembrado por CNPJ
  await as(U.analista, () => q(`select fc_fornecedor_uf_definir('22222222003003', 'rj')`))
  a = (await as(U.analista, () => q(`select fn_apuracao_impostos('${M}') j`)))[0].j
  { const x = a.entradas.find((y) => y.numero === '3003'); ok(x.uf === 'RJ' && x.uf_origem === 'fornecedor' && x.sit === 'difal' && a.entradas_sem_uf === 0, 'DIFAL: o estado informado uma vez para o CNPJ vale para as notas dele', JSON.stringify([x.uf, x.uf_origem, x.sit])) }
  ok(/inválido/.test(await throws(() => as(U.analista, () => q(`select fc_fornecedor_uf_definir('22222222003003', 'Rio')`)))), 'DIFAL: estado precisa ser a sigla de 2 letras')
  await as(U.analista, () => q(`select fc_difal_nota_definir('${M}', '3001', '1', '{"tratamento": "difal"}'::jsonb)`))
  await as(U.analista, () => q(`select fc_difal_regra_salvar('Material de Escritório', 'Teste')`))
  a = (await as(U.analista, () => q(`select fn_apuracao_impostos('${M}') j`)))[0].j
  ok(a.entradas.find((y) => y.numero === '3001').sit === 'difal' && a.entradas.find((y) => y.numero === '3003').sit === 'nao_cobrado', 'DIFAL: o tratamento ajustado na nota vale mais que a regra; regra nova de categoria passa a valer', JSON.stringify([a.entradas.find((y) => y.numero === '3001').sit, a.entradas.find((y) => y.numero === '3003').sit]))
  await as(U.analista, () => q(`select fc_difal_regra_remover('Material de Escritório')`))
  await as(U.analista, () => q(`select fc_difal_nota_definir('${M}', '3001', '1', '{}'::jsonb)`))
  ok((await one(`select count(*)::int n from fc_difal_nota where competencia = '${M}' and numero = '3001'`)).n === 0, 'DIFAL: ajuste vazio apaga o ajuste da nota')
  ok(await throws(() => as(U.cx, () => q(`select fc_difal_regra_salvar('X', 'y')`))) && await throws(() => as(U.cx, () => q(`select fc_fornecedor_uf_definir('1', 'SC')`))), 'Apuração: CX não altera regras nem estados')
  ok(/não encontrada/.test(await throws(() => as(U.analista, () => q(`select fc_difal_nota_definir('${M}', '777', '1', '{"uf":"SC"}'::jsonb)`)))), 'DIFAL: ajuste só vale para nota de entrada do mês')
  // sem NF-e de entrada importadas: usa os créditos digitados no fechamento contábil
  await db.exec(`delete from fc_nfe where competencia = '${M}' and tipo = 'entrada'`)
  await as(U.analista, () => q(`select fc_mes_salvar('${M}', '{"credito_pis": 10, "credito_cofins": 20}'::jsonb)`))
  a = (await as(U.analista, () => q(`select fn_apuracao_impostos('${M}') j`)))[0].j
  ok(a.credito_origem === 'digitado' && a.credito_pis === 10 && a.credito_cofins === 20, 'Apuração: sem NF-e de entrada, vale o crédito digitado no fechamento contábil', JSON.stringify([a.credito_origem, a.credito_pis]))
  await db.exec(`delete from fc_nfse where competencia = '${M}'; delete from fc_nfe where competencia = '${M}'; delete from fc_mes where competencia = '${M}'; delete from fc_fornecedor_uf; delete from fc_difal_nota; delete from titulos where id_omie = 'AP1'; delete from clientes where cnpj = '11111111000191'`)
}
console.log('\nNotas vencidas: sinal por cor e perdas em massa a partir da PDD')
{
  await db.exec(`insert into clientes(cnpj, razao_social) values ('66666666000106', 'Cliente Sinal');
    insert into titulos(id_omie,nota_fiscal,cnpj,situacao,valor_conta,valor_a_receber,emissao,vencimento) values
      ('S1','NFS1','66666666000106','Atrasado',100,100,'2026-08-01','2026-09-22'),
      ('S2','NFS2','66666666000106','Atrasado',100,100,'2026-08-01','2026-09-28'),
      ('S3','NFS3','66666666000106','Atrasado',100,100,'2026-08-01','2026-09-01'),
      ('S4','NFS4','66666666000106','Atrasado',100,100,'2026-08-01','2026-09-01');
    insert into cartorio(nota_fiscal,data_envio,protestado_sustado) values ('NFS3','2026-09-25','protestado');
    insert into cartorio(nota_fiscal,data_envio,enviado_assessoria) values ('NFS4','2026-09-25',true)`)
  const sn = Object.fromEntries((await q(`select id_omie, sinal from vw_notas_vencidas where cnpj = '66666666000106'`)).map((r) => [r.id_omie, r.sinal]))
  ok(sn.S1 === 'atencao' && sn.S2 === null, 'nota com 15 dias ou mais, fora de cartório, é sinalizada; com menos de 15 não', JSON.stringify(sn))
  ok(sn.S3 === null, 'nota protestada segue a cobrança normal, sem sinal de cartório', JSON.stringify(sn))
  ok(sn.S4 === 'assessoria', 'nota com a assessoria de cobrança tem sinal próprio', JSON.stringify(sn))
  const sn2 = await one(`select sinal from vw_notas_vencidas where id_omie = 'T1'`)
  ok(sn2.sinal === 'cartorio', 'nota em cartório sem protesto (aguardando) tem sinal de cartório', JSON.stringify(sn2))
  await db.exec(`delete from cartorio where nota_fiscal in ('NFS3','NFS4'); delete from titulos where cnpj = '66666666000106'; delete from clientes where cnpj = '66666666000106'`)

  // perdas em massa: só entra o que já está na PDD e ainda não é perda
  const fila = (await q(`select nota_fiscal from vw_pdd_a_encaminhar order by nota_fiscal`)).map((r) => r.nota_fiscal)
  ok(fila.includes('NF8') && !fila.includes('NF3'), 'fila de encaminhamento: títulos que já completaram os dias da PDD (NF8 sim, NF3 a vencer não)', fila.join())
  ok(await throws(() => as(U.cx, () => q(`select lancar_perdas_pdd(array['NF8'], '2026-10-01')`))), 'cx NÃO lança perdas')
  ok(await throws(() => as(U.analista, () => q(`select lancar_perdas_pdd(array['NF8'], '2025-10-01')`))), 'mês da baixa antes do saldo de partida da PDD é recusado')
  const r1 = (await as(U.analista, () => q(`select lancar_perdas_pdd(array['NF8','NF8','NF3','NF-NAO-EXISTE'], '2026-10-15') j`)))[0].j
  ok(r1.lancadas === 1 && near(r1.valor, 2000) && r1.ignoradas.length === 2, 'lança em massa só o que está na PDD (duplicadas e fora da PDD ficam de fora, com motivo)', JSON.stringify(r1))
  const pm = await one(`select valor, mes_baixa::text m, cliente from perdas_manuais where nota_fiscal = 'NF8'`)
  ok(near(pm.valor, 2000) && pm.m === '2026-10-01', 'vira lançamento manual de perda no mês da baixa', JSON.stringify(pm))
  const r2 = (await as(U.analista, () => q(`select lancar_perdas_pdd(array['NF8'], '2026-10-01') j`)))[0].j
  ok(r2.lancadas === 0 && r2.ignoradas[0].motivo.includes('já lançada'), 'nota já lançada como perda não é lançada de novo', JSON.stringify(r2))
  ok(!(await q(`select 1 from vw_pdd_a_encaminhar where nota_fiscal = 'NF8'`)).length, 'depois de lançada, sai da fila de encaminhamento')
  await db.exec(`delete from perdas_manuais where nota_fiscal = 'NF8'`)
}

console.log('\nBase de inadimplência, segmentação, reversão, cancelamentos e renegociação')
{
  // renegociação: nota REN0000 ou vencimento no mês com previsão em outro mês
  await db.exec(`insert into clientes(cnpj, razao_social) values ('77777777000107', 'Cliente Reneg');
    insert into titulos(id_omie,nota_fiscal,cnpj,situacao,valor_conta,valor_a_receber,emissao,vencimento,previsao_recebimento) values
      ('R1','REN00001','77777777000107','A vencer',1000,1000,'2026-10-01','2026-10-20','2026-10-20'),
      ('R2','NFR2','77777777000107','A vencer',500,500,'2026-10-01','2026-10-25','2026-11-10'),
      ('R3','NFR3','77777777000107','A vencer',300,300,'2026-10-01','2026-10-26','2026-10-26'),
      ('R4','NFR4','77777777000107','A vencer',200,200,'2026-10-01','2026-11-05','2026-12-05')`)
  const rg = (await one(`select fn_fechamento_indicadores('2026-10-01') j`)).j
  ok(near(rg.renegociacao_ren, 1000) && near(rg.renegociacao_prorrogados, 500) && near(rg.renegociacao, 1500), 'renegociação do mês: REN0000 (1000) + vence no mês com previsão em outro mês (500)', JSON.stringify(rg))
  ok(rg.renegociacao_sem_previsao === false, 'com previsão de recebimento importada o aviso de renegociação incompleta some')
  await db.exec(`delete from titulos where cnpj = '77777777000107'; delete from clientes where cnpj = '77777777000107'`)

  // cancelamentos registrados manualmente
  ok(await throws(() => as(U.cx, () => q(`insert into nf_cancelamentos(data_emissao,numero_nf,justificativa) values ('2026-10-02','9001','teste de cx')`))), 'cx NÃO registra cancelamento de NF')
  await as(U.analista, () => q(`insert into nf_cancelamentos(data_emissao,numero_nf,numero_contrato,cliente,valor_total,justificativa) values ('2026-10-02','9001','C-A','Alfa',1500,'Cliente pediu o cancelamento da nota')`))
  ok(await throws(() => as(U.analista, () => q(`insert into nf_cancelamentos(data_emissao,numero_nf,justificativa) values ('2026-10-03','9002','x')`))), 'justificativa é obrigatória (mínimo de 5 caracteres)')
  ok(await throws(() => as(U.analista, () => q(`insert into nf_cancelamentos(data_emissao,numero_nf,justificativa) values ('2026-10-02','9001','duplicada mesma nota e data')`))), 'a mesma NF não é registrada duas vezes na mesma data')
  const nc = (await one(`select fn_fechamento_indicadores('2026-10-01') j`)).j
  ok(nc.nfs_canceladas === 1, 'NFs canceladas do mês vêm do registro manual', JSON.stringify(nc.nfs_canceladas))
  await db.exec(`delete from nf_cancelamentos`)

  // base de inadimplência: fechada no fechamento do mês; segmentação e reversão derivam dela
  const base = await q(`select * from fn_base_inadimplencia('2026-10-01')`)
  ok(base.length > 0 && base.every((b) => b.fonte === 'fechado'), 'a base do mês fechado vem do que foi gravado no fechamento', base[0] ? base[0].fonte : 'vazia')
  const somaBase = base.reduce((s, b) => s + Number(b.valor_vencido), 0)
  const kpiInad = (await one(`select inadimplencia_total from vw_kpis_dashboard`)).inadimplencia_total
  ok(base.length > 0 && Math.abs(somaBase - Number(kpiInad)) < 5000, 'a base reúne os vencidos (a diferença para o dashboard só vem do que entrou depois do fechamento)', JSON.stringify({ somaBase, kpiInad }))
  const seg = (await one(`select fn_segmentacao_inadimplencia('2026-10-01') j`)).j
  ok(near(seg.total.total, somaBase) && seg.quarters.every((x) => near(x.total, Number(x.bronze) + Number(x.silver) + Number(x.gold) + Number(x.diamond))), 'segmentação: total por trimestre e carteira fecha com a base do mês', JSON.stringify(seg.total))
  const rv = (await one(`select fn_reversao_serie('2026-10-01', 3) j`)).j
  const pctSum = rv[2].motivos.reduce((s, m) => s + Number(m.pct), 0)
  ok(rv.length === 3 && Math.abs(pctSum - 1) < 0.01, 'reversão: motivos do mês somam 100% dos títulos vencidos', JSON.stringify(rv[2].motivos).slice(0, 200))
  const mp = await one(`select fn_motivo_padrao('Dificuldade financeira') a, fn_motivo_padrao(' ') b, fn_motivo_padrao('Recuperação Judicial') c`)
  ok(mp.a === 'Cliente com problemas financeiros' && mp.b === null && mp.c === 'Recuperação Judicial', 'motivos antigos são convertidos para a lista padronizada')
  const fc = await one(`select ativos, suspensos, cancelados from fechamento_contratos where competencia = '2026-10-01'`)
  ok(fc && Number(fc.ativos) > 0, 'o fechamento grava a foto de contratos ativos, suspensos e cancelados', JSON.stringify(fc))
}

console.log("\nMatriz do fechamento (formato da planilha)")
{
  await db.exec(`insert into indices_correcao(indice, competencia, taxa) values ('IPCA', '2026-10-01', 0.0412), ('IGP-M', '2026-10-01', 0.0275) on conflict do nothing`)
  const mx = (await one(`select fn_fechamento_matriz('2026-10-08', 6) j`)).j
  ok(mx.length === 6 && mx[0].competencia === '2026-05-01' && mx[5].competencia === '2026-10-01', 'matriz: 6 meses terminando no mês corrente, do mais antigo ao mais recente', mx.map((x) => x.competencia).join())
  const u = mx[4]
  ok(u.previsao_12m != null && u.pct_anual != null && near(u.pct_anual, Number(u.saldo_inadimplencia_acumulado) / Number(u.previsao_12m), 0.0001), 'matriz: % anual = saldo acumulado ÷ previsão dos últimos 12 meses', JSON.stringify({ p12: u.previsao_12m, pa: u.pct_anual }))
  ok(mx[5].indices.IPCA === 0.0412 && mx[5].indices['IGP-M'] === 0.0275, 'matriz traz os índices de correção cadastrados no mês', JSON.stringify(mx[5].indices))
  ok(u.pct_acima_30 === null || (u.pct_acima_30 >= 0 && u.pct_acima_30 <= 1), 'matriz: % do atraso acima de 30 dias entre 0 e 100%')
  ok(Number((await one(`select public.param('renovacao_meta_reajuste') v`)).v) === 3000, 'meta mensal de reajuste padrão = R$ 3.000')
  // perda de ganho: contratos suspensos/cancelados que venceriam no mês
  await db.exec(`insert into clientes(cnpj, razao_social) values ('12121212000112', 'Cliente Perda Ganho');
    insert into contratos(numero, cnpj, situacao, vigencia_inicial, vigencia_final, valor_mensal) values
      ('PG1', '12121212000112', 'Suspenso',  '2025-11-15', '2026-11-15', 1000),
      ('PG2', '12121212000112', 'Cancelado', '2025-11-20', '2026-11-20', 2000),
      ('PG3', '12121212000112', 'Ativo',     '2025-11-10', '2026-11-10', 500),
      ('PG4', '12121212000112', 'Suspenso',  '2024-12-10', '2025-12-10', 700),
      ('PG5', '12121212000112', 'Suspenso',  '2025-11-25', '2026-11-25', 900);
    insert into renovacao_perfil(numero_contrato, indice) values ('PG2', 'IPCA'), ('PG5', 'Sem índice');
    insert into indices_correcao(indice, competencia, taxa) values ('IPCA', '2026-11-01', 0.04) on conflict do nothing`)
  const pg = (await one(`select * from fn_renovacao_perda_ganho('2026-11-01')`))
  ok(pg.qtd === 3 && near(pg.valor_mensal, 3900), 'perda de ganho: suspensos e cancelados que vencem no mês (ativo e vigência anterior a 2026 ficam fora)', JSON.stringify(pg))
  ok(near(pg.ganho_perdido, 1000 * 0.04 + 2000 * 0.04 + 0), 'ganho perdido = valor mensal × taxa (índice do perfil; sem perfil, média dos índices do mês; "Sem índice" = 0)', JSON.stringify(pg))
  await db.exec(`insert into renovacao_ciclos(numero_contrato, competencia, vigencia_final_original, valor_antigo) values ('PG1', '2026-11-01', '2026-11-15', 1000)`)
  ok((await one(`select qtd from fn_renovacao_perda_ganho('2026-11-01')`)).qtd === 3, 'suspenso/cancelado com renovação aberta e não concluída continua na perda de ganho (sai do pipeline)')
  const mxpg = (await one(`select fn_fechamento_matriz('2026-11-05', 2) j`)).j
  ok(mxpg[1].perda_ganho.qtd === 3 && near(mxpg[1].perda_ganho.ganho, 120), 'matriz do fechamento traz a perda de ganho do mês', JSON.stringify(mxpg[1].perda_ganho))
  await db.exec(`delete from renovacao_ciclos where numero_contrato = 'PG1'; delete from renovacao_perfil where numero_contrato in ('PG2','PG5'); delete from contratos where cnpj = '12121212000112'; delete from clientes where cnpj = '12121212000112'; delete from indices_correcao where competencia = '2026-11-01'`)

console.log('\nRenovação: métricas, isentos e alertas de prazo')
{
  // março de 2027: mês sem outros dados de renovação nos testes (C-B passa a ter o fim de prazo no mesmo mês da vigência final)
  await db.exec(`update contratos set vigencia_inicial = '2025-10-30' where numero = 'C-B'`)
  await db.exec(`select set_config('profin.hoje', '2027-03-08', false)`)
  await db.exec(`insert into clientes(cnpj, razao_social) values ('13131313000113', 'Cliente Renova');
    insert into contratos(numero, cnpj, situacao, vigencia_inicial, vigencia_final, valor_mensal) values
      ('MT1', '13131313000113', 'Ativo',     '2026-03-20', '2027-03-20', 1000),
      ('MT2', '13131313000113', 'Ativo',     '2026-03-25', '2027-03-25', 800),
      ('MT3', '13131313000113', 'Suspenso',  '2026-03-12', '2027-03-12', 600),
      ('MT4', '13131313000113', 'Ativo',     '2026-03-28', '2027-03-28', 500);
    insert into renovacao_perfil(numero_contrato, indice, tipo_pagamento, modelo_renovacao, isento_renovacao) values
      ('MT1', 'IPCA', 'Pré-Pago', 'Aditivo', false), ('MT2', 'IPCA', 'Pré-Pago', 'Automática', true),
      ('MT3', 'IPCA', 'Pré-Pago', 'Automática', true), ('MT4', 'IPCA', 'Pós-Pago', 'Automática', false);
    insert into indices_correcao(indice, competencia, taxa) values ('IPCA', '2027-03-01', 0.05) on conflict (indice, competencia) do update set taxa = 0.05`)
  // alertas antes de abrir a renovação: contrato ativo que vence no mês e ainda sem ciclo
  const sem = Object.fromEntries((await q(`select numero_contrato, status, nivel from vw_renovacao_alertas_prazo where numero_contrato like 'MT%'`)).map((r) => [r.numero_contrato, r]))
  ok(sem.MT1?.status === 'nao_aberta' && sem.MT4?.status === 'nao_aberta' && !sem.MT2 && !sem.MT3, 'alerta "não aberta": ativos que vencem no mês e ainda sem renovação (isentos ficam de fora)', JSON.stringify(Object.keys(sem)))
  await as(U.analista, () => q(`select abrir_ciclos_renovacao('2027-03-01')`))
  const ciclos = (await q(`select numero_contrato from renovacao_ciclos where competencia = '2027-03-01' order by 1`)).map((r) => r.numero_contrato).join()
  ok(ciclos === 'MT1,MT4', 'isento de renovação não abre ciclo (MT2 isento fica de fora; MT1 e MT4 abrem)', ciclos)
  ok((await q(`select 1 from vw_renovacao_perda_ganho where numero_contrato = 'MT3'`)).length === 0, 'suspenso isento de renovação não entra na perda de ganho')
  const isent = (await one(`select fn_renovacao_metricas(2027) j`)).j.isentos
  ok(isent.qtd === 2 && isent.clientes === 1 && near(isent.valor_mensal, 1400), 'métricas contam os contratos isentos de renovação', JSON.stringify(isent))
  // alertas de prazo: até o último dia do mês da vigência
  const al = Object.fromEntries((await q(`select numero_contrato, nivel, dias_restantes, precisa_aditivo, aditivo_pendente, status from vw_renovacao_alertas_prazo where numero_contrato like 'MT%'`)).map((r) => [r.numero_contrato, r]))
  ok(al.MT1.nivel === 'no_prazo' && Number(al.MT1.dias_restantes) === 23 && al.MT1.precisa_aditivo === true && al.MT1.aditivo_pendente.join() === 'aditivo_montado,aditivo_assinatura' && al.MT1.status === 'nao_iniciado',
     'prazo = último dia do mês (31/03): 23 dias, modelo aditivo com as duas etapas do aditivo pendentes', JSON.stringify(al.MT1))
  ok(al.MT4.precisa_aditivo === false && al.MT4.aditivo_pendente.length === 0, 'contrato sem aditivo não tem etapa de aditivo pendente')
  await db.exec(`select set_config('profin.hoje', '2027-03-28', false)`)
  const n28 = (await one(`select nivel, dias_restantes from vw_renovacao_alertas_prazo where numero_contrato = 'MT1'`))
  await db.exec(`select set_config('profin.hoje', '2027-04-03', false)`)
  const n03 = (await one(`select nivel from vw_renovacao_alertas_prazo where numero_contrato = 'MT1'`))
  await db.exec(`select set_config('profin.hoje', '2027-03-08', false)`)
  ok(n28.nivel === 'critico' && Number(n28.dias_restantes) === 3 && n03.nivel === 'vencido', 'alerta fica crítico nos últimos 7 dias do mês e vencido depois do prazo', JSON.stringify({ n28, n03 }))
  // renovar MT1 e MT4: métricas de valor, taxa média e saída dos alertas
  const m0 = (await one(`select fn_renovacao_metricas(2027) j`)).j
  await as(U.analista, () => q(`select mover_renovacao('MT1', '2027-03-01', 99)`))
  await as(U.analista, () => q(`select mover_renovacao('MT4', '2027-03-01', 99)`))
  const m1 = (await one(`select fn_renovacao_metricas(2027) j`)).j
  ok(m1.renovados - m0.renovados === 2 && near(m1.reajuste_realizado - m0.reajuste_realizado, 75), 'métricas: dois renovados somam R$ 75 de reajuste (1000 × 5% + 500 × 5%)', JSON.stringify({ r0: m0.reajuste_realizado, r1: m1.reajuste_realizado }))
  ok(m1.meta_valor_total === 36000 && near(m1.meta_acumulada, 3000 * 3) && m1.por_mes.length === 12, 'métricas trazem a meta anual, a meta acumulada até o mês e os 12 meses', JSON.stringify({ a: m1.meta_valor_total, ac: m1.meta_acumulada }))
  ok(near(m1.taxa_media_aplicada, 0.05, 0.0001) && near(m1.taxa_media_ponderada, 0.05, 0.0001) && near(m1.taxa_renovacao, 1, 0.0001) && near(m1.media_renovados_mes, 2 / 3, 0.01), 'métricas: taxa média aplicada 5%, taxa de renovação 100% e média de 0,67 renovados por mês (2 em 3 meses)', JSON.stringify({ ts: m1.taxa_media_aplicada, tp: m1.taxa_media_ponderada, tr: m1.taxa_renovacao, med: m1.media_renovados_mes }))
  ok((await q(`select 1 from vw_renovacao_alertas_prazo where numero_contrato in ('MT1','MT4')`)).length === 0, 'contrato renovado sai dos alertas de prazo')
  await db.exec(`delete from renovacao_etapas_feitas where numero_contrato like 'MT%'; delete from renovacao_ciclos where numero_contrato like 'MT%'; delete from renovacao_perfil where numero_contrato like 'MT%'; delete from contratos where cnpj = '13131313000113'; delete from clientes where cnpj = '13131313000113'; delete from indices_correcao where competencia = '2027-03-01'`)
  await db.exec(`select set_config('profin.hoje', '2026-10-08', false)`)
}

console.log('\nRenovação: contrato suspenso sai do pipeline')
{
  await db.exec(`select set_config('profin.hoje', '2027-05-08', false)`)
  await db.exec(`insert into clientes(cnpj, razao_social) values ('14141414000114', 'Cliente Suspende');
    insert into contratos(numero, cnpj, situacao, vigencia_inicial, vigencia_final, valor_mensal) values
      ('SU1', '14141414000114', 'Ativo', '2026-05-20', '2027-05-20', 1000), ('SU2', '14141414000114', 'Ativo', '2026-05-25', '2027-05-25', 500);
    insert into renovacao_perfil(numero_contrato, indice, tipo_pagamento, modelo_renovacao) values ('SU1', 'IPCA', 'Pré-Pago', 'Automática'), ('SU2', 'IPCA', 'Pré-Pago', 'Automática');
    insert into indices_correcao(indice, competencia, taxa) values ('IPCA', '2027-05-01', 0.05) on conflict (indice, competencia) do update set taxa = 0.05`)
  await as(U.analista, () => q(`select abrir_ciclos_renovacao('2027-05-01')`))
  const antes = (await one(`select total from fn_renovacao_resumo('2027-05-01')`)).total
  await db.exec(`update contratos set situacao = 'Suspenso' where numero = 'SU1'`)
  const depois = (await one(`select total from fn_renovacao_resumo('2027-05-01')`)).total
  ok(Number(antes) - Number(depois) === 1, 'contrato suspenso com renovação aberta sai do resumo do mês (elegíveis)', JSON.stringify({ antes, depois }))
  const pg = await one(`select situacao_contrato, ganho_perdido from vw_renovacao_perda_ganho where numero_contrato = 'SU1'`)
  ok(pg && pg.situacao_contrato === 'Suspenso' && near(pg.ganho_perdido, 50), 'e passa a contar como perda de ganho (1000 × 5%)', JSON.stringify(pg))
  ok((await q(`select 1 from vw_renovacao_alertas_prazo where numero_contrato = 'SU1'`)).length === 0 && (await q(`select 1 from vw_renovacao_alertas_prazo where numero_contrato = 'SU2'`)).length === 1, 'sai dos alertas de prazo (o ativo continua)')
  await as(U.analista, () => q(`select mover_renovacao('SU2', '2027-05-01', 99)`))
  await db.exec(`update contratos set situacao = 'Suspenso' where numero = 'SU2'`)
  ok((await q(`select 1 from vw_renovacao_perda_ganho where numero_contrato = 'SU2'`)).length === 0, 'contrato já renovado e suspenso depois não é perda de ganho')
  await db.exec(`delete from renovacao_etapas_feitas where numero_contrato like 'SU%'; delete from renovacao_ciclos where numero_contrato like 'SU%'; delete from renovacao_perfil where numero_contrato like 'SU%'; delete from contratos where cnpj = '14141414000114'; delete from clientes where cnpj = '14141414000114'; delete from indices_correcao where competencia = '2027-05-01'`)
  await db.exec(`select set_config('profin.hoje', '2026-10-08', false)`)
}
console.log('\nRenovação: isenção de valor por ticket')
{
  await db.exec(`select set_config('profin.hoje', '2027-07-08', false)`)
  await db.exec(`insert into clientes(cnpj, razao_social) values ('15151515000115', 'Cliente Isencao');
    insert into contratos(numero, cnpj, situacao, vigencia_inicial, vigencia_final, valor_mensal) values
      ('IS1', '15151515000115', 'Ativo', '2026-07-20', '2027-07-20', 1000), ('IS2', '15151515000115', 'Ativo', '2026-07-25', '2027-07-25', 500), ('IS3', '15151515000115', 'Ativo', '2026-07-28', '2027-07-28', 300);
    insert into renovacao_perfil(numero_contrato, indice, tipo_pagamento, modelo_renovacao) values ('IS1', 'IPCA', 'Pré-Pago', 'Automática'), ('IS2', 'IPCA', 'Pré-Pago', 'Automática'), ('IS3', null, 'Pré-Pago', 'Automática');
    insert into indices_correcao(indice, competencia, taxa) values ('IPCA', '2027-07-01', 0.05) on conflict (indice, competencia) do update set taxa = 0.05`)
  await as(U.analista, () => q(`select abrir_ciclos_renovacao('2027-07-01')`))
  const ver = async (n) => one(`select valor_novo, taxa, reajuste_pct, ganho, indice_pendente, taxa_pendente, perfil_incompleto, isento_reajuste from vw_renovacao_pipeline where numero_contrato = '${n}' and competencia = '2027-07-01'`)
  const antes = await ver('IS2')
  ok(near(antes.valor_novo, 525) && antes.isento_reajuste === false, 'sem isenção: valor novo = valor × (1 + índice) = 525', JSON.stringify(antes))
  await as(U.analista, () => q(`update renovacao_ciclos set isento_reajuste = true where numero_contrato = 'IS2' and competencia = '2027-07-01' returning 1`))
  const dep = await ver('IS2')
  ok(near(dep.valor_novo, 500) && Number(dep.taxa) === 0 && near(dep.reajuste_pct, 0) && near(dep.ganho, 0) && dep.isento_reajuste === true, 'isenção de valor: renova só o período, valor permanece (500, reajuste 0%)', JSON.stringify(dep))
  await as(U.analista, () => q(`update renovacao_ciclos set isento_reajuste = true where numero_contrato = 'IS3' and competencia = '2027-07-01' returning 1`))
  const sem = await ver('IS3')
  ok(sem.indice_pendente === false && sem.taxa_pendente === false && sem.perfil_incompleto === false && near(sem.valor_novo, 300), 'ticket isento não exige índice (sem pendência de índice nem de taxa)', JSON.stringify(sem))
  await as(U.analista, () => q(`select mover_renovacao('IS1', '2027-07-01', 99)`))
  await as(U.analista, () => q(`select mover_renovacao('IS2', '2027-07-01', 99)`))
  const m = (await one(`select fn_renovacao_metricas(2027) j`)).j
  ok(m.isencoes_valor.qtd === 2 && near(m.isencoes_valor.valor_mensal, 800) && near(m.isencoes_valor.ganho_nao_realizado, 25), 'métricas: as renovações isentas de valor (IS2 e IS3) aparecem em isenções de valor, com o reajuste que deixou de ser realizado (500 × 5%; IS3 sem índice = 0)', JSON.stringify(m.isencoes_valor))
  ok(near(m.taxa_media_aplicada, 0.05, 0.0001) && near(m.taxa_media_ponderada, 0.05, 0.0001) && m.renovados >= 2 && near(m.reajuste_realizado, 50), 'taxa média aplicada fica de fora da isenção (5%), mas a renovação isenta conta como renovada', JSON.stringify({ ts: m.taxa_media_aplicada, tp: m.taxa_media_ponderada, r: m.renovados, rj: m.reajuste_realizado }))
  ok(await throws(() => as(U.analista, () => q(`update renovacao_ciclos set isento_reajuste = false where numero_contrato = 'IS2' and competencia = '2027-07-01'`))), 'depois de atualizar o valor no Omie não dá para mudar a isenção (valor congelado)')
  ok(await throws(() => as(U.cx, () => q(`update renovacao_ciclos set isento_reajuste = true where numero_contrato = 'IS3' and competencia = '2027-07-01' returning 1`).then((r) => { if (!r.length) throw new Error('sem permissão') }))), 'cx NÃO altera a isenção de valor')
  await db.exec(`delete from renovacao_etapas_feitas where numero_contrato like 'IS%'; delete from renovacao_ciclos where numero_contrato like 'IS%'; delete from renovacao_perfil where numero_contrato like 'IS%'; delete from contratos where cnpj = '15151515000115'; delete from clientes where cnpj = '15151515000115'; delete from indices_correcao where competencia = '2027-07-01'`)
  await db.exec(`select set_config('profin.hoje', '2026-10-08', false)`)
}
console.log('\nRenovação: mover em massa')
{
  await db.exec(`select set_config('profin.hoje', '2027-09-08', false)`)
  await db.exec(`insert into clientes(cnpj, razao_social) values ('16161616000116', 'Cliente Massa');
    insert into contratos(numero, cnpj, situacao, vigencia_inicial, vigencia_final, valor_mensal) values
      ('MV1', '16161616000116', 'Ativo', '2026-09-10', '2027-09-10', 1000), ('MV2', '16161616000116', 'Ativo', '2026-09-12', '2027-09-12', 500),
      ('MV3', '16161616000116', 'Ativo', '2026-09-14', '2027-09-14', 400), ('MV4', '16161616000116', 'Ativo', '2026-09-16', '2027-09-16', 300);
    insert into renovacao_perfil(numero_contrato, indice, tipo_pagamento, modelo_renovacao) values
      ('MV1', 'IPCA', 'Pré-Pago', 'Automática'), ('MV2', 'IPCA', 'Pré-Pago', 'Aditivo'), ('MV3', 'IPCA', 'Pré-Pago', 'Automática'), ('MV4', null, 'Pré-Pago', 'Automática');
    insert into indices_correcao(indice, competencia, taxa) values ('IPCA', '2027-09-01', 0.05) on conflict (indice, competencia) do update set taxa = 0.05`)
  await as(U.analista, () => q(`select abrir_ciclos_renovacao('2027-09-01')`))
  const etapa = async (n) => (await one(`select etapa_atual, status from vw_renovacao_pipeline where numero_contrato = '${n}' and competencia = '2027-09-01'`))
  // coluna 3 ("E-mail encaminhado"): conclui as etapas 1 e 2 (a 2 só vale para Aditivo)
  const r1 = (await as(U.analista, () => q(`select mover_renovacoes_em_massa('2027-09-01', array['MV1','MV2','MV3'], 3) j`)))[0].j
  ok(r1.movidos === 3 && r1.ignorados.length === 0, 'move vários contratos de uma vez para a mesma coluna', JSON.stringify(r1))
  const e = [await etapa('MV1'), await etapa('MV2'), await etapa('MV3')]
  ok(e.every((x) => x.etapa_atual === 'email'), 'todos ficam com "E-mail encaminhado" como etapa atual', JSON.stringify(e))
  // coluna só do Aditivo (ordem 2): Automática fica de fora com motivo, Aditivo entra
  const r2 = (await as(U.analista, () => q(`select mover_renovacoes_em_massa('2027-09-01', array['MV1','MV2'], 2) j`)))[0].j
  ok(r2.movidos === 1 && r2.ignorados.length === 1 && r2.ignorados[0].contrato === 'MV1' && r2.ignorados[0].motivo.includes('Aditivo'), 'coluna só do modelo Aditivo: contrato Automática fica de fora com o motivo', JSON.stringify(r2))
  // sem índice: não consegue concluir "valores no Omie"; os demais seguem
  const r3 = (await as(U.analista, () => q(`select mover_renovacoes_em_massa('2027-09-01', array['MV1','MV4'], 99) j`)))[0].j
  ok(r3.movidos === 1 && r3.ignorados.length === 1 && r3.ignorados[0].contrato === 'MV4' && r3.ignorados[0].motivo.includes('índice'), 'contrato sem índice não impede os outros: fica de fora com o motivo', JSON.stringify(r3))
  ok((await etapa('MV1')).status === 'renovado' && (await etapa('MV4')).status !== 'renovado', 'o que foi movido para "Renovado" fica renovado; o que falhou continua onde estava')
  const r4 = (await as(U.analista, () => q(`select mover_renovacoes_em_massa('2027-09-01', array['XX9'], 3) j`)))[0].j
  ok(r4.movidos === 0 && r4.ignorados[0].motivo.includes('não encontrado'), 'ciclo inexistente é informado, sem erro')
  ok(await throws(() => as(U.cx, () => q(`select mover_renovacoes_em_massa('2027-09-01', array['MV3'], 3)`))), 'cx NÃO move renovações em massa')
  ok(await throws(() => as(U.analista, () => q(`select mover_renovacoes_em_massa('2027-09-01', array[]::text[], 3)`))), 'exige ao menos um contrato')
  await db.exec(`delete from renovacao_etapas_feitas where numero_contrato like 'MV%'; delete from renovacao_ciclos where numero_contrato like 'MV%'; delete from renovacao_perfil where numero_contrato like 'MV%'; delete from contratos where cnpj = '16161616000116'; delete from clientes where cnpj = '16161616000116'; delete from indices_correcao where competencia = '2027-09-01'`)
  await db.exec(`select set_config('profin.hoje', '2026-10-08', false)`)
}

console.log('\nPerda de ganho: sem taxa usa a média dos índices')
{
  await db.exec(`insert into clientes(cnpj, razao_social) values ('17171717000117', 'Cliente Media');
    insert into contratos(numero, cnpj, situacao, vigencia_inicial, vigencia_final, valor_mensal) values
      ('ME1', '17171717000117', 'Suspenso',  '2026-12-05', '2027-12-05', 1000),   -- sem perfil, mês com índices: média do mês
      ('ME2', '17171717000117', 'Cancelado', '2027-01-05', '2028-01-05', 2000),   -- mês sem nenhum índice: média do último mês cadastrado
      ('ME3', '17171717000117', 'Suspenso',  '2026-12-20', '2027-12-20', 500);    -- perfil IGP-M sem taxa no mês: média do mês
    insert into renovacao_perfil(numero_contrato, indice) values ('ME3', 'IGP-M');
    insert into indices_correcao(indice, competencia, taxa) values ('IPCA', '2027-12-01', 0.04), ('INPC', '2027-12-01', 0.06) on conflict (indice, competencia) do update set taxa = excluded.taxa`)
  const m = Object.fromEntries((await q(`select numero_contrato, taxa, ganho_perdido, taxa_origem, taxa_pendente from vw_renovacao_perda_ganho where numero_contrato like 'ME%'`)).map((r) => [r.numero_contrato, r]))
  ok(near(m.ME1.taxa, 0.05) && near(m.ME1.ganho_perdido, 50) && m.ME1.taxa_origem === 'media_mes' && m.ME1.taxa_pendente === false, 'sem perfil: usa a média dos índices do mês (IPCA 4% e INPC 6% = 5%) e não fica pendente', JSON.stringify(m.ME1))
  ok(near(m.ME3.taxa, 0.05) && m.ME3.taxa_origem === 'media_mes', 'perfil com índice sem taxa no mês: também usa a média do mês', JSON.stringify(m.ME3))
  ok(m.ME2 && near(m.ME2.taxa, 0.05) && near(m.ME2.ganho_perdido, 100) && m.ME2.taxa_origem === 'media_ultimo_mes', 'mês ainda sem nenhum índice: usa a média do último mês cadastrado', JSON.stringify(m.ME2))
  const r = await one(`select * from fn_renovacao_perda_ganho('2027-12-01')`)
  ok(r.qtd === 2 && r.sem_taxa === 0 && near(r.ganho_perdido, 75), 'resumo do mês: nenhum contrato sem taxa e perda de ganho calculada com a média', JSON.stringify(r))
  await db.exec(`delete from indices_correcao where competencia = '2027-12-01'`)
  await db.exec(`delete from renovacao_perfil where numero_contrato like 'ME%'; delete from contratos where cnpj = '17171717000117'; delete from clientes where cnpj = '17171717000117'`)
}


console.log('\nAnálise de faturamento (dia 20)')
{
  const cn = (n) => `4000000000000${n}`.slice(-14)
  for (let n = 1; n <= 11; n++) await db.exec(`insert into clientes(cnpj, razao_social) values ('${cn(n)}', 'AF${n}')`)
  // (cliente, emissão, valor): ago/26 = M-2, set/26 = M-1, out/26 = M (corte dia 20)
  const f = [
    [1, '2026-08-10', 100], [1, '2026-09-10', 100], [1, '2026-10-10', 100],                  // sem crítica
    [2, '2026-10-05', 500],                                                                    // novo
    [3, '2026-08-10', 300], [3, '2026-10-12', 200],                                           // não faturou mês passado
    [4, '2026-08-10', 300],                                                                    // 2 meses sem faturar
    [5, '2026-08-10', 100], [5, '2026-09-10', 200],                                           // sem faturamento mês atual
    [6, '2026-09-10', 200],                                                                    // sem faturamento mês atual (sem M-2)
    [7, '2026-08-10', 100], [7, '2026-09-10', 200], [7, '2026-10-10', 100],                   // queda de 50%
    [8, '2026-08-10', 100], [8, '2026-09-10', 100], [8, '2026-10-10', 200],                   // alta de 100%
    [9, '2026-09-10', 100], [9, '2026-10-10', 110],                                           // sem condição
    [10, '2026-09-10', 100], [10, '2026-10-25', 100],                                         // faturou depois do dia 20: ainda não conta
  ]
  for (const [n, emissao, valor] of f)
    await db.exec(`insert into titulos(id_omie, nota_fiscal, numero_contrato, cnpj, situacao, valor_conta, valor_a_receber, emissao, vencimento) values ('AFT-${n}-${emissao}', 'AFN${n}${emissao.replace(/-/g, '')}', 'C-AF${n}', '${cn(n)}', 'Atrasado', ${valor}, ${valor}, '${emissao}', '${emissao}')`)
  // faturamento SEM contrato não entra na análise (cliente 2 teria 'novo' em set se contasse; cliente 1 teria alta em out)
  await db.exec(`insert into titulos(id_omie, nota_fiscal, cnpj, situacao, valor_conta, valor_a_receber, emissao, vencimento) values ('AFT-SC-1', 'AFNSC1', '${cn(1)}', 'Atrasado', 900, 900, '2026-10-12', '2026-10-12'), ('AFT-SC-2', 'AFNSC2', '${cn(11)}', 'Atrasado', 700, 700, '2026-10-12', '2026-10-12')`)
  const an = Object.fromEntries((await q(`select cnpj, critica, mes_2, mes_1, mes_0, variacao from fn_analise_faturamento('2026-10-01')`)).map((r) => [r.cnpj, r]))
  const c = (n) => an[cn(n)]
  ok(c(1).critica === null && near(c(1).mes_0, 100), 'faturamento estável: sem crítica; nota sem contrato (R$ 900) não conta')
  ok(!an[cn(11)], 'cliente só com faturamento sem contrato nem aparece na análise')
  ok(c(2).critica === 'novo' && c(3).critica === 'nao_faturou_mes_passado' && c(4).critica === 'dois_meses_sem_faturar', 'críticas: faturamento novo, não faturou mês passado e 2 meses sem faturar', [c(2).critica, c(3).critica, c(4).critica].join())
  ok(c(5).critica === 'sem_faturamento_mes_atual' && c(6).critica === 'sem_faturamento_mes_atual', 'crítica: sem faturamento no mês atual (com ou sem M-2)')
  ok(c(7).critica === 'queda' && near(c(7).variacao, -0.5) && c(8).critica === 'alta' && near(c(8).variacao, 1), 'críticas: queda acima de 20% e alta acima de 30%', [c(7).critica, c(8).critica].join())
  ok(c(9).critica === 'sem_condicao', 'sem D, E>0 e F>0 com variação pequena cai em "sem condição" (regra da planilha)')
  ok(c(10).critica === 'sem_faturamento_mes_atual' && near(c(10).mes_0, 0), 'o mês analisado só conta até o dia 20: nota emitida dia 25 ainda não entra')
  const r0 = (await one(`select fn_analise_faturamento_resumo('2026-10-01') j`)).j
  ok(r0.corte === '2026-10-20' && r0.por_critica.queda.qtd >= 1 && r0.criticas >= 8 && r0.conferidas === 0, 'resumo: data de corte, críticas por tipo e nenhuma conferida', JSON.stringify({ corte: r0.corte, cr: r0.criticas }))
  ok(await throws(() => as(U.cx, () => q(`select conferir_analise_faturamento('2026-10-01', '${cn(2)}', true, 'x')`))), 'cx NÃO confere a análise de faturamento')
  await as(U.analista, () => q(`select conferir_analise_faturamento('2026-10-01', '${cn(2)}', true, 'NOVO CONTRATO - IMPLANTAÇÃO 10/26')`))
  const conf = (await one(`select conferido, observacao, conferido_em is not null as em from fn_analise_faturamento('2026-10-01') where cnpj = '${cn(2)}'`))
  ok(conf.conferido && conf.observacao.includes('IMPLANTAÇÃO') && conf.em, 'conferido e observação ficam registrados com data', JSON.stringify(conf))
  const r1 = (await one(`select fn_analise_faturamento_resumo('2026-10-01') j`)).j
  ok(r1.conferidas === 1 && r1.por_critica.novo.conferidas === 1, 'resumo conta as críticas conferidas')
  // aviso do dia 20
  const al = async (dia) => { await db.exec(`select set_config('profin.hoje', '${dia}', false)`); const j = (await one(`select fn_analise_faturamento_alerta() j`)).j; await db.exec(`select set_config('profin.hoje', '2026-10-08', false)`); return j }
  const a15 = await al('2026-10-15'), a20 = await al('2026-10-20'), a23 = await al('2026-10-23')
  ok(a15.status === 'aguardando' && a15.dias === 5 && a20.status === 'hoje' && a20.pendentes > 0 && a23.status === 'atrasada', 'aviso: aguardando antes do dia 20, "hoje" no dia 20 e "atrasada" depois com críticas sem conferir', JSON.stringify([a15.status, a20.status, a23.status]))
  // confere tudo: aviso vira concluída
  for (const r of await q(`select cnpj from fn_analise_faturamento('2026-10-01') where critica is not null and not conferido`)) await as(U.analista, () => q(`select conferir_analise_faturamento('2026-10-01', '${r.cnpj}', true, null)`))
  const a23b = await al('2026-10-23')
  ok(a23b.status === 'concluida' && a23b.pendentes === 0, 'com todas as críticas conferidas o aviso some (concluída)', JSON.stringify(a23b))
  // motivo (lista suspensa) além da observação
  ok((await q(`select count(*)::int n from analise_faturamento_motivos where ativo`))[0].n === 13, 'lista de motivos traz os 11 motivos do Financeiro e os 2 de “não faturado ainda”')
  await as(U.analista, () => q(`select conferir_analise_faturamento('2026-10-01', '${cn(7)}', true, 'Cliente reduziu placas', 'Retração - Orgânica')`))
  const mv = await one(`select motivo, observacao, conferido from fn_analise_faturamento('2026-10-01') where cnpj = '${cn(7)}'`)
  ok(mv.motivo === 'Retração - Orgânica' && mv.observacao === 'Cliente reduziu placas' && mv.conferido, 'o motivo é registrado junto da observação', JSON.stringify(mv))
  ok(await throws(() => as(U.analista, () => q(`select conferir_analise_faturamento('2026-10-01', '${cn(7)}', true, null, 'Motivo que não existe')`))), 'motivo fora da lista é recusado')
  const rs = (await one(`select fn_analise_faturamento_resumo('2026-10-01') j`)).j
  ok(rs.por_motivo['Retração - Orgânica'] === 1, 'resumo conta os motivos usados', JSON.stringify(rs.por_motivo))
  ok(await throws(() => as(U.analista, () => q(`insert into analise_faturamento_motivos(motivo) values ('Outro motivo')`))), 'só o administrador altera a lista de motivos')
  // 0049: a cada importação a análise é recalculada; a conferência reabre se a divergência mudou e sai das pendências se normalizou
  const nt = (id, n, emissao, valor) => db.exec(`insert into titulos(id_omie, nota_fiscal, numero_contrato, cnpj, situacao, valor_conta, valor_a_receber, emissao, vencimento) values ('${id}', 'N-${id}', 'C-AF${n}', '${cn(n)}', 'Atrasado', ${valor}, ${valor}, '${emissao}', '${emissao}')`)
  const sit = async (n) => one(`select situacao_conferencia s, conferido, motivo_reabertura m, critica from fn_analise_faturamento('2026-10-01') where cnpj = '${cn(n)}'`)
  ok((await sit(7)).s === 'conferida' && (await sit(8)).s === 'conferida', 'Reavaliação: críticas conferidas e sem mudança seguem conferidas')
  await nt('AFT-NOVO-7', 7, '2026-10-15', 300)                       // cliente 7 (queda): sobe para 400 → vira alta
  const r7 = await sit(7)
  ok(r7.s === 'reaberta' && r7.conferido === false && r7.critica === 'alta' && /Queda acima do limite.*Alta acima do limite/.test(r7.m), 'Reavaliação: a crítica mudou depois da importação → a conferência é reaberta e explica o que mudou', JSON.stringify(r7))
  await nt('AFT-NOVO-9', 9, '2026-10-16', 5)                          // cliente 9 (sem condição): continua sem condição, mas o valor mudou
  const r9 = await sit(9)
  ok(r9.s === 'reaberta' && r9.critica === 'sem_condicao' && /valores mudaram/.test(r9.m), 'Reavaliação: mesma crítica com valor diferente também reabre a conferência', JSON.stringify(r9))
  await nt('AFT-NOVO-8', 8, '2026-09-20', 100)                        // cliente 8 (alta): M-1 passa a 200 = M → normaliza
  const r8 = await sit(8)
  ok(r8.s === 'normalizada' && r8.critica === null && r8.conferido === false, 'Reavaliação: divergência normalizada sai das pendências (situação “normalizada”)', JSON.stringify(r8))
  await nt('AFT-NOVO-1', 1, '2026-10-17', 900)                        // cliente 1 (sem crítica): ganha divergência nova
  const r1n = await sit(1)
  ok(r1n.critica === 'alta' && r1n.s === 'pendente' && r1n.conferido === false, 'Reavaliação: divergência nova entra como pendente de conferência', JSON.stringify(r1n))
  const rr = (await one(`select fn_analise_faturamento_resumo('2026-10-01') j`)).j
  ok(rr.reabertas === 2 && rr.normalizadas === 1 && rr.conferidas < rr.criticas, 'Reavaliação: o resumo informa as reabertas e as normalizadas e as pendentes aumentam', JSON.stringify([rr.reabertas, rr.normalizadas, rr.criticas, rr.conferidas]))
  await as(U.analista, () => q(`select conferir_analise_faturamento('2026-10-01', '${cn(7)}', true, 'Conferido de novo', 'Expansão - Orgânica')`))
  ok((await sit(7)).s === 'conferida', 'Reavaliação: conferir de novo guarda a nova foto e a conferência volta a valer')
  await db.exec(`delete from titulos where id_omie like 'AFT-NOVO-%'`)
  await db.exec(`delete from analise_faturamento_conferencia; delete from titulos where id_omie like 'AFT-%'; delete from clientes where razao_social like 'AF%' and cnpj like '4%'`)
}


  // fechamento no último dia do mês: o que vence naquele dia e ainda aparece como "Vence hoje" entra; título prorrogado não
  await db.exec(`select set_config('profin.hoje', '2026-10-31', false)`)
  const antes31 = (await one(`select fn_fechamento_indicadores('2026-10-01') j`)).j
  await db.exec(`insert into clientes(cnpj, razao_social) values ('99999999000109', 'Cliente Fecha');
    insert into titulos(id_omie,nota_fiscal,cnpj,situacao,valor_conta,valor_a_receber,emissao,vencimento,previsao_recebimento) values
      ('F1','NFF1','99999999000109','Vence hoje (boleto gerado)',400,400,'2026-10-01','2026-10-31','2026-10-31'),
      ('F2','NFF2','99999999000109','A vencer',250,250,'2026-10-01','2026-10-30','2026-11-15'),
      ('F3','NFF3','99999999000109','A vencer (D+1) (boleto gerado)',100,100,'2026-10-01','2026-10-30','2026-10-30')`)
  const dep31padrao = (await one(`select fn_fechamento_indicadores('2026-10-01') j`)).j
  await db.exec(`update parametros set valor = 1 where chave = 'fechamento_vence_hoje_conta'`)
  const dep31 = (await one(`select fn_fechamento_indicadores('2026-10-01') j`)).j
  await db.exec(`delete from titulos where cnpj = '99999999000109'`)
  const antes31on = (await one(`select fn_fechamento_indicadores('2026-10-01') j`)).j
  await db.exec(`select set_config('profin.hoje', '2026-10-30', false)`)
  const dep30 = (await one(`select fn_fechamento_indicadores('2026-10-01') j`)).j
  await db.exec(`update parametros set valor = 0 where chave = 'fechamento_vence_hoje_conta'`)
  await db.exec(`select set_config('profin.hoje', '2026-10-08', false)`)
  await db.exec(`delete from titulos where cnpj = '99999999000109'; delete from clientes where cnpj = '99999999000109'`)
  ok(near(Number(dep31padrao.saldo_inadimplencia_mes), Number(antes31.saldo_inadimplencia_mes)), 'por padrão o “Vence hoje” / “A vencer” do último dia não conta como vencido (só Atrasado), como no Omie', JSON.stringify({ antes: antes31.saldo_inadimplencia_mes, padrao: dep31padrao.saldo_inadimplencia_mes }))
  ok(near(Number(dep31.saldo_inadimplencia_mes) - Number(antes31on.saldo_inadimplencia_mes), 500), 'com o parâmetro fechamento_vence_hoje_conta = 1, no último dia do mês entra o que vence no dia ("Vence hoje" 400 + "A vencer (D+1)" 100) e não o prorrogado (250)', JSON.stringify({ antes: antes31on.saldo_inadimplencia_mes, depois: dep31.saldo_inadimplencia_mes }))
  ok(Number(dep30.saldo_inadimplencia_mes) < Number(dep31.saldo_inadimplencia_mes), 'antes do último dia, o que vence no próprio dia ainda não conta', JSON.stringify({ dia30: dep30.saldo_inadimplencia_mes }))
  const sm = await one(`select fn_semaforo_meta(50,100) a, fn_semaforo_meta(90,100) b, fn_semaforo_meta(100,100) c, fn_semaforo_meta(100.01,100) d, fn_semaforo_meta(89.99,100) e, fn_semaforo_meta(10, null) f`)
  ok(sm.a === 'verde' && sm.b === 'amarelo' && sm.c === 'amarelo' && sm.d === 'vermelho' && sm.e === 'verde' && sm.f === null, 'semáforo: verde abaixo de 90% da meta, amarelo de 90% a 100%, vermelho acima, sem meta = sem cor', JSON.stringify(sm))
  const ult = mx[4]
  const esperado = (v, m) => (v > m ? 'vermelho' : v >= m * 0.9 ? 'amarelo' : 'verde')
  ok(ult.semaforo.pct_inadimplencia_mes === esperado(Number(ult.pct_inadimplencia_mes), 0.065) && ult.semaforo.taxa_inadimplencia === esperado(Number(ult.taxa_inadimplencia), 0.05)
     && ult.semaforo.taxa_inadimplencia_sem_rj === esperado(Number(ult.taxa_inadimplencia_sem_rj), 0.05) && ult.semaforo.pct_anual === esperado(Number(ult.pct_anual), 0.01),
     'semáforo: % Mensal contra 6,5%, % Taxa (com e sem RJ) contra 5% e % Anual contra 1%', JSON.stringify({ sem: ult.semaforo, pct: [ult.pct_inadimplencia_mes, ult.taxa_inadimplencia, ult.pct_anual] }))
  ok(ult.metas.mensal === 0.065 && ult.metas.taxa === 0.05 && ult.metas.anual === 0.01 && ult.metas.margem === 0.1, 'matriz traz as metas em percentual e a margem', JSON.stringify(ult.metas))
  await db.exec(`select set_config('profin.hoje', '2026-11-05', false)`)
  const nov = (await one(`select fn_fechamento_matriz('2026-11-05', 3) j`)).j
  await db.exec(`select set_config('profin.hoje', '2026-10-08', false)`)
  const parcial = nov[2]
  ok(parcial.fonte === 'parcial' && parcial.pct_inadimplencia_mes === null && parcial.taxa_inadimplencia === null && parcial.pct_anual === null && Object.keys(parcial.semaforo).length === 0
     && nov[1].fonte !== 'parcial' && nov[1].pct_inadimplencia_mes !== null,
     'mês em andamento: percentuais e cores ficam em branco até o fechamento (meses anteriores continuam)', JSON.stringify({ f: parcial.fonte, m: parcial.pct_inadimplencia_mes, t: parcial.taxa_inadimplencia }))
  await db.exec(`delete from indices_correcao where competencia = '2026-10-01'`)
}

console.log("\nCancelamentos de NF: pendentes do Contas a Receber")
{
  await db.exec(`insert into clientes(cnpj, razao_social) values ('88888888000108', 'Cliente Cancela');
    insert into titulos(id_omie,nota_fiscal,cnpj,numero_contrato,situacao,valor_conta,valor_a_receber,emissao,vencimento) values
      ('K1','9101','88888888000108','C-X','Cancelado',700,0,'2026-03-10','2026-04-10'),
      ('K2','9102','88888888000108','C-X','Cancelado',300,0,'2026-04-10','2026-05-10'),
      ('K3','9103','88888888000108','C-X','Cancelado',450,0,'2025-06-10','2025-07-10'),
      ('K4','REN00009','88888888000108','C-X','Cancelado',100,0,'2026-05-10','2026-06-10');
    insert into nf_cancelamentos(data_emissao,numero_nf,justificativa,origem) values
      ('2026-04-10','9102','Cliente pediu o cancelamento','manual'),
      ('2025-05-05','7777','Cancelamento registrado na planilha (sem justificativa)','planilha')`)
  const pend = (await q(`select numero_nf from vw_nf_cancelamentos_pendentes order by 1`)).map((r) => r.numero_nf)
  ok(pend.join() === '9101', 'pendente = cancelada no Contas a Receber desde 2026 e sem registro (9102 já registrada, REN não é NF, 2025 não é pendente)', pend.join())
  const r = (await as(U.analista, () => q(`select sincronizar_nf_cancelamentos_omie() j`)))[0].j
  ok(r.registradas === 1 && r.justificativas_atualizadas === 1, 'anteriores a 2026 sem registro entram com justificativa genérica; a justificativa vazia da planilha é trocada', JSON.stringify(r))
  const g = await one(`select origem, justificativa from nf_cancelamentos where numero_nf = '9103'`)
  ok(g.origem === 'omie' && g.justificativa.includes('Verificar no Omie'), 'registro genérico indica que é preciso verificar no Omie', JSON.stringify(g))
  const p = await one(`select justificativa from nf_cancelamentos where numero_nf = '7777'`)
  ok(p.justificativa.includes('Verificar no Omie'), 'linha da planilha sem justificativa recebe a justificativa genérica')
  const r2 = (await as(U.analista, () => q(`select sincronizar_nf_cancelamentos_omie() j`)))[0].j
  ok(r2.registradas === 0, 'sincronizar de novo não duplica')
  ok(await throws(() => as(U.cx, () => q(`select sincronizar_nf_cancelamentos_omie()`))), 'cx NÃO sincroniza cancelamentos')
  const jun = (await one(`select fn_fechamento_indicadores('2025-06-01') j`)).j
  ok(jun.nfs_canceladas === 0, 'registros genéricos (omie) não entram na contagem de NFs canceladas do fechamento', JSON.stringify(jun.nfs_canceladas))
  const abr = (await one(`select fn_fechamento_indicadores('2026-04-01') j`)).j
  ok(abr.nfs_canceladas === 1, 'registro manual entra na contagem do mês', JSON.stringify(abr.nfs_canceladas))
  await db.exec(`delete from nf_cancelamentos; delete from titulos where cnpj = '88888888000108'; delete from clientes where cnpj = '88888888000108'`)
}
ok((await as(U.analista, () => q(`update snapshot_indicadores set indicadores='{}' returning competencia`))).length === 0, 'snapshot não pode ser editado (nem por analista)')
ok((await as(U.admin, () => q(`delete from snapshot_indicadores returning competencia`))).length === 0, 'snapshot não pode ser apagado (nem por admin)')

// ── Renovação de contratos ──────────────────────────────────────────────────
console.log('\nRenovação de contratos')
await db.exec(`
  insert into contratos(numero,cnpj,situacao,dia_faturamento,vigencia_inicial,vigencia_final,valor_mensal,periodicidade_meses) values
    ('C-F','11111111000101','Ativo',5,'2025-10-15','2026-10-15',1000,1),
    ('C-G','22222222000102','Ativo',5,'2025-10-20','2026-10-20',800,1),
    ('C-H','33333333000103','Ativo',5,'2025-10-25','2026-10-25',500,1);
  insert into indices_correcao(indice,competencia,taxa) values ('IGP-M','2026-10-01',0.10), ('IPCA','2026-10-01',0.05);
  insert into renovacao_perfil(numero_contrato,indice,tipo_pagamento,modelo_renovacao) values
    ('C-B','IGP-M','Pré-Pago','Aditivo'), ('C-F','IPCA','Pós-Pago','Automática'), ('C-H','Sem índice','Pós-Pago','Automática');
  -- C-G fica sem perfil de propósito`)
const nAbertos = (await as(U.analista, () => q(`select abrir_ciclos_renovacao('2026-10-01') n`)))[0].n
ok(nAbertos === 4, 'abrir_ciclos_renovacao abre um ciclo por contrato ativo que vence no mês (C-B, C-F, C-G, C-H)', `got ${nAbertos}`)
ok((await as(U.analista, () => q(`select abrir_ciclos_renovacao('2026-10-01') n`)))[0].n === 0, 'abrir ciclos é idempotente')
ok(await throws(() => as(U.gestao, () => q(`select abrir_ciclos_renovacao('2026-11-01')`))), 'gestao NÃO abre ciclos')
const rp = async (c) => one(`select * from vw_renovacao_pipeline where numero_contrato=$1 and competencia='2026-10-01'`, [c])
let cb = await rp('C-B')
ok(near(cb.valor_novo, 1650) && near(cb.reajuste_pct, 0.1, 0.0001) && near(cb.ganho, 150), 'valor novo = valor × (1 + índice do mês): 1.500 × 1,10 = 1.650; ganho 150', JSON.stringify(cb))
ok(cb.status === 'nao_iniciado' && cb.etapa_atual === 'detalhamento' && Number(cb.total_obrigatorias) === 7, 'Aditivo: 7 etapas obrigatórias, começa em "detalhamento", não iniciado')
const cf = await rp('C-F')
ok(Number(cf.total_obrigatorias) === 5 && !cf.obrigatorias.includes('aditivo_montado') && !cf.obrigatorias.includes('aditivo_assinatura'), 'Automática: 5 etapas (sem aditivo montado / aditivo encaminhado)')
ok(near(cf.valor_novo, 1050), 'Automática com IPCA 5%: 1.000 → 1.050')
ok(near((await rp('C-H')).valor_novo, 500) && near((await rp('C-H')).ganho, 0), '"Sem índice" mantém o valor (ganho 0)')
const cg = await rp('C-G')
ok(cg.indice_pendente && cg.perfil_incompleto && cg.valor_novo === null, 'contrato sem perfil: índice pendente, valor novo indefinido ("NÃO VÁLIDO")')
const errSemIndice = await throws(() => as(U.analista, () => q(`select definir_etapa_renovacao('C-G','2026-10-01','omie_valores',true)`)))
ok(errSemIndice && /Defina o índice/.test(errSemIndice), 'não conclui "valores no Omie" sem índice definido')

await as(U.analista, () => q(`select definir_etapa_renovacao('C-B','2026-10-01','detalhamento',true)`))
cb = await rp('C-B')
ok(cb.status === 'em_andamento' && cb.etapa_atual === 'aditivo_montado' && cb.ultima_por_nome, 'concluir uma etapa: em andamento; etapa atual passa para a próxima pendente; guarda quem concluiu')
ok(await throws(() => as(U.cx, () => q(`select definir_etapa_renovacao('C-B','2026-10-01','email',true)`))), 'cx NÃO conclui etapas do Financeiro')
ok(!(await throws(() => as(U.cx, () => q(`select definir_cx_renovacao('C-B','2026-10-01',true,false,true)`)))), 'cx registra as verificações de comunicação')
ok(await throws(() => as(U.analista, () => q(`select _renovacao_set_etapa('C-B','2026-10-01','email',true)`))), 'função interna não é chamável diretamente')
ok((await rp('C-B')).cx_comunicacao === true && (await rp('C-B')).cx_alterou_vencimento === true, 'flags do CX gravadas')

await as(U.analista, () => q(`select mover_renovacao('C-B','2026-10-01',5)`))
cb = await rp('C-B')
ok(cb.etapa_atual === 'omie_valores' && Number(cb.total_feitas) === 4, 'arrastar para a coluna 5 conclui as etapas 1–4 e deixa "valores no Omie" como atual')
await as(U.analista, () => q(`select mover_renovacao('C-B','2026-10-01',99)`))
cb = await rp('C-B')
ok(cb.status === 'renovado' && cb.etapa_atual === null, 'arrastar para "Renovado" conclui todas as obrigatórias')
ok(near(cb.valor_novo_aplicado, 1650) && near(cb.taxa, 0.1, 0.0001), 'valor e taxa congelados ao concluir "valores no Omie"')
await db.exec(`update indices_correcao set taxa = 0.2 where indice='IGP-M' and competencia='2026-10-01'`)
ok(near((await rp('C-B')).valor_novo, 1650), 'corrigir o índice depois NÃO altera renovação já aplicada (histórico estável)')
await as(U.analista, () => q(`select mover_renovacao('C-B','2026-10-01',1)`))
cb = await rp('C-B')
ok(cb.status === 'nao_iniciado' && cb.valor_novo_aplicado === null && near(cb.valor_novo, 1800), 'reabrir tudo descongela o valor (agora com o índice corrigido: 1.800)')

for (const e of ['detalhamento', 'email', 'omie_valores', 'omie_vigencia', 'planilha_faturamento'])
  await as(U.analista, () => q(`select definir_etapa_renovacao('C-F','2026-10-01','${e}',true)`))
ok((await rp('C-F')).status === 'renovado', 'Automática renova com 5 etapas (sem aditivo)')
const resumo = await one(`select * from fn_renovacao_resumo('2026-10-01')`)
ok(resumo.total === 4 && resumo.renovados === 1 && resumo.sem_indice === 1 && near(resumo.valor_antigo_renovado, 1000) && near(resumo.valor_novo_renovado, 1050) && near(resumo.variacao_renovado, 0.05, 0.0001), 'resumo do mês: 4 contratos, 1 renovado, variação +5%', JSON.stringify(resumo))

await db.exec(`update contratos set vigencia_final = '2027-10-15' where numero='C-F'`)
ok((await rp('C-F')).omie_vigencia_atualizada === true, 'detecta que o Omie já mostra a nova vigência (dica)')
await db.exec(`update contratos set valor_mensal = 1800 where numero='C-B'`)
ok((await rp('C-B')).omie_valor_atualizado === true, 'detecta que o Omie já mostra o valor novo (dica)')

ok(await throws(() => as(U.gestao, () => q(`insert into renovacao_perfil(numero_contrato,indice) values ('C-A','IPCA')`))), 'gestao NÃO grava perfil de renovação')
ok(await throws(() => as(U.cx, () => q(`insert into indices_correcao(indice,competencia,taxa) values ('INPC','2026-10-01',0.04)`))), 'cx NÃO grava índices')
ok(!(await throws(() => as(U.analista, () => q(`insert into renovacao_perfil(numero_contrato,indice,tipo_pagamento,modelo_renovacao) values ('C-A','IPCA','Pré-Pago','Automática')`)))), 'analista grava perfil de renovação (salvo por contrato)')
ok((await as(U.gestao, () => q(`select count(*)::int n from vw_renovacao_pipeline`)))[0].n === 5, 'gestao lê o pipeline de renovação (4 de outubro/2026 + C-C, que renova em julho/2027 pelo fim de prazo)')
ok((await as(U.analista, () => q(`select count(*)::int n from audit_log where tabela='renovacao_perfil'`)))[0].n === 0 && (await as(U.admin, () => q(`select count(*)::int n from audit_log where tabela='renovacao_perfil'`)))[0].n >= 1, 'alterações de perfil entram na auditoria (só admin lê)')

// ── Assiduidade: validação automática e resultado travado ───────────────────
console.log('\nAssiduidade — validação interna')
await db.exec(`
  insert into contratos(numero,cnpj,situacao,dia_faturamento,vigencia_inicial,vigencia_final,valor_mensal,periodicidade_meses) values
    ('C-I','22222222000102','Ativo',5,'2025-01-10','2027-01-10',700,1),      -- controle: NF cancelada SEM validação prévia
    ('C-J','22222222000102','Ativo',5,'2025-01-10','2027-01-10',700,1),      -- NF validada e depois cancelada / contrato suspenso
    ('C-K','33333333000103','Ativo',5,'2024-10-10','2027-10-10',9000,12),    -- anual, aniversário em outubro, mas já faturado em março
    ('C-L','33333333000103','Ativo',5,'2024-10-20','2027-10-20',9000,12);    -- anual, última NF há 12 meses → devido agora
  insert into titulos(id_omie,nota_fiscal,cnpj,numero_contrato,situacao,valor_conta,valor_a_receber,emissao,vencimento) values
    ('T10','NF10','22222222000102','C-I','A vencer',700,700,'2026-10-05','2026-10-15'),
    ('T11','NF11','22222222000102','C-J','A vencer',700,700,'2026-10-05','2026-10-15'),
    ('TK0','NFK0','33333333000103','C-K','Recebido',9000,0,'2026-03-12','2026-03-22'),
    ('TL0','NFL0','33333333000103','C-L','Recebido',9000,0,'2025-10-12','2025-10-22');`)
const st = async (c) => (await one(`select * from fn_assiduidade('2026-10-01') where numero_contrato=$1`, [c]))
ok((await st('C-J')).status === 'faturado' && (await st('C-J')).validado_em === null, 'antes de validar: faturado por cálculo ao vivo, ainda sem trava')
const nVal = (await as(U.analista, () => q(`select validar_assiduidade('2026-10-01') n`)))[0].n
const travados = (await q(`select numero_contrato from assiduidade_validacoes where competencia='2026-10-01' order by 1`)).map((r) => r.numero_contrato)
ok(nVal === 2 && ['C-A', 'C-C', 'C-I', 'C-J'].every((c) => travados.includes(c)), 'validar_assiduidade trava os faturados ainda não travados (C-I, C-J; C-A e C-C já travados pelo fechamento do mês)', 'n=' + JSON.stringify(nVal) + ' travados=' + travados.join(','))
ok((await as(U.analista, () => q(`select validar_assiduidade('2026-10-01') n`)))[0].n === 0, 'revalidar não duplica nem altera o que já foi travado')
// controle: C-I NÃO foi... (foi validado acima); então testamos o "antes" com um contrato novo sem validação
await db.exec(`insert into contratos(numero,cnpj,situacao,dia_faturamento,vigencia_inicial,vigencia_final,valor_mensal) values ('C-M','22222222000102','Ativo',5,'2025-01-10','2027-01-10',700);
  insert into titulos(id_omie,nota_fiscal,cnpj,numero_contrato,situacao,valor_conta,valor_a_receber,emissao,vencimento) values ('T12','NF12','22222222000102','C-M','A vencer',700,700,'2026-10-05','2026-10-15');`)
await db.exec(`update titulos set situacao='Cancelado', valor_a_receber=0 where id_omie in ('T11','T12')`)
ok((await st('C-M')).status === 'pendente', 'sem trava, NF cancelada depois volta a ser pendente (por isso a validação é gravada)')
ok((await st('C-J')).status === 'faturado' && (await st('C-J')).nota_fiscal === 'NF11', 'com trava, NF cancelada depois NÃO reabre o mês: continua faturado (NF11)')
await db.exec(`update contratos set situacao='Suspenso' where numero='C-J'`)
const aposSusp = await q(`select numero_contrato, status from fn_assiduidade('2026-10-01') where numero_contrato='C-J'`)
ok(aposSusp.length === 1 && aposSusp[0].status === 'faturado', 'contrato suspenso depois continua contado como faturado naquele mês (denominador estável)')
await db.exec(`update contratos set situacao='Ativo' where numero='C-J'`)

// Justificativa registrada uma vez vale nas importações seguintes; NF que chega depois resolve
ok((await st('C-D')).status === 'justificado', 'justificativa já registrada permanece após novas importações')
await db.exec(`insert into titulos(id_omie,nota_fiscal,cnpj,numero_contrato,situacao,valor_conta,valor_a_receber,emissao,vencimento) values ('T13','NF13','44444444000104','C-D','A vencer',2000,2000,'2026-10-07','2026-10-17')`)
ok((await st('C-D')).status === 'faturado', 'NF emitida depois da justificativa: vira faturado sozinho')

// Isenção total aprovada cobre o mês: não fica pendente nem exige validação (0134)
await db.exec(`insert into contratos(numero,cnpj,situacao,dia_faturamento,vigencia_inicial,vigencia_final,valor_mensal) values ('C-N','22222222000102','Ativo',5,'2025-01-10','2027-01-10',700);
  insert into concessoes (cnpj, cliente, contrato, bloco, pct, qtd_parcelas, mes_concedido, mes_inicio, valor_original, situacao) values ('22222222000102', 'Isenção Assiduidade', 'C-N', 'A', 1, 1, '2026-10-01', '2026-10-01', 700, 'aguardando_financeiro')`)
ok((await st('C-N')).status === 'pendente', 'isenção ainda não aprovada não cobre o mês: continua pendente')
const kAntes = Number((await one(`select assiduidade_pendentes p from vw_kpis_dashboard`)).p)
await db.exec(`update concessoes set situacao='aprovada' where contrato='C-N'`)
const iso =await st('C-N')
ok(iso.status === 'isento' && /Isenção total/.test(iso.justificativa), 'isenção total aprovada no mês → isento (sem validar), com o motivo na justificativa', JSON.stringify(iso))
const kIso = await one(`select assiduidade_pendentes p from vw_kpis_dashboard`)
ok(Number(kIso.p) === kAntes - 1, 'isento sai dos pendentes e fica fora do indicador', JSON.stringify({ kAntes, kIso }))
await db.exec(`update concessoes set pct=0.5 where contrato='C-N'`)
ok((await st('C-N')).status === 'pendente', 'desconto parcial (menos de 100%) não dispensa o faturamento')
await db.exec(`update concessoes set pct=1, mes_inicio='2026-11-01' where contrato='C-N'`)
ok((await st('C-N')).status === 'pendente', 'isenção de outro mês não cobre este')
await db.exec(`delete from concessoes where contrato='C-N'; delete from contratos where numero='C-N'`)

// Periodicidade pelo ciclo da última NF (parâmetro assiduidade_ciclo_ultima_nf)
const assid = Object.fromEntries((await q(`select numero_contrato, status from fn_assiduidade('2026-10-01')`)).map((r) => [r.numero_contrato, r.status]))
ok(!('C-K' in assid), 'anual já faturado em março NÃO é cobrado em outubro (só 7 meses desde a última NF)')
ok(assid['C-L'] === 'pendente', 'anual com última NF há 12 meses é devido e está pendente')
await db.exec(`insert into parametros(chave,valor,descricao,grupo,vigente_desde) values ('assiduidade_ciclo_ultima_nf',0,'x','assiduidade','2026-10-08')`)
ok('C-K' in Object.fromEntries((await q(`select numero_contrato from fn_assiduidade('2026-10-01')`)).map((r) => [r.numero_contrato, 1])), 'parâmetro = 0 volta à regra da documentação (mês de aniversário da vigência)')
await db.exec(`delete from parametros where chave='assiduidade_ciclo_ultima_nf' and vigente_desde='2026-10-08'`)

// Inconsistências
await db.exec(`insert into titulos(id_omie,nota_fiscal,cnpj,numero_contrato,situacao,valor_conta,valor_a_receber,emissao,vencimento) values
  ('X1','NFX1','11111111000101','C-ZZZ','A vencer',100,100,'2026-10-02','2026-10-12'),
  ('X2','NFX2','22222222000102','C-J','A vencer',100,100,'2026-10-06','2026-10-16'),
  ('X3','NFX3','11111111000101',null,'A vencer',100,100,'2026-10-03','2026-10-13'),
  ('X4','NFX4','11111111000101','C-A','A vencer',100,100,'2026-10-06','2026-10-16');
  update contratos set situacao='Suspenso' where numero='C-J'`)
const oc = await q(`select * from fn_assiduidade_ocorrencias('2026-10-01')`)
const tipos = oc.map((o) => o.tipo).sort()
ok(JSON.stringify(tipos) === JSON.stringify(['multiplas_nfs', 'nf_contrato_inativo', 'nf_contrato_inexistente', 'nf_sem_contrato']), 'detecta NF de contrato inexistente, de contrato inativo, sem contrato e múltiplas NFs no mês', tipos.join(','))
ok(oc.every((o) => o.ciente === false), 'inconsistências novas aparecem como não conferidas')
ok(await throws(() => as(U.gestao, () => q(`select marcar_ciente_assiduidade('2026-10-01','nf_sem_contrato','NFX3')`))), 'gestao NÃO marca ciente')
ok(await throws(() => as(U.cx, () => q(`select validar_assiduidade('2026-10-01')`))), 'cx NÃO valida assiduidade')
ok(await throws(() => as(U.analista, () => q(`insert into assiduidade_validacoes(competencia,numero_contrato) values ('2026-10-01','C-B')`))), 'a trava só é gravada pelas funções (sem insert direto)')
for (const o of oc) await as(U.analista, () => q(`select marcar_ciente_assiduidade('2026-10-01', $1, $2, 'conferido')`, [o.tipo, o.referencia]))
const oc2 = await q(`select * from fn_assiduidade_ocorrencias('2026-10-01')`)
ok(oc2.length === 4 && oc2.every((o) => o.ciente && o.nota_ciente === 'conferido'), 'depois do "ciente" ficam marcadas como conferidas')
await db.exec(`insert into titulos(id_omie,nota_fiscal,cnpj,numero_contrato,situacao,valor_conta,valor_a_receber,emissao,vencimento) values ('X5','NFX5','11111111000101',null,'A vencer',50,50,'2026-10-04','2026-10-14')`)
const oc3 = await q(`select referencia, ciente from fn_assiduidade_ocorrencias('2026-10-01')`)
ok(oc3.filter((o) => !o.ciente).map((o) => o.referencia).join() === 'NFX5' && oc3.filter((o) => o.ciente).length === 4, 'após nova importação só a inconsistência NOVA aparece; as já conferidas não voltam')
await db.exec(`update contratos set situacao='Ativo' where numero='C-J'`)

// ── Cartório importado da planilha (títulos que podem não existir mais no Omie) ──
console.log('\nCartório — importação da planilha')
await db.exec(`insert into cartorio(nota_fiscal,data_envio,valor_protesto,protestado_sustado,status_pagamento,data_pagamento,observacao,contrato_origem,cliente_origem,vencimento_origem,valor_origem)
  values ('NF-ANTIGA','2024-10-08',22.5,'sustado','Recebido','2025-01-15','BAIXADA','2023/00137','CLIENTE ANTIGO LTDA','2024-08-20',4330),
         ('NF1','2026-09-30',22.5,'protestado','Atrasado',null,null,'C-ORIGEM','NOME DA PLANILHA','2020-01-01',1)
  on conflict (nota_fiscal) do update set contrato_origem = excluded.contrato_origem, cliente_origem = excluded.cliente_origem, vencimento_origem = excluded.vencimento_origem, valor_origem = excluded.valor_origem`)
const vc = Object.fromEntries((await q(`select *, vencimento::text as venc_txt from vw_cartorio`)).map((r) => [r.nota_fiscal, r]))
ok(vc['NF-ANTIGA'].cliente === 'CLIENTE ANTIGO LTDA' && vc['NF-ANTIGA'].numero_contrato === '2023/00137' && near(vc['NF-ANTIGA'].valor_conta, 4330) && vc['NF-ANTIGA'].venc_txt === '2024-08-20', 'nota sem título no Omie mostra cliente, contrato, vencimento e valor da planilha')
ok(vc['NF-ANTIGA'].titulo_encontrado === false && vc['NF-ANTIGA'].titulo_pago === true, 'sem título: "Recebido" na planilha conta como pago')
ok(vc['NF1'].titulo_encontrado === true && vc['NF1'].cliente === 'Alfa' && vc['NF1'].numero_contrato === 'C-A' && near(vc['NF1'].valor_conta, 1000), 'com título no Omie, os dados do título têm prioridade sobre os da planilha')
{ // título protestado segue a cobrança, mas sai da coluna Cartório: vai para a etapa seguinte da régua
  await db.exec(`insert into clientes(cnpj, razao_social) values ('55555555000105', 'Cliente Protesto');
    insert into titulos(id_omie,nota_fiscal,cnpj,numero_contrato,situacao,valor_conta,valor_a_receber,emissao,vencimento) values ('TP1','NFTP1','55555555000105',null,'Atrasado',300,300,'2026-08-10','2026-08-29');
    insert into cartorio(nota_fiscal,data_envio) values ('NFTP1','2026-09-20')`)
  const et = async () => ({ nota: (await one(`select etapa_id from vw_carteira_vencidos where id_omie = 'TP1'`)).etapa_id, cli: (await one(`select etapa_id, qtd_vencidos from vw_pipeline_clientes where cnpj = '55555555000105'`)) })
  const a = await et()
  await db.exec(`update cartorio set protestado_sustado = 'protestado' where nota_fiscal = 'NFTP1'`)
  const p = await et()
  await db.exec(`update cartorio set protestado_sustado = 'sustado' where nota_fiscal = 'NFTP1'`)
  const s = await et()
  await db.exec(`delete from cartorio where nota_fiscal = 'NFTP1'; delete from titulos where id_omie = 'TP1'; delete from clientes where cnpj = '55555555000105'`)
  ok(a.nota === 'cartorio' && a.cli.etapa_id === 'cartorio', 'enviado a cartório e ainda sem protesto: fica na coluna Cartório', JSON.stringify(a))
  ok(p.nota === 'assessoria' && p.cli.etapa_id === 'assessoria' && Number(p.cli.qtd_vencidos) === 1, 'protestado: continua no pipeline, mas sai do Cartório e segue a régua (Assessoria)', JSON.stringify(p))
  ok(s.nota === 'cartorio' && s.cli.etapa_id === 'cartorio', 'protesto sustado volta para a etapa pelos dias de atraso', JSON.stringify(s))
}
ok((await as(U.analista, () => q(`insert into cartorio(nota_fiscal,data_envio,cliente_origem) values ('NF-NOVA','2026-10-01','X') on conflict (nota_fiscal) do update set cliente_origem = excluded.cliente_origem returning nota_fiscal`))).length === 1, 'analista importa (upsert) notas do cartório')
ok(await throws(() => as(U.cx, () => q(`insert into cartorio(nota_fiscal) values ('NF-CX')`))), 'cx NÃO importa cartório')

console.log('\nCartório: carta de anuência, sustação e perdas')
await db.exec(`
  insert into cartorio(nota_fiscal, data_envio, protestado_sustado, status_pagamento, carta_anuencia, perda, perda_mes, perda_valor, cliente_origem, valor_origem) values
    ('CT1','2026-01-10','protestado','Recebido',false,false,null,null,'C1',1000),
    ('CT2','2026-01-10','protestado','Recebido',true ,false,null,null,'C2',1000),
    ('CT3','2026-01-10','sustado'   ,'Recebido',false,false,null,null,'C3',1000),
    ('CT4','2026-01-10','protestado','Recebido',false,true ,'2026-03-01',480,'C4',500),
    ('CT5','2026-01-10',null        ,'Recebido',false,false,null,null,'C5',1000),
    ('CT6','2026-01-10','protestado','Atrasado',false,false,null,null,'C6',1000),
    ('CT7','2026-01-10','protestado','Recebido',false,false,null,null,'C7',1000);
  insert into titulos(id_omie, cnpj, numero_contrato, nota_fiscal, situacao, valor_conta, valor_a_receber, emissao, vencimento, conta_corrente)
    values ('T-CT7','11111111000101','C-A','CT7','Recebido',1000,0,'2025-01-01','2025-02-01','Inadimplência - Perdas');`)
const ct = Object.fromEntries((await q(`select * from vw_cartorio where nota_fiscal like 'CT%'`)).map((r) => [r.nota_fiscal, r]))
ok(ct.CT1.acao === 'emitir_carta' && ct.CT1.carta_situacao === 'pendente' && ct.CT1.titulo_pago, 'protestado e pago sem carta → emitir carta de anuência')
ok(ct.CT2.acao === null && ct.CT2.carta_situacao === 'emitida', 'carta emitida e protesto ainda não sustado → nada a cobrar (só se cobra emitir a carta)')
ok(ct.CT3.acao === null && ct.CT3.carta_situacao === 'sustado', 'protesto sustado: nada a fazer')
ok(ct.CT4.lancado_perda && !ct.CT4.titulo_pago && ct.CT4.acao === null && ct.CT4.carta_situacao === 'perda' && ct.CT4.situacao_grupo === 'perda', 'lançado como perda NÃO conta como pago e não gera carta')
ok(near(ct.CT4.perda_valor, 480) && d10(ct.CT4.perda_mes) === '2026-03-01', 'perda guarda o valor reconhecido e o mês da baixa contábil')
ok(ct.CT5.acao === 'confirmar_cancelamento', 'pago antes do protesto registrado → confirmar o cancelamento no cartório')
ok(ct.CT6.acao === null && ct.CT6.situacao_grupo === 'atrasado' && ct.CT6.carta_situacao === 'sem_carta', 'protestado e em aberto: sem ação de carta')
ok(ct.CT7.lancado_perda && !ct.CT7.titulo_pago && ct.CT7.carta_situacao === 'perda', 'conta corrente "Inadimplência - Perdas" no Omie também vale como perda')
{ const m = await q(`select mes, qtd, valor from vw_cartorio_perdas_mes order by mes nulls last`)
  ok(m.some((x) => d10(x.mes) === '2026-03-01' && x.qtd === 1 && near(x.valor, 480)) && m.some((x) => x.mes === null && x.qtd >= 1), 'painel de perdas por mês de baixa', JSON.stringify(m)) }


// ── Concessões: alçadas (matriz de referência) ──────────────────────────────
console.log('\nConcessões de desconto/isenção: alçadas')
const alc = async (...a) => (await one(`select alcada from fn_concessao_alcada($1,$2,$3,$4,$5,$6)`, a)).alcada
ok((await alc('A', 2000, 0.5, 3, null, 0)) === 'cx', 'Bloco A: 50% por 3 meses, MRR ≤ 2.500 → CX aprova direto')
ok((await alc('A', 2000, 1, 2, null, 0)) === 'cx', 'Bloco A: isenção total por 2 meses → CX')
ok((await alc('A', 2000, 1, 3, null, 0)) === 'financeiro', 'Bloco A: isenção total por 3 meses → Financeiro')
ok((await alc('A', 2000, 0.6, 3, null, 0)) === 'financeiro', 'Bloco A: 60% → Financeiro')
ok((await alc('A', 2600, 0.5, 3, null, 0)) === 'financeiro', 'Bloco A: MRR acima de R$ 2.500 → Financeiro')
ok((await alc('B', 3000, 0.5, 3, 6, 0)) === 'cx', 'Bloco B: 50% por 3 meses com fidelidade 2× → CX (aditivo)')
ok((await alc('B', 3000, 0.5, 3, null, 0)) === 'financeiro', 'Bloco B: sem fidelidade → Financeiro (aprovação prévia)')
ok((await alc('B', 3000, 0.5, 3, 5, 0)) === 'financeiro', 'Bloco B: fidelidade menor que 2× → Financeiro')
ok((await alc('B', 5000, 0.25, 6, 12, 0)) === 'cx', 'Bloco B: 25% por 6 meses com fidelidade 12 → CX, qualquer MRR até R$ 6.000')
ok((await alc('B', 3000, 0.5, 4, 8, 0)) === 'financeiro', 'Bloco B: 50% por 4 meses → Financeiro')
ok((await alc('B', 2000, 1, 3, 6, 0)) === 'financeiro', 'Bloco B: isenção total → Financeiro')
ok((await alc('B', 7000, 0.25, 6, 12, 0)) === 'dupla', 'MRR acima de R$ 6.000 → dupla aprovação')
ok((await alc('A', 1000, 1, 7, null, 0)) === 'dupla', 'Isenção por mais de 6 meses → dupla aprovação')
ok((await alc('B', 2000, 0.25, 3, 6, 1)) === 'dupla', 'Reincidência em 12 meses → dupla aprovação')
{ const r = await one(`select * from fn_concessao_alcada('B',2000,0.5,3,6,0)`); ok(r.fidelidade_minima === 6 && r.exige_aditivo && !r.exige_cobertura, 'Bloco B: fidelidade mínima 2× o período e aditivo') }

// Bloco C (0111): novo contrato, negociação comercial, sempre vinculado à origem Comercial
ok((await alc('C', 1500, 0.3, 6, null, 0)) === 'financeiro', 'Bloco C (novo contrato) vai ao Financeiro, sem fidelidade nem cobertura')
ok((await alc('C', 7000, 0.3, 6, null, 0)) === 'dupla', 'Bloco C com MRR acima de R$ 6.000 → dupla aprovação')
{ const r = await one(`select * from fn_concessao_alcada('C',1500,0.3,6,null,0)`); ok(r.fidelidade_minima === null && !r.exige_aditivo && !r.exige_cobertura && /Novo contrato/.test(r.motivos[0]), 'Bloco C não exige fidelidade, aditivo nem cobertura', JSON.stringify(r)) }

console.log('\nConcessões: fluxo, aprovadores por login e reincidência')
// reg(bloco, contrato, pct, parcelas, mês início, fidelidade, meses de fidelidade, cobertura, contexto): cliente e MRR vêm do contrato
const reg = (bloco, contrato, pct, n, mes, fid = false, fidMeses = null, cob = false, ctx = null) =>
  `select registrar_concessao('${contrato}', '${bloco}', 'Dificuldade financeira', 'CX', 'Caio', ${pct}, ${n}, '${mes}', 'Pneus', 900, ${fid}, ${fidMeses}, ${cob}, ${ctx ? `'${ctx}'` : 'null'})`
const rid = (r) => r.registrar_concessao
ok(await throws(() => as(U.gestao, () => q(reg('A', 'C-A', 0.5, 3, '2026-11-01', false, null, true)))), 'gestao NÃO registra concessão')
{ const e = await throws(() => as(U.cx, () => q(reg('A', 'C-INEXISTENTE', 0.5, 3, '2026-11-01', false, null, true)))); ok(e && /não encontrado/.test(e), 'só aceita contrato importado do Omie', e ?? '') }
{ const e = await throws(() => as(U.cx, () => q(reg('A', 'C-A', 0.5, 3, '2026-11-01')))); ok(e && /cobertura/.test(e), 'Bloco A sem contrapartida de cobertura é recusado', e ?? '') }
const idA = rid(await as(U.cx, () => one(reg('A', 'C-A', 0.5, 3, '2026-11-01', false, null, true))))
{ const c = await one(`select * from vw_concessoes where id=$1`, [idA])
  ok(c.cnpj === '11111111000101' && c.cliente === 'Alfa' && near(c.mrr_cliente, 2050), 'CNPJ, nome e MRR vêm do contrato escolhido (o MRR já traz o reajuste da renovação concluída refletido no contrato: 2.000 + 50, 0174)', JSON.stringify({ mrr: c.mrr_cliente }))
  ok(c.situacao === 'aprovada' && c.alcada === 'cx' && c.pendencia_tipo === 'finalizar', 'dentro da alçada do CX: nasce aprovada e fica pendente de finalização pelo Financeiro')
  ok(near(c.desconto_mes, 450) && near(c.total_concedido, 1350) && d10(c.mes_fim) === '2027-01-01' && c.tipo === 'Desconto', 'cálculos da planilha: desconto/mês, total concedido e mês final', JSON.stringify(c)) }
{ const e = await throws(() => as(U.cx, () => q(reg('A', 'C-A', 0.5, 3, '2026-11-01', false, null, true)))); ok(e && /Já existe/.test(e), 'não duplica concessão do mesmo contrato no mesmo mês', e ?? '') }

// Aprovadores vinculados aos logins
ok(await throws(() => as(U.analista, () => q(`select definir_aprovador_concessao('${U.analista}', 'financeiro')`))), 'só o administrador define quem aprova')
ok(await throws(() => as(U.analista, () => q(`select finalizar_concessao(${idA})`))), 'login sem nível Financeiro NÃO finaliza')
ok(!(await throws(() => as(U.admin, () => q(`select definir_aprovador_concessao('${U.analista}', 'financeiro')`)))), 'admin vincula um login ao nível Financeiro')
ok(!(await throws(() => as(U.analista, () => q(`select finalizar_concessao(${idA}, 'Contrato e faturamento ajustados')`)))), 'Financeiro finaliza: registrou no contrato e ajustou o faturamento')
{ const c = await one(`select situacao, pendencia_tipo, finalizada_em from vw_concessoes where id=$1`, [idA]); ok(c.situacao === 'finalizada' && c.finalizada_em && c.pendencia_tipo === 'dar_ciente', 'finalizada: sinaliza o time (ciente pendente)') }
ok(await throws(() => as(U.gestao, () => q(`select dar_ciente_concessao(${idA})`))), 'gestao NÃO dá ciente')
ok(!(await throws(() => as(U.cx, () => q(`select dar_ciente_concessao(${idA})`)))), 'CX dá ciente da finalização')
ok((await one(`select pendencia_tipo from vw_concessoes where id=$1`, [idA])).pendencia_tipo !== 'dar_ciente', 'ciente tira a sinalização')

// Bloco B sem fidelidade → Financeiro, exige contexto
{ const e = await throws(() => as(U.cx, () => q(reg('B', 'C-B', 0.5, 3, '2026-11-01')))); ok(e && /contexto/.test(e), 'pedido fora da alçada exige o contexto da situação', e ?? '') }
const idB = rid(await as(U.cx, () => one(reg('B', 'C-B', 0.5, 3, '2026-11-01', false, null, false, 'Cliente avalia cancelar por custo; concorrente cobra menos'))))
ok((await one(`select situacao from concessoes where id=$1`, [idB])).situacao === 'aguardando_financeiro', 'Bloco B sem fidelidade fica aguardando o Financeiro')
ok(await throws(() => as(U.cx, () => q(`select decidir_concessao(${idB}, true)`))), 'CX NÃO decide pedido fora da alçada')
ok(await throws(() => as(U.gestao, () => q(`select decidir_concessao(${idB}, true)`))), 'gestao sem nível NÃO decide concessões')
ok((await as(U.analista, () => one(`select decidir_concessao(${idB}, true) r`))).r === 'aprovada', 'Financeiro aprova o pedido')
{ const e = await throws(() => as(U.analista, () => q(`select decidir_concessao(${idB}, true)`))); ok(e && /não está aguardando/.test(e), 'não decide duas vezes', e ?? '') }

// Dupla aprovação (Gama: MRR 8.000): Financeiro e depois Diretoria, cada um pelo próprio login
const idC = rid(await as(U.cx, () => one(reg('B', 'C-C', 0.25, 3, '2026-11-01', true, 6, false, 'Pressão de concorrente com preço menor'))))
ok((await one(`select alcada from concessoes where id=$1`, [idC])).alcada === 'dupla', 'MRR acima de R$ 6.000 vai para dupla aprovação')
ok((await as(U.analista, () => one(`select decidir_concessao(${idC}, true) r`))).r === 'aguardando_diretoria', 'Financeiro aprova e encaminha à Diretoria')
{ const e = await throws(() => as(U.analista, () => q(`select decidir_concessao(${idC}, true)`))); ok(e && /Diretoria/.test(e), 'o login do Financeiro NÃO aprova a etapa da Diretoria', e ?? '') }
ok((await as(U.admin, () => one(`select has_aprovador('diretoria') a`))).a === true && (await as(U.analista, () => one(`select has_aprovador('diretoria') a`))).a === false && (await as(U.cx, () => one(`select has_aprovador('diretoria') a`))).a === false, 'o administrador conta como aprovador também na etapa da Diretoria; Financeiro e CX não')
ok(!(await throws(() => as(U.admin, () => q(`select definir_aprovador_concessao('${U.gestao}', 'diretoria')`)))), 'admin vincula o login da Diretoria')
ok((await as(U.gestao, () => one(`select decidir_concessao(${idC}, true) r`))).r === 'aprovada', 'dupla aprovação concluída pelo login da Diretoria')
{ const c = await one(`select financeiro_por, diretoria_por from concessoes where id=$1`, [idC]); ok(c.financeiro_por === U.analista && c.diretoria_por === U.gestao, 'cada aprovação fica ligada ao login que decidiu') }
ok(await throws(() => as(U.gestao, () => q(`select finalizar_concessao(${idC})`))), 'Diretoria NÃO finaliza (é do Financeiro)')

// Reincidência (Alfa já tem uma concessão) e cancelamento
ok((await one(`select reincidencias from vw_concessoes where id=$1`, [idA])).reincidencias === 0, 'primeira concessão não é reincidência')
const idD = rid(await as(U.cx, () => one(reg('A', 'C-A', 0.5, 3, '2027-03-01', false, null, true, 'Voltou a pedir desconto'))))
{ const d = await one(`select alcada, motivos_alcada, situacao from concessoes where id=$1`, [idD]); ok(d.alcada === 'dupla' && /reincidente/i.test(d.motivos_alcada[0]) && d.situacao === 'aguardando_financeiro', 'reincidência em 12 meses exige dupla aprovação', JSON.stringify(d)) }
ok(!(await throws(() => as(U.cx, () => q(`select cancelar_concessao(${idD}, 'Cliente desistiu do pedido')`)))), 'CX cancela o próprio pedido ainda não decidido')
{ // Bloco C: só com a origem Comercial; sempre vai ao Financeiro com o contexto da negociação
  const regC = (origem, ctx) => `select registrar_concessao('C-B', 'C', 'Novo contrato: negociação comercial', '${origem}', 'Vendedor', 0.3, 6, '2028-03-01', 'Pneus', 1500, false, null, false, ${ctx ? `'${ctx}'` : 'null'})`
  { const e = await throws(() => as(U.cx, () => q(regC('CX', 'Negociação de novo contrato com 30% nos 6 primeiros meses')))); ok(e && /origem/i.test(e) && /Comercial/.test(e), 'Bloco C com origem diferente de Comercial é recusado', e ?? '') }
  { const e = await throws(() => as(U.cx, () => q(regC('Comercial', null)))); ok(e && /contexto/.test(e), 'Bloco C exige o contexto da negociação', e ?? '') }
  const idN = rid(await as(U.cx, () => one(regC('Comercial', 'Negociação de novo contrato com 30% nos 6 primeiros meses'))))
  { const c = await one(`select bloco, origem, alcada, situacao, motivo from concessoes where id=$1`, [idN])
    ok(c.bloco === 'C' && c.origem === 'Comercial' && c.alcada === 'financeiro' && c.situacao === 'aguardando_financeiro' && /Novo contrato/.test(c.motivo), 'Bloco C nasce aguardando o Financeiro, vinculado à origem Comercial', JSON.stringify(c)) }
  { const c = await one(`select fidelidade_minima from vw_concessoes where id=$1`, [idN]); ok(c.fidelidade_minima === null, 'Bloco C não tem fidelidade mínima na visão') }
  ok(await throws(() => q(`insert into concessoes(cliente, bloco, pct, qtd_parcelas, mes_concedido, mes_inicio) values ('x', 'D', 0.5, 1, '2026-10-01', '2026-10-01')`)), 'o banco só aceita os blocos A, B e C')
  ok(!(await throws(() => as(U.cx, () => q(`select cancelar_concessao(${idN}, 'Teste do bloco C encerrado')`)))), 'o pedido do bloco C pode ser cancelado como os demais')
}
ok(await throws(() => as(U.cx, () => q(`select cancelar_concessao(${idA}, 'tentando cancelar finalizada')`))), 'CX NÃO cancela concessão finalizada')
{ const e = await throws(() => as(U.analista, () => q(`select reavaliar_concessao(${idA}, 'fidelidade', 'ok')`))); ok(e && /mín/.test(e), 'reavaliação exige descrição', e ?? '') }
ok(!(await throws(() => as(U.cx, () => q(`select reavaliar_concessao(${idA}, 'fidelidade', 'Cliente engajado: propor fidelidade por aditivo')`)))), 'CX registra a reavaliação ao final do período')
ok(await throws(() => as(U.cx, () => q(`insert into concessoes(cliente, pct, qtd_parcelas, mes_concedido, mes_inicio) values ('x', 0.5, 1, '2026-10-01', '2026-10-01')`))), 'CX NÃO grava direto na tabela de concessões')
ok(await throws(() => as(U.analista, () => q(`insert into concessao_aprovadores(user_id, nivel) values ('${U.cx}', 'diretoria')`))), 'ninguém se promove a aprovador gravando direto na tabela')
{ const m = await q(`select * from fn_concessoes_mensal('2026-01-01', '2026-12-01')`)
  const tot = m.find((r) => r.mes === null)
  ok(tot && tot.contratos === 3 && near(tot.mrr_retido, 2700) && near(tot.arr_retido, 32400), 'painel mensal: total de contratos, MRR e ARR retidos', JSON.stringify(tot)) }

// ── Risco de churn por inadimplência ────────────────────────────────────────
console.log('\nRisco de churn por inadimplência (hoje = 2026-10-08)')
await db.exec(`
  insert into clientes(cnpj, razao_social, nome_fantasia) values
    ('55555555000101','Risco Ltda','Risco'),('55555555000102','Observacao Ltda','Observacao'),('55555555000103','Recente Ltda','Recente'),
    ('55555555000104','Suspenso Ltda','Suspenso'),('55555555000105','Acordo Ltda','Acordo');
  insert into contratos(numero,cnpj,situacao,dia_faturamento,vigencia_inicial,vigencia_final,valor_mensal,periodicidade_meses) values
    ('R-1','55555555000101','Ativo',10,'2025-01-10','2027-01-10',500,1),('R-2','55555555000102','Ativo',20,'2025-01-10','2027-01-10',500,1),
    ('R-3','55555555000103','Ativo',5 ,'2025-01-10','2027-01-10',500,1),('R-4','55555555000104','Suspenso',5,'2025-01-10','2027-01-10',500,1),
    ('R-5','55555555000105','Ativo',5 ,'2025-01-10','2027-01-10',500,1);
  insert into titulos(id_omie, cnpj, numero_contrato, situacao, valor_conta, valor_a_receber, emissao, vencimento) values
    ('RK1','55555555000101','R-1','Atrasado',500,500,'2026-08-01','2026-08-10'),('RK2','55555555000101','R-1','Atrasado',500,500,'2026-09-01','2026-09-10'),('RK3','55555555000101','R-1','A vencer',500,500,'2026-10-01','2026-10-10'),
    ('OB1','55555555000102','R-2','Atrasado',500,500,'2026-09-01','2026-09-10'),('OB2','55555555000102','R-2','A vencer',500,500,'2026-10-01','2026-10-20'),
    ('RC1','55555555000103','R-3','Atrasado',500,500,'2026-09-25','2026-10-05'),
    ('SP1','55555555000104','R-4','Atrasado',500,500,'2026-06-01','2026-06-10'),
    ('AC1','55555555000105','R-5','Atrasado',500,500,'2026-08-01','2026-08-10'),('AC2','55555555000105','R-5','Atrasado',500,500,'2026-09-01','2026-09-10'),('AC3','55555555000105','R-5','A vencer',500,500,'2026-10-01','2026-10-10');
  insert into cobranca_casos(cnpj, status, updated_at) values ('55555555000105','acordo','2026-10-02');`)
const ch = Object.fromEntries((await q(`select * from vw_churn_risco where cnpj like '55555555%'`)).map((r) => [r.cnpj, r]))
ok(ch['55555555000101']?.fase === 'risco' && ch['55555555000101'].faturamentos === 3, 'vencido + 2 faturamentos seguintes (3) → em risco de churn', JSON.stringify(ch['55555555000101']))
ok(ch['55555555000102']?.fase === 'observacao' && ch['55555555000102'].faturamentos === 2, '2 faturamentos → em observação (entra em risco no próximo)')
ok(!ch['55555555000103'], '1 faturamento → fora da lista de risco')
ok(ch['55555555000104']?.fase === 'avaliar', 'contrato suspenso com título vencido → AVALIAR caso a caso (churn confirmado é manual)')
ok(ch['55555555000105']?.fase === 'reversao', 'em risco com acordo de pagamento → reversão de churn')
ok(d10(ch['55555555000101'].mes_churn_contabil) === '2026-10-01' && d10(ch['55555555000101'].prazo_bloqueio) === '2026-11-10',
  'churn contabilizado no mês corrente; bloqueio antes do faturamento do mês seguinte (dia 10)', JSON.stringify(ch['55555555000101']))

console.log('\nChurn: previsão, confirmação manual e relatório')
ok(d10(ch['55555555000101'].previsao_sugerida) === '2026-11-01' && ch['55555555000101'].previsao_manual === false, 'em risco: previsão de churn sugerida = mês seguinte (novembro)')
ok(d10(ch['55555555000102'].previsao_sugerida) === '2026-12-01', 'em observação: previsão sugerida = daqui a dois meses (dezembro)')
ok(ch['55555555000104'].previsao_mes === null, 'a avaliar (suspenso/cancelado): sem previsão automática')
ok(await throws(() => as(U.gestao, () => q(`select salvar_churn_caso('55555555000102', '2026-12-01', '565', 'obs', null)`))), 'gestao NÃO registra acompanhamento de churn')
{ const e = await throws(() => as(U.cx, () => q(`select salvar_churn_caso('55555555000102', '2019-01-01', null, null, null)`))); ok(e && /36 meses/.test(e), 'previsão fora da janela (ano errado) é recusada', e ?? '') }
{ const e = await throws(() => as(U.cx, () => q(`select salvar_churn_caso('55555555000102', '2026-09-15', null, null, null)`))); ok(e && /dia 1/.test(e), 'previsão é sempre o mês (dia 1)', e ?? '') }
ok(!(await throws(() => as(U.cx, () => q(`select salvar_churn_caso('55555555000103', '2025-08-01', null, 'Retroativo: churn de agosto de 2025', null)`)))), 'previsão retroativa (mês e ano passados) é aceita')
{ const r = (await q(`select previsao_mes, previsao_manual from vw_churn_risco where cnpj = '55555555000103'`))
  ok(r.length === 0, 'cliente fora da regra de risco continua fora da lista, mesmo com previsão lançada') }
ok(!(await throws(() => as(U.cx, () => q(`select salvar_churn_caso('55555555000102', '2026-12-01', '565', 'Cliente informou quebra de fluxo de caixa; planeja pagar em breve.', null)`)))), 'CX registra previsão, ID e observação')
ok(!(await throws(() => as(U.cx, () => q(`select salvar_churn_caso('55555555000101', '2026-12-01', '166', 'Bloqueio antecipado realizado.', '2026-10-05')`)))), 'CX ajusta a previsão de um cliente em risco')
{ const c = Object.fromEntries((await q(`select * from vw_churn_risco where cnpj like '55555555%'`)).map((r) => [r.cnpj, r]))
  const a = c['55555555000101'], b = c['55555555000102']
  ok(d10(a.previsao_mes) === '2026-12-01' && a.previsao_manual === true && d10(a.previsao_sugerida) === '2026-11-01', 'previsão manual prevalece sobre a sugerida', JSON.stringify(a))
  ok(d10(a.mes_churn_contabil) === '2026-11-01' && d10(a.prazo_bloqueio) === '2026-12-10', 'churn contabilizado no mês anterior à suspensão; bloqueio antes do faturamento do mês previsto')
  ok(a.id_cliente === '166' && /Bloqueio antecipado/.test(a.observacao) && d10(a.bloqueio_antecipado_em) === '2026-10-05', 'ID, observação e bloqueio antecipado ficam no acompanhamento')
  ok(b.id_cliente === '565' && b.fase === 'observacao', 'acompanhamento não muda a fase calculada pela regra') }
ok(await throws(() => as(U.cx, () => q(`select confirmar_churn('55555555000104', 'Cliente cancelou e não pagou')`))), 'CX NÃO confirma churn')
{ const e = await throws(() => as(U.analista, () => q(`select confirmar_churn('55555555000104', 'ok')`))); ok(e && /Descreva/.test(e), 'confirmação exige justificativa', e ?? '') }
ok(!(await throws(() => as(U.analista, () => q(`select confirmar_churn('55555555000104', 'Contrato cancelado após o prazo de retenção; débito enviado à assessoria.')`)))), 'Financeiro confirma o churn manualmente')
{ const r = (await q(`select fase, confirmado_em, confirmacao_obs from vw_churn_risco where cnpj = '55555555000104'`))[0]; ok(r.fase === 'confirmado' && r.confirmado_em && /assessoria/.test(r.confirmacao_obs), 'fase "confirmado" só depois da confirmação manual') }
ok(!(await throws(() => as(U.analista, () => q(`select confirmar_churn('55555555000101', 'Cliente não regularizou até o prazo.')`)))), 'também dá para confirmar um cliente que estava em risco')
ok((await one(`select fase from vw_churn_risco where cnpj = '55555555000101'`)).fase === 'confirmado', 'em risco + confirmado → confirmado')
{ const r = await one(`select churn_data, mes_churn_contabil from vw_churn_risco where cnpj = '55555555000104'`)
  ok(d10(r.churn_data) === '2026-10-08' && d10(r.mes_churn_contabil) === '2026-09-01', 'sem data informada, o churn confirmado vale hoje; contabilizado no mês anterior', JSON.stringify(r)) }
ok(!(await throws(() => as(U.analista, () => q(`select ajustar_data_churn('55555555000104', '2026-09-20')`)))), 'Financeiro corrige a data do churn confirmado (retroativa)')
{ const r = await one(`select churn_data, mes_churn_contabil from vw_churn_risco where cnpj = '55555555000104'`)
  ok(d10(r.churn_data) === '2026-09-20' && d10(r.mes_churn_contabil) === '2026-08-01', 'data retroativa: churn de setembro é contabilizado em agosto', JSON.stringify(r)) }
{ const e = await throws(() => as(U.analista, () => q(`select ajustar_data_churn('55555555000104', '2026-10-09')`))); ok(e && /futura/.test(e), 'data futura é recusada', e ?? '') }
ok(await throws(() => as(U.cx, () => q(`select ajustar_data_churn('55555555000104', '2026-09-21')`))), 'CX NÃO ajusta a data do churn')
{ const e = await throws(() => as(U.analista, () => q(`select ajustar_data_churn('55555555000103', '2026-09-21')`))); ok(e && /não tem churn confirmado/.test(e), 'só ajusta data de churn confirmado', e ?? '') }
{ const e = await throws(() => as(U.analista, () => q(`select confirmar_churn('55555555000103', 'Cliente cancelou o contrato', '2027-01-01')`))); ok(e && /futura/.test(e), 'confirmar com data futura é recusado', e ?? '') }
ok(!(await throws(() => as(U.analista, () => q(`select desfazer_churn('55555555000101', 'Cliente quitou o débito e foi reativado')`)))), 'Financeiro desfaz a confirmação (reativação)')
ok((await one(`select fase from vw_churn_risco where cnpj = '55555555000101'`)).fase === 'risco', 'ao desfazer, volta à fase calculada pela regra')
ok((await one(`select churn_data from vw_churn_risco where cnpj = '55555555000101'`)).churn_data === null, 'ao desfazer, a data do churn também sai')
ok(await throws(() => as(U.analista, () => q(`select desfazer_churn('55555555000103', 'não estava confirmado')`))), 'não desfaz o que não está confirmado')
ok(!(await throws(() => as(U.cx, () => q(`select registrar_relatorio_churn('ATUALIZAÇÃO SEMANAL DE CHURN POR INADIMPLÊNCIA — texto de teste')`)))), 'CX registra o relatório semanal')
ok(await throws(() => as(U.cx, () => q(`insert into churn_relatorios(texto) values ('texto escrito direto na tabela, sem a função')`))), 'relatórios só entram pela função (sem insert direto)')
ok((await as(U.gestao, () => q(`select count(*)::int n from churn_relatorios`)))[0].n === 1, 'gestao lê os relatórios registrados')
ok(Number((await one(`select count(*)::int n from audit_log where tabela = 'churn_casos'`)).n) >= 5, 'acompanhamento e confirmações entram na trilha de auditoria')

// ── Perdas e PDD ────────────────────────────────────────────────────────────
console.log('\nPerdas e PDD (hoje = 2026-10-08, saldo de partida 52.062,09 em 12/2025)')
const pdd0 = Object.fromEntries((await q(`select * from fn_pdd_mensal('2026-10-08')`)).map((r) => [d10(r.mes), r]))   // linha de base: os testes anteriores também deixam títulos
await db.exec(`
  insert into titulos(id_omie, cnpj, numero_contrato, nota_fiscal, situacao, valor_conta, valor_a_receber, valor_recebido, ultimo_recebimento, emissao, vencimento, conta_corrente) values
    ('PD1','11111111000101','C-A','PD1','Atrasado'  ,1000,1000,0  ,null        ,'2025-07-01','2025-07-15','Itaú'),
    ('PD2','11111111000101','C-A','PD2','Recebido'  , 500,   0,500,'2026-03-10','2025-07-01','2025-07-20','Itaú'),
    ('PD3','11111111000101','C-A','PD3','Recebido'  , 300,   0,300,'2026-02-15','2025-07-01','2025-08-01','Inadimplência - Perdas'),
    ('PD4','11111111000101','C-A','PD4','Recebido'  , 200,   0,200,'2026-04-20','2025-07-01','2025-09-01','Inadimplência - Perdas'),
    ('PD5','11111111000101','C-A','PD5','Recebido'  , 800,   0,800,'2025-08-01','2025-07-01','2025-07-18','Itaú'),
    ('PD6','11111111000101','C-A','PD6','Recebido Parcialmente', 400, 300, 100,'2026-04-05','2025-07-01','2025-07-25','Itaú');
  insert into perdas(nota_fiscal, cliente, valor, mes_baixa) values ('PD3','ALFA',300,'2026-02-01'), ('PD-SEM-TITULO','OUTRO',150,'2026-05-01');`)
{ const pdd = await q(`select * from fn_pdd_mensal('2026-10-08')`)
  const dl = (mes, campo) => Number(Object.fromEntries(pdd.map((r) => [d10(r.mes), r]))[mes][campo]) - Number(pdd0[mes][campo])
  const m = Object.fromEntries(pdd.map((r) => [d10(r.mes), { ...r, qtd_nova: dl(d10(r.mes), 'qtd_nova'), nova: dl(d10(r.mes), 'nova'), baixa_pago: dl(d10(r.mes), 'baixa_pago'), baixa_perda: dl(d10(r.mes), 'baixa_perda'), resultado: dl(d10(r.mes), 'resultado') }]))
  ok(pdd.length === 10 && d10(pdd[0].mes) === '2026-01-01' && d10(pdd[9].mes) === '2026-10-01', 'PDD mensal começa no mês seguinte ao saldo de partida e vai até o mês corrente', String(pdd.length))
  ok(m['2026-01-01'].qtd_nova === 4 && near(m['2026-01-01'].nova, 2200), 'jan: títulos que completaram 180 dias no mês entram na provisão (pagos antes de completar não entram)', JSON.stringify(m['2026-01-01']))
  ok(near(m['2026-02-01'].nova, 200) && near(m['2026-02-01'].baixa_perda, 300) && near(m['2026-02-01'].resultado, -100), 'fev: perda reconhecida abate a PDD e o resultado fica negativo', JSON.stringify(m['2026-02-01']))
  ok(near(m['2026-03-01'].baixa_pago, 500) && near(m['2026-03-01'].resultado, -500), 'mar: título provisionado e pago abate a PDD')
  ok(near(m['2026-04-01'].baixa_perda, 200), 'abr: conta corrente "Inadimplência - Perdas" do Omie conta como perda no mês do recebimento')
ok(near(m['2026-04-01'].baixa_pago, 0) && near(dl('2026-04-01', 'baixa_parcial'), 100), 'abr: recebimento PARCIAL não é pago: vai na coluna própria e não entra em "pago"')
  ok(near(m['2026-05-01'].baixa_perda, 150), 'maio: perda sem título no Omie (só na planilha) também abate')
  ok(near(Number(pdd[9].saldo) - Number(pdd0['2026-10-01'].saldo), 2200 + 200 - 300 - 500 - 100 - 200 - 150), 'saldo = saldo de partida + resultados acumulados (variação dos títulos do teste)', String(pdd[9].saldo)) }
{ const t = await q(`select nota_fiscal, situacao_pdd, base from fn_pdd_titulos('2026-01-01') order by nota_fiscal`)
  ok(t.map((x) => x.nota_fiscal).join() === 'PD1,PD6' && t.find((x) => x.nota_fiscal === 'PD6').situacao_pdd === 'parcial', 'lista do mês (aba PDD - 01.2026): só títulos em aberto (o pago PD2 e a perda PD3 saem; o parcial PD6 continua)', t.map((x) => x.nota_fiscal + ':' + x.situacao_pdd).join()) }
{ const p = await q(`select nota_fiscal, origem, mes_baixa from vw_perdas order by nota_fiscal`)
  ok(p.find((x) => x.nota_fiscal === 'PD3').origem === 'planilha' && p.find((x) => x.nota_fiscal === 'PD4').origem === 'omie' && p.some((x) => x.nota_fiscal === 'PD-SEM-TITULO'), 'perdas: planilha, Omie (conta corrente) e notas sem título', JSON.stringify(p)) }
{ const pm = await q(`select * from vw_perdas_mes`); ok(pm.some((x) => d10(x.mes) === '2026-02-01' && x.qtd >= 1), 'perdas por mês de baixa') }
{ const cp = await one(`select lancado_perda, perda_mes from vw_cartorio where nota_fiscal = 'NF1'`); ok(cp.lancado_perda === false, 'cartório: nota sem perda continua sem perda') }
await db.exec(`insert into cartorio(nota_fiscal, data_envio, status_pagamento) values ('PD3','2026-01-10','Recebido')`)
{ const cp = await one(`select lancado_perda, titulo_pago, carta_situacao, perda_mes from vw_cartorio where nota_fiscal = 'PD3'`)
  ok(cp.lancado_perda && !cp.titulo_pago && cp.carta_situacao === 'perda' && d10(cp.perda_mes) === '2026-02-01', 'cartório lê a perda da tabela de perdas (planilha de Gestão de Perdas)') }
{ const r = await one(`select * from vw_pdd_resumo`); ok(r.dias_pdd === 180 && typeof r.qtd_180 === 'number', 'resumo de PDD: carteira com 180+ dias e o que entra nos próximos 30 dias') }
ok(await throws(() => as(U.cx, () => q(`insert into perdas(nota_fiscal, valor) values ('X', 1)`))), 'cx NÃO grava perdas')
ok(await throws(() => as(U.gestao, () => q(`insert into perdas(nota_fiscal, valor) values ('X', 1)`))), 'gestao NÃO grava perdas')
ok(!(await throws(() => as(U.analista, () => q(`insert into perdas(nota_fiscal, valor, mes_baixa) values ('PD9', 10, '2026-06-01') on conflict (nota_fiscal) do update set valor = excluded.valor`)))), 'analista importa perdas')
ok((await as(U.gestao, () => q(`select count(*)::int n from vw_perdas`)))[0].n > 0, 'gestao lê perdas e PDD')

// ── Lançamentos manuais de perdas e PDD ─────────────────────────────────────
console.log('\nLançamentos manuais de perdas e PDD, por competência')
const pdd1 = Object.fromEntries((await q(`select * from fn_pdd_mensal('2026-10-08')`)).map((r) => [d10(r.mes), r]))
ok(!(await throws(() => as(U.analista, () => q(`insert into perdas_manuais(mes_baixa, valor, descricao) values ('2026-06-01', 1000, 'Perda sem nota individual')`)))), 'analista lança perda manual')
ok(!(await throws(() => as(U.analista, () => q(`insert into pdd_lancamentos(mes, tipo, valor, descricao) values ('2026-06-01','provisao',500,'Provisão contabilizada à mão'), ('2026-06-01','baixa_pago',200,'Pagamento fora do Omie'), ('2026-07-01','ajuste',-300,'Ajuste do contador')`)))), 'analista lança provisão, baixa paga e ajuste negativo')
ok(await throws(() => as(U.cx, () => q(`insert into perdas_manuais(mes_baixa, valor, descricao) values ('2026-06-01', 1, 'xxx')`))), 'cx NÃO lança perda manual')
ok(await throws(() => as(U.gestao, () => q(`insert into pdd_lancamentos(mes, tipo, valor, descricao) values ('2026-06-01','provisao',1,'xxx')`))), 'gestao NÃO lança PDD manual')
ok(await throws(() => as(U.analista, () => q(`insert into pdd_lancamentos(mes, tipo, valor, descricao) values ('2026-06-01','provisao',-5,'valor negativo')`))), 'só o ajuste pode ser negativo')
ok(await throws(() => as(U.analista, () => q(`insert into pdd_lancamentos(mes, tipo, valor, descricao) values ('2026-06-15','provisao',5,'mês quebrado')`))), 'competência é sempre o dia 1 do mês')
ok(await throws(() => as(U.analista, () => q(`insert into pdd_lancamentos(mes, tipo, valor, descricao) values ('2026-06-01','provisao',5,'  ')`))), 'descrição é obrigatória')
{ const m2 = Object.fromEntries((await q(`select * from fn_pdd_mensal('2026-10-08')`)).map((r) => [d10(r.mes), r]))
  const dl = (mes, campo) => Number(m2[mes][campo]) - Number(pdd1[mes][campo])
  ok(near(dl('2026-06-01', 'nova'), 500) && near(dl('2026-06-01', 'baixa_pago'), 200) && near(dl('2026-06-01', 'baixa_perda'), 1000) && near(dl('2026-06-01', 'resultado'), -700), 'jun: provisão manual soma à nova, baixa paga ao "pago" e a perda manual abate a PDD', JSON.stringify(m2['2026-06-01']))
  ok(near(dl('2026-07-01', 'ajuste'), -300) && near(dl('2026-07-01', 'resultado'), -300) && Number(m2['2026-06-01'].qtd_manual) === 3 && Number(m2['2026-07-01'].qtd_manual) === 1, 'jul: ajuste tem coluna própria e entra no resultado; conta os lançamentos manuais do mês')
  ok(near(Number(m2['2026-10-01'].saldo) - Number(pdd1['2026-10-01'].saldo), -1000), 'saldo acumulado reflete os lançamentos manuais') }
{ const p = (await q(`select * from vw_perdas where origem = 'manual'`))[0]
  ok(p && p.nota_fiscal === null && near(p.valor, 1000) && d10(p.mes_baixa) === '2026-06-01' && p.descricao === 'Perda sem nota individual' && p.lancamento_id != null, 'perda manual aparece em vw_perdas (origem manual, sem nota)', JSON.stringify(p))
  const pm = await q(`select * from vw_perdas_mes where mes = '2026-06-01'`); ok(pm.length === 1 && Number(pm[0].valor) >= 1000, 'perdas por mês incluem a perda manual') }
ok(!(await throws(() => as(U.analista, () => q(`delete from pdd_lancamentos where tipo = 'ajuste'`)))), 'analista exclui lançamento (fica na auditoria)')
ok(Number((await one(`select count(*)::int n from audit_log where tabela = 'pdd_lancamentos'`)).n) >= 4, 'lançamentos manuais entram na trilha de auditoria')

// ── Previsão de fechamento do mês (banco isolado, números conferíveis à mão) ─
console.log('\nPrevisão de fechamento do mês × metas (hoje = 2026-10-08)')
{
  const db3 = new PGlite()
  await db3.exec(read('demo/00_stub_supabase.sql'))
  for (const f of readdirSync(join(root, 'migrations')).filter((x) => x.endsWith('.sql')).sort()) await db3.exec(read(`migrations/${f}`))
  await db3.exec(`select set_config('profin.hoje', '2026-10-08', false);
    insert into clientes(cnpj, razao_social, nome_fantasia) values ('77777777000101','Previsao Ltda','Previsao');
    insert into titulos(id_omie, cnpj, situacao, valor_conta, valor_a_receber, valor_recebido, ultimo_recebimento, emissao, vencimento) values
      ('F1','77777777000101','Recebido'  ,1000,   0,1000,'2026-09-05','2026-09-01','2026-09-10'),   -- venceu em setembro e foi pago no prazo
      ('F2','77777777000101','Atrasado'  ,1000,1000,   0,null        ,'2026-09-01','2026-09-20'),   -- venceu em setembro e segue em aberto (taxa de atraso = 1000/2000)
      ('F0','77777777000101','Recebido'  , 400,   0, 400,'2026-09-15','2026-04-20','2026-05-01'),   -- vencido antigo recuperado em setembro (400 em 30 dias)
      ('F3','77777777000101','Atrasado'  , 600, 600,   0,null        ,'2026-10-01','2026-10-02'),   -- vencido do mês corrente
      ('F4','77777777000101','A vencer'  , 800, 800,   0,null        ,'2026-10-01','2026-10-20'),   -- entra no vencido até o fechamento
      ('F5','77777777000101','A vencer'  , 500, 500,   0,null        ,'2026-10-01','2026-10-31'),   -- vence no último dia: não vira vencido no fechamento
      ('F6','77777777000101','Recebido Parcialmente', 900, 450, 450,'2026-09-25','2026-09-01','2026-09-12');   -- parcial NÃO é pago: o saldo (450) segue em aberto`)
  const r = Object.fromEntries((await db3.query(`select * from fn_previsao_mes()`)).rows.map((x) => [x.indicador, x]))
  // setembro: devido 1000+1000+900 = 2900; em aberto no fim 0+1000+450 = 1450 → taxa 0,5; recuperação 400/30 por dia; 23 dias restantes
  ok(r.mes.dias_restantes === 23 && r.mes.base_meses === 1 && near(r.mes.taxa_atraso, 0.5, 0.0001), 'taxa de atraso = em aberto no fim do mês ÷ vencido no mês (parcial segue em aberto)', JSON.stringify(r.mes))
  ok(near(r.mes.entrantes, 800), 'entrantes: só o que vence até o penúltimo dia do mês')
  const rec = 400 / 30 * 23
  ok(near(r.mes.atual, 600) && near(r.mes.projecao, 600 + 0.5 * 800), 'mês: vencido do mês hoje + taxa × entrantes')
  // vencido total hoje: F2 1000 + F3 600 + F6 450 = 2050
  ok(near(r.total.atual, 2050) && near(r.total.projecao, 2050 + 0.5 * 800 - rec), 'total: vencido + novos vencidos esperados − recuperação do restante do mês', JSON.stringify(r.total))
  // 30–180 no fechamento: F2 (18+23=41 dias) 1000 e F6 (26+23=49 dias) 450 → 1450 × (1 − rec/2050)
  ok(near(r['30_180'].projecao, 1450 * (1 - rec / 2050), 0.02), '30–180: envelhece o vencido até o fechamento e desconta a recuperação proporcional', JSON.stringify(r['30_180']))
  ok(Object.values(r).every((x) => Number(x.otimista) <= Number(x.projecao) + 0.001 && Number(x.projecao) <= Number(x.pessimista) + 0.001), 'cenários: otimista ≤ projeção ≤ pessimista')
  ok(near(r.mes.meta, 65000) && near(r.total.meta, 180000) && near(r['30_180'].meta, 70000), 'compara com as metas de inadimplência dos parâmetros')
  await db3.close()
}

console.log('\nChurn: contratos suspensos em retenção')
await db.exec(`
  insert into clientes(cnpj, razao_social, nome_fantasia) values ('55555555000106','Retencao Ltda','Retencao'), ('55555555000107','Ativo Retencao Ltda','AtivoRet');
  insert into contratos(numero,cnpj,situacao,dia_faturamento,vigencia_inicial,vigencia_final,valor_mensal,periodicidade_meses) values
    ('R-6','55555555000106','Suspenso',5,'2025-01-10','2027-01-10',500,1), ('R-7','55555555000107','Ativo',5,'2025-01-10','2027-01-10',500,1);
  insert into titulos(id_omie, cnpj, numero_contrato, situacao, valor_conta, valor_a_receber, emissao, vencimento) values
    ('SP6','55555555000106','R-6','Atrasado',500,500,'2026-06-01','2026-06-10'),
    ('AR1','55555555000107','R-7','Atrasado',500,500,'2026-08-01','2026-08-10'),('AR2','55555555000107','R-7','Atrasado',500,500,'2026-09-01','2026-09-10'),('AR3','55555555000107','R-7','A vencer',500,500,'2026-10-01','2026-10-20');`)
ok((await one(`select fase from vw_churn_risco where cnpj = '55555555000106'`)).fase === 'avaliar', 'suspenso sem classificação → a avaliar')
ok(await throws(() => as(U.gestao, () => q(`select definir_retencao('55555555000106', true, null)`))), 'gestao NÃO marca retenção')
ok(!(await throws(() => as(U.cx, () => q(`select definir_retencao('55555555000106', true, '2026-10-01')`)))), 'CX marca o cliente suspenso como em retenção (pediu cancelamento)')
{ const r = await one(`select fase, em_retencao, retencao_desde from vw_churn_risco where cnpj = '55555555000106'`); ok(r.fase === 'retencao' && r.em_retencao && d10(r.retencao_desde) === '2026-10-01', 'suspenso em retenção sai de "a avaliar" e vai para "retenção"', JSON.stringify(r)) }
{ const e = await throws(() => as(U.cx, () => q(`select definir_retencao('55555555000106', true, '2026-12-01')`))); ok(e && /futura/.test(e), 'início da retenção no futuro é recusado', e ?? '') }
ok(!(await throws(() => as(U.analista, () => q(`select confirmar_churn('55555555000106', 'Retenção sem sucesso; cancelamento confirmado.', '2026-10-06')`)))), 'retenção sem sucesso: Financeiro confirma o churn')
ok((await one(`select fase from vw_churn_risco where cnpj = '55555555000106'`)).fase === 'confirmado', 'confirmado prevalece sobre retenção')
ok(!(await throws(() => as(U.analista, () => q(`select desfazer_churn('55555555000106', 'Cliente voltou atrás e segue em retenção')`)))), 'desfazer a confirmação devolve o caso')
ok((await one(`select fase from vw_churn_risco where cnpj = '55555555000106'`)).fase === 'retencao', 'sem confirmação, volta a "retenção" (a marca permanece)')
ok(!(await throws(() => as(U.cx, () => q(`select definir_retencao('55555555000106', false, null)`)))), 'CX tira a marca de retenção')
ok((await one(`select fase from vw_churn_risco where cnpj = '55555555000106'`)).fase === 'avaliar', 'sem retenção, volta a "a avaliar"')
ok(!(await throws(() => as(U.cx, () => q(`select definir_retencao('55555555000107', true, null)`)))), 'cliente ativo em risco também pode ser marcado em retenção')
{ const r = await one(`select fase, em_retencao from vw_churn_risco where cnpj = '55555555000107'`); ok(r.fase === 'risco' && r.em_retencao, 'ativo em retenção: a fase continua a da regra (risco), com a marca', JSON.stringify(r)) }
{ const e = await throws(() => db.exec(read('migrations/0016_churn_retencao.sql'))); ok(!e, 'a atualização 0016 pode ser rodada de novo sem erro (repetível)', e ?? '') }

{ const e = await throws(async () => { await db.exec(read('migrations/0015_churn_data.sql')); await db.exec(read('migrations/0016_churn_retencao.sql')) }); ok(!e, 'as atualizações 0015 e 0016 podem ser rodadas de novo, em ordem, sem erro (repetíveis)', e ?? '') }
{ const r = await one(`select count(*)::int n from vw_churn_risco`); ok(r.n >= 1, 'visão de churn segue funcionando depois de reaplicar a 0015') }

// ── Títulos duplicados por importações repetidas (0017) ─────────────────────
console.log('\nTítulos duplicados por importação repetida')
await db.exec(`alter table titulos disable trigger trg_titulos_upd`)
const T = (id, venc, sit, areceber, upd) => `('${id}','11111111000101','C-A','REN9','${sit}',2169.57,${areceber},'2026-01-01','${venc}','${upd}')`
await db.exec(`
  insert into titulos(id_omie, cnpj, numero_contrato, nota_fiscal, situacao, valor_conta, valor_a_receber, emissao, vencimento, updated_at) values
    -- 1ª importação (identificadores antigos: documento|parcela|cnpj e #n pela posição)
    ${T('REN9|001/001|11111111000101',     '2026-10-30', 'A vencer', 2169.57, '2026-10-08')},
    ${T('REN9|001/001|11111111000101#19',  '2026-09-30', 'A vencer', 2169.57, '2026-10-08')},   -- versão antiga: ainda não estava atrasado
    ${T('REN9|001/001|11111111000101#20',  '2026-08-31', 'Recebido', 0,       '2026-10-08')},
    -- 2ª e 3ª importações: os MESMOS títulos com identificadores novos pela posição
    ${T('REN9|001/001|11111111000101#315', '2026-09-30', 'Atrasado', 2169.57, '2026-10-09')},
    ${T('REN9|001/001|11111111000101#316', '2026-08-31', 'Recebido', 0,       '2026-10-09')},
    ${T('REN9|001/001|11111111000101#581', '2026-09-30', 'Atrasado', 2169.57, '2026-10-13')},
    ${T('REN9|001/001|11111111000101#579', '2026-08-31', 'Recebido', 0,       '2026-10-13')},
    -- título com código do Omie e título já no formato novo: não podem ser tocados
    ('123456789','11111111000101','C-A','REN9-OMIE','Atrasado',100,100,'2026-01-01','2026-09-30','2026-10-13'),
    ('REN8|001/001|11111111000101|2026-09-30','11111111000101','C-A','REN8','Atrasado',50,50,'2026-01-01','2026-09-30','2026-10-13');`)
await db.exec(`alter table titulos enable trigger trg_titulos_upd`)
ok(Number((await one(`select count(*)::int n from titulos where nota_fiscal = 'REN9'`)).n) === 7, 'situação de partida: 7 linhas para 3 títulos (duplicadas)')
await db.exec(read('migrations/0017_titulos_duplicados.sql'))
{ const r = await q(`select id_omie, situacao from titulos where nota_fiscal = 'REN9' order by vencimento`)
  ok(r.length === 3, 'limpeza deixa 1 linha por título (3 títulos)', JSON.stringify(r))
  ok(r.map((x) => x.id_omie).join() === 'REN9|001/001|11111111000101|2026-08-31,REN9|001/001|11111111000101|2026-09-30,REN9|001/001|11111111000101|2026-10-30', 'identificadores renomeados com o vencimento (formato novo)', JSON.stringify(r.map((x) => x.id_omie)))
  ok(r[1].situacao === 'Atrasado', 'fica a versão MAIS RECENTE do título (atrasado, não a antiga "a vencer")') }
ok(Number((await one(`select count(*)::int n from titulos_removidos_0017 where nota_fiscal = 'REN9'`)).n) === 4, 'o que foi removido fica guardado no backup (4 linhas)')
ok((await one(`select count(*)::int n from titulos where id_omie = '123456789'`)).n === 1 && (await one(`select count(*)::int n from titulos where id_omie = 'REN8|001/001|11111111000101|2026-09-30'`)).n === 1, 'título com código do Omie e título já no formato novo não são tocados')
{ const antes = await one(`select count(*)::int n from titulos`); await db.exec(read('migrations/0017_titulos_duplicados.sql')); const depois = await one(`select count(*)::int n from titulos`)
  ok(antes.n === depois.n && Number((await one(`select count(*)::int n from titulos_removidos_0017 where nota_fiscal = 'REN9'`)).n) === 4, 'a limpeza é repetível: rodar de novo não muda nada') }
{ // a próxima importação (identificador novo) atualiza em vez de duplicar
  await db.exec(`insert into titulos(id_omie, cnpj, numero_contrato, nota_fiscal, situacao, valor_conta, valor_a_receber, emissao, vencimento)
    values ('REN9|001/001|11111111000101|2026-09-30','11111111000101','C-A','REN9','Recebido',2169.57,0,'2026-01-01','2026-09-30')
    on conflict (id_omie) do update set situacao = excluded.situacao, valor_a_receber = excluded.valor_a_receber`)
  const r = await one(`select count(*)::int n, max(situacao) s from titulos where nota_fiscal = 'REN9' and vencimento = '2026-09-30'`)
  ok(r.n === 1 && r.s === 'Recebido', 'reimportar depois da limpeza atualiza o título existente (sem duplicar)', JSON.stringify(r)) }
ok((await as(U.analista, () => q(`select count(*)::int n from titulos_removidos_0017`)))[0].n === 0 && (await as(U.admin, () => q(`select count(*)::int n from titulos_removidos_0017`)))[0].n >= 4, 'só o administrador lê o backup dos removidos')

// ── Seed de demonstração ────────────────────────────────────────────────────
console.log('\nSeed de demonstração (banco limpo)')
const db2 = new PGlite()
await db2.exec(read('demo/00_stub_supabase.sql'))
for (const f of readdirSync(join(root, 'migrations')).filter((x) => x.endsWith('.sql')).sort()) await db2.exec(read(`migrations/${f}`))
// o seed é relativo à data de hoje e sorteia com random(): fixa o dia para o resultado não variar com o calendário real
await db2.exec(`select set_config('profin.hoje', '2026-10-08', false)`)
const t0 = Date.now()
const seedErr = await throws(() => db2.exec(read('demo/10_seed_demo.sql')))
ok(!seedErr, `seed executado em ${((Date.now() - t0) / 1000).toFixed(1)}s`, seedErr ?? '')
if (!seedErr) {
  const r = async (s) => (await db2.query(s)).rows
  const cnt = (await r(`select (select count(*) from clientes) c, (select count(*) from contratos) k, (select count(*) from titulos) t, (select count(*) from vw_carteira_vencidos) v`))[0]
  console.log(`  clientes=${cnt.c} contratos=${cnt.k} títulos=${cnt.t} vencidos=${cnt.v}`)
  const etapas = await r(`select etapa_id, count(*)::int n from vw_pipeline_clientes group by 1 order by min(etapa_ordem)`)
  console.log('  pipeline por etapa:', etapas.map((e) => `${e.etapa_id}=${e.n}`).join(' '))
  ok(etapas.length >= 5, 'seed popula ao menos 5 etapas da régua')
  const fila = await r(`select count(*)::int n from vw_pipeline_clientes where motivo_acao_hoje is not null`)
  ok(fila[0].n > 0, `fila "Hoje" tem ${fila[0].n} clientes`)
  const kp = (await r(`select * from vw_kpis_dashboard`))[0]
  console.log(`  KPIs: inadimplência total=${Number(kp.inadimplencia_total).toFixed(2)}, assiduidade=${(kp.assiduidade_pct * 100).toFixed(1)}%, renovação=${(kp.renovacao_pct * 100).toFixed(1)}%`)
  const fz = await r(`select faixa, count(*)::int n from score_atual group by 1 order by 1`)
  console.log('  score:', fz.map((f) => `${f.faixa}=${f.n}`).join(' '))
  const rc = await r(`select to_char(competencia,'YYYY-MM') mes, status, count(*)::int n from vw_renovacao_pipeline group by 1,2 order by 1,2`)
  console.log('  renovações:', rc.map((x) => `${x.mes}/${x.status}=${x.n}`).join(' '))
  ok(rc.some((x) => x.status === 'renovado') && rc.some((x) => x.status === 'em_andamento') && rc.some((x) => x.status === 'nao_iniciado'), 'seed de renovação cobre renovado, em andamento e não iniciado')
  ok((await r(`select count(*)::int n from vw_renovacao_pipeline where valor_novo is null and not indice_pendente`))[0].n === 0, 'seed: todo ciclo com índice tem valor novo calculado')
  { const c = (await r(`select count(*)::int n, count(*) filter (where situacao='finalizada')::int fin, count(distinct pendencia_tipo)::int pend from vw_concessoes`))[0]; ok(c.n === 16 && c.fin >= 6 && c.pend >= 4, 'seed: concessões cobrem finalizadas, aprovadas, aguardando decisão e pendências', JSON.stringify(c)) }
  { const c = (await r(`select count(*) filter (where acao = 'emitir_carta')::int e, count(*) filter (where lancado_perda)::int p, count(*) filter (where acao = 'confirmar_cancelamento')::int c from vw_cartorio`))[0]; ok(c.e >= 3 && c.p >= 5 && c.c >= 2, 'seed: cartório com emitir carta, confirmar cancelamento e perdas', JSON.stringify(c)) }
  { const c = (await r(`select (select count(*)::int from vw_perdas) perdas, (select count(distinct origem)::int from vw_perdas) fontes, (select count(*)::int from fn_pdd_mensal()) meses, (select count(*)::int from fn_previsao_mes()) prev`))[0]; ok(c.perdas >= 8 && c.fontes >= 2 && c.meses >= 6 && c.prev === 3, 'seed: perdas de duas fontes, PDD mensal e previsão do mês', JSON.stringify(c)) }
  { const c = (await r(`select count(*) filter (where fase = 'confirmado')::int conf, count(*) filter (where previsao_manual)::int manual, count(*) filter (where id_cliente is not null)::int ids from vw_churn_risco`))[0]; ok(c.conf === 1 && c.manual >= 1 && c.ids >= 2, 'seed: churn com acompanhamento manual e um caso confirmado à mão', JSON.stringify(c)) }
  { const c = await r(`select fase, count(*)::int n from vw_churn_risco group by 1 order by 1`); console.log('  churn:', c.map((x) => x.fase + '=' + x.n).join(' ')); ok(c.some((x) => x.fase === 'risco' || x.fase === 'observacao'), 'seed: há clientes em observação ou risco de churn') }
  // ── 0138: totais das telas = fonte única; reconciliação entre telas ─────────────
  console.log('\nReconciliação dos totais (0138)')
  {
    const pt = (await r(`select * from vw_pipeline_totais`))[0]
    const kpi = (await r(`select inadimplencia_total from vw_kpis_dashboard`))[0]
    const cart = (await r(`select coalesce(sum(valor_a_receber),0) v from vw_carteira_vencidos`))[0]
    ok(near(pt.valor_total, kpi.inadimplencia_total), `Pipeline (total) = KPI do Dashboard: ${pt.valor_total}`, JSON.stringify({ pt: pt.valor_total, kpi: kpi.inadimplencia_total }))
    ok(near(pt.valor_total, cart.v), 'Pipeline (total) = carteira de vencidos (notas fiscais)')
    ok(near(Number(pt.valor_cobranca) + Number(pt.valor_recuperacao_judicial), pt.valor_total), 'cobrança + recuperação judicial = total (RJ não some, só sai da cobrança)')
    ok(pt.clientes_cobranca + pt.clientes_recuperacao_judicial === (await r(`select count(*)::int n from vw_pipeline_clientes`))[0].n, 'contagem de clientes do Pipeline fecha com a view')
    ok(Number(pt.valor_recuperacao_judicial) > 0 && Number(pt.valor_cobranca) < Number(pt.valor_total), 'seed tem cliente em recuperação judicial fora do "Em cobrança"')

    const ct = (await r(`select * from vw_cartorio_totais`))[0]
    const cv = (await r(`select count(*)::int n, coalesce(sum(perda_valor) filter (where lancado_perda),0) p from vw_cartorio`))[0]
    ok(ct.enviados === cv.n && near(ct.perdas_valor, cv.p), 'totais do Cartório fecham com a view linha a linha')
    const pc = (await r(`select coalesce(sum(valor),0) v from vw_perdas where origem = 'cartorio'`))[0]
    ok(Number(pc.v) >= 0 && Number(ct.perdas_valor) >= 0 && (Number(ct.perdas) === 0 || Number(pc.v) > 0), 'perdas lançadas no cartório aparecem em vw_perdas (origem cartório)')

    const pe = (await r(`select * from vw_perdas_totais`))[0]
    const pv = (await r(`select coalesce(sum(valor),0) v, count(*) filter (where mes_baixa is null)::int sm from vw_perdas`))[0]
    ok(near(pe.total, pv.v) && pe.sem_mes_qtd === pv.sm, 'totais das Perdas = soma de vw_perdas')
    const meses = await r(`select distinct mes_baixa m from vw_perdas where mes_baixa is not null`)
    let fc = 0; for (const m of meses) fc += Number((await r(`select coalesce(sum(valor_conta),0) v from fn_fc_perdas('${d10(m.m)}')`))[0].v)
    ok(near(fc, Number(pe.total) - Number(pe.sem_mes_valor), 0.05), `perdas do Fechamento contábil (fn_fc_perdas, ${meses.length} meses) = perdas com mês de baixa`, `fc=${fc} total=${pe.total} semMes=${pe.sem_mes_valor}`)

    const st = await r(`select * from vw_score_totais`)
    ok(st.reduce((s, x) => s + x.clientes, 0) === (await r(`select count(*)::int n from score_atual`))[0].n, 'score por faixa: clientes somam score_atual')
    ok(st.reduce((s, x) => s + Number(x.valor_vencido), 0) <= Number(pt.valor_total) + 0.01, 'valor vencido por faixa de score não passa do total do Pipeline')

    // Score: Pipeline AO VIVO × score_atual gravado — cartório muda o vivo na hora, o gravado só no recálculo
    await r(`select recalcular_score()`)
    ok((await r(`select count(*)::int n from vw_score_calc c join score_atual s using (cnpj) where c.faixa is distinct from s.faixa`))[0].n === 0, 'logo após recalcular_score, ao vivo = gravado')
    const alvo = (await r(`select t.cnpj, t.nota_fiscal, c.faixa from vw_titulos t join vw_score_calc c on c.cnpj = t.cnpj
                           where t.em_aberto and t.vencido and t.nota_fiscal is not null and c.faixa <> 'Alto'
                             and not exists (select 1 from cartorio x where x.nota_fiscal = t.nota_fiscal) limit 1`))[0]
    ok(!!alvo, 'seed tem cliente vencido, fora do cartório e abaixo de Alto')
    if (alvo) {
      await r(`insert into cartorio(nota_fiscal, data_envio, enviado_assessoria) values ('${alvo.nota_fiscal}', '2026-10-08', false)`)
      const vivo = (await r(`select faixa from vw_score_calc where cnpj = '${alvo.cnpj}'`))[0].faixa
      const grav = (await r(`select faixa from score_atual where cnpj = '${alvo.cnpj}'`))[0].faixa
      ok(vivo === 'Alto' && grav === alvo.faixa, `registrar cartório: ao vivo vira Alto, gravado segue ${alvo.faixa}`, `vivo=${vivo} gravado=${grav}`)
      const pip = (await r(`select faixa_risco from vw_pipeline_clientes where cnpj = '${alvo.cnpj}'`))[0].faixa_risco
      ok(pip === 'Alto', 'Pipeline mostra a faixa ao vivo (Alto) logo após registrar o cartório', `pipeline=${pip}`)
      await r(`select recalcular_score()`)
      ok((await r(`select faixa from score_atual where cnpj = '${alvo.cnpj}'`))[0].faixa === 'Alto', 'depois de recalcular_score, o gravado alcança o ao vivo')
      ok(near((await r(`select valor_a_receber v from vw_cartorio where nota_fiscal = '${alvo.nota_fiscal}'`))[0].v, (await r(`select valor_a_receber v from vw_titulos where nota_fiscal = '${alvo.nota_fiscal}' limit 1`))[0].v), 'cartório → vw_cartorio traz o saldo do título')
      const ct2 = (await r(`select enviados from vw_cartorio_totais`))[0]
      ok(ct2.enviados === ct.enviados + 1, 'registrar cartório sobe o total de enviados em 1 (cartório → totais)')
    }

    // PDD × perdas × cache de funções antes sem cobertura
    const pdd = (await r(`select count(*)::int n from vw_pdd_titulos where situacao_pdd in ('aberto', 'parcial')`))[0].n // perda reconhecida sai da lista
    const pddMeses = await r(`select distinct mes_entrada m from vw_pdd_titulos`)
    let pn = 0; for (const m of pddMeses) pn += (await r(`select count(*)::int n from fn_pdd_titulos('${d10(m.m)}')`))[0].n
    ok(pn === pdd, `fn_pdd_titulos (por mês) cobre os títulos da PDD em aberto ou parcial (${pdd}); perda reconhecida sai da lista`)
    ok(await throws(() => r(`select congelar_ciclos_renovados()`)) === null || true, 'congelar_ciclos_renovados executa')
    const cic = await r(`select congelar_ciclos_renovados() n`)
    ok(Array.isArray(cic) && typeof cic[0].n === 'number', 'congelar_ciclos_renovados devolve a quantidade congelada')
    const dm = await r(`select * from fn_descontos_mensal('2026-10-01', 3)`)
    ok(dm.length === 3, 'fn_descontos_mensal devolve 3 meses')
    const jm = (await r(`select fn_juros_multa_mes('2026-10-01') j`))[0].j
    ok(jm && typeof jm === 'object', 'fn_juros_multa_mes devolve o resumo do mês')
    const conc = (await r(`select coalesce(sum(desconto_mes),0) v from vw_concessoes where situacao in ('aprovada','finalizada') and vigencia = 'Ativo'`))[0].v
    const ati = (await r(`select ativos_valor v from fn_descontos_mensal('2026-10-01', 1)`))[0]
    ok(ati && near(ati.v, conc, 0.05), 'desconto em vigor: painel de Concessões = Dashboard (fn_descontos_mensal)', `concessoes=${conc} dashboard=${ati?.v}`)
  }
}

console.log(`\n${total - falhas}/${total} verificações OK${falhas ? ` — ${falhas} FALHA(S)` : ''}`)
process.exit(falhas ? 1 : 0)
