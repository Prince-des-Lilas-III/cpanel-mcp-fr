// Write tools (v2) — common base: off by default, approval by the user (window or connector page), history.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { ElicitRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { buildServer } from "../dist/server.js";
import { CpanelClient } from "../dist/cpanel.js";
import { loadConfig } from "../dist/config.js";
import { loadSettings } from "../dist/settings.js";
import { TerminalService } from "../dist/terminal.js";
import { ChangeHistory, maskArgs, registerWriteTools } from "../dist/writes.js";

function fakeCpanel() {
  const calls = [];
  let cronEmail = "old@example.com";
  const ok = (data) => ({ result: { status: 1, data, errors: null, messages: null, metadata: {}, warnings: null } });
  const fetchImpl = async (url) => {
    const u = new URL(url);
    if (u.pathname === "/json-api/cpanel") {
      const func = `${u.searchParams.get("cpanel_jsonapi_module")}::${u.searchParams.get("cpanel_jsonapi_func")}`;
      calls.push(func);
      if (func === "Cron::get_email") return new Response(JSON.stringify({ cpanelresult: { data: [{ email: cronEmail }], event: { result: 1 } } }));
      if (func === "Cron::set_email") { cronEmail = u.searchParams.get("email") ?? ""; return new Response(JSON.stringify({ cpanelresult: { data: [{}], event: { result: 1 } } })); }
      return new Response(JSON.stringify({ cpanelresult: { error: "unknown" } }));
    }
    const key = u.pathname.replace(/^\/execute\//, "");
    const map = {
      "DomainInfo/list_domains": ok({ main_domain: "example.com", addon_domains: [], sub_domains: [], parked_domains: [] }),
      "Variables/get_user_information": ok({ user: "demo", home: "/home/demo" }),
      "Features/list_features": ok({}),
    };
    return new Response(JSON.stringify(map[key] ?? { result: { status: 0, errors: [`Unknown function ${key}`] } }));
  };
  return { fetchImpl, calls, email: () => cronEmail };
}

async function connect({ write = true, answer, remote = false, env = {} } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "cpmcp-write-"));
  const path = join(dir, "config.json");
  writeFileSync(path, JSON.stringify({ write: { enabled: write }, remote: { state_file: join(dir, "state.json"), public_url: "https://mcp.example.com" } }), { mode: 0o600 });
  const cfg = loadConfig({ CPANEL_HOST: "h.example.net", CPANEL_USERNAME: "demo", CPANEL_API_TOKEN: "T", CPANEL_TOOLSETS: "cron", ...env });
  const settings = loadSettings({ CPANEL_MCP_CONFIG: path });
  const fake = fakeCpanel();
  const ctx = { client: new CpanelClient(cfg, fake.fetchImpl), cfg, settings, remoteMode: remote, home: dir };
  if (remote) ctx.approvals = new TerminalService(ctx, "https://mcp.example.com", dir);
  const { server } = await buildServer(ctx);
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "t", version: "1" }, { capabilities: answer ? { elicitation: {} } : {} });
  const asked = [];
  if (answer) client.setRequestHandler(ElicitRequestSchema, async (req) => { asked.push(req.params); return answer; });
  await Promise.all([server.connect(a), client.connect(b)]);
  const call = async (name, args = {}) => {
    const r = await client.callTool({ name, arguments: args });
    let json = null; try { json = JSON.parse(r.content[0].text); } catch {}
    return { error: !!r.isError, text: r.content[0].text, json };
  };
  const names = async () => (await client.listTools()).tools.map((t) => t.name);
  return { call, names, fake, asked, dir, ctx, history: () => readFileSync(join(dir, "history.log"), "utf8").trim().split("\n").map((l) => JSON.parse(l)) };
}

test("without write mode, no write tool appears", async () => {
  const c = await connect({ write: false });
  const n = await c.names();
  assert.ok(n.includes("cron_email_get"));
  assert.ok(!n.includes("cron_email_set") && !n.includes("history_changes_list"));
  const viaEnv = await connect({ write: false, env: { CPANEL_MODE: "write" }, answer: { action: "accept", content: { allow: true } } });
  assert.ok((await viaEnv.names()).includes("cron_email_set"), "CPANEL_MODE=write turns it on too");
});

test("approved in the confirmation window: done, history with before/after and how to undo", async () => {
  const c = await connect({ answer: { action: "accept", content: { allow: true } } });
  const r = await c.call("cron_email_set", { email: "new@example.com" });
  assert.equal(r.error, false, r.text);
  assert.equal(c.fake.email(), "new@example.com");
  assert.match(c.asked[0].message, /Avant : old@example\.com/);
  assert.match(c.asked[0].message, /Après : new@example\.com/);
  assert.equal(c.asked[0].requestedSchema.properties.allow.default, false);
  const h = c.history();
  assert.equal(h.at(-1).outcome, "done");
  assert.match(h.at(-1).undo, /old@example\.com/);
  assert.equal(statSync(join(c.dir, "history.log")).mode & 0o777, 0o600);
  const list = await c.call("history_changes_list", {});
  assert.equal(list.json[0].tool, "cron_email_set");
});

test("refused in the window, or client without a window: nothing changed", async () => {
  for (const answer of [{ action: "decline" }, { action: "cancel" }, { action: "accept", content: { allow: false } }]) {
    const c = await connect({ answer });
    const r = await c.call("cron_email_set", { email: "new@example.com" });
    assert.equal(r.error, true);
    assert.equal(c.fake.email(), "old@example.com");
    assert.ok(!c.fake.calls.includes("Cron::set_email"));
    assert.equal(c.history().at(-1).outcome, "refused");
  }
  const noUi = await connect({});
  const r = await noUi.call("cron_email_set", { email: "new@example.com" });
  assert.match(r.text, /cannot show a confirmation window/);
  assert.equal(noUi.fake.email(), "old@example.com");
});

test("remote mode: approval page, then the stored arguments are used, once, by the same assistant", async () => {
  const c = await connect({ remote: true });
  const r1 = await c.call("cron_email_set", { email: "new@example.com" });
  assert.equal(r1.json.status, "approval_required");
  assert.match(r1.json.approval_url, /^https:\/\/mcp\.example\.com\/approve\//);
  assert.equal(c.fake.email(), "old@example.com");
  assert.match((await c.call("cron_email_set", { email: "x@example.com", approval_id: r1.json.approval_id })).text, /Not approved yet/);
  c.ctx.approvals.decide(r1.json.approval_id, true);
  // the AI cannot swap the address after approval
  const r2 = await c.call("cron_email_set", { email: "evil@example.com", approval_id: r1.json.approval_id });
  assert.equal(r2.error, false, r2.text);
  assert.equal(c.fake.email(), "new@example.com");
  assert.match((await c.call("cron_email_set", { email: "new@example.com", approval_id: r1.json.approval_id })).text, /already used/);
  const ap = c.ctx.approvals.getApproval(r1.json.approval_id);
  assert.equal(ap.type, "write"); assert.equal(ap.kind, "write");
  assert.deepEqual(c.history().map((e) => e.outcome), ["asked", "done"]);
});

test("invalid values refused before anything; secrets never in the history", async () => {
  const c = await connect({ answer: { action: "accept", content: { allow: true } } });
  assert.equal((await c.call("cron_email_set", { email: "not an address" })).error, true);
  assert.equal(c.asked.length, 0);
  assert.deepEqual(maskArgs({ name: "a", password: "x", api_token: "y", secret_value: "z" }), { name: "a", password: "[masked]", api_token: "[masked]", secret_value: "[masked]" });
});

test("an action touching the connector says so in the confirmation; refused when ask = false", async () => {
  const dir = mkdtempSync(join(tmpdir(), "cpmcp-write-conn-"));
  mkdirSync(join(dir, "mcp-app"));
  const path = join(dir, "config.json");
  for (const ask of [true, false]) {
    writeFileSync(path, JSON.stringify({ write: { enabled: true }, connector_protection: { paths: ["mcp-app"], ask } }), { mode: 0o600 });
    const cfg = loadConfig({ CPANEL_HOST: "h.example.net", CPANEL_USERNAME: "demo", CPANEL_API_TOKEN: "T" });
    const ctx = { client: new CpanelClient(cfg, async () => new Response("{}")), cfg, settings: loadSettings({ CPANEL_MCP_CONFIG: path }), home: dir };
    const server = new McpServer({ name: "t", version: "1" });
    let ran = 0;
    registerWriteTools(server, ctx, [{ name: "files_fake_write", title: "Fake write", description: "test", input: { path: z.string() }, requires: "x",
      preview: async (_c, a) => ({ summary: `write ${a.path}`, target: { paths: [a.path] } }), run: async () => { ran++; return {}; } }], new ChangeHistory(join(dir, "h.log")));
    const [a, b] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "t", version: "1" }, { capabilities: { elicitation: {} } });
    const asked = [];
    client.setRequestHandler(ElicitRequestSchema, async (req) => { asked.push(req.params); return { action: "accept", content: { allow: true } }; });
    await Promise.all([server.connect(a), client.connect(b)]);
    const r = await client.callTool({ name: "files_fake_write", arguments: { path: "mcp-app/config.json" } });
    if (ask) { assert.match(asked[0].message, /touche le connecteur/); assert.equal(ran, 1); }
    else { assert.equal(r.isError, true); assert.match(r.content[0].text, /ask = false/); assert.equal(asked.length, 0); assert.equal(ran, 0); }
  }
});
