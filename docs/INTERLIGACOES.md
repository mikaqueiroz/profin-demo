# Interligações entre as abas do ProFin

Referência viva de como as telas se conectam (navegação e dados). Atualize ao criar/alterar uma tela.

## Entidades que ligam tudo
**Cliente (CNPJ)** · **Contrato (número)** · **Título/NF (`nota_fiscal`)**.

| Grupo | Telas | Entidade | Fonte de dados |
|---|---|---|---|
| Visão | Dashboard | todas (leitura) | `vw_kpis_dashboard`, `fn_fechamento_serie`, `fn_previsao_*`, `score_atual` |
| Contratos | Contratos, Contrato novo | contrato | `fn_contratos_lista`, `fn_contrato_ficha`, `contrato_*` |
| Cobrança | Pipeline, Notas fiscais, Cartório, Assessoria, Perdas/PDD, Score, Performance | cliente + NF | `vw_titulos` → `vw_pipeline_clientes`, `vw_cartorio`, `vw_perdas`, `fn_pdd_*` |
| Faturamento | Faturamento, Cálculo, Análise, Contratos anuais, Descontos, Medições, Renovações | contrato | `fn_assiduidade`, `fat_itens`/`vw_fat_*`, `vw_concessoes`, `vw_renovacao_pipeline` |
| Fechamento | Fechamento, Fech. contábil, Apuração | competência | `fechar_mes`, snapshots, `fn_fechamento_contabil`, `fn_apuracao_impostos` |
| Sistema | Importações, Integridade, Configurações | — | importadores, `fn_integridade_vinculos`, `parametros` |

## Fluxos ponta a ponta
1. **Omie → cobrança → perda → fechamento:** importar Contas a Receber → `reconciliar_titulos_omie`, `validar_assiduidade` (3 meses), `recalcular_score` → Pipeline/NFs → Cartório → `vw_perdas` → `fn_pdd_mensal` → Fechamento → Fech. contábil → Apuração.
2. **Contrato → faturamento → renovação → concessão:** Contrato novo/serviços → `fat_itens` → Cálculo → Assiduidade/Análise → Renovação (`abrir_ciclos_renovacao`) → Concessão aprovada → `fat_aplicar_concessao`.
3. **Churn:** Pipeline (`confirmar_churn`) → `vw_churn_risco` → Descontos e Renovações (perda/ganho).

## Mecanismos de navegação
- Painel do cliente: `?cliente=CNPJ` (`useClienteDrawer`, montado no `AppShell`, vale em qualquer rota).
- Painel da renovação: `?renovacao=CONTRATO|COMPETENCIA`. Ficha do contrato: `/contratos?abrir=NUMERO`.
- Abas: `?aba=` (Renovações, Perdas, Fechamento, Descontos). Cálculo: `?contrato=`, `?competencia=AAAA-MM-01`, `?busca=`.
- **Montar URLs só por `src/lib/rotas.ts`.** Ao limpar/alterar parâmetros, preservar os demais (copiar `URLSearchParams`).

## Fontes únicas de verdade (migration 0138)

- Boas: `vw_perdas` (perdas), `fn_pdd_titulos` (PDD em aberto/parcial; perda reconhecida sai), `vw_titulos`, `vw_cfg` (parâmetros).
- **Totais exibidos vêm do banco, nunca somados no front:** `vw_pipeline_totais` (Pipeline), `vw_cartorio_totais`, `vw_perdas_totais`, `vw_score_totais` (hooks em `src/data/totais.ts`).
- **"Em cobrança" (Pipeline) ≠ "Inadimplência total" (Dashboard):** a diferença é a recuperação judicial, que sai da cobrança mas continua vencida. `valor_cobranca + valor_recuperacao_judicial = valor_total = KPI` (testado).
- **Score — decisão:** o Pipeline mostra a faixa **ao vivo** (`vw_score_calc`); Score e Dashboard mostram o valor **gravado** (`score_atual`, atualizado na importação, no cron e no fechamento). Registrar cartório muda o ao vivo na hora e o gravado só no próximo `recalcular_score`. O selo do Pipeline avisa isso na dica. Testado.
- **Perda** vem de `perdas` + `cartorio.perda` + conta "Perdas" do Omie (`vw_perdas`, sem duplicar); o Fechamento contábil (`fn_fc_perdas`) fecha com ela (testado).
- **Desconto em vigor:** painel de Concessões = Dashboard (`fn_descontos_mensal`), testado. O desconto nos itens (`fat_itens.desconto_pct`) só muda por `fat_aplicar_concessao`.
- **Assessoria × Cartório × Notas fiscais — uma marca só:** `cartorio.enviado_assessoria`. O botão "Enviar à assessoria" (Notas fiscais) chama `enviar_assessoria` (só notas **protestadas**, com saldo, fora de recuperação judicial) e a marca aparece igual no Cartório, no Pipeline e na aba Assessoria, sem digitar em duas telas. As duas abas têm link uma para a outra (`rotaCartorio` / `rotaNotasFiscais`) e se atualizam juntas (`invalidarCobranca`). Testado.
- **Título sem nota fiscal (ex.: multa):** o cartório é registrado por `nota_fiscal`; sem NF, usa-se `titulos.chave_cartorio` = `DOC-<cnpj>-<documento>` (exposta como `nota_fiscal` na `vw_titulos`; a tabela `titulos` continua com a NF verdadeira). Na tela mostre `rotuloNota()` ("Doc 137"), nunca a chave. Efeito: a fila "Encaminhar perdas" da PDD também lista títulos sem NF que já cruzaram o marco.
- **Cache (TanStack Query):** use os helpers de `src/data/invalidar.ts` por domínio.
- Pendente: renovação ainda tem 4 fontes (`vw_renovacoes`, `fn_renovacao_resumo`, `fn_renovacao_metricas`, `vw_renovacao_perda_ganho`) sem teste de reconciliação.

## Navegação: o que ainda não tem link
Medições (as linhas são por empresa, sem CNPJ nem contrato) e o atalho direto Pipeline de cobrança ↔ Renovações (hoje só pela Ficha do contrato). O resto da matriz origem → destino está ligado.
