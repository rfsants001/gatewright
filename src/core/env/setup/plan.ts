// Setup planner (AUTO-02/03/04). Turns "what's missing" into a reviewable plan: one
// chosen recipe per capability (with the alternatives listed), prerequisites first,
// restart-requiring recipes last, and a revision bound to the exact scripts. Nothing
// here executes anything.

import { createHash } from "node:crypto";
import { capabilityInfo, type AsyncCommandProbe, type CapabilityId, type CapabilityReport } from "../capabilities.js";
import { targetId, targetPlatform, type Target } from "./executor.js";
import { itemSteps, ollamaModelPattern, recipes, type Manager, type Recipe, type RecipePlatform, type SetupTarget } from "./recipes.js";

const managerOrder: Manager[] = ["winget", "brew", "apt", "dnf", "script", "npm"];

/** Which installers exist in the target. "script" means the official installers can run. */
export async function detectManagers(probe: AsyncCommandProbe, platform: NodeJS.Platform): Promise<Set<Manager>> {
  const checks: [Manager, string][] = platform === "win32"
    ? [["winget", "winget"], ["npm", "npm"]]
    : [["brew", "brew"], ["apt", "apt-get"], ["dnf", "dnf"], ["npm", "npm"], ["script", "curl"]];
  const found = new Set<Manager>(platform === "win32" ? ["script"] : []);
  await Promise.all(checks.map(async ([manager, bin]) => {
    if ((await probe(bin, ["--version"])).kind === "ok") found.add(manager);
  }));
  return found;
}

export interface RecipeView {
  id: string;
  label: string;
  source: string;
  manager: Manager;
  userScope: boolean;
  admin: boolean;
  restart: boolean;
  steps: { label: string; shell: string; script: string; admin: boolean }[];
  after: { label: string; command: string }[];
}

export interface PlanItem {
  target: SetupTarget;
  label: string;
  /** install: will run · skip: already there · unsupported: no recipe for this environment. */
  status: "install" | "skip" | "unsupported";
  reason?: string;
  recipe?: RecipeView;
  alternatives: Pick<RecipeView, "id" | "label" | "userScope" | "admin">[];
  /** Ollama only: model to download (`ollama pull`) as the last step. */
  model?: string;
  /** Ollama already installed: the plan only downloads the model. */
  modelOnly?: boolean;
  /** Added because another item needs it. */
  prerequisite?: boolean;
}

export interface SetupPlan {
  env: string;
  platform: NodeJS.Platform;
  revision: string;
  items: PlanItem[];
  needsAdmin: boolean;
  needsRestart: boolean;
}

export interface PlanInput {
  target: Target;
  report: CapabilityReport;
  managers: Set<Manager>;
  /** Capabilities to set up; defaults to every missing one. */
  select?: CapabilityId[];
  /** Override the preferred recipe per target. */
  choices?: Partial<Record<SetupTarget, string>>;
  /** JV-04: model for the `ollama pull` step of the ollama item (installs or, if present, only downloads). */
  ollamaModel?: string;
}

export function viewRecipe(recipe: Recipe, extra: { model?: string; modelOnly?: boolean } = {}): RecipeView {
  const steps = itemSteps(recipe, extra);
  return {
    id: recipe.id, label: recipe.label, source: recipe.source, manager: recipe.manager, userScope: recipe.userScope,
    admin: steps.some((step) => step.admin === true), restart: recipe.restart === true && !extra.modelOnly,
    steps: steps.map((step) => ({ label: step.label, shell: step.shell, script: step.script, admin: step.admin === true })),
    after: extra.modelOnly ? [] : recipe.after ?? [],
  };
}

const targetLabel = (target: SetupTarget) => target === "node" ? "Node.js e npm" : capabilityInfo(target).label;

function candidates(target: SetupTarget, platform: RecipePlatform, managers: Set<Manager>, npmComing: boolean): Recipe[] {
  return recipes
    .filter((recipe) => recipe.target === target && recipe.platform === platform)
    .filter((recipe) => managers.has(recipe.manager) || (recipe.manager === "npm" && npmComing))
    .sort((a, b) => Number(b.userScope) - Number(a.userScope) || managerOrder.indexOf(a.manager) - managerOrder.indexOf(b.manager));
}

export function planSetup(input: PlanInput): SetupPlan {
  const platform = targetPlatform(input.target);
  const recipePlatform = (["win32", "linux", "darwin"] as const).find((p) => p === platform);
  const statusOf = (id: CapabilityId) => input.report.items.find((item) => item.id === id)?.status ?? "unknown";
  const wanted = input.select ?? input.report.items.filter((item) => item.status === "missing" || item.status === "outdated").map((item) => item.id);
  const nodeAvailable = input.managers.has("npm");
  const nodeRecipes = recipePlatform ? candidates("node", recipePlatform, input.managers, false) : [];

  const pick = (target: SetupTarget, pool: Recipe[]) =>
    pool.find((recipe) => recipe.id === input.choices?.[target]) ?? pool[0];

  const model = input.ollamaModel?.trim() || undefined;
  if (model && !ollamaModelPattern.test(model)) throw new Error(`Nome de modelo inválido para o Ollama: "${model}".`);
  const items: PlanItem[] = [];
  let needsNode = false;
  for (const capability of wanted) {
    const label = targetLabel(capability);
    const status = statusOf(capability);
    if (status === "ok" && capability === "ollama" && model && recipePlatform) {
      // Already installed: the plan only downloads the model, with the same reviewable step.
      const any = recipes.find((recipe) => recipe.target === "ollama" && recipe.platform === recipePlatform);
      if (any) { items.push({ target: capability, label, status: "install", model, modelOnly: true, reason: "Ollama já instalado: só baixa o modelo.", recipe: viewRecipe(any, { model, modelOnly: true }), alternatives: [] }); continue; }
    }
    if (status === "ok") { items.push({ target: capability, label, status: "skip", reason: "Já instalado.", alternatives: [] }); continue; }
    const pool = recipePlatform ? candidates(capability, recipePlatform, input.managers, nodeAvailable || nodeRecipes.length > 0) : [];
    const chosen = pick(capability, pool);
    if (!chosen) {
      items.push({ target: capability, label, status: "unsupported", reason: "Não há receita automática para este ambiente. Use o \"como liberar\".", alternatives: [] });
      continue;
    }
    if (chosen.needs?.includes("node") && !nodeAvailable) needsNode = true;
    const withModel = capability === "ollama" && model ? { model } : {};
    items.push({ target: capability, label, status: "install", ...withModel, recipe: viewRecipe(chosen, withModel),
      alternatives: pool.filter((recipe) => recipe.id !== chosen.id).map((recipe) => {
        const view = viewRecipe(recipe);
        return { id: view.id, label: view.label, userScope: view.userScope, admin: view.admin };
      }) });
  }
  if (needsNode) {
    const chosen = pick("node", nodeRecipes)!;
    items.unshift({ target: "node", label: targetLabel("node"), status: "install", prerequisite: true, recipe: viewRecipe(chosen),
      alternatives: nodeRecipes.filter((recipe) => recipe.id !== chosen.id).map((recipe) => ({ id: recipe.id, label: recipe.label, userScope: recipe.userScope, admin: viewRecipe(recipe).admin })) });
  }
  // Restart-requiring installs go last so everything else finishes first (AUTO-09).
  items.sort((a, b) => Number(a.recipe?.restart === true) - Number(b.recipe?.restart === true));

  const install = items.filter((item) => item.status === "install");
  const env = targetId(input.target);
  const revision = createHash("sha256").update(JSON.stringify([env, input.report.checkedAt,
    install.map((item) => [item.target, item.recipe!.id, item.recipe!.steps.map((step) => step.script)])])).digest("hex").slice(0, 32);
  return {
    env, platform, revision, items,
    needsAdmin: install.some((item) => item.recipe!.admin),
    needsRestart: install.some((item) => item.recipe!.restart),
  };
}
