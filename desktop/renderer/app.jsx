import { ProjectSetupPanel, WorkContextPanel } from "./project-setup.jsx";
import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  ArrowRight, ChartNoAxesColumnIncreasing, ChevronRight, CircleAlert, CircleCheck, CircleDot,
  CircleHelp, ClipboardList, Clock3, FileText, FolderGit2, FolderOpen, GitCompareArrows,
  Layers, Network, Play, Plus, Plug, RefreshCw, Shield, Square, Terminal, Trash2, TriangleAlert, X,
} from "lucide-react";
import { AgentsPage, SkillsPage } from "./library.jsx";
import { OperationDetails, PendingPage } from "./pending.jsx";
import { TaskHistory } from "./history.jsx";
import { CodeMapPage } from "./codemap.jsx";
import { MemoryPage, MemoryPicker } from "./memory.jsx";
import { ContextHelp, helpErrorCode, HelpDrawer as IntegHelpDrawer } from "./help.jsx";
import { GateSculpture } from "./gate-sculpture.jsx";
import { CostTimeline, Usage } from "./usage.jsx";
import { EnvironmentPanel, unavailableReason } from "./environment.jsx";
import { SetupDialog } from "./setup.jsx";
import { AddPluginDialog, PluginsPanel } from "./plugins.jsx";
import { JevPanel, jevTestSummary, verdictLabel } from "./jev.jsx";
import { envLabel, RuntimeInstallPrompt, WslPanel } from "./wsl.jsx";

const gate = window.gatewright;
const states = {
  RUNNING: "Em execução", PAUSED: "Pausada", PASSED: "Concluída", FAILED: "Falhou", CANCELLED: "Cancelada", IDLE: "Pronta",
};
const pages = [
  ["project", "Projeto", FolderGit2], ["execution", "Tarefas", ClipboardList],
  ["usage", "Custos", ChartNoAxesColumnIncreasing], ["settings", "Integrações", Plug],
  ["agents", "Agentes", Layers], ["skills", "Skills", FileText],
];
const leaf = (path) => path.split(/[\\/]/).filter(Boolean).at(-1) || path;
const empty = { hosts: [], providers: [], skills: [], skillDetails: [], agents: [], linkedProjects: [], integrations: { jev: false, mcp: [], packages: [] } };

function Brand() {
  return <div className="brand"><span className="brand-mark" aria-hidden="true"><i /><i /></span><span>Gatewright</span></div>;
}

function Status({ children, tone = "neutral" }) {
  return <span className={`badge ${tone}`}><span aria-hidden="true" />{children}</span>;
}

function PageHeading({ title, children, actions }) {
  return <header className="page-heading">
    <div><h1>{title}</h1>{children && <p>{children}</p>}</div>{actions}
  </header>;
}

function Empty({ title, children, action }) {
  return <section className="empty surface"><h1>{title}</h1><p>{children}</p>{action}</section>;
}

function Modal({ modal, notice, onClose }) {
  const dialog = useRef(null);
  const [pending, setPending] = useState(false);
  useEffect(() => {
    dialog.current.showModal();
  }, []);
  async function decide(action) {
    setPending(true);
    try { await action(); } finally { setPending(false); }
  }
  return <dialog ref={dialog} aria-labelledby="modal-title" onCancel={(event) => {
    event.preventDefault();
    if (!pending) onClose();
  }}>
    <header className="dialog-heading"><h2 id="modal-title">{modal.title}</h2>{modal.summary && <p>{modal.summary}</p>}</header>
    <div className="dialog-content">{modal.body}{notice.tone === "error" && <p className="form-error" role="alert">{notice.text}</p>}</div>
    <footer className="dialog-actions">
      <button autoFocus disabled={pending} onClick={onClose}>Voltar</button>
      {modal.reload && <button disabled={pending} onClick={() => decide(modal.reload)}><RefreshCw size={14} />Reabrir diff</button>}
      {modal.reject && <button className="danger" disabled={pending} onClick={() => decide(modal.reject)}>Recusar</button>}
      {modal.confirm && <button className="primary" disabled={pending} onClick={() => decide(modal.confirm)}>
        {pending ? modal.pendingLabel ?? "Aguarde…" : modal.label}
      </button>}
    </footer>
  </dialog>;
}

function FlowQuestions({ data, notice, onAnswer, onStop }) {
  const dialog = useRef(null);
  const [pending, setPending] = useState(false);
  useEffect(() => { dialog.current.showModal(); }, []);
  async function submit(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const answers = Object.fromEntries(data.questions.map(({ id, type }) => [
      id, type === "confirm" ? form.has(id) : type === "multiselect" ? form.getAll(id) : form.get(id) ?? "",
    ]));
    setPending(true);
    try { await onAnswer(answers); } finally { setPending(false); }
  }
  return <dialog ref={dialog} aria-labelledby="flow-title" onCancel={(event) => event.preventDefault()}>
    <form onSubmit={submit}>
      <header className="dialog-heading"><h2 id="flow-title">{data.title}</h2><p>Revise a etapa antes de continuar.</p></header>
      <div className="dialog-content">
        {data.output && <pre>{data.output}</pre>}
        {notice.tone === "error" && <p className="form-error" role="alert">{notice.text}</p>}
        {data.diff && <details><summary>Ver alterações no repositório</summary><pre>{data.diff}</pre></details>}
        {data.questions.map(({ id, prompt, type, options = [] }) => <fieldset key={id}>
          <legend>{prompt}</legend>
          {type === "confirm" ? <label className="check"><input name={id} type="checkbox" />Aprovo esta etapa</label>
            : type === "select" ? <select name={id} aria-label={prompt}>{options.map((option) => <option key={option}>{option}</option>)}</select>
              : type === "multiselect" ? options.map((option) => <label className="check" key={option}>
                <input name={id} type="checkbox" value={option} />{option}
              </label>) : <input name={id} aria-label={prompt} />}
        </fieldset>)}
      </div>
      <footer className="dialog-actions"><button className="danger" type="button" disabled={pending} onClick={onStop}>Encerrar fluxo</button>
        <button className="primary" disabled={pending}>Continuar</button></footer>
    </form>
  </dialog>;
}

function ResumedRunPanel({ title, onResume, onStop }) {
  const dialog = useRef(null);
  const [pending, setPending] = useState(false);
  useEffect(() => { dialog.current.showModal(); }, []);
  async function act(fn) {
    setPending(true);
    try { await fn(); } finally { setPending(false); }
  }
  return <dialog ref={dialog} aria-labelledby="resumed-run-title" onCancel={(event) => event.preventDefault()}>
    <header className="dialog-heading">
      <h2 id="resumed-run-title">{title}</h2>
      <p>O Gatewright foi fechado enquanto este passo estava em execução. Deseja retomar ou encerrar?</p>
    </header>
    <div className="dialog-content" />
    <footer className="dialog-actions">
      <button className="danger" disabled={pending} onClick={() => act(onStop)}>Encerrar</button>
      <button className="primary" disabled={pending} onClick={() => act(onResume)}>Retomar</button>
    </footer>
  </dialog>;
}

function Project({ cwd, projectEnv, data, loading, recents, busy, open, choose, chooseIn, connect, navigate, removeProject }) {
  const otherProjects = recents.filter((item) => (item.location ?? item.path) !== cwd || (item.env ?? "local") !== projectEnv);
  const detected = data.hosts.filter((host) => host.installed).length;
  return <>
    {cwd ? <section className="surface project-hero">
      <div className="project-hero-copy">
        <h1>{leaf(cwd)}</h1>
        <p className="project-path" title={cwd}>{projectEnv && projectEnv !== "local" && <span className="tag env-tag">{envLabel(projectEnv)}</span>} {cwd}</p>
        <button className="primary" onClick={() => navigate("execution")}><Plus size={17} aria-hidden="true" />Nova tarefa</button>
      </div>
      <GateSculpture />
    </section> : <Empty title="Abra um projeto para começar" action={
      <button className="primary" onClick={choose}><FolderOpen size={15} aria-hidden="true" />Abrir pasta…</button>
    }>
      Escolha a pasta do repositório que você quer usar.
    </Empty>}
    {cwd && <div className="dashboard-grid">
      <section className="surface table-panel project-hosts">
        <header className="panel-heading">
          <div><h2>Integrações com o terminal</h2><p>Confira o suporte a MCP e hooks antes de configurar.</p></div>
          {data.hosts.length > 0 && <span className="tag">{detected} de {data.hosts.length} detectados</span>}
        </header>
        {loading && !data.hosts.length && <p className="table-empty" role="status">Procurando ferramentas do terminal…</p>}
        {!!data.hosts.length && <div className="table-wrap" tabIndex={0} role="region" aria-label="Integrações com o terminal"><table className="host-table">
          <thead><tr><th scope="col">Ferramenta</th><th scope="col">Instalação</th><th scope="col">Recursos suportados</th><th scope="col"><span className="sr-only">Ações</span></th></tr></thead>
          <tbody>{data.hosts.map((host) => <tr key={host.id}>
            <th scope="row">
              <div className="host-name"><Terminal size={15} aria-hidden="true" /><div><strong>{host.name}</strong>
                {host.version && <small title={host.version}>{host.version}</small>}</div></div>
            </th>
            <td><Status tone={host.installed ? "success" : "neutral"}>{host.installed ? "Detectado" : "Não instalado"}</Status></td>
            <td>{host.hooks ? "MCP + hooks" : "MCP"}</td>
            <td><button className="table-action" aria-label={`Revisar conexão de ${host.name}`} onClick={() => connect(host)}>
              Revisar <ChevronRight size={14} aria-hidden="true" />
            </button></td>
          </tr>)}</tbody>
        </table></div>}
      </section>
      <CostTimeline dailyUsage={data.usage?.byDay} compact controls={
        <button className="project-cost-link" aria-label="Ver custos do projeto" onClick={() => navigate("usage")}>Ver custos <ArrowRight size={14} aria-hidden="true" /></button>
      } />
    </div>}
    {!!otherProjects.length && <section className="section surface table-panel">
      <header className="panel-heading"><h2>Projetos recentes</h2></header>
      <div className="rows">{otherProjects.map(({ path, name, env, location }) => <div key={path} className="recent-row">
        <button className="recent" onClick={() => open(path)} disabled={busy}>
          <Clock3 size={15} aria-hidden="true" /><span><strong>{name}{env && env !== "local" && <span className="tag env-tag">{envLabel(env)}</span>}</strong><small>{location ?? path}</small></span><ChevronRight size={15} aria-hidden="true" />
        </button>
        <button className="recent-remove" aria-label={`Remover ${name} da lista`} title="Remover da lista" disabled={busy} onClick={() => removeProject(path, name)}>
          <Trash2 size={15} aria-hidden="true" />
        </button>
      </div>)}</div>
    </section>}
    <WslPanel busy={busy} openFolder={chooseIn} current={projectEnv} />
  </>;
}

const OTHER_MODEL = "__other__";

/** Model dropdown filled by the selected tool/provider itself (models.list); "Outro…" keeps free typing. */
function ModelPicker({ cwd, engine, model, setModel, request, disabled }) {
  const [list, setList] = useState(null);
  const [typing, setTyping] = useState(false);
  useEffect(() => {
    if (!engine) { setList(null); return; }
    let live = true;
    setList(null);
    void request("models.list", { cwd, engine }).then((result) => { if (live) setList(result.ok ? result.data : { models: [], note: result.error }); });
    return () => { live = false; };
  }, [cwd, engine]);
  const models = list?.models ?? [];
  const known = !model || models.some(({ id }) => id === model);
  const other = typing || !known;
  return <label>Modelo
    <select name="model" value={other ? OTHER_MODEL : model} disabled={disabled || !list} aria-busy={!list} onChange={(event) => {
      if (event.target.value === OTHER_MODEL) { setTyping(true); return; }
      setTyping(false);
      setModel(event.target.value);
    }}>
      <option value="">{list ? "Padrão da ferramenta" : "Carregando modelos…"}</option>
      {models.map(({ id, label, isDefault }) => <option key={id} value={id}>{label}{isDefault ? " (padrão)" : ""}</option>)}
      <option value={OTHER_MODEL}>Outro…</option>
    </select>
    {other && <input name="model-id" value={model} onChange={(event) => setModel(event.target.value)} placeholder="ID do modelo" aria-label="ID do modelo" disabled={disabled} autoFocus={typing} />}
    {list?.note && <small>{list.note}</small>}
  </label>;
}

function Execution({ options, engine, setEngine, agents, agent, setAgent, model, setModel, task, setTask, state, busy, running, canReview, reviewBlocked, onSetup, log, start, cancel, review, memoryPicker, modelPicker }) {
  const transcript = useRef(null);
  useEffect(() => {
    const panel = transcript.current;
    if (panel) panel.scrollTop = panel.scrollHeight;
  }, [log]);
  return <>
    <PageHeading title="Tarefas">Execute um objetivo direto ou passe pela revisão de um plano SDD.</PageHeading>
    <div className="execution-grid">
      <section className="surface">
        <header className="panel-heading"><h2>Definir tarefa</h2></header>
        <form className="form-panel" onSubmit={(event) => { event.preventDefault(); start(false); }}>
        <div className="form-grid"><label>Ferramenta ou provedor<select value={engine} onChange={(event) => setEngine(event.target.value)} disabled={busy}>
          {!options.length && <option value="">Nenhum disponível</option>}
          {options.map(({ id, name }) => <option value={id} key={id}>{name}</option>)}
        </select></label>
        {modelPicker}</div>
        {!!agents.length && <label>Agente<select value={agent} onChange={(event) => setAgent(event.target.value)} disabled={busy}>
          <option value="">Sem agente</option>{agents.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
        </select></label>}
        {memoryPicker}
        <label>Objetivo<textarea rows="4" value={task} onChange={(event) => setTask(event.target.value)} placeholder="Ex.: revise as mudanças da API do catálogo." maxLength={48000} disabled={busy} /></label>
        <div className="actions">
          <button className="primary" disabled={busy || !engine || !task.trim()}><Play size={14} aria-hidden="true" />Executar tarefa</button>
          <button type="button" disabled={busy || !engine || engine.startsWith("provider:") || !task.trim()} onClick={() => start(true)}>Iniciar fluxo SDD</button>
          {busy && <button type="button" className="danger" disabled={state !== "RUNNING"} onClick={cancel}><Square size={13} aria-hidden="true" />Cancelar execução</button>}
        </div>
        </form>
      </section>
      <section className="surface execution-log">
        <div className="panel-heading"><h2>Registro da tarefa</h2>
          <Status tone={running || state === "PAUSED" ? "progress" : state === "PASSED" ? "success" : (state === "FAILED" || state === "CANCELLED") ? "error" : "neutral"}>{states[state] || state}</Status>
        </div>
        <div ref={transcript} className="transcript" tabIndex={0} aria-label="Registro da tarefa">
          {log ? <pre>{log}</pre> : <p>A saída aparece quando a tarefa começa.</p>}
        </div>
        <div className="panel-actions">
          {reviewBlocked && <small id="review-unavailable">Revisão de diff indisponível. {reviewBlocked.text} {reviewBlocked.fix}</small>}
          {reviewBlocked && <button type="button" onClick={() => onSetup(reviewBlocked.capabilities)}>Configurar</button>}
          <button disabled={!canReview || !!reviewBlocked} aria-describedby={reviewBlocked ? "review-unavailable" : undefined} onClick={review}><GitCompareArrows size={14} aria-hidden="true" />Abrir diff</button>
        </div>
      </section>
    </div>
  </>;
}

function Settings({ data, saveProvider, propose, testIntegration, connect }) {
  const [providerId, setProvider] = useState("");
  const [saving, setSaving] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [diagnostics, setDiagnostics] = useState({});
  const configLabel = { configured: "Aplicada", pending: "Pendente", review: "Requer revisão" };
  // Installed subscription CLIs that can generate proposals, offered as "host:<id>".
  const cliHosts = data.hosts.filter((host) => host.installed && ["claude-code", "codex"].includes(host.id));

  async function test(name) {
    setDiagnostics((current) => ({ ...current, [name]: { pending: true } }));
    const result = await testIntegration(name);
    const diagnostic = result.ok
      ? { message: `${result.data.name} ${result.data.version} respondeu.`, tone: "success" }
      : { message: result.error, tone: "error" };
    setDiagnostics((current) => ({ ...current, [name]: diagnostic }));
  }

  function connectionCheck(name, ready, label) {
    const status = diagnostics[name];
    return <div className="connection-check">
      <button type="button" onClick={() => test(name)} disabled={!ready || status?.pending}
        aria-label={`${label} ${name}`}>{status?.pending ? "Testando…" : label}</button>
      {status?.message && <Status tone={status.tone}>{status.message}</Status>}
    </div>;
  }
  return <>
    <PageHeading title="Integrações">Conecte ferramentas, instale integrações e configure provedores para este projeto.</PageHeading>
    <div className="settings-grid">
      <section className="surface">
        <header className="panel-heading"><div><h2>Provedor de modelos</h2><p>Use uma API ou proxy compatível com o Chat Completions da OpenAI.</p></div></header>
        <form className="form-panel" onSubmit={async (event) => {
          event.preventDefault();
          const form = event.currentTarget;
          const values = Object.fromEntries(new FormData(form));
          const provider = { id: values.id.trim(), endpoint: values.endpoint.trim(), model: values.model.trim() };
          if (values.key.trim()) provider.keyEnv = values.key.trim();
          setSaving(true);
          try { if (await saveProvider(provider)) form.reset(); } finally { setSaving(false); }
        }}>
          <div className="form-grid">
            <label>ID do provedor<input name="id" placeholder="proxy-equipe" required /></label>
            <label>URL base<input name="endpoint" type="url" placeholder="https://exemplo.com/v1" required /></label>
            <label>Modelo<input name="model" required /></label>
            <label>Variável de ambiente da chave<input name="key" placeholder="OPENROUTER_API_KEY" /></label>
          </div>
          <div className="actions"><button disabled={saving}>{saving ? "Salvando…" : "Salvar provedor"}</button></div>
        </form>
      </section>
      <section className="surface">
        <header className="panel-heading"><div><h2>Instalar ou conectar com IA</h2><p>Descreva o que você quer integrar. Revise a origem e o que será aplicado.</p></div></header>
        <form className="form-panel" onSubmit={async (event) => {
          event.preventDefault();
          const form = new FormData(event.currentTarget);
          setGenerating(true);
          try { await propose({ providerId: form.get("provider"), model: form.get("model").trim(), prompt: form.get("prompt").trim(), reference: form.get("reference").trim() }); }
          finally { setGenerating(false); }
        }}>
          <div className="form-grid"><label>Provedor<select name="provider" value={providerId || data.providers[0]?.id || ""} onChange={(event) => setProvider(event.target.value)}>
            {data.providers.map(({ id }) => <option key={id} value={id}>{id === "ollama" ? "Ollama" : id}</option>)}
            {cliHosts.map((host) => <option key={host.id} value={`host:${host.id}`}>{host.name} (assinatura)</option>)}
          </select></label><label>Modelo<input name="model" placeholder="Informe o ID ao usar Ollama" /></label></div>
          <label>Mudança<textarea name="prompt" rows="3" maxLength={4000} required placeholder="Ex.: conecte o MCP em https://exemplo.com/mcp." /></label>
          <p>Você pode indicar um pacote MCP do npm, uma imagem Docker, um repositório Git, Graphify ou Jev.</p>
          <details><summary>Anexar instruções de instalação</summary>
            <label>Trecho da documentação<textarea name="reference" rows="3" maxLength={12000} placeholder="Cole a fonte, os pré-requisitos e a versão." /></label>
            <p>O provedor escolhido recebe o pedido e este trecho. Remova chaves e tokens antes de enviar.</p>
          </details>
          <div className="actions"><button className="primary" disabled={generating || !data.providers.length}>{generating ? "Gerando proposta…" : "Gerar proposta"}</button></div>
        </form>
      </section>
    </div>
    <section className="section surface">
      <header className="panel-heading"><div><h2>Diagnóstico da conexão</h2><p>Confira a instalação do host e os arquivos deste projeto. O teste MCP abre uma conexão local com o Gatewright.</p></div></header>
      <div className="table-wrap" tabIndex={0} role="region" aria-label="Configurações e projetos"><table>
        <thead><tr><th scope="col">Ferramenta</th><th scope="col">Instalação</th><th scope="col">Configuração</th><th scope="col">Ação</th></tr></thead>
        <tbody>{data.hosts.map((host) => <tr key={host.id}>
          <th scope="row">{host.name}</th>
          <td>{host.installed ? <Status tone="success">{host.version || "Detectada"}</Status> : "Não detectada"}</td>
          <td><Status tone={host.configuration === "configured" ? "success" : host.configuration === "review" ? "error" : "neutral"}>{configLabel[host.configuration]}</Status></td>
          <td><button type="button" aria-label={`Revisar configuração do ${host.name}`} onClick={() => connect(host)}>Revisar</button></td>
        </tr>)}</tbody>
      </table></div>
      <div className="form-panel">{connectionCheck("gatewright", true, "Testar MCP do Gatewright")}</div>
    </section>
    <section className="section surface"><header className="panel-heading"><h2>Integrações do projeto</h2></header>
      <div className="form-panel">
        <ul className="library-list">
          <li><strong>Jev</strong><p>{data.integrations.jev ? "Configurado para este projeto" : "Sem configuração de projeto"}</p></li>
          {data.integrations.mcp.map(({ name, ready, type, url }) => <li key={`mcp-${name}`}>
            <strong>{name} · MCP {type === "stdio" ? "local" : "HTTP"}</strong>
            <p>{ready ? (url || "Servidor registrado no projeto.") : "Aguardando graphify-out/graph.json."}</p>
            {ready ? connectionCheck(name, true, type === "stdio" ? "Iniciar e testar MCP" : "Testar MCP")
              : <p>Gere o grafo, atualize esta tela e revise a configuração do host.</p>}
          </li>)}
          {data.integrations.packages.map(({ id, version, containerId, via }) => <li key={`package-${id}`}>
            <strong>{id}</strong><p>{containerId ? "Contêiner criado" : "Instalação registrada"}{version ? ` · ${version}` : ""}</p>
            {via && <p>{via}</p>}
          </li>)}
        </ul>
        <h2>Projetos vinculados</h2>
        {data.linkedProjects.length ? <ul className="asset-list">{data.linkedProjects.map((path) => <li key={path}>{path}</li>)}</ul> : <p>Nenhum projeto vinculado.</p>}
      </div>
    </section>
  </>;
}

// ── IntegrationsPage ─────────────────────────────────────────────────────────

// Derives a human-readable label for a change field value.
function changeField(change, field) {
  if (!change || change[field] == null) return null;
  const v = change[field];
  if (typeof v === "string") return v;
  if (typeof v === "object" && v !== null) return JSON.stringify(v);
  return String(v);
}

// Step status → {icon, tone css class}
function stepMeta(status) {
  switch (status) {
    case "succeeded": return { Icon: CircleCheck, cls: "step-ok" };
    case "failed":    return { Icon: TriangleAlert, cls: "step-err" };
    case "running":   return { Icon: Clock3, cls: "step-run" };
    case "skipped":   return { Icon: CircleDot, cls: "step-skip" };
    case "unknown":   return { Icon: CircleAlert, cls: "step-unk" };
    default:          return { Icon: CircleDot, cls: "step-pend" };
  }
}

// Verification status → tone string for <Status>
function verificationTone(v) {
  if (v === "passed") return "success";
  if (v === "failed") return "error";
  if (v === "checking") return "progress";
  return "neutral";
}

function verificationLabel(result) {
  if (!result) return "Sem resultado";
  if (result.pending) return "Verificando…";
  const { verification, configured, artifactReady } = result;
  if (!configured) return "Não configurada";
  if (artifactReady === false) return "Aguardando artefato";
  if (verification === "passed") return "Verificado";
  if (verification === "failed") return result.errorCode ? `Falhou · ${result.errorCode}` : "Falhou";
  if (verification === "checking") return "Verificando…";
  if (verification === "unknown") return "Evidência vencida";
  return "Registrado";
}

function IntegrationsPage({ cwd, cwdRef: cwdRefProp, data, operations, opsRef, saveProvider, propose, testIntegration, connect, bridgeRequest, refresh, onOperation, onSetup, onSetupOperation, setupActive }) {
  // ── local state ──────────────────────────────────────────────────────────
  const [helpOpen, setHelpOpen] = useState(false);
  const helpBtnRef = useRef(null);

  // Per-integration health results (name → DiagnosticResult | {pending:true} | null)
  const [health, setHealth] = useState({});
  // Last Jev test (from the Jev panel or the health row); null until one ran.
  const [jevLast, setJevLast] = useState(null);
  const [jevTesting, setJevTesting] = useState(false);

  // Proposal under review: { revision, change, plan, applyError, applying }
  const [proposal, setProposal] = useState(null);
  const [operationNotice, setOperationNotice] = useState("");

  // Track last seq per operationId to guard out-of-order events
  const lastSeqRef = useRef({});

  // Listen to integration.progress events forwarded from App via onProgressEvent
  // (App calls setOpsState; we receive the live ops snapshot via `operations` prop)

  // ── helpers ──────────────────────────────────────────────────────────────

  // Find the operation for the current proposal (by revision).
  // Merge in live event-driven step data from opsRef (keyed by operationId).
  // Event steps take priority over snapshot steps for the same id; seq guard
  // already applied upstream so we don't need to re-check seq here.
  const activeOp = (() => {
    if (!proposal?.revision) return null;
    const snap = (operations || []).find((op) => op.revision === proposal.revision);
    if (!snap) {
      const live = [...(opsRef?.current?.entries() ?? [])].find(([, value]) => value.revision === proposal.revision);
      if (!live) return null;
      const steps = Object.values(live[1].steps).map((step) => ({ ...step, id: step.stepId ?? step.id }));
      return { id: live[0], revision: proposal.revision, status: steps.some((step) => step.status === "failed") ? "partial" : "running", steps };
    }
    if (!opsRef?.current?.has(snap.id)) return snap;
    const live = opsRef.current.get(snap.id);
    if (!live) return snap;
    // Build merged steps: start from snapshot, overlay any event-updated steps
    const merged = (snap.steps || []).map((s) => {
      const liveStep = live.steps[s.id];
      return liveStep ? { ...s, ...liveStep } : s;
    });
    return { ...snap, steps: merged };
  })();

  async function testCodex() {
    setHealth((value) => ({ ...value, codexNative: { pending: true } }));
    const result = await bridgeRequest("terminal.test", { cwd, host: "codex" });
    if (cwdRefProp.current !== cwd) return;
    setHealth((value) => ({ ...value, codexNative: result.ok ? result.data : { ready: false, message: result.error } }));
  }

  // Test one integration by name
  async function testOne(name) {
    setHealth((h) => ({ ...h, [name]: { pending: true } }));
    const result = await testIntegration(name);
    if (cwdRefProp.current !== cwd) return;
    if (result.ok) {
      setHealth((h) => ({ ...h, [name]: result.data }));
    } else {
      setHealth((h) => ({ ...h, [name]: { errorCode: result.error, verification: "failed", configured: false, artifactReady: null, actions: [] } }));
    }
  }

  // Handle the propose flow — called by the form in Settings (via propose prop).
  // We intercept by wrapping propose: when a valid proposal comes back (revision present),
  // we store it locally instead of opening the global modal.
  async function handlePropose(input) {
    // Reset any previous proposal
    setProposal(null);
    await propose(input, (rev, change, plan) => {
      // This callback is invoked by App's propose when it has a revision —
      // we intercept at the IntegrationsPage level via the wrapper below.
    });
  }

  // proposalInterceptor: wraps App's propose; App calls it normally but we
  // trap proposals with a revision to render them in our own UI instead of modal.
  // Pattern: IntegrationsPage passes its own `proposeForPage` down to Settings.
  const [generating, setGenerating] = useState(false);
  const [intent, setIntent] = useState("auto");
  const [pluginInput, setPluginInput] = useState(null);
  const [pluginRevision, refreshPluginCards] = useState(0);
  const [lastMcp, setLastMcp] = useState(null);

  const [proposeError, setProposeError] = useState("");
  const [providerId, setProviderId] = useState("");
  const [buildError, setBuildError] = useState("");

  // Structured path: build a deterministic recipe straight from form fields (no LLM),
  // then hand it to the same review/apply flow as proposeForPage.
  async function buildForPage(recipe) {
    setBuildError("");
    setProposal(null);
    setGenerating(true);
    const result = await bridgeRequest("customize.build", { cwd, recipe });
    setGenerating(false);
    if (!result.ok || cwdRefProp.current !== cwd) {
      if (result.error) setBuildError(result.error);
      return;
    }
    const { revision, change, plan } = result.data;
    if (!revision) { setBuildError("Não foi possível montar a proposta."); return; }
    setProposal({ revision, change, plan, applyError: "", applying: false });
  }

  async function proposeForPage(input) {
    setProposeError("");
    setProposal(null);
    setGenerating(true);
    const result = await bridgeRequest("customize.propose", { cwd, ...input });
    setGenerating(false);
    if (!result.ok || cwdRefProp.current !== cwd) {
      if (result.error) setProposeError(result.error);
      return;
    }
    const { revision, message, change, plan, pluginInput: source, phase, choices } = result.data;
    if (source) { setPluginInput(source); return; }
    if (choices) { setProposeError(message + " Use o campo Tipo de integração."); return; }
    if (!revision) {
      setProposeError((phase === "source" ? "Origem: " : phase === "provider" ? "Proposta da IA: " : "") + (message || "Não foi possível montar a proposta."));
      return;
    }
    setProposal({ revision, change, plan, applyError: "", applying: false });
  }

  async function applyProposal() {
    if (!proposal || proposal.applying) return;
    setProposal((p) => ({ ...p, applying: true, applyError: "" }));
    const result = await bridgeRequest("customize.apply", { cwd, revision: proposal.revision });
    if (cwdRefProp.current !== cwd) return;
    if (result.ok) {
      const { change } = proposal;
      const mcpName = change.kind === "mcp-http" || change.kind === "npm-mcp" || change.kind === "container" || change.mcpUrl ? change.name : null;
      setLastMcp(mcpName);
      setOperationNotice(result.data?.warning ?? (mcpName
        ? "MCP configurado. Teste a conexão e reaplique a configuração do host que vai usá-lo."
        : change.kind === "git-project" ? "Repositório baixado e vinculado ao projeto." : "Configuração aplicada ao projeto."));
      setProposal(null);
      void refresh();
    } else {
      setProposal((p) => p ? { ...p, applying: false, applyError: "Aplicação: " + (result.error || "Erro ao aplicar.") } : p);
      void refresh();
    }
  }

  // ── derive support column fields from the change object ──────────────────
  function changeFields(change) {
    if (!change) return [];
    const rows = [];
    const add = (label, val) => { if (val) rows.push([label, val]); };
    add("Origem", changeField(change, "source") || changeField(change, "package") || changeField(change, "image") || changeField(change, "url") || changeField(change, "id"));
    add("Versão", changeField(change, "version") || changeField(change, "digest") || changeField(change, "tag") || changeField(change, "commit"));
    add("Destino", changeField(change, "target") || changeField(change, "destination") || changeField(change, "path"));
    add("Escopo", changeField(change, "scope") || (cwd ? "Este projeto" : null));
    add("Pré-requisitos", Array.isArray(change.prerequisites) ? change.prerequisites.join(", ") : changeField(change, "prerequisites"));
    add("Verificações", Array.isArray(change.verifications) ? change.verifications.join(", ") : changeField(change, "verifications"));
    // Fallback: show plan target
    if (rows.length === 0 && proposal?.plan?.target) add("Configuração", proposal.plan.target);
    return rows;
  }

  // ── render helpers ───────────────────────────────────────────────────────

  function renderStepStatus(step) {
    const { Icon, cls } = stepMeta(step.status);
    return <li key={step.id} className={`op-step ${cls}`}>
      <Icon size={16} className="op-step-icon" aria-hidden="true" />
      <div>
        <strong>{step.label}</strong>
        {step.errorCode && <p className="op-step-error">{step.errorCode}{step.evidence?.message ? ` · ${step.evidence.message}` : ""}</p>}
      </div>
    </li>;
  }

  // id: what integration.test receives and what `health` is keyed by; label: what the screen shows.
  function renderHealthItem(id, label, result, type, ready) {
    const tone = result?.pending ? "progress" : !result ? "neutral"
      : result.verification === "passed" ? "success"
      : result.verification === "failed" ? "error"
      : result.verification === "checking" ? "progress"
      : !result.configured ? "neutral" : "neutral";
    const status = verificationLabel(result);
    const latencyText = result?.latencyMs != null ? `Latência · ${result.latencyMs} ms` : null;
    const attemptText = result?.lastAttemptAt ? `Última tentativa · ${new Date(result.lastAttemptAt).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}` : null;
    const isTesting = result?.pending;
    return <div key={id} className="health-item">
      <div className="health-row">
        <strong>{label}</strong>
        <Status tone={tone}>{status}</Status>
      </div>
      {(attemptText || latencyText) && <div className="health-facts">
        {attemptText && <span>{attemptText}</span>}
        {latencyText && <span>{latencyText}</span>}
        {result?.verification === "unknown" && <span className="health-stale">Revisão vencida</span>}
      </div>}
      {ready === false && id === "graphify" && <p className="health-facts">Gere o mapa na aba Mapa: o servidor do Graphify serve o graphify-out/graph.json e só fica ativo depois dele.</p>}
      {ready !== false && <div style={{ marginTop: 8 }}>
        <button type="button" aria-busy={isTesting ? "true" : "false"}
          onClick={() => testOne(id)} disabled={isTesting}>
          <RefreshCw size={13} aria-hidden="true" />{isTesting ? "Verificando…" : "Verificar agora"}
        </button>
      </div>}
    </div>;
  }

  // ── install column: proposal review or operation progress ────────────────
  function renderInstallColumn() {
    if (!proposal) return null;
    const { change, plan, applyError, applying } = proposal;
    const steps = plan?.steps ?? [];
    const opSteps = activeOp?.steps ?? [];
    const opStatus = activeOp?.status;
    const isPartial = opStatus === "partial" || opStatus === "failed";

    // Progress bar: based on completed steps
    const totalSteps = opSteps.length || steps.length || 1;
    const doneSteps = opSteps.filter((s) => s.status === "succeeded").length;
    const pct = opStatus === "succeeded" ? 100 : opSteps.length ? Math.round((doneSteps / totalSteps) * 100) : 0;

    const fields = changeFields(change);

    return <div className="install-split">
      {/* Left column: steps + action */}
      <section className="surface">
        <header className="panel-heading">
          <div>
            <h2>{change?.name || change?.id || "Nova integração"}</h2>
            {change?.description && <p>{change.description}</p>}
          </div>
          <Status tone={
            opStatus === "succeeded" ? "success" : opStatus === "failed" || opStatus === "partial" ? "error"
            : applying || opStatus === "running" ? "progress" : "neutral"
          }>
            {opStatus === "succeeded" ? "Concluído" : opStatus === "failed" ? "Falhou" : opStatus === "partial" ? "Verificação pendente"
              : applying || opStatus === "running" ? "Aplicando integração" : "Proposta pronta"}
          </Status>
        </header>

        <div className="padded">
          <div className="op-head">
            <Network size={22} aria-hidden="true" />
            <div>
              <strong>{change?.kind || "Integração"}</strong>
              {plan?.target && <p>Configuração: <code>{plan.target}</code></p>}
            </div>
          </div>

          {/* Progress meter (visible once operation starts) */}
          {opSteps.length > 0 && <p role="status">{doneSteps} etapas concluídas{applying || opStatus === "running" ? " · acompanhando a etapa atual" : ""}</p>}

          {/* Step list: operation steps take priority, fall back to plan steps */}
          {opSteps.length > 0
            ? <ol className="op-steps" aria-label="Etapas da instalação">{opSteps.map(renderStepStatus)}</ol>
            : steps.length > 0 && <ol className="op-steps" aria-label="Etapas planejadas">
              {steps.map((label, i) => <li key={i} className="op-step step-pend">
                <CircleDot size={16} className="op-step-icon" aria-hidden="true" /><div><strong>{label}</strong></div>
              </li>)}
            </ol>}

          {applyError && <p className="form-error" role="alert">{applyError}</p>}
        </div>

        <div className="panel-actions">
          {!activeOp && !applying && <button className="primary" onClick={applyProposal}>Aprovar e aplicar</button>}
          {(applying || opStatus === "running") && <Status tone="progress">Aguarde a etapa atual</Status>}
          {isPartial && <button className="primary" onClick={() => testOne(change?.name || change?.id || "gatewright")}>
            <RefreshCw size={13} aria-hidden="true" />Testar conexão novamente
          </button>}
          {opStatus === "succeeded" && <Status tone="success">Integração concluída</Status>}
          <button onClick={() => setProposal(null)}>Fechar</button>
        </div>
      </section>

      {/* Right column: support info */}
      <div className="install-support">
        <section className="surface">
          <header className="panel-heading"><h2>O que será aplicado</h2></header>
          <div className="padded">
            {fields.length > 0
              ? <dl className="meta-grid">{fields.map(([label, val]) => <div key={label}><dt>{label}</dt><dd>{val}</dd></div>)}</dl>
              : <p>Revise os dados da proposta antes de aplicar.</p>}
          </div>
          {change?.prerequisites?.length > 0 && <div className="detail-section">
            <h3>Pré-requisitos</h3>
            <ul>{(Array.isArray(change.prerequisites) ? change.prerequisites : [change.prerequisites]).map((p) => <li key={p}>{p}</li>)}</ul>
          </div>}
          {change?.verifications?.length > 0 && <div className="detail-section">
            <h3>Verificações</h3>
            <ul>{(Array.isArray(change.verifications) ? change.verifications : [change.verifications]).map((v) => <li key={v}>{v}</li>)}</ul>
          </div>}
        </section>
      </div>
    </div>;
  }

  async function testJev() {
    setJevTesting(true);
    const result = await bridgeRequest("jev.test", { cwd });
    setJevTesting(false);
    if (cwdRefProp.current !== cwd) return;
    if (result.ok) setJevLast(result.data);
  }

  function renderJevHealth() {
    const tone = jevTesting ? "progress" : !jevLast ? "neutral" : jevLast.ok ? "success" : "error";
    return <div key="jev" className="health-item">
      <div className="health-row">
        <strong>Jev</strong>
        <Status tone={tone}>{jevTesting ? "Testando…" : !jevLast ? "Nunca testado" : jevLast.ok ? `Verificado · ${verdictLabel[jevLast.verdict] ?? jevLast.verdict}` : "Falhou"}</Status>
      </div>
      {jevLast && <div className="health-facts">
        <span>Última tentativa · {new Date(jevLast.at).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}</span>
        {jevLast.latencyMs != null && <span>Latência · {jevLast.latencyMs} ms</span>}
        <span>{jevLast.model}</span>
        {!jevLast.ok && <span>{jevTestSummary(jevLast)}</span>}
      </div>}
      <div style={{ marginTop: 8 }}>
        <button type="button" aria-busy={jevTesting ? "true" : "false"} onClick={testJev} disabled={jevTesting}>
          <RefreshCw size={13} aria-hidden="true" />{jevTesting ? "Testando…" : "Testar agora"}
        </button>
      </div>
    </div>;
  }

  // ── health section: all registered integrations ──────────────────────────
  function renderHealthSection() {
    const { mcp = [], packages = [], jev = false } = data.integrations || {};
    const hasAny = jev || mcp.length > 0 || packages.length > 0;
    if (!hasAny) return null;
    return <section className="section surface">
      <header className="panel-heading">
        <div><h2>Saúde das conexões</h2><p>Resultados observados e configuração têm estados próprios.</p></div>
      </header>
      <div className="health-list">
        {/* Gatewright MCP */}
        {renderHealthItem("gatewright", "MCP do Gatewright", health["gatewright"], "stdio", true)}
        {/* Managed MCPs */}
        {mcp.map(({ name, ready, type }) =>
          renderHealthItem(name, name, health[name], type, ready)
        )}
        {/* Packages that aren't already listed as their own MCP server (Graphify is both). */}
        {packages.filter(({ id }) => !mcp.some((server) => server.name === id)).map(({ id }) =>
          renderHealthItem(id, id, health[id], null, true)
        )}
        {/* Jev is an advisor, not an MCP: its health is the last real test (JV-06). */}
        {jev && renderJevHealth()}
      </div>
    </section>;
  }

  const configLabel = { configured: "Aplicada", pending: "Pendente", review: "Requer revisão" };

  return <>
    <PageHeading title="Instalações e conexões" actions={
      <button ref={helpBtnRef} className="icon-button" aria-label="Ajuda desta tela" title="Ajuda"
        onClick={() => setHelpOpen(true)}><CircleHelp size={17} /></button>
    }>Revise a origem, acompanhe as etapas e confirme a conexão.</PageHeading>

    {/* Proposal/operation panel (shown when a proposal exists) */}
    {proposal && renderInstallColumn()}

    {operationNotice && <p role="status" className="notice">{operationNotice}</p>}
    {lastMcp && <div className="actions">
      <button type="button" disabled={health[lastMcp]?.pending} onClick={() => void testOne(lastMcp)}>Testar MCP configurado</button>
      {health[lastMcp]?.verification === "passed" && <span role="status">Conexão MCP verificada pelo Gatewright.</span>}
      {health[lastMcp]?.verification === "failed" && <span role="alert">Verificação falhou. Confira o endpoint e a seção Saúde das conexões.</span>}
    </div>}
    {pluginInput !== null && <AddPluginDialog cwd={cwd} request={bridgeRequest} initialInput={pluginInput} pluginOnly
      onClose={() => setPluginInput(null)} onRecipeApplied={() => setPluginInput(null)}
      onInstalled={(_cards, label) => {
        setPluginInput(null);
        setLastMcp(null);
        setOperationNotice(label + " instalado. Confira os itens do plugin e reaplique a conexão do host quando necessário.");
        refreshPluginCards((version) => version + 1);
        void refresh();
      }} />}
    <ProjectSetupPanel cwd={cwd} request={bridgeRequest} providers={data.providers} onChanged={() => void refresh()} />
    <PluginsPanel key={pluginRevision} cwd={cwd} request={bridgeRequest} onChanged={() => void refresh()} />
    <EnvironmentPanel environment={data.environment} operations={data.environment?.operations} request={bridgeRequest} onRefreshed={() => refresh()}
      onSetup={onSetup} onOpenOperation={onSetupOperation} />
    {!!operations.length && <section className="surface section"><header className="panel-heading"><div><h2>Histórico de instalações</h2><p>Reabra etapas e confira recursos antes de repetir uma receita.</p></div></header><div className="table-wrap" tabIndex={0} role="region" aria-label="Configurações e projetos"><table><thead><tr><th>Operação</th><th>Estado</th><th>Atualizada</th><th>Ação</th></tr></thead><tbody>{operations.map((op) => <tr key={op.id}><th>{op.recipeKind}<small className="path-value"> · {op.id.slice(0, 8)}</small></th><td>{({ succeeded: "Concluída", partial: "Verificar recursos", failed: "Encerrada com falha", reverted: "Recursos removidos", running: "Em andamento", pending: "Pendente" })[op.status]}</td><td>{new Date(op.updatedAt).toLocaleString("pt-BR")}</td><td><button onClick={() => onOperation(op)}>Ver operação</button></td></tr>)}</tbody></table></div></section>}
    <JevPanel cwd={cwd} request={bridgeRequest} onSetup={onSetup} reloadKey={setupActive ? "setup" : "idle"}
      onChanged={() => void refresh()} onLastTest={setJevLast} />
    {/* Propose form + provider form */}
    <div className="settings-grid" style={{ marginTop: proposal ? 13 : 0 }}>
      {/* Provider form (unchanged) */}
      <ProviderForm saveProvider={saveProvider} />

      {/* Propose form — uses proposeForPage instead of App's propose */}
      <ProposeForm
        providers={data.providers}
        hosts={data.hosts}
        providerId={providerId}
        setProviderId={setProviderId}
        generating={generating}
        proposeError={proposeError}
        intent={intent}
        onIntent={(value) => { setIntent(value); setProposeError(""); }}
        onSubmit={proposeForPage}
      />

      {/* Structured controls — build deterministic recipes without an LLM */}
      <AddIntegrationCard
        onBuild={buildForPage}
        busy={generating}
        error={buildError}
        graphifyVersion={(data.integrations?.packages || []).find((p) => p.id === "graphify")?.version || ""}
      />
    </div>

    {/* Host connection diagnostic table */}
    <section className="section surface">
      <header className="panel-heading">
        <div><h2>Diagnóstico da conexão</h2><p>Confira a instalação do host e os arquivos deste projeto.</p></div>
      </header>
      <div className="table-wrap" tabIndex={0} role="region" aria-label="Configurações e projetos"><table>
        <thead><tr>
          <th scope="col">Ferramenta</th>
          <th scope="col">Instalação</th>
          <th scope="col">Configuração</th>
          <th scope="col"><span className="sr-only">Ações</span></th>
        </tr></thead>
        <tbody>{(data.hosts || []).map((host) => <tr key={host.id}>
          <th scope="row">{host.name}</th>
          <td>{host.installed ? <Status tone="success">{host.version || "Detectada"}</Status> : "Não detectada"}</td>
          <td><Status tone={host.configuration === "configured" ? "success" : host.configuration === "review" ? "error" : "neutral"}>
            {configLabel[host.configuration] || host.configuration}
          </Status>{host.id === "codex" && health.codexNative && <p role="status" className="host-readiness">{health.codexNative.pending ? "Conferindo confiança dos hooks…" : health.codexNative.message}</p>}</td>
          <td><div className="actions"><button type="button" aria-label={`Revisar configuração do ${host.name}`} onClick={() => connect(host)}>Revisar</button>{host.id === "codex" && <button disabled={!host.installed || health.codexNative?.pending} onClick={testCodex}>Verificar hooks</button>}</div></td>
        </tr>)}</tbody>
      </table></div>
    </section>

    {/* Health section */}
    {renderHealthSection()}

    {/* Project integrations list (Jev config, linked projects) */}
    <section className="section surface">
      <header className="panel-heading"><h2>Integrações do projeto</h2></header>
      <div className="form-panel">
        <ul className="library-list">
          <li><strong>Jev</strong><p>{data.integrations?.jev ? "Configurado para este projeto" : "Sem configuração de projeto"}</p></li>
          {(data.integrations?.mcp || []).map(({ name, ready, type, url }) => <li key={`mcp-${name}`}>
            <strong>{name} · MCP {type === "stdio" ? "local" : "HTTP"}</strong>
            <p>{ready ? (url || "Servidor registrado no projeto.") : "Aguardando graphify-out/graph.json."}</p>
            {!ready && <p>Gere o grafo, atualize esta tela e revise a configuração do host.</p>}
          </li>)}
          {(data.integrations?.packages || []).map(({ id, version, containerId, via }) => <li key={`package-${id}`}>
            <strong>{id}</strong>
            <p>{containerId ? "Contêiner criado" : "Instalação registrada"}{version ? ` · ${version}` : ""}</p>
            {via && <p>{via}</p>}
          </li>)}
        </ul>
        <h2 style={{ marginTop: 6 }}>Projetos vinculados</h2>
        {data.linkedProjects?.length
          ? <ul className="asset-list">{data.linkedProjects.map((path) => <li key={path}>{path}</li>)}</ul>
          : <p>Nenhum projeto vinculado.</p>}
      </div>
    </section>

    {helpOpen && <IntegHelpDrawer title="Como usar integrações"
      onClose={() => { setHelpOpen(false); helpBtnRef.current?.focus(); }}>
      <span className="soft-pill">Instalações e conexões</span>
      <h3>Como recuperar uma instalação</h3>
      <p>Confira qual etapa falhou. Um pacote instalado pode continuar aguardando a verificação MCP.</p>
      <h3>Testar conexão</h3>
      <p>Testar verifica a conexão com o serviço já instalado — não reinstala. Use após uma falha parcial ou quando a evidência estiver vencida.</p>
      <h3>Revisão vencida</h3>
      <p>A evidência expira quando a revisão aplicada difere da revisão atual. Teste novamente para atualizar.</p>
      <h3>Autenticação</h3>
      <p>Algumas integrações exigem credenciais de ambiente. Confira a variável de ambiente antes de testar.</p>
    </IntegHelpDrawer>}
  </>;
}

// ── Sub-forms extracted so IntegrationsPage doesn't remount on snapshot updates ──

function ProviderForm({ saveProvider }) {
  const [saving, setSaving] = useState(false);
  return <section className="surface">
    <header className="panel-heading"><div><h2>Provedor de modelos</h2><p>Use uma API ou proxy compatível com o Chat Completions da OpenAI.</p></div></header>
    <form className="form-panel" onSubmit={async (event) => {
      event.preventDefault();
      const form = event.currentTarget;
      const values = Object.fromEntries(new FormData(form));
      const provider = { id: values.id.trim(), endpoint: values.endpoint.trim(), model: values.model.trim() };
      if (values.key.trim()) provider.keyEnv = values.key.trim();
      setSaving(true);
      try { if (await saveProvider(provider)) form.reset(); } finally { setSaving(false); }
    }}>
      <div className="form-grid">
        <label>ID do provedor<input name="id" placeholder="proxy-equipe" required /></label>
        <label>URL base<input name="endpoint" type="url" placeholder="https://exemplo.com/v1" required /></label>
        <label>Modelo<input name="model" required /></label>
        <label>Variável de ambiente da chave<input name="key" placeholder="OPENROUTER_API_KEY" /></label>
      </div>
      <div className="actions"><button disabled={saving}>{saving ? "Salvando…" : "Salvar provedor"}</button></div>
    </form>
  </section>;
}

function ProposeForm({ providers, hosts, providerId, setProviderId, generating, proposeError, intent, onIntent, onSubmit }) {
  // Installed subscription CLIs that can generate proposals, offered as "host:<id>".
  const cliHosts = (hosts || []).filter((host) => host.installed && ["claude-code", "codex"].includes(host.id));
  return <section className="surface">
    <header className="panel-heading"><div><h2>Instalar ou conectar com IA</h2><p>Descreva o que você quer integrar. Revise a origem e o que será aplicado.</p></div></header>
    <form className="form-panel" onSubmit={async (event) => {
      event.preventDefault();
      const form = new FormData(event.currentTarget);
      await onSubmit({ intent, prompt: form.get("prompt").trim(),
        ...(intent === "auto" ? { providerId: form.get("provider") || "", model: form.get("model").trim(), reference: form.get("reference").trim() } : {}) });

    }}>
      <label>Tipo de integração<select value={intent} disabled={generating} onChange={(event) => onIntent(event.target.value)}>
        <option value="auto">Descrever com IA</option>
        <option value="checkout">Baixar e vincular repositório</option>
        <option value="plugin">Instalar plugin</option>
        <option value="mcp">Conectar servidor MCP HTTP</option>
      </select></label>
      {intent === "auto" && <div className="form-grid">
        <label>IA<select name="provider" value={providerId || providers[0]?.id || ""} onChange={(e) => setProviderId(e.target.value)}>
          {providers.map(({ id }) => <option key={id} value={id}>{id === "ollama" ? "Ollama" : id}</option>)}
          {cliHosts.map((host) => <option key={host.id} value={`host:${host.id}`}>{host.name} (assinatura)</option>)}
          {!providers.length && !cliHosts.length && <option value="">Nenhuma IA disponível</option>}
        </select></label>
        <label>Modelo<input name="model" placeholder="Informe o ID ao usar Ollama" /></label>
      </div>}
      <label>{intent === "auto" ? "Mudança" : intent === "mcp" ? "URL do servidor MCP" : "Origem"}<textarea name="prompt" rows={intent === "auto" ? 3 : 1} maxLength={4000} required placeholder={intent === "auto" ? "Ex.: configure o Graphify para este projeto" : intent === "mcp" ? "https://exemplo.com/mcp" : "https://github.com/autor/projeto"} /></label>
      {intent === "auto" && <><p>Pode colar o link do GitHub: ferramentas conhecidas (como o Graphify) são montadas sem IA, e nos outros repositórios o README é lido como documentação de instalação. Também vale um pacote MCP do npm, uma imagem Docker ou o Jev.</p>
      <details><summary>Anexar instruções de instalação</summary>
        <label>Trecho da documentação<textarea name="reference" rows="3" maxLength={12000} placeholder="Cole a fonte, os pré-requisitos e a versão." /></label>
        <p>O provedor escolhido recebe o pedido e este trecho. Remova chaves e tokens antes de enviar.</p>
      </details></>}
      {proposeError && <p className="form-error" role="alert">{proposeError}</p>}
      <div className="actions">
        <button className="primary" disabled={generating}>
          {generating ? "Preparando revisão…" : intent === "auto" ? "Gerar proposta" : "Revisar integração"}
        </button>
      </div>
    </form>
  </section>;
}

// Structured controls for the deterministic recipes (link-project, Graphify). Jev has its own panel (jev.jsx).
// Each builds a recipe from typed fields and sends it through the same review/apply
// flow — no LLM, no guessing a pinned version.
function AddIntegrationCard({ onBuild, busy, error, graphifyVersion }) {
  return <section className="surface">
    <header className="panel-heading"><div><h2>Adicionar integração</h2><p>Monte uma integração por formulário, sem passar por IA. Revise antes de aplicar.</p></div></header>
    <div className="form-panel">
      <div className="structured-row">
        <div><strong>Vincular projeto</strong><p>Compartilhe skills e contexto de outra pasta local.</p></div>
        <div className="actions"><button type="button" disabled={busy} onClick={async () => {
          const path = await gate.chooseFolder({ title: "Vincular pasta de projeto" });
          if (path) onBuild({ kind: "link-project", path });
        }}>Escolher pasta…</button></div>
      </div>

      <form className="structured-row" onSubmit={(event) => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        const version = form.get("version").trim();
        onBuild({ kind: "graphify", ...(version ? { version } : {}) });
      }}>
        <div><strong>Graphify</strong><p>Mapa do código. Deixe a versão em branco para usar a mais recente do PyPI.</p></div>
        <div className="form-grid">
          <label>Versão (opcional)<input name="version" placeholder="mais recente" defaultValue={graphifyVersion} pattern="\d+\.\d+\.\d+" /></label>
        </div>
        <div className="actions"><button disabled={busy}>Propor Graphify</button></div>
      </form>

      {error && <p className="form-error" role="alert">{error}</p>}
    </div>
  </section>;
}

// ─────────────────────────────────────────────────────────────────────────────

function App() {
  const [page, setPage] = useState("project");
  const [projectSection, setProjectSection] = useState("overview");
  const [focusedOperation, setFocusedOperation] = useState(null);
  const [setup, setSetup] = useState(null);
  const [projectEnv, setProjectEnv] = useState("local");
  const [pendingVersion, setPendingVersion] = useState(0);
  const [cwd, setCwd] = useState("");
  const cwdRef = useRef("");
  const refreshId = useRef(0);
  const [data, setData] = useState(empty);
  // Per-operation progress: Map<operationId, {steps, lastSeq}>
  // We store it as a ref so event handlers always see fresh state;
  // opsVersion is a counter that increments to trigger re-renders.
  const opsRef = useRef(new Map());
  const [opsVersion, setOpsVersion] = useState(0);
  const [recents, setRecents] = useState([]);
  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState({ text: "Nenhum projeto aberto.", tone: "neutral" });
  const [modal, setModal] = useState(null);
  const [questions, setQuestions] = useState(null);
  const [engine, setEngine] = useState("");
  const [agentId, setAgentId] = useState("");
  const [memories, setMemories] = useState([]);
  const [model, setModel] = useState("");
  const [task, setTask] = useState("");
  const [state, setState] = useState("IDLE");
  const [starting, setStarting] = useState(false);
  const [inFlow, setInFlow] = useState(false);
  const [resumedRun, setResumedRun] = useState(null); // { title } when atKind:"run" is recovered
  const [runId, setRunId] = useState("");
  const [log, setLog] = useState("");
  const busy = starting || inFlow || state === "RUNNING";
  const options = [...data.hosts.filter((host) => host.installed), ...data.providers.map(({ id }) => ({
    id: `provider:${id}`, name: id === "ollama" ? "Ollama" : id,
  }))];
  const selectedEngine = options.some(({ id }) => id === engine) ? engine : options[0]?.id ?? "";
  const notify = (text, tone = "neutral") => setNotice({ text, tone });

  async function request(method, params) {
    try {
      const reply = await gate.request(method, params);
      if (reply.error) throw Object.assign(new Error(reply.fix ? `${reply.error} ${reply.fix}` : reply.error), { code: reply.errorCode, distro: reply.distro });
      return { ok: true, data: reply.result };
    } catch (error) {
      notify(error.message, "error");
      return { ok: false, error: error.message, errorCode: error.code, distro: error.distro };
    }
  }

  async function listProjects() {
    const result = await request("projects");
    if (result.ok) setRecents(result.data);
  }

  function removeProject(path, name) {
    setModal({
      title: "Remover projeto da lista",
      summary: name,
      body: <p>Remover <strong>{name}</strong> da lista de projetos recentes? Isto só apaga o registro no Gatewright — os arquivos do projeto e a configuração em <code>.gatewright/</code> continuam no disco.</p>,
      label: "Remover da lista",
      confirm: async () => {
        const result = await request("projects.remove", { path });
        if (result.ok) {
          setRecents(result.data);
          notify(`${name} removido da lista.`, "neutral");
        }
        setModal(null);
      },
    });
  }

  async function refresh(project = cwdRef.current) {
    if (!project) return;
    const version = ++refreshId.current;
    setLoading(true);
    const result = await request("snapshot", { cwd: project });
    if (version !== refreshId.current) return;
    if (result.ok && project === cwdRef.current) setData(result.data);
    if (project === cwdRef.current) setPendingVersion((value) => value + 1);
    setLoading(false);
  }

  async function open(path) {
    const result = await request("open", { cwd: path });
    if (!result.ok) {
      if (result.errorCode === "RUNTIME_MISSING" || result.errorCode === "RUNTIME_OUTDATED") setModal({
        title: `Gatewright no ${result.distro}`, summary: "Uma vez por distro.",
        body: <RuntimeInstallPrompt distro={result.distro} outdated={result.errorCode === "RUNTIME_OUTDATED"} onInstalled={() => { setModal(null); void open(path); }} />,
      });
      return;
    }
    const project = result.data.cwd;
    setProjectEnv(result.data.env ?? "local");
    // P3-003: capture resumableFlow BEFORE setting cwdRef so the cwd guard on events
    // won't discard anything that arrives after we set cwdRef.current.
    const rf = result.data.resumableFlow ?? null;
    cwdRef.current = project;
    setCwd(project);
    setProjectSection("overview");
    setFocusedOperation(null);
    setData(empty);
    setAgentId("");
    setMemories([]);
    setRunId("");
    setLog("");
    setState("IDLE");
    setModal(null);
    setQuestions(null);
    setResumedRun(null);
    if (rf) {
      setInFlow(true);
      if (rf.atKind === "ask") {
        if (rf.pendingAsk && rf.ask) {
          // Deliver the recovered ask directly — same state path as a live flow.ask event.
          setQuestions(rf.ask);
          notify("Revisão pendente recuperada.", "neutral");
        } else {
          // review() failed on resume — can't reconstruct; offer encerrar.
          setModal({
            title: "Revisão não recuperada",
            summary: "Não foi possível reconstruir a revisão pendente.",
            body: <p>Não foi possível reconstruir a revisão pendente. Encerre o fluxo para liberar o projeto.</p>,
            label: "Encerrar fluxo",
            confirm: async () => {
              await request("flow.stop", { cwd: project });
              setModal(null);
            },
          });
          notify("Revisão pendente não recuperada.", "error");
        }
      } else {
        // atKind === "run"
        setResumedRun({ title: rf.title });
        notify("Fluxo interrompido encontrado. Clique em Retomar para continuar.", "neutral");
      }
    } else {
      setInFlow(false);
      notify(`Projeto aberto: ${leaf(project)}.`, "neutral");
    }
    setPage("project");
    void listProjects();
    void refresh(project);
  }

  useEffect(() => {
    const unsubscribe = gate.onEvent((message) => {
      if (message.event === "bridge.closed") {
        setInFlow(false);
        setStarting(false);
        setState("FAILED");
        setQuestions(null);
        notify("O serviço local foi encerrado. Abra o Gatewright novamente.", "error");
        return;
      }
      if (message.cwd !== cwdRef.current) return;
      switch (message.event) {
        case "run.state":
          setState(message.data);
          if (message.data !== "RUNNING") {
            const messages = { PASSED: "Execução concluída.", FAILED: "A execução falhou. Consulte o registro.", CANCELLED: "Execução cancelada.", PAUSED: "Execução pausada." };
            if (messages[message.data]) notify(messages[message.data], message.data === "FAILED" ? "error" : message.data === "PASSED" ? "success" : "neutral");
            void refresh();
          } else notify("Execução em andamento.");
          break;
        case "run.log": {
          const entry = message.data;
          const text = entry.text || [entry.tool, entry.detail].filter(Boolean).join(" · ");
          if (text) setLog((previous) => `${previous}${text}\n`.slice(-150000));
          break;
        }
        case "flow.run": setRunId(message.data); break;
        case "flow.ask":
          setModal(null);
          notify("Etapa disponível para revisão.");
          setQuestions(message.data);
          break;
        case "flow.done":
        case "flow.error":
          setQuestions(null);
          setResumedRun(null);
          setInFlow(false);
          notify(message.data || "Fluxo concluído. O diff está disponível para revisão.", message.event === "flow.error" ? "error" : "success");
          void refresh();
          break;
        case "integration.progress": {
          // Guard: cwd already checked above. Apply seq guard per operationId.
          const { operationId, seq, step, revision, recipeKind } = message.data || {};
          if (!operationId || seq == null || !step) break;
          const map = opsRef.current;
          const existing = map.get(operationId) || { steps: {}, lastSeq: -1 };
          if (seq <= existing.lastSeq) break; // out-of-order: ignore
          map.set(operationId, {
            ...existing, revision: revision ?? existing.revision, recipeKind: recipeKind ?? existing.recipeKind,
            steps: { ...existing.steps, [step.stepId ?? step.id ?? seq]: step },
            lastSeq: seq,
          });
          setOpsVersion((v) => v + 1); // trigger re-render
          break;
        }
      }
    });
    void listProjects();
    void gate.initialProject().then((path) => { if (path) void open(path); });
    return unsubscribe;
  }, []);

  async function chooseIn(distro) {
    try {
      const path = await gate.chooseFolder({ distro, title: `Abrir pasta no ${distro}` });
      if (path) await open(path);
    } catch (error) { notify(error.message, "error"); }
  }

  async function choose() {
    try {
      const path = await gate.chooseFolder();
      if (path) await open(path);
    } catch (error) { notify(error.message, "error"); }
  }

  async function start(flow) {
    if (!task.trim() || !selectedEngine || busy) return;
    setStarting(true);
    setInFlow(flow);
    setLog("");
    setRunId("");
    notify(flow ? "Iniciando fluxo SDD…" : "Iniciando execução…");
    const result = await request(flow ? "flow.start" : "run", { cwd, engine: selectedEngine, model: model.trim(), prompt: task.trim(), memories, ...(agentId ? { agentId } : {}) });
    setStarting(false);
    if (result.ok) setRunId(result.data.runId || "");
    else setInFlow(false);
  }

  async function cancel() {
    if (inFlow) {
      setResumedRun(null);
      await request("flow.stop", { cwd });
    } else if (runId) {
      const result = await request("cancel", { runId });
      if (result.ok) notify("Cancelamento solicitado.");
    }
  }

  async function connect(host) {
    const result = await request("terminal.preview", { cwd, host: host.id });
    if (!result.ok) return;
    const { revision, changes } = result.data;
    const hasChanges = changes.some(({ action }) => action !== "noop");
    const blocked = changes.some((change) => change.blocked);
    notify("Conexão disponível para revisão.");
    setModal({
      title: `Configurar ${host.name}`,
      summary: blocked ? "Corrija a configuração indicada antes de aplicar." : hasChanges
        ? "Confira os arquivos que o Gatewright vai alterar." : "A configuração deste projeto já está atualizada.",
      label: "Gravar configuração",
      body: <ul className="change-list">{changes.map(({ path, action, summary, blocked }) => <li key={path}><strong>
        {blocked ? "Requer revisão" : action === "noop" ? "Sem alteração" : action === "create" ? "Criar arquivo" : "Atualizar arquivo"}</strong>
        <code>{path}</code><p>{summary}</p></li>)}</ul>,
      confirm: hasChanges && !blocked ? async () => {
        const applied = await request("terminal.apply", { cwd, host: host.id, revision });
        if (applied.ok) {
          setModal(null);
          notify("Configuração gravada. Reinicie o host para verificar a conexão.", "success");
          void refresh();
        }
      } : null,
    });
  }

  async function review(targetRunId = runId, snapshot) {
    const project = cwd;
    const result = snapshot ? { ok: true, data: snapshot } : await request("review", { cwd: project, runId: targetRunId });
    if (!result.ok || cwdRef.current !== project) return;
    const { diff, status, revision } = result.data;
    const changes = [status, diff].filter(Boolean).join("\n\n") || "Sem alterações no repositório.";
    async function decide(approved) {
      const decision = await request("review.decide", { cwd, revision, approved });
      if (decision.ok) {
        setModal(null);
        notify(approved ? "Revisão aprovada e registrada." : "Recusa registrada na execução.", "success");
        void refresh(project);
      } else if (decision.error?.startsWith("A revisão mudou.")) {
        setModal((current) => ({ ...current, confirm: null, reject: null, reload: () => review(targetRunId) }));
      }
    }
    notify("Diff disponível para revisão.");
    setModal({
      title: "Revisar alterações", label: "Aprovar revisão", summary: "A decisão fica vinculada a esta revisão do repositório.",
      body: <pre className="diff" tabIndex={0} aria-label="Alterações no repositório">{changes.length > 500_000 ? changes : changes.split("\n").map((line, index) =>
        <span className={line.startsWith("+") ? "addition" : line.startsWith("-") ? "deletion" : line.startsWith("@@") ? "location" : undefined} key={index}>{line}{"\n"}</span>)}</pre>,
      confirm: () => decide(true), reject: () => decide(false),
    });
  }

  async function openPending(item) {
    const project = cwd;
    const result = await request("pending.open", {
      cwd: project, kind: item.kind, entity: item.entity, revision: item.revision,
    });
    if (!result.ok || cwdRef.current !== project) return;
    const detail = result.data;
    if (detail.kind === "review") {
      await review(detail.runId, detail.review);
    } else if (detail.kind === "environment-operation") {
      setSetup({ operation: detail.operation });
    } else if (detail.kind === "integration-failure") {
      setFocusedOperation(detail.operation);
      setPage("settings");
    } else if (detail.kind === "resumable-run") {
      setInFlow(true);
      setResumedRun({ title: detail.title });
    }
  }

  async function saveProvider(provider) {
    const result = await request("provider.save", { cwd, provider });
    if (result.ok) { notify("Provedor salvo para este projeto.", "success"); void refresh(); }
    return result.ok;
  }

  async function saveLibrary(method, key, value, message) {
    const result = await request(method, { cwd, [key]: value });
    if (result.ok && cwdRef.current === cwd) {
      notify(message, "success");
      await refresh();
    }
    return result.ok;
  }

  async function previewAgent(agent) {
    const result = await request("agent.preview", { cwd, agent });
    return result.ok ? result.data.instructions : "";
  }

  function testIntegration(name) {
    return request("integration.test", { cwd, name });
  }

  // Silent bridge request — does not call notify() on error; caller handles it.
  async function bridgeRequest(method, params) {
    try {
      const reply = await gate.request(method, params);
      if (reply.error) throw new Error(reply.fix ? `${reply.error} ${reply.fix}` : reply.error);
      return { ok: true, data: reply.result };
    } catch (error) {
      return { ok: false, error: error.message };
    }
  }

  async function propose(input) {
    const result = await request("customize.propose", { cwd, ...input });
    if (!result.ok || cwdRef.current !== cwd) return;
    const { revision, message, change, plan } = result.data;
    notify(revision ? "Proposta disponível para revisão." : "Confira a resposta do provedor.");
    if (!revision) {
      setModal({ title: "Detalhes necessários", body: <p>{message || "O provedor não retornou uma proposta válida."}</p> });
      return;
    }
    setModal({
      title: "Revisar proposta", label: "Aplicar mudança", pendingLabel: "Aplicando…",
      summary: change.kind === "opencode-plugin" ? "O OpenCode poderá baixar e executar este pacote ao iniciar." : "Confira os dados que serão gravados no projeto.",
      body: <>
        {plan?.steps.length > 0 && <ol className="proposal-steps">{plan.steps.map((step) => <li key={step}>{step}</li>)}</ol>}
        {plan?.target && <p className="proposal-target">Configuração: <code>{plan.target}</code></p>}
        <pre>{JSON.stringify(change, null, 2)}</pre>
      </>,
      confirm: async () => {
        const applied = await request("customize.apply", { cwd, revision });
        if (applied.ok) { setModal(null); notify(applied.data?.warning ?? "Mudança aplicada ao projeto.", applied.data?.warning ? "neutral" : "success"); void refresh(); }
      },
    });
  }

  async function answer(answers) {
    const token = questions.token;
    const result = await request("flow.answer", { cwd, token, answers });
    if (result.ok) {
      setQuestions((current) => current?.token === token ? null : current);
      if (result.data.runId) setRunId(result.data.runId);
    }
  }

  async function resumeFlow() {
    const pending = resumedRun;
    setResumedRun(null);
    const result = await request("flow.resume", { cwd });
    if (!result.ok) {
      setResumedRun(pending);
    } else if (result.data?.runId) {
      setRunId(result.data.runId);
    }
  }

  const execNotice = (() => {
    if (starting) return { text: inFlow ? "Iniciando fluxo SDD…" : "Iniciando execução…", tone: "neutral" };
    if (state === "RUNNING") return { text: "Execução em andamento.", tone: "neutral" };
    if (state === "PAUSED") return { text: "Execução pausada.", tone: "neutral" };
    if (state === "PASSED") return { text: "Execução concluída.", tone: "success" };
    if (state === "FAILED") return { text: "A execução falhou. Consulte o registro.", tone: "error" };
    if (state === "CANCELLED") return { text: "Execução cancelada.", tone: "neutral" };
    return null;
  })();
  function openHistoryTask(detail) {
    if (busy) { notify("Encerre a execução atual para abrir o histórico.", "error"); return; }
    setRunId(detail.runId); setTask(detail.context?.prompt ?? "");
    setLog(detail.events.filter((event) => event.type === "ENGINE_EVENT").map((event) => event.payload.text ?? "").filter(Boolean).join("\n"));
    const terminal = detail.events.filter((event) => event.type === "CONTROL_STATE_CHANGED").at(-1)?.payload.to;
    setState(terminal === "RUNNING" ? "IDLE" : terminal ?? "IDLE"); setPage("execution");
  }
  const footerNotice = page === "execution" ? execNotice ?? notice : notice;

  const projectHome = page === "project" && (!cwd || projectSection === "overview");

  return <div className={projectHome ? "app-shell project-home" : "app-shell"}>
    <header className="app-header">
      <div className="header-inner">
        <Brand />
        <nav className="app-nav" aria-label="Área de trabalho">{pages.map(([id, name, NavIcon]) => (
          <button key={id} aria-current={page === id ? "page" : undefined} onClick={() => setPage(id)}>
            <NavIcon size={15} aria-hidden="true" />{name}
          </button>
        ))}</nav>
        <div className="header-actions">
          <ContextHelp errorCode={helpErrorCode(notice.tone === "error" ? notice.text : "")} screenId={page === "project" && ["memory", "map"].includes(projectSection) ? projectSection : page} />
          <button className="project-switch" onClick={choose} disabled={busy}
            aria-label={cwd ? `Trocar de projeto. Projeto atual: ${leaf(cwd)}` : "Abrir projeto"}
            title={cwd ? `Trocar de projeto · ${cwd}` : "Abrir projeto"}>
            <FolderOpen size={15} aria-hidden="true" /><span>{cwd ? leaf(cwd) : "Abrir projeto"}</span>
          </button>
          <button className="icon-button" aria-label="Atualizar projeto" title="Atualizar projeto" onClick={() => refresh()} disabled={!cwd || loading}>
            <RefreshCw size={15} aria-hidden="true" />
          </button>
        </div>
      </div>
    </header>
    <main id="main" key={page} tabIndex={0}><div className="content">
      {page === "project" && cwd && <nav className="subnav project-sections" aria-label="Áreas do projeto">
        {[["overview", "Resumo"], ["pending", "Pendências"], ["memory", "Memória"], ["map", "Mapa"]].map(([id, label]) => <button key={id}
          aria-current={projectSection === id ? "page" : undefined} onClick={() => setProjectSection(id)}>{label}</button>)}
      </nav>}
      {page === "project" ? projectSection === "map" && cwd
        ? <CodeMapPage key={cwd} cwd={cwd} request={bridgeRequest} connect={() => setPage("settings")}
            graphify={(data.integrations?.mcp || []).some((server) => server.name === "graphify")
              ? { version: (data.integrations?.packages || []).find((entry) => entry.id === "graphify")?.version } : null} />
        : projectSection === "memory" && cwd
        ? <><MemoryPage key={cwd} cwd={cwd} request={bridgeRequest} agents={data.agents} /><WorkContextPanel key={cwd + "-work-context"} cwd={cwd} request={bridgeRequest} /></>
        : projectSection === "pending" && cwd
        ? <PendingPage key={cwd} cwd={cwd} version={pendingVersion} request={bridgeRequest} onOpen={openPending} />
        : <Project {...{ cwd, projectEnv, data, loading, recents, busy, open, choose, chooseIn, connect, navigate: setPage, removeProject }} />
        : !cwd ? <Empty title="Abra um projeto" action={<button className="primary" onClick={choose}>Abrir pasta…</button>}>
          Escolha a pasta do repositório para continuar.
        </Empty> : page === "execution" ? <><Execution {...{
          options, engine: selectedEngine, setEngine: (value) => { setEngine(value); setModel(""); }, agents: data.agents, agent: agentId, setAgent: (id) => { setAgentId(id); setMemories([]); }, model, setModel, task, setTask, state, busy, running: state === "RUNNING",
          canReview: !!runId && !busy, reviewBlocked: unavailableReason(data.environment, "review.diff"), onSetup: (select) => setSetup({ select }), log, start, cancel, review: () => review(),
          memoryPicker: <MemoryPicker key={cwd} cwd={cwd} request={bridgeRequest} agentId={agentId} selected={memories} onChange={setMemories} disabled={busy} />,
          modelPicker: <ModelPicker key={`${cwd}:${selectedEngine}`} cwd={cwd} engine={selectedEngine} model={model} setModel={setModel} request={bridgeRequest} disabled={busy} />,
        }} /><TaskHistory key={cwd} cwd={cwd} request={bridgeRequest} version={pendingVersion} openTask={openHistoryTask} /></> : page === "usage" ? <Usage key={cwd} cwd={cwd} request={bridgeRequest} openTask={openHistoryTask} usage={data.usage} heading={<PageHeading title="Custos do projeto">Veja os valores e tokens registrados pelo Gatewright.</PageHeading>} /> : page === "agents" ? <AgentsPage cwd={cwd} cwdRef={cwdRef} catalog={data.skillDetails} agents={data.agents} preview={previewAgent}
          save={(agent) => saveLibrary("agent.save", "agent", agent, "Agente salvo no projeto.")}
          useAgent={(id) => { setAgentId(id); setPage("execution"); }} openSkills={() => setPage("skills")}
          refresh={() => refresh()} />
          : page === "skills" ? <SkillsPage cwd={cwd} cwdRef={cwdRef} catalog={data.skillDetails} save={(skill) => saveLibrary("skill.save", "skill", skill, "Skill salva no projeto.")}
          onNavigateAgent={(id) => { setPage("agents"); }} />
          : <>{focusedOperation && <OperationDetails key={focusedOperation.id} cwd={cwd} request={bridgeRequest} onChanged={() => refresh()} operation={focusedOperation} onClose={() => setFocusedOperation(null)} />}
            <IntegrationsPage key={cwd} {...{ cwd, cwdRef, data, operations: data.operations ?? [], opsRef, saveProvider, propose, testIntegration, connect, bridgeRequest, refresh, onOperation: setFocusedOperation, onSetup: (select, extra) => setSetup({ select, ...extra }), onSetupOperation: (operation) => setSetup({ operation }), setupActive: !!setup }} /></>}
    </div></main>
    <footer className={`statusbar ${footerNotice.tone}`} role="status">{footerNotice.tone === "success" ? <CircleCheck size={13} aria-hidden="true" /> : <span aria-hidden="true" />}{footerNotice.text}</footer>
    {modal && <Modal modal={modal} notice={notice} onClose={() => setModal(null)} />}
    {setup && <SetupDialog select={setup.select} ollamaModel={setup.ollamaModel} operation={setup.operation} request={bridgeRequest} onClose={() => setSetup(null)} onFinished={() => refresh()} />}
    {questions && <FlowQuestions key={questions.token} data={questions} notice={notice} onAnswer={answer} onStop={cancel} />}
    {resumedRun && !questions && <ResumedRunPanel title={resumedRun.title} onResume={resumeFlow} onStop={cancel} />}
  </div>;
}

createRoot(document.getElementById("root")).render(<App />);
