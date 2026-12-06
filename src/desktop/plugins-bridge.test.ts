import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ConfigStore } from "../core/config/config-store.js";
import { FileArtifactStore } from "../core/artifact-store/artifact-store.js";
import { enabledPluginSkills } from "../core/plugins/skills.js";
import { ESSENTIALS_ID } from "../core/plugins/builtin.js";
import type { Change } from "../app/customize.js";
import { createPluginsBridge, type PluginCardView, type PluginDetail } from "./plugins-bridge.js";

const ENV = ["GATEWRIGHT_HOME", "GATEWRIGHT_PROJECTS", "GATEWRIGHT_JEV_CONFIG"] as const;
const prev: Record<string, string | undefined> = {};
let tmp: string;
let cwd: string;
let busy = false;
let proposals: Map<string, { cwd: string; change: Change }>;
let bridge: ReturnType<typeof createPluginsBridge>;

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), "gw-plugins-bridge-"));
  for (const k of ENV) prev[k] = process.env[k];
  process.env.GATEWRIGHT_HOME = join(tmp, "home");
  process.env.GATEWRIGHT_PROJECTS = join(tmp, "projects.json");
  process.env.GATEWRIGHT_JEV_CONFIG = join(tmp, "jev.config.json");
  cwd = join(tmp, "project");
  mkdirSync(cwd, { recursive: true });
  busy = false;
  proposals = new Map();
  bridge = createPluginsBridge({ proposals, busy: () => busy });
});
afterEach(() => {
  for (const k of ENV) { if (prev[k] === undefined) delete process.env[k]; else process.env[k] = prev[k]; }
  rmSync(tmp, { recursive: true, force: true });
});

const call = <T>(method: string, params: Record<string, unknown> = {}) => bridge.call(method, { cwd, ...params }) as Promise<T>;
const put = (root: string, rel: string, text: string) => { const f = join(root, rel); mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, text); };
const skill = (n: string) => `---\nname: ${n}\ndescription: does ${n}\n---\nbody\n`;

function localPlugin(withMcp = false): string {
  const dir = join(tmp, "my-plugin");
  put(dir, "package.json", JSON.stringify({ name: "my-plugin", version: "1.0.0", license: "MIT" }));
  put(dir, "skills/alpha/SKILL.md", skill("alpha"));
  put(dir, "skills/beta/SKILL.md", skill("beta"));
  put(dir, "hooks/hooks.json", JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: "command", command: "echo ${CLAUDE_PLUGIN_ROOT}/stop.sh" }] }] } }));
  if (withMcp) put(dir, ".mcp.json", JSON.stringify({ mcpServers: { demo: { command: "node" } } }));
  return dir;
}

async function install(dir: string) {
  const proposed = await call<{ kind: string; revision: string; preview: { id: string; counts: Record<string, number> } }>("plugins.propose", { input: dir });
  expect(proposed.kind).toBe("plugin");
  const applied = await call<{ id: string; cards: PluginCardView[] }>("plugins.apply", { revision: proposed.revision });
  return { proposed, applied };
}

describe("plugins bridge", () => {
  it("lists essentials and Jev cards on a fresh project", async () => {
    const { cards } = await call<{ cards: PluginCardView[] }>("plugins.list");
    const essentials = cards.find((c) => c.id === ESSENTIALS_ID);
    expect(essentials).toMatchObject({ kind: "plugin", enabled: true, canToggle: true, lockStatus: "builtin" });
    expect(cards.find((c) => c.id === "jev")).toMatchObject({ kind: "jev", enabled: false });
  });

  it("toggling essentials off is reflected in the list and in the skill catalog", async () => {
    expect(enabledPluginSkills(cwd).length).toBeGreaterThan(0);
    const off = await call<{ cards: PluginCardView[]; needsHostReapply: boolean }>("plugins.toggle", { id: ESSENTIALS_ID, enabled: false });
    expect(off.cards.find((c) => c.id === ESSENTIALS_ID)?.enabled).toBe(false);
    expect(off.needsHostReapply).toBe(false);
    expect(enabledPluginSkills(cwd)).toHaveLength(0);
    const again = await call<{ cards: PluginCardView[] }>("plugins.list");
    expect(again.cards.find((c) => c.id === ESSENTIALS_ID)?.enabled).toBe(false);
  });

  it("detail marks builtin as not removable; toggles one skill item", async () => {
    const detail = await call<PluginDetail>("plugins.detail", { id: ESSENTIALS_ID });
    expect(detail.canRemove).toBe(false);
    const item = detail.items.find((i) => i.kind === "skill")!;
    expect(item.enabled).toBe(true);
    const before = detail.items.filter((i) => i.kind === "skill" && i.enabled).length;
    const res = await call<{ item: { key: string; enabled: boolean }; counts: { skill?: number }; needsHostReapply: boolean }>("plugins.item.toggle", { id: ESSENTIALS_ID, key: item.key, enabled: false });
    expect(res.item).toEqual({ key: item.key, enabled: false });
    expect(res.counts.skill).toBe(before - 1);
    expect(res).not.toHaveProperty("detail");
    expect(res.needsHostReapply).toBe(false);
    await expect(call("plugins.detail", { id: "jev" })).rejects.toThrow(/Sem detalhes/);
  });

  it("propose a local folder, apply it, list it, gate hook approval, then remove", async () => {
    const dir = localPlugin(true);
    const { proposed, applied } = await install(dir);
    expect(proposed.preview.counts).toMatchObject({ skill: 2, hook: 1, mcp: 1 });
    const card = applied.cards.find((c) => c.id === applied.id)!;
    expect(card).toMatchObject({ kind: "plugin", enabled: true, lockStatus: "ok", hooksPending: 1 });

    const detail = await call<PluginDetail>("plugins.detail", { id: applied.id });
    expect(detail.canRemove).toBe(true);
    const hook = detail.items.find((i) => i.kind === "hook")!;
    expect(hook.enabled).toBe(false);
    expect(hook.hook).toMatchObject({ event: "Stop", commands: ["echo ${CLAUDE_PLUGIN_ROOT}/stop.sh"] });
    expect(hook.conflicts).toEqual([expect.objectContaining({ kind: "gatewright", event: "Stop", message: "mesmo evento que os gates do Gatewright: Stop" })]);

    // ON without approval changes nothing and returns what the person must see
    const ask = await call<{ needsApproval?: boolean; hook: { event: string; commands: string[] }; conflicts: { kind: string }[] }>("plugins.item.toggle", { id: applied.id, key: hook.key, enabled: true });
    expect(ask).toMatchObject({ needsApproval: true, hook: { event: "Stop" }, conflicts: [{ kind: "gatewright" }] });
    expect((await call<PluginDetail>("plugins.detail", { id: applied.id })).items.find((i) => i.kind === "hook")!.enabled).toBe(false);
    // approve → on, host needs reapply
    const on = await call<{ item: { enabled: boolean }; counts: { hook?: number }; needsHostReapply: boolean }>("plugins.item.toggle", { id: applied.id, key: hook.key, enabled: true, approve: true });
    expect(on.needsHostReapply).toBe(true);
    expect(on.item.enabled).toBe(true);
    expect(on.counts.hook).toBe(1);
    // OFF is always allowed, no approval
    const off = await call<{ item: { enabled: boolean }; counts: { hook?: number }; needsHostReapply: boolean }>("plugins.item.toggle", { id: applied.id, key: hook.key, enabled: false });
    expect(off.item.enabled).toBe(false);
    expect(off.counts.hook).toBe(0);
    expect(off.needsHostReapply).toBe(true);

    const mcp = detail.items.find((i) => i.kind === "mcp")!;
    const mcpOff = await call<{ needsHostReapply: boolean }>("plugins.item.toggle", { id: applied.id, key: mcp.key, enabled: false });
    expect(mcpOff.needsHostReapply).toBe(true);
    const whole = await call<{ needsHostReapply: boolean }>("plugins.toggle", { id: applied.id, enabled: false });
    expect(whole.needsHostReapply).toBe(true);

    const rp = await call<{ revision: string; preview: { id: string } }>("plugins.remove.propose", { id: applied.id });
    expect(rp.preview.id).toBe(applied.id);
    const removed = await call<{ cards: PluginCardView[] }>("plugins.remove.apply", { revision: rp.revision });
    expect(removed.cards.find((c) => c.id === applied.id)).toBeUndefined();
    await expect(call("plugins.remove.propose", { id: ESSENTIALS_ID })).rejects.toThrow(/embutidos/);
  });

  it("a known tool becomes a recipe registered for customize.apply", async () => {
    const res = await call<{ kind: string; revision: string; change: { kind: string; version: string }; plan: { steps: string[] } }>("plugins.propose", { input: "instala o graphify 1.2.3" });
    expect(res.kind).toBe("recipe");
    expect(res.change).toMatchObject({ kind: "graphify", version: "1.2.3" });
    expect(res.plan.steps[0]).toMatch(/Reconhecido/);
    expect(proposals.get(res.revision)).toMatchObject({ cwd, change: { kind: "graphify" } });
  });

  it("install, update and remove are refused while a task runs", async () => {
    const dir = localPlugin();
    const proposed = await call<{ revision: string }>("plugins.propose", { input: dir });
    busy = true;
    await expect(call("plugins.apply", { revision: proposed.revision })).rejects.toThrow(/Encerre a tarefa/);
    await expect(call("plugins.update.apply", { revision: "x" })).rejects.toThrow(/Encerre a tarefa/);
    await expect(call("plugins.remove.apply", { revision: "x" })).rejects.toThrow(/Encerre a tarefa/);
    busy = false;
    await expect(call("plugins.apply", { revision: proposed.revision })).resolves.toMatchObject({ id: "my-plugin" });
  });

  it("an mcp card toggle needs host reapply; Jev toggles like jev.save", async () => {
    new ConfigStore(new FileArtifactStore()).write("project", { modules: [{ id: "demo-mcp", kind: "mcp", provider: "external", enabled: true }] }, cwd);
    const off = await call<{ cards: PluginCardView[]; needsHostReapply: boolean }>("plugins.toggle", { id: "demo-mcp", enabled: false });
    expect(off.needsHostReapply).toBe(true);
    expect(off.cards.find((c) => c.id === "demo-mcp")?.enabled).toBe(false);

    const jev = await call<{ cards: PluginCardView[]; needsHostReapply: boolean }>("plugins.toggle", { id: "jev", enabled: true });
    expect(jev.cards.find((c) => c.id === "jev")?.enabled).toBe(true);
    expect(jev.needsHostReapply).toBe(false);
  });

  it("updates never throws and is empty with nothing installed", async () => {
    await expect(call("plugins.updates")).resolves.toEqual({ updates: [] });
  });

  it("reads and saves the project rules, with the cap", async () => {
    expect(await call<{ text: string; maxChars: number }>("plugins.rules.get")).toEqual({ text: "", maxChars: 4000 });
    await call("plugins.rules.save", { text: "vídeo → HyperFrames" });
    expect((await call<{ text: string }>("plugins.rules.get")).text).toBe("vídeo → HyperFrames");
    await expect(call("plugins.rules.save", { text: "x".repeat(4001) })).rejects.toThrow(/passam do limite/);
  });

  it("sets priority and hints and returns them in the detail", async () => {
    const detail = await call<PluginDetail>("plugins.detail", { id: ESSENTIALS_ID });
    expect(detail).toMatchObject({ priority: 0, hints: [] });
    const withPriority = await call<PluginDetail>("plugins.priority.set", { id: ESSENTIALS_ID, priority: 10 });
    expect(withPriority.priority).toBe(10);
    const withHints = await call<PluginDetail>("plugins.hints.set", { id: ESSENTIALS_ID, hints: [" vídeo ", "vídeo", "revisão"] });
    expect(withHints).toMatchObject({ priority: 10, hints: ["vídeo", "revisão"] });
    await expect(call("plugins.priority.set", { id: ESSENTIALS_ID, priority: 500 })).rejects.toThrow();
    await expect(call("plugins.hints.set", { id: ESSENTIALS_ID, hints: ["x".repeat(61)] })).rejects.toThrow(/60 caracteres/);
    await expect(call("plugins.priority.set", { id: "nao-existe", priority: 1 })).rejects.toThrow(/não está instalado/);
    expect(bridge.handles("plugins.hints.set")).toBe(true);
  });

  it("bulk presets: one write, 318 skills, hooks never turned on, light response", async () => {
    const dir = join(tmp, "big-plugin");
    put(dir, "package.json", JSON.stringify({ name: "big-plugin", version: "1.0.0", license: "MIT" }));
    for (let n = 0; n < 318; n++) put(dir, `skills/s${n}/SKILL.md`, skill(`s${n}`));
    put(dir, "hooks/hooks.json", JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: "command", command: "echo x" }] }] } }));
    put(dir, ".mcp.json", JSON.stringify({ mcpServers: { demo: { command: "node" } } }));
    const { applied } = await install(dir);
    const id = applied.id;
    const detail = await call<PluginDetail>("plugins.detail", { id });
    const skills = detail.items.filter((i) => i.kind === "skill");
    expect(skills).toHaveLength(318);

    const t0 = performance.now();
    const off = await call<{ counts: { skill?: number; mcp?: number; hook?: number }; changed: number; needsHostReapply: boolean }>("plugins.items.set", { id, preset: "all-off", kind: "skill" });
    const ms = performance.now() - t0;
    console.log(`[timing] plugins.items.set all-off on 318 skills: ${ms.toFixed(0)} ms`);
    expect(off.counts.skill).toBe(0);
    expect(off.counts.mcp).toBe(1);
    expect(off.changed).toBe(318);
    expect(off.needsHostReapply).toBe(false);
    expect(off).not.toHaveProperty("detail");

    const keep = skills.slice(0, 10).map((i) => i.key);
    const only = await call<{ counts: { skill?: number }; changed: number }>("plugins.items.set", { id, preset: "only", kind: "skill", keys: keep });
    expect(only.counts.skill).toBe(10);
    expect(only.changed).toBe(10);
    const after = await call<PluginDetail>("plugins.detail", { id });
    expect(after.items.filter((i) => i.kind === "skill" && i.enabled).map((i) => i.key).sort()).toEqual([...keep].sort());

    // presets never switch a hook on; "all-on" and "only" leave it alone
    const on = await call<{ counts: { skill?: number; hook?: number } }>("plugins.items.set", { id, preset: "all-on" });
    expect(on.counts.skill).toBe(318);
    expect(on.counts.hook).toBe(0);
    const hook = detail.items.find((i) => i.kind === "hook")!;
    await expect(call("plugins.items.set", { id, changes: { [hook.key]: true } })).rejects.toThrow(/aprovação/);
    // all-off does turn the mcp off and asks for a host reapply
    const none = await call<{ counts: { mcp?: number }; needsHostReapply: boolean }>("plugins.items.set", { id, preset: "all-off" });
    expect(none.counts.mcp).toBe(0);
    expect(none.needsHostReapply).toBe(true);
    await expect(call("plugins.items.set", { id })).rejects.toThrow(/changes ou preset/);
    await expect(call("plugins.items.set", { id, changes: { "skill:nope": true } })).rejects.toThrow(/não existe/);
    expect(bridge.handles("plugins.items.set")).toBe(true);
  });
});
