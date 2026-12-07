// Feature → capability registry. Every product feature states which capabilities it
// requires; a feature whose requirement is missing is shown as unavailable with the
// way to unlock it, instead of failing when used. "unknown" never disables a feature
// (fail-open: when detection can't tell, we let the action try).

import type { CapabilityId, CapabilityItem, CapabilityReport } from "./capabilities.js";

export type HostId = "claude-code" | "codex" | "gemini" | "opencode";

export interface FeatureSpec {
  label: string;
  /** Capabilities that must not be missing. */
  requires: CapabilityId[];
  /** Capabilities that improve the feature but are not needed for it. */
  enhancedBy?: CapabilityId[];
  /** The feature runs through a terminal host chosen at use time (requires host.<id>). */
  hostScoped?: boolean;
}

export const features = {
  project: { label: "Projetos e pendências", requires: [] },
  skills: { label: "Skills", requires: [] },
  agents: { label: "Agentes", requires: [] },
  memory: { label: "Memória", requires: [] },
  "project.setup": { label: "Configuração do projeto por objetivo", requires: [] },
  "project.context": { label: "Fontes e contexto de trabalho", requires: [] },
  costs: { label: "Custos e histórico", requires: [] },
  integrations: { label: "Integrações e provedores", requires: [] },
  "mcp.server": { label: "Servidor MCP", requires: [] },
  "task.provider": { label: "Tarefa via provedor (API, proxy ou Ollama)", requires: [], enhancedBy: ["ollama"] },
  "task.host": { label: "Tarefa e Flow via terminal", requires: [], hostScoped: true, enhancedBy: ["git"] },
  "hooks.host": { label: "Conexão de hooks e MCP no terminal", requires: [], hostScoped: true },
  "review.diff": { label: "Revisão de diff", requires: ["git"] },
  "gate.proportion": { label: "Gate de proporção", requires: ["git"] },
  "worktree.run": { label: "Worktree por execução", requires: ["git"] },
  map: { label: "Mapa do projeto", requires: [], enhancedBy: ["git", "python"] },
  "jev.scripts": { label: "Scripts do Jev", requires: ["python"], enhancedBy: ["ollama"] },
  "integrations.docker": { label: "Integrações em contêiner", requires: ["docker"] },
  "environment.setup": { label: "Configurar o ambiente automaticamente", requires: [] },
  "projects.wsl": { label: "Projetos no WSL", requires: ["wsl"] },
} as const satisfies Record<string, FeatureSpec>;

export type FeatureId = keyof typeof features;

/** Which feature each desktop bridge method belongs to. Kept exhaustive by a test against desktop/main.mjs. */
export const methodFeature: Record<string, FeatureId> = {
  projects: "project", "projects.remove": "project", "projects.register": "projects.wsl", open: "project", snapshot: "project",
  "pending.list": "project", "pending.open": "project",
  "environment.report": "project",
  "environment.plan": "environment.setup", "environment.apply": "environment.setup", "environment.answer": "environment.setup",
  "environment.cancel": "environment.setup", "environment.command": "environment.setup", "environment.verify": "environment.setup",
  "environment.remove": "environment.setup", "environment.operations": "environment.setup",
  "skills.list": "skills", "skills.detail": "skills", "skill.save": "skills",
  "agent.preview": "agents", "agent.save": "agents", "agent.update": "agents", "agent.delete": "agents",
  "memory.list": "memory", "memory.captureSettings": "memory", "memory.captureApprove": "memory", "memory.upsert": "memory", "memory.delete": "memory", "memory.resolve": "memory",
  "usage.get": "costs", "run.list": "costs", "run.detail": "costs",
  "provider.save": "integrations", "jev.status": "integrations", "jev.models": "integrations", "jev.save": "integrations", "jev.test": "integrations", "integration.test": "integrations",
  "integration.operation.get": "integrations", "integration.operation.inspect": "integrations", "integration.operation.recover": "integrations",
  "customize.propose": "integrations", "customize.build": "integrations", "customize.apply": "integrations",
  "projectSetup.inspect": "project.setup", "projectSetup.status": "project.setup", "projectSetup.plan": "project.setup",
  "projectSetup.apply": "project.setup", "projectSetup.resume": "project.setup", "projectSetup.refresh": "project.setup",
  "projectSetup.recheck": "project.setup", "projectSetup.answer": "project.setup", "projectSetup.cancel": "project.setup",
  "workContext.read": "project.context", "workContext.source": "project.context", "workContext.delivery": "project.context",
  "workContext.impact": "project.context", "workContext.retrieve": "project.context",
  "plugins.list": "integrations", "plugins.updates": "integrations", "plugins.detail": "integrations", "plugins.toggle": "integrations", "plugins.item.toggle": "integrations", "plugins.items.set": "integrations", "plugins.propose": "integrations", "plugins.apply": "integrations", "plugins.update.propose": "integrations", "plugins.update.apply": "integrations", "plugins.remove.propose": "integrations", "plugins.remove.apply": "integrations",
  "plugins.rules.get": "integrations", "plugins.rules.save": "integrations", "plugins.priority.set": "integrations", "plugins.hints.set": "integrations",
  "terminal.preview": "hooks.host", "terminal.apply": "hooks.host", "terminal.test": "hooks.host",
  run: "task.host", cancel: "task.host", "models.list": "task.host",
  "flow.start": "task.host", "flow.answer": "task.host", "flow.stop": "task.host", "flow.resume": "task.host",
  review: "review.diff", "review.decide": "review.diff",
  "projectMap.get": "map", "projectMap.refresh": "map", "projectMap.openFile": "map",
};

export type Availability =
  | { available: true }
  | { available: false; missing: Pick<CapabilityItem, "id" | "label" | "fix">[] };

/** Requirements of a feature, with the host substituted for host-scoped ones. */
export function featureRequirements(feature: FeatureId, host?: HostId): CapabilityId[] {
  const spec: FeatureSpec = features[feature];
  return [...spec.requires, ...(spec.hostScoped && host ? [`host.${host}` as CapabilityId] : [])];
}

export function featureAvailability(report: CapabilityReport, feature: FeatureId, host?: HostId): Availability {
  const missing = featureRequirements(feature, host)
    .map((id) => report.items.find((item) => item.id === id))
    .filter((item): item is CapabilityItem => item?.status === "missing")
    .map(({ id, label, fix }) => ({ id, label, ...(fix ? { fix } : {}) }));
  return missing.length ? { available: false, missing } : { available: true };
}

/** Availability of every non-host feature — what the desktop snapshot ships to the UI. */
export function availabilityMap(report: CapabilityReport): Record<FeatureId, Availability> {
  return Object.fromEntries((Object.keys(features) as FeatureId[])
    .map((feature) => [feature, featureAvailability(report, feature)])) as Record<FeatureId, Availability>;
}

export interface FeatureEntry {
  id: FeatureId;
  label: string;
  requires: CapabilityId[];
  enhancedBy: CapabilityId[];
  hostScoped: boolean;
  availability: Availability;
}

/** Every feature with its requirements and current availability — what the Ambiente screen renders. */
export function featureCatalog(report: CapabilityReport): FeatureEntry[] {
  const known = new Set(report.items.map((item) => item.id));
  // A feature bound to a capability this platform doesn't have at all (WSL off Windows) is not listed.
  return (Object.keys(features) as FeatureId[]).filter((id) => features[id].requires.every((capability) => known.has(capability))).map((id) => {
    const spec: FeatureSpec = features[id];
    return { id, label: spec.label, requires: [...spec.requires], enhancedBy: [...(spec.enhancedBy ?? [])], hostScoped: spec.hostScoped === true, availability: featureAvailability(report, id) };
  });
}
