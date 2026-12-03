// Gatewright runtime inside a WSL distro (WSL-04/05/08) — the Docker Desktop model: the
// Windows installer carries a Linux Node binary plus the app files, and the first use of
// a distro copies them to ~/.gatewright/runtime/<version>/ with a `current` symlink and a
// stable launcher. No Node is needed in the distro. Everything here builds commands;
// the desktop main process runs them through wsl.exe.

import { createHash } from "node:crypto";
import { wslExecArgs } from "./wsl.js";

export const RUNTIME_DIR = "$HOME/.gatewright/runtime";
/** Launcher written into every runtime; configs reference it through `current`. */
export const LAUNCHER = `${RUNTIME_DIR}/current/gate`;

/** Files of the app root that the CLI needs at runtime (mirrors package.json "files" + deps). */
export const RUNTIME_FILES = ["dist", "skills", "scripts/jev", "node_modules", "package.json"];

const sq = (value: string) => `'${value.replace(/'/g, `'\\''`)}'`;

export interface RuntimeSource {
  /** Windows path of the app root (resources\app when packaged, the checkout in dev). */
  appRoot: string;
  /** Windows path of the embedded Linux Node binary; absent in dev → use the distro's node. */
  node?: string;
  /**
   * Windows path of app.tar.gz (scripts/pack-wsl-runtime.mjs). Reading one archive over
   * 9P and extracting it in Linux takes seconds; copying the ~12k files one by one from
   * C:\ takes minutes. Without it (dev), the files are copied.
   */
  archive?: string;
  version: string;
}

/** sh script (run inside the distro) that installs the runtime atomically and points `current` at it. */
export function installScript(source: RuntimeSource): string {
  if (!/^[\w.+-]+$/.test(source.version)) throw new Error("Versão de runtime inválida.");
  const copyFiles = RUNTIME_FILES.map((file) => {
    const parent = file.includes("/") ? file.slice(0, file.lastIndexOf("/")) : "";
    return `if [ -e "$SRC/${file}" ]; then mkdir -p "$T.tmp/app/${parent}" && cp -R "$SRC/${file}" "$T.tmp/app/${parent}"; fi`;
  });
  const node = source.node
    ? `cp "$(wslpath -u ${sq(source.node)})" "$T.tmp/node" && chmod 755 "$T.tmp/node"`
    : [
      `N="$(command -v node || true)"`,
      `[ -n "$N" ] || { echo "Node não encontrado na distro e o instalador não trouxe um runtime Linux." >&2; exit 3; }`,
      `"$N" -e 'const [a,b]=process.versions.node.split(".").map(Number);process.exit(a>22||(a===22&&b>=12)?0:1)' || { echo "Node da distro precisa ser 22.12 ou mais novo." >&2; exit 3; }`,
      `ln -s "$N" "$T.tmp/node"`,
    ].join("\n");
  return [
    "set -eu",
    // Never act relative to wherever we were started, and refuse to run if the paths
    // didn't come out exactly as written (an empty $HOME, or an outer shell expanding
    // our variables): the script creates and deletes directories under $R.
    `cd "$HOME"`,
    `R="${RUNTIME_DIR}"`,
    `T="$R/${source.version}"`,
    `case "$R" in /?*/.gatewright/runtime) ;; *) echo "Caminho do runtime inesperado: '$R'. Nada foi alterado." >&2; exit 9;; esac`,
    `[ "$T" = "$R/${source.version}" ] || { echo "Caminho da versão inesperado. Nada foi alterado." >&2; exit 9; }`,
    `rm -rf "$T.tmp" && mkdir -p "$T.tmp/app"`,
    ...(source.archive
      ? [`echo "Extraindo o Gatewright…"`, `tar -xzf "$(wslpath -u ${sq(source.archive)})" -C "$T.tmp/app"`]
      : [`SRC="$(wslpath -u ${sq(source.appRoot)})"`, `echo "Copiando arquivos do Gatewright…"`, ...copyFiles]),
    node,
    `cat > "$T.tmp/gate" <<'GATE'`,
    "#!/bin/sh",
    `D="$HOME/.gatewright/runtime/current"`,
    `exec "$D/node" "$D/app/dist/cli/gate.js" "$@"`,
    "GATE",
    `chmod 755 "$T.tmp/gate"`,
    `printf '%s\\n' ${sq(source.version)} > "$T.tmp/VERSION"`,
    `"$T.tmp/node" "$T.tmp/app/dist/cli/gate.js" --version`,
    `rm -rf "$T" && mv "$T.tmp" "$T"`,
    `ln -sfn "$T" "$R/current.new" && mv -Tf "$R/current.new" "$R/current"`,
    // Expose `gate` on PATH without clobbering a gate the person installed themselves.
    `mkdir -p "$HOME/.local/bin"`,
    `if [ ! -e "$HOME/.local/bin/gate" ] || [ -L "$HOME/.local/bin/gate" ]; then ln -sfn "$R/current/gate" "$HOME/.local/bin/gate"; fi`,
    // Keep only the current version and the previous one.
    `ls -1dt "$R"/*/ 2>/dev/null | grep -v '/current/$' | tail -n +3 | while read -r old; do rm -rf "$old"; done`,
    `echo "Gatewright ${source.version} pronto em $T"`,
  ].join("\n");
}

export const statusScript = `cat "${RUNTIME_DIR}/current/VERSION" 2>/dev/null || true`;

export type RuntimeStatus = { status: "ok" | "missing" | "outdated"; version?: string };

/**
 * Version a distro's runtime must match. The package version alone ("0.1.0") is the same
 * for every preview build, so a distro installed from an older build looked current and
 * kept running old code. The fingerprint of the packed archive tells builds apart.
 */
export function runtimeBuildVersion(base: string, archive?: Uint8Array): string {
  if (!archive) return base;
  return `${base}+${createHash("sha256").update(archive).digest("hex").slice(0, 12)}`;
}

export function runtimeStatus(installed: string, expected: string): RuntimeStatus {
  const version = installed.trim();
  if (!version) return { status: "missing" };
  return { status: version === expected ? "ok" : "outdated", version };
}

/** wsl.exe arguments that start the bridge from the installed runtime, with the stable launcher for configs. */
export function bridgeArgs(distro: string): string[] {
  return wslExecArgs(distro, ["sh", "-c",
    `R="${RUNTIME_DIR}/current"; exec env GATEWRIGHT_LAUNCHER="$R/gate" GATEWRIGHT_RUNTIME_NODE="$R/node" "$R/node" "$R/app/dist/cli/gate.js" bridge`]);
}

