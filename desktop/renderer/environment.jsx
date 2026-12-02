import { useState } from "react";
import { RefreshCw } from "lucide-react";

const statusLabel = { ok: "Instalado", missing: "Não encontrado", outdated: "Desatualizado", unknown: "Não verificado" };
const statusTone = { ok: "success", missing: "error", outdated: "progress", unknown: "neutral" };
const envLabel = (env) => env === "local" ? "Este computador" : env.startsWith("wsl:") ? `WSL · ${env.slice(4)}` : env;

/** Why a feature is unavailable, in one line: "Revisão de diff: requer Git." */
export function unavailableReason(environment, featureId) {
  const availability = environment?.features?.[featureId];
  if (!availability || availability.available) return null;
  const names = availability.missing.map(({ label }) => label).join(", ");
  const fix = availability.missing.map(({ fix }) => fix).filter(Boolean)[0];
  return { text: `Requer ${names}.`, fix };
}

/** Ambiente: what this environment has, what each capability unlocks, and how to get what's missing (CAP-05). */
export function EnvironmentPanel({ environment, request, onRefreshed }) {
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState("");
  if (!environment) return null;
  const { report, catalog = [] } = environment;
  const unlocks = (id) => catalog.filter((feature) => feature.requires.includes(id) || (feature.hostScoped && id.startsWith("host."))).map((feature) => feature.label);
  const improves = (id) => catalog.filter((feature) => feature.enhancedBy.includes(id)).map((feature) => feature.label);
  const unavailable = catalog.filter((feature) => !feature.availability.available);

  async function recheck() {
    setChecking(true);
    setError("");
    const result = await request("environment.report", { refresh: true });
    setChecking(false);
    if (!result.ok) return setError(result.error);
    onRefreshed?.();
  }

  return <section className="surface section" aria-labelledby="environment-title">
    <header className="panel-heading">
      <div><h2 id="environment-title">Ambiente</h2>
        <p>{envLabel(report.env)} · verificado às {new Date(report.checkedAt).toLocaleTimeString("pt-BR")}. O que faltar só desliga o que depende dele.</p></div>
      <button onClick={recheck} disabled={checking} aria-busy={checking}><RefreshCw size={14} aria-hidden="true" />{checking ? "Verificando…" : "Verificar de novo"}</button>
    </header>
    {error && <p role="alert" className="notice">{error}</p>}
    {unavailable.length > 0
      ? <p className="notice" role="status">Indisponível agora: {unavailable.map((feature) => feature.label).join(" · ")}.</p>
      : <p className="notice" role="status">Tudo disponível neste ambiente.</p>}
    <div className="table-wrap" tabIndex={0} role="region" aria-label="Capacidades do ambiente">
      <table>
        <thead><tr><th>Capacidade</th><th>Estado</th><th>Libera</th><th>Como liberar</th></tr></thead>
        <tbody>{report.items.map((item) => {
          const needed = unlocks(item.id), extra = improves(item.id);
          return <tr key={item.id}>
            <th>{item.label}{item.version && <small className="path-value"> · {item.version}</small>}</th>
            <td><span className={`badge ${statusTone[item.status]}`}><span aria-hidden="true" />{statusLabel[item.status]}</span>
              {item.status === "unknown" && item.detail && <small> · {item.detail}</small>}</td>
            <td>{needed.length ? needed.join(", ") : extra.length ? <small>Melhora: {extra.join(", ")}</small> : <small>Uso opcional</small>}</td>
            <td>{item.status === "ok" ? <small>—</small> : <small>{item.fix}</small>}</td>
          </tr>;
        })}</tbody>
      </table>
    </div>
  </section>;
}
