import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { z } from "zod";
import { FileArtifactStore } from "../artifact-store/artifact-store.js";
import { ConfigStore } from "../config/config-store.js";
import { resolvePluginRoot } from "../plugins/hooks.js";
import { defaultEnabledFor, installedPlugins } from "../plugins/registry.js";
import { isItemEnabled, pluginStates } from "../plugins/state.js";
import { ModuleRegistry } from "./modules.js";

export const integrationName = z.string().regex(/^[a-z][a-z0-9-]{0,47}$/)
  .refine((name) => name !== "gatewright" && name !== "constructor", "Nome de integração reservado.");
export const httpsEndpoint = z.url().max(1024).refine((value) => {
  const url = new URL(value);
  return url.protocol === "https:" && !url.username && !url.password && !url.search && !url.hash;
});
export const mcpEndpoint = z.union([
  httpsEndpoint,
  z.url().max(1024).regex(/^http:\/\/127\.0\.0\.1:\d{1,5}(?:\/[A-Za-z0-9._~/-]*)?$/),
]);
const serverSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("http"), url: mcpEndpoint }).strict(),
  z.object({ type: z.literal("stdio"), command: z.string().refine(isAbsolute), args: z.array(z.string()) }).strict(),
]);
export type ManagedMcpServer = z.infer<typeof serverSchema>;

const configs = new ConfigStore(new FileArtifactStore());

export function managedMcpServers(cwd: string, readyOnly = true): Record<string, ManagedMcpServer> {
  return Object.fromEntries((configs.read("project", cwd).modules ?? []).flatMap((module) => {
    if (module.kind !== "mcp" || !module.enabled || !module.id.startsWith("mcp-")) return [];
    const name = integrationName.safeParse(module.id.slice(4));
    const server = serverSchema.safeParse(module.config);
    if (!name.success || !server.success || (readyOnly && !managedMcpReady(cwd, name.data, server.data))) return [];
    return [[name.data, server.data] as const];
  }));
}

export function managedMcpReady(cwd: string, name: string, server: ManagedMcpServer): boolean {
  if (name !== "graphify" || server.type !== "stdio") return true;
  try {
    const graph = join(realpathSync(cwd), "graphify-out", "graph.json");
    return server.args.at(-1) === graph && realpathSync(graph) === graph && statSync(graph).isFile();
  } catch {
    return false;
  }
}

export function mcpEntry(server: ManagedMcpServer) {
  return server.type === "http" ? server : { command: server.command, args: server.args };
}

export function newManagedMcpModule(cwd: string, name: string, server: ManagedMcpServer) {
  const id = "mcp-" + integrationName.parse(name);
  const registry = new ModuleRegistry(configs);
  if (registry.get(id, cwd)) throw new Error("Já existe uma integração MCP com esse nome.");
  return { id, kind: "mcp" as const, provider: "external" as const, enabled: true, config: serverSchema.parse(server) };
}

export function registerManagedMcp(cwd: string, name: string, server: ManagedMcpServer): void {
  configs.write("project", { modules: [newManagedMcpModule(cwd, name, server)] }, cwd);
}

// MCP servers offered by enabled plugins (items of kind "mcp" that are switched on). Unlike the
// `mcp-*` modules above they are read from the plugin itself and carry a marker in the host
// config, so turning them off removes exactly them and never touches a hand-written server.

/** Key added to a plugin server entry in the host config: "<plugin id>/<server name>". */
export const PLUGIN_MCP_MARKER = "gatewrightPlugin";

export type PluginMcpServer =
  | { type: "stdio"; command: string; args: string[]; env?: Record<string, string> }
  | { type: "http"; url: string; headers?: Record<string, string> };

export interface PluginMcpEntry { pluginId: string; name: string; server: PluginMcpServer }

export interface PluginMcpResult {
  servers: PluginMcpEntry[];
  /** Human lines for servers left out (name clash, unreadable definition). */
  conflicts: string[];
}

const SAFE_NAME = /^[A-Za-z0-9_-]{1,64}$/;

function stringMap(value: unknown, root: string): Record<string, string> | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const out = Object.fromEntries(Object.entries(value).filter(([, v]) => typeof v === "string")
    .map(([k, v]) => [k, resolvePluginRoot(v as string, root)]));
  return Object.keys(out).length ? out : undefined;
}

function toServer(raw: unknown, root: string): PluginMcpServer | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const { command, args, env, url, headers } = raw as Record<string, unknown>;
  if (typeof command === "string" && command.trim()) {
    const e = stringMap(env, root);
    return {
      type: "stdio", command: resolvePluginRoot(command, root),
      args: Array.isArray(args) ? args.filter((a): a is string => typeof a === "string").map((a) => resolvePluginRoot(a, root)) : [],
      ...(e ? { env: e } : {}),
    };
  }
  if (typeof url === "string" && url.trim()) {
    const h = stringMap(headers, root);
    return { type: "http", url: resolvePluginRoot(url, root), ...(h ? { headers: h } : {}) };
  }
  return undefined;
}

/**
 * Servers of enabled plugins whose mcp item is on. When two plugins (or a plugin and `reserved`,
 * the names Gatewright or a managed module already own) use the same name, the plugin with the
 * higher priority wins (tie: non-builtin first, then id) and the loser is reported in `conflicts`.
 */
export function pluginMcpServers(cwd: string, reserved: Iterable<string> = []): PluginMcpResult {
  const taken = new Map<string, string>([...reserved].map((name) => [name, "Gatewright"]));
  const states = pluginStates(cwd);
  const ranked = installedPlugins().map((manifest) => ({ manifest, state: states.find((s) => s.id === manifest.id) }))
    .sort((a, b) => (b.state?.priority ?? 0) - (a.state?.priority ?? 0)
      || Number(a.manifest.source.kind === "builtin") - Number(b.manifest.source.kind === "builtin")
      || (a.manifest.id < b.manifest.id ? -1 : 1));
  const servers: PluginMcpEntry[] = [];
  const conflicts: string[] = [];
  for (const { manifest, state } of ranked) {
    const dflt = defaultEnabledFor(manifest);
    for (const item of manifest.content.items) {
      if (item.kind !== "mcp" || !isItemEnabled(item, state, dflt)) continue;
      const file = join(manifest.root, item.path);
      let server: PluginMcpServer | undefined;
      try {
        if (existsSync(file)) {
          const defs = (JSON.parse(readFileSync(file, "utf8")) as { mcpServers?: Record<string, unknown> }).mcpServers;
          server = defs && Object.hasOwn(defs, item.id) ? toServer(defs[item.id], manifest.root) : undefined;
        }
      } catch { server = undefined; }
      if (!SAFE_NAME.test(item.id) || !server) {
        conflicts.push(`MCP de plugin ${item.id} (${manifest.id}) ignorado: definição ilegível ou nome não suportado.`);
        continue;
      }
      const owner = taken.get(item.id);
      if (owner) {
        conflicts.push(`MCP de plugin ${item.id} (${manifest.id}) ignorado: ${owner === "Gatewright" ? "nome já usado pelo Gatewright" : `o plugin ${owner} tem prioridade`}.`);
        continue;
      }
      taken.set(item.id, manifest.id);
      servers.push({ pluginId: manifest.id, name: item.id, server });
    }
  }
  return { servers, conflicts };
}

export type PluginMcpHost = "claude-code" | "gemini" | "opencode";

/** Entry as written in a JSON host config, with the plugin marker. */
export function pluginMcpEntry(entry: PluginMcpEntry, host: PluginMcpHost): Record<string, unknown> {
  const { server } = entry;
  const marker = { [PLUGIN_MCP_MARKER]: `${entry.pluginId}/${entry.name}` };
  if (host === "opencode") {
    return server.type === "http"
      ? { type: "remote", url: server.url, enabled: true, ...(server.headers ? { headers: server.headers } : {}), ...marker }
      : { type: "local", command: [server.command, ...server.args], enabled: true, ...(server.env ? { environment: server.env } : {}), ...marker };
  }
  if (server.type === "http") {
    return { ...(host === "gemini" ? { httpUrl: server.url } : { type: "http", url: server.url }), ...(server.headers ? { headers: server.headers } : {}), ...marker };
  }
  return { command: server.command, args: server.args, ...(server.env ? { env: server.env } : {}), ...marker };
}
