#!/usr/bin/env node
// Pack the app files a WSL distro needs into build/wsl-runtime/app.tar.gz (WSL-04).
// Copying ~12k small files from C:\ into a distro crosses the 9P bridge one file at a
// time and takes minutes; reading one archive and extracting it on the Linux side takes
// seconds.
//
// Production dependencies are installed fresh from package-lock.json (npm ci --omit=dev)
// instead of being picked out of the local node_modules, whose layout (npm, pnpm, links)
// can hide transitive packages. Before writing the archive, it is extracted and a real
// bridge is started from it; the pack fails if the bridge doesn't answer.
//
// Usage: node scripts/pack-wsl-runtime.mjs [appRoot] [outFile]   (after `npm run build`)

import { execSync, execFileSync, spawn } from "node:child_process";
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, renameSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repo = fileURLToPath(new URL("../", import.meta.url));
const root = resolve(process.argv[2] ?? repo);
const out = resolve(process.argv[3] ?? join(repo, "build", "wsl-runtime", "app.tar.gz"));
if (!existsSync(join(root, "dist", "cli", "gate.js"))) throw new Error(`Build first: ${join(root, "dist", "cli", "gate.js")} is missing.`);

const work = mkdtempSync(join(tmpdir(), "gw-pack-"));
try {
  const stage = join(work, "app");
  mkdirSync(stage);
  for (const file of ["package.json", "package-lock.json"]) copyFileSync(join(root, file), join(stage, file));
  console.log("WSL runtime: installing production dependencies from package-lock.json…");
  execSync("npm ci --omit=dev --ignore-scripts --no-audit --no-fund", { cwd: stage, stdio: "inherit" });

  // App files from the build next to the fresh dependencies, then one archive (GNU tar and bsdtar alike).
  const appEntries = ["dist", "skills", "scripts/jev"].filter((entry) => existsSync(join(root, entry)));
  for (const entry of appEntries) cpSync(join(root, entry), join(stage, entry), { recursive: true, dereference: true });
  const partial = `${out}.partial`;
  mkdirSync(dirname(out), { recursive: true });
  execFileSync("tar", ["-czf", partial, "-C", stage, ...appEntries, "package.json", "node_modules"], { stdio: "inherit" });

  // Prove the archive is self-contained: extract it and start a bridge from it.
  const check = join(work, "check");
  mkdirSync(check);
  execFileSync("tar", ["-xzf", partial, "-C", check], { stdio: "inherit" });
  await new Promise((done, fail) => {
    const child = spawn(process.execPath, [join(check, "dist", "cli", "gate.js"), "bridge"], {
      cwd: check, stdio: ["pipe", "pipe", "pipe"],
      env: { ...process.env, GATEWRIGHT_HOME: join(work, "home"), GATEWRIGHT_PROJECTS: join(work, "home", "projects.json") },
    });
    let output = "", errors = "";
    const timer = setTimeout(() => { child.kill(); fail(new Error(`Packed bridge did not answer.\n${errors}`)); }, 60_000);
    child.stderr.on("data", (chunk) => { errors += chunk; });
    child.stdout.on("data", (chunk) => {
      output += chunk;
      if (!output.includes("\n")) return;
      clearTimeout(timer);
      child.kill();
      const reply = JSON.parse(output.split("\n")[0]);
      reply.result?.report?.items ? done() : fail(new Error(`Packed bridge answered without a report: ${output}`));
    });
    child.on("exit", (code) => { if (!output) { clearTimeout(timer); fail(new Error(`Packed bridge exited (${code}).\n${errors}`)); } });
    child.stdin.write(`${JSON.stringify({ id: 1, method: "environment.report" })}\n`);
  });
  renameSync(partial, out);
  console.log(`WSL runtime: app → ${relative(repo, out) || out} (${(statSync(out).size / 1e6).toFixed(1)} MB), bridge verified`);
} finally {
  rmSync(work, { recursive: true, force: true });
}
