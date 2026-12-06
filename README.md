<p align="center">
  <img src="https://raw.githubusercontent.com/rfsants001/gatewright/c21bf09825fa5e8c07f11babc7e285f5d937a011/docs/gatewright-desktop-banner.svg" alt="Gatewright Desktop. Connect tools, compose agents, and review work in one project." width="100%">
</p>

<p align="center">
  <img alt="status" src="https://img.shields.io/badge/status-alpha-ed8a31">
  <img alt="node" src="https://img.shields.io/badge/node-%E2%89%A522.12-339933?logo=node.js&logoColor=white">
  <img alt="typescript" src="https://img.shields.io/badge/TypeScript-strict%20ESM-3178c6?logo=typescript&logoColor=white">
  <img alt="ci" src="https://github.com/rfsants001/gatewright/actions/workflows/ci.yml/badge.svg">
  <img alt="protocol" src="https://img.shields.io/badge/MCP-stdio-8957e5">
  <img alt="license" src="https://img.shields.io/badge/license-MIT-blue">
</p>

<h1 align="center">Gatewright</h1>

<p align="center">
  <strong>Guardrails that keep AI coding agents inside the lines — versioned in your repo, deterministic, and auditable.</strong>
</p>

<p align="center">
  Gatewright wraps agents like <em>Claude Code</em> and <em>Codex</em> in a set of repo-local <strong>gates</strong> —
  scope control, completion verification, diff proportion, secret protection, handoff quality, budget —
  so an agent stays on task instead of drifting. It ships as an <strong>Electron desktop</strong>, a CLI (<code>gate</code>) with an interactive TUI,
  a local <strong>MCP server</strong>, and an <strong>event-sourced core</strong> that makes every decision replayable.
</p>

---

## Desktop and terminal

Gatewright Desktop is an Electron workspace for Linux, macOS, and Windows. Run `npm run desktop:dev` to build and open it. Use Claude Code, Codex, Gemini CLI, or OpenCode through their own binaries. For text completions, set up Ollama or a compatible API or proxy in a project provider profile. Codex tasks support workspace edits, tests, MCP, Flow and diff review after native hook trust is verified; see [setup and acceptance](docs/desktop-product-evolution/CODEX-PARITY.md).

The terminal remains a supported surface. Connect each project's MCP and supported hooks from the desktop, then restart the host. See the [desktop guide and compatibility matrix](docs/DESKTOP.md).

### Desktop screenshots

Captured from Electron on **2 December 2026**. The desktop uses a black and amber terminal theme, square panels, monospaced type, and segmented charts. Screens use disposable project data. Provider responses, costs, memories, agents and the graph are declared fixtures. Codex examples use a controlled CLI connected to the real Gatewright MCP, with no external subscription billed. [Capture sources and reproduction](docs/screenshots/README.md).


#### Project

Open a repository, switch between recent projects, and review the MCP and hook configuration for each terminal host. The animated ASCII G can be paused and follows the system's reduced-motion preference. The seven-day chart shows recorded costs in segmented bars. The Pending tab brings together reviews, interrupted flows, and failed integration operations, with actions that open the corresponding review or diagnostic.

![Amber project overview with an ASCII G, terminal host status, and a seven-day cost chart](https://raw.githubusercontent.com/rfsants001/gatewright/c21bf09825fa5e8c07f11babc7e285f5d937a011/docs/screenshots/gatewright-project.webp)

#### Pending work

Reviews, recovered flows and interrupted installation operations are derived from project journals. Opening an action revalidates its revision before presenting the corresponding review or diagnostic.

![Electron Pending view with a version-bound review and an installation diagnostic](https://raw.githubusercontent.com/rfsants001/gatewright/c21bf09825fa5e8c07f11babc7e285f5d937a011/docs/screenshots/gatewright-pending.webp)

#### Memory

Store decisions, preferences and lessons with explicit scope, recipients and versions. Personal records stay hidden until you opt in. Select memories in Tasks: the exact content is frozen with the agent instructions at run start, so later edits or deletion leave the original history intact. The combined context limit is 20 KB in UTF-8.

![Current Memory page with a versioned project decision and explicit personal-memory opt-in](https://raw.githubusercontent.com/rfsants001/gatewright/c21bf09825fa5e8c07f11babc7e285f5d937a011/docs/screenshots/gatewright-memory.webp)

#### Project map

Read or generate a local Graphify code map, search symbols and inspect relations in map or list view. Follow a node to its file and Git diff. Invalid refreshes preserve the last valid artifact; canonical path checks keep file access within the project.

![Current Graphify map showing symbols, relations and changed-file inspection](https://raw.githubusercontent.com/rfsants001/gatewright/c21bf09825fa5e8c07f11babc7e285f5d937a011/docs/screenshots/gatewright-map.webp)

#### Tasks

Choose a terminal tool or provider and, optionally, a saved agent. Run a task directly or start a guided SDD flow with a supported terminal host. Select memory versions, follow the log and open the diff when the task finishes. Task history preserves the original instructions, context and output even when no cost was recorded.

![Current Tasks screen showing a completed Codex run, tool output, MCP readiness and persistent task history](https://raw.githubusercontent.com/rfsants001/gatewright/c21bf09825fa5e8c07f11babc7e285f5d937a011/docs/screenshots/gatewright-tasks.webp)

#### Diff review

Open the diff after a task and inspect additions, deletions and affected files before recording your decision. Approval is bound to the current diff, HEAD and journal revision; changed work requires a fresh review.

![Current diff review dialog with Codex changes and explicit approval actions](https://raw.githubusercontent.com/rfsants001/gatewright/c21bf09825fa5e8c07f11babc7e285f5d937a011/docs/screenshots/gatewright-review.webp)

#### Guided SDD flow

Move from planning to implementation with explicit human decisions. The Flow presents questions and review evidence in the app, preserves the initial context and recovers interrupted work without starting it automatically.

![Current guided Flow dialog waiting for a human decision on a Codex step](https://raw.githubusercontent.com/rfsants001/gatewright/c21bf09825fa5e8c07f11babc7e285f5d937a011/docs/screenshots/gatewright-flow.webp)

#### Costs

Compare costs over a shared 7/30-day period by day, model, agent, provider, task or integration. Select a group to filter runs and inspect their original context. Reported, estimated, missing and partial values keep their provenance. Integration attribution splits enabled context equally; it does not claim a SaaS invoice or observed tool-level billing.

![Current Costs screen with one analysis period, daily/model charts, attribution groups and task investigation](https://raw.githubusercontent.com/rfsants001/gatewright/c21bf09825fa5e8c07f11babc7e285f5d937a011/docs/screenshots/gatewright-costs.webp)

#### Integrations

Set up a model provider or describe an integration in plain language. Review the proposed steps before applying supported recipes for MCP endpoints, versioned npm packages, local Docker services, Git checkouts, Graphify, or Jev. You can paste a GitHub link: a tool Gatewright knows (Graphify today, by name or by `github.com/Graphify-Labs/graphify`) becomes its recipe without calling any AI, and for any other repository the README is fetched and given to the AI as the installation documentation. Every package, version and URL in a proposal must appear in your request or in that README, so the AI can't invent a source. Graphify's version is optional: left blank, the newest stable `graphifyy` release on PyPI is pinned and shown in the review. Use the diagnostics to check host configuration and test MCP connections. Reopen installation history to inspect step evidence, reconcile existing resources or approve removal of resources proven to belong to that operation. Reconciliation never reinstalls.

Connected terminal clients can inspect and recover operations through `integration_operation` and share versioned context through `memory_list`, `memory_upsert`, `memory_delete` and `memory_resolve`. They can also request integration proposals through `integrate_tool` and apply a reviewed proposal using its revision. The `set_module_enabled` tool enables or disables a registered module. See [integration tools](#integration-tools) for the request format.

![Integrations screen showing provider setup, AI proposals, terminal configuration, and MCP connection checks](https://raw.githubusercontent.com/rfsants001/gatewright/c21bf09825fa5e8c07f11babc7e285f5d937a011/docs/screenshots/gatewright-integrations.webp)

#### Terminal connections

Review and apply the project connection for Claude Code, Codex, Gemini CLI or OpenCode. For Codex, **Verificar hooks** checks native hook trust before a task can start. Installing configuration and trusting it are separate steps: review the project and hooks in the native CLI first. [Codex setup and validation limits](docs/desktop-product-evolution/CODEX-PARITY.md).

![Current terminal diagnostics with the Codex hook-verification action and readiness message](https://raw.githubusercontent.com/rfsants001/gatewright/c21bf09825fa5e8c07f11babc7e285f5d937a011/docs/screenshots/gatewright-connections.webp)

#### Agents

Give an agent a name and objective, then select skills in the order it should follow them. Preview the combined instructions, save the profile, and select it in Tasks or access it through an MCP prompt.

![Current Agents page with the saved API reviewer and ordered skill composition](https://raw.githubusercontent.com/rfsants001/gatewright/c21bf09825fa5e8c07f11babc7e285f5d937a011/docs/screenshots/gatewright-agents.webp)

#### Skills

Write a reusable playbook in Markdown and describe when to use it. Gatewright saves it as a project-local `SKILL.md` that you can use in the agent composer or expose as an MCP prompt. The catalog supports search, category/source filters, full instructions and dependent-agent links.

![Current searchable Skills catalog with origin and agent dependencies](https://raw.githubusercontent.com/rfsants001/gatewright/c21bf09825fa5e8c07f11babc7e285f5d937a011/docs/screenshots/gatewright-skills.webp)

#### Compact windows

The desktop adapts its navigation, panels, forms and dialogs to compact windows. Tables and the code map keep their own scrolling area. The minimum window size is 600 × 480; the layout is also checked at a 360 px effective viewport for display scaling.

![Compact desktop window with wrapped navigation and task panels stacked vertically](https://raw.githubusercontent.com/rfsants001/gatewright/c21bf09825fa5e8c07f11babc7e285f5d937a011/docs/screenshots/gatewright-responsive.webp)


## The problem

Leave a coding agent alone and it drifts. Scope creeps past what you asked for. Diffs balloon.
Verification gets skipped — no typecheck, no tests. Secrets get slurped into context. Token budgets
go unwatched. And every new prompt re-explains the same project conventions from scratch.

The usual fix is a human babysitting the agent, approving each step by hand. That doesn't scale, and
it isn't repeatable — the "rules" live in one person's head.

## The idea

**Turn that discipline into code that lives in your repo.** A gate is a pure
`payload → decision` function: given a lifecycle event (a tool call, a stop, a subagent handoff), it
returns **allow**, **advise**, or **deny** — with no side effects. Because gates are plain, testable
functions versioned alongside the project they protect, the rules are explicit, reviewable, and the
same for every agent and every teammate.

Underneath, an **append-only, hash-chained journal** records every event, so no decision is a black
box: you can audit it, replay it, and recover from a crash deterministically.

Gatewright is an original design, built from the ground up in TypeScript. It is **headless-first** —
no editor coupling, no UI required — just a binary and a server you wire into your agent's hooks. An
interactive TUI sits on top for when you'd rather drive it by hand.

---

## What you get

- 🚦 **Four default hook gates** for secrets, edit checks, shell errors and proportion. Scope, completion and handoff gates exist as core modules.
- 🖥️ **Desktop (Electron + React)** — a local retro terminal-style workspace for projects, runs, review, usage and configuration. Governs four hosts: Claude Code, Codex, Gemini CLI and **OpenCode** (the latter via a shipped plugin).
- 🧭 **Guided SDD flows** — plan, review, and implement with human approval between steps. The desktop also lets you review the final diff.
- 🧩 **Pluggable modules** — Jev, advisors, savers, models and MCP are swappable `ModuleState`s. Disable a built-in or plug an external one through config — **no compiled adapter**.
- 🧠 **Jev, a local-AI advisor** — optional, budget-aware, local-first judgment for the fuzzy calls a rule can't settle. It *advises*; it never hard-blocks. Jev is one implementation of a pluggable **Advisor** port.
- 🔌 **Local MCP server** — exposes gate checks, integration proposals, and module controls as tools, plus skills and saved agents as prompts.
- 📼 **Event-sourced core** — hash-chained journal, portable artifact store, run-binding, crash recovery, replay. Usage is aggregated into a **daily cost chart** in the desktop.
- 🗂️ **31 curated skills** — reusable SKILL.md playbooks (SDD, code review, debugging, refactors, …) injected into runs.
- 🌳 **Worktree-per-run isolation**, session leases with fencing, and native reconciliation of the agent's own tool calls.
- 🧰 **Works with what the machine has** — a missing tool (git, a host CLI, Python, Docker) only turns off the features that need it, and **Configurar automaticamente** installs it after showing you the plan.
- 🐧 **Windows + WSL** — the Windows app finds your WSL distros and opens projects inside them, with Git, hosts and hooks running in Linux.

---

## Core principles

| Principle | What it means |
|-----------|---------------|
| **Deterministic & auditable** | Every event is appended to a hash-chained journal. Nothing is a black box — you can replay any run. |
| **Fail-open by default** | Gates never break your agent on a hiccup. Only a deliberate scope/plan rule is allowed to **fail-closed** and block. |
| **Advisory AI, never silent blocking** | The local-AI engine (**Jev**) only *advises* the human gate. It can never hard-block on a non-deterministic hunch. |
| **Human-in-the-loop** | Guided flows stop and show you what the agent produced — the plan, the diff — before you approve the next step. |
| **Composable** | Big gates are assembled from small, reusable atomic validators. |
| **Repo-local** | Config, gates, skills, and history live in your project. Portable, versionable, reviewable. |

---

## The gates

| Gate | Event | What it does |
|------|-------|--------------|
| **secret-guard** | `PreToolUse` | Blocks reading secret files into context (env files, keys, certs). A clean-room static analyzer: it tells reader verbs (`cat`/`grep`) from movers (`cp`/`mv`) and exempts template variants like `.env.example`. |
| **plan-gate** | `PreToolUse` | Blocks in-workspace mutations outside the approved plan's scope. The one gate that **fails closed**. |
| **verify-on-edit** | `PostToolUse` | Flags merge-conflict markers, stray `debugger;`, and missing tests after an edit. Advisory. |
| **error-classifier** | `PostToolUse` | Classifies command failures into actionable remediations (missing module, wrong cwd, …). Never blocks. |
| **proportion-gate** | `Stop` | Over-reach sensor: warns when a turn's diff is disproportionate to the task. |
| **completion-gate** | `Stop` | Enforces run completion via native reconciliation; fails open when off that flow. |
| **quality-gate** | `SubagentStop` | Gates subagent handoffs — native reconciliation, or a handoff-quality heuristic. |

Gates of judgment (proportion / completion / plan) can optionally consult **Jev** and attach an
*Action Card* to their message — advisory input for the human reviewer that never changes the
deterministic decision.

---

## Guided flows

Beyond per-event gating, Gatewright can drive an agent through a whole **spec-driven development
cycle** as one orchestrated flow, with human gates between steps:

```
run (plan)  →  REVIEW  →  gate (sign off?)  →  run (implement)  →  …  →  PR
```

Each step is one of three kinds — a **run** (spawn the agent headless, stream its work live), an
**ask** (the agent emits a `<gate-ask>` block when it needs a human to disambiguate), or a **gate**
(a sign-off you approve or decline). Before any gate or ask, Gatewright shows a **scrollable review
of what the agent just produced** — the plan, its reasoning — so you actually read what you're
approving instead of rubber-stamping it. Decline a gate and the flow stops cleanly.

The live run view is OpenCode-style: a scrollable viewport, tool targets, cleaned markdown, and the
AI's answer rendered in full. You can leave any screen and return to the dashboard at any time.

The desktop runtime records flow inputs (run outputs and your answers) in a per-project journal.
Reopening the project restores a pending review or presents an explicit action to resume an
interrupted step. Review decisions remain bound to the current repository snapshot.

---

## Jev — local-AI advisory

**Jev** is an optional judgment layer for the fuzzy cases a deterministic rule can't settle — the
real proportion of a diff, the quality of a handoff, scope disambiguation. It is:

- **Local-first** — talks to Ollama or LM Studio over HTTP. The default Jev endpoint is local. Remote providers and external MCP servers receive the data needed for their calls.
- **Budget-aware** — a per-feature quota caps how much it's consulted.
- **Advisory only** — every verdict is `approve` / `discard` / `abstain`, never a hard block, and all of it is logged to the journal.
- **Zero-install** — Jev installs nothing. Helper scripts detect an already-running local endpoint and write the config Gatewright reads.
- **Swappable** — Jev sits behind an **Advisor** port. Disable it (`set_module_enabled("jev", false)`) and the gate consults no one; or plug an external advisor through config — the gates resolve whichever advisor is active, no code change.

```sh
python3 scripts/jev/detect.py                       # probe Ollama / LM Studio
python3 scripts/jev/configure.py --auto-detect \
        --enabled true --budget proportion-gate=20   # write jev.config.json
```

You can also configure it at runtime through the MCP tool `configure_jev`. Jev defaults to
**disabled** — an unconfigured Jev is a safe no-op. (Timeout defaults to 30s, enough for a local 7B
model to respond rather than always abstaining.)

---

## The TUI

Run `gate dashboard` to open the interactive terminal home screen — no subcommands to memorize.
From the dashboard you can:

| Action | What it does |
|--------|--------------|
| **Flow** | Run an end-to-end SDD → review → PR cycle with human gates. |
| **Run an agent** | Launch an agent through the gate, with skills injected. |
| **Skills** | Browse the gate's curated skill catalog. |
| **Configure this project** | Wire the gates into the project's hooks. |
| **Settings** | Choose gate-wide vs per-project scope. |
| **Install / provision** | Set up Ollama · LiteLLM · a custom endpoint, with a live step log. |
| **Fix pending items** · **Set up dogfood** | Repair config / configure Gatewright to govern its own development. |
| **History** · **Rollback a change** | Review past runs and undo a change. |

Every screen is also a subcommand for scripting (`gate doctor`, `gate history`, `gate skills`, …),
and the read-only ones print plain text so they're headless-friendly.

---

## Install

> Gatewright is in **alpha**. Installers for Windows, Linux and macOS are built by the tag-based
> release workflow and published as workflow artifacts (Actions → Release → `release-<os>`); they
> are not code-signed yet. There's no npm package.

**Installed app:** nothing else is required — it carries its own runtime. On Windows, the NSIS
installer installs for the current user without administrator rights (`/S` installs silently).
Git, the terminal hosts, Python and Docker are optional: each one unlocks the features that need it
(see [Check and set up the environment](#check-and-set-up-the-environment)).

**From source:** Node ≥ 22.12. Git is recommended (diff review, the proportion gate and
worktree-per-run need it). Jev additionally wants a local LLM endpoint — Ollama or LM Studio — but
installs nothing itself.

```sh
git clone https://github.com/rfsants001/gatewright.git
cd gatewright
npm ci
```

Build and open the desktop on Linux, macOS, or Windows.

```sh
npm run desktop:dev
```

To open a specific project, run `npm run desktop:dev -- "path/to/project"`. If you already built the project, use `npm run desktop` to launch it directly.

To build installable Linux packages with the bundled runtime:

```sh
npm run dist:linux       # AppImage and .deb in release/
npm run dist:linux:all   # also RPM; see the platform notes in docs/DESKTOP.md
```

The app icon uses the current Gatewright mark on Linux, Windows and macOS. On Linux, `npm run desktop:install` installs or updates a menu shortcut tied to this checkout and its Node runtime. Windows and macOS packaging targets run in the tag-based release workflow. See [installation and package limitations](docs/DESKTOP.md#instalar--compilar-da-fonte).

To use the terminal dashboard, run these commands from the checkout.

```sh
npm run build
npm start -- dashboard
```

To expose the `gate` binary on your PATH, run these commands after building.

```sh
npm link         # now `gate` is available globally
gate --version   # gate 0.1.0
gate --help
```

To run the CLI from TypeScript sources, try `npm run dev -- --help`.

### Plugins: everything is pluggable

Gatewright keeps a lean core (gates, MCP, memory, journal). Skills, agents, commands, MCP servers, rules and hooks come from **plugins** you switch on per project. The 31 curated skills ship as the `gatewright-essentials` plugin.

- **Add a plugin** in **Integrações → Plugins** with one field: a GitHub link (pinned to a commit), `owner/repo@plugin` from a Claude Code plugin marketplace (e.g. `heygen-com/hyperframes@hyperframes`), `npm:<package>` (integrity checked, no install scripts) or a local folder. Known tools need no AI: `graphify`, `rea`. You review the source, license, counts and hooks before anything is installed; plugins are pinned in `plugins.lock`.
- **Cards with on/off** per project, and per item in **Detalhes** (search, "Ligar só os selecionados" for picking 10 of 300+ skills). Update shows a diff; removal only deletes what the plugin owns.
- **Hooks never turn on by themselves.** Each plugin hook is approved one by one, after Gatewright shows its commands and conflicts with the gates or other plugins. Approved hooks and plugin MCP servers are written to Claude Code, Codex, Gemini and OpenCode (MCP only) when you reapply the terminal connection, after Gatewright's own entries.
- **Orchestration.** Every task and Flow gets a brief of what is switched on, with precedence, "use this plugin for…" hints and project rules (`.gatewright/rules/plugins.md`). External hosts read it through the MCP prompt `gate.plugins`, the resource `gate://plugins` and the tool `plugins_list`. Costs can be grouped by plugin.

The design is in [docs/plugins/sdd](docs/plugins/sdd/spec.md); a real acceptance run with ECC, HyperFrames and REA is in [aceite-f6.md](docs/plugins/sdd/aceite-f6.md).

### Check and set up the environment

Gatewright works with whatever the machine has. A missing tool only turns off the features that need it.

```sh
gate env                          # what this environment has and what is unavailable
gate env setup --only git,codex   # show the install plan, confirm, then install and verify
```

The desktop shows the same report under **Integrações → Ambiente**. Its **Configurar automaticamente** button shows each command and its official source before anything runs. Steps that need administrator rights ask on the spot: the system dialog (UAC on Windows), the sudo password (sent only to that step) or a command you run in your own terminal. Logins stay with each tool. MCP clients can use `environment_setup` (plan, then `confirm`), and privileged or login steps come back as commands for you to run.

### Windows and WSL

The Windows app works on projects inside WSL distros, like Docker Desktop does:

- **Detection is automatic.** On start it lists the installed distros (`wsl.exe -l -q`, skipping Docker Desktop's internal ones) and shows them under **Projeto → Ambientes WSL**, each with the state of Gatewright inside it. Without WSL, **Integrações → Ambiente** offers to install it (`wsl --install -d Ubuntu`, administrator and a restart).
- **One click per distro.** **Instalar Gatewright** copies the runtime the installer carries (a Linux Node plus the app, packed as one archive) into `~/.gatewright/runtime`. It takes a few seconds, needs no administrator rights and no Node in the distro, and links `~/.local/bin/gate` unless you already have one. After an app update the distro shows as outdated and updates the same way.
- **Open a project** with the distro's **Abrir pasta no …** button, by picking any folder under `\\wsl.localhost\<distro>\…`, or from the recents (labelled `WSL · <distro>`). The project then runs through a bridge inside the distro: Git, the terminal hosts and the hooks are the Linux ones, and the Windows side needs none of them.
- **Configs stay valid across updates.** Hooks and MCP entries written for a WSL project point at `~/.gatewright/runtime/current/gate`.
- **Switching** between a Windows project and a WSL project waits for running work to finish.

Only x64 distros are supported for now.

### Uninstall

```sh
npm unlink -g gatewright     # remove the global `gate` binary (if you linked it)
rm -rf ~/.gatewright         # remove gate-wide config, sessions and runs
```

On Windows, uninstall the app from **Settings → Apps → Gatewright**. Inside each WSL distro where
you installed the runtime, remove it with:

```sh
rm -rf ~/.gatewright/runtime && [ -L ~/.local/bin/gate ] && rm ~/.local/bin/gate
```

Per-project state lives in each repo's `.gatewright/` and `.specs/` — delete those folders to
remove Gatewright from a project. Hooks/MCP it wrote into a host (e.g. `.claude/settings.json`,
`.mcp.json`) can be reverted with `gate rollback` or removed by hand.

### Verify the minimal protected path (no Jev)

Gatewright protects your agent out of the box — **no Jev, no local model, no network required**.
The floor is deterministic: a gate refuses a risky action with a legible reason. For example,
reading a secret file is blocked by `secret-guard`. This path is covered by a smoke test:

```sh
npm test -- src/host/minimal-path.smoke.test.ts
```

It asserts that a `Read` of `.env` is denied with an explained reason, while an ordinary read
(and `.env.example`) passes — the minimum any fresh install must clear before enabling optional
pieces like Jev.

---

## Wire it into your agent

### 1. Hook the gates into lifecycle events

Gatewright reads a hook event as JSON on stdin and replies on stdout. For Claude Code, point each
lifecycle hook at `gate hook` (e.g. in `.claude/settings.json`):

```jsonc
{
  "hooks": {
    "PreToolUse":   [{ "hooks": [{ "type": "command", "command": "gate hook" }] }],
    "PostToolUse":  [{ "hooks": [{ "type": "command", "command": "gate hook" }] }],
    "Stop":         [{ "hooks": [{ "type": "command", "command": "gate hook" }] }],
    "SubagentStop": [{ "hooks": [{ "type": "command", "command": "gate hook" }] }]
  }
}
```

A silent exit means *allow*; a `systemMessage` injects advice; a block decision stops the action.
(The **Configure this project** screen writes this for you.)

### 2. Run the MCP server

Expose gates, Jev configuration, integration proposals, and module controls over stdio.
Skills appear as **MCP prompts** (`gate.<name>`), saved agents as `gate.agent.<id>`,
and usage and configuration as **MCP resources** (`gate://usage`, `gate://config`).

```sh
gate serve
```

Register it with your agent (e.g. `.mcp.json`):

```jsonc
{
  "mcpServers": {
    "gatewright": { "command": "gate", "args": ["serve"] }
  }
}
```

#### Integration tools

| Tool | What it does |
| --- | --- |
| `integrate_tool` | Uses a configured provider to propose a project change. Returns the change, plan, and revision. A subsequent call with that revision applies it. |
| `set_module_enabled` | Enables or disables a project module by ID. The built-in Jev accepts `id: "jev"`. |

For example, call `integrate_tool` with a provider ID saved in the project and the documented endpoint of the MCP you want to connect.

```json
{
  "providerId": "proxy-equipe",
  "spec": {
    "kind": "mcp",
    "endpoint": "https://docs.example.com/mcp",
    "intent": "Connect the catalog documentation MCP as catalog-docs."
  }
}
```

Review the returned `change` and `plan`. After approval, call the same tool with
`{ "confirm": "<returned revision>" }`. The MCP client is responsible for obtaining the person's
approval before making that call. Changes to the target configuration invalidate the revision,
and restarting the MCP server clears pending proposals. Applied changes and failures are recorded
in the project's integrations journal.

An external advisor can be proposed using `spec.kind: "advisor"` and its endpoint. It receives
`{ "feature": "...", "summary": "..." }`, plus `model` when configured, and returns
`{ "verdict": "approve|discard|abstain", "confidence": 0.9, "rationale": "..." }`.
The advisor is advisory. HTTP errors, timeouts, or invalid responses produce an abstention.

#### Manual validation checklist (MCP provider — R1)

> The in-process tests prove the mechanism. Run this checklist once against a real Claude Code
> instance to confirm the full round-trip (NF-004).

- [ ] Add the `gatewright` MCP server entry to `.mcp.json` (or `~/.claude/mcp.json` for global
      access) as shown above, then restart Claude Code.
- [ ] In Claude Code, open the **Prompts** panel (or run `/mcp`) and confirm at least one
      `gate.*` prompt appears in the list (e.g. `gate.gate-code-review`).
- [ ] Select a `gate.*` prompt and invoke it — the skill's markdown body should be injected as
      a user message into the conversation.
- [ ] In Claude Code, open the **Resources** panel and confirm `gate://usage` is listed.
- [ ] Read `gate://usage` — the response should be valid JSON with `totalTokensIn`,
      `byModel`, and `byRun` keys (all zeroes for a fresh project with no runs, populated
      after a run launched through the Gatewright UI).
- [ ] Read `gate://config` — the response should show safe config fields (`defaultEngine`,
      `verbosity`, `jev.enabled`, `jev.model`); endpoint / API key fields must appear as
      `"[REDACTED]"`.
- [ ] Run `gate serve` in a terminal and confirm the four original tools still respond:
      `list_gates`, `check_gate`, `configure_jev`, `get_jev_config`.

### 3. Manage skills

```sh
gate skill list              # list skills in ./skills (or $GATEWRIGHT_SKILLS_DIR)
gate skill new my-skill      # scaffold a SKILL.md + references/ folder
```

### Environment

| Variable | Purpose | Default |
|----------|---------|---------|
| `GATEWRIGHT_SESSIONS_DIR` | Session / run state root | `~/.gatewright/sessions` |
| `GATEWRIGHT_SKILLS_DIR` | Skills catalog root | `./skills` |
| `GATEWRIGHT_JEV_CONFIG` | Jev config file path | `~/.gatewright/jev.config.json` |
| `GATEWRIGHT_HOME` | Gate-wide config, memory and environment-setup operations | `~/.gatewright` |
| `GATEWRIGHT_PROJECTS` | Registry of recent projects (with their environment) | `~/.gatewright/projects.json` |

---

## Architecture

Gatewright is layered: a thin edge of hooks sits on top of a host/transport layer, an agent system,
a governance core, ownership primitives, and an event-sourced backbone that everything depends on.

```mermaid
graph TD
  subgraph EDGE["Hook edge — thin payload→decision handlers"]
    GPRE["PreToolUse<br/>secret-guard · plan-gate"]
    GPOST["PostToolUse<br/>verify-on-edit · error-classifier"]
    GSTOP["Stop<br/>completion-gate · proportion-gate"]
    GSUB["SubagentStop<br/>quality-gate"]
  end

  subgraph HOST["Host & transport"]
    MCP["Local MCP server (stdio)"]
    HC["host-contract<br/>Claude Code / Codex adapters"]
  end

  subgraph AGENT["Agent system"]
    DISP["dispatch + capability<br/>async scheduler"]
    RECON["native reconciliation<br/>start/stop → graph node"]
  end

  subgraph CORE["Governance core"]
    PLAN["plan-gate core<br/>+ approval"]
    GRAPH["execution graph (DAG)<br/>+ ready-queue"]
    REG["validator / step / workflow<br/>registries"]
    GOAL["goal-verifier<br/>+ evidence + finding-ledger"]
    JEV["Jev — local-AI engine<br/>budget-aware · advisory"]
    SKILLS["skills manager<br/>catalog · install · scaffold"]
    FLOW["flow engine<br/>run · review · ask · gate"]
  end

  subgraph OWN["Ownership & lifecycle"]
    FSM["control state machine"]
    LEASE["session lease<br/>fencing · heartbeat · TTL"]
    WT["worktree per run"]
  end

  subgraph BASE["Event-sourced backbone"]
    JOURNAL["append-only journal<br/>hash chain + integrity"]
    ART["portable artifact store<br/>atomic writes + recovery"]
    BIND["run-binding store"]
  end

  EDGE --> HOST --> AGENT --> CORE --> OWN --> BASE
  GPRE --> PLAN
  GSTOP --> RECON
  GSUB --> RECON
  PLAN --> GRAPH
  RECON --> GRAPH
  GSTOP -.consults.-> JEV
  PLAN -.consults.-> JEV
```

### How a gate decides

```mermaid
sequenceDiagram
  participant H as Host (agent)
  participant K as Gate
  participant R as Run-state (journal · lease · binding)
  participant D as Decision
  H->>K: event + payload (tool_input / tool_response)
  K->>R: does this session own an active run?
  alt payload-only or no active run
    K->>D: decide from payload alone<br/>(secret · proportion · verify · error)
  else native run active (bound + live lease)
    K->>R: reconcile graph node<br/>(start/stop invocations)
    R-->>K: node state · plan scope
    K->>D: allow · advise · deny<br/>(plan-gate = fail-closed)
  end
  D-->>H: allow (silent) · systemMessage · block
```

---

## Project layout

```
src/
  cli/        gate — CLI entrypoint (hook · serve · skill · screens)
  ui/         Ink TUI — dashboard, flow, run-composer, run-live, provision, history, settings
  core/
    journal/        append-only hash-chained event log
    artifact-store/ atomic, crash-safe persistence
    run-binding/    session → run index
    control/        control state machine
    lease/          session lease (fencing · heartbeat · TTL)
    gate/           gate contract + engine + registry
    graph/          execution graph (DAG, ready-queue)
    plan/           plan-gate + scope evaluation
    scope/          module dependency graph + boundaries
    agent/          registry · capability · dispatch scheduler
    reconcile/      native invocation store · reconciler
    jev/            local-AI decision engine (advisory)
    validators/     atomic validators + step/workflow registries
    goal/           finding-ledger · evidence · goal-verifier
    skills/         SKILL.md · catalog · scaffold
    flow/           flow engine + SDD flow + <gate-ask> questions + durable flow-journal
    integrations/   pluggable ModuleState registry + IntegrationSpec
    worktree/       run → git worktree
  gates/      the shipped gates
  host/       host-contract + Claude Code / Codex / Gemini / OpenCode adapters
  desktop/    Electron bridge + launch (runtime assets live in top-level desktop/)
  mcp/        MCP server
desktop/      Electron main + preload + React renderer (black and amber theme, segmented cost chart)
skills/       31 curated SKILL.md playbooks
scripts/jev/  local-endpoint detection & configuration (Python)
```

---

## Development

```sh
npm run check         # typecheck, build, and run the test suite
npm run typecheck     # typecheck TypeScript without building
npm run build         # build the CLI and desktop renderer
npm test              # build and run Vitest
npm run test:watch    # build once and keep Vitest open
npm run test:desktop  # build and open Electron with a temporary project
npm run test:desktop:responsive  # compact layouts, local scrolling and dialogs
```

Run `npm run test:desktop` in a graphical session. On headless Linux, the CI runs it under Xvfb.

TypeScript, ESM, Vitest. The main test suite is hermetic — no external services (Jev is tested with a
deterministic stub and a mocked fetch; git-dependent features use a throwaway repo).

Workflow: spec-driven development (SDDs under `docs/desktop-product-evolution/sdd/`; historical `.specs/` stays local) + GitHub Flow —
one feature per branch off `main`, one PR, human review is the merge gate. Gatewright **dogfoods
itself**: it governs its own development through the same gates it ships.

---

## License

Released under the **MIT License**. Curated skills adapted from third-party sources retain their
original attribution (see `skills/NOTICE.md`).

## Desktop acceptance checks

```sh
npm run check
npm run test:desktop
npm run test:desktop:pending
npm run test:desktop:evolution
npm run test:desktop:responsive
```

The desktop smokes require a graphical session (CI uses Xvfb on Linux) and disposable projects. The evolution smoke verifies context delivery to a controlled local provider, immutable history, cost attribution, map/file/diff navigation, owned-resource recovery, keyboard focus, vertical scroll and restart. Its controlled Codex path covers native-trust readiness, workspace changes, MCP, diff review, Flow, cancellation and cache accounting. The responsive smoke checks ten screen states and four editors or dialogs across eleven viewport sizes, including long project names and unbroken content. Graphify 0.9.114 installation, generation and cleanup were also exercised locally. See [the acceptance record](docs/desktop-product-evolution/screens/validation-2026-11-21/README.md) for evidence and environment limits. Authenticated third-party hosts/proxies still need validation in their own environment; startup CI covers Linux, macOS and Windows.
