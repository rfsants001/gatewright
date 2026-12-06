import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildPluginBrief, buildPluginPrompt, enabledPlugins } from "./brief.js";
import { setPluginEnabled } from "./state.js";
import { ESSENTIALS_ID } from "./builtin.js";
import { contentKinds, type PluginItem, type PluginManifest, type PluginProjectState } from "./types.js";

const dirs: string[] = [];
const tmp = (): string => { const d = mkdtempSync(join(tmpdir(), "brief-")); dirs.push(d); return d; };
const env = { ...process.env };
beforeEach(() => { process.env.GATEWRIGHT_HOME = tmp(); });
afterEach(() => { process.env = { ...env }; dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })); });

function manifest(id: string, items: Partial<PluginItem>[], builtin = false): PluginManifest {
  const full = items.map((i) => ({ kind: "skill", id: i.name ?? "x", name: i.name ?? "x", path: "p", ...i }) as PluginItem);
  const counts = Object.fromEntries(contentKinds.map((k) => [k, full.filter((i) => i.kind === k).length])) as PluginManifest["content"]["counts"];
  return { id, label: id.toUpperCase(), source: builtin ? { kind: "builtin", location: id } : { kind: "local", location: "/x" },
    root: "/nonexistent", content: { items: full, counts } };
}
const on = (...ids: string[]): PluginProjectState[] => ids.map((id) => ({ id, enabled: true }));
const off = () => false;

describe("buildPluginBrief", () => {
  const a = manifest("alpha", [{ name: "code-review", description: "Reviews code" }, { kind: "mcp", name: "srv" }]);
  const b = manifest("beta", [{ name: "code-review", description: "Other review" }, { name: "video" }]);

  it("is byte-identical for the same state", () => {
    const x = buildPluginBrief("/p", { manifests: [a, b], states: on("alpha", "beta"), defaults: off });
    const y = buildPluginBrief("/p", { manifests: [b, a], states: on("beta", "alpha"), defaults: off });
    expect(x.text).toBe(y.text);
    expect(x.revision).toBe(y.revision);
    expect(x.revision).toMatch(/^[0-9a-f]{16}$/);
    expect(x.plugins).toEqual([{ id: "alpha", label: "ALPHA", items: 2 }, { id: "beta", label: "BETA", items: 2 }]);
  });

  it("omits disabled plugins and per-item switches that are off", () => {
    const brief = buildPluginBrief("/p", { manifests: [a, b], states: [{ id: "alpha", enabled: true, items: { "skill:code-review": false } }, { id: "beta", enabled: false }], defaults: off });
    expect(brief.text).toContain("ALPHA");
    expect(brief.text).not.toContain("BETA");
    expect(brief.text).not.toContain("Reviews code");
    expect(brief.plugins).toEqual([{ id: "alpha", label: "ALPHA", items: 1 }]);
  });

  it("resolves name collisions by priority, builtin last", () => {
    const withPriority = buildPluginBrief("/p", { manifests: [a, b], states: [{ id: "alpha", enabled: true }, { id: "beta", enabled: true, priority: 5 }], defaults: off });
    expect(withPriority.text).toContain("skill `code-review`: use `beta`; also offered by `alpha`");
    const tie = buildPluginBrief("/p", { manifests: [a, b], states: on("alpha", "beta"), defaults: off });
    expect(tie.text).toContain("use `alpha`; also offered by `beta`");
    const core = manifest("core", [{ name: "code-review" }], true);
    const vsBuiltin = buildPluginBrief("/p", { manifests: [core, b], states: on("core", "beta"), defaults: off });
    expect(vsBuiltin.text).toContain("use `beta`; also offered by `core`");
    expect(enabledPlugins("/p", { manifests: [core, b], states: on("core", "beta"), defaults: off }).map((p) => p.id)).toEqual(["beta", "core"]);
  });

  it("collapses to counts past the cap", () => {
    const big = manifest("big", Array.from({ length: 200 }, (_, i) => ({ name: `skill-${i}`, description: "d".repeat(80) })));
    const full = buildPluginBrief("/p", { manifests: [big], states: on("big"), defaults: off, maxChars: 1_000_000 });
    const capped = buildPluginBrief("/p", { manifests: [big], states: on("big"), defaults: off, maxChars: 12_000 });
    expect(full.text.length).toBeGreaterThan(12_000);
    expect(capped.text.length).toBeLessThan(12_000);
    expect(capped.text).toContain("Skills: 200");
    expect(capped.text).toContain("gate.plugins");
    expect(capped.text).not.toContain("skill-7 ");
  });

  it("appends the project rules file when present", () => {
    const cwd = tmp();
    const none = buildPluginBrief(cwd, { manifests: [a], states: on("alpha"), defaults: off });
    expect(none.text).not.toContain("Regras do projeto");
    mkdirSync(join(cwd, ".gatewright", "rules"), { recursive: true });
    writeFileSync(join(cwd, ".gatewright", "rules", "plugins.md"), "vídeo → HyperFrames\n");
    const withRules = buildPluginBrief(cwd, { manifests: [a], states: on("alpha"), defaults: off });
    expect(withRules.text).toMatch(/## Regras do projeto\nvídeo → HyperFrames$/);
    expect(withRules.revision).not.toBe(none.revision);
  });

  it("is empty when nothing is on", () => {
    expect(buildPluginBrief("/p", { manifests: [a], states: [], defaults: off }).text).toBe("");
  });
});

describe("buildPluginPrompt", () => {
  it("prepends the orchestration skill and follows the project state", () => {
    const cwd = tmp();
    const prompt = buildPluginPrompt(cwd);
    expect(prompt.pluginIds).toContain(ESSENTIALS_ID);
    expect(prompt.text).toContain("Never use, mention as available or try to load an item that is not listed");
    expect(prompt.text.indexOf("## Plugin brief")).toBeGreaterThan(prompt.text.indexOf("How to use it"));
    setPluginEnabled(cwd, ESSENTIALS_ID, false);
    const none = buildPluginPrompt(cwd);
    expect(none.text).toBe("");
    expect(none.pluginIds).toEqual([]);
  });
});
