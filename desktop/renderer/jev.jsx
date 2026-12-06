import { useEffect, useRef, useState } from "react";
import { CircleCheck, CircleAlert, RefreshCw } from "lucide-react";

// Jev panel (JV-01..07). Only theme.css tokens and existing classes: surface, panel-heading,
// form-grid, actions, badge, tag, primary, form-error.
const OTHER = "__other__";
const FEATURES = [["proportion-gate", "Gate de proporção"], ["completion", "Conclusão"], ["quality", "Qualidade"]];
export const verdictLabel = { approve: "Aprovaria", discard: "Descartaria", abstain: "Absteve-se" };
const labelOf = { ollama: "Ollama", lmstudio: "LM Studio" };
const apiLabel = { ollama: "Ollama", openai: "OpenAI-compatível" };

// Same rule as sameEndpoint() in src/app/jev-panel.ts (the renderer cannot import that server module):
// localhost, 127.0.0.1 and [::1] are one server; trailing slash ignored; protocol and port must match.
const canonicalEndpoint = (value) => {
  const text = String(value ?? "").trim();
  try {
    const url = new URL(text);
    const loopback = url.hostname === "localhost" || url.hostname === "[::1]" || url.hostname === "::1";
    return `${url.protocol}//${loopback ? "127.0.0.1" : url.hostname}${url.port ? `:${url.port}` : ""}`;
  } catch {
    return text.replace(/\/+$/, "");
  }
};
const sameEndpoint = (a, b) => canonicalEndpoint(a) === canonicalEndpoint(b);

export function jevTestSummary(test) {
  if (!test) return null;
  return test.ok
    ? `Veredito · ${verdictLabel[test.verdict] ?? test.verdict}`
    : test.error;
}

function Switch({ checked, onChange, label, disabled }) {
  return <button type="button" role="switch" aria-checked={checked} aria-label={label} disabled={disabled}
    className={checked ? "primary" : ""} onClick={() => onChange(!checked)}>
    {checked ? "Ativado" : "Desativado"}
  </button>;
}

export function JevPanel({ cwd, request, onSetup, onChanged, onLastTest, reloadKey }) {
  const [status, setStatus] = useState(null);
  const [endpoint, setEndpoint] = useState("");
  const [customEndpoint, setCustomEndpoint] = useState(false);
  const [model, setModel] = useState("");
  const [customModel, setCustomModel] = useState(false);
  const [models, setModels] = useState(null);
  const [budget, setBudget] = useState({});
  const [timeoutSec, setTimeoutSec] = useState("30");
  const [enabled, setEnabled] = useState(false);
  const [pullModel, setPullModel] = useState("");
  const [busy, setBusy] = useState("");
  const [message, setMessage] = useState(null); // { tone, text }
  const [test, setTest] = useState(null);
  const loaded = useRef(false);

  async function load(keepForm, adopt = false) {
    const result = await request("jev.status", { cwd });
    if (!result.ok) { setMessage({ tone: "error", text: result.error }); return; }
    const { config, detected, lastTest, suggestedModel } = result.data;
    setStatus(result.data);
    setTest(lastTest);
    onLastTest?.(lastTest);
    setPullModel((current) => current || suggestedModel);
    if (keepForm && loaded.current) {
      // After installing/pulling: adopt what is now running instead of keeping the empty draft.
      const first = detected[0];
      if (adopt && first) { setEndpoint((current) => detected.some((entry) => sameEndpoint(entry.endpoint, current)) ? current : first.endpoint); setModel((current) => current || first.models[0] || ""); }
      return;
    }
    loaded.current = true;
    setEnabled(config.enabled);
    setBudget(Object.fromEntries(Object.entries(config.budget ?? {}).map(([key, value]) => [key, String(value)])));
    setTimeoutSec(String(Math.round((config.timeoutMs ?? 30000) / 1000)));
    // A configured Jev keeps its endpoint; a fresh one suggests what was found running.
    const configured = config.enabled || result.data.lastTest;
    const first = detected[0];
    if (!configured && first) { setEndpoint(first.endpoint); setModel(first.models[0] ?? ""); }
    else { setEndpoint(config.endpoint); setModel(config.model); }
  }

  useEffect(() => { loaded.current = false; void load(false); }, [cwd]);
  useEffect(() => { if (loaded.current) void load(true, true); }, [reloadKey]);

  useEffect(() => {
    if (!endpoint) { setModels(null); return; }
    let live = true;
    setModels(null);
    void request("jev.models", { cwd, endpoint }).then((result) => {
      if (live) setModels(result.ok ? { list: result.data, note: "" } : { list: [], note: result.error });
    });
    return () => { live = false; };
  }, [cwd, endpoint]);

  const detected = status?.detected ?? [];
  // A saved "localhost" endpoint is the detected 127.0.0.1 server: select that option, keep the typed value as saved.
  const match = detected.find((entry) => sameEndpoint(entry.endpoint, endpoint));
  const known = !!match;
  const api = match?.api ?? (sameEndpoint(status?.config?.endpoint ?? "", endpoint) ? status?.config?.api : undefined);
  const endpointValue = customEndpoint || (endpoint && !known) ? OTHER : match?.endpoint ?? endpoint;
  const list = models?.list ?? [];
  const modelKnown = !model || list.some(({ id }) => id === model);
  const otherModel = customModel || !modelKnown;
  const nothingToRun = !known || (models && !list.length);

  function payload(overrides = {}) {
    const limits = Object.fromEntries(Object.entries(budget).filter(([, value]) => value !== "" && Number.isFinite(Number(value))).map(([key, value]) => [key, Math.max(0, Math.round(Number(value)))]));
    const seconds = Number(timeoutSec);
    return { cwd, endpoint: endpoint.trim(), model: model.trim(), enabled, ...(api ? { api } : {}), ...(Object.keys(limits).length ? { budget: limits } : {}),
      ...(Number.isFinite(seconds) && seconds >= 1 ? { timeoutMs: Math.round(seconds * 1000) } : {}), ...overrides };
  }

  async function save(overrides = {}) {
    if (!endpoint.trim() || !model.trim()) { setMessage({ tone: "error", text: "Escolha o endereço e o modelo antes de salvar." }); return false; }
    setBusy("save");
    setMessage(null);
    const result = await request("jev.save", payload(overrides));
    setBusy("");
    if (!result.ok) { setMessage({ tone: "error", text: result.error }); return false; }
    setMessage({ tone: "success", text: result.data.enabled ? "Jev salvo e ativado. Ele só aconselha: a decisão dos gates continua determinística." : "Jev salvo e desativado. Os gates seguem só com as regras." });
    onChanged?.();
    return true;
  }

  async function toggle(next) {
    setEnabled(next);
    if (endpoint.trim() && model.trim()) {
      if (!(await save({ enabled: next }))) setEnabled(!next);
    }
  }

  async function runTest() {
    if (!endpoint.trim() || !model.trim()) { setMessage({ tone: "error", text: "Escolha o endereço e o modelo antes de testar." }); return; }
    setBusy("test");
    setMessage(null);
    setTest(null);
    const seconds = Number(timeoutSec);
    const result = await request("jev.test", { cwd, endpoint: endpoint.trim(), model: model.trim(), ...(api ? { api } : {}), ...(Number.isFinite(seconds) && seconds >= 1 ? { timeoutMs: Math.round(seconds * 1000) } : {}) });
    setBusy("");
    if (!result.ok) { setMessage({ tone: "error", text: result.error }); return; }
    setTest(result.data);
    onLastTest?.(result.data);
  }

  return <section className="surface section" aria-label="Jev">
    <header className="panel-heading">
      <div><h2>Jev · IA local consultiva</h2><p>Um modelo rodando na sua máquina que opina nos gates. Ele só aconselha: desligado, os gates decidem igual.</p></div>
      <Switch checked={enabled} onChange={toggle} label="Jev ativado" disabled={!status || busy === "save"} />
    </header>
    <div className="form-panel">
      {!status && <p role="status">Procurando um servidor local…</p>}
      {status && <>
        <div className="actions">
          {detected.length
            ? detected.map((entry) => <span key={entry.endpoint} className="tag">{labelOf[entry.label]} · {entry.endpoint.replace("http://", "")} · {entry.models.length} modelo{entry.models.length === 1 ? "" : "s"}</span>)
            : <span className="tag">Nenhum servidor local encontrado</span>}
          <button type="button" onClick={() => load(true)}><RefreshCw size={13} aria-hidden="true" />Detectar de novo</button>
        </div>

        <div className="form-grid">
          <label>Endpoint
            <select value={endpointValue} onChange={(event) => {
              if (event.target.value === OTHER) { setCustomEndpoint(true); return; }
              setCustomEndpoint(false); setEndpoint(event.target.value); setModel(""); setCustomModel(false);
            }}>
              {endpoint && !known && <option value={OTHER}>{endpoint}</option>}
              {detected.map((entry) => <option key={entry.endpoint} value={entry.endpoint}>{labelOf[entry.label]} · {entry.endpoint}</option>)}
              {!endpoint && !detected.length && <option value="">Escolha ou digite um endereço</option>}
              <option value={OTHER}>Outro…</option>
            </select>
            {(customEndpoint || (endpoint && !known)) && <input type="url" value={endpoint} placeholder="http://127.0.0.1:11434" aria-label="Endereço do endpoint"
              onChange={(event) => { setEndpoint(event.target.value); setModel(""); }} />}
            <small>Só endereços locais (127.0.0.1 ou localhost).</small>
            {api && <span className="tag">API: {apiLabel[api]}</span>}
          </label>
          <label>Modelo
            <select value={otherModel ? OTHER : model} aria-busy={!models} disabled={!models} onChange={(event) => {
              if (event.target.value === OTHER) { setCustomModel(true); return; }
              setCustomModel(false); setModel(event.target.value);
            }}>
              <option value="">{models ? "Escolha um modelo" : "Carregando modelos…"}</option>
              {list.map(({ id }) => <option key={id} value={id}>{id}</option>)}
              <option value={OTHER}>Outro…</option>
            </select>
            {otherModel && <input value={model} onChange={(event) => setModel(event.target.value)} placeholder="ID do modelo" aria-label="ID do modelo" />}
            {models?.note && <small>{models.note}</small>}
          </label>
        </div>

        <div className="form-grid">
          {FEATURES.map(([id, label]) => <label key={id}>Orçamento · {label}
            <input type="number" min="0" step="1" inputMode="numeric" value={budget[id] ?? ""} placeholder="sem limite"
              onChange={(event) => setBudget((current) => ({ ...current, [id]: event.target.value }))} />
          </label>)}
          <label>Tempo limite (segundos)
            <input type="number" min="1" max="300" step="1" inputMode="numeric" value={timeoutSec} onChange={(event) => setTimeoutSec(event.target.value)} />
            <small>Modelos locais pequenos levam ~10 s na primeira resposta.</small>
          </label>
        </div>

        <div className="actions">
          <button type="button" className="primary" disabled={!!busy} onClick={() => save()}>{busy === "save" ? "Salvando…" : "Salvar"}</button>
          <button type="button" disabled={!!busy} aria-busy={busy === "test"} onClick={runTest}>{busy === "test" ? "Testando…" : "Testar"}</button>
        </div>

        {message && <p role={message.tone === "error" ? "alert" : "status"} className={message.tone === "error" ? "form-error" : ""}>{message.text}</p>}
        {test && <div role="status" className="health-facts">
          <span className={`badge ${test.ok ? "success" : "error"}`}><span aria-hidden="true" />
            {test.ok ? <><CircleCheck size={13} aria-hidden="true" />{verdictLabel[test.verdict] ?? test.verdict}</> : <><CircleAlert size={13} aria-hidden="true" />Falhou</>}
          </span>
          {test.latencyMs != null && <span>Latência · {test.latencyMs} ms</span>}
          {test.ok && test.rationale && <span>{test.rationale}</span>}
          {!test.ok && <span>{test.error}</span>}
        </div>}

        {nothingToRun && <div className="structured-row">
          <div><strong>{detected.length ? "Baixar modelo" : "Instalar Ollama e baixar modelo"}</strong>
            <p>{detected.length ? "O Ollama está instalado, mas esse endereço não tem modelos." : "Nada está rodando. O Gatewright monta um plano para instalar o Ollama e baixar o modelo; você revisa antes de aplicar."}</p></div>
          <div className="form-grid">
            <label>Modelo a baixar<input value={pullModel} onChange={(event) => setPullModel(event.target.value)} pattern="[A-Za-z0-9][A-Za-z0-9._\-]*(/[A-Za-z0-9._\-]+)?(:[A-Za-z0-9._\-]+)?" />
              <small>Sugerido pela memória desta máquina. Pode trocar.</small></label>
          </div>
          <div className="actions"><button type="button" className="primary" disabled={!pullModel.trim()} onClick={() => onSetup(["ollama"], { ollamaModel: pullModel.trim() })}>
            {detected.length ? "Baixar modelo" : "Instalar Ollama e baixar modelo"}</button></div>
        </div>}
      </>}
    </div>
  </section>;
}
