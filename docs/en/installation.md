[← Back to the README](../../README.md) · [🇫🇷 Lire en français](../fr/installation.md)

# Connecting the server, step by step

## 1. Check the prerequisites

- **Node.js 20.19 or later** (or 22.12 or later) on the computer that runs your MCP client. Check with `node -v` in a terminal; install it from [nodejs.org](https://nodejs.org) if needed.
- **Network access to your cPanel** on port **2083** (HTTPS). Some company or school networks block this port: if you cannot open `https://your-server:2083` in a browser from that computer, the server will not reach it either.

## 2. Find your host name and user name

- **Host**: the server name in your cPanel address. If you log in at `https://yourserver.o2switch.net:2083/…`, the host is `yourserver.o2switch.net`. Using the server name (rather than `yourdomain.com`) avoids certificate warnings.
- **User name**: your cPanel login, also shown on the cPanel home page under *General Information › Current User*.

## 3. Create an API token

1. In cPanel, open **Security › Manage API Tokens** and click **Create**.
2. Name it after its use (e.g. `mcp-readonly`).
3. Set an **expiry date** (e.g. 3 to 6 months). You will create a new token when it expires.
4. If your cPanel offers to restrict the token to some features, keep only the ones you want the AI to see.
5. Click **Create** and copy the token **now**: cPanel shows it only once.

Treat the token like a password: never paste it into a chat with an AI, never commit it to Git. If it leaks, revoke it on the same page.

## 4. Add the server to your MCP client

The package is not published on npm yet: install it once from GitHub (needs [Git](https://git-scm.com)), then your MCP client starts it with `node`.

```bash
git clone https://github.com/Prince-des-Lilas-III/cpanel-mcp-fr.git
cd cpanel-mcp-fr
npm ci
npm run build
```

Note the full path of `dist/index.js` in that folder (for example `/home/you/cpanel-mcp-fr/dist/index.js`, or `C:/Users/you/cpanel-mcp-fr/dist/index.js` on Windows: in JSON, write `/` or `\\`). To update later: `git pull && npm ci && npm run build` in the same folder, then restart your client. Replace the values below with yours.

**Claude Desktop** — open *Settings › Developer › Edit Config*, or edit the file directly:

| OS | File |
|---|---|
| macOS | `~/Library/Application Support/Claude/claude_desktop_config.json` |
| Windows | `%APPDATA%\Claude\claude_desktop_config.json` |

```json
{
  "mcpServers": {
    "cpanel": {
      "command": "node",
      "args": ["/full/path/to/cpanel-mcp-fr/dist/index.js"],
      "env": {
        "CPANEL_HOST": "yourserver.o2switch.net",
        "CPANEL_USERNAME": "your_cpanel_user",
        "CPANEL_API_TOKEN": "YOUR_TOKEN"
      }
    }
  }
}
```

If the file already contains other servers, add the `"cpanel": {…}` block inside the existing `"mcpServers"` object. Then **quit Claude Desktop completely** (also from the system tray / menu bar) and reopen it: the configuration is only read at startup.

**Claude Code** — one command, available in all your projects:

```bash
claude mcp add cpanel --scope user \
  -e CPANEL_HOST=yourserver.o2switch.net \
  -e CPANEL_USERNAME=your_cpanel_user \
  -e CPANEL_API_TOKEN=YOUR_TOKEN \
  -- node /full/path/to/cpanel-mcp-fr/dist/index.js
```

Check with `claude mcp list`.

**Other assistants** start the server the same way (command `node` with the path of `dist/index.js`, and the three variables); only where the configuration lives changes:

| Client | File or command | Format |
|---|---|---|
| Cursor | `~/.cursor/mcp.json` | same `mcpServers` block as Claude Desktop |
| Windsurf | `~/.codeium/windsurf/mcp_config.json` | same `mcpServers` block |
| Gemini CLI | `~/.gemini/settings.json` | same `mcpServers` block |
| LM Studio | *Program › Edit mcp.json* | same `mcpServers` block |
| GitHub Copilot (VS Code) | `.vscode/mcp.json`, or *MCP: Open User Configuration* | `"servers"` key instead of `"mcpServers"`, with `"type": "stdio"` |
| Codex CLI (OpenAI) | `~/.codex/config.toml` | see below |

Codex CLI:

```toml
[mcp_servers.cpanel]
command = "node"
args = ["/full/path/to/cpanel-mcp-fr/dist/index.js"]
env = { CPANEL_HOST = "your-server.example.net", CPANEL_USERNAME = "your_cpanel_user", CPANEL_API_TOKEN = "YOUR_TOKEN" }
```

Assistants that run in a browser (claude.ai, ChatGPT, Copilot Studio, Le Chat…) cannot start a program on your computer: they use [remote mode](remote.md).

**Windows**: if the client says `node` cannot be found, give its full path as the command, for example `"command": "C:/Program Files/nodejs/node.exe"`.

## 5. (Optional) Add your mailboxes for the email message tools

`email_messages_list`, `email_messages_read` and `email_attachments_get` read mailboxes over IMAP, which needs each mailbox's own password (the cPanel token cannot read emails). Passwords go in a **local settings file**, never in the chat:

| OS | Default location |
|---|---|
| macOS / Linux | `~/.config/cpanel-mcp-fr/config.json` |
| Windows | `%APPDATA%\cpanel-mcp-fr\config.json` |

You can choose another location with the `CPANEL_MCP_CONFIG` environment variable (full path to the file). A complete example is in [`config.example.json`](../config.example.json).

```json
{
  "mail": {
    "accounts": [
      { "address": "contact@example.com", "password": "MAILBOX_PASSWORD" }
    ]
  },
  "files": {
    "deny": ["private-folder"]
  }
}
```

- The IMAP server is found automatically through cPanel. If needed, add `"imap_host"` and `"imap_port"` to an account.
- Attachments fetched with `email_attachments_get` are saved in `~/Downloads/cpanel-mcp-fr/<address>/<folder>-<uid>/` (an existing file is never overwritten). Change the folder with `"mail": { "attachments_dir": "…" }` and the maximum size (25 MB by default) with `"max_attachment_bytes"`. File contents are never read or sent to the AI.
- Calendars and contacts use the same mailbox password, on the cPanel calendar server (`https://<cPanel host>:2080`). If yours is elsewhere, add `"dav_host"` and `"dav_port"` to the mailbox in the settings file.
- Results longer than 60,000 characters are cut into pages, read with `output_page_get`. Pages stay in memory (never on disk) for 10 minutes, only for the client that asked. Set the duration with `"pagination": { "ttl_minutes": 5 }` (1 to 60), or turn pagination off with `"pagination": { "enabled": false }`: long results are then simply truncated and the `output_page_get` tool disappears.
- `files.deny` adds path patterns that are never listed or read (same as `CPANEL_FILE_DENY`).
- **Protect the file**: on macOS/Linux run `chmod 600 ~/.config/cpanel-mcp-fr/config.json` (the server warns you otherwise). On Windows, keep it in your user profile.
- A small `state.json` is created next to it to remember the last message returned per mailbox (no message content).
- Restart your MCP client after editing the file.

## 6. Check that it works

Ask your assistant: *"Call capabilities_get on cPanel."* You should see:

- `ok: true` and your main domain under `account`;
- the list of tools with `available` / `unavailable` and the reason;
- `settings_file.found: true` and your mailboxes, if you configured some (passwords are never shown);
- no `warnings`.

Then try a simple question: *"Which of my SSL certificates expire soon?"*

## Troubleshooting

| Symptom | Likely cause and fix |
|---|---|
| The client shows no `cpanel` tools | JSON syntax error in the config file, or the client was not fully restarted. Check the client's MCP logs. |
| `Missing environment variable(s)` | One of `CPANEL_HOST`, `CPANEL_USERNAME`, `CPANEL_API_TOKEN` is missing in the `env` block. |
| Only `capabilities_get` is available, *token refused* | Token expired, revoked or mistyped, or wrong user name. Create a new token. |
| *Cannot reach host:2083* | Wrong host name, or port 2083 blocked by your network or firewall. Some hosts also restrict API access by IP address. |
| A tool is missing | The feature is disabled for your account: `capabilities_get` gives the reason. |
| *IMAP login refused* | Wrong mailbox password in the settings file. |
| *Folder "Sent" not found* | On cPanel, folders are often named `INBOX.Sent`, `INBOX.Archive`… Try that name. |
| *settings file is readable by other users* | Run `chmod 600` on the settings file. |
