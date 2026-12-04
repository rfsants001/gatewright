// The single "effective skills" view: skills of every installed plugin (builtin + registry) that is switched on for the
// project (plugin + per-item). `_system` skills are never plugin content and never appear here.

import { loadGateSkills } from "../skills/gate-catalog.js";
import type { Skill } from "../skills/types.js";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { defaultEnabledFor, installedPlugins } from "./registry.js";
import { enabledItems, pluginStates } from "./state.js";
import type { PluginManifest } from "./types.js";

export interface PluginSkills {
  plugin: PluginManifest;
  skills: Skill[];
  /** Skill dirs that failed to parse, only when the plugin is on. */
  problems: { dir: string; message: string }[];
}

/** Skills (real Skill objects) of each enabled installed plugin, with the plugin they come from. */
export function enabledPluginSkillGroups(cwd: string): PluginSkills[] {
  const states = pluginStates(cwd);
  const groups: PluginSkills[] = [];
  for (const plugin of installedPlugins()) {
    const dflt = defaultEnabledFor(plugin);
    const state = states.find((s) => s.id === plugin.id);
    const on = new Set(
      enabledItems(plugin, state, dflt).filter((i) => i.kind === "skill").map((i) => i.id),
    );
    const enabled = state ? state.enabled : dflt;
    if (!enabled) continue;
    // Installed plugins keep skills under <root>/skills; the builtin root is the skills folder itself.
    const skillsDir = join(plugin.root, "skills");
    const catalog = loadGateSkills(plugin.source.kind !== "builtin" && existsSync(skillsDir) ? skillsDir : plugin.root);
    groups.push({ plugin, skills: catalog.list().filter((s) => on.has(s.frontmatter.name)), problems: catalog.problems() });
  }
  return groups;
}

export function enabledPluginSkills(cwd: string): Skill[] {
  return enabledPluginSkillGroups(cwd).flatMap((g) => g.skills);
}
