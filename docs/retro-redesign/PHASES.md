# Fases — execução retomável

> A seleção visual está concluída em 28/11/2026; ver [APPROVAL.md](APPROVAL.md). Todas as fases de migração abaixo permanecem não iniciadas. Começar por R0, usando o design aprovado.

Cada fase termina com evidência e atualização de CHECKPOINT.md. Estados: não iniciada, em andamento, validada ou bloqueada com causa concreta. Não marcar pronta por aparência ou por build apenas. O SDD criado pelo Claude deve decompor estas fases em tarefas pequenas com arquivos, dependências e aceite.

| Fase | Entrega | Aceite mínimo |
| --- | --- | --- |
| R0 — inventário e SDD | Conferir commits, alterações locais, telas/estados/handlers; criar spec/design/tasks do redesign e baseline visual | Matriz das seis áreas + subáreas/dialogs; nenhum fluxo omitido; plano de migração e testes explícito |
| R1 — fundações e shell | Tokens, fontes locais, Lucide, painéis, controles, navegação e preferência de movimento | Leitura/contraste/foco, cabeçalho e scroll em janela mínima; comportamento de seleção de projeto preservado |
| R2 — home | Resumo com dados reais e G ASCII; cartões e gráfico diário/blocos conforme dados disponíveis | Abrir projeto e tarefa funciona; estados vazios/erros; ASCII pausa/suspende/limpa recursos; nenhum número fictício |
| R3 — tarefas e custos | Execução, perguntas, revisão, histórico; gráficos e agrupamentos | Snapshot/histórico/cancelamento sem regressão; total estável, sem duplicar cache e sem ocultar desconhecidos |
| R4 — integrações e biblioteca | API/proxy/CLIs, receitas/instalação/recuperação, agentes e skills | Proposta text-only preservada; link-project/Jev/Graphify e hooks alcançáveis; composição e salvamento existentes funcionam |
| R5 — subáreas e detalhes | Pendências, memória, mapa, ajuda, modais e estados restantes | Ownership/revisão, CRUD/snapshot e mapa/lista/arquivo/diff intactos; teclado e scroll em todos os painéis |
| R6 — fechamento | Smokes, responsividade, acessibilidade, imagens atuais e documentação | Scripts aplicáveis passam; falhas/limites declarados; README com todas as telas e banners novos; checkpoint final |

## Regra de retomada

Após cada fase registrar: SHA base e HEAD atual; tarefas validadas; arquivos alterados; comandos e resultados com data; captura real; falhas; próxima tarefa exata. Se faltar contexto/tokens, parar entre tarefas pequenas, salvar checkpoint e deixar a próxima ação pronta. Não replanejar tudo ou refazer fase validada ao retomar.

## Orquestração econômica

Sonnet coordena arquitetura de UI, integração com estado/bridge, gráficos, revisão e aceite. Haiku pode inventariar componentes, listar seletores existentes, conferir links e scripts dos docs, ou aplicar uma mudança mecânica bem delimitada. Dar entradas e critérios pequenos; pedir respostas com arquivos/resultados/riscos. Não delegar duas escritas sobre o mesmo arquivo. Sonnet confere o diff e testes antes de integrar. Se o ambiente não oferecer subagentes/modelos, seguir sequencialmente e registrar a limitação; não simular que houve delegação.

## Publicação

Preservar trabalho local de terceiros, não incluir credenciais/configurações pessoais, vault ou .specs. Documentação versionável deste trabalho fica em docs. Seguir a autorização atual do usuário para commit/push; não inserir Co-authored-by. Capturas de README precisam mostrar produção após a migração, com dados de teste identificados e nenhum segredo.
