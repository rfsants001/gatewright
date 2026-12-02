import { describe, expect, it } from "vitest";
import { formatPlan, parseSetupArgs } from "./environment.js";
import { planSetup } from "../core/env/setup/plan.js";
import { capabilityIds } from "../core/env/capabilities.js";

describe("gate env setup", () => {
  it("parses --only with host short names and --yes", () => {
    expect(parseSetupArgs(["--only", "git,codex", "--yes"])).toEqual({ only: ["git", "host.codex"], yes: true });
    expect(parseSetupArgs([])).toEqual({ yes: false });
    expect(parseSetupArgs(["--only", "kubectl"])).toHaveProperty("error");
  });

  it("prints every command, its origin and the person's actions before asking", () => {
    const plan = planSetup({ target: { kind: "local", platform: "linux" }, managers: new Set(["apt", "script"]),
      report: { env: "local", checkedAt: "t", items: capabilityIds.map((id) => ({ id, label: id, status: id === "git" || id === "host.claude-code" ? "missing" : "ok" })) } });
    const text = formatPlan(plan);
    expect(text).toContain("$ (admin) DEBIAN_FRONTEND=noninteractive apt-get install -y git");
    expect(text).toContain("origem: https://claude.ai/install.sh");
    expect(text).toContain("depois, sua ação: Faça login no Claude Code → claude");
  });
});
