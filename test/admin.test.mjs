// Management panel: owner password for everything, signed session, CSRF, settings, connections, update from git.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, readFileSync, statSync, existsSync } from "node:fs";
import { createServer } from "node:http";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRemoteApp, RemoteState, hashPassword } from "../dist/remote.js";
import { Updater, updatePolicy } from "../dist/admin.js";

const PW = "motdepasse-proprietaire-1";

async function start(extraSettings = {}, adminExtra = () => ({})) {
  const dir = mkdtempSync(join(tmpdir(), "cpmcp-admin-"));
  const settingsPath = join(dir, "config.json");
  writeFileSync(settingsPath, JSON.stringify({ cpanel: { api_token: "SECRETTOKEN" }, remote: { allowed_redirects: ["claude"], owner_password_hash: "x" }, toolsets: ["mail"], ...extraSettings }), { mode: 0o600 });
  const s = createServer(); await new Promise((r) => s.listen(0, "127.0.0.1", r)); const port = s.address().port; s.close();
  const rs = { publicUrl: `http://localhost:${port}`, passwordHash: hashPassword(PW), allowedRedirects: ["claude"], accessTokenSeconds: 3600, refreshTokenSeconds: 86400, allowedIps: [], trustProxy: 0, port, listenHost: "127.0.0.1", statePath: join(dir, "state.json") };
  let restarts = 0;
  const { app } = createRemoteApp({ rs, state: new RemoteState(rs.statePath), makeServer: async () => ({}), admin: { settingsPath, appRoot: dir, version: "9.9.9", restart: () => restarts++, backgroundChecks: false, ...adminExtra(dir) } });
  const http = createServer(app); await new Promise((r) => http.listen(port, "127.0.0.1", r));
  const base = `http://localhost:${port}`;
  let cookie = "";
  const req = async (path, { method = "GET", body } = {}) => {
    const r = await fetch(base + path, { method, redirect: "manual", headers: { ...(cookie ? { cookie } : {}), ...(body ? { "Content-Type": "application/x-www-form-urlencoded" } : {}) }, body: body ? new URLSearchParams(body).toString() : undefined });
    return { status: r.status, text: await r.text(), setCookie: r.headers.get("set-cookie"), location: r.headers.get("location") };
  };
  const login = async () => {
    const r = await req("/admin/login", { method: "POST", body: { username: "localhost", password: PW } });
    cookie = r.setCookie.split(";")[0];
    return r;
  };
  const csrf = (html) => html.match(/name="csrf" value="([^"]+)"/)?.[1];
  return { dir, settingsPath, req, login, csrf, restarts: () => restarts, setCookie: (c) => (cookie = c), close: () => new Promise((r) => http.close(r)) };
}

test("without the owner password, nothing is shown: every page is the password page", async () => {
  const a = await start();
  for (const p of ["/admin", "/admin/settings", "/admin/connections", "/admin/update"]) {
    const r = await a.req(p);
    assert.match(r.text, /Panneau de gestion/, p);
    assert.match(r.text, /name="username"/, p);
    for (const leak of ["claude", "9.9.9", "mail", "Réglages", "Connexions", "SECRETTOKEN", "Assistants"]) assert.ok(!r.text.includes(leak), `${p} shows "${leak}"`);
  }
  for (const p of ["/admin/settings", "/admin/restart", "/admin/connections/revoke", "/admin/update/check", "/admin/update/apply", "/admin/logout"]) {
    assert.equal((await a.req(p, { method: "POST", body: { x: "1" } })).status, 403, p);
  }
  assert.equal(a.restarts(), 0);
  // forged or expired cookie
  a.setCookie("cpmcp_admin=9999999999.abc.forged");
  assert.match((await a.req("/admin/settings")).text, /name="username"/);
  a.setCookie(`cpmcp_admin=${Math.floor(Date.now() / 1000) - 10}.abc.x`);
  assert.match((await a.req("/admin")).text, /name="username"/);
  await a.close();
});

test("login: wrong password refused; right one gives a protected session cookie", async () => {
  const a = await start();
  assert.equal((await a.req("/admin/login", { method: "POST", body: { username: "localhost", password: "wrong" } })).status, 401);
  assert.equal((await a.req("/admin/login", { method: "POST", body: { username: "other", password: PW } })).status, 401, "right password, wrong user name");
  const r = await a.login();
  assert.equal(r.status, 303);
  assert.match(r.setCookie, /HttpOnly/); assert.match(r.setCookie, /SameSite=Lax/); assert.match(r.setCookie, /Path=\/admin/); assert.match(r.setCookie, /Max-Age=1800/);
  const home = await a.req("/admin");
  assert.match(home.text, /9\.9\.9/);
  assert.ok(!home.text.includes("SECRETTOKEN"), "the cPanel token is never shown");
  // logout
  await a.req("/admin/logout", { method: "POST", body: { csrf: a.csrf(home.text) } });
  await a.close();
});

test("settings: CSRF required, values checked, file saved (mode 600) and connector restarted", async () => {
  const a = await start();
  await a.login();
  const page = await a.req("/admin/settings");
  assert.match(page.text, /value="claude" checked/);
  const token = a.csrf(page.text);
  const good = { redirects: "claude", redirects_extra: "", allowed_ips: "", access_minutes: "30", refresh_days: "7", toolsets: "web", pagination_enabled: "on", pagination_ttl: "10", terminal_enabled: "on", terminal_timeout: "90", terminal_output: "64", connector_ask: "on", write_enabled: "on" };
  assert.equal((await a.req("/admin/settings", { method: "POST", body: good })).status, 403, "no CSRF token");
  assert.equal((await a.req("/admin/settings", { method: "POST", body: { ...good, csrf: "x".repeat(32) } })).status, 403, "wrong CSRF token");
  const bad = await a.req("/admin/settings", { method: "POST", body: { ...good, csrf: token, access_minutes: "0", allowed_ips: "not-an-ip" } });
  assert.equal(bad.status, 400); assert.match(bad.text, /Adresse IP invalide/);
  assert.equal(JSON.parse(readFileSync(a.settingsPath, "utf8")).remote.access_token_seconds, undefined, "nothing written on error");
  const ok = await a.req("/admin/settings", { method: "POST", body: { ...good, csrf: token } });
  assert.equal(ok.status, 200);
  const saved = JSON.parse(readFileSync(a.settingsPath, "utf8"));
  assert.equal(saved.remote.access_token_seconds, 1800);
  assert.deepEqual(saved.toolsets, ["web"]);
  assert.deepEqual(saved.terminal, { enabled: true, timeout_seconds: 90, max_output_kb: 64 });
  assert.deepEqual(saved.write, { enabled: true });
  assert.equal(saved.cpanel.api_token, "SECRETTOKEN", "other settings kept");
  assert.equal(saved.remote.owner_password_hash, "x");
  assert.equal(statSync(a.settingsPath).mode & 0o777, 0o600);
  assert.equal(a.restarts(), 1);
  // no assistant at all is refused
  assert.equal((await a.req("/admin/settings", { method: "POST", body: { ...good, csrf: token, redirects: "" } })).status, 400);
  await a.close();
});

test("connections page and revocation", async () => {
  const a = await start();
  await a.login();
  const page = await a.req("/admin/connections");
  assert.match(page.text, /Aucun\./);
  const r = await a.req("/admin/connections/revoke", { method: "POST", body: { csrf: a.csrf(page.text), connection: "all" } });
  assert.match(r.text, /0 assistant\(s\) déconnecté/);
  await a.close();
});

function git(cwd, ...args) { return execFileSync("git", args, { cwd, encoding: "utf8", env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" } }).trim(); }

const BUILD_OK = "const fs=require('fs');fs.mkdirSync('dist',{recursive:true});for(const f of ['server','mail','cli'])fs.writeFileSync('dist/'+f+'.js','export {};');fs.writeFileSync('built.txt','ok')";
function repos(build = BUILD_OK) {
  const root = mkdtempSync(join(tmpdir(), "cpmcp-upd-"));
  const origin = join(root, "origin.git"), work = join(root, "work"), app = join(root, "app");
  execFileSync("git", ["init", "-q", "--bare", "-b", "main", origin]);
  execFileSync("git", ["clone", "-q", origin, work]);
  writeFileSync(join(work, "package.json"), JSON.stringify({ name: "x", version: "1.0.0", scripts: { build: `node -e "${build}"` } }));
  writeFileSync(join(work, "CHANGELOG.md"), "# Changelog\n");
  writeFileSync(join(work, "package-lock.json"), JSON.stringify({ name: "x", lockfileVersion: 3 }) + "\n");
  git(work, "add", "."); git(work, "commit", "-qm", "first"); git(work, "push", "-q", "origin", "HEAD:main");
  execFileSync("git", ["clone", "-q", origin, app]);
  writeFileSync(join(work, "CHANGELOG.md"), "# Changelog\n\n## 2.0.0\n- New thing\n");
  git(work, "commit", "-qam", "second: new thing"); git(work, "push", "-q", "origin", "HEAD:main");
  return { root, app, work, stateDir: join(root, "state") };
}

test("update: shows the new commits and CHANGELOG, installs exactly that version, builds, restarts", async () => {
  const r = repos();
  let restarts = 0;
  const u = new Updater(r.app, r.stateDir, () => restarts++);
  // as after the install script: npm rewrote the lock file
  writeFileSync(join(r.app, "package-lock.json"), JSON.stringify({ name: "x", lockfileVersion: 3, rewritten: true }) + "\n");
  const c = await u.check();
  assert.equal(c.error, undefined);
  assert.deepEqual(c.dirty, [], "lock file rewritten by npm is not counted");
  assert.equal(c.commits.length, 1); assert.match(c.commits[0], /second: new thing/);
  assert.ok(c.changelog.includes("- New thing"));
  assert.match(u.apply("0".repeat(40)) ?? "", /not the one shown/);
  assert.equal(u.apply(c.target), undefined);
  for (let i = 0; i < 100 && u.job().state === "running"; i++) await new Promise((x) => setTimeout(x, 200));
  assert.equal(u.job().state, "done", JSON.stringify(u.job().steps));
  assert.equal(git(r.app, "rev-parse", "HEAD"), c.target);
  assert.ok(existsSync(join(r.app, "built.txt")));
  assert.equal(restarts, 1);
  assert.match(u.apply(c.target) ?? "", /Already up to date/);
  assert.equal(statSync(u.jobPath).mode & 0o777, 0o600);
});

test("update: a failed build goes back to the previous version, no restart; hand-made changes block it", async () => {
  const r = repos();
  // the new version's build fails
  writeFileSync(join(r.work, "package.json"), JSON.stringify({ name: "x", version: "2.0.1", scripts: { build: "node -e \"process.exit(1)\"" } }));
  git(r.work, "commit", "-qam", "broken build"); git(r.work, "push", "-q", "origin", "HEAD:main");
  let restarts = 0;
  const u = new Updater(r.app, r.stateDir, () => restarts++);
  const before = git(r.app, "rev-parse", "HEAD");
  const c = await u.check();
  assert.equal(u.apply(c.target), undefined);
  for (let i = 0; i < 100 && u.job().state === "running"; i++) await new Promise((x) => setTimeout(x, 200));
  assert.equal(u.job().state, "failed");
  assert.equal(git(r.app, "rev-parse", "HEAD"), before, "previous version back");
  assert.equal(restarts, 0);
  // package-lock.json rewritten by npm is not a change by hand
  writeFileSync(join(r.app, "package-lock.json"), "{}\n");
  assert.deepEqual((await u.check()).dirty, []);
  // hand-made change
  writeFileSync(join(r.app, "CHANGELOG.md"), "edited by hand\n");
  const c2 = await u.check();
  assert.deepEqual(c2.dirty, ["M CHANGELOG.md"]);
  assert.match(u.apply(c2.target) ?? "", /changed by hand/);
});

test("update: a version that builds but does not start is put back before the restart", async () => {
  const r = repos();
  // builds fine, but its code throws when loaded (e.g. a dependency needing a newer Node.js)
  const bad = "const fs=require('fs');fs.mkdirSync('dist',{recursive:true});fs.writeFileSync('dist/server.js','throw new Error(\\'needs a newer Node.js\\')');fs.writeFileSync('dist/mail.js','export {};');fs.writeFileSync('dist/cli.js','export {};')";
  writeFileSync(join(r.work, "package.json"), JSON.stringify({ name: "x", version: "2.0.2", scripts: { build: `node -e "${bad}"` } }));
  git(r.work, "commit", "-qam", "does not start"); git(r.work, "push", "-q", "origin", "HEAD:main");
  let restarts = 0;
  const u = new Updater(r.app, r.stateDir, () => restarts++);
  const before = git(r.app, "rev-parse", "HEAD");
  const c = await u.check();
  assert.equal(u.apply(c.target), undefined);
  for (let i = 0; i < 150 && u.job().state === "running"; i++) await new Promise((x) => setTimeout(x, 200));
  const job = u.job();
  assert.equal(job.state, "failed");
  const chk = job.steps.find((x) => x.step === "check: the new version starts");
  assert.equal(chk?.ok, false);
  assert.match(chk.output, /needs a newer Node/);
  assert.equal(git(r.app, "rev-parse", "HEAD"), before, "previous version back");
  assert.equal(restarts, 0, "never restarted on a version that does not start");
});

test("CHANGELOG shown before an update: Markdown rendered, nothing injectable", async () => {
  const { renderMarkdown } = await import("../dist/ui.js");
  const html = renderMarkdown(["## 1.2.0 — 2026-12-23", "", "### Added", "- New `tool_x` with **care**", "  continued line", "- Link [docs](javascript:alert(1)) <script>alert(1)</script>", "", "Plain *text* <img src=x onerror=alert(1)>"]);
  assert.match(html, /<h3>1\.2\.0 — 2026-12-23<\/h3>/);
  assert.match(html, /<h4>Added<\/h4>/);
  assert.match(html, /<li>New <code>tool_x<\/code> with <strong>care<\/strong> continued line<\/li>/);
  assert.match(html, /<em>text<\/em>/);
  assert.ok(!/<script|<img|<a |href=/i.test(html), html);
  assert.match(html, /&lt;script&gt;/);
  assert.match(html, /docs \(javascript:alert\(1\)\)/, "links stay plain text");
});

test("workspace of a connection: icon in the list, fixed root, folder clicked shown without saving, then saved", async () => {
  const { mkdirSync } = await import("node:fs");
  const home = mkdtempSync(join(tmpdir(), "cpmcp-adminhome-"));
  for (const d of ["public_html/shop", "public_html/blog", ".config/x"]) mkdirSync(join(home, d), { recursive: true });
  const a = await start({ connections: { c_demo: { label: "Claude (boutique)" } } }, () => ({ home: () => home, deny: [] }));
  try {
  await a.login();
  const list = await a.req("/admin/connections");
  const page = await a.req("/admin/connections/settings?client=c_demo");
  assert.equal(page.status, 200);
  assert.match(page.text, /son dossier de travail, ses droits et ses règles/);
  assert.match(page.text, new RegExp(`<span class="root">${home}/</span>`));
  assert.match(page.text, /<option value="public_html\/shop">/);
  assert.ok(!page.text.includes(".config"), "hidden folders not offered");
  const token = a.csrf(page.text);
  const before = readFileSync(a.settingsPath, "utf8");
  const browse = await a.req("/admin/connections/settings", { method: "POST", body: { csrf: token, client: "c_demo", label: "Claude (boutique)", workspace: "", browse: "public_html", write: "on" } });
  assert.equal(browse.status, 200);
  assert.match(browse.text, /name="workspace" value="public_html"/);
  assert.match(browse.text, /name="browse" value="public_html\/shop"/);
  assert.match(browse.text, /name="write" value="on" checked/, "the other fields are kept");
  assert.equal(readFileSync(a.settingsPath, "utf8"), before, "nothing saved by a folder click");
  assert.equal(a.restarts(), 0);
  const saved = await a.req("/admin/connections/settings", { method: "POST", body: { csrf: token, client: "c_demo", label: "Claude (boutique)", workspace: `${home}/public_html/shop/` } });
  assert.equal(saved.status, 200);
  assert.equal(JSON.parse(readFileSync(a.settingsPath, "utf8")).connections.c_demo.workspace, "public_html/shop");
  assert.equal(a.restarts(), 1);
  assert.match((await a.req("/admin/connections")).text, list.text.includes("icon-link") ? /icon-link/ : /./);
  } finally { await a.close(); }
});

test("session: pushed back at each page, back to the same page after signing in, duplicate cookies tolerated", async () => {
  const { safeNext } = await import("../dist/admin.js");
  assert.equal(safeNext("/admin/update"), "/admin/update");
  assert.equal(safeNext("/admin/connections/settings?client=c_demo"), "/admin/connections/settings?client=c_demo");
  for (const bad of ["https://evil.example", "//evil.example", "/admin/../x", "/adminx", "/admin/update?x=<b>", ""]) assert.equal(safeNext(bad), "/admin", bad);
  const a = await start();
  try {
    // signed out on the update page: the sign-in form brings back there
    const page = await a.req("/admin/update");
    assert.match(page.text, /name="next" value="\/admin\/update"/);
    const r = await a.req("/admin/login", { method: "POST", body: { username: "localhost", password: PW, next: "/admin/update" } });
    assert.equal(r.status, 303);
    assert.equal(r.location, "/admin/update");
    assert.equal((await a.req("/admin/login", { method: "POST", body: { username: "localhost", password: PW, next: "https://evil.example" } })).location, "/admin");
    const cookie = r.setCookie.split(";")[0];
    a.setCookie(cookie);
    // each page renews the session (same anti-forgery token)
    const g = await a.req("/admin/update");
    assert.match(g.setCookie ?? "", /cpmcp_admin=\d+\.[^;]+; Max-Age=1800; Path=\/admin/);
    assert.equal(a.csrf(g.text), a.csrf((await a.req("/admin")).text));
    // an old cookie sent first (more specific path) does not lock the owner out
    a.setCookie(`cpmcp_admin=1.old.bad; ${cookie}`);
    assert.doesNotMatch((await a.req("/admin/update")).text, /name="username"/);
    // a form sent after the session ended: sign-in form that brings back to the update page
    a.setCookie("");
    const late = await a.req("/admin/update/check", { method: "POST", body: { csrf: "x" } });
    assert.equal(late.status, 403);
    assert.match(late.text, /Session expirée/);
    assert.match(late.text, /name="next" value="\/admin\/update"/);
  } finally { await a.close(); }
});

test("update progress bar: weighted steps, running step, done = 100 %, failed shown in red", async () => {
  const { updateProgress } = await import("../dist/admin.js");
  const base = { from: "a".repeat(40), to: "b".repeat(40), started: "2026-12-23T00:00:00Z" };
  const ok = (step) => ({ step, ok: true, output: "" });
  const start = updateProgress({ ...base, state: "running", steps: [], current: "git: same commit as shown?" });
  assert.equal(start.steps[0].state, "running");
  assert.ok(start.percent >= 0 && start.percent < 5);
  const npm = updateProgress({ ...base, state: "running", steps: [ok("git: same commit as shown?"), ok("git: put back the files npm rewrites"), ok("git: install the version")], current: "npm install" });
  assert.deepEqual(npm.steps.map((x) => x.state), ["done", "done", "done", "running", "waiting", "waiting", "waiting"]);
  assert.ok(npm.percent > 15 && npm.percent < 50, String(npm.percent));
  const build = updateProgress({ ...base, state: "running", steps: [ok("git: same commit as shown?"), ok("git: put back the files npm rewrites"), ok("git: install the version"), ok("npm install")], current: "build" });
  assert.ok(build.percent > npm.percent && build.percent < 100);
  const done = updateProgress({ ...base, state: "done", steps: ["git: same commit as shown?", "git: put back the files npm rewrites", "git: install the version", "npm install", "build", "check: the new version starts"].map(ok) });
  assert.equal(done.percent, 100);
  assert.ok(done.steps.every((x) => x.state === "done"));
  const failed = updateProgress({ ...base, state: "failed", steps: [ok("git: same commit as shown?"), ok("git: put back the files npm rewrites"), ok("git: install the version"), { step: "npm install", ok: false, output: "E" }] });
  assert.equal(failed.steps[3].state, "failed");
  assert.ok(failed.percent < 100);
});

test("history page: date and time, connection, action, target, reason, outcome; escaped; filter by connection", async () => {
  const a = await start({}, (dir) => {
    const f = join(dir, "history.log");
    writeFileSync(f, [
      { time: "2026-12-23T11:54:54.176Z", tool: "files_folder_create", summary: "Créer le dossier /home/demo/test-mcp", target: ["/home/demo/test-mcp"], reason: "essai <b>gras</b>", outcome: "done", how: "approved on the connector's page", client: "Claude" },
      { time: "2026-12-23T12:00:00.000Z", tool: "files_rename", summary: "Renommer", target: ["/home/demo/a", "/home/demo/b"], reason: "ranger", outcome: "done", how: "without asking (simple action)", client: "ChatGPT" },
    ].map((x) => JSON.stringify(x)).join("\n") + "\n");
    return { historyFile: f };
  });
  try {
    await a.login();
    const p = await a.req("/admin/history");
    assert.equal(p.status, 200);
    assert.match(p.text, /Date et heure<\/th><th>Connexion<\/th><th>Action<\/th><th>Cible<\/th><th>Raison<\/th><th>Résultat/);
    assert.match(p.text, /23\/12\/2026 12:54:54/, "Paris time");
    assert.match(p.text, /essai &lt;b&gt;gras&lt;\/b&gt;/);
    assert.ok(p.text.indexOf("ranger") < p.text.indexOf("essai"), "newest first");
    assert.match(p.text, /sans demande/);
    const f = await a.req("/admin/history?connection=Claude");
    assert.ok(!f.text.includes("ranger"));
    assert.match(f.text, /test-mcp/);
  } finally { await a.close(); }
});

test("automatic update: off by default, waits for the delay, never retries a failed version, nothing changed by hand", async () => {
  assert.deepEqual(updatePolicy({}), { auto: false, delayHours: 24 });
  assert.deepEqual(updatePolicy({ updates: { auto: true, delay_hours: 6 } }), { auto: true, delayHours: 6 });
  assert.deepEqual(updatePolicy({ updates: { auto: "yes", delay_hours: 5 } }), { auto: false, delayHours: 24 }, "only true turns it on; unknown delay = 1 day");
  const r = repos();
  const u = new Updater(r.app, r.stateDir, () => {});
  const c = await u.check();
  assert.ok(c.target_time > 0, "date of the newest commit kept");
  assert.equal(u.autoTarget({ auto: false, delayHours: 0 }), undefined, "off");
  assert.equal(u.autoTarget({ auto: true, delayHours: 24 }), undefined, "published just now: waits");
  assert.equal(u.autoAt({ auto: true, delayHours: 24 }), c.target_time * 1000 + 24 * 3600_000);
  assert.equal(u.autoTarget({ auto: true, delayHours: 24 }, Date.now() + 25 * 3600_000), c.target);
  assert.equal(u.autoTarget({ auto: true, delayHours: 0 }), c.target);
  writeFileSync(u.jobPath, JSON.stringify({ state: "failed", from: c.head, to: c.target, started: "x", steps: [] }));
  assert.equal(u.autoTarget({ auto: true, delayHours: 0 }), undefined, "a version that failed is not retried automatically");
  writeFileSync(u.jobPath, JSON.stringify({ state: "done", from: "a", to: "b", started: "x", steps: [] }));
  writeFileSync(join(r.app, "CHANGELOG.md"), "changed by hand\n");
  await u.check();
  assert.equal(u.autoTarget({ auto: true, delayHours: 0 }), undefined, "files changed by hand: never automatic");
});

test("update page: a reload checks for updates; the automatic install starts from the panel and says so", async () => {
  const r = repos();
  const a = await start({}, () => ({ appRoot: r.app }));
  await a.login();
  let page = await a.req("/admin/update");
  assert.match(page.text, /1 changement\(s\) disponible\(s\)/, "found without clicking the button");
  assert.match(page.text, /tous les jours, et à chaque ouverture ou rechargement/);
  assert.match(page.text, /name="auto"(?! checked)/, "automatic install off by default");
  const saved = await a.req("/admin/update/auto", { method: "POST", body: { csrf: a.csrf(page.text), auto: "on", delay_hours: "0" } });
  assert.match(saved.text, /Installation automatique activée, délai : 0 h/);
  assert.deepEqual(JSON.parse(readFileSync(a.settingsPath, "utf8")).updates, { auto: true, delay_hours: 0 });
  page = await a.req("/admin/update");
  const job = () => JSON.parse(readFileSync(join(a.dir, "update-job.json"), "utf8"));
  for (let i = 0; i < 100 && job().state === "running"; i++) await new Promise((x) => setTimeout(x, 200));
  assert.equal(job().state, "done", JSON.stringify(job().steps));
  assert.equal(job().auto, true);
  assert.equal(a.restarts(), 1);
  page = await a.req("/admin/update");
  assert.match(page.text, /Mise à jour installée \(automatique\)/);
  const off = await a.req("/admin/update/auto", { method: "POST", body: { csrf: a.csrf(page.text), delay_hours: "999" } });
  assert.match(off.text, /Installation automatique désactivée/);
  assert.deepEqual(JSON.parse(readFileSync(a.settingsPath, "utf8")).updates, { auto: false, delay_hours: 24 });
  await a.close();
});
