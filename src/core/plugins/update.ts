// Plugin update (PL-06), two phases like install: `proposeUpdate` resolves the newest source
// and returns a content diff to review; `applyUpdate` swaps the root in, rewrites the lock and
// removes the old folder only afterwards. Project switches are untouched; new hooks stay off.

import { randomUUID } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, renameSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { builtinPlugins } from "./builtin.js";
import { readPluginMetadata } from "./content.js";
import { contentHash, lockPath, readLock, upsertLockEntry } from "./lock.js";
import { pluginRootFor, pluginsRoot } from "./registry.js";
import { fetchGit, parseGitInput, resolveGit, type GitOptions } from "./sources/git.js";
import { splitLocation, stageClaudePlugin } from "./sources/claude-plugin.js";
import { resolveLocal } from "./sources/local.js";
import { fetchNpm, latestNpm, resolveNpm, type NpmOptions } from "./sources/npm.js";
import { indexItems, readSnapshot, writeSnapshot, type ItemIndex } from "./snapshot.js";
import type { PluginItem, PluginLockEntry, PluginSource } from "./types.js";

const TTL_MS = 15 * 60_000;

export interface UpdateOptions extends GitOptions, NpmOptions {
  /** git/claude-plugin: update (or pin) to this exact 40-hex commit instead of the remote HEAD. npm: an exact version or ^/~ range instead of latest. */
  target?: string;
}

export interface UpdatePreview {
  id: string;
  from: { ref: string; contentHash: string };
  to: { ref: string; contentHash: string };
  diff: { added: PluginItem[]; removed: PluginItem[]; changed: PluginItem[] };
  /** New hooks (never on: they need approval). */
  hooksAdded: number;
  upToDate: boolean;
  /** License of the new version; `licenseLost` is true when it had one and no longer does. */
  license?: string;
  licenseLost: boolean;
}

export interface UpdateProposal {
  revision: string;
  preview: UpdatePreview;
}

interface Staged {
  preview: UpdatePreview;
  entry: PluginLockEntry;
  newSource: PluginSource;
  version?: string;
  dir: string;
  tempDir?: string;
  expiresAt: number;
}

const staged = new Map<string, Staged>();

function discard(s: Staged): void {
  if (s.tempDir) rmSync(s.tempDir, { recursive: true, force: true });
}

function sweep(now = Date.now()): void {
  for (const [rev, s] of staged) {
    if (s.expiresAt <= now) {
      discard(s);
      staged.delete(rev);
    }
  }
}

function lockEntryFor(id: string): PluginLockEntry {
  if (builtinPlugins().some((p) => p.id === id)) throw new Error("Plugins embutidos acompanham o Gatewright e não têm atualização separada.");
  const entry = readLock(lockPath("gate")).plugins.find((e) => e.id === id);
  if (!entry) throw new Error(`O plugin "${id}" não está instalado.`);
  if (entry.source.kind === "builtin") throw new Error("Plugins embutidos acompanham o Gatewright e não têm atualização separada.");
  return entry;
}

export function diffIndex(before: ItemIndex, after: ItemIndex): UpdatePreview["diff"] {
  const added = [...after].filter(([k]) => !before.has(k)).map(([, v]) => v.item);
  const removed = [...before].filter(([k]) => !after.has(k)).map(([, v]) => v.item);
  const changed = [...after].filter(([k, v]) => before.has(k) && before.get(k)!.hash !== v.hash).map(([, v]) => v.item);
  return { added, removed, changed };
}

export async function proposeUpdate(id: string, opts: UpdateOptions = {}): Promise<UpdateProposal> {
  sweep();
  const entry = lockEntryFor(id);
  const oldRoot = pluginRootFor(entry.source, id);
  const oldExists = existsSync(oldRoot);
  // Local sources are edited in place, so the old side comes from the snapshot taken at install/update.
  const oldIndex: ItemIndex = (entry.source.kind === "local" ? readSnapshot(id) : undefined) ?? (oldExists ? indexItems(oldRoot) : new Map());
  const oldMeta = oldExists ? readPluginMetadata(oldRoot) : {};

  let dir: string;
  let tempDir: string | undefined;
  let newSource: PluginSource;
  let toRef: string;
  let upToDate: boolean;
  try {
    if (entry.source.kind === "local") {
      const { path } = resolveLocal(entry.source.location);
      dir = path;
      newSource = { kind: "local", location: path };
      toRef = "local";
      upToDate = contentHash(path) === entry.contentHash;
    } else if (entry.source.kind === "npm") {
      const name = entry.source.location;
      const resolved = await resolveNpm(name, opts.target, opts);
      newSource = { kind: "npm", location: name, ref: resolved.version };
      toRef = resolved.version;
      upToDate = resolved.version === entry.source.ref;
      if (upToDate && oldExists) {
        dir = oldRoot;
      } else {
        tempDir = mkdtempSync(join(tmpdir(), "gw-plugin-up-"));
        dir = join(tempDir, "plugin");
        await fetchNpm(resolved, dir, opts);
      }
    } else {
      const claude = entry.source.kind === "claude-plugin" ? splitLocation(entry.source.location) : undefined;
      const base = parseGitInput(claude ? claude.url : entry.source.location, opts).url;
      if (opts.target && !/^[0-9a-f]{40}$/i.test(opts.target)) throw new Error("Commit inválido: use os 40 caracteres hexadecimais.");
      const { commit } = await resolveGit(opts.target ? `${base}#${opts.target}` : base, opts);
      newSource = { kind: entry.source.kind, location: entry.source.location, ref: commit };
      toRef = commit;
      upToDate = commit === entry.source.ref;
      if (upToDate && oldExists) {
        dir = oldRoot;
      } else {
        tempDir = mkdtempSync(join(tmpdir(), "gw-plugin-up-"));
        dir = join(tempDir, "plugin");
        await fetchGit(base, commit, dir, opts);
        if (claude) {
          const staged = await stageClaudePlugin(base, commit, claude.plugin, tempDir, opts);
          if (!staged || staged.source.kind !== "claude-plugin") {
            throw new Error(`O plugin "${claude.plugin ?? ""}" não está mais nesse marketplace como pasta do repositório. Remova e instale de novo.`);
          }
          dir = staged.dir;
        }
      }
    }
  } catch (error) {
    if (tempDir) rmSync(tempDir, { recursive: true, force: true });
    throw error;
  }

  const newIndex = indexItems(dir);
  const meta = readPluginMetadata(dir);
  const newHash = upToDate ? entry.contentHash : contentHash(dir);
  const diff = upToDate ? { added: [], removed: [], changed: [] } : diffIndex(oldIndex, newIndex);
  const preview: UpdatePreview = {
    id,
    from: { ref: entry.source.ref ?? "local", contentHash: entry.contentHash },
    to: { ref: toRef, contentHash: newHash },
    diff,
    hooksAdded: diff.added.filter((i) => i.kind === "hook").length,
    upToDate,
    ...(meta.license ? { license: meta.license } : {}),
    licenseLost: !!oldMeta.license && !meta.license,
  };
  const revision = randomUUID();
  staged.set(revision, { preview, entry, newSource, ...(meta.version ? { version: meta.version } : {}), dir, ...(tempDir ? { tempDir } : {}), expiresAt: Date.now() + TTL_MS });
  return { revision, preview };
}

export function cancelUpdate(revision: string): void {
  const s = staged.get(revision);
  if (s) discard(s);
  staged.delete(revision);
}

export interface ApplyUpdateOptions {
  /** PL-10: required when the new version has lost its license. */
  confirmUnlicensed?: boolean;
}

export interface ApplyUpdateResult {
  id: string;
  root: string;
  from: string;
  to: string;
}

export function applyUpdate(revision: string, opts: ApplyUpdateOptions = {}): ApplyUpdateResult {
  sweep();
  const s = staged.get(revision);
  if (!s) throw new Error("Essa revisão expirou ou não existe. Proponha a atualização de novo.");
  const { preview, entry, newSource } = s;
  if (preview.upToDate) {
    cancelUpdate(revision);
    throw new Error("O plugin já está na versão mais recente.");
  }
  if (preview.licenseLost && !opts.confirmUnlicensed) {
    throw new Error("A nova versão deixou de declarar licença. Confirme explicitamente (confirmUnlicensed) para atualizar mesmo assim.");
  }
  const lockFile = lockPath("gate");
  const current = readLock(lockFile).plugins.find((e) => e.id === entry.id);
  if (!current || current.source.location !== entry.source.location || current.source.ref !== entry.source.ref) {
    throw new Error("O plugin mudou depois da revisão. Proponha a atualização de novo.");
  }

  const oldRoot = pluginRootFor(entry.source, entry.id);
  const newRoot = pluginRootFor(newSource, entry.id);
  let created = false;
  if (newSource.kind === "local") {
    if (contentHash(s.dir) !== preview.to.contentHash) throw new Error("A pasta mudou depois da revisão. Proponha a atualização de novo.");
  } else if (!existsSync(newRoot)) {
    mkdirSync(join(pluginsRoot(), entry.id), { recursive: true });
    try {
      renameSync(s.dir, newRoot);
    } catch {
      cpSync(s.dir, newRoot, { recursive: true });
    }
    created = true;
  }
  try {
    upsertLockEntry(lockFile, {
      id: entry.id,
      source: newSource,
      ...(s.version ? { version: s.version } : {}),
      contentHash: preview.to.contentHash,
      installedAt: entry.installedAt,
    });
  } catch (error) {
    if (created) rmSync(newRoot, { recursive: true, force: true }); // old root and old lock stay as they were
    throw error;
  }
  if (newSource.kind !== "local" && oldRoot !== newRoot) rmSync(oldRoot, { recursive: true, force: true });
  writeSnapshot(entry.id, newRoot);
  discard(s);
  staged.delete(revision);
  return { id: entry.id, root: newRoot, from: preview.from.ref, to: preview.to.ref };
}

export interface AvailableUpdate {
  id: string;
  current: string;
  latest: string;
}

/** Plugins whose source has something newer (git/claude-plugin: remote HEAD ≠ pinned commit; npm: dist-tags.latest ≠ pinned version; local: folder hash ≠ lock). Unreachable sources are skipped. */
export async function checkUpdates(opts: GitOptions & NpmOptions = {}): Promise<AvailableUpdate[]> {
  const out: AvailableUpdate[] = [];
  for (const entry of readLock(lockPath("gate")).plugins) {
    try {
      if (entry.source.kind === "git") {
        const { commit } = await resolveGit(entry.source.location, opts);
        if (commit !== entry.source.ref) out.push({ id: entry.id, current: entry.source.ref ?? "", latest: commit });
      } else if (entry.source.kind === "claude-plugin") {
        const { commit } = await resolveGit(splitLocation(entry.source.location).url, opts);
        if (commit !== entry.source.ref) out.push({ id: entry.id, current: entry.source.ref ?? "", latest: commit });
      } else if (entry.source.kind === "npm") {
        const latest = await latestNpm(entry.source.location, opts);
        if (latest !== entry.source.ref) out.push({ id: entry.id, current: entry.source.ref ?? "", latest });
      } else if (entry.source.kind === "local") {
        const hash = contentHash(entry.source.location);
        if (hash !== entry.contentHash) out.push({ id: entry.id, current: entry.contentHash, latest: hash });
      }
    } catch {
      // offline, folder gone, bad URL: no badge
    }
  }
  return out;
}
