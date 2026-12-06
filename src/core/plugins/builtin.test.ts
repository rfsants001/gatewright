import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { VERSION } from "../version.js";
import { bundledGateSkillsRoot, buildSkillsSystemPrompt } from "../skills/gate-catalog.js";
import { projectSkills } from "../skills/agents.js";
import { listSkills, skillDetail } from "../skills/skills-query.js";
import { createMcpServer } from "../../mcp/server.js";
import { ESSENTIALS_DEFAULT_ENABLED, ESSENTIALS_ID, builtinPlugins, essentialsManifest } from "./builtin.js";
import { enabledPluginSkills } from "./skills.js";
import { setItemEnabled, setPluginEnabled } from "./state.js";

let cwd: string;
let home: string;
let prevHome: string | undefined;
let prevSkills: string | undefined;

beforeEach(() => {
  cwd = mkdtempSync(join(tmpdir(), "gw-ess-proj-"));
  home = mkdtempSync(join(tmpdir(), "gw-ess-home-"));
  prevHome = process.env.GATEWRIGHT_HOME;
  prevSkills = process.env.GATEWRIGHT_SKILLS_DIR;
  process.env.GATEWRIGHT_HOME = home;
  delete process.env.GATEWRIGHT_SKILLS_DIR;
});
afterEach(() => {
  if (prevHome === undefined) delete process.env.GATEWRIGHT_HOME; else process.env.GATEWRIGHT_HOME = prevHome;
  if (prevSkills === undefined) delete process.env.GATEWRIGHT_SKILLS_DIR; else process.env.GATEWRIGHT_SKILLS_DIR = prevSkills;
  rmSync(cwd, { recursive: true, force: true });
  rmSync(home, { recursive: true, force: true });
});

function addLocalSkill(name: string): void {
  const dir = join(cwd, ".gatewright", "skills", name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "SKILL.md"), ["---", `name: ${name}`, "description: mine", "triggers: []", "skill-kind: general", "---", "", "body"].join("\n"));
}

async function mcpPrompts(): Promise<string[]> {
  const server = createMcpServer(undefined, undefined, cwd);
  const client = new Client({ name: "t", version: "0" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(b), client.connect(a)]);
  // No prompt registered → the capability is absent and listPrompts is "Method not found".
  const { prompts } = await client.listPrompts().catch(() => ({ prompts: [] as { name: string }[] }));
  await client.close();
  await server.close();
  return prompts.map((p) => p.name).filter((name) => name !== "gate.plugins");
}

describe("gatewright-essentials builtin plugin", () => {
  it("manifest describes the bundled skills folder", () => {
    const m = essentialsManifest();
    expect(m.id).toBe(ESSENTIALS_ID);
    expect(m.label).toBe("Gatewright essentials");
    expect(m.source).toEqual({ kind: "builtin", location: "gatewright-essentials" });
    expect(m.root).toBe(bundledGateSkillsRoot());
    expect(m.license).toBe("MIT");
    expect(m.version).toBe(VERSION);
    expect(m.content.counts.skill).toBe(31);
    expect(m.content.items.some((i) => i.id.startsWith("_system"))).toBe(false);
    expect(builtinPlugins().map((p) => p.id)).toEqual([ESSENTIALS_ID]);
    expect(ESSENTIALS_DEFAULT_ENABLED).toBe(true);
  });

  it("by default all 31 essentials are listed everywhere (no regression)", async () => {
    addLocalSkill("my-own");
    expect(enabledPluginSkills(cwd)).toHaveLength(31);
    expect(projectSkills(cwd).size).toBe(32);
    const list = listSkills(cwd);
    expect(list.skills.filter((s) => s.origin === "bundled")).toHaveLength(31);
    expect(list.skills.find((s) => s.name === "gate-code-review")?.plugin).toBe(ESSENTIALS_ID);
    expect(skillDetail(cwd, "gate-code-review")?.origin).toBe("bundled");
    const prompts = await mcpPrompts();
    expect(prompts).toContain("gate.gate-code-review");
    expect(prompts.filter((p) => p.startsWith("gate.gate-"))).toHaveLength(31);
  });

  it("essentials OFF removes them from projectSkills, listSkills, run prompt and MCP; local skill stays", async () => {
    addLocalSkill("my-own");
    setPluginEnabled(cwd, ESSENTIALS_ID, false);
    expect(enabledPluginSkills(cwd)).toEqual([]);
    expect([...projectSkills(cwd).keys()]).toEqual(["my-own"]);
    const list = listSkills(cwd);
    expect(list.skills.map((s) => s.name)).toEqual(["my-own"]);
    expect(list.skills[0]?.origin).toBe("project");
    expect(skillDetail(cwd, "gate-code-review")).toBeNull();
    const prompt = buildSkillsSystemPrompt([...projectSkills(cwd).values()]);
    expect(prompt).toContain("my-own");
    expect(prompt).not.toContain("gate-code-review");
    expect(await mcpPrompts()).toEqual(["gate.my-own"]);
  });

  it("turning one item off removes only that skill", async () => {
    setItemEnabled(cwd, ESSENTIALS_ID, "skill:gate-code-review", false);
    const names = enabledPluginSkills(cwd).map((s) => s.frontmatter.name);
    expect(names).toHaveLength(30);
    expect(names).not.toContain("gate-code-review");
    expect(listSkills(cwd).skills.map((s) => s.name)).not.toContain("gate-code-review");
    expect(await mcpPrompts()).not.toContain("gate.gate-code-review");
  });

  it("_system skills never appear, on or off", async () => {
    for (const on of [true, false]) {
      setPluginEnabled(cwd, ESSENTIALS_ID, on);
      expect(enabledPluginSkills(cwd).some((s) => s.frontmatter.name.includes("configure-integration"))).toBe(false);
      expect(listSkills(cwd).skills.some((s) => s.name.includes("configure-integration"))).toBe(false);
      expect((await mcpPrompts()).some((p) => p.includes("configure-integration"))).toBe(false);
    }
  });

  it("GATEWRIGHT_SKILLS_DIR still overrides the essentials root", () => {
    const root = mkdtempSync(join(tmpdir(), "gw-ess-skills-"));
    try {
      const dir = join(root, "only-one");
      mkdirSync(dir);
      writeFileSync(join(dir, "SKILL.md"), ["---", "name: only-one", "description: d", "triggers: []", "skill-kind: general", "---", "", "b"].join("\n"));
      process.env.GATEWRIGHT_SKILLS_DIR = root;
      expect(enabledPluginSkills(cwd).map((s) => s.frontmatter.name)).toEqual(["only-one"]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
