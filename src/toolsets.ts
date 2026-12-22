// Tool profiles: expose only the branches a given use needs, to keep the list of tools
// (sent to the AI with every conversation) short. Default: everything.
export const TOOLSET_PRESETS: Record<string, string[]> = {
  mail: ["email", "calendars", "contacts"],
  web: ["domains", "ssl", "files", "php", "apache", "errorpage", "http", "website", "wordpress", "nodejs", "git"],
  security: ["security", "audit", "ssl", "ftp", "ssh"],
  ops: ["diagnostics", "monitoring", "logs", "errorlog", "stats", "backups", "cron"],
  database: ["mysql"],
};
/** Always available, whatever the profile: orientation and paging. */
const CORE = new Set(["capabilities_get", "account_overview_get", "output_page_get", "api_search", "permissions_request", "permissions_list", "permissions_revoke", "connector_protection_get"]);

export const branchOf = (tool: string) => tool.split("_")[0];

/** Expands profile names and branch names into a set of branches; returns unknown names separately. */
export function expandToolsets(names: string[], knownBranches: Set<string>): { branches: Set<string>; unknown: string[] } {
  const branches = new Set<string>(["account"]);
  const unknown: string[] = [];
  for (const raw of names) {
    const n = raw.trim().toLowerCase();
    if (!n) continue;
    if (n === "all") return { branches: new Set([...knownBranches, "account"]), unknown };
    if (TOOLSET_PRESETS[n]) TOOLSET_PRESETS[n].forEach((b) => branches.add(b));
    else if (knownBranches.has(n)) branches.add(n);
    else unknown.push(raw);
  }
  return { branches, unknown };
}

export function toolsetAllows(tool: string, branches?: Set<string>) {
  return !branches || CORE.has(tool) || branches.has(branchOf(tool));
}
