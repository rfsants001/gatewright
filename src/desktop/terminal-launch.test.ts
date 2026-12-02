import { describe, expect, it } from "vitest";

type Invocation = { bin: string; args: string[] } | null;
const { terminalInvocation } = await import(new URL("../../desktop/terminal-launch.mjs", import.meta.url).href) as {
  terminalInvocation: (command: string, platform?: string, has?: (bin: string) => boolean) => Invocation;
};
const decode = (encoded: string) => Buffer.from(encoded, "base64").toString("utf16le");

describe("terminalInvocation", () => {
  it("opens the first known Linux terminal and keeps it open after the command", () => {
    const inv = terminalInvocation("sudo sh -c 'apt-get install -y git'", "linux", (bin) => bin === "konsole")!;
    expect(inv.bin).toBe("konsole");
    expect(inv.args.slice(0, 3)).toEqual(["-e", "sh", "-c"]);
    expect(inv.args[3]).toMatch(/^sudo sh -c 'apt-get install -y git'; echo; .*exec "\$\{SHELL:-sh\}"$/);
  });

  it("returns null when no terminal exists, so the UI falls back to copying", () => {
    expect(terminalInvocation("git --version", "linux", () => false)).toBeNull();
  });

  it("opens an elevated PowerShell on Windows only for admin commands", () => {
    const admin = terminalInvocation("# PowerShell como administrador\nwinget install --id Git.Git -e", "win32")!;
    const start = decode(admin.args.at(-1)!);
    expect(start).toMatch(/Start-Process powershell\.exe -Verb RunAs -ArgumentList '-NoExit','-EncodedCommand','/);
    const inner = /'-EncodedCommand','([^']+)'/.exec(start)![1]!;
    expect(decode(inner)).toBe("winget install --id Git.Git -e");
    const plain = decode(terminalInvocation("codex login", "win32")!.args.at(-1)!);
    expect(plain).not.toContain("RunAs");
  });

  it("uses Terminal.app on macOS", () => {
    const inv = terminalInvocation('echo "oi"', "darwin")!;
    expect(inv.bin).toBe("osascript");
    expect(inv.args[1]).toBe('tell application "Terminal" to do script "echo \\"oi\\""');
  });
});
