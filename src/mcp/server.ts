import { captureInput, memoryCapture } from "../core/memory/capture.js";
import { setupAction } from "../core/project-setup/contracts.js";
// MCP server — exposes the gate catalog and gate checks as read-only MCP tools,
// and (R1) the gate's skills as MCP prompts + gate://usage + gate://config resources.
// R2 adds integrate_tool (two-phase propose/confirm) and set_module_enabled.

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { join } from "node:path";
import { z } from "zod";
import type { GateContext, GateDecision } from "../core/gate/types.js";
import type { GateRegistry } from "../core/gate/registry.js";
import { defaultRegistry } from "../host/run-hook.js";
import { FileArtifactStore } from "../core/artifact-store/artifact-store.js";
import { ConfigStore } from "../core/config/config-store.js";
import { JevConfigStore } from "../core/jev/config-store.js";
import { ModuleRegistry } from "../core/integrations/modules.js";
import { integrationSpec } from "../core/integrations/spec.js";
import { proposeIntegration, applyIntegration } from "../core/integrations/configure.js";
import type { CompleteFn, ProposeSuccess } from "../core/integrations/configure.js";
import { providers } from "../app/providers.js";
import { complete as defaultComplete } from "../app/providers.js";
import { loadGateSkills } from "../core/skills/gate-catalog.js";
import { composeAgent, projectAgents } from "../core/skills/agents.js";
import { VERSION } from "../core/version.js";
import { enabledPluginSkills } from "../core/plugins/skills.js";
import { registerSkillPrompts, registerPluginsPrompt } from "./prompts.js";
import { registerUsageResource, registerConfigResource, registerPluginsResource, pluginsSnapshot } from "./resources.js";
import { MemoryStore, memoryInput, memoryRef } from "../core/memory/store.js";
import { inspectOperation, recoverOperation } from "../core/integrations/recovery.js";
import { listOperations } from "../core/integrations/operations.js";
import { registerEnvironmentTool } from "./environment-tool.js";

const contextShape = {
  event: z.string(),
  cwd: z.string(),
  toolName: z.string().optional(),
  toolInput: z.record(z.string(), z.unknown()).optional(),
  toolResponse: z.unknown().optional(),
  sessionKey: z.string().optional(),
  lastMessage: z.string().optional(),
};

function text(payload: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(payload) }] };
}

// In-memory proposal cache (per server instance); cleared when size ≥ 20.
type CachedProposal = Pick<ProposeSuccess, "change" | "revision">;

export function createMcpServer(
  registry: GateRegistry = defaultRegistry(),
  jevConfig: JevConfigStore = new JevConfigStore(new FileArtifactStore()),
  cwd: string = process.cwd(),
  complete: CompleteFn = defaultComplete,
): McpServer {
  const server = new McpServer({ name: "gatewright", version: VERSION });

  server.registerTool("integration_operation", {
    description: "List/inspect installation operations or reconcile existing resources without reinstalling. Cleanup removes only resources proven to belong to the operation. Obtain human approval of the inspected revision before cleanup.",
    inputSchema: { action: z.enum(["list", "inspect", "reconcile", "cleanup"]).default("list"), operationId: z.string().optional(), revision: z.string().optional() },
  }, async ({ action, operationId, revision }) => {
    if (action === "list") return text(listOperations(cwd));
    if (!operationId) throw new Error("Informe a operação.");
    if (action === "inspect") { const { config: _config, ...inspection } = await inspectOperation(cwd, operationId); return text(inspection); }
    if (!revision) throw new Error("Confira a operação e informe a revisão antes de decidir.");
    return text(await recoverOperation(cwd, operationId, action, revision));
  });

  server.registerTool("project_setup_preview", {
    description: "Preview a portable setup proposal under the metadata-only scope. The desktop must resolve and approve the actual changes in the target project.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: z.strictObject({
      scope: z.literal("setup-metadata").default("setup-metadata"),
      actions: z.array(setupAction).max(8).optional(),
    }),
  }, ({ scope, actions }) => text({
    scope,
    authorization: "desktop-review-required",
    supported: setupAction.options.map((option) => option.shape.kind.value),
    requested: actions?.map(({ kind }) => kind) ?? [],
    next: "Review and approve the actual plan in the Gatewright desktop app.",
  }));

  server.registerTool("memory_capture", {
    description: "Offer a concise, durable project decision, preference, or learning with a short source reference. Omit credentials and sensitive details. The local project setting decides whether it is queued, saved, or disabled.",
    inputSchema: captureInput,
  }, (input) => text(memoryCapture(cwd).offer(input)));
  server.registerTool("memory_list", {
    description: "List local project memories. User memories require explicit includeUser; run scope requires runId. Nothing is automatically included in a task.",
    inputSchema: { includeUser: z.boolean().optional(), runId: z.string().optional(), query: z.string().optional() },
  }, (opts) => text(new MemoryStore(cwd).list({ ...opts, excludeCaptured: true })));
  server.registerTool("memory_upsert", {
    description: "Save an explicitly reviewed memory. Supply version=0 to create, current version to edit; AI suggestions remain marked ai-suggested. Never save secrets.",
    inputSchema: { record: memoryInput },
  }, ({ record }) => text(new MemoryStore(cwd).upsert(record, undefined, true)));
  server.registerTool("memory_delete", {
    description: "Delete a memory by current version; its historical snapshot remains in past runs.", inputSchema: { ref: memoryRef },
  }, ({ ref }) => { new MemoryStore(cwd).delete(ref, true); return text({ deleted: true }); });
  server.registerTool("memory_resolve", {
    description: "Resolve explicitly selected versions into immutable task context (20KB combined agent and memory limit).", inputSchema: {
      refs: z.array(memoryRef).max(32), agentId: z.string().optional(), runId: z.string().optional(),
    },
  }, ({ refs, agentId, runId }) => {
    const agent = agentId ? projectAgents(cwd).find((item) => item.id === agentId) : undefined;
    if (agentId && !agent) throw new Error("Agente indisponível neste projeto.");
    return text(new MemoryStore(cwd).resolve(refs, { excludeCaptured: true, ...(agentId ? { agentId } : {}), ...(runId ? { runId } : {}), ...(agent ? { basePrompt: composeAgent(cwd, agent) } : {}) }));
  });

  server.registerTool(
    "list_gates",
    { description: "List the registered gates (name, description, lifecycle events).", inputSchema: {} },
    () => text(registry.list().map((g) => ({ name: g.name, description: g.description, events: g.events }))),
  );

  server.registerTool(
    "check_gate",
    { description: "Run one named gate against a context and return its decision.", inputSchema: { name: z.string(), context: z.object(contextShape) } },
    ({ name, context }) => {
      const gate = registry.list().find((g) => g.name === name);
      if (!gate) return { ...text({ error: `unknown gate '${name}'` }), isError: true };
      const ctx = context as GateContext;
      const decision: GateDecision = gate.appliesTo(ctx) ? gate.check(ctx) : { kind: "allow" };
      return text(decision);
    },
  );

  server.registerTool(
    "configure_jev",
    {
      description: "Configure the local Jev decision engine (endpoint, model, budget, enabled). The server owns config; nothing is installed.",
      inputSchema: {
        enabled: z.boolean().optional(),
        endpoint: z.string().optional(),
        model: z.string().optional(),
        budget: z.record(z.string(), z.number()).optional(),
      },
    },
    (patch) => text(jevConfig.write(patch)),
  );

  server.registerTool(
    "get_jev_config",
    { description: "Read the current Jev configuration (merged over defaults).", inputSchema: {} },
    () => text(jevConfig.read()),
  );

  // R2: integrate_tool — two-phase propose/confirm (fail-safe: human must confirm before apply).
  const proposals = new Map<string, CachedProposal>();

  server.registerTool(
    "integrate_tool",
    {
      description: "Propose or confirm an AI-driven integration change. Phase 1: supply spec + providerId → returns revision + plan. Phase 2: supply confirm=<revision> → applies the cached proposal.",
      inputSchema: {
        providerId: z.string().optional(),
        spec: integrationSpec.optional(),
        model: z.string().optional(),
        reference: z.string().optional(),
        confirm: z.string().optional(),
      },
    },
    async ({ providerId, spec, model, reference, confirm }) => {
      // Phase 2: apply a previously proposed change.
      if (confirm !== undefined) {
        const cached = proposals.get(confirm);
        if (!cached) return { ...text({ error: "proposal expired or unknown revision" }), isError: true };
        try {
          const applied = await applyIntegration({ cwd, change: cached.change, revision: cached.revision });
          proposals.delete(confirm);
          return text({ applied: true, revision: confirm, ...applied });
        } catch (error) {
          proposals.delete(confirm);
          return { ...text({ error: error instanceof Error ? error.message : String(error) }), isError: true };
        }
      }

      // Phase 1: build a proposal.
      if (!providerId || !spec) {
        return { ...text({ error: "supply either { providerId, spec } to propose or { confirm } to apply" }), isError: true };
      }
      const allProviders = providers(cwd);
      const provider = allProviders.find((p) => p.id === providerId);
      if (!provider) return { ...text({ error: `unknown provider '${providerId}'` }), isError: true };

      const proposeOpts: Parameters<typeof proposeIntegration>[0] = {
        cwd,
        spec,
        provider,
        complete,
        ...(model !== undefined ? { model } : {}),
        ...(reference !== undefined ? { reference } : {}),
      };
      const result = await proposeIntegration(proposeOpts);

      if ("message" in result) return text({ message: result.message });

      if (proposals.size >= 20) proposals.clear();
      proposals.set(result.revision, { change: result.change, revision: result.revision });
      return text({ revision: result.revision, change: result.change, plan: result.plan });
    },
  );

  // R2: set_module_enabled — toggle a pluggable module; jev upsert when absent.
  server.registerTool(
    "set_module_enabled",
    {
      description: "Enable or disable a pluggable module by id. Use id='jev' to disable the built-in Jev advisor without prior configuration.",
      inputSchema: { id: z.string().min(1), enabled: z.boolean() },
    },
    ({ id, enabled }) => {
      const moduleRegistry = new ModuleRegistry(new ConfigStore(new FileArtifactStore()), "project");
      const existing = moduleRegistry.get(id, cwd);
      if (existing) {
        moduleRegistry.setEnabled(id, enabled, cwd);
        return text({ ...existing, enabled });
      }
      if (id === "jev") {
        const module = { id: "jev", kind: "jev" as const, provider: "internal" as const, enabled };
        moduleRegistry.upsert(module, cwd);
        return text(module);
      }
      return { ...text({ error: `unknown module '${id}'` }), isError: true };
    },
  );

  // AUTO-13: environment_setup — plan, then confirm; privilege and login go back to the person.
  registerEnvironmentTool(server);

  // R1: Skills as MCP prompts (gate.<name>) — zero-argument, body = skill markdown.
  // Only skills switched ON for the project (plugins) plus the project's own.
  registerSkillPrompts(server, { list: () => enabledPluginSkills(cwd) }, loadGateSkills(join(cwd, ".gatewright", "skills")));

  // F4: orchestration brief for external hosts — prompt gate.plugins, resource gate://plugins, tool plugins_list.
  registerPluginsPrompt(server, cwd);
  registerPluginsResource(server, cwd);
  server.registerTool(
    "plugins_list",
    { description: "List the plugins switched on for this project with their enabled items and the brief revision (read-only).", inputSchema: {} },
    () => { const { brief: _brief, ...snapshot } = pluginsSnapshot(cwd); return text(snapshot); },
  );

  for (const agent of projectAgents(cwd)) {
    server.registerPrompt(`gate.agent.${agent.id}`, { description: agent.name }, () => ({
      messages: [{ role: "user", content: { type: "text", text: composeAgent(cwd, agent) } }],
    }));
  }

  // R1: gate://usage and gate://config resources (read-only, secrets redacted).
  registerUsageResource(server, cwd);
  registerConfigResource(server, cwd);

  return server;
}

export async function serveStdio(registry?: GateRegistry, jevConfig?: JevConfigStore, cwd?: string, complete?: CompleteFn): Promise<McpServer> {
  const server = createMcpServer(registry, jevConfig, cwd, complete);
  await server.connect(new StdioServerTransport());
  return server;
}
