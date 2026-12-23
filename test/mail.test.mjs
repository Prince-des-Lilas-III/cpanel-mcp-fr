// Mail tools against a fake IMAP server (no network).
import { test } from "node:test";
import assert from "node:assert/strict";
import { Readable } from "node:stream";
import { mkdtempSync, writeFileSync, chmodSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { buildServer } from "../dist/server.js";
import { CpanelClient } from "../dist/cpanel.js";
import { loadConfig } from "../dist/config.js";
import { loadSettings } from "../dist/settings.js";
import { MailService } from "../dist/mail.js";

const ok = (data) => ({ result: { status: 1, data, errors: null } });
const fakeFetch = async (url) => {
  const p = new URL(url).pathname.replace("/execute/", "");
  const r = {
    "DomainInfo/list_domains": ok({ main_domain: "example.com" }),
    "Variables/get_user_information": ok({ home: "/home/demo" }),
    "Email/get_client_settings": ok({ inbox_host: "mail.example.com", inbox_port: 993, inbox_service: "imap" }),
  }[p] ?? { result: { status: 0, errors: [`Failed to load module`] } };
  return new Response(JSON.stringify(r), { status: 200 });
};

const RAW = [
  "From: Alice <alice@example.org>",
  "To: contact@example.com",
  "Subject: Facture décembre",
  "Date: Mon, 21 Dec 2026 10:00:00 +0100",
  "Message-ID: <abc@example.org>",
  "MIME-Version: 1.0",
  'Content-Type: multipart/mixed; boundary="B"',
  "",
  "--B",
  "Content-Type: text/html; charset=utf-8",
  "",
  "<p>Bonjour,</p><p>Voici la <b>facture</b>.</p><script>evil()</script>",
  "--B",
  "Content-Type: application/pdf; name=facture.pdf",
  "Content-Disposition: attachment; filename=facture.pdf",
  "Content-Transfer-Encoding: base64",
  "",
  Buffer.from("%PDF-1.4 fake").toString("base64"),
  "--B--",
  "",
].join("\r\n");

const MSGS = {
  10: { flags: ["\\Seen"], size: 1200, env: { subject: "Ancien", from: [{ name: "Bob", address: "bob@x.fr" }], to: [{ address: "contact@example.com" }], date: "2026-12-01T09:00:00Z" },
        structure: { type: "text/plain", part: "1" }, text: "Ligne un\n\n> cité\nLigne deux\nLigne trois" },
  11: { flags: [], size: 3400, env: { subject: "Facture décembre", from: [{ name: "Alice", address: "alice@example.org" }], to: [{ address: "contact@example.com" }], date: "2026-12-21T09:00:00Z" },
        structure: { type: "multipart/mixed", childNodes: [
          { type: "text/html", part: "1" },
          { type: "application/pdf", part: "2", disposition: "attachment", dispositionParameters: { filename: "facture.pdf" }, encoding: "base64", size: 400 },
          { type: "image/png", part: "3", disposition: "inline", id: "<logo>", parameters: { name: "logo.png" }, encoding: "base64", size: 120 },
          { type: "application/octet-stream", part: "4", disposition: "attachment", dispositionParameters: { filename: "../../evil.sh" }, size: 10 },
        ] },
        text: "<p>Bonjour,</p><p>Voici la <b>facture</b>.</p>", raw: RAW },
};

function fakeImap(log) {
  return (o) => {
    log.push({ connect: o });
    return {
      mailbox: { uidValidity: 7n, exists: Object.keys(MSGS).length, path: "INBOX" },
      async connect() { if (o.pass !== "secret-pass") { const e = new Error("Authentication failed"); e.authenticationFailed = true; throw e; } },
      async logout() {},
      async getMailboxLock(path, opts) { log.push({ lock: path, opts }); if (path !== "INBOX") throw new Error("no folder"); return { release() {} }; },
      async search(q) {
        let u = Object.keys(MSGS).map(Number);
        if (q.seen === false) u = u.filter((x) => !MSGS[x].flags.includes("\\Seen"));
        if (q.uid) { const from = Number(q.uid.split(":")[0]); u = u.filter((x) => x >= from); if (!u.length) u = [Math.max(...Object.keys(MSGS).map(Number))]; }
        return u;
      },
      async *fetch(range) {
        for (const uid of range.split(",").map(Number)) {
          const m = MSGS[uid];
          yield { uid, envelope: m.env, flags: new Set(m.flags), size: m.size, bodyStructure: m.structure };
        }
      },
      async fetchOne(uid) { const m = MSGS[Number(uid)]; return m ? { uid: Number(uid), flags: new Set(m.flags), size: m.size, bodyStructure: m.structure } : false; },
      async download(uid, part) {
        const m = MSGS[Number(uid)];
        const body = !part ? m.raw : part === "2" ? "%PDF-1.4 fake" : part === "3" ? "PNGDATA" : part === "4" ? "echo hi" : m.text;
        return { content: Readable.from([Buffer.from(body)]) };
      },
    };
  };
}

async function setup() {
  const dir = mkdtempSync(join(tmpdir(), "cpmcp-"));
  const path = join(dir, "config.json");
  writeFileSync(path, JSON.stringify({ mail: { attachments_dir: join(dir, "pj"), accounts: [{ address: "Contact@example.com", password: "secret-pass" }, { address: "bad@example.com", password: "wrong" }] } }));
  chmodSync(path, 0o600);
  const settings = loadSettings({ CPANEL_MCP_CONFIG: path });
  const cfg = loadConfig({ CPANEL_HOST: "server.example.net", CPANEL_USERNAME: "demo", CPANEL_API_TOKEN: "T" });
  const client = new CpanelClient(cfg, fakeFetch);
  const log = [];
  const ctx = { client, cfg, settings, mail: new MailService(settings, client, cfg.host, fakeImap(log)) };
  const { server } = await buildServer(ctx);
  const [a, b] = InMemoryTransport.createLinkedPair();
  const mcp = new Client({ name: "t", version: "1" });
  await Promise.all([server.connect(a), mcp.connect(b)]);
  const call = async (name, args) => {
    const r = await mcp.callTool({ name, arguments: args });
    return { error: !!r.isError, text: r.content[0].text, json: (() => { try { return JSON.parse(r.content[0].text); } catch { return null; } })() };
  };
  return { mcp, call, log, settings, dir };
}

test("mail tools are exposed only when mailboxes are configured", async () => {
  const { mcp, call } = await setup();
  const names = (await mcp.listTools()).tools.map((t) => t.name);
  assert.ok(names.includes("email_messages_list") && names.includes("email_messages_read"));
  const cap = (await call("capabilities_get", {})).json;
  assert.deepEqual(cap.settings_file.mailboxes, ["contact@example.com", "bad@example.com"]);
  assert.ok(!JSON.stringify(cap).includes("secret-pass"), "password never exposed");
});

test("list: newest first, preview, flags, attachments, read-only, IMAP host from cPanel", async () => {
  const { call, log } = await setup();
  const r = (await call("email_messages_list", { address: "contact@example.com", limit: 50 })).json;
  assert.equal(r.returned, 2);
  assert.equal(r.messages[0].uid, 11);
  assert.equal(r.messages[0].preview, "Bonjour, / Voici la facture.");
  assert.equal(r.messages[0].format, "html");
  assert.equal(r.messages[1].format, "text");
  assert.deepEqual(r.messages[0].attachments.map((a) => [a.part, a.name, a.type, a.inline ?? false]), [
    ["2", "facture.pdf", "PDF", false], ["3", "logo.png", "PNG", true], ["4", "../../evil.sh", "SH", false],
  ]);
  assert.equal(r.messages[0].attachments[0].size_bytes, 300, "base64 size converted");
  assert.deepEqual(r.messages[1].attachments, []);
  assert.equal(r.messages[0].seen, false);
  assert.equal(r.messages[1].preview, "Ligne un / Ligne deux");
  assert.equal(r.messages[1].from, "Bob <bob@x.fr>");
  assert.match(r.notice, /untrusted/);
  assert.ok(log.filter((l) => l.lock).every((l) => l.opts.readOnly === true), "mailbox opened read-only");
  assert.equal(log[0].connect.host, "mail.example.com");
});

test("unread_only and new_since_last_call", async () => {
  const { call, settings } = await setup();
  const unread = (await call("email_messages_list", { address: "contact@example.com", unread_only: true })).json;
  assert.deepEqual(unread.messages.map((m) => m.uid), [11]);
  // the previous call recorded uid 11 → nothing new now
  const again = (await call("email_messages_list", { address: "contact@example.com", new_since_last_call: true })).json;
  assert.equal(again.returned, 0);
  const st = JSON.parse(readFileSync(settings.statePath, "utf8"));
  assert.equal(st["contact@example.com|INBOX"].lastUid, 11);
});

test("read: parses HTML body, lists attachments without content", async () => {
  const { call } = await setup();
  const r = (await call("email_messages_read", { address: "contact@example.com", uid: 11 })).json;
  assert.equal(r.subject, "Facture décembre");
  assert.match(r.from, /alice@example\.org/);
  assert.match(r.text, /Voici la FACTURE|Voici la facture/i);
  assert.ok(!r.text.includes("evil()"));
  assert.equal(r.format, "html");
  assert.deepEqual(r.attachments.map((a) => a.name), ["facture.pdf", "logo.png", "../../evil.sh"]);
  assert.equal(r.seen, false);
});

test("errors: unknown mailbox, wrong password, unknown uid, unknown folder", async () => {
  const { call } = await setup();
  const unknown = await call("email_messages_list", { address: "nobody@example.com" });
  assert.ok(unknown.error); assert.match(unknown.text, /No password configured/);
  const bad = await call("email_messages_list", { address: "bad@example.com" });
  assert.ok(bad.error); assert.match(bad.text, /login refused/);
  const uid = await call("email_messages_read", { address: "contact@example.com", uid: 999 });
  assert.ok(uid.error); assert.match(uid.text, /No message with uid 999/);
  const folder = await call("email_messages_list", { address: "contact@example.com", folder: "Nope" });
  assert.ok(folder.error); assert.match(folder.text, /Folder "Nope" not found/);
});

test("attachments_get: saves the file, never escapes the folder, no overwrite", async () => {
  const { call, dir } = await setup();
  const a = (await call("email_attachments_get", { address: "contact@example.com", uid: 11, part: "2" })).json;
  assert.equal(a.name, "facture.pdf"); assert.equal(a.type, "PDF"); assert.equal(a.size_bytes, 13);
  assert.equal(readFileSync(a.saved_to, "utf8"), "%PDF-1.4 fake");
  assert.ok(a.saved_to.startsWith(join(dir, "pj")));
  assert.ok(!("content" in a) && !JSON.stringify(a).includes("%PDF"), "content not returned");
  const again = (await call("email_attachments_get", { address: "contact@example.com", uid: 11, part: "2" })).json;
  assert.match(again.saved_to, /facture \(2\)\.pdf$/);
  const evil = (await call("email_attachments_get", { address: "contact@example.com", uid: 11, part: "4" })).json;
  assert.ok(evil.saved_to.startsWith(join(dir, "pj")));
  assert.match(evil.saved_to, /evil\.sh$/);
  assert.ok(!evil.saved_to.includes(".."));
  const none = await call("email_attachments_get", { address: "contact@example.com", uid: 11, part: "9" });
  assert.ok(none.error); assert.match(none.text, /Attachments: 2 \(facture\.pdf\)/);
  const badPart = await call("email_attachments_get", { address: "contact@example.com", uid: 11, part: "../2" });
  assert.ok(badPart.error);
});

test("hostile HTML (thousands of nested levels) is still turned into text, without stopping", async () => {
  const mail = await import("../dist/mail.js");
  const strip = mail.__test?.stripHtml;
  if (!strip) return; // helper not exposed in this build
  const deep = "<div>".repeat(20000) + "Bonjour" + "</div>".repeat(20000);
  const t0 = Date.now();
  assert.match(strip(deep), /Bonjour/);
  assert.ok(Date.now() - t0 < 3000);
  assert.match(strip("<p>Salut <b>toi</b></p>"), /Salut toi/);
});
