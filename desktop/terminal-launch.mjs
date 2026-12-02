// Open a visible terminal that runs one command the person asked to run themselves
// (AUTO-05.3 / AUTO-06). The main process only calls this with a command the bridge
// confirmed belongs to an open setup question — never with renderer-supplied text.

import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { delimiter, join } from "node:path";

const ADMIN_MARK = "# PowerShell como administrador\n";
const shQuote = (value) => `'${value.replace(/'/g, `'\\''`)}'`;
const appleQuote = (value) => `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
const encode = (script) => Buffer.from(script, "utf16le").toString("base64");

const linuxTerminals = [
  ["x-terminal-emulator", (script) => ["-e", "sh", "-c", script]],
  ["gnome-terminal", (script) => ["--", "sh", "-c", script]],
  ["konsole", (script) => ["-e", "sh", "-c", script]],
  ["xfce4-terminal", (script) => ["-x", "sh", "-c", script]],
  ["kitty", (script) => ["sh", "-c", script]],
  ["alacritty", (script) => ["-e", "sh", "-c", script]],
  ["xterm", (script) => ["-e", "sh", "-c", script]],
];

function onPath(bin, path = process.env.PATH ?? "") {
  return path.split(delimiter).some((dir) => dir && existsSync(join(dir, bin)));
}

/** The process that shows `command` in a new terminal, or null when no terminal is known. Pure apart from PATH lookups. */
export function terminalInvocation(command, platform = process.platform, has = onPath) {
  if (platform === "win32") {
    const admin = command.startsWith(ADMIN_MARK);
    const script = admin ? command.slice(ADMIN_MARK.length) : command;
    const start = `Start-Process powershell.exe ${admin ? "-Verb RunAs " : ""}-ArgumentList '-NoExit','-EncodedCommand','${encode(script)}'`;
    return { bin: "powershell.exe", args: ["-NoProfile", "-NonInteractive", "-EncodedCommand", encode(start)] };
  }
  if (platform === "darwin")
    return { bin: "osascript", args: ["-e", `tell application "Terminal" to do script ${appleQuote(command)}`, "-e", 'tell application "Terminal" to activate'] };
  const script = `${command}; echo; echo ${shQuote("Concluído. Volte ao Gatewright e clique em verificar.")}; exec "\${SHELL:-sh}"`;
  for (const [bin, args] of linuxTerminals) if (has(bin)) return { bin, args: args(script) };
  return null;
}

export function openTerminal(command) {
  const invocation = terminalInvocation(command);
  if (!invocation) return { opened: false, reason: "Nenhum terminal encontrado. Copie o comando e rode no seu terminal." };
  try {
    const child = spawn(invocation.bin, invocation.args, { detached: true, stdio: "ignore", windowsHide: invocation.bin === "powershell.exe" });
    child.on("error", () => {});
    child.unref();
    return { opened: true };
  } catch (error) {
    return { opened: false, reason: error instanceof Error ? error.message : String(error) };
  }
}
