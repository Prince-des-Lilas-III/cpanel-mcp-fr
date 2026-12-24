// Level 1, group 6: Git repositories and Node.js applications, against a fake cPanel.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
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

const H = "/home/demo";
function fake() {
  const repos = [
    { name: "site", repository_root: `${H}/public_html`, branch: "main", available_branches: ["main", "dev"], deployable: 1, source_repository: { remote_name: "origin", url: "https://github.com/demo/site.git" }, last_update: { identifier: "aaaaaaaaaaaa1111", message: "first" } },
    { name: "outils", repository_root: `${H}/outils`, branch: "main", available_branches: ["main", "v2"], deployable: 0, last_update: { identifier: "bbbbbbbbbbbb2222", message: "x" } },
  ];
  const apps = { api: { path: `${H}/api`, domain: "api.example.com", enabled: 1 } };
  const files = new Map([[`${H}/public_html/.cpanel.yml`, "---\ndeployment:\n  tasks:\n    - export DEPLOYPATH=/home/demo/public_html/\n    - /bin/cp -R site $DEPLOYPATH\n"], [`${H}/api/package.json`, "{}"], [`${H}/cl-app/app.js`, "x"], [`${H}/vide/readme.txt`, "x"]]);
  const dirs = new Set([`${H}/public_html`, `${H}/outils`, `${H}/api`, `${H}/cl-app`, `${H}/vide`]);
  const calls = [];
  const ok = (data) => new Response(JSON.stringify({ result: { status: 1, data, errors: null } }));
  const ko = (m) => new Response(JSON.stringify({ result: { status: 0, errors: [m], data: null } }));
  const f = async (url) => {
    const u = new URL(url), q = u.searchParams;
    if (u.pathname === "/json-api/cpanel") {
      const fn = `${q.get("cpanel_jsonapi_module")}::${q.get("cpanel_jsonapi_func")}`;
      calls.push({ key: fn, q: Object.fromEntries(q) });
      if (fn === "Fileman::mkdir") { dirs.add(`${q.get("path")}/${q.get("name")}`); return new Response(JSON.stringify({ cpanelresult: { data: [{}], event: { result: 1 } } })); }
      return new Response(JSON.stringify({ cpanelresult: { error: "unknown", event: { result: 0 } } }));
    }
    const key = u.pathname.replace("/execute/", "");
    calls.push({ key, q: Object.fromEntries(q) });
    const routes = {
      "DomainInfo/list_domains": () => ok({ main_domain: "example.com", addon_domains: [], sub_domains: ["api.example.com"], parked_domains: [] }),
      "DomainInfo/domains_data": () => ok({ main_domain: { domain: "example.com", documentroot: `${H}/public_html` }, sub_domains: [{ domain: "api.example.com", documentroot: `${H}/api` }] }),
      "Variables/get_user_information": () => ok({ user: "demo", home: H }),
      "Features/list_features": () => ok({}),
      "VersionControl/retrieve": () => ok(repos),
      "VersionControlDeployment/retrieve": () => ok([]),
      "VersionControl/update": () => { const r = repos.find((x) => x.repository_root === q.get("repository_root")); if (q.get("name")) r.name = q.get("name"); if (q.get("branch")) { r.pulled = (r.pulled ?? 0) + 1; if (r.branch !== q.get("branch")) r.branch = q.get("branch"); else r.last_update = { identifier: "cccccccccccc3333", message: "pulled" }; } return ok(r); },
      "VersionControlDeployment/create": () => ok({ deploy_id: "7", task_id: "t", log_path: `${H}/.cpanel/logs/vc_1_git_deploy.log` }),
      "PassengerApps/list_applications": () => ok(apps),
      "PassengerApps/enable_application": () => { apps[q.get("name")].enabled = 1; return ok(null); },
      "PassengerApps/disable_application": () => { apps[q.get("name")].enabled = 0; return ok(null); },
      "PassengerApps/ensure_deps": () => ok({ task_id: "00000000/abc", sse_url: "/sse" }),
      "Fileman/get_file_information": () => (dirs.has(q.get("path")) ? ok({ type: "dir" }) : files.has(q.get("path")) ? ok({ type: "file" }) : ko("The file does not exist.")),
      "Fileman/get_file_content": () => { const c = files.get(`${q.get("dir")}/${q.get("file")}`); return c === undefined ? ko("The file does not exist.") : ok({ content: c }); },
      "Fileman/save_file_content": () => { files.set(`${q.get("dir")}/${q.get("file")}`, q.get("content")); return ok({}); },
    };
    const h = routes[key];
    return h ? h() : ko(`Failed to load module “${key.split("/")[0]}”`);
  };
  return { f, repos, apps, files, dirs, calls };
}

async function connect() {
  const k = fake();
  const dir = mkdtempSync(join(tmpdir(), "cpmcp-git-"));
  const path = join(dir, "config.json");
  writeFileSync(path, JSON.stringify({ write: { enabled: true, approval: "connector_only" } }), { mode: 0o600 });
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

test("group 6 tools are offered", async () => {
  const names = await (await connect()).names();
  for (const n of ["git_repositories_modify", "git_repositories_pull", "git_deployments_run", "nodejs_apps_enable", "nodejs_apps_restart", "nodejs_apps_deps_install"]) assert.ok(names.includes(n), n);
});

test("git: rename without asking, branch of a non-site repo without asking, of a site asked; pull; refusals", async () => {
  const c = await connect();
  const r1 = await c.call("git_repositories_modify", { repository: "outils", name: "Outils internes" });
  assert.equal(r1.error, false, r1.text); assert.equal(c.asked.length, 0);
  assert.equal(c.k.repos[1].name, "Outils internes");
  assert.match(r1.json.undo, /name = "outils"/);
  const r2 = await c.call("git_repositories_modify", { repository: "outils", branch: "v2" });
  assert.equal(r2.error, false, r2.text); assert.equal(c.asked.length, 0, "not a website: not asked");
  assert.equal(c.k.repos[1].branch, "v2");
  assert.match(r2.json.undo, /branch = "main"/);
  await c.call("git_repositories_modify", { repository: `${H}/public_html`, branch: "dev" });
  assert.equal(c.asked.length, 1); assert.match(c.asked[0], /le site example\.com passe à la branche dev/);
  assert.match((await c.call("git_repositories_modify", { repository: "site", branch: "nope" })).text, /No branch nope/);
  assert.match((await c.call("git_repositories_modify", { repository: "site", branch: "dev" })).text, /Nothing to change/);
  assert.match((await c.call("git_repositories_modify", { repository: "inconnu", name: "x" })).text, /No Git repository "inconnu"/);
  const p = await c.call("git_repositories_pull", { repository: "site" });
  assert.equal(p.error, false, p.text); assert.equal(c.asked.length, 2, "pulling a site's code is asked");
  assert.match(c.asked[1], /remplacé par celui du dépôt distant/);
  assert.equal(p.json.result.changed, true); assert.equal(p.json.result.now, "cccccccccc");
  assert.match((await c.call("git_repositories_pull", { repository: "outils" })).text, /not cloned from a remote/);
});

test("git deploy: always asked with the .cpanel.yml shown; refused when not deployable", async () => {
  const c = await connect();
  const d = await c.call("git_deployments_run", { repository: "site" });
  assert.equal(d.error, false, d.text);
  assert.equal(c.asked.length, 1);
  assert.match(c.asked[0], /\.cpanel\.yml \(5 lignes\)/); assert.match(c.asked[0], /\/bin\/cp -R site/);
  assert.equal(d.json.result.deploy_id, "7");
  assert.match((await c.call("git_deployments_run", { repository: "outils" })).text, /cannot be deployed/);
});

test("node apps: off asked, on not asked; restart by name or by folder (CloudLinux); deps always asked; refusals", async () => {
  const c = await connect();
  await c.call("nodejs_apps_enable", { name: "api", enabled: false });
  assert.equal(c.asked.length, 1); assert.match(c.asked[0], /ne répondra plus sur api\.example\.com/);
  assert.equal(c.k.apps.api.enabled, 0);
  const on = await c.call("nodejs_apps_enable", { name: "api", enabled: true });
  assert.equal(on.error, false, on.text); assert.equal(c.asked.length, 1);
  assert.match((await c.call("nodejs_apps_enable", { name: "api", enabled: true })).text, /already on/);
  assert.match((await c.call("nodejs_apps_enable", { name: "autre", enabled: true })).text, /No application named "autre"/);
  const rs = await c.call("nodejs_apps_restart", { app: "api" });
  assert.equal(rs.error, false, rs.text); assert.equal(c.asked.length, 1);
  assert.ok(c.k.files.has(`${H}/api/tmp/restart.txt`));
  assert.ok(c.k.calls.some((x) => x.key === "Fileman::mkdir" && x.q.name === "tmp"), "tmp created when missing");
  const cl = await c.call("nodejs_apps_restart", { app: "cl-app" });
  assert.equal(cl.error, false, cl.text);
  assert.ok(c.k.files.has(`${H}/cl-app/tmp/restart.txt`));
  assert.match((await c.call("nodejs_apps_restart", { app: "vide" })).text, /does not look like an application folder/);
  assert.match((await c.call("nodejs_apps_restart", { app: "absent" })).text, /No application named "absent" .* and no folder/);
  const deps = await c.call("nodejs_apps_deps_install", { name: "api" });
  assert.equal(deps.error, false, deps.text);
  assert.equal(c.asked.length, 2); assert.match(c.asked[1], /scripts d'installation/);
  assert.equal(c.k.calls.find((x) => x.key === "PassengerApps/ensure_deps").q.app_path, `${H}/api/`);
  assert.match((await c.call("nodejs_apps_deps_install", { name: "api", type: "pip" })).text, /has no requirements\.txt/);
});
