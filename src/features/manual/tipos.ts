// Formato do manual do ProFin (fica dentro da plataforma, em /manual). Cada tela do menu é uma Secao; cada coisa que se faz nela é uma Tarefa com passos numerados.

/** Print de tela mostrado logo abaixo de um passo. O arquivo fica em public/manual-img/<arquivo> (ex.: "pipeline/quadro.jpg"). */
export interface Imagem {
  /** Número do passo (começa em 1) abaixo do qual a imagem aparece. */
  passo: number
  /** Caminho dentro de public/manual-img. */
  arquivo: string
  /** Texto curto sob a imagem (também serve de descrição para leitores de tela). */
  legenda: string
}

/** Uma coisa que o usuário faz na tela, do começo ao fim. */
export interface Tarefa {
  /** Começa com verbo: "Registrar um contato", "Mover um cartão de etapa". */
  titulo: string
  /** Passos curtos e na ordem. Os nomes de botões, abas e campos vão entre aspas, exatamente como aparecem na tela. */
  passos: string[]
  /** O que se vê quando deu certo (uma frase). */
  resultado?: string
  /** Atenção específica desta tarefa (o que não dá para desfazer, o que depende de outra tela). */
  atencao?: string
  /** Prints de tela, cada um ligado a um passo. */
  imagens?: Imagem[]
  /** Telas do manual que detalham esta tarefa (slugs), mostradas como links "Ver também". */
  verTambem?: string[]
}

export interface Secao {
  /** Identificador na URL: /manual/pipeline. Só letras minúsculas, números e hífen. */
  slug: string
  /** Nome da tela como está no menu. */
  titulo: string
  /** Rota da tela no ProFin (ex.: "/pipeline"), para o botão "Abrir esta tela". Vazio se não houver tela. */
  rota: string
  /** Grupo do menu: "Início", "Contratos e serviços", "Cobrança", "Assiduidade", "Faturamento", "Gestão". */
  grupo: string
  /** Quem enxerga e quem altera (perfis administrador, analista financeiro, CX, gestão/diretoria). */
  quem: string
  /** Para que serve a tela, em 1 ou 2 frases. */
  paraQueServe: string
  /** O que precisa estar pronto antes (opcional). */
  antesDeComecar?: string[]
  tarefas: Tarefa[]
  /** Dicas de uso (atalhos, filtros, exportação). */
  dicas?: string[]
  /** Cuidados: o que não se desfaz, regras de negócio que surpreendem. */
  cuidados?: string[]
  /** Termos da tela explicados: [termo, significado]. */
  glossario?: Array<[string, string]>
}
