import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { CapabilityItem, CapabilityReport, CapabilityStatus } from "./capabilities.js";
import { availabilityMap, featureAvailability, featureCatalog, features, methodFeature } from "./features.js";

function report(statuses: Partial<Record<CapabilityItem["id"], CapabilityStatus>>): CapabilityReport {
  const ids: CapabilityItem["id"][] = ["git", "host.claude-code", "host.codex", "host.gemini", "host.opencode", "python", "docker", "ollama"];
  return {
    env: "local", checkedAt: "2026-12-01T12:00:00.000Z",
    items: ids.map((id) => ({ id, label: id, status: statuses[id] ?? "ok", ...(statuses[id] === "missing" ? { fix: `instale ${id}` } : {}) })),
  };
}

describe("feature registry", () => {
  it("maps every desktop bridge method to a feature", () => {
    const main = readFileSync(new URL("../../../desktop/main.mjs", import.meta.url), "utf8");
    const block = /const methods = new Set\(\[([\s\S]*?)\]\);/.exec(main)?.[1];
    expect(block).toBeDefined();
    const methods = [...block!.matchAll(/"([^"]+)"/g)].map((match) => match[1]!);
    expect(methods.length).toBeGreaterThan(30);
    const unmapped = methods.filter((method) => !(method in methodFeature));
    expect(unmapped).toEqual([]);
  });

  it("only references known features", () => {
    for (const feature of Object.values(methodFeature)) expect(features).toHaveProperty(feature);
  });

  it("keeps the zero-dependency core available with nothing installed", () => {
    const none = report({ git: "missing", "host.claude-code": "missing", "host.codex": "missing", "host.gemini": "missing",
      "host.opencode": "missing", python: "missing", docker: "missing", ollama: "missing" });
    const map = availabilityMap(none);
    for (const feature of ["project", "skills", "agents", "memory", "costs", "integrations", "mcp.server", "task.provider", "map"] as const) {
      expect(map[feature]).toEqual({ available: true });
    }
  });

  it("disables git features without git and says how to unlock them", () => {
    const result = featureAvailability(report({ git: "missing" }), "review.diff");
    expect(result).toEqual({ available: false, missing: [{ id: "git", label: "git", fix: "instale git" }] });
    expect(featureAvailability(report({ git: "missing" }), "gate.proportion").available).toBe(false);
  });

  it("requires the chosen host for host-scoped features", () => {
    const r = report({ "host.gemini": "missing" });
    expect(featureAvailability(r, "task.host", "gemini").available).toBe(false);
    expect(featureAvailability(r, "task.host", "claude-code").available).toBe(true);
  });

  it("does not disable a feature when detection could not tell (unknown)", () => {
    expect(featureAvailability(report({ git: "unknown" }), "review.diff")).toEqual({ available: true });
  });

  it("lists every feature with its requirements for the Ambiente screen", () => {
    const catalog = featureCatalog(report({ git: "missing" }));
    // The report has no WSL item (not a Windows host), so WSL projects are not listed.
    expect(catalog.map((entry) => entry.id).sort()).toEqual(Object.keys(features).filter((id) => id !== "projects.wsl").sort());
    expect(catalog.find((entry) => entry.id === "review.diff")).toMatchObject({ requires: ["git"], availability: { available: false } });
    expect(catalog.find((entry) => entry.id === "map")).toMatchObject({ requires: [], enhancedBy: ["git", "python"], availability: { available: true } });
  });
});
