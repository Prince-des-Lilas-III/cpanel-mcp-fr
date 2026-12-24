[← Back to the README](../../README.md) · [🇫🇷 Lire en français](../fr/configuration.md)

# Configuration

## Tool profiles (saving tokens)

The list of tools is sent to the AI at the start of every conversation. With every tool, it weighs about 15,000 tokens. To expose only what is useful, pick one or more profiles, or single branches, with `CPANEL_TOOLSETS` (or `"toolsets": [...]` in the settings file):

| Profile | Branches | Tools | Approximate size |
|---|---|---|---|
| *(none)* | everything | 107 | 15,000 tokens |
| `mail` | email, calendars, contacts | 30 | 4,600 tokens |
| `web` | domains, ssl, files, php, apache, errorpage, http, website, wordpress, nodejs, git | 44 | 6,400 tokens |
| `ops` | diagnostics, monitoring, logs, errorlog, stats, backups, cron | 28 | 3,700 tokens |
| `security` | security, audit, ssl, ftp, ssh | 24 | 2,800 tokens |
| `database` | mysql | 10 | 1,200 tokens |

Profiles combine (`CPANEL_TOOLSETS=mail,ops`) and a single branch can be named (`CPANEL_TOOLSETS=dns,files`). `capabilities_get`, `account_overview_get`, `api_search`, `output_page_get` and the `account` branch are always available; `capabilities_get` lists the tools left out by the profile. Different assistants can get different profiles: e.g. `mail` for the everyday assistant, everything for a maintenance session.

## Environment variables

| Variable | Required | Default | Description |
|---|---|---|---|
| `CPANEL_HOST` | yes | — | cPanel server host name (port optional, e.g. `host:2083`) |
| `CPANEL_USERNAME` | yes | — | cPanel account user name |
| `CPANEL_API_TOKEN` | yes | — | API token |
| `CPANEL_PORT` | no | `2083` | cPanel HTTPS port |
| `CPANEL_TIMEOUT_MS` | no | `15000` | Timeout per API call |
| `CPANEL_MCP_CONFIG` | no | see [Installation](installation.md#5-optional-add-your-mailboxes-for-the-email-message-tools) | Path of the local settings file |
| `CPANEL_FILE_DENY` | no | — | Extra comma-separated patterns never listed or read (case-insensitive substring of the path) |
| `CPANEL_MAX_FILE_BYTES` | no | `200000` | Maximum size of a file read |
| `CPANEL_DISABLED_TOOLS` | no | — | Comma-separated tool names to hide |
| `CPANEL_TOOLSETS` | no | everything | Profiles or branches to expose, comma-separated (see [Tool profiles](#tool-profiles-saving-tokens)) |
| `CPANEL_SKIP_DETECTION` | no | — | `1` to expose every tool without probing |

Built-in deny patterns: `.env`, `secret`, `.ssh`, `.gnupg`, `.my.cnf`, `.htpasswd`, `.cpanel`, `wp-config.php`, `id_rsa`, `.pem`, `.key`.

## How detection works

1. `DomainInfo::list_domains` validates the token and gives the main domain.
2. Each tool runs a cheap read call ("probe"). If cPanel answers that the feature, module or function is not available (in English or French), the tool is hidden. Other errors do not hide a tool. Email message tools appear only when at least one mailbox is configured in the settings file.
3. If the token is refused, only `capabilities_get` is exposed and explains why. If the server cannot be reached, every tool is exposed and each call reports the problem.

Detection runs once at startup: restart the server after changing features, the token or the settings file.

## Host notes

- **o2switch**: API tokens are available (Security › Manage API Tokens). Some features are customised (e.g. no AutoSSL button; Let's Encrypt is provided by o2switch's own tool); detection handles what is missing. Seen on a real account:
  - 92 of 105 probed tools available; `ssl_autossl_problems_get` missing (no AutoSSL feature), `calendars_delegates_list` missing (CCS module not installed), `logs_access_analyze` missing (the `~/access-logs` link leaves the account, the API does not follow it);
  - the mail, calendar and contacts tools only appear once a mailbox is added to the settings file;
  - in remote mode: the web firewall (ModSecurity) must be turned off for the connector's subdomain, see [Problems met](remote.md#problems-met-on-shared-hosting-o2switch).

Tested your host? Open an issue or a pull request to add a note.
