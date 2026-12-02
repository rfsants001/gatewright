import { describe, expect, it } from "vitest";
import { capabilityIds, capabilityStatus, detectCapabilities, type AsyncCommandProbe, type ProbeOutcome } from "./capabilities.js";

const fixed = () => new Date("2026-12-01T12:00:00.000Z");

function probeFrom(table: Record<string, ProbeOutcome>): AsyncCommandProbe {
  return async (bin) => table[bin] ?? { kind: "absent" };
}

describe("detectCapabilities", () => {
  it("reports every capability, once, for the environment it ran in", async () => {
    const report = await detectCapabilities({ probe: probeFrom({}), now: fixed, env: "wsl:Ubuntu" });
    expect(report.env).toBe("wsl:Ubuntu");
    expect(report.checkedAt).toBe("2026-12-01T12:00:00.000Z");
    expect(report.items.map((item) => item.id).sort()).toEqual(capabilityIds.filter((id) => id !== "wsl").sort());
  });

  it("reports WSL only on a Windows host, ok when a distro exists", async () => {
    const withDistro = await detectCapabilities({ probe: probeFrom({}), now: fixed, platform: "win32",
      wsl: async () => ({ installed: true, distros: [{ name: "Ubuntu" }] }) });
    expect(withDistro.items.find((item) => item.id === "wsl")).toMatchObject({ status: "ok", detail: "Ubuntu" });
    const empty = await detectCapabilities({ probe: probeFrom({}), now: fixed, platform: "win32",
      wsl: async () => ({ installed: true, distros: [] }) });
    expect(empty.items.find((item) => item.id === "wsl")).toMatchObject({ status: "missing", detail: "Nenhuma distro instalada." });
    const linux = await detectCapabilities({ probe: probeFrom({}), now: fixed, platform: "linux" });
    expect(linux.items.some((item) => item.id === "wsl")).toBe(false);
  });

  it("marks a present binary ok with its version", async () => {
    const report = await detectCapabilities({ probe: probeFrom({ git: { kind: "ok", output: "git version 2.47.1" } }), now: fixed });
    expect(report.items.find((item) => item.id === "git")).toMatchObject({ status: "ok", version: "2.47.1" });
  });

  it("marks an absent binary missing with a fix", async () => {
    const report = await detectCapabilities({ probe: probeFrom({}), now: fixed });
    const git = report.items.find((item) => item.id === "git")!;
    expect(git.status).toBe("missing");
    expect(git.fix).toMatch(/Git/);
  });

  it("never reports a failing probe as missing — a timeout is unknown", async () => {
    const report = await detectCapabilities({ probe: probeFrom({ docker: { kind: "unknown", detail: "timeout" } }), now: fixed });
    expect(report.items.find((item) => item.id === "docker")).toMatchObject({ status: "unknown", detail: "timeout" });
  });

  it("degrades a throwing probe to unknown instead of throwing", async () => {
    const report = await detectCapabilities({ probe: async () => { throw new Error("boom"); }, now: fixed });
    expect(report.items.every((item) => item.status === "unknown")).toBe(true);
  });

  it("tries the next candidate when the first is absent (python3 → python)", async () => {
    const report = await detectCapabilities({ probe: probeFrom({ python: { kind: "ok", output: "Python 3.12.4" } }), now: fixed });
    expect(capabilityStatus(report, "python")).toBe("ok");
    expect(report.items.find((item) => item.id === "python")?.version).toBe("3.12.4");
  });

  it("uses the real probe without throwing for a binary that does not exist", async () => {
    const { defaultAsyncProbe } = await import("./capabilities.js");
    await expect(defaultAsyncProbe("gatewright-definitely-not-installed", [])).resolves.toEqual({ kind: "absent" });
  });
});
