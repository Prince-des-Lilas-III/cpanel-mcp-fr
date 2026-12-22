// Protection of the connector itself.
//
// When the connector runs on the cPanel account it manages (remote mode, or folders and domains declared in
// "connector_protection"), the AI must not be able to break it or weaken it: its folder, its configuration,
// its domain and the domain's document root (Passenger .htaccess), the SSL certificate and DNS records of that
// domain, the Node.js application, its API token, cron jobs that run in its folder.
//
// - Reading its folder is always refused (deny list, see cli.ts): the configuration holds the API token.
// - Every write tool (v2) calls confirmConnectorChange() before acting. If the action touches the connector,
//   the user must allow it in their client's confirmation window, for this action only: no duration, no "always",
//   and no permission granted with permissions_request covers it. "ask": false refuses it in all cases.
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { CpanelError } from "./cpanel.js";
import { collectDomains, type Context } from "./tools.js";

/** Folder the connector's code runs from. */
export const appRoot = () => resolve(dirname(fileURLToPath(import.meta.url)), "..");

export interface Footprint {
  active: boolean;
  folders: string[];
  domains: string[];
  tokenNames: string[];
  /** Where each item comes from */
  sources: Record<string, string>;
}

export interface ConnectorTarget {
  /** Files or folders changed, moved or deleted */
  paths?: string[];
  /** True when the action also affects everything below the path (delete, move, rename, recursive permissions) */
  recursive?: boolean;
  /** Domains whose settings change (SSL, DNS, redirects, document root, PHP, ModSecurity, deletion…) */
  domains?: string[];
  /** cPanel API tokens revoked or changed */
  tokenNames?: string[];
  /** Free text that may name a folder, e.g. a cron command */
  text?: string;
}

const norm = (p: string) => {
  const out: string[] = [];
  for (const seg of p.split("/")) {
    if (!seg || seg === ".") continue;
    if (seg === "..") out.pop();
    else out.push(seg);
  }
  return "/" + out.join("/");
};
const inside = (p: string, dir: string) => p === dir || p.startsWith(dir + "/");
const cleanDomain = (d: string) => d.trim().toLowerCase().replace(/\.$/, "").replace(/^\*\./, "");

/** What belongs to the connector on this account. Cached on the context. */
export async function connectorFootprint(ctx: Context & { footprint?: Footprint }): Promise<Footprint> {
  if (ctx.footprint) return ctx.footprint;
  const home = (ctx.home ?? `/home/${ctx.cfg.username}`).replace(/\/$/, "");
  const cp = ctx.settings?.connectorProtection ?? { paths: [], domains: [], tokenNames: [], ask: true };
  const folders = new Map<string, string>();
  const domains = new Map<string, string>();
  const addFolder = (p: string, why: string) => {
    const abs = norm(p.startsWith("/") ? p : `${home}/${p}`);
    if (inside(abs, home) && abs !== home && !folders.has(abs)) folders.set(abs, why);
  };
  for (const p of cp.paths) addFolder(p, "connector_protection.paths");
  for (const d of cp.domains) domains.set(cleanDomain(d), "connector_protection.domains");
  if (ctx.remoteMode && ctx.settings) {
    addFolder(appRoot(), "folder the connector runs from");
    addFolder(dirname(ctx.settings.path), "settings file folder");
    addFolder(dirname(ctx.settings.remote.statePath), "connections and tokens folder");
    const url = ctx.settings.remote.publicUrl;
    if (url) {
      try { domains.set(cleanDomain(new URL(url).hostname), "remote.public_url"); } catch { /* checked at start */ }
    }
  }
  // The document root of the connector's domain holds the Passenger .htaccess: protected too.
  if (domains.size) {
    try {
      for (const d of await collectDomains(ctx)) {
        if (domains.has(d.domain.toLowerCase()) && d.document_root) addFolder(d.document_root, `document root of ${d.domain}`);
      }
    } catch { /* domain list unavailable: folders above still protected */ }
  }
  const sources: Record<string, string> = {};
  for (const [k, v] of folders) sources[k] = v;
  for (const [k, v] of domains) sources[k] = v;
  for (const t of cp.tokenNames) sources[`token:${t}`] = "connector_protection.token_names";
  const fp: Footprint = { active: folders.size + domains.size + cp.tokenNames.length > 0, folders: [...folders.keys()], domains: [...domains.keys()], tokenNames: cp.tokenNames, sources };
  ctx.footprint = fp;
  return fp;
}

/** Reasons why an action touches the connector (empty = it does not). */
export async function connectorConflicts(ctx: Context, t: ConnectorTarget): Promise<string[]> {
  const fp = await connectorFootprint(ctx);
  const home = (ctx.home ?? `/home/${ctx.cfg.username}`).replace(/\/$/, "");
  const out: string[] = [];
  for (const raw of t.paths ?? []) {
    const p = norm(raw.startsWith("/") ? raw : `${home}/${raw}`);
    for (const f of fp.folders) {
      if (inside(p, f)) out.push(`${p} is in the connector's folder ${f}`);
      else if (t.recursive && inside(f, p)) out.push(`${p} contains the connector's folder ${f}`);
    }
  }
  for (const raw of t.domains ?? []) {
    const d = cleanDomain(raw);
    for (const c of fp.domains) {
      if (d === c) out.push(`${d} is the connector's domain`);
      else if (c.endsWith("." + d)) out.push(`${d} is a parent of the connector's domain ${c} (DNS zone, deletion…)`);
    }
  }
  for (const n of t.tokenNames ?? []) if (fp.tokenNames.includes(n)) out.push(`the API token "${n}" is used by the connector`);
  if (t.text) {
    for (const f of fp.folders) {
      const rel = f.startsWith(home + "/") ? f.slice(home.length + 1) : f;
      if (t.text.includes(f) || t.text.includes(`~/${rel}`) || t.text.includes(`$HOME/${rel}`)) out.push(`the command uses the connector's folder ${f}`);
    }
  }
  return [...new Set(out)];
}

/**
 * To call at the start of every write tool. Returns when the action does not touch the connector, or when the
 * user allowed it for this action; throws otherwise.
 */
export async function confirmConnectorChange(server: McpServer, ctx: Context, action: string, t: ConnectorTarget): Promise<void> {
  const reasons = await connectorConflicts(ctx, t);
  if (!reasons.length) return;
  const refuse = (why: string) => {
    throw new CpanelError(`Refused: this action concerns the connector itself (${reasons.join("; ")}). ${why}`, "api");
  };
  if (ctx.settings?.connectorProtection.ask === false) refuse("Changes to the connector are turned off in the settings file (connector_protection.ask = false).");
  if (!server.server.getClientCapabilities()?.elicitation) refuse("Your client cannot show a confirmation window, so it cannot be allowed.");
  const r = await server.server.elicitInput({
    message:
      `⚠️ Cette action concerne le connecteur lui-même :\n• ${reasons.join("\n• ")}\n\n` +
      `Action demandée par l'IA : ${action}\n\n` +
      `Elle peut couper l'accès de l'IA à cPanel, ou affaiblir sa sécurité. L'autorisation vaut pour cette action uniquement.`,
    requestedSchema: {
      type: "object",
      properties: { allow: { type: "boolean", title: "Autoriser cette action, une seule fois", default: false } },
      required: ["allow"],
    },
  });
  if (r.action !== "accept" || r.content?.allow !== true) refuse("The user did not allow it.");
}

/** Report for connector_protection_get (defined in tools.ts, always available). */
export async function connectorProtectionReport(ctx: Context) {
  const fp = await connectorFootprint(ctx);
  const home = (ctx.home ?? `/home/${ctx.cfg.username}`).replace(/\/$/, "");
  const rel = (p: string) => (p.startsWith(home + "/") ? "~/" + p.slice(home.length + 1) : p);
  return {
    active: fp.active,
    note: fp.active
      ? undefined
      : "Nothing found: the connector does not seem to run on this account. If it does, declare its folders and domain in connector_protection (settings file).",
    folders: fp.folders.map((f) => ({ path: rel(f), why: fp.sources[f] })),
    domains: fp.domains.map((d) => ({ domain: d, why: fp.sources[d], covers: "SSL certificate, DNS records, redirects, document root, PHP and ModSecurity settings, deletion; also its parent domains' DNS zone and deletion" })),
    api_tokens: fp.tokenNames,
    rules: [
      "Files in these folders are never listed or read (they hold the API token and the connections).",
      "Write tools (v2) ask the user before any change that touches them: once per action, with no duration and no 'always'; permissions_request does not cover them.",
      ctx.settings?.connectorProtection.ask === false ? "connector_protection.ask = false: such changes are always refused." : "Turn the confirmation off for good with connector_protection.ask = false: they are then always refused.",
    ],
  };
}
