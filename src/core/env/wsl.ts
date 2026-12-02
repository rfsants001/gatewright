// WSL helpers (E3). Pure path conversion between Windows UNC paths and Linux paths of a
// distro, plus listing the installed distros. `wsl.exe -l -q` prints UTF-16LE (with a
// BOM on some builds), so the output is decoded by hand instead of trusting "utf8".

import { execFile } from "node:child_process";

export interface WslDistro {
  name: string;
}

/** Decode wsl.exe output: UTF-16LE when it looks like it (NUL every other byte), else UTF-8. */
export function decodeWslOutput(raw: Buffer): string {
  const nulls = raw.reduce((count, byte, index) => count + (index % 2 === 1 && byte === 0 ? 1 : 0), 0);
  const text = nulls > raw.length / 4 ? raw.toString("utf16le") : raw.toString("utf8");
  return text.replace(/^﻿/, "").replace(/\0/g, "");
}

export function parseDistroList(raw: Buffer | string): WslDistro[] {
  const text = typeof raw === "string" ? raw : decodeWslOutput(raw);
  return text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
    // Docker Desktop's internal distros are not places to open projects.
    .filter((name) => !/^docker-desktop(-data)?$/i.test(name))
    .map((name) => ({ name }));
}

export type DistroLister = () => Promise<{ installed: boolean; distros: WslDistro[]; detail?: string }>;

export const listDistros: DistroLister = () => new Promise((resolve) => {
  execFile("wsl.exe", ["-l", "-q"], { encoding: "buffer", timeout: 8000, windowsHide: true }, (error, stdout) => {
    if ((error as NodeJS.ErrnoException | null)?.code === "ENOENT") return resolve({ installed: false, distros: [] });
    const distros = parseDistroList(stdout as Buffer);
    // With no distro, wsl.exe exits non-zero and prints a hint: WSL exists but is not usable yet.
    resolve({ installed: true, distros, ...(error && !distros.length ? { detail: "Nenhuma distro instalada." } : {}) });
  });
});

const UNC = /^\\\\(?:wsl\.localhost|wsl\$)\\([^\\]+)((?:\\[^\\]*)*)$/i;

/** `\\wsl.localhost\Ubuntu\home\me` → { distro: "Ubuntu", path: "/home/me" }; null for other paths. */
export function fromUnc(path: string): { distro: string; path: string } | null {
  const match = UNC.exec(path.replace(/\//g, "\\").replace(/\\+$/, ""));
  if (!match) return null;
  const rest = (match[2] ?? "").split("\\").filter(Boolean);
  return { distro: match[1]!, path: `/${rest.join("/")}` };
}

/** Linux path of a distro as Windows sees it (for "show in folder" and file dialogs). */
export function toUnc(distro: string, linuxPath: string): string {
  if (!linuxPath.startsWith("/")) throw new Error("Caminho Linux precisa ser absoluto.");
  const rest = linuxPath.split("/").filter(Boolean).join("\\");
  return `\\\\wsl.localhost\\${distro}${rest ? `\\${rest}` : ""}`;
}

export const wslEnv = (distro: string) => `wsl:${distro}`;

/**
 * wsl.exe arguments that run a program in a distro *without* the distro's login shell.
 * `wsl.exe -d X -- cmd` hands the command line to the default shell (zsh, bash…), which
 * expands $VARS before our `sh -c` script ever runs — the script then sees them empty.
 * `--exec` runs the program directly; `--cd ~` keeps the working directory in the
 * distro's home instead of the Windows folder the app was started from.
 */
export function wslExecArgs(distro: string, command: string[]): string[] {
  return ["-d", distro, "--cd", "~", "--exec", ...command];
}
export function distroOf(env: string | undefined): string | undefined {
  return env?.startsWith("wsl:") ? env.slice(4) : undefined;
}
