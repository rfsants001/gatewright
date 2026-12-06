import { describe, expect, it } from "vitest";
import { detectApi, detectEndpoints } from "./detect-endpoint.js";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

describe("detectEndpoints (JV-02)", () => {
  it("finds Ollama and LM Studio with their model ids", async () => {
    const fetchImpl = (async (url: string | URL | Request) => {
      const href = String(url);
      if (href === "http://127.0.0.1:11434/api/tags") return json({ models: [{ name: "qwen2.5:7b" }, { name: "llama3.2:3b" }] });
      if (href === "http://127.0.0.1:1234/v1/models") return json({ data: [{ id: "phi-3" }] });
      throw new Error("unexpected " + href);
    }) as typeof fetch;
    expect(await detectEndpoints({ fetchImpl })).toEqual([
      { label: "ollama", api: "ollama", endpoint: "http://127.0.0.1:11434", models: ["qwen2.5:7b", "llama3.2:3b"] },
      { label: "lmstudio", api: "openai", endpoint: "http://127.0.0.1:1234", models: ["phi-3"] },
    ]);
  });

  it("returns nothing when no server is listening or answers a non-200", async () => {
    const refused = (async () => { throw Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNREFUSED" } }); }) as typeof fetch;
    expect(await detectEndpoints({ fetchImpl: refused })).toEqual([]);
    expect(await detectEndpoints({ fetchImpl: (async () => json({}, 404)) as typeof fetch })).toEqual([]);
  });

  it("drops an endpoint that times out but keeps the other", async () => {
    const fetchImpl = ((url: string | URL | Request, init?: RequestInit) => {
      if (String(url).includes(":11434")) return new Promise<Response>((_, reject) => init?.signal?.addEventListener("abort", () => reject(new Error("aborted"))));
      return Promise.resolve(json({ data: [{ id: "m1" }] }));
    }) as typeof fetch;
    const found = await detectEndpoints({ fetchImpl, timeoutMs: 30 });
    expect(found.map((entry) => entry.label)).toEqual(["lmstudio"]);
  });

  it("tolerates garbage bodies (found, no models)", async () => {
    const fetchImpl = (async () => json({ models: "nope" })) as typeof fetch;
    expect((await detectEndpoints({ fetchImpl })).every((entry) => entry.models.length === 0)).toBe(true);
  });
});

describe("detectApi", () => {
  const tags = (ok: boolean) => (async (url: string | URL | Request) => {
    if (String(url).endsWith("/api/tags") && ok) return json({ models: [] });
    return json({}, 404);
  }) as typeof fetch;
  it("uses the detected flavour, else probes /api/tags, else falls back to openai", async () => {
    const detected = [{ label: "lmstudio" as const, api: "openai" as const, endpoint: "http://127.0.0.1:1234", models: [] }];
    expect(await detectApi("http://localhost:1234", { detected, fetchImpl: tags(true) })).toBe("openai");
    expect(await detectApi("http://127.0.0.1:8080", { fetchImpl: tags(true) })).toBe("ollama");
    expect(await detectApi("http://127.0.0.1:8080", { fetchImpl: tags(false) })).toBe("openai");
    const down = (async () => { throw new Error("down"); }) as typeof fetch;
    expect(await detectApi("http://127.0.0.1:8080", { fetchImpl: down })).toBe("openai");
  });
});
