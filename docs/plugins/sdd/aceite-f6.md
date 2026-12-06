# Aceite F6-001: plugar ECC, HyperFrames e REA

> Executado em 06/12/2026 pelo bridge (`node gate.js bridge`, JSON lines) com `GATEWRIGHT_HOME`, `GATEWRIGHT_PROJECTS` e `HOME` descartáveis em `/tmp` e um projeto de teste em `/tmp`. Nada do setup real foi tocado, e `terminal.apply` não foi rodado em nenhum projeto. Os módulos foram compilados num diretório à parte (`tsc --outDir`, sem mexer em `dist/` nem em código-fonte). Os diretórios temporários foram removidos no fim.
> A rede foi real (GitHub e npm). A máquina é WSL2 e estava com carga (outro agente compilando e testando), então os tempos têm ruído.

## Resumo

| # | Item | Resultado |
| --- | --- | --- |
| 1 | ECC via git: propor, aplicar, ligar só ~10 skills | parcial (funciona, mas desligar em lote é inviável pela API: ~15 min) |
| 2 | HyperFrames via marketplace do Claude Code | ok (com ressalva: `owner/repo` sem `@plugin` falha com mensagem útil; propose lento) |
| 3 | REA: `npm:rea-agents` e rota local | parcial: npm detecta skill + MCP, mas o MCP do plugin **nunca chega ao host** |
| 4 | Hooks: aprovar, conflitos, `terminal.preview` | parcial: aprovação e conflitos ok; o hook do ECC não acha a raiz em runtime |
| 5 | Brief | falhou no requisito: com ECC inteiro ligado o brief colapsa tudo e deixa de nomear as skills |
| 6 | Tarefa real com `claude -p` | ok (escolheu `hyperframes`), mas a evidência é fraca (ver abaixo) |
| 7 | Limpeza | ok |

## 1. ECC via git

Entrada: `https://github.com/affaan-m/ECC`. Comando: `plugins.propose` e depois `plugins.apply`.

- O repo tem `.claude-plugin/`, então a fonte virou `claude-plugin` (`https://github.com/affaan-m/ECC#plugin=ecc`), não `git` puro. Commit fixado `4adeee67…`. Plugin `ecc` 2.2.3, licença MIT, autor Affaan Mustafa.
- Contagens do preview: **328 skills, 72 agents, 99 commands, 1 mcp (chrome-devtools), 28 hooks, 122 rules**. Batem com o README (328 / 72 / 99). O que o README não cita: 122 rules e 1 MCP.
- `hooksNeedApproval: 28`, warning "28 hook(s) vêm desligados e pedem aprovação à parte". Sem aviso de licença.
- Tempos: `propose` 6,0 a 6,4 s; `apply` 0,65 a 0,7 s; clone no disco 74 MB. `plugins.detail` do ECC: 2,1 a 3,3 s (650 itens). Aplicar a mesma proposta duas vezes é idempotente.
- Padrão após aplicar: plugin ligado, com todas as 328 skills, 72 agents, 99 commands e 122 rules ligadas, hooks desligados (`hooksPending: 28`).

**Ligar só ~10 skills.** A API tem só `plugins.item.toggle` (um item por chamada), sem "desligar tudo" nem "ligar só estes". Fiz via bridge: desliguei 318 skills uma a uma, mantendo `tdd-workflow, security-review, api-design, e2e-testing, frontend-patterns, backend-patterns, coding-standards, verification-loop, deep-research, docker-patterns`.

- Cada toggle devolve o `PluginDetail` inteiro e custou 2 a 3 s (o próprio `plugins.detail` custa 2 a 3 s). 220 toggles levaram uns 15 min com o bridge a ~110% de CPU, e o ritmo piorou perto do fim. Interrompi aos 220 e escrevi os 98 restantes direto no `.gatewright/config.json` do projeto de teste (não é um caminho de produto). Estado final confirmado pelo `plugins.detail`: `skill 10/328 on, agent 72/72, command 99/99, mcp 0/1, hook 0/28, rule 122/122`.
- Agents, commands e rules continuam todos ligados, porque o pedido era só sobre skills. Na prática o usuário também vai querer reduzir isso, e é a mesma dor.

Gaps e correções sugeridas:
- `src/desktop/plugins-bridge.ts` (e `src/core/plugins/state.ts`): adicionar toggle em lote, por exemplo `plugins.items.set { id, keys?, kind?, enabled, only? }` (um único `store.write`), e `plugins.toggle` com modo "só estes".
- `plugins.item.toggle` não deveria reconstruir e devolver o detalhe de 650 itens quando só um item mudou (o custo é do `detail`, que vale a pena cachear por hash do lock). Deve retornar só `{ key, enabled }` e deixar a tela refetchar.
- A tela (F3-002) precisa de "Desligar todas", "Ligar só as selecionadas" e filtro por tipo, senão ninguém liga 10 de 328.

## 2. HyperFrames via marketplace do Claude Code

- `heygen-com/hyperframes` (sem seletor): o marketplace tem **2 plugins** (`hyperframes`, `core-skills`) e o propose responde `Esse marketplace tem 2 plugins: hyperframes, core-skills. Escolha um com @nome (ex.: owner/repo@hyperframes).` Boa mensagem, mas só depois de 151 s de rede (clone raso de um repo de ~500 MB, com `index-pack` de 12.247 objetos).
- `heygen-com/hyperframes@hyperframes`: propose 44 s (cache quente), apply 5,8 s. Fonte `claude-plugin`, commit `65184df7…`, versão 0.10.15, Apache-2.0, **9 skills** (figma, hyperframes, hyperframes-cli, hyperframes-registry, media-use, remotion-to-hyperframes, reverse-any-video, slideshow, style-sampling), 0 agents/commands/mcp/hooks/rules, sem warnings. `core-skills` (legado) listaria 6 skills (visto no `marketplace.json`).
- Sem licença faltando, então não precisou de `confirmUnlicensed`.

Gaps: o propose de HyperFrames é lento (clone de 500 MB), sem progresso na tela e sem timeout configurável. Sugestão: `src/core/plugins/sources/claude-plugin.ts` / `git.ts` poderiam baixar só `marketplace.json` e a pasta do plugin (sparse checkout ou `git archive`/tarball do GitHub) e mostrar progresso.

## 3. REA

**`npm:rea-agents`**: propose 4,3 s, apply 1,1 s. Fonte `npm @ 7.0.0`, id `rea`, MIT. Contagens: **1 skill (reverse-engineer-anything) e 1 mcp**. Ao contrário do que se esperava, o MCP foi detectado, porque o pacote traz `.claude-plugin/plugin.json` com `mcpServers.rea` (o `.mcp.json` é que não existe; o arquivo é `mcp.json`). Esse manifest chama `node ${CLAUDE_PLUGIN_ROOT}/scripts/plugin-mcp-launcher.mjs 7.0.0` (o script está no pacote).

**Rota local** (pasta com `.mcp.json` contendo `npx -y rea-agents@latest mcp`, mais `package.json`): propose 8 ms, apply 1 s, id `rea-local`, 1 mcp. Ligado com `plugins.toggle`.

**Gap principal (bloqueante para o caso REA):** o item `mcp` de um plugin **não é gravado no host**. Com `rea`, `rea-local` e o MCP do ECC ligados, `planTerminal("claude-code")` escreve em `.mcp.json` só `gatewright`. `plugins.item.toggle` e `plugins.toggle` até respondem `needsHostReapply: true` para MCP, mas `planTerminal` só lê `managedMcpServers` (módulos `mcp-*` em `src/core/integrations/managed-mcp.ts`), nunca os itens de plugin. Pior: o brief lista "MCP servers: rea" como disponível, o que é falso. Correção sugerida: em `src/app/terminal.ts` (`planTerminal`) e `src/core/integrations/managed-mcp.ts`, mesclar os servidores dos itens `mcp` ligados dos plugins (lendo `.mcp.json`/`plugin.json` do plugin, trocando `${CLAUDE_PLUGIN_ROOT}` pela pasta instalada, com marca `gatewrightPlugin` para remoção limpa), com aprovação explícita como nos hooks, já que é comando executável.

**Colisão de nome:** `rea` (npm) e `rea-local` oferecem o MCP `rea`; o brief mostrou a regra de precedência certa (`use rea; also offered by rea-local`), mas nada impede os dois no host.

**Como plugar o REA hoje (o que existe):** a receita `npm-mcp` do `customize` (`src/app/integration-install.ts`: `npmMcpRecipe`). Rodei `applyIntegration` com `{kind:"npm-mcp", name:"rea", package:"rea-agents@7.0.0", bin:"rea-agents", args:["mcp"]}` no projeto de teste: instala em `.gatewright/integrations/rea` com `--ignore-scripts` (42 s, 44 dependências), registra o módulo `mcp-rea` e o `planTerminal` passa a escrever `rea` + `gatewright` no `.mcp.json`. Funciona, com três ressalvas:
1. Exige versão fixa (`name@x.y.z`); o dono usa `npx -y rea-agents@latest mcp`. Sem `@latest`, ele terá de reinstalar para atualizar.
2. Não é gerado pela rota determinística (`customize.build` só aceita `link-project`, `graphify`, `jev`); `npm-mcp` só sai via LLM (`customize.propose`). Sugestão: incluir `npm-mcp` em `recipeSchema` (`src/app/customize.ts`) e um formulário na tela (campos: nome, pacote, bin, args), com resolução opcional da versão mais recente do npm, como já é feito com Graphify.
3. `npm install` de 44 deps com `--ignore-scripts` pode quebrar binários nativos do REA (não testei a execução do MCP).

Observação: numa primeira tentativa o `applyIntegration` falhou com "O destino mudou" porque eu rodei um `plugins.apply` em paralelo no mesmo projeto; repetindo sozinho passou.

## 4. Hooks

- `plugins.item.toggle` sem `approve`: resposta `{ needsApproval: true, hook: { event, matcher, commands }, conflicts }`. Nada ligou. Confirmado.
- Conflito: `hook:PreToolUse:0` (Bash) lista `{kind:"gatewright", message:"mesmo evento que os gates do Gatewright: PreToolUse"}`; `Stop:*`, `PostToolUse:*` também. 20 dos 28 hooks do ECC têm conflito com os gates; os 8 sem conflito: `PostToolUseFailure` x2, `PreCompact`, `SessionStart` x2, `SessionEnd`, `UserPromptSubmit` x2.
- Aprovados com `approve: true`: `hook:PostToolUseFailure:0` (sem conflito) e `hook:PreToolUse:0` (com conflito). Os dois retornaram `needsHostReapply: true`.
- `terminal.preview` (bridge) devolve só `{path, action, summary}`: "create settings and wire 5 hook event(s)" e "create .mcp.json…". **Não mostra os hooks de plugin**, nem o item aprovado. Para ver o conteúdo usei `planTerminal(...).nextContent` direto: em `.claude/settings.json`, `PreToolUse` fica `[gate, ecc/hook:PreToolUse:0 (matcher Bash)]` e `PostToolUseFailure` fica `[ecc/hook:PostToolUseFailure:0 (^mcp__)]`, ou seja, os hooks aprovados vêm depois dos gates e com `gatewrightPlugin: "ecc/<chave>"`. Ordem correta.
- **`${CLAUDE_PLUGIN_ROOT}` resolvido? Não no caso do ECC.** O `hooks.json` do ECC não usa o literal `${CLAUDE_PLUGIN_ROOT}`: o comando é um `node -e` de 1.680 caracteres que lê `process.env.CLAUDE_PLUGIN_ROOT` (2 ocorrências) e, se vazia, procura em `~/.claude/plugins/cache/ecc/...`. O Gatewright só substitui o literal, então no settings.json o comando sai sem nenhuma referência à pasta instalada (`/plugins/ecc` não aparece) e o `CLAUDE_PLUGIN_ROOT` não é definido pelo host fora de um plugin nativo. Resultado provável: o bootstrap não acha `scripts/hooks/plugin-hook-bootstrap.js` e o hook falha em runtime (não executei o hook). Correção sugerida: em `src/core/plugins/hooks.ts` (`resolvePluginRoot`/`approvedPluginHooks`) além de trocar `${CLAUDE_PLUGIN_ROOT}`, prefixar o comando com a variável de ambiente (`CLAUDE_PLUGIN_ROOT='<pasta>' <comando>` no POSIX; `set`/`cross-env` no Windows) ou escrever `env` quando o host suportar. Um teste com o hooks.json real do ECC deveria cobrir isso.
- Sugestão para o preview: `terminal.preview` devolver a lista de hooks de plugin que serão gravados (e os pulados por host) para a tela de revisão.

## 5. Brief

`buildPluginPrompt` com tudo ligado (ecc 10 skills + 72 agents + 99 commands + 122 rules + hooks off, hyperframes, rea, rea-local, essentials):

- Versão cheia (sem teto): **30.245 caracteres**. Teto padrão `BRIEF_MAX_CHARS` = 12.000 → o `buildPluginBrief` **colapsa o brief inteiro para contagens**. Tamanho final: brief 1.650 caracteres, prompt completo (skill de orquestração + brief) 2.784 caracteres.
- Resultado colapsado: `ecc: Skills: 10, Agents: 72, Commands: 99, Rules: 122`, `hyperframes: Skills: 9`, `rea: Skills 1, MCP servers 1`, `essentials: Skills: 31`, **sem nenhum nome de skill**, apenas "use `gate.plugins` (`plugins_list`)". Os nomes só aparecem no modo cheio (`### hyperframes … - figma — …`, etc., conferido).
- Seção de precedência presente, com a colisão `rea`/`rea-local`; regras do projeto e roteamento ausentes (nada configurado).
- Falhou no requisito "o brief lista as ~10 skills do ECC, HyperFrames e REA". O colapso é tudo ou nada. O que estoura o teto são agents/commands/rules do ECC (293 itens), não as skills que o usuário escolheu.
- O MCP `gate.plugins` só existe no host depois do `terminal.apply`. Num `claude -p` sem o MCP do Gatewright carregado, a instrução "chame plugins_list" não tem como ser cumprida.
- Correção sugerida: `src/core/plugins/brief.ts` colapsar de forma gradual, não global: primeiro `rule`, depois `agent`, depois `command`, e só por último `skill`, escolhendo sempre o tipo de maior contagem até caber no teto; ou dar um orçamento por plugin. Hoje a saída do `render(plugins, rules, true)` joga fora também os plugins pequenos (HyperFrames tem 9 skills e cabe sozinho). Aproveitar para não listar rules (122 itens que o host raramente usa como "ferramenta").

## 6. Tarefa real

Comando (uma chamada por teste, `cwd` = projeto temporário):

```
GATEWRIGHT_HEADLESS=1 claude -p "Qual skill do brief você usaria para criar um vídeo curto? Responda só o nome." \
  --model haiku --append-system-prompt "$(cat brief.txt)" --max-turns 3 --output-format json
```

- Execução 1 (homedir real, só para ter autenticação): resposta `hyperframes`, custo US$ 0,0116, 1 turno, 11 s.
- Execução 2 (`--disable-slash-commands --setting-sources project`, para que as skills reais do dono não contaminem): resposta `hyperframes`, US$ 0,0066, 1 turno.
- Escolheu uma skill do HyperFrames. **Ressalva:** o nome da skill (`hyperframes`) é igual ao id do plugin e aparece no brief colapsado como título `### hyperframes`, então a resposta não prova que ele leu a lista de skills; ele poderia ter acertado só pelo título e pela descrição do plugin. Com o brief completo, uma pergunta mais fina (ex.: "legendas animadas") seria um teste melhor. Não foi feito para manter o custo mínimo. O Claude Code rodou sem o MCP do Gatewright (nada aplicado ao projeto de teste).

## 7. Limpeza

Removidos `/tmp/gw-f6-home-*`, `/tmp/gw-f6-proj-*`, `/tmp/gw-f6-rea-*`, o clone `hfsrc` e o build à parte. Sobraram diretórios `/tmp/gw-plugin-*` (staging de propose); parte vem de propostas minhas que nunca foram aplicadas nem canceladas (processo encerrado) e parte de outros testes. Gap menor: `proposeInstall` deixa pasta temporária se o processo morre antes de `cancelInstall`/`applyInstall` (limpar no start ou ao expirar o TTL).

## Gaps, em ordem de impacto

1. **MCP de plugin não chega ao host** (`src/app/terminal.ts`, `src/core/integrations/managed-mcp.ts`). O brief anuncia um servidor que não está conectado.
2. **Brief colapsa tudo quando o ECC está ligado** (`src/core/plugins/brief.ts`): as skills escolhidas não são nomeadas. Colapsar por tipo, rules/agents/commands primeiro.
3. **Hooks do ECC dependem de `CLAUDE_PLUGIN_ROOT` no ambiente** e o Gatewright só troca o literal `${CLAUDE_PLUGIN_ROOT}` (`src/core/plugins/hooks.ts`). Injetar a variável no comando.
4. **Sem toggle em lote**: 318 toggles ≈ 15 min, e cada um recalcula o detalhe de 650 itens (`plugins.item.toggle`, `plugins-bridge.ts`). Criar `plugins.items.set` e não recomputar o detalhe inteiro.
5. **REA via receita** exige versão fixa e só nasce de LLM: adicionar `npm-mcp` ao `recipeSchema` e aceitar resolver a versão atual.
6. **Instalação de marketplace grande é lenta** (HyperFrames: 44 a 151 s, repo de ~500 MB), sem progresso. Usar tarball/sparse checkout.
7. `terminal.preview` não mostra os hooks de plugin que serão gravados.
