import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import { createDesktopDriver } from "./test-driver.mjs";

const root = await mkdtemp(join(tmpdir(), "project-setup-electron-"));
const project = join(root, "project");
await mkdir(project);
const server = createServer(async (req, res) => {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  if (!chunks.length) { res.writeHead(405).end(); return; }
  const msg = JSON.parse(Buffer.concat(chunks).toString());
  if (!("id" in msg)) { res.writeHead(202).end(); return; }
  res.writeHead(200, {"Content-Type":"application/json"});
  res.end(JSON.stringify({jsonrpc:"2.0", id:msg.id, result: msg.method === "initialize"
    ? {protocolVersion: msg.params.protocolVersion, capabilities:{}, serverInfo:{name:"fixture",version:"1"}}
    : {tools:[]}}));
});
await new Promise((done) => server.listen(0, "127.0.0.1", done));
const driver = createDesktopDriver({ root, project, cli: fileURLToPath(new URL("../dist/cli/gate.js", import.meta.url)), executable: process.env.GATEWRIGHT_TEST_EXECUTABLE });
try {
  let app = await driver.launch();
  async function rpc(method, params = {}) {
    const reply = await app.evaluate(`window.gatewright.request(${JSON.stringify(method)},${JSON.stringify({cwd:project, ...params})})`);
    if (reply.error) throw Error(reply.error);
    return reply.result;
  }
  await app.click("Integrações", ".app-nav button");
  await app.evaluate("Array.from(document.querySelectorAll('summary')).find(e=>e.textContent.includes('Configurar projeto por objetivo')).click()");
  await app.waitFor("document.querySelector('textarea[name=goal]') !== null");
  const inventory = await rpc("projectSetup.inspect");
  assert.equal(inventory.gitProject, false);
  const generated = await rpc("projectSetup.plan", { goal:"Configurar fluxo no projeto", actions:[
    {kind:"plugin",id:"gatewright-essentials"},
    {kind:"mcp",name:"mcp-fixture",url:`http://127.0.0.1:${server.address().port}/mcp`},
  ]});
  assert.equal(generated.plan.steps.length,2);
  await driver.close();
  app = await driver.launch();
  await app.click("Integrações", ".app-nav button");
  await app.evaluate("Array.from(document.querySelectorAll('summary')).find(e=>e.textContent.includes('Configurar projeto por objetivo')).click()");
  await app.waitFor("Array.from(document.querySelectorAll('button')).some(b=>b.textContent==='Aplicar plano aprovado')");
  await app.evaluate("Array.from(document.querySelectorAll('label')).find(e=>e.textContent.includes('Revisei os efeitos acima')).querySelector('input').click()");
  await app.click("Aplicar plano aprovado");
  await app.waitFor("document.querySelector('main').textContent.includes('Conexão respondida pelo MCP.')");
  assert.deepEqual((await rpc("projectSetup.status")).steps.map(step=>step.state), ["verified","verified"]);
  await rpc("workContext.source",{entry:{id:"briefing",version:1,label:"Briefing da campanha"}});
  const memory = await rpc("memory.upsert",{record:{scope:"project",title:"Oferta da campanha",body:"Valor aprovado",type:"decision"}});
  await rpc("workContext.delivery",{entry:{id:"email",version:1,label:"E-mail",source:{id:"briefing",version:1},decision:{scope:"project",id:memory.id,version:memory.version}}});
  await rpc("workContext.source",{entry:{id:"briefing",version:2,label:"Briefing atualizado"}});
  assert.equal((await rpc("workContext.impact",{id:"briefing"})).deliveries.length,1);
  const context = await rpc("workContext.retrieve",{query:"campanha",maxBytes:500});
  assert.equal(context.sources[0].version,1);
  assert.match(context.text,/Valor aprovado/);
  console.log("Electron: pasta sem Git, plano de duas ações persistido após reiniciar, aprovação visual, MCP loopback verificado, decisão com origem e impacto.");
} finally {
 await driver.close();
 server.closeAllConnections();
 await new Promise((done)=>server.close(done));
 await rm(root,{recursive:true,force:true,maxRetries:5});
}
