// Plugin lock (docs/plugins/sdd/spec.md §2 "Lock", §5): records source, pinned ref and a
// content hash per installed plugin, so edits made outside Gatewright show up as "modified".

import { createHash } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, statSync, writeFileSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, relative, sep } from "node:path";
import { NPM_VERSION_RE } from "./sources/npm.js";
import type { PluginLock, PluginLockEntry } from "./types.js";

/** Hard cap on directory entries visited while hashing (same idea as content.ts). */
const MAX_FILES = 20_000;
const SKIP_DIRS = new Set(["node_modules", ".git"]);
const ID_RE = /^[a-z][a-z0-9-]{0,47}$/;
const GIT_REF_RE = /^[0-9a-f]{40}$/;

export type LockScope = "gate" | "project";

const emptyLock = (): PluginLock => ({ version: 1, plugins: [] });
const toPosix = (p: string): string => p.split(sep).join("/");
const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** sha256 over the sorted (relative POSIX path, file sha256) list of every regular file under root. */
export function contentHash(root: string): string {
  if (!existsSync(root)) throw new Error(`Pasta do plugin não encontrada: ${root}`);
  const realRoot = realpathSync(root);
  const files: Array<[string, string]> = [];
  let budget = MAX_FILES;

  const walk = (dir: string): void => {
    for (const name of readdirSync(dir)) {
      if (--budget < 0) throw new Error(`Plugin grande demais para calcular o hash (mais de ${MAX_FILES} itens).`);
      if (SKIP_DIRS.has(name)) continue;
      const full = join(dir, name);
      let st = lstatSync(full);
      if (st.isSymbolicLink()) {
        let real: string;
        try {
          real = realpathSync(full);
          if (real !== realRoot && !real.startsWith(realRoot + sep)) continue;
          st = statSync(full);
        } catch {
          continue; // dangling link
        }
      }
      if (st.isDirectory()) walk(full);
      else if (st.isFile()) {
        const digest = createHash("sha256").update(readFileSync(full)).digest("hex");
        files.push([toPosix(relative(root, full)), digest]);
      }
    }
  };
  walk(root);

  files.sort((a, b) => cmp(a[0], b[0]));
  const h = createHash("sha256");
  for (const [path, digest] of files) h.update(`${path}\0${digest}\n`);
  return h.digest("hex");
}

/** gate: `<GATEWRIGHT_HOME or ~/.gatewright>/plugins.lock`; project: `<cwd>/.gatewright/plugins.lock`. */
export function lockPath(scope: LockScope, cwd: string = process.cwd()): string {
  const gateHome = process.env.GATEWRIGHT_HOME ?? join(homedir(), ".gatewright");
  return scope === "gate" ? join(gateHome, "plugins.lock") : join(cwd, ".gatewright", "plugins.lock");
}

function validateEntry(entry: PluginLockEntry): void {
  if (!ID_RE.test(entry.id)) {
    throw new Error(`Id de plugin inválido: "${entry.id}" (use minúsculas, números e hífen, até 48 caracteres).`);
  }
  if ((entry.source.kind === "git" || entry.source.kind === "claude-plugin") && !GIT_REF_RE.test(entry.source.ref ?? "")) {
    throw new Error(`Commit inválido para o plugin "${entry.id}": use os 40 caracteres hexadecimais do commit.`);
  }
  if (entry.source.kind === "npm" && !NPM_VERSION_RE.test(entry.source.ref ?? "")) {
    throw new Error(`Versão inválida para o plugin "${entry.id}": use uma versão exata (ex.: 1.2.3).`);
  }
}

function isEntry(v: unknown): v is PluginLockEntry {
  if (!v || typeof v !== "object") return false;
  const e = v as Partial<PluginLockEntry>;
  return typeof e.id === "string" && typeof e.contentHash === "string" && typeof e.installedAt === "string"
    && !!e.source && typeof e.source === "object" && typeof e.source.kind === "string" && typeof e.source.location === "string";
}

/** Missing or malformed file → empty lock. */
export function readLock(path: string): PluginLock {
  try {
    const parsed: unknown = JSON.parse(readFileSync(path, "utf8"));
    if (!parsed || typeof parsed !== "object") return emptyLock();
    const plugins = (parsed as { plugins?: unknown }).plugins;
    if ((parsed as { version?: unknown }).version !== 1 || !Array.isArray(plugins)) return emptyLock();
    return { version: 1, plugins: plugins.filter(isEntry) };
  } catch {
    return emptyLock();
  }
}

/** Atomic (temp + rename), entries sorted by id, 2-space JSON with trailing newline. */
export function writeLock(path: string, lock: PluginLock): void {
  for (const e of lock.plugins) validateEntry(e);
  const sorted: PluginLock = { version: 1, plugins: [...lock.plugins].sort((a, b) => cmp(a.id, b.id)) };
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.tmp`;
  try {
    writeFileSync(tmp, `${JSON.stringify(sorted, null, 2)}\n`);
    renameSync(tmp, path);
  } catch (err) {
    rmSync(tmp, { force: true });
    throw err;
  }
}

export function upsertLockEntry(path: string, entry: PluginLockEntry): PluginLock {
  validateEntry(entry);
  const lock = readLock(path);
  const next: PluginLock = { version: 1, plugins: [...lock.plugins.filter((p) => p.id !== entry.id), entry] };
  writeLock(path, next);
  return readLock(path);
}

export function removeLockEntry(path: string, id: string): PluginLock {
  const lock = readLock(path);
  const next: PluginLock = { version: 1, plugins: lock.plugins.filter((p) => p.id !== id) };
  if (next.plugins.length !== lock.plugins.length) writeLock(path, next);
  return next;
}

export function verifyEntry(
  entry: PluginLockEntry,
  root: string,
): { status: "ok" | "modified" | "missing"; actualHash?: string } {
  if (!existsSync(root)) return { status: "missing" };
  const actualHash = contentHash(root);
  return { status: actualHash === entry.contentHash ? "ok" : "modified", actualHash };
}
