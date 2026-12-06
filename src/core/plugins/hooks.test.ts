import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { approvedPluginHooks, withPluginRootEnv, hookConflicts, matchersOverlap, pluginHookSpecs, resolvePluginRoot } from "./hooks.js";
import { applyInstall, proposeInstall } from "./install.js";
import { pluginById } from "./registry.js";
import { setItemEnabled, setPluginEnabled } from "./state.js";

let tmp: string;
let cwd: string;
const prev = { home: process.env.GATEWRIGHT_HOME, skills: process.env.GATEWRIGHT_SKILLS_DIR };

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), "gw-hooks-"));
  process.env.GATEWRIGHT_HOME = join(tmp, "home");
  process.env.GATEWRIGHT_SKILLS_DIR = join(tmp, "no-builtin");
  cwd = join(tmp, "project");
  mkdirSync(cwd, { recursive: true });
});
afterEach(() => {
  for (const [k, v] of [["GATEWRIGHT_HOME", prev.home], ["GATEWRIGHT_SKILLS_DIR", prev.skills]] as const) {
    if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }
  rmSync(tmp, { recursive: true, force: true });
});

type HooksJson = Record<string, { matcher?: string; hooks: { type?: string; command?: string }[] }[]>;

async function installHookPlugin(root: string, name: string, hooks: HooksJson, project: string): Promise<string> {
  const dir = join(root, name);
  const put = (rel: string, text: string): void => { const f = join(dir, rel); mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, text); };
  put("package.json", JSON.stringify({ name, version: "1.0.0", license: "MIT" }));
  put("hooks/hooks.json", JSON.stringify({ hooks }));
  const proposal = await proposeInstall(dir, { allowLocalForTests: true });
  return applyInstall(proposal.revision, { cwd: project }).id;
}

describe("plugin hooks", () => {
  it("parses event, matcher and commands aligned with the item ids", async () => {
    const id = await installHookPlugin(tmp, "alpha", {
      PreToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: 'node "${CLAUDE_PLUGIN_ROOT}/a.js"' }, { type: "command", command: "echo b" }] }],
      SessionStart: [{ hooks: [{ type: "command", command: "echo hi" }, { type: "prompt" }] }],
    }, cwd);
    const manifest = pluginById(id)!;
    const specs = pluginHookSpecs(manifest);
    expect(specs.map((s) => s.key)).toEqual(manifest.content.items.filter((i) => i.kind === "hook").map((i) => `hook:${i.id}`));
    expect(specs.find((s) => s.event === "PreToolUse")).toMatchObject({ id: "PreToolUse:0", matcher: "Bash", commands: ['node "${CLAUDE_PLUGIN_ROOT}/a.js"', "echo b"] });
    expect(specs.find((s) => s.event === "SessionStart")).toMatchObject({ commands: ["echo hi"] });
    expect(specs.find((s) => s.event === "SessionStart")?.matcher).toBeUndefined();
  });

  it("resolves ${CLAUDE_PLUGIN_ROOT} and only returns approved hooks of enabled plugins", async () => {
    const id = await installHookPlugin(tmp, "alpha", { PreToolUse: [{ matcher: "Bash", hooks: [{ command: 'node "${CLAUDE_PLUGIN_ROOT}/a.js"' }] }] }, cwd);
    expect(approvedPluginHooks(cwd)).toEqual([]); // never on by itself (PL-08)
    setItemEnabled(cwd, id, "hook:PreToolUse:0", true);
    const root = pluginById(id)!.root;
    expect(approvedPluginHooks(cwd)).toEqual([{ pluginId: id, key: "hook:PreToolUse:0", event: "PreToolUse", matcher: "Bash", commands: [`CLAUDE_PLUGIN_ROOT='${root}' node "${root}/a.js"`] }]);
    setPluginEnabled(cwd, id, false);
    expect(approvedPluginHooks(cwd)).toEqual([]);
    expect(resolvePluginRoot("$CLAUDE_PLUGIN_ROOT/x ${CLAUDE_PLUGIN_ROOT}/y", "/r")).toBe("/r/x /r/y");
  });

  it("flags a hook on a gate event as a conflict with the Gatewright gates", async () => {
    const id = await installHookPlugin(tmp, "alpha", {
      PreToolUse: [{ matcher: "Bash", hooks: [{ command: "echo a" }] }],
      SessionStart: [{ hooks: [{ command: "echo s" }] }],
    }, cwd);
    expect(hookConflicts(cwd)).toEqual([]);
    const pre = hookConflicts(cwd, { candidate: { pluginId: id, key: "hook:PreToolUse:0" } });
    expect(pre).toHaveLength(1);
    expect(pre[0]).toMatchObject({ kind: "gatewright", event: "PreToolUse", message: "mesmo evento que os gates do Gatewright: PreToolUse" });
    expect(hookConflicts(cwd, { candidate: { pluginId: id, key: "hook:SessionStart:0" } })).toEqual([]);
    setItemEnabled(cwd, id, "hook:PreToolUse:0", true);
    expect(hookConflicts(cwd)).toHaveLength(1); // still reported once approved
  });

  it("flags two plugins on the same event with overlapping matchers, not disjoint ones", async () => {
    const a = await installHookPlugin(tmp, "alpha", { SessionStart: [{ hooks: [{ command: "echo a" }] }], UserPromptSubmit: [{ matcher: "Edit|Write", hooks: [{ command: "echo a" }] }] }, cwd);
    const b = await installHookPlugin(tmp, "beta", { SessionStart: [{ hooks: [{ command: "echo b" }] }], UserPromptSubmit: [{ matcher: "Bash", hooks: [{ command: "echo b" }] }] }, cwd);
    setItemEnabled(cwd, a, "hook:SessionStart:0", true);
    setItemEnabled(cwd, a, "hook:UserPromptSubmit:0", true);
    const both = hookConflicts(cwd, { candidate: { pluginId: b, key: "hook:SessionStart:0" } });
    expect(both).toHaveLength(1);
    expect(both[0]).toMatchObject({ kind: "plugin", event: "SessionStart" });
    expect(both[0]!.hooks.map((h) => h.pluginId).sort()).toEqual(["alpha", "beta"]);
    expect(hookConflicts(cwd, { candidate: { pluginId: b, key: "hook:UserPromptSubmit:0" } })).toEqual([]);
  });

  it("matchersOverlap handles wildcards, alternatives and regexes", () => {
    expect(matchersOverlap(undefined, "Bash")).toBe(true);
    expect(matchersOverlap("*", "Bash")).toBe(true);
    expect(matchersOverlap("Edit|Write", "Write")).toBe(true);
    expect(matchersOverlap("Edit.*", "EditFile")).toBe(true);
    expect(matchersOverlap("Edit", "Bash")).toBe(false);
  });

  it("sets CLAUDE_PLUGIN_ROOT for the hook command under sh, even with quotes and compound commands", () => {
    const root = "/tmp/it's a root";
    for (const cmd of [`sh -c 'printf %s "$CLAUDE_PLUGIN_ROOT"'`, `true && sh -c 'printf %s "$CLAUDE_PLUGIN_ROOT"'`]) {
      expect(execFileSync("sh", ["-c", withPluginRootEnv(cmd, root, "linux")], { encoding: "utf8", env: { PATH: process.env.PATH ?? "" } })).toBe(root);
    }
    expect(withPluginRootEnv("echo", "C:\\p", "win32")).toBe('set "CLAUDE_PLUGIN_ROOT=C:\\p" && echo');
  });
});
