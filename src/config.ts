// Configuration read from environment variables.

export interface Config {
  host: string;
  port: number;
  username: string;
  token: string;
  timeoutMs: number;
  disabledTools: Set<string>;
  /** Profiles or branches to expose (CPANEL_TOOLSETS); undefined = everything */
  toolsets?: string[];
  fileDenyPatterns: string[];
  maxFileBytes: number;
  skipDetection: boolean;
  /** CPANEL_MODE=write: write tools (v2) offered; each action still needs the user's approval */
  mode: "read" | "write";
}

// Paths that are never listed or read, whatever the user asks.
// Matched case-insensitively against the full path.
const DEFAULT_DENY = [
  ".env",
  "secret",
  ".ssh",
  ".gnupg",
  ".my.cnf",
  ".htpasswd",
  ".cpanel",
  "wp-config.php",
  "id_rsa",
  ".pem",
  ".key",
];

const list = (v?: string) => (v ?? "").split(",").map((s) => s.trim()).filter(Boolean);

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const missing = ["CPANEL_HOST", "CPANEL_USERNAME", "CPANEL_API_TOKEN"].filter((k) => !env[k]);
  if (missing.length) {
    throw new Error(`Missing environment variable(s): ${missing.join(", ")}. See the README.`);
  }
  const host = env.CPANEL_HOST!.replace(/^https?:\/\//, "").replace(/\/.*$/, "");
  return {
    host: host.split(":")[0],
    port: Number(env.CPANEL_PORT ?? host.split(":")[1] ?? 2083),
    username: env.CPANEL_USERNAME!,
    token: env.CPANEL_API_TOKEN!,
    timeoutMs: Number(env.CPANEL_TIMEOUT_MS ?? 15000),
    disabledTools: new Set(list(env.CPANEL_DISABLED_TOOLS)),
    toolsets: env.CPANEL_TOOLSETS ? list(env.CPANEL_TOOLSETS) : undefined,
    fileDenyPatterns: [...DEFAULT_DENY, ...list(env.CPANEL_FILE_DENY)].map((p) => p.toLowerCase()),
    maxFileBytes: Number(env.CPANEL_MAX_FILE_BYTES ?? 200_000),
    skipDetection: env.CPANEL_SKIP_DETECTION === "1",
    mode: env.CPANEL_MODE === "write" ? "write" : "read",
  };
}

/** True if a path contains a denied pattern (case-insensitive substring). */
export function isDenied(path: string, patterns: string[]): string | null {
  const p = path.toLowerCase();
  return patterns.find((d) => p.includes(d)) ?? null;
}
