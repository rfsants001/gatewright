import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { claudeAliasesFromHelp, listModels, parseOpencodeModels, providerModels } from "./models.js";

let cwd: string;
beforeEach(() => { cwd = mkdtempSync(join(tmpdir(), "gw-models-")); });
afterEach(() => rmSync(cwd, { recursive: true, force: true }));

const claudeHelp = `Options:
  --fallback-model <model>              Models to fall back to when the main
                                        model is busy
  --model <model>                       Model for the current session. Use an
                                        alias for the latest model (e.g.
                                        'fable', 'opus', or 'sonnet') or a
                                        model's full name.
  --permission-mode <mode>              'acceptEdits' or 'plan'`;

describe("model sources", () => {
  it("reads Claude Code's aliases from its own --model help, not from other options", () => {
    expect(claudeAliasesFromHelp(claudeHelp).map((model) => model.id)).toEqual(["fable", "opus", "sonnet"]);
    expect(claudeAliasesFromHelp("no model flag here")).toEqual([]);
  });

  it("parses `opencode models` lines", () => {
    expect(parseOpencodeModels("anthropic/claude-sonnet\nopenai/gpt-6.2-sol\n\nINFO noise\nanthropic/claude-sonnet\n").map((m) => m.id))
      .toEqual(["anthropic/claude-sonnet", "openai/gpt-6.2-sol"]);
  });

  it("lists an OpenAI-compatible provider's models and flags the configured one", async () => {
    let seen = "";
    const fetchImpl = (async (url: string) => { seen = url; return new Response(JSON.stringify({ data: [{ id: "b" }, { id: "a" }, { id: "b" }] })); }) as unknown as typeof fetch;
    const models = await providerModels({ id: "p", endpoint: "https://api.example.com/v1/", model: "b" }, fetchImpl);
    expect(seen).toBe("https://api.example.com/v1/models");
    expect(models).toEqual([{ id: "a", label: "a" }, { id: "b", label: "b", isDefault: true }]);
  });
});

describe("listModels", () => {
  it("routes each tool to its own source", async () => {
    const run = async (bin: string) => bin === "claude" ? claudeHelp : "openai/gpt-x";
    const codex = async () => [{ id: "gpt-6.2-sol", label: "GPT-6.2-Sol", isDefault: true }];
    expect(await listModels(cwd, "claude-code", { run })).toMatchObject({ source: "cli-help", models: [{ id: "fable" }, { id: "opus" }, { id: "sonnet" }] });
    expect(await listModels(cwd, "codex", { codex })).toMatchObject({ source: "app-server", models: [{ id: "gpt-6.2-sol", isDefault: true }] });
    expect(await listModels(cwd, "opencode", { run })).toMatchObject({ source: "cli", models: [{ id: "openai/gpt-x" }] });
    expect(await listModels(cwd, "gemini")).toMatchObject({ source: "none", models: [], note: expect.stringMatching(/não lista modelos/) });
  });

  it("never breaks the form: a failing source becomes an empty list with the reason", async () => {
    const codex = async () => { throw new Error("O Codex não respondeu a tempo."); };
    expect(await listModels(cwd, "codex", { codex })).toEqual({ engine: "codex", source: "app-server", models: [], note: "O Codex não respondeu a tempo." });
    expect(await listModels(cwd, "provider:nao-existe")).toMatchObject({ models: [], note: "Provedor não encontrado neste projeto." });
  });
});
