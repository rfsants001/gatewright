# Aprovação — direção visual Unix

Registrada em 28/11/2026. Após receber a prévia final, o usuário respondeu: “Gostei demais, atualiza os docs com tudo isso”. A aprovação contempla a home apresentada, a animação G ASCII 3D e os gráficos animados. Esta decisão encerra a seleção visual desta etapa e orienta o SDD e a implementação por fases.

## Referência aprovada

| Elemento | Decisão |
| --- | --- |
| Linguagem | Retro Unix contemporâneo: fundo quase preto, superfícies quadradas, linhas discretas, composição compacta com espaçamento legível |
| Paleta | Lima como acento principal; violeta, ciano e âmbar para categorias/estados, conforme UI-SPEC.md |
| Tipografia e ícones | Geist + IBM Plex Mono locais; Lucide, já presente no projeto |
| Marca animada | A G original extrudada em ASCII 3D; fluxos de caracteres atravessam as aberturas, com oscilação suave e profundidade |
| Alternativas encerradas | Não implementar monitor/PC, teclado/mouse ou constelação; fontes descartadas estão em retro-home/archive |
| Consumo por ferramenta | Matriz de blocos coloridos, entrada em cascata, legenda selecionável e destaque por hover/foco |
| Consumo diário | Série em SVG com barras segmentadas, total do período estável e detalhe de dia separado; 7/30 dias compartilhados entre visualizações |
| Progresso | Segmentos quadrados por arquivo/etapa e atividade discreta; falha e reexecução do estudo são referências visuais |
| Movimento | Pausa global, preferência de movimento reduzido, suspensão da decoração fora da tela/aba oculta; sem interromper tarefas reais |
| Estrutura | Preservar telas, navegação e fluxos existentes ao aplicar a nova linguagem; nenhuma imagem pronta ou layout copiado das referências |

## Artefatos da decisão

- [Home executável](../retro-home/index.html) e [captura](../retro-home/home-preview.jpg).
- [G ASCII executável](../retro-home/ascii-preview.html) e [captura](../retro-home/gate-preview.jpg).
- [Gráficos executáveis](../retro-home/charts-preview.html) e [captura](../retro-home/charts-preview.jpg).
- [Fontes, comandos e limites](../retro-home/README.md); [registro de validação](../retro-home/VALIDATION.md).

As capturas documentam a aparência; o código executável documenta movimento e interação. A responsividade foi conferida no estudo em 1280 × 900, 600 × 480 e 390 × 844. Isso não equivale ao aceite de todas as telas do renderer de produção.

## Limites e continuidade

A aprovação é de design. A migração do desktop de produção ainda precisa ser implementada e validada nas fases R0–R6. Não promover fixtures, percentuais fixos, hosts ficticiamente conectados, timers de progresso ou o cenário de 80 testes para produção. Todos os números e estados do produto devem vir dos contratos reais.

Preservar integrações de projetos/receitas como Jev e Graphify, MCP/harness, APIs/proxies e CLIs por assinatura, criação e composição de agentes/skills, memória, mapa, histórico, revisão e recuperação. Os contratos existentes e fixes recentes não são substituídos por este redesign.

Próximo passo do Claude: ler CHECKPOINT.md e CLAUDE-PROMPT.md, inventariar a base atual e criar spec/design/tasks em docs/retro-redesign/sdd/. A aprovação não marca nenhuma fase de implementação como concluída. Sonnet coordena integração/revisão; Haiku pode executar tarefas delimitadas conforme PHASES.md.
