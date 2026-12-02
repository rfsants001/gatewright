// Environment manager for the desktop main process (WSL-05/09). One bridge per
// environment: the local one always exists (it also owns the recents registry); a WSL
// distro gets its own bridge, started from the runtime installed inside it, when a
// project there is opened. Requests go to the bridge of the open project. Helpers that
// live in the compiled core (path conversion, runtime scripts) are injected, so this
// file has no imports and can be tested with fakes.

const REGISTRY_METHODS = new Set(["projects", "projects.remove", "projects.register"]);

export function createEnvironments({ platform, createBridge, runWsl, listDistros, wsl, runtime }) {
  const local = createBridge({ env: "local" });
  const bridges = new Map([["local", local]]);
  let current = local;
  let currentEnv = "local";

  const bridgeFor = (env) => {
    let bridge = bridges.get(env);
    if (!bridge || bridge.closed) {
      bridge = createBridge({ env, distro: wsl.distroOf(env) });
      bridges.set(env, bridge);
    }
    return bridge;
  };
  const busyElsewhere = (target) => [...bridges.values()].some((bridge) => bridge !== target && !bridge.closed && bridge.busy);

  async function runtimeStatus(distro) {
    const result = await runWsl(distro, runtime.statusScript);
    if (!result.ok) return { status: "unknown", detail: result.output.trim().split("\n").at(-1) || "A distro não respondeu." };
    return runtime.status(result.output, runtime.version);
  }

  async function open(params) {
    const cwd = typeof params?.cwd === "string" ? params.cwd : "";
    const unc = platform === "win32" ? wsl.fromUnc(cwd) : null;
    const env = unc ? wsl.envOf(unc.distro) : "local";
    const target = unc ? undefined : local;
    if (busyElsewhere(bridges.get(env))) return { error: "Encerre o trabalho atual antes de abrir um projeto em outro ambiente." };

    if (!unc) {
      const reply = await local.request("open", params);
      if (!reply.error) { current = target; currentEnv = "local"; }
      return reply.error ? reply : { ...reply, result: { ...reply.result, env: "local" } };
    }

    const state = await runtimeStatus(unc.distro);
    if (state.status !== "ok") {
      const missing = state.status === "missing";
      return {
        error: state.status === "unknown"
          ? `Não foi possível falar com a distro ${unc.distro}: ${state.detail}`
          : missing ? `O Gatewright ainda não está instalado no ${unc.distro}.` : `O Gatewright no ${unc.distro} está na versão ${state.version}; o app é ${runtime.version}.`,
        errorCode: missing ? "RUNTIME_MISSING" : state.status === "outdated" ? "RUNTIME_OUTDATED" : "ENVIRONMENT_UNREACHABLE",
        distro: unc.distro,
        fix: state.status === "unknown" ? "Confira se a distro abre com wsl -d e tente de novo." : `Instale o Gatewright no ${unc.distro} (leva menos de um minuto, sem administrador).`,
      };
    }
    const bridge = bridgeFor(env);
    const reply = await bridge.request("open", { ...params, cwd: unc.path });
    if (reply.error) return reply;
    current = bridge;
    currentEnv = env;
    const location = reply.result.cwd;
    const name = location.split("/").filter(Boolean).at(-1) || location;
    await local.request("projects.register", { path: wsl.toUnc(unc.distro, location), name, env, location });
    return { ...reply, result: { ...reply.result, env } };
  }

  return {
    get env() { return currentEnv; },
    get busy() { return [...bridges.values()].some((bridge) => !bridge.closed && bridge.busy); },
    get installing() { return [...bridges.values()].some((bridge) => !bridge.closed && bridge.installing); },

    request(method, params) {
      if (method === "open") return open(params);
      return (REGISTRY_METHODS.has(method) ? local : current).request(method, params);
    },

    /** A path the current bridge returned, as Windows can show it. */
    hostPath(path) {
      const distro = wsl.distroOf(currentEnv);
      return distro && typeof path === "string" && path.startsWith("/") ? wsl.toUnc(distro, path) : path;
    },

    async list() {
      if (platform !== "win32") return { wsl: false, current: currentEnv, distros: [] };
      const { installed, distros } = await listDistros();
      const withRuntime = await Promise.all(distros.map(async ({ name }) => ({ name, env: wsl.envOf(name), home: wsl.toUnc(name, "/home"), runtime: await runtimeStatus(name) })));
      return { wsl: installed, current: currentEnv, version: runtime.version, distros: withRuntime };
    },

    async installRuntime(distro, onLine) {
      if (platform !== "win32") return { error: "Só disponível no Windows." };
      const { distros } = await listDistros();
      if (!distros.some((entry) => entry.name === distro)) return { error: `Distro ${distro} não encontrada.` };
      const existing = bridges.get(wsl.envOf(distro));
      if (existing && !existing.closed && existing.busy) return { error: "Encerre o trabalho atual antes de atualizar o Gatewright nesta distro." };
      const result = await runWsl(distro, runtime.installScript(), onLine);
      if (!result.ok) return { error: `A instalação no ${distro} falhou.`, output: result.output.slice(-2000) };
      // A running bridge still uses the old version; the next open starts the new one.
      bridges.get(wsl.envOf(distro))?.close();
      bridges.delete(wsl.envOf(distro));
      if (currentEnv === wsl.envOf(distro)) { current = local; currentEnv = "local"; }
      return { ok: true, status: await runtimeStatus(distro) };
    },

    close() { for (const bridge of bridges.values()) bridge.close(); },
  };
}
