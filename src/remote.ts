// Remote (HTTP) mode: the MCP server runs on a web server and only clients that the
// owner approved — by typing the owner password on the consent page — can use it.
//
// Security layers, in order:
//   1. HTTPS only (refuses to start on plain http except on localhost).
//   2. OAuth 2.1 (authorization code + PKCE S256), served by the MCP SDK router.
//   3. Dynamic client registration only for allow-listed redirect URIs (Claude's callbacks).
//   4. Consent page protected by the owner password (scrypt hash, rate limited, lockout).
//   5. Short-lived access tokens, rotating refresh tokens with reuse detection,
//      tokens stored hashed, one-command revocation (`cpanel-mcp-fr remote-revoke`).
//   6. Optional IP allow list for /mcp and /token (e.g. Anthropic's egress range).
//   7. The server's own folder and settings are added to the file deny list.
import { mountAdmin } from "./admin.js";
import { credentials, esc, messagePage as uiMessagePage, page } from "./ui.js";
import { GRANT_CHOICES, type Approval, type TerminalService } from "./terminal.js";
import express, { NextFunction, Request, Response } from "express";
import { createHash, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { mcpAuthRouter, getOAuthProtectedResourceMetadataUrl, createOAuthMetadata } from "@modelcontextprotocol/sdk/server/auth/router.js";
import { requireBearerAuth } from "@modelcontextprotocol/sdk/server/auth/middleware/bearerAuth.js";
import { OAuthServerProvider, AuthorizationParams } from "@modelcontextprotocol/sdk/server/auth/provider.js";
import { OAuthRegisteredClientsStore } from "@modelcontextprotocol/sdk/server/auth/clients.js";
import { AuthInfo } from "@modelcontextprotocol/sdk/server/auth/types.js";
import {
  InvalidClientMetadataError,
  InvalidGrantError,
  InvalidTargetError,
  InvalidTokenError,
} from "@modelcontextprotocol/sdk/server/auth/errors.js";
import { OAuthClientInformationFull, OAuthTokens } from "@modelcontextprotocol/sdk/shared/auth.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { RemoteSettings, REDIRECT_PRESETS } from "./settings.js";

export const SCOPE = "cpanel:read";
const CODE_TTL = 5 * 60; // seconds
const PENDING_TTL = 10 * 60; // seconds to fill the consent page
const MAX_CLIENTS = 20;
// An exchanged refresh token presented again within this time, while the tokens it gave were never used, is a
// retry after a lost answer (e.g. the connector restarting during an update): new tokens are given, those never
// received are cancelled. Later, or once the new tokens were used, it is treated as theft.
const REFRESH_REUSE_GRACE = 120; // seconds

// ---------------------------------------------------------------- password

const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 32 };

export function hashPassword(password: string): string {
  const salt = randomBytes(16);
  const hash = scryptSync(password, salt, SCRYPT.keylen, { N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p });
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString("base64")}$${hash.toString("base64")}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const parts = stored.split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return false;
  const [N, r, p] = parts.slice(1, 4).map(Number);
  const salt = Buffer.from(parts[4], "base64");
  const expected = Buffer.from(parts[5], "base64");
  const actual = scryptSync(password, salt, expected.length, { N, r, p, maxmem: 64 * 1024 * 1024 });
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

/** User name expected with the owner password: the one set, or the connector's host name. */
export function ownerUser(rs: { ownerUsername?: string; publicUrl?: string }): string {
  if (rs.ownerUsername) return rs.ownerUsername;
  try { return rs.publicUrl ? new URL(rs.publicUrl).hostname : ""; } catch { return ""; }
}
const sameUser = (rs: { ownerUsername?: string; publicUrl?: string }, given: unknown) => {
  const want = ownerUser(rs).trim().toLowerCase();
  return !!want && String(given ?? "").trim().toLowerCase() === want;
};

// ---------------------------------------------------------------- helpers

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
const token = () => randomBytes(32).toString("base64url");
const now = () => Math.floor(Date.now() / 1000);

const LOOPBACK = new Set(["localhost", "127.0.0.1"]);

const FORBIDDEN_SCHEMES = new Set(["javascript:", "data:", "file:", "vbscript:", "about:", "blob:", "ftp:", "ws:", "wss:"]);

function isLoopback(u: URL): boolean {
  return (u.protocol === "http:" || u.protocol === "https:") && (LOOPBACK.has(u.hostname) || u.hostname === "[::1]");
}

/** True if `uri` may be registered by a client, according to remote.allowed_redirects. */
export function redirectAllowed(uri: string, rs: Pick<RemoteSettings, "allowedRedirects">): boolean {
  let u: URL;
  try {
    u = new URL(uri);
  } catch {
    return false;
  }
  if (FORBIDDEN_SCHEMES.has(u.protocol) || u.hash || u.username || u.password) return false;
  // Plain http is only ever accepted towards the user's own computer.
  if (u.protocol === "http:" && !isLoopback(u)) return false;
  const href = u.href;
  for (const rule of rs.allowedRedirects) {
    if (rule === "all") return true;
    if (rule === "loopback") {
      if (isLoopback(u)) return true;
      continue;
    }
    for (const r of REDIRECT_PRESETS[rule] ?? [rule]) {
      if (r.endsWith("*")) {
        const prefix = r.slice(0, -1);
        // Prefix rules must end at a path boundary, so "…/redirect/*" cannot match "…/redirectX".
        if (prefix.endsWith("/") && href.startsWith(prefix) && href.length > prefix.length && !href.includes("/../")) return true;
      } else if (href === r || uri === r) return true;
    }
  }
  return false;
}

function ipv4ToInt(ip: string): number | null {
  const m = ip.replace(/^::ffff:/, "").match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (!m) return null;
  const n = m.slice(1).map(Number);
  if (n.some((x) => x > 255)) return null;
  return ((n[0] << 24) | (n[1] << 16) | (n[2] << 8) | n[3]) >>> 0;
}

/** True if `ip` is in one of the IPv4 CIDR ranges (an empty list allows everything). */
export function ipAllowed(ip: string | undefined, ranges: string[]): boolean {
  if (!ranges.length) return true;
  const n = ip ? ipv4ToInt(ip) : null;
  if (n === null) return false;
  return ranges.some((r) => {
    const [base, bitsText] = r.split("/");
    const b = ipv4ToInt(base);
    const bits = bitsText === undefined ? 32 : Number(bitsText);
    if (b === null || !(bits >= 0 && bits <= 32)) return false;
    const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
    return ((n & mask) >>> 0) === ((b & mask) >>> 0);
  });
}


function log(msg: string) {
  console.error(`[cpanel-mcp-fr] ${new Date().toISOString()} ${msg}`);
}

// ---------------------------------------------------------------- state

interface TokenRecord {
  clientId: string;
  scopes: string[];
  exp: number;
  family: string;
  usedAt?: number; // refresh tokens: set once exchanged (kept to detect reuse); access tokens: first use
  /** Refresh token: hashes of the tokens it was exchanged for */
  next?: string;
  nextAccess?: string;
}
interface ClientRecord extends OAuthClientInformationFull {
  last_used_at?: number;
  /** Created with `remote-client-create`: never pruned automatically */
  manual?: boolean;
}
interface FamilyRecord {
  clientId: string;
  created: number;
  last_used: number;
}
interface KeyRecord {
  name: string;
  created: number;
  exp: number;
  last_used?: number;
}
interface StateFile {
  clients: Record<string, ClientRecord>;
  access: Record<string, TokenRecord>;
  refresh: Record<string, TokenRecord>;
  families: Record<string, FamilyRecord>;
  /** Fixed access keys (for software without OAuth), stored hashed */
  keys: Record<string, KeyRecord>;
}

export const KEY_PREFIX = "cpmcp_";
const EMPTY = (): StateFile => ({ clients: {}, access: {}, refresh: {}, families: {}, keys: {} });

export class RemoteState {
  private _data: StateFile = EMPTY();
  private mtime = 0;
  constructor(private path: string) {
    this.reload();
    this.prune();
  }

  /** Current data; re-read if the file was changed by another process (e.g. `remote-revoke`). */
  get data(): StateFile {
    const m = existsSync(this.path) ? statSync(this.path).mtimeMs : 0;
    if (m !== this.mtime) this.reload();
    return this._data;
  }

  private reload() {
    this._data = EMPTY();
    this.mtime = 0;
    if (!existsSync(this.path)) return;
    this.mtime = statSync(this.path).mtimeMs;
    try {
      this._data = { ...this._data, ...JSON.parse(readFileSync(this.path, "utf8")) };
    } catch {
      log(`warning: ${this.path} is not valid JSON; no client is accepted until it is fixed or removed.`);
    }
  }

  save() {
    mkdirSync(dirname(this.path), { recursive: true, mode: 0o700 });
    const tmp = `${this.path}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(this._data, null, 1), { mode: 0o600 });
    renameSync(tmp, this.path);
    this.mtime = statSync(this.path).mtimeMs;
  }

  prune() {
    const t = now();
    for (const map of [this.data.access, this.data.refresh, this.data.keys]) {
      for (const [k, v] of Object.entries(map)) if (v.exp < t) delete map[k];
    }
    const liveFamilies = new Set(Object.values(this.data.refresh).filter((r) => !r.usedAt).map((r) => r.family));
    for (const f of Object.keys(this.data.families)) if (!liveFamilies.has(f)) delete this.data.families[f];
    const activeClients = new Set(Object.values(this.data.families).map((f) => f.clientId));
    // Registered but never authorized clients are dropped after a day.
    for (const [id, c] of Object.entries(this.data.clients)) {
      if (!c.manual && !activeClients.has(id) && (c.client_id_issued_at ?? 0) < t - 86400) delete this.data.clients[id];
    }
  }

  revokeFamily(family: string) {
    for (const map of [this.data.access, this.data.refresh]) {
      for (const [k, v] of Object.entries(map)) if (v.family === family) delete map[k];
    }
    delete this.data.families[family];
  }

  revokeAll() {
    this._data = EMPTY();
    this.save();
  }

  /** Creates a fixed access key; returns it once (only its hash is kept). */
  createKey(name: string, days: number): string {
    const d = this.data;
    if (Object.values(d.keys).some((k) => k.name === name)) throw new Error(`A key named "${name}" already exists.`);
    const key = KEY_PREFIX + token();
    d.keys[sha256(key)] = { name, created: now(), exp: now() + days * 86400 };
    this.save();
    return key;
  }

  revokeKey(name: string): boolean {
    const d = this.data;
    const entry = Object.entries(d.keys).find(([, k]) => k.name === name);
    if (!entry) return false;
    delete d.keys[entry[0]];
    this.save();
    return true;
  }

  /** Registers a client by hand (for assistants without dynamic registration, e.g. Copilot Studio "Manual"). */
  createClient(name: string, redirectUri: string): { client_id: string; client_secret: string } {
    const client_id = `m_${token().slice(0, 24)}`;
    const client_secret = token();
    this.data.clients[client_id] = {
      client_id,
      client_secret,
      client_secret_expires_at: 0,
      client_id_issued_at: now(),
      client_name: name,
      redirect_uris: [redirectUri],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "client_secret_post",
      manual: true,
    } as ClientRecord;
    this.save();
    return { client_id, client_secret };
  }

  /** Revokes the OAuth connection whose id starts with this prefix (as shown by connections()). */
  revokeConnection(prefix: string): boolean {
    const ids = Object.keys(this.data.families).filter((id) => id.startsWith(prefix));
    if (ids.length !== 1) return false;
    this.revokeFamily(ids[0]);
    this.save();
    return true;
  }

  clientName(id: string): string {
    return this.data.clients[id]?.client_name ?? id;
  }

  connections() {
    const iso = (t?: number) => (t ? new Date(t * 1000).toISOString() : undefined);
    return {
      oauth: Object.entries(this.data.families).map(([id, f]) => ({
        id: id.slice(0, 8),
        client_id: f.clientId,
        client: this.data.clients[f.clientId]?.client_name ?? f.clientId,
        redirect: this.data.clients[f.clientId]?.redirect_uris?.[0],
        authorized_at: iso(f.created),
        last_used_at: iso(f.last_used),
      })),
      keys: Object.values(this.data.keys).map((k) => ({ name: k.name, created_at: iso(k.created), expires_at: iso(k.exp), last_used_at: iso(k.last_used) })),
      manual_clients: Object.values(this.data.clients).filter((c) => c.manual).map((c) => ({ name: c.client_name, client_id: c.client_id, redirect: c.redirect_uris[0] })),
    };
  }
}

// ---------------------------------------------------------------- OAuth provider

interface Pending {
  client: OAuthClientInformationFull;
  params: AuthorizationParams;
  exp: number;
}
interface CodeRecord {
  clientId: string;
  challenge: string;
  redirectUri: string;
  scopes: string[];
  exp: number;
}

export class OwnerAuthProvider implements OAuthServerProvider {
  readonly pending = new Map<string, Pending>();
  readonly codes = new Map<string, CodeRecord>();
  private fails = new Map<string, { count: number; first: number }>();
  private globalFails: number[] = [];
  private lockedUntil = 0;

  constructor(
    readonly rs: RemoteSettings,
    readonly state: RemoteState,
    readonly resource: URL,
    /** Issuer identifier, sent back as `iss` with every authorization response (RFC 9207) */
    readonly issuer: string
  ) {}

  get clientsStore(): OAuthRegisteredClientsStore {
    return {
      getClient: (id) => this.state.data.clients[id],
      registerClient: (client) => {
        const uris = client.redirect_uris ?? [];
        const bad = uris.filter((u) => !redirectAllowed(String(u), this.rs));
        if (!uris.length || bad.length) {
          log(`registration refused: redirect URI not allowed (${bad.join(", ") || "none given"})`);
          throw new InvalidClientMetadataError(
            "This server only accepts the redirect URIs allowed by its owner (remote.allowed_redirects). " +
              "The owner can allow this one with: cpanel-mcp-fr remote-allow <address>"
          );
        }
        this.state.prune();
        const ids = Object.keys(this.state.data.clients);
        if (ids.length >= MAX_CLIENTS) {
          const active = new Set(Object.values(this.state.data.families).map((f) => f.clientId));
          const idle = ids.filter((i) => !active.has(i)).sort(
            (a, b) => (this.state.data.clients[a].client_id_issued_at ?? 0) - (this.state.data.clients[b].client_id_issued_at ?? 0)
          );
          if (!idle.length) throw new InvalidClientMetadataError("Too many registered clients. Run `cpanel-mcp-fr remote-revoke`.");
          delete this.state.data.clients[idle[0]];
        }
        const full = {
          ...client,
          client_id: `c_${token().slice(0, 24)}`,
          client_id_issued_at: now(),
        } as OAuthClientInformationFull;
        this.state.data.clients[full.client_id] = full;
        this.state.save();
        log(`client registered: ${client.client_name ?? "(no name)"} → ${uris.join(", ")}`);
        return full;
      },
    };
  }

  async authorize(client: OAuthClientInformationFull, params: AuthorizationParams, res: Response): Promise<void> {
    if (params.resource && !sameResource(params.resource, this.resource)) {
      redirectError(res, params, "invalid_target", "Unknown resource", this.issuer);
      return;
    }
    const id = token();
    this.pending.set(id, { client, params, exp: now() + PENDING_TTL });
    this.sweep();
    sendPage(res, 200, consentPage(id, client, params.redirectUri, this.resource.href));
  }

  /** POST /consent: checks the owner password, then sends the code (or a refusal) to the client. */
  handleConsent = async (req: Request, res: Response) => {
    res.setHeader("Cache-Control", "no-store");
    const id = String(req.body?.request ?? "");
    const p = this.pending.get(id);
    if (!p || p.exp < now()) {
      this.pending.delete(id);
      sendPage(res, 400, messagePage("Demande expirée", "Cette demande a expiré ou a déjà servi. Recommence depuis ton assistant IA (bouton « Connecter »)."));
      return;
    }
    if (req.body?.action === "deny") {
      this.pending.delete(id);
      log(`authorization refused by the owner for ${p.client.client_name ?? p.client.client_id}`);
      redirectError(res, p.params, "access_denied", "The owner refused", this.issuer);
      return;
    }
    const ip = req.ip ?? "?";
    const wait = this.lockout(ip);
    if (wait) {
      sendPage(res, 429, messagePage("Trop d'essais", `Trop de mots de passe incorrects. Réessaie dans ${Math.ceil(wait / 60)} minute(s).`));
      return;
    }
    const password = String(req.body?.password ?? "");
    const userOk = sameUser(this.rs, req.body?.username);
    const pwOk = !!this.rs.passwordHash && !!password && verifyPassword(password, this.rs.passwordHash);
    if (!userOk || !pwOk) {
      this.recordFail(ip);
      log(`consent: wrong owner user name or password from ${ip}`);
      sendPage(res, 401, consentPage(id, p.client, p.params.redirectUri, this.resource.href, "Utilisateur ou mot de passe incorrect.", String(req.body?.username ?? "")));
      return;
    }
    this.pending.delete(id);
    this.fails.delete(ip);
    const code = token();
    this.codes.set(code, {
      clientId: p.client.client_id,
      challenge: p.params.codeChallenge,
      redirectUri: p.params.redirectUri,
      scopes: [SCOPE],
      exp: now() + CODE_TTL,
    });
    log(`authorization granted by the owner to ${p.client.client_name ?? p.client.client_id} from ${ip}`);
    const target = new URL(p.params.redirectUri);
    target.searchParams.set("code", code);
    if (p.params.state !== undefined) target.searchParams.set("state", p.params.state);
    target.searchParams.set("iss", this.issuer);
    res.redirect(302, target.href);
  };

  async challengeForAuthorizationCode(client: OAuthClientInformationFull, code: string): Promise<string> {
    const c = this.codes.get(code);
    if (!c || c.clientId !== client.client_id || c.exp < now()) throw new InvalidGrantError("Invalid authorization code");
    return c.challenge;
  }

  async exchangeAuthorizationCode(
    client: OAuthClientInformationFull,
    code: string,
    _verifier?: string,
    redirectUri?: string,
    resource?: URL
  ): Promise<OAuthTokens> {
    const c = this.codes.get(code);
    this.codes.delete(code); // single use, even on failure
    if (!c || c.clientId !== client.client_id || c.exp < now()) throw new InvalidGrantError("Invalid authorization code");
    if (redirectUri !== undefined && redirectUri !== c.redirectUri) throw new InvalidGrantError("redirect_uri mismatch");
    if (resource && !sameResource(resource, this.resource)) throw new InvalidTargetError("Unknown resource");
    const family = token();
    this.state.data.families[family] = { clientId: client.client_id, created: now(), last_used: now() };
    return this.issue(client.client_id, c.scopes, family);
  }

  async exchangeRefreshToken(client: OAuthClientInformationFull, refreshToken: string, _scopes?: string[], resource?: URL): Promise<OAuthTokens> {
    if (resource && !sameResource(resource, this.resource)) throw new InvalidTargetError("Unknown resource");
    const key = sha256(refreshToken);
    const r = this.state.data.refresh[key];
    if (!r || r.exp < now() || r.clientId !== client.client_id) throw new InvalidGrantError("Invalid refresh token");
    if (r.usedAt) {
      const child = r.next ? this.state.data.refresh[r.next] : undefined;
      const childAccess = r.nextAccess ? this.state.data.access[r.nextAccess] : undefined;
      const lostAnswer = now() - r.usedAt <= REFRESH_REUSE_GRACE && !!child && !child.usedAt && !childAccess?.usedAt;
      if (lostAnswer) {
        // The client never got (or never used) the tokens of the first exchange: cancel them, give new ones.
        delete this.state.data.refresh[r.next!];
        if (r.nextAccess) delete this.state.data.access[r.nextAccess];
        log(`refresh token sent again by ${client.client_name ?? client.client_id} (answer probably lost): new tokens given`);
        return this.rotate(r, client.client_id);
      }
      if (now() - r.usedAt > REFRESH_REUSE_GRACE || child?.usedAt || childAccess?.usedAt) {
        // A refresh token that was already exchanged is presented again: it may have been stolen.
        this.state.revokeFamily(r.family);
        this.state.save();
        log(`refresh token reused for ${client.client_name ?? client.client_id}: connection revoked`);
      }
      throw new InvalidGrantError("Refresh token already used");
    }
    return this.rotate(r, client.client_id);
  }

  private rotate(r: TokenRecord, clientId: string): OAuthTokens {
    r.usedAt = now();
    const fam = this.state.data.families[r.family];
    if (fam) fam.last_used = now();
    const t = this.issue(clientId, r.scopes, r.family);
    r.next = sha256(t.refresh_token!);
    r.nextAccess = sha256(t.access_token);
    this.state.save();
    return t;
  }

  private issue(clientId: string, scopes: string[], family: string): OAuthTokens {
    const access = token();
    const refresh = token();
    this.state.data.access[sha256(access)] = { clientId, scopes, family, exp: now() + this.rs.accessTokenSeconds };
    this.state.data.refresh[sha256(refresh)] = { clientId, scopes, family, exp: now() + this.rs.refreshTokenSeconds };
    this.state.prune();
    this.state.save();
    return {
      access_token: access,
      token_type: "bearer",
      expires_in: this.rs.accessTokenSeconds,
      refresh_token: refresh,
      scope: scopes.join(" "),
    };
  }

  async verifyAccessToken(t: string): Promise<AuthInfo> {
    if (t.startsWith(KEY_PREFIX)) {
      const k = this.state.data.keys[sha256(t)];
      if (!k || k.exp < now()) throw new InvalidTokenError("Invalid or expired key");
      if (now() - (k.last_used ?? 0) > 60) {
        k.last_used = now();
        this.state.save();
      }
      return { token: t, clientId: `key:${k.name}`, scopes: [SCOPE], expiresAt: k.exp, resource: this.resource };
    }
    const a = this.state.data.access[sha256(t)];
    if (!a || a.exp < now() || !this.state.data.families[a.family]) throw new InvalidTokenError("Invalid or expired token");
    const fam = this.state.data.families[a.family];
    if (!a.usedAt) {
      a.usedAt = now();
      this.state.save();
    }
    if (now() - fam.last_used > 60) {
      fam.last_used = now();
      this.state.save();
    }
    return { token: t, clientId: a.clientId, scopes: a.scopes, expiresAt: a.exp, resource: this.resource };
  }

  async revokeToken(client: OAuthClientInformationFull, request: { token: string }): Promise<void> {
    const key = sha256(request.token);
    const rec = this.state.data.access[key] ?? this.state.data.refresh[key];
    if (rec && rec.clientId === client.client_id) {
      this.state.revokeFamily(rec.family);
      this.state.save();
      log(`connection revoked by its client ${client.client_name ?? client.client_id}`);
    }
  }

  /** Owner password check shared with other pages (terminal approvals): same limits and lockout. */
  checkOwner(ip: string, username: string, password: string): { ok: true } | { ok: false; wait?: number } {
    const wait = this.lockout(ip);
    if (wait) return { ok: false, wait };
    const userOk = sameUser(this.rs, username);
    const pwOk = !!this.rs.passwordHash && !!password && verifyPassword(password, this.rs.passwordHash);
    if (!userOk || !pwOk) {
      this.recordFail(ip);
      log(`wrong owner user name or password from ${ip}`);
      return { ok: false };
    }
    this.fails.delete(ip);
    return { ok: true };
  }

  // --- brute-force protection: 5 wrong passwords per IP in 15 min, and a global
  // lockout of one hour after 20 wrong passwords in an hour (whatever the IP).
  private lockout(ip: string): number {
    const t = now();
    if (this.lockedUntil > t) return this.lockedUntil - t;
    const f = this.fails.get(ip);
    if (f && t - f.first < 900 && f.count >= 5) return 900 - (t - f.first);
    return 0;
  }
  private recordFail(ip: string) {
    const t = now();
    const f = this.fails.get(ip);
    if (!f || t - f.first >= 900) this.fails.set(ip, { count: 1, first: t });
    else f.count++;
    this.globalFails = this.globalFails.filter((x) => t - x < 3600).concat(t);
    if (this.globalFails.length >= 20) {
      this.lockedUntil = t + 3600;
      log("too many wrong owner passwords: consent page locked for one hour");
    }
  }
  private sweep() {
    const t = now();
    for (const [k, v] of this.pending) if (v.exp < t) this.pending.delete(k);
    for (const [k, v] of this.codes) if (v.exp < t) this.codes.delete(k);
  }
}

function sameResource(a: URL | string, b: URL): boolean {
  const norm = (v: URL | string) => String(v).split("#")[0].replace(/\/$/, "");
  return norm(a) === norm(b);
}

function redirectError(res: Response, params: AuthorizationParams, error: string, description: string, issuer: string) {
  const u = new URL(params.redirectUri);
  u.searchParams.set("error", error);
  u.searchParams.set("error_description", description);
  if (params.state !== undefined) u.searchParams.set("state", params.state);
  u.searchParams.set("iss", issuer);
  res.redirect(302, u.href);
}

// ---------------------------------------------------------------- pages

function sendPage(res: Response, status: number, html: string) {
  res
    .status(status)
    .set({
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Frame-Options": "DENY",
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; img-src data:; form-action 'self' https: http://localhost:* http://127.0.0.1:*; frame-ancestors 'none'; base-uri 'none'",
    })
    .send(html);
}

function consentPage(id: string, client: OAuthClientInformationFull, redirectUri: string, resource: string, error?: string, username = ""): string {
  const target = new URL(redirectUri);
  const host = target.protocol === "https:" || target.protocol === "http:" ? target.host : `${target.protocol}//${target.host}`;
  const loopback = isLoopback(target);
  let here = "";
  try { here = new URL(resource).host; } catch { /* shown as is */ }
  return page({ title: "Autoriser un assistant", host: here, width: "narrow" }, `<h1>Autoriser un assistant</h1>
<div class="card"><div class="head">Demande d'accès</div><div class="body">
<p style="margin-top:0">Une application qui se présente comme <strong>${esc(client.client_name ?? "sans nom")}</strong> demande l'accès au compte d'hébergement géré par ce connecteur.</p>
<dl class="facts"><dt>Accès renvoyé à</dt><dd><strong>${esc(host)}</strong></dd></dl>
${loopback ? `<div class="danger"><p>Retour vers un programme de cet ordinateur (Claude Code, Gemini CLI, VS Code…) : n'accepte que si tu viens de le lancer toi-même.</p></div>` : ""}
<div class="warn" style="margin-top:1rem"><p><strong>N'accepte que si tu viens toi-même de cliquer sur « Connecter »</strong> dans ton assistant (Claude, ChatGPT, Copilot…). Si quelqu'un t'a envoyé ce lien, refuse : il obtiendrait l'accès.</p></div>
${error ? `<p class="err">${esc(error)}</p>` : ""}
<form method="post" action="consent" autocomplete="on">
<input type="hidden" name="request" value="${esc(id)}">
${credentials(username)}
<div class="actions"><button type="submit" name="action" value="allow" class="wide">Autoriser</button>
<button type="submit" name="action" value="deny" class="secondary wide" formnovalidate>Refuser</button></div>
</form>
<p class="muted" style="margin-top:1rem">Tu pourras retirer cet accès à tout moment depuis le panneau de gestion (onglet Connexions).</p>
</div></div>`);
}

function approvalPage(a: Approval, host: string, error?: string, username = ""): string {
  const kinds: Record<string, string> = {
    safe: `<div class="note"><p><strong>Commande de lecture sans risque.</strong> Si tu l'acceptes, les prochaines commandes de ce type (lister, lire, afficher des versions…) ne demanderont plus de confirmation. Tu peux revenir là-dessus dans le panneau de gestion.</p></div>`,
    risky: `<div class="danger"><p><strong>Cette commande peut modifier ou lire n'importe quel fichier du compte</strong>, y compris le jeton du connecteur.</p></div>
<label for="g">Durée de l'autorisation</label><select id="g" name="grant">
<option value="0" selected>Cette commande seulement</option>
<option value="15">Et les autres commandes de cet assistant pendant 15 minutes</option>
<option value="60">… pendant 1 heure</option><option value="240">… pendant 4 heures</option><option value="1440">… pendant 24 heures</option></select>`,
    write: `<div class="note"><p><strong>Modification de ton compte d'hébergement</strong>, autorisée pour cette fois seulement.${a.undo ? ` Pour l'annuler ensuite : <code>${esc(a.undo)}</code>.` : ""}</p></div>`,
    outside: `<div class="danger"><p><strong>Cette commande peut sortir de l'espace de travail de l'assistant.</strong> Autorisation pour cette fois seulement ; la commande sera redemandée à chaque fois.</p></div>`,
    connector: `<div class="danger"><p><strong>Cette ${a.type === "write" ? "action" : "commande"} touche le connecteur lui-même</strong> (son dossier, son paramétrage ou son domaine). Elle peut couper l'accès de l'IA ou affaiblir sa sécurité. Autorisation pour cette fois seulement.</p></div>`,
  };
  const left = Math.max(1, Math.round((a.expires - Date.now()) / 60_000));
  const title = a.type === "write" ? "Autoriser une modification" : "Autoriser une commande";
  return page({ title, host, width: "medium" }, `<h1>${title}</h1>
<div class="card"><div class="head">${a.type === "write" ? "Modification demandée" : "Commande demandée"}</div><div class="body">
<p style="margin-top:0"><strong>${esc(a.clientName)}</strong> demande ${a.type === "write" ? `l'action <code>${esc(a.tool ?? "")}</code>` : "à lancer"} :</p>
<pre>${esc(a.command)}</pre>
<dl class="facts">${a.type === "write" ? (a.cwd ? `<dt>Cible</dt><dd>${a.cwd.split("\n").map((x) => `<code>${esc(x)}</code>`).join("<br>")}</dd>` : "") : `<dt>Dossier</dt><dd><code>${esc(a.cwd)}</code></dd>`}<dt>Raison donnée par l'IA</dt><dd>${esc(a.reason)} <span class="muted">(non vérifiée)</span></dd></dl>
${a.notes.length ? `<h2>À savoir</h2><ul>${a.notes.map((n) => `<li>${esc(n)}</li>`).join("")}</ul>` : ""}
<form method="post" action="${esc(a.id)}" autocomplete="on">
${kinds[a.kind] ?? ""}
<div class="warn" style="margin-top:1rem"><p>N'accepte que si tu viens de demander cette action à ton assistant et si elle correspond. Demande valable encore ${left} min.</p></div>
${error ? `<p class="err">${esc(error)}</p>` : ""}
${credentials(username)}
<div class="actions"><button type="submit" name="action" value="allow">Autoriser</button>
<button type="submit" name="action" value="deny" class="secondary" formnovalidate>Refuser</button></div>
</form>
</div></div>`);
}

const messagePage = (title: string, text: string) => uiMessagePage(title, text);

// ---------------------------------------------------------------- app

export interface RemoteAppOptions {
  rs: RemoteSettings;
  state: RemoteState;
  /** Builds a fresh MCP server (one per request, stateless). */
  /** Builds the MCP server for the connection that calls (client id from the token) */
  makeServer: (clientId?: string) => Promise<{ connect: (t: any) => Promise<void>; close: () => Promise<void> }>;
  /** Terminal approvals (settings terminal.enabled) */
  terminal?: TerminalService;
  /** Approval requests (terminal and write tools); defaults to the terminal's */
  approvals?: TerminalService;
  /** Management panel at /admin (settings admin_panel) */
  admin?: { settingsPath: string; appRoot: string; version: string; restart?: () => void; home?: () => string; deny?: string[]; catalog?: () => import("./rights.js").CatalogEntry[]; historyFile?: string; backgroundChecks?: boolean };
}

export function createRemoteApp({ rs, state, makeServer, terminal, approvals = terminal, admin }: RemoteAppOptions) {
  if (!rs.publicUrl) throw new Error("remote.public_url is missing. Run: cpanel-mcp-fr remote-setup");
  if (!rs.passwordHash) throw new Error("remote.owner_password_hash is missing. Run: cpanel-mcp-fr remote-setup");
  const base = new URL(rs.publicUrl);
  if (base.protocol !== "https:" && !LOOPBACK.has(base.hostname)) {
    throw new Error(`remote.public_url must use https:// (got ${rs.publicUrl}).`);
  }
  const resource = new URL(`${rs.publicUrl}/mcp`);
  const provider = new OwnerAuthProvider(rs, state, resource, base.href);
  const metadata = {
    ...createOAuthMetadata({ provider, issuerUrl: base, scopesSupported: [SCOPE] }),
    authorization_response_iss_parameter_supported: true,
  };

  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", rs.trustProxy);

  // Only answer for the configured host name.
  app.use((req: Request, res: Response, next: NextFunction) => {
    if (!LOOPBACK.has(base.hostname) && req.hostname !== base.hostname) {
      res.status(421).type("text/plain").send("Misdirected request");
      return;
    }
    next();
  });

  // IP allow list on the endpoints Claude's servers call (not on the consent page,
  // which opens in the owner's own browser).
  const ipGate = (req: Request, res: Response, next: NextFunction) => {
    if (ipAllowed(req.ip, rs.allowedIps)) return next();
    log(`refused ${req.method} ${req.path} from ${req.ip} (not in allowed_ips)`);
    res.status(403).json({ error: "access_denied", error_description: "Address not allowed" });
  };
  // Daily update check, woken by any request (set once the panel is mounted below).
  let wakeUpdates = () => {};
  app.use((_req, _res, next) => { try { wakeUpdates(); } catch { /* never blocks a request */ } next(); });
  app.use(["/token", "/register", "/mcp"], ipGate);

  // Our own authorization server metadata, to announce `iss` in authorization responses (RFC 9207):
  // ChatGPT then uses its stable redirect address.
  app.get("/.well-known/oauth-authorization-server", (_req, res) => {
    res.set("Access-Control-Allow-Origin", "*").json(metadata);
  });

  app.use(
    mcpAuthRouter({
      provider,
      issuerUrl: base,
      resourceServerUrl: resource,
      scopesSupported: [SCOPE],
      resourceName: "cpanel-mcp-fr",
    })
  );

  app.post("/consent", express.urlencoded({ extended: false, limit: "4kb" }), provider.handleConsent);

  const bearer = requireBearerAuth({
    verifier: provider,
    resourceMetadataUrl: getOAuthProtectedResourceMetadataUrl(resource),
    expectedResource: resource,
  });

  // Some software can only send a key in an X-API-Key header.
  const apiKeyHeader = (req: Request, _res: Response, next: NextFunction) => {
    const k = req.headers["x-api-key"];
    if (!req.headers.authorization && typeof k === "string" && k) req.headers.authorization = `Bearer ${k}`;
    next();
  };

  app.all("/mcp", apiKeyHeader, bearer, express.json({ limit: "1mb" }), async (req: Request, res: Response) => {
    try {
      const server = await makeServer((req as any).auth?.clientId);
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
      res.on("close", () => {
        transport.close().catch(() => {});
        server.close().catch(() => {});
      });
      await server.connect(transport);
      await transport.handleRequest(req as any, res as any, req.body);
    } catch (e) {
      log(`error on /mcp: ${(e as Error).message}`);
      if (!res.headersSent) res.status(500).json({ jsonrpc: "2.0", error: { code: -32603, message: "Internal error" }, id: null });
    }
  });

  if (admin) {
    ({ wake: wakeUpdates } = mountAdmin(app, {
      ...admin,
      stateDir: dirname(rs.statePath),
      secure: base.protocol === "https:",
      checkOwner: (ip, user, pw) => provider.checkOwner(ip, user, pw),
      host: base.host,
      connections: () => state.connections(),
      revokeConnection: (id) => state.revokeConnection(id),
      revokeKey: (name) => state.revokeKey(name),
      terminal,
      clientName: (id) => state.clientName(id),
    }));
  }

  // Terminal approvals: a page the user opens from the link given by the AI, protected by the owner password.
  if (approvals) {
    const idOk = (id: string) => /^[A-Za-z0-9_-]{20,64}$/.test(id);
    app.get("/approve/:id", (req: Request, res: Response) => {
      const id = String(req.params.id);
      const a = idOk(id) ? approvals.getApproval(id) : undefined;
      if (!a || a.status !== "pending" || a.expires < Date.now()) {
        sendPage(res, 404, messagePage("Demande introuvable", "Cette demande a expiré, a déjà été traitée ou n'existe pas. Redemande à ton assistant."));
        return;
      }
      sendPage(res, 200, approvalPage(a, base.host));
    });
    app.post("/approve/:id", express.urlencoded({ extended: false, limit: "4kb" }), (req: Request, res: Response) => {
      const id = String(req.params.id);
      const a = idOk(id) ? approvals.getApproval(id) : undefined;
      if (!a || a.status !== "pending" || a.expires < Date.now()) {
        sendPage(res, 404, messagePage("Demande introuvable", "Cette demande a expiré, a déjà été traitée ou n'existe pas. Redemande à ton assistant."));
        return;
      }
      if (req.body?.action === "deny") {
        approvals.decide(id, false);
        sendPage(res, 200, messagePage("Commande refusée", "Rien n'a été lancé. Tu peux fermer cette page."));
        return;
      }
      const check = provider.checkOwner(req.ip ?? "?", String(req.body?.username ?? ""), String(req.body?.password ?? ""));
      if (!check.ok) {
        if (check.wait) sendPage(res, 429, messagePage("Trop d'essais", `Trop de mots de passe incorrects. Réessaie dans ${Math.ceil(check.wait / 60)} minute(s).`));
        else sendPage(res, 401, approvalPage(a, base.host, "Utilisateur ou mot de passe incorrect.", String(req.body?.username ?? "")));
        return;
      }
      const minutes = Number(req.body?.grant ?? 0);
      approvals.decide(id, true, a.kind === "risky" && GRANT_CHOICES.includes(minutes) ? minutes : 0);
      log(`approval: approved by the owner for ${a.clientName}`);
      sendPage(res, 200, messagePage("Commande autorisée", "Retourne dans ton assistant et dis-lui de continuer : il lancera exactement la commande affichée. Tu peux fermer cette page."));
    });
  }

  app.get("/", (_req, res) => {
    res.type("text/plain").send("cpanel-mcp-fr: MCP endpoint at /mcp (OAuth required).");
  });

  return { app, provider, resource };
}
