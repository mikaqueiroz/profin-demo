import type { Secao } from '../tipos'

/** Partes gerais do manual: como entrar, como o sistema se organiza e a rotina de cada período. */
export const SECOES_INICIO: Secao[] = [
  {
    slug: 'primeiros-passos',
    titulo: 'Primeiros passos',
    rota: '/',
    grupo: 'Começar',
    quem: 'Todos os perfis.',
    paraQueServe: 'Mostra como entrar no ProFin, como o menu está organizado, o que cada perfil pode fazer e os gestos que se repetem em todas as telas.',
    tarefas: [
      {
        titulo: 'Entrar no ProFin',
        passos: [
          'Abra o endereço do ProFin no navegador.',
          'Clique em "Entrar com Google".',
          'Escolha a sua conta Google da Prometa. Só entram contas do domínio da empresa; qualquer outro e-mail é recusado.',
          'Aguarde a tela inicial (Dashboard) carregar.',
        ],
        resultado: 'Você vê o Dashboard e, no canto inferior do menu, o seu nome e o seu perfil.',
        atencao: 'Se aparecer "Acesso de teste (e-mail e senha)", ele é só para testes. No dia a dia use sempre o Google.',
      },
      {
        titulo: 'Encontrar uma tela pelo menu',
        passos: [
          'Use o menu à esquerda. Ele está dividido em grupos: Contratos e serviços, Cobrança, Assiduidade, Faturamento e Gestão.',
          'Clique no nome da tela. A tela aberta fica destacada em azul.',
          'No celular ou em janela estreita, abra o menu pelo ícone de três linhas no topo.',
          'Se uma tela não aparece no seu menu, o seu perfil não tem acesso a ela (veja "Perfis e o que cada um pode fazer", abaixo).',
        ],
      },
      {
        titulo: 'Abrir a ficha de um cliente',
        passos: [
          'Em qualquer tela que liste clientes, clique no nome do cliente.',
          'A ficha abre numa janela lateral, com contratos, notas, histórico de cobrança e o resto do que o ProFin sabe sobre ele.',
          'Para fechar, clique fora da janela ou no botão de fechar.',
        ],
        resultado: 'Você consulta o cliente sem sair da tela em que estava.',
      },
      {
        titulo: 'Filtrar, ordenar e exportar listas para o Excel',
        passos: [
          'Use os campos de busca e os filtros no topo da lista (situação, carteira, mês, etapa etc.). Eles variam de tela para tela.',
          'Clique no título de uma coluna para ordenar, quando a coluna permitir.',
          'Clique em "Exportar" (ou "Exportar dados", em Contratos) para baixar a lista em Excel.',
          'O arquivo respeita os filtros que estavam ligados na tela.',
        ],
      },
      {
        titulo: 'Entender os avisos coloridos no topo da tela',
        passos: [
          'Faixa laranja dizendo que "O banco está desatualizado": só aparece para quem importa dados. Significa que falta rodar uma atualização do banco. Avise quem cuida do ProFin antes de continuar.',
          'Faixa laranja "Hoje é dia de analisar o faturamento" ou faixa vermelha "Análise de faturamento em atraso": aparece para quem fecha o mês e mostra quantas críticas faltam conferir. Clique nela para ir à Análise de faturamento.',
        ],
      },
    ],
    dicas: [
      'Cada tela tem, no topo, o link "Como usar esta tela", que abre direto a parte do manual dela.',
      'Quando um botão estiver cinza, passe o mouse em cima: normalmente a dica explica o que falta (por exemplo, marcar contratos na lista).',
      'Nas filas de cartões ("Resolver pendências", "Resolver o mês"), Enter passa para o próximo campo e Ctrl + Enter salva e vai para o próximo cartão.',
    ],
  },
  {
    slug: 'perfis',
    titulo: 'Perfis e o que cada um pode fazer',
    rota: '',
    grupo: 'Começar',
    quem: 'Todos os perfis. As permissões abaixo são as do sistema; só o administrador altera perfis.',
    paraQueServe: 'Explica o que o seu perfil enxerga e altera, para você saber por que um botão ou uma tela não aparece.',
    tarefas: [
      {
        titulo: 'Saber o que o seu perfil pode fazer',
        passos: [
          'Olhe o seu perfil no canto inferior do menu à esquerda (Administrador, Analista Financeiro, CX ou Gestão / Diretoria).',
          'Administrador: faz tudo, inclusive Configurações (parâmetros, usuários, régua e auditoria) e reabrir um faturamento fechado.',
          'Analista Financeiro: cobra, envia a cartório, trata renovações e descontos, importa dados do Omie, cadastra contratos, faz o cálculo de faturamento e os fechamentos. Não acessa Configurações.',
          'CX: registra contatos de cobrança, as verificações de comunicação das renovações e os pedidos de desconto ou isenção. Não importa dados nem fecha o mês.',
          'Gestão / Diretoria: só consulta. Vê os painéis e as telas, mas não altera nada.',
        ],
      },
      {
        titulo: 'Pedir uma permissão que você não tem',
        passos: [
          'Anote o nome da tela ou do botão que você precisa usar.',
          'Fale com um administrador do ProFin e peça para ele ajustar o seu perfil em Configurações, aba de usuários.',
          'Saia do ProFin e entre de novo para o menu atualizar.',
        ],
      },
    ],
    glossario: [
      ['Administrador', 'Acesso total, inclusive Configurações e reabertura de mês fechado.'],
      ['Analista Financeiro', 'Opera o dia a dia: cobrança, contratos, renovações, faturamento e fechamentos.'],
      ['CX', 'Registra o contato com o cliente e as verificações de comunicação.'],
      ['Gestão / Diretoria', 'Somente leitura.'],
    ],
  },
  {
    slug: 'rotina-do-mes',
    titulo: 'Rotina do dia e do mês',
    rota: '',
    grupo: 'Começar',
    quem: 'Analistas financeiros e administradores (a parte de cobrança diária também vale para CX).',
    paraQueServe: 'Dá a ordem em que as telas são usadas no dia a dia e no fechamento do mês, com um link para o detalhe de cada uma.',
    tarefas: [
      {
        titulo: 'Rotina diária de cobrança',
        passos: [
          'Abra o Dashboard e veja os indicadores do dia (inadimplência, metas e alertas).',
          'Vá ao "Pipeline de cobrança" e trabalhe os cartões por etapa da régua, começando pelos de maior risco ou maior valor.',
          'Registre cada contato feito com o cliente e agende o próximo contato.',
          'Confira "Notas fiscais" para achar títulos específicos, e "Cartório" e "Assessoria" para acompanhar o que já foi encaminhado.',
          'Ao fim do dia, procure no pipeline os clientes marcados como "Sem contato" e trate o que ficou para trás.',
        ],
        verTambem: ['dashboard', 'pipeline', 'notas-fiscais', 'cartorio', 'assessoria'],
      },
      {
        titulo: 'Atualizar os dados do mês (início do período)',
        passos: [
          'Entre em "Importações" e carregue os arquivos do Omie e do Opslog do período (a ordem e o que cada arquivo alimenta estão no manual dessa tela).',
          'Em "Contratos", clique em "Resolver pendências" e percorra as filas para completar o cadastro (empresas, renovação, projeto, vigência, serviços, valor e unidade).',
          'Confira "Integridade dos vínculos" para achar unidades, contratos ou empresas sem ligação correta.',
        ],
        verTambem: ['importacoes', 'contratos', 'integridade'],
      },
      {
        titulo: 'Fechar o faturamento do mês',
        passos: [
          'Entre em "Cálculo de faturamento", escolha o mês e clique em "Iniciar conferência".',
          'Clique em "Resolver o mês" e percorra os contratos e as unidades novas, um cartão de cada vez.',
          'Confira as etapas do mês (Constantes, Validação, Variáveis, Pré-notas e Cartão de Crédito) e as implantações lançadas por OS.',
          'Gere as planilhas para o Omie (contratos e ordens de serviço) e importe no Omie.',
          'Clique em "Concluir e fechar o mês". Depois de fechado, o cálculo do mês não pode mais ser editado.',
          'Confira "Análise de faturamento" e "Faturamento do mês" para ver divergências e justificar o que for preciso.',
        ],
        atencao: 'Fechar o mês é definitivo para o analista: só o administrador reabre, e com um motivo escrito.',
        verTambem: ['calculo-faturamento', 'analise-faturamento', 'faturamento-mes', 'contratos-anuais'],
      },
      {
        titulo: 'Acompanhar as renovações do mês',
        passos: [
          'Abra "Renovações de contrato" e veja os contratos com fim de prazo no mês.',
          'Na aba de alertas de prazo, trate primeiro os que estão vencidos ou críticos.',
          'Acompanhe as etapas da régua de cada renovação até o valor novo ser aplicado.',
        ],
        verTambem: ['renovacoes'],
      },
      {
        titulo: 'Fechamentos de gestão',
        passos: [
          'Em "Fechamento mensal", confira os números do período e conclua o fechamento.',
          'Quem tem permissão segue para "Fechamento contábil" e "Apuração de impostos".',
        ],
        verTambem: ['fechamento', 'fechamento-contabil', 'apuracao-impostos'],
      },
    ],
  },
]
