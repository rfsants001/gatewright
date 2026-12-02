// Capabilities — what this environment can do, detected per environment (local today,
// `wsl:<distro>` later). Unlike the doctor report (types.ts), a capability never blocks:
// a missing one only disables the features that need it (see features.ts). Detection
// distinguishes "absent" (ENOENT) from "could not tell" (timeout, crash) so a flaky
// probe is never shown as "not installed".

import { execFile } from "node:child_process";
import { commandPath } from "./probes.js";
import { listDistros, type DistroLister } from "./wsl.js";

export const capabilityIds = [
  "git",
  "host.claude-code",
  "host.codex",
  "host.gemini",
  "host.opencode",
  "python",
  "docker",
  "ollama",
  "wsl",
] as const;
export type CapabilityId = typeof capabilityIds[number];

export type CapabilityStatus = "ok" | "missing" | "outdated" | "unknown";

export interface CapabilityItem {
  id: CapabilityId;
  label: string;
  status: CapabilityStatus;
  version?: string;
  detail?: string;
  /** How to get it — plain guidance until the auto-setup recipes (E2) exist. */
  fix?: string;
}

export interface CapabilityReport {
  /** Where the probes ran: "local" or "wsl:<distro>". */
  env: string;
  checkedAt: string;
  items: CapabilityItem[];
}

/** Result of running one binary: present with output, absent, or unknown (it exists but failed). */
export type ProbeOutcome =
  | { kind: "ok"; output: string }
  | { kind: "absent" }
  | { kind: "unknown"; detail: string };

export type AsyncCommandProbe = (bin: string, args: string[]) => Promise<ProbeOutcome>;

export const defaultAsyncProbe: AsyncCommandProbe = (bin, args) =>
  new Promise((resolve) => {
    execFile(bin, args, { encoding: "utf8", timeout: 4000, windowsHide: true, env: { ...process.env, PATH: commandPath() } },
      (error, stdout, stderr) => {
        if (!error) return resolve({ kind: "ok", output: `${stdout}`.trim() || `${stderr}`.trim() });
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return resolve({ kind: "absent" });
        resolve({ kind: "unknown", detail: error.killed ? "timeout" : `${stderr}`.trim().split("\n")[0] || error.message });
      });
  });

interface Spec {
  id: CapabilityId;
  label: string;
  /** Candidates tried in order; the first that is not absent wins. */
  commands: [string, string[]][];
  version: (output: string) => string | undefined;
  fix: string;
}

const firstVersion = (output: string) => /\d+\.\d+(?:\.\d+)?/.exec(output)?.[0];

const specs: Spec[] = [
  { id: "git", label: "Git", commands: [["git", ["--version"]]], version: firstVersion,
    fix: "Instale o Git (git-scm.com) para revisar diffs e medir a proporção das alterações." },
  { id: "host.claude-code", label: "Claude Code", commands: [["claude", ["--version"]]], version: firstVersion,
    fix: "Instale o Claude Code e faça login nele." },
  { id: "host.codex", label: "Codex", commands: [["codex", ["--version"]]], version: firstVersion,
    fix: "Instale o Codex CLI e faça login nele." },
  { id: "host.gemini", label: "Gemini CLI", commands: [["gemini", ["--version"]]], version: firstVersion,
    fix: "Instale o Gemini CLI e faça login nele." },
  { id: "host.opencode", label: "OpenCode", commands: [["opencode", ["--version"]]], version: firstVersion,
    fix: "Instale o OpenCode." },
  { id: "python", label: "Python", commands: [["python3", ["--version"]], ["python", ["--version"]]], version: firstVersion,
    fix: "Instale o Python 3 para os scripts do Jev e o Graphify." },
  { id: "docker", label: "Docker", commands: [["docker", ["--version"]]], version: firstVersion,
    fix: "Instale o Docker para integrações em contêiner." },
  { id: "ollama", label: "Ollama", commands: [["ollama", ["--version"]]], version: firstVersion,
    fix: "Instale o Ollama para rodar modelos locais." },
];

/** Static label/fix for a capability (used by error messages without a report at hand). */
const wslFix = "Instale o WSL com uma distro (wsl --install -d Ubuntu) para trabalhar em projetos Linux.";

export function capabilityInfo(id: CapabilityId): { label: string; fix: string } {
  if (id === "wsl") return { label: "WSL", fix: wslFix };
  const spec = specs.find((entry) => entry.id === id)!;
  return { label: spec.label, fix: spec.fix };
}

/** WSL only exists as a capability of a Windows host: ok when at least one distro is installed. */
async function detectWsl(list: DistroLister): Promise<CapabilityItem> {
  try {
    const { installed, distros, detail } = await list();
    if (distros.length) return { id: "wsl", label: "WSL", status: "ok", detail: distros.map((distro) => distro.name).join(", ") };
    return { id: "wsl", label: "WSL", status: "missing", fix: wslFix, ...(installed ? { detail: detail ?? "Nenhuma distro instalada." } : {}) };
  } catch (error) {
    return { id: "wsl", label: "WSL", status: "unknown", detail: error instanceof Error ? error.message : String(error) };
  }
}

async function detectOne(spec: Spec, probe: AsyncCommandProbe): Promise<CapabilityItem> {
  let unknown: string | undefined;
  for (const [bin, args] of spec.commands) {
    const outcome = await probe(bin, args);
    if (outcome.kind === "ok") {
      const version = spec.version(outcome.output);
      return { id: spec.id, label: spec.label, status: "ok", ...(version ? { version } : {}) };
    }
    if (outcome.kind === "unknown") unknown ??= outcome.detail;
  }
  return unknown
    ? { id: spec.id, label: spec.label, status: "unknown", detail: unknown, fix: "Verifique de novo; se persistir, confira a instalação." }
    : { id: spec.id, label: spec.label, status: "missing", fix: spec.fix };
}

export interface CapabilityOptions {
  env?: string;
  probe?: AsyncCommandProbe;
  now?: () => Date;
  /** Host platform; WSL is reported only on Windows. */
  platform?: NodeJS.Platform;
  wsl?: DistroLister;
}

/** Probe every capability in parallel. Never throws: a broken probe becomes "unknown". */
export async function detectCapabilities(opts: CapabilityOptions = {}): Promise<CapabilityReport> {
  const probe = opts.probe ?? defaultAsyncProbe;
  const items = await Promise.all(specs.map((spec) =>
    detectOne(spec, probe).catch((error: unknown): CapabilityItem => ({
      id: spec.id, label: spec.label, status: "unknown", detail: error instanceof Error ? error.message : String(error),
    }))));
  const env = opts.env ?? "local";
  if (env === "local" && (opts.platform ?? process.platform) === "win32") items.push(await detectWsl(opts.wsl ?? listDistros));
  return { env, checkedAt: (opts.now?.() ?? new Date()).toISOString(), items };
}

export function capabilityStatus(report: CapabilityReport, id: CapabilityId): CapabilityStatus {
  return report.items.find((item) => item.id === id)?.status ?? "unknown";
}
