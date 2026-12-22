// Startup detection: probe each tool and keep only those this account can use.
import { CpanelError } from "./cpanel.js";
import { Context, TOOLS, ToolDef } from "./tools.js";
import { branchOf, expandToolsets, toolsetAllows } from "./toolsets.js";

export type Status = "available" | "unavailable" | "disabled_by_config" | "unknown";

export interface Detection {
  ok: boolean;
  problem?: string;
  account?: { main_domain?: string; home?: string };
  enabled_features?: string[];
  tools: { name: string; status: Status; reason?: string }[];
}

export async function detect(ctx: Context): Promise<{ detection: Detection; tools: ToolDef[] }> {
  const wanted = ctx.cfg.toolsets ?? ctx.settings?.toolsets;
  const sets = wanted ? expandToolsets([...wanted, ...(ctx.settings?.granted?.toolsets ?? [])], new Set(TOOLS.map((t) => branchOf(t.name)))) : undefined;
  if (sets?.unknown.length) ctx.settings?.warnings.push(`Unknown toolset(s) ignored: ${sets.unknown.join(", ")}`);
  const off = (t: ToolDef) => ctx.cfg.disabledTools.has(t.name) || !toolsetAllows(t.name, sets?.branches);
  const configured = TOOLS.filter((t) => !off(t));
  const disabled = TOOLS.filter(off).map((t) => ({
    name: t.name, status: "disabled_by_config" as Status,
    reason: ctx.cfg.disabledTools.has(t.name) ? "CPANEL_DISABLED_TOOLS" : `not in the toolsets (${wanted!.join(", ")})`,
  }));

  if (ctx.cfg.skipDetection) {
    return {
      detection: { ok: true, problem: "Detection skipped (CPANEL_SKIP_DETECTION=1).", tools: [...configured.map((t) => ({ name: t.name, status: "unknown" as Status })), ...disabled] },
      tools: configured,
    };
  }

  // 1. Account basics (also validates the token)
  try {
    const d = (await ctx.client.uapi("DomainInfo", "list_domains")).data;
    ctx.mainDomain = d?.main_domain;
  } catch (e) {
    const err = e as CpanelError;
    if (err.kind === "auth" || err.kind === "network") {
      // Without a working connection we cannot tell what is available: expose everything,
      // each call will report the problem.
      return {
        detection: {
          ok: false,
          problem: err.message,
          tools: [...configured.map((t) => ({ name: t.name, status: "unknown" as Status, reason: err.message })), ...disabled],
        },
        tools: err.kind === "network" ? configured : [],
      };
    }
  }
  try {
    const u = (await ctx.client.uapi("Variables", "get_user_information")).data;
    ctx.home = u?.home ?? u?.home_directory;
  } catch { /* optional */ }
  if (!ctx.home) {
    try { ctx.home = (await ctx.client.uapi("Fileman", "getabsdir", { dir: "" })).data?.path; } catch { /* optional */ }
  }

  let enabledFeatures: string[] | undefined;
  try {
    const f = (await ctx.client.uapi("Features", "list_features")).data;
    if (f && typeof f === "object") {
      enabledFeatures = Object.entries(f).filter(([, v]) => v === 1 || v === "1" || v === true).map(([k]) => k).sort();
    }
  } catch { /* optional */ }

  // 2. Probe every tool (in parallel, each failure isolated)
  const results = await probeTools(ctx, configured);

  return {
    detection: {
      ok: true,
      account: { main_domain: ctx.mainDomain, home: ctx.home },
      enabled_features: enabledFeatures,
      tools: [...results.map((r) => ({ name: r.tool.name, status: r.status, reason: r.status === "available" ? undefined : r.reason })), ...disabled],
    },
    tools: results.filter((r) => r.status === "available").map((r) => r.tool),
  };
}

/** Probes tools (in parallel, each failure isolated). Used at startup and when a permission adds tools. */
/** Detection reasons stay short: cPanel can return whole Perl stack traces (module search paths…). */
export function shortReason(msg: string): string {
  let m = msg.replace(/\s*\(@INC[^)]*\)/g, "").replace(/\s+at \(eval \d+\) line \d+\.?/g, "").replace(/BEGIN failed--compilation aborted\.?/g, "");
  m = m.split(/\n+/).map((x) => x.trim()).filter(Boolean)[0] ?? m;
  return m.length > 240 ? m.slice(0, 237) + "…" : m;
}

export async function probeTools(ctx: Context, tools: ToolDef[]) {
  return Promise.all(
    tools.map(async (t) => {
      try {
        await t.probe(ctx);
        return { tool: t, status: "available" as Status, reason: undefined as string | undefined };
      } catch (e) {
        const err = e as CpanelError;
        // "api" errors (bad parameter, empty zone…) do not prove the feature is missing: keep the tool.
        const status: Status = err.kind === "unavailable" || err.kind === "auth" ? "unavailable" : "available";
        return { tool: t, status, reason: shortReason(String(err?.message ?? err)) };
      }
    })
  );
}
