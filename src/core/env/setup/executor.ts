// Executor per environment (AUTO-12) with elevation (AUTO-05). A setup step is a script
// in a declared shell; the executor turns it into a concrete process for the target
// (POSIX sh, Windows PowerShell, or a WSL distro) and wraps it for privilege when the
// step needs admin. A password, when used, goes only to sudo's stdin and is never
// kept, logged or returned.

import { spawn, execFile, type ChildProcess } from "node:child_process";
import { commandPath } from "../probes.js";
import { wslExecArgs } from "../wsl.js";

export type Shell = "sh" | "powershell";

export type Target = { kind: "local"; platform: NodeJS.Platform } | { kind: "wsl"; distro: string };

export function localTarget(): Target {
  return { kind: "local", platform: process.platform };
}

export function targetId(target: Target): string {
  return target.kind === "local" ? "local" : `wsl:${target.distro}`;
}

/** Platform the commands run on: a WSL distro is Linux whatever the host is. */
export function targetPlatform(target: Target): NodeJS.Platform {
  return target.kind === "wsl" ? "linux" : target.platform;
}

export interface SetupScript {
  shell: Shell;
  script: string;
}

/** How a privileged step gets its privilege. */
export type Elevation =
  | { mode: "none" }
  | { mode: "sudo-cached" } // sudo -n works (NOPASSWD or fresh timestamp)
  | { mode: "password"; password: string } // sudo -S, password on stdin
  | { mode: "tty" } // CLI: sudo asks on the user's own terminal
  | { mode: "native" }; // UAC (Windows), osascript (macOS), pkexec (Linux)

export class IncompatibleScriptError extends Error {}

export interface Invocation {
  bin: string;
  args: string[];
  stdin?: string;
  /** Output of an elevated Windows process is not visible (separate UAC window). */
  detachedOutput?: boolean;
}

const encodePowerShell = (script: string) => Buffer.from(script, "utf16le").toString("base64");
const shQuote = (value: string) => `'${value.replace(/'/g, `'\\''`)}'`;
const appleQuote = (value: string) => `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;

/** Build the concrete process for a script on a target, optionally elevated. Pure. */
export function invocationFor(step: SetupScript, target: Target, elevation: Elevation = { mode: "none" }): Invocation {
  const platform = targetPlatform(target);
  if (platform === "win32" && step.shell !== "powershell") throw new IncompatibleScriptError("Este passo usa sh e o ambiente é Windows.");
  if (platform !== "win32" && step.shell !== "sh") throw new IncompatibleScriptError("Este passo usa PowerShell e o ambiente não é Windows.");

  if (platform === "win32") {
    if (elevation.mode === "none") return { bin: "powershell.exe", args: ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", encodePowerShell(step.script)] };
    if (elevation.mode !== "native") throw new IncompatibleScriptError("No Windows a elevação é feita pelo diálogo do sistema (UAC).");
    const inner = encodePowerShell(`$ErrorActionPreference='Stop'; ${step.script}`);
    const outer = `$p = Start-Process powershell.exe -Verb RunAs -Wait -PassThru -ArgumentList '-NoProfile','-ExecutionPolicy','Bypass','-EncodedCommand','${inner}'; exit $p.ExitCode`;
    return { bin: "powershell.exe", args: ["-NoProfile", "-NonInteractive", "-EncodedCommand", encodePowerShell(outer)], detachedOutput: true };
  }

  const wrap = (args: string[]): Invocation => target.kind === "wsl"
    ? { bin: "wsl.exe", args: wslExecArgs(target.distro, args) }
    : { bin: args[0]!, args: args.slice(1) };
  switch (elevation.mode) {
    case "none": return wrap(["sh", "-c", step.script]);
    case "sudo-cached": return wrap(["sudo", "-n", "sh", "-c", step.script]);
    case "tty": return wrap(["sudo", "sh", "-c", step.script]);
    case "password": return { ...wrap(["sudo", "-S", "-k", "-p", "", "sh", "-c", step.script]), stdin: `${elevation.password}\n` };
    case "native":
      if (platform === "darwin" && target.kind === "local")
        return { bin: "osascript", args: ["-e", `do shell script ${appleQuote(`sh -c ${shQuote(step.script)}`)} with administrator privileges`] };
      return wrap(["pkexec", "sh", "-c", step.script]);
  }
}

export interface RunOptions {
  onOutput?: (chunk: string) => void;
  signal?: AbortSignal;
  /** CLI only: let the child use the user's terminal (sudo prompts there). */
  inheritStdio?: boolean;
  timeoutMs?: number;
}

export interface RunResult {
  ok: boolean;
  exitCode: number | null;
  output: string;
  cancelled?: boolean;
}

export type StepRunner = (invocation: Invocation, options: RunOptions) => Promise<RunResult>;

function killTree(child: ChildProcess): void {
  if (!child.pid) return;
  if (process.platform === "win32") {
    execFile("taskkill.exe", ["/pid", String(child.pid), "/t", "/f"], { windowsHide: true }, () => {});
    return;
  }
  try { process.kill(-child.pid, "SIGTERM"); } catch { /* already gone */ }
}

const OUTPUT_LIMIT = 64 * 1024;

export const defaultRunner: StepRunner = (invocation, options) => new Promise((resolve) => {
  if (options.signal?.aborted) return resolve({ ok: false, exitCode: null, output: "", cancelled: true });
  let child: ChildProcess;
  try {
    child = spawn(invocation.bin, invocation.args, {
      env: { ...process.env, PATH: commandPath() },
      stdio: options.inheritStdio ? "inherit" : ["pipe", "pipe", "pipe"],
      windowsHide: true,
      detached: process.platform !== "win32",
    });
  } catch (error) {
    return resolve({ ok: false, exitCode: null, output: error instanceof Error ? error.message : String(error) });
  }
  let output = "", cancelled = false, settled = false;
  const collect = (chunk: Buffer) => {
    const text = chunk.toString("utf8");
    output = (output + text).slice(-OUTPUT_LIMIT);
    options.onOutput?.(text);
  };
  child.stdout?.on("data", collect);
  child.stderr?.on("data", collect);
  if (child.stdin) {
    child.stdin.on("error", () => {});
    child.stdin.end(invocation.stdin ?? "");
  }
  const abort = () => { cancelled = true; killTree(child); };
  options.signal?.addEventListener("abort", abort, { once: true });
  const timer = setTimeout(() => { output += "\n[tempo limite atingido]"; killTree(child); }, options.timeoutMs ?? 20 * 60_000);
  const finish = (result: RunResult) => {
    if (settled) return;
    settled = true;
    clearTimeout(timer);
    options.signal?.removeEventListener("abort", abort);
    resolve(result);
  };
  child.on("error", (error) => finish({ ok: false, exitCode: null, output: `${output}${error.message}` }));
  child.on("close", (code) => finish({ ok: code === 0 && !cancelled, exitCode: code, output, ...(cancelled ? { cancelled } : {}) }));
});
