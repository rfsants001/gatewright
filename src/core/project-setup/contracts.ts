import { z } from "zod";
import { httpsEndpoint, integrationName, mcpEndpoint } from "../integrations/managed-mcp.js";
import { terminalHosts } from "../../app/terminal.js";

export const setupAction = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("plugin"), id: integrationName }).strict(),
  z.object({ kind: z.literal("install-plugin"), url: httpsEndpoint }).strict(),
  z.object({ kind: z.literal("mcp"), name: integrationName, url: mcpEndpoint }).strict(),
  z.object({ kind: z.literal("host"), host: z.enum(terminalHosts) }).strict(),
]);
export type SetupAction = z.infer<typeof setupAction>;

export const setupInput = z.object({
  goal: z.string().trim().min(1).max(1500),
  actions: z.array(setupAction).max(8).optional(),
});
export const setupQuestion = z.object({
  field: z.enum(["actions", "endpoint", "host"]),
  message: z.string(),
});
export const stepState = z.enum(["pending", "running", "applied", "verified", "unverified", "needs-review", "failed", "cancelled"]);
export const setupStep = z.object({
  id: z.string(),
  action: setupAction,
  dependsOn: z.array(z.string()),
  description: z.string(),
  before: z.string(),
  state: stepState,
  effects: z.array(z.string()).max(1000).optional(),
  plugin: z.object({ id: integrationName, url: httpsEndpoint, commit: z.string().regex(/^[a-f0-9]{40}$/), preview: z.string() }).optional(),
  evidence: z.string().optional(),
  manual: z.object({
    kind: z.literal("verify-in-host"),
    acknowledgedAt: z.string().optional(),
  }).optional(),
});
export type SetupStep = z.infer<typeof setupStep>;

export const setupPlan = z.object({
  schemaVersion: z.literal(1),
  id: z.uuid(),
  project: z.string(),
  environment: z.string(),
  goal: setupInput.shape.goal,
  revision: z.string(),
  approval: z.object({ revision: z.string(), source: z.literal("desktop"), at: z.string() }).optional(),
  steps: z.array(setupStep).min(1).max(8),
  cancelled: z.boolean().default(false),
});
export type SetupPlan = z.infer<typeof setupPlan>;

export function orderedSteps(steps: SetupStep[]): SetupStep[] {
  const ids = new Set(steps.map((step) => step.id));
  if (ids.size !== steps.length) throw new Error("Etapas duplicadas no plano.");
  const done = new Set<string>();
  const result: SetupStep[] = [];
  while (result.length < steps.length) {
    const next = steps.find((step) => !done.has(step.id) && step.dependsOn.every((id) => done.has(id)));
    if (!next) throw new Error("Dependência ausente ou circular no plano.");
    result.push(next);
    done.add(next.id);
  }
  return result;
}