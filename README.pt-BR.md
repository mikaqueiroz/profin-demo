# ProFin

**Gestão de inadimplência e assiduidade financeira** (versão de demonstração, com dados fictícios).

Substitui a planilha *RÉGUA DE COBRANÇA* e o `dashboard_inadimplencia_v6.html` por um sistema web único, com
pipeline de cobrança por nota fiscal, assiduidade de faturamento, renovações, score de risco e fechamento mensal.
Especificação de origem: *Documentação – Sistema de Controle de Recebíveis v1.0*.

## O que já existe

| Tela | O que faz |
|---|---|
| **Dashboard** | Metas com semáforo, **previsão de fechamento do mês × metas de inadimplência** (com pop-up de como é calculada), faixas de atraso, evolução 12 meses, assiduidade, renovações, distribuição do score, prioridade de cobrança |
| **Pipeline de cobrança** | Quadro por cliente com NFs vencidas. Duas visões do mesmo dado: **Régua** (etapa pelo maior atraso, avança sozinha) e **Andamento** (sem contato → em contato → promessa → negociação → acordo, arrastando cartões). Fila “Hoje”, filtros, navegação “próximo da fila”. Terceira visão, **Risco de churn**: previsão de churn por cliente (a regra sugere, a equipe ajusta), churn **confirmado manualmente** caso a caso e **relatório semanal** pronto para copiar, com histórico |
| **Notas fiscais** | Carteira de vencidas com multa, juros, custas e honorários; ordenação, filtros, sinal por cor (15+ dias sem cartório, em cartório sem protesto, com a assessoria), seleção em lote para cartório (inclusive **título sem nota fiscal, como multas**) e **envio à assessoria das notas já protestadas** (mesma marca do Cartório), exportação Excel |
| **Cliente (painel)** | Abre de qualquer tela (`?cliente=CNPJ`): NFs, contatos, contratos, histórico, score, registro de contato em poucos cliques |
| **Cartório** | Registro **manual**: escolher a NF enviada → protesto (protestado/sustado) → carta de anuência; correção e remoção de envios. Filtros por protesto, situação do título, carta e **situação do contrato**; sinais de ação (**emitir carta**, **verificar sustação**, confirmar cancelamento); **perdas** contabilizadas à parte (não são pagamento e não geram carta) |
| **Perdas e PDD** | **Encaminhar perdas** em massa a partir da PDD; **PDD** mensal (nova provisão aos 180 dias, baixas por pagamento / recebimento parcial / perda, resultado e saldo, lista de títulos de cada mês), **perdas reconhecidas** de todas as fontes (planilha de Gestão de Perdas, cartório, conta “Inadimplência - Perdas” do Omie) e **lançamentos manuais** por competência. Recebimento parcial **nunca** conta como pago |
| **Score preditivo** | Probabilidade de a próxima fatura atrasar mais de 5 dias, para todos os clientes ativos: faixa, taxa de atraso, vencido hoje, motivo, filtros e exportação |
| **Descontos e isenções** | Pedidos com enquadramento automático da alçada (CX / Financeiro / dupla aprovação), aprovação pelo **login** do Financeiro e da Diretoria, **finalização** que sinaliza o time (“ciente”), reavaliação ao fim do período e painel mensal. A concessão nasce de um contrato importado do Omie |
| **Faturamento do mês** | Contratos esperados × faturados por competência, **validado pelo sistema**: o que está faturado fica travado, só o pendente exige ação, inconsistências viram uma lista de conferência (“ciente” não volta). Justificativa com motivo padronizado (sai do cálculo do %) |
| **Renovação de contratos** | Substitui a planilha “Renovação de Contratos”. **Pipeline** do mês com as 7 etapas do Financeiro (arrastar, “Concluir etapa”, painel com checklist); **Perfil dos contratos** (índice, tipo de pagamento e modelo salvos por contrato/cliente — não se preenche mais todo mês); **Histórico** (gerado sozinho); **Índices** (IGP-M/IPCA/INPC/IPC por mês); **Alertas de vigência** (vencidas e a vencer em 30/60 dias, exposição por horizonte) |
| **Fechamento mensal** | Abas: Fechamento, **Base de inadimplência**, **Segmentação**, **Reversão dos inadimplentes** e **Cancelamentos de NF**. Indicadores do fechamento gerados pelo sistema (recebimento, atraso por faixa, perdas, inadimplência, taxa, recuperação, desconto, juros e multa), conferência e congelamento dos indicadores e do score (imutável depois de gravado) |
| **Importações** | Excel do Omie (*Contas a Receber* — mostra os títulos baixados como perda — e *Contratos e Serviços*), **planilha de renovação**, **cartório**, **descontos e isenções** e **perdas reconhecidas**, com validação, prévia e log |
| **Configurações** (admin) | Parâmetros versionados, usuários/perfis, régua, trilha de auditoria |

## Assiduidade de faturamento — validação interna

A plataforma de faturamento antiga **reconstruía a lista de pendentes a cada importação** (marcas de “não faturar” e motivos eram zeradas), por isso o mesmo cliente era questionado de novo. No ProFin:

- **Faturado = NF não cancelada do contrato na janela do mês** (tolerância de 7 dias antes, parâmetro). Ao importar *Contas a Receber*, o ProFin **trava** o resultado do mês corrente e dos dois anteriores (`assiduidade_validacoes`). Depois de travado, **não é reavaliado**: NF cancelada depois, contrato suspenso/cancelado depois ou nova importação não reabrem o mês nem mudam o denominador.
- **Só “pendente” pede ação**: esperado, sem NF, dia de faturamento já passou e sem justificativa. A justificativa (motivo padronizado: *Contrato suspenso, Cancelamento, Pausa operacional, Ajuste comercial, Faturamento anual, Outro*) é gravada uma vez e vale nas importações seguintes; se a NF chegar depois, vira faturado sozinho.
- **Contratos trimestrais/semestrais/anuais** são devidos quando já passou a periodicidade desde a **última NF** (evita cobrar o anual que foi faturado em outro mês). Sem NF anterior vale o mês de aniversário da vigência (regra da documentação). Parâmetro `assiduidade_ciclo_ultima_nf` = 0 volta ao critério só-aniversário.
- **Inconsistências para conferir** (as validações da plataforma antiga): NF de contrato inexistente, NF em contrato suspenso/cancelado, NF sem contrato, mais de uma NF no mês para contrato mensal. São informativas; ao marcar **“Ciente”** não reaparecem.
- NFs canceladas não contam. Contrato que iniciou no mês não é esperado.

## Cartório — carga da planilha “3_EM CARTÓRIO”

Importações → “Cartório”. Uma linha por nota enviada a protesto; “Título” é o **nº da nota fiscal**. Linhas em branco são ignoradas; NF repetida vale a última linha. Mapeamento: **sustado** = carta “PROTESTO SUSTADO” (ou observação de sustação); **protestado** = caixa “PROTESTADO/SUSTADO” marcada e não sustado; **carta de anuência** = “ENCAMINHADO”; desfechos sem campo próprio (“PERDA”, “PAGO EM CARTÓRIO”, “EM ANDAMENTO”) vão para a observação. Notas cujo título não existe mais no Contas a Receber guardam contrato, cliente, vencimento e valor da própria planilha (migration 0009); quando o título existe, os dados dele têm prioridade. Não sobrescreve o que já foi registrado no ProFin, a menos que marcado.

**Regras** (extraídas das fórmulas da planilha e validadas contra ela, ver abaixo):

- **Índices digitados à mão** (aba Índices, ou direto no aviso do pipeline quando falta a taxa do mês): o ProFin **não busca nada sozinho**. Aceita `4,22345`, `4.22` ou `4,22%`; taxas fora de -10% a 30% são recusadas (quase sempre vírgula errada); a tela mostra quem alterou por último e as renovações abertas recalculam ao salvar.
- **Valor novo** = valor atual × (1 + taxa do índice do **mês em que a vigência vence**). “Sem índice” mantém o valor. Um valor negociado fora do índice pode ser informado no ciclo.
- **Régua do Financeiro** (7 etapas): detalhamento do serviço atualizado → aditivo montado → e-mail encaminhado → aditivo encaminhado para assinatura → atualização de valores no Omie → renovada vigência no Omie → atualização na planilha de faturamento. As etapas 2 e 4 só são obrigatórias no modelo **Aditivo**.
- **Status:** *Renovado* = todas as obrigatórias concluídas · *Não iniciado* = nenhuma · senão *Em andamento*. A coluna do cartão é a **primeira etapa obrigatória ainda pendente**.
- Ao concluir “valores no Omie”, **valor e taxa ficam congelados**: corrigir um índice depois não muda o que já foi aplicado.
- O ProFin **detecta na importação de contratos** que o Omie já mostra o valor/vigência novos e oferece concluir a etapa correspondente.
- As 3 verificações do CX (comunicação feita? mudou índice? mudou vencimento?) são informativas e não bloqueiam a renovação; CX pode marcá-las.
- Ciclos são abertos por mês (“Abrir renovações do mês”): um por contrato ativo cuja vigência vence naquele mês, copiando índice/pagamento/modelo do perfil do contrato.

**Carga inicial pela planilha** (Importações → “Planilha de renovação de contratos”): lê as abas de mês (as colunas são achadas pelo **nome**, porque o layout mudou ao longo de 2026), ÍNDICE e a aba de contratos mais completa. Não sobrescreve nada existente, a menos que marcado.

**Conferência com a planilha real (08/10/2026):** 485 renovações em 12 meses importadas; status **idêntico em 422/422 linhas comparáveis** (373 renovados · 14 em andamento · 98 não iniciados) e valor novo idêntico, exceto 2 linhas em que **a fórmula da própria planilha aponta para o mês errado do índice** (junho usa a taxa de janeiro; agosto usa a de setembro). O ProFin usa a taxa do mês correto — confira as duas linhas (contratos 2025/00146 em jun e 2023/00146 em ago).

**Ainda não feito** (Fase 2 da documentação e integrações): sincronização automática pela API do Omie, e-mails automáticos
(fila das 08:00, falha de importação, lembrete de fechamento), negociações/acordos, assessoria, comunicação por e-mail/WhatsApp,
retreino do score, tela dedicada de “Score de risco” (o score já aparece em pipeline, painel do cliente e dashboard).

## Como as telas se conectam

Mapa de navegação, fluxos ponta a ponta, fontes únicas de verdade e a decisão sobre o score (Pipeline ao vivo × Score gravado): **[docs/INTERLIGACOES.md](docs/INTERLIGACOES.md)**. Atualize-o ao criar ou alterar uma tela.

## Arquitetura

- **Front-end:** React 19 + TypeScript + Vite + Tailwind 4, TanStack Query, Recharts, lucide-react. Fontes Prompt (títulos) e Figtree (texto).
- **Backend:** Supabase (Postgres + Auth + RLS). **Todas as regras de negócio vivem no SQL** (`supabase/migrations`): situação do título, encargos,
  régua, score, assiduidade, renovações, KPIs, pipeline. O front só lê views e chama funções — nunca recalcula regra.
- **Modo demo:** o mesmo conjunto de migrations roda no navegador em Postgres/WASM (PGlite) com dados fictícios e com RLS ativa
  (`SET ROLE authenticated`). Existe só em `npm run dev` com `VITE_DEMO_MODE=true`; builds de produção eliminam o código do demo.

```
supabase/migrations/   0001 acesso e perfis · 0002 tabelas · 0003 parâmetros e régua · 0004 regras (views/funções)
                       0005 funções operacionais · 0006 RLS e permissões · 0007 renovação de contratos · 0008 RLS da renovação
supabase/demo/         stub do Supabase + dados fictícios (só testes e demo)
supabase/scheduled/    pg_cron (aplicar à mão)
scripts/               test-sql.mjs (~1.380 verificações, inclui a reconciliação dos totais entre telas) · perf-sql.mjs (carga de 31 mil títulos e 1.100 renovações)
src/                   auth · data (client, api, queries) · features · pages · components · lib (omie.ts = leitura do Excel)
```

## Acesso restrito ao domínio

A trava está **no banco**, não só na tela (migration `0001`): um gatilho em `auth.users` recusa a criação de qualquer usuário cujo e-mail
não seja do domínio configurado (Google, magic link, signup por API — todos). As políticas RLS ainda exigem perfil ativo **e** e-mail do domínio.
A tela de login só melhora a experiência (dica `hd` do Google e mensagem amigável).

> **Domínio.** O valor padrão é **`@example.com`**.
> Para trocar: `update public.config_acesso set dominio_permitido = 'seudominio.com';` e `VITE_ALLOWED_EMAIL_DOMAIN=seudominio.com`.

**Perfis** (documentação, seção 3): Administrador · Analista Financeiro · CX · Gestão/Diretoria. Quem entra pela primeira vez vira **Gestão (somente leitura)**;
um administrador define o perfil em Configurações. O primeiro administrador vem da tabela `admins_iniciais` (passo 4 abaixo).

## Colocando em produção

1. **Projeto Supabase** novo. Em *Authentication → Providers*: habilite **Google** (client id/secret do Google Cloud, redirect do Supabase) e **desabilite Email** (reduz a superfície; o gatilho já bloqueia outros domínios).
   Em *URL Configuration*, informe a URL do site e a de desenvolvimento.
2. **Banco (projeto novo):** rode `supabase/deploy/00_instalar_tudo.sql` (todas as migrations 0001…0140, geradas por `npm run build:deploy`). Em banco que já existe, rode só as atualizações `09_…` a `99_zf_…` (a verificação é a `99_verificar_instalacao`) que faltam, em ordem, **antes** de publicar o site. Depois rode `supabase/deploy/99_verificar_instalacao.sql` (somente leitura): ele lista o que falta ou está sem proteção (RLS) e as pendências de configuração.
   Se o domínio não for `example.com`, ajuste `config_acesso` **antes** do primeiro login.
3. **Agendamento (opcional):** `supabase/scheduled/pg_cron.sql`.
4. **Primeiro administrador** — antes de entrar pela primeira vez, no SQL Editor:
   `insert into public.admins_iniciais (email) values ('seu.email@example.com');`
5. **Front-end** (publicação recorrente: `npm run deploy`, que faz o build, confere o pacote e publica no Firebase Hosting; `npm run deploy -- --dry` só confere; conta pelo domínio da empresa ou `FIREBASE_ACCOUNT`): copie `.env.example` para `.env`, preencha `VITE_SUPABASE_URL` e `VITE_SUPABASE_ANON_KEY` (a *anon key* é pública por desenho; quem protege os dados é a RLS), `npm run build` e publique `dist/` (Vercel, Netlify, Firebase Hosting…). Publique **sem** `VITE_DEMO_MODE`.
6. Entre com a conta Google, abra **Importações** e carregue *Contratos e Serviços* e depois *Contas a Receber*. Compare com a planilha (critérios de aceite, seção 11).

## Desenvolvimento

```bash
npm install
npm run dev        # http://localhost:5180 — modo demo (dados fictícios; escolha o perfil na tela de login)
npm run typecheck
npm test           # parsers do Excel do Omie e da planilha de renovação (vitest)
npm run test:sql   # migrations + regras + RLS + seed, em Postgres real (PGlite) — ~1.380 verificações
npm run test:perf  # 31 mil títulos com RLS: pior consulta ~1 s (meta do documento: 3 s)
npm run build
```

Alterou regra de negócio? Mude a migration (ou crie a próxima), adicione o caso em `scripts/test-sql.mjs`, rode `npm run test:sql`. O demo se recria sozinho quando as migrations mudam.

## Decisões e premissas (revise)

1. **Encargos sobre o saldo em aberto** (`valor_a_receber`), não sobre o valor original — difere só em recebimento parcial. A documentação diz “valor do título”.
2. **Carteira do cliente** = soma do valor mensal dos contratos não cancelados (o dashboard v6 agrupava por CNPJ). A documentação fala em “valor mensal do contrato”.
3. **PDD (180 d) e viabilidade judicial (300 d) são marcos**, não faixas — recomendação da seção 7.3, ainda *a confirmar com a coordenação*. As faixas da régua ficam em `regua_etapas` (editável).
4. **Cartório é manual**: nada entra automaticamente. Só depois do registro as custas (R$ 22,49) compõem o total e o cliente é forçado à faixa de risco Alto.
5. **Pipeline:** o cartão é o **cliente**; a etapa da régua usa o **maior atraso**. Cliente em **recuperação judicial** fica fora do quadro e da fila “Hoje” (cobrança bloqueada). *Bloqueio previsto* = cliente ativo com 3+ títulos em aberto e 1+ vencido (do dashboard v6; parâmetro `bloqueio_min_titulos`). A taxonomia de churn do v6 não foi portada — a documentação não a prevê.
6. **Fila “Hoje”** (documentação, “Prioridade do dia”): promessa vencida, retorno agendado, sem contato registrado ou sem contato há mais de 3 dias (`sla_sem_contato_dias`). Um novo ciclo de inadimplência zera o andamento anterior.
7. **Leitura aberta a todo membro do domínio**; as escritas seguem o papel. A documentação sugere que CX veja só clientes, score e renovações — restringir leitura por tabela é possível, mas o score e o pipeline dependem de títulos.
8. **Valores de parâmetros e o modelo de score** são os da documentação (7.2, 7.6, 7.7). Alterar um parâmetro cria nova versão com vigência e fica na auditoria.
9. **Cores funcionais:** o manual não define vermelho; ele aparece com parcimônia só em atraso/risco alto. O laranja (uso restrito pelo manual) fica em avisos pontuais, nunca em botões ou como cor de texto de baixo contraste.
10. **Símbolo da marca** recriado em SVG a partir do manual (p. 37). Substitua `src/components/Logo.tsx` pelo arquivo oficial se houver.
11. **Renovação:** em fevereiro/2026 a 3ª etapa da planilha se chamava “Atualizado no ClickUp” (não havia “E-mail encaminhado”); a importação trata como a etapa 3. Etapas de aditivo marcadas em contrato Automática são ignoradas (como na fórmula). Os 2 ciclos de contratos cancelados na planilha não são importados.
12. **Renovação — nova vigência** sugerida = vigência atual + 12 meses (editável no ciclo). **Permissões:** perfil, índices e etapas são do Analista/Admin; CX marca só as 3 verificações; Gestão lê.
13. **Assiduidade — periodicidade pelo ciclo da última NF** é um refinamento da regra da documentação (7.4, só mês de aniversário); está ativo por padrão e pode ser desligado no parâmetro. Confirme com os números reais antes de aprovar o critério de aceite “94,4%”.
14. Planilhas do Omie: colunas localizadas **pelo nome do cabeçalho**, com a posição do Anexo B como contingência (a tela avisa quando isso acontece). Confirme na primeira importação real, principalmente a coluna de código do lançamento.

## Segurança

- Credenciais do Omie (`app_key`/`app_secret`) **nunca** no front-end: quando a sincronização por API entrar, ficará em Edge Function com segredos.
- Trilha de auditoria (antes/depois, usuário, data) em exceções, cartório, negociações, parâmetros, casos de cobrança, perfis e fechamentos.
- Fechamento imutável (sem política de update/delete nas tabelas de snapshot; só a função `fechar_mes` escreve).
- Interações de cobrança são append-only e sempre gravadas em nome de quem está logado.
