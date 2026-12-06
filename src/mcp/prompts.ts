// MCP prompts — expose each public skill in the SkillCatalog as a zero-argument
// MCP prompt. Prompt name = `gate.<frontmatter.name>`. Skills under `_system/`
// directories are never exposed (reserved for future internal use).

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { Skill } from "../core/skills/types.js";
import { buildPluginPrompt } from "../core/plugins/brief.js";

/** Returns true when a skill is a system-only skill (never expose publicly). */
function isSystemSkill(skill: Skill): boolean {
  return skill.frontmatter.name.startsWith("_system/");
}

/**
 * Register every public skill in `catalog` as a zero-argument MCP prompt on
 * `server`. Must be called before the server is connected to a transport.
 */
export function registerSkillPrompts(server: McpServer, catalog: { list(): Skill[] }, project?: { list(): Skill[] }): void {
  const skills = new Map([...catalog.list(), ...(project?.list() ?? [])].map((skill) => [skill.frontmatter.name, skill]));
  for (const skill of skills.values()) {
    if (isSystemSkill(skill)) continue;

    const promptName = `gate.${skill.frontmatter.name}`;
    const description = skill.frontmatter.description;
    const body = skill.body;

    server.registerPrompt(
      promptName,
      { description },
      () => ({
        messages: [
          {
            role: "user" as const,
            content: { type: "text" as const, text: body },
          },
        ],
      }),
    );
  }
}

/** Prompt `gate.plugins`: orchestration skill + brief of the plugins switched on (OR-03b). Absent when nothing is on. */
export function registerPluginsPrompt(server: McpServer, cwd: string = process.cwd()): void {
  server.registerPrompt(
    "gate.plugins",
    { description: "How to use the plugins switched on for this project: brief, precedence and project rules." },
    () => {
      const { text } = buildPluginPrompt(cwd);
      return { messages: [{ role: "user" as const, content: { type: "text" as const, text: text || "No plugins are switched on for this project." } }] };
    },
  );
}
