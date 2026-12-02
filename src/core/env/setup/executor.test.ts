import { describe, expect, it } from "vitest";
import { defaultRunner, IncompatibleScriptError, invocationFor, type Target } from "./executor.js";

const linux: Target = { kind: "local", platform: "linux" };
const windows: Target = { kind: "local", platform: "win32" };
const mac: Target = { kind: "local", platform: "darwin" };
const wsl: Target = { kind: "wsl", distro: "Ubuntu" };
const sh = { shell: "sh" as const, script: "apt-get install -y git" };
const ps = { shell: "powershell" as const, script: "winget install --id Git.Git -e" };

describe("invocationFor — shell per environment", () => {
  it("runs sh on POSIX and inside WSL through wsl.exe", () => {
    expect(invocationFor(sh, linux)).toEqual({ bin: "sh", args: ["-c", sh.script] });
    // --exec: the distro's own shell must not see (and expand) the script first.
    expect(invocationFor(sh, wsl)).toEqual({ bin: "wsl.exe", args: ["-d", "Ubuntu", "--cd", "~", "--exec", "sh", "-c", sh.script] });
  });

  it("runs PowerShell on Windows with an encoded command", () => {
    const inv = invocationFor(ps, windows);
    expect(inv.bin).toBe("powershell.exe");
    const encoded = inv.args.at(-1)!;
    expect(Buffer.from(encoded, "base64").toString("utf16le")).toBe(ps.script);
  });

  it("refuses a script whose shell does not exist in the environment", () => {
    expect(() => invocationFor(sh, windows)).toThrow(IncompatibleScriptError);
    expect(() => invocationFor(ps, linux)).toThrow(IncompatibleScriptError);
    expect(() => invocationFor(ps, wsl)).toThrow(IncompatibleScriptError);
  });
});

describe("invocationFor — elevation", () => {
  it("sends the password only on sudo's stdin, never in the arguments", () => {
    const inv = invocationFor(sh, linux, { mode: "password", password: "s3nh@" });
    expect(inv).toMatchObject({ bin: "sudo", stdin: "s3nh@\n" });
    expect(inv.args).toEqual(["-S", "-k", "-p", "", "sh", "-c", sh.script]);
    expect(JSON.stringify(inv.args)).not.toContain("s3nh@");
  });

  it("elevates inside WSL with sudo in the distro", () => {
    expect(invocationFor(sh, wsl, { mode: "sudo-cached" }).args).toEqual(["-d", "Ubuntu", "--cd", "~", "--exec", "sudo", "-n", "sh", "-c", sh.script]);
  });

  it("uses UAC on Windows and refuses sudo-style elevation there", () => {
    const inv = invocationFor(ps, windows, { mode: "native" });
    const outer = Buffer.from(inv.args.at(-1)!, "base64").toString("utf16le");
    expect(outer).toMatch(/Start-Process powershell\.exe -Verb RunAs -Wait/);
    expect(inv.detachedOutput).toBe(true);
    expect(() => invocationFor(ps, windows, { mode: "password", password: "x" })).toThrow(IncompatibleScriptError);
  });

  it("uses osascript on macOS and pkexec on Linux for the native dialog", () => {
    expect(invocationFor({ shell: "sh", script: "echo 'oi'" }, mac, { mode: "native" }).bin).toBe("osascript");
    expect(invocationFor(sh, linux, { mode: "native" })).toEqual({ bin: "pkexec", args: ["sh", "-c", sh.script] });
  });
});

describe("defaultRunner", () => {
  it.skipIf(process.platform === "win32")("streams output and reports the exit code", async () => {
    const chunks: string[] = [];
    const result = await defaultRunner({ bin: "sh", args: ["-c", "echo um; echo dois >&2; exit 3"] }, { onOutput: (c) => chunks.push(c) });
    expect(result).toMatchObject({ ok: false, exitCode: 3 });
    expect(result.output).toContain("um");
    expect(result.output).toContain("dois");
    expect(chunks.join("")).toContain("um");
  });

  it.skipIf(process.platform === "win32")("feeds stdin and is cancellable", async () => {
    const echoed = await defaultRunner({ bin: "sh", args: ["-c", "read x; echo \"got:$x\""], stdin: "abc\n" }, {});
    expect(echoed.output.trim()).toBe("got:abc");
    const controller = new AbortController();
    const pending = defaultRunner({ bin: "sh", args: ["-c", "sleep 30"] }, { signal: controller.signal });
    setTimeout(() => controller.abort(), 50);
    expect(await pending).toMatchObject({ ok: false, cancelled: true });
  });

  it("reports a missing binary as a failed run, without throwing", async () => {
    const result = await defaultRunner({ bin: "gatewright-no-such-binary", args: [] }, {});
    expect(result.ok).toBe(false);
  });
});
