// Detect a local LLM endpoint for Jev (JV-02). TypeScript port of scripts/jev/detect.py:
// probes Ollama and LM Studio on loopback with short timeouts. Installs nothing and
// never throws — an endpoint that is down, slow or answers garbage is just "not found".

export interface DetectedEndpoint {
  label: "ollama" | "lmstudio";
  /** Base URL the Jev adapter and the config use (no path). */
  endpoint: string;
  /** Wire protocol to use against this endpoint. */
  api: "ollama" | "openai";
  models: string[];
}

interface Candidate {
  label: DetectedEndpoint["label"];
  api: DetectedEndpoint["api"];
  base: string;
  path: string;
  key: "models" | "data";
}

export const CANDIDATES: readonly Candidate[] = [
  { label: "ollama", api: "ollama", base: "http://127.0.0.1:11434", path: "/api/tags", key: "models" },
  { label: "lmstudio", api: "openai", base: "http://127.0.0.1:1234", path: "/v1/models", key: "data" },
];

export interface DetectOptions {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

async function probe(candidate: Candidate, fetchImpl: typeof fetch, timeoutMs: number): Promise<DetectedEndpoint | null> {
  try {
    const res = await fetchImpl(candidate.base + candidate.path, { redirect: "error", signal: AbortSignal.timeout(timeoutMs) });
    if (res.status !== 200) return null;
    const body = (await res.json()) as Record<string, unknown> | null;
    const raw = body && typeof body === "object" && Array.isArray(body[candidate.key]) ? (body[candidate.key] as unknown[]) : [];
    const models = raw.flatMap((entry) => {
      if (entry === null || typeof entry !== "object") return [];
      const item = entry as { name?: unknown; id?: unknown };
      const id = typeof item.name === "string" && item.name ? item.name : typeof item.id === "string" && item.id ? item.id : null;
      return id ? [id] : [];
    });
    return { label: candidate.label, api: candidate.api, endpoint: candidate.base, models };
  } catch {
    return null;
  }
}

/** Endpoints found running right now, in a stable order (Ollama first). */
export async function detectEndpoints(opts: DetectOptions = {}): Promise<DetectedEndpoint[]> {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const timeoutMs = opts.timeoutMs ?? 1500;
  const found = await Promise.all(CANDIDATES.map((candidate) => probe(candidate, fetchImpl, timeoutMs)));
  return found.filter((entry): entry is DetectedEndpoint => entry !== null);
}

/**
 * Which API an arbitrary loopback endpoint speaks: a detected one by its label, else
 * Ollama when `/api/tags` answers, else OpenAI-compatible. Never throws.
 */
export async function detectApi(endpoint: string, opts: DetectOptions & { detected?: readonly DetectedEndpoint[] } = {}): Promise<"ollama" | "openai"> {
  const known = opts.detected?.find((entry) => sameServer(entry.endpoint, endpoint));
  if (known) return known.api;
  try {
    const res = await (opts.fetchImpl ?? fetch)(`${endpoint.replace(/\/+$/, "")}/api/tags`, { redirect: "error", signal: AbortSignal.timeout(opts.timeoutMs ?? 1500) });
    if (res.status === 200) return "ollama";
  } catch { /* not Ollama */ }
  return "openai";
}

function sameServer(a: string, b: string): boolean {
  const canon = (value: string) => { try { const u = new URL(value); const host = ["localhost", "[::1]", "::1"].includes(u.hostname) ? "127.0.0.1" : u.hostname; return `${host}:${u.port}`; } catch { return value; } };
  return canon(a) === canon(b);
}
