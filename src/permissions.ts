// Permission requests: the AI asks to unlock tools that are hidden (profiles, CPANEL_TOOLSETS),
// and only the user can accept, in a confirmation window shown by their MCP client (elicitation).
// The AI cannot fill that window: an answer that does not come from the client is impossible.
//
// - Default duration: until the end of the session; the user may pick a duration instead,
//   or tick "always" to save the authorisation in the settings file.
// - The reason given by the AI is shown as such ("not verified").
// - A client that cannot show confirmation windows gets a refusal, never a silent grant.
// - In remote (HTTP) mode there is no session yet, so requests are refused there (v2).
// - After 3 refusals within 10 minutes, new requests are refused for 10 minutes (no nagging).
// - Revoking needs no confirmation: it only reduces access.
// - "permission_requests": false in the settings file turns requests off entirely.
import type { McpServer, RegisteredTool } from "@modelcontextprotocol/sdk/server/mcp.js";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { Context, TOOLS, ToolDef } from "./tools.js";
import { probeTools } from "./detection.js";
import { branchOf, expandToolsets, TOOLSET_PRESETS, toolsetAllows } from "./toolsets.js";
import { updateSettingsFile } from "./settings.js";

const DURATIONS: { const: string; title: string; minutes: number | null }[] = [
  { const: "session", title: "Jusqu'à la fin de la session", minutes: null },
  { const: "15", title: "15 minutes", minutes: 15 },
  { const: "60", title: "1 heure", minutes: 60 },
  { const: "240", title: "4 heures", minutes: 240 },
  { const: "1440", title: "24 heures", minutes: 1440 },
];
const MAX_DECLINES = 3;
const DECLINE_WINDOW_MS = 10 * 60_000;

interface Hooks {
  /** Registers a tool on this server (sends tools/list_changed to the client). */
  add: (t: ToolDef) => RegisteredTool;
  /** Tools registered on this server, by name. */
  registered: Map<string, RegisteredTool>;
}

const text = (t: string, isError = false) => ({ ...(isError ? { isError: true } : {}), content: [{ type: "text" as const, text: t }] });
const json = (v: unknown) => text(JSON.stringify(v, null, 2));

export function registerPermissions(server: McpServer, ctx: Context, hooks: Hooks) {
  ctx.grants ??= [];
  const declines: number[] = [];
  const timers = new Map<string, NodeJS.Timeout>();
  const allBranches = new Set(TOOLS.map((t) => branchOf(t.name)));

  /** Branches allowed now: base profile + permanent grants + session grants still valid. */
  const allowedBranches = (): Set<string> | undefined => {
    const wanted = ctx.cfg.toolsets ?? ctx.settings?.toolsets;
    if (!wanted) return undefined; // everything
    const now = Date.now();
    const extra = (ctx.grants ?? []).filter((g) => g.until === null || g.until > now).flatMap((g) => g.branches);
    return expandToolsets([...wanted, ...(ctx.settings?.granted?.toolsets ?? []), ...extra], allBranches).branches;
  };

  /** Removes tools whose branch is no longer allowed (expired or revoked grant). */
  const prune = () => {
    const allowed = allowedBranches();
    for (const [name, handle] of hooks.registered) {
      if (!toolsetAllows(name, allowed)) {
        handle.remove();
        hooks.registered.delete(name);
      }
    }
  };

  const expire = (id: string) => {
    ctx.grants = (ctx.grants ?? []).filter((g) => g.id !== id);
    timers.delete(id);
    prune();
  };

  if (ctx.settings?.permissionRequests !== false) server.registerTool(
    "permissions_request",
    {
      title: "Ask the user for access to more tools",
      description:
        "Asks the user to unlock tools hidden by the current profile (e.g. 'mysql' or the 'web' profile). The user answers in a confirmation window " +
        "of their client and chooses the duration (default: this session) or 'always'. Give an honest reason. Write tools (v2) will use the same request.",
      inputSchema: {
        kind: z.enum(["toolsets", "write"]).default("toolsets"),
        toolsets: z.array(z.string()).max(10).optional().describe(`Branches or profiles to unlock: ${Object.keys(TOOLSET_PRESETS).join(", ")}, or branch names`),
        reason: z.string().min(5).max(300).describe("Why these tools are needed, shown to the user"),
        duration_minutes: z.number().int().min(5).max(1440).optional().describe("Duration to propose; the user decides"),
      },
      annotations: { readOnlyHint: false, destructiveHint: false },
    },
    async ({ kind, toolsets, reason, duration_minutes }: any) => {
      if (kind === "write") {
        return text("No write tool exists yet (v2). When it does, write actions will be unlocked through this same confirmation by the user.", true);
      }
      if (ctx.remoteMode) {
        return text("Permission requests need a session, which remote (HTTP) mode does not have yet. Ask the user to change the server's toolsets instead.", true);
      }
      if (!server.server.getClientCapabilities()?.elicitation) {
        return text("This client cannot show confirmation windows, so no permission can be granted here. Ask the user to change CPANEL_TOOLSETS themselves.", true);
      }
      const now = Date.now();
      while (declines.length && now - declines[0] > DECLINE_WINDOW_MS) declines.shift();
      if (declines.length >= MAX_DECLINES) {
        return text("The user refused several requests recently. Do not ask again for now (10 minutes): continue with the available tools.", true);
      }
      const current = allowedBranches();
      if (!current) return text("Every tool is already available (no profile is set).");
      const asked = expandToolsets(toolsets ?? [], allBranches);
      if (asked.unknown.length) return text(`Unknown branch or profile: ${asked.unknown.join(", ")}. Known profiles: ${Object.keys(TOOLSET_PRESETS).join(", ")}.`, true);
      const missing = [...asked.branches].filter((b) => b !== "account" && !current.has(b));
      if (!missing.length) return text("These tools are already available.");
      const newTools = TOOLS.filter((t) => missing.includes(branchOf(t.name)) && !hooks.registered.has(t.name) && !ctx.cfg.disabledTools.has(t.name));

      const proposed = duration_minutes && !DURATIONS.some((d) => d.minutes === duration_minutes)
        ? [{ const: String(duration_minutes), title: `${duration_minutes} minutes (proposé par l'IA)`, minutes: duration_minutes }]
        : [];
      const choices = [...DURATIONS, ...proposed];
      const res = await server.server.elicitInput({
        message:
          `L'IA demande l'accès à ${newTools.length} outil(s) de plus : ${missing.join(", ")}.\n` +
          `Raison donnée par l'IA (non vérifiée) : « ${reason} »\n` +
          `Ces outils sont en lecture seule. Accepte seulement si cette demande correspond à ce que tu lui as demandé.`,
        requestedSchema: {
          type: "object",
          properties: {
            duration: {
              type: "string", title: "Durée", description: "Par défaut : jusqu'à la fin de la session",
              oneOf: choices.map((c) => ({ const: c.const, title: c.title })), default: "session",
            },
            permanent: {
              type: "boolean", title: "Toujours (enregistré dans le fichier de paramétrage)",
              description: "Ne coche que si tu veux ces outils dans toutes les prochaines sessions", default: false,
            },
          },
        },
      } as any);
      if (res.action !== "accept") {
        declines.push(Date.now());
        return text(`The user ${res.action === "decline" ? "refused" : "closed"} the request. Nothing was unlocked; continue with the available tools.`);
      }
      const permanent = res.content?.permanent === true;
      const choice = choices.find((c) => c.const === res.content?.duration) ?? DURATIONS[0];
      const until = permanent || choice.minutes === null ? null : Date.now() + choice.minutes * 60_000;
      const grant = { id: randomBytes(6).toString("hex"), kind: "toolsets" as const, branches: missing, until, permanent, granted_at: new Date().toISOString(), reason };
      if (permanent && ctx.settings) {
        updateSettingsFile(ctx.settings.path, (raw) => {
          raw.granted ??= {};
          raw.granted.toolsets = [...new Set([...(raw.granted.toolsets ?? []), ...missing])];
        });
        ctx.settings.granted.toolsets = [...new Set([...ctx.settings.granted.toolsets, ...missing])];
      } else {
        ctx.grants!.push(grant);
        if (until) {
          const timer = setTimeout(() => expire(grant.id), until - Date.now());
          timer.unref?.();
          timers.set(grant.id, timer);
        }
      }
      const probed = await probeTools(ctx, newTools);
      const added: string[] = [], unavailable: string[] = [];
      for (const r of probed) {
        if (r.status === "available") { hooks.add(r.tool); added.push(r.tool.name); }
        else unavailable.push(r.tool.name);
      }
      return json({
        granted: missing,
        until: permanent ? "always (saved in the settings file)" : until ? new Date(until).toISOString() : "end of this session",
        tools_added: added,
        not_available_on_this_account: unavailable,
        note: "The client has been told that the list of tools changed. If the new tools do not show, the client may need to reload its tool list.",
      });
    }
  );

  server.registerTool(
    "permissions_list",
    {
      title: "Authorisations granted",
      description: "Authorisations granted by the user: branches unlocked, until when, permanent or not, reason given.",
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    async () => {
      const now = Date.now();
      return json({
        profile: ctx.cfg.toolsets ?? ctx.settings?.toolsets ?? "everything",
        permanent: ctx.settings?.granted?.toolsets ?? [],
        session: (ctx.grants ?? []).filter((g) => g.until === null || g.until > now).map((g) => ({
          branches: g.branches, until: g.until ? new Date(g.until).toISOString() : "end of session", granted_at: g.granted_at, reason: g.reason,
        })),
      });
    }
  );

  server.registerTool(
    "permissions_revoke",
    {
      title: "Withdraw an authorisation",
      description: "Withdraws access to unlocked branches, for this session and permanently (no confirmation needed: it only reduces access). 'all' withdraws everything granted.",
      inputSchema: { toolsets: z.array(z.string()).min(1).max(20).describe("Branches or profiles to withdraw, or 'all'") },
      annotations: { readOnlyHint: false, destructiveHint: false },
    },
    async ({ toolsets }: { toolsets: string[] }) => {
      const all = toolsets.some((t) => t.toLowerCase() === "all");
      const drop = all ? undefined : expandToolsets(toolsets, allBranches).branches;
      const hit = (b: string) => all || drop!.has(b);
      for (const g of ctx.grants ?? []) {
        g.branches = g.branches.filter((b) => !hit(b));
        if (!g.branches.length) { clearTimeout(timers.get(g.id)); timers.delete(g.id); }
      }
      ctx.grants = (ctx.grants ?? []).filter((g) => g.branches.length);
      let permanentRemoved: string[] = [];
      if (ctx.settings && ctx.settings.granted.toolsets.some(hit)) {
        permanentRemoved = ctx.settings.granted.toolsets.filter(hit);
        ctx.settings.granted.toolsets = ctx.settings.granted.toolsets.filter((b) => !hit(b));
        const keep = ctx.settings.granted.toolsets;
        updateSettingsFile(ctx.settings.path, (raw) => { raw.granted ??= {}; raw.granted.toolsets = keep; });
      }
      const before = new Set(hooks.registered.keys());
      prune();
      return json({ removed_tools: [...before].filter((n) => !hooks.registered.has(n)), permanent_removed: permanentRemoved });
    }
  );
}
