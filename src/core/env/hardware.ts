// Hardware probe — total/free RAM, CPU and a best-effort GPU read. Used to rank which
// local models the machine can comfortably run (canirun.ai-style). GPU detection is
// best-effort across vendors; RAM is what matters most for Ollama (CPU inference).

import { cpus, freemem, totalmem } from "node:os";
import type { CommandProbe } from "./probes.js";
import { defaultCommandProbe } from "./probes.js";
import { defaultAsyncProbe, type AsyncCommandProbe } from "./capabilities.js";

export interface Gpu {
  name: string;
  vramGB?: number;
}

export interface Hardware {
  totalRamGB: number;
  freeRamGB: number;
  cpuModel: string;
  cpuCount: number;
  gpu?: Gpu;
}

const gb = (bytes: number): number => Math.round((bytes / 1024 ** 3) * 10) / 10;

function detectGpu(probe: CommandProbe): Gpu | undefined {
  // NVIDIA: exact name + VRAM.
  const nv = probe("nvidia-smi", ["--query-gpu=name,memory.total", "--format=csv,noheader,nounits"]);
  if (nv) {
    const [name, mib] = nv.split("\n")[0]!.split(",").map((s) => s.trim());
    if (name) return mib && Number.isFinite(Number(mib)) ? { name, vramGB: Math.round((Number(mib) / 1024) * 10) / 10 } : { name };
  }
  // macOS: chipset name (+ VRAM when present).
  const mac = probe("system_profiler", ["SPDisplaysDataType"]);
  if (mac) {
    const name = mac.match(/Chipset Model:\s*(.+)/)?.[1]?.trim();
    const vram = mac.match(/VRAM.*?:\s*(\d+)\s*GB/)?.[1];
    if (name) return vram ? { name, vramGB: Number(vram) } : { name };
  }
  // Linux generic: a VGA controller name via lspci (no reliable VRAM).
  const lspci = probe("sh", ["-c", "lspci | grep -i 'vga\\|3d controller'"]);
  const line = lspci?.split("\n")[0]?.split(": ")[1]?.trim();
  if (line) return { name: line };
  return undefined;
}

/** The commands GPU detection may run, so they can be run ahead of time without blocking. */
const GPU_PROBES: [string, string[]][] = [
  ["nvidia-smi", ["--query-gpu=name,memory.total", "--format=csv,noheader,nounits"]],
  ["system_profiler", ["SPDisplaysDataType"]],
  ["sh", ["-c", "lspci | grep -i 'vga\\|3d controller'"]],
];
const probeKey = (bin: string, args: string[]) => JSON.stringify([bin, args]);

let cached: Promise<Hardware> | undefined;

/**
 * detectHardware without blocking the event loop: the GPU probes run as async child
 * processes (in parallel), then the same sync parser reads their results. Memoized —
 * the machine's hardware doesn't change while Gatewright runs. The desktop bridge must
 * use this one: the sync version froze every other request for ~1 s.
 */
export function detectHardwareAsync(run: AsyncCommandProbe = defaultAsyncProbe): Promise<Hardware> {
  if (run === defaultAsyncProbe && cached) return cached;
  const result = (async () => {
    const outputs = new Map(await Promise.all(GPU_PROBES.map(async ([bin, args]): Promise<[string, string | null]> => {
      const outcome = await run(bin, args).catch(() => ({ kind: "absent" as const }));
      return [probeKey(bin, args), outcome.kind === "ok" && outcome.output ? outcome.output : null];
    })));
    return detectHardware({ commandProbe: (bin, args = []) => outputs.get(probeKey(bin, args)) ?? null });
  })();
  if (run === defaultAsyncProbe) cached = result;
  return result;
}

export function detectHardware(opts: { commandProbe?: CommandProbe } = {}): Hardware {
  const probe = opts.commandProbe ?? defaultCommandProbe;
  const cpuList = cpus();
  const gpu = detectGpu(probe);
  return {
    totalRamGB: gb(totalmem()),
    freeRamGB: gb(freemem()),
    cpuModel: cpuList[0]?.model?.trim() ?? "unknown",
    cpuCount: cpuList.length,
    ...(gpu ? { gpu } : {}),
  };
}
