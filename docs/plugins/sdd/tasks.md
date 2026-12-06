# SDD · Gatewright totalmente plugável — Tasks

> Spec: [spec.md](spec.md). Cada tarefa = 1 commit Conventional, direto na `main`, sem Co-Authored-By. UI só com tokens do tema âmbar. Marcar `[x]` só com evidência.

## F1 — Modelo de plugin e estado por projeto

- [x] **F1-001** Tipos `Plugin`, `PluginContent`, `PluginSource` e estado por projeto estendendo `ModuleRegistry` (PL-03/09). *Done when:* unit liga/desliga plugin e item; config antiga continua válida.
- [x] **F1-002** Detecção de conteúdo por layout (SKILL.md, agentes, commands, `.mcp.json`, hooks, `.claude-plugin/`) (§2). *Done when:* fixture no formato do ECC e de plugin do Claude Code contados certo.
- [x] **F1-003** `plugins.lock` com hash do conteúdo e status "modificado" (PL-04/§5). *Done when:* reinstalar gera o mesmo lock; editar arquivo marca modificado.
- [x] **F1-004** gatewright-essentials como plugin builtin; catálogo lê só o que está ligado mais `_system` (PL-01). *Done when:* desligar essentials tira as 31 skills do catálogo e do MCP; `_system` continua.

  - 03/12: F1 entregue (aee55ea, 2a09968, 912c5fe e o commit da F1-004). Ids de rule/command = caminho relativo sem extensão (ECC tem nomes repetidos). Essentials ligado por padrão até decidir o PL-02. Sem MCP prompts registrados, o servidor não anuncia a capacidade de prompts.

## F2 — Fontes e revisão

- [x] **F2-001** Fonte `git` fixada em commit (reaproveita `git-project`) + `local` (PL-05). *Done when:* e2e com repo git de teste local: propor → revisar (contagem) → aplicar → lock.
- [x] **F2-002** Atualização com diff de conteúdo e remoção por posse (PL-06/07). *Done when:* commit novo gera plano com itens novos/removidos; remover não toca em nada de outro plugin.
- [x] **F2-003** Fonte `claude-plugin` (lê `plugin.json`/`marketplace.json`) e `npm` (PL-05). *Done when:* fixture de plugin do Claude Code instalada e contada.
- [x] **F2-004** Migrar Graphify, Jev, MCPs gerenciados e provedores para cards (PL-03). *Done when:* projeto com a config atual mostra os cards certos, sem reinstalar nada.

- [x] **F2-005** Jev configurável e instalável pelo Gatewright (JV-01..07): detecção de Ollama/LM Studio no núcleo, modelo por lista, "Instalar Ollama e baixar modelo" pelo Configurar automaticamente (`ollama pull`), configuração no card (endpoint, modelo, orçamento, tempo limite) e botão Testar. *Done when:* projeto sem Ollama instala e configura o Jev só pela UI; com Ollama rodando, o card detecta e lista os modelos; Testar mostra veredito e latência.

  - 03/12: F2 entregue. Fontes: git (link do GitHub com commit, branch ou sem nada → fixa o commit), pasta local, marketplace de plugin do Claude (`owner/repo@plugin`) e npm (`npm:nome@versão`, integridade conferida, sem scripts). Plugin sem licença só com confirmação. Jev: painel em Integrações (detecta, lista modelos, instala Ollama + modelo, testa). Pendências: Testar do Jev não fala com LM Studio (só formato Ollama); endpoint padrão `localhost` vs detectado `127.0.0.1`; `checkUpdates` de marketplace em monorepo pode avisar sem mudança no plugin.

## F3 — Cards na UI

- [x] **F3-001** Integrações → Plugins: grade de cards com interruptor acessível (CA-01/02/06). *Done when:* smoke responsivo com 3 cards até 360×640; interruptor por teclado.
- [x] **F3-002** Detalhes: conteúdo por tipo com interruptor por item e busca, atualizar, remover (CA-03/04). *Done when:* ligar 10 de 300 skills de fixture reflete no catálogo e no MCP.
- [x] **F3-003** "Adicionar plugin" com campo único (link, npm, caminho, nome) usando `known-tools` (CA-05). *Done when:* link do GitHub cai na revisão com contagem.

  - 06/12: F3 entregue (d9b1ea2 backend, f1fdc0f tela); smoke do Electron no CI cobre os cards e o diálogo de Detalhes.

## F4 — Orquestração

- [x] **F4-001** `brief.ts` determinístico com teto e precedência (OR-02/05). *Done when:* mesma entrada gera o mesmo texto; empate resolvido pela regra.
- [x] **F4-002** Skill `_system/orchestrate-plugins` + brief no system prompt das execuções (OR-01/03a). *Done when:* execução com 2 plugins ligados recebe o brief; desligado não aparece.
- [x] **F4-003** Regras por projeto (`.gatewright/rules/plugins.md` + prioridade no estado), editáveis no card (OR-04). *Done when:* regra "vídeo → HyperFrames" aparece no brief.
- [x] **F4-004** MCP `gate.plugins` + `gate://plugins` + `plugins_list`; revisão do brief no journal (OR-03b/06). *Done when:* Claude Code externo lê o brief pelo MCP; custos agrupam por plugin.

  - 06/12: F4 entregue (df59d7e brief/skill/MCP, 9e3e650 regras e prioridade). Após o aceite, o brief passou a encolher por partes e manter os nomes das skills (8a3f2c5).

## F5 — Hooks de plugin

- [x] **F5-001** Aprovação por hook e detecção de conflito com os gates e entre plugins (PL-08). *Done when:* hook do ECC no mesmo evento de um gate aparece como conflito; nada liga sem aprovar.

  - 06/12: F5 entregue (44d0fb6). Claude Code testado de verdade aceitando o marcador `gatewrightPlugin` e rodando o hook. Hooks rodam com `CLAUDE_PLUGIN_ROOT` definido (9cd5258). OpenCode não suporta hook de comando.

## F6 — Aceite

- [x] **F6-001** Plugar ECC (git), HyperFrames (plugin do Claude Code) e REA (MCP) num projeto real; ligar só parte do ECC; uma tarefa usa a skill que o brief indica. *Done when:* checklist com evidência registrado.
  - 06/12: aceite real em [aceite-f6.md](aceite-f6.md). Lacunas corrigidas: MCP de plugin chega nos hosts e hooks recebem CLAUDE_PLUGIN_ROOT (9cd5258), brief mantém nomes de skill e ações em lote (8a3f2c5), REA sem IA, marketplace em segundos e limpeza de staging (a07ddef). Ainda pendente: o `update.ts` de marketplace faz fetch completo (lento em repo grande).
