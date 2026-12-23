// Builds the MCP server: runs detection, then registers the available tools.
import { McpServer, RegisteredTool } from "@modelcontextprotocol/sdk/server/mcp.js";
import { ChangeHistory, historyPath, registerWriteTools, WRITE_TOOLS, writeEnabled } from "./writes.js";
import { registerTerminalTools, TERMINAL_TOOLS } from "./terminal.js";
import { registerPermissions } from "./permissions.js";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { CpanelError } from "./cpanel.js";
import { detect } from "./detection.js";
import { Context, ToolDef } from "./tools.js";

export const VERSION = "0.27.2";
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
  const { detection, tools } = pre ?? (await detect(ctx));
  ctx.detection = {
    available: ["capabilities_get", ...(pg.enabled ? ["output_page_get"] : []), ...tools.map((t) => t.name)],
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
    const offered = WRITE_TOOLS.filter((w) => available.has(w.requires) && !ctx.cfg.disabledTools.has(w.name));
    const names = registerWriteTools(server, ctx, offered, new ChangeHistory(historyPath(ctx)));
    for (const n of names) if (!ctx.detection.available.includes(n)) ctx.detection.available.push(n);
  }
  if (ctx.terminal) {
    registerTerminalTools(server, ctx, ctx.terminal, ctx.clientName ?? ((id) => id));
    if (!ctx.detection.available.includes("terminal_command_run")) ctx.detection.available.push(...TERMINAL_TOOLS);
  }
  // Only useful when a profile hides tools. They need a confirmation window, hence a session:
  // not in remote (stateless) mode yet.
  if (!ctx.remoteMode && (ctx.cfg.toolsets ?? ctx.settings?.toolsets)) {
    registerPermissions(server, ctx, { add, registered });
    ctx.detection.available.push(...(ctx.settings?.permissionRequests !== false ? ["permissions_request"] : []), "permissions_list", "permissions_revoke");
  }
  return { server, detection, tools };
}
