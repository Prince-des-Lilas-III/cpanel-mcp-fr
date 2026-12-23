// Local settings file (secrets that must never go through the AI: mailbox passwords…).
import { chmodSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { homedir, platform } from "node:os";
import { dirname, join } from "node:path";

export interface MailAccount {
  address: string;
  password: string;
  imap_host?: string;
  imap_port?: number;
  /** Calendar/contacts server (default: the cPanel host, port 2080) */
  dav_host?: string;
  dav_port?: number;
}

export interface Settings {
  path: string;
  found: boolean;
  warnings: string[];
  mail: { accounts: MailAccount[]; attachmentsDir: string; maxAttachmentBytes: number };
  files: { deny: string[] };
  /** File where small state is kept (last message returned per mailbox) */
  statePath: string;
  /** cPanel connection given in the file instead of environment variables (useful on a server) */
  cpanel: { host?: string; username?: string; api_token?: string };
  /** Remote (HTTP) mode */
  remote: RemoteSettings;
  /** Profiles or branches to expose (used when CPANEL_TOOLSETS is not set) */
  toolsets?: string[];
  /** Authorisations the user made permanent (permissions_request with "always" ticked) */
  granted: { toolsets: string[] };
  /** permission_requests: false = the AI can never ask for more tools (permissions_request is not offered) */
  permissionRequests: boolean;
  /** What belongs to the connector on the cPanel account, on top of what is found by itself in remote mode.
   *  ask: false = changes to it are always refused, even with the user's confirmation. */
  connectorProtection: { paths: string[]; domains: string[]; tokenNames: string[]; ask: boolean };
  /** Write tools (v2): off unless "write": { "enabled": true } (or CPANEL_MODE=write) */
  write: { enabled: boolean };
  /** Management panel at /admin (remote mode), owner password required; "admin_panel": false turns it off */
  adminPanel: boolean;
  /** Terminal (v2, remote mode only): off unless "terminal": { "enabled": true } */
  terminal: { enabled: boolean; timeoutSeconds: number; maxOutputKb: number };
  /** Long results cut into pages (output_page_get) */
  pagination: { enabled: boolean; ttlMinutes: number };
}

export interface RemoteSettings {
  /** Public address of the server, e.g. https://mcp.example.com (the MCP endpoint is <public_url>/mcp) */
  publicUrl?: string;
  /** scrypt hash of the owner's password, written by `cpanel-mcp-fr remote-setup` */
  passwordHash?: string;
  /** User name asked with the owner password; default: the connector's host name (e.g. mcp.example.com) */
  ownerUsername?: string;
  /** Redirect rules a client may register: preset names (see REDIRECT_PRESETS, plus "loopback" and "all"),
   *  exact URIs, or prefixes ending with "*". Default: Claude only. */
  allowedRedirects: string[];
  accessTokenSeconds: number;
  refreshTokenSeconds: number;
  /** If not empty, /mcp and /token only answer these IPv4 ranges (CIDR) */
  allowedIps: string[];
  /** Express "trust proxy" setting (1 = one reverse proxy in front, like Apache + Passenger) */
  trustProxy: number;
  port: number;
  listenHost: string;
  /** Clients and tokens (tokens are stored hashed) */
  statePath: string;
}

export const CLAUDE_CALLBACKS = [
  "https://claude.ai/api/mcp/auth_callback",
  "https://claude.com/api/mcp/auth_callback",
];

/** Known redirect URIs per assistant. "*" at the end = prefix (the rest is chosen by the assistant). */
export const REDIRECT_PRESETS: Record<string, string[]> = {
  claude: CLAUDE_CALLBACKS,
  chatgpt: ["https://chatgpt.com/connector_platform_oauth_redirect", "https://chatgpt.com/connector/oauth/*"],
  // Copilot Studio (one address per connector) and GitHub Copilot in VS Code
  copilot: ["https://global.consent.azure-apim.net/redirect/*", "https://vscode.dev/redirect", "https://insiders.vscode.dev/redirect"],
  vscode: ["https://vscode.dev/redirect", "https://insiders.vscode.dev/redirect"],
  cursor: ["cursor://anysphere.cursor-mcp/oauth/callback"],
  mistral: ["https://console.mistral.ai/*", "https://chat.mistral.ai/*"],
  gemini: ["https://vertexaisearch.cloud.google.com/oauth-redirect"],
};
/** Special rules: "loopback" = programs on the user's computer (Claude Code, Gemini CLI, Codex, VS Code, Cursor…);
 *  "all" = any https address, any loopback address and any app scheme (cursor://…). */
export const SPECIAL_REDIRECTS = ["loopback", "all"];
export const ANTHROPIC_IP_RANGE = "160.79.104.0/21";

export function defaultSettingsPath(env: NodeJS.ProcessEnv = process.env): string {
  if (env.CPANEL_MCP_CONFIG) return env.CPANEL_MCP_CONFIG;
  const base = platform() === "win32"
    ? env.APPDATA ?? join(homedir(), "AppData", "Roaming")
    : env.XDG_CONFIG_HOME ?? join(homedir(), ".config");
  return join(base, "cpanel-mcp-fr", "config.json");
}

export function loadSettings(env: NodeJS.ProcessEnv = process.env): Settings {
  const path = defaultSettingsPath(env);
  const s: Settings = {
    path, found: false, warnings: [],
    mail: { accounts: [], attachmentsDir: join(homedir(), "Downloads", "cpanel-mcp-fr"), maxAttachmentBytes: 25 * 1024 * 1024 },
    files: { deny: [] },
    statePath: join(dirname(path), "state.json"),
    cpanel: {},
    pagination: { enabled: true, ttlMinutes: 10 },
    granted: { toolsets: [] },
    permissionRequests: true,
    connectorProtection: { paths: [], domains: [], tokenNames: [], ask: true },
    terminal: { enabled: false, timeoutSeconds: 60, maxOutputKb: 64 },
    adminPanel: true,
    write: { enabled: false },
    remote: {
      allowedRedirects: ["claude"],
      accessTokenSeconds: 3600,
      refreshTokenSeconds: 30 * 86400,
      allowedIps: [],
      trustProxy: 1,
      port: 3000,
      listenHost: "127.0.0.1",
      statePath: join(dirname(path), "remote-state.json"),
    },
  };
  if (!existsSync(path)) return s;
  s.found = true;

  if (platform() !== "win32") {
    const mode = statSync(path).mode & 0o777;
    if (mode & 0o077) {
      s.warnings.push(`Settings file ${path} is readable by other users (mode ${mode.toString(8)}). Run: chmod 600 "${path}"`);
    }
  }
  let raw: any;
  try {
    raw = JSON.parse(readFileSync(path, "utf8"));
  } catch (e) {
    s.warnings.push(`Settings file ${path} is not valid JSON: ${(e as Error).message}`);
    return s;
  }
  for (const a of raw?.mail?.accounts ?? []) {
    if (typeof a?.address === "string" && typeof a?.password === "string" && a.address.includes("@")) {
      s.mail.accounts.push({
        address: a.address.trim().toLowerCase(),
        password: a.password,
        imap_host: typeof a.imap_host === "string" ? a.imap_host : undefined,
        imap_port: Number.isInteger(a.imap_port) ? a.imap_port : undefined,
        dav_host: typeof a.dav_host === "string" ? a.dav_host : undefined,
        dav_port: Number.isInteger(a.dav_port) ? a.dav_port : undefined,
      });
    } else {
      s.warnings.push("A mail account in the settings file is missing 'address' or 'password' and was ignored.");
    }
  }
  if (typeof raw?.mail?.attachments_dir === "string" && raw.mail.attachments_dir.trim()) {
    s.mail.attachmentsDir = raw.mail.attachments_dir.replace(/^~(?=$|[\\/])/, homedir());
  }
  if (Number.isInteger(raw?.mail?.max_attachment_bytes) && raw.mail.max_attachment_bytes > 0) {
    s.mail.maxAttachmentBytes = raw.mail.max_attachment_bytes;
  }
  if (Array.isArray(raw?.files?.deny)) s.files.deny = raw.files.deny.filter((x: unknown) => typeof x === "string");
  if (typeof raw?.state_file === "string") s.statePath = raw.state_file;

  const c = raw?.cpanel ?? {};
  for (const k of ["host", "username", "api_token"] as const) if (typeof c[k] === "string" && c[k]) s.cpanel[k] = c[k];

  if (Array.isArray(raw?.toolsets)) s.toolsets = raw.toolsets.filter((x: unknown) => typeof x === "string");

  {
    const t = raw?.terminal ?? {};
    const num = (v: unknown, d: number, lo: number, hi: number) => (typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.round(v))) : d);
    s.terminal = { enabled: t.enabled === true, timeoutSeconds: num(t.timeout_seconds, 60, 5, 600), maxOutputKb: num(t.max_output_kb, 64, 4, 512) };
  }
  if (raw?.admin_panel === false) s.adminPanel = false;
  if (raw?.write?.enabled === true) s.write.enabled = true;
  if (typeof raw?.permission_requests === "boolean") s.permissionRequests = raw.permission_requests;
  {
    const cp = raw?.connector_protection ?? {};
    const strs = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x.trim() !== "").map((x) => x.trim()) : []);
    s.connectorProtection = { paths: strs(cp.paths), domains: strs(cp.domains).map((d) => d.toLowerCase()), tokenNames: strs(cp.token_names), ask: cp.ask !== false };
  }
  if (Array.isArray(raw?.granted?.toolsets)) s.granted.toolsets = raw.granted.toolsets.filter((x: unknown) => typeof x === "string");

  const pg = raw?.pagination ?? {};
  if (typeof pg.enabled === "boolean") s.pagination.enabled = pg.enabled;
  if (Number.isInteger(pg.ttl_minutes) && pg.ttl_minutes >= 1 && pg.ttl_minutes <= 60) s.pagination.ttlMinutes = pg.ttl_minutes;
  else if (pg.ttl_minutes !== undefined) s.warnings.push("pagination.ttl_minutes must be a whole number from 1 to 60; default 10 used.");

  const r = raw?.remote ?? {};
  const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);
  const pos = (v: unknown) => (Number.isInteger(v) && (v as number) > 0 ? (v as number) : undefined);
  s.remote.publicUrl = str(r.public_url)?.replace(/\/+$/, "");
  s.remote.passwordHash = str(r.owner_password_hash);
  s.remote.ownerUsername = str(r.owner_username);
  if (Array.isArray(r.allowed_redirects)) {
    s.remote.allowedRedirects = r.allowed_redirects.filter((x: unknown) => typeof x === "string" && x.trim()).map((x: string) => x.trim());
  } else if (Array.isArray(r.allowed_redirect_uris)) {
    // Settings written by 0.14
    s.remote.allowedRedirects = r.allowed_redirect_uris.filter((x: unknown) => typeof x === "string");
  }
  if (r.allow_loopback_redirects === true && !s.remote.allowedRedirects.includes("loopback")) s.remote.allowedRedirects.push("loopback");
  for (const rule of s.remote.allowedRedirects) {
    if (!REDIRECT_PRESETS[rule] && !SPECIAL_REDIRECTS.includes(rule) && !/^[a-z][a-z0-9+.-]*:\/\//i.test(rule)) {
      s.warnings.push(`remote.allowed_redirects: "${rule}" is neither a preset (${[...Object.keys(REDIRECT_PRESETS), ...SPECIAL_REDIRECTS].join(", ")}) nor an address; ignored.`);
    }
  }
  s.remote.accessTokenSeconds = pos(r.access_token_seconds) ?? s.remote.accessTokenSeconds;
  s.remote.refreshTokenSeconds = pos(r.refresh_token_seconds) ?? s.remote.refreshTokenSeconds;
  if (Array.isArray(r.allowed_ips)) s.remote.allowedIps = r.allowed_ips.filter((x: unknown) => typeof x === "string");
  if (Number.isInteger(r.trust_proxy) && r.trust_proxy >= 0) s.remote.trustProxy = r.trust_proxy;
  s.remote.port = pos(r.port) ?? s.remote.port;
  s.remote.listenHost = str(r.listen_host) ?? s.remote.listenHost;
  s.remote.statePath = str(r.state_file) ?? s.remote.statePath;
  return s;
}

/** Changes the settings file (created if missing), keeping every other setting; mode 600. */
export function updateSettingsFile(path: string, mutate: (raw: any) => void) {
  let raw: any = {};
  if (existsSync(path)) raw = JSON.parse(readFileSync(path, "utf8"));
  mutate(raw);
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  writeFileSync(path, JSON.stringify(raw, null, 2) + "\n", { mode: 0o600 });
  chmodSync(path, 0o600);
}
