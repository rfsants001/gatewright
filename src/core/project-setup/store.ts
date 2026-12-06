import { lstatSync, mkdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import { FileArtifactStore } from "../artifact-store/artifact-store.js";

export function setupDirectory(cwd: string): string {
  const base = join(cwd, ".gatewright");
  const directory = join(base, "project-setup");
  for (const path of [base, directory]) {
    if (existsSync(path) && !lstatSync(path).isDirectory())
      throw new Error("A configuração precisa de um diretório local sem links simbólicos.");
  }
  return directory;
}

export function setupArtifact(cwd: string, name: string) {
  if (!/^(?:plan|context|history-[a-f0-9-]{36})$/.test(name)) throw new Error("Identificador de artefato inválido.");
  const store = new FileArtifactStore();
  const path = join(setupDirectory(cwd), name + ".json");
  function safePath() {
    if (existsSync(path) && !lstatSync(path).isFile()) throw new Error("Arquivo de configuração inválido.");
    return path;
  }
  return {
    read(): unknown {
      const raw = store.read(safePath());
      return raw === null ? null : JSON.parse(raw);
    },
    write(value: unknown): void {
      mkdirSync(setupDirectory(cwd), { recursive: true });
      store.write(safePath(), JSON.stringify(value, null, 2) + "\n");
    },
  };
}