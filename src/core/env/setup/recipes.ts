// Install recipes (AUTO-03/04). One recipe = one way to get one capability on one
// platform. Preference: user scope first, then the OS package manager, then the tool's
// official installer, then npm. Every recipe names its official source so the plan can
// show where the download comes from. IDs and URLs are versioned here; a change to a
// recipe changes the plan revision.

import type { CapabilityId } from "../capabilities.js";
import type { Shell } from "./executor.js";

export type Manager = "winget" | "apt" | "dnf" | "brew" | "npm" | "script";
export type SetupTarget = CapabilityId | "node";
export type RecipePlatform = "win32" | "linux" | "darwin";

export interface RecipeStep {
  label: string;
  shell: Shell;
  script: string;
  /** Needs sudo/UAC. */
  admin?: boolean;
}

/** Something only the person can do (login, license). Never automated (AUTO-06). */
export interface ManualAction {
  label: string;
  command: string;
}

export interface Recipe {
  id: string;
  target: SetupTarget;
  platform: RecipePlatform;
  manager: Manager;
  label: string;
  /** Official origin shown in the plan. */
  source: string;
  userScope: boolean;
  steps: RecipeStep[];
  uninstall?: RecipeStep[];
  /** Needs a reboot to finish (runs last, op waits for restart). */
  restart?: boolean;
  /** Prerequisite targets (npm recipes need node). */
  needs?: SetupTarget[];
  after?: ManualAction[];
}

const win = (script: string, admin = false): RecipeStep => ({ label: script, shell: "powershell", script, ...(admin ? { admin } : {}) });
const sh = (script: string, admin = false): RecipeStep => ({ label: script, shell: "sh", script, ...(admin ? { admin } : {}) });
const winget = (id: string, extra = "") =>
  `winget install --id ${id} -e --silent --accept-package-agreements --accept-source-agreements --disable-interactivity${extra}`;
const wingetRemove = (id: string) => `winget uninstall --id ${id} -e --silent --disable-interactivity`;
const apt = (pkgs: string) => `DEBIAN_FRONTEND=noninteractive apt-get install -y ${pkgs}`;
const aptRemove = (pkgs: string) => `DEBIAN_FRONTEND=noninteractive apt-get remove -y ${pkgs}`;
// POSIX npm installs go to ~/.local (already on Gatewright's PATH), so no sudo is needed.
const npmUser = (pkg: string) => `npm install -g --prefix "$HOME/.local" ${pkg}`;
const npmUserRemove = (pkg: string) => `npm uninstall -g --prefix "$HOME/.local" ${pkg}`;

function npmHost(target: SetupTarget, pkg: string, label: string, after: ManualAction[]): Recipe[] {
  return [
    { id: `${target}-npm-win`, target, platform: "win32", manager: "npm", label: `${label} via npm`, source: `https://www.npmjs.com/package/${pkg}`, userScope: true,
      needs: ["node"], steps: [win(`npm install -g ${pkg}`)], uninstall: [win(`npm uninstall -g ${pkg}`)], after },
    ...(["linux", "darwin"] as const).map((platform): Recipe => ({
      id: `${target}-npm-${platform}`, target, platform, manager: "npm", label: `${label} via npm (seu usuário)`, source: `https://www.npmjs.com/package/${pkg}`, userScope: true,
      needs: ["node"], steps: [sh(npmUser(pkg))], uninstall: [sh(npmUserRemove(pkg))], after,
    })),
  ];
}

export const recipes: Recipe[] = [
  // ── Git ──
  { id: "git-winget", target: "git", platform: "win32", manager: "winget", label: "Git for Windows via winget", source: "https://git-scm.com/download/win",
    userScope: false, steps: [win(winget("Git.Git"), true)], uninstall: [win(wingetRemove("Git.Git"), true)] },
  { id: "git-apt", target: "git", platform: "linux", manager: "apt", label: "Git via apt", source: "https://packages.debian.org/git",
    userScope: false, steps: [sh(apt("git"), true)], uninstall: [sh(aptRemove("git"), true)] },
  { id: "git-dnf", target: "git", platform: "linux", manager: "dnf", label: "Git via dnf", source: "https://packages.fedoraproject.org/pkgs/git/git/",
    userScope: false, steps: [sh("dnf install -y git", true)], uninstall: [sh("dnf remove -y git", true)] },
  { id: "git-brew", target: "git", platform: "darwin", manager: "brew", label: "Git via Homebrew", source: "https://formulae.brew.sh/formula/git",
    userScope: true, steps: [sh("brew install git")], uninstall: [sh("brew uninstall git")] },

  // ── Node.js (prerequisite of npm recipes) ──
  { id: "node-winget", target: "node", platform: "win32", manager: "winget", label: "Node.js LTS via winget", source: "https://nodejs.org/",
    userScope: false, steps: [win(winget("OpenJS.NodeJS.LTS"), true)], uninstall: [win(wingetRemove("OpenJS.NodeJS.LTS"), true)] },
  { id: "node-apt", target: "node", platform: "linux", manager: "apt", label: "Node.js e npm via apt", source: "https://packages.debian.org/nodejs",
    userScope: false, steps: [sh(apt("nodejs npm"), true)], uninstall: [sh(aptRemove("nodejs npm"), true)] },
  { id: "node-dnf", target: "node", platform: "linux", manager: "dnf", label: "Node.js e npm via dnf", source: "https://packages.fedoraproject.org/pkgs/nodejs/nodejs/",
    userScope: false, steps: [sh("dnf install -y nodejs npm", true)], uninstall: [sh("dnf remove -y nodejs npm", true)] },
  { id: "node-brew", target: "node", platform: "darwin", manager: "brew", label: "Node.js via Homebrew", source: "https://formulae.brew.sh/formula/node",
    userScope: true, steps: [sh("brew install node")], uninstall: [sh("brew uninstall node")] },

  // ── Hosts ──
  { id: "claude-code-official-win", target: "host.claude-code", platform: "win32", manager: "script", label: "Claude Code (instalador oficial)",
    source: "https://claude.ai/install.ps1", userScope: true, steps: [win("irm https://claude.ai/install.ps1 | iex")],
    after: [{ label: "Faça login no Claude Code", command: "claude" }] },
  ...(["linux", "darwin"] as const).map((platform): Recipe => ({
    id: `claude-code-official-${platform}`, target: "host.claude-code", platform, manager: "script", label: "Claude Code (instalador oficial)",
    source: "https://claude.ai/install.sh", userScope: true, steps: [sh("curl -fsSL https://claude.ai/install.sh | bash")],
    after: [{ label: "Faça login no Claude Code", command: "claude" }],
  })),
  ...npmHost("host.claude-code", "@anthropic-ai/claude-code", "Claude Code", [{ label: "Faça login no Claude Code", command: "claude" }]),
  ...npmHost("host.codex", "@openai/codex", "Codex CLI", [{ label: "Faça login no Codex", command: "codex login" }]),
  ...npmHost("host.gemini", "@google/gemini-cli", "Gemini CLI", [{ label: "Faça login no Gemini CLI", command: "gemini" }]),
  ...npmHost("host.opencode", "opencode-ai", "OpenCode", [{ label: "Conecte um provedor no OpenCode", command: "opencode auth login" }]),

  // ── Python ──
  { id: "python-winget", target: "python", platform: "win32", manager: "winget", label: "Python 3.12 via winget (seu usuário)", source: "https://www.python.org/downloads/windows/",
    userScope: true, steps: [win(winget("Python.Python.3.12", " --scope user"))], uninstall: [win(wingetRemove("Python.Python.3.12"))] },
  { id: "python-apt", target: "python", platform: "linux", manager: "apt", label: "Python 3 via apt", source: "https://packages.debian.org/python3",
    userScope: false, steps: [sh(apt("python3 python3-venv python3-pip"), true)] },
  { id: "python-dnf", target: "python", platform: "linux", manager: "dnf", label: "Python 3 via dnf", source: "https://packages.fedoraproject.org/pkgs/python3.12/python3/",
    userScope: false, steps: [sh("dnf install -y python3 python3-pip", true)] },
  { id: "python-brew", target: "python", platform: "darwin", manager: "brew", label: "Python 3 via Homebrew", source: "https://formulae.brew.sh/formula/python@3.12",
    userScope: true, steps: [sh("brew install python")], uninstall: [sh("brew uninstall python")] },

  // ── Docker ──
  { id: "docker-winget", target: "docker", platform: "win32", manager: "winget", label: "Docker Desktop via winget", source: "https://www.docker.com/products/docker-desktop/",
    userScope: false, restart: true, steps: [win(winget("Docker.DockerDesktop"), true)], uninstall: [win(wingetRemove("Docker.DockerDesktop"), true)],
    after: [{ label: "Abra o Docker Desktop uma vez para concluir a configuração", command: "Start-Process \"$env:ProgramFiles\\Docker\\Docker\\Docker Desktop.exe\"" }] },
  { id: "docker-apt", target: "docker", platform: "linux", manager: "apt", label: "Docker Engine via apt (docker.io)", source: "https://packages.debian.org/docker.io",
    userScope: false, steps: [sh(apt("docker.io"), true), sh(`usermod -aG docker "\${SUDO_USER:-$USER}"`, true)], uninstall: [sh(aptRemove("docker.io"), true)] },
  { id: "docker-dnf", target: "docker", platform: "linux", manager: "dnf", label: "Docker Engine via dnf (moby-engine)", source: "https://packages.fedoraproject.org/pkgs/moby-engine/moby-engine/",
    userScope: false, steps: [sh("dnf install -y moby-engine", true), sh(`systemctl enable --now docker && usermod -aG docker "\${SUDO_USER:-$USER}"`, true)],
    uninstall: [sh("dnf remove -y moby-engine", true)] },
  { id: "docker-brew", target: "docker", platform: "darwin", manager: "brew", label: "Docker Desktop via Homebrew", source: "https://formulae.brew.sh/cask/docker",
    userScope: true, steps: [sh("brew install --cask docker")], uninstall: [sh("brew uninstall --cask docker")],
    after: [{ label: "Abra o Docker Desktop uma vez para concluir a configuração", command: "open -a Docker" }] },

  // ── WSL (Windows only) ──
  { id: "wsl-install", target: "wsl", platform: "win32", manager: "script", label: "WSL com Ubuntu (wsl --install)", source: "https://learn.microsoft.com/windows/wsl/install",
    userScope: false, restart: true, steps: [win("wsl --install -d Ubuntu", true)],
    after: [{ label: "Abra o Ubuntu uma vez para criar seu usuário Linux", command: "wsl -d Ubuntu" }] },

  // ── Ollama ──
  { id: "ollama-winget", target: "ollama", platform: "win32", manager: "winget", label: "Ollama via winget", source: "https://ollama.com/download/windows",
    userScope: true, steps: [win(winget("Ollama.Ollama"))], uninstall: [win(wingetRemove("Ollama.Ollama"))] },
  { id: "ollama-script-linux", target: "ollama", platform: "linux", manager: "script", label: "Ollama (script oficial)", source: "https://ollama.com/install.sh",
    userScope: false, steps: [sh("curl -fsSL https://ollama.com/install.sh | sh", true)] },
  { id: "ollama-brew", target: "ollama", platform: "darwin", manager: "brew", label: "Ollama via Homebrew", source: "https://formulae.brew.sh/formula/ollama",
    userScope: true, steps: [sh("brew install ollama")], uninstall: [sh("brew uninstall ollama")] },
];

/** Ollama tags: name, optional namespace and optional :tag. Anything else never reaches a shell. */
export const ollamaModelPattern = /^[a-z0-9][a-z0-9._-]{0,60}(?:\/[a-z0-9._-]{1,60})?(?::[a-z0-9._-]{1,60})?$/i;

/** The extra step of the JV-04 plan: download the chosen model once Ollama is there. */
export function ollamaPullStep(platform: RecipePlatform, model: string): RecipeStep {
  if (!ollamaModelPattern.test(model)) throw new Error(`Nome de modelo inválido para o Ollama: "${model}".`);
  const script = `ollama pull ${model}`;
  return { label: script, shell: platform === "win32" ? "powershell" : "sh", script };
}

/** Steps an item runs: the recipe's own, plus (ollama only) the model download. */
export function itemSteps(recipe: Recipe, extra: { model?: string | undefined; modelOnly?: boolean | undefined }): RecipeStep[] {
  if (!extra.model || recipe.target !== "ollama") return recipe.steps;
  const pull = ollamaPullStep(recipe.platform, extra.model);
  return extra.modelOnly ? [pull] : [...recipe.steps, pull];
}

export function recipeById(id: string): Recipe | undefined {
  return recipes.find((recipe) => recipe.id === id);
}
