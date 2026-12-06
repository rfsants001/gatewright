// Tools Gatewright knows how to install without an LLM. A request that names one, by
// name or by its repository link, becomes the deterministic recipe directly, with the
// version resolved from the official registry and shown in the review (still pinned, so
// the install is reproducible). Any other GitHub link gets its README fetched and handed
// to the AI proposer as documentation.

export type FetchLike = (url: string, init?: { signal?: AbortSignal; headers?: Record<string, string> }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown>; text(): Promise<string> }>;

export interface KnownTool {
  id: "graphify" | "rea";
  label: string;
  /** owner/repo on github.com, lowercase. */
  repos: string[];
  /** Words that name it in a request. */
  names: RegExp;
  /** PyPI package (graphify recipe). */
  pypi?: string;
  /** npm MCP server (npm-mcp recipe): the version is resolved from the registry at review time. */
  npm?: { name: string; package: string; bin: string; args: string[] };
}

export const knownTools: KnownTool[] = [
  { id: "graphify", label: "Graphify", repos: ["graphify-labs/graphify"], names: /\bgraphifyy?\b/i, pypi: "graphifyy" },
  // REA ("rea-agents"), same as the owner's `npx -y rea-agents@latest mcp`, but pinned. Its package also ships
  // .claude-plugin/plugin.json with mcpServers, so installing it as a plugin works too once plugin MCP servers reach hosts.
  { id: "rea", label: "REA (rea-agents)", repos: [], names: /\brea(?:-agents)?\b/i, npm: { name: "rea", package: "rea-agents", bin: "rea-agents", args: ["mcp"] } },
];

const GITHUB = /https?:\/\/(?:www\.)?github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)(?:\/blob\/([A-Za-z0-9_.%\/-]+?)\/(README(?:\.(?:md|rst))?)(?![A-Za-z0-9_\/-]))?/gi;
// A repository name can't end in "." — that's the sentence; ".git" is the clone suffix.
const repoName = (raw: string) => raw.replace(/\.git$/i, "").replace(/\.+$/, "");

export interface GithubRepo { owner: string; repo: string; url: string; readme?: { ref: string; name: string } }

export function githubRepos(text: string): GithubRepo[] {
  const seen = new Set<string>();
  return [...text.matchAll(GITHUB)].map(([, owner, repo, ref, name]) => ({ owner: owner!, repo: repoName(repo!), ...(ref && name ? { readme: { ref, name } } : {}) })).filter(({ repo }) => repo)
    .filter(({ owner, repo }) => !seen.has(`${owner}/${repo}`.toLowerCase()) && (seen.add(`${owner}/${repo}`.toLowerCase()), true))
    .map(({ owner, repo, readme }) => ({ owner, repo, url: `https://github.com/${owner}/${repo}`, ...(readme ? { readme } : {}) }));
}

/** The known tool a request is about: by repository link first, then by name. */
export function recognizeTool(text: string): KnownTool | undefined {
  const repos = githubRepos(text).map(({ owner, repo }) => `${owner}/${repo}`.toLowerCase());
  return knownTools.find((tool) => tool.repos.some((repo) => repos.includes(repo)))
    ?? (repos.length ? undefined : knownTools.find((tool) => tool.names.test(text)));
}

const SEMVER = /^\d+\.\d+\.\d+$/;

/** Newest stable x.y.z release of a PyPI package (pre-releases and yanked files skipped). */
export async function latestPypiVersion(pkg: string, fetchImpl: FetchLike = fetch as unknown as FetchLike): Promise<string> {
  const response = await fetchImpl(`https://pypi.org/pypi/${encodeURIComponent(pkg)}/json`, { signal: AbortSignal.timeout(10_000) });
  if (!response.ok) throw new Error(`Não consegui consultar o PyPI (${pkg}): HTTP ${response.status}.`);
  const data = await response.json() as { info?: { version?: string }; releases?: Record<string, { yanked?: boolean }[]> };
  const current = data.info?.version;
  if (current && SEMVER.test(current)) return current;
  const stable = Object.entries(data.releases ?? {})
    .filter(([version, files]) => SEMVER.test(version) && files.length && files.some((file) => !file.yanked))
    .map(([version]) => version)
    .sort((a, b) => { const [x, y] = [a, b].map((v) => v.split(".").map(Number)); return x![0]! - y![0]! || x![1]! - y![1]! || x![2]! - y![2]!; });
  if (!stable.length) throw new Error(`O PyPI não tem versão estável de ${pkg}.`);
  return stable.at(-1)!;
}

/** README of a GitHub repository (default branch), trimmed to what the proposer accepts. */
export async function fetchReadme(repo: GithubRepo, fetchImpl: FetchLike = fetch as unknown as FetchLike, limit = 12_000, revision?: string): Promise<string> {
  const ref = revision ?? repo.readme?.ref ?? "HEAD";
  const names = repo.readme ? [repo.readme.name] : ["README.md", "readme.md", "README.rst", "README"];
  for (const name of names) {
    const response = await fetchImpl(`https://raw.githubusercontent.com/${repo.owner}/${repo.repo}/${ref}/${name}`, { signal: AbortSignal.timeout(10_000) });
    if (!response.ok) continue;
    const text = await response.text();
    return text.length > limit ? `${text.slice(0, limit)}\n\n[README truncado]` : text;
  }
  throw new Error(`Não encontrei o README de ${repo.url}.`);
}
