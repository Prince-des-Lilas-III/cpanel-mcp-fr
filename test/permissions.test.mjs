// Permission requests: only the user, through the client's confirmation window, can unlock hidden tools.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, statSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { ElicitRequestSchema, ToolListChangedNotificationSchema } from "@modelcontextprotocol/sdk/types.js";
import { buildServer } from "../dist/server.js";
import { CpanelClient } from "../dist/cpanel.js";
import { loadConfig } from "../dist/config.js";
import { loadSettings } from "../dist/settings.js";

const ok = (data) => ({ result: { status: 1, data, errors: null, messages: null, metadata: {}, warnings: null } });
const ko = (msg) => ({ result: { status: 0, data: null, errors: [msg], messages: null, metadata: {}, warnings: null } });
const ROUTES = {
  "DomainInfo/list_domains": () => ok({ main_domain: "example.com", addon_domains: [], sub_domains: [], parked_domains: [] }),
  "Variables/get_user_information": () => ok({ user: "demo", home: "/home/demo" }),
  "Features/list_features": () => ok({}),
  "SSL/installed_hosts": () => ok([]),
  "Mysql/list_databases": () => ok([{ database: "demo_wp" }]),
  "Mysql/get_host_notes": () => ok({}),
  "Mysql/get_restrictions": () => ok({ prefix: "demo_" }),
};
const fakeFetch = async (url) => {
  const key = new URL(url).pathname.replace(/^\/execute\//, "");
  return new Response(JSON.stringify(ROUTES[key] ? ROUTES[key]() : ko(`Unknown function ${key}`)), { status: 200 });
};

/** answer: function(request) → elicitation result, or null for a client without confirmation windows */
async function connect({ answer, toolsets = "ssl", settingsPath, remote = false, env = {} } = {}) {
  const cfg = loadConfig({ CPANEL_HOST: "h.example.net", CPANEL_USERNAME: "demo", CPANEL_API_TOKEN: "T", ...(toolsets ? { CPANEL_TOOLSETS: toolsets } : {}), ...env });
  const settings = loadSettings({ CPANEL_MCP_CONFIG: settingsPath ?? join(mkdtempSync(join(tmpdir(), "cpmcp-perm-")), "config.json") });
  const ctx = { client: new CpanelClient(cfg, fakeFetch), cfg, settings, remoteMode: remote };
  const { server } = await buildServer(ctx);
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "t", version: "1" }, { capabilities: answer ? { elicitation: {} } : {} });
  const asked = [];
  let listChanged = 0;
  if (answer) client.setRequestHandler(ElicitRequestSchema, async (req) => { asked.push(req.params); return answer(req.params); });
  client.setNotificationHandler(ToolListChangedNotificationSchema, () => { listChanged++; });
  await Promise.all([server.connect(a), client.connect(b)]);
  const names = async () => (await client.listTools()).tools.map((t) => t.name);
  const call = async (name, args = {}) => {
    const r = await client.callTool({ name, arguments: args });
    return { error: !!r.isError, text: r.content[0].text, json: (() => { try { return JSON.parse(r.content[0].text); } catch { return null; } })() };
  };
  return { call, names, asked, listChanged: () => listChanged, ctx };
}
const accept = (content) => () => ({ action: "accept", content });
const decline = () => ({ action: "decline" });

test("accepted for the session: tools added, client notified, window shows the AI's reason as unverified", async () => {
  const c = await connect({ answer: accept({ duration: "session", permanent: false }) });
  assert.ok(!(await c.names()).includes("mysql_databases_list"));
  const r = (await c.call("permissions_request", { toolsets: ["database"], reason: "Lister les bases pour le diagnostic" })).json;
  assert.deepEqual(r.granted, ["mysql"]);
  assert.equal(r.until, "end of this session");
  assert.ok(r.tools_added.includes("mysql_databases_list"));
  assert.ok((await c.names()).includes("mysql_databases_list"));
  assert.ok(c.listChanged() > 0, "client told that the tool list changed");
  assert.match(c.asked[0].message, /non vérifiée/);
  assert.match(c.asked[0].message, /Lister les bases pour le diagnostic/);
  assert.equal(c.asked[0].requestedSchema.properties.duration.default, "session");
  assert.equal(c.asked[0].requestedSchema.properties.permanent.default, false);
  assert.equal((await c.call("permissions_list")).json.session[0].branches[0], "mysql");
  // Revoking needs no confirmation and removes the tools
  const rv = (await c.call("permissions_revoke", { toolsets: ["mysql"] })).json;
  assert.ok(rv.removed_tools.includes("mysql_databases_list"));
  assert.ok(!(await c.names()).includes("mysql_databases_list"));
  assert.equal(c.asked.length, 1);
});

test("refused: nothing unlocked; after 3 refusals, requests stop for a while", async () => {
  const c = await connect({ answer: decline });
  for (let i = 0; i < 3; i++) {
    const r = await c.call("permissions_request", { toolsets: ["database"], reason: "Besoin des bases" });
    assert.match(r.text, /refused/);
  }
  assert.ok(!(await c.names()).includes("mysql_databases_list"));
  const blocked = await c.call("permissions_request", { toolsets: ["database"], reason: "Encore une fois" });
  assert.equal(blocked.error, true);
  assert.equal(c.asked.length, 3, "the fourth request never reached the user");
});

test("chosen duration: tools removed when it ends", async () => {
  const c = await connect({ answer: accept({ duration: "15", permanent: false }) });
  const r = (await c.call("permissions_request", { toolsets: ["mysql"], reason: "Vérifier une base" })).json;
  assert.match(r.until, /^\d{4}-/);
  const g = c.ctx.grants[0];
  assert.ok(g.until - Date.now() > 14 * 60_000 && g.until - Date.now() <= 15 * 60_000);
  // simulate the end of the duration
  g.until = Date.now() - 1;
  await c.call("permissions_revoke", { toolsets: ["web"] }); // any change triggers the clean-up
  assert.ok(!(await c.names()).includes("mysql_databases_list"));
});

test("'always' ticked by the user: saved in the settings file (mode 600) and kept next time", async () => {
  const dir = mkdtempSync(join(tmpdir(), "cpmcp-perm-"));
  const path = join(dir, "config.json");
  const c = await connect({ answer: accept({ duration: "session", permanent: true }), settingsPath: path });
  const r = (await c.call("permissions_request", { toolsets: ["database"], reason: "Gestion des bases au quotidien" })).json;
  assert.match(r.until, /always/);
  assert.deepEqual(JSON.parse(readFileSync(path, "utf8")).granted.toolsets, ["mysql"]);
  assert.equal(statSync(path).mode & 0o777, 0o600);
  const next = await connect({ answer: accept({}), settingsPath: path });
  assert.ok((await next.names()).includes("mysql_databases_list"), "permanent grant applies at the next start");
  await next.call("permissions_revoke", { toolsets: ["all"] });
  assert.deepEqual(JSON.parse(readFileSync(path, "utf8")).granted.toolsets, []);
});

test("an AI-proposed duration is offered, but 'session' stays the default", async () => {
  const c = await connect({ answer: accept({ duration: "30", permanent: false }) });
  await c.call("permissions_request", { toolsets: ["mysql"], reason: "Une demi-heure suffit", duration_minutes: 30 });
  const opts = c.asked[0].requestedSchema.properties.duration.oneOf.map((o) => o.const);
  assert.ok(opts.includes("30") && opts.includes("session"));
  assert.equal(c.asked[0].requestedSchema.properties.duration.default, "session");
});

test("no confirmation window, remote mode, write requests, or requests turned off: refused", async () => {
  const noUi = await connect({ answer: null });
  const r1 = await noUi.call("permissions_request", { toolsets: ["mysql"], reason: "test test" });
  assert.equal(r1.error, true); assert.match(r1.text, /cannot show confirmation/);
  assert.ok(!(await noUi.names()).includes("mysql_databases_list"));

  const remote = await connect({ answer: accept({}), remote: true });
  assert.ok(!(await remote.names()).includes("permissions_request"), "not offered in remote mode yet");

  const c = await connect({ answer: accept({}) });
  const w = await c.call("permissions_request", { kind: "write", reason: "modifier un fichier" });
  assert.equal(w.error, true); assert.match(w.text, /v2/);
  assert.equal(c.asked.length, 0);

  const dir = mkdtempSync(join(tmpdir(), "cpmcp-perm-"));
  const path = join(dir, "config.json");
  (await import("node:fs")).writeFileSync(path, JSON.stringify({ permission_requests: false }), { mode: 0o600 });
  const off = await connect({ answer: accept({}), settingsPath: path });
  const names = await off.names();
  assert.ok(!names.includes("permissions_request"));
  assert.ok(names.includes("permissions_list") && names.includes("permissions_revoke"));

  const all = await connect({ answer: accept({}), toolsets: "" });
  assert.ok(!(await all.names()).includes("permissions_request"), "no profile = nothing to unlock = tool not offered");
  assert.ok(!existsSync(join(dir, "never")));
});
