<p align="center"><img src="assets/logo/mcp-banner-1280x640.svg" alt="MCP" width="560"></p>

# cpanel-mcp-fr

<!-- mcp-name: io.github.Prince-des-Lilas-III/cpanel-mcp-fr -->

> [!IMPORTANT]
> **Unofficial project.** This is an independent project, in no way affiliated with cPanel, L.L.C. or o2switch. It is not endorsed, sponsored or supported by either company. For any question about this connector, open an issue on this repository rather than contacting their support.

**Safety-first [MCP](https://modelcontextprotocol.io) server for cPanel, read-only by default.** Lets an AI assistant (Claude, etc.) look at your hosting account — domains, SSL certificates, MySQL databases, files, Git repositories, email accounts and messages, DNS zone, error logs — through the official cPanel API (UAPI) and IMAP. **Nothing is changed unless you turn on writing**, and then every change is approved by you (or, if you choose, only simple ones run without asking) and written to a history.

🇫🇷 [Lire en français](docs/README.fr.md)

## Why another cPanel MCP server?

- **Read-only by default.** Out of the box, no tool creates, modifies or deletes anything: read tools are annotated `readOnlyHint`, and mailboxes are opened read-only (reading a message does not mark it as read). Write tools and the terminal only appear if you turn them on, per assistant, and every change carries a reason and goes to the history (see [Write tools](docs/en/permissions.md#write-tools-v2-off-by-default)).
- **Only what your host allows.** At startup the server probes each cPanel feature on *your* account and only exposes the tools that actually work there. Hosts often disable or customise features (o2switch, for example); you never get a tool that fails by design. `capabilities_get` tells you what was detected and why.
- **Secrets stay out of the conversation.** The API token and mailbox passwords live on your machine (environment variables and a local settings file). Sensitive files are never listed or read (`.env`, anything containing `secret`, `.ssh`, keys, `wp-config.php`, `.htpasswd`…), paths cannot leave your home directory, file reads are size-limited, SSL private keys are not exposed, attachment contents are not returned.
- **Your token stays on your machine.** The server runs locally over stdio.

## Quick start

You need Node.js 20.19 or newer and a cPanel API token (Security › Manage API Tokens). The package is not on npm yet: install it from GitHub, then add it to Claude Code:

```bash
git clone https://github.com/Prince-des-Lilas-III/cpanel-mcp-fr.git
cd cpanel-mcp-fr && npm ci && npm run build
claude mcp add cpanel --scope user \
  -e CPANEL_HOST=yourserver.o2switch.net \
  -e CPANEL_USERNAME=your_cpanel_user \
  -e CPANEL_API_TOKEN=YOUR_TOKEN \
  -- node "$PWD/dist/index.js"
```

Other assistants (Claude Desktop, Cursor, VS Code…) and detailed steps: [Installation](docs/en/installation.md). Browser-based assistants (claude.ai, ChatGPT…): [remote mode](docs/en/remote.md).

## Documentation

| Page | Content |
|---|---|
| [Installation](docs/en/installation.md) | Prerequisites, token, client setup, mailboxes, troubleshooting |
| [Remote mode](docs/en/remote.md) | Install the connector on a server, protections, connections, troubleshooting |
| [Tools](docs/en/tools.md) | Full tree of tools and the cPanel functions they use |
| [Rights and panel](docs/en/permissions.md) | Management panel, workspace, write tools, terminal, protection of the connector |
| [Configuration](docs/en/configuration.md) | Tool profiles, environment variables, detection, host notes |
| [Development](docs/en/development.md) | Tests and roadmap |
| [Example configuration](docs/config.example.json) | Complete settings file |
| [Changelog](CHANGELOG.md) | What changed in each version |
| [Security policy](.github/SECURITY.md) | Report a vulnerability |

## Security notes

- **HTTP checks** (`http_*`, `security_headers_get`, `ssl_tls_get`, `diagnostics_site_get`, `diagnostics_performance_get`, `website_snapshot_*`): the server only contacts the account's own domains (and their `www.`), over http/https on ports 80/443, never an IP address; every address is checked **at connection time** and private, loopback, link-local (cloud metadata), carrier-grade NAT and reserved ranges are refused, so a manipulated assistant cannot use the server to reach internal machines (SSRF, DNS rebinding). Redirects are re-checked at each hop (5 at most) and a redirect leaving the account is not followed. 10 s timeout, 512 KB read, limited number of requests per call; cookie values are hidden and nothing is sent but a plain request.
- **Access logs** (`logs_access_analyze`): visitors' IP addresses are personal data (GDPR). They are anonymised (last part removed) before anything reaches the AI, query strings are dropped by default, and raw lines are never returned.
- Email content is untrusted: a message may contain text written to manipulate an AI. Tool results say so; review what the assistant proposes before acting on it.
- Mailboxes are opened with IMAP `EXAMINE` (read-only): no flag changes, no moves, no deletions.
- Use a dedicated token with an expiry date, and revoke it when you stop using the server.
- In remote mode, see [What protects your cPanel](docs/en/remote.md#what-protects-your-cpanel).

## License

MIT — unofficial project, in no way affiliated with or endorsed by cPanel, L.L.C. or o2switch. cPanel® is a registered trademark of cPanel, L.L.C. The o2switch name belongs to its owner. These names are used only to indicate compatibility. The "MCP" logo in `assets/logo/` belongs to the project's author.
