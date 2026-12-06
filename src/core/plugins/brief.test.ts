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

  it("collapses gradually: names of top plugins survive the cap", () => {
    const d = "d".repeat(100);
    const big = manifest("big", [
      ...Array.from({ length: 10 }, (_, i) => ({ name: `big-skill-${i}`, description: d })),
      ...Array.from({ length: 72 }, (_, i) => ({ kind: "agent", name: `agent-${i}`, description: d }) as Partial<PluginItem>),
      ...Array.from({ length: 99 }, (_, i) => ({ kind: "command", name: `cmd-${i}`, description: d }) as Partial<PluginItem>),
      ...Array.from({ length: 122 }, (_, i) => ({ kind: "rule", name: `rule-${i}`, description: d }) as Partial<PluginItem>),
    ]);
    const other = manifest("other", Array.from({ length: 9 }, (_, i) => ({ name: `other-skill-${i}`, description: d })));
    const opts = { manifests: [big, other], states: [{ id: "big", enabled: true, priority: 5 }, { id: "other", enabled: true }], defaults: off };
    const full = buildPluginBrief("/p", { ...opts, maxChars: 1_000_000 });
    expect(full.text.length).toBeGreaterThan(30_000);
    const capped = buildPluginBrief("/p", opts);
    expect(capped.text.length).toBeLessThanOrEqual(12_000);
    for (let i = 0; i < 10; i++) expect(capped.text).toContain(`big-skill-${i}`);
    for (let i = 0; i < 9; i++) expect(capped.text).toContain(`other-skill-${i}`);
    expect(capped.text).toContain("Rules: 122 itens; lista completa em gate.plugins/plugins_list");
    expect(capped.text).toContain("Commands: 99 itens");
    expect(capped.text).toContain("## Precedência");
    expect(capped.text).toContain("MCP servers listed here are reachable only when the host connection is applied");
    expect(buildPluginBrief("/p", opts).text).toBe(capped.text);
    expect(buildPluginBrief("/p", { ...opts, manifests: [other, big] }).revision).toBe(capped.revision);
  });

  it("collapses skill names of the lowest-precedence plugin first, then everything", () => {
    const mk = (id: string) => manifest(id, Array.from({ length: 60 }, (_, i) => ({ name: `${id}-s${i}`, description: "d" })));
    const states = [{ id: "hi", enabled: true, priority: 9 }, { id: "lo", enabled: true }];
    const mid = buildPluginBrief("/p", { manifests: [mk("hi"), mk("lo")], states, defaults: off, maxChars: 1_700 });
    expect(mid.text).toContain("hi-s59");
    expect(mid.text).not.toContain("lo-s0\n");
    expect(mid.text).toContain("Skills: 60 itens");
    const tiny = buildPluginBrief("/p", { manifests: [mk("hi"), mk("lo")], states, defaults: off, maxChars: 10 });
    expect(tiny.text).not.toContain("hi-s0\n");
    expect(tiny.text).toContain("gate.plugins/plugins_list");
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
