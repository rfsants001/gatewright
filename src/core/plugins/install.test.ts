import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { applyInstall, proposeInstall, slugifyId } from "./install.js";
import { lockPath, readLock } from "./lock.js";
import { defaultEnabledFor, installedPlugins, pluginById } from "./registry.js";
import { enabledPluginSkills } from "./skills.js";
import { pluginStates } from "./state.js";

const T = { allowLocalForTests: true };
let tmp: string;
const prev = { home: process.env.GATEWRIGHT_HOME, skills: process.env.GATEWRIGHT_SKILLS_DIR };

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), "gw-install-"));
  process.env.GATEWRIGHT_HOME = join(tmp, "home");
  process.env.GATEWRIGHT_SKILLS_DIR = join(tmp, "no-builtin-skills"); // keep builtin out of the way
});
afterEach(() => {
  for (const [k, v] of [["GATEWRIGHT_HOME", prev.home], ["GATEWRIGHT_SKILLS_DIR", prev.skills]] as const) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  rmSync(tmp, { recursive: true, force: true });
});

const put = (root: string, rel: string, text: string): void => {
  const f = join(root, rel);
  mkdirSync(dirname(f), { recursive: true });
  writeFileSync(f, text);
};
const skill = (n: string): string => `---\nname: ${n}\ndescription: does ${n}\n---\nbody\n`;
const git = (cwd: string, ...args: string[]): string =>
  execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", "-c", "commit.gpgsign=false", ...args], { cwd, encoding: "utf8" }).trim();

function eccRepo(opts: { license?: boolean } = {}): { dir: string; first: string; head: string } {
  const dir = join(tmp, "ecc-src");
  mkdirSync(dir, { recursive: true });
  git(dir, "init", "-q");
  put(dir, "package.json", JSON.stringify({ name: "Everything-CC", version: "1.0.0", ...(opts.license === false ? {} : { license: "MIT" }) }));
  if (opts.license !== false) put(dir, "LICENSE", "MIT");
  put(dir, "skills/alpha/SKILL.md", skill("alpha"));
  put(dir, "skills/beta/SKILL.md", skill("beta"));
  put(dir, "agents/planner.md", "---\nname: planner\ndescription: plans\n---\n");
  put(dir, "hooks/hooks.json", JSON.stringify({ hooks: { Stop: [{ hooks: [{}] }] } }));
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", "one");
  const first = git(dir, "rev-parse", "HEAD");
  put(dir, "skills/gamma/SKILL.md", skill("gamma"));
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", "two");
  return { dir, first, head: git(dir, "rev-parse", "HEAD") };
}

const project = (name: string): string => {
  const d = join(tmp, name);
  mkdirSync(d, { recursive: true });
  return d;
};

describe("plugin install", () => {
  it("proposes with counts, hooks and license, applies to registry + lock + project", async () => {
    const repo = eccRepo();
    const { revision, preview } = await proposeInstall(repo.dir, T);
    expect(preview.id).toBe("everything-cc");
    expect(preview.counts).toMatchObject({ skill: 3, agent: 1, hook: 1 });
    expect(preview.hooksNeedApproval).toBe(1);
    expect(preview.license).toBe("MIT");
    expect(preview.warnings.some((w) => w.startsWith("Sem licença"))).toBe(false);
    expect(preview.source).toMatchObject({ kind: "git", ref: repo.head });
    expect(preview.items.find((i) => i.kind === "skill")).toMatchObject({ total: 3 });
    expect(readLock(lockPath("gate")).plugins).toEqual([]); // propose changes nothing

    const a = project("a");
    const b = project("b");
    const result = applyInstall(revision, { cwd: a });
    expect(result).toMatchObject({ id: "everything-cc", alreadyInstalled: false, enabledInProject: true });
    expect(result.root).toBe(join(tmp, "home", "plugins", "everything-cc", repo.head));
    expect(existsSync(join(result.root, "skills", "alpha", "SKILL.md"))).toBe(true);
    expect(existsSync(join(result.root, ".git"))).toBe(false);
    const entry = readLock(lockPath("gate")).plugins[0]!;
    expect(entry).toMatchObject({ id: "everything-cc", version: "1.0.0", source: { kind: "git", ref: repo.head } });
    expect(entry.contentHash).toMatch(/^[0-9a-f]{64}$/);
    expect(Number.isNaN(Date.parse(entry.installedAt))).toBe(false);
    expect(pluginStates(a)).toEqual([{ id: "everything-cc", enabled: true }]);

    const names = (cwd: string): string[] => enabledPluginSkills(cwd).map((s) => s.frontmatter.name).sort();
    expect(names(a)).toEqual(["alpha", "beta", "gamma"]);
    expect(names(b)).toEqual([]);
    expect(pluginById("everything-cc")?.content.counts.skill).toBe(3);
    expect(defaultEnabledFor(pluginById("everything-cc")!)).toBe(false);
    expect(installedPlugins().map((p) => p.id)).toContain("gatewright-essentials");
  });

  it("pins an explicit commit and HEAD otherwise", async () => {
    const repo = eccRepo();
    const old = await proposeInstall(`${repo.dir}#${repo.first}`, T);
    expect(old.preview.source.ref).toBe(repo.first);
    expect(old.preview.counts.skill).toBe(2);
    const head = await proposeInstall(repo.dir, T);
    expect(head.preview.source.ref).toBe(repo.head);
  });

  it("is idempotent for the same ref and keeps the id", async () => {
    const repo = eccRepo();
    const a = project("a");
    const r1 = applyInstall((await proposeInstall(repo.dir, T)).revision, { cwd: a });
    const r2 = applyInstall((await proposeInstall(repo.dir, T)).revision, { cwd: a, enableInProject: false });
    expect(r2).toMatchObject({ id: r1.id, alreadyInstalled: true });
    expect(readLock(lockPath("gate")).plugins).toHaveLength(1);
    expect(readdirSync(join(tmp, "home", "plugins", r1.id))).toEqual([repo.head]);
  });

  it("installs a local folder in place, pinned by content hash", async () => {
    const dir = join(tmp, "mine");
    put(dir, "skills/solo/SKILL.md", skill("solo"));
    const { revision, preview } = await proposeInstall(dir);
    expect(preview.source).toEqual({ kind: "local", location: dir });
    expect(preview.id).toBe("mine");
    expect(preview.warnings).toContain("Sem licença: confirme antes de instalar");
    const cwd = project("p");
    const r = applyInstall(revision, { cwd, confirmUnlicensed: true });
    expect(r.root).toBe(dir);
    expect(existsSync(join(tmp, "home", "plugins"))).toBe(false); // not copied
    expect(enabledPluginSkills(cwd).map((s) => s.frontmatter.name)).toEqual(["solo"]);
  });

  it("rejects a local folder that changed after the review", async () => {
    const dir = join(tmp, "mine");
    put(dir, "skills/solo/SKILL.md", skill("solo"));
    const { revision } = await proposeInstall(dir);
    put(dir, "skills/solo/extra.txt", "changed");
    expect(() => applyInstall(revision, { cwd: project("p"), confirmUnlicensed: true })).toThrow(/mudou/);
  });

  it("warns when there is no license and de-duplicates ids", async () => {
    const repo = eccRepo({ license: false });
    const p1 = await proposeInstall(repo.dir, T);
    expect(p1.preview.warnings).toContain("Sem licença: confirme antes de instalar");
    applyInstall(p1.revision, { cwd: project("a"), confirmUnlicensed: true });
    // Another source with the same name gets a suffix.
    const other = join(tmp, "other");
    put(other, "package.json", JSON.stringify({ name: "everything-cc" }));
    put(other, "skills/x/SKILL.md", skill("x"));
    expect((await proposeInstall(other)).preview.id).toBe("everything-cc-2");
  });

  it("accepts only https and rejects bad input", async () => {
    await expect(proposeInstall("http://github.com/a/b")).rejects.toThrow(/https/);
    await expect(proposeInstall("ssh://git@github.com/a/b")).rejects.toThrow(/https/);
    await expect(proposeInstall("git@github.com:a/b.git")).rejects.toThrow();
    await expect(proposeInstall("https://github.com/a/b/commit/main")).rejects.toThrow(/commit/);
    await expect(proposeInstall(`https://github.com/a/b#nothex`)).rejects.toThrow(/Commit/);
    await expect(proposeInstall(join(tmp, "missing"))).rejects.toThrow(/não encontrada/);
  });

  it("rejects unknown or expired revisions", async () => {
    expect(() => applyInstall("nope", { cwd: project("a") })).toThrow(/expirou/);
    const dir = join(tmp, "mine");
    put(dir, "skills/solo/SKILL.md", skill("solo"));
    const { revision } = await proposeInstall(dir);
    applyInstall(revision, { cwd: project("a"), confirmUnlicensed: true });
    expect(() => applyInstall(revision, { cwd: project("a") })).toThrow(/expirou/);
  });

  it("slugifies ids", () => {
    expect(slugifyId("@scope/My Plugin!")).toBe("my-plugin");
    expect(slugifyId("123abc")).toBe("p-123abc");
    expect(slugifyId("***")).toBe("plugin");
  });
});

describe("sparse marketplace fetch", () => {
  function marketRepo(): string {
    const dir = join(tmp, "market-src");
    mkdirSync(dir, { recursive: true });
    git(dir, "init", "-q");
    git(dir, "config", "uploadpack.allowFilter", "true");
    git(dir, "config", "uploadpack.allowAnySHA1InWant", "true");
    put(dir, ".claude-plugin/marketplace.json", JSON.stringify({ name: "m", plugins: [{ name: "a", source: "./plugins/a" }, { name: "b", source: "./plugins/b" }] }));
    put(dir, "plugins/a/skills/sa/SKILL.md", skill("sa"));
    put(dir, "plugins/a/package.json", JSON.stringify({ name: "a", license: "MIT" }));
    put(dir, "plugins/b/skills/sb/SKILL.md", skill("sb"));
    put(dir, "docs/big.txt", "unrelated");
    git(dir, "add", "-A");
    git(dir, "commit", "-qm", "m");
    return dir;
  }
  const stagingDirs = (): string[] => readdirSync(process.env.TMPDIR!).filter((n) => n.startsWith("gw-plugin-"));
  let prevTmp: string | undefined;
  beforeEach(() => {
    prevTmp = process.env.TMPDIR;
    process.env.TMPDIR = join(tmp, "os-tmp"); // isolate staging dirs from parallel tests
    mkdirSync(process.env.TMPDIR, { recursive: true });
  });
  afterEach(() => {
    if (prevTmp === undefined) delete process.env.TMPDIR;
    else process.env.TMPDIR = prevTmp;
  });

  it("answers the 'N plugins' error from the marketplace file alone and leaves no staging dir", async () => {
    const dir = marketRepo();
    const before = stagingDirs().length;
    await expect(proposeInstall(dir, T)).rejects.toThrow(/tem 2 plugins: a, b\. Escolha um com @nome/);
    expect(stagingDirs().length).toBe(before);
  });

  it("with a selector fetches only that plugin's folder", async () => {
    const dir = marketRepo();
    const { preview, revision } = await proposeInstall(`${dir}@a`, T);
    expect(preview.source.kind).toBe("claude-plugin");
    expect(preview.counts.skill).toBe(1);
    expect(preview.items[0]!.names).toEqual(["sa"]);
    const { applyInstall: apply } = await import("./install.js");
    const res = apply(revision, { cwd: project("p"), confirmUnlicensed: true });
    expect(existsSync(join(res.root, "skills/sa/SKILL.md"))).toBe(true);
    expect(existsSync(join(res.root, "skills/sb"))).toBe(false);
    expect(existsSync(join(res.root, "docs"))).toBe(false);
    expect(existsSync(join(res.root, "plugins"))).toBe(false);
  });

  it("for a plugin at the marketplace root, skips unrelated folders but keeps root skill folders whole", async () => {
    const dir = join(tmp, "root-src");
    mkdirSync(dir, { recursive: true });
    git(dir, "init", "-q");
    git(dir, "config", "uploadpack.allowFilter", "true");
    git(dir, "config", "uploadpack.allowAnySHA1InWant", "true");
    put(dir, ".claude-plugin/marketplace.json", JSON.stringify({ name: "m", plugins: [{ name: "r", source: "./" }] }));
    put(dir, "package.json", JSON.stringify({ name: "r", license: "MIT" }));
    put(dir, "skills/one/SKILL.md", skill("one"));
    put(dir, "rootskill/SKILL.md", skill("rootskill"));
    put(dir, "rootskill/references/x.md", "ref");
    put(dir, "apps/huge/data.bin", "unrelated");
    git(dir, "add", "-A");
    git(dir, "commit", "-qm", "r");
    const { preview, revision } = await proposeInstall(dir, T);
    expect(preview.counts.skill).toBe(2);
    const res = applyInstall(revision, { cwd: project("p2") });
    expect(existsSync(join(res.root, "rootskill/references/x.md"))).toBe(true);
    expect(existsSync(join(res.root, "apps"))).toBe(false);
  });

  it("keeps a plain git repo working (whole tree)", async () => {
    const repo = eccRepo();
    expect((await proposeInstall(repo.dir, T)).preview.counts).toMatchObject({ skill: 3 });
  });
});

describe("stale staging cleanup", () => {
  it("removes only marked gw-plugin-* dirs older than an hour", async () => {
    const { sweepStaleStaging, makeStagingDir, STAGING_MARKER } = await import("./install.js");
    const root = join(tmp, "fake-tmp");
    mkdirSync(root);
    const mk = (name: string, marker: boolean, ageMin: number): string => {
      const d = join(root, name);
      mkdirSync(d);
      if (marker) {
        writeFileSync(join(d, STAGING_MARKER), "x");
        const t = new Date(Date.now() - ageMin * 60_000);
        utimesSync(join(d, STAGING_MARKER), t, t);
      }
      return d;
    };
    const oldMarked = mk("gw-plugin-old", true, 120);
    const freshMarked = mk("gw-plugin-fresh", true, 5);
    const oldUnmarked = mk("gw-plugin-theirs", false, 0);
    const other = mk("other-old", true, 500);
    expect(sweepStaleStaging({ dir: root })).toBe(1);
    expect(existsSync(oldMarked)).toBe(false);
    for (const d of [freshMarked, oldUnmarked, other]) expect(existsSync(d)).toBe(true);
    const made = makeStagingDir();
    expect(existsSync(join(made, STAGING_MARKER))).toBe(true);
    rmSync(made, { recursive: true, force: true });
  });
});
