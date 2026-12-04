// Desktop side of auto-setup (AUTO-01..11): plan → review → apply, with the person
// answering privilege/manual/login questions while the operation streams its log.
// Machine-scoped: works with or without an open project.

import { z } from "zod";
import { capabilityIds, defaultAsyncProbe, detectCapabilities, type AsyncCommandProbe, type CapabilityReport } from "../core/env/capabilities.js";
import { defaultRunner, localTarget, targetPlatform, type StepRunner, type Target } from "../core/env/setup/executor.js";
import { detectManagers, planSetup, viewRecipe, type SetupPlan } from "../core/env/setup/plan.js";
import { applySetup, newOperation, verifyOperation, type AskAnswer, type AskRequest, type SetupEvent } from "../core/env/setup/apply.js";
import { needsAttention, SetupOperationStore, type SetupOperation } from "../core/env/setup/operations.js";
import { recipeById, type SetupTarget } from "../core/env/setup/recipes.js";

const targetSchema = z.enum([...capabilityIds, "node"]);
const answerSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("password"), value: z.string().min(1).max(512) }),
  z.object({ kind: z.literal("native") }), z.object({ kind: z.literal("manual") }),
  z.object({ kind: z.literal("done") }), z.object({ kind: z.literal("skip") }),
  z.object({ kind: z.literal("defer") }), z.object({ kind: z.literal("cancel") }),
]);

export interface SetupControllerDeps {
  send: (message: unknown) => void;
  /** Called when an operation ends so cached capabilities are re-detected. */
  onFinished: () => void;
  target?: Target;
  store?: SetupOperationStore;
  run?: StepRunner;
  probe?: AsyncCommandProbe;
  detect?: () => Promise<CapabilityReport>;
}

export function createSetupController(deps: SetupControllerDeps) {
  const target = deps.target ?? localTarget();
  const store = deps.store ?? new SetupOperationStore();
  const probe = deps.probe ?? defaultAsyncProbe;
  const detect = deps.detect ?? (() => detectCapabilities({ probe }));
  const plans = new Map<string, SetupPlan>();
  const live = new Map<string, AbortController>();
  const asks = new Map<string, { operationId: string; request: AskRequest; resolve: (answer: AskAnswer) => void }>();

  const emit = (operationId: string) => (event: SetupEvent) =>
    deps.send({ event: "environment.setup", data: { operationId, ...event } });

  async function nativeDialog(): Promise<boolean> {
    if (target.kind !== "local" || targetPlatform(target) !== "linux") return false;
    if (!process.env["DISPLAY"] && !process.env["WAYLAND_DISPLAY"]) return false;
    return (await probe("pkexec", ["--version"])).kind === "ok";
  }

  function run(operation: SetupOperation, after?: (done: SetupOperation) => void): { operationId: string } {
    if (live.size) throw new Error("Já existe uma configuração em andamento. Aguarde ou cancele.");
    const controller = new AbortController();
    live.set(operation.id, controller);
    const send = emit(operation.id);
    void (async () => {
      try {
        const done = await applySetup(operation, {
          target, store, probe, detect, run: deps.run ?? defaultRunner, interaction: "desktop", emit: send, signal: controller.signal,
          nativeDialog: await nativeDialog(),
          ask: (askId, setupTarget, request) => new Promise((resolve) => {
            asks.set(askId, { operationId: operation.id, request, resolve });
            send({ type: "ask", askId, target: setupTarget, request });
          }),
        });
        after?.(done);
      } catch (error) {
        operation.status = "failed";
        store.save(operation);
        send({ type: "done", operation });
        process.stderr.write(`[gatewright] setup error: ${error instanceof Error ? error.message : String(error)}\n`);
      } finally {
        live.delete(operation.id);
        for (const [askId, pending] of asks) if (pending.operationId === operation.id) asks.delete(askId);
        deps.onFinished();
      }
    })();
    return { operationId: operation.id };
  }

  const operation = (id: string) => {
    const found = store.get(id);
    if (!found) throw new Error("Operação não encontrada.");
    return found;
  };

  return {
    async plan(params: unknown): Promise<SetupPlan> {
      const { select, choices, ollamaModel } = z.object({
        select: z.array(z.enum(capabilityIds)).optional(),
        ollamaModel: z.string().trim().min(1).max(130).optional(),
        choices: z.record(z.string(), z.string()).optional(),
      }).parse(params ?? {});
      const [report, managers] = await Promise.all([detect(), detectManagers(probe, targetPlatform(target))]);
      const plan = planSetup({ target, report, managers, ...(select ? { select } : {}), ...(ollamaModel ? { ollamaModel } : {}), ...(choices ? { choices: choices as Partial<Record<SetupTarget, string>> } : {}) });
      if (plans.size >= 20) plans.clear();
      plans.set(plan.revision, plan);
      return plan;
    },

    apply(params: unknown) {
      const { revision } = z.object({ revision: z.string().min(1) }).parse(params);
      const plan = plans.get(revision);
      if (!plan) throw new Error("O plano mudou ou expirou. Revise o plano de novo antes de aplicar.");
      if (!plan.items.some((item) => item.status === "install")) throw new Error("Nada para instalar neste plano.");
      plans.delete(revision);
      return run(newOperation(plan, "install", new Date().toISOString()));
    },

    /** Remove only what an operation installed itself (AUTO-11). */
    remove(params: unknown) {
      const { operationId, target: setupTarget } = z.object({ operationId: z.string(), target: targetSchema }).parse(params);
      const source = operation(operationId);
      const owned = source.owned.find((entry) => entry.target === setupTarget);
      if (!owned) throw new Error("Esta operação não instalou esse item. O Gatewright só remove o que ele mesmo instalou.");
      const recipe = recipeById(owned.recipeId);
      if (!recipe?.uninstall?.length) throw new Error("Não há remoção automática para esta receita. Remova pelo gerenciador do sistema.");
      const item = source.items.find((entry) => entry.target === setupTarget)!;
      const plan: SetupPlan = { env: source.env, platform: targetPlatform(target), revision: `${source.revision}-remove`, needsAdmin: false, needsRestart: false,
        items: [{ target: setupTarget, label: item.label, status: "install", recipe: viewRecipe(recipe), alternatives: [] }] };
      return run(newOperation(plan, "remove", new Date().toISOString()), (done) => {
        // Ownership leaves the source only once the removal is verified.
        if (!done.items.every((entry) => entry.status === "succeeded")) return;
        source.owned = source.owned.filter((entry) => entry.target !== setupTarget);
        store.save(source);
      });
    },

    answer(params: unknown) {
      const { askId, answer } = z.object({ askId: z.string(), answer: answerSchema }).parse(params);
      const pending = asks.get(askId);
      if (!pending) throw new Error("Esta pergunta já foi respondida ou a operação terminou.");
      asks.delete(askId);
      pending.resolve(answer as AskAnswer);
      return null;
    },

    cancel(params: unknown) {
      const { operationId } = z.object({ operationId: z.string() }).parse(params);
      live.get(operationId)?.abort();
      for (const [askId, pending] of asks) if (pending.operationId === operationId) { asks.delete(askId); pending.resolve({ kind: "cancel" }); }
      return null;
    },

    /** The command behind an open question — for "Abrir terminal" in the main process. */
    command(params: unknown): { command: string } {
      const { askId } = z.object({ askId: z.string() }).parse(params);
      const pending = asks.get(askId);
      if (!pending) throw new Error("Esta pergunta já foi respondida ou a operação terminou.");
      return { command: pending.request.command };
    },

    async verify(params: unknown) {
      const { operationId } = z.object({ operationId: z.string() }).parse(params);
      if (live.has(operationId)) throw new Error("A operação ainda está em andamento.");
      const verified = await verifyOperation(operation(operationId), { detect, probe, store });
      deps.onFinished();
      return verified;
    },

    list: () => store.list().slice(0, 30),
    get: (id: string) => store.get(id),
    attention: () => store.list().filter((op) => needsAttention(op, new Set(live.keys()))),
    busy: () => live.size > 0,
  };
}

export type SetupController = ReturnType<typeof createSetupController>;
