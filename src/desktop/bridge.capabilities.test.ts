// E2E (child-process): a feature whose capability is missing answers with a
// structured, actionable error instead of a raw `spawn git ENOENT` (CAP-03), and the
// snapshot ships the environment report + feature availability (CAP-01/05).

import { afterEach, describe, expect, it, vi } from "vitest";

// Each test spawns a real bridge, which starts real capability detection on boot; under a
// loaded full suite that alone can pass vitest's 5 s default.
vi.setConfig({ testTimeout: 20_000 });
import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { openRunJournal } from "../core/engine/run-journal.js";

const GATE_CLI = new URL("../../dist/cli/gate.js", import.meta.url).pathname;
type Reply = { result?: unknown; error?: string; errorCode?: string; capability?: string; fix?: string };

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

function isolatedEnv(extra: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  const home = temp("gw-cap-home-");
  return { ...process.env, HOME: home, USERPROFILE: home, GATEWRIGHT_HOME: join(home, ".gatewright"),
    GATEWRIGHT_PROJECTS: join(home, "projects.json"), ...extra };
}

function seedRun(cwd: string): string {
  const runId = "run-00000000-0000-4000-8000-000000000001";
  openRunJournal(cwd, runId).journal.append({ type: "ENGINE_EVENT", at: new Date().toISOString(), payload: { kind: "assistant", text: "ok", model: "m" } });
  return runId;
}

function gitRepo(): string {
  const dir = temp("gw-cap-repo-");
  const git = (...args: string[]) => execFileSync("git", args, { cwd: dir });
  git("init", "-q");
  git("-c", "user.email=t@gatewright.test", "-c", "user.name=T", "commit", "-q", "--allow-empty", "-m", "init");
  writeFileSync(join(dir, "a.txt"), "x\n");
  return dir;
}

describe("bridge — features degrade by capability", () => {
  it("review without git answers CAPABILITY_MISSING with the way to unlock it", async () => {
    const cwd = gitRepo();
    const runId = seedRun(cwd);
    const emptyBin = temp("gw-cap-bin-");
    const env = isolatedEnv({ PATH: emptyBin });
    delete env["SHELL"];
    const rpc = startBridge(env);
    expect((await rpc("open", { cwd })).error).toBeUndefined();
    const reply = await rpc("review", { cwd, runId });
    expect(reply).toMatchObject({ errorCode: "CAPABILITY_MISSING", capability: "git" });
    expect(reply.error).toMatch(/Revisão de diff indisponível/);
    expect(reply.fix).toMatch(/Git/);
  });

  it("review outside a repository answers NOT_A_REPOSITORY", async () => {
    const cwd = temp("gw-cap-plain-");
    const runId = seedRun(cwd);
    const rpc = startBridge(isolatedEnv());
    expect((await rpc("open", { cwd })).error).toBeUndefined();
    const reply = await rpc("review", { cwd, runId });
    expect(reply).toMatchObject({ errorCode: "NOT_A_REPOSITORY" });
    expect(reply.fix).toMatch(/git init/);
  });

  it("ships the environment report and feature availability, with or without a project", async () => {
    const rpc = startBridge(isolatedEnv());
    const before = await rpc("environment.report");
    const env = before.result as { report: { env: string; checkedAt: string; items: { id: string }[] }; features: Record<string, { available: boolean }> };
    expect(env.report.env).toBe("local");
    expect(env.report.items.map((item) => item.id)).toContain("git");
    expect(env.features["skills"]).toEqual({ available: true });

    const cwd = temp("gw-cap-snap-");
    await rpc("open", { cwd });
    const snapshot = (await rpc("snapshot", { cwd })).result as { environment: typeof env };
    expect(snapshot.environment.report.checkedAt).toBe(env.report.checkedAt); // cached, not re-probed
    const refreshed = (await rpc("environment.report", { refresh: true })).result as typeof env;
    expect(refreshed.report.items.length).toBe(env.report.items.length);
  });
});

describe("bridge — environment setup", () => {
  it("plans without a project and refuses to apply a revision it never planned", async () => {
    const rpc = startBridge(isolatedEnv());
    const plan = (await rpc("environment.plan", { select: ["git"] })).result as { env: string; revision: string; items: { target: string }[] };
    expect(plan.env).toBe("local");
    expect(plan.items.map((item) => item.target)).toEqual(["git"]);
    expect((await rpc("environment.apply", { revision: "nao-existe" })).error).toMatch(/plano mudou/);
    expect((await rpc("environment.operations")).result).toEqual([]);
  });
});

describe("bridge — projects in other environments", () => {
  it("registers a WSL project without opening it and lists it with its environment", async () => {
    const rpc = startBridge(isolatedEnv());
    const listed = (await rpc("projects.register", { path: "\\\\wsl.localhost\\Ubuntu\\home\\rafa\\app", name: "app", env: "wsl:Ubuntu", location: "/home/rafa/app" })).result as { path: string; env: string; location: string }[];
    expect(listed).toEqual([expect.objectContaining({ path: "\\\\wsl.localhost\\Ubuntu\\home\\rafa\\app", env: "wsl:Ubuntu", location: "/home/rafa/app" })]);
    expect((await rpc("projects.register", { path: "x", name: "x", env: "local", location: "/x" })).error).toBeDefined();
  });
});

describe("bridge — review with large or binary new files", () => {
  it("lists them instead of refusing the whole review, and still binds the revision to them", async () => {
    const cwd = gitRepo(); // has a small untracked a.txt
    writeFileSync(join(cwd, "graph.json"), "x".repeat(700 * 1024));
    writeFileSync(join(cwd, "image.bin"), Buffer.from([0, 1, 2, 3]));
    symlinkSync("a.txt", join(cwd, "link-to-a"));
    const runId = seedRun(cwd);
    const rpc = startBridge(isolatedEnv());
    await rpc("open", { cwd });
    const first = await rpc("review", { cwd, runId });
    expect(first.error).toBeUndefined();
    const { diff, revision } = first.result as { diff: string; revision: string };
    expect(diff).toContain("Novo arquivo: a.txt\nx");
    expect(diff).toMatch(/Novo arquivo: graph\.json \(700 KB, grande demais para exibir/);
    expect(diff).toMatch(/Novo arquivo: image\.bin \(1 KB, binário/);
    expect(diff).toContain("Novo link: link-to-a → a.txt");
    writeFileSync(join(cwd, "graph.json"), "y".repeat(700 * 1024)); // same size, other content
    const second = (await rpc("review", { cwd, runId })).result as { revision: string };
    expect(second.revision).not.toBe(revision);
  });
});
