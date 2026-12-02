import { useEffect, useState } from "react";
import { FolderOpen, MonitorCog, RefreshCw } from "lucide-react";

const gate = window.gatewright;
export const envLabel = (env) => !env || env === "local" ? "Este computador" : env.startsWith("wsl:") ? `WSL · ${env.slice(4)}` : env;
const runtimeText = { ok: "Gatewright instalado", missing: "Gatewright não instalado", outdated: "Gatewright desatualizado", unknown: "Distro não respondeu" };
const runtimeTone = { ok: "success", missing: "neutral", outdated: "progress", unknown: "error" };

/** Install (or update) the Gatewright runtime in a distro, streaming its log. */
export function useRuntimeInstall() {
  const [state, setState] = useState(null); // { distro, lines, error?, done? }
  useEffect(() => gate.onEvent((message) => {
    if (message.event !== "environment.runtime") return;
    setState((value) => value && value.distro === message.data.distro ? { ...value, lines: [...value.lines, message.data.line].slice(-200) } : value);
  }), []);
  async function install(distro) {
    setState({ distro, lines: [] });
    const result = await gate.installRuntime(distro);
    setState((value) => ({ ...value, done: true, ...(result.error ? { error: result.output ? `${result.error}\n${result.output}` : result.error } : {}) }));
    return !result.error;
  }
  return { state, install, clear: () => setState(null) };
}

export function RuntimeLog({ state }) {
  if (!state) return null;
  return <div className="runtime-log" role="status" aria-live="polite">
    <p>{state.done ? state.error ? `Falhou no ${state.distro}.` : `Pronto no ${state.distro}.` : `Instalando no ${state.distro}…`}</p>
    {!!state.lines.length && <pre tabIndex={0} aria-label="Saída da instalação">{state.lines.join("\n")}</pre>}
    {state.error && <pre className="form-error">{state.error}</pre>}
  </div>;
}

/** WSL distros on a Windows host: open a project inside one, install or update Gatewright there (WSL-01/04/09). */
export function WslPanel({ busy, openFolder, current }) {
  const [info, setInfo] = useState(null);
  const [loading, setLoading] = useState(true);
  const runtime = useRuntimeInstall();

  async function load() {
    setLoading(true);
    setInfo(await gate.environments());
    setLoading(false);
  }
  useEffect(() => { void load(); }, []);
  if (!info?.wsl && !loading) return null;
  if (!info) return null;

  async function install(distro) {
    if (await runtime.install(distro)) await load();
  }

  return <section className="section surface" aria-labelledby="wsl-title">
    <header className="panel-heading">
      <div><h2 id="wsl-title"><MonitorCog size={15} aria-hidden="true" /> Ambientes WSL</h2>
        <p>O Gatewright roda dentro da distro: git, hosts e hooks de lá. Agora em: {envLabel(current)}.</p></div>
      <button onClick={load} disabled={loading} aria-busy={loading}><RefreshCw size={14} aria-hidden="true" />Atualizar</button>
    </header>
    {!info.distros.length && <p className="padded">Nenhuma distro instalada. Use Integrações → Ambiente → Configurar automaticamente para instalar o WSL.</p>}
    <div className="rows">{info.distros.map((distro) => <div className="recent-row wsl-row" key={distro.name}>
      <div className="wsl-name"><strong>{distro.name}</strong>
        <span className={`badge ${runtimeTone[distro.runtime.status]}`}><span aria-hidden="true" />{runtimeText[distro.runtime.status]}{distro.runtime.version ? ` · ${distro.runtime.version}` : ""}</span></div>
      <div className="actions">
        {distro.runtime.status !== "ok" && distro.runtime.status !== "unknown" && <button disabled={busy || !!runtime.state && !runtime.state.done} onClick={() => install(distro.name)}>
          {distro.runtime.status === "outdated" ? "Atualizar Gatewright" : "Instalar Gatewright"}</button>}
        <button className={distro.runtime.status === "ok" ? "primary" : undefined} disabled={busy} onClick={() => openFolder(distro.name)}>
          <FolderOpen size={14} aria-hidden="true" />Abrir pasta no {distro.name}</button>
      </div>
    </div>)}</div>
    {runtime.state && <RuntimeLog state={runtime.state} />}
    {info.distros.length > 0 && <p className="padded"><small>Instalar não pede administrador: copia o Gatewright {info.version} para ~/.gatewright/runtime na distro.</small></p>}
  </section>;
}

/** Shown when a WSL project is opened before Gatewright exists in that distro. */
export function RuntimeInstallPrompt({ distro, outdated, onInstalled }) {
  const runtime = useRuntimeInstall();
  const running = runtime.state && !runtime.state.done;
  return <div>
    <p>{outdated ? `O Gatewright no ${distro} é de outra versão.` : `Para abrir projetos no ${distro}, o Gatewright precisa estar dentro dele.`} Isso copia o app para ~/.gatewright/runtime na distro, sem pedir administrador e sem precisar de Node lá.</p>
    <div className="actions">
      <button className="primary" disabled={running} onClick={async () => { if (await runtime.install(distro)) onInstalled(); }}>
        {running ? "Instalando…" : outdated ? `Atualizar no ${distro}` : `Instalar no ${distro}`}</button>
    </div>
    <RuntimeLog state={runtime.state} />
  </div>;
}
