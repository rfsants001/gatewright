import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { applyInstall, proposeInstall } from "./install.js";
import { lockPath, readLock } from "./lock.js";
import { applyRemove, proposeRemove } from "./remove.js";
import { enabledPluginSkills } from "./skills.js";
import { parseGitInput, resolveRef } from "./sources/git.js";
import { pluginStates, setItemEnabled } from "./state.js";
import { applyUpdate, checkUpdates, proposeUpdate } from "./update.js";

const T = { allowLocalForTests: true };
let tmp: string;
const prev = { home: process.env.GATEWRIGHT_HOME, skills: process.env.GATEWRIGHT_SKILLS_DIR };

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), "gw-update-"));
  process.env.GATEWRIGHT_HOME = join(tmp, "home");
  process.env.GATEWRIGHT_SKILLS_DIR = join(tmp, "no-builtin-skills");
});
afterEach(() => {
  for (const [k, v] of [["GATEWRIGHT_HOME", prev.home], ["GATEWRIGHT_SKILLS_DIR", prev.skills]] as const) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  try { chmodSync(join(tmp, "home"), 0o755); } catch { /* may not exist */ }
  rmSync(tmp, { recursive: true, force: true });
});

const put = (root: string, rel: string, text: string): void => {
  const f = join(root, rel);
  mkdirSync(dirname(f), { recursive: true });
  writeFileSync(f, text);
};
const skill = (n: string, body = "body"): string => `---\nname: ${n}\ndescription: does ${n}\n---\n${body}\n`;
const git = (cwd: string, ...args: string[]): string =>
  execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", "-c", "commit.gpgsign=false", ...args], { cwd, encoding: "utf8" }).trim();
const commit = (dir: string, msg: string): string => {
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", msg);
  return git(dir, "rev-parse", "HEAD");
};
const project = (name: string): string => {
  const d = join(tmp, name);
  mkdirSync(d, { recursive: true });
  return d;
};

function repo(license = true): { dir: string; first: string } {
  const dir = join(tmp, "src");
  mkdirSync(dir, { recursive: true });
  git(dir, "init", "-q", "-b", "main");
  put(dir, "package.json", JSON.stringify({ name: "my-plug", version: "1.0.0", ...(license ? { license: "MIT" } : {}) }));
  put(dir, "skills/alpha/SKILL.md", skill("alpha"));
  put(dir, "skills/beta/SKILL.md", skill("beta"));
  put(dir, "agents/planner.md", "---\nname: planner\ndescription: plans\n---\n");
  return { dir, first: commit(dir, "one") };
}

async function install(dir: string, cwd: string, confirm = false): Promise<string> {
  const p = await proposeInstall(dir, T);
  return applyInstall(p.revision, { cwd, confirmUnlicensed: confirm }).root;
}

describe("plugin update", () => {
  it("diffs added/removed/changed items, counts new hooks, keeps switches, hooks stay off, drops old folder", async () => {
    const r = repo();
    const cwd = project("p");
    const oldRoot = await install(r.dir, cwd);
    setItemEnabled(cwd, "my-plug", "skill:beta", false);

    put(r.dir, "skills/alpha/SKILL.md", skill("alpha", "changed body"));
    put(r.dir, "skills/gamma/SKILL.md", skill("gamma"));
    put(r.dir, "hooks/hooks.json", JSON.stringify({ hooks: { Stop: [{ hooks: [{}] }] } }));
    rmSync(join(r.dir, "agents"), { recursive: true });
    const head = commit(r.dir, "two");

    const { revision, preview } = await proposeUpdate("my-plug", T);
    expect(preview.upToDate).toBe(false);
    expect(preview.from.ref).toBe(r.first);
    expect(preview.to.ref).toBe(head);
    expect(preview.diff.added.map((i) => `${i.kind}:${i.id}`).sort()).toEqual(["hook:Stop:0", "skill:gamma"]);
    expect(preview.diff.removed.map((i) => i.id)).toEqual(["planner"]);
    expect(preview.diff.changed.map((i) => i.id)).toEqual(["alpha"]);
    expect(preview.hooksAdded).toBe(1);
    expect(readLock(lockPath("gate")).plugins[0]!.source.ref).toBe(r.first); // propose changes nothing

    const res = applyUpdate(revision);
    expect(res.root).toBe(join(tmp, "home", "plugins", "my-plug", head));
    expect(existsSync(oldRoot)).toBe(false);
    expect(readLock(lockPath("gate")).plugins[0]).toMatchObject({ id: "my-plug", source: { ref: head }, installedAt: expect.any(String) });
    expect(pluginStates(cwd)[0]).toMatchObject({ id: "my-plug", enabled: true, items: { "skill:beta": false } });
    expect(enabledPluginSkills(cwd).map((s) => s.frontmatter.name).sort()).toEqual(["alpha", "gamma"]); // beta off, hook not a skill
    expect(pluginStates(cwd)[0]!.items?.["hook:Stop:0"]).toBeUndefined(); // new hook: no override = default off
  });

  it("reports up to date and refuses to apply", async () => {
    const r = repo();
    await install(r.dir, project("p"));
    const { revision, preview } = await proposeUpdate("my-plug", T);
    expect(preview.upToDate).toBe(true);
    expect(preview.diff).toEqual({ added: [], removed: [], changed: [] });
    expect(() => applyUpdate(revision)).toThrow(/mais recente/);
  });

  it("updates to an explicit target commit", async () => {
    const r = repo();
    await install(r.dir, project("p"));
    put(r.dir, "skills/gamma/SKILL.md", skill("gamma"));
    const second = commit(r.dir, "two");
    put(r.dir, "skills/delta/SKILL.md", skill("delta"));
    commit(r.dir, "three");
    const { preview } = await proposeUpdate("my-plug", { ...T, target: second });
    expect(preview.to.ref).toBe(second);
    expect(preview.diff.added.map((i) => i.id)).toEqual(["gamma"]);
  });

  it("keeps the old folder and lock when the lock write fails midway", async () => {
    if (process.getuid?.() === 0) return; // root ignores permissions
    const r = repo();
    const oldRoot = await install(r.dir, project("p"));
    put(r.dir, "skills/gamma/SKILL.md", skill("gamma"));
    const head = commit(r.dir, "two");
    const { revision } = await proposeUpdate("my-plug", T);
    chmodSync(join(tmp, "home"), 0o555); // lock file can't be rewritten
    expect(() => applyUpdate(revision)).toThrow();
    chmodSync(join(tmp, "home"), 0o755);
    expect(existsSync(oldRoot)).toBe(true);
    expect(existsSync(join(tmp, "home", "plugins", "my-plug", head))).toBe(false);
    expect(readLock(lockPath("gate")).plugins[0]!.source.ref).toBe(r.first);
  });

  it("requires confirmation when the license disappears", async () => {
    const r = repo();
    await install(r.dir, project("p"));
    put(r.dir, "package.json", JSON.stringify({ name: "my-plug", version: "2.0.0" }));
    commit(r.dir, "drop license");
    const { revision, preview } = await proposeUpdate("my-plug", T);
    expect(preview.licenseLost).toBe(true);
    expect(() => applyUpdate(revision)).toThrow(/licença/);
    expect(applyUpdate(revision, { confirmUnlicensed: true }).id).toBe("my-plug");
  });

  it("updates a local source by re-reading the folder", async () => {
    const dir = join(tmp, "mine");
    put(dir, "skills/solo/SKILL.md", skill("solo"));
    const cwd = project("p");
    applyInstall((await proposeInstall(dir)).revision, { cwd, confirmUnlicensed: true });
    expect((await proposeUpdate("mine")).preview.upToDate).toBe(true);
    put(dir, "skills/solo/SKILL.md", skill("solo", "new"));
    put(dir, "skills/duo/SKILL.md", skill("duo"));
    const { revision, preview } = await proposeUpdate("mine");
    expect(preview.diff.added.map((i) => i.id)).toEqual(["duo"]);
    expect(preview.diff.changed.map((i) => i.id)).toEqual(["solo"]);
    applyUpdate(revision, { confirmUnlicensed: true });
    expect(readLock(lockPath("gate")).plugins[0]!.contentHash).toBe(preview.to.contentHash);
    expect((await proposeUpdate("mine")).preview.upToDate).toBe(true);
  });

  it("checkUpdates for git and local", async () => {
    const r = repo();
    await install(r.dir, project("p"));
    const local = join(tmp, "mine");
    put(local, "skills/solo/SKILL.md", skill("solo"));
    applyInstall((await proposeInstall(local)).revision, { cwd: project("q"), confirmUnlicensed: true });
    expect(await checkUpdates(T)).toEqual([]);
    put(r.dir, "skills/gamma/SKILL.md", skill("gamma"));
    const head = commit(r.dir, "two");
    put(local, "skills/solo/SKILL.md", skill("solo", "x"));
    const found = await checkUpdates(T);
    expect(found.map((u) => u.id).sort()).toEqual(["mine", "my-plug"]);
    expect(found.find((u) => u.id === "my-plug")).toEqual({ id: "my-plug", current: r.first, latest: head });
  });
});

describe("plugin remove", () => {
  it("deletes only the owned folder and lock entry, clears the project state", async () => {
    const r = repo();
    const cwd = project("p");
    await install(r.dir, cwd);
    const other = join(tmp, "other-src");
    put(other, "package.json", JSON.stringify({ name: "other", license: "MIT" }));
    put(other, "skills/x/SKILL.md", skill("x"));
    const otherRoot = applyInstall((await proposeInstall(other)).revision, { cwd }).root;
    setItemEnabled(cwd, "my-plug", "skill:beta", false);

    const { revision, preview } = proposeRemove("my-plug", { cwd });
    expect(preview.willDelete).toEqual([join(tmp, "home", "plugins", "my-plug")]);
    expect(preview.currentProject).toMatchObject({ id: "my-plug", enabled: true });
    expect(preview.affects).toMatch(/todos os projetos/);
    const res = applyRemove(revision, { cwd });
    expect(res.deleted).toHaveLength(1);
    expect(existsSync(join(tmp, "home", "plugins", "my-plug"))).toBe(false);
    expect(existsSync(otherRoot)).toBe(true);
    expect(readLock(lockPath("gate")).plugins.map((e) => e.id)).toEqual(["other"]);
    expect(pluginStates(cwd).map((p) => p.id)).toEqual(["other"]);
  });

  it("never touches a local source folder", async () => {
    const dir = join(tmp, "mine");
    put(dir, "skills/solo/SKILL.md", skill("solo"));
    const cwd = project("p");
    applyInstall((await proposeInstall(dir)).revision, { cwd, confirmUnlicensed: true });
    const { revision, preview } = proposeRemove("mine");
    expect(preview.willDelete).toEqual([]);
    applyRemove(revision, { cwd });
    expect(existsSync(join(dir, "skills/solo/SKILL.md"))).toBe(true);
    expect(readLock(lockPath("gate")).plugins).toEqual([]);
    expect(pluginStates(cwd)).toEqual([]);
  });

  it("rejects builtin and unknown plugins", () => {
    expect(() => proposeRemove("gatewright-essentials")).toThrow(/só desligados/);
    expect(() => proposeRemove("nope")).toThrow(/não está instalado/);
    expect(() => applyRemove("bad")).toThrow(/expirou/);
  });
});

describe("git refs and license gate", () => {
  it("parses /tree/<branch> and keeps /tree/<sha>", () => {
    expect(parseGitInput("https://github.com/a/b/tree/feature/x")).toMatchObject({ url: "https://github.com/a/b", ref: "feature/x" });
    const sha = "a".repeat(40);
    expect(parseGitInput(`https://github.com/a/b/tree/${sha}`)).toMatchObject({ commit: sha });
    expect(parseGitInput("https://github.com/a/b/tree/main").commit).toBeUndefined();
    expect(() => parseGitInput("https://github.com/a/b/tree/--x")).toThrow(/inválido/);
  });

  it("resolves a branch or tag to its current commit; unknown ref errors", async () => {
    const r = repo();
    put(r.dir, "skills/gamma/SKILL.md", skill("gamma"));
    const head = commit(r.dir, "two");
    git(r.dir, "tag", "-a", "v1", "-m", "v1", r.first);
    git(r.dir, "branch", "feat");
    const url = `file://${r.dir}`;
    expect(await resolveRef(url, "main", T)).toBe(head);
    expect(await resolveRef(url, "feat", T)).toBe(head);
    expect(await resolveRef(url, "v1", T)).toBe(r.first);
    await expect(resolveRef(url, "nope", T)).rejects.toThrow(/Não encontrei/);
  });

  it("refuses an unlicensed install unless confirmed", async () => {
    const r = repo(false);
    const { revision, preview } = await proposeInstall(r.dir, T);
    expect(preview.license).toBeUndefined();
    expect(() => applyInstall(revision, { cwd: project("p") })).toThrow(/licença/);
    expect(readLock(lockPath("gate")).plugins).toEqual([]);
    expect(applyInstall(revision, { cwd: project("p"), confirmUnlicensed: true }).id).toBe("my-plug");
  });
});
