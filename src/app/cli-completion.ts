// One-shot text completion from an inherited-cli host (Claude Code, Codex), so
// the "Config por IA" card can use a paid subscription CLI as the generator —
// not only an HTTP provider (Ollama / OpenAI-compatible proxy).
//
// These CLIs are agent runners, but here we invoke them headless, text-only and
// WITHOUT edit permission (Claude: --strict-mcp-config so no project/user MCP
// loads + every built-in world-touching tool disallowed; Codex: --sandbox
// read-only), so a proposal request can never touch the project. The resulting
// Change is still gated by the usual human-approved propose/apply flow.

import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { commandPath } from "../core/env/probes.js";
import { codexExecutable } from "../core/engine/codex-executable.js";
import { codexEnvironment } from "./codex.js";
import type { EngineEvent } from "../core/engine/types.js";

/** Host ids that can act as a one-shot completion source. */
export const CLI_COMPLETION_IDS = ["claude-code", "codex"] as const;
export type CliCompletionId = (typeof CLI_COMPLETION_IDS)[number];

export function isCliCompletionId(id: string): id is CliCompletionId {
  return (CLI_COMPLETION_IDS as readonly string[]).includes(id);
}

// Built-in Claude Code tools that could read, write, fetch, search, run or spawn.
// Denied so the completion stays pure text and never hits a permission prompt —
// if a detail is missing (e.g. a pinned version) the model asks for it in text.
const CLAUDE_DISALLOWED_TOOLS = "Bash,WebFetch,WebSearch,Read,Edit,Write,Glob,Grep,Task,NotebookEdit,TodoWrite";

export interface CliResult {
  text: string;
  usage?: EngineEvent["usage"];
}

/** Injectable process runner: runs bin+args (GUI-enriched PATH), resolves stdout. For tests. */
export type CliRunner = (bin: string, args: string[], signal: AbortSignal, input?: string) => Promise<string>;

export function cliFailure(bin: string, code: number | null, diagnostic: string): string {
  const label = bin === "codex" ? "Codex" : "Claude Code";
  if (/401 Unauthorized|Missing bearer|not logged in|authentication required|login required/i.test(diagnostic)) {
    const command = bin === "codex" ? "codex login" : "claude auth login";
    return `${label} está sem autenticação neste ambiente. Rode ${command} no mesmo Windows ou WSL em que o projeto está aberto.`;
  }
  if (/429|rate limit|usage limit/i.test(diagnostic)) return `${label} atingiu o limite de uso. Aguarde a renovação ou selecione outra IA.`;
  if (/unable to connect|connection refused|timed out|failed to connect/i.test(diagnostic))
    return `${label} não conseguiu conectar ao serviço. Verifique a rede e a configuração da CLI.`;
  return `${label} saiu com código ${code ?? "?"}. Abra a CLI neste ambiente para verificar o diagnóstico.`;
}

const defaultRunner: CliRunner = (bin, args, signal, input) =>
  new Promise((resolve, reject) => {
    const executable = bin === "codex" ? codexExecutable() : { command: bin, prefix: [] };
    const env = bin === "codex" ? codexEnvironment() : { ...process.env, PATH: commandPath() };
    const child = spawn(executable.command, [...executable.prefix, ...args], {
      stdio: [input === undefined ? "ignore" : "pipe", "pipe", "pipe"],
      env: { ...env, GATEWRIGHT_HEADLESS: "1" },
      windowsHide: true,
      signal,
    });
    let out = "", diagnostic = "";
    child.stdout?.on("data", (chunk: Buffer) => { out += chunk.toString("utf8"); });
    child.stderr?.on("data", (chunk: Buffer) => { diagnostic = (diagnostic + chunk.toString("utf8")).slice(-8192); });
    child.on("error", (error: NodeJS.ErrnoException) => {
      if (signal.aborted) reject(new Error("A IA excedeu o tempo para montar a proposta."));
      else if (error.code === "ENOENT") reject(new Error(`A CLI ${bin} não foi encontrada neste ambiente.`));
      else reject(error);
    });
    child.stdin?.on("error", () => { /* close/error reports the CLI failure */ });
    child.stdin?.end(input, "utf8");
    child.on("close", (code) => {
      if (code === 0) resolve(out);
      else reject(new Error(cliFailure(bin, code, diagnostic + out.slice(-4096))));
    });
  });

function claudeUsage(raw: unknown): EngineEvent["usage"] | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const u = raw as Record<string, number>;
  return {
    tokensIn: u["input_tokens"] ?? 0,
    tokensOut: u["output_tokens"] ?? 0,
    cacheRead: u["cache_read_input_tokens"] ?? 0,
    model: "claude-code",
    cumulative: true,
  };
}

async function claudeComplete(prompt: string, systemPrompt: string | undefined, signal: AbortSignal, run: CliRunner): Promise<CliResult> {
  const args = ["-p", "--output-format", "json",
    "--strict-mcp-config", "--disallowedTools", CLAUDE_DISALLOWED_TOOLS,
    ...(systemPrompt ? ["--append-system-prompt", systemPrompt] : [])];
  const stdout = await run("claude", args, signal, prompt);
  let parsed: { result?: unknown; is_error?: boolean; subtype?: string; usage?: unknown };
  try { parsed = JSON.parse(stdout) as typeof parsed; }
  catch { throw new Error("Claude Code não retornou um JSON válido."); }
  if (parsed.is_error || parsed.subtype !== "success" || typeof parsed.result !== "string") {
    throw new Error(typeof parsed.result === "string" ? parsed.result : "Claude Code não retornou uma resposta.");
  }
  const usage = claudeUsage(parsed.usage);
  return usage ? { text: parsed.result, usage } : { text: parsed.result };
}

async function codexComplete(prompt: string, systemPrompt: string | undefined, signal: AbortSignal, run: CliRunner): Promise<CliResult> {
  // Codex has no system-prompt flag; fold it into the instruction. -o writes the
  // final message to a file, so we avoid parsing the JSONL event stream.
  const full = systemPrompt ? `${systemPrompt}\n\n${prompt}` : prompt;
  const outFile = join(tmpdir(), `gw-codex-${randomUUID()}.txt`);
  try {
    await run("codex", ["exec", "--sandbox", "read-only", "--skip-git-repo-check", "-o", outFile, "-"], signal, full);
    if (!existsSync(outFile)) throw new Error("Codex não retornou uma resposta.");
    const text = readFileSync(outFile, "utf8").trim();
    if (!text) throw new Error("Codex não retornou uma resposta.");
    return { text };
  } finally {
    rmSync(outFile, { force: true });
  }
}

/** Run a one-shot, no-edit completion through a host CLI. `run` is injectable for tests. */
export async function completeViaCli(
  id: CliCompletionId,
  prompt: string,
  signal: AbortSignal,
  systemPrompt?: string,
  run: CliRunner = defaultRunner,
): Promise<CliResult> {
  if (id === "claude-code") return claudeComplete(prompt, systemPrompt, signal, run);
  if (id === "codex") {
    if (run === defaultRunner) await run("codex", ["login", "status"], signal);
    return codexComplete(prompt, systemPrompt, signal, run);
  }
  throw new Error(`CLI de IA não suportada: ${id as string}`);
}
