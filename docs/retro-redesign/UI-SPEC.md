# UI-SPEC — Unix contemporâneo

> Especificação da direção aprovada em 28/11/2026. A home, a G ASCII 3D e os gráficos animados são a referência de execução; ver [APPROVAL.md](APPROVAL.md). Ajustes de legibilidade, contraste e adaptação às telas existentes fazem parte da implementação.

## Direção

Superfícies quase pretas, linhas discretas, blocos geométricos, índices mono e composição arejada. Evitar brilho neon contínuo, grandes cartões arredondados, decoração em todo painel e texto minúsculo para simular terminal. Nenhuma imagem pronta, monitor, teclado, mouse, tubarão ou constelação na home final.

## Tokens iniciais

| Token | Valor | Uso |
| --- | --- | --- |
| background | #0b0e0c | Fundo |
| surface | #101411 | Painéis |
| elevated | #171d18 | Hover e superfícies elevadas |
| border | #29312a | Estrutura; não é indicador único de foco |
| text | #e4e9e1 | Texto principal |
| muted | #8f9a8e | Texto secundário, conferir contraste final |
| accent | #c7ed99 | Ação principal e seleção |
| purple | #c6a0ed | Série/categoria |
| cyan | #83c8d9 | Série/categoria |
| amber | #e9b878 | Atenção |
| error | #f19a8a | Falha, sempre acompanhada de texto/ícone |

A paleta retro substitui o tema rosa anterior nesta proposta. A marca continua sendo a G existente; a escultura é uma versão decorativa, não um novo ícone de app. Preservar ícones nativos PNG/ICO/ICNS já entregues até existir decisão explícita de atualizá-los.

Geist para títulos, corpo e controles; IBM Plex Mono para códigos, metadados, números e ASCII. Fontes locais e licenças em retro-home/assets. Corpo 14 px, controles 13–14 px, dados/tabular 12–14 px, legendas 12 px. O estudo usa metadados menores; não copiá-los literalmente para conteúdo essencial em produção. Escala de títulos 20/28/40 px com clamp; line-height de corpo 1.5.

Espaçamento 4/8/12/16/24/32/48 px. Painéis com 16–24 px internos e 16–24 px entre grupos. Raio 0–2 px em superfícies e botões; evitar sombras pesadas. Alvos usuais de pelo menos 32 px; botão só com ícone pelo menos 32 × 32, preferindo 36 px. Lucide já instalado, traço consistente 1.5–1.75 e tamanhos 16–20 px. Não usar Unicode como ícone de ação em produção.

## Composição e responsividade

Preservar navegação adaptativa existente e contexto de projeto. Desktop amplo permite duas colunas; em janela estreita, uma coluna e controles com quebra. Header pode quebrar sem esconder a ação principal. Mínimo nativo existente: 600 × 480; considerar largura efetiva menor sob zoom. Evitar alturas fixas em conteúdo, min-width implícito de grid e absolute que ampliem o documento.

Scroll vertical no main e no corpo de diálogos; cabeçalhos e rodapés não cobrem campos. Tabelas e mapa podem ter scroll local com foco e rótulo; nenhuma regra overflow:hidden no body/main para encobrir um erro. Textos e caminhos longos quebram ou têm truncamento com acesso ao valor completo.

## G em ASCII 3D

Fonte: retro-home/gate-sculpture.jsx. Extrusão dos contornos da marca, frente lima e profundidade violeta/ciano; caracteres formam as faces. Fluxos passam por trás e reaparecem nas aberturas. Movimento lento e pequena oscilação, sem giro que prejudique o reconhecimento. Região decorativa estável: não desloca os cartões quando atualiza.

Até cerca de 15 fps, DPR limitado a 2; suspender fora de tela/aba oculta, liberar RAF/observers no unmount. Respeitar prefers-reduced-motion e oferecer pausa global persistente. Pausado mostra frame completo. Sem ruído estroboscópico, áudio, dependência remota ou ligação com readiness dos hosts. Canvas decorativo aria-hidden se a marca já está identificada no cabeçalho; alternativa textual fora do desenho quando necessária.

## Gráficos e motion

- Matriz quadrada: entrada curta em cascata, cerca de 700 ms + stagger contido, uma vez por mudança de dados/período. Sem loop de preenchimento que sugira consumo contínuo fictício.
- Filtro de categoria: hover/foco temporário; clique/Enter mantém seleção; segundo clique limpa. Legenda acessível, nome/valor/percentual; total geral estável.
- Diário: barras segmentadas em SVG com escala válida para zero, centavos e valores grandes; ponto/dia por Tab e setas, Enter/Espaço seleciona. Detalhe não substitui o total.
- Etapas/testes: segmento muda quando chega evento real; reexecutar dispara ação existente, sem timer de sucesso. Não usar o setInterval/setTimeout de fixtures em produção.
- Microinterações 120–200 ms, transição de painel até 240 ms; sem animação de layout em cada token/log. Movimento reduzido elimina varredura, cascata, cursor piscante e transições dispensáveis.

## Estados e escrita

Todo bloco admite carregando, vazio, pronto, parcial, indisponível, falha e ação pendente conforme domínio. Skeleton curto e estático em movimento reduzido. Nunca mostrar “Conectado” apenas porque existe configuração; distinguir instalado, configurado e verificado. Erros indicam o que falhou, efeito e próxima ação; preservar entrada preenchida. Ações destrutivas/instalação mantêm a revisão real existente.

## Heurísticas aplicadas e aceite

Visibilidade: estado real e resultado da ação junto ao controle. Correspondência: nomes do trabalho do usuário. Controle: cancelar, voltar, fechar e recuperar conforme APIs existentes. Consistência: um padrão de painel/estado/formulário. Prevenção: validação antes de aplicar e bloqueio durante submissão. Reconhecimento: mostrar habilidades selecionadas e contexto resultante. Eficiência: atalhos existentes, filtros e teclado. Minimalismo: uma ação principal por região. Recuperação: falha clara com detalhes sob demanda. Ajuda: drawers contextuais existentes.

Medir contraste WCAG AA (4.5:1 texto normal, 3:1 texto grande/controles), foco visível sem depender de cor, leitura e zoom 200%. Diálogos preservam foco contido, Escape e retorno. Anúncios acessíveis só para transições relevantes; não anunciar cada frame ou token.
