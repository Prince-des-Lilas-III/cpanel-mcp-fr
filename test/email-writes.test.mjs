// Level 1, group 3 (first part): forwarders, default address, auto-responders, spam settings, against a fake cPanel.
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
import { responderDates, filterBack } from "../dist/writes.js";

function fakeMail() {
  const fwd = [{ dest: "contact@example.com", forward: "moi@example.com" }];
  const defaults = { "example.com": ":fail: No Such User Here", "example.org": "moi@example.com" };
  const responders = new Map([["conge@example.com", { subject: "Absent", from: "Moi", body: "Je suis absent.", is_html: 0, interval: 24, start: 1767000000, stop: 0, charset: "utf-8" }]]);
  const spam = { spam_enabled: 1, spam_box_enabled: 0, spam_auto_delete: 0, spam_auto_delete_score: 10, spam_status_changeable: 1 };
  let threshold = 5;
  const filters = new Map(); // key "account|name" → { rules, actions, enabled }
  const lists = [{ list: "news", domain: "example.com", listid: "news_example.com", accesstype: "public" }];
  const fkey = (q) => `${q.get("account") ?? ""}|${q.get("filtername")}`;
  const fromParams = (q) => {
    const rules = [], actions = [];
    for (let i = 1; q.get(`part${i}`); i++) rules.push({ part: q.get(`part${i}`), match: q.get(`match${i}`), val: q.get(`val${i}`), opt: q.get(`opt${i}`) ?? null });
    for (let i = 1; q.get(`action${i}`); i++) actions.push({ action: q.get(`action${i}`), dest: q.get(`dest${i}`) ?? undefined });
    return { rules, actions };
  };
  let failOn = null;
  const calls = [];
  const ok = (data) => ({ result: { status: 1, data, errors: null, messages: null, metadata: {}, warnings: null } });
  const ko = (m) => ({ result: { status: 0, errors: [m], data: null } });
  const f = async (url) => {
    const u = new URL(url), q = u.searchParams, key = u.pathname.replace("/execute/", "");
    calls.push({ key, q: Object.fromEntries(q) });
    if (failOn === key) return new Response(JSON.stringify(ko("refused by the fake")));
    const routes = {
      "DomainInfo/list_domains": () => ok({ main_domain: "example.com", addon_domains: ["example.org"], sub_domains: ["blog.example.com"], parked_domains: [] }),
      "Variables/get_user_information": () => ok({ user: "demo", home: "/home/demo" }),
      "Features/list_features": () => ok({}),
      "Email/list_forwarders": () => ok(fwd.filter((x) => !q.get("domain") || x.dest.endsWith("@" + q.get("domain")))),
      "Email/list_domain_forwarders": () => ok([]),
      "Email/add_forwarder": () => { fwd.push({ dest: q.get("email"), forward: q.get("fwdemail") }); return ok([{ email: q.get("email"), forward: q.get("fwdemail") }]); },
      "Email/delete_forwarder": () => { const i = fwd.findIndex((x) => x.dest === q.get("address") && x.forward === q.get("forwarder")); if (i < 0) return ko("no such forwarder"); fwd.splice(i, 1); return ok(null); },
      "Email/list_default_address": () => ok(Object.entries(defaults).filter(([d]) => !q.get("domain") || d === q.get("domain")).map(([domain, defaultaddress]) => ({ domain, defaultaddress }))),
      "Email/set_default_address": () => { const o = q.get("fwdopt"); defaults[q.get("domain")] = o === "fail" ? `:fail: ${q.get("failmsgs")}` : o === "blackhole" ? ":blackhole:" : q.get("fwdemail"); return ok([{ domain: q.get("domain"), dest: defaults[q.get("domain")] }]); },
      "Email/list_auto_responders": () => ok([...responders.entries()].filter(([a]) => a.endsWith("@" + q.get("domain"))).map(([email, r]) => ({ email, subject: r.subject }))),
      "Email/get_auto_responder": () => ok(responders.get(q.get("email")) ?? {}),
      "Email/add_auto_responder": () => { responders.set(`${q.get("email")}@${q.get("domain")}`, { subject: q.get("subject"), from: q.get("from"), body: q.get("body"), is_html: Number(q.get("is_html")), interval: Number(q.get("interval")), start: Number(q.get("start")), stop: Number(q.get("stop")) }); return ok(null); },
      "Email/delete_auto_responder": () => (responders.delete(q.get("email")) ? ok(null) : ko("none")),
      "Email/get_spam_settings": () => ok({ ...spam }),
      "SpamAssassin/get_user_preferences": () => ok({ required_score: [threshold] }),
      "SpamAssassin/update_user_preference": () => { threshold = Number(q.get("value")); return ok({ required_score: [threshold] }); },
      "Email/enable_spam_assassin": () => { spam.spam_enabled = 1; return ok(null); },
      "Email/disable_spam_assassin": () => { spam.spam_enabled = 0; return ok(null); },
      "Email/enable_spam_box": () => { spam.spam_box_enabled = 1; return ok(null); },
      "Email/disable_spam_box": () => { spam.spam_box_enabled = 0; return ok(null); },
      "Email/add_spam_filter": () => { spam.spam_auto_delete = 1; spam.spam_auto_delete_score = Number(q.get("required_score")); return ok(null); },
      "Email/disable_spam_autodelete": () => { spam.spam_auto_delete = 0; return ok(null); },
      "Email/list_filters": () => ok([...filters.entries()].filter(([k]) => k.startsWith((q.get("account") ?? "") + "|")).map(([k, f]) => ({ filtername: k.split("|")[1], enabled: f.enabled ? 1 : 0, rules: f.rules, actions: f.actions }))),
      "Email/get_filter": () => { const f = filters.get(fkey(q)); return f ? ok({ filtername: q.get("filtername"), rules: f.rules, actions: f.actions }) : ko("no filter"); },
      "Email/store_filter": () => { if (q.get("oldfiltername")) filters.delete(`${q.get("account") ?? ""}|${q.get("oldfiltername")}`); else if (filters.has(fkey(q))) return ko("A filter with that name already exists"); filters.set(fkey(q), { ...fromParams(q), enabled: true }); return ok({}); },
      "Email/delete_filter": () => (filters.delete(fkey(q)) ? ok(null) : ko("no filter")),
      "Email/disable_filter": () => { filters.get(fkey(q)).enabled = false; return ok(null); },
      "Email/enable_filter": () => { filters.get(fkey(q)).enabled = true; return ok(null); },
      "Email/list_lists": () => ok(lists),
      "Email/set_list_privacy_options": () => { const l = lists.find((x) => x.list === q.get("list")); if (!l) return ko("no list"); l.accesstype = q.get("archive_private") === "1" ? "private" : "public"; l.last = Object.fromEntries(q); return ok(null); },
    };
    const h = routes[key];
    return new Response(JSON.stringify(h ? h() : { result: { status: 0, errors: [`Failed to load module “${key.split("/")[0]}”`] } }));
  };
  return { f, fwd, defaults, responders, spam, calls, filters, lists, threshold: () => threshold, failOn: (k) => (failOn = k) };
}

async function connect({ approval = "connector_only", fake = fakeMail() } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "cpmcp-em-"));
  const path = join(dir, "config.json");
  writeFileSync(path, JSON.stringify({ write: { enabled: true, approval } }), { mode: 0o600 });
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
  const history = () => { try { return readFileSync(join(dir, "history.log"), "utf8").trim().split("\n").map((l) => JSON.parse(l)); } catch { return []; } };
  return { call, asked, fake, history, names: async () => (await client.listTools()).tools.map((t) => t.name) };
}

const NEW = ["email_forwarders_create", "email_forwarders_delete", "email_default_set", "email_autoresponders_set", "email_autoresponders_delete", "email_spam_set", "email_filters_set", "email_filters_delete", "email_lists_modify"];

test("email write tools are offered when writing is on", async () => {
  const names = await (await connect()).names();
  for (const n of NEW) assert.ok(names.includes(n), n);
});

test("forwarders: inside the account without asking, outside always asked, refusals, undo", async () => {
  const c = await connect();
  const inside = await c.call("email_forwarders_create", { address: "Contact@Example.com", to: "equipe@example.org" });
  assert.equal(inside.error, false, inside.text);
  assert.equal(c.asked.length, 0, "inside the account: not asked");
  assert.deepEqual(inside.json.result.forwarded_to.sort(), ["equipe@example.org", "moi@example.com"]);
  const outside = await c.call("email_forwarders_create", { address: "contact@example.com", to: "quelquun@ailleurs.net" });
  assert.equal(outside.error, false, outside.text);
  assert.equal(c.asked.length, 1, "outside the account: asked");
  assert.match(c.asked[0], /extérieure au compte/);
  assert.match((await c.call("email_forwarders_create", { address: "contact@example.com", to: "moi@example.com" })).text, /already forwarded/);
  assert.match((await c.call("email_forwarders_create", { address: "x@pas-a-moi.com", to: "moi@example.com" })).text, /not a domain of this cPanel account/);
  assert.match((await c.call("email_forwarders_create", { address: "contact@example.com", to: "contact@example.com" })).text, /itself/);
  assert.equal((await c.call("email_forwarders_create", { address: "contact@example.com", to: "|/bin/sh" })).error, true, "pipes refused by the schema");
  const del = await c.call("email_forwarders_delete", { address: "contact@example.com", to: "quelquun@ailleurs.net" });
  assert.equal(del.error, false, del.text);
  assert.match(del.json.undo ?? JSON.stringify(del.json), /email_forwarders_create/);
  assert.ok(!c.fake.fwd.some((x) => x.forward === "quelquun@ailleurs.net"));
  assert.match((await c.call("email_forwarders_delete", { address: "contact@example.com", to: "personne@example.com" })).text, /is not forwarded to/);
  const h = c.history().filter((x) => x.outcome === "done");
  assert.ok(h.some((x) => x.tool === "email_forwarders_delete" && x.reason === "test du connecteur" && /contact@example.com/.test(x.target)));
});

test("default address: forward inside not asked, blackhole and outside asked, undo from the previous value", async () => {
  const c = await connect();
  const r = await c.call("email_default_set", { domain: "example.com", action: "forward", target: "moi@example.com" });
  assert.equal(r.error, false, r.text);
  assert.equal(c.asked.length, 0);
  assert.equal(c.fake.defaults["example.com"], "moi@example.com");
  assert.match(JSON.stringify(r.json), /action = \\"fail\\" et message = \\"No Such User Here\\"/);
  await c.call("email_default_set", { domain: "example.com", action: "blackhole" });
  assert.equal(c.asked.length, 1);
  assert.match(c.asked[0], /supprimés sans prévenir/);
  await c.call("email_default_set", { domain: "example.org", action: "forward", target: "x@ailleurs.net" });
  assert.equal(c.asked.length, 2);
  assert.match(c.asked[1], /extérieure au compte/);
  const back = await c.call("email_default_set", { domain: "example.com", action: "fail", message: "Adresse inconnue" });
  assert.equal(back.error, false, back.text);
  assert.equal(c.fake.defaults["example.com"], ":fail: Adresse inconnue");
  assert.match((await c.call("email_default_set", { domain: "example.com", action: "forward" })).text, /needs target/);
  assert.match((await c.call("email_default_set", { domain: "example.com", action: "fail", message: "Adresse inconnue" })).text, /nothing to change/);
  assert.match((await c.call("email_default_set", { domain: "autre.fr", action: "blackhole" })).text, /not a domain/);
});

test("auto-responders: create, replace with previous returned, interval 0 asked, delete, refusals", async () => {
  const c = await connect();
  const mk = await c.call("email_autoresponders_set", { address: "info@example.com", subject: "Fermé", body: "Nous sommes fermés jusqu'au 2 janvier.", stop: "2099-01-02T09:00:00Z" });
  assert.equal(mk.error, false, mk.text);
  assert.equal(c.asked.length, 0);
  const made = c.fake.responders.get("info@example.com");
  assert.equal(made.subject, "Fermé");
  assert.equal(made.from, "info");
  assert.equal(made.stop, Math.floor(Date.parse("2099-01-02T09:00:00Z") / 1000));
  assert.match(JSON.stringify(mk.json), /email_autoresponders_delete/);
  const rep = await c.call("email_autoresponders_set", { address: "conge@example.com", subject: "Congés", body: "Retour le 5." });
  assert.equal(rep.error, false, rep.text);
  assert.equal(rep.json.result.previous.body, "Je suis absent.");
  assert.equal(c.fake.responders.get("conge@example.com").from, "Moi", "sender name kept");
  assert.equal(c.fake.responders.get("conge@example.com").stop, 0, "no stop kept from the reply it replaces (none)");
  assert.equal(c.fake.responders.get("conge@example.com").start, 1767000000, "start kept from the reply it replaces");
  await c.call("email_autoresponders_set", { address: "conge@example.com", subject: "Congés", body: "Retour le 5.", interval_hours: 0 });
  assert.equal(c.asked.length, 1);
  assert.match(c.asked[0], /boucle/);
  assert.match((await c.call("email_autoresponders_set", { address: "a@example.com", subject: "s", body: "b", start: "2099-01-02", stop: "2099-01-01" })).text, /stop must be after start/);
  assert.match((await c.call("email_autoresponders_set", { address: "a@example.com", subject: "s", body: "b", stop: "2001-01-01" })).text, /in the past/);
  const del = await c.call("email_autoresponders_delete", { address: "conge@example.com" });
  assert.equal(del.error, false, del.text);
  assert.equal(del.json.result.previous.subject, "Congés");
  assert.ok(!c.fake.responders.has("conge@example.com"));
  assert.match((await c.call("email_autoresponders_delete", { address: "conge@example.com" })).text, /has no auto-responder/);
});

test("spam settings: harmless changes run, turning off and auto-delete asked, partial failure explained", async () => {
  const c = await connect();
  const box = await c.call("email_spam_set", { spam_box: true, score_threshold: 4 });
  assert.equal(box.error, false, box.text);
  assert.equal(c.asked.length, 0);
  assert.equal(c.fake.spam.spam_box_enabled, 1);
  assert.equal(c.fake.threshold(), 4);
  assert.match(JSON.stringify(box.json), /spam_box = false/);
  assert.match((await c.call("email_spam_set", { spam_box: true })).text, /Nothing to change/);
  await c.call("email_spam_set", { auto_delete: true, auto_delete_score: 8 });
  assert.equal(c.asked.length, 1);
  assert.match(c.asked[0], /supprimés automatiquement/);
  assert.equal(c.fake.spam.spam_auto_delete_score, 8);
  await c.call("email_spam_set", { auto_delete_score: 12 });
  assert.equal(c.asked.length, 1, "raising the deletion score deletes less: not asked");
  await c.call("email_spam_set", { auto_delete_score: 6 });
  assert.equal(c.asked.length, 2, "lowering it deletes more: asked");
  await c.call("email_spam_set", { enabled: false });
  assert.equal(c.asked.length, 3);
  assert.match(c.asked[2], /coupe la protection/);
  assert.equal(c.fake.spam.spam_enabled, 0);
  c.fake.failOn("Email/disable_spam_box");
  const half = await c.call("email_spam_set", { enabled: true, spam_box: false });
  assert.equal(half.error, true);
  assert.match(half.text, /Done: protection activée.*Failed at "dossier spam désactivé"/s);
  const off = await connect();
  assert.match((await off.call("email_spam_set", { auto_delete_score: 9 })).text, /needs auto_delete = true/);
  off.fake.spam.spam_status_changeable = 0;
  assert.match((await off.call("email_spam_set", { spam_box: true })).text, /does not let this account/);
});

test("auto-responders: replacing keeps the planned dates unless new ones are given; never clears the end", async () => {
  const now = Date.parse("2026-12-23T12:00:00Z");
  const planned = { start: now / 1000 + 7 * 86400, stop: now / 1000 + 14 * 86400 };
  assert.deepEqual(responderDates(planned, undefined, undefined, now), planned, "a holiday reply planned next week stays planned");
  assert.deepEqual(responderDates(null, undefined, undefined, now), { start: now / 1000, stop: 0 }, "new reply: now, no end");
  assert.equal(responderDates(planned, undefined, "never", now).stop, 0);
  assert.equal(responderDates(planned, "2026-12-25T00:00:00Z", undefined, now).start, Date.parse("2026-12-25T00:00:00Z") / 1000);
  const c = await connect();
  const start = Math.floor(Date.now() / 1000) + 7 * 86400, stop = start + 7 * 86400;
  c.fake.responders.set("vacances@example.com", { subject: "Absent", from: "Moi", body: "Absent.", is_html: 0, interval: 24, start, stop });
  const r = await c.call("email_autoresponders_set", { address: "vacances@example.com", subject: "Absent (corrigé)", body: "Absent du 30 au 6." });
  assert.equal(r.error, false, r.text);
  assert.equal(c.fake.responders.get("vacances@example.com").start, start, "still starts next week");
  assert.equal(c.fake.responders.get("vacances@example.com").stop, stop);
  await c.call("email_autoresponders_set", { address: "vacances@example.com", subject: "Absent", body: "x", stop: "never" });
  assert.equal(c.fake.responders.get("vacances@example.com").stop, 0);
  c.fake.responders.set("vieux@example.com", { subject: "Ancien", from: "Moi", body: "x", is_html: 0, interval: 24, start: 1700000000, stop: 1700100000 });
  assert.match((await c.call("email_autoresponders_set", { address: "vieux@example.com", subject: "Nouveau", body: "y" })).text, /kept from the current reply .* is in the past: give stop/);
  assert.equal((await c.call("email_autoresponders_set", { address: "vieux@example.com", subject: "Nouveau", body: "y", stop: "never" })).error, false);
  assert.equal((await c.call("email_autoresponders_set", { address: "vieux@example.com", subject: "x", body: "y", stop: "bientôt" })).error, true, "stop: a date or never");
});

test("filters: create with a move into a folder, replace with the previous given back, disable, delete; guards", async () => {
  const c = await connect();
  const mk = await c.call("email_filters_set", { filter_name: "Factures", address: "contact@example.com",
    rules: [{ field: "subject", match: "contains", value: "facture", join: "or" }, { field: "from", match: "ends", value: "@banque.fr" }],
    actions: [{ action: "move", target: "Factures" }, { action: "stop" }] });
  assert.equal(mk.error, false, mk.text);
  assert.equal(c.asked.length, 0);
  const f = c.fake.filters.get("contact@example.com|Factures");
  assert.deepEqual(f.rules.map((r) => [r.part, r.match, r.val, r.opt]), [["$header_subject:", "contains", "facture", "or"], ["$header_from:", "ends", "@banque.fr", null]]);
  assert.deepEqual(f.actions, [{ action: "save", dest: "/home/demo/mail/example.com/contact/.Factures" }, { action: "finish", dest: undefined }]);
  assert.match(JSON.stringify(mk.json), /email_filters_delete/);
  const rep = await c.call("email_filters_set", { filter_name: "Factures", address: "contact@example.com", rules: [{ field: "subject", match: "contains", value: "invoice" }], actions: [{ action: "forward", target: "compta@example.org" }], enabled: false });
  assert.equal(rep.error, false, rep.text);
  assert.equal(c.asked.length, 0, "forward inside the account: not asked");
  assert.deepEqual(rep.json.result.previous.actions, [{ action: "move", target: "Factures" }, { action: "stop" }]);
  assert.match(rep.json.undo, /email_filters_set avec filter_name = "Factures", address = "contact@example.com", rules = \[/);
  assert.equal(c.fake.filters.get("contact@example.com|Factures").enabled, false);
  assert.match(rep.json.undo, /enabled = true/, "the undo of a change that turned the filter off turns it back on");
  const kept = await c.call("email_filters_set", { filter_name: "Factures", address: "contact@example.com", rules: [{ field: "subject", match: "contains", value: "invoice" }], actions: [{ action: "forward", target: "compta@example.org" }] });
  assert.equal(kept.json.result.enabled, false, "enabled not given: a filter turned off stays off");
  // always asked: discard, forward outside
  await c.call("email_filters_set", { filter_name: "Pub", rules: [{ field: "spam_score", match: "above", value: "8" }], actions: [{ action: "discard" }] });
  assert.equal(c.asked.length, 1); assert.match(c.asked[0], /supprimés sans être lus/);
  assert.equal(c.fake.filters.get("|Pub").actions[0].dest, "/dev/null", "account-level filter, discard = /dev/null");
  await c.call("email_filters_set", { filter_name: "Copie", address: "contact@example.com", rules: [{ field: "to", match: "is", value: "contact@example.com" }], actions: [{ action: "forward", target: "x@ailleurs.net" }] });
  assert.equal(c.asked.length, 2); assert.match(c.asked[1], /extérieure au compte/);
  // refusals
  const bad = async (args, re) => assert.match((await c.call("email_filters_set", { filter_name: "X", address: "contact@example.com", rules: [{ field: "subject", match: "contains", value: "a" }], actions: [{ action: "stop" }], ...args })).text, re);
  await bad({ actions: [{ action: "move", target: "../../etc" }] }, /folder name/);
  await bad({ address: undefined, actions: [{ action: "move", target: "A" }] }, /needs address/);
  await bad({ actions: [{ action: "forward", target: "|/bin/sh" }] }, /forward needs target/);
  await bad({ actions: [{ action: "stop", target: "x" }] }, /takes no target/);
  await bad({ rules: [{ field: "spam_score", match: "above", value: "beaucoup" }] }, /not a number/);
  await bad({ address: "a@pas-a-moi.com" }, /not a domain/);
  assert.equal((await c.call("email_filters_set", { filter_name: "X", rules: [{ field: "pipe", match: "is", value: "a" }], actions: [{ action: "stop" }] })).error, true, "unknown field refused by the schema");
  assert.equal((await c.call("email_filters_set", { filter_name: "X", rules: [{ field: "subject", match: "is", value: "a" }], actions: [{ action: "pipe", target: "/bin/sh" }] })).error, true, "no pipe");
  // delete gives the rules back
  const del = await c.call("email_filters_delete", { filter_name: "Factures", address: "contact@example.com" });
  assert.equal(del.error, false, del.text);
  assert.deepEqual(del.json.result.previous.actions, [{ action: "forward", target: "compta@example.org" }]);
  assert.match(del.json.undo, /enabled = false/);
  assert.ok(!c.fake.filters.has("contact@example.com|Factures"));
  assert.match((await c.call("email_filters_delete", { filter_name: "Factures", address: "contact@example.com" })).text, /No filter named/);
  // a filter the tool cannot write is described, not lost
  assert.equal(filterBack({ rules: [{ part: "$header_subject:", match: "is", val: "a" }], actions: [{ action: "pipe", dest: "|/x" }] }), null);
  assert.deepEqual(filterBack({ rules: [{ part: "foranyaddress $h_to:,$h_cc:,$h_bcc:", match: "contains", val: "a", opt: "null" }], actions: [{ action: "save", dest: "/dev/null" }] }),
    { rules: [{ field: "any_recipient", match: "contains", value: "a", join: "and" }], actions: [{ action: "discard" }] });
});

test("mailing list privacy: private without asking, public always asked, nothing to change, unknown list", async () => {
  const c = await connect();
  const r = await c.call("email_lists_modify", { list: "news", access: "private" });
  assert.equal(r.error, false, r.text);
  assert.equal(c.asked.length, 0);
  assert.deepEqual({ ...c.fake.lists[0].last }, { list: "news", advertised: "0", archive_private: "1", subscribe_policy: "3" });
  assert.match(r.json.undo, /access = "public"/);
  assert.match((await c.call("email_lists_modify", { list: "news@example.com", access: "private" })).text, /already private/);
  await c.call("email_lists_modify", { list: "news", access: "public" });
  assert.equal(c.asked.length, 1); assert.match(c.asked[0], /archives de la liste lisibles par tous/);
  assert.deepEqual({ ...c.fake.lists[0].last }, { list: "news", advertised: "1", archive_private: "0", subscribe_policy: "1" });
  assert.match((await c.call("email_lists_modify", { list: "autre", access: "private" })).text, /No mailing list named/);
});
