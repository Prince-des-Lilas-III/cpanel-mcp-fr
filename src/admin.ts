// Management panel (remote mode): https://<server>/admin
//
// For the owner, not for the AI: protected by the owner password (same attempt limits as the consent page),
// session in a signed cookie (HttpOnly, Secure, SameSite=Lax, ended after 30 min without use), a CSRF token in every form, no script.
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
import { expandToolsets, TOOLSET_PRESETS } from "./toolsets.js";
import { allKeys, ALWAYS_ON, branchKeys, reasonLabel, rightsTree, type CatalogEntry } from "./rights.js";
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
  /** Every tool of the connector with its availability on this account (for the rights switches) */
  catalog?: () => CatalogEntry[];
  /** Change history of the write tools (history.log) */
  historyFile?: string;
  /** Daily check timers (default on; off in tests) */
  backgroundChecks?: boolean;
}

// ---------------------------------------------------------------- rights by branch (switches, no script)

/** Branches turned off by an old profile setting ("toolsets"), to show the switches as they work today. */
export function offByToolsets(catalog: CatalogEntry[], toolsets?: string[]): string[] {
  if (!toolsets?.length) return [];
  const branches = [...new Set(catalog.filter((t) => !ALWAYS_ON.has(t.name)).map((t) => branchKeys(t.name).branch))].filter((b) => b !== "account");
  const allowed = expandToolsets(toolsets, new Set(branches)).branches;
  return branches.filter((b) => !allowed.has(b));
}

/** What the switches of a form turn off (locked keys, off in the general settings, are not this form's). */
export function offFromForm(body: any, catalog: CatalogEntry[], locked: string[] = []): string[] {
  const checked = new Set(list(body.br));
  const isLocked = (k: string) => locked.includes(k) || locked.includes(k.split("/")[0]);
  return allKeys(catalog).filter((k) => !checked.has(k) && !isLocked(k)).sort();
}

export interface RightsView {
  catalog: CatalogEntry[];
  /** Keys switched off in this form */
  off: string[];
  /** Keys off in the general settings (connection page): shown off and locked */
  locked?: string[];
  write: { name: string; on: boolean; note?: string };
  terminal: { name: string; on: boolean; note?: string };
  disabledTools?: string[];
}

export function rightsBlock(v: RightsView): string {
  const tree = rightsTree(v.catalog);
  const locked = new Set(v.locked ?? []);
  const off = new Set(v.off);
  const excluded = new Set(v.disabledTools ?? []);
  const sw = (name: string, value: string, on: boolean, lockedKey: boolean, label: string, small = false) =>
    `<label class="switch${small ? " small" : ""}" title="${esc(lockedKey ? `${label} : désactivé dans les réglages généraux` : label)}"><input type="checkbox" name="${esc(name)}" value="${esc(value)}"${on && !lockedKey ? " checked" : ""}${lockedKey ? " disabled" : ""}><span class="knob"></span></label>`;
  const chip = (t: CatalogEntry) => {
    const cls = ["chip", t.kind === "write" ? "w" : "", t.kind === "terminal" ? "t" : ""];
    let tag = "", tip = t.kind === "write" ? "Modifie le compte : demande le droit d'écriture" : t.kind === "terminal" ? "Demande le terminal" : "Lecture";
    if (!t.available) { const l = reasonLabel(t.reason); cls.push("off"); tag = l.tag; tip = l.text; }
    else if (excluded.has(t.name)) { cls.push("off"); tag = "exclu"; tip = "Exclu un par un (liste ci-dessous)"; }
    else if (t.kind === "write") tag = "écriture";
    else if (t.kind === "terminal") tag = "terminal";
    return `<span class="${cls.filter(Boolean).join(" ")}" title="${esc(tip)}">${esc(t.name)}${tag ? `<span class="tag">${esc(tag)}</span>` : ""}</span>`;
  };
  const branchHtml = (n: ReturnType<typeof rightsTree>["categories"][number]["nodes"][number]) => {
    const all = [...n.tools, ...n.subs.flatMap((x) => x.tools)];
    const usable = all.filter((t) => t.available).length;
    const bLocked = locked.has(n.branch);
    const bOn = !off.has(n.branch) && !bLocked;
    const interesting = !bOn || n.subs.some((x) => off.has(`${n.branch}/${x.sub}`) || locked.has(`${n.branch}/${x.sub}`)) || usable < all.length;
    return `<details class="branch"${interesting ? " open" : ""}><summary><span class="bname">${esc(n.label)} <code class="muted" style="font-weight:400">${esc(n.branch)}</code></span><span class="count">${usable}/${all.length} disponible${usable > 1 ? "s" : ""}</span>${sw("br", n.branch, bOn, bLocked, n.label)}</summary>
<div class="bbody">${n.tools.length ? `<div class="sub"><span class="sname">(branche)</span><span class="chips">${n.tools.map(chip).join("")}</span></div>` : ""}
${n.subs.map((x) => { const key = `${n.branch}/${x.sub}`; const l = bLocked || locked.has(key); return `<div class="sub">${sw("br", key, !off.has(key) && !l, l, key, true)}<span class="sname">${esc(x.sub)}</span><span class="chips">${x.tools.map(chip).join("")}</span></div>`; }).join("")}
</div></details>`;
  };
  return `<div class="rights"><input type="hidden" name="rights_form" value="1">
<div class="master">
<div><label class="switch sw-write"><input type="checkbox" name="${esc(v.write.name)}" value="on"${v.write.on ? " checked" : ""}><span class="knob"></span><span>Droit d'écriture</span></label>${v.write.note ? `<div class="muted" style="font-size:.78rem;margin:.25rem 0 0 2.95rem">${esc(v.write.note)}</div>` : ""}</div>
<div><label class="switch sw-terminal"><input type="checkbox" name="${esc(v.terminal.name)}" value="on"${v.terminal.on ? " checked" : ""}><span class="knob"></span><span>Terminal</span></label>${v.terminal.note ? `<div class="muted" style="font-size:.78rem;margin:.25rem 0 0 2.95rem">${esc(v.terminal.note)}</div>` : ""}</div>
</div>
<p class="muted" style="margin:.2rem 0 .6rem">Chaque modification et chaque commande restent soumises à ton accord. Un outil grisé n'est pas proposé à l'IA :</p>
<div class="legend"><span><span class="chip">lecture</span> proposé</span><span><span class="chip w">outil<span class="tag">écriture</span></span> demande le droit d'écriture</span><span><span class="chip off">outil<span class="tag">IMAP</span></span> boîte mail non configurée</span><span><span class="chip off">outil<span class="tag">API</span></span> API annexe non disponible</span><span><span class="chip off">outil<span class="tag">compte</span></span> fonction absente du compte</span><span>branche coupée : tout est grisé</span></div>
<h3>Toujours disponibles</h3><div class="chips">${tree.always.map(chip).join("")}</div>
${tree.categories.map((c) => `<h3>${esc(c.label)}</h3>${c.nodes.map(branchHtml).join("")}`).join("")}
</div>`;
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
      "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; img-src data:; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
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
  /** Date of the newest commit available (seconds), for the delay before an automatic install */
  target_time?: number;
  error?: string;
}
interface UpdateJob {
  state: "running" | "done" | "failed";
  from: string;
  to: string;
  started: string;
  finished?: string;
  steps: { step: string; ok: boolean; output: string }[];
  /** Step running now (shown in the progress bar) */
  current?: string;
  /** Started by the automatic update, not by the owner */
  auto?: boolean;
}

/** Owner's choice for updates ("updates" in the settings file). Automatic install is off by default. */
export interface UpdatePolicy { auto: boolean; delayHours: number }
export const UPDATE_DELAYS = [0, 6, 24, 72, 168];
export function updatePolicy(raw: any): UpdatePolicy {
  const u = raw?.updates ?? {};
  const d = Number(u.delay_hours);
  return { auto: u.auto === true, delayHours: UPDATE_DELAYS.includes(d) ? d : 24 };
}
/** Daily check: a check older than this is done again (in the background, at the next request or hourly tick). */
export const CHECK_EVERY_MS = 24 * 3600_000;
/** A reload of the update page checks again if the last check is older than this. */
export const PAGE_CHECK_MS = 30_000;

/** Steps of an update, with their share of the progress bar (npm install is the long one) and their French name. */
export const UPDATE_STEPS: { step: string; weight: number; label: string }[] = [
  { step: "git: same commit as shown?", weight: 4, label: "Vérification de la version" },
  { step: "git: put back the files npm rewrites", weight: 3, label: "Préparation des fichiers" },
  { step: "git: install the version", weight: 8, label: "Installation du code" },
  { step: "npm install", weight: 55, label: "Installation des dépendances" },
  { step: "build", weight: 22, label: "Compilation" },
  { step: "check: the new version starts", weight: 3, label: "Essai de démarrage de la nouvelle version" },
  { step: "restart", weight: 5, label: "Redémarrage du connecteur" },
];

const ROLLBACK_LABELS: Record<string, string> = {
  "back to the previous version": "Retour à la version précédente",
  "npm install (previous version)": "Dépendances de la version précédente",
  "build (previous version)": "Compilation de la version précédente",
};
export const stepLabel = (step: string) => UPDATE_STEPS.find((u) => u.step === step)?.label ?? ROLLBACK_LABELS[step] ?? step;

/** Progress of an update job: percent, and each step done / running / waiting / failed. */
export function updateProgress(job: UpdateJob): { percent: number; steps: { label: string; state: "done" | "running" | "waiting" | "failed" }[] } {
  let percent = 0;
  const steps = UPDATE_STEPS.map((u) => {
    const done = job.steps.find((x) => x.step === u.step);
    if (u.step === "restart") {
      if (job.state === "done") { percent += u.weight; return { label: u.label, state: "done" as const }; }
      return { label: u.label, state: "waiting" as const };
    }
    if (done) {
      if (done.ok) { percent += u.weight; return { label: u.label, state: "done" as const }; }
      return { label: u.label, state: "failed" as const };
    }
    if (job.state === "running" && job.current === u.step) { percent += u.weight / 3; return { label: u.label, state: "running" as const }; }
    return { label: u.label, state: "waiting" as const };
  });
  return { percent: job.state === "done" ? 100 : Math.min(99, Math.round(percent)), steps };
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
    const t = Number((await g("log", "-1", "--format=%ct", "@{u}")).out.trim());
    if (t > 0) base.target_time = t;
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
  apply(target: string, auto = false): string | undefined {
    const c = this.lastCheck();
    if (!c || c.error || !c.target) return "Check for updates first.";
    if (target !== c.target) return "The version to install is not the one shown: check again.";
    if (c.head === c.target) return "Already up to date.";
    if (c.dirty.length) return "Files of the connector were changed by hand: update refused (see the list).";
    if (this.job()?.state === "running") return "An update is already running.";
    const job: UpdateJob = { state: "running", from: c.head, to: c.target, started: new Date().toISOString(), steps: [], ...(auto ? { auto: true } : {}) };
    this.write(this.jobPath, job);
    void this.runJob(job);
    return undefined;
  }

  /** Version the automatic update may install now: turned on, a version waiting, nothing changed by hand, delay passed. */
  autoTarget(p: UpdatePolicy, now = Date.now()): string | undefined {
    if (!p.auto) return undefined;
    const c = this.lastCheck();
    if (!c || c.error || !c.target || c.head === c.target || c.dirty.length) return undefined;
    if (this.job()?.state === "running") return undefined;
    // The same version failed before: not retried automatically (the owner can still install it).
    const j = this.job();
    if (j?.state === "failed" && j.to === c.target) return undefined;
    if (!c.target_time || now - c.target_time * 1000 < p.delayHours * 3600_000) return undefined;
    return c.target;
  }
  /** When the waiting version may be installed automatically (ms), or undefined. */
  autoAt(p: UpdatePolicy): number | undefined {
    const c = this.lastCheck();
    if (!p.auto || !c?.target_time || c.head === c.target || c.dirty.length || c.error) return undefined;
    return c.target_time * 1000 + p.delayHours * 3600_000;
  }

  private async runJob(job: UpdateJob) {
    const step = async (name: string, cmd: string, args: string[]) => {
      job.current = name;
      this.write(this.jobPath, job);
      const r = await run(cmd, args, this.appRoot);
      job.current = undefined;
      job.steps.push({ step: name, ok: r.code === 0, output: r.out.trim().slice(-3000) });
      this.write(this.jobPath, job);
      return r.code === 0;
    };
    const ok =
      (await step("git: same commit as shown?", "git", ["merge-base", "--is-ancestor", "HEAD", job.to])) &&
      (await step("git: put back the files npm rewrites", "git", ["checkout", "--", ...GENERATED])) &&
      (await step("git: install the version", "git", ["merge", "--ff-only", job.to])) &&
      (await step("npm install", npmBin(), ["install", "--include=dev", "--no-audit", "--no-fund", "--loglevel=error"])) &&
      (await step("build", npmBin(), ["run", "build", "--silent"])) &&
      // Loads the new code and its dependencies with the Node.js that runs the connector: a version that would not
      // start (e.g. a dependency needing a newer Node.js) is put back before the restart.
      (await step("check: the new version starts", process.execPath, ["--input-type=module", "-e", "await import('./dist/server.js'); await import('./dist/mail.js'); await import('./dist/cli.js');"]));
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
  /** New session, or the same one (same nonce, so the same anti-forgery token) pushed back 30 minutes. */
  issue(keep?: string): string {
    const exp = Math.floor(Date.now() / 1000) + SESSION_SECONDS;
    const nonce = keep ?? randomBytes(16).toString("base64url");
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

/** Every value of a cookie (a browser may send several with the same name, e.g. an old one left on a sub-path). */
function cookiesOf(req: Request, name: string): string[] {
  const out: string[] = [];
  for (const part of String(req.headers.cookie ?? "").split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) out.push(v.join("="));
  }
  return out;
}
function cookieOf(req: Request, name: string): string | undefined {
  return cookiesOf(req, name)[0];
}

/** Page to go back to after signing in: a page of the panel only (never another site). */
export function safeNext(v: unknown): string {
  const s = String(v ?? "");
  return /^\/admin(\/[a-z-]+){0,3}(\?client=[A-Za-z0-9_:.@%-]{1,200})?$/.test(s) ? s : "/admin";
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
export function applyConnectionForm(raw: any, id: string, body: any, home?: string, catalog: CatalogEntry[] = []): string[] {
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
  if (toolsets.length && body.rights_form !== "1") c.toolsets = toolsets;
  if (disabled.length) c.disabled_tools = disabled;
  if (body.rights_form === "1") {
    // Switches: kept only where they differ from the general settings, so the rest keeps following them.
    delete c.toolsets;
    const prev = raw.connections?.[id] ?? {};
    const locked: string[] = Array.isArray(raw.branches_off) ? raw.branches_off : [];
    const offOwn = catalog.length ? offFromForm(body, catalog, locked) : prev.branches_off ?? [];
    if (offOwn.length) c.branches_off = offOwn;
    const w = body.write === "on", t = body.terminal === "on";
    if (w !== (raw.write?.enabled === true)) c.write = w;
    if (t !== (raw.terminal?.enabled === true)) c.terminal = t;
    const pg = TRI(body.pagination); if (pg !== undefined) c.pagination = pg;
    if (body.write_approval === "always" || body.write_approval === "connector_only") c.write_approval = body.write_approval;
  } else {
    for (const k of ["write", "terminal", "pagination"]) { const v = TRI(body[k]); if (v !== undefined) c[k] = v; }
  }
  if (timeout !== undefined) c.terminal_timeout_seconds = timeout;
  raw.connections = raw.connections && typeof raw.connections === "object" ? raw.connections : {};
  raw.connections[id] = c;
  return [];
}

/** Applies the form to the raw settings; returns errors (nothing written when there are some). */
export function applySettingsForm(raw: any, body: any, home?: string, catalog: CatalogEntry[] = []): string[] {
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
  if (body.rights_form === "1") {
    delete raw.toolsets;
    if (catalog.length) {
      const off = offFromForm(body, catalog);
      if (off.length) raw.branches_off = off;
      else delete raw.branches_off;
    }
  } else if (toolsets.length) raw.toolsets = toolsets;
  else delete raw.toolsets;
  raw.terminal = { ...(raw.terminal ?? {}), enabled: body.terminal_enabled === "on", timeout_seconds: tTimeout, max_output_kb: tOut };
  raw.connector_protection = { ...(raw.connector_protection ?? {}), ask: body.connector_ask === "on" };
  raw.write = { ...(raw.write ?? {}), enabled: body.write_enabled === "on" };
  if (body.write_approval === "connector_only") raw.write.approval = "connector_only";
  else delete raw.write.approval;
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
  const policy = () => updatePolicy(readRaw(o.settingsPath));
  const stale = (ms: number) => { const c = updater.lastCheck(); return !c || !(Date.now() - Date.parse(c.checked_at) < ms); };
  // One check at a time; then the automatic install if the owner turned it on and the delay has passed.
  let checking: Promise<void> | undefined;
  const checkNow = (force: boolean): Promise<void> => {
    if (!updater.isGit() || updater.job()?.state === "running") return Promise.resolve();
    if (checking) return checking;
    checking = (async () => {
      try {
        if (force) await updater.check();
        const t = updater.autoTarget(policy());
        if (t) updater.apply(t, true);
      } catch { /* shown at the next check */ } finally { checking = undefined; }
    })();
    return checking;
  };
  // Every day: hourly tick while the process lives, and at any request of the panel (Passenger stops an idle app).
  if (o.backgroundChecks !== false) {
    const tick = setInterval(() => { void checkNow(stale(CHECK_EVERY_MS)); }, 3600_000);
    tick.unref?.();
    setTimeout(() => { void checkNow(stale(CHECK_EVERY_MS)); }, 60_000).unref?.();
  }
  // Any request (panel, MCP, sign-in) wakes the daily check in the background, without making it wait:
  // remote.ts calls this from a middleware placed before every route.
  const wake = () => { if (o.backgroundChecks !== false && !checking && stale(CHECK_EVERY_MS)) void checkNow(true); };
  const form = express.urlencoded({ extended: false, limit: "16kb" });
  const cookieFlags = `Path=/admin; HttpOnly; SameSite=Lax${o.secure ? "; Secure" : ""}`;

  const NAV: [string, string][] = [["/admin", "Tableau de bord"], ["/admin/settings", "Réglages"], ["/admin/connections", "Connexions"], ["/admin/history", "Historique"], ["/admin/update", "Mise à jour"]];
  const layout = (title: string, body: string, csrf?: string, extraHead = "", current = "") =>
    page({
      title, host: o.host, head: extraHead,
      nav: csrf
        ? `<nav>${NAV.map(([href, label]) => `<a href="${href}"${href === current ? ' class="on"' : ""}>${label}</a>`).join("")}
<div class="sep"></div><form method="post" action="/admin/logout"><input type="hidden" name="csrf" value="${esc(csrf)}"><button type="submit">Se déconnecter</button></form></nav>`
        : undefined,
    }, `<h1>${esc(title)}</h1>${body}`);

  const loginPage = (error?: string, username = "", next = "/admin") =>
    page({ title: "Panneau de gestion", host: o.host, width: "narrow" }, `<h1>Panneau de gestion</h1><div class="card"><div class="head">Connexion du propriétaire</div><div class="body">
<p class="muted" style="margin-top:0">Réservé au propriétaire du connecteur. Une IA ne doit jamais te demander ces identifiants.</p>
${error ? `<p class="err">${esc(error)}</p>` : ""}
<form method="post" action="/admin/login" autocomplete="on"><input type="hidden" name="next" value="${esc(safeNext(next))}">
${credentials(username)}
<div class="actions"><button type="submit" class="wide">Se connecter</button></div>
</form></div></div>`);

  /** Valid session → its CSRF token (and a renewed cookie); otherwise answers with the login page. */
  const guard = (req: Request, res: Response, post = false): string | undefined => {
    const nonce = cookiesOf(req, COOKIE).map((v) => sessions.check(v)).find(Boolean);
    // After signing in, back to this page (for a form sent too late: to the page it came from).
    const back = post ? safeNext(req.path.replace(/\/(check|apply|revoke|restart|auto)$/, "")) : safeNext(req.originalUrl);
    if (!nonce) { send(res, post ? 403 : 200, loginPage(post ? "Session expirée : reconnecte-toi." : undefined, "", back)); return undefined; }
    const csrf = sessions.csrf(nonce);
    // Each page shown pushes the end of the session back 30 minutes (it ends after 30 minutes without use).
    res.setHeader("Set-Cookie", `${COOKIE}=${sessions.issue(nonce)}; Max-Age=${SESSION_SECONDS}; ${cookieFlags}`);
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
      send(res, r.wait ? 429 : 401, loginPage(r.wait ? `Trop d'essais. Réessaie dans ${Math.ceil(r.wait / 60)} minute(s).` : "Utilisateur ou mot de passe incorrect.", String(req.body?.username ?? ""), safeNext(req.body?.next)));
      return;
    }
    res.setHeader("Set-Cookie", `${COOKIE}=${sessions.issue()}; Max-Age=${SESSION_SECONDS}; ${cookieFlags}`);
    res.redirect(303, safeNext(req.body?.next));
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
<dt>Branches coupées</dt><dd>${esc((raw.branches_off ?? []).join(", ") || (raw.toolsets ? `profil ${raw.toolsets.join(", ")}` : "aucune"))}</dd>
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
  const cat = () => o.catalog?.() ?? [];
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
<fieldset><legend>Droits des IA (par défaut)</legend>
${rightsBlock({ catalog: cat(), off: [...(raw.branches_off ?? []), ...offByToolsets(cat(), raw.toolsets)], write: { name: "write_enabled", on: raw.write?.enabled === true }, terminal: { name: "terminal_enabled", on: raw.terminal?.enabled === true } })}
<p class="muted">S'applique à toutes les IA ; chacune peut avoir moins de branches dans son espace de travail (Connexions). Une branche coupée ici ne peut pas être rallumée pour une IA.</p></fieldset>
<fieldset><legend>Règles (par défaut)</legend>
<label>Modifications simples (fichiers, adresse des tâches planifiées…) <select name="write_approval"><option value="always"${raw.write?.approval !== "connector_only" ? " selected" : ""}>Toujours me demander</option><option value="connector_only"${raw.write?.approval === "connector_only" ? " selected" : ""}>Sans demande, sauf si elles touchent le connecteur ou ouvrent un accès</option></select></label>
<p class="muted">Le terminal, les actions plus risquées et celles qui touchent le connecteur restent toujours demandées. Chaque IA peut avoir son propre réglage (Connexions).</p>
<label class="check"><input type="checkbox" name="pagination_enabled"${chk(raw.pagination?.enabled !== false)}> Couper les longs résultats en pages</label>
<label>Conservation des pages (minutes) <input type="number" name="pagination_ttl" min="1" max="60" value="${raw.pagination?.ttl_minutes ?? 10}"></label></fieldset>
<fieldset><legend>Dossier de travail par défaut</legend>
<label for="ws">Dossier où les IA peuvent voir et modifier des fichiers</label>
${folderField({ name: "workspace", id: "ws", value: relFolder(raw.workspace ?? "", homeOf()), root: homeOf(), folders: folders(), placeholder: "vide = tout le dossier personnel" })}
<p class="muted">Fait partie de l'espace de travail de chaque IA, avec ses droits et ses règles. Une IA peut avoir son propre dossier (Connexions, icône <em>espace de travail</em>). L'IA connaît son chemin absolu (<code>workspace_info_get</code>).</p></fieldset>
<fieldset><legend>Terminal</legend>
<p class="muted" style="margin-top:.8rem">Le terminal s'active avec son commutateur dans « Droits ».</p>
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
      applySettingsForm(view, { ...req.body, workspace: req.body.browse }, o.home?.(), cat());
      view.workspace = relFolder(req.body.browse, o.home?.());
      send(res, 200, settingsPage(csrf, view));
      return;
    }
    const errors = applySettingsForm(raw, req.body ?? {}, o.home?.(), cat());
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

  // --- history of the changes (write tools): date and time, connection, action, target, reason, outcome
  app.get("/admin/history", (req, res) => {
    const csrf = guard(req, res);
    if (!csrf) return;
    let rows: any[] = [];
    try {
      if (o.historyFile && existsSync(o.historyFile)) {
        rows = readFileSync(o.historyFile, "utf8").trim().split("\n").filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
      }
    } catch { /* unreadable */ }
    const who = String(req.query.connection ?? "");
    const all = rows.reverse();
    const shown = (who ? all.filter((r) => r.client === who) : all).slice(0, 300);
    const names = [...new Set(all.map((r) => String(r.client ?? "")))].filter(Boolean);
    const OUT: Record<string, [string, string]> = { done: ["Faite", "ok"], asked: ["Demandée", "note"], refused: ["Refusée", "warn"], failed: ["Échouée", "danger"] };
    const date = (t: string) => { try { return new Date(t).toLocaleString("fr-FR", { timeZone: "Europe/Paris", dateStyle: "short", timeStyle: "medium" }); } catch { return t; } };
    send(res, 200, layout("Historique", `
<p>Chaque modification faite par une IA, demandée ou non : date et heure (Paris), connexion, action, cible, raison donnée par l'IA et résultat. Aucun mot de passe ni jeton n'y est noté.</p>
${names.length > 1 ? `<p>Connexion : <a href="/admin/history">toutes</a>${names.map((n) => ` · <a href="/admin/history?connection=${encodeURIComponent(n)}">${esc(n)}</a>`).join("")}</p>` : ""}
${shown.length ? `<table class="hist"><tr><th>Date et heure</th><th>Connexion</th><th>Action</th><th>Cible</th><th>Raison</th><th>Résultat</th></tr>
${shown.map((r) => { const [label, cls] = OUT[r.outcome] ?? [String(r.outcome ?? "?"), "note"]; return `<tr><td>${esc(date(r.time))}</td><td>${esc(r.client ?? "")}</td><td><code>${esc(r.tool ?? "")}</code><br>${esc(r.summary ?? "")}</td><td>${(Array.isArray(r.target) ? r.target : []).map((x: string) => `<code>${esc(x)}</code>`).join("<br>") || "—"}</td><td>${esc(r.reason ?? "—")}</td><td><span class="badge ${cls}">${esc(label)}</span>${r.how && r.outcome === "done" ? `<br><span class="muted">${esc(r.how.startsWith("without") ? "sans demande" : "approuvée")}</span>` : ""}${r.error ? `<br><span class="muted">${esc(String(r.error).slice(0, 160))}</span>` : ""}</td></tr>`; }).join("")}</table>` : "<p>Aucune modification pour l'instant.</p>"}`, csrf));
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
    const raw = readRaw(o.settingsPath);
    c.branches_off = offFromForm(b, cat(), raw.branches_off ?? []);
    const dis = lines(b.disabled_tools);
    if (dis.length) c.disabled_tools = dis;
    c.write = b.write === "on";
    c.terminal = b.terminal === "on";
    const pg = TRI(b.pagination); if (pg !== undefined) c.pagination = pg;
    if (/^\d+$/.test(String(b.terminal_timeout ?? "").trim())) c.terminal_timeout_seconds = Number(b.terminal_timeout);
    if (b.write_approval === "always" || b.write_approval === "connector_only") c.write_approval = b.write_approval;
    return c;
  };
  const connectionPage = (csrf: string, id: string, raw: any, errors: string[] = [], saved = false, view?: any) => {
    const c = view ?? raw.connections?.[id] ?? {};
    const name = c.label ?? connName(id);
    const tri = (n: string, v: boolean | undefined, general: boolean) =>
      `<select name="${n}"><option value=""${v === undefined ? " selected" : ""}>Réglage général (${general ? "oui" : "non"})</option><option value="on"${v === true ? " selected" : ""}>Oui</option><option value="off"${v === false ? " selected" : ""}>Non</option></select>`;
    const general = raw.workspace ? relFolder(raw.workspace, o.home?.()) : "";
    return layout(`Espace de travail`, `
${saved ? `<div class="ok"><p>Enregistré. Le connecteur redémarre : cet espace de travail s'applique à la prochaine demande de l'assistant.</p></div>` : ""}
${view ? `<div class="note"><p>Dossier choisi : pense à <strong>enregistrer</strong>.</p></div>` : ""}
${errors.length ? `<div class="warn">${errors.map((e) => `<p class="err">${esc(e)}</p>`).join("")}</div>` : ""}
<p><strong>${esc(name)}</strong> <span class="muted">(${esc(connName(id) === id ? id : `${connName(id)} · ${id}`)})</span></p>
<p>L'espace de travail d'un assistant, c'est <strong>son dossier de travail, ses droits et ses règles</strong>. Tout part des réglages généraux ; seul ce qui diffère est enregistré pour cet assistant.</p>
<form method="post" action="/admin/connections/settings">${hidden(csrf)}<input type="hidden" name="client" value="${esc(id)}">
<fieldset><legend>Assistant</legend>
<label>Nom affiché <input type="text" name="label" maxlength="80" value="${esc(c.label ?? "")}" placeholder="${esc(connName(id))}"></label></fieldset>
<fieldset><legend>Dossier de travail</legend>
<label for="cws">Dossier où cet assistant peut voir et modifier des fichiers</label>
${folderField({ name: "workspace", id: "cws", value: c.workspace ?? "", root: homeOf(), folders: folders(), placeholder: general ? `vide = réglage général (${general})` : "vide = tout le dossier personnel" })}
<p class="muted">Tape le début du chemin pour voir les dossiers proposés, ou clique un dossier dans la liste pour l'ouvrir.</p></fieldset>
<fieldset><legend>Droits</legend>
${rightsBlock({
  catalog: cat(),
  off: [...(c.branches_off ?? []), ...offByToolsets(cat(), c.toolsets)],
  locked: [...(raw.branches_off ?? []), ...offByToolsets(cat(), raw.toolsets)],
  write: { name: "write", on: c.write ?? raw.write?.enabled === true, note: `Réglage général : ${raw.write?.enabled === true ? "activé" : "désactivé"}` },
  terminal: { name: "terminal", on: c.terminal ?? raw.terminal?.enabled === true, note: `Réglage général : ${raw.terminal?.enabled === true ? "activé" : "désactivé"}` },
  disabledTools: c.disabled_tools,
})}
<label>Outils exclus un par un (un nom par ligne)<textarea name="disabled_tools" rows="2">${esc((c.disabled_tools ?? []).join("\n"))}</textarea></label></fieldset>
<fieldset><legend>Règles</legend>
<label>Découpage des longs résultats en pages ${tri("pagination", c.pagination, raw.pagination?.enabled !== false)}</label>
<label>Délai maximal d'une commande (secondes) <input type="number" name="terminal_timeout" min="5" max="600" value="${c.terminal_timeout_seconds ?? ""}" placeholder="${raw.terminal?.timeout_seconds ?? 60}"></label>
<label>Modifications simples (fichiers, adresse des tâches planifiées…) <select name="write_approval"><option value=""${c.write_approval === undefined ? " selected" : ""}>Réglage général (${raw.write?.approval === "connector_only" ? "sans demande sauf connecteur" : "toujours me demander"})</option><option value="always"${c.write_approval === "always" ? " selected" : ""}>Toujours me demander</option><option value="connector_only"${c.write_approval === "connector_only" ? " selected" : ""}>Sans demande, sauf si elles touchent le connecteur ou ouvrent un accès</option></select></label>
<p class="muted">Sans demande : l'action est faite tout de suite et notée dans l'historique. Le terminal, les actions des niveaux suivants (mots de passe, DNS, suppressions…), celles qui touchent le connecteur et celles qui ouvrent un accès restent toujours demandées. Risque : un texte piégé lu par l'IA pourrait lui faire modifier des fichiers de son dossier de travail.</p>
<p style="margin-top:1rem"><strong>Toujours appliquées :</strong></p>
<ul class="rules">
<li>Les outils de fichiers ne sortent pas du dossier de travail ; les chemins relatifs partent de là.</li>
<li>Chaque modification du compte va dans l'historique ; elle demande ton accord sur une page protégée par ton mot de passe, sauf les modifications simples si tu l'as choisi ci-dessus.</li>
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
    const errors = applyConnectionForm(raw, id, req.body ?? {}, o.home?.(), cat());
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
  const updatePage = (csrf: string, error?: string, saved?: string) => {
    if (!updater.isGit()) {
      return layout("Mise à jour", `<div class="warn"><p>Ce connecteur n'a pas été installé avec <code>git clone</code> : mise à jour automatique impossible.</p></div>`, csrf);
    }
    const job = updater.job();
    const c = updater.lastCheck();
    const running = job?.state === "running";
    const prog = job ? updateProgress(job) : undefined;
    const icon = { done: "✓", running: "●", waiting: "○", failed: "✗" } as const;
    const jobBox = job && prog
      ? `<div class="card upd"><div class="head">${job.state === "running" ? "Mise à jour en cours…" : job.state === "done" ? "Mise à jour installée" : "Échec de la mise à jour"}${job.auto ? " (automatique)" : ""}</div><div class="body">
<p class="muted" style="margin-top:0">${esc(job.from.slice(0, 7))} → ${esc(job.to.slice(0, 7))}, commencée ${esc(job.started)}</p>
<div class="progress ${job.state}" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${prog.percent}"><span style="width:${prog.percent}%"></span></div>
<p class="pct">${prog.percent} %${job.state === "running" ? " — la page se met à jour toute seule" : job.state === "done" ? " — le connecteur redémarre, recharge la page dans quelques secondes" : " — la version précédente a été remise"}</p>
<ul class="steps">${prog.steps.map((x) => `<li class="${x.state}"><span class="ic">${icon[x.state]}</span>${esc(x.label)}${x.state === "running" ? " <span class=\"muted\">en cours…</span>" : ""}</li>`).join("")}</ul>
${job.steps.filter((x) => !x.ok).map((x) => `<p class="err">✗ ${esc(stepLabel(x.step))} : erreur</p><pre>${esc(x.output)}</pre>`).join("")}
${job.state === "failed" && job.steps.some((x) => x.step in ROLLBACK_LABELS) ? `<h3 style="font-size:.95rem;margin:1rem 0 .3rem">Retour arrière</h3><ul class="steps">${job.steps.filter((x) => x.step in ROLLBACK_LABELS).map((x) => `<li class="${x.ok ? "done" : "failed"}"><span class="ic">${x.ok ? "✓" : "✗"}</span>${esc(stepLabel(x.step))}</li>`).join("")}</ul>` : ""}
</div></div>`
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
    const p = policy();
    const at = updater.autoAt(p);
    const paris = (ms: number) => new Date(ms).toLocaleString("fr-FR", { timeZone: "Europe/Paris", dateStyle: "short", timeStyle: "short" });
    const autoNote = at && !running ? `<div class="ok"><p>Installation automatique ${at <= Date.now() ? "au prochain passage (au plus tard dans une heure)" : `prévue le ${esc(paris(at))}`}, sauf si tu l'installes avant ou désactives la mise à jour automatique.</p></div>` : "";
    const autoBox = `<div class="card" style="margin-top:1.2rem"><div class="head">Réglages des mises à jour</div><div class="body">
<p class="muted" style="margin-top:0">Le connecteur cherche les mises à jour tous les jours, et à chaque ouverture ou rechargement de cette page.</p>
${saved ? `<p class="ok">${esc(saved)}</p>` : ""}
<form method="post" action="/admin/update/auto">${hidden(csrf)}
<label class="switch"><input type="checkbox" name="auto" value="on"${p.auto ? " checked" : ""}><span class="knob"></span><span>Installer automatiquement les nouvelles versions</span></label>
<p><label>Délai après la publication d'une version : <select name="delay_hours">${UPDATE_DELAYS.map((d) => `<option value="${d}"${d === p.delayHours ? " selected" : ""}>${d === 0 ? "aucun" : d < 24 ? `${d} heures` : d === 24 ? "1 jour" : d === 72 ? "3 jours" : "7 jours"}</option>`).join("")}</select></label></p>
<div class="warn"><p>Avec l'installation automatique, le code publié sur le dépôt GitHub du projet s'installe sans que tu le relises, et ce code a accès à ton hébergement. Le délai te laisse le temps de lire les nouveautés ci-dessus et de désactiver l'installation si besoin. Les garde-fous restent : refus si des fichiers ont été modifiés à la main, essai de démarrage, retour à la version précédente en cas d'échec, pas de nouvel essai automatique d'une version qui a échoué.</p></div>
<div class="actions"><button type="submit">Enregistrer</button></div></form></div></div>`;
    return layout("Mise à jour", `${error ? `<div class="warn"><p class="err">${esc(error)}</p></div>` : ""}${jobBox}${autoNote}
<form method="post" action="/admin/update/check">${hidden(csrf)}<button type="submit" class="secondary"${running ? " disabled" : ""}>Rechercher les mises à jour</button></form>${checkBox}${autoBox}`, csrf,
      // Refreshed while it runs, and for a short while after (the connector restarts).
      running ? `<meta http-equiv="refresh" content="3">` : job?.state === "done" && job.finished && Date.now() - Date.parse(job.finished) < 90_000 ? `<meta http-equiv="refresh" content="5">` : "");
  };

  app.get("/admin/update", async (req, res) => {
    const csrf = guard(req, res);
    if (!csrf) return;
    // Opening or reloading the page checks again (not more than every 30 s; never while an update runs).
    await checkNow(stale(PAGE_CHECK_MS));
    send(res, 200, updatePage(csrf));
  });
  app.post("/admin/update/auto", form, (req, res) => {
    const csrf = guard(req, res, true);
    if (!csrf) return;
    const auto = req.body?.auto === "on";
    const d = Number(req.body?.delay_hours);
    const delay = UPDATE_DELAYS.includes(d) ? d : 24;
    updateSettingsFile(o.settingsPath, (r) => { r.updates = { ...(r.updates ?? {}), auto, delay_hours: delay }; });
    send(res, 200, updatePage(csrf, undefined, auto ? `Installation automatique activée, délai : ${delay} h.` : "Installation automatique désactivée."));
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
  return { wake };
}
