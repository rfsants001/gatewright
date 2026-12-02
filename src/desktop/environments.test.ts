import { describe, expect, it } from "vitest";
import { distroOf, fromUnc, toUnc, wslEnv } from "../core/env/wsl.js";
import { runtimeStatus } from "../core/env/wsl-runtime.js";

type Reply = { result?: any; error?: string; errorCode?: string; distro?: string };
interface FakeBridge { env: string; calls: [string, unknown][]; busy: boolean; installing: boolean; closed: boolean; request(m: string, p?: unknown): Promise<Reply>; close(): void }
const { createEnvironments } = await import(new URL("../../desktop/environments.mjs", import.meta.url).href) as { createEnvironments: (deps: unknown) => any };

function rig(opts: { runtime?: string; platform?: string } = {}) {
  const created: FakeBridge[] = [];
  const scripts: [string, string][] = [];
  let installed = opts.runtime ?? "1.0.0";
  const manager = createEnvironments({
    platform: opts.platform ?? "win32",
    listDistros: async () => ({ installed: true, distros: [{ name: "Ubuntu" }] }),
    runWsl: async (distro: string, script: string) => {
      scripts.push([distro, script]);
      if (script === "INSTALL") { installed = "1.0.0"; return { ok: true, output: "pronto" }; }
      return { ok: true, output: `${installed}\n` };
    },
    wsl: { fromUnc, toUnc, distroOf, envOf: wslEnv },
    runtime: { version: "1.0.0", statusScript: "STATUS", status: runtimeStatus, installScript: () => "INSTALL" },
    createBridge: ({ env }: { env: string }) => {
      const bridge: FakeBridge = {
        env, calls: [], busy: false, installing: false, closed: false,
        async request(method, params) {
          this.calls.push([method, params]);
          if (method === "open") return { result: { cwd: (params as { cwd: string }).cwd } };
          return { result: `${env}:${method}` };
        },
        close() { this.closed = true; },
      };
      created.push(bridge);
      return bridge;
    },
  });
  return { manager, created, scripts, setInstalled: (v: string) => { installed = v; } };
}

describe("desktop environments", () => {
  it("opens a WSL path through that distro's bridge with the Linux path, and records it in the local registry", async () => {
    const { manager, created } = rig();
    const reply = await manager.request("open", { cwd: "\\\\wsl.localhost\\Ubuntu\\home\\rafa\\app" });
    expect(reply.result).toEqual({ cwd: "/home/rafa/app", env: "wsl:Ubuntu" });
    const [local, ubuntu] = created;
    expect(ubuntu!.env).toBe("wsl:Ubuntu");
    expect(ubuntu!.calls[0]).toEqual(["open", { cwd: "/home/rafa/app" }]);
    expect(local!.calls).toEqual([["projects.register", { path: "\\\\wsl.localhost\\Ubuntu\\home\\rafa\\app", name: "app", env: "wsl:Ubuntu", location: "/home/rafa/app" }]]);
    // Project requests now go to the distro; the registry stays local.
    expect((await manager.request("snapshot", { cwd: "/home/rafa/app" })).result).toBe("wsl:Ubuntu:snapshot");
    expect((await manager.request("projects")).result).toBe("local:projects");
    expect(manager.hostPath("/home/rafa/app/src/a.ts")).toBe("\\\\wsl.localhost\\Ubuntu\\home\\rafa\\app\\src\\a.ts");
  });

  it("switches back to the local bridge for a Windows path", async () => {
    const { manager, created } = rig();
    await manager.request("open", { cwd: "\\\\wsl$\\Ubuntu\\home\\rafa\\app" });
    const reply = await manager.request("open", { cwd: "C:\\dev\\site" });
    expect(reply.result.env).toBe("local");
    expect(manager.env).toBe("local");
    expect((await manager.request("snapshot", {})).result).toBe("local:snapshot");
    expect(created).toHaveLength(2);
  });

  it("refuses to switch environment while the other one is working", async () => {
    const { manager, created } = rig();
    await manager.request("open", { cwd: "\\\\wsl.localhost\\Ubuntu\\home\\rafa\\app" });
    created[1]!.busy = true;
    expect((await manager.request("open", { cwd: "C:\\dev\\site" })).error).toMatch(/Encerre o trabalho atual/);
    expect(manager.busy).toBe(true);
  });

  it("asks to install or update the runtime before opening a WSL project", async () => {
    const missing = rig({ runtime: "" });
    expect(await missing.manager.request("open", { cwd: "\\\\wsl.localhost\\Ubuntu\\home\\x" })).toMatchObject({ errorCode: "RUNTIME_MISSING", distro: "Ubuntu" });
    expect(missing.created).toHaveLength(1);
    const old = rig({ runtime: "0.9.0" });
    expect(await old.manager.request("open", { cwd: "\\\\wsl.localhost\\Ubuntu\\home\\x" })).toMatchObject({ errorCode: "RUNTIME_OUTDATED" });
    expect(await old.manager.installRuntime("Ubuntu")).toMatchObject({ ok: true, status: { status: "ok" } });
    expect((await old.manager.request("open", { cwd: "\\\\wsl.localhost\\Ubuntu\\home\\x" })).error).toBeUndefined();
  });

  it("restarts the distro bridge after an update so the new version runs", async () => {
    const { manager, created } = rig();
    await manager.request("open", { cwd: "\\\\wsl.localhost\\Ubuntu\\home\\x" });
    await manager.installRuntime("Ubuntu");
    expect(created[1]!.closed).toBe(true);
    expect(manager.env).toBe("local");
    await manager.request("open", { cwd: "\\\\wsl.localhost\\Ubuntu\\home\\x" });
    expect(created).toHaveLength(3);
  });

  it("lists distros with their runtime state, and nothing off Windows", async () => {
    expect(await rig().manager.list()).toMatchObject({ wsl: true, distros: [{ name: "Ubuntu", env: "wsl:Ubuntu", home: "\\\\wsl.localhost\\Ubuntu\\home", runtime: { status: "ok" } }] });
    const linux = rig({ platform: "linux" });
    expect(await linux.manager.list()).toEqual({ wsl: false, current: "local", distros: [] });
    // A UNC-looking path is just a path off Windows.
    expect((await linux.manager.request("open", { cwd: "\\\\wsl.localhost\\Ubuntu\\x" })).result.env).toBe("local");
  });
});
