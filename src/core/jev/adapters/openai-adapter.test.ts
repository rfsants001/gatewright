import { describe, expect, it } from "vitest";
import { ABSTAIN } from "../types.js";
import { createAdapter, resolveApi } from "./index.js";
import { OllamaAdapter } from "./ollama-adapter.js";
import { OpenAiAdapter } from "./openai-adapter.js";

const ctx = { feature: "t", summary: "s" };
const chat = (content: unknown): typeof fetch =>
  (async () => new Response(JSON.stringify({ choices: [{ message: { content } }] }))) as typeof fetch;

describe("OpenAiAdapter", () => {
  it("posts to /v1/chat/completions and parses an approve", async () => {
    const calls: { url: string; body: Record<string, unknown> }[] = [];
    const fetchImpl = (async (url: string, init: RequestInit) => {
      calls.push({ url, body: JSON.parse(init.body as string) });
      return new Response(JSON.stringify({ choices: [{ message: { content: '{"verdict":"approve","rationale":"ok","confidence":0.9}' } }] }));
    }) as unknown as typeof fetch;
    const adapter = new OpenAiAdapter("m", { endpoint: "http://127.0.0.1:1234/", fetchImpl });
    expect(await adapter.judge("p", ctx)).toEqual({ verdict: "approve", rationale: "ok", confidence: 0.9 });
    expect(calls[0]!.url).toBe("http://127.0.0.1:1234/v1/chat/completions");
    expect(calls[0]!.body).toMatchObject({ model: "m", stream: false, response_format: { type: "json_object" } });
  });

  it("falls back to plain text when the server rejects response_format, and parses JSON out of prose", async () => {
    const bodies: Record<string, unknown>[] = [];
    const fetchImpl = (async (_u: string, init: RequestInit) => {
      const body = JSON.parse(init.body as string) as Record<string, unknown>;
      bodies.push(body);
      if (body["response_format"]) return new Response("{}", { status: 400 });
      return new Response(JSON.stringify({ choices: [{ message: { content: 'Claro!\n```json\n{"verdict":"discard","rationale":"r","confidence":2}\n```' } }] }));
    }) as unknown as typeof fetch;
    const out = await new OpenAiAdapter("m", { fetchImpl }).judge("p", ctx);
    expect(out).toEqual({ verdict: "discard", rationale: "r", confidence: 1 });
    expect(bodies).toHaveLength(2);
    expect(bodies[1]).not.toHaveProperty("response_format");
  });

  it("abstains on an explicit abstain, malformed output and an HTTP error", async () => {
    expect((await new OpenAiAdapter("m", { fetchImpl: chat('{"verdict":"abstain","rationale":"x","confidence":0.1}') }).judge("p", ctx)).verdict).toBe("abstain");
    expect(await new OpenAiAdapter("m", { fetchImpl: chat("not json at all") }).judge("p", ctx)).toEqual(ABSTAIN);
    expect(await new OpenAiAdapter("m", { fetchImpl: chat(42) }).judge("p", ctx)).toEqual(ABSTAIN);
    const bad = (async () => new Response("no", { status: 500 })) as unknown as typeof fetch;
    expect(await new OpenAiAdapter("m", { fetchImpl: bad }).judge("p", ctx)).toEqual(ABSTAIN);
  });

  it("abstains with a readable error when the connection is refused", async () => {
    const fetchImpl = (async () => { throw Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNREFUSED" } }); }) as unknown as typeof fetch;
    const adapter = new OpenAiAdapter("m", { endpoint: "http://127.0.0.1:1234", fetchImpl });
    expect(await adapter.judge("p", ctx)).toEqual(ABSTAIN);
    expect(adapter.lastError).toContain("Nada está ouvindo em http://127.0.0.1:1234");
  });

  it("abstains on timeout", async () => {
    const fetchImpl = ((_u: string, init: RequestInit) => new Promise((_res, rej) => {
      init.signal!.addEventListener("abort", () => rej(new DOMException("aborted", "AbortError")));
    })) as unknown as typeof fetch;
    const adapter = new OpenAiAdapter("m", { timeoutMs: 20, fetchImpl });
    expect(await adapter.judge("p", ctx)).toEqual(ABSTAIN);
    expect(adapter.lastError).toContain("não respondeu");
  });
});

describe("adapter selection", () => {
  const base = { endpoint: "http://127.0.0.1:1234", model: "m", timeoutMs: 1000 };
  it("follows config.api and defaults old configs to ollama", () => {
    expect(createAdapter({ ...base, api: "openai" })).toBeInstanceOf(OpenAiAdapter);
    expect(createAdapter({ ...base, api: "ollama" })).toBeInstanceOf(OllamaAdapter);
    expect(createAdapter(base)).toBeInstanceOf(OllamaAdapter);
    expect(resolveApi({})).toBe("ollama");
  });
});
