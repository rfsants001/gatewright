import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { capabilityIds, type CapabilityId, type CapabilityReport } from "../capabilities.js";
import { applySetup, newOperation, verifyOperation, type AskAnswer, type AskRequest, type ApplyDeps, type SetupEvent } from "./apply.js";
import type { Invocation, RunResult, Target } from "./executor.js";
import { SetupOperationStore, needsAttention } from "./operations.js";
import { planSetup } from "./plan.js";
import type { Manager } from "./recipes.js";

const linux: Target = { kind: "local", platform: "linux" };
const windows: Target = { kind: "local", platform: "win32" };

/** A fake machine: which targets are installed, flipped by the steps that "install" them. */
function machine(initial: CapabilityId[] = []) {
  const installed = new Set<string>(initial);
  const report = (): CapabilityReport => ({ env: "local", checkedAt: "2026-12-01T12:00:00.000Z",
    items: capabilityIds.map((id) => ({ id, label: id, status: installed.has(id) ? "ok" : "missing", ...(installed.has(id) ? { version: "1.0.0" } : {}) })) });
  return { installed, report };
}

/** Decode -EncodedCommand, including the inner command of an elevated (UAC) wrapper. */
function decodePowerShell(encoded: string): string {
  const outer = Buffer.from(encoded, "base64").toString("utf16le");
  const inner = /'-EncodedCommand','([A-Za-z0-9+/=]+)'/.exec(outer)?.[1];
  return inner ? `${outer}\n${Buffer.from(inner, "base64").toString("utf16le")}` : outer;
}

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "gw-setup-")); });
afterEach(() => rmSync(dir, { recursive: true, force: true }));

interface Harness {
  calls: Invocation[];
  asks: AskRequest[];
  events: SetupEvent[];
  deps: ApplyDeps;
}

function harness(opts: {
  target?: Target;
  m: ReturnType<typeof machine>;
  installs?: Record<string, string>; // script fragment → target it installs
  answers?: AskAnswer[];
  sudoCached?: boolean;
  correctPassword?: string;
  failScript?: string;
  interaction?: ApplyDeps["interaction"];
  verifyMisses?: boolean;
}): Harness {
  const calls: Invocation[] = [], asks: AskRequest[] = [], events: SetupEvent[] = [];
  const answers = [...(opts.answers ?? [])];
  const run = async (invocation: Invocation): Promise<RunResult> => {
    calls.push(invocation);
    const text = invocation.args.join(" ");
    if (text.endsWith("-n sh -c true")) return { ok: opts.sudoCached === true, exitCode: opts.sudoCached ? 0 : 1, output: "" };
    if (invocation.stdin !== undefined && invocation.stdin !== `${opts.correctPassword}\n`)
      return { ok: false, exitCode: 1, output: "Sorry, try again.\nsudo: 1 incorrect password attempt" };
    if (opts.failScript && text.includes(opts.failScript)) return { ok: false, exitCode: 100, output: "E: falhou" };
    for (const [fragment, target] of Object.entries(opts.installs ?? {}))
      if (text.includes(fragment) || decodePowerShell(invocation.args.at(-1) ?? "").includes(fragment))
        if (!opts.verifyMisses) opts.m.installed.add(target);
    return { ok: true, exitCode: 0, output: `instalando ${opts.correctPassword ?? ""} ok` };
  };
  const deps: ApplyDeps = {
    target: opts.target ?? linux, run,
    probe: async (bin) => bin === "npm" && opts.m.installed.has("node") ? { kind: "ok", output: "10.0.0" } : { kind: "absent" },
    detect: async () => opts.m.report(),
    store: new SetupOperationStore(join(dir, "ops")),
    interaction: opts.interaction ?? "desktop",
    ask: async (_id, _target, request) => { asks.push(request); return answers.shift() ?? { kind: "cancel" }; },
    emit: (event) => events.push(event),
    now: () => "2026-12-01T12:00:00.000Z",
  };
  return { calls, asks, events, deps };
}

const plan = (m: ReturnType<typeof machine>, select: CapabilityId[], managers: Manager[], target: Target = linux) =>
  planSetup({ target, report: m.report(), managers: new Set(managers), select });

describe("applySetup", () => {
  it("asks for the password once, installs, verifies and owns the result — the password never reaches disk", async () => {
    const m = machine();
    const h = harness({ m, installs: { "apt-get install -y git": "git" }, answers: [{ kind: "password", value: "s3nh@" }], correctPassword: "s3nh@" });
    const op = await applySetup(newOperation(plan(m, ["git"], ["apt"]), "install", "t"), h.deps);
    expect(op.status).toBe("succeeded");
    expect(op.items[0]).toMatchObject({ status: "succeeded", version: "1.0.0" });
    expect(op.owned).toEqual([{ target: "git", recipeId: "git-apt" }]);
    expect(h.asks.map((a) => a.kind)).toEqual(["elevation"]);
    expect((h.asks[0] as Extract<AskRequest, { kind: "elevation" }>).options).toEqual(["password", "manual"]);
    const saved = readdirSync(join(dir, "ops")).map((name) => readFileSync(join(dir, "ops", name), "utf8")).join("");
    expect(saved).not.toContain("s3nh@");
    expect(JSON.stringify(h.events)).not.toContain("s3nh@");
  });

  it("re-asks with an error after a wrong password and gives up after three", async () => {
    const m = machine();
    const h = harness({ m, installs: { "install -y git": "git" }, correctPassword: "certa",
      answers: [{ kind: "password", value: "errada" }, { kind: "password", value: "certa" }] });
    expect((await applySetup(newOperation(plan(m, ["git"], ["apt"]), "install", "t"), h.deps)).status).toBe("succeeded");
    expect((h.asks[1] as Extract<AskRequest, { kind: "elevation" }>).error).toMatch(/Senha incorreta/);

    const m2 = machine();
    const h2 = harness({ m: m2, correctPassword: "certa", answers: Array(3).fill({ kind: "password", value: "nao" }) });
    const op = await applySetup(newOperation(plan(m2, ["git"], ["apt"]), "install", "t"), h2.deps);
    expect(op.status).toBe("failed");
    expect(op.items[0]?.steps[0]?.output).toMatch(/três vezes/);
  });

  it("uses cached sudo without asking", async () => {
    const m = machine();
    const h = harness({ m, sudoCached: true, installs: { "install -y git": "git" } });
    expect((await applySetup(newOperation(plan(m, ["git"], ["apt"]), "install", "t"), h.deps)).status).toBe("succeeded");
    expect(h.asks).toEqual([]);
    expect(h.calls.at(-1)?.args.slice(0, 2)).toEqual(["-n", "sh"]);
  });

  it("lets the person run the command themselves, then verifies", async () => {
    const m = machine();
    const h = harness({ m, answers: [{ kind: "manual" }, { kind: "done" }] });
    h.deps.ask = async (_id, _t, request) => {
      h.asks.push(request);
      if (request.kind === "manual") m.installed.add("git"); // the person ran it in a terminal
      return request.kind === "elevation" ? { kind: "manual" } : { kind: "done" };
    };
    const op = await applySetup(newOperation(plan(m, ["git"], ["apt"]), "install", "t"), h.deps);
    expect(op.items[0]?.steps[0]?.status).toBe("manual");
    expect(op.status).toBe("succeeded");
    expect((h.asks[1] as Extract<AskRequest, { kind: "manual" }>).command).toBe("sudo sh -c 'DEBIAN_FRONTEND=noninteractive apt-get install -y git'");
  });

  it("uses the native UAC dialog on Windows without asking", async () => {
    const m = machine();
    const h = harness({ target: windows, m, installs: { "Git.Git": "git" } });
    const op = await applySetup(newOperation(plan(m, ["git"], ["winget"], windows), "install", "t"), h.deps);
    expect(op.status).toBe("succeeded");
    expect(h.asks).toEqual([]);
    expect(op.items[0]?.steps[0]?.elevation).toBe("native");
  });

  it("skips what is already installed (idempotent)", async () => {
    const m = machine();
    const h = harness({ m });
    const operation = newOperation(plan(m, ["git"], ["apt"]), "install", "t");
    m.installed.add("git"); // appeared between planning and applying
    const op = await applySetup(operation, h.deps);
    expect(op.items[0]).toMatchObject({ status: "skipped", reason: "Já instalado." });
    expect(h.calls).toEqual([]);
  });

  it("never reports success detection can't see — asks to reopen instead", async () => {
    const m = machine();
    const h = harness({ m, sudoCached: true, installs: { "install -y git": "git" }, verifyMisses: true });
    const op = await applySetup(newOperation(plan(m, ["git"], ["apt"]), "install", "t"), h.deps);
    expect(op.status).toBe("needs-reopen");
    expect(op.owned).toEqual([]);
  });

  it("fails dependents when a prerequisite fails", async () => {
    const m = machine();
    const h = harness({ m, sudoCached: true, failScript: "nodejs npm" });
    const op = await applySetup(newOperation(plan(m, ["host.codex"], ["apt", "script"]), "install", "t"), h.deps);
    expect(op.items.map((i) => [i.target, i.status])).toEqual([["node", "failed"], ["host.codex", "failed"]]);
    expect(op.items[1]?.reason).toMatch(/pré-requisito/);
  });

  it("hands login to the person after installing a host", async () => {
    const m = machine();
    const h = harness({ m, installs: { "claude.ai/install.sh": "host.claude-code" }, answers: [{ kind: "done" }] });
    const op = await applySetup(newOperation(plan(m, ["host.claude-code"], ["script"]), "install", "t"), h.deps);
    expect(h.asks).toEqual([{ kind: "action", label: "Faça login no Claude Code", command: "claude" }]);
    expect(op.items[0]?.actions[0]?.status).toBe("done");
  });

  it("defers privilege and login when driven from MCP", async () => {
    const m = machine();
    const h = harness({ m, interaction: "mcp" });
    const op = await applySetup(newOperation(plan(m, ["git"], ["apt"]), "install", "t"), h.deps);
    expect(op.status).toBe("deferred");
    expect(h.asks).toEqual([]);
    expect(needsAttention(op, new Set())).toBe(true);
  });

  it("stops on cancel", async () => {
    const m = machine();
    const controller = new AbortController();
    const h = harness({ m, sudoCached: true });
    h.deps.run = async (invocation) => {
      if (invocation.args.join(" ").endsWith("-n sh -c true")) return { ok: true, exitCode: 0, output: "" };
      controller.abort();
      return { ok: false, exitCode: null, output: "", cancelled: true };
    };
    h.deps.signal = controller.signal;
    const op = await applySetup(newOperation(plan(m, ["git", "python"], ["apt"]), "install", "t"), h.deps);
    expect(op.status).toBe("cancelled");
    expect(op.items.map((i) => i.status)).toEqual(["cancelled", "cancelled"]);
  });
});

describe("verifyOperation", () => {
  it("completes an operation that was waiting for a restart", async () => {
    const m = machine();
    const h = harness({ target: windows, m, installs: { "Docker.DockerDesktop": "docker" }, verifyMisses: true });
    const op = await applySetup(newOperation(plan(m, ["docker"], ["winget"], windows), "install", "t"), h.deps);
    expect(op.status).toBe("awaiting-restart");
    m.installed.add("docker"); // after the reboot
    const verified = await verifyOperation(op, h.deps);
    expect(verified.status).toBe("succeeded");
    expect(verified.owned).toEqual([{ target: "docker", recipeId: "docker-winget" }]);
  });
});
