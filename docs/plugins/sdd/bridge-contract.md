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
  items: { kind: ContentKind; id: string; key: ItemKey; name: string; description?: string; enabled: boolean }[];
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
| `plugins.item.toggle` | `{ cwd, id, key, enabled }` | `{ detail: PluginDetail, needsHostReapply: boolean }`. Liga um hook = erro "Hooks são aprovados na F5" por enquanto |
| `plugins.propose` | `{ cwd, input }` | Uma de: `{ kind: "plugin", revision, preview: InstallPreview }` (install.ts) ou `{ kind: "recipe", revision, change, plan }` quando o `input` é uma ferramenta conhecida (ex.: Graphify, via `recognizedChange`), registrada no mesmo mapa de propostas do `customize.propose` |
| `plugins.apply` | `{ cwd, revision, confirmUnlicensed? }` | `{ id, cards }` para plugin. Receita: a tela usa o `customize.apply` que já existe |
| `plugins.update.propose` | `{ cwd, id, target? }` | `{ revision, preview: UpdatePreview }` (update.ts) |
| `plugins.update.apply` | `{ cwd, revision, confirmUnlicensed? }` | `{ cards }` |
| `plugins.remove.propose` | `{ cwd, id }` | `{ revision, preview: RemovePreview }` (remove.ts) |
| `plugins.remove.apply` | `{ cwd, revision }` | `{ cards }` |

`needsHostReapply`: true quando a mudança afeta servidores MCP ou hooks de um host já conectado. A tela mostra "Reaplique a conexão do terminal" com link para Integrações → Diagnóstico da conexão.

Todos os métodos entram no allowlist de `desktop/main.mjs` e em `methodFeature` (`src/core/env/features.ts`, feature `integrations`). Instalar, atualizar e remover pelo bridge também bloqueiam enquanto houver tarefa rodando ("Encerre a tarefa antes…"), como `customize.apply`.
