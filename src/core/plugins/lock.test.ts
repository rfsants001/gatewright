import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { contentHash, lockPath, readLock, removeLockEntry, upsertLockEntry, verifyEntry, writeLock } from "./lock.js";
import type { PluginLockEntry } from "./types.js";

let tmp: string;
const prevHome = process.env.GATEWRIGHT_HOME;

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), "gw-lock-"));
  process.env.GATEWRIGHT_HOME = join(tmp, "home");
});
afterEach(() => {
  if (prevHome === undefined) delete process.env.GATEWRIGHT_HOME;
  else process.env.GATEWRIGHT_HOME = prevHome;
  rmSync(tmp, { recursive: true, force: true });
});

const put = (root: string, rel: string, text: string): void => {
  const full = join(root, rel);
  mkdirSync(join(full, ".."), { recursive: true });
  writeFileSync(full, text);
};

const entry = (id: string, over: Partial<PluginLockEntry> = {}): PluginLockEntry => ({
  id,
  source: { kind: "local", location: "/x" },
  contentHash: "h",
  installedAt: "2026-12-03T00:00:00.000Z",
  ...over,
});

describe("contentHash", () => {
  it("is independent of creation order", () => {
    const a = join(tmp, "a");
    const b = join(tmp, "b");
    put(a, "x.md", "1");
    put(a, "d/y.md", "2");
    put(b, "d/y.md", "2");
    put(b, "x.md", "1");
    expect(contentHash(a)).toBe(contentHash(b));
    expect(contentHash(a)).toMatch(/^[0-9a-f]{64}$/);
  });

  it("changes on edit, add and remove", () => {
    const r = join(tmp, "p");
    put(r, "a.md", "1");
    const h0 = contentHash(r);
    put(r, "a.md", "2");
    const h1 = contentHash(r);
    expect(h1).not.toBe(h0);
    put(r, "b.md", "x");
    const h2 = contentHash(r);
    expect(h2).not.toBe(h1);
    rmSync(join(r, "b.md"));
    expect(contentHash(r)).toBe(h1);
  });

  it("ignores node_modules, .git and outside symlinks", () => {
    const r = join(tmp, "p");
    put(r, "a.md", "1");
    const h0 = contentHash(r);
    put(r, "node_modules/z/index.js", "junk");
    put(r, ".git/HEAD", "ref");
    put(tmp, "outside.txt", "secret");
    symlinkSync(join(tmp, "outside.txt"), join(r, "link.txt"));
    expect(contentHash(r)).toBe(h0);
  });

  it("throws in pt-BR for a missing root", () => {
    expect(() => contentHash(join(tmp, "nope"))).toThrow(/não encontrada/);
  });
});

describe("lock file", () => {
  it("resolves paths by scope", () => {
    expect(lockPath("gate")).toBe(join(tmp, "home", "plugins.lock"));
    expect(lockPath("project", "/proj")).toBe(join("/proj", ".gatewright", "plugins.lock"));
  });

  it("missing or malformed reads as empty", () => {
    const p = lockPath("gate");
    expect(readLock(p)).toEqual({ version: 1, plugins: [] });
    mkdirSync(join(tmp, "home"), { recursive: true });
    writeFileSync(p, "{nope");
    expect(readLock(p)).toEqual({ version: 1, plugins: [] });
  });

  it("round-trips byte-stable and sorted", () => {
    const p = lockPath("gate");
    writeLock(p, { version: 1, plugins: [entry("zeta"), entry("alpha")] });
    const text = readFileSync(p, "utf8");
    expect(text.endsWith("}\n")).toBe(true);
    expect(readLock(p).plugins.map((e) => e.id)).toEqual(["alpha", "zeta"]);
    writeLock(p, readLock(p));
    expect(readFileSync(p, "utf8")).toBe(text);
  });

  it("upsert replaces by id and remove drops it", () => {
    const p = lockPath("project", tmp);
    upsertLockEntry(p, entry("a", { contentHash: "1" }));
    upsertLockEntry(p, entry("b"));
    const lock = upsertLockEntry(p, entry("a", { contentHash: "2" }));
    expect(lock.plugins).toHaveLength(2);
    expect(readLock(p).plugins.find((e) => e.id === "a")?.contentHash).toBe("2");
    expect(removeLockEntry(p, "a").plugins.map((e) => e.id)).toEqual(["b"]);
    expect(removeLockEntry(p, "ghost").plugins).toHaveLength(1);
  });

  it("rejects invalid ids and git refs", () => {
    const p = lockPath("gate");
    expect(() => upsertLockEntry(p, entry("Bad_Id"))).toThrow(/Id de plugin inválido/);
    expect(() => upsertLockEntry(p, entry("1abc"))).toThrow(/inválido/);
    expect(() => upsertLockEntry(p, entry("g", { source: { kind: "git", location: "u", ref: "abc" } }))).toThrow(/Commit inválido/);
    expect(() => upsertLockEntry(p, entry("g", { source: { kind: "git", location: "u" } }))).toThrow(/Commit inválido/);
    expect(() =>
      upsertLockEntry(p, entry("g", { source: { kind: "git", location: "u", ref: "a".repeat(40) } })),
    ).not.toThrow();
  });
});

describe("verifyEntry", () => {
  it("reports ok, modified and missing", () => {
    const r = join(tmp, "p");
    put(r, "a.md", "1");
    const e = entry("p", { contentHash: contentHash(r) });
    expect(verifyEntry(e, r)).toEqual({ status: "ok", actualHash: e.contentHash });
    put(r, "a.md", "changed");
    const v = verifyEntry(e, r);
    expect(v.status).toBe("modified");
    expect(v.actualHash).not.toBe(e.contentHash);
    expect(verifyEntry(e, join(tmp, "gone"))).toEqual({ status: "missing" });
  });
});
