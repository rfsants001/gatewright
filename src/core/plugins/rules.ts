// Per-project plugin routing (docs/plugins/sdd/spec.md, OR-04): free-text rules in
// `.gatewright/rules/plugins.md` plus structured priority and task hints in the plugin state.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { FileArtifactStore } from "../artifact-store/artifact-store.js";
import { ConfigStore } from "../config/config-store.js";
import { defaultEnabledFor, pluginById } from "./registry.js";
import type { StateOptions } from "./state.js";

export const RULES_FILE = join(".gatewright", "rules", "plugins.md");
export const PLUGIN_RULES_MAX_CHARS = 4_000;
export const PRIORITY_MIN = -100;
export const PRIORITY_MAX = 100;
export const HINTS_MAX = 10;
export const HINT_MAX_CHARS = 60;

const ID_RE = /^[a-z][a-z0-9-]{0,47}$/;

export interface PluginRules { text: string; maxChars: number }

export function readPluginRules(cwd: string): PluginRules {
  const file = join(cwd, RULES_FILE);
  let text = "";
  if (existsSync(file)) {
    try { text = readFileSync(file, "utf8"); } catch { /* unreadable: treat as empty */ }
  }
  return { text, maxChars: PLUGIN_RULES_MAX_CHARS };
}

export function writePluginRules(cwd: string, text: string): PluginRules {
  if (text.length > PLUGIN_RULES_MAX_CHARS) {
    throw new Error(`As regras passam do limite: ${text.length} de ${PLUGIN_RULES_MAX_CHARS} caracteres.`);
  }
  new FileArtifactStore().write(join(cwd, RULES_FILE), text);
  return { text, maxChars: PLUGIN_RULES_MAX_CHARS };
}

function checkId(id: string): void {
  if (!ID_RE.test(id)) throw new Error(`Id de plugin inválido: "${id}".`);
}

function currentEnabled(cwd: string, id: string, store: ConfigStore, scope: "project" | "gate"): boolean {
  const own = store.read(scope, cwd).plugins?.find((p) => p.id === id);
  if (own) return own.enabled;
  const manifest = pluginById(id);
  return manifest ? defaultEnabledFor(manifest) : true;
}

export function setPluginPriority(cwd: string, id: string, priority: number, opts: StateOptions = {}): void {
  checkId(id);
  if (!Number.isInteger(priority) || priority < PRIORITY_MIN || priority > PRIORITY_MAX) {
    throw new Error(`A prioridade deve ser um número inteiro de ${PRIORITY_MIN} a ${PRIORITY_MAX}.`);
  }
  const store = opts.store ?? new ConfigStore(new FileArtifactStore());
  const scope = opts.scope ?? "project";
  store.write(scope, { plugins: [{ id, enabled: currentEnabled(cwd, id, store, scope), priority }] }, cwd);
}

/** Trims, drops empties and duplicates; throws (pt-BR) over the limits. */
export function normalizeHints(hints: string[]): string[] {
  const clean = [...new Set(hints.map((h) => h.replace(/\s+/g, " ").trim()).filter(Boolean))];
  if (clean.length > HINTS_MAX) throw new Error(`No máximo ${HINTS_MAX} tipos de tarefa por plugin.`);
  const long = clean.find((h) => h.length > HINT_MAX_CHARS);
  if (long) throw new Error(`Cada tipo de tarefa tem no máximo ${HINT_MAX_CHARS} caracteres: "${long.slice(0, 20)}…".`);
  return clean;
}

export function setPluginTaskHints(cwd: string, id: string, hints: string[], opts: StateOptions = {}): string[] {
  checkId(id);
  const clean = normalizeHints(hints);
  const store = opts.store ?? new ConfigStore(new FileArtifactStore());
  const scope = opts.scope ?? "project";
  store.write(scope, { plugins: [{ id, enabled: currentEnabled(cwd, id, store, scope), taskHints: clean }] }, cwd);
  return clean;
}
