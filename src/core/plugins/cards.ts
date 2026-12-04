// Plugin cards: the read model behind Integrações → Plugins (docs/plugins/sdd/spec.md, PL-03, CA-02).
// Pure: takes manifests and the effective config, returns one card per plugin plus the
// integrations already set up in config, so nothing configured today disappears.

import type { GatewrightConfig } from "../config/config-store.js";
import { isPluginEnabled } from "./state.js";
import type { ContentKind, PluginManifest, PluginSource } from "./types.js";

export interface PluginCard {
  id: string;
  label: string;
  kind: "plugin" | "mcp" | "package" | "provider" | "jev";
  /** e.g. "Builtin", "Git · ECC @ 1a2b3c4", "Pasta local", "MCP", "Pacote", "Provedor", "Jev". */
  origin: string;
  version?: string;
  license?: string;
  /** Only for kind "plugin". */
  counts?: Record<ContentKind, number>;
  enabled: boolean;
  /** Providers are chosen per task (false); everything else can be switched. */
  canToggle: boolean;
}

export interface PluginCardsInput {
  manifests: PluginManifest[];
  /** What a plugin does when the project hasn't decided (e.g. essentials on or off). */
  defaults: (manifest: PluginManifest) => boolean;
  config: GatewrightConfig;
}

const KIND_ORDER: Record<PluginCard["kind"], number> = { plugin: 0, mcp: 1, package: 2, jev: 3, provider: 4 };

function repoShortName(location: string): string {
  const trimmed = location.replace(/\/+$/, "").replace(/\.git$/, "");
  const last = trimmed.split(/[/:]/).pop();
  return last && last.length > 0 ? last : location;
}

function originOf(source: PluginSource): string {
  switch (source.kind) {
    case "builtin":
      return "Builtin";
    case "git": {
      const base = `Git · ${repoShortName(source.location)}`;
      return source.ref ? `${base} @ ${source.ref.slice(0, 7)}` : base;
    }
    case "local":
      return "Pasta local";
    case "claude-plugin":
      return "Plugin do Claude Code";
    case "npm":
      return "Pacote";
  }
}

function pluginCard(manifest: PluginManifest, defaults: PluginCardsInput["defaults"], config: GatewrightConfig): PluginCard {
  const state = config.plugins?.find((p) => p.id === manifest.id);
  const card: PluginCard = {
    id: manifest.id,
    label: manifest.label,
    kind: "plugin",
    origin: originOf(manifest.source),
    counts: { ...manifest.content.counts },
    enabled: isPluginEnabled(state, defaults(manifest)),
    canToggle: true,
  };
  if (manifest.version !== undefined) card.version = manifest.version;
  if (manifest.license !== undefined) card.license = manifest.license;
  return card;
}

/** Builds the cards for Integrações → Plugins. Pure: no file or network access. */
export function pluginCards(input: PluginCardsInput): PluginCard[] {
  const { manifests, defaults, config } = input;
  const seen = new Set<string>();
  const builtinIds = new Set(manifests.filter((m) => m.source.kind === "builtin").map((m) => m.id));
  const cards: PluginCard[] = [];

  // Manifests win over any integration with the same id.
  for (const manifest of manifests) {
    if (seen.has(manifest.id)) continue;
    seen.add(manifest.id);
    cards.push(pluginCard(manifest, defaults, config));
  }

  // Reserve "jev" so an integration with that id can't shadow the Jev card.
  const jevReserved = seen.has("jev");
  seen.add("jev");
  for (const module of config.modules ?? []) {
    if (module.kind !== "mcp" || seen.has(module.id)) continue;
    seen.add(module.id);
    cards.push({ id: module.id, label: module.id, kind: "mcp", origin: "MCP", enabled: module.enabled, canToggle: true });
  }

  // A package whose id matches an mcp module (or a manifest) is represented by that card (e.g. graphify).
  for (const pkg of config.packages ?? []) {
    if (seen.has(pkg.id)) continue;
    seen.add(pkg.id);
    const card: PluginCard = { id: pkg.id, label: pkg.id, kind: "package", origin: "Pacote", enabled: true, canToggle: false };
    if (pkg.version !== undefined) card.version = pkg.version;
    cards.push(card);
  }

  // The Jev card is always present, unless a manifest already claimed the id "jev" (manifest wins).
  if (!jevReserved) {
    cards.push({ id: "jev", label: "Jev", kind: "jev", origin: "Jev", enabled: config.jev?.enabled === true, canToggle: true });
  }

  for (const provider of config.providers ?? []) {
    if (seen.has(provider.id)) continue;
    seen.add(provider.id);
    cards.push({ id: provider.id, label: provider.id, kind: "provider", origin: "Provedor", enabled: true, canToggle: false });
  }

  // Plugins (builtin first), then mcp, package, jev, provider; by label within each group.
  return cards.sort((a, b) => {
    const byKind = KIND_ORDER[a.kind] - KIND_ORDER[b.kind];
    if (byKind !== 0) return byKind;
    if (a.kind === "plugin" && b.kind === "plugin") {
      const aBuiltin = builtinIds.has(a.id) ? 0 : 1;
      const bBuiltin = builtinIds.has(b.id) ? 0 : 1;
      if (aBuiltin !== bBuiltin) return aBuiltin - bBuiltin;
    }
    return a.label.localeCompare(b.label, "pt-BR");
  });
}
