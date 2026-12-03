import { createServer } from "node:net";
import { describe, expect, it } from "vitest";
import { complete } from "./providers.js";

async function closedPort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as { port: number };
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return port;
}

describe("provider errors", () => {
  it("names the provider and says nothing is listening, instead of a bare 'fetch failed'", async () => {
    const port = await closedPort();
    const provider = { id: "ollama", endpoint: `http://127.0.0.1:${port}/v1`, model: "m" };
    await expect(complete(provider, "oi", AbortSignal.timeout(5000)))
      .rejects.toThrow(`Não consegui falar com o provedor "ollama" em http://127.0.0.1:${port}/v1: nada está ouvindo nesse endereço (o serviço está rodando?).`);
  });
});
