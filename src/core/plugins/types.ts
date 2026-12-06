// Plugin model (docs/plugins/sdd/spec.md, F1). A plugin is an installable unit with a
// pinned source and some content (skills, agents, commands, MCP servers, hooks, rules).
// Installed once (machine) and switched on/off per project — as a whole and per item.
// This file is the shared contract: types only, no behaviour.

export type PluginSourceKind = "builtin" | "git" | "local" | "claude-plugin" | "npm";

export interface PluginSource {
  kind: PluginSourceKind;
  /** git/claude-plugin: repository URL; npm: package name; local: absolute path; builtin: plugin id. */
  location: string;
  /** git: 40-hex commit; npm: exact version; local/builtin: omitted. */
  ref?: string;
}

export const contentKinds = ["skill", "agent", "command", "mcp", "hook", "rule"] as const;
export type ContentKind = typeof contentKinds[number];

export interface PluginItem {
  kind: ContentKind;
  /** Stable id inside the plugin: skill/agent name, command or rule path relative to its folder without extension ("common/style"), MCP server name, hook "<event>:<index>". */
  id: string;
  /** Human name shown on the card. */
  name: string;
  description?: string;
  /** Path relative to the plugin root. */
  path: string;
}

/** Key of an item inside a plugin's per-item switches: "skill:gate-code-review". */
export type ItemKey = `${ContentKind}:${string}`;
export const itemKey = (item: Pick<PluginItem, "kind" | "id">): ItemKey => `${item.kind}:${item.id}`;

export interface PluginContent {
  items: PluginItem[];
  counts: Record<ContentKind, number>;
}

export interface PluginManifest {
  /** Lowercase slug, unique per machine: /^[a-z][a-z0-9-]{0,47}$/. */
  id: string;
  label: string;
  source: PluginSource;
  version?: string;
  license?: string;
  author?: string;
  /** Absolute path of the installed copy (builtin: the bundled folder). */
  root: string;
  content: PluginContent;
}

/** Per-project switches. Absent plugin entry = use the plugin's default (see PluginDefaults). */
export interface PluginProjectState {
  id: string;
  enabled: boolean;
  /** Only overrides; an item not listed follows the default for its kind. */
  items?: Partial<Record<ItemKey, boolean>>;
  /** Higher wins when two plugins offer the same kind of thing (orchestration, F4). */
  priority?: number;
  /** "Tipo de tarefa" this plugin should handle in this project (e.g. "vídeo"); shown in the brief (OR-04). */
  taskHints?: string[];
}

/** What an item does when the project hasn't decided: hooks never start on (PL-08). */
export const defaultItemEnabled = (kind: ContentKind): boolean => kind !== "hook";

export interface PluginLockEntry {
  id: string;
  source: PluginSource;
  version?: string;
  /** sha256 over the sorted (relative path, file sha256) list of the plugin's files. */
  contentHash: string;
  installedAt: string;
}

export interface PluginLock {
  version: 1;
  plugins: PluginLockEntry[];
}
