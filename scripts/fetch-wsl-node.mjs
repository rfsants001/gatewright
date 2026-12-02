#!/usr/bin/env node
// Download the Linux Node binary that the Windows installer carries into WSL distros
// (WSL-04). Picks the newest release of the major in .nvmrc (or NODE_VERSION), checks
// its SHA-256 against the official SHASUMS256.txt and writes build/wsl-runtime/node.
// Run on the Windows release job before electron-builder.

import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = new URL("../", import.meta.url);
const out = new URL("build/wsl-runtime/", root);
const major = readFileSync(new URL(".nvmrc", root), "utf8").trim().replace(/^v/, "").split(".")[0];

async function fetchOk(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
  return response;
}

let version = process.env.NODE_VERSION?.replace(/^v/, "");
if (!version) {
  const releases = await (await fetchOk("https://nodejs.org/dist/index.json")).json();
  version = releases.find((release) => release.version.startsWith(`v${major}.`) && release.files.includes("linux-x64"))?.version.slice(1);
  if (!version) throw new Error(`No Node ${major}.x release for linux-x64.`);
}
const name = `node-v${version}-linux-x64.tar.gz`;
const base = `https://nodejs.org/dist/v${version}/`;
const sums = await (await fetchOk(`${base}SHASUMS256.txt`)).text();
const expected = sums.split("\n").find((line) => line.endsWith(`  ${name}`))?.split(/\s+/)[0];
if (!expected) throw new Error(`${name} is not listed in SHASUMS256.txt`);

const archive = Buffer.from(await (await fetchOk(`${base}${name}`)).arrayBuffer());
const actual = createHash("sha256").update(archive).digest("hex");
if (actual !== expected) throw new Error(`Checksum mismatch for ${name}: ${actual} != ${expected}`);

const work = mkdtempSync(join(tmpdir(), "gw-node-"));
try {
  const file = join(work, name);
  writeFileSync(file, archive);
  execFileSync("tar", ["-xzf", file, "-C", work, `node-v${version}-linux-x64/bin/node`], { stdio: "inherit" });
  mkdirSync(out, { recursive: true });
  copyFileSync(join(work, `node-v${version}-linux-x64`, "bin", "node"), new URL("node", out));
  chmodSync(new URL("node", out), 0o755);
  writeFileSync(new URL("NODE_VERSION", out), `${version}\n`);
  console.log(`WSL runtime: Node ${version} (sha256 ${actual.slice(0, 12)}…) → build/wsl-runtime/node`);
} finally {
  rmSync(work, { recursive: true, force: true });
}
