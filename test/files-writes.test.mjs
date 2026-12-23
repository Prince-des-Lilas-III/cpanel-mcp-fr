// Level 1, group 1: file write tools against a fake cPanel that keeps a small file tree.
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

function fakeFs({ oldCpanel = false } = {}) {
  const H = "/home/demo";
  const fs = new Map([[H, { type: "dir", mode: "0711" }], [`${H}/public_html`, { type: "dir", mode: "0750" }], [`${H}/public_html/index.php`, { type: "file", mode: "0644", content: "<?php" }], [`${H}/.trash`, { type: "dir", mode: "0700" }]]);
  const trash = new Map([[`${H}/public_html/old.html`, "old"]]);
  const indexing = new Map();
  const calls = [];
  const ok = (data) => ({ result: { status: 1, data, errors: null, messages: null, metadata: {}, warnings: null } });
  const ko = (m) => ({ result: { status: 0, errors: [m], data: null } });
  const f = async (url) => {
    const u = new URL(url);
    const q = u.searchParams;
    if (u.pathname === "/json-api/cpanel") {
      const fn = `${q.get("cpanel_jsonapi_module")}::${q.get("cpanel_jsonapi_func")}`;
      calls.push(fn);
      const api2 = (data, err) => new Response(JSON.stringify({ cpanelresult: err ? { error: err, event: { result: 0 } } : { data: [data ?? {}], event: { result: 1 } } }));
      if (fn === "Fileman::mkdir") { const p = `${q.get("path")}/${q.get("name")}`; if (fs.has(p)) return api2(null, "exists"); fs.set(p, { type: "dir", mode: "0755" }); return api2({}); }
      if (fn === "Fileman::fileop" && q.get("op") === "chmod") { const e = fs.get(q.get("sourcefiles")); e.mode = "0" + q.get("metadata"); return api2({ result: 1 }); }
      if (fn === "Fileman::fileop" && q.get("op") === "rename") { const a = q.get("sourcefiles"), b = q.get("destfiles"); fs.set(b, fs.get(a)); fs.delete(a); return api2({ result: 1 }); }
      return api2(null, "unknown");
    }
    const key = u.pathname.replace("/execute/", "");
    calls.push(key);
    const routes = {
      "DomainInfo/list_domains": () => ok({ main_domain: "example.com", addon_domains: [], sub_domains: [], parked_domains: [] }),
      "Variables/get_user_information": () => ok({ user: "demo", home: H }),
      "Features/list_features": () => ok({ filemanager: 1 }),
      "Fileman/list_files": () => ok([]),
      "Fileman/get_file_information": () => { if (q.get("path") === H) return ko(`Le fichier « ${H} » n’est pas disponible.`); const e = fs.get(q.get("path")); return e ? ok({ type: e.type, nicemode: e.mode, size: (e.content ?? "").length, path: q.get("path") }) : ko(q.get("path").includes("fr-") ? "Le fichier « fr-x » n’est pas disponible." : "The file does not exist."); },
      "Fileman/get_file_content": () => ok({ content: "" }),
      "Fileman/save_file_content": () => { fs.set(`${q.get("dir")}/${q.get("file")}`, { type: "file", mode: "0644", content: q.get("content") ?? "" }); return ok({ path: `${q.get("dir")}/${q.get("file")}` }); },
      "Fileman/rename_file": () => { if (oldCpanel) return ko("The system could not find the function “rename_file” in the module “Fileman”."); const a = q.get("source"), b = q.get("destination"); if (fs.has(b)) return ko("The destination already exists."); fs.set(b, fs.get(a)); fs.delete(a); return ok({ src: a, dest: b }); },
      "Fileman/restore_from_trash": () => { const p = q.get("path"); if (!trash.has(p)) return ko("Not in the trash"); fs.set(p, { type: "file", mode: "0644", content: trash.get(p) }); trash.delete(p); return ok({ path: p }); },
      "DirectoryIndexes/get_indexing": () => ok([{ dir: q.get("dir"), type: indexing.get(q.get("dir")) ?? "inherit" }]),
      "DirectoryIndexes/set_indexing": () => { indexing.set(q.get("dir"), q.get("type")); return ok([{ dir: q.get("dir"), type: q.get("type") }]); },
      "DirectoryIndexes/list_directories": () => ok([]),
      "Fileman/getabsdir": () => ok({ path: H }),
    };
    const h = routes[key];
    return new Response(JSON.stringify(h ? h() : { result: { status: 0, errors: [`Failed to load module “${key.split("/")[0]}”`] } }));
  };
  return { f, fs, trash, indexing, calls };
}

async function connect({ raw = {}, answer = { action: "accept", content: { allow: true } }, clientId, fake = fakeFs() } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "cpmcp-fw-"));
  const path = join(dir, "config.json");
  writeFileSync(path, JSON.stringify({ write: { enabled: true }, ...raw }), { mode: 0o600 });
  const cfg = loadConfig({ CPANEL_HOST: "h.example.net", CPANEL_USERNAME: "demo", CPANEL_API_TOKEN: "T" });
  const base = { client: new CpanelClient(cfg, fake.f), cfg, settings: loadSettings({ CPANEL_MCP_CONFIG: path }) };
  const pre = await detect(base);
  const { server } = await buildServer(connectionCtx(base, clientId), pre);
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "t", version: "1" }, { capabilities: { elicitation: {} } });
  const asked = [];
  client.setRequestHandler(ElicitRequestSchema, async (req) => { asked.push(req.params.message); return answer; });
  await Promise.all([server.connect(a), client.connect(b)]);
  const call = async (name, args, { noReason = false } = {}) => {
    const a = { ...args };
    if (!noReason && !a.approval_id && !a.reason && name !== "diagnostics_impact_get") a.reason = "test du connecteur";
    const r = await client.callTool({ name, arguments: a });
    let json = null; try { json = JSON.parse(r.content[0].text); } catch {}
    return { error: !!r.isError, text: r.content[0].text, json };
  };
  const history = () => { try { return readFileSync(join(dir, "history.log"), "utf8").trim().split("\n").map((l) => JSON.parse(l)); } catch { return []; } };
  return { call, asked, fake, history, names: async () => (await client.listTools()).tools.map((t) => t.name) };
}

test("the six file tools are offered with the write right", async () => {
  const c = await connect();
  const n = await c.names();
  for (const t of ["files_folder_create", "files_create", "files_rename", "files_trash_restore", "files_indexes_set", "files_permissions_set"]) assert.ok(n.includes(t), t);
});

test("files_folder_create / files_create: created after approval, never overwrite, parent must exist", async () => {
  const c = await connect();
  const mk = await c.call("files_folder_create", { path: "public_html/test-mcp" });
  assert.equal(mk.error, false, mk.text);
  assert.ok(c.fake.fs.has("/home/demo/public_html/test-mcp"));
  assert.match(c.asked.at(-1), /Créer le dossier \/home\/demo\/public_html\/test-mcp/);
  assert.match((await c.call("files_folder_create", { path: "public_html/test-mcp" })).text, /already exists/);
  assert.match((await c.call("files_folder_create", { path: "nope/x" })).text, /parent folder does not exist/);
  const cr = await c.call("files_create", { path: "public_html/test-mcp/hello.txt", content: "Bonjour\nligne 2" });
  assert.equal(cr.error, false, cr.text);
  assert.equal(c.fake.fs.get("/home/demo/public_html/test-mcp/hello.txt").content, "Bonjour\nligne 2");
  assert.match(c.asked.at(-1), /2 ligne\(s\)/);
  const n = c.asked.length;
  const again = await c.call("files_create", { path: "public_html/index.php", content: "x" });
  assert.equal(again.error, true);
  assert.match(again.text, /never overwritten/);
  assert.equal(c.asked.length, n, "refused before asking");
  assert.equal(c.fake.fs.get("/home/demo/public_html/index.php").content, "<?php");
  assert.equal((await c.call("files_create", { path: ".env", content: "x" })).error, true, "blocked names stay blocked");
  assert.ok(c.history().some((h) => h.tool === "files_create" && h.outcome === "done"));
});

test("files_rename: same folder only, refused if taken, undo given; works on an older cPanel too", async () => {
  for (const oldCpanel of [false, true]) {
    const c = await connect({ fake: fakeFs({ oldCpanel }) });
    assert.equal((await c.call("files_rename", { path: "public_html/index.php", new_name: "../evil.php" })).error, true);
    const r = await c.call("files_rename", { path: "public_html/index.php", new_name: "test-index.php" });
    assert.equal(r.error, false, r.text);
    assert.ok(c.fake.fs.has("/home/demo/public_html/test-index.php") && !c.fake.fs.has("/home/demo/public_html/index.php"));
    assert.match(r.json.undo, /new_name = "index.php"/);
    if (oldCpanel) assert.ok(c.fake.calls.includes("Fileman::fileop"), "falls back to API2");
    c.fake.fs.set("/home/demo/public_html/taken.php", { type: "file", mode: "0644" });
    assert.match((await c.call("files_rename", { path: "public_html/test-index.php", new_name: "taken.php" })).text, /already exists/);
  }
});

test("files_trash_restore: back in place, refused if something is there", async () => {
  const c = await connect();
  const r = await c.call("files_trash_restore", { path: "public_html/old.html" });
  assert.equal(r.error, false, r.text);
  assert.equal(c.fake.fs.get("/home/demo/public_html/old.html").content, "old");
  c.fake.trash.set("/home/demo/public_html/index.php", "older");
  assert.match((await c.call("files_trash_restore", { path: "public_html/index.php" })).text, /already exists/);
});

test("files_indexes_set and files_permissions_set: before / after, undo, 777 refused", async () => {
  const c = await connect();
  const ix = await c.call("files_indexes_set", { dir: "public_html", indexing: "disabled" });
  assert.equal(ix.error, false, ix.text);
  assert.equal(c.fake.indexing.get("/home/demo/public_html"), "disabled");
  assert.match(ix.json.undo, /indexing = "inherit"/);
  const n = c.asked.length;
  for (const mode of ["777", "666", "757"]) {
    const r = await c.call("files_permissions_set", { path: "public_html/index.php", mode });
    assert.equal(r.error, true, mode);
    assert.match(r.text, /everyone write/);
  }
  assert.equal(c.asked.length, n, "refused before asking");
  assert.equal((await c.call("files_permissions_set", { path: "public_html/index.php", mode: "6444" })).error, true);
  const p = await c.call("files_permissions_set", { path: "public_html/index.php", mode: "600" });
  assert.equal(p.error, false, p.text);
  assert.equal(c.fake.fs.get("/home/demo/public_html/index.php").mode, "0600");
  assert.match(p.json.undo, /mode = "644"/);
});

test("a refusal in the window changes nothing; outside the workspace refused before asking", async () => {
  const no = await connect({ answer: { action: "accept", content: { allow: false } } });
  await no.call("files_folder_create", { path: "public_html/test-no" });
  assert.ok(!no.fake.fs.has("/home/demo/public_html/test-no"));
  const ws = await connect({ raw: { connections: { c1: { workspace: "public_html" } } }, clientId: "c1" });
  const r = await ws.call("files_folder_create", { path: "/home/demo/mail-test" });
  assert.equal(r.error, true);
  assert.match(r.text, /workspace/i);
  assert.equal(ws.asked.length, 0);
  const ok = await ws.call("files_folder_create", { path: "test-in-ws" });
  assert.equal(ok.error, false, ok.text);
  assert.ok(ws.fake.fs.has("/home/demo/public_html/test-in-ws"), "relative paths start from the workspace");
});

test("branch switches: files/permissions off removes only that tool", async () => {
  const c = await connect({ raw: { branches_off: ["files/permissions"] } });
  const n = await c.names();
  assert.ok(!n.includes("files_permissions_set"));
  assert.ok(n.includes("files_rename") && n.includes("files_create"));
});

test("a French cPanel's \"not available\" answer means the file is not there", async () => {
  const { NOT_THERE } = await import("../dist/writes.js");
  for (const m of ["Le fichier « test-mcp » n’est pas disponible.", "Le fichier n'existe pas.", "The file does not exist.", "No such file or directory", "Fichier introuvable"]) assert.match(m, NOT_THERE, m);
  assert.doesNotMatch("Permission denied", NOT_THERE);
  const c = await connect();
  const r = await c.call("files_folder_create", { path: "fr-dossier" });
  assert.equal(r.error, false, r.text);
});

test("a folder or file right in the home folder (cPanel gives no information on the home folder itself)", async () => {
  const c = await connect();
  const mk = await c.call("files_folder_create", { path: "test-mcp" });
  assert.equal(mk.error, false, mk.text);
  assert.ok(c.fake.fs.has("/home/demo/test-mcp"));
  const f = await c.call("files_create", { path: "test-root.txt", content: "x" });
  assert.equal(f.error, false, f.text);
});

test("missing UAPI functions are recognised in the server's words", async () => {
  const { missingFunction } = await import("../dist/writes.js");
  const { CpanelError } = await import("../dist/cpanel.js");
  for (const m of ["Fileman::rename_file failed: The system could not find the function “rename_file” in the module “Fileman”.", "Unknown function", "Failed to load module “CCS”"]) assert.ok(missingFunction(new CpanelError(m, "api")), m);
  assert.ok(!missingFunction(new CpanelError("The destination already exists.", "api")));
});

test("indexing read in every shape cPanel gives it; long contents shortened in the history", async () => {
  const { indexingOf, maskArgs } = await import("../dist/writes.js");
  assert.equal(indexingOf("disabled"), "disabled");
  assert.equal(indexingOf([{ type: "fancy" }]), "fancy");
  assert.equal(indexingOf({ state: "standard" }), "standard");
  assert.equal(indexingOf(null), "inherit");
  assert.equal(indexingOf("<b>x</b>"), "inherit");
  const long = "a".repeat(5000);
  const m = maskArgs({ path: "x", content: long, password: "p" });
  assert.equal(m.path, "x");
  assert.equal(m.password, "[masked]");
  assert.match(m.content, /^a{80}… \[5000 bytes\]$/);
});

test("every change needs a reason; the history keeps date, connection, action, target and reason", async () => {
  const c = await connect();
  const n = c.asked.length;
  const no = await c.call("files_folder_create", { path: "public_html/test-r" }, { noReason: true });
  assert.equal(no.error, true);
  assert.match(no.text, /Give a reason/);
  assert.equal(c.asked.length, n, "nothing asked without a reason");
  const ok = await c.call("files_folder_create", { path: "public_html/test-r", reason: "dossier pour les essais" });
  assert.equal(ok.error, false, ok.text);
  const h = c.history().filter((x) => x.outcome === "done").at(-1);
  assert.ok(h.time && !Number.isNaN(Date.parse(h.time)));
  assert.equal(h.tool, "files_folder_create");
  assert.match(h.summary, /Créer le dossier/);
  assert.deepEqual(h.target, ["/home/demo/public_html/test-r"]);
  assert.equal(h.reason, "dossier pour les essais");
  assert.ok(h.client);
  assert.match(c.asked.at(-1) ?? "", /Créer le dossier/);
});

test("simple changes without asking when chosen, except connector and opening access; terminal untouched", async () => {
  const c = await connect({ raw: { write: { enabled: true, approval: "connector_only" } } });
  const mk = await c.call("files_folder_create", { path: "public_html/test-s", reason: "essai sans demande" });
  assert.equal(mk.error, false, mk.text);
  assert.equal(c.asked.length, 0, "not asked");
  assert.match(mk.json.approval, /without asking/);
  assert.ok(c.fake.fs.has("/home/demo/public_html/test-s"));
  const h = c.history().at(-1);
  assert.equal(h.outcome, "done");
  assert.match(h.how, /without asking/);
  assert.equal(h.reason, "essai sans demande");
  // the guards still apply
  assert.match((await c.call("files_create", { path: "public_html/index.php", content: "x" })).text, /never overwritten/);
  // tightening permissions: simple; opening them: asked
  const tighter = await c.call("files_permissions_set", { path: "public_html/index.php", mode: "600" });
  assert.equal(tighter.error, false, tighter.text);
  assert.equal(c.asked.length, 0);
  await c.call("files_permissions_set", { path: "public_html/index.php", mode: "644" });
  assert.equal(c.asked.length, 1, "giving read access back to others is asked");
  assert.match(c.asked.at(-1), /Droits de/);
  // showing the file list to visitors: asked; hiding it: not
  await c.call("files_indexes_set", { dir: "public_html", indexing: "disabled" });
  assert.equal(c.asked.length, 1);
  await c.call("files_indexes_set", { dir: "public_html", indexing: "fancy" });
  assert.equal(c.asked.length, 2);
  // back to "as the parent" after "disabled": may open access, asked
  c.fake.indexing.set("/home/demo/public_html", "disabled");
  await c.call("files_indexes_set", { dir: "public_html", indexing: "inherit" });
  assert.equal(c.asked.length, 3);
  // per connection: the general setting can be overridden
  const strict = await connect({ raw: { write: { enabled: true, approval: "connector_only" }, connections: { c1: { write_approval: "always" } } }, clientId: "c1" });
  await strict.call("files_folder_create", { path: "public_html/test-t" });
  assert.equal(strict.asked.length, 1);
});
