// Config writers — compute a WritePlan (pure, no disk) then apply it safely.
// Merges never clobber unrelated keys; an unparseable existing file becomes a noop
// (so we never destroy a file we can't understand); apply backs up before writing.

import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { ManagedPluginHook } from "../plugins/hooks.js";
import { gateHookCommand, gateServeInvocation, isGateHookCommand } from "./gate-bin.js";

export type WriteAction = "create" | "merge" | "noop";

export interface WritePlan {
  path: string;
  action: WriteAction;
  /** One-line human summary of the change. */
  summary: string;
  /** Lines describing what changes (for the preview). */
  preview: string[];
  /** Content to write when action !== "noop". */
  nextContent: string;
  blocked?: boolean;
}

type Json = Record<string, unknown>;

function readJson(path: string): { ok: true; value: Json } | { ok: false } | { absent: true } {
  if (!existsSync(path)) return { absent: true };
  try {
    return { ok: true, value: JSON.parse(readFileSync(path, "utf8")) as Json };
  } catch {
    return { ok: false };
  }
}

function serialize(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}

function unparseableNoop(path: string, what: string): WritePlan {
  return { path, action: "noop", blocked: true, summary: `${what}: existing file is not valid JSON — skipped`, preview: [`! ${path} left untouched (unparseable)`], nextContent: "" };
}

const HOOK_EVENTS = ["PreToolUse", "PostToolUse", "Stop", "SubagentStop"] as const;

interface HookGroup {
  matcher?: string;
  /** Present on groups Gatewright wrote for an approved plugin hook: "<plugin id>/<item key>". */
  gatewrightPlugin?: string;
  hooks?: { type?: string; command?: string }[];
}

/** Marker of a managed plugin group, so it can be found and removed without touching hand-written ones. */
export const PLUGIN_HOOK_MARKER = "gatewrightPlugin";
const isPluginGroup = (group: HookGroup): boolean => typeof group?.[PLUGIN_HOOK_MARKER] === "string";

function pluginGroup(hook: ManagedPluginHook): HookGroup {
  return {
    ...(hook.matcher ? { matcher: hook.matcher } : {}),
    [PLUGIN_HOOK_MARKER]: `${hook.pluginId}/${hook.key}`,
    hooks: hook.commands.map((command) => ({ type: "command", command })),
  };
}

function groupHasGateHook(group: HookGroup): boolean {
  return Array.isArray(group.hooks) && group.hooks.some((h) => isGateHookCommand(h.command));
}

/**
 * Ensure every lifecycle event runs our hook, using an absolute invocation that works
 * without `gate` on PATH. Normalizes: any existing gate-hook entry (bare or absolute)
 * is replaced with the current correct command, so a stale `gate hook` gets upgraded.
 *
 * `pluginHooks` (approved plugin hooks) are written after the gate hook of their event, in
 * groups carrying PLUGIN_HOOK_MARKER. Passing the list (even empty) makes it authoritative:
 * marked groups no longer in it are removed. Omitting it leaves marked groups as they are.
 * Groups without the marker (hand-written) are never touched.
 */
export function planHooks(settingsPath: string, force = false, pluginHooks?: ManagedPluginHook[]): WritePlan {
  const read = readJson(settingsPath);
  if ("ok" in read && !read.ok) return unparseableNoop(settingsPath, "hooks");

  const base: Json = "value" in read ? read.value : {};
  const hooks = { ...((base["hooks"] as Record<string, unknown>) ?? {}) };
  const command = gateHookCommand();
  const changed: string[] = [];
  const pluginLines: string[] = [];

  const events: string[] = [...HOOK_EVENTS];
  if (pluginHooks) {
    for (const event of [...Object.keys(hooks), ...pluginHooks.map((h) => h.event)]) if (!events.includes(event)) events.push(event);
  }
  for (const event of events) {
    const isGate = (HOOK_EVENTS as readonly string[]).includes(event);
    const groups = Array.isArray(hooks[event]) ? (hooks[event] as HookGroup[]) : [];
    const handWritten = groups.filter((g) => !groupHasGateHook(g) && !isPluginGroup(g));
    const managed = pluginHooks ? pluginHooks.filter((h) => h.event === event).map(pluginGroup) : groups.filter(isPluginGroup);
    if (!isGate && !pluginHooks) continue;
    const next = [...handWritten, ...(isGate ? [{ hooks: [{ type: "command", command }] }] : []), ...managed];
    if (JSON.stringify(groups) !== JSON.stringify(next)) {
      changed.push(event);
      if (pluginHooks) pluginLines.push(`~ hooks.${event} → ${managed.length} plugin hook(s) after the gate`);
    }
    if (next.length || Array.isArray(hooks[event])) hooks[event] = next;
  }

  const next = { ...base, hooks };
  if (changed.length === 0 && "value" in read) {
    if (!force) return { path: settingsPath, action: "noop", summary: "hooks already wired", preview: ["✓ all 4 events already call gate hook"], nextContent: "" };
    return { path: settingsPath, action: "merge", summary: "re-apply hooks (reset to correct)", preview: ["↻ re-wrote all 4 gate hook events"], nextContent: serialize(next) };
  }
  const action: WriteAction = "absent" in read ? "create" : "merge";
  return {
    path: settingsPath,
    action,
    summary: `${action === "create" ? "create settings and wire" : "wire"} ${changed.length} hook event(s)`,
    preview: [...changed.filter((e) => (HOOK_EVENTS as readonly string[]).includes(e)).map((e) => `+ hooks.${e} → ${command}`), ...pluginLines],
    nextContent: serialize(next),
  };
}

const PLUGIN_MCP_KEY = "gatewrightPlugin";
const isPluginServer = (entry: unknown): boolean =>
  !!entry && typeof entry === "object" && typeof (entry as Record<string, unknown>)[PLUGIN_MCP_KEY] === "string";

/**
 * Replaces the plugin-managed entries (marked with gatewrightPlugin) of an MCP server map by
 * `plugin`. A name already taken by an unmarked (hand-written or managed) entry is left alone and
 * reported in `skipped`. Authoritative: marked entries no longer in `plugin` are removed.
 */
export function mergePluginServers(servers: Record<string, unknown>, plugin: Record<string, unknown>): { servers: Record<string, unknown>; lines: string[]; skipped: string[] } {
  const kept = Object.fromEntries(Object.entries(servers).filter(([, entry]) => !isPluginServer(entry)));
  const lines: string[] = [];
  const skipped: string[] = [];
  const next = { ...kept };
  for (const [name, entry] of Object.entries(plugin)) {
    if (Object.hasOwn(kept, name)) { skipped.push(`MCP de plugin ${name} ignorado: já existe um servidor com esse nome na configuração do host.`); continue; }
    next[name] = entry;
    lines.push(`MCP de plugin ${name}`);
  }
  return { servers: next, lines, skipped };
}

/** Ensure a `gatewright` MCP server (`gate serve`) exists in .mcp.json. */
export function planMcp(mcpPath: string, force = false, cwd?: string, extra: Record<string, unknown> = {}, pluginServers: Record<string, unknown> = {}): WritePlan {
  const read = readJson(mcpPath);
  if ("ok" in read && !read.ok) return unparseableNoop(mcpPath, "mcp");

  const base: Json = "value" in read ? read.value : {};
  const servers = { ...((base["mcpServers"] as Record<string, unknown>) ?? {}) };
  let extraChanged = false;
  for (const [name, entry] of Object.entries(extra)) {
    if (Object.hasOwn(servers, name) && JSON.stringify(servers[name]) !== JSON.stringify(entry)) {
      throw new Error(`Já existe uma configuração MCP diferente para "${name}" em ${mcpPath}.`);
    }
    if (!Object.hasOwn(servers, name)) extraChanged = true;
    servers[name] = entry;
  }
  const beforePlugin = JSON.stringify(servers);
  const merged = mergePluginServers(servers, pluginServers);
  const pluginChanged = JSON.stringify(merged.servers) !== beforePlugin;
  const invocation = gateServeInvocation(cwd);
  const existing = merged.servers["gatewright"] as { command?: unknown; args?: unknown } | undefined;
  const matches = existing?.command === invocation.command && JSON.stringify(existing.args) === JSON.stringify(invocation.args);
  const pluginNotes = [...merged.lines, ...merged.skipped];
  if (matches && !force && !extraChanged && !pluginChanged) {
    return { path: mcpPath, action: "noop", summary: "MCP server already registered", preview: ["✓ mcpServers.gatewright present", ...pluginNotes], nextContent: "" };
  }
  const { gatewright: _previous, ...others } = merged.servers;
  const next = { ...base, mcpServers: { gatewright: invocation, ...others } };
  if (matches && force) {
    return { path: mcpPath, action: "merge", summary: "re-apply MCP (reset to correct)", preview: ["↻ re-registered gatewright MCP server", ...pluginNotes], nextContent: serialize(next) };
  }
  const action: WriteAction = "absent" in read ? "create" : "merge";
  return {
    path: mcpPath,
    action,
    summary: `${action === "create" ? "create .mcp.json and register" : "register"} gatewright MCP server`,
    preview: [`+ mcpServers.gatewright → ${invocation.command} … serve`, ...Object.keys(extra).map((name) => `+ mcpServers.${name}`), ...pluginNotes],
    nextContent: serialize(next),
  };
}

export interface JevSettings {
  enabled: boolean;
  endpoint: string;
  model: string;
  budget: Record<string, number>;
}

/** Set Jev config (merge over existing / defaults). */
export function planJev(jevPath: string, cfg: JevSettings): WritePlan {
  const read = readJson(jevPath);
  if ("ok" in read && !read.ok) return unparseableNoop(jevPath, "jev");

  const base: Json = "value" in read ? read.value : {};
  const next = { ...base, ...cfg, budget: { ...((base["budget"] as Record<string, number>) ?? {}), ...cfg.budget } };
  const action: WriteAction = "absent" in read ? "create" : "merge";
  return {
    path: jevPath,
    action,
    summary: `${cfg.enabled ? "enable" : "configure"} Jev (${cfg.model} @ ${cfg.endpoint})`,
    preview: [`+ jev.enabled = ${cfg.enabled}`, `+ jev.model = ${cfg.model}`, `+ jev.endpoint = ${cfg.endpoint}`],
    nextContent: serialize(next),
  };
}

export interface ApplyResult {
  written: boolean;
  backupPath?: string;
}

/** Apply a plan: back up an existing file (when requested) then write. Noop → nothing. */
export function applyPlan(plan: WritePlan, opts: { backup?: boolean } = {}): ApplyResult {
  if (plan.action === "noop") return { written: false };
  mkdirSync(dirname(plan.path), { recursive: true });

  let backupPath: string | undefined;
  if ((opts.backup ?? true) && existsSync(plan.path)) {
    backupPath = `${plan.path}.bak`;
    copyFileSync(plan.path, backupPath);
  }
  writeFileSync(plan.path, plan.nextContent, "utf8");
  return backupPath ? { written: true, backupPath } : { written: true };
}
