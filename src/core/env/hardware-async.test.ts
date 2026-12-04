import { describe, expect, it } from "vitest";
import { detectHardware, detectHardwareAsync } from "./hardware.js";
import type { AsyncCommandProbe } from "./capabilities.js";

describe("detectHardwareAsync", () => {
  it("reads the same GPU as the sync parser, from probes run ahead of time", async () => {
    const run: AsyncCommandProbe = async (bin) => bin === "nvidia-smi" ? { kind: "ok", output: "NVIDIA RTX 4070, 12282" } : { kind: "absent" };
    const hardware = await detectHardwareAsync(run);
    expect(hardware.gpu).toEqual({ name: "NVIDIA RTX 4070", vramGB: 12 });
    expect(hardware.totalRamGB).toBe(detectHardware({ commandProbe: () => null }).totalRamGB);
  });

  it("keeps the event loop free while the probes run", async () => {
    let ticks = 0;
    const timer = setInterval(() => { ticks++; }, 5);
    const run: AsyncCommandProbe = (bin) => new Promise((resolve) => setTimeout(() => resolve(bin === "sh" ? { kind: "ok", output: "00:02.0 VGA compatible controller: Intel UHD 620" } : { kind: "absent" }), 60));
    const hardware = await detectHardwareAsync(run);
    clearInterval(timer);
    expect(hardware.gpu?.name).toBe("Intel UHD 620");
    expect(ticks).toBeGreaterThan(3); // other work ran meanwhile
  });

  it("treats a failing probe as no GPU instead of throwing", async () => {
    const hardware = await detectHardwareAsync(async () => { throw new Error("boom"); });
    expect(hardware.gpu).toBeUndefined();
  });
});
