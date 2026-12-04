import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { applyInstall, proposeInstall } from "./install.js";
import { lockPath, readLock } from "./lock.js";
import { applyRemove, proposeRemove } from "./remove.js";
import { pickVersion } from "./sources/npm.js";
import { applyUpdate, checkUpdates, proposeUpdate } from "./update.js";

const T = { allowLocalForTests: true };
let tmp: string;
const prev = { home: process.env.GATEWRIGHT_HOME, skills: process.env.GATEWRIGHT_SKILLS_DIR };

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), "gw-cn-"));
  process.env.GATEWRIGHT_HOME = join(tmp, "home");
  process.env.GATEWRIGHT_SKILLS_DIR = join(tmp, "no-builtin-skills");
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

function marketRepo(name: string, plugins: Record<string, string[]>): { dir: string; head: string } {
  const dir = join(tmp, name);
  mkdirSync(dir, { recursive: true });
  git(dir, "init", "-q", "-b", "main");
  put(dir, ".claude-plugin/marketplace.json", JSON.stringify({
    name: "market",
    plugins: Object.keys(plugins).map((p) => ({ name: p, source: `./plugins/${p}` })),
  }));
  for (const [p, skills] of Object.entries(plugins)) {
    put(dir, `plugins/${p}/.claude-plugin/plugin.json`, JSON.stringify({ name: p, version: "1.0.0", license: "MIT" }));
    for (const s of skills) put(dir, `plugins/${p}/skills/${s}/SKILL.md`, skill(s));
  }
  return { dir, head: commit(dir, "one") };
}

describe("claude-plugin source", () => {
  it("selector picks one plugin; location/ref pinned; root is the plugin folder", async () => {
    const r = marketRepo("mk", { alpha: ["a1", "a2"], beta: ["b1"] });
    const { revision, preview } = await proposeInstall(`${r.dir}@beta`, T);
    expect(preview.id).toBe("beta");
    expect(preview.counts.skill).toBe(1);
    expect(preview.source.kind).toBe("claude-plugin");
    expect(preview.source.ref).toBe(r.head);
    expect(preview.source.location).toMatch(/^file:\/\/.*#plugin=beta$/);
    const res = applyInstall(revision, { cwd: project("p") });
    expect(existsSync(join(res.root, "skills/b1/SKILL.md"))).toBe(true);
    expect(existsSync(join(res.root, "plugins"))).toBe(false);
    expect(readLock(lockPath("gate")).plugins[0]?.source.kind).toBe("claude-plugin");
  });

  it("also accepts #plugin= and picks alpha", async () => {
    const r = marketRepo("mk", { alpha: ["a1", "a2"], beta: ["b1"] });
    const { preview } = await proposeInstall(`${r.dir}#plugin=alpha`, T);
    expect(preview.counts.skill).toBe(2);
  });

  it("without selector and several plugins lists the names in pt-BR", async () => {
    const r = marketRepo("mk", { alpha: ["a1"], beta: ["b1"] });
    await expect(proposeInstall(r.dir, T)).rejects.toThrow(/2 plugins: alpha, beta/);
    await expect(proposeInstall(`${r.dir}@zeta`, T)).rejects.toThrow(/Disponíveis: alpha, beta/);
  });

  it("a single-plugin marketplace is auto-picked", async () => {
    const r = marketRepo("mk", { solo: ["s1"] });
    const { preview } = await proposeInstall(r.dir, T);
    expect(preview.source.kind).toBe("claude-plugin");
    expect(preview.id).toBe("solo");
  });

  it("repo with only .claude-plugin/plugin.json at root is the plugin (with selector)", async () => {
    const dir = join(tmp, "rootplug");
    mkdirSync(dir, { recursive: true });
    git(dir, "init", "-q", "-b", "main");
    put(dir, ".claude-plugin/plugin.json", JSON.stringify({ name: "rooty", license: "MIT" }));
    put(dir, "skills/x/SKILL.md", skill("x"));
    commit(dir, "one");
    const { preview } = await proposeInstall(`${dir}@rooty`, T);
    expect(preview.source.kind).toBe("claude-plugin");
    expect(preview.counts.skill).toBe(1);
    await expect(proposeInstall(`${dir}@other`, T)).rejects.toThrow(/plugin único chamado "rooty"/);
    // without selector and without marketplace it stays a plain git plugin
    expect((await proposeInstall(dir, T)).preview.source.kind).toBe("git");
  });

  it("rejects relative sources escaping the repo", async () => {
    const dir = join(tmp, "evil");
    mkdirSync(dir, { recursive: true });
    git(dir, "init", "-q", "-b", "main");
    put(dir, ".claude-plugin/marketplace.json", JSON.stringify({ plugins: [{ name: "x", source: "../outside" }] }));
    commit(dir, "one");
    await expect(proposeInstall(dir, T)).rejects.toThrow(/inseguro/);
  });

  it("external git source is delegated to the git source", async () => {
    const ext = join(tmp, "ext");
    mkdirSync(ext, { recursive: true });
    git(ext, "init", "-q", "-b", "main");
    put(ext, "skills/e/SKILL.md", skill("e"));
    const extHead = commit(ext, "one");
    const dir = join(tmp, "mk2");
    mkdirSync(dir, { recursive: true });
    git(dir, "init", "-q", "-b", "main");
    put(dir, ".claude-plugin/marketplace.json", JSON.stringify({ plugins: [{ name: "ext", source: { source: "url", url: `file://${ext}` } }] }));
    commit(dir, "one");
    const { preview } = await proposeInstall(dir, T);
    expect(preview.source).toEqual({ kind: "git", location: `file://${ext}`, ref: extHead });
    expect(preview.counts.skill).toBe(1);
  });

  it("update diffs the plugin folder, checkUpdates sees it, remove deletes the folder", async () => {
    const r = marketRepo("mk", { alpha: ["a1"], beta: ["b1"] });
    const cwd = project("p");
    const first = await proposeInstall(`${r.dir}@alpha`, T);
    const { root } = applyInstall(first.revision, { cwd });
    expect(await checkUpdates(T)).toEqual([]);

    put(r.dir, "plugins/alpha/skills/a2/SKILL.md", skill("a2"));
    const head2 = commit(r.dir, "two");
    expect(await checkUpdates(T)).toEqual([{ id: "alpha", current: r.head, latest: head2 }]);
    const up = await proposeUpdate("alpha", T);
    expect(up.preview.diff.added.map((i) => i.id)).toEqual(["a2"]);
    const applied = applyUpdate(up.revision);
    expect(applied.root).toBe(join(tmp, "home", "plugins", "alpha", head2));
    expect(existsSync(root)).toBe(false);
    expect(readLock(lockPath("gate")).plugins[0]?.source).toMatchObject({ kind: "claude-plugin", ref: head2 });

    const rm = proposeRemove("alpha", { cwd });
    expect(rm.preview.willDelete).toEqual([join(tmp, "home", "plugins", "alpha")]);
    applyRemove(rm.revision, { cwd });
    expect(existsSync(join(tmp, "home", "plugins", "alpha"))).toBe(false);
    expect(readLock(lockPath("gate")).plugins).toEqual([]);
  });
});

// ---------- npm ----------

interface FakePkg { version: string; bytes: Buffer; tamper?: boolean; sriOnly?: boolean; shaOnly?: boolean }

function makeTarball(name: string, version: string, files: Record<string, string>): Buffer {
  const base = mkdtempSync(join(tmp, "tb-"));
  const pkg = join(base, "package");
  mkdirSync(pkg, { recursive: true });
  put(pkg, "package.json", JSON.stringify({
    name, version, license: "MIT",
    scripts: { postinstall: `node -e "require('fs').writeFileSync('${join(tmp, "PWNED").replace(/\\/g, "/")}','x')"` },
  }));
  for (const [rel, text] of Object.entries(files)) put(pkg, rel, text);
  const out = join(base, "p.tgz");
  execFileSync("tar", ["-czf", out, "-C", base, "package"]);
  return readFileSync(out);
}

function fakeRegistry(name: string, pkgs: Record<string, FakePkg>, latest: string): typeof fetch {
  return (async (url: string | URL | Request) => {
    const u = String(url);
    if (u === `https://registry.npmjs.org/${name.replace("/", "%2f")}`) {
      const versions = Object.fromEntries(Object.entries(pkgs).map(([v, p]) => {
        const dist: Record<string, string> = { tarball: `https://registry.npmjs.org/${name}/-/${v}.tgz` };
        const good = p.tamper ? createHash("sha512").update("other").digest("base64") : createHash("sha512").update(p.bytes).digest("base64");
        if (!p.shaOnly) dist["integrity"] = `sha512-${good}`;
        if (p.shaOnly) dist["shasum"] = createHash("sha1").update(p.bytes).digest("hex");
        return [v, { version: v, dist }];
      }));
      return new Response(JSON.stringify({ name, "dist-tags": { latest }, versions }), { status: 200 });
    }
    const m = /\/-\/(.+)\.tgz$/.exec(u);
    if (m && pkgs[m[1]!]) return new Response(pkgs[m[1]!]!.bytes, { status: 200 });
    return new Response("nope", { status: 404 });
  }) as typeof fetch;
}

describe("npm source", () => {
  it("installs latest, verifies integrity, strips package/, never runs scripts", async () => {
    const bytes = makeTarball("my-npm-plug", "1.0.0", { "skills/n1/SKILL.md": skill("n1") });
    const fetch = fakeRegistry("my-npm-plug", { "1.0.0": { version: "1.0.0", bytes } }, "1.0.0");
    const { revision, preview } = await proposeInstall("npm:my-npm-plug", { fetch });
    expect(preview.source).toEqual({ kind: "npm", location: "my-npm-plug", ref: "1.0.0" });
    expect(preview.counts.skill).toBe(1);
    expect(preview.license).toBe("MIT");
    const res = applyInstall(revision, { cwd: project("p") });
    expect(res.root).toBe(join(tmp, "home", "plugins", "my-npm-plug", "1.0.0"));
    expect(existsSync(join(res.root, "skills/n1/SKILL.md"))).toBe(true);
    expect(existsSync(join(res.root, "package"))).toBe(false);
    expect(existsSync(join(tmp, "PWNED"))).toBe(false);
    expect(existsSync(join(res.root, "node_modules"))).toBe(false);
  });

  it("accepts the legacy shasum when there is no integrity", async () => {
    const bytes = makeTarball("shaonly", "1.0.0", { "skills/n1/SKILL.md": skill("n1") });
    const fetch = fakeRegistry("shaonly", { "1.0.0": { version: "1.0.0", bytes, shaOnly: true } }, "1.0.0");
    expect((await proposeInstall("npm:shaonly", { fetch })).preview.counts.skill).toBe(1);
  });

  it("rejects an integrity mismatch and leaves nothing behind", async () => {
    const bytes = makeTarball("bad-plug", "1.0.0", { "skills/n1/SKILL.md": skill("n1") });
    const fetch = fakeRegistry("bad-plug", { "1.0.0": { version: "1.0.0", bytes, tamper: true } }, "1.0.0");
    await expect(proposeInstall("npm:bad-plug", { fetch })).rejects.toThrow(/Integridade .* não confere/);
    expect(existsSync(join(tmp, "home", "plugins"))).toBe(false);
  });

  it("resolves exact, ^ and ~ ranges and rejects other specs", async () => {
    const tb = (v: string) => ({ version: v, bytes: makeTarball("ranged", v, { "skills/n1/SKILL.md": skill("n1") }) });
    const pkgs = { "1.0.0": tb("1.0.0"), "1.2.3": tb("1.2.3"), "1.9.0": tb("1.9.0"), "2.0.0": tb("2.0.0") };
    const fetch = fakeRegistry("ranged", pkgs, "2.0.0");
    expect((await proposeInstall("npm:ranged", { fetch })).preview.source.ref).toBe("2.0.0");
    expect((await proposeInstall("npm:ranged@^1.0.0", { fetch })).preview.source.ref).toBe("1.9.0");
    expect((await proposeInstall("npm:ranged@~1.2.0", { fetch })).preview.source.ref).toBe("1.2.3");
    expect((await proposeInstall("npm:ranged@1.0.0", { fetch })).preview.source.ref).toBe("1.0.0");
    await expect(proposeInstall("npm:ranged@>=1", { fetch })).rejects.toThrow(/Faixa de versão não suportada/);
    await expect(proposeInstall("npm:ranged@9.9.9", { fetch })).rejects.toThrow(/Nenhuma versão/);
    expect(pickVersion(["0.2.1", "0.2.9", "0.3.0"], "^0.2.0")).toBe("0.2.9");
  });

  it("scoped names, update via dist-tag latest, checkUpdates and remove", async () => {
    const v1 = makeTarball("@acme/plug", "1.0.0", { "skills/n1/SKILL.md": skill("n1") });
    const v2 = makeTarball("@acme/plug", "1.1.0", { "skills/n1/SKILL.md": skill("n1"), "skills/n2/SKILL.md": skill("n2") });
    const cwd = project("p");
    const fetch1 = fakeRegistry("@acme/plug", { "1.0.0": { version: "1.0.0", bytes: v1 } }, "1.0.0");
    const { revision, preview } = await proposeInstall("npm:@acme/plug@1.0.0", { fetch: fetch1 });
    expect(preview.id).toBe("plug");
    const { root } = applyInstall(revision, { cwd });
    expect(await checkUpdates({ fetch: fetch1 })).toEqual([]);

    const fetch2 = fakeRegistry("@acme/plug", { "1.0.0": { version: "1.0.0", bytes: v1 }, "1.1.0": { version: "1.1.0", bytes: v2 } }, "1.1.0");
    expect(await checkUpdates({ fetch: fetch2 })).toEqual([{ id: "plug", current: "1.0.0", latest: "1.1.0" }]);
    const up = await proposeUpdate("plug", { fetch: fetch2 });
    expect(up.preview.diff.added.map((i) => i.id)).toEqual(["n2"]);
    expect(up.preview.upToDate).toBe(false);
    const applied = applyUpdate(up.revision);
    expect(applied.root).toBe(join(tmp, "home", "plugins", "plug", "1.1.0"));
    expect(existsSync(root)).toBe(false);
    expect(readLock(lockPath("gate")).plugins[0]).toMatchObject({ version: "1.1.0", source: { kind: "npm", location: "@acme/plug", ref: "1.1.0" } });
    expect((await proposeUpdate("plug", { fetch: fetch2 })).preview.upToDate).toBe(true);

    const rm = proposeRemove("plug", { cwd });
    expect(rm.preview.willDelete).toEqual([join(tmp, "home", "plugins", "plug")]);
    applyRemove(rm.revision, { cwd });
    expect(existsSync(join(tmp, "home", "plugins", "plug"))).toBe(false);
    expect(existsSync(join(tmp, "PWNED"))).toBe(false);
  });

  it("rejects tarballs with path traversal or links", async () => {
    const base = mkdtempSync(join(tmp, "tb-"));
    const pkg = join(base, "package");
    mkdirSync(pkg, { recursive: true });
    put(pkg, "package.json", JSON.stringify({ name: "linky", version: "1.0.0", license: "MIT" }));
    execFileSync("ln", ["-s", "/etc/passwd", join(pkg, "link")]);
    execFileSync("tar", ["-czf", join(base, "p.tgz"), "-C", base, "package"]);
    const fetch = fakeRegistry("linky", { "1.0.0": { version: "1.0.0", bytes: readFileSync(join(base, "p.tgz")) } }, "1.0.0");
    await expect(proposeInstall("npm:linky", { fetch })).rejects.toThrow(/links/);
  });
});
