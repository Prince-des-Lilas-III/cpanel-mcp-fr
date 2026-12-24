// Write tools (v2): the common base.
//
// - Off by default: offered only with "write": { "enabled": true } in the settings file, or CPANEL_MODE=write.
// - Every action is approved by the user, never by a parameter the AI fills in:
//     local mode  → confirmation window of the client (MCP elicitation); a client without it gets a refusal;
//     remote mode → page of the connector protected by the owner password (link given to the user, as for the
//                   terminal); the AI then calls again with approval_id, and the arguments stored when it asked
//                   are the ones used.
// - An action that touches the connector itself says so in the same confirmation ("ask": false refuses it).
// - Every action, approved, refused or failed, goes to the change history (history.log, mode 600), without secrets.
import { appendFileSync, chmodSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { CpanelError } from "./cpanel.js";
import { connectorConflicts, type ConnectorTarget } from "./connector.js";
import { apacheHandlers, apacheMimeTypes, asList, collectDomains, formatRedirect, ipDenyList, resolvePath, type Context } from "./tools.js";
import { BlockList, isIP } from "node:net";
import { listOutbox } from "./outbox.js";
import { scrub } from "./secrets.js";
import { branchOff } from "./rights.js";
import { homeDir, inWorkspace, workspaceOf } from "./workspace.js";

/** Paths of an action that are outside the connection's workspace (relative paths start from the home folder). */
export function outsideTargets(ctx: Context, target?: ConnectorTarget): string[] {
  const home = homeDir(ctx);
  return (target?.paths ?? []).map((p) => (p.startsWith("/") ? p : `${home}/${p.replace(/^~\//, "")}`)).filter((p) => !inWorkspace(ctx, p));
}

export interface WritePreview {
  /** One sentence: what will change */
  summary: string;
  /** Before / after, details */
  details?: string[];
  /** How to undo it */
  undo?: string;
  /** What it touches, for the connector's protection */
  target?: ConnectorTarget;
  /** Why this action is always asked, even when simple actions run without asking (it opens access) */
  alwaysAsk?: string;
}

export interface WriteToolDef {
  name: string;
  title: string;
  description: string;
  input: Record<string, z.ZodTypeAny>;
  /** Read tool that must be available on the account for this one to be offered */
  requires: string;
  preview: (ctx: Context, args: any) => Promise<WritePreview>;
  /** Simple action (level 1: one call, no secret, easy to undo): may run without asking when the user chose so */
  simple?: boolean;
  run: (ctx: Context, args: any) => Promise<unknown>;
}

export function writeEnabled(ctx: Context): boolean {
  return ctx.cfg.mode === "write" || ctx.settings?.write?.enabled === true;
}

const SECRET_KEY = /pass|secret|token|key|auth/i;
export function maskArgs(args: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(args ?? {})) {
    if (SECRET_KEY.test(k)) out[k] = "[masked]";
    // Long texts (file contents…) are not copied whole into the history: start and size only.
    else if (typeof v === "string" && v.length > 120) out[k] = `${v.slice(0, 80)}… [${Buffer.byteLength(v)} bytes]`;
    else out[k] = v;
  }
  return out;
}

// ---------------------------------------------------------------- change history

export class ChangeHistory {
  constructor(readonly path: string, readonly extraSecrets: () => string[] = () => []) {}
  add(entry: Record<string, unknown>) {
    try {
      mkdirSync(dirname(this.path), { recursive: true, mode: 0o700 });
      appendFileSync(this.path, scrub(JSON.stringify({ time: new Date().toISOString(), ...entry }), this.extraSecrets()) + "\n", { mode: 0o600 });
      chmodSync(this.path, 0o600);
    } catch { /* the history must not stop the action */ }
  }
  list(limit: number, tool?: string) {
    if (!existsSync(this.path)) return [];
    return readFileSync(this.path, "utf8").trim().split("\n").filter(Boolean)
      .map((l) => { try { return JSON.parse(l); } catch { return { raw: l }; } })
      .filter((e) => !tool || e.tool === tool)
      .slice(-limit)
      .reverse();
  }
}

export function historyPath(ctx: Context): string {
  const s = ctx.settings;
  if (ctx.remoteMode && s?.remote?.statePath) return join(dirname(s.remote.statePath), "history.log");
  return join(dirname(s?.path ?? join(process.env.HOME ?? ".", ".config/cpanel-mcp-fr/config.json")), "history.log");
}

// ---------------------------------------------------------------- registration

// Every answer goes through scrub(): a generated password can never reach the AI, even inside an error.
const text = (t: string, isError = false) => ({ content: [{ type: "text" as const, text: scrub(t) }], ...(isError ? { isError: true } : {}) });
const callerOf = (extra: any) => String(extra?.authInfo?.clientId ?? "local");

export function registerWriteTools(server: McpServer, ctx: Context, tools: WriteToolDef[], history: ChangeHistory): string[] {
  const names: string[] = [];
  const who = (id: string) => (ctx.connection?.id === id ? ctx.connection.name : id === "local" ? "local" : ctx.clientName?.(id) ?? id);
  for (const t of tools) {
    names.push(t.name);
    server.registerTool(
      t.name,
      {
        title: t.title,
        description: `${t.description}. Changes the account: the user approves each action${ctx.remoteMode ? " on a page of the connector (give them approval_url, then call again with approval_id only)" : " in a confirmation window"}`,
        inputSchema: {
          ...t.input,
          reason: z.string().trim().min(5).max(300).optional().describe("Why you do this, in a short sentence for the user (required for a new action; shown on the approval page and kept in the change history)"),
          ...(ctx.remoteMode ? { approval_id: z.string().max(100).optional().describe("Run the action the user just approved (other arguments are ignored)") } : {}),
        },
        annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      },
      async (rawArgs: any, extra: any) => {
        const client = callerOf(extra);
        let args: any = { ...(rawArgs ?? {}) };
        delete args.approval_id;
        let reason = String(args.reason ?? "").trim();
        delete args.reason;
        let target: string[] = [];
        let preview: WritePreview;
        let how: string;
        try {
          if (ctx.remoteMode && rawArgs?.approval_id) {
            const store = ctx.approvals;
            if (!store) return text("Approvals are not available.", true);
            const a = store.consume(String(rawArgs.approval_id), client);
            if (typeof a === "string") return text(a, true);
            if (a.type !== "write" || a.tool !== t.name) return text(`This approval is for ${a.tool ?? "another action"}, not ${t.name}.`, true);
            args = a.args ?? {};
            preview = { summary: a.command, details: a.notes, undo: a.undo };
            reason = a.reason;
            target = a.cwd ? a.cwd.split("\n").filter(Boolean) : [];
            how = "approved on the connector's page";
          } else {
            if (reason.length < 5) return text("Give a reason: one short sentence saying why you make this change. It is shown to the user and kept in the change history.", true);
            preview = await t.preview(ctx, args);
            target = preview.target?.paths ?? preview.target?.domains ?? (preview.target?.text ? [preview.target.text] : []);
            const outside = outsideTargets(ctx, preview.target);
            if (outside.length) {
              history.add({ tool: t.name, summary: preview.summary, target, reason, args: maskArgs(args), outcome: "refused", why: "outside the workspace", client: who(client) });
              return text(`Refused: outside your workspace (${workspaceOf(ctx)}): ${outside.join(", ")}.`, true);
            }
            const conflicts = preview.target ? await connectorConflicts(ctx, preview.target) : [];
            if (conflicts.length && ctx.settings?.connectorProtection.ask === false) {
              history.add({ tool: t.name, summary: preview.summary, target, reason, args: maskArgs(args), outcome: "refused", why: "touches the connector (ask = false)", client: who(client) });
              return text(`Refused: this action concerns the connector itself (${conflicts.join("; ")}), and connector_protection.ask = false.`, true);
            }
            // Simple action, and the user chose not to be asked for those: done at once (never when it touches the
            // connector). Every guard above (working folder, blocked paths, no overwrite) has already run.
            if (t.simple && !conflicts.length && !preview.alwaysAsk && ctx.settings?.write?.approval === "connector_only") {
              how = "without asking (simple action; setting: ask only for the connector)";
            } else if (ctx.remoteMode) {
              const store = ctx.approvals;
              if (!store) return text("Approvals are not available.", true);
              const ap = store.createApproval({
                type: "write", tool: t.name, args, undo: preview.undo,
                clientId: client, clientName: ctx.clientName?.(client) ?? client,
                command: preview.summary, cwd: target.join("\n"), reason,
                kind: conflicts.length ? "connector" : "write",
                notes: [...(preview.details ?? []), ...conflicts.map((c) => `Connecteur : ${c}`), ...(preview.alwaysAsk ? [`Attention : ${preview.alwaysAsk}${ctx.settings?.write?.approval === "connector_only" ? " (toujours demandé, même sans demande pour les actions simples)" : ""}`] : [])],
              });
              history.add({ tool: t.name, summary: preview.summary, target, reason, args: maskArgs(args), outcome: "asked", client: who(client) });
              return text(JSON.stringify({
                status: "approval_required",
                approval_url: store.approvalUrl(ap.id),
                approval_id: ap.id,
                action: preview.summary,
                details: preview.details,
                ...(preview.alwaysAsk ? { why_asked: `${preview.alwaysAsk} (always asked, even when simple changes run without asking)` } : conflicts.length ? { why_asked: "touches the connector itself" } : {}),
                undo: preview.undo,
                expires_in_minutes: 10,
                next: "Give approval_url to the user: they check the action and approve it with the owner password. When they say it is done, call this tool again with approval_id only. Do not open the link yourself.",
              }, null, 2));
            } else {
            // local mode: confirmation window of the client
            if (!server.server.getClientCapabilities()?.elicitation) {
              return text("Refused: your client cannot show a confirmation window, so this action cannot be approved.", true);
            }
            const r = await server.server.elicitInput({
              message:
                `${conflicts.length ? "⚠️ Cette action touche le connecteur lui-même :\n• " + conflicts.join("\n• ") + "\n\n" : ""}` +
                `Action demandée par l'IA : ${preview.summary}\n` +
                `${(preview.details ?? []).map((d) => "• " + d).join("\n")}${preview.alwaysAsk ? `\n⚠️ Attention : ${preview.alwaysAsk}` : ""}${preview.undo ? `\nPour annuler : ${preview.undo}` : ""}`,
              requestedSchema: { type: "object", properties: { allow: { type: "boolean", title: "Autoriser cette action", default: false } }, required: ["allow"] },
            });
            if (r.action !== "accept" || r.content?.allow !== true) {
              history.add({ tool: t.name, summary: preview.summary, target, reason, args: maskArgs(args), outcome: "refused", client: who(client) });
              return text("Refused by the user: nothing was changed.", true);
            }
            how = "approved in the confirmation window";
            }
          }
        } catch (e) {
          return text(e instanceof CpanelError ? e.message : `Unexpected error: ${(e as Error).message}`, true);
        }
        try {
          const result = await t.run(ctx, args);
          history.add({ tool: t.name, summary: preview.summary, target, reason, args: maskArgs(args), outcome: "done", how, undo: preview.undo, client: who(client) });
          return text(JSON.stringify({ done: preview.summary, approval: how, undo: preview.undo, result }, null, 2));
        } catch (e) {
          const msg = e instanceof CpanelError ? e.message : `Unexpected error: ${(e as Error).message}`;
          history.add({ tool: t.name, summary: preview.summary, target, reason, args: maskArgs(args), outcome: "failed", error: msg, how, client: who(client) });
          return text(msg, true);
        }
      }
    );
  }

  // Preview of an action without doing it (and how to undo it, with the last time it was done).
  const byName = new Map(tools.map((t) => [t.name, t]));
  const on = (name: string) => !branchOff(name, ctx.branchesOff);
  if (tools.length && on("diagnostics_impact_get")) {
    server.registerTool(
      "diagnostics_impact_get",
      {
        title: "Impact of a change, before doing it",
        description:
          "Shows what a write action would change (before / after), whether it touches the connector, how it would be approved and how to undo it, without changing anything. Also gives the last time this action was done and its undo",
        inputSchema: {
          tool: z.enum(tools.map((t) => t.name) as [string, ...string[]]).describe("Write tool to preview"),
          args: z.record(z.string(), z.any()).default({}).describe("Arguments you would give to that tool"),
        },
        annotations: { readOnlyHint: true },
      },
      async ({ tool, args }: { tool: string; args: Record<string, unknown> }) => {
        const t = byName.get(tool)!;
        const parsed = z.object(t.input).strict().safeParse(args ?? {});
        if (!parsed.success) return text(`Invalid arguments for ${tool}: ${parsed.error.issues.map((i) => `${i.path.join(".") || "args"}: ${i.message}`).join("; ")}`, true);
        try {
          const preview = await t.preview(ctx, parsed.data);
          const conflicts = preview.target ? await connectorConflicts(ctx, preview.target) : [];
          const outside = outsideTargets(ctx, preview.target);
          const last = history.list(200, tool).find((e: any) => e.outcome === "done");
          return text(JSON.stringify({
            changes_nothing: true,
            tool,
            would_do: preview.summary,
            before_after: preview.details ?? [],
            undo: preview.undo ?? "no automatic undo for this action",
            touches_connector: conflicts,
            outside_workspace: outside,
            would_be: outside.length ? `refused (outside your workspace ${workspaceOf(ctx)})` : conflicts.length && ctx.settings?.connectorProtection.ask === false
              ? "refused (touches the connector, connector_protection.ask = false)"
              : t.simple && !conflicts.length && !preview.alwaysAsk && ctx.settings?.write?.approval === "connector_only"
                ? "done at once, without asking (simple action; setting: ask only for the connector)"
                : ctx.remoteMode ? "approved by the user on a page of the connector" : "approved by the user in a confirmation window",
            ...(preview.alwaysAsk ? { always_asked: preview.alwaysAsk } : {}),
            last_done: last ? { time: last.time, summary: last.summary, undo: last.undo } : null,
          }, null, 2));
        } catch (e) {
          return text(e instanceof CpanelError ? e.message : `Unexpected error: ${(e as Error).message}`, true);
        }
      }
    );
    names.push("diagnostics_impact_get");
  }

  if (on("outbox_files_list")) server.registerTool(
    "outbox_files_list",
    {
      title: "Files waiting in the outbox",
      description:
        "Names, sizes and dates of the files the user put in the outbox, the only folder files may be taken from to be sent to the account. Never shows their content",
      inputSchema: { limit: z.number().int().min(1).max(500).default(200) },
      annotations: { readOnlyHint: true },
    },
    async ({ limit }: { limit: number }) => {
      const r = listOutbox(ctx, limit ?? 200);
      return text(JSON.stringify({ ...r, note: r.exists ? undefined : "The outbox does not exist yet: the user creates this folder and puts the files there." }, null, 2));
    }
  );
  if (on("outbox_files_list")) names.push("outbox_files_list");

  if (on("history_changes_list")) server.registerTool(
    "history_changes_list",
    {
      title: "Changes made through the connector",
      description: "History of write actions: asked, approved, refused, done or failed, with what changed and how to undo it; newest first; no secrets",
      inputSchema: { limit: z.number().int().min(1).max(200).default(30), tool: z.string().max(80).optional() },
      annotations: { readOnlyHint: true },
    },
    async ({ limit, tool }: { limit: number; tool?: string }) => text(JSON.stringify(history.list(limit ?? 30, tool), null, 2))
  );
  if (on("history_changes_list")) names.push("history_changes_list");
  return names;
}

// ---------------------------------------------------------------- write tools

const EMAIL = z.string().trim().max(254).regex(/^$|^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/, "one email address, or empty");

export const WRITE_TOOLS: WriteToolDef[] = [
  {
    name: "cron_email_set",
    simple: true,
    title: "Change the address receiving cron output",
    description: "Sets the email address that receives the output of the scheduled tasks; empty = nobody",
    input: { email: EMAIL.describe("Address, or empty to send to nobody") },
    requires: "cron_email_get",
    async preview(ctx, { email }) {
      const before = (asList(await ctx.client.api2("Cron", "get_email"))[0] as any)?.email || "";
      return {
        summary: `Sortie des tâches cron envoyée à ${email || "personne"}`,
        details: [`Avant : ${before || "personne"}`, `Après : ${email || "personne"}`],
        undo: `cron_email_set avec email = "${before}"`,
      };
    },
    async run(ctx, { email }) {
      await ctx.client.api2("Cron", "set_email", { email: email ?? "" });
      const now = (asList(await ctx.client.api2("Cron", "get_email"))[0] as any)?.email || null;
      return { email: now };
    },
  },
];

// ---------------------------------------------------------------- level 1, group 1: files

/** cPanel's "no such file" answers, in English and in French ("Le fichier « x » n’est pas disponible."). */
export const NOT_THERE = /does not exist|doesn.t exist|no such|not found|not available|cannot stat|n.existe pas|n.est pas disponible|introuvable|aucun fichier/i;

/** File or folder information, or null if it does not exist. */
async function infoOf(ctx: Context, abs: string): Promise<any | null> {
  try { return (await ctx.client.uapi("Fileman", "get_file_information", { path: abs, include_permissions: 1 })).data ?? null; }
  catch (e) { if (e instanceof CpanelError && NOT_THERE.test(e.message)) return null; throw e; }
}
const refuse = (m: string) => new CpanelError(m, "api");
/** Does this folder exist? The home folder always does (cPanel gives no information on the home folder itself). */
async function folderExists(ctx: Context, abs: string): Promise<boolean> {
  if (abs === homeDir(ctx)) return true;
  const i = await infoOf(ctx, abs);
  return !!i && (i.type === "dir" || i.type === "directory" || i.type === undefined);
}
const NAME = z.string().trim().min(1).max(255).refine((n) => !/[\/\0]/.test(n) && n !== "." && n !== "..", "a name, without / ");
const modeOf = (info: any) => String(info?.nicemode ?? info?.mode ?? "").replace(/^0*(?=\d{3})/, "") || "?";

/** Indexing of a folder as cPanel gives it: a plain string ("disabled") on some servers, an object or a list on others. */
export function indexingOf(d: any): string {
  const v = typeof d === "string" ? d : Array.isArray(d) ? (d[0]?.type ?? d[0]?.state ?? d[0]) : (d?.type ?? d?.state);
  return typeof v === "string" && /^(inherit|standard|fancy|disabled)$/.test(v) ? v : "inherit";
}

/** Is a UAPI function missing on this server (old cPanel)? */
export const missingFunction = (e: unknown) => e instanceof CpanelError && /Unknown (app|function)|Failed to load|not (a )?valid function|unknown method|could not find the function|impossible de trouver la fonction|n.a pas pu trouver la fonction/i.test(e.message);

WRITE_TOOLS.push(
  {
    name: "files_folder_create",
    simple: true,
    title: "Create a folder",
    description: "Creates a folder (its parent must exist); refused if something already has that name",
    input: { path: z.string().min(1).max(1000).describe("Folder to create, relative to your workspace (see workspace_info_get)") },
    requires: "files_list",
    async preview(ctx, { path }) {
      const abs = resolvePath(ctx, path);
      if (await infoOf(ctx, abs)) throw refuse(`Something already exists at ${abs}: nothing done.`);
      const parent = abs.slice(0, abs.lastIndexOf("/")) || "/";
      if (!(await folderExists(ctx, parent))) throw refuse(`The parent folder does not exist: ${parent}.`);
      return { summary: `Créer le dossier ${abs}`, details: [`Dans : ${parent}`], undo: "Supprimer ce dossier vide (gestionnaire de fichiers, ou files_delete quand il existera)", target: { paths: [abs] } };
    },
    async run(ctx, { path }) {
      const abs = resolvePath(ctx, path);
      const parent = abs.slice(0, abs.lastIndexOf("/")) || "/";
      await ctx.client.api2("Fileman", "mkdir", { path: parent, name: abs.slice(abs.lastIndexOf("/") + 1) });
      return { created: abs, exists: !!(await infoOf(ctx, abs)) };
    },
  },
  {
    name: "files_create",
    simple: true,
    title: "Create a text file",
    description: "Creates a new text file with the given content (64 KB at most); never overwrites an existing file",
    input: {
      path: z.string().min(1).max(1000).describe("New file, relative to your workspace"),
      content: z.string().max(65536).default("").describe("Text of the file (UTF-8)"),
    },
    requires: "files_list",
    async preview(ctx, { path, content }) {
      const abs = resolvePath(ctx, path);
      if (await infoOf(ctx, abs)) throw refuse(`A file already exists at ${abs}: it is never overwritten.`);
      const dir = abs.slice(0, abs.lastIndexOf("/")) || "/";
      if (!(await folderExists(ctx, dir))) throw refuse(`The folder does not exist: ${dir} (create it first with files_folder_create).`);
      const text = String(content ?? "");
      const lines = text.split("\n");
      return {
        summary: `Créer le fichier ${abs}`,
        details: [`Taille : ${Buffer.byteLength(text)} octets, ${lines.length} ligne(s)`, ...(text ? [`Début : ${lines.slice(0, 3).join(" ⏎ ").slice(0, 160)}`] : ["Fichier vide"])],
        undo: "Mettre ce fichier à la corbeille (gestionnaire de fichiers, ou files_delete quand il existera)",
        target: { paths: [abs] },
      };
    },
    async run(ctx, { path, content }) {
      const abs = resolvePath(ctx, path);
      if (await infoOf(ctx, abs)) throw refuse(`A file appeared at ${abs} meanwhile: nothing overwritten.`);
      const i = abs.lastIndexOf("/");
      await ctx.client.uapi("Fileman", "save_file_content", { dir: abs.slice(0, i) || "/", file: abs.slice(i + 1), content: String(content ?? ""), from_charset: "UTF-8", to_charset: "UTF-8", fallback: 0 });
      const info = await infoOf(ctx, abs);
      return { created: abs, size: info?.size };
    },
  },
  {
    name: "files_rename",
    simple: true,
    title: "Rename a file or folder",
    description: "Renames a file or folder in the same folder; refused if the new name is taken",
    input: {
      path: z.string().min(1).max(1000).describe("File or folder, relative to your workspace"),
      new_name: NAME.describe("New name only (same folder), e.g. old-index.php"),
    },
    requires: "files_list",
    async preview(ctx, { path, new_name }) {
      const abs = resolvePath(ctx, path);
      const info = await infoOf(ctx, abs);
      if (!info) throw refuse(`Nothing exists at ${abs}.`);
      const dir = abs.slice(0, abs.lastIndexOf("/")) || "/";
      const dest = resolvePath(ctx, `${dir}/${new_name}`);
      if (await infoOf(ctx, dest)) throw refuse(`${dest} already exists: nothing renamed.`);
      const oldName = abs.slice(abs.lastIndexOf("/") + 1);
      return { summary: `Renommer ${abs} en ${new_name}`, details: [`Avant : ${abs}`, `Après : ${dest}`], undo: `files_rename avec path = "${dest}" et new_name = "${oldName}"`, target: { paths: [abs, dest] } };
    },
    async run(ctx, { path, new_name }) {
      const abs = resolvePath(ctx, path);
      const dir = abs.slice(0, abs.lastIndexOf("/")) || "/";
      const dest = resolvePath(ctx, `${dir}/${new_name}`);
      try { await ctx.client.uapi("Fileman", "rename_file", { source: abs, destination: dest }); }
      catch (e) { if (!missingFunction(e)) throw e; await ctx.client.api2("Fileman", "fileop", { op: "rename", sourcefiles: abs, destfiles: dest, doubledecode: 0 }); }
      return { renamed: abs, to: dest, exists: !!(await infoOf(ctx, dest)) };
    },
  },
  {
    name: "files_trash_restore",
    simple: true,
    title: "Restore a file from the trash",
    description: "Puts a file or folder of the File Manager trash back where it was (see files_trash_list); refused if something is there now",
    input: { path: z.string().min(1).max(1000).describe("Original path of the trashed file (original_path in files_trash_list), relative to your workspace") },
    requires: "files_trash_list",
    async preview(ctx, { path }) {
      const abs = resolvePath(ctx, path);
      if (await infoOf(ctx, abs)) throw refuse(`Something already exists at ${abs}: the trashed copy stays in the trash.`);
      return { summary: `Remettre ${abs} depuis la corbeille`, details: [`Emplacement d'origine : ${abs}`], undo: "Le remettre à la corbeille (gestionnaire de fichiers)", target: { paths: [abs] } };
    },
    async run(ctx, { path }) {
      const abs = resolvePath(ctx, path);
      try { await ctx.client.uapi("Fileman", "restore_from_trash", { path: abs }); }
      catch (e) { if (missingFunction(e)) throw refuse("This server's cPanel cannot restore from the trash through the API (Fileman::restore_from_trash missing): use the File Manager."); throw e; }
      return { restored: abs, exists: !!(await infoOf(ctx, abs)) };
    },
  },
  {
    name: "files_indexes_set",
    simple: true,
    title: "Change the directory listing of a folder",
    description: "Whether visitors see the list of files of a folder without an index page: inherit (as the parent), standard, fancy (with sizes and dates), disabled",
    input: {
      dir: z.string().min(1).max(1000).describe("Folder, relative to your workspace"),
      indexing: z.enum(["inherit", "standard", "fancy", "disabled"]).describe("New setting"),
    },
    requires: "files_indexes_get",
    async preview(ctx, { dir, indexing }) {
      const abs = resolvePath(ctx, dir);
      const before = indexingOf((await ctx.client.uapi("DirectoryIndexes", "get_indexing", { dir: abs })).data);
      const show = (t: string) => ({ inherit: "comme le dossier parent", standard: "liste simple", fancy: "liste détaillée", disabled: "aucune liste" } as Record<string, string>)[t] ?? t;
      return {
        summary: `Liste des fichiers de ${abs} : ${show(indexing)}`,
        details: [`Avant : ${show(before)}`, `Après : ${show(indexing)}`, ...(indexing === "standard" || indexing === "fancy" ? ["Les visiteurs verront la liste des fichiers de ce dossier s'il n'a pas de page d'accueil."] : [])],
        undo: `files_indexes_set avec dir = "${abs}" et indexing = "${before}"`,
        target: { paths: [abs] },
        ...(indexing === "standard" || indexing === "fancy"
          ? { alwaysAsk: "montre la liste des fichiers de ce dossier à tous les visiteurs" }
          : indexing === "inherit" && before === "disabled"
            ? { alwaysAsk: "peut montrer la liste des fichiers aux visiteurs si le dossier parent la montre" }
            : {}),
      };
    },
    async run(ctx, { dir, indexing }) {
      const abs = resolvePath(ctx, dir);
      await ctx.client.uapi("DirectoryIndexes", "set_indexing", { dir: abs, type: indexing });
      return { dir: abs, indexing: indexingOf((await ctx.client.uapi("DirectoryIndexes", "get_indexing", { dir: abs })).data) };
    },
  },
  {
    name: "files_permissions_set",
    simple: true,
    title: "Change the permissions of a file or folder",
    description: "Sets the permissions (e.g. 644 for a file, 755 for a folder); writable by everyone (777, 666…) and special bits are refused",
    input: {
      path: z.string().min(1).max(1000).describe("File or folder, relative to your workspace"),
      mode: z.string().regex(/^[0-7]{3}$/, "three octal digits, e.g. 644").describe("New permissions, three octal digits"),
    },
    requires: "files_info_get",
    async preview(ctx, { path, mode }) {
      const abs = resolvePath(ctx, path);
      const info = await infoOf(ctx, abs);
      if (!info) throw refuse(`Nothing exists at ${abs}.`);
      if ((parseInt(mode, 8) & 0o002) !== 0) throw refuse(`Refused: ${mode} lets everyone write this ${info.type === "dir" ? "folder" : "file"} (other users of the server, a compromised script). Use 644 for a file, 755 for a folder.`);
      const before = modeOf(info);
      const isDir = info.type === "dir";
      const notes: string[] = [];
      if (isDir && (parseInt(mode, 8) & 0o100) === 0) notes.push("Sans x pour le propriétaire, le site ne pourra plus entrer dans ce dossier.");
      if (!isDir && (parseInt(mode, 8) & 0o400) === 0) notes.push("Sans lecture pour le propriétaire, le site ne pourra plus lire ce fichier.");
      // Bits given to the group or to others that they did not have: access is opened, always asked.
      const opened = /^[0-7]{3}$/.test(before) ? parseInt(mode, 8) & 0o077 & ~parseInt(before, 8) : parseInt(mode, 8) & 0o077;
      return {
        summary: `Droits de ${abs} : ${mode}`, details: [`Avant : ${before}`, `Après : ${mode}`, ...notes], undo: `files_permissions_set avec path = "${abs}" et mode = "${before}"`, target: { paths: [abs] },
        ...(opened ? { alwaysAsk: "donne au groupe ou aux autres utilisateurs du serveur un accès qu'ils n'avaient pas" } : {}),
      };
    },
    async run(ctx, { path, mode }) {
      const abs = resolvePath(ctx, path);
      await ctx.client.api2("Fileman", "fileop", { op: "chmod", metadata: mode, sourcefiles: abs, doubledecode: 0 });
      return { path: abs, mode: modeOf(await infoOf(ctx, abs)) };
    },
  },
);

// ---------------------------------------------------------------- level 1, group 2: Apache handlers and MIME types

const EXT = z.string().trim().regex(/^\.?[A-Za-z0-9][A-Za-z0-9_-]{0,19}$/, "a file extension, e.g. .md").transform((e) => (e.startsWith(".") ? e.toLowerCase() : `.${e.toLowerCase()}`));
const HANDLER = z.string().trim().regex(/^[A-Za-z0-9][A-Za-z0-9._+\/-]{0,79}$/, "an Apache handler name, e.g. text-markdown");
const MIME = z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9.+-]{0,40}\/[a-z0-9][a-z0-9.+-]{0,80}$/, "a MIME type, e.g. text/markdown");
/** Handlers that make Apache run a file as a program (PHP, CGI…): giving one to an extension opens access. */
const RUNS_CODE = /php|cgi|perl|python|ruby|server-parsed|fcgi|lsapi|proxy|x-httpd|jsp|asp/i;
/** Types a browser runs as a page or a script: serving other files that way can open a hole (stored XSS). */
const ACTIVE_TYPE = /^(text\/html|application\/xhtml\+xml|image\/svg\+xml|text\/javascript|application\/(x-)?javascript|application\/ecmascript|text\/xml|application\/xml)$/;

async function handlerOf(ctx: Context, ext: string) {
  // cPanel groups several extensions in one entry (".cgi .pl .plx .ppl .perl"): match each of them.
  return (await apacheHandlers(ctx)).filter((h) => h.extension.toLowerCase().split(/[\s,]+/).filter(Boolean).map((e) => (e.startsWith(".") ? e : `.${e}`)).includes(ext));
}
async function mimeOf(ctx: Context, type: string) {
  return (await apacheMimeTypes(ctx)).filter((m) => m.type.toLowerCase() === type);
}
async function mimeByExt(ctx: Context, ext: string) {
  return (await apacheMimeTypes(ctx)).filter((m) => m.extensions.map((e) => e.toLowerCase()).includes(ext));
}

WRITE_TOOLS.push(
  {
    name: "apache_handlers_create",
    simple: true,
    title: "Add an Apache handler for an extension",
    description: "Tells Apache how to handle files with an extension (user handler, written by cPanel in the account's .htaccess); refused if the extension already has one, system handlers included",
    input: { extension: EXT.describe("File extension, e.g. .md"), handler: HANDLER.describe("Apache handler, e.g. text-markdown, cgi-script") },
    requires: "apache_handlers_list",
    async preview(ctx, { extension, handler }) {
      const now = await handlerOf(ctx, extension);
      if (now.some((h) => h.origin === "system")) throw refuse(`${extension} has a system handler (${now.find((h) => h.origin === "system")!.handler}): system handlers cannot be changed from the account.`);
      if (now.length) throw refuse(`${extension} already has a handler (${now[0].handler}): use apache_handlers_modify.`);
      return {
        summary: `Gestionnaire Apache pour ${extension} : ${handler}`,
        details: [`Avant : aucun`, `Après : ${handler}`],
        undo: `apache_handlers_delete avec extension = "${extension}"`,
        target: { text: `${extension} ${handler}` },
        ...(RUNS_CODE.test(handler) ? { alwaysAsk: `fait exécuter les fichiers ${extension} comme un programme sur le serveur` } : {}),
      };
    },
    async run(ctx, { extension, handler }) {
      await ctx.client.uapi("Mime", "add_handler", { extension, handler });
      return { extension, handlers: await handlerOf(ctx, extension) };
    },
  },
  {
    name: "apache_handlers_modify",
    simple: true,
    title: "Change the Apache handler of an extension",
    description: "Replaces the user handler of an extension (deleted then added again); system handlers are refused",
    input: { extension: EXT.describe("File extension with a user handler"), handler: HANDLER.describe("New handler") },
    requires: "apache_handlers_list",
    async preview(ctx, { extension, handler }) {
      const now = await handlerOf(ctx, extension);
      const user = now.find((h) => h.origin === "user");
      if (!user) throw refuse(now.length ? `${extension} only has a system handler: it cannot be changed from the account.` : `${extension} has no handler: use apache_handlers_create.`);
      if (user.handler === handler) throw refuse(`${extension} already uses ${handler}: nothing to change.`);
      return {
        summary: `Gestionnaire Apache pour ${extension} : ${handler}`,
        details: [`Avant : ${user.handler}`, `Après : ${handler}`],
        undo: `apache_handlers_modify avec extension = "${extension}" et handler = "${user.handler}"`,
        target: { text: `${extension} ${handler}` },
        ...(RUNS_CODE.test(handler) && !RUNS_CODE.test(user.handler) ? { alwaysAsk: `fait exécuter les fichiers ${extension} comme un programme sur le serveur` }
          : RUNS_CODE.test(user.handler) ? { alwaysAsk: `change la façon dont le serveur exécute les fichiers ${extension} : un site peut cesser de marcher` } : {}),
      };
    },
    async run(ctx, { extension, handler }) {
      const before = (await handlerOf(ctx, extension)).find((h) => h.origin === "user");
      await ctx.client.uapi("Mime", "delete_handler", { extension });
      try { await ctx.client.uapi("Mime", "add_handler", { extension, handler }); }
      catch (e) { if (before) await ctx.client.uapi("Mime", "add_handler", { extension, handler: before.handler }).catch(() => {}); throw e; }
      return { extension, handlers: await handlerOf(ctx, extension) };
    },
  },
  {
    name: "apache_handlers_delete",
    simple: true,
    title: "Remove the Apache handler of an extension",
    description: "Removes a user handler; system handlers are refused; the previous handler is given to undo",
    input: { extension: EXT.describe("File extension with a user handler") },
    requires: "apache_handlers_list",
    async preview(ctx, { extension }) {
      const now = await handlerOf(ctx, extension);
      const user = now.find((h) => h.origin === "user");
      if (!user) throw refuse(now.length ? `${extension} only has a system handler: it cannot be removed from the account.` : `${extension} has no handler.`);
      return {
        summary: `Retirer le gestionnaire Apache de ${extension} (${user.handler})`,
        details: [`Avant : ${user.handler}`, `Après : ${now.some((h) => h.origin === "system") ? "gestionnaire système" : "aucun"}`],
        undo: `apache_handlers_create avec extension = "${extension}" et handler = "${user.handler}"`,
        target: { text: `${extension} ${user.handler}` },
        ...(RUNS_CODE.test(user.handler) ? { alwaysAsk: `les fichiers ${extension} ne seront plus exécutés de la même façon : un site peut cesser de marcher` } : {}),
      };
    },
    async run(ctx, { extension }) {
      await ctx.client.uapi("Mime", "delete_handler", { extension });
      return { extension, handlers: await handlerOf(ctx, extension) };
    },
  },
  {
    name: "apache_mime_create",
    simple: true,
    title: "Add a MIME type",
    description: "Tells browsers what files with an extension are (user MIME type); refused if the type or the extension is already declared, system ones included",
    input: { type: MIME.describe("MIME type, e.g. text/markdown"), extension: EXT.describe("Extension, e.g. .md") },
    requires: "apache_mime_list",
    async preview(ctx, { type, extension }) {
      const sameType = await mimeOf(ctx, type);
      if (sameType.length) throw refuse(`${type} is already declared (${sameType[0].origin}, ${sameType[0].extensions.join(" ")})${sameType[0].origin === "user" ? ": use apache_mime_modify" : ": system types cannot be changed"}.`);
      const sameExt = await mimeByExt(ctx, extension);
      if (sameExt.length) throw refuse(`${extension} is already served as ${sameExt[0].type} (${sameExt[0].origin}).`);
      return {
        summary: `Type MIME ${type} pour ${extension}`,
        details: [`Avant : aucun type pour ${extension}`, `Après : ${type}`],
        undo: `apache_mime_delete avec type = "${type}"`,
        target: { text: `${type} ${extension}` },
        ...(ACTIVE_TYPE.test(type) ? { alwaysAsk: `les navigateurs exécuteront les fichiers ${extension} comme une page ou un script` } : {}),
      };
    },
    async run(ctx, { type, extension }) {
      await ctx.client.uapi("Mime", "add_mime", { type, extension });
      return { type, declared: await mimeOf(ctx, type) };
    },
  },
  {
    name: "apache_mime_modify",
    simple: true,
    title: "Change the extension of a MIME type",
    description: "Gives a user MIME type another extension (deleted then added again); system types are refused",
    input: { type: MIME.describe("User MIME type"), extension: EXT.describe("New extension") },
    requires: "apache_mime_list",
    async preview(ctx, { type, extension }) {
      const now = (await mimeOf(ctx, type)).find((m) => m.origin === "user");
      if (!now) throw refuse(`${type} is not a user MIME type of this account${(await mimeOf(ctx, type)).length ? " (system types cannot be changed)" : ": use apache_mime_create"}.`);
      if (now.extensions.includes(extension)) throw refuse(`${type} already uses ${extension}: nothing to change.`);
      const other = (await mimeByExt(ctx, extension)).filter((m) => m.type.toLowerCase() !== type);
      if (other.length) throw refuse(`${extension} is already served as ${other[0].type} (${other[0].origin}).`);
      return {
        summary: `Type MIME ${type} : extension ${extension}`,
        details: [`Avant : ${now.extensions.join(" ") || "aucune"}`, `Après : ${extension}`],
        undo: `apache_mime_modify avec type = "${type}" et extension = "${now.extensions[0] ?? ""}"`,
        target: { text: `${type} ${extension}` },
        ...(ACTIVE_TYPE.test(type) ? { alwaysAsk: `les navigateurs exécuteront les fichiers ${extension} comme une page ou un script` } : {}),
      };
    },
    async run(ctx, { type, extension }) {
      const before = (await mimeOf(ctx, type)).find((m) => m.origin === "user");
      await ctx.client.uapi("Mime", "delete_mime", { type });
      try { await ctx.client.uapi("Mime", "add_mime", { type, extension }); }
      catch (e) { if (before?.extensions[0]) await ctx.client.uapi("Mime", "add_mime", { type, extension: before.extensions[0] }).catch(() => {}); throw e; }
      return { type, declared: await mimeOf(ctx, type) };
    },
  },
  {
    name: "apache_mime_delete",
    simple: true,
    title: "Remove a MIME type",
    description: "Removes a user MIME type; system types are refused; the previous extension is given to undo",
    input: { type: MIME.describe("User MIME type") },
    requires: "apache_mime_list",
    async preview(ctx, { type }) {
      const all = await mimeOf(ctx, type);
      const now = all.find((m) => m.origin === "user");
      if (!now) throw refuse(all.length ? `${type} is a system type: it cannot be removed from the account.` : `${type} is not declared.`);
      return {
        summary: `Retirer le type MIME ${type} (${now.extensions.join(" ")})`,
        details: [`Avant : ${now.extensions.join(" ")}`, `Après : ${all.some((m) => m.origin === "system") ? "type système" : "aucun"}`],
        undo: `apache_mime_create avec type = "${type}" et extension = "${now.extensions[0] ?? ""}"`,
        target: { text: `${type} ${now.extensions.join(" ")}` },
      };
    },
    async run(ctx, { type }) {
      await ctx.client.uapi("Mime", "delete_mime", { type });
      return { type, declared: await mimeOf(ctx, type) };
    },
  },
);

// ---------------------------------------------------------------- level 1, group 3: email settings without secrets
//
// One `Email` call per action, no password. Mail that would leave the account (a forwarder or a default address
// pointing outside the account's domains) and mail that would be lost without notice are always asked.

const ADDRESS = z.string().trim().toLowerCase().max(254).regex(/^[^\s@,;:"<>()\\|]+@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/, "one email address, e.g. contact@example.com");
const DOMAIN = z.string().trim().toLowerCase().regex(/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/, "a domain, e.g. example.com");
const domainOfAddress = (a: string) => a.slice(a.lastIndexOf("@") + 1);
const localOf = (a: string) => a.slice(0, a.lastIndexOf("@"));

export async function accountDomains(ctx: Context): Promise<string[]> {
  const d = (await ctx.client.uapi("DomainInfo", "list_domains")).data ?? {};
  return [d.main_domain, ...asList(d.addon_domains), ...asList(d.sub_domains), ...asList(d.parked_domains)].filter(Boolean).map((x: any) => String(x).toLowerCase());
}
async function ownDomain(ctx: Context, domain: string): Promise<string[]> {
  const all = await accountDomains(ctx);
  if (!all.includes(domain)) throw refuse(`${domain} is not a domain of this cPanel account.`);
  return all;
}
async function forwardsOf(ctx: Context, address: string): Promise<string[]> {
  const r = asList((await ctx.client.uapi("Email", "list_forwarders", { domain: domainOfAddress(address) })).data);
  return r.filter((f: any) => String(f.dest ?? f.html_dest ?? "").toLowerCase() === address).map((f: any) => String(f.forward ?? f.html_forward ?? "").toLowerCase());
}
async function defaultOf(ctx: Context, domain: string): Promise<string> {
  const r = asList((await ctx.client.uapi("Email", "list_default_address", { domain })).data);
  return String((r.find((x: any) => String(x.domain).toLowerCase() === domain) ?? r[0])?.defaultaddress ?? "");
}
/** Plain words for a default address value. */
export function defaultMeaning(v: string): string {
  if (/^:fail:/.test(v)) return `refusés avec un message d'erreur${v.replace(/^:fail:\s*/, "") ? ` (« ${v.replace(/^:fail:\s*/, "")} »)` : ""}`;
  if (/^:blackhole:/.test(v)) return "supprimés sans prévenir l'expéditeur";
  if (/^[|/]/.test(v)) return `envoyés à un programme (${v})`;
  return v ? `transférés à ${v}` : "comportement par défaut de l'hébergeur";
}
async function responderOf(ctx: Context, address: string): Promise<any | null> {
  const list = asList((await ctx.client.uapi("Email", "list_auto_responders", { domain: domainOfAddress(address) })).data);
  if (!list.some((a: any) => String(a.email).toLowerCase() === address)) return null;
  return (await ctx.client.uapi("Email", "get_auto_responder", { email: address })).data ?? {};
}
const isoOf = (t: any) => (Number(t) > 0 ? new Date(Number(t) * 1000).toISOString() : "");
const short = (s: string, n = 120) => (s.length > n ? `${s.slice(0, n)}… (${s.length} caractères)` : s);
function responderArgs(address: string, a: any): string {
  return `email_autoresponders_set avec address = "${address}", subject = "${a.subject ?? ""}", from_name = "${a.from ?? ""}", interval_hours = ${Number(a.interval ?? 24)}, html = ${!!Number(a.is_html ?? 0)}${isoOf(a.start) ? `, start = "${isoOf(a.start)}"` : ""}${isoOf(a.stop) ? `, stop = "${isoOf(a.stop)}"` : ""} et le texte précédent (renvoyé dans le résultat sous previous.body)`;
}
const DATE = z.string().trim().max(40).refine((s) => !Number.isNaN(Date.parse(s)), "a date, e.g. 2026-12-24 or 2026-12-24T18:00:00+01:00");
const STOP = z.string().trim().max(40).refine((s) => s.toLowerCase() === "never" || !Number.isNaN(Date.parse(s)), "a date, e.g. 2026-12-24T18:00:00+01:00, or never");
/** Dates of an auto-responder: given ones, else those of the reply it replaces, else now / no end. In seconds. */
export function responderDates(before: any | null, start?: string, stop?: string, now = Date.now()): { start: number; stop: number } {
  const keep = (v: any) => (Number(v) > 0 ? Number(v) : 0);
  const s = start ? Math.floor(Date.parse(start) / 1000) : keep(before?.start) || Math.floor(now / 1000);
  const e = stop ? (stop.toLowerCase() === "never" ? 0 : Math.floor(Date.parse(stop) / 1000)) : keep(before?.stop);
  return { start: s, stop: e };
}

WRITE_TOOLS.push(
  {
    name: "email_forwarders_create",
    simple: true,
    title: "Forward an address to another one",
    description: "Sends a copy of the mail of an address of the account to another address; a destination outside the account's domains is always asked",
    input: { address: ADDRESS.describe("Address of the account whose mail is forwarded"), to: ADDRESS.describe("Address that receives the copies") },
    requires: "email_forwarders_list",
    async preview(ctx, { address, to }) {
      const domains = await ownDomain(ctx, domainOfAddress(address));
      if (to === address) throw refuse("An address cannot be forwarded to itself.");
      const now = await forwardsOf(ctx, address);
      if (now.includes(to)) throw refuse(`${address} is already forwarded to ${to}.`);
      const outside = !domains.includes(domainOfAddress(to));
      return {
        summary: `Transférer le courrier de ${address} vers ${to}`,
        details: [`Avant : ${now.length ? now.join(", ") : "aucun transfert"}`, `Après : ${[...now, to].join(", ")}`],
        undo: `email_forwarders_delete avec address = "${address}" et to = "${to}"`,
        target: { text: `${address} → ${to}` },
        ...(outside ? { alwaysAsk: `envoie une copie des messages de ${address} vers une adresse extérieure au compte (${to})` } : {}),
      };
    },
    async run(ctx, { address, to }) {
      await ctx.client.uapi("Email", "add_forwarder", { domain: domainOfAddress(address), email: address, fwdopt: "fwd", fwdemail: to });
      return { address, forwarded_to: await forwardsOf(ctx, address) };
    },
  },
  {
    name: "email_forwarders_delete",
    simple: true,
    title: "Delete a forwarder",
    description: "Stops forwarding an address to one destination (the address and its mailbox are not touched); the undo is given",
    input: { address: ADDRESS.describe("Forwarded address"), to: ADDRESS.describe("Destination to remove") },
    requires: "email_forwarders_list",
    async preview(ctx, { address, to }) {
      await ownDomain(ctx, domainOfAddress(address));
      const now = await forwardsOf(ctx, address);
      if (!now.includes(to)) throw refuse(`${address} is not forwarded to ${to}${now.length ? ` (forwarded to: ${now.join(", ")})` : ""}.`);
      return {
        summary: `Arrêter le transfert de ${address} vers ${to}`,
        details: [`Avant : ${now.join(", ")}`, `Après : ${now.filter((x) => x !== to).join(", ") || "aucun transfert"}`],
        undo: `email_forwarders_create avec address = "${address}" et to = "${to}"`,
        target: { text: `${address} → ${to}` },
      };
    },
    async run(ctx, { address, to }) {
      await ctx.client.uapi("Email", "delete_forwarder", { address, forwarder: to });
      return { address, forwarded_to: await forwardsOf(ctx, address) };
    },
  },
  {
    name: "email_default_set",
    simple: true,
    title: "Change what a domain does with mail to unknown addresses",
    description: "Default (catch-all) address of a domain: refuse with a message, drop silently, or forward to an address. Dropping, and forwarding outside the account, are always asked",
    input: {
      domain: DOMAIN.describe("Domain of the account"),
      action: z.enum(["fail", "blackhole", "forward"]).describe("fail = refuse with a message; blackhole = drop without telling the sender; forward = deliver to an address"),
      target: ADDRESS.optional().describe("Address receiving the mail (forward only)"),
      message: z.string().trim().max(200).optional().describe("Message sent back to the sender (fail only)"),
    },
    requires: "email_default_get",
    async preview(ctx, { domain, action, target, message }) {
      const domains = await ownDomain(ctx, domain);
      if (action === "forward" && !target) throw refuse("forward needs target (the address receiving the mail).");
      if (action !== "forward" && target) throw refuse("target is only used with forward.");
      if (action !== "fail" && message) throw refuse("message is only used with fail.");
      const before = await defaultOf(ctx, domain);
      const after = action === "fail" ? `:fail: ${message ?? "No such person at this address"}` : action === "blackhole" ? ":blackhole:" : target!;
      if (before.trim() === after.trim()) throw refuse(`${domain} already does that: nothing to change.`);
      const undo = /^:fail:/.test(before) ? `email_default_set avec domain = "${domain}", action = "fail"${before.replace(/^:fail:\s*/, "") ? ` et message = "${before.replace(/^:fail:\s*/, "")}"` : ""}`
        : /^:blackhole:/.test(before) ? `email_default_set avec domain = "${domain}" et action = "blackhole"`
        : /^[^\s@]+@[^\s@]+$/.test(before) ? `email_default_set avec domain = "${domain}", action = "forward" et target = "${before}"`
        : `remettre dans cPanel la valeur précédente : ${before || "(vide)"}`;
      const outside = action === "forward" && !domains.includes(domainOfAddress(target!));
      return {
        summary: `Messages vers une adresse inconnue de ${domain} : ${defaultMeaning(after)}`,
        details: [`Avant : ${defaultMeaning(before)}`, `Après : ${defaultMeaning(after)}`],
        undo,
        target: { text: `${domain} ${after}` },
        ...(action === "blackhole" ? { alwaysAsk: `les messages envoyés à une adresse inconnue de ${domain} seront supprimés sans prévenir personne` }
          : outside ? { alwaysAsk: `envoie les messages des adresses inconnues de ${domain} vers une adresse extérieure au compte (${target})` } : {}),
      };
    },
    async run(ctx, { domain, action, target, message }) {
      const p: Record<string, string> = { domain, fwdopt: action === "forward" ? "fwd" : action };
      if (action === "forward") p.fwdemail = target!;
      if (action === "fail") p.failmsgs = message ?? "No such person at this address";
      await ctx.client.uapi("Email", "set_default_address", p);
      const now = await defaultOf(ctx, domain);
      return { domain, default_address: now, meaning: defaultMeaning(now) };
    },
  },
  {
    name: "email_autoresponders_set",
    simple: true,
    title: "Create or change an auto-responder",
    description: "Automatic reply of an address of the account (replaces the existing one; its previous settings are returned to undo). Dates in ISO format; no stop = no end date",
    input: {
      address: ADDRESS.describe("Address of the account"),
      subject: z.string().trim().min(1).max(200).describe("Subject of the reply"),
      body: z.string().min(1).max(8000).describe("Text of the reply"),
      from_name: z.string().trim().max(100).optional().describe("Sender name shown (default: kept, or the address' name)"),
      html: z.boolean().default(false).describe("The text is HTML"),
      interval_hours: z.number().int().min(0).max(8760).default(24).describe("Hours before replying again to the same sender (0 = every message)"),
      start: DATE.optional().describe("When it starts (default: kept from the reply it replaces, else now)"),
      stop: STOP.optional().describe("When it stops; \"never\" = no end (default: kept from the reply it replaces, else no end)"),
    },
    requires: "email_autoresponders_list",
    async preview(ctx, { address, subject, body, from_name, interval_hours, start, stop }) {
      await ownDomain(ctx, domainOfAddress(address));
      const before = await responderOf(ctx, address);
      const d = responderDates(before, start, stop);
      if (d.stop && d.stop * 1000 <= Date.now()) throw refuse(stop ? "stop is in the past." : `the end date kept from the current reply (${isoOf(before?.stop)}) is in the past: give stop (a date, or never).`);
      if (d.stop && d.stop <= d.start) throw refuse(stop ? "stop must be after start." : `the end date kept from the current reply (${isoOf(before?.stop)}) is not after start: give stop (a date, or never).`);
      return {
        summary: `${before ? "Modifier" : "Créer"} la réponse automatique de ${address} : « ${subject} »`,
        details: [
          `Avant : ${before ? `« ${before.subject ?? ""} », ${short(String(before.body ?? ""))}` : "aucune réponse automatique"}`,
          `Après : « ${subject} », ${short(body)}`,
          `Expéditeur : ${from_name ?? before?.from ?? localOf(address)} · intervalle : ${interval_hours} h · du ${d.start * 1000 <= Date.now() + 60_000 ? "maintenant" : isoOf(d.start)} au ${d.stop ? isoOf(d.stop) : "pas de fin"}${before && (!start || !stop) ? " (dates non données : gardées de la réponse actuelle)" : ""}`,
        ],
        undo: before ? responderArgs(address, before) : `email_autoresponders_delete avec address = "${address}"`,
        target: { text: `${address} réponse automatique` },
        ...(interval_hours === 0 ? { alwaysAsk: "répond à chaque message reçu : risque de boucle avec un autre répondeur automatique" } : {}),
      };
    },
    async run(ctx, { address, subject, body, from_name, html, interval_hours, start, stop }) {
      const before = await responderOf(ctx, address);
      const d = responderDates(before, start, stop);
      await ctx.client.uapi("Email", "add_auto_responder", {
        email: localOf(address), domain: domainOfAddress(address), from: from_name ?? before?.from ?? localOf(address), subject, body,
        is_html: html ? 1 : 0, interval: interval_hours, start: d.start, stop: d.stop, charset: "UTF-8",
      });
      const now = await responderOf(ctx, address);
      return { address, subject: now?.subject, start: isoOf(now?.start) || null, stop: isoOf(now?.stop) || null, ...(before ? { previous: { subject: before.subject, from: before.from, body: before.body, html: !!Number(before.is_html ?? 0), interval_hours: before.interval, start: isoOf(before.start) || null, stop: isoOf(before.stop) || null } } : {}) };
    },
  },
  {
    name: "email_autoresponders_delete",
    simple: true,
    title: "Delete an auto-responder",
    description: "Removes the automatic reply of an address (the address and its mail are not touched); its settings and text are returned to undo",
    input: { address: ADDRESS.describe("Address with an auto-responder") },
    requires: "email_autoresponders_list",
    async preview(ctx, { address }) {
      await ownDomain(ctx, domainOfAddress(address));
      const before = await responderOf(ctx, address);
      if (!before) throw refuse(`${address} has no auto-responder.`);
      return {
        summary: `Supprimer la réponse automatique de ${address} (« ${before.subject ?? ""} »)`,
        details: [`Avant : « ${before.subject ?? ""} », ${short(String(before.body ?? ""))}`, "Après : aucune réponse automatique"],
        undo: responderArgs(address, before),
        target: { text: `${address} réponse automatique` },
      };
    },
    async run(ctx, { address }) {
      const before = await responderOf(ctx, address);
      await ctx.client.uapi("Email", "delete_auto_responder", { email: address });
      return { address, deleted: true, previous: before ? { subject: before.subject, from: before.from, body: before.body, html: !!Number(before.is_html ?? 0), interval_hours: before.interval, start: isoOf(before.start) || null, stop: isoOf(before.stop) || null } : null };
    },
  },
  {
    name: "email_spam_set",
    simple: true,
    title: "Change the spam protection settings",
    description: "SpamAssassin of the account: on or off, score threshold, spam box, automatic deletion and its score. Turning protection off and deleting spam automatically are always asked",
    input: {
      enabled: z.boolean().optional().describe("Spam protection on or off"),
      score_threshold: z.number().min(0.1).max(100).optional().describe("Score from which a message is marked as spam (lower = stricter; default 5)"),
      spam_box: z.boolean().optional().describe("Put spam in a separate folder instead of the inbox"),
      auto_delete: z.boolean().optional().describe("Delete spam above auto_delete_score automatically"),
      auto_delete_score: z.number().int().min(1).max(100).optional().describe("Score from which spam is deleted (with auto_delete)"),
    },
    requires: "email_spam_get",
    async preview(ctx, a) {
      const s = await spamNow(ctx);
      if (s.changeable === false) throw refuse("The host does not let this account change its spam settings.");
      const steps = spamSteps(s, a);
      if (!steps.length) throw refuse("Nothing to change: give at least one setting that differs from the current one.");
      const undo = [
        a.enabled !== undefined && s.enabled !== undefined ? `enabled = ${s.enabled}` : "",
        a.score_threshold !== undefined && s.threshold !== undefined ? `score_threshold = ${s.threshold}` : "",
        a.spam_box !== undefined && s.box !== undefined ? `spam_box = ${s.box}` : "",
        (a.auto_delete !== undefined || a.auto_delete_score !== undefined) && s.autoDelete !== undefined ? `auto_delete = ${s.autoDelete}${s.autoDelete && s.autoDeleteScore ? `, auto_delete_score = ${s.autoDeleteScore}` : ""}` : "",
      ].filter(Boolean);
      const deletes = (a.auto_delete === true && !s.autoDelete) || (s.autoDelete && a.auto_delete !== false && a.auto_delete_score !== undefined && a.auto_delete_score < Number(s.autoDeleteScore ?? 0));
      return {
        summary: `Anti-spam : ${steps.map((x) => x.label).join(" ; ")}`,
        details: steps.map((x) => `${x.label} (avant : ${x.before})`),
        undo: undo.length ? `email_spam_set avec ${undo.join(", ")}` : undefined,
        target: { text: "anti-spam du compte" },
        ...(a.enabled === false && s.enabled !== false ? { alwaysAsk: "coupe la protection anti-spam de tout le compte" }
          : deletes ? { alwaysAsk: "des messages seront supprimés automatiquement, sans passer par la boîte de réception ni le dossier spam" } : {}),
      };
    },
    async run(ctx, a) {
      const steps = spamSteps(await spamNow(ctx), a);
      const done: string[] = [];
      for (const st of steps) {
        try { await ctx.client.uapi(st.module, st.func, st.params); done.push(st.label); }
        catch (e) { throw new CpanelError(`${done.length ? `Done: ${done.join("; ")}. ` : ""}Failed at "${st.label}": ${(e as Error).message}`, "api"); }
      }
      return { done, now: await spamNow(ctx) };
    },
  },
);

interface SpamNow { enabled?: boolean; box?: boolean; autoDelete?: boolean; autoDeleteScore?: number; threshold?: number; changeable?: boolean }
async function spamNow(ctx: Context): Promise<SpamNow> {
  const d = (await ctx.client.uapi("Email", "get_spam_settings")).data ?? {};
  const on = (v: any) => (v === undefined || v === null ? undefined : !!Number(v));
  let threshold: number | undefined;
  try {
    const p = (await ctx.client.uapi("SpamAssassin", "get_user_preferences")).data ?? {};
    const v = asList(p.required_score)[0];
    if (v !== undefined && !Number.isNaN(Number(v))) threshold = Number(v);
  } catch { /* optional */ }
  return {
    enabled: on(d.spam_enabled), box: on(d.spam_box_enabled), autoDelete: on(d.spam_auto_delete ?? d.cpuser_spam_auto_delete),
    autoDeleteScore: d.spam_auto_delete_score ?? d.cpuser_spam_auto_delete_score ?? undefined, threshold,
    changeable: d.spam_status_changeable === undefined ? undefined : !!Number(d.spam_status_changeable),
  };
}
function spamSteps(s: SpamNow, a: any): { module: string; func: string; params: Record<string, string>; label: string; before: string }[] {
  const out: { module: string; func: string; params: Record<string, string>; label: string; before: string }[] = [];
  const yn = (v?: boolean) => (v === undefined ? "inconnu" : v ? "activé" : "désactivé");
  if (a.enabled !== undefined && a.enabled !== s.enabled) out.push({ module: "Email", func: a.enabled ? "enable_spam_assassin" : "disable_spam_assassin", params: {}, label: `protection ${a.enabled ? "activée" : "désactivée"}`, before: yn(s.enabled) });
  if (a.score_threshold !== undefined && a.score_threshold !== s.threshold) out.push({ module: "SpamAssassin", func: "update_user_preference", params: { preference: "required_score", value: String(a.score_threshold) }, label: `seuil de spam ${a.score_threshold}`, before: String(s.threshold ?? "inconnu") });
  if (a.spam_box !== undefined && a.spam_box !== s.box) out.push({ module: "Email", func: a.spam_box ? "enable_spam_box" : "disable_spam_box", params: {}, label: `dossier spam ${a.spam_box ? "activé" : "désactivé"}`, before: yn(s.box) });
  if (a.auto_delete === false) {
    if (s.autoDelete !== false) out.push({ module: "Email", func: "disable_spam_autodelete", params: {}, label: "suppression automatique désactivée", before: yn(s.autoDelete) });
  } else if (a.auto_delete === true || (a.auto_delete_score !== undefined && s.autoDelete)) {
    const score = a.auto_delete_score ?? s.autoDeleteScore ?? 5;
    if (!(s.autoDelete && Number(s.autoDeleteScore) === score)) out.push({ module: "Email", func: "add_spam_filter", params: { required_score: String(score) }, label: `suppression automatique à partir du score ${score}`, before: s.autoDelete ? `activée, score ${s.autoDeleteScore ?? "?"}` : yn(s.autoDelete) });
  } else if (a.auto_delete_score !== undefined) {
    throw refuse("auto_delete_score needs auto_delete = true (automatic deletion is off).");
  }
  return out;
}

// ---------------------------------------------------------------- level 1, group 3 (part 2): email filters, list privacy

const FILTER_FIELDS: Record<string, string> = {
  from: "$header_from:", to: "$header_to:", subject: "$header_subject:", reply_to: "$reply_address:", body: "$message_body:",
  headers: "$message_headers:", any_recipient: "foranyaddress $h_to:,$h_cc:", spam_score: "$h_x-Spam-Score:", spam_bar: "$h_x-Spam-Bar:",
  spam_status: "$h_X-Spam-Status:", list_id: "$h_List-Id:",
};
const FILTER_MATCHES: Record<string, string> = {
  contains: "contains", not_contains: "does not contain", is: "is", begins: "begins", not_begins: "does not begin", ends: "ends",
  not_ends: "does not end", matches: "matches", not_matches: "does not match", above: "is above", not_above: "is not above",
  below: "is below", not_below: "is not below",
};
const FOLDER = z.string().trim().min(1).max(100).regex(/^[A-Za-z0-9À-ÿ _-]+(\.[A-Za-z0-9À-ÿ _-]+)*$/, "a mail folder name, e.g. Archives or Clients.2026 (no /)");
const RULE = z.object({
  field: z.enum(Object.keys(FILTER_FIELDS) as [string, ...string[]]).describe("Part of the message checked"),
  match: z.enum(Object.keys(FILTER_MATCHES) as [string, ...string[]]).describe("How it is compared (above/below: numbers, e.g. spam_score)"),
  value: z.string().min(1).max(200).describe("Value compared"),
  join: z.enum(["and", "or"]).default("and").describe("How this rule is joined to the next one"),
});
const ACTION = z.object({
  action: z.enum(["move", "forward", "reject", "discard", "stop"]).describe("move = into a folder of the mailbox; forward = to an address; reject = refuse with a message to the sender; discard = delete; stop = stop the next filters"),
  target: z.string().trim().max(254).optional().describe("Folder (move), address (forward) or message to the sender (reject)"),
});
const FILTER_NAME = z.string().trim().min(1).max(100).regex(/^[^\/\\<>"'`|;\r\n]+$/, "a filter name, without / \\ < > quotes | ;");

interface FilterDef { rules: { field: string; match: string; value: string; join: string }[]; actions: { action: string; target?: string }[] }
async function filterOf(ctx: Context, name: string, address?: string): Promise<{ raw: any; def: FilterDef | null; enabled?: boolean } | null> {
  const list = asList((await ctx.client.uapi("Email", "list_filters", address ? { account: address } : {})).data);
  const item = list.find((f: any) => String(f.filtername ?? f.name) === name);
  if (!item) return null;
  const raw = (await ctx.client.uapi("Email", "get_filter", { filtername: name, ...(address ? { account: address } : {}) })).data ?? item;
  return { raw, def: filterBack(raw), enabled: item.enabled === undefined ? undefined : !!Number(item.enabled) };
}
/** A cPanel filter back into the tool's own words, or null if it holds something the tool does not write (pipe…). */
export function filterBack(raw: any): FilterDef | null {
  const field = (p: string) => Object.entries(FILTER_FIELDS).find(([, v]) => v.replace(/\s+/g, "") === String(p ?? "").replace(/\s+/g, "").replace(/,\$h_bcc:$/, ""))?.[0];
  const match = (m: string) => Object.entries(FILTER_MATCHES).find(([, v]) => v === m)?.[0];
  const rules = asList(raw?.rules).map((r: any) => ({ field: field(r.part), match: match(r.match), value: String(r.val ?? ""), join: r.opt === "or" ? "or" : "and" }));
  const actions = asList(raw?.actions).map((a: any) => {
    const d = String(a.dest ?? "");
    if (a.action === "deliver") return { action: "forward", target: d };
    if (a.action === "fail") return { action: "reject", target: d };
    if (a.action === "finish") return { action: "stop" };
    if (a.action === "save" && d === "/dev/null") return { action: "discard" };
    if (a.action === "save") { const m = d.match(/\/\.([^/]+)\/?$/); return m ? { action: "move", target: m[1] } : null; }
    return null;
  });
  if (!rules.length || !actions.length || rules.some((r) => !r.field || !r.match) || actions.some((a) => !a)) return null;
  return { rules: rules as FilterDef["rules"], actions: actions as FilterDef["actions"] };
}
const describeFilter = (d: FilterDef | null, raw?: any) => d
  ? `si ${d.rules.map((r, i) => `${r.field} ${r.match} « ${r.value} »${i < d.rules.length - 1 ? ` ${r.join === "or" ? "ou" : "et"}` : ""}`).join(" ")} → ${d.actions.map((a) => `${a.action}${a.target ? ` ${a.target}` : ""}`).join(", ")}`
  : `réglage que cet outil ne sait pas écrire (${JSON.stringify(raw?.actions ?? []).slice(0, 200)})`;
const filterUndoArgs = (name: string, address: string | undefined, d: FilterDef, enabled?: boolean) =>
  `email_filters_set avec filter_name = "${name}"${address ? `, address = "${address}"` : ""}, rules = ${JSON.stringify(d.rules)}, actions = ${JSON.stringify(d.actions)}${enabled === undefined ? "" : `, enabled = ${enabled}`}`;

function filterParams(ctx: Context, name: string, address: string | undefined, d: FilterDef): Record<string, string> {
  const p: Record<string, string> = { filtername: name };
  if (address) p.account = address;
  d.rules.forEach((r, i) => {
    p[`part${i + 1}`] = FILTER_FIELDS[r.field]; p[`match${i + 1}`] = FILTER_MATCHES[r.match]; p[`val${i + 1}`] = r.value;
    if (i < d.rules.length - 1) p[`opt${i + 1}`] = r.join;
  });
  d.actions.forEach((a, i) => {
    const n = i + 1;
    if (a.action === "forward") { p[`action${n}`] = "deliver"; p[`dest${n}`] = a.target!; }
    else if (a.action === "reject") { p[`action${n}`] = "fail"; p[`dest${n}`] = a.target ?? "Message refused"; }
    else if (a.action === "discard") { p[`action${n}`] = "save"; p[`dest${n}`] = "/dev/null"; }
    else if (a.action === "stop") p[`action${n}`] = "finish";
    else { p[`action${n}`] = "save"; p[`dest${n}`] = `${homeDir(ctx)}/mail/${domainOfAddress(address!)}/${localOf(address!)}/.${a.target}`; }
  });
  return p;
}

WRITE_TOOLS.push(
  {
    name: "email_filters_set",
    simple: true,
    title: "Create or change an email filter",
    description: "Filter of a mailbox (or of the whole account without address): rules (field, match, value) and actions (move to a folder, forward, reject, discard, stop). Replaces a filter of the same name (its previous rules are given to undo). Discarding mail and forwarding outside the account are always asked; piping to a program is not offered",
    input: {
      filter_name: FILTER_NAME.describe("Name of the filter"),
      address: ADDRESS.optional().describe("Mailbox of the account; empty = filter of the whole account"),
      rules: z.array(RULE).min(1).max(10).describe("Conditions, checked in order"),
      actions: z.array(ACTION).min(1).max(5).describe("What to do with matching messages"),
      enabled: z.boolean().optional().describe("Active or not (default: active for a new filter, unchanged for an existing one)"),
    },
    requires: "email_filters_list",
    async preview(ctx, { filter_name, address, rules, actions, enabled }) {
      const domains = address ? await ownDomain(ctx, domainOfAddress(address)) : await accountDomains(ctx);
      const outside: string[] = [];
      for (const a of actions as FilterDef["actions"]) {
        if (a.action === "forward") {
          const t = ADDRESS.safeParse(a.target ?? "");
          if (!t.success) throw refuse("forward needs target: one email address.");
          a.target = t.data;
          if (!domains.includes(domainOfAddress(t.data))) outside.push(t.data);
        } else if (a.action === "move") {
          if (!address) throw refuse("move needs address: a filter of the whole account has no mailbox to move into.");
          const f = FOLDER.safeParse(a.target ?? "");
          if (!f.success) throw refuse("move needs target: a folder name of the mailbox, e.g. Archives (no /).");
          a.target = f.data;
        } else if (a.action === "reject") {
          if (a.target && (a.target.length > 200 || /[\r\n]/.test(a.target))) throw refuse("The reject message is one line of 200 characters at most.");
        } else if (a.target) throw refuse(`${a.action} takes no target.`);
      }
      for (const r of rules as FilterDef["rules"]) if (/^(not_)?(above|below)$/.test(r.match) && Number.isNaN(Number(r.value))) throw refuse(`${r.match} compares numbers: "${r.value}" is not a number.`);
      const before = await filterOf(ctx, filter_name, address);
      const def: FilterDef = { rules, actions };
      const discards = (actions as FilterDef["actions"]).some((a) => a.action === "discard");
      return {
        summary: `${before ? "Modifier" : "Créer"} le filtre « ${filter_name} » (${address ?? "tout le compte"})`,
        details: [`Avant : ${before ? describeFilter(before.def, before.raw) + (before.enabled === false ? " (désactivé)" : "") : "aucun filtre de ce nom"}`, `Après : ${describeFilter(def)}${(enabled ?? before?.enabled) === false ? " (désactivé)" : ""}`],
        undo: before ? (before.def ? filterUndoArgs(filter_name, address, before.def, before.enabled) : "remettre l'ancien filtre dans cPanel (il contient un réglage que cet outil ne sait pas écrire)") : `email_filters_delete avec filter_name = "${filter_name}"${address ? ` et address = "${address}"` : ""}`,
        target: { text: `filtre « ${filter_name} » ${address ?? "compte"}` },
        ...(discards ? { alwaysAsk: "les messages qui correspondent seront supprimés sans être lus" }
          : outside.length ? { alwaysAsk: `envoie des messages vers une adresse extérieure au compte (${outside.join(", ")})` } : {}),
      };
    },
    async run(ctx, { filter_name, address, rules, actions, enabled }) {
      const before = await filterOf(ctx, filter_name, address);
      const p = filterParams(ctx, filter_name, address, { rules, actions });
      if (before) p.oldfiltername = filter_name;
      await ctx.client.uapi("Email", "store_filter", p);
      const scope = { filtername: filter_name, ...(address ? { account: address } : {}) };
      // cPanel turns a filter back on when it stores it: not given = the state it had.
      if ((enabled ?? before?.enabled) === false) await ctx.client.uapi("Email", "disable_filter", scope);
      else if (enabled === true && before?.enabled === false) await ctx.client.uapi("Email", "enable_filter", scope);
      const now = await filterOf(ctx, filter_name, address);
      return { filter: filter_name, scope: address ?? "account", now: now ? describeFilter(now.def, now.raw) : null, enabled: now?.enabled, ...(before ? { previous: before.def ?? before.raw } : {}) };
    },
  },
  {
    name: "email_filters_delete",
    simple: true,
    title: "Delete an email filter",
    description: "Removes one filter of a mailbox (or of the whole account without address); its rules and actions are returned to undo",
    input: { filter_name: FILTER_NAME.describe("Name of the filter"), address: ADDRESS.optional().describe("Mailbox; empty = filter of the whole account") },
    requires: "email_filters_list",
    async preview(ctx, { filter_name, address }) {
      if (address) await ownDomain(ctx, domainOfAddress(address));
      const before = await filterOf(ctx, filter_name, address);
      if (!before) throw refuse(`No filter named "${filter_name}" (${address ?? "account"}).`);
      return {
        summary: `Supprimer le filtre « ${filter_name} » (${address ?? "tout le compte"})`,
        details: [`Avant : ${describeFilter(before.def, before.raw)}`, "Après : aucun filtre de ce nom"],
        undo: before.def ? filterUndoArgs(filter_name, address, before.def, before.enabled) : "remettre le filtre dans cPanel (il contient un réglage que cet outil ne sait pas écrire ; il est renvoyé tel quel dans le résultat)",
        target: { text: `filtre « ${filter_name} » ${address ?? "compte"}` },
      };
    },
    async run(ctx, { filter_name, address }) {
      const before = await filterOf(ctx, filter_name, address);
      await ctx.client.uapi("Email", "delete_filter", { filtername: filter_name, ...(address ? { account: address } : {}) });
      return { filter: filter_name, scope: address ?? "account", deleted: true, previous: before ? before.def ?? before.raw : null };
    },
  },
  {
    name: "email_lists_modify",
    simple: true,
    title: "Make a mailing list public or private",
    description: "Privacy of a Mailman list: private = hidden from the list directory, private archive, subscriptions approved by the administrator; public = shown, public archive, anyone can subscribe (with a confirmation email). Making it public is always asked",
    input: {
      list: z.string().trim().min(1).max(100).regex(/^[A-Za-z0-9._-]+(@[a-z0-9.-]+)?$/, "a list name, e.g. news or news@example.com").describe("List name (as email_lists_list shows it)"),
      access: z.enum(["private", "public"]).describe("private or public"),
    },
    requires: "email_lists_list",
    async preview(ctx, { list, access }) {
      const lists = asList((await ctx.client.uapi("Email", "list_lists")).data);
      const l = lists.find((x: any) => [x.list, x.listid, `${x.list}@${x.domain ?? ""}`].map((v) => String(v ?? "").toLowerCase()).includes(list.toLowerCase()));
      if (!l) throw refuse(`No mailing list named "${list}".`);
      const before = String(l.accesstype ?? "").toLowerCase();
      if (before === access) throw refuse(`${list} is already ${access}.`);
      return {
        summary: `Liste ${l.list} : ${access === "private" ? "privée" : "publique"}`,
        details: [`Avant : ${before || "inconnu"}`, access === "private" ? "Après : cachée de l'annuaire, archives privées, inscriptions validées par l'administrateur (avec e-mail de confirmation)" : "Après : visible dans l'annuaire, archives publiques, inscription libre (avec e-mail de confirmation)", "Les trois réglages sont remis à ces valeurs (cPanel ne permet pas de lire les anciens séparément)"],
        undo: before === "private" || before === "public" ? `email_lists_modify avec list = "${l.list}" et access = "${before}"` : undefined,
        target: { text: `liste ${l.list}` },
        ...(access === "public" ? { alwaysAsk: "rend les archives de la liste lisibles par tous et ouvre les inscriptions à n'importe qui" } : {}),
      };
    },
    async run(ctx, { list, access }) {
      const lists = asList((await ctx.client.uapi("Email", "list_lists")).data);
      const l = lists.find((x: any) => [x.list, x.listid, `${x.list}@${x.domain ?? ""}`].map((v) => String(v ?? "").toLowerCase()).includes(list.toLowerCase()));
      const name = String(l?.list ?? list);
      const v = access === "private" ? { advertised: "0", archive_private: "1", subscribe_policy: "3" } : { advertised: "1", archive_private: "0", subscribe_policy: "1" };
      await ctx.client.uapi("Email", "set_list_privacy_options", { list: name, ...v });
      const now = asList((await ctx.client.uapi("Email", "list_lists")).data).find((x: any) => String(x.list) === name);
      return { list: name, access: now?.accesstype ?? access };
    },
  },
);

// ---------------------------------------------------------------- level 1, group 4: domains
// Redirects (written by cPanel in the .htaccess of the domain's folder), subdomains and aliases.

const REDIRECT_PATH = z.string().trim().max(500).regex(/^\/[^\s"'<>\\?#]*$/, "a path starting with /, e.g. /old-page (no ? # quotes or spaces)");
/** Folders of the home that must never become a website. */
const NOT_A_SITE = /^(mail|etc|ssl|logs|access-logs|tmp|perl5|cache|\.[^/]*)(\/|$)/;
/** Names cPanel keeps for its own services. */
const RESERVED_SUB = new Set(["www", "mail", "cpanel", "webmail", "webdisk", "whm", "ftp", "cpcontacts", "cpcalendars", "autodiscover", "autoconfig"]);

interface RedirectDef { path: string; to: string; type: "permanent" | "temporary"; www: "both" | "without" | "only"; wildcard: boolean }

const barePath = (p: string) => (p.replace(/\/+$/, "") || "/");
/** The redirect of a domain for one path, as cPanel lists it (an entry for all domains is not the domain's own). */
async function redirectOf(ctx: Context, domain: string, path: string): Promise<{ raw: any; def: RedirectDef | null } | null> {
  const list = asList((await ctx.client.uapi("Mime", "list_redirects")).data);
  const raw = list.find((r: any) => {
    const d = String(r.domain ?? "").toLowerCase();
    return (d === domain || d === `www.${domain}`) && barePath(String(r.sourceurl ?? r.src ?? "/") || "/") === barePath(path);
  });
  return raw ? { raw, def: redirectBack(raw) } : null;
}
/** A cPanel redirect in the tool's own words, or null when the tool could not write it back (hand-made rule…). */
export function redirectBack(raw: any): RedirectDef | null {
  const f = formatRedirect(raw);
  const code = String(raw.statuscode ?? "");
  if ((raw.kind && raw.kind !== "rewrite") || (code && !/^30[12]$/.test(code))) return null;
  if (!REDIRECT_PATH.safeParse(f.path || "/").success || !/^https?:\/\//i.test(String(f.to ?? ""))) return null;
  return {
    path: f.path || "/", to: String(f.to), type: f.type.startsWith("permanent") ? "permanent" : "temporary",
    www: /^www\./i.test(String(raw.domain ?? "")) ? "only" : Number(raw.matchwww) ? "both" : "without", wildcard: !!Number(raw.wildcard),
  };
}
const describeRedirect = (d: RedirectDef) =>
  `${d.path}${d.wildcard ? " et tout ce qu'il contient" : ""} → ${d.to} (${d.type === "permanent" ? "permanente, 301" : "temporaire, 302"}${d.www === "only" ? ", seulement avec www" : d.www === "without" ? ", seulement sans www" : ""})`;
const redirectUndo = (domain: string, d: RedirectDef) =>
  `domains_redirects_set avec domain = "${domain}", path = "${d.path}", to = "${d.to}", type = "${d.type}", www = "${d.www}", wildcard = ${d.wildcard}`;
const redirectParams = (domain: string, d: RedirectDef) => ({
  domain, src: d.path, redirect: d.to, type: d.type === "permanent" ? "permanent" : "temp",
  redirect_wildcard: d.wildcard ? 1 : 0, redirect_www: d.www === "both" ? 0 : d.www === "without" ? 1 : 2,
});
async function rootOf(ctx: Context, domain: string): Promise<string | undefined> {
  return (await collectDomains(ctx)).find((d) => d.domain.toLowerCase() === domain)?.document_root;
}
async function removeRedirect(ctx: Context, domain: string, raw: any) {
  const docroot = raw.docroot ?? (await rootOf(ctx, domain));
  await ctx.client.uapi("Mime", "delete_redirect", { domain: String(raw.domain), src: String(raw.sourceurl ?? raw.src ?? "/"), docroot });
}

/** Would a visitor sent to `to` be redirected again by the same rule? */
export function redirectLoops(domain: string, d: Pick<RedirectDef, "path" | "to" | "www" | "wildcard">): boolean {
  const u = new URL(d.to);
  const host = u.hostname.toLowerCase();
  const caught = [...(d.www !== "only" ? [domain] : []), ...(d.www !== "without" ? [`www.${domain}`] : [])];
  if (!caught.includes(host)) return false;
  const from = barePath(d.path), dest = barePath(u.pathname);
  return dest === from || (d.wildcard && (from === "/" || dest.startsWith(from + "/")));
}

/** API 2 answers some refusals inside the data, with result 0 and a reason. */
function api2Refusal(data: any): string | undefined {
  const r = asList(data)[0] as any;
  return r && (r.result === 0 || r.result === "0") ? String(r.reason ?? "refused by cPanel") : undefined;
}

WRITE_TOOLS.push(
  {
    name: "domains_redirects_set",
    simple: true,
    title: "Create or change a redirect",
    description: "Redirects a path of a domain of the account to another address (301 or 302). Replaces the redirect of the same domain and path (the previous one is given to undo). Always asked: a destination outside the account's domains, and redirecting the home page or the whole site",
    input: {
      domain: DOMAIN.describe("Domain or subdomain of the account, without www"),
      path: REDIRECT_PATH.default("/").describe("Path redirected, e.g. /old-page (default / = the home page only, or the whole site with wildcard)"),
      to: z.string().trim().max(1000).regex(/^https?:\/\/[^\s"'<>\\]+$/i, "a full address, e.g. https://example.com/new-page").describe("Full destination address, http(s)://…"),
      type: z.enum(["permanent", "temporary"]).default("temporary").describe("permanent = 301, kept in memory by browsers and hard to take back; temporary = 302"),
      www: z.enum(["both", "without", "only"]).default("both").describe("both = with and without www; without = only without www; only = only with www"),
      wildcard: z.boolean().default(false).describe("Also redirect everything below the path, to the same file name at the destination"),
    },
    requires: "domains_redirects_list",
    async preview(ctx, args) {
      const { domain } = args;
      const def: RedirectDef = { path: args.path ?? "/", to: args.to, type: args.type ?? "temporary", www: args.www ?? "both", wildcard: args.wildcard ?? false };
      const domains = await ownDomain(ctx, domain);
      let u: URL;
      try { u = new URL(def.to); } catch { throw refuse(`Not a valid address: ${def.to}`); }
      if (u.username || u.password) throw refuse("The destination must not contain a user name or a password.");
      if (redirectLoops(domain, def)) throw refuse(`${def.to} would be redirected again by this same rule: endless loop.`);
      const before = await redirectOf(ctx, domain, def.path);
      if (before && !before.def) throw refuse(`${domain}${def.path} already has a redirect this tool cannot write back (${before.raw.kind ?? "?"} ${before.raw.statuscode ?? ""}): change it in cPanel.`);
      if (before?.def && describeRedirect(before.def) === describeRedirect(def)) throw refuse("This redirect already exists: nothing to change.");
      const root = await rootOf(ctx, domain);
      const host = u.hostname.toLowerCase().replace(/^www\./, "");
      const why = [
        ...(!domains.includes(host) ? [`envoie les visiteurs vers un site extérieur au compte (${u.hostname})`] : []),
        ...(barePath(def.path) === "/" ? [def.wildcard ? `tout le site ${domain} ne sera plus affiché` : `la page d'accueil de ${domain} ne sera plus affichée`] : []),
      ];
      return {
        summary: `${before ? "Modifier" : "Créer"} la redirection de ${domain}${def.path} vers ${def.to}`,
        details: [`Avant : ${before?.def ? describeRedirect(before.def) : "aucune redirection sur ce chemin"}`, `Après : ${describeRedirect(def)}`,
          ...(root ? [`cPanel l'écrit dans ${root}/.htaccess`] : []),
          ...(def.type === "permanent" ? ["Permanente : les navigateurs la gardent en mémoire, même après son retrait"] : [])],
        undo: before?.def ? redirectUndo(domain, before.def) : `domains_redirects_delete avec domain = "${domain}" et path = "${def.path}"`,
        target: { domains: [domain], ...(root ? { paths: [`${root}/.htaccess`] } : {}) },
        ...(why.length ? { alwaysAsk: why.join(" ; ") } : {}),
      };
    },
    async run(ctx, args) {
      const { domain } = args;
      const def: RedirectDef = { path: args.path ?? "/", to: args.to, type: args.type ?? "temporary", www: args.www ?? "both", wildcard: args.wildcard ?? false };
      const before = await redirectOf(ctx, domain, def.path);
      // Checked again: with an approval, the redirect may have changed since the preview.
      if (before && !before.def) throw refuse(`${domain}${def.path} already has a redirect this tool cannot write back: change it in cPanel.`);
      if (before) await removeRedirect(ctx, domain, before.raw);
      try { await ctx.client.uapi("Mime", "add_redirect", redirectParams(domain, def)); }
      catch (e) {
        if (!before?.def) throw e;
        let back = "the previous redirect was put back";
        try { await ctx.client.uapi("Mime", "add_redirect", redirectParams(domain, before.def)); }
        catch { back = `the previous redirect could NOT be put back: ${redirectUndo(domain, before.def)}`; }
        throw refuse(`${(e as Error).message} (${back})`);
      }
      const now = await redirectOf(ctx, domain, def.path);
      if (!now) throw refuse("cPanel answered yes, but the redirect is not in its list. Check domains_redirects_list.");
      return { domain, redirect: now.def ?? formatRedirect(now.raw), ...(before?.def ? { previous: before.def } : {}) };
    },
  },
  {
    name: "domains_redirects_delete",
    simple: true,
    title: "Delete a redirect",
    description: "Removes the redirect of one path of a domain; the redirect removed is given to undo",
    input: { domain: DOMAIN.describe("Domain or subdomain of the account, without www"), path: REDIRECT_PATH.default("/").describe("Path redirected, as domains_redirects_list shows it") },
    requires: "domains_redirects_list",
    async preview(ctx, { domain, path = "/" }) {
      await ownDomain(ctx, domain);
      const before = await redirectOf(ctx, domain, path);
      if (!before) throw refuse(`No redirect on ${domain}${path}.`);
      if (!before.def) throw refuse(`The redirect of ${domain}${path} was not made by cPanel in a form this tool can write back (${before.raw.kind ?? "?"} ${before.raw.statuscode ?? ""}): remove it in cPanel.`);
      const root = before.raw.docroot ?? (await rootOf(ctx, domain));
      return {
        summary: `Supprimer la redirection de ${domain}${before.def.path} vers ${before.def.to}`,
        details: [`Avant : ${describeRedirect(before.def)}`, "Après : le site répond lui-même sur ce chemin", ...(root ? [`cPanel la retire de ${root}/.htaccess`] : [])],
        undo: redirectUndo(domain, before.def),
        target: { domains: [domain], ...(root ? { paths: [`${root}/.htaccess`] } : {}) },
      };
    },
    async run(ctx, { domain, path = "/" }) {
      const before = await redirectOf(ctx, domain, path);
      if (!before) throw refuse(`No redirect on ${domain}${path}.`);
      if (!before.def) throw refuse(`The redirect of ${domain}${path} cannot be written back by this tool: remove it in cPanel.`);
      await removeRedirect(ctx, domain, before.raw);
      if (await redirectOf(ctx, domain, path)) throw refuse("cPanel answered yes, but the redirect is still in its list. Check domains_redirects_list.");
      return { domain, path, deleted: true, previous: before.def };
    },
  },
  {
    name: "domains_subdomains_create",
    simple: true,
    title: "Create a subdomain",
    description: "Creates a subdomain of a domain of the account, with the folder you give (never one chosen by cPanel). Always asked when that folder already exists and is not public yet. The certificate is not created",
    input: {
      name: z.string().trim().toLowerCase().max(200).regex(/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*$/, "letters, digits and hyphens, e.g. blog").describe("Name before the domain, e.g. blog"),
      parent_domain: DOMAIN.describe("Domain of the account it is created on, e.g. example.com"),
      document_root: z.string().trim().min(1).max(1000).describe("Folder of the website, relative to your workspace; created if it does not exist"),
    },
    requires: "domains_list",
    async preview(ctx, { name, parent_domain, document_root }) {
      const p = await subdomainPlan(ctx, name, parent_domain, document_root);
      const all = await collectDomains(ctx);
      const roots = all.map((d) => d.document_root).filter(Boolean) as string[];
      const shared = all.filter((d) => d.document_root === p.abs).map((d) => d.domain);
      const isPublic = roots.some((r) => p.abs === r || p.abs.startsWith(r + "/"));
      const info = await infoOf(ctx, p.abs);
      if (info && info.type && !/^(dir|directory)$/.test(info.type)) throw refuse(`${p.abs} is a file, not a folder.`);
      return {
        summary: `Créer le sous-domaine ${p.full} (dossier ${p.abs})`,
        details: [`Dossier : ${info ? "existe déjà, son contenu sera visible sur ce sous-domaine" : "créé par cPanel"}`,
          ...(shared.length ? [`Même dossier que : ${shared.join(", ")} (même site affiché)`] : []),
          "Certificat SSL : à créer ensuite"],
        undo: `supprimer le sous-domaine ${p.full} dans cPanel, Domaines (domains_subdomains_delete n'existe pas encore) ; son dossier reste`,
        target: { paths: [p.abs], recursive: true, domains: [p.full] },
        ...(info && !isPublic ? { alwaysAsk: `rend public le contenu du dossier ${p.abs}, qui ne l'est pas aujourd'hui` } : {}),
      };
    },
    async run(ctx, { name, parent_domain, document_root }) {
      const p = await subdomainPlan(ctx, name, parent_domain, document_root);
      await ctx.client.uapi("SubDomain", "addsubdomain", { domain: p.label, rootdomain: p.root, dir: p.abs.slice(homeDir(ctx).length), disallowdot: 0 });
      const now = (await collectDomains(ctx)).find((d) => d.domain.toLowerCase() === p.full);
      if (!now) throw refuse(`cPanel answered yes, but ${p.full} is not in its list. Check domains_list.`);
      return {
        created: p.full, document_root: now.document_root,
        ...(now.document_root && now.document_root !== p.abs ? { warning: `cPanel used another folder than the one asked (${p.abs})` } : {}),
        next: "No SSL certificate yet: https:// will show a warning until one is issued.",
      };
    },
  },
  {
    name: "domains_aliases_create",
    simple: true,
    title: "Add an alias domain",
    description: "Adds a domain that shows the same website as the main domain of the account (parked domain). The domain must be yours and already point to this server, or cPanel refuses it",
    input: { domain: DOMAIN.describe("Domain to add, without www") },
    requires: "domains_list",
    async preview(ctx, { domain }) {
      const main = await aliasMain(ctx, domain);
      const root = await rootOf(ctx, main);
      return {
        summary: `Ajouter le domaine alias ${domain}`,
        details: [`Affichera le même site que ${main}${root ? ` (${root})` : ""}`, "Le domaine doit déjà pointer vers ce serveur, sinon cPanel refuse"],
        undo: `retirer l'alias ${domain} dans cPanel, Domaines (domains_aliases_delete n'existe pas encore)`,
        target: { domains: [domain], ...(root ? { paths: [root] } : {}) },
      };
    },
    async run(ctx, { domain }) {
      const main = await aliasMain(ctx, domain);
      try { await ctx.client.uapi("Park", "park", { domain }); }
      catch (e) {
        // UAPI has Park::park only on recent versions of cPanel: API 2 before.
        if (!missingFunction(e) && !(e instanceof CpanelError && e.kind === "unavailable")) throw e;
        const no = api2Refusal(await ctx.client.api2("Park", "park", { domain }));
        if (no) throw refuse(`cPanel refused ${domain}: ${no}`);
      }
      if (!(await accountDomains(ctx)).includes(domain)) throw refuse(`cPanel answered yes, but ${domain} is not in its list. Check domains_list.`);
      return { created: domain, shows_the_site_of: main, next: "No SSL certificate yet: https:// will show a warning until one is issued." };
    },
  },
);

/** Checks of a new subdomain; `label` and `root` are what cPanel expects (root = a real domain, never a subdomain). */
async function subdomainPlan(ctx: Context, name: string, parent: string, folder: string) {
  const d = (await ctx.client.uapi("DomainInfo", "list_domains")).data ?? {};
  const all = await ownDomain(ctx, parent);
  const full = `${name}.${parent}`;
  if (full.length > 253) throw refuse("This name is too long.");
  if (all.includes(full)) throw refuse(`${full} already exists on this account.`);
  if (RESERVED_SUB.has(name.split(".")[0])) throw refuse(`"${name.split(".")[0]}" is kept by cPanel for its own services.`);
  const real = [d.main_domain, ...asList(d.addon_domains), ...asList(d.parked_domains)].filter(Boolean).map((x: any) => String(x).toLowerCase());
  const root = real.filter((r) => full.endsWith("." + r)).sort((a, b) => b.length - a.length)[0];
  if (!root) throw refuse(`${parent} is not under a domain of this account.`);
  const abs = resolvePath(ctx, folder);
  const home = homeDir(ctx);
  if (abs === home) throw refuse("The home folder itself cannot be a website: give a folder inside it.");
  if (NOT_A_SITE.test(abs.slice(home.length + 1))) throw refuse(`${abs} is a private folder of the account (mail, keys, settings…): it cannot be a website.`);
  return { full, label: full.slice(0, -(root.length + 1)), root, abs };
}

/** Checks of a new alias; returns the main domain. */
async function aliasMain(ctx: Context, domain: string): Promise<string> {
  const all = await accountDomains(ctx);
  if (domain.startsWith("www.")) throw refuse("Give the domain without www: cPanel adds it.");
  if (all.includes(domain)) throw refuse(`${domain} is already on this account.`);
  const parent = all.find((x) => domain.endsWith("." + x));
  if (parent) throw refuse(`${domain} is under ${parent}, already on this account: use domains_subdomains_create.`);
  return String(all[0]);
}

// ---------------------------------------------------------------- level 1, group 5: security, logs, FTP, SSH

/** An IP Blocker entry: one address, a CIDR block or a range "a-b" (IPv4 or IPv6). */
export interface IpEntry { text: string; list: BlockList; size: number; family: 4 | 6 }
const v4n = (ip: string) => ip.split(".").reduce((n, x) => n * 256 + Number(x), 0);
export function parseIpEntry(raw: string): IpEntry {
  const text = raw.trim();
  const list = new BlockList();
  let m: RegExpMatchArray | null;
  if (isIP(text)) {
    const f = isIP(text) as 4 | 6;
    list.addAddress(text, f === 4 ? "ipv4" : "ipv6");
    return { text, list, size: 1, family: f };
  }
  if ((m = text.match(/^([^/\s]+)\/(\d{1,3})$/)) && isIP(m[1])) {
    const f = isIP(m[1]) as 4 | 6, bits = Number(m[2]);
    if (bits > (f === 4 ? 32 : 128)) throw refuse(`${text}: the prefix is larger than ${f === 4 ? 32 : 128}.`);
    list.addSubnet(m[1], bits, f === 4 ? "ipv4" : "ipv6");
    return { text, list, size: 2 ** ((f === 4 ? 32 : 128) - bits), family: f };
  }
  if ((m = text.match(/^([^-\s]+)-([^-\s]+)$/)) && isIP(m[1]) && isIP(m[1]) === isIP(m[2])) {
    const f = isIP(m[1]) as 4 | 6;
    try { list.addRange(m[1], m[2], f === 4 ? "ipv4" : "ipv6"); } catch { throw refuse(`${text}: the first address must come before the last one.`); }
    return { text, list, size: f === 4 ? v4n(m[2]) - v4n(m[1]) + 1 : 2 ** 64, family: f };
  }
  throw refuse(`${raw}: give one address (203.0.113.7), a block (203.0.113.0/24) or a range (203.0.113.10-203.0.113.20).`);
}
const covers = (e: IpEntry, ip: string) => { const f = isIP(ip); return f === e.family && e.list.check(ip, f === 4 ? "ipv4" : "ipv6"); };
async function lastLoginIp(ctx: Context): Promise<string | undefined> {
  try { const d = (await ctx.client.uapi("LastLogin", "get_last_or_current_logged_in_ip")).data; const ip = String(typeof d === "object" && d ? (d.ip ?? "") : d ?? "").trim(); return isIP(ip) ? ip : undefined; } catch { return undefined; }
}
const IP_ARG = z.string().trim().min(2).max(100).describe("One address (203.0.113.7), a block (203.0.113.0/24) or a range (203.0.113.10-203.0.113.20); IPv6 too");

async function hotlinkNow(ctx: Context): Promise<{ enabled: boolean; sites: string[]; extensions: string; redirect: string; allowDirect: boolean }> {
  const d = (await ctx.client.uapi("Mime", "list_hotlinks")).data ?? {};
  const sites = (Array.isArray(d.urls) ? d.urls : String(d.urls ?? "").split(/[\n,]+/)).map((x: any) => String(x).trim()).filter(Boolean);
  const alt = asList(d.allowed_referrers).map((x: any) => String(x).trim()).filter(Boolean);
  return { enabled: String(d.state ?? "").toLowerCase() === "enabled" || d.state === 1 || d.state === true, sites: sites.length ? sites : alt, extensions: String(d.extensions ?? ""), redirect: String(d.redirect_url ?? ""), allowDirect: !!Number(d.allow_null ?? 0) };
}
const EXTENSIONS = z.string().trim().max(300).regex(/^[A-Za-z0-9]{1,10}(\s*,\s*[A-Za-z0-9]{1,10})*$/, "extensions separated by commas, e.g. jpg,jpeg,png,gif");
const URLX = z.string().trim().max(500).regex(/^https?:\/\/[^\s"'<>\\]+$/, "a full address, http(s)://...");

async function privacyOf(ctx: Context, abs: string): Promise<{ protected: boolean; name: string }> {
  const p = (await ctx.client.uapi("DirectoryPrivacy", "is_directory_protected", { dir: abs })).data;
  return { protected: !!Number(typeof p === "object" && p ? p.protected : p), name: String((typeof p === "object" && p ? p.auth_name : "") ?? "") };
}
async function logsNow(ctx: Context): Promise<{ archive: boolean; prune: boolean; retention: number }> {
  const d = (await ctx.client.uapi("LogManager", "get_settings")).data ?? {};
  return { archive: !!Number(d.archive_logs), prune: !!Number(d.prune_archive), retention: Number(d.retention_days ?? 0) || 0 };
}

WRITE_TOOLS.push(
  {
    name: "security_ipblocker_add",
    simple: true,
    title: "Block an IP address",
    description: "Denies an address, a block or a range access to the websites (IP Blocker, written in public_html/.htaccess). Refused: the address of the last cPanel login, loopback, blocks larger than a /16 (IPv4) or /32 (IPv6). Blocks larger than 256 addresses are always asked",
    input: { ip: IP_ARG },
    requires: "security_ipblocker_list",
    async preview(ctx, { ip }) {
      const e = parseIpEntry(ip);
      if ((e.family === 4 && e.size > 65536) || (e.family === 6 && e.size > 2 ** 96)) throw refuse(`${e.text} covers too many addresses (more than a /${e.family === 4 ? 16 : 32}): block smaller ranges.`);
      for (const lo of ["127.0.0.1", "::1"]) if (covers(e, lo)) throw refuse(`${e.text} includes the loopback address ${lo} (the server itself).`);
      const mine = await lastLoginIp(ctx);
      if (mine && covers(e, mine)) throw refuse(e.size === 1 ? `${mine} is the address of the last cPanel login (probably the owner's): not blocked.` : `${e.text} includes ${mine}, the address of the last cPanel login (probably the owner's): not blocked.`);
      const now = await ipDenyList(ctx);
      if (now.some((x) => x.ip === e.text)) throw refuse(`${e.text} is already blocked.`);
      const inside = now.find((x) => { try { const p = parseIpEntry(x.ip); return isIP(e.text) ? covers(p, e.text) : false; } catch { return false; } });
      if (inside) throw refuse(`${e.text} is already blocked by ${inside.ip}.`);
      return {
        summary: `Bloquer ${e.text} sur les sites du compte`,
        details: [`Adresses concernées : ${e.size === 1 ? "1" : e.size.toLocaleString("fr-FR")}`, `Déjà bloquées : ${now.length ? now.map((x) => x.ip).join(", ") : "aucune"}`, "cPanel l'écrit dans public_html/.htaccess"],
        undo: `security_ipblocker_remove avec ip = "${e.text}"`,
        target: { text: `blocage IP ${e.text}` },
        ...(e.size > 256 ? { alwaysAsk: `bloque ${e.size.toLocaleString("fr-FR")} adresses d'un coup : des visiteurs légitimes peuvent être concernés` } : {}),
      };
    },
    async run(ctx, { ip }) {
      const e = parseIpEntry(ip);
      const r = (await ctx.client.uapi("BlockIP", "add_ip", { ip: e.text })).data;
      return { blocked: e.text, as_written_by_cpanel: asList(r), now: (await ipDenyList(ctx)).map((x) => x.ip) };
    },
  },
  {
    name: "security_ipblocker_remove",
    simple: true,
    title: "Unblock an IP address",
    description: "Removes one entry of the IP Blocker, written exactly as security_ipblocker_list shows it; the undo is given",
    input: { ip: IP_ARG.describe("Entry as security_ipblocker_list shows it") },
    requires: "security_ipblocker_list",
    async preview(ctx, { ip }) {
      const now = await ipDenyList(ctx);
      const hit = now.find((x) => x.ip === ip.trim() || (x.start && x.end && `${x.start}-${x.end}` === ip.trim()));
      if (!hit) throw refuse(`${ip} is not blocked${now.length ? ` (blocked: ${now.map((x) => x.ip).join(", ")})` : ""}: give the entry exactly as security_ipblocker_list shows it.`);
      return {
        summary: `Débloquer ${hit.ip}`,
        details: [`Avant : ${now.map((x) => x.ip).join(", ")}`, `Après : ${now.filter((x) => x !== hit).map((x) => x.ip).join(", ") || "aucun blocage"}`],
        undo: `security_ipblocker_add avec ip = "${hit.ip}"`,
        target: { text: `blocage IP ${hit.ip}` },
      };
    },
    async run(ctx, { ip }) {
      const now = await ipDenyList(ctx);
      const hit = now.find((x) => x.ip === ip.trim() || (x.start && x.end && `${x.start}-${x.end}` === ip.trim()));
      await ctx.client.uapi("BlockIP", "remove_ip", { ip: hit?.ip ?? ip.trim() });
      return { unblocked: hit?.ip ?? ip.trim(), now: (await ipDenyList(ctx)).map((x) => x.ip) };
    },
  },
  {
    name: "security_hotlink_set",
    simple: true,
    title: "Turn hotlink protection on or off",
    description: "Stops other websites from embedding the account's files (images…): on with the allowed sites, protected extensions and where hotlinkers are sent, or off. The account's own domains are always kept in the allowed sites",
    input: {
      enabled: z.boolean().describe("Protection on or off"),
      allowed_sites: z.array(URLX).max(50).optional().describe("Sites allowed to embed the files, e.g. https://partner.example (default: kept, the account's domains are always added)"),
      extensions: EXTENSIONS.optional().describe("Protected extensions (default: kept, else jpg,jpeg,gif,png,bmp,webp)"),
      redirect_url: URLX.optional().describe("Where a hotlinked file request is sent (default: kept, else none)"),
      allow_direct: z.boolean().optional().describe("Allow requests without referrer, e.g. typing the address (default: kept, else true)"),
    },
    requires: "security_hotlink_get",
    async preview(ctx, a) {
      const before = await hotlinkNow(ctx);
      const after = hotlinkTarget(before, a, await accountDomains(ctx));
      if (!a.enabled && !before.enabled) throw refuse("Hotlink protection is already off.");
      if (a.enabled && before.enabled && JSON.stringify(after) === JSON.stringify({ sites: before.sites, extensions: before.extensions, redirect: before.redirect, allowDirect: before.allowDirect })) throw refuse("Nothing to change.");
      const desc = (x: { sites: string[]; extensions: string; redirect: string; allowDirect: boolean }) => `extensions ${x.extensions || "?"} ; sites autorisés : ${x.sites.length} ; renvoi : ${x.redirect || "aucun"} ; accès direct ${x.allowDirect ? "autorisé" : "refusé"}`;
      return {
        summary: a.enabled ? `Protection contre le hotlink : activée (${after.extensions})` : "Protection contre le hotlink : désactivée",
        details: [`Avant : ${before.enabled ? `activée, ${desc(before)}` : "désactivée"}`, `Après : ${a.enabled ? `activée, ${desc(after)}` : "désactivée"}`],
        undo: before.enabled ? `security_hotlink_set avec enabled = true, allowed_sites = ${JSON.stringify(before.sites)}, extensions = "${before.extensions}"${before.redirect ? `, redirect_url = "${before.redirect}"` : ""}, allow_direct = ${before.allowDirect}` : "security_hotlink_set avec enabled = false",
        target: { text: "protection hotlink" },
      };
    },
    async run(ctx, a) {
      const before = await hotlinkNow(ctx);
      if (!a.enabled) await ctx.client.uapi("Mime", "disable_hotlinks");
      else {
        const t = hotlinkTarget(before, a, await accountDomains(ctx));
        await ctx.client.uapi("Mime", "add_hotlink", { urls: t.sites.join("\n"), extensions: t.extensions, redirect_url: t.redirect, allow_null: t.allowDirect ? 1 : 0 });
        if (!(await hotlinkNow(ctx)).enabled) await ctx.client.uapi("Mime", "enable_hotlinks");
      }
      return { now: await hotlinkNow(ctx) };
    },
  },
  {
    name: "security_privacy_set",
    simple: true,
    title: "Password-protect a directory, or remove the protection",
    description: "Directory Privacy of a directory of the workspace: on with the name shown in the login box, or off. Users and passwords are not managed here (level 2). Removing a protection is always asked",
    input: {
      dir: z.string().min(1).max(1000).describe("Directory, relative to your workspace"),
      enabled: z.boolean().describe("Protected or not"),
      name: z.string().trim().min(1).max(100).regex(/^[^"<>\\\r\n]+$/, "one line, without quotes or < >").optional().describe("Name shown in the login box (default: kept, else \"Accès restreint\")"),
    },
    requires: "security_privacy_get",
    async preview(ctx, { dir, enabled, name }) {
      const abs = resolvePath(ctx, dir);
      if (!(await folderExists(ctx, abs))) throw refuse(`${abs} is not a directory.`);
      const before = await privacyOf(ctx, abs);
      const newName = name ?? (before.name || "Accès restreint");
      if (before.protected === enabled && (!enabled || newName === before.name)) throw refuse(`${abs} is already ${enabled ? `protected (« ${before.name} »)` : "not protected"}.`);
      // Removing a protection only exposes files if the directory is inside a website.
      let site: string | undefined;
      if (!enabled) {
        try {
          const doms = await collectDomains(ctx);
          site = doms.find((d) => d.document_root && (abs === d.document_root || abs.startsWith(`${d.document_root.replace(/\/$/, "")}/`)))?.domain;
        } catch { site = "?"; }
      }
      let users = 0;
      if (enabled) { try { users = asList((await ctx.client.uapi("DirectoryPrivacy", "list_users", { dir: abs })).data).length; } catch { /* unknown */ } }
      return {
        summary: enabled ? `Protéger ${abs} par mot de passe (« ${newName} »)` : `Retirer la protection par mot de passe de ${abs}`,
        details: [`Avant : ${before.protected ? `protégé (« ${before.name} »)` : "non protégé"}`, `Après : ${enabled ? `protégé (« ${newName} »)` : "non protégé"}`,
          ...(enabled && !users ? ["Aucun utilisateur autorisé : personne ne pourra entrer tant qu'un utilisateur n'est pas ajouté dans cPanel"] : [])],
        undo: before.protected ? `security_privacy_set avec dir = "${abs}", enabled = true et name = "${before.name}"` : `security_privacy_set avec dir = "${abs}" et enabled = false`,
        target: { paths: [abs] },
        ...(!enabled ? { alwaysAsk: site && site !== "?" ? `les visiteurs de ${site} pourront ouvrir ${abs} sans mot de passe` : site === "?" ? `${abs} n'est plus protégé par mot de passe (impossible de vérifier s'il est dans un site)` : `${abs} n'est plus protégé par mot de passe (il n'est dans aucun site pour l'instant : effet seulement s'il le devient)` } : {}),
      };
    },
    async run(ctx, { dir, enabled, name }) {
      const abs = resolvePath(ctx, dir);
      const before = await privacyOf(ctx, abs);
      await ctx.client.uapi("DirectoryPrivacy", "configure_directory_protection", { dir: abs, enabled: enabled ? 1 : 0, authname: enabled ? name ?? (before.name || "Accès restreint") : before.name || "protected" });
      return { dir: abs, now: await privacyOf(ctx, abs) };
    },
  },
  {
    name: "logs_settings_set",
    simple: true,
    title: "Change the log archiving settings",
    description: "Monthly archive of the access logs in the account, deletion of the previous month's archive, and how long logs are kept. Deleting archives and keeping logs for less time are always asked",
    input: {
      archive_logs: z.boolean().optional().describe("Archive the access logs in the account each month"),
      prune_archive: z.boolean().optional().describe("Delete the previous month's archive at each month's end"),
      retention_days: z.number().int().min(-1).max(3650).optional().describe("Days logs are kept (0 = forever, -1 = host default)"),
    },
    requires: "logs_settings_get",
    async preview(ctx, a) {
      const b = await logsNow(ctx);
      const ch: string[] = [];
      if (a.archive_logs !== undefined && a.archive_logs !== b.archive) ch.push(`archivage ${a.archive_logs ? "activé" : "désactivé"} (avant : ${b.archive ? "activé" : "désactivé"})`);
      if (a.prune_archive !== undefined && a.prune_archive !== b.prune) ch.push(`suppression de l'archive du mois précédent ${a.prune_archive ? "activée" : "désactivée"} (avant : ${b.prune ? "activée" : "désactivée"})`);
      if (a.retention_days !== undefined && a.retention_days !== b.retention) ch.push(`conservation : ${a.retention_days === 0 ? "sans limite" : a.retention_days === -1 ? "réglage de l'hébergeur" : `${a.retention_days} jours`} (avant : ${b.retention === 0 ? "sans limite" : `${b.retention} jours`})`);
      if (!ch.length) throw refuse("Nothing to change: give at least one setting that differs from the current one.");
      const shorter = a.retention_days !== undefined && a.retention_days > 0 && (b.retention === 0 || a.retention_days < b.retention);
      const undo = [a.archive_logs !== undefined ? `archive_logs = ${b.archive}` : "", a.prune_archive !== undefined ? `prune_archive = ${b.prune}` : "", a.retention_days !== undefined ? `retention_days = ${b.retention}` : ""].filter(Boolean);
      return {
        summary: `Journaux : ${ch.map((x) => x.replace(/ \(avant.*\)$/, "")).join(" ; ")}`,
        details: ch,
        undo: `logs_settings_set avec ${undo.join(", ")}`,
        target: { text: "réglages des journaux" },
        ...(a.prune_archive === true && !b.prune ? { alwaysAsk: "les archives des journaux du mois précédent seront supprimées chaque mois" }
          : shorter ? { alwaysAsk: "les journaux plus anciens que la nouvelle durée seront supprimés" } : {}),
      };
    },
    async run(ctx, a) {
      const p: Record<string, number> = {};
      if (a.archive_logs !== undefined) p.archive_logs = a.archive_logs ? 1 : 0;
      if (a.prune_archive !== undefined) p.prune_archive = a.prune_archive ? 1 : 0;
      if (a.retention_days !== undefined) p.retention_days = a.retention_days;
      await ctx.client.uapi("LogManager", "set_settings", p);
      return { now: await logsNow(ctx) };
    },
  },
  {
    name: "ftp_sessions_kill",
    simple: true,
    title: "Close FTP sessions",
    description: "Closes the open FTP sessions of one FTP account, or all of them (login = all). Nothing is deleted; the client can connect again",
    input: { login: z.string().trim().min(1).max(200).regex(/^[A-Za-z0-9._@+-]+$/, "an FTP login, or all").describe("FTP login as ftp_sessions_list shows it, or all") },
    requires: "ftp_sessions_list",
    async preview(ctx, { login }) {
      const s = asList((await ctx.client.uapi("Ftp", "list_sessions")).data);
      const mine = login === "all" ? s : s.filter((x: any) => String(x.user ?? x.login) === login);
      if (!mine.length) throw refuse(login === "all" ? "No FTP session is open." : `No open FTP session for ${login}${s.length ? ` (open: ${[...new Set(s.map((x: any) => x.user ?? x.login))].join(", ")})` : ""}.`);
      return {
        summary: login === "all" ? `Fermer les ${mine.length} sessions FTP ouvertes` : `Fermer les sessions FTP de ${login} (${mine.length})`,
        details: mine.map((x: any) => `${x.user ?? x.login} depuis ${x.host ?? "?"} : ${x.status ?? ""}`),
        undo: "rien à annuler : le client FTP peut se reconnecter (un transfert en cours est interrompu)",
        target: { text: `sessions FTP ${login}` },
      };
    },
    async run(ctx, { login }) {
      await ctx.client.uapi("Ftp", "kill_session", { login });
      return { login, still_open: asList((await ctx.client.uapi("Ftp", "list_sessions")).data).length };
    },
  },
  {
    name: "ssh_keys_deauthorize",
    simple: false,
    title: "Deauthorize an SSH key",
    description: "Stops a public SSH key from opening sessions on the account (the key file is kept). Always approved by the user; authorising a key again is done in cPanel",
    input: { name: z.string().trim().min(1).max(100).regex(/^[A-Za-z0-9._@-]+$/, "a key name as ssh_keys_list shows it").describe("Key name as ssh_keys_list shows it") },
    requires: "ssh_keys_list",
    async preview(ctx, { name }) {
      const keys = asList(await ctx.client.api2("SSH", "listkeys", { pub: 1 })).filter((k: any) => !/private/i.test(String(k.type ?? "")));
      const k = keys.find((x: any) => String(x.name) === name);
      if (!k) throw refuse(`No public SSH key named ${name}${keys.length ? ` (keys: ${keys.map((x: any) => x.name).join(", ")})` : ""}.`);
      const authorized = /^authorized$/i.test(String(k.authstatus ?? k.authorized ?? "")) || k.authorized === 1;
      if (!authorized) throw refuse(`${name} is not authorised: nothing to do.`);
      return {
        summary: `Retirer l'autorisation de la clé SSH ${name}`,
        details: ["La clé ne pourra plus ouvrir de session SSH sur le compte ; son fichier est gardé", "Les sessions déjà ouvertes ne sont pas coupées"],
        undo: `réautoriser la clé dans cPanel : Accès SSH › Gérer les clés SSH › ${name} › Autoriser`,
        target: { text: `clé SSH ${name}` },
        alwaysAsk: "touche à l'accès SSH du compte",
      };
    },
    async run(ctx, { name }) {
      await ctx.client.api2("SSH", "authkey", { key: name, action: "deauthorize" });
      const k = asList(await ctx.client.api2("SSH", "listkeys", { pub: 1 })).find((x: any) => String(x.name) === name);
      return { key: name, authorized: k ? /^authorized$/i.test(String(k.authstatus ?? "")) || k.authorized === 1 : null };
    },
  },
);

function hotlinkTarget(before: { enabled?: boolean; sites: string[]; extensions: string; redirect: string; allowDirect: boolean }, a: any, domains: string[]) {
  const own = domains.flatMap((d) => [`http://${d}`, `http://www.${d}`, `https://${d}`, `https://www.${d}`]);
  const given = (a.allowed_sites ?? before.sites) as string[];
  const sites = [...new Set([...own, ...given.map((s) => s.replace(/\/+$/, ""))])];
  return { sites, extensions: (a.extensions ?? (before.extensions || "jpg,jpeg,gif,png,bmp,webp")).replace(/\s+/g, ""), redirect: a.redirect_url ?? before.redirect, allowDirect: a.allow_direct ?? (before.sites.length || before.enabled ? before.allowDirect : true) };
}

// ---------------------------------------------------------------- level 1, group 6: Git and Node.js

async function reposOf(ctx: Context): Promise<any[]> { return asList((await ctx.client.uapi("VersionControl", "retrieve")).data); }
async function repoOf(ctx: Context, which: string): Promise<any> {
  const repos = await reposOf(ctx);
  const abs = which.startsWith("/") ? which.replace(/\/+$/, "") : undefined;
  const r = repos.find((x: any) => x.name === which || String(x.repository_root ?? "").replace(/\/+$/, "") === (abs ?? `${homeDir(ctx)}/${which.replace(/^\/+|\/+$/g, "")}`));
  if (!r) throw refuse(`No Git repository "${which}" in cPanel${repos.length ? ` (repositories: ${repos.map((x: any) => x.name).join(", ")})` : " (cPanel's Git Version Control has none)"}.`);
  return r;
}
/** The website whose document root holds this folder (or is inside it), if any. */
async function siteOf(ctx: Context, abs: string): Promise<string | undefined> {
  try {
    for (const d of await collectDomains(ctx)) {
      const root = String(d.document_root ?? "").replace(/\/+$/, "");
      if (root && (abs === root || abs.startsWith(`${root}/`) || root.startsWith(`${abs}/`))) return d.domain;
    }
  } catch { /* unknown */ }
  return undefined;
}
const REPO = z.string().trim().min(1).max(500).describe("Repository name, or its folder (as git_repositories_list shows it)");
const sha = (x: any) => String(x?.identifier ?? "").slice(0, 10);

async function passengerApps(ctx: Context): Promise<{ name: string; path: string; domain?: string; enabled: boolean }[]> {
  const d = (await ctx.client.uapi("PassengerApps", "list_applications")).data ?? {};
  return Object.entries(Array.isArray(d) ? Object.fromEntries(d.map((a: any) => [a.name, a])) : d).map(([name, a]: [string, any]) => ({ name, path: String(a.path ?? "").replace(/\/+$/, ""), domain: a.domain, enabled: a.enabled === 1 || a.enabled === true || a.enabled === "1" }));
}
/** An application folder: a Passenger app by name, or a folder of the workspace with a package.json / passenger_wsgi.py / app.js (CloudLinux apps). */
async function appFolder(ctx: Context, app: string): Promise<{ path: string; name?: string }> {
  let apps: Awaited<ReturnType<typeof passengerApps>> = [];
  try { apps = await passengerApps(ctx); } catch { /* none */ }
  const byName = apps.find((a) => a.name === app);
  if (byName) return { path: byName.path, name: byName.name };
  const abs = resolvePath(ctx, app).replace(/\/+$/, "");
  if (!(await folderExists(ctx, abs))) throw refuse(`No application named "${app}"${apps.length ? ` (applications: ${apps.map((a) => a.name).join(", ")})` : ""} and no folder ${abs}.`);
  for (const f of ["package.json", "passenger_wsgi.py", "app.js", "server.js", "config.ru"]) if (await infoOf(ctx, `${abs}/${f}`)) return { path: abs, name: apps.find((a) => a.path === abs)?.name };
  throw refuse(`${abs} does not look like an application folder (no package.json, passenger_wsgi.py, app.js, server.js or config.ru).`);
}

WRITE_TOOLS.push(
  {
    name: "git_repositories_modify",
    simple: true,
    title: "Rename a Git repository or switch its branch",
    description: "Display name or branch of a repository of cPanel's Git Version Control. Switching the branch checks it out and pulls it from the remote, so the files of the folder change: always asked when the folder is (or holds) a website",
    input: { repository: REPO, name: z.string().trim().min(1).max(100).regex(/^[^<>"\\\r\n]+$/).optional().describe("New display name"), branch: z.string().trim().min(1).max(200).regex(/^[A-Za-z0-9._\/-]+$/).optional().describe("Branch to switch to (one of available_branches)") },
    requires: "git_repositories_list",
    async preview(ctx, { repository, name, branch }) {
      const r = await repoOf(ctx, repository);
      const root = String(r.repository_root);
      if (!name && !branch) throw refuse("Give name and/or branch.");
      if ((!name || name === r.name) && (!branch || branch === r.branch)) throw refuse("Nothing to change.");
      const branches = asList(r.available_branches).map(String);
      if (branch && branch !== r.branch && branches.length && !branches.includes(branch)) throw refuse(`No branch ${branch} (branches: ${branches.join(", ")}).`);
      const site = branch && branch !== r.branch ? await siteOf(ctx, root) : undefined;
      return {
        summary: `Dépôt ${r.name} : ${[name && name !== r.name ? `nom « ${name} »` : "", branch && branch !== r.branch ? `branche ${branch}` : ""].filter(Boolean).join(", ")}`,
        details: [`Dossier : ${root}`, `Avant : nom « ${r.name} », branche ${r.branch}${sha(r.last_update) ? ` (commit ${sha(r.last_update)})` : ""}`, ...(branch && branch !== r.branch ? ["Les fichiers du dossier passent à la branche demandée, mise à jour depuis le dépôt distant"] : [])],
        undo: `git_repositories_modify avec repository = "${root}"${name && name !== r.name ? `, name = "${r.name}"` : ""}${branch && branch !== r.branch ? `, branch = "${r.branch}"` : ""}`,
        target: { paths: [root] },
        ...(site ? { alwaysAsk: `le site ${site} passe à la branche ${branch}` } : {}),
      };
    },
    async run(ctx, { repository, name, branch }) {
      const r = await repoOf(ctx, repository);
      const p: Record<string, string> = { repository_root: String(r.repository_root) };
      if (name && name !== r.name) p.name = name;
      if (branch && branch !== r.branch) p.branch = branch;
      const d = (await ctx.client.uapi("VersionControl", "update", p)).data ?? {};
      return { repository: d.repository_root ?? r.repository_root, name: d.name, branch: d.branch, commit: sha(d.last_update) || undefined };
    },
  },
  {
    name: "git_repositories_pull",
    simple: true,
    title: "Update a Git repository from its remote",
    description: "Pulls the current branch of a cloned repository from its remote (VersionControl::update with the same branch). Always asked when the folder is (or holds) a website, since code from outside the account changes what the site runs",
    input: { repository: REPO },
    requires: "git_repositories_list",
    async preview(ctx, { repository }) {
      const r = await repoOf(ctx, repository);
      const root = String(r.repository_root);
      if (!r.source_repository?.url) throw refuse(`${r.name} was not cloned from a remote: nothing to pull.`);
      const site = await siteOf(ctx, root);
      return {
        summary: `Mettre à jour le dépôt ${r.name} (branche ${r.branch}) depuis ${r.source_repository.url}`,
        details: [`Dossier : ${root}`, `Commit actuel : ${sha(r.last_update) || "?"}${r.last_update?.message ? ` « ${String(r.last_update.message).slice(0, 80)} »` : ""}`],
        undo: `revenir au commit ${sha(r.last_update) || "précédent"} se fait en ligne de commande (git reset) : cet outil ne le propose pas`,
        target: { paths: [root] },
        ...(site ? { alwaysAsk: `le code du site ${site} est remplacé par celui du dépôt distant` } : {}),
      };
    },
    async run(ctx, { repository }) {
      const r = await repoOf(ctx, repository);
      const d = (await ctx.client.uapi("VersionControl", "update", { repository_root: String(r.repository_root), branch: String(r.branch) })).data ?? {};
      return { repository: r.repository_root, branch: d.branch ?? r.branch, before: sha(r.last_update) || undefined, now: sha(d.last_update) || undefined, message: d.last_update?.message, changed: sha(r.last_update) !== sha(d.last_update) };
    },
  },
  {
    name: "git_deployments_run",
    simple: false,
    title: "Deploy a Git repository",
    description: "Runs the deployment of a repository: the commands of its .cpanel.yml (shown before). Always approved by the user, since those commands run on the account",
    input: { repository: REPO },
    requires: "git_deployments_list",
    async preview(ctx, { repository }) {
      const r = await repoOf(ctx, repository);
      const root = String(r.repository_root);
      if (!Number(r.deployable)) throw refuse(`${r.name} cannot be deployed: it needs a .cpanel.yml committed at its top, a branch and no uncommitted change.`);
      let yml = "";
      try { yml = String((await ctx.client.uapi("Fileman", "get_file_content", { dir: root, file: ".cpanel.yml" })).data?.content ?? ""); } catch { /* shown as unknown */ }
      const lines = yml.split("\n").map((l) => l.trimEnd()).filter((l) => l.trim());
      return {
        summary: `Déployer le dépôt ${r.name} (branche ${r.branch}, commit ${sha(r.last_update) || "?"})`,
        details: [`Dossier : ${root}`, lines.length ? `.cpanel.yml (${lines.length} lignes) :` : ".cpanel.yml illisible", ...scrub(lines.slice(0, 30).join("\n")).split("\n").map((l) => `  ${l}`), ...(lines.length > 30 ? [`  … ${lines.length - 30} lignes de plus`] : [])],
        undo: "un déploiement ne s'annule pas : redéployer une version précédente après être revenu à son commit",
        target: { paths: [root] },
        alwaysAsk: "exécute les commandes du fichier .cpanel.yml sur le compte",
      };
    },
    async run(ctx, { repository }) {
      const r = await repoOf(ctx, repository);
      const d = (await ctx.client.uapi("VersionControlDeployment", "create", { repository_root: String(r.repository_root) })).data ?? {};
      return { repository: r.repository_root, deploy_id: d.deploy_id, log: d.log_path, note: "The deployment runs in the background: follow it with git_deployments_list." };
    },
  },
  {
    name: "nodejs_apps_enable",
    simple: true,
    title: "Turn a Node.js / Python application on or off",
    description: "Turns on or off an application of cPanel's Application Manager (Passenger). Turning one off makes it stop answering: always asked",
    input: { name: z.string().trim().min(1).max(100).describe("Application name, as nodejs_apps_list shows it"), enabled: z.boolean().describe("On or off") },
    requires: "nodejs_apps_list",
    async preview(ctx, { name, enabled }) {
      const apps = await passengerApps(ctx);
      const a = apps.find((x) => x.name === name);
      if (!a) throw refuse(`No application named "${name}" in the Application Manager${apps.length ? ` (applications: ${apps.map((x) => x.name).join(", ")})` : " (it has none; applications made with \"Setup Node.js App\" are not managed by this API)"}.`);
      if (a.enabled === enabled) throw refuse(`${name} is already ${enabled ? "on" : "off"}.`);
      return {
        summary: `Application ${name} : ${enabled ? "activée" : "désactivée"}`,
        details: [`Dossier : ${a.path}`, `Adresse : ${a.domain ?? "?"}`],
        undo: `nodejs_apps_enable avec name = "${name}" et enabled = ${!enabled}`,
        target: { paths: [a.path], ...(a.domain ? { domains: [a.domain] } : {}) },
        ...(!enabled ? { alwaysAsk: `l'application ${name} ne répondra plus${a.domain ? ` sur ${a.domain}` : ""}` } : {}),
      };
    },
    async run(ctx, { name, enabled }) {
      await ctx.client.uapi("PassengerApps", enabled ? "enable_application" : "disable_application", { name });
      return { name, enabled: (await passengerApps(ctx)).find((x) => x.name === name)?.enabled };
    },
  },
  {
    name: "nodejs_apps_restart",
    simple: true,
    title: "Restart a Node.js / Python application",
    description: "Restarts an application at its next request by writing its tmp/restart.txt (Passenger; also works for applications made with CloudLinux \"Setup Node.js App\"). Give an application name or its folder",
    input: { app: z.string().trim().min(1).max(1000).describe("Application name (nodejs_apps_list), or its folder relative to your workspace") },
    requires: "nodejs_apps_list",
    async preview(ctx, { app }) {
      const a = await appFolder(ctx, app);
      return {
        summary: `Redémarrer l'application ${a.name ?? a.path}`,
        details: [`Dossier : ${a.path}`, "Écrit tmp/restart.txt : l'application redémarre à sa prochaine requête (quelques secondes sans réponse possibles)"],
        undo: "rien à annuler",
        target: { paths: [`${a.path}/tmp/restart.txt`] },
      };
    },
    async run(ctx, { app }) {
      const a = await appFolder(ctx, app);
      if (!(await folderExists(ctx, `${a.path}/tmp`))) await ctx.client.api2("Fileman", "mkdir", { path: a.path, name: "tmp", permissions: "0755" });
      await ctx.client.uapi("Fileman", "save_file_content", { dir: `${a.path}/tmp`, file: "restart.txt", content: new Date().toISOString(), from_charset: "UTF-8", to_charset: "UTF-8", fallback: 0 });
      return { app: a.name ?? a.path, restart_file: `${a.path}/tmp/restart.txt`, note: "Restarts at its next request." };
    },
  },
  {
    name: "nodejs_apps_deps_install",
    simple: false,
    title: "Install the dependencies of an application",
    description: "Installs the packages of an Application Manager application (npm from package.json, pip from requirements.txt, gem from Gemfile). Always approved by the user: installing packages runs their install scripts",
    input: { name: z.string().trim().min(1).max(100).describe("Application name, as nodejs_apps_list shows it"), type: z.enum(["npm", "pip", "gem"]).default("npm") },
    requires: "nodejs_apps_list",
    async preview(ctx, { name, type }) {
      const apps = await passengerApps(ctx);
      const a = apps.find((x) => x.name === name);
      if (!a) throw refuse(`No application named "${name}" in the Application Manager${apps.length ? ` (applications: ${apps.map((x) => x.name).join(", ")})` : " (it has none)"}.`);
      const file = { npm: "package.json", pip: "requirements.txt", gem: "Gemfile" }[type as "npm" | "pip" | "gem"];
      if (!(await infoOf(ctx, `${a.path}/${file}`))) throw refuse(`${a.path} has no ${file}.`);
      return {
        summary: `Installer les dépendances ${type} de ${name}`,
        details: [`Dossier : ${a.path}`, `D'après ${file} ; peut prendre plusieurs minutes`],
        undo: "rien à annuler simplement (les paquets installés restent)",
        target: { paths: [a.path] },
        alwaysAsk: "installe des paquets venus de l'extérieur, dont les scripts d'installation s'exécutent sur le compte",
      };
    },
    async run(ctx, { name, type }) {
      const a = (await passengerApps(ctx)).find((x) => x.name === name)!;
      const d = (await ctx.client.uapi("PassengerApps", "ensure_deps", { app_path: `${a.path}/`, type })).data ?? {};
      return { name, task_id: d.task_id, note: "The install runs in the background and can take minutes." };
    },
  },
);
