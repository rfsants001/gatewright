import { mkdtempSync, rmSync, writeFileSync, mkdirSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { projectSetup } from "./service.js";
import { workContext } from "./context.js";
import { setupArtifact } from "./store.js";
import { MemoryStore } from "../memory/store.js";
import { acquireInstallationLock } from "../integrations/install-lock.js";
import { registerManagedMcp } from "../integrations/managed-mcp.js";
import { setPluginEnabled } from "../plugins/state.js";
import { orderedSteps } from "./contracts.js";
import type { SetupPlan, SetupStep } from "./contracts.js";

let cwd: string;
const environment = "linux:fixture";
const endpoint = { kind: "mcp", name: "project-docs", url: "https://fixture.example/mcp" } as const;
const plugin = { kind: "plugin", id: "gatewright-essentials" } as const;
const input = { goal: "Preparar projeto de trabalho", actions: [plugin, endpoint] };

beforeEach(() => {
  cwd = realpathSync(mkdtempSync(join(tmpdir(), "gate-setup-")));
  vi.stubEnv("GATEWRIGHT_HOME", join(cwd, "gate-home"));
  vi.stubEnv("GATEWRIGHT_JEV_CONFIG", join(cwd, "jev-config.json"));
});
afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(cwd, { recursive: true, force: true });
});

async function draft(service: ReturnType<typeof projectSetup>, request: unknown = input) {
  const result = await service.plan(request);
  if (!result.plan) throw new Error("Plano não gerado.");
  return result.plan;
}

describe("project setup", () => {
  it("persists and applies two adapters only after the desktop supplies the reviewed revision", async () => {
    setPluginEnabled(cwd, plugin.id, false);
    const service = projectSetup(cwd, environment, {
      verifyMcp: vi.fn(async () => ({ name: "fixture", version: "1.0", latencyMs: 0 })),
    });
    const plan = await draft(service);
    expect((await service.inspect()).gitProject).toBe(false);
    expect(projectSetup(cwd, environment).status()?.revision).toBe(plan.revision);
    expect(() => projectSetup(cwd, "local").status()).toThrow(/outro projeto ou ambiente/);
    await expect(service.run(plan.id)).rejects.toThrow(/aprove/);
    await expect(service.run(plan.id, "obsolete")).rejects.toThrow(/revisão/);
    const done = await service.run(plan.id, plan.revision);
    expect(done.steps.map((step) => step.state)).toEqual(["verified", "verified"]);
    expect((await service.run(plan.id)).steps).toEqual(done.steps);
  });

  it("refuses guessed model URLs and catches missing dependencies or cycles", async () => {
    const service = projectSetup(cwd, environment, { suggest: async () => [endpoint] });
    await expect(service.plan({ goal: "Conecte meus documentos" }, true)).rejects.toThrow(/endereço exato/);
    const base: SetupStep = { id: "a", action: plugin, description: "fixture", before: "", dependsOn: ["b"], state: "pending" };
    expect(() => orderedSteps([base, { ...base, id: "b", dependsOn: ["a"] }])).toThrow(/circular/);
    expect(() => orderedSteps([base])).toThrow(/ausente/);
  });

  it("does not apply while another process owns the shared installation lock", async () => {
    const service = projectSetup(cwd, environment);
    const plan = await draft(service);
    const release = acquireInstallationLock(cwd, "another-integration");
    try { await expect(service.run(plan.id, plan.revision)).rejects.toThrow(/Outra instalação/); }
    finally { release(); }
    expect(service.status()?.approval).toBeUndefined();
  });

  it("reconciles an observed effect after interruption and does not claim an unverified host is ready", async () => {
    const probe = vi.fn(async () => ({ errorCode: "timeout" as const, message: "fixture" }));
    const service = projectSetup(cwd, environment, { verifyMcp: probe });
    const plan = await draft(service, { goal: "Registrar MCP", actions: [endpoint] });
    const interrupted: SetupPlan = { ...plan, approval: { revision: plan.revision, source: "desktop", at: new Date().toISOString() },
      steps: plan.steps.map((step) => ({ ...step, state: "running" })) };
    setupArtifact(cwd, "plan").write(interrupted);
    registerManagedMcp(cwd, endpoint.name, { type: "http", url: endpoint.url });
    const mutex = join(cwd, ".gatewright", "integration-apply.lock");
    mkdirSync(mutex);
    writeFileSync(join(mutex, "owner.json"), JSON.stringify({ pid: 2147483647, operationId: plan.id, token: "fixture" }));
    const resumed = await projectSetup(cwd, environment, { verifyMcp: probe }).run(plan.id);
    expect(resumed.steps[0]?.state).toBe("unverified");
    expect(probe).toHaveBeenCalledTimes(1);
  });

  it("runs a host adapter and keeps the previous completed plan as evidence", async () => {
    const service = projectSetup(cwd, environment, { detect: async () => ({ hosts: ["opencode"] }) });
    const plan = await draft(service, { goal: "Configurar OpenCode", actions: [{ kind: "host", host: "opencode" }] });
    const done = await service.run(plan.id, plan.revision);
    expect(done.steps[0]?.state).toBe("unverified");
    expect(done.steps[0]?.effects?.join()).toContain("opencode.json");
    expect(done.steps[0]?.manual?.kind).toBe("verify-in-host");
    const recorded = service.answer(plan.id, done.steps[0]!.id);
    expect(recorded.steps[0]?.manual?.acknowledgedAt).toBeTruthy();
    expect(recorded.steps[0]?.state).toBe("unverified");
    expect((await service.recheck(plan.id)).steps[0]?.manual).toEqual(recorded.steps[0]?.manual);
    const next = await draft(service, { goal: "Próxima configuração", actions: [plugin] });
    expect(next.id).not.toBe(plan.id);
    expect(setupArtifact(cwd, "history-" + plan.id).read()).toEqual(recorded);
  });

  it("protects a changed integration and retains earlier checkpoints", async () => {
    const service = projectSetup(cwd, environment);
    const plan = await draft(service);
    registerManagedMcp(cwd, endpoint.name, { type: "http", url: "https://different.example/mcp" });
    const result = await service.run(plan.id, plan.revision);
    expect(result.steps.map((step) => step.state)).toEqual(["verified", "failed"]);
    expect(() => service.refresh(plan.id)).toThrow(/configuração diferente/);
    expect(service.cancel(plan.id).cancelled).toBe(true);
  });
});

describe("work context", () => {
  it("reopens a non-Git project, keeps versions and reports affected deliveries", () => {
    const context = workContext(cwd);
    context.saveSource({ id: "briefing", version: 1, label: "Campanha" });
    const decision = new MemoryStore(cwd).upsert({ title: "Oferta", body: "Preço aprovado", scope: "project", type: "decision" });
    context.saveDelivery({ id: "mail", version: 1, label: "E-mail", source: { id: "briefing", version: 1 },
      decision: { id: decision.id, version: 1, scope: "project" } });
    context.saveSource({ id: "briefing", version: 2, label: "Campanha nova" });
    const reopened = workContext(cwd);
    expect(reopened.impact("briefing").deliveries.map((entry) => entry.id)).toEqual(["mail"]);
    reopened.saveDelivery({ id: "mail", version: 2, label: "E-mail atualizado", source: { id: "briefing", version: 2 } });
    expect(reopened.impact("briefing").deliveries).toEqual([]);
    expect(reopened.read().deliveries).toHaveLength(2);
  });

  it("compares the same local context with Jev off and on, then falls back on abstention", async () => {
    writeFileSync(join(cwd, "jev-config.json"), JSON.stringify({ enabled: true, endpoint: "http://127.0.0.1:11434" }));
    const store = new MemoryStore(cwd);
    store.upsert({ title: "Campanha Natal", body: "Primeira referência", scope: "project", type: "decision" });
    store.upsert({ title: "Campanha", body: "Segunda referência", scope: "project", type: "decision" });
    const reply = vi.fn<typeof import("../jev/hook-advisory.js").jevAdvise>(async () => ({
      verdict: "approve", rationale: "B", confidence: 1,
    }) as Awaited<ReturnType<typeof import("../jev/hook-advisory.js").jevAdvise>>);
    const context = workContext(cwd, reply);
    const baseline = await context.retrieve({ query: "campanha natal" });
    const assisted = await context.retrieve({ query: "campanha natal", useJev: true });
    expect(assisted.advice).toBe("used");
    expect(assisted.refs[0]).toEqual(baseline.refs[1]);
    expect(assisted.bytes).toBe(baseline.bytes);
    reply.mockResolvedValueOnce(null);
    const fallback = await context.retrieve({ query: "campanha natal", useJev: true });
    expect(fallback.advice).toBe("fallback");
    expect(fallback.refs).toEqual(baseline.refs);
  });

  it("retrieves only unrestricted project context within the requested budget", async () => {
    const store = new MemoryStore(cwd);
    store.upsert({ title: "Campanha", body: "Oferta pública", scope: "project", type: "decision" });
    store.upsert({ title: "Campanha sigilosa", body: "Restrita", scope: "project", type: "decision", recipients: ["other"] });
    store.upsert({ title: "Campanha pessoal", body: "Pessoal", scope: "user", type: "decision" });
    const result = await workContext(cwd).retrieve({ query: "campanha", maxBytes: 400, useJev: true });
    expect(result.text).toContain("Oferta pública");
    expect(result.text).not.toMatch(/sigilosa|pessoal/);
    expect(result.advice).toBe("fallback");
    expect(result.bytes).toBeLessThanOrEqual(400);
  });
});