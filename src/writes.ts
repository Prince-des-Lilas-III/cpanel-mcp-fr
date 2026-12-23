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
import { asList, type Context } from "./tools.js";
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
}

export interface WriteToolDef {
  name: string;
  title: string;
  description: string;
  input: Record<string, z.ZodTypeAny>;
  /** Read tool that must be available on the account for this one to be offered */
  requires: string;
  preview: (ctx: Context, args: any) => Promise<WritePreview>;
  run: (ctx: Context, args: any) => Promise<unknown>;
}

export function writeEnabled(ctx: Context): boolean {
  return ctx.cfg.mode === "write" || ctx.settings?.write?.enabled === true;
}

const SECRET_KEY = /pass|secret|token|key|auth/i;
export function maskArgs(args: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(args ?? {})) out[k] = SECRET_KEY.test(k) ? "[masked]" : v;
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
  const who = (id: string) => (id === "local" ? "local" : ctx.clientName?.(id) ?? id);
  for (const t of tools) {
    names.push(t.name);
    server.registerTool(
      t.name,
      {
        title: t.title,
        description: `${t.description}. Changes the account: the user approves each action${ctx.remoteMode ? " on a page of the connector (give them approval_url, then call again with approval_id only)" : " in a confirmation window"}`,
        inputSchema: { ...t.input, ...(ctx.remoteMode ? { approval_id: z.string().max(100).optional().describe("Run the action the user just approved (other arguments are ignored)") } : {}) },
        annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      },
      async (rawArgs: any, extra: any) => {
        const client = callerOf(extra);
        let args: any = { ...(rawArgs ?? {}) };
        delete args.approval_id;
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
            how = "approved on the connector's page";
          } else {
            preview = await t.preview(ctx, args);
            const outside = outsideTargets(ctx, preview.target);
            if (outside.length) {
              history.add({ tool: t.name, summary: preview.summary, args: maskArgs(args), outcome: "refused", why: "outside the workspace", client: who(client) });
              return text(`Refused: outside your workspace (${workspaceOf(ctx)}): ${outside.join(", ")}.`, true);
            }
            const conflicts = preview.target ? await connectorConflicts(ctx, preview.target) : [];
            if (conflicts.length && ctx.settings?.connectorProtection.ask === false) {
              history.add({ tool: t.name, summary: preview.summary, args: maskArgs(args), outcome: "refused", why: "touches the connector (ask = false)", client: who(client) });
              return text(`Refused: this action concerns the connector itself (${conflicts.join("; ")}), and connector_protection.ask = false.`, true);
            }
            if (ctx.remoteMode) {
              const store = ctx.approvals;
              if (!store) return text("Approvals are not available.", true);
              const ap = store.createApproval({
                type: "write", tool: t.name, args, undo: preview.undo,
                clientId: client, clientName: ctx.clientName?.(client) ?? client,
                command: preview.summary, cwd: "", reason: t.title,
                kind: conflicts.length ? "connector" : "write",
                notes: [...(preview.details ?? []), ...conflicts.map((c) => `Connecteur : ${c}`)],
              });
              history.add({ tool: t.name, summary: preview.summary, args: maskArgs(args), outcome: "asked", client: who(client) });
              return text(JSON.stringify({
                status: "approval_required",
                approval_url: store.approvalUrl(ap.id),
                approval_id: ap.id,
                action: preview.summary,
                details: preview.details,
                undo: preview.undo,
                expires_in_minutes: 10,
                next: "Give approval_url to the user: they check the action and approve it with the owner password. When they say it is done, call this tool again with approval_id only. Do not open the link yourself.",
              }, null, 2));
            }
            // local mode: confirmation window of the client
            if (!server.server.getClientCapabilities()?.elicitation) {
              return text("Refused: your client cannot show a confirmation window, so this action cannot be approved.", true);
            }
            const r = await server.server.elicitInput({
              message:
                `${conflicts.length ? "⚠️ Cette action touche le connecteur lui-même :\n• " + conflicts.join("\n• ") + "\n\n" : ""}` +
                `Action demandée par l'IA : ${preview.summary}\n` +
                `${(preview.details ?? []).map((d) => "• " + d).join("\n")}${preview.undo ? `\nPour annuler : ${preview.undo}` : ""}`,
              requestedSchema: { type: "object", properties: { allow: { type: "boolean", title: "Autoriser cette action", default: false } }, required: ["allow"] },
            });
            if (r.action !== "accept" || r.content?.allow !== true) {
              history.add({ tool: t.name, summary: preview.summary, args: maskArgs(args), outcome: "refused", client: who(client) });
              return text("Refused by the user: nothing was changed.", true);
            }
            how = "approved in the confirmation window";
          }
        } catch (e) {
          return text(e instanceof CpanelError ? e.message : `Unexpected error: ${(e as Error).message}`, true);
        }
        try {
          const result = await t.run(ctx, args);
          history.add({ tool: t.name, summary: preview.summary, args: maskArgs(args), outcome: "done", how, undo: preview.undo, client: who(client) });
          return text(JSON.stringify({ done: preview.summary, approval: how, undo: preview.undo, result }, null, 2));
        } catch (e) {
          const msg = e instanceof CpanelError ? e.message : `Unexpected error: ${(e as Error).message}`;
          history.add({ tool: t.name, summary: preview.summary, args: maskArgs(args), outcome: "failed", error: msg, how, client: who(client) });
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
              : ctx.remoteMode ? "approved by the user on a page of the connector" : "approved by the user in a confirmation window",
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
