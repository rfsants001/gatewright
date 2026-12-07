import { mkdtempSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { memoryCapture } from "./capture.js";
import { MemoryStore } from "./store.js";

let root: string | undefined;
afterEach(() => {
  vi.unstubAllEnvs();
  if (root) rmSync(root, { recursive: true, force: true });
});

const offer = { title: "Format", body: "Use 4:5.", source: "Campaign briefing", type: "decision" };

it("isolates opt-in, reviews conflicts, and excludes captured records from external reads", () => {
  root = mkdtempSync(join(tmpdir(), "memory-capture-"));
  const first = join(root, "first");
  const second = join(root, "second");
  mkdirSync(first);
  mkdirSync(second);
  vi.stubEnv("GATEWRIGHT_HOME", join(root, "profile"));
  const capture = memoryCapture(first);
  const store = new MemoryStore(first);
  expect(capture.offer(offer).status).toBe("disabled");
  capture.configure("review");
  expect(memoryCapture(second).mode()).toBe("off");
  expect(capture.offer(offer).status).toBe("pending");
  expect(capture.offer({ ...offer, title: " format " }).status).toBe("duplicate");
  expect(store.list()).toEqual([]);

  const [pending] = store.list({ includePending: true });
  const ref = { scope: "project", id: pending!.id, version: pending!.version } as const;
  expect(() => store.resolve([ref])).toThrow();
  const approved = store.approveCapture(ref);
  expect(approved.capture).toEqual({ source: offer.source, state: "reviewed" });
  expect(store.resolve([{ ...ref, version: approved.version }]).text).toContain(offer.body);
  expect(store.list({ excludeCaptured: true })).toEqual([]);
  expect(() => store.resolve([{ ...ref, version: approved.version }], { excludeCaptured: true })).toThrow();

  capture.configure("automatic");
  expect(capture.offer({ ...offer, body: "Use 1:1." }).status).toBe("pending");
  expect(capture.offer({ ...offer, title: "Channel" }).status).toBe("saved");
  expect(store.list().map((record) => record.body)).toEqual([offer.body, offer.body]);
  expect(store.list({ includePending: true })).toHaveLength(3);
});
