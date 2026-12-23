// Outbox (v2): the only folder files may be taken from to be sent to the cPanel account (import, attachment,
// SSL key…). The tools get a name inside the outbox, never a free path: anything outside (absolute path, "..",
// link leading out, folder, file too large) is refused. The content is never returned to the AI.
// Local mode: a folder on the user's computer. Remote mode: a folder on the server, filled by the user
// (file manager, FTP…), protected like the rest of the connector.
import { createHash } from "node:crypto";
import { createReadStream, existsSync, mkdirSync, readdirSync, realpathSync, statSync, chmodSync } from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { CpanelError } from "./cpanel.js";
import type { Context } from "./tools.js";

export interface OutboxFile {
  name: string;
  path: string;
  size: number;
  sha256: string;
  modified: string;
}

export function outboxDir(ctx: Context): string {
  return ctx.settings?.outbox?.path ?? join(process.env.HOME ?? ".", ".config/cpanel-mcp-fr/outbox");
}

export function ensureOutbox(ctx: Context): string {
  const d = outboxDir(ctx);
  if (!existsSync(d)) {
    mkdirSync(d, { recursive: true, mode: 0o700 });
    chmodSync(d, 0o700);
  }
  return d;
}

const refuse = (m: string) => new CpanelError(m, "api");

function sha256(path: string): Promise<string> {
  return new Promise((ok, ko) => {
    const h = createHash("sha256");
    createReadStream(path).on("data", (c) => h.update(c)).on("error", ko).on("end", () => ok(h.digest("hex")));
  });
}

/** Checks a name given by the AI and returns the file in the outbox (never its content). */
export async function outboxFile(ctx: Context, name: string): Promise<OutboxFile> {
  if (typeof name !== "string" || !name.trim() || name.includes("\0") || name.length > 500) throw refuse("Give the name of a file in the outbox.");
  if (isAbsolute(name) || /^[A-Za-z]:/.test(name) || name.split(/[\\/]/).includes("..")) {
    throw refuse("Refused: only a name inside the outbox is accepted (no absolute path, no \"..\").");
  }
  const dir = outboxDir(ctx);
  if (!existsSync(dir)) throw refuse(`The outbox does not exist yet: put the file in ${dir}.`);
  const root = realpathSync(dir);
  let real: string;
  try { real = realpathSync(resolve(root, name)); } catch { throw refuse(`No file named "${name}" in the outbox.`); }
  if (real !== root && !real.startsWith(root + sep)) throw refuse("Refused: this file leads out of the outbox.");
  const st = statSync(real);
  if (!st.isFile()) throw refuse(`"${name}" is not a file.`);
  const max = ctx.settings?.outbox?.maxBytes ?? 50 * 1024 * 1024;
  if (st.size > max) throw refuse(`"${name}" is too large (${st.size} bytes, limit ${max}).`);
  return { name: relative(root, real).split(sep).join("/"), path: real, size: st.size, sha256: await sha256(real), modified: st.mtime.toISOString() };
}

/** Names, sizes and dates of the files in the outbox (3 levels at most), never their content. */
export function listOutbox(ctx: Context, limit = 200): { dir: string; exists: boolean; files: { name: string; size: number; modified: string }[]; truncated: boolean } {
  const dir = outboxDir(ctx);
  if (!existsSync(dir)) return { dir, exists: false, files: [], truncated: false };
  const root = realpathSync(dir);
  const files: { name: string; size: number; modified: string }[] = [];
  let truncated = false;
  const walk = (d: string, depth: number) => {
    for (const e of readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (files.length >= limit) { truncated = true; return; }
      const full = join(d, e.name);
      let real: string;
      try { real = realpathSync(full); } catch { continue; }
      if (real !== root && !real.startsWith(root + sep)) continue;
      const st = statSync(real);
      if (st.isDirectory() && e.isDirectory()) { if (depth < 3) walk(full, depth + 1); }
      else if (st.isFile()) files.push({ name: relative(root, full).split(sep).join("/"), size: st.size, modified: st.mtime.toISOString() });
    }
  };
  walk(root, 1);
  return { dir, exists: true, files, truncated };
}
