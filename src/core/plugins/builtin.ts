// Builtin plugins: bundled with Gatewright, always installed, switched on/off per project.
// The 31 curated skills are no longer "the core" — they are the plugin `gatewright-essentials`.

import { VERSION } from "../version.js";
import { gateSkillsRoot } from "../skills/gate-catalog.js";
import { detectContent } from "./content.js";
import type { PluginContent, PluginManifest } from "./types.js";
import { contentKinds } from "./types.js";

export const ESSENTIALS_ID = "gatewright-essentials";

/**
 * Decision PL-02 (new install starts empty vs. essentials on) is still open. For now essentials
 * defaults ON, so existing projects keep their skills and nothing regresses.
 */
export const ESSENTIALS_DEFAULT_ENABLED = true;

function emptyContent(): PluginContent {
  return { items: [], counts: Object.fromEntries(contentKinds.map((k) => [k, 0])) as PluginContent["counts"] };
}

/**
 * The essentials manifest. Its root is the bundled `skills/` folder, or GATEWRIGHT_SKILLS_DIR
 * when set (the override keeps working). A missing root yields an empty plugin, never a throw.
 */
export function essentialsManifest(): PluginManifest {
  const root = gateSkillsRoot();
  let content: PluginContent;
  try {
    content = detectContent(root);
  } catch {
    content = emptyContent();
  }
  return {
    id: ESSENTIALS_ID,
    label: "Gatewright essentials",
    source: { kind: "builtin", location: ESSENTIALS_ID },
    version: VERSION,
    license: "MIT",
    root,
    content,
  };
}

export function builtinPlugins(): PluginManifest[] {
  return [essentialsManifest()];
}

/** Whether a builtin plugin is on when the project has not decided. */
export function builtinDefaultEnabled(id: string): boolean {
  return id === ESSENTIALS_ID ? ESSENTIALS_DEFAULT_ENABLED : false;
}
