// Local-folder plugin source: referenced in place (not copied); the content hash pins it.

import { statSync } from "node:fs";
import { isAbsolute, resolve } from "node:path";

export function resolveLocal(input: string): { path: string } {
  const raw = input.trim();
  if (!isAbsolute(raw)) throw new Error("Use o caminho absoluto da pasta do plugin.");
  const path = resolve(raw);
  let isDir = false;
  try {
    isDir = statSync(path).isDirectory();
  } catch {
    throw new Error(`Pasta não encontrada: ${path}`);
  }
  if (!isDir) throw new Error(`O caminho não é uma pasta: ${path}`);
  return { path };
}
