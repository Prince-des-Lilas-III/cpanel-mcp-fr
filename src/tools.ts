// Read-only tool catalogue. Each tool declares a "probe" used at startup to check
// that the underlying cPanel feature is available on this account.
import { z, ZodRawShape } from "zod";
import { createHash } from "node:crypto";
import { CpanelClient, CpanelError } from "./cpanel.js";
import { Config, isDenied } from "./config.js";
import type { MailService } from "./mail.js";
import type { Settings } from "./settings.js";
import { ApiDocs, search as apiSearch } from "./apisearch.js";

export interface Context {
  client: CpanelClient;
  cfg: Config;
  /** Filled by detection: main domain and home directory of the account */
  mainDomain?: string;
  home?: string;
  settings?: Settings;
  mail?: MailService;
  apiDocs?: ApiDocs;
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

async function readErrorLog(ctx: Context, log: "error" | "suexec", { domain, max_lines, search }: { domain?: string; max_lines: number; search?: string }) {
  const d = domain ?? ctx.mainDomain;
  // Ask for more lines when filtering, so the filter still returns up to max_lines entries
  const want = search ? Math.min(500, max_lines * 5) : max_lines;
  const r = asList((await ctx.client.uapi("Stats", "get_site_errors", { domain: d, log, maxlines: want })).data);
  let entries = r.map((e: any) => ({ date: e.date ? new Date(e.date * 1000).toISOString() : undefined, entry: e.entry }));
  if (search) entries = entries.filter((e) => String(e.entry ?? "").toLowerCase().includes(search.toLowerCase()));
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
      "Reads a text file of the account (size-limited). Sensitive files (.env, secrets, keys, wp-config.php…) are always refused.",
    input: { path: z.string().describe("File path, e.g. 'public_html/.htaccess'") },
    probe: (ctx) => ctx.client.uapi("Fileman", "list_files", { dir: ctx.home ?? "public_html" }),
    async run(ctx, { path }) {
      const abs = resolvePath(ctx, path);
      const i = abs.lastIndexOf("/");
      const dir = abs.slice(0, i) || "/", file = abs.slice(i + 1);
      try {
        const info = (await ctx.client.uapi("Fileman", "get_file_information", { path: abs })).data;
        if (info?.size && info.size > ctx.cfg.maxFileBytes) {
          throw new CpanelError(`File too large (${info.size} bytes, limit ${ctx.cfg.maxFileBytes}).`, "api");
        }
      } catch (e) { if (e instanceof CpanelError && e.message.startsWith("File too large")) throw e; }
      const r = await ctx.client.uapi("Fileman", "get_file_content", { dir, file });
      let content: string = r.data?.content ?? "";
      const truncated = Buffer.byteLength(content) > ctx.cfg.maxFileBytes;
      if (truncated) content = content.slice(0, ctx.cfg.maxFileBytes);
      return { path: abs, truncated, sha256: truncated ? undefined : createHash("sha256").update(content).digest("hex"), content };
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
