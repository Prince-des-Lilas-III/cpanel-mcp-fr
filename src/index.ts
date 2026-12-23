#!/usr/bin/env node
// cpanel-mcp-fr — read-only MCP server for cPanel (UAPI).
// No argument: stdio transport (local). `remote`: HTTP transport with OAuth (see cli.ts).
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { loadConfig } from "./config.js";
import { CpanelClient } from "./cpanel.js";
import { buildServer } from "./server.js";
import { detect } from "./detection.js";
import { connectionCtx } from "./workspace.js";
import { loadSettings } from "./settings.js";
import { MailService } from "./mail.js";
import { DavService } from "./dav.js";
import { Context } from "./tools.js";
import { runRemote, remoteSetup, remoteStatus, remoteRevoke, remoteAllow, remoteKeyCreate, remoteKeyRevoke, remoteClientCreate } from "./cli.js";

async function main() {
  let cfg;
  try {
    cfg = loadConfig();
  } catch (e) {
    console.error(`[cpanel-mcp-fr] ${(e as Error).message}`);
    process.exit(1);
  }
  const settings = loadSettings();
  cfg.fileDenyPatterns.push(...settings.files.deny.map((p) => p.toLowerCase()), ...settings.connectorProtection.paths.map((p) => (p.startsWith("/") ? p : `/home/${cfg.username}/${p.replace(/^~\//, "")}`).replace(/\/+$/, "").toLowerCase()));
  for (const w of settings.warnings) console.error(`[cpanel-mcp-fr] warning: ${w}`);
  const client = new CpanelClient(cfg);
  const ctx: Context = { client, cfg, settings, mail: new MailService(settings, client, cfg.host), dav: new DavService(settings, cfg.host) };
  // Detection first (it finds the home folder), then this connection's settings and workspace.
  const pre = await detect(ctx);
  const { server, detection, tools } = await buildServer(connectionCtx(ctx, undefined), pre);
  console.error(
    `[cpanel-mcp-fr] ${tools.length} tool(s) available on ${cfg.host}` + (detection.problem ? ` — ${detection.problem}` : "")
  );
  await server.connect(new StdioServerTransport());
}

const command = process.argv[2] ?? process.env.CPANEL_MCP_MODE;
const flag = (name: string) => {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const commands: Record<string, () => Promise<void> | void> = {
  remote: runRemote,
  "remote-setup": remoteSetup,
  "remote-status": remoteStatus,
  "remote-revoke": () => remoteRevoke(process.argv.includes("--yes")),
  "remote-allow": () => remoteAllow(process.argv[3]),
  "remote-key-create": () => remoteKeyCreate(process.argv[3], flag("--days")),
  "remote-key-revoke": () => remoteKeyRevoke(process.argv[3]),
  "remote-client-create": () => remoteClientCreate(process.argv[3], process.argv[4]),
};
const run = command ? commands[command] : main;
if (!run) {
  console.error(`[cpanel-mcp-fr] unknown command "${command}". Commands: (none) = stdio, ${Object.keys(commands).join(", ")}`);
  process.exit(2);
}
Promise.resolve().then(run).catch((e) => {
  console.error(`[cpanel-mcp-fr] fatal: ${(e as Error).message}`);
  process.exit(1);
});
