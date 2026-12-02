// `gate env` (report) and `gate env setup` (AUTO-13) — the same plan/apply engine as the
// desktop, driven from a terminal: sudo asks on the person's own terminal, manual and
// login steps print the command and wait for Enter.

import { createInterface } from "node:readline/promises";
import { capabilityIds, defaultAsyncProbe, detectCapabilities, type CapabilityId } from "../core/env/capabilities.js";
import { featureCatalog } from "../core/env/features.js";
import { defaultRunner, localTarget, targetPlatform } from "../core/env/setup/executor.js";
import { detectManagers, planSetup, type SetupPlan } from "../core/env/setup/plan.js";
import { applySetup, newOperation, type AskAnswer, type AskRequest } from "../core/env/setup/apply.js";
import { SetupOperationStore, type SetupOperation } from "../core/env/setup/operations.js";

const statusText = { ok: "ok", missing: "falta", outdated: "desatualizado", unknown: "não verificado" } as const;

export interface EnvIo {
  out: (text: string) => void;
  prompt?: (question: string) => Promise<string>;
  interactive: boolean;
}

function stdio(): EnvIo {
  const interactive = process.stdin.isTTY === true && process.stdout.isTTY === true;
  return {
    out: (text) => process.stdout.write(text),
    interactive,
    ...(interactive ? {
      prompt: async (question: string) => {
        const rl = createInterface({ input: process.stdin, output: process.stdout });
        try { return await rl.question(question); } finally { rl.close(); }
      },
    } : {}),
  };
}

export async function envReport(io: EnvIo = stdio()): Promise<number> {
  const report = await detectCapabilities();
  io.out(`Ambiente: ${report.env}\n\n`);
  for (const item of report.items)
    io.out(`  ${item.label.padEnd(12)} ${statusText[item.status].padEnd(16)} ${item.version ?? ""}${item.status !== "ok" && item.fix ? `\n  ${"".padEnd(12)} → ${item.fix}` : ""}\n`);
  const off = featureCatalog(report).filter((feature) => !feature.availability.available);
  io.out(off.length ? `\nIndisponível: ${off.map((feature) => feature.label).join(" · ")}\nRode \`gate env setup\` para configurar.\n` : "\nTudo disponível.\n");
  return 0;
}

export function formatPlan(plan: SetupPlan): string {
  const lines = [`Plano para ${plan.env} (revisão ${plan.revision.slice(0, 12)})`, ""];
  for (const item of plan.items) {
    if (item.status !== "install") { lines.push(`  · ${item.label}: ${item.reason}`); continue; }
    const recipe = item.recipe!;
    const tags = [recipe.userScope ? "sem administrador" : "", recipe.admin ? "pede administrador" : "", recipe.restart ? "exige reinício" : "", item.prerequisite ? "pré-requisito" : ""].filter(Boolean);
    lines.push(`  + ${item.label} — ${recipe.label}${tags.length ? ` [${tags.join(", ")}]` : ""}`, `    origem: ${recipe.source}`);
    for (const step of recipe.steps) lines.push(`    $ ${step.admin ? "(admin) " : ""}${step.script}`);
    for (const action of recipe.after) lines.push(`    depois, sua ação: ${action.label} → ${action.command}`);
  }
  return `${lines.join("\n")}\n`;
}

export function parseSetupArgs(args: string[]): { only?: CapabilityId[]; yes: boolean } | { error: string } {
  const yes = args.includes("--yes") || args.includes("-y");
  const index = args.indexOf("--only");
  if (index === -1) return { yes };
  const list = (args[index + 1] ?? "").split(",").map((entry) => entry.trim()).filter(Boolean)
    .map((entry) => (["claude-code", "codex", "gemini", "opencode"].includes(entry) ? `host.${entry}` : entry));
  const unknown = list.filter((entry) => !(capabilityIds as readonly string[]).includes(entry));
  if (!list.length || unknown.length) return { error: `--only aceita: ${capabilityIds.map((id) => id.replace(/^host\./, "")).join(", ")}` };
  return { only: list as CapabilityId[], yes };
}

export async function envSetup(args: string[], io: EnvIo = stdio()): Promise<number> {
  const parsed = parseSetupArgs(args);
  if ("error" in parsed) { io.out(`gate env setup: ${parsed.error}\n`); return 2; }
  const target = localTarget();
  const [report, managers] = await Promise.all([detectCapabilities(), detectManagers(defaultAsyncProbe, targetPlatform(target))]);
  const plan = planSetup({ target, report, managers, ...(parsed.only ? { select: parsed.only } : {}) });
  io.out(formatPlan(plan));
  if (!plan.items.some((item) => item.status === "install")) { io.out("\nNada para instalar.\n"); return 0; }
  if (!parsed.yes) {
    if (!io.prompt) { io.out("\nSem terminal interativo: confirme com --yes.\n"); return 2; }
    if (!/^(s|sim|y|yes)$/i.test((await io.prompt("\nAplicar este plano? [s/N] ")).trim())) { io.out("Nada foi alterado.\n"); return 1; }
  }

  const ask = async (_id: string, _target: string, request: AskRequest): Promise<AskAnswer> => {
    if (!io.prompt) return { kind: "defer" };
    const what = request.kind === "action" ? `Sua ação: ${request.label}` : "Rode no seu terminal";
    io.out(`\n${what}:\n  ${request.command.split("\n").join("\n  ")}\n`);
    const reply = (await io.prompt("Enter quando terminar (p = pular): ")).trim().toLowerCase();
    return reply === "p" ? { kind: request.kind === "action" ? "skip" : "cancel" } : { kind: "done" };
  };
  const operation: SetupOperation = await applySetup(newOperation(plan, "install", new Date().toISOString()), {
    target, run: defaultRunner, probe: defaultAsyncProbe, detect: () => detectCapabilities(), store: new SetupOperationStore(),
    interaction: io.interactive ? "cli" : "mcp", ask,
    emit: (event) => { if (event.type === "output") io.out(event.chunk); },
  });
  io.out("\nResultado:\n");
  for (const item of operation.items) io.out(`  ${item.label}: ${item.status}${item.reason ? ` — ${item.reason}` : ""}\n`);
  return operation.status === "succeeded" ? 0 : 1;
}

export async function runEnvCommand(argv: string[]): Promise<number> {
  if (argv[0] === "setup") return envSetup(argv.slice(1));
  if (argv.length && argv[0] !== "report") {
    process.stderr.write("Uso: gate env [setup [--only git,python,...] [--yes]]\n");
    return 2;
  }
  return envReport();
}
