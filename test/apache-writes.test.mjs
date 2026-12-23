// Level 1, group 2: Apache handlers and MIME types against a fake cPanel that keeps the lists.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { ElicitRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { buildServer } from "../dist/server.js";
import { detect } from "../dist/detection.js";
import { CpanelClient } from "../dist/cpanel.js";
import { loadConfig } from "../dist/config.js";
import { loadSettings } from "../dist/settings.js";
import { connectionCtx } from "../dist/workspace.js";

function fakeMime() {
  const handlers = [{ extension: ".cgi .pl .plx .ppl .perl", handler: "cgi-script", origin: "system" }, { extension: ".shtml", handler: "server-parsed", origin: "system" }];
  const mimes = [{ type: "application/json", extension: ".json", origin: "system" }, { type: "image/webp", extension: ".webp", origin: "system" }];
  const calls = [];
  const ok = (data) => ({ result: { status: 1, data, errors: null, messages: null, metadata: {}, warnings: null } });
  const ko = (m) => ({ result: { status: 0, errors: [m], data: null } });
  const f = async (url) => {
    const u = new URL(url), q = u.searchParams, key = u.pathname.replace("/execute/", "");
    calls.push(`${key}${q.get("extension") ? " " + q.get("extension") : ""}${q.get("type") && !key.startsWith("Mime/list") ? " " + q.get("type") : ""}`);
    const routes = {
      "DomainInfo/list_domains": () => ok({ main_domain: "example.com", addon_domains: [], sub_domains: [], parked_domains: [] }),
      "Variables/get_user_information": () => ok({ user: "demo", home: "/home/demo" }),
      "Features/list_features": () => ok({}),
      "Mime/list_handlers": () => (q.get("type") ? ok(handlers.filter((h) => h.origin === q.get("type"))) : ok([])),
      "Mime/list_mime": () => (q.get("type") ? ok(mimes.filter((m) => m.origin === q.get("type"))) : ok([])),
      "Mime/add_handler": () => { handlers.push({ extension: q.get("extension"), handler: q.get("handler"), origin: "user" }); return ok(null); },
      "Mime/delete_handler": () => { const i = handlers.findIndex((h) => h.extension === q.get("extension") && h.origin === "user"); if (i < 0) return ko("no handler"); handlers.splice(i, 1); return ok(null); },
      "Mime/add_mime": () => { mimes.push({ type: q.get("type"), extension: q.get("extension"), origin: "user" }); return ok(null); },
      "Mime/delete_mime": () => { const i = mimes.findIndex((m) => m.type === q.get("type") && m.origin === "user"); if (i < 0) return ko("no type"); mimes.splice(i, 1); return ok(null); },
    };
    const h = routes[key];
    return new Response(JSON.stringify(h ? h() : { result: { status: 0, errors: [`Failed to load module “${key.split("/")[0]}”`] } }));
  };
  return { f, handlers, mimes, calls };
}

async function connect({ raw = {}, fake = fakeMime() } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "cpmcp-ap-"));
  const path = join(dir, "config.json");
  writeFileSync(path, JSON.stringify({ write: { enabled: true }, ...raw }), { mode: 0o600 });
  const cfg = loadConfig({ CPANEL_HOST: "h.example.net", CPANEL_USERNAME: "demo", CPANEL_API_TOKEN: "T" });
  const base = { client: new CpanelClient(cfg, fake.f), cfg, settings: loadSettings({ CPANEL_MCP_CONFIG: path }) };
  const { server } = await buildServer(connectionCtx(base, undefined), await detect(base));
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "t", version: "1" }, { capabilities: { elicitation: {} } });
  const asked = [];
  client.setRequestHandler(ElicitRequestSchema, async (req) => { asked.push(req.params.message); return { action: "accept", content: { allow: true } }; });
  await Promise.all([server.connect(a), client.connect(b)]);
  const call = async (name, args) => {
    const r = await client.callTool({ name, arguments: { reason: "test du connecteur", ...args } });
    let json = null; try { json = JSON.parse(r.content[0].text); } catch {}
    return { error: !!r.isError, text: r.content[0].text, json };
  };
  return { call, asked, fake, names: async () => (await client.listTools()).tools.map((t) => t.name) };
}

test("read tools list system and user entries (type is required by cPanel)", async () => {
  const c = await connect();
  const h = (await c.call("apache_handlers_list", {})).json;
  assert.equal(h.total, 2);
  assert.ok(h.handlers.every((x) => x.origin === "system"));
  const m = (await c.call("apache_mime_list", { origin: "all", search: "json" })).json;
  assert.equal(m.types[0].type, "application/json");
});

test("handlers: create, modify, delete with undo; system refused; code-running handlers always asked", async () => {
  const c = await connect({ raw: { write: { enabled: true, approval: "connector_only" } } });
  for (const t of ["apache_handlers_create", "apache_handlers_modify", "apache_handlers_delete", "apache_mime_create", "apache_mime_modify", "apache_mime_delete"]) assert.ok((await c.names()).includes(t), t);
  const cr = await c.call("apache_handlers_create", { extension: "md", handler: "text-markdown" });
  assert.equal(cr.error, false, cr.text);
  assert.equal(c.asked.length, 0, "simple: not asked");
  assert.ok(c.fake.handlers.some((h) => h.extension === ".md" && h.handler === "text-markdown" && h.origin === "user"));
  assert.match(cr.json.undo, /apache_handlers_delete avec extension = ".md"/);
  assert.match((await c.call("apache_handlers_create", { extension: ".md", handler: "x" })).text, /already has a handler/);
  assert.match((await c.call("apache_handlers_create", { extension: ".pl", handler: "x" })).text, /system handler/);
  assert.match((await c.call("apache_handlers_create", { extension: "PERL", handler: "x" })).text, /system handler \(cgi-script\)/, "an extension inside a grouped system entry is found");
  assert.match((await c.call("apache_handlers_delete", { extension: ".cgi" })).text, /system handler/);
  const mo = await c.call("apache_handlers_modify", { extension: ".md", handler: "text-plain" });
  assert.equal(mo.error, false, mo.text);
  assert.match(mo.json.undo, /handler = "text-markdown"/);
  // running files as programs opens access: asked even without asking for simple changes
  await c.call("apache_handlers_create", { extension: ".txt", handler: "application/x-httpd-php" });
  assert.equal(c.asked.length, 1);
  assert.match(c.asked[0], /Gestionnaire Apache pour \.txt/);
  const de = await c.call("apache_handlers_delete", { extension: ".md" });
  assert.equal(de.error, false, de.text);
  assert.match(de.json.undo, /apache_handlers_create avec extension = ".md" et handler = "text-plain"/);
  assert.ok(!c.fake.handlers.some((h) => h.extension === ".md"));
  assert.equal((await c.call("apache_handlers_create", { extension: "../x", handler: "y" })).error, true);
});

test("MIME types: create, modify, delete with undo; taken extension and system type refused; page types always asked", async () => {
  const c = await connect({ raw: { write: { enabled: true, approval: "connector_only" } } });
  const cr = await c.call("apache_mime_create", { type: "text/markdown", extension: "md" });
  assert.equal(cr.error, false, cr.text);
  assert.equal(c.asked.length, 0);
  assert.match((await c.call("apache_mime_create", { type: "text/x-other", extension: ".json" })).text, /already served as application\/json/);
  assert.match((await c.call("apache_mime_create", { type: "application/json", extension: ".jsonx" })).text, /system types cannot be changed/);
  assert.match((await c.call("apache_mime_delete", { type: "image/webp" })).text, /system type/);
  const mo = await c.call("apache_mime_modify", { type: "text/markdown", extension: ".markdown" });
  assert.equal(mo.error, false, mo.text);
  assert.match(mo.json.undo, /extension = ".md"/);
  await c.call("apache_mime_create", { type: "text/html", extension: ".tpl" });
  assert.equal(c.asked.length, 1, "serving files as HTML is asked");
  const de = await c.call("apache_mime_delete", { type: "text/markdown" });
  assert.equal(de.error, false, de.text);
  assert.ok(!c.fake.mimes.some((m) => m.type === "text/markdown"));
});
