import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, nativeTheme, shell } from "electron";
import { spawn } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { openTerminal } from "./terminal-launch.mjs";
import { createEnvironments } from "./environments.mjs";
import { decodeWslOutput, distroOf, fromUnc, listDistros, toUnc, wslEnv, wslExecArgs } from "../core/env/wsl.js";
import { bridgeArgs, installScript, runtimeBuildVersion, runtimeStatus, statusScript } from "../core/env/wsl-runtime.js";
import { VERSION } from "../core/version.js";

// In dev (not packaged): launched by `gate desktop` → process.argv = [node, gate, initialProject?]
// In packaged app: resolve node/gate from the app bundle; initialProject comes from a future launcher integration.
const renderer = fileURLToPath(new URL("./renderer/index.html", import.meta.url));
const rendererUrl = pathToFileURL(renderer).href;
const appIcon = fileURLToPath(new URL("./icon.png", import.meta.url));
const methods = new Set([
  "projects", "projects.remove", "open", "snapshot", "models.list", "jev.status", "jev.models", "jev.save", "jev.test", "environment.report", "environment.plan", "environment.apply", "environment.answer", "environment.cancel",
  "environment.verify", "environment.remove", "environment.operations", "terminal.preview", "terminal.apply", "terminal.test", "provider.save",
  "skill.save", "agent.preview", "agent.save", "agent.update", "agent.delete",
  "skills.list", "skills.detail", "integration.test", "integration.operation.get", "integration.operation.inspect", "integration.operation.recover",
  "customize.propose", "customize.build", "customize.apply",
  "projectSetup.inspect", "projectSetup.status", "projectSetup.plan", "projectSetup.apply",
  "projectSetup.resume", "projectSetup.refresh", "projectSetup.recheck", "projectSetup.answer", "projectSetup.cancel",
  "workContext.read", "workContext.source", "workContext.delivery", "workContext.impact", "workContext.retrieve",
  "plugins.list", "plugins.updates", "plugins.detail", "plugins.toggle", "plugins.item.toggle", "plugins.items.set", "plugins.propose", "plugins.apply",
  "plugins.update.propose", "plugins.update.apply", "plugins.remove.propose", "plugins.remove.apply",
  "plugins.rules.get", "plugins.rules.save", "plugins.priority.set", "plugins.hints.set", "run", "cancel", "review", "review.decide",
  "flow.start", "flow.answer", "flow.stop", "flow.resume",
  "usage.get", "projectMap.get", "projectMap.refresh", "projectMap.openFile", "pending.list", "pending.open", "memory.list", "memory.captureSettings", "memory.captureApprove", "memory.upsert", "memory.delete", "memory.resolve", "run.detail", "run.list",
]);

class Bridge {
  #child;
  #pending = new Map();
  #nextId = 0;
  #busy = false;
  #flow = false;
  #closed = false;
  #setup = false;

  #quiet = false;

  constructor(window, command, args, env) {
    this.#child = spawn(command, args, { stdio: ["pipe", "pipe", "inherit"], windowsHide: true, env });
    this.#child.stdin.on("error", () => this.#disconnect(window));
    this.#child.on("error", () => this.#disconnect(window));
    this.#child.on("close", () => this.#disconnect(window));
    const input = createInterface({ input: this.#child.stdout, crlfDelay: Infinity });
    input.on("line", (line) => {
      let message;
      try { message = JSON.parse(line); } catch { return; }
      if ("id" in message) {
        const pending = this.#pending.get(message.id);
        if (!pending) return;
        this.#pending.delete(message.id);
        if (pending.method === "flow.start" && message.error) this.#flow = false;
        // P3-001: treat a restored flow as live work so busy() and close guard protect it.
        if (pending.method === "open" && message.result?.resumableFlow) this.#flow = true;
        pending.resolve(message);
        return;
      }
      if (message.event === "run.state") this.#busy = message.data === "RUNNING";
      if (message.event === "environment.setup") this.#setup = message.data?.type !== "done";
      if (message.event === "flow.done" || message.event === "flow.error") this.#flow = false;
      if (!window.isDestroyed()) window.webContents.send("gate:state", message);
    });
  }

  #disconnect(window) {
    if (this.#closed) return;
    this.#closed = true;
    this.#busy = this.#flow = false;
    for (const { resolve: reply } of this.#pending.values()) reply({ error: "O serviço local foi encerrado. Abra o Gatewright novamente." });
    this.#pending.clear();
    if (!this.#quiet && !window.isDestroyed()) window.webContents.send("gate:state", { event: "bridge.closed" });
  }

  get busy() {
    return this.#busy || this.#flow || this.installing
      || [...this.#pending.values()].some(({ method }) => method === "run" || method === "flow.start");
  }

  get installing() {
    return this.#setup || [...this.#pending.values()].some(({ method }) => method === "customize.apply" || method === "projectMap.refresh" || method === "integration.operation.recover");
  }

  request(method, params) {
    if (this.#closed) return Promise.resolve({ error: "O serviço local está indisponível." });
    if (method === "flow.start") this.#flow = true;
    const id = ++this.#nextId;
    return new Promise((reply) => {
      this.#pending.set(id, { resolve: reply, method });
      this.#child.stdin.write(JSON.stringify({ id, method, params }) + "\n");
    });
  }

  get closed() {
    return this.#closed;
  }

  close() {
    this.#quiet = true;
    this.#child.stdin.end();
  }
}

// Resolve node/gate depending on whether we're running packaged or in dev.
let node, gate, initialProject;
if (app.isPackaged) {
  // Packaged: use the Electron binary as node (via ELECTRON_RUN_AS_NODE) and the bundled gate.js.
  node = process.execPath;
  gate = fileURLToPath(new URL("../cli/gate.js", import.meta.url));
} else {
  // Dev (launched via `gate desktop`): argv = [execPath, gate.js, initialProject?]
  [node, gate, initialProject] = process.argv.slice(2);
  if (!node || !gate) throw new Error("Inicie o aplicativo com gate desktop.");
}

app.setName("Gatewright");
if (process.platform === "linux") app.setDesktopName("io.gatewright.Desktop.desktop");
if (process.platform === "win32") app.setAppUserModelId("io.gatewright.Desktop");
nativeTheme.themeSource = "dark";

let window;
let environments;
let closeDialog = false;

function trustedSender(event) {
  return window && !window.isDestroyed() && event.sender === window.webContents
    && event.senderFrame === window.webContents.mainFrame && event.senderFrame.url === rendererUrl;
}

ipcMain.handle("gate:request", async (event, method, params) => {
  if (!trustedSender(event) || !methods.has(method)) return { error: "Ação indisponível." };
  const reply = await environments.request(method, params);
  if (method === "projectMap.openFile" && params?.reveal === true && reply?.result?.file) shell.showItemInFolder(environments.hostPath(reply.result.file));
  return reply;
});
ipcMain.handle("gate:folder", async (event, options) => {
  if (!trustedSender(event)) return null;
  const title = typeof options?.title === "string" ? options.title : "Abrir pasta de projeto";
  const defaultPath = typeof options?.distro === "string" && /^[\w.-]+$/.test(options.distro) ? toUnc(options.distro, "/home") : undefined;
  const result = await dialog.showOpenDialog(window, { title, properties: ["openDirectory"], ...(defaultPath ? { defaultPath } : {}) });
  return result.canceled ? null : result.filePaths[0] ?? null;
});
// Setup commands the person runs themselves: the text always comes from the bridge,
// looked up by the id of an open question — the renderer can't supply a command.
async function setupCommand(event, askId) {
  if (!trustedSender(event) || typeof askId !== "string") return { error: "Ação indisponível." };
  const reply = await environments.request("environment.command", { askId });
  return reply.error ? { error: reply.error } : { command: reply.result.command };
}
ipcMain.handle("gate:open-terminal", async (event, askId) => {
  const found = await setupCommand(event, askId);
  return found.error ? found : openTerminal(found.command);
});
ipcMain.handle("gate:copy-command", async (event, askId) => {
  const found = await setupCommand(event, askId);
  if (found.error) return found;
  clipboard.writeText(found.command);
  return { copied: true };
});
// ── Environments (local + WSL distros) ───────────────────────────────────────
// Version of the runtime a distro must have; dev builds change it on every rebuild.
const embeddedNode = app.isPackaged ? join(process.resourcesPath, "wsl-runtime", "node") : undefined;
const embeddedArchive = app.isPackaged ? join(process.resourcesPath, "wsl-runtime", "app.tar.gz") : undefined;
let packagedRuntimeVersion;
function runtimeVersion() {
  if (app.isPackaged) {
    // Same "0.1.0" for every build; the archive fingerprint tells them apart (computed once).
    packagedRuntimeVersion ??= runtimeBuildVersion(VERSION, embeddedArchive && existsSync(embeddedArchive) ? readFileSync(embeddedArchive) : undefined);
    return packagedRuntimeVersion;
  }
  try { return `${VERSION}-dev.${Math.floor(statSync(fileURLToPath(new URL("../cli/gate.js", import.meta.url))).mtimeMs)}`; }
  catch { return `${VERSION}-dev`; }
}

function runWsl(distro, script, onLine) {
  return new Promise((done) => {
    const child = spawn("wsl.exe", wslExecArgs(distro, ["sh", "-c", script]), { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    const chunks = [];
    let pending = "";
    const collect = (chunk) => {
      chunks.push(chunk);
      if (!onLine) return;
      pending += chunk.toString("utf8").replace(/\0/g, "");
      const lines = pending.split(/\r?\n/);
      pending = lines.pop() ?? "";
      for (const line of lines) if (line.trim()) onLine(line);
    };
    child.stdout.on("data", collect);
    child.stderr.on("data", collect);
    child.on("error", (error) => done({ ok: false, output: error.message }));
    child.on("close", (code) => done({ ok: code === 0, output: decodeWslOutput(Buffer.concat(chunks)) }));
  });
}

function createEnvironmentManager(target) {
  return createEnvironments({
    platform: process.platform,
    listDistros,
    runWsl,
    wsl: { fromUnc, toUnc, distroOf, envOf: wslEnv },
    runtime: {
      version: runtimeVersion(),
      statusScript,
      status: runtimeStatus,
      installScript: () => installScript({
        appRoot: fileURLToPath(new URL("../../", import.meta.url)),
        ...(embeddedNode && existsSync(embeddedNode) ? { node: embeddedNode } : {}),
        ...(embeddedArchive && existsSync(embeddedArchive) ? { archive: embeddedArchive } : {}),
        version: runtimeVersion(),
      }),
    },
    createBridge: ({ distro }) => distro
      ? new Bridge(target, "wsl.exe", bridgeArgs(distro), process.env)
      : new Bridge(target, node, [gate, "bridge"], app.isPackaged ? { ...process.env, ELECTRON_RUN_AS_NODE: "1" } : process.env),
  });
}

ipcMain.handle("gate:environments", (event) => trustedSender(event) ? environments.list() : null);
ipcMain.handle("gate:install-runtime", async (event, distro) => {
  if (!trustedSender(event) || typeof distro !== "string") return { error: "Ação indisponível." };
  return environments.installRuntime(distro, (line) => {
    if (window && !window.isDestroyed()) window.webContents.send("gate:state", { event: "environment.runtime", data: { distro, line } });
  });
});
ipcMain.handle("gate:initial-project", (event) => trustedSender(event) && initialProject ? resolve(initialProject) : null);

function createWindow() {
  window = new BrowserWindow({
    icon: appIcon,
    title: "Gatewright",
    width: 1240,
    height: 820,
    minWidth: 600,
    minHeight: 480,
    backgroundColor: "#0c0a08",
    show: false,
    webPreferences: {
      preload: fileURLToPath(new URL("./preload.cjs", import.meta.url)),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: false,
    },
  });
  environments = createEnvironmentManager(window);
  window.webContents.session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  window.webContents.session.setPermissionCheckHandler(() => false);
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  window.webContents.on("will-navigate", (event) => event.preventDefault());
  window.webContents.on("will-attach-webview", (event) => event.preventDefault());
  window.on("close", (event) => {
    if (!environments.busy) return;
    event.preventDefault();
    if (closeDialog) return;
    closeDialog = true;
    void dialog.showMessageBox(window, environments.installing ? {
      type: "info", title: "Integração em andamento", message: "Aguarde o fim da aplicação antes de fechar.",
      buttons: ["Voltar à integração"],
    } : {
      type: "info", title: "Execução em andamento", message: "Aguarde ou cancele a execução antes de fechar.",
      buttons: ["Voltar à execução"],
    }).finally(() => { closeDialog = false; });
  });
  window.on("closed", () => { environments.close(); window = undefined; });
  window.once("ready-to-show", () => window.show());
  void window.loadFile(renderer).catch((error) => {
    console.error(error.message);
    app.exit(1);
  });
}

// Let the ESM entrypoint finish evaluating before Electron emits ready.
void app.whenReady().then(() => {
  Menu.setApplicationMenu(null);
  if (process.platform === "darwin") app.dock?.setIcon(appIcon);
  createWindow();
});
app.on("window-all-closed", () => { if (process.platform !== "darwin") app.quit(); });
app.on("activate", () => { if (!window) createWindow(); });
