// Desktop side of the plugin screen (F3): the methods of docs/plugins/sdd/bridge-contract.md.
// Cards, per-item switches and the install / update / remove flows, all review-then-apply.

import { z } from "zod";
import { ConfigStore } from "../core/config/config-store.js";
import { FileArtifactStore } from "../core/artifact-store/artifact-store.js";
import { JevConfigStore } from "../core/jev/config-store.js";
import { ModuleRegistry } from "../core/integrations/modules.js";
import { pluginCards, type PluginCard } from "../core/plugins/cards.js";
import { conflictsForHook, pluginHookSpecs, type HookConflict } from "../core/plugins/hooks.js";
import { applyInstall, proposeInstall } from "../core/plugins/install.js";
import { lockPath, readLock, verifyEntry } from "../core/plugins/lock.js";
import { applyRemove, proposeRemove } from "../core/plugins/remove.js";
import { defaultEnabledFor, installedPlugins, pluginById, pluginRootFor } from "../core/plugins/registry.js";
import { PRIORITY_MAX, PRIORITY_MIN, readPluginRules, setPluginPriority, setPluginTaskHints, writePluginRules } from "../core/plugins/rules.js";
import { isItemEnabled, pluginStates, setItemEnabled, setItemsEnabled, setPluginEnabled } from "../core/plugins/state.js";
import { applyUpdate, checkUpdates, proposeUpdate } from "../core/plugins/update.js";
import { itemKey, type ContentKind, type ItemKey, type PluginManifest, type PluginSource } from "../core/plugins/types.js";
import { describeChange, changeRevision, recognizedChange, type Change } from "../app/customize.js";
import { jevSave } from "../app/jev-panel.js";

export interface PluginCardView extends PluginCard {
  updateAvailable?: { current: string; latest: string };
  lockStatus?: "ok" | "modified" | "missing" | "builtin";
  hooksPending?: number;
}

export interface PluginItemConflict { kind: "gatewright" | "plugin"; event: string; matcher?: string; message: string }

export interface PluginHookInfo { event: string; matcher?: string; commands: string[] }

export interface PluginDetailItem {
  kind: ContentKind; id: string; key: ItemKey; name: string; description?: string; enabled: boolean;
  /** Hooks only: what the hook is and what approving it would collide with (PL-08). */
  hook?: PluginHookInfo;
  conflicts?: PluginItemConflict[];
}

export type ItemCounts = Partial<Record<ContentKind, number>>;

export type ItemToggleResult =
  | { item: { key: ItemKey; enabled: boolean }; counts: ItemCounts; needsHostReapply: boolean }
  | { needsApproval: true; hook: PluginHookInfo; conflicts: PluginItemConflict[] };

export type ItemsPreset = "all-off" | "all-on" | "only";

export interface ItemsSetResult { counts: ItemCounts; changed: number; needsHostReapply: boolean }

export interface PluginDetail {
  card: PluginCardView;
  author?: string;
  source: PluginSource;
  items: PluginDetailItem[];
  canRemove: boolean;
  /** Routing for this project (OR-04): priority and "tipo de tarefa" hints. */
  priority: number;
  hints: string[];
}

export interface PluginsBridgeDeps {
  /** Same map customize.apply reads, so a recognized tool proposed here applies there. */
  proposals: Map<string, { cwd: string; change: Change }>;
  /** True while a task or flow runs: installing/updating/removing is refused. */
  busy: () => boolean;
  config?: ConfigStore;
}

const cwdOnly = z.object({ cwd: z.string().min(1) });
const idParams = cwdOnly.extend({ id: z.string().min(1) });
const revisionParams = cwdOnly.extend({ revision: z.string().min(1), confirmUnlicensed: z.boolean().optional() });

export const pluginMethods = [
  "plugins.list", "plugins.updates", "plugins.detail", "plugins.toggle", "plugins.item.toggle", "plugins.items.set", "plugins.propose", "plugins.apply",
  "plugins.update.propose", "plugins.update.apply", "plugins.remove.propose", "plugins.remove.apply",
  "plugins.rules.get", "plugins.rules.save", "plugins.priority.set", "plugins.hints.set",
] as const;

const hasHostContent = (manifest: PluginManifest | undefined): boolean =>
  !!manifest && (manifest.content.counts.mcp > 0 || manifest.content.counts.hook > 0);

const hookInfo = (spec: { event: string; matcher?: string | undefined; commands: string[] }): PluginHookInfo =>
  ({ event: spec.event, ...(spec.matcher !== undefined ? { matcher: spec.matcher } : {}), commands: spec.commands });

const conflictList = (list: HookConflict[]): PluginItemConflict[] => list.map((c) => ({
  kind: c.kind, event: c.event, ...(c.matcher !== undefined ? { matcher: c.matcher } : {}), message: c.message,
}));

export function createPluginsBridge(deps: PluginsBridgeDeps) {
  const config = deps.config ?? new ConfigStore(new FileArtifactStore());

  function cards(cwd: string): PluginCardView[] {
    const manifests = installedPlugins();
    const resolved = config.resolve(cwd);
    const states = pluginStates(cwd, config);
    const lock = readLock(lockPath("gate")).plugins;
    const byId = new Map(manifests.map((m) => [m.id, m]));
    return pluginCards({ manifests, defaults: defaultEnabledFor, config: resolved }).map((card): PluginCardView => {
      const view: PluginCardView = { ...card };
      const manifest = card.kind === "plugin" ? byId.get(card.id) : undefined;
      if (!manifest) return view;
      if (manifest.source.kind === "builtin") view.lockStatus = "builtin";
      else {
        const entry = lock.find((e) => e.id === manifest.id);
        if (entry) view.lockStatus = verifyEntry(entry, pluginRootFor(entry.source, entry.id)).status;
      }
      const state = states.find((s) => s.id === manifest.id);
      view.hooksPending = manifest.content.items.filter((i) => i.kind === "hook" && state?.items?.[itemKey(i)] !== true).length;
      return view;
    });
  }

  function detail(cwd: string, id: string): PluginDetail {
    const card = cards(cwd).find((c) => c.id === id);
    const manifest = card?.kind === "plugin" ? pluginById(id) : undefined;
    if (!card || !manifest) throw new Error("Sem detalhes para este tipo");
    const state = pluginStates(cwd, config).find((s) => s.id === id);
    const dflt = defaultEnabledFor(manifest);
    const specs = new Map(pluginHookSpecs(manifest).map((spec) => [spec.key, spec]));
    const out: PluginDetail = {
      card,
      source: manifest.source,
      items: manifest.content.items.map((item): PluginDetailItem => {
        const spec = item.kind === "hook" ? specs.get(itemKey(item)) : undefined;
        return {
          kind: item.kind, id: item.id, key: itemKey(item), name: item.name,
          ...(item.description !== undefined ? { description: item.description } : {}),
          enabled: isItemEnabled(item, state, dflt),
          ...(spec ? { hook: hookInfo(spec), conflicts: conflictList(conflictsForHook(cwd, { pluginId: id, key: spec.key })) } : {}),
        };
      }),
      canRemove: manifest.source.kind !== "builtin",
      priority: state?.priority ?? 0,
      hints: state?.taskHints ?? [],
    };
    if (manifest.author !== undefined) out.author = manifest.author;
    return out;
  }

  function guardBusy(action: string): void {
    if (deps.busy()) throw new Error(`Encerre a tarefa antes de ${action}.`);
  }

  function toggle(cwd: string, id: string, enabled: boolean): { cards: PluginCardView[]; needsHostReapply: boolean } {
    const card = cards(cwd).find((c) => c.id === id);
    if (!card) throw new Error("Esse card não existe neste projeto.");
    if (!card.canToggle) throw new Error("Este item não tem interruptor.");
    let needsHostReapply = false;
    if (card.kind === "plugin") {
      setPluginEnabled(cwd, id, enabled, { store: config });
      needsHostReapply = hasHostContent(pluginById(id));
    } else if (card.kind === "mcp") {
      const modules = new ModuleRegistry(config, "project");
      const current = modules.get(id, cwd) ?? config.resolve(cwd).modules?.find((m) => m.id === id);
      if (!current) throw new Error("Esse servidor MCP não está configurado.");
      modules.upsert({ ...current, enabled }, cwd);
      needsHostReapply = true;
    } else if (card.kind === "jev") {
      const resolved = config.resolve(cwd).jev;
      const saved = new JevConfigStore(new FileArtifactStore()).read();
      jevSave(cwd, { enabled, endpoint: resolved?.endpoint ?? saved.endpoint, model: resolved?.model ?? saved.model });
    } else {
      throw new Error("Este item não tem interruptor.");
    }
    return { cards: cards(cwd), needsHostReapply };
  }

  function itemToggle(cwd: string, id: string, key: string, enabled: boolean, approve: boolean): ItemToggleResult {
    const manifest = pluginById(id);
    if (!manifest) throw new Error("Esse plugin não está instalado.");
    const item = manifest.content.items.find((i) => itemKey(i) === key);
    if (!item) throw new Error("Esse item não existe neste plugin.");
    if (item.kind === "hook" && enabled) {
      const spec = pluginHookSpecs(manifest).find((s) => s.key === itemKey(item));
      if (!spec || spec.commands.length === 0) throw new Error("Este hook não tem comando para executar.");
      if (!approve) {
        return { needsApproval: true, hook: hookInfo(spec), conflicts: conflictList(conflictsForHook(cwd, { pluginId: id, key: spec.key })) };
      }
    }
    setItemEnabled(cwd, id, itemKey(item), enabled, { store: config });
    return { item: { key: itemKey(item), enabled }, counts: enabledCounts(cwd, manifest), needsHostReapply: item.kind === "mcp" || item.kind === "hook" };
  }

  /** Enabled items per kind: the light answer that replaces the full detail after a switch. */
  function enabledCounts(cwd: string, manifest: PluginManifest): ItemCounts {
    const state = pluginStates(cwd, config).find((s) => s.id === manifest.id);
    const dflt = defaultEnabledFor(manifest);
    const counts: ItemCounts = {};
    for (const item of manifest.content.items) counts[item.kind] = (counts[item.kind] ?? 0) + (isItemEnabled(item, state, dflt) ? 1 : 0);
    return counts;
  }

  /** Bulk switch in one config write. Presets never turn a hook on: that only happens through approval. */
  function itemsSet(cwd: string, id: string, input: { changes?: Record<string, boolean> | undefined; preset?: ItemsPreset | undefined; keys?: string[] | undefined; kind?: ContentKind | undefined }): ItemsSetResult {
    const manifest = pluginById(id);
    if (!manifest) throw new Error("Esse plugin não está instalado.");
    const byKey = new Map(manifest.content.items.map((i) => [itemKey(i), i]));
    const changes: Record<string, boolean> = {};
    if (input.changes) {
      for (const [key, enabled] of Object.entries(input.changes)) {
        const item = byKey.get(key as ItemKey);
        if (!item) throw new Error("Esse item não existe neste plugin.");
        if (item.kind === "hook" && enabled) throw new Error("Hooks só ligam com aprovação, um a um.");
        changes[key as ItemKey] = enabled;
      }
    } else if (input.preset) {
      const only = new Set(input.keys ?? []);
      if (input.preset === "only") for (const key of only) if (!byKey.has(key as ItemKey)) throw new Error("Esse item não existe neste plugin.");
      for (const [key, item] of byKey) {
        if (input.kind && item.kind !== input.kind) continue;
        if (input.preset === "all-off") changes[key] = false;
        else if (item.kind === "hook") continue;
        else if (input.preset === "all-on") changes[key] = true;
        else changes[key] = only.has(key);
      }
    } else throw new Error("Informe changes ou preset.");
    const state = pluginStates(cwd, config).find((s) => s.id === id);
    const dflt = defaultEnabledFor(manifest);
    const effective = (key: string): boolean => { const item = byKey.get(key as ItemKey); return !!item && isItemEnabled(item, state, dflt); };
    const keys = Object.keys(changes);
    const changed = keys.filter((key) => changes[key] !== effective(key)).length;
    if (keys.length > 0) setItemsEnabled(cwd, id, changes as Record<ItemKey, boolean>, { store: config });
    const needsHostReapply = keys.some((key) => changes[key] !== effective(key) && (byKey.get(key as ItemKey)?.kind === "mcp" || byKey.get(key as ItemKey)?.kind === "hook"));
    return { counts: enabledCounts(cwd, manifest), changed, needsHostReapply };
  }

  async function propose(cwd: string, input: string, pluginOnly: boolean) {
    const known = pluginOnly ? undefined : await recognizedChange(input);
    if (known) {
      const revision = changeRevision(cwd, known.change);
      if (deps.proposals.size >= 20) deps.proposals.clear();
      deps.proposals.set(revision, { cwd, change: known.change });
      const plan = describeChange(cwd, known.change);
      return { kind: "recipe" as const, revision, change: known.change, plan: { ...plan, steps: [...known.notes, ...plan.steps] } };
    }
    const proposal = await proposeInstall(input);
    return { kind: "plugin" as const, revision: proposal.revision, preview: proposal.preview };
  }

  async function call(method: string, params: unknown): Promise<unknown> {
    const base = cwdOnly.parse(params);
    const cwd = base.cwd;
    switch (method) {
      case "plugins.list": return { cards: cards(cwd) };
      case "plugins.updates": {
        try { return { updates: await checkUpdates() }; } catch { return { updates: [] }; }
      }
      case "plugins.detail": return detail(cwd, idParams.parse(params).id);
      case "plugins.toggle": {
        const { id, enabled } = idParams.extend({ enabled: z.boolean() }).parse(params);
        return toggle(cwd, id, enabled);
      }
      case "plugins.item.toggle": {
        const { id, key, enabled, approve } = idParams.extend({ key: z.string().min(1), enabled: z.boolean(), approve: z.boolean().optional() }).parse(params);
        return itemToggle(cwd, id, key, enabled, approve === true);
      }
      case "plugins.items.set": {
        const parsed = idParams.extend({
          changes: z.record(z.string(), z.boolean()).optional(),
          preset: z.enum(["all-off", "all-on", "only"]).optional(),
          keys: z.array(z.string().min(1)).max(5000).optional(),
          kind: z.enum(["skill", "agent", "command", "mcp", "hook", "rule"]).optional(),
        }).parse(params);
        return itemsSet(cwd, parsed.id, parsed);
      }
      case "plugins.propose": {
        const { input, pluginOnly } = cwdOnly.extend({ input: z.string().trim().min(1).max(2000), pluginOnly: z.boolean().default(false) }).parse(params);
        return propose(cwd, input, pluginOnly);
      }
      case "plugins.apply": {
        const { revision, confirmUnlicensed } = revisionParams.parse(params);
        guardBusy("instalar um plugin");
        const result = applyInstall(revision, { cwd, ...(confirmUnlicensed !== undefined ? { confirmUnlicensed } : {}) });
        return { id: result.id, cards: cards(cwd) };
      }
      case "plugins.update.propose": {
        const { id, target } = idParams.extend({ target: z.string().min(1).optional() }).parse(params);
        const proposal = await proposeUpdate(id, target !== undefined ? { target } : {});
        return { revision: proposal.revision, preview: proposal.preview };
      }
      case "plugins.update.apply": {
        const { revision, confirmUnlicensed } = revisionParams.parse(params);
        guardBusy("atualizar um plugin");
        applyUpdate(revision, confirmUnlicensed !== undefined ? { confirmUnlicensed } : {});
        return { cards: cards(cwd) };
      }
      case "plugins.remove.propose": {
        const proposal = proposeRemove(idParams.parse(params).id, { cwd });
        return { revision: proposal.revision, preview: proposal.preview };
      }
      case "plugins.remove.apply": {
        const { revision } = revisionParams.parse(params);
        guardBusy("remover um plugin");
        applyRemove(revision, { cwd });
        return { cards: cards(cwd) };
      }
      case "plugins.rules.get": return readPluginRules(cwd);
      case "plugins.rules.save": return writePluginRules(cwd, z.object({ text: z.string() }).parse(params).text);
      case "plugins.priority.set": {
        const { id, priority } = idParams.extend({ priority: z.number().int().min(PRIORITY_MIN).max(PRIORITY_MAX) }).parse(params);
        if (!pluginById(id)) throw new Error("Esse plugin não está instalado.");
        setPluginPriority(cwd, id, priority, { store: config });
        return detail(cwd, id);
      }
      case "plugins.hints.set": {
        const { id, hints } = idParams.extend({ hints: z.array(z.string().max(500)).max(50) }).parse(params);
        if (!pluginById(id)) throw new Error("Esse plugin não está instalado.");
        setPluginTaskHints(cwd, id, hints, { store: config });
        return detail(cwd, id);
      }
      default: throw new Error("Ação desconhecida.");
    }
  }

  return { call, handles: (method: string): boolean => (pluginMethods as readonly string[]).includes(method) };
}
