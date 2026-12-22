// Search, comparison, permissions, website structure, WordPress, backups, HTTP checks,
// diagnostics, monitoring, snapshots and access log analysis — against a fake cPanel
// (in-memory file system) and a fake web.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { buildServer } from "../dist/server.js";
import { CpanelClient } from "../dist/cpanel.js";
import { loadConfig } from "../dist/config.js";
import { isPrivateIp, checkUrl, hostsFrom, nodeFetch } from "../dist/http.js";

const ok = (data) => ({ result: { status: 1, data, errors: null, messages: null, metadata: {}, warnings: null } });
const ko = (msg) => ({ result: { status: 0, data: null, errors: [msg], messages: null, metadata: {}, warnings: null } });
const NOW = Math.floor(Date.now() / 1000);
const H = "/home/demo";

// path → string (file) or null (directory); modes optional
const VFS = {
  [H]: null,
  [`${H}/public_html`]: null,
  [`${H}/public_html/index.php`]: "<?php require 'wp-blog-header.php';",
  [`${H}/public_html/wp-config.php`]: "define('DB_PASSWORD', 'SECRET');",
  [`${H}/public_html/readme.html`]: "<html>WordPress 6.7.1</html>",
  [`${H}/public_html/xmlrpc.php`]: "<?php",
  [`${H}/public_html/config.php`]: "<?php $x = 1;",
  [`${H}/public_html/.htaccess`]: "RewriteEngine On",
  [`${H}/public_html/old.txt`]: "ligne 1\nligne 2\nligne 3\n",
  [`${H}/public_html/new.txt`]: "ligne 1\nligne deux\nligne 3\nligne 4\n",
  [`${H}/public_html/wp-includes`]: null,
  [`${H}/public_html/wp-includes/version.php`]: "<?php\n$wp_version = '6.7.1';\n$required_php_version = '7.2.24';\n",
  [`${H}/public_html/wp-admin`]: null,
  [`${H}/public_html/wp-content`]: null,
  [`${H}/public_html/wp-content/debug.log`]: "PHP Notice",
  [`${H}/public_html/wp-content/uploads`]: null,
  [`${H}/public_html/wp-content/plugins`]: null,
  [`${H}/public_html/wp-content/plugins/hello.php`]: "<?php\n/*\nPlugin Name: Hello Dolly\nVersion: 1.7.2\n*/",
  [`${H}/public_html/wp-content/plugins/akismet`]: null,
  [`${H}/public_html/wp-content/plugins/akismet/akismet.php`]: "<?php\n/**\n * Plugin Name: Akismet Anti-spam\n * Version: 5.3\n * Requires PHP: 7.2\n * Requires at least: 5.8\n */",
  [`${H}/public_html/wp-content/themes`]: null,
  [`${H}/public_html/wp-content/themes/twentytwentyfive`]: null,
  [`${H}/public_html/wp-content/themes/twentytwentyfive/style.css`]: "/*\nTheme Name: Twenty Twenty-Five\nVersion: 1.0\nRequires PHP: 7.2\n*/",
  [`${H}/sites`]: null,
  [`${H}/sites/Index`]: null,
  [`${H}/sites/Index/artisan`]: "#!/usr/bin/env php",
  [`${H}/sites/Index/composer.json`]: JSON.stringify({ name: "demo/app", require: { php: "^8.2", "laravel/framework": "^11.0" }, scripts: { secret: "do-not-return" } }),
  [`${H}/sites/Index/composer.lock`]: JSON.stringify({ packages: [
    { name: "laravel/framework", version: "v11.9.0", require: { php: "^8.2" } },
    { name: "old/lib", version: "1.0.0", require: { php: ">=7.2 <8.4" } },
    { name: "nophp/pkg", version: "2.0.0", require: {} },
    { name: "alt/pkg", version: "3.0.0", require: { php: "^7.4 || ^8.0" } },
  ], "packages-dev": [] }),
  [`${H}/access-logs`]: null,
  [`${H}/access-logs/example.com`]: [
    `203.0.113.45 - - [22/Dec/2026:10:01:02 +0100] "GET /?email=alice@example.net HTTP/1.1" 200 5120 "-" "Mozilla/5.0 (Windows NT 10.0)"`,
    `203.0.113.45 - - [22/Dec/2026:10:02:00 +0100] "GET /contact HTTP/1.1" 200 2048 "-" "Mozilla/5.0 (Windows NT 10.0)"`,
    `198.51.100.7 - - [22/Dec/2026:10:05:00 +0100] "POST /wp-login.php HTTP/1.1" 200 1000 "-" "python-requests/2.31"`,
    `198.51.100.7 - - [22/Dec/2026:10:05:01 +0100] "POST /wp-login.php HTTP/1.1" 200 1000 "-" "python-requests/2.31"`,
    `192.0.2.66 - - [22/Dec/2026:11:00:00 +0100] "GET /.env HTTP/1.1" 404 300 "-" "Mozilla/5.0 zgrab"`,
    `192.0.2.66 - - [22/Dec/2026:11:00:01 +0100] "GET /index.php?id=1%27%20OR%201=1 HTTP/1.1" 500 0 "-" "sqlmap/1.7"`,
    `2001:db8:abcd:12::5 - - [22/Dec/2026:11:30:00 +0100] "GET /contact HTTP/1.1" 200 2048 "-" "Googlebot/2.1"`,
    `garbage line`,
  ].join("\n"),
  [`${H}/backup-12.20.2026_10-00-00_demo.tar.gz`]: "",
  [`${H}/public_html/big.log`]: Array.from({ length: 3000 }, (_, i) => `line ${i + 1} ${i === 1500 ? "NEEDLE here" : "x".repeat(40)}`).join("\n"),
};
const MODES = {
  [`${H}/public_html/config.php`]: "0666",
  [`${H}/public_html/wp-content/uploads`]: "0777",
  [`${H}/public_html/old.txt`]: "0664",
};

const children = (dir) =>
  Object.keys(VFS).filter((p) => p !== dir && p.startsWith(dir + "/") && !p.slice(dir.length + 1).includes("/"));

const ROUTES = {
  "DomainInfo/list_domains": () => ok({ main_domain: "example.com", addon_domains: ["example.org"], sub_domains: [], parked_domains: [] }),
  "DomainInfo/domains_data": () => ok({ main_domain: { domain: "example.com", documentroot: `${H}/public_html`, ip: "192.0.2.10" }, addon_domains: [{ domain: "example.org", documentroot: `${H}/sites/Index`, ip: "192.0.2.10" }], sub_domains: [], parked_domains: [] }),
  "SubDomain/listsubdomains": () => ok([]),
  "Variables/get_user_information": () => ok({ user: "demo", home: H }),
  "Features/list_features": () => ok({ filemanager: 1 }),
  "Quota/get_quota_info": () => ok({ megabytes_used: 9300, megabyte_limit: 10240 }),
  "Fileman/list_files": (q) => {
    const dir = q.get("dir").replace(/\/$/, "");
    if (!(dir in VFS) || VFS[dir] !== null) return ko(`Directory does not exist: ${dir}`);
    const hidden = q.get("show_hidden") === "1";
    return ok(children(dir).filter((p) => hidden || !p.split("/").pop().startsWith(".")).map((p) => ({
      file: p.split("/").pop(), fullpath: p, type: VFS[p] === null ? "dir" : "file", size: VFS[p] === null ? 4096 : Buffer.byteLength(VFS[p]),
      nicemode: MODES[p] ?? (VFS[p] === null ? "0755" : "0644"), mtime: NOW - 3600,
    })));
  },
  "Fileman/get_file_information": (q) => (q.get("path") in VFS ? ok({ size: Buffer.byteLength(VFS[q.get("path")] ?? ""), path: q.get("path") }) : ko("No such file")),
  "Fileman/get_file_content": (q) => {
    const p = `${q.get("dir")}/${q.get("file")}`;
    if (p.includes("wp-config.php")) throw new Error("a sensitive file must never be requested");
    return typeof VFS[p] === "string" ? ok({ content: VFS[p] }) : ko("No such file");
  },
  "LangPHP/php_get_vhost_versions": () => ok([{ vhost: "example.com", version: "ea-php83" }, { vhost: "example.org", version: "ea-php80" }]),
  "Stats/get_site_errors": (q) => ok(q.get("domain") === "example.org" ? [
    { date: NOW - 60, entry: "[Tue Dec 22 10:00:00 2026] [client 203.0.113.9:5555] PHP Fatal error:  Uncaught Error: Call to undefined function foo() in /home/demo/sites/Index/index.php:12" },
    { date: NOW - 120, entry: "[Tue Dec 22 09:59:00 2026] [client 203.0.113.9:5556] PHP Fatal error:  Uncaught Error: Call to undefined function foo() in /home/demo/sites/Index/index.php:12" },
    { date: NOW - 90000, entry: "PHP Warning: something" },
  ] : [{ date: NOW - 7200, entry: "File does not exist: /home/demo/public_html/favicon.ico" }]),
  "SSL/installed_hosts": () => ok([]),
  "Mysql/get_host_notes": () => ok({}),
  "Mysql/list_databases": () => ok([{ database: "demo_index" }, { database: "demo_wp" }, { database: "demo_other" }]),
  "Restore/directory_listing": () => ok([{ name: "public_html", backupID: "weekly/2026-12-01" }]),
  "Restore/query_file_info": (q) => ok(q.get("path") === "/public_html/index.php" ? [{ backupID: "daily/2026-12-21", size: 40, mtime: NOW - 86400 }] : []),
  "ResourceUsage/get_usages": () => ok([{ id: "lvecpu", description: "CPU Usage", usage: 95, maximum: 100 }]),
};

function fakeFetch(routes) {
  return async (url) => {
    const u = new URL(url);
    const key = u.pathname.replace(/^\/execute\//, "");
    const h = routes[key];
    const body = h ? h(u.searchParams) : ko(`Unknown function ${key}`);
    return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
  };
}

// Fake web: URL → answer
const WEB = {
  "https://example.com/": { status: 301, headers: { location: "https://www.example.com/" } },
  "https://www.example.com/": { status: 200, headers: { "strict-transport-security": "max-age=31536000", "x-content-type-options": "nosniff", "set-cookie": ["sid=SECRETCOOKIE"], server: "Apache/2.4.62" }, body: "<html><title>Accueil</title>Bonjour le monde</html>" },
  "https://example.org/": { status: 500, headers: {}, body: "Internal Server Error" },
  "https://www.example.com/leave": { status: 302, headers: { location: "https://other.example.net/" } },
  "https://www.example.com/loop": { status: 302, headers: { location: "https://www.example.com/loop2" } },
  "https://www.example.com/loop2": { status: 302, headers: { location: "https://www.example.com/loop" } },
};
let webState = { ...WEB };
const fakeHttp = async (u) => {
  const r = webState[u.href];
  if (!r) return { status: 404, headers: {}, body: Buffer.from("not found"), truncated: false, ttfb_ms: 5 };
  return { status: r.status, headers: r.headers, body: Buffer.from(r.body ?? ""), truncated: false, ttfb_ms: 1200, tls: { authorized: true } };
};
const fakeTls = async (host) => ({ host, protocol: "TLSv1.3", cipher: "TLS_AES_256_GCM_SHA384", authorized: true, chain: [{ subject: host, issuer: "R11", days_left: 40 }], hostname_match: true, old_protocols: "TLS 1.0/1.1 accepted" });

async function connect(extra = {}) {
  const cfg = loadConfig({ CPANEL_HOST: "server.example.net", CPANEL_USERNAME: "demo", CPANEL_API_TOKEN: "TOKEN" });
  const ctx = { client: new CpanelClient(cfg, fakeFetch(ROUTES)), cfg, http: fakeHttp, tls: fakeTls, resolve: async (h) => (h === "example.org" ? ["198.51.100.99"] : ["192.0.2.10"]), ...extra };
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

// ---------------------------------------------------------------- HTTP safeguards (unit)

test("private and reserved addresses are always refused", () => {
  for (const ip of ["127.0.0.1", "10.1.2.3", "172.16.0.1", "172.31.255.255", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "224.0.0.1", "::1", "fd00::1", "fe80::1", "::ffff:127.0.0.1", "::ffff:10.0.0.1", "64:ff9b::a00:1", "not-an-ip"]) {
    assert.ok(isPrivateIp(ip), ip);
  }
  for (const ip of ["93.184.216.34", "1.1.1.1", "172.32.0.1", "2a00:1450:4007::1"]) assert.ok(!isPrivateIp(ip), ip);
});

test("only the account's domains, http(s), ports 80/443, no IP literal, no credentials", () => {
  const allowed = hostsFrom(["example.com"]);
  assert.equal(checkUrl("example.com", allowed).href, "https://example.com/");
  assert.equal(checkUrl("https://www.example.com/x", allowed).hostname, "www.example.com");
  for (const bad of ["https://evil.test/", "http://169.254.169.254/latest/meta-data/", "https://127.0.0.1/", "http://[::1]/", "https://example.com:8080/", "ftp://example.com/", "https://u:p@example.com/", "file:///etc/passwd", "https://example.com.evil.test/"]) {
    assert.throws(() => checkUrl(bad, allowed), undefined, bad);
  }
});

test("the real HTTP client refuses a name that resolves to a private address (checked at connection)", async () => {
  await assert.rejects(nodeFetch(new URL("http://localhost/"), "GET"), /non-public address/);
});

// ---------------------------------------------------------------- tools

test("files_search by name, extension and content; deny list respected", async () => {
  const { call } = await connect();
  const byName = (await call("files_search", { name: "*.php" })).json;
  const paths = byName.results.map((r) => r.path);
  assert.ok(paths.includes(`${H}/public_html/index.php`));
  assert.ok(!paths.some((p) => p.includes("wp-config.php")), "denied file never listed");
  assert.ok(byName.hidden_by_deny_list >= 1);
  const byContent = (await call("files_search", { content: "Akismet" })).json;
  assert.equal(byContent.results[0].path, `${H}/public_html/wp-content/plugins/akismet/akismet.php`);
  assert.equal(byContent.results[0].matches[0].line, 3);
  assert.ok((await call("files_search", {})).error);
});

test("files_compare shows a unified diff; sensitive files refused", async () => {
  const { call } = await connect();
  const r = (await call("files_compare", { path_a: "public_html/old.txt", path_b: "public_html/new.txt" })).json;
  assert.equal(r.identical, false);
  assert.equal(r.lines_added, 2); assert.equal(r.lines_removed, 1);
  assert.match(r.diff, /-ligne 2\n\+ligne deux/);
  assert.equal((await call("files_compare", { path_a: "public_html/old.txt", path_b: "public_html/old.txt" })).json.identical, true);
  assert.ok((await call("files_compare", { path_a: "public_html/wp-config.php", path_b: "public_html/old.txt" })).error);
});

test("security_permissions_list flags world-writable and group-writable entries", async () => {
  const { call } = await connect();
  const r = (await call("security_permissions_list", {})).json;
  const f = Object.fromEntries(r.findings.map((x) => [x.path.split("/").pop(), x]));
  assert.equal(f["config.php"].severity, "high");
  assert.equal(f["uploads"].severity, "high");
  assert.equal(f["old.txt"].severity, "medium");
  assert.equal(r.findings[0].severity, "high");
});

test("website_structure_get detects WordPress and Laravel without reading secrets", async () => {
  const { call } = await connect();
  const wp = (await call("website_structure_get", {})).json;
  assert.equal(wp.detected[0].name, "WordPress");
  assert.deepEqual(wp.entry_point, ["index.php"]);
  assert.ok(!wp.top_level.includes("wp-config.php"));
  const lv = (await call("website_structure_get", { domain: "example.org" })).json;
  assert.ok(lv.detected.some((d) => d.name === "Laravel"));
  assert.deepEqual(lv.composer.require, { php: "^8.2", "laravel/framework": "^11.0" });
  assert.ok(!JSON.stringify(lv).includes("do-not-return"), "composer scripts are not returned");
  assert.ok((await call("website_structure_get", { domain: "not-mine.test" })).error);
});

test("WordPress: installations, plugins and themes", async () => {
  const { call } = await connect();
  const s = (await call("wordpress_sites_list")).json;
  assert.equal(s.total, 1);
  assert.equal(s.sites[0].version, "6.7.1");
  assert.equal(s.sites[0].site_php, "ea-php83");
  const issues = s.sites[0].checks.map((c) => c.issue).join(" | ");
  assert.match(issues, /readme\.html/); assert.match(issues, /debug\.log/); assert.match(issues, /uploads is writable/);
  const p = (await call("wordpress_plugins_list", { path: "public_html" })).json;
  const ak = p.plugins.find((x) => x.folder === "akismet");
  assert.equal(ak.plugin_name, "Akismet Anti-spam"); assert.equal(ak.version, "5.3"); assert.equal(ak.requires_php, "7.2");
  assert.ok(p.plugins.some((x) => x.file === "hello.php" && x.plugin_name === "Hello Dolly"));
  const t = (await call("wordpress_themes_list", { path: "public_html" })).json;
  assert.equal(t.themes[0].theme_name, "Twenty Twenty-Five");
});

test("backups_integrity_get flags an empty archive and says it is a metadata check", async () => {
  const { call } = await connect();
  const r = (await call("backups_integrity_get")).json;
  assert.match(r.level, /metadata/);
  assert.ok(r.findings.some((f) => /empty/.test(f.message) && f.severity === "high"));
});

test("http_sites_check, http_url_get: redirects inside the account, cookies hidden, leaving the account not followed, loops detected", async () => {
  const { call } = await connect();
  const s = (await call("http_sites_check")).json;
  const com = s.sites.find((x) => x.domain === "example.com"), org = s.sites.find((x) => x.domain === "example.org");
  assert.equal(com.ok, true); assert.equal(com.final_url, "https://www.example.com/"); assert.equal(com.redirects, 1);
  assert.equal(org.ok, false); assert.equal(org.status, 500);
  const u = (await call("http_url_get", { url: "https://www.example.com/", expect_text: "Bonjour", expect_status: 200 })).json;
  assert.equal(u.title, "Accueil");
  assert.equal(u.expectations.text.found, true); assert.equal(u.expectations.status.ok, true);
  assert.ok(!JSON.stringify(u).includes("SECRETCOOKIE"));
  const leave = (await call("http_url_get", { url: "https://www.example.com/leave" })).json;
  assert.match(leave.error, /not followed/);
  assert.match((await call("http_url_get", { url: "https://www.example.com/loop" })).json.error, /loop/i);
  assert.ok((await call("http_url_get", { url: "http://169.254.169.254/" })).error);
});

test("security_headers_get and ssl_tls_get", async () => {
  const { call } = await connect();
  const h = (await call("security_headers_get", { url: "example.com" })).json;
  assert.equal(h.checks.find((c) => c.header === "strict-transport-security").ok, true);
  assert.equal(h.checks.find((c) => c.header === "content-security-policy").ok, false);
  assert.equal(h.version_leaks[0].header, "server");
  const t = (await call("ssl_tls_get", { domain: "example.com" })).json;
  assert.ok(t.issues.some((i) => /TLS 1\.0\/1\.1/.test(i)));
  assert.ok(t.issues.some((i) => /intermediate/.test(i)));
  assert.ok((await call("ssl_tls_get", { domain: "evil.test" })).error);
});

test("diagnostics_site_get: PHP fatal error and DNS pointing elsewhere, with evidence", async () => {
  const { call } = await connect();
  const d = (await call("diagnostics_site_get", { domain: "example.org" })).json;
  assert.equal(d.healthy, false);
  const php = d.probable_causes.find((c) => /PHP error/.test(c.cause));
  assert.equal(php.confidence, "high");
  assert.match(php.evidence.join(" "), /undefined function foo/);
  assert.ok(d.probable_causes.some((c) => /another server/.test(c.cause)));
  const fine = (await call("diagnostics_site_get", { domain: "example.com" })).json;
  assert.equal(fine.healthy, true); assert.deepEqual(fine.probable_causes, []);
});

test("diagnostics_performance_get, dependencies, scan, monitoring", async () => {
  const { call } = await connect();
  const p = (await call("diagnostics_performance_get", { domain: "example.com", samples: 2 })).json;
  assert.equal(p.samples.length, 2);
  assert.ok(p.observed.some((o) => /first byte/.test(o)));
  assert.ok(p.hypotheses_to_verify.some((h) => /CPU Usage/.test(h)));
  assert.ok(p.not_checked.some((n) => /network time/.test(n.what)));
  const m = (await call("diagnostics_dependencies_get")).json;
  const laravel = m.sites.find((s) => s.folder === `${H}/sites/Index`);
  assert.equal(laravel.databases_guessed[0].database, "demo_index");
  assert.match(laravel.databases_guessed[0].certainty, /uncertain/);
  const scan = (await call("diagnostics_scan")).json;
  assert.ok(scan.observed.some((f) => f.area === "errors" && /fatal/.test(f.message)));
  assert.ok(scan.observed.some((f) => f.area === "http" && /example\.org/.test(f.message)));
  assert.ok(scan.observed.some((f) => f.area === "disk"));
  assert.ok(scan.observed.every((f, i, a) => i === 0 || ["high", "medium", "low", "info"].indexOf(a[i - 1].severity) <= ["high", "medium", "low", "info"].indexOf(f.severity)));
  const st = (await call("monitoring_status_get")).json;
  assert.equal(st.status, "problem");
  const disk = (await call("monitoring_disk_get", { warn_percent: 80 })).json;
  assert.equal(disk.state, "warning");
  const errs = (await call("monitoring_errors_get")).json;
  const org = errs.domains.find((d) => d.domain === "example.org");
  assert.equal(org.by_type.php_fatal, 2); assert.equal(org.frequent[0].count, 2);
  assert.ok(!org.frequent[0].message.includes("203.0.113.9"), "client address removed from grouped messages");
});

test("snapshots: take before, compare after a regression", async () => {
  webState = { ...WEB };
  const { call } = await connect();
  const before = (await call("website_snapshot_take", { label: "before" })).json;
  assert.match(before.id, /^snap-/);
  webState["https://www.example.com/"] = { status: 503, headers: {}, body: "maintenance" };
  const cmp = (await call("website_snapshot_compare", { before: before.id })).json;
  assert.equal(cmp.verdict, "regressions found");
  assert.match(cmp.sites.find((s) => s.domain === "example.com").changes[0].change, /now failing/);
  assert.ok((await call("website_snapshot_compare", { before: "nope" })).error);
  webState = { ...WEB };
});

test("logs_access_analyze: counts, attacks, anonymised IPs, no query strings", async () => {
  const { call } = await connect();
  const r = await call("logs_access_analyze", {});
  const a = r.json;
  assert.equal(a.lines_analysed, 7); assert.equal(a.unparsed_lines, 1);
  assert.equal(a.suspicious.wp_login_posts, 2); assert.equal(a.suspicious.probes, 1); assert.equal(a.suspicious.sql_injection, 1);
  assert.equal(a.status_classes["2xx"], 5);
  assert.ok(a.visitors.robots >= 3);
  assert.ok(a.top_addresses_anonymised.some((x) => x.key === "203.0.113.0"));
  assert.ok(a.top_addresses_anonymised.some((x) => x.key === "2001:db8:abcd::"));
  for (const secret of ["203.0.113.45", "198.51.100.7", "alice@example.net", "2001:db8:abcd:12::5"]) assert.ok(!r.text.includes(secret), secret);
  const withQuery = (await call("logs_access_analyze", { keep_query: true })).text;
  assert.ok(withQuery.includes("alice@example.net"));
});

test("files_read: line range, search with context, and long results paginated with output_page_get", async () => {
  const { call } = await connect();
  const r = (await call("files_read", { path: "public_html/big.log", start_line: 10, lines: 3 })).json;
  assert.equal(r.total_lines, 3000); assert.equal(r.start_line, 10); assert.equal(r.end_line, 12); assert.equal(r.next_start_line, 13);
  assert.match(r.content, /^  10\| line 10 /);
  const s = (await call("files_read", { path: "public_html/big.log", search: "needle", around: 2 })).json;
  assert.deepEqual(s.matches, [1501]);
  assert.equal(s.content.split("\n").length, 5);
  assert.ok((await call("files_read", { path: "public_html/wp-config.php", search: "DB" })).error, "deny list still applies");
  // Full read of a long file: first page + cursor, then the next page
  const full = await call("files_read", { path: "public_html/big.log" });
  const m = full.text.match(/cursor "([^"]+)"/);
  assert.ok(m, "a cursor is given");
  const p2 = await call("output_page_get", { cursor: m[1] });
  assert.equal(p2.error, false);
  assert.match(p2.text, /^\[files_read, page 2\//);
  assert.ok((await call("output_page_get", { cursor: "nope:2" })).error);
});

test("error logs since a time; account overview", async () => {
  const { call } = await connect();
  const recent = (await call("errorlog_webserver_read", { domain: "example.org", since: "1h" })).json;
  assert.equal(recent.entries.length, 2);
  const all = (await call("errorlog_webserver_read", { domain: "example.org" })).json;
  assert.equal(all.entries.length, 3);
  assert.ok((await call("errorlog_webserver_read", { since: "yesterday-ish" })).error);
  const o = (await call("account_overview_get")).json;
  assert.equal(o.account.home, "/home/demo");
  assert.equal(o.disk.used_percent, 90.8);
  assert.deepEqual(o.websites.map((w) => [w.domain, w.php]), [["example.com", "ea-php83"], ["example.org", "ea-php80"]]);
  assert.deepEqual(o.databases, ["demo_index", "demo_wp", "demo_other"]);
  assert.ok(o.tools.available.includes("account_overview_get"));
  assert.ok(o.tools.unavailable.length > 0);
});

test("pagination can be turned off in the settings file", async () => {
  const settings = { path: "/tmp/x", found: true, warnings: [], mail: { accounts: [] }, files: { deny: [] }, statePath: "/tmp/cpmcp-test-state.json", cpanel: {}, remote: {}, pagination: { enabled: false, ttlMinutes: 10 } };
  const { call, client } = await connect({ settings });
  const names = (await client.listTools()).tools.map((t) => t.name);
  assert.ok(!names.includes("output_page_get"));
  const full = await call("files_read", { path: "public_html/big.log" });
  assert.ok(!/cursor/.test(full.text));
  assert.match(full.text, /pagination is off/);
});

test("diagnostics separate facts, probable causes, hypotheses and what was not checked", async () => {
  const { call } = await connect();
  const d = (await call("diagnostics_site_get", { domain: "example.org" })).json;
  assert.ok(d.observed.some((o) => /HTTP 500/.test(o.fact)));
  assert.ok(d.observed.some((o) => /fatal PHP error/.test(o.fact)));
  assert.ok(d.observed.some((o) => /other than this server/.test(o.fact)));
  assert.ok(d.probable_causes.every((c) => c.confidence !== "low"));
  assert.ok(d.hypotheses_to_verify.some((h) => /Old PHP version/.test(h.cause)), "PHP 8.0 suspicion is a hypothesis, not a cause");
  assert.ok(Array.isArray(d.not_checked));
  const s = (await call("diagnostics_scan", { include_http: false })).json;
  assert.ok(s.observed.length > 0);
  assert.ok(Array.isArray(s.hypotheses_to_verify));
  assert.ok(!s.observed.some((f) => f.severity === "info"), "info points are never presented as problems");
});

test("php_compatibility_check: declared requirements against a target version", async () => {
  const { call } = await connect();
  const r = (await call("php_compatibility_check", { domain: "example.org", target: "8.4" })).json;
  assert.equal(r.current_php, "8.0"); assert.equal(r.target_php, "8.4");
  assert.equal(r.verdict, "incompatible components declared");
  assert.deepEqual(r.incompatible.map((c) => c.component), ["old/lib 1.0.0"]);
  const byName = Object.fromEntries(r.components.map((c) => [c.component.split(" ")[0], c.status]));
  assert.equal(byName["laravel/framework"], "compatible");
  assert.equal(byName["alt/pkg"], "compatible");
  assert.equal(byName["nophp/pkg"], "not declared");
  assert.match(r.limits, /not a guarantee/);
  const old = (await call("php_compatibility_check", { domain: "example.org", target: "8.1" })).json;
  assert.ok(old.incompatible.some((c) => c.component.startsWith("laravel/framework")));
  const wp = (await call("php_compatibility_check", { target: "7.1" })).json;
  assert.ok(wp.incompatible.some((c) => /^WordPress/.test(c.component)));
  assert.ok(wp.incompatible.some((c) => /Akismet/.test(c.component)));
});

test("website_checks_run: custom checks, saved suite, new errors since a time", async () => {
  webState = { ...WEB };
  const { call } = await connect();
  const r = (await call("website_checks_run", {
    checks: [
      { url: "https://example.com/", expect_redirect_to: "https://www.example.com/", expect_text: "Bonjour", absent_text: "Fatal error" },
      { url: "https://example.org/", expect_status: 200 },
      { url: "https://www.example.com/", expect_text: "Contact" },
    ],
    save_as: "after-deploy", errors_since: "1h",
  })).json;
  assert.equal(r.passed, 1); assert.equal(r.failed, 2);
  assert.match(r.results[1].failures[0], /status 500, expected 200/);
  assert.match(r.results[2].failures[0], /"Contact" not found/);
  const org = r.new_errors.find((e) => e.domain === "example.org");
  assert.equal(org.count, 2);
  assert.equal(r.verdict, "failures");
  const lists = (await call("website_checks_list")).json;
  assert.equal(lists[0].name, "after-deploy"); assert.equal(lists[0].checks, 3);
  const again = (await call("website_checks_run", { suite: "after-deploy" })).json;
  assert.equal(again.results.length, 3);
  assert.ok((await call("website_checks_run", { checks: [{ url: "http://169.254.169.254/" }] })).error, "non-account address refused before any request");
});

test("backups_contents_check: files found in backups, missing ones flagged", async () => {
  const { call } = await connect();
  const r = (await call("backups_contents_check", { paths: ["public_html/index.php"] })).json;
  assert.match(r.level, /archives not opened/);
  assert.equal(r.files[0].in_backups, 1);
  assert.equal(r.files[0].newest.backup, "daily/2026-12-21");
  const auto = (await call("backups_contents_check")).json;
  assert.ok(auto.checked >= 1);
  assert.ok((await call("backups_contents_check", { paths: ["public_html/wp-config.php"] })).error, "deny list applies");
});
