// Claude Code plugin marketplace source. The marketplace repo is fetched at a pinned commit
// through the safe git path (git.ts); `.claude-plugin/marketplace.json` lists plugins whose
// `source` is a relative folder (the plugin root) or another git repo (delegated to the git source).

import { cpSync, existsSync, readdirSync, lstatSync, readFileSync, realpathSync, renameSync, rmSync } from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { fetchGit, parseGitInput, resolveGit, resolveRef, SparseGit, type GitOptions } from "./git.js";

const SHORTHAND_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;
const SHA_RE = /^[0-9a-f]{40}$/;

export interface ClaudePluginInput {
  /** Repository input as git.ts understands it (https URL, or absolute path in tests). */
  repoInput: string;
  plugin?: string;
}

/** `owner/repo`, GitHub URL, optionally `@name` or `#plugin=name`; `#<sha>` still pins the commit. */
export function parseClaudePluginInput(input: string): ClaudePluginInput {
  let text = input.trim();
  let plugin: string | undefined;
  const sel = /#plugin=([^#]*)$/.exec(text);
  if (sel) {
    plugin = sel[1];
    text = text.slice(0, sel.index);
  } else {
    const slash = text.lastIndexOf("/");
    const at = text.indexOf("@", slash + 1);
    if (at !== -1) {
      plugin = text.slice(at + 1);
      text = text.slice(0, at);
    }
  }
  if (plugin !== undefined && !NAME_RE.test(plugin)) throw new Error(`Nome de plugin inválido: "${plugin}".`);
  if (!isAbsolute(text) && !text.startsWith("file://") && SHORTHAND_RE.test(text)) text = `https://github.com/${text}`;
  return { repoInput: text, ...(plugin ? { plugin } : {}) };
}

/** True when the input carries an explicit plugin selector (`@name` / `#plugin=name`). */
export const hasPluginSelector = (input: string): boolean => parseClaudePluginInput(input).plugin !== undefined;

/** Stored location: `<repo url>#plugin=<name>`. */
export const claudePluginLocation = (url: string, plugin: string): string => `${url}#plugin=${plugin}`;

export function splitLocation(location: string): { url: string; plugin?: string } {
  const i = location.indexOf("#plugin=");
  return i === -1 ? { url: location } : { url: location.slice(0, i), plugin: location.slice(i + 8) };
}

function readJson(file: string): Record<string, unknown> | undefined {
  try {
    const v: unknown = JSON.parse(readFileSync(file, "utf8"));
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}

export const hasMarketplace = (repoDir: string): boolean => existsSync(join(repoDir, ".claude-plugin", "marketplace.json"));

export type Picked =
  | { name: string; kind: "relative"; rel: string }
  | { name: string; kind: "external"; url: string; commit?: string; ref?: string };

const str = (v: unknown): string | undefined => (typeof v === "string" && v.trim() ? v.trim() : undefined);

function externalOf(name: string, source: Record<string, unknown>): Picked {
  const kind = str(source["source"]);
  let url: string | undefined;
  if (kind === "github") {
    const repo = str(source["repo"]);
    if (repo && SHORTHAND_RE.test(repo)) url = `https://github.com/${repo}`;
  } else if (kind === "url" || kind === "git") url = str(source["url"]);
  if (!url) throw new Error(`O plugin "${name}" aponta para uma origem que não sei ler.`);
  const sha = str(source["sha"])?.toLowerCase();
  const ref = str(source["ref"]);
  if (sha && !SHA_RE.test(sha)) throw new Error(`O plugin "${name}" traz um sha inválido.`);
  return { name, kind: "external", url, ...(sha ? { commit: sha } : {}), ...(ref ? { ref } : {}) };
}

/**
 * Chooses the plugin inside a fetched repo. Returns undefined when it is not a marketplace
 * and has no root plugin.json (so the caller may treat the repo as a plain git plugin).
 */
export function pickPlugin(repoDir: string, selector: string | undefined): Picked | undefined {
  const market = readJson(join(repoDir, ".claude-plugin", "marketplace.json"));
  if (!market) {
    if (hasMarketplace(repoDir)) throw new Error("O marketplace.json está ilegível ou não é um JSON válido.");
    const meta = readJson(join(repoDir, ".claude-plugin", "plugin.json"));
    if (!meta) {
      if (selector) throw new Error("Esse repositório não tem .claude-plugin/marketplace.json nem plugin.json.");
      return undefined;
    }
    const name = str(meta["name"]) ?? selector ?? "plugin";
    if (selector && selector !== name) throw new Error(`Esse repositório é um plugin único chamado "${name}", não "${selector}".`);
    return { name, kind: "relative", rel: "." };
  }
  const list = Array.isArray(market["plugins"]) ? (market["plugins"] as unknown[]) : [];
  const entries = list.filter((p): p is Record<string, unknown> => !!p && typeof p === "object" && typeof (p as { name?: unknown }).name === "string");
  if (entries.length === 0) throw new Error("O marketplace.json não lista nenhum plugin.");
  const names = entries.map((e) => String(e["name"]));
  let entry: Record<string, unknown> | undefined;
  if (selector) {
    entry = entries.find((e) => e["name"] === selector);
    if (!entry) throw new Error(`Não achei o plugin "${selector}" nesse marketplace. Disponíveis: ${names.join(", ")}.`);
  } else if (entries.length === 1) {
    entry = entries[0];
  } else {
    throw new Error(`Esse marketplace tem ${entries.length} plugins: ${names.join(", ")}. Escolha um com @nome (ex.: owner/repo@${names[0]}).`);
  }
  const name = String(entry!["name"]);
  const source = entry!["source"];
  if (typeof source === "string") {
    const root = str(obj(market["metadata"])["pluginRoot"]);
    let rel = source.trim();
    if (root && !rel.startsWith("./") && !rel.startsWith("/")) rel = `${root}/${rel}`;
    return { name, kind: "relative", rel };
  }
  if (source && typeof source === "object") return externalOf(name, source as Record<string, unknown>);
  throw new Error(`O plugin "${name}" não informa de onde vem (source).`);
}

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" ? (v as Record<string, unknown>) : {});

/** Absolute folder of a relative plugin inside `repoDir`; rejects anything escaping the repo. */
export function relativePluginDir(repoDir: string, rel: string): string {
  if (isAbsolute(rel) || rel.split(/[\\/]/).includes("..")) throw new Error(`Caminho de plugin inseguro no marketplace: "${rel}".`);
  const dir = resolve(repoDir, rel);
  const realRepo = realpathSync(repoDir);
  let real: string;
  try {
    real = realpathSync(dir);
  } catch {
    throw new Error(`A pasta do plugin não existe no repositório: "${rel}".`);
  }
  if (real !== realRepo && !real.startsWith(realRepo + sep)) throw new Error(`Caminho de plugin inseguro no marketplace: "${rel}".`);
  if (!lstatSync(real).isDirectory()) throw new Error(`O plugin "${rel}" não é uma pasta.`);
  return real;
}

/** Keeps only the selected plugin folder, at `<tempDir>/plugin` (the fetched repo is there on entry). */
export function extractRelative(tempDir: string, repoDir: string, rel: string): string {
  const sub = relativePluginDir(repoDir, rel);
  const realRepo = realpathSync(repoDir);
  if (sub === realRepo) return repoDir; // the repo root is the plugin
  const inside = relative(realRepo, sub);
  const holder = join(tempDir, "repo");
  renameSync(repoDir, holder);
  cpSync(join(holder, inside), repoDir, { recursive: true });
  rmSync(holder, { recursive: true, force: true });
  return repoDir;
}

/** For `external` plugins: pins the commit of the other repo and fetches it into `target`. */
export async function fetchExternal(p: Extract<Picked, { kind: "external" }>, target: string, opts: GitOptions): Promise<{ url: string; commit: string }> {
  const url = parseGitInput(p.url, opts).url;
  const commit = p.commit ?? (p.ref ? await resolveRef(url, p.ref, opts) : (await resolveGit(url, opts)).commit);
  await fetchGit(url, commit, target, opts);
  return { url, commit };
}

export interface StagedClaudePlugin {
  /** Folder with the plugin files (`<tempDir>/plugin`). */
  dir: string;
  name: string;
  /** claude-plugin for relative plugins; git when the marketplace points at another repo. */
  source: { kind: "claude-plugin" | "git"; location: string; ref: string };
}

/**
 * `<tempDir>/plugin` holds the marketplace repo fetched at `commit`. Reduces it to the selected
 * plugin. Returns undefined when there is no selector and the repo is not a marketplace
 * (the caller then treats it as a plain git plugin).
 */
export async function stageClaudePlugin(url: string, commit: string, selector: string | undefined, tempDir: string, opts: GitOptions = {}): Promise<StagedClaudePlugin | undefined> {
  const dir = join(tempDir, "plugin");
  if (!selector && !hasMarketplace(dir)) return undefined;
  const picked = pickPlugin(dir, selector);
  if (!picked) return undefined;
  if (picked.kind === "relative") {
    extractRelative(tempDir, dir, picked.rel);
    return { dir, name: picked.name, source: { kind: "claude-plugin", location: claudePluginLocation(url, picked.name), ref: commit } };
  }
  rmSync(dir, { recursive: true, force: true });
  const ext = await fetchExternal(picked, dir, opts);
  return { dir, name: picked.name, source: { kind: "git", location: ext.url, ref: ext.commit } };
}

/** What a plugin rooted at the repo top can hold (see detectContent): its files plus the content folders. */
const ROOT_PLUGIN_PATTERNS = ["/*", "!/*/", "/.claude-plugin/", "/skills/", "/agents/", "/commands/", "/rules/", "/hooks/", "/*/SKILL.md"];

export interface FetchedGitPlugin {
  /** Folder with the plugin files (`<tempDir>/plugin`). */
  dir: string;
  /** Set when the repo is a marketplace / an explicit plugin was chosen; undefined for a plain git repo. */
  claude?: StagedClaudePlugin;
}

/**
 * Fast path for git and marketplace repos: a blobless, depth-1 fetch of the pinned commit with
 * sparse checkout. First only `.claude-plugin/marketplace.json` and the root `plugin.json` are
 * materialized, which is enough to list the plugins or fail with "escolha um com @nome" in
 * seconds; then only the chosen plugin's folder is downloaded. A repo that is not a marketplace
 * (or whose plugin is the repo root) is expanded to the whole tree. Same safe git flags as git.ts.
 */
export async function fetchAndStageGit(url: string, commit: string, selector: string | undefined, tempDir: string, opts: GitOptions = {}): Promise<FetchedGitPlugin> {
  const dir = join(tempDir, "plugin");
  const repo = await SparseGit.open(url, commit, dir, [".claude-plugin/marketplace.json", ".claude-plugin/plugin.json"], opts);
  try {
    const whole = async (): Promise<void> => {
      await repo.add(["."]);
      repo.close();
    };
    const picked = !selector && !hasMarketplace(dir) ? undefined : pickPlugin(dir, selector);
    if (!picked) {
      await whole();
      return { dir };
    }
    if (picked.kind === "external") {
      rmSync(dir, { recursive: true, force: true });
      const ext = await fetchExternal(picked, dir, opts);
      return { dir, claude: { dir, name: picked.name, source: { kind: "git", location: ext.url, ref: ext.commit } } };
    }
    const claude: StagedClaudePlugin = { dir, name: picked.name, source: { kind: "claude-plugin", location: claudePluginLocation(url, picked.name), ref: commit } };
    const rel = picked.rel.replace(/^\.\/+/, "").replace(/\/+$/, "");
    if (isAbsolute(picked.rel) || picked.rel.split(/[\\/]/).includes("..")) throw new Error(`Caminho de plugin inseguro no marketplace: "${picked.rel}".`);
    if (!rel || rel === ".") {
      // The plugin is the repo root (monorepos like hyperframes): take only what a plugin can contain,
      // not docs, apps and packages. Root-level skill folders (<name>/SKILL.md) come along whole.
      await repo.addPatterns(ROOT_PLUGIN_PATTERNS);
      const skillDirs = readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory() && existsSync(join(dir, e.name, "SKILL.md"))).map((e) => e.name);
      if (skillDirs.length) await repo.add(skillDirs);
      repo.close();
      return { dir, claude };
    }
    await repo.add([rel]);
    repo.close();
    extractRelative(tempDir, dir, picked.rel);
    return { dir, claude };
  } catch (error) {
    rmSync(dir, { recursive: true, force: true });
    throw error;
  }
}
