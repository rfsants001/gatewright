# Gatewright — redesign Unix

Atualizado em 28/11/2026. Pacote de produto e implementação para o Claude criar o SDD e executar a migração visual por fases.

A home, a **marca G original em ASCII 3D atravessada por caracteres** e os **gráficos animados** foram aprovados pelo usuário em 28/11/2026. Esta é a referência visual para a migração. As decisões estão em [APPROVAL.md](APPROVAL.md). A implementação de produção ainda usa o tema anterior. Este pacote não declara o redesign completo entregue.

## Ordem de leitura

1. [CHECKPOINT.md](CHECKPOINT.md): estado, evidências e próximo passo.
2. [PRD.md](PRD.md): resultado esperado e fluxos preservados.
3. [UI-SPEC.md](UI-SPEC.md): linguagem visual, comportamento e acessibilidade.
4. [TRD.md](TRD.md): pontos reais do código e contratos.
5. [PHASES.md](PHASES.md): entregas e critérios por fase.
6. [CLAUDE-PROMPT.md](CLAUDE-PROMPT.md): prompt pronto para retomar.

Referência executável: [../retro-home/README.md](../retro-home/README.md). Build/servidor a partir da raiz do repositório:

```sh
node docs/retro-home/build.mjs
node docs/retro-home/serve.mjs
```

Home: http://127.0.0.1:4176/ · G: http://127.0.0.1:4176/ascii-preview.html · Gráficos: http://127.0.0.1:4176/charts-preview.html

Este pacote especifica a evolução visual. Os contratos funcionais existentes continuam em [desktop-product-evolution](../desktop-product-evolution/README.md), [HANDOFF.md](../HANDOFF.md) e no código atual. Havendo divergência factual, conferir código, commits e testes antes de alterar. Não reiniciar trabalho já concluído.
