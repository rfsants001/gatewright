import { z } from "zod";
import { createHash } from "node:crypto";
import { existsSync, realpathSync, statSync, readFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { providerSchema, saveProvider } from "./providers.js";
import { ConfigStore } from "../core/config/config-store.js";
import { FileArtifactStore } from "../core/artifact-store/artifact-store.js";
import { parseSkill, serializeSkill } from "../core/skills/skill-doc.js";
import { bundledGateSkillsRoot } from "../core/skills/gate-catalog.js";
import { httpsEndpoint, integrationName, mcpEndpoint, registerManagedMcp } from "../core/integrations/managed-mcp.js";
import {
  containerMcpUrl, containerRecipe, installContainer, installGitProject, installGraphify, installNpmMcp, npmMcpRecipe,
} from "./integration-install.js";
import type { Executor } from "../core/provision/types.js";
import { latestPypiVersion, recognizeTool, type FetchLike } from "../core/integrations/known-tools.js";

const store = new FileArtifactStore();
const configs = new ConfigStore(store);
const id = z.string().regex(/^[a-z][a-z0-9-]{0,47}$/);
export const skillChangeSchema = z.object({
  kind: z.literal("skill"), name: id,
  description: z.string().trim().min(1).max(200).regex(/^[^\r\n]+$/),
  instructions: z.string().trim().min(1).max(16_000),
}).strict();

// Deterministic recipes whose fields can be collected by a form instead of an LLM.
// Shared between changeSchema (LLM path) and recipeSchema (structured path) so the
// two never drift — notably the jev endpoint refinement.
const linkProjectRecipe = z.object({ kind: z.literal("link-project"), path: z.string().min(1).max(1024) }).strict();
const graphifyRecipe = z.object({ kind: z.literal("graphify"), version: z.string().regex(/^\d+\.\d+\.\d+$/) }).strict();
// Form/recognition input: the version may be left out and is then resolved from PyPI (resolveRecipe).
const graphifyRequest = graphifyRecipe.extend({ version: graphifyRecipe.shape.version.optional() }).strict();
/** Jev talks to a local server only: plain HTTP on loopback, no credentials, no path. */
export const jevEndpointSchema = z.url().refine((value) => {
  const url = new URL(value);
  return url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
    && !url.username && !url.password && !url.search && !url.hash && url.pathname === "/";
}, "O Jev só aceita um endereço local (http://127.0.0.1:porta), sem usuário nem caminho.");
const jevRecipe = z.object({ kind: z.literal("jev"), endpoint: jevEndpointSchema, model: z.string().trim().min(1).max(150) }).strict();

export const changeSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("provider"), provider: providerSchema }).strict(),
  linkProjectRecipe,
  skillChangeSchema,
  z.object({ kind: z.literal("mcp-http"), name: integrationName, url: mcpEndpoint }).strict(),
  npmMcpRecipe,
  containerRecipe,
  z.object({ kind: z.literal("git-project"), name: integrationName, url: httpsEndpoint, commit: z.string().regex(/^[a-f0-9]{40}$/), mcpUrl: httpsEndpoint.optional() }).strict(),
  graphifyRecipe,
  jevRecipe,
  z.object({ kind: z.literal("opencode-plugin"), package: z.string().regex(/^(?:@[a-z0-9._-]+\/)?[a-z0-9][a-z0-9._-]*@\d+\.\d+\.\d+(?:-[a-z0-9.-]+)?$/) }).strict(),
  z.object({ kind: z.literal("mcp-plugin"), name: id, url: z.url().refine((value) => {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password && !url.search && !url.hash;
  }) }).strict(),
  z.object({ kind: z.literal("advisor"), name: id, endpoint: z.url().refine((value) => {
    const url = new URL(value);
    const loopback = ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
    return !url.username && !url.password && !url.search && !url.hash
      && (url.protocol === "https:" || (loopback && url.protocol === "http:"));
  }), model: z.string().trim().min(1).max(150).optional() }).strict(),
]);
export type Change = z.infer<typeof changeSchema>;

// Structured-input path: the deterministic recipes a GUI form can build directly,
// bypassing the LLM. A subset of changeSchema, so a built recipe is already a valid Change.
export const recipeSchema = z.discriminatedUnion("kind", [linkProjectRecipe, graphifyRequest, jevRecipe]);
export type IntegrationRecipe = z.infer<typeof recipeSchema>;

/**
 * Turn a form recipe into a reviewable Change. A Graphify request without a version gets
 * the newest stable release of graphifyy from PyPI, pinned in the change so the review
 * shows exactly what will install and the install stays reproducible.
 */
export async function resolveRecipe(recipe: IntegrationRecipe, fetchImpl?: FetchLike): Promise<{ change: Change; notes: string[] }> {
  if (recipe.kind !== "graphify" || recipe.version) return { change: recipe as Change, notes: [] };
  const version = await latestPypiVersion("graphifyy", fetchImpl);
  return { change: { kind: "graphify", version }, notes: [`Versão ${version}: a mais recente do graphifyy no PyPI agora. Ela fica fixada nesta instalação.`] };
}

/** A request that names a tool Gatewright installs without AI (by name or repository link). */
export async function recognizedChange(text: string, fetchImpl?: FetchLike): Promise<{ change: Change; notes: string[] } | undefined> {
  const tool = recognizeTool(text);
  if (!tool) return undefined;
  const asked = new RegExp(`${tool.names.source}[^\\n]{0,40}?\\b(\\d+\\.\\d+\\.\\d+)\\b`, "i").exec(text)?.[1];
  const resolved = await resolveRecipe({ kind: "graphify", ...(asked ? { version: asked } : {}) }, fetchImpl);
  return { change: resolved.change, notes: [`Reconhecido: ${tool.label}. A receita é montada sem IA.`, ...resolved.notes] };
}

export function customizationPrompt(): string {
  const skill = parseSkill(readFileSync(join(bundledGateSkillsRoot(), "_system", "configure-integration", "SKILL.md"), "utf8"));
  return `${skill.body}

Return a single JSON object and no Markdown. You only propose one Gatewright change:
{"kind":"provider","provider":{"id":"name","endpoint":"https://example.com/v1","model":"id","keyEnv":"OPTIONAL_ENV_NAME"}}
{"kind":"link-project","path":"/absolute/path"}
{"kind":"skill","name":"slug","description":"when to use it","instructions":"Markdown instructions"}
{"kind":"mcp-http","name":"slug","url":"https://example.com/mcp"}
{"kind":"npm-mcp","name":"slug","package":"package-name@1.2.3","bin":"declared-node-bin","args":["optional-argument"]}
{"kind":"container","name":"slug","image":"registry/name@sha256:64-lowercase-hex","port":3000,"hostPort":8300,"mcpPath":"/mcp"}
{"kind":"git-project","name":"slug","url":"https://example.com/owner/repo.git","commit":"40 lowercase hex characters","mcpUrl":"optional: existing HTTPS MCP endpoint"}
{"kind":"graphify","version":"1.2.3"}
{"kind":"jev","endpoint":"http://127.0.0.1:11434","model":"model-id"}
{"kind":"mcp-plugin","name":"slug","url":"https://example.com/mcp"} (Claude-specific legacy format)
{"kind":"opencode-plugin","package":"package-name@1.2.3"}
{"kind":"advisor","name":"slug","endpoint":"https://example.com/advise","model":"optional"}
Use exactly the supplied URL or path. Use only environment variable names for credentials. Do not claim changes have been applied. If the request lacks required information, ask for it in plain text.`;
}

/**
 * Extract the first balanced JSON object from a model's reply. CLI agents
 * (Claude Code, Codex) tend to wrap the object in ```json fences and add prose
 * before/after it, so stripping edge fences isn't enough — we scan for a
 * brace-balanced object (string-literal aware).
 */
function extractJsonObject(text: string): string {
  const start = text.indexOf("{");
  if (start === -1) return text.trim();
  let depth = 0, inStr = false, esc = false;
  for (let i = start; i < text.length; i += 1) {
    const c = text[i];
    if (inStr) {
      if (esc) esc = false;
      else if (c === "\\") esc = true;
      else if (c === '"') inStr = false;
    } else if (c === '"') inStr = true;
    else if (c === "{") depth += 1;
    else if (c === "}" && --depth === 0) return text.slice(start, i + 1);
  }
  return text.slice(start);
}

export function parseChange(output: string): Change {
  return changeSchema.parse(JSON.parse(extractJsonObject(output)));
}

function affectedFile(cwd: string, change: Change): string {
  if (change.kind === "skill") return join(cwd, ".gatewright", "skills", change.name, "SKILL.md");
  if (change.kind === "mcp-plugin") return join(cwd, ".mcp.json");
  if (change.kind === "opencode-plugin") return join(cwd, "opencode.json");
  return join(cwd, ".gatewright", "config.json");
}

export function changeRevision(cwd: string, change: Change): string {
  const path = affectedFile(cwd, change);
  return createHash("sha256").update(JSON.stringify([cwd, change, existsSync(path) ? readFileSync(path, "utf8") : null])).digest("hex");
}

export function checkProposalSources(change: Change, input: string): void {
  const required = change.kind === "npm-mcp" ? [change.package, change.bin, ...(change.args ?? [])]
    : change.kind === "container" ? [change.image, String(change.port), String(change.hostPort), change.mcpPath]
    : change.kind === "git-project" ? [change.url, change.commit, ...(change.mcpUrl ? [change.mcpUrl] : [])]
    : change.kind === "graphify" ? [change.version]
    : change.kind === "jev" ? [change.endpoint, change.model]
    : change.kind === "advisor" ? [change.endpoint, ...(change.model ? [change.model] : [])]
    : change.kind === "provider" ? [change.provider.endpoint, ...(change.provider.keyEnv ? [change.provider.keyEnv] : [])]
    : change.kind === "link-project" ? [change.path]
    : change.kind === "opencode-plugin" ? [change.package]
    : change.kind === "skill" ? [] : [change.url];
  if (!required.every((source) => input.includes(source))) {
    throw new Error("Inclua a origem, versão e configuração exatas no pedido para gerar a proposta.");
  }
}

export function describeChange(cwd: string, change: Change) {
  const target = affectedFile(cwd, change);
  switch (change.kind) {
    case "git-project": return { target, steps: [`Baixar o commit ${change.commit} de ${change.url}.`, `Vincular .gatewright/integrations/${change.name} ao projeto.`, ...(change.mcpUrl ? [`Registrar o MCP em ${change.mcpUrl}.`] : [])] };
    case "graphify": return { target, steps: [`Instalar graphifyy[mcp] ${change.version} em ambiente local com uv.`, "Registrar o servidor. Ele entra na configuração quando graphify-out/graph.json estiver disponível."] };
    case "jev": return { target, steps: [`Habilitar Jev neste projeto usando ${change.model} em ${change.endpoint}.`] };
    case "advisor": return { target, steps: [
      `Registrar o advisor externo "${change.name}" em ${change.endpoint}.`,
      ...(change.model ? [`Usar o modelo "${change.model}" nas chamadas ao advisor.`] : []),
      "Habilitar como módulo advisor com provider externo no projeto.",
    ] };
    case "mcp-http": return { target, steps: [`Registrar ${change.name} em ${change.url}. Reaplique a configuração aos hosts de terminal que deseja usar.`] };
    case "npm-mcp": return { target, steps: [
      `Instalar ${change.package} em .gatewright/integrations/${change.name}, com scripts de instalação desativados.`,
      `Registrar ${change.bin} como servidor MCP stdio. O host executará o pacote quando abrir a conexão.`,
    ] };
    case "container": return { target, steps: [
      `Criar e iniciar um contêiner da imagem ${change.image}.`,
      `Publicar a porta ${change.port} em 127.0.0.1:${change.hostPort} e registrar ${containerMcpUrl(change)} como MCP.`,
    ] };
    default: return { target, steps: [] };
  }
}

export async function applyChange(cwd: string, change: Change, revision: string, executor?: Executor, reporter?: import("../core/integrations/install-report.js").InstallReporter): Promise<void> {
  const checkRevision = () => {
    if (changeRevision(cwd, change) !== revision) throw new Error("O destino mudou. Gere e revise uma nova proposta.");
  };
  checkRevision();
  switch (change.kind) {
    case "git-project": return installGitProject(cwd, change, checkRevision, executor, reporter);
    case "graphify": return installGraphify(cwd, change.version, checkRevision, executor, reporter);
    case "npm-mcp": return installNpmMcp(cwd, change, checkRevision, executor, reporter);
    case "container": return installContainer(cwd, change, checkRevision, executor, reporter);
    case "mcp-http": registerManagedMcp(cwd, change.name, { type: "http", url: change.url }); return;
    case "jev":
      configs.write("project", {
        jev: { enabled: true, endpoint: change.endpoint, model: change.model },
        modules: [{ id: "jev", kind: "jev", provider: "internal", enabled: true }],
      }, cwd);
      return;
    case "advisor":
      configs.write("project", {
        modules: [{ id: change.name, kind: "advisor", provider: "external", enabled: true, config: { endpoint: change.endpoint, ...(change.model ? { model: change.model } : {}) } }],
      }, cwd);
      return;
    case "provider": saveProvider(cwd, change.provider); return;
    case "link-project": {
      if (!isAbsolute(change.path)) throw new Error("Informe o caminho absoluto de uma pasta.");
      const path = realpathSync(change.path);
      if (!statSync(path).isDirectory()) throw new Error("O projeto vinculado precisa ser uma pasta.");
      const current = configs.read("project", cwd).linkedProjects ?? [];
      configs.write("project", { linkedProjects: [...new Set([...current, path])] }, cwd);
      return;
    }
    case "skill": {
      const target = affectedFile(cwd, change);
      if (existsSync(target)) throw new Error("Já existe uma skill com esse nome.");
      store.write(target, serializeSkill({
        frontmatter: { name: change.name, description: change.description, triggers: [], skillKind: "general", metadata: {} },
        body: change.instructions,
      }));
      return;
    }
    case "opencode-plugin": {
      if (existsSync(join(cwd, "opencode.jsonc"))) throw new Error("O projeto usa opencode.jsonc. Revise e registre o pacote no OpenCode.");
      const path = affectedFile(cwd, change);
      const config = existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : {};
      if (!config || typeof config !== "object" || Array.isArray(config)) throw new Error("opencode.json precisa conter um objeto.");
      const plugins: unknown = config.plugins ?? [];
      if (!Array.isArray(plugins)) throw new Error("A lista de plugins do OpenCode tem formato inválido.");
      if (!plugins.includes(change.package)) {
        store.write(path, JSON.stringify({ ...config, plugins: [...plugins, change.package] }, null, 2) + "\n");
      }
      return;
    }
    case "mcp-plugin": {
      if (change.name === "gatewright") throw new Error("O nome gatewright é reservado.");
      const path = affectedFile(cwd, change);
      const config = existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : {};
      if (!config || typeof config !== "object" || Array.isArray(config)) throw new Error("O arquivo .mcp.json precisa conter um objeto.");
      const servers = config.mcpServers ?? {};
      if (typeof servers !== "object" || Array.isArray(servers)) throw new Error("mcpServers precisa conter um objeto.");
      if (Object.hasOwn(servers, change.name)) throw new Error("Já existe um servidor MCP com esse nome.");
      store.write(path, JSON.stringify({ ...config, mcpServers: { ...servers, [change.name]: { type: "http", url: change.url } } }, null, 2) + "\n");
    }
  }
}
