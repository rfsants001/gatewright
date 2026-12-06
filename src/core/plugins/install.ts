// Plugin install, in two phases like the rest of the app: `proposeInstall` inspects the source
// (git is fetched into a staging dir, nothing touches the registry) and returns a reviewable
// preview; `applyInstall` moves it into the registry, writes the lock and turns it on for the project.

import { randomUUID } from "node:crypto";
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, isAbsolute, join } from "node:path";
import { builtinPlugins } from "./builtin.js";
import { detectContent, readPluginMetadata } from "./content.js";
import { contentHash, lockPath, readLock, upsertLockEntry } from "./lock.js";
import { installedPlugins, pluginRootFor, pluginsRoot } from "./registry.js";
import { parseGitInput, resolveGit, type GitOptions } from "./sources/git.js";
import { fetchAndStageGit, parseClaudePluginInput } from "./sources/claude-plugin.js";
import { resolveLocal } from "./sources/local.js";
import { fetchNpm, isNpmInput, parseNpmInput, resolveNpm, type NpmOptions } from "./sources/npm.js";
import { writeSnapshot } from "./snapshot.js";
import { setPluginEnabled } from "./state.js";
import { contentKinds, type ContentKind, type PluginContent, type PluginSource } from "./types.js";

const ID_RE = /^[a-z][a-z0-9-]{0,47}$/;
const PREVIEW_ITEMS = 10;
const TTL_MS = 15 * 60_000;

export interface InstallOptions extends GitOptions, NpmOptions {}

export interface InstallPreview {
  id: string;
  label: string;
  source: PluginSource;
  version?: string;
  license?: string;
  author?: string;
  counts: Record<ContentKind, number>;
  /** First N item names per kind, plus the total. */
  items: { kind: ContentKind; names: string[]; total: number }[];
  /** Hooks never start on: each one needs approval (PL-08). */
  hooksNeedApproval: number;
  warnings: string[];
}

export interface InstallProposal {
  revision: string;
  preview: InstallPreview;
}

interface Staged {
  preview: InstallPreview;
  /** Folder with the plugin files to adopt (git: staging copy; local: the original, never moved). */
  dir: string;
  tempDir?: string;
  contentHash: string;
  expiresAt: number;
}

const staged = new Map<string, Staged>();

const STAGING_PREFIX = "gw-plugin-";
/** Written into every staging dir this code creates, so a sweep never touches someone else's folder. */
export const STAGING_MARKER = ".gatewright-staging";
const STALE_MS = 60 * 60_000;

/** A fresh, marked staging dir in the OS temp dir (`prefix` defaults to the propose one). */
export function makeStagingDir(prefix = STAGING_PREFIX): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  writeFileSync(join(dir, STAGING_MARKER), "gatewright plugin staging\n");
  return dir;
}

/**
 * Deletes `gw-plugin-*` staging dirs older than 1 hour (proposals never applied nor cancelled,
 * e.g. the process died). Only dirs holding our marker file are removed; returns how many.
 * The desktop bridge may call this once at start.
 */
export function sweepStaleStaging(opts: { now?: number; dir?: string; maxAgeMs?: number } = {}): number {
  const root = opts.dir ?? tmpdir();
  const limit = (opts.now ?? Date.now()) - (opts.maxAgeMs ?? STALE_MS);
  let removed = 0;
  let names: string[];
  try {
    names = readdirSync(root);
  } catch {
    return 0;
  }
  for (const name of names) {
    if (!name.startsWith(STAGING_PREFIX)) continue;
    const dir = join(root, name);
    try {
      if (!lstatSync(dir).isDirectory()) continue;
      const marker = lstatSync(join(dir, STAGING_MARKER));
      if (!marker.isFile() || marker.mtimeMs > limit) continue;
      rmSync(dir, { recursive: true, force: true });
      removed++;
    } catch {
      // not ours (no marker) or already gone
    }
  }
  return removed;
}

function discard(entry: Staged): void {
  if (entry.tempDir) rmSync(entry.tempDir, { recursive: true, force: true });
}

function sweep(now = Date.now()): void {
  for (const [rev, entry] of staged) {
    if (entry.expiresAt <= now) {
      discard(entry);
      staged.delete(rev);
    }
  }
}

export function slugifyId(raw: string): string {
  let s = raw.toLowerCase().replace(/^@[^/]*\//, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  if (!s) s = "plugin";
  if (!/^[a-z]/.test(s)) s = `p-${s}`;
  return s.slice(0, 48).replace(/-+$/, "");
}

/** Slug unique among builtin + installed ids; the same source keeps its existing id (idempotent). */
function uniqueId(base: string, source: PluginSource): string {
  const lock = readLock(lockPath("gate")).plugins;
  const same = lock.find((e) => e.source.kind === source.kind && e.source.location === source.location && e.id.replace(/-\d+$/, "") === base);
  if (same) return same.id;
  const taken = new Set([...builtinPlugins().map((p) => p.id), ...lock.map((e) => e.id)]);
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) {
    const suffix = `-${n}`;
    const candidate = `${base.slice(0, 48 - suffix.length)}${suffix}`;
    if (!taken.has(candidate)) return candidate;
  }
}

function buildPreview(dir: string, source: PluginSource, fallbackName: string): InstallPreview {
  const content: PluginContent = detectContent(dir);
  const meta = readPluginMetadata(dir);
  const id = uniqueId(slugifyId(meta.name ?? fallbackName), source);
  const warnings: string[] = [];
  if (!meta.license) warnings.push("Sem licença: confirme antes de instalar");
  if (content.items.length === 0) warnings.push("Não encontrei conteúdo reconhecível (skills, agentes, commands, MCP, hooks ou regras).");
  if (content.counts.hook > 0) warnings.push(`${content.counts.hook} hook(s) vêm desligados e pedem aprovação à parte.`);
  return {
    id,
    label: meta.name ?? id,
    source,
    ...(meta.version ? { version: meta.version } : {}),
    ...(meta.license ? { license: meta.license } : {}),
    ...(meta.author ? { author: meta.author } : {}),
    counts: content.counts,
    items: contentKinds
      .filter((k) => content.counts[k] > 0)
      .map((kind) => ({ kind, names: content.items.filter((i) => i.kind === kind).slice(0, PREVIEW_ITEMS).map((i) => i.name), total: content.counts[kind] })),
    hooksNeedApproval: content.counts.hook,
    warnings,
  };
}

function isGitInput(input: string, opts: InstallOptions): boolean {
  const text = input.trim();
  if (isAbsolute(text)) return !!opts.allowLocalForTests && existsSync(join(parseClaudePluginInput(text).repoInput.split("#")[0]!, ".git"));
  return true; // anything else is treated as a git link and validated (https only) by the parser
}

export async function proposeInstall(input: string, opts: InstallOptions = {}): Promise<InstallProposal> {
  sweep();
  sweepStaleStaging();
  let entry: Staged;
  if (isNpmInput(input)) {
    const { name, spec } = parseNpmInput(input);
    const resolved = await resolveNpm(name, spec, opts);
    const tempDir = makeStagingDir();
    const dir = join(tempDir, "plugin");
    try {
      await fetchNpm(resolved, dir, opts);
      const source: PluginSource = { kind: "npm", location: resolved.name, ref: resolved.version };
      entry = { preview: buildPreview(dir, source, resolved.name), dir, tempDir, contentHash: contentHash(dir), expiresAt: Date.now() + TTL_MS };
    } catch (error) {
      rmSync(tempDir, { recursive: true, force: true });
      throw error;
    }
  } else if (!isGitInput(input, opts)) {
    const { path } = resolveLocal(input);
    const source: PluginSource = { kind: "local", location: path };
    entry = { preview: buildPreview(path, source, basename(path)), dir: path, contentHash: contentHash(path), expiresAt: Date.now() + TTL_MS };
  } else {
    const { repoInput, plugin } = parseClaudePluginInput(input);
    parseGitInput(repoInput, opts); // fail fast on non-https before touching the network
    const { url, commit, repo } = await resolveGit(repoInput, opts);
    const tempDir = makeStagingDir();
    try {
      // Sparse, blobless fetch: a marketplace (or an explicit @plugin) makes this a claude-plugin
      // and only the chosen folder is downloaded; anything else stays plain git (whole tree).
      const { dir, claude } = await fetchAndStageGit(url, commit, plugin, tempDir, opts);
      const source: PluginSource = claude ? claude.source : { kind: "git", location: url, ref: commit };
      entry = { preview: buildPreview(dir, source, claude?.name ?? repo), dir, tempDir, contentHash: contentHash(dir), expiresAt: Date.now() + TTL_MS };
    } catch (error) {
      rmSync(tempDir, { recursive: true, force: true });
      throw error;
    }
  }
  const revision = randomUUID();
  staged.set(revision, entry);
  return { revision, preview: entry.preview };
}

export function cancelInstall(revision: string): void {
  const entry = staged.get(revision);
  if (entry) discard(entry);
  staged.delete(revision);
}

export interface ApplyOptions {
  cwd: string;
  enableInProject?: boolean;
  /** PL-10: a plugin whose preview had no license is refused unless this is true. */
  confirmUnlicensed?: boolean;
}

export interface ApplyResult {
  id: string;
  root: string;
  alreadyInstalled: boolean;
  enabledInProject: boolean;
}

export function applyInstall(revision: string, opts: ApplyOptions): ApplyResult {
  sweep();
  const entry = staged.get(revision);
  if (!entry) throw new Error("Essa revisão expirou ou não existe. Proponha a instalação de novo.");
  const { preview } = entry;
  if (!preview.license && !opts.confirmUnlicensed) {
    throw new Error("Esse plugin não declara licença. Confirme explicitamente (confirmUnlicensed) para instalar mesmo assim.");
  }
  const lockFile = lockPath("gate");
  const existing = readLock(lockFile).plugins.find((e) => e.id === preview.id);
  const root = pluginRootFor(preview.source, preview.id);
  const same = existing && existing.source.kind === preview.source.kind && existing.source.location === preview.source.location
    && existing.source.ref === preview.source.ref;
  if (existing && !same) throw new Error(`O id "${preview.id}" já está em uso por outro plugin. Proponha a instalação de novo.`);

  if (preview.source.kind === "local") {
    if (contentHash(entry.dir) !== entry.contentHash) throw new Error("A pasta mudou depois da revisão. Proponha a instalação de novo.");
  } else if (!existsSync(root)) {
    mkdirSync(join(pluginsRoot(), preview.id), { recursive: true });
    try {
      renameSync(entry.dir, root);
    } catch {
      cpSync(entry.dir, root, { recursive: true }); // different filesystem (tmp → home)
    }
  }
  upsertLockEntry(lockFile, {
    id: preview.id,
    source: preview.source,
    ...(preview.version ? { version: preview.version } : {}),
    contentHash: entry.contentHash,
    installedAt: existing?.installedAt ?? new Date().toISOString(),
  });
  if (preview.source.kind === "local") writeSnapshot(preview.id, root);
  discard(entry);
  staged.delete(revision);

  const enable = opts.enableInProject ?? true;
  if (enable) setPluginEnabled(opts.cwd, preview.id, true);
  return { id: preview.id, root, alreadyInstalled: !!same, enabledInProject: enable };
}

/** Ids currently installed (builtin + registry), handy for callers building a UI. */
export const installedIds = (): string[] => installedPlugins().map((p) => p.id);
