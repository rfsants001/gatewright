# Gatewright — prévia da home Unix

Atualizado em 28/11/2026. Estudo visual executável, isolado do desktop de produção. A home, a G ASCII 3D e os gráficos animados foram aprovados pelo usuário em 28/11/2026. Este estudo é a referência visual para o Claude aplicar o tema ao app; ver [registro de aprovação](../retro-redesign/APPROVAL.md).

Na raiz do repositório, com dependências já instaladas:

```sh
node docs/retro-home/build.mjs
node docs/retro-home/serve.mjs
```

- Home: http://127.0.0.1:4176/
- G ASCII 3D: http://127.0.0.1:4176/ascii-preview.html
- Gráficos animados: http://127.0.0.1:4176/charts-preview.html

O servidor escuta apenas em 127.0.0.1:4176. Encerrar com Ctrl+C. Os bundles IIFE podem ser abertos pelos HTMLs locais; executar build antes se alterar JSX. Build usa esbuild/React/Lucide já presentes, sem dependências adicionais. Fontes locais Geist e IBM Plex Mono, com licenças em assets/.

## Fontes ativas

- home.jsx e retro.css: direção visual e interações de demonstração da home.
- gate-sculpture.jsx: contornos da marca original extrudados em ASCII 3D; fluxos de caracteres nas aberturas, pausa, frame estático em movimento reduzido e suspensão fora da tela/aba oculta.
- animated-charts.jsx: matriz proporcional de 300 blocos, categorias selecionáveis, replay e estudo de verificações por segmentos. Os testes são simulados e identificados como tal.
- consumption-preview.jsx: série diária em SVG, 7/30 dias, total fixo, seleção de dia e teclado. Trocar entre visualizações mantém período/total; valores diários somam o total em centavos nesta fixture.
- archive/: constelação e computador CRT descartados. Não portar essas alternativas para produção.

Números, disponibilidade de hosts, tarefas, progresso e diagnósticos são exemplos. Nenhuma conta real é usada; nenhum comando ou teste do projeto é disparado pelos botões. O preview não substitui os fluxos reais.

## Capturas e implementação

[Home](home-preview.jpg) · [G ASCII](gate-preview.jpg) · [Gráficos](charts-preview.jpg) · [Validação](VALIDATION.md)

Para o Claude: [pacote de produto e design](../retro-redesign/README.md) e [prompt de implementação](../retro-redesign/CLAUDE-PROMPT.md). Inclui PRD, TRD, UI-SPEC, fases e checkpoint. O Claude deve criar o SDD e aplicar o tema ao renderer existente, preservando todas as telas e dados reais.
