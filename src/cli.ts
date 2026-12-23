import { userInfo } from "node:os";
// Commands for the remote (HTTP) mode:
//   cpanel-mcp-fr remote          start the HTTP server
//   cpanel-mcp-fr remote-setup    set the public address and the owner password (asked in the terminal, hidden)
//   cpanel-mcp-fr remote-status   list the approved connections
//   cpanel-mcp-fr remote-revoke   disconnect every client (they must be approved again)
import { appRoot as connectorAppRoot } from "./connector.js";
import { TerminalService } from "./terminal.js";
import { writeEnabled } from "./writes.js";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createInterface } from "node:readline";
import { loadConfig } from "./config.js";
import { CpanelClient } from "./cpanel.js";
import { buildServer, Detected, VERSION } from "./server.js";
import { connectionCtx } from "./workspace.js";
import type { CatalogEntry } from "./rights.js";
import { TOOLS } from "./tools.js";
import { WRITE_TOOLS } from "./writes.js";
import { TERMINAL_TOOLS } from "./terminal.js";
import { detect } from "./detection.js";
import { loadSettings, ANTHROPIC_IP_RANGE, Settings, REDIRECT_PRESETS, SPECIAL_REDIRECTS } from "./settings.js";
import { MailService } from "./mail.js";
import { DavService } from "./dav.js";
import { Context } from "./tools.js";
import { createRemoteApp, hashPassword, RemoteState, redirectAllowed } from "./remote.js";

const say = (m: string) => console.error(`[cpanel-mcp-fr] ${m}`);

/** Absolute paths the MCP tools must never list or read when the server runs on the cPanel account itself. */
export function selfDenyPatterns(settings: Settings): string[] {
  const appRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  return [dirname(settings.path), dirname(settings.remote.statePath), appRoot, ".cl.selector", "/nodevenv/"].map((p) =>
    p.toLowerCase()
  );
}

export async function runRemote() {
  const settings = loadSettings();
  for (const w of settings.warnings) say(`warning: ${w}`);
  const env = { ...process.env };
  if (settings.cpanel.host) env.CPANEL_HOST ??= settings.cpanel.host;
  if (settings.cpanel.username) env.CPANEL_USERNAME ??= settings.cpanel.username;
  if (settings.cpanel.api_token) env.CPANEL_API_TOKEN ??= settings.cpanel.api_token;
  const cfg = loadConfig(env);
  cfg.fileDenyPatterns.push(...settings.files.deny.map((p) => p.toLowerCase()), ...settings.connectorProtection.paths.map((p) => (p.startsWith("/") ? p : `/home/${cfg.username}/${p.replace(/^~\//, "")}`).replace(/\/+$/, "").toLowerCase()), ...selfDenyPatterns(settings));

  const client = new CpanelClient(cfg);
  const ctx: Context = { client, cfg, settings, mail: new MailService(settings, client, cfg.host), dav: new DavService(settings, cfg.host), remoteMode: true };

  // Detection once at start (after the settings are checked), refreshed every 6 hours.
  let detected: Detected | undefined;
  let detectedAt = Date.now();
  // One server per request, built for the connection that calls (its own settings, rights and workspace).
  const sameAccount = userInfo().username === ctx.cfg.username;
  const makeServer = async (clientId?: string) => {
    if (!detected) detected = await detect(ctx);
    if (Date.now() - detectedAt > 6 * 3600_000) {
      detectedAt = Date.now();
      detect(ctx).then((d) => (detected = d)).catch(() => {});
    }
    return (await buildServer(connectionCtx(ctx, clientId, { terminalAllowed: sameAccount }), detected)).server;
  };

  // Every tool with its availability on this account, for the rights switches of the panel.
  const catalog = (): CatalogEntry[] => {
    if (!detected) return [];
    const status = new Map(detected.detection.tools.map((t) => [t.name, t]));
    const usable = (n: string) => ["available", "disabled_by_config", "unknown"].includes(status.get(n)?.status ?? "available");
    const out: CatalogEntry[] = TOOLS.map((t) => ({ name: t.name, kind: "read" as const, available: usable(t.name), reason: usable(t.name) ? undefined : status.get(t.name)?.reason }));
    for (const n of ["capabilities_get", "workspace_info_get", "output_page_get"]) out.push({ name: n, kind: "read", available: true });
    for (const w of WRITE_TOOLS) out.push({ name: w.name, kind: "write", available: usable(w.requires), reason: usable(w.requires) ? undefined : status.get(w.requires)?.reason });
    for (const n of ["diagnostics_impact_get", "outbox_files_list", "history_changes_list"]) out.push({ name: n, kind: "write", available: true });
    for (const n of TERMINAL_TOOLS) out.push({ name: n, kind: "terminal", available: sameAccount, reason: sameAccount ? undefined : "other system account" });
    return out;
  };
  const state = new RemoteState(settings.remote.statePath);
  ctx.clientName = (id) => state.clientName(id);
  const conns = Object.values(settings.connections);
  const anyTerminal = settings.terminal.enabled || conns.some((c) => c.terminal === true);
  const anyWrite = writeEnabled(ctx) || conns.some((c) => c.write === true);
  if (anyTerminal || anyWrite) {
    if (!settings.remote.publicUrl) throw new Error("remote.public_url is missing. Run: cpanel-mcp-fr remote-setup");
    ctx.approvals = new TerminalService(ctx, settings.remote.publicUrl, dirname(settings.remote.statePath));
    // The terminal runs commands as the connector's own system user. Installed in a separate account
    // (an o2switch "Lune") that manages another one, it would act on the wrong account: not offered.
    if (anyTerminal && !sameAccount) {
      say(`terminal not offered: the connector runs as "${userInfo().username}" but manages "${ctx.cfg.username}" (separate account); commands would not reach the managed account`);
    }
    if (anyTerminal && sameAccount) {
      ctx.terminal = ctx.approvals;
      say(`terminal enabled: every command needs the owner's approval on ${settings.remote.publicUrl}/approve/…`);
    }
    if (anyWrite) say(`write tools enabled: every action needs the owner's approval on ${settings.remote.publicUrl}/approve/…`);
  }
  const { app, resource } = createRemoteApp({
    rs: settings.remote,
    state,
    makeServer,
    terminal: ctx.terminal,
    approvals: ctx.approvals,
    admin: settings.adminPanel ? { settingsPath: settings.path, appRoot: connectorAppRoot(), version: VERSION, home: () => (ctx.home ?? `/home/${cfg.username}`).replace(/\/+$/, ""), deny: cfg.fileDenyPatterns, catalog, historyFile: join(dirname(settings.remote.statePath), "history.log") } : undefined,
  });
  if (settings.adminPanel) say(`management panel: ${settings.remote.publicUrl}/admin (owner password)`);
  detected = await detect(ctx);
  say(`${detected.tools.length} tool(s) available on ${cfg.host}` + (detected.detection.problem ? ` — ${detected.detection.problem}` : ""));
  const port = Number(process.env.PORT ?? settings.remote.port);
  // Under Passenger (cPanel "Setup Node.js App"), listen() is taken over by Passenger.
  app.listen(port, settings.remote.listenHost, () => {
    say(`remote mode ${VERSION}: MCP endpoint ${resource.href} (listening on ${settings.remote.listenHost}:${port})`);
    if (settings.remote.allowedIps.length) say(`only these addresses may call /mcp and /token: ${settings.remote.allowedIps.join(", ")}`);
  });
}

// ---------------------------------------------------------------- setup

function ask(question: string): Promise<string> {
  const rl = createInterface({ input: process.stdin, output: process.stderr });
  return new Promise((res) => rl.question(question, (a) => (rl.close(), res(a.trim()))));
}

function askHidden(question: string): Promise<string> {
  if (!process.stdin.isTTY) throw new Error("This command must be run in a terminal (the password is typed without being shown).");
  return new Promise((res, rej) => {
    process.stderr.write(question);
    const stdin = process.stdin;
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding("utf8");
    let value = "";
    const onData = (ch: string) => {
      for (const c of ch) {
        if (c === "\r" || c === "\n") {
          stdin.setRawMode(false);
          stdin.pause();
          stdin.off("data", onData);
          process.stderr.write("\n");
          return res(value);
        }
        if (c === "\u0003") {
          stdin.setRawMode(false);
          process.stderr.write("\n");
          return rej(new Error("Cancelled"));
        }
        if (c === "\u007f" || c === "\b") value = value.slice(0, -1);
        else value += c;
      }
    };
    stdin.on("data", onData);
  });
}

const yes = (a: string) => /^(o|oui|y|yes)$/i.test(a);

export async function remoteSetup() {
  const settings = loadSettings();
  const path = settings.path;
  let raw: any = {};
  if (existsSync(path)) raw = JSON.parse(readFileSync(path, "utf8"));
  raw.remote ??= {};

  say(`Settings file: ${path}`);
  const current = settings.remote.publicUrl;
  // --url=https://… (used by scripts/install-cpanel.sh) skips the question
  const given = process.argv.find((a) => a.startsWith("--url="))?.slice(6);
  let url = given ?? (await ask(`Public address of this server${current ? ` [${current}]` : " (e.g. https://mcp.example.com)"}: `));
  url = (url || current || "").replace(/\/+$/, "");
  if (!/^https:\/\/[^/]+$/.test(url) && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(url)) {
    throw new Error("The address must look like https://mcp.example.com (https, no path).");
  }
  raw.remote.public_url = url;

  if (!settings.remote.passwordHash || yes(await ask("Change the owner password? (o/N) "))) {
    const p1 = await askHidden("Owner password (at least 12 characters, not shown): ");
    if (p1.length < 12) throw new Error("Password too short (12 characters minimum).");
    const p2 = await askHidden("Again: ");
    if (p1 !== p2) throw new Error("The two passwords differ.");
    raw.remote.owner_password_hash = hashPassword(p1);
  }

  const presets = [...Object.keys(REDIRECT_PRESETS), ...SPECIAL_REDIRECTS];
  say(`Which assistants may connect? Presets: ${presets.join(", ")}.`);
  say("  loopback = programs on your computer (Claude Code, Gemini CLI, Codex, VS Code, Cursor…); all = any assistant.");
  say("  You can also give exact addresses, or prefixes ending with *.");
  const currentRules = settings.remote.allowedRedirects.join(",");
  const answer = await ask(`Comma-separated list [${currentRules || "claude"}]: `);
  const rules = (answer || currentRules || "claude").split(",").map((x) => x.trim()).filter(Boolean);
  const bad = rules.filter((r) => !presets.includes(r) && !/^[a-z][a-z0-9+.-]*:\/\//i.test(r));
  if (bad.length) throw new Error(`Unknown preset(s): ${bad.join(", ")}`);
  raw.remote.allowed_redirects = rules;
  delete raw.remote.allowed_redirect_uris;
  delete raw.remote.allow_loopback_redirects;
  if (rules.includes("all")) say("Note: with \"all\", only your owner password stops a stranger's assistant. Read the consent page carefully.");

  if (rules.length === 1 && rules[0] === "claude") {
    const restrict = await ask(`Only accept calls from Anthropic's servers (${ANTHROPIC_IP_RANGE})? (o/N) `);
    raw.remote.allowed_ips = yes(restrict) ? [ANTHROPIC_IP_RANGE] : [];
  } else if (Array.isArray(raw.remote.allowed_ips) && raw.remote.allowed_ips.length) {
    if (yes(await ask(`allowed_ips is set (${raw.remote.allowed_ips.join(", ")}): it blocks the other assistants. Remove it? (O/n) `) || "o")) raw.remote.allowed_ips = [];
  }

  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  writeFileSync(path, JSON.stringify(raw, null, 2) + "\n", { mode: 0o600 });
  chmodSync(path, 0o600);
  say("Saved. Restart the application for the change to apply.");
  say(`MCP address to give Claude: ${url}/mcp`);
  say(`Sign-in on the connector's pages: user name ${new URL(url).hostname} (changeable in the management panel), and the owner password.`);
}

export function remoteStatus() {
  const settings = loadSettings();
  const state = new RemoteState(settings.remote.statePath);
  const c = state.connections();
  say(`Allowed redirects: ${settings.remote.allowedRedirects.join(", ")}`);
  if (!c.oauth.length && !c.keys.length && !c.manual_clients.length) return say("No approved connection, no key, no manual client.");
  console.log(JSON.stringify(c, null, 2));
}

function writeRaw(mutate: (raw: any) => void) {
  const settings = loadSettings();
  const raw: any = existsSync(settings.path) ? JSON.parse(readFileSync(settings.path, "utf8")) : {};
  raw.remote ??= {};
  mutate(raw);
  mkdirSync(dirname(settings.path), { recursive: true, mode: 0o700 });
  writeFileSync(settings.path, JSON.stringify(raw, null, 2) + "\n", { mode: 0o600 });
  chmodSync(settings.path, 0o600);
}

/** remote-allow <preset|address>: adds a redirect rule (e.g. the address shown in the log after a refusal). */
export function remoteAllow(rule?: string) {
  if (!rule) throw new Error("Usage: cpanel-mcp-fr remote-allow <preset or address>");
  const presets = [...Object.keys(REDIRECT_PRESETS), ...SPECIAL_REDIRECTS];
  if (!presets.includes(rule)) {
    if (!redirectAllowed(rule, { allowedRedirects: ["all"] })) {
      throw new Error("This address can never be allowed (http outside this computer, javascript:, data:, file:…).");
    }
  }
  const settings = loadSettings();
  writeRaw((raw) => {
    const list: string[] = Array.isArray(raw.remote.allowed_redirects) ? raw.remote.allowed_redirects : [...settings.remote.allowedRedirects];
    if (!list.includes(rule)) list.push(rule);
    raw.remote.allowed_redirects = list;
    delete raw.remote.allowed_redirect_uris;
  });
  say(`Allowed: ${rule}. Restart the application for the change to apply.`);
}

const NAME = /^[A-Za-z0-9_-]{1,40}$/;

/** remote-key-create <name> [--days N]: fixed key for software without OAuth. Shown once, here, in the terminal. */
export function remoteKeyCreate(name?: string, daysText?: string) {
  if (!name || !NAME.test(name)) throw new Error("Usage: cpanel-mcp-fr remote-key-create <name> [--days 1-365]  (name: letters, digits, - and _)");
  const days = daysText === undefined ? 90 : Number(daysText);
  if (!Number.isInteger(days) || days < 1 || days > 365) throw new Error("--days must be between 1 and 365.");
  const settings = loadSettings();
  const key = new RemoteState(settings.remote.statePath).createKey(name, days);
  say(`Key "${name}" created, valid ${days} days. It is shown only now: copy it into the software's settings.`);
  say("Send it as  Authorization: Bearer <key>  or  X-API-Key: <key>. Never paste it into a chat with an AI.");
  console.log(key);
}

export function remoteKeyRevoke(name?: string) {
  if (!name) throw new Error("Usage: cpanel-mcp-fr remote-key-revoke <name>");
  const settings = loadSettings();
  say(new RemoteState(settings.remote.statePath).revokeKey(name) ? `Key "${name}" revoked.` : `No key named "${name}".`);
}

/** remote-client-create <name> <redirect URI>: OAuth client made by hand, for assistants that need a client ID and secret
 *  (Copilot Studio "Manual", Le Chat when a secret is required…). The owner password is still asked at each connection. */
export function remoteClientCreate(name?: string, redirectUri?: string) {
  if (!name || !NAME.test(name) || !redirectUri) throw new Error("Usage: cpanel-mcp-fr remote-client-create <name> <redirect address given by the assistant>");
  if (!redirectAllowed(redirectUri, { allowedRedirects: ["all"] })) throw new Error("This redirect address can never be allowed.");
  const settings = loadSettings();
  if (!settings.remote.publicUrl) throw new Error("Run cpanel-mcp-fr remote-setup first (the public address is not set).");
  const c = new RemoteState(settings.remote.statePath).createClient(name, redirectUri);
  say(`Client "${name}" created for ${redirectUri}. The secret is shown only now: copy both values into the assistant.`);
  console.log(JSON.stringify({ ...c, authorization_url: `${settings.remote.publicUrl}/authorize`, token_url: `${settings.remote.publicUrl}/token`, scope: "cpanel:read" }, null, 2));
}

export async function remoteRevoke(force = false) {
  const settings = loadSettings();
  if (!force && !yes(await ask("Disconnect every client and delete every key and manual client? (o/N) "))) return say("Nothing changed.");
  new RemoteState(settings.remote.statePath).revokeAll();
  say("All connections revoked (the running server notices it at the next request).");
}
