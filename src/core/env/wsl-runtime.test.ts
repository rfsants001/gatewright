// Runs the real install script and the real bridge command line, with `wslpath` shimmed
// (paths are already Linux here) and HOME in a temp dir — the same sh that runs in a distro.

import { execFileSync, spawn } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { bridgeArgs, installScript, runtimeStatus, statusScript } from "./wsl-runtime.js";

const repo = new URL("../../../", import.meta.url).pathname;
let home: string, app: string, bin: string;

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "gw-wslrt-home-"));
  app = mkdtempSync(join(tmpdir(), "gw-wslrt-app-"));
  bin = mkdtempSync(join(tmpdir(), "gw-wslrt-bin-"));
  // A light app root: the real build and deps, linked (cp -R keeps links), plus package.json.
  symlinkSync(join(repo, "dist"), join(app, "dist"));
  symlinkSync(join(repo, "node_modules"), join(app, "node_modules"));
  symlinkSync(join(repo, "skills"), join(app, "skills"));
  writeFileSync(join(app, "package.json"), readFileSync(join(repo, "package.json")));
  writeFileSync(join(bin, "wslpath"), '#!/bin/sh\n[ "$1" = "-u" ] && shift\nprintf "%s\\n" "$1"\n');
  chmodSync(join(bin, "wslpath"), 0o755);
});
afterEach(() => { for (const dir of [home, app, bin]) rmSync(dir, { recursive: true, force: true }); });

const env = () => ({ ...process.env, HOME: home, PATH: `${bin}:${process.env["PATH"]}`, GATEWRIGHT_PROJECTS: join(home, "projects.json") });
const sh = (script: string) => execFileSync("sh", ["-c", script], { env: env(), encoding: "utf8" });

describe.skipIf(process.platform !== "linux" || !existsSync(join(repo, "dist", "cli", "gate.js")))("WSL runtime install (real sh)", () => {
  it("installs atomically, exposes a stable launcher and reports its version", () => {
    expect(runtimeStatus(sh(statusScript), "0.1.0-test")).toEqual({ status: "missing" });
    const out = sh(installScript({ appRoot: app, version: "0.1.0-test" }));
    expect(out).toContain("Gatewright 0.1.0-test pronto");
    const runtime = join(home, ".gatewright", "runtime");
    expect(readlinkSync(join(runtime, "current"))).toBe(join(runtime, "0.1.0-test"));
    expect(readlinkSync(join(home, ".local", "bin", "gate"))).toBe(join(runtime, "current", "gate"));
    expect(execFileSync(join(runtime, "current", "gate"), ["--version"], { env: env(), encoding: "utf8" })).toMatch(/gate \d/);
    expect(runtimeStatus(sh(statusScript), "0.1.0-test")).toEqual({ status: "ok", version: "0.1.0-test" });
    expect(runtimeStatus(sh(statusScript), "0.2.0")).toEqual({ status: "outdated", version: "0.1.0-test" });
  });

  it("upgrades by moving `current`, keeps one previous version and never clobbers a gate the person owns", () => {
    mkdirSync(join(home, ".local", "bin"), { recursive: true });
    writeFileSync(join(home, ".local", "bin", "gate"), "#!/bin/sh\necho mine\n");
    for (const version of ["1.0.0", "1.1.0", "1.2.0"]) sh(installScript({ appRoot: app, version }));
    const runtime = join(home, ".gatewright", "runtime");
    expect(readlinkSync(join(runtime, "current"))).toBe(join(runtime, "1.2.0"));
    expect(existsSync(join(runtime, "1.1.0"))).toBe(true);
    expect(existsSync(join(runtime, "1.0.0"))).toBe(false);
    expect(readFileSync(join(home, ".local", "bin", "gate"), "utf8")).toContain("mine");
  });

  it("starts the bridge through the launcher with the stable paths for configs", async () => {
    sh(installScript({ appRoot: app, version: "0.1.0-test" }));
    const args = bridgeArgs("Ubuntu");
    expect(args.slice(0, 6)).toEqual(["-d", "Ubuntu", "--cd", "~", "--exec", "sh"]);
    const child = spawn("sh", args.slice(6), { env: env(), stdio: ["pipe", "pipe", "pipe"] });
    const reply = await new Promise<string>((resolve, reject) => {
      let out = "";
      child.stdout.on("data", (chunk: Buffer) => { out += chunk.toString(); if (out.includes("\n")) resolve(out); });
      child.on("error", reject);
      child.stdin.write(JSON.stringify({ id: 1, method: "projects" }) + "\n");
    });
    child.kill();
    expect(JSON.parse(reply)).toEqual({ id: 1, result: [] });
  });

  it("installs from the packed archive the Windows build carries", () => {
    const archive = join(bin, "app.tar.gz");
    execFileSync("tar", ["-czf", archive, "-C", app, "dist", "node_modules", "skills", "package.json"]);
    const out = sh(installScript({ appRoot: "C:\\nao-usado", archive, version: "0.2.0" }));
    expect(out).toContain("Extraindo o Gatewright");
    expect(out).not.toContain("Copiando");
    expect(execFileSync(join(home, ".gatewright", "runtime", "current", "gate"), ["--version"], { env: env(), encoding: "utf8" })).toMatch(/gate \d/);
  });

  it("aborts before touching anything when the paths don't come out as written", () => {
    const cwd = mkdtempSync(join(tmpdir(), "gw-wslrt-cwd-"));
    try {
      // An empty HOME is what an outer shell expansion or a broken session looks like.
      const run = () => execFileSync("sh", ["-c", installScript({ appRoot: app, version: "0.1.0-test" })],
        { env: { ...env(), HOME: "" }, cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
      expect(run).toThrow();
      expect(readdirSync(cwd)).toEqual([]);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it("refuses an unsafe version string", () => {
    expect(() => installScript({ appRoot: app, version: "1; rm -rf /" })).toThrow();
  });
});

describe("runtime build version", () => {
  it("tells apart builds that share the package version", async () => {
    const { runtimeBuildVersion } = await import("./wsl-runtime.js");
    const a = runtimeBuildVersion("0.1.0", Buffer.from("build A")), b = runtimeBuildVersion("0.1.0", Buffer.from("build B"));
    expect(a).toMatch(/^0\.1\.0\+[0-9a-f]{12}$/);
    expect(a).not.toBe(b);
    expect(runtimeBuildVersion("0.1.0", Buffer.from("build A"))).toBe(a);
    expect(runtimeBuildVersion("0.1.0")).toBe("0.1.0");
    // A distro installed from an older preview ("0.1.0") now shows as outdated.
    expect(runtimeStatus("0.1.0\n", a)).toEqual({ status: "outdated", version: "0.1.0" });
    expect(() => installScript({ appRoot: "C:\\x", version: a })).not.toThrow();
  });
});
