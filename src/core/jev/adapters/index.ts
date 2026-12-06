// Adapter selection: the config's explicit `api` wins; configs without it keep Ollama.

import type { JevAdapter } from "../types.js";
import { OllamaAdapter } from "./ollama-adapter.js";
import { OpenAiAdapter } from "./openai-adapter.js";

export type JevApi = "ollama" | "openai";

export interface AdapterConfig {
  api?: JevApi | undefined;
  endpoint: string;
  model: string;
  timeoutMs: number;
}

export function resolveApi(config: { api?: JevApi | undefined }): JevApi {
  return config.api === "openai" ? "openai" : "ollama";
}

export function createAdapter(config: AdapterConfig, fetchImpl?: typeof fetch): JevAdapter {
  const opts = { endpoint: config.endpoint, timeoutMs: config.timeoutMs, ...(fetchImpl ? { fetchImpl } : {}) };
  return resolveApi(config) === "openai" ? new OpenAiAdapter(config.model, opts) : new OllamaAdapter(config.model, opts);
}
