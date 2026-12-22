// Read-only tool catalogue. Each tool declares a "probe" used at startup to check
// that the underlying cPanel feature is available on this account.
import { z, ZodRawShape } from "zod";
import { createHash } from "node:crypto";
import { CpanelClient, CpanelError } from "./cpanel.js";
import { Config, isDenied } from "./config.js";
import type { MailService } from "./mail.js";
import type { DavService } from "./dav.js";
import type { Settings } from "./settings.js";
import { ApiDocs, search as apiSearch } from "./apisearch.js";
import { createTwoFilesPatch } from "diff";
import { promises as dnsPromises } from "node:dns";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { checkUrl, fetchChecked, hostsFrom, HttpBudget, HTTP_LIMITS, HttpResult, htmlTitle, bodyHash, nodeTls, RawFetch, TlsProbe } from "./http.js";

export interface Context {
  client: CpanelClient;
  cfg: Config;
  /** Filled by detection: main domain and home directory of the account */
  mainDomain?: string;
  home?: string;
  settings?: Settings;
  mail?: MailService;
  apiDocs?: ApiDocs;
  /** Test hooks: HTTP requests, TLS probe and DNS resolution */
  /** Detection result, for account_overview_get */
  detection?: { available: string[]; unavailable: { tool: string; reason: string }[] };
  /** Calendars and contacts (CalDAV / CardDAV), read-only */
  dav?: DavService;
  http?: RawFetch;
  tls?: TlsProbe;
  resolve?: (host: string) => Promise<string[]>;
}

export interface ToolDef {
  name: string;
  title: string;
  description: string;
  input: ZodRawShape;
  /** Cheap call that succeeds only if the feature is available. */
  probe: (ctx: Context) => Promise<unknown>;
  run: (ctx: Context, args: any) => Promise<unknown>;
}

const daysLeft = (ts?: number | string) => {
  const t = typeof ts === "string" ? Date.parse(ts) / 1000 : ts;
  return t ? Math.floor((t * 1000 - Date.now()) / 86_400_000) : null;
};
const b64 = (s?: string) => (s ? Buffer.from(s, "base64").toString("utf8") : s);
const asList = (d: any): any[] => (Array.isArray(d) ? d : d && typeof d === "object" ? Object.values(d) : []);

function summariseFilter(f: any) {
  const rules = asList(f.rules).map((r: any) => `${r.part ?? "?"} ${r.match ?? "?"} "${r.val ?? ""}"${r.opt ? ` ${r.opt}` : ""}`);
  const actions = asList(f.actions).map((a: any) => `${a.action ?? "?"}${a.dest ? ` → ${a.dest}` : ""}`);
  return { name: f.filtername ?? f.name, enabled: f.enabled === undefined ? undefined : !!Number(f.enabled), rules, actions };
}

interface DomainInfo {
  domain: string;
  type: "main" | "addon" | "sub" | "parked";
  document_root?: string;
  ssl: { installed: boolean; issuer?: string; expires?: string; days_left?: number | null; self_signed?: boolean };
  redirect?: { to: string; type: string };
}

function formatRedirect(r: any) {
  return {
    domain: r.domain === "ALL" ? "(all domains)" : r.domain, path: r.sourceurl ?? r.src ?? "/", to: r.destination ?? r.redirect,
    type: String(r.type ?? r.statuscode ?? "").includes("301") || r.type === "permanent" ? "permanent (301)" : "temporary (302)",
    www: r.wildcard ? "any" : r.matchwww ? "with or without" : undefined,
  };
}

/** Domains with document roots, SSL status and redirects, from several read calls (each optional except the list). */
async function collectDomains(ctx: Context): Promise<DomainInfo[]> {
  const list = (await ctx.client.uapi("DomainInfo", "list_domains")).data ?? {};
  const roots = new Map<string, string>();
  const home = (ctx.home ?? `/home/${ctx.cfg.username}`).replace(/\/$/, "");
  try {
    const dd = (await ctx.client.uapi("DomainInfo", "domains_data")).data ?? {};
    for (const x of [dd.main_domain, ...asList(dd.addon_domains), ...asList(dd.sub_domains), ...asList(dd.parked_domains)]) {
      if (x?.domain && x.documentroot) roots.set(x.domain, x.documentroot);
    }
  } catch { /* fall back below */ }
  try {
    for (const s of asList((await ctx.client.uapi("SubDomain", "listsubdomains")).data)) {
      const name = s.domain ?? `${s.subdomain}.${s.rootdomain}`;
      const dir = s.dir ?? s.basedir;
      if (name && dir && !roots.has(name)) roots.set(name, String(dir).startsWith("/") ? dir : `${home}/${dir}`);
    }
  } catch { /* optional */ }
  const main: string | undefined = list.main_domain;
  if (main && !roots.has(main)) roots.set(main, `${home}/public_html`);
  for (const p of list.parked_domains ?? []) if (!roots.has(p) && main && roots.has(main)) roots.set(p, roots.get(main)!);

  const ssl = new Map<string, DomainInfo["ssl"]>();
  try {
    for (const h of asList((await ctx.client.uapi("SSL", "installed_hosts")).data)) {
      const c = h.certificate ?? {};
      const info = {
        installed: true, issuer: c["issuer.organizationName"] ?? c.issuer?.organizationName,
        expires: c.not_after ? new Date(c.not_after * 1000).toISOString().slice(0, 10) : undefined,
        days_left: c.not_after ? Math.floor((c.not_after * 1000 - Date.now()) / 86_400_000) : null,
        self_signed: c.is_self_signed === 1 || c.is_self_signed === true || undefined,
      };
      for (const dn of [h.servername, ...asList(c.domains), ...asList(h.fqdns)]) if (dn) ssl.set(String(dn).replace(/^www\./, ""), info);
    }
  } catch { /* optional */ }

  const redirects = new Map<string, { to: string; type: string }>();
  try {
    for (const r of asList((await ctx.client.uapi("Mime", "list_redirects")).data)) {
      const f = formatRedirect(r);
      if (f.path === "/" || f.path === "" ) redirects.set(f.domain, { to: f.to, type: f.type });
    }
  } catch { /* optional */ }

  const out: DomainInfo[] = [];
  const add = (domain: string, type: DomainInfo["type"]) => out.push({
    domain, type, document_root: roots.get(domain), ssl: ssl.get(domain) ?? { installed: false }, redirect: redirects.get(domain),
  });
  if (main) add(main, "main");
  for (const d of list.addon_domains ?? []) add(d, "addon");
  for (const d of list.sub_domains ?? []) add(d, "sub");
  for (const d of list.parked_domains ?? []) add(d, "parked");
  return out;
}

function sharedRoots(all: DomainInfo[]) {
  const by = new Map<string, string[]>();
  for (const d of all) if (d.document_root) by.set(d.document_root, [...(by.get(d.document_root) ?? []), d.domain]);
  return [...by.entries()].filter(([, v]) => v.length > 1).map(([document_root, domains]) => ({ document_root, domains }));
}

/** "20m", "2h", "3d" or an ISO date → epoch seconds. */
export function parseSince(since: string): number {
  const m = since.trim().match(/^(\d+)\s*(m|min|h|d|j)$/i);
  if (m) return Math.floor(Date.now() / 1000) - Number(m[1]) * ({ m: 60, min: 60, h: 3600, d: 86400, j: 86400 } as any)[m[2].toLowerCase()];
  const t = Date.parse(since);
  if (!Number.isFinite(t)) throw new CpanelError(`"since" must be like 20m, 2h, 3d or a date (2026-12-22T10:00): got "${since}"`, "api");
  return Math.floor(t / 1000);
}

async function readErrorLog(ctx: Context, log: "error" | "suexec", { domain, max_lines, search, since }: { domain?: string; max_lines: number; search?: string; since?: string }) {
  const d = domain ?? ctx.mainDomain;
  const after = since ? parseSince(since) : undefined;
  // Ask for more lines when filtering, so the filter still returns up to max_lines entries
  const want = search || after ? Math.min(500, Math.max(max_lines * 5, 200)) : max_lines;
  const r = asList((await ctx.client.uapi("Stats", "get_site_errors", { domain: d, log, maxlines: want })).data);
  let entries = r.map((e: any) => ({ t: Number(e.date ?? 0), date: e.date ? new Date(e.date * 1000).toISOString() : undefined, entry: e.entry }));
  if (after) entries = entries.filter((e) => e.t >= after);
  if (search) entries = entries.filter((e) => String(e.entry ?? "").toLowerCase().includes(search.toLowerCase()));
  entries = entries.map(({ t, ...rest }) => rest) as any;
  return { domain: d, log: log === "error" ? "web server error log" : "suEXEC log", returned: Math.min(entries.length, max_lines), entries: entries.slice(0, max_lines) };
}

/** Resolve a user path against the home directory and refuse anything outside or denied. */
function resolvePath(ctx: Context, input: string): string {
  const home = (ctx.home ?? `/home/${ctx.cfg.username}`).replace(/\/$/, "");
  let p = (input ?? "").trim() || home;
  if (!p.startsWith("/")) p = `${home}/${p}`;
  // normalise "." and ".."
  const parts: string[] = [];
  for (const seg of p.split("/")) {
    if (!seg || seg === ".") continue;
    if (seg === "..") parts.pop();
    else parts.push(seg);
  }
  const abs = "/" + parts.join("/");
  if (abs !== home && !abs.startsWith(home + "/")) {
    throw new CpanelError(`Path outside the account's home directory: ${input}`, "api");
  }
  const hit = isDenied(abs, ctx.cfg.fileDenyPatterns);
  if (hit) throw new CpanelError(`Access to this path is blocked by the deny list (matches "${hit}").`, "api");
  return abs;
}

export const TOOLS: ToolDef[] = [
  {
    name: "account_overview_get",
    title: "Overview of the account",
    description:
      "Everything needed to get one's bearings in one call: account, disk use, each website with its folder, type, PHP version and SSL state, " +
      "Node.js applications, databases, and which tools are available or not. Start here.",
    input: {},
    probe: (ctx) => ctx.client.uapi("DomainInfo", "list_domains"),
    async run(ctx) {
      const part = async <T>(f: () => Promise<T>): Promise<T | { unavailable: string }> => {
        try { return await f(); } catch (e) { return { unavailable: (e as Error).message }; }
      };
      const php = await phpByVhost(ctx);
      return {
        account: await part(async () => {
          const u = (await ctx.client.uapi("Variables", "get_user_information")).data ?? {};
          return { user: u.user ?? ctx.cfg.username, home: ctx.home ?? u.home, plan: u.plan, main_domain: ctx.mainDomain, host: ctx.cfg.host };
        }),
        disk: await part(async () => {
          const q = (await ctx.client.uapi("Quota", "get_quota_info")).data ?? {};
          const used = Number(q.megabytes_used), limit = Number(q.megabyte_limit);
          return { used_mb: used, limit_mb: limit > 0 ? limit : "unlimited", used_percent: limit > 0 ? Math.round((used / limit) * 1000) / 10 : null };
        }),
        websites: await part(async () =>
          (await collectDomains(ctx)).map((d) => ({ domain: d.domain, type: d.type, folder: d.document_root, php: php[d.domain], ssl: d.ssl?.installed ? `until ${d.ssl.expires ?? "?"}` : "none", redirect: d.redirect?.to }))
        ),
        nodejs_applications: await part(async () =>
          Object.entries((await ctx.client.uapi("PassengerApps", "list_applications")).data ?? {}).map(([name, a]: any) => ({ name, domain: a.domain, enabled: a.enabled === 1 || a.enabled === true }))
        ),
        databases: await part(async () => asList((await ctx.client.uapi("Mysql", "list_databases")).data).map((x: any) => x.database ?? x)),
        tools: ctx.detection ? { available: ctx.detection.available, unavailable: ctx.detection.unavailable } : undefined,
        next: "Details: domains_get, diagnostics_scan, files_list, capabilities_get.",
      };
    },
  },
  {
    name: "account_info_get",
    title: "Account overview",
    description: "Account overview: user information, disk quota and resource usage (disk, bandwidth, databases, email accounts…).",
    input: {},
    probe: (ctx) => ctx.client.uapi("Variables", "get_user_information"),
    async run(ctx) {
      const settle = async (m: string, f: string) => {
        try { return (await ctx.client.uapi(m, f)).data; } catch (e) { return { unavailable: (e as Error).message }; }
      };
      const [user, quota, usage] = await Promise.all([
        settle("Variables", "get_user_information"),
        settle("Quota", "get_quota_info"),
        settle("ResourceUsage", "get_usages"),
      ]);
      return {
        user,
        quota,
        resource_usage: Array.isArray(usage)
          ? usage.map((u: any) => ({ id: u.id, description: u.description, usage: u.usage, maximum: u.maximum, formatter: u.formatter }))
          : usage,
      };
    },
  },
  {
    name: "account_disk_get",
    title: "Disk usage",
    description:
      "Disk usage of the account: total used and limit, split between emails, databases, mailing lists and files, " +
      "with the largest mailboxes and databases. Figures come from cPanel and may be a few hours old.",
    input: { top: z.number().int().min(1).max(50).default(10).describe("How many of the largest mailboxes and databases to show") },
    probe: (ctx) => ctx.client.uapi("Quota", "get_quota_info"),
    async run(ctx, { top }) {
      const MB = 1024 * 1024;
      const settle = async (m: string, f: string) => { try { return (await ctx.client.uapi(m, f)).data; } catch { return undefined; } };
      const [q, pops, dbs, lists, mainMail] = await Promise.all([
        settle("Quota", "get_quota_info"), settle("Email", "list_pops_with_disk"), settle("Mysql", "list_databases"),
        settle("Email", "get_lists_total_disk_usage"), settle("Email", "get_main_account_disk_usage_bytes"),
      ]);
      const usedMb = Number(q?.megabytes_used ?? NaN), limitMb = Number(q?.megabyte_limit ?? 0);
      const boxes = asList(pops).map((p: any) => ({ email: p.email ?? p.login, bytes: Number(p._diskused ?? p.diskused ?? 0) * (p._diskused ? 1 : MB) }))
        .sort((a, b) => b.bytes - a.bytes);
      const bases = asList(dbs).map((d: any) => ({ name: d.database, bytes: Number(d.disk_usage ?? 0) })).sort((a, b) => b.bytes - a.bytes);
      const mailBytes = boxes.reduce((s, b) => s + b.bytes, 0) + Number(mainMail ?? 0);
      const dbBytes = bases.reduce((s, d) => s + d.bytes, 0);
      const listBytes = Number(lists ?? 0);
      const mb = (b: number) => Math.round((b / MB) * 10) / 10;
      const totalBytes = Number.isFinite(usedMb) ? usedMb * MB : undefined;
      return {
        used_mb: Number.isFinite(usedMb) ? usedMb : null,
        limit_mb: limitMb > 0 ? limitMb : "unlimited",
        used_percent: limitMb > 0 && Number.isFinite(usedMb) ? Math.round((usedMb / limitMb) * 1000) / 10 : null,
        breakdown_mb: {
          emails: mb(mailBytes), databases: mb(dbBytes), mailing_lists: mb(listBytes),
          files_and_other: totalBytes !== undefined ? Math.max(0, mb(totalBytes - mailBytes - dbBytes - listBytes)) : null,
        },
        largest_mailboxes: boxes.slice(0, top).map((b) => ({ email: b.email, mb: mb(b.bytes) })),
        largest_databases: bases.slice(0, top).map((d) => ({ name: d.name, mb: mb(d.bytes) })),
        note: "Files and other = total minus emails, databases and lists (approximate).",
      };
    },
  },
  {
    name: "domains_list",
    title: "Domains",
    description:
      "Every domain of the account (main, addon, sub, parked) with its type, document root, SSL certificate status " +
      "(installed or not, issuer, expiry, days left) and redirect if any; plus the groups of domains that share the same folder.",
    input: {},
    probe: (ctx) => ctx.client.uapi("DomainInfo", "list_domains"),
    async run(ctx) {
      const all = await collectDomains(ctx);
      return { main_domain: all.find((d) => d.type === "main")?.domain, domains: all, shared_roots: sharedRoots(all) };
    },
  },
  {
    name: "domains_get",
    title: "Domain details",
    description: "Settings of one domain: type, document root, SSL certificate (installed or not, expiry), redirect, other domains sharing its folder.",
    input: { domain: z.string() },
    probe: (ctx) => ctx.client.uapi("DomainInfo", "list_domains"),
    async run(ctx, { domain }) {
      const all = await collectDomains(ctx);
      const d = all.find((x) => x.domain === domain.toLowerCase().replace(/^www\./, ""));
      if (!d) throw new CpanelError(`Unknown domain ${domain}. Domains of the account: ${all.map((x) => x.domain).join(", ")}.`, "api");
      const same = d.document_root ? all.filter((x) => x.document_root === d.document_root && x.domain !== d.domain).map((x) => x.domain) : [];
      return { ...d, shares_folder_with: same };
    },
  },
  {
    name: "domains_redirects_list",
    title: "Redirects",
    description: "HTTP redirects set in cPanel: source domain and path, destination, permanent (301) or temporary (302), with or without www.",
    input: {},
    probe: (ctx) => ctx.client.uapi("Mime", "list_redirects"),
    async run(ctx) {
      const r = asList((await ctx.client.uapi("Mime", "list_redirects")).data);
      return { redirects: r.map(formatRedirect) };
    },
  },
  {
    name: "domains_shared_roots_list",
    title: "Domains sharing a folder",
    description: "Groups of domains that point to the same folder (several domains showing the same website). cPanel has no API for this: it is computed from each domain's document root.",
    input: {},
    probe: (ctx) => ctx.client.uapi("DomainInfo", "list_domains"),
    async run(ctx) {
      const all = await collectDomains(ctx);
      return { groups: sharedRoots(all), domains_without_known_root: all.filter((d) => !d.document_root).map((d) => d.domain) };
    },
  },
  {
    name: "ssl_certificates_list",
    title: "SSL certificates",
    description: "Websites with their installed SSL certificate: covered domains, issuer, expiry date and days left. Flags certificates expiring within 'warn_days'.",
    input: { warn_days: z.number().int().min(1).max(365).default(20) },
    probe: (ctx) => ctx.client.uapi("SSL", "installed_hosts"),
    async run(ctx, { warn_days }) {
      const hosts = asList((await ctx.client.uapi("SSL", "installed_hosts")).data);
      const rows = hosts.map((h: any) => {
        const c = h.certificate ?? {};
        const left = daysLeft(c.not_after);
        return {
          website: h.servername ?? h.fqdns?.[0],
          domains: c.domains ?? h.fqdns,
          issuer: c["issuer.organizationName"] ?? c.issuer?.organizationName ?? c.issuer_text,
          self_signed: c.is_self_signed === 1 || c.is_self_signed === true,
          expires: c.not_after ? new Date(c.not_after * 1000).toISOString().slice(0, 10) : null,
          days_left: left,
          warning: left !== null && left <= warn_days ? (left < 0 ? "EXPIRED" : "expires soon") : undefined,
        };
      });
      return { total: rows.length, warnings: rows.filter((r) => r.warning).length, certificates: rows };
    },
  },
  {
    name: "ssl_certificates_get",
    title: "SSL certificate of a domain",
    description: "Certificate installed for one domain: covered names (www included or not), issuer, validity dates, days left, key type and size, self-signed or not.",
    input: { domain: z.string() },
    probe: (ctx) => ctx.client.uapi("SSL", "installed_hosts"),
    async run(ctx, { domain }) {
      const want = domain.toLowerCase().replace(/^www\./, "");
      const hosts = asList((await ctx.client.uapi("SSL", "installed_hosts")).data);
      const h = hosts.find((x: any) => [x.servername, ...asList(x.certificate?.domains), ...asList(x.fqdns)].some((d: any) => String(d).toLowerCase().replace(/^www\./, "") === want));
      if (!h) return { domain: want, installed: false, advice: "No certificate covers this domain: issue one (Let's Encrypt or AutoSSL, depending on your host)." };
      const c = h.certificate ?? {};
      const names = asList(c.domains).map(String);
      return {
        domain: want, installed: true, website: h.servername, covered_names: names,
        covers_www: names.includes(`www.${want}`) || names.includes(`*.${want}`),
        issuer: c["issuer.organizationName"] ?? c.issuer?.organizationName, self_signed: c.is_self_signed === 1 || c.is_self_signed === true,
        valid_from: c.not_before ? new Date(c.not_before * 1000).toISOString().slice(0, 10) : undefined,
        expires: c.not_after ? new Date(c.not_after * 1000).toISOString().slice(0, 10) : undefined,
        days_left: daysLeft(c.not_after), key: [c.key_algorithm, c.modulus_length ?? c.ecdsa_curve_name].filter(Boolean).join(" ") || undefined,
      };
    },
  },
  {
    name: "ssl_coverage_get",
    title: "SSL coverage of all domains",
    description: "Checks every domain of the account: without certificate, expired, expiring within warn_days, self-signed, or not covering www. Lists what needs attention first.",
    input: { warn_days: z.number().int().min(1).max(365).default(20) },
    probe: (ctx) => ctx.client.uapi("SSL", "installed_hosts"),
    async run(ctx, { warn_days }) {
      const all = await collectDomains(ctx);
      const hosts = asList((await ctx.client.uapi("SSL", "installed_hosts")).data);
      const names = new Set(hosts.flatMap((h: any) => asList(h.certificate?.domains).map((d: any) => String(d).toLowerCase())));
      const rows = all.map((d) => {
        const issues: string[] = [];
        if (!d.ssl.installed) issues.push("no certificate");
        else {
          if (d.ssl.days_left !== null && d.ssl.days_left !== undefined && d.ssl.days_left < 0) issues.push("expired");
          else if (d.ssl.days_left !== null && d.ssl.days_left !== undefined && d.ssl.days_left <= warn_days) issues.push(`expires in ${d.ssl.days_left} days`);
          if (d.ssl.self_signed) issues.push("self-signed");
          if (!names.has(`www.${d.domain}`) && !names.has(`*.${d.domain}`) && d.type !== "sub") issues.push("www not covered");
        }
        return { domain: d.domain, type: d.type, issuer: d.ssl.issuer, expires: d.ssl.expires, issues };
      });
      const bad = rows.filter((r) => r.issues.length);
      return { checked: rows.length, ok: rows.length - bad.length, needs_attention: bad, all: rows };
    },
  },
  {
    name: "ssl_autossl_problems_get",
    title: "AutoSSL problems",
    description: "Problems reported by cPanel's AutoSSL for each domain (why a free certificate could not be issued). Only on hosts that provide AutoSSL.",
    input: {},
    probe: (ctx) => ctx.client.uapi("SSL", "get_autossl_problems"),
    async run(ctx) {
      const r = asList((await ctx.client.uapi("SSL", "get_autossl_problems")).data);
      return {
        problems: r.map((p: any) => ({ domain: p.domain, problem: p.problem, date: p.time ? new Date(p.time).toISOString?.() ?? p.time : undefined })),
      };
    },
  },
  {
    name: "ssl_autossl_exclusions_list",
    title: "Domains excluded from AutoSSL",
    description: "Domains for which AutoSSL will not issue certificates. Only on hosts that provide AutoSSL.",
    input: {},
    probe: (ctx) => ctx.client.uapi("SSL", "get_autossl_excluded_domains"),
    async run(ctx) {
      const r = asList((await ctx.client.uapi("SSL", "get_autossl_excluded_domains")).data);
      return { excluded: r.map((x: any) => x.excluded_domain ?? x.domain ?? x) };
    },
  },
  {
    name: "mysql_databases_list",
    title: "MySQL databases",
    description: "MySQL databases (size, users with access), MySQL users and server version.",
    input: {},
    probe: (ctx) => ctx.client.uapi("Mysql", "list_databases"),
    async run(ctx) {
      const [dbs, users, server] = await Promise.all([
        ctx.client.uapi("Mysql", "list_databases"),
        ctx.client.uapi("Mysql", "list_users").catch(() => ({ data: [] })),
        ctx.client.uapi("Mysql", "get_server_information").catch(() => ({ data: null })),
      ]);
      return {
        server: server.data,
        databases: asList(dbs.data).map((d: any) => ({ name: d.database, disk_usage_bytes: d.disk_usage, users: d.users })),
        users: asList(users.data).map((u: any) => ({ name: u.user, databases: u.databases })),
      };
    },
  },
  {
    name: "mysql_privileges_get",
    title: "Database privileges",
    description: "Privileges a MySQL user has on a database (use full names, with the account prefix).",
    input: { user: z.string(), database: z.string() },
    probe: (ctx) => ctx.client.uapi("Mysql", "list_databases"),
    async run(ctx, { user, database }) {
      const r = await ctx.client.uapi("Mysql", "get_privileges_on_database", { user, database });
      return { user, database, privileges: r.data };
    },
  },
  {
    name: "mysql_remote_list",
    title: "Remote MySQL hosts",
    description:
      "Remote MySQL: addresses (IP, host name or pattern with %) allowed to connect to the account's databases from outside the server, " +
      "with their note. Flags very open entries such as '%' (anyone).",
    input: {},
    probe: (ctx) => ctx.client.uapi("Mysql", "get_host_notes"),
    async run(ctx) {
      const d = (await ctx.client.uapi("Mysql", "get_host_notes")).data;
      const entries = Array.isArray(d)
        ? d.map((h: any) => ({ host: h.host ?? h, note: h.note ?? "" }))
        : Object.entries(d ?? {}).map(([host, note]) => ({ host, note: String(note ?? "") }));
      return {
        hosts: entries.map((e) => ({
          ...e,
          warning: e.host === "%" ? "anyone on the Internet can try to connect" : /%/.test(e.host) && !/\d+\.\d+\.\d+/.test(e.host) ? "very broad pattern" : undefined,
        })),
        note: "localhost is always allowed and is not listed. Connections from these hosts still need a MySQL user and password.",
      };
    },
  },
  {
    name: "mysql_restrictions_get",
    title: "MySQL naming rules",
    description: "Naming rules for databases and MySQL users on this account: mandatory prefix and maximum lengths.",
    input: {},
    probe: (ctx) => ctx.client.uapi("Mysql", "get_restrictions"),
    async run(ctx) {
      const d = (await ctx.client.uapi("Mysql", "get_restrictions")).data ?? {};
      return {
        prefix: d.prefix, max_database_name_length: d.max_database_name_length, max_username_length: d.max_username_length,
        example: d.prefix ? `${d.prefix}site` : undefined,
      };
    },
  },
  {
    name: "files_list",
    title: "List a directory",
    description:
      "Lists a directory of the account (path relative to the home directory, or absolute inside it). " +
      "Sensitive paths (.env, secrets, keys, .ssh, wp-config.php…) are hidden.",
    input: {
      path: z.string().default("").describe("Directory, e.g. 'public_html' (empty = home directory)"),
      show_hidden: z.boolean().default(false),
    },
    probe: (ctx) => ctx.client.uapi("Fileman", "list_files", { dir: ctx.home ?? "public_html" }),
    async run(ctx, { path, show_hidden }) {
      const dir = resolvePath(ctx, path);
      const r = await ctx.client.uapi("Fileman", "list_files", {
        dir, show_hidden: show_hidden ? 1 : 0, include_mime: 0, check_for_leaf_directories: 0,
      });
      const all = asList(r.data);
      const visible = all.filter((f: any) => !isDenied(f.fullpath ?? `${dir}/${f.file}`, ctx.cfg.fileDenyPatterns));
      return {
        directory: dir,
        hidden_by_deny_list: all.length - visible.length,
        entries: visible.map((f: any) => ({
          name: f.file, type: f.type, size: f.size, human_size: f.humansize,
          modified: f.mtime ? new Date(f.mtime * 1000).toISOString() : undefined, permissions: f.nicemode,
        })),
      };
    },
  },
  {
    name: "files_read",
    title: "Read a text file",
    description:
      "Reads a text file of the account. Whole file (size-limited), or only some lines (start_line + lines), or only the lines around a text (search). " +
      "Partial reads accept bigger files since only the requested part is returned. Sensitive files (.env, secrets, keys, wp-config.php…) are always refused.",
    input: {
      path: z.string().describe("File path, e.g. 'public_html/.htaccess'"),
      start_line: z.number().int().min(1).optional().describe("First line to return (1 = first line)"),
      lines: z.number().int().min(1).max(2000).optional().describe("Number of lines to return (default 200 when start_line is given)"),
      search: z.string().max(200).optional().describe("Only return the lines around this text (case-insensitive)"),
      around: z.number().int().min(0).max(20).default(5).describe("Lines shown before and after each match"),
      max_matches: z.number().int().min(1).max(50).default(20),
    },
    probe: (ctx) => ctx.client.uapi("Fileman", "list_files", { dir: ctx.home ?? "public_html" }),
    async run(ctx, { path, start_line, lines, search, around, max_matches }) {
      const abs = resolvePath(ctx, path);
      const partial = start_line !== undefined || search !== undefined;
      if (!partial) {
        const content = await readText(ctx, abs, ctx.cfg.maxFileBytes + 1);
        const truncated = Buffer.byteLength(content) > ctx.cfg.maxFileBytes;
        const out = truncated ? content.slice(0, ctx.cfg.maxFileBytes) : content;
        return {
          path: abs, truncated, total_lines: content.split("\n").length,
          sha256: truncated ? undefined : createHash("sha256").update(out).digest("hex"),
          hint: truncated ? "File too long: use start_line/lines or search to read a part." : undefined,
          content: out,
        };
      }
      const text = await readText(ctx, abs, PARTIAL_READ_MAX);
      const all = text.split("\n");
      const width = String(all.length).length;
      const num = (i: number) => `${String(i + 1).padStart(width)}| ${all[i]}`;
      if (search !== undefined) {
        const needle = search.toLowerCase();
        const hits: number[] = [];
        for (let i = 0; i < all.length && hits.length < max_matches; i++) if (all[i].toLowerCase().includes(needle)) hits.push(i);
        const blocks: string[] = [];
        let lastEnd = -1;
        for (const h of hits) {
          const from = Math.max(0, h - around, lastEnd + 1), to = Math.min(all.length - 1, h + around);
          if (from > lastEnd + 1 && blocks.length) blocks.push("…");
          for (let i = from; i <= to; i++) blocks.push(num(i));
          lastEnd = to;
        }
        return { path: abs, total_lines: all.length, search, matches: hits.map((h) => h + 1), more_matches_possible: hits.length >= max_matches, content: blocks.join("\n") };
      }
      const from = start_line! - 1, count = lines ?? 200;
      if (from >= all.length) throw new CpanelError(`The file has only ${all.length} line(s).`, "api");
      const to = Math.min(all.length, from + count);
      return {
        path: abs, total_lines: all.length, start_line: from + 1, end_line: to,
        next_start_line: to < all.length ? to + 1 : undefined,
        content: all.slice(from, to).map((_, k) => num(from + k)).join("\n"),
      };
    },
  },
  {
    name: "files_info_get",
    title: "File or folder information",
    description: "Information about a file or folder of the account: type, size, permissions, owner, last change. Sensitive paths are refused.",
    input: { path: z.string().describe("File or folder path, relative to the home directory") },
    probe: (ctx) => ctx.client.uapi("Fileman", "list_files", { dir: ctx.home ?? "public_html" }),
    async run(ctx, { path }) {
      const abs = resolvePath(ctx, path);
      const d = (await ctx.client.uapi("Fileman", "get_file_information", { path: abs, include_permissions: 1 })).data ?? {};
      return {
        path: abs, type: d.type, size_bytes: d.size, human_size: d.humansize, permissions: d.nicemode ?? d.mode,
        owner: d.user, group: d.group, modified: d.mtime ? new Date(d.mtime * 1000).toISOString() : undefined,
        mime: d.mimetype, readable: d.read, writable: d.write,
      };
    },
  },
  {
    name: "ftp_accounts_list",
    title: "FTP accounts",
    description: "FTP accounts: login, home folder, disk usage and quota, type; plus the server name and port to connect to.",
    input: {},
    probe: (ctx) => ctx.client.uapi("Ftp", "list_ftp_with_disk"),
    async run(ctx) {
      const r = asList((await ctx.client.uapi("Ftp", "list_ftp_with_disk")).data);
      return {
        server: { host: ctx.cfg.host, port: 21, security: "FTPS (explicit TLS) recommended" },
        accounts: r.map((a: any) => ({
          login: a.login ?? a.user, home: a.dir ?? a.homedir, relative_home: a.reldir, type: a.accttype ?? a.type,
          disk_used: a.humandiskused ?? a.diskused, quota: a.humandiskquota ?? a.diskquota, used_percent: a.diskusedpercent,
        })),
      };
    },
  },
  {
    name: "git_repositories_list",
    title: "Git repositories",
    description: "Git repositories managed by cPanel's Git™ Version Control (path, branch, remote, last update) and recent deployments.",
    input: {},
    probe: (ctx) => ctx.client.uapi("VersionControl", "retrieve"),
    async run(ctx) {
      const repos = asList((await ctx.client.uapi("VersionControl", "retrieve")).data);
      let deployments: any[] = [];
      try { deployments = asList((await ctx.client.uapi("VersionControlDeployment", "retrieve")).data); } catch { /* optional */ }
      return {
        repositories: repos.map((r: any) => ({
          name: r.name, path: r.repository_root, branch: r.branch, remote: r.source_repository?.url,
          last_update: r.last_update, deployable: r.deployable, clone_url: r.clone_urls?.read_only?.[0],
        })),
        recent_deployments: deployments.slice(-20),
      };
    },
  },
  {
    name: "email_accounts_list",
    title: "Email accounts",
    description: "Email accounts with disk usage, quota and suspension status. Optional domain filter. Forwarders are listed by email_forwarders_list.",
    input: { domain: z.string().optional() },
    probe: (ctx) => ctx.client.uapi("Email", "list_pops_with_disk"),
    async run(ctx, { domain }) {
      const pops = await ctx.client.uapi("Email", "list_pops_with_disk", { domain });
      return {
        accounts: asList(pops.data).map((p: any) => ({
          email: p.email ?? p.login, disk_used: p.humandiskused ?? p.diskused, quota: p.humandiskquota ?? p.diskquota,
          used_percent: p.diskusedpercent, suspended_login: !!Number(p.suspended_login ?? 0) || undefined,
          suspended_incoming: !!Number(p.suspended_incoming ?? 0) || undefined, suspended_outgoing: !!Number(p.suspended_outgoing ?? 0) || undefined,
        })),
      };
    },
  },
  {
    name: "email_forwarders_list",
    title: "Email forwarders",
    description: "Forwarders: addresses whose mail is copied to another address, and domains forwarded as a whole. Optional domain filter.",
    input: { domain: z.string().optional() },
    probe: (ctx) => ctx.client.uapi("Email", "list_forwarders"),
    async run(ctx, { domain }) {
      const fwd = asList((await ctx.client.uapi("Email", "list_forwarders", { domain })).data);
      const domains = domain ? [domain] : [];
      if (!domain) {
        try { domains.push(...((await ctx.client.uapi("DomainInfo", "list_domains")).data?.addon_domains ?? []), ctx.mainDomain ?? ""); } catch { /* optional */ }
      }
      const domainFwd: any[] = [];
      for (const d of domains.filter(Boolean)) {
        try { domainFwd.push(...asList((await ctx.client.uapi("Email", "list_domain_forwarders", { domain: d })).data)); } catch { /* optional */ }
      }
      return {
        forwarders: fwd.map((f: any) => ({ from: f.dest ?? f.html_dest, to: f.forward ?? f.html_forward })),
        domain_forwarders: domainFwd.map((f: any) => ({ domain: f.dest ?? f.domain, to: f.forward })),
      };
    },
  },
  {
    name: "email_autoresponders_list",
    title: "Auto-responders",
    description: "Auto-responders (automatic replies) of a domain: address, subject, active period.",
    input: { domain: z.string().optional().describe("Default: main domain") },
    probe: (ctx) => ctx.client.uapi("Email", "list_auto_responders", { domain: ctx.mainDomain }),
    async run(ctx, { domain }) {
      const d = domain ?? ctx.mainDomain;
      const r = asList((await ctx.client.uapi("Email", "list_auto_responders", { domain: d })).data);
      return { domain: d, autoresponders: r.map((a: any) => ({ address: a.email, subject: a.subject })) };
    },
  },
  {
    name: "email_autoresponders_get",
    title: "Auto-responder details",
    description: "Full settings of one auto-responder: sender name, subject, text, HTML or not, interval between replies, start and stop dates.",
    input: { address: z.string().describe("Address with the auto-responder") },
    probe: (ctx) => ctx.client.uapi("Email", "list_auto_responders", { domain: ctx.mainDomain }),
    async run(ctx, { address }) {
      const a = (await ctx.client.uapi("Email", "get_auto_responder", { email: address })).data ?? {};
      const date = (t: any) => (Number(t) > 0 ? new Date(Number(t) * 1000).toISOString() : null);
      return {
        address, from_name: a.from, subject: a.subject, body: a.body, html: !!Number(a.is_html ?? 0),
        interval_hours: a.interval, start: date(a.start), stop: date(a.stop), charset: a.charset,
      };
    },
  },
  {
    name: "email_lists_list",
    title: "Mailing lists",
    description: "Mailing lists (Mailman): name, domain, public or private, disk usage. Members are managed in Mailman's own interface.",
    input: { domain: z.string().optional() },
    probe: (ctx) => ctx.client.uapi("Email", "list_lists"),
    async run(ctx, { domain }) {
      const r = asList((await ctx.client.uapi("Email", "list_lists", { domain })).data);
      return {
        lists: r.map((l: any) => ({
          list: l.list, domain: l.listid?.split("_").pop() ?? l.domain, access: l.accesstype, disk_used: l.humandiskused ?? l.diskused,
          delegates: l.delegates || undefined,
        })),
      };
    },
  },
  {
    name: "email_filters_list",
    title: "Email filters",
    description: "Email filters of a mailbox, or account-level filters when no address is given: name, enabled, rules and actions summary.",
    input: { address: z.string().optional().describe("Mailbox; empty = filters that apply to the whole account") },
    probe: (ctx) => ctx.client.uapi("Email", "list_filters"),
    async run(ctx, { address }) {
      const r = asList((await ctx.client.uapi("Email", "list_filters", { account: address })).data);
      return { scope: address ?? "account", filters: r.map(summariseFilter) };
    },
  },
  {
    name: "email_filters_get",
    title: "Email filter details",
    description: "Rules and actions of one email filter.",
    input: {
      filter_name: z.string(),
      address: z.string().optional().describe("Mailbox; empty = account-level filter"),
    },
    probe: (ctx) => ctx.client.uapi("Email", "list_filters"),
    async run(ctx, { filter_name, address }) {
      const r = (await ctx.client.uapi("Email", "get_filter", { filtername: filter_name, account: address })).data;
      return { scope: address ?? "account", ...summariseFilter({ filtername: filter_name, ...(r ?? {}) }) };
    },
  },
  {
    name: "email_spam_get",
    title: "Spam settings",
    description: "Spam protection (SpamAssassin): enabled or not, score threshold, spam box, automatic deletion and its score.",
    input: {},
    probe: (ctx) => ctx.client.uapi("Email", "get_spam_settings"),
    async run(ctx) {
      const d = (await ctx.client.uapi("Email", "get_spam_settings")).data ?? {};
      const on = (v: any) => (v === undefined ? undefined : !!Number(v));
      return {
        spam_filter_enabled: on(d.spam_enabled ?? d.spamassassin_enabled),
        score_threshold: d.spam_status_changeable === 0 ? undefined : d.spam_score ?? d.required_score ?? d.spam_threshold,
        spam_box_enabled: on(d.spam_box_enabled),
        auto_delete_enabled: on(d.spam_auto_delete),
        auto_delete_score: d.spam_auto_delete_score,
        raw: d,
      };
    },
  },
  {
    name: "email_messages_list",
    title: "List messages of a mailbox",
    description:
      "Latest messages of a mailbox (read-only, nothing is marked as read): uid, subject, 2-line preview, sender, recipients, " +
      "date, size, read/flagged/answered status, format (html, text or html+text) and attachments (part, name, type such as PDF or PNG, size). " +
      "The mailbox password must be in the local settings file. Use the uid with email_messages_read, and uid + part with email_attachments_get.",
    input: {
      address: z.string().describe("Mailbox address, e.g. contact@example.com"),
      limit: z.number().int().min(1).max(200).default(50).describe("How many of the latest messages to return"),
      new_since_last_call: z.boolean().default(false).describe("Only messages not returned by a previous call for this mailbox and folder"),
      unread_only: z.boolean().default(false).describe("Only unread messages"),
      folder: z.string().default("INBOX").describe("Folder to read (INBOX, Sent, Archive…)"),
    },
    probe: async (ctx) => {
      if (!ctx.mail?.addresses.length) {
        throw new CpanelError(`No mailbox password configured (settings file: ${ctx.settings?.path ?? "none"}).`, "unavailable");
      }
    },
    run: (ctx, args) => ctx.mail!.listMessages(args),
  },
  {
    name: "email_messages_read",
    title: "Read a message",
    description:
      "Full content of one message (read-only, not marked as read): headers, format, text body (HTML converted to text), attachment list " +
      "(part, name, type, size; use email_attachments_get to save one). Identify the message by address, folder and the uid given by email_messages_list.",
    input: {
      address: z.string().describe("Mailbox address"),
      uid: z.number().int().positive().describe("Message uid, from email_messages_list"),
      folder: z.string().default("INBOX"),
      max_chars: z.number().int().min(500).max(100000).default(20000).describe("Maximum length of the returned text"),
    },
    probe: async (ctx) => {
      if (!ctx.mail?.addresses.length) {
        throw new CpanelError(`No mailbox password configured (settings file: ${ctx.settings?.path ?? "none"}).`, "unavailable");
      }
    },
    run: (ctx, args) => ctx.mail!.readMessage(args),
  },
  {
    name: "email_attachments_get",
    title: "Get an attachment",
    description:
      "Downloads one attachment of a message and saves it on this computer (attachments folder of the settings file, " +
      "default ~/Downloads/cpanel-mcp-fr). Returns the saved file path, name, type, size and SHA-256; the file content is not read or returned. " +
      "Identify it by address, folder, uid and the part given by email_messages_list.",
    input: {
      address: z.string().describe("Mailbox address"),
      uid: z.number().int().positive().describe("Message uid, from email_messages_list"),
      part: z.string().regex(/^\d+(\.\d+)*$/).describe("Attachment part number, from email_messages_list (e.g. '2' or '1.2')"),
      folder: z.string().default("INBOX"),
    },
    probe: async (ctx) => {
      if (!ctx.mail?.addresses.length) {
        throw new CpanelError(`No mailbox password configured (settings file: ${ctx.settings?.path ?? "none"}).`, "unavailable");
      }
    },
    run: (ctx, args) => ctx.mail!.getAttachment(args),
  },
  {
    name: "dns_zone_get",
    title: "DNS zone",
    description: "Records of a DNS zone (defaults to the main domain), decoded: line number, name, type, TTL, value.",
    input: { zone: z.string().optional().describe("Domain whose zone to read (default: main domain)") },
    probe: (ctx) => ctx.client.uapi("DNS", "parse_zone", { zone: ctx.mainDomain }),
    async run(ctx, { zone }) {
      const z0 = zone ?? ctx.mainDomain;
      if (!z0) throw new CpanelError("No zone given and main domain unknown.", "api");
      const recs = asList((await ctx.client.uapi("DNS", "parse_zone", { zone: z0 })).data);
      return {
        zone: z0,
        records: recs
          .filter((r: any) => r.type === "record" || r.record_type)
          .map((r: any) => ({
            line: r.line_index,
            name: b64(r.dname_b64) ?? r.dname,
            type: r.record_type,
            ttl: r.ttl,
            value: Array.isArray(r.data_b64) ? r.data_b64.map(b64).join(" ") : r.data,
          })),
      };
    },
  },
  {
    name: "errorlog_webserver_read",
    title: "Web server error log",
    description:
      "Latest entries of the web server (Apache) error log for a domain: PHP errors and warnings, missing files, refused access, .htaccess errors. " +
      "Optional text filter.",
    input: {
      domain: z.string().optional().describe("Default: main domain"),
      max_lines: z.number().int().min(1).max(500).default(50),
      search: z.string().optional().describe("Only entries containing this text (e.g. 'PHP Fatal', 'File does not exist')"),
      since: z.string().optional().describe("Only entries since: 20m, 2h, 3d, or a date like 2026-12-22T10:00"),
    },
    probe: (ctx) => ctx.client.uapi("Stats", "get_site_errors", { domain: ctx.mainDomain, maxlines: 1 }),
    run: (ctx, args) => readErrorLog(ctx, "error", args),
  },
  {
    name: "errorlog_suexec_read",
    title: "suEXEC events",
    description:
      "Latest suEXEC events: scripts (CGI, PHP run as the account) that the server refused to run, usually because of wrong permissions " +
      "or owner (e.g. a folder writable by everyone). Optional text filter.",
    input: {
      domain: z.string().optional().describe("Default: main domain"),
      max_lines: z.number().int().min(1).max(500).default(50),
      search: z.string().optional().describe("Only entries containing this text"),
      since: z.string().optional().describe("Only entries since: 20m, 2h, 3d, or a date"),
    },
    probe: (ctx) => ctx.client.uapi("Stats", "get_site_errors", { domain: ctx.mainDomain, log: "suexec", maxlines: 1 }),
    run: (ctx, args) => readErrorLog(ctx, "suexec", args),
  },
  {
    name: "stats_bandwidth_get",
    title: "Bandwidth",
    description: "Bandwidth records for the account's domains.",
    input: {},
    probe: (ctx) => ctx.client.uapi("Stats", "get_bandwidth"),
    async run(ctx) {
      return (await ctx.client.uapi("Stats", "get_bandwidth")).data;
    },
  },
  {
    name: "php_versions_list",
    title: "PHP versions",
    description: "PHP version of the account (global default) and of each website, whether a website inherits the default, and the versions installed on the server.",
    input: {},
    probe: (ctx) => ctx.client.uapi("LangPHP", "php_get_vhost_versions"),
    async run(ctx) {
      const [vh, inst, def] = await Promise.all([
        ctx.client.uapi("LangPHP", "php_get_vhost_versions"),
        ctx.client.uapi("LangPHP", "php_get_installed_versions").catch(() => ({ data: null })),
        ctx.client.uapi("LangPHP", "php_get_system_default_version").catch(() => ({ data: null })),
      ]);
      return {
        global_default: def.data?.version ?? def.data ?? null,
        websites: asList(vh.data).map((v: any) => ({
          website: v.vhost, version: v.version, document_root: v.documentroot,
          inherits_default: v.phpversion_source ? String(JSON.stringify(v.phpversion_source)).includes("system_default") : undefined,
        })),
        installed_versions: inst.data?.versions ?? inst.data,
      };
    },
  },
  {
    name: "php_settings_list",
    title: "PHP settings and their values",
    description:
      "PHP settings, globally (no domain) or for one domain: PHP version, every option with its current value, default value " +
      "and whether it was changed (memory_limit, upload_max_filesize, max_execution_time…), extra lines of the custom php.ini, " +
      "and where the php.ini files are. Extensions are not exposed by the cPanel API (see the note).",
    input: {
      domain: z.string().optional().describe("Website (domain); empty = global settings of the account"),
      changed_only: z.boolean().default(false).describe("Only the options whose value differs from the default"),
    },
    probe: (ctx) => ctx.client.uapi("LangPHP", "php_ini_get_user_basic_directives", { type: "home" }),
    async run(ctx, { domain, changed_only }) {
      const scope: Record<string, string> = domain ? { type: "vhost", vhost: domain } : { type: "home" };
      const settle = async (f: string, params: Record<string, string>) => {
        try { return (await ctx.client.uapi("LangPHP", f, params)).data; } catch (e) { return { __error: (e as Error).message }; }
      };
      const [basic, content, paths, vhosts, def] = await Promise.all([
        settle("php_ini_get_user_basic_directives", scope),
        settle("php_ini_get_user_content", scope),
        settle("php_ini_get_user_paths", {}),
        settle("php_get_vhost_versions", {}),
        settle("php_get_system_default_version", {}),
      ]);
      const directives = asList(basic?.directives ?? basic).filter((d: any) => d && typeof d === "object" && !("__error" in d)).map((d: any) => {
        const value = d.value ?? d.cpanel_default ?? d.default_value;
        const deflt = d.default_value ?? d.cpanel_default;
        return {
          name: d.key ?? d.name, value: value === undefined ? undefined : String(value), default: deflt === undefined ? undefined : String(deflt),
          changed: value !== undefined && deflt !== undefined ? String(value) !== String(deflt) : undefined, type: d.type, description: d.info,
        };
      });
      // Lines of the user's own php.ini that are not basic directives
      const known = new Set(directives.map((d) => d.name));
      const raw: string = typeof content?.content === "string" ? content.content : "";
      const custom = raw.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith(";") && !l.startsWith("[") && l.includes("="))
        .map((l) => { const i = l.indexOf("="); return { name: l.slice(0, i).trim(), value: l.slice(i + 1).trim().replace(/^"(.*)"$/, "$1") }; })
        .filter((d) => !known.has(d.name));
      const vh = domain ? asList(vhosts).find((v: any) => v.vhost === domain) : undefined;
      return {
        scope: domain ? `domain ${domain}` : "global (account)",
        php_version: domain ? vh?.version ?? null : def?.version ?? (typeof def === "string" ? def : null),
        options: changed_only ? directives.filter((d) => d.changed) : directives,
        custom_php_ini_lines: custom,
        php_ini_paths: paths && !("__error" in paths) ? paths : undefined,
        extensions: {
          available_through_cpanel_api: false,
          note: "cPanel's API does not list PHP extensions. On CloudLinux hosts (o2switch) they are managed in « Select PHP Version »; they can also be listed with 'php -m' over SSH.",
        },
        errors: [basic, content].filter((x: any) => x && x.__error).map((x: any) => x.__error),
      };
    },
  },
  {
    name: "errorpage_list",
    title: "Custom error pages",
    description:
      "Custom error pages of each website (404, 500…): which error codes have their own page (cPanel's <code>.shtml files at the site root), " +
      "and ErrorDocument rules found in the site's .htaccess, which take precedence.",
    input: { domain: z.string().optional().describe("Website; empty = every website") },
    probe: (ctx) => ctx.client.uapi("Fileman", "list_files", { dir: ctx.home ?? "public_html" }),
    async run(ctx, { domain }) {
      const all = (await collectDomains(ctx)).filter((d) => d.document_root && (!domain || d.domain === domain.toLowerCase()));
      if (domain && !all.length) throw new CpanelError(`Unknown domain or document root: ${domain}.`, "api");
      // Several domains can share a folder: read each folder once
      const byRoot = new Map<string, string[]>();
      for (const d of all) byRoot.set(d.document_root!, [...(byRoot.get(d.document_root!) ?? []), d.domain]);
      const sites = [];
      for (const [root, domains] of byRoot) {
        let pages: { code: number; file: string; size_bytes?: number; modified?: string }[] = [];
        let rules: { code: number; target: string }[] = [];
        try {
          const files = asList((await ctx.client.uapi("Fileman", "list_files", { dir: root, show_hidden: 1 })).data);
          pages = files.filter((f: any) => /^\d{3}\.shtml$/.test(f.file))
            .map((f: any) => ({ code: Number(f.file.slice(0, 3)), file: `${root}/${f.file}`, size_bytes: f.size, modified: f.mtime ? new Date(f.mtime * 1000).toISOString() : undefined }))
            .sort((a, b) => a.code - b.code);
          if (files.some((f: any) => f.file === ".htaccess")) {
            const c = (await ctx.client.uapi("Fileman", "get_file_content", { dir: root, file: ".htaccess" })).data?.content ?? "";
            rules = [...String(c).matchAll(/^\s*ErrorDocument\s+(\d{3})\s+(.+?)\s*$/gim)].map((m) => ({ code: Number(m[1]), target: m[2] }));
          }
        } catch (e) {
          sites.push({ domains, document_root: root, error: (e as Error).message });
          continue;
        }
        sites.push({ domains, document_root: root, custom_pages: pages, htaccess_error_documents: rules });
      }
      return { sites, note: "An ErrorDocument rule in .htaccess wins over the cPanel <code>.shtml page for the same code." };
    },
  },
  {
    name: "errorpage_get",
    title: "Read a custom error page",
    description: "Content of the custom error page of a website for one error code (e.g. 404), and the rule that applies.",
    input: { domain: z.string(), code: z.number().int().min(400).max(599).describe("HTTP error code, e.g. 404") },
    probe: (ctx) => ctx.client.uapi("Fileman", "list_files", { dir: ctx.home ?? "public_html" }),
    async run(ctx, { domain, code }) {
      const d = (await collectDomains(ctx)).find((x) => x.domain === domain.toLowerCase().replace(/^www\./, ""));
      if (!d?.document_root) throw new CpanelError(`Unknown domain or document root: ${domain}.`, "api");
      let rule: string | undefined;
      try {
        const c = (await ctx.client.uapi("Fileman", "get_file_content", { dir: d.document_root, file: ".htaccess" })).data?.content ?? "";
        rule = String(c).match(new RegExp(`^\\s*ErrorDocument\\s+${code}\\s+(.+?)\\s*$`, "im"))?.[1];
      } catch { /* no .htaccess */ }
      let content: string | null = null;
      try { content = (await ctx.client.uapi("Fileman", "get_file_content", { dir: d.document_root, file: `${code}.shtml` })).data?.content ?? null; }
      catch { content = null; }
      return {
        domain: d.domain, code, file: `${d.document_root}/${code}.shtml`, exists: content !== null,
        htaccess_rule: rule ?? null, applies: rule ? `.htaccess rule (${rule})` : content !== null ? "cPanel page" : "server default page",
        content,
      };
    },
  },
  {
    name: "apache_handlers_list",
    title: "Apache handlers",
    description:
      "Apache handlers: which program handles each file extension (e.g. .pl → cgi-script). Shows whether each one is a system handler " +
      "(set by the host, cannot be changed or deleted) or a user handler (created on the account).",
    input: { origin: z.enum(["all", "user", "system"]).default("all") },
    probe: (ctx) => ctx.client.uapi("Mime", "list_handlers"),
    async run(ctx, { origin }) {
      const r = asList((await ctx.client.uapi("Mime", "list_handlers")).data);
      const rows = r.map((h: any) => {
        const o = String(h.origin ?? h.type ?? (h.user ? "user" : "system")).toLowerCase();
        return { extension: h.extension ?? h.ext, handler: h.handler, origin: o.includes("user") ? "user" : "system" };
      });
      const shown = origin === "all" ? rows : rows.filter((x) => x.origin === origin);
      return {
        total: rows.length, user_handlers: rows.filter((x) => x.origin === "user").length,
        handlers: shown, note: "System handlers come from the host: they cannot be modified or deleted from the account.",
      };
    },
  },
  {
    name: "apache_mime_list",
    title: "MIME types",
    description:
      "MIME types: which content type the server sends for each file extension (e.g. .webp → image/webp). Shows whether each one is " +
      "a system type (set by the host, cannot be changed or deleted) or a user type (created on the account). Optional search.",
    input: {
      origin: z.enum(["all", "user", "system"]).default("user").describe("Default 'user': the system list is long"),
      search: z.string().optional().describe("Extension or type to look for, e.g. 'webp' or 'json'"),
    },
    probe: (ctx) => ctx.client.uapi("Mime", "list_mime"),
    async run(ctx, { origin, search }) {
      const r = asList((await ctx.client.uapi("Mime", "list_mime")).data);
      const rows = r.map((m: any) => {
        const o = String(m.origin ?? (m.user ? "user" : "system")).toLowerCase();
        const exts = asList(m.extensions ?? String(m.extension ?? "").split(/\s+/)).map(String).filter(Boolean)
          .map((e) => (e.startsWith(".") ? e : `.${e}`));
        return { type: m.type ?? m.mime, extensions: exts, origin: o.includes("user") ? "user" : "system" };
      });
      let shown = origin === "all" ? rows : rows.filter((x) => x.origin === origin);
      if (search) {
        const q = search.toLowerCase().replace(/^\./, "");
        shown = shown.filter((x) => String(x.type).toLowerCase().includes(q) || x.extensions.some((e) => e.slice(1).toLowerCase() === q));
      }
      return {
        total: rows.length, user_types: rows.filter((x) => x.origin === "user").length, returned: shown.length, types: shown,
        note: "System MIME types come from the host: they cannot be modified or deleted from the account.",
      };
    },
  },
  {
    name: "backups_list",
    title: "Backups",
    description: "Account backups available on the server.",
    input: {},
    probe: (ctx) => ctx.client.uapi("Backup", "list_backups"),
    async run(ctx) {
      return { backups: (await ctx.client.uapi("Backup", "list_backups")).data };
    },
  },
  // ---------------------------------------------------------------- email: authentication, routing, default address, delivery
  {
    name: "email_auth_get",
    title: "Email authentication (SPF, DKIM, DMARC, PTR)",
    description:
      "Checks the email authentication records of the account's domains: SPF, DKIM, DMARC (state, current record, expected record) " +
      "and the server's reverse DNS (PTR). Missing or invalid records make mail land in spam. DKIM private keys are never read.",
    input: { domain: z.string().optional().describe("One domain (default: every domain, up to 15)") },
    probe: (ctx) => ctx.client.uapi("EmailAuth", "validate_current_spfs", { domain: ctx.mainDomain }),
    async run(ctx, { domain }) {
      const domains = domain ? [domain] : (await collectDomains(ctx)).map((d) => d.domain).slice(0, 15);
      const pick = (r: any) => {
        const x = asList(r)[0] ?? r ?? {};
        return { state: x.state ?? x.status, current: x.current ?? x.record, expected: x.expected, reason: x.reason };
      };
      const rows = [];
      for (const d of domains) {
        const row: any = { domain: d };
        for (const [k, fn] of [["spf", "validate_current_spfs"], ["dkim", "validate_current_dkims"], ["dmarc", "validate_current_dmarcs"]] as const) {
          try {
            row[k] = pick((await ctx.client.uapi("EmailAuth", fn, { domain: d })).data);
          } catch (e) {
            row[k] = { error: (e as Error).message };
          }
        }
        rows.push(row);
      }
      let ptr: unknown;
      try {
        ptr = asList((await ctx.client.uapi("EmailAuth", "validate_current_ptrs")).data).map((p: any) => ({ ip: p.ip_address ?? p.ip, state: p.state, name: p.ptr_records ?? p.ptr }));
      } catch (e) {
        ptr = { error: (e as Error).message };
      }
      return { domains: rows, ptr, note: "state VALID = correct; anything else = to fix (v2: email_auth_spf_set, email_auth_dkim_set, email_auth_dmarc_set)." };
    },
  },
  {
    name: "email_routing_get",
    title: "Email routing (MX)",
    description: "Where mail for each domain is delivered: MX records, and whether the server treats the domain as local (mail kept here) or remote (mail sent elsewhere).",
    input: { domain: z.string().optional().describe("One domain (default: all)") },
    probe: (ctx) => ctx.client.uapi("Email", "list_mxs", { domain: ctx.mainDomain }),
    async run(ctx, { domain }) {
      const d = asList((await ctx.client.uapi("Email", "list_mxs", domain ? { domain } : {})).data);
      return d.map((x: any) => ({
        domain: x.domain,
        routing: x.mxcheck,
        detected: x.detected,
        always_accept: x.alwaysaccept,
        mx: asList(x.entries).map((e: any) => ({ exchanger: e.mx ?? e.exchanger, priority: e.priority })),
      }));
    },
  },
  {
    name: "email_default_get",
    title: "Default (catch-all) address",
    description: "What happens to mail sent to an address that does not exist on each domain: refused (:fail:), silently dropped (:blackhole:), or delivered to an address.",
    input: { domain: z.string().optional().describe("One domain (default: all)") },
    probe: (ctx) => ctx.client.uapi("Email", "list_default_address", { domain: ctx.mainDomain }),
    async run(ctx, { domain }) {
      const d = asList((await ctx.client.uapi("Email", "list_default_address", domain ? { domain } : {})).data);
      const meaning = (v: string) =>
        /^:fail:/.test(v) ? "refused with an error to the sender" : /^:blackhole:/.test(v) ? "dropped without telling the sender" : v ? "delivered to this address" : undefined;
      return d.map((x: any) => ({ domain: x.domain, default_address: x.defaultaddress, meaning: meaning(String(x.defaultaddress ?? "")) }));
    },
  },
  {
    name: "email_delivery_trace",
    title: "Trace the delivery route of an address",
    description: "Shows the route the server would follow to deliver a message to an address (local mailbox, forwarders, filters, remote server). Useful when mail does not arrive.",
    input: { address: z.string().email().describe("Recipient address") },
    probe: (ctx) => ctx.client.uapi("Email", "list_mxs", { domain: ctx.mainDomain }),
    async run(ctx, { address }) {
      return (await ctx.client.uapi("Email", "trace_delivery", { recipient: address })).data;
    },
  },
  // ---------------------------------------------------------------- calendars and contacts (settings only in v1)
  {
    name: "contacts_settings_get",
    title: "Calendar and contacts connection settings",
    description: "CalDAV and CardDAV addresses and ports to connect a phone or mail program to the account's calendars and address books, and whether the shared address book is on. No password is shown.",
    input: {},
    probe: (ctx) => ctx.client.uapi("DAV", "get_calendar_contacts_config"),
    async run(ctx) {
      const d = { ...((await ctx.client.uapi("DAV", "get_calendar_contacts_config")).data ?? {}) };
      for (const k of Object.keys(d)) if (/pass/i.test(k)) delete d[k];
      let shared: unknown;
      try {
        shared = (await ctx.client.uapi("DAV", "has_shared_global_addressbook")).data;
      } catch { /* optional */ }
      return { ...d, shared_global_addressbook: shared };
    },
  },
  {
    name: "calendars_delegates_list",
    title: "Calendar delegations",
    description: "Calendars shared with other users of the account (who can read or edit whose calendar).",
    input: {},
    probe: (ctx) => ctx.client.uapi("CCS", "list_delegates"),
    async run(ctx) {
      return asList((await ctx.client.uapi("CCS", "list_delegates")).data);
    },
  },
  // ---------------------------------------------------------------- security
  {
    name: "security_lastlogin_get",
    title: "Last cPanel login address",
    description: "IP address of the most recent (or current) login to this cPanel account. An address you do not recognise is a warning sign.",
    input: {},
    probe: (ctx) => ctx.client.uapi("LastLogin", "get_last_or_current_logged_in_ip"),
    async run(ctx) {
      return { ip: (await ctx.client.uapi("LastLogin", "get_last_or_current_logged_in_ip")).data };
    },
  },
  {
    name: "security_privacy_list",
    title: "Password-protected directories",
    description: "Sub-directories of a directory and whether each is password-protected (Directory Privacy).",
    input: { dir: z.string().default("public_html").describe("Directory, relative to the home directory") },
    probe: (ctx) => ctx.client.uapi("DirectoryPrivacy", "list_directories", { dir: ctx.home ? `${ctx.home}/public_html` : "public_html" }),
    async run(ctx, { dir }) {
      const abs = resolvePath(ctx, dir);
      const d = asList((await ctx.client.uapi("DirectoryPrivacy", "list_directories", { dir: abs })).data);
      return d
        .filter((x: any) => !isDenied(String(x.path ?? ""), ctx.cfg.fileDenyPatterns))
        .map((x: any) => ({ path: x.path, protected: !!(x.state?.protected ?? x.protected), name: x.state?.auth_name ?? x.auth_name }));
    },
  },
  {
    name: "security_privacy_get",
    title: "Protection of one directory",
    description: "Whether a directory is password-protected, the name shown in the login box, and the user names allowed (never their passwords).",
    input: { dir: z.string().describe("Directory, relative to the home directory") },
    probe: (ctx) => ctx.client.uapi("DirectoryPrivacy", "list_directories", { dir: ctx.home ? `${ctx.home}/public_html` : "public_html" }),
    async run(ctx, { dir }) {
      const abs = resolvePath(ctx, dir);
      const p = (await ctx.client.uapi("DirectoryPrivacy", "is_directory_protected", { dir: abs })).data;
      let users: unknown = [];
      try {
        users = asList((await ctx.client.uapi("DirectoryPrivacy", "list_users", { dir: abs })).data).map((u: any) => u.user ?? u);
      } catch { /* none */ }
      return { dir: abs, protected: !!(p?.protected ?? p), name: p?.auth_name, users };
    },
  },
  {
    name: "security_hotlink_get",
    title: "Hotlink protection",
    description: "Whether other websites are prevented from embedding your files (images…), which sites are allowed, protected extensions and redirect.",
    input: {},
    probe: (ctx) => ctx.client.uapi("Mime", "list_hotlinks"),
    async run(ctx) {
      return (await ctx.client.uapi("Mime", "list_hotlinks")).data;
    },
  },
  {
    name: "security_modsecurity_list",
    title: "ModSecurity per domain",
    description: "Whether the ModSecurity web application firewall is on for each domain. Off means common attacks (SQL injection, malicious requests) are not filtered.",
    input: {},
    probe: (ctx) => ctx.client.uapi("ModSecurity", "list_domains"),
    async run(ctx) {
      const d = asList((await ctx.client.uapi("ModSecurity", "list_domains")).data);
      return d.map((x: any) => ({ domain: x.domain, enabled: x.enabled === 1 || x.enabled === true, type: x.type }));
    },
  },
  // ---------------------------------------------------------------- directory indexes
  {
    name: "files_indexes_list",
    title: "Directory listing settings",
    description: "For the sub-directories of a directory: whether visitors see a list of the files when there is no index page (standard, fancy, disabled or inherited).",
    input: { dir: z.string().default("public_html").describe("Directory, relative to the home directory") },
    probe: (ctx) => ctx.client.uapi("DirectoryIndexes", "get_indexing", { dir: ctx.home ? `${ctx.home}/public_html` : "public_html" }),
    async run(ctx, { dir }) {
      const abs = resolvePath(ctx, dir);
      const d = asList((await ctx.client.uapi("DirectoryIndexes", "list_directories", { dir: abs })).data);
      return d
        .filter((x: any) => !isDenied(String(x.path ?? ""), ctx.cfg.fileDenyPatterns))
        .map((x: any) => ({ path: x.path, indexing: x.state?.index_type ?? x.index_type ?? x.state }));
    },
  },
  {
    name: "files_indexes_get",
    title: "Directory listing of one directory",
    description: "Whether visitors see a list of the files of this directory when there is no index page.",
    input: { dir: z.string().describe("Directory, relative to the home directory") },
    probe: (ctx) => ctx.client.uapi("DirectoryIndexes", "get_indexing", { dir: ctx.home ? `${ctx.home}/public_html` : "public_html" }),
    async run(ctx, { dir }) {
      const abs = resolvePath(ctx, dir);
      return { dir: abs, indexing: (await ctx.client.uapi("DirectoryIndexes", "get_indexing", { dir: abs })).data };
    },
  },
  // ---------------------------------------------------------------- FTP sessions
  {
    name: "ftp_sessions_list",
    title: "Active FTP sessions",
    description: "FTP connections open right now: account, client address, what it is doing, since when.",
    input: {},
    probe: (ctx) => ctx.client.uapi("Ftp", "list_sessions"),
    async run(ctx) {
      const d = asList((await ctx.client.uapi("Ftp", "list_sessions")).data);
      return { total: d.length, sessions: d.map((s: any) => ({ login: s.user ?? s.login, host: s.host, status: s.status, file: s.file, since: s.logintime ?? s.time, pid: s.pid })) };
    },
  },
  // ---------------------------------------------------------------- statistics and logs
  {
    name: "stats_sites_list",
    title: "Statistics reports",
    description: "Where the visitor statistics reports (AWStats, Webalizer, Analog) of each domain can be opened.",
    input: {},
    probe: (ctx) => ctx.client.uapi("Stats", "list_sites"),
    async run(ctx) {
      return (await ctx.client.uapi("Stats", "list_sites")).data;
    },
  },
  {
    name: "logs_archives_list",
    title: "Access log archives",
    description: "Archived access log files kept in the account (one per domain and month), with their size.",
    input: {},
    probe: (ctx) => ctx.client.uapi("LogManager", "get_settings"),
    async run(ctx) {
      return asList((await ctx.client.uapi("LogManager", "list_archives")).data).map((a: any) => ({ file: a.file ?? a.path, size: a.humansize ?? a.size, modified: a.mtime ? new Date(a.mtime * 1000).toISOString() : undefined }));
    },
  },
  {
    name: "logs_settings_get",
    title: "Log archiving settings",
    description: "Whether access logs are archived each month in the account, and whether old archives are deleted.",
    input: {},
    probe: (ctx) => ctx.client.uapi("LogManager", "get_settings"),
    async run(ctx) {
      return (await ctx.client.uapi("LogManager", "get_settings")).data;
    },
  },
  {
    name: "logs_phperrors_list",
    title: "PHP error log files",
    description: "PHP error_log files found in a website, with their size and date (read one with files_read).",
    input: { domain: z.string().optional().describe("Website (default: main domain)") },
    probe: (ctx) => ctx.client.uapi("LogManager", "get_settings"),
    async run(ctx, { domain }) {
      const d = asList((await ctx.client.uapi("LogManager", "list_error_logs", { domain: domain ?? ctx.mainDomain })).data);
      return d.filter((x: any) => !isDenied(String(x.path ?? x.file ?? ""), ctx.cfg.fileDenyPatterns));
    },
  },
  // ---------------------------------------------------------------- restore from backups
  {
    name: "backups_restore_list",
    title: "Browse backups",
    description: "Lists a directory as it exists in the server's backups (which backups contain it, and its files), before restoring something.",
    input: { path: z.string().default("public_html").describe("Directory, relative to the home directory") },
    probe: (ctx) => ctx.client.uapi("Restore", "directory_listing", { path: "/" }),
    async run(ctx, { path }) {
      const abs = resolvePath(ctx, path);
      const rel = abs.slice((ctx.home ?? "").length) || "/";
      const d = asList((await ctx.client.uapi("Restore", "directory_listing", { path: rel.endsWith("/") ? rel : `${rel}/` })).data);
      return d.filter((x: any) => !isDenied(`${abs}/${x.name ?? ""}`, ctx.cfg.fileDenyPatterns));
    },
  },
  {
    name: "backups_restore_find",
    title: "Backups of one file",
    description: "Which backups hold a given file or directory, with the date, size and backup identifier (needed to restore it in v2).",
    input: { path: z.string().describe("File or directory, relative to the home directory") },
    probe: (ctx) => ctx.client.uapi("Restore", "directory_listing", { path: "/" }),
    async run(ctx, { path }) {
      const abs = resolvePath(ctx, path);
      const rel = abs.slice((ctx.home ?? "").length) || "/";
      return (await ctx.client.uapi("Restore", "query_file_info", { path: rel, exists: 1 })).data;
    },
  },
  // ---------------------------------------------------------------- Node.js / Python applications
  {
    name: "nodejs_apps_list",
    title: "Node.js / Python applications",
    description:
      "Applications run by Passenger on the account (cPanel « Application Manager » / « Setup Node.js App »): name, folder, domain and address, mode, state. " +
      "Environment variables are listed by name only: their values may hold secrets and are never shown.",
    input: {},
    probe: (ctx) => ctx.client.uapi("PassengerApps", "list_applications"),
    async run(ctx) {
      const d = (await ctx.client.uapi("PassengerApps", "list_applications")).data ?? {};
      return Object.entries(Array.isArray(d) ? Object.fromEntries(d.map((a: any) => [a.name, a])) : d).map(([name, a]: [string, any]) => ({
        name,
        path: a.path,
        domain: a.domain,
        base_uri: a.base_uri,
        mode: a.deployment_mode,
        enabled: a.enabled === 1 || a.enabled === true,
        dependencies: a.deps,
        environment_variables: Object.keys(a.envvars ?? {}),
      }));
    },
  },
  // ---------------------------------------------------------------- security audit
  {
    name: "audit_security_get",
    title: "Security check of the account",
    description:
      "One call that checks the main risks of the account and lists findings by severity: SSL certificates expired or expiring, AutoSSL problems, " +
      "Remote MySQL open to everyone, ModSecurity off, PHP versions past end of life, anonymous FTP, SPF/DKIM problems, directory listing on websites, last login address. " +
      "Each check runs on its own; a check that cannot run is reported, not fatal.",
    input: {},
    probe: (ctx) => ctx.client.uapi("DomainInfo", "list_domains"),
    async run(ctx) {
      type Finding = { severity: "high" | "medium" | "low" | "info"; area: string; message: string };
      const findings: Finding[] = [];
      const skipped: { area: string; reason: string }[] = [];
      const check = async (area: string, fn: () => Promise<void>) => {
        try {
          await fn();
        } catch (e) {
          skipped.push({ area, reason: (e as Error).message });
        }
      };
      const domains = await collectDomains(ctx).catch(() => [] as DomainInfo[]);

      await check("ssl", async () => {
        for (const h of asList((await ctx.client.uapi("SSL", "installed_hosts")).data)) {
          const left = daysLeft(h.certificate?.not_after);
          if (left === null) continue;
          if (left < 0) findings.push({ severity: "high", area: "ssl", message: `${h.servername}: certificate EXPIRED ${-left} day(s) ago` });
          else if (left <= 14) findings.push({ severity: "medium", area: "ssl", message: `${h.servername}: certificate expires in ${left} day(s)` });
        }
      });
      await check("autossl", async () => {
        const p = asList((await ctx.client.uapi("SSL", "get_autossl_problems")).data);
        if (p.length) findings.push({ severity: "medium", area: "autossl", message: `${p.length} AutoSSL problem(s), e.g. ${p[0].domain}: ${String(p[0].problem ?? "").slice(0, 120)}` });
      });
      await check("mysql_remote", async () => {
        const d = (await ctx.client.uapi("Mysql", "get_host_notes")).data;
        const hosts = Array.isArray(d) ? d.map((h: any) => h.host ?? h) : Object.keys(d ?? {});
        if (hosts.includes("%")) findings.push({ severity: "high", area: "mysql_remote", message: "Remote MySQL allows '%': anyone on the Internet can try to log in to your databases" });
        for (const h of hosts) if (h !== "%" && /%/.test(h) && !/\d+\.\d+\.\d+/.test(h)) findings.push({ severity: "medium", area: "mysql_remote", message: `Remote MySQL allows a very broad pattern: ${h}` });
      });
      await check("modsecurity", async () => {
        const off = asList((await ctx.client.uapi("ModSecurity", "list_domains")).data).filter((x: any) => !(x.enabled === 1 || x.enabled === true));
        if (off.length) findings.push({ severity: "low", area: "modsecurity", message: `ModSecurity is off for: ${off.map((x: any) => x.domain).join(", ")}` });
      });
      await check("php", async () => {
        // End of security support (php.net): 8.1 → 2025-12-31, 8.2 → 2026-12-31, 8.3 → 2027-12-31, 8.4 → 2028-12-31.
        const eol: Record<string, string> = { "8.1": "2025-12-31", "8.2": "2026-12-31", "8.3": "2027-12-31", "8.4": "2028-12-31" };
        for (const v of asList((await ctx.client.uapi("LangPHP", "php_get_vhost_versions")).data)) {
          const m = String(v.version ?? "").match(/(\d)(\d+)$/) ?? String(v.version ?? "").match(/(\d)\.(\d+)/);
          if (!m) continue;
          const ver = `${m[1]}.${m[2]}`;
          const end = eol[ver] ?? (Number(m[1]) < 8 || ver === "8.0" ? "2023-11-26" : undefined);
          if (!end) continue;
          const daysToEnd = Math.floor((Date.parse(end) - Date.now()) / 86_400_000);
          if (daysToEnd < 0) findings.push({ severity: "high", area: "php", message: `${v.vhost}: PHP ${ver} no longer receives security fixes (since ${end})` });
          else if (daysToEnd <= 60) findings.push({ severity: "low", area: "php", message: `${v.vhost}: PHP ${ver} stops receiving security fixes on ${end}` });
        }
      });
      await check("ftp", async () => {
        const a = (await ctx.client.uapi("Ftp", "allows_anonymous_ftp")).data;
        if (a?.allows === 1 || a === 1 || a?.allows === true) findings.push({ severity: "medium", area: "ftp", message: "Anonymous FTP logins are allowed" });
      });
      await check("email_auth", async () => {
        for (const d of domains.slice(0, 10)) {
          for (const [k, fn] of [["SPF", "validate_current_spfs"], ["DKIM", "validate_current_dkims"]] as const) {
            const r = asList((await ctx.client.uapi("EmailAuth", fn, { domain: d.domain })).data)[0];
            const state = r?.state ?? r?.status;
            if (state && state !== "VALID") findings.push({ severity: "low", area: "email_auth", message: `${d.domain}: ${k} ${state}` });
          }
        }
      });
      await check("directory_listing", async () => {
        for (const d of domains.slice(0, 10)) {
          if (!d.document_root) continue;
          const ix = (await ctx.client.uapi("DirectoryIndexes", "get_indexing", { dir: d.document_root })).data;
          const t = String(ix?.index_type ?? ix ?? "");
          if (/standard|fancy/i.test(t)) findings.push({ severity: "low", area: "directory_listing", message: `${d.domain}: visitors can list files of folders without an index page (${t})` });
        }
      });
      await check("last_login", async () => {
        const ip = (await ctx.client.uapi("LastLogin", "get_last_or_current_logged_in_ip")).data;
        if (ip) findings.push({ severity: "info", area: "last_login", message: `Last cPanel login from ${ip}: check that it is you` });
      });

      const order = { high: 0, medium: 1, low: 2, info: 3 };
      findings.sort((a, b) => order[a.severity] - order[b.severity]);
      return {
        checked_at: new Date().toISOString(),
        summary: { high: findings.filter((f) => f.severity === "high").length, medium: findings.filter((f) => f.severity === "medium").length, low: findings.filter((f) => f.severity === "low").length },
        findings,
        not_checked: skipped,
      };
    },
  },
  // ================================================================ search and compare files
  {
    name: "files_search",
    title: "Search files",
    description:
      "Searches files by name (wildcards * and ?), extension or content, in a directory and its sub-directories, with limits on depth, number of results, files read and time. " +
      "Sensitive paths (deny list) are never listed nor read.",
    input: {
      path: z.string().default("public_html").describe("Where to search, relative to the home directory"),
      name: z.string().optional().describe("File name pattern, e.g. '*.php', 'config*'"),
      extension: z.string().optional().describe("Extension without the dot, e.g. 'log'"),
      content: z.string().optional().describe("Text to look for inside files (text files only, slower)"),
      max_depth: z.number().int().min(0).max(8).default(4),
      max_results: z.number().int().min(1).max(200).default(50),
      show_hidden: z.boolean().default(false),
    },
    probe: (ctx) => ctx.client.uapi("Fileman", "list_files", { dir: ctx.home ?? "public_html" }),
    async run(ctx, { path, name, extension, content, max_depth, max_results, show_hidden }) {
      if (!name && !extension && !content) throw new CpanelError("Give at least one of: name, extension, content.", "api");
      const re = name ? globToRegExp(name) : undefined;
      const ext = extension?.replace(/^\./, "").toLowerCase();
      const results: any[] = [];
      let filesRead = 0;
      const walk = await walkFiles(ctx, resolvePath(ctx, path), { maxDepth: max_depth, showHidden: show_hidden });
      for (const f of walk.files) {
        if (results.length >= max_results) break;
        if (re && !re.test(f.name)) continue;
        if (ext && !f.name.toLowerCase().endsWith(`.${ext}`)) continue;
        if (content) {
          if (f.size > ctx.cfg.maxFileBytes || filesRead >= SEARCH_MAX_READS || !looksText(f.name)) continue;
          filesRead++;
          const text = await readText(ctx, f.path).catch(() => undefined);
          if (text === undefined) continue;
          const lines = text.split("\n");
          const hits = [];
          for (let i = 0; i < lines.length && hits.length < 3; i++) {
            if (lines[i].toLowerCase().includes(content.toLowerCase())) hits.push({ line: i + 1, text: lines[i].trim().slice(0, 200) });
          }
          if (!hits.length) continue;
          results.push({ path: f.path, size: f.size, modified: f.modified, matches: hits });
        } else results.push({ path: f.path, size: f.size, modified: f.modified });
      }
      return {
        searched: walk.root, results, files_scanned: walk.files.length, files_read: content ? filesRead : undefined,
        limits_reached: [walk.truncated ? `walk stopped (${walk.reason})` : null, results.length >= max_results ? "max_results" : null, content && filesRead >= SEARCH_MAX_READS ? `content read limit (${SEARCH_MAX_READS} files)` : null].filter(Boolean),
        hidden_by_deny_list: walk.denied,
      };
    },
  },
  {
    name: "files_compare",
    title: "Compare two text files",
    description: "Shows the differences between two text files of the account (unified diff), e.g. a file and its copy before a change. Sensitive files are refused.",
    input: {
      path_a: z.string().describe("First file (the old version), relative to the home directory"),
      path_b: z.string().describe("Second file (the new version)"),
      context: z.number().int().min(0).max(10).default(3).describe("Unchanged lines shown around each change"),
    },
    probe: (ctx) => ctx.client.uapi("Fileman", "list_files", { dir: ctx.home ?? "public_html" }),
    async run(ctx, { path_a, path_b, context }) {
      const a = resolvePath(ctx, path_a), b = resolvePath(ctx, path_b);
      const [ta, tb] = [await readText(ctx, a), await readText(ctx, b)];
      if (ta === tb) return { identical: true, path_a: a, path_b: b };
      const patch = createTwoFilesPatch(a, b, ta, tb, "", "", { context });
      let added = 0, removed = 0;
      for (const l of patch.split("\n")) {
        if (l.startsWith("+") && !l.startsWith("+++")) added++;
        else if (l.startsWith("-") && !l.startsWith("---")) removed++;
      }
      const max = 40_000;
      return { identical: false, path_a: a, path_b: b, lines_added: added, lines_removed: removed, truncated: patch.length > max, diff: patch.slice(0, max) };
    },
  },
  // ================================================================ permissions
  {
    name: "security_permissions_list",
    title: "Risky file permissions",
    description:
      "Looks for files and folders whose permissions are risky: writable by everyone (777, 666…), files more open than 644, folders more open than 755, " +
      "configuration files readable by everyone. Contents are never read.",
    input: {
      path: z.string().default("public_html").describe("Where to look, relative to the home directory"),
      max_depth: z.number().int().min(0).max(8).default(5),
    },
    probe: (ctx) => ctx.client.uapi("Fileman", "list_files", { dir: ctx.home ?? "public_html" }),
    async run(ctx, { path, max_depth }) {
      const walk = await walkFiles(ctx, resolvePath(ctx, path), { maxDepth: max_depth, showHidden: true, includeDirs: true });
      const findings: any[] = [];
      for (const f of [...walk.dirs, ...walk.files]) {
        const mode = parseInt(String(f.mode ?? ""), 8);
        if (!Number.isFinite(mode)) continue;
        const m = (mode & 0o777).toString(8).padStart(3, "0");
        const isDir = f.type === "dir";
        if (mode & 0o002) findings.push({ severity: "high", path: f.path, mode: m, issue: "writable by every user of the server" });
        else if (mode & 0o020) findings.push({ severity: "medium", path: f.path, mode: m, issue: `writable by the group (recommended: ${isDir ? "755" : "644"})` });
        else if (!isDir && mode & 0o111 && /\.(php|html?|js|css|txt|json|xml)$/i.test(f.name)) findings.push({ severity: "low", path: f.path, mode: m, issue: "executable bit on a web file (recommended: 644)" });
        if (!isDir && !(mode & 0o022) && mode & 0o004 && /(^|[._-])(config|configuration|settings|credentials?|database)\.(php|ini|json|ya?ml|inc)$/i.test(f.name)) {
          findings.push({ severity: "low", path: f.path, mode: m, issue: "configuration file readable by everyone (consider 640 or 600 if the site still works)" });
        }
      }
      const order: any = { high: 0, medium: 1, low: 2 };
      findings.sort((x, y) => order[x.severity] - order[y.severity]);
      return { checked: walk.files.length + walk.dirs.length, root: walk.root, limits_reached: walk.truncated ? walk.reason : undefined, findings: findings.slice(0, 200), total_findings: findings.length };
    },
  },
  // ================================================================ website structure and WordPress
  {
    name: "website_structure_get",
    title: "Structure of a website",
    description:
      "What a website is made of: folder, entry point, probable CMS or framework (WordPress, Joomla, Drupal, PrestaShop, Laravel, Symfony, Node.js…) with the evidence, " +
      "dependencies declared in composer.json / package.json, .htaccess, Node.js application. Sensitive files are not read.",
    input: { domain: z.string().optional().describe("Website (default: main domain)") },
    probe: (ctx) => ctx.client.uapi("Fileman", "list_files", { dir: ctx.home ?? "public_html" }),
    async run(ctx, { domain }) {
      const d = await findDomain(ctx, domain);
      const root = d.document_root ?? resolvePath(ctx, "public_html");
      const top = await listDir(ctx, root, true);
      const names = new Set(top.map((f) => f.name));
      const has = (n: string) => names.has(n);
      const sub = async (dir: string) => new Set((await listDir(ctx, `${root}/${dir}`, true).catch(() => [])).map((f) => f.name));
      const detected: { name: string; confidence: string; evidence: string[] }[] = [];
      const add = (name: string, confidence: string, ...evidence: string[]) => detected.push({ name, confidence, evidence });
      if (has("wp-includes") && has("wp-admin")) add("WordPress", "high", "wp-includes/", "wp-admin/", ...(has("wp-config.php") ? ["wp-config.php (not read)"] : []));
      if (has("administrator") && has("configuration.php")) add("Joomla", "high", "administrator/", "configuration.php (not read)");
      if (has("core") && (await sub("core")).has("lib")) add("Drupal", "medium", "core/lib/");
      if (has("classes") && has("modules") && has("themes") && (has("init.php") || has("config"))) add("PrestaShop", "medium", "classes/", "modules/", "themes/");
      if (has("artisan")) add("Laravel", "high", "artisan");
      if (has("symfony.lock") || (has("bin") && (await sub("bin")).has("console"))) add("Symfony", "medium", has("symfony.lock") ? "symfony.lock" : "bin/console");
      if (has("package.json")) add("Node.js / JavaScript project", "medium", "package.json");
      if (has("composer.json")) add("PHP project with Composer", "medium", "composer.json");
      if (!detected.length && (has("index.html") || has("index.htm"))) add("Static website (HTML)", "medium", has("index.html") ? "index.html" : "index.htm");
      const deps = async (file: string, keys: string[]) => {
        if (!has(file)) return undefined;
        try {
          const j = JSON.parse(await readText(ctx, `${root}/${file}`));
          return Object.fromEntries(keys.filter((k) => j[k]).map((k) => [k, j[k]]));
        } catch {
          return { error: "could not be read or parsed" };
        }
      };
      let apps: any[] = [];
      try {
        const a = (await ctx.client.uapi("PassengerApps", "list_applications")).data ?? {};
        apps = Object.entries(a).filter(([, x]: any) => x.domain === d.domain).map(([name, x]: any) => ({ name, path: x.path, base_uri: x.base_uri }));
      } catch { /* optional */ }
      return {
        domain: d.domain, document_root: root,
        entry_point: ["index.php", "index.html", "index.htm", "app.js", "server.js"].filter(has),
        htaccess: has(".htaccess"),
        detected,
        composer: await deps("composer.json", ["name", "require", "require-dev"]),
        package: await deps("package.json", ["name", "version", "engines", "dependencies", "devDependencies"]),
        nodejs_applications: apps,
        top_level: top.filter((f) => !isDenied(f.path, ctx.cfg.fileDenyPatterns)).map((f) => (f.type === "dir" ? `${f.name}/` : f.name)).slice(0, 80),
      };
    },
  },
  {
    name: "wordpress_sites_list",
    title: "WordPress installations",
    description:
      "Finds WordPress installations in the websites' folders (and one level below), with their version, the PHP version of the site and points to check: " +
      "readme.html (shows the version), xmlrpc.php, debug.log left in wp-content, uploads writable by everyone. wp-config.php is never read.",
    input: {},
    probe: (ctx) => ctx.client.uapi("Fileman", "list_files", { dir: ctx.home ?? "public_html" }),
    async run(ctx) {
      const sites = await findWordPress(ctx);
      const php = await phpByVhost(ctx);
      const out = [];
      for (const s of sites) {
        const top = new Set((await listDir(ctx, s.path, true)).map((f) => f.name));
        const content = await listDir(ctx, `${s.path}/wp-content`, true).catch(() => []);
        const uploads = content.find((f) => f.name === "uploads");
        const v = await readText(ctx, `${s.path}/wp-includes/version.php`).catch(() => "");
        const checks = [];
        if (top.has("readme.html")) checks.push({ severity: "low", issue: "readme.html is public and shows the WordPress version" });
        if (top.has("xmlrpc.php")) checks.push({ severity: "info", issue: "xmlrpc.php present: a frequent target of password attacks (block it if unused)" });
        if (content.some((f) => f.name === "debug.log")) checks.push({ severity: "medium", issue: "wp-content/debug.log exists: it may be readable from the web and reveal errors" });
        if (uploads && parseInt(String(uploads.mode ?? "0"), 8) & 0o002) checks.push({ severity: "high", issue: "wp-content/uploads is writable by everyone" });
        out.push({
          path: s.path, domain: s.domain,
          version: v.match(/\$wp_version\s*=\s*'([^']+)'/)?.[1],
          required_php: v.match(/\$required_php_version\s*=\s*'([^']+)'/)?.[1],
          site_php: s.domain ? php[s.domain] : undefined,
          checks,
        });
      }
      return { total: out.length, sites: out, note: "Compare the version with the latest one on wordpress.org (this server does not contact external sites)." };
    },
  },
  {
    name: "wordpress_plugins_list",
    title: "WordPress plugins",
    description: "Plugins of a WordPress installation (folder name, name, version, required PHP and WordPress versions), read from their file headers. Whether each one is active is stored in the database and is not shown.",
    input: { path: z.string().describe("WordPress folder, relative to the home directory (see wordpress_sites_list)") },
    probe: (ctx) => ctx.client.uapi("Fileman", "list_files", { dir: ctx.home ?? "public_html" }),
    run: (ctx, { path }) => wpComponents(ctx, path, "plugins"),
  },
  {
    name: "wordpress_themes_list",
    title: "WordPress themes",
    description: "Themes of a WordPress installation (folder, name, version, parent theme, required PHP version), read from their style.css header.",
    input: { path: z.string().describe("WordPress folder, relative to the home directory") },
    probe: (ctx) => ctx.client.uapi("Fileman", "list_files", { dir: ctx.home ?? "public_html" }),
    run: (ctx, { path }) => wpComponents(ctx, path, "themes"),
  },
  // ================================================================ backups integrity (metadata)
  {
    name: "backups_integrity_get",
    title: "Backups check (metadata)",
    description:
      "Checks what can be checked without restoring: backups present, date of the most recent one, archives of the home directory and their size (an empty archive is flagged). " +
      "This is a metadata check, not a restore test.",
    input: { max_age_days: z.number().int().min(1).max(90).default(7) },
    probe: (ctx) => ctx.client.uapi("Fileman", "list_files", { dir: ctx.home ?? "public_html" }),
    async run(ctx, { max_age_days }) {
      const findings: any[] = [];
      const sources: any = {};
      try {
        sources.cpanel_backups = asList((await ctx.client.uapi("Backup", "list_backups")).data).slice(0, 30);
      } catch (e) { sources.cpanel_backups = { unavailable: (e as Error).message }; }
      try {
        const list = asList((await ctx.client.uapi("Restore", "directory_listing", { path: "/" })).data);
        const ids = [...new Set(list.map((x: any) => x.backupID ?? x.backup_id).filter(Boolean))];
        sources.server_backups = { backups_seen: ids };
      } catch (e) { sources.server_backups = { unavailable: (e as Error).message }; }
      const home = (ctx.home ?? `/home/${ctx.cfg.username}`).replace(/\/$/, "");
      const archives = (await listDir(ctx, home, false).catch(() => [])).filter((f) => /^backup-.*\.(tar\.gz|tgz|zip)$/i.test(f.name));
      sources.home_archives = archives.map((a) => ({ file: a.name, size: a.size, modified: a.modified }));
      for (const a of archives) if (!a.size) findings.push({ severity: "high", message: `${a.name} is empty` });
      const dates: number[] = [
        ...archives.map((a) => Date.parse(a.modified ?? "")),
        ...((Array.isArray(sources.server_backups?.backups_seen) ? sources.server_backups.backups_seen : []) as string[]).map((id) => Date.parse(String(id).match(/\d{4}-\d{2}-\d{2}/)?.[0] ?? "")),
      ].filter((x) => Number.isFinite(x));
      const newest = dates.length ? Math.max(...dates) : undefined;
      if (!newest) findings.push({ severity: "high", message: "No dated backup found" });
      else {
        const age = Math.floor((Date.now() - newest) / 86_400_000);
        if (age > max_age_days) findings.push({ severity: "medium", message: `Most recent backup is ${age} days old` });
      }
      return { level: "metadata only (no restore test)", newest_backup: newest ? new Date(newest).toISOString().slice(0, 10) : null, findings, sources };
    },
  },
  // ================================================================ HTTP checks of the account's websites
  {
    name: "http_sites_check",
    title: "Are the websites up?",
    description:
      "Opens the home page of each website of the account: HTTP status, redirects, response time, certificate problem. " +
      "Only the account's own domains can be contacted (never internal addresses); redirects leaving the account are reported, not followed.",
    input: { domains: z.array(z.string()).max(30).optional().describe("Default: every domain of the account (30 at most)") },
    probe: (ctx) => ctx.client.uapi("DomainInfo", "list_domains"),
    async run(ctx, { domains }) {
      const allowed = await accountHosts(ctx);
      const list = (domains?.length ? domains : (await collectDomains(ctx)).map((d) => d.domain)).slice(0, 30);
      const budget = new HttpBudget(list.length * (HTTP_LIMITS.maxRedirects + 1));
      const rows = [];
      for (const d of list) {
        try {
          const r = await fetchChecked(`https://${d}/`, allowed, { budget, impl: ctx.http, keepBody: false });
          rows.push({
            domain: d, status: r.status, ok: r.status >= 200 && r.status < 400 && !r.error, final_url: r.final_url,
            redirects: r.redirects.length, time_ms: r.time_ms, certificate: r.tls ? (r.tls.authorized ? "valid" : r.tls.error) : undefined, error: r.error,
          });
        } catch (e) {
          rows.push({ domain: d, ok: false, error: (e as Error).message });
        }
      }
      return { checked_at: new Date().toISOString(), up: rows.filter((r) => r.ok).length, down: rows.filter((r) => !r.ok).length, sites: rows };
    },
  },
  {
    name: "http_url_get",
    title: "Test one address of a website",
    description:
      "Requests one address of a website of the account: status, redirects, response time, size, page title, headers (cookie values hidden), certificate, " +
      "and whether an expected text or status is present. Only the account's own domains are allowed.",
    input: {
      url: z.string().describe("Address on one of the account's domains, e.g. https://example.com/contact"),
      method: z.enum(["GET", "HEAD"]).default("GET"),
      expect_status: z.number().int().min(100).max(599).optional(),
      expect_text: z.string().max(200).optional().describe("Text that must appear in the page"),
    },
    probe: (ctx) => ctx.client.uapi("DomainInfo", "list_domains"),
    async run(ctx, { url, method, expect_status, expect_text }) {
      const r = await fetchChecked(url, await accountHosts(ctx), { method, impl: ctx.http });
      const { body, ...rest } = r;
      return {
        ...rest, title: htmlTitle(body),
        expectations: {
          status: expect_status === undefined ? undefined : { expected: expect_status, ok: r.status === expect_status },
          text: expect_text === undefined ? undefined : { expected: expect_text, found: !!body?.includes(expect_text), searched_bytes: r.bytes, truncated: r.truncated },
        },
      };
    },
  },
  {
    name: "security_headers_get",
    title: "Security headers of a website",
    description:
      "Checks the HTTP security headers of a page: HSTS, Content-Security-Policy, X-Content-Type-Options, protection against framing, Referrer-Policy, Permissions-Policy, " +
      "and headers that reveal software versions. Only the account's own domains.",
    input: { url: z.string().describe("Domain or address of the account, e.g. example.com") },
    probe: (ctx) => ctx.client.uapi("DomainInfo", "list_domains"),
    async run(ctx, { url }) {
      const r = await fetchChecked(url, await accountHosts(ctx), { impl: ctx.http, keepBody: false });
      if (r.error && !r.status) return { url: r.url, error: r.error };
      return { url: r.final_url, status: r.status, ...gradeHeaders(r.headers, r.final_url.startsWith("https:")) };
    },
  },
  {
    name: "ssl_tls_get",
    title: "TLS configuration of a website",
    description:
      "Connects to a website of the account over TLS: protocol and cipher negotiated, certificate chain (subject, issuer, expiry), validity and name match, " +
      "and whether old protocols (TLS 1.0/1.1) are still accepted. Completes ssl_certificates_list.",
    input: { domain: z.string().describe("Domain of the account") },
    probe: (ctx) => ctx.client.uapi("DomainInfo", "list_domains"),
    async run(ctx, { domain }) {
      const u = checkUrl(domain, await accountHosts(ctx));
      const info = await (ctx.tls ?? nodeTls)(u.hostname);
      const issues: string[] = [];
      if (!info.authorized) issues.push(`certificate not trusted: ${info.error}`);
      if (!info.hostname_match) issues.push("certificate does not cover this name");
      if (info.chain[0]?.days_left !== undefined && info.chain[0].days_left! < 15) issues.push(`certificate expires in ${info.chain[0].days_left} day(s)`);
      if (/TLSv1(\.1)?$/.test(info.protocol ?? "")) issues.push(`old protocol negotiated: ${info.protocol}`);
      if (/accepted/.test(info.old_protocols ?? "")) issues.push("TLS 1.0/1.1 still accepted");
      if (info.chain.length < 2) issues.push("intermediate certificate missing from the chain (some clients will fail)");
      return { ...info, issues };
    },
  },
  // ================================================================ diagnostics
  {
    name: "diagnostics_site_get",
    title: "Why is a website not working?",
    description:
      "Cross-checks the HTTP answer, the certificate, DNS (does the domain point to this server?), the folder and its index page, the PHP version and the recent errors of a website, " +
      "Results are split into: observed (facts seen, with their evidence), probable_causes (supported by evidence), hypotheses_to_verify (plausible but not shown), " +
      "and not_checked (what the connector could not see, and why). Never present a hypothesis as a confirmed problem.",
    input: { domain: z.string().describe("Domain of the account") },
    probe: (ctx) => ctx.client.uapi("DomainInfo", "list_domains"),
    async run(ctx, { domain }) {
      const d = await findDomain(ctx, domain);
      const evidence: any = {};
      const causes: { cause: string; confidence: "high" | "medium" | "low"; evidence: string[] }[] = [];
      const notChecked: { what: string; reason: string }[] = [];
      const allowed = await accountHosts(ctx);
      const http = await fetchChecked(`https://${d.domain}/`, allowed, { impl: ctx.http }).catch((e) => ({ error: (e as Error).message } as any));
      evidence.http = { status: http.status, final_url: http.final_url, redirects: http.redirects?.length, time_ms: http.time_ms, certificate: http.tls ? (http.tls.authorized ? "valid" : http.tls.error) : undefined, error: http.error, title: htmlTitle(http.body) };
      // DNS: does the name resolve to the server's address?
      try {
        const serverIp = await accountIp(ctx);
        const ips = await (ctx.resolve ?? defaultResolve)(d.domain);
        evidence.dns = { server_ip: serverIp, resolves_to: ips };
        if (!ips.length) causes.push({ cause: "The domain does not resolve (no DNS address)", confidence: "high", evidence: [`no A/AAAA record found for ${d.domain}`] });
        else if (serverIp && !ips.includes(serverIp)) causes.push({ cause: "The domain points to another server (DNS not updated, or a CDN/proxy in front)", confidence: "medium", evidence: [`${d.domain} → ${ips.join(", ")}`, `this account's server: ${serverIp}`] });
      } catch (e) { evidence.dns = { error: (e as Error).message }; notChecked.push({ what: "DNS", reason: (e as Error).message }); }
      // Folder and index page
      let top: Awaited<ReturnType<typeof listDir>> = [];
      if (d.document_root) {
        top = await listDir(ctx, d.document_root, true).catch((e) => { notChecked.push({ what: "website folder", reason: (e as Error).message }); return []; });
        evidence.folder = { document_root: d.document_root, entries: top.length, index: top.filter((f) => /^index\./i.test(f.name)).map((f) => f.name), htaccess: top.some((f) => f.name === ".htaccess") };
      }
      const errors = await ctx.client.uapi("Stats", "get_site_errors", { domain: d.domain, maxlines: 100 }).then((r) => asList(r.data).map((e: any) => String(e.entry ?? ""))).catch((e) => { notChecked.push({ what: "error log", reason: (e as Error).message }); return [] as string[]; });
      const recent = errors.slice(0, 100);
      evidence.recent_errors = summariseErrors(recent);
      const php = (await phpByVhost(ctx))[d.domain];
      evidence.php = php;

      const s = http.status ?? 0;
      if (http.error && /Redirect loop|More than/.test(http.error)) causes.push({ cause: "Redirect loop (often HTTPS forced twice, or a wrong site address in the CMS settings)", confidence: "high", evidence: [http.error, ...(http.redirects ?? []).slice(0, 4).map((h: any) => `${h.status} ${h.url} → ${h.location}`)] });
      if (http.error && /refused|ECONN|timeout|No answer/i.test(http.error)) causes.push({ cause: "No answer from the server for this domain", confidence: "medium", evidence: [http.error] });
      if (http.tls && !http.tls.authorized) causes.push({ cause: "Certificate problem: browsers show a security warning", confidence: "high", evidence: [String(http.tls.error)] });
      if (s >= 500) {
        const fatal = recent.filter((e) => /PHP (Fatal|Parse) error|Allowed memory size|Maximum execution time/i.test(e));
        if (fatal.length) causes.push({ cause: "PHP error in the site's code", confidence: "high", evidence: [`HTTP ${s}`, ...fatal.slice(0, 3).map((e) => e.slice(0, 220))] });
        const ht = recent.filter((e) => /\.htaccess: |Invalid command|RewriteRule|AH00526/i.test(e));
        if (ht.length) causes.push({ cause: ".htaccess contains an invalid line", confidence: "high", evidence: [`HTTP ${s}`, ...ht.slice(0, 2).map((e) => e.slice(0, 220))] });
        if (!fatal.length && !ht.length) causes.push({ cause: "Server error without a matching log line (application, PHP limits or temporary overload)", confidence: "low", evidence: [`HTTP ${s}`] });
      }
      if (s === 403) {
        if (evidence.folder && !evidence.folder.index.length) causes.push({ cause: "No index page in the folder, and file listing is off", confidence: "high", evidence: [`HTTP 403`, `${d.document_root} has no index.* file`] });
        const denied = recent.filter((e) => /client denied|AH01630|AH01797|ModSecurity/i.test(e));
        if (denied.length) causes.push({ cause: "Access refused by a rule (.htaccess, IP blocker or ModSecurity)", confidence: "medium", evidence: denied.slice(0, 3).map((e) => e.slice(0, 220)) });
      }
      if (s === 404 && evidence.folder && evidence.folder.entries === 0) causes.push({ cause: "The website's folder is empty", confidence: "high", evidence: [`${d.document_root} is empty`] });
      if (php && /php(5|7\d|80)$/.test(php)) causes.push({ cause: `Old PHP version (${php}): code written for a newer version may fail, or the reverse after a change`, confidence: "low", evidence: [`PHP of ${d.domain}: ${php}`] });
      const healthy = s >= 200 && s < 400 && !http.error && (!http.tls || http.tls.authorized);
      // Facts: only what was actually seen
      const observed: { fact: string; evidence?: string }[] = [];
      if (http.error) observed.push({ fact: `Home page request failed: ${http.error}` });
      else observed.push({ fact: `Home page answers HTTP ${s}`, evidence: http.final_url && http.final_url !== `https://${d.domain}/` ? `final address ${http.final_url}` : undefined });
      if (http.tls && !http.tls.authorized) observed.push({ fact: "Certificate not trusted", evidence: String(http.tls.error) });
      if (evidence.dns?.resolves_to) {
        const ips = evidence.dns.resolves_to as string[];
        if (!ips.length) observed.push({ fact: "The domain has no DNS address" });
        else if (evidence.dns.server_ip && !ips.includes(evidence.dns.server_ip)) observed.push({ fact: "The domain resolves to an address other than this server's", evidence: `${ips.join(", ")} ≠ ${evidence.dns.server_ip}` });
      }
      if (evidence.folder && evidence.folder.entries === 0) observed.push({ fact: "The website folder is empty", evidence: d.document_root });
      else if (evidence.folder && !evidence.folder.index.length) observed.push({ fact: "No index.* page in the website folder", evidence: d.document_root });
      const fatalCount = recent.filter((e) => /PHP (Fatal|Parse) error|Uncaught /i.test(e)).length;
      if (fatalCount) observed.push({ fact: `${fatalCount} fatal PHP error line(s) among the last ${recent.length} log entries` });
      if (!healthy) {
        if (!causes.length) causes.push({ cause: "No cause could be identified from the available data", confidence: "low", evidence: [] });
      }
      return {
        domain: d.domain, healthy,
        observed,
        probable_causes: causes.filter((c) => c.confidence !== "low"),
        hypotheses_to_verify: causes.filter((c) => c.confidence === "low"),
        not_checked: notChecked,
        evidence,
        note: "observed = facts; probable_causes = supported by evidence; hypotheses_to_verify = plausible, not shown. Check before acting.",
      };
    },
  },
  {
    name: "diagnostics_performance_get",
    title: "Why is a website slow?",
    description:
      "Measures a website several times (time to first byte, total time, size), checks compression and cache headers, and looks at the account's resource usage and slow-related errors " +
      "(memory, execution time). Results are split into observed (measures and facts), probable_causes, hypotheses_to_verify and not_checked; a correlation is not a proof of cause.",
    input: { domain: z.string().describe("Domain of the account"), samples: z.number().int().min(1).max(5).default(3) },
    probe: (ctx) => ctx.client.uapi("DomainInfo", "list_domains"),
    async run(ctx, { domain, samples }) {
      const allowed = await accountHosts(ctx);
      const url = checkUrl(domain.includes("/") ? domain : `https://${domain}/`, allowed).href;
      const budget = new HttpBudget(samples * (HTTP_LIMITS.maxRedirects + 1));
      const runs: HttpResult[] = [];
      for (let i = 0; i < samples; i++) runs.push(await fetchChecked(url, allowed, { budget, impl: ctx.http, keepBody: false }));
      const ok = runs.filter((r) => r.status && !r.error);
      const med = (xs: number[]) => (xs.length ? [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] : null);
      const h = ok[0]?.headers ?? {};
      const observations: string[] = [];
      const hypotheses: string[] = [];
      const probable: { cause: string; evidence: string[] }[] = [];
      const notChecked: { what: string; reason: string }[] = [];
      if (!ok.length) notChecked.push({ what: "timing", reason: runs[0]?.error ?? "no successful request" });
      const ttfb = med(ok.map((r) => r.ttfb_ms)), total = med(ok.map((r) => r.time_ms));
      if (ttfb !== null && ttfb > 800) { observations.push(`slow time to first byte (median ${ttfb} ms)`); hypotheses.push("the server spends time building the page (PHP, database, no page cache)"); }
      if (!/gzip|br|deflate/i.test(h["content-encoding"] ?? "")) observations.push("page not compressed for this request (the check asks for no compression; confirm with a browser)");
      if (!h["cache-control"] && !h["expires"]) observations.push("no cache header on the page");
      if ((ok[0]?.redirects.length ?? 0) > 1) { observations.push(`${ok[0].redirects.length} redirects before the page`); hypotheses.push("each redirect adds a round trip: link directly to the final address"); }
      let resources: unknown;
      try {
        resources = asList((await ctx.client.uapi("ResourceUsage", "get_usages")).data)
          .filter((u: any) => /cpu|memory|mem|process|entry|io|fault/i.test(`${u.id} ${u.description}`))
          .map((u: any) => ({ id: u.id, description: u.description, usage: u.usage, maximum: u.maximum }));
        for (const u of resources as any[]) if (u.maximum && u.usage / u.maximum > 0.8) { observations.push(`${u.description}: ${u.usage}/${u.maximum}`); hypotheses.push(`the account is close to its ${u.description} limit`); }
      } catch (e) { resources = "not available"; notChecked.push({ what: "account resources (CPU, memory)", reason: (e as Error).message }); }
      const errs = await ctx.client.uapi("Stats", "get_site_errors", { domain: new URL(url).hostname, maxlines: 200 }).then((r) => asList(r.data).map((e: any) => String(e.entry ?? ""))).catch((e) => { notChecked.push({ what: "error log", reason: (e as Error).message }); return [] as string[]; });
      const slowErrs = errs.filter((e) => /Allowed memory size|Maximum execution time|Timeout|timed out|Premature end/i.test(e));
      if (slowErrs.length) {
        observations.push(`${slowErrs.length} memory/time-limit error(s) in the recent log`);
        probable.push({ cause: "Scripts hit PHP limits (memory_limit, max_execution_time): the code or a plugin is too heavy for the current limits", evidence: slowErrs.slice(0, 2).map((e) => e.slice(0, 200)) });
      }
      return {
        url, samples: runs.map((r) => ({ status: r.status, ttfb_ms: r.ttfb_ms, total_ms: r.time_ms, bytes: r.bytes, error: r.error })),
        median: { ttfb_ms: ttfb, total_ms: total },
        headers: { "content-encoding": h["content-encoding"], "cache-control": h["cache-control"], server: h["server"] },
        resources,
        observed: observations,
        probable_causes: probable,
        hypotheses_to_verify: hypotheses,
        not_checked: [...notChecked, { what: "network time to visitors", reason: "measured from the hosting server itself" }],
        note: "observed = measures; probable_causes = supported by log evidence; hypotheses_to_verify = correlations to check. Correlation is not causation.",
      };
    },
  },
  {
    name: "diagnostics_dependencies_get",
    title: "Map of the account",
    description:
      "Links between websites, folders (shared by several domains or not), PHP versions, Node.js applications, Git repositories and databases. " +
      "Which database a site uses is written in its configuration files, which are not read: such links are only guessed from names and marked as uncertain.",
    input: {},
    probe: (ctx) => ctx.client.uapi("DomainInfo", "list_domains"),
    async run(ctx) {
      const domains = await collectDomains(ctx);
      const php = await phpByVhost(ctx);
      const byRoot = new Map<string, string[]>();
      for (const d of domains) if (d.document_root) byRoot.set(d.document_root, [...(byRoot.get(d.document_root) ?? []), d.domain]);
      let apps: any[] = [], repos: any[] = [], dbs: string[] = [];
      try { apps = Object.entries((await ctx.client.uapi("PassengerApps", "list_applications")).data ?? {}).map(([name, a]: any) => ({ name, path: a.path, domain: a.domain })); } catch { /* optional */ }
      try { repos = asList((await ctx.client.uapi("VersionControl", "retrieve")).data).map((r: any) => ({ name: r.name, path: r.repository_root })); } catch { /* optional */ }
      try { dbs = asList((await ctx.client.uapi("Mysql", "list_databases")).data).map((x: any) => x.database ?? x); } catch { /* optional */ }
      const sites = [...byRoot.entries()].map(([root, names]) => {
        const words = root.toLowerCase().split(/[\/._-]/).filter((w) => w.length >= 4 && !["home", "public", "html", "www"].includes(w));
        return {
          folder: root,
          domains: names,
          shared_by_several_domains: names.length > 1,
          php: [...new Set(names.map((n) => php[n]).filter(Boolean))],
          nodejs_applications: apps.filter((a) => names.includes(a.domain) || (a.path && (root.startsWith(a.path) || a.path.startsWith(root)))).map((a) => a.name),
          git_repositories: repos.filter((r) => r.path && (root.startsWith(r.path) || r.path.startsWith(root))).map((r) => r.name),
          databases_guessed: dbs.filter((db) => words.some((w) => db.toLowerCase().includes(w))).map((db) => ({ database: db, certainty: "uncertain (name match only)" })),
        };
      });
      const used = new Set(sites.flatMap((s) => s.databases_guessed.map((g) => g.database)));
      return { sites, databases_without_guess: dbs.filter((d) => !used.has(d)), applications_without_domain: apps.filter((a) => !a.domain).map((a) => a.name) };
    },
  },
  {
    name: "diagnostics_scan",
    title: "Full check of the account",
    description:
      "One call for a full check: security audit, disk usage, recent errors per website, backups, and whether each website answers. " +
      "Results: observed (problems actually seen, by severity, with evidence and a recommended action), hypotheses_to_verify (points to confirm), not_checked (parts that could not run).",
    input: { include_http: z.boolean().default(true).describe("Also open each website's home page") },
    probe: (ctx) => ctx.client.uapi("DomainInfo", "list_domains"),
    async run(ctx, { include_http }) {
      return runScan(ctx, include_http);
    },
  },
  // ================================================================ monitoring (on demand)
  {
    name: "monitoring_status_get",
    title: "Health summary",
    description: "Short health summary of the hosting (counts by severity and the most important findings), with the time of the measure. Uses diagnostics_scan.",
    input: {},
    probe: (ctx) => ctx.client.uapi("DomainInfo", "list_domains"),
    async run(ctx) {
      const s = await runScan(ctx, true);
      const status = s.summary.high ? "problem" : s.summary.medium ? "warning" : "ok";
      return { measured_at: s.checked_at, status, summary: s.summary, top: s.observed.slice(0, 5), to_verify: s.hypotheses_to_verify, not_checked: s.not_checked };
    },
  },
  {
    name: "monitoring_disk_get",
    title: "Disk usage against a threshold",
    description: "Disk usage of the account compared with a warning threshold, and what takes the most space.",
    input: { warn_percent: z.number().int().min(10).max(99).default(80) },
    probe: (ctx) => ctx.client.uapi("Quota", "get_quota_info"),
    async run(ctx, { warn_percent }) {
      const disk: any = await runTool(ctx, "account_disk_get", {});
      const pct = disk?.used_percent;
      return {
        measured_at: new Date().toISOString(),
        used_mb: disk?.used_mb, limit_mb: disk?.limit_mb, used_percent: pct, threshold_percent: warn_percent,
        state: typeof pct !== "number" ? "unknown (no limit)" : pct >= 95 ? "critical" : pct >= warn_percent ? "warning" : "ok",
        details: disk,
      };
    },
  },
  {
    name: "monitoring_errors_get",
    title: "Recent errors summary",
    description:
      "Summary of the recent web server errors of each website: count by type (PHP fatal, warnings, missing files, refused access, ModSecurity, limits…), " +
      "most frequent messages, and the trend over the last 24 hours compared with the 24 hours before.",
    input: {
      domains: z.array(z.string()).max(15).optional().describe("Default: every domain (15 at most)"),
      max_lines: z.number().int().min(20).max(500).default(200),
    },
    probe: (ctx) => ctx.client.uapi("Stats", "get_site_errors", { domain: ctx.mainDomain, maxlines: 1 }),
    async run(ctx, { domains, max_lines }) {
      return errorsSummary(ctx, domains, max_lines);
    },
  },
  // ================================================================ deployment check: snapshots
  {
    name: "website_snapshot_take",
    title: "Snapshot of the websites (before a change)",
    description:
      "Records the current state of websites — HTTP status, final address, page title, size and fingerprint of the page, error count, PHP version — " +
      "so that website_snapshot_compare can detect a regression after a deployment. Snapshots are kept on the MCP server (50 at most), not in cPanel.",
    input: {
      domains: z.array(z.string()).max(15).optional().describe("Default: every domain (15 at most)"),
      label: z.string().max(60).optional().describe("e.g. 'before update'"),
    },
    probe: (ctx) => ctx.client.uapi("DomainInfo", "list_domains"),
    async run(ctx, { domains, label }) {
      const snap = await takeSnapshot(ctx, domains, label);
      return { id: snap.id, label: snap.label, taken_at: snap.taken_at, sites: snap.sites.length, next: `After the change, call website_snapshot_compare with before = "${snap.id}".` };
    },
  },
  {
    name: "website_snapshot_compare",
    title: "Compare with a snapshot (after a change)",
    description:
      "Compares the websites now (or a second snapshot) with an earlier snapshot and lists regressions: site down or in error, status changed, redirect changed, " +
      "title changed, size changed a lot, more errors in the log, PHP version changed.",
    input: {
      before: z.string().describe("Snapshot identifier from website_snapshot_take"),
      after: z.string().optional().describe("Second snapshot (default: a new one is taken now)"),
    },
    probe: (ctx) => ctx.client.uapi("DomainInfo", "list_domains"),
    async run(ctx, { before, after }) {
      const all = loadSnapshots(ctx);
      const a = all.find((s) => s.id === before);
      if (!a) throw new CpanelError(`Unknown snapshot "${before}". Known: ${all.slice(-10).map((s) => s.id).join(", ") || "none"}`, "api");
      const b = after ? all.find((s) => s.id === after) : await takeSnapshot(ctx, a.sites.map((s: any) => s.domain), "compare");
      if (!b) throw new CpanelError(`Unknown snapshot "${after}".`, "api");
      return compareSnapshots(a, b);
    },
  },
  // ================================================================ access logs analysis
  {
    name: "logs_access_analyze",
    title: "Analyse the access log of a website",
    description:
      "Analyses the latest lines of a website's access log: HTTP status codes, most requested pages, errors (4xx/5xx), robots and browsers, traffic per hour, " +
      "suspicious requests (password attacks on wp-login/xmlrpc, probes for .env/.git, SQL injection attempts). " +
      "Visitors' IP addresses are anonymised (last part removed) and query strings are dropped by default: they are personal data.",
    input: {
      domain: z.string().optional().describe("Website (default: main domain)"),
      max_lines: z.number().int().min(100).max(20000).default(5000),
      keep_query: z.boolean().default(false).describe("Keep the part after '?' in addresses (may contain personal data)"),
    },
    probe: (ctx) => ctx.client.uapi("Fileman", "list_files", { dir: `${ctx.home ?? ""}/access-logs` }),
    async run(ctx, { domain, max_lines, keep_query }) {
      const d = domain ?? ctx.mainDomain;
      const path = resolvePath(ctx, `access-logs/${d}`);
      const text = await readText(ctx, path, ACCESS_LOG_MAX_BYTES);
      const lines = text.split("\n").filter(Boolean).slice(-max_lines);
      return { domain: d, ...analyseAccessLog(lines, keep_query) };
    },
  },
  // ================================================================ reads moved from v2 to v1
  {
    name: "email_folders_list",
    title: "Folders of a mailbox",
    description: "Folders of a mailbox (Inbox, Sent, Drafts, Trash, Spam, your own folders) with their number of messages and unread messages. Read-only.",
    input: {
      address: z.string().email().describe("Mailbox (its password must be in the settings file)"),
      counts: z.boolean().default(true).describe("Also count messages (slower on many folders)"),
    },
    probe: async (ctx) => {
      if (!ctx.mail?.addresses.length) throw new CpanelError(`No mailbox password configured (settings file: ${ctx.settings?.path ?? "none"}).`, "unavailable");
    },
    run: (ctx, args) => ctx.mail!.listFolders(args),
  },
  {
    name: "files_trash_list",
    title: "File Manager trash",
    description: "Files and folders in the File Manager trash (~/.trash): name, size, deletion date and original path when cPanel recorded it.",
    input: {},
    probe: (ctx) => ctx.client.uapi("Fileman", "list_files", { dir: ctx.home ?? "public_html" }),
    async run(ctx) {
      const home = (ctx.home ?? `/home/${ctx.cfg.username}`).replace(/\/$/, "");
      let items: Entry[];
      try {
        items = await listDir(ctx, `${home}/.trash`, true);
      } catch {
        return { total: 0, items: [], note: "The trash is empty or does not exist." };
      }
      const origin = new Map<string, string>();
      try {
        for (const l of (await readText(ctx, `${home}/.trash/.trash_restore`)).split("\n")) {
          const i = l.indexOf("=");
          if (i > 0) origin.set(l.slice(0, i), l.slice(i + 1));
        }
      } catch { /* no restore index */ }
      const rows = items.filter((f) => f.name !== ".trash_restore").map((f) => ({
        name: f.name, type: f.type, size: f.size, deleted: f.modified, original_path: origin.get(f.name),
      }));
      return { total: rows.length, items: rows };
    },
  },
  {
    name: "git_deployments_list",
    title: "Git deployments",
    description: "Deployment history of the cPanel Git repositories: date queued, started, finished or failed, commit deployed and its message.",
    input: { repository: z.string().optional().describe("Repository name or path (default: all)") },
    probe: (ctx) => ctx.client.uapi("VersionControlDeployment", "retrieve"),
    async run(ctx, { repository }) {
      let list = asList((await ctx.client.uapi("VersionControlDeployment", "retrieve")).data);
      if (repository) list = list.filter((d: any) => String(d.repository_root ?? "").endsWith(`/${repository}`) || d.repository_root === repository);
      const t = (x: any) => (x ? new Date(Number(x) * 1000).toISOString() : undefined);
      return list.slice(-50).reverse().map((d: any) => ({
        deploy_id: d.deploy_id, repository: d.repository_root,
        queued: t(d.timestamps?.queued), started: t(d.timestamps?.active), succeeded: t(d.timestamps?.succeeded), failed: t(d.timestamps?.failed), canceled: t(d.timestamps?.canceled),
        commit: d.sha, author: d.author, message: d.message, log: d.log_path,
      }));
    },
  },
  {
    name: "cron_jobs_list",
    title: "Scheduled tasks (cron)",
    description:
      "Scheduled tasks of the account: schedule (minute hour day month weekday), the schedule in plain words, and the command. " +
      "Passwords, tokens and keys found in commands are masked.",
    input: {},
    probe: (ctx) => ctx.client.api2("Cron", "listcron"),
    async run(ctx) {
      const jobs = asList(await ctx.client.api2("Cron", "listcron")).filter((j: any) => j.command !== undefined);
      return jobs.map((j: any) => {
        const { text, masked } = maskSecrets(String(j.command ?? ""));
        const schedule = [j.minute, j.hour, j.day, j.month, j.weekday].join(" ");
        return { line: j.linekey ?? j.count, schedule, in_words: cronInWords(j.minute, j.hour, j.day, j.month, j.weekday), command: text, secrets_masked: masked || undefined };
      });
    },
  },
  {
    name: "cron_email_get",
    title: "Address receiving cron output",
    description: "Email address that receives the output of the scheduled tasks (empty = nobody).",
    input: {},
    probe: (ctx) => ctx.client.api2("Cron", "get_email"),
    async run(ctx) {
      const d = asList(await ctx.client.api2("Cron", "get_email"))[0] ?? {};
      return { email: d.email || null };
    },
  },
  {
    name: "ssh_keys_list",
    title: "SSH public keys",
    description: "Public SSH keys of the account: name, type, fingerprint (SHA256), authorised or not. Private keys are never requested.",
    input: {},
    probe: (ctx) => ctx.client.api2("SSH", "listkeys", { pub: 1 }),
    async run(ctx) {
      const keys = asList(await ctx.client.api2("SSH", "listkeys", { pub: 1 })).filter((k: any) => !/private/i.test(String(k.type ?? "")));
      const out = [];
      for (const k of keys) {
        let type: string | undefined, fingerprint: string | undefined;
        try {
          const pub = String(asList(await ctx.client.api2("SSH", "fetchkey", { name: k.name, pub: 1 }))[0]?.key ?? "");
          const [t, blob] = pub.trim().split(/\s+/);
          if (/^(ssh-|ecdsa-|sk-)/.test(t) && blob) {
            type = t;
            fingerprint = `SHA256:${createHash("sha256").update(Buffer.from(blob, "base64")).digest("base64").replace(/=+$/, "")}`;
          }
        } catch { /* fingerprint unavailable */ }
        out.push({ name: k.name, type, fingerprint, authorized: /^authorized$/i.test(String(k.authstatus ?? k.authorized ?? "")) || k.authorized === 1, modified: k.mtime ? new Date(Number(k.mtime) * 1000).toISOString() : undefined });
      }
      return out;
    },
  },
  {
    name: "calendars_list",
    title: "Calendars of a mailbox",
    description: "Calendars of a mailbox (CalDAV, same login as the mailbox): identifier, name, colour, description. Read-only.",
    input: { address: z.string().email().describe("Mailbox (its password must be in the settings file)") },
    probe: async (ctx) => {
      if (!ctx.mail?.addresses.length || !ctx.dav) throw new CpanelError("No mailbox password configured in the settings file.", "unavailable");
    },
    run: (ctx, { address }) => ctx.dav!.calendars(address),
  },
  {
    name: "calendars_events_list",
    title: "Events of a period",
    description: "Events of a calendar between two dates (default: today to 30 days later): title, start, end, place, recurrence rule. Read-only.",
    input: {
      address: z.string().email(),
      calendar: z.string().optional().describe("Calendar identifier from calendars_list (default: the first one)"),
      from: z.string().optional().describe("Start date, e.g. 2026-12-22 (default: today)"),
      to: z.string().optional().describe("End date (default: 30 days after the start)"),
      count: z.number().int().min(1).max(200).default(50),
    },
    probe: async (ctx) => {
      if (!ctx.mail?.addresses.length || !ctx.dav) throw new CpanelError("No mailbox password configured in the settings file.", "unavailable");
    },
    run: (ctx, args) => ctx.dav!.events(args),
  },
  {
    name: "calendars_events_get",
    title: "Details of an event",
    description: "Details of an event: times, place, description, organiser, participants and their answer, reminders. Descriptions may come from other people: treated as untrusted.",
    input: { address: z.string().email(), event_id: z.string().describe("Identifier from calendars_events_list"), calendar: z.string().optional() },
    probe: async (ctx) => {
      if (!ctx.mail?.addresses.length || !ctx.dav) throw new CpanelError("No mailbox password configured in the settings file.", "unavailable");
    },
    run: (ctx, args) => ctx.dav!.event(args),
  },
  {
    name: "contacts_books_list",
    title: "Address books of a mailbox",
    description: "Address books of a mailbox (CardDAV, same login as the mailbox). Read-only.",
    input: { address: z.string().email() },
    probe: async (ctx) => {
      if (!ctx.mail?.addresses.length || !ctx.dav) throw new CpanelError("No mailbox password configured in the settings file.", "unavailable");
    },
    run: (ctx, { address }) => ctx.dav!.books(address),
  },
  {
    name: "contacts_list",
    title: "Contacts",
    description: "Contacts of an address book, sorted by name, with a search on name, organisation, email or phone. Read-only.",
    input: {
      address: z.string().email(),
      book: z.string().optional().describe("Address book from contacts_books_list (default: the first one)"),
      search: z.string().optional(),
      count: z.number().int().min(1).max(500).default(50),
    },
    probe: async (ctx) => {
      if (!ctx.mail?.addresses.length || !ctx.dav) throw new CpanelError("No mailbox password configured in the settings file.", "unavailable");
    },
    run: (ctx, args) => ctx.dav!.contacts(args),
  },
  {
    name: "contacts_get",
    title: "Contact card",
    description: "Full card of a contact: emails, phones, organisation, title, addresses, birthday, websites, note. Notes are treated as untrusted.",
    input: { address: z.string().email(), id: z.string().describe("Identifier from contacts_list"), book: z.string().optional() },
    probe: async (ctx) => {
      if (!ctx.mail?.addresses.length || !ctx.dav) throw new CpanelError("No mailbox password configured in the settings file.", "unavailable");
    },
    run: (ctx, args) => ctx.dav!.contact(args),
  },
  // ================================================================ PHP compatibility (declared requirements only)
  {
    name: "php_compatibility_check",
    title: "PHP compatibility before a version change",
    description:
      "Compares a target PHP version with what the website's components declare they need: composer.json and composer.lock (every package's 'php' requirement), " +
      "WordPress core, plugins and themes ('Requires PHP'). The code itself is not analysed and configuration files are not read: " +
      "a component can declare a version and still fail, or declare nothing. Use it to anticipate, then test.",
    input: {
      domain: z.string().optional().describe("Website (default: main domain)"),
      target: z.string().regex(/^\d+\.\d+$/).optional().describe("Target PHP version, e.g. '8.4' (default: the site's current version)"),
    },
    probe: (ctx) => ctx.client.uapi("Fileman", "list_files", { dir: ctx.home ?? "public_html" }),
    async run(ctx, { domain, target }) {
      const d = await findDomain(ctx, domain);
      const root = d.document_root ?? resolvePath(ctx, "public_html");
      const current = (await phpByVhost(ctx))[d.domain]?.match(/(\d)(\d+)$/)?.slice(1).join(".");
      const tgt = target ?? current;
      if (!tgt) throw new CpanelError("Give 'target' (the site's current PHP version is unknown).", "api");
      const tv = phpVersion(tgt);
      const components: { component: string; source: string; declared?: string; status: "compatible" | "incompatible" | "not declared" | "unparsed"; reason?: string }[] = [];
      const judge = (component: string, source: string, declared: string | undefined, minimumOnly = false) => {
        if (!declared) return components.push({ component, source, status: "not declared" });
        const ok = minimumOnly ? cmpVersion(tv, phpVersion(declared)) >= 0 : constraintAllows(declared, tv);
        components.push({ component, source, declared, status: ok === undefined ? "unparsed" : ok ? "compatible" : "incompatible", reason: ok === false ? (minimumOnly ? `needs PHP ${declared} or newer` : `allows ${declared}`) : undefined });
      };
      const notChecked: { what: string; reason: string }[] = [];
      const top = new Set((await listDir(ctx, root, false)).map((f) => f.name));
      if (top.has("composer.json")) {
        try { judge("project (composer.json)", "composer.json", JSON.parse(await readText(ctx, `${root}/composer.json`)).require?.php); } catch (e) { notChecked.push({ what: "composer.json", reason: (e as Error).message }); }
      }
      if (top.has("composer.lock")) {
        try {
          const lock = JSON.parse(await readText(ctx, `${root}/composer.lock`, PARTIAL_READ_MAX));
          for (const p of [...(lock.packages ?? []), ...(lock["packages-dev"] ?? [])].slice(0, 500)) judge(`${p.name} ${p.version ?? ""}`.trim(), "composer.lock", p.require?.php);
        } catch (e) { notChecked.push({ what: "composer.lock", reason: (e as Error).message }); }
      }
      if (top.has("wp-includes")) {
        const v = await readText(ctx, `${root}/wp-includes/version.php`).catch(() => "");
        judge(`WordPress ${v.match(/\$wp_version\s*=\s*'([^']+)'/)?.[1] ?? ""}`.trim(), "wp-includes/version.php", v.match(/\$required_php_version\s*=\s*'([^']+)'/)?.[1], true);
        for (const kind of ["plugins", "themes"] as const) {
          try {
            const r: any = await wpComponents(ctx, root, kind);
            for (const c of r[kind]) judge(`${kind === "plugins" ? "plugin" : "theme"} ${c.plugin_name ?? c.theme_name ?? c.folder ?? c.file} ${c.version ?? ""}`.trim(), `wp-content/${kind}`, c.requires_php, true);
          } catch (e) { notChecked.push({ what: `WordPress ${kind}`, reason: (e as Error).message }); }
        }
      }
      if (!components.length) notChecked.push({ what: "components", reason: "no composer.json, composer.lock or WordPress found at the root of the site" });
      const count = (s: string) => components.filter((c) => c.status === s).length;
      return {
        domain: d.domain, current_php: current, target_php: tgt,
        verdict: count("incompatible") ? "incompatible components declared" : components.length ? "no declared incompatibility" : "nothing to compare",
        summary: { compatible: count("compatible"), incompatible: count("incompatible"), not_declared: count("not declared"), unparsed: count("unparsed") },
        incompatible: components.filter((c) => c.status === "incompatible"),
        components: components.filter((c) => c.status !== "incompatible").slice(0, 200),
        not_checked: notChecked,
        limits: "Based on declared requirements only (target treated as its latest patch release). 'No declared incompatibility' is not a guarantee: test on a copy or with website_snapshot_take / website_checks_run before and after the change.",
      };
    },
  },
  // ================================================================ custom checks after an intervention
  {
    name: "website_checks_run",
    title: "Run custom checks on the websites",
    description:
      "Runs a list of checks on addresses of the account — expected status, expected redirect, text that must or must not appear, maximum response time — " +
      "and reports the errors that appeared in the logs since a given time. A list can be saved under a name and run again later (kept on the MCP server, not in cPanel). " +
      "Only the account's own domains can be contacted.",
    input: {
      checks: z.array(z.object({
        url: z.string(),
        expect_status: z.number().int().min(100).max(599).optional(),
        expect_redirect_to: z.string().optional().describe("Final address expected after redirects"),
        expect_text: z.string().max(200).optional(),
        absent_text: z.string().max(200).optional().describe("Text that must NOT appear (e.g. 'Fatal error')"),
        max_time_ms: z.number().int().min(100).max(30000).optional(),
      })).max(30).optional(),
      suite: z.string().max(40).optional().describe("Run a saved list instead of 'checks'"),
      save_as: z.string().max(40).optional().describe("Save 'checks' under this name"),
      errors_since: z.string().optional().describe("Also report log errors since: 20m, 2h, a date…"),
    },
    probe: (ctx) => ctx.client.uapi("DomainInfo", "list_domains"),
    async run(ctx, { checks, suite, save_as, errors_since }) {
      const suites = loadSuites(ctx);
      const list = suite ? suites[suite] : checks;
      if (!list?.length) throw new CpanelError(suite ? `Unknown suite "${suite}". Saved: ${Object.keys(suites).join(", ") || "none"}` : "Give 'checks' or 'suite'.", "api");
      const allowed = await accountHosts(ctx);
      for (const c of list as any[]) checkUrl(c.url, allowed); // refuse before any request
      if (save_as && checks) saveSuites(ctx, { ...suites, [save_as]: checks });
      const budget = new HttpBudget(list.length * (HTTP_LIMITS.maxRedirects + 1));
      const results = [];
      for (const c of list) {
        const r = await fetchChecked(c.url, allowed, { budget, impl: ctx.http });
        const fails: string[] = [];
        if (r.error) fails.push(r.error);
        if (c.expect_status !== undefined && r.status !== c.expect_status) fails.push(`status ${r.status}, expected ${c.expect_status}`);
        else if (c.expect_status === undefined && !(r.status >= 200 && r.status < 400)) fails.push(`status ${r.status}`);
        if (c.expect_redirect_to && normUrl(r.final_url) !== normUrl(c.expect_redirect_to)) fails.push(`ends at ${r.final_url}, expected ${c.expect_redirect_to}`);
        if (c.expect_text && !r.body?.includes(c.expect_text)) fails.push(`text "${c.expect_text}" not found`);
        if (c.absent_text && r.body?.includes(c.absent_text)) fails.push(`text "${c.absent_text}" found`);
        if (c.max_time_ms && r.time_ms > c.max_time_ms) fails.push(`took ${r.time_ms} ms (max ${c.max_time_ms})`);
        results.push({ url: c.url, passed: !fails.length, status: r.status, final_url: r.final_url, time_ms: r.time_ms, failures: fails });
      }
      let new_errors: unknown;
      if (errors_since) {
        const after = parseSince(errors_since);
        const domains: string[] = [...new Set<string>(list.map((c: any) => new URL(checkUrl(c.url, allowed).href).hostname.replace(/^www\./, "")))];
        new_errors = [];
        for (const dn of domains) {
          try {
            const e = asList((await ctx.client.uapi("Stats", "get_site_errors", { domain: dn, maxlines: 300 })).data).filter((x: any) => Number(x.date ?? 0) >= after).map((x: any) => String(x.entry ?? ""));
            (new_errors as any[]).push({ domain: dn, count: e.length, ...(e.length ? { frequent: summariseErrors(e).frequent } : {}) });
          } catch (err) { (new_errors as any[]).push({ domain: dn, not_checked: (err as Error).message }); }
        }
      }
      const failed = results.filter((r) => !r.passed).length + (Array.isArray(new_errors) ? (new_errors as any[]).filter((x) => x.count).length : 0);
      return { run_at: new Date().toISOString(), suite: suite ?? save_as, verdict: failed ? "failures" : "all checks passed", passed: results.filter((r) => r.passed).length, failed: results.filter((r) => !r.passed).length, results, new_errors };
    },
  },
  {
    name: "website_checks_list",
    title: "Saved check lists",
    description: "Check lists saved with website_checks_run (save_as): name, number of checks and addresses.",
    input: {},
    probe: (ctx) => ctx.client.uapi("DomainInfo", "list_domains"),
    async run(ctx) {
      return Object.entries(loadSuites(ctx)).map(([name, checks]) => ({ name, checks: checks.length, urls: checks.map((c: any) => c.url) }));
    },
  },
  // ================================================================ backup contents
  {
    name: "backups_contents_check",
    title: "Are important files in the backups?",
    description:
      "Checks, for important files or folders, which server backups contain them, the newest backup date and size, and flags files missing from every backup " +
      "or empty in the backup while present now. The backup system lists contents; archives are not opened, so this is not a full integrity or restore test.",
    input: {
      paths: z.array(z.string()).max(20).optional().describe("Files or folders, relative to the home directory (default: the index page of each website)"),
      max_age_days: z.number().int().min(1).max(90).default(7),
    },
    probe: (ctx) => ctx.client.uapi("Restore", "directory_listing", { path: "/" }),
    async run(ctx, { paths, max_age_days }) {
      const home = (ctx.home ?? `/home/${ctx.cfg.username}`).replace(/\/$/, "");
      let targets: string[] | undefined = paths?.map((p: string) => resolvePath(ctx, p));
      if (!targets?.length) {
        targets = [];
        const roots = [...new Set((await collectDomains(ctx)).map((d) => d.document_root).filter(Boolean) as string[])];
        for (const r of roots.slice(0, 10)) {
          const idx = (await listDir(ctx, r, false).catch(() => [])).find((f) => /^index\.(php|html?)$/i.test(f.name));
          if (idx) targets.push(idx.path);
        }
      }
      const rows = [];
      for (const abs of targets) {
        const rel = abs.slice(home.length) || "/";
        const row: any = { path: abs, findings: [] as { severity: string; message: string }[] };
        try {
          const list = asList((await ctx.client.uapi("Restore", "query_file_info", { path: rel, exists: 1 })).data);
          const dated = list.map((b: any) => ({ backup: b.backupID ?? b.backup_id, date: Number(b.mtime ?? 0) || Date.parse(String(b.backupID ?? "").match(/\d{4}-\d{2}-\d{2}/)?.[0] ?? "") / 1000, size: b.size !== undefined ? Number(b.size) : undefined }))
            .sort((a, b) => (b.date || 0) - (a.date || 0));
          row.in_backups = dated.length;
          row.newest = dated[0] ? { backup: dated[0].backup, date: dated[0].date ? new Date(dated[0].date * 1000).toISOString().slice(0, 10) : undefined, size: dated[0].size } : undefined;
          let current: number | undefined;
          try { current = Number((await ctx.client.uapi("Fileman", "get_file_information", { path: abs })).data?.size); } catch { /* gone */ }
          row.current_size = current;
          if (!dated.length) row.findings.push({ severity: "high", message: "not found in any backup" });
          else {
            if (dated[0].size === 0 && current) row.findings.push({ severity: "medium", message: "empty in the newest backup while it is not empty now" });
            const age = dated[0].date ? Math.floor(Date.now() / 1000 - dated[0].date) / 86400 : undefined;
            if (age !== undefined && age > max_age_days) row.findings.push({ severity: "medium", message: `newest backup containing it is ${Math.floor(age)} days old` });
          }
        } catch (e) {
          row.not_checked = (e as Error).message;
        }
        rows.push(row);
      }
      return {
        level: "contents listed by the hosting backup system (archives not opened, no restore test)",
        checked: rows.length,
        problems: rows.reduce((n, r) => n + r.findings.length, 0),
        files: rows,
      };
    },
  },
  {
    name: "api_search",
    title: "Search the cPanel API documentation",
    description:
      "Searches the official cPanel API (UAPI) documentation and returns the matching functions with a direct link to each page. " +
      "Accepts English or French words (e.g. 'redirection', 'sous-domaine', 'certificat').",
    input: {
      query: z.string().min(2).describe("What you are looking for, e.g. 'add redirect' or 'créer un sous-domaine'"),
      limit: z.number().int().min(1).max(30).default(8),
    },
    probe: async () => undefined, // does not depend on the account
    async run(ctx, { query, limit }) {
      ctx.apiDocs ??= new ApiDocs();
      const all = await ctx.apiDocs.load();
      const results = apiSearch(all, query, limit);
      return {
        query, indexed_functions: all.length, results,
        note: results.length ? undefined : "No match: try other words, in English, or a module name (Email, Mysql, DNS, SSL…).",
      };
    },
  },
];

// ================================================================ helpers for search, diagnostics, HTTP, logs

const SEARCH_MAX_READS = 150;
const PARTIAL_READ_MAX = 2 * 1024 * 1024;
const WALK_MAX_ENTRIES = 5000;
const WALK_MAX_DIRS = 400;
const WALK_MAX_MS = 25_000;
const ACCESS_LOG_MAX_BYTES = 8 * 1024 * 1024;
const SKIP_DIRS = new Set(["node_modules", ".git", ".svn", "cache", ".cache"]);

function globToRegExp(glob: string): RegExp {
  const esc = glob.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".");
  return new RegExp(`^${esc}$`, "i");
}
const looksText = (name: string) =>
  !/\.(png|jpe?g|gif|webp|ico|bmp|tiff?|pdf|zip|gz|tgz|bz2|xz|7z|rar|tar|mp[34]|mov|avi|mkv|wav|ogg|woff2?|ttf|eot|otf|exe|bin|so|dll|phar|sqlite|db|psd)$/i.test(name);

interface Entry { name: string; path: string; type: string; size: number; mode?: string; modified?: string }

async function listDir(ctx: Context, abs: string, showHidden: boolean): Promise<Entry[]> {
  const r = await ctx.client.uapi("Fileman", "list_files", { dir: abs, show_hidden: showHidden ? 1 : 0, include_mime: 0, check_for_leaf_directories: 0 });
  return asList(r.data)
    .map((f: any) => ({
      name: String(f.file), path: f.fullpath ?? `${abs}/${f.file}`, type: f.type === "dir" ? "dir" : "file", size: Number(f.size ?? 0),
      mode: f.nicemode ?? f.mode, modified: f.mtime ? new Date(f.mtime * 1000).toISOString() : undefined,
    }))
    .filter((f) => !isDenied(f.path, ctx.cfg.fileDenyPatterns));
}

async function walkFiles(ctx: Context, root: string, o: { maxDepth: number; showHidden: boolean; includeDirs?: boolean }) {
  const started = Date.now();
  const files: Entry[] = [], dirs: Entry[] = [];
  let truncated = false, reason = "", denied = 0, dirsSeen = 0;
  const queue: [string, number][] = [[root, 0]];
  while (queue.length) {
    const [dir, depth] = queue.shift()!;
    if (++dirsSeen > WALK_MAX_DIRS) { truncated = true; reason = `${WALK_MAX_DIRS} folders`; break; }
    if (Date.now() - started > WALK_MAX_MS) { truncated = true; reason = "time limit"; break; }
    let all: any[];
    try {
      all = asList((await ctx.client.uapi("Fileman", "list_files", { dir, show_hidden: o.showHidden ? 1 : 0, include_mime: 0, check_for_leaf_directories: 0 })).data);
    } catch { continue; }
    for (const f of all) {
      const path = f.fullpath ?? `${dir}/${f.file}`;
      if (isDenied(path, ctx.cfg.fileDenyPatterns)) { denied++; continue; }
      const e: Entry = { name: String(f.file), path, type: f.type === "dir" ? "dir" : "file", size: Number(f.size ?? 0), mode: f.nicemode ?? f.mode, modified: f.mtime ? new Date(f.mtime * 1000).toISOString() : undefined };
      if (e.type === "dir") {
        if (o.includeDirs) dirs.push(e);
        if (depth < o.maxDepth && !SKIP_DIRS.has(e.name)) queue.push([path, depth + 1]);
      } else files.push(e);
      if (files.length + dirs.length >= WALK_MAX_ENTRIES) { truncated = true; reason = `${WALK_MAX_ENTRIES} entries`; queue.length = 0; break; }
    }
  }
  return { root, files, dirs, truncated, reason, denied, skipped_folders: [...SKIP_DIRS] };
}

/** Reads a text file (deny list and size limit apply). */
async function readText(ctx: Context, abs: string, max = ctx.cfg.maxFileBytes): Promise<string> {
  const hit = isDenied(abs, ctx.cfg.fileDenyPatterns);
  if (hit) throw new CpanelError(`Access to this path is blocked by the deny list (matches "${hit}").`, "api");
  try {
    const info = (await ctx.client.uapi("Fileman", "get_file_information", { path: abs })).data;
    if (info?.size && info.size > max) throw new CpanelError(`File too large (${info.size} bytes, limit ${max}).`, "api");
  } catch (e) { if (e instanceof CpanelError && e.message.startsWith("File too large")) throw e; }
  const i = abs.lastIndexOf("/");
  const r = await ctx.client.uapi("Fileman", "get_file_content", { dir: abs.slice(0, i) || "/", file: abs.slice(i + 1) });
  const content: string = r.data?.content ?? "";
  return content.length > max ? content.slice(0, max) : content;
}

async function findDomain(ctx: Context, domain?: string) {
  const all = await collectDomains(ctx);
  const want = (domain ?? ctx.mainDomain ?? "").toLowerCase().replace(/^www\./, "");
  const d = all.find((x) => x.domain.toLowerCase() === want) ?? (!domain ? all.find((x) => x.type === "main") : undefined);
  if (!d) throw new CpanelError(`${domain} is not a domain of this account.`, "api");
  return d;
}

async function accountHosts(ctx: Context) {
  return hostsFrom((await collectDomains(ctx)).map((d) => d.domain));
}

async function accountIp(ctx: Context): Promise<string | undefined> {
  try {
    const dd = (await ctx.client.uapi("DomainInfo", "domains_data")).data ?? {};
    return dd.main_domain?.ip ?? asList(dd.addon_domains)[0]?.ip;
  } catch { return undefined; }
}

async function defaultResolve(host: string): Promise<string[]> {
  const out: string[] = [];
  try { out.push(...(await dnsPromises.resolve4(host))); } catch { /* none */ }
  try { out.push(...(await dnsPromises.resolve6(host))); } catch { /* none */ }
  return out;
}

async function phpByVhost(ctx: Context): Promise<Record<string, string>> {
  try {
    return Object.fromEntries(asList((await ctx.client.uapi("LangPHP", "php_get_vhost_versions")).data).map((v: any) => [v.vhost, v.version]));
  } catch { return {}; }
}

async function runTool(ctx: Context, name: string, args: any) {
  const t = TOOLS.find((x) => x.name === name);
  if (!t) throw new Error(`unknown tool ${name}`);
  return t.run(ctx, args);
}

// ---------------------------------------------------------------- WordPress

async function findWordPress(ctx: Context) {
  const domains = await collectDomains(ctx);
  const roots = new Map<string, string>();
  for (const d of domains) if (d.document_root && !roots.has(d.document_root)) roots.set(d.document_root, d.domain);
  const found: { path: string; domain?: string }[] = [];
  let calls = 0;
  for (const [root, domain] of roots) {
    if (calls > 60) break;
    const top = await listDir(ctx, root, false).catch(() => []); calls++;
    if (top.some((f) => f.name === "wp-includes")) { found.push({ path: root, domain }); continue; }
    for (const sub of top.filter((f) => f.type === "dir" && !SKIP_DIRS.has(f.name)).slice(0, 20)) {
      if (calls > 60) break;
      const inner = await listDir(ctx, sub.path, false).catch(() => []); calls++;
      if (inner.some((f) => f.name === "wp-includes")) found.push({ path: sub.path, domain });
    }
  }
  return found;
}

function wpHeader(text: string, keys: string[]) {
  const head = text.slice(0, 8192);
  const out: Record<string, string> = {};
  for (const k of keys) {
    const m = head.match(new RegExp(`^[ \\t/*#@]*${k}:\\s*(.+)$`, "mi"));
    if (m) out[k.toLowerCase().replace(/ /g, "_")] = m[1].trim().slice(0, 120);
  }
  return out;
}

async function wpComponents(ctx: Context, path: string, kind: "plugins" | "themes") {
  const base = `${resolvePath(ctx, path)}/wp-content/${kind}`;
  const entries = await listDir(ctx, base, false);
  const items: any[] = [];
  let reads = 0;
  const keys = kind === "plugins" ? ["Plugin Name", "Version", "Requires PHP", "Requires at least", "Author"] : ["Theme Name", "Version", "Template", "Requires PHP", "Author"];
  for (const e of entries.slice(0, 80)) {
    if (reads > 150) { items.push({ folder: e.name, note: "not read (limit)" }); continue; }
    if (kind === "plugins" && e.type === "file" && e.name.endsWith(".php")) {
      reads++;
      const h = wpHeader(await readText(ctx, e.path).catch(() => ""), keys);
      if (h.plugin_name) items.push({ file: e.name, ...h });
      continue;
    }
    if (e.type !== "dir") continue;
    let h: Record<string, string> = {};
    if (kind === "themes") {
      reads++;
      h = wpHeader(await readText(ctx, `${e.path}/style.css`).catch(() => ""), keys);
    } else {
      const candidates = [`${e.path}/${e.name}.php`];
      const inner = await listDir(ctx, e.path, false).catch(() => []);
      for (const f of inner) if (f.type === "file" && f.name.endsWith(".php") && !candidates.includes(f.path)) candidates.push(f.path);
      for (const c of candidates.slice(0, 4)) {
        if (!inner.some((f) => f.path === c)) continue;
        reads++;
        h = wpHeader(await readText(ctx, c).catch(() => ""), keys);
        if (h.plugin_name) break;
      }
    }
    items.push({ folder: e.name, ...h });
  }
  let mu: string[] | undefined;
  if (kind === "plugins") mu = (await listDir(ctx, `${resolvePath(ctx, path)}/wp-content/mu-plugins`, false).catch(() => [])).map((f) => f.name);
  return { path: base, total: items.length, [kind]: items, must_use_plugins: mu, note: kind === "plugins" ? "Active or not is stored in the database (not read)." : undefined };
}

// ---------------------------------------------------------------- errors

const ERROR_TYPES: [string, RegExp][] = [
  ["php_fatal", /PHP (Fatal|Parse) error|Uncaught /i],
  ["php_limits", /Allowed memory size|Maximum execution time/i],
  ["php_warning", /PHP Warning/i],
  ["php_notice", /PHP (Notice|Deprecated)/i],
  ["htaccess", /\.htaccess: |Invalid command|AH00526/i],
  ["modsecurity", /ModSecurity/i],
  ["access_denied", /client denied|AH01630|AH01797|Permission denied/i],
  ["missing_file", /File does not exist|AH00128|script .* not found/i],
  ["timeout", /Timeout|timed out|Premature end/i],
];
const errorType = (e: string) => ERROR_TYPES.find(([, re]) => re.test(e))?.[0] ?? "other";
const normaliseError = (e: string) =>
  e.replace(/^\[[^\]]*\]\s*/g, "").replace(/\[(client|pid|tid) [^\]]*\]\s*/gi, "").replace(/\b\d+\b/g, "#").replace(/\s+/g, " ").trim().slice(0, 160);

function summariseErrors(entries: string[]) {
  const by: Record<string, number> = {};
  const msgs = new Map<string, number>();
  for (const e of entries) {
    by[errorType(e)] = (by[errorType(e)] ?? 0) + 1;
    const n = normaliseError(e);
    msgs.set(n, (msgs.get(n) ?? 0) + 1);
  }
  return { total: entries.length, by_type: by, frequent: [...msgs.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([message, count]) => ({ count, message })) };
}

async function errorsSummary(ctx: Context, domains: string[] | undefined, maxLines: number) {
  const list = (domains?.length ? domains : (await collectDomains(ctx)).filter((d) => d.type !== "parked").map((d) => d.domain)).slice(0, 15);
  const now = Date.now() / 1000;
  const rows = [];
  for (const d of list) {
    try {
      const e = asList((await ctx.client.uapi("Stats", "get_site_errors", { domain: d, maxlines: maxLines })).data).map((x: any) => ({ t: Number(x.date ?? 0), entry: String(x.entry ?? "") }));
      const last24 = e.filter((x) => x.t > now - 86400).length, prev24 = e.filter((x) => x.t <= now - 86400 && x.t > now - 172800).length;
      rows.push({
        domain: d, ...summariseErrors(e.map((x) => x.entry)),
        last_24h: last24, previous_24h: prev24, trend: last24 > prev24 * 1.5 && last24 >= 5 ? "rising" : last24 < prev24 / 1.5 ? "falling" : "stable",
        newest: e.length ? new Date(Math.max(...e.map((x) => x.t)) * 1000).toISOString() : undefined,
      });
    } catch (err) { rows.push({ domain: d, error: (err as Error).message }); }
  }
  return { measured_at: new Date().toISOString(), lines_per_domain: maxLines, domains: rows };
}

// ---------------------------------------------------------------- security headers

function gradeHeaders(h: Record<string, string>, https: boolean) {
  const checks: { header: string; ok: boolean; value?: string; advice?: string }[] = [];
  const add = (header: string, ok: boolean, advice: string) => checks.push({ header, ok, value: h[header], advice: ok ? undefined : advice });
  const hsts = h["strict-transport-security"];
  add("strict-transport-security", !https ? false : !!hsts && /max-age=(\d+)/.test(hsts) && Number(hsts.match(/max-age=(\d+)/)![1]) >= 15552000,
    https ? "Add Strict-Transport-Security: max-age=31536000 (only once the whole site works in HTTPS)" : "The page is not served over HTTPS");
  add("content-security-policy", !!h["content-security-policy"], "Add a Content-Security-Policy (start in Report-Only mode to avoid breaking the site)");
  add("x-content-type-options", (h["x-content-type-options"] ?? "").toLowerCase() === "nosniff", "Add X-Content-Type-Options: nosniff");
  add("x-frame-options", !!h["x-frame-options"] || /frame-ancestors/i.test(h["content-security-policy"] ?? ""), "Add X-Frame-Options: SAMEORIGIN or CSP frame-ancestors (protection against clickjacking)");
  add("referrer-policy", !!h["referrer-policy"], "Add Referrer-Policy: strict-origin-when-cross-origin");
  add("permissions-policy", !!h["permissions-policy"], "Add a Permissions-Policy limiting camera, microphone, geolocation…");
  const leaks = ["server", "x-powered-by", "x-generator", "x-aspnet-version"].filter((k) => h[k] && /\d/.test(h[k])).map((k) => ({ header: k, value: h[k], advice: "Hide the version number" }));
  const score = checks.filter((c) => c.ok).length;
  return { score: `${score}/${checks.length}`, grade: score >= 6 ? "A" : score >= 5 ? "B" : score >= 3 ? "C" : score >= 2 ? "D" : "F", checks, version_leaks: leaks };
}

// ---------------------------------------------------------------- full scan

const ADVICE: Record<string, string> = {
  ssl: "Renew or reinstall the certificate (Let's Encrypt).",
  autossl: "Read the AutoSSL problem: usually a domain that does not point to the server.",
  mysql_remote: "Remove '%' from Remote MySQL; allow only your own IP addresses.",
  modsecurity: "Turn ModSecurity back on unless a known rule breaks the site.",
  php: "Move the website to a supported PHP version (test first).",
  ftp: "Turn off anonymous FTP.",
  email_auth: "Fix SPF/DKIM in Email Deliverability.",
  directory_listing: "Turn off directory indexing or add an index page.",
  last_login: "If this address is not yours, change the cPanel password and revoke API tokens.",
  disk: "Delete old backups, logs or mail, or raise the quota.",
  errors: "Read the errors with errorlog_webserver_read and fix the code or plugin concerned.",
  backups: "Check the hosting backups, or create a backup.",
  http: "Run diagnostics_site_get on this domain.",
};

async function runScan(ctx: Context, includeHttp: boolean) {
  type F = { severity: "high" | "medium" | "low" | "info"; area: string; message: string; evidence?: string; recommendation?: string };
  const findings: F[] = [];
  const notChecked: { part: string; reason: string }[] = [];
  const part = async (name: string, fn: () => Promise<void>) => {
    try { await fn(); } catch (e) { notChecked.push({ part: name, reason: (e as Error).message }); }
  };
  await part("security", async () => {
    const a: any = await runTool(ctx, "audit_security_get", {});
    for (const f of a.findings) findings.push({ ...f, recommendation: ADVICE[f.area] });
    for (const s of a.not_checked) notChecked.push({ part: `security/${s.area}`, reason: s.reason });
  });
  await part("disk", async () => {
    const d: any = await runTool(ctx, "account_disk_get", {});
    const p = d?.used_percent;
    if (typeof p === "number" && p >= 80) findings.push({ severity: p >= 95 ? "high" : "medium", area: "disk", message: `Disk ${p}% used`, evidence: `${d.used_mb} MB of ${d.limit_mb} MB`, recommendation: ADVICE.disk });
  });
  await part("errors", async () => {
    const s = await errorsSummary(ctx, undefined, 200);
    for (const r of s.domains as any[]) {
      if (r.error) continue;
      const fatal = (r.by_type?.php_fatal ?? 0) + (r.by_type?.htaccess ?? 0);
      if (fatal) findings.push({ severity: "high", area: "errors", message: `${r.domain}: ${fatal} fatal PHP/.htaccess error(s) in the recent log`, evidence: r.frequent?.[0]?.message, recommendation: ADVICE.errors });
      else if (r.trend === "rising") findings.push({ severity: "medium", area: "errors", message: `${r.domain}: errors rising (${r.last_24h} in 24 h, ${r.previous_24h} the day before)`, evidence: r.frequent?.[0]?.message, recommendation: ADVICE.errors });
    }
  });
  await part("backups", async () => {
    const b: any = await runTool(ctx, "backups_integrity_get", { max_age_days: 7 });
    for (const f of b.findings) findings.push({ severity: f.severity, area: "backups", message: f.message, recommendation: ADVICE.backups });
  });
  if (includeHttp) {
    await part("http", async () => {
      const h: any = await runTool(ctx, "http_sites_check", {});
      for (const s of h.sites) {
        if (s.ok) continue;
        const sev = !s.status || s.status >= 500 || (s.certificate && s.certificate !== "valid") ? "high" : "medium";
        findings.push({ severity: sev, area: "http", message: `${s.domain}: ${s.error ?? `HTTP ${s.status}`}`, evidence: s.final_url, recommendation: ADVICE.http });
      }
    });
  }
  const order = { high: 0, medium: 1, low: 2, info: 3 };
  findings.sort((a, b) => order[a.severity] - order[b.severity]);
  const observed = findings.filter((f) => f.severity !== "info");
  return {
    checked_at: new Date().toISOString(),
    summary: { high: observed.filter((f) => f.severity === "high").length, medium: observed.filter((f) => f.severity === "medium").length, low: observed.filter((f) => f.severity === "low").length },
    observed,
    hypotheses_to_verify: findings.filter((f) => f.severity === "info").map((f) => ({ ...f, to_verify: true })),
    not_checked: notChecked,
    note: "observed = problems actually seen by a tool (with evidence); hypotheses_to_verify = points the user must confirm; not_checked = parts that could not run. For causes, run diagnostics_site_get on a domain.",
  };
}

// ---------------------------------------------------------------- snapshots

const memorySnapshots: any[] = [];
function snapshotsFile(ctx: Context) {
  return ctx.settings ? join(dirname(ctx.settings.statePath), "snapshots.json") : undefined;
}
function loadSnapshots(ctx: Context): any[] {
  const f = snapshotsFile(ctx);
  if (!f) return memorySnapshots;
  try { return existsSync(f) ? JSON.parse(readFileSync(f, "utf8")) : []; } catch { return []; }
}
function saveSnapshots(ctx: Context, list: any[]) {
  const f = snapshotsFile(ctx);
  const kept = list.slice(-50);
  if (!f) { memorySnapshots.splice(0, memorySnapshots.length, ...kept); return; }
  mkdirSync(dirname(f), { recursive: true, mode: 0o700 });
  writeFileSync(f, JSON.stringify(kept), { mode: 0o600 });
}

async function takeSnapshot(ctx: Context, domains: string[] | undefined, label?: string) {
  const allowed = await accountHosts(ctx);
  const list = (domains?.length ? domains : (await collectDomains(ctx)).filter((d) => d.type !== "parked").map((d) => d.domain)).slice(0, 15);
  const php = await phpByVhost(ctx);
  const budget = new HttpBudget(list.length * (HTTP_LIMITS.maxRedirects + 1));
  const sites = [];
  for (const d of list) {
    const r = await fetchChecked(`https://${d}/`, allowed, { budget, impl: ctx.http }).catch((e) => ({ error: (e as Error).message } as any));
    const errs = await ctx.client.uapi("Stats", "get_site_errors", { domain: d, maxlines: 200 }).then((x) => asList(x.data).map((e: any) => Number(e.date ?? 0))).catch(() => [] as number[]);
    sites.push({ domain: d, status: r.status ?? 0, final_url: r.final_url, title: htmlTitle(r.body), bytes: r.bytes ?? 0, hash: bodyHash(r.body), error: r.error, php: php[d], error_times: errs.filter(Boolean).slice(0, 200) });
  }
  const now = new Date();
  const snap = { id: `snap-${now.toISOString().replace(/[-:]/g, "").slice(0, 15)}-${Math.random().toString(36).slice(2, 6)}`, label, taken_at: now.toISOString(), sites };
  saveSnapshots(ctx, [...loadSnapshots(ctx), snap]);
  return snap;
}

function compareSnapshots(a: any, b: any) {
  const since = Date.parse(a.taken_at) / 1000;
  const changes = [];
  for (const sa of a.sites) {
    const sb = b.sites.find((x: any) => x.domain === sa.domain);
    if (!sb) continue;
    const diffs: { severity: string; change: string }[] = [];
    const okA = sa.status >= 200 && sa.status < 400 && !sa.error, okB = sb.status >= 200 && sb.status < 400 && !sb.error;
    if (okA && !okB) diffs.push({ severity: "high", change: `site now failing: ${sb.error ?? `HTTP ${sb.status}`}` });
    else if (!okA && okB) diffs.push({ severity: "info", change: `site fixed: now HTTP ${sb.status}` });
    else if (sa.status !== sb.status) diffs.push({ severity: "medium", change: `status ${sa.status} → ${sb.status}` });
    if (sa.final_url !== sb.final_url) diffs.push({ severity: "medium", change: `final address ${sa.final_url} → ${sb.final_url}` });
    if (sa.title !== sb.title) diffs.push({ severity: "low", change: `title "${sa.title ?? ""}" → "${sb.title ?? ""}"` });
    if (sa.bytes && sb.bytes && Math.abs(sb.bytes - sa.bytes) / sa.bytes > 0.5) diffs.push({ severity: "medium", change: `page size ${sa.bytes} → ${sb.bytes} bytes` });
    else if (sa.hash !== sb.hash) diffs.push({ severity: "info", change: "page content changed" });
    const newErrors = (sb.error_times ?? []).filter((t: number) => t > since).length;
    if (newErrors) diffs.push({ severity: newErrors >= 10 ? "high" : "medium", change: `${newErrors} new error line(s) in the log since the snapshot` });
    if (sa.php !== sb.php) diffs.push({ severity: "medium", change: `PHP ${sa.php} → ${sb.php}` });
    changes.push({ domain: sa.domain, regressions: diffs.filter((d) => d.severity !== "info").length, changes: diffs });
  }
  const regress = changes.filter((c) => c.regressions);
  return { before: { id: a.id, label: a.label, taken_at: a.taken_at }, after: { id: b.id, label: b.label, taken_at: b.taken_at }, verdict: regress.length ? "regressions found" : "no regression detected", sites: changes };
}

// ---------------------------------------------------------------- access log

const anonymiseIp = (ip: string) =>
  ip.includes(":") ? ip.split(":").slice(0, 3).join(":") + "::" : ip.replace(/\.\d+$/, ".0");
const BOT = /bot|crawl|spider|slurp|curl|wget|python|go-http|java\/|scanner|ahrefs|semrush|mj12|petal|bytespider|gptbot|claude|facebookexternalhit|headless/i;
const PROBES = /\/\.env|\/\.git|phpmyadmin|\/wp-config|\/\.aws|server-status|phpunit|\/\.ssh|\/config\.(json|yml)|\/backup|\.sql(\.gz)?$/i;
const SQLI = /union(\s|%20|\+)+select|'(\s|%20|\+)*or(\s|%20|\+)*'?1'?=|sleep\(|benchmark\(|information_schema|%27(%20|\+)or/i;
const TRAVERSAL = /\.\.\/|%2e%2e|\/etc\/passwd/i;

function analyseAccessLog(lines: string[], keepQuery: boolean) {
  const re = /^(\S+) \S+ \S+ \[([^\]]+)\] "(\S+) (\S+)[^"]*" (\d{3}) (\S+)(?: "([^"]*)" "([^"]*)")?/;
  const count = (m: Map<string, number>, k: string) => m.set(k, (m.get(k) ?? 0) + 1);
  const top = (m: Map<string, number>, n: number) => [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, n).map(([key, count]) => ({ key, count }));
  const status = new Map<string, number>(), pages = new Map<string, number>(), errors = new Map<string, number>(), agents = new Map<string, number>(),
    hours = new Map<string, number>(), ips = new Map<string, number>(), loginByIp = new Map<string, number>();
  const suspicious = { wp_login_posts: 0, xmlrpc_posts: 0, probes: 0, sql_injection: 0, path_traversal: 0 };
  let bots = 0, browsers = 0, bytes = 0, unparsed = 0, first: string | undefined, last: string | undefined;
  for (const l of lines) {
    const m = l.match(re);
    if (!m) { unparsed++; continue; }
    const [, ip, time, method, rawPath, code, size, , ua = ""] = m;
    first ??= time; last = time;
    const path = keepQuery ? rawPath : rawPath.split("?")[0];
    const anon = anonymiseIp(ip);
    count(status, code); count(pages, path); count(ips, anon);
    if (code >= "400") count(errors, `${code} ${path}`);
    if (BOT.test(ua)) { bots++; count(agents, `bot: ${ua.slice(0, 80)}`); } else { browsers++; count(agents, ua.slice(0, 80) || "(none)"); }
    const hm = time.match(/^(\d+)\/(\w+)\/(\d+):(\d+)/);
    if (hm) count(hours, `${hm[3]}-${hm[2]}-${hm[1]} ${hm[4]}h`);
    bytes += Number(size) || 0;
    if (method === "POST" && /wp-login\.php/.test(rawPath)) { suspicious.wp_login_posts++; count(loginByIp, anon); }
    if (method === "POST" && /xmlrpc\.php/.test(rawPath)) suspicious.xmlrpc_posts++;
    if (PROBES.test(rawPath)) suspicious.probes++;
    if (SQLI.test(decodeURIComponentSafe(rawPath))) suspicious.sql_injection++;
    if (TRAVERSAL.test(rawPath)) suspicious.path_traversal++;
  }
  const classes: Record<string, number> = {};
  for (const [c, n] of status) classes[`${c[0]}xx`] = (classes[`${c[0]}xx`] ?? 0) + n;
  return {
    lines_analysed: lines.length - unparsed, unparsed_lines: unparsed, period: { from: first, to: last }, bytes_sent: bytes,
    status_classes: classes, status_codes: Object.fromEntries([...status.entries()].sort()),
    top_pages: top(pages, 15), top_errors: top(errors, 10),
    visitors: { robots: bots, browsers, top_agents: top(agents, 10) },
    per_hour: Object.fromEntries([...hours.entries()].slice(-48)),
    top_addresses_anonymised: top(ips, 10),
    suspicious: { ...suspicious, wp_login_attackers_anonymised: top(loginByIp, 5) },
    privacy: `IP addresses anonymised (last part removed)${keepQuery ? "" : ", query strings dropped"}; raw lines are never returned.`,
  };
}
function decodeURIComponentSafe(s: string) { try { return decodeURIComponent(s); } catch { return s; } }

// ---------------------------------------------------------------- cron helpers

/** Masks passwords, tokens and keys that often appear in cron commands. */
export function maskSecrets(cmd: string): { text: string; masked: boolean } {
  let t = cmd;
  t = t.replace(/(\s-p)(?!\s)(\S+)/g, "$1***"); // mysql -pSECRET
  t = t.replace(/(--?(?:password|passwd|pass|pwd|token|api-?key|secret)[= ])(\S+)/gi, "$1***");
  t = t.replace(/\b((?:password|passwd|pass|pwd|token|access_token|api_?key|apikey|secret|key|auth|signature|sig)=)([^&\s'"]+)/gi, "$1***");
  t = t.replace(/(:\/\/[^\/\s:@]+:)([^@\s\/]+)@/g, "$1***@"); // https://user:pass@host
  t = t.replace(/((?:-u|--user)\s+[^\s:]+:)(\S+)/g, "$1***"); // curl -u user:pass
  t = t.replace(/(authorization:\s*(?:bearer|basic|token)?\s*)([^'"\s]+)/gi, "$1***");
  t = t.replace(/\b[A-Za-z0-9_\-]{32,}\b/g, (m) => (/^[a-z_\-]+$/i.test(m) && !/\d/.test(m) ? m : "***")); // long tokens
  return { text: t, masked: t !== cmd };
}

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
/** Plain-words schedule for common cron expressions; the raw expression otherwise. */
export function cronInWords(min: string, hour: string, dom: string, mon: string, dow: string): string {
  const all = (x: string) => x === "*";
  const at = /^\d+$/.test(min) && /^\d+$/.test(hour) ? `at ${hour.padStart(2, "0")}:${min.padStart(2, "0")}` : undefined;
  if ([min, hour, dom, mon, dow].every(all)) return "every minute";
  const step = min.match(/^\*\/(\d+)$/);
  if (step && [hour, dom, mon, dow].every(all)) return `every ${step[1]} minutes`;
  if (/^\d+$/.test(min) && all(hour) && [dom, mon, dow].every(all)) return `every hour at minute ${min}`;
  const hstep = hour.match(/^\*\/(\d+)$/);
  if (/^\d+$/.test(min) && hstep && [dom, mon, dow].every(all)) return `every ${hstep[1]} hours at minute ${min}`;
  if (at && [dom, mon, dow].every(all)) return `every day ${at}`;
  if (at && all(dom) && all(mon) && /^\d$/.test(dow)) return `every ${DAYS[Number(dow)]} ${at}`;
  if (at && /^\d+$/.test(dom) && all(mon) && all(dow)) return `on day ${dom} of every month ${at}`;
  return `cron: ${[min, hour, dom, mon, dow].join(" ")}`;
}

// ---------------------------------------------------------------- PHP version constraints (Composer syntax, simplified)

type Ver = [number, number, number];
/** "8.3" → [8, 3, 99]: a target minor version is treated as its latest patch release. */
export function phpVersion(v: string): Ver {
  const m = v.trim().replace(/^v/i, "").match(/^(\d+)(?:\.(\d+))?(?:\.(\d+))?/);
  if (!m) return [0, 0, 0];
  return [Number(m[1]), m[2] !== undefined ? Number(m[2]) : 0, m[3] !== undefined ? Number(m[3]) : m[2] !== undefined ? 99 : 0];
}
const lower = (v: string): Ver => {
  const m = v.trim().replace(/^v/i, "").match(/^(\d+)(?:\.(\d+|\*|x))?(?:\.(\d+|\*|x))?/i)!;
  const n = (x?: string) => (x === undefined || /[*x]/i.test(x) ? 0 : Number(x));
  return [Number(m[1]), n(m[2]), n(m[3])];
};
export function cmpVersion(a: Ver, b: Ver) {
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] - b[i];
  return 0;
}
/** True / false if the Composer-style constraint allows version t; undefined if it cannot be read. */
export function constraintAllows(constraint: string, t: Ver): boolean | undefined {
  const alts = constraint.split(/\s*\|\|?\s*/).filter(Boolean);
  if (!alts.length) return undefined;
  let anyParsed = false;
  for (const alt of alts) {
    const range = alt.match(/^\s*([\d.]+)\s+-\s+([\d.]+)\s*$/);
    const parts = range ? [`>=${range[1]}`, `<=${range[2]}`] : alt.split(/[\s,]+/).filter(Boolean);
    let ok = true, parsed = true;
    for (const p of parts) {
      const m = p.match(/^(>=|<=|>|<|==|=|!=|\^|~)?\s*v?(\d+(?:\.(?:\d+|\*|x))?(?:\.(?:\d+|\*|x))?)(?:@\w+)?$/i);
      if (p === "*") continue;
      if (!m) { parsed = false; break; }
      const op = m[1] ?? "";
      const raw = m[2];
      const lo = lower(raw);
      const segs = raw.split(".").length;
      const c = (x: Ver) => cmpVersion(t, x);
      if (op === ">=") ok &&= c(lo) >= 0;
      else if (op === ">") ok &&= c(lo) > 0;
      else if (op === "<=") ok &&= segs < 3 ? cmpVersion([t[0], t[1], 0], lo) <= 0 : c(lo) <= 0;
      else if (op === "<") ok &&= cmpVersion([t[0], t[1], segs < 3 ? 0 : t[2]], lo) < 0;
      else if (op === "!=") ok &&= c(lo) !== 0;
      else if (op === "^") ok &&= c(lo) >= 0 && (lo[0] > 0 ? t[0] === lo[0] : t[1] === lo[1]);
      else if (op === "~") ok &&= c(lo) >= 0 && (segs >= 3 ? t[0] === lo[0] && t[1] === lo[1] : t[0] === lo[0]);
      else {
        // bare version or wildcard: same major (and minor if given)
        ok &&= t[0] === lo[0] && (segs < 2 || /[*x]/i.test(raw.split(".")[1] ?? "") || t[1] === lo[1]);
      }
    }
    if (!parsed) continue;
    anyParsed = true;
    if (ok) return true;
  }
  return anyParsed ? false : undefined;
}

// ---------------------------------------------------------------- saved check lists

const memorySuites: Record<string, any[]> = {};
function suitesFile(ctx: Context) {
  return ctx.settings ? join(dirname(ctx.settings.statePath), "checks.json") : undefined;
}
function loadSuites(ctx: Context): Record<string, any[]> {
  const f = suitesFile(ctx);
  if (!f) return memorySuites;
  try { return existsSync(f) ? JSON.parse(readFileSync(f, "utf8")) : {}; } catch { return {}; }
}
function saveSuites(ctx: Context, s: Record<string, any[]>) {
  const f = suitesFile(ctx);
  const kept = Object.fromEntries(Object.entries(s).slice(-30));
  if (!f) { Object.assign(memorySuites, kept); return; }
  mkdirSync(dirname(f), { recursive: true, mode: 0o700 });
  writeFileSync(f, JSON.stringify(kept, null, 1), { mode: 0o600 });
}
const normUrl = (u?: string) => (u ?? "").replace(/\/+$/, "").replace(/^http:\/\//, "https://").toLowerCase();
