// OpenAiAdapter — talks to any OpenAI-compatible local server (LM Studio, llama.cpp,
// vLLM, Ollama's /v1) through /v1/chat/completions, non-streaming. Like the Ollama
// adapter, every transport/parse failure degrades to ABSTAIN so a judgment call can
// never throw into a gate; the readable reason is kept in `lastError` for the panel.

import { ABSTAIN, type JevAdapter, type JevContext, type JevJudgment } from "../types.js";
import { coerceJudgment, extractJsonObject } from "./verdict.js";

const DEFAULT_ENDPOINT = "http://127.0.0.1:1234";
const DEFAULT_TIMEOUT_MS = 20_000;

export interface OpenAiOptions {
  endpoint?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

/** pt-BR reason for a failed request (mirrors src/app/providers.ts wording). */
export function describeFetchError(error: unknown, endpoint: string, timeoutMs: number, aborted: boolean): string {
  if (aborted) return `O servidor em ${endpoint} não respondeu em ${Math.round(timeoutMs / 1000)} s.`;
  const cause = (error as { cause?: { code?: string; message?: string } } | null)?.cause;
  if (cause?.code === "ECONNREFUSED") return `Nada está ouvindo em ${endpoint} (o servidor está rodando?).`;
  if (cause?.code === "ENOTFOUND") return `O endereço ${endpoint} não foi encontrado (DNS).`;
  return `Não consegui falar com ${endpoint}: ${cause?.message ?? (error instanceof Error ? error.message : String(error))}.`;
}

export class OpenAiAdapter implements JevAdapter {
  readonly model: string;
  /** Readable pt-BR reason of the last failure, or undefined after a success. */
  lastError: string | undefined;
  readonly #endpoint: string;
  readonly #timeoutMs: number;
  readonly #fetch: typeof fetch;

  constructor(model: string, opts: OpenAiOptions = {}) {
    this.model = model;
    this.#endpoint = (opts.endpoint ?? DEFAULT_ENDPOINT).replace(/\/$/, "");
    this.#timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.#fetch = opts.fetchImpl ?? fetch;
  }

  async #post(prompt: string, json: boolean, signal: AbortSignal): Promise<Response> {
    return this.#fetch(`${this.#endpoint}/v1/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        model: this.model,
        messages: [{ role: "user", content: prompt }],
        stream: false,
        temperature: 0,
        ...(json ? { response_format: { type: "json_object" } } : {}),
      }),
      signal,
    });
  }

  async judge(prompt: string, _ctx: JevContext): Promise<JevJudgment> {
    this.lastError = undefined;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.#timeoutMs);
    try {
      let res = await this.#post(prompt, true, controller.signal);
      // Some servers (LM Studio: only json_schema/text) reject json_object: retry as plain text.
      if (res.status === 400 || res.status === 422) res = await this.#post(prompt, false, controller.signal);
      if (!res.ok) { this.lastError = `O servidor respondeu HTTP ${res.status}. Confira o modelo e o endereço.`; return ABSTAIN; }
      const body = (await res.json()) as { choices?: { message?: { content?: unknown } }[] };
      const content = body.choices?.[0]?.message?.content;
      if (typeof content !== "string") { this.lastError = "O servidor respondeu sem texto."; return ABSTAIN; }
      const parsed = extractJsonObject(content);
      if (parsed === null) { this.lastError = "O modelo devolveu algo que não é JSON."; return ABSTAIN; }
      return coerceJudgment(parsed);
    } catch (error) {
      this.lastError = describeFetchError(error, this.#endpoint, this.#timeoutMs, controller.signal.aborted);
      return ABSTAIN;
    } finally {
      clearTimeout(timer);
    }
  }
}
