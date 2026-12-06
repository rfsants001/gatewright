# Contrato do bridge para a tela de plugins (F3)

> Escrito em 06/12/2026 para as duas frentes da F3 trabalharem em paralelo: o backend implementa estes métodos e a tela consome exatamente estes formatos. Todos recebem `cwd` do projeto aberto (o guard `assertProject` vale). Erros seguem o padrão do bridge (`{ error, errorCode?, fix? }`) com mensagens em pt-BR.

## Tipos

```ts
// src/core/plugins/cards.ts (já existe)
interface PluginCard {
  id: string; label: string;
  kind: "plugin" | "mcp" | "package" | "provider" | "jev";
  origin: string; version?: string; license?: string;
  counts?: Record<ContentKind, number>;
  enabled: boolean; canToggle: boolean;
}

interface PluginCardView extends PluginCard {
  updateAvailable?: { current: string; latest: string };   // preenchido por plugins.updates
  lockStatus?: "ok" | "modified" | "missing" | "builtin"; // só kind "plugin"
  hooksPending?: number;                                  // hooks do plugin ainda desligados (aguardando aprovação, F5)
}

interface PluginDetail {
  card: PluginCardView;
  author?: string;
  source: PluginSource;           // types.ts
  items: {
    kind: ContentKind; id: string; key: ItemKey; name: string; description?: string; enabled: boolean;
    // só hooks (F5, PL-08):
    hook?: { event: string; matcher?: string; commands: string[] };   // comandos como no hooks.json (${CLAUDE_PLUGIN_ROOT} sem resolver)
    conflicts?: { kind: "gatewright" | "plugin"; event: string; matcher?: string; message: string }[]; // o que aprovar este hook colidiria
  }[];
  canRemove: boolean;             // false para builtin e para cards que não são kind "plugin"
}
```

## Métodos

| Método | Parâmetros | Retorno |
| --- | --- | --- |
| `plugins.list` | `{ cwd }` | `{ cards: PluginCardView[] }`, rápido e sem rede (sem `updateAvailable`) |
| `plugins.updates` | `{ cwd }` | `{ updates: { id, current, latest }[] }`; pode ser lento (git ls-remote, npm); falha de rede vira lista vazia |
| `plugins.detail` | `{ cwd, id }` | `PluginDetail`; só para `kind: "plugin"` (os outros respondem erro "Sem detalhes para este tipo") |
| `plugins.toggle` | `{ cwd, id, enabled }` | `{ cards: PluginCardView[], needsHostReapply: boolean }`. kind `plugin` → state.setPluginEnabled; `mcp` → ModuleRegistry.setEnabled; `jev` → liga/desliga o Jev (mesma regra do `jev.save`); `canToggle: false` → erro |
| `plugins.item.toggle` | `{ cwd, id, key, enabled, approve? }` | `{ item: { key, enabled }, counts, needsHostReapply }` (resposta leve: `counts` = itens ligados por tipo; a tela atualiza o estado local em vez de recarregar o detalhe). **Hook (F5/PL-08):** ligar exige `approve: true`. Sem ele nada muda e a resposta é `{ needsApproval: true, hook: { event, matcher?, commands }, conflicts }`; a tela mostra os comandos e os conflitos e, confirmado, repete a chamada com `approve: true` (resposta com `needsHostReapply: true`). Desligar nunca pede aprovação. Hook sem comando executável = erro "Este hook não tem comando para executar." |
| `plugins.items.set` | `{ cwd, id, changes?: Record<ItemKey, boolean>, preset?: "all-off" \| "all-on" \| "only", keys?: ItemKey[], kind? }` | `{ counts, changed, needsHostReapply }`. Troca em lote com **uma** escrita de config. Ou `changes` explícito, ou `preset`: `all-off` desliga tudo, `all-on` liga tudo, `only` liga só `keys` e desliga o resto; `kind` restringe o preset a um tipo (ex.: só skills). **Hooks nunca são ligados por preset nem por `changes`** (só desligam); ligar hook continua só por `plugins.item.toggle` com aprovação. `changed` = itens cujo estado de fato mudou. `needsHostReapply` só se um MCP/hook mudou. |
| `plugins.propose` | `{ cwd, input }` | Uma de: `{ kind: "plugin", revision, preview: InstallPreview }` (install.ts) ou `{ kind: "recipe", revision, change, plan }` quando o `input` é uma ferramenta conhecida (ex.: Graphify, via `recognizedChange`), registrada no mesmo mapa de propostas do `customize.propose` |
| `plugins.apply` | `{ cwd, revision, confirmUnlicensed? }` | `{ id, cards }` para plugin. Receita: a tela usa o `customize.apply` que já existe |
| `plugins.update.propose` | `{ cwd, id, target? }` | `{ revision, preview: UpdatePreview }` (update.ts) |
| `plugins.update.apply` | `{ cwd, revision, confirmUnlicensed? }` | `{ cards }` |
| `plugins.remove.propose` | `{ cwd, id }` | `{ revision, preview: RemovePreview }` (remove.ts) |
| `plugins.remove.apply` | `{ cwd, revision }` | `{ cards }` |
| `plugins.rules.get` | `{ cwd }` | `{ text, maxChars }`: conteúdo de `.gatewright/rules/plugins.md` (vazio se não existe), `maxChars` = 4000 |
| `plugins.rules.save` | `{ cwd, text }` | `{ text, maxChars }`; escrita atômica; acima do limite = erro pt-BR "As regras passam do limite…" (F4-003, OR-04) |
| `plugins.priority.set` | `{ cwd, id, priority }` | `PluginDetail` atualizado. `priority` inteiro de -100 a 100, gravado no estado do plugin; maior vence uma colisão (OR-05) |
| `plugins.hints.set` | `{ cwd, id, hints: string[] }` | `PluginDetail` atualizado. Dicas "tipo de tarefa → usar este plugin" (ex.: "vídeo"); aparam espaços, sem vazias nem repetidas, no máximo 10, até 60 caracteres cada; aparecem no brief em "Roteamento por tipo de tarefa" |

`PluginDetail` ganha `priority: number` e `hints: string[]` (estado do projeto) para o bloco "Como usar" do diálogo Detalhes.

`needsHostReapply`: true quando a mudança afeta servidores MCP ou hooks de um host já conectado. A tela mostra "Reaplique a conexão do terminal" com link para Integrações → Diagnóstico da conexão.

Todos os métodos entram no allowlist de `desktop/main.mjs` e em `methodFeature` (`src/core/env/features.ts`, feature `integrations`). Instalar, atualizar e remover pelo bridge também bloqueiam enquanto houver tarefa rodando ("Encerre a tarefa antes…"), como `customize.apply`.

## Hooks de plugin (F5, PL-08)

- Nenhum hook liga sozinho. Aprovar = interruptor do item (`hook:<Evento>:<índice>`) ligado pela chamada com `approve: true`.
- **Conflitos** (`src/core/plugins/hooks.ts`, `hookConflicts`): (a) hook de plugin num evento que os gates do Gatewright já usam (`PreToolUse`, `PostToolUse`, `Stop`, `SubagentStop`) → `mesmo evento que os gates do Gatewright: <evento>` (os gates sempre rodam e vêm primeiro; plugin não os desliga nem os substitui); (b) dois plugins diferentes no mesmo evento com matchers que se sobrepõem (vazio e `*` pegam tudo; `A|B` compara as alternativas). Dois hooks do mesmo plugin nunca contam. A ordem entre plugins é a da lista de instalados; o host roda hooks do mesmo evento em paralelo, então a saída para um conflito é desligar um dos dois.
- **Escrita no host** (ao reaplicar a conexão do terminal, `planTerminal`): hooks aprovados de plugins ligados entram depois dos hooks dos gates, com `${CLAUDE_PLUGIN_ROOT}` trocado pela pasta instalada do plugin. Desligar o item ou o plugin remove na próxima aplicação. Hooks escritos à mão nunca são tocados.

| Host | Suporte | Como é marcado |
| --- | --- | --- |
| Claude Code | Todos os eventos do hooks.json, com matcher | grupo com `"gatewrightPlugin": "<plugin>/<chave>"` em `.claude/settings.json` |
| Codex | `PreToolUse`, `PostToolUse`, `Stop`, `SubagentStop` (os que o Gatewright já escreve), com `matcher` | dentro do bloco gerenciado do `config.toml`, com comentário `# plugin <id>/<chave>`; o bloco inteiro é regravado |
| Gemini CLI | `PreToolUse`→`BeforeTool`, `PostToolUse`→`AfterTool`, `Stop`→`AfterAgent`, com matcher | `name: "gatewright-plugin:<plugin>/<chave>"` |
| OpenCode | Não suportado: os hooks dele são um plugin JS gerado que só liga nos gates, sem bloco de comando de shell | — |

Eventos que o host não suporta ficam de fora (o item continua aprovado, mas não é escrito). `hooks` do tipo diferente de `command` (ex.: `prompt`) são ignorados.
