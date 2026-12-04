import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { detectContent, readPluginMetadata } from "./content.js";

const tmp: string[] = [];
function mk(): string {
  const d = mkdtempSync(join(tmpdir(), "gw-content-"));
  tmp.push(d);
  return d;
}
function put(root: string, rel: string, text: string): void {
  const f = join(root, rel);
  mkdirSync(dirname(f), { recursive: true });
  writeFileSync(f, text);
}
const skill = (name: string): string => `---\nname: ${name}\ndescription: does ${name}\n---\nbody\n`;

afterEach(() => {
  while (tmp.length) rmSync(tmp.pop() as string, { recursive: true, force: true });
});

describe("detectContent", () => {
  it("detects an ECC-like plugin", () => {
    const r = mk();
    for (const n of ["a", "b", "c"]) put(r, `skills/${n}/SKILL.md`, skill(n));
    put(r, "agents/planner.md", "---\nname: planner\ndescription: plans\n---\n");
    put(r, "agents/reviewer.md", "no frontmatter");
    put(r, "commands/build.md", "---\ndescription: build it\n---\n");
    put(r, "commands/git/commit.md", "x");
    put(r, "hooks/hooks.json", JSON.stringify({ hooks: { PreToolUse: [{ matcher: "Bash", hooks: [{}] }, { hooks: [{}] }], Stop: [{ hooks: [{}] }] } }));
    put(r, ".mcp.json", JSON.stringify({ mcpServers: { github: {}, exa: {} } }));
    put(r, "rules/common/style.md", "# style");
    put(r, ".claude-plugin/plugin.json", JSON.stringify({ name: "ecc", version: "1.2.3", author: { name: "Affaan" }, mcpServers: { exa: {}, extra: {} } }));

    const c = detectContent(r);
    expect(c.counts).toEqual({ skill: 3, agent: 2, command: 2, mcp: 3, hook: 3, rule: 1 });
    const ids = (k: string) => c.items.filter((i) => i.kind === k).map((i) => i.id);
    expect(ids("command")).toEqual(["build", "git/commit"]);
    expect(ids("agent")).toEqual(["planner", "reviewer"]);
    expect(ids("hook")).toEqual(["PreToolUse:0", "PreToolUse:1", "Stop:0"]);
    expect(c.items.find((i) => i.id === "PreToolUse:0")?.name).toBe("PreToolUse (Bash)");
    expect(c.items.find((i) => i.id === "build")?.description).toBe("build it");
    expect(c.items.map((i) => i.kind)).toEqual([...c.items.map((i) => i.kind)].sort((a, b) =>
      ["skill", "agent", "command", "mcp", "hook", "rule"].indexOf(a) - ["skill", "agent", "command", "mcp", "hook", "rule"].indexOf(b)));
    expect(readPluginMetadata(r)).toEqual({ name: "ecc", version: "1.2.3", author: "Affaan" });
  });

  it("detects a skills-root layout and ignores _system", () => {
    const r = mk();
    put(r, "one/SKILL.md", skill("one"));
    put(r, "two/SKILL.md", skill("two"));
    put(r, "_system/hidden/SKILL.md", skill("hidden"));
    put(r, "_system/SKILL.md", skill("_system/x"));
    const c = detectContent(r);
    expect(c.items.map((i) => i.id)).toEqual(["one", "two"]);
    expect(c.counts.agent).toBe(0);
  });

  it("skips malformed files", () => {
    const r = mk();
    put(r, "skills/ok/SKILL.md", skill("ok"));
    put(r, "skills/bad/SKILL.md", "no frontmatter at all");
    put(r, "hooks/hooks.json", "{ not json");
    put(r, ".mcp.json", "[]");
    const c = detectContent(r);
    expect(c.counts).toEqual({ skill: 1, agent: 0, command: 0, mcp: 0, hook: 0, rule: 0 });
  });

  it("ignores symlinks pointing outside root", () => {
    const outside = mk();
    put(outside, "evil/SKILL.md", skill("evil"));
    put(outside, "cmd.md", "x");
    const r = mk();
    put(r, "skills/ok/SKILL.md", skill("ok"));
    mkdirSync(join(r, "commands"));
    symlinkSync(outside, join(r, "skills", "link"));
    symlinkSync(join(outside, "cmd.md"), join(r, "commands", "cmd.md"));
    const c = detectContent(r);
    expect(c.items.map((i) => i.id)).toEqual(["ok"]);
  });

  it("throws in pt-BR when root is missing", () => {
    expect(() => detectContent(join(tmpdir(), "gw-does-not-exist-xyz"))).toThrow(/não encontrada/);
  });

  it("finds the real bundled skills", () => {
    const c = detectContent(new URL("../../../skills", import.meta.url).pathname);
    expect(c.counts).toEqual({ skill: 31, agent: 0, command: 0, mcp: 0, hook: 0, rule: 0 });
  });
});

describe("readPluginMetadata", () => {
  it("falls back to package.json", () => {
    const r = mk();
    put(r, "package.json", JSON.stringify({ name: "pkg", version: "0.1.0", license: "MIT", author: "Me" }));
    expect(readPluginMetadata(r)).toEqual({ name: "pkg", version: "0.1.0", license: "MIT", author: "Me" });
  });
});
