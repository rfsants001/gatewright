// Model list for the Tarefas dropdown, read from each tool or provider itself (never a
// hard-coded catalog, which goes stale):
//   codex       → app-server `model/list` (real list, default flagged, hidden filtered)
//   claude-code → the aliases its own `--help` names for --model (follows the installed version)
//   opencode    → `opencode models` (provider/model per line)
//   gemini      → no listing command: empty, the person types a model if they want one
//   provider:*  → OpenAI-compatible GET {endpoint}/models (Ollama included)
// Every source fails soft: an error becomes an empty list with a note, never a broken form.

import { execFile, spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { commandPath } from "../core/env/probes.js";
import { codexExecutable } from "../core/engine/codex-executable.js";
import { codexEnvironment } from "./codex.js";
import { providers, type Provider } from "./providers.js";

export interface ModelOption {
  id: string;
  label: string;
  description?: string;
  isDefault?: boolean;
}

export interface ModelList {
  engine: string;
  source: "app-server" | "cli-help" | "cli" | "api" | "none";
  models: ModelOption[];
  /** Why the list is empty or partial, in the person's words. */
  note?: string;
}

type Run = (bin: string, args: string[]) => Promise<string>;

const runCli: Run = (bin, args) => new Promise((resolve, reject) => {
  execFile(bin, args, { encoding: "utf8", timeout: 15_000, windowsHide: true, maxBuffer: 2 * 1024 * 1024, env: { ...process.env, PATH: commandPath() } },
    (error, stdout, stderr) => {
      if ((error as NodeJS.ErrnoException | null)?.code === "ENOENT") return reject(new Error(`${bin} não está instalado neste ambiente.`));
      return error ? reject(new Error(`${stderr}`.trim() || error.message)) : resolve(`${stdout}\n${stderr}`);
    });
});

/** Aliases quoted in the `--model` help ("e.g. 'fable', 'opus', or 'sonnet'"). */
export function claudeAliasesFromHelp(help: string): ModelOption[] {
  const start = help.search(/--model\s+<model>/);
  if (start === -1) return [];
  const block = help.slice(start).split(/\n\s*--(?!model)/)[0] ?? "";
  const aliases = [...new Set([...block.matchAll(/'([a-z][a-z0-9.-]*)'/g)].map((match) => match[1]!))];
  return aliases.map((alias) => ({ id: alias, label: alias.charAt(0).toUpperCase() + alias.slice(1), description: "Versão mais recente deste modelo" }));
}

/** `opencode models` → provider/model lines. */
export function parseOpencodeModels(output: string): ModelOption[] {
  return [...new Set(output.split(/\r?\n/).map((line) => line.trim()).filter((line) => /^[\w.-]+\/[\w.:@-]+$/.test(line)))]
    .map((id) => ({ id, label: id }));
}

export type CodexModels = () => Promise<ModelOption[]>;

/** Ask Codex's app-server for its models (JSON-RPC over stdio), following pagination. */
export const codexModels: CodexModels = () => new Promise((resolve, reject) => {
  const bin = codexExecutable();
  const child = spawn(bin.command, [...bin.prefix, "app-server"], { stdio: ["pipe", "pipe", "ignore"], env: codexEnvironment(), windowsHide: true });
  const found: ModelOption[] = [];
  let next = 2;
  const timer = setTimeout(() => finish(new Error("O Codex não respondeu a tempo.")), 15_000);
  const send = (message: unknown) => child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...message as object })}\n`);
  function finish(error?: Error) {
    clearTimeout(timer);
    child.stdin.end();
    child.kill();
    if (error) reject(error); else resolve(found);
  }
  child.on("error", (error) => finish(error));
  createInterface({ input: child.stdout }).on("line", (line) => {
    let message: { id?: number; result?: { data?: { id: string; displayName?: string; description?: string; hidden?: boolean; isDefault?: boolean }[]; nextCursor?: string | null }; error?: { message?: string } };
    try { message = JSON.parse(line); } catch { return; }
    if (message.id === 1) {
      send({ method: "initialized" });
      send({ id: next, method: "model/list", params: {} });
      return;
    }
    if (message.id !== next) return;
    if (message.error) return finish(new Error(message.error.message ?? "O Codex recusou listar os modelos."));
    for (const model of message.result?.data ?? [])
      if (!model.hidden) found.push({ id: model.id, label: model.displayName ?? model.id, ...(model.description ? { description: model.description } : {}), ...(model.isDefault ? { isDefault: true } : {}) });
    const cursor = message.result?.nextCursor;
    if (cursor && found.length < 500) send({ id: ++next, method: "model/list", params: { cursor } });
    else finish();
  });
  send({ id: 1, method: "initialize", params: { clientInfo: { name: "gatewright", version: "1" } } });
});

/** OpenAI-compatible GET {endpoint}/models. */
export async function providerModels(provider: Provider, fetchImpl: typeof fetch = fetch): Promise<ModelOption[]> {
  const key = provider.keyEnv ? process.env[provider.keyEnv] : undefined;
  const response = await fetchImpl(`${provider.endpoint.replace(/\/+$/, "")}/models`, {
    redirect: "error", signal: AbortSignal.timeout(8_000), headers: key ? { authorization: `Bearer ${key}` } : {},
  }).catch((error: unknown) => {
    const code = (error as { cause?: { code?: string } }).cause?.code;
    throw new Error(code === "ECONNREFUSED" ? `Nada está ouvindo em ${provider.endpoint} (o serviço está rodando?).` : `Não consegui falar com ${provider.endpoint}.`);
  });
  if (!response.ok) throw new Error(`${provider.endpoint} respondeu HTTP ${response.status} ao listar modelos.`);
  const body = await response.json() as { data?: { id?: string }[] };
  return [...new Set((body.data ?? []).map((model) => model.id).filter((id): id is string => typeof id === "string" && !!id))]
    .sort().map((id) => ({ id, label: id, ...(id === provider.model ? { isDefault: true } : {}) }));
}

export interface ModelDeps {
  run?: Run;
  codex?: CodexModels;
  fetchImpl?: typeof fetch;
}

export async function listModels(cwd: string, engine: string, deps: ModelDeps = {}): Promise<ModelList> {
  const run = deps.run ?? runCli;
  const soft = async (source: ModelList["source"], load: () => Promise<ModelOption[]>, empty: string): Promise<ModelList> => {
    try {
      const models = await load();
      return { engine, source, models, ...(models.length ? {} : { note: empty }) };
    } catch (error) {
      return { engine, source, models: [], note: error instanceof Error ? error.message : String(error) };
    }
  };
  if (engine.startsWith("provider:")) {
    const provider = providers(cwd).find((entry) => entry.id === engine.slice("provider:".length));
    if (!provider) return { engine, source: "none", models: [], note: "Provedor não encontrado neste projeto." };
    return soft("api", () => providerModels(provider, deps.fetchImpl), "O provedor não informou modelos.");
  }
  switch (engine) {
    case "codex": return soft("app-server", deps.codex ?? codexModels, "O Codex não informou modelos.");
    case "claude-code": return soft("cli-help", async () => claudeAliasesFromHelp(await run("claude", ["--help"])), "Não achei os modelos na ajuda do Claude Code.");
    case "opencode": return soft("cli", async () => parseOpencodeModels(await run("opencode", ["models"])), "Nenhum modelo configurado no OpenCode.");
    case "gemini": return { engine, source: "none", models: [], note: "O Gemini CLI não lista modelos. Use o padrão ou digite um." };
    default: return { engine, source: "none", models: [] };
  }
}
