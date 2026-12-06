import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { applyPlan, mergePluginServers, planHooks, planMcp, type WritePlan } from "../core/init/config-writers.js";
import { approvedPluginHooks, hookConflicts, type ManagedPluginHook } from "../core/plugins/hooks.js";
import { managedMcpServers, mcpEntry, pluginMcpEntry, pluginMcpServers, type PluginMcpEntry } from "../core/integrations/managed-mcp.js";
import { gateHookCommand, gateLauncher, gateRuntimeEnvironment, gateScript, gateServeInvocation } from "../core/init/gate-bin.js";

export const terminalHosts = ["claude-code", "codex", "gemini", "opencode"] as const;
export type TerminalHost = typeof terminalHosts[number];

function readObject(path: string): Record<string, unknown> {
  if (!existsSync(path)) return {};
  const data: unknown = JSON.parse(readFileSync(path, "utf8"));
  if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error(`Expected a JSON object in ${path}`);
  return data as Record<string, unknown>;
}

function mergeEntry(value: unknown, entry: Record<string, unknown>): Record<string, unknown> {
  if (value !== undefined && (!value || typeof value !== "object" || Array.isArray(value))) {
    throw new Error("Existing configuration has an unexpected format.");
  }
  return { ...value as Record<string, unknown>, ...entry };
}

function mergeManagedEntries(value: unknown, entries: Record<string, unknown>): Record<string, unknown> {
  const current = mergeEntry(value, {});
  for (const [name, entry] of Object.entries(entries)) {
    if (Object.hasOwn(current, name) && JSON.stringify(current[name]) !== JSON.stringify(entry)) {
      throw new Error(`Já existe uma configuração MCP diferente para "${name}".`);
    }
  }
  return { ...current, ...entries };
}

function writePlan(path: string, nextContent: string, summary: string): WritePlan {
  const exists = existsSync(path);
  const action = !exists ? "create" : readFileSync(path, "utf8") === nextContent ? "noop" : "merge";
  return { path, nextContent, action, summary, preview: [summary] };
}

// OpenCode has no shell-command hook block (hooks are JS/TS plugins that block by throwing).
// So we ship a managed plugin that shells out to `gate hook opencode` and throws on a deny.
// Auto-loaded from `.opencode/plugin/`; fully owned by us → re-running is idempotent by content.
function opencodePluginSource(): string {
  const launcher = gateLauncher();
  const gate = JSON.stringify(launcher ? [launcher, "hook", "opencode"] : [process.execPath, gateScript(), "hook", "opencode"]);
  return `// BEGIN GATEWRIGHT — managed plugin. Do not edit; re-run the Gatewright config to update.
// Bridges OpenCode tool events to the Gatewright gates via \`gate hook opencode\`.
import { spawnSync } from "node:child_process";

const GATE = ${gate};
const RUNTIME_ENV = ${JSON.stringify(gateRuntimeEnvironment())};

function decide(hook_event_name, tool_name, payload) {
  let decision;
  try {
    const res = spawnSync(GATE[0], GATE.slice(1), {
      input: JSON.stringify({ hook_event_name, tool_name, cwd: process.cwd(), ...payload }),
      encoding: "utf8",
      env: { ...process.env, ...RUNTIME_ENV },
    });
    const out = (res.stdout || "").trim();
    decision = out ? JSON.parse(out) : null;
  } catch {
    return; // spawn/parse failure → fail-open (allow), never break the host
  }
  if (decision && decision.decision === "deny") {
    throw new Error(decision.reason || "Gatewright bloqueou esta ação.");
  }
}

export const gatewright = async () => ({
  "tool.execute.before": async (input, output) => {
    decide("execute.before", input?.tool, { tool_input: output?.args ?? null });
  },
  "tool.execute.after": async (input, output) => {
    decide("execute.after", input?.tool, { tool_response: output?.output ?? output?.metadata ?? null });
  },
});
// END GATEWRIGHT
`;
}

// Host events a plugin hook can ride on, per host. OpenCode has none: its hooks are a generated JS
// plugin that only bridges to the gates, with no shell-command block to put a plugin command in.
const CODEX_EVENTS = ["PreToolUse", "PostToolUse", "Stop", "SubagentStop"];
const GEMINI_EVENTS: Record<string, string> = { PreToolUse: "BeforeTool", PostToolUse: "AfterTool", Stop: "AfterAgent" };
const GEMINI_PLUGIN_PREFIX = "gatewright-plugin:";

/** Approved plugin hooks the host can carry; the rest are reported by pluginHooksSkipped. */
export function pluginHooksForHost(cwd: string, host: TerminalHost): ManagedPluginHook[] {
  const all = approvedPluginHooks(cwd);
  if (host === "claude-code") return all;
  if (host === "codex") return all.filter((h) => CODEX_EVENTS.includes(h.event));
  if (host === "gemini") return all.filter((h) => h.event in GEMINI_EVENTS);
  return [];
}

export function pluginHooksSkipped(cwd: string, host: TerminalHost): ManagedPluginHook[] {
  const carried = new Set(pluginHooksForHost(cwd, host).map((h) => h.key + h.pluginId));
  return approvedPluginHooks(cwd).filter((h) => !carried.has(h.key + h.pluginId));
}

/** Preview lines about plugin hooks for a host: carried ones, skipped ones and conflicts. */
function pluginHookLines(cwd: string, host: TerminalHost): string[] {
  const label = (h: ManagedPluginHook): string => `${h.pluginId}/${h.key}`;
  return [
    ...pluginHooksForHost(cwd, host).map((h) => `hook de plugin ${label(h)} (após os gates)`),
    ...pluginHooksSkipped(cwd, host).map((h) => `hook de plugin ${label(h)} ignorado: o host ${host} não suporta o evento ${h.event}`),
    ...hookConflicts(cwd).map((c) => `conflito de hook: ${c.message}`),
  ];
}

const withLines = (plan: WritePlan, lines: string[]): WritePlan => (lines.length ? { ...plan, preview: [...plan.preview, ...lines] } : plan);

function tomlString(value: string): string {
  return JSON.stringify(value);
}

function codexPluginServer(entry: PluginMcpEntry): string {
  const { server } = entry;
  const body = server.type === "http" ? `url = ${tomlString(server.url)}\n`
    : `command = ${tomlString(server.command)}\nargs = ${JSON.stringify(server.args)}\n${server.env ? `env = { ${Object.entries(server.env).map(([k, v]) => `${JSON.stringify(k)} = ${tomlString(v)}`).join(", ")} }\n` : ""}`;
  return `# plugin ${entry.pluginId}/${entry.name}\n[mcp_servers.${entry.name}]\n${body}\n`;
}

export function planTerminal(cwd: string, host: TerminalHost): WritePlan[] {
  const invocation = gateServeInvocation(cwd);
  const pluginHooks = pluginHooksForHost(cwd, host);
  const servers = Object.entries(managedMcpServers(cwd));
  const plugin = pluginMcpServers(cwd, ["gatewright", ...servers.map(([name]) => name)]);
  const hookLines = pluginHookLines(cwd, host);
  const asEntries = (h: "claude-code" | "gemini" | "opencode"): Record<string, unknown> =>
    Object.fromEntries(plugin.servers.map((e) => [e.name, pluginMcpEntry(e, h)]));
  if (host === "claude-code") {
    return [
      withLines(planHooks(join(cwd, ".claude", "settings.json"), false, pluginHooks), hookLines),
      withLines(planMcp(join(cwd, ".mcp.json"), false, cwd, Object.fromEntries(servers.map(([name, server]) => [name, mcpEntry(server)])), asEntries("claude-code")), plugin.conflicts),
    ];
  }
  if (host === "codex") {
    const path = join(cwd, ".codex", "config.toml");
    const source = existsSync(path) ? readFileSync(path, "utf8") : "";
    const start = "# BEGIN GATEWRIGHT MCP";
    const end = "# END GATEWRIGHT MCP";
    const hook = JSON.stringify(gateHookCommand("codex"));
    const hookTables = ["PreToolUse", "PostToolUse", "Stop", "SubagentStop"].map((event) =>
      `[[hooks.${event}]]\n[[hooks.${event}.hooks]]\ntype = "command"\ncommand = ${hook}\n`).join("\n");
    const pluginTables = pluginHooks.map((h) => {
      const matcher = h.matcher ? `matcher = ${JSON.stringify(h.matcher)}\n` : "";
      const commands = h.commands.map((c) => `[[hooks.${h.event}.hooks]]\ntype = "command"\ncommand = ${JSON.stringify(c)}\n`).join("");
      return `# plugin ${h.pluginId}/${h.key}\n[[hooks.${h.event}]]\n${matcher}${commands}`;
    }).join("\n");
    const serverTables = servers.map(([name, server]) => {
      const attributes = server.type === "http" ? `url = ${JSON.stringify(server.url)}`
        : `command = ${JSON.stringify(server.command)}\nargs = ${JSON.stringify(server.args)}`;
      return `[mcp_servers.${name}]\n${attributes}\n\n`;
    }).join("");
    const block = /# BEGIN GATEWRIGHT MCP\n[\s\S]*?\n# END GATEWRIGHT MCP\n?/;
    const unmanaged = source.replace(block, "");
    const codexClashes: string[] = [];
    const codexPlugin = plugin.servers.filter((e) => {
      const declared = new RegExp(String.raw`^\s*\[+\s*mcp_servers\s*\.\s*["']?${e.name}(?=["'\s\]])`, "m");
      if (!declared.test(unmanaged)) return true;
      codexClashes.push(`MCP de plugin ${e.name} ignorado: já existe um servidor com esse nome na configuração do host.`);
      return false;
    });
    const pluginServerTables = codexPlugin.map(codexPluginServer).join("");
    const runtimeEnv = invocation.env ? `env = { ELECTRON_RUN_AS_NODE = "1" }\n` : "";
    const managed = `${start}\n[mcp_servers.gatewright]\ncommand = ${JSON.stringify(invocation.command)}\nargs = ${JSON.stringify(invocation.args)}\nrequired = true\n${runtimeEnv}\n${serverTables}${pluginServerTables}${hookTables}${pluginTables ? `\n${pluginTables}` : ""}${end}\n`;
    if (/^\s*\[+\s*mcp_servers\s*\.\s*["']?gatewright\b/m.test(unmanaged) ||
        /\bgatewright\b\s*=/.test(unmanaged) || /^\s*mcp_servers\s*=/m.test(unmanaged)) {
      throw new Error("Codex já tem uma definição MCP que precisa ser revisada manualmente.");
    }
    for (const [name] of servers) {
      const declared = new RegExp(String.raw`^\s*\[+\s*mcp_servers\s*\.\s*["']?${name}(?=["'\s\]])`, "m");
      if (declared.test(unmanaged)) throw new Error(`Codex já tem um MCP chamado "${name}" fora do bloco gerenciado.`);
    }
    const next = block.test(source) ? source.replace(block, managed) : `${source.trimEnd()}${source.trim() ? "\n\n" : ""}${managed}`;
    const lines = [...hookLines, ...codexPlugin.map((e) => `MCP de plugin ${e.name}`), ...plugin.conflicts, ...codexClashes];
    return [withLines(writePlan(path, next, "Registrar MCP e hooks no Codex. Revise a confiança do projeto e dos hooks no Codex."), lines)];
  }
  if (host === "opencode") {
    const path = join(cwd, "opencode.json");
    if (existsSync(join(cwd, "opencode.jsonc"))) throw new Error("O projeto usa opencode.jsonc. Revise a configuração MCP existente no OpenCode.");
    const config = readObject(path);
    const extra = Object.fromEntries(servers.map(([name, server]) => [name, server.type === "http"
      ? { type: "remote", url: server.url, enabled: true }
      : { type: "local", command: [server.command, ...server.args], enabled: true }]));
    const opened = mergePluginServers(mergeEntry(mergeManagedEntries(config.mcp, extra), {}), asEntries("opencode"));
    const mcp = mergeEntry(opened.servers, { gatewright: { type: "local", command: [invocation.command, ...invocation.args], enabled: true, ...(invocation.env ? { environment: invocation.env } : {}) } });
    return [
      withLines(writePlan(path, JSON.stringify({ ...config, mcp }, null, 2) + "\n", "Registrar o MCP no OpenCode."),
        [...hookLines, ...opened.lines, ...plugin.conflicts, ...opened.skipped]),
      writePlan(join(cwd, ".opencode", "plugin", "gatewright.js"), opencodePluginSource(),
        "Instalar o plugin de hooks do OpenCode (governa eventos de ferramenta via gate)."),
    ];
  }
  const path = join(cwd, ".gemini", "settings.json");
  const config = readObject(path);
  const extra = Object.fromEntries(servers.map(([name, server]) => [name, server.type === "http"
    ? { httpUrl: server.url } : mcpEntry(server)]));
  const opened = mergePluginServers(mergeEntry(mergeManagedEntries(config.mcpServers, extra), {}), asEntries("gemini"));
  const mcpServers = mergeEntry(opened.servers, { gatewright: invocation });
  const hooks = mergeEntry(config.hooks, {});
  const command = gateHookCommand("gemini");
  const isOurs = (name: unknown): boolean => name === "gatewright" || (typeof name === "string" && name.startsWith(GEMINI_PLUGIN_PREFIX));
  for (const event of ["BeforeTool", "AfterTool", "AfterAgent"]) {
    const groups = hooks[event] ?? [];
    if (!Array.isArray(groups)) throw new Error(`Invalid Gemini hook groups for ${event}`);
    const retained = groups.flatMap((group: { hooks?: Array<{ name?: string }> }) => {
      if (!Array.isArray(group?.hooks)) return [group];
      const entries = group.hooks.filter((hook) => !isOurs(hook?.name));
      return entries.length ? [{ ...group, hooks: entries }] : [];
    });
    const plugin = pluginHooks.filter((h) => GEMINI_EVENTS[h.event] === event).map((h) => ({
      ...(h.matcher ? { matcher: h.matcher } : {}),
      hooks: h.commands.map((c) => ({ type: "command", name: `${GEMINI_PLUGIN_PREFIX}${h.pluginId}/${h.key}`, command: c })),
    }));
    hooks[event] = [...retained, { hooks: [{ type: "command", name: "gatewright", command }] }, ...plugin];
  }
  return [withLines(writePlan(path, JSON.stringify({ ...config, mcpServers, hooks }, null, 2) + "\n", "Registrar MCP e hooks no Gemini CLI."),
    [...hookLines, ...opened.lines, ...plugin.conflicts, ...opened.skipped])];
}

export function planRevision(plans: WritePlan[]): string {
  return createHash("sha256").update(JSON.stringify(plans.map((plan) => ({
    ...plan, before: existsSync(plan.path) ? readFileSync(plan.path, "utf8") : null,
  })))).digest("hex");
}

export function terminalConfigStatus(cwd: string, host: TerminalHost): "configured" | "pending" | "review" {
  try {
    const plans = planTerminal(cwd, host);
    if (plans.some(({ blocked }) => blocked)) return "review";
    return plans.every(({ action }) => action === "noop") ? "configured" : "pending";
  } catch {
    return "review";
  }
}

export function applyTerminal(cwd: string, host: TerminalHost, revision: string): void {
  const plans = planTerminal(cwd, host);
  if (plans.some(({ blocked }) => blocked)) throw new Error("Há configuração inválida. Revise os arquivos do host antes de aplicar.");
  if (planRevision(plans) !== revision) throw new Error("A configuração mudou. Revise a nova proposta antes de aplicar.");
  for (const plan of plans) applyPlan(plan);
}
