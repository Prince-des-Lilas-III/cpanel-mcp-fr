[← Back to the README](../../README.md) · [🇫🇷 Lire en français](../fr/remote.md)

# Running on a server (remote mode)

By default the server runs on your computer (local mode, `stdio`). In **remote mode** it runs on a web server (your o2switch hosting, for example) and your AI assistant connects to it over the Internet: Claude, ChatGPT, Copilot, Le Chat, Gemini, or a developer tool (Claude Code, Codex, Cursor, VS Code…). The cPanel token stays on the server and never goes through the AI.

**Who can use it?** Only a client you approved yourself. When connecting, a page asks for the **owner password**, which you choose during setup. Without it no access is granted, even to someone who knows the server's address.

## What protects your cPanel

| Protection | Details |
|---|---|
| HTTPS required | The server refuses to start with an `http://` address (except `localhost`, for tests). |
| OAuth 2.1 + PKCE | The authorization protocol defined by MCP. Claude gets an access token, never your password. |
| Restricted redirect URIs | An assistant can only register if its redirect URI is one you allowed (presets `claude`, `chatgpt`, `copilot`…, see [Using other assistants](#using-other-assistants)). `http://` is never accepted outside your computer, nor `javascript:`, `data:`, `file:`. |
| Issuer identification (RFC 9207) | Every authorization response carries `iss`, so an assistant can check it comes from your server. |
| Fixed access keys (optional) | For software without OAuth: one named key per program, valid 1 to 365 days, stored hashed, revocable on its own. |
| Owner password | Stored as a scrypt hash, never in clear. 5 wrong tries from one IP address = 15-minute lockout; 20 wrong tries in an hour = page locked for everyone for an hour. |
| Short, watched tokens | Access token valid 1 hour, refresh token 30 days, replaced at each use. An old refresh token presented again is treated as theft: the connection is cut — except within 2 minutes while the new tokens were never used (answer lost, e.g. during a restart): new tokens are given and the unreceived ones cancelled. Tokens are stored hashed. |
| IP allow list (optional) | `/mcp` and `/token` only answer Anthropic's servers (`160.79.104.0/21`), so a stolen token is useless elsewhere. |
| Self-protection | The server's folder, its settings file and `nodevenv` are added to the deny list: the `files_*` tools cannot read the cPanel token. |
| Read-only by default | As in local mode, nothing is changed unless writing is turned on. Then each change is approved on a page protected by the owner password (or, if you allow it, simple changes run at once), and goes to the history. |

**The one trap:** only approve the consent page **if you just clicked "Connect" in your assistant yourself**. If someone sends you a link to that page and you type your password, their AI account gets the access. The page says so and shows where the access will be sent: check that it matches your assistant.

## Recommended: install the connector in a separate account (o2switch "Lune")

Installed in the same account as your sites, the connector shares their system user: a flaw in a site would let someone read its cPanel token and connections. And its address would be a subdomain of your customers' domain. A **separate account** is better:

- at o2switch, a **Lune** (an isolated cPanel sub-account, included depending on the plan);
- as address, that account's **free technical domain** (`<user>.odns.fr`, shown in its cPanel), e.g. `mcp.<user>.odns.fr`: no domain name to buy, nothing shared with your sites.

The connector then manages your main account remotely, with an API token of that account. A hacked site can no longer reach its files.

1. **Create the Lune** in the o2switch customer area, then open its cPanel. Turn on two-factor authentication (its user name shows in the technical address).
2. **Create a token in the main account**: main account's cPanel › Security › Manage API Tokens › Create, with an expiry date. Keep it for step 4; paste it nowhere else.
3. **In the Lune's Terminal**:
   ```sh
   git clone https://github.com/Prince-des-Lilas-III/cpanel-mcp-fr.git ~/cpanel-mcp-fr
   bash ~/cpanel-mcp-fr/scripts/install-cpanel.sh mcp.<user>.odns.fr --managed-account
   ```
4. The script asks for the **main account**'s server and user, the token's name (to protect it) and the token itself (typed without being shown). It checks it with cPanel before saving it (mode 600), then goes on as usual (certificate, application, owner password, checks).
5. If Let's Encrypt refuses an `odns.fr` subdomain, add a CAA record for that subdomain in the Lune's DNS zone (`0 issue "letsencrypt.org"`), then run the script again.

The **terminal** is not offered in this mode: it would run commands in the Lune, not in the managed account. Access to the main account over SSH will come with terminal sessions.

### Moving an existing install to a Lune

1. Install in the Lune (steps above) and check that `https://mcp.<user>.odns.fr/` answers.
2. In your assistant, remove the old connector and add `https://mcp.<user>.odns.fr/mcp`.
3. In the main account's cPanel: Manage API Tokens › revoke the **old** token (the old install's, `cpanel-mcp-fr-…`).
4. Still in the main account: Setup Node.js App › delete the `cpanel-mcp-fr` application, then Subdomains › delete the old subdomain, and last, in the File Manager, the folders `~/cpanel-mcp-fr`, `~/.config/cpanel-mcp-fr` and the old subdomain's folder.

## Quick install (one script)

In the cPanel Terminal (hosts with "Setup Node.js App", like o2switch):

```sh
git clone https://github.com/Prince-des-Lilas-III/cpanel-mcp-fr.git ~/cpanel-mcp-fr
bash ~/cpanel-mcp-fr/scripts/install-cpanel.sh mcp.example.com
```

The script shows what it will do and waits for your go-ahead, then: creates the subdomain (folder `~/mcp.example.com`, or `--dir`), asks AutoSSL for a certificate, creates the Node.js application, installs and builds the code, creates a dedicated cPanel API token (1 year) and saves it in the settings file (mode 600) without ever showing it, runs `remote-setup` where **you** type the owner password, restarts the application and checks the address. It deletes nothing and skips what already exists: run it again to update.

- If the host turned AutoSSL off, the script says so: generate the certificate in cPanel (Let's Encrypt SSL), then run it again.
- The token it creates has full access to the account (cPanel cannot limit it); the connector still only reads, and this token is protected (see [Protection of the connector itself](permissions.md#protection-of-the-connector-itself)).

- At the end, the script checks that the address answers and that an assistant can register (POST request). If something is wrong, it explains what to do and stops: fix it, then run it again.

## Problems met on shared hosting (o2switch)

Seen during a real installation; the script avoids or reports them since version 0.24.4.

| Symptom | Cause | Fix |
|---|---|---|
| `install-cpanel.sh: line …: /dev/fd/62: No such file or directory` | The cPanel Terminal runs in CageFS, without `/dev/fd`. | Fixed in 0.24.1: `git -C ~/cpanel-mcp-fr pull`, then run the script again. |
| Let's Encrypt: `acme: error code 403 … Invalid response from http://…/.well-known/acme-challenge/…` | The subdomain folder (700) or its Passenger `.htaccess` (600) cannot be read by the web server. | Fixed in 0.24.3; on an older install: `chmod 755 ~/mcp.example.com` and `chmod 644 ~/mcp.example.com/.htaccess`, then "Generate" again in Let's Encrypt SSL. |
| `curl -sI http://mcp.example.com/` answers `403 Forbidden` | Same cause: rights of the folder or of the `.htaccess`. | Same `chmod` commands. |
| Claude: "Couldn't register with the sign-in service" | The host's web firewall (ModSecurity; at o2switch, header `server: o2switch-PowerBoost-v3`) blocks every POST request: `406 Not Acceptable` answer in HTML. | cPanel › ModSecurity: turn it off **for the connector's subdomain only**. Test: `curl -s -i -X POST https://mcp.example.com/register -H 'Content-Type: application/json' -d '{"client_name":"test"}' \| head -3` must answer `400` in `application/json`. No ModSecurity tool? Ask your host to allow JSON POST requests to that subdomain (`/register`, `/authorize`, `/token`, `/revoke`, `/mcp`). |
| The script reports no certificate | AutoSSL turned off by the host. | cPanel › Let's Encrypt SSL › "Generate" for the subdomain, then run the script again. |

The firewall adds little for this subdomain: the connector enforces HTTPS, OAuth with the owner password, attempt limits and short-lived tokens. Keep it on for your other sites.

## Installing on o2switch, step by step

1. **Create a subdomain** for the server, e.g. `mcp.example.com` (cPanel › Subdomains), with its own folder, then install a certificate for it (Let's Encrypt).
2. **Copy the code** in the cPanel Terminal:
   ```sh
   git clone https://github.com/Prince-des-Lilas-III/cpanel-mcp-fr.git ~/cpanel-mcp-fr
   ```
3. **Create the Node.js application** (cPanel › Setup Node.js App › Create application):
   - Node.js version: 20 or newer
   - Application root: `cpanel-mcp-fr`
   - Application URL: `mcp.example.com`
   - Application startup file: `app.cjs`

   Do **not** add environment variables holding secrets: they are shown on that page.
4. **Install and build**: at the top of the application page, copy the "Enter to the virtual environment" command, paste it in the Terminal, then:
   ```sh
   cd ~/cpanel-mcp-fr && npm ci && npm run build
   ```
5. **Create a dedicated API token** (Security › Manage API Tokens), e.g. `mcp-server`, with an expiry date.
6. **Set up remote mode** in the Terminal (still in the virtual environment):
   ```sh
   node dist/index.js remote-setup
   ```
   It asks for the public address (`https://mcp.example.com`), the owner password (12 characters minimum, typed without being shown, not used anywhere else), which assistants are allowed (e.g. `claude,chatgpt,copilot,loopback`) and, if only Claude is chosen, whether to restrict calls to Anthropic's addresses.
7. **Add the cPanel connection** to the settings file `~/.config/cpanel-mcp-fr/config.json` (mode 600), next to the `remote` section written by the command:
   ```json
   "cpanel": {
     "host": "your-server.example.net",
     "username": "your_user",
     "api_token": "THE_TOKEN"
   }
   ```
8. **Check rights and the firewall**: `chmod 755 ~/mcp.example.com` and `chmod 644 ~/mcp.example.com/.htaccess` (the web server must read them); in cPanel › ModSecurity, turn it off for this subdomain only (otherwise assistants cannot register, see [Problems met](#problems-met-on-shared-hosting-o2switch)).
9. **Restart** the application (Setup Node.js App › Restart). `https://mcp.example.com/` should show one line of text.
10. **Add the connector in your assistant** with the address `https://mcp.example.com/mcp` (see the table below). The consent page opens: check that the redirect matches your assistant, type the owner password and click "Autoriser" (allow).

## Using other assistants

Address to give every assistant: `https://mcp.example.com/mcp`.

| Assistant | Where to add the connector | Preset to allow | Note |
|---|---|---|---|
| Claude (web, desktop, mobile) | Settings › Connectors › Add custom connector | `claude` | Automatic registration. |
| Claude Code | `claude mcp add --transport http cpanel https://mcp.example.com/mcp` | `loopback` | Redirects to a local port. |
| ChatGPT | Settings › Apps / Connectors (developer mode) › Create | `chatgpt` | Stable or per-connector redirect: both are covered. |
| Codex (OpenAI) | `~/.codex/config.toml`, server `url = "…/mcp"` | `loopback` | |
| GitHub Copilot (VS Code) | `.vscode/mcp.json`: `"type": "http"`, `"url": "…/mcp"` | `copilot` or `vscode`, + `loopback` | |
| Copilot Studio | Agent › Tools › Add a tool › New MCP, OAuth 2.0 | `copilot` | "Dynamic discovery": automatic. "Manual": create a client with `remote-client-create` (below). |
| Mistral Le Chat | Intelligence › Connectors › Add connector › Custom MCP connector | `mistral` (probable) | Redirect not verified yet: if registration is refused, the log shows it; allow it with `remote-allow`. |
| Gemini CLI | `~/.gemini/settings.json`, server `"httpUrl": "…/mcp"` | `loopback` | |
| Gemini Enterprise | per Google's console | `gemini` (probable) | Same note as Le Chat. |
| Cursor | `~/.cursor/mcp.json`, server `"url": "…/mcp"` | `cursor` + `loopback` | |
| Any other MCP-compatible AI | per tool | its redirect URI, or `all` | See below. |

**An AI that is not in the list:**

- **It registers itself (OAuth).** Try to connect it. If it is refused, the application log shows `registration refused: redirect URI not allowed (…)` with its exact redirect URI. Allow it: `node dist/index.js remote-allow <address>`. If the address changes per connector, allow a prefix ending with `/*`.
- **It asks for a client ID and secret.** Copy the redirect URI it shows, then:
  ```sh
  node dist/index.js remote-client-create copilot-studio https://global.consent.azure-apim.net/redirect/xxxx
  ```
  The command shows the client ID, secret, authorization URL and token URL once. Your password is still asked at every connection.
- **It knows no OAuth, only a key** (scripts, LM Studio, n8n, Open WebUI…):
  ```sh
  node dist/index.js remote-key-create lm-studio --days 90
  ```
  The key is shown once, in the Terminal. Put it in the software, sent as `Authorization: Bearer <key>` or `X-API-Key: <key>`. Never paste it into a chat with an AI.
- **The `all` preset** accepts any `https://`, local or app (`cursor://…`) redirect URI. It is the simplest, but then only your password stops a stranger's assistant: read the address shown on the consent page carefully.

## Managing connections

In the Terminal, in the application folder:

| Command | Effect |
|---|---|
| `node dist/index.js remote-status` | Lists approved connections (client, approval date, last use). |
| `node dist/index.js remote-revoke` | Cuts every connection and deletes every key and manual client, right away, no restart needed. |
| `node dist/index.js remote-setup` | Changes the address, password or allowed assistants. Restart the application afterwards. |
| `node dist/index.js remote-allow <preset or address>` | Allows one more assistant. Restart the application afterwards. |
| `node dist/index.js remote-key-create <name> [--days N]` | Creates a fixed access key (shown once). |
| `node dist/index.js remote-key-revoke <name>` | Deletes a key, right away. |
| `node dist/index.js remote-client-create <name> <redirect URI>` | Creates an OAuth client by hand (ID and secret shown once). |

Events (approval given or refused, wrong password, token refused, IP refused) are written to the application log, never with a token.

## Remote settings (`remote` section)

| Key | Default | Description |
|---|---|---|
| `public_url` | — | Public address, `https://`, no path. The MCP endpoint is `<public_url>/mcp`. |
| `owner_password_hash` | — | Written by `remote-setup`. Do not edit by hand. |
| `allowed_redirects` | `["claude"]` | Allowed assistants: presets (`claude`, `chatgpt`, `copilot`, `vscode`, `cursor`, `mistral`, `gemini`, `loopback`, `all`), exact addresses, or prefixes ending with `*`. |
| `allowed_ips` | `[]` | IPv4 ranges (CIDR) allowed on `/mcp`, `/token` and `/register`. The consent page stays open to your browser. |
| `access_token_seconds` | `3600` | Access token lifetime. |
| `refresh_token_seconds` | `2592000` | Refresh token lifetime (30 days). |
| `trust_proxy` | `1` | Number of reverse proxies in front of the app (Apache + Passenger = 1). Used to get the real IP address. |
| `port`, `listen_host` | `3000`, `127.0.0.1` | Outside Passenger only. |
| `state_file` | `remote-state.json` next to the settings file | Clients and token hashes. |

## Remote mode troubleshooting

| Symptom | Likely cause and fix |
|---|---|
| The assistant cannot reach the server ("Couldn't reach the MCP server"…) | Application stopped, wrong address, or no certificate. Open `https://your-subdomain/` in a browser. |
| The consent page says "Demande expirée" (expired) | More than 10 minutes between opening and submitting, or the app restarted meanwhile. Start again from Claude. |
| Log: `refused … from 127.0.0.1 (not in allowed_ips)` | The proxy does not pass the real address. Check `trust_proxy`, or empty `allowed_ips`. |
| Log: `registration refused: redirect URI not allowed (…)` | This assistant's redirect URI is not allowed. If it is yours: `remote-allow <address>`, then restart. |
| The assistant says the issuer (`iss`) does not match | `public_url` differs from the server's real address (e.g. `www.` added or missing). |
