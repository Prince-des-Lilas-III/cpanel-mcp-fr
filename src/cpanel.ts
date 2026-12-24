// Minimal cPanel client (UAPI and API 2): token authentication, read-only GET calls.
import type { Config } from "./config.js";

export class CpanelError extends Error {
  constructor(
    message: string,
    readonly kind: "auth" | "unavailable" | "network" | "api",
    readonly module?: string,
    readonly func?: string
  ) {
    super(message);
  }
}

export interface UapiResult<T = any> {
  data: T;
  messages: string[] | null;
  warnings: string[] | null;
  metadata: Record<string, unknown>;
}

// Error texts that mean "this feature or function is not available on this account".
// English and French cPanel messages (a French cPanel says « Vous ne disposez pas de la fonctionnalité « hotlink ». »).
const UNAVAILABLE = /feature|not (have|enabled|installed|available)|disabled|permission|access denied|unknown (module|function)|failed to load module|does not exist|not supported|role|fonctionnalit[ée]|ne disposez pas|n[’']avez pas (le droit|acc[eè]s|la fonction)|d[ée]sactiv[ée]|acc[eè]s refus[ée]|module inconnu|fonction inconnue|impossible de charger le module|n[’']existe pas|non (pris en charge|disponible|install[ée])/i;

export class CpanelClient {
  constructor(private cfg: Config, private fetchImpl: typeof fetch = fetch) {}

  get baseUrl() {
    return `https://${this.cfg.host}:${this.cfg.port}`;
  }

  async uapi<T = any>(module: string, func: string, params: Record<string, string | number | undefined> = {}): Promise<UapiResult<T>> {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== "") qs.set(k, String(v));
    const url = `${this.baseUrl}/execute/${module}/${func}${qs.size ? `?${qs}` : ""}`;
    const { res, body } = await this.get(url, module, func);
    // UAPI wraps results in { result: {...} } (some versions return the inner object directly)
    const r = body?.result ?? body;
    if (r?.status === 1 || r?.status === "1") {
      return { data: r.data, messages: r.messages ?? null, warnings: r.warnings ?? null, metadata: r.metadata ?? {} };
    }
    const err = [...(r?.errors ?? []), body?.error].filter(Boolean).join(" ") || `HTTP ${res.status}`;
    throw new CpanelError(`${module}::${func} failed: ${err}`, UNAVAILABLE.test(err) || res.status === 404 ? "unavailable" : "api", module, func);
  }

  /** cPanel API 2 (older API): needed for cron jobs and SSH keys, which UAPI does not cover. Read calls only. */
  async api2<T = any>(module: string, func: string, params: Record<string, string | number | undefined> = {}): Promise<T> {
    const qs = new URLSearchParams({
      cpanel_jsonapi_user: this.cfg.username, cpanel_jsonapi_apiversion: "2", cpanel_jsonapi_module: module, cpanel_jsonapi_func: func,
    });
    for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== "") qs.set(k, String(v));
    const { res, body } = await this.get(`${this.baseUrl}/json-api/cpanel?${qs}`, module, func);
    if (!body?.cpanelresult) throw new CpanelError(`${module}::${func} (API2): unexpected answer, API 2 not available.`, "unavailable", module, func);
    const r = body.cpanelresult;
    const err = r?.error ?? (r?.event?.result === 0 || r?.event?.result === "0" ? r?.event?.reason ?? "failed" : undefined) ?? body?.error;
    if (err) throw new CpanelError(`${module}::${func} (API2) failed: ${err}`, UNAVAILABLE.test(String(err)) || res.status === 404 ? "unavailable" : "api", module, func);
    return r?.data as T;
  }

  private async get(url: string, module: string, func: string): Promise<{ res: Response; body: any }> {
    let res: Response;
    try {
      res = await this.fetchImpl(url, {
        headers: { Authorization: `cpanel ${this.cfg.username}:${this.cfg.token}`, Accept: "application/json" },
        signal: AbortSignal.timeout(this.cfg.timeoutMs),
        redirect: "manual",
      });
    } catch (e) {
      throw new CpanelError(`Cannot reach ${this.cfg.host}:${this.cfg.port} (${(e as Error).message}).`, "network", module, func);
    }

    if (res.status === 401 || res.status === 403) {
      throw new CpanelError("cPanel refused the API token (expired, revoked or wrong username).", "auth", module, func);
    }
    if (res.status >= 300 && res.status < 400) {
      throw new CpanelError("cPanel redirected the request: the API token is probably not accepted.", "auth", module, func);
    }
    const text = await res.text();
    let body: any;
    try {
      body = JSON.parse(text);
    } catch {
      throw new CpanelError(`Unexpected non-JSON answer from cPanel (HTTP ${res.status}).`, res.status === 404 ? "unavailable" : "api", module, func);
    }
    return { res, body };
  }
}
