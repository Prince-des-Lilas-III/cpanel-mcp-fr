// Search of the official cPanel API documentation: returns direct links to the matching pages.
// The index is the documentation's own list of operations, downloaded once and cached locally.
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";

export const DOCS_INDEX_URL = process.env.CPANEL_API_DOCS_INDEX ?? "https://api.docs.cpanel.net/specifications/cpanel.openapi.md";
const CACHE_DAYS = 7;

export interface ApiEntry { method: string; module: string; func: string; url: string; summary: string }

/** Parses lines like "- [GET /Module/function](https://api.docs.cpanel.net/....md): summary". */
export function parseIndex(md: string): ApiEntry[] {
  const re = /\[(GET|POST|PUT|DELETE) \/([A-Za-z0-9_]+)\/([A-Za-z0-9_]+)\]\((https:\/\/api\.docs\.cpanel\.net\/[^)\s]+?)(?:\.md)?\):?\s*([^\n]*)/g;
  const seen = new Map<string, ApiEntry>();
  for (const m of md.matchAll(re)) {
    const key = `${m[2]}::${m[3]}`;
    const summary = m[5].replace(/\s+/g, " ").trim();
    const prev = seen.get(key);
    if (!prev || (!prev.summary && summary)) seen.set(key, { method: m[1], module: m[2], func: m[3], url: m[4], summary });
  }
  return [...seen.values()];
}

// French words → English terms used in the documentation
const FR: Record<string, string[]> = {
  fichier: ["file", "fileman"], fichiers: ["file", "fileman"], dossier: ["directory", "folder", "dir"], domaine: ["domain"],
  domaines: ["domain"], "sous-domaine": ["subdomain"], sousdomaine: ["subdomain"], redirection: ["redirect"], redirections: ["redirect"],
  certificat: ["ssl", "certificate"], certificats: ["ssl", "certificate"], base: ["database", "mysql"], bases: ["database", "mysql"],
  donnees: ["database"], utilisateur: ["user"], utilisateurs: ["user"], droits: ["privileges", "permissions"], mail: ["email"],
  courriel: ["email"], email: ["email"], adresse: ["email", "address"], boite: ["email", "pop"], redirige: ["forwarder"],
  transfert: ["forwarder"], reponse: ["auto_responder", "responder"], automatique: ["auto"], liste: ["list"], diffusion: ["mailing", "list"],
  filtre: ["filter"], filtres: ["filter"], spam: ["spam"], sauvegarde: ["backup"], sauvegardes: ["backup"], tache: ["cron"],
  taches: ["cron"], planifiee: ["cron"], cron: ["cron"], zone: ["zone", "dns"], dns: ["dns", "zone"], quota: ["quota"], disque: ["disk"],
  espace: ["disk", "quota"], mot: ["password"], passe: ["password"], ftp: ["ftp"], ssh: ["ssh", "key"], cle: ["key"], cles: ["key"],
  journal: ["log"], journaux: ["log"], erreur: ["error"], erreurs: ["error"], statistiques: ["stats"], bande: ["bandwidth"],
  passante: ["bandwidth"], php: ["php"], version: ["version"], git: ["git", "versioncontrol"], depot: ["repository", "versioncontrol"],
  creer: ["add", "create"], ajouter: ["add", "create"], supprimer: ["delete", "remove"], modifier: ["edit", "set", "update"],
  lister: ["list"], lire: ["get", "list"], racine: ["docroot", "documentroot", "root"], jeton: ["token"], jetons: ["token"],
};
const norm = (s: string) => s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();

export function search(entries: ApiEntry[], query: string, limit: number) {
  const words = norm(query).split(/[^a-z0-9_-]+/).filter((w) => w.length > 1);
  const terms = [...new Set(words.flatMap((w) => [w, ...(FR[w] ?? [])]))];
  if (!terms.length) return [];
  return entries
    .map((e) => {
      const mod = e.module.toLowerCase(), fn = e.func.toLowerCase(), sum = e.summary.toLowerCase();
      let score = 0;
      for (const t of terms) {
        if (`${mod}::${fn}` === t || fn === t) score += 10;
        if (mod === t) score += 6; else if (mod.includes(t)) score += 4;
        if (fn.includes(t)) score += 5;
        if (sum.includes(t)) score += 2;
      }
      return { e, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || a.e.module.localeCompare(b.e.module))
    .slice(0, limit)
    .map(({ e }) => ({ function: `${e.module}::${e.func}`, method: e.method, summary: e.summary, link: e.url }));
}

export class ApiDocs {
  private entries?: ApiEntry[];
  constructor(private cacheFile = join(tmpdir(), "cpanel-mcp-fr", "api-index.md"), private fetchImpl: typeof fetch = fetch) {}

  async load(): Promise<ApiEntry[]> {
    if (this.entries) return this.entries;
    let md: string | undefined;
    const fresh = existsSync(this.cacheFile) && Date.now() - statSync(this.cacheFile).mtimeMs < CACHE_DAYS * 86_400_000;
    if (fresh) md = readFileSync(this.cacheFile, "utf8");
    else {
      try {
        const r = await this.fetchImpl(DOCS_INDEX_URL, { signal: AbortSignal.timeout(30_000) });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        md = await r.text();
        try { mkdirSync(dirname(this.cacheFile), { recursive: true }); writeFileSync(this.cacheFile, md); } catch { /* cache optional */ }
      } catch (e) {
        if (existsSync(this.cacheFile)) md = readFileSync(this.cacheFile, "utf8"); // stale cache is better than nothing
        else throw new Error(`Cannot download the cPanel API documentation index (${(e as Error).message}).`);
      }
    }
    this.entries = parseIndex(md!);
    if (!this.entries.length) throw new Error("The cPanel API documentation index could not be read (format changed?).");
    return this.entries;
  }
}
