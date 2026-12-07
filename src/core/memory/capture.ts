import { createHash } from "node:crypto";
import { join } from "node:path";
import { z } from "zod";
import { FileArtifactStore } from "../artifact-store/artifact-store.js";
import { acquireInstallationLock } from "../integrations/install-lock.js";
import { MemoryStore, memoryInput } from "./store.js";

export const captureMode = z.enum(["off", "review", "automatic"]);
export const captureInput = memoryInput.pick({ title: true, type: true }).extend({
  body: z.string().trim().min(1).max(2000),
  source: z.string().trim().min(1).max(200),
}).strict();

function normalized(text: string) {
  return text.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
}

export function memoryCapture(cwd: string) {
  const memories = new MemoryStore(cwd);
  const store = new FileArtifactStore();
  const project = process.platform === "win32" ? memories.cwd.toLowerCase() : memories.cwd;
  const file = join(memories.userHome, "memory-capture", createHash("sha256").update(project).digest("hex") + ".json");

  function mode() {
    const raw = store.read(file);
    return raw === null ? "off" : captureMode.parse(JSON.parse(raw));
  }

  function configure(value: unknown) {
    const next = captureMode.parse(value);
    store.write(file, JSON.stringify(next));
    return next;
  }

  function offer(value: unknown) {
    const { source, ...input } = captureInput.parse(value);
    if (mode() === "off") return { status: "disabled" } as const;
    const unlock = acquireInstallationLock(memories.cwd, "memory-capture");
    try {
      const setting = mode();
      if (setting === "off") return { status: "disabled" } as const;
      const title = normalized(input.title);
      const matches = memories.list({ includePending: true }).filter((row) => normalized(row.title) === title);
      if (matches.some((row) => row.type === input.type && normalized(row.body) === normalized(input.body)))
        return { status: "duplicate" } as const;
      const state = setting === "review" || matches.length ? "pending" : "automatic";
      memories.upsert({ ...input, scope: "project", origin: "ai-suggested" }, { source, state });
      return { status: state === "pending" ? "pending" : "saved" } as const;
    } finally { unlock(); }
  }
  return { mode, configure, offer };
}
