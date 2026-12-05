import type { Secao } from '../tipos'

export const SECOES_ANALISE: Secao[] = [
  // ───────────────────────────── Perdas e PDD ─────────────────────────────
  {
    slug: 'perdas-pdd',
    titulo: 'Perdas e PDD',
    rota: '/perdas',
    grupo: 'Cobrança',
    quem: 'Todos os perfis (administrador, analista financeiro, CX e gestão/diretoria) consultam. Só o administrador e o analista financeiro lançam perdas, fazem lançamentos manuais e excluem lançamentos.',
    paraQueServe: 'Mostra a provisão para devedores duvidosos (PDD): o que entra quando o título completa 180 dias de vencido, o que sai por pagamento ou perda reconhecida e o saldo contábil de cada mês. Também lista as perdas reconhecidas e permite encaminhar títulos para perda.',
    antesDeComecar: [
      'O Contas a Receber do Omie precisa estar importado (menu Importações), com a data do último recebimento. Sem ele, a PDD não é calculada.',
      'O saldo de partida da PDD fica em Configurações, Parâmetros, PDD (só o administrador acessa). O cálculo começa no mês seguinte a esse saldo.',
    ],
    tarefas: [
      {
        titulo: 'Entender o saldo da PDD do mês',
        passos: [
          'No menu, clique em "Cobrança" e depois em "Perdas e PDD".',
          'Fique na aba "PDD".',
          'Leia os quatro cartões do alto: "PDD contabilizada" (saldo do mês), "Carteira com 180+ dias" (o que a carteira vencida pede de provisão), "Provisão do mês" e "Entram em 30 dias".',
          'Veja no gráfico "Nova provisão × baixas e saldo": as barras são o valor do mês e a linha é o saldo acumulado.',
          'Confira o detalhe mês a mês na tabela "Movimento mensal".',
        ],
        resultado: 'Você sabe quanto foi provisionado, quanto foi abatido e qual é o saldo da PDD em cada mês.',
        atencao: 'No cartão "Carteira com 180+ dias", o texto abaixo do valor diz se a PDD está acima ou abaixo da carteira vencida. Resultado negativo na tabela significa reversão da provisão. Recebimento parcial aparece na coluna "Recebido parcial" e nunca conta como pago.',
      },
      {
        titulo: 'Ver os títulos que entram na PDD em um mês',
        passos: [
          'Na aba "PDD", vá até o quadro "Títulos que entram na PDD no mês".',
          'No campo "Mês de entrada", escolha o mês. Meses futuros aparecem com "(futuro)" e mostram o que está por entrar.',
          'Outra forma: clique na linha do mês dentro de "Movimento mensal".',
          'Clique no nome do cliente para abrir o painel dele e ver a cobrança.',
          'Para levar a lista para o Excel, clique em "Exportar".',
        ],
        resultado: 'A lista mostra cliente, NF, vencimento, data em que completa 180 dias, valor provisionado e situação (Em aberto, Recebido parcialmente, Pago ou Perda reconhecida). As etiquetas "RJ" e "Cartório" avisam de recuperação judicial e de nota no cartório.',
      },
      {
        titulo: 'Encaminhar títulos da PDD para perda',
        passos: [
          'Abra a aba "Encaminhar perdas". Ela lista os títulos que já entraram na PDD e ainda não foram lançados como perda.',
          'Se precisar, filtre por "Cliente, NF ou contrato", pelo campo "Prazo de vencido" (200+, 250+ ou 300+ dias) ou marque "Sem recuperação judicial".',
          'Clique no nome do cliente para ver a cobrança antes de decidir.',
          'Marque as notas que serão perda. A caixa do cabeçalho, "Selecionar todos do filtro", marca tudo o que está filtrado.',
          'No campo "Mês da baixa", escolha o mês em que a perda será reconhecida.',
          'Clique em "Lançar como perda".',
          'Na janela "Lançar como perda", confira a quantidade, o valor e o mês e clique em "Lançar N nota(s)".',
        ],
        resultado: 'Aparece o aviso com quantas notas foram lançadas como perda, o mês e o valor. A PDD do mês escolhido é abatida.',
        atencao: 'Cada nota vira um lançamento manual. Se lançar por engano, exclua na aba "Lançamentos manuais". Se alguma nota não puder ser lançada, o aviso mostra o motivo. Só administrador e analista financeiro veem as caixas de seleção e o botão.',
      },
      {
        titulo: 'Consultar e filtrar as perdas reconhecidas',
        passos: [
          'Abra a aba "Perdas reconhecidas".',
          'Use a busca "Cliente, NF ou contrato" e os filtros "Mês da baixa", "Fonte" e "Cartório".',
          'Clique no cartão "Sem mês de baixa" para ver só as notas sem mês informado, ou no cartão "No cartório" para ver só as notas com registro de cartório. Clique de novo para tirar o filtro.',
          'Clique no nome do cliente para abrir o painel dele.',
          'Para baixar a lista filtrada, clique em "Exportar".',
        ],
        resultado: 'A lista mostra cliente, NF, vencimento, valor, mês da baixa, fonte e situação no cartório (Enviado, Protestado ou Sustado). O total filtrado aparece ao lado da contagem.',
        atencao: 'A coluna "Fonte" diz de onde veio a perda: "Planilha de perdas", "Cartório", "Omie (conta Perdas)" ou "Lançamento manual". Notas sem mês de baixa aparecem com a etiqueta "sem mês" e não entram no gráfico por mês.',
      },
      {
        titulo: 'Registrar um lançamento manual',
        passos: [
          'No alto da tela, clique em "Novo lançamento".',
          'Na janela "Novo lançamento manual", escolha em "O que lançar": "Perda reconhecida", "PDD: nova provisão", "PDD: baixa por pagamento" ou "PDD: ajuste (+/−)". O texto de ajuda abaixo do campo explica cada um.',
          'Em "Competência (mês)", escolha o mês. A PDD só aceita meses a partir do mês seguinte ao saldo de partida.',
          'Preencha "Valor (R$)". No ajuste, o valor pode ser negativo para reduzir o saldo.',
          'Se for perda, preencha se quiser "Nota fiscal (opcional)" e "Cliente (opcional)".',
          'Escreva a "Descrição" (obrigatória, mínimo de 3 letras). Ela fica na trilha de auditoria.',
          'Clique em "Registrar".',
        ],
        resultado: 'Aparece "Lançamento registrado" e o valor é somado ao que o sistema calcula naquele mês.',
        atencao: 'O botão "Registrar" só habilita quando mês, valor e descrição estão válidos. Não existe edição: para corrigir, exclua e lance de novo.',
      },
      {
        titulo: 'Excluir um lançamento manual',
        passos: [
          'Abra a aba "Lançamentos manuais".',
          'Se quiser, filtre pelo campo "Tipo".',
          'Na linha do lançamento, clique no ícone da lixeira ("Excluir lançamento").',
          'Na janela "Excluir lançamento?", confira o tipo, o valor e o mês.',
          'Clique em "Excluir" (ou em "Voltar" para desistir).',
        ],
        resultado: 'Aparece "Lançamento excluído (fica na auditoria)". O saldo da PDD e as perdas do mês voltam ao valor calculado sem esse lançamento.',
      },
    ],
    dicas: [
      'Cada aba tem o seu endereço (a tela lembra a aba escolhida), então dá para salvar o link da aba que você mais usa.',
      'Os botões "Exportar" levam para o Excel só o que está filtrado na tela.',
    ],
    cuidados: [
      'Toda perda lançada esteve antes na PDD: por isso o caminho normal para perdas em massa é a aba "Encaminhar perdas".',
      'As perdas baixadas no Omie na conta corrente "Inadimplência - Perdas" entram pela importação do Contas a Receber e aparecem com a fonte "Omie (conta Perdas)".',
      'Confira os primeiros meses da PDD com a planilha antes de adotar o cálculo: ele depende do Contas a Receber completo.',
      'Alterações feitas aqui não mexem no Omie.',
    ],
    glossario: [
      ['PDD', 'Provisão para devedores duvidosos: valor reservado na contabilidade para títulos vencidos há 180 dias ou mais.'],
      ['Baixa', 'Retirada do título da provisão, por pagamento ou por perda reconhecida.'],
      ['Mês da baixa', 'Mês da baixa contábil da perda.'],
      ['RJ', 'Cliente em recuperação judicial.'],
    ],
  },

  // ───────────────────────────── Score preditivo ─────────────────────────────
  {
    slug: 'score',
    titulo: 'Score preditivo',
    rota: '/score',
    grupo: 'Cobrança',
    quem: 'Todos os perfis veem. A tela é só de consulta; quem recalcula o score é o administrador ou o analista financeiro, pela tela Importações.',
    paraQueServe: 'Mostra, para cada cliente com contrato ativo, a probabilidade de a próxima fatura atrasar mais de 5 dias. Ajuda a priorizar a cobrança preventiva dos clientes de maior risco.',
    antesDeComecar: [
      'O Contas a Receber precisa ter sido importado. O score é recalculado a cada importação dele.',
    ],
    tarefas: [
      {
        titulo: 'Entender o score de um cliente',
        passos: [
          'No menu, clique em "Cobrança" e depois em "Score preditivo".',
          'Procure o cliente na busca "Cliente ou CNPJ".',
          'Leia a coluna "Score": a porcentagem é a chance de atraso, e a barra colorida mostra a faixa.',
          'Leia a coluna "Faixa": Alto, Médio ou Baixo.',
          'Para entender o porquê, veja "Pagas / em atraso", "Taxa de atraso", "Média de atraso", "Vencido hoje" e a coluna "Motivo". Clique na linha do cliente: a ficha abre com a seção "Score preditivo e histórico de pagamento", que traz tudo isso junto (score e faixa, média de atraso, faturas pagas, taxa de atraso, títulos vencidos, valor médio em aberto, MRR, carteira e o motivo do score).',
        ],
        resultado: 'Você sabe o risco do cliente e o que pesou na nota dele.',
        atencao: 'Quanto maior a porcentagem, maior o risco. A data do último recálculo aparece no subtítulo da tela.',
      },
      {
        titulo: 'Ler o resumo e a distribuição',
        passos: [
          'Veja os cartões "Risco alto", "Risco médio" e "Risco baixo": mostram quantos clientes há em cada faixa, o valor vencido e o MRR (receita mensal) do risco alto.',
          'Em "Clientes pontuados", leia os cortes usados: abaixo do corte baixo é risco baixo; a partir do corte alto é risco alto.',
          'No gráfico "Distribuição do score", veja quantos clientes caem em cada intervalo de 5 pontos percentuais.',
          'No quadro "Como o score é calculado", leia o resumo das regras.',
        ],
        resultado: 'Você enxerga como a carteira se divide entre as faixas de risco.',
      },
      {
        titulo: 'Filtrar a lista por risco, carteira ou vencidos',
        passos: [
          'Clique em um cartão de risco (por exemplo "Risco alto") para filtrar por aquela faixa. Clique de novo para tirar.',
          'Ou use os campos "Faixa" e "Carteira" (Diamond, Gold, Silver ou Bronze).',
          'Marque "Só com título vencido" para ver apenas quem tem algo vencido hoje.',
          'Combine a busca por nome ou CNPJ com os filtros, se quiser.',
        ],
        resultado: 'O contador "N de M clientes" mostra quantos restaram.',
        atencao: 'A tabela mostra no máximo 400 clientes. Quando passar disso, aparece o aviso "mostrando 400": refine os filtros ou exporte.',
      },
      {
        titulo: 'Abrir o painel do cliente',
        passos: [
          'Na tabela, clique em qualquer ponto da linha do cliente.',
          'Consulte no painel que abre a situação do cliente e a cobrança.',
        ],
        resultado: 'O painel do cliente abre ao lado da lista, sem sair da tela.',
      },
      {
        titulo: 'Exportar a lista para o Excel',
        passos: [
          'Aplique os filtros desejados.',
          'No alto da tela, clique em "Exportar".',
        ],
        resultado: 'O Excel traz o que está filtrado, com cliente, CNPJ, carteira, MRR, score, faixa, faturas pagas e em atraso, taxa de atraso, títulos vencidos, valor vencido e motivo.',
      },
      {
        titulo: 'Recalcular o score na hora',
        passos: [
          'No menu, clique em "Gestão" e depois em "Importações".',
          'No quadro "Histórico de importações", clique em "Recalcular score".',
          'Aguarde a mensagem "Score recalculado para N clientes".',
        ],
        resultado: 'A tela Score passa a mostrar os valores atualizados.',
        atencao: 'Só o administrador e o analista financeiro veem este botão.',
      },
    ],
    dicas: [
      'Use o cartão "Risco alto" junto com "Só com título vencido" para montar a lista de clientes a acionar primeiro.',
    ],
    cuidados: [
      'O score é uma estimativa estatística feita com o histórico de pagamento. Ele não substitui o contato com o cliente.',
      'Atraso atual acima de 60 dias força a faixa Alto. Fatura paga com até 5 dias de atraso não conta como atraso. Recebimento parcial não conta como pago.',
      'Os cortes de risco e os pesos do cálculo ficam em Configurações, Parâmetros (só o administrador altera).',
    ],
    glossario: [
      ['Faixa', 'Alto, Médio ou Baixo: grupo de risco definido pelos cortes de porcentagem.'],
      ['Taxa de atraso', 'Proporção das faturas do cliente que atrasaram.'],
      ['Média de atraso', 'Média de dias de atraso das faturas do cliente que atrasaram: as pagas depois do vencimento (data do último recebimento menos o vencimento) e as que seguem vencidas em aberto (dias vencidos hoje). Fatura paga em dia não entra na média. Mostra também quantas faturas entraram e o maior atraso.'],
      ['MRR', 'Receita mensal recorrente do cliente.'],
      ['Vencido hoje', 'Valor dos títulos do cliente vencidos e ainda não pagos hoje.'],
    ],
  },

  // ───────────────────────────── Performance de novos ─────────────────────────────
  {
    slug: 'performance-novos',
    titulo: 'Performance de novos',
    rota: '/performance',
    grupo: 'Cobrança',
    quem: 'Todos os perfis veem. Administrador, analista financeiro e CX preenchem o radar do analista e importam os tickets de retenção. Gestão/diretoria só consulta.',
    paraQueServe: 'Acompanha os clientes que entraram nos últimos meses e ainda não performaram no financeiro. Serve para antecipar ações com o CX, manter o cliente e garantir pagamentos em dia.',
    antesDeComecar: [
      'Contas a Receber e Contratos importados (menu Importações): é deles que vêm atrasos e valores em aberto.',
      'A saúde do cliente (HS) vem do Opslog e o risco financeiro do CENPROT ou da pesquisa de crédito do Omie. Os dois são digitados à mão nesta tela.',
    ],
    tarefas: [
      {
        titulo: 'Escolher o período de análise',
        passos: [
          'No menu, clique em "Cobrança" e depois em "Performance de novos".',
          'Em "Duração do período", escolha "3 meses" ou "6 meses".',
          'Use as setas "Começar um mês antes" e "Começar um mês depois" para mudar o mês inicial, que aparece em "a partir de ...".',
          'Para voltar ao padrão, clique em "Últimos N meses fechados" (aparece quando você mudou o mês).',
          'Leia a frase abaixo dos filtros: ela diz de que mês a que mês os clientes entraram e quantos atrasos tornam um cliente crítico.',
        ],
        resultado: 'Os cartões e a tabela passam a mostrar os clientes cujo primeiro contrato começou naquele período.',
        atencao: 'Crítico é o cliente com 2 ou mais atrasos acima de 5 dias (nas análises de 6 meses, 3). Se não houver cliente novo no período, a tela pede para escolher outro mês inicial.',
      },
      {
        titulo: 'Filtrar a lista de clientes',
        passos: [
          'Em "Mostrar", escolha "Com atraso ou cancelados", "Críticos" ou "Todos os novos".',
          'Outra forma: clique nos cartões "Com atraso" ou "Críticos".',
          'Use "Buscar cliente ou CNPJ" para achar um cliente específico.',
          'Clique no nome do cliente para abrir o painel dele.',
        ],
        resultado: 'A contagem "N de M clientes" mostra quantos aparecem.',
        atencao: 'Se aparecer o aviso laranja "cliente(s) crítico(s) ou com risco de churn alto ainda sem a ação praticada", ainda há clientes sem a ação marcada na coluna "Ação praticada?".',
      },
      {
        titulo: 'Preencher o radar do analista de um cliente',
        passos: [
          'Na linha do cliente, escolha o "Ciclo de vida": "Implantação" ou "Sucesso do Cliente".',
          'Digite o "Health score (%)" na coluna "HS", de 0 a 100, e saia do campo.',
          'Escolha o "Risco financeiro": Baixo, Médio ou Alto. Para consultar protestos, clique no ícone de link ao lado do título da coluna (abre o CENPROT).',
          'Escreva ou escolha o "Motivo da inadimplência". O campo oferece uma lista de motivos, mas aceita texto livre.',
          'Na coluna "Responsável", escolha "financeiro", "CX" ou "financeiro + CX". A opção vazia mostra a sugestão do sistema.',
          'Escreva a "Ação recomendada". O texto cinza no campo é a sugestão do sistema.',
          'Quando a ação for feita, marque a caixa "Ação praticada".',
        ],
        resultado: 'Cada campo é salvo sozinho: as listas e a caixa na hora, os campos de texto quando você sai deles. A coluna "Risco de churn" é preenchida pelo sistema, e a data da última atualização aparece sob a caixa da ação.',
        atencao: 'Não há botão "Salvar". O "Risco de churn" só aparece depois que você informar o risco financeiro e o HS. Quem é gestão/diretoria vê os campos bloqueados.',
      },
      {
        titulo: 'Entender o risco de churn e o aviso "Alinhar com o CX antes"',
        passos: [
          'Informe o risco financeiro e o HS do cliente.',
          'Leia a coluna "Risco de churn": risco financeiro Baixo ou Médio com HS acima de 50% dá Baixo; se não, Médio; risco financeiro Alto com HS abaixo de 50% dá Alto.',
          'Se aparecer a etiqueta "Alinhar com o CX antes" sob o nome, converse com o CX antes de acionar o cliente.',
        ],
        resultado: 'Você sabe se o cliente corre risco de sair e quem deve falar com ele.',
        atencao: 'HS abaixo de 50% é risco sintético de churn: o Financeiro não aciona o cliente sem alinhar antes com o CX.',
      },
      {
        titulo: 'Importar os tickets de retenção do HubSpot',
        passos: [
          'No alto da tela, clique em "Importar tickets de retenção".',
          'Escolha o relatório de tickets exportado do HubSpot (pipeline de Retenção), em .xlsx, .xls ou .csv.',
          'Aguarde o aviso "N ticket(s) importados".',
        ],
        resultado: 'O número de tickets aparece entre parênteses no botão e eles seguem na exportação da análise.',
        atencao: 'Cada importação substitui a anterior. O arquivo precisa ter as colunas "Ticket ID" e "Nome do ticket"; se não tiver, a tela avisa o que faltou. Esse botão só aparece para administrador, analista financeiro e CX.',
      },
      {
        titulo: 'Exportar a análise completa para o Excel',
        passos: [
          'Escolha o período desejado.',
          'Clique em "Exportar análise (Excel)".',
          'Aguarde o arquivo baixar.',
        ],
        resultado: 'O Excel traz o dashboard, os clientes com atraso, o cohort, a situação financeira, a base do Contas a Receber, os cancelados e suspensos e os tickets de retenção.',
        atencao: 'O botão fica desabilitado enquanto não houver clientes no período.',
      },
    ],
    dicas: [
      'Os cartões "Novos clientes", "Cancelados / suspensos", "Valor em aberto", "Saúde do cliente" e "Risco de churn" resumem o período de uma olhada.',
      'Células laranja na coluna "Qtd. atrasos" indicam cliente que já chegou ao número de atrasos crítico.',
    ],
    cuidados: [
      'Cliente cancelado com menos de 12 meses de contrato aparece como "Cancelado < 12m".',
      'A pesquisa de crédito no Omie tem custo por consulta (a tela cita R$ 10,90): valide com a gestão antes de usar.',
      'As colunas de "Gerado pelo sistema" não podem ser editadas. Só as do "Analista" e as de "Saídas" são preenchidas por você.',
    ],
    glossario: [
      ['Cohort', 'Grupo de clientes que entraram no mesmo mês.'],
      ['HS (Health score)', 'Nota de saúde do cliente, em porcentagem, vinda do Opslog.'],
      ['Churn', 'Saída do cliente (cancelamento).'],
      ['Crítico', 'Cliente com o número mínimo de atrasos acima de 5 dias definido para o período.'],
    ],
  },

  // ───────────────────────────── Integridade dos vínculos ─────────────────────────────
  {
    slug: 'integridade',
    titulo: 'Integridade dos vínculos',
    rota: '/integridade',
    grupo: 'Gestão',
    quem: 'Todos os perfis veem. A tela é só de leitura: ninguém altera nada aqui.',
    paraQueServe: 'Confere a ligação entre cliente (CNPJ), contrato, serviço, unidade e empresa do Opslog e aponta o que está solto. Também mostra se o banco do sistema está atualizado e quanto tempo o cálculo de faturamento está levando.',
    tarefas: [
      {
        titulo: 'Conferir se o banco está atualizado',
        passos: [
          'No menu, clique em "Gestão" e depois em "Integridade dos vínculos".',
          'Olhe o quadro "Versão do banco".',
          'Veja se aparece a etiqueta "em dia" ou "faltam atualizações do banco".',
        ],
        resultado: 'A frase mostra a versão do banco e a versão que o site espera.',
        atencao: 'Se aparecer "faltam atualizações do banco", avise quem cuida do sistema: o banco ainda não recebeu as últimas atualizações que este site espera.',
      },
      {
        titulo: 'Acompanhar o tempo do cálculo de faturamento',
        passos: [
          'Olhe o quadro "Tempo do cálculo de faturamento".',
          'Leia os últimos cálculos: tempo, competência, número de linhas e data.',
          'Repare nas etiquetas "perto do limite" (a partir de 5 segundos).',
        ],
        resultado: 'Você vê se o cálculo está ficando lento.',
        atencao: 'O Supabase corta consultas acima de cerca de 8 segundos. Se os cálculos ficarem perto disso, avise quem cuida do sistema.',
      },
      {
        titulo: 'Ver o que cada conferência encontrou',
        passos: [
          'No quadro "Conferências", leia o subtítulo: ele diz quantas conferências estão com erro ou alerta.',
          'Procure as linhas com a etiqueta "Erro" ou "Alerta". Linhas com "ok" não têm problema.',
          'Clique na linha para abri-la. A tabela mostra exemplos do que está solto.',
          'Clique de novo para fechar.',
        ],
        resultado: 'Cada linha informa a quantidade de casos. A tabela mostra até os primeiros exemplos e avisa "Mostrando X de Y".',
        atencao: 'Linhas com zero casos não abrem. As conferências estão ordenadas por gravidade: erros, alertas e informativos.',
      },
      {
        titulo: 'Conferir a qualidade do cadastro antes de calcular',
        passos: [
          'Na tela Integridade, olhe as conferências com "Erro": kit sem valor ou quantidade, serviço sem preço para o modo, serviço sem código (SRV) e vigência final antes da inicial.',
          'Depois olhe os "Alertas": contrato ativo sem vigência, contrato anual sem meses ou valor da anuidade, kit ainda cadastrado por unidade e contrato com serviços sem o tipo no Omie.',
          'Abra a conferência, clique no número do contrato e corrija o cadastro na ficha do contrato.',
          'Depois de importar o cadastro de serviços, o registro da importação já avisa "Atenção — qualidade do cadastro" com as quantidades; use a Integridade para ver quais são.',
        ],
        resultado: 'O cadastro fica completo antes do cálculo, e o valor do contrato não sai errado por falta de preço, quantidade ou vigência.',
        atencao: 'Kit sem valor ou quantidade não cobra nada e não pode ser convertido para kit do contrato. Contrato anual sem valor da anuidade volta a ser calculado pela soma dos serviços.',
      },
      {
        titulo: 'Ir do exemplo para o cliente ou o contrato',
        passos: [
          'Abra uma conferência com casos.',
          'Na tabela de exemplos, clique no CNPJ para abrir o painel do cliente.',
          'Ou clique no número do contrato para abrir a ficha do contrato.',
          'Corrija o problema na tela própria (contrato, unidades ou cadastro) e volte à Integridade para ver se a quantidade caiu.',
        ],
        resultado: 'Você chega direto ao registro que precisa de correção.',
        atencao: 'A correção em si não é feita nesta tela.',
      },
    ],
    dicas: [
      'Rode esta tela depois de importar contratos ou o consolidado do Opslog e antes de fechar o faturamento.',
    ],
    cuidados: [
      'As regras que o sistema considera corretas: o código do Omie é o número do contrato; a empresa do Opslog pertence a um cliente só e pode ter vários contratos; a unidade pode ter mais de um contrato.',
      '"Erro" pede correção. "Alerta" pede conferência. "Informativo" mostra situações possíveis, que nem sempre são problema.',
    ],
    glossario: [
      ['Erro', 'Vínculo que contradiz as regras (por exemplo, uma empresa do Opslog ligada a mais de um CNPJ).'],
      ['Alerta', 'Vínculo que provavelmente está faltando ou divergente (por exemplo, unidade com placas e sem contrato, ou contrato ativo sem serviço).'],
      ['Informativo', 'Situação para conhecer; não indica necessariamente um erro.'],
      ['Empresa / unidade', 'Cadastros do Opslog: a empresa é o cliente no Opslog e a unidade é uma subdivisão dela.'],
    ],
  },

  // ───────────────────────────── Importações ─────────────────────────────
  {
    slug: 'importacoes',
    titulo: 'Importações',
    rota: '/importacoes',
    grupo: 'Gestão',
    quem: 'Só o administrador e o analista financeiro enxergam a tela e importam. Os demais perfis não têm acesso.',
    paraQueServe: 'Carrega no ProFin as planilhas exportadas do Omie (Contratos e Serviços e Contas a Receber), enquanto a sincronização automática com o Omie não está ativa. Mostra o histórico de cada importação e permite recalcular o score.',
    antesDeComecar: [
      'Tenha as duas planilhas exportadas do Omie, em .xlsx ou .xls.',
      'Ordem recomendada: primeiro "Contratos e Serviços", depois "Contas a Receber".',
    ],
    tarefas: [
      {
        titulo: 'Importar "Contratos e Serviços" do Omie',
        passos: [
          'No Omie, vá em Serviços e NFS-e, Contratos e Serviços, clique em "Exibir todos" e exporte para Excel.',
          'No ProFin, clique em "Gestão" e depois em "Importações".',
          'No quadro "Contratos e Serviços", arraste o arquivo para a área tracejada ou clique em "Escolher arquivo".',
          'Aguarde a leitura. Confira as etiquetas ("N registros válidos", "N clientes", "linhas ignoradas") e o quadro de mudanças de situação.',
          'Se quiser, abra "Colunas identificadas" para ver quais colunas da planilha foram reconhecidas.',
          'Clique em "Importar N registros" e aguarde a barra de progresso chegar ao fim.',
        ],
        resultado: 'Uma faixa verde diz quantos registros foram importados, em quanto tempo e quantos contratos mudaram de situação ou são novos.',
        atencao: 'A situação do contrato passa a ser a do arquivo do Omie. Contratos ativos ou suspensos do ProFin que não vieram no arquivo ficam como estavam. Esta importação cadastra os clientes com razão social, por isso vem primeiro. O mesmo contrato duplicado no arquivo é ignorado.',
      },
      {
        titulo: 'Importar o "Contas a Receber" do Omie',
        passos: [
          'No Omie, vá em Finanças, Contas a Receber e exporte para Excel. O relatório deve cobrir todos os títulos em aberto do período.',
          'No ProFin, abra "Gestão" e depois "Importações".',
          'No quadro "Contas a Receber", arraste o arquivo ou clique em "Escolher arquivo".',
          'Confira as etiquetas. Se aparecer "N baixados como perda", são títulos da conta corrente "Inadimplência - Perdas": eles vão para Perdas e PDD.',
          'Confira a pré-visualização com as primeiras linhas (NF, CNPJ, Situação, Vencimento, A receber).',
          'Clique em "Importar N registros".',
        ],
        resultado: 'Uma faixa verde traz o total importado. Os títulos passam a alimentar Pipeline, Faturamento, Renovações, Perdas e PDD e o Score.',
        atencao: 'O sistema compara o arquivo com os títulos em aberto que já tinha: título em aberto que não veio no arquivo é marcado como "Excluído no Omie" e sai da cobrança. Só vale para títulos com vencimento dentro do período que o arquivo cobre. Se mais de 15% dos títulos em aberto do período sumirem, nada é alterado e a tela avisa "Nada foi alterado": confira o filtro do relatório do Omie e importe de novo. Se o título voltar em uma importação futura, a situação do Omie volta a valer. A importação também confirma a assiduidade de faturamento do mês atual e dos dois anteriores e recalcula o score.',
      },
      {
        titulo: 'Entender os avisos e erros da leitura do arquivo',
        passos: [
          'Se a faixa vermelha aparecer, leia a mensagem. Exemplo: "Colunas obrigatórias não encontradas: ...".',
          'Se a mensagem disser que o arquivo parece ser de outro tipo, envie-o no quadro correspondente.',
          'Se aparecer "N linhas ignoradas", passe o mouse na etiqueta ou leia a linha "Ignoradas:" para ver o motivo (por exemplo, "CNPJ/CPF ausente ou inválido").',
          'Avisos em laranja pedem conferência, mas não impedem a importação.',
          'Corrija a planilha no Omie, se for o caso, e escolha o arquivo de novo.',
        ],
        resultado: 'O botão "Importar" só aparece quando o arquivo foi lido sem erro.',
        atencao: 'Se a importação falhar, a tela avisa que nada foi perdido. Tente de novo. Reenviar o mesmo arquivo apenas atualiza os registros, não duplica. Se houver avisos depois da importação, leia-os: o score pode ter ficado com o valor anterior.',
      },
      {
        titulo: 'Conferir o histórico de importações',
        passos: [
          'Role até o quadro "Histórico de importações".',
          'Veja em cada linha quando, a origem, o arquivo, os registros, a duração e o status.',
          'Passe o mouse sobre um status de erro para ver a mensagem.',
        ],
        resultado: 'Você confirma que a importação foi concluída e quem importou por último.',
      },
      {
        titulo: 'Recalcular o score',
        passos: [
          'No quadro "Histórico de importações", clique em "Recalcular score".',
          'Aguarde a mensagem "Score recalculado para N clientes".',
        ],
        resultado: 'A tela "Score preditivo" passa a mostrar os valores atualizados.',
      },
      {
        titulo: 'Saber onde importar os outros arquivos',
        passos: [
          'Relatório de títulos da assessoria: tela "Assessoria", botão "Importar relatório".',
          'Consolidado do Opslog e planilha de controle (aba BASE): tela "Cálculo de faturamento", botão "Importar".',
          'Relatório de placas do Opslog: tela "Medições de placas", botão "Importar relatório de placas".',
          'Contratos anuais: tela "Contratos anuais", botão "Importar planilha".',
          'Faturamento por serviço: tela "Renovações de contrato", aba "Valores por serviço", botão "Importar relatório".',
          'Tickets de retenção do HubSpot: tela "Performance de novos", botão "Importar tickets de retenção".',
        ],
        resultado: 'Você sabe em qual tela cada arquivo é carregado.',
        atencao: 'Cada uma dessas telas tem as próprias regras. Consulte o capítulo da respectiva tela no manual.',
      },
    ],
    dicas: [
      'Depois de importar, confira em Pipeline, Faturamento, Renovações e Integridade (os atalhos estão no subtítulo da tela).',
      'Importar de novo o mesmo arquivo é seguro: a importação atualiza os registros, sem duplicar.',
    ],
    cuidados: [
      'Os arquivos do Omie trazem duas linhas de título antes do cabeçalho. Não apague nem altere essas linhas.',
      'Importe um relatório de Contas a Receber que cubra todos os títulos em aberto. Um relatório com filtro estreito demais faz o sistema achar que os outros títulos foram excluídos do Omie.',
      'No Contas a Receber, linhas sem situação, sem CNPJ/CPF ou sem vencimento são ignoradas. Em Contratos e Serviços, são ignoradas as linhas sem número do contrato, sem CNPJ/CPF ou com situação desconhecida.',
    ],
    glossario: [
      ['Contratos e Serviços', 'Relatório do Omie com os contratos, sua situação, vigência e valor.'],
      ['Contas a Receber', 'Relatório do Omie com os títulos emitidos, pagos e em aberto.'],
      ['Excluído no Omie', 'Marca de um título em aberto que sumiu do relatório novo; ele deixa de ser cobrado.'],
      ['Perda (conta Inadimplência - Perdas)', 'Título que o Omie baixou como perda; é contabilizado em Perdas e PDD.'],
    ],
  },
]
