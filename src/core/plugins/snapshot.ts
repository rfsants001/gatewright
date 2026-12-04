// Item index of a plugin as last installed/updated, so a local source (edited in place) can
// still be diffed on update. Stored outside the registry: `<GATEWRIGHT_HOME>/plugin-snapshots/<id>.json`.

import { createHash } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { detectContent } from "./content.js";
import { contentHash } from "./lock.js";
import { gatewrightHome } from "./registry.js";
import { itemKey, type PluginItem } from "./types.js";

export interface IndexedItem {
  item: PluginItem;
  hash: string;
}
export type ItemIndex = Map<string, IndexedItem>;

const file = (id: string): string => join(gatewrightHome(), "plugin-snapshots", `${id}.json`);

function pathHash(root: string, rel: string): string {
  const full = join(root, rel);
  if (!existsSync(full)) return "";
  if (lstatSync(full).isDirectory()) return contentHash(full);
  return createHash("sha256").update(readFileSync(full)).digest("hex");
}

export function indexItems(root: string): ItemIndex {
  const out: ItemIndex = new Map();
  for (const item of detectContent(root).items) out.set(itemKey(item), { item, hash: pathHash(root, item.path) });
  return out;
}

export function writeSnapshot(id: string, root: string): void {
  try {
    mkdirSync(join(gatewrightHome(), "plugin-snapshots"), { recursive: true });
    writeFileSync(file(id), JSON.stringify([...indexItems(root).values()]));
  } catch {
    // best effort: without a snapshot a local update just can't show "changed"
  }
}

export function readSnapshot(id: string): ItemIndex | undefined {
  try {
    const list = JSON.parse(readFileSync(file(id), "utf8")) as IndexedItem[];
    return new Map(list.map((e) => [itemKey(e.item), e]));
  } catch {
    return undefined;
  }
}

export function removeSnapshot(id: string): void {
  rmSync(file(id), { force: true });
}
