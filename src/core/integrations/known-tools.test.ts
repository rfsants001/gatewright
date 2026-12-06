import { describe, expect, it } from "vitest";
import { fetchReadme, githubRepos, latestPypiVersion, recognizeTool, type FetchLike } from "./known-tools.js";
import { recognizedChange, resolveRecipe, recipeSchema } from "../../app/customize.js";

function fakeFetch(routes: Record<string, { status?: number; json?: unknown; text?: string }>): FetchLike & { calls: string[] } {
  const calls: string[] = [];
  const impl = async (url: string) => {
    calls.push(url);
    const route = routes[url];
    return { ok: !!route && (route.status ?? 200) < 400, status: route?.status ?? 404,
      json: async () => route?.json, text: async () => route?.text ?? "" };
  };
  return Object.assign(impl, { calls });
}

const pypi = (info: string, releases: Record<string, { yanked?: boolean }[]> = {}) =>
  ({ "https://pypi.org/pypi/graphifyy/json": { json: { info: { version: info }, releases } } });

describe("GitHub links", () => {
  it("finds repositories in free text, with fragments, .git and duplicates", () => {
    expect(githubRepos("instala https://github.com/Graphify-Labs/graphify#install e https://github.com/Graphify-Labs/graphify.git"))
      .toEqual([{ owner: "Graphify-Labs", repo: "graphify", url: "https://github.com/Graphify-Labs/graphify" }]);
    expect(githubRepos("veja https://github.com/a/b. E https://github.com/c/d.js, ok")).toEqual([
      { owner: "a", repo: "b", url: "https://github.com/a/b" }, { owner: "c", repo: "d.js", url: "https://github.com/c/d.js" }]);
    expect(githubRepos("sem link")).toEqual([]);
  });

  it("recognizes Graphify by its link or by name, but not another repository that mentions it", () => {
    expect(recognizeTool("https://github.com/Graphify-Labs/graphify#install")?.id).toBe("graphify");
    expect(recognizeTool("instale o graphifyy pra mim")?.id).toBe("graphify");
    expect(recognizeTool("https://github.com/someone/graphify-viewer, um visualizador pro graphify")).toBeUndefined();
    expect(recognizeTool("conecte o MCP em https://exemplo.com/mcp")).toBeUndefined();
  });
});

describe("latestPypiVersion", () => {
  it("uses the current stable release", async () => {
    expect(await latestPypiVersion("graphifyy", fakeFetch(pypi("0.9.125")))).toBe("0.9.125");
  });

  it("skips a pre-release and yanked files, picking the newest stable by number", async () => {
    const fetchImpl = fakeFetch(pypi("1.0.0rc1", { "0.9.9": [{}], "0.10.2": [{}], "0.10.3": [{ yanked: true }], "1.0.0rc1": [{}] }));
    expect(await latestPypiVersion("graphifyy", fetchImpl)).toBe("0.10.2");
  });

  it("says when PyPI can't be reached", async () => {
    await expect(latestPypiVersion("graphifyy", fakeFetch({}))).rejects.toThrow(/PyPI/);
  });
});

describe("fetchReadme", () => {
  it("preserves the linked branch and reads documentation at the resolved commit", async () => {
    const [repo] = githubRepos("Instale https://github.com/a/b/blob/release/next/README.md");
    expect(repo).toMatchObject({ url: "https://github.com/a/b", readme: { ref: "release/next", name: "README.md" } });
    const revision = "1".repeat(40);
    const fetchImpl = fakeFetch({ [`https://raw.githubusercontent.com/a/b/${revision}/README.md`]: { text: "linked docs" } });
    expect(await fetchReadme(repo!, fetchImpl, 100, revision)).toBe("linked docs");
  });

  it("reads the README from the default branch and trims it", async () => {
    const fetchImpl = fakeFetch({ "https://raw.githubusercontent.com/a/b/HEAD/README.md": { text: "x".repeat(50) } });
    expect(await fetchReadme({ owner: "a", repo: "b", url: "https://github.com/a/b" }, fetchImpl, 20)).toBe(`${"x".repeat(20)}\n\n[README truncado]`);
  });

  it("falls back to other README names and fails clearly when there is none", async () => {
    const fetchImpl = fakeFetch({ "https://raw.githubusercontent.com/a/b/HEAD/README.rst": { text: "rst" } });
    expect(await fetchReadme({ owner: "a", repo: "b", url: "u" }, fetchImpl)).toBe("rst");
    await expect(fetchReadme({ owner: "a", repo: "c", url: "https://github.com/a/c" }, fakeFetch({}))).rejects.toThrow(/README de https:\/\/github.com\/a\/c/);
  });
});

describe("Graphify without a version", () => {
  it("accepts the form without a version and pins the newest one in the change", async () => {
    const recipe = recipeSchema.parse({ kind: "graphify" });
    const resolved = await resolveRecipe(recipe, fakeFetch(pypi("0.9.125")));
    expect(resolved.change).toEqual({ kind: "graphify", version: "0.9.125" });
    expect(resolved.notes[0]).toMatch(/mais recente do graphifyy no PyPI/);
  });

  it("keeps a version the person chose and doesn't call PyPI", async () => {
    const fetchImpl = fakeFetch({});
    expect((await resolveRecipe({ kind: "graphify", version: "0.9.114" }, fetchImpl)).change).toEqual({ kind: "graphify", version: "0.9.114" });
    expect(fetchImpl.calls).toEqual([]);
  });

  it("builds the recipe from a pasted link without AI, honouring a version written next to the name", async () => {
    const fromLink = await recognizedChange("instala https://github.com/Graphify-Labs/graphify#install", fakeFetch(pypi("0.9.125")));
    expect(fromLink?.change).toEqual({ kind: "graphify", version: "0.9.125" });
    expect(fromLink?.notes[0]).toMatch(/sem IA/);
    expect((await recognizedChange("quero o graphify 0.9.114", fakeFetch({})))?.change).toEqual({ kind: "graphify", version: "0.9.114" });
    expect(await recognizedChange("conecte https://github.com/modelcontextprotocol/servers", fakeFetch({}))).toBeUndefined();
  });
});

describe("npm MCP recipe without AI", () => {
  const reg = "https://registry.npmjs.org/rea-agents";
  const packument = {
    "dist-tags": { latest: "7.0.0" },
    versions: {
      "6.0.0": { bin: { rea: "a.mjs" }, dist: { tarball: "https://registry.npmjs.org/rea-agents/-/rea-agents-6.0.0.tgz", integrity: "sha512-x" } },
      "7.0.0": { bin: { rea: "a.mjs", "rea-agents": "a.mjs" }, dist: { tarball: "https://registry.npmjs.org/rea-agents/-/rea-agents-7.0.0.tgz", integrity: "sha512-x" } },
    },
  };

  it("resolves the latest stable from the registry and pins it, taking the bin from the package", async () => {
    const f = fakeFetch({ [reg]: { status: 200, json: packument } });
    const r = await resolveRecipe(recipeSchema.parse({ kind: "npm-mcp", package: "rea-agents", args: ["mcp"] }), f);
    expect(r.change).toEqual({ kind: "npm-mcp", name: "rea-agents", package: "rea-agents@7.0.0", bin: "rea-agents", args: ["mcp"] });
    expect(r.notes[0]).toMatch(/7\.0\.0.*npm/);
  });

  it("skips a prerelease tagged latest", async () => {
    const f = fakeFetch({ [reg]: { status: 200, json: { ...packument, "dist-tags": { latest: "8.0.0-beta.1" }, versions: { ...packument.versions, "8.0.0-beta.1": packument.versions["7.0.0"] } } } });
    expect((await resolveRecipe({ kind: "npm-mcp", package: "rea-agents" }, f)).change).toMatchObject({ package: "rea-agents@7.0.0" });
  });

  it("does not call the registry for a complete pinned recipe", async () => {
    const f = fakeFetch({});
    const r = await resolveRecipe({ kind: "npm-mcp", name: "x", package: "x-mcp@1.2.3", bin: "x-mcp" }, f);
    expect(r.change).toMatchObject({ package: "x-mcp@1.2.3" });
    expect(f.calls).toEqual([]);
  });

  it("recognizes REA by name as an npm-mcp with args mcp, honouring a typed version", async () => {
    const f = fakeFetch({ [reg]: { status: 200, json: packument } });
    const known = await recognizedChange("quero plugar o REA", f);
    expect(known?.change).toEqual({ kind: "npm-mcp", name: "rea", package: "rea-agents@7.0.0", bin: "rea-agents", args: ["mcp"] });
    expect(known?.notes[0]).toMatch(/sem IA/);
    expect((await recognizedChange("rea-agents 6.0.0", fakeFetch({})))?.change).toMatchObject({ package: "rea-agents@6.0.0" });
  });

  it("leaves explicit npm: plugin input alone", async () => {
    expect(await recognizedChange("npm:rea-agents", fakeFetch({}))).toBeUndefined();
  });

  it("accepts the generic npm-mcp:<package>[@version] [args] form", async () => {
    const f = fakeFetch({ [reg]: { status: 200, json: packument } });
    const known = await recognizedChange("npm-mcp:rea-agents@^6.0.0 mcp --stdio", f);
    expect(known?.change).toEqual({ kind: "npm-mcp", name: "rea-agents", package: "rea-agents@6.0.0", bin: "rea", args: ["mcp", "--stdio"] });
    expect((await recognizedChange("npm-mcp:@scope/pkg@1.0.0", fakeFetch({ "https://registry.npmjs.org/@scope%2fpkg": { status: 200, json: { versions: { "1.0.0": { bin: "x.js", dist: { tarball: "https://r/x.tgz", shasum: "ab" } } } } } })))?.change)
      .toMatchObject({ name: "pkg", package: "@scope/pkg@1.0.0", bin: "pkg" });
  });
});
