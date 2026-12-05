import type { Secao } from '../tipos'

export const SECOES_GESTAO: Secao[] = [
  // ───────────────────────── Descontos e isenções ─────────────────────────
  {
    slug: 'descontos',
    titulo: 'Descontos e isenções',
    rota: '/descontos',
    grupo: 'Faturamento',
    quem: 'Todos os perfis veem a tela. Administrador, analista financeiro e CX registram pedidos, dão ciente, registram a reavaliação e cancelam. Quem decide (aprova ou recusa) e finaliza é o login marcado como "Financeiro" ou "Diretoria" em Configurações, na aba "Usuários e perfis" (o administrador conta como Financeiro e também decide na etapa da Diretoria). Só administrador e analista financeiro cancelam uma concessão já finalizada. Gestão/diretoria sem esse vínculo só consulta.',
    paraQueServe: 'Controla os pedidos de desconto e isenção dos clientes. O sistema mostra na hora quem pode aprovar (CX, Financeiro ou Financeiro e Diretoria), acompanha a decisão, a finalização no contrato e a reavaliação no fim do período.',
    antesDeComecar: [
      'O contrato do cliente precisa ter sido importado do Omie (a tela de pedido só encontra contratos importados).',
      'Para um pedido sair da alçada do CX, o administrador precisa ter vinculado os logins do Financeiro e da Diretoria em Configurações, aba "Usuários e perfis", coluna "Aprova concessões".',
    ],
    tarefas: [
      {
        titulo: 'Registrar um pedido de desconto ou isenção',
        imagens: [
          { passo: 1, arquivo: 'descontos/lista.jpg', legenda: 'Descontos e isenções: botão "Nova concessão", indicadores e a aba "Pendências".' },
          { passo: 2, arquivo: 'descontos/nova-concessao.jpg', legenda: 'Gaveta "Nova concessão de desconto / isenção": contrato, bloco do pedido, tipo, percentual, meses e módulos.' },
        ],
        passos: [
          'No menu, abra Faturamento e clique em "Descontos e isenções".',
          'Clique em "Nova concessão". Abre a gaveta "Nova concessão de desconto / isenção".',
          'No campo "Contrato", digite o código do contrato ou o nome do cliente (mínimo 2 letras) e clique no contrato na lista.',
          'Confira o "Valor mensal original". Ele é pego sozinho do cálculo do ProFin: a soma dos módulos marcados ou, sem nenhum marcado, de todos os serviços do contrato (valor calculado no mês ou, sem unidades ainda, o do cadastro). O campo fica travado; para corrigir, clique em "Corrigir manualmente" (e em "Usar o valor do cálculo" para voltar). Só quando há serviço por placa sem unidades, que depende da quantidade de placas, o campo abre para você informar o valor.',
          'Em "Por que o cliente pediu?", escolha o Bloco A (não usa / não vê valor), B (negociação financeira) ou C (novo contrato).',
          'No campo "Motivo", escolha uma das opções da lista.',
          'Em "Tipo", escolha "Desconto" ou "Isenção total". Para desconto, preencha "% de desconto"; preencha também "Meses" e "Início".',
          'Em "Módulo(s)", marque os serviços que recebem o desconto (use "Todos" ou "Nenhum" para marcar em bloco).',
          'Bloco A: marque "Reuniões de cobertura combinadas" (obrigatório quando o CX aprova direto). Blocos A e B: marque "Com fidelidade contratual" se houver e informe os meses (o Bloco B sugere o mínimo).',
          'Veja o quadro colorido de enquadramento: ele diz se o "CX aprova direto", se precisa de "Aprovação do Financeiro" ou de "Dupla aprovação", e quanto a Prometa deixa de receber.',
          'Se o pedido sair da alçada do CX, preencha o "Contexto da situação" (mínimo 10 caracteres).',
          'Confira "Origem da solicitação" e "Solicitante".',
          'Clique em "Registrar e aprovar" (dentro da alçada do CX) ou em "Registrar pedido" (fora da alçada).',
        ],
        resultado: 'O pedido aparece no "Registro de casos" e a gaveta do caso abre. Dentro da alçada do CX ele já nasce "Aprovada"; fora dela fica "Aguardando Financeiro" (ou "Aguardando Diretoria").',
        atencao: 'Quando o enquadramento pede aprovação do Financeiro ou da Diretoria, não faça proposta ao cliente antes da decisão. O Bloco C só vale com a origem "Comercial" (o campo já vem travado). O botão fica desligado e a mensagem em vermelho no rodapé diz o que falta.',
      },
      {
        titulo: 'Aprovar ou recusar um pedido fora da alçada',
        passos: [
          'Abra "Descontos e isenções" e fique na aba "Pendências".',
          'No grupo "Aguardando decisão do Financeiro" (ou "Aguardando aprovação da Diretoria"), clique no cliente.',
          'Leia a condição pedida, o "Enquadramento" e o "Contexto da situação".',
          'Escreva a "Observação da decisão".',
          'Clique em "Aprovar" ou em "Recusar". Para recusar, a observação precisa ter pelo menos 5 caracteres.',
        ],
        resultado: 'Na dupla aprovação, o "Aprovar" do Financeiro avisa que o pedido segue para a Diretoria. Nos demais casos a concessão fica "Aprovada" ou "Recusada".',
        atencao: 'Se os botões não aparecem, seu login não está vinculado ao nível exigido. Peça ao administrador para ajustar em Configurações, aba "Usuários e perfis".',
      },
      {
        titulo: 'Finalizar uma concessão aprovada',
        passos: [
          'Registre as condições no contrato (e o aditivo, no Bloco B) e ajuste o faturamento.',
          'Em "Descontos e isenções", na aba "Pendências", abra o caso do grupo "Aprovadas: Financeiro a finalizar".',
          'Escreva uma observação, se quiser.',
          'Clique em "Finalizar concessão".',
        ],
        resultado: 'A situação passa a "Finalizada" e o time é sinalizado para dar ciente.',
        atencao: 'Só o Financeiro (ou o administrador) vê o botão. Para os demais aparece "Aguardando o Financeiro registrar no contrato e finalizar".',
      },
      {
        titulo: 'Dar ciente de uma concessão finalizada',
        passos: [
          'Na aba "Pendências", abra um caso do grupo "Finalizadas: o time precisa dar ciente" (na lista de casos ele vem com a marca "novo").',
          'Leia o aviso "Finalizada pelo Financeiro".',
          'Clique em "Dar ciente".',
        ],
        resultado: 'Aparece "Time ciente em" com a data e o caso sai das pendências.',
      },
      {
        titulo: 'Registrar a reavaliação no fim do período',
        passos: [
          'Na aba "Pendências", abra um caso do grupo "Nova avaliação ao fim do período".',
          'No quadro "Fim do período: nova avaliação obrigatória", escolha o resultado: propor fidelidade, encerrar sem prorrogar ou novo desconto com fidelidade como condição.',
          'Descreva "O que foi avaliado com o cliente" (mínimo 5 caracteres).',
          'Clique em "Registrar reavaliação".',
        ],
        resultado: 'O caso mostra "Reavaliação registrada" com a data e sai das pendências.',
      },
      {
        titulo: 'Cancelar uma concessão',
        passos: [
          'Abra o caso (pela lista de pendências ou pelo "Registro de casos").',
          'No rodapé da gaveta, clique em "Cancelar concessão".',
          'Escreva o "Motivo do cancelamento" (mínimo 5 caracteres).',
          'Clique em "Confirmar cancelamento". Para desistir, clique em "Voltar".',
        ],
        resultado: 'A concessão passa a "Cancelada".',
        atencao: 'O botão não aparece em casos já "Recusada" ou "Cancelada", nem em casos "Finalizada" para quem não é administrador ou analista financeiro.',
      },
      {
        titulo: 'Consultar e exportar o registro de casos',
        passos: [
          'Clique na aba "Registro de casos".',
          'Busque por cliente, contrato ou CNPJ no campo "Cliente, contrato ou CNPJ".',
          'Refine com os filtros "Situação", "Bloco", "Origem" e "Vigência".',
          'Clique em uma linha para abrir o caso. Em "Abrir cliente" você vê a ficha do cliente; o link "Ver no cálculo de faturamento" leva ao cálculo do mês.',
          'Clique em "Exportar" para baixar a planilha com os casos filtrados.',
        ],
        resultado: 'O topo da lista mostra quantos casos aparecem e o total concedido (somente concessões aprovadas e finalizadas).',
      },
      {
        titulo: 'Acompanhar o painel e consultar as regras',
        passos: [
          'Clique na aba "Painel".',
          'Escolha o período em "De" e "até" e, se quiser, a "Origem".',
          'Leia os indicadores (desconto concedido, % médio, MRR e ARR retidos) e a "Análise mensal".',
          'Para ver os limites de cada alçada, clique na aba "Regras e alçadas".',
        ],
        resultado: 'O painel conta o que foi aprovado, pelo mês em que foi concedido.',
      },
    ],
    dicas: [
      'Os cartões do topo resumem "Pendências", "Aguardando decisão", "Finalizadas: ciente", "Em vigência" e "Desconto em vigor". Clique em "Pendências" para voltar direto à fila.',
      'Os limites da aba "Regras e alçadas" vêm dos parâmetros em Configurações (grupo "Descontos e isenções (alçadas)").',
    ],
    cuidados: [
      'O pedido de cliente reincidente (outra concessão nos últimos 12 meses) exige dupla aprovação.',
      'A reavaliação no fim do período é obrigatória.',
      'Fidelidade do Bloco B: o mínimo é o fator do parâmetro vezes os meses de desconto (hoje, 3 meses de desconto exigem 6 de fidelidade).',
    ],
    glossario: [
      ['Alçada', 'Quem pode aprovar o pedido: CX, Financeiro ou Financeiro mais Diretoria.'],
      ['Bloco A, B, C', 'Motivo do pedido: A = cliente não usa ou não vê valor; B = negociação financeira; C = novo contrato negociado pelo Comercial.'],
      ['MRR', 'Valor mensal recorrente do cliente.'],
      ['Vigência', 'Se a concessão está "Em vigência", é "Futuro" ou "Encerrado".'],
    ],
  },

  // ───────────────────────── Medições de placas ─────────────────────────
  {
    slug: 'medicoes',
    titulo: 'Medições de placas',
    rota: '/medicoes',
    grupo: 'Faturamento',
    quem: 'Todos os perfis veem a tela e podem exportar a medição de cada empresa. Administrador e analista financeiro importam o relatório e mudam as opções de cada empresa; para os demais, essas opções ficam bloqueadas.',
    paraQueServe: 'Importa o relatório de placas do Opslog do mês e gera, para cada cliente que pedir, a planilha de medição dele no mesmo layout. Nada é enviado ao Omie.',
    antesDeComecar: [
      'Tenha em mãos o relatório de placas do Opslog do mês, em Excel (.xlsx ou .xls), com as colunas NOME EMPRESA, NOME UNIDADE, STATUS_UNIDADE, USADA PARA, PLACA, MARCA, MODELO, TIPO, KM_ATUAL e DATA_HORA_CADASTRO.',
      'Para incluir o extrato na medição, o cálculo de faturamento do mês precisa estar calculado.',
    ],
    tarefas: [
      {
        titulo: 'Escolher a competência',
        passos: [
          'No menu, abra Faturamento e clique em "Medições de placas".',
          'Use as setas "Mês anterior" e "Próximo mês" até aparecer a competência desejada.',
        ],
        resultado: 'A tela passa a mostrar as empresas do relatório importado para aquele mês. Ao abrir a tela, ela já vem no mês seguinte ao atual (ou no último mês que você escolheu).',
      },
      {
        titulo: 'Importar o relatório de placas',
        passos: [
          'Confira a competência no topo.',
          'Clique em "Importar relatório de placas" e escolha o arquivo de veículos do Opslog, em Excel (.xlsx) ou .csv.',
          'Escolha o arquivo Excel do relatório do Opslog.',
          'Acompanhe a barra de progresso ("Lendo a planilha", "Enviando as placas").',
          'Leia a mensagem final com o total de placas, unidades e empresas importadas.',
        ],
        resultado: 'A lista de empresas é preenchida e os cartões "Empresas no relatório" e "Placas" mostram os totais.',
        atencao: 'Importar de novo substitui todas as placas da competência escolhida. Linhas sem empresa ou sem placa são ignoradas e a mensagem avisa quantas foram. Se aparecer erro de planilha, confira se as colunas estão com os nomes certos.',
      },
      {
        titulo: 'Conferir as placas com o consolidado',
        passos: [
          'Olhe o cartão "Divergem do consolidado": ele conta as empresas cujo número de placas é diferente do consolidado do mês.',
          'Na tabela, veja a coluna "Consolidado". "Confere" significa que o número bate; "Consolidado: N" mostra o outro número.',
          'Use o campo "Buscar empresa ou nome do arquivo" para achar uma empresa.',
        ],
        resultado: 'Você sabe quais empresas precisam de revisão antes de enviar a medição.',
      },
      {
        titulo: 'Configurar como a medição de uma empresa será gerada',
        passos: [
          'Na linha da empresa, digite em "Nome no arquivo" o nome que deve aparecer no arquivo (se ficar vazio, vale o nome da empresa) e saia do campo.',
          'Marque "Uma aba por unidade" para separar as placas por unidade em abas diferentes.',
          'Marque "Só operacionais" para levar só as placas operacionais.',
          'Marque "Incluir extrato" para juntar à medição a aba de extrato com os valores do cálculo de faturamento.',
        ],
        resultado: 'Cada alteração é salva na hora e vale também para os próximos meses.',
      },
      {
        titulo: 'Exportar a medição de uma empresa',
        passos: [
          'Na linha da empresa, clique em "Exportar".',
          'Aguarde o download do arquivo.',
          'Leia a mensagem com o nome do arquivo e o número de placas e abas.',
        ],
        resultado: 'Um arquivo Excel é baixado, no mesmo layout do relatório, pronto para enviar ao cliente.',
        atencao: 'Com "Incluir extrato" marcado, se a empresa não tiver valores calculados no mês, a exportação é recusada. Calcule o mês em Cálculo de faturamento e confira se o nome da empresa é o mesmo do consolidado.',
      },
    ],
    dicas: [
      'A competência escolhida fica lembrada para a próxima vez que você abrir a tela.',
      'O cartão "Placas" soma todas as placas do relatório importado.',
    ],
    cuidados: [
      'A tela não envia nada ao Omie: ela só importa o relatório e gera planilhas.',
    ],
  },

  // ───────────────────────── Fechamento mensal ─────────────────────────
  {
    slug: 'fechamento',
    titulo: 'Fechamento mensal',
    rota: '/fechamento',
    grupo: 'Gestão',
    quem: 'Todos os perfis veem a tela. Administrador e analista financeiro fecham o mês, escolhem o motivo da base de inadimplência e registram cancelamentos de nota. Só o administrador atualiza os indicadores de um mês já fechado.',
    paraQueServe: 'Congela os indicadores e o score por cliente do mês para auditoria. Depois de fechado, o mês não muda com novas importações. Reúne também a base de inadimplência, a segmentação, a reversão e os cancelamentos de NF.',
    antesDeComecar: [
      'Importe os relatórios do Omie do período e justifique ou fature os contratos pendentes de faturamento.',
      'Registre na aba "Cancelamentos de NF" as notas canceladas do mês, para que entrem no indicador de NFs canceladas.',
    ],
    tarefas: [
      {
        titulo: 'Conferir e fechar o mês',
        passos: [
          'No menu, abra Gestão e clique em "Fechamento mensal". Fique na aba "Fechamento".',
          'No quadro "Conferência", revise os números: inadimplência total, do mês, de 30 a 180 dias, taxa de inadimplência, assiduidade, renovação e títulos em cartório. Valores em laranja pedem atenção.',
          'Leia os avisos em laranja abaixo do quadro (notas canceladas sem justificativa, possível perda lançada em dobro).',
          'Clique em "Fechar" seguido do mês (por exemplo, "Fechar" mais o nome do mês).',
          'Na janela "Confirmar fechamento", confirme o mês e clique em "Fechar mês". Para desistir, clique em "Cancelar".',
        ],
        resultado: 'Aparece "Mês fechado. Os indicadores foram congelados." O mês ganha a marca "Fechado" e entra na lista "Meses fechados".',
        atencao: 'Esta ação não pode ser desfeita. Se houver contratos pendentes de faturamento, a tela avisa para justificar ou faturar antes de fechar. Depois de fechado, o botão mostra "Mês já fechado".',
      },
      {
        titulo: 'Fechar o mês anterior depois da virada',
        passos: [
          'Abra a aba "Fechamento".',
          'Quando o mês virou e o anterior não foi fechado, aparece o aviso laranja "ainda não foi fechado. Escolha qual mês conferir e fechar".',
          'Clique no botão do mês anterior (ou do mês atual) para escolher qual conferir.',
          'Siga os passos de "Conferir e fechar o mês".',
        ],
        resultado: 'A conferência passa a mostrar os números do mês escolhido.',
        atencao: 'Para o mês anterior, a data de corte é o último dia do mês, mas a base importada é a de hoje: título pago depois da data de corte já aparece como pago.',
      },
      {
        titulo: 'Atualizar os indicadores corrigidos de um mês fechado',
        passos: [
          'Entre como administrador e abra a aba "Fechamento".',
          'No quadro de conferência de um mês já fechado, clique em "Atualizar indicadores corrigidos de" seguido do mês. Na lista "Meses fechados", você também pode usar o ícone de atualizar da linha do mês e confirmar a pergunta.',
          'Leia a mensagem com os valores de antes e depois (perdas, Recuperação Judicial e NFs canceladas).',
        ],
        resultado: 'Só perdas, Recuperação Judicial, taxa sem RJ, recuperação e NFs canceladas são recalculadas.',
        atencao: 'Os saldos congelados no fechamento não mudam.',
      },
      {
        titulo: 'Consultar a base de inadimplência e corrigir o motivo',
        passos: [
          'Clique na aba "Base de inadimplência".',
          'Escolha o mês em "Competência".',
          'Busque por "Cliente, contrato ou motivo".',
          'Para mudar o motivo de uma linha, clique no motivo (lápis), escolha outro na lista ou "Sem motivo informado".',
          'Clique em "Exportar" para baixar a planilha.',
        ],
        resultado: 'Aparece "Motivo atualizado". Os cartões mostram contratos inadimplentes, valor total vencido, títulos vencidos e ticket médio.',
        atencao: 'A etiqueta ao lado do mês diz a origem dos números: "Fechado", "Carga da planilha" ou "Mês em andamento" (esta última muda até o fechamento). Só administrador e analista financeiro editam o motivo.',
      },
      {
        titulo: 'Consultar a segmentação e a reversão dos inadimplentes',
        passos: [
          'Clique na aba "Segmentação" e escolha a "Competência": a tabela mostra o valor vencido por trimestre do contrato e por carteira (Bronze, Silver, Gold e Diamond). Use "Exportar" para baixar.',
          'Clique na aba "Reversão dos inadimplentes" para ver, mês a mês, o que foi recebido em atraso, a média de atraso em dias e os motivos do atraso.',
        ],
        resultado: 'Você vê a distribuição da inadimplência e a velocidade de recuperação nos últimos 12 meses.',
      },
      {
        titulo: 'Registrar o cancelamento de uma nota fiscal',
        passos: [
          'Clique na aba "Cancelamentos de NF".',
          'Se houver notas no quadro "Pendentes de registro", clique em "Registrar" na linha da nota. Para uma nota nova, clique em "Registrar cancelamento".',
          'Na janela "Registrar cancelamento de nota fiscal", confira "Data de emissão", "Número da NF", "Contrato", "Valor total (R$)" e "Cliente".',
          'Escreva a "Justificativa (mínimo de 5 caracteres)".',
          'Clique em "Registrar".',
        ],
        resultado: 'Aparece "Cancelamento registrado" e a nota passa a contar no indicador do mês.',
        atencao: 'Se a nota já foi registrada nessa data, o sistema avisa "Essa NF já foi registrada nessa data."',
      },
      {
        titulo: 'Completar cancelamentos antigos ou remover um registro',
        passos: [
          'Na aba "Cancelamentos de NF", clique em "Completar anteriores a 2026" para registrar, com justificativa genérica, as notas canceladas anteriores a 2026 que ainda não têm registro.',
          'Para remover um registro, clique na lixeira da linha e confirme a pergunta.',
          'Linhas com a marca "verificar no Omie" vieram do Contas a Receber sem registro: confira no Omie.',
        ],
        resultado: 'Aparece a mensagem com o número de notas registradas ou "Cancelamento removido".',
      },
      {
        titulo: 'Exportar o fechamento do mês',
        passos: [
          'Na aba "Fechamento", clique em "Exportar fechamento de" seguido do mês.',
          'Para um mês antigo, use o ícone de download da linha em "Meses fechados".',
        ],
        resultado: 'Baixa uma planilha com o resumo, a base de inadimplência, a segmentação, os motivos do atraso e os cancelamentos de NF do mês.',
      },
    ],
    dicas: [
      'No quadro "Fechamento mensal" (embaixo da aba "Fechamento"), passe o mouse sobre o mês para ver se ele está fechado ou calculado agora.',
      'O texto no topo traz o atalho "Fechamento contábil" para quem pode fechar: é o próximo passo depois de fechar o mês.',
    ],
    cuidados: [
      'O score de risco de cada cliente é recalculado e gravado no fechamento.',
      'Títulos "Vence hoje" ou "A vencer" no último dia do mês só contam como vencidos se o parâmetro de fechamento estiver ligado em Configurações.',
    ],
    glossario: [
      ['Competência', 'O mês a que os números se referem.'],
      ['Data de corte', 'Dia até o qual os números são considerados no fechamento.'],
      ['Recuperação Judicial (RJ)', 'Valores de clientes em recuperação judicial; a taxa "sem RJ" os desconsidera.'],
      ['Quarter', 'Trimestre em que o contrato foi assinado.'],
    ],
  },

  // ───────────────────────── Fechamento contábil ─────────────────────────
  {
    slug: 'fechamento-contabil',
    titulo: 'Fechamento contábil',
    rota: '/fechamento-contabil',
    grupo: 'Gestão',
    quem: 'Disponível para administrador e analista financeiro, que importam, preenchem e exportam. Os demais perfis são levados de volta ao início ao tentar abrir a tela.',
    paraQueServe: 'Monta o faturamento do mês para ISS, PIS e COFINS, PDD e perdas, o que antes se fazia na planilha "Faturamento mês". A tela vai da importação dos relatórios do Omie até a planilha final.',
    antesDeComecar: [
      'Exporte do Omie, em Excel e com o mês inteiro, o Painel de NFS-e e o Painel de NF-e (saída e entrada).',
      'Tenha os valores da DRE, da apuração fiscal e do total da Prefeitura.',
    ],
    tarefas: [
      {
        titulo: 'Escolher o mês do fechamento',
        passos: [
          'No menu, abra Gestão e clique em "Fechamento contábil".',
          'Use as setas "Mês anterior" e "Próximo mês" até o mês desejado.',
        ],
        resultado: 'A tela abre no mês anterior ao atual. A competência é o mês de emissão das notas.',
      },
      {
        titulo: 'Importar o painel de NFS-e e as NF-e',
        passos: [
          'No quadro "1. Relatórios do Omie", escolha o bloco "Painel de NFS-e" ou "NF-e de produtos (saída e entrada)". O texto abaixo do título diz em que menu do Omie exportar.',
          'Clique em "Importar arquivo" e escolha o arquivo Excel ou CSV.',
          'Aguarde a mensagem de sucesso. O bloco mostra a contagem importada.',
          'Faça o mesmo com o outro relatório.',
        ],
        resultado: 'O bloco ganha a etiqueta com a quantidade importada. Para trocar o arquivo, clique em "Importar de novo".',
        atencao: 'O arquivo precisa ser só do mês escolhido: se tiver notas de outro mês, aparece um erro dizendo quais meses foram encontrados. Na NF-e, o arquivo precisa ter a coluna "Tipo da NF-e". Importar de novo substitui o que já havia no mês.',
      },
      {
        titulo: 'Informar os valores obrigatórios do mês',
        passos: [
          'No quadro "2. Valores informados (obrigatórios)", preencha "Rendimento de aplicações (DRE)", "Descontos obtidos (DRE)" e "Juros e multas recebidos (DRE)". Onde houver o link "ProFin: ... · usar", clique para aceitar o valor sugerido.',
          'Preencha "Crédito de PIS (apuração fiscal)", "Crédito de COFINS (apuração fiscal)" e "Total de serviços na Prefeitura".',
          'Marque "Faturamento de serviços validado com a Prefeitura" quando tiver conferido.',
          'Se quiser, escreva uma "Observação".',
          'Clique em "Salvar valores do mês".',
        ],
        resultado: 'Aparece "Valores do mês salvos" e a etiqueta do quadro muda de "faltam N" para "completo".',
        atencao: 'Todos os campos com asterisco são obrigatórios; zero vale. Sem todos preenchidos, a planilha não é exportada.',
      },
      {
        titulo: 'Conferir o resumo e os avisos',
        passos: [
          'Leia o quadro "3. Resumo de" seguido do mês: faturamento de serviços, multas, produtos e faturamento geral.',
          'Leia os avisos da direita. Eles dizem se o total da Prefeitura bate com o faturamento de serviços, se faltam valores e quantas notas estão canceladas, manuais ou de implantação.',
        ],
        resultado: 'Você vê se o mês está pronto ou o que falta acertar.',
        atencao: 'Se a diferença para a Prefeitura for igual ao valor de uma NFS-e cancelada no Omie, confira o cancelamento no portal da Prefeitura.',
      },
      {
        titulo: 'Ajustar as notas de serviço (implantação)',
        passos: [
          'No quadro "4. NFS-e do mês", filtre por "Todas", "Implantação/SETUP", "Sem categoria" ou "Canceladas". Para achar uma nota, use "Nº, cliente ou contrato".',
          'Na coluna "Implantação", marque ou desmarque a caixa da nota.',
        ],
        resultado: 'Os totais do resumo se ajustam na hora.',
        atencao: 'Notas com retenção de impostos já vêm marcadas como implantação/setup e saem de Recorrência. A tela mostra no máximo 150 notas por vez. Notas canceladas não podem ser marcadas.',
      },
      {
        titulo: 'Acrescentar uma NFS-e que não está no painel',
        passos: [
          'No quadro "4. NFS-e do mês", clique em "Acrescentar NFS-e fora do painel".',
          'Preencha "Número da NFS-e", "Data de emissão", "Cliente", "CNPJ", "Categoria" e "Valor total (R$)". O "ISS (R$)" vazio vale 2% do valor.',
          'Marque "É nota de implantação/setup" se for o caso.',
          'Clique em "Salvar".',
          'Para remover depois, clique na lixeira da nota (só notas com a marca "manual") e confirme.',
        ],
        resultado: 'A nota entra nos totais do mês, com a marca "manual".',
        atencao: 'Use quando o total da Prefeitura mostrar que falta uma nota (por exemplo, emitida direto na Prefeitura ou importada por XML).',
      },
      {
        titulo: 'Exportar a planilha do fechamento',
        passos: [
          'Confira que o painel de NFS-e foi importado e que o quadro 2 está "completo".',
          'Clique em "Exportar planilha do fechamento" no alto da tela.',
        ],
        resultado: 'Baixa a planilha com o resumo, as NFS-e, as NF-e, a PDD, as perdas e as multas do mês.',
        atencao: 'O botão fica desligado enquanto faltar o painel de NFS-e ou algum valor obrigatório. Passe o mouse sobre ele para ver o que falta.',
      },
    ],
    dicas: [
      'O texto do topo tem atalhos para "Fechamento mensal" e "Apuração de impostos".',
      'Quem não pode editar vê os campos bloqueados e sem botões de importar.',
    ],
    cuidados: [
      'A Apuração de impostos usa os mesmos relatórios importados aqui.',
      'Multas e cancelamentos não pagam ISS; só PIS e COFINS, quando recebidas.',
    ],
    glossario: [
      ['NFS-e', 'Nota fiscal de serviço eletrônica.'],
      ['NF-e', 'Nota fiscal de produto.'],
      ['PDD', 'Provisão para devedores duvidosos.'],
      ['Implantação/SETUP', 'Nota de implantação, tratada à parte da recorrência.'],
    ],
  },

  // ───────────────────────── Apuração de impostos ─────────────────────────
  {
    slug: 'apuracao-impostos',
    titulo: 'Apuração de impostos',
    rota: '/apuracao-impostos',
    grupo: 'Gestão',
    quem: 'Disponível para administrador e analista financeiro, que preenchem os valores, ajustam as notas e exportam. Os demais perfis são levados de volta ao início ao tentar abrir a tela.',
    paraQueServe: 'Calcula ISS, ICMS (DIFAL), PIS e COFINS do mês para conferir com a Contabix, o que antes se montava na planilha "Apuração Impostos Federal_Estadual e Municipal".',
    antesDeComecar: [
      'Importe o painel de NFS-e e as NF-e de entrada e saída do mês em "Fechamento contábil": a apuração usa os mesmos relatórios.',
      'Tenha o relatório "Recebimentos – Apuração Fiscal" do Omie para as retenções.',
    ],
    tarefas: [
      {
        titulo: 'Escolher o mês e ver o resumo das guias',
        passos: [
          'No menu, abra Gestão e clique em "Apuração de impostos".',
          'Use as setas "Mês anterior" e "Próximo mês" para escolher o mês (a tela abre no mês anterior ao atual).',
          'Veja o "Prazo de envio à Contabix" ao lado do seletor.',
          'Leia os cartões "Total a recolher", "ISS (2%)", "ICMS + DIFAL" e "PIS + COFINS" e a tabela "Resumo das guias".',
        ],
        resultado: 'Você vê, por tributo, o débito, os créditos, o valor a recolher e a composição.',
        atencao: 'Sem NFS-e importadas, aparece o aviso laranja pedindo para importar em "Fechamento contábil".',
      },
      {
        titulo: 'Informar as retenções e os valores da Contabix',
        passos: [
          'No quadro "Valores informados", preencha "Retenção de PIS sofrida (cumulativo)" e "Retenção de COFINS sofrida (cumulativo)" (obrigatórios; zero vale).',
          'Quando as guias voltarem da Contabix, preencha os campos "Contabix · ISS", "Contabix · ICMS + DIFAL", "Contabix · PIS cumulativo", "Contabix · COFINS cumulativo", "Contabix · PIS não cum." e "Contabix · COFINS não cum.".',
          'Clique em "Salvar valores".',
        ],
        resultado: 'Aparece "Valores da apuração salvos". Na tabela das guias, a coluna "Diferença" compara o ProFin com a Contabix: verde para diferença pequena, amarelo e vermelho para as maiores.',
        atencao: 'Os valores da Contabix são opcionais; servem só para conferir. Confirme a competência das retenções e se são só de implantação.',
      },
      {
        titulo: 'Informar o estado dos fornecedores pendentes',
        passos: [
          'Veja se existe o quadro "Estado do fornecedor (pendente)".',
          'Em cada linha, escolha o estado na coluna "Estado".',
        ],
        resultado: 'O estado fica lembrado para os próximos meses e a nota sai da lista de pendentes.',
        atencao: 'Enquanto houver fornecedor sem estado, a exportação da planilha fica bloqueada.',
      },
      {
        titulo: 'Ajustar o DIFAL nota a nota',
        passos: [
          'No quadro "NF-e de entrada: DIFAL", escolha o filtro: "Todas", "DIFAL", "Não cobrado", "Dentro de SC", "Sem efeito" ou "Canceladas".',
          'Na linha da nota, mude o "Estado" se estiver errado.',
          'Em "Tratamento", escolha "Automático", "Cobrar DIFAL", "Não cobrado" ou "Sem efeito fiscal".',
          'Em "Interestadual", escolha "12% (padrão)", "4% (importado)" ou "7%".',
        ],
        resultado: 'O DIFAL da nota e o total do quadro se recalculam na hora.',
        atencao: 'O tratamento fica bloqueado em notas canceladas. A tela mostra no máximo 200 notas; use os filtros.',
      },
      {
        titulo: 'Cadastrar categoria de compra que não gera DIFAL',
        passos: [
          'Role até o quadro "Categorias de compra que não geram DIFAL".',
          'Preencha "Categoria (igual à do Omie)" e o "Motivo".',
          'Clique em "Adicionar".',
          'Para tirar uma regra, clique na lixeira da linha e confirme.',
        ],
        resultado: 'Aparece "Regra salva" (ou "Regra removida").',
        atencao: 'A regra vale para a nota cujas categorias estão todas na lista. Ao remover uma regra, as notas dessa categoria voltam a pagar DIFAL. Para um caso isolado, ajuste o tratamento na própria nota.',
      },
      {
        titulo: 'Ler os pontos de atenção e exportar a apuração',
        passos: [
          'Leia o quadro "Pontos de atenção para levar à Contabix".',
          'Clique em "Exportar planilha da apuração".',
        ],
        resultado: 'Baixa a planilha da apuração, com os pontos de atenção.',
        atencao: 'O botão fica desligado quando falta importar a NFS-e, faltam valores obrigatórios ou há fornecedor sem estado. Passe o mouse sobre ele para ver o motivo.',
      },
    ],
    dicas: [
      'Quem não pode editar vê os campos bloqueados.',
      'Os valores de rendimentos, descontos obtidos, juros e multas e da Prefeitura são os do Fechamento contábil.',
    ],
    cuidados: [
      'Sem NF-e de entrada importada, os créditos de PIS e COFINS vêm do que foi digitado no Fechamento contábil.',
    ],
    glossario: [
      ['DIFAL', 'Diferença de alíquota de ICMS nas compras de fora do estado (SC).'],
      ['Cumulativo / não cumulativo', 'Dois regimes de apuração de PIS e COFINS.'],
      ['Contabix', 'Escritório contábil que recebe a apuração e devolve as guias.'],
    ],
  },

  // ───────────────────────── Configurações ─────────────────────────
  {
    slug: 'configuracoes',
    titulo: 'Configurações',
    rota: '/configuracoes',
    grupo: 'Gestão',
    quem: 'Somente administrador. Os demais perfis são levados de volta ao início ao tentar abrir a tela.',
    paraQueServe: 'Reúne os parâmetros que alimentam as regras do sistema, o cadastro de usuários e perfis, a régua de cobrança e a trilha de auditoria.',
    tarefas: [
      {
        titulo: 'Alterar um parâmetro',
        passos: [
          'No menu, abra Gestão e clique em "Configurações". Fique na aba "Parâmetros".',
          'Ache o parâmetro dentro do grupo (por exemplo "Metas" ou "Encargos sobre título vencido"). O nome técnico aparece embaixo da descrição.',
          'Clique no lápis da linha ("Editar" mais o nome técnico).',
          'Digite o novo valor (use vírgula para decimais).',
          'Clique no botão de confirmar ou aperte Enter. Para desistir, clique no X ou aperte Esc.',
        ],
        resultado: 'Aparece "Parâmetro atualizado (nova versão a partir de hoje)" e a linha mostra o novo valor e a data de vigência.',
        atencao: 'Cada alteração cria uma nova versão com vigência a partir de hoje; a anterior fica no histórico. Valide encargos com o Jurídico antes de mudar. Percentuais são frações: 0,20 significa 20%.',
      },
      {
        titulo: 'Ligar ou desligar a conferência completa do Resolver o mês',
        passos: [
          'Abra "Configurações" e a aba "Parâmetros".',
          'No grupo "Faturamento (Resolver o mês e análise)", procure o parâmetro "fat_resolver_todos".',
          'Clique no lápis da linha.',
          'Digite 1 para que a fila traga todos os contratos do mês, ou 0 para trazer só os que precisam de atenção (mudança, vínculo, desconto).',
          'Confirme.',
        ],
        resultado: 'A fila do Resolver o mês passa a trazer todos os contratos (1) ou só os que precisam de atenção (0).',
        atencao: 'A ideia é deixar em 1 no primeiro período, para conferir tudo, e passar para 0 no período seguinte.',
      },
      {
        titulo: 'Definir o perfil de um usuário',
        passos: [
          'Clique na aba "Usuários e perfis".',
          'Ache o usuário pelo nome ou e-mail.',
          'Na coluna "Perfil", escolha Administrador, Analista Financeiro, CX ou Gestão / Diretoria.',
        ],
        resultado: 'Aparece "Usuário atualizado" e a linha mostra o novo perfil.',
        atencao: 'Quem entra com uma conta do domínio da empresa é criado como Gestão (somente leitura) até um administrador definir o perfil. Você não consegue mudar o seu próprio perfil.',
      },
      {
        titulo: 'Definir quem aprova descontos e isenções',
        passos: [
          'Na aba "Usuários e perfis", ache o usuário.',
          'Na coluna "Aprova concessões", escolha "Financeiro", "Diretoria" ou "Não aprova".',
        ],
        resultado: 'Aparece "Aprovador de concessões atualizado". O login passa a decidir os pedidos do seu nível em Descontos e isenções.',
        atencao: 'O Financeiro aprova e finaliza; a Diretoria aprova a dupla aprovação. O administrador conta como Financeiro. A coluna fica bloqueada para usuário desativado.',
      },
      {
        titulo: 'Desativar ou reativar um usuário',
        passos: [
          'Na aba "Usuários e perfis", ache o usuário.',
          'Na coluna "Situação", clique em "Desativar" (ou em "Reativar").',
        ],
        resultado: 'Aparece "Usuário atualizado" e o botão troca de nome.',
        atencao: 'Você não consegue desativar o seu próprio usuário.',
      },
      {
        titulo: 'Consultar a régua de cobrança',
        passos: [
          'Clique na aba "Régua de cobrança".',
          'Leia as colunas "Etapa", "Faixa" (dias de atraso) e "Ação".',
        ],
        resultado: 'Você vê as etapas da régua, pelo maior atraso do cliente. Esta aba é só de consulta.',
      },
      {
        titulo: 'Consultar a trilha de auditoria',
        passos: [
          'Clique na aba "Auditoria".',
          'Leia as colunas "Quando", "Quem", "Tabela", "Registro", "Ação" e "Depois".',
          'Passe o mouse sobre a coluna "Depois" para ver também o valor de antes.',
        ],
        resultado: 'Você vê as últimas 150 alterações em exceções, cartório, parâmetros, casos de cobrança, perfis e fechamentos, com quem fez e quando.',
        atencao: 'Quando o usuário não é encontrado, aparece um pedaço do código dele ou "sistema".',
      },
    ],
    dicas: [
      'Os parâmetros aparecem agrupados: Carteira do cliente, Encargos sobre título vencido, Metas, Assiduidade, Renovações, Pipeline de cobrança, Descontos e isenções (alçadas), PDD (saldo de partida), Risco de churn por inadimplência e Score de risco (modelo).',
      'Os limites da aba "Regras e alçadas" de Descontos e isenções vêm do grupo "Descontos e isenções (alçadas)".',
    ],
    cuidados: [
      'Mudar um parâmetro altera cálculos do sistema inteiro a partir de hoje; faça com cuidado.',
    ],
  },
]
