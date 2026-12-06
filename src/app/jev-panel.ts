// Backend of the Jev panel (JV-02..07): what is running locally, models of an endpoint,
// saving the config and a real test call. Jev stays advisory: nothing here touches a
// gate decision, and turning it off only makes jevAdvise()/resolveAdvisor() return null.

import { join } from "node:path";
import { z } from "zod";
import { FileArtifactStore } from "../core/artifact-store/artifact-store.js";
import type { ArtifactStore } from "../core/artifact-store/types.js";
import { ConfigStore } from "../core/config/config-store.js";
import { Journal } from "../core/journal/journal.js";
import { createAdapter, resolveApi, type JevApi } from "../core/jev/adapters/index.js";
import { BudgetLedger } from "../core/jev/budget.js";
import { JevConfigStore, type JevConfig } from "../core/jev/config-store.js";
import { detectApi, detectEndpoints, type DetectedEndpoint } from "../core/jev/detect-endpoint.js";
import { JevDecisionEngine } from "../core/jev/jev-engine.js";
import { ABSTAIN, type ActionCard } from "../core/jev/types.js";
import { detectHardwareAsync, type Hardware } from "../core/env/hardware.js";
import { rankModels } from "../core/jev/model-catalog.js";
import { jevEndpointSchema } from "./customize.js";
import { providerModels, type ModelOption } from "./models.js";
import type { Provider } from "./providers.js";

export const JEV_FEATURES = ["proportion-gate", "completion", "quality"] as const;

/**
 * Loopback hosts name the same server: `localhost`, `127.0.0.1` and `[::1]` collapse to `127.0.0.1`.
 * Keeps protocol, host and port; drops the path (so a trailing slash does not matter).
 */
export function canonicalEndpoint(value: string): string {
  const text = value.trim();
  try {
    const url = new URL(text);
    const loopback = url.hostname === "localhost" || url.hostname === "[::1]" || url.hostname === "::1";
    return `${url.protocol}//${loopback ? "127.0.0.1" : url.hostname}${url.port ? `:${url.port}` : ""}`;
  } catch {
    return text.replace(/\/+$/, "");
  }
}

export function sameEndpoint(a: string, b: string): boolean {
  return canonicalEndpoint(a) === canonicalEndpoint(b);
}

export interface JevTestResult {
  ok: boolean;
  at: string;
  model: string;
  endpoint: string;
  api?: JevApi;
  verdict?: ActionCard["verdict"];
  confidence?: number;
  rationale?: string;
  latencyMs?: number;
  error?: string;
}

export interface JevStatus {
  config: JevConfig;
  detected: DetectedEndpoint[];
  lastTest: JevTestResult | null;
  /** Model to pull when nothing is installed: the most capable small one this machine runs comfortably (JV-04). */
  suggestedModel: string;
  features: readonly string[];
}

/** One advisory call. Injectable so tests never need a model. */
export type JevConsult = (config: { endpoint: string; model: string; timeoutMs: number; api: JevApi; fetchImpl?: typeof fetch }, prompt: string) => Promise<ActionCard>;

export interface JevPanelDeps {
  fetchImpl?: typeof fetch;
  artifacts?: ArtifactStore;
  jevConfig?: JevConfigStore;
  projectConfig?: ConfigStore;
  consult?: JevConsult;
  now?: () => number;
  hardware?: () => Hardware;
}

/** Advisory calls want a quick answer: prefer ≤ 8B among the models the machine runs well. */
export function suggestModel(hardware: Hardware): string {
  const ranked = rankModels(hardware);
  const fits = ranked.filter((model) => model.category === "recommended" || model.category === "runs");
  return (fits.find((model) => model.params <= 8) ?? ranked.at(-1)!).tag;
}

const TEST_PROMPT = [
  "Gatewright connection test. A change renames one local variable in a single file (2 lines changed).",
  "Is this a small, safe change?",
  'Reply ONLY with JSON: {"verdict":"approve|discard|abstain","rationale":"<one short sentence>","confidence":<0-1>}.',
].join("\n");

class MemoryStore implements ArtifactStore {
  #m = new Map<string, string>();
  write(path: string, data: string | Uint8Array): void { this.#m.set(path, typeof data === "string" ? data : Buffer.from(data).toString("utf8")); }
  read(path: string): string | null { return this.#m.get(path) ?? null; }
  exists(path: string): boolean { return this.#m.has(path); }
  recover(): void {}
}

const lastTestPath = (cwd: string) => join(cwd, ".gatewright", "jev-test.json");

function parts(deps: JevPanelDeps) {
  const artifacts = deps.artifacts ?? new FileArtifactStore();
  return {
    artifacts,
    jevConfig: deps.jevConfig ?? new JevConfigStore(artifacts),
    projectConfig: deps.projectConfig ?? new ConfigStore(artifacts),
  };
}

/** The config Jev actually runs with: jev.config.json with the project's `jev` on top (as jevAdvise does). */
function effectiveConfig(cwd: string, deps: JevPanelDeps): JevConfig {
  const { jevConfig, projectConfig } = parts(deps);
  const project = projectConfig.resolve(cwd);
  const override = Object.fromEntries(Object.entries(project.jev ?? {}).filter(([, value]) => value !== undefined));
  const config = { ...jevConfig.read(), ...override } as JevConfig;
  // An explicitly disabled jev module wins over the flag (resolveAdvisor).
  if ((project.modules ?? []).some((module) => module.id === "jev" && !module.enabled)) config.enabled = false;
  return config;
}

function readLastTest(cwd: string, artifacts: ArtifactStore): JevTestResult | null {
  try {
    const raw = artifacts.read(lastTestPath(cwd));
    return raw ? (JSON.parse(raw) as JevTestResult) : null;
  } catch {
    return null;
  }
}

export async function jevStatus(cwd: string, deps: JevPanelDeps = {}): Promise<JevStatus> {
  const { artifacts } = parts(deps);
  return {
    config: effectiveConfig(cwd, deps),
    detected: await detectEndpoints(deps.fetchImpl ? { fetchImpl: deps.fetchImpl } : {}),
    lastTest: readLastTest(cwd, artifacts),
    suggestedModel: suggestModel(deps.hardware ? deps.hardware() : await detectHardwareAsync()),
    features: JEV_FEATURES,
  };
}

function openAiProvider(endpoint: string, model: string): Provider {
  return { id: "jev", endpoint: `${new URL(endpoint).origin}/v1`, model };
}

export async function jevModels(params: unknown, deps: JevPanelDeps = {}): Promise<ModelOption[]> {
  const { endpoint } = z.object({ endpoint: jevEndpointSchema }).parse(params);
  return providerModels(openAiProvider(endpoint, ""), deps.fetchImpl);
}

const saveSchema = z.object({
  endpoint: jevEndpointSchema,
  model: z.string().trim().min(1).max(150),
  enabled: z.boolean(),
  api: z.enum(["ollama", "openai"]).optional(),
  budget: z.record(z.string().min(1).max(64), z.number().int().min(0).max(1_000_000)).optional(),
  timeoutMs: z.number().int().min(1_000).max(300_000).optional(),
});

export function jevSave(cwd: string, params: unknown, deps: JevPanelDeps = {}): JevConfig {
  const input = saveSchema.parse(params);
  const { jevConfig, projectConfig } = parts(deps);
  const endpoint = new URL(input.endpoint).origin;
  // Hand-typed endpoint without a flavour: keep the saved one for the same server, else Ollama's port means Ollama.
  const saved = jevConfig.read();
  const api: JevApi = input.api ?? (sameEndpoint(saved.endpoint, endpoint) ? resolveApi(saved) : new URL(endpoint).port === "11434" ? "ollama" : "openai");
  jevConfig.write({ enabled: input.enabled, endpoint, api, model: input.model, budget: input.budget, timeoutMs: input.timeoutMs });
  projectConfig.write("project", {
    jev: { enabled: input.enabled, endpoint, model: input.model },
    modules: [{ id: "jev", kind: "jev", provider: "internal", enabled: input.enabled }],
  }, cwd);
  return effectiveConfig(cwd, deps);
}

const defaultConsult: JevConsult = async (config, prompt) => {
  const journal = new Journal(new MemoryStore(), "jev-test"); // a test must not spend the real budget
  const engine = new JevDecisionEngine(
    createAdapter(config, config.fetchImpl),
    new BudgetLedger({}, journal), journal, { enabled: true },
  );
  return engine.consult("jev-test", prompt, { feature: "jev-test", summary: "Gatewright connection test" });
};

/** Readable pt-BR failure for the test; null when the endpoint answers and the model is there. */
async function preflight(endpoint: string, model: string, api: JevApi, fetchImpl: typeof fetch | undefined): Promise<string | null> {
  let models: ModelOption[];
  try {
    models = await providerModels(openAiProvider(endpoint, model), fetchImpl);
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  if (models.length && !models.some(({ id }) => id === model || id === `${model}:latest`))
    return `O modelo "${model}" não está disponível em ${endpoint}. Escolha um da lista${api === "ollama" ? ` ou baixe com: ollama pull ${model}` : " ou carregue-o no servidor"}.`;
  return null;
}

const testSchema = z.object({
  endpoint: jevEndpointSchema.optional(),
  api: z.enum(["ollama", "openai"]).optional(),
  model: z.string().trim().min(1).max(150).optional(),
  timeoutMs: z.number().int().min(1_000).max(300_000).optional(),
});

export async function jevTest(cwd: string, params: unknown, deps: JevPanelDeps = {}): Promise<JevTestResult> {
  const input = testSchema.parse(params ?? {});
  const saved = effectiveConfig(cwd, deps);
  const endpoint = input.endpoint ? new URL(input.endpoint).origin : saved.endpoint;
  // Explicit flavour wins; a different endpoint than the saved one is probed; otherwise the saved one (old configs → ollama).
  const api: JevApi = input.api ?? (sameEndpoint(endpoint, saved.endpoint) ? resolveApi(saved) : await detectApi(endpoint, deps.fetchImpl ? { fetchImpl: deps.fetchImpl } : {}));
  const config = {
    endpoint, api,
    model: input.model ?? saved.model,
    timeoutMs: input.timeoutMs ?? saved.timeoutMs,
    ...(deps.fetchImpl ? { fetchImpl: deps.fetchImpl } : {}),
  };
  const now = deps.now ?? (() => performance.now());
  const base = { at: new Date().toISOString(), model: config.model, endpoint: config.endpoint, api };
  const finish = (result: Omit<JevTestResult, "at" | "model" | "endpoint">): JevTestResult => {
    const full: JevTestResult = { ...base, ...result };
    try { parts(deps).artifacts.write(lastTestPath(cwd), JSON.stringify(full, null, 2)); } catch { /* best effort */ }
    return full;
  };

  const problem = await preflight(config.endpoint, config.model, api, deps.fetchImpl);
  if (problem) return finish({ ok: false, error: problem });

  const started = now();
  let card: ActionCard;
  try {
    card = await (deps.consult ?? defaultConsult)(config, TEST_PROMPT);
  } catch (error) {
    return finish({ ok: false, latencyMs: Math.round(now() - started), error: error instanceof Error ? error.message : String(error) });
  }
  const latencyMs = Math.round(now() - started);
  // The adapter turns every transport/parse failure into the generic abstention.
  if (card.verdict === "abstain" && card.confidence === 0 && card.rationale === ABSTAIN.rationale)
    return finish({ ok: false, latencyMs, error: `O modelo "${config.model}" não respondeu em ${Math.round(config.timeoutMs / 1000)} s ou devolveu algo que não é JSON. Modelos locais lentos precisam de um tempo limite maior.` });
  return finish({ ok: true, latencyMs, verdict: card.verdict, confidence: card.confidence, rationale: card.rationale });
}
