// Plugin content detection (docs/plugins/sdd/spec.md, F1): reads a plugin folder and lists
// what it offers (skills, agents, commands, MCP servers, hooks, rules). Synchronous, bounded
// and tolerant: a malformed file is skipped, never thrown. Only a missing root throws.

import { existsSync, lstatSync, readFileSync, readdirSync, realpathSync, statSync, type Stats } from "node:fs";
import { basename, join, relative, sep } from "node:path";
import { parseSkill } from "../skills/skill-doc.js";
import { contentKinds, type ContentKind, type PluginContent, type PluginItem } from "./types.js";

/** Hard cap on directory entries visited, so a huge repo can't stall the UI. */
const MAX_FILES = 20_000;
const SKIP_DIRS = new Set(["node_modules", ".git", "_system"]);
const PLUGIN_META_DIR = ".claude-plugin";

export interface PluginMetadata {
  name?: string;
  version?: string;
  description?: string;
  license?: string;
  author?: string;
}

interface Walker {
  root: string;
  realRoot: string;
  budget: number;
}

const toPosix = (p: string): string => p.split(sep).join("/");

/** stat that refuses symlinks resolving outside the plugin root. */
function safeStat(w: Walker, path: string): Stats | undefined {
  try {
    const l = lstatSync(path);
    if (!l.isSymbolicLink()) return l;
    const real = realpathSync(path);
    if (real !== w.realRoot && !real.startsWith(w.realRoot + sep)) return undefined;
    return statSync(path);
  } catch {
    return undefined;
  }
}

function listDir(w: Walker, dir: string): string[] {
  try {
    return readdirSync(dir).sort();
  } catch {
    return [];
  }
}

/** Recursively collect `.md` files under `dir` (absolute paths), honoring skips and the budget. */
function walkMarkdown(w: Walker, dir: string, recursive: boolean, out: string[]): void {
  for (const entry of listDir(w, dir)) {
    if (w.budget <= 0) return;
    w.budget--;
    if (entry.startsWith(".") || SKIP_DIRS.has(entry)) continue;
    const full = join(dir, entry);
    const st = safeStat(w, full);
    if (!st) continue;
    if (st.isDirectory()) {
      if (recursive) walkMarkdown(w, full, recursive, out);
    } else if (st.isFile() && entry.toLowerCase().endsWith(".md")) {
      out.push(full);
    }
  }
}

function readText(w: Walker, path: string): string | undefined {
  const st = safeStat(w, path);
  if (!st?.isFile()) return undefined;
  try {
    return readFileSync(path, "utf8");
  } catch {
    return undefined;
  }
}

function readJson(w: Walker, path: string): Record<string, unknown> | undefined {
  const text = readText(w, path);
  if (text === undefined) return undefined;
  try {
    const v: unknown = JSON.parse(text);
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}

/** Lenient frontmatter: name/description scalars only (agents/commands/rules may lack either). */
function frontmatter(md: string): { name?: string; description?: string } {
  const m = md.replace(/\r\n/g, "\n").match(/^---\n([\s\S]*?)\n---/);
  if (!m) return {};
  const out: { name?: string; description?: string } = {};
  for (const line of (m[1] ?? "").split("\n")) {
    const idx = line.indexOf(":");
    if (idx === -1) continue;
    const key = line.slice(0, idx).trim();
    const value = line.slice(idx + 1).trim().replace(/^['"]|['"]$/g, "");
    if (!value) continue;
    if (key === "name") out.name = value;
    else if (key === "description") out.description = value;
  }
  return out;
}

const stem = (file: string): string => basename(file).replace(/\.md$/i, "");
const rel = (w: Walker, file: string): string => toPosix(relative(w.root, file));
const relNoExt = (w: Walker, file: string, base: string): string =>
  toPosix(relative(base, file)).replace(/\.md$/i, "");

function withDescription(item: Omit<PluginItem, "description">, description: string | undefined): PluginItem {
  return description ? { ...item, description } : item;
}

function detectSkills(w: Walker, items: PluginItem[]): void {
  // Two layouts: `<root>/skills/<name>/SKILL.md` (plugin/ECC) and `<root>/<name>/SKILL.md` (bundled).
  const bases = [join(w.root, "skills"), w.root];
  const seen = new Set<string>();
  for (const base of bases) {
    const st = safeStat(w, base);
    if (!st?.isDirectory()) continue;
    for (const entry of listDir(w, base)) {
      if (w.budget <= 0) return;
      w.budget--;
      if (entry.startsWith(".") || SKIP_DIRS.has(entry)) continue;
      const dir = join(base, entry);
      if (!safeStat(w, dir)?.isDirectory()) continue;
      const file = join(dir, "SKILL.md");
      const md = readText(w, file);
      if (md === undefined) continue;
      try {
        const { frontmatter: fm } = parseSkill(md);
        if (fm.name.startsWith("_system/") || seen.has(fm.name)) continue;
        seen.add(fm.name);
        items.push({ kind: "skill", id: fm.name, name: fm.name, description: fm.description, path: rel(w, file) });
      } catch {
        // malformed SKILL.md: skipped
      }
    }
  }
}

function detectMarkdownKind(w: Walker, items: PluginItem[], kind: "agent" | "command" | "rule", folder: string, recursive: boolean): void {
  const base = join(w.root, folder);
  if (!safeStat(w, base)?.isDirectory()) return;
  const files: string[] = [];
  walkMarkdown(w, base, recursive, files);
  for (const file of files) {
    const md = readText(w, file);
    if (md === undefined) continue;
    const fm = frontmatter(md);
    const id = kind === "agent" ? stem(file) : relNoExt(w, file, base);
    const name = kind === "agent" ? (fm.name ?? id) : id;
    items.push(withDescription({ kind, id: kind === "agent" ? (fm.name ?? id) : id, name, path: rel(w, file) }, fm.description));
  }
}

function detectMcp(w: Walker, items: PluginItem[]): void {
  const seen = new Set<string>();
  for (const file of [join(w.root, ".mcp.json"), join(w.root, PLUGIN_META_DIR, "plugin.json")]) {
    const json = readJson(w, file);
    const servers = json?.["mcpServers"];
    if (!servers || typeof servers !== "object" || Array.isArray(servers)) continue;
    for (const name of Object.keys(servers)) {
      if (seen.has(name)) continue;
      seen.add(name);
      items.push({ kind: "mcp", id: name, name, path: rel(w, file) });
    }
  }
}

function detectHooks(w: Walker, items: PluginItem[]): void {
  const file = join(w.root, "hooks", "hooks.json");
  const hooks = readJson(w, file)?.["hooks"];
  if (!hooks || typeof hooks !== "object" || Array.isArray(hooks)) return;
  for (const [event, entries] of Object.entries(hooks)) {
    if (!Array.isArray(entries)) continue;
    entries.forEach((entry: unknown, index) => {
      if (!entry || typeof entry !== "object") return;
      const matcher = (entry as { matcher?: unknown }).matcher;
      const name = typeof matcher === "string" && matcher ? `${event} (${matcher})` : event;
      items.push({ kind: "hook", id: `${event}:${index}`, name, path: rel(w, file) });
    });
  }
}

/** Detect a plugin's content from its folder layout. Throws only when `root` doesn't exist. */
export function detectContent(root: string): PluginContent {
  if (!existsSync(root)) throw new Error(`Pasta do plugin não encontrada: ${root}`);
  let realRoot: string;
  try {
    realRoot = realpathSync(root);
  } catch {
    throw new Error(`Pasta do plugin inacessível: ${root}`);
  }
  const w: Walker = { root, realRoot, budget: MAX_FILES };
  const items: PluginItem[] = [];

  detectSkills(w, items);
  detectMarkdownKind(w, items, "agent", "agents", false);
  detectMarkdownKind(w, items, "command", "commands", true);
  detectMarkdownKind(w, items, "rule", "rules", true);
  detectMcp(w, items);
  detectHooks(w, items);

  const order = (k: ContentKind): number => contentKinds.indexOf(k);
  const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
  items.sort((a, b) => order(a.kind) - order(b.kind) || cmp(a.id, b.id));

  const counts = Object.fromEntries(contentKinds.map((k) => [k, 0])) as Record<ContentKind, number>;
  for (const item of items) counts[item.kind]++;
  return { items, counts };
}

const str = (v: unknown): string | undefined => (typeof v === "string" && v.trim() ? v.trim() : undefined);

function authorOf(v: unknown): string | undefined {
  if (typeof v === "string") return str(v);
  if (v && typeof v === "object") return str((v as { name?: unknown }).name);
  return undefined;
}

/** Name/version/etc. from `.claude-plugin/plugin.json`, falling back to `package.json`. */
export function readPluginMetadata(root: string): PluginMetadata {
  const w: Walker = { root, realRoot: existsSync(root) ? realpathSync(root) : root, budget: MAX_FILES };
  const plugin = readJson(w, join(root, PLUGIN_META_DIR, "plugin.json"));
  const pkg = readJson(w, join(root, "package.json"));
  const out: PluginMetadata = {};
  const pick = (key: keyof PluginMetadata, ...values: unknown[]): void => {
    for (const v of values) {
      const s = key === "author" ? authorOf(v) : str(v);
      if (s) {
        out[key] = s;
        return;
      }
    }
  };
  pick("name", plugin?.["name"], pkg?.["name"]);
  pick("version", plugin?.["version"], pkg?.["version"]);
  pick("description", plugin?.["description"], pkg?.["description"]);
  pick("license", plugin?.["license"], pkg?.["license"]);
  pick("author", plugin?.["author"], pkg?.["author"]);
  return out;
}
