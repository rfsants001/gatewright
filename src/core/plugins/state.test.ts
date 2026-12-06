import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FileArtifactStore } from "../artifact-store/artifact-store.js";
import { ConfigStore } from "../config/config-store.js";
import { enabledItems, isItemEnabled, isPluginEnabled, pluginStates, setItemEnabled, setItemsEnabled, setPluginEnabled } from "./state.js";
import type { PluginItem, PluginManifest } from "./types.js";

let dir: string;
let home: string;
let prev: string | undefined;
let store: ConfigStore;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "gw-plug-proj-"));
  home = mkdtempSync(join(tmpdir(), "gw-plug-home-"));
  prev = process.env.GATEWRIGHT_HOME;
  process.env.GATEWRIGHT_HOME = home;
  store = new ConfigStore(new FileArtifactStore());
});
afterEach(() => {
  if (prev === undefined) delete process.env.GATEWRIGHT_HOME;
  else process.env.GATEWRIGHT_HOME = prev;
  rmSync(dir, { recursive: true, force: true });
  rmSync(home, { recursive: true, force: true });
});

const skill: PluginItem = { kind: "skill", id: "review", name: "Review", path: "skills/review" };
const hook: PluginItem = { kind: "hook", id: "pre:0", name: "Pre", path: "hooks.json" };
const manifest: PluginManifest = {
  id: "demo",
  label: "Demo",
  source: { kind: "local", location: "/x" },
  root: "/x",
  content: { items: [skill, hook], counts: { skill: 1, agent: 0, command: 0, mcp: 0, hook: 1, rule: 0 } },
};

describe("plugin state", () => {
  it("switches a plugin on and off per project", () => {
    expect(pluginStates(dir, store)).toEqual([]);
    setPluginEnabled(dir, "demo", true, { store });
    expect(pluginStates(dir, store)).toEqual([{ id: "demo", enabled: true }]);
    setPluginEnabled(dir, "demo", false, { store });
    expect(isPluginEnabled(pluginStates(dir, store)[0], true)).toBe(false);
    expect(isPluginEnabled(undefined, true)).toBe(true);
    expect(isPluginEnabled(undefined, false)).toBe(false);
  });

  it("overrides a single item and keeps it when the plugin is toggled", () => {
    setItemEnabled(dir, "demo", "skill:review", false, { store });
    setPluginEnabled(dir, "demo", true, { store });
    const state = pluginStates(dir, store)[0];
    expect(state).toEqual({ id: "demo", enabled: true, items: { "skill:review": false } });
    expect(isItemEnabled(skill, state, true)).toBe(false);
  });

  it("keeps hooks off by default even when the plugin is on, until switched on", () => {
    setPluginEnabled(dir, "demo", true, { store });
    expect(enabledItems(manifest, pluginStates(dir, store)[0], false)).toEqual([skill]);
    setItemEnabled(dir, "demo", "hook:pre:0", true, { store });
    expect(enabledItems(manifest, pluginStates(dir, store)[0], false)).toEqual([skill, hook]);
  });

  it("disables every item when the plugin is off", () => {
    setItemEnabled(dir, "demo", "hook:pre:0", true, { store });
    setPluginEnabled(dir, "demo", false, { store });
    expect(enabledItems(manifest, pluginStates(dir, store)[0], true)).toEqual([]);
  });

  it("lets the project override the gate scope", () => {
    setPluginEnabled(dir, "demo", true, { scope: "gate", store });
    setItemEnabled(dir, "demo", "skill:review", false, { scope: "gate", store });
    expect(pluginStates(dir, store)[0]?.enabled).toBe(true);
    setPluginEnabled(dir, "demo", false, { store });
    setItemEnabled(dir, "demo", "hook:pre:0", true, { store });
    expect(pluginStates(dir, store)).toEqual([
      { id: "demo", enabled: false, items: { "skill:review": false, "hook:pre:0": true } },
    ]);
  });

  it("leaves old keys untouched and merges plugins by id on write", () => {
    store.write("project", { defaultEngine: "claude-code", modules: [{ id: "m", enabled: true } as never] }, dir);
    setPluginEnabled(dir, "a", true, { store });
    setPluginEnabled(dir, "b", true, { store });
    setPluginEnabled(dir, "a", false, { store });
    const cfg = store.read("project", dir);
    expect(cfg.defaultEngine).toBe("claude-code");
    expect(cfg.modules).toHaveLength(1);
    expect(cfg.plugins).toEqual([{ id: "a", enabled: false }, { id: "b", enabled: true }]);
  });

  it("works with configs that have no plugins key", () => {
    store.write("gate", { defaultEngine: "x" }, dir);
    expect(pluginStates(dir, store)).toEqual([]);
  });

  it("rejects invalid ids and item keys in pt-BR", () => {
    expect(() => setPluginEnabled(dir, "Bad Id", true, { store })).toThrow(/inválido/);
    expect(() => setItemEnabled(dir, "demo", "skill:" as never, true, { store })).toThrow(/inválida/);
    expect(() => setItemEnabled(dir, "demo", "nope:x" as never, true, { store })).toThrow(/inválida/);
  });

  it("sets many item switches in one write and rejects bad keys", () => {
    setItemsEnabled(dir, "demo", { "skill:review": false, "hook:pre:0": false }, { store });
    const state = pluginStates(dir, store).find((p) => p.id === "demo");
    expect(state?.items).toEqual({ "skill:review": false, "hook:pre:0": false });
    expect(() => setItemsEnabled(dir, "demo", { "bad key": true } as never, { store })).toThrow(/inválida/);
  });
});
