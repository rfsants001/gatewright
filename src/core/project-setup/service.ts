import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import { ConfigStore } from "../config/config-store.js";
import { FileArtifactStore } from "../artifact-store/artifact-store.js";
import { acquireInstallationLock } from "../integrations/install-lock.js";
import { managedMcpServers, registerManagedMcp } from "../integrations/managed-mcp.js";
import { applyInstall, cancelInstall, proposeInstall } from "../plugins/install.js";
import { codexReadiness } from "../../app/codex.js";
import { ESSENTIALS_ID } from "../plugins/builtin.js";
import { installedPlugins, pluginById, defaultEnabledFor } from "../plugins/registry.js";
import { enabledItems, isPluginEnabled, pluginStates, setPluginEnabled } from "../plugins/state.js";
import { applyTerminal, planRevision, planTerminal, terminalConfigStatus, terminalHosts } from "../../app/terminal.js";
import { testManagedMcp } from "../../app/integration-diagnostics.js";
import { orderedSteps, setupAction, setupInput, setupPlan, setupStep } from "./contracts.js";
import type { SetupAction, SetupPlan, SetupStep } from "./contracts.js";
import { setupArtifact } from "./store.js";

const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const config = new ConfigStore(new FileArtifactStore());

export interface SetupDependencies {
  detect?: () => Promise<{ hosts: string[] }>;
  suggest?: (goal: string, inventory: SetupInventory) => Promise<unknown>;
  verifyMcp?: typeof testManagedMcp;
}
export interface SetupInventory {
  plugins: { id: string; label: string; enabled: boolean }[];
  hosts: string[];
  gitProject: boolean;
}

export function projectSetup(cwd: string, environment: string, deps: SetupDependencies = {}) {
  const artifact = setupArtifact(cwd, "plan");
  function status(): SetupPlan | null {
    const data = artifact.read();
    if (data === null) return null;
    const plan = setupPlan.parse(data);
    if (plan.project !== cwd || plan.environment !== environment)
      throw new Error("O plano pertence a outro projeto ou ambiente.");
    return plan;
  }

  async function inspect(): Promise<SetupInventory> {
    const states = pluginStates(cwd);
    const detected = await deps.detect?.();
    return {
      plugins: installedPlugins().map((p) => ({
        id: p.id, label: p.label, enabled: isPluginEnabled(states.find((s) => s.id === p.id), defaultEnabledFor(p)),
      })),
      hosts: (detected?.hosts ?? []).filter((host) => terminalHosts.some((entry) => entry === host)),
      gitProject: existsSync(join(cwd, ".git")),
    };
  }

  function observation(action: SetupAction, prepared?: SetupStep["plugin"]) {
    if (action.kind === "install-plugin") {
      if (!prepared) throw new Error("O plano não tem origem de plugin fixada.");
      const installed = pluginById(prepared.id);
      if (installed && (installed.source.kind !== "git" || installed.source.location !== prepared.url || installed.source.ref !== prepared.commit))
        throw new Error("Já existe outra versão ou origem desse plugin. Use a atualização de plugins.");
      const state = pluginStates(cwd).find((entry) => entry.id === prepared.id);
      return { before: hash([installed?.source, state]), satisfied: !!installed && isPluginEnabled(state, defaultEnabledFor(installed)),
        description: "Instalar plugin " + prepared.id, effects: [prepared.url + " @ " + prepared.commit] };
    }
    if (action.kind === "plugin") {
      const plugin = pluginById(action.id);
      if (!plugin) throw new Error("Plugin não instalado. Use a revisão de instalação antes de incluí-lo no plano.");
      const state = pluginStates(cwd).find((entry) => entry.id === action.id);
      const enabled = enabledItems(plugin, { ...state, id: plugin.id, enabled: true }, defaultEnabledFor(plugin));
      return {
        before: hash([plugin.source, plugin.version, plugin.content, state]),
        satisfied: isPluginEnabled(state, defaultEnabledFor(plugin)),
        description: "Ativar " + plugin.label + " no projeto",
        effects: [
          plugin.source.location + (plugin.source.ref ? " @ " + plugin.source.ref : plugin.version ? " @ " + plugin.version : ""),
          ...enabled.filter((item) => item.kind === "hook" || item.kind === "mcp").map((item) => item.kind + " · " + item.id),
        ],
      };
    }
    if (action.kind === "mcp") {
      const entry = managedMcpServers(cwd, false)[action.name];
      const satisfied = entry?.type === "http" && entry.url === action.url && managedMcpServers(cwd)[action.name] !== undefined;
      if (entry && !satisfied) throw new Error("Já existe um MCP com esse nome e configuração diferente ou desativada.");
      return { before: hash(entry ?? null), satisfied, description: "Registrar MCP " + action.name, effects: [action.url] };
    }
    const writes = planTerminal(cwd, action.host);
    if (writes.some((item) => item.blocked)) throw new Error("Há conflito com a configuração do host. Revise a conexão existente.");
    return {
      before: planRevision(writes), satisfied: terminalConfigStatus(cwd, action.host) === "configured",
      description: "Configurar " + action.host, effects: writes.map((item) => item.path + " — " + item.summary),
    };
  }

  function key(action: SetupAction): string {
    return action.kind + ":" + (action.kind === "host" ? action.host : action.kind === "plugin" ? action.id : action.kind === "install-plugin" ? action.url : action.name);
  }
  function revision(plan: SetupPlan) {
    return hash([plan.id, plan.project, plan.environment, plan.goal, plan.steps.map(({ id, action, dependsOn, before, effects, plugin }) =>
      ({ id, action, dependsOn, before, effects, plugin }))]);
  }
  async function plan(input: unknown, useModel = false) {
    const { goal, actions: explicit } = setupInput.parse(input);
    const inventory = await inspect();
    let actions = explicit;
    if (!actions && useModel && deps.suggest) actions = z.array(setupAction).max(8).parse(await deps.suggest(goal, inventory));
    if (!actions) {
      const known = /\b(?:gatewright-essentials|essentials)\b/i.test(goal);
      const host = inventory.hosts.find((id) => goal.toLowerCase().includes(id));
      actions = [...(known ? [{ kind: "plugin" as const, id: ESSENTIALS_ID }] : []), ...(host ? [{ kind: "host" as const, host: z.enum(terminalHosts).parse(host) }] : [])];
    }
    if (!actions.length) return { questions: [{ field: "actions" as const, message: "Escolha um plugin instalado, uma conexão de terminal ou um endereço MCP." }], inventory };
    const release = acquireInstallationLock(cwd, "project-setup-plan");
    try {
      const steps: SetupStep[] = [];
      for (const action of actions) {
        if (action.kind === "host" && !inventory.hosts.includes(action.host)) throw new Error("Host indisponível neste ambiente.");
        // A planner can only refer to explicitly supplied MCP endpoints.
        if ((action.kind === "mcp" || action.kind === "install-plugin") && !explicit && !goal.includes(action.url))
          throw new Error("Informe o endereço exato do MCP antes de propor a integração.");
        if (action.kind === "install-plugin") {
          const staged = await proposeInstall(action.url);
          try {
            const { preview } = staged;
            if (!preview.license || preview.source.kind !== "git" || !preview.source.ref)
              throw new Error("Use a revisão avulsa para plugins sem licença ou de marketplace.");
            const plugin = setupStep.shape.plugin.unwrap().parse({ id: preview.id, url: preview.source.location, commit: preview.source.ref, preview: hash(preview) });
            const { satisfied: _satisfied, ...details } = observation(action, plugin);
            steps.push({ id: "plugin:" + plugin.id, action, plugin, dependsOn: [], ...details,
              effects: [...details.effects, "Licença: " + preview.license, ...preview.warnings,
                preview.hooksNeedApproval + " hooks aguardam aprovação individual"], state: "pending" });
          } finally { cancelInstall(staged.revision); }
        } else {
          const { satisfied: _satisfied, ...details } = observation(action);
          steps.push({ id: key(action), action, dependsOn: [], ...details, state: "pending" });
        }
      }
      for (const step of steps) if (step.action.kind === "host")
        step.dependsOn = steps.filter((other) => other.action.kind !== "host").map((other) => other.id);
      const draft: SetupPlan = { schemaVersion: 1, id: randomUUID(), goal, project: cwd, environment, revision: "", steps: orderedSteps(steps), cancelled: false };
      draft.revision = revision(draft);
      const previous = status();
      if (previous?.approval && !previous.cancelled && previous.steps.some((step) => ["pending", "running", "applied", "needs-review", "failed"].includes(step.state)))
        throw new Error("Conclua ou cancele o plano aprovado antes de gerar outro.");
      if (previous && !setupArtifact(cwd, "history-" + previous.id).read())
        setupArtifact(cwd, "history-" + previous.id).write(previous);
      artifact.write(setupPlan.parse(draft));
      return { plan: draft, inventory };
    } finally { release(); }
  }

  function requirePlan(id: string): SetupPlan {
    const current = status();
    if (!current || current.id !== id) throw new Error("Plano expirado ou substituído.");
    return current;
  }

  async function verify(step: SetupStep): Promise<{ state: "verified" | "unverified"; evidence: string; manual?: NonNullable<SetupStep["manual"]> }> {
    const { action } = step;
    if (action.kind === "mcp") {
      try {
        const result = await (deps.verifyMcp ?? testManagedMcp)(cwd, action.name);
        if ("errorCode" in result) return { state: "unverified", evidence: "MCP registrado. A conexão respondeu: " + result.errorCode };
        return { state: "verified", evidence: "Conexão respondida pelo MCP." };
      } catch {
        return { state: "unverified", evidence: "MCP registrado. Não foi possível verificar a comunicação." };
      }
    }
    if (!observation(action, step.plugin).satisfied) throw new Error("O estado esperado não foi observado.");
    if (action.kind === "host") {
      if (action.host === "codex") {
        const readiness = await codexReadiness(cwd);
        if (readiness.ready) return { state: "verified", evidence: readiness.message };
        return { state: "unverified", evidence: readiness.message, manual: step.manual ?? { kind: "verify-in-host" } };
      }
      return { state: "unverified", evidence: "Configuração encontrada. Confirme login e uso no host. O registro manual fica no histórico.", manual: step.manual ?? { kind: "verify-in-host" } };
    }
    return { state: "verified", evidence: "Plugin ativo na configuração do projeto." };
  }

  function lockPlan(id: string): () => void {
    const current = requirePlan(id);
    const mutex = join(cwd, ".gatewright", "integration-apply.lock");
    const ownerPath = join(mutex, "owner.json");
    if (current.approval && existsSync(ownerPath)) {
      const owner = z.object({ pid: z.number().int().positive(), operationId: z.string(), token: z.string() })
        .parse(JSON.parse(readFileSync(ownerPath, "utf8")));
      if (owner.operationId === id) {
        let dead = false;
        try { process.kill(owner.pid, 0); }
        catch (error) { dead = (error as NodeJS.ErrnoException).code === "ESRCH"; }
        if (dead) {
          mkdirSync(join(mutex, "recovering"));
          const latest = JSON.parse(readFileSync(ownerPath, "utf8")) as { token?: string };
          if (latest.token !== owner.token) throw new Error("A operação mudou na recuperação.");
          rmSync(mutex, { recursive: true });
        }
      }
    }
    return acquireInstallationLock(cwd, id);
  }

  async function run(id: string, approvedRevision?: string): Promise<SetupPlan> {
    const release = lockPlan(id);
    try {
      const current = requirePlan(id);
      if (current.cancelled) throw new Error("O plano foi cancelado.");
      if (approvedRevision !== undefined) {
        if (approvedRevision !== current.revision || revision(current) !== current.revision)
          throw new Error("A revisão mudou. Confira o plano novamente.");
        current.approval = { revision: approvedRevision, source: "desktop", at: new Date().toISOString() };
        artifact.write(current);
      }
      if (!current.approval || current.approval.revision !== current.revision || revision(current) !== current.revision)
        throw new Error("Revise e aprove este plano no desktop.");
      for (const step of current.steps) {
        if (step.state === "verified" || step.state === "unverified") continue;
        try {
          const actual = observation(step.action, step.plugin);
          if (actual.before !== step.before && !actual.satisfied) {
            step.state = "needs-review";
            step.evidence = "O destino mudou. Confira os efeitos atualizados antes de aprovar novamente.";
            artifact.write(current);
            return current;
          }
          if (!actual.satisfied) {
            if (step.state === "running" || step.state === "applied") {
              step.state = "needs-review";
              step.evidence = "O efeito da tentativa anterior não foi confirmado. Revise antes de repetir.";
              artifact.write(current);
              return current;
            }
            step.state = "running";
            artifact.write(current);
            const a = step.action;
            if (a.kind === "plugin") setPluginEnabled(cwd, a.id, true, { store: config });
            else if (a.kind === "install-plugin") {
              const plugin = step.plugin!;
              const staged = await proposeInstall(plugin.url + "#" + plugin.commit);
              try {
                if (hash(staged.preview) !== plugin.preview) throw new Error("A inspeção do plugin mudou. Revise a instalação avulsa.");
                applyInstall(staged.revision, { cwd });
              } finally { cancelInstall(staged.revision); }
            }
            else if (a.kind === "mcp") registerManagedMcp(cwd, a.name, { type: "http", url: a.url });
            else applyTerminal(cwd, a.host, step.before);
          }
          step.state = "applied";
          artifact.write(current);
          const verification = await verify(step);
          Object.assign(step, verification);
          if (verification.state === "verified") delete step.manual;
          artifact.write(current);
        } catch (error) {
          const effectUnknown = step.state === "running" || step.state === "applied";
          step.state = effectUnknown ? "needs-review" : "failed";
          step.evidence = error instanceof Error ? error.message : "Falha na configuração.";
          artifact.write(current);
          return current;
        }
      }
      return current;
    } finally { release(); }
  }

  function refresh(id: string): SetupPlan {
    const release = lockPlan(id);
    try {
      const current = requirePlan(id);
      if (current.cancelled) throw new Error("O plano foi cancelado.");
      for (const step of current.steps) {
        if (step.state !== "needs-review" && step.state !== "failed") continue;
        const { satisfied: _satisfied, ...details } = observation(step.action, step.plugin);
        Object.assign(step, details, { state: "pending", ...(step.plugin ? { effects: step.effects } : {}) });
        delete step.evidence;
      }
      delete current.approval;
      current.revision = revision(current);
      artifact.write(current);
      return current;
    } finally { release(); }
  }

  function cancel(id: string): SetupPlan {
    const release = lockPlan(id);
    try {
      const current = requirePlan(id);
      current.cancelled = true;
      for (const step of current.steps) if (step.state === "pending") step.state = "cancelled";
      artifact.write(current);
      return current;
    } finally { release(); }
  }
  async function recheck(id: string): Promise<SetupPlan> {
    const release = lockPlan(id);
    try {
      const current = requirePlan(id);
      for (const step of current.steps) if (step.state === "unverified") {
        try {
          const verification = await verify(step);
          Object.assign(step, verification);
          if (verification.state === "verified") delete step.manual;
        }
        catch { step.evidence = "Ainda não foi possível verificar. Confira o serviço ou o login no host."; }
        artifact.write(current);
      }
      return current;
    } finally { release(); }
  }

  function answer(id: string, stepId: string): SetupPlan {
    const release = lockPlan(id);
    try {
      const current = requirePlan(id);
      const step = current.steps.find((entry) => entry.id === stepId);
      if (current.cancelled || !current.approval || current.approval.revision !== current.revision ||
        revision(current) !== current.revision || step?.state !== "unverified" || !step.manual)
        throw new Error("Esta ação manual não está disponível.");
      if (!step.manual.acknowledgedAt) {
        step.manual.acknowledgedAt = new Date().toISOString();
        artifact.write(current);
      }
      return current;
    } finally { release(); }
  }
  return { inspect, status, plan, run, refresh, cancel, recheck, answer };
}

import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";