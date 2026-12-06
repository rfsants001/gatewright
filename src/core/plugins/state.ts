// Per-project plugin switches, persisted in the two-level config (config-store `plugins`).

import { FileArtifactStore } from "../artifact-store/artifact-store.js";
import { ConfigStore, configPath, type ConfigScope } from "../config/config-store.js";
import { defaultItemEnabled, itemKey, type ItemKey, type PluginItem, type PluginManifest, type PluginProjectState } from "./types.js";

export interface StateOptions {
  scope?: ConfigScope;
  store?: ConfigStore;
}

const ID_RE = /^[a-z][a-z0-9-]{0,47}$/;
const KEY_RE = /^(skill|agent|command|mcp|hook|rule):[A-Za-z0-9][A-Za-z0-9._:\/@-]{0,127}$/;

const defaultStore = (): ConfigStore => new ConfigStore(new FileArtifactStore());

function checkId(id: string): void {
  if (!ID_RE.test(id)) throw new Error(`Id de plugin inválido: "${id}".`);
}

/** Effective (gate + project) plugin states for a project. */
export function pluginStates(cwd: string, store: ConfigStore = defaultStore()): PluginProjectState[] {
  return store.resolve(cwd).plugins ?? [];
}

export function setPluginEnabled(cwd: string, id: string, enabled: boolean, opts: StateOptions = {}): PluginProjectState[] {
  checkId(id);
  const store = opts.store ?? defaultStore();
  // Patch carries no `items`, so existing item overrides are preserved by the id merge.
  return store.write(opts.scope ?? "project", { plugins: [{ id, enabled }] }, cwd).plugins ?? [];
}

export function setItemEnabled(cwd: string, id: string, key: ItemKey, enabled: boolean, opts: StateOptions = {}): PluginProjectState[] {
  checkId(id);
  if (!KEY_RE.test(key)) throw new Error(`Chave de item inválida: "${key}".`);
  const store = opts.store ?? defaultStore();
  const scope = opts.scope ?? "project";
  const current = store.read(scope, cwd).plugins?.find((p) => p.id === id);
  return store.write(scope, { plugins: [{ id, enabled: current?.enabled ?? true, items: { [key]: enabled } }] }, cwd).plugins ?? [];
}

/** Many item switches in one config write (bulk presets). */
export function setItemsEnabled(cwd: string, id: string, changes: Record<ItemKey, boolean>, opts: StateOptions = {}): PluginProjectState[] {
  checkId(id);
  for (const key of Object.keys(changes)) if (!KEY_RE.test(key)) throw new Error(`Chave de item inválida: "${key}".`);
  const store = opts.store ?? defaultStore();
  const scope = opts.scope ?? "project";
  const current = store.read(scope, cwd).plugins?.find((p) => p.id === id);
  return store.write(scope, { plugins: [{ id, enabled: current?.enabled ?? true, items: { ...changes } }] }, cwd).plugins ?? [];
}

export function isPluginEnabled(state: PluginProjectState | undefined, defaultEnabled: boolean): boolean {
  return state ? state.enabled : defaultEnabled;
}

export function isItemEnabled(item: PluginItem, state: PluginProjectState | undefined, defaultEnabled: boolean): boolean {
  if (!isPluginEnabled(state, defaultEnabled)) return false;
  return state?.items?.[itemKey(item)] ?? defaultItemEnabled(item.kind);
}

export function enabledItems(manifest: PluginManifest, state: PluginProjectState | undefined, defaultEnabled: boolean): PluginItem[] {
  return manifest.content.items.filter((item) => isItemEnabled(item, state, defaultEnabled));
}

/** Drops a plugin's switches (enabled flag and item overrides) from one scope of a project's config. */
export function clearPluginState(cwd: string, id: string, scope: ConfigScope = "project"): void {
  checkId(id);
  const artifacts = new FileArtifactStore();
  const file = configPath(scope, cwd);
  const store = new ConfigStore(artifacts);
  const current = store.read(scope, cwd);
  if (!current.plugins?.some((p) => p.id === id)) return;
  const next = { ...current, plugins: current.plugins.filter((p) => p.id !== id) };
  artifacts.write(file, `${JSON.stringify(next, null, 2)}\n`);
}
