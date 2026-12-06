import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildPluginBrief } from "./brief.js";
import { PLUGIN_RULES_MAX_CHARS, readPluginRules, setPluginPriority, setPluginTaskHints, writePluginRules } from "./rules.js";
import { pluginStates, setPluginEnabled } from "./state.js";
import { contentKinds, type PluginItem, type PluginManifest } from "./types.js";

const dirs: string[] = [];
const tmp = (): string => { const d = mkdtempSync(join(tmpdir(), "rules-")); dirs.push(d); return d; };
const env = { ...process.env };
let cwd: string;
beforeEach(() => { process.env.GATEWRIGHT_HOME = tmp(); cwd = tmp(); });
afterEach(() => { process.env = { ...env }; dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })); });

function manifest(id: string): PluginManifest {
  const items = [{ kind: "skill", id: "s", name: "s", path: "p" }] as PluginItem[];
  const counts = Object.fromEntries(contentKinds.map((k) => [k, items.filter((i) => i.kind === k).length])) as PluginManifest["content"]["counts"];
  return { id, label: id, source: { kind: "local", location: "/x" }, root: "/nonexistent", content: { items, counts } };
}

describe("plugin rules file", () => {
  it("is empty when missing, round-trips, and reports the cap", () => {
    expect(readPluginRules(cwd)).toEqual({ text: "", maxChars: PLUGIN_RULES_MAX_CHARS });
    writePluginRules(cwd, "vídeo → HyperFrames\n");
    expect(readFileSync(join(cwd, ".gatewright", "rules", "plugins.md"), "utf8")).toBe("vídeo → HyperFrames\n");
    expect(readPluginRules(cwd).text).toBe("vídeo → HyperFrames\n");
  });
  it("refuses text over the cap in pt-BR and leaves the file alone", () => {
    expect(() => writePluginRules(cwd, "x".repeat(PLUGIN_RULES_MAX_CHARS))).not.toThrow();
    expect(() => writePluginRules(cwd, "x".repeat(PLUGIN_RULES_MAX_CHARS + 1))).toThrow(/passam do limite/);
    expect(readPluginRules(cwd).text).toHaveLength(PLUGIN_RULES_MAX_CHARS);
  });
  it("writes no temp leftovers", () => {
    writePluginRules(cwd, "a");
    expect(existsSync(join(cwd, ".gatewright", "rules", "plugins.md"))).toBe(true);
  });
});

describe("priority and hints", () => {
  it("validates the priority range and integers", () => {
    expect(() => setPluginPriority(cwd, "hyperframes", 101)).toThrow(/-100 a 100/);
    expect(() => setPluginPriority(cwd, "hyperframes", -101)).toThrow();
    expect(() => setPluginPriority(cwd, "hyperframes", 1.5)).toThrow();
    expect(() => setPluginPriority(cwd, "Bad Id", 1)).toThrow(/inválido/);
    setPluginPriority(cwd, "hyperframes", 100);
    expect(pluginStates(cwd).find((p) => p.id === "hyperframes")?.priority).toBe(100);
  });
  it("validates, trims and dedupes hints", () => {
    expect(setPluginTaskHints(cwd, "hyperframes", ["  vídeo ", "", "vídeo", "engenharia  reversa"])).toEqual(["vídeo", "engenharia reversa"]);
    expect(() => setPluginTaskHints(cwd, "hyperframes", Array.from({ length: 11 }, (_, i) => `t${i}`))).toThrow(/No máximo 10/);
    expect(() => setPluginTaskHints(cwd, "hyperframes", ["x".repeat(61)])).toThrow(/60 caracteres/);
    expect(() => setPluginTaskHints(cwd, "hyperframes", ["x".repeat(60)])).not.toThrow();
  });
  it("survives later switch changes", () => {
    setPluginPriority(cwd, "hyperframes", 7);
    setPluginTaskHints(cwd, "hyperframes", ["vídeo"]);
    setPluginEnabled(cwd, "hyperframes", true);
    const state = pluginStates(cwd).find((p) => p.id === "hyperframes");
    expect(state).toMatchObject({ priority: 7, taskHints: ["vídeo"] });
  });
});

describe("brief (F4-003)", () => {
  it("shows the hint and the project rule 'vídeo → HyperFrames', deterministically", () => {
    writePluginRules(cwd, "vídeo → HyperFrames");
    setPluginTaskHints(cwd, "hyperframes", ["vídeo", "revisão de código"]);
    setPluginPriority(cwd, "hyperframes", 5);
    const opts = { manifests: [manifest("hyperframes"), manifest("other")], states: pluginStates(cwd).concat([{ id: "other", enabled: true }]), defaults: () => false };
    const a = buildPluginBrief(cwd, opts);
    expect(a.text).toContain("Use `hyperframes` para: vídeo, revisão de código.");
    expect(a.text).toMatch(/## Regras do projeto\nvídeo → HyperFrames$/);
    expect(a.text.indexOf("`hyperframes`, local folder, priority 5")).toBeLessThan(a.text.indexOf("(`other`"));
    expect(buildPluginBrief(cwd, opts).revision).toBe(a.revision);
  });
});
