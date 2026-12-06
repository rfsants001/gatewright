import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { applyTerminal, planRevision, planTerminal, terminalHosts } from "./terminal.js";
import { dirname } from "node:path";
import { applyInstall, proposeInstall } from "../core/plugins/install.js";
import { pluginById } from "../core/plugins/registry.js";
import { setItemEnabled, setPluginEnabled } from "../core/plugins/state.js";
import { geminiHookAdapter } from "../host/gemini.js";
import { runHook } from "../host/run-hook.js";

describe("terminal onboarding", () => {
  let cwd: string;
  beforeEach(() => { cwd = mkdtempSync(join(tmpdir(), "gw-terminal-")); });
  afterEach(() => rmSync(cwd, { recursive: true, force: true }));

  it.each(terminalHosts)("configures %s for the explicit project and is idempotent", (host) => {
    const plan = planTerminal(cwd, host);
    applyTerminal(cwd, host, planRevision(plan));
    expect(plan.some((file) => readFileSync(file.path, "utf8").includes(cwd))).toBe(true);
    expect(planTerminal(cwd, host).every((file) => file.action === "noop")).toBe(true);
  });

  it.each(terminalHosts)("writes only the stable launcher for %s when the runtime lives in WSL", (host) => {
    const launcher = "/home/rafa/.gatewright/runtime/current/gate";
    process.env["GATEWRIGHT_LAUNCHER"] = launcher;
    try {
      const content = planTerminal(cwd, host).map((file) => file.nextContent).join("\n");
      expect(content).toContain(launcher.replace(/\//g, content.includes("\\/") ? "\\/" : "/"));
      expect(content).not.toContain(process.execPath);
    } finally {
      delete process.env["GATEWRIGHT_LAUNCHER"];
    }
  });

  it("rejects changes to a configuration since preview", () => {
    const plan = planTerminal(cwd, "gemini");
    const revision = planRevision(plan);
    mkdirSync(join(cwd, ".gemini"));
    writeFileSync(join(cwd, ".gemini", "settings.json"), '{"security":{}}');
    expect(() => applyTerminal(cwd, "gemini", revision)).toThrow();
  });

  it("ships the OpenCode plugin alongside the MCP block", () => {
    const plans = planTerminal(cwd, "opencode");
    const plugin = plans.find((p) => p.path.endsWith(join(".opencode", "plugin", "gatewright.js")));
    const mcp = plans.find((p) => p.path.endsWith("opencode.json"));
    expect(mcp).toBeDefined();
    expect(plugin).toBeDefined();
    expect(plugin!.nextContent).toContain("tool.execute.before");
    expect(plugin!.nextContent).toContain("hook");
    expect(plugin!.nextContent).toContain("opencode");
    applyTerminal(cwd, "opencode", planRevision(plans));
    expect(readFileSync(plugin!.path, "utf8")).toContain("tool.execute.before");
    // idempotent: both files re-plan as noop
    expect(planTerminal(cwd, "opencode").every((p) => p.action === "noop")).toBe(true);
  });

  it("translates a Gemini native read to the existing secret guard", () => {
    const out = runHook(JSON.stringify({
      hook_event_name: "BeforeTool", tool_name: "read_file", cwd, tool_input: { file_path: ".env" },
    }), geminiHookAdapter);
    expect(JSON.parse(out.stdout).decision).toBe("deny");
  });

  describe("approved plugin hooks", () => {
    const prev = { home: process.env.GATEWRIGHT_HOME, skills: process.env.GATEWRIGHT_SKILLS_DIR };
    let id: string;
    const claudePath = () => join(cwd, ".claude", "settings.json");
    const settings = () => JSON.parse(readFileSync(claudePath(), "utf8")) as { hooks: Record<string, { matcher?: string; hooks: { command: string }[]; gatewrightPlugin?: string }[]> };
    const reapply = (host: (typeof terminalHosts)[number]) => applyTerminal(cwd, host, planRevision(planTerminal(cwd, host)));

    beforeEach(async () => {
      process.env.GATEWRIGHT_HOME = join(cwd, "..", `${cwd.split("/").pop()}-home`);
      process.env.GATEWRIGHT_SKILLS_DIR = join(cwd, "..", "no-builtin");
      const dir = join(cwd, "..", `${cwd.split("/").pop()}-plugin`);
      const put = (rel: string, text: string) => { mkdirSync(dirname(join(dir, rel)), { recursive: true }); writeFileSync(join(dir, rel), text); };
      put("package.json", JSON.stringify({ name: "hooky", version: "1.0.0", license: "MIT" }));
      put("hooks/hooks.json", JSON.stringify({ hooks: {
        PreToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: 'node "${CLAUDE_PLUGIN_ROOT}/pre.js"' }] }],
        SessionStart: [{ hooks: [{ type: "command", command: "echo start" }] }],
      } }));
      const proposal = await proposeInstall(dir, { allowLocalForTests: true });
      id = applyInstall(proposal.revision, { cwd }).id;
    });
    afterEach(() => {
      for (const [k, v] of [["GATEWRIGHT_HOME", prev.home], ["GATEWRIGHT_SKILLS_DIR", prev.skills]] as const) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
      rmSync(join(cwd, "..", `${cwd.split("/").pop()}-home`), { recursive: true, force: true });
      rmSync(join(cwd, "..", `${cwd.split("/").pop()}-plugin`), { recursive: true, force: true });
    });

    it("writes nothing for an unapproved hook", () => {
      reapply("claude-code");
      expect(JSON.stringify(settings())).not.toContain("pre.js");
      expect(settings().hooks["SessionStart"]).toBeUndefined();
    });

    it("claude-code: approved hook goes after the gate hook, root resolved; off removes it", () => {
      setItemEnabled(cwd, id, "hook:PreToolUse:0", true);
      setItemEnabled(cwd, id, "hook:SessionStart:0", true);
      reapply("claude-code");
      const pre = settings().hooks["PreToolUse"]!;
      expect(pre).toHaveLength(2);
      expect(pre[0]!.hooks[0]!.command).toMatch(/\bhook\b/); // gate first
      expect(pre[1]).toMatchObject({ matcher: "Bash", gatewrightPlugin: `${id}/hook:PreToolUse:0` });
      expect(pre[1]!.hooks[0]!.command).toBe(`node "${pluginById(id)!.root}/pre.js"`);
      expect(settings().hooks["SessionStart"]![0]!.hooks[0]!.command).toBe("echo start");
      expect(planTerminal(cwd, "claude-code")[0]!.action).toBe("noop"); // idempotent

      setItemEnabled(cwd, id, "hook:PreToolUse:0", false);
      reapply("claude-code");
      expect(settings().hooks["PreToolUse"]).toHaveLength(1);
      expect(settings().hooks["SessionStart"]).toHaveLength(1);

      setPluginEnabled(cwd, id, false); // plugin off removes the rest
      reapply("claude-code");
      expect(settings().hooks["SessionStart"]).toEqual([]);
    });

    it("claude-code: hand-written hooks are never touched", () => {
      mkdirSync(join(cwd, ".claude"), { recursive: true });
      const mine = { matcher: "Edit", hooks: [{ type: "command", command: "my-own-lint" }] };
      writeFileSync(claudePath(), JSON.stringify({ model: "x", hooks: { PreToolUse: [mine], SessionStart: [{ hooks: [{ type: "command", command: "mine-start" }] }] } }));
      setItemEnabled(cwd, id, "hook:PreToolUse:0", true);
      setItemEnabled(cwd, id, "hook:SessionStart:0", true);
      reapply("claude-code");
      expect(settings().hooks["PreToolUse"]![0]).toEqual(mine);
      expect(settings().hooks["SessionStart"]![0]!.hooks[0]!.command).toBe("mine-start");
      setPluginEnabled(cwd, id, false);
      reapply("claude-code");
      const after = settings();
      expect(after.hooks["PreToolUse"]![0]).toEqual(mine);
      expect(after.hooks["PreToolUse"]).toHaveLength(2); // mine + gate
      expect(after.hooks["SessionStart"]).toEqual([{ hooks: [{ type: "command", command: "mine-start" }] }]);
      expect((after as unknown as { model: string }).model).toBe("x");
    });

    it("codex: plugin tables sit after the gate tables inside the managed block, only on supported events", () => {
      setItemEnabled(cwd, id, "hook:PreToolUse:0", true);
      setItemEnabled(cwd, id, "hook:SessionStart:0", true);
      const content = planTerminal(cwd, "codex")[0]!.nextContent;
      expect(content.indexOf("pre.js")).toBeGreaterThan(content.indexOf("[[hooks.SubagentStop]]"));
      expect(content).toContain('matcher = "Bash"');
      expect(content).not.toContain("echo start"); // SessionStart is not written for codex
      expect(content.lastIndexOf("# END GATEWRIGHT MCP")).toBeGreaterThan(content.indexOf("pre.js"));
      setItemEnabled(cwd, id, "hook:PreToolUse:0", false);
      expect(planTerminal(cwd, "codex")[0]!.nextContent).not.toContain("pre.js");
    });

    it("gemini: maps events, names plugin hooks, drops them when off; opencode carries none", () => {
      setItemEnabled(cwd, id, "hook:PreToolUse:0", true);
      reapply("gemini");
      const read = () => JSON.parse(readFileSync(join(cwd, ".gemini", "settings.json"), "utf8")) as { hooks: Record<string, { matcher?: string; hooks: { name: string }[] }[]> };
      const before = read().hooks["BeforeTool"]!;
      expect(before[0]!.hooks[0]!.name).toBe("gatewright");
      expect(before[1]).toMatchObject({ matcher: "Bash" });
      expect(before[1]!.hooks[0]!.name).toBe(`gatewright-plugin:${id}/hook:PreToolUse:0`);
      setItemEnabled(cwd, id, "hook:PreToolUse:0", false);
      reapply("gemini");
      expect(read().hooks["BeforeTool"]).toHaveLength(1);
      setItemEnabled(cwd, id, "hook:PreToolUse:0", true);
      expect(planTerminal(cwd, "opencode").map((p) => p.nextContent).join("")).not.toContain("pre.js");
    });
  });
});
