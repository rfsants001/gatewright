# Checkpoint — redesign Unix

Atualizado em 28/11/2026 pelo Codex. Base inspecionada: main 7a3b4e9. Nenhuma fase R0–R6 de migração de produção foi executada nesta entrega.

## Entregue nesta etapa

- Estudo executável isolado em docs/retro-home, sem alterar renderer/core de produção.
- Home com direção Unix escura, superfícies quadradas e acentos lima/violeta/ciano/âmbar.
- Marca original G extrudada em ASCII 3D, com fluxos de caracteres, pausa, movimento reduzido e suspensão fora da tela.
- Consumo em matriz de 300 blocos com legenda selecionável e replay; série diária em SVG com total estável, detalhe separado e período compartilhado ao trocar visualização.
- Estudo de verificações segmentadas com progresso, falha e reexecução simulados explicitamente. Não é executor de testes.
- PRD/TRD/UI-SPEC/fases e prompt para o Claude criar o SDD e portar o design.

## Decisões

Em 28/11/2026, o usuário aprovou a versão apresentada: home Unix, G ASCII 3D com fluxos de caracteres e gráficos animados. Leia [APPROVAL.md](APPROVAL.md). A revisão visual desta etapa está encerrada; iniciar a migração por R0. Constelação e CRT foram descartados e não devem entrar na implementação.

## Limites

Os dados do estudo são fixtures. Os demais layouts de produção ainda não foram migrados. Não houve uso de assinatura/API real, instalação de terceiros nem execução de testes do projeto pelos botões do preview. Não há novo commit/push nesta etapa. Configurações pessoais já modificadas no working tree foram preservadas.

## Próxima ação exata

Claude: ler CLAUDE-PROMPT.md, conferir git status/log/AGENTS, inventariar as telas atuais e iniciar R0 com um SDD novo deste redesign em docs/retro-redesign/sdd/. Usar os artefatos aprovados como referência; não reabrir a escolha de animação ou copiar o monitor. Preservar o trabalho funcional dos commits recentes. Reutilizar referências visuais, sem copiar fixtures ou substituir o app pelo estudo.

A evidência do preview e os comandos ficam em ../retro-home/VALIDATION.md. Atualizar este documento após cada fase de produção; não substituir os limites por uma declaração genérica de “100% funcional”.
