// npm plugin source: resolves an exact version from the registry, downloads the tarball,
// VERIFIES its integrity (sha512/384/256 SRI or the legacy sha1 shasum) and extracts it with
// `tar`. Never runs `npm install` nor any lifecycle script: the package is only unpacked.

import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const NAME_RE = /^(?:@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*$/;
export const NPM_VERSION_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
const MAX_TARBALL = 50 * 1024 * 1024;
const DEFAULT_REGISTRY = "https://registry.npmjs.org";

export interface NpmOptions {
  /** Injectable for tests; defaults to the global `fetch`. */
  fetch?: typeof fetch;
  registryUrl?: string;
}

export interface NpmResolved {
  name: string;
  version: string;
  tarball: string;
  integrity?: string;
  shasum?: string;
  /** Executables the version declares (`bin`), by name; for MCP recipes. */
  bins?: string[];
}

export const isNpmInput = (input: string): boolean => input.trim().startsWith("npm:");

/** `npm:name`, `npm:@scope/name`, optionally `@<exact|^range|~range>`. */
export function parseNpmInput(input: string): { name: string; spec?: string } {
  let text = input.trim();
  if (text.startsWith("npm:")) text = text.slice(4).trim();
  const at = text.lastIndexOf("@");
  const name = at > 0 ? text.slice(0, at) : text;
  const spec = at > 0 ? text.slice(at + 1).trim() : undefined;
  if (!NAME_RE.test(name)) throw new Error(`Nome de pacote npm inválido: "${name}".`);
  if (spec !== undefined && !spec) throw new Error("Versão vazia depois do @.");
  return { name, ...(spec ? { spec } : {}) };
}

type Triple = [number, number, number];
const triple = (v: string): Triple => {
  const [a, b, c] = v.split(/[-+]/)[0]!.split(".").map(Number);
  return [a!, b!, c!];
};
const cmpV = (a: Triple, b: Triple): number => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];

/** Highest version satisfying an exact spec, `^x.y.z` or `~x.y.z` (prereleases are skipped for ranges). */
export function pickVersion(versions: string[], spec: string): string | undefined {
  if (NPM_VERSION_RE.test(spec)) return versions.includes(spec) ? spec : undefined;
  const m = /^([\^~])(\d+)\.(\d+)\.(\d+)$/.exec(spec);
  if (!m) throw new Error(`Faixa de versão não suportada: "${spec}". Use uma versão exata, ^x.y.z ou ~x.y.z.`);
  const [, op, a, b, c] = m;
  const low: Triple = [Number(a), Number(b), Number(c)];
  let high: Triple;
  if (op === "~") high = [low[0], low[1] + 1, 0];
  else if (low[0] > 0) high = [low[0] + 1, 0, 0];
  else if (low[1] > 0) high = [0, low[1] + 1, 0];
  else high = [0, 0, low[2] + 1];
  return versions
    .filter((v) => NPM_VERSION_RE.test(v) && !v.includes("-"))
    .map((v) => ({ v, t: triple(v) }))
    .filter(({ t }) => cmpV(t, low) >= 0 && cmpV(t, high) < 0)
    .sort((x, y) => cmpV(y.t, x.t))[0]?.v;
}

function newestStable(versions: string[]): string | undefined {
  return versions.filter((v) => NPM_VERSION_RE.test(v) && !v.includes("-")).sort((x, y) => cmpV(triple(y), triple(x)))[0];
}

async function packument(name: string, opts: NpmOptions): Promise<Record<string, unknown>> {
  const doFetch = opts.fetch ?? fetch;
  const base = (opts.registryUrl ?? DEFAULT_REGISTRY).replace(/\/+$/, "");
  if (!base.startsWith("https://")) throw new Error("O registry npm precisa ser https.");
  let res: Response;
  try {
    res = await doFetch(`${base}/${name.replace("/", "%2f")}`, { headers: { accept: "application/vnd.npm.install-v1+json; q=1.0, application/json; q=0.8" } });
  } catch (error) {
    throw new Error(`Não consegui falar com o registry npm: ${(error as Error).message}`);
  }
  if (res.status === 404) throw new Error(`Pacote "${name}" não existe no npm.`);
  if (!res.ok) throw new Error(`Registry npm respondeu ${res.status} para "${name}".`);
  const body: unknown = await res.json();
  if (!body || typeof body !== "object") throw new Error("Resposta inesperada do registry npm.");
  return body as Record<string, unknown>;
}

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" ? (v as Record<string, unknown>) : {});

/** Resolves `spec` (default: dist-tags.latest) to an exact version and its tarball + integrity data. */
export async function resolveNpm(name: string, spec: string | undefined, opts: NpmOptions = {}): Promise<NpmResolved> {
  if (!NAME_RE.test(name)) throw new Error(`Nome de pacote npm inválido: "${name}".`);
  const doc = await packument(name, opts);
  const versions = obj(doc["versions"]);
  let version: string | undefined;
  if (!spec || spec === "latest") {
    version = obj(doc["dist-tags"])["latest"] as string | undefined;
    if (typeof version !== "string") throw new Error(`O pacote "${name}" não tem a tag latest.`);
    // `latest` should be stable; if a publisher tagged a prerelease, fall back to the newest stable.
    if (version.includes("-")) version = newestStable(Object.keys(versions)) ?? version;
  } else {
    version = pickVersion(Object.keys(versions), spec);
    if (!version) throw new Error(`Nenhuma versão de "${name}" satisfaz "${spec}".`);
  }
  if (!NPM_VERSION_RE.test(version) || !versions[version]) throw new Error(`Versão "${version}" não encontrada em "${name}".`);
  const dist = obj(obj(versions[version])["dist"]);
  const tarball = dist["tarball"];
  if (typeof tarball !== "string" || !tarball.startsWith("https://")) throw new Error(`O registry não informou um tarball https para ${name}@${version}.`);
  const integrity = typeof dist["integrity"] === "string" ? dist["integrity"] : undefined;
  const shasum = typeof dist["shasum"] === "string" ? dist["shasum"].toLowerCase() : undefined;
  if (!integrity && !shasum) throw new Error(`${name}@${version} não traz integridade (dist.integrity/shasum); recuso instalar sem verificar.`);
  const rawBin = obj(versions[version])["bin"];
  const bins = typeof rawBin === "string" ? [name.replace(/^@[^/]*\//, "")] : Object.keys(obj(rawBin));
  return { name, version, tarball, ...(integrity ? { integrity } : {}), ...(shasum ? { shasum } : {}), ...(bins.length ? { bins } : {}) };
}

/** Latest published version (dist-tags.latest), for update checks. */
export async function latestNpm(name: string, opts: NpmOptions = {}): Promise<string> {
  return (await resolveNpm(name, undefined, opts)).version;
}

/** Throws unless the bytes match `integrity` (any strongest-supported SRI entry) or, failing that, `shasum`. */
export function verifyTarball(bytes: Buffer, r: Pick<NpmResolved, "integrity" | "shasum" | "name" | "version">): void {
  const fail = (): never => {
    throw new Error(`Integridade do tarball de ${r.name}@${r.version} não confere. Instalação abortada.`);
  };
  if (r.integrity) {
    const entries = r.integrity.split(/\s+/).map((e) => /^(sha512|sha384|sha256)-([A-Za-z0-9+/=]+)$/.exec(e)).filter((m): m is RegExpExecArray => !!m);
    if (entries.length === 0) fail();
    for (const algo of ["sha512", "sha384", "sha256"]) {
      const candidates = entries.filter((m) => m[1] === algo);
      if (candidates.length === 0) continue;
      const digest = createHash(algo).update(bytes).digest("base64");
      if (candidates.some((m) => m[2] === digest)) return;
      fail();
    }
    fail();
  }
  if (r.shasum) {
    if (createHash("sha1").update(bytes).digest("hex") === r.shasum) return;
    fail();
  }
  fail();
}

function run(cmd: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { timeout: 120_000, maxBuffer: 16 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) reject(new Error(`${cmd} falhou: ${(stderr || err.message).trim().split("\n").pop()}`));
      else resolve(stdout);
    });
  });
}

/** Rejects absolute paths, `..` segments and links before anything is written. */
function checkListing(listing: string): void {
  for (const line of listing.split("\n")) {
    if (!line.trim()) continue;
    const type = line[0];
    if (type === "l" || type === "h") throw new Error("O tarball contém links simbólicos ou físicos; recuso extrair.");
    const name = line.replace(/^\S+\s+\S+\s+\d+\s+\S+\s+\S+\s+/, "");
    if (name.startsWith("/") || name.split("/").includes("..")) throw new Error("O tarball contém caminhos inseguros; recuso extrair.");
  }
}

/** Download, verify and extract (`package/` prefix stripped) into `target`. Nothing is executed. */
export async function fetchNpm(r: NpmResolved, target: string, opts: NpmOptions = {}): Promise<void> {
  const doFetch = opts.fetch ?? fetch;
  let res: Response;
  try {
    res = await doFetch(r.tarball);
  } catch (error) {
    throw new Error(`Não consegui baixar ${r.name}@${r.version}: ${(error as Error).message}`);
  }
  if (!res.ok) throw new Error(`Download de ${r.name}@${r.version} respondeu ${res.status}.`);
  const declared = Number(res.headers.get("content-length") ?? 0);
  if (declared > MAX_TARBALL) throw new Error("Tarball grande demais (mais de 50 MB).");
  const bytes = Buffer.from(await res.arrayBuffer());
  if (bytes.length > MAX_TARBALL) throw new Error("Tarball grande demais (mais de 50 MB).");
  verifyTarball(bytes, r);

  const work = mkdtempSync(join(tmpdir(), "gw-npm-"));
  try {
    const file = join(work, "pkg.tgz");
    writeFileSync(file, bytes);
    checkListing(await run("tar", ["-tvzf", file]));
    mkdirSync(target, { recursive: true });
    await run("tar", ["-xzf", file, "-C", target, "--strip-components=1", "--no-same-owner", "--no-same-permissions"]);
  } catch (error) {
    rmSync(target, { recursive: true, force: true });
    throw error;
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}
