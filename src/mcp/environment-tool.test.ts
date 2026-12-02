import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { capabilityIds, type CapabilityReport } from "../core/env/capabilities.js";
import type { Invocation, RunResult } from "../core/env/setup/executor.js";
import { SetupOperationStore } from "../core/env/setup/operations.js";
import { environmentSetupHandler } from "./environment-tool.js";

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "gw-envtool-")); });
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function handler() {
  const installed = new Set<string>();
  const calls: Invocation[] = [];
  const handle = environmentSetupHandler({
    target: { kind: "local", platform: "linux" }, store: new SetupOperationStore(join(dir, "ops")),
    probe: async (bin) => ["apt-get", "npm", "curl"].includes(bin) ? { kind: "ok", output: "1" } : { kind: "absent" },
    detect: async (): Promise<CapabilityReport> => ({ env: "local", checkedAt: "t",
      items: capabilityIds.map((id) => ({ id, label: id, status: installed.has(id) ? "ok" : "missing" })) }),
    run: async (invocation): Promise<RunResult> => {
      calls.push(invocation);
      if (invocation.args.join(" ").endsWith("-n sh -c true")) return { ok: false, exitCode: 1, output: "" };
      if (invocation.args.join(" ").includes("@google/gemini-cli")) installed.add("host.gemini");
      return { ok: true, exitCode: 0, output: "" };
    },
  });
  return { handle, calls, installed };
}

describe("environment_setup (MCP)", () => {
  it("returns a plan and runs nothing until confirmed", async () => {
    const { handle, calls } = handler();
    const result = await handle({ capabilities: ["git", "gemini"] }) as { revision: string; plan: { items: { target: string }[] } };
    expect(result.plan.items.map((item) => item.target)).toEqual(["git", "host.gemini"]);
    expect(calls).toEqual([]);
  });

  it("applies on confirm, runs user-scope steps and hands privilege and login back as commands", async () => {
    const { handle, installed } = handler();
    const { revision } = await handle({ capabilities: ["git", "gemini"] }) as { revision: string };
    const result = await handle({ confirm: revision }) as { status: string; items: { target: string; status: string }[]; forThePerson: { kind: string; command: string }[] };
    expect(installed.has("host.gemini")).toBe(true);
    expect(result.items).toEqual([{ target: "git", status: "deferred", reason: expect.any(String) }, { target: "host.gemini", status: "succeeded" }]);
    expect(result.forThePerson).toEqual([
      { item: "Git", kind: "privileged", command: "sudo sh -c 'DEBIAN_FRONTEND=noninteractive apt-get install -y git'" },
      { item: "Gemini CLI", kind: "login", command: "gemini", label: "Faça login no Gemini CLI" },
    ]);
    expect(await handle({ confirm: revision })).toMatchObject({ error: expect.stringMatching(/expired/) });
  });

  it("rejects unknown capabilities", async () => {
    expect(await handler().handle({ capabilities: ["kubectl"] })).toMatchObject({ error: expect.stringMatching(/unknown capabilities: kubectl/) });
  });
});
