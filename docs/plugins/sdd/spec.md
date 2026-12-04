# SDD · Gatewright totalmente plugável — Spec

> Criada em 03/12/2026. Status: **proposta, aguardando aprovação**. Nenhum código desta spec foi implementado.
> Origem: conversa de 03/12. A ideia inicial era trocar as skills próprias pelas do [ECC](https://github.com/affaan-m/ECC) (MIT, 328 skills, 72 agentes, 99 commands, hooks, memória e segurança). Decisão: em vez de trocar, o Gatewright passa a ter **núcleo enxuto e tudo plugável**. Cada integração vira um **card com liga/desliga por projeto**, e as regras internas do Gatewright **orquestram** o uso do que está ligado.
> Visual: segue o **tema retrô âmbar** (`desktop/renderer/theme.css`, commit `c21bf09`). Só tokens e classes existentes, sem cor nova.
> Base existente reaproveitada: `ModuleRegistry`/`ModuleState` (`src/core/integrations/modules.ts`, já com `enabled`), `SkillStateStore`, `managed-mcp`, o fluxo propor → revisar → aplicar das Integrações e a receita `git-project`.

## 1. Objetivo

1. **Núcleo enxuto.** O Gatewright traz só o que precisa pra funcionar: gates, MCP, memória, journal e as skills internas de sistema (`skills/_system/`). Nenhuma skill, agente ou command de usuário vem fixo.
2. **Tudo é plugin.** ECC, HyperFrames, REA, Graphify, Jev, um provedor, um MCP ou as nossas 31 skills atuais (que viram o plugin **gatewright-essentials**) entram e saem pelo mesmo mecanismo.
3. **Card com liga/desliga por projeto.** Cada plugin instalado aparece como um card no layout âmbar. Desligado, ele não tem efeito nenhum.
4. **Orquestração pelo Gatewright.** As regras internas decidem *como* usar o que está ligado (quando, em que ordem, quem ganha quando dois fazem a mesma coisa), e o host recebe isso pronto. Você só liga e desliga.

## 2. Conceitos

| Conceito | Definição |
| --- | --- |
| **Plugin** | Uma unidade instalável com origem, versão fixada e conteúdo. Estende `ModuleState` com `kind: "plugin"` (ou adapta os módulos existentes, ver PL-03). |
| **Fonte** | De onde o plugin vem: `git` (repo + commit), `npm` (pacote@versão), `claude-plugin` (marketplace de plugin do Claude Code), `local` (pasta), `builtin` (gatewright-essentials). |
| **Conteúdo** | O que o plugin traz: `skills`, `agents`, `commands`, `mcp` (servidores), `hooks`, `rules` (texto de orientação). Detectado pelo layout de pastas (padrão SKILL.md e plugin do Claude Code) ou declarado num manifesto. |
| **Lock** | `.gatewright/plugins.lock`: fonte, versão/commit, hash do conteúdo e data. Reinstalar dá o mesmo resultado. |
| **Estado no projeto** | Ligado/desligado por plugin **e** por item (ex.: 12 das 328 skills do ECC). Fica em `.gatewright/config.json` (escopo projeto) ou global (`~/.gatewright`). |
| **Brief de plugins** | Texto curto e determinístico que o orquestrador monta a partir do que está ligado: o que cada plugin oferece, quando usar e as regras de precedência. Vai pro host em cada execução e pelo MCP. |

## 3. Requisitos

### 3.1 Núcleo e plugins (PL)

- **PL-01** Núcleo sem conteúdo de usuário. As 31 skills de `skills/gate-*` saem do núcleo e viram o plugin `gatewright-essentials` (fonte `builtin`, mesmo conteúdo e créditos do `NOTICE.md`). As `_system/` continuam no núcleo e não aparecem como plugin.
- **PL-02** Instalação nova começa **(decisão em aberto, §8)** vazia, com sugestões, ou com `gatewright-essentials` ligado.
- **PL-03** Integrações atuais viram plugins sem quebrar configs: Graphify, Jev, advisors, MCPs gerenciados e provedores passam a aparecer como cards. A migração é por leitura (o que já está em `config.json` vira card); a escrita antiga continua válida.
- **PL-04** Instalar um plugin passa pela revisão de sempre. O plano mostra fonte, commit/versão, contagem do conteúdo (ex.: "328 skills · 72 agentes · 99 commands · 4 hooks · 2 MCP"), o que entra ligado por padrão e os hooks pedindo aprovação à parte (PL-08).
- **PL-05** Fontes suportadas, em ordem de entrega: `git` (fixado em commit, reaproveitando `git-project`), `local`, `claude-plugin` (lê `.claude-plugin/plugin.json`/`marketplace.json`), `npm`.
- **PL-06** Atualizar = novo plano com o diff do conteúdo (itens novos, removidos e alterados) e revisão. Nada atualiza sozinho. O card mostra "atualização disponível" quando a fonte tem commit/versão mais novo.
- **PL-07** Remover um plugin apaga só o que ele instalou (regra de posse que já existe) e desliga as referências no projeto.
- **PL-08** **Hooks de plugin nunca ligam sozinhos.** Cada hook precisa de aprovação explícita. O Gatewright detecta **conflito**: dois plugins (ou um plugin e os gates do próprio Gatewright) no mesmo evento do mesmo host. Ele mostra o conflito no card e exige escolher ordem ou desligar um deles. Os gates do Gatewright sempre rodam e não podem ser desligados por plugin.
- **PL-09** Escopo: plugin instalado **globalmente** (uma vez na máquina) e **ligado por projeto**. Instalar no projeto também é possível, pra fixar a versão no repositório.
- **PL-10** Créditos e licença: o card e o `NOTICE` gerado mostram licença e autor de cada plugin. Plugin sem licença pede confirmação antes de instalar.

### 3.2 Cards com liga/desliga (CA)

- **CA-01** **Integrações → Plugins**: grade de cards, um por plugin, no layout âmbar (`surface`, `panel-heading`, `badge`, `tag`, `actions`; nada de cor nova).
- **CA-02** Card: nome, origem (tag "Git · ECC @ 1a2b3c4", "Builtin", "MCP"), licença, contagem do conteúdo em badges, estado (ligado, desligado, com conflito, atualização disponível) e um **interruptor** acessível (`role="switch"`, `aria-checked`, foco visível, Espaço/Enter).
- **CA-03** **Detalhes** do card: lista do conteúdo por tipo com interruptor por item, busca (pro ECC com 328 skills), hooks com aprovação, versão, "Atualizar", "Remover" e a regra de uso do plugin (OR-04).
- **CA-04** Desligar tem efeito imediato e reversível: some do catálogo de Skills e Agentes, dos prompts MCP, do seletor de agentes em Tarefas e da config dos hosts (MCP/hook) na próxima aplicação. A UI avisa quando é preciso reaplicar a conexão do host.
- **CA-05** "Adicionar plugin": um campo único que aceita link do GitHub, pacote npm, caminho local ou nome conhecido. Reaproveita o reconhecimento de link que já existe (`known-tools.ts`) e cai na revisão (PL-04).
- **CA-06** Funciona nos tamanhos do smoke responsivo (até 360×640): a grade quebra em uma coluna e os interruptores mantêm área de toque.

### 3.3 Orquestração (OR)

- **OR-01** Skill interna nova `skills/_system/orchestrate-plugins/SKILL.md`. Ela descreve ao host **como** usar os plugins ligados: consultar o brief, preferir o plugin indicado pra cada tipo de tarefa, não usar item desligado, respeitar a precedência e pedir ao humano quando houver empate.
- **OR-02** **Brief de plugins** (`src/core/plugins/brief.ts`), montado de forma determinística a partir do que está ligado. Por plugin: nome, para que serve e quando usar (vem do `description`/`triggers` das skills, da descrição das ferramentas MCP e da regra do plugin). Por fim, a tabela de precedência. Teto de tamanho, com resumo por plugin quando passar.
- **OR-03** Entrega do brief: (a) nas execuções do Gatewright, junto do system prompt (como já acontece com skills e agentes); (b) para hosts externos, como prompt MCP `gate.plugins` e resource `gate://plugins`.
- **OR-04** **Regras de uso** editáveis por projeto em `.gatewright/rules/plugins.md` (texto) mais metadados estruturados no estado do plugin: `prioridade` por tipo de tarefa (ex.: "vídeo → HyperFrames", "engenharia reversa → REA", "revisão de código → ECC/code-review antes de essentials"). O card mostra e edita isso.
- **OR-05** Precedência quando dois plugins oferecem o mesmo tipo (duas skills de code-review): a regra explícita vence, depois a prioridade do plugin, depois o mais específico. O brief diz qual usar. Os gates (secret-guard, plan-gate, proportion) continuam valendo **por cima** de qualquer plugin.
- **OR-06** O brief é auditável: cada execução grava no journal a revisão do brief usada, pra saber depois quais plugins estavam ligados naquela tarefa (e somar com Custos por plugin, que já existe).

### 3.4 Jev configurável e instalável pelo Gatewright (JV)

> Fix pedido em 03/12/2026. Hoje o Jev só é ligado por um formulário em "Adicionar integração", com endereço e modelo digitados à mão. Não detecta o Ollama nem o LM Studio rodando, não instala o Ollama nem o modelo, e depois de ligado não tem onde configurar. Na Saúde das conexões ele aparece sem ação.

- **JV-01** O Jev vira um **card de plugin** (núcleo, provedor interno) com liga/desliga por projeto, como os outros (CA-02).
- **JV-02** **Detectar** sozinho um endpoint local rodando (Ollama `127.0.0.1:11434`, LM Studio `127.0.0.1:1234`), com a mesma lógica de `scripts/jev/detect.py` portada para o núcleo (sem depender de Python). O card mostra o que achou e sugere usar.
- **JV-03** **Modelo por lista**: dropdown preenchido pelo endpoint escolhido (reaproveita `models.list` / `GET /models`), com "Outro…" para digitar.
- **JV-04** **Instalar pelo Gatewright** quando não houver endpoint: botão "Instalar Ollama e baixar modelo" que abre o **Configurar automaticamente** (receita `ollama` da E2) com um passo a mais `ollama pull <modelo>`, com o modelo sugerido pelo hardware detectado (`hardware.ts`) e editável. Tudo passa pela revisão.
- **JV-05** **Configurar depois de ligado**: no card, endpoint, modelo, orçamento por feature (`proportion-gate`, `completion`, `quality`) e tempo limite, salvos na config do Jev que já existe (o que hoje só se faz por `configure_jev` no MCP ou pelos scripts).
- **JV-06** **Testar**: botão que faz uma consulta de verdade ao Jev e mostra o veredito (approve/discard/abstain), a latência e o erro legível quando falhar. Usa a mensagem clara de provedor ("nada está ouvindo…"). Substitui o item sem ação na Saúde das conexões.
- **JV-07** Desligar o Jev volta os gates para o modo determinístico na hora; nenhum gate passa a depender dele (continua só consultivo).

## 4. Design (resumo)

```
fonte (git/npm/plugin/local/builtin) ─► instalar (revisão) ─► ~/.gatewright/plugins/<id>@<rev>/
                                                           └► plugins.lock
estado no projeto (config.json): { plugins: [{ id, enabled, items: { "skill:x": false }, rules, priority }] }
                         │
       ┌─────────────────┼──────────────────────────────┐
catálogo (skills/agentes)   MCP (prompts, gate.plugins)    hosts (mcp/hook na aplicação)
                         │
              orquestrador → brief → system prompt das execuções + gate://plugins
```

- `src/core/plugins/`: `source.ts` (resolver/instalar por fonte), `content.ts` (detectar o conteúdo pelo layout ou manifesto), `lock.ts`, `state.ts` (liga/desliga por projeto, estende `ModuleRegistry`), `hooks.ts` (aprovação e conflito), `brief.ts` (orquestração).
- `skills-query`/`gate-catalog` passam a ler do conjunto **ligado** (núcleo `_system` + plugins ligados) em vez da pasta `skills/` fixa.
- Bridge: `plugins.list`, `plugins.propose` (adicionar e atualizar), `plugins.apply`, `plugins.toggle {id, item?, enabled}`, `plugins.rules.save`, `plugins.remove`.
- MCP: `plugins_list` (leitura) e prompt `gate.plugins`. Instalar e ligar pelo MCP segue as duas fases (propor → confirm), como `integrate_tool`.

## 5. Segurança

- Nada instala, atualiza ou liga hook sem revisão. Cada hook é aprovado à parte.
- Fonte fixada em commit/versão; o lock tem o hash do conteúdo, e conteúdo alterado fora do Gatewright aparece como "modificado".
- Conteúdo de plugin é dado: o texto de skill e de regra entra como instrução pro host só quando o plugin está ligado, e nunca muda o que os gates decidem.
- Plugin desligado não roda código nem expõe nada.

## 6. Matriz REQ → teste

| REQ | Teste |
| --- | --- |
| PL-01/03 | essentials como plugin builtin com as 31 skills; config antiga lida como cards sem perda |
| PL-04/05/06/07 | git fixado em commit (repo de teste local); plano com contagem e diff na atualização; remoção só do que é seu |
| PL-08 | hook de plugin desligado até aprovar; conflito detectado com os gates e entre plugins |
| CA-01..06 | smoke responsivo com 3 cards (essentials, um git e um MCP), interruptor por teclado, detalhes com busca |
| JV-01..07 | detecção com servidor fake em 11434/1234; modelos via `/models`; plano do Configurar automaticamente com `ollama pull`; teste com advisor fake (approve/abstain/erro); desligar não muda decisão de gate |
| OR-01..06 | brief determinístico (mesma entrada → mesmo texto), precedência, teto de tamanho, `gate.plugins` no MCP, revisão do brief no journal |
| Aceite manual | plugar ECC (git), HyperFrames (plugin do Claude Code) e REA (MCP); ligar 10 skills do ECC; tarefa usa a skill indicada pelo brief |

## 7. Fora de escopo

- Loja/marketplace público do Gatewright.
- Executar código arbitrário de plugin dentro do Gatewright (plugin só traz conteúdo, MCP e hooks para o host).
- Sincronizar plugins entre máquinas.

## 8. Decisões em aberto

- [ ] Instalação nova: **vazia com sugestões** (recomendado; deixa claro que tudo é plugável) ou com `gatewright-essentials` ligado?
- [ ] O ECC tem segurança e memória próprias (AgentShield/GateGuard, memory vault): ficam como plugin opcional ao lado dos gates, ou só como referência para melhorar os nossos? Recomendado: plugin opcional, com conflito de hooks detectado (PL-08).
- [ ] Escopo padrão de instalação: global (recomendado) ou por projeto.
