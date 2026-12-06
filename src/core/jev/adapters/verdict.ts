// Shared verdict parsing for the HTTP adapters.

import { ABSTAIN, type JevJudgment, type JevVerdict } from "../types.js";

const VERDICTS: readonly JevVerdict[] = ["approve", "discard", "abstain"];

export function coerceJudgment(raw: unknown): JevJudgment {
  if (raw === null || typeof raw !== "object") return ABSTAIN;
  const r = raw as Record<string, unknown>;
  const verdict = VERDICTS.includes(r["verdict"] as JevVerdict) ? (r["verdict"] as JevVerdict) : "abstain";
  const rationale = typeof r["rationale"] === "string" ? r["rationale"] : "";
  const confidenceRaw = typeof r["confidence"] === "number" ? r["confidence"] : 0;
  const confidence = Math.min(1, Math.max(0, confidenceRaw));
  return { verdict, rationale, confidence };
}

/** Parse the first JSON object in a model reply (tolerates prose or ``` fences around it). */
export function extractJsonObject(text: string): unknown | null {
  try { return JSON.parse(text); } catch { /* fall through */ }
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try { return JSON.parse(text.slice(start, end + 1)); } catch { return null; }
}
