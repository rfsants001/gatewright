// CAP-04 — gates keep protecting without git. Payload-only gates (secret-guard) still
// deny; git-backed gates (proportion) fail open instead of blocking on a missing tool.
// The "why" is surfaced once in the desktop Ambiente screen (feature gate.proportion
// unavailable), not repeated on every hook.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runHook } from "./run-hook.js";
import { proportionGate } from "../gates/proportion-gate.js";

describe("gates without git on PATH", () => {
  let repo: string;
  let emptyBin: string;
  let savedPath: string | undefined;

  beforeEach(() => {
    repo = mkdtempSync(join(tmpdir(), "gw-nogit-"));
    execFileSync("git", ["init", "-q"], { cwd: repo });
    // A big uncommitted change that would trip the gate if git were available.
    for (let i = 0; i < 40; i++) writeFileSync(join(repo, `f${i}.txt`), "x\n");
    emptyBin = mkdtempSync(join(tmpdir(), "gw-nogit-bin-"));
    savedPath = process.env["PATH"];
    process.env["PATH"] = emptyBin;
  });

  afterEach(() => {
    process.env["PATH"] = savedPath;
    rmSync(repo, { recursive: true, force: true });
    rmSync(emptyBin, { recursive: true, force: true });
  });

  it("secret-guard still denies reading .env", () => {
    const out = runHook(JSON.stringify({ hook_event_name: "PreToolUse", tool_name: "Read", tool_input: { file_path: ".env" }, session_id: "nogit-1", cwd: repo }));
    expect(JSON.parse(out.stdout).hookSpecificOutput.permissionDecision).toBe("deny");
  });

  it("proportion-gate fails open, even when enforcing", () => {
    expect(proportionGate({ maxFiles: 1, enforce: true }).check({ event: "stop", cwd: repo }).kind).toBe("allow");
  });

  it("a Stop hook never blocks the agent because git is missing", () => {
    const out = runHook(JSON.stringify({ hook_event_name: "Stop", session_id: "nogit-2", cwd: repo }));
    expect(out.exitCode).toBe(0);
    expect(out.stdout).not.toMatch(/"decision"\s*:\s*"block"/);
  });
});
