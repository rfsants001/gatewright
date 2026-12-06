// Two-level configuration. The gate has a GLOBAL config (~/.gatewright/config.json)
// that applies everywhere, and each project has its OWN config (<cwd>/.gatewright/
// config.json) that overrides the gate's. `resolve()` deep-merges project over gate,
// so "install LiteLLM for the gate" and "wire graphify for this project" are distinct,
// first-class scopes. Absent/malformed files degrade to an empty config (never throws).

import { homedir } from "node:os";
import { join } from "node:path";
import type { Provider } from "../../app/providers.js";
import type { ArtifactStore } from "../artifact-store/types.js";
import type { AgentProfile } from "../skills/agents.js";
import type { ModuleState } from "../integrations/modules.js";
import type { PluginProjectState } from "../plugins/types.js";

export type ConfigScope = "gate" | "project";

/** A provisioned tool recorded in config (filled by the provisioner). */
export interface PackageRecord {
  id: string;
  installedAt: string;
  version?: string;
  via?: string;
  containerId?: string;
}

export interface GatewrightConfig {
  /** Engine pre-selected in the Run composer. */
  defaultEngine?: string;
  /** Run-transcript verbosity (see src/core/run/grouping.ts Verbosity); default "medium". */
  verbosity?: "low" | "medium" | "high";
  /** Jev preferences at this scope (merged over the dedicated jev.config.json at use). */
  jev?: { enabled?: boolean; model?: string; endpoint?: string };
  /** Tools the provisioner has set up at this scope. */
  packages?: PackageRecord[];
  providers?: Provider[];
  linkedProjects?: string[];
  agents?: AgentProfile[];
  /** Pluggable modules registered at this scope. */
  modules?: ModuleState[];
  /** Per-project plugin switches (whole plugin and per item). */
  plugins?: PluginProjectState[];
}

/** A patch; a key set to `undefined` clears it from the scope. */
export type ConfigPatch = { [K in keyof GatewrightConfig]?: GatewrightConfig[K] | undefined };

/** Resolve the config file path for a scope. GATEWRIGHT_HOME overrides the gate dir (test isolation). */
export function configPath(scope: ConfigScope, cwd: string = process.cwd()): string {
  const gateHome = process.env.GATEWRIGHT_HOME ?? join(homedir(), ".gatewright");
  return scope === "gate" ? join(gateHome, "config.json") : join(cwd, ".gatewright", "config.json");
}

function mergePackages(base: PackageRecord[] | undefined, over: PackageRecord[] | undefined): PackageRecord[] | undefined {
  if (!base && !over) return undefined;
  const byId = new Map<string, PackageRecord>();
  for (const p of base ?? []) byId.set(p.id, p);
  for (const p of over ?? []) byId.set(p.id, p); // project record wins per id
  return [...byId.values()];
}

function mergeModules(base: ModuleState[] | undefined, over: ModuleState[] | undefined): ModuleState[] | undefined {
  if (!base && !over) return undefined;
  const byId = new Map<string, ModuleState>();
  for (const m of base ?? []) byId.set(m.id, m);
  for (const m of over ?? []) byId.set(m.id, m); // project record wins per id
  return [...byId.values()];
}

function mergePlugins(base: PluginProjectState[] | undefined, over: PluginProjectState[] | undefined): PluginProjectState[] | undefined {
  if (!base && !over) return undefined;
  const byId = new Map<string, PluginProjectState>();
  for (const p of base ?? []) byId.set(p.id, p);
  for (const p of over ?? []) {
    const prev = byId.get(p.id);
    // Project entry wins; item overrides merge key-wise with the project winning.
    const items = prev?.items || p.items ? { ...prev?.items, ...p.items } : undefined;
    const { items: _items, ...rest } = p;
    // Routing metadata (F4-003) survives patches that only flip switches.
    if (prev?.priority !== undefined && rest.priority === undefined) rest.priority = prev.priority;
    if (prev?.taskHints !== undefined && rest.taskHints === undefined) rest.taskHints = prev.taskHints;
    byId.set(p.id, items ? { ...rest, items } : rest);
  }
  return [...byId.values()];
}

/** Deep-merge a patch over a config (over wins). An explicit `undefined` clears the key;
 *  packages merge by id; jev merges key-wise. */
export function mergeConfig(base: GatewrightConfig, over: ConfigPatch): GatewrightConfig {
  const merged: GatewrightConfig = { ...base };
  if ("defaultEngine" in over) {
    if (over.defaultEngine === undefined) delete merged.defaultEngine;
    else merged.defaultEngine = over.defaultEngine;
  }
  if ("verbosity" in over) {
    if (over.verbosity === undefined) delete merged.verbosity;
    else merged.verbosity = over.verbosity;
  }
  if (base.jev || over.jev) merged.jev = { ...base.jev, ...over.jev };
  if (over.providers) merged.providers = [...new Map([...(base.providers ?? []), ...over.providers].map((provider) => [provider.id, provider])).values()];
  if (over.linkedProjects) merged.linkedProjects = over.linkedProjects;
  if (over.agents) merged.agents = over.agents;
  const pkgs = mergePackages(base.packages, over.packages);
  if (pkgs) merged.packages = pkgs;
  const mods = mergeModules(base.modules, over.modules);
  if (mods) merged.modules = mods;
  const plugins = mergePlugins(base.plugins, over.plugins);
  if (plugins) merged.plugins = plugins;
  return merged;
}

export class ConfigStore {
  readonly #store: ArtifactStore;
  constructor(store: ArtifactStore) {
    this.#store = store;
  }

  /** Read one scope's config, or an empty object when absent/malformed. */
  read(scope: ConfigScope, cwd: string = process.cwd()): GatewrightConfig {
    const raw = this.#store.read(configPath(scope, cwd));
    if (!raw) return {};
    try {
      const parsed = JSON.parse(raw) as GatewrightConfig;
      return parsed && typeof parsed === "object" ? parsed : {};
    } catch {
      return {};
    }
  }

  /** Persist a patch merged over the scope's current config; returns the new config. */
  write(scope: ConfigScope, patch: ConfigPatch, cwd: string = process.cwd()): GatewrightConfig {
    const next = mergeConfig(this.read(scope, cwd), patch);
    this.#store.write(configPath(scope, cwd), `${JSON.stringify(next, null, 2)}\n`);
    return next;
  }

  /** Effective config for a project: gate config with the project's overrides on top. */
  resolve(cwd: string = process.cwd()): GatewrightConfig {
    return mergeConfig(this.read("gate", cwd), this.read("project", cwd));
  }
}
