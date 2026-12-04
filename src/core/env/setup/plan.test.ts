import { describe, expect, it } from "vitest";
import type { CapabilityId, CapabilityReport, CapabilityStatus } from "../capabilities.js";
import { capabilityIds } from "../capabilities.js";
import { detectManagers, planSetup } from "./plan.js";
import { recipes, type Manager } from "./recipes.js";
import type { Target } from "./executor.js";

function report(missing: CapabilityId[], other: Partial<Record<CapabilityId, CapabilityStatus>> = {}): CapabilityReport {
  return { env: "local", checkedAt: "2026-12-01T12:00:00.000Z",
    items: capabilityIds.map((id) => ({ id, label: id, status: other[id] ?? (missing.includes(id) ? "missing" : "ok") })) };
}
const linux: Target = { kind: "local", platform: "linux" };
const windows: Target = { kind: "local", platform: "win32" };
const mac: Target = { kind: "local", platform: "darwin" };
const m = (...managers: Manager[]) => new Set(managers);

describe("recipes", () => {
  it("have unique ids and only use the shell of their platform", () => {
    expect(new Set(recipes.map((r) => r.id)).size).toBe(recipes.length);
    for (const recipe of recipes) for (const step of [...recipe.steps, ...(recipe.uninstall ?? [])])
      expect(step.shell).toBe(recipe.platform === "win32" ? "powershell" : "sh");
  });

  it("cover every capability on each desktop platform", () => {
    for (const platform of ["win32", "linux", "darwin"] as const)
      for (const id of capabilityIds.filter((id) => id !== "wsl" || platform === "win32"))
        expect(recipes.some((r) => r.target === id && r.platform === platform), `${id}@${platform}`).toBe(true);
  });

  it("never pipe a download to a shell without naming the official source", () => {
    for (const recipe of recipes.filter((r) => r.steps.some((s) => /\|\s*(ba)?sh|\|\s*iex/.test(s.script))))
      expect(recipe.steps.map((s) => s.script).join(" ")).toContain(new URL(recipe.source).host);
  });
});

describe("planSetup", () => {
  it("plans only what is missing by default", () => {
    const plan = planSetup({ target: linux, report: report(["git"]), managers: m("apt", "script", "npm") });
    expect(plan.items.map((i) => [i.target, i.status, i.recipe?.id])).toEqual([["git", "install", "git-apt"]]);
    expect(plan.needsAdmin).toBe(true);
  });

  it("marks an already installed selection as skip (idempotent)", () => {
    const plan = planSetup({ target: linux, report: report([]), managers: m("apt"), select: ["git"] });
    expect(plan.items[0]).toMatchObject({ status: "skip" });
  });

  it("prefers user scope, then the package manager, and lists the rest as alternatives", () => {
    const plan = planSetup({ target: windows, report: report(["python", "host.claude-code"]), managers: m("winget", "script", "npm") });
    expect(plan.items.find((i) => i.target === "python")?.recipe).toMatchObject({ id: "python-winget", userScope: true, admin: false });
    const claude = plan.items.find((i) => i.target === "host.claude-code")!;
    expect(claude.recipe?.id).toBe("claude-code-official-win");
    expect(claude.alternatives.map((a) => a.id)).toContain("host.claude-code-npm-win");
    expect(claude.recipe?.after[0]?.command).toBe("claude");
  });

  it("honours an explicit choice among the alternatives", () => {
    const plan = planSetup({ target: windows, report: report(["host.claude-code"]), managers: m("winget", "script", "npm"),
      choices: { "host.claude-code": "host.claude-code-npm-win" } });
    expect(plan.items[0]?.recipe?.id).toBe("host.claude-code-npm-win");
  });

  it("adds Node first when an npm recipe is chosen and npm is missing", () => {
    const plan = planSetup({ target: linux, report: report(["host.codex"]), managers: m("dnf", "script") });
    expect(plan.items.map((i) => [i.target, i.recipe?.id, i.prerequisite ?? false])).toEqual([
      ["node", "node-dnf", true], ["host.codex", "host.codex-npm-linux", false],
    ]);
  });

  it("installs npm hosts in the user's home on POSIX (no sudo)", () => {
    const plan = planSetup({ target: mac, report: report(["host.gemini"]), managers: m("brew", "npm", "script") });
    expect(plan.items[0]?.recipe).toMatchObject({ admin: false });
    expect(plan.items[0]?.recipe?.steps[0]?.script).toContain('--prefix "$HOME/.local"');
  });

  it("puts restart-requiring installs last", () => {
    const plan = planSetup({ target: windows, report: report(["docker", "git"]), managers: m("winget", "script") });
    expect(plan.items.map((i) => i.target)).toEqual(["git", "docker"]);
    expect(plan.needsRestart).toBe(true);
  });

  it("says when there is no recipe for the environment", () => {
    const plan = planSetup({ target: linux, report: report(["git"]), managers: m() });
    expect(plan.items[0]).toMatchObject({ status: "unsupported" });
  });

  it("plans a WSL distro with Linux recipes", () => {
    const plan = planSetup({ target: { kind: "wsl", distro: "Ubuntu" }, report: report(["git"]), managers: m("apt") });
    expect(plan).toMatchObject({ env: "wsl:Ubuntu", platform: "linux" });
    expect(plan.items[0]?.recipe?.id).toBe("git-apt");
  });

  it("binds the revision to the scripts that will run", () => {
    const a = planSetup({ target: linux, report: report(["git"]), managers: m("apt") });
    const b = planSetup({ target: linux, report: report(["git"]), managers: m("dnf") });
    expect(a.revision).not.toBe(b.revision);
    expect(planSetup({ target: linux, report: report(["git"]), managers: m("apt") }).revision).toBe(a.revision);
  });
});

describe("detectManagers", () => {
  it("finds installers by probing them", async () => {
    const found = await detectManagers(async (bin) => bin === "apt-get" || bin === "curl" ? { kind: "ok", output: "1" } : { kind: "absent" }, "linux");
    expect([...found].sort()).toEqual(["apt", "script"]);
    expect([...await detectManagers(async () => ({ kind: "absent" }), "win32")]).toEqual(["script"]);
  });
});

describe("planSetup: ollama pull (JV-04)", () => {
  it("adds `ollama pull <model>` as the last, reviewable step of the install", () => {
    const plan = planSetup({ target: linux, report: report(["ollama"]), managers: m("script"), select: ["ollama"], ollamaModel: "qwen2.5:7b" });
    const item = plan.items[0]!;
    expect(item).toMatchObject({ status: "install", model: "qwen2.5:7b" });
    expect(item.recipe!.steps.map((step) => step.script)).toEqual(["curl -fsSL https://ollama.com/install.sh | sh", "ollama pull qwen2.5:7b"]);
  });

  it("only downloads the model when Ollama is already installed", () => {
    const plan = planSetup({ target: windows, report: report([]), managers: m("winget"), select: ["ollama"], ollamaModel: "llama3.2:3b" });
    expect(plan.items[0]).toMatchObject({ status: "install", modelOnly: true });
    expect(plan.items[0]!.recipe!.steps.map((step) => [step.shell, step.script])).toEqual([["powershell", "ollama pull llama3.2:3b"]]);
  });

  it("changes the revision with the model and refuses names that could reach a shell", () => {
    const input = { target: linux, report: report(["ollama"]), managers: m("script"), select: ["ollama" as const] };
    expect(planSetup({ ...input, ollamaModel: "a:1b" }).revision).not.toBe(planSetup({ ...input, ollamaModel: "b:1b" }).revision);
    expect(() => planSetup({ ...input, ollamaModel: "x; rm -rf ~" })).toThrow();
  });

  it("without a model the plan is unchanged", () => {
    const plan = planSetup({ target: linux, report: report(["ollama"]), managers: m("script"), select: ["ollama"] });
    expect(plan.items[0]!.recipe!.steps).toHaveLength(1);
  });
});
