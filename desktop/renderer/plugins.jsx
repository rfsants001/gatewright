import { useEffect, useId, useRef, useState } from "react";
import { PackagePlus, RefreshCw, Search } from "lucide-react";

// Plugins section of Integrações (F3). Contract: docs/plugins/sdd/bridge-contract.md.
// Only theme.css tokens and existing classes: surface, section, panel-heading, actions, badge, tag,
// table-wrap, primary, danger, link-button, dialog-*, form-panel, check-line, notice.

const KIND_ORDER = ["skill", "agent", "command", "mcp", "hook", "rule"];
const KIND_NAMES = {
  skill: ["skill", "skills"], agent: ["agente", "agentes"], command: ["comando", "comandos"],
  mcp: ["MCP", "MCP"], hook: ["hook", "hooks"], rule: ["regra", "regras"],
};
const KIND_HEADINGS = { skill: "Skills", agent: "Agentes", command: "Comandos", mcp: "Servidores MCP", hook: "Hooks", rule: "Regras" };
const KIND_LABEL = { plugin: "Plugin", mcp: "MCP", package: "Pacote", provider: "Provedor", jev: "Jev" };
const SOURCE_LABEL = { builtin: "Embutido", git: "GitHub", local: "Pasta local", "claude-plugin": "Marketplace do Claude Code", npm: "npm" };
const PAGE = 50;
const REAPPLY = "Reaplique a conexão do terminal em Integrações → Diagnóstico da conexão para o host já conectado enxergar a mudança.";

const plural = (n, kind) => `${n} ${KIND_NAMES[kind][n === 1 ? 0 : 1]}`;
export function countsLabel(counts) {
  if (!counts) return "";
  return KIND_ORDER.filter((kind) => counts[kind] > 0).map((kind) => plural(counts[kind], kind)).join(" · ");
}
const sourceText = (source) => source ? `${SOURCE_LABEL[source.kind] ?? source.kind} · ${source.location}${source.ref ? ` @ ${source.ref.slice(0, 12)}` : ""}` : "";
const lockLabel = { ok: "Íntegro", modified: "Modificado", missing: "Arquivos ausentes", builtin: "Embutido" };

function Badge({ tone = "neutral", children }) {
  return <span className={`badge ${tone}`}><span aria-hidden="true" />{children}</span>;
}

/** Accessible switch: a native button, so Space/Enter work and focus-visible comes from the theme. */
export function PluginSwitch({ checked, onChange, label, disabled, busy }) {
  return <button type="button" role="switch" aria-checked={checked} aria-label={label} disabled={disabled || busy}
    aria-busy={busy || undefined} className={`plugin-switch${checked ? " primary" : ""}`} onClick={() => onChange(!checked)}>
    {checked ? "Ligado" : "Desligado"}
  </button>;
}

function ModalDialog({ title, summary, className = "plugin-dialog", onClose, busy, children, actions }) {
  const ref = useRef(null);
  const titleId = useId();
  useEffect(() => { ref.current?.showModal(); }, []);
  return <dialog ref={ref} className={className} aria-labelledby={titleId} onCancel={(event) => { event.preventDefault(); if (!busy) onClose(); }}>
    <header className="dialog-heading"><h2 id={titleId}>{title}</h2>{summary && <p>{summary}</p>}</header>
    <div className="dialog-content">{children}</div>
    <footer className="dialog-actions">
      <button type="button" autoFocus disabled={busy} onClick={onClose}>Fechar</button>
      {actions}
    </footer>
  </dialog>;
}

function toggleReason(card) {
  return card.canToggle ? undefined : "Não dá para ligar ou desligar este item por aqui agora.";
}

export function PluginCard({ card, busy, onToggle, onDetails }) {
  const counts = countsLabel(card.counts);
  const reason = toggleReason(card);
  const reasonId = useId();
  return <li className="plugin-card">
    <div className="plugin-card-head">
      <h3>{card.label}</h3>
      <PluginSwitch checked={card.enabled} busy={busy} disabled={!card.canToggle}
        label={`${card.enabled ? "Desligar" : "Ligar"} ${card.label}`} onChange={(next) => onToggle(card, next)} />
    </div>
    <div className="plugin-badges">
      <span className="tag">{card.origin}</span>
      {card.version && <span className="tag">v{card.version}</span>}
      {card.license && <span className="tag">{card.license}</span>}
      {counts && <span className="tag">{counts}</span>}
    </div>
    <div className="plugin-badges">
      <Badge tone={card.enabled ? "success" : "neutral"}>{card.enabled ? "Ligado" : "Desligado"}</Badge>
      {card.lockStatus === "modified" && <Badge tone="error">Modificado</Badge>}
      {card.lockStatus === "missing" && <Badge tone="error">Arquivos ausentes</Badge>}
      {card.updateAvailable && <Badge tone="progress">Atualização disponível ({card.updateAvailable.current} → {card.updateAvailable.latest})</Badge>}
      {card.hooksPending > 0 && <Badge tone="progress">{card.hooksPending} {card.hooksPending === 1 ? "hook aguardando" : "hooks aguardando"} aprovação</Badge>}
    </div>
    {reason && <small id={reasonId} className="plugin-reason">{reason}</small>}
    <div className="actions">
      {card.kind === "plugin"
        ? <button type="button" aria-label={`Detalhes de ${card.label}`} onClick={() => onDetails(card)}>Detalhes</button>
        : <span className="tag">{KIND_LABEL[card.kind] ?? card.kind}</span>}
    </div>
  </li>;
}

// ── Details ──────────────────────────────────────────────────────────────────

const hookWhere = (hook) => hook ? `${hook.event}${hook.matcher ? ` · ${hook.matcher}` : ""}` : "";

/** Confirmation for one hook (PL-08): what runs, and what it collides with. Nothing changes until "Aprovar". */
export function HookApprovalDialog({ item, review, busy, error, onClose, onApprove }) {
  const hook = review.hook;
  const conflicts = review.conflicts ?? [];
  return <ModalDialog title="Aprovar hook" summary={`${item.name} · roda no evento ${hookWhere(hook)}`} className="plugin-dialog" busy={busy} onClose={onClose}
    actions={<button type="button" className="primary" disabled={busy} onClick={onApprove}>{busy ? "Aprovando…" : "Aprovar hook"}</button>}>
    {error && <p className="form-error" role="alert">{error}</p>}
    <p>Estes comandos passam a rodar na sua máquina, no host conectado, sempre que o evento acontecer. Só aprove se você confia no plugin.</p>
    <strong>Comandos ({hook.commands.length})</strong>
    <ul className="asset-list">{hook.commands.map((command) => <li key={command}><code>{command}</code></li>)}</ul>
    {conflicts.length > 0
      ? <div role="alert" className="notice"><strong>Conflitos ({conflicts.length})</strong>
          <ul className="asset-list">{conflicts.map((conflict) => <li key={conflict.message}><Badge tone="error">{conflict.kind === "gatewright" ? "Gatewright" : "Outro plugin"}</Badge> {conflict.message}</li>)}</ul>
          <small>Os gates do Gatewright sempre rodam e não podem ser desligados por um plugin. Em conflito com outro plugin, desligue um dos dois hooks se não quiser os dois no mesmo evento.</small>
        </div>
      : <p className="notice" role="status">Nenhum conflito com os gates do Gatewright nem com outros plugins.</p>}
  </ModalDialog>;
}

export function ItemGroup({ kind, items, busyKey, onToggle, onApprove, onBulk, bulkBusy }) {
  const [shown, setShown] = useState(PAGE);
  const [picking, setPicking] = useState(false);
  const [picked, setPicked] = useState(() => new Set());
  useEffect(() => { setShown(PAGE); }, [items.length]);
  const visible = items.slice(0, shown);
  const canBulk = !!onBulk && items.length > 1;
  const togglePick = (key) => setPicked((current) => { const next = new Set(current); if (next.has(key)) next.delete(key); else next.add(key); return next; });
  const stopPicking = () => { setPicking(false); setPicked(new Set()); };
  async function applyPicked() {
    const ok = await onBulk(kind, "only", [...picked]);
    if (ok) stopPicking();
  }
  return <section className="plugin-group" aria-label={KIND_HEADINGS[kind]}>
    <h3>{KIND_HEADINGS[kind]} <small>({items.length})</small></h3>
    {canBulk && <div className="plugin-bulk" role="group" aria-label={`Ações em lote: ${KIND_HEADINGS[kind]}`}>
      <button type="button" disabled={bulkBusy || picking} onClick={() => onBulk(kind, "all-off")}>Desligar todos</button>
      {kind !== "hook" && <button type="button" disabled={bulkBusy || picking} onClick={() => onBulk(kind, "all-on")}>Ligar todos</button>}
      {kind !== "hook" && !picking && <button type="button" disabled={bulkBusy} onClick={() => setPicking(true)}>Ligar só os selecionados</button>}
      {picking && <>
        <small role="status">{picked.size} selecionados (os outros {KIND_HEADINGS[kind].toLowerCase()} desligam)</small>
        <button type="button" className="primary" disabled={bulkBusy} onClick={applyPicked}>{bulkBusy ? "Aplicando…" : "Aplicar seleção"}</button>
        <button type="button" disabled={bulkBusy} onClick={stopPicking}>Cancelar</button>
      </>}
    </div>}
    <ul className="plugin-items">
      {visible.map((item) => <li key={item.key}>
        {picking && <input type="checkbox" aria-label={`Selecionar ${item.name}`} checked={picked.has(item.key)} onChange={() => togglePick(item.key)} />}
        <span className="plugin-item-name"><strong>{item.name}</strong>{item.description && <small>{item.description}</small>}</span>
        {kind === "hook"
          ? <HookRow item={item} busy={busyKey === item.key} onToggle={onToggle} onApprove={onApprove} />
          : <PluginSwitch checked={item.enabled} busy={busyKey === item.key} disabled={picking}
              label={`${item.enabled ? "Desligar" : "Ligar"} ${item.name}`} onChange={(next) => onToggle(item, next)} />}
      </li>)}
    </ul>
    {items.length > shown && <button type="button" className="link-button" onClick={() => setShown((n) => n + PAGE)}>
      Mostrar mais ({items.length - shown} restantes)
    </button>}
  </section>;
}

function HookRow({ item, busy, onToggle, onApprove }) {
  const conflicts = item.conflicts ?? [];
  return <span className="plugin-hook">
    <small>{hookWhere(item.hook)}</small>
    {item.hook?.commands.map((command) => <code key={command}>{command}</code>)}
    {conflicts.length > 0 && <Badge tone="error">{conflicts.length === 1 ? "1 conflito" : `${conflicts.length} conflitos`}</Badge>}
    {item.enabled
      ? <PluginSwitch checked busy={busy} label={`Desligar ${item.name}`} onChange={(next) => onToggle(item, next)} />
      : <button type="button" disabled={busy} aria-label={`Aprovar hook ${item.name}…`} onClick={() => onApprove(item)}>Aprovar hook…</button>}
  </span>;
}

function DiffList({ title, items, tone }) {
  if (!items?.length) return null;
  const names = items.slice(0, 20);
  return <div><strong>{title} ({items.length})</strong>
    <ul className="asset-list">{names.map((item) => <li key={`${item.kind}:${item.id}`}><Badge tone={tone}>{item.kind} · {item.name ?? item.id}</Badge></li>)}
      {items.length > names.length && <li><small>…e mais {items.length - names.length}</small></li>}</ul></div>;
}

// ── Como usar (OR-04): priority and "tipo de tarefa" hints for this project ──────
export function UsageBlock({ cwd, detail, request, onSaved }) {
  const [priority, setPriority] = useState(String(detail.priority ?? 0));
  const [hints, setHints] = useState(detail.hints ?? []);
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const inputId = useId();
  const priorityId = useId();

  function addHint(event) {
    event?.preventDefault();
    const value = draft.replace(/\s+/g, " ").trim();
    if (!value) return;
    if (value.length > 60) return setError("Cada tipo de tarefa tem no máximo 60 caracteres.");
    if (hints.length >= 10) return setError("No máximo 10 tipos de tarefa por plugin.");
    setError(""); setSaved(false);
    if (!hints.includes(value)) setHints([...hints, value]);
    setDraft("");
  }
  async function save() {
    const number = Number(priority);
    if (!Number.isInteger(number) || number < -100 || number > 100) return setError("A prioridade deve ser um número inteiro de -100 a 100.");
    setSaving(true); setError(""); setSaved(false);
    const pending = draft.trim() && !hints.includes(draft.trim()) ? [...hints, draft.trim()] : hints;
    const first = await request("plugins.priority.set", { cwd, id: detail.card.id, priority: number });
    const second = first.ok ? await request("plugins.hints.set", { cwd, id: detail.card.id, hints: pending }) : first;
    setSaving(false);
    if (!second.ok) return setError(second.error);
    setHints(second.data.hints); setDraft(""); setSaved(true);
    onSaved?.();
  }

  return <section className="plugin-group" aria-label="Como usar">
    <h3>Como usar</h3>
    <div className="form-panel">
      <label htmlFor={priorityId}>Prioridade (-100 a 100)</label>
      <input id={priorityId} type="number" min={-100} max={100} step={1} value={priority} onChange={(event) => { setPriority(event.target.value); setSaved(false); }} />
      <small>Quando dois plugins oferecem a mesma coisa, o de maior prioridade vence. Regra do projeto vem antes.</small>
      <label htmlFor={inputId}>Usar este plugin para (tipo de tarefa)</label>
      {hints.length > 0 && <ul className="plugin-badges" aria-label="Tipos de tarefa">
        {hints.map((hint) => <li key={hint} className="tag">{hint}{" "}
          <button type="button" className="link-button" aria-label={`Remover ${hint}`} onClick={() => { setHints(hints.filter((h) => h !== hint)); setSaved(false); }}>×</button></li>)}
      </ul>}
      <div className="actions">
        <input id={inputId} value={draft} maxLength={60} placeholder="ex.: vídeo, engenharia reversa" autoComplete="off"
          onChange={(event) => setDraft(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") addHint(event); }} />
        <button type="button" disabled={!draft.trim()} onClick={addHint}>Adicionar</button>
      </div>
      <small>Até 10 tipos, 60 caracteres cada. Aparecem no brief como "Use este plugin para…".</small>
    </div>
    {error && <p className="form-error" role="alert">{error}</p>}
    {saved && <p className="notice" role="status">Salvo. Vale na próxima tarefa.</p>}
    <div className="actions"><button type="button" className="primary" disabled={saving} onClick={save}>{saving ? "Salvando…" : "Salvar"}</button></div>
  </section>;
}

export function RulesDialog({ cwd, request, onClose, onSaved }) {
  const [text, setText] = useState(null);
  const [max, setMax] = useState(4000);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const areaId = useId();
  useEffect(() => {
    let live = true;
    request("plugins.rules.get", { cwd }).then((result) => {
      if (!live) return;
      if (result.ok) { setText(result.data.text); setMax(result.data.maxChars); } else setError(result.error);
    });
    return () => { live = false; };
  }, [cwd]);
  async function save() {
    setSaving(true); setError("");
    const result = await request("plugins.rules.save", { cwd, text });
    setSaving(false);
    if (!result.ok) return setError(result.error);
    onSaved("Regras do projeto salvas.");
  }
  const over = text !== null && text.length > max;
  return <ModalDialog title="Regras do projeto" summary="Texto livre em .gatewright/rules/plugins.md. Entra no brief e vence a prioridade. Ex.: vídeo → HyperFrames." busy={saving} onClose={onClose}
    actions={<button type="button" className="primary" disabled={saving || text === null || over} onClick={save}>{saving ? "Salvando…" : "Salvar"}</button>}>
    {error && <p className="form-error" role="alert">{error}</p>}
    {text === null && !error && <p role="status">Carregando…</p>}
    {text !== null && <div className="form-panel">
      <label htmlFor={areaId}>Regras de uso dos plugins</label>
      <textarea id={areaId} rows={10} value={text} onChange={(event) => setText(event.target.value)} spellCheck={false} />
      <small role="status" className={over ? "form-error" : undefined}>{text.length} de {max} caracteres</small>
    </div>}
  </ModalDialog>;
}

export function PluginDetailsDialog({ cwd, card, request, onClose, onChanged, onReapply }) {
  const [detail, setDetail] = useState(null);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [busyKey, setBusyKey] = useState("");
  const [mode, setMode] = useState("main"); // main | update | remove
  const [proposal, setProposal] = useState(null);
  const [working, setWorking] = useState(false);
  const [confirmLicense, setConfirmLicense] = useState(false);
  const [notice, setNotice] = useState("");
  const [approval, setApproval] = useState(null); // { item, review }
  const [approving, setApproving] = useState(false);
  const [bulkBusy, setBulkBusy] = useState(false);

  useEffect(() => {
    let live = true;
    request("plugins.detail", { cwd, id: card.id }).then((result) => {
      if (!live) return;
      if (result.ok) setDetail(result.data); else setError(result.error);
    });
    return () => { live = false; };
  }, [cwd, card.id]);

  async function toggleItem(item, enabled) {
    setBusyKey(item.key);
    setError("");
    const result = await request("plugins.item.toggle", { cwd, id: card.id, key: item.key, enabled });
    setBusyKey("");
    if (!result.ok) return setError(result.error);
    patchItems((list) => list.map((entry) => entry.key === item.key ? { ...entry, enabled: result.data.item.enabled } : entry));
    if (result.data.needsHostReapply) onReapply();
    onChanged();
  }

  /** Local patch of the loaded detail: the switch answers are light, so no full reload. */
  function patchItems(update) {
    setDetail((current) => current ? { ...current, items: update(current.items) } : current);
  }

  /** Bulk switch of one kind: one call; "only" lists the keys to keep on. Resolves true when applied. */
  async function bulkSet(kind, preset, keys) {
    setBulkBusy(true); setError("");
    const result = await request("plugins.items.set", { cwd, id: card.id, kind, preset, ...(keys ? { keys } : {}) });
    setBulkBusy(false);
    if (!result.ok) { setError(result.error); return false; }
    const keep = new Set(keys ?? []);
    patchItems((list) => list.map((entry) => {
      if (entry.kind !== kind) return entry;
      if (preset === "all-off") return { ...entry, enabled: false };
      if (entry.kind === "hook") return entry;
      return { ...entry, enabled: preset === "all-on" ? true : keep.has(entry.key) };
    }));
    if (result.data.needsHostReapply) onReapply();
    onChanged();
    return true;
  }

  async function askApproval(item) {
    setBusyKey(item.key); setError("");
    const result = await request("plugins.item.toggle", { cwd, id: card.id, key: item.key, enabled: true });
    setBusyKey("");
    if (!result.ok) return setError(result.error);
    if (result.data.needsApproval) return setApproval({ item, review: result.data, error: "" });
    patchItems((list) => list.map((entry) => entry.key === item.key ? { ...entry, enabled: true } : entry)); // already approved elsewhere
    onChanged();
  }
  async function approveHook() {
    setApproving(true);
    const result = await request("plugins.item.toggle", { cwd, id: card.id, key: approval.item.key, enabled: true, approve: true });
    setApproving(false);
    if (!result.ok) return setApproval({ ...approval, error: result.error });
    setApproval(null);
    patchItems((list) => list.map((entry) => entry.key === approval.item.key ? { ...entry, enabled: true } : entry));
    if (result.data.needsHostReapply) onReapply();
    onChanged();
  }

  async function startUpdate() {
    setWorking(true); setError(""); setNotice("");
    const result = await request("plugins.update.propose", { cwd, id: card.id });
    setWorking(false);
    if (!result.ok) return setError(result.error);
    setProposal(result.data);
    setConfirmLicense(false);
    setMode("update");
  }
  async function applyUpdate() {
    setWorking(true); setError("");
    const result = await request("plugins.update.apply", { cwd, revision: proposal.revision, ...(proposal.preview.licenseLost ? { confirmUnlicensed: confirmLicense } : {}) });
    setWorking(false);
    if (!result.ok) return setError(result.error);
    setProposal(null); setMode("main"); setNotice("Plugin atualizado.");
    onChanged(result.data.cards);
    const fresh = await request("plugins.detail", { cwd, id: card.id });
    if (fresh.ok) setDetail(fresh.data);
  }
  async function startRemove() {
    setWorking(true); setError(""); setNotice("");
    const result = await request("plugins.remove.propose", { cwd, id: card.id });
    setWorking(false);
    if (!result.ok) return setError(result.error);
    setProposal(result.data);
    setMode("remove");
  }
  async function applyRemove() {
    setWorking(true); setError("");
    const result = await request("plugins.remove.apply", { cwd, revision: proposal.revision });
    setWorking(false);
    if (!result.ok) return setError(result.error);
    onChanged(result.data.cards);
    onClose(`${card.label} removido.`);
  }

  const term = query.trim().toLowerCase();
  const groups = KIND_ORDER.map((kind) => [kind, (detail?.items ?? []).filter((item) => item.kind === kind
    && (!term || `${item.name} ${item.id} ${item.description ?? ""}`.toLowerCase().includes(term)))]).filter(([, list]) => list.length);
  const matched = groups.reduce((sum, [, list]) => sum + list.length, 0);
  const view = detail?.card ?? card;
  const preview = proposal?.preview;
  const isBuiltin = view.lockStatus === "builtin" || detail?.source?.kind === "builtin";

  let actions = null;
  if (mode === "update" && preview) actions = <>
    <button type="button" disabled={working} onClick={() => { setMode("main"); setProposal(null); }}>Voltar</button>
    {!preview.upToDate && <button type="button" className="primary" disabled={working || (preview.licenseLost && !confirmLicense)} onClick={applyUpdate}>{working ? "Aplicando…" : "Aplicar"}</button>}
  </>;
  else if (mode === "remove" && preview) actions = <>
    <button type="button" disabled={working} onClick={() => { setMode("main"); setProposal(null); }}>Voltar</button>
    <button type="button" className="danger" disabled={working} onClick={applyRemove}>{working ? "Removendo…" : "Confirmar remoção"}</button>
  </>;
  else if (detail) actions = <>
    {!isBuiltin && <button type="button" disabled={working} onClick={startUpdate}><RefreshCw size={14} aria-hidden="true" />{working ? "Verificando…" : "Verificar atualização"}</button>}
    {detail.canRemove && <button type="button" className="danger" disabled={working} onClick={startRemove}>Remover</button>}
  </>;

  return <ModalDialog title={`${view.label}`} summary={view.origin} busy={working || bulkBusy || !!busyKey} onClose={() => onClose()} actions={actions}>
    {error && <p className="form-error" role="alert">{error}</p>}
    {notice && <p className="notice" role="status">{notice}</p>}
    {!detail && !error && <p role="status">Carregando…</p>}
    {detail && mode === "main" && <>
      <dl className="plugin-facts">
        <div><dt>Origem</dt><dd>{sourceText(detail.source)}</dd></div>
        <div><dt>Versão</dt><dd>{view.version ?? "—"}</dd></div>
        <div><dt>Licença</dt><dd>{view.license ?? "Sem licença declarada"}</dd></div>
        <div><dt>Autor</dt><dd>{detail.author ?? "—"}</dd></div>
        <div><dt>Arquivos</dt><dd>{view.lockStatus ? <Badge tone={view.lockStatus === "ok" || view.lockStatus === "builtin" ? "success" : "error"}>{lockLabel[view.lockStatus] ?? view.lockStatus}</Badge> : "—"}</dd></div>
      </dl>
      {isBuiltin && <p className="notice" role="status">Embutido: só pode ser desligado.</p>}
      {view.updateAvailable && <p className="notice" role="status">Atualização disponível: {view.updateAvailable.current} → {view.updateAvailable.latest}.</p>}
      <UsageBlock key={view.id} cwd={cwd} detail={detail} request={request} onSaved={() => onChanged?.()} />
      <div className="lib-search">
        <Search size={15} aria-hidden="true" />
        <input type="search" aria-label="Buscar conteúdo do plugin" placeholder="Buscar skill, agente, comando…" value={query} onChange={(event) => setQuery(event.target.value)} />
      </div>
      <p className="lib-count" role="status">{matched} de {detail.items.length} itens</p>
      {groups.length === 0 && <p>Nenhum item encontrado.</p>}
      {groups.map(([kind, list]) => <ItemGroup key={kind} kind={kind} items={list} busyKey={busyKey} onToggle={toggleItem} onApprove={askApproval} onBulk={bulkSet} bulkBusy={bulkBusy} />)}
    </>}
    {approval && <HookApprovalDialog item={approval.item} review={approval.review} busy={approving} error={approval.error}
      onClose={() => { if (!approving) setApproval(null); }} onApprove={approveHook} />}
    {mode === "update" && preview && <>
      <p><strong>{preview.upToDate ? "Já está na versão mais recente." : `${preview.from.ref.slice(0, 12)} → ${preview.to.ref.slice(0, 12)}`}</strong></p>
      {!preview.upToDate && <>
        <DiffList title="Novos" items={preview.diff.added} tone="success" />
        <DiffList title="Removidos" items={preview.diff.removed} tone="error" />
        <DiffList title="Alterados" items={preview.diff.changed} tone="progress" />
        {!preview.diff.added.length && !preview.diff.removed.length && !preview.diff.changed.length && <p>Nenhuma mudança de conteúdo.</p>}
        {preview.hooksAdded > 0 && <p className="notice" role="status">{preview.hooksAdded} {preview.hooksAdded === 1 ? "hook novo" : "hooks novos"}: ficam desligados até a aprovação.</p>}
        {preview.licenseLost && <label className="check-line"><input type="checkbox" checked={confirmLicense} onChange={(event) => setConfirmLicense(event.target.checked)} />
          A nova versão perdeu a licença. Atualizar mesmo assim.</label>}
      </>}
    </>}
    {mode === "remove" && preview && <>
      <p>{preview.affects}</p>
      {preview.willDelete.length > 0
        ? <><strong>Será apagado</strong><ul className="asset-list">{preview.willDelete.map((path) => <li key={path}><code>{path}</code></li>)}</ul></>
        : <p className="notice" role="status">{preview.note ?? "Nada é apagado do disco; só o registro do plugin sai."}</p>}
      {preview.willDelete.length > 0 && preview.note && <small>{preview.note}</small>}
    </>}
  </ModalDialog>;
}

// ── Add ──────────────────────────────────────────────────────────────────────

const noLicense = (warnings = []) => warnings.some((text) => /licen/i.test(text));

export function AddPluginDialog({ cwd, request, onClose, onInstalled, onRecipeApplied, initialInput = "", pluginOnly = false }) {
  const [input, setInput] = useState(initialInput);
  const [review, setReview] = useState(null);
  const [error, setError] = useState("");
  const [working, setWorking] = useState(false);
  const [unlicensed, setUnlicensed] = useState(false);

  async function propose(event) {
    event?.preventDefault();
    if (!input.trim() || working) return;
    setWorking(true); setError(""); setReview(null); setUnlicensed(false);
    const result = await request("plugins.propose", { cwd, input: input.trim(), ...(pluginOnly ? { pluginOnly: true } : {}) });
    setWorking(false);
    if (!result.ok) return setError(result.error);
    setReview(result.data);
  }
  async function apply() {
    setWorking(true); setError("");
    if (review.kind === "recipe") {
      const result = await request("customize.apply", { cwd, revision: review.revision });
      setWorking(false);
      if (!result.ok) return setError(result.error);
      return onRecipeApplied(result.data?.warning);
    }
    const needsConfirm = noLicense(review.preview.warnings);
    const result = await request("plugins.apply", { cwd, revision: review.revision, ...(needsConfirm ? { confirmUnlicensed: unlicensed } : {}) });
    setWorking(false);
    if (!result.ok) return setError(result.error);
    onInstalled(result.data.cards, review.preview.label);
  }

  const preview = review?.kind === "plugin" ? review.preview : null;
  const needsLicense = preview && noLicense(preview.warnings);
  const canApply = review && !working && (review.kind === "recipe" || !needsLicense || unlicensed);
  return <ModalDialog title="Adicionar plugin" summary="Revise o que entra antes de instalar. Nada é aplicado sem a sua confirmação." busy={working} onClose={onClose}
    actions={review && <button type="button" className="primary" disabled={!canApply} onClick={apply}>{working ? "Aplicando…" : "Aplicar"}</button>}>
    <form className="form-panel" onSubmit={propose}>
      <label>Link do GitHub, owner/repo@plugin, npm:pacote ou caminho local
        <input value={input} onChange={(event) => { setInput(event.target.value); setReview(null); }} placeholder="github.com/dono/repo · dono/repo@plugin · npm:pacote · /caminho" autoComplete="off" spellCheck={false} />
      </label>
      <div className="actions"><button type="submit" disabled={!input.trim() || working}>{working && !review ? "Revisando…" : "Revisar"}</button></div>
    </form>
    {error && <p className="form-error" role="alert">{error}</p>}
    {preview && <div className="plugin-review">
      <h3>{preview.label}</h3>
      <dl className="plugin-facts">
        <div><dt>Origem</dt><dd>{sourceText(preview.source)}</dd></div>
        <div><dt>Versão</dt><dd>{preview.version ?? "—"}</dd></div>
        <div><dt>Licença</dt><dd>{preview.license ?? "Sem licença declarada"}</dd></div>
        <div><dt>Autor</dt><dd>{preview.author ?? "—"}</dd></div>
        <div><dt>Conteúdo</dt><dd>{countsLabel(preview.counts) || "Vazio"}</dd></div>
      </dl>
      {preview.items.filter((entry) => entry.total > 0).map((entry) => <p key={entry.kind}>
        <strong>{KIND_HEADINGS[entry.kind]}:</strong> {entry.names.join(", ")}{entry.total > entry.names.length ? ` e mais ${entry.total - entry.names.length}` : ""}</p>)}
      {preview.hooksNeedApproval > 0 && <p className="notice" role="status">{preview.hooksNeedApproval} {preview.hooksNeedApproval === 1 ? "hook entra desligado" : "hooks entram desligados"} e {preview.hooksNeedApproval === 1 ? "precisa" : "precisam"} de aprovação.</p>}
      {preview.warnings.map((text) => <p key={text} className="form-error" role="alert">{text}</p>)}
      {needsLicense && <label className="check-line"><input type="checkbox" checked={unlicensed} onChange={(event) => setUnlicensed(event.target.checked)} />Instalar mesmo sem licença</label>}
    </div>}
    {review?.kind === "recipe" && <div className="plugin-review">
      <h3>Receita conhecida</h3>
      {review.plan?.steps?.length > 0 && <ol className="proposal-steps">{review.plan.steps.map((step) => <li key={step}>{step}</li>)}</ol>}
      {review.plan?.target && <p className="proposal-target">Configuração: <code>{review.plan.target}</code></p>}
    </div>}
  </ModalDialog>;
}

// ── Section ──────────────────────────────────────────────────────────────────

export function PluginsPanel({ cwd, request, onChanged }) {
  const [cards, setCards] = useState(null);
  const [updates, setUpdates] = useState({});
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busyId, setBusyId] = useState("");
  const [details, setDetails] = useState(null);
  const [adding, setAdding] = useState(false);
  const [rulesOpen, setRulesOpen] = useState(false);
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);

  async function load() {
    const result = await request("plugins.list", { cwd });
    if (!alive.current) return;
    if (!result.ok) return setError(result.error);
    setError("");
    setCards(result.data.cards);
    // Slow (network): never blocks the cards.
    request("plugins.updates", { cwd }).then((reply) => {
      if (!alive.current || !reply.ok) return;
      setUpdates(Object.fromEntries((reply.data.updates ?? []).map((entry) => [entry.id, entry])));
    });
  }
  useEffect(() => { void load(); }, [cwd]);

  const merged = (cards ?? []).map((card) => updates[card.id] ? { ...card, updateAvailable: { current: updates[card.id].current, latest: updates[card.id].latest } } : card);
  const reapply = () => setNotice(REAPPLY);

  async function toggle(card, enabled) {
    setBusyId(card.id); setNotice(""); setError("");
    const result = await request("plugins.toggle", { cwd, id: card.id, enabled });
    setBusyId("");
    if (!result.ok) return setError(result.error);
    setCards(result.data.cards);
    if (result.data.needsHostReapply) reapply();
    onChanged?.();
  }
  function replaceCards(next) { if (next) setCards(next); else void load(); onChanged?.(); }

  return <section className="surface section" aria-labelledby="plugins-title">
    <header className="panel-heading">
      <div><h2 id="plugins-title">Plugins</h2><p>Skills, agentes, comandos e servidores MCP que o Gatewright oferece a este projeto. Desligado não aparece no catálogo.</p></div>
      <div className="actions"><button type="button" onClick={() => setRulesOpen(true)}>Regras do projeto</button><button type="button" onClick={() => setAdding(true)}><PackagePlus size={14} aria-hidden="true" />Adicionar plugin</button></div>
    </header>
    {error && <p role="alert" className="notice">{error}</p>}
    {notice && <p role="status" className="notice">{notice}</p>}
    {cards === null && !error && <p role="status" className="notice">Carregando plugins…</p>}
    {cards && cards.length === 0 && <p className="notice" role="status">Nenhum plugin instalado.</p>}
    {merged.length > 0 && <ul className="plugin-grid" aria-label="Plugins">
      {merged.map((card) => <PluginCard key={card.id} card={card} busy={busyId === card.id} onToggle={toggle} onDetails={setDetails} />)}
    </ul>}
    {details && <PluginDetailsDialog cwd={cwd} card={merged.find((card) => card.id === details.id) ?? details} request={request}
      onReapply={reapply} onChanged={replaceCards}
      onClose={(message) => { setDetails(null); if (message) setNotice(message); }} />}
    {rulesOpen && <RulesDialog cwd={cwd} request={request} onClose={() => setRulesOpen(false)} onSaved={(message) => { setRulesOpen(false); setNotice(message); }} />}
    {adding && <AddPluginDialog cwd={cwd} request={request} onClose={() => setAdding(false)}
      onInstalled={(next, label) => { setAdding(false); setNotice(`${label} instalado.`); replaceCards(next); }}
      onRecipeApplied={(warning) => { setAdding(false); setNotice(warning ?? "Integração aplicada. Teste a conexão para confirmar."); onChanged?.(); void load(); }} />}
  </section>;
}
