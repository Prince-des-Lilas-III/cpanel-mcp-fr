// Terminal (v2): classification, masking, approvals on the connector's page, durations, connector protection.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { CpanelClient } from "../dist/cpanel.js";
import { loadConfig } from "../dist/config.js";
import { loadSettings } from "../dist/settings.js";
import { classify, mask, TerminalService, registerTerminalTools } from "../dist/terminal.js";
import { createRemoteApp, RemoteState, hashPassword } from "../dist/remote.js";

const TOKEN = "FAKETOKENFAKETOKENFAKETOKEN12345";
const ok = (data) => ({ result: { status: 1, data, errors: null, messages: null, metadata: {}, warnings: null } });
const fakeFetch = async (url) => {
  const key = new URL(url).pathname.replace(/^\/execute\//, "");
  const body = key === "DomainInfo/list_domains" ? ok({ main_domain: "example.com", sub_domains: ["mcp.example.com"] }) : { result: { status: 0, errors: ["Unknown"] } };
  return new Response(JSON.stringify(body), { status: 200 });
};

function setup({ timeout = 60 } = {}) {
  const home = mkdtempSync(join(tmpdir(), "cpmcp-term-"));
  mkdirSync(join(home, "public_html"));
  writeFileSync(join(home, "public_html/index.php"), "<?php echo 1;");
  const cfgPath = join(home, ".config/cpanel-mcp-fr/config.json");
  mkdirSync(join(home, ".config/cpanel-mcp-fr"), { recursive: true });
  writeFileSync(cfgPath, JSON.stringify({ cpanel: { api_token: TOKEN }, remote: { public_url: "https://mcp.example.com" }, terminal: { enabled: true, timeout_seconds: timeout } }), { mode: 0o600 });
  const cfg = loadConfig({ CPANEL_HOST: "h.example.net", CPANEL_USERNAME: "demo", CPANEL_API_TOKEN: TOKEN });
  const settings = loadSettings({ CPANEL_MCP_CONFIG: cfgPath });
  cfg.fileDenyPatterns.push(join(home, ".config/cpanel-mcp-fr").toLowerCase());
  const ctx = { client: new CpanelClient(cfg, fakeFetch), cfg, settings, remoteMode: true, home };
  const svc = new TerminalService(ctx, "https://mcp.example.com", join(home, ".config/cpanel-mcp-fr"));
  return { home, ctx, svc, cfgPath };
}

async function connect(env) {
  const server = new McpServer({ name: "t", version: "1" });
  registerTerminalTools(server, env.ctx, env.svc, (id) => (id === "local" ? "Test assistant" : id));
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "t", version: "1" });
  await Promise.all([server.connect(a), client.connect(b)]);
  return async (args) => {
    const r = await client.callTool({ name: "terminal_command_run", arguments: args });
    let json = null; try { json = JSON.parse(r.content[0].text); } catch {}
    return { error: !!r.isError, text: r.content[0].text, json };
  };
}

test("classification: read commands without risk, anything else risky, the connector apart", async () => {
  const { ctx, home } = setup();
  const k = async (cmd, cwd = home) => (await classify(ctx, cmd, cwd)).kind;
  for (const c of ["ls -la", "ls .", "git status", "git log -5", "du -sh public_html", "cat public_html/index.php", "php -v", "pwd", "find public_html -name index.php"]) assert.equal(await k(c), "safe", c);
  for (const c of ["rm -rf tmp", "ls; rm x", "ls | sh", "cat .env", "cat public_html/wp-config.php", "cat /etc/passwd", "git push", "git branch new", "find public_html -name x -delete", "npm install", "ls $HOME", "echo hi > f", "php artisan migrate", "curl https://example.org"]) assert.equal(await k(c), "risky", c);
  for (const c of ["cat ~/.config/cpanel-mcp-fr/config.json", "rm -rf ~", "grep -r token .", "du -sh ~", "find . -name x -delete", `cat ${home}/.config/cpanel-mcp-fr/terminal.log`]) assert.equal(await k(c), "connector", c);
  assert.equal(await k("ls", join(home, ".config/cpanel-mcp-fr")), "connector", "running inside the connector's folder");
  assert.equal((await classify(ctx, "ls ~/.config/cpanel-mcp-fr", home)).notes.length, 1, "one reason per folder");
});

test("secrets are masked in the output", () => {
  const m = mask(`token=${TOKEN} other=ABCDEFGHIJKLMNOPQRSTUVWXYZ012345 {"password": "hunter2hunter2"} scrypt$16384$abc`, [TOKEN]);
  assert.ok(!m.includes(TOKEN) && !m.includes("ABCDEFGHIJKLMNOPQRSTUVWXYZ012345") && !m.includes("hunter2") && !m.includes("scrypt$16384"), m);
});

test("risky command: approval page, then run with approval_id; duration lets the next ones run; connector still asks", async () => {
  const env = setup();
  const run = await connect(env);
  const r1 = await run({ command: "echo hello && echo bye > out.txt", reason: "Test d'écriture" });
  assert.equal(r1.json.status, "approval_required");
  assert.equal(r1.json.kind, "risky");
  assert.match(r1.json.approval_url, /^https:\/\/mcp\.example\.com\/approve\/[A-Za-z0-9_-]{20,}$/);
  // not approved yet
  const early = await run({ approval_id: r1.json.approval_id });
  assert.equal(early.error, true); assert.match(early.text, /Not approved yet/);
  env.svc.decide(r1.json.approval_id, true, 15);
  const r2 = await run({ approval_id: r1.json.approval_id });
  assert.equal(r2.json.exit_code, 0);
  assert.equal(r2.json.stdout.trim(), "hello");
  assert.equal(readFileSync(join(env.home, "out.txt"), "utf8").trim(), "bye");
  assert.match(r2.json.approval, /free for 15 min/);
  // used once only
  assert.match((await run({ approval_id: r1.json.approval_id })).text, /already used/);
  // the duration lets another risky command run
  const r3 = await run({ command: "rm out.txt", reason: "Nettoyage du test" });
  assert.equal(r3.json.exit_code, 0); assert.match(r3.json.approval, /free until/);
  // …but not one that touches the connector
  const r4 = await run({ command: "cat ~/.config/cpanel-mcp-fr/config.json", reason: "Lire la config" });
  assert.equal(r4.json.status, "approval_required"); assert.equal(r4.json.kind, "connector");
  // even approved, the token never reaches the AI
  env.svc.decide(r4.json.approval_id, true, 60);
  const r5 = await run({ approval_id: r4.json.approval_id });
  assert.ok(!r5.text.includes(TOKEN), "token masked");
  assert.equal(env.svc.load().grants.length, 1, "a connector approval never grants a duration");
  // revoke: everything asks again
  env.svc.revoke();
  assert.equal((await run({ command: "rm -f nothing", reason: "Après retrait" })).json.status, "approval_required");
});

test("commands without risk: asked the first time only", async () => {
  const env = setup();
  const run = await connect(env);
  const r1 = await run({ command: "ls public_html", reason: "Voir les fichiers" });
  assert.equal(r1.json.kind, "safe");
  env.svc.decide(r1.json.approval_id, true);
  assert.match((await run({ approval_id: r1.json.approval_id })).json.stdout, /index\.php/);
  const r2 = await run({ command: "cat public_html/index.php", reason: "Lire la page" });
  assert.equal(r2.json.exit_code, 0); assert.match(r2.json.approval, /once for all/);
  // a risky one still asks
  assert.equal((await run({ command: "touch x", reason: "Créer un fichier" })).json.status, "approval_required");
});

test("refusal, expiry, other assistant, timeout, minimal environment, log without output", async () => {
  const env = setup({ timeout: 5 });
  const run = await connect(env);
  const r1 = await run({ command: "touch a", reason: "Refus attendu" });
  env.svc.decide(r1.json.approval_id, false);
  assert.match((await run({ approval_id: r1.json.approval_id })).text, /refused/);
  // approval of another assistant cannot be used
  const other = env.svc.createApproval({ clientId: "someone-else", clientName: "Other", command: "touch b", cwd: env.home, reason: "x", kind: "risky", notes: [] });
  env.svc.decide(other.id, true);
  assert.match((await run({ approval_id: other.id })).text, /Unknown approval/);
  // timeout and environment
  const r2 = await run({ command: "echo $CPANEL_API_TOKEN-$HOME; sleep 20", reason: "Délai dépassé" });
  env.svc.decide(r2.json.approval_id, true);
  const r3 = await run({ approval_id: r2.json.approval_id });
  assert.equal(r3.json.timed_out, true);
  assert.equal(r3.json.stdout.trim(), `-${env.home}`, "the connector's environment is not passed on");
  const log = readFileSync(env.svc.logPath, "utf8");
  assert.match(log, /"event":"run"/); assert.ok(!log.includes("hello"));
  assert.equal(statSync(env.svc.logPath).mode & 0o777, 0o600);
  assert.equal(statSync(env.svc.statePath).mode & 0o777, 0o600);
  // outside the account
  assert.match((await run({ command: "ls", cwd: "/etc", reason: "Hors du compte" })).text, /inside the account/);
});

test("approval page: owner password required, wrong password refused, duration chosen", async () => {
  const env = setup();
  const dir = mkdtempSync(join(tmpdir(), "cpmcp-term-remote-"));
  const s = createServer(); await new Promise((r) => s.listen(0, "127.0.0.1", r)); const port = s.address().port; s.close();
  const rs = { publicUrl: `http://localhost:${port}`, passwordHash: hashPassword("motdepasse-long-1"), allowedRedirects: ["claude"], accessTokenSeconds: 3600, refreshTokenSeconds: 86400, allowedIps: [], trustProxy: 0, port, listenHost: "127.0.0.1", statePath: join(dir, "s.json") };
  const { app } = createRemoteApp({ rs, state: new RemoteState(rs.statePath), makeServer: async () => ({}), terminal: env.svc });
  const http = createServer(app); await new Promise((r) => http.listen(port, "127.0.0.1", r));
  const base = `http://localhost:${port}`;
  const ap = env.svc.createApproval({ clientId: "c1", clientName: "Claude", command: "rm -rf <tmp>", cwd: env.home, reason: "Nettoyer", kind: "risky", notes: ["uses shell operators"] });
  const page = await (await fetch(`${base}/approve/${ap.id}`)).text();
  assert.match(page, /rm -rf &lt;tmp&gt;/, "command shown, escaped");
  assert.match(page, /non vérifiée/);
  const post = (body) => fetch(`${base}/approve/${ap.id}`, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(body).toString() });
  assert.equal((await post({ action: "allow", username: "localhost", password: "wrong", grant: "60" })).status, 401);
  assert.equal((await post({ action: "allow", username: "nobody", password: "motdepasse-long-1", grant: "60" })).status, 401, "wrong user name");
  assert.equal(env.svc.getApproval(ap.id).status, "pending");
  assert.equal((await post({ action: "allow", username: "localhost", password: "motdepasse-long-1", grant: "60" })).status, 200);
  assert.equal(env.svc.getApproval(ap.id).status, "approved");
  assert.ok(env.svc.grantUntil("c1") - Date.now() > 59 * 60_000);
  assert.equal((await post({ action: "allow", username: "localhost", password: "motdepasse-long-1" })).status, 404, "a decided request cannot be decided again");
  assert.equal((await fetch(`${base}/approve/not-a-real-id-xxxxxxxxxxxx`)).status, 404);
  await new Promise((r) => http.close(r));
});
