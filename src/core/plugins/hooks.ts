// Plugin hooks (spec PL-08): parsing of `hooks/hooks.json`, conflict detection and the list of
// approved hooks a host connection must carry. A hook never runs until the person approves it
// (state item switch `hook:<Event>:<index>`); the Gatewright gates always run and cannot be overridden.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { installedPlugins, defaultEnabledFor } from "./registry.js";
import { isItemEnabled, pluginStates } from "./state.js";
import { itemKey, type ItemKey, type PluginManifest, type PluginProjectState } from "./types.js";

/** Host events the Gatewright gates always occupy (config-writers HOOK_EVENTS). */
export const GATE_EVENTS = ["PreToolUse", "PostToolUse", "Stop", "SubagentStop"] as const;

export interface PluginHookSpec {
  pluginId: string;
  /** Item id inside the plugin: `<Event>:<index>`. */
  id: string;
  key: ItemKey;
  event: string;
  matcher?: string;
  /** Shell commands, with `${CLAUDE_PLUGIN_ROOT}` still as written in hooks.json. */
  commands: string[];
  timeout?: number;
}

/** A hook ready to be written into a host config (command placeholders resolved). */
export interface ManagedPluginHook {
  pluginId: string;
  key: ItemKey;
  event: string;
  matcher?: string;
  commands: string[];
}

export interface HookRef { pluginId: string; key: ItemKey }

export interface HookConflict {
  kind: "gatewright" | "plugin";
  event: string;
  matcher?: string;
  /** The plugin hooks involved (one for a gate conflict, two for plugin x plugin). */
  hooks: HookRef[];
  message: string;
}

const PLACEHOLDER = /\$\{CLAUDE_PLUGIN_ROOT\}|\$CLAUDE_PLUGIN_ROOT\b/g;

export function resolvePluginRoot(command: string, root: string): string {
  return command.replace(PLACEHOLDER, () => root);
}

const shellQuote = (value: string): string => `'${value.replace(/'/g, `'\\''`)}'`;

/**
 * Makes `CLAUDE_PLUGIN_ROOT` visible to a hook command (plugins like ECC read it from the
 * environment, not from the literal placeholder). POSIX: `CLAUDE_PLUGIN_ROOT='<root>' <cmd>`
 * (an `export` for compound commands, so it reaches every part); win32: the `set "VAR=..." &&`
 * form also used for ELECTRON_RUN_AS_NODE in gate-bin.
 */
export function withPluginRootEnv(command: string, root: string, platform: NodeJS.Platform = process.platform): string {
  if (platform === "win32") return `set "CLAUDE_PLUGIN_ROOT=${root.replace(/"/g, "")}" && ${command}`;
  const compound = /&&|\|\||;|\n/.test(command);
  return compound ? `export CLAUDE_PLUGIN_ROOT=${shellQuote(root)} && ${command}` : `CLAUDE_PLUGIN_ROOT=${shellQuote(root)} ${command}`;
}

/** Every hook offered by a plugin (hooks.json, Claude Code format), aligned with detectContent's ids. */
export function pluginHookSpecs(manifest: PluginManifest): PluginHookSpec[] {
  const file = join(manifest.root, "hooks", "hooks.json");
  if (!existsSync(file)) return [];
  let hooks: unknown;
  try {
    hooks = (JSON.parse(readFileSync(file, "utf8")) as { hooks?: unknown }).hooks;
  } catch {
    return [];
  }
  if (!hooks || typeof hooks !== "object" || Array.isArray(hooks)) return [];
  const out: PluginHookSpec[] = [];
  for (const [event, entries] of Object.entries(hooks)) {
    if (!Array.isArray(entries)) continue;
    entries.forEach((entry: unknown, index) => {
      if (!entry || typeof entry !== "object") return;
      const { matcher, hooks: list } = entry as { matcher?: unknown; hooks?: unknown };
      const commands: string[] = [];
      let timeout: number | undefined;
      for (const h of Array.isArray(list) ? list : []) {
        const { type, command, timeout: t } = (h ?? {}) as { type?: unknown; command?: unknown; timeout?: unknown };
        if ((type === undefined || type === "command") && typeof command === "string" && command.trim()) {
          commands.push(command.trim());
          if (typeof t === "number" && t > 0) timeout = Math.max(timeout ?? 0, t);
        }
      }
      const id = `${event}:${index}`;
      out.push({
        pluginId: manifest.id, id, key: `hook:${id}`, event, commands,
        ...(typeof matcher === "string" && matcher ? { matcher } : {}),
        ...(timeout !== undefined ? { timeout } : {}),
      });
    });
  }
  return out;
}

const isWildcard = (m: string | undefined): boolean => !m || m === "*" || m === ".*";
const alternatives = (m: string): string[] => m.split("|").map((a) => a.trim()).filter(Boolean);

/** Whether two tool-name matchers can fire on the same tool. Conservative: unsure counts as overlap only when a literal fits. */
export function matchersOverlap(a: string | undefined, b: string | undefined): boolean {
  if (isWildcard(a) || isWildcard(b)) return true;
  const left = alternatives(a!);
  const right = alternatives(b!);
  const fits = (pattern: string, literal: string): boolean => {
    if (pattern === literal) return true;
    try { return new RegExp(`^(?:${pattern})$`).test(literal); } catch { return false; }
  };
  return left.some((x) => right.some((y) => fits(x, y) || fits(y, x)));
}

interface Located { spec: PluginHookSpec; manifest: PluginManifest }

function locate(cwd: string): { manifests: PluginManifest[]; states: PluginProjectState[] } {
  return { manifests: installedPlugins(), states: pluginStates(cwd) };
}

function approvedSpecs(manifests: PluginManifest[], states: PluginProjectState[]): Located[] {
  const out: Located[] = [];
  for (const manifest of manifests) {
    const state = states.find((s) => s.id === manifest.id);
    const dflt = defaultEnabledFor(manifest);
    const items = new Map(manifest.content.items.filter((i) => i.kind === "hook").map((i) => [itemKey(i), i]));
    for (const spec of pluginHookSpecs(manifest)) {
      const item = items.get(spec.key);
      if (item && isItemEnabled(item, state, dflt) && spec.commands.length) out.push({ spec, manifest });
    }
  }
  return out;
}

/** Approved hooks of enabled plugins, with `${CLAUDE_PLUGIN_ROOT}` resolved, in registry order. */
export function approvedPluginHooks(cwd: string): ManagedPluginHook[] {
  const { manifests, states } = locate(cwd);
  return approvedSpecs(manifests, states).map(({ spec, manifest }) => ({
    pluginId: spec.pluginId, key: spec.key, event: spec.event,
    ...(spec.matcher !== undefined ? { matcher: spec.matcher } : {}),
    commands: spec.commands.map((c) => withPluginRootEnv(resolvePluginRoot(c, manifest.root), manifest.root)),
  }));
}

const where = (event: string, matcher: string | undefined): string => (matcher ? `${event} (${matcher})` : event);

/**
 * Conflicts among the approved hooks (plus `candidate`, an unapproved one being considered):
 * (a) a plugin hook on an event the Gatewright gates already use; (b) two different plugins
 * hooking the same event with overlapping matchers.
 */
export function hookConflicts(cwd: string, opts: { candidate?: HookRef } = {}): HookConflict[] {
  const { manifests, states } = locate(cwd);
  const set = approvedSpecs(manifests, states).map((l) => l.spec);
  const { candidate } = opts;
  if (candidate && !set.some((s) => s.pluginId === candidate.pluginId && s.key === candidate.key)) {
    const manifest = manifests.find((m) => m.id === candidate.pluginId);
    const spec = manifest && pluginHookSpecs(manifest).find((s) => s.key === candidate.key);
    if (spec) set.push(spec);
  }
  const conflicts: HookConflict[] = [];
  for (const spec of set) {
    if ((GATE_EVENTS as readonly string[]).includes(spec.event)) {
      conflicts.push({
        kind: "gatewright", event: spec.event, ...(spec.matcher !== undefined ? { matcher: spec.matcher } : {}),
        hooks: [{ pluginId: spec.pluginId, key: spec.key }],
        message: `mesmo evento que os gates do Gatewright: ${spec.event}`,
      });
    }
  }
  set.forEach((a, i) => set.slice(i + 1).forEach((b) => {
    if (a.pluginId === b.pluginId || a.event !== b.event || !matchersOverlap(a.matcher, b.matcher)) return;
    conflicts.push({
      kind: "plugin", event: a.event, ...(a.matcher !== undefined ? { matcher: a.matcher } : {}),
      hooks: [{ pluginId: a.pluginId, key: a.key }, { pluginId: b.pluginId, key: b.key }],
      message: `${a.pluginId} e ${b.pluginId} no mesmo evento: ${where(a.event, a.matcher)}`,
    });
  }));
  return conflicts;
}

/** What approving one hook would collide with (only conflicts that involve it). */
export function conflictsForHook(cwd: string, ref: HookRef): HookConflict[] {
  return hookConflicts(cwd, { candidate: ref })
    .filter((c) => c.hooks.some((h) => h.pluginId === ref.pluginId && h.key === ref.key));
}
