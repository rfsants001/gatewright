import { afterEach, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createMcpServer } from "./server.js";
import { setPluginEnabled } from "../core/plugins/state.js";
import { ESSENTIALS_ID } from "../core/plugins/builtin.js";

const dirs: string[] = [];
afterEach(() => dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })));

async function connect() {
  const cwd = mkdtempSync(join(tmpdir(), "mcp-plugins-"));
  dirs.push(cwd);
  const server = createMcpServer(undefined, undefined, cwd);
  const client = new Client({ name: "test", version: "0" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(b), client.connect(a)]);
  return { cwd, client, close: async () => { await client.close(); await server.close(); } };
}

describe("MCP plugins", () => {
  it("previews setup action types without returning endpoints or touching the project", async () => {
    const { cwd, client, close } = await connect();
    try {
      const names = (await client.listTools()).tools.map((tool) => tool.name);
      expect(names).toContain("project_setup_preview");
      expect(names).not.toContain("project_setup_apply");
      const reply = await client.callTool({ name: "project_setup_preview", arguments: {
        actions: [{ kind: "mcp", name: "docs", url: "https://example.com/mcp" }],
      } });
      expect(reply.isError).not.toBe(true);
      const content = (reply.content as { text: string }[])[0]!.text;
      expect(JSON.parse(content)).toMatchObject({
        scope: "setup-metadata",
        authorization: "desktop-review-required",
        requested: ["mcp"],
      });
      for (const args of [{ scope: "project-memory" }, { revision: "review-id" }]) {
        const rejected = await client.callTool({ name: "project_setup_preview", arguments: args });
        expect(rejected.isError).toBe(true);
      }
      expect(content).not.toContain("example.com");
      expect(existsSync(join(cwd, ".gatewright", "project-setup"))).toBe(false);
    } finally { await close(); }
  });

  it("serves gate.plugins, gate://plugins and plugins_list from the enabled state", async () => {
    const { cwd, client, close } = await connect();
    try {
      expect((await client.listPrompts()).prompts.map((p) => p.name)).toContain("gate.plugins");
      const prompt = await client.getPrompt({ name: "gate.plugins" });
      const body = (prompt.messages[0]!.content as { text: string }).text;
      expect(body).toContain("Plugin brief");
      expect(body).toContain("Never use, mention as available");

      const res = await client.readResource({ uri: "gate://plugins" });
      const snap = JSON.parse((res.contents[0] as { text: string }).text);
      expect(snap.plugins.map((p: { id: string }) => p.id)).toContain(ESSENTIALS_ID);
      expect(snap.revision).toMatch(/^[0-9a-f]{16}$/);

      const tool = (await client.callTool({ name: "plugins_list", arguments: {} })) as { content: Array<{ text: string }> };
      const listed = JSON.parse(tool.content[0]!.text);
      expect(listed.revision).toBe(snap.revision);
      expect(listed.plugins[0].items.length).toBeGreaterThan(0);
      expect(listed.brief).toBeUndefined();

      setPluginEnabled(cwd, ESSENTIALS_ID, false);
      const after = JSON.parse(((await client.readResource({ uri: "gate://plugins" })).contents[0] as { text: string }).text);
      expect(after.plugins).toEqual([]);
    } finally { await close(); }
  });
});
