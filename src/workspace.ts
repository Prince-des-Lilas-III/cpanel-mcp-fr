// Settings, rights and workspace of each connection.
//
// A connection is an assistant authorised on the connector (OAuth client id) or a fixed key ("key:<name>").
// "connections"."<id>" in the settings file overrides, for that connection only, the general settings: profile
// (toolsets), tools turned off, write tools, terminal, terminal time limit, pagination, workspace.
//
// The workspace is the folder where the AI may see and change files. Every cPanel call that names a file or a
// folder (Fileman, DirectoryIndexes, DirectoryPrivacy, Restore) goes through a guard that refuses a path
// outside it; relative paths start from it; the terminal runs in it and asks every time for a command that
// names a path outside it. The AI can read the absolute path of its workspace with workspace_info_get.
import { CpanelError, type CpanelClient } from "./cpanel.js";
import { isDenied } from "./config.js";
import type { ConnectionSettings } from "./settings.js";
import type { Context } from "./tools.js";

export interface Connection {
  /** Client id ("local" in local mode) */
  id: string;
  /** Name shown to the user and the AI */
  name: string;
  /** Its own settings, if any */
  own?: ConnectionSettings;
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

export const homeDir = (ctx: Context) => (ctx.home ?? `/home/${ctx.cfg.username}`).replace(/\/+$/, "");

/** Absolute workspace from a setting (relative to the home folder, "~/…", or absolute inside it). */
export function resolveWorkspace(home: string, value: string | undefined, deny: string[] = []): string {
  if (!value || !value.trim()) return home;
  let p = value.trim().replace(/^~(?=\/|$)/, home);
  if (!p.startsWith("/")) p = `${home}/${p}`;
  p = norm(p);
  if (p !== home && !p.startsWith(home + "/")) throw new Error(`The workspace must be inside the home folder (${home}): ${value}`);
  const hit = isDenied(p, deny);
  if (hit) throw new Error(`The workspace cannot be a blocked folder (${hit}): ${value}`);
  return p;
}

export function workspaceOf(ctx: Context): string {
  return ctx.workspace ?? homeDir(ctx);
}

export function inWorkspace(ctx: Context, abs: string): boolean {
  const ws = workspaceOf(ctx);
  const p = norm(abs);
  return p === ws || p.startsWith(ws === "/" ? "/" : ws + "/");
}

/** Absolute path of a path given by the AI: relative paths start from the workspace. */
export function absFromWorkspace(ctx: Context, input: string): string {
  const ws = workspaceOf(ctx);
  const home = homeDir(ctx);
  let p = (input ?? "").trim().replace(/^~(?=\/|$)/, home) || ws;
  if (!p.startsWith("/")) p = `${ws}/${p}`;
  return norm(p);
}

export function outsideError(ctx: Context, path: string): CpanelError {
  return new CpanelError(`Outside your workspace (${workspaceOf(ctx)}): ${path}. Ask the user to widen it in the connector's panel if needed.`, "api");
}

// ---------------------------------------------------------------- guarded client

const FS_MODULES = new Set(["Fileman", "DirectoryIndexes", "DirectoryPrivacy", "Restore"]);
const PATH_KEYS = ["dir", "path", "sourcefiles", "destfiles", "file", "filepath"];

/** The paths a cPanel call names, absolute. */
export function pathsOfCall(home: string, module: string, func: string, params: Record<string, unknown>): string[] {
  if (!FS_MODULES.has(module) || (module === "Fileman" && func === "getabsdir")) return [];
  const out: string[] = [];
  const toAbs = (v: string) => {
    // Restore takes paths relative to the home folder, "/" being the home folder itself.
    if (module === "Restore") return norm(`${home}/${v}`);
    return norm(v.startsWith("/") ? v : `${home}/${v}`);
  };
  for (const k of PATH_KEYS) {
    const v = params?.[k];
    if (v === undefined || v === null) continue;
    const s = String(v);
    if (k === "file") {
      // a bare file name goes with "dir"
      if (s.includes("/")) out.push(toAbs(s.startsWith("/") ? s : `${String(params.dir ?? "")}/${s}`));
      continue;
    }
    if (k === "sourcefiles" || k === "destfiles") { for (const x of s.split(",")) if (x.trim()) out.push(toAbs(x.trim())); continue; }
    out.push(toAbs(s));
  }
  return out;
}

/** A cPanel client whose file calls are limited to the workspace. */
export function guardedClient(ctx: Context, client: CpanelClient): CpanelClient {
  const check = (module: string, func: string, params: Record<string, unknown> = {}) => {
    for (const p of pathsOfCall(homeDir(ctx), module, func, params)) if (!inWorkspace(ctx, p)) throw outsideError(ctx, p);
  };
  return new Proxy(client, {
    get(target, prop, recv) {
      if (prop === "uapi" || prop === "api2") {
        return async (module: string, func: string, params: Record<string, string | number | undefined> = {}) => {
          check(module, func, params);
          return (target as any)[prop](module, func, params);
        };
      }
      const v = Reflect.get(target, prop, recv);
      return typeof v === "function" ? v.bind(target) : v;
    },
  });
}

// ---------------------------------------------------------------- per-connection context

/**
 * Context for one connection: its own settings over the general ones, its rights, its workspace.
 * `terminalAllowed`: false when the terminal cannot work at all (other system account).
 */
export function connectionCtx(base: Context, clientId: string | undefined, opts: { terminalAllowed?: boolean } = {}): Context {
  const s = base.settings;
  const id = clientId ?? "local";
  const own = s?.connections?.[id];
  const name = own?.label ?? (id === "local" ? "local" : base.clientName?.(id) ?? id);
  const ctx: Context = { ...base, connection: { id, name, own } };
  // What belongs to the connector is the same for every connection: computed once, kept on the shared context.
  Object.defineProperty(ctx, "footprint", { get: () => base.footprint, set: (v) => { base.footprint = v; }, enumerable: true, configurable: true });
  if (s) {
    ctx.settings = {
      ...s,
      write: { ...s.write, enabled: own?.write ?? s.write.enabled, approval: own?.writeApproval ?? s.write.approval ?? "always" },
      terminal: { ...s.terminal, enabled: own?.terminal ?? s.terminal.enabled, timeoutSeconds: own?.terminalTimeoutSeconds ?? s.terminal.timeoutSeconds },
      pagination: { ...s.pagination, enabled: own?.pagination ?? s.pagination.enabled },
    };
  }
  if (own?.disabledTools?.length) ctx.cfg = { ...base.cfg, disabledTools: new Set([...base.cfg.disabledTools, ...own.disabledTools]) };
  // Terminal: one service for all, offered to this connection only if its setting says so.
  if (base.approvals && opts.terminalAllowed !== false && ctx.settings?.terminal.enabled) ctx.terminal = base.approvals;
  else if (ctx.settings && !ctx.settings.terminal.enabled) ctx.terminal = undefined;
  const wsSetting = own?.workspace ?? s?.workspace;
  if (wsSetting) {
    // A wrong setting must never widen access: it gives an empty workspace that refuses everything.
    try { ctx.workspace = resolveWorkspace(homeDir(base), wsSetting, base.cfg.fileDenyPatterns); }
    catch (e) { ctx.workspace = "/nonexistent-workspace"; ctx.workspaceError = (e as Error).message; }
  }
  if (ctx.workspace && ctx.workspace !== homeDir(base)) ctx.client = guardedClient(ctx, base.client);
  return ctx;
}
