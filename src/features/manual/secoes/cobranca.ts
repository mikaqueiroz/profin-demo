import type { Secao } from '../tipos'

export const SECOES_COBRANCA: Secao[] = [
  // ───────────────────────────── Dashboard ─────────────────────────────
  {
    slug: 'dashboard',
    titulo: 'Dashboard',
    rota: '/',
    grupo: 'Início',
    quem: 'Todos os perfis (administrador, analista financeiro, CX e gestão/diretoria) veem o Dashboard. Ele é só de consulta: nada é alterado aqui. Para agir sobre um cliente, clique na linha dele e use o painel do cliente (registrar contato exige perfil administrador, analista financeiro ou CX).',
    paraQueServe: 'Mostra a posição de inadimplência do dia contra as metas, quem precisa de cobrança primeiro e análises do mês (previsão de fechamento, juros e multa, recebimento dia a dia, descontos e conferência do faturamento).',
    antesDeComecar: [
      'Os números vêm da última importação do Contas a Receber do Omie. A data da posição aparece no alto da tela, em "Posição em ...".',
    ],
    tarefas: [
      {
        titulo: 'Ler a posição de inadimplência e as metas',
        passos: [
          'No menu, clique em "Dashboard".',
          'Nos três cartões do topo ("Inadimplência do mês", "Inadimplência total" e "De 30 a 180 dias"), compare o valor com a "Meta" que aparece no canto do cartão.',
          'Veja a etiqueta de cada cartão: "Dentro da meta" (verde) ou "x% acima da meta" (vermelho).',
          'Mais abaixo, confira "Assiduidade de faturamento", "Renovação de contratos" e "Distribuição do score de risco".',
          'Para ver o detalhe de um indicador, clique em "Ver detalhe" (leva à tela de Faturamento ou de Renovações) ou em "Ver todos" no cartão do score.',
        ],
        resultado: 'Você sabe se a inadimplência está dentro ou fora da meta e quantos títulos e clientes estão em atraso.',
        atencao: 'As metas são definidas em Configurações (só o administrador altera). Aqui você apenas consulta.',
      },
      {
        titulo: 'Abrir um cliente pela lista "Prioridade de cobrança"',
        passos: [
          'Na tabela "Prioridade de cobrança", localize o cliente. A lista mostra 10 clientes: primeiro quem tem ação para hoje, depois por risco e por valor.',
          'Clique em qualquer lugar da linha do cliente.',
          'O painel do cliente abre pelo lado direito, com valores em atraso, notas, contatos e contratos.',
          'Para ver a lista completa, clique em "Abrir pipeline" no canto do cartão.',
        ],
        resultado: 'O painel lateral do cliente abre sem sair do Dashboard.',
        atencao: 'Clientes em recuperação judicial não aparecem nesta lista. O passo a passo do painel está no manual do Pipeline de cobrança.',
      },
      {
        titulo: 'Ver a previsão de fechamento do mês',
        passos: [
          'Role até "Análises do mês".',
          'Clique em "Previsão de fechamento" (ela só aparece quando existem meses fechados para servir de base; se não houver, a tela abre em "Juros e multa").',
          'Na tabela, leia "Hoje", "Projeção no fechamento", "Faixa provável" e "Meta" de cada indicador.',
          'Veja a coluna "Situação prevista": "Dentro da meta", "Dentro, com risco" ou "x% acima da meta".',
          'Para entender o cálculo, clique em "Como é calculado" e, depois de ler, em "Fechar".',
        ],
        resultado: 'Você vê onde cada meta deve fechar o mês e se há risco de estourar.',
        atencao: 'É uma projeção pelo comportamento dos últimos meses. Ela não conhece promessas, acordos nem renegociações.',
      },
      {
        titulo: 'Ver juros e multa recebidos em outro mês',
        passos: [
          'Em "Análises do mês", clique em "Juros e multa".',
          'Use a seta "Mês anterior" (e "Próximo mês") para trocar o mês exibido.',
          'Leia "Recebido no mês", "Devido pelo cálculo", "% cobrado" e "Não cobrado".',
          'Na tabela "Maiores no mês", procure clientes marcados com "abaixo": pagaram menos encargos do que o sistema calcularia.',
        ],
        resultado: 'Você compara o que entrou de juros e multa com o que o sistema cobraria dos títulos pagos em atraso.',
        atencao: '"Devido" é uma referência pelos parâmetros do sistema, não o valor negociado com o cliente.',
      },
      {
        titulo: 'Acompanhar o recebimento do mês, dia a dia',
        passos: [
          'Em "Análises do mês", clique em "Recebimento dia a dia".',
          'Leia os quadros "Recebido até hoje", "Projeção dos dias restantes", "Previsão de recebimento do mês" e "Vence no mês".',
          'Passe o mouse sobre as barras do gráfico para ver o valor de cada dia.',
          'Para ver os números em lista, clique em "Ver a tabela dia a dia" (e em "Esconder a tabela" para recolher).',
          'Para entender a conta, clique em "Cálculo".',
        ],
        resultado: 'Você vê o que já entrou e quanto deve entrar nos dias úteis que faltam.',
        atencao: 'A projeção só conta dias úteis e começa amanhã, porque o recebimento do próprio dia só aparece depois da integração bancária.',
      },
      {
        titulo: 'Conferir descontos e isenções do mês',
        passos: [
          'Em "Análises do mês", clique em "Descontos e isenções".',
          'Leia "Deixamos de ganhar em" (descontos e isenções aprovados em vigor no mês) e "Solicitados em" (pedidos novos do mês).',
          'No gráfico, compare os últimos 12 meses.',
          'Para registrar ou revisar pedidos, siga o link "Descontos e isenções" (aparece quando ainda não há nenhum registro).',
        ],
        resultado: 'Você vê quanto os descontos e isenções aprovados custam por mês.',
      },
      {
        titulo: 'Acompanhar o andamento da conferência do faturamento',
        passos: [
          'Em "Análises do mês", clique em "Conferência do faturamento".',
          'Veja a etiqueta de situação: "Não iniciada", "Em andamento" ou "Concluída".',
          'Leia a porcentagem do checklist e as barras "1 · Conferido" e "2 · Lançado".',
          'No bloco "Atenção", veja contratos com valor manual pendente ou ainda sem conferir/lançar.',
          'Clique em "Abrir a conferência" para ir à tela de cálculo do faturamento daquele mês.',
        ],
        resultado: 'Você sabe quantos contratos faltam conferir e lançar no mês.',
        atencao: 'Se aparecer "Sem cálculo para este mês", importe o consolidado e calcule antes, na tela de cálculo do faturamento.',
      },
    ],
    dicas: [
      'Os links do alto ("Contratos", "Faturamento do mês", "Cartório", "Assessoria", "Perdas e PDD") levam direto às telas mais usadas.',
      'Nos gráficos, passe o mouse sobre as barras e pontos para ver os valores exatos.',
      'A previsão de fechamento é o melhor lugar para saber, no meio do mês, se vai estourar a meta.',
    ],
    cuidados: [
      'O Dashboard não atualiza sozinho com o que acontece no Omie: ele reflete a última importação.',
      'Se uma análise do mês mostrar mensagem de erro, avise o administrador: pode faltar atualizar o banco de dados.',
    ],
    glossario: [
      ['Inadimplência do mês', 'Valor vencido neste mês corrente e ainda não pago.'],
      ['Inadimplência total', 'Todo o valor vencido e não pago, de qualquer mês.'],
      ['De 30 a 180 dias', 'Valor vencido há mais de 30 e até 180 dias: a faixa crítica de recuperação.'],
      ['Total atualizado em atraso', 'Valor em atraso somado a multa, juros e custas.'],
      ['Etapa da régua', 'Fase da cobrança em que o cliente está, definida pelos dias de atraso.'],
      ['Score de risco', 'Classificação do cliente em Alto, Médio ou Baixo risco de atraso.'],
    ],
  },

  // ───────────────────────────── Pipeline ─────────────────────────────
  {
    slug: 'pipeline',
    titulo: 'Pipeline de cobrança',
    rota: '/pipeline',
    grupo: 'Cobrança',
    quem: 'Todos os perfis veem. Administrador, analista financeiro e CX registram contatos, assumem casos e movem cartões. Gestão/diretoria só consulta. Confirmar churn é só do administrador e do analista financeiro.',
    paraQueServe: 'Quadro de cobrança em que cada cartão é um cliente com notas vencidas. Serve para decidir quem cobrar hoje, registrar o que foi combinado e acompanhar o risco de churn por inadimplência.',
    antesDeComecar: [
      'A etapa da régua de cada cliente avança sozinha conforme os dias de atraso. Você não precisa mudá-la manualmente.',
    ],
    tarefas: [
      {
        titulo: 'Escolher a visão do quadro, filtrar e exportar',
        imagens: [
          { passo: 1, arquivo: 'pipeline/quadro.jpg', legenda: 'Pipeline de cobrança: indicadores no topo, filtros e uma coluna para cada etapa da régua.' },
        ],
        passos: [
          'No menu, clique em "Pipeline de cobrança".',
          'Em "Visão do pipeline", escolha "Régua (dias de atraso)", "Andamento (trabalho)" ou "Risco de churn".',
          'Digite no campo "Buscar cliente, CNPJ ou nota fiscal" para localizar um cliente.',
          'Use as listas "Todo risco", "Toda carteira" e "Qualquer responsável" (opção "Meus casos" mostra só os seus).',
          'Clique em um cartão do topo ("Fila de hoje", "Promessas vencidas", "Sem contato", "Bloqueio previsto") para filtrar por ele. Clique de novo para tirar o filtro.',
          'Abra "Mais indicadores" para ver "Aguardando retorno", "Risco de churn" e "SLA de pagamento".',
          'Para recomeçar, clique em "Limpar filtros".',
          'Para levar a lista para uma planilha, clique em "Exportar Excel".',
        ],
        resultado: 'O quadro mostra só os clientes do filtro (o contador "x de y clientes" confirma) e o Excel sai com a mesma lista.',
        atencao: 'A exportação leva só o que está filtrado na tela. Clientes em recuperação judicial ficam fora do quadro e aparecem na lista "Recuperação judicial — cobrança bloqueada".',
      },
      {
        titulo: 'Abrir o painel do cliente e navegar pela fila',
        imagens: [
          { passo: 2, arquivo: 'pipeline/painel-cliente.jpg', legenda: 'Painel do cliente: valor em atraso, maior atraso, score de risco, ação sugerida e o bloco "Registrar contato".' },
        ],
        passos: [
          'Clique em um cartão do quadro.',
          'No painel lateral, leia "Valor em atraso", "Maior atraso" e "Score de risco", e a "Ação sugerida pela régua".',
          'Se o cliente não tem responsável e você é administrador, analista ou CX, clique em "Assumir" para tomar o caso.',
          'Navegue pelas abas "Notas fiscais", "Contatos", "Contratos" e "Histórico".',
          'Para trabalhar a lista em sequência, use "Próximo" e "Anterior" na faixa "Fila de trabalho". A fila segue exatamente o que está filtrado na tela.',
          'Para fechar, use o botão de fechar do painel.',
        ],
        resultado: 'Você vê tudo do cliente em um só lugar, sem sair do pipeline.',
        atencao: 'O botão "Cadastro da empresa" (ao lado do CNPJ) aparece só para administrador e analista financeiro.',
      },
      {
        titulo: 'Registrar um contato com o cliente',
        imagens: [
          { passo: 2, arquivo: 'pipeline/painel-cliente.jpg', legenda: 'O bloco "Registrar contato" abre no painel do cliente, com os canais, as notas conversadas, o resultado e o próximo contato.' },
        ],
        passos: [
          'Abra o cliente (clique no cartão).',
          'No bloco "Registrar contato" (em etapas numeradas), escolha o canal: "Ligação", "WhatsApp", "E-mail" ou "Reunião". Cada canal tem a sua cor e o seu ícone, e os resultados mudam conforme o canal (e-mail não tem "Caixa postal"; WhatsApp mostra "Respondeu" e "Não respondeu"; reunião mostra "Reunião realizada" e "Não compareceu").',
          'Em "Notas conversadas neste contato", deixe marcadas só as notas de que vocês falaram.',
          'Em "O que o cliente respondeu", clique no cartão do resultado (cada um tem ícone e cor própria: por exemplo "Atendeu / respondeu", "Não atendeu", "Caixa postal", "Sem resposta", "Promessa de pagamento", "Contesta o débito", "Recusou pagar", "Informou que já pagou").',
          'Em "Por que atrasou", clique no motivo (se não souber, deixe "Não informado").',
          'Em "O que fazer a seguir", confira o "Próximo contato": o sistema sugere uma data conforme o resultado; use os atalhos "Amanhã", "3 dias", "1 semana" ou "15 dias", ou escolha a data.',
          'Ainda em "O que fazer a seguir", em "Andamento do caso", deixe "Automático" ou escolha "Em contato", "Promessa de pagamento", "Em negociação" ou "Acordo firmado".',
          'Escreva em "Observações" com quem falou e o que ficou combinado.',
          'Clique no botão azul do fim (ele leva o nome do canal: "Registrar ligação", "Registrar WhatsApp", "Registrar e-mail" ou "Registrar reunião").',
        ],
        resultado: 'Aparece o aviso "Contato registrado" e o contato entra na aba "Contatos". Na data do próximo contato, o cliente volta para a "Fila de hoje".',
        atencao: 'Se nenhuma nota estiver marcada, o sistema pede para marcar ao menos uma. Quando todas as notas marcadas forem pagas, a cobrança termina. O bloco não aparece para clientes em recuperação judicial nem para o perfil gestão/diretoria.',
      },
      {
        titulo: 'Registrar uma promessa de pagamento',
        passos: [
          'No formulário "Registrar contato", escolha em "Resultado" a opção "Promessa de pagamento" (ou escolha "Promessa de pagamento" em "Andamento do caso").',
          'Em "Pagará até (prazo de pagamento)", informe a data prometida.',
          'Em "Valor da promessa", escolha "Valor original", "Valor atualizado" ou "Outro valor".',
          'Se escolheu "Outro valor", digite em "Valor prometido (R$)".',
          'Clique em "Registrar contato".',
        ],
        resultado: 'O cartão mostra a data da promessa e, na aba "Contatos", o sistema compara o prazo com o dia em que o pagamento entrou ("Pagou no prazo", "Pagou com atraso" ou "Prazo vencido sem pagamento").',
        atencao: 'Sem a data prometida o sistema não registra ("Informe a data prometida para o pagamento."). Se a promessa vencer sem pagamento, o cliente aparece em "Promessas vencidas".',
      },
      {
        titulo: 'Mover um cartão de andamento arrastando',
        passos: [
          'Em "Visão do pipeline", escolha "Andamento (trabalho)".',
          'Clique no cartão, segure e arraste até a coluna desejada ("Sem contato", "Em contato", "Promessa de pagamento", "Em negociação" ou "Acordo firmado").',
          'Solte o cartão na coluna.',
        ],
        resultado: 'O cartão muda de coluna na hora.',
        atencao: 'Para "Promessa de pagamento" o cartão não move: o sistema abre o painel do cliente para você informar a data. Ao sair de "Promessa de pagamento", a data e o valor prometidos são apagados. Só quem pode cobrar consegue arrastar. Se o sistema não conseguir mover, avisa com "Não foi possível mover o cartão".',
      },
      {
        titulo: 'Acompanhar um caso de risco de churn',
        passos: [
          'Em "Visão do pipeline", escolha "Risco de churn".',
          'Veja as colunas: "Em observação", "Em risco de churn", "Reversão de churn", "Em retenção", "A avaliar" e "Churn confirmado".',
          'No cartão, clique em "Editar".',
          'Em "Previsão de churn", escolha mês e ano (ou clique em "Voltar à sugestão da regra").',
          'Preencha "ID do cliente", "Bloqueio antecipado realizado em" e "Situação do caso" (esse texto vai no relatório semanal).',
          'Se o cliente pediu cancelamento e está com o time de Retenção, marque "Em retenção" e informe "Em retenção desde".',
          'Clique em "Salvar acompanhamento".',
        ],
        resultado: 'Aparece "Acompanhamento de churn salvo" e o cartão reflete a previsão e a situação.',
        atencao: 'Administrador, analista financeiro e CX podem salvar. Quem não tem essa permissão vê os campos bloqueados.',
      },
      {
        titulo: 'Confirmar, corrigir ou desfazer um churn',
        passos: [
          'Na visão "Risco de churn", clique em "Editar" no cartão do cliente.',
          'Na caixa "Confirmação de churn é manual", clique em "Confirmar churn deste cliente".',
          'Informe "Data em que o churn foi feito" (pode ser retroativa).',
          'Escreva o motivo (obrigatório, mínimo de 5 caracteres) no campo "Por que o churn está sendo confirmado? (obrigatório)".',
          'Clique em "Confirmar churn".',
          'Para corrigir a data depois, use "Alterar data do churn" e "Salvar data".',
          'Para reativar o cliente, use "Desfazer confirmação (reativação)", escreva o motivo e clique em "Desfazer confirmação".',
        ],
        resultado: 'Aparece "Churn confirmado" (ou "Data do churn atualizada" / "Confirmação desfeita") e o cartão vai para a coluna correspondente.',
        atencao: 'Só administrador e analista financeiro veem essa caixa. O sistema nunca confirma churn sozinho. Para o Financeiro, o churn é contado no mês anterior à data informada.',
      },
      {
        titulo: 'Gerar o relatório semanal de churn',
        passos: [
          'Em "Visão do pipeline", escolha "Risco de churn".',
          'Clique em "Relatório semanal de churn", no alto da tela.',
          'Marque ou desmarque "Incluir clientes em observação" e "Incluir churn confirmado da semana".',
          'Se quiser, ajuste o texto no campo "Texto do relatório". Para descartar seus ajustes, clique em "Voltar ao texto gerado".',
          'Clique em "Copiar texto" para colar o relatório onde precisar.',
          'Para guardar uma cópia, clique em "Registrar no histórico".',
          'Para rever relatórios antigos, use "Abrir" ou "Copiar" na lista "Relatórios registrados".',
        ],
        resultado: 'O texto fica copiado ("Copiado") e, se registrado, aparece "Relatório registrado no histórico".',
        atencao: 'Ao marcar ou desmarcar uma das opções, o texto volta ao gerado e seus ajustes se perdem. "Registrar no histórico" só aparece para quem pode cobrar.',
      },
    ],
    dicas: [
      'O cartão com faixa verde no topo precisa de ação hoje (por exemplo, retorno agendado ou promessa vencida).',
      'Em "Andamento (trabalho)" a coluna "Em contato" mostra há quantos dias o cliente aguarda retorno; quem espera mais tempo vem primeiro.',
      'Você pode chegar ao Pipeline já filtrado por um cliente a partir da ficha do contrato.',
      'O valor de cada coluna aparece em duas medidas: valor original e "atualizado" (com multa, juros, custas e honorários).',
    ],
    cuidados: [
      'Clientes em recuperação judicial têm a cobrança bloqueada: não há régua nem registro de contatos.',
      'Contratos suspensos continuam na cobrança normalmente; o cartão ganha o selo "Suspenso".',
      'As regras de churn são padrão da empresa e não devem ser flexibilizadas sem aprovação da Diretoria.',
    ],
    glossario: [
      ['Régua', 'Sequência de etapas de cobrança definida pelos dias de atraso.'],
      ['Fila de hoje', 'Clientes que precisam de ação agora (retorno agendado, promessa vencida ou muito tempo sem contato).'],
      ['Bloqueio previsto', 'Cliente com muitos títulos em aberto acima do limite definido pela empresa.'],
      ['Aguardando retorno', 'Clientes no andamento "Em contato": o contato foi feito e falta a resposta do cliente.'],
      ['SLA de pagamento', 'Compara o prazo combinado com o cliente com o dia em que o pagamento realmente entrou.'],
      ['Churn', 'Perda do cliente. Por inadimplência, o acesso é bloqueado e a Retenção tem o mês para negociar.'],
    ],
  },

  // ───────────────────────────── Notas fiscais ─────────────────────────────
  {
    slug: 'notas-fiscais',
    titulo: 'Notas fiscais',
    rota: '/notas-fiscais',
    grupo: 'Cobrança',
    quem: 'Todos os perfis veem. Administrador e analista financeiro marcam notas e enviam a cartório e à assessoria. Os demais só consultam e exportam.',
    paraQueServe: 'Lista todas as notas fiscais vencidas, com multa, juros, custas e honorários. É daqui que você escolhe quais notas vão a cartório e quais notas protestadas vão à assessoria.',
    tarefas: [
      {
        titulo: 'Encontrar notas com busca e filtros',
        passos: [
          'No menu, clique em "Notas fiscais".',
          'Digite em "Cliente, NF ou CNPJ" para buscar.',
          'Em "Todas as etapas", escolha a etapa da régua.',
          'Em "Todas as situações", escolha: "Em cartório", "Fora de cartório", "Recuperação judicial", "N+ dias sem cartório", "Cartório sem protesto" ou "Com a assessoria".',
          'Em "Todo contrato", escolha "Contrato ativo", "Contrato suspenso", "Contrato cancelado" ou "Sem contrato no cadastro".',
          'Confira os quadros do topo ("Notas vencidas", "Saldo a receber", "Total atualizado", "Em cartório"): eles acompanham o filtro.',
        ],
        resultado: 'A tabela mostra só as notas do filtro e os totais mudam junto.',
        atencao: 'O número N da opção "N+ dias sem cartório" vem do parâmetro de alerta do sistema (15 dias, se ninguém mudou).',
      },
      {
        titulo: 'Ordenar e ler a tabela',
        passos: [
          'Clique no título de "Cliente", "NF", "Vencimento", "Dias", "Saldo" ou "Total" para ordenar. Clique de novo para inverter.',
          'Leia a cor da linha: laranja = passou o prazo e ainda não foi a cartório; azul claro = em cartório sem protesto; barra escura à esquerda = com a assessoria.',
          'Na coluna "Contrato", veja a situação do contrato. Se aparecer "do cliente", a nota não tem contrato no cadastro e a situação é a dos contratos do cliente.',
          'Na coluna "Etapa", veja as marcas "Encaminhar a cartório", "Protestada", "Cartório · sem protesto", "Cartório · sustado", "Assessoria" e "RJ".',
          'Se houver mais de 100 notas, clique em "Mostrar mais" no fim da tabela.',
        ],
        resultado: 'Você identifica rapidamente o que precisa de ação.',
        atencao: 'Notas sem número de nota fiscal aparecem como "Doc" e com o aviso "sem nota fiscal"; vão a cartório e à assessoria normalmente. Já "sem NF nem documento" não pode ser enviada.',
      },
      {
        titulo: 'Enviar notas vencidas a cartório',
        passos: [
          'Marque a caixa de uma ou mais notas (ou a caixa do cabeçalho, "Selecionar todas elegíveis").',
          'Clique em "Enviar N a cartório" (aparece acima da tabela).',
          'Aguarde o aviso "N nota(s) enviada(s) a cartório".',
        ],
        resultado: 'As notas passam a constar em cartório, com data de envio igual à de hoje, e aparecem na tela Cartório.',
        atencao: 'Só pode marcar nota com número de nota fiscal ou documento, fora de cartório e de clientes que não estão em recuperação judicial; as demais ficam com a caixa desabilitada e, ao passar o mouse, explicam o motivo. Ao ir a cartório, as custas passam a compor o total atualizado e o cliente entra na faixa de risco Alto. Se precisar de outra data de envio, use a tela Cartório.',
      },
      {
        titulo: 'Enviar notas protestadas à assessoria',
        passos: [
          'Marque as notas que já estão em cartório e foram protestadas.',
          'Clique em "Enviar N à assessoria".',
          'Leia o aviso: ele diz quantas foram enviadas e quantas ficaram de fora e por quê.',
        ],
        resultado: 'Aparece "N nota(s) enviada(s) à assessoria" e a marca "Assessoria" nas notas. A mesma marca vale na tela Cartório.',
        atencao: 'Só vão à assessoria notas protestadas (sustadas não valem), com saldo em aberto, fora de recuperação judicial e ainda não enviadas. Os honorários da assessoria são somados ao total atualizado.',
      },
      {
        titulo: 'Abrir o cliente, o contrato ou o registro no Cartório',
        passos: [
          'Clique na linha da nota para abrir o painel do cliente.',
          'Para ir à ficha do contrato, clique no número do contrato na coluna "Contrato".',
          'Para ver o registro do cartório, clique em "ver no Cartório", embaixo do número da nota.',
        ],
        resultado: 'Você chega ao cliente, ao contrato ou ao registro de cartório da nota.',
      },
      {
        titulo: 'Exportar as notas para Excel',
        passos: [
          'Aplique os filtros desejados.',
          'Clique em "Exportar Excel", no alto da tela.',
        ],
        resultado: 'Baixa a planilha "Notas vencidas" com a lista filtrada, incluindo multa, juros, custas, honorários e se a nota está em cartório, na assessoria ou em recuperação judicial.',
      },
    ],
    dicas: [
      'Chegando pelo Cartório ("ver em Notas fiscais"), a tela já abre buscando aquela nota.',
      'Quem só consulta (CX e gestão/diretoria) não vê as caixas de seleção nem os botões de envio.',
    ],
    cuidados: [
      'Enviar a cartório não tem botão de desfazer nesta tela. Se enviou por engano, use "Remover do cartório" na tela Cartório.',
      'Uma nota em cartório sem protesto não pode ir à assessoria: primeiro atualize o protesto na tela Cartório.',
    ],
    glossario: [
      ['Saldo', 'Valor ainda a receber da nota.'],
      ['Total atualizado', 'Saldo mais multa, juros, custas de cartório e honorários.'],
      ['Protestada', 'Nota em que o cartório já registrou o protesto.'],
      ['Sustada', 'Nota em que o protesto foi suspenso. Não segue para a assessoria.'],
    ],
  },

  // ───────────────────────────── Cartório ─────────────────────────────
  {
    slug: 'cartorio',
    titulo: 'Cartório',
    rota: '/cartorio',
    grupo: 'Cobrança',
    quem: 'Todos os perfis veem e exportam. Administrador e analista financeiro enviam notas, atualizam protesto, carta de anuência, perda e remoção.',
    paraQueServe: 'Registro manual das notas enviadas a cartório: acompanhe o protesto, emita a carta de anuência de quem já pagou, confira a sustação e veja as perdas contabilizadas.',
    antesDeComecar: [
      'O cartório é preenchido à mão. Depois de enviar uma nota, atualize o protesto e a carta de anuência conforme o cartório responder.',
    ],
    tarefas: [
      {
        titulo: 'Enviar notas a cartório',
        passos: [
          'No menu, clique em "Cartório".',
          'Clique em "Enviar nota a cartório".',
          'Na janela "Enviar notas a cartório", busque por "Cliente ou nº da NF" se precisar.',
          'Confira a data em "Data do envio" (a data de hoje já vem preenchida; não pode ser futura).',
          'Marque as notas que foram encaminhadas.',
          'Clique em "Registrar N envio(s)".',
        ],
        resultado: 'Aparece "N nota(s) registrada(s) no cartório" e as notas entram na tabela.',
        atencao: 'A janela lista até 60 notas vencidas por busca, só com número de nota ou documento e fora de recuperação judicial. As custas passam a compor o total atualizado e o cliente entra na faixa de risco Alto.',
      },
      {
        titulo: 'Atualizar o protesto de uma nota',
        passos: [
          'Na linha da nota, clique em "Atualizar".',
          'Em "1 · Envio", ajuste "Enviado em" e "Aceito pelo cartório?" ("Aguardando", "Sim" ou "Não").',
          'Em "2 · Protesto", escolha a "Situação" ("Aguardando", "Protestado" ou "Sustado"), informe "Data" e "Valor (R$)".',
          'Se quiser, escreva em "Observação".',
          'Clique em "Salvar".',
        ],
        resultado: 'Aparece "Cartório atualizado" e a coluna "Protesto" mostra "Protestado" ou "Sustado" com a data.',
        atencao: 'Só notas protestadas podem ir à assessoria. Se a nota foi paga antes de o protesto ser registrado, ela aparece em "Confirmar cancelamento".',
      },
      {
        titulo: 'Tratar cartas de anuência e cancelamentos pendentes',
        passos: [
          'Clique no quadro "Emitir carta de anuência" (notas protestadas e já pagas) ou "Confirmar cancelamento" (pagas antes do protesto) para filtrar.',
          'Para uma nota de "Emitir carta de anuência": emita a carta com o cartório, clique em "Atualizar" na linha, marque "Carta de anuência emitida (após o pagamento)" e clique em "Salvar".',
          'Para uma nota de "Confirmar cancelamento": confirme com o cartório que o protesto foi cancelado (passe o mouse sobre a etiqueta "Confirmar cancelamento" para ler a orientação).',
          'Clique no mesmo quadro de novo para voltar à lista completa.',
        ],
        resultado: 'Para as cartas, a coluna "Carta / ação" passa a mostrar "Carta emitida".',
        atencao: 'A tela não tem um botão específico para "Confirmar cancelamento". Quem usa o campo "Observação" para anotar a confirmação deve conferir com a coordenação como esse alerta deve ser encerrado.',
      },
      {
        titulo: 'Lançar uma nota como perda',
        passos: [
          'Na linha da nota, clique em "Atualizar".',
          'Em "4 · Perda contabilizada", marque "Lançado como perda".',
          'Informe "Mês da baixa contábil" e "Valor reconhecido (R$)".',
          'Clique em "Salvar".',
        ],
        resultado: 'A situação do título mostra "Perda" com o mês e o valor, e a carta mostra "Perda · sem carta".',
        atencao: 'Perda não é pagamento e não gera carta de anuência. Notas já baixadas como perda no Omie (conta "Inadimplência - Perdas") já contam como perda sem você marcar.',
      },
      {
        titulo: 'Marcar uma nota como enviada à assessoria',
        passos: [
          'Na linha da nota, clique em "Atualizar".',
          'Em "3 · Baixa e assessoria", marque "Enviado à assessoria de cobrança (honorários de 10%)".',
          'Clique em "Salvar".',
        ],
        resultado: 'A etiqueta "Assessoria" aparece na coluna "Situação do título".',
        atencao: 'É a mesma marca usada em Notas fiscais ("Enviar N à assessoria") e na tela Assessoria. Marcar em um lugar vale para todos. Os honorários de 10% passam a compor o total atualizado.',
      },
      {
        titulo: 'Remover uma nota do cartório',
        passos: [
          'Na linha da nota, clique em "Atualizar".',
          'Clique em "Remover do cartório" (no rodapé, à esquerda).',
          'Confirme em "Sim, remover" (ou clique em "Não" para desistir).',
        ],
        resultado: 'Aparece "Nota removida do cartório" e a linha sai da tabela.',
        atencao: 'A remoção apaga o registro (datas, protesto, carta e observações) e não tem desfazer. Para voltar, será preciso enviar a nota a cartório de novo e refazer o registro.',
      },
      {
        titulo: 'Filtrar os registros e exportar',
        passos: [
          'Digite em "Cliente, NF ou contrato" para buscar.',
          'Use "Todo protesto", "Toda situação do título", "Toda carta", "Qualquer ação" e "Todo contrato" para filtrar.',
          'Clique nos quadros "Protestados", "Sustados" ou "Lançados como perda" para filtrar por eles.',
          'Para recomeçar, clique em "Limpar filtros".',
          'Para levar a lista, clique em "Exportar".',
        ],
        resultado: 'O contador "x de y notas" mostra quantas notas ficaram e o Excel sai com a mesma lista.',
        atencao: 'Os quadros do topo ("Enviados", "Protestados", "Sustados", "Saldo em cartório" e os de ação) são totais gerais e não mudam com a busca.',
      },
    ],
    dicas: [
      'Na coluna "NF", o link "ver em Notas fiscais" mostra a nota na carteira de vencidas.',
      'Clique no nome do cliente para abrir o painel dele.',
      'Linhas com fundo laranja têm uma ação pendente ("Emitir carta" ou "Confirmar cancelamento").',
    ],
    cuidados: [
      'Notas que não estão no Contas a Receber importado (vindas da planilha de cartório) aparecem sem cliente cadastrado e sem abrir o painel.',
      '"Sustado" significa protesto suspenso. A nota não vai à assessoria nessa situação.',
    ],
    glossario: [
      ['Protestado', 'O cartório registrou o protesto do título.'],
      ['Sustado', 'O protesto foi suspenso.'],
      ['Carta de anuência', 'Documento que permite ao cartório baixar o protesto de quem já pagou.'],
      ['Perda', 'Valor baixado contabilmente como não recebido.'],
      ['Aguardando', 'O cartório ainda não registrou protesto nem sustação e o título continua em aberto.'],
    ],
  },

  // ───────────────────────────── Assessoria ─────────────────────────────
  {
    slug: 'assessoria',
    titulo: 'Assessoria',
    rota: '/assessoria',
    grupo: 'Cobrança',
    quem: 'Todos os perfis veem e exportam. Só administrador e analista financeiro importam o relatório da assessoria.',
    paraQueServe: 'Acompanha os clientes encaminhados à assessoria de cobrança: quanto foi enviado, recuperado e devolvido, e em que etapa da régua está cada processo.',
    antesDeComecar: [
      'Tenha em mãos o arquivo "Títulos em Cobrança" (.xlsx) enviado pela assessoria.',
      'Importe os relatórios na ordem das datas: do mais antigo para o mais recente.',
    ],
    tarefas: [
      {
        titulo: 'Importar o relatório da assessoria',
        passos: [
          'No menu, clique em "Assessoria".',
          'Clique em "Importar relatório".',
          'Na janela "Importar relatório da assessoria", arraste o arquivo .xlsx ou clique em "Escolher arquivo".',
          'Confira o resumo que aparece (títulos, processos, valor encaminhado, repassado e saldo) e leia os avisos em laranja, se houver.',
          'Em "Data do relatório", informe a data em que a assessoria gerou o arquivo.',
          'Clique em "Importar N títulos".',
          'Leia o resultado ("N títulos importados: X novos, Y saíram do relatório") e clique em "Fechar".',
        ],
        resultado: 'Aparece "Relatório da assessoria importado" e os números e a lista se atualizam.',
        atencao: 'Títulos da mesma carteira que não vierem no arquivo ficam marcados como "saíram do relatório" (pagos, devolvidos ou encerrados). Importe os relatórios em ordem de data. Se o arquivo tiver erro, o sistema mostra a mensagem em vermelho e não deixa importar. Não há como desfazer a importação por esta tela.',
      },
      {
        titulo: 'Escolher quais processos ver',
        passos: [
          'Em "Mostrar", escolha "Ativos", "Quitados", "Devolvidos", "Saíram do relatório" ou "Todos".',
          'Você também pode clicar nos quadros "Processos ativos", "Quitados" e "Devolvidos" para trocar essa escolha.',
          'Digite em "Cliente, CNPJ, processo ou nota fiscal" para buscar.',
          'Use "Toda carteira" (Regular ou Campanha), "Toda situação do processo" e "Toda conferência" para filtrar.',
          'Para recomeçar, clique em "Limpar filtros".',
        ],
        resultado: 'A tabela mostra só os processos do filtro (contador "x de y processos").',
        atencao: 'A lista de carteira só aparece quando existe mais de uma carteira importada.',
      },
      {
        titulo: 'Filtrar por etapa da régua',
        passos: [
          'No cartão "Acompanhamento da régua", clique na etapa desejada.',
          'Veja na tabela só os processos dessa etapa.',
          'Clique na mesma etapa de novo (ou em "Limpar filtros") para voltar a todos.',
        ],
        resultado: 'A tabela mostra apenas os processos da etapa escolhida.',
        atencao: 'Cada processo é posicionado pela maior idade de atraso dos seus títulos.',
      },
      {
        titulo: 'Ver o detalhe de um processo e abrir o cliente',
        passos: [
          'Clique na linha do processo.',
          'Leia a "Ação da régua" e a tabela de títulos (nota fiscal, vencimento, valor, repasse, saldo, "No sistema" e "Na assessoria").',
          'Para ir ao cliente, clique em "Abrir cliente no ProFin".',
          'Clique na linha de novo para recolher.',
        ],
        resultado: 'Você confere título por título e abre o painel do cliente.',
        atencao: 'Se aparecer "CNPJ não cadastrado no ProFin", o cliente não existe no cadastro e não dá para abrir o painel. Em "No sistema", "Quitado no Omie" indica que o título já foi pago.',
      },
      {
        titulo: 'Tratar o que precisa de conferência',
        passos: [
          'Olhe o quadro "Para conferir" no topo.',
          'Na tabela, veja a coluna "Conferência". Passe o mouse sobre a etiqueta para ler o que fazer.',
          'Para ver só um tipo de alerta, escolha em "Toda conferência": "Saiu do relatório", "Devolvido, em aberto", "Quitado no sistema", "Sem título no sistema" ou "Sem marca no cartório".',
          'Role até o cartão "Marcados como assessoria no sistema e ausentes do relatório" e clique na linha para abrir o cliente.',
          'Corrija a origem do problema: por exemplo, marque a nota como enviada à assessoria na tela Cartório ou confira a baixa no Omie.',
        ],
        resultado: 'Os alertas somem quando o sistema e o relatório da assessoria passam a bater.',
        atencao: '"Devolvido, em aberto" quer dizer que a cobrança voltou para a Prometa: siga a régua (notificação, judicial ou perda).',
      },
      {
        titulo: 'Ler os resultados da assessoria',
        passos: [
          'Nos quadros do topo, leia "Em cobrança" (saldo dos processos ativos), "Recuperado" (repasse total desde o início), "Quitados" e "Devolvidos".',
          'Veja em "Evolução dos relatórios" o repasse acumulado e o saldo de cada relatório importado.',
          'Em "Como os processos terminaram", veja o motivo de cada encerramento, se foi "Recuperado" ou "Devolvido" e os valores.',
          'Leia a data do último relatório de cada carteira logo abaixo dos quadros.',
        ],
        resultado: 'Você sabe quanto a assessoria já recuperou e quanto devolveu sem recuperação.',
        atencao: 'O gráfico de evolução só aparece depois de dois ou mais relatórios importados.',
      },
      {
        titulo: 'Exportar os processos para Excel',
        passos: [
          'Aplique os filtros desejados.',
          'Clique em "Exportar Excel".',
        ],
        resultado: 'Baixa a planilha "Assessoria" com um processo por linha, incluindo notas fiscais, saldo, etapa da régua e situação.',
        atencao: 'O botão fica desativado quando não há processos na lista.',
      },
    ],
    dicas: [
      'Um processo pode ter vários títulos. O número entre parênteses ao lado de "Títulos", como "(+2)", indica títulos que sumiram do relatório sem encerramento.',
      'A etiqueta "PDD" na régua indica que passou de 180 dias de atraso (provisão).',
      'Na coluna "Régua", o texto "... em Nd" mostra quantos dias faltam para o processo mudar de etapa.',
    ],
    cuidados: [
      'Não existe botão para enviar um cliente à assessoria nesta tela. O envio é feito em Notas fiscais ou Cartório; aqui você só acompanha o que a assessoria devolve no relatório.',
      'Se ninguém importou o relatório, a tela mostra "Nenhum relatório da assessoria importado".',
    ],
    glossario: [
      ['Encaminhado', 'Valor dos títulos que foram enviados à assessoria.'],
      ['Repasse', 'Valor que a assessoria já recuperou e repassou à Prometa.'],
      ['Saldo', 'Valor ainda em cobrança na assessoria.'],
      ['Devolvido', 'Processo que a assessoria devolveu sem recuperar o valor.'],
      ['Saiu do relatório', 'Título que deixou de vir no último relatório: pago, devolvido ou encerrado.'],
      ['Carteira', 'Grupo de clientes da assessoria: Regular ou Campanha.'],
    ],
  },
]
