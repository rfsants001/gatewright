// Git plugin source pinned to an exact commit. Same safe flags as installGitProject
// (src/app/integration-install.ts): https only, shallow fetch of the commit, no hooks.

import { execFile } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { pathToFileURL } from "node:url";

const SHA_RE = /^[0-9a-f]{40}$/;
const REF_RE = /^[A-Za-z0-9._\/-]+$/;

export interface GitOptions {
  /** Tests only: accept file:// URLs and absolute paths. */
  allowLocalForTests?: boolean;
}

export interface ResolvedGit {
  url: string;
  commit: string;
  /** Repository name (last URL segment), for naming the plugin. */
  repo: string;
}

function run(args: string[], cwd?: string): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile("git", args, { cwd, env: { ...process.env, GIT_TERMINAL_PROMPT: "0" }, timeout: 120_000, maxBuffer: 8 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) reject(new Error(`git ${args.find((a) => !a.startsWith("-") && a !== "--") ?? ""} falhou: ${(stderr || err.message).trim().split("\n").pop()}`));
      else resolve(stdout);
    });
  });
}

const protocolFlags = (local: boolean): string[] =>
  ["-c", "protocol.allow=never", "-c", "protocol.https.allow=always", ...(local ? ["-c", "protocol.file.allow=always"] : [])];

function repoOf(path: string): string {
  return (path.split("/").filter(Boolean).pop() ?? "plugin").replace(/\.git$/i, "");
}

/** Parse the input into a clean URL, an optional commit and a repo name. Rejects non-https. */
export function parseGitInput(input: string, opts: GitOptions = {}): { url: string; commit?: string; ref?: string; repo: string } {
  let text = input.trim();
  let commit: string | undefined;
  const hash = text.indexOf("#");
  if (hash !== -1) {
    commit = text.slice(hash + 1).toLowerCase();
    text = text.slice(0, hash);
    if (!SHA_RE.test(commit)) throw new Error("Commit inválido: use os 40 caracteres hexadecimais depois do #.");
  }
  if (opts.allowLocalForTests && (isAbsolute(text) || text.startsWith("file://"))) {
    const url = text.startsWith("file://") ? text : pathToFileURL(text).href;
    return { url, ...(commit ? { commit } : {}), repo: repoOf(text) };
  }
  let u: URL;
  try {
    u = new URL(text);
  } catch {
    throw new Error("Link inválido: use um link https de repositório git.");
  }
  if (u.protocol !== "https:") throw new Error("Só aceito links https (nada de http, ssh ou git@).");
  const parts = u.pathname.split("/").filter(Boolean);
  if (u.hostname.toLowerCase().replace(/^www\./, "") === "github.com") {
    if (parts.length < 2) throw new Error("Link do GitHub incompleto: faltou o repositório.");
    const [owner, name, kind] = parts;
    const ref = parts.slice(3).join("/");
    let branch: string | undefined;
    if (kind === "tree" || kind === "commit") {
      if (!ref) throw new Error("Link do GitHub incompleto: faltou o branch, a tag ou o commit.");
      if (SHA_RE.test(ref.toLowerCase())) commit ??= ref.toLowerCase();
      else if (kind === "commit") throw new Error("Link de commit inválido: use os 40 caracteres hexadecimais.");
      else if (!commit) {
        if (!REF_RE.test(ref) || ref.includes("..") || ref.startsWith("-")) throw new Error(`Nome de branch ou tag inválido: "${ref}".`);
        branch = ref;
      }
    }
    const repo = repoOf(name!);
    return { url: `https://github.com/${owner}/${repo}`, ...(commit ? { commit } : {}), ...(branch ? { ref: branch } : {}), repo };
  }
  const pathname = u.pathname.replace(/\/+$/, "");
  return { url: `${u.origin}${pathname}`, ...(commit ? { commit } : {}), repo: repoOf(pathname) };
}

/** Current commit of a branch or tag (annotated tags resolve to the commit they point at). */
export async function resolveRef(url: string, ref: string, opts: GitOptions = {}): Promise<string> {
  const out = await run([...protocolFlags(!!opts.allowLocalForTests), "ls-remote", "--", url, `refs/heads/${ref}`, `refs/tags/${ref}`, `refs/tags/${ref}^{}`]);
  const found = new Map<string, string>();
  for (const line of out.split("\n")) {
    const [sha, name] = line.trim().split(/\s+/);
    if (sha && name && SHA_RE.test(sha.toLowerCase())) found.set(name, sha.toLowerCase());
  }
  const sha = found.get(`refs/tags/${ref}^{}`) ?? found.get(`refs/heads/${ref}`) ?? found.get(`refs/tags/${ref}`);
  if (!sha) throw new Error(`Não encontrei o branch ou a tag "${ref}" nesse repositório.`);
  return sha;
}

/** Pins the commit: explicit when given, otherwise HEAD of the remote via `git ls-remote`. */
export async function resolveGit(input: string, opts: GitOptions = {}): Promise<ResolvedGit> {
  const parsed = parseGitInput(input, opts);
  if (parsed.commit) return { url: parsed.url, commit: parsed.commit, repo: parsed.repo };
  if (parsed.ref) return { url: parsed.url, commit: await resolveRef(parsed.url, parsed.ref, opts), repo: parsed.repo };
  const out = await run([...protocolFlags(!!opts.allowLocalForTests), "ls-remote", "--", parsed.url, "HEAD"]);
  const sha = out.split("\n")[0]?.split(/\s+/)[0]?.toLowerCase() ?? "";
  if (!SHA_RE.test(sha)) throw new Error("Não consegui descobrir o commit atual (HEAD) do repositório.");
  return { url: parsed.url, commit: sha, repo: parsed.repo };
}

/** Fetch exactly `commit` (depth 1) into `target`, hooks disabled; the .git folder is dropped afterwards. */
export async function fetchGit(url: string, commit: string, target: string, opts: GitOptions = {}): Promise<void> {
  if (!SHA_RE.test(commit)) throw new Error("Commit inválido para baixar o plugin.");
  const local = !!opts.allowLocalForTests && url.startsWith("file://");
  if (!local && !url.startsWith("https://")) throw new Error("Só aceito links https.");
  mkdirSync(target, { recursive: true });
  try {
    await run(["init", "--template=", "--", target]);
    await run(["-C", target, ...protocolFlags(local), "fetch", "--no-tags", "--depth=1", "--", url, commit]);
    await run(["-C", target, "-c", "core.hooksPath=.git/no-hooks", "checkout", "--detach", commit, "--"]);
    rmSync(`${target}/.git`, { recursive: true, force: true });
  } catch (error) {
    rmSync(target, { recursive: true, force: true });
    throw error;
  }
}

const NO_HOOKS = ["-c", "core.hooksPath=.git/no-hooks"];

/** gitignore-style pattern anchored at the repo root for a folder (or file) path. */
function sparsePattern(path: string, dir: boolean): string {
  const clean = path.replace(/^\.\/+/, "").replace(/\/+$/, "");
  if (!clean || clean === ".") return "/*";
  if (isAbsolute(clean) || clean.split(/[\\/]/).includes("..")) throw new Error(`Caminho inseguro: "${path}".`);
  return `/${clean.replace(/[*?[\]\\!# ]/g, "\\$&")}${dir ? "/" : ""}`;
}

/**
 * A partial (blobless, depth-1) fetch of one pinned commit with sparse checkout: the work tree
 * only holds the paths asked for, and the rest of the repo is never downloaded. `.git` stays
 * until `close()`, so more folders can be added afterwards (`add`). Same safe flags as fetchGit.
 */
export class SparseGit {
  private readonly patterns = new Set<string>();
  private constructor(private readonly target: string, private readonly local: boolean, private readonly commit: string) {}

  static async open(url: string, commit: string, target: string, files: string[], opts: GitOptions = {}): Promise<SparseGit> {
    if (!SHA_RE.test(commit)) throw new Error("Commit inválido para baixar o plugin.");
    const local = !!opts.allowLocalForTests && url.startsWith("file://");
    if (!local && !url.startsWith("https://")) throw new Error("Só aceito links https.");
    mkdirSync(target, { recursive: true });
    const repo = new SparseGit(target, local, commit);
    try {
      await run(["init", "--template=", "--", target]);
      await run(["-C", target, "remote", "add", "origin", "--", url]);
      await run(["-C", target, ...protocolFlags(local), "fetch", "--no-tags", "--depth=1", "--filter=blob:none", "origin", commit]);
      await run(["-C", target, "config", "core.sparseCheckout", "true"]);
      files.forEach((f) => repo.patterns.add(sparsePattern(f, false)));
      repo.writePatterns();
      await run(["-C", target, ...protocolFlags(local), ...NO_HOOKS, "checkout", "--detach", commit, "--"]);
      return repo;
    } catch (error) {
      rmSync(target, { recursive: true, force: true });
      throw error;
    }
  }

  private writePatterns(): void {
    mkdirSync(join(this.target, ".git", "info"), { recursive: true });
    writeFileSync(join(this.target, ".git", "info", "sparse-checkout"), `${[...this.patterns].join("\n")}\n`);
  }

  /** Raw gitignore-style sparse patterns (last match wins), for plugin layouts that live at the repo root. */
  async addPatterns(patterns: string[]): Promise<void> {
    patterns.forEach((p) => this.patterns.add(p));
    this.writePatterns();
    await run(["-C", this.target, ...protocolFlags(this.local), ...NO_HOOKS, "read-tree", "-mu", this.commit]);
  }

  /** Brings the given folders (or "." for everything) into the work tree. */
  async add(folders: string[]): Promise<void> {
    folders.forEach((f) => this.patterns.add(sparsePattern(f, true)));
    this.writePatterns();
    await run(["-C", this.target, ...protocolFlags(this.local), ...NO_HOOKS, "read-tree", "-mu", this.commit]);
  }

  /** Drops `.git`, leaving only the checked-out files. */
  close(): void {
    rmSync(join(this.target, ".git"), { recursive: true, force: true });
  }
}
