import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { entryEnv, ProjectRegistry } from "./registry.js";

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "gw-reg-env-")); });
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("project registry environments", () => {
  it("treats entries from before environments existed as local", () => {
    const file = join(dir, "projects.json");
    writeFileSync(file, JSON.stringify({ version: 1, projects: { "/a": { path: "/a", name: "a", configuredAt: "2026-11-01T00:00:00Z" } } }));
    const [entry] = new ProjectRegistry(file).list();
    expect(entryEnv(entry!)).toBe("local");
  });

  it("keeps the environment and the in-environment location", () => {
    const registry = new ProjectRegistry(join(dir, "projects.json"));
    registry.register({ path: "\\\\wsl.localhost\\Ubuntu\\home\\me\\app", name: "app", configuredAt: "t", env: "wsl:Ubuntu", location: "/home/me/app" });
    expect(registry.list()[0]).toMatchObject({ env: "wsl:Ubuntu", location: "/home/me/app" });
  });
});
