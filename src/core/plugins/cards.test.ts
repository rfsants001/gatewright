import { describe, expect, it } from "vitest";
import type { GatewrightConfig } from "../config/config-store.js";
import { isPluginEnabled } from "./state.js";
import { pluginCards } from "./cards.js";
import type { ContentKind, PluginManifest } from "./types.js";

const counts = (over: Partial<Record<ContentKind, number>> = {}): Record<ContentKind, number> => ({
  skill: 0, agent: 0, command: 0, mcp: 0, hook: 0, rule: 0, ...over,
});

function manifest(over: Partial<PluginManifest> & Pick<PluginManifest, "id" | "label">): PluginManifest {
  return {
    source: { kind: "builtin", location: over.id },
    root: `/plugins/${over.id}`,
    content: { items: [], counts: counts({ skill: 3 }) },
    ...over,
  };
}

const essentials = manifest({ id: "gatewright-essentials", label: "Gatewright essentials", version: "1.0.0", license: "MIT" });
const defaultsOn = (): boolean => true;
const ids = (cards: { id: string }[]): string[] => cards.map((c) => c.id);

describe("pluginCards", () => {
  it("empty config yields only the manifests plus the Jev card", () => {
    const cards = pluginCards({ manifests: [essentials], defaults: defaultsOn, config: {} });
    expect(ids(cards)).toEqual(["gatewright-essentials", "jev"]);
    expect(cards[1]).toEqual({ id: "jev", label: "Jev", kind: "jev", origin: "Jev", enabled: false, canToggle: true });
  });

  it("one card per manifest with origin, version, license and counts", () => {
    const git = manifest({
      id: "ecc",
      label: "ECC",
      source: { kind: "git", location: "https://github.com/affaan-m/ECC.git", ref: "1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b" },
      version: "2.0.0",
      content: { items: [], counts: counts({ skill: 328, agent: 72 }) },
    });
    const local = manifest({ id: "local-one", label: "Local", source: { kind: "local", location: "/home/x/local" } });
    const npm = manifest({ id: "npm-one", label: "Npm", source: { kind: "npm", location: "pkg", ref: "1.2.3" } });
    const cards = pluginCards({ manifests: [git, local, npm], defaults: defaultsOn, config: {} });
    const ecc = cards.find((c) => c.id === "ecc");
    expect(ecc).toMatchObject({
      kind: "plugin",
      origin: "Git · ECC @ 1a2b3c4",
      version: "2.0.0",
      counts: { skill: 328, agent: 72, command: 0, mcp: 0, hook: 0, rule: 0 },
      enabled: true,
      canToggle: true,
    });
    expect(ecc).not.toHaveProperty("license");
    expect(cards.find((c) => c.id === "local-one")?.origin).toBe("Pasta local");
    expect(cards.find((c) => c.id === "npm-one")?.origin).toBe("Pacote");
  });

  it("omits optional fields entirely when absent (exactOptionalPropertyTypes)", () => {
    const [card] = pluginCards({ manifests: [manifest({ id: "bare", label: "Bare" })], defaults: defaultsOn, config: {} });
    expect(card).not.toHaveProperty("version");
    expect(card).not.toHaveProperty("license");
    expect(card?.origin).toBe("Builtin");
  });

  it("enabled comes from config.plugins, falling back to defaults(manifest)", () => {
    const config: GatewrightConfig = { plugins: [{ id: "gatewright-essentials", enabled: false }] };
    const off = pluginCards({ manifests: [essentials], defaults: defaultsOn, config });
    expect(off.find((c) => c.id === "gatewright-essentials")?.enabled).toBe(false);

    const byDefault = pluginCards({ manifests: [essentials], defaults: (m) => m.id === "gatewright-essentials", config: {} });
    expect(byDefault.find((c) => c.id === "gatewright-essentials")?.enabled).toBe(true);
    expect(isPluginEnabled(undefined, false)).toBe(false);
  });

  it("essentials off via config.plugins even when defaults say on", () => {
    const config: GatewrightConfig = { plugins: [{ id: "gatewright-essentials", enabled: false }] };
    const cards = pluginCards({ manifests: [essentials], defaults: defaultsOn, config });
    expect(cards.filter((c) => c.id === "gatewright-essentials")).toHaveLength(1);
    expect(cards.find((c) => c.id === "gatewright-essentials")?.enabled).toBe(false);
  });

  it("mcp modules become mcp cards with the module's enabled flag", () => {
    const config: GatewrightConfig = {
      modules: [
        { id: "rea", kind: "mcp", enabled: true, provider: "external" },
        { id: "off-mcp", kind: "mcp", enabled: false, provider: "external" },
        { id: "jev-mod", kind: "jev", enabled: true, provider: "internal" },
      ],
    };
    const cards = pluginCards({ manifests: [], defaults: defaultsOn, config });
    expect(cards.find((c) => c.id === "rea")).toEqual({ id: "rea", label: "rea", kind: "mcp", origin: "MCP", enabled: true, canToggle: true });
    expect(cards.find((c) => c.id === "off-mcp")?.enabled).toBe(false);
    expect(cards.find((c) => c.id === "jev-mod")).toBeUndefined();
  });

  it("packages become package cards (enabled, not toggleable) with version when known", () => {
    const config: GatewrightConfig = { packages: [{ id: "litellm", installedAt: "2026-01-01", version: "1.4.0" }] };
    const cards = pluginCards({ manifests: [], defaults: defaultsOn, config });
    expect(cards.find((c) => c.id === "litellm")).toEqual({
      id: "litellm", label: "litellm", kind: "package", origin: "Pacote", version: "1.4.0", enabled: true, canToggle: false,
    });
  });

  it("graphify appears once when an mcp module shares the package id", () => {
    const config: GatewrightConfig = {
      modules: [{ id: "graphify", kind: "mcp", enabled: true, provider: "external" }],
      packages: [{ id: "graphify", installedAt: "2026-01-01" }],
    };
    const cards = pluginCards({ manifests: [], defaults: defaultsOn, config });
    const graphify = cards.filter((c) => c.id === "graphify");
    expect(graphify).toHaveLength(1);
    expect(graphify[0]?.kind).toBe("mcp");
  });

  it("a manifest wins over a package and an mcp module with the same id", () => {
    const config: GatewrightConfig = {
      modules: [{ id: "ecc", kind: "mcp", enabled: false, provider: "external" }],
      packages: [{ id: "ecc", installedAt: "x" }],
    };
    const cards = pluginCards({ manifests: [manifest({ id: "ecc", label: "ECC" })], defaults: defaultsOn, config });
    expect(cards.filter((c) => c.id === "ecc")).toHaveLength(1);
    expect(cards.find((c) => c.id === "ecc")?.kind).toBe("plugin");
  });

  it("providers become provider cards, not toggleable, always enabled", () => {
    const config: GatewrightConfig = {
      providers: [{ id: "ollama", endpoint: "http://127.0.0.1:11434/v1", model: "qwen" }],
    };
    const cards = pluginCards({ manifests: [], defaults: defaultsOn, config });
    expect(cards.find((c) => c.id === "ollama")).toEqual({
      id: "ollama", label: "ollama", kind: "provider", origin: "Provedor", enabled: true, canToggle: false,
    });
  });

  it("jev card reflects config.jev.enabled === true only", () => {
    expect(pluginCards({ manifests: [], defaults: defaultsOn, config: { jev: { enabled: true } } }).find((c) => c.kind === "jev")?.enabled).toBe(true);
    expect(pluginCards({ manifests: [], defaults: defaultsOn, config: { jev: { model: "x" } } }).find((c) => c.kind === "jev")?.enabled).toBe(false);
  });

  it("nothing configured in the integrations disappears; all kinds present", () => {
    const config: GatewrightConfig = {
      jev: { enabled: true },
      modules: [{ id: "rea", kind: "mcp", enabled: true, provider: "external" }],
      packages: [{ id: "litellm", installedAt: "x" }],
      providers: [{ id: "ollama", endpoint: "http://127.0.0.1:11434/v1", model: "m" }],
    };
    const cards = pluginCards({ manifests: [essentials], defaults: defaultsOn, config });
    expect(ids(cards)).toEqual(["gatewright-essentials", "rea", "litellm", "jev", "ollama"]);
  });

  it("sorts plugins first (builtin first), then mcp, package, jev, provider; by label within groups", () => {
    const zeta = manifest({ id: "zeta", label: "Zeta", source: { kind: "local", location: "/z" } });
    const alpha = manifest({ id: "alpha", label: "Alpha", source: { kind: "local", location: "/a" } });
    const builtin = manifest({ id: "essentials", label: "Zz builtin" });
    const config: GatewrightConfig = {
      providers: [{ id: "prov", endpoint: "http://127.0.0.1:1/v1", model: "m" }],
      packages: [{ id: "pkg", installedAt: "x" }],
      modules: [{ id: "mcp-b", kind: "mcp", enabled: true, provider: "external" }, { id: "mcp-a", kind: "mcp", enabled: true, provider: "external" }],
    };
    const cards = pluginCards({ manifests: [zeta, alpha, builtin], defaults: defaultsOn, config });
    expect(ids(cards)).toEqual(["essentials", "alpha", "zeta", "mcp-a", "mcp-b", "pkg", "jev", "prov"]);
  });

  it("a manifest with id 'jev' wins and suppresses the Jev card", () => {
    const cards = pluginCards({ manifests: [manifest({ id: "jev", label: "Jev plugin" })], defaults: defaultsOn, config: {} });
    expect(cards.filter((c) => c.id === "jev")).toHaveLength(1);
    expect(cards.find((c) => c.id === "jev")?.kind).toBe("plugin");
  });

  it("is pure: same input gives the same output and does not mutate input", () => {
    const config: GatewrightConfig = { packages: [{ id: "p", installedAt: "x" }] };
    const manifests = [essentials];
    const snapshot = JSON.stringify({ config, manifests });
    const a = pluginCards({ manifests, defaults: defaultsOn, config });
    const b = pluginCards({ manifests, defaults: defaultsOn, config });
    expect(a).toEqual(b);
    expect(JSON.stringify({ config, manifests })).toBe(snapshot);
  });
});
