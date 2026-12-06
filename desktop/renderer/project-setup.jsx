import { useEffect, useState } from "react";

const stepLabels = {
  pending: "Pendente", running: "Em execução", applied: "Aplicada",
  verified: "Verificada", unverified: "Aplicada · verificação pendente",
  "needs-review": "Requer revisão", failed: "Falhou", cancelled: "Cancelada",
};

function usePanelRequest(cwd, request, onResult) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function call(method, params = {}) {
    setBusy(true);
    setError("");
    try {
      const result = await request(method, { cwd, ...params });
      if (result.ok) { onResult(method, result.data); return result.data; }
      setError(result.error || "Não foi possível concluir esta etapa.");
    } catch (error) { setError(error.message); }
    finally { setBusy(false); }
  }
  return { busy, error, call };
}

export function ProjectSetupPanel({ cwd, request, providers, onChanged }) {
  const [opened, setOpened] = useState(false);
  const [inventory, setInventory] = useState(null);
  const [plan, setPlan] = useState(null);
  const [question, setQuestion] = useState("");
  const [providerId, setProviderId] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const { busy, error, call } = usePanelRequest(cwd, request, (method, data) => {
    setConfirmed(false);
    if (method === "projectSetup.inspect") setInventory(data);
    else if (method === "projectSetup.status") setPlan(data);
    else if (method === "projectSetup.plan") {
      setInventory(data.inventory);
      setQuestion(data.questions?.[0]?.message ?? "");
      if (data.plan) setPlan(data.plan);
    } else {
      setPlan(data);
      onChanged();
    }
  });

  useEffect(() => {
    if (!opened) return;
    let active = true;
    Promise.all([request("projectSetup.inspect", { cwd }), request("projectSetup.status", { cwd })]).then(([catalog, previous]) => {
      if (!active) return;
      if (catalog.ok) setInventory(catalog.data);
      if (previous.ok) setPlan(previous.data);
    });
    return () => { active = false; };
  }, [opened, cwd, request]);

  function generate(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const plugin = form.get("plugin");
    const host = form.get("host");
    const pluginUrl = form.get("pluginUrl").trim();
    const endpoint = form.get("endpoint").trim();
    const actions = [
      ...(plugin ? [{ kind: "plugin", id: plugin }] : []),
      ...(pluginUrl ? [{ kind: "install-plugin", url: pluginUrl }] : []),
      ...(endpoint ? [{ kind: "mcp", name: form.get("mcpName").trim() || "contexto-mcp", url: endpoint }] : []),
      ...(host ? [{ kind: "host", host }] : []),
    ];
    void call("projectSetup.plan", {
      goal: form.get("goal").trim(),
      ...(actions.length ? { actions } : providerId ? { providerId } : {}),
    });
  }
  const pending = plan?.steps.some((step) => ["pending", "running", "applied"].includes(step.state));
  const refresh = plan?.steps.some((step) => step.state === "needs-review" || step.state === "failed");
  return <details className="surface section" onToggle={(event) => setOpened(event.currentTarget.open)}>
    <summary className="padded">Configurar projeto por objetivo</summary>
    {opened && <>
      <form className="form-panel" onSubmit={generate}>
        <label>Objetivo do projeto<textarea name="goal" required maxLength={1500} placeholder="Ex.: ativar o Essentials e configurar o agente que uso neste projeto." /></label>
        <label>Origem do plano<select aria-label="Origem do plano" value={providerId} onChange={(e) => setProviderId(e.target.value)}>
          <option value="">Receitas ou seleção explícita</option>
          {(providers ?? []).map(({ id }) => <option key={id} value={id}>{id}</option>)}
          {(inventory?.hosts ?? []).filter((id) => ["claude-code", "codex"].includes(id)).map((id) =>
            <option key={id} value={"host:" + id}>{id} (assinatura)</option>)}
        </select></label>
        <details><summary>Escolher capacidades manualmente</summary>
          <div className="form-grid">
            <label>Plugin instalado<select name="plugin"><option value="">Sem alteração</option>{(inventory?.plugins ?? []).map((item) =>
              <option key={item.id} value={item.id}>{item.label}{item.enabled ? " (ativo)" : ""}</option>)}</select></label>
            <label>Host<select name="host"><option value="">Sem alteração</option>{(inventory?.hosts ?? []).map((id) =>
              <option key={id} value={id}>{id}</option>)}</select></label>
            <label>URL Git do plugin<input name="pluginUrl" type="url" /></label>
            <label>Endereço MCP<input name="endpoint" type="url" /></label>
            <label>Nome do MCP<input name="mcpName" placeholder="contexto-mcp" /></label>
          </div>
        </details>
        <div className="actions"><button className="primary" disabled={busy}>Gerar plano de projeto</button></div>
        {question && <p role="status">{question}</p>}
      </form>
      {error && <p className="padded form-error" role="alert">{error}</p>}
      {plan && <div className="padded">
        <h3>{plan.goal}</h3>
        <p>Ambiente {plan.environment}{plan.cancelled ? " · Cancelado" : ""}</p>
        <ol className="op-steps">{plan.steps.map((step) => <li key={step.id} className="op-step"><div>
          <strong>{step.description} · {stepLabels[step.state]}</strong>
          {step.effects?.map((effect) => <p key={effect}>{effect}</p>)}
          {step.evidence && <p>{step.evidence}</p>}
          {step.manual?.acknowledgedAt && <p>Validação manual registrada.</p>}
          {step.manual && !step.manual.acknowledgedAt && !plan.cancelled &&
            <button type="button" disabled={busy} onClick={() => void call("projectSetup.answer", { id: plan.id, stepId: step.id })}>Registrar que conferi no host</button>}
        </div></li>)}</ol>
        {!plan.cancelled && <div className="actions">
          {pending && !refresh && !plan.approval && <>
            <label className="check-line"><input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />Revisei os efeitos acima</label>
            <button className="primary" disabled={busy || !confirmed} onClick={() => void call("projectSetup.apply", { id: plan.id, revision: plan.revision })}>Aplicar plano aprovado</button>
          </>}
          {pending && !refresh && plan.approval && <button disabled={busy} onClick={() => void call("projectSetup.resume", { id: plan.id })}>Retomar configuração</button>}
          {refresh && <button disabled={busy} onClick={() => void call("projectSetup.refresh", { id: plan.id })}>Revisar efeitos atualizados</button>}
          {plan.steps.some((step) => step.state === "unverified") && <button disabled={busy} onClick={() => void call("projectSetup.recheck", { id: plan.id })}>Verificar novamente</button>}
          {(pending || refresh) && <button disabled={busy} onClick={() => void call("projectSetup.cancel", { id: plan.id })}>Cancelar plano</button>}
        </div>}
      </div>}
    </>}
  </details>;
}

export function WorkContextPanel({ cwd, request }) {
  const [context, setContext] = useState(null);
  const [result, setResult] = useState(null);
  const { busy, error, call } = usePanelRequest(cwd, request, (method, data) => {
    if (method === "workContext.read" || method === "workContext.source" || method === "workContext.delivery") setContext(data);
    else setResult(data);
  });
  function save(event, type) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const entry = { id: data.get("id").trim(), version: Number(data.get("version")), label: data.get("label").trim() };
    if (type === "delivery") {
      const [id, version] = data.get("source").split("@");
      entry.source = { id, version: Number(version) };
      const decision = data.get("decision").trim();
      if (decision) {
        const [memoryId, memoryVersion] = decision.split("@");
        entry.decision = { id: memoryId, version: Number(memoryVersion), scope: "project" };
      }
    }
    void call("workContext." + type, { entry });
  }
  return <details className="surface section" onToggle={(event) => {
    if (event.currentTarget.open && !context) void call("workContext.read");
  }}>
    <summary className="padded">Fontes, entregas e contexto do projeto</summary>
    <form className="form-panel" onSubmit={(event) => save(event, "source")}>
      <div className="form-grid">
        <label>ID da fonte<input name="id" required placeholder="briefing" /></label>
        <label>Versão da fonte<input name="version" type="number" min="1" defaultValue="1" required /></label>
      </div>
      <label>Referência da fonte<input name="label" required placeholder="Briefing da campanha" /></label>
      <div className="actions"><button disabled={busy}>Registrar fonte</button></div>
    </form>
    {!!context?.sources?.length && <form className="form-panel" onSubmit={(event) => save(event, "delivery")}>
      <div className="form-grid">
        <label>ID da entrega<input name="id" required /></label>
        <label>Versão da entrega<input name="version" type="number" min="1" defaultValue="1" required /></label>
      </div>
      <label>Nome da entrega<input name="label" required /></label>
      <label>Versão da fonte<select name="source">{context.sources.map((source) => <option key={source.id + "@" + source.version} value={source.id + "@" + source.version}>{source.label} · v{source.version}</option>)}</select></label>
      <label>Decisão da memória<select name="decision"><option value="">Sem decisão vinculada</option>
        {context.choices?.map((item) => <option key={item.id} value={item.id + "@" + item.version}>{item.title} · v{item.version}</option>)}
      </select></label>
      <div className="actions">
        <button disabled={busy}>Vincular entrega</button>
        <button type="button" disabled={busy} onClick={(event) => {
          const selected = new FormData(event.currentTarget.form).get("source");
          void call("workContext.impact", { id: selected.split("@")[0] });
        }}>Ver impacto da fonte</button>
      </div>
    </form>}
    <form className="form-panel" onSubmit={(event) => {
      event.preventDefault();
      const form = new FormData(event.currentTarget);
      void call("workContext.retrieve", { query: form.get("query"), useJev: form.has("useJev") });
    }}>
      <label>Buscar contexto<input name="query" required maxLength={1000} /></label>
      <label className="check-line"><input type="checkbox" name="useJev" />Consultar Jev local</label>
      <div className="actions"><button disabled={busy}>Preparar contexto</button></div>
    </form>
    {error && <p className="padded form-error" role="alert">{error}</p>}
    {result?.deliveries && <div className="padded"><h3>Entregas para revisar</h3>
      {result.deliveries.length ? <ul>{result.deliveries.map((item) => <li key={item.id}>{item.label} · fonte v{item.source.version}</li>)}</ul> : <p>Nenhuma entrega afetada.</p>}
    </div>}
    {result?.bytes !== undefined && <div className="padded"><p>{result.bytes} bytes de contexto · {result.refs.length} decisões</p>
      {result.advice === "fallback" && <p>Seleção básica utilizada.</p>}
      {result.sources?.length > 0 && <ul>{result.sources.map((item) => <li key={item.id + "@" + item.version}>{item.label} · v{item.version}</li>)}</ul>}
      <pre>{result.text || "Nenhuma memória compatível com a busca."}</pre>
    </div>}
  </details>;
}