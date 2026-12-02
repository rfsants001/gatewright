// Runs the real install script and the real bridge command line, with `wslpath` shimmed
// (paths are already Linux here) and HOME in a temp dir — the same sh that runs in a distro.

import { execFileSync, spawn } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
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
    expect(args.slice(0, 4)).toEqual(["-d", "Ubuntu", "--", "sh"]);
    const child = spawn("sh", args.slice(4), { env: env(), stdio: ["pipe", "pipe", "pipe"] });
    const reply = await new Promise<string>((resolve, reject) => {
      let out = "";
      child.stdout.on("data", (chunk: Buffer) => { out += chunk.toString(); if (out.includes("\n")) resolve(out); });
      child.on("error", reject);
      child.stdin.write(JSON.stringify({ id: 1, method: "projects" }) + "\n");
    });
    child.kill();
    expect(JSON.parse(reply)).toEqual({ id: 1, result: [] });
  });

  it("refuses an unsafe version string", () => {
    expect(() => installScript({ appRoot: app, version: "1; rm -rf /" })).toThrow();
  });
});
