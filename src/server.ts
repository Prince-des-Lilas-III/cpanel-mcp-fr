// Builds the MCP server: runs detection, then registers the available tools.
import { McpServer, RegisteredTool } from "@modelcontextprotocol/sdk/server/mcp.js";
import { ChangeHistory, historyPath, registerWriteTools, WRITE_TOOLS, writeEnabled } from "./writes.js";
import { registerTerminalTools, TERMINAL_TOOLS } from "./terminal.js";
import { registerPermissions } from "./permissions.js";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { CpanelError } from "./cpanel.js";
import { detect } from "./detection.js";
import { Context, ToolDef, TOOLS } from "./tools.js";
import { branchOf, expandToolsets, toolsetAllows } from "./toolsets.js";
import { homeDir, workspaceOf } from "./workspace.js";
import { branchOff } from "./rights.js";

export const VERSION = "0.34.0";
const MAX_OUTPUT = 60_000;

// ---------------------------------------------------------------- pagination of long results
// A result longer than MAX_OUTPUT is cut into pages. The other pages are kept in memory for
// pagination.ttl_minutes (default 10), under an unguessable cursor bound to the client that asked (remote mode),
// and read with output_page_get. Nothing is written to disk.
const DEFAULT_TTL_MIN = 10;
const PAGE_MAX_RESULTS = 20;
const PAGE_MAX_TOTAL = 8 * 1024 * 1024;
const pages = new Map<string, { owner: string; chunks: string[]; tool: string; expires: number }>();

function sweepPages() {
  const now = Date.now();
  for (const [k, v] of pages) if (v.expires < now) pages.delete(k);
  let total = [...pages.values()].reduce((n, v) => n + v.chunks.join("").length, 0);
  for (const [k, v] of pages) {
    if (pages.size <= PAGE_MAX_RESULTS && total <= PAGE_MAX_TOTAL) break;
    total -= v.chunks.join("").length;
    pages.delete(k);
  }
}

const ownerOf = (extra: any) => String(extra?.authInfo?.clientId ?? "local");

function pageFooter(id: string, page: number, total: number) {
  return page < total
    ? `\n… [page ${page}/${total} — continue with output_page_get, cursor "${id}:${page + 1}"]`
    : `\n[page ${page}/${total} — end]`;
}

function render(data: unknown, tool: string, extra?: any, opts: { enabled: boolean; ttlMinutes: number } = { enabled: true, ttlMinutes: DEFAULT_TTL_MIN }): string {
  const text = typeof data === "string" ? data : JSON.stringify(data, null, 2);
  if (text.length <= MAX_OUTPUT) return text;
  if (!opts.enabled) {
    return text.slice(0, MAX_OUTPUT) + `\n… [truncated: ${text.length - MAX_OUTPUT} more characters; pagination is off — narrow the request (filters, start_line/lines, search)]`;
  }
  const chunks: string[] = [];
  for (let i = 0; i < text.length; i += MAX_OUTPUT) chunks.push(text.slice(i, i + MAX_OUTPUT));
  const id = randomBytes(12).toString("base64url");
  pages.set(id, { owner: ownerOf(extra), chunks, tool, expires: Date.now() + opts.ttlMinutes * 60_000 });
  sweepPages();
  return chunks[0] + pageFooter(id, 1, chunks.length);
}

export type Detected = Awaited<ReturnType<typeof detect>>;

/** `pre`: detection already done (remote mode builds one server per request). */
export async function buildServer(ctx: Context, pre?: Detected) {
  const pg = ctx.settings?.pagination ?? { enabled: true, ttlMinutes: DEFAULT_TTL_MIN };
  const { detection, tools: detected } = pre ?? (await detect(ctx));
  // This connection's own profile and turned-off tools (chosen among the tools the connector offers).
  const own = ctx.connection?.own;
  const ownSets = own?.toolsets?.length ? expandToolsets(own.toolsets, new Set(TOOLS.map((t) => branchOf(t.name)))).branches : undefined;
  const offLists = [ctx.settings?.branchesOff, own?.branchesOff];
  const isOff = (name: string) => !!branchOff(name, ...offLists);
  ctx.branchesOff = offLists.flatMap((l) => l ?? []);
  const tools = detected.filter((t) => toolsetAllows(t.name, ownSets) && !ctx.cfg.disabledTools.has(t.name) && !isOff(t.name));
  ctx.detection = {
    available: ["capabilities_get", "workspace_info_get", ...(pg.enabled ? ["output_page_get"] : []), ...tools.map((t) => t.name)],
    unavailable: ((detection as any).tools ?? []).filter((t: any) => t.status !== "available").map((t: any) => ({ tool: t.name, reason: t.reason ?? t.status })),
  };
  const server = new McpServer({ name: "cpanel-mcp-fr", version: VERSION });

  server.registerTool(
    "capabilities_get",
    {
      title: "Available tools on this cPanel account",
      description:
        "Shows which tools were detected as available on this cPanel account at startup, which were not and why, " +
        "the cPanel features enabled for the account, and connection problems if any. This server is read-only.",
      inputSchema: {},
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async (_args: any, extra: any) => ({
      content: [{
        type: "text",
        text: render({
          server: `cpanel-mcp-fr ${VERSION} (${[writeEnabled(ctx) ? "read + write tools, each action approved by the user" : "read-only tools", ctx.terminal ? "terminal with user approval" : ""].filter(Boolean).join(" + ")})`,
          host: ctx.cfg.host,
          settings_file: ctx.settings ? { path: ctx.settings.path, found: ctx.settings.found, mailboxes: ctx.mail?.addresses ?? [], warnings: ctx.settings.warnings } : undefined,
          ...detection,
        }, "capabilities_get", extra, pg),
      }],
    })
  );

  server.registerTool(
    "workspace_info_get",
    {
      title: "Your workspace: working folder, rights and rules",
      description:
        "Your workspace on this connector: the working folder (absolute path; relative paths start there; file tools never leave it), your rights (profile, tools turned off, write tools, terminal) and the rules that apply (approvals, blocked files). Call it before working on files",
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    async () => {
      const ws = workspaceOf(ctx);
      const home = homeDir(ctx);
      const whole = ws === home;
      const rules = [
        whole ? "File tools reach the whole home folder, except blocked paths." : "File tools only reach the working folder; relative paths start there.",
        !writeEnabled(ctx)
          ? "No change to the account: write tools are not offered to you."
          : ctx.settings?.write?.approval === "connector_only"
            ? "Simple changes (level 1: files, cron address…) run at once without asking the user, unless they touch the connector or open access (permissions for others, file listing for visitors); every other change is approved by the user. Everything goes to the change history: act only on what the user asked."
            : "Every change to the account is approved by the user (page of the connector or confirmation window) and written to the change history.",
        ...(ctx.terminal
          ? [
              "Terminal: commands run in the working folder; a command without risk is asked the first time for you, another is asked or free during a duration the user chooses.",
              ...(whole ? [] : ["Terminal: a command that may leave the working folder (.., ~, absolute path, cd, variables) is asked every time."]),
              "Terminal: a command touching the connector is asked every time.",
            ]
          : []),
        "Sensitive files (keys, passwords, .env, the connector's folders) are never readable; secrets are masked in answers.",
        ...(ctx.workspaceError ? [`The working folder setting is wrong (${ctx.workspaceError}): nothing is reachable until the user fixes it.`] : []),
      ];
      return {
        content: [{
          type: "text" as const,
          text: JSON.stringify({
            connection: ctx.connection ? { name: ctx.connection.name, own_settings: !!ctx.connection.own } : undefined,
            workspace: {
              folder: {
                absolute_path: ws,
                relative_to_home: whole ? "." : ws.startsWith(home + "/") ? ws.slice(home.length + 1) : ws,
                whole_home: whole,
                ...(ctx.workspaceError ? { problem: ctx.workspaceError } : {}),
              },
              rights: {
                profile: own?.toolsets ?? ctx.cfg.toolsets ?? ctx.settings?.toolsets ?? "everything the connector offers",
                branches_turned_off: ctx.branchesOff ?? [],
                tools_turned_off: [...ctx.cfg.disabledTools],
                write_tools: writeEnabled(ctx),
                simple_changes_without_asking: writeEnabled(ctx) && ctx.settings?.write?.approval === "connector_only",
                terminal: !!ctx.terminal,
              },
              rules,
              settings: { pagination: pg.enabled, ...(ctx.terminal ? { terminal_timeout_seconds: ctx.settings?.terminal.timeoutSeconds } : {}) },
            },
            home_folder: home,
          }, null, 2),
        }],
      };
    }
  );

  if (pg.enabled) server.registerTool(
    "output_page_get",
    {
      title: "Next page of a long result",
      description:
        "When a result is too long, it is cut into pages and ends with a cursor. Call this tool with that cursor to get the next page. " +
        `Pages are kept ${pg.ttlMinutes} minute(s), in memory only, for the client that asked.`,
      inputSchema: { cursor: z.string().describe("Cursor shown at the end of the previous page, e.g. 'Ab3x…:2'") },
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ cursor }: { cursor: string }, extra: any) => {
      sweepPages();
      const [id, n] = cursor.split(":");
      const p = pages.get(id);
      const page = Number(n);
      if (!p || p.owner !== ownerOf(extra)) {
        return { isError: true, content: [{ type: "text" as const, text: `Unknown or expired cursor (pages are kept ${pg.ttlMinutes} minute(s)). Call the tool again.` }] };
      }
      if (!Number.isInteger(page) || page < 1 || page > p.chunks.length) {
        return { isError: true, content: [{ type: "text" as const, text: `This result has ${p.chunks.length} page(s).` }] };
      }
      return { content: [{ type: "text" as const, text: `[${p.tool}, page ${page}/${p.chunks.length}]\n` + p.chunks[page - 1] + pageFooter(id, page, p.chunks.length) }] };
    }
  );

  const registered = new Map<string, RegisteredTool>();
  const add = (t: ToolDef): RegisteredTool => {
    const handle = server.registerTool(
      t.name,
      {
        title: t.title,
        description: t.description,
        inputSchema: t.input,
        annotations: { readOnlyHint: true },
      },
      async (args: any, extra: any) => {
        try {
          return { content: [{ type: "text" as const, text: render(await t.run(ctx, args ?? {}), t.name, extra, pg) }] };
        } catch (e) {
          const msg = e instanceof CpanelError ? e.message : `Unexpected error: ${(e as Error).message}`;
          return { isError: true, content: [{ type: "text" as const, text: msg }] };
        }
      }
    );
    registered.set(t.name, handle);
    return handle;
  };
  for (const t of tools) add(t);
  if (writeEnabled(ctx)) {
    const available = new Set(ctx.detection.available);
    const offered = WRITE_TOOLS.filter((w) => available.has(w.requires) && !ctx.cfg.disabledTools.has(w.name) && !isOff(w.name));
    const names = registerWriteTools(server, ctx, offered, new ChangeHistory(historyPath(ctx)));
    for (const n of names) if (!ctx.detection.available.includes(n)) ctx.detection.available.push(n);
  }
  if (ctx.terminal) {
    registerTerminalTools(server, ctx, ctx.terminal, ctx.clientName ?? ((id) => id));
    for (const n of TERMINAL_TOOLS) if (!isOff(n) && !ctx.detection.available.includes(n)) ctx.detection.available.push(n);
  }
  // Only useful when a profile hides tools. They need a confirmation window, hence a session:
  // not in remote (stateless) mode yet.
  if (!ctx.remoteMode && (ctx.cfg.toolsets ?? ctx.settings?.toolsets)) {
    registerPermissions(server, ctx, { add, registered });
    ctx.detection.available.push(...(ctx.settings?.permissionRequests !== false ? ["permissions_request"] : []), "permissions_list", "permissions_revoke");
  }
  return { server, detection, tools };
}
