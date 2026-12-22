// Protection of the connector itself: what belongs to it, and changes that need the user's confirmation.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { ElicitRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { buildServer } from "../dist/server.js";
import { CpanelClient } from "../dist/cpanel.js";
import { loadConfig } from "../dist/config.js";
import { loadSettings } from "../dist/settings.js";
import { connectorConflicts, confirmConnectorChange } from "../dist/connector.js";

const ok = (data) => ({ result: { status: 1, data, errors: null, messages: null, metadata: {}, warnings: null } });
const ROUTES = {
  "DomainInfo/list_domains": () => ok({ main_domain: "example.com", addon_domains: [], sub_domains: ["mcp.example.com"], parked_domains: [] }),
  "DomainInfo/domains_data": () => ok({ main_domain: { domain: "example.com", documentroot: "/home/demo/public_html" }, sub_domains: [{ domain: "mcp.example.com", documentroot: "/home/demo/mcp.example.com" }] }),
  "Variables/get_user_information": () => ok({ user: "demo", home: "/home/demo" }),
  "Features/list_features": () => ok({}),
};
const fakeFetch = async (url) => {
  const key = new URL(url).pathname.replace(/^\/execute\//, "");
  const body = ROUTES[key] ? ROUTES[key]() : { result: { status: 0, errors: [`Unknown function ${key}`] } };
  return new Response(JSON.stringify(body), { status: 200 });
};

async function setup({ answer, protection = {}, remote = true } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "cpmcp-conn-"));
  const path = join(dir, "config.json");
  writeFileSync(path, JSON.stringify({ remote: { public_url: "https://mcp.example.com" }, connector_protection: { paths: ["mcp-app"], token_names: ["mcp-connector"], ...protection } }), { mode: 0o600 });
  const cfg = loadConfig({ CPANEL_HOST: "h.example.net", CPANEL_USERNAME: "demo", CPANEL_API_TOKEN: "T" });
  const settings = loadSettings({ CPANEL_MCP_CONFIG: path });
  const ctx = { client: new CpanelClient(cfg, fakeFetch), cfg, settings, remoteMode: remote, home: "/home/demo" };
  const { server } = await buildServer(ctx);
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "t", version: "1" }, { capabilities: answer ? { elicitation: {} } : {} });
  const asked = [];
  if (answer) client.setRequestHandler(ElicitRequestSchema, async (req) => { asked.push(req.params); return answer; });
  await Promise.all([server.connect(a), client.connect(b)]);
  return { ctx, server, client, asked };
}

test("what belongs to the connector: declared folder, domain from public_url and its document root, token", async () => {
  const { client } = await setup();
  const r = await client.callTool({ name: "connector_protection_get", arguments: {} });
  const j = JSON.parse(r.content[0].text);
  assert.equal(j.active, true);
  const paths = j.folders.map((f) => f.path);
  assert.ok(paths.includes("~/mcp-app"));
  assert.ok(paths.includes("~/mcp.example.com"), "document root of the connector's domain (Passenger .htaccess)");
  assert.deepEqual(j.domains.map((d) => d.domain), ["mcp.example.com"]);
  assert.deepEqual(j.api_tokens, ["mcp-connector"]);
});

test("conflicts: files, parent folders, domains, parent domains, token, cron command", async () => {
  const { ctx } = await setup();
  const c = (t) => connectorConflicts(ctx, t);
  assert.equal((await c({ paths: ["mcp-app/config.json"] })).length, 1);
  assert.equal((await c({ paths: ["/home/demo/mcp.example.com/.htaccess"] })).length, 1);
  assert.equal((await c({ paths: ["/home/demo"], recursive: true })).length, 2, "deleting or moving a parent folder");
  assert.equal((await c({ paths: ["/home/demo/public_html/index.php"] })).length, 0);
  assert.equal((await c({ paths: ["mcp-app-old/x"] })).length, 0, "a folder with a similar name is not the connector's");
  assert.equal((await c({ paths: ["mcp-app/../public_html/a.php"] })).length, 0);
  assert.equal((await c({ domains: ["MCP.example.com."] })).length, 1, "SSL, redirects, PHP… of its domain");
  assert.equal((await c({ domains: ["example.com"] })).length, 1, "DNS zone or deletion of the parent domain");
  assert.equal((await c({ domains: ["shop.example.com"] })).length, 0);
  assert.equal((await c({ tokenNames: ["mcp-connector"] })).length, 1);
  assert.equal((await c({ tokenNames: ["backup"] })).length, 0);
  assert.equal((await c({ text: "rm -rf ~/mcp-app/logs" })).length, 1);
  assert.equal((await c({ text: "php ~/public_html/cron.php" })).length, 0);
});

test("allowed once by the user: the action goes on; the window says it is for this action only", async () => {
  const { ctx, server, asked } = await setup({ answer: { action: "accept", content: { allow: true } } });
  await confirmConnectorChange(server, ctx, "ssl_certificate_delete mcp.example.com", { domains: ["mcp.example.com"] });
  assert.equal(asked.length, 1);
  assert.match(asked[0].message, /connecteur lui-même/);
  assert.match(asked[0].message, /cette action uniquement/);
  assert.equal(asked[0].requestedSchema.properties.allow.default, false);
  assert.deepEqual(Object.keys(asked[0].requestedSchema.properties), ["allow"], "no duration, no 'always'");
  // An action that does not touch the connector asks nothing
  await confirmConnectorChange(server, ctx, "files_write public_html/a.txt", { paths: ["public_html/a.txt"] });
  assert.equal(asked.length, 1);
});

test("refused: by the user, box left unticked, client without confirmation window, or ask = false", async () => {
  const t = { paths: ["mcp-app/config.json"] };
  for (const answer of [{ action: "decline" }, { action: "cancel" }, { action: "accept", content: { allow: false } }]) {
    const { ctx, server } = await setup({ answer });
    await assert.rejects(confirmConnectorChange(server, ctx, "files_write", t), /connector itself.*did not allow/);
  }
  const noUi = await setup({ answer: null });
  await assert.rejects(confirmConnectorChange(noUi.server, noUi.ctx, "files_write", t), /cannot show a confirmation window/);
  const off = await setup({ answer: { action: "accept", content: { allow: true } }, protection: { ask: false } });
  await assert.rejects(confirmConnectorChange(off.server, off.ctx, "files_write", t), /ask = false/);
  assert.equal(off.asked.length, 0, "the user is not even asked");
});

test("connector not on this account: nothing protected, the tool says how to declare it", async () => {
  const { client } = await setup({ remote: false, protection: { paths: [], token_names: [] } });
  const j = JSON.parse((await client.callTool({ name: "connector_protection_get", arguments: {} })).content[0].text);
  assert.equal(j.active, false);
  assert.match(j.note, /connector_protection/);
});
