// Setup operations store (AUTO-10). Capabilities belong to the machine, not to a project,
// so operations live under GATEWRIGHT_HOME/environment/operations/<id>.json (one atomic
// snapshot per operation). Evidence is per step: command, exit code and an output tail.
// Secrets never reach this file: the apply loop scrubs the password before recording.

import { mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { SetupTarget } from "./recipes.js";

export type StepState = "pending" | "running" | "succeeded" | "failed" | "manual" | "cancelled" | "deferred";
export type ItemState = "pending" | "running" | "succeeded" | "failed" | "skipped" | "cancelled" | "deferred"
  | "needs-reopen" | "awaiting-restart";
export type OperationState = "running" | "succeeded" | "failed" | "partial" | "cancelled" | "needs-reopen" | "awaiting-restart"
  | "deferred"; // waits for the person to run a command (MCP never handles privilege)

export interface OperationStepRecord {
  label: string;
  command: string;
  admin: boolean;
  status: StepState;
  elevation?: string;
  exitCode?: number | null;
  output?: string;
}

export interface OperationItem {
  target: SetupTarget;
  label: string;
  recipeId: string;
  status: ItemState;
  reason?: string;
  version?: string;
  restart: boolean;
  /** Ollama only: model downloaded by the last step (`modelOnly`: Ollama was already installed). */
  model?: string;
  modelOnly?: boolean;
  steps: OperationStepRecord[];
  actions: { label: string; command: string; status: "pending" | "done" | "skipped" | "deferred" }[];
}

export interface SetupOperation {
  id: string;
  kind: "install" | "remove";
  env: string;
  revision: string;
  status: OperationState;
  startedAt: string;
  updatedAt: string;
  items: OperationItem[];
  /** Targets this operation installed (missing before, present after) — the only ones it may remove (AUTO-11). */
  owned: { target: SetupTarget; recipeId: string }[];
}

export function operationsDir(home = process.env["GATEWRIGHT_HOME"] ?? join(homedir(), ".gatewright")): string {
  return join(home, "environment", "operations");
}

const validId = (id: string) => /^env-[a-z0-9-]{8,64}$/.test(id);

export class SetupOperationStore {
  constructor(readonly dir = operationsDir()) {}

  save(operation: SetupOperation): void {
    if (!validId(operation.id)) throw new Error("Identificador de operação inválido.");
    mkdirSync(this.dir, { recursive: true });
    const file = join(this.dir, `${operation.id}.json`), temp = `${file}.${process.pid}.tmp`;
    writeFileSync(temp, JSON.stringify(operation, null, 2));
    renameSync(temp, file);
  }

  get(id: string): SetupOperation | undefined {
    if (!validId(id)) return undefined;
    try { return JSON.parse(readFileSync(join(this.dir, `${id}.json`), "utf8")) as SetupOperation; }
    catch { return undefined; }
  }

  list(): SetupOperation[] {
    let names: string[] = [];
    try { names = readdirSync(this.dir).filter((name) => name.endsWith(".json")); } catch { return []; }
    return names.map((name) => this.get(name.slice(0, -5))).filter((op): op is SetupOperation => !!op)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }
}

/** Operations that still need the person: restart, reopen, failure, or interrupted mid-run. */
export function needsAttention(operation: SetupOperation, live: Set<string>): boolean {
  if (operation.status === "running") return !live.has(operation.id);
  return ["awaiting-restart", "needs-reopen", "failed", "partial", "deferred"].includes(operation.status);
}
