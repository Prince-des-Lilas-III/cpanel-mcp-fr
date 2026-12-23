// Terminal (v2, remote mode only, off by default: "terminal": { "enabled": true }).
//
// The connector runs on the server as the cPanel user, so a command has the same rights as that user: it could
// read the connector's own token. The protections are therefore the user's approvals, given on a page of the
// connector protected by the owner password (works with every assistant, no confirmation window needed):
//
//   - command without risk (short list of read commands, no shell operators, no sensitive or outside path):
//     asked the FIRST time only; once approved, those run without asking;
//   - any other command: asked, and the user chooses: this command only, or 15 min / 1 h / 4 h / 24 h during which
//     the other commands of the same assistant run without asking;
//   - a command that names the connector's folders (or runs in them): asked every time, once, whatever the grants.
//
// The output sent back to the AI has the connector's secrets masked (cPanel token, mailbox passwords…).
// Every command run is logged (without its output) in terminal.log, next to the connections file.
import { generatedSecrets } from "./secrets.js";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { appendFileSync, chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { isDenied } from "./config.js";
import { connectorConflicts } from "./connector.js";
import { inWorkspace, workspaceOf } from "./workspace.js";
import { branchOff } from "./rights.js";
import type { Context } from "./tools.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

export type Kind = "safe" | "risky" | "connector" | "outside" | "write";

export interface Classification {
  kind: Kind;
  /** Why the command is not "without risk", or what it touches */
  notes: string[];
}

export interface Approval {
  id: string;
  clientId: string;
  clientName: string;
  command: string;
  cwd: string;
  reason: string;
  kind: Kind;
  notes: string[];
  created: number;
  expires: number;
  status: "pending" | "approved" | "denied" | "used";
  /** Minutes of free use granted with it (risky commands only); 0 = this command only */
  grantMinutes?: number;
  /** "write" = an action of a write tool (v2): tool name, arguments stored when asked, what it does */
  type?: "terminal" | "write";
  tool?: string;
  args?: Record<string, unknown>;
  undo?: string;
}

interface TerminalState {
  /** Old setting (before 0.29.0): commands without risk pre-approved for every assistant */
  safeApproved: boolean;
  /** Assistants for which commands without risk run without asking (each connection approves for itself) */
  safeFor: string[];
  grants: { clientId: string; until: number }[];
  approvals: Approval[];
}

const APPROVAL_TTL = 10 * 60_000;
export const GRANT_CHOICES = [0, 15, 60, 240, 1440];

// ---------------------------------------------------------------- classification

const SAFE_COMMANDS = new Set(["ls", "pwd", "du", "df", "wc", "head", "tail", "cat", "grep", "stat", "file", "whoami", "id", "date", "uptime", "which", "free", "tree", "md5sum", "sha256sum", "diff", "find", "git", "php", "node", "npm", "composer"]);
const VERSION_ONLY = new Set(["php", "node", "npm", "composer"]);
const GIT_READ = new Set(["status", "log", "diff", "show", "branch", "describe", "rev-parse", "remote", "tag"]);
const FIND_WRITES = /^-(exec|execdir|ok|okdir|delete|fprint|fprint0|fprintf|fls)$/;
const GIT_BAD_OPT = /^(--output|-o$|--ext-diff|--exec|-c$|--config|--upload-pack|--receive-pack|--textconv|--no-index|-d$|-D$|--delete|-m$|-M$|--move|--set-upstream|-u$|--edit|add$|rm$|set-url$|remove$|rename$)/;
const SHELL_CHARS = /[;&|<>`$(){}\\*?[\]!\n\r#=]/;

/** Splits a command into words; null if it cannot be split simply (unbalanced quotes). */
function words(cmd: string): string[] | null {
  const out: string[] = [];
  let cur = "", q: string | null = null, has = false;
  for (const ch of cmd) {
    if (q) { if (ch === q) q = null; else cur += ch; continue; }
    if (ch === "'" || ch === '"') { q = ch; has = true; continue; }
    if (ch === " " || ch === "\t") { if (has || cur) out.push(cur); cur = ""; has = false; continue; }
    cur += ch;
  }
  if (q) return null;
  if (has || cur) out.push(cur);
  return out;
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

export function homeOf(ctx: Context) {
  return (ctx.home ?? `/home/${ctx.cfg.username}`).replace(/\/$/, "");
}

/** Folder the command runs in: inside the workspace (default: the workspace itself), relative paths start there. */
export function resolveCwd(ctx: Context, cwd?: string): string {
  const home = homeOf(ctx);
  const ws = workspaceOf(ctx);
  let p = (cwd ?? "").trim().replace(/^~(?=\/|$)/, home) || ws;
  if (!p.startsWith("/")) p = `${ws}/${p}`;
  p = norm(p);
  if (p !== home && !p.startsWith(home + "/")) throw new Error(`The folder must be inside the account (${home}).`);
  if (!inWorkspace(ctx, p)) throw new Error(`The folder must be inside your workspace (${ws}).`);
  return p;
}

/**
 * With a workspace smaller than the home folder: what in the command may reach outside it. Not a sandbox (a
 * script can still go elsewhere): such commands are asked every time, never covered by a duration.
 */
function outsideWorkspace(ctx: Context, command: string, cwd: string): string[] {
  const ws = workspaceOf(ctx);
  if (ws === homeOf(ctx)) return [];
  const home = homeOf(ctx);
  const notes: string[] = [];
  const tokens = command.split(/[\s;&|<>()`{}=,'"]+/).filter(Boolean);
  for (const t of tokens) {
    if (/^(cd|pushd|popd|chroot)$/.test(t)) notes.push(`changes folder (${t}): may leave the workspace`);
    else if (/^\$|\$\{?HOME/.test(t)) notes.push(`variable: may point outside the workspace (${t})`);
    else if (t.split("/").includes("..")) {
      const p = norm(`${cwd}/${t}`);
      if (!inWorkspace(ctx, p)) notes.push(`path outside the workspace: ${p}`);
    } else if (t.startsWith("~") || t.startsWith("/")) {
      const p = norm(t.replace(/^~(?=\/|$)/, home));
      if (!inWorkspace(ctx, p)) notes.push(`path outside the workspace: ${p}`);
    }
  }
  return [...new Set(notes)];
}

export async function classify(ctx: Context, command: string, cwd: string): Promise<Classification> {
  const home = homeOf(ctx);
  const notes: string[] = [];
  const connector = await connectorConflicts(ctx, { paths: [cwd], text: command });
  // Also catch a connector folder named relative to the working folder
  const w = words(command.trim());
  const pathsInCmd = (w ?? []).filter((x) => x && !x.startsWith("-")).slice(1).map((x) => norm((x.startsWith("/") ? x : x.startsWith("~") ? x.replace(/^~/, home) : `${cwd}/${x}`)));
  // A command that walks folders (or an unknown one, e.g. rm -rf ~) touches what is below its paths.
  const first = w?.[0] ?? "";
  const recursive = !SAFE_COMMANDS.has(first) || ["find", "du", "tree"].includes(first) || (w ?? []).some((a) => /^-[a-zA-Z]*[rR]/.test(a) || a === "--recursive");
  const more = pathsInCmd.length ? await connectorConflicts(ctx, { paths: pathsInCmd, recursive }) : [];
  // One reason per connector folder (the text check and the path check often name the same one).
  const byFolder = new Map<string, string>();
  for (const m of [...connector, ...more]) {
    const key = m.split(" ").pop() ?? m;
    if (!byFolder.has(key)) byFolder.set(key, m);
  }
  const touches = [...byFolder.values()];
  if (touches.length) return { kind: "connector", notes: touches };
  const out = outsideWorkspace(ctx, command, cwd);
  if (out.length) return { kind: "outside", notes: out };

  if (!command.trim()) return { kind: "risky", notes: ["empty command"] };
  if (SHELL_CHARS.test(command)) notes.push("uses shell operators, variables, wildcards or redirections");
  if (!w || !w.length) notes.push("cannot be read simply (quotes)");
  else {
    const [cmd, ...args] = w;
    if (!SAFE_COMMANDS.has(cmd)) notes.push(`"${cmd}" is not in the list of read commands`);
    else if (VERSION_ONLY.has(cmd) && !(args.length === 1 && /^(-v|--version|-V)$/.test(args[0]))) notes.push(`${cmd}: only the version is read without risk`);
    else if (cmd === "git") {
      const sub = args.find((a) => !a.startsWith("-"));
      if (!sub || !GIT_READ.has(sub)) notes.push(`git ${sub ?? ""}: not a read sub-command`);
      if (args.some((a) => GIT_BAD_OPT.test(a))) notes.push("git: option that writes or runs a program");
      if ((sub === "branch" || sub === "tag" || sub === "remote") && args.filter((a) => !a.startsWith("-")).length > 1) notes.push(`git ${sub} with a name: may create or change`);
    } else if (cmd === "find" && args.some((a) => FIND_WRITES.test(a))) notes.push("find: option that writes, deletes or runs a program");
    for (const p of pathsInCmd) {
      if (p !== home && !p.startsWith(home + "/")) notes.push(`path outside the account: ${p}`);
      const hit = isDenied(p, ctx.cfg.fileDenyPatterns);
      if (hit) notes.push(`sensitive path (${hit}): ${p}`);
    }
  }
  return { kind: notes.length ? "risky" : "safe", notes };
}

// ---------------------------------------------------------------- secrets

export function secretsOf(ctx: Context): string[] {
  const s = new Set<string>();
  const add = (v?: string) => { if (v && v.length >= 6) s.add(v); };
  add(ctx.cfg.token);
  add(ctx.settings?.cpanel?.api_token);
  add(ctx.settings?.remote?.passwordHash);
  for (const v of ctx.settings?.generatedSecrets ?? []) add(v);
  for (const v of generatedSecrets()) add(v);
  for (const a of ctx.settings?.mail?.accounts ?? []) add((a as any).password);
  // Secret of the management panel's sessions
  try { if (ctx.settings?.remote?.statePath) add(readFileSync(join(dirname(ctx.settings.remote.statePath), "admin-secret"), "utf8").trim()); } catch { /* none yet */ }
  return [...s].sort((a, b) => b.length - a.length);
}

export function mask(text: string, secrets: string[]): string {
  let t = text;
  for (const v of secrets) t = t.split(v).join("[masked]");
  return t
    .replace(/\b[A-Z0-9]{32}\b/g, "[masked: cPanel token?]")
    .replace(/scrypt\$[^\s"']+/g, "[masked]")
    .replace(/("(?:api_token|password|client_secret|owner_password_hash)"\s*:\s*")[^"]*"/g, '$1[masked]"');
}

// ---------------------------------------------------------------- service

export interface RunResult {
  exit_code: number | null;
  signal?: string;
  timed_out: boolean;
  duration_ms: number;
  stdout: string;
  stderr: string;
  truncated: boolean;
}

export class TerminalService {
  readonly statePath: string;
  readonly logPath: string;
  constructor(readonly ctx: Context, readonly publicUrl: string, dir: string) {
    this.statePath = join(dir, "terminal-state.json");
    this.logPath = join(dir, "terminal.log");
  }

  // State is kept in a file (mode 600): several server processes may answer.
  load(): TerminalState {
    try {
      const d = JSON.parse(readFileSync(this.statePath, "utf8"));
      return { safeApproved: d.safeApproved === true, safeFor: Array.isArray(d.safeFor) ? d.safeFor.filter((x: unknown) => typeof x === "string") : [], grants: Array.isArray(d.grants) ? d.grants : [], approvals: Array.isArray(d.approvals) ? d.approvals : [] };
    } catch {
      return { safeApproved: false, safeFor: [], grants: [], approvals: [] };
    }
  }
  save(st: TerminalState) {
    const t = Date.now();
    st.grants = st.grants.filter((g) => g.until > t);
    st.approvals = st.approvals.filter((a) => a.expires > t - 3600_000).slice(-50);
    mkdirSync(dirname(this.statePath), { recursive: true, mode: 0o700 });
    const tmp = this.statePath + ".tmp";
    writeFileSync(tmp, JSON.stringify(st, null, 1), { mode: 0o600 });
    renameSync(tmp, this.statePath);
  }

  grantUntil(clientId: string): number | null {
    const g = this.load().grants.filter((x) => x.clientId === clientId && x.until > Date.now());
    return g.length ? Math.max(...g.map((x) => x.until)) : null;
  }

  createApproval(a: Omit<Approval, "id" | "created" | "expires" | "status">): Approval {
    const st = this.load();
    const ap: Approval = { ...a, id: randomBytes(24).toString("base64url"), created: Date.now(), expires: Date.now() + APPROVAL_TTL, status: "pending" };
    st.approvals.push(ap);
    this.save(st);
    return ap;
  }

  getApproval(id: string): Approval | undefined {
    return this.load().approvals.find((a) => a.id === id);
  }

  /** Called by the approval page once the owner password is checked. */
  decide(id: string, allow: boolean, grantMinutes = 0): Approval | undefined {
    const st = this.load();
    const a = st.approvals.find((x) => x.id === id);
    if (!a || a.status !== "pending" || a.expires < Date.now()) return undefined;
    a.status = allow ? "approved" : "denied";
    if (allow && a.kind === "risky" && GRANT_CHOICES.includes(grantMinutes) && grantMinutes > 0) {
      a.grantMinutes = grantMinutes;
      st.grants.push({ clientId: a.clientId, until: Date.now() + grantMinutes * 60_000 });
    }
    if (allow && a.kind === "safe" && !st.safeFor.includes(a.clientId)) st.safeFor.push(a.clientId);
    this.save(st);
    this.log({ event: allow ? "approved" : "denied", client: a.clientName, command: a.command, cwd: a.cwd, kind: a.kind, grant_minutes: a.grantMinutes ?? 0 });
    return a;
  }

  /** Takes an approved approval for this client, once. */
  consume(id: string, clientId: string): Approval | string {
    const st = this.load();
    const a = st.approvals.find((x) => x.id === id);
    if (!a || a.clientId !== clientId) return "Unknown approval for this assistant.";
    if (a.status === "pending") return a.expires < Date.now() ? "This approval request expired (10 minutes). Ask again." : "Not approved yet: the user has not validated the page.";
    if (a.status === "denied") return "The user refused this command.";
    if (a.status === "used") return "This approval was already used.";
    a.status = "used";
    this.save(st);
    return a;
  }

  isSafeApproved(clientId: string) {
    const st = this.load();
    return st.safeApproved || st.safeFor.includes(clientId);
  }

  revoke(): { grants: number; safe_reset: boolean } {
    const st = this.load();
    const n = st.grants.length;
    const safe = st.safeApproved || st.safeFor.length > 0;
    st.grants = [];
    st.safeApproved = false;
    st.safeFor = [];
    st.approvals = st.approvals.filter((a) => a.status !== "pending" && a.status !== "approved");
    this.save(st);
    this.log({ event: "revoked" });
    return { grants: n, safe_reset: safe };
  }

  log(entry: Record<string, unknown>) {
    try {
      mkdirSync(dirname(this.logPath), { recursive: true, mode: 0o700 });
      appendFileSync(this.logPath, JSON.stringify({ time: new Date().toISOString(), ...entry }) + "\n", { mode: 0o600 });
      chmodSync(this.logPath, 0o600);
    } catch { /* the log must not stop the command */ }
  }

  history(limit: number) {
    if (!existsSync(this.logPath)) return [];
    const lines = readFileSync(this.logPath, "utf8").trim().split("\n").filter(Boolean).slice(-limit);
    return lines.map((l) => { try { return JSON.parse(l); } catch { return { raw: l }; } }).reverse();
  }

  run(command: string, cwd: string, timeoutSeconds: number): Promise<RunResult> {
    const max = this.ctx.settings!.terminal.maxOutputKb * 1024;
    const secrets = secretsOf(this.ctx);
    const home = homeOf(this.ctx);
    return new Promise((resolve) => {
      const start = Date.now();
      // Minimal environment: nothing of the connector's own environment is passed on.
      const env = { HOME: home, USER: this.ctx.cfg.username, LOGNAME: this.ctx.cfg.username, PATH: process.env.PATH ?? "/usr/local/bin:/usr/bin:/bin", LANG: "C.UTF-8", TERM: "dumb" };
      const child = spawn("/bin/bash", ["-c", command], { cwd, env, stdio: ["ignore", "pipe", "pipe"], detached: true });
      let out: Buffer = Buffer.alloc(0), err: Buffer = Buffer.alloc(0), truncated = false, timedOut = false;
      const take = (buf: Buffer, chunk: Buffer): Buffer => {
        if (buf.length >= max) { truncated = true; return buf; }
        const next = Buffer.concat([buf, chunk]);
        if (next.length > max) { truncated = true; return next.subarray(0, max); }
        return next;
      };
      child.stdout.on("data", (c: Buffer) => (out = take(out, c)));
      child.stderr.on("data", (c: Buffer) => (err = take(err, c)));
      const timer = setTimeout(() => {
        timedOut = true;
        try { process.kill(-child.pid!, "SIGKILL"); } catch { child.kill("SIGKILL"); }
      }, timeoutSeconds * 1000);
      const done = (code: number | null, signal: NodeJS.Signals | null) => {
        clearTimeout(timer);
        resolve({
          exit_code: code,
          signal: signal ?? undefined,
          timed_out: timedOut,
          duration_ms: Date.now() - start,
          stdout: mask(out.toString("utf8"), secrets),
          stderr: mask(err.toString("utf8"), secrets),
          truncated,
        });
      };
      child.on("error", (e) => { clearTimeout(timer); resolve({ exit_code: null, timed_out: false, duration_ms: Date.now() - start, stdout: "", stderr: mask(String(e.message), secrets), truncated: false }); });
      child.on("close", done);
    });
  }

  approvalUrl(id: string) {
    return `${this.publicUrl.replace(/\/+$/, "")}/approve/${id}`;
  }
}

// ---------------------------------------------------------------- tools

const text = (t: string, isError = false) => ({ content: [{ type: "text" as const, text: t }], ...(isError ? { isError: true } : {}) });
const callerOf = (extra: any) => String(extra?.authInfo?.clientId ?? "local");

export function registerTerminalTools(server: McpServer, ctx: Context, svc: TerminalService, clientName: (id: string) => string) {
  const maxTimeout = ctx.settings!.terminal.timeoutSeconds;
  if (!branchOff("terminal_command_run", ctx.branchesOff)) server.registerTool(
    "terminal_command_run",
    {
      title: "Run a shell command on the server (user approval)",
      description:
        "Runs one bash command as the cPanel user, in a folder of the account. The user approves on a page of the connector: read commands without risk once for all, others for this command or for a duration they choose, anything touching the connector every time. If approval is needed, give the user the approval_url, wait for them, then call again with approval_id only. Secrets are masked in the output",
      inputSchema: {
        command: z.string().min(1).max(2000).optional().describe("The command (bash). Not needed with approval_id"),
        cwd: z.string().max(500).optional().describe("Folder, relative to your workspace (default: the workspace; see workspace_info_get)"),
        reason: z.string().min(5).max(300).optional().describe("Why, shown to the user (required for a new command)"),
        timeout_seconds: z.number().int().min(5).max(600).optional().describe(`Default and maximum: ${maxTimeout}`),
        approval_id: z.string().max(100).optional().describe("Run the command the user just approved"),
      },
      annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
    },
    async (args: any, extra: any) => {
      const client = callerOf(extra);
      const timeout = Math.min(args.timeout_seconds ?? maxTimeout, maxTimeout);
      let command: string, cwd: string, how: string, kind: Kind;
      if (args.approval_id) {
        const a = svc.consume(String(args.approval_id), client);
        if (typeof a === "string") return text(a, true);
        command = a.command; cwd = a.cwd; kind = a.kind;
        how = a.kind === "safe" ? "approved (commands without risk no longer ask)" : a.grantMinutes ? `approved, and free for ${a.grantMinutes} min` : "approved for this command";
      } else {
        if (!args.command) return text("Give a command (or an approval_id).", true);
        if (!args.reason) return text("Give a reason: it is shown to the user.", true);
        command = String(args.command);
        try { cwd = resolveCwd(ctx, args.cwd); } catch (e) { return text((e as Error).message, true); }
        const cls = await classify(ctx, command, cwd);
        kind = cls.kind;
        const until = svc.grantUntil(client);
        if (cls.kind === "safe" && svc.isSafeApproved(client)) how = "without risk (approved once for all)";
        else if (cls.kind === "risky" && until) how = `free until ${new Date(until).toISOString()}`;
        else {
          if (cls.kind === "connector" && ctx.settings?.connectorProtection.ask === false) {
            return text(`Refused: this command concerns the connector itself (${cls.notes.join("; ")}), and connector_protection.ask = false.`, true);
          }
          const ap = svc.createApproval({ clientId: client, clientName: clientName(client), command, cwd, reason: String(args.reason), kind: cls.kind, notes: cls.notes });
          return text(JSON.stringify({
            status: "approval_required",
            approval_url: svc.approvalUrl(ap.id),
            approval_id: ap.id,
            kind: cls.kind,
            why: cls.notes,
            expires_in_minutes: 10,
            next: "Give approval_url to the user: they check the command and approve it with the owner password. When they say it is done, call terminal_command_run again with approval_id only. Do not open the link yourself.",
          }, null, 2));
        }
      }
      const r = await svc.run(command, cwd, timeout);
      svc.log({ event: "run", client: clientName(client), command, cwd, kind, how, exit_code: r.exit_code, timed_out: r.timed_out, duration_ms: r.duration_ms });
      return text(JSON.stringify({ command, cwd, approval: how, ...r }, null, 2), r.exit_code !== 0);
    }
  );

  if (!branchOff("terminal_history_list", ctx.branchesOff)) server.registerTool(
    "terminal_history_list",
    {
      title: "Commands run and approvals",
      description: "Latest terminal events (approvals, refusals, commands run with exit code), newest first; no output is kept. Also the current grants",
      inputSchema: { limit: z.number().int().min(1).max(200).default(30) },
      annotations: { readOnlyHint: true },
    },
    async ({ limit }: { limit: number }, extra: any) => {
      const st = svc.load();
      return text(JSON.stringify({
        commands_without_risk: st.safeApproved || st.safeFor.includes(callerOf(extra)) ? "run without asking for you (approved once)" : "asked the first time",
        grants: st.grants.filter((g) => g.until > Date.now()).map((g) => ({ assistant: clientName(g.clientId), until: new Date(g.until).toISOString() })),
        events: svc.history(limit ?? 30),
      }, null, 2));
    }
  );

  if (!branchOff("terminal_permissions_revoke", ctx.branchesOff)) server.registerTool(
    "terminal_permissions_revoke",
    {
      title: "Withdraw terminal permissions",
      description: "Ends every duration granted and the 'without risk' pre-approval: every command asks again. No confirmation, since access shrinks",
      inputSchema: {},
      annotations: { readOnlyHint: false, destructiveHint: false },
    },
    async () => text(JSON.stringify(svc.revoke()))
  );
}

export const TERMINAL_TOOLS = ["terminal_command_run", "terminal_history_list", "terminal_permissions_revoke"];
