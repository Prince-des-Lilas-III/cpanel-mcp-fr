// Outbound HTTP checks, restricted to the account's own websites.
//
// Safeguards (in remote mode the server runs inside the hosting network, so a manipulated
// AI must not be able to use it to reach internal addresses — "SSRF"):
//   - only http/https, only ports 80 and 443, no user:password in the URL;
//   - only host names that are domains of the cPanel account (or their www. variant);
//   - every IP address is checked at connection time (custom DNS lookup), so a DNS answer
//     that changes between the check and the connection ("DNS rebinding") is refused too;
//     private, loopback, link-local, carrier-grade NAT, multicast and reserved ranges are refused;
//   - redirects are followed by hand (5 at most) and each hop is checked again;
//   - 10 s timeout, 512 KB read at most, a limited number of requests per tool call;
//   - cookies sent by the site are masked in results; no cookie or credential is ever sent.
import { request as httpRequest, IncomingHttpHeaders } from "node:http";
import { request as httpsRequest } from "node:https";
import { lookup as dnsLookup } from "node:dns";
import { connect as tlsConnect, PeerCertificate, DetailedPeerCertificate } from "node:tls";
import { isIP } from "node:net";
import { createHash } from "node:crypto";

export const HTTP_LIMITS = { timeoutMs: 10_000, maxBytes: 512 * 1024, maxRedirects: 5, maxRequestsPerCall: 40 };
const USER_AGENT = "cpanel-mcp-fr (self-check of the account's own websites)";

// ---------------------------------------------------------------- address checks

function v4(ip: string): number[] | null {
  const m = ip.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (!m) return null;
  const n = m.slice(1).map(Number);
  return n.every((x) => x <= 255) ? n : null;
}

/** True for addresses that must never be contacted (internal, loopback, link-local, reserved…). */
export function isPrivateIp(ip: string): boolean {
  let a = ip.toLowerCase().replace(/^\[|\]$/g, "");
  const mapped = a.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) a = mapped[1];
  const n = v4(a);
  if (n) {
    const [x, y] = n;
    return (
      x === 0 || x === 10 || x === 127 || x >= 224 ||
      (x === 100 && y >= 64 && y <= 127) || // carrier-grade NAT
      (x === 169 && y === 254) || // link-local (cloud metadata)
      (x === 172 && y >= 16 && y <= 31) ||
      (x === 192 && y === 168) ||
      (x === 192 && y === 0 && n[2] === 0) ||
      (x === 192 && y === 0 && n[2] === 2) || (x === 198 && y === 51 && n[2] === 100) || (x === 203 && y === 0 && n[2] === 113) || // documentation
      (x === 198 && (y === 18 || y === 19)) // benchmarking
    );
  }
  if (isIP(a) === 6) {
    return (
      a === "::" || a === "::1" ||
      /^f[cd]/.test(a) || // unique local
      /^fe[89ab]/.test(a) || // link-local
      /^ff/.test(a) || // multicast
      /^2001:db8/.test(a) || // documentation
      /^64:ff9b:/.test(a) // NAT64 (could map to internal IPv4)
    );
  }
  return true; // not an IP: refuse
}

/** DNS lookup that refuses private addresses; used by every connection. */
function safeLookup(hostname: string, options: any, cb: any) {
  dnsLookup(hostname, { ...options, all: true }, (err, addresses: any) => {
    if (err) return cb(err);
    const list = (Array.isArray(addresses) ? addresses : [{ address: addresses, family: options?.family ?? 4 }]) as { address: string; family: number }[];
    const bad = list.find((x) => isPrivateIp(x.address));
    if (bad || !list.length) {
      const e: any = new Error(`Refused: ${hostname} resolves to a non-public address (${bad?.address ?? "none"}).`);
      e.code = "EPRIVATEADDR";
      return cb(e);
    }
    if (options?.all) return cb(null, list);
    cb(null, list[0].address, list[0].family);
  });
}

export class HttpRefused extends Error {}

/** Checks a URL against the account's domains; returns the parsed URL. */
export function checkUrl(raw: string, allowedHosts: Set<string>): URL {
  let u: URL;
  try {
    u = new URL(raw.includes("://") ? raw : `https://${raw}`);
  } catch {
    throw new HttpRefused(`Not a valid address: ${raw}`);
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") throw new HttpRefused("Only http:// and https:// are allowed.");
  if (u.username || u.password) throw new HttpRefused("Addresses with a user name or password are refused.");
  if (u.port && !["80", "443"].includes(u.port)) throw new HttpRefused("Only ports 80 and 443 are allowed.");
  const host = u.hostname.toLowerCase().replace(/\.$/, "");
  if (isIP(host.replace(/^\[|\]$/g, ""))) throw new HttpRefused("IP addresses are refused: use one of the account's domain names.");
  if (!allowedHosts.has(host)) throw new HttpRefused(`${host} is not a domain of this cPanel account.`);
  return u;
}

/** Account domains plus their www. variant. */
export function hostsFrom(domains: string[]): Set<string> {
  const s = new Set<string>();
  for (const d of domains) {
    const h = d.toLowerCase().replace(/^\*\./, "");
    s.add(h);
    if (!h.startsWith("www.")) s.add(`www.${h}`);
  }
  return s;
}

// ---------------------------------------------------------------- requests

export interface HttpHop {
  url: string;
  status: number;
  location?: string;
}
export interface HttpResult {
  url: string;
  final_url: string;
  status: number;
  redirects: HttpHop[];
  headers: Record<string, string>;
  time_ms: number;
  ttfb_ms: number;
  bytes: number;
  truncated: boolean;
  body?: string;
  tls?: { authorized: boolean; error?: string; protocol?: string };
  error?: string;
}

/** One request, no redirect following. Injectable for tests. */
export type RawFetch = (u: URL, method: string) => Promise<{
  status: number; headers: IncomingHttpHeaders; body: Buffer; truncated: boolean; ttfb_ms: number;
  tls?: { authorized: boolean; error?: string; protocol?: string };
}>;

export const nodeFetch: RawFetch = (u, method) =>
  new Promise((resolve, reject) => {
    const started = Date.now();
    const req = (u.protocol === "https:" ? httpsRequest : httpRequest)(
      {
        protocol: u.protocol, hostname: u.hostname, port: u.port || undefined, path: `${u.pathname}${u.search}`, method,
        headers: { "User-Agent": USER_AGENT, Accept: "*/*", "Accept-Encoding": "identity" },
        lookup: safeLookup as any, timeout: HTTP_LIMITS.timeoutMs,
        rejectUnauthorized: false, // certificate problems are reported, not fatal
        agent: false,
      },
      (res) => {
        const ttfb_ms = Date.now() - started;
        const sock: any = res.socket;
        const tls = u.protocol === "https:" ? { authorized: !!sock?.authorized, error: sock?.authorizationError ? String(sock.authorizationError) : undefined, protocol: sock?.getProtocol?.() } : undefined;
        const chunks: Buffer[] = [];
        let size = 0, truncated = false;
        res.on("data", (c: Buffer) => {
          if (size >= HTTP_LIMITS.maxBytes) { truncated = true; res.destroy(); return; }
          chunks.push(c); size += c.length;
        });
        const done = () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks).subarray(0, HTTP_LIMITS.maxBytes), truncated, ttfb_ms, tls });
        res.on("end", done);
        res.on("close", done);
        res.on("error", done);
      }
    );
    req.on("timeout", () => req.destroy(new Error(`No answer within ${HTTP_LIMITS.timeoutMs / 1000} s`)));
    req.on("error", reject);
    req.end();
  });

/** Request budget shared by one tool call. */
export class HttpBudget {
  used = 0;
  constructor(readonly max = HTTP_LIMITS.maxRequestsPerCall) {}
  take() {
    if (++this.used > this.max) throw new HttpRefused(`Too many requests in one call (limit ${this.max}).`);
  }
}

const maskHeaders = (h: IncomingHttpHeaders): Record<string, string> => {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(h)) {
    if (v === undefined) continue;
    out[k] = k === "set-cookie" ? `[${Array.isArray(v) ? v.length : 1} cookie(s), values hidden]` : Array.isArray(v) ? v.join(", ") : String(v);
  }
  return out;
};

/** GET/HEAD with redirects followed inside the account's domains only. */
export async function fetchChecked(
  raw: string, allowed: Set<string>, opts: { method?: "GET" | "HEAD"; budget?: HttpBudget; impl?: RawFetch; keepBody?: boolean } = {}
): Promise<HttpResult> {
  const impl = opts.impl ?? nodeFetch;
  const budget = opts.budget ?? new HttpBudget();
  const started = Date.now();
  let u = checkUrl(raw, allowed);
  const first = u.href;
  const redirects: HttpHop[] = [];
  for (let i = 0; ; i++) {
    budget.take();
    let r;
    try {
      r = await impl(u, opts.method ?? "GET");
    } catch (e) {
      return { url: first, final_url: u.href, status: 0, redirects, headers: {}, time_ms: Date.now() - started, ttfb_ms: 0, bytes: 0, truncated: false, error: (e as Error).message };
    }
    const loc = r.headers.location;
    if (r.status >= 300 && r.status < 400 && loc) {
      const next = new URL(String(loc), u);
      redirects.push({ url: u.href, status: r.status, location: next.href });
      if (redirects.some((h, k) => k < redirects.length - 1 && h.url === next.href) || next.href === u.href) {
        return { url: first, final_url: next.href, status: r.status, redirects, headers: maskHeaders(r.headers), time_ms: Date.now() - started, ttfb_ms: r.ttfb_ms, bytes: 0, truncated: false, error: "Redirect loop" };
      }
      if (i >= HTTP_LIMITS.maxRedirects) {
        return { url: first, final_url: next.href, status: r.status, redirects, headers: maskHeaders(r.headers), time_ms: Date.now() - started, ttfb_ms: r.ttfb_ms, bytes: 0, truncated: false, error: `More than ${HTTP_LIMITS.maxRedirects} redirects` };
      }
      try {
        u = checkUrl(next.href, allowed);
      } catch (e) {
        // Leaving the account (e.g. to another site): stop there and report it.
        return { url: first, final_url: next.href, status: r.status, redirects, headers: maskHeaders(r.headers), time_ms: Date.now() - started, ttfb_ms: r.ttfb_ms, bytes: 0, truncated: false, error: `Redirect not followed: ${(e as Error).message}` };
      }
      continue;
    }
    return {
      url: first, final_url: u.href, status: r.status, redirects, headers: maskHeaders(r.headers),
      time_ms: Date.now() - started, ttfb_ms: r.ttfb_ms, bytes: r.body.length, truncated: r.truncated,
      body: opts.keepBody === false ? undefined : r.body.toString("utf8"), tls: r.tls,
    };
  }
}

export const htmlTitle = (body?: string) => body?.match(/<title[^>]*>([\s\S]{0,300}?)<\/title>/i)?.[1]?.replace(/\s+/g, " ").trim();
export const bodyHash = (body?: string) => (body === undefined ? undefined : createHash("sha256").update(body).digest("hex").slice(0, 16));

// ---------------------------------------------------------------- TLS

export interface TlsInfo {
  host: string;
  protocol?: string;
  cipher?: string;
  authorized: boolean;
  error?: string;
  chain: { subject?: string; issuer?: string; valid_to?: string; days_left?: number }[];
  hostname_match: boolean;
  old_protocols?: string;
}
export type TlsProbe = (host: string) => Promise<TlsInfo>;

function tlsOnce(host: string, opts: Record<string, unknown>): Promise<any> {
  return new Promise((resolve, reject) => {
    const s = tlsConnect({ host, port: 443, servername: host, rejectUnauthorized: false, lookup: safeLookup as any, timeout: HTTP_LIMITS.timeoutMs, ...opts } as any);
    s.once("secureConnect", () => {
      const cert = s.getPeerCertificate(true) as DetailedPeerCertificate;
      const out = { protocol: s.getProtocol(), cipher: s.getCipher()?.name, authorized: s.authorized, error: s.authorizationError ? String(s.authorizationError) : undefined, cert };
      s.end();
      resolve(out);
    });
    s.once("timeout", () => { s.destroy(); reject(new Error("TLS timeout")); });
    s.once("error", reject);
  });
}

export const nodeTls: TlsProbe = async (host) => {
  const r = await tlsOnce(host, {});
  const chain: TlsInfo["chain"] = [];
  let c: PeerCertificate | DetailedPeerCertificate | undefined = r.cert;
  const seen = new Set<string>();
  while (c && c.fingerprint256 && !seen.has(c.fingerprint256) && chain.length < 5) {
    seen.add(c.fingerprint256);
    const left = c.valid_to ? Math.floor((Date.parse(c.valid_to) - Date.now()) / 86_400_000) : undefined;
    chain.push({ subject: (c.subject as any)?.CN, issuer: (c.issuer as any)?.CN ?? (c.issuer as any)?.O, valid_to: c.valid_to, days_left: left });
    c = (c as DetailedPeerCertificate).issuerCertificate;
  }
  let old = "not accepted";
  try {
    await tlsOnce(host, { maxVersion: "TLSv1.1", minVersion: "TLSv1" });
    old = "TLS 1.0/1.1 accepted";
  } catch {
    /* refused or not testable from here */
  }
  return { host, protocol: r.protocol, cipher: r.cipher, authorized: r.authorized, error: r.error, chain, hostname_match: r.error !== "ERR_TLS_CERT_ALTNAME_INVALID", old_protocols: old };
};
