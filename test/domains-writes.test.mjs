// Level 1, group 4: redirects, subdomains and aliases against a fake cPanel that keeps them.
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
import { redirectBack, redirectLoops } from "../dist/writes.js";

function fakeDomains({ uapiPark = true, parkRefuses = false, addFails = 0 } = {}) {
  const home = "/home/demo";
  const roots = { "example.com": `${home}/public_html`, "shop.net": `${home}/shop`, "blog.example.com": `${home}/blog` };
  const subs = ["blog.example.com"], parked = [];
  const files = { [`${home}/public_html`]: "dir", [`${home}/public_html/docs`]: "dir", [`${home}/private`]: "dir", [`${home}/notes.txt`]: "file", [`${home}/cpmcp`]: "dir" };
  const redirects = [
    { domain: "example.com", sourceurl: "/hand", destination: "https://example.com/x", kind: "redirectmatch", statuscode: "301", type: "permanent", docroot: roots["example.com"] },
    { domain: "ALL", sourceurl: "/all", destination: "https://example.com/y", kind: "rewrite", statuscode: "301", type: "permanent" },
  ];
  const calls = [], state = { addFails };
  const ok = (data) => ({ result: { status: 1, data, errors: null, messages: null, metadata: {}, warnings: null } });
  const ko = (m) => ({ result: { status: 0, errors: [m], data: null } });
  const f = async (url) => {
    const u = new URL(url), q = u.searchParams;
    const send = (x) => new Response(JSON.stringify(x));
    if (u.pathname === "/json-api/cpanel") {
      const key = `${q.get("cpanel_jsonapi_module")}/${q.get("cpanel_jsonapi_func")}`;
      calls.push({ key: `api2 ${key}`, domain: q.get("domain") });
      if (key === "Park/park") {
        if (parkRefuses) return send({ cpanelresult: { data: [{ result: 0, reason: "nameservers do not point here" }], event: { result: 1 } } });
        parked.push(q.get("domain")); return send({ cpanelresult: { data: [{ result: 1 }], event: { result: 1 } } });
      }
      return send({ cpanelresult: { error: "no" } });
    }
    const key = u.pathname.replace("/execute/", "");
    if (/add_redirect|delete_redirect|addsubdomain|park$/.test(key)) calls.push({ key, ...Object.fromEntries(q) });
    const routes = {
      "DomainInfo/list_domains": () => ok({ main_domain: "example.com", addon_domains: ["shop.net"], sub_domains: subs, parked_domains: parked }),
      "DomainInfo/domains_data": () => ok({ main_domain: { domain: "example.com", documentroot: roots["example.com"] }, addon_domains: [{ domain: "shop.net", documentroot: roots["shop.net"] }], sub_domains: subs.map((d) => ({ domain: d, documentroot: roots[d] })), parked_domains: [] }),
      "Variables/get_user_information": () => ok({ user: "demo", home }),
      "Features/list_features": () => ok({}),
      "Fileman/get_file_information": () => (files[q.get("path")] ? ok({ type: files[q.get("path")] }) : ko("The file does not exist.")),
      "Mime/list_redirects": () => ok(redirects),
      "Mime/add_redirect": () => {
        if (state.addFails > 0) { state.addFails--; return ko("disk full"); }
        const www = q.get("redirect_www");
        redirects.push({ domain: (www === "2" ? "www." : "") + q.get("domain"), sourceurl: q.get("src"), destination: q.get("redirect"), kind: "rewrite", statuscode: q.get("type") === "permanent" ? "301" : "302", type: q.get("type") === "permanent" ? "permanent" : "temporary", matchwww: www === "0" ? 1 : 0, wildcard: Number(q.get("redirect_wildcard")), docroot: roots[q.get("domain")] });
        return ok(null);
      },
      "Mime/delete_redirect": () => { const i = redirects.findIndex((r) => r.domain === q.get("domain") && r.sourceurl === q.get("src") && r.docroot === q.get("docroot")); if (i < 0) return ko("none"); redirects.splice(i, 1); return ok(null); },
      "SubDomain/addsubdomain": () => { const d = `${q.get("domain")}.${q.get("rootdomain")}`; subs.push(d); roots[d] = home + q.get("dir"); return ok(null); },
      ...(uapiPark ? { "Park/park": () => { parked.push(q.get("domain")); return ok(null); } } : {}),
    };
    return send(routes[key] ? routes[key]() : { result: { status: 0, errors: [`Failed to load module “${key.split("/")[0]}”`] } });
  };
  return { f, redirects, subs, parked, calls, state };
}

async function connect({ raw = {}, fake = fakeDomains() } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "cpmcp-do-"));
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

const FREE = { raw: { write: { enabled: true, approval: "connector_only" } } };

test("redirects: create, replace, delete, each undo restores the previous state", async () => {
  const c = await connect(FREE);
  for (const t of ["domains_redirects_set", "domains_redirects_delete", "domains_subdomains_create", "domains_aliases_create"]) assert.ok((await c.names()).includes(t), t);
  const a = await c.call("domains_redirects_set", { domain: "example.com", path: "/old", to: "https://example.com/new" });
  assert.equal(a.error, false, a.text);
  assert.equal(c.asked.length, 0, "inside the account, one page: not asked");
  const add = c.fake.calls.at(-1);
  assert.deepEqual({ ...add }, { key: "Mime/add_redirect", domain: "example.com", src: "/old", redirect: "https://example.com/new", type: "temp", redirect_wildcard: "0", redirect_www: "0" });
  assert.match(a.json.undo, /domains_redirects_delete avec domain = "example.com" et path = "\/old"/);
  assert.match((await c.call("domains_redirects_set", { domain: "example.com", path: "/old", to: "https://example.com/new" })).text, /already exists/);
  const b = await c.call("domains_redirects_set", { domain: "example.com", path: "/old/", to: "https://shop.net/", type: "permanent", www: "without", wildcard: true });
  assert.equal(b.error, false, b.text);
  assert.deepEqual(b.json.result.previous, { path: "/old", to: "https://example.com/new", type: "temporary", www: "both", wildcard: false });
  assert.match(b.json.undo, /to = "https:\/\/example.com\/new", type = "temporary", www = "both", wildcard = false/);
  assert.equal(c.fake.redirects.filter((r) => /old/.test(r.sourceurl)).length, 1, "replaced, not added");
  assert.equal(c.fake.calls.at(-1).redirect_www, "1"); assert.equal(c.fake.calls.at(-1).redirect_wildcard, "1");
  const d = await c.call("domains_redirects_delete", { domain: "example.com", path: "/old" });
  assert.equal(d.error, false, d.text);
  assert.match(d.json.undo, /type = "permanent", www = "without", wildcard = true/);
  assert.equal(c.fake.redirects.length, 2, "only the ones there at the start");
  assert.match((await c.call("domains_redirects_delete", { domain: "example.com", path: "/old" })).text, /No redirect/);
  const w = await c.call("domains_redirects_set", { domain: "example.com", path: "/w", to: "https://shop.net/", www: "only" });
  assert.equal(w.json.result.redirect.www, "only");
  assert.equal((await c.call("domains_redirects_delete", { domain: "example.com", path: "/w" })).error, false);
});

test("redirects: outside the account, home page and whole site always asked; loops and bad values refused", async () => {
  const c = await connect(FREE);
  await c.call("domains_redirects_set", { domain: "shop.net", path: "/a", to: "https://elsewhere.org/" });
  assert.equal(c.asked.length, 1); assert.match(c.asked[0], /site extérieur au compte \(elsewhere\.org\)/);
  await c.call("domains_redirects_set", { domain: "shop.net", to: "https://example.com/" });
  assert.equal(c.asked.length, 2); assert.match(c.asked[1], /page d'accueil de shop\.net/);
  await c.call("domains_redirects_set", { domain: "blog.example.com", to: "https://example.com/", wildcard: true });
  assert.equal(c.asked.length, 3); assert.match(c.asked[2], /tout le site blog\.example\.com/);
  const n = c.fake.redirects.length;
  const no = async (args, re) => assert.match((await c.call("domains_redirects_set", { domain: "example.com", path: "/p", to: "https://shop.net/", ...args })).text, re);
  await no({ to: "https://example.com/p/" }, /endless loop/);
  await no({ to: "https://www.example.com/p/x", wildcard: true }, /endless loop/);
  await no({ to: "https://user:pw@shop.net/" }, /user name or a password/);
  await no({ to: "javascript:alert(1)" }, /full address/);
  await no({ to: "/relative" }, /full address/);
  await no({ path: "p" }, /path starting with/);
  await no({ domain: "other.org" }, /not a domain of this cPanel account/);
  await no({ path: "/hand" }, /cannot write back/);
  assert.match((await c.call("domains_redirects_delete", { domain: "example.com", path: "/hand" })).text, /remove it in cPanel/);
  assert.match((await c.call("domains_redirects_delete", { domain: "example.com", path: "/all" })).text, /No redirect/, "an all-domains redirect is not this domain's");
  assert.equal(c.fake.redirects.length, n);
  assert.equal(redirectLoops("a.com", { path: "/x", to: "https://www.a.com/x", www: "without", wildcard: false }), false, "www is not caught by a rule without www");
  assert.equal(redirectLoops("a.com", { path: "/x", to: "https://a.com/xy", www: "both", wildcard: true }), false);
  assert.equal(redirectBack({ domain: "a.com", sourceurl: "/x", destination: "https://b.com/", kind: "rewrite", statuscode: "307" }), null);
});

test("redirects: when the replacement fails, the previous redirect is put back", async () => {
  const c = await connect(FREE);
  await c.call("domains_redirects_set", { domain: "example.com", path: "/k", to: "https://shop.net/1" });
  c.fake.state.addFails = 1;
  const r = await c.call("domains_redirects_set", { domain: "example.com", path: "/k", to: "https://shop.net/2" });
  assert.equal(r.error, true); assert.match(r.text, /disk full.*put back/);
  assert.equal(c.fake.redirects.find((x) => x.sourceurl === "/k").destination, "https://shop.net/1");
  c.fake.state.addFails = 2;
  assert.match((await c.call("domains_redirects_set", { domain: "example.com", path: "/k", to: "https://shop.net/2" })).text, /could NOT be put back: domains_redirects_set avec/);
});

test("subdomains: folder imposed, private folders refused, publishing an existing folder always asked", async () => {
  const c = await connect(FREE);
  const a = await c.call("domains_subdomains_create", { name: "new", parent_domain: "example.com", document_root: "sites/new" });
  assert.equal(a.error, false, a.text);
  assert.equal(c.asked.length, 0);
  assert.deepEqual(c.fake.calls.at(-1), { key: "SubDomain/addsubdomain", domain: "new", rootdomain: "example.com", dir: "/sites/new", disallowdot: "0" });
  assert.equal(a.json.result.document_root, "/home/demo/sites/new");
  // below a subdomain: cPanel wants the real domain and a name with a dot
  const b = await c.call("domains_subdomains_create", { name: "fr", parent_domain: "blog.example.com", document_root: "sites/fr" });
  assert.equal(b.error, false, b.text);
  assert.equal(c.fake.calls.at(-1).domain, "fr.blog"); assert.equal(c.fake.calls.at(-1).rootdomain, "example.com");
  await c.call("domains_subdomains_create", { name: "docs", parent_domain: "example.com", document_root: "public_html/docs" });
  assert.equal(c.asked.length, 0, "already public: not asked");
  await c.call("domains_subdomains_create", { name: "priv", parent_domain: "example.com", document_root: "private" });
  assert.equal(c.asked.length, 1); assert.match(c.asked[0], /rend public le contenu/);
  const n = c.fake.subs.length;
  const no = async (args, re) => assert.match((await c.call("domains_subdomains_create", { name: "z", parent_domain: "example.com", document_root: "sites/z", ...args })).text, re);
  await no({ name: "blog" }, /already exists/);
  await no({ name: "webmail" }, /kept by cPanel/);
  await no({ name: "a_b" }, /letters, digits/);
  await no({ parent_domain: "other.org" }, /not a domain/);
  await no({ document_root: "/home/demo" }, /home folder itself/);
  await no({ document_root: "../other" }, /outside/i);
  for (const d of ["mail/example.com", "etc", "ssl", ".config/x"]) await no({ document_root: d }, /private folder|blocked/);
  await no({ document_root: "notes.txt" }, /is a file/);
  assert.equal(c.fake.subs.length, n);
});

test("domains: the connector's own domain and folder are always asked; a limited workspace refuses other sites", async () => {
  const c = await connect({ raw: { write: { enabled: true, approval: "connector_only" }, connector_protection: { domains: ["blog.example.com"], paths: ["cpmcp"] } } });
  await c.call("domains_redirects_set", { domain: "blog.example.com", path: "/q", to: "https://example.com/" });
  assert.equal(c.asked.length, 1); assert.match(c.asked[0], /connecteur lui-même/);
  await c.call("domains_subdomains_create", { name: "x", parent_domain: "example.com", document_root: "cpmcp/sub" });
  assert.equal(c.asked.length, 2);
  const w = await connect({ raw: { write: { enabled: true, approval: "connector_only" }, workspace: "shop" } });
  assert.match((await w.call("domains_redirects_set", { domain: "example.com", path: "/q", to: "https://shop.net/" })).text, /outside your workspace/i);
  assert.equal((await w.call("domains_redirects_set", { domain: "shop.net", path: "/q", to: "https://example.com/" })).error, false);
  assert.equal(w.fake.calls.filter((x) => x.key === "Mime/add_redirect").length, 1);
});

test("aliases: UAPI, else API 2; its refusal hidden in the data is reported", async () => {
  const c = await connect(FREE);
  const a = await c.call("domains_aliases_create", { domain: "alias.org" });
  assert.equal(a.error, false, a.text); assert.equal(a.json.result.shows_the_site_of, "example.com");
  assert.match((await c.call("domains_aliases_create", { domain: "alias.org" })).text, /already on this account/);
  assert.match((await c.call("domains_aliases_create", { domain: "x.example.com" })).text, /domains_subdomains_create/);
  assert.match((await c.call("domains_aliases_create", { domain: "www.other.org" })).text, /without www/);
  const old = await connect({ ...FREE, fake: fakeDomains({ uapiPark: false }) });
  assert.equal((await old.call("domains_aliases_create", { domain: "alias.org" })).error, false);
  assert.equal(old.fake.calls.at(-1).key, "api2 Park/park");
  const no = await connect({ ...FREE, fake: fakeDomains({ uapiPark: false, parkRefuses: true }) });
  assert.match((await no.call("domains_aliases_create", { domain: "alias.org" })).text, /nameservers do not point here/);
  assert.equal(no.fake.parked.length, 0);
});

test("diagnostics_impact_get says when an action would run at once, and why another is always asked", async () => {
  const c = await connect(FREE);
  const see = async (args) => (await c.call("diagnostics_impact_get", { tool: "domains_redirects_set", args })).json;
  const simple = await see({ domain: "example.com", path: "/p", to: "https://shop.net/" });
  assert.match(simple.would_be, /without asking/); assert.equal(simple.always_asked, undefined);
  const out = await see({ domain: "example.com", path: "/p", to: "https://elsewhere.org/" });
  assert.match(out.would_be, /approved by the user/); assert.match(out.always_asked, /extérieur au compte/);
  const strict = await connect();
  assert.match((await strict.call("diagnostics_impact_get", { tool: "domains_redirects_set", args: { domain: "example.com", path: "/p", to: "https://shop.net/" } })).json.would_be, /approved by the user/);
  assert.equal(c.fake.calls.filter((x) => !x.key.startsWith("api2 ")).length, 0, "no write call");
});
