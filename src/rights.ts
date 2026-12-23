// Rights by branch: every tool belongs to a branch (first word of its name) and, for a name of three words or
// more, to a sub-branch (second word): files_list → files ; email_accounts_list → email / accounts.
// "branches_off" (general, or per connection) lists what is turned off: "email" or "email/accounts".
// The tools that help the AI find its way (capabilities, workspace, paging…) are never turned off.

export const ALWAYS_ON = new Set([
  "capabilities_get", "workspace_info_get", "output_page_get", "account_overview_get", "api_search",
  "connector_protection_get", "permissions_request", "permissions_list", "permissions_revoke",
]);

export const BRANCH_KEY_RE = /^[a-z0-9]+(\/[a-z0-9]+)?$/;

export function branchKeys(tool: string): { branch: string; sub?: string } {
  const p = tool.split("_");
  return { branch: p[0], sub: p.length >= 3 ? p[1] : undefined };
}

/** Is this tool turned off by one of these lists? */
export function branchOff(tool: string, ...lists: (string[] | undefined)[]): string | undefined {
  if (ALWAYS_ON.has(tool)) return undefined;
  const { branch, sub } = branchKeys(tool);
  for (const l of lists) {
    if (!l) continue;
    if (l.includes(branch)) return branch;
    if (sub && l.includes(`${branch}/${sub}`)) return `${branch}/${sub}`;
  }
  return undefined;
}

// ---------------------------------------------------------------- categories shown in the panel

export const CATEGORIES: { id: string; label: string; branches: string[] }[] = [
  { id: "web", label: "Sites web", branches: ["website", "domains", "dns", "files", "php", "apache", "errorpage", "http", "wordpress", "nodejs", "git"] },
  { id: "mail", label: "E-mails, agendas et contacts", branches: ["email", "calendars", "contacts"] },
  { id: "security", label: "Sécurité", branches: ["security", "audit", "ssl", "ftp", "ssh"] },
  { id: "ops", label: "Exploitation et surveillance", branches: ["diagnostics", "monitoring", "logs", "errorlog", "stats", "backups", "cron"] },
  { id: "db", label: "Bases de données", branches: ["mysql"] },
  { id: "changes", label: "Modifications", branches: ["history", "outbox", "terminal"] },
];

export const BRANCH_LABELS: Record<string, string> = {
  website: "Sites", domains: "Domaines", dns: "DNS", files: "Fichiers", php: "PHP", apache: "Apache", errorpage: "Pages d'erreur",
  http: "Vérifications HTTP", wordpress: "WordPress", nodejs: "Node.js", git: "Git", email: "E-mails", calendars: "Agendas",
  contacts: "Contacts", security: "Sécurité", audit: "Audit", ssl: "Certificats SSL", ftp: "FTP", ssh: "SSH",
  diagnostics: "Diagnostics", monitoring: "Surveillance", logs: "Journaux", errorlog: "Journaux d'erreurs", stats: "Statistiques",
  backups: "Sauvegardes", cron: "Tâches planifiées", mysql: "MySQL", history: "Historique des modifications",
  outbox: "Dossier d'envoi", terminal: "Terminal", account: "Compte", capabilities: "Capacités", api: "Documentation de l'API",
  connector: "Connecteur", output: "Pages de résultats", workspace: "Espace de travail", permissions: "Autorisations",
};

export interface CatalogEntry {
  name: string;
  /** read = lecture ; write = changes the account (needs the write right) ; terminal = needs the terminal */
  kind: "read" | "write" | "terminal";
  available: boolean;
  /** Why it cannot be offered on this account, if so */
  reason?: string;
}

/** Short French reason for an unavailable tool, from the detection message. */
export function reasonLabel(reason?: string): { tag: string; text: string } {
  const r = reason ?? "";
  if (/mailbox password|IMAP/i.test(r)) return { tag: "IMAP", text: "Boîte mail non configurée dans le fichier de paramétrage (IMAP, agendas, contacts)" };
  if (/do not have the feature|not enabled for this account|feature/i.test(r)) return { tag: "compte", text: "Fonction absente de ce compte d'hébergement" };
  if (/Failed to load module|Can't locate|module/i.test(r)) return { tag: "API", text: "API annexe non disponible sur ce serveur" };
  if (/other system account|another account|separate account/i.test(r)) return { tag: "compte", text: "Impossible depuis un autre compte système" };
  if (/not reachable|outside the account/i.test(r)) return { tag: "API", text: "Inaccessible par l'API sur cet hébergement" };
  return { tag: "indispo.", text: r ? r.slice(0, 160) : "Indisponible sur ce compte" };
}

export interface BranchNode {
  branch: string;
  label: string;
  /** Tools of the branch itself (no sub-branch) */
  tools: CatalogEntry[];
  subs: { sub: string; tools: CatalogEntry[] }[];
}

/** Catalog → categories → branches → sub-branches (always-on tools apart). */
export function rightsTree(catalog: CatalogEntry[]) {
  const always = catalog.filter((t) => ALWAYS_ON.has(t.name) || branchKeys(t.name).branch === "account");
  const rest = catalog.filter((t) => !always.includes(t));
  const byBranch = new Map<string, BranchNode>();
  for (const t of rest) {
    const { branch, sub } = branchKeys(t.name);
    let b = byBranch.get(branch);
    if (!b) byBranch.set(branch, (b = { branch, label: BRANCH_LABELS[branch] ?? branch, tools: [], subs: [] }));
    if (!sub) b.tools.push(t);
    else {
      let s = b.subs.find((x) => x.sub === sub);
      if (!s) b.subs.push((s = { sub, tools: [] }));
      s.tools.push(t);
    }
  }
  const placed = new Set<string>();
  const cats = CATEGORIES.map((c) => ({
    ...c,
    nodes: c.branches.map((b) => byBranch.get(b)).filter((x): x is BranchNode => !!x).map((n) => (placed.add(n.branch), n)),
  }));
  const others = [...byBranch.values()].filter((n) => !placed.has(n.branch));
  if (others.length) cats.push({ id: "other", label: "Autres", branches: others.map((o) => o.branch), nodes: others });
  return { always, categories: cats.filter((c) => c.nodes.length) };
}

/** Every key a switch can turn off, for this catalog. */
export function allKeys(catalog: CatalogEntry[]): string[] {
  const k = new Set<string>();
  for (const t of catalog) {
    if (ALWAYS_ON.has(t.name) || branchKeys(t.name).branch === "account") continue;
    const { branch, sub } = branchKeys(t.name);
    k.add(branch);
    if (sub) k.add(`${branch}/${sub}`);
  }
  return [...k];
}
