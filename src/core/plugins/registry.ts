// Machine-wide registry of installed plugins. The gate-scope `plugins.lock` is the source of truth;
// git plugins live under `<GATEWRIGHT_HOME>/plugins/<id>/<ref>/`, local ones are referenced in place.

import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { builtinDefaultEnabled, builtinPlugins } from "./builtin.js";
import { detectContent, readPluginMetadata } from "./content.js";
import { lockPath, readLock } from "./lock.js";
import type { PluginLockEntry, PluginManifest } from "./types.js";

export function gatewrightHome(): string {
  return process.env.GATEWRIGHT_HOME ?? join(homedir(), ".gatewright");
}

export const pluginsRoot = (): string => join(gatewrightHome(), "plugins");

/** Where a plugin's files are: git → registry folder keyed by commit; local → the original folder. */
export function pluginRootFor(source: PluginLockEntry["source"], id: string): string {
  if (source.kind === "local") return source.location;
  return join(pluginsRoot(), id, source.ref ?? "local");
}

function manifestFromEntry(entry: PluginLockEntry): PluginManifest | undefined {
  const root = pluginRootFor(entry.source, entry.id);
  if (!existsSync(root)) return undefined;
  try {
    const meta = readPluginMetadata(root);
    const version = entry.version ?? meta.version;
    return {
      id: entry.id,
      label: meta.name ?? entry.id,
      source: entry.source,
      ...(version ? { version } : {}),
      ...(meta.license ? { license: meta.license } : {}),
      ...(meta.author ? { author: meta.author } : {}),
      root,
      content: detectContent(root),
    };
  } catch {
    return undefined; // unreadable plugin: skipped, never fatal
  }
}

/** Builtin plugins plus every lock entry whose folder is still readable. */
export function installedPlugins(): PluginManifest[] {
  const builtin = builtinPlugins();
  const taken = new Set(builtin.map((p) => p.id));
  const installed = readLock(lockPath("gate")).plugins
    .filter((e) => !taken.has(e.id))
    .map(manifestFromEntry)
    .filter((m): m is PluginManifest => m !== undefined);
  return [...builtin, ...installed];
}

export function pluginById(id: string): PluginManifest | undefined {
  return installedPlugins().find((p) => p.id === id);
}

/** Builtins use their own default; installed plugins start off — each project turns them on. */
export function defaultEnabledFor(manifest: PluginManifest): boolean {
  return manifest.source.kind === "builtin" ? builtinDefaultEnabled(manifest.id) : false;
}
