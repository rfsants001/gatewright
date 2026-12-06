import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { ConfigStore } from "../core/config/config-store.js";
import { FileArtifactStore } from "../core/artifact-store/artifact-store.js";
import { JevConfigStore } from "../core/jev/config-store.js";
import { withAdvisory } from "../core/jev/advisory.js";
import { ABSTAIN, type ActionCard } from "../core/jev/types.js";
import { jevModels, jevSave, jevStatus, jevTest, sameEndpoint, suggestModel, type JevPanelDeps } from "./jev-panel.js";

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

function setup(extra: JevPanelDeps = {}) {
  const dir = mkdtempSync(join(tmpdir(), "jev-panel-"));
  dirs.push(dir);
  const artifacts = new FileArtifactStore();
  const deps: JevPanelDeps = {
    artifacts, jevConfig: new JevConfigStore(artifacts, join(dir, "jev.config.json")), projectConfig: new ConfigStore(artifacts),
    fetchImpl: okFetch(["qwen2.5:7b"]), hardware: () => ({ totalRamGB: 16, freeRamGB: 8, cpuModel: "x", cpuCount: 8 }), ...extra,
  };
  const cwd = join(dir, "project");
  return { cwd, deps, dir };
}

const okFetch = (ids: string[]): typeof fetch => (async () => new Response(JSON.stringify({ data: ids.map((id) => ({ id })), models: ids.map((name) => ({ name })) }))) as typeof fetch;
const refused: typeof fetch = (async () => { throw Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNREFUSED" } }); }) as typeof fetch;
const card = (verdict: ActionCard["verdict"], confidence = 0.8, rationale = "ok"): ActionCard => ({ title: "t", verdict, confidence, rationale, evidence: [] });

describe("jev.save (JV-05)", () => {
  it("rejects endpoints that are not loopback http", () => {
    const { cwd, deps } = setup();
    for (const endpoint of ["http://192.168.1.5:11434", "https://127.0.0.1:11434", "http://example.com", "http://user:pw@127.0.0.1:11434", "http://127.0.0.1:11434/v1"])
      expect(() => jevSave(cwd, { endpoint, model: "m", enabled: true }, deps), endpoint).toThrow();
  });

  it("writes jev.config.json and the project's jev module, and reads it back", async () => {
    const { cwd, deps } = setup();
    const saved = jevSave(cwd, { cwd, endpoint: "http://127.0.0.1:11434/", model: "qwen2.5:7b", enabled: true, budget: { "proportion-gate": 5 }, timeoutMs: 45_000 }, deps);
    expect(saved).toMatchObject({ enabled: true, endpoint: "http://127.0.0.1:11434", model: "qwen2.5:7b", timeoutMs: 45_000, budget: { "proportion-gate": 5 } });
    expect(deps.jevConfig!.read()).toMatchObject({ enabled: true, model: "qwen2.5:7b" });
    expect(deps.projectConfig!.resolve(cwd).modules).toEqual([{ id: "jev", kind: "jev", provider: "internal", enabled: true }]);
    const status = await jevStatus(cwd, deps);
    expect(status.config.enabled).toBe(true);
    expect(status.detected.map((entry) => entry.label)).toEqual(["ollama", "lmstudio"]);
  });

  it("turning it off disables the module and the flag (JV-07)", () => {
    const { cwd, deps } = setup();
    jevSave(cwd, { endpoint: "http://127.0.0.1:11434", model: "m", enabled: true }, deps);
    const off = jevSave(cwd, { endpoint: "http://127.0.0.1:11434", model: "m", enabled: false }, deps);
    expect(off.enabled).toBe(false);
    expect(deps.projectConfig!.resolve(cwd).modules?.find((module) => module.id === "jev")?.enabled).toBe(false);
  });
});

describe("loopback endpoints are the same server", () => {
  it("treats localhost, 127.0.0.1 and [::1] as one host, ignoring a trailing slash", () => {
    expect(sameEndpoint("http://localhost:11434", "http://127.0.0.1:11434/")).toBe(true);
    expect(sameEndpoint("http://[::1]:11434", "http://127.0.0.1:11434")).toBe(true);
    expect(sameEndpoint("http://localhost:1234", "http://127.0.0.1:1234")).toBe(true);
  });

  it("keeps different ports and different protocols apart", () => {
    expect(sameEndpoint("http://localhost:11434", "http://127.0.0.1:1234")).toBe(false);
    expect(sameEndpoint("https://127.0.0.1:11434", "http://127.0.0.1:11434")).toBe(false);
  });
});

describe("model suggestion by hardware (JV-04)", () => {
  const hw = (totalRamGB: number) => ({ totalRamGB, freeRamGB: totalRamGB, cpuModel: "x", cpuCount: 4 });
  it("scales with RAM and never suggests a model above 8B", () => {
    expect(suggestModel(hw(4))).toBe("llama3.2:1b");
    expect(["qwen2.5:7b", "llama3.1:8b", "deepseek-r1:8b"]).toContain(suggestModel(hw(32)));
  });
});

describe("jev.models (JV-03)", () => {
  it("lists the endpoint's models and refuses non-loopback", async () => {
    const { deps } = setup({ fetchImpl: okFetch(["b", "a"]) });
    expect((await jevModels({ endpoint: "http://127.0.0.1:11434" }, deps)).map((model) => model.id)).toEqual(["a", "b"]);
    await expect(jevModels({ endpoint: "http://10.0.0.2:11434" }, deps)).rejects.toThrow();
  });
});

describe("jev api flavour", () => {
  it("saves the api, keeps old configs on ollama and rejects bad values", () => {
    const { cwd, deps } = setup();
    expect(jevSave(cwd, { endpoint: "http://127.0.0.1:1234", model: "phi-3", enabled: true, api: "openai" }, deps).api).toBe("openai");
    expect(new JevConfigStore(deps.artifacts!, join(cwd, "..", "jev.config.json")).read().api).toBe("openai");
    expect(() => jevSave(cwd, { endpoint: "http://127.0.0.1:1234", model: "m", enabled: true, api: "x" }, deps)).toThrow();
    const old = setup();
    new JevConfigStore(old.deps.artifacts!, join(old.cwd, "..", "jev.config.json")).write({ enabled: true, endpoint: "http://127.0.0.1:11434", model: "m" });
    expect(new JevConfigStore(old.deps.artifacts!, join(old.cwd, "..", "jev.config.json")).read().api).toBeUndefined();
  });

  it("status carries the flavour of each detected server", async () => {
    const fetchImpl = (async (url: string | URL | Request) => String(url).includes("1234")
      ? new Response(JSON.stringify({ data: [{ id: "phi-3" }] })) : new Response("{}", { status: 404 })) as typeof fetch;
    const { cwd, deps } = setup({ fetchImpl });
    expect((await jevStatus(cwd, deps)).detected).toEqual([{ label: "lmstudio", api: "openai", endpoint: "http://127.0.0.1:1234", models: ["phi-3"] }]);
  });

  it("jev.test against a fake LM Studio endpoint returns a verdict through the openai adapter", async () => {
    const hits: string[] = [];
    const fetchImpl = (async (url: string | URL | Request) => {
      const href = String(url);
      hits.push(href);
      if (href.endsWith("/v1/models")) return new Response(JSON.stringify({ data: [{ id: "phi-3" }] }));
      if (href.endsWith("/v1/chat/completions")) return new Response(JSON.stringify({ choices: [{ message: { content: '{"verdict":"approve","rationale":"safe","confidence":0.7}' } }] }));
      return new Response("{}", { status: 404 });
    }) as typeof fetch;
    const { cwd, deps } = setup({ fetchImpl });
    const result = await jevTest(cwd, { endpoint: "http://127.0.0.1:1234", model: "phi-3" }, deps);
    expect(result).toMatchObject({ ok: true, verdict: "approve", api: "openai" });
    expect(hits.some((h) => h.endsWith("/api/generate"))).toBe(false);
    expect(hits.some((h) => h.endsWith("/v1/chat/completions"))).toBe(true);
  });

  it("an old config without api keeps using /api/generate", async () => {
    const hits: string[] = [];
    const fetchImpl = (async (url: string | URL | Request) => {
      const href = String(url);
      hits.push(href);
      if (href.endsWith("/v1/models")) return new Response(JSON.stringify({ data: [{ id: "m" }] }));
      if (href.endsWith("/api/generate")) return new Response(JSON.stringify({ response: '{"verdict":"discard","rationale":"r","confidence":0.5}' }));
      return new Response("{}", { status: 404 });
    }) as typeof fetch;
    const { cwd, deps } = setup({ fetchImpl });
    new JevConfigStore(deps.artifacts!, join(cwd, "..", "jev.config.json")).write({ enabled: true, endpoint: "http://127.0.0.1:11434", model: "m" });
    const result = await jevTest(cwd, {}, deps);
    expect(result).toMatchObject({ ok: true, verdict: "discard", api: "ollama" });
    expect(hits.some((h) => h.endsWith("/api/generate"))).toBe(true);
  });

  it("a hand-typed endpoint is probed: /api/tags answers → ollama, otherwise openai", async () => {
    const mk = (tags: boolean) => (async (url: string | URL | Request) => {
      const href = String(url);
      if (href.endsWith("/api/tags")) return tags ? new Response("{}") : new Response("{}", { status: 404 });
      if (href.endsWith("/v1/models")) return new Response(JSON.stringify({ data: [{ id: "m" }] }));
      return new Response("{}", { status: 404 });
    }) as typeof fetch;
    const consult = async () => card("approve");
    const a = setup({ fetchImpl: mk(true) });
    expect((await jevTest(a.cwd, { endpoint: "http://127.0.0.1:8080", model: "m" }, { ...a.deps, consult })).api).toBe("ollama");
    const b = setup({ fetchImpl: mk(false) });
    expect((await jevTest(b.cwd, { endpoint: "http://127.0.0.1:8080", model: "m" }, { ...b.deps, consult })).api).toBe("openai");
  });
});

describe("jev.test (JV-06)", () => {
  const config = { endpoint: "http://127.0.0.1:11434", model: "qwen2.5:7b" };

  it("returns verdict and latency for approve and for a real abstain", async () => {
    let t = 0;
    const now = () => (t += 120);
    const { cwd, deps } = setup({ now });
    const approve = await jevTest(cwd, config, { ...deps, consult: async () => card("approve") });
    expect(approve).toMatchObject({ ok: true, verdict: "approve", latencyMs: 120 });
    const abstain = await jevTest(cwd, config, { ...deps, consult: async () => card("abstain", 0.2, "unsure") });
    expect(abstain).toMatchObject({ ok: true, verdict: "abstain" });
    expect((await jevStatus(cwd, deps)).lastTest).toMatchObject({ ok: true, verdict: "abstain" });
  });

  it("explains a refused connection in plain pt-BR", async () => {
    const { cwd, deps } = setup({ fetchImpl: refused });
    const result = await jevTest(cwd, config, { ...deps, consult: async () => { throw new Error("must not be called"); } });
    expect(result.ok).toBe(false);
    expect(result.error).toContain("Nada está ouvindo");
  });

  it("flags a model that is not installed and a model that did not answer", async () => {
    const { cwd, deps } = setup({ fetchImpl: okFetch(["other:1b"]) });
    expect((await jevTest(cwd, config, deps)).error).toContain("não está disponível");
    const silent = setup();
    const result = await jevTest(silent.cwd, config, { ...silent.deps, consult: async () => card(ABSTAIN.verdict, ABSTAIN.confidence, ABSTAIN.rationale) });
    expect(result).toMatchObject({ ok: false });
    expect(result.error).toContain("não respondeu");
  });
});

describe("JV-07: Jev is advisory", () => {
  it("a gate decision is the same with Jev off, and an approve/discard only annotates it", () => {
    const ctx = { cwd: "/p" } as never;
    const deny = { kind: "deny", reason: "grande demais" } as const;
    expect(withAdvisory(deny, undefined, ctx)).toEqual(deny);
    expect(withAdvisory(deny, () => null, ctx)).toEqual(deny);
    const annotated = withAdvisory(deny, () => card("approve"), ctx);
    expect(annotated.kind).toBe("deny");
  });
});
