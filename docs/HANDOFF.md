# Retomar o Gatewright

> Redesign aprovado em 28/11/2026: [pacote Unix](retro-redesign/README.md) com home, G ASCII 3D e gráficos animados aprovados. Essa é a direção visual da próxima migração; paleta e protótipos anteriores são históricos. Preservar os contratos e fluxos funcionais deste documento. A migração de produção ainda não começou; o Claude retoma pelo checkpoint do novo pacote.

> Continuação 22/11: responsividade corrigida e README renovado com 13 banners reais. Retomar por [RESPONSIVE-ACCEPTANCE.md](desktop-product-evolution/RESPONSIVE-ACCEPTANCE.md); o smoke `test:desktop:responsive` cobre 84 combinações. O mínimo de janela é 600 × 480. Não reverter a navegação adaptativa nem esconder o overflow do main para mascarar regressões.

Atualizado em 21/11/2026. A continuação após main 1ac6388 concluiu P2-004b e P4–P7 da evolução do desktop.

Comece em [CHECKPOINT.md](desktop-product-evolution/CHECKPOINT.md), [sdd/tasks.md](desktop-product-evolution/sdd/tasks.md) e [TRD.md](desktop-product-evolution/TRD.md#contratos-entregues). Confira git status/log e o CI antes de alterar. Não reinicie as fases já concluídas.

Memória tem versões, isolamento, seleção explícita e snapshot imutável no run/Flow. O histórico de tarefas independe de custo. O mapa lê e gera Graphify, relaciona Git e abre arquivo/diff com contenção canônica. Custos compartilham período e agrupam por agente, provedor, tarefa e integração, preservando origem/desconhecido. A instalação compartilha receitas, reporters e mutex entre desktop/MCP; a recuperação verifica propriedade e versão antes de remover. Ajuda usa dialog modal nativo.

A evidência e os comandos estão no [registro de validação](desktop-product-evolution/screens/validation-2026-11-21/README.md). O ensaio Electron executa um provedor HTTP local de teste e confere contexto recebido e histórico original após editar/reiniciar. Graphify 0.9.114 foi instalado, gerou código e foi removido por sua operação em diretórios temporários.

O Claude acrescentou os pacotes instaláveis e o diário de dogfooding nos commits `1f7792c` e `537470f`. A continuação Codex entrega escrita governada, verificação de hooks, MCP obrigatório, Flow/revisão/cancelamento e correção de cache/modelo. A logo atual está nos formatos PNG, ICO e ICNS, na janela e no atalho Linux. Leia [CODEX-PARITY.md](desktop-product-evolution/CODEX-PARITY.md) para os contratos e o aceite restante. Além desse pacote, a visão completa ainda exige tool calling/MCP na execução direta por API/proxy (hoje textual), telemetria de terminais externos, preços/conversão extensíveis, assinatura e atualização dos pacotes. Validar também hosts e serviços autenticados quando disponíveis, sem afirmar que assinaturas/proxies de terceiros já foram testados. Inicialização multiplataforma está no CI; fluxos completos desta entrega foram ensaiados no Linux. Operação antiga sem prova de propriedade não é removida automaticamente. Consulte os limites no checkpoint.

Documentos em docs/desktop-product-evolution, commits sem Co-authored-by. .specs e vault permanecem fora dos commits.
