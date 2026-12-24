// Tests against a fake cPanel (no network): node --test test/
import { test } from "node:test";
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { buildServer } from "../dist/server.js";
import { CpanelClient } from "../dist/cpanel.js";
import { loadConfig } from "../dist/config.js";
import { ApiDocs } from "../dist/apisearch.js";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const ok = (data) => ({ result: { status: 1, data, errors: null, messages: null, metadata: {}, warnings: null } });
const ko = (msg) => ({ result: { status: 0, data: null, errors: [msg], messages: null, metadata: {}, warnings: null } });
const b64 = (s) => Buffer.from(s).toString("base64");
const NOW = Math.floor(Date.now() / 1000);

const ROUTES = {
  "DomainInfo/list_domains": () => ok({ main_domain: "example.com", addon_domains: ["example.org"], sub_domains: ["blog.example.com"], parked_domains: [] }),
  "DomainInfo/domains_data": () => ok({ main_domain: { domain: "example.com", documentroot: "/home/demo/public_html" }, addon_domains: [{ domain: "example.org", documentroot: "/home/demo/sites/Index" }], sub_domains: [], parked_domains: [] }),
  "Mime/list_redirects": () => ok([{ domain: "example.org", sourceurl: "/", destination: "https://blog.example.com/", type: "permanent" }, { domain: "example.com", sourceurl: "/ancien", destination: "/nouveau", type: "temporary" }]),
  "SubDomain/listsubdomains": () => ok([{ domain: "blog.example.com", dir: "/home/demo/sites/Index" }]),
  "Variables/get_user_information": () => ok({ user: "demo", home: "/home/demo", plan: "o2switch" }),
  "Features/list_features": () => ok({ filemanager: 1, mysql: 1, backup: 0, sslmanager: 1 }),
  "Quota/get_quota_info": () => ok({ megabytes_used: 1200, megabyte_limit: 10240 }),
  "Email/list_forwarders": () => ok([{ dest: "contact@example.com", forward: "moi@exemple.org" }]),
  "Email/list_domain_forwarders": (q) => ok(q.get("domain") === "example.com" ? [] : []),
  "Email/list_auto_responders": () => ok([{ email: "conge@example.com", subject: "Absent" }]),
  "Email/get_auto_responder": (q) => ok({ from: "Alice", subject: "Absent", body: "Je reviens lundi", is_html: 0, interval: 24, start: NOW, stop: 0, email: q.get("email") }),
  "Email/list_lists": () => ok([{ list: "news@example.com", listid: "news_example.com", accesstype: "private", humandiskused: "1 KB" }]),
  "Email/list_filters": () => ok([{ filtername: "Spam sujet", enabled: 1, rules: [{ part: "$header_subject:", match: "contains", val: "SPAM" }], actions: [{ action: "save", dest: "INBOX.spam" }] }]),
  "Email/get_filter": (q) => ok({ filtername: q.get("filtername"), enabled: 1, rules: [{ part: "$header_from:", match: "is", val: "x@y.z" }], actions: [{ action: "fail" }] }),
  "Email/get_spam_settings": () => ok({ spam_enabled: 1, spam_box_enabled: 1, spam_auto_delete: 0, spam_auto_delete_score: 10 }),
  "Email/get_main_account_disk_usage_bytes": () => ok(1048576),
  "Email/get_lists_total_disk_usage": () => ok(0),
  "ResourceUsage/get_usages": () => ok([{ id: "disk_usage", description: "Disk Usage", usage: 123, maximum: null }]),
  "SSL/installed_hosts": () => ok([
    { servername: "example.com", certificate: { domains: ["example.com", "www.example.com"], not_after: NOW + 60 * 86400, "issuer.organizationName": "Let's Encrypt" } },
    { servername: "blog.example.com", certificate: { domains: ["blog.example.com"], not_after: NOW + 5 * 86400, "issuer.organizationName": "Let's Encrypt" } },
  ]),
  "Mysql/list_databases": () => ok([{ database: "demo_site", disk_usage: 4096, users: ["demo_app"] }]),
  "Mysql/list_users": () => ok([{ user: "demo_app", databases: ["demo_site"] }]),
  "Mysql/get_host_notes": () => ok({ "203.0.113.10": "maison", "%": "" }),
  "EmailAuth/validate_current_spfs": (q) => ok([{ domain: q.get("domain"), state: "VALID", current: "v=spf1 +a +mx include:spf.o2switch.net ~all" }]),
  "EmailAuth/validate_current_dkims": (q) => ok([{ domain: q.get("domain"), state: q.get("domain") === "example.org" ? "MISSING" : "VALID" }]),
  "EmailAuth/validate_current_dmarcs": (q) => ok([{ domain: q.get("domain"), state: "MISSING" }]),
  "EmailAuth/validate_current_ptrs": () => ok([{ ip_address: "192.0.2.5", state: "VALID", ptr_records: ["server.example.net"] }]),
  "EmailAuth/fetch_dkim_private_keys": () => { throw new Error("private keys must never be requested"); },
  "Email/list_mxs": () => ok([{ domain: "example.com", mxcheck: "local", detected: "local", alwaysaccept: 1, entries: [{ mx: "example.com", priority: 0 }] }]),
  "Email/list_default_address": () => ok([{ domain: "example.com", defaultaddress: ":fail: No Such User Here" }, { domain: "example.org", defaultaddress: "moi@example.com" }]),
  "Email/trace_delivery": (q) => ok({ recipient: q.get("recipient"), nodes: [{ type: "local_delivery", mailbox: "INBOX" }] }),
  "DAV/get_calendar_contacts_config": () => ok({ caldav_url: "https://example.com:2080/calendars/", carddav_url: "https://example.com:2080/addressbooks/", port: 2080, password: "SHOULD-NOT-APPEAR" }),
  "DAV/has_shared_global_addressbook": () => ok(0),
  "CCS/list_delegates": () => ko("Unknown module CCS"),
  "LastLogin/get_last_or_current_logged_in_ip": () => ok("198.51.100.7"),
  "DirectoryPrivacy/list_directories": () => ok([{ path: "/home/demo/public_html/admin", state: { protected: 1, auth_name: "Admin" } }, { path: "/home/demo/public_html/.env", state: { protected: 0 } }, { path: "/home/demo/public_html/blog", state: { protected: 0 } }]),
  "DirectoryPrivacy/is_directory_protected": () => ok({ protected: 1, auth_name: "Admin" }),
  "DirectoryPrivacy/list_users": () => ok([{ user: "alice" }]),
  "Mime/list_hotlinks": () => ok({ state: "disabled", allowed_referrers: [], extensions: "jpg,jpeg,gif,png" }),
  "ModSecurity/list_domains": () => ok([{ domain: "example.com", enabled: 1 }, { domain: "example.org", enabled: 0 }]),
  "DirectoryIndexes/get_indexing": (q) => ok(q.get("dir").includes("sites") ? "standard" : "disabled"),
  "DirectoryIndexes/list_directories": () => ok([{ path: "/home/demo/public_html/img", state: { index_type: "inherit" } }]),
  "Ftp/list_sessions": () => ok([{ user: "demo", host: "203.0.113.20", status: "IDLE", logintime: "12:01", pid: 42 }]),
  "Ftp/allows_anonymous_ftp": () => ok({ allows: 0 }),
  "Stats/list_sites": () => ok([{ domain: "example.com", awstats: "/awstats.pl?config=example.com" }]),
  "LogManager/get_settings": () => ok({ archive_logs: 1, prune_archive: 0 }),
  "LogManager/list_archives": () => ok([{ file: "logs/example.com-Dec-2026.gz", humansize: "1.2 MB", mtime: NOW }]),
  "LogManager/list_error_logs": () => ok([{ path: "/home/demo/public_html/error_log", size: 2048 }]),
  "Restore/directory_listing": () => ok([{ name: "index.php", type: "file", backupID: "weekly/2026-12-20" }, { name: ".env", type: "file" }]),
  "Restore/query_file_info": (q) => ok([{ backupID: "daily/2026-12-21", path: q.get("path"), size: 1234, mtime: NOW - 86400 }]),
  "PassengerApps/list_applications": () => ok({ "cpanel-mcp": { path: "/home/demo/cpanel-mcp-fr", domain: "mcp.example.com", base_uri: "/", deployment_mode: "production", enabled: 1, envvars: { CPANEL_API_TOKEN: "SECRET-TOKEN-VALUE", NODE_ENV: "production" } } }),
  "Mysql/get_restrictions": () => ok({ prefix: "demo_", max_database_name_length: 64, max_username_length: 47 }),
  "Mysql/get_server_information": () => ok({ version: "10.6.0-MariaDB" }),
  "Mysql/get_privileges_on_database": (q) => (q.get("user") && q.get("database") ? ok(["SELECT", "INSERT"]) : ko("Missing parameter")),
  "Fileman/list_files": (q) => ok(q.get("dir") === "/home/demo/public_html" ? [
    { file: "index.php", type: "file", fullpath: "/home/demo/public_html/index.php" },
    { file: "404.shtml", type: "file", fullpath: "/home/demo/public_html/404.shtml", size: 512, mtime: NOW },
    { file: ".htaccess", type: "file", fullpath: "/home/demo/public_html/.htaccess" },
  ] : [
    { file: "public_html", type: "dir", fullpath: `${q.get("dir")}/public_html` },
    { file: ".env", type: "file", fullpath: `${q.get("dir")}/.env`, size: 10 },
    { file: "UltraSecret", type: "dir", fullpath: `${q.get("dir")}/UltraSecret` },
    { file: "index.php", type: "file", fullpath: `${q.get("dir")}/index.php`, size: 200, mtime: NOW },
  ]),
  "Fileman/get_file_information": (q) => ok({ size: 20, type: "file", nicemode: "0644", user: "demo", mtime: NOW, path: q.get("path") }),
  "Ftp/list_ftp_with_disk": () => ok([{ login: "demo", dir: "/home/demo", reldir: "", accttype: "main", humandiskused: "1.2 GB", humandiskquota: "None" }, { login: "deploy@example.com", dir: "/home/demo/public_html", reldir: "public_html", accttype: "sub", humandiskused: "10 MB", humandiskquota: "500 MB" }]),
  "Fileman/get_file_content": (q) => q.get("file") === ".htaccess"
    ? ok({ content: "RewriteEngine On\nErrorDocument 500 /erreurs/500.html\n" })
    : q.get("file") === "500.shtml" ? ko("File does not exist") : ok({ content: `contenu de ${q.get("dir")}/${q.get("file")}` }),
  "VersionControl/retrieve": () => ok([{ name: "site", repository_root: "/home/demo/repos/site", branch: "main", source_repository: { url: "https://github.com/x/site" } }]),
  "VersionControlDeployment/retrieve": () => ok([]),
  "Email/list_pops_with_disk": () => ok([{ email: "contact@example.com", humandiskused: "1 MB", humandiskquota: "1 GB", diskusedpercent: 0, _diskused: 104857600, suspended_login: 0 }]),
  "DNS/parse_zone": () => ok([
    { type: "comment", text_b64: b64("; zone") },
    { line_index: 3, type: "record", record_type: "A", dname_b64: b64("example.com."), ttl: 14400, data_b64: [b64("203.0.113.10")] },
    { type: "record", record_type: "TXT", dname_b64: b64("example.com."), ttl: 300, data_b64: [b64("v=spf1 "), b64("-all")] },
  ]),
  "SSL/get_autossl_problems": () => ko("The feature “autossl” is not enabled for this account."),
  "SSL/get_autossl_excluded_domains": () => ko("The feature “autossl” is not enabled for this account."),
  "Stats/get_site_errors": (q) => ok(q.get("log") === "suexec"
    ? [{ date: NOW, entry: "uid: (1000/demo) gid: (1000/demo) cmd: index.cgi — directory is writable by others" }]
    : [{ date: NOW, entry: "PHP Warning: test" }, { date: NOW - 60, entry: "File does not exist: /home/demo/public_html/favicon.ico" }]),
  "Stats/get_bandwidth": () => ko("The feature “bandwidth” is not enabled for this account."),
  "LangPHP/php_get_vhost_versions": () => ok([{ vhost: "example.com", version: "ea-php82", documentroot: "/home/demo/public_html" }]),
  "LangPHP/php_get_installed_versions": () => ok({ versions: ["ea-php81", "ea-php82"] }),
  "LangPHP/php_get_system_default_version": () => ok({ version: "ea-php81" }),
  "LangPHP/php_ini_get_user_basic_directives": (q) => ok({ directives: [
    { key: "memory_limit", value: q.get("type") === "vhost" ? "512M" : "128M", default_value: "128M", info: "Maximum memory a script may use", type: "string" },
    { key: "upload_max_filesize", value: "2M", default_value: "2M", type: "string" },
  ] }),
  "LangPHP/php_ini_get_user_content": () => ok({ content: "; perso\nmemory_limit = 512M\ndate.timezone = \"Europe/Paris\"\n[Session]\nsession.gc_maxlifetime=1440\n" }),
  "LangPHP/php_ini_get_user_paths": () => ok({ home: "/home/demo/php.ini" }),
  // like the real API: "type" is required, without it the list is empty
  "Mime/list_handlers": (q) => ok([{ extension: ".cgi", handler: "cgi-script", origin: "system" }, { extension: ".pl", handler: "cgi-script", origin: "system" }, { extension: ".py", handler: "cgi-script", origin: "user" }].filter((x) => x.origin === q.get("type"))),
  "Mime/list_mime": (q) => ok([{ type: "application/json", extension: "json", origin: "system" }, { type: "image/webp", extension: "webp", origin: "system" }, { type: "application/manifest+json", extension: "webmanifest", origin: "user" }].filter((x) => x.origin === q.get("type"))),
  "Backup/list_backups": () => ko("You do not have the feature “backup”."),
};

function fakeFetch(routes, { status } = {}) {
  const calls = [];
  const f = async (url, init) => {
    const u = new URL(url);
    calls.push({ path: u.pathname, auth: init.headers.Authorization });
    if (status) return new Response("Access denied", { status });
    const key = u.pathname.replace("/execute/", "");
    const h = routes[key];
    const body = h ? h(u.searchParams) : { result: { status: 0, errors: [`Failed to load module “${key.split("/")[0]}”`] } };
    return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
  };
  f.calls = calls;
  return f;
}

async function connect(fetchImpl, env = {}, extra = {}) {
  const cfg = loadConfig({ CPANEL_HOST: "server.example.net", CPANEL_USERNAME: "demo", CPANEL_API_TOKEN: "TOKEN", ...env });
  const ctx = { client: new CpanelClient(cfg, fetchImpl), cfg, ...extra };
  const { server } = await buildServer(ctx);
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test", version: "1" });
  await Promise.all([server.connect(a), client.connect(b)]);
  const call = async (name, args = {}) => {
    const r = await client.callTool({ name, arguments: args });
    return { error: !!r.isError, text: r.content[0].text, json: (() => { try { return JSON.parse(r.content[0].text); } catch { return null; } })() };
  };
  return { client, call };
}

test("detection keeps only available tools and sends the token header", async () => {
  const f = fakeFetch(ROUTES);
  const { client, call } = await connect(f);
  const names = (await client.listTools()).tools.map((t) => t.name).sort();
  assert.ok(names.includes("capabilities_get"));
  assert.ok(names.includes("mysql_databases_list"));
  assert.ok(!names.includes("stats_bandwidth_get"), "bandwidth disabled → hidden");
  assert.ok(!names.includes("backups_list"), "backup disabled → hidden");
  assert.equal(f.calls[0].auth, "cpanel demo:TOKEN");
  const cap = (await call("capabilities_get")).json;
  assert.equal(cap.account.main_domain, "example.com");
  assert.equal(cap.account.home, "/home/demo");
  assert.deepEqual(cap.enabled_features, ["filemanager", "mysql", "sslmanager"]);
  assert.equal(cap.tools.find((t) => t.name === "backups_list").status, "unavailable");
  // every tool is read-only
  for (const t of (await client.listTools()).tools) assert.equal(t.annotations?.readOnlyHint, true, t.name);
});

test("a module missing entirely is detected as unavailable", async () => {
  const routes = { ...ROUTES };
  delete routes["VersionControl/retrieve"];
  const { client } = await connect(fakeFetch(routes));
  const names = (await client.listTools()).tools.map((t) => t.name);
  assert.ok(!names.includes("git_repositories_list"));
});

test("a feature turned off on a French cPanel is detected as unavailable", async () => {
  const routes = { ...ROUTES, "Mime/list_hotlinks": () => ({ result: { status: 0, errors: ["Vous ne disposez pas de la fonctionnalité « hotlink »."], data: null } }) };
  const { client, call } = await connect(fakeFetch(routes));
  const names = (await client.listTools()).tools.map((t) => t.name);
  assert.ok(!names.includes("security_hotlink_get"));
  assert.equal((await call("capabilities_get")).json.tools.find((t) => t.name === "security_hotlink_get").status, "unavailable");
});

test("rejected token → only the capabilities tool, with the problem explained", async () => {
  const { client, call } = await connect(fakeFetch(ROUTES, { status: 401 }));
  const names = (await client.listTools()).tools.map((t) => t.name);
  assert.deepEqual(names.sort(), ["capabilities_get", "output_page_get", "workspace_info_get"]);
  const cap = (await call("capabilities_get")).json;
  assert.equal(cap.ok, false);
  assert.match(cap.problem, /token/);
});

test("deny list hides and refuses sensitive files, and paths cannot leave home", async () => {
  const { call } = await connect(fakeFetch(ROUTES), { CPANEL_FILE_DENY: "ultrasecret" });
  const ls = (await call("files_list", { path: "" })).json;
  assert.deepEqual(ls.entries.map((e) => e.name), ["public_html", "index.php"]);
  assert.equal(ls.hidden_by_deny_list, 2);
  const env = await call("files_read", { path: ".env" });
  assert.ok(env.error); assert.match(env.text, /deny list/);
  const custom = await call("files_list", { path: "UltraSecret" });
  assert.ok(custom.error);
  const escape = await call("files_read", { path: "../../etc/passwd" });
  assert.ok(escape.error); assert.match(escape.text, /outside/);
  const abs = await call("files_read", { path: "/etc/passwd" });
  assert.ok(abs.error);
  const okRead = (await call("files_read", { path: "public_html/index.php" })).json;
  assert.equal(okRead.content, "contenu de /home/demo/public_html/index.php");
  assert.match(okRead.sha256, /^[0-9a-f]{64}$/);
});

test("SSL expiry warnings, DNS decoding, databases, domains", async () => {
  const { call } = await connect(fakeFetch(ROUTES));
  const ssl = (await call("ssl_certificates_list", { warn_days: 20 })).json;
  assert.equal(ssl.total, 2);
  assert.equal(ssl.warnings, 1);
  assert.equal(ssl.certificates.find((c) => c.website === "blog.example.com").warning, "expires soon");
  const dns = (await call("dns_zone_get")).json;
  assert.equal(dns.zone, "example.com");
  assert.deepEqual(dns.records[0], { line: 3, name: "example.com.", type: "A", ttl: 14400, value: "203.0.113.10" });
  assert.equal(dns.records[1].value, "v=spf1  -all");
  const db = (await call("mysql_databases_list")).json;
  assert.equal(db.databases[0].name, "demo_site");
  const priv = (await call("mysql_privileges_get", { user: "demo_app", database: "demo_site" })).json;
  assert.deepEqual(priv.privileges, ["SELECT", "INSERT"]);
  const dom = (await call("domains_list")).json;
  const sub = dom.domains.find((d) => d.domain === "blog.example.com");
  assert.equal(sub.type, "sub"); assert.equal(sub.document_root, "/home/demo/sites/Index");
  assert.equal(sub.ssl.installed, true); assert.ok(sub.ssl.days_left <= 5);
  const addon = dom.domains.find((d) => d.domain === "example.org");
  assert.equal(addon.ssl.installed, false);
  assert.deepEqual(addon.redirect, { to: "https://blog.example.com/", type: "permanent (301)" });
  assert.deepEqual(dom.shared_roots, [{ document_root: "/home/demo/sites/Index", domains: ["example.org", "blog.example.com"] }]);
  const one = (await call("domains_get", { domain: "www.example.com" })).json;
  assert.equal(one.document_root, "/home/demo/public_html"); assert.deepEqual(one.shares_folder_with, []);
  const unknown = await call("domains_get", { domain: "inconnu.fr" });
  assert.ok(unknown.error); assert.match(unknown.text, /example\.org/);
  const red = (await call("domains_redirects_list")).json;
  assert.equal(red.redirects.length, 2); assert.equal(red.redirects[1].type, "temporary (302)");
  const shared = (await call("domains_shared_roots_list")).json;
  assert.equal(shared.groups[0].domains.length, 2);
  const err = (await call("errorlog_webserver_read", { max_lines: 5 })).json;
  assert.equal(err.domain, "example.com"); assert.equal(err.entries.length, 2);
  const filtered = (await call("errorlog_webserver_read", { search: "does not exist" })).json;
  assert.equal(filtered.entries.length, 1); assert.match(filtered.entries[0].entry, /favicon/);
  const sx = (await call("errorlog_suexec_read", {})).json;
  assert.equal(sx.log, "suEXEC log"); assert.match(sx.entries[0].entry, /writable by others/);
});

test("CPANEL_DISABLED_TOOLS hides a tool even if available", async () => {
  const { client } = await connect(fakeFetch(ROUTES), { CPANEL_DISABLED_TOOLS: "files_read,email_accounts_list" });
  const names = (await client.listTools()).tools.map((t) => t.name);
  assert.ok(!names.includes("files_read"));
  assert.ok(!names.includes("email_accounts_list"));
});

test("email forwarders, auto-responders, lists, filters, spam, disk usage", async () => {
  const { call } = await connect(fakeFetch(ROUTES));
  const acc = (await call("email_accounts_list")).json;
  assert.ok(!("forwarders" in acc), "forwarders moved to their own tool");
  assert.equal(acc.accounts[0].email, "contact@example.com");
  const fwd = (await call("email_forwarders_list")).json;
  assert.deepEqual(fwd.forwarders, [{ from: "contact@example.com", to: "moi@exemple.org" }]);
  const ar = (await call("email_autoresponders_list")).json;
  assert.equal(ar.autoresponders[0].address, "conge@example.com");
  const arg = (await call("email_autoresponders_get", { address: "conge@example.com" })).json;
  assert.equal(arg.body, "Je reviens lundi"); assert.equal(arg.html, false); assert.equal(arg.stop, null);
  const lists = (await call("email_lists_list")).json;
  assert.equal(lists.lists[0].access, "private");
  const fl = (await call("email_filters_list", { address: "contact@example.com" })).json;
  assert.deepEqual(fl.filters[0], { name: "Spam sujet", enabled: true, rules: ['$header_subject: contains "SPAM"'], actions: ["save → INBOX.spam"] });
  const fg = (await call("email_filters_get", { filter_name: "Bloquer x" })).json;
  assert.equal(fg.scope, "account"); assert.deepEqual(fg.actions, ["fail"]);
  const spam = (await call("email_spam_get")).json;
  assert.equal(spam.spam_filter_enabled, true); assert.equal(spam.auto_delete_enabled, false);
  const disk = (await call("account_disk_get", { top: 5 })).json;
  assert.equal(disk.used_mb, 1200); assert.equal(disk.limit_mb, 10240); assert.equal(disk.used_percent, 11.7);
  assert.equal(disk.breakdown_mb.emails, 101); // 100 MB mailbox + 1 MB main account
  assert.equal(disk.largest_mailboxes[0].mb, 100);
  assert.equal(disk.largest_databases[0].name, "demo_site");
  assert.ok(disk.breakdown_mb.files_and_other > 1000);
});

test("files_info_get and ftp_accounts_list", async () => {
  const { call } = await connect(fakeFetch(ROUTES));
  const fi = (await call("files_info_get", { path: "public_html/index.php" })).json;
  assert.equal(fi.path, "/home/demo/public_html/index.php"); assert.equal(fi.permissions, "0644");
  const denied = await call("files_info_get", { path: ".env" });
  assert.ok(denied.error);
  const ftp = (await call("ftp_accounts_list")).json;
  assert.equal(ftp.accounts.length, 2); assert.equal(ftp.accounts[1].relative_home, "public_html");
  assert.equal(ftp.server.port, 21);
});

test("api_search returns direct links from the documentation index, French words included", async () => {
  const INDEX = [
    "- [GET /Mime/add_redirect](https://api.docs.cpanel.net/specifications/cpanel.openapi/redirects/add_redirect.md): This function creates a redirect.",
    "- [GET /Mime/list_redirects](https://api.docs.cpanel.net/specifications/cpanel.openapi/redirects/list_redirects.md): This function lists redirects.",
    "- [GET /SubDomain/addsubdomain](https://api.docs.cpanel.net/specifications/cpanel.openapi/subdomain-management/addsubdomain.md): This function creates a subdomain.",
    "- [GET /DNS/parse_zone](https://api.docs.cpanel.net/specifications/cpanel.openapi/zone-management/parse_zone.md): This function parses a DNS zone.",
    "- [GET /DNS/parse_zone](https://api.docs.cpanel.net/specifications/cpanel.openapi/zone-management/parse_zone.md): duplicate line",
  ].join("\n");
  let calls = 0;
  const docsFetch = async () => { calls++; return new Response(INDEX, { status: 200 }); };
  const apiDocs = new ApiDocs(join(mkdtempSync(join(tmpdir(), "apidocs-")), "index.md"), docsFetch);
  const { client, call } = await connect(fakeFetch(ROUTES), {}, { apiDocs });
  assert.ok((await client.listTools()).tools.some((t) => t.name === "api_search"));
  const r = (await call("api_search", { query: "créer une redirection" })).json;
  assert.equal(r.indexed_functions, 4);
  assert.equal(r.results[0].function, "Mime::add_redirect");
  assert.equal(r.results[0].link, "https://api.docs.cpanel.net/specifications/cpanel.openapi/redirects/add_redirect");
  const sd = (await call("api_search", { query: "sous-domaine" })).json;
  assert.equal(sd.results[0].function, "SubDomain::addsubdomain");
  const z = (await call("api_search", { query: "zone dns" })).json;
  assert.equal(z.results[0].function, "DNS::parse_zone");
  const none = (await call("api_search", { query: "xyzzy" })).json;
  assert.equal(none.results.length, 0); assert.ok(none.note);
  assert.equal(calls, 1, "index downloaded once");
});

test("SSL details, coverage check, AutoSSL hidden when disabled", async () => {
  const { client, call } = await connect(fakeFetch(ROUTES));
  const names = (await client.listTools()).tools.map((t) => t.name);
  assert.ok(names.includes("ssl_certificates_get") && names.includes("ssl_coverage_get"));
  assert.ok(!names.includes("ssl_autossl_problems_get") && !names.includes("ssl_autossl_exclusions_list"), "AutoSSL disabled → hidden");
  const one = (await call("ssl_certificates_get", { domain: "www.example.com" })).json;
  assert.equal(one.installed, true); assert.equal(one.covers_www, true); assert.equal(one.issuer, "Let's Encrypt");
  const none = (await call("ssl_certificates_get", { domain: "example.org" })).json;
  assert.equal(none.installed, false);
  const cov = (await call("ssl_coverage_get", { warn_days: 20 })).json;
  assert.equal(cov.checked, 3);
  const issues = Object.fromEntries(cov.needs_attention.map((r) => [r.domain, r.issues]));
  assert.deepEqual(issues["example.org"], ["no certificate"]);
  assert.match(issues["blog.example.com"][0], /expires in [45] days/);
  assert.ok(!issues["example.com"]);
});

test("PHP settings: global and per domain, values, defaults, custom lines", async () => {
  const { call } = await connect(fakeFetch(ROUTES));
  const v = (await call("php_versions_list")).json;
  assert.equal(v.global_default, "ea-php81");
  const g = (await call("php_settings_list", {})).json;
  assert.equal(g.scope, "global (account)"); assert.equal(g.php_version, "ea-php81");
  assert.deepEqual(g.options.find((o) => o.name === "memory_limit"), { name: "memory_limit", value: "128M", default: "128M", changed: false, type: "string", description: "Maximum memory a script may use" });
  assert.deepEqual(g.custom_php_ini_lines, [{ name: "date.timezone", value: "Europe/Paris" }, { name: "session.gc_maxlifetime", value: "1440" }]);
  assert.equal(g.extensions.available_through_cpanel_api, false);
  const d = (await call("php_settings_list", { domain: "example.com", changed_only: true })).json;
  assert.equal(d.php_version, "ea-php82");
  assert.deepEqual(d.options.map((o) => [o.name, o.value]), [["memory_limit", "512M"]]);
});

test("apache_handlers_list separates system and user handlers", async () => {
  const { call } = await connect(fakeFetch(ROUTES));
  const all = (await call("apache_handlers_list", {})).json;
  assert.equal(all.total, 3); assert.equal(all.user_handlers, 1);
  const user = (await call("apache_handlers_list", { origin: "user" })).json;
  assert.deepEqual(user.handlers, [{ extension: ".py", handler: "cgi-script", origin: "user" }]);
});

test("error pages: cPanel .shtml pages and .htaccess ErrorDocument rules", async () => {
  const { call } = await connect(fakeFetch(ROUTES));
  const l = (await call("errorpage_list", { domain: "example.com" })).json;
  assert.equal(l.sites.length, 1);
  assert.deepEqual(l.sites[0].custom_pages.map((p) => p.code), [404]);
  assert.deepEqual(l.sites[0].htaccess_error_documents, [{ code: 500, target: "/erreurs/500.html" }]);
  const g404 = (await call("errorpage_get", { domain: "example.com", code: 404 })).json;
  assert.equal(g404.exists, true); assert.equal(g404.applies, "cPanel page"); assert.match(g404.content, /404\.shtml/);
  const g500 = (await call("errorpage_get", { domain: "example.com", code: 500 })).json;
  assert.equal(g500.exists, false); assert.equal(g500.applies, ".htaccess rule (/erreurs/500.html)");
});

test("apache_mime_list: user by default, search by extension or type", async () => {
  const { call } = await connect(fakeFetch(ROUTES));
  const u = (await call("apache_mime_list", {})).json;
  assert.deepEqual(u.types, [{ type: "application/manifest+json", extensions: [".webmanifest"], origin: "user" }]);
  const s = (await call("apache_mime_list", { origin: "all", search: ".webp" })).json;
  assert.deepEqual(s.types.map((t) => t.type), ["image/webp"]);
  const j = (await call("apache_mime_list", { origin: "all", search: "json" })).json;
  assert.equal(j.returned, 2);
});

test("remote MySQL hosts and naming rules", async () => {
  const { call } = await connect(fakeFetch(ROUTES));
  const r = (await call("mysql_remote_list")).json;
  assert.deepEqual(r.hosts[0], { host: "203.0.113.10", note: "maison" });
  assert.match(r.hosts[1].warning, /anyone/);
  const rr = (await call("mysql_restrictions_get")).json;
  assert.equal(rr.prefix, "demo_"); assert.equal(rr.example, "demo_site");
});

test("new read-only tools: email auth, routing, default address, trace, contacts, security, indexes, FTP sessions, logs, restore, apps", async () => {
  const { call, client } = await connect(fakeFetch(ROUTES));
  const tools = (await client.listTools()).tools.map((t) => t.name);
  for (const t of ["email_auth_get", "email_routing_get", "email_default_get", "email_delivery_trace", "contacts_settings_get", "security_lastlogin_get",
    "security_privacy_list", "security_privacy_get", "security_hotlink_get", "security_modsecurity_list", "files_indexes_list", "files_indexes_get",
    "ftp_sessions_list", "stats_sites_list", "logs_archives_list", "logs_settings_get", "logs_phperrors_list", "backups_restore_list", "backups_restore_find",
    "nodejs_apps_list", "audit_security_get"]) assert.ok(tools.includes(t), t);
  assert.ok(!tools.includes("calendars_delegates_list"), "a missing module hides the tool");

  const auth = (await call("email_auth_get", { domain: "example.org" })).json;
  assert.equal(auth.domains[0].dkim.state, "MISSING");
  assert.equal(auth.ptr[0].state, "VALID");
  const def = (await call("email_default_get")).json;
  assert.match(def[0].meaning, /refused/); assert.match(def[1].meaning, /delivered/);
  assert.equal((await call("email_routing_get")).json[0].routing, "local");
  assert.equal((await call("email_delivery_trace", { address: "contact@example.com" })).json.recipient, "contact@example.com");

  const dav = (await call("contacts_settings_get")).text;
  assert.ok(!dav.includes("SHOULD-NOT-APPEAR"));

  const priv = (await call("security_privacy_list")).json;
  assert.equal(priv.length, 2, "denied paths (.env) are hidden");
  assert.equal(priv[0].protected, true);
  assert.deepEqual((await call("security_privacy_get", { dir: "public_html/admin" })).json.users, ["alice"]);
  assert.ok((await call("security_privacy_get", { dir: "../other" })).error);

  const apps = (await call("nodejs_apps_list")).text;
  assert.ok(apps.includes("CPANEL_API_TOKEN") && !apps.includes("SECRET-TOKEN-VALUE"), "env values never shown");

  const restore = (await call("backups_restore_list")).json;
  assert.equal(restore.length, 1, "denied files hidden in backups too");
  assert.equal((await call("backups_restore_find", { path: "public_html/index.php" })).json[0].path, "/public_html/index.php");
  assert.ok((await call("backups_restore_find", { path: "public_html/.env" })).error);
  assert.equal((await call("ftp_sessions_list")).json.total, 1);
});

test("audit_security_get: findings sorted by severity, failed checks reported", async () => {
  const routes = { ...ROUTES, "LangPHP/php_get_vhost_versions": () => ok([{ vhost: "example.org", version: "ea-php80" }, { vhost: "example.com", version: "ea-php84" }]) };
  const { call } = await connect(fakeFetch(routes));
  const a = (await call("audit_security_get")).json;
  assert.equal(a.findings[0].severity, "high");
  const msgs = a.findings.map((f) => f.message).join("\n");
  assert.match(msgs, /Remote MySQL allows '%'/);
  assert.match(msgs, /example\.org: PHP 8\.0 no longer receives security fixes/);
  assert.match(msgs, /ModSecurity is off for: example\.org/);
  assert.match(msgs, /example\.org: DKIM MISSING/);
  assert.match(msgs, /Last cPanel login from 198\.51\.100\.7/);
  assert.ok(!/example\.com: PHP 8\.4/.test(msgs));
  assert.ok(a.not_checked.some((x) => x.area === "autossl"), "a check that fails is reported, not fatal");
  assert.ok(a.summary.high >= 2);
});

test("toolsets: only the chosen profiles and branches are exposed, core tools always", async () => {
  const { client, call } = await connect(fakeFetch(ROUTES), { CPANEL_TOOLSETS: "database,ssl,nope" }, { settings: { warnings: [], mail: { accounts: [] }, files: { deny: [] }, statePath: "/tmp/x", pagination: { enabled: true, ttlMinutes: 10 } } });
  const names = (await client.listTools()).tools.map((t) => t.name);
  assert.ok(names.includes("mysql_databases_list") && names.includes("ssl_certificates_list"));
  assert.ok(names.includes("capabilities_get") && names.includes("account_overview_get") && names.includes("account_info_get"));
  assert.ok(!names.includes("files_list") && !names.includes("email_forwarders_list") && !names.includes("dns_zone_get"));
  const cap = (await call("capabilities_get")).json;
  const files = cap.tools.find((t) => t.name === "files_list");
  assert.equal(files.status, "disabled_by_config");
  assert.match(files.reason, /toolsets/);
});

test("detection reasons are short, without Perl stack traces", async () => {
  const { shortReason } = await import("../dist/detection.js");
  const perl = "CCS::list_delegates failed: Failed to load module “CCS”: Can't locate Cpanel/API/CCS.pm in @INC (you may need to install the Cpanel::API::CCS module) (@INC entries checked: /usr/local/cpanel /usr/local/cpanel/plugins) at (eval 7) line 1.\nBEGIN failed--compilation aborted at (eval 7) line 1.\n\nThe system failed to load the module";
  const r = shortReason(perl);
  assert.ok(!r.includes("@INC entries") && !r.includes("\n") && r.length <= 240, r);
  assert.match(r, /CCS::list_delegates failed/);
  assert.equal(shortReason("x".repeat(500)).length, 238);
});
