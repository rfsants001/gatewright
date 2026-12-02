// MCP tool `environment_setup` (AUTO-13): two phases like integrate_tool. Phase 1 returns
// the plan and its revision; phase 2 (confirm=<revision>) applies it. The MCP never gets a
// password: privileged and login steps are deferred and returned as commands the person
// runs, and the operation shows up in the desktop's Pendências.

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { capabilityIds, defaultAsyncProbe, detectCapabilities, type AsyncCommandProbe, type CapabilityReport } from "../core/env/capabilities.js";
import { defaultRunner, localTarget, targetPlatform, type StepRunner, type Target } from "../core/env/setup/executor.js";
import { detectManagers, planSetup, type SetupPlan } from "../core/env/setup/plan.js";
import { applySetup, manualCommand, newOperation } from "../core/env/setup/apply.js";
import { SetupOperationStore } from "../core/env/setup/operations.js";
import { recipeById } from "../core/env/setup/recipes.js";

export interface EnvironmentToolDeps {
  target?: Target;
  run?: StepRunner;
  probe?: AsyncCommandProbe;
  detect?: () => Promise<CapabilityReport>;
  store?: SetupOperationStore;
}

export function environmentSetupHandler(deps: EnvironmentToolDeps = {}) {
  const target = deps.target ?? localTarget();
  const probe = deps.probe ?? defaultAsyncProbe;
  const detect = deps.detect ?? (() => detectCapabilities({ probe }));
  const plans = new Map<string, SetupPlan>();

  return async ({ capabilities, confirm }: { capabilities?: string[] | undefined; confirm?: string | undefined }) => {
    if (confirm !== undefined) {
      const plan = plans.get(confirm);
      if (!plan) return { error: "plan expired or unknown revision — request a new plan" };
      plans.delete(confirm);
      const operation = await applySetup(newOperation(plan, "install", new Date().toISOString()), {
        target, probe, detect, run: deps.run ?? defaultRunner, store: deps.store ?? new SetupOperationStore(), interaction: "mcp",
        ask: async () => ({ kind: "defer" }), emit: () => {},
      });
      const forThePerson = operation.items.flatMap((item) => {
        const recipe = recipeById(item.recipeId)!;
        const steps = item.status === "deferred"
          ? recipe.steps.map((step, index) => ({ item: item.label, run: manualCommand(step, target), done: item.steps[index]?.status === "succeeded" })).filter((entry) => !entry.done)
          : [];
        return [...steps.map(({ item: label, run }) => ({ item: label, kind: "privileged", command: run })),
          ...item.actions.filter((action) => action.status === "deferred").map((action) => ({ item: item.label, kind: "login", command: action.command, label: action.label }))];
      });
      return {
        operationId: operation.id, status: operation.status,
        items: operation.items.map((item) => ({ target: item.target, status: item.status, ...(item.reason ? { reason: item.reason } : {}), ...(item.version ? { version: item.version } : {}) })),
        ...(forThePerson.length ? { forThePerson, note: "Ask the person to run these commands themselves, then verify in Gatewright (Pendências or `gate env`)." } : {}),
      };
    }
    const select = capabilities?.map((entry) => (["claude-code", "codex", "gemini", "opencode"].includes(entry) ? `host.${entry}` : entry));
    const unknown = select?.filter((entry) => !(capabilityIds as readonly string[]).includes(entry)) ?? [];
    if (unknown.length) return { error: `unknown capabilities: ${unknown.join(", ")}; known: ${capabilityIds.join(", ")}` };
    const [report, managers] = await Promise.all([detect(), detectManagers(probe, targetPlatform(target))]);
    const plan = planSetup({ target, report, managers, ...(select ? { select: select as typeof capabilityIds[number][] } : {}) });
    if (plans.size >= 20) plans.clear();
    plans.set(plan.revision, plan);
    return { revision: plan.revision, plan, next: "Show this plan to the person. Only after they approve, call environment_setup with { confirm: revision }." };
  };
}

export function registerEnvironmentTool(server: McpServer, deps: EnvironmentToolDeps = {}): void {
  const handle = environmentSetupHandler(deps);
  server.registerTool("environment_setup", {
    description: "Install what this machine is missing for Gatewright (git, Claude Code, Codex, Gemini CLI, OpenCode, python, docker, ollama). Phase 1: optional capabilities → returns the plan + revision (nothing runs). Phase 2: confirm=<revision> after the person approves → applies it. Privileged and login steps are never run here: they come back as commands for the person.",
    inputSchema: { capabilities: z.array(z.string()).optional(), confirm: z.string().optional() },
  }, async (input) => {
    const result = await handle(input);
    return { content: [{ type: "text" as const, text: JSON.stringify(result, null, 2) }], ...("error" in result ? { isError: true } : {}) };
  });
}
