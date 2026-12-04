import { useEffect, useRef, useState } from "react";
import { Copy, ShieldCheck, SquareTerminal, Wand2 } from "lucide-react";

const gate = window.gatewright;

export const itemLabel = {
  pending: "Na fila", running: "Instalando…", succeeded: "Instalado", failed: "Falhou", skipped: "Já estava pronto",
  cancelled: "Cancelado", deferred: "Aguardando você", "needs-reopen": "Reabra o terminal ou o app", "awaiting-restart": "Reinicie o computador",
};
export const operationLabel = {
  running: "Em andamento", succeeded: "Concluída", failed: "Falhou", partial: "Parcial", cancelled: "Cancelada",
  "needs-reopen": "Reabrir e verificar", "awaiting-restart": "Aguardando reinício", deferred: "Aguardando você",
};
const itemTone = (status) => status === "succeeded" || status === "skipped" ? "success" : status === "failed" || status === "cancelled" ? "error" : status === "running" ? "progress" : "neutral";
const stepLabel = { pending: "pendente", running: "rodando", succeeded: "ok", failed: "falhou", manual: "rodado por você", cancelled: "cancelado", deferred: "aguardando você" };

function Badge({ tone = "neutral", children }) {
  return <span className={`badge ${tone}`}><span aria-hidden="true" />{children}</span>;
}

/** Copy / open-terminal buttons for a command behind an open question (looked up by the main process). */
function CommandActions({ askId }) {
  const [note, setNote] = useState("");
  async function copy() {
    const result = await gate.copyCommand(askId);
    setNote(result.error ?? "Comando copiado.");
  }
  async function open() {
    const result = await gate.openTerminal(askId);
    setNote(result.error ?? (result.opened ? "Terminal aberto. Rode, depois volte aqui." : result.reason));
  }
  return <div className="actions">
    <button type="button" onClick={copy}><Copy size={14} aria-hidden="true" />Copiar</button>
    <button type="button" onClick={open}><SquareTerminal size={14} aria-hidden="true" />Abrir terminal</button>
    {note && <small role="status">{note}</small>}
  </div>;
}

function AskPanel({ ask, answer }) {
  const [password, setPassword] = useState("");
  const [sending, setSending] = useState(false);
  const field = useRef(null);
  useEffect(() => { field.current?.focus(); }, [ask.askId]);
  async function reply(value) {
    setSending(true);
    await answer(ask.askId, value);
    setPassword("");
    setSending(false);
  }
  const { request } = ask;
  if (request.kind === "elevation") return <fieldset className="setup-ask" aria-labelledby="ask-title">
    <legend id="ask-title"><ShieldCheck size={14} aria-hidden="true" /> Este passo precisa de administrador</legend>
    <pre>{request.command}</pre>
    {request.error && <p className="form-error" role="alert">{request.error}</p>}
    {request.options.includes("password") && <form className="actions" onSubmit={(event) => { event.preventDefault(); if (password) void reply({ kind: "password", value: password }); }}>
      <label>Senha do sudo<input ref={field} type="password" autoComplete="off" value={password} onChange={(event) => setPassword(event.target.value)} disabled={sending} /></label>
      <button className="primary" disabled={!password || sending}>Enviar senha</button>
    </form>}
    <small>A senha vai direto pro sudo deste passo. Não é salva nem registrada.</small>
    <div className="actions">
      {request.options.includes("native") && <button type="button" disabled={sending} onClick={() => reply({ kind: "native" })}>Usar o diálogo do sistema</button>}
      <button type="button" disabled={sending} onClick={() => reply({ kind: "manual" })}>Prefiro rodar no terminal</button>
      <button type="button" className="danger" disabled={sending} onClick={() => reply({ kind: "cancel" })}>Cancelar este item</button>
    </div>
  </fieldset>;
  const manual = request.kind === "manual";
  return <fieldset className="setup-ask" aria-labelledby="ask-title">
    <legend id="ask-title">{manual ? "Rode este comando no seu terminal" : `Ação sua: ${request.label}`}</legend>
    <pre>{request.command}</pre>
    <CommandActions askId={ask.askId} />
    <div className="actions">
      <button type="button" className="primary" disabled={sending} onClick={() => reply({ kind: "done" })}>{manual ? "Já rodei, verificar" : "Já fiz"}</button>
      <button type="button" disabled={sending} onClick={() => reply(manual ? { kind: "cancel" } : { kind: "skip" })}>{manual ? "Cancelar este item" : "Pular"}</button>
    </div>
  </fieldset>;
}

function OperationSummary({ operation, request, onChanged }) {
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");
  async function act(method, params) {
    setWorking(true); setError("");
    const result = await request(method, params);
    setWorking(false);
    if (!result.ok) return setError(result.error);
    onChanged?.(result.data);
  }
  const owned = new Set(operation.owned.map((entry) => entry.target));
  return <div className="setup-summary">
    <p><Badge tone={itemTone(operation.status === "succeeded" ? "succeeded" : operation.status === "running" ? "running" : operation.status === "failed" ? "failed" : "pending")}>{operationLabel[operation.status]}</Badge>
      <small> · {operation.kind === "remove" ? "Remoção" : "Instalação"} · {new Date(operation.updatedAt).toLocaleString("pt-BR")}</small></p>
    <ul className="setup-items">{operation.items.map((item) => <li key={item.target}>
      <div><strong>{item.label}</strong>{item.version && <small> · {item.version}</small>}</div>
      <Badge tone={itemTone(item.status)}>{itemLabel[item.status]}</Badge>
      {item.reason && <small>{item.reason}</small>}
      {owned.has(item.target) && operation.kind === "install" && <button type="button" className="danger" disabled={working}
        onClick={() => act("environment.remove", { operationId: operation.id, target: item.target })}>Remover o que foi instalado</button>}
    </li>)}</ul>
    {operation.status !== "succeeded" && operation.status !== "running" && <button type="button" disabled={working}
      onClick={() => act("environment.verify", { operationId: operation.id })}>{working ? "Verificando…" : "Verificar de novo"}</button>}
    {error && <p className="form-error" role="alert">{error}</p>}
  </div>;
}

/**
 * Configurar automaticamente (AUTO-01/02/05/06/07): review the plan, apply it with a live
 * log, answer privilege/manual/login questions on the spot, and end on a verified summary.
 */
export function SetupDialog({ select, ollamaModel, operation: initialOperation, request, onClose, onFinished }) {
  const dialog = useRef(null);
  const [phase, setPhase] = useState(initialOperation ? "finished" : "planning");
  const [plan, setPlan] = useState(null);
  const [selected, setSelected] = useState(select ?? null);
  const [choices, setChoices] = useState({});
  const [operation, setOperation] = useState(initialOperation ?? null);
  const [asks, setAsks] = useState([]);
  const [log, setLog] = useState("");
  const [error, setError] = useState("");
  const logRef = useRef(null);
  const opRef = useRef(initialOperation?.id ?? null);

  useEffect(() => { dialog.current.showModal(); }, []);
  useEffect(() => { if (logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight; }, [log]);

  useEffect(() => {
    if (phase !== "planning") return;
    let current = true;
    setError("");
    void request("environment.plan", { ...(selected ? { select: selected } : {}), ...(ollamaModel ? { ollamaModel } : {}), choices }).then((result) => {
      if (!current) return;
      if (!result.ok) { setError(result.error); setPhase("review"); return; }
      setPlan(result.data);
      if (!selected) setSelected(result.data.items.filter((item) => item.status === "install" && !item.prerequisite).map((item) => item.target));
      setPhase("review");
    });
    return () => { current = false; };
  }, [phase]);

  useEffect(() => gate.onEvent((message) => {
    if (message.event !== "environment.setup") return;
    const data = message.data;
    // One setup runs at a time, so every setup event belongs to the operation on screen.
    opRef.current = data.operationId;
    if (data.type !== "done") setPhase((value) => value === "finished" ? "running" : value);
    if (data.type === "operation" || data.type === "done") setOperation(data.operation);
    if (data.type === "output") setLog((value) => (value + data.chunk).slice(-40_000));
    if (data.type === "ask") setAsks((value) => [...value, { askId: data.askId, target: data.target, request: data.request }]);
    if (data.type === "done") { setAsks([]); setPhase("finished"); onFinished?.(); }
  }), []);

  function toggle(target) {
    setSelected((value) => value.includes(target) ? value.filter((entry) => entry !== target) : [...value, target]);
    setPhase("planning");
  }
  function choose(target, recipeId) {
    setChoices((value) => ({ ...value, [target]: recipeId }));
    setPhase("planning");
  }
  async function apply() {
    setError("");
    setPhase("running");
    setLog("");
    const result = await request("environment.apply", { revision: plan.revision });
    if (!result.ok) { setError(result.error); setPhase("review"); return; }
    opRef.current = result.data.operationId;
  }
  async function answer(askId, value) {
    const result = await request("environment.answer", { askId, answer: value });
    if (!result.ok) setError(result.error);
    setAsks((list) => list.filter((entry) => entry.askId !== askId));
  }
  async function cancel() {
    if (opRef.current) await request("environment.cancel", { operationId: opRef.current });
  }

  const running = phase === "running";
  const installable = plan?.items.filter((item) => item.status === "install") ?? [];
  const ask = asks[0];
  return <dialog ref={dialog} className="setup-dialog" aria-labelledby="setup-title" onCancel={(event) => { event.preventDefault(); if (!running) onClose(); }}>
    <header className="dialog-heading"><h2 id="setup-title"><Wand2 size={15} aria-hidden="true" /> Configurar automaticamente</h2>
      <p>{phase === "finished" ? "Resultado verificado no ambiente." : running ? "Acompanhe cada passo. Se precisar de você, a pergunta aparece aqui." : "Revise o que será baixado e instalado. Nada roda antes de você aplicar."}</p></header>
    <div className="dialog-content" aria-busy={phase === "planning"}>
      {phase === "planning" && <p role="status">Montando o plano…</p>}
      {phase === "review" && plan && <>
        <ul className="setup-plan">{plan.items.map((item) => <li key={item.target}>
          <label className="setup-pick">
            {item.status === "install" && !item.prerequisite
              ? <input type="checkbox" checked={selected?.includes(item.target)} onChange={() => toggle(item.target)} />
              : <span aria-hidden="true" className="setup-pick-spacer" />}
            <strong>{item.label}</strong>
            {item.prerequisite && <Badge>Pré-requisito</Badge>}
            {item.status !== "install" && <Badge tone={item.status === "skip" ? "success" : "error"}>{item.status === "skip" ? "Já instalado" : "Sem receita"}</Badge>}
          </label>
          {item.reason && <small>{item.reason}</small>}
          {item.recipe && <div className="setup-recipe">
            <p>{item.recipe.label} · <small>origem: {item.recipe.source}</small></p>
            <div className="actions">
              {item.recipe.userScope && <Badge tone="success">Sem administrador</Badge>}
              {item.recipe.admin && <Badge tone="progress">Pede administrador</Badge>}
              {item.recipe.restart && <Badge tone="error">Exige reinício</Badge>}
              {item.recipe.after.length > 0 && <Badge>Ação sua depois: {item.recipe.after.map((action) => action.label).join("; ")}</Badge>}
            </div>
            <pre>{item.recipe.steps.map((step) => `${step.admin ? "[admin] " : ""}${step.script}`).join("\n")}</pre>
            {item.alternatives.length > 0 && <label>Outra forma<select value={item.recipe.id} onChange={(event) => choose(item.target, event.target.value)}>
              <option value={item.recipe.id}>{item.recipe.label}</option>
              {item.alternatives.map((alt) => <option key={alt.id} value={alt.id}>{alt.label}{alt.admin ? " (administrador)" : ""}</option>)}
            </select></label>}
          </div>}
        </li>)}</ul>
        {!plan.items.length && <p>Nada falta neste ambiente.</p>}
      </>}
      {(running || phase === "finished") && operation && <OperationSummary operation={operation} request={request}
        onChanged={(data) => { if (data?.operationId) { opRef.current = data.operationId; setLog(""); setPhase("running"); } else if (data) setOperation(data); onFinished?.(); }} />}
      {running && !operation && <p role="status">Iniciando…</p>}
      {ask && <AskPanel key={ask.askId} ask={ask} answer={answer} />}
      {(running || log) && <details open={running}><summary>Registro</summary><pre ref={logRef} className="setup-log" tabIndex={0} aria-label="Saída dos comandos">{log || "Sem saída ainda."}</pre></details>}
      {error && <p className="form-error" role="alert">{error}</p>}
    </div>
    <footer className="dialog-actions">
      {running ? <button className="danger" onClick={cancel}>Cancelar</button> : <button autoFocus onClick={onClose}>Fechar</button>}
      {phase === "review" && <button className="primary" disabled={!installable.length || !selected?.length} onClick={apply}>
        Aplicar {installable.length ? `(${installable.length})` : ""}
      </button>}
    </footer>
  </dialog>;
}
