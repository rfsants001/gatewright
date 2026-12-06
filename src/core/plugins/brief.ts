// Plugin brief (docs/plugins/sdd/spec.md, OR-02/05): a deterministic summary of what the plugins
// switched on for a project offer, plus precedence. Same enabled state => byte-identical text.

import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { bundledGateSkillsRoot, gateSkillsRoot } from "../skills/gate-catalog.js";
import { parseSkill } from "../skills/skill-doc.js";
import { readPluginMetadata } from "./content.js";
import { defaultEnabledFor, installedPlugins } from "./registry.js";
import { PLUGIN_RULES_MAX_CHARS, RULES_FILE as PLUGIN_RULES_FILE, readPluginRules } from "./rules.js";
import { enabledItems, isPluginEnabled, pluginStates } from "./state.js";
import { contentKinds, type ContentKind, type PluginItem, type PluginManifest, type PluginProjectState } from "./types.js";

export const BRIEF_MAX_CHARS = 12_000;
const DESC_MAX = 110;
export const RULES_FILE = PLUGIN_RULES_FILE;
const ORCHESTRATION_SKILL = join("_system", "orchestrate-plugins", "SKILL.md");

/** Kinds listed in the brief. Hooks are runtime behaviour, not something the host picks. */
const LISTED_KINDS: ContentKind[] = contentKinds.filter((k) => k !== "hook");
const KIND_LABEL: Record<ContentKind, string> = {
  skill: "Skills", agent: "Agents", command: "Commands", mcp: "MCP servers", hook: "Hooks", rule: "Rules",
};

export interface PluginBriefOptions {
  /** Test seam: defaults to the installed plugins. */
  manifests?: PluginManifest[];
  /** Test seam: defaults to the project's effective plugin states. */
  states?: PluginProjectState[];
  defaults?: (manifest: PluginManifest) => boolean;
  maxChars?: number;
}

export interface PluginBrief {
  text: string;
  revision: string;
  plugins: { id: string; label: string; items: number }[];
}

export interface EnabledPlugin {
  id: string;
  label: string;
  origin: string;
  builtin: boolean;
  priority: number;
  hints: string[];
  purpose: string;
  items: PluginItem[];
}

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** Higher priority first; tie: non-builtin before builtin; then id. The first one wins a collision. */
function byPrecedence(a: EnabledPlugin, b: EnabledPlugin): number {
  return b.priority - a.priority || Number(a.builtin) - Number(b.builtin) || cmp(a.id, b.id);
}

function originOf(m: PluginManifest): string {
  switch (m.source.kind) {
    case "builtin": return "builtin";
    case "git": return m.source.ref ? `git @ ${m.source.ref.slice(0, 7)}` : "git";
    case "local": return "local folder";
    case "claude-plugin": return "Claude Code plugin";
    case "npm": return m.source.ref ? `npm @ ${m.source.ref}` : "npm";
  }
}

const oneLine = (s: string, max: number): string => {
  const t = s.replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t;
};

function purposeOf(m: PluginManifest, items: PluginItem[]): string {
  if (m.source.kind === "builtin") return "Curated Gatewright skills.";
  try {
    const description = readPluginMetadata(m.root).description;
    if (description) return oneLine(description, 200);
  } catch { /* unreadable metadata: derive from counts */ }
  const counts = LISTED_KINDS.map((k) => [k, items.filter((i) => i.kind === k).length] as const)
    .filter(([, n]) => n > 0).map(([k, n]) => `${n} ${k}${n === 1 ? "" : "s"}`);
  return counts.length ? `Offers ${counts.join(", ")}.` : "No enabled items.";
}

/** Structured view behind the brief and the MCP `plugins_list` tool: enabled plugins, enabled items, precedence order. */
export function enabledPlugins(cwd: string, opts: PluginBriefOptions = {}): EnabledPlugin[] {
  const manifests = opts.manifests ?? installedPlugins();
  const states = opts.states ?? pluginStates(cwd);
  const defaults = opts.defaults ?? defaultEnabledFor;
  const out: EnabledPlugin[] = [];
  for (const m of manifests) {
    const state = states.find((s) => s.id === m.id);
    const dflt = defaults(m);
    if (!isPluginEnabled(state, dflt)) continue;
    const items = enabledItems(m, state, dflt).filter((i) => i.kind !== "hook");
    if (items.length === 0) continue;
    out.push({
      id: m.id, label: m.label, origin: originOf(m), builtin: m.source.kind === "builtin",
      priority: state?.priority ?? 0, hints: state?.taskHints ?? [], purpose: purposeOf(m, items), items,
    });
  }
  return out.sort(byPrecedence);
}

function itemLine(item: PluginItem): string {
  const desc = item.description ? ` — ${oneLine(item.description, DESC_MAX)}` : "";
  return `  - ${item.name}${desc}`;
}

/** What the brief still spells out. Each step of the cap loop turns one knob toward counts only. */
interface Detail {
  /** 0 = rules with description, 1 = rule titles only, 2 = rules as a count. */
  rules: 0 | 1 | 2;
  commands: boolean;
  agents: boolean;
  skillDescriptions: boolean;
  /** Skill names collapse to a count for the last N plugins in precedence order. */
  skillsCollapsedFor: number;
  /** Last resort: every group of every plugin is a count. */
  everything: boolean;
}

const FULL: Detail = { rules: 0, commands: true, agents: true, skillDescriptions: true, skillsCollapsedFor: 0, everything: false };
const countLine = (kind: ContentKind, n: number): string => `- ${KIND_LABEL[kind]}: ${n} itens; lista completa em gate.plugins/plugins_list`;

function pluginSection(p: EnabledPlugin, d: Detail, fromEnd: number): string[] {
  const lines = [`### ${p.label} (\`${p.id}\`, ${p.origin}${p.priority ? `, priority ${p.priority}` : ""})`, p.purpose];
  for (const kind of LISTED_KINDS) {
    const of = p.items.filter((i) => i.kind === kind);
    if (of.length === 0) continue;
    const collapsed = d.everything
      || (kind === "rule" && d.rules === 2)
      || (kind === "command" && !d.commands)
      || (kind === "agent" && !d.agents)
      || (kind === "skill" && fromEnd < d.skillsCollapsedFor);
    if (kind === "mcp" && !d.everything) lines.push(`- ${KIND_LABEL[kind]}: ${of.map((i) => i.name).join(", ")}`);
    else if (collapsed) lines.push(countLine(kind, of.length));
    else {
      const bare = (kind === "rule" && d.rules === 1) || (kind === "skill" && !d.skillDescriptions);
      lines.push(`- ${KIND_LABEL[kind]}:`, ...of.map((i) => (bare ? `  - ${i.name}` : itemLine(i))));
    }
  }
  return lines;
}

function precedenceSection(plugins: EnabledPlugin[]): string[] {
  const lines = ["## Precedência", "Winner on a clash: explicit project rule, then higher plugin priority, then non-builtin over builtin, then plugin id order."];
  const seen = new Map<string, EnabledPlugin[]>();
  for (const p of plugins) for (const i of p.items) {
    const key = `${i.kind}:${i.name}`;
    seen.set(key, [...(seen.get(key) ?? []), p]);
  }
  const clashes = [...seen].filter(([, ps]) => ps.length > 1).sort(([a], [b]) => cmp(a, b));
  if (clashes.length === 0) lines.push("No name collisions between enabled plugins.");
  for (const [key, ps] of clashes) {
    const [first, ...rest] = ps;
    const [kind, ...name] = key.split(":");
    lines.push(`- ${kind} \`${name.join(":")}\`: use \`${first?.id}\`; also offered by ${rest.map((p) => `\`${p.id}\``).join(", ")}.`);
  }
  return lines;
}

function readRules(cwd: string): string | undefined {
  const text = readPluginRules(cwd).text.replace(/\r\n/g, "\n").trim();
  if (!text) return undefined;
  return text.length > PLUGIN_RULES_MAX_CHARS ? `${text.slice(0, PLUGIN_RULES_MAX_CHARS).trimEnd()}\n[…rules truncated]` : text;
}

function hintsSection(plugins: EnabledPlugin[]): string[] {
  const withHints = plugins.filter((p) => p.hints.length > 0);
  if (withHints.length === 0) return [];
  return ["", "## Roteamento por tipo de tarefa", ...withHints.map((p) => `- Use \`${p.id}\` para: ${p.hints.join(", ")}.`)];
}

function render(plugins: EnabledPlugin[], rules: string | undefined, d: Detail): string {
  const lines = [
    "## Plugin brief",
    "These plugins are switched on for this project. Only the items listed here are available. Gatewright gates (secret-guard, plan-gate, proportion) still apply on top of any plugin. MCP servers listed here are reachable only when the host connection is applied (Integrações → Diagnóstico da conexão).",
    "",
  ];
  plugins.forEach((p, i) => lines.push(...pluginSection(p, d, plugins.length - 1 - i), ""));
  lines.push(...precedenceSection(plugins), ...hintsSection(plugins));
  if (rules) lines.push("", "## Regras do projeto", rules);
  return lines.join("\n");
}

/** Detail levels from fullest to leanest: least useful for routing goes first, top plugins' skill names last. */
function* detailSteps(pluginCount: number): Generator<Detail> {
  let d = { ...FULL };
  yield d;
  d = { ...d, rules: 1 }; yield d;
  d = { ...d, rules: 2 }; yield d;
  d = { ...d, commands: false }; yield d;
  d = { ...d, agents: false }; yield d;
  d = { ...d, skillDescriptions: false }; yield d;
  for (let n = 1; n <= pluginCount - 1; n++) yield { ...d, skillsCollapsedFor: n };
  yield { ...d, skillsCollapsedFor: pluginCount, everything: true };
}

export const briefRevision = (text: string): string => createHash("sha256").update(text).digest("hex").slice(0, 16);

/** Deterministic brief of what the enabled plugins offer. Empty text when no plugin has an enabled item. */
export function buildPluginBrief(cwd: string, opts: PluginBriefOptions = {}): PluginBrief {
  const plugins = enabledPlugins(cwd, opts);
  const summary = plugins.map((p) => ({ id: p.id, label: p.label, items: p.items.length }));
  if (plugins.length === 0) return { text: "", revision: briefRevision(""), plugins: [] };
  const rules = readRules(cwd);
  const max = opts.maxChars ?? BRIEF_MAX_CHARS;
  let text = "";
  for (const step of detailSteps(plugins.length)) {
    text = render(plugins, rules, step);
    if (text.length <= max) break;
  }
  return { text, revision: briefRevision(text), plugins: summary };
}

/** Body of the internal orchestration skill (OR-01); the project override of the skills root is honoured. */
export function orchestrationSkillBody(): string {
  for (const root of [gateSkillsRoot(), bundledGateSkillsRoot()]) {
    const file = join(root, ORCHESTRATION_SKILL);
    if (!existsSync(file)) continue;
    try { return parseSkill(readFileSync(file, "utf8")).body; } catch { /* try the bundled copy */ }
  }
  return "";
}

export interface PluginPrompt { text: string; revision: string; pluginIds: string[] }

/** Orchestration skill + brief, ready to append to a run's system prompt or to serve as the MCP prompt. */
export function buildPluginPrompt(cwd: string, opts: PluginBriefOptions = {}): PluginPrompt {
  const brief = buildPluginBrief(cwd, opts);
  if (!brief.text) return { text: "", revision: brief.revision, pluginIds: [] };
  const text = [orchestrationSkillBody(), brief.text].filter(Boolean).join("\n\n");
  return { text, revision: brief.revision, pluginIds: brief.plugins.map((p) => p.id) };
}
