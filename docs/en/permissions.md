[← Back to the README](../../README.md) · [🇫🇷 Lire en français](../fr/permissions.md)

# Rights, approvals and management panel

What each assistant may do, how you approve its actions, and the panel to manage it all.

## Management panel

In remote mode, the connector has a panel at `https://mcp.example.com/admin`. **Nothing is visible without the owner password**: without a session, every page only shows the password request (same attempt limits as the consent page). The session ends after 30 minutes without use (cookie `HttpOnly`, `Secure`, `SameSite=Lax`: the panel also opens from a link; forms keep their token), every form carries an anti-forgery token, and the page has no script.

- **Settings**: allowed assistants, IP addresses, token durations, tool profiles, pagination, terminal (on/off, time limit, output size), connector protection. Values are checked, the file is saved with mode 600, then the connector restarts. The cPanel token and the owner password are neither shown nor changeable here (`remote-setup` command).
- **Connections**: connected assistants and fixed keys, with their last use; revoke one or all; terminal permissions.
- **Update** (install made with `git clone`): "Check" shows the repository's new changes and the lines added to the CHANGELOG. "Install" puts in place **exactly the version shown** (fast-forward only), installs dependencies, builds and restarts; if the build fails, the previous version is put back. Refused if files of the connector were changed by hand.
- **Checks for updates**: every day, and each time the update page is opened or reloaded (at most every 30 seconds).
- **Automatic install (off by default)**, on the same page: a switch and a delay after a version is published (none, 6 hours, 1 day, 3 days or 7 days; 1 day by default), saved as `"updates": { "auto": true, "delay_hours": 24 }`. Same steps and same refusals as the button; a version that failed is never retried automatically. Risk: code published on the GitHub repository is then installed without you reading it, and it has access to your hosting account; the delay leaves you time to read the changes and turn it off.
- A connected AI cannot open this panel, start an update or change these settings: **you** click, or you turn the automatic install on. Read the changes before installing.
- Turn the panel off: `"admin_panel": false` in the settings file.

## Sign-in on the connector's pages

The assistants' consent page, the approval pages (terminal, writes) and the management panel all ask for two fields: **User** and **Password**. The user is by default the connector's address (e.g. `mcp.example.com`); change it in the panel (Settings › Access) or with `"remote": { "owner_username": "…" }`. The password is the owner's, chosen with `remote-setup` — never the hosting one. A wrong user counts as a wrong password for the lockout after several attempts. Both fields are recognised by password managers.

The pages use a sober look (dark navy side bar, cream background, orange buttons), with no logo or product name, and remind at the bottom never to type the hosting password there.

## Workspace of each assistant: working folder, rights and rules

Each assistant connected to the connector (and each fixed key) can have **its own settings**, in the panel (Connections › Settings) or in the settings file under `"connections": { "<client id>": { … } }`. A missing value takes the general setting.

- **Settings**: name shown, pagination, longest time of a terminal command.
- **Rights**: a switch for the write right and one for the terminal, then a switch per branch of tools and per sub-branch (`email`, `email/accounts`…), grouped by category. Tools that cannot be offered are greyed with the reason: write right off, branch off, mailbox not configured (IMAP, calendars, contacts), add-on API missing on the server, feature absent from the account. Branches turned off in the general settings (`"branches_off"`) are locked for every assistant; an assistant's own ones go in `connections.<id>.branches_off`. Only what differs from the general settings is saved for an assistant. Tools never offered can still be listed one by one. Every action and every command still needs your approval. "Commands without risk" approved once now count for that connection only.
- **Working folder** (part of the workspace, with the rights and rules): the folder where the assistant may **see and change** files, chosen under the fixed root `/home/<user>/` with folder suggestions (general setting `"workspace"`, or one per connection). Relative paths start there; every cPanel call naming a file or folder (file tools, folder privacy and indexes, backups) is refused outside it, whatever the tool; write actions outside it are refused before asking; the terminal runs there and asks **every time** for a command that may leave it (`..`, `~`, absolute path, `cd`, variables), never covered by a duration. A wrong value never widens access: nothing is reachable until it is fixed. Account-wide tools (domains, DNS, mail…) follow the rights, not the workspace, except redirects, new subdomains and aliases: the website folder they touch must be inside it. The terminal guard is not a sandbox: a script run from the workspace can still go elsewhere, hence the approval of each command.
- **`workspace_info_get`**: the assistant reads the **absolute path** of its workspace, its path from the home folder and its rights.

```json
"workspace": "public_html",
"connections": {
  "<client id shown in the panel>": { "label": "Claude (shop)", "workspace": "public_html/shop", "toolsets": ["web"], "write": true, "terminal": false }
}
```

## Permission requests

When a profile hides tools, the AI can ask for more with `permissions_request`. Your client shows you a confirmation window with the branches asked for and the AI's reason (shown as unverified). You choose how long: until the end of the session (default), 15 minutes to 24 hours, or **always** if you tick the box, which saves the branch in the settings file (`"granted": { "toolsets": [...] }`). A refusal unlocks nothing; after 3 refusals in 10 minutes, the AI can no longer ask for 10 minutes. `permissions_list` shows what is granted and `permissions_revoke` removes it, without confirmation since access shrinks.

- Only the user can accept: there is no parameter the AI could fill in to approve. A client that cannot show confirmation windows gets a refusal.
- Turn requests off with `"permission_requests": false` in the settings file: `permissions_request` disappears, `permissions_list` and `permissions_revoke` stay.
- Not offered without a profile (nothing to unlock), nor in remote mode for now.
- Write tools (v2) will use the same request; each sensitive action will still keep its own confirmation.

## Write tools (v2, off by default)

Tools that change the account are only offered with `"write": { "enabled": true }` in the settings file (or `CPANEL_MODE=write`, or the box in the management panel). Even then, **you approve every action**, never a parameter the AI fills in:

- **local mode**: your client's confirmation window, with what changes (before / after) and how to undo it; a client that cannot show it gets a refusal;
- **remote mode**: the same page as for the terminal, with the reason when an action is always asked, protected by the owner password; the AI calls again with the approval id, and **the values shown on the page** are the ones applied, not others.

An action touching the connector itself says so in the same confirmation (and stays refused with `connector_protection.ask = false`). Every action — asked, approved, refused, done or failed — is written to `history.log` (mode 600, no password or token); `history_changes_list` shows it.

**Reason and history.** Every change needs a `reason` given by the AI (one sentence). The history (`history_changes_list`, and the panel's **Historique** page) keeps the date and time, the connection, the action, the target, the reason and the outcome — never a password or token; long texts (file contents) are shortened.

**Simple changes without asking (opt-in).** In Settings › Règles, or in one assistant's workspace, "Modifications simples" can be set to *without asking, unless they touch the connector or open access*. Then the level-1 tools (files, cron address, Apache, email settings, redirects, subdomains and aliases, IP blocker, hotlink, folder protection, logs, FTP sessions, Git and Node.js) run at once and go to the history. Still asked every time: anything touching the connector, actions that open access (permissions given to the group or others, file list shown to visitors, existing folder made public by a subdomain, mailing list made public, password protection of a folder removed), actions that send mail or visitors outside the account, delete mail unread or weaken the spam protection, a redirect of the home page or of a whole site, blocking more than 256 IP addresses at once, deleting log archives or keeping logs for less time, switching the branch of a Git repository that is (or holds) a website or updating it, turning an application off, the terminal, three tools that are never "simple" (`ssh_keys_deauthorize`, `git_deployments_run`, `nodejs_apps_deps_install`), and every tool of the next levels (passwords, DNS, deletions…). The guards stay (working folder, blocked paths, never overwrite, no world-writable permissions). Risk: a trapped text read by the AI could make it change files of its working folder — prefer a narrow working folder.

First tool: `cron_email_set`. Since 0.33.0, the Apache tools of level 1 too (`apache_handlers_*`, `apache_mime_*`): user entries only, system ones refused. Since 0.34.0, the email settings that hold no password: `email_forwarders_*`, `email_default_set`, `email_autoresponders_*`, `email_spam_set`, then `email_filters_*` and `email_lists_modify` (0.36.0). Since 0.37.0, `domains_redirects_*`, `domains_subdomains_create` and `domains_aliases_create`; no tool removes a subdomain or an alias yet: do it in cPanel. Since 0.38.0, `security_ipblocker_add` / `_remove`, `security_hotlink_set`, `security_privacy_set` (users and passwords stay in cPanel), `logs_settings_set`, `ftp_sessions_kill` and `ssh_keys_deauthorize`. Since 0.39.0, `git_repositories_modify`, `git_repositories_pull`, `git_deployments_run`, `nodejs_apps_enable`, `nodejs_apps_restart` and `nodejs_apps_deps_install`. Since 0.31.0, the file tools of level 1: `files_folder_create`, `files_create`, `files_rename`, `files_trash_restore`, `files_indexes_set`, `files_permissions_set` — paths start from the assistant's working folder, nothing is ever overwritten, world-writable permissions are refused. The others come in small groups, in the order of the planning document.

Common base for the next tools (0.28.0):

- **`diagnostics_impact_get`**: shows what a write action would do (before / after, connector touched or not, how it would be approved, how to undo it, last time it was done) **without changing anything**. Use it before asking for an action.
- **Generated passwords** (mailboxes, FTP, MySQL… in the next versions): made on the machine that runs the connector, saved in the settings file under `generated_secrets` (mode 600), never returned to the AI. Every answer, error and history line goes through a filter that replaces them with `[masked]`; the terminal hides them too.
- **Safe write of the settings file**: result checked, previous version kept as `config.json.bak`, new one written to a temporary file then renamed: a crash never leaves half a file, and a broken file is never overwritten.
- **Outbox**: the only folder files may be taken from to be sent to the account (import, attachment, SSL key). Default: `outbox` next to the settings file; change it with `"outbox": { "path": "…", "max_mb": 50 }`. Tools take a **name inside it**, never a free path: absolute path, `..`, link leading out, folder or file too large are refused, and the content never goes through the AI. In remote mode the folder is on the server: put files there with the file manager or FTP. `outbox_files_list` shows what is waiting.

## Terminal (v2, off by default)

In remote mode, the connector can run commands on the server, with **your account's rights**. A command can therefore do anything, including read the connector's token: your approvals are the protection.

To turn it on, add to the settings file, then restart the application:

```json
"terminal": { "enabled": true, "timeout_seconds": 60, "max_output_kb": 64 }
```

**How you approve.** When approval is needed, the assistant gives you a link to a page of your connector (`https://mcp.example.com/approve/…`). It shows the exact command, the folder, the reason given by the AI (unverified); you confirm with the owner password. The assistant then calls again with the approval id: the command shown is the one run, not another. This works with every assistant, even without confirmation windows.

| Command | What is asked |
|---|---|
| Read without risk (`ls`, `cat`, `du`, `grep`, `find` without `-delete`/`-exec`, `git status`/`log`/`diff`, `php`/`node` versions…) with no shell operator, no sensitive path and nothing outside the account | The **first time** only; then nothing |
| Any other command | For this command, **or** for a duration you choose (15 min, 1 h, 4 h, 24 h) during which that assistant's other commands run without asking |
| A command touching the connector (its folder, its settings, or walking a folder that contains them, like `rm -rf ~`) | **Every time**, for that command only, whatever durations were granted |

- **Secrets masked**: the cPanel token, mailbox passwords and the owner password hash are replaced by `[masked]` in what goes back to the AI, as is anything that looks like a cPanel token.
- **Minimal environment**: the command only gets `HOME`, `USER`, `PATH` and `LANG`; time limit and capped output.
- **Log**: every approval, refusal and command (without its output) is written to `terminal.log`, next to the connections file; `terminal_history_list` shows it.
- **Withdraw everything**: `terminal_permissions_revoke` ends the durations and the "without risk" approval.
- **Limit to know**: the classification reads the command's text. A command can hide what it does (script, variables, encoded code): it is then classed as risky, but **always read the command** before approving, above all during an open duration.
- **Same trap as the consent page**: only approve a request if you just asked your assistant for that action.

## Protection of the connector itself

When the connector runs on the cPanel account it manages (remote mode), the AI must not be able to break it or weaken it through cPanel. What belongs to it is found by itself: the folder it runs from, the settings and connections folders, its domain (from `public_url`) and that domain's document root (Passenger `.htaccess`). `connector_protection_get` shows the list.

- Its files are never listed or read: they hold the API token and the connections.
- Any write action (v2) that touches them is refused unless you allow it in your client's confirmation window, **for that action only**: no duration, no "always", and a permission granted with `permissions_request` does not cover it. This covers files in its folders, deleting or moving a parent folder, its domain's SSL certificate, DNS records, redirects, document root, PHP or ModSecurity settings, the DNS zone or deletion of a parent domain, its API token, its Node.js app and cron jobs that run in its folder.
- Declare more, or the connector's place if it is not found by itself, in the settings file:

```json
"connector_protection": {
  "paths": ["mcp-app"],
  "domains": ["mcp.example.com"],
  "token_names": ["mcp-connector"],
  "ask": true
}
```

`"ask": false` refuses such changes in all cases, without asking. Declared folders are also never readable.
