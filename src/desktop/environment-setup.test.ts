import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { capabilityIds, type CapabilityReport } from "../core/env/capabilities.js";
import type { Invocation, RunResult } from "../core/env/setup/executor.js";
import { SetupOperationStore, type SetupOperation } from "../core/env/setup/operations.js";
import { createSetupController } from "./environment-setup.js";

type Message = { event: string; data: { operationId: string; type: string; askId?: string; request?: { kind: string; command: string }; operation?: SetupOperation } };

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "gw-setupctl-")); });
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function rig(opts: { hold?: boolean } = {}) {
  const installed = new Set<string>();
  const messages: Message[] = [];
  let finished = 0;
  let release: (() => void) | undefined;
  const report = async (): Promise<CapabilityReport> => ({ env: "local", checkedAt: "2026-12-01T12:00:00.000Z",
    items: capabilityIds.map((id) => ({ id, label: id, status: installed.has(id) ? "ok" : "missing" })) });
  const run = async (invocation: Invocation): Promise<RunResult> => {
    if (invocation.args.join(" ").endsWith("-n sh -c true")) return { ok: false, exitCode: 1, output: "" };
    if (opts.hold) await new Promise<void>((resolve) => { release = resolve; });
    const text = invocation.args.join(" ");
    if (text.includes("install -y git")) installed.add("git");
    if (text.includes("remove -y git")) installed.delete("git");
    return { ok: true, exitCode: 0, output: "ok" };
  };
  const controller = createSetupController({
    send: (message) => messages.push(message as Message), onFinished: () => { finished++; },
    target: { kind: "local", platform: "linux" }, store: new SetupOperationStore(join(dir, "ops")), run, detect: report,
    probe: async (bin) => bin === "apt-get" ? { kind: "ok", output: "apt 2.7" } : { kind: "absent" },
  });
  const next = async (predicate: (m: Message) => boolean) => {
    for (let i = 0; i < 200; i++) {
      const found = messages.find(predicate);
      if (found) return found;
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    throw new Error("event never arrived");
  };
  return { controller, messages, installed, next, finished: () => finished, release: () => release?.() };
}

describe("setup controller", () => {
  it("plans, applies, asks for privilege, takes the answer and reports the verified result", async () => {
    const { controller, next, installed, finished } = rig();
    const plan = await controller.plan({ select: ["git"] });
    expect(plan.items[0]).toMatchObject({ target: "git", status: "install", recipe: { id: "git-apt" } });
    const { operationId } = controller.apply({ revision: plan.revision });
    const ask = await next((m) => m.data.type === "ask");
    expect(ask.data.request).toMatchObject({ kind: "elevation" });
    expect(controller.command({ askId: ask.data.askId })).toEqual({ command: "sudo sh -c 'DEBIAN_FRONTEND=noninteractive apt-get install -y git'" });
    controller.answer({ askId: ask.data.askId, answer: { kind: "password", value: "x" } });
    const done = await next((m) => m.data.type === "done");
    expect(done.data.operation).toMatchObject({ id: operationId, status: "succeeded", owned: [{ target: "git" }] });
    expect(installed.has("git")).toBe(true);
    expect(finished()).toBe(1);
    expect(() => controller.answer({ askId: ask.data.askId, answer: { kind: "done" } })).toThrow(/já foi respondida/);
  });

  it("refuses to apply a plan it did not produce, or twice", async () => {
    const { controller } = rig();
    expect(() => controller.apply({ revision: "forjada" })).toThrow(/plano mudou/);
    const plan = await controller.plan({ select: ["git"] });
    controller.apply({ revision: plan.revision });
    expect(() => controller.apply({ revision: plan.revision })).toThrow(/plano mudou/);
  });

  it("runs one operation at a time and cancels the live one", async () => {
    const { controller, next } = rig();
    const first = await controller.plan({ select: ["git"] });
    const second = await controller.plan({ select: ["python"] });
    const { operationId } = controller.apply({ revision: first.revision });
    expect(() => controller.apply({ revision: second.revision })).toThrow(/em andamento/);
    await next((m) => m.data.type === "ask");
    controller.cancel({ operationId });
    const done = await next((m) => m.data.type === "done");
    expect(done.data.operation?.status).toBe("cancelled");
  });

  it("removes only what an operation installed itself", async () => {
    const { controller, next, installed, messages } = rig();
    const plan = await controller.plan({ select: ["git"] });
    const { operationId } = controller.apply({ revision: plan.revision });
    const ask = await next((m) => m.data.type === "ask");
    controller.answer({ askId: ask.data.askId!, answer: { kind: "password", value: "x" } });
    await next((m) => m.data.type === "done");
    expect(() => controller.remove({ operationId, target: "python" })).toThrow(/só remove o que ele mesmo instalou/);

    messages.length = 0;
    const removal = controller.remove({ operationId, target: "git" });
    const removeAsk = await next((m) => m.data.type === "ask" && m.data.operationId === removal.operationId);
    controller.answer({ askId: removeAsk.data.askId!, answer: { kind: "password", value: "x" } });
    await next((m) => m.data.type === "done");
    expect(installed.has("git")).toBe(false);
    expect(controller.get(operationId)?.owned).toEqual([]);
  });

  it("surfaces unfinished operations for Pendências and verifies them", async () => {
    const { controller, next, installed } = rig();
    const plan = await controller.plan({ select: ["git"] });
    const { operationId } = controller.apply({ revision: plan.revision });
    const ask = await next((m) => m.data.type === "ask");
    controller.answer({ askId: ask.data.askId!, answer: { kind: "defer" } });
    await next((m) => m.data.type === "done");
    expect(controller.attention().map((op) => op.id)).toEqual([]);
    // A manual elevation that the person said they'd run later is cancelled, not hidden:
    expect(controller.get(operationId)?.status).toBe("cancelled");

    const again = await controller.plan({ select: ["git"] });
    const second = controller.apply({ revision: again.revision });
    const ask2 = await next((m) => m.data.type === "ask" && m.data.operationId === second.operationId);
    controller.answer({ askId: ask2.data.askId!, answer: { kind: "manual" } });
    const manual = await next((m) => m.data.type === "ask" && m.data.request?.kind === "manual");
    controller.answer({ askId: manual.data.askId!, answer: { kind: "done" } }); // said done, but did not run it
    await next((m) => m.data.type === "done" && m.data.operationId === second.operationId);
    expect(controller.get(second.operationId)?.status).toBe("needs-reopen");
    expect(controller.attention().map((op) => op.id)).toEqual([second.operationId]);
    installed.add("git"); // now they really ran it
    expect((await controller.verify({ operationId: second.operationId })).status).toBe("succeeded");
    expect(controller.attention()).toEqual([]);
  });
});
