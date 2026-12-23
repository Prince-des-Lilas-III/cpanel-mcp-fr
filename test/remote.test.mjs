// Remote (HTTP + OAuth) mode: full authorization flow and the refusals.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { createRemoteApp, hashPassword, verifyPassword, RemoteState, ipAllowed, redirectAllowed } from "../dist/remote.js";

const PASSWORD = "correct horse battery staple";
const CALLBACK = "https://claude.ai/api/mcp/auth_callback";

async function freePort() {
  const s = createServer();
  await new Promise((r) => s.listen(0, "127.0.0.1", r));
  const { port } = s.address();
  await new Promise((r) => s.close(r));
  return port;
}

async function start(extra = {}) {
  const port = await freePort();
  const dir = mkdtempSync(join(tmpdir(), "cpmcp-remote-"));
  const rs = {
    publicUrl: `http://localhost:${port}`,
    passwordHash: hashPassword(PASSWORD),
    allowedRedirects: ["claude"],
    accessTokenSeconds: 3600,
    refreshTokenSeconds: 86400,
    allowedIps: [],
    trustProxy: 0,
    port,
    listenHost: "127.0.0.1",
    statePath: join(dir, "remote-state.json"),
    ...extra,
  };
  const state = new RemoteState(rs.statePath);
  const seen = [];
  const makeServer = async (clientId) => {
    seen.push(clientId);
    const s = new McpServer({ name: "test", version: "0" });
    s.registerTool("ping_get", { description: "ping", inputSchema: {} }, async () => ({ content: [{ type: "text", text: "pong" }] }));
    return s;
  };
  const { app, provider } = createRemoteApp({ rs, state, makeServer });
  const http = createServer(app);
  await new Promise((r) => http.listen(port, "127.0.0.1", r));
  const base = rs.publicUrl;
  return { base, rs, provider, state, seen, close: () => new Promise((r) => http.close(r)) };
}

const form = (o) => new URLSearchParams(o).toString();
const FORM = { "Content-Type": "application/x-www-form-urlencoded" };

/** Registers a client, opens the consent page and returns what is needed to continue. */
async function beginAuth(base) {
  const reg = await fetch(`${base}/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ client_name: "Claude", redirect_uris: [CALLBACK], token_endpoint_auth_method: "none", grant_types: ["authorization_code", "refresh_token"], response_types: ["code"] }),
  });
  assert.equal(reg.status, 201);
  const client = await reg.json();
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const q = new URLSearchParams({ response_type: "code", client_id: client.client_id, redirect_uri: CALLBACK, code_challenge: challenge, code_challenge_method: "S256", state: "xyz", resource: `${base}/mcp` });
  const page = await fetch(`${base}/authorize?${q}`);
  assert.equal(page.status, 200);
  const html = await page.text();
  const request = html.match(/name="request" value="([^"]+)"/)[1];
  return { client, verifier, request, html };
}

async function consent(base, request, password, action = "allow", username = "localhost") {
  return fetch(`${base}/consent`, { method: "POST", headers: FORM, body: form({ request, username, password, action }), redirect: "manual" });
}

async function token(base, body) {
  const r = await fetch(`${base}/token`, { method: "POST", headers: FORM, body: form(body) });
  return { status: r.status, json: await r.json() };
}

async function fullAuth(base) {
  const a = await beginAuth(base);
  const r = await consent(base, a.request, PASSWORD);
  const code = new URL(r.headers.get("location")).searchParams.get("code");
  const t = await token(base, { grant_type: "authorization_code", code, code_verifier: a.verifier, client_id: a.client.client_id, redirect_uri: CALLBACK, resource: `${base}/mcp` });
  assert.equal(t.status, 200, JSON.stringify(t.json));
  return { ...a, code, tokens: t.json };
}

async function callTool(base, accessToken) {
  const transport = new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${accessToken}` } } });
  const client = new Client({ name: "t", version: "0" });
  await client.connect(transport);
  const res = await client.callTool({ name: "ping_get", arguments: {} });
  await client.close();
  return res.content[0].text;
}

test("password hash: scrypt, salted, verified in constant time", () => {
  const h = hashPassword(PASSWORD);
  assert.match(h, /^scrypt\$16384\$8\$1\$/);
  assert.notEqual(h, hashPassword(PASSWORD));
  assert.ok(verifyPassword(PASSWORD, h));
  assert.ok(!verifyPassword("wrong", h));
  assert.ok(!verifyPassword(PASSWORD, "garbage"));
});

test("IP allow list and redirect allow list", () => {
  assert.ok(ipAllowed("160.79.105.12", ["160.79.104.0/21"]));
  assert.ok(ipAllowed("::ffff:160.79.111.255", ["160.79.104.0/21"]));
  assert.ok(!ipAllowed("160.79.112.1", ["160.79.104.0/21"]));
  assert.ok(!ipAllowed("2001:db8::1", ["160.79.104.0/21"]));
  assert.ok(ipAllowed("1.2.3.4", []));
  const only = (...r) => ({ allowedRedirects: r });
  assert.ok(redirectAllowed(CALLBACK, only("claude")));
  assert.ok(!redirectAllowed("https://evil.example/cb", only("claude")));
  assert.ok(!redirectAllowed("http://localhost:3118/callback", only("claude")));
  // Loopback: any port and path on this computer (Claude Code, Gemini CLI, VS Code…)
  assert.ok(redirectAllowed("http://localhost:3118/callback", only("loopback")));
  assert.ok(redirectAllowed("http://127.0.0.1:33418/", only("loopback")));
  assert.ok(!redirectAllowed("http://localhost.evil.example/callback", only("loopback")));
  // ChatGPT: stable address and per-connector addresses
  assert.ok(redirectAllowed("https://chatgpt.com/connector_platform_oauth_redirect", only("chatgpt")));
  assert.ok(redirectAllowed("https://chatgpt.com/connector/oauth/6mt_L_yi2KyC", only("chatgpt")));
  assert.ok(!redirectAllowed("https://chatgpt.com/connector/oauth/", only("chatgpt")));
  assert.ok(!redirectAllowed("https://chatgpt.com.evil.example/connector/oauth/x", only("chatgpt")));
  // Copilot Studio (one address per connector) and GitHub Copilot (VS Code)
  assert.ok(redirectAllowed("https://global.consent.azure-apim.net/redirect/cr7d9-5fmonday-20mcp", only("copilot")));
  assert.ok(redirectAllowed("https://vscode.dev/redirect", only("copilot")));
  assert.ok(!redirectAllowed("https://global.consent.azure-apim.net/redirectX", only("copilot")));
  assert.ok(redirectAllowed("cursor://anysphere.cursor-mcp/oauth/callback", only("cursor")));
  // Exact address and prefix given by the owner
  assert.ok(redirectAllowed("https://ai.example.org/cb", only("https://ai.example.org/cb")));
  assert.ok(redirectAllowed("https://ai.example.org/oauth/abc", only("https://ai.example.org/oauth/*")));
  // "all": any https, loopback or app scheme — but never plain http elsewhere, nor dangerous schemes
  assert.ok(redirectAllowed("https://anything.example/cb", only("all")));
  assert.ok(redirectAllowed("vscode://vscode.github-authentication/did-authenticate", only("all")));
  for (const u of ["http://evil.example/cb", "javascript:alert(1)", "data:text/html,x", "file:///etc/passwd", "https://u:p@evil.example/", "https://x.example/cb#frag"]) {
    assert.ok(!redirectAllowed(u, only("all")), u);
  }
});

test("refuses to start without https or without an owner password", () => {
  const base = { allowedRedirectUris: [], allowLoopbackRedirects: false, accessTokenSeconds: 1, refreshTokenSeconds: 1, allowedIps: [], trustProxy: 0, port: 1, listenHost: "127.0.0.1", statePath: "/tmp/x" };
  const state = { data: {} };
  assert.throws(() => createRemoteApp({ rs: { ...base, publicUrl: "http://mcp.example.com", passwordHash: "x" }, state, makeServer: async () => ({}) }), /https/);
  assert.throws(() => createRemoteApp({ rs: { ...base, publicUrl: "https://mcp.example.com" }, state, makeServer: async () => ({}) }), /owner_password_hash/);
});

test("OAuth flow: discovery, registration, consent with the owner password, PKCE, MCP call", async () => {
  const s = await start();
  try {
    // No token: 401 pointing at the protected resource metadata.
    const r401 = await fetch(`${s.base}/mcp`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
    assert.equal(r401.status, 401);
    assert.match(r401.headers.get("www-authenticate"), /resource_metadata="http:\/\/localhost:\d+\/\.well-known\/oauth-protected-resource\/mcp"/);
    const prm = await (await fetch(`${s.base}/.well-known/oauth-protected-resource/mcp`)).json();
    assert.equal(prm.resource, `${s.base}/mcp`);
    const asm = await (await fetch(`${s.base}/.well-known/oauth-authorization-server`)).json();
    assert.deepEqual(asm.code_challenge_methods_supported, ["S256"]);
    assert.ok(asm.registration_endpoint);

    // Registration with a redirect URI that is not Claude's: refused.
    const bad = await fetch(`${s.base}/register`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ redirect_uris: ["https://evil.example/cb"], token_endpoint_auth_method: "none" }) });
    assert.equal(bad.status, 400);
    assert.equal((await bad.json()).error, "invalid_client_metadata");

    const a = await beginAuth(s.base);
    assert.match(a.html, /claude\.ai/);
    assert.match(a.html, /cliquer sur « Connecter »<\/strong> dans ton assistant/);
    assert.ok(!a.html.includes(PASSWORD));

    // Wrong password: no code.
    const wrong = await consent(s.base, a.request, "not the password");
    // Right password, wrong user name: refused too
    assert.equal((await consent(s.base, a.request, PASSWORD, "allow", "someone")).status, 401);
    assert.match(await (await consent(s.base, a.request, PASSWORD, "allow", "")).text(), /Utilisateur ou mot de passe incorrect/);
    assert.equal(wrong.status, 401);
    assert.equal(wrong.headers.get("location"), null);

    const ok = await consent(s.base, a.request, PASSWORD);
    assert.equal(ok.status, 302);
    const loc = new URL(ok.headers.get("location"));
    assert.equal(`${loc.origin}${loc.pathname}`, CALLBACK);
    assert.equal(loc.searchParams.get("state"), "xyz");
    assert.equal(loc.searchParams.get("iss"), asm.issuer);
    assert.equal(asm.authorization_response_iss_parameter_supported, true);
    const code = loc.searchParams.get("code");

    // The consent request cannot be replayed.
    assert.equal((await consent(s.base, a.request, PASSWORD)).status, 400);

    // Wrong PKCE verifier: refused.
    const badPkce = await token(s.base, { grant_type: "authorization_code", code, code_verifier: "x".repeat(43), client_id: a.client.client_id, redirect_uri: CALLBACK });
    assert.equal(badPkce.status, 400);

    const t = await fullAuth(s.base);
    assert.equal(t.tokens.token_type, "bearer");
    assert.ok(t.tokens.refresh_token);
    // A code works only once.
    const again = await token(s.base, { grant_type: "authorization_code", code: t.code, code_verifier: t.verifier, client_id: t.client.client_id, redirect_uri: CALLBACK });
    assert.equal(again.json.error, "invalid_grant");

    assert.equal(await callTool(s.base, t.tokens.access_token), "pong");
    assert.ok(s.seen.at(-1) && s.seen.at(-1) !== "local", "the server is built for the calling connection");
    const bogus = await fetch(`${s.base}/mcp`, { method: "POST", headers: { Authorization: "Bearer nope", "Content-Type": "application/json" }, body: "{}" });
    assert.equal(bogus.status, 401);

    // Tokens are stored hashed, never in clear.
    const file = readFileSync(s.rs.statePath, "utf8");
    assert.ok(!file.includes(t.tokens.access_token) && !file.includes(t.tokens.refresh_token));
    assert.equal(statSync(s.rs.statePath).mode & 0o777, 0o600);
  } finally {
    await s.close();
  }
});

test("owner refusal sends access_denied to the client", async () => {
  const s = await start();
  try {
    const a = await beginAuth(s.base);
    const r = await consent(s.base, a.request, "", "deny");
    assert.equal(r.status, 302);
    assert.equal(new URL(r.headers.get("location")).searchParams.get("error"), "access_denied");
  } finally {
    await s.close();
  }
});

test("refresh tokens rotate; a retry after a lost answer gets new tokens; real reuse revokes the connection", async () => {
  const s = await start();
  try {
    const t = await fullAuth(s.base);
    const r1 = await token(s.base, { grant_type: "refresh_token", refresh_token: t.tokens.refresh_token, client_id: t.client.client_id });
    assert.equal(r1.status, 200);
    assert.notEqual(r1.json.refresh_token, t.tokens.refresh_token);
    // The answer was lost (connector restarting): the client sends the old refresh token again, never having used r1.
    const retry = await token(s.base, { grant_type: "refresh_token", refresh_token: t.tokens.refresh_token, client_id: t.client.client_id });
    assert.equal(retry.status, 200, JSON.stringify(retry.json));
    assert.notEqual(retry.json.refresh_token, r1.json.refresh_token);
    const lost = await fetch(`${s.base}/mcp`, { method: "POST", headers: { Authorization: `Bearer ${r1.json.access_token}`, "Content-Type": "application/json" }, body: "{}" });
    assert.equal(lost.status, 401, "the tokens never received are cancelled");
    assert.equal((await token(s.base, { grant_type: "refresh_token", refresh_token: r1.json.refresh_token, client_id: t.client.client_id })).json.error, "invalid_grant");
    assert.equal(await callTool(s.base, retry.json.access_token), "pong", "the connection is kept");
    // Once the new tokens were used, the old refresh token coming back is theft: everything is revoked.
    const reuse = await token(s.base, { grant_type: "refresh_token", refresh_token: t.tokens.refresh_token, client_id: t.client.client_id });
    assert.equal(reuse.json.error, "invalid_grant");
    const after = await fetch(`${s.base}/mcp`, { method: "POST", headers: { Authorization: `Bearer ${retry.json.access_token}`, "Content-Type": "application/json" }, body: "{}" });
    assert.equal(after.status, 401);
  } finally {
    await s.close();
  }
});

test("refresh token reused after the grace time: theft, connection revoked", async () => {
  const s = await start();
  try {
    const t = await fullAuth(s.base);
    const r1 = await token(s.base, { grant_type: "refresh_token", refresh_token: t.tokens.refresh_token, client_id: t.client.client_id });
    for (const r of Object.values(s.state.data.refresh)) if (r.usedAt) r.usedAt -= 600;
    const reuse = await token(s.base, { grant_type: "refresh_token", refresh_token: t.tokens.refresh_token, client_id: t.client.client_id });
    assert.equal(reuse.json.error, "invalid_grant");
    const after = await fetch(`${s.base}/mcp`, { method: "POST", headers: { Authorization: `Bearer ${r1.json.access_token}`, "Content-Type": "application/json" }, body: "{}" });
    assert.equal(after.status, 401);
    assert.equal((await token(s.base, { grant_type: "refresh_token", refresh_token: r1.json.refresh_token, client_id: t.client.client_id })).json.error, "invalid_grant");
  } finally {
    await s.close();
  }
});

test("remote-revoke from another process takes effect on the running server", async () => {
  const s = await start();
  try {
    const t = await fullAuth(s.base);
    assert.equal(await callTool(s.base, t.tokens.access_token), "pong");
    await new Promise((r) => setTimeout(r, 20));
    new RemoteState(s.rs.statePath).revokeAll();
    const r = await fetch(`${s.base}/mcp`, { method: "POST", headers: { Authorization: `Bearer ${t.tokens.access_token}`, "Content-Type": "application/json" }, body: "{}" });
    assert.equal(r.status, 401);
  } finally {
    await s.close();
  }
});

test("five wrong passwords lock the consent page for that address", async () => {
  const s = await start();
  try {
    const a = await beginAuth(s.base);
    for (let i = 0; i < 5; i++) assert.equal((await consent(s.base, a.request, `wrong${i}`)).status, 401);
    const locked = await consent(s.base, a.request, PASSWORD);
    assert.equal(locked.status, 429);
    assert.equal(locked.headers.get("location"), null);
  } finally {
    await s.close();
  }
});

test("IP allow list blocks /mcp and /token from other addresses", async () => {
  const s = await start({ allowedIps: ["160.79.104.0/21"] });
  try {
    const r = await fetch(`${s.base}/mcp`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
    assert.equal(r.status, 403);
    const t = await fetch(`${s.base}/token`, { method: "POST", headers: FORM, body: "grant_type=refresh_token" });
    assert.equal(t.status, 403);
    // The consent page itself stays reachable from the owner's browser.
    assert.equal((await fetch(`${s.base}/`)).status, 200);
  } finally {
    await s.close();
  }
});

test("other assistants: ChatGPT registers with its per-connector address when the preset allows it", async () => {
  const s = await start({ allowedRedirects: ["claude", "chatgpt"] });
  try {
    const cb = "https://chatgpt.com/connector/oauth/abc123";
    const reg = await fetch(`${s.base}/register`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ client_name: "ChatGPT", redirect_uris: [cb], token_endpoint_auth_method: "none" }) });
    assert.equal(reg.status, 201);
    const cop = await fetch(`${s.base}/register`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ redirect_uris: ["https://global.consent.azure-apim.net/redirect/x"], token_endpoint_auth_method: "none" }) });
    assert.equal(cop.status, 400);
  } finally {
    await s.close();
  }
});

test("fixed access keys: Bearer or X-API-Key, revocable, stored hashed", async () => {
  const s = await start();
  try {
    const key = new RemoteState(s.rs.statePath).createKey("lm-studio", 30);
    assert.match(key, /^cpmcp_/);
    assert.equal(await callTool(s.base, key), "pong");
    assert.match(s.seen.at(-1), /^key:/, "a fixed key is its own connection");
    const viaHeader = await fetch(`${s.base}/mcp`, {
      method: "POST",
      headers: { "X-API-Key": key, "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "x", version: "0" } } }),
    });
    assert.equal(viaHeader.status, 200);
    assert.ok(!readFileSync(s.rs.statePath, "utf8").includes(key));
    assert.throws(() => new RemoteState(s.rs.statePath).createKey("lm-studio", 30), /already exists/);
    await new Promise((r) => setTimeout(r, 20));
    assert.ok(new RemoteState(s.rs.statePath).revokeKey("lm-studio"));
    const after = await fetch(`${s.base}/mcp`, { method: "POST", headers: { "X-API-Key": key, "Content-Type": "application/json" }, body: "{}" });
    assert.equal(after.status, 401);
  } finally {
    await s.close();
  }
});

test("manual client (Copilot Studio 'Manual'): needs its secret, and the owner password at each connection", async () => {
  const s = await start({ allowedRedirects: ["claude"] });
  try {
    const cb = "https://global.consent.azure-apim.net/redirect/cpanel-test";
    const c = new RemoteState(s.rs.statePath).createClient("copilot-studio", cb);
    const verifier = randomBytes(32).toString("base64url");
    const challenge = createHash("sha256").update(verifier).digest("base64url");
    const q = new URLSearchParams({ response_type: "code", client_id: c.client_id, redirect_uri: cb, code_challenge: challenge, code_challenge_method: "S256", state: "s1" });
    const html = await (await fetch(`${s.base}/authorize?${q}`)).text();
    assert.match(html, /global\.consent\.azure-apim\.net/);
    const request = html.match(/name="request" value="([^"]+)"/)[1];
    const r = await consent(s.base, request, PASSWORD);
    const code = new URL(r.headers.get("location")).searchParams.get("code");
    const noSecret = await token(s.base, { grant_type: "authorization_code", code, code_verifier: verifier, client_id: c.client_id, redirect_uri: cb });
    assert.equal(noSecret.json.error, "invalid_client");
    // A wrong secret attempt does not burn the code (the client is checked first); the right one works.
    const ok = await token(s.base, { grant_type: "authorization_code", code, code_verifier: verifier, client_id: c.client_id, client_secret: c.client_secret, redirect_uri: cb });
    assert.equal(ok.status, 200, JSON.stringify(ok.json));
    assert.equal(await callTool(s.base, ok.json.access_token), "pong");
  } finally {
    await s.close();
  }
});
