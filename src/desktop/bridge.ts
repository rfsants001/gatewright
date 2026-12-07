import { workContext } from "../core/project-setup/context.js";
import { complete as completeSetupPrompt } from "../app/providers.js";
import { projectSetup } from "../core/project-setup/service.js";
import { createInterface } from "node:readline";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { basename, join } from "node:path";
import { lstatSync, readFileSync, readlinkSync, realpathSync, statSync } from "node:fs";
import { z } from "zod";
import { ProjectRegistry } from "../core/project/registry.js";
import { defaultEngineRegistry } from "../core/engine/default-registry.js";
import { ensureGateMcpConfig } from "../core/engine/gate-mcp-config.js";
import { type EngineAdapter, type RunContext } from "../core/engine/types.js";
import { openRunJournal } from "../core/engine/run-journal.js";
import { startRun, type RunHandle } from "../core/engine/runner.js";
import { listRunHistory } from "../core/run/history.js";
import { codexReadiness } from "../app/codex.js";
import { aggregateUsage } from "../core/run/usage.js";
import { FlowEngine, replayFlow, type FlowInput } from "../core/flow/flow.js";
import { buildSddFlow } from "../core/flow/sdd-flow.js";
import {
  openFlowJournal, appendStart, appendRun, appendAnswers, appendTerminal,
  readEntries,
  FLOW_START_TYPE, FLOW_TERMINAL_TYPE, FLOW_RUN_TYPE, FLOW_ANSWERS_TYPE,
  type FlowStartEntry,
} from "../core/flow/flow-journal.js";
import { Journal } from "../core/journal/journal.js";
import { stripQuestions } from "../core/flow/questions.js";
import { buildSkillsSystemPrompt } from "../core/skills/gate-catalog.js";
import { buildPluginPrompt } from "../core/plugins/brief.js";
import { agentSchema, composeAgent, projectAgents, projectSkills, saveAgent, updateAgent, deleteAgent } from "../core/skills/agents.js";
import { listSkills, skillDetail } from "../core/skills/skills-query.js";
import { integrationName, managedMcpReady, managedMcpServers } from "../core/integrations/managed-mcp.js";
import { ConfigStore } from "../core/config/config-store.js";
import { FileArtifactStore } from "../core/artifact-store/artifact-store.js";
import { applyTerminal, planRevision, planTerminal, terminalConfigStatus, terminalHosts } from "../app/terminal.js";
import { testGatewrightMcp, testManagedMcp } from "../app/integration-diagnostics.js";
import { providerAdapter, providers, providerSchema, saveProvider, type Provider } from "../app/providers.js";
import { completeViaCli, isCliCompletionId } from "../app/cli-completion.js";
import { ambiguousGithubIntent, applyChange, changeRevision, describeChange, githubCheckoutSource, integrationIntent, recipeSchema, recognizedChange, resolveDirectIntegration, resolveRecipe, skillChangeSchema, type Change } from "../app/customize.js";
import { resolveGit } from "../core/plugins/sources/git.js";
import { fetchReadme, githubRepos } from "../core/integrations/known-tools.js";
import { applyIntegration, proposeIntegration, type CompleteFn } from "../core/integrations/configure.js";
import { listOperations, operationSnapshot } from "../core/integrations/operations.js";
import { listPending } from "../core/pending/projection.js";
import { integrationRevision, readHealth, recordHealthAttempt } from "../core/integrations/health.js";

import { inspectOperation, recoverOperation } from "../core/integrations/recovery.js";
import { generateCodeMap, getCodeMap, readMapFile } from "../core/codemap/map.js";
import { captureMode, memoryCapture } from "../core/memory/capture.js";
import { MemoryStore, memoryInput, memoryRef } from "../core/memory/store.js";
import { detectCapabilities, type CapabilityReport } from "../core/env/capabilities.js";
import { availabilityMap, featureCatalog } from "../core/env/features.js";
import { errorReply, translateGitError } from "../core/env/unavailable.js";
import { createSetupController } from "./environment-setup.js";
import { sweepStaleStaging } from "../core/plugins/install.js";
import { createPluginsBridge } from "./plugins-bridge.js";
import { listModels } from "../app/models.js";
import { jevModels, jevSave, jevStatus, jevTest } from "../app/jev-panel.js";

const requestSchema = z.object({ id: z.number(), method: z.string(), params: z.unknown().optional() });
const projectPath = z.object({ cwd: z.string().min(1) });
const hostRequest = projectPath.extend({ host: z.enum(terminalHosts) });

export async function serveDesktop(): Promise<void> {
  const registry = defaultEngineRegistry();
  const projects = new ProjectRegistry();
  const config = new ConfigStore(new FileArtifactStore());
  const active = new Map<string, RunHandle>();
  const proposals = new Map<string, { cwd: string; change: Change }>();
  const reviews = new Map<string, { cwd: string; runId: string }>();
  const inFlight = new Set<string>(); // revision lock — prevents concurrent apply of same proposal
  let selected: string | undefined;
  let applying = false;
  let flow: {
    cwd: string; adapter: EngineAdapter; model?: string; agentPrompt?: string; runContext?: RunContext; engine: FlowEngine;
    journal: Journal;
    pending?: { token: string; text: string; runId: string; revision: string };
  } | undefined;
  type AskPayload = { token: string; title: string; questions: unknown[]; output: string; diff: string };
  type ResumableFlow =
    | { title: string; atKind: "ask"; pendingAsk: true; ask: AskPayload }
    | { title: string; atKind: "ask"; pendingAsk: false }
    | { title: string; atKind: "run" };
  const send = (value: unknown) => process.stdout.write(JSON.stringify(value) + "\n");
  // Capabilities are probed once and reused by every snapshot; "Verificar de novo" refreshes.
  let capabilities: Promise<CapabilityReport> | undefined;
  async function environment(refresh = false) {
    if (refresh || !capabilities) capabilities = detectCapabilities();
    const report = await capabilities;
    return { report, features: availabilityMap(report), catalog: featureCatalog(report), operations: setup.list().slice(0, 5) };
  }
  const modelCache = new Map<string, { at: number; list: Awaited<ReturnType<typeof listModels>> }>();
  const plugins = createPluginsBridge({ proposals, busy: () => active.size > 0 || flow !== undefined || applying });
  const setup = createSetupController({ send, onFinished: () => { capabilities = undefined; } });
  // Probe once at startup, in the background, so the first snapshot doesn't wait for it.
  capabilities = detectCapabilities();
  // Remove plugin staging folders left by proposals that were never applied (older than 1 h).
  try { sweepStaleStaging(); } catch { /* best effort: never block the bridge */ }

  function assertProject(value: unknown): string {
    const { cwd } = projectPath.parse(value);
    if (cwd !== selected) throw new Error("Abra o projeto antes de usar esta ação.");
    return cwd;
  }

  function review(cwd: string, runId: string) {
    const git = (args: string[]) => {
      try {
        return execFileSync("git", args, { cwd, encoding: "utf8", timeout: 5000, maxBuffer: 8 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] });
      } catch (error) {
        throw translateGitError(error, "Revisão de diff");
      }
    };
    const status = git(["status", "--short", "--untracked-files=all"]);
    const untracked = git(["ls-files", "--others", "--exclude-standard", "-z"]).split("\0").filter((name) => name && !name.startsWith(".gatewright/"));
    // New files are shown in full while they fit; anything large, binary or a link is
    // listed by name and size instead of blocking the whole review. Each one is still
    // fingerprinted, so changing it after review requires a fresh review.
    let shown = 0;
    const newFiles = untracked.map((name) => {
      const file = join(cwd, name);
      const info = lstatSync(file);
      if (info.isSymbolicLink()) {
        const target = readlinkSync(file);
        return { text: `Novo link: ${name} → ${target}`, hash: createHash("sha256").update(`link:${target}`).digest("hex") };
      }
      if (!info.isFile()) return { text: `Novo item: ${name} (não é um arquivo comum)`, hash: createHash("sha256").update(`other:${info.mode}`).digest("hex") };
      const content = info.size <= 64 * 1024 * 1024 ? readFileSync(file) : undefined;
      const hash = content ? createHash("sha256").update(content).digest("hex") : createHash("sha256").update(`${info.size}:${info.mtimeMs}`).digest("hex");
      const size = info.size >= 1024 * 1024 ? `${(info.size / 1024 / 1024).toFixed(1)} MB` : `${Math.ceil(info.size / 1024)} KB`;
      const omitted = (why: string) => ({ text: `Novo arquivo: ${name} (${size}, ${why}; abra no editor para conferir)`, hash });
      if (!content || info.size > 512 * 1024) return omitted("grande demais para exibir");
      if (content.includes(0)) return omitted("binário");
      if (shown + info.size > 4 * 1024 * 1024) return omitted("fora do limite de exibição desta revisão");
      shown += info.size;
      return { text: `Novo arquivo: ${name}\n${content.toString("utf8")}`, hash };
    });
    const diff = [git(["diff", "--binary", "--no-ext-diff", "--no-textconv", "HEAD", "--"]), ...newFiles.map((file) => file.text)].filter(Boolean).join("\n\n");
    const head = git(["rev-parse", "HEAD"]).trim();
    const journal = openRunJournal(cwd, runId).journal;
    const revision = createHash("sha256").update(JSON.stringify([cwd, runId, head, status, diff, newFiles.map((file) => file.hash), journal.head()])).digest("hex");
    return { revision, head, status, diff };
  }

  function start(cwd: string, adapter: EngineAdapter, prompt: string, model?: string, systemPrompt?: string, runContext?: RunContext) {
    const handle = startRun(adapter, {
      prompt, cwd, ...(runContext ? { runContext } : {}), mcpConfigPath: adapter.id === "claude-code" ? ensureGateMcpConfig(cwd) : "",
      ...(model ? { model } : {}), ...(systemPrompt ? { systemPrompt } : {}),
      ...(adapter.id === "claude-code" ? { contextDirs: config.resolve(cwd).linkedProjects ?? [] } : {}),
    }, {
      onEvent: ({ raw: _raw, ...event }) => send({ event: "run.log", cwd, data: event }),
      onState: (state) => send({ event: "run.state", cwd, data: state }),
    });
    active.set(handle.id, handle);
    void handle.done.then(() => active.delete(handle.id));
    return handle;
  }

  function pendingItems(cwd: string) {
    const environmentItems = setup.attention().map((op) => ({
      kind: "environment-operation" as const, entity: op.id, revision: op.updatedAt,
      title: `Configuração do ambiente: ${op.items.map((item) => item.label).join(", ")}`,
      action: op.status === "awaiting-restart" ? "Verificar após reiniciar" : "Ver e verificar",
      link: { view: "settings", id: op.id },
    }));
    return [...listPending(cwd).filter((item) =>
      !active.size || (item.kind !== "resumable-run" && item.kind !== "resumable-ask")), ...environmentItems];
  }

  function prepareReview(cwd: string, runId: string) {
    if (active.has(runId)) throw new Error("Aguarde o fim da execução antes de revisar.");
    const journal = openRunJournal(cwd, runId).journal;
    if (!journal.read().length) throw new Error("Execução não encontrada.");
    const snapshot = review(cwd, runId);
    if (reviews.size >= 20) reviews.clear();
    reviews.set(snapshot.revision, { cwd, runId });
    return snapshot;
  }

  function advance(current: NonNullable<typeof flow>, last?: { runId: string; text: string }): { runId?: string } {
    const directive = current.engine.peek();
    if (directive.type === "done") {
      appendTerminal(current.journal, "done");
      flow = undefined;
      send({ event: "flow.done", cwd: current.cwd, data: null });
      return {};
    }
    if (directive.type === "ask") {
      if (!last) throw new Error("Não há execução para revisar.");
      const snapshot = review(current.cwd, last.runId);
      const token = createHash("sha256").update(JSON.stringify([snapshot.revision, directive.step.id, directive.questions])).digest("hex");
      current.pending = { token, text: last.text, runId: last.runId, revision: snapshot.revision };
      send({ event: "flow.ask", cwd: current.cwd, data: { token, title: directive.step.title, questions: directive.questions, output: stripQuestions(last.text), diff: snapshot.diff } });
      return {};
    }
    const run = start(current.cwd, current.adapter, directive.prompt, current.model,
      current.agentPrompt ?? buildSkillsSystemPrompt([...projectSkills(current.cwd).values()]), current.runContext);
    void run.done.then((result) => {
      if (flow !== current) return;
      if (result.state !== "PASSED") {
        appendTerminal(current.journal, "stopped");
        flow = undefined;
        send({ event: "flow.error", cwd: current.cwd, data: "A etapa falhou ou foi cancelada. O fluxo foi interrompido." });
        return;
      }
      try {
        const runJournal = openRunJournal(current.cwd, run.id).journal;
        const output = runJournal.read().flatMap((entry) => {
          const payload = entry.payload as { kind?: string; text?: string };
          return entry.type === "ENGINE_EVENT" && (payload.kind === "assistant" || payload.kind === "result") && payload.text ? [payload.text] : [];
        }).join("\n");
        const runDirective = current.engine.peek();
        const stepId = runDirective.type !== "done" ? runDirective.step.id : run.id;
        current.engine.submitRun(output);
        appendRun(current.journal, { stepId, output, runId: run.id });
        const next = advance(current, { runId: run.id, text: output });
        if (next.runId) send({ event: "flow.run", cwd: current.cwd, data: next.runId });
      } catch (error) {
        appendTerminal(current.journal, "stopped");
        flow = undefined;
        send({ event: "flow.error", cwd: current.cwd, data: error instanceof Error ? error.message : String(error) });
      }
    });
    return { runId: run.id };
  }

  async function call(method: string, params: unknown): Promise<unknown> {
    if (method === "projects") return projects.list();
    if (method === "projects.register") {
      // Recorded by the desktop for a project opened in another environment (WSL): only the
      // registry entry, the folder is opened by that environment's own bridge.
      const entry = z.object({ path: z.string().min(1), name: z.string().min(1), env: z.string().regex(/^wsl:[^\\/:*?"<>|]+$/), location: z.string().startsWith("/") }).parse(params);
      projects.register({ ...entry, configuredAt: new Date().toISOString() });
      return projects.list();
    }
    if (method === "projects.remove") {
      // Forget a project from the global registry only — never touches the
      // project folder or its .gatewright config on disk.
      projects.remove(z.object({ path: z.string() }).parse(params).path);
      return projects.list();
    }
    if (method === "environment.report") {
      return environment(z.object({ refresh: z.boolean().optional() }).optional().parse(params)?.refresh === true);
    }
    switch (method) {
      case "environment.plan": return setup.plan(params);
      case "environment.apply": return setup.apply(params);
      case "environment.answer": return setup.answer(params);
      case "environment.cancel": return setup.cancel(params);
      case "environment.command": return setup.command(params);
      case "environment.verify": return setup.verify(params);
      case "environment.remove": return setup.remove(params);
      case "environment.operations": return setup.list();
    }
    if (method === "cancel") {
      active.get(z.object({ runId: z.string() }).parse(params).runId)?.cancel();
      return null;
    }
    if (applying) throw new Error("Aguarde a aplicação da integração.");
    if (method === "open") {
      if (active.size || flow) throw new Error("Encerre o trabalho atual antes de abrir outro projeto.");
      const cwd = realpathSync(projectPath.parse(params).cwd);
      if (!statSync(cwd).isDirectory()) throw new Error("Selecione uma pasta de projeto.");
      projects.register({ path: cwd, name: basename(cwd), configuredAt: new Date().toISOString() });
      selected = cwd;

      // ── FDR-004: attempt durable resume ───────────────────────────────────
      let resumableFlow: ResumableFlow | undefined;
      try {
        const flowJournal = openFlowJournal(cwd);
        const entries = readEntries(flowJournal);

        // Find the index of the LAST FLOW_START entry.
        let startIdx = -1;
        for (let i = entries.length - 1; i >= 0; i--) {
          const e = entries[i]!;
          if (e.type === FLOW_START_TYPE) { startIdx = i; break; }
        }

        if (startIdx !== -1) {
          const segment = entries.slice(startIdx);
          // If the segment contains a FLOW_TERMINAL → no resume.
          const hasTerminal = segment.some((e) => e.type === FLOW_TERMINAL_TYPE);
          if (!hasTerminal) {
            const startEntry = segment[0] as FlowStartEntry;
            const goal = startEntry.payload.goal;
            const engineId = startEntry.payload.engineId;
            const savedModel = startEntry.payload.model;

            // Build FlowInput[] from FLOW_RUN and FLOW_ANSWERS entries in order.
            const inputs: FlowInput[] = [];
            for (const e of segment.slice(1)) {
              if (e.type === FLOW_RUN_TYPE) {
                inputs.push({ kind: "run", stepId: e.payload.stepId, output: e.payload.output });
              } else if (e.type === FLOW_ANSWERS_TYPE) {
                inputs.push({ kind: "answers", stepId: e.payload.stepId, answers: e.payload.answers });
              }
            }

            const steps = buildSddFlow().filter((s) => s.id !== "confirm-ship" && s.id !== "ship");
            const res = replayFlow(steps, goal, inputs);

            if ("drift" in res) {
              appendTerminal(flowJournal, "version-mismatch");
            } else {
              const adapter = registry.get(engineId);
              const current: { cwd: string; adapter: EngineAdapter; model?: string; agentPrompt?: string; runContext?: RunContext; engine: FlowEngine; journal: Journal; pending?: { token: string; text: string; runId: string; revision: string } } = { cwd, adapter, engine: res.engine, journal: flowJournal };
              if (savedModel !== undefined) current.model = savedModel;
              if (typeof startEntry.payload.agentPrompt === "string") current.agentPrompt = startEntry.payload.agentPrompt;
              if (startEntry.payload.runContext) current.runContext = startEntry.payload.runContext;
              flow = current;

              const directive = current.engine.peek();
              if (directive.type === "done") {
                // Nothing to resume.
                flow = undefined;
              } else if (directive.type === "run") {
                resumableFlow = { title: directive.step.title, atKind: "run" };
              } else {
                // directive.type === "ask": recompute pending from the last FLOW_RUN in segment.
                let lastRunId: string | undefined;
                let lastRunOutput: string | undefined;
                for (let i = segment.length - 1; i >= 0; i--) {
                  const se = segment[i]!;
                  if (se.type === FLOW_RUN_TYPE) {
                    lastRunId = se.payload.runId;
                    lastRunOutput = se.payload.output;
                    break;
                  }
                }

                if (lastRunId && lastRunOutput !== undefined) {
                  try {
                    const snapshot = review(cwd, lastRunId);
                    const token = createHash("sha256")
                      .update(JSON.stringify([snapshot.revision, directive.step.id, directive.questions]))
                      .digest("hex");
                    current.pending = { token, text: lastRunOutput, runId: lastRunId, revision: snapshot.revision };
                    // P3-002: deliver ask payload in the open reply, NOT as an event.
                    // Live (non-recovered) flow.ask emissions in advance() remain unchanged.
                    const askPayload: AskPayload = { token, title: directive.step.title, questions: directive.questions, output: stripQuestions(lastRunOutput), diff: snapshot.diff };
                    resumableFlow = { title: directive.step.title, atKind: "ask", pendingAsk: true, ask: askPayload };
                  } catch {
                    // review() failed (repo changed/unreadable) — resume without pending ask.
                    resumableFlow = { title: directive.step.title, atKind: "ask", pendingAsk: false };
                  }
                } else {
                  // No runId available — can't revalidate; resume without pending ask.
                  resumableFlow = { title: directive.step.title, atKind: "ask", pendingAsk: false };
                }
              }
            }
          }
        }
      } catch (err) {
        process.stderr.write(`[gatewright] flow resume error: ${err instanceof Error ? err.message : String(err)}\n`);
      }

      return resumableFlow !== undefined ? { cwd, resumableFlow } : { cwd };
    }
    const cwd = assertProject(params);
    if (plugins.handles(method)) return plugins.call(method, params);
    if (method.startsWith("workContext.")) {
      const input = projectPath.extend({ entry: z.unknown().optional(), id: z.string().optional() }).parse(params);
      const context = workContext(cwd);
      switch (method) {
        case "workContext.read": return context.view();
        case "workContext.source": context.saveSource(input.entry); return context.view();
        case "workContext.delivery": context.saveDelivery(input.entry); return context.view();
        case "workContext.impact": return context.impact(input.id ?? "");
        case "workContext.retrieve": return context.retrieve(params);
        default: throw new Error("Ação desconhecida.");
      }
    }
    if (method.startsWith("projectSetup.")) {
      const input = projectPath.extend({
        goal: z.string().optional(), actions: z.unknown().optional(),
        providerId: z.string().optional(), id: z.uuid().optional(), revision: z.string().optional(), stepId: z.string().optional(),
      }).parse(params);
      const environmentId = process.platform + ":" + (process.env["WSL_DISTRO_NAME"] ?? "local");
      const service = projectSetup(cwd, environmentId, {
        detect: async () => ({ hosts: (await registry.detectAll())
          .filter(({ availability }) => availability.installed)
          .map(({ adapter }) => adapter.id) }),
        suggest: async (goal, inventory) => {
          const providerId = input.providerId ?? "";
          const instructions = "Return only a JSON array (maximum 8). Allowed: {kind:'plugin',id} for installed plugins, {kind:'host',host} for detected hosts, or {kind:'install-plugin',url} for explicit Git plugin sources, or {kind:'mcp',name,url} for exact URLs in the request. Return [] if unclear. Do not return commands.";
          const message = JSON.stringify({ goal, inventory });
          const host = providerId.startsWith("host:") ? providerId.slice(5) : "";
          const signal = AbortSignal.timeout(60_000);
          let result;
          if (isCliCompletionId(host)) result = await completeViaCli(host, message, signal, instructions);
          else {
            const provider = providers(cwd).find((entry) => entry.id === providerId);
            if (!provider) throw new Error("Selecione uma IA configurada para sugerir o plano.");
            result = await completeSetupPrompt(provider, message, signal, instructions);
          }
          const output = result.text.trim().replace(/^```(?:json)?\s*|\s*```$/gi, "");
          try { return JSON.parse(output) as unknown; }
          catch { throw new Error("A IA não retornou uma lista válida de capacidades."); }
        },
      });
      if (method === "projectSetup.inspect") return service.inspect();
      if (method === "projectSetup.status") return service.status();
      if (active.size || flow || applying) throw new Error("Encerre o trabalho atual antes de configurar o projeto.");
      applying = true;
      try {
        if (method === "projectSetup.plan") return await service.plan(input, !!input.providerId);
        if (!input.id) throw new Error("Abra um plano válido.");
        switch (method) {
          case "projectSetup.apply":
            if (!input.revision) throw new Error("Revise e aprove o plano no desktop.");
            return await service.run(input.id, input.revision);
          case "projectSetup.resume": return await service.run(input.id);
          case "projectSetup.refresh": return service.refresh(input.id);
          case "projectSetup.recheck": return await service.recheck(input.id);
          case "projectSetup.answer": return service.answer(input.id, input.stepId ?? "");
          case "projectSetup.cancel": return service.cancel(input.id);
          default: throw new Error("Ação desconhecida.");
        }
      } finally { applying = false; }
    }

    switch (method) {
      case "snapshot": {
        const catalog = projectSkills(cwd);
        const project = config.resolve(cwd);
        return {
        usage: aggregateUsage(cwd),
        linkedProjects: project.linkedProjects ?? [],
        skills: [...catalog.keys()].sort(),
        skillDetails: [...catalog.values()].map(({ frontmatter: { name, description } }) => ({ name, description })),
        agents: projectAgents(cwd),
        integrations: {
          mcp: Object.entries(managedMcpServers(cwd, false)).map(([name, server]) => ({
            name, type: server.type, ready: managedMcpReady(cwd, name, server),
            ...(server.type === "http" ? { url: server.url } : {}),
          })),
          packages: project.packages ?? [], jev: project.jev?.enabled === true,
        },
        providers: providers(cwd),
        hosts: (await registry.detectAll()).map(({ adapter, availability }) => ({
          id: adapter.id, name: adapter.name, installed: availability.installed, version: availability.version,
          hooks: true,
          configuration: terminalConfigStatus(cwd, z.enum(terminalHosts).parse(adapter.id)),
        })),
        operations: listOperations(cwd),
        environment: await environment(),
        };
      }
      case "models.list": {
        // Read from the tool/provider itself; cached briefly so switching back and forth is instant.
        const { engine, refresh } = projectPath.extend({ engine: z.string().min(1).max(200), refresh: z.boolean().optional() }).parse(params);
        const key = `${cwd}\0${engine}`, cached = modelCache.get(key);
        if (!refresh && cached && Date.now() - cached.at < 10 * 60_000) return cached.list;
        const list = await listModels(cwd, engine);
        if (modelCache.size > 50) modelCache.clear();
        modelCache.set(key, { at: Date.now(), list });
        return list;
      }
      case "jev.status": return jevStatus(cwd);
      case "jev.models": return jevModels(params);
      case "jev.save": return jevSave(cwd, params);
      case "jev.test": return jevTest(cwd, params);
      case "usage.get": {
        const { days } = projectPath.extend({ days: z.union([z.literal(7), z.literal(30)]).optional() }).parse(params);
        const since = days ? new Date(new Date().getFullYear(), new Date().getMonth(), new Date().getDate() - days + 1).getTime() : undefined;
        return aggregateUsage(cwd, new FileArtifactStore(), since === undefined ? {} : { since, until: Date.now() });
      }
      case "projectMap.get": return getCodeMap(cwd);
      case "projectMap.refresh": {
        const { generate } = projectPath.extend({ generate: z.boolean().default(false) }).parse(params);
        if (!generate) return { map: getCodeMap(cwd) };
        if (active.size || flow) throw new Error("Encerre a tarefa antes de indexar o projeto.");
        applying = true;
        try { return await generateCodeMap(cwd, (data) => send({ event: "integration.progress", cwd, data })); }
        finally { applying = false; }
      }
      case "projectMap.openFile": {
        const { path } = projectPath.extend({ path: z.string().min(1).max(1000), reveal: z.boolean().optional() }).parse(params);
        return readMapFile(cwd, path);
      }
      case "memory.captureSettings": {
        const { mode } = projectPath.extend({ mode: captureMode.optional() }).parse(params);
        const capture = memoryCapture(cwd);
        return mode === undefined ? capture.mode() : capture.configure(mode);
      }
      case "memory.captureApprove": {
        const { ref } = projectPath.extend({ ref: memoryRef }).parse(params);
        return new MemoryStore(cwd).approveCapture(ref);
      }
      case "memory.list": {
        const opts = projectPath.extend({ includeUser: z.boolean().optional(), query: z.string().optional(), runId: z.string().optional(), includePending: z.boolean().optional() }).parse(params);
        return new MemoryStore(cwd).list({ ...opts, includePending: opts.includePending ?? false });
      }
      case "memory.upsert": {
        const { record } = projectPath.extend({ record: memoryInput }).parse(params);
        return new MemoryStore(cwd).upsert(record);
      }
      case "memory.delete": {
        const { ref } = projectPath.extend({ ref: memoryRef }).parse(params);
        new MemoryStore(cwd).delete(ref); return null;
      }
      case "memory.resolve": {
        const { refs, agentId, runId } = projectPath.extend({ refs: z.array(memoryRef).max(32), agentId: z.string().optional(), runId: z.string().optional() }).parse(params);
        const agent = agentId ? projectAgents(cwd).find((item) => item.id === agentId) : undefined;
        if (agentId && !agent) throw new Error("Agente indisponível neste projeto.");
        return new MemoryStore(cwd).resolve(refs, { ...(agentId ? { agentId } : {}), ...(runId ? { runId } : {}), ...(agent ? { basePrompt: composeAgent(cwd, agent) } : {}) });
      }
      case "run.list": return listRunHistory(cwd);
      case "run.detail": {
        const { runId } = projectPath.extend({ runId: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/) }).parse(params);
        const journal = openRunJournal(cwd, runId).journal;
        if (!journal.verify().ok) throw new Error("Histórico da tarefa inválido.");
        return { runId, context: journal.read().find((event) => event.type === "RUN_CONTEXT")?.payload ?? null,
          events: journal.read().slice(-300) };
      }
      case "terminal.preview": {
        const { host } = hostRequest.parse(params);
        const plans = planTerminal(cwd, host);
        return { revision: planRevision(plans), changes: plans.map(({ path, action, summary, blocked, preview }) => ({ path, action, summary, blocked, preview })) };
      }
      case "terminal.test": {
        const { host } = hostRequest.parse(params);
        if (host === "codex") return codexReadiness(cwd);
        return { ready: terminalConfigStatus(cwd, host) === "configured", message: "Confira também a autenticação no host." };
      }
      case "terminal.apply": {
        const { host, revision } = hostRequest.extend({ revision: z.string() }).parse(params);
        applyTerminal(cwd, host, revision);
        return null;
      }
      case "provider.save": {
        const { provider } = projectPath.extend({ provider: providerSchema }).parse(params);
        saveProvider(cwd, provider);
        return null;
      }
      case "integration.test": {
        const { name } = projectPath.extend({ name: z.union([z.literal("gatewright"), integrationName]) }).parse(params);
        if (name === "gatewright") {
          // Self-test: health recording does not apply (no managed server entry for gatewright itself).
          return testGatewrightMcp(cwd);
        }
        const servers = managedMcpServers(cwd, false);
        if (!Object.hasOwn(servers, name)) throw new Error("O MCP não está registrado neste projeto.");
        const t0 = performance.now();
        const diagnostic = await testManagedMcp(cwd, name);
        const latencyMs = "latencyMs" in diagnostic ? diagnostic.latencyMs : Math.round(performance.now() - t0);
        const checkedRevision = integrationRevision(cwd, name);
        if ("errorCode" in diagnostic) {
          recordHealthAttempt(cwd, name, { verification: "failed", errorCode: diagnostic.errorCode, checkedRevision });
        } else {
          recordHealthAttempt(cwd, name, { verification: "passed", latencyMs, checkedRevision });
        }
        const health = readHealth(cwd, name);
        return { ...diagnostic, ...health };
      }
      case "skill.save": {
        const { skill } = projectPath.extend({ skill: skillChangeSchema }).parse(params);
        if (projectSkills(cwd).has(skill.name)) throw new Error("Já existe uma skill com esse nome.");
        await applyChange(cwd, skill, changeRevision(cwd, skill));
        return null;
      }
      case "agent.preview":
      case "agent.save": {
        const { agent } = projectPath.extend({ agent: agentSchema }).parse(params);
        if (method === "agent.preview") return { instructions: composeAgent(cwd, agent) };
        saveAgent(cwd, agent);
        return null;
      }
      case "agent.update": {
        const { agent } = projectPath.extend({ agent: agentSchema }).parse(params);
        updateAgent(cwd, agent);
        return null;
      }
      case "agent.delete": {
        const { id } = projectPath.extend({ id: z.string().min(1) }).parse(params);
        deleteAgent(cwd, id);
        return null;
      }
      case "skills.list": {
        const { query, category, origin } = projectPath.extend({
          query: z.string().optional(),
          category: z.string().optional(),
          origin: z.enum(["bundled", "project"]).optional(),
        }).parse(params);
        const filter: { query?: string; category?: string; origin?: "bundled" | "project" } = {};
        if (query !== undefined) filter.query = query;
        if (category !== undefined) filter.category = category;
        if (origin !== undefined) filter.origin = origin;
        return listSkills(cwd, filter);
      }
      case "skills.detail": {
        const { name } = projectPath.extend({ name: z.string().min(1) }).parse(params);
        return skillDetail(cwd, name);
      }
      case "customize.propose": {
        const { providerId, model, prompt, reference: given, intent, name } = projectPath.extend({
          providerId: z.string().default(""), model: z.string().optional(), prompt: z.string().trim().min(1).max(4000),
          reference: z.string().trim().max(12_000).optional(), intent: integrationIntent.default("auto"), name: z.string().trim().optional(),
        }).parse(params);
        function stage(change: Change, notes: string[] = []) {
          const revision = changeRevision(cwd, change);
          if (proposals.size >= 20) proposals.clear();
          proposals.set(revision, { cwd, change });
          const plan = describeChange(cwd, change);
          return { revision, change, plan: { ...plan, steps: [...notes, ...plan.steps] } };
        }
        const failure = (phase: "source" | "provider", error: unknown) => ({
          phase, message: error instanceof Error ? error.message : String(error),
        });
        let gitSource: Awaited<ReturnType<typeof resolveGit>> | undefined;
        let reference = given;
        try {
          if (intent === "plugin") return { pluginInput: githubCheckoutSource(prompt) };
          if (intent !== "auto") return stage(await resolveDirectIntegration(intent, prompt, name));
          const known = await recognizedChange(`${prompt}\n${given ?? ""}`);
          if (known) return stage(known.change, known.notes);
          if (ambiguousGithubIntent(prompt) && !given)
            return { choices: ["checkout", "plugin", "mcp"], message: "Para esse link, escolha o que deseja configurar." };
          const repo = githubRepos(prompt)[0];
          if (repo) {
            gitSource = await resolveGit(repo.readme ? githubCheckoutSource(`${repo.url}/blob/${repo.readme.ref}/${repo.readme.name}`) : repo.url);
            reference ||= await fetchReadme(repo, undefined, undefined, gitSource.commit);
          }
        } catch (error) { return failure("source", error); }
        try {
          const hostId = providerId.startsWith("host:") ? providerId.slice("host:".length) : null;
          let provider: Provider;
          let complete: CompleteFn | undefined;
          if (hostId) {
            if (!isCliCompletionId(hostId)) throw new Error("Esta IA não pode gerar propostas.");
            provider = { id: "cli", endpoint: "https://cli.local/v1", model: hostId };
            complete = (_p, input, signal, systemPrompt) => completeViaCli(hostId, input, signal, systemPrompt);
          } else {
            const found = providers(cwd).find((entry) => entry.id === providerId);
            if (!found) throw new Error("Selecione uma IA configurada ou escolha um tipo de integração direto.");
            provider = found;
          }
          const proposed = await proposeIntegration({ cwd, provider, spec: { kind: "mcp", endpoint: "local", intent: prompt }, prompt,
            ...(hostId ? {} : model ? { model } : {}), ...(complete ? { complete } : {}), ...(reference ? { reference } : {}), ...(gitSource ? { gitSource } : {}) });
          if ("message" in proposed) return { ...proposed, phase: "provider" as const };
          return stage(proposed.change);
        } catch (error) { return failure("provider", error); }
      }
      case "customize.build": {
        // Structured path: build a deterministic recipe straight from typed fields,
        // no LLM. Shares the proposals map + review/apply flow with customize.propose.
        const { recipe } = projectPath.extend({ recipe: recipeSchema }).parse(params);
        const { change, notes } = await resolveRecipe(recipe);
        const revision = changeRevision(cwd, change);
        if (proposals.size >= 20) proposals.clear();
        proposals.set(revision, { cwd, change });
        const plan = describeChange(cwd, change);
        return { revision, change, plan: { ...plan, steps: [...notes, ...plan.steps] } };
      }
      case "customize.apply": {
        const { revision } = projectPath.extend({ revision: z.string() }).parse(params);
        const proposal = proposals.get(revision);
        if (!proposal || proposal.cwd !== cwd) throw new Error("A proposta expirou. Gere uma nova proposta.");
        if (active.size || flow) throw new Error("Encerre a tarefa antes de aplicar uma integração.");
        // P2-002: revision lock — reject concurrent apply of the same revision.
        if (inFlight.has(revision)) throw new Error("Esta proposta já está sendo aplicada.");
        inFlight.add(revision);
        applying = true;

        try {
          const result = await applyIntegration({ cwd, change: proposal.change, revision,
            progress: (data) => send({ event: "integration.progress", cwd, data: { ...data, revision, recipeKind: proposal.change.kind } }) });
          proposals.delete(revision);
          return result;
        } finally {
          applying = false;
          inFlight.delete(revision);
        }
      }
      case "integration.operation.inspect": {
        const { operationId } = projectPath.extend({ operationId: z.string().min(1) }).parse(params);
        const { config: _config, ...inspection } = await inspectOperation(cwd, operationId);
        return inspection;
      }
      case "integration.operation.recover": {
        const { operationId, action, revision } = projectPath.extend({ operationId: z.string().min(1), action: z.enum(["reconcile", "cleanup"]), revision: z.string() }).parse(params);
        if (active.size || flow) throw new Error("Encerre a tarefa antes de recuperar a instalação.");
        applying = true;
        try { return await recoverOperation(cwd, operationId, action, revision); }
        finally { applying = false; }
      }
      case "integration.operation.get": {
        const { operationId } = projectPath.extend({ operationId: z.string().min(1) }).parse(params);
        return operationSnapshot(cwd, operationId);
      }
      case "review": {
        const { runId } = projectPath.extend({ runId: z.uuid().or(z.string().regex(/^run-[a-f0-9-]{36}$/)) }).parse(params);
        return prepareReview(cwd, runId);
      }
      case "review.decide": {
        const { revision, approved } = projectPath.extend({ revision: z.string(), approved: z.boolean() }).parse(params);
        const pending = reviews.get(revision);
        if (!pending || pending.cwd !== cwd || review(cwd, pending.runId).revision !== revision) {
          throw new Error("A revisão mudou. Abra o diff novamente antes de decidir.");
        }
        openRunJournal(cwd, pending.runId).journal.append({
          type: "DESKTOP_REVIEW", at: new Date().toISOString(), payload: { revision, approved },
        });
        reviews.delete(revision);
        return null;
      }
      case "flow.answer": {
        const { token, answers } = projectPath.extend({ token: z.string(), answers: z.record(z.string(), z.union([z.string(), z.boolean(), z.array(z.string())])) }).parse(params);
        const current = flow;
        const pending = current?.pending;
        if (!current || current.cwd !== cwd || !pending || pending.token !== token) throw new Error("Esta revisão já foi encerrada.");
        if (review(cwd, pending.runId).revision !== pending.revision) {
          const next = advance(current, { runId: pending.runId, text: pending.text });
          return next;
        }
        const directive = current.engine.peek();
        if (directive.type !== "ask" || directive.questions.some((question) => !Object.hasOwn(answers, question.id)
          || (question.type === "confirm" && typeof answers[question.id] !== "boolean"))) throw new Error("Responda às perguntas para continuar.");
        openRunJournal(cwd, pending.runId).journal.append({
          type: "DESKTOP_FLOW_DECISION", at: new Date().toISOString(), payload: { token, answers },
        });
        delete current.pending;
        const askStepId = directive.step.id;
        const next = current.engine.submitAnswers(answers);
        appendAnswers(current.journal, { stepId: askStepId, answers });
        if (next.type === "done" && next.aborted) {
          appendTerminal(current.journal, "aborted");
          flow = undefined;
          send({ event: "flow.done", cwd, data: "Revisão recusada. O fluxo foi encerrado." });
          return {};
        }
        return advance(current, { runId: pending.runId, text: pending.text });
      }
      case "flow.stop":
        if (flow?.cwd === cwd) {
          appendTerminal(flow.journal, "stopped");
          flow = undefined;
          for (const handle of active.values()) handle.cancel();
          send({ event: "flow.done", cwd, data: "Fluxo encerrado." });
        }
        return null;
      case "run":
      case "flow.start": {
        const { engine, model, prompt, agentId, memories } = projectPath.extend({
          engine: z.string(), model: z.string().optional(), prompt: z.string().trim().min(1).max(48_000), agentId: z.string().optional(), memories: z.array(memoryRef).max(32).default([]),
        }).parse(params);
        if (active.size || flow) throw new Error("Aguarde ou encerre o trabalho atual antes de iniciar outro.");
        const provider = providers(cwd).find((entry) => `provider:${entry.id}` === engine);
        const adapter = provider ? providerAdapter(provider) : registry.get(engine);
        const agent = agentId ? projectAgents(cwd).find((item) => item.id === agentId) : undefined;
        if (agentId && !agent) throw new Error("O agente não está disponível neste projeto.");
        const basePrompt = agent ? composeAgent(cwd, agent) : method === "flow.start" ? buildSkillsSystemPrompt([...projectSkills(cwd).values()]) : "";
        const memorySnapshot = new MemoryStore(cwd).resolve(memories, { ...(agentId ? { agentId } : {}), basePrompt });
        // Orchestration skill + plugin brief (OR-03a). Added after the memory budget so it never eats it.
        const pluginPrompt = provider ? { text: "", revision: "", pluginIds: [] } : buildPluginPrompt(cwd); // API providers have no tools to orchestrate
        const agentPrompt = [basePrompt, memorySnapshot.text, pluginPrompt.text].filter(Boolean).join("\n\n");
        const runContext: RunContext = { ...(agentId ? { agentId } : {}),
          ...(pluginPrompt.pluginIds.length ? { plugins: pluginPrompt.pluginIds, pluginBriefRevision: pluginPrompt.revision } : {}), ...(provider ? { providerId: provider.id } : {}),
          integrationIds: provider ? [] : [...new Set([...Object.keys(managedMcpServers(cwd)), ...(config.resolve(cwd).modules ?? []).filter((module) => module.enabled && module.kind !== "mcp").map((module) => module.id)])], attributionSource: "run-start", integrationMeaning: "enabled-context", memorySnapshot };
        if (method === "run") return { runId: start(cwd, adapter, prompt, model, agentPrompt, runContext).id };
        if (provider) throw new Error("Escolha um agente de terminal para executar o fluxo com ferramentas.");
        const steps = buildSddFlow().filter((step) => step.id !== "confirm-ship" && step.id !== "ship");
        const flowJournal = openFlowJournal(cwd);
        const payload = { ...(model ? { model } : {}), ...(agentPrompt ? { agentPrompt } : {}), runContext };
        const current = { cwd, adapter, ...payload, engine: new FlowEngine(steps, prompt), journal: flowJournal };
        flow = current;
        appendStart(flowJournal, { goal: prompt, flowKind: "sdd", engineId: engine, ...payload });
        try { return advance(current); }
        catch (error) { flow = undefined; throw error; }
      }
      case "flow.resume": {
        const current = flow;
        if (!current || current.cwd !== cwd) throw new Error("Nenhum fluxo para retomar.");
        if (active.size) throw new Error("O fluxo já tem uma execução em andamento.");
        const directive = current.engine.peek();
        if (directive.type !== "run") throw new Error("Nenhum fluxo para retomar.");
        const next = advance(current);
        if (next.runId) send({ event: "flow.run", cwd, data: next.runId });
        return next;
      }
      case "pending.list": {
        return pendingItems(cwd);
      }
      case "pending.open": {
        const { kind, entity, revision } = projectPath.extend({
          kind: z.enum(["review", "resumable-run", "resumable-ask", "integration-failure", "environment-operation"]),
          entity: z.string().min(1), revision: z.string().min(1),
        }).parse(params);
        const item = pendingItems(cwd).find((entry) =>
          entry.kind === kind && entry.entity === entity && entry.revision === revision);
        if (!item) throw new Error("A pendência mudou. Atualize a lista antes de continuar.");
        if (kind === "review") return { kind, runId: entity, review: prepareReview(cwd, entity) };
        if (kind === "environment-operation") return { kind, operation: await setup.verify({ operationId: entity }) };
        if (kind === "integration-failure") {
          const operation = operationSnapshot(cwd, entity);
          if (!operation) throw new Error("A operação mudou. Atualize a lista antes de continuar.");
          return { kind, operation };
        }
        const current = flow;
        if (!current || current.cwd !== cwd) throw new Error("Reabra o projeto para recuperar o fluxo.");
        const directive = current.engine.peek();
        if (directive.type === "done") throw new Error("O fluxo já foi encerrado.");
        if (directive.type === "ask") {
          const pending = current.pending;
          if (!pending) throw new Error("A revisão não foi recuperada. Encerre ou reabra o fluxo.");
          const next = advance(current, { runId: pending.runId, text: pending.text });
          return { kind, title: directive.step.title, ...next };
        }
        return { kind, title: directive.step.title };
      }
      default: throw new Error("Ação desconhecida.");
    }
  }

  const input = createInterface({ input: process.stdin, crlfDelay: Infinity });
  for await (const line of input) {
    let decoded: unknown;
    try { decoded = JSON.parse(line); } catch { continue; }
    const request = requestSchema.safeParse(decoded);
    if (!request.success) continue;
    const { id, method, params } = request.data;
    void call(method, params).then(
      (result) => send({ id, result }),
      (error: unknown) => send({ id, ...errorReply(error) }),
    );
  }
  for (const handle of active.values()) handle.cancel();
}
