// Level 1, group 5: IP blocker, hotlink, directory privacy, log settings, FTP sessions, SSH keys, against a fake cPanel.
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
import { parseIpEntry } from "../dist/writes.js";

const H = "/home/demo";
function fake({ uapiDeny = true, hotlinkFeature = true } = {}) {
  const deny = ["198.51.100.0/24"];
  const hot = { state: "disabled", urls: "", extensions: "jpg,jpeg,gif,png", redirect_url: "", allow_null: 1 };
  const privacy = new Map([[`${H}/public_html/prive`, { protected: 1, auth_name: "Privé" }]]);
  const dirs = new Set([`${H}/public_html`, `${H}/public_html/prive`, `${H}/public_html/photos`]);
  const logs = { archive_logs: 1, prune_archive: 0, retention_days: 0 };
  let sessions = [{ user: "ftp1@example.com", host: "203.0.113.9", status: "IDLE" }, { user: "demo", host: "203.0.113.10", status: "RETR x.zip" }];
  const keys = [{ name: "laptop", authstatus: "authorized" }, { name: "old", authstatus: "not authorized" }];
  const calls = [];
  const ok = (data) => new Response(JSON.stringify({ result: { status: 1, data, errors: null } }));
  const ko = (m) => new Response(JSON.stringify({ result: { status: 0, errors: [m], data: null } }));
  const f = async (url) => {
    const u = new URL(url), q = u.searchParams;
    if (u.pathname === "/json-api/cpanel") {
      const fn = `${q.get("cpanel_jsonapi_module")}::${q.get("cpanel_jsonapi_func")}`;
      calls.push({ key: fn, q: Object.fromEntries(q) });
      const api2 = (data, err) => new Response(JSON.stringify({ cpanelresult: err ? { error: err, event: { result: 0 } } : { data, event: { result: 1 } } }));
      if (fn === "DenyIp::listdenyips") return api2(deny.map((ip) => ({ ip })));
      if (fn === "SSH::listkeys") return api2(keys.map((k) => ({ ...k })));
      if (fn === "SSH::fetchkey") return api2([{ key: "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOMq demo" }]);
      if (fn === "SSH::authkey") { const k = keys.find((x) => x.name === q.get("key")); k.authstatus = q.get("action") === "deauthorize" ? "not authorized" : "authorized"; return api2([{}]); }
      return api2(null, "unknown");
    }
    const key = u.pathname.replace("/execute/", "");
    calls.push({ key, q: Object.fromEntries(q) });
    const routes = {
      "DomainInfo/list_domains": () => ok({ main_domain: "example.com", addon_domains: ["example.org"], sub_domains: [], parked_domains: [] }),
      "Variables/get_user_information": () => ok({ user: "demo", home: H }),
      "Features/list_features": () => ok({}),
      "LastLogin/get_last_or_current_logged_in_ip": () => ok("203.0.113.50"),
      "DenyIp/listdenyips": () => (uapiDeny ? ok(deny.map((ip) => ({ ip, start: null, end: null }))) : ko("Failed to load module “DenyIp”")),
      "BlockIP/add_ip": () => { deny.push(q.get("ip")); return ok([q.get("ip")]); },
      "BlockIP/remove_ip": () => { const i = deny.indexOf(q.get("ip")); if (i < 0) return ko("not blocked"); deny.splice(i, 1); return ok([q.get("ip")]); },
      "Mime/list_hotlinks": () => (hotlinkFeature ? ok({ ...hot }) : ko("Vous ne disposez pas de la fonctionnalité « hotlink »")),
      "Mime/add_hotlink": () => { Object.assign(hot, { state: "enabled", urls: q.get("urls"), extensions: q.get("extensions"), redirect_url: q.get("redirect_url"), allow_null: Number(q.get("allow_null")) }); return ok(null); },
      "Mime/disable_hotlinks": () => { hot.state = "disabled"; return ok(null); },
      "Mime/enable_hotlinks": () => { hot.state = "enabled"; return ok(null); },
      "DirectoryPrivacy/list_directories": () => ok([]),
      "DirectoryPrivacy/is_directory_protected": () => ok(privacy.get(q.get("dir")) ?? { protected: 0, auth_name: "" }),
      "DirectoryPrivacy/list_users": () => ok(q.get("dir").endsWith("prive") ? [{ user: "alice" }] : []),
      "DirectoryPrivacy/configure_directory_protection": () => { privacy.set(q.get("dir"), { protected: Number(q.get("enabled")), auth_name: q.get("authname") }); return ok({ protected: Number(q.get("enabled")) }); },
      "Fileman/get_file_information": () => (dirs.has(q.get("path")) ? ok({ type: "dir", path: q.get("path") }) : ko("The file does not exist.")),
      "LogManager/get_settings": () => ok({ archive_logs: String(logs.archive_logs), prune_archive: String(logs.prune_archive), retention_days: String(logs.retention_days) }),
      "LogManager/set_settings": () => { for (const k of ["archive_logs", "prune_archive", "retention_days"]) if (q.has(k)) logs[k] = Number(q.get(k)); return ok(null); },
      "Ftp/list_sessions": () => ok(sessions),
      "Ftp/kill_session": () => { sessions = q.get("login") === "all" ? [] : sessions.filter((s) => s.user !== q.get("login")); return ok(null); },
    };
    const h = routes[key];
    return h ? h() : ko(`Failed to load module “${key.split("/")[0]}”`);
  };
  return { f, deny, hot, privacy, dirs, logs, keys, calls, sessions: () => sessions };
}

async function connect(opts = {}, approval = "connector_only") {
  const k = fake(opts);
  const dir = mkdtempSync(join(tmpdir(), "cpmcp-sec-"));
  const path = join(dir, "config.json");
  writeFileSync(path, JSON.stringify({ write: { enabled: true, approval } }), { mode: 0o600 });
  const cfg = loadConfig({ CPANEL_HOST: "h.example.net", CPANEL_USERNAME: "demo", CPANEL_API_TOKEN: "T" });
  const base = { client: new CpanelClient(cfg, k.f), cfg, settings: loadSettings({ CPANEL_MCP_CONFIG: path }) };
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
  return { call, asked, k, names: async () => (await client.listTools()).tools.map((t) => t.name) };
}

test("IP entries: one address, a block, a range, IPv6; bad forms refused", () => {
  assert.equal(parseIpEntry("203.0.113.7").size, 1);
  assert.equal(parseIpEntry("203.0.113.0/24").size, 256);
  assert.equal(parseIpEntry("203.0.113.10-203.0.113.20").size, 11);
  assert.equal(parseIpEntry("2001:db8::/64").family, 6);
  for (const bad of ["203.0.113.", "exemple.com", "203.0.113.0/33", "203.0.113.20-203.0.113.10", "all"]) assert.throws(() => parseIpEntry(bad), bad);
});

test("IP blocker: list (UAPI, else API 2), block, refuse own address and too large, large asked, unblock", async () => {
  const c = await connect();
  assert.ok((await c.names()).includes("security_ipblocker_list"));
  assert.deepEqual((await c.call("security_ipblocker_list", {})).json.blocked.map((x) => x.ip), ["198.51.100.0/24"]);
  const r = await c.call("security_ipblocker_add", { ip: "203.0.113.7" });
  assert.equal(r.error, false, r.text);
  assert.equal(c.asked.length, 0);
  assert.deepEqual(c.k.deny, ["198.51.100.0/24", "203.0.113.7"]);
  assert.match(r.json.undo, /security_ipblocker_remove avec ip = "203.0.113.7"/);
  assert.match((await c.call("security_ipblocker_add", { ip: "203.0.113.0/26" })).text, /203\.0\.113\.0\/26 includes 203\.0\.113\.50, the address of the last cPanel login/);
  assert.match((await c.call("security_ipblocker_add", { ip: "203.0.113.50" })).text, /^203\.0\.113\.50 is the address of the last cPanel login/);
  assert.match((await c.call("security_ipblocker_add", { ip: "127.0.0.0/8" })).text, /too many|loopback/);
  assert.match((await c.call("security_ipblocker_add", { ip: "10.0.0.0/8" })).text, /too many addresses/);
  assert.match((await c.call("security_ipblocker_add", { ip: "203.0.113.7" })).text, /already blocked/);
  assert.match((await c.call("security_ipblocker_add", { ip: "198.51.100.9" })).text, /already blocked by 198\.51\.100\.0\/24/);
  await c.call("security_ipblocker_add", { ip: "192.0.2.0/23" });
  assert.equal(c.asked.length, 1); assert.match(c.asked[0], /bloque 512 adresses/);
  const un = await c.call("security_ipblocker_remove", { ip: "203.0.113.7" });
  assert.equal(un.error, false, un.text);
  assert.ok(!c.k.deny.includes("203.0.113.7"));
  assert.match((await c.call("security_ipblocker_remove", { ip: "203.0.113.7" })).text, /is not blocked/);
  const old = await connect({ uapiDeny: false });
  assert.deepEqual((await old.call("security_ipblocker_list", {})).json.blocked.map((x) => x.ip), ["198.51.100.0/24"], "API 2 when UAPI DenyIp is missing");
});

test("hotlink: on with the account's domains always allowed, nothing to change, off; hidden when the feature is off", async () => {
  const c = await connect();
  const on = await c.call("security_hotlink_set", { enabled: true, allowed_sites: ["https://partenaire.example.net/"], redirect_url: "https://example.com/interdit.html" });
  assert.equal(on.error, false, on.text);
  const sites = c.k.hot.urls.split("\n");
  for (const s of ["https://example.com", "http://www.example.org", "https://partenaire.example.net"]) assert.ok(sites.includes(s), s);
  assert.equal(c.k.hot.extensions, "jpg,jpeg,gif,png");
  assert.equal(c.k.hot.allow_null, 1, "direct access kept");
  assert.match(on.json.undo, /enabled = false/);
  assert.match((await c.call("security_hotlink_set", { enabled: true })).text, /Nothing to change/);
  const off = await c.call("security_hotlink_set", { enabled: false });
  assert.equal(off.error, false, off.text);
  assert.equal(c.k.hot.state, "disabled");
  assert.match(off.json.undo, /enabled = true, allowed_sites = \[/);
  assert.match((await c.call("security_hotlink_set", { enabled: false })).text, /already off/);
  assert.equal(c.asked.length, 0);
  const none = await connect({ hotlinkFeature: false });
  const names = await none.names();
  assert.ok(!names.includes("security_hotlink_get") && !names.includes("security_hotlink_set"), "French 'feature' message = unavailable");
});

test("directory privacy: protect without asking (warns without users), removing always asked, refusals", async () => {
  const c = await connect();
  const on = await c.call("security_privacy_set", { dir: "public_html/photos", enabled: true, name: "Photos" });
  assert.equal(on.error, false, on.text);
  assert.equal(c.asked.length, 0);
  assert.deepEqual(c.k.privacy.get(`${H}/public_html/photos`), { protected: 1, auth_name: "Photos" });
  assert.match(on.json.undo, /enabled = false/);
  await c.call("security_privacy_set", { dir: "public_html/prive", enabled: false });
  assert.equal(c.asked.length, 1); assert.match(c.asked[0], /les visiteurs de example\.com pourront ouvrir \/home\/demo\/public_html\/prive sans mot de passe/);
  assert.equal(c.k.privacy.get(`${H}/public_html/prive`).protected, 0);
  assert.match((await c.call("security_privacy_set", { dir: "public_html/photos", enabled: true, name: "Photos" })).text, /already protected/);
  assert.match((await c.call("security_privacy_set", { dir: "public_html/absent", enabled: true })).text, /not a directory/);
  assert.equal((await c.call("security_privacy_set", { dir: "../autre", enabled: true })).error, true, "outside home refused");
  c.k.privacy.set(`${H}/archives`, { protected: 1, auth_name: "A" });
  c.k.dirs.add(`${H}/archives`);
  await c.call("security_privacy_set", { dir: "archives", enabled: false });
  assert.match(c.asked.at(-1), /n'est dans aucun site/);
  const ap = await connect({}, "always");
  await ap.call("security_privacy_set", { dir: "public_html/photos", enabled: true });
  assert.match(ap.asked[0], /Aucun utilisateur autorisé/);
});

test("log settings, FTP sessions and SSH keys", async () => {
  const c = await connect();
  const l = await c.call("logs_settings_set", { archive_logs: false });
  assert.equal(l.error, false, l.text);
  assert.equal(c.asked.length, 0);
  assert.equal(c.k.logs.archive_logs, 0);
  assert.match(l.json.undo, /archive_logs = true/);
  await c.call("logs_settings_set", { prune_archive: true });
  assert.equal(c.asked.length, 1); assert.match(c.asked[0], /supprimées chaque mois/);
  await c.call("logs_settings_set", { retention_days: 30 });
  assert.equal(c.asked.length, 2); assert.match(c.asked[1], /plus anciens/);
  assert.match((await c.call("logs_settings_set", { retention_days: 30 })).text, /Nothing to change/);
  // FTP
  const k1 = await c.call("ftp_sessions_kill", { login: "ftp1@example.com" });
  assert.equal(k1.error, false, k1.text);
  assert.equal(c.k.sessions().length, 1);
  assert.match((await c.call("ftp_sessions_kill", { login: "personne" })).text, /No open FTP session for personne/);
  await c.call("ftp_sessions_kill", { login: "all" });
  assert.equal(c.k.sessions().length, 0);
  assert.match((await c.call("ftp_sessions_kill", { login: "all" })).text, /No FTP session is open/);
  // SSH: always asked, even with simple changes without asking
  const asked = c.asked.length;
  const s = await c.call("ssh_keys_deauthorize", { name: "laptop" });
  assert.equal(s.error, false, s.text);
  assert.equal(c.asked.length, asked + 1); assert.match(c.asked.at(-1), /accès SSH/);
  assert.equal(c.k.keys[0].authstatus, "not authorized");
  assert.match((await c.call("ssh_keys_deauthorize", { name: "old" })).text, /not authorised/);
  assert.match((await c.call("ssh_keys_deauthorize", { name: "absente" })).text, /No public SSH key named absente/);
});
