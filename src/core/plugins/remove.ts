// Plugin removal (PL-07): deletes only what the lock says this plugin owns — its registry
// folder for git plugins; a local source folder is never touched — then drops the lock entry
// and the plugin's switches in the given project.

import { randomUUID } from "node:crypto";
import { existsSync, rmSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { builtinPlugins } from "./builtin.js";
import { lockPath, readLock, removeLockEntry } from "./lock.js";
import { pluginsRoot } from "./registry.js";
import { removeSnapshot } from "./snapshot.js";
import { clearPluginState, pluginStates } from "./state.js";
import type { PluginProjectState, PluginSource } from "./types.js";

const TTL_MS = 15 * 60_000;

export interface RemovePreview {
  id: string;
  source: PluginSource;
  /** Absolute paths that will be deleted (empty for local sources: only the lock entry goes). */
  willDelete: string[];
  /** Why nothing is deleted from disk, when that's the case. */
  note?: string;
  affects: string;
  /** The given project's current switches for this plugin, when a cwd was passed. */
  currentProject?: PluginProjectState | null;
}

export interface RemoveProposal {
  revision: string;
  preview: RemovePreview;
}

interface Staged {
  id: string;
  source: PluginSource;
  expiresAt: number;
}

const staged = new Map<string, Staged>();

function sweep(now = Date.now()): void {
  for (const [rev, s] of staged) if (s.expiresAt <= now) staged.delete(rev);
}

/** The only folder a git plugin owns: `<plugins root>/<id>`; null when it would fall outside the registry. */
const ownsFolder = (kind: PluginSource["kind"]): boolean => kind === "git" || kind === "claude-plugin" || kind === "npm";

function ownedDir(id: string): string | null {
  const root = resolve(pluginsRoot());
  const dir = resolve(join(root, id));
  return dir.startsWith(root + sep) ? dir : null;
}

export function proposeRemove(id: string, opts: { cwd?: string } = {}): RemoveProposal {
  sweep();
  if (builtinPlugins().some((p) => p.id === id)) {
    throw new Error("Plugins embutidos não podem ser removidos, só desligados.");
  }
  const entry = readLock(lockPath("gate")).plugins.find((e) => e.id === id);
  if (!entry) throw new Error(`O plugin "${id}" não está instalado.`);
  const dir = ownsFolder(entry.source.kind) ? ownedDir(id) : null;
  const preview: RemovePreview = {
    id,
    source: entry.source,
    willDelete: dir && existsSync(dir) ? [dir] : [],
    ...(entry.source.kind === "local" ? { note: "A pasta original do plugin fica como está; só o registro no Gatewright é removido." } : {}),
    affects: "todos os projetos que ligaram este plugin",
    ...(opts.cwd ? { currentProject: pluginStates(opts.cwd).find((p) => p.id === id) ?? null } : {}),
  };
  const revision = randomUUID();
  staged.set(revision, { id, source: entry.source, expiresAt: Date.now() + TTL_MS });
  return { revision, preview };
}

export function cancelRemove(revision: string): void {
  staged.delete(revision);
}

export interface RemoveResult {
  id: string;
  deleted: string[];
  clearedProject: boolean;
}

export function applyRemove(revision: string, opts: { cwd?: string } = {}): RemoveResult {
  sweep();
  const s = staged.get(revision);
  if (!s) throw new Error("Essa revisão expirou ou não existe. Proponha a remoção de novo.");
  if (builtinPlugins().some((p) => p.id === s.id)) throw new Error("Plugins embutidos não podem ser removidos, só desligados.");
  const lockFile = lockPath("gate");
  const entry = readLock(lockFile).plugins.find((e) => e.id === s.id);
  if (!entry) {
    staged.delete(revision);
    throw new Error(`O plugin "${s.id}" não está mais instalado.`);
  }
  // Lock first: a leftover folder is harmless, a lock entry pointing at nothing is not.
  removeLockEntry(lockFile, s.id);
  const deleted: string[] = [];
  const dir = ownsFolder(entry.source.kind) ? ownedDir(s.id) : null;
  if (dir && existsSync(dir)) {
    rmSync(dir, { recursive: true, force: true });
    deleted.push(dir);
  }
  removeSnapshot(s.id);
  if (opts.cwd) clearPluginState(opts.cwd, s.id);
  staged.delete(revision);
  return { id: s.id, deleted, clearedProject: !!opts.cwd };
}
