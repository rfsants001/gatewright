import { afterEach, describe, expect, it, vi } from "vitest";
import { gateHookCommand, gateServeInvocation, isGateHookCommand } from "./gate-bin.js";

describe("gate-bin", () => {
  afterEach(() => vi.unstubAllEnvs());
  it("keeps the Electron Node mode when hooks/MCP start from an external terminal", () => {
    vi.stubEnv("ELECTRON_RUN_AS_NODE", "1");
    expect(gateHookCommand("codex")).toContain("ELECTRON_RUN_AS_NODE=1");
    expect(gateServeInvocation("/project").env).toEqual({ ELECTRON_RUN_AS_NODE: "1" });
  });
  it("hook command is an absolute node invocation (no PATH dependency)", () => {
    const cmd = gateHookCommand();
    expect(cmd).toContain("gate.js");
    expect(cmd).toContain("hook");
    expect(cmd).not.toBe("gate hook");
  });

  it("serve invocation runs the CLI via node with the serve arg", () => {
    const inv = gateServeInvocation();
    expect(inv.args).toContain("serve");
    expect(inv.args[0]).toContain("gate.js");
  });

  it("recognizes both the bare and absolute hook commands", () => {
    expect(isGateHookCommand("gate hook")).toBe(true);
    expect(isGateHookCommand(gateHookCommand())).toBe(true);
    expect(isGateHookCommand("some other command")).toBe(false);
    expect(isGateHookCommand(undefined)).toBe(false);
  });

  it("writes the stable launcher when the runtime is installed in place (WSL)", () => {
    vi.stubEnv("GATEWRIGHT_LAUNCHER", "/home/rafa/.gatewright/runtime/current/gate");
    vi.stubEnv("ELECTRON_RUN_AS_NODE", "1");
    expect(gateHookCommand("claude-code")).toBe('"/home/rafa/.gatewright/runtime/current/gate" hook claude-code');
    expect(gateServeInvocation("/home/rafa/app")).toEqual({ command: "/home/rafa/.gatewright/runtime/current/gate", args: ["serve", "/home/rafa/app"] });
    expect(isGateHookCommand(gateHookCommand())).toBe(true);
  });

  it("persists the stable Node when one is given", async () => {
    const { stableNode } = await import("./gate-bin.js");
    expect(stableNode()).toBe(process.execPath);
    vi.stubEnv("GATEWRIGHT_RUNTIME_NODE", "/home/rafa/.gatewright/runtime/current/node");
    expect(stableNode()).toBe("/home/rafa/.gatewright/runtime/current/node");
  });
});
