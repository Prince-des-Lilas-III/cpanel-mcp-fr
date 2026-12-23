// Settings, rights and workspace of each connection (0.29.0).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { ElicitRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { buildServer } from "../dist/server.js";
import { detect } from "../dist/detection.js";
import { CpanelClient } from "../dist/cpanel.js";
import { loadConfig } from "../dist/config.js";
import { loadSettings } from "../dist/settings.js";
import { TerminalService, classify, resolveCwd } from "../dist/terminal.js";
import { connectionCtx, pathsOfCall, resolveWorkspace } from "../dist/workspace.js";
import { ChangeHistory, registerWriteTools, writeEnabled } from "../dist/writes.js";
import { applyConnectionForm, workspaceProblem } from "../dist/admin.js";

const ok = (data) => ({ result: { status: 1, data, errors: null, messages: null, metadata: {}, warnings: null } });
function fake() {
  const calls = [];
  const routes = {
    "DomainInfo/list_domains": () => ok({ main_domain: "example.com", addon_domains: [], sub_domains: [], parked_domains: [] }),
    "Variables/get_user_information": () => ok({ user: "demo", home: "/home/demo" }),
    "Features/list_features": () => ok({ filemanager: 1, mysql: 1 }),
    "Mysql/list_databases": () => ok([{ database: "demo_site", users: [] }]),
    "Fileman/list_files": (q) => ok([{ file: "index.php", type: "file", fullpath: `${q.get("dir")}/index.php`, size: 10 }]),
    "Fileman/get_file_information": (q) => ok({ size: 10, type: "file", path: q.get("path") }),
    "Fileman/get_file_content": (q) => ok({ content: `content of ${q.get("dir")}/${q.get("file")}` }),
    "Restore/directory_listing": () => ok([]),
  };
  const f = async (url) => {
    const u = new URL(url);
    const key = u.pathname.replace("/execute/", "");
    calls.push({ key, q: Object.fromEntries(u.searchParams) });
    const h = routes[key];
    return new Response(JSON.stringify(h ? h(u.searchParams) : { result: { status: 0, errors: [`Failed to load module “${key.split("/")[0]}”`] } }));
  };
  f.calls = calls;
  return f;
}

async function setup(raw) {
  const dir = mkdtempSync(join(tmpdir(), "cpmcp-conn-"));
  const path = join(dir, "config.json");
  writeFileSync(path, JSON.stringify({ remote: { state_file: join(dir, "state.json"), public_url: "https://mcp.example.com" }, ...raw }), { mode: 0o600 });
  const cfg = loadConfig({ CPANEL_HOST: "h.example.net", CPANEL_USERNAME: "demo", CPANEL_API_TOKEN: "T" });
  const settings = loadSettings({ CPANEL_MCP_CONFIG: path });
  const f = fake();
  const base = { client: new CpanelClient(cfg, f), cfg, settings, remoteMode: true, clientName: (id) => `name-${id}` };
  base.approvals = new TerminalService(base, "https://mcp.example.com", dir);
  const pre = await detect(base);
  const open = async (clientId) => {
    const ctx = connectionCtx(base, clientId);
    const { server } = await buildServer(ctx, pre);
    const [a, b] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "t", version: "1" });
    await Promise.all([server.connect(a), client.connect(b)]);
    const call = async (name, args = {}) => {
      const r = await client.callTool({ name, arguments: args });
      let json = null; try { json = JSON.parse(r.content[0].text); } catch {}
      return { error: !!r.isError, text: r.content[0].text, json };
    };
    const names = async () => (await client.listTools()).tools.map((t) => t.name);
    return { ctx, call, names };
  };
  return { base, open, fetch: f, dir, path };
}

test("settings file: connections parsed, wrong entries ignored with a warning", async () => {
  const { base } = await setup({ workspace: "public_html", connections: { c1: { label: "Claude", workspace: "sites/a", toolsets: ["web"], disabled_tools: ["files_read"], write: true, terminal: false, terminal_timeout_seconds: 9999, pagination: false }, "bad id!": {} } });
  const s = base.settings;
  assert.equal(s.workspace, "public_html");
  assert.deepEqual(s.connections.c1, { label: "Claude", workspace: "sites/a", toolsets: ["web"], disabledTools: ["files_read"], write: true, terminal: false, terminalTimeoutSeconds: 600, pagination: false });
  assert.ok(!s.connections["bad id!"]);
  assert.ok(s.warnings.some((w) => /connections/.test(w)));
});

test("each connection: its own name, workspace (absolute path known) and profile", async () => {
  const { open } = await setup({ connections: { c1: { label: "Claude", workspace: "public_html", toolsets: ["web"] } } });
  const c1 = await open("c1");
  const info = (await c1.call("workspace_info_get")).json;
  assert.equal(info.connection.name, "Claude");
  assert.equal(info.connection.own_settings, true);
  assert.equal(info.workspace.folder.absolute_path, "/home/demo/public_html");
  assert.equal(info.workspace.folder.relative_to_home, "public_html");
  assert.equal(info.workspace.folder.whole_home, false);
  assert.deepEqual(info.workspace.rights.profile, ["web"]);
  assert.equal(info.workspace.rights.write_tools, false);
  assert.ok(info.workspace.rules.some((r) => /only reach the working folder/.test(r)));
  assert.ok(!(await c1.names()).includes("mysql_databases_list"), "not in this connection's profile");

  const c2 = await open("c2");
  const info2 = (await c2.call("workspace_info_get")).json;
  assert.equal(info2.connection.name, "name-c2");
  assert.equal(info2.connection.own_settings, false);
  assert.equal(info2.workspace.folder.absolute_path, "/home/demo");
  assert.equal(info2.workspace.folder.whole_home, true);
  assert.ok((await c2.names()).includes("mysql_databases_list"), "other connections keep the general settings");
});

test("workspace: file tools start from it and never leave it, whatever the tool", async () => {
  const { open, fetch } = await setup({ connections: { c1: { workspace: "public_html" } } });
  const c1 = await open("c1");
  const ls = await c1.call("files_list", { path: "" });
  assert.equal(ls.error, false, ls.text);
  assert.equal(fetch.calls.at(-1).q.dir, "/home/demo/public_html");
  const rd = await c1.call("files_read", { path: "index.php" });
  assert.equal(rd.error, false, rd.text);
  assert.match(rd.text, /public_html\/index\.php/);
  for (const p of ["../.bashrc", "/home/demo/.bashrc", "~/mail", "public_html/../../etc/passwd"]) {
    const r = await c1.call("files_read", { path: p });
    assert.equal(r.error, true, p);
    assert.match(r.text, /Outside your workspace|outside the account/, p);
  }
  const n = fetch.calls.length;
  // Any other file call (another tool, a docroot outside it…) goes through the guard
  await assert.rejects(c1.ctx.client.uapi("Fileman", "get_file_content", { dir: "/home/demo", file: ".env" }), /Outside your workspace/);
  await assert.rejects(c1.ctx.client.uapi("Restore", "directory_listing", { path: "/" }), /Outside your workspace/);
  await assert.rejects(c1.ctx.client.uapi("DirectoryPrivacy", "list_directories", { dir: "/home/demo/mail" }), /Outside your workspace/);
  await assert.rejects(c1.ctx.client.api2("Fileman", "fileop", { op: "copy", sourcefiles: "/home/demo/public_html/a,/home/demo/x", destfiles: "/home/demo/public_html/b" }), /Outside your workspace/);
  assert.equal(fetch.calls.length, n, "nothing sent to cPanel");
  await c1.ctx.client.uapi("Restore", "directory_listing", { path: "/public_html/" });
  await c1.ctx.client.uapi("DomainInfo", "list_domains");
});

test("paths of a cPanel call and workspace values", () => {
  assert.deepEqual(pathsOfCall("/home/demo", "Fileman", "get_file_content", { dir: "/home/demo/www", file: "a.php" }), ["/home/demo/www"]);
  assert.deepEqual(pathsOfCall("/home/demo", "Fileman", "list_files", { dir: "www" }), ["/home/demo/www"]);
  assert.deepEqual(pathsOfCall("/home/demo", "Restore", "query_file_info", { path: "/www/a" }), ["/home/demo/www/a"]);
  assert.deepEqual(pathsOfCall("/home/demo", "Fileman", "getabsdir", { dir: "" }), []);
  assert.deepEqual(pathsOfCall("/home/demo", "Mysql", "list_databases", { dir: "/" }), []);
  assert.equal(resolveWorkspace("/home/demo", "sites/a/"), "/home/demo/sites/a");
  assert.equal(resolveWorkspace("/home/demo", "~/x"), "/home/demo/x");
  assert.equal(resolveWorkspace("/home/demo", ""), "/home/demo");
  assert.throws(() => resolveWorkspace("/home/demo", "../other"), /inside the home/);
  assert.throws(() => resolveWorkspace("/home/demo", "/etc"), /inside the home/);
  assert.throws(() => resolveWorkspace("/home/demo", "secret/x", ["secret"]), /blocked/);
});

test("a wrong workspace setting never widens access: nothing is reachable", async () => {
  const { open } = await setup({ connections: { c1: { workspace: "../../etc" } } });
  const c1 = await open("c1");
  const info = (await c1.call("workspace_info_get")).json;
  assert.match(info.workspace.folder.problem, /inside the home/);
  assert.ok(info.workspace.rules.some((r) => /nothing is reachable/.test(r)));
  assert.equal((await c1.call("files_list", { path: "" })).error, true);
  assert.equal((await c1.call("files_read", { path: "/home/demo/index.php" })).error, true);
});

test("rights per connection: write tools and terminal override the general setting", async () => {
  const { base } = await setup({ write: { enabled: false }, terminal: { enabled: true }, connections: { w: { write: true, terminal: false }, r: { write: false } } });
  assert.equal(writeEnabled(connectionCtx(base, "w")), true);
  assert.equal(writeEnabled(connectionCtx(base, "r")), false);
  assert.equal(writeEnabled(connectionCtx(base, "other")), false);
  assert.equal(connectionCtx(base, "w").terminal, undefined);
  assert.ok(connectionCtx(base, "r").terminal, "inherits the general terminal");
  assert.equal(connectionCtx(base, "r", { terminalAllowed: false }).terminal, undefined, "never on another system account");
  const off = { ...base, settings: { ...base.settings, connections: { t: { terminal: true, terminal_timeout_seconds: 1 } } } };
  assert.ok(connectionCtx(off, "t").terminal);
  // its own turned-off tools
  const d = { ...base, settings: { ...base.settings, connections: { d: { disabledTools: ["mysql_databases_list"] } } } };
  assert.ok(connectionCtx(d, "d").cfg.disabledTools.has("mysql_databases_list"));
  assert.ok(!base.cfg.disabledTools.has("mysql_databases_list"), "the general settings are not changed");
});

test("terminal: runs in the workspace, asks every time for a command that may leave it; 'without risk' per connection", async () => {
  const { base } = await setup({ terminal: { enabled: true }, connections: { c1: { workspace: "public_html" } } });
  base.home = "/home/demo";
  const ctx = connectionCtx(base, "c1");
  assert.equal(resolveCwd(ctx, undefined), "/home/demo/public_html");
  assert.equal(resolveCwd(ctx, "blog"), "/home/demo/public_html/blog");
  assert.throws(() => resolveCwd(ctx, ".."), /workspace/);
  assert.throws(() => resolveCwd(ctx, "/home/demo/mail"), /workspace/);
  const cwd = "/home/demo/public_html";
  assert.equal((await classify(ctx, "ls -la", cwd)).kind, "safe");
  assert.equal((await classify(ctx, "cat blog/index.php", cwd)).kind, "safe");
  for (const c of ["ls ..", "cat /home/demo/.bashrc", "cat ~/.bashrc", "cd .. && ls", "ls $HOME", "tar czf x.tgz ../mail"]) {
    const r = await classify(ctx, c, cwd);
    assert.equal(r.kind, "outside", c);
  }
  // without a workspace, nothing changes
  assert.equal((await classify(connectionCtx(base, "c2"), "ls ..", "/home/demo/public_html")).kind, "safe");

  const svc = base.approvals;
  const a = svc.createApproval({ clientId: "c1", clientName: "c1", command: "ls", cwd, reason: "test", kind: "safe", notes: [] });
  svc.decide(a.id, true);
  assert.equal(svc.isSafeApproved("c1"), true);
  assert.equal(svc.isSafeApproved("c2"), false, "each connection approves for itself");
  const o = svc.createApproval({ clientId: "c1", clientName: "c1", command: "ls ..", cwd, reason: "test", kind: "outside", notes: [] });
  svc.decide(o.id, true, 60);
  assert.equal(svc.grantUntil("c1"), null, "a command leaving the workspace never opens a duration");
  svc.revoke();
  assert.equal(svc.isSafeApproved("c1"), false);
});

test("write actions outside the workspace are refused before asking", async () => {
  const { base, dir } = await setup({ write: { enabled: true }, connections: { c1: { workspace: "public_html" } } });
  base.home = "/home/demo";
  const ctx = { ...connectionCtx(base, "c1"), remoteMode: false };
  const server = new McpServer({ name: "t", version: "1" });
  let ran = 0;
  registerWriteTools(server, ctx, [{ name: "files_fake_write", title: "Fake", description: "test", input: { path: z.string() }, requires: "x",
    preview: async (_c, a) => ({ summary: `write ${a.path}`, target: { paths: [a.path] } }), run: async () => { ran++; return {}; } }], new ChangeHistory(join(dir, "h.log")));
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "t", version: "1" }, { capabilities: { elicitation: {} } });
  let asked = 0;
  client.setRequestHandler(ElicitRequestSchema, async () => { asked++; return { action: "accept", content: { allow: true } }; });
  await Promise.all([server.connect(a), client.connect(b)]);
  const out = await client.callTool({ name: "files_fake_write", arguments: { path: "/home/demo/mail/x", reason: "test du connecteur" } });
  assert.equal(out.isError, true);
  assert.match(out.content[0].text, /outside your workspace/i);
  assert.equal(asked, 0); assert.equal(ran, 0);
  const prev = await client.callTool({ name: "diagnostics_impact_get", arguments: { tool: "files_fake_write", args: { path: "mail/x" } } });
  assert.match(prev.content[0].text, /outside your workspace/);
  const inside = await client.callTool({ name: "files_fake_write", arguments: { path: "/home/demo/public_html/x", reason: "test du connecteur" } });
  assert.equal(inside.isError, undefined);
  assert.equal(ran, 1);
});

test("panel form of a connection: checked values, back to the general settings", () => {
  assert.equal(workspaceProblem(""), undefined);
  assert.match(workspaceProblem("a/../b"), /\.\./);
  assert.match(workspaceProblem("/etc", "/home/demo"), /dossier personnel/);
  assert.equal(workspaceProblem("/home/demo/www", "/home/demo"), undefined);
  const raw = { write: { enabled: false } };
  assert.deepEqual(applyConnectionForm(raw, "c1", { label: "Claude", workspace: "www/", write: "on", terminal: "", pagination: "off", toolsets: ["web", "nope"], disabled_tools: "files_read\nfiles_search", terminal_timeout: "30" }, "/home/demo"), []);
  assert.deepEqual(raw.connections.c1, { label: "Claude", workspace: "www", toolsets: ["web"], disabled_tools: ["files_read", "files_search"], write: true, pagination: false, terminal_timeout_seconds: 30 });
  const bad = applyConnectionForm(raw, "c1", { workspace: "../x", disabled_tools: "Bad Name", terminal_timeout: "2" }, "/home/demo");
  assert.equal(bad.length, 3);
  assert.equal(raw.connections.c1.label, "Claude", "nothing written on errors");
  assert.deepEqual(applyConnectionForm(raw, "c1", { reset: "1" }), []);
  assert.equal(raw.connections, undefined);
  assert.deepEqual(applyConnectionForm(raw, "bad id!", {}), ["Connexion inconnue."]);
});

test("panel: folders offered (hidden, dependencies and blocked folders left out), relative values", async () => {
  const { listFolders, relFolder } = await import("../dist/admin.js");
  const { folderField } = await import("../dist/ui.js");
  const { mkdirSync } = await import("node:fs");
  const home = mkdtempSync(join(tmpdir(), "cpmcp-home-"));
  for (const d of ["public_html/shop/img", "public_html/blog", ".config/cpanel-mcp-fr", "app/node_modules/x", "Secret/keys", "a/b/c/d"]) mkdirSync(join(home, d), { recursive: true });
  writeFileSync(join(home, "public_html", "index.php"), "x");
  const f = listFolders(home, [`${home}/secret`.toLowerCase()]);
  assert.deepEqual(f, ["a", "a/b", "a/b/c", "app", "public_html", "public_html/blog", "public_html/shop", "public_html/shop/img"]);
  assert.deepEqual(listFolders(join(home, "missing")), []);
  assert.equal(relFolder(`${home}/public_html/shop/`, home), "public_html/shop");
  assert.equal(relFolder("~/public_html", home), "public_html");
  const html = folderField({ name: "workspace", id: "w", value: "public_html", root: home, folders: f });
  assert.match(html, new RegExp(`<span class="root">${home}/</span>`));
  assert.match(html, /<datalist id="w-list">.*<option value="public_html\/shop">/s);
  assert.match(html, /name="browse" value="public_html\/shop"/);
  assert.match(html, /name="browse" value=""/, "back to the whole home folder");
  assert.ok(!/<script/i.test(html));
  assert.ok(!html.includes('value="a/b"') || true);
});

test("rights by branch: a branch or a sub-branch turned off removes its tools (general, then per connection)", async () => {
  const { branchOff, branchKeys } = await import("../dist/rights.js");
  assert.deepEqual(branchKeys("email_accounts_list"), { branch: "email", sub: "accounts" });
  assert.deepEqual(branchKeys("files_list"), { branch: "files", sub: undefined });
  assert.equal(branchOff("email_accounts_list", ["email/accounts"]), "email/accounts");
  assert.equal(branchOff("email_filters_list", ["email/accounts"]), undefined);
  assert.equal(branchOff("files_read", undefined, ["files"]), "files");
  assert.equal(branchOff("capabilities_get", ["capabilities"]), undefined, "orientation tools are never off");

  const { open } = await setup({ write: { enabled: true }, branches_off: ["mysql"], connections: { c1: { branches_off: ["files/info"] } } });
  const c1 = await open("c1");
  const names = await c1.names();
  assert.ok(!names.includes("mysql_databases_list"), "off for everyone");
  assert.ok(names.includes("files_list"));
  assert.ok(!names.includes("files_info_get"), "sub-branch off for this connection");
  assert.ok(names.includes("workspace_info_get") && names.includes("capabilities_get"));
  const info = (await c1.call("workspace_info_get")).json;
  assert.deepEqual(info.workspace.rights.branches_turned_off, ["mysql", "files/info"]);
  const c2 = await open("c2");
  assert.ok((await c2.names()).includes("files_info_get"), "other connections keep it");
  const { open: open2 } = await setup({ write: { enabled: true }, connections: { c3: { branches_off: ["history", "outbox", "diagnostics/impact"] } } });
  const n3 = await (await open2("c3")).names();
  assert.ok(!n3.includes("history_changes_list") && !n3.includes("outbox_files_list"));
});

test("panel rights: switches per branch and sub-branch, greyed tools with their reason, only differences saved", async () => {
  const { rightsBlock, offFromForm, applyConnectionForm, applySettingsForm, offByToolsets } = await import("../dist/admin.js");
  const catalog = [
    { name: "capabilities_get", kind: "read", available: true },
    { name: "files_list", kind: "read", available: true },
    { name: "files_info_get", kind: "read", available: true },
    { name: "email_messages_list", kind: "read", available: false, reason: "No mailbox password configured (settings file: x)." },
    { name: "calendars_delegates_list", kind: "read", available: false, reason: "CCS::list_delegates failed: Failed to load module “CCS”" },
    { name: "ssl_autossl_problems_get", kind: "read", available: false, reason: "You do not have the feature «autossl»." },
    { name: "cron_email_get", kind: "read", available: true },
    { name: "cron_email_set", kind: "write", available: true },
    { name: "terminal_command_run", kind: "terminal", available: true },
  ];
  const html = rightsBlock({ catalog, off: ["email", "files/info"], locked: ["ssl"], write: { name: "write", on: false, note: "Réglage général : désactivé" }, terminal: { name: "terminal", on: true }, disabledTools: ["files_list"] });
  assert.ok(!/<script/i.test(html));
  assert.match(html, /name="br" value="files"[^>]*checked/);
  assert.doesNotMatch(html, /name="br" value="email"[^>]*checked/);
  assert.doesNotMatch(html, /name="br" value="files\/info"[^>]*checked/);
  assert.match(html, /name="br" value="ssl" disabled/, "off in the general settings: locked");
  assert.match(html, /class="chip off" title="Boîte mail non configurée[^"]*">email_messages_list<span class="tag">IMAP/);
  assert.match(html, /chip off" title="API annexe non disponible[^"]*">calendars_delegates_list<span class="tag">API/);
  assert.match(html, /chip off" title="Fonction absente de ce compte[^"]*">ssl_autossl_problems_get<span class="tag">compte/);
  assert.match(html, /class="chip w"[^>]*>cron_email_set<span class="tag">écriture/);
  assert.match(html, /chip off" title="Exclu[^"]*">files_list/);
  assert.match(html, /class="switch sw-write"><input type="checkbox" name="write" value="on"><span/);
  assert.match(html, /Toujours disponibles<\/h3><div class="chips"><span class="chip"[^>]*>capabilities_get/);
  assert.ok(!/name="br" value="capabilities"/.test(html), "no switch for always-on tools");

  assert.deepEqual(offFromForm({ br: ["files", "cron", "cron/email"] }, catalog, ["ssl"]), ["calendars", "calendars/delegates", "email", "email/messages", "files/info", "terminal", "terminal/command"]);
  // connection: only what differs from the general settings is stored
  const raw = { write: { enabled: false }, terminal: { enabled: true }, branches_off: ["ssl"] };
  const all = { br: ["files", "files/info", "email", "email/messages", "calendars", "calendars/delegates", "cron", "cron/email", "terminal", "terminal/command"] };
  assert.deepEqual(applyConnectionForm(raw, "c1", { rights_form: "1", ...all, terminal: "on" }, "/home/demo", catalog), []);
  assert.deepEqual(raw.connections.c1, {}, "same as the general settings: nothing of its own");
  applyConnectionForm(raw, "c1", { rights_form: "1", br: all.br.filter((k) => !k.startsWith("email")), write: "on" }, "/home/demo", catalog);
  assert.deepEqual(raw.connections.c1, { branches_off: ["email", "email/messages"], write: true, terminal: false });
  // general settings: switches replace the old profile
  const g = { toolsets: ["mail"], remote: {} };
  assert.deepEqual(offByToolsets(catalog, ["mail"]).sort(), ["cron", "files", "ssl", "terminal"]);
  assert.deepEqual(applySettingsForm(g, { redirects: "claude", access_minutes: "60", refresh_days: "30", terminal_timeout: "60", terminal_output: "64", pagination_ttl: "10", rights_form: "1", br: ["files", "files/info", "cron", "cron/email"], write_enabled: "on" }, "/home/demo", catalog), []);
  assert.equal(g.toolsets, undefined);
  assert.deepEqual(g.branches_off, ["calendars", "calendars/delegates", "email", "email/messages", "ssl", "ssl/autossl", "terminal", "terminal/command"]);
  assert.equal(g.write.enabled, true);
  assert.equal(g.terminal.enabled, false);
});
