// Apply a reviewed setup plan (AUTO-05..10). Per item: skip if already present, run each
// step (asking for privilege when a step needs it), verify by detecting again, then hand
// the person any manual action (login). Every transition is saved and emitted, so the UI
// shows a live log and an interrupted operation can be resumed from Pendências.

import { randomUUID } from "node:crypto";
import type { AsyncCommandProbe, CapabilityId, CapabilityReport } from "../capabilities.js";
import { invocationFor, targetPlatform, type Elevation, type StepRunner, type Target } from "./executor.js";
import type { SetupOperationStore, OperationItem, OperationStepRecord, SetupOperation } from "./operations.js";
import type { SetupPlan } from "./plan.js";
import { itemSteps, recipeById, type RecipeStep, type SetupTarget } from "./recipes.js";

export type ElevationOption = "password" | "native" | "manual";

export type AskRequest =
  | { kind: "elevation"; label: string; command: string; options: ElevationOption[]; error?: string }
  | { kind: "manual"; label: string; command: string }
  | { kind: "action"; label: string; command: string };

export type AskAnswer =
  | { kind: "password"; value: string }
  | { kind: "native" }
  | { kind: "manual" }
  | { kind: "done" }
  | { kind: "skip" }
  | { kind: "defer" }
  | { kind: "cancel" };

export type SetupEvent =
  | { type: "operation"; operation: SetupOperation }
  | { type: "output"; target: SetupTarget; step: number; chunk: string }
  | { type: "ask"; askId: string; target: SetupTarget; request: AskRequest }
  | { type: "done"; operation: SetupOperation };

/** How privilege and manual steps are resolved: desktop asks, CLI uses the terminal, MCP defers to the person. */
export type Interaction = "desktop" | "cli" | "mcp";

export interface ApplyDeps {
  target: Target;
  run: StepRunner;
  probe: AsyncCommandProbe;
  detect: () => Promise<CapabilityReport>;
  store: SetupOperationStore;
  interaction: Interaction;
  ask: (askId: string, target: SetupTarget, request: AskRequest) => Promise<AskAnswer>;
  emit: (event: SetupEvent) => void;
  signal?: AbortSignal;
  now?: () => string;
  /** Linux only: pkexec + a graphical session make the native dialog an option. */
  nativeDialog?: boolean;
}

const MAX_PASSWORD_ATTEMPTS = 3;
const sudoAuthFailed = (output: string) => /incorrect password|sorry, try again|senha incorreta|no password was provided|authentication failure/i.test(output);
const tail = (text: string) => text.length > 2000 ? `…${text.slice(-2000)}` : text;
const quote = (value: string) => `'${value.replace(/'/g, `'\\''`)}'`;

/** Command the person can run themselves, in the environment's own terms. */
export function manualCommand(step: RecipeStep, target: Target): string {
  if (targetPlatform(target) === "win32") return step.admin ? `# PowerShell como administrador\n${step.script}` : step.script;
  return step.admin ? `sudo sh -c ${quote(step.script)}` : step.script;
}

async function targetPresent(target: SetupTarget, report: CapabilityReport, probe: AsyncCommandProbe): Promise<{ present: boolean; version?: string }> {
  if (target === "node") {
    const outcome = await probe("npm", ["--version"]);
    return outcome.kind === "ok" ? { present: true, version: outcome.output } : { present: false };
  }
  const item = report.items.find((entry) => entry.id === (target as CapabilityId));
  return { present: item?.status === "ok", ...(item?.version ? { version: item.version } : {}) };
}

export function newOperation(plan: SetupPlan, kind: SetupOperation["kind"], now: string): SetupOperation {
  return {
    id: `env-${randomUUID()}`, kind, env: plan.env, revision: plan.revision, status: "running", startedAt: now, updatedAt: now, owned: [],
    items: plan.items.filter((item) => item.status === "install").map((item): OperationItem => {
      const recipe = recipeById(item.recipe!.id)!;
      const steps = kind === "remove" ? recipe.uninstall ?? [] : itemSteps(recipe, item);
      return {
        target: item.target, label: item.label, recipeId: recipe.id, status: "pending", restart: kind === "install" && recipe.restart === true && !item.modelOnly,
        ...(kind === "install" && item.model ? { model: item.model } : {}), ...(kind === "install" && item.modelOnly ? { modelOnly: true } : {}),
        steps: steps.map((step) => ({ label: step.label, command: step.script, admin: step.admin === true, status: "pending" })),
        actions: kind === "install" && !item.modelOnly ? (recipe.after ?? []).map((action) => ({ ...action, status: "pending" as const })) : [],
      };
    }),
  };
}

export async function applySetup(operation: SetupOperation, deps: ApplyDeps): Promise<SetupOperation> {
  const now = deps.now ?? (() => new Date().toISOString());
  const platform = targetPlatform(deps.target);
  let password: string | undefined; // lives only for this operation, never saved
  const scrub = (text: string) => password ? text.split(password).join("•••") : text;
  const save = () => { operation.updatedAt = now(); deps.store.save(operation); deps.emit({ type: "operation", operation }); };
  const cancelled = () => deps.signal?.aborted === true;
  const ask = (target: SetupTarget, request: AskRequest) => deps.ask(`ask-${randomUUID()}`, target, request);
  const remove = operation.kind === "remove";

  async function elevationFor(item: OperationItem, step: RecipeStep, error?: string): Promise<Elevation | "manual" | "defer" | "cancel"> {
    if (platform === "win32" || platform === "darwin") return { mode: "native" };
    const cached = await deps.run(invocationFor({ shell: "sh", script: "true" }, deps.target, { mode: "sudo-cached" }), {});
    if (cached.ok) return { mode: "sudo-cached" };
    if (password && !error) return { mode: "password", password };
    if (deps.interaction === "cli") return { mode: "tty" };
    if (deps.interaction === "mcp") return "defer";
    const options: ElevationOption[] = ["password", ...(deps.nativeDialog ? ["native" as const] : []), "manual"];
    const answer = await ask(item.target, { kind: "elevation", label: step.label, command: manualCommand(step, deps.target), options, ...(error ? { error } : {}) });
    if (answer.kind === "password") return { mode: "password", password: answer.value };
    if (answer.kind === "native") return { mode: "native" };
    if (answer.kind === "manual") return "manual";
    return "cancel";
  }

  async function runStep(item: OperationItem, index: number, record: OperationStepRecord, step: RecipeStep): Promise<"ok" | "failed" | "manual" | "deferred" | "cancelled"> {
    let error: string | undefined;
    for (let attempt = 0; attempt < MAX_PASSWORD_ATTEMPTS; attempt++) {
      const elevation = step.admin ? await elevationFor(item, step, error) : { mode: "none" as const };
      if (elevation === "cancel") return "cancelled";
      if (elevation === "defer") return "deferred";
      if (elevation === "manual") {
        record.elevation = "manual";
        const answer = await ask(item.target, { kind: "manual", label: step.label, command: manualCommand(step, deps.target) });
        return answer.kind === "done" ? "manual" : answer.kind === "defer" ? "deferred" : "cancelled";
      }
      if (elevation.mode === "password") password = elevation.password;
      record.elevation = elevation.mode;
      record.status = "running";
      save();
      const result = await deps.run(invocationFor(step, deps.target, elevation), {
        ...(deps.signal ? { signal: deps.signal } : {}),
        inheritStdio: elevation.mode === "tty",
        onOutput: (chunk) => deps.emit({ type: "output", target: item.target, step: index, chunk: scrub(chunk) }),
      });
      record.exitCode = result.exitCode;
      record.output = tail(scrub(result.output));
      if (result.cancelled) return "cancelled";
      if (result.ok) return "ok";
      if (elevation.mode === "password" && sudoAuthFailed(result.output)) {
        password = undefined;
        error = "Senha incorreta. Tente de novo.";
        continue;
      }
      return "failed";
    }
    record.output = "Senha incorreta três vezes. Passo cancelado.";
    return "failed";
  }

  save();
  const failedTargets = new Set<SetupTarget>();
  for (const item of operation.items) {
    if (cancelled()) { item.status = "cancelled"; continue; }
    const recipe = recipeById(item.recipeId)!;
    if (recipe.needs?.some((need) => failedTargets.has(need))) {
      item.status = "failed";
      item.reason = "O pré-requisito não foi instalado.";
      failedTargets.add(item.target);
      save();
      continue;
    }
    const before = await targetPresent(item.target, await deps.detect(), deps.probe);
    if (before.present !== remove && !item.modelOnly) {
      item.status = "skipped";
      item.reason = remove ? "Já não está presente." : "Já instalado.";
      save();
      continue;
    }
    item.status = "running";
    save();
    const steps = remove ? recipe.uninstall ?? [] : itemSteps(recipe, item);
    let outcome: "ok" | "failed" | "manual" | "deferred" | "cancelled" = "ok";
    for (let index = 0; index < steps.length && outcome !== "failed" && outcome !== "cancelled" && outcome !== "deferred"; index++) {
      const record = item.steps[index]!;
      const result = await runStep(item, index, record, steps[index]!);
      record.status = result === "ok" ? "succeeded" : result;
      if (result !== "ok" && result !== "manual") outcome = result;
      else if (result === "manual") outcome = "manual";
      save();
    }
    if (outcome === "cancelled") { item.status = "cancelled"; save(); continue; }
    if (outcome === "deferred") { item.status = "deferred"; item.reason = "Precisa de privilégio: rode o comando indicado e verifique."; save(); continue; }
    if (outcome === "failed") { item.status = "failed"; failedTargets.add(item.target); save(); continue; }

    // Verify by detecting again (AUTO-08): never report success that detection can't see.
    const after = await targetPresent(item.target, await deps.detect(), deps.probe);
    if (remove) {
      item.status = after.present ? "needs-reopen" : "succeeded";
      if (!after.present) operation.owned = operation.owned.filter((owned) => owned.target !== item.target);
    } else if (after.present) {
      item.status = "succeeded";
      if (after.version) item.version = after.version;
      if (!item.modelOnly) operation.owned.push({ target: item.target, recipeId: item.recipeId });
    } else {
      item.status = item.restart ? "awaiting-restart" : "needs-reopen";
      item.reason = item.restart ? "Reinicie o computador para concluir." : "Instalado, mas ainda não detectado. Reabra o terminal ou o app e verifique.";
    }
    save();

    for (const action of item.actions) {
      if (cancelled()) break;
      if (deps.interaction === "mcp") { action.status = "deferred"; continue; }
      const answer = await ask(item.target, { kind: "action", label: action.label, command: action.command });
      action.status = answer.kind === "done" ? "done" : answer.kind === "defer" ? "deferred" : "skipped";
      save();
    }
  }

  operation.status = summarize(operation, cancelled());
  save();
  deps.emit({ type: "done", operation });
  password = undefined;
  return operation;
}

export function summarize(operation: SetupOperation, cancelled: boolean): SetupOperation["status"] {
  const states = operation.items.map((item) => item.status);
  if (cancelled || states.includes("cancelled")) return "cancelled";
  if (states.includes("awaiting-restart")) return "awaiting-restart";
  const failed = states.filter((state) => state === "failed").length;
  const good = states.filter((state) => state === "succeeded" || state === "skipped").length;
  if (failed && good) return "partial";
  if (failed) return "failed";
  if (states.includes("deferred")) return "deferred";
  if (states.includes("needs-reopen")) return "needs-reopen";
  return "succeeded";
}

/** Re-detect an operation's unfinished items (after a restart, reopen or manual command). */
export async function verifyOperation(operation: SetupOperation, deps: Pick<ApplyDeps, "detect" | "probe" | "store" | "now">): Promise<SetupOperation> {
  const report = await deps.detect();
  const remove = operation.kind === "remove";
  for (const item of operation.items) {
    if (!["needs-reopen", "awaiting-restart", "deferred", "running", "pending", "failed"].includes(item.status)) continue;
    const { present, version } = await targetPresent(item.target, report, deps.probe);
    if (present !== remove) {
      item.status = "succeeded";
      delete item.reason;
      if (version) item.version = version;
      if (!remove && !item.modelOnly && !operation.owned.some((owned) => owned.target === item.target)) operation.owned.push({ target: item.target, recipeId: item.recipeId });
    } else if (item.status === "running" || item.status === "pending") {
      item.status = "failed";
      item.reason = "A operação foi interrompida antes de concluir.";
    }
  }
  operation.status = summarize(operation, false);
  operation.updatedAt = (deps.now ?? (() => new Date().toISOString()))();
  deps.store.save(operation);
  return operation;
}
