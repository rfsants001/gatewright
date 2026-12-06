// E2E (child-process): the plugin screen methods through the bridge JSONL protocol (F3).

import { afterEach, describe, expect, it, vi } from "vitest";
import { type ChildProcess, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

vi.setConfig({ testTimeout: 20_000 });

const GATE_CLI = new URL("../../dist/cli/gate.js", import.meta.url).pathname;
type Reply = { result?: unknown; error?: string };

const cleanup: (() => void)[] = [];
afterEach(() => { for (const fn of cleanup.splice(0)) fn(); });

function temp(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function startBridge(env: NodeJS.ProcessEnv): (method: string, params?: Record<string, unknown>) => Promise<Reply> {
  if (!existsSync(GATE_CLI)) throw new Error(`Needs compiled CLI at ${GATE_CLI}. Run \`npm run build\` first.`);
  const proc: ChildProcess = spawn(process.execPath, [GATE_CLI, "bridge"], { stdio: ["pipe", "pipe", "pipe"], env });
  cleanup.push(() => proc.kill());
  const pending = new Map<number, (reply: Reply) => void>();
  let buffer = "";
  proc.stdout!.on("data", (chunk: Buffer) => {
    buffer += chunk.toString("utf8");
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    for (const line of lines) {
      let message: Reply & { id?: number };
      try { message = JSON.parse(line); } catch { continue; }
      if (typeof message.id === "number") { pending.get(message.id)?.(message); pending.delete(message.id); }
    }
  });
  let next = 1;
  return (method, params = {}) => new Promise((resolve) => {
    const id = next++;
    pending.set(id, resolve);
    proc.stdin!.write(JSON.stringify({ id, method, params }) + "\n");
  });
}

describe("bridge — plugins", () => {
  it("lists, installs a local plugin, toggles and removes it", async () => {
    const home = temp("gw-plug-home-");
    const rpc = startBridge({ ...process.env, HOME: home, USERPROFILE: home, GATEWRIGHT_HOME: join(home, ".gatewright"),
      GATEWRIGHT_PROJECTS: join(home, "projects.json"), GATEWRIGHT_JEV_CONFIG: join(home, "jev.json") });
    const cwd = temp("gw-plug-project-");
    const plugin = temp("gw-plug-src-");
    mkdirSync(join(plugin, "skills", "alpha"), { recursive: true });
    writeFileSync(join(plugin, "skills", "alpha", "SKILL.md"), "---\nname: alpha\ndescription: does alpha\n---\nbody\n");
    writeFileSync(join(plugin, "package.json"), JSON.stringify({ name: "e2e-plugin", version: "1.0.0", license: "MIT" }));

    expect((await rpc("plugins.list", { cwd })).error).toMatch(/Abra o projeto/);
    expect((await rpc("open", { cwd })).error).toBeUndefined();

    const list = (await rpc("plugins.list", { cwd })).result as { cards: { id: string; kind: string }[] };
    expect(list.cards.map((c) => c.id)).toEqual(expect.arrayContaining(["gatewright-essentials", "jev"]));

    const proposed = (await rpc("plugins.propose", { cwd, input: plugin })).result as { kind: string; revision: string };
    expect(proposed.kind).toBe("plugin");
    const applied = (await rpc("plugins.apply", { cwd, revision: proposed.revision })).result as { id: string; cards: { id: string; enabled: boolean }[] };
    expect(applied.id).toBe("e2e-plugin");
    expect(applied.cards.find((c) => c.id === "e2e-plugin")?.enabled).toBe(true);

    const off = (await rpc("plugins.toggle", { cwd, id: "e2e-plugin", enabled: false })).result as { cards: { id: string; enabled: boolean }[]; needsHostReapply: boolean };
    expect(off.cards.find((c) => c.id === "e2e-plugin")?.enabled).toBe(false);
    expect(off.needsHostReapply).toBe(false);

    const rp = (await rpc("plugins.remove.propose", { cwd, id: "e2e-plugin" })).result as { revision: string };
    const removed = (await rpc("plugins.remove.apply", { cwd, revision: rp.revision })).result as { cards: { id: string }[] };
    expect(removed.cards.some((c) => c.id === "e2e-plugin")).toBe(false);
  });
});
