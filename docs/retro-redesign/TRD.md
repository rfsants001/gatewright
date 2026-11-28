# TRD — migração visual preservando contratos

> A referência visual e suas interações foram aprovadas em 28/11/2026; ver [APPROVAL.md](APPROVAL.md). Portar a apresentação para dados e handlers reais, preservando os contratos abaixo.

## Base inspecionada

Leitura em 28/11/2026, main em 7a3b4e9. Conferir HEAD/status novamente ao iniciar: o Claude e o usuário podem continuar em paralelo. Commits recentes relevantes: 7a3b4e9 (completação textual da proposta sem permission wall), 144a396 (link-project/Jev/Graphify estruturados), 8381963 (CLIs de assinatura na GUI), d4d2ddf (PATH da GUI). Preservar esses comportamentos.

## Mapa do código

| Responsabilidade | Arquivo(s) |
| --- | --- |
| Shell, projeto, execução, integrações, bridge e estado de seleção | desktop/renderer/app.jsx |
| Tokens/layout atuais | desktop/renderer/theme.css |
| Consumo e CostTimeline | desktop/renderer/usage.jsx |
| Agentes, composição e criação/edição de skills | desktop/renderer/library.jsx |
| Pendências e detalhes de operações | desktop/renderer/pending.jsx |
| Memória e seletor de contexto | desktop/renderer/memory.jsx |
| Mapa Graphify | desktop/renderer/codemap.jsx |
| Histórico | desktop/renderer/history.jsx |
| Ajuda e erros | desktop/renderer/help.jsx |
| Electron, build e smokes | desktop/main.mjs, desktop/build.mjs, desktop/*smoke.mjs |
| Dados e comandos do desktop | src/desktop/bridge.ts, src/app/*, src/core/* |

Não substituir app.jsx pelo home.jsx de estudo. Portar tokens e extrair componentes visuais onde isso reduz duplicação, mantendo props, handlers, IDs, chaves de projeto, estado e protocolo. IDs usados nos smokes devem continuar válidos ou ser ajustados conscientemente com a mesma cobertura.

## Referências executáveis e limites

retro-home/home.jsx é home com fixtures; retro.css é estudo, não stylesheet pronto para colar inteiro. gate-sculpture.jsx é a animação selecionada. animated-charts.jsx traz BlockConsumption e TestsVisualised; consumption-preview.jsx é série diária corrigida. Pausar, seleção e responsividade são referências comportamentais. Nunca importar as fixtures ou simuladores para produção.

constellation.jsx e crt-computer.jsx são propostas descartadas. Não usar o monitor nem copiar o vídeo Benchport. A marca foi derivada dos contornos existentes, sem imagens externas.

## Dados e gráficos

Usar usage.jsx/bridge como fonte existente. Um único estado de período alimenta resumo, distribuição, diário e detalhes. Derivar modelos e categorias do payload; não fixar Codex/Claude/Gemini ou 43/34/23%. Se agrupamento não estiver disponível, manter o gráfico atual e registrar a lacuna, sem inventar atribuição.

Separar total do período e seleção de dia. Filtro pode destacar a parcela e deve dizer claramente quando altera o escopo; hover nunca altera o total geral. Reconciliar somas conforme precisão e unidades do domínio existente: não arredondar cada registro para centavos antes de agregar microcustos. Arredondar apenas a apresentação; distribuir pixels por maior resto ou regra equivalente para fechar exatamente a capacidade visual. Expor valores exatos em texto/tabela.

Zero, desconhecido, parcial e sem registros permanecem distintos. Cache de entrada conta uma vez; preservar valores cumulativos reconciliados, proveniência, moeda e método de estimativa. Não inferir preço de assinatura a partir de tokens. Os custos de integrações atuais não representam fatura externa de SaaS. Cliques no gráfico mantêm o caminho ao contexto e tarefa originais.

## Movimento

Extrair um controle de preferência: sistema por padrão, escolha local persistida, atualização ao mudar prefers-reduced-motion. Pausa desativa apenas decoração/transições; não interrompe run, polling ou eventos reais. RAF para ASCII limitado; IntersectionObserver, visibilitychange, ResizeObserver e cleanup. Contexto Canvas indisponível deve produzir fallback estático sem quebrar a home.

A animação ASCII não usa telemetria ou requests. Preview tem timers de progresso de teste; remover esses timers na implementação. Não criar um runner no core como efeito colateral do tema.

## Contratos de segurança funcional

Manter snapshots imutáveis de agente/skills/memória do run, opt-in e isolamento user/project/run. Troca de projeto deve descartar respostas antigas. Preservar revisão ligada ao snapshot correto, cancelamento, perguntas de Flow, histórico sem custo e budget. Instalações mantêm proposta/aplicação, receita persistida, mutex, ownership e recuperação; não transformar um botão visual em shell arbitrário.

Preservar seleção de CLIs por assinatura, resolução de executáveis em GUI/packaged, verificação de hooks, MCP/harness e governança existentes. Não alterar permissões de Codex/Claude, bridge allowlist, armazenamento de credenciais ou empacotamento por necessidade estética.

## Validação

Usar os scripts existentes do package.json: npm run check; npm run test:desktop; npm run test:desktop:pending; npm run test:desktop:evolution; npm run test:desktop:responsive. Conferir seus requisitos de build e ambiente gráfico antes de executar. Isolar GATEWRIGHT_HOME/GATEWRIGHT_PROJECTS e fixtures como os smokes atuais; nenhum ensaio deve alterar o registro real do usuário ou cobrar tokens sem autorização específica.

Para mudanças puramente visuais, verificações de layout/teclado e smokes afetados são prioritários; rodar o conjunto completo no fechamento. Adicionar testes de agregação somente se mudar lógica de dados. Validar Linux de verdade; declarar Windows/macOS como não exercitados quando não houver ambiente. Não usar resultado histórico de CI como prova do novo tema.

Casos de dados: vazio, zero, desconhecido, parcial, microcustos, valor grande, nome/caminho longo, 7/30 dias, mudança de projeto durante request, logs longos e erro de bridge. Casos de layout: mínimo nativo 600×480, 780×580, 1120×860, 1440×960 e matriz atual do smoke; zoom 200% e viewport efetivo estreito. Conferir scroll real, não apenas ausência de overflow do documento.
