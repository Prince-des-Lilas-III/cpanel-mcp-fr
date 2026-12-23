// Management panel (remote mode): https://<server>/admin
//
// For the owner, not for the AI: protected by the owner password (same attempt limits as the consent page),
// session in a signed cookie (HttpOnly, Secure, SameSite=Strict, 30 min), a CSRF token in every form, no script.
// It changes the settings file (mode 600) and restarts the connector, lists and revokes connections, and updates
// the connector from its git repository: it first shows the new commits and the CHANGELOG lines, then installs
// exactly the version shown (fast-forward only), builds, and goes back to the previous version if the build fails.
// Turn it off with "admin_panel": false.
import { spawn } from "node:child_process";
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import express, { type Express, type Request, type Response } from "express";
import { REDIRECT_PRESETS, SPECIAL_REDIRECTS, updateSettingsFile } from "./settings.js";
import { TOOLSET_PRESETS } from "./toolsets.js";
import { credentials, esc, folderField, page, renderMarkdown, WORKSPACE_ICON } from "./ui.js";
import { isDenied } from "./config.js";

export interface AdminOptions {
  settingsPath: string;
  /** Folder of the connections file: the panel keeps its secret and the update status there (mode 600) */
  stateDir: string;
  appRoot: string;
  version: string;
  secure: boolean;
  checkOwner: (ip: string, username: string, password: string) => { ok: true } | { ok: false; wait?: number };
  /** Connector address shown in the top bar */
  host?: string;
  connections: () => { oauth: any[]; keys: any[]; manual_clients: any[] };
  revokeConnection: (idPrefix: string) => boolean;
  revokeKey: (name: string) => boolean;
  terminal?: { load(): { safeApproved: boolean; safeFor: string[]; grants: { clientId: string; until: number }[] }; revoke(): unknown };
  clientName: (id: string) => string;
  /** Restart the connector (default: Passenger tmp/restart.txt) */
  restart?: () => void;
  /** Home folder of the managed account, to check workspaces */
  home?: () => string;
  /** Blocked paths (deny list, connector's folders): never offered as working folders */
  deny?: string[];
}

/**
 * Folders of the home folder offered when choosing a working folder (3 levels, relative paths). Hidden folders,
 * dependencies and blocked paths are left out. Empty when the folder cannot be read (connector in another account).
 */
export function listFolders(home: string, deny: string[] = [], maxDepth = 3, max = 1500): string[] {
  const out: string[] = [];
  const walk = (rel: string, depth: number) => {
    let entries: import("node:fs").Dirent[];
    try { entries = readdirSync(rel ? join(home, rel) : home, { withFileTypes: true }); } catch { return; }
    for (const e of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (out.length >= max) return;
      if (!e.isDirectory() || e.name.startsWith(".") || e.name === "node_modules") continue;
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (isDenied(`${home}/${r}`.toLowerCase(), deny)) continue;
      out.push(r);
      if (depth < maxDepth) walk(r, depth + 1);
    }
  };
  walk("", 1);
  return out;
}

/** Value of a working folder as typed in the panel: relative to the home folder (an absolute path inside it is shortened). */
export function relFolder(v: string, home?: string): string {
  let w = String(v ?? "").trim().replace(/\/+$/, "");
  if (home && (w === home || w.startsWith(home + "/"))) w = w.slice(home.length).replace(/^\/+/, "");
  return w.replace(/^~\/?/, "");
}

const COOKIE = "cpmcp_admin";
const SESSION_SECONDS = 30 * 60;

function send(res: Response, status: number, html: string, extraHeaders: Record<string, string> = {}) {
  res
    .status(status)
    .set({
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Frame-Options": "DENY",
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
      ...extraHeaders,
    })
    .send(html);
}

// ---------------------------------------------------------------- update (git)

interface UpdateCheck {
  checked_at: string;
  branch: string;
  head: string;
  target: string;
  commits: string[];
  changelog: string[];
  dirty: string[];
  error?: string;
}
interface UpdateJob {
  state: "running" | "done" | "failed";
  from: string;
  to: string;
  started: string;
  finished?: string;
  steps: { step: string; ok: boolean; output: string }[];
}

function run(cmd: string, args: string[], cwd: string, timeoutMs = 300_000): Promise<{ code: number | null; out: string }> {
  return new Promise((resolve) => {
    const bin = dirname(process.execPath);
    const env = { HOME: process.env.HOME ?? "", PATH: `${bin}:${process.env.PATH ?? "/usr/bin:/bin"}`, LANG: "C.UTF-8", GIT_TERMINAL_PROMPT: "0" };
    const child = spawn(cmd, args, { cwd, env, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    const add = (c: Buffer) => { out = (out + c.toString("utf8")).slice(-20_000); };
    child.stdout.on("data", add);
    child.stderr.on("data", add);
    const timer = setTimeout(() => child.kill("SIGKILL"), timeoutMs);
    child.on("error", (e) => { clearTimeout(timer); resolve({ code: null, out: String(e.message) }); });
    child.on("close", (code) => { clearTimeout(timer); resolve({ code, out }); });
  });
}

/** Files rewritten by the install itself: put back before an update, never counted as changed by hand. */
const GENERATED = new Set(["package-lock.json"]);

const npmBin = () => {
  const p = join(dirname(process.execPath), "npm");
  return existsSync(p) ? p : "npm";
};

export class Updater {
  readonly checkPath: string;
  readonly jobPath: string;
  constructor(readonly appRoot: string, stateDir: string, readonly restart: () => void) {
    this.checkPath = join(stateDir, "update-check.json");
    this.jobPath = join(stateDir, "update-job.json");
  }
  isGit() {
    return existsSync(join(this.appRoot, ".git"));
  }
  private write(p: string, d: unknown) {
    mkdirSync(dirname(p), { recursive: true, mode: 0o700 });
    writeFileSync(p, JSON.stringify(d, null, 1), { mode: 0o600 });
  }
  private read<T>(p: string): T | undefined {
    try { return JSON.parse(readFileSync(p, "utf8")) as T; } catch { return undefined; }
  }
  lastCheck() { return this.read<UpdateCheck>(this.checkPath); }
  job() { return this.read<UpdateJob>(this.jobPath); }

  async check(): Promise<UpdateCheck> {
    const g = (...a: string[]) => run("git", a, this.appRoot, 120_000);
    const base: UpdateCheck = { checked_at: new Date().toISOString(), branch: "", head: "", target: "", commits: [], changelog: [], dirty: [] };
    const fetch = await g("fetch", "--quiet", "origin");
    if (fetch.code !== 0) { const r = { ...base, error: `git fetch failed: ${fetch.out.trim().slice(-500)}` }; this.write(this.checkPath, r); return r; }
    base.branch = (await g("rev-parse", "--abbrev-ref", "HEAD")).out.trim();
    base.head = (await g("rev-parse", "HEAD")).out.trim();
    const up = await g("rev-parse", "@{u}");
    if (up.code !== 0) { const r = { ...base, error: "This copy has no upstream branch (git clone of the official repository expected)." }; this.write(this.checkPath, r); return r; }
    base.target = up.out.trim();
    base.commits = (await g("log", "--format=%h %ad %s", "--date=short", "-n", "50", "HEAD..@{u}")).out.trim().split("\n").filter(Boolean);
    base.changelog = (await g("diff", "HEAD..@{u}", "--", "CHANGELOG.md")).out
      .split("\n").filter((l) => l.startsWith("+") && !l.startsWith("+++")).map((l) => l.slice(1)).slice(0, 120);
    // package-lock.json is rewritten by npm install itself (other npm version): not a change made by hand.
    base.dirty = (await g("status", "--porcelain", "--untracked-files=no")).out.trim().split("\n").filter(Boolean)
      .filter((l) => !GENERATED.has(l.trim().split(/\s+/).slice(1).join(" ")));
    this.write(this.checkPath, base);
    return base;
  }

  /** Installs the version shown by the last check, exactly. Returns an error message, or undefined once started. */
  apply(target: string): string | undefined {
    const c = this.lastCheck();
    if (!c || c.error || !c.target) return "Check for updates first.";
    if (target !== c.target) return "The version to install is not the one shown: check again.";
    if (c.head === c.target) return "Already up to date.";
    if (c.dirty.length) return "Files of the connector were changed by hand: update refused (see the list).";
    if (this.job()?.state === "running") return "An update is already running.";
    const job: UpdateJob = { state: "running", from: c.head, to: c.target, started: new Date().toISOString(), steps: [] };
    this.write(this.jobPath, job);
    void this.runJob(job);
    return undefined;
  }

  private async runJob(job: UpdateJob) {
    const step = async (name: string, cmd: string, args: string[]) => {
      const r = await run(cmd, args, this.appRoot);
      job.steps.push({ step: name, ok: r.code === 0, output: r.out.trim().slice(-3000) });
      this.write(this.jobPath, job);
      return r.code === 0;
    };
    const ok =
      (await step("git: same commit as shown?", "git", ["merge-base", "--is-ancestor", "HEAD", job.to])) &&
      (await step("git: put back the files npm rewrites", "git", ["checkout", "--", ...GENERATED])) &&
      (await step("git: install the version", "git", ["merge", "--ff-only", job.to])) &&
      (await step("npm install", npmBin(), ["install", "--include=dev", "--no-audit", "--no-fund", "--loglevel=error"])) &&
      (await step("build", npmBin(), ["run", "build", "--silent"]));
    if (!ok) {
      // Back to the previous version (code of the connector only), rebuilt.
      if (job.steps.some((s) => s.step === "git: install the version" && s.ok)) {
        await step("back to the previous version", "git", ["reset", "--hard", job.from]);
        await step("npm install (previous version)", npmBin(), ["install", "--include=dev", "--no-audit", "--no-fund", "--loglevel=error"]);
        await step("build (previous version)", npmBin(), ["run", "build", "--silent"]);
      }
      job.state = "failed";
    } else {
      job.state = "done";
    }
    job.finished = new Date().toISOString();
    this.write(this.jobPath, job);
    if (ok) {
      // The check shown is now the installed version: installing it again is refused.
      const c = this.lastCheck();
      if (c && c.target === job.to) this.write(this.checkPath, { ...c, head: job.to, commits: [], changelog: [] });
      this.restart();
    }
  }
}

// ---------------------------------------------------------------- session

class Sessions {
  private secret: Buffer;
  constructor(stateDir: string) {
    const p = join(stateDir, "admin-secret");
    try {
      this.secret = Buffer.from(readFileSync(p, "utf8").trim(), "hex");
      if (this.secret.length < 32) throw new Error("short");
    } catch {
      this.secret = randomBytes(32);
      mkdirSync(stateDir, { recursive: true, mode: 0o700 });
      writeFileSync(p, this.secret.toString("hex"), { mode: 0o600 });
    }
  }
  private sign(s: string) {
    return createHmac("sha256", this.secret).update(s).digest("base64url");
  }
  issue(): string {
    const exp = Math.floor(Date.now() / 1000) + SESSION_SECONDS;
    const nonce = randomBytes(16).toString("base64url");
    return `${exp}.${nonce}.${this.sign(`${exp}.${nonce}`)}`;
  }
  /** nonce of a valid session, or undefined */
  check(value?: string): string | undefined {
    if (!value) return undefined;
    const [exp, nonce, sig] = value.split(".");
    if (!exp || !nonce || !sig) return undefined;
    const want = Buffer.from(this.sign(`${exp}.${nonce}`));
    const got = Buffer.from(sig);
    if (want.length !== got.length || !timingSafeEqual(want, got)) return undefined;
    if (Number(exp) < Date.now() / 1000) return undefined;
    return nonce;
  }
  csrf(nonce: string) {
    return this.sign(`csrf.${nonce}`).slice(0, 32);
  }
}

function cookieOf(req: Request, name: string): string | undefined {
  for (const part of String(req.headers.cookie ?? "").split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return v.join("=");
  }
  return undefined;
}

// ---------------------------------------------------------------- settings form

const PRESET_NAMES = [...Object.keys(REDIRECT_PRESETS), ...SPECIAL_REDIRECTS];
const IP_RE = /^(\d{1,3}(\.\d{1,3}){3}(\/\d{1,2})?|[0-9a-f:]+(\/\d{1,3})?)$/i;
const ADDR_RE = /^[a-z][a-z0-9+.-]*:\/\/\S+$/i;

function readRaw(path: string): any {
  try { return JSON.parse(readFileSync(path, "utf8")); } catch { return {}; }
}

function lines(v: unknown): string[] {
  return String(v ?? "").split(/[\r\n,]+/).map((x) => x.trim()).filter(Boolean);
}
function list(v: unknown): string[] {
  return Array.isArray(v) ? v.map(String) : v === undefined ? [] : [String(v)];
}
function int(v: unknown, lo: number, hi: number, label: string, errors: string[]): number {
  const n = Number(v);
  if (!Number.isInteger(n) || n < lo || n > hi) { errors.push(`${label} : nombre entier de ${lo} à ${hi}.`); return lo; }
  return n;
}

/** Checks a workspace typed in the panel: empty, or a folder inside the home folder, without "..". */
export function workspaceProblem(v: string, home?: string): string | undefined {
  const w = v.trim();
  if (!w) return undefined;
  if (w.length > 300 || /[\x00-\x1f]/.test(w)) return "Dossier de travail : 300 caractères au plus, sur une ligne.";
  if (w.split("/").includes("..")) return "Dossier de travail : « .. » n'est pas accepté.";
  if (w.startsWith("/") && home && w.replace(/\/+$/, "") !== home && !w.startsWith(home + "/")) return `Dossier de travail : il doit être dans ton dossier personnel (${home}).`;
  return undefined;
}

export const CONNECTION_ID_RE = /^[A-Za-z0-9_:.@-]{1,120}$/;
const TRI = (v: unknown): boolean | undefined => (v === "on" ? true : v === "off" ? false : undefined);

/** Applies the form of one connection to the raw settings; returns errors (nothing written when there are some). */
export function applyConnectionForm(raw: any, id: string, body: any, home?: string): string[] {
  const errors: string[] = [];
  if (!CONNECTION_ID_RE.test(id)) return ["Connexion inconnue."];
  if (body.reset === "1") {
    if (raw.connections) delete raw.connections[id];
    if (raw.connections && !Object.keys(raw.connections).length) delete raw.connections;
    return [];
  }
  const label = String(body.label ?? "").trim();
  if (label.length > 80) errors.push("Nom : 80 caractères au plus.");
  const ws = relFolder(String(body.workspace ?? ""), home);
  const wp = workspaceProblem(ws, home);
  if (wp) errors.push(wp);
  const disabled = lines(body.disabled_tools);
  for (const d of disabled) if (!/^[a-z0-9_]{3,80}$/.test(d)) errors.push(`Nom d'outil invalide : ${d}`);
  const toolsets = list(body.toolsets).filter((x) => TOOLSET_PRESETS[x]);
  let timeout: number | undefined;
  if (String(body.terminal_timeout ?? "").trim()) timeout = int(body.terminal_timeout, 5, 600, "Délai du terminal (secondes)", errors);
  if (errors.length) return errors;
  const c: any = {};
  if (label) c.label = label;
  if (ws) c.workspace = ws.replace(/\/+$/, "");
  if (toolsets.length) c.toolsets = toolsets;
  if (disabled.length) c.disabled_tools = disabled;
  for (const k of ["write", "terminal", "pagination"]) { const v = TRI(body[k]); if (v !== undefined) c[k] = v; }
  if (timeout !== undefined) c.terminal_timeout_seconds = timeout;
  raw.connections = raw.connections && typeof raw.connections === "object" ? raw.connections : {};
  raw.connections[id] = c;
  return [];
}

/** Applies the form to the raw settings; returns errors (nothing written when there are some). */
export function applySettingsForm(raw: any, body: any, home?: string): string[] {
  const errors: string[] = [];
  const redirects = list(body.redirects).filter((x) => PRESET_NAMES.includes(x));
  const extra = lines(body.redirects_extra);
  for (const e of extra) if (!ADDR_RE.test(e)) errors.push(`Adresse de retour invalide : ${e}`);
  if (!redirects.length && !extra.length) errors.push("Choisis au moins un assistant autorisé.");
  const ips = lines(body.allowed_ips);
  if (String(body.owner_username ?? "").trim().length > 120 || /\s/.test(String(body.owner_username ?? "").trim())) errors.push("Nom d'utilisateur : sans espace, 120 caractères au plus.");
  for (const ip of ips) if (!IP_RE.test(ip)) errors.push(`Adresse IP invalide : ${ip}`);
  const access = int(body.access_minutes, 5, 1440, "Durée du jeton d'accès (minutes)", errors);
  const refresh = int(body.refresh_days, 1, 365, "Durée de la connexion (jours)", errors);
  const toolsets = list(body.toolsets).filter((x) => TOOLSET_PRESETS[x]);
  const tTimeout = int(body.terminal_timeout, 5, 600, "Délai du terminal (secondes)", errors);
  const tOut = int(body.terminal_output, 4, 512, "Sortie du terminal (Ko)", errors);
  const pgTtl = int(body.pagination_ttl, 1, 60, "Conservation des pages (minutes)", errors);
  const ws = relFolder(String(body.workspace ?? ""), home);
  const wsProblem = workspaceProblem(ws, home);
  if (wsProblem) errors.push(wsProblem);
  if (errors.length) return errors;
  if (ws) raw.workspace = ws;
  else delete raw.workspace;
  raw.remote = raw.remote ?? {};
  raw.remote.allowed_redirects = [...redirects, ...extra];
  delete raw.remote.allowed_redirect_uris;
  delete raw.remote.allow_loopback_redirects;
  raw.remote.allowed_ips = ips;
  const ou = String(body.owner_username ?? "").trim();
  if (ou) raw.remote.owner_username = ou;
  else delete raw.remote.owner_username;
  raw.remote.access_token_seconds = access * 60;
  raw.remote.refresh_token_seconds = refresh * 86400;
  if (toolsets.length) raw.toolsets = toolsets;
  else delete raw.toolsets;
  raw.terminal = { ...(raw.terminal ?? {}), enabled: body.terminal_enabled === "on", timeout_seconds: tTimeout, max_output_kb: tOut };
  raw.connector_protection = { ...(raw.connector_protection ?? {}), ask: body.connector_ask === "on" };
  raw.write = { ...(raw.write ?? {}), enabled: body.write_enabled === "on" };
  raw.pagination = { ...(raw.pagination ?? {}), enabled: body.pagination_enabled === "on", ttl_minutes: pgTtl };
  return [];
}

// ---------------------------------------------------------------- pages

export function mountAdmin(app: Express, o: AdminOptions) {
  const sessions = new Sessions(o.stateDir);
  const restart =
    o.restart ??
    (() => {
      // Passenger restarts the application at the next request when tmp/restart.txt changes.
      mkdirSync(join(o.appRoot, "tmp"), { recursive: true });
      writeFileSync(join(o.appRoot, "tmp", "restart.txt"), new Date().toISOString());
    });
  const updater = new Updater(o.appRoot, o.stateDir, restart);
  const form = express.urlencoded({ extended: false, limit: "16kb" });
  const cookieFlags = `Path=/admin; HttpOnly; SameSite=Strict${o.secure ? "; Secure" : ""}`;

  const NAV: [string, string][] = [["/admin", "Tableau de bord"], ["/admin/settings", "Réglages"], ["/admin/connections", "Connexions"], ["/admin/update", "Mise à jour"]];
  const layout = (title: string, body: string, csrf?: string, extraHead = "", current = "") =>
    page({
      title, host: o.host, head: extraHead,
      nav: csrf
        ? `<nav>${NAV.map(([href, label]) => `<a href="${href}"${href === current ? ' class="on"' : ""}>${label}</a>`).join("")}
<div class="sep"></div><form method="post" action="/admin/logout"><input type="hidden" name="csrf" value="${esc(csrf)}"><button type="submit">Se déconnecter</button></form></nav>`
        : undefined,
    }, `<h1>${esc(title)}</h1>${body}`);

  const loginPage = (error?: string, username = "") =>
    page({ title: "Panneau de gestion", host: o.host, width: "narrow" }, `<h1>Panneau de gestion</h1><div class="card"><div class="head">Connexion du propriétaire</div><div class="body">
<p class="muted" style="margin-top:0">Réservé au propriétaire du connecteur. Une IA ne doit jamais te demander ces identifiants.</p>
${error ? `<p class="err">${esc(error)}</p>` : ""}
<form method="post" action="/admin/login" autocomplete="on">
${credentials(username)}
<div class="actions"><button type="submit" class="wide">Se connecter</button></div>
</form></div></div>`);

  /** Valid session → its CSRF token (and a renewed cookie); otherwise answers with the login page. */
  const guard = (req: Request, res: Response, post = false): string | undefined => {
    const nonce = sessions.check(cookieOf(req, COOKIE));
    if (!nonce) { send(res, post ? 403 : 200, loginPage(post ? "Session expirée : reconnecte-toi." : undefined)); return undefined; }
    const csrf = sessions.csrf(nonce);
    if (post) {
      const got = Buffer.from(String(req.body?.csrf ?? ""));
      const want = Buffer.from(csrf);
      if (got.length !== want.length || !timingSafeEqual(got, want)) { send(res, 403, layout("Refusé", `<p class="err">Formulaire invalide ou trop ancien. Recharge la page.</p>`, csrf)); return undefined; }
    }
    return csrf;
  };
  const hidden = (csrf: string) => `<input type="hidden" name="csrf" value="${esc(csrf)}">`;

  app.post("/admin/login", form, (req, res) => {
    const r = o.checkOwner(req.ip ?? "?", String(req.body?.username ?? ""), String(req.body?.password ?? ""));
    if (!r.ok) {
      send(res, r.wait ? 429 : 401, loginPage(r.wait ? `Trop d'essais. Réessaie dans ${Math.ceil(r.wait / 60)} minute(s).` : "Utilisateur ou mot de passe incorrect.", String(req.body?.username ?? "")));
      return;
    }
    res.setHeader("Set-Cookie", `${COOKIE}=${sessions.issue()}; Max-Age=${SESSION_SECONDS}; ${cookieFlags}`);
    res.redirect(303, "/admin");
  });

  app.post("/admin/logout", form, (req, res) => {
    if (!guard(req, res, true)) return;
    res.setHeader("Set-Cookie", `${COOKIE}=; Max-Age=0; ${cookieFlags}`);
    res.redirect(303, "/admin");
  });

  app.get("/admin", (req, res) => {
    const csrf = guard(req, res);
    if (!csrf) return;
    const raw = readRaw(o.settingsPath);
    const c = o.connections();
    const t = o.terminal?.load();
    const job = updater.job();
    send(res, 200, layout("Tableau de bord", `
<div class="card"><div class="head">État du connecteur</div><div class="body"><dl class="facts">
<dt>Version installée</dt><dd><strong>${esc(o.version)}</strong> · Node.js ${esc(process.version)} · en marche depuis ${Math.round(process.uptime() / 60)} min</dd>
<dt>Assistants autorisés</dt><dd>${esc((raw.remote?.allowed_redirects ?? ["claude"]).join(", "))}</dd>
<dt>Profil d'outils</dt><dd>${esc(raw.toolsets?.join(", ") ?? "tous les outils")}</dd>
<dt>Outils d'écriture</dt><dd>${raw.write?.enabled ? "activés" : "désactivés"}</dd>
<dt>Terminal</dt><dd>${raw.terminal?.enabled ? "activé" : "désactivé"}${t ? ` · durées en cours : ${t.grants.filter((g) => g.until > Date.now()).length} · lecture sans risque : ${t.safeApproved ? "accordée à tous" : t.safeFor.length ? `accordée à ${t.safeFor.length} connexion(s)` : "demandée la 1re fois"}` : ""}</dd>
<dt>Connexions</dt><dd>${c.oauth.length} assistant(s), ${c.keys.length} clé(s) fixe(s)</dd>
${job ? `<dt>Dernière mise à jour</dt><dd>${esc(job.state === "done" ? "réussie" : job.state === "failed" ? "échouée (version précédente remise)" : "en cours")} (${esc(job.started)})</dd>` : ""}
</dl></div></div>
<form method="post" action="/admin/restart">${hidden(csrf)}<button type="submit" class="secondary">Redémarrer le connecteur</button></form>`, csrf, "", "/admin"));
  });

  app.post("/admin/restart", form, (req, res) => {
    const csrf = guard(req, res, true);
    if (!csrf) return;
    restart();
    send(res, 200, layout("Redémarrage demandé", `<div class="ok"><p>Le connecteur redémarre à la prochaine requête (quelques secondes).</p><p><a href="/admin">Retour</a></p></div>`, csrf));
  });

  // --- settings
  const homeOf = () => o.home?.() ?? "~";
  const folders = () => (o.home ? listFolders(o.home(), o.deny ?? []) : []);
  const settingsPage = (csrf: string, raw: any, errors: string[] = [], saved = false) => {
    const redirects: string[] = raw.remote?.allowed_redirects ?? ["claude"];
    const extra = redirects.filter((r) => !PRESET_NAMES.includes(r));
    const chk = (on: boolean) => (on ? " checked" : "");
    const ts: string[] = raw.toolsets ?? [];
    return layout("Réglages", `
${saved ? `<div class="ok"><p>Enregistré. Le connecteur redémarre pour appliquer les réglages.</p></div>` : ""}
${errors.length ? `<div class="warn">${errors.map((e) => `<p class="err">${esc(e)}</p>`).join("")}</div>` : ""}
<form method="post" action="/admin/settings">${hidden(csrf)}
<fieldset><legend>Assistants autorisés</legend>
${PRESET_NAMES.map((p) => `<label class="check"><input type="checkbox" name="redirects" value="${p}"${chk(redirects.includes(p))}> ${p}${p === "all" ? " — tout assistant : seul ton mot de passe arrête un inconnu" : p === "loopback" ? " — programmes sur ton ordinateur" : ""}</label>`).join("")}
<label>Autres adresses de retour (une par ligne)<textarea name="redirects_extra" rows="2">${esc(extra.join("\n"))}</textarea></label></fieldset>
<fieldset><legend>Accès</legend>
<label for="ou">Nom d'utilisateur du propriétaire</label><input id="ou" type="text" name="owner_username" value="${esc(raw.remote?.owner_username ?? "")}" placeholder="${esc(o.host ? o.host.split(":")[0] : "")}" autocomplete="off">
<p class="muted">Demandé avec le mot de passe sur toutes les pages protégées. Vide = l'adresse du connecteur.</p>
<label>Adresses IP autorisées pour les assistants (une par ligne, vide = toutes)<textarea name="allowed_ips" rows="2">${esc((raw.remote?.allowed_ips ?? []).join("\n"))}</textarea></label>
<label>Durée du jeton d'accès (minutes) <input type="number" name="access_minutes" min="5" max="1440" value="${Math.round((raw.remote?.access_token_seconds ?? 3600) / 60)}"></label>
<label>Durée d'une connexion sans utilisation (jours) <input type="number" name="refresh_days" min="1" max="365" value="${Math.round((raw.remote?.refresh_token_seconds ?? 30 * 86400) / 86400)}"></label></fieldset>
<fieldset><legend>Outils proposés à l'IA</legend><p>Aucun profil coché = tous les outils.</p>
${Object.keys(TOOLSET_PRESETS).map((p) => `<label class="check"><input type="checkbox" name="toolsets" value="${p}"${chk(ts.includes(p))}> ${p}</label>`).join("")}
<label class="check"><input type="checkbox" name="pagination_enabled"${chk(raw.pagination?.enabled !== false)}> Couper les longs résultats en pages</label>
<label>Conservation des pages (minutes) <input type="number" name="pagination_ttl" min="1" max="60" value="${raw.pagination?.ttl_minutes ?? 10}"></label></fieldset>
<fieldset><legend>Dossier de travail par défaut</legend>
<label for="ws">Dossier où les IA peuvent voir et modifier des fichiers</label>
${folderField({ name: "workspace", id: "ws", value: relFolder(raw.workspace ?? "", homeOf()), root: homeOf(), folders: folders(), placeholder: "vide = tout le dossier personnel" })}
<p class="muted">Fait partie de l'espace de travail de chaque IA, avec ses droits et ses règles. Une IA peut avoir son propre dossier (Connexions, icône <em>espace de travail</em>). L'IA connaît son chemin absolu (<code>workspace_info_get</code>).</p></fieldset>
<fieldset><legend>Outils d'écriture (v2)</legend>
<label class="check"><input type="checkbox" name="write_enabled"${chk(raw.write?.enabled === true)}> Proposer les outils qui modifient le compte (chaque action demande ton accord sur une page protégée par ton mot de passe ; tout est noté dans l'historique)</label></fieldset>
<fieldset><legend>Terminal</legend>
<label class="check"><input type="checkbox" name="terminal_enabled"${chk(raw.terminal?.enabled === true)}> Activer le terminal (chaque commande demande ton accord sur une page protégée par ton mot de passe)</label>
<label>Délai maximal d'une commande (secondes) <input type="number" name="terminal_timeout" min="5" max="600" value="${raw.terminal?.timeout_seconds ?? 60}"></label>
<label>Sortie maximale (Ko) <input type="number" name="terminal_output" min="4" max="512" value="${raw.terminal?.max_output_kb ?? 64}"></label></fieldset>
<fieldset><legend>Protection du connecteur</legend>
<label class="check"><input type="checkbox" name="connector_ask"${chk(raw.connector_protection?.ask !== false)}> Me demander pour une action qui touche le connecteur (décoché : toujours refusée)</label></fieldset>
<p>Non modifiables ici : le jeton d'API de l'hébergement et le mot de passe du propriétaire (commande <code>remote-setup</code> dans le Terminal).</p>
<p><button type="submit">Enregistrer et redémarrer</button></p></form>`, csrf);
  };

  app.get("/admin/settings", (req, res) => {
    const csrf = guard(req, res);
    if (!csrf) return;
    send(res, 200, settingsPage(csrf, readRaw(o.settingsPath)));
  });

  app.post("/admin/settings", form, (req, res) => {
    const csrf = guard(req, res, true);
    if (!csrf) return;
    const raw = readRaw(o.settingsPath);
    if (typeof req.body?.browse === "string") {
      // A folder was clicked: show the form again with that folder, nothing saved.
      const view = JSON.parse(JSON.stringify(raw));
      applySettingsForm(view, { ...req.body, workspace: req.body.browse }, o.home?.());
      view.workspace = relFolder(req.body.browse, o.home?.());
      send(res, 200, settingsPage(csrf, view));
      return;
    }
    const errors = applySettingsForm(raw, req.body ?? {}, o.home?.());
    if (errors.length) { send(res, 400, settingsPage(csrf, readRaw(o.settingsPath), errors)); return; }
    updateSettingsFile(o.settingsPath, (r) => { Object.keys(r).forEach((k) => delete r[k]); Object.assign(r, raw); });
    restart();
    send(res, 200, settingsPage(csrf, raw, [], true));
  });

  // --- connections
  app.get("/admin/connections", (req, res) => {
    const csrf = guard(req, res);
    if (!csrf) return;
    const c = o.connections();
    const t = o.terminal?.load();
    const conns = readRaw(o.settingsPath).connections ?? {};
    const own = (id: string): any => (id ? conns[id] : undefined);
    const setLink = (id: string, name: string) => {
      if (!id || !CONNECTION_ID_RE.test(id)) return "—";
      const tip = `Espace de travail de ${name}${own(id) ? " (réglages propres)" : " (réglages généraux)"}`;
      return `<a class="icon-link" href="/admin/connections/settings?client=${encodeURIComponent(id)}" title="${esc(tip)}" aria-label="${esc(tip)}">${WORKSPACE_ICON}${own(id) ? '<span class="dot"></span>' : ""}</a>`;
    };
    const btn = (field: string, value: string, label = "Retirer") =>
      `<form method="post" action="/admin/connections/revoke">${hidden(csrf)}<input type="hidden" name="${field}" value="${esc(value)}"><button type="submit">${label}</button></form>`;
    send(res, 200, layout("Connexions", `
<h2>Assistants connectés</h2>
${c.oauth.length ? `<table><tr><th>Assistant</th><th>Retour</th><th>Autorisé le</th><th>Dernière utilisation</th><th>Espace de travail</th><th></th></tr>
${c.oauth.map((x) => `<tr><td>${esc(own(x.client_id)?.label ?? x.client)}</td><td>${esc(x.redirect)}</td><td>${esc(x.authorized_at)}</td><td>${esc(x.last_used_at ?? "—")}</td><td>${setLink(x.client_id, own(x.client_id)?.label ?? x.client)}</td><td>${btn("connection", x.id)}</td></tr>`).join("")}</table>` : "<p>Aucun.</p>"}
<p class="muted">L'icône <span style="display:inline-block;width:18px;height:18px;vertical-align:-4px">${WORKSPACE_ICON}</span> ouvre l'espace de travail de l'assistant : son dossier, ses droits et ses règles. Un point orange signale des réglages propres.</p>
<h2>Clés fixes</h2>
${c.keys.length ? `<table><tr><th>Nom</th><th>Créée le</th><th>Expire le</th><th>Dernière utilisation</th><th>Espace de travail</th><th></th></tr>
${c.keys.map((k) => `<tr><td>${esc(k.name)}</td><td>${esc(k.created_at)}</td><td>${esc(k.expires_at)}</td><td>${esc(k.last_used_at ?? "—")}</td><td>${setLink(`key:${k.name}`, own(`key:${k.name}`)?.label ?? k.name)}</td><td>${btn("key", k.name)}</td></tr>`).join("")}</table>` : "<p>Aucune.</p>"}
${t ? `<h2>Terminal</h2><p>Lecture sans risque : ${t.safeApproved ? "accordée à tous (ancien réglage)" : t.safeFor.length ? `accordée à ${t.safeFor.map((id) => esc(o.clientName(id))).join(", ")}` : "demandée la 1re fois"}.</p>
${t.grants.filter((g) => g.until > Date.now()).map((g) => `<p>${esc(o.clientName(g.clientId))} : libre jusqu'à ${esc(new Date(g.until).toISOString())}</p>`).join("")}
${btn("terminal", "all", "Retirer toutes les autorisations du terminal")}` : ""}
<h2>Tout couper</h2>${btn("connection", "all", "Déconnecter tous les assistants")}`, csrf));
  });

  // --- settings of one connection
  const knownClient = (id: string) => {
    const c = o.connections();
    return c.oauth.some((x) => x.client_id === id) || c.keys.some((k) => `key:${k.name}` === id) || c.manual_clients.some((m) => m.client_id === id) || !!readRaw(o.settingsPath).connections?.[id];
  };
  const connName = (id: string) => (id.startsWith("key:") ? `Clé fixe « ${id.slice(4)} »` : o.clientName(id));
  /** The form of a connection as sent (to show it again after a folder click, nothing saved). */
  const formView = (b: any): any => {
    const c: any = {};
    if (String(b.label ?? "").trim()) c.label = String(b.label).trim();
    const ws = relFolder(String(b.browse ?? b.workspace ?? ""), o.home?.());
    if (ws) c.workspace = ws;
    const sets = list(b.toolsets).filter((x) => TOOLSET_PRESETS[x]);
    if (sets.length) c.toolsets = sets;
    const dis = lines(b.disabled_tools);
    if (dis.length) c.disabled_tools = dis;
    for (const k of ["write", "terminal", "pagination"]) { const v = TRI(b[k]); if (v !== undefined) c[k] = v; }
    if (/^\d+$/.test(String(b.terminal_timeout ?? "").trim())) c.terminal_timeout_seconds = Number(b.terminal_timeout);
    return c;
  };
  const connectionPage = (csrf: string, id: string, raw: any, errors: string[] = [], saved = false, view?: any) => {
    const c = view ?? raw.connections?.[id] ?? {};
    const name = c.label ?? connName(id);
    const tri = (n: string, v: boolean | undefined, general: boolean) =>
      `<select name="${n}"><option value=""${v === undefined ? " selected" : ""}>Réglage général (${general ? "oui" : "non"})</option><option value="on"${v === true ? " selected" : ""}>Oui</option><option value="off"${v === false ? " selected" : ""}>Non</option></select>`;
    const sets: string[] = c.toolsets ?? [];
    const general = raw.workspace ? relFolder(raw.workspace, o.home?.()) : "";
    return layout(`Espace de travail`, `
${saved ? `<div class="ok"><p>Enregistré. Le connecteur redémarre : cet espace de travail s'applique à la prochaine demande de l'assistant.</p></div>` : ""}
${view ? `<div class="note"><p>Dossier choisi : pense à <strong>enregistrer</strong>.</p></div>` : ""}
${errors.length ? `<div class="warn">${errors.map((e) => `<p class="err">${esc(e)}</p>`).join("")}</div>` : ""}
<p><strong>${esc(name)}</strong> <span class="muted">(${esc(connName(id) === id ? id : `${connName(id)} · ${id}`)})</span></p>
<p>L'espace de travail d'un assistant, c'est <strong>son dossier de travail, ses droits et ses règles</strong>. Un champ vide reprend le réglage général.</p>
<form method="post" action="/admin/connections/settings">${hidden(csrf)}<input type="hidden" name="client" value="${esc(id)}">
<fieldset><legend>Assistant</legend>
<label>Nom affiché <input type="text" name="label" maxlength="80" value="${esc(c.label ?? "")}" placeholder="${esc(connName(id))}"></label></fieldset>
<fieldset><legend>Dossier de travail</legend>
<label for="cws">Dossier où cet assistant peut voir et modifier des fichiers</label>
${folderField({ name: "workspace", id: "cws", value: c.workspace ?? "", root: homeOf(), folders: folders(), placeholder: general ? `vide = réglage général (${general})` : "vide = tout le dossier personnel" })}
<p class="muted">Tape le début du chemin pour voir les dossiers proposés, ou clique un dossier dans la liste pour l'ouvrir.</p></fieldset>
<fieldset><legend>Droits</legend>
<p>Profils d'outils (aucun coché = ceux du réglage général) :</p>
${Object.keys(TOOLSET_PRESETS).map((k) => `<label class="check"><input type="checkbox" name="toolsets" value="${esc(k)}"${sets.includes(k) ? " checked" : ""}> ${esc(k)}</label>`).join("")}
<label>Outils d'écriture ${tri("write", c.write, raw.write?.enabled === true)}</label>
<label>Terminal ${tri("terminal", c.terminal, raw.terminal?.enabled === true)}</label>
<label>Outils à ne jamais proposer à cet assistant (un nom par ligne)<textarea name="disabled_tools" rows="3">${esc((c.disabled_tools ?? []).join("\n"))}</textarea></label></fieldset>
<fieldset><legend>Règles</legend>
<label>Découpage des longs résultats en pages ${tri("pagination", c.pagination, raw.pagination?.enabled !== false)}</label>
<label>Délai maximal d'une commande (secondes) <input type="number" name="terminal_timeout" min="5" max="600" value="${c.terminal_timeout_seconds ?? ""}" placeholder="${raw.terminal?.timeout_seconds ?? 60}"></label>
<p style="margin-top:1rem"><strong>Toujours appliquées :</strong></p>
<ul class="rules">
<li>Les outils de fichiers ne sortent pas du dossier de travail ; les chemins relatifs partent de là.</li>
<li>Chaque modification du compte demande ton accord sur une page protégée par ton mot de passe, et va dans l'historique.</li>
<li>Terminal : une commande sans risque est demandée la 1<sup>re</sup> fois pour cet assistant ; une autre est demandée, ou libre pendant la durée que tu choisis ; une commande qui peut sortir du dossier, ou qui touche le connecteur, est demandée à chaque fois.</li>
<li>Fichiers sensibles (clés, mots de passe, dossier du connecteur) jamais lisibles ; secrets masqués dans les réponses.</li>
</ul></fieldset>
<div class="actions"><button type="submit">Enregistrer</button> <button type="submit" name="reset" value="1" class="secondary" formnovalidate>Revenir aux réglages généraux</button></div>
</form>
<p><a href="/admin/connections">Retour aux connexions</a></p>`, csrf);
  };

  app.get("/admin/connections/settings", (req, res) => {
    const csrf = guard(req, res);
    if (!csrf) return;
    const id = String(req.query.client ?? "");
    if (!CONNECTION_ID_RE.test(id) || !knownClient(id)) { send(res, 404, layout("Connexion introuvable", `<div class="warn"><p>Connexion introuvable.</p><p><a href="/admin/connections">Retour</a></p></div>`, csrf)); return; }
    send(res, 200, connectionPage(csrf, id, readRaw(o.settingsPath)));
  });

  app.post("/admin/connections/settings", form, (req, res) => {
    const csrf = guard(req, res, true);
    if (!csrf) return;
    const id = String(req.body?.client ?? "");
    if (!CONNECTION_ID_RE.test(id) || !knownClient(id)) { send(res, 404, layout("Connexion introuvable", `<div class="warn"><p>Connexion introuvable.</p></div>`, csrf)); return; }
    const raw = readRaw(o.settingsPath);
    if (typeof req.body?.browse === "string") { send(res, 200, connectionPage(csrf, id, raw, [], false, formView(req.body))); return; }
    const errors = applyConnectionForm(raw, id, req.body ?? {}, o.home?.());
    if (errors.length) { send(res, 400, connectionPage(csrf, id, readRaw(o.settingsPath), errors)); return; }
    updateSettingsFile(o.settingsPath, (r) => { Object.keys(r).forEach((k) => delete r[k]); Object.assign(r, raw); });
    restart();
    send(res, 200, connectionPage(csrf, id, raw, [], true));
  });

  app.post("/admin/connections/revoke", form, (req, res) => {
    const csrf = guard(req, res, true);
    if (!csrf) return;
    const b = req.body ?? {};
    let msg = "Rien à retirer.";
    if (b.terminal === "all" && o.terminal) { o.terminal.revoke(); msg = "Autorisations du terminal retirées."; }
    else if (b.connection === "all") { const ids = o.connections().oauth.map((x) => x.id); ids.forEach((id) => o.revokeConnection(id)); msg = `${ids.length} assistant(s) déconnecté(s).`; }
    else if (typeof b.connection === "string" && /^[A-Za-z0-9_-]{4,64}$/.test(b.connection)) msg = o.revokeConnection(b.connection) ? "Assistant déconnecté." : "Connexion introuvable.";
    else if (typeof b.key === "string" && b.key.length <= 100) msg = o.revokeKey(b.key) ? "Clé retirée." : "Clé introuvable.";
    send(res, 200, layout("Connexions", `<div class="ok"><p>${esc(msg)}</p><p><a href="/admin/connections">Retour</a></p></div>`, csrf));
  });

  // --- update
  const updatePage = (csrf: string, error?: string) => {
    if (!updater.isGit()) {
      return layout("Mise à jour", `<div class="warn"><p>Ce connecteur n'a pas été installé avec <code>git clone</code> : mise à jour automatique impossible.</p></div>`, csrf);
    }
    const job = updater.job();
    const c = updater.lastCheck();
    const running = job?.state === "running";
    const jobBox = job
      ? `<div class="${job.state === "failed" ? "danger" : job.state === "done" ? "ok" : "note"}"><p><strong>${job.state === "running" ? "Mise à jour en cours…" : job.state === "done" ? "Mise à jour installée : le connecteur redémarre." : "Échec : la version précédente a été remise."}</strong>
${esc(job.from.slice(0, 7))} → ${esc(job.to.slice(0, 7))}, commencée ${esc(job.started)}</p>
${job.steps.map((s) => `<p>${s.ok ? "✓" : "✗"} ${esc(s.step)}</p>${s.ok ? "" : `<pre>${esc(s.output)}</pre>`}`).join("")}</div>`
      : "";
    const checkBox = c
      ? c.error
        ? `<div class="warn"><p class="err">${esc(c.error)}</p></div>`
        : c.head === c.target
          ? `<div class="ok"><p>À jour (${esc(c.head.slice(0, 7))}, vérifié ${esc(c.checked_at)}).</p></div>`
          : `<div class="card" style="margin-top:1.2rem"><div class="head">Version disponible</div><div class="body"><p style="margin-top:0"><strong>${c.commits.length} changement(s) disponible(s)</strong> : ${esc(c.head.slice(0, 7))} → ${esc(c.target.slice(0, 7))} (branche ${esc(c.branch)}, vérifié ${esc(c.checked_at)})</p>
<pre>${esc(c.commits.join("\n"))}</pre>${c.changelog.length ? `<h2>Nouveautés</h2>${renderMarkdown(c.changelog)}` : ""}
${c.dirty.length ? `<p class="err">Fichiers modifiés à la main, mise à jour refusée :</p><pre>${esc(c.dirty.join("\n"))}</pre>` : `
<div class="warn"><p>Ce code vient du dépôt GitHub du projet. Lis les changements ci-dessus avant d'installer : le connecteur a accès à ton hébergement.</p></div>
<form method="post" action="/admin/update/apply">${hidden(csrf)}<input type="hidden" name="target" value="${esc(c.target)}">
<button type="submit"${running ? " disabled" : ""}>Installer cette version (${esc(c.target.slice(0, 7))})</button></form>`}</div></div>`
      : "";
    return layout("Mise à jour", `${error ? `<div class="warn"><p class="err">${esc(error)}</p></div>` : ""}${jobBox}
<form method="post" action="/admin/update/check">${hidden(csrf)}<button type="submit" class="secondary"${running ? " disabled" : ""}>Rechercher les mises à jour</button></form>${checkBox}`, csrf,
      running ? `<meta http-equiv="refresh" content="3">` : "");
  };

  app.get("/admin/update", (req, res) => {
    const csrf = guard(req, res);
    if (!csrf) return;
    send(res, 200, updatePage(csrf));
  });
  app.post("/admin/update/check", form, async (req, res) => {
    const csrf = guard(req, res, true);
    if (!csrf) return;
    if (updater.isGit()) await updater.check();
    send(res, 200, updatePage(csrf));
  });
  app.post("/admin/update/apply", form, (req, res) => {
    const csrf = guard(req, res, true);
    if (!csrf) return;
    const err = updater.apply(String(req.body?.target ?? ""));
    if (err) { send(res, 400, updatePage(csrf, err)); return; }
    res.redirect(303, "/admin/update");
  });
}
