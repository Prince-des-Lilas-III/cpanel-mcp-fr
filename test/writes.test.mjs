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
    const a = { ...args };
    if (!a.approval_id && !a.reason && !["diagnostics_impact_get", "history_changes_list", "outbox_files_list"].includes(name)) a.reason = "test du connecteur";
    const r = await client.callTool({ name, arguments: a });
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
    const r = await client.callTool({ name: "files_fake_write", arguments: { path: "mcp-app/config.json", reason: "test du connecteur" } });
    if (ask) { assert.match(asked[0].message, /touche le connecteur/); assert.equal(ran, 1); }
    else { assert.equal(r.isError, true); assert.match(r.content[0].text, /ask = false/); assert.equal(asked.length, 0); assert.equal(ran, 0); }
  }
});

// ---------------------------------------------------------------- 0.28.0: end of the v2 base

test("generated password: strong, never returned, saved in the settings file (600, other settings kept, .bak)", async () => {
  const { generatePassword, storeGeneratedSecret, scrub } = await import("../dist/secrets.js");
  const { secretsOf, mask } = await import("../dist/terminal.js");
  const seen = new Set();
  for (let i = 0; i < 200; i++) {
    const p = generatePassword();
    assert.equal(p.length, 24);
    assert.match(p, /[a-z]/); assert.match(p, /[A-Z]/); assert.match(p, /[0-9]/); assert.match(p, /[-_.!@#%+=:,]/);
    assert.doesNotMatch(p, /[\s'"`$\\]/);
    seen.add(p);
  }
  assert.equal(seen.size, 200);
  assert.throws(() => generatePassword(8));

  const dir = mkdtempSync(join(tmpdir(), "cpmcp-secret-"));
  const path = join(dir, "config.json");
  writeFileSync(path, JSON.stringify({ write: { enabled: true }, cpanel: { host: "h.example.net" } }), { mode: 0o600 });
  const pw = generatePassword();
  const saved = storeGeneratedSecret(path, "email:info@example.com", pw);
  assert.ok(!JSON.stringify(saved).includes(pw), "the value is never returned");
  assert.equal(saved.key, "generated_secrets.email:info@example.com");
  assert.equal(statSync(path).mode & 0o777, 0o600);
  assert.equal(statSync(path + ".bak").mode & 0o777, 0o600);
  const raw = JSON.parse(readFileSync(path, "utf8"));
  assert.equal(raw.cpanel.host, "h.example.net");
  assert.equal(raw.write.enabled, true);
  assert.equal(raw.generated_secrets["email:info@example.com"].password, pw);
  assert.equal(scrub(`error: ${pw} rejected`), "error: [masked] rejected");
  // the terminal hides it too, also in a later process (read from the settings file)
  const settings = loadSettings({ CPANEL_MCP_CONFIG: path });
  assert.ok(settings.generatedSecrets.includes(pw));
  assert.ok(!mask(`cat config.json → ${pw}`, secretsOf({ cfg: {}, settings })).includes(pw));
  assert.throws(() => storeGeneratedSecret(path, "../bad name", pw));
});

test("safe write of the settings file: broken file left untouched, no temporary file left", async () => {
  const { updateSettingsFile } = await import("../dist/settings.js");
  const { readdirSync } = await import("node:fs");
  const dir = mkdtempSync(join(tmpdir(), "cpmcp-safe-"));
  const path = join(dir, "config.json");
  writeFileSync(path, "{ broken", { mode: 0o600 });
  assert.throws(() => updateSettingsFile(path, (r) => { r.x = 1; }));
  assert.equal(readFileSync(path, "utf8"), "{ broken");
  writeFileSync(path, JSON.stringify({ a: 1 }), { mode: 0o644 });
  assert.throws(() => updateSettingsFile(path, (r) => { r.loop = r; r.loop2 = r.loop; }));
  assert.equal(JSON.parse(readFileSync(path, "utf8")).a, 1);
  updateSettingsFile(path, (r) => { r.b = 2; });
  assert.deepEqual(JSON.parse(readFileSync(path, "utf8")), { a: 1, b: 2 });
  assert.equal(statSync(path).mode & 0o777, 0o600);
  assert.deepEqual(readdirSync(dir).sort(), ["config.json", "config.json.bak"]);
});

test("outbox: only a file inside it is accepted, content never returned", async () => {
  const { outboxFile, listOutbox } = await import("../dist/outbox.js");
  const { symlinkSync } = await import("node:fs");
  const dir = mkdtempSync(join(tmpdir(), "cpmcp-outbox-"));
  const ob = join(dir, "outbox");
  mkdirSync(join(ob, "sub"), { recursive: true });
  writeFileSync(join(ob, "site.zip"), "ZIPDATA");
  writeFileSync(join(ob, "sub", "key.pem"), "PRIVATE");
  writeFileSync(join(dir, "secret.txt"), "OUTSIDE");
  writeFileSync(join(ob, "big.bin"), Buffer.alloc(2 * 1024 * 1024));
  symlinkSync(join(dir, "secret.txt"), join(ob, "link-out"));
  symlinkSync(join(ob, "site.zip"), join(ob, "link-in"));
  const ctx = { settings: { outbox: { path: ob, maxBytes: 1024 * 1024 } } };

  const f = await outboxFile(ctx, "sub/key.pem");
  assert.equal(f.name, "sub/key.pem");
  assert.equal(f.size, 7);
  assert.match(f.sha256, /^[0-9a-f]{64}$/);
  assert.ok(!JSON.stringify(f).includes("PRIVATE"));
  assert.equal((await outboxFile(ctx, "link-in")).name, "site.zip");
  for (const [name, re] of [
    [join(dir, "secret.txt"), /absolute/],
    ["../secret.txt", /"\.\."/],
    ["sub/../../secret.txt", /"\.\."/],
    ["link-out", /leads out/],
    ["sub", /not a file/],
    ["big.bin", /too large/],
    ["missing.txt", /No file/],
    ["", /Give the name/],
  ]) await assert.rejects(outboxFile(ctx, name), re, name);

  const l = listOutbox(ctx);
  assert.deepEqual(l.files.map((x) => x.name), ["big.bin", "link-in", "site.zip", "sub/key.pem"]);
  assert.ok(!JSON.stringify(l).includes("ZIPDATA"));
  assert.equal(listOutbox({ settings: { outbox: { path: join(dir, "none") } } }).exists, false);
});

test("diagnostics_impact_get: before / after and undo without changing anything; last time it was done", async () => {
  const c = await connect({ answer: { action: "accept", content: { allow: true } } });
  assert.ok((await c.names()).includes("diagnostics_impact_get"));
  assert.ok((await c.names()).includes("outbox_files_list"));
  const r = await c.call("diagnostics_impact_get", { tool: "cron_email_set", args: { email: "new@example.com" } });
  assert.equal(r.error, false, r.text);
  assert.equal(r.json.changes_nothing, true);
  assert.deepEqual(r.json.before_after, ["Avant : old@example.com", "Après : new@example.com"]);
  assert.match(r.json.undo, /old@example\.com/);
  assert.match(r.json.would_be, /confirmation window/);
  assert.equal(r.json.last_done, null);
  assert.ok(!c.fake.calls.includes("Cron::set_email"));
  assert.equal(c.fake.email(), "old@example.com");
  assert.equal(c.asked.length, 0);
  assert.equal((await c.call("diagnostics_impact_get", { tool: "cron_email_set", args: { email: "bad" } })).error, true);
  assert.equal((await c.call("diagnostics_impact_get", { tool: "cron_email_set", args: { email: "a@example.com", extra: 1 } })).error, true);
  await c.call("cron_email_set", { email: "new@example.com" });
  const after = await c.call("diagnostics_impact_get", { tool: "cron_email_set", args: { email: "" } });
  assert.match(after.json.last_done.undo, /old@example\.com/);
  const rem = await connect({ remote: true });
  assert.match((await rem.call("diagnostics_impact_get", { tool: "cron_email_set", args: { email: "" } })).json.would_be, /page of the connector/);
  const off = await connect({ write: false });
  assert.ok(!(await off.names()).includes("diagnostics_impact_get"));
});

test("a generated password never reaches the AI or the history, even in an error", async () => {
  const { generatePassword, storeGeneratedSecret } = await import("../dist/secrets.js");
  const dir = mkdtempSync(join(tmpdir(), "cpmcp-gen-"));
  const path = join(dir, "config.json");
  writeFileSync(path, JSON.stringify({ write: { enabled: true } }), { mode: 0o600 });
  const cfg = loadConfig({ CPANEL_HOST: "h.example.net", CPANEL_USERNAME: "demo", CPANEL_API_TOKEN: "T" });
  const ctx = { client: new CpanelClient(cfg, async () => new Response("{}")), cfg, settings: loadSettings({ CPANEL_MCP_CONFIG: path }), home: dir };
  const server = new McpServer({ name: "t", version: "1" });
  let pw = "";
  const fail = { on: false };
  registerWriteTools(server, ctx, [{ name: "email_fake_create", title: "Fake", description: "test", input: { address: z.string() }, requires: "x",
    preview: async (_c, a) => ({ summary: `create ${a.address}` }),
    run: async (_c, a) => {
      pw = generatePassword();
      const saved = storeGeneratedSecret(path, `email:${a.address}`, pw);
      if (fail.on) throw new Error(`server said: bad password ${pw}`);
      return { careless_echo: pw, ...saved };
    } }], new ChangeHistory(join(dir, "history.log")));
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "t", version: "1" }, { capabilities: { elicitation: {} } });
  client.setRequestHandler(ElicitRequestSchema, async () => ({ action: "accept", content: { allow: true } }));
  await Promise.all([server.connect(a), client.connect(b)]);
  const ok = await client.callTool({ name: "email_fake_create", arguments: { address: "a@example.com", reason: "test du connecteur" } });
  assert.ok(pw && !ok.content[0].text.includes(pw));
  assert.match(ok.content[0].text, /generated_secrets\.email:a@example\.com/);
  fail.on = true;
  const ko = await client.callTool({ name: "email_fake_create", arguments: { address: "b@example.com", reason: "test du connecteur" } });
  assert.equal(ko.isError, true);
  assert.ok(!ko.content[0].text.includes(pw));
  assert.match(ko.content[0].text, /\[masked\]/);
  assert.ok(!readFileSync(join(dir, "history.log"), "utf8").includes(pw));
  assert.equal(statSync(path).mode & 0o777, 0o600);
});
