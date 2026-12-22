// Builds the MCP server: runs detection, then registers the available tools.
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { CpanelError } from "./cpanel.js";
import { detect } from "./detection.js";
import { Context } from "./tools.js";

export const VERSION = "0.17.0";
const MAX_OUTPUT = 60_000;

function render(data: unknown): string {
  const text = typeof data === "string" ? data : JSON.stringify(data, null, 2);
  return text.length > MAX_OUTPUT
    ? text.slice(0, MAX_OUTPUT) + `\n… [truncated: ${text.length - MAX_OUTPUT} more characters]`
    : text;
}

export type Detected = Awaited<ReturnType<typeof detect>>;

/** `pre`: detection already done (remote mode builds one server per request). */
export async function buildServer(ctx: Context, pre?: Detected) {
  const { detection, tools } = pre ?? (await detect(ctx));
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
    async () => ({
      content: [{
        type: "text",
        text: render({
          server: `cpanel-mcp-fr ${VERSION} (read-only)`,
          host: ctx.cfg.host,
          settings_file: ctx.settings ? { path: ctx.settings.path, found: ctx.settings.found, mailboxes: ctx.mail?.addresses ?? [], warnings: ctx.settings.warnings } : undefined,
          ...detection,
        }),
      }],
    })
  );

  for (const t of tools) {
    server.registerTool(
      t.name,
      {
        title: t.title,
        description: t.description,
        inputSchema: t.input,
        annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
      },
      async (args: any) => {
        try {
          return { content: [{ type: "text" as const, text: render(await t.run(ctx, args ?? {})) }] };
        } catch (e) {
          const msg = e instanceof CpanelError ? e.message : `Unexpected error: ${(e as Error).message}`;
          return { isError: true, content: [{ type: "text" as const, text: msg }] };
        }
      }
    );
  }
  return { server, detection, tools };
}
